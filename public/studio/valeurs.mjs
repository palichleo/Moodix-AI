/**
 * Ce que le Studio calcule sans rien de la page : ce qui manque à une demande, une taille, une durée écrite, ce qu’une proposition
 * demande.
 */
import { FORMATS, nearestFormat, nearestSize, sizeFits, sizesFor } from '../formats.mjs';
import { readLayoutPrompt } from '../layout-boxes.mjs';
import * as cloudStudio from '../studio-cloud.mjs';
import { FRAME, IMAGE_TYPES, MODES, OBJECT_PAGE, VIDEO_TYPES } from './mots.mjs';
import { settingRead } from './reglages.mjs';

/**
 * (0.6.102) What the Studio says when an input the model cannot do without is missing, by its role:
 * the video to follow and the character of a replacement, the image to modify, the start and end
 * images, a subject (0.6.190: « Ajoutez un sujet. », no longer « une image de référence »).
 */
function missingInput(workflow, role, spec) {
  if (workflow.verb === 'create_object') return OBJECT_PAGE.missing;
  const video = spec.media?.includes('video');
  if (workflow.follows) return role === 'source' || video ? 'Ajoutez la vidéo à suivre.' : 'Ajoutez l’image du personnage.';
  if (role === 'source') return video ? 'Ajoutez la vidéo à prolonger.' : 'Ajoutez l’image à modifier.';
  if (role === 'start_image') return 'Ajoutez l’image de début.';
  if (role === 'end_image') return 'Ajoutez l’image de fin.';
  return 'Ajoutez un sujet.';
}
/**
 * (0.6.188) The first input the model cannot do without that is not given yet, said as above; '' when none
 * is missing. What is in its cases (`inputs`, by role) counts once it has a source (an image joined to a
 * message has none). The clip a continuation starts from (`extending`) is not asked for: it is the one
 * continued. « Générer » is greyed meanwhile, this sentence in its tooltip; pressed all the same (its
 * keys), request() says it.
 */
export function inputMissing(workflow, inputs, extending) {
  const role = missingRole(workflow, inputs, extending);
  // (0.6.714) Nor what a CLOUD model does not take: a paid creation never leaves an image out unsaid.
  return role
    ? missingInput(workflow, role, workflow.roles[role])
    : cloudStudio.cloudRefusal(workflow, inputs, extending);
}
/** (0.6.253) The role of that input: its case lights up when « Générer » greyed is pressed. */
export function missingRole(workflow, inputs, extending) {
  for (const [role, spec] of Object.entries(workflow?.roles ?? {})) {
    if (extending && role === 'source') continue;
    if (spec.required && spec.count && !(inputs[role] ?? []).some(item => item?.source)) return role;
  }
  return '';
}
/** (0.6.261) A number rounded as Python does (the engine): a half to the even one (4680.5 → 4680, 4681.5 → 4682). */
export function roundHalfEven(value) {
  const near = Math.round(value);
  return Math.abs(value % 1) === 0.5 && near % 2 !== 0 ? near - 1 : near;
}
/**
 * (0.6.253) A button greyed that still answers: its `disabled` is its own, said by `aria-disabled`, so the
 * browser still gives it the clicks, the focus and the keys (a disabled button said nothing without a hover).
 */
export function greyable(control) {
  let off = false;
  Object.defineProperty(control, 'disabled', {
    configurable: true,
    get: () => off,
    set: value => {
      off = Boolean(value);
      if (off) control.setAttribute('aria-disabled', 'true');
      else control.removeAttribute('aria-disabled');
    },
  });
  return control;
}
// (0.6.518) A video of this many points or more is said longer to make (1920 × 1088; 1600 × 896 is not): a note, no
// figure, as long as none was measured on this computer (maquette « format et résolution », « Grisé, jamais caché »).
export const longer = (size, kind) => kind === 'video' && size.width * size.height >= 1600000;
export const leaf = name =>
  String(name)
    .split(/[\\/]/)
    .pop()
    .replace(/\.safetensors$/i, '');
// A length as the Studio writes it everywhere (axolithe-design.md 27): two figures before the
// point, two after (« 05.17 s »); in capitals on the screen (« 05.17 S »). The value is the true
// one, from the frames the model makes (5 s asked can be 5.17 s made).
const twoFigures = value => (Math.round(Number(value) * 100) / 100).toFixed(2).padStart(5, '0');
// A length as everywhere: « 05.17 S » (16/11: no small « s » in the settings any more).
export const seconds = value => twoFigures(value) + ' S';
export const sizeKey = size => size.width + 'x' + size.height;
/** The frame of a ratio, as large as its box allows. */
export function frameSize(ratio, box = FRAME) {
  return ratio >= box.width / box.height
    ? { width: box.width, height: Math.round(box.width / ratio) }
    : { width: Math.round(box.height * ratio), height: box.height };
}
/** The sizes offered for a workflow in a format (those of its family: Krea 2's), and the one closest to `pixels`. */
export function sizeChoices(workflow, formatId, pixels) {
  const format = FORMATS.find(item => item.id === formatId),
    sizes = format ? sizesFor(format, workflow.limits, workflow.family) : [];
  return { sizes, nearest: nearestSize(sizes, pixels) };
}
/**
 * Whether the size in a draft (« 1920x1080 ») is one the workflow makes in the format of that draft,
 * listed or not: a size a take or a proposal was made at (0.6.92).
 */
export function madeSize(workflow, draft) {
  const [width, height] = /^\d+x\d+$/.test(draft.size ?? '') ? draft.size.split('x').map(Number) : [];
  return sizeFits({ width, height }, workflow.limits) && nearestFormat(width, height)?.id === draft.format;
}
/**
 * (0.6.326) The model a request names: by the identifier the server routed it to (`args.workflow_id`), then by
 * its name. Two workflows of the user may bear the same name: the first was shown while the other one was made.
 */
export const modelOfRequest = (request, offered) =>
  offered.find(item => item.id === request.args?.workflow_id) ??
  offered.find(item => item.name === request.workflowName);
/**
 * What a proposal of Axolithe sets, in the Studio's terms: the workflow, the prompt, the size,
 * the length, the seed, the settings and the inputs; and what of it the assistant may change
 * (the parameters its workflow leaves to « Assistant »). The rest is shown as it will be made.
 */
export function proposedValues(request, offered = []) {
  const plan = request.plan || {},
    parameters = plan.parameters || {},
    editable = plan.editable || {},
    items = new Map((editable.parameters || []).map(item => [item.key, item])),
    free = key => items.has(key) && !items.get(key).locked,
    workflow = modelOfRequest(request, offered) ?? offered[0] ?? null,
    references = plan.references || [],
    source = references.find(ref => ref.role === 'source_video'),
    fps = parameters.fps > 0 ? parameters.fps : null,
    overlap = source && Number.isFinite(parameters.overlap_frames) ? parameters.overlap_frames : 0,
    width = parameters.width ?? request.resolution?.width,
    height = parameters.height ?? request.resolution?.height;
  // (0.6.477) A prompt of boxes (MOSS Image): its caption in the prompt, its boxes on their piece (layout-editor.mjs).
  const laid = readLayoutPrompt(String(plan.prompt ?? request.args?.prompt ?? ''), { width, height });
  const settings = {},
    roles = references.map(ref => ref.role),
    // (0.6.102) What its workflow fixes is no choice of Axolithe: shown at once, as it will be made,
    // it is not lit (a size « Fixe » neither: `assistantSize`).
    fixed = new Set((workflow?.settings ?? []).filter(setting => setting.fixed).map(setting => setting.key));
  // (Not a setting read only with an input the proposal does not have: the Studio keeps its own.)
  for (const setting of workflow?.settings ?? [])
    if (parameters[setting.key] !== undefined && settingRead(setting, roles))
      settings[setting.key] = parameters[setting.key];
  return {
    verb: request.tool || request.call?.function?.name || 'create_image',
    workflow: workflow?.id ?? null,
    prompt: String(plan.prompt ?? request.args?.prompt ?? ''),
    ...(laid ? { prompt: laid.prompt, boxes: laid.boxes } : {}),
    promptFree: Boolean(editable.prompt),
    size: width > 0 && height > 0 ? sizeKey({ width, height }) : null,
    // (Of a ratio no format is close to, the nearest one, 0.6.92: the format in hand stayed beside its size.)
    format: nearestFormat(width, height)?.id ?? null,
    sizeFree: free('width') && free('height') && (workflow?.assistantSize ?? true),
    seconds: fps && Number.isFinite(parameters.frames) ? Math.max(0, parameters.frames - overlap) / fps : null,
    frames: parameters.frames ?? null,
    fps,
    overlap,
    framesFree: free('frames'),
    framesChoices: items.get('frames')?.choices ?? null,
    seed: Number.isFinite(parameters.seed) ? parameters.seed : null,
    seedFree: free('seed'),
    stage: plan.stage ?? null,
    settings,
    settingsFree: Object.fromEntries(Object.keys(settings).map(key => [key, free(key) && !fixed.has(key)])),
    references: references.filter(ref => ref.role !== 'source_video'),
    // The LoRAs of the workflow it switches on, with their strength (the others are off).
    loras: Array.isArray(plan.loras) ? plan.loras : null,
    roleChoices: editable.references || [],
    source: source?.output_id ?? null,
    // The clip continued is a file of the disk kept as a reference of the project (« #ref1 »), not a take.
    sourceResource: source && !source.output_id ? (source.resource_id ?? null) : null,
    sourceLabel: String(source?.label ?? ''),
  };
}
/**
 * (0.6.602) A take to create of the bobine set in the panel: « Et la suite de la 86 ? », « Et le son après… ». Its
 * number is the one of the take its words end by (« ↳ Suite de la 86 », « ↳ Après la 97 »: montage.mjs, elementOf),
 * null when they name none (« ↳ Début de la bobine », « ↳ Après la prise à créer »).
 * (0.6.841) Its expression had lost its backslashes since 0.6.602 (`/(d+)s*$/`): it found no number, and the words
 * of the input said « Et la prise à créer ? » for every one. Written again for the number of a take only: the
 * instant of a sound (« ↳ À 0:12 ») and the name of a file brought (« ↳ Après IMG_2031 ») end by figures too.
 */
export function lookOfElement(element) {
  const number = Number(/(?:^|\s)la (\d+)\s*$/.exec(element?.words ?? '')?.[1]) || null;
  return {
    todo: true,
    media: element?.sound ? 'audio' : 'video',
    take: null,
    suite: element?.suite ? number : null,
    after: element?.suite ? null : number,
    id: element?.id ?? '',
    thumb: '',
  };
}
export const modeOf = id => MODES.find(item => item.id === id);
/** A class put on an element or taken from it, kept in `className` (the other classes left as they are). */
export function setClass(element, name, on) {
  const classes = String(element.className ?? '')
    .split(' ')
    .filter(item => item && item !== name);
  if (on) classes.push(name);
  element.className = classes.join(' ');
}
/** A value written the same way whatever the order of its keys: settings compared as text. */
export const canonical = value =>
  JSON.stringify(value, (key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map(name => [name, item[name]]),
        )
      : item,
  );
/** The first file of these kinds among those pasted or dropped, if any. */
const firstOf = types => files => [...(files ?? [])].find(file => types.includes(file.type)) ?? null;
export const imageFile = firstOf(IMAGE_TYPES);
export const videoFile = firstOf(VIDEO_TYPES);
export const mediaOf = record => record.mediaType || 'image';
