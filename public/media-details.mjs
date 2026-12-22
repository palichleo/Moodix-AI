/**
 * (0.6.611) What the panel of the window of a take says, in lines (claude_design, « la fenêtre d'un média »): no DOM
 * here, only what each line says, for the page and its tests.
 * - the essential: Modèle (its short name, the whole one in its bubble), « Format · Résolution » on one line, Durée (a
 *   clip, a sound) or Finesse (an object in 3D), Date;
 * - « Plus de détails »: Seed, Temps de génération, then the settings of its model that mean something to the user, in
 *   words, model by model (claude_design/fenetre-media-plan.md, § 3), and Fichier. Never its JSON, never a value of
 *   the inside of a model (a denoise at 1 without an image to modify, tiles, a largest side of 0, the attention…).
 * A line: { label, value, mono, title?, lines? (several values, one a line), text? (a long text, under its label),
 * copy? (its value copied by a button) }.
 */
import { formatOf } from './formats.mjs';
import { generationTime, takeTime } from './generation-time.mjs';
import { takeSeconds } from './take-length.mjs';
import { cameraLabel, cameraOf, cameraSentence } from './camera.mjs';
import { orbitLabel, orbitOf } from './camera-orbit.mjs';
import { nommer } from './camera/geste.mjs';
import { LAYOUT_NAMES, layoutOf } from './layout-boxes.mjs';
import { detailWord } from './objects.mjs';
import { CHOICE_NAMES, VALUE_NAMES } from './setting-names.mjs';
import { cloudTake } from './studio-cloud.mjs';

const NBSP = String.fromCharCode(0xa0);
/** « Bruitages » for « Bruitages (MOSS-SoundEffect v2) »: a model without what its brackets add; whole otherwise. */
export const shortModel = name => {
  const whole = String(name ?? '').trim();
  return whole.replace(/\s*\([^()]*\)\s*$/, '') || whole;
};
/** A number as the page writes it: « 4,5 », « 0,8 », « 24 ». */
export const figure = value => String(Math.round(Number(value) * 1000) / 1000).replace('.', ',');
/** « 05.04 S » under a minute, « 1:45 » beyond (reference-maquettes.md, « Durées, en mono »). */
export const lengthWord = value =>
  value >= 60
    ? Math.floor(value / 60) + ':' + String(Math.floor(value % 60)).padStart(2, '0')
    : (Math.round(value * 100) / 100).toFixed(2).padStart(5, '0') + ' S';
/** « PNG · 1,4 Mo »: the kind of a file by its name (or its type), and its size when it is known. */
export function fileWord(name, { bytes = null, type = '' } = {}) {
  const extension = /\.([a-z0-9]{2,5})$/i.exec(String(name ?? ''))?.[1] ?? String(type).split('/')[1] ?? '';
  const kind = extension.replace(/^jpeg$/i, 'jpg').toUpperCase();
  if (!(Number(bytes) > 0)) return kind || 'Fichier';
  const size =
    bytes >= 1024 ** 2
      ? figure(Math.round((bytes / 1024 ** 2) * 10) / 10) + NBSP + 'Mo'
      : Math.ceil(bytes / 1024) + NBSP + 'Ko';
  return kind ? `${kind} · ${size}` : size;
}
/** A date as the window says it: « 4 déc., 04:17 », the year when it is not this one. */
export function dateWord(value, now = new Date()) {
  const date = value ? new Date(value) : null;
  if (!date || !Number.isFinite(date.getTime())) return '';
  return date.toLocaleString('fr-FR', {
    day: 'numeric',
    month: 'short',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
// The verbs whose take has no prompt of its own: its record names what was done to which source.
const PROMPTLESS = new Set(['realesrgan_video', 'realesrgan_image', 'seedvr2', 'rife']);
/** Whether a take has a prompt to show: never an object in 3D, nor an upscale nor an interpolation. */
export const hasPrompt = (record, media) =>
  media !== 'object' && !PROMPTLESS.has(record?.parameters?.pipeline) && Boolean(String(record?.prompt ?? '').trim());

/**
 * The essential of a take: Modèle, « Format · Résolution », Durée or Finesse, Date. `size`: its width and height as
 * known now (its record, then its file); `seconds`: its length as known now.
 */
export function essentials(record, media, { width, height, seconds } = {}, now = new Date()) {
  const name = String(record?.workflowName ?? '').trim(),
    lines = [{ key: 'model', label: 'Modèle', value: shortModel(name) || 'Non disponible', title: name }];
  // (0.6.714) A take made by a CLOUD model: by which account, and what it cost.
  const cloud = cloudTake(record);
  if (cloud) lines.push({ key: 'cloud', label: 'CLOUD', value: cloud.value || 'Non disponible', title: cloud.title });
  if (media === 'image' || media === 'video') {
    const known = width > 0 && height > 0,
      format = known ? (formatOf(width, height)?.id ?? 'Autre') : '';
    lines.push({
      key: 'format',
      label: 'Format',
      value: known ? `${format} · ${width} × ${height}` : 'Non disponible',
      mono: true,
    });
  }
  if (media === 'video' || media === 'audio') {
    const value = seconds > 0 ? lengthWord(seconds) : 'Non disponible';
    lines.push({ key: 'length', label: 'Durée', value, mono: true });
  }
  if (media === 'object') {
    const detail = detailWord(record?.parameters?.detail);
    lines.push({ key: 'detail', label: 'Finesse', value: detail || 'Non disponible' });
  }
  const date = dateWord(record?.createdAt, now);
  lines.push({ key: 'date', label: 'Date', value: date || 'Non disponible', mono: true });
  return lines;
}

/** The length of a take as its record says it, in seconds; 0 when it does not. */
export const recordSeconds = record => takeSeconds({ parameters: record?.parameters ?? {} }) || 0;

const yes = (value, [on, off]) =>
  [true, 1, 'true'].includes(value) ? on : [false, 0, 'false'].includes(value) ? off : '';
const LANGUAGES = {
  en: 'Anglais',
  fr: 'Français',
  es: 'Espagnol',
  de: 'Allemand',
  it: 'Italien',
  pt: 'Portugais',
  ja: 'Japonais',
  zh: 'Chinois',
  ko: 'Coréen',
};
/**
 * The settings of each model that mean something to the user, in the order said, by the key of its family
 * (`parameters.pipeline`): [key, label, how its value is said]. A setting the take does not have is not said.
 */
const SETTINGS = {
  krea2: ['steps', 'cfg', 'denoise', 'expandPrompt'],
  moss: ['steps', 'cfg', 'shift'],
  qwen_image_edit: ['steps', 'cfg'],
  pi_h3: ['stage', 'fps', 'audio'],
  ltx25: ['stage', 'steps', 'fps', 'audio', 'start_strength', 'end_strength', 'msr_strength'],
  ltx25_refilm: ['fps', 'hfov'],
  minimax_h3: ['stage', 'steps', 'fps', 'audio'],
  wan22: ['steps', 'cfg', 'shift', 'fps'],
  wan22_camera: ['steps', 'cfg', 'shift', 'fps'],
  wan_scail2: ['steps', 'shift', 'subject', 'reference_subject', 'audio'],
  moss_sfx: ['steps', 'guidance_scale', 'shift'],
  acestep15: ['language', 'steps', 'guidance_scale', 'shift'],
  seedvr2: ['scale', 'passes', 'steps', 'color_correction'],
  rife: ['multiplier', 'mode'],
  trellis: ['texture', 'steps', 'cfg'],
  trellis2: ['quality', 'texture', 'steps', 'cfg'],
};
// A family the page does not know yet: these, when it has them.
const ANY = ['stage', 'steps', 'cfg', 'guidance_scale', 'shift', 'fps', 'audio'];
const ROLE_OF = {
  start_strength: ['start_image'],
  end_strength: ['end_image'],
  msr_strength: ['msr_image', 'reference_image'],
};
/** One setting said in words, or null when it is not to be said for this take. */
function setting(key, parameters) {
  const value = parameters[key];
  if (value === undefined || value === null || value === '') return null;
  const roles = (parameters.references ?? []).map(ref => ref?.role);
  // What a setting acts on only with a piece (the strength of a start image): said only when the take had it.
  if (ROLE_OF[key] && !ROLE_OF[key].some(role => roles.includes(role))) return null;
  switch (key) {
    case 'steps':
      return { label: 'Étapes', value: figure(value), mono: true };
    case 'cfg':
    case 'guidance_scale':
      return { label: 'Guidage', value: figure(value), mono: true };
    case 'shift':
      return { label: 'Décalage', value: figure(value), mono: true };
    case 'denoise':
      // Read only with an image to modify: without one it is the inside of the model (1).
      return roles.some(role => role === 'img2img' || role === 'source')
        ? { label: 'Débruitage', value: figure(value), mono: true }
        : null;
    case 'expandPrompt':
      // (0.6.198) In the words of the Studio: « Enrichir le prompt », its text under « Prompt enrichi ».
      return { label: 'Enrichir le prompt', value: yes(value, ['Activé', 'Désactivé']) || null };
    case 'stage':
      return { label: 'Version', value: CHOICE_NAMES[value] ?? String(value) };
    case 'fps':
      return { label: 'Images par seconde', value: figure(value), mono: true };
    case 'audio':
      return { label: 'Son', value: yes(value, ['Gardé', 'Sans']) || null };
    case 'start_strength':
      return { label: 'Influence de l’image de début', value: figure(value), mono: true };
    case 'end_strength':
      return { label: 'Influence de l’image de fin', value: figure(value), mono: true };
    case 'msr_strength':
      return { label: 'Influence des sujets', value: figure(value), mono: true };
    case 'hfov':
      return { label: 'Angle de champ', value: figure(value) + '°', mono: true };
    case 'subject':
      return { label: 'Qui remplacer', value: String(value) };
    case 'reference_subject':
      return { label: 'Qui est le personnage', value: String(value) };
    case 'language':
      return { label: 'Langue', value: LANGUAGES[value] ?? String(value).toUpperCase() };
    case 'scale':
    case 'multiplier':
      return {
        label: key === 'scale' ? 'Agrandissement' : 'Multiplicateur',
        value: '×' + NBSP + figure(value),
        mono: true,
      };
    case 'passes':
      return { label: 'Passes', value: figure(value), mono: true };
    case 'color_correction':
      return { label: 'Correction des couleurs', value: yes(value, ['Activée', 'Désactivée']) || String(value) };
    case 'mode':
      return { label: 'Mode', value: CHOICE_NAMES[value] ?? String(value) };
    case 'texture':
      return { label: 'Texture', value: VALUE_NAMES.texture?.[value] ?? figure(value) + NBSP + 'px' };
    case 'quality':
      return { label: 'Qualité', value: figure(value), mono: true };
    default:
      return null;
  }
}
const boxLine = item =>
  [item.label === 'text' && item.text ? `«${NBSP}${item.text}${NBSP}»` : '', item.caption].filter(Boolean).join(' · ');

/**
 * « Plus de détails » of a take: Seed (copied by its button), Temps de génération (what came before the engine and the
 * engine itself in its bubble), the settings of its model in words, its camera, its LoRAs, its boxes, the texts the
 * model was given beside its prompt, then Fichier (`file`: « PNG · 1,4 Mo », its place in the folder in its bubble).
 */
export function details(record, media, { file = '', place = '' } = {}) {
  const parameters = record?.parameters ?? {},
    lines = [];
  if (parameters.seed !== undefined && parameters.seed !== null && parameters.seed !== '')
    lines.push({ key: 'seed', label: 'Seed', value: String(parameters.seed), mono: true, copy: true });
  const took = takeTime(record);
  if (took) {
    const parts = [
      took.prepare !== undefined ? 'Préparation ' + generationTime(took.prepare) : '',
      took.engine !== undefined ? 'Moteur ' + generationTime(took.engine) : '',
    ].filter(Boolean);
    lines.push({
      key: 'time',
      label: took.whole ? 'Temps de génération' : 'Temps du moteur',
      value: generationTime(took.ms),
      mono: true,
      ...(took.whole && parts.length ? { title: parts.join(' · ') } : {}),
    });
  } else lines.push({ key: 'time', label: 'Temps de génération', value: 'Non mesuré' });
  const family = String(parameters.pipeline ?? '');
  for (const key of SETTINGS[family] ?? ANY) {
    const said = setting(key, parameters);
    if (said?.value) lines.push({ key, ...said });
  }
  // Its camera: a movement, or the angle of an image (« Travelling avant, lent »); all of them for a video that followed
  // the relief of its image (« Orbite droite + Grue montante »).
  const guided = parameters.guide_camera && typeof parameters.guide_camera === 'object',
    camera = guided ? nommer(parameters.guide_camera, { cas: 'video' }).tout : cameraLabel(cameraOf(parameters));
  if (camera) lines.push({ key: 'camera', label: 'Caméra', value: camera });
  const refilmed = orbitOf(parameters);
  if (refilmed)
    lines.push({
      key: 'refilm',
      label: 'Angle changé',
      value: orbitLabel(refilmed).replace(/^./, first => first.toUpperCase()),
    });
  if (Array.isArray(parameters.styles) && parameters.styles.length)
    lines.push({
      key: 'loras',
      label: 'LoRA',
      lines: parameters.styles.map(style => {
        const name = String(style?.name ?? '').split(/[\\/]/).pop().replace(/\.safetensors$/i, '');
        return `${name} · ${figure(style?.strength ?? 1)}`;
      }),
    });
  const laid = media === 'image' ? layoutOf(record?.prompt) : null;
  if (laid?.items.length) {
    lines.push({ key: 'boxes', label: 'Boîtes', value: String(laid.items.length), mono: true });
    laid.items.forEach((item, at) =>
      lines.push({ key: 'box', label: `Boîte ${at + 1} · ${LAYOUT_NAMES[item.label]}`, text: boxLine(item) || '—' }),
    );
    lines.push({ key: 'boxes-prompt', label: 'Prompt des boîtes (lu par le modèle)', text: String(record.prompt) });
  }
  if (family === 'acestep15' && String(parameters.lyrics ?? '').trim())
    lines.push({ key: 'lyrics', label: 'Paroles', text: String(parameters.lyrics) });
  if (parameters.expanded_prompt) {
    const text = String(parameters.expanded_prompt);
    lines.push({ key: 'expanded', label: 'Prompt enrichi (utilisé pour l’image)', text });
  }
  if (camera && typeof parameters.camera !== 'string')
    lines.push({
      key: 'camera-prompt',
      label: 'Ajouté au prompt (caméra)',
      text: parameters.camera_prompt || cameraSentence(parameters.camera),
    });
  // (0.6.690) The « Toujours » of the Distribution its take of the bobine was given (lib/tool-runtime.mjs, cast_prompt).
  if (typeof parameters.cast_prompt === 'string' && parameters.cast_prompt.trim())
    lines.push({ key: 'cast-prompt', label: 'Ajouté au prompt (distribution)', text: parameters.cast_prompt });
  if (record?.analysis?.text)
    lines.push({ key: 'analysis', label: 'Analyse du modèle', text: String(record.analysis.text), markdown: true });
  if (file) lines.push({ key: 'file', label: 'Fichier', value: file, mono: true, ...(place ? { title: place } : {}) });
  return lines;
}
