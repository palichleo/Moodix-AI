import { lastAsked } from './film-tool.mjs';

/**
 * (0.6.947) How many images the user asks for in one message (« fais trois variantes d'un logo », « 10 images de ce
 * style »). The local model does not count: Qwen3.5 9B, 18 requests of several images, gave the right number in none,
 * one image after « je vais créer trois variantes », or one too many (a `series` of ten beside the first).
 */
const NUMBERS = {
  deux: 2,
  trois: 3,
  quatre: 4,
  cinq: 5,
  six: 6,
  sept: 7,
  huit: 8,
  neuf: 9,
  dix: 10,
  douze: 12,
  quinze: 15,
  vingt: 20,
};
const TENS = { dizaine: 10, douzaine: 12, quinzaine: 15, vingtaine: 20 };
// What one call makes at most (lib/tasks.json: the first image and nineteen others).
const MOST = 20;
const WHAT =
  'images?|photos?|variantes?|variations?|versions?|déclinaisons?|portraits?|logos?|affiches?|dessins?|illustrations?|' +
  'visuels?|propositions?|essais?|peintures?|fonds? d’écran';
const COUNT = new RegExp(
  String.raw`(?<before>[\p{L}’]+[\s’]+)?(?<![\p{L}\p{N}#])(?:(?<digits>\d{1,3})|(?<word>${Object.keys(NUMBERS).join('|')})|une (?<tens>${Object.keys(TENS).join('|')}) d[e’](?=\s|\p{L}))` +
    String.raw`(?:\s+|(?<=d’))(?:[\p{L}-]+\s+){0,2}?(?:${WHAT})(?!\p{L})`,
  'giu',
);
// Images there are already, or in the picture (« mes trois images », « avec deux photos au mur »).
const THERE = /^(?:mes|ces|les|des|nos|vos|ses|leurs|aux|avec|entre|de|du|prises?|sur|dans|ref)[\s’]+$/iu;
// Another thing to make of them, or of something else.
const ELSE =
  /(?<!\p{L})(?:vidéos?|clips?|films?|bobine|timeline|anime\p{L}*|assembl\p{L}*|combin\p{L}*|fusionn\p{L}*)(?!\p{L})/iu;

/** The number of images the user's last message asks for, from 2 to 20; null when it asks for one, or says no number. */
export function imagesAsked(messages) {
  const said = lastAsked(messages).replace(/['ʼ]/g, '’');
  if (ELSE.test(said)) return null;
  for (const { groups } of said.matchAll(COUNT)) {
    if (THERE.test(groups.before ?? '')) continue;
    const count = groups.digits
      ? Number(groups.digits)
      : (NUMBERS[groups.word?.toLowerCase()] ?? TENS[groups.tens?.toLowerCase()]);
    if (count >= 2) return Math.min(MOST, count);
  }
  return null;
}

/** The tools of the local model for a message that asks for `count` images: that of an image must hold them all. */
export function withImagesAsked(tools, count) {
  const parameters = tools.find(tool => tool.function.name === 'create_image')?.function.parameters;
  if (!count || !parameters?.properties.series) return tools;
  const others = count - 1;
  parameters.properties.series = {
    ...parameters.properties.series,
    minItems: others,
    maxItems: others,
    description:
      `The user asks for ${count} images: prompt is the first, series the ${others} other${others > 1 ? 's' : ''}, one ` +
      'prompt each, complete, written like prompt and different from it.',
  };
  parameters.required = [...new Set([...(parameters.required ?? []), 'series'])];
  return tools;
}

/**
 * The arguments of a call (their text) without the images beyond the `count` asked for: a model that writes them all in
 * `series`, the first in `prompt` too, makes one too many. Anything else comes back as it is.
 */
export function withoutExtraImages(text, count) {
  if (!count) return text;
  let args;
  try {
    args = JSON.parse(text);
  } catch {
    return text;
  }
  if (!Array.isArray(args?.series) || args.series.length < count) return text;
  const first = args.series[0] === args.prompt ? 1 : 0;
  return JSON.stringify({ ...args, series: args.series.slice(first, first + count - 1) });
}
