/**
 * (0.6.611) The window of a take, everywhere in Moodix (the Archives, the Studio, its Prises, a conversation…):
 * claude_design, canvas « Moodix — la fenêtre d'un média » (planches Image, Plus de détails, Image 16:9, Vidéo 9:16,
 * Objet 3D, Son, 86 prises, F4) and claude_design/fenetre-media-plan.md.
 *
 * The panel: where it was made and « PRISE n », its prompt folded at seven lines, its essential, what it was made
 * from, « Plus de détails », and at its foot Télécharger. Échap or a click beside it closes it.
 *
 * (0.6.911, « voir une prise », étape 1) It opens under the bar of Moodix and is no longer a modal dialog: a modal one
 * made everything else inert, the Moodix AI of the bar too. The page and the rest of the bar are made inert and dimmed
 * by app.js (takeOpened) while it is open.
 *
 * (0.6.912, étape 2, claude_design/maquette-voir-une-prise) The scene (take-scene.mjs): the take in a box of 1180 × 720
 * whatever its format, lit by itself (media-light.mjs, cardLightPixels); the takes before and after it at an angle on
 * each side; a click on one of them, the wheel (one take a gesture) or ← → turn the scene to it, across the
 * conversations of its project, the newest take at the left; at the end of the thread, an empty grey card, and the take
 * of the middle bumps. What is heavy (the original, a clip, an object) is on the card of the middle only; the takes
 * beside it are read ahead. The light of the room follows the take shown (room.mjs). Until the next steps, the bars of
 * its conversation stand above the box, the bar of its actions under it, and the panel is hidden: Infos (the button of
 * the card) or the key I opens it, the box going 230 px to the left, the takes beside it gone.
 *
 * (0.6.612) The bar of its actions (planches Image, Vidéo, Animer): each its icon and its name, its phrase under the
 * pointer, Refaire at the right; Animer and Refaire are made from the window itself, which stays open: the button
 * shows the round that fills, the take being made heads the bars in the colours of Flux.
 */
import { comparedSource, imageCompare, loadSource } from './image-compare.mjs';
import { dismissSettingsOnOutsideClick } from './settings-controls.mjs';
import { setupTakePlayer, playerTime } from './take-player.mjs';
import { takeBoxes, takeEye } from './take-eye.mjs';
import { mountViewer } from './object-viewer.mjs';
import { objectPicture } from './objects.mjs';
import { tintOf } from './thumbnails.mjs';
import { layoutCaption } from './layout-boxes.mjs';
import { CARD_LIGHT, cardLightPixels, channelsOf, paintLight } from './media-light.mjs';
import { details, essentials, fileWord, hasPrompt, recordSeconds } from './media-details.mjs';
import { remakeHeld } from './take-remake.mjs';
import { keepMark, marked, sameTake, watchMarks } from './take-tile.mjs';
import { BOX, SHIFT, boxFit, setupScene, windowLayout } from './take-scene.mjs';
import { prepareTakeLight, showTakeLight } from './room.mjs';

/** (0.6.912) An object in 3D in its box, as the maquette lays its picture: 560 × 560, a little left of the middle. */
const OBJECT_BOX = Object.freeze({ x: 310, y: 70, width: 560, height: 560 });
/** (0.6.912) The wave of a sound in its box (the maquette): 84 px from each side, from 200 to 540. */
const WAVE_BOX = Object.freeze({ x: 84, y: 200, width: BOX.width - 168, height: 340 });
/** Up to this many takes, the bars share the whole width; beyond, each keeps 28 px and the row slides. */
export const SHARED_BARS = 24;
const BAR = 28,
  BAR_GAP = 4,
  PITCH = BAR + BAR_GAP,
  ROW = 680;
/**
 * (0.6.611) Where the row of the bars stands when they keep 28 px (`count` takes, the one shown at `at`): the take
 * shown in the middle of the row, the row never leaving an empty end (planche « 86 prises »). In pixels, 0 or less.
 */
export const barsOffset = (count, at) =>
  Math.max(Math.min(0, ROW + BAR_GAP - count * PITCH), Math.min(0, ROW / 2 - (at * PITCH + BAR / 2)));
/** The bars drawn for an offset: those in sight, and two beyond each side (a thirty at most, whatever the count). */
export function barsInSight(count, offset) {
  const first = Math.max(0, Math.floor(-offset / PITCH) - 2),
    last = Math.min(count - 1, Math.ceil((ROW - offset) / PITCH) + 2);
  return { first, last };
}
/** The key of an output of a take: its conversation, its run, its place in the run. */
export const takeKey = (record, index = 0) => `${record?.conversationId ?? ''}/${record?.id ?? ''}/${index}`;
/**
 * The takes of conversation `id` among `runs` (a listing of the server), the newest first, one entry for each output
 * still there: { record, index, key, take }.
 */
export function takesOf(runs, id) {
  const list = [];
  for (const run of runs ?? [])
    if (run?.conversationId === id)
      (run.outputs ?? []).forEach((output, index) => {
        if (output && !output.removed && !output.gone && output.source)
          list.push({ record: run, index, key: takeKey(run, index), take: output.take });
      });
  return list.sort(
    (a, b) => String(b.record.createdAt ?? '').localeCompare(String(a.record.createdAt ?? '')) || b.index - a.index,
  );
}
/** The conversations of `runs` that have takes, the one whose newest take is the newest first. */
export function conversationsOf(runs) {
  const newest = new Map();
  for (const run of runs ?? []) {
    const kept = (run?.outputs ?? []).some(output => output && !output.removed && !output.gone);
    if (!run?.conversationId || !kept) continue;
    const at = String(run.createdAt ?? '');
    if (!newest.has(run.conversationId) || at > newest.get(run.conversationId)) newest.set(run.conversationId, at);
  }
  return [...newest].sort((a, b) => b[1].localeCompare(a[1])).map(([id]) => id);
}
/** The role a piece played in a take, as « Vient de » says it. */
const ROLE_WORDS = {
  start_image: 'Image de début',
  end_image: 'Image de fin',
  source_video: 'Vidéo prolongée',
  source: 'Image modifiée',
  msr_image: 'Sujet',
  reference_image: 'Sujet',
  img2img: 'Image modifiée',
  // (0.6.612) The image Qwen-Image-Edit modifies.
  edit_image: 'Image modifiée',
  source_image: 'Image agrandie',
  driving_video: 'Vidéo suivie',
  refilm_source: 'Vidéo refilmée',
};
/** The words of a piece by its role, in a take of `media` made by `pipeline`. */
export function roleWord(role, media, pipeline = '') {
  if (media === 'object' && role === 'source_image') return 'Image de départ';
  // (0.6.612) The other images of Qwen-Image-Edit, and the character SCAIL-2 puts in a clip.
  if (role === 'reference_image' && pipeline === 'qwen_image_edit') return 'Image de référence';
  if (role === 'reference_image' && pipeline === 'wan_scail2') return 'Personnage';
  // What an interpolation or the upscale of a clip was made from: the clip itself.
  if (role === 'source_video' && ['rife', 'realesrgan_video'].includes(pipeline)) return 'Vidéo de départ';
  return ROLE_WORDS[role] ?? 'Entrée';
}
const KIND_OF = { image: 'image', video: 'video', audio: 'wave', object: 'cube' };
const mediaOf = record => (['video', 'audio', 'object'].includes(record?.mediaType) ? record.mediaType : 'image');
/**
 * (0.6.613) What a take made from the one shown is, by the role the shown one played in it (« A donné », plan § 6):
 * « Animée », « Suite », « Upscale »…
 */
export function givenWord(role, child) {
  const media = mediaOf(child),
    pipeline = child?.parameters?.pipeline ?? '';
  if (role === 'start_image') return media === 'video' ? 'Animée' : 'Faite avec';
  if (role === 'end_image') return 'Vidéo';
  if (role === 'img2img' || role === 'edit_image') return 'Modifiée';
  if (role === 'reference_image' && pipeline === 'wan_scail2') return 'Personnage';
  if (role === 'reference_image' && pipeline === 'qwen_image_edit') return 'Référence';
  if (role === 'msr_image' || role === 'reference_image') return 'Sujet';
  if (role === 'source_image') return media === 'object' ? 'Objet 3D' : 'Upscale';
  if (role === 'source_video')
    return pipeline === 'rife' ? 'Interpolée' : pipeline === 'realesrgan_video' ? 'Upscale' : 'Suite';
  if (role === 'driving_video') return 'Personnage remplacé';
  if (role === 'refilm_source') return 'Caméra changée';
  return 'Faite avec';
}
/**
 * (0.6.613) The takes of `runs` made from output `index` of `record` (« A donné »), the oldest first: those whose
 * pieces name it (in their conversation, or in the one they name), the final version of a draft, a take made again
 * from it. One entry for each output still there: { record, index, key, take, role }.
 */
export function childrenOf(runs, record, index = 0) {
  const found = [],
    mine = (id, at, conversation, child) =>
      id === record.id &&
      (Number.isInteger(at) ? at : 0) === index &&
      (conversation || child.conversationId) === record.conversationId;
  for (const child of runs ?? []) {
    if (!child || child.id === record.id) continue;
    const parameters = child.parameters ?? {},
      roles = [];
    for (const ref of parameters.references ?? [])
      if (mine(ref?.output_id, ref?.output_index, ref?.output_conversation, child))
        roles.push(givenWord(ref.role, child));
    if (mine(parameters.reused_from, 0, '', child)) roles.push('Version finale');
    const again = parameters.remade_from;
    if (again && mine(again.output_id, again.output_index, again.output_conversation, child)) roles.push('Refaite');
    if (!roles.length) continue;
    const role = [...new Set(roles)].join(' · ');
    (child.outputs ?? []).forEach((output, at) => {
      if (output && !output.removed && !output.gone && output.source)
        found.push({ record: child, index: at, key: takeKey(child, at), take: output.take, role });
    });
  }
  return found.sort(
    (a, b) => String(a.record.createdAt ?? '').localeCompare(String(b.record.createdAt ?? '')) || a.index - b.index,
  );
}
/**
 * (0.6.612) The actions of a take (planches Image, Vidéo, Animer): their name, their phrase under the pointer, their
 * drawing, the verb the server says a model here can do (GET /api/tools/actions), and why they are greyed when none
 * does. `made`: made from the window itself (Animer, Refaire), `busy` said while it is; the others open their page.
 */
export const TAKE_ACTIONS = {
  turn: {
    name: 'Changer la caméra',
    tip: 'Changer la caméra : la même scène, vue d’un autre angle',
    glyph: 'lens',
    verb: 'turn',
    missing: () => 'Aucun modèle ne sait montrer une image sous un autre angle.',
  },
  refilm: {
    name: 'Changer la caméra',
    tip: 'Changer la caméra : la même scène, vue d’un autre angle',
    glyph: 'lens',
    verb: 'refilm_video',
    missing: () => 'Aucun modèle ne sait changer la caméra d’une vidéo.',
  },
  extend: {
    name: 'Prolonger',
    tip: 'Prolonger : créer la suite de cette vidéo',
    glyph: 'extend',
    verb: 'extend_video',
    missing: () => 'Aucun modèle ne sait prolonger une vidéo.',
  },
  interpolate: {
    name: 'Interpoler',
    tip: 'Interpoler : un mouvement plus fluide, avec deux fois plus d’images',
    glyph: 'interpolate',
    verb: 'interpolate',
    missing: () => 'Aucun modèle d’interpolation actif.',
  },
  upscale: {
    name: 'Upscale',
    tip: 'Upscale : agrandir et affiner les détails',
    glyph: 'upscale',
    verb: 'upscale',
    missing: media => `Aucun modèle ne sait agrandir ${media === 'video' ? 'une vidéo' : 'une image'}.`,
  },
  animate: {
    name: 'Animer',
    tip: 'Animer : Moodix AI écrit le prompt et lance la vidéo, sans rien vous demander',
    glyph: 'animate',
    verb: 'animate',
    made: true,
    busy: 'Animation en cours',
    missing: () => 'Aucun modèle vidéo ne part d’une image.',
  },
  // (0.6.843, « Pas assez mis en valeur ») An image in the Distribution of its project. (0.6.897, Léo le 13/12) Its
  // sheet is the panel at the right of this window: pressed, the settings of the character or of the place in the
  // place of the details of the take; pressed again, the details back (what was set is kept).
  person: {
    name: 'Personnage',
    tip:
      'Personnage : en faire un personnage, dont le nom, écrit dans le texte d’une prise à créer, y joint cette image',
    glyph: 'person',
    cast: 'character',
  },
  place: {
    name: 'Lieu',
    tip: 'Lieu : en faire un lieu, dont le nom, écrit dans le texte d’une prise à créer, y joint cette image',
    glyph: 'place',
    cast: 'place',
  },
  remake: {
    name: 'Refaire',
    tip: 'Refaire avec les mêmes réglages et une nouvelle seed',
    glyph: 'remake',
    made: true,
    busy: 'Nouvelle prise en cours',
  },
};
/** The actions of each kind of take, in their order; Refaire at the right of each one. */
export const ACTION_ROWS = {
  image: ['turn', 'upscale', 'animate', 'person', 'place'],
  video: ['extend', 'refilm', 'interpolate', 'upscale'],
  audio: [],
  object: [],
};
/** A model whose files are here waits for the engine of a new installation alone: said as output-actions.mjs does. */
const lacksEngine = name => `Les fichiers de ${name} sont là : il manque le moteur de génération.`;

export function setupMediaWindow({
  api,
  node,
  icon = () => node('span'),
  notice = () => {},
  state = {},
  // Where a take was made ({ project, title, projectId, open }), null when unknown.
  describe = () => null,
  // (0.6.612) What the actions of a take do: `act(record, index, id)` opens the page of one (Prolonger, Changer la
  // caméra, Interpoler, Upscale: the Studio); `held(kind, record, index)` says why Animer or Refaire waits now ('' when
  // it can go); `make(kind, record, index, { onProgress })` makes it at once, the window open, and resolves with the
  // take made (null when nothing was). Without them, the bar of the actions stays empty.
  actions = null,
  // (0.6.613) A reference of the project by its id ({ label, reference, previewUrl }), or null: « #ref3 » there.
  resourceOf = () => null,
  // (0.6.811) A take shown here (opened, or reached by ‹ ›): `onShown(record, index)`. In the Archives it is the one
  // the user looks at (app.js); ‹ › left it the first one opened.
  onShown = () => {},
  // (0.6.897) The Distribution of the project of a take, whose sheet is the panel of this window: `mark(record, index)`
  // says whose image it is ({ kind, name, role }, null for none); `open(record, index, kind, hooks)` makes it a
  // character or a place (or finds the one it is) and draws its sheet in `hooks.host`, resolving with the member (null
  // when it could not); `close()` lets the sheet go. Without it, « Personnage » and « Lieu » do what `actions.act` does.
  cast = null,
}) {
  const $ = id => document.getElementById(id);
  const dialog = $('original-dialog');
  let viewVersion = 0,
    viewController = null,
    shown = null,
    around = null,
    comparison = null,
    eyeOver = null,
    eyeWatch = null,
    viewer = null,
    spin = null,
    // (An object in 3D shown: where its viewer is drawn, and its small tools.)
    objectParts = [],
    // The bars of the conversation shown: { id, takes, at, drawn: Map<index, element>, offset, shared }.
    bars = null,
    // The projects read while the window is open: id → Promise<{ runs, conversations }>.
    projects = new Map(),
    // The conversations read apart (another project, a conversation not listed): id → Promise<runs>.
    loose = new Map(),
    detailsOpen = false,
    promptOpen = false,
    // (0.6.612) The buttons of the bar of the actions of the take shown: { id, button, mark, record, index, media }.
    actionButtons = [],
    // (0.6.612) What Animer or Refaire makes from this window until its take is made, kept when the window closes:
    // { kind, key (the take it is made from), conversationId, project, fraction }.
    making = null,
    // (0.6.613) « A donné » of the take shown: { title, pieces, record, index, version, made }, and the round of the
    // take being made from it there.
    given = null,
    givenRing = null,
    // (0.6.613) The image shown at 100 % (zoomAt): { width, height, frameWidth, frameHeight, x, y }, or null.
    zoom = null;
  const player = setupTakePlayer({ host: $('take-player'), node, inline: true, fullscreen: () => $('media-frame') });
  // ------------------------------------------------------------------ its places (0.6.912)
  /**
   * Where the box, the fil above it and the bar under it are in the window (take-scene.mjs, windowLayout), said to the
   * sheet by variables of #media-box; the scene at its scale; the box gone left while the panel is open.
   */
  let panelOpen = false,
    placed = null;
  function layout() {
    const width = dialog.clientWidth || 1912,
      height = dialog.clientHeight || 968,
      seen = windowLayout(width, height),
      style = $('media-box')?.style;
    placed = seen;
    if (!style?.setProperty) return;
    const px = value => value + 'px';
    style.setProperty('--scene-scale', seen.scale.toFixed(4));
    style.setProperty('--box-left', px(seen.box.left));
    style.setProperty('--box-top', px(seen.box.top));
    style.setProperty('--box-width', px(seen.box.width));
    style.setProperty('--box-height', px(seen.box.height));
    style.setProperty('--fil-top', px(seen.fil.top));
    style.setProperty('--bar-top', px(seen.bar.top));
    shift();
  }
  /** The box, its scene and the bar under it, 230 px to the left while the panel is open (in the scale of the scene). */
  function shift() {
    const style = $('media-box')?.style;
    style?.setProperty?.('--box-shift', panelOpen ? -SHIFT + 'px' : '0px');
    style?.setProperty?.('--rail-shift', panelOpen ? (-SHIFT / (placed?.scale || 1)).toFixed(2) + 'px' : '0px');
  }
  globalThis.addEventListener?.('resize', () => {
    if (!dialog.open) return;
    // (A new size is no turn: the scene, gone to the left under the panel, goes to its new place at once.)
    const box = $('media-box');
    box.classList?.add('is-sizing');
    layout();
    void box.offsetWidth;
    box.classList?.remove('is-sizing');
  });
  // ------------------------------------------------------------------ the panel (0.6.912: hidden, until it is asked)
  /** The panel open or closed: Infos (the button of the card) or the key I; no take beside the box while it is open. */
  function togglePanel(on = !panelOpen) {
    panelOpen = on;
    const panel = $('media-panel');
    panel.classList?.toggle('is-open', on);
    panel.inert = !on;
    scene.panel(on);
    shift();
  }
  // ------------------------------------------------------------------ the scene (0.6.912)
  const calm = () => Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    scene = setupScene({
      rail: $('media-rail'),
      node,
      onGo: by => step(by),
      onInfos: () => togglePanel(),
      motion: () => !calm(),
    });
  /** The pictures of the takes, decoded, as their cards and their lights use them (a thumbnail, small): key → Promise. */
  const pictures = new Map();
  function pictureOf(entry) {
    if (pictures.has(entry.key)) return pictures.get(entry.key);
    const url = stillOf(entry, { light: true });
    const read =
      url && typeof Image === 'function'
        ? (() => {
            const picture = Object.assign(new Image(), { decoding: 'async', src: url });
            return picture.decode().then(
              () => picture,
              () => null,
            );
          })()
        : Promise.resolve(null);
    pictures.set(entry.key, read);
    if (pictures.size > 24) pictures.delete(pictures.keys().next().value);
    return read;
  }
  /**
   * What a card shows of a take before (or without) its original: an image, its original once read here, else its
   * thumbnail; a clip, its thumbnail; an object, its picture; a sound, nothing. `light`: what its light is made from
   * (never the original: a thumbnail is enough, and lighter).
   */
  function stillOf({ record, index, key }, { light = false } = {}) {
    const media = mediaOf(record),
      output = record.outputs?.[index] ?? {};
    if (media === 'audio') return '';
    if (media === 'object') return objectPicture(output) || '';
    if (media === 'video') return output.thumbUrl || output.analysisDataUrl || '';
    const kept = light ? null : originals.get(key);
    return kept?.url || output.thumbUrl || output.analysisDataUrl || output.originalUrl || '';
  }
  /** The format of a take as its record says it (width / height), 0 when unknown. */
  function ratioOf({ record, index }) {
    const output = record.outputs?.[index] ?? {},
      width = output.width ?? record.parameters?.width,
      height = output.height ?? record.parameters?.height;
    return width > 0 && height > 0 ? width / height : 0;
  }
  /** Lays the still of a card at its place in the box: a picture at its format, an object as the maquette has it. */
  function layStill(still, media, ratio) {
    const box = media === 'object' ? OBJECT_BOX : boxFit(ratio);
    still.style.left = box.x + 'px';
    still.style.top = box.y + 'px';
    still.style.width = box.width + 'px';
    still.style.height = box.height + 'px';
  }
  /** A take drawn in a card of the scene: its picture, its light (made while nothing moves), its glow, its wave. */
  function fillCard(parts, entry) {
    const media = mediaOf(entry.record),
      still = stillOf(entry);
    parts.card.dataset.media = media;
    parts.card.setAttribute('aria-label', 'Aller à la ' + barName(entry).toLowerCase());
    parts.hit.setAttribute('aria-label', 'Aller à la ' + barName(entry).toLowerCase());
    parts.hit.title = barName(entry);
    layStill(parts.still, media, ratioOf(entry));
    parts.still.onload = () => {
      if (parts.key === entry.key && media !== 'object' && !ratioOf(entry) && parts.still.naturalWidth)
        layStill(parts.still, media, parts.still.naturalWidth / parts.still.naturalHeight);
    };
    if (still) parts.still.src = still;
    parts.still.hidden = !still;
    glowOf(parts, media);
    waveOf(parts, entry, media);
    lightOf(parts, entry, media);
  }
  /** (Sound, object) A little white behind it: the glow of the maquette, a picture made once (no gradient of CSS). */
  function glowOf(parts, media) {
    let glow = parts.card.querySelector?.('.take-card-glow');
    if (media === 'audio' || media === 'object') {
      if (!glow) {
        glow = node('span', 'take-card-glow');
        parts.media.before(glow);
      }
      glow.style?.setProperty?.('--glow-mask', glowMask());
    } else glow?.remove?.();
  }
  /** The wave of a sound in its card (one path, the bars of its loudness once read; even bars until then). */
  const waves = new Map();
  function waveOf(parts, entry, media) {
    let wave = parts.card.querySelector?.('.take-card-wave');
    if (media !== 'audio') return void wave?.remove?.();
    if (!wave) {
      wave = svgOf('svg', { class: 'take-card-wave', viewBox: `0 0 ${WAVE_BOX.width} ${WAVE_BOX.height}`, 'aria-hidden': 'true' });
      wave.append(svgOf('path', {}));
      parts.media.prepend(wave);
    }
    const draw = levels => {
      if (parts.key !== entry.key) return;
      const count = 150,
        gap = 3,
        width = (WAVE_BOX.width - gap * (count - 1)) / count;
      let d = '';
      for (let at = 0; at < count; at++) {
        const level = levels ? levels[Math.floor((at * levels.length) / count)] : 0.3 + 0.2 * Math.abs(Math.sin(at * 0.7));
        const height = Math.max(0.06, Math.min(1, level)) * WAVE_BOX.height,
          x = at * (width + gap),
          y = (WAVE_BOX.height - height) / 2;
        d += `M${x.toFixed(1)} ${y.toFixed(1)}h${width.toFixed(2)}v${height.toFixed(1)}h-${width.toFixed(2)}z`;
      }
      wave.firstChild?.setAttribute?.('d', d);
    };
    draw(null);
    if (!waves.has(entry.key)) waves.set(entry.key, levelsOf(entry.record.outputs?.[entry.index] ?? {}, 150));
    void waves.get(entry.key).then(levels => levels && draw(levels));
  }
  /** The light of a card: made once per take, from its thumbnail, while nothing moves (requestIdleCallback). */
  const cardLights = new Map();
  function lightOf(parts, entry, media) {
    let canvas = parts.light.querySelector?.('canvas');
    if (media === 'audio' || media === 'object') return void canvas?.remove?.();
    if (!canvas) {
      canvas = node('canvas', 'take-card-canvas');
      canvas.setAttribute('aria-hidden', 'true');
      parts.light.append(canvas);
    }
    const paint = pixels => parts.key === entry.key && paintLight(canvas, pixels, CARD_LIGHT.width, CARD_LIGHT.height);
    if (cardLights.has(entry.key)) return void paint(cardLights.get(entry.key));
    paint(null);
    idle(() => void cardLightOf(entry).then(paint));
  }
  async function cardLightOf(entry) {
    if (cardLights.has(entry.key)) return cardLights.get(entry.key);
    const picture = await pictureOf(entry),
      channels = channelsOf(
        { picture, colors: entry.record.outputs?.[entry.index]?.colors },
        { width: CARD_LIGHT.width, height: CARD_LIGHT.height },
      ),
      pixels = channels ? cardLightPixels(channels) : null;
    cardLights.set(entry.key, pixels);
    if (cardLights.size > 24) cardLights.delete(cardLights.keys().next().value);
    return pixels;
  }
  /** After what the page does now: when it is idle (at most 0.4 s later). */
  const idle = work =>
    globalThis.requestIdleCallback ? requestIdleCallback(() => work(), { timeout: 400 }) : globalThis.setTimeout?.(work, 60);
  /**
   * The cards of the scene for the take shown: the takes up to two steps before and after it, the end of the thread
   * an empty card; `by`: the direction of the turn (the takes come from that side), 0 for none. The heavy part of the
   * take (its frame, its clip, its object, its wave) goes to the card of the middle.
   */
  function layScene(by = 0, { instant = false } = {}) {
    const slots = {};
    for (const side of [-1, 1])
      for (let far = 1; far <= 2; far++) {
        const found = entryAt(side * far);
        if (!found) {
          slots[side * far] = { empty: true };
          break;
        }
        slots[side * far] = { key: found.entry.key, fill: parts => fillCard(parts, found.entry) };
      }
    if (shown) {
      const entry = entryOf(shown.record, shown.index);
      slots[0] = { key: entry.key, fill: parts => fillCard(parts, entry) };
    }
    const here = scene.lay(slots, { by, instant });
    if (here && $('media-zone').parentNode !== here.media) here.media.append($('media-zone'));
  }
  /** (Sound, object) The glow of ivory: white, its alpha exp(−3·r²)·(1−r²)² dithered by one level, made once. */
  let glowUrl = '';
  function glowMask() {
    if (glowUrl) return glowUrl;
    const canvas = node('canvas'),
      side = 512,
      context = canvas.getContext?.('2d');
    if (!context) return '';
    canvas.width = canvas.height = side;
    const data = context.createImageData(side, side);
    for (let y = 0; y < side; y++)
      for (let x = 0; x < side; x++) {
        const dx = (x + 0.5) / (side / 2) - 1,
          dy = (y + 0.5) / (side / 2) - 1,
          r2 = dx * dx + dy * dy,
          alpha = r2 >= 1 ? 0 : Math.exp(-3 * r2) * (1 - r2) ** 2,
          at = (y * side + x) * 4;
        data.data[at] = data.data[at + 1] = data.data[at + 2] = 255;
        data.data[at + 3] = Math.max(0, Math.min(255, Math.round(alpha * 255 + Math.random() + Math.random() - 1)));
      }
    context.putImageData(data, 0, 0);
    glowUrl = `url("${canvas.toDataURL('image/png')}")`;
    return glowUrl;
  }
  /** An element of SVG with its attributes; a mark of the page where none is drawn. */
  function svgOf(tag, attributes) {
    if (!document.createElementNS) return node('span', attributes.class ?? '');
    const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
    return element;
  }
  // ------------------------------------------------------------------ the originals (0.6.598)
  /**
   * The originals of the takes opened, the last ones (‹ › back to one: not read again), each with its picture decoded
   * apart, until the window closes: { blob, url, decoded }. (0.6.611) The takes beside the one shown too.
   */
  const originals = new Map(),
    ORIGINALS = 6;
  function remember(key, kept) {
    originals.delete(key);
    originals.set(key, kept);
    for (const [old, gone] of originals) {
      if (originals.size <= ORIGINALS) break;
      originals.delete(old);
      URL.revokeObjectURL(gone.url);
    }
  }
  /**
   * The window closed: its originals let go, its listings forgotten (read again next time), its scene emptied, the
   * panel closed, the light of the room back to the newest take. (The lights, the thumbnails and the waves made stay:
   * small, and the window opens again at once on them.)
   */
  function forget() {
    scene.clear();
    for (const kept of originals.values()) URL.revokeObjectURL(kept.url);
    originals.clear();
    projects = new Map();
    loose = new Map();
    bars = null;
    given = givenRing = null;
    $('media-bars-row')?.replaceChildren();
    togglePanel(false);
    showTakeLight(null);
  }
  // ------------------------------------------------------------------ the data of its conversation and its project
  /** The project of a take: as its listing says, else where the page says it was made. */
  const projectOf = record => record?.projectId || describe(record)?.projectId || state.projectId || 'inbox';
  function projectRuns(project, conversation) {
    if (!projects.has(project))
      projects.set(
        project,
        Promise.resolve()
          .then(() =>
            api(
              `project-gallery/${encodeURIComponent(project)}?images=0` +
                (conversation ? `&conversation=${encodeURIComponent(conversation)}` : ''),
            ),
          )
          .then(response => response.json())
          .then(result => (Array.isArray(result?.runs) ? result.runs : []))
          .catch(() => []),
      );
    return projects.get(project);
  }
  function conversationRuns(id) {
    if (!loose.has(id))
      loose.set(
        id,
        Promise.resolve()
          .then(() => api(`gallery/${encodeURIComponent(id)}?images=0`))
          .then(response => response.json())
          .then(result => (Array.isArray(result?.runs) ? result.runs : []))
          .catch(() => []),
      );
    return loose.get(id);
  }
  /**
   * The takes of the conversation of `record` and the conversations of its project, as the server lists them; its own
   * conversation read apart when the project does not list it (made in the Studio before any message, moved since).
   */
  async function neighbourhood(record) {
    const project = projectOf(record),
      runs = await projectRuns(project, record.conversationId);
    let takes = takesOf(runs, record.conversationId);
    const order = conversationsOf(runs);
    if (!takes.length) {
      takes = takesOf(await conversationRuns(record.conversationId), record.conversationId);
      if (takes.length && !order.includes(record.conversationId)) order.unshift(record.conversationId);
    }
    return { project, runs, takes, order };
  }
  // ------------------------------------------------------------------ the bars of the conversation
  const barName = entry => (Number.isInteger(entry.take) ? 'Prise ' + entry.take : 'Une création');
  /**
   * The bars of the conversation shown: one a take, the newest at the left. Up to 24 they share the row; beyond,
   * each keeps 28 px and the row slides (0.35 s) to keep the take shown in the middle, its ends fading into the ground.
   * Only those in sight are in the page. The take shown is the only bar the Tab key stops on; ← → go to the others.
   */
  function drawBars() {
    const row = $('media-bars-row'),
      nav = $('media-bars');
    if (!row || !bars) return;
    placeMaking();
    const count = bars.takes.length,
      shared = count <= SHARED_BARS;
    nav.classList?.toggle('is-sliding', !shared);
    if (shared !== bars.shared) {
      row.replaceChildren();
      bars.drawn = new Map();
      bars.shared = shared;
    }
    const focused = document.activeElement?.classList?.contains?.('media-bars-take');
    let range = { first: 0, last: count - 1 };
    if (!shared) {
      bars.offset = barsOffset(count, bars.at);
      range = barsInSight(count, bars.offset);
      row.style?.setProperty?.('--bars-offset', bars.offset + 'px');
    } else row.style?.removeProperty?.('--bars-offset');
    for (const [at, element] of bars.drawn)
      if (at < range.first || at > range.last || bars.takes[at]?.key !== element.dataset.key) {
        element.remove();
        bars.drawn.delete(at);
      }
    for (let at = range.first; at <= range.last; at++) {
      const entry = bars.takes[at];
      let element = bars.drawn.get(at);
      if (!element) {
        element = node('button', 'media-bars-take');
        element.classList?.toggle('is-making', Boolean(entry.making));
        element.type = 'button';
        element.dataset.key = entry.key;
        element.append(node('span', 'media-bars-line'));
        element.onclick = () => {
          const shownAt = bars?.takes[at];
          if (shownAt?.key !== element.dataset.key) return;
          // (0.6.612) The take being made: nothing to show yet.
          if (shownAt.making) return void notice('Cette prise est en cours.');
          show(shownAt);
        };
        // (0.6.612) Its bar comes as the mock-up has it, growing from nothing at the head of the row.
        if (entry.making && bars.shared) {
          element.classList?.add('is-arriving');
          const frame = globalThis.requestAnimationFrame;
          if (frame) frame(() => frame(() => element.classList?.remove('is-arriving')));
          else element.classList?.remove('is-arriving');
        }
        // In their order in the page (Tab and the screen readers).
        const after = [...bars.drawn.keys()].filter(key => key > at).sort((a, b) => a - b)[0],
          next = after === undefined ? null : bars.drawn.get(after);
        bars.drawn.set(at, element);
        if (next?.before) next.before(element);
        else row.append(element);
      }
      const name = entry.making ? 'Prise en cours' : barName(entry);
      element.setAttribute('aria-label', name);
      element.title = name;
      element.style?.setProperty?.('--bar-at', String(at));
      element.classList?.toggle('is-shown', at === bars.at);
      element.classList?.toggle('is-before', at < bars.at);
      if (at === bars.at) element.setAttribute('aria-current', 'true');
      else element.removeAttribute('aria-current');
      element.tabIndex = at === bars.at ? 0 : -1;
    }
    if (focused) bars.drawn.get(bars.at)?.focus?.({ preventScroll: true });
  }
  /**
   * (0.6.612) The bar of the take Animer or Refaire is making (planche Animer): at the head of the bars of its
   * conversation, the newest, until its take is listed in its place. Not a take: ‹ › pass it by.
   */
  function placeMaking() {
    const own = Boolean(making) && making.conversationId === bars.id,
      head = Boolean(bars.takes[0]?.making);
    if (own === head) return;
    bars.takes = own
      ? [{ making: true, key: 'making:' + making.key }, ...bars.takes]
      : bars.takes.filter(entry => !entry.making);
    const at = bars.takes.findIndex(entry => entry.key === shown?.key);
    bars.at = at >= 0 ? at : 0;
  }
  /** The row of the bars at its place at once (a conversation shown for the first time): it does not slide to it. */
  function still() {
    const nav = $('media-bars'),
      frame = globalThis.requestAnimationFrame;
    nav?.classList?.add('is-still');
    if (!frame) return void nav?.classList?.remove('is-still');
    frame(() => frame(() => nav?.classList?.remove('is-still')));
  }
  // ------------------------------------------------------------------ the thread of the takes (0.6.912)
  /**
   * The take `k` steps from the one shown (k from -2 to 2): in its conversation, the newest at the left, then in the
   * conversations beside it in its project (to the newest take of an older one at the right, to the oldest of a newer
   * one at the left), as ‹ › went. The take being made is not one to go to yet. { entry, conversation }, or null beyond
   * the end of the thread.
   */
  function entryAt(k) {
    if (!bars || bars.at < 0) return null;
    const by = Math.sign(k),
      order = bars.order ?? [];
    let conversation = bars.id,
      takes = bars.takes,
      at = bars.at,
      left = Math.abs(k);
    while (left > 0) {
      at += by;
      while (takes[at]?.making) at += by;
      if (at >= 0 && at < takes.length) {
        left--;
        continue;
      }
      const where = order.indexOf(conversation),
        other = where >= 0 ? order[where + by] : undefined;
      if (!other || !bars.runs) return null;
      conversation = other;
      takes = takesOf(bars.runs, other);
      if (!takes.length) return null;
      at = by > 0 ? -1 : takes.length;
    }
    return takes[at] ? { entry: takes[at], conversation } : null;
  }
  /** A turn of the scene to the take `by` steps away (a card at the side, the wheel, ← →); at the end, the bump. */
  function step(by) {
    const target = entryAt(by);
    if (target) show(target.entry, undefined, { by });
    else scene.bump(by);
  }
  // The wheel: up, the next take (at the right); down, the one before; one take a gesture (its turns added up to 40,
  // then nothing for 260 ms). Not on the panel, nor on an image at 100 % (it moves it), nor on an object (it brings
  // it nearer: their own wheel).
  let wheeled = 0,
    wheelHeld = 0;
  dialog.addEventListener?.(
    'wheel',
    event => {
      if (event.defaultPrevented || event.target?.closest?.('#media-panel, .object-viewer')) return;
      event.preventDefault?.();
      const now = globalThis.performance?.now?.() ?? Date.now();
      wheeled += event.deltaY || 0;
      if (now < wheelHeld || Math.abs(wheeled) < 40) return;
      const by = wheeled < 0 ? 1 : -1;
      wheeled = 0;
      wheelHeld = now + 260;
      step(by);
    },
    { passive: false },
  );
  // ------------------------------------------------------------------ closing
  dismissSettingsOnOutsideClick(dialog, undefined, {
    empty: target => target === dialog || target === $('media-box'),
  });
  dialog.addEventListener('close', clean);
  dialog.addEventListener('close', forget);
  // (0.6.897) The sheet of a character goes with the window (what was typed in it is kept first).
  dialog.addEventListener('close', () => {
    castKey = '';
    if (castOn) cast?.close();
  });
  dialog.addEventListener('keydown', event => {
    // (0.6.911) Échap closes it (no longer a modal dialog: the browser does not), or with the image at 100 %, makes it
    // whole again. The focus in the bar above it (Moodix AI): app.js.
    if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) {
      event.preventDefault();
      return void (zoom ? unzoom() : dialog.close());
    }
    // The space plays the clip or the sound shown, or pauses it, the window itself in hand (0.6.97).
    if (event.key === ' ' && event.target === dialog && player.toggle()) return void event.preventDefault();
    if (event.key === ' ' && event.target === dialog && shown?.media === 'audio') {
      event.preventDefault();
      return void playSound();
    }
    const typing = /^(INPUT|TEXTAREA|SELECT|VIDEO)$/.test(event.target?.tagName ?? ''),
      own = event.target?.closest?.('.media-wave, .object-viewer');
    if (typing || own || event.altKey || event.ctrlKey || event.metaKey) return;
    // (0.6.613) A clip one picture at a time: « , » back, « . » forward.
    if ((event.key === ',' || event.key === '.') && stepFrame(event.key === ',' ? -1 : 1))
      return void event.preventDefault();
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      step(-1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      step(1);
    } else if (event.key === 'i' || event.key === 'I') {
      // (0.6.912) The panel, as Infos does.
      event.preventDefault();
      togglePanel();
    }
  });
  // ------------------------------------------------------------------ cleaning between two takes
  function clean() {
    player.detach();
    // (0.6.613) The image of the take before, at 100 %: whole again.
    unzoom();
    viewVersion++;
    viewController?.abort();
    viewController = null;
    $('media-download').onclick = null;
    const video = $('original-video');
    video.onloadedmetadata = video.onloadeddata = video.onerror = video.ontimeupdate = null;
    video.onplay = video.onpause = video.onended = null;
    video.removeAttribute('poster');
    video.classList?.remove('is-audio');
    video.pause?.();
    video.removeAttribute('src');
    video.load?.();
    video.hidden = true;
    const image = $('original-image');
    image.removeAttribute('src');
    image.onload = null;
    image.classList?.remove('is-coming');
    image.hidden = true;
    const frame = $('media-frame');
    frame.classList?.remove('is-tinted', 'is-video', 'is-object', 'is-image');
    for (const name of ['--tint-1', '--tint-2', '--tint-3', '--tint-4']) frame.style?.removeProperty?.(name);
    if (comparison) {
      comparison.dispose();
      comparison = null;
    }
    eyeOver?.element.remove?.();
    eyeOver = null;
    stopSpin();
    viewer?.close();
    viewer = null;
    for (const part of objectParts.splice(0)) part.remove?.();
    $('media-wave').hidden = true;
    $('media-wave').replaceChildren();
    $('media-wave').removeAttribute('role');
    $('media-wave').removeAttribute('tabindex');
    $('media-take-actions').classList?.remove('is-sound');
    sound = null;
  }
  // ------------------------------------------------------------------ the take at its format, in its card
  /**
   * The frame of the take shown, in its box (take-scene.mjs, boxFit): at its format with 28 px around it; an object
   * where the maquette lays it. (0.6.912) Its thumbnail is the picture of its card, under the frame.
   */
  function frameAt(width, height, media) {
    const frame = $('media-frame'),
      box = media === 'object' ? OBJECT_BOX : boxFit(width > 0 && height > 0 ? width / height : 0);
    for (const [name, value] of [
      ['--frame-left', box.x],
      ['--frame-top', box.y],
      ['--frame-width', box.width],
      ['--frame-height', box.height],
    ])
      frame.style?.setProperty?.(name, value + 'px');
    // (Its card, if it has its picture, lays it at the same place: the same take, read further.)
    const here = scene.here();
    if (here?.key === shown?.key && media !== 'object') layStill(here.still, media, width > 0 && height > 0 ? width / height : 0);
    return box;
  }
  /** (0.6.598) A take without any picture yet: the frame in the gradient of its colours until the original comes. */
  function paintTint(colors) {
    const frame = $('media-frame');
    frame.classList?.add('is-tinted');
    for (const [at, color] of (tintOf(colors) ?? []).entries()) frame.style?.setProperty?.('--tint-' + (at + 1), color);
  }
  /** The light of the card of a take made again (from the first picture of its clip): drawn on its card now. */
  function relight(key, pixels) {
    cardLights.set(key, pixels);
    const parts = scene.here(),
      canvas = parts?.key === key ? parts.light.querySelector?.('canvas') : null;
    if (canvas) paintLight(canvas, pixels, CARD_LIGHT.width, CARD_LIGHT.height);
  }
  function download(url, name) {
    $('media-download').onclick = () => {
      const link = node('a');
      link.href = url;
      link.download = name;
      link.click();
    };
    $('media-download').disabled = !url;
  }
  // ------------------------------------------------------------------ the panel
  /** A line of the panel (media-details.mjs): its name at the left, its value at the right on one line. */
  function line(list, item) {
    const label = node('dt', '', item.label);
    let value;
    if (item.lines) {
      value = node('dd', 'media-lines');
      value.append(...item.lines.map(text => Object.assign(node('span', '', text), { title: text })));
    } else if (item.text !== undefined) {
      value = node('dd', 'media-text', item.text);
      label.classList?.add('media-text-label');
    } else {
      value = node('dd', 'media-value' + (item.mono ? ' is-mono' : ''), item.value);
      value.title = item.title || item.value;
    }
    if (item.key) value.dataset.line = item.key;
    if (item.copy) {
      const copy = node('button', 'media-line-copy');
      copy.type = 'button';
      copy.setAttribute('aria-label', 'Copier la ' + item.label.toLowerCase());
      copy.title = 'Copier la ' + item.label.toLowerCase();
      copy.append(icon('copy'));
      copy.onclick = () =>
        void navigator.clipboard?.writeText(item.value).then(() => notice(item.label + ' copiée.'), () => {});
      const words = node('span', 'media-value is-mono', item.value);
      value.replaceChildren(words, copy);
      value.classList?.add('has-copy');
    }
    list.append(label, value);
    return value;
  }
  /** Its prompt, folded at seven lines when it is longer: a round button under it unfolds it (planche Image). */
  function fitPrompt() {
    const row = $('media-prompt-row'),
      prompt = $('media-prompt'),
      fold = $('media-prompt-fold'),
      more = $('media-prompt-more');
    if (row.hidden) return void (fold.hidden = true);
    const long = (prompt.scrollHeight || 0) > 161 + 1;
    row.classList?.toggle('is-folded', long && !promptOpen);
    row.classList?.toggle('is-open', long && promptOpen);
    fold.hidden = !long;
    fold.classList?.toggle('is-open', promptOpen);
    const said = promptOpen ? 'Réduire le prompt' : 'Lire tout le prompt';
    more.title = said;
    more.setAttribute('aria-label', said);
    more.setAttribute('aria-expanded', String(promptOpen));
  }
  $('media-prompt-more').onclick = () => {
    promptOpen = !promptOpen;
    fitPrompt();
    if (!promptOpen) $('media-panel-body').scrollTop = 0;
  };
  $('media-copy').onclick = () => {
    const text = $('media-prompt').textContent;
    if (text) void navigator.clipboard?.writeText(text).then(() => notice('Prompt copié.'), () => {});
  };
  $('media-more-toggle').onclick = () => {
    detailsOpen = !detailsOpen;
    moreState();
  };
  function moreState() {
    $('media-more-list').hidden = !detailsOpen;
    $('media-more-toggle').setAttribute('aria-expanded', String(detailsOpen));
    $('media-more-toggle').classList?.toggle('is-open', detailsOpen);
  }
  /** Where it was made: « projet / conversation » on one line; a click opens the conversation. */
  function head(record, output) {
    const where = describe(record),
      button = $('media-conversation');
    button.replaceChildren();
    if (where?.title) {
      button.append(
        icon('bubble'),
        node('span', 'media-conversation-project', where.project || 'Sans projet'),
        node('span', 'media-conversation-slash', '/'),
        node('span', 'media-conversation-title', where.title),
      );
      button.setAttribute('aria-label', 'Ouvrir la conversation ' + where.title);
      button.title = `${where.project || 'Sans projet'} / ${where.title}`;
      button.onclick = () => {
        dialog.close();
        where.open?.();
      };
    }
    button.hidden = !where?.title;
    const take = Number.isInteger(output.take) ? 'PRISE ' + output.take : '';
    $('media-take').textContent = take;
    $('media-take').classList?.toggle('is-empty', !take);
    const about = take ? `À propos de la prise ${output.take}` : 'À propos de cette prise';
    $('media-panel').setAttribute('aria-label', about);
    $('original-name').textContent = take ? 'Prise ' + output.take : 'Une création';
  }
  /**
   * (0.6.613, plan § 6) The lineage of the take, under its essential: what it was made from (« Vient de »: its pieces,
   * the draft it is the final version of, the take it was made again from), and what was made from it (« A donné »:
   * the takes of its project that name it, read from the listing the bars read; while Animer or Refaire makes one from
   * it, that one in the colours of Flux). Each a small picture with its number, the icon of its kind and its role.
   */
  function lineage(record, index, version) {
    const list = $('media-lineage');
    list.replaceChildren();
    const media = mediaOf(record),
      parameters = record.parameters ?? {},
      refs = (parameters.references ?? []).filter(ref => ref?.output_id || ref?.resource_id),
      from = [
        ...refs.map(ref => ({ ...ref, word: roleWord(ref.role, media, parameters.pipeline) })),
        // The draft it promotes (in its own conversation), the take it was made again from.
        ...(typeof parameters.reused_from === 'string'
          ? [{ output_id: parameters.reused_from, word: 'Brouillon' }]
          : []),
        ...(parameters.remade_from?.output_id ? [{ ...parameters.remade_from, word: 'Refaite' }] : []),
      ];
    if (from.length) {
      const pieces = lineageRow(list, 'Vient de').pieces;
      for (const ref of from) pieces.append(piece(record, ref, ref.word, version));
    }
    given = { ...lineageRow(list, 'A donné'), record, index, version, made: null };
    paintGiven();
    void projectRuns(projectOf(record), record.conversationId).then(runs => {
      if (version !== viewVersion || !given || given.version !== version) return;
      given.made = childrenOf(runs, record, index);
      paintGiven();
    });
  }
  /** A row of the lineage: its name at the left, its small pictures at the right, going to the line. */
  function lineageRow(list, name) {
    const title = node('dt', '', name),
      pieces = node('dd', 'media-pieces');
    list.append(title, pieces);
    return { title, pieces };
  }
  /** « A donné » as it is now: the takes made from it, then the one being made; hidden while there is none. */
  function paintGiven() {
    if (!given) return;
    const chips = (given.made ?? []).map(child => {
      const parts = chipParts(child.role);
      fillChip(parts, child.record, child.index, child.role);
      return parts.chip;
    });
    givenRing = null;
    if (making && making.key === takeKey(given.record, given.index)) chips.push(makingChip());
    given.pieces.replaceChildren(...chips);
    given.title.hidden = given.pieces.hidden = !chips.length;
  }
  /** (0.6.613) The take being made from the one shown (planche Animer): the colours of Flux, the round that fills. */
  function makingChip() {
    const chip = node('button', 'media-piece'),
      flux = node('span', 'media-piece-flux'),
      ring = progressRing(),
      words = node('span', 'media-piece-role'),
      role = making.kind === 'animate' ? 'Animée' : 'Refaite';
    chip.type = 'button';
    chip.classList?.add('is-making');
    flux.append(ring.element);
    ring.set(Math.max(0.04, making.fraction || 0));
    words.append(
      icon(making.kind === 'animate' ? 'video' : (KIND_OF[shown?.media] ?? 'image')),
      node('span', '', role),
    );
    chip.append(flux, node('span', 'media-piece-number', ''), words);
    chip.setAttribute('aria-disabled', 'true');
    chip.title = 'Prise en cours · ' + role;
    chip.setAttribute('aria-label', `Prise en cours (${role})`);
    chip.onclick = () => notice('Cette prise est en cours.');
    givenRing = ring;
    return chip;
  }
  /** The parts of a small picture of the lineage, before its take is known: greyed until then. */
  function chipParts(role, number = '·') {
    const chip = node('button', 'media-piece'),
      picture = node('img', 'media-piece-picture'),
      count = node('span', 'media-piece-number', number),
      words = node('span', 'media-piece-role');
    chip.type = 'button';
    picture.alt = '';
    picture.decoding = 'async';
    words.append(node('span', '', role));
    chip.append(picture, count, words);
    chip.disabled = true;
    return { chip, picture, number: count, words };
  }
  /** A small picture of the lineage once its take is known (`made`, output `index`): a click opens that take. */
  function fillChip({ chip, picture, number, words }, made, index, role) {
    const output = made?.outputs?.[index],
      here = Boolean(output && !output.removed && !output.gone),
      take = output?.take,
      name = Number.isInteger(take) ? 'Prise ' + take : 'Une création';
    number.textContent = Number.isInteger(take) ? String(take) : '·';
    words.prepend(icon(KIND_OF[mediaOf(made)] ?? 'image'));
    chip.title = here ? `${name} · ${role}` : `${name} · introuvable`;
    chip.setAttribute('aria-label', here ? `Ouvrir la ${name.toLowerCase()} (${role})` : `${name} introuvable`);
    const clip = ['video', 'audio'].includes(made?.mediaType),
      still = here ? output.thumbUrl || output.pictureUrl || (clip ? '' : output.originalUrl || '') : '';
    if (still) picture.src = still;
    chip.disabled = !here;
    chip.onclick = () => {
      if (here) show({ record: made, index, key: takeKey(made, index), take });
    };
  }
  /** A piece of « Vient de »: its take found among those listed, else read; a reference of the project by its name. */
  function piece(record, ref, role, version) {
    const parts = chipParts(role, ref.resource_id ? 'RÉF.' : '·'),
      { chip } = parts;
    const index = Number.isInteger(ref.output_index) ? ref.output_index : 0;
    if (ref.resource_id) {
      // A reference of the project (an image brought from the computer): no take to open; (0.6.613) its name
      // (« #ref3 ») and its picture when the page knows it.
      const kept = resourceOf(ref.resource_id),
        label = kept?.label || (Number.isInteger(kept?.reference) ? '#ref' + kept.reference : '');
      if (label) parts.number.textContent = label;
      if (kept?.previewUrl) parts.picture.src = kept.previewUrl;
      chip.title = `${role} · ${label || 'une référence du projet'}`;
      chip.setAttribute('aria-label', `${role}, ${label ? label + ', ' : ''}une référence du projet`);
      return chip;
    }
    const where = ref.output_conversation || record.conversationId;
    const fill = made => {
      if (version !== viewVersion) return;
      fillChip(parts, made, index, role);
    };
    const listed = around?.list?.() ?? [],
      found = listed.find(item => item.id === ref.output_id && (item.outputIndex ?? 0) === index) ??
        listed.find(item => item.id === ref.output_id);
    if (found) fill(found);
    else
      void (async () => {
        const listed = await projectRuns(projectOf(record), record.conversationId),
          mine = run => run.conversationId === where && run.id === ref.output_id,
          made = listed.find(mine) ?? (await conversationRuns(where)).find(mine);
        fill(made ?? null);
      })();
    return chip;
  }
  /** The essential and « Plus de détails », written again as what is known of the take grows (its file read). */
  function lines(record, index, known) {
    const media = mediaOf(record),
      output = record.outputs?.[index] ?? {};
    const meta = $('media-metadata');
    meta.replaceChildren();
    for (const item of essentials(record, media, known)) line(meta, item);
    const more = $('media-more-list');
    more.replaceChildren();
    const folder = String(output.source?.subfolder ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''),
      place = output.source?.filename ? (folder ? `${folder}/${output.source.filename}` : output.source.filename) : '';
    const file = output.source?.filename ? fileWord(output.source.filename, known) : '';
    for (const item of details(record, media, { file, place })) line(more, item);
    $('media-more-toggle').hidden = !more.children?.length;
  }
  // ------------------------------------------------------------------ a take shown
  /** The entry of a take: as the window keeps it. */
  const entryOf = (record, index) => ({
    record,
    index,
    key: takeKey(record, index),
    take: record.outputs?.[index]?.take,
  });
  /**
   * Shows `entry` ({ record, index }): the scene, the panel, the bars; the takes beside it read ahead. `blob`: its
   * original, already read by whoever opens it. (0.6.912) `by`: the turn that brings it (-1 from the left, 1 from the
   * right, 0 at once).
   */
  function show(entry, blob, { by = 0 } = {}) {
    const { record, index } = entry;
    clean();
    const version = viewVersion,
      media = mediaOf(record),
      output = record.outputs?.[index] ?? {},
      parameters = record.parameters ?? {};
    viewController = new AbortController();
    shown = { record, index, key: entry.key, media };
    onShown(record, index);
    const opening = !dialog.open;
    if (opening) {
      // (0.6.911) Not modal: under the bar of Moodix, whose Moodix AI stays in reach (app.js, takeOpened).
      dialog.show();
      layout();
      // The take itself in hand, not its player: the arrows go to the next one.
      dialog.focus?.();
    }
    $('media-box').dataset.media = media;
    $('media-error').textContent = '';
    // The panel: where it was made, its number, its prompt, its lines, what it was made from.
    head(record, output);
    const words = hasPrompt(record, media) ? layoutCaption(record.prompt) || '' : '';
    $('media-prompt').textContent = words;
    $('media-prompt-row').hidden = !words;
    promptOpen = false;
    $('media-panel-body').scrollTop = 0;
    const known = {
      width: output.width ?? parameters.width,
      height: output.height ?? parameters.height,
      seconds: recordSeconds(record),
    };
    lines(record, index, known);
    lineage(record, index, version);
    marks(record, index);
    syncCast(record, index);
    moreState();
    fitPrompt();
    globalThis.requestAnimationFrame?.(() => version === viewVersion && fitPrompt());
    // The bars of its conversation: as the page knows them now, then as the server lists them.
    barsFor(record, index);
    // (0.6.912) The scene: the take and those beside it, turned to it; the light of the room; its actions.
    layScene(opening ? 0 : by, { instant: opening });
    roomLight(entry);
    actionBar(record, index, media, version);
    // (Its media done: the original of an image put in, the viewer of an object drawn, a clip or a sound given.) Asked
    // first, before the takes beside it are read ahead.
    let done = Promise.resolve();
    if (media === 'object') done = showObject(record, output, version);
    else if (media === 'image') done = showImage(record, index, output, known, version, blob);
    else if (media === 'audio') showSound(record, output, known, version);
    else showVideo(record, output, known, version);
    ahead();
    return done;
  }
  /** The bars for the take shown: those of the page at once, those of the server once read. */
  function barsFor(record, index) {
    const key = takeKey(record, index);
    if (bars?.id === record.conversationId && bars.takes.some(entry => entry.key === key)) {
      bars.at = bars.takes.findIndex(entry => entry.key === key);
      drawBars();
      return;
    }
    // (In another conversation of the same project: its listing is the one read, and the order of its conversations.)
    const project = projectOf(record),
      near = bars?.project === project ? bars : null,
      known = near?.runs ? takesOf(near.runs, record.conversationId) : [];
    if (known.some(entry => entry.key === key)) {
      bars = { ...near, id: record.conversationId, takes: known, drawn: new Map(), shared: null };
      bars.at = known.findIndex(entry => entry.key === key);
      $('media-bars-row')?.replaceChildren();
      still();
      drawBars();
      return;
    }
    // Until the server answers: the takes of this conversation among those shown by whoever opened the window.
    const listed = (around?.list?.() ?? []).filter(item => item?.conversationId === record.conversationId),
      seen = new Set(),
      first = [];
    for (const item of listed.length ? listed : [record]) {
      const at = item.outputIndex ?? (item === record ? index : 0),
        made = entryOf(item, at);
      if (!seen.has(made.key) && !item.outputs?.[at]?.removed) {
        seen.add(made.key);
        first.push(made);
      }
    }
    if (!seen.has(key)) first.unshift(entryOf(record, index));
    first.sort(
      (a, b) => String(b.record.createdAt ?? '').localeCompare(String(a.record.createdAt ?? '')) || b.index - a.index,
    );
    const same = bars?.id === record.conversationId;
    bars = {
      id: record.conversationId,
      project,
      takes: first,
      at: first.findIndex(entry => entry.key === key),
      drawn: same ? bars.drawn : new Map(),
      shared: same ? bars.shared : null,
      order: same ? bars.order : null,
      runs: same ? bars.runs : null,
    };
    if (!same) {
      $('media-bars-row')?.replaceChildren();
      // Another conversation: its bars at their place at once, the row does not slide to them.
      still();
    }
    drawBars();
    relist(record);
  }
  /**
   * The bars of the conversation of `record` as the server lists them (read once while the window is open); the
   * cards of the scene that were not known yet (the takes of the conversations beside it, the end of the thread).
   */
  function relist(record) {
    const asked = bars;
    void neighbourhood(record).then(({ runs, takes, order }) => {
      if (bars !== asked || !dialog.open) return;
      if (takes.some(entry => entry.key === shown?.key)) bars.takes = takes;
      bars.runs = runs;
      bars.order = order;
      bars.at = bars.takes.findIndex(entry => entry.key === shown?.key);
      if (bars.at < 0) bars.at = 0;
      // (As the server lists them: the row at its place, not sliding from the one the page knew.)
      still();
      drawBars();
      layScene();
      ahead();
    });
  }
  /**
   * The takes beside the one shown, read ahead while nothing moves: the original of an image beside it (decoded), the
   * pictures of those up to two steps away and their lights, the light of the room for those beside it.
   */
  function ahead() {
    for (const k of [-1, 1, -2, 2]) {
      const target = entryAt(k);
      if (!target) continue;
      const { entry } = target,
        { record, index } = entry,
        output = record.outputs?.[index] ?? {};
      if (Math.abs(k) === 1 && mediaOf(record) === 'image' && output.source)
        void original(record, index).catch(() => {});
      idle(() => {
        void pictureOf(entry).then(picture => {
          void cardLightOf(entry);
          if (Math.abs(k) === 1 && picture) idle(() => prepareTakeLight(entry.key, picture));
        });
      });
    }
  }
  /** (0.6.912) The light of the room, the one of the take shown: at once when made ahead, else once made. */
  function roomLight(entry) {
    if (prepareTakeLight(entry.key, null)) return showTakeLight(entry.key);
    void pictureOf(entry).then(picture =>
      idle(() => {
        if (shown?.key === entry.key && dialog.open) showTakeLight(entry.key, picture);
      }),
    );
  }
  /** The original of an image, read once and decoded apart (`priority` for the one shown). */
  async function original(record, index, { blob = null, priority = 'low', signal } = {}) {
    const key = takeKey(record, index);
    let kept = originals.get(key);
    if (!kept) {
      const read =
        blob ||
        (await (
          await api(`gallery/${record.conversationId}/${record.id}/${index}`, undefined, {
            ...(signal ? { signal } : {}),
            priority,
          })
        ).blob());
      kept = originals.get(key) ?? { blob: read, url: URL.createObjectURL(read) };
      remember(key, kept);
    }
    if (!kept.decoded && typeof Image === 'function') {
      const picture = Object.assign(new Image(), { decoding: 'async', src: kept.url });
      kept.decoded = picture.decode().then(
        () => picture,
        () => null,
      );
    }
    return kept;
  }
  // ------------------------------------------------------------------ an image
  async function showImage(record, index, output, known, version, blob) {
    const frame = $('media-frame');
    frame.classList?.add('is-image');
    frameAt(known.width, known.height, 'image');
    // (0.6.912) Its thumbnail is the picture of its card, under the frame; without one, the gradient of its colours.
    if (!stillOf(shown)) paintTint(output.colors);
    // The same before/after comparison as in the chat, at the size of the take.
    const source = comparedSource(record);
    if (source) {
      const load = signal => loadSource(api, record, source, signal);
      comparison = imageCompare({ node, host: $('original-frame'), load });
    }
    // The eye of a take made with boxes, at the top right of its picture (take-eye.mjs).
    const boxed = takeBoxes(record);
    if (boxed) {
      eyeOver = takeEye({ node, boxes: boxed.boxes });
      frame.append(eyeOver.element);
      globalThis.requestAnimationFrame?.(() => eyeOver?.tidy());
      if (!eyeWatch && globalThis.ResizeObserver) {
        eyeWatch = new ResizeObserver(() => eyeOver?.tidy());
        eyeWatch.observe(frame);
      }
    }
    $('media-download').disabled = true;
    try {
      const kept = await original(record, index, { blob, priority: 'high', signal: viewController.signal });
      if (version !== viewVersion || !dialog.open) return;
      download(kept.url, output.source.filename);
      // Its size and its kind now known: « PNG · 1,4 Mo ».
      lines(record, index, { ...known, bytes: kept.blob.size, type: kept.blob.type });
      const picture = await kept.decoded;
      if (version !== viewVersion || !dialog.open) return;
      const img = $('original-image'),
        sized = (width, height) => {
          if (version !== viewVersion || !width) return;
          frameAt(width, height, 'image');
          if (width !== known.width || height !== known.height)
            lines(record, index, { ...known, width, height, bytes: kept.blob.size, type: kept.blob.type });
        };
      img.onload = () => sized(img.naturalWidth, img.naturalHeight);
      img.classList?.add('is-coming');
      img.src = kept.url;
      img.hidden = false;
      if (picture) sized(picture.naturalWidth, picture.naturalHeight);
      void img.offsetWidth;
      img.classList?.remove('is-coming');
      // (0.6.912) Its card shows the original too, decoded: turned away, it does not go back to its thumbnail.
      const here = scene.here();
      if (here?.key === shown?.key) here.still.src = kept.url;
    } catch (error) {
      if (version !== viewVersion) return;
      $('media-error').textContent = 'Original indisponible : ' + error.message;
      if (output.analysisDataUrl) {
        $('original-image').src = output.analysisDataUrl;
        $('original-image').hidden = false;
      }
    }
  }
  // ------------------------------------------------------------------ a clip
  function showVideo(record, output, known, version) {
    const video = $('original-video'),
      poster = output.analysisDataUrl || output.thumbUrl;
    frameAt(known.width, known.height, 'video');
    $('media-frame').classList?.add('is-video');
    video.hidden = false;
    video.preload = 'metadata';
    video.src = output.originalUrl || '';
    if (poster) video.poster = poster;
    else paintTint(output.colors);
    video.onloadedmetadata = () => {
      if (version !== viewVersion) return;
      frameAt(video.videoWidth, video.videoHeight, 'video');
      lines(record, shown.index, {
        width: video.videoWidth,
        height: video.videoHeight,
        seconds: Number.isFinite(video.duration) ? video.duration : known.seconds,
      });
    };
    video.onerror = () => {
      if (version === viewVersion)
        $('media-error').textContent = 'Vidéo indisponible ou codec non pris en charge par le navigateur.';
    };
    // (0.6.614) A clip without a thumbnail yet: the scene lit by its own first picture, once the browser has it.
    video.onloadeddata = () => {
      const key = shown?.key;
      if (version !== viewVersion || cardLights.get(key)) return;
      const channels = channelsOf({ picture: video }, { width: CARD_LIGHT.width, height: CARD_LIGHT.height });
      if (channels) relight(key, cardLightPixels(channels));
    };
    player.attach(video, { length: known.seconds });
    download(output.originalUrl, output.source.filename);
  }
  // ------------------------------------------------------------------ a sound
  let sound = null;
  /**
   * A sound: its wave on the whole scene, without colour (what is played in ivory, the place in a line), its time and
   * its round ▶ in the bar of the actions. The wave is a slider: a click or a drag goes there, ← → a second.
   */
  function showSound(record, output, known, version) {
    const audio = $('original-video'),
      wave = $('media-wave');
    audio.classList?.add('is-audio');
    audio.hidden = false;
    audio.preload = 'metadata';
    audio.src = output.originalUrl || '';
    wave.hidden = false;
    const bars = node('div', 'media-wave-bars'),
      head = node('span', 'media-wave-head');
    head.setAttribute('aria-hidden', 'true');
    bars.setAttribute('aria-hidden', 'true');
    const count = 150,
      spans = Array.from({ length: count }, () => node('span', 'media-wave-bar'));
    bars.append(...spans);
    wave.append(bars, head);
    wave.tabIndex = 0;
    wave.setAttribute('role', 'slider');
    wave.setAttribute('aria-label', 'Position dans le son');
    sound = { audio, spans, head, wave, total: known.seconds || 0, version };
    paintWave(null);
    // (0.6.912) Read once, as the card of the scene reads it (its wave beside the box).
    if (!waves.has(shown.key)) waves.set(shown.key, levelsOf(output, count));
    void waves.get(shown.key).then(levels => {
      if (version === viewVersion) paintWave(levels);
    });
    audio.onloadedmetadata = () => {
      if (version !== viewVersion) return;
      if (Number.isFinite(audio.duration)) sound.total = audio.duration;
      lines(record, shown.index, { seconds: sound.total });
      soundTime();
    };
    audio.ontimeupdate = audio.onplay = audio.onpause = audio.onended = () => version === viewVersion && soundTime();
    audio.onerror = () => {
      if (version === viewVersion) $('media-error').textContent = 'Son indisponible ou format non pris en charge.';
    };
    const seekAt = event => {
      const box = bars.getBoundingClientRect?.();
      if (!box?.width || !(sound.total > 0)) return;
      audio.currentTime = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * sound.total;
      soundTime();
    };
    let dragging = false;
    wave.onpointerdown = event => {
      dragging = true;
      wave.setPointerCapture?.(event.pointerId);
      seekAt(event);
    };
    wave.onpointermove = event => dragging && seekAt(event);
    wave.onpointerup = wave.onpointercancel = () => (dragging = false);
    wave.onkeydown = event => {
      const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
      if (event.key === ' ') {
        event.preventDefault();
        return playSound();
      }
      if (!by && event.key !== 'Home' && event.key !== 'End') return;
      event.preventDefault();
      event.stopPropagation();
      const total = sound.total || 0;
      audio.currentTime =
        event.key === 'Home' ? 0 : event.key === 'End' ? total : Math.min(total, Math.max(0, audio.currentTime + by));
      soundTime();
    };
    // Its controls in the bar of the actions: the time at the left, the round ▶ in the middle.
    const time = node('span', 'media-sound-time'),
      play = node('button', 'media-sound-play');
    play.type = 'button';
    play.append(icon('play'));
    play.onclick = () => playSound();
    sound.time = time;
    sound.play = play;
    $('media-take-actions').prepend(time, play);
    $('media-take-actions').classList?.add('is-sound');
    soundTime();
    download(output.originalUrl, output.source.filename);
  }
  function playSound() {
    const audio = sound?.audio;
    if (!audio) return;
    if (audio.paused !== false || audio.ended) void audio.play?.()?.catch?.(() => {});
    else audio.pause();
  }
  function soundTime() {
    if (!sound) return;
    const { audio, total } = sound,
      at = Math.min(total || 0, audio.currentTime || 0),
      share = total > 0 ? at / total : 0,
      playing = audio.paused === false && !audio.ended;
    const time = sound.time;
    if (time) {
      time.replaceChildren(
        node('span', '', playerTime(at, total).split(' / ')[0]),
        node('span', 'media-sound-total', ' / ' + playerTime(at, total).split(' / ')[1]),
      );
    }
    sound.wave.setAttribute('aria-valuemin', '0');
    sound.wave.setAttribute('aria-valuemax', String(Math.round(total * 100) / 100));
    sound.wave.setAttribute('aria-valuenow', String(Math.round(at * 100) / 100));
    sound.wave.setAttribute('aria-valuetext', playerTime(at, total));
    const played = Math.round(share * sound.spans.length);
    sound.spans.forEach((span, at) => span.classList?.toggle('is-played', at < played));
    sound.head.style?.setProperty?.('--played', share.toFixed(4));
    if (sound.play) {
      const said = playing ? 'Mettre en pause' : 'Lire';
      sound.play.setAttribute('aria-label', said);
      sound.play.title = said;
      sound.play.classList?.toggle('is-playing', playing);
      if (sound.play.dataset.shows !== said) {
        sound.play.replaceChildren(icon(playing ? 'pause' : 'play'));
        sound.play.dataset.shows = said;
      }
    }
  }
  function paintWave(levels) {
    if (!sound) return;
    sound.spans.forEach((span, at) => {
      const level = levels ? levels[at] : 0.18;
      span.style?.setProperty?.('--level', (Math.max(0.06, Math.min(1, level)) * 100).toFixed(1) + '%');
    });
  }
  /** The loudness of a sound in `count` parts from 0 to 1: read by the browser from its file; null when it cannot. */
  async function levelsOf(output, count) {
    const Context = globalThis.OfflineAudioContext;
    if (!Context || !output.originalUrl) return null;
    try {
      const response = await fetch(output.originalUrl);
      if (!response.ok) return null;
      const decoded = await new Context(1, 1, 44100).decodeAudioData(await response.arrayBuffer()),
        data = decoded.getChannelData(0),
        peaks = new Float32Array(count),
        size = Math.max(1, Math.floor(data.length / count));
      for (let part = 0; part < count; part++) {
        let peak = 0;
        for (let at = part * size, end = Math.min(data.length, at + size); at < end; at++)
          peak = Math.max(peak, Math.abs(data[at]));
        peaks[part] = peak;
      }
      const loudest = Math.max(...peaks) || 1;
      return [...peaks].map(peak => 0.12 + 0.88 * (peak / loudest));
    } catch {
      return null;
    }
  }
  // ------------------------------------------------------------------ an object in 3D
  /**
   * An object in 3D (planche Objet 3D): the object itself on the whole zone, turned by the pointer; « Glissez pour
   * tourner autour » under it, Recentrer and Tourner tout seul in small icons at its bottom right, « Chargement de
   * l'original » with its round of progress at its top right while its GLB comes (in grey: amber is for alerts).
   */
  async function showObject(record, output, version) {
    const frame = $('media-frame'),
      host = node('div', 'media-object'),
      picture = $('original-image'),
      still = objectPicture(output);
    frame.classList?.add('is-object');
    frameAt(0, 0, 'object');
    if (still) {
      picture.src = still;
      picture.hidden = false;
    }
    frame.append(host);
    const tools = node('div', 'media-object-tools'),
      loading = node('span', 'media-object-loading'),
      ring = progressRing(),
      hint = node('span', 'media-object-hint'),
      recentre = node('button', 'media-object-button'),
      turn = node('button', 'media-object-button');
    objectParts.push(host, tools);
    loading.append(ring.element, node('span', '', 'Chargement de l’original'));
    hint.append(glyph('orbit'), node('span', '', 'Glissez pour tourner autour'));
    for (const [button, name, path] of [
      [recentre, 'Recentrer la vue', 'recentre'],
      [turn, 'Tourner tout seul', 'orbit'],
    ]) {
      button.type = 'button';
      button.setAttribute('aria-label', name);
      button.title = name;
      button.append(glyph(path));
    }
    turn.setAttribute('aria-pressed', 'false');
    recentre.disabled = turn.disabled = true;
    tools.append(loading, hint, recentre, turn);
    frame.append(tools);
    download(output.originalUrl, output.source.filename);
    // Its GLB read with the share of it come so far: the round fills.
    const fetcher = async (url, options) => {
      const response = await fetch(url, options),
        total = Number(response.headers?.get?.('content-length')) || 0;
      if (!response.ok || !response.body?.getReader || !total) return response;
      const reader = response.body.getReader(),
        parts = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        got += value.length;
        if (version === viewVersion) ring.set(got / total);
      }
      return new Response(new Blob(parts));
    };
    try {
      const made = await mountViewer(host, output.originalUrl, { signal: viewController.signal, fetcher });
      if (version !== viewVersion) return void made.close();
      viewer = made;
      picture.hidden = true;
      loading.hidden = true;
      recentre.disabled = turn.disabled = false;
      recentre.onclick = () => {
        stopSpin();
        turn.setAttribute('aria-pressed', 'false');
        viewer?.canvas?.dispatchEvent?.(new MouseEvent('dblclick'));
      };
      turn.onclick = () => {
        const on = turn.getAttribute('aria-pressed') !== 'true';
        turn.setAttribute('aria-pressed', String(on));
        if (on) startSpin(() => turn.setAttribute('aria-pressed', 'false'));
        else stopSpin();
      };
    } catch (error) {
      if (version !== viewVersion || error?.name === 'AbortError') return;
      host.remove();
      loading.hidden = true;
      $('media-error').textContent = error.message || 'Objet indisponible.';
    }
  }
  /** Turned by itself (« Tourner tout seul »), slowly, until it is turned by the hand or the take leaves. */
  function startSpin(onStop) {
    stopSpin();
    const canvas = viewer?.canvas;
    if (!canvas || typeof requestAnimationFrame !== 'function') return;
    let last = performance.now();
    const frameOf = now => {
      if (!spin) return;
      viewer?.turn?.((now - last) * 0.035, 0);
      last = now;
      spin.frame = requestAnimationFrame(frameOf);
    };
    const held = () => {
      stopSpin();
      onStop();
    };
    canvas.addEventListener('pointerdown', held, { once: true });
    spin = { frame: requestAnimationFrame(frameOf), canvas, held };
  }
  function stopSpin() {
    if (!spin) return;
    cancelAnimationFrame?.(spin.frame);
    spin.canvas.removeEventListener?.('pointerdown', spin.held);
    spin = null;
  }
  // ------------------------------------------------------------------ small drawings
  const DRAWINGS = {
    // Recentrer: a point in a sight; Tourner tout seul: a turn around (planche Objet 3D).
    recentre: [
      ['circle', { cx: 12, cy: 12, r: 3 }],
      ['path', { d: 'M12 3v3M12 18v3M3 12h3M18 12h3' }],
    ],
    orbit: [
      ['ellipse', { cx: 12, cy: 12, rx: 9, ry: 4 }],
      ['path', { d: 'M17 8.5l2.5-.5-.5 2.5' }],
    ],
    // (0.6.612) The actions (planches Image, Vidéo): a lens, a clip that goes on, two pictures with one between them,
    // corners that open, a clip that plays, a round that comes back.
    lens: [
      ['circle', { cx: 12, cy: 12, r: 8 }],
      ['circle', { cx: 12, cy: 12, r: 2.5 }],
    ],
    extend: [
      ['rect', { x: 3, y: 6, width: 10, height: 12, rx: 2 }],
      ['path', { d: 'M16 12h5M18.5 9.5L21 12l-2.5 2.5' }],
    ],
    interpolate: [
      ['rect', { x: 3, y: 7, width: 7, height: 10, rx: 1.5 }],
      ['rect', { x: 14, y: 7, width: 7, height: 10, rx: 1.5 }],
      ['path', { d: 'M11.5 12h1' }],
    ],
    upscale: [['path', { d: 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7' }]],
    animate: [
      ['rect', { x: 3.5, y: 5, width: 12, height: 14, rx: 2 }],
      ['path', { d: 'M18 8.5l3-1.5v10l-3-1.5M8 10l4 2-4 2z' }],
    ],
    // (0.6.843) A person, a place: the drawings of the Distribution (#i-person, #i-place).
    person: [
      ['circle', { cx: 12, cy: 8, r: 3.6 }],
      ['path', { d: 'M4.5 20.5c1.2-4 4.1-6 7.5-6s6.3 2 7.5 6' }],
    ],
    place: [
      ['path', { d: 'M3 18.5 9 10l4 5.2 2.6-3.2L21 18.5z' }],
      ['circle', { cx: 16.5, cy: 6.5, r: 1.8 }],
    ],
    remake: [
      ['path', { d: 'M4 12a8 8 0 1 0 2.3-5.6' }],
      ['path', { d: 'M4 4v4.5h4.5' }],
    ],
  };
  /** A small drawing of the maquette (stroke 1.5, 24 × 24); an empty mark in a page that draws none. */
  function glyph(name) {
    const svgNS = 'http://www.w3.org/2000/svg';
    if (!document.createElementNS) return node('span', 'media-glyph');
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'media-glyph');
    for (const [tag, values] of DRAWINGS[name] ?? []) {
      const shape = document.createElementNS(svgNS, tag);
      for (const [key, value] of Object.entries(values)) shape.setAttribute(key, String(value));
      svg.append(shape);
    }
    return svg;
  }
  /** The small round that fills (12 px): what has come of a file, of a creation. */
  function progressRing() {
    const svgNS = 'http://www.w3.org/2000/svg';
    if (!document.createElementNS) return { element: node('span', 'media-ring'), set() {} };
    const svg = document.createElementNS(svgNS, 'svg'),
      back = document.createElementNS(svgNS, 'circle'),
      front = document.createElementNS(svgNS, 'circle');
    svg.setAttribute('viewBox', '0 0 12 12');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'media-ring');
    for (const circle of [back, front]) {
      circle.setAttribute('cx', '6');
      circle.setAttribute('cy', '6');
      circle.setAttribute('r', '4.6');
      svg.append(circle);
    }
    back.setAttribute('class', 'media-ring-back');
    front.setAttribute('class', 'media-ring-front');
    const set = fraction => front.style?.setProperty?.('--ring', String(Math.max(0, Math.min(1, fraction || 0))));
    set(0.04);
    return { element: svg, set };
  }
  // ------------------------------------------------------------------ its star and its opinion (0.6.613)
  /**
   * At the foot of the panel (plan § 7): the star (lilac once on), « J'aime » and « Je n'aime pas » (one at most).
   * Kept with the take (POST /api/gallery/mark), never told to a model. Shown at once, put back as it was when the
   * server refuses it (said in the bubble of the page).
   */
  function marks(record, index) {
    paintMarks(record.outputs?.[index] ?? {});
    $('media-favorite').onclick = () => void mark(record, index, { favorite: !record.outputs?.[index]?.favorite });
    for (const [id, opinion] of [
      ['media-like', 'like'],
      ['media-dislike', 'dislike'],
    ])
      $(id).onclick = () =>
        void mark(record, index, { opinion: record.outputs?.[index]?.opinion === opinion ? null : opinion });
  }
  function paintMarks(output) {
    const star = $('media-favorite'),
      on = output.favorite === true,
      said = on ? 'Retirer des favoris' : 'Mettre en favori';
    star.setAttribute('aria-pressed', String(on));
    star.setAttribute('aria-label', said);
    star.title = said;
    $('media-like').setAttribute('aria-pressed', String(output.opinion === 'like'));
    $('media-dislike').setAttribute('aria-pressed', String(output.opinion === 'dislike'));
  }
  /**
   * (0.6.841) By the piece the tiles of the Archives and of the Studio keep theirs with (take-tile.mjs, keepMark): a
   * mark pressed here is on them at once, and one pressed on them is here.
   */
  const mark = (record, index, change) => keepMark(api, record, index, change, notice);
  watchMarks(told => {
    // The take shown, the same object or another copy of it (read by another view).
    if (shown && sameTake(shown.record, told) && shown.index === told.index) {
      const output = shown.record.outputs?.[shown.index];
      if (output && output !== told.output) marked(output, told.change);
      if (output) paintMarks(output);
    }
    // The same take in the listings read while the window is open.
    for (const listing of [...projects.values(), ...loose.values()])
      void listing.then(runs =>
        (runs ?? []).forEach(run => {
          const output = run.outputs?.[told.index];
          if (sameTake(run, told) && output && output !== told.output) marked(output, told.change);
        }),
      );
  });
  // ------------------------------------------------------------------ looking closer (0.6.613)
  /**
   * (Plan § 8) An image double-clicked: at 100 % (one pixel of the image, one pixel of the screen) where it was
   * pressed; moved by dragging, by the wheel, or by the arrows while it has the focus (they do not change the take
   * then); a double-click or Échap gives the whole image back (Échap does not close the window then).
   */
  function zoomAt(event) {
    const image = $('original-image'),
      frame = $('media-frame');
    if (shown?.media !== 'image' || image.hidden || !(image.naturalWidth > 0)) return;
    if (zoom) return unzoom();
    const box = frame.getBoundingClientRect?.();
    if (!box?.width) return;
    const scale = box.width / (frame.offsetWidth || box.width),
      ratio = globalThis.devicePixelRatio || 1,
      width = image.naturalWidth / (scale * ratio),
      height = image.naturalHeight / (scale * ratio),
      frameWidth = box.width / scale,
      frameHeight = box.height / scale,
      // Where it was pressed in the frame, and that point of the image kept under it.
      x = (event.clientX - box.left) / scale,
      y = (event.clientY - box.top) / scale;
    zoom = {
      width,
      height,
      frameWidth,
      frameHeight,
      x: x - (x / frameWidth) * width,
      y: y - (y / frameHeight) * height,
    };
    frame.classList?.add('is-zoomed');
    frame.tabIndex = 0;
    frame.setAttribute('aria-label', 'L’image à 100 % : glissez ou utilisez les flèches pour vous y déplacer');
    paintZoom();
    frame.focus?.({ preventScroll: true });
  }
  /** The image within its frame: never an empty edge beside it; smaller than the frame, centred. */
  function paintZoom() {
    if (!zoom) return;
    const lay = (at, size, room) => (size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, at)));
    zoom.x = lay(zoom.x, zoom.width, zoom.frameWidth);
    zoom.y = lay(zoom.y, zoom.height, zoom.frameHeight);
    const style = $('original-image').style;
    style?.setProperty?.('--zoom-width', zoom.width.toFixed(1) + 'px');
    style?.setProperty?.('--zoom-height', zoom.height.toFixed(1) + 'px');
    style?.setProperty?.('--zoom-x', zoom.x.toFixed(1) + 'px');
    style?.setProperty?.('--zoom-y', zoom.y.toFixed(1) + 'px');
  }
  function panBy(dx, dy) {
    if (!zoom) return;
    zoom.x += dx;
    zoom.y += dy;
    paintZoom();
  }
  function unzoom() {
    if (!zoom) return;
    zoom = null;
    const frame = $('media-frame'),
      style = $('original-image').style;
    frame.classList?.remove('is-zoomed');
    frame.removeAttribute('tabindex');
    frame.removeAttribute('aria-label');
    for (const name of ['--zoom-width', '--zoom-height', '--zoom-x', '--zoom-y']) style?.removeProperty?.(name);
    if (dialog.open) dialog.focus?.();
  }
  {
    const frame = $('media-frame');
    let held = null;
    frame.addEventListener?.('dblclick', event => {
      if (shown?.media !== 'image' || event.target?.closest?.('.take-eye')) return;
      event.preventDefault?.();
      zoomAt(event);
    });
    frame.addEventListener?.('pointerdown', event => {
      if (!zoom) return;
      const width = frame.getBoundingClientRect?.().width || 1;
      held = { x: event.clientX, y: event.clientY, scale: width / zoom.frameWidth };
      frame.setPointerCapture?.(event.pointerId);
      frame.classList?.add('is-panning');
    });
    frame.addEventListener?.('pointermove', event => {
      if (!zoom || !held) return;
      panBy((event.clientX - held.x) / held.scale, (event.clientY - held.y) / held.scale);
      held.x = event.clientX;
      held.y = event.clientY;
    });
    const release = () => {
      held = null;
      frame.classList?.remove('is-panning');
    };
    frame.addEventListener?.('pointerup', release);
    frame.addEventListener?.('pointercancel', release);
    frame.addEventListener?.(
      'wheel',
      event => {
        if (!zoom) return;
        event.preventDefault?.();
        panBy(-(event.deltaX || 0), -(event.deltaY || 0));
      },
      { passive: false },
    );
    // (Échap with the image at 100 %: the whole image back, the window stays; the keys of the window, below.)
    frame.addEventListener?.('keydown', event => {
      const by = zoom && { ArrowLeft: [48, 0], ArrowRight: [-48, 0], ArrowUp: [0, 48], ArrowDown: [0, -48] }[event.key];
      if (!by) return;
      event.preventDefault?.();
      event.stopPropagation?.();
      panBy(...by);
    });
    globalThis.addEventListener?.('resize', () => unzoom());
  }
  /**
   * (Plan § 8) A clip, one picture at a time: « , » goes back one picture, « . » forward one (the keys of most
   * players), the clip paused. Its rate is the one it was made at (24 when its record does not say).
   */
  function stepFrame(by) {
    const video = $('original-video');
    if (shown?.media !== 'video' || video.hidden) return false;
    const fps = Number(shown.record.parameters?.fps) > 0 ? Number(shown.record.parameters.fps) : 24;
    if (video.paused === false) video.pause?.();
    const end = Number.isFinite(video.duration) ? video.duration : Infinity;
    video.currentTime = Math.min(end, Math.max(0, (video.currentTime || 0) + by / fps));
    return true;
  }
  // ------------------------------------------------------------------ the bar of its actions (0.6.612)
  // What the models here can do (GET /api/tools/actions): read again after 5 s at most, kept between two openings.
  let verbs = null,
    verbsRead = 0,
    verbsAsked = null;
  function availability() {
    if (!verbsAsked || Date.now() - verbsRead > 5000) {
      verbsRead = Date.now();
      verbsAsked = Promise.resolve()
        .then(() => api('tools/actions'))
        .then(response => response.json())
        .then(read => (verbs = read && typeof read === 'object' ? read : {}))
        .catch(() => verbs);
    }
    return verbsAsked;
  }
  /**
   * The bar under the take (planches Image, Vidéo): its actions, each its icon and its name; Refaire at the right, a
   * little lighter. An object in 3D has Refaire alone, a sound its time and its ▶ beside it (showSound). Drawn at once
   * with what is known, painted again once the server says what the models here can do, and when the pointer comes.
   */
  function actionBar(record, index, media, version) {
    const bar = $('media-take-actions');
    bar.replaceChildren();
    bar.dataset.media = media;
    actionButtons = [];
    if (!actions) return;
    const row = ACTION_ROWS[media] ?? [];
    if (row.length) {
      const group = node('div', 'media-actions');
      for (const id of row) group.append(actionButton(id, record, index, media));
      bar.append(group);
    }
    bar.append(actionButton('remake', record, index, media));
    paintActions();
    paintCast();
    void availability().then(() => version === viewVersion && paintActions());
    bar.onpointerenter = () => void availability().then(() => version === viewVersion && paintActions());
  }
  function actionButton(id, record, index, media) {
    const action = TAKE_ACTIONS[id],
      button = node('button', 'media-action' + (id === 'remake' ? ' is-again' : '')),
      mark = node('span', 'media-action-mark');
    button.type = 'button';
    button.dataset.action = id;
    mark.append(glyph(action.glyph));
    button.append(mark, node('span', 'media-action-name', action.name));
    button.onclick = () => void press(id, record, index, media);
    actionButtons.push({ id, button, mark, record, index, media, ring: null });
    return button;
  }
  /**
   * Why an action cannot be done now, '' when it can: one creation at a time from the window; a take whose record does
   * not let it be made again; no model here for it; the page busy (an answer, a generation: `held`).
   */
  function whyNot(id, record, index, media) {
    const action = TAKE_ACTIONS[id];
    if (action.made && making) return 'Attendez la fin de la génération en cours.';
    if (id === 'remake') {
      const refused = remakeHeld(record);
      if (refused) return refused;
    }
    if (action.verb && verbs) {
      const can = (verbs[action.verb] ?? []).includes(media) || Boolean(verbs.engine?.[action.verb]?.[media]);
      if (!can) return action.missing(media);
    }
    return action.made ? (actions?.held?.(id, record, index) ?? '') : '';
  }
  /**
   * Each button as it is now: greyed with why under the pointer (« griser, pas cacher »: still reached by the keys, it
   * says why when pressed); the one making its take shows the round that fills in the place of its icon.
   */
  function paintActions() {
    for (const item of actionButtons) {
      const { id, button, mark, record, index, media } = item,
        action = TAKE_ACTIONS[id],
        mine = Boolean(making) && making.kind === id && making.key === takeKey(record, index),
        why = mine ? '' : whyNot(id, record, index, media),
        engine = action.verb && !why ? verbs?.engine?.[action.verb]?.[media] : '',
        said = mine
          ? action.busy
          : why
            ? `${action.tip}\n${why}`
            : engine
              ? `${action.tip}\n${lacksEngine(engine)}`
              : action.tip;
      button.title = said;
      button.setAttribute(
        'aria-label',
        mine ? `${action.name} : ${action.busy.toLowerCase()}` : said.replace('\n', '. '),
      );
      button.setAttribute('aria-disabled', String(Boolean(why) || mine));
      button.classList?.toggle('is-off', Boolean(why));
      button.classList?.toggle('is-making', mine);
      if (mine) button.setAttribute('aria-busy', 'true');
      else button.removeAttribute('aria-busy');
      if (mine) {
        if (!item.ring) {
          item.ring = progressRing();
          mark.replaceChildren(item.ring.element);
        }
        item.ring.set(Math.max(0.04, making.fraction || 0));
      } else if (item.ring) {
        item.ring = null;
        mark.replaceChildren(glyph(action.glyph));
      }
    }
  }
  /** An action pressed: said why when it cannot be done; its page opened; Animer and Refaire made from here. */
  async function press(id, record, index, media) {
    const action = TAKE_ACTIONS[id];
    if (making && making.kind === id && making.key === takeKey(record, index)) return void notice(action.busy + '.');
    // A press before the server said what the models can do: it is asked first, the press is not lost.
    if (action.verb && !verbs) await availability();
    const why = whyNot(id, record, index, media);
    if (why) return void notice(why);
    // (0.6.912) Its sheet is in the panel: made a character or a place, the panel opens on it.
    if (action.cast && cast) {
      if (castOn !== action.cast) togglePanel(true);
      return void toggleCast(action.cast, record, index);
    }
    if (!action.made) return void actions?.act?.(record, index, id);
    await make(id, record, index);
  }
  // (0.6.897) ------------------------------------------------------------ the sheet of a character or of a place
  // The panel at the right shows the details of the take, or the sheet of the character or of the place the image is
  // (`castOn`: its kind). Its host is made once, before the body of the panel.
  let castOn = null,
    castHost = null,
    castKey = '';
  function paintCast() {
    const body = $('media-panel-body');
    if (castHost) castHost.hidden = !castOn;
    body.hidden = Boolean(castOn);
    $('media-panel').classList?.toggle('is-cast', Boolean(castOn));
    for (const { id, button } of actionButtons) {
      const kind = TAKE_ACTIONS[id].cast;
      if (kind) button.setAttribute('aria-pressed', String(castOn === kind));
    }
  }
  async function openCast(kind, record, index) {
    const version = viewVersion;
    if (!castHost) {
      castHost = node('div', 'media-cast');
      castHost.hidden = true;
      $('media-panel-body').before(castHost);
    }
    const member = await cast.open(record, index, kind, {
      host: castHost,
      // Another of its images (its sheet, its first photo), shown here in its turn.
      show: other => view(other, other.outputIndex ?? 0, undefined, around),
      shown: () => shown?.record ?? null,
      closed: () => {
        castOn = null;
        paintCast();
      },
    });
    // (Another take shown meanwhile: its own sheet, or none; the window closed: none.)
    if (version !== viewVersion || !dialog.open) {
      if (!dialog.open) cast.close();
      return void paintCast();
    }
    castOn = member ? member.kind : null;
    paintCast();
  }
  /**
   * (0.6.907, Léo le 13/12 : « si tu recliques dessus pour annuler… ça reste en mode personnage ») Pressed, the image
   * is a character (or a place) and the panel shows its sheet. Pressed again, it is nobody's any more: its tile loses
   * its veil, the panel shows the take (what was written of it is kept aside, and comes back if it is pressed once
   * more). The other one pressed: the character becomes a place, the place a character.
   */
  async function toggleCast(kind, record, index) {
    if (!castOn) return void openCast(kind, record, index);
    const version = viewVersion;
    if (castOn === kind) return void (await cast.leave(record, index));
    const member = await cast.turn(record, index, kind);
    if (version !== viewVersion || !dialog.open || !member) return;
    castOn = member.kind;
    paintCast();
  }
  /**
   * A take shown: the image of a character or of a place opens on its sheet; another take, on its details. The same
   * take drawn again (its details read, its marks changed) keeps what was chosen for it: its sheet with the name in
   * hand, or its details when « Personnage » was pressed again.
   */
  function syncCast(record, index) {
    if (!cast || castKey === takeKey(record, index)) return;
    castKey = takeKey(record, index);
    const mark = cast.mark(record, index);
    if (mark) return void openCast(mark.kind, record, index);
    if (castOn) cast.close();
  }
  /**
   * Animer or Refaire, made at once (claude_design/fenetre-media-plan.md, § 4 and § 5), the window open: its button
   * shows the round that fills, its take heads the bars of its conversation in the colours of Flux until it is made
   * and listed in its place. Made or not, the window is free again; a refusal is said in the bubble of the page.
   */
  async function make(kind, record, index) {
    const key = takeKey(record, index);
    making = { kind, key, conversationId: record.conversationId, project: projectOf(record), fraction: 0 };
    paintMaking();
    let made = null;
    try {
      made = await actions.make(kind, record, index, {
        onProgress: (label, fraction) => {
          if (making?.key !== key || !Number.isFinite(fraction)) return;
          making.fraction = fraction;
          paintActions();
          givenRing?.set(Math.max(0.04, fraction));
        },
      });
    } catch (error) {
      if (error?.name !== 'AbortError' && error?.message) notice(error.message);
    } finally {
      const done = making;
      making = null;
      // Its project and its conversation read again: the take made comes in the place of its bar.
      projects.delete(done.project);
      loose.delete(done.conversationId);
      paintActions();
      if (dialog.open && bars) {
        if (made && bars.id === done.conversationId && shown) relist(shown.record);
        else drawBars();
      }
      // (0.6.613) « A donné » too: the take made in the place of the one being made, once listed.
      if (dialog.open && given && made) {
        const asked = given;
        void projectRuns(projectOf(asked.record), asked.record.conversationId).then(runs => {
          if (given !== asked) return;
          given.made = childrenOf(runs, asked.record, asked.index);
          paintGiven();
        });
      } else paintGiven();
    }
    return made;
  }
  /** The window as the making of a take begins: its button, its bar at the head of the conversation, « A donné ». */
  function paintMaking() {
    paintActions();
    paintGiven();
    if (!dialog.open || !bars) return;
    drawBars();
  }
  // ------------------------------------------------------------------ opening
  /**
   * Opens the window on output `index` of `record`. `blob`: its original, read already; `context`: what whoever opens
   * it shows ({ list(), at() }), whose takes of the same conversation make the bars until the server lists them.
   */
  function view(record, index = 0, blob, context = null) {
    around = context;
    return show(entryOf(record, index), blob);
  }
  return {
    view,
    /** The take shown, or null: { record, index, media }. */
    shown: () => (dialog.open ? shown : null),
    /** (0.6.897) The take shown made a character or a place (« En faire un personnage » on its tile): its sheet opens. */
    cast: kind => {
      if (!cast || !dialog.open || !shown || castOn) return;
      togglePanel(true);
      void openCast(kind, shown.record, shown.index);
    },
    close: () => dialog.open && dialog.close(),
  };
}
