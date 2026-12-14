/**
 * (0.6.841, his words of 05/12: « il faut vraiment qu'on garde le même format partout ») The tile of a take, one piece
 * for the Archives (library.mjs) and for the Prises of the Studio (montage.mjs): its picture, its number at its top
 * left (cut by « … », whole in its bubble) with the pictogram of its kind before it, the star at its top right,
 * « J'aime » and « Je n'aime pas » at the right of its foot. Drawn by the same rules (moodix.css, `.library-tile`), in
 * the sheet of the Archives as in the column of the Prises.
 *
 * Its marks are kept by one route (POST /api/gallery/mark) and said to every place that shows the take (watchMarks):
 * a star given in the Studio is on the tile of the Archives and in the window of the take without a reading.
 */

import { layoutCaption } from './layout-boxes.mjs';
import { takeSeconds } from './take-length.mjs';

/**
 * Under these sizes a tile draws its marks smaller (`is-narrow`); under the second ones, its number alone (`is-slim`).
 * A sound under SMALL px wide leaves its name and its length to its fiche and shows one bar of its wave in two
 * (`is-small`).
 */
export const NARROW = 96;
export const SHORT = 96;
export const SLIM = 50;
export const FLAT = 60;
export const SMALL = 140;
/**
 * (0.6.843) Under this width the tile of an image has no room at the left of its foot for « En faire un personnage »
 * and « En faire un lieu » beside its opinions (four marks of 28 px, 4 px between the two pairs, 2 px at each edge;
 * marks of 22 px on a tile drawn `is-narrow`): `is-tight`, they stay on the image opened and in its menu.
 */
export const TIGHT = 120;
export const TIGHT_NARROW = 96;
/**
 * (0.6.923, maquette « les boutons d'une prise ») Under this width what stands at the foot of a tile is laid in a
 * column (`is-column`): its buttons go up, its label (a sound, a bobine, a pile) is cut sooner. Its width, not its
 * format: a square tile made wider by the cursor of the Archives is laid in a row again.
 */
export const COLUMN = 200;
/**
 * `parent` holds `elements`, in their order: those already there stay in it (one taken out and put back loses
 * its focus and its pointer, its picture may be drawn again: the sheet would blink as it scrolls).
 */
export function put(parent, elements) {
  if (!parent.insertBefore || !('firstElementChild' in parent)) return parent.replaceChildren(...elements);
  const wanted = new Set(elements);
  for (const child of [...parent.children]) if (!wanted.has(child)) child.remove();
  let next = parent.firstElementChild;
  for (const element of elements) {
    if (element === next) next = next.nextElementSibling;
    else parent.insertBefore(element, next);
  }
}
/**
 * (0.6.906) Which of `count` tiles of one size, laid `columns` to a row every `pitch` pixels, a page that shows
 * `height` pixels from `top` holds: the rows on the screen and one screen more above and under them (what the next
 * turn of the wheel shows is there already, and the tile the Tab key goes to). { from, to }, `to` not held.
 */
export function rowsInPage({ count, columns, pitch, top, height }) {
  if (!(pitch > 0) || !(columns > 0)) return { from: 0, to: 0 };
  const rows = Math.ceil(count / columns),
    first = Math.max(0, Math.min(rows, Math.floor((top - height) / pitch))),
    last = Math.max(first, Math.min(rows, Math.ceil((top + 2 * height) / pitch)));
  return { from: first * columns, to: Math.min(count, last * columns) };
}
/**
 * (0.6.923, maquette « les boutons d'une prise », his words: « le but, c'est de faire comprendre sans mettre de
 * texte ») The full pictogram a tile writes before its number: a clip, an object in 3D, a character (its sheet too) or a
 * place (`cast`: what the image is in the Distribution of its project); none for an image, nor for a sound, whose label
 * at its foot says it.
 */
export function kindOf(media, cast = '') {
  if (cast) return cast === 'place' ? 'pl-lieu' : 'pl-perso';
  return media === 'video' ? 'pl-video' : media === 'object' ? 'pl-3d' : '';
}
function paintKind(kept, icon) {
  const drawing = kindOf(kept.media, kept.card.dataset.cast);
  if (kept.kind.dataset.drawing === drawing) return;
  kept.kind.dataset.drawing = drawing;
  kept.kind.hidden = !drawing;
  kept.kind.replaceChildren(...(drawing ? [icon(drawing)] : []));
}
/**
 * (0.6.897, Léo le 13/12) The image of a character or of a place among the takes says what it is (`what`:
 * « character », « place », « sheet » for the sheet of a character; '' for nobody's). (0.6.907, « il faut vraiment que
 * ça soit homogène ») One piece for the Prises of the Studio and for the Archives. (0.6.923) By its pictogram before
 * its number, as a clip or an object in 3D (no veil, nothing in its middle). Painted alone when the Distribution
 * changes: the tile is not drawn again.
 */
export function castKind(kept, what, { icon }) {
  if ((kept.card.dataset.cast ?? '') === what) return;
  if (what) kept.card.dataset.cast = what;
  else delete kept.card.dataset.cast;
  paintKind(kept, icon);
}

/** How a tile of `width` by `height` pixels draws what is written over it: 'slim', 'narrow' or ''. */
export function tileLook(width, height) {
  if (width < SLIM || height < FLAT) return 'slim';
  return width < NARROW || height < SHORT ? 'narrow' : '';
}
/** The tile `kept` drawn for its size, when it changed. */
export function sizeTile(kept, width, height) {
  const look = tileLook(width, height),
    tight = width < (look === 'narrow' ? TIGHT_NARROW : TIGHT),
    column = width < COLUMN;
  if (kept.tight !== tight) {
    kept.tight = tight;
    kept.card.classList.toggle('is-tight', tight);
  }
  if (kept.column !== column) {
    kept.column = column;
    kept.card.classList.toggle('is-column', column);
  }
  if (kept.look === look) return;
  kept.look = look;
  kept.card.classList.toggle('is-narrow', look === 'narrow');
  kept.card.classList.toggle('is-slim', look === 'slim');
}
/** The name of a sound, the only words on a tile: the first line of its prompt (never laid out). */
export const soundName = record =>
  String(layoutCaption(record?.prompt) ?? '').split('\n')[0].trim().slice(0, 60) || 'Son';
/** What the tile of the sound `record` writes: its name, its length ('' unknown). */
export const soundOf = record => ({ name: soundName(record), length: lengthText(takeSeconds(record)) });

/** The marks of `output` changed as `change` says ({ favorite } or { opinion }, null for none). */
export function marked(output, change) {
  if (!output || !change) return;
  if (change.favorite === true) output.favorite = true;
  else if (change.favorite === false) delete output.favorite;
  if (change.opinion) output.opinion = change.opinion;
  else if (change.opinion === null) delete output.opinion;
}

const watchers = new Set();
/**
 * `heard({ conversationId, id, index, output, change })` at each mark given or taken back, wherever it was pressed;
 * `output` is the one already changed (another copy of the same take is changed by who holds it). Returns what stops
 * the listening.
 */
export function watchMarks(heard) {
  watchers.add(heard);
  return () => watchers.delete(heard);
}
function tellMarks(told) {
  for (const heard of [...watchers]) heard(told);
}
/**
 * A mark already set on the take `record` by who keeps it itself (several takes marked at once in the Archives): said
 * to the others.
 */
export function saidMark(record, index, change) {
  const output = record?.outputs?.[index];
  if (output) tellMarks({ conversationId: record.conversationId, id: record.id, index, output, change });
}
/** Whether `record` is the take a mark was said of. */
export const sameTake = (record, told) =>
  Boolean(record) && record.id === told.id && (record.conversationId ?? '') === (told.conversationId ?? '');

/**
 * A mark pressed on the take `record` (its output `index`): shown at once everywhere (watchMarks), kept with the take,
 * put back as it was everywhere when the server refuses it, the refusal said (`notice`). True once kept.
 */
export async function keepMark(api, record, index, change, notice = () => {}) {
  const output = record?.outputs?.[index];
  if (!output) return false;
  const before = { favorite: output.favorite === true, opinion: output.opinion ?? null },
    told = { conversationId: record.conversationId, id: record.id, index, output };
  marked(output, change);
  tellMarks({ ...told, change });
  try {
    await api('gallery/mark', { conversationId: record.conversationId, id: record.id, index, ...change });
    return true;
  } catch (error) {
    marked(output, before);
    tellMarks({ ...told, change: before });
    notice(error.message);
    return false;
  }
}

/** A length as everywhere (« 06.04 S » under a minute, « 1:45 » beyond). */
export function lengthText(seconds) {
  if (!(seconds > 0)) return '';
  const shown = Math.round(seconds * 100) / 100;
  if (shown < 60) return shown.toFixed(2).padStart(5, '0') + ' S';
  // Rounded before it is cut in minutes (0.6.280): 119.6 s is « 2:00 », not « 1:60 ».
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** The wave of a sound in as many bars (lib/wave-levels.mjs gives as many levels). */
export const BARS = 40;
/** The levels of a sound (from 0 to 1) in the bars of its tile, as many as it has; none known: a flat wave. */
export function paintWave(kept, levels) {
  kept.bars?.forEach((bar, at) => {
    const level = levels?.length ? Number(levels[Math.floor((at * levels.length) / kept.bars.length)]) || 0 : 0;
    bar.style?.setProperty?.('--level', String(Math.round(Math.max(0, Math.min(1, level)) * 100) / 100));
  });
}

const waves = new Map();
/**
 * The levels of the wave of a sound, read by the server from its file (`url`: its `waveUrl`), once for every tile
 * drawn of it; null when they cannot be read (asked again the next time).
 */
export function waveLevels(url) {
  if (!url || typeof globalThis.fetch !== 'function') return Promise.resolve(null);
  if (!waves.has(url)) {
    const read = fetch(url)
      .then(answer => (answer.ok ? answer.json() : null))
      .then(said => (Array.isArray(said?.levels) ? said.levels : null))
      .catch(() => null);
    waves.set(url, read);
    void read.then(levels => levels || waves.delete(url));
  }
  return waves.get(url);
}

/**
 * The pieces of a tile, empty: `card` (an article), `pick` (the button of its picture), `shade` (the soft shadows that
 * let what is written over the picture be read on a white one), `number` (a button where takes are chosen by it,
 * `chooses`, else a label) with the pictogram of its kind (`kind`, kindOf) and its words (`numberText`), `star` and
 * `foot`. A sound (`sound`: { name, length }) has no picture: its name and its wave between its number and its foot
 * (`middle`, `bars`), its pictogram and its length at the left of its foot. Who makes it fills its picture, sets what
 * its presses do, and adds them to `card` (tileParts). `named`: the classes of the place that shows it, after its own.
 */
export function takeTile({ node, icon, media, sound = null, chooses = false, still = false, named = '' }) {
  const card = node('article', ['library-tile', sound ? 'is-sound' : '', named].filter(Boolean).join(' ')),
    kept = { card, media };
  card.dataset.media = media;
  // (`still`: a take that is not there yet, nothing to press.)
  kept.pick = node(still ? 'span' : 'button', 'library-pick');
  if (!still) kept.pick.type = 'button';
  kept.shade = shadeOf(node);
  kept.number = node(chooses ? 'button' : 'span', 'library-number');
  kept.numberText = node('span', 'library-number-text');
  if (chooses) {
    kept.number.type = 'button';
    const tick = node('span', 'library-box');
    tick.setAttribute('aria-hidden', 'true');
    tick.append(icon('check'));
    kept.number.append(tick);
    kept.number.setAttribute('aria-pressed', 'false');
  }
  kept.kind = node('span', 'library-kind');
  kept.kind.setAttribute('aria-hidden', 'true');
  paintKind(kept, icon);
  kept.number.append(kept.kind, kept.numberText);
  kept.star = node('button', 'library-star');
  kept.star.type = 'button';
  kept.star.append(icon('star'));
  kept.foot = node('div', 'library-foot');
  if (sound) {
    const name = node('span', 'library-sound-name', sound.name ?? ''),
      wave = node('span', 'library-wave'),
      label = node('span', 'library-type');
    kept.middle = node('span', 'library-sound');
    kept.bars = Array.from({ length: BARS }, () => node('i'));
    wave.append(...kept.bars);
    kept.middle.append(name, wave);
    kept.middle.setAttribute('aria-hidden', 'true');
    // Its name cut by « … » on its tile, whole here (the pointer goes through it to the picture: the bubble of the
    // picture, or the fiche of the take, says it too).
    name.dataset.tip = sound.name ?? '';
    label.setAttribute('aria-hidden', 'true');
    label.append(icon('pl-son'), node('span', 'library-type-words', sound.length ?? ''));
    kept.foot.append(label);
  }
  return kept;
}
/**
 * (0.6.923) The shadows of a tile, over its picture and under what is written on it (moodix.css, `.library-shade`): one
 * in its top left corner, always there, for its number; one at its foot, for its label and its buttons. A bobine of the
 * Archives has them too.
 */
export function shadeOf(node) {
  const shade = node('span', 'library-shade');
  shade.setAttribute('aria-hidden', 'true');
  return shade;
}
/** The pieces of `kept` in the order its tile holds them: between its star and its foot, the wave of a sound. */
export const tileParts = kept =>
  [kept.pick, kept.shade, kept.number, kept.star, kept.middle, kept.foot].filter(Boolean);

/**
 * « J'aime » and « Je n'aime pas » of a tile, at the right of its foot: made the first time they can be seen (the
 * pointer or the keyboard on the tile, an opinion given), not with the tile: seven elements less on each of the takes
 * that scroll by. Until then the foot keeps their room (moodix.css): nothing moves when they come. `press(name)` at a
 * press on one; `given`, the opinion the take has.
 */
export function opinionsOf(kept, { node, icon, given = null, press }) {
  if (kept.like || !kept.foot) return;
  const opinions = node('div', 'library-opinions');
  opinions.setAttribute('role', 'group');
  opinions.setAttribute('aria-label', 'Votre avis');
  for (const [name, words] of [
    ['like', 'J’aime'],
    ['dislike', 'Je n’aime pas'],
  ]) {
    const button = (kept[name] = node('button', 'library-' + name));
    button.type = 'button';
    button.append(icon(name));
    button.setAttribute('aria-label', words);
    button.dataset.tip = words;
    button.setAttribute('aria-pressed', String(given === name));
    button.onclick = event => press(name, event);
    opinions.append(button);
  }
  kept.foot.append(opinions);
  kept.foot.classList.add('has-opinions');
}

/** (0.6.843) What an image becomes in the Distribution of its project: its kind there, its words, its drawing. */
export const CAST_MARKS = [
  ['character', 'En faire un personnage', 'person'],
  ['place', 'En faire un lieu', 'place'],
];
/**
 * (0.6.843, his words of 05/12: « Pas assez mis en valeur ») « En faire un personnage » and « En faire un lieu » of the
 * tile of an image, at the left of its foot, drawn as its opinions (under the pointer or the keyboard, nothing at
 * rest) and made with them. Out of sight on a tile too narrow to hold them beside its opinions (`is-tight`,
 * sizeTile) and on a pile (« ▣ 3 » is there): they are then on the image opened, and in its menu in the Studio.
 * `press(kind, event)` at a press on one. Made before its opinions (opinionsOf): the foot holds them in that order.
 */
export function castOf(kept, { node, icon, press }) {
  if (kept.castMarks || !kept.foot || kept.media !== 'image') return;
  const cast = node('div', 'library-cast');
  cast.setAttribute('role', 'group');
  cast.setAttribute('aria-label', 'Distribution');
  kept.castMarks = CAST_MARKS.map(([kind, words, drawing]) => {
    const button = node('button', 'library-cast-mark');
    button.type = 'button';
    button.dataset.kind = kind;
    button.append(icon(drawing));
    button.setAttribute('aria-label', words);
    button.dataset.tip = words;
    button.onclick = event => press(kind, event);
    cast.append(button);
    return button;
  });
  kept.foot.append(cast);
}

/**
 * The marks of a tile as `output` says them: its star (it stays in sight on a favorite), its opinion once its buttons
 * are made (opinionsOf, by who calls: an opinion given is seen); `pale`, a take « Je n'aime pas » drawn paler.
 */
export function paintMarks(kept, output, { pale = true } = {}) {
  if (!kept.star) return;
  const favorite = output?.favorite === true,
    said = favorite ? 'Retirer des favoris' : 'Mettre en favori';
  if (kept.starSaid !== said) {
    kept.starSaid = said;
    kept.star.setAttribute('aria-label', said);
    kept.star.dataset.tip = said;
  }
  kept.star.setAttribute('aria-pressed', String(favorite));
  kept.like?.setAttribute('aria-pressed', String(output?.opinion === 'like'));
  kept.dislike?.setAttribute('aria-pressed', String(output?.opinion === 'dislike'));
  kept.card.classList.toggle('is-favorite', favorite);
  kept.card.classList.toggle('is-disliked', output?.opinion === 'dislike' && pale);
}
