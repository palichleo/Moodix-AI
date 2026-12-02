import { familyPrompt } from './families.mjs';
import { TASKS } from './tasks.mjs';

/**
 * The Studio: the creation tools used by hand, without the chat model. Its results are kept
 * like those of a conversation, under one fixed identifier that is no conversation's.
 */
export const STUDIO_ID = '57ad1000-0000-4000-8000-000000000001';
/** What the Studio may start itself: the click on « Générer » is the confirmation. */
export const STUDIO_VERBS = [
  'create_image',
  'create_video',
  'extend_video',
  'replace_character',
  'create_audio',
  'upscale',
  'interpolate',
  // (0.6.242) « Changer la caméra » of a clip: the user's own hand only, never a tool of Moodix AI.
  'refilm_video',
  // (0.6.555) An object in 3D from an image: the page « Objet 3D », by hand only as well.
  'create_object',
];

const MADE = {
  create_image: 'an image',
  create_video: 'a video clip',
  extend_video: 'the continuation of a video clip',
  replace_character: 'a video in which the character of an image takes the place of a person of an existing video',
  // (0.6.589) « Son » was asked the prompt of an image: its verb was not in this list.
  create_audio: 'a sound',
};

/**
 * (0.6.589, « Enrichissement intelligent ») What an input given to the generator is, said to the chat model before
 * its picture. A video gives its last picture (lib/plan-prompt.mjs, pictureOf).
 */
function inputLabel(role, verb, rank) {
  if (role === 'start_image') return 'The picture the clip starts on:';
  if (role === 'end_image') return 'The picture the clip ends on:';
  if (role === 'reference') return `Subject ${rank}, a character, an object or a place to show as it looks here:`;
  if (verb === 'create_image') return 'The image to edit:';
  if (verb === 'extend_video') return 'The last picture of the clip this one goes on from:';
  if (verb === 'create_audio') return 'A picture of what the sound goes with:';
  return 'A picture given to the generator:';
}

/**
 * The messages that make the chat model turn what the user typed in the Studio into the full
 * prompt a generator needs: nothing asked for is dropped, what is missing is added. `preferences`
 * are the user's standing instructions (the global ones of the application), which win.
 * (0.6.589) `pictures` ({ role, url }): the inputs given to the generator, shown to the model.
 */
export function enrichMessages(prompt, { verb = 'create_image', preferences = '', family = '', pictures = [] } = {}) {
  const task = MADE[verb] ? verb : 'create_image',
    idea = String(prompt ?? '')
      .trim()
      .slice(0, 4000),
    wishes = String(preferences ?? '')
      .trim()
      .slice(0, 2000),
    shown = (Array.isArray(pictures) ? pictures : []).filter(item => typeof item?.url === 'string' && item.url);
  const usual =
    `You rewrite what the user typed into the prompt of ${MADE[task]}, for a generator that ` +
    (shown.length ? 'is given the pictures shown here and this prompt. ' : 'only reads this prompt. ') +
    'Keep everything the user asked for (the subject, the action, the place, the mood, any words to show or to say) and add what is missing. ' +
    `What the prompt must be: ${TASKS[task].prompt} `;
  // (0.6.282) The model in hand when its family reads its prompt its own way (Qwen-Image-Edit: an instruction that
  // edits the images given, nothing added that the user did not ask to change); the guide of the verb otherwise.
  const own = familyPrompt(family, task);
  const system =
    (own
      ? `You rewrite what the user typed into the prompt of ${MADE[task]}. Keep everything the user asked for. ` +
        `What the prompt must be: ${own} `
      : usual) +
    // (0.6.589, his word of 2/12: « pour pas que ça parte n'importe où ») The prompt agrees with the pictures the
    // generator is given: an astronaut on the Moon stays one.
    (shown.length
      ? 'The prompt must agree with the pictures shown: the same people, things, place, light and style, described ' +
        'as they look there, nothing they contradict. What the user typed says what must happen or change: it stays ' +
        'the heart of the prompt. Never mention a picture, a photo or a frame. '
      : '') +
    'Answer with the prompt alone: no preamble, no title, no quotes, no list, no explanation.' +
    (wishes ? `\nThe user's standing instructions, which come first where they differ: ${wishes}` : '');
  let rank = 0;
  const content = shown.length
    ? [
        ...shown.flatMap(item => [
          { type: 'text', text: inputLabel(item.role, task, item.role === 'reference' ? ++rank : 0) },
          { type: 'image_url', image_url: { url: item.url } },
        ]),
        { type: 'text', text: 'What the user typed:\n' + idea },
      ]
    : idea;
  return [
    { role: 'system', content: system },
    { role: 'user', content },
  ];
}

const PAIRS = { '"': '"', "'": "'", '«': '»', '“': '”' };
/**
 * (0.6.318) A text without the pair of quotes around it all, and only that pair: one that ends or starts the
 * words said (`A man says: "Hello."`, `"Hello," she says. "Come back."`) stays. An apostrophe between two
 * letters (`'A fox's tail'`) is none.
 */
function unquoted(text) {
  const whole = text.trim(),
    open = whole[0],
    close = PAIRS[open],
    inner = whole.slice(1, -1);
  if (!close || whole.length < 2 || !whole.endsWith(close)) return whole;
  const marks = open === "'" ? inner.replace(/(?<=\p{L})'(?=\p{L})/gu, '') : inner;
  return marks.includes(open) || marks.includes(close) ? whole : inner.trim();
}

/** The model's answer as the prompt alone: no thinking block, label or quotes around it; 4000 characters at most. */
export function enrichedPrompt(text) {
  const lines = String(text ?? '')
    .replace(/<think>[\s\S]*?<\/think>/g, ' ')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .join('\n');
  return unquoted(unquoted(lines).replace(/^(?:enriched |rewritten |final )?prompt\s*:\s*/i, ''))
    .slice(0, 4000)
    .trim();
}
