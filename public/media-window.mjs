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
 * each side; a click on one of them, the wheel (a take a notch) or ← → turn the scene to it, along the thread of the
 * takes (0.6.921: across conversations, and across projects in the Archives), the newest take at the left; at the end
 * of the thread, an empty grey card, and the take of the middle bumps. What is heavy (the original, a clip, an object) is on the card of the middle only; the takes
 * beside it are read ahead. The light of the room follows the take shown (room.mjs). Until the next steps, the fil of
 * its takes stands above the box, the bar of its actions under it, and the panel is hidden: Infos (the button of
 * the card) or the key I opens it, the box going 230 px to the left, the takes beside it gone.
 *
 * (0.6.612) The bar of its actions (planches Image, Vidéo, Animer): each its icon and its name, its phrase under the
 * pointer, Refaire at the right; Refaire runs in the window: the button
 * shows the round that fills, the take being made heads the takes of its conversation in the fil, in the colours of Flux.
 */
import { comparedSource, imageCompare, loadSource } from './image-compare.mjs';
import { dismissSettingsOnOutsideClick } from './settings-controls.mjs';
import { setupTakePlayer, playerTime } from './take-player.mjs';
import { takeBoxes, takeEye } from './take-eye.mjs';
import { mountViewer } from './object-viewer.mjs';
import { objectPicture } from './objects.mjs';
import { tintOf } from './thumbnails.mjs';
import { layoutCaption } from './layout-boxes.mjs';
import { wholeWhenCut } from './help-tips.mjs';
import { markdownToHtml } from './markdown.mjs';
import { dessinerLesFormules } from './composants/formule.mjs';
import { livePreview } from './live-preview.mjs';
import { CARD_LIGHT, cardLightPixels, channelsOf, glowMask, paintLight } from './media-light.mjs';
import { avancer, vif } from './vivant/vif.mjs';
import { details, essentials, fileWord, hasPrompt, recordSeconds } from './media-details.mjs';
import { remakeHeld } from './take-remake.mjs';
import { keepMark, marked, put, sameTake, screenKind, watchMarks } from './take-tile.mjs';
import { BOX, MINI, SHIFT, boxFit, setupScene, windowLayout } from './take-scene.mjs';
import { prepareTakeLight, showTakeLight } from './room.mjs';
import { avisDansLaVue } from './prises/avis.mjs';
import { DESSINS } from './prises/dessins.mjs';
import { boiteDeMaquette } from './prises/maquette-ecrans.mjs';
import { celleDuFichier, versionASuivre } from './prises/maquette-suite.mjs';
import { etiquetteDeLaPrise, maquettesDansLaVue, nomDeLaPrise } from './prises/maquette.mjs';

/**
 * La place d'un élément dans ses listes, relevée tant qu'il y est : redessinées sans lui, ce qui la rend donne
 * l'élément de même sorte qui s'y trouve (le dernier, s'il était à la fin), ou rien.
 */
function placeGardee(element) {
  const sorte = element?.classList?.[0],
    hotes = [];
  if (sorte)
    for (let hote = element.parentElement; hote; hote = hote.parentElement)
      hotes.push([hote, Array.from(hote.getElementsByClassName(sorte)).indexOf(element)]);
  return () => {
    for (const [hote, rang] of hotes) {
      const restants = hote.isConnected ? hote.getElementsByClassName(sorte) : [];
      if (restants.length) return restants[Math.min(rang, restants.length - 1)];
    }
    return null;
  };
}

/** (0.6.912) An object in 3D in its box, as the maquette lays its picture: 560 × 560, a little left of the middle. */
const OBJECT_BOX = Object.freeze({ x: 310, y: 70, width: 560, height: 560 });
/** (0.6.915) A prompt longer than this is folded in its panel (the maquette). */
const LONG_PROMPT = 260;
/** (0.6.912) The wave of a sound in its box (the maquette): 84 px from each side, from 200 to 540. */
const WAVE_BOX = Object.freeze({ x: 84, y: 200, width: BOX.width - 168, height: 340 });
/**
 * (0.6.913, « voir une prise », étape 3) The fil of the takes of a conversation (`count`, the one shown at `at`): seven
 * sharp around the take shown, and when there are more, one more at each side, blurred. { from, to } the ones in the
 * page (`to` not held), { first, last } the sharp ones (`last` not held). Whatever the count, nine at most.
 */
export function filWindow(count, at, sharp = 7) {
  const first = Math.max(0, Math.min(at - 3, count - sharp)),
    last = Math.min(count, first + sharp);
  return { from: Math.max(0, first - 1), to: Math.min(count, last + 1), first, last };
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
const mediaOf = record => (['video', 'audio', 'object', 'maquette'].includes(record?.mediaType) ? record.mediaType : 'image');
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
  if (role === 'refilm_source') return 'Angle changé';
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
 * (0.6.612) The actions of a take (planches Image, Vidéo, Animer): their name, their drawing, the verb the server says a
 * model here can do (GET /api/tools/actions), and why they are greyed when none does. `made`: made from the window
 * itself (Refaire), `busy` said while it is; the others open their page. (0.6.914, « voir une prise », étape 4)
 * Their bubble says their name, and why when greyed: no phrase of help. « Changer la caméra » is « Changer d’angle »
 * everywhere (his answer of 14/12). `object`: what is done to an object in 3D here (it was on the object).
 */
export const TAKE_ACTIONS = {
  turn: {
    name: 'Changer d’angle',
    glyph: 'lens',
    verb: 'turn',
    missing: () => 'Aucun modèle ne sait montrer une image sous un autre angle.',
  },
  refilm: {
    name: 'Changer d’angle',
    glyph: 'lens',
    verb: 'refilm_video',
    missing: () => 'Aucun modèle ne sait changer l’angle d’une vidéo.',
  },
  extend: {
    name: 'Prolonger',
    glyph: 'extend',
    verb: 'extend_video',
    missing: () => 'Aucun modèle ne sait prolonger une vidéo.',
  },
  interpolate: {
    name: 'Interpoler',
    glyph: 'interpolate',
    verb: 'interpolate',
    missing: () => 'Aucun modèle d’interpolation actif.',
  },
  upscale: {
    name: 'Upscale',
    glyph: 'upscale',
    verb: 'upscale',
    missing: media => `Aucun modèle ne sait agrandir ${media === 'video' ? 'une vidéo' : 'une image'}.`,
  },
  animate: {
    name: 'Animer',
    glyph: 'animate',
    verb: 'animate',
    made: true,
    missing: () => 'Aucun modèle vidéo ne part d’une image.',
  },
  // (0.6.843, « Pas assez mis en valeur ») An image in the Distribution of its project. (0.6.897, Léo le 13/12) Its
  // sheet is the panel at the right of this window: pressed, the settings of the character or of the place in the
  // place of the details of the take; pressed again, the details back (what was set is kept).
  person: { name: 'Personnage', glyph: 'person', cast: 'character' },
  place: { name: 'Lieu', glyph: 'place', cast: 'place' },
  recentre: { name: 'Recentrer la vue', glyph: 'recentre', object: true },
  spin: { name: 'Tourner tout seul', glyph: 'orbit', object: true },
  remake: {
    name: 'Refaire',
    glyph: 'remake',
    made: true,
    busy: 'Nouvelle prise en cours',
  },
  // (22/12, maquette) Son écran du Studio, avec ce qui l'a faite : le même geste que sous une prise du Chat.
  studio: { name: 'Ouvrir dans le Studio', glyph: 'studio' },
};
/**
 * The actions in the middle of the bar for each kind of take, in their order (a sound has none); Refaire, « Ouvrir dans le
 * Studio » and Télécharger at its right.
 */
export const ACTION_ROWS = {
  image: ['turn', 'upscale', 'animate', 'person', 'place'],
  video: ['extend', 'refilm', 'upscale', 'interpolate'],
  audio: [],
  object: ['recentre', 'spin'],
};
/** A model whose files are here waits for the engine of a new installation alone: said as output-actions.mjs does. */
const lacksEngine = name => `Les fichiers de ${name} sont là : il manque le moteur de génération.`;

export function setupMediaWindow({
  api,
  node,
  icon = () => node('span'),
  // Un mot dit par la page. La vue ouverte la couvre : il se dit alors dedans (`notice`, ci-dessous).
  notice: auDehors = () => {},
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
  // (0.6.926) `word(record, index)`: what the take is in the Distribution of its own project (« character », « place »,
  // « sheet », ''), for the pictogram before its number, as its tile says it.
  cast = null,
  // (23/12) Les versions des maquettes du Chat (chat/apercu/versions.mjs) : une maquette s'ouvre dans la même vue, ses autres
  // versions autour d'elle (prises/maquette.mjs). Ce n'est pas une prise : rien ne la note, ne la suit ni ne la refait.
  versions = null,
}) {
  const $ = id => document.getElementById(id);
  const dialog = $('original-dialog');
  const avis = avisDansLaVue({ element: $('media-dit') });
  const notice = texte => (dialog.open ? avis.dire(texte) : auDehors(texte));
  let viewVersion = 0,
    opener = null,
    aSaPlace = () => null,
    viewController = null,
    shown = null,
    around = null,
    comparison = null,
    eyeOver = null,
    eyeWatch = null,
    viewer = null,
    spin = null,
    // (An object in 3D shown: where its viewer is drawn, and its round of loading; why Recentrer and Tourner tout seul
    // cannot be pressed yet, '' once it is drawn.)
    objectParts = [],
    objectWhy = '',
    // (0.6.921) The thread of the takes the window goes along (threadFor): { entries, at, project }.
    thread = null,
    // The projects read while the window is open: id → Promise<{ runs, conversations }>.
    projects = new Map(),
    // The conversations read apart (another project, a conversation not listed): id → Promise<runs>.
    loose = new Map(),
    detailsOpen = false,
    promptOpen = false,
    // (0.6.612) The buttons of the bar of the actions of the take shown: { id, button, mark, record, index, media }.
    actionButtons = [],
    // (0.6.612) What Refaire makes from this window until its take is made, kept when the window closes:
    // { kind, key (the take it is made from), conversationId, project, fraction }.
    making = null,
    // (0.6.613) « A donné » of the take shown: { title, pieces, record, index, version, made }, and the round of the
    // take being made from it there.
    given = null,
    givenRing = null,
    // (0.6.613) The image shown at 100 % (zoomAt): { width, height, frameWidth, frameHeight, x, y }, or null.
    zoom = null;
  // (0.6.913) At the foot of the box, only while the pointer is on the take; in full screen, the whole of its layer.
  const player = setupTakePlayer({ host: $('take-player'), node, inline: true, fullscreen: () => $('media-zone') });
  // (0.6.914) Refaire and Télécharger unroll their word only where it does not reach the middle of the bar (a small
  // window): measured once the page has laid the bar out (its width, the actions of the take shown), never mid-turn.
  const fitEdges = () => {
    const bar = $('media-take-actions'),
      { right } = bar.getBoundingClientRect(),
      // (Du bout de la bande jusqu'où va chaque mot déroulé : « Ouvrir dans le Studio » part de plus loin.)
      words = [...bar.querySelectorAll('.media-edge')].map(
        edge => right - edge.getBoundingClientRect().left + (edge.querySelector('.media-edge-word')?.scrollWidth ?? 0),
      );
    bar.classList.toggle('is-tight', (bar.clientWidth - $('media-bar-middle').offsetWidth) / 2 < Math.max(0, ...words) + 12);
  };
  if (globalThis.ResizeObserver) {
    const watch = new ResizeObserver(fitEdges);
    watch.observe($('media-take-actions'));
    watch.observe($('media-bar-middle'));
  }
  // ------------------------------------------------------------------ its places (0.6.912)
  /**
   * Where the box, the fil above it and the bar under it are in the window (take-scene.mjs, windowLayout), said to the
   * sheet by variables of #media-box; the scene at its scale; the box gone left while the panel is open.
   */
  let panelOpen = false,
    infosShown = false,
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
    for (const parts of scene.cards()) if (parts.maquette) layStill(parts.still, 'maquette', 0, parts.maquette);
    maquettes?.placer();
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
  // (0.6.915, « voir une prise », étape 5) Its chevron closes it; its tabs: Infos, and the sheet of the character or of
  // the place the take is, when it is one (`infosShown`: Infos chosen over that sheet).
  $('media-panel-close').onclick = () => togglePanel(false);
  $('media-tab-infos').onclick = () => {
    infosShown = true;
    paintCast();
  };
  $('media-tab-cast').onclick = () => {
    infosShown = false;
    paintCast();
  };
  // ------------------------------------------------------------------ the scene (0.6.912)
  const calm = () => Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    scene = setupScene({
      rail: $('media-rail'),
      node,
      onGo: by => step(by),
      onInfos: () => togglePanel(),
      // (0.6.917) Its small picture pressed: that take comes to the front, from that corner.
      onMini: () => {
        const pair = shown ? cast?.pair?.(shown.record, shown.index) : null;
        if (pair) show(entryOf(pair.record, pair.index), undefined, { zoom: true });
      },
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
  /** La place de ce média dans sa boîte ; `ecran` : celui d'une maquette, qui ne s'agrandit jamais. */
  const boxOf = (media, ratio, ecran) =>
    media === 'object' ? OBJECT_BOX : media === 'maquette' ? boiteDeMaquette(ecran, placed?.scale) : boxFit(ratio);
  /** Lays the still of a card at its place in the box: a picture at its format, an object as the maquette has it. */
  function layStill(still, media, ratio, ecran) {
    const box = boxOf(media, ratio, ecran);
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
    const vers = 'Aller à la ' + barName(entry).replace(/^./, debut => debut.toLowerCase());
    parts.card.setAttribute('aria-label', vers);
    // (0.6.920) No bubble: its number is on it (« Prise 88 » under the pointer said nothing more).
    parts.hit.setAttribute('aria-label', vers);
    parts.maquette = entry.record.maquette?.ecran ?? null;
    layStill(parts.still, media, ratioOf(entry), parts.maquette);
    parts.still.onload = () => {
      if (parts.key === entry.key && media !== 'object' && !ratioOf(entry) && parts.still.naturalWidth)
        layStill(parts.still, media, parts.still.naturalWidth / parts.still.naturalHeight);
    };
    if (still) parts.still.src = still;
    parts.still.hidden = !still;
    numberOf(parts, entry);
    miniOf(parts, entry);
    glowOf(parts, media);
    waveOf(parts, entry, media);
    lightOf(parts, entry, media);
  }
  /**
   * (0.6.917, « voir une prise », étape 7) The other image of a character, small at the bottom right of its card: its
   * planche on its photo, its photo on its planche (cast.pair). A small card of that take, its box at 20 %: its light
   * and its picture at its format, no word; its name in its bubble. Pressed, that take comes to the front (onMini).
   */
  function miniOf(parts, entry) {
    const pair = entry.record.maquette ? null : cast?.pair?.(entry.record, entry.index),
      other = pair ? entryOf(pair.record, pair.index) : null;
    parts.mini.hidden = !other;
    parts.miniKey = other?.key ?? '';
    if (!other) return;
    const still = stillOf(other, { light: true }),
      fit = boxFit(ratioOf(other)),
      name = barName(other);
    if (still) parts.miniStill.src = still;
    else parts.miniStill.removeAttribute('src');
    for (const [side, value] of [
      ['left', fit.x],
      ['top', fit.y],
      ['width', fit.width],
      ['height', fit.height],
    ])
      parts.miniStill.style[side] = Math.round(value * MINI.scale * 100) / 100 + 'px';
    parts.mini.title = name;
    parts.mini.setAttribute('aria-label', 'Voir la ' + name.toLowerCase());
    let canvas = parts.miniLight.querySelector?.('canvas');
    if (!canvas) {
      canvas = node('canvas', 'take-card-canvas');
      canvas.setAttribute('aria-hidden', 'true');
      parts.miniLight.append(canvas);
    }
    const paint = pixels => parts.miniKey === other.key && paintLight(canvas, pixels, CARD_LIGHT.width, CARD_LIGHT.height);
    if (cardLights.has(other.key)) return void paint(cardLights.get(other.key));
    paint(null);
    idle(() => void cardLightOf(other).then(paint));
  }
  /**
   * (0.6.913) The number of a take at the top left of its card: « 149 ». (0.6.926, maquette « les boutons d'une
   * prise », étape 4) The full pictogram of its kind before it, as on its tile (« ▶ 149 », « 👤 149 », a sound's too); an
   * image alone has none. A take without a number has none.
   */
  function numberOf(parts, entry) {
    if (entry.record.maquette) {
      parts.number.hidden = false;
      return void parts.number.replaceChildren(...etiquetteDeLaPrise(entry.record));
    }
    const take = entry.record.outputs?.[entry.index]?.take,
      kind = cast?.word?.(entry.record, entry.index) || cast?.mark?.(entry.record, entry.index)?.kind;
    parts.number.hidden = !Number.isInteger(take);
    if (parts.number.hidden) return void parts.number.replaceChildren();
    const drawing = screenKind(mediaOf(entry.record), kind);
    const sign = drawing ? icon(drawing) : null;
    // Le même dessin que sur sa tuile des Archives (maquette), pas le pictogramme plein de la salle.
    sign?.querySelector?.('use')?.setAttribute('href', `#k-${DESSINS[drawing]}`);
    parts.number.replaceChildren(...(sign ? [sign] : []), node('span', '', String(take)));
  }
  /** (Sound, object) A little white behind it: the glow of the maquette, a picture made once (no gradient of CSS). */
  function glowOf(parts, media) {
    let glow = parts.card.querySelector?.('.take-card-glow');
    if (media === 'audio' || media === 'object') {
      if (!glow) {
        glow = node('span', 'take-card-glow');
        parts.media.before(glow);
      }
      glow.style?.setProperty?.('--glow-mask', glowMask(node));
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
  function rememberLight(key, pixels) {
    cardLights.set(key, pixels);
    if (cardLights.size > 24) cardLights.delete(cardLights.keys().next().value);
    return pixels;
  }
  // Une vidéo peut livrer une image noire avant sa première vraie image.
  function cardPixels(picture, colors, video) {
    const channels = channelsOf({ picture, colors }, CARD_LIGHT);
    if (!channels || (video && !channels.some(channel => channel.some(value => value > 4 / 255)))) return null;
    return cardLightPixels(channels);
  }
  function lightOf(parts, entry, media) {
    let canvas = parts.light.querySelector?.('canvas');
    // (Une maquette : sa carte reste sombre, on voit où elle finit, même toute blanche.)
    if (['audio', 'object', 'maquette'].includes(media)) return void canvas?.remove?.();
    if (!canvas) {
      canvas = node('canvas', 'take-card-canvas');
      canvas.setAttribute('aria-hidden', 'true');
      parts.light.append(canvas);
    }
    const paint = pixels => parts.key === entry.key && paintLight(canvas, pixels, CARD_LIGHT.width, CARD_LIGHT.height);
    if (cardLights.has(entry.key)) return void paint(cardLights.get(entry.key));
    paint(null);
    // A take just made (Refaire): its thumbnail comes a moment after it. Asked again while it is shown, or its ground
    // stayed black.
    const ask = tries =>
      idle(
        () =>
          void cardLightOf(entry).then(pixels => {
            if (pixels || tries <= 1) return void paint(pixels);
            globalThis.setTimeout?.(() => parts.key === entry.key && ask(tries - 1), 1500);
          }),
      );
    ask(8);
  }
  async function cardLightOf(entry) {
    if (cardLights.has(entry.key)) return cardLights.get(entry.key);
    const picture = await pictureOf(entry);
    // Le lecteur a parfois fourni une image avant que le décodage de la vignette ne se termine.
    if (cardLights.has(entry.key)) return cardLights.get(entry.key);
    const video = mediaOf(entry.record) === 'video';
    const pixels = cardPixels(picture, entry.record.outputs?.[entry.index]?.colors, video);
    if (!pixels) {
      pictures.delete(entry.key);
      return null;
    }
    return rememberLight(entry.key, pixels);
  }
  /** After what the page does now: when it is idle (at most 0.4 s later). */
  const idle = work =>
    globalThis.requestIdleCallback ? requestIdleCallback(() => work(), { timeout: 400 }) : globalThis.setTimeout?.(work, 60);
  /**
   * The cards of the scene for the take shown: the takes up to two steps before and after it, the end of the thread
   * an empty card; `by`: the direction of the turn (the takes come from that side), 0 for none. The heavy part of the
   * take (its frame, its clip, its object, its wave) goes to the card of the middle.
   */
  function layScene(by = 0, { instant = false, zoom = false } = {}) {
    const slots = {};
    for (const side of [-1, 1])
      for (let far = 1; far <= 2; far++) {
        const found = entryAt(side * far);
        if (!found) {
          slots[side * far] = { empty: true };
          break;
        }
        slots[side * far] = { key: found.key, fill: parts => fillCard(parts, found) };
      }
    if (shown) {
      const entry = entryOf(shown.record, shown.index);
      slots[0] = { key: entry.key, fill: parts => fillCard(parts, entry) };
    }
    const here = scene.lay(slots, { by, instant, zoom });
    if (here && $('media-zone').parentNode !== here.media) here.media.append($('media-zone'));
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
    thread = null;
    given = givenRing = null;
    filDrawn = new Map();
    $('media-fil-takes')?.replaceChildren($('media-fil-line'));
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
  // ------------------------------------------------------------------ the fil (0.6.913) and the thread (0.6.921)
  const barName = entry =>
    entry.record?.maquette ? nomDeLaPrise(entry.record) : Number.isInteger(entry.take) ? 'Prise ' + entry.take : 'Une création';
  /** The small squares of the fil in the page, by the key of their take. */
  let filDrawn = new Map();
  /**
   * The fil of the thread (the maquette): its takes as squares of 30 px, the newest at the left, at 42 %; the take
   * shown whole, ×1.16, the small line of ivory under it gliding from one to the next (0.42 s); seven sharp, one blurred
   * more at each side when there are more (filWindow: nine at most in the page, whatever the count). The take being
   * made (Refaire) heads the takes of its conversation in the colours of Flux: not a take to go to. The take
   * shown is the only square the Tab key stops on; ← → go to the others. (0.6.921, son idée du 14/12) It goes on into
   * the conversations beside it as the thread does, without their names at its ends.
   */
  function drawFil() {
    const row = $('media-fil-takes');
    if (!row || !thread) return;
    placeMaking();
    const { entries, at: here } = thread,
      { from, to, first, last } = filWindow(entries.length, Math.max(0, here)),
      focused = document.activeElement?.classList?.contains?.('media-fil-take'),
      wanted = [],
      drawn = new Map();
    for (let at = from; at < to; at++) {
      const entry = entries[at],
        element = filDrawn.get(entry.key) ?? filTake(entry);
      drawn.set(entry.key, element);
      const name = entry.making ? 'Prise en cours' : barName(entry);
      element.setAttribute('aria-label', name);
      element.title = name;
      element.classList?.toggle('is-shown', at === here);
      element.classList?.toggle('is-blurred', at < first || at >= last);
      if (at === here) element.setAttribute('aria-current', 'true');
      else element.removeAttribute('aria-current');
      element.tabIndex = at === here ? 0 : -1;
      wanted.push(element);
    }
    filDrawn = drawn;
    // The ones that stay are not moved (they keep their transitions): take-tile.mjs.
    put(row, [$('media-fil-line'), ...wanted]);
    $('media-fil-line')?.style?.setProperty?.('--fil-at', String(Math.max(0, here - from)));
    if (focused) filDrawn.get(entries[here]?.key)?.focus?.({ preventScroll: true });
  }
  /** A square of the fil: the picture of its take (a sound, its sign); a click goes to it. */
  function filTake(entry) {
    const element = node('button', 'media-fil-take');
    element.type = 'button';
    element.dataset.key = entry.key;
    if (entry.making) element.classList?.add('is-making');
    else if (mediaOf(entry.record) === 'audio') element.append(icon('wave'));
    // (Une version sans image : son rang.)
    else if (entry.record.maquette && !stillOf(entry)) element.append(node('span', 'media-fil-version', `v${entry.record.maquette.version}`));
    else {
      const picture = node('img', 'media-fil-picture'),
        still = stillOf(entry, { light: true });
      picture.alt = '';
      picture.decoding = 'async';
      picture.draggable = false;
      if (still) picture.src = still;
      if (mediaOf(entry.record) === 'object') picture.classList?.add('is-object');
      element.append(picture);
    }
    element.onclick = () => {
      // (0.6.612) The take being made: nothing to show yet.
      if (entry.making) return void showLive(true);
      if (entry.key === shown?.key) showLive(false);
      if (entry.key === shown?.key || !thread) return;
      // (Telle qu'elle est maintenant : une maquette a pu changer depuis que son carré est dessiné.)
      const at = thread.entries.findIndex(item => item.key === entry.key);
      show(thread.entries[at] ?? entry, undefined, { by: at < thread.at ? -1 : 1 });
    };
    return element;
  }
  /**
   * (0.6.612) The take Refaire is making (planche Animer): at the head of the takes of its conversation in the
   * thread, until its take is listed in its place. Not a take: the turns pass it by.
   */
  function placeMaking() {
    if (shown?.media === 'maquette') return;
    const before = thread.entries.findIndex(entry => entry.making),
      entries = before < 0 ? thread.entries : thread.entries.filter(entry => !entry.making),
      head = making ? entries.findIndex(entry => entry.record.conversationId === making.conversationId) : -1;
    if (before < 0 && head < 0) return;
    thread.entries = head < 0 ? entries : [...entries.slice(0, head), { making: true, key: 'making:' + making.key }, ...entries.slice(head)];
    thread.at = Math.max(0, thread.entries.findIndex(entry => entry.key === shown?.key));
  }
  /**
   * The take `k` steps from the one shown (k from -2 to 2) along the thread, the newest at the left; the take being made
   * is not one to go to yet. Null beyond the end of the thread.
   */
  function entryAt(k) {
    if (!thread || thread.at < 0) return null;
    const by = Math.sign(k);
    let at = thread.at;
    for (let left = Math.abs(k); left > 0; left--) {
      do at += by;
      while (thread.entries[at]?.making);
      if (!thread.entries[at]) return null;
    }
    return thread.entries[at];
  }
  /**
   * A turn of the scene to the take `by` steps away (a card at the side, the wheel, ← →), or as far as the thread goes
   * that way; at its end, the bump.
   */
  function step(by) {
    for (let k = by; k; k -= Math.sign(k)) {
      const target = entryAt(k);
      if (target) return void show(target, undefined, { by: k });
    }
    scene.bump(Math.sign(by));
  }
  // The wheel: up, the next take (at the right); down, the one before. (0.6.919, son retour du 14/12) A take a notch,
  // at once, as quick as ← → : three notches in a row, three takes (a gesture made one, then nothing for 260 ms, and
  // what was turned meanwhile went on counting: turned back, it could still go on). A notch of a mouse: its wheelDelta
  // in whole 120s. A touchpad or a free wheel (fine steps, then their momentum): a take each 100 px, counted from naught
  // again after a pause of 200 ms or when it turns back. Not on the panel, nor on an image at 100 % (it moves it), nor
  // on an object (it brings it nearer: their own wheel).
  let wheeled = 0,
    wheelAt = -Infinity;
  dialog.addEventListener?.(
    'wheel',
    event => {
      if (event.defaultPrevented || event.target?.closest?.('#media-panel, .object-viewer, .maquette-code')) return;
      event.preventDefault?.();
      const notches = (event.wheelDeltaY ?? 0) / 120;
      if (Number.isInteger(notches) && notches) {
        wheeled = 0;
        return void step(notches);
      }
      const delta = (event.deltaY || 0) * (event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? 800 : 1),
        now = event.timeStamp ?? 0;
      if (!delta) return;
      if (now - wheelAt > 200 || Math.sign(delta) !== Math.sign(wheeled)) wheeled = 0;
      wheelAt = now;
      wheeled += delta;
      const takes = Math.trunc(wheeled / 100);
      if (!takes) return;
      wheeled -= takes * 100;
      step(-takes);
    },
    { passive: false },
  );
  // ------------------------------------------------------------------ closing
  // (Léo, 22/12) Un clic à côté ferme : le fond, le tour de l'image, les vides de la bande du bas et des voisines du
  // haut. Ni un tirer, ni le clic qui ne fait que refermer un menu (il part avant la fenêtre : lu à la capture).
  const AROUND_IT = ['media-box', 'media-scene', 'media-rail', 'media-zone', 'media-fil', 'media-fil-takes', 'media-take-actions', 'media-bar-middle', 'media-bar-start', 'media-opinions'];
  let pressed = null,
    menuOpen = false;
  globalThis.addEventListener?.(
    'pointerdown',
    () => (menuOpen = Boolean(globalThis.document?.querySelector?.('.glass-menu:popover-open, .cast-chooser:popover-open'))),
    true,
  );
  dialog.addEventListener?.('pointerdown', event => (pressed = event));
  const dragged = event =>
    event.type === 'click' && pressed && Math.hypot(event.clientX - pressed.clientX, event.clientY - pressed.clientY) > 5;
  dismissSettingsOnOutsideClick(dialog, undefined, {
    empty: (target, event) =>
      !menuOpen &&
      !dragged(event) &&
      (target === dialog || AROUND_IT.some(id => target === $(id)) || Boolean(target?.classList?.contains?.('media-bar-group'))),
  });
  dialog.addEventListener('close', clean);
  dialog.addEventListener('close', forget);
  dialog.addEventListener('close', avis.fermer);
  // (Au clavier) La prise fermée, la main revient à ce qui l'avait avant elle (sa tuile), sauf si autre chose l'a
  // prise entre-temps : le navigateur ne le fait pas seul pour cette fenêtre, et Tab repartait du haut de la page.
  dialog.addEventListener('close', () => {
    // (Sa tuile partie, son fichier disparu : celle qui a pris sa place dans la liste.)
    const back = opener && (opener.isConnected ? opener : aSaPlace()),
      doc = globalThis.document,
      held = doc?.activeElement;
    opener = null;
    aSaPlace = () => null;
    if (back?.isConnected && (!held || held === doc.body || held === dialog || dialog.contains?.(held)))
      back.focus?.({ preventScroll: true });
  });
  // (0.6.897) The sheet of a character goes with the window (what was typed in it is kept first).
  dialog.addEventListener('close', () => {
    castKey = '';
    if (castOn) cast?.close();
  });
  /** Échap : l'image à 100 % redevient entière, le code d'une maquette se ferme, puis le panneau, puis la vue. */
  function reculer() {
    if (zoom) unzoom();
    else if (!maquettes?.fermerLeCode()) {
      if (panelOpen) togglePanel(false);
      else dialog.close();
    }
  }
  dialog.addEventListener('keydown', event => {
    // (0.6.911) Échap closes it (no longer a modal dialog: the browser does not), or with the image at 100 %, makes it
    // whole again. The focus in the bar above it (Moodix AI): app.js.
    if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) {
      event.preventDefault();
      // Dans un champ de la fiche, Échap le quitte seulement (ce qui est écrit est gardé) : la prise reste.
      if (/^(INPUT|TEXTAREA)$/.test(event.target?.tagName ?? '')) return void dialog.focus?.({ preventScroll: true });
      return reculer();
    }
    // The space plays the clip or the sound shown, or pauses it, the window itself in hand (0.6.97).
    if (event.key === ' ' && event.target === dialog && player.toggle()) return void event.preventDefault();
    const typing = /^(INPUT|TEXTAREA|SELECT|VIDEO)$/.test(event.target?.tagName ?? ''),
      own = event.target?.closest?.('.media-wave, .object-viewer, .maquette-code');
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
    maquettes?.fermer();
    // (Une maquette vue sur un autre écran que le sien reprend le sien : c'est celui de son image.)
    const avant = scene.here();
    if (avant?.maquette) layStill(avant.still, 'maquette', 0, avant.maquette);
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
    objectWhy = 'L’objet se charge.';
    for (const part of objectParts.splice(0)) part.remove?.();
    $('media-wave').hidden = true;
    $('media-wave').replaceChildren();
    $('media-wave').removeAttribute('role');
    $('media-wave').removeAttribute('tabindex');
    sound = null;
  }
  // ------------------------------------------------------------------ the take at its format, in its card
  /**
   * The frame of the take shown, in its box (take-scene.mjs, boxFit): at its format with 28 px around it; an object
   * where the maquette lays it. (0.6.912) Its thumbnail is the picture of its card, under the frame.
   */
  function frameAt(width, height, media) {
    const frame = $('media-frame'),
      ratio = width > 0 && height > 0 ? width / height : 0,
      ecran = { largeur: width, hauteur: height },
      box = boxOf(media, ratio, ecran);
    for (const [name, value] of [
      ['--frame-left', box.x],
      ['--frame-top', box.y],
      ['--frame-width', box.width],
      ['--frame-height', box.height],
    ])
      // (Sur la zone aussi : « Refaire » en train de se faire prend la place de l'image, à côté du cadre.)
      for (const element of [frame, $('media-zone')]) element.style?.setProperty?.(name, value + 'px');
    // (Its card, if it has its picture, lays it at the same place: the same take, read further.)
    const here = scene.here();
    if (here?.key === shown?.key && media !== 'object') layStill(here.still, media, ratio, ecran);
    return box;
  }
  /** (0.6.598) A take without any picture yet: the frame in the gradient of its colours until the original comes. */
  function paintTint(colors) {
    const frame = $('media-frame');
    frame.classList?.add('is-tinted');
    for (const [at, color] of (tintOf(colors) ?? []).entries()) frame.style?.setProperty?.('--tint-' + (at + 1), color);
  }
  /** The light of the card of a take made again (from the first picture of its clip): drawn on its card now. */
  function relight(key, pixels, video) {
    rememberLight(key, pixels);
    showTakeLight(key, video);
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
  /**
   * A line of the panel (media-details.mjs): its name at the left, its value at the right on one line. (0.6.920) A value
   * has a bubble when it says more than the line (`title`: the parts of a time, the place of a file), or when it is cut
   * at its end, whole in it; never the same words again. The analysis of the model (`markdown`): read as written, in a
   * box of its own that scrolls.
   */
  function line(list, item) {
    const label = node('dt', '', item.label);
    let value;
    if (item.lines) {
      value = node('dd', 'media-lines');
      for (const text of item.lines) {
        const one = node('span', '', text);
        wholeWhenCut(one);
        value.append(one);
      }
    } else if (item.markdown) {
      value = node('dd', 'media-text media-analysis');
      value.innerHTML = markdownToHtml(item.text);
      dessinerLesFormules(value);
      label.classList?.add('media-text-label');
    } else if (item.text !== undefined) {
      value = node('dd', 'media-text', item.text);
      label.classList?.add('media-text-label');
    } else {
      value = node('dd', 'media-value' + (item.mono ? ' is-mono' : ''), item.value);
      if (item.title) value.title = item.title;
      else if (!item.copy) wholeWhenCut(value);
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
      if (!item.title) wholeWhenCut(value, words);
      value.replaceChildren(words, copy);
      value.classList?.add('has-copy');
    }
    list.append(label, value);
    return value;
  }
  /**
   * (0.6.915) Its prompt in a hollow, Copier at its top right; longer than 260 characters (the maquette), folded, a
   * square button astride its foot unfolds it. Said by its length: nothing of the page is measured for it.
   */
  function fitPrompt() {
    const row = $('media-prompt-row'),
      more = $('media-prompt-more'),
      long = !row.hidden && $('media-prompt').textContent.length > LONG_PROMPT;
    row.classList?.toggle('is-long', long);
    row.classList?.toggle('is-folded', long && !promptOpen);
    more.hidden = !long;
    more.textContent = promptOpen ? 'Réduire' : 'Tout lire';
    more.setAttribute('aria-expanded', String(promptOpen));
  }
  // (0.6.919) Pressed, it unrolls or folds at its height (is-moving: prises/infos.css); folded, the panel goes back to its top.
  $('media-prompt-more').onclick = () => {
    promptOpen = !promptOpen;
    $('media-prompt-row').classList?.add('is-moving');
    fitPrompt();
    const body = $('media-panel-body');
    if (!promptOpen) body.scrollTo ? body.scrollTo({ top: 0, behavior: calm() ? 'auto' : 'smooth' }) : (body.scrollTop = 0);
  };
  $('media-copy').onclick = () => {
    const text = $('media-prompt').textContent;
    if (text) void navigator.clipboard?.writeText(text).then(() => notice('Prompt copié.'), () => {});
  };
  // (0.6.919) Pressed, it unrolls or folds at its height (is-moving: prises/infos.css).
  $('media-more-toggle').onclick = () => {
    detailsOpen = !detailsOpen;
    $('media-more-toggle').classList?.add('is-moving');
    moreState();
  };
  /**
   * (0.6.919) Open or folded by its button alone, unrolled at its height (prises/infos.css): never hidden. (0.6.920, son retour
   * du 14/12) Folded again for another take, at once: opened for one, it was open for all.
   */
  function moreState() {
    $('media-more-toggle').setAttribute('aria-expanded', String(detailsOpen));
    $('media-more-toggle').classList?.toggle('is-open', detailsOpen);
  }
  /**
   * (0.6.913) Its number is on its card (« PRISE n » left the panel): the window and the panel say it to a screen
   * reader. (0.6.915) Where it was made is the first line of « Plus de détails » (conversationLine).
   */
  function head(output) {
    const numbered = Number.isInteger(output.take);
    $('media-panel-title').textContent = numbered ? 'Prise ' + output.take : 'Une création';
    $('media-panel').setAttribute('aria-label', numbered ? `À propos de la prise ${output.take}` : 'À propos de cette prise');
    $('original-name').textContent = numbered ? 'Prise ' + output.take : 'Une création';
  }
  /**
   * (0.6.613, plan § 6) The lineage of the take: what it was made from (its pieces, the draft it is the final version of,
   * the take it was made again from), and what was made from it (the takes of its project that name it; while Refaire
   * makes one from it, that one in the colours of Flux). (0.6.915) A chain of pictures (the maquette): at the
   * left what it comes from, one under the other (« D'un prompt seul » when nothing), in the middle « Cette prise »,
   * at the right what it gave, grey chevrons between them; each picture opens its take.
   */
  function lineage(record, index, version) {
    const chain = $('media-lineage'),
      media = mediaOf(record),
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
    const before = node('div', 'media-chain-column'),
      here = node('div', 'media-chain-column'),
      after = node('div', 'media-chain-column'),
      toAfter = chainArrow();
    if (from.length) for (const ref of from) before.append(piece(record, ref, ref.word, version));
    else before.append(promptOnly());
    here.append(thisTake(record, index, media));
    chain.replaceChildren(before, chainArrow(), here, toAfter, after);
    given = { pieces: after, arrow: toAfter, record, index, version, made: null };
    paintGiven();
    void projectRuns(projectOf(record), record.conversationId).then(runs => {
      if (version !== viewVersion || !given || given.version !== version) return;
      given.made = childrenOf(runs, record, index);
      paintGiven();
    });
  }
  function chainArrow() {
    const arrow = node('span', 'media-chain-arrow');
    arrow.setAttribute('aria-hidden', 'true');
    arrow.append(icon('chevron'));
    return arrow;
  }
  /** Nothing it comes from: a grey bubble, « D'un prompt seul ». */
  function promptOnly() {
    const item = node('span', 'media-chain-item is-alone'),
      box = node('span', 'media-chain-box');
    box.append(icon('bubble'));
    item.append(box, node('span', 'media-chain-role', 'D’un prompt seul'));
    return item;
  }
  /** « Cette prise »: its picture (a sound, its wave), the small line of ivory under it, its number. */
  function thisTake(record, index, media) {
    const item = node('span', 'media-chain-item is-here'),
      take = record.outputs?.[index]?.take;
    if (media === 'audio') {
      const box = node('span', 'media-chain-box');
      box.append(icon('wave'));
      item.append(box);
    } else {
      const picture = node('img', 'media-chain-picture' + (media === 'object' ? ' is-object' : '')),
        still = stillOf(entryOf(record, index), { light: true });
      picture.alt = '';
      picture.decoding = 'async';
      if (still) picture.src = still;
      item.append(picture);
    }
    item.append(node('span', 'media-chain-number', Number.isInteger(take) ? String(take) : '·'), node('span', 'media-chain-role', 'Cette prise'));
    return item;
  }
  /** What it gave as it is now: the takes made from it, then the one being made; nothing at the right while none. */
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
    given.pieces.hidden = given.arrow.hidden = !chips.length;
  }
  /** (0.6.613) The take being made from the one shown (planche Animer): the colours of Flux, the round that fills. */
  function makingChip() {
    const chip = node('button', 'media-chain-item is-making'),
      flux = node('span', 'media-chain-box is-flux'),
      metal = metalOf(making.fraction),
      ring = metal ? { set: fraction => avancer(metal, fraction) } : progressRing(),
      role = 'Refaite';
    chip.type = 'button';
    flux.append(metal ?? ring.element);
    ring.set(Math.max(0.04, making.fraction || 0));
    chip.append(flux, node('span', 'media-chain-number', ''), node('span', 'media-chain-role', role));
    chip.title = 'Voir la prise en cours · ' + role;
    chip.setAttribute('aria-label', `Prise en cours (${role})`);
    chip.onclick = () => showLive(true);
    givenRing = ring;
    return chip;
  }
  /** The parts of a picture of the chain, before its take is known: greyed until then. */
  function chipParts(role, number = '·') {
    const chip = node('button', 'media-chain-item'),
      picture = node('img', 'media-chain-picture'),
      count = node('span', 'media-chain-number', number),
      words = node('span', 'media-chain-role', role);
    chip.type = 'button';
    picture.alt = '';
    picture.decoding = 'async';
    chip.append(picture, count, words);
    chip.disabled = true;
    return { chip, picture, number: count, words };
  }
  /** A picture of the chain once its take is known (`made`, output `index`): a click opens that take. */
  function fillChip({ chip, picture, number }, made, index, role) {
    const output = made?.outputs?.[index],
      here = Boolean(output && !output.removed && !output.gone),
      take = output?.take,
      name = Number.isInteger(take) ? 'Prise ' + take : 'Une création';
    number.textContent = Number.isInteger(take) ? String(take) : '·';
    chip.title = here ? (Number.isInteger(take) ? `Aller à la prise ${take}` : 'Aller à cette création') : `${name} introuvable`;
    chip.setAttribute('aria-label', here ? `${chip.title} (${role})` : `${name} introuvable`);
    if (mediaOf(made) === 'audio') {
      const box = node('span', 'media-chain-box');
      box.append(icon('wave'));
      picture.hidden = true;
      chip.prepend(box);
    } else {
      const clip = made?.mediaType === 'video',
        still = here ? output.thumbUrl || output.pictureUrl || (clip ? '' : output.originalUrl || '') : '';
      if (still) picture.src = still;
    }
    chip.disabled = !here;
    chip.onclick = () => {
      if (here) show({ record: made, index, key: takeKey(made, index), take });
    };
  }
  /** What it comes from: its take found among those listed, else read; a reference of the project by its name. */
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
  /**
   * The essential and « Plus de détails », written again as what is known of the take grows (its file read). (0.6.915)
   * The essential in tiles, two to a row (the maquette); « Plus de détails » opens with where it was made.
   */
  function lines(record, index, known) {
    const media = mediaOf(record),
      output = record.outputs?.[index] ?? {};
    $('media-metadata').replaceChildren(...essentials(record, media, known).map(item => tile(item, known)));
    const more = $('media-more-list');
    more.replaceChildren();
    conversationLine(more, record);
    const folder = String(output.source?.subfolder ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''),
      place = output.source?.filename ? (folder ? `${folder}/${output.source.filename}` : output.source.filename) : '';
    const file = output.source?.filename ? fileWord(output.source.filename, known) : '';
    for (const item of details(record, media, { file, place })) line(more, item);
    $('media-more-toggle').hidden = !more.children?.length;
  }
  /**
   * (0.6.915) A tile: its name in small capitals, its value under it on one line (whole in its bubble); the format with
   * its small outline, at the shape of the take.
   */
  function tile(item, known) {
    const element = node('div', 'media-tile'),
      value = node('dd', 'media-tile-value' + (item.mono ? ' is-mono' : ''));
    element.dataset.line = item.key;
    if (item.key === 'format' && known.width > 0 && known.height > 0) {
      const shape = node('i', 'media-tile-shape'),
        wide = known.width >= known.height;
      shape.style?.setProperty?.('width', (wide ? 16 : Math.round((16 * known.width) / known.height)) + 'px');
      shape.style?.setProperty?.('height', (wide ? Math.round((16 * known.height) / known.width) : 16) + 'px');
      value.append(shape);
    }
    const words = node('span', '', item.value);
    value.append(words);
    if (item.title) value.title = item.title;
    else wholeWhenCut(value, words);
    element.append(node('dt', 'media-tile-name', item.label), value);
    return element;
  }
  /** (0.6.915) Where it was made, first of « Plus de détails »: « projet / conversation », a click opens it. */
  function conversationLine(list, record) {
    const where = describe(record);
    if (!where?.title) return;
    const name = `${where.project || 'Default project'} / ${where.title}`,
      link = node('button', 'media-line-link', name),
      value = node('dd', 'media-value');
    link.type = 'button';
    wholeWhenCut(link);
    link.setAttribute('aria-label', 'Ouvrir la conversation ' + where.title);
    link.onclick = () => {
      dialog.close();
      where.open?.();
    };
    value.append(link);
    list.append(node('dt', '', 'Conversation'), value);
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
   * Shows `entry` ({ record, index }): the scene, the panel, the fil; the takes beside it read ahead. `blob`: its
   * original, already read by whoever opens it. (0.6.912) `by`: the turn that brings it (-1 from the left, 1 from the
   * right, 0 at once). (0.6.917) `zoom`: from the small picture of the take before, to the front.
   */
  function show(entry, blob, { by = 0, zoom = false } = {}) {
    const { record, index } = entry;
    clean();
    showLive(false);
    const version = viewVersion,
      media = mediaOf(record),
      output = record.outputs?.[index] ?? {},
      parameters = record.parameters ?? {};
    viewController = new AbortController();
    if (shown?.key !== entry.key) {
      detailsOpen = false;
      $('media-more-toggle').classList?.remove('is-moving');
    }
    shown = { record, index, key: entry.key, media };
    if (media !== 'maquette') onShown(record, index);
    const opening = !dialog.open;
    if (opening) {
      opener = globalThis.document?.activeElement ?? null;
      aSaPlace = placeGardee(opener);
      // (0.6.911) Not modal: under the bar of Moodix, whose Moodix AI stays in reach (app.js, takeOpened).
      dialog.show();
      layout();
      // The take itself in hand, not its player: the arrows go to the next one.
      dialog.focus?.();
    }
    $('media-box').dataset.media = media;
    $('media-error').textContent = '';
    if (media === 'maquette') return showMaquette(entry, { opening, by });
    nommerLaVue('Les prises autour de celle-ci', 'Actions sur cette prise');
    // The panel: its number, its prompt, its tiles, what it was made from.
    head(output);
    const words = hasPrompt(record, media) ? layoutCaption(record.prompt) || '' : '';
    $('media-prompt').textContent = words;
    $('media-prompt-row').hidden = !words;
    // (Another take: its prompt folded at once.)
    $('media-prompt-row').classList?.remove('is-moving');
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
    // Its thread: as the page that opened it gives it, else its project as the page knows it, then as the server lists it.
    threadFor(record, index);
    // (0.6.912) The scene: the take and those beside it, turned to it; the light of the room; its actions.
    layScene(opening ? 0 : by, { instant: opening, zoom: !opening && zoom });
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
  // ------------------------------------------------------------------ une maquette (23/12, prises/maquette.mjs)
  function nommerLaVue(fil, bande) {
    $('media-fil').setAttribute('aria-label', fil);
    $('media-take-actions').setAttribute('aria-label', bande);
  }
  const maquettes = versions
    ? maquettesDansLaVue({
        $,
        versions,
        notice,
        reculer,
        echelle: () => placed?.scale ?? 1,
        cadrer: ({ largeur, hauteur }) => void frameAt(largeur, hauteur, 'maquette'),
        titre: (nom, entier) => {
          $('media-panel-title').textContent = nom;
          $('media-panel').setAttribute('aria-label', 'À propos de la maquette');
          $('original-name').textContent = entier;
        },
      })
    : null;
  function showMaquette(entry, { opening, by }) {
    nommerLaVue('Les versions de cette maquette', 'Actions sur cette maquette');
    // (Ouverte du petit chat, par-dessus une prise : ce que la vue disait d'elle s'en va.)
    given = givenRing = null;
    castKey = '';
    if (castOn) cast?.close();
    actionButtons = [];
    paintCast();
    $('media-panel-body').scrollTop = 0;
    $('media-take-actions').onpointerenter = () => maquettes.relire();
    threadFor(entry.record, entry.index);
    layScene(opening ? 0 : by, { instant: opening });
    roomLight(entry);
    // (Dans sa carte, et plus avant : changer un cadre de place le recharge.)
    maquettes.montrer(entry.record);
    ahead();
  }
  /** Les versions de la conversation `id` ont changé : le fil et la bande suivent, la vue aussi quand il le faut (maquette-suite.mjs). */
  function maquettesChangees(id) {
    if (!dialog.open || shown?.media !== 'maquette' || shown.record.conversationId !== id) return;
    const next = givenThread(),
      at = next?.entries.findIndex(entry => entry.key === shown.key) ?? -1;
    if (at < 0) return;
    const versionsDe = ({ entries }) => entries.map(entry => entry.record.maquette),
      [avant, apres] = [versionsDe(thread), versionsDe(next)],
      fichier = celleDuFichier(avant, thread.fichier),
      suivie = versionASuivre({ avant, apres, regardee: shown.record.maquette.numero, fichier });
    thread = { ...next, at, fichier: celleDuFichier(apres, fichier) };
    if (suivie) return void show(next.entries[apres.indexOf(suivie)], undefined, { by: apres.indexOf(suivie) > at ? 1 : -1 });
    shown = { ...shown, record: next.entries[at].record };
    // Une image arrivée après coup : son carré ne disait que son rang, sa carte était vide.
    for (const entry of next.entries) if (stillOf(entry) && filDrawn.get(entry.key)?.querySelector('.media-fil-version')) filDrawn.delete(entry.key);
    for (const { key, still } of scene.cards()) {
      const entry = still.hidden && next.entries.find(autre => autre.key === key),
        image = entry && stillOf(entry);
      if (image) Object.assign(still, { src: image, hidden: false });
    }
    drawFil();
    layScene();
    maquettes.redire(shown.record);
  }
  /**
   * (0.6.921, son idée du 14/12) The thread of the take shown, as one line, the newest at the left: the fil shows nine
   * of it around the take, the scene two at each side, ← → and the wheel go along it. Its own while it holds the take;
   * else what the page that opened the window gives (`context.thread()`: the Archives, the takes of their sheet as their
   * filters leave them, across projects with « Tous les projets », within a conversation chosen, « Je n'aime pas »…);
   * else (the Studio, the Chat, a take out of that list) the takes of its project, conversation by conversation, the
   * newest first: those the page shows of its conversation at once, the whole project once the server lists it.
   */
  function threadFor(record, index) {
    const key = takeKey(record, index);
    let at = thread ? thread.entries.findIndex(entry => entry.key === key) : -1;
    if (at < 0) {
      thread = givenThread() ?? thread;
      at = thread ? thread.entries.findIndex(entry => entry.key === key) : -1;
    }
    if (at >= 0) {
      thread.at = at;
      return void drawFil();
    }
    // Until the server answers: the takes of its conversation among those shown by whoever opened the window.
    const listed = (around?.list?.() ?? []).filter(item => item?.conversationId === record.conversationId),
      seen = new Set(),
      first = [];
    for (const item of listed.length ? listed : [record]) {
      const where = item.outputIndex ?? (item === record ? index : 0),
        made = entryOf(item, where);
      if (!seen.has(made.key) && !item.outputs?.[where]?.removed) {
        seen.add(made.key);
        first.push(made);
      }
    }
    if (!seen.has(key)) first.unshift(entryOf(record, index));
    first.sort(
      (a, b) => String(b.record.createdAt ?? '').localeCompare(String(a.record.createdAt ?? '')) || b.index - a.index,
    );
    thread = { entries: first, at: first.findIndex(entry => entry.key === key), project: projectOf(record) };
    drawFil();
    relist(record);
  }
  /** The thread the page that opened the window gives, each of its takes once; null when it gives none. */
  function givenThread() {
    const list = around?.thread?.();
    if (!Array.isArray(list)) return null;
    const seen = new Set(),
      entries = [];
    for (const item of list) {
      const entry = entryOf(item, item.outputIndex ?? 0);
      if (seen.has(entry.key) || item.outputs?.[entry.index]?.removed) continue;
      seen.add(entry.key);
      entries.push(entry);
    }
    return { entries, at: -1, project: null };
  }
  /**
   * The thread read again: given by the page, as it is now; of a project, as the server lists it (read once while the
   * window is open), its conversations the one with the newest take first, each its takes, the newest first. The
   * cards of the scene that were not known yet follow (the takes beside it, the end of the thread).
   */
  function relist(record) {
    const asked = thread,
      done = next => {
        if (thread !== asked || !dialog.open) return;
        const at = next.entries.findIndex(entry => entry.key === shown?.key);
        if (at < 0) return;
        thread = { ...next, at };
        drawFil();
        layScene();
        ahead();
      };
    if (!asked.project) return void done(givenThread() ?? asked);
    void neighbourhood(record).then(({ project, runs, takes, order }) =>
      done({ project, entries: order.flatMap(id => (id === record.conversationId ? takes : takesOf(runs, id))) }),
    );
  }
  /**
   * The takes beside the one shown, read ahead while nothing moves: the original of an image beside it (decoded), the
   * pictures of those up to two steps away and their lights, the light of the room for those beside it.
   */
  function ahead() {
    for (const k of [-1, 1, -2, 2]) {
      const entry = entryAt(k);
      if (!entry) continue;
      const { record, index } = entry,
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
    video.preload = cardLights.has(shown.key) && poster ? 'metadata' : 'auto';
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
    // La vidéo ouverte fournit le fond même à l'arrêt, sans attendre la fabrication de sa vignette.
    const key = shown.key;
    video.onloadeddata = video.ontimeupdate = () => {
      if (version !== viewVersion || shown?.key !== key || !video.videoWidth) return;
      if (!cardLights.has(key)) {
        const pixels = cardPixels(video, null, true);
        if (!pixels) return;
        relight(key, pixels, video);
      } else if (!prepareTakeLight(key, null)) {
        showTakeLight(key, video);
      }
      video.ontimeupdate = null;
    };
    player.attach(video, { length: known.seconds });
    download(output.originalUrl, output.source.filename);
  }
  // ------------------------------------------------------------------ a sound
  let sound = null;
  /**
   * A sound: its wave in its box, without colour (what is played in ivory, the place in a line). The wave is a slider:
   * a click or a drag goes there, ← → a second. (0.6.913) Read by the player of a clip, at the foot of the box (its ▶,
   * its time, its line, its sound): its time and its round ▶ are no longer in the bar of the actions.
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
        return void player.toggle();
      }
      if (!by && event.key !== 'Home' && event.key !== 'End') return;
      event.preventDefault();
      event.stopPropagation();
      const total = sound.total || 0;
      audio.currentTime =
        event.key === 'Home' ? 0 : event.key === 'End' ? total : Math.min(total, Math.max(0, audio.currentTime + by));
      soundTime();
    };
    player.attach(audio, { audio: true, length: known.seconds });
    soundTime();
    download(output.originalUrl, output.source.filename);
  }
  /** The wave of the sound as it is played: the part played in ivory, the line where it is. */
  function soundTime() {
    if (!sound) return;
    const { audio, total } = sound,
      at = Math.min(total || 0, audio.currentTime || 0),
      share = total > 0 ? at / total : 0;
    sound.wave.setAttribute('aria-valuemin', '0');
    sound.wave.setAttribute('aria-valuemax', String(Math.round(total * 100) / 100));
    sound.wave.setAttribute('aria-valuenow', String(Math.round(at * 100) / 100));
    sound.wave.setAttribute('aria-valuetext', playerTime(at, total));
    const played = Math.round(share * sound.spans.length);
    sound.spans.forEach((span, at) => span.classList?.toggle('is-played', at < played));
    sound.head.style?.setProperty?.('--played', share.toFixed(4));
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
   * An object in 3D (planche Objet 3D): the object itself, turned by the pointer; its round of progress at its top right
   * while its GLB comes (its bubble says it). (0.6.914) Recentrer la vue and Tourner tout seul are in the middle of the
   * bar under the box, greyed with why until it is drawn.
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
      ring = progressRing();
    objectParts.push(host, tools);
    loading.append(ring.element);
    loading.title = 'Chargement de l’original';
    loading.setAttribute('role', 'img');
    loading.setAttribute('aria-label', 'Chargement de l’original');
    tools.append(loading);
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
      objectWhy = '';
    } catch (error) {
      if (version !== viewVersion || error?.name === 'AbortError') return;
      host.remove();
      loading.hidden = true;
      objectWhy = error.message || 'Objet indisponible.';
      $('media-error').textContent = objectWhy;
    }
    paintActions();
  }
  /** Recentrer la vue, Tourner tout seul (pressed again: it stops; turned by the hand: it stops too). */
  function objectAct(id) {
    if (id === 'recentre') {
      stopSpin();
      viewer?.canvas?.dispatchEvent?.(new MouseEvent('dblclick'));
    } else if (spin) stopSpin();
    else startSpin(paintActions);
    paintActions();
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
  // Les icônes de la maquette (index.html, « k- »), par leur dessin.
  const DRAWINGS = {
    recentre: 'recentre',
    orbit: 'tourne',
    lens: 'angle',
    extend: 'prol',
    interpolate: 'fluid',
    upscale: 'upsc',
    animate: 'animer',
    person: 'perso',
    place: 'lieu',
    remake: 'refaire',
    studio: 'studio',
  };
  /** The drawing of a button; an empty mark in a page that draws none. */
  function glyph(name) {
    const svgNS = 'http://www.w3.org/2000/svg';
    if (!document.createElementNS) return node('span', 'media-glyph');
    const svg = document.createElementNS(svgNS, 'svg'),
      use = document.createElementNS(svgNS, 'use');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'media-glyph');
    use.setAttribute('href', '#k-' + DRAWINGS[name]);
    svg.append(use);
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
   * The star, « J'aime » and « Je n'aime pas » (one at most). (0.6.914) Under the bar, in the middle of the box (the
   * maquette), ivory and full once on; the foot of the panel went. Kept with the take (POST /api/gallery/mark), never
   * told to a model. Shown at once, put back as it was when the server refuses it (said in the bubble of the page).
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
    $('media-favorite').setAttribute('aria-pressed', String(output.favorite === true));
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
    // (0.6.920) The scale of the scene: its zoom (prises/scene.css, .media-rail), which the frame's own lengths are in.
    const scale = frame.currentCSSZoom || box.width / (frame.offsetWidth || box.width),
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
   * (0.6.914, « voir une prise », étape 4) The bar under the box (the maquette): no frame, buttons « au trait », each its
   * icon and its name, the line drawn under the word under the pointer; in the middle what is done of the take (an
   * image, then its role after a small grey square: Personnage · Lieu), Refaire at its left edge and Télécharger at its
   * right, their icon alone, their word unrolled under the pointer. Drawn at once with what is known, painted again
   * once the server says what the models here can do, and when the pointer comes.
   */
  function actionBar(record, index, media, version) {
    const start = $('media-bar-start'),
      middle = $('media-bar-middle'),
      row = (ACTION_ROWS[media] ?? []).filter(id => actions || TAKE_ACTIONS[id].object),
      roleAt = row.findIndex(id => TAKE_ACTIONS[id].cast);
    $('media-take-actions').dataset.media = media;
    actionButtons = [];
    start.replaceChildren();
    middle.replaceChildren();
    const group = ids => {
      const element = node('div', 'media-bar-group');
      for (const id of ids) element.append(actionButton(id, record, index, media));
      return element;
    };
    const doing = roleAt < 0 ? row : row.slice(0, roleAt);
    if (doing.length) middle.append(group(doing));
    if (roleAt >= 0) {
      const dot = node('span', 'media-bar-dot');
      dot.setAttribute('aria-hidden', 'true');
      middle.append(dot, group(row.slice(roleAt)));
    }
    if (actions) start.append(...['remake', 'studio'].map(id => actionButton(id, record, index, media)));
    paintActions();
    paintCast();
    if (!actions) return;
    void availability().then(() => version === viewVersion && paintActions());
    $('media-take-actions').onpointerenter = () =>
      void availability().then(() => version === viewVersion && paintActions());
  }
  function actionButton(id, record, index, media) {
    const action = TAKE_ACTIONS[id],
      edge = id === 'remake' || id === 'studio',
      button = node('button', edge ? 'media-edge is-start' : 'media-action'),
      mark = node('span', 'media-action-mark'),
      name = node('span', 'media-action-name media-word', action.name);
    button.type = 'button';
    button.dataset.action = id;
    mark.append(glyph(action.glyph));
    if (edge) {
      const word = node('span', 'media-edge-word');
      word.append(name);
      button.append(mark, word);
    } else button.append(mark, name);
    button.onclick = () => void press(id, record, index, media);
    actionButtons.push({ id, button, mark, name, record, index, media, ring: null });
    return button;
  }
  /**
   * Why an action cannot be done now, '' when it can: one creation at a time from the window; a take whose record does
   * not let it be made again; no model here for it; the page busy (an answer, a generation: `held`).
   */
  function whyNot(id, record, index, media) {
    const action = TAKE_ACTIONS[id];
    if (action.object) return objectWhy;
    // (0.6.916, « voir une prise », étape 6) A character: « Lieu » greyed (the maquette); undone from its sheet first.
    if (action.cast && castOn && castOn !== action.cast) return castOn === 'character' ? 'C’est déjà un personnage.' : 'C’est déjà un lieu.';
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
            ? `${action.name}\n${why}`
            : engine
              ? `${action.name}\n${lacksEngine(engine)}`
              : action.name;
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
      if (id === 'spin') button.setAttribute('aria-pressed', String(Boolean(spin)));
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
  /** An action pressed: said why when it cannot be done; its page opened; Refaire made from here. */
  async function press(id, record, index, media) {
    const action = TAKE_ACTIONS[id];
    if (making && making.kind === id && making.key === takeKey(record, index)) return void notice(action.busy + '.');
    // A press before the server said what the models can do: it is asked first, the press is not lost.
    if (action.verb && !verbs) await availability();
    const why = whyNot(id, record, index, media);
    if (why) return void notice(why);
    if (action.object) return objectAct(id);
    // (0.6.912) Its sheet is in the panel: made a character or a place, the panel opens on it. (0.6.916) Pressed again,
    // the panel opens on its sheet: it is undone from the foot of its sheet only (the maquette).
    if (action.cast && cast) {
      togglePanel(true);
      if (castOn !== action.cast) return void openCast(action.cast, record, index);
      infosShown = false;
      return void paintCast();
    }
    if (!action.made) return void actions?.act?.(record, index, id);
    // Animer confie la nouvelle prise au Studio. Seul Refaire occupe la fenêtre et son fil.
    if (id === 'animate') {
      try {
        await actions.make(id, record, index);
      } catch (error) {
        if (error?.name !== 'AbortError' && error?.message) notice(error.message);
      }
      return;
    }
    await make(id, record, index);
  }
  // (0.6.897) ------------------------------------------------------------ the sheet of a character or of a place
  // The panel at the right shows the details of the take, or the sheet of the character or of the place the image is
  // (`castOn`: its kind). Its host is made once, before the body of the panel.
  let castOn = null,
    castHost = null,
    castKey = '';
  function paintCast() {
    const sheet = Boolean(castOn) && !infosShown,
      tab = $('media-tab-cast');
    if (castHost) castHost.hidden = !sheet;
    $('media-panel-body').hidden = sheet;
    $('media-panel').classList?.toggle('is-cast', sheet);
    // (0.6.915) Its tabs: « Personnage » or « Lieu » only while the take is one.
    tab.hidden = !castOn;
    $('media-tab-infos').hidden = !castOn;
    $('media-panel-title').hidden = Boolean(castOn);
    if (castOn && tab.dataset.kind !== castOn) {
      tab.replaceChildren(node('span', '', castOn === 'character' ? 'Personnage' : 'Lieu'));
      tab.dataset.kind = castOn;
    }
    tab.setAttribute('aria-pressed', String(sheet));
    $('media-tab-infos').setAttribute('aria-pressed', String(!sheet));
    // (0.6.916) « Personnage » pressed says its name (« Astronaute »), the other one greyed (paintActions).
    const named = castOn && shown ? cast?.mark?.(shown.record, shown.index)?.name : '';
    for (const { id, button, name } of actionButtons) {
      const kind = TAKE_ACTIONS[id].cast;
      if (!kind) continue;
      button.setAttribute('aria-pressed', String(castOn === kind));
      name.textContent = (castOn === kind && named) || TAKE_ACTIONS[id].name;
    }
    paintActions();
    // (0.6.913) Its number says it at once: the sign of a character or of a place, or none.
    const here = scene.here();
    if (here && shown && here.key === shown.key) {
      numberOf(here, entryOf(shown.record, shown.index));
      miniOf(here, entryOf(shown.record, shown.index));
    }
  }
  /** Its sheet in the panel (`sheet`: shown at once, else the panel stays on Infos; its tab is there). */
  async function openCast(kind, record, index, { sheet = true } = {}) {
    const version = viewVersion;
    if (!castHost) {
      // (`ancien` : la fiche garde son style d'avant dans le panneau refait.)
      castHost = node('div', 'media-cast ancien');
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
      // (0.6.916) « Ne plus en faire un personnage » at its foot: the image is nobody's (its sheet closes, Infos back).
      leave: () => void cast.leave(record, index),
      // Its name as it is written (on the button of the bar), its images (its planche, small on its photo).
      changed: () => paintCast(),
    });
    // (Another take shown meanwhile: its own sheet, or none; the window closed: none.)
    if (version !== viewVersion || !dialog.open) {
      if (!dialog.open) cast.close();
      return void paintCast();
    }
    castOn = member ? member.kind : null;
    infosShown = !sheet;
    paintCast();
  }
  /**
   * A take shown: the image of a character or of a place has its tab, its sheet in the panel. (0.6.916, the maquette)
   * Shown at once when the take before was of the same role and its sheet was shown; otherwise the panel is on Infos.
   * The same take drawn again (its details read, its marks changed) keeps what was chosen for it.
   */
  function syncCast(record, index) {
    if (!cast || castKey === takeKey(record, index)) return;
    castKey = takeKey(record, index);
    const mark = cast.mark(record, index);
    if (mark) return void openCast(mark.kind, record, index, { sheet: castOn === mark.kind && !infosShown });
    if (castOn) cast.close();
  }
  /**
   * Refaire, made at once (claude_design/fenetre-media-plan.md, § 4 and § 5), the window open: its button
   * shows the round that fills, its take heads its conversation in the fil in the colours of Flux until it is made
   * and listed in its place. Made or not, the window is free again; a refusal is said in the bubble of the page.
   */
  // The take being made, seen as it comes, in the place of the one shown: what the generator has so far over the colours
  // of Flux, its step and how far it is. Its square of the fil goes to it, the square of the take shown comes back.
  const live = { layer: null, picture: null, step: null, metal: null };
  /** Le métal d'une prise en train de se faire, à sa part faite ; rien là où la page ne sait pas dessiner (les essais). */
  const metalOf = fraction => (globalThis.IntersectionObserver && globalThis.document?.createElement ? vif('metal', { p: fraction || 0 }) : null);
  function showLive(on) {
    if (on && making) {
      if (!live.layer) {
        live.layer = node('div', 'media-live');
        live.step = node('p', 'media-live-step');
        live.step.setAttribute('role', 'status');
        live.layer.append(live.step);
        live.picture = livePreview(node, live.layer);
      }
      if (!live.metal) {
        live.metal = metalOf(making.fraction);
        if (live.metal) live.step.before(live.metal);
      }
      const zone = $('media-zone');
      if (live.layer.parentNode !== zone) zone.append(live.layer);
      live.step.textContent = making.step || 'En attente…';
    }
    if (live.layer) live.layer.hidden = !(on && making);
  }
  async function make(kind, record, index) {
    const key = takeKey(record, index);
    making = { kind, key, conversationId: record.conversationId, project: projectOf(record), fraction: 0 };
    paintMaking();
    let made = null;
    try {
      made = await actions.make(kind, record, index, {
        onProgress: (label, fraction, preview) => {
          if (making?.key !== key) return;
          const begins = !making.step;
          making.step = (label || 'En cours') + (Number.isFinite(fraction) ? ` · ${Math.round(fraction * 100)} %` : '');
          // Carried to it as it begins, if its image is still the one looked at.
          if (begins && shown && takeKey(shown.record, shown.index) === key) showLive(true);
          if (live.step) live.step.textContent = making.step;
          if (preview) live.picture?.show(preview);
          if (!Number.isFinite(fraction)) return;
          making.fraction = fraction;
          if (live.metal) avancer(live.metal, fraction);
          paintActions();
          givenRing?.set(Math.max(0.04, fraction));
        },
      });
    } catch (error) {
      if (error?.name !== 'AbortError' && error?.message) notice(error.message);
    } finally {
      const done = making;
      making = null;
      showLive(false);
      live.picture?.clear();
      // La suivante repart de zéro.
      live.metal?.remove();
      live.metal = null;
      // Its project and its conversation read again: the take made comes in the place of its bar.
      projects.delete(done.project);
      loose.delete(done.conversationId);
      paintActions();
      if (dialog.open && thread) {
        // The take made is shown in place of the one it comes from, if that one is still looked at.
        if (made && shown && takeKey(shown.record, shown.index) === key) show(entryOf(made, 0));
        else if (made && shown) relist(shown.record);
        else drawFil();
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
  /** The window as the making of a take begins: its button, its square at the head of its conversation, « A donné ». */
  function paintMaking() {
    paintActions();
    paintGiven();
    if (!dialog.open || !thread) return;
    drawFil();
  }
  // ------------------------------------------------------------------ opening
  /**
   * Opens the window on output `index` of `record`. `blob`: its original, read already; `context`: what whoever opens
   * it shows ({ list(), at() }), whose takes of the same conversation make the fil until the server lists them, and
   * (0.6.921) the thread it goes along when it gives one (`thread()`: the Archives, threadFor).
   */
  function view(record, index = 0, blob, context = null) {
    around = context;
    return show(entryOf(record, index), blob);
  }
  return {
    view,
    /** The take shown, or null: { record, index, media }. */
    shown: () => (dialog.open && shown?.media !== 'maquette' ? shown : null),
    maquettesChangees,
    /** La maquette qu'elle montre, comme un message dit ce qui est à l'écran (`screen`) : son numéro ; le serveur en lit le reste. */
    maquetteALEcran: () => (dialog.open && shown?.media === 'maquette' ? { screen: { maquette: shown.record.maquette.numero } } : null),
    /** Un mot de la page, redit dans la vue quand elle la couvre. */
    dire: texte => {
      if (dialog.open) avis.dire(texte);
    },
    /** Une autre conversation est à l'écran : sa maquette ne reste pas par-dessus. */
    quitterLaMaquette: conversation => {
      if (dialog.open && shown?.media === 'maquette' && shown.record.conversationId !== conversation) dialog.close();
      void versions?.retrouver?.(conversation);
    },
    /** (0.6.897) The take shown made a character or a place (« En faire un personnage » on its tile): its sheet opens. */
    cast: kind => {
      if (!cast || !dialog.open || !shown || castOn) return;
      togglePanel(true);
      void openCast(kind, shown.record, shown.index);
    },
    close: () => dialog.open && dialog.close(),
    reculer: () => dialog.open && reculer(),
  };
}
