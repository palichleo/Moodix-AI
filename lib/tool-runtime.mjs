import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { problem } from './engine.mjs';
import { ERASED_SAID, bobinePlace } from './gallery.mjs';
import { MAX_CALL_ARGUMENTS, nativeFields } from './native-messages.mjs';
import {
  editableParameters,
  nativeWorkflowReferences,
  nativeWorkflowImageInputs,
  unreadParameters,
} from './native-workflows.mjs';
import { family, familyPrompt } from './families.mjs';
import {
  ToolCatalog,
  STILL_FRAMES,
  TASKS,
  apartInputs,
  fitInputs,
  heldNote,
  heldWarning,
  imageRoles,
  leftWhy,
  openRoles,
  referenceOf,
  verbSlots,
} from './tool-catalog.mjs';
import { orList, subjectsTaken } from '../public/montage-model.mjs';
import { STILLS } from './video-still.mjs';
import { ProgressClock, milestone, timingKey } from './generation-progress.mjs';
import { imageSize } from './image-size.mjs';
import { STUDIO_ID } from './studio.mjs';
import { explainFailure } from './generation-failure.mjs';
import { UNIT, citedNote, listed } from './cited-resources.mjs';
import { SUITE_NOTE, newVideoOf, remadeNote, unaskedSuite } from './unasked-suite.mjs';
import { creationName } from './output-names.mjs';
import { FORMATS } from '../public/formats.mjs';
import { madeName } from '../public/transcript.mjs';
import {
  CAMERA_SPEEDS,
  cameraChoice,
  cameraLabel,
  cameraMade,
  cameraOff,
  cameraSentence,
  cameraTakes,
  withCamera,
} from '../public/camera.mjs';
import {
  REFILM,
  REFILM_SAID,
  clipOf,
  refilmBounds,
  refilmCamera,
  refilmFormat,
  refilmParameters,
  refilmPrompt,
  refilmSheet,
  refilmSize,
} from './refilm.mjs';
import { REMAKE_SAID, refilmAgain, remakeArgs, remakeHeld, remakeOverrides, remakeVerb } from './remake.mjs';
import { castArgument } from './distribution.mjs';
import { withCast } from '../public/distribution-model.mjs';

const uuid =/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
// An earlier result of another conversation of the project (the Sortie of the Studio is the
// project's): found in its own conversation, else in the one of the call.
const placeOf = (source, conversationId) =>
  uuid.test(source?.conversation ?? '') ? source.conversation : conversationId;
/**
 * A reference kept with a result, as a source of a call: the result, its output, its conversation.
 * `place` is the conversation of the record that keeps the reference, when a chain of results is
 * walked: a reference that names no conversation is in that one (it was made there), not in the
 * one of the call (`conversationId`). A clip upscaled in its own conversation, then continued from
 * another one of the project, was looked for in the wrong place.
 */
const asSource = (ref, place, conversationId) => {
  const conversation = ref.output_conversation ?? place;
  return {
    output: ref.output_id,
    ...(ref.output_index ? { index: ref.output_index } : {}),
    ...(conversation && conversation !== conversationId ? { conversation } : {}),
  };
};
const APPROVAL_TTL_MS = 15 * 60 * 1000;
// (0.6.493) A proposal whose card offers the download of the model chosen in it (revise, `offer`): kept while the files
// come (40,7 Go of MiniMax H3 Omni: about 55 minutes at 100 Mbit/s, hours on a slower line), its 15 minutes counted
// again once they are there and its model chosen (#rechoose). It expired meanwhile: the card came back on its old
// model, « Générer » refused (relecture-chat-routage.md, M3).
const OFFER_TTL_MS = 24 * 60 * 60 * 1000;
const alive = (pending, now = Date.now()) =>
  Boolean(pending) && now - pending.created <= (pending.offering ? OFFER_TTL_MS : APPROVAL_TTL_MS);
// What a proposal gone says (expired, the server started again): the card greys « Générer » on it.
export const EXPIRED = 'Cet appel a expiré. Relancez la demande.';
// (0.6.549) The maquette of the Studio (lib/maquette.mjs), refused in the words of its bubble.
const MAQUETTE_START = 'Il faut une image de début : Moodix en tire la maquette.',
  MAQUETTE_OFF = 'La maquette n’est pas disponible ici.',
  MAQUETTE_GUIDE = 'La maquette n’est pas encore prête : relancez « Générer ».',
  MAQUETTE_MISMATCH = 'La maquette ne correspond pas à la vidéo demandée.';
const MAX_PENDING = 32;
// Several images asked in one call (`series` of create_image): at most this many after the first;
// the others wait here until they are made, for as long as a Studio may leave them waiting.
const SERIES_MAX = 19;
const SERIES_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_SERIES = 16;
// How long the chat model stays out of the card after an image of a series when the next one does
// not start: the page that was making the series is gone (closed, reloaded), the model comes back.
const SERIES_IDLE_MS = 60_000;
// How long the engine has to give the card back once it is its turn (0.6.429: passed as a delay, counted
// by the worker from the moment it writes the request; the signal passed before was read by nobody, and
// the worker applied its own 60 s from the call).
const RELEASE_TIMEOUT_MS = 90_000;
// A tab that started a generation and has said nothing for this long is gone (status: ownerAway).
const OWNER_AWAY_MS = 75_000;
// How long the generator keeps its models on the card after a creation of the Studio, when no
// other follows: long enough to try a few prompts in a row, not the whole evening.
const KEEP_MS = 5 * 60_000;
const RESTART_TIMEOUT_MS = 300_000;
// Verbs that return their source in another format (larger, smoother) rather than new footage.
const TRANSFORMS = new Set(['upscale', 'interpolate']);
// Verbs made from a prompt and images: one the user named and a proposal leaves out is said on it.
const CITING = new Set(['create_image', 'create_video', 'extend_video', 'replace_character']);
// Verbs the user may choose to confirm every time (Configuration › confirmReplacements).
const CONFIRMED = { replace_character: 'confirmReplacements' };
/**
 * Whether a proposal runs without the user's click: an image or a video as the settings say;
 * a character replaced in a video like the other videos (when Moodix AI made its image, the user
 * has checked it already), unless the user asked to confirm each replacement. A sound never.
 */
export function runsByItself(config, media, verb) {
  if (media === 'image') return config.autoAllow;
  if (media !== 'video' || config.autoAllowVideos !== true) return false;
  return !(CONFIRMED[verb] && config[CONFIRMED[verb]] === true);
}
const transforms = pipeline => {
  try {
    return family(pipeline).tasks.every(task => TRANSFORMS.has(task));
  } catch {
    return false;
  }
};
const fpsText = value => String(Math.round(value * 100) / 100).replace('.', ',');
/** A reason put after « … : » in a sentence: no capital on a plain word, no final point. */
const reasonText = value => {
  const text = String(value || '')
    .trim()
    .replace(/[.\s]+$/, '');
  if (!text) return 'raison inconnue';
  return /^\p{Lu}\p{Ll}*[’' ]/u.test(text) ? text[0].toLowerCase() + text.slice(1) : text;
};

/**
 * Images the user attached in the visible conversation, in the order {"image": n} refers to them.
 * Shared by tool advertisement and reference resolution so both count the same images.
 */
export function chatImageUrls(messages) {
  return chatImageParts(messages).map(part => part.image_url?.url);
}

/** The same images as message parts: `file` names the stored attachment as the user gave it. */
export function chatImageParts(messages) {
  if (!Array.isArray(messages)) return [];
  return messages
    .filter(message => message?.role === 'user' && !message.internal)
    .flatMap(message =>
      Array.isArray(message.content) ? message.content.filter(part => part?.type === 'image_url') : [],
    );
}

const ORIGINAL_ATTACHMENT = /^original-[0-9a-f]{64}\.(png|jpg|webp)$/;

/** Accumulates streamed OpenAI-style tool-call deltas into complete calls. */
export function collectToolCalls(calls, delta) {
  for (const part of delta.tool_calls || []) {
    if (!Number.isInteger(part.index) || part.index < 0 || part.index > 7)
      throw problem('Appel d’outil invalide.', 502);
    const call = (calls[part.index] ||= { id: '', type: 'function', function: { name: '', arguments: '' } });
    if (part.id) call.id = part.id;
    if (part.function?.name) call.function.name += part.function.name;
    if (part.function?.arguments) call.function.arguments += part.function.arguments;
    // (Room for the largest series the tool allows: lib/native-messages.mjs.)
    if (call.function.arguments.length > MAX_CALL_ARGUMENTS) throw problem('Paramètres d’outil trop longs.', 502);
  }
}

/**
 * (0.6.111) What llama.cpp answers when it cannot read what its model wrote. Once an answer is
 * whole it reads it again, and refuses all of it when a part is not what the request allowed: a
 * second tool in a message that may hold one (« Failed to parse input at pos 693 », the local
 * model asking to look at three takes at once, 19/11). What it had read until then was sent before.
 */
export const unreadAnswer = error => /^Failed to parse input at pos \d+/.test(String(error?.message ?? ''));

/** The first call of a message, when it is whole: a name, and arguments that are an object in JSON. */
export function firstWholeCall(calls) {
  const call = calls[0];
  if (!call?.function?.name) return null;
  try {
    const args = JSON.parse(call.function.arguments);
    return args && typeof args === 'object' && !Array.isArray(args) ? call : null;
  } catch {
    return null;
  }
}

/**
 * The other prompts of several images asked in one call (`series` of create_image), checked; null
 * for a single image. The first image is the call itself, with its `prompt`.
 * A model that lists every image there, the first one again at its head, asked for one image too
 * many (0.6.91: the local model, asked for five, sent its `prompt` then all five in `series`; six
 * were made, the first twice). That repeat is left out when the others are other images; the same
 * image asked several times over (every prompt alike) is left as it was asked.
 */
/**
 * (0.6.211) A prompt with the sentence of its camera after it must still be one the engine reads (its
 * longest prompt, runner/registry.py): too long by that sentence, it is refused here, in words, while
 * the proposal is made. Left to the engine, it failed after « Générer », the chat model already gone.
 */
function cameraFits(workflow, prompt, camera) {
  const longest = workflow.parameters.prompt?.maxLength ?? family(workflow.pipeline).parameters?.prompt?.maxLength ?? 8000,
    over = (camera ? withCamera(prompt, camera) : String(prompt ?? '')).length - longest;
  // (0.6.690) The prompt given with the « Toujours » of its Distribution (withCast) is measured so too.
  if (over > 0 && !camera)
    throw problem(
      `Le prompt est trop long avec les lignes « Toujours » de la distribution : raccourcissez-le de ${over} caractère${over > 1 ? 's' : ''}.`,
    );
  if (over > 0)
    throw problem(
      `Le prompt est trop long pour la phrase de la caméra : raccourcissez-le de ${over} caractère${over > 1 ? 's' : ''}, ou retirez la caméra.`,
    );
}

function seriesOf(name, args) {
  if (args.series === undefined) return null;
  if (name !== 'create_image') throw problem('Une série se demande seulement pour des images (create_image).');
  const list = args.series;
  if (!Array.isArray(list) || !list.length || list.length > SERIES_MAX)
    throw problem(`series : une liste de 1 à ${SERIES_MAX} prompts, un par image après la première.`);
  if (list.some(item => typeof item !== 'string' || !item.trim() || item.length > 3000))
    throw problem('series : chaque prompt est un texte non vide de 3 000 caractères au plus.');
  const prompts = list.map(item => item.trim()),
    first = typeof args.prompt === 'string' ? args.prompt.trim() : '';
  if (prompts.length > 1 && prompts[0] === first && prompts.slice(1).some(item => item !== first)) prompts.shift();
  return prompts;
}

function parseArguments(call) {
  let args;
  try {
    args = JSON.parse(call.function.arguments);
  } catch {
    throw problem('Le modèle a produit des paramètres d’outil invalides.', 502);
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw problem('Paramètres d’outil invalides.', 502);
  return args;
}

// What the worker is doing, in the user's words: a long stage is not a frozen bar.
const STAGE_LABELS = {
  'loading video prompt encoder': 'Chargement de l’encodeur de texte…',
  'encoding video prompt': 'Lecture du prompt…',
  'video prompt encoded': 'Chargement du modèle vidéo…',
  // (0.6.199) « des images », whatever they are for (a start, an end, a subject, a character): the page no
  // longer calls any of them a « référence » (0.6.190).
  'encoding references': 'Préparation des images…',
  'encoding source audio': 'Préparation du son de la vidéo source…',
  'finding subjects': 'Repérage des personnages dans la vidéo…',
  'subjects found': 'Préparation des images…',
  'references encoded': 'Chargement du modèle vidéo…',
  'retrying with a smaller share of the model': 'Mémoire vidéo insuffisante : nouvel essai, plus lent…',
  'decoding video again without the model': 'Décodage de la vidéo, avec toute la carte…',
  'loading video model': 'Chargement du modèle vidéo…',
  'sampling video': 'Chargement du modèle vidéo…',
  'upscaling video latents': 'Agrandissement de la première passe…',
  'refining video': 'Affinage en pleine taille…',
  'video sampled': 'Décodage de la vidéo…',
  'decoding video': 'Décodage de la vidéo…',
  'video decoded': 'Décodage du son…',
  'decoding audio': 'Décodage du son…',
  'audio decoded': 'Enregistrement de la vidéo…',
  'saving video': 'Enregistrement de la vidéo…',
  'loading text encoder': 'Chargement de l’encodeur de texte…',
  'encoding prompt': 'Lecture du prompt…',
  'preparing transformer': 'Chargement du modèle…',
  'decoding image': 'Décodage de l’image…',
  decoded: 'Enregistrement de l’image…',
  // (0.6.412) Real-ESRGAN and SeedVR2, then RIFE: their stage had no words (« Génération de l'image… »).
  'loading upscaler': 'Chargement du modèle d’agrandissement…',
  'loading interpolator': 'Chargement du modèle d’interpolation…',
  'loading music model': 'Chargement du modèle de musique…',
  'generating music': 'Composition…',
  'loading sound model': 'Chargement du modèle de bruitages…',
  'encoding sound prompt': 'Lecture du prompt…',
  'generating sound': 'Génération du son…',
  'decoding sound': 'Décodage du son…',
  'saving audio': 'Enregistrement du son…',
  'retrying without the video memory ceiling': 'Mémoire vidéo insuffisante : nouvel essai, plus lent…',
  'decoding video again without the video memory ceiling': 'Décodage de la vidéo, avec toute la carte…',
  // (0.6.242) « Changer la caméra » (runner/video/refilm.py): the clip read, its depth, then the clip drawn from
  // the new camera (each with its count of frames: COUNTED), then the two videos the model reads beside it.
  'reading video to refilm': 'Lecture de la vidéo à refilmer…',
  'estimating depth': 'Profondeur de la vidéo…',
  'drawing new camera': 'Dessin de la vidéo vue de la nouvelle caméra…',
  'encoding reference video': 'Préparation de la vidéo à refilmer…',
};
// The stages that say how many frames they have done: « Profondeur de la vidéo · 30/121 ».
const COUNTED = new Set(['estimating depth', 'drawing new camera']);
function progressLabel(value, media) {
  if (typeof value === 'string') return value;
  if (value.step) return `Génération · ${value.step}/${value.total}`;
  if (COUNTED.has(value.stage) && Number.isInteger(value.frame) && Number.isInteger(value.frames) && value.frame > 0)
    return `${STAGE_LABELS[value.stage].replace(/…$/, '')} · ${value.frame}/${value.frames}`;
  return (
    STAGE_LABELS[value.stage] ||
    // (0.6.555) And an object in 3D (TRELLIS): « de l'image » was said of it in the real trial.
    { video: 'Génération de la vidéo…', audio: 'Génération du son…', object: 'Génération de l’objet 3D…' }[media] ||
    'Génération de l’image…'
  );
}

// « court » is also the verb (« un chien qui court ») and « le long de » a place: neither speaks of
// a length, and both are everyday words of a video request.
const LENGTH_HINT =
  /\d|\b(?:sec(?:onde)?s?|seconds?|min(?:ute)?s?|dur[ée]e|longueur|(?<!\b(?:le|au|du) )long(?:ue)?s?|courtes?|courts|(?:plus|tr[èe]s|trop|assez|moins|aussi|si|clip|film|plan|extrait|format) court|court[- ]m[ée]trage|bref|br[èe]ve|length|duration|short|longer|shorter|brief)\b/i;
// What holds a number and says nothing of a length, taken out before a number is looked for: the
// label of a reference (« #ref3 », « ref 3 », « référence n°3 »), the number of a take (« prise 12 »,
// « les prises 3 et 4 »), a format (« 9:16 »), a size (« 1152 × 2048 », « 4K », « 1080p ») and a
// factor (« x2 »). References and takes are named by their number in most requests: left in, the
// guard below never applied to them (« anime #ref1 » kept the ten seconds the model made up).
// (0.6.306) The numbers that follow the first are those of a list (lib/cited-resources.mjs): « les prises 3, 4
// et 5 » left « 4 » and « 5 » in the text after its comma, taken for a length, and « la ref 1 et 8 s » lost
// its eight seconds with the « et ».
const NOT_A_LENGTH = [
  new RegExp(String.raw`#?\br[ée]f(?:[ée]rence)?s?\s*(?:n°|#)?\s*\d{1,4}\b${listed(4)}`, 'gi'),
  new RegExp(String.raw`\b(?:prise|take)s?\s*(?:n°|#)?\s*\d{1,7}\b${listed(7)}`, 'gi'),
  new RegExp(`\\b(?:${FORMATS.map(format => format.id.replace(':', '\\s*[:/]\\s*')).join('|')})\\b`, 'g'),
  /\b\d{2,5}\s*[x×*]\s*\d{2,5}\b/gi,
  /\b\d{1,2}\s?k\b/gi,
  /\b\d{3,4}\s?p\b/gi,
  /(?<![\p{L}\d])[x×]\s?\d{1,2}\b|\b\d{1,2}\s?[x×](?![\p{L}\d])/giu,
  // The name of a model and its version (« sur LTX 2.5 », « avec MiniMax H3 », « Krea 2 »): asked
  // for by name, a model kept the length the assistant had made up. (0.6.307) A number followed by its
  // unit is a length, not its version: « sur ltx 8 s » left an « s » that says nothing, and the eight
  // seconds asked for were erased.
  new RegExp(
    String.raw`\b(?:ltx|minimax|krea|moss|scail|wan|qwen|flux|seedvr|esrgan)` +
      String.raw`(?:[\s-]*(?:h|v)?\d+(?:[.,]\d+)?(?!${UNIT}))?\b`,
    'gi',
  ),
  /\bh\d\b/gi,
];
const withoutNames = text => NOT_A_LENGTH.reduce((rest, pattern) => rest.replace(pattern, ' '), text);
/**
 * Whether the model made up the length of a clip: the user wrote in this conversation, and
 * nothing they wrote speaks of a length (no number other than those above, no word about time
 * or length). A model asked for "the length the user asked for, or null" still tends to answer
 * with a number.
 */
export function inventedLength(messages) {
  // A length the model proposed in a message and the user answered is agreed on, not made up.
  const wrote = (messages || []).filter(
    message =>
      (message?.role === 'user' && !message.internal) || (message?.role === 'assistant' && !message.tool_calls?.length),
  );
  const said = wrote.map(message =>
    typeof message.content === 'string'
      ? message.content
      : Array.isArray(message.content)
        ? message.content.map(part => (typeof part?.text === 'string' ? part.text : '')).join(' ')
        : '',
  );
  return wrote.some(message => message.role === 'user') && !said.some(text => LENGTH_HINT.test(withoutNames(text)));
}

/**
 * Whether a workflow takes the LoRAs the user adds: the families whose manifest says so (what the
 * Studio is told as `styled`). Elsewhere the engine leaves them out: they are not kept with the
 * proposal, and the take never says it was made with them.
 */
export function takesStyles(workflow) {
  const manifest = family(workflow?.pipeline) ?? {};
  return manifest.styles === true;
}

/** A LoRA as it is named to the user: its file without its folder nor « .safetensors », its strength. */
const styleText = style =>
  `${String(style.name).split(/[\\/]/).pop().replace(/\.safetensors$/i, '')} · ${String(style.strength ?? 1).replace('.', ',')}`;
/** What a proposal says of the LoRAs it took from the settings saved for its model. */
export const savedStylesNote = (workflow, styles) =>
  `LoRA enregistré${styles.length > 1 ? 's' : ''} pour ${workflow} : ${styles.map(styleText).join(', ')}.`;
/** A LoRA by its file alone, without its folder nor « .safetensors ». */
const styleName = style =>
  String(style?.name ?? style)
    .split(/[\\/]/)
    .pop()
    .replace(/\.safetensors$/i, '');
/** What a proposal says of the LoRAs saved for its model whose file is no longer in its folder: left out. */
export const missingStylesNote = styles =>
  `LoRA enregistré${styles.length > 1 ? 's' : ''} introuvable${styles.length > 1 ? 's' : ''} dans le dossier loras : ${styles.map(styleName).join(', ')}.`;

/** The style LoRAs of a Studio request, checked: at most three, a listed name and a strength each. */
export function checkStyles(styles) {
  if (!Array.isArray(styles) || styles.length > 3) throw problem('Styles invalides : trois LoRA au plus.');
  return styles.map(style => {
    const strength = style?.strength ?? 1;
    if (
      typeof style?.name !== 'string' ||
      !style.name ||
      style.name.length > 300 ||
      /[\x00-\x1f\x7f]/.test(style.name) ||
      typeof strength !== 'number' ||
      !Number.isFinite(strength) ||
      strength < -4 ||
      strength > 4
    )
      throw problem('Style invalide : un LoRA de la liste et une force entre -4 et 4.');
    return { name: style.name, strength };
  });
}

/**
 * Turns one LLM tool call into an approved, executed generation:
 * request() validates and resolves it, execute() checks the approval, run() hands the GPU
 * over from the chat model to the generation worker and back.
 */
/**
 * The verb whose rule the inputs of a proposal follow (ToolCatalog: verbSlots). A video is a new
 * one or a continuation by what it holds, not by the name it was asked under: a draft that
 * continues a clip, promoted through create_video, still continues it.
 */
const ruleVerb = (name, references) =>
  ['create_video', 'extend_video'].includes(name)
    ? references.some(ref => ref.role === 'source_video')
      ? 'extend_video'
      : 'create_video'
    : name;
// (0.6.476) The verbs whose card of a proposal of Moodix AI chooses its model (ToolCatalog.choices).
const VIDEO_VERBS = new Set(['create_video', 'extend_video']);
// (0.6.476) The keys of an input of a proposal that say what it is, whatever slot it fills.
const SOURCE_FIELDS = ['image', 'resource_id', 'frame', 'output_id', 'output_index', 'output_conversation'];
const sourceFields = ref =>
  Object.fromEntries(SOURCE_FIELDS.filter(key => ref[key] !== undefined).map(key => [key, ref[key]]));
// (0.6.476) What a proposal keeps itself when its model is chosen in its card (#rechoose), not asked again as Moodix AI
// passed it: its model, its prompt and length (perhaps changed on the card), its seed, format and version, a series.
const CHOSEN_KEPT = new Set([
  'workflow',
  'prompt',
  'intention',
  'reuse_output',
  'loras',
  'components',
  'duration',
  'seed',
  'format',
  'stage',
  'series',
]);
/** (0.6.476) An input of a proposal as the router reads a source (ToolCatalog.route): an image, a resource, a take. */
const routerSource = ref =>
  ref.output_id !== undefined
    ? {
        output: ref.output_id,
        ...(ref.output_index !== undefined ? { index: ref.output_index } : {}),
        ...(ref.output_conversation !== undefined ? { conversation: ref.output_conversation } : {}),
      }
    : ref.resource_id !== undefined
      ? { resource: ref.resource_id, ...(ref.frame !== undefined ? { frame: ref.frame } : {}) }
      : { image: ref.image };
const routerKey = source =>
  JSON.stringify(['image', 'resource', 'frame', 'output', 'index', 'conversation'].map(key => source[key] ?? null));
/** (0.6.476) An input of a proposal without what its place gives it: what it is, its name, its picture. */
const loose = ({ input: _input, role: _role, as: _as, media: _media, kind: _kind, why: _why, ...kept }) => kept;
/**
 * The roles an input of `role` could take in this workflow for this verb, by the name each has in
 * the family: the slots of the same media the verb can fill, a source video excepted (a
 * continuation keeps its source). A continuation takes subject references where its family
 * combines them with its source, never a first or last frame.
 */
function movableRoles(workflow, verb, role) {
  const roles = family(workflow.pipeline).roles ?? {},
    media = roles[role]?.media;
  if (!media || role === 'source_video') return [];
  return [
    ...new Set(
      verbSlots(workflow, verb)
        .map(slot => slot.role)
        .filter(other => other !== 'source_video' && roles[other]?.media === media),
    ),
  ];
}
/**
 * The roles the input `index` of a proposal may take instead of its own (its own included): those
 * of movableRoles, less the ones the family does not combine with the other inputs (MiniMax: a
 * reference does not become the first frame while another reference stays). The rule route()
 * applies to what the model passes. One entry means no choice.
 */
function referenceRoles(workflow, verb, references, index) {
  const roles = family(workflow.pipeline).roles ?? {},
    own = references[index]?.role,
    others = references.filter((_, at) => at !== index).map(ref => ref.input);
  return movableRoles(workflow, verb, own)
    .filter(role => {
      const slot = workflow.references.find(item => item.role === role);
      return role === own || !apartInputs(workflow, [...others, slot.id]).length;
    })
    .map(role => ({ role, label: roles[role].label || role }));
}
/**
 * The image that gives a video its format, among the inputs of a proposal (#frameSize): the one it
 * starts from, else the one it ends on, as what tells it from another image; '' when there is none.
 */
// The inputs that give a creation its format, in their order: the first or last frame of a video,
// the image an image is made from (changed, it keeps its shape: a portrait fitted into the square of
// the profile lost its sides or its head).
const FRAME_ROLES = { video: ['start_image', 'end_image'], image: ['img2img', 'source_image'] };
function frameOf(references) {
  const frame = [...FRAME_ROLES.video, ...FRAME_ROLES.image]
    .map(role => references.find(ref => ref.role === role))
    .find(Boolean);
  return frame
    ? JSON.stringify(
        ['output_id', 'output_index', 'output_conversation', 'resource_id', 'frame', 'image'].map(
          key => frame[key] ?? null,
        ),
      )
    : '';
}
// The name of an input after « ne prend pas » : « d’image de fin », « de sujet ».
const none = label => (/^[aeiouyàâéèêîôû]/i.test(label) ? 'd’' : 'de ') + label.toLowerCase();
/** The inputs a family does not combine (apartInputs), in the user's words: « sujet et image de début ». */
function apartText(workflow, groups) {
  const roles = family(workflow.pipeline).roles ?? {},
    names = [...new Set(groups.flat().map(slot => (roles[slot.role]?.label || slot.role).toLowerCase()))];
  return names.length > 1 ? names.slice(0, -1).join(', ') + ' et ' + names.at(-1) : names[0];
}

export class ToolRuntime {
  constructor({
    engine,
    catalog,
    gallery,
    resources,
    getConfig,
    engineConfig,
    saveConfig = async () => {},
    persist = () => false,
    clientFactory,
    sourceMedia,
    previewOf = null,
    timing = null,
    keepMs = KEEP_MS,
    seriesIdleMs = SERIES_IDLE_MS,
    // The download a shipped workflow lacks (model-downloads offers): its files, sizes, what is left.
    offerOf = async () => null,
    // Writes into each file of a creation what made it (lib/media-info.mjs), once it is recorded.
    stamp = null,
    // The first or last picture of a video file, `(path, 'first' | 'last')` → { bytes, preview,
    // width, height } (lib/video-still.mjs); it is kept as a reference of the project (#stills).
    extractStill = null,
    // The project of a conversation: where such a reference is kept.
    projectOf = async () => 'inbox',
    // The LoRAs the user saved for a model (« Enregistrer » in the Studio), those still in their
    // folder: `workflowId` → [{ name, strength }]. A creation asked in the Chat is made with them.
    // With those whose file is gone, said on the proposal: { kept: [...], missing: [...] }.
    savedStyles = async () => [],
    // The clock the time of a take is counted with (0.6.93): one that never goes back.
    now = () => performance.now(),
    // (0.6.451) What else holds the card and leaves it to a generation, with the chat model: the dictation when
    // it runs there (lib/dictation.mjs).
    releaseCard = async () => {},
    // (Cartes graphiques) Whether the local chat model may stay as it is during a creation: on cards the generation
    // does not use, all of it there (lib/gpu-devices.mjs). Never on a computer with one card.
    chatApart = () => false,
  }) {
    Object.assign(this, {
      releaseCard,
      chatApart,
      now,
      keepMs,
      seriesIdleMs,
      stamp,
      extractStill,
      projectOf,
      savedStyles,
      engine,
      catalog,
      gallery,
      resources,
      getConfig,
      engineConfig,
      saveConfig,
      persist,
      clientFactory,
      sourceMedia,
      previewOf,
      timing,
      offerOf,
    });
    // (0.6.249) With what the creations took here: the Studio says it before a creation (« Changer la caméra »).
    this.tools = new ToolCatalog(catalog, { timing });
    this.pending = new Map();
    // The proposals that ran, as they were confirmed: one that failed is made again from them (again).
    this.ran = new Map();
    // The images of a series still to make (beginSeries, next), by series.
    this.series = new Map();
    this.turns = new Map();
    this.job = null;
    this.finished = Promise.resolve();
    this.closing = false;
    this.gpuBlocked = false;
    // The client of a Studio creation whose models were left on the card for the next one.
    this.kept = null;
    this.keepTimer = null;
    // The series whose images left the local chat model out of the card until its last one (#owe),
    // and the model on its way back when that series stopped short (#chatBack).
    this.owed = null;
    this.owedTimer = null;
    this.returning = null;
  }

  /**
   * Between two images of a series asked in the Chat with the local chat model: the model is not
   * loaded again to be unloaded at once for the next image (and the generator keeps its models).
   * It comes back after the last image, as after any creation, or as soon as the series stops: an
   * image failed or stopped (its own hand-back), the page says the series is over (endSeries), one
   * of its proposals is let go (cancel), or no image follows for a while (a page closed).
   */
  #owe(series) {
    clearTimeout(this.owedTimer);
    this.owed = series;
    this.owedTimer = setTimeout(() => {
      // Another creation runs meanwhile: asked again once it is over.
      if (this.active) this.#owe(series);
      else void this.#chatBack();
    }, this.seriesIdleMs);
    this.owedTimer.unref?.();
  }

  /** Nothing is owed any more: the chat model is back, or a creation is bringing it back itself. */
  #settle() {
    clearTimeout(this.owedTimer);
    this.owed = null;
  }

  /**
   * The chat model back on the card after a series that stopped before its last image, without a
   * creation to hand the card back: the generator lets go, then the model starts again and is
   * waited for. Nothing to do when it was started meanwhile (a message asked for it), nor under a
   * creation, whose own end decides.
   */
  #chatBack() {
    // (Asked twice, by the page and by the time passed: the one return is waited for.)
    if (!this.owed) return this.returning ?? Promise.resolve();
    this.#settle();
    const idle = () => !this.closing && !this.active && this.engine.local !== false && this.engine.state === 'stopped';
    const back = (async () => {
      if (!idle()) return;
      await this.yieldGpu();
      if (!idle()) return;
      try {
        await this.#startChat();
      } catch {
        // Not started: the next message starts it again, and says what stops it.
      }
    })().finally(() => {
      if (this.returning === back) this.returning = null;
    });
    return (this.returning = back);
  }

  /** Starts the chat model and waits for it; throws what kept it from starting. */
  async #startChat() {
    await this.engine.start(this.engineConfig());
    const deadline = Date.now() + RESTART_TIMEOUT_MS;
    while (this.engine.state === 'loading' && Date.now() < deadline && !this.closing) await delay(250);
    if (this.engine.state !== 'ready') throw Error(this.engine.error || 'Le modèle n’a pas redémarré.');
  }

  /**
   * The page says a series is over before its last image (one refused or failed, the user's stop):
   * its prompts and the conversation kept for them are let go, and the chat model its images left
   * out comes back; the answer waits for it, so the page may write to it next. The same when a
   * proposal of the series is let go.
   */
  async endSeries({ series } = {}) {
    if (typeof series !== 'string' || !series) return { ended: false };
    const ended = this.series.delete(series);
    if (this.owed === series) {
      // An image of it still hands the card back: it brings the model back itself when it failed.
      await this.finished;
      if (this.owed === series) await this.#chatBack();
    }
    await this.returning;
    return { ended };
  }

  /** Leaves the generator loaded for the next creation, and gives the card back if none comes. */
  #keep(client) {
    clearTimeout(this.keepTimer);
    this.kept = client;
    this.keepTimer = setTimeout(() => {
      if (!this.active) void this.yieldGpu();
    }, this.keepMs);
    this.keepTimer.unref?.();
  }

  /**
   * Gives the card back for good: what a creation of the Studio left loaded in the generator
   * leaves the video memory. Asked before the chat model starts, when the user stops
   * everything, after a while without a creation, and on closing. True when something left.
   */
  async yieldGpu() {
    clearTimeout(this.keepTimer);
    const client = this.kept;
    this.kept = null;
    if (!client) return false;
    // A generator that cannot be reached holds nothing back from the chat model.
    await client
      .free({ timeoutMs: RELEASE_TIMEOUT_MS, reserve: await this.#chatBytes() })
      .catch(() => {});
    return true;
  }

  get active() {
    return this.gpuBlocked || (!!this.job && !['done', 'error', 'cancelled'].includes(this.job.state));
  }

  /**
   * Whether the generation being made writes its take for conversation `id` (0.6.86): that one alone
   * waits for its end to be saved. Any page opens during a generation (0.6.81), and a save writes
   * only the conversation's own file (lib/history.mjs): the others were refused for nothing.
   */
  writes(id) {
    return Boolean(id) && !!this.job && !['done', 'error', 'cancelled'].includes(this.job.state) && this.job.conversationId === id;
  }

  /**
   * The tab whose page started the generation was heard from (`tab`: what its page sends with each
   * request, kept across a reload): it is there, and no other tab takes the generation over (0.6.86).
   */
  seen(tab) {
    if (tab && this.job?.tab === tab) this.job.tabSeen = Date.now();
  }

  /** That tab was closed or left: another may follow the generation at once. */
  left(tab) {
    if (tab && this.job?.tab === tab) this.job.tabSeen = 0;
  }

  /** `view`: with what a page draws its card (`proposal`), for one that follows it without having started it. */
  status({ view = false } = {}) {
    if (!this.job) return null;
    const { id, state, progress, error, record, warning, clock, preview, conversationId, media, workflowName, callId, studio } =
      this.job;
    const fraction = clock ? clock.fraction(state) : null;
    // How long its take has been in the making, from the user's go (0.6.93): every page counts from
    // it, one reloaded meanwhile or another tab too. Once its file is written (or it failed), the time
    // it took, which no longer grows: what comes after (the card handed back) is not the take's.
    const { began, ended } = this.job,
      elapsed = Number.isFinite(began)
        ? { ms: Math.max(0, Math.round((ended ?? this.now()) - began)), running: ended === undefined && this.active }
        : null;
    // Only the number of the picture so far: the page asks for the picture itself when it changes.
    return {
      id,
      state,
      progress,
      fraction,
      error,
      record,
      warning,
      blocked: this.gpuBlocked,
      ...(elapsed ? { elapsed } : {}),
      ...(preview ? { preview: preview.seq } : {}),
      // Where it was asked and what it makes (0.6.81): any page names it while it runs, a page opened
      // since included.
      ...(conversationId ? { conversationId } : {}),
      ...(media ? { media } : {}),
      ...(workflowName ? { workflowName } : {}),
      // The call of the conversation it answers, and whether the Studio made it (0.6.82): a page
      // reloaded meanwhile finds its call and follows it there.
      ...(callId ? { callId } : {}),
      ...(studio ? { studio: true } : {}),
      // (0.6.674, cloud-moteur) Une création CLOUD : son compte et son prix, que toute page dit en la suivant.
      ...(this.job.cloud ? { cloud: this.job.cloud } : {}),
      // The tab that started it, and whether it has been silent long enough to be gone (0.6.86): a page
      // of another tab follows it only then (take-recovery.mjs). A hidden tab is woken once a minute
      // by the browser at worst: silent longer than that, it is closed (or it said so, left()).
      // (0.6.90) `ownerLeft`: it said so (left()), its page closed or reloading; silent only, it may wake.
      ...(this.job.tab
        ? {
            owner: this.job.tab,
            ownerAway: Date.now() - (this.job.tabSeen ?? 0) > OWNER_AWAY_MS,
            ownerLeft: this.job.tabSeen === 0,
          }
        : {}),
      ...(view && this.job.view ? { proposal: structuredClone(this.job.view) } : {}),
    };
  }

  /** The picture the generator has so far for the job in progress ({ bytes, mime, seq }), or null. */
  preview(jobId) {
    return this.job?.id === jobId ? (this.job.preview ?? null) : null;
  }

  clear() {
    this.pending.clear();
    // (0.6.403) What ran too: « Relancer », left in another tab, made a take for a conversation erased since,
    // in a folder no conversation owns any more.
    this.ran.clear();
    this.series.clear();
    this.turns.clear();
    this.gallery.clearMemory?.();
    this.job = null;
    // A series gone with the rest: the chat model its images left out comes back.
    void this.#chatBack();
  }

  forgetConversation(conversationId) {
    for (const [key, value] of this.pending) if (value.conversationId === conversationId) this.pending.delete(key);
    for (const [key, value] of this.ran) if (value.conversationId === conversationId) this.ran.delete(key);
    for (const [key, value] of this.series)
      if (value.conversationId === conversationId) {
        this.series.delete(key);
        if (this.owed === key) void this.#chatBack();
      }
    if (this.job?.record?.conversationId === conversationId && !this.active) this.job = null;
  }

  /**
   * `styles` are LoRAs the user picked by hand in the Studio (`[{ name, strength }]`, named
   * relative to the loras folder): they are applied on top of the workflow's own.
   * `cited`: the images the user named in their request (`[{ id, label }]`, lib/cited-resources.mjs);
   * the proposal says which of them it leaves out (`cited`, and a note the user reads).
   */
  /** Whether a take of conversation `conversationId` was made for a call of identifier `callId`. */
  async #takenBy(conversationId, callId) {
    try {
      const { runs = [] } = (await this.gallery.list?.(conversationId, { includeImages: false })) ?? {};
      return runs.some(run => run?.callId === callId);
    } catch {
      // Unreadable: the messages alone say it, as before.
      return false;
    }
  }
  // `byHand` (0.6.94): asked by the user's own hand (the Studio, the buttons of a take, through
  // /api/tools/action), not by Moodix AI: a workflow not offered to the assistant may make it.
  // `remade` (0.6.114): what #asNewVideo made of a continuation nobody asked for, when this call is
  // the new video it stands for (request() calls itself with it, never anyone else).
  async request(
    calls,
    {
      conversationId,
      turnId,
      messages,
      styles = [],
      cited = [],
      saved = false,
      continued = false,
      byHand = false,
      // (0.6.612) « Refaire » of a take (remake): { record, index }, the take made again.
      remakeOf = null,
      // (0.6.624) The request of the Studio this take is a version of (« − 1 + »: several versions asked at once, made
      // one after the other): the same for each of them, kept in the record of each (`versions`), never told to a
      // model.
      versions = null,
    },
    remade = null,
  ) {
    if (this.closing) throw problem('L’application est en cours de fermeture.', 409);
    styles = checkStyles(styles);
    if (!this.getConfig().enabled) throw problem('La génération locale est désactivée.');
    if (!uuid.test(conversationId) || !uuid.test(turnId)) throw problem('Identifiant de conversation invalide.');
    if (calls.length !== 1 || !calls[0]?.id || !this.tools.isGenerationTool(calls[0].function?.name))
      throw problem('Le modèle doit demander une seule génération à la fois.', 502);
    if ((this.turns.get(turnId) || 0) >= this.getConfig().maxIterations)
      throw problem('La limite de générations pour ce message est atteinte.');

    const call = nativeFields({ role: 'assistant', tool_calls: calls }).tool_calls[0];
    // An identifier of its own in its conversation (0.6.87): a service that numbers its calls in each
    // answer (« functions.create_image:0 ») gives every call the same one. The take of a page reloaded
    // meanwhile went to the first call of that identifier (take-recovery.mjs), and a model that wants
    // each call once (Claude) refused the conversation.
    // (0.6.88) Nor one a take of the conversation was made for: a call taken back (« Régénérer »,
    // « Modifier ») is no longer in the messages, its takes are still in the Archives.
    const inMessages =
      Array.isArray(messages) &&
      messages.some(message => message?.role === 'assistant' && message.tool_calls?.some(item => item?.id === call.id));
    // (Not the next image of a series: it is the same call, whose takes are the first images'.)
    if (inMessages || (!continued && (await this.#takenBy(conversationId, call.id))))
      call.id = `call_${randomUUID().replaceAll('-', '').slice(0, 24)}`;
    // (0.6.113) A continuation the user has no word of (lib/unasked-suite.mjs). Never one asked by
    // the user's own hand (« Prolonger »).
    // (0.6.114) It is proposed as the new video it stands for, made with what its take was made
    // with: sent back to the model with what to call instead, the local one followed three times
    // out of eight. Sent back, once, only when that cannot be done (the take continued a clip
    // itself, an image of it is gone, its workflow no longer makes a new video).
    if (!byHand && unaskedSuite(messages, call)) {
      const fresh = await this.#asNewVideo(call, conversationId, messages);
      if (fresh)
        try {
          return await this.request(
            [fresh.call],
            { conversationId, turnId, messages, styles, cited, saved, continued },
            fresh,
          );
        } catch (error) {
          // Refused as any call may be: the model is told, as before. Anything else is a fault.
          if (!(error?.status >= 400 && error.status < 500)) throw error;
        }
      return { kind: 'retry', call, message: SUITE_NOTE };
    }
    let toolArgs = parseArguments(call);
    // (0.6.612) « Refaire »: the arguments of the take as its record keeps them (remake), never asked by a model.
    const redo = remakeOf && toolArgs.remake !== undefined ? remakeOf : null;
    if (toolArgs.remake !== undefined && !redo) throw problem(REMAKE_SAID.hand);
    // Several images in one call: this proposal is the first, the others are made after it (next).
    const series = seriesOf(call.function.name, toolArgs);
    // The first image left out of its own series (seriesOf): the call the conversation keeps says the
    // images made, the page counts them from it (take-recovery.mjs, askedOf).
    if (series && series.length !== toolArgs.series.length) {
      toolArgs = { ...toolArgs, series };
      call.function.arguments = JSON.stringify(toolArgs);
    }
    // A length nobody asked for: the workflow keeps its own. (Not the length of the take a new
    // video is made from again: nobody made it up.)
    if (typeof toolArgs.duration === 'number' && !remade?.ownLength && inventedLength(messages))
      toolArgs = { ...toolArgs, duration: null };
    // (0.6.211, LOTS.md, lot 14) The camera of a video, chosen by the user's own hand in the Studio: a
    // movement of the closed list and its speed (public/camera.mjs), no setting of any workflow. Kept
    // beside the arguments: the prompt stays what the user wrote, the fixed sentence is added to it
    // where the job is given to the engine (#prepareJob), so a take made again never has it twice.
    // (Moodix AI is not offered it yet: passed by a model, it is refused as any unknown argument.)
    // (0.6.242) « Changer la caméra » of a clip (refilm_video, lib/refilm.mjs): the camera placed by the user's own
    // hand in the Studio, kept beside the arguments as the movement below is, its poses given to the job where it
    // goes to the engine (#prepareJob). Never for Moodix AI, and only on a take: its record says what the clip is.
    // (0.6.248) With the size chosen in the Studio, when it is not the clip's own (refilmSize).
    let refilm = null;
    if (call.function.name === REFILM) {
      if (!byHand) throw problem(REFILM_SAID.hand);
      const { camera: end, camera_start: start, pivot, size, ...rest } = toolArgs;
      toolArgs = rest;
      if (!uuid.test(toolArgs.source?.output ?? '') || toolArgs.source.frame !== undefined) throw problem(REFILM_SAID.taken);
      refilm = { asked: { camera: end, camera_start: start, pivot }, size };
    }
    let camera = null;
    if (byHand && (toolArgs.camera !== undefined || toolArgs.camera_speed !== undefined)) {
      const { camera: move, camera_speed: speed, ...rest } = toolArgs;
      toolArgs = rest;
      if (move !== undefined && move !== null) {
        // (0.6.212) A movement the list greys (an orbit, a crane: the words alone do not hold them) is refused
        // with the reason the list gives: nothing is made that the page says it does not make.
        if (cameraOff(move)) throw problem(`Caméra : « ${cameraLabel({ move })} » n’est pas proposé. ${cameraOff(move)}`);
        camera = cameraChoice({ move, speed });
        if (!camera) throw problem('Caméra : mouvement inconnu.');
        if (speed !== undefined && speed !== null && !CAMERA_SPEEDS.some(item => item.id === speed))
          throw problem('Caméra : vitesse inconnue.');
      }
    }
    // (0.6.690) The Distribution of a take of the bobine (public/distribution-model.mjs): the « Toujours » of those it
    // names, given by the user's own hand as the camera is, added after its prompt by #prepareJob and kept beside it
    // (`cast_prompt`). Never for Moodix AI.
    let cast = '';
    if (byHand && toolArgs.cast !== undefined) {
      const { cast: given, ...rest } = toolArgs;
      toolArgs = rest;
      cast = castArgument(given);
    }
    // (0.6.549) The grey mock-up of the Studio (lib/maquette.mjs): asked by the user's own hand only, its guide drawn
    // by the page and given to this proposal before « Générer » (attachGuide). Never for Moodix AI.
    let maquette = null;
    if (byHand && toolArgs.maquette !== undefined) {
      const { maquette: wanted, ...rest } = toolArgs;
      toolArgs = rest;
      if (wanted === true) maquette = { asked: true };
      else if (wanted !== false && wanted !== null) throw problem('Maquette : valeur invalide.');
    }
    let args,
      notes = remade ? [remade.note] : [],
      reused = null,
      // The seed the user named, when the model passed one.
      asked,
      // The picture format the user named, when the model passed one.
      format,
      // The first or last images of videos this request made references of the project (#stills).
      stills = [],
      // (0.6.476) What was said before the routing (a still taken, the clip a suite goes on from), kept when the model
      // is chosen again in the card; and the inputs the routing does not send (`left`), held greyed in the card.
      before = [],
      left = [];
    if (toolArgs.reuse_output === undefined && !redo) {
      const framed = await this.#stills(call.function.name, toolArgs, conversationId);
      toolArgs = framed.args;
      stills = framed.kept;
      notes.push(...framed.notes);
    }
    const extending = call.function.name === 'extend_video' && toolArgs.reuse_output === undefined && !redo;
    if (extending) {
      const origin = await this.#continuationOrigin(toolArgs.source, conversationId);
      if (origin) {
        toolArgs = { ...toolArgs, source: origin.source };
        notes.push(origin.note);
      }
    }
    if (toolArgs.reuse_output !== undefined) {
      if (!uuid.test(toolArgs.reuse_output)) throw problem('Identifiant de brouillon invalide.');
      const draft = await this.gallery.get(conversationId, toolArgs.reuse_output, { includeImages: false });
      const { reuse_output, stage, intention, prompt } = toolArgs;
      args = { workflow_id: draft.workflowId, reuse_output, stage, intention };
      // Its prompt and its length are the draft's. The tool asks for both in every call (they are
      // `required`, and a constrained decoder cannot leave them out): what the model writes there
      // is left aside, not refused, or no draft could ever be promoted. Anything else is refused.
      for (const key of Object.keys(toolArgs))
        if (!['reuse_output', 'stage', 'intention', 'prompt', 'duration'].includes(key))
          throw problem(
            'La version finale reprend les entrées du brouillon ; seuls le profil final et l’intention sont à fournir.',
          );
      // Another prompt than the draft's (as it was asked, or as its record keeps it): said.
      const own = [draft.prompt, draft.parameters?.replay_args?.prompt]
        .filter(text => typeof text === 'string')
        .map(text => text.trim());
      if (typeof prompt === 'string' && !own.includes(prompt.trim()))
        notes.push('Version finale du brouillon : son prompt est repris tel quel.');
    } else if (redo) {
      // (0.6.612) Its own arguments, routed already when it was made: the same model, the same pieces at their place.
      args = remakeArgs(redo.record);
    } else {
      // (0.6.671, cloud-moteur) Le modèle par défaut de l'usage, une création CLOUD et le garde-fou des entrées
      // (lib/model-director.mjs) : rien ne change pour qui n'a rien choisi et aucun compte qui crée.
      const steered = await this.director?.steer({
        verb: call.function.name,
        args: toolArgs,
        byHand,
        mediaOf: source => this.#mediaOf({ ...source }, conversationId),
      });
      if (steered?.cloud)
        return this.cloud.propose(this, {
          call,
          entry: steered.cloud,
          args: steered.args,
          notes: [...notes, ...steered.notes],
          conversationId,
          turnId,
          messages,
          byHand,
          // (Relecture, M4) Les images que l'utilisateur nomme : celles qui ne partent pas sont dites sur la carte.
          cited,
        });
      if (steered) {
        toolArgs = steered.args;
        notes.push(...steered.notes);
      }
      const routed = await this.tools.route(call.function.name, toolArgs, {
        mediaOf: source => this.#mediaOf(source, conversationId),
        // A new shot belongs to the model that generated the footage, even seen through an
        // upscale; another upscale or smoothing stays with the tool that made its source.
        originOf: source => this.#originOf(source, conversationId, !TRANSFORMS.has(call.function.name)),
        byHand,
      });
      // Its workflow lacks a file Moodix can download (etats-maquette.md, 53): no proposal yet.
      if (routed.workflow?.ready === false)
        return this.#missing(routed.workflow, { call, conversationId, turnId, messages, styles });
      args = routed.args;
      asked = routed.seed;
      format = routed.format;
      before = [...notes];
      left = routed.left ?? [];
      notes.push(...routed.notes);
    }
    const workflow = await this.catalog.read(args.workflow_id);
    // (0.6.242) The clip filmed again: its camera within what its model learnt, its length the clip's own (cut
    // down to what the model takes), its size the clip's or a smaller one chosen in the Studio (0.6.248), refused
    // in words before anything is proposed. Its prompt is the word of the LoRA's author; the take keeps the prompt
    // of the clip, which says what it shows.
    if (refilm) {
      const manifest = family(workflow.pipeline),
        bounds = refilmBounds(manifest);
      if (!bounds) throw problem(`${workflow.name} ne change pas l’angle d’une vidéo.`);
      const chosen = refilmCamera(refilm.asked, bounds),
        record = await this.#recordOf(toolArgs.source, conversationId);
      if (!record || record.mediaType !== 'video') throw problem(REFILM_SAID.missing);
      const clip = clipOf(record, toolArgs.source.index ?? 0, await this.#videoFormat(toolArgs.source, conversationId)),
        made = refilmFormat(clip, bounds);
      Object.assign(args, made, refilmSize(refilm.size, made, clip, bounds));
      if (workflow.parameters.prompt?.policy === 'model') args.prompt = refilmPrompt(manifest);
      refilm = { ...chosen, prompt: typeof record.prompt === 'string' ? record.prompt : '', clip };
    }
    // The next shot of a final video is a final one too, unless the model asked otherwise.
    if (extending && args.stage === undefined && workflow.parameters.stage?.policy === 'model') {
      const made = await this.#recordOf(toolArgs.source, conversationId);
      if (made?.workflowId === workflow.id && workflow.profiles?.[made.parameters?.stage])
        args.stage = made.parameters.stage;
    }
    const video = workflow.mediaType === 'video',
      media = workflow.mediaType;
    if (args.reuse_output !== undefined) reused = await this.#draftToPromote(workflow, args, conversationId);
    if (reused)
      args = {
        ...structuredClone(reused.parameters.replay_args),
        stage: 'final',
        intention: args.intention,
        reuse_output: args.reuse_output,
      };
    // (0.6.211) A draft promoted keeps the camera it was made with: its final is the same shot.
    // (0.6.212) Whatever it was made with, a movement greyed since then too (cameraMade): the shot is its draft.
    if (reused) camera = cameraMade(reused.parameters?.camera);
    // (0.6.612) A take made again: the camera it was made with too (its movement, or the angle of an image).
    else if (redo) camera = cameraMade(redo.record.parameters?.camera);
    // (0.6.690) A take made again: the sentence of its Distribution too, as it was added.
    if (redo && !cast && typeof redo.record.parameters?.cast_prompt === 'string') cast = redo.record.parameters.cast_prompt;
    // A model that does not take it (another family, a continuation), or whose prompt the workflow
    // fixes: left aside, and said as any setting passed that the workflow does not take.
    // (0.6.521) An angle of an image only to a model of images that takes it, a movement only to a video.
    const takes = camera && cameraTakes(workflow.pipeline, call.function.name, camera.move);
    if (camera && !(takes && workflow.parameters.prompt?.policy === 'model')) {
      notes.push(`Caméra : valeur ignorée, ${workflow.name} ne prend pas ce réglage.`);
      camera = null;
    }
    // (0.6.549) The maquette guides LTX 2.5 alone, from the image a video starts on, with its LoRA in the folders.
    if (maquette) {
      if (workflow.pipeline !== 'ltx25') throw problem(`${workflow.name} ne suit pas une maquette : LTX 2.5 le fait.`);
      if (reused || refilm || extending) throw problem('La maquette guide une nouvelle vidéo seulement.');
      const lacking = await this.maquette?.status();
      if (!lacking) throw problem(MAQUETTE_OFF, 409);
      if (lacking.lora || lacking.depth) throw problem(lacking.lora || lacking.depth, 409);
    }

    const approvalArgs = structuredClone(args);
    const references = await this.#resolveReferences(workflow, args, { conversationId, messages });
    if (maquette && !references.some(ref => ref.role === 'start_image')) throw problem(MAQUETTE_START);
    // (0.6.476) What it does not send, greyed in the card; and for a video of Moodix AI, the models of its card.
    const held = await this.#heldOf(workflow, left, { conversationId, messages }),
      verb = ruleVerb(call.function.name, references),
      models =
        !byHand && !reused && !refilm && VIDEO_VERBS.has(call.function.name)
          ? await this.tools.choices(verb, this.#inputsOf(workflow, verb, references, held))
          : null;
    const sourceSize = await this.#sourceSize(workflow, args, conversationId);
    // The format of the picture: the one asked for; else the draft's own when it is promoted
    // (its final profile may be of another format); else that of the take a continuation nobody
    // asked for is made again from; else that of the image the video starts from.
    // (0.6.612) A take made again: its own size (a format Moodix AI named is in none of its arguments).
    const sizeOf = made =>
      Number.isInteger(made?.parameters?.width) && Number.isInteger(made.parameters.height)
        ? { width: made.parameters.width, height: made.parameters.height }
        : null;
    const set = format
      ? { format }
      : reused && sizeOf(reused)
        ? sizeOf(reused)
        : redo && !TRANSFORMS.has(call.function.name) && sizeOf(redo.record)
          ? sizeOf(redo.record)
          : (remade?.size ?? null);
    const aspect = set ?? (await this.#frameSize(workflow, args, conversationId, messages, references));
    // A promoted draft keeps what the user changed on it, except its size: the final profile sets that.
    const { width, height, ...overrides } = reused?.parameters.user_overrides ?? {};
    // (0.6.612) A take made again keeps all of it, its size too; its seed is drawn again.
    const redone = redo ? remakeOverrides(redo.record) : null;
    const prepared = await this.catalog.prepare(args.workflow_id, args, {
      allowPendingReferences: true,
      // A promoted draft keeps its seed; otherwise the one the user named, or a drawn one.
      ...(reused
        ? { seed: reused.parameters.seed, overrides }
        : asked !== undefined
          ? { seed: asked }
          : redone
            ? { overrides: redone }
            : {}),
      ...(sourceSize ? { sourceSize } : {}),
      ...(aspect ? { aspect } : {}),
      ...(byHand ? { byHand: true } : {}),
    });
    cameraFits(workflow, withCast(prepared.job.parameters.prompt, cast), camera);
    // Refused now, before the user confirms and the chat model is unloaded.
    if (extending) {
      const format = await this.#videoFormat(toolArgs.source, conversationId);
      const fps = prepared.job.parameters.fps;
      if (format?.fps && Number.isFinite(fps) && Math.abs(format.fps - fps) > 0.01)
        throw problem(
          `Cette vidéo est à ${fpsText(format.fps)} images/s et ${workflow.name} génère à ${fpsText(fps)} images/s : elle ne peut pas être prolongée telle quelle.`,
        );
    }
    if (reused && JSON.stringify(prepared.job.components) !== JSON.stringify(reused.parameters.native_components))
      throw problem('Les composants du brouillon ont changé. Créez une nouvelle proposition.');

    // The LoRAs of the user it will be made with: those given with the request (the Studio, by
    // hand); those of the draft it promotes (its final was made without them); and, for a creation
    // asked in the Chat (`saved`), those kept for this model with « Enregistrer »: there is no
    // Studio on screen to show any, and Moodix AI used none of the user’s there. Not for the
    // continuation of a clip, which takes none by hand either.
    let stylesSaved = false,
      // Those saved for the model whose file is gone from its folder: left out, and said.
      stylesMissing = [];
    if (reused) styles = takesStyles(workflow) ? checkStyles(reused.parameters?.styles ?? []) : [];
    // (0.6.612) A take made again: its own LoRAs, with their strengths.
    else if (redo) styles = takesStyles(workflow) ? checkStyles(redo.record.parameters?.styles ?? []) : [];
    else if (saved && !styles.length && !extending && takesStyles(workflow)) {
      const found = await Promise.resolve(this.savedStyles(workflow.id)).catch(() => []),
        kept = Array.isArray(found) ? found : found?.kept,
        gone = Array.isArray(found) ? [] : found?.missing;
      if (Array.isArray(kept) && kept.length) {
        styles = checkStyles(kept.slice(0, 3));
        stylesSaved = true;
      }
      if (Array.isArray(gone))
        stylesMissing = gone
          .filter(style => typeof style?.name === 'string' && style.name)
          .slice(0, 3)
          .map(style => ({ name: style.name.slice(0, 300) }));
    }
    // A draft promoted takes the inputs of the draft and no other: an image the user names with
    // that request cannot go in the call. The model is not sent back to pass it (the call could
    // only be refused, and no draft promoted); the proposal says why it is left out.
    let cite = await this.#cite(workflow, call.function.name, references, cited);
    if (cite && reused) {
      const labels = cite.left.map(item => item.label),
        list = labels.length > 1 ? labels.slice(0, -1).join(', ') + ' et ' + labels.at(-1) : labels[0];
      notes.push(
        `${list} ${labels.length > 1 ? 'ne sont pas transmises' : 'n’est pas transmise'} : la version finale reprend les entrées du brouillon.`,
      );
      cite = null;
    }

    const now = Date.now();
    for (const [key, pending] of this.pending) if (!alive(pending, now)) this.pending.delete(key);
    // (0.6.493) The oldest goes first, unless its card waits for a download: the one after it.
    if (this.pending.size >= MAX_PENDING) {
      const [oldest] = [...this.pending].find(([, item]) => !item.offering) ?? [this.pending.keys().next().value];
      this.pending.delete(oldest);
    }

    const proposal = this.#propose(workflow, {
      call,
      args,
      digest: workflow.digest,
      conversationId,
      turnId,
      references,
      approvalArgs,
      video,
      media,
      prepared,
      notes,
      sourceSize,
      aspect,
      // Nobody set the format: it follows the image the video starts from (else the one it ends
      // on), and is worked out again when the user changes that image on the proposal (revise).
      aspectFollows: !set,
      overrides: reused ? overrides : (redone ?? {}),
      // (0.6.624) The versions asked together it is one of (the Studio's « − 1 + »): a pile in the Archives.
      ...(typeof versions === 'string' && /^[0-9A-Za-z-]{1,64}$/.test(versions) ? { versions } : {}),
      // (0.6.612) The take it makes again (« Refaire »): its record says it (`remade_from`), both ways in its window.
      ...(remakeOf
        ? {
            remadeFrom: {
              output_id: remakeOf.record.id,
              ...(remakeOf.index ? { output_index: remakeOf.index } : {}),
              ...(remakeOf.record.conversationId !== conversationId
                ? { output_conversation: remakeOf.record.conversationId }
                : {}),
            },
          }
        : {}),
      styles: takesStyles(workflow) ? styles : [],
      // They are the ones saved for the model, taken without being asked: the proposal says so.
      stylesSaved,
      stylesMissing,
      // The seed was named by whoever asked (not drawn): said in the record of the take.
      seedGiven: asked !== undefined || reused?.parameters?.seed_given === true,
      // The seed of the proposal before any change of the user: what a seed typed on it is compared to.
      baseSeed: prepared.job.parameters.seed,
      // (None kept for a draft promoted: what it leaves out is said above, with the notes of the routing.)
      cited: reused ? [] : cited.map(({ id, label, reference }) => ({ id, label, ...(Number.isInteger(reference) ? { reference } : {}) })),
      cite,
      // Resolved again as it was asked when the user changes it (revise).
      ...(byHand ? { byHand: true } : {}),
      // (0.6.211) The camera chosen: kept through every revision, added to the prompt of the job.
      ...(camera ? { camera } : {}),
      // (0.6.690) The sentence of its Distribution, added to the prompt of the job.
      ...(cast ? { cast } : {}),
      // (0.6.242) The camera of a clip filmed again, and what its clip is: given to the job by #prepareJob.
      ...(refilm ? { refilm } : {}),
      // (0.6.549) The maquette asked: its guide comes with attachGuide, its reference given by #prepareJob.
      ...(maquette ? { maquette } : {}),
      // (0.6.476) The inputs it holds and does not send; the models its card chooses from, the notes said before the
      // routing, the length asked and whether the LoRAs saved for a model are taken: what the model chosen in the card
      // is asked with (#rechoose).
      held,
      ...(models
        ? { models, before, askedSeconds: typeof toolArgs.duration === 'number' ? toolArgs.duration : null, saved }
        : {}),
    });
    // Said to the page, whose list of the references of the project is then read again.
    if (stills.length) proposal.stills = stills;
    return series
      ? this.#beginSeries(proposal, series, {
          call, conversationId, turnId, messages, styles: stylesSaved ? [] : styles, cited, saved, byHand,
        })
      : proposal;
  }

  /**
   * The exact first or last image of a video, where a verb takes an image (`frame`: "first" or
   * "last" on a take, an earlier result or a video reference): read once from the file of the
   * video, at its own size (`extractStill`), and kept as an image reference of the project,
   * « Dernière image · PRISE 25 ». The source becomes that reference before anything else is worked
   * out: the routing, the card of the proposal, the format of the clip and the record of the take
   * see an ordinary image. Asked again, the same image is the reference already kept. Named on an
   * image, a frame says nothing: the image itself. A role that takes a video whole keeps it
   * (ToolCatalog, sources). Returns the arguments, what the proposal says of it (`notes`) and the
   * references used (`kept`).
   */
  async #stills(name, toolArgs, conversationId) {
    const notes = [],
      kept = [],
      made = new Map(),
      args = { ...toolArgs };
    const named = source =>
      !!source && typeof source === 'object' && !Array.isArray(source) && typeof source.frame === 'string';
    for (const role of imageRoles(name)) {
      const value = toolArgs[role];
      if (Array.isArray(value)) {
        if (!value.some(named)) continue;
        args[role] = [];
        for (const source of value)
          args[role].push(named(source) ? await this.#still(source, conversationId, { notes, kept, made }) : source);
      } else if (named(value)) args[role] = await this.#still(value, conversationId, { notes, kept, made });
    }
    return { args, notes, kept };
  }

  /** One source of #stills: the reference its frame is, or the source itself for an image. */
  async #still(source, conversationId, { notes, kept, made }) {
    const { frame: at, ...whole } = source;
    if (!STILL_FRAMES.includes(at))
      throw problem(
        'frame : "first" ou "last" pour la première ou la dernière image d’une vidéo ; 0, 1 ou 2 pour un extrait d’une vidéo de référence.',
      );
    // An image joined to the message: itself.
    if (source.resource === undefined && source.output === undefined) return whole;
    let origin, title, whose, ref;
    if (source.resource !== undefined) {
      if (!this.resources) throw problem('La bibliothèque de ressources est indisponible.');
      const record = await this.resources.activeRecord(source.resource);
      if (!record.mime.startsWith('video/')) return whole;
      origin = `resource/${record.id}/${at}`;
      title = record.label || record.name;
      whose = record.label ? 'de ' + record.label : 'de cette vidéo';
      ref = { resource_id: source.resource };
    } else {
      if (!uuid.test(source.output ?? '')) throw problem('Identifiant de sortie invalide.');
      const place = placeOf(source, conversationId),
        index = Number.isInteger(source.index) ? source.index : 0,
        record = await this.gallery.get(place, source.output, { includeImages: false, trashed: true }),
        output = record.outputs?.[index];
      if (!output || output.removed) throw problem(ERASED_SAID);
      if (record.mediaType !== 'video') return whole;
      origin = `take/${place}/${source.output}/${index}/${at}`;
      title = Number.isInteger(output.take) ? 'PRISE ' + output.take : record.workflowName || 'Vidéo';
      whose = Number.isInteger(output.take) ? 'de la prise ' + output.take : 'de cette vidéo';
      ref = {
        output_id: source.output,
        ...(index ? { output_index: index } : {}),
        ...(place !== conversationId ? { output_conversation: place } : {}),
      };
    }
    const what = `${STILLS[at].toLowerCase()} ${whose}`,
      refused = why => problem(`Impossible de lire la ${what} : ${reasonText(why)}.`);
    // Named twice in one call (the first frame and a reference): one reference.
    if (made.has(origin)) return { resource: made.get(origin) };
    const project = await this.projectOf(conversationId);
    let still = (await this.resources?.stillOf?.(project, origin)) ?? null;
    const found = Boolean(still);
    if (!still) {
      if (!this.extractStill || !this.sourceMedia || !this.resources?.keepStill)
        throw refused('cette lecture n’est pas disponible ici');
      let file, picture;
      try {
        file = await this.sourceMedia(ref, conversationId);
      } catch (error) {
        throw refused(
          error?.code === 'ENOENT' || error?.status === 404 ? 'le fichier de cette vidéo est introuvable' : error?.message,
        );
      }
      try {
        if (!file.mime?.startsWith('video/') || !file.path) throw Error('le fichier de cette vidéo est illisible');
        picture = await this.extractStill(file.path, at);
      } catch (error) {
        throw refused(error?.message);
      } finally {
        await file.handle?.close?.().catch(() => {});
      }
      try {
        still = await this.resources.keepStill({
          project,
          name: `${STILLS[at]} · ${title}`.replace(/[\\/\x00-\x1f\x7f]/g, ' ').slice(0, 255),
          origin,
          ...picture,
        });
      } catch (error) {
        throw refused(error?.message);
      }
      if (still.enabled === false) throw refused(`cette image est déjà la référence ${still.label}, désactivée`);
    }
    made.set(origin, still.id);
    kept.push({ id: still.id, label: still.label, name: still.name, existing: found || still.existing === true });
    const sentence = what[0].toUpperCase() + what.slice(1);
    notes.push(
      found || still.existing
        ? `${sentence} : ${still.label}, déjà dans les références du projet.`
        : `${sentence} gardée comme ${still.label}.`,
    );
    return { resource: still.id };
  }

  /**
   * Several images asked in one call: the proposal of the first, which says its series (`series`:
   * its id, the image it is, how many), and the prompts of the others kept for next(). Every image
   * of a series runs by itself, in the Studio too, whatever « lancer seules les images » says: the
   * user asked for them all (17/11).
   * (0.6.538, plan of 1/12) Now every image after the first only: the first waits for « Générer » as any image
   * when « lancer seules les images » is off (it went by itself, seen in the mock-up). Once it is started, the
   * others follow by themselves (execute marks the series `agreed`, next).
   */
  #beginSeries(proposal, prompts, context) {
    const now = Date.now();
    for (const [key, entry] of this.series) if (now - entry.created > SERIES_TTL_MS) this.series.delete(key);
    if (this.series.size >= MAX_SERIES) this.series.delete(this.series.keys().next().value);
    const id = randomUUID(),
      total = prompts.length + 1;
    this.series.set(id, { ...context, prompts: [...prompts], index: 1, total, created: now });
    this.#inSeries(proposal, id, { index: 1, total });
    return { ...proposal, series: { id, index: 1, total } };
  }

  /**
   * The proposal kept for an image knows its series: let go, it ends it; run, it may spare the chat
   * model (#owe). And which image it is (`place`), for a page that follows it without having asked it.
   */
  #inSeries(proposal, id, place) {
    const held = this.pending.get(proposal.requestId);
    if (!held) return;
    held.series = id;
    held.seriesAt = place;
  }

  /**
   * The next image of a series: the call of the model with its next prompt, proposed as the model's
   * own (the same inputs and settings, a seed of its own), without asking the model again. The
   * last one ends the series.
   */
  async next({ series: id } = {}) {
    if (this.closing) throw problem('L’application est en cours de fermeture.', 409);
    // (The chat model on its way back after a while without an image: its next image waits for it.)
    await this.returning;
    const entry = typeof id === 'string' ? this.series.get(id) : undefined;
    if (!entry?.prompts.length)
      throw problem('Cette série est terminée ou a expiré : redemandez les images qui manquent.', 409);
    const { series, ...args } = JSON.parse(entry.call.function.arguments);
    const call = {
      ...entry.call,
      function: { ...entry.call.function, arguments: JSON.stringify({ ...args, prompt: entry.prompts[0] }) },
    };
    const proposal = await this.request([call], {
      conversationId: entry.conversationId,
      turnId: entry.turnId,
      continued: true,
      messages: entry.messages,
      styles: entry.styles,
      cited: entry.cited,
      saved: entry.saved === true,
      byHand: entry.byHand === true,
    });
    entry.prompts.shift();
    entry.index++;
    if (!entry.prompts.length) this.series.delete(id);
    this.#inSeries(proposal, id, { index: entry.index, total: entry.total });
    // (0.6.538) After a first image started (`agreed`), it follows by itself; else it waits as the first one did.
    const held = this.pending.get(proposal.requestId);
    if (held && entry.agreed === true && held.waits !== true) Object.assign(held, { follows: true, auto: true });
    // (The page asked for the next image: it is still there, its time starts again.)
    if (this.owed === id) this.#owe(id);
    return { ...proposal, autoAllow: held?.auto === true, series: { id, index: entry.index, total: entry.total } };
  }

  /**
   * The images the user named that a proposal leaves out (`left`), with what its workflow could
   * have done with one more (ToolCatalog.room); null when none is left out, or when that cannot be
   * told: an image passed by its position among those attached may well be one of them.
   */
  async #cite(workflow, name, references, cited = []) {
    if (!cited?.length || !CITING.has(name)) return null;
    if (references.some(reference => reference.image !== undefined)) return null;
    const passed = new Set(references.map(reference => reference.resource_id).filter(Boolean)),
      left = cited.filter(item => !passed.has(item.id));
    if (!left.length) return null;
    return {
      // (0.6.208) With its number, when it has one: a capable model is told of it by that number
      // (citedMessage), and read « {"ref": undefined} » while the id and the label alone were kept.
      left: left.map(({ id, label, reference }) => ({ id, label, ...(Number.isInteger(reference) ? { reference } : {}) })),
      ...(await this.tools.room(name, workflow, references)),
    };
  }

  /**
   * A request whose workflow lacks a file (53): said to the page with what to download (each file,
   * its size, what is left of a download stopped). Once it is there, the page sends the message
   * again: the request is made anew, with the workflow ready.
   */
  async #missing(workflow, held) {
    const offer = await this.offerOf(workflow);
    if (!offer?.complete)
      throw problem(`${workflow.name} n’est pas prêt : ${workflow.unavailableReason || 'un fichier manque.'}`, 409);
    return {
      requestId: randomUUID(),
      call: held.call,
      tool: held.call.function.name,
      workflowName: workflow.name,
      ...(workflow.mediaType !== 'image' ? { mediaType: workflow.mediaType } : {}),
      missing: {
        workflowId: workflow.id,
        files: offer.files,
        bytes: offer.bytes,
        left: offer.left,
        needsToken: offer.needsToken === true,
        page: offer.page || '',
        // (0.6.479) The engine of a new installation, which the same click prepares: about what it downloads.
        ...(offer.engine ? { engine: offer.engine } : {}),
      },
    };
  }
  /**
   * A verb none of the ready workflows makes, whose shipped workflow lacks a file (53): that request
   * said as missing, before anything is made for it (the image of a character, say); else null.
   */
  async lackingFile(calls, { conversationId, turnId, messages, styles = [] }) {
    const workflow = await this.tools.lacking(calls[0]?.function?.name);
    if (!workflow) return null;
    const call = nativeFields({ role: 'assistant', tool_calls: calls }).tool_calls[0];
    return this.#missing(workflow, { call, conversationId, turnId, messages, styles });
  }

  /**
   * (0.6.943) Whether the model this call of Moodix AI goes to reads its prompt its own way (familyPrompt):
   * Qwen-Image-Edit is told in one to three sentences what to change in the images given, never the whole picture
   * again. Such a prompt is no thin one (lib/thin-prompt.mjs): sent back for being under forty words, it came again as
   * a whole picture. The model is found as request() finds it, nothing is made or kept; a call that cannot be routed is
   * none (request() says why).
   */
  async readsInstruction(call, conversationId) {
    const name = call.function.name;
    try {
      const args = parseArguments(call),
        // (The first or the last image of a video is an image: request() takes it out before its routing.)
        mediaOf = source =>
          typeof source.frame === 'string' ? 'image' : this.#mediaOf({ ...source }, conversationId);
      if (!imageRoles(name).some(role => args[role])) return false;
      const steered = await this.director?.steer({ verb: name, args, mediaOf });
      if (steered?.cloud) return false;
      const { workflow } = await this.tools.route(name, steered?.args ?? args, { mediaOf });
      return Boolean(familyPrompt(workflow.pipeline, name));
    } catch {
      return false;
    }
  }

  /**
   * (0.6.476) The inputs a proposal holds and does not send (route: `left`), resolved as those it sends
   * (#resolveReferences, in a place of their media lent for it): what they are, their name and a picture of them for
   * its card, which keeps them greyed with why (`why`). One that cannot be read there is kept by what it is and its
   * name.
   */
  async #heldOf(workflow, left = [], { conversationId, messages }) {
    const roles = family(workflow.pipeline).roles ?? {},
      held = [];
    for (const { role, kind, source, why } of left) {
      const media = source.media ?? 'image',
        lent =
          Object.keys(roles).find(key => roles[key].media === media && roles[key].as === role) ??
          Object.keys(roles).find(key => roles[key].media === media),
        place = { input: 'held', ...sourceFields(referenceOf({ id: 'held' }, source)) };
      let resolved = { ...place, label: source.image !== undefined ? 'Image ' + (source.image + 1) : 'Image' };
      try {
        if (lent)
          [resolved] = await this.#resolveReferences(
            { ...workflow, references: [{ id: 'held', role: lent, required: false }] },
            { references: [place] },
            { conversationId, messages },
          );
      } catch {
        // Not read here (a file gone since): said by its name.
      }
      held.push({ ...loose(resolved), as: role, media, kind, why });
    }
    return held;
  }

  /** (0.6.476) The inputs of a proposal, those it sends and those it holds, by the role of `verb`, with their media. */
  #inputsOf(workflow, verb, references, held = []) {
    const roles = family(workflow.pipeline).roles ?? {},
      every = [...references.map(ref => ({ ...ref, as: roles[ref.role]?.as, media: roles[ref.role]?.media })), ...held],
      inputs = {};
    for (const role of Object.keys(TASKS[verb]?.roles ?? {})) {
      const list = every.filter(item => item.as === role);
      if (list.length) inputs[role] = list;
    }
    return inputs;
  }

  /**
   * (0.6.476) The inputs of a proposal (`inputs`, #inputsOf) placed again in its workflow once one is taken out, as
   * route() places those of a model chosen in its card (ToolCatalog.fitInputs): what it does not take is held, with
   * why; the models of its card that take subjects named where it takes none (`models`).
   */
  #placeInputs(workflow, verb, inputs, models) {
    const fit = fitInputs(workflow, inputs, verb);
    if (fit.missing) throw problem(`${workflow.name} ne se fait pas sans « ${fit.missing} ».`);
    const others = orList(
      (models ?? [])
        .filter(model => model.family !== workflow.pipeline && !model.off)
        .filter(model => subjectsTaken({ takes: { [verb]: model[verb]?.roles } }, verb) > 0)
        .map(model => model.name),
    );
    return {
      references: fit.placed.map(({ role, index, slot }) => ({
        ...loose(inputs[role][index]),
        input: slot.id,
        role: slot.role,
      })),
      given: fit.placed.map(({ role, index, slot }) => ({ input: slot.id, ...sourceFields(inputs[role][index]) })),
      held: fit.left.map(item => ({
        ...loose(inputs[item.role][item.index]),
        as: item.role,
        media: inputs[item.role][item.index].media,
        kind: item.kind,
        why: leftWhy(workflow, verb, item, { others }),
      })),
    };
  }

  /**
   * (0.6.476) An input taken out on the card of a proposal (`remove`: `{ input: n }`, the n-th it sends, or
   * `{ held: n }`, the n-th it greyed): the others placed again, so that what was greyed beside it goes when its model
   * takes it now (MiniMax H3: the subject, once the start image is out). Never one its workflow cannot do without, nor
   * the clip a suite continues.
   */
  #removeInput(workflow, verb, args, references, held, remove, models) {
    const roles = family(workflow.pipeline).roles ?? {},
      at = remove?.input ?? remove?.held,
      list = remove?.input !== undefined ? references : held;
    if (
      !remove ||
      typeof remove !== 'object' ||
      !Number.isInteger(at) ||
      !list[at] ||
      (remove.input !== undefined) === (remove.held !== undefined)
    )
      throw problem('Entrée invalide.');
    if (list === references) {
      const ref = references[at],
        slot = workflow.references.find(item => item.id === ref.input);
      if (slot?.required || TASKS[verb]?.roles?.[roles[ref.role]?.as]?.required)
        throw problem(`${workflow.name} ne se fait pas sans « ${slot?.name || ref.label} ».`);
    }
    const kept = {
      references: references.filter((_, index) => list !== references || index !== at),
      held: held.filter((_, index) => list !== held || index !== at),
    };
    const inputs = this.#inputsOf(workflow, verb, kept.references, kept.held),
      placed = this.#placeInputs(workflow, verb, inputs, models);
    args.references = placed.given;
    return { references: placed.references, held: placed.held };
  }

  /** Stores a resolved proposal under a fresh request ID (and one-use video token) and describes it. */
  #propose(workflow, pending) {
    const requestId = randomUUID();
    // Every proposal carries a one-use token: required to run a video, and to edit any proposal.
    const approvalToken = randomUUID();
    const { prepared, args, references, approvalArgs, video, cite } = pending;
    const parameters = prepared.job.parameters;
    if (video) approvalArgs.stage = parameters.stage;
    // The verb that says which inputs go together: the card follows the rule the model is held to.
    const verb = ruleVerb(pending.call.function.name, references);
    // (0.6.476) What it holds and does not send, each by its name (heldNote), with the notes of the routing of its take
    // (routing_notes), which its model is told with its result. In the card of a video of Moodix AI, where it stays
    // greyed beside a ×, a line says it with what to do, the models of its list that take everything named; elsewhere
    // (an image of Moodix AI, made at once in the Chat, set in the Studio) it is one of its notes.
    const card = Boolean(pending.models),
      said = heldNote(workflow, pending.held),
      warning = card
        ? heldWarning(
            workflow,
            verb,
            references,
            pending.held,
            pending.models
              .filter(model => model.all && !model.off && !model.missing && model.workflowId !== workflow.id)
              .map(model => model.name),
          )
        : '';
    // (0.6.538) Whether it may start without a click, decided here and checked again by execute (#startsAlone): as
    // the settings say, unless the application holds it for the user (`waits`, hold); an image of a series follows by
    // itself once its first one was started (`follows`, next).
    const auto =
      pending.waits !== true &&
      (pending.follows === true || runsByItself(this.getConfig(), pending.media, pending.call.function.name));
    this.pending.set(requestId, { ...pending, warning, heldNote: said, approvalToken, created: Date.now(), auto });
    const continues = references.some(ref => ref.role === 'source_video');
    const roles = family(workflow.pipeline).roles ?? {};
    // (0.6.476) The inputs its card does not take out: a slot its workflow cannot do without, the clip a suite goes on.
    const fixed = references
      .map((ref, index) =>
        workflow.references.find(slot => slot.id === ref.input)?.required ||
        TASKS[verb]?.roles?.[roles[ref.role]?.as]?.required
          ? index
          : -1,
      )
      .filter(index => index >= 0);
    // What the routing says of itself, then an image the user named and this proposal leaves out
    // (worked out for each proposal, not kept with the routing: an image put in a case answers it).
    const notes = [
      ...pending.notes,
      // The LoRAs saved for the model, which the user did not choose for this creation: said
      // where they confirm, and to the model with its result.
      ...(pending.stylesSaved && pending.styles?.length ? [savedStylesNote(workflow.name, pending.styles)] : []),
      // One of them whose file is no longer in its folder: the creation is made without it.
      ...(pending.stylesMissing?.length ? [missingStylesNote(pending.stylesMissing)] : []),
      ...(cite ? [citedNote(cite.left, { ...cite, workflow: workflow.name, continues })] : []),
      // (0.6.493) In the card too: set in the Studio, which draws neither what is greyed nor the line of the card,
      // a video of Moodix AI said nothing of what it left out (relecture, G1). The card leaves it (`heldNote`).
      ...(said ? [said] : []),
    ];
    return structuredClone({
      requestId,
      call: pending.call,
      tool: pending.call.function.name,
      workflowName: workflow.name,
      args: approvalArgs,
      ...(notes.length ? { notes } : {}),
      // Left out though its workflow has a place for them (`roles`): the model is told once.
      // (0.6.209) Each with a picture of it the page may show (`previewOf`): the card of the Chat keeps the
      // image the user named in view, greyed, beside those that go.
      ...(cite
        ? {
            cited: {
              left: cite.left.map(item => {
                const preview = this.previewOf?.({ resource_id: item.id }, pending.conversationId, 'image') ?? null;
                return preview ? { ...item, preview } : item;
              }),
              roles: cite.here,
            },
          }
        : {}),
      resolution: { width: parameters.width, height: parameters.height },
      referenceCapacity: nativeWorkflowImageInputs(workflow).length,
      // The inputs this proposal holds or may still take, by role: the card shows each place
      // (DÉBUT, FIN, SUJET n). Only those the verb fills with this workflow, beside what is there:
      // the continuation of a clip by LTX 2.5 shows no case, where revise would refuse an image.
      inputRoles: openRoles(
        workflow,
        verb,
        references.map(ref => ref.input),
      ),
      referenceCount: references.length,
      // (0.6.476) The inputs it holds and does not send, greyed in its card, why in their bubble; the line saying it.
      ...(pending.held?.length
        ? {
            held: pending.held.map(item => {
              const preview = this.previewOf?.(item, pending.conversationId, item.media) ?? null;
              return { as: item.as, label: item.label, why: item.why, ...(preview ? { preview } : {}) };
            }),
          }
        : {}),
      ...(warning ? { warning } : {}),
      // (0.6.493) Its note of what it does not send, which its card says with its greyed inputs and its line.
      ...(said && card ? { heldNote: said } : {}),
      // (0.6.476) The models of a video of Moodix AI, in the list of its card (ToolCatalog.choices), and its family.
      // (0.6.493) And the verb they are listed for: what each takes in a suite is not what it takes for a new shot.
      ...(pending.models ? { models: pending.models, family: workflow.pipeline, verb } : {}),
      ...(fixed.length ? { fixedInputs: fixed } : {}),
      // Images, and videos agreed on in the conversation, may run on their own when the settings
      // allow it (a video still with its token, see execute); a sound is always confirmed.
      // (0.6.538) What the server decided (`auto`): the page asks it with « auto », the server checks it again.
      autoAllow: auto,
      ...(pending.media !== 'image' ? { mediaType: pending.media } : {}),
      // The LoRAs of the user it will be made with ([{ name, strength }]).
      ...(pending.styles?.length ? { styles: pending.styles } : {}),
      // (0.6.211) The camera it will be made with, and the sentence added to its prompt for it: the
      // prompt of the proposal stays the one written (`plan.prompt`).
      ...(pending.camera ? { camera: { ...pending.camera, sentence: cameraSentence(pending.camera) } } : {}),
      // (0.6.690) And the sentence of its Distribution (« Ajouté au prompt : »).
      ...(pending.cast ? { cast: pending.cast } : {}),
      // (0.6.549) Asked with its maquette: the page draws its guide (attachGuide) before it starts.
      ...(pending.maquette ? { maquette: true } : {}),
      approvalToken,
      // (0.6.493) How long it is kept (alive): its card greys « Générer » once that is over (relecture, M3).
      expiresIn: pending.offering ? OFFER_TTL_MS : APPROVAL_TTL_MS,
      plan: {
        defaultReferences: [],
        stage: parameters.stage,
        intention: args.intention,
        prompt: parameters.prompt,
        parameters,
        loras: (prepared.job.loras ?? []).map(({ id, strength }) => ({ id, strength })),
        references: references.map(({ url, ...ref }) => {
          // A picture of it the page may show (`previewOf`), never the copy the model was given.
          const preview = this.previewOf?.(ref, pending.conversationId, roles[ref.role]?.media) ?? null;
          return {
            ...ref,
            roleLabel: roles[ref.role]?.label || ref.role,
            ...(roles[ref.role]?.as ? { as: roles[ref.role].as } : {}),
            ...(preview ? { preview } : {}),
          };
        }),
        editable: {
          // Per input, the roles it may take instead (same media, a slot this verb fills in this
          // workflow, beside the other inputs).
          references: references.map((_, index) => referenceRoles(workflow, verb, references, index)),
          prompt: workflow.parameters.prompt?.policy === 'model',
          stages:
            workflow.parameters.stage?.policy === 'model' && args.reuse_output === undefined
              ? Object.keys(workflow.profiles ?? {})
              : [],
          // (With its inputs: a setting read only with one of them is listed when it is there.)
          parameters: editableParameters(workflow, parameters, { continues, references }),
        },
        ...(Object.keys(pending.overrides).length ? { edited: Object.keys(pending.overrides) } : {}),
      },
    });
  }

  /**
   * What a page draws the card of a creation with when it did not start it (0.6.82: begun by a page
   * reloaded since): its call, its kind, its model, its size, its prompt, its inputs, which image of
   * a series it is. Nothing of the disk.
   */
  #followView(pending, requestId) {
    const workflow = pending.prepared?.workflow,
      parameters = pending.prepared?.job?.parameters ?? {},
      roles = workflow ? (family(workflow.pipeline).roles ?? {}) : {};
    return structuredClone({
      requestId,
      call: pending.call,
      tool: pending.call.function.name,
      workflowName: workflow?.name ?? '',
      ...(pending.media !== 'image' ? { mediaType: pending.media } : {}),
      args: pending.approvalArgs ?? {},
      resolution: { width: parameters.width, height: parameters.height },
      plan: {
        stage: parameters.stage,
        prompt: parameters.prompt,
        parameters: Object.fromEntries(
          ['width', 'height', 'frames', 'fps', 'seconds', 'overlap_frames', 'stage', 'seed']
            .filter(key => parameters[key] !== undefined)
            .map(key => [key, parameters[key]]),
        ),
        references: (pending.references ?? []).map(ref => {
          const preview = this.previewOf?.(ref, pending.conversationId, roles[ref.role]?.media) ?? null;
          return {
            role: ref.role,
            roleLabel: roles[ref.role]?.label || ref.role,
            ...(preview ? { preview } : {}),
          };
        }),
      },
      ...(pending.studio ? { studio: true } : {}),
      ...(pending.bobine ? { bobine: { ...pending.bobine } } : {}),
      ...(pending.series && pending.seriesAt ? { series: { id: pending.series, ...pending.seriesAt } } : {}),
    });
  }

  /**
   * The user's own changes to a video proposal, typed in the approval dialog: the prompt, the
   * draft/final profile and any listed parameter. The proposal is resolved again (same seed
   * unless changed) and replaced by a new one, with a new token, that the user still confirms.
   */
  async revise({ requestId, approvalToken, edits }) {
    if (this.closing) throw problem('L’application est en cours de fermeture.', 409);
    const pending = this.pending.get(requestId);
    if (!alive(pending)) throw problem(EXPIRED, 409);
    if (approvalToken !== pending.approvalToken) throw problem('Cette proposition ne peut plus être modifiée.', 403);
    if (!edits || typeof edits !== 'object' || Array.isArray(edits)) throw problem('Modifications invalides.');
    // (0.6.674, cloud-moteur) Revue, une proposition CLOUD a un nouveau prix et demande un nouvel accord.
    if (pending.cloud) return this.cloud.revise(this, requestId, pending, edits);
    const workflow = await this.catalog.read(pending.args.workflow_id);
    if (workflow.digest !== pending.digest) throw problem('Le workflow a été modifié. Relancez la demande.', 409);
    // (0.6.476) `workflow`: the model chosen in the card of a video of Moodix AI; `remove`: an input taken out of it.
    const { prompt, stage, references: roleEdits, add, loras, styles, workflow: model, remove, ...edited } = edits;
    // (0.6.242) A clip filmed again: its camera may change on the proposal, as it is checked when asked; never its
    // clip, its length (the clip's) or its size (the clip's, or the one chosen when it was asked: 0.6.248).
    // `camera_start: null`: the camera is held.
    let changes = edited,
      refilm = pending.refilm;
    if (refilm) {
      const { camera, camera_start: start, pivot, ...rest } = edited;
      if (
        roleEdits !== undefined ||
        add !== undefined ||
        model !== undefined ||
        remove !== undefined ||
        ['width', 'height', 'frames', 'size'].some(key => Object.hasOwn(rest, key))
      )
        throw problem(REFILM_SAID.edited);
      if (camera !== undefined || start !== undefined || pivot !== undefined) {
        const asked = {
          camera: camera ?? refilm.camera,
          camera_start: start === undefined ? refilm.camera_start : start,
          pivot: pivot === undefined ? refilm.pivot : pivot,
        };
        refilm = { prompt: refilm.prompt, clip: refilm.clip, ...refilmCamera(asked, refilmBounds(family(workflow.pipeline))) };
      }
      changes = rest;
    }
    // The LoRAs of the user shown with the proposal in the Studio (those of its family, three at
    // most), in place of those it had: what « Générer » makes is what the Studio shows. A proposal
    // of Moodix AI came without any, and its takes never had those the user had set.
    const chosen = styles === undefined ? pending.styles : takesStyles(workflow) ? checkStyles(styles) : [];
    const args = structuredClone(pending.args),
      approvalArgs = structuredClone(pending.approvalArgs);
    let references = pending.references,
      held = pending.held ?? [];
    // The inputs follow the rule of their verb, as those the model passes (route).
    const verb = ruleVerb(pending.call.function.name, pending.references);
    if (roleEdits !== undefined) {
      ({ references } = this.#moveReferences(workflow, args, pending.references, roleEdits, verb));
      approvalArgs.references = structuredClone(args.references);
    }
    // (0.6.476) Another model chosen in the card of a video of Moodix AI (ToolCatalog.choices): the proposal made again
    // for it with the inputs of the card, as they were just placed (#rechoose). One whose files are to download keeps
    // this proposal, its download offered in the card (`offer`).
    let offer = null;
    if (model !== undefined && model !== workflow.id) {
      if (!pending.models || typeof model !== 'string')
        throw problem('Le modèle de cette proposition ne se change pas ici.');
      // (0.6.493) Not with an input added or taken out, nor LoRAs: the model chosen is asked without them (#rechoose),
      // and they went without a word (relecture, S5). The card never sends them together.
      if (add !== undefined || remove !== undefined || loras !== undefined || styles !== undefined)
        throw problem('Le modèle se change seul : les images et les LoRA se changent ensuite, sur sa carte.');
      const choice = (await this.tools.choices(verb, this.#inputsOf(workflow, verb, references, held))).find(
        item => item.workflowId === model,
      );
      if (!choice) throw problem('Ce modèle ne se choisit pas pour cette proposition.');
      if (choice.off) throw problem(choice.off);
      const target = await this.catalog.read(model);
      if (!choice.missing)
        return this.#rechoose(requestId, pending, workflow, target, { references, held, prompt, stage, edited });
      const found = await this.offerOf(target);
      if (!found?.complete)
        throw problem(`${target.name} n’est pas prêt : ${target.unavailableReason || 'un fichier manque.'}`, 409);
      offer = {
        workflowId: target.id,
        workflowName: target.name,
        family: target.pipeline,
        files: found.files,
        bytes: found.bytes,
        left: found.left,
        needsToken: found.needsToken === true,
        page: found.page || '',
        // Converted once fetched: the room it needs on the disk meanwhile (missing-file.mjs, roomText).
        ...(found.convert ? { convert: true, room: found.room } : {}),
        // (0.6.479) The engine of a new installation, which the same click prepares: about what it fetches.
        ...(found.engine ? { engine: found.engine } : {}),
      };
    }
    if (remove !== undefined) {
      ({ references, held } = this.#removeInput(workflow, verb, args, references, held, remove, pending.models));
      approvalArgs.references = structuredClone(args.references);
    }
    // An image put in a case of the card (a take of the project, a file dropped or pasted).
    if (add !== undefined) {
      references = await this.#addReference(workflow, args, references, add, pending.conversationId, verb);
      approvalArgs.references = structuredClone(args.references);
    }
    if (prompt !== undefined) {
      if (workflow.parameters.prompt?.policy !== 'model') throw problem('Le prompt est fixé par ce workflow.');
      if (typeof prompt !== 'string' || !prompt.trim()) throw problem('Le prompt ne peut pas être vide.');
      args.prompt = approvalArgs.prompt = prompt;
    }
    if (loras !== undefined) {
      // As the model would give them: { id: { enabled, strength } }, checked by the workflow.
      if (!loras || typeof loras !== 'object' || Array.isArray(loras)) throw problem('LoRA invalides.');
      args.loras = structuredClone(loras);
      approvalArgs.loras = structuredClone(loras);
    }
    if (stage !== undefined) {
      if (args.reuse_output !== undefined) throw problem('Une version finale reste en profil final.');
      if (workflow.parameters.stage?.policy !== 'model' || !workflow.profiles?.[stage])
        throw problem('Version indisponible pour ce workflow.');
      args.stage = approvalArgs.stage = stage;
    }
    const overrides = { ...pending.overrides, ...changes };
    let aspect = pending.aspect,
      aspectFollows = pending.aspectFollows === true;
    // A size the user set is theirs: the format no longer follows anything.
    const sized = overrides.width !== undefined || overrides.height !== undefined;
    // The image the video starts from (or ends on) is another one now, put in its case or given
    // that role here: the format follows it, as when the model passes it. Left as it was, a
    // landscape image added to DÉBUT was animated in the portrait of the profile.
    const framed =
      aspectFollows && !sized && !pending.sourceSize && frameOf(references) !== frameOf(pending.references);
    if (framed) aspect = await this.#frameSize(workflow, args, pending.conversationId, [], references);
    const shown = pending.prepared.job.parameters;
    if (stage !== undefined && stage !== shown.stage && !pending.sourceSize) {
      // Another version has its own scale, not another format: the picture keeps the format the
      // window shows (the size the user chose there included), at the size of the new profile.
      const width = overrides.width ?? shown.width,
        height = overrides.height ?? shown.height;
      // (The format just taken from a new first frame is the one to keep, not the one shown.)
      if (!framed && Number.isInteger(width) && Number.isInteger(height)) aspect = { width, height };
      if (sized) aspectFollows = false;
      delete overrides.width;
      delete overrides.height;
    }
    const options = {
      allowPendingReferences: true,
      // The seed the proposal came with, not the one shown: a seed the user typed is their edit,
      // and stays one at the next change (compared to itself below, it stopped being « given »:
      // the take no longer said its seed was named, and the Studio drew another).
      seed: pending.baseSeed ?? pending.prepared.job.parameters.seed,
      ...(pending.sourceSize ? { sourceSize: pending.sourceSize } : {}),
      ...(aspect ? { aspect } : {}),
      ...(pending.byHand ? { byHand: true } : {}),
    };
    let prepared;
    try {
      // A value set back to what the profile or the workflow gives is no longer an edit.
      const base = await this.catalog.prepare(args.workflow_id, args, options);
      for (const [key, value] of Object.entries(overrides))
        if (base.job.parameters[key] === value) delete overrides[key];
      // Nor is one the engine does not read with these inputs (the denoise of Krea 2 without an
      // image to modify): the take is not made with it, and is not said « modifié par vous ».
      for (const key of Object.keys(unreadParameters(workflow, references))) delete overrides[key];
      prepared = await this.catalog.prepare(args.workflow_id, args, { ...options, overrides });
    } catch (error) {
      throw problem(error.message);
    }
    // (0.6.211) A prompt made longer on the proposal still leaves room for the sentence of its camera.
    cameraFits(workflow, withCast(prepared.job.parameters.prompt, pending.cast), pending.camera);
    if (pending.args.reuse_output !== undefined && pending.prepared.job.components) {
      if (JSON.stringify(prepared.job.components) !== JSON.stringify(pending.prepared.job.components))
        throw problem('Les composants du brouillon ont changé. Créez une nouvelle proposition.');
    }
    // (0.6.310) What it says of an image named and left out reads the list of the workflows: read before
    // the proposal is given up, not after. Refused for a moment (Windows, a file being written), that
    // reading lost the proposal with the change: « Générer » then said « Cet appel a expiré ».
    const cite = await this.#cite(workflow, pending.call.function.name, references, pending.cited);
    // (0.6.476) The models of its card, read again when its inputs changed: what each takes of them.
    const now = ruleVerb(pending.call.function.name, references),
      models =
        pending.models && (roleEdits !== undefined || add !== undefined || remove !== undefined)
          ? await this.tools.choices(now, this.#inputsOf(workflow, now, references, held))
          : pending.models;
    if (pending.maquette && !references.some(ref => ref.role === 'start_image')) throw problem(MAQUETTE_START);
    this.pending.delete(requestId);
    const proposal = this.#propose(workflow, {
      ...pending,
      args,
      approvalArgs,
      prepared,
      overrides,
      references,
      held,
      ...(models ? { models } : {}),
      aspect,
      aspectFollows,
      styles: chosen,
      // Chosen on the proposal, they are no longer those taken from what was saved.
      stylesSaved: styles === undefined && pending.stylesSaved === true,
      stylesMissing: styles === undefined ? (pending.stylesMissing ?? []) : [],
      cite,
      ...(refilm ? { refilm } : {}),
      // (0.6.549) A guide drawn before the change may no longer be the video's: the page draws it again.
      ...(pending.maquette ? { maquette: { asked: true } } : {}),
      // (0.6.493) The model whose download its card offers: the proposal waits for its files (alive, OFFER_TTL_MS).
      offering: offer?.workflowId ?? null,
    });
    return offer ? { ...proposal, offer } : proposal;
  }

  /**
   * (0.6.476) The model of a video proposal of Moodix AI chosen in its card (`target`, a ready one of
   * ToolCatalog.choices): the proposal made again for it, as route() makes one for a model chosen (`chosen`), with
   * every input of the card (`references`, `held`: those greyed included): what it does not take stays greyed, and
   * goes again with a model that takes it (back to LTX 2.5, everything goes). Its prompt (the one typed on the card),
   * its intention, its seed, its version and its format stay; its length is the one asked, or the one chosen on the
   * card, brought to what it makes and said as the router says it (« Durée : 30 s → 14,38 s… »). The other settings
   * changed on the card were those of the other model: the new one's are shown.
   */
  async #rechoose(requestId, pending, workflow, target, { references: sent, held: greyed, prompt, stage, edited }) {
    const verb = ruleVerb(pending.call.function.name, sent),
      shown = pending.prepared.job.parameters,
      changed = { ...pending.overrides, ...edited },
      inputs = this.#inputsOf(workflow, verb, sent, greyed),
      media = new Map(),
      // What Moodix AI passed beside the inputs and the reserved arguments (a size it was asked): asked of this one
      // too, the router saying what it does not take.
      given = Object.fromEntries(
        Object.entries(parseArguments(pending.call)).filter(
          ([key]) => !Object.hasOwn(TASKS[verb].roles, key) && !CHOSEN_KEPT.has(key),
        ),
      );
    for (const [role, list] of Object.entries(inputs)) {
      const sources = list.map(item => {
        const source = routerSource(item);
        media.set(routerKey(source), item.media);
        return source;
      });
      given[role] = TASKS[verb].roles[role].many ? sources : sources[0];
    }
    if (prompt !== undefined && (typeof prompt !== 'string' || !prompt.trim()))
      throw problem('Le prompt ne peut pas être vide.');
    const text = prompt ?? pending.args.prompt;
    // The length chosen on the card, else the one Moodix AI asked; none: the model's own.
    // (0.6.493) As the card says it (« 10,04 s »), and kept as the length asked: the next model chosen is asked it too.
    // It was lost at the second change (10 s → MiniMax H3 Omni → LTX 2.5 made 5 s: relecture, M4).
    const overlap = verb === 'extend_video' ? (shown.overlap_frames ?? 0) : 0,
      seconds =
        Number.isFinite(changed.frames) && shown.fps > 0
          ? Math.round(((changed.frames - overlap) / shown.fps) * 100) / 100
          : pending.askedSeconds;
    const routed = await this.tools.route(
      verb,
      {
        ...given,
        workflow: target.id,
        ...(text !== undefined ? { prompt: text } : {}),
        ...(pending.args.intention !== undefined ? { intention: pending.args.intention } : {}),
        ...(Number.isFinite(seconds) ? { duration: Math.min(120, Math.max(0.1, seconds)) } : {}),
      },
      { mediaOf: async source => media.get(routerKey(source)) ?? 'image', chosen: true },
    );
    const chosen = routed.workflow,
      args = routed.args,
      pool = Object.values(inputs).flat(),
      used = new Set(),
      // The input of the card a source routed is (its name and its picture with it).
      take = keys => {
        const at = pool.findIndex(
          (item, index) => !used.has(index) && SOURCE_FIELDS.every(key => item[key] === keys[key]),
        );
        used.add(at);
        return pool[at] ?? keys;
      };
    const references = (args.references ?? []).map(ref => ({
        ...loose(take(ref)),
        input: ref.input,
        role: chosen.references.find(slot => slot.id === ref.input).role,
      })),
      held = (routed.left ?? []).map(item => {
        const found = take(sourceFields(referenceOf({ id: '' }, item.source)));
        return { ...loose(found), as: item.role, media: found.media ?? 'image', kind: item.kind, why: item.why };
      });
    // (0.6.493) The version chosen stays the proposal's through a model that has none (Wan 2.2): the next one that has
    // versions takes it again (`stageChosen`). It came back a draft (relecture, m2).
    const version = stage ?? pending.args.stage ?? pending.stageChosen ?? undefined;
    if (version !== undefined && chosen.parameters.stage?.policy === 'model' && chosen.profiles?.[version])
      args.stage = version;
    // (0.6.493) A seed typed on the card, sent with the model chosen or before it: the one made, a seed named (its take
    // says so). The proposal's own was taken in its place (relecture, m1).
    const typed = Number.isSafeInteger(changed.seed) && changed.seed >= 0 ? changed.seed : undefined;
    // The format stays the one shown, as when its version changes (revise): the size chosen on the card; else the
    // format asked, or that of the image it starts from when it follows one; else the card's.
    const sized = changed.width !== undefined || changed.height !== undefined,
      width = changed.width ?? shown.width,
      height = changed.height ?? shown.height,
      follows = pending.aspectFollows === true && !sized;
    const aspect =
      (follows ? await this.#frameSize(chosen, args, pending.conversationId, [], references) : null) ??
      (!sized && pending.aspect ? pending.aspect : null) ??
      (Number.isInteger(width) && Number.isInteger(height) ? { width, height } : null);
    const sourceSize = await this.#sourceSize(chosen, args, pending.conversationId);
    const approvalArgs = structuredClone(args);
    let prepared;
    try {
      prepared = await this.catalog.prepare(chosen.id, args, {
        allowPendingReferences: true,
        seed: typed ?? pending.baseSeed ?? shown.seed,
        ...(sourceSize ? { sourceSize } : {}),
        ...(aspect ? { aspect } : {}),
      });
    } catch (error) {
      throw problem(error.message);
    }
    // A suite is made at the rate of its clip, as when it is asked (request).
    const clip = references.find(ref => ref.role === 'source_video');
    if (clip) {
      const format = await this.#videoFormat(routerSource(clip), pending.conversationId),
        fps = prepared.job.parameters.fps;
      if (format?.fps && Number.isFinite(fps) && Math.abs(format.fps - fps) > 0.01)
        throw problem(
          `Cette vidéo est à ${fpsText(format.fps)} images/s et ${chosen.name} génère à ${fpsText(fps)} images/s : ` +
            'elle ne peut pas être prolongée telle quelle.',
        );
    }
    // The LoRAs saved for that model, as a creation asked in the Chat takes them (request): never those of the other.
    let styles = [],
      stylesSaved = false,
      stylesMissing = [];
    if (pending.saved && verb !== 'extend_video' && takesStyles(chosen)) {
      const found = await Promise.resolve(this.savedStyles(chosen.id)).catch(() => []),
        kept = Array.isArray(found) ? found : found?.kept,
        gone = Array.isArray(found) ? [] : found?.missing;
      if (Array.isArray(kept) && kept.length) {
        styles = checkStyles(kept.slice(0, 3));
        stylesSaved = true;
      }
      if (Array.isArray(gone))
        stylesMissing = gone
          .filter(style => typeof style?.name === 'string' && style.name)
          .slice(0, 3)
          .map(style => ({ name: style.name.slice(0, 300) }));
    }
    const cite = await this.#cite(chosen, pending.call.function.name, references, pending.cited),
      models = await this.tools.choices(verb, this.#inputsOf(chosen, verb, references, held));
    this.pending.delete(requestId);
    return this.#propose(chosen, {
      ...pending,
      args,
      approvalArgs,
      digest: chosen.digest,
      references,
      held,
      prepared,
      notes: [...(pending.before ?? []), ...routed.notes],
      sourceSize,
      aspect,
      aspectFollows: follows,
      overrides: {},
      styles,
      stylesSaved,
      stylesMissing,
      baseSeed: prepared.job.parameters.seed,
      // (0.6.493) The seed typed, the version and the length chosen on the card: those of the next model too.
      seedGiven: pending.seedGiven === true || typed !== undefined,
      stageChosen: version ?? null,
      askedSeconds: Number.isFinite(seconds) ? seconds : (pending.askedSeconds ?? null),
      // Its files there, the model is chosen: its 15 minutes start again (alive).
      offering: null,
      cite,
      models,
    });
  }

  /**
   * An input added by the user in the card of a proposal (`add`: { role, source }): a take
   * (`{ output, index?, conversation? }`) or a reference of the project (`{ resource }`), in the first
   * free slot of that role; every slot of it taken, it replaces the first input of that role.
   * The role is named as the family names its slots (`msr_image`) or as the verb names its roles
   * (`reference`). What route() would refuse to the model is refused here, in the user's words: a
   * slot the verb does not fill with this workflow (a last frame on a continuation: the worker
   * would run it or fail on it after « Générer », with no way to take the image out again), and
   * inputs the family does not combine.
   */
  async #addReference(workflow, args, current, add, conversationId, verb) {
    const source = add?.source;
    if (!add || typeof add.role !== 'string' || !source || typeof source !== 'object')
      throw problem('Entrée invalide.');
    const roles = family(workflow.pipeline).roles ?? {},
      named = slot => slot.role === add.role || roles[slot.role]?.as === add.role,
      slots = verbSlots(workflow, verb).filter(named);
    if (!slots.length) {
      // A place the workflow has, which a continuation leaves empty: said by its name.
      const label = (workflow.references ?? []).filter(named).map(slot => roles[slot.role]?.label)[0];
      throw problem(
        label && verb === 'extend_video'
          ? `${workflow.name} ne prend pas ${none(label)} pour la suite d’une vidéo.`
          : `${workflow.name} ne prend pas d’image à cet endroit.`,
      );
    }
    let list = [...current],
      given = [...(args.references ?? [])];
    let slot = slots.find(item => !list.some(ref => ref.input === item.id));
    if (!slot) {
      const replaced = list.findIndex(ref => slots.some(item => item.id === ref.input));
      slot = slots.find(item => item.id === list[replaced].input);
      list = list.filter((_, index) => index !== replaced);
      given = given.filter((_, index) => index !== replaced);
    }
    const apart = apartInputs(workflow, [...list.map(ref => ref.input), slot.id]);
    if (apart.length)
      throw problem(`${workflow.name} ne prend pas ces entrées ensemble : ${apartText(workflow, apart)}.`);
    let reference;
    if (typeof source.output === 'string') {
      reference = { input: slot.id, output_id: source.output };
      if (Number.isInteger(source.index) && source.index > 0) reference.output_index = source.index;
      if (typeof source.conversation === 'string' && source.conversation !== conversationId)
        reference.output_conversation = source.conversation;
    } else if (typeof source.resource === 'string') reference = { input: slot.id, resource_id: source.resource };
    else throw problem('Entrée invalide.');
    const [resolved] = await this.#resolveReferences(
      workflow,
      { references: [reference] },
      { conversationId, messages: [] },
    );
    args.references = [...given, reference];
    return [...list, resolved];
  }

  /**
   * The user gives an input another role (the model sent an image as a subject reference
   * where the user meant the first frame): each input takes the first free slot of its role.
   * As for an input added, what route() would refuse to the model is refused here.
   */
  #moveReferences(workflow, args, current, edits, verb) {
    if (!Array.isArray(edits) || edits.length > current.length) throw problem('Rôles des entrées invalides.');
    const wanted = current.map(ref => ref.role),
      roles = family(workflow.pipeline).roles ?? {};
    for (const edit of edits) {
      if (!edit || !Number.isInteger(edit.index) || !current[edit.index] || typeof edit.role !== 'string')
        throw problem('Rôles des entrées invalides.');
      // Each move is checked for itself (a slot of its media that this verb fills); what the
      // inputs make together is checked once all are moved: two references may become the
      // first and the last frame in one go. The role is named as the family names its slots
      // (`msr_image`, what a proposal lists) or as the verb names its roles (`reference`, what
      // the cases of the Studio are called): both are the same place.
      const options = movableRoles(workflow, verb, current[edit.index].role),
        target = options.find(role => role === edit.role) ?? options.find(role => roles[role]?.as === edit.role);
      if (!target) throw problem(`« ${current[edit.index].label} » ne peut pas prendre ce rôle dans ${workflow.name}.`);
      wanted[edit.index] = target;
    }
    const used = new Set();
    const inputs = wanted.map((role, index) => {
      const slot = workflow.references.find(item => item.role === role && !used.has(item.id));
      if (!slot)
        throw problem(
          `Plus de place pour « ${current[index].label} » comme ${(roles[role]?.label || role).toLowerCase()} dans ${workflow.name}.`,
        );
      used.add(slot.id);
      return slot.id;
    });
    const apart = apartInputs(workflow, inputs);
    if (apart.length)
      throw problem(`${workflow.name} ne prend pas ces entrées ensemble : ${apartText(workflow, apart)}.`);
    if (!Array.isArray(args.references) || args.references.length !== current.length)
      throw problem('Rôles des entrées invalides.');
    args.references = args.references.map((ref, index) => ({ ...ref, input: inputs[index] }));
    return {
      references: current.map((ref, index) => ({ ...ref, input: inputs[index], role: wanted[index] })),
    };
  }

  async #draftToPromote(workflow, args, conversationId) {
    if (!workflow.profiles?.final) throw problem('Ce workflow ne définit pas de profil final.');
    if (!uuid.test(args.reuse_output)) throw problem('Identifiant de brouillon invalide.');
    const draft = await this.gallery.get(conversationId, args.reuse_output, { includeImages: false });
    if (
      draft.provider !== 'native' ||
      draft.mediaType !== 'video' ||
      draft.workflowId !== workflow.id ||
      draft.parameters.workflow_digest !== workflow.digest ||
      draft.parameters.stage !== 'draft' ||
      !draft.parameters.replay_args
    )
      throw problem('Ce brouillon ne peut pas être repris avec ce workflow.');
    // (Its prompt is not compared: request() takes the draft's, whatever the call says.)
    const allowed = ['workflow_id', 'reuse_output', 'stage', 'intention'];
    if (args.stage !== 'final' || Object.keys(args).some(key => !allowed.includes(key)))
      throw problem(
        'La version finale reprend les entrées du brouillon ; seuls le profil final et l’intention sont à fournir.',
      );
    return draft;
  }

  /**
   * (0.6.114) A continuation nobody asked for (lib/unasked-suite.mjs) as the new video it stands
   * for: a call of create_video in its place (the conversation keeps that one), the format of the
   * take, and what the user reads on the proposal. null when its take cannot be made again so.
   */
  async #asNewVideo(call, conversationId, messages) {
    let asked;
    try {
      asked = parseArguments(call);
    } catch {
      return null;
    }
    const record = await this.#recordOf(asked.source, conversationId);
    if (!record) return null;
    const workflow = await Promise.resolve(this.catalog.read(record.workflowId)).catch(() => null);
    if (!workflow) return null;
    // A length the user's message speaks of is theirs: the one the call gives is kept.
    const last = (messages ?? []).findLast(message => message?.role === 'user' && !message.internal),
      said =
        typeof last?.content === 'string'
          ? last.content
          : Array.isArray(last?.content)
            ? last.content.map(part => (typeof part?.text === 'string' ? part.text : '')).join(' ')
            : '';
    const fresh = newVideoOf(asked, record, workflow, {
      roles: family(workflow.pipeline)?.roles ?? {},
      taken: TASKS.create_video.roles,
      lengthSaid: LENGTH_HINT.test(withoutNames(said)),
    });
    if (!fresh) return null;
    const output = record.outputs?.[asked.source.index ?? 0] ?? {},
      width = output.width ?? record.parameters?.width,
      height = output.height ?? record.parameters?.height,
      size = Number.isInteger(width) && Number.isInteger(height) ? { width, height } : null;
    return {
      call: { ...call, function: { ...call.function, name: 'create_video', arguments: JSON.stringify(fresh.args) } },
      size,
      ownLength: fresh.ownLength,
      note: remadeNote(output.take, { ...fresh, sized: Boolean(size) }),
    };
  }

  async #recordOf(source, conversationId) {
    if (!uuid.test(source?.output ?? '')) return null;
    const record = await this.gallery
      .get(placeOf(source, conversationId), source.output, { includeImages: false })
      .catch(() => null);
    return record?.provider === 'native' ? record : null;
  }

  /**
   * A video made by upscaling or smoothing another one shows the same footage in a format a
   * video model does not generate (larger, more frames per second): its continuation starts
   * from the video it was made from, found through the references kept with each result.
   * Slow motion is other footage (new timing), so it is its own source. Returns null when the
   * source is to be continued as it is.
   */
  async #continuationOrigin(source, conversationId) {
    let current = source;
    const undone = [];
    for (let depth = 0; depth < 8; depth++) {
      const record = await this.#recordOf(current, conversationId);
      if (
        record?.mediaType !== 'video' ||
        !transforms(record.parameters?.pipeline) ||
        record.parameters.mode === 'slow_motion'
      )
        break;
      const from = record.parameters.references?.find(ref => ref.role === 'source_video');
      const previous = from?.output_id
        ? asSource(from, placeOf(current, conversationId), conversationId)
        : from?.resource_id
          ? { resource: from.resource_id }
          : null;
      // The video it came from must still be there (in the conversation of this result unless
      // it names another, or an active resource).
      if (!previous || (await this.#mediaOf(previous, conversationId).catch(() => null)) !== 'video') break;
      undone.unshift(record.workflowName);
      current = previous;
    }
    if (!undone.length) return null;
    return {
      source: current,
      note: `La suite repart de la vidéo d’origine, avant « ${undone.join(' » puis « ')} » : un modèle vidéo prolonge au format de ses propres générations. Relancez Upscale ou Interpoler sur le résultat.`,
    };
  }

  /** Size and frame rate of a video source as far as its records tell (fps null when unknown). */
  async #videoFormat(source, conversationId, depth = 0) {
    if (source?.resource !== undefined) {
      const record = await this.resources?.activeRecord(source.resource).catch(() => null);
      return record ? { width: record.width, height: record.height, fps: null } : null;
    }
    const record = await this.#recordOf(source, conversationId);
    if (!record || record.mediaType !== 'video') return null;
    const output = record.outputs?.[source.index ?? 0] || {},
      parameters = record.parameters || {};
    let fps = Number.isFinite(parameters.fps) ? parameters.fps : null;
    if (fps === null && depth < 8 && transforms(parameters.pipeline)) {
      const from = parameters.references?.find(ref => ref.role === 'source_video');
      const previous = from?.output_id
        ? await this.#videoFormat(
            { ...asSource(from, placeOf(source, conversationId), conversationId), index: from.output_index ?? 0 },
            conversationId,
            depth + 1,
          )
        : null;
      // Smoothing multiplies the frame rate; slow motion and upscaling keep it.
      if (previous?.fps)
        fps = previous.fps * (parameters.multiplier && parameters.mode !== 'slow_motion' ? parameters.multiplier : 1);
    }
    return { width: output.width ?? parameters.width, height: output.height ?? parameters.height, fps };
  }

  /** Workflow and model family that produced an earlier result, so a continuation can stay in them. */
  async #originOf(source, conversationId, generator = false) {
    let record = await this.#recordOf(source, conversationId),
      // Where the result being read is kept: its own references are found from there.
      place = placeOf(source, conversationId);
    // An upscaled or smoothed result still belongs to the model that generated its footage.
    for (let depth = 0; generator && depth < 8 && record && transforms(record.parameters?.pipeline); depth++) {
      const from = record.parameters.references?.find(ref => ref.role?.startsWith('source'));
      const earlier = from?.output_id ? asSource(from, place, conversationId) : null,
        previous = earlier ? await this.#recordOf(earlier, conversationId) : null;
      if (!previous) break;
      record = previous;
      place = placeOf(earlier, conversationId);
    }
    if (!record) return null;
    return { workflowId: record.workflowId, pipeline: record.parameters?.pipeline };
  }

  /**
   * Width and height of the video a continuation starts from, or null when unknown.
   * A continuation is generated at its source's own size: the profile size would not match
   * the source tail it has to land on.
   */
  async #sourceSize(workflow, args, conversationId) {
    const slots = new Map(workflow.references.map(slot => [slot.id, slot]));
    const source = nativeWorkflowReferences(workflow, args).find(ref => slots.get(ref.input)?.role === 'source_video');
    if (!source) return null;
    let width, height;
    if (source.output_id !== undefined) {
      const record = await this.gallery.get(placeOf(asSource(source), conversationId), source.output_id, {
        includeImages: false,
        trashed: true,
      });
      const output = record.outputs?.[source.output_index ?? 0] || {};
      width = output.width ?? record.parameters?.width;
      height = output.height ?? record.parameters?.height;
    } else if (source.resource_id !== undefined && this.resources) {
      ({ width, height } = await this.resources.activeRecord(source.resource_id));
    }
    return Number.isInteger(width) && Number.isInteger(height) ? { width, height } : null;
  }

  /**
   * The size of the image a video starts from (else the one it ends on), to give the video its
   * format. `resolved`: the inputs of the proposal as they were resolved, when there are some; an
   * image joined to the conversation is then measured from what they kept of it (revise has the
   * proposal, not the messages).
   */
  async #frameSize(workflow, args, conversationId, messages, resolved = []) {
    const roles = FRAME_ROLES[workflow.mediaType];
    if (!roles) return null;
    const slots = new Map(workflow.references.map(slot => [slot.id, slot]));
    const given = nativeWorkflowReferences(workflow, args);
    const source = roles
      .map(role => given.find(ref => slots.get(ref.input)?.role === role))
      .find(Boolean);
    if (!source) return null;
    try {
      let width, height;
      if (source.output_id !== undefined) {
        const record = await this.gallery.get(placeOf(asSource(source), conversationId), source.output_id, {
          includeImages: false,
          trashed: true,
        });
        const output = record.outputs?.[source.output_index ?? 0] || {};
        width = output.width ?? record.parameters?.width;
        height = output.height ?? record.parameters?.height;
      } else if (source.resource_id !== undefined && this.resources) {
        ({ width, height } = await this.resources.activeRecord(source.resource_id));
      } else if (source.image !== undefined) {
        const part = chatImageParts(messages)[source.image],
          kept = resolved.find(ref => ref.image === source.image),
          attachment = part?.file ?? kept?.attachment,
          url = part?.image_url?.url ?? kept?.url;
        if (attachment && ORIGINAL_ATTACHMENT.test(attachment) && this.sourceMedia) {
          const file = await this.sourceMedia({ attachment }, conversationId);
          try {
            const bytes = Buffer.alloc(Math.min(file.info?.size ?? 262144, 262144));
            await file.handle.read(bytes, 0, bytes.length, 0);
            ({ width, height } = imageSize(bytes) ?? {});
          } finally {
            await file.handle.close();
          }
        } else if (typeof url === 'string' && url.startsWith('data:image/'))
          ({ width, height } =
            imageSize(Buffer.from(url.slice(url.indexOf(',') + 1, url.indexOf(',') + 350000), 'base64')) ?? {});
      }
      return Number.isInteger(width) && Number.isInteger(height) ? { width, height } : null;
    } catch {
      // The format is a convenience: a source that cannot be measured keeps the profile's size.
      return null;
    }
  }

  /** Media type of a verb source: a chat image, an active resource (or one of its frames) or an earlier output. */
  async #mediaOf(source, conversationId) {
    if (source.image !== undefined) return 'image';
    if (source.resource !== undefined) {
      if (!this.resources) throw problem('La bibliothèque de ressources est indisponible.');
      const record = await this.resources.activeRecord(source.resource);
      // A frame only means something for a video. The tool offers `frame` on every image role as
      // soon as the project holds one video: named on an image, it made the generator work from
      // the reduced copy kept for the model instead of the file. Left out of the call here.
      if (!record.mime.startsWith('video/')) delete source.frame;
      return record.mime.startsWith('video/') && source.frame === undefined ? 'video' : 'image';
    }
    if (!uuid.test(source.output ?? '')) throw problem('Identifiant de sortie invalide.');
    const record = await this.gallery.get(placeOf(source, conversationId), source.output, { includeImages: false, trashed: true });
    const output = record.outputs[source.index ?? 0];
    if (!output || output.removed) throw problem(ERASED_SAID);
    return record.mediaType || 'image';
  }

  /**
   * Maps each requested slot to its pixels. Chat images and video frames are compressed copies;
   * resources and earlier outputs are passed as their original files, so an upscale or a
   * continuation never works from a reduced preview.
   */
  async #resolveReferences(workflow, args, { conversationId, messages }) {
    const slots = nativeWorkflowImageInputs(workflow);
    const chatImages = chatImageParts(messages);
    const resources = new Map();
    const references = [];
    for (const source of nativeWorkflowReferences(workflow, args)) {
      const slot = slots.find(item => item.id === source.input);
      const media = family(workflow.pipeline).roles[slot.role].media;
      // An attached image is passed as the file the user gave, never as the model's compressed copy.
      const attachment = source.image !== undefined && chatImages[source.image]?.file;
      if (attachment && ORIGINAL_ATTACHMENT.test(attachment)) {
        if (!this.sourceMedia) throw problem('Le fichier original de cette source est indisponible.');
        const file = await this.sourceMedia({ attachment }, conversationId);
        try {
          if (!file.mime.startsWith(media + '/'))
            throw problem(`${slot.name || slot.id} attend ${media === 'video' ? 'une vidéo' : 'une image'}.`);
          references.push({
            ...source,
            attachment,
            original: true,
            label: 'Image ' + (source.image + 1),
            role: slot.role,
          });
        } finally {
          await file.handle.close();
        }
        continue;
      }
      // An image reference named with a frame (a request kept from before, replayed): its file all
      // the same, a frame being one of a video.
      const still =
        source.resource_id !== undefined &&
        source.frame !== undefined &&
        (await this.resources?.activeRecord?.(source.resource_id).catch(() => null))?.mime?.startsWith('image/') ===
          true;
      const original =
        source.output_id !== undefined || (source.resource_id !== undefined && (source.frame === undefined || still));
      if (original) {
        if (!this.sourceMedia) throw problem('Le fichier original de cette source est indisponible.');
        const file = await this.sourceMedia(source, conversationId);
        try {
          if (!file.mime.startsWith(media + '/'))
            throw problem(`${slot.name || slot.id} attend ${media === 'video' ? 'une vidéo' : 'une image'}.`);
          const { frame, ...whole } = source;
          // A reference that is a file of the user's is named as they name it (« #ref4 »), not by
          // the name of its file (« 297e3b9f….png »); one the application made keeps the name that
          // says what it is (« Dernière image · PRISE 25 »).
          const named =
            source.resource_id !== undefined && /\.[a-z0-9]{2,5}$/i.test(file.name || '')
              ? (await this.resources?.activeRecord?.(source.resource_id).catch(() => null))?.label
              : null;
          references.push({
            ...whole,
            original: true,
            label: named || file.name || 'Résultat précédent',
            role: slot.role,
          });
        } finally {
          await file.handle.close();
        }
        continue;
      }
      let url;
      let resource;
      if (source.resource_id !== undefined) {
        if (!this.resources) throw problem('La bibliothèque de ressources est indisponible.');
        if (!resources.has(source.resource_id))
          resources.set(source.resource_id, await this.resources.readActive(source.resource_id));
        resource = resources.get(source.resource_id);
        url = resource.frames[source.frame ?? 0]?.url;
      } else url = chatImages[source.image]?.image_url?.url;
      if (!url) throw problem('La référence demandée par le modèle est introuvable.');
      if (media !== 'image') throw problem(`${slot.name || slot.id} attend une vidéo originale.`);
      references.push({
        ...source,
        url,
        label: resource ? resource.label || resource.name : 'Image ' + (source.image + 1),
        role: slot.role,
        ...(resource ? { time: resource.frames[source.frame ?? 0]?.time } : {}),
      });
    }
    return references;
  }

  /**
   * `studio`: the user started it in the Studio (by hand, or with « Générer » on a proposal of
   * Moodix AI there). The chat model stays unloaded afterwards and the generator keeps its
   * models on the card: the user may well make another one at once.
   * (0.6.181) `bobine`: asked in the Bobine, where its take goes there ({ id, plan, from }, lib/gallery.mjs
   * `bobinePlace`). Kept with the job (the page that follows it again says « En cours » on that take) and
   * with the take made (the Bobine lays it at its place when no page was there to do it).
   */
  /**
   * A creation that failed, made again with the same settings (etats-maquette.md, 52): its proposal
   * as it ran, under a fresh request and token, for the user to start at once (« Relancer ») or to
   * change first (« Modifier la proposition »).
   */
  async again({ requestId, edit = false }) {
    if (this.closing) throw problem('L’application est en cours de fermeture.', 409);
    const ran = this.ran.get(requestId);
    if (!ran) throw problem('Cette génération ne peut plus être relancée : demandez-la de nouveau.', 409);
    const workflow = await this.catalog.read(ran.args.workflow_id);
    if (workflow.digest !== ran.digest)
      throw problem('Le workflow a changé depuis : demandez la génération de nouveau.', 409);
    // (Made again by itself, it is no longer an image of the series it was asked in.)
    const { series, follows, ...made } = structuredClone(ran);
    // A call of its own (0.6.86): the conversation keeps the one that failed with its result, and this
    // one with its own. One identifier for both gave the take of a page reloaded meanwhile to the call
    // that failed (take-recovery.mjs), and a model that wants each call once (Claude) two of them.
    // Without the other images of its series either (0.6.87): its call still named them, and a page
    // reloaded during it waited for as many takes as the series had.
    let callArgs = made.call?.function?.arguments;
    try {
      const { series: others, ...rest } = JSON.parse(callArgs);
      if (others !== undefined) callArgs = JSON.stringify(rest);
    } catch {
      // Arguments that are not JSON stay as they were.
    }
    const call = made.call && {
      ...made.call,
      id: `call_${randomUUID().replaceAll('-', '').slice(0, 24)}`,
      function: { ...made.call.function, arguments: callArgs },
    };
    const proposal = await this.#propose(workflow, { ...made, ...(call ? { call } : {}), turnId: randomUUID() });
    // (0.6.558, relecture A2) « Modifier la proposition » (`edit`): it is to be changed first, so it waits for
    // « Générer » whatever the settings say; it went off at once in the Studio, the same take that had just failed.
    if (edit === true) proposal.autoAllow = this.hold(proposal.requestId);
    return proposal;
  }
  /**
   * (0.6.612) « Refaire » of the window of a take (public/media-window.mjs): the same creation proposed again from its
   * own record (lib/remake.mjs), with a new seed: its model, its prompt and its pieces at their place, its settings,
   * its LoRAs, its camera; a clip filmed again with the same camera. Refused in the words of its button when it cannot
   * be (REMAKE_SAID). The page makes it at once, in the conversation of the take (app.js, runInStudio).
   */
  async remake({ conversationId, id, index = 0 }) {
    if (this.closing) throw problem('L’application est en cours de fermeture.', 409);
    if (!uuid.test(conversationId ?? '') || !uuid.test(id ?? '')) throw problem('Prise invalide.');
    const at = Number.isInteger(index) && index >= 0 ? index : 0;
    let record;
    try {
      // (0.6.871) A take of the bin is made again (its file is there); one erased for good is said so.
      record = await this.gallery.get(conversationId, id, { includeImages: false, trashed: true });
    } catch (error) {
      throw problem(error?.message === ERASED_SAID ? ERASED_SAID : REMAKE_SAID.gone, 404);
    }
    const output = record?.outputs?.[at];
    if (!output || output.removed) throw problem(REMAKE_SAID.gone, 404);
    // (Relecture, B8) Une prise CLOUD ne se refait pas d'ici : redemandée, elle a son prix et son accord.
    if (record.parameters?.cloud)
      throw problem('Une prise CLOUD ne se refait pas encore d’ici : redemandez-la, son prix et votre accord avec.');
    const held = remakeHeld(record);
    if (held) throw problem(held);
    let workflow;
    try {
      workflow = await this.catalog.read(record.parameters.replay_args.workflow_id);
    } catch {
      throw problem(REMAKE_SAID.model(record.workflowName || 'Son modèle'));
    }
    const verb = remakeVerb(record, workflow);
    if (!verb || !this.tools.isGenerationTool(verb)) throw problem(REMAKE_SAID.old);
    // A clip filmed again: asked as the Studio asks it, the same clip and the same camera (its own path, request()).
    const filmed = verb === REFILM ? refilmAgain(record) : null;
    if (verb === REFILM && !filmed) throw problem(REMAKE_SAID.old);
    const call = {
      id: `call_${randomUUID().replaceAll('-', '').slice(0, 24)}`,
      type: 'function',
      function: {
        name: verb,
        // (Its prompt beside it: what the conversation keeps of the call says what was made again.)
        arguments: JSON.stringify(
          filmed ?? {
            ...(typeof record.prompt === 'string' && record.prompt ? { prompt: record.prompt.slice(0, 4000) } : {}),
            remake: { output: id, ...(at ? { index: at } : {}) },
          },
        ),
      },
    };
    return this.request([call], {
      conversationId,
      turnId: randomUUID(),
      messages: [],
      byHand: true,
      remakeOf: { record, index: at },
    });
  }
  /**
   * (0.6.538) A proposal the application keeps for the user's click whatever the settings say (a video not
   * agreed on in words, lib/video-brief.mjs): it starts only with « Générer » (or « vas-y »), never by itself.
   * Returns what its page is told (`autoAllow`): false.
   */
  hold(requestId) {
    const held = this.pending.get(requestId);
    if (held) Object.assign(held, { waits: true, auto: false });
    return false;
  }

  /**
   * (0.6.538) Whether a proposal the page asks to start by itself (« auto ») may: decided when it was proposed
   * (`auto`), and the settings read again now, a setting changed meanwhile having the last word. An image of a
   * series whose first one was started follows by itself whatever they say.
   */
  #startsAlone(pending, config) {
    if (pending.auto !== true || pending.waits === true) return false;
    return pending.follows === true || runsByItself(config, pending.media, pending.call.function.name);
  }

  async execute({ requestId, permission, approvalToken, studio = false, tab = '', bobine = null, cloudAgreement }) {
    if (this.closing) throw problem('L’application est en cours de fermeture.', 409);
    // (0.6.674, cloud-moteur) Une proposition CLOUD : son accord, à ce prix, au clic (lib/cloud/creations.mjs).
    if (this.pending.get(requestId)?.cloud)
      return this.cloud.execute(this, { requestId, permission, approvalToken, cloudAgreement, tab });
    if (this.active || this.engine.busy) throw problem('Une opération GPU est déjà en cours.', 409);
    const pending = this.pending.get(requestId);
    if (!alive(pending)) throw problem(EXPIRED, 409);
    const config = this.getConfig();
    if (!config.enabled) throw problem('La génération locale est désactivée.');
    // (0.6.538) Started by itself (« auto », or an image asked without a word as before): the server decides,
    // never the page. Otherwise by the user: « once » (« Générer », « vas-y »), « always » for an image.
    const alone = permission === 'auto' || (permission === undefined && pending.media === 'image'),
      clicked = permission === 'once' || (permission === 'always' && pending.media === 'image'),
      given = alone ? this.#startsAlone(pending, config) : clicked;
    // A video or a sound, and anything started by itself, with the token of this very proposal.
    const token = pending.media !== 'image' || permission === 'auto';
    // (0.6.554) Proposed to go by itself, a setting changed since: held for the user's « Générer » (`held`), the page
    // shows it again. A 403 lost it: the page let it go, and it was to be asked again.
    if (alone && !given && pending.auto === true && pending.waits !== true && approvalToken === pending.approvalToken) {
      this.hold(requestId);
      throw Object.assign(problem('Ce réglage a changé : la création attend « Générer ».', 409), { held: true });
    }
    if (pending.media !== 'image' && (!given || approvalToken !== pending.approvalToken))
      throw problem(
        `Chaque ${pending.video ? 'vidéo' : pending.media === 'object' ? 'objet 3D' : 'son'} nécessite une ` +
          'confirmation explicite de cette proposition.',
        403,
      );
    if (!given || (token && approvalToken !== pending.approvalToken))
      throw problem('Une autorisation est nécessaire.', 403);
    if ((this.turns.get(pending.turnId) || 0) >= config.maxIterations)
      throw problem('La limite de générations est atteinte.');
    // (0.6.549) Asked with its maquette, never made without it: the page gives its guide first (attachGuide).
    if (pending.maquette && !pending.maquette.guide) throw problem(MAQUETTE_GUIDE, 409);

    const controller = new AbortController();
    let finish;
    this.finished = new Promise(resolve => {
      finish = resolve;
    });
    this.job = {
      id: randomUUID(),
      requestId,
      state: 'checking',
      progress: 'Vérification du moteur de génération…',
      controller,
      conversationId: pending.conversationId,
      media: pending.media,
      workflowName: pending.prepared?.workflow?.name ?? '',
      callId: pending.call?.id,
      // The tab whose page started it (0.6.86): reloaded, that page follows it again; another tab
      // only once this one is gone (status: owner, ownerAway).
      ...(typeof tab === 'string' && tab ? { tab: tab.slice(0, 64), tabSeen: Date.now() } : {}),
      // The user's go (0.6.93): the time of its take counts from here, to its file written (`ended`).
      began: this.now(),
      // (0.6.538) The series it is an image of: stopped, the series stops with it (cancel).
      ...(pending.series ? { series: pending.series } : {}),
    };
    this.pending.delete(requestId);
    // (0.6.538) An image of a series started: the next ones follow by themselves (next).
    const series = pending.series ? this.series.get(pending.series) : null;
    if (series) series.agreed = true;
    try {
      this.ran.set(requestId, structuredClone(pending));
      if (this.ran.size > 32) this.ran.delete(this.ran.keys().next().value);
    } catch {
      // Not to be copied: it cannot be made again, it still runs.
    }
    if (studio === true) pending.studio = true;
    const place = studio === true ? bobinePlace(bobine) : null;
    if (place) pending.bobine = place;
    this.job.studio = pending.studio === true;
    try {
      this.job.view = this.#followView(pending, requestId);
    } catch {
      // Without it a page that did not start it shows its percentage alone, as before.
    }
    clearTimeout(this.keepTimer);
    clearTimeout(this.owedTimer);
    let client;
    try {
      if ((await this.catalog.read(pending.args.workflow_id)).digest !== pending.digest)
        throw problem('Le workflow a été modifié. Une nouvelle autorisation est nécessaire.', 409);
      // The previous run of this workflow at this size paces the progress bar.
      this.job.timingKey = timingKey(
        pending.args.workflow_id,
        pending.prepared.job?.parameters,
        pending.references.length,
      );
      this.job.clock = new ProgressClock(await this.timing?.reference(this.job.timingKey).catch(() => null));
      await this.#checkResources(pending);
      client = this.clientFactory();
      if (!(await client.status({ signal: controller.signal })).idle)
        throw problem('Le moteur de génération exécute déjà une tâche. Attendez sa fin.', 409);
      // The sources are staged first, so everything the worker can check without the GPU (a
      // source video of the wrong format, an unreadable image) fails here, while the chat
      // model is still loaded.
      const prepared = await this.#prepareJob(pending, client, controller.signal);
      await client.preflight(prepared.job, { signal: controller.signal });
      controller.signal.throwIfAborted();
      if (permission === 'always') await this.saveConfig({ ...config, autoAllow: true });
      controller.signal.throwIfAborted();
      this.turns.set(pending.turnId, (this.turns.get(pending.turnId) || 0) + 1);
      if (this.turns.size > 256) this.turns.delete(this.turns.keys().next().value);
      // Each reference this creation starts from: a use (the least used leave the model's list first).
      void this.resources?.used?.(pending.references.map(ref => ref.resource_id ?? ref.resource)).catch(() => {});
      this.job.state = 'unloading';
      // A remote chat model holds nothing on the card: there is nothing of it to free. Nor after an
      // image of a series, which left the local one out.
      this.job.progress =
        this.engine.local === false || this.owed || this.chatApart()
          ? 'Préparation de la génération…'
          : 'Libération du modèle et du projecteur…';
      this.job.clock.mark('unloading');
      this.run(pending, client, controller, prepared).finally(finish);
      return this.status();
    } catch (error) {
      // (Its count stops where it failed: the release that follows is not its.)
      this.job.ended ??= this.now();
      // Staged copies of the sources are removed with the worker's release.
      await client?.free({ timeoutMs: RELEASE_TIMEOUT_MS }).catch(() => {});
      // (0.6.314) Stopped by the user while the engine is checked (cold, it starts in some sixteen
      // seconds): said stopped, as a creation stopped once it runs (run()). Another tab, or the page
      // reloaded, read « error » and the words of the runtime, « This operation was aborted ».
      const stopped = controller.signal.aborted;
      this.job.state = stopped ? 'cancelled' : 'error';
      this.job.error = stopped ? 'Génération arrêtée.' : error.message;
      finish();
      // What an earlier creation left loaded is still there: its time starts again.
      if (this.kept) this.#keep(this.kept);
      // And the chat model the images of a series left out is still owed.
      if (this.owed) this.#owe(this.owed);
      throw error;
    }
  }

  /** The approved job with its sources staged where the worker reads them. */
  async #prepareJob(pending, client, signal) {
    const staged = await this.#stageReferences(pending, client, signal);
    const prepared = structuredClone(pending.prepared);
    if (pending.styles?.length) prepared.job.styles = structuredClone(pending.styles);
    // (0.6.211) The camera chosen: its fixed sentence after the prompt, here alone, for whatever asked
    // (the Studio; the Chat and the Bobine with lot 15). What is kept of the take is the prompt as it
    // was written, the choice and the sentence beside it (#saveRecord).
    // (0.6.690) The « Toujours » of its Distribution before it, the same way.
    if (pending.cast && typeof prepared.job.parameters.prompt === 'string')
      prepared.job.parameters.prompt = withCast(prepared.job.parameters.prompt, pending.cast);
    if (pending.camera) prepared.job.parameters.prompt = withCamera(prepared.job.parameters.prompt, pending.camera);
    // (0.6.242) The camera of a clip filmed again: its poses and the point it turns around, read by the engine.
    if (pending.refilm) Object.assign(prepared.job.parameters, refilmParameters(pending.refilm));
    // The name of the file to come (lib/output-names.mjs): the time it starts, its model, a short
    // suffix. The engine puts it in the folder of its kind and says where in its answer.
    prepared.job.outputName = creationName(prepared.workflow.name);
    const slots = nativeWorkflowImageInputs(prepared.workflow);
    prepared.job.references = pending.references.map(ref => ({
      input: ref.input,
      role: slots.find(slot => slot.id === ref.input)?.role || 'img2img',
      path: staged[ref.input].path,
    }));
    // (0.6.549) The guide of the maquette, read by « Layout to Render » (its LoRA added by generation.ownJob): already
    // where the engine reads its inputs (lib/maquette.mjs), checked against this job when it was given.
    if (pending.maquette?.guide) {
      prepared.job.references.push({ input: 'guide-1', role: 'reference_video', path: pending.maquette.guide });
      prepared.job.maquette = true;
    }
    return prepared;
  }

  /** (0.6.549) The proposal a guide is drawn for, before its frames are read: one asked with its maquette. */
  guideWanted(requestId) {
    const pending = this.pending.get(requestId);
    if (!alive(pending)) throw problem(EXPIRED, 409);
    if (!pending.maquette) throw problem('Cette proposition n’a pas de maquette.');
    return pending;
  }

  /** (0.6.549) The guide written (lib/maquette.mjs, guide), given to its proposal: of its size and of its length. */
  attachGuide(requestId, guide) {
    const pending = this.guideWanted(requestId),
      { width, height, frames } = pending.prepared.job.parameters;
    if (guide.width !== width || guide.height !== height || guide.frames !== frames) throw problem(MAQUETTE_MISMATCH);
    pending.maquette = { asked: true, guide: guide.path };
    return { attached: true, width, height, frames };
  }

  async #checkResources(pending) {
    for (const id of new Set(pending.references.map(ref => ref.resource_id).filter(Boolean)))
      await this.resources.activeRecord(id);
  }

  /** Writes reference pixels and source videos where the worker can read them. */
  async #stageReferences(pending, client, signal) {
    const staged = {};
    const uploaded = new Map();
    for (const [index, ref] of pending.references.entries()) {
      signal.throwIfAborted();
      if (ref.original) {
        staged[ref.input] = await client.stage(await this.sourceMedia(ref, pending.conversationId), { signal });
        continue;
      }
      if (!uploaded.has(ref.url)) {
        const png = ref.url.startsWith('data:image/png');
        uploaded.set(
          ref.url,
          await client.upload(Buffer.from(ref.url.split(',')[1], 'base64'), {
            filename: `atelier-${this.job.id}-${index}.${png ? 'png' : 'jpg'}`,
            mime: png ? 'image/png' : 'image/jpeg',
            signal,
          }),
        );
      }
      staged[ref.input] = uploaded.get(ref.url);
    }
    return staged;
  }

  async run(pending, client, controller, prepared) {
    const job = this.job;
    const signal = controller.signal;
    try {
      // The workflow may have been edited while the engine status was checked.
      if ((await this.catalog.read(pending.args.workflow_id)).digest !== pending.digest)
        throw problem('Le workflow a été modifié. Une nouvelle autorisation est nécessaire.', 409);
      // The local chat model leaves the card; a remote one stays where it is, ready for the next words. (Cartes
      // graphiques) So does a local one on other cards than the generation's, all of it there: decided once, here.
      job.chatStays = this.engine.local !== false && this.chatApart() === true;
      if (this.engine.local !== false && !job.chatStays) await this.engine.stop();
      // (0.6.451) The dictation on the card leaves it too, whatever the chat model; it runs on the processor
      // until the generation ends.
      await this.releaseCard().catch(() => {});
      signal.throwIfAborted();
      await this.#checkResources(pending);
      prepared ??= await this.#prepareJob(pending, client, signal);
      if (prepared.workflow.digest !== pending.digest) throw problem('Le workflow a été modifié avant son exécution.');

      job.state = 'generating';
      job.progress = 'Génération en cours…';
      job.clock?.mark('generating');
      const started = this.now();
      const result = await client.run(prepared.job, {
        signal,
        mediaType: pending.media,
        onProgress: value => {
          // The picture so far replaces the one before: one small image in memory, no more.
          if (value?.preview) {
            job.preview = { ...value.preview, seq: (job.preview?.seq ?? 0) + 1 };
            return;
          }
          job.progress = progressLabel(value, pending.media);
          job.clock?.mark(milestone(value), value);
        },
      });
      // Its file is written (0.6.93): the time of the take stops here, whatever comes after it.
      job.ended = this.now();
      job.record = await this.#saveRecord(pending, prepared, result, {
        total_ms: Math.round(job.ended - job.began),
        prepare_ms: Math.round(started - job.began),
        engine_ms: Math.round(job.ended - started),
      });
    } catch (error) {
      // Stopped or failed: its count stops there.
      job.ended ??= this.now();
      // Said in the user's words when it is known (the card out of memory): what the engine says
      // of it is in its journal.
      const asked = prepared?.job?.parameters ?? {};
      job.error = signal.aborted
        ? 'Génération arrêtée.'
        : explainFailure(error.message, {
            media: pending.media,
            width: asked.width,
            height: asked.height,
            frames: asked.frames,
            fps: asked.fps,
            overlap: asked.overlap_frames,
            continues: (pending.references ?? []).some(ref => ref.role === 'source_video'),
          });
    } finally {
      // The Studio works without the chat model: it comes back when a message or a style asks for it.
      // A remote chat model needs no card: the generator keeps its models for the next creation, as
      // in the Studio, and gives them back after a while without one.
      // (Cartes graphiques) A local one that stayed on its own cards is as a remote one: nothing to bring back.
      const reload =
        !pending.studio && pending.conversationId !== STUDIO_ID && this.engine.local !== false && !job.chatStays;
      // An image of a series made, and others to come (next): the chat model would be loaded to be
      // unloaded at once. It stays out and the generator keeps its models, as in the Studio, until
      // the last image, or until the series stops (#owe).
      const between = reload && !job.error && !this.closing && (this.series.get(pending.series)?.prompts.length ?? 0) > 0;
      if (between) this.#owe(pending.series);
      // (It comes back with this creation; one of the Studio leaves what is owed as it is.)
      else if (reload) this.#settle();
      await this.#handBackGpu(job, client, pending.media, signal, reload && !between);
      // The time without a next image is counted from the end of this one (unless it has begun).
      if (this.owed && this.job === job) this.#owe(this.owed);
    }
  }

  async #saveRecord(pending, prepared, result, took) {
    const { job: resolved, workflow } = prepared;
    // What was made, where the engine decides it: a video that follows another has that one's
    // length, rate and shape, not those the workflow asked for. An upscale or a smoothing has no
    // such parameter at all: the engine says the rate and the frame count of the file it wrote
    // beside them (without them the record of a smoothed clip said neither, and its length and
    // its rate could only be guessed from the clip it came from).
    const told = result.metadata ?? {},
      drawn = told.parameters ?? {},
      made = Object.fromEntries(
        ['frames', 'fps', 'width', 'height']
          .map(key => [key, Number.isFinite(drawn[key]) || !['frames', 'fps'].includes(key) ? drawn[key] : told[key]])
          .filter(([, value]) => Number.isFinite(value)),
      );
    // The size of a file as the engine measured it: kept with its output (an upscale's is in none
    // of its parameters, and was only known once the page had measured it).
    const sizeOf = output =>
      [output?.width, output?.height].every(value => Number.isInteger(value) && value > 0 && value <= 131072)
        ? { width: output.width, height: output.height }
        : {};
    const parameters = {
      ...resolved.parameters,
      ...made,
      reference_count: pending.references.length,
      reference_capacity: nativeWorkflowImageInputs(workflow).length,
      reference_mode: pending.references.length ? 'pixels' : 'not_provided',
      reference_default_count: 0,
      reference_defaults: [],
      workflow_digest: workflow.digest,
      // What the engine alone took, as before 0.6.93: its models loaded, the computation, the file.
      generation_duration_ms: took.engine_ms,
      runner_duration_ms: took.engine_ms,
      // How long the take took (0.6.93): from the user's go to its file written (`total_ms`), of which
      // the checks, its sources and the chat model leaving the card before the engine (`prepare_ms`),
      // and the engine (`engine_ms`). Never written into the file (lib/media-info.mjs).
      generation_time: took,
      pipeline: resolved.pipeline,
      loras: resolved.loras.map(({ id, strength }) => ({ id, strength })),
      references: pending.references.map(({ url, ...ref }) => ref),
      replay_args: structuredClone(pending.args),
      native_components: resolved.components,
      ...(pending.args.reuse_output ? { reused_from: pending.args.reuse_output } : {}),
      // (0.6.612) The take it is made again from (« Refaire »).
      ...(pending.remadeFrom ? { remade_from: { ...pending.remadeFrom } } : {}),
      // (0.6.624) The versions asked together it is one of (« − 1 + » of the Studio): one pile in the Archives.
      ...(pending.versions ? { versions: pending.versions } : {}),
      ...(result.metadata?.continuation ? { continuation: result.metadata.continuation } : {}),
      ...(Object.keys(pending.overrides ?? {}).length ? { user_overrides: structuredClone(pending.overrides) } : {}),
      ...(pending.notes?.length || pending.heldNote
        ? { routing_notes: [...(pending.notes ?? []), ...(pending.heldNote ? [pending.heldNote] : [])] }
        : {}),
      ...(pending.styles?.length ? { styles: structuredClone(pending.styles) } : {}),
      // A seed the user named (asked for, or set on the proposal), not one drawn: the Studio gives it
      // back with the settings of the take, and draws a new one otherwise.
      ...(pending.seedGiven || pending.overrides?.seed !== undefined ? { seed_given: true } : {}),
      // (0.6.211) The camera it was made with, and the sentence its prompt was given for it: the Studio
      // puts the choice back with the settings of the take, its page names it, its file keeps both.
      ...(pending.camera ? { camera: { ...pending.camera }, camera_prompt: cameraSentence(pending.camera) } : {}),
      // (0.6.690) The sentence of its Distribution, beside its prompt: a take made again from it is not given it twice.
      ...(pending.cast ? { cast_prompt: pending.cast } : {}),
      // (0.6.242) The camera it was filmed again with: the Studio puts it back in its tool (orbitOf).
      ...(pending.refilm ? { refilm: refilmSheet(pending.refilm) } : {}),
      // (0.6.549) Guided by the maquette of the Studio (its guide is not kept: it is drawn again from the image).
      ...(pending.maquette?.guide ? { maquette: true } : {}),
    };
    // (0.6.248) Its size is the one it was filmed at (`width` × `height`, chosen or not): the size of its clip,
    // given to the engine to compare with the file, is not kept.
    if (pending.refilm) for (const key of ['source_width', 'source_height']) delete parameters[key];
    // With prompt enhancement the image was generated from the rewritten prompt: keep it beside the request.
    const used = result.metadata?.parameters?.prompt;
    if (resolved.parameters.expandPrompt && typeof used === 'string' && used.trim())
      parameters.expanded_prompt = used.slice(0, 16000);
    delete parameters.prompt;
    const record = {
      ...(pending.media !== 'image' ? { mediaType: pending.media } : {}),
      provider: 'native',
      id: this.job.id,
      conversationId: pending.conversationId,
      // The call it answers (0.6.82): its conversation finds it by it when the page that asked is gone.
      ...(pending.call?.id ? { callId: pending.call.id } : {}),
      // (0.6.181) Its place in the bobine it was asked in: found again there when no page laid it.
      ...(pending.bobine ? { bobine: { ...pending.bobine } } : {}),
      workflowId: pending.args.workflow_id,
      workflowName: workflow.name,
      // Verbs without a prompt (upscale, interpolate) are labelled by what was done to which source.
      // (0.6.211) As it was written: the sentence of the camera the job was given after it is kept
      // beside it (`camera_prompt`), or a take made again from this one would have it twice.
      // (0.6.242) A clip filmed again from another camera is the same scene: its prompt is that of its clip.
      // (0.6.506) The verb said as the page says it (« Agrandissement · #ref1 »): the name of its function
      // (« upscale · #ref1 ») named the conversation of an Agrandir begun in the Studio.
      prompt:
        (pending.refilm
          ? pending.refilm.prompt
          : pending.camera || pending.cast
            ? pending.prepared?.job?.parameters?.prompt
            : resolved.parameters.prompt) ||
        [madeName(pending.call.function.name), ...pending.references.map(ref => ref.label)].join(' · '),
      parameters,
      createdAt: new Date().toISOString(),
      outputs: result.outputs.map(source => ({ source, ...sizeOf(source) })),
    };
    const persist = this.persist();
    let saved;
    try {
      saved = await this.gallery.put(record, { persist });
    } catch (error) {
      if (!persist) throw error;
      // (0.6.402) By what it is: « de l'image » was said of a video and of a sound too.
      const made = { video: 'de la vidéo', audio: 'du son', object: 'de l’objet 3D' }[pending.media] ?? 'de l’image';
      this.job.warning = `Historique ${made} non enregistré : ${error.message} Les liens restent disponibles dans cette session.`;
      saved = await this.gallery.put(record, { persist: false });
    }
    // Its sheet goes into its own file (16/11): the image, the clip or the sound says by itself what
    // made it, whatever its name becomes. With its number of take, known now. Never fatal: it is made.
    if (this.stamp)
      try {
        await this.stamp(saved);
      } catch (error) {
        console.error('Fiche de la création non écrite dans son fichier :', error.message);
      }
    return saved;
  }

  /** Size on disk of the chat model and of its vision projector: about what they take once loaded. */
  async #chatBytes() {
    // A remote chat model comes back to no memory of this computer.
    if (this.engine.local === false) return 0;
    const config = this.engineConfig?.() ?? {};
    let total = 0;
    for (const path of [config.modelPath, config.projectorPath])
      if (typeof path === 'string' && path)
        try {
          total += (await stat(path)).size;
        } catch {}
    return total;
  }

  /**
   * Releases the generator, then reloads the chat model unless `reload` is false; a failed
   * release blocks the GPU until recover().
   */
  async #handBackGpu(job, client, media, signal, reload = true) {
    job.executionError = job.error || '';
    // The creation itself is there, or nothing is: the picture so far has had its time.
    job.preview = null;
    // The Studio goes on without the chat model, and its next creation is most often made by
    // the same models: after a success they stay on the card, and only the copies of the
    // sources are removed. yieldGpu() gives the card back when the chat model is wanted.
    const keep = !reload && !job.error && !this.closing;
    if (keep) {
      // Kept when the generator says so: it lets go by itself when main memory is short.
      const left = await client.free({ keep: true, timeoutMs: RELEASE_TIMEOUT_MS }).catch(() => null);
      if (left?.kept) this.#keep(client);
      else {
        clearTimeout(this.keepTimer);
        this.kept = null;
      }
    } else {
      job.state = 'releasing';
      job.progress = 'Libération du moteur de génération…';
      job.clock?.mark('releasing');
    }
    let released = false;
    if (!keep)
      try {
        // What an earlier creation of the Studio left loaded goes too: it may sit in the other
        // engine than the one that ran this job.
        await this.yieldGpu();
        // The chat model comes back next: the generator is told how much memory that takes.
        await client.free({ timeoutMs: RELEASE_TIMEOUT_MS, reserve: await this.#chatBytes() });
        released = true;
        this.gpuBlocked = false;
      } catch (error) {
        this.gpuBlocked = true;
        job.error = `${job.error || ''} Libération du moteur de génération non confirmée : ${error.message}`.trim();
      }
    if (released && reload && !this.closing) {
      job.state = 'restarting';
      job.progress = 'Rechargement du modèle et de la vision…';
      job.clock?.mark('restarting');
      try {
        await this.#startChat();
      } catch (error) {
        job.error = `${job.error || ''} ${error.message}`.trim();
      }
    }
    job.state = job.error ? (signal.aborted ? 'cancelled' : 'error') : 'done';
    job.progress =
      job.error ||
      { video: 'Vidéo prête pour vérification.', audio: 'Son prêt à écouter.', object: 'Objet 3D prêt.' }[media] ||
      'Image prête pour vérification.';
    if (job.state === 'done' && job.clock && job.timingKey)
      await this.timing?.save(job.timingKey, job.clock.timeline()).catch(() => {});
  }

  async recover() {
    if (this.closing || !this.gpuBlocked || !this.job || !['error', 'cancelled'].includes(this.job.state))
      throw problem('Aucune libération à reprendre.', 409);
    const job = this.job;
    job.state = 'releasing';
    let finish;
    this.finished = new Promise(resolve => {
      finish = resolve;
    });
    try {
      await this.clientFactory().free({ timeoutMs: RELEASE_TIMEOUT_MS });
      this.gpuBlocked = false;
      job.error = job.executionError || '';
      job.state = job.error ? (job.controller.signal.aborted ? 'cancelled' : 'error') : 'done';
      job.progress = job.error || 'GPU libéré. Le modèle peut redémarrer.';
      return this.status();
    } catch (error) {
      job.state = 'error';
      job.error = error.message;
      throw error;
    } finally {
      finish();
    }
  }

  /**
   * (0.6.144) A proposal brought to the size a film is made at (a plan of the montage), as a size
   * chosen in the Studio is: a final when that is a large picture for its model (more than one and a
   * half times its draft), then that very size when the model lets it be set. A continuation keeps
   * the size of its video. What cannot be changed is left as it was proposed, at its own size.
   * (Without it a plan was made as a draft at the small size of its model: 512 × 288 for a film of
   * 1344 × 768, seen on the card on 20/11.)
   */
  async sized(proposed, size) {
    const width = Number(size?.width),
      height = Number(size?.height),
      held = proposed?.requestId ? this.pending.get(proposed.requestId) : null;
    if (!held || held.sourceSize || !Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return proposed;
    let now = proposed;
    const again = edits => this.revise({ requestId: now.requestId, approvalToken: now.approvalToken, edits }),
      settable = key => now.plan.editable.parameters.some(item => item.key === key);
    try {
      const shown = now.plan.parameters;
      if (now.plan.editable.stages.includes('final') && shown.stage !== 'final' && width * height > shown.width * shown.height * 1.5)
        now = await again({ stage: 'final' });
      if ((now.plan.parameters.width !== width || now.plan.parameters.height !== height) && settable('width') && settable('height'))
        now = await again({ width, height });
    } catch {
      // (A size its model does not take: made at the one it was brought to.)
    }
    return now;
  }

  /**
   * (0.6.144) What a proposal just made would be created with, and in how long: `{ workflowName,
   * seconds, expected }`, the proposal itself being let go (nothing is kept of the request). Asked
   * by the montage before a series of plans, so that the user agrees knowing the model and the
   * time. `seconds`: the length of the clip that model would make (it may not be the one asked);
   * not said of a continuation, whose frames count what it takes back of its video. `expected`:
   * { seconds, exact } from the creations made here before (ProgressHistory.expected), when there is one.
   */
  async foreseen({ requestId, workflowName = '', missing } = {}) {
    const held = requestId ? this.pending.get(requestId) : null;
    // (A workflow that lacks a file is no proposal: said as such, with its name and, 0.6.153, what its
    // download is: its files, their size, what is left of one stopped.)
    if (!held) return { workflowName, ...(missing ? { missing: typeof missing === 'object' ? missing : true } : {}) };
    this.pending.delete(requestId);
    const parameters = held.prepared?.job?.parameters ?? {},
      continues = held.references?.some(ref => ref.role === 'source_video'),
      seconds = !continues && parameters.frames > 0 && parameters.fps > 0 ? Math.round((parameters.frames / parameters.fps) * 1000) / 1000 : null,
      expected = (await this.timing?.expected?.(held.args.workflow_id, parameters, held.references?.length ?? 0).catch(() => null)) ?? null;
    return {
      workflowName: held.prepared?.workflow?.name ?? workflowName,
      ...(seconds ? { seconds } : {}),
      ...(expected ? { expected } : {}),
    };
  }

  cancel({ requestId, jobId } = {}) {
    const held = requestId && !jobId ? this.pending.get(requestId) : null;
    if (held) {
      this.pending.delete(requestId);
      // A proposal of a series let go (refused, stopped, left out for an image the user named): the
      // series ends with it, its prompts are not kept, and the chat model it left out comes back.
      if (held.series) void this.endSeries({ series: held.series });
      return this.status();
    }
    if ((requestId && this.job?.requestId !== requestId) || (jobId && this.job?.id !== jobId))
      throw problem('Cette génération n’est plus la tâche courante.', 409);
    // (0.6.538) A stop stops for real: the engine at once (its worker stopped, lib/generation-worker.mjs), and the
    // series of an image being made with it, whose next images no page may ask any more.
    // (0.6.554) Only while it is made: over, the card still held (`gpuBlocked`), a stop takes nothing away.
    const making = this.job && !['done', 'error', 'cancelled'].includes(this.job.state);
    if (this.job?.series && making) this.series.delete(this.job.series);
    this.job?.controller.abort();
    return this.status();
  }

  async close() {
    this.closing = true;
    clearTimeout(this.owedTimer);
    this.cancel();
    await this.finished;
    // (0.6.678, cloud-moteur) Ce que les créations CLOUD écrivent encore dans le dossier des données (registre,
    // réglages) : fini avant que l'application dise qu'elle est fermée.
    await this.cloud?.close?.();
    await this.yieldGpu();
  }
}
