/**
 * (0.6.512) The model of a video of the Chat is the application's choice (LTX 2.5, his decision of 27/11; another one
 * in the list of its card) unless the user names one. The local chat model names one all the same: asked for « une
 * vidéo de 8 secondes d’un renard », it passed the workflow of MiniMax H3 Omni in its call, and the card proposed that
 * model (his real trial of 28/11), though its tool says « when the user names it ». The instruction is not followed:
 * the application looks itself. A workflow passed for a video that the user's own messages do not name is left out
 * of the call, which is then routed as if none had been passed.
 */
import { TASKS } from './tasks.mjs';
import { USAGES } from './model-table.mjs';
import { usageFor } from './model-director.mjs';
import { cloudCallName } from './model-prompt.mjs';

const VERBS = new Set(['create_video', 'extend_video']);
/** Letters and digits alone, without accents nor case: « MiniMax H3 » and « minimax-h3 » are the same. */
const plain = text =>
  String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
/** The words of a message of the user, without its pictures. */
function wordsOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(part => part?.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join('\n');
}
/**
 * Whether what the user wrote in this conversation names the model `names` (its family, its workflow: « MiniMax H3 »,
 * « MiniMax H3 Omni »): one of them whole, however it is spaced (« minimax h3 », « LTX-2.5 »), or its first word when
 * it is a name of its own (« minimax », five letters at least; « wan » or « ltx » as a word of their own).
 */
export function namesModel(messages, names) {
  const said = (Array.isArray(messages) ? messages : [])
      .filter(message => message?.role === 'user' && !message.internal)
      .map(message => wordsOf(message.content))
      .join('\n'),
    joined = plain(said),
    lower = said.toLowerCase();
  for (const name of names.filter(Boolean)) {
    if (plain(name).length >= 3 && joined.includes(plain(name))) return true;
    const first = plain(String(name).trim().split(/\s+/)[0]);
    if (first.length >= 5 && joined.includes(first)) return true;
    if (first.length >= 3 && new RegExp(`(^|[^a-z0-9])${first}([^a-z0-9]|$)`).test(lower)) return true;
  }
  return false;
}
/**
 * The arguments of a call (their text) without the workflow of a video the user did not name. `models`: the models
 * that make videos, as the catalog lists them (`videoModels`: `[{ name, create_video: { id, name }, extend_video }]`).
 * Anything else comes back as it is: another verb, no workflow passed, one the list does not know (the router says
 * so), arguments that cannot be read.
 */
export function withoutUnnamedWorkflow(text, verb, messages, models) {
  if (!VERBS.has(verb)) return text;
  let args;
  try {
    args = JSON.parse(text);
  } catch {
    return text;
  }
  if (!args || typeof args !== 'object' || typeof args.workflow !== 'string') return text;
  const model = (models ?? []).find(item =>
    [item.create_video, item.extend_video].some(
      entry => entry && (entry.id === args.workflow || entry.name === args.workflow),
    ),
  );
  if (!model) return text;
  if (namesModel(messages, [model.name, model.create_video?.name, model.extend_video?.name])) return text;
  const { workflow: _workflow, ...rest } = args;
  return JSON.stringify(rest);
}

/**
 * The names a model is called by: « Musique (ACE-Step 1.5 XL) » is named « ACE-Step », never by « une musique » ;
 * « Upscale SeedVR2 », « SeedVR2 », not by « un upscale ». Its family too (« seedvr2 », « krea2 »).
 */
const GENERIC = /^(?:upscale|musique|bruitages|interpoler)\s+/i;
const calledBy = entry => [
  /\(([^)]+)\)/.exec(entry.name)?.[1] ?? String(entry.name ?? '').replace(GENERIC, ''),
  entry.family ?? '',
];

/** What a call gives, counted by role, as ModelDirector reads it (`usageFor`): `{ source: [{}], … }`. */
function givenIn(verb, args) {
  const given = {};
  for (const role of Object.keys(TASKS[verb]?.roles ?? {})) {
    const value = args[role],
      list = (Array.isArray(value) ? value : [value]).filter(item => item && typeof item === 'object');
    if (list.length) given[role] = list.map(() => ({}));
  }
  return given;
}

/**
 * (0.6.765) « Faut que ça soit adaptatif » : the model the user chose by default for a usage (Paramètres › Modèles,
 * `explicit` in the table) is the one Moodix AI creates with, whatever the verb. Measured with the real local model
 * on 05/12: the default of an image set to MOSS Image, 9 calls in 12 still passed Krea 2, which the user had not
 * named, and ModelDirector.steer keeps a model passed. Here, before the call is routed: a workflow the user's own
 * messages do not name, for a call whose usage has a default chosen by the user, is left out of the call, and steer
 * takes that default. A sound (music or sound effects, which the chat model tells apart by the workflow it passes,
 * and which steer does not route by usage) gets the default of its usage in its place.
 * Nothing chosen for the usage of the call, a model the user names, the default itself, a workflow the table does not
 * know (the router answers it), arguments that cannot be read: the call comes back as it is.
 * `entries`, `defaults`: ModelDirector.state().
 */
export function withChosenDefault(text, verb, messages, { entries = [], defaults = {} } = {}) {
  let args;
  try {
    args = JSON.parse(text);
  } catch {
    return text;
  }
  if (!args || typeof args !== 'object' || typeof args.workflow !== 'string') return text;
  const said = args.workflow,
    passed =
      entries.find(entry => entry.where === 'local' && (entry.id === said || entry.name === said)) ??
      entries.find(entry => entry.where === 'cloud' && (entry.id === said || cloudCallName(entry, entries) === said));
  if (!passed?.uses?.[verb]) return text;
  let usage = usageFor(verb, givenIn(verb, args));
  if (verb === 'create_audio') {
    const kinds = USAGES.filter(item => item.verb === verb && passed.usages?.includes(item.id));
    usage = kinds.length === 1 ? kinds[0].id : null;
  }
  const chosen = usage ? defaults[usage] : null,
    entry = chosen?.explicit ? entries.find(item => item.id === chosen.id) : null;
  if (!entry || entry.id === passed.id) return text;
  if (namesModel(messages, calledBy(passed))) return text;
  const { workflow: _workflow, ...rest } = args;
  if (verb !== 'create_audio') return JSON.stringify(rest);
  return JSON.stringify({ ...rest, workflow: entry.where === 'cloud' ? cloudCallName(entry, entries) : entry.id });
}
