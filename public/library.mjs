/**
 * The Archives (named the Pellicule until 0.6.148; pellicule-maquette.md, captures 30 to 34): every creation of
 * every project, images, clips, sounds, objects and bobines, the newest at the top left. (0.6.625) At their left,
 * always there, the panel of filters: the search, then TYPE, AVIS, FORMAT and PROJETS (the fil « projet /
 * conversation » and the kinds of their head before). A click on a take shows it whole with its details and its
 * actions (0.6.566: none on the take itself any more).
 * (0.6.147) Any take goes, after the Studio's question (take-delete.mjs), by the Studio's own deletion: (0.6.623)
 * chosen first (its number, Ctrl + clic, Maj + clic, the box above the sheet), then « Supprimer » in the bar of the
 * choice.
 * (0.6.154, capture 92) The bobines « Enregistrer » put there take their place in the days too, at the
 * date they were put there, each a card of its own (a strip of film); « Bobines » among the kinds. A
 * click opens one again in the Bobine. They are not takes: « 32 PRISES » does not count them.
 * (0.6.598) The sheet is laid out here: its whole height is known, and only the rows within two screens of the one
 * shown are in the page. The tiles that leave it are kept for a while, then made again. No clip is ever played in a
 * tile: a take without its thumbnail shows a gradient of its colors (or of its kind) under the grain of the room,
 * while the thumbnails of the takes on screen are made from their file, two at a time.
 * (0.6.621, claude_design/archives-plan.md) One sheet by date, the newest at the top left, without a title of a day nor
 * of a project: rows justified from one edge to the other (justify), 160 px high give or take 15 %, 6 px between two
 * takes and 12 px between two rows, the last one at 160 px in the middle. While it scrolls, the month and the year of
 * its first row in sight follow the handle of its bar. Above it, one line: the projects shown, the number of takes.
 * (0.6.622) One tile for every kind of take (build): its number at its top left, its star and « Je n'aime pas » at its
 * top right, its kind at its bottom left, nothing else written on it; a sound is a square with its wave and its name, a
 * bobine a strip of film. Half a second under the pointer, the fiche of the take: where and when it was made.
 * (0.6.624) The tries of one request in one tile (pilesOf): its favorite, else its newest, two edges of cards above it
 * and « ▣ 3 » at its bottom right, which unfolds them in place, after it, a fine line under them.
 * (0.6.830, his remarks on 0.6.780) On a tile: the star alone at its top right, « J'aime » and « Je n'aime pas » at
 * its bottom right as in the window of a take, (0.6.923) the pictogram of a clip, of an object, of a character or of a
 * place before its number (no length written), « ▣ 3 » at its bottom left; its number cut by « … » rather than under
 * the star. AVIS: three lines without
 * « Tout », all lit at first, remembered. A small cursor above the sheet and Ctrl + wheel: the height of its rows.
 * (0.6.870) A project chosen in the panel unfolds its conversations under it, the newest first, a few of them: one or
 * several chosen narrow it to them; (0.6.871) three dots under them open them all, with a search, beside the panel.
 */
import { deleteQuestion } from './take-delete.mjs';
import { healThumbnail, missingThumbnail, pictureLook, sendColors, tintOf } from './thumbnails.mjs';
import { takeSeconds } from './take-length.mjs';
import { layoutCaption } from './layout-boxes.mjs';
import { reelNameFound, takeFound } from './montage-model.mjs';
import { OBJECT_KIND } from './objects.mjs';
import { dateWord, hasPrompt, shortModel } from './media-details.mjs';
import { cloudTake } from './studio-cloud.mjs';
import { FORMATS, nearestFormat } from './formats.mjs';
import { closePopup, openPopup } from './glass-menu.mjs';
import {
  castKind,
  castOf as tileCast,
  keepMark,
  lengthText,
  marked,
  opinionsOf as tileOpinions,
  paintMarks as paintTile,
  paintWave as paintBars,
  put,
  saidMark,
  sameTake,
  shadeOf,
  sizeTile,
  SMALL,
  soundOf,
  takeTile,
  tileParts,
  watchMarks,
} from './take-tile.mjs';

/**
 * (0.6.625, maquette « Deux projets choisis ») The panel of filters: TYPE, AVIS, FORMAT and PROJETS, each « Tout »
 * (null) or what is chosen in it (a Set). (0.6.830) AVIS has no « Tout »: its three lines, lit or not (opinionShown).
 */
export const KINDS = [
  { id: 'image', icon: 'image', label: 'Images' },
  { id: 'video', icon: 'video', label: 'Vidéos' },
  { id: 'audio', icon: 'wave', label: 'Sons' },
  { id: 'object', icon: 'cube', label: '3D' },
  { id: 'bobine', icon: 'reel', label: 'Bobines' },
];
/**
 * (0.6.920, son retour du 14/12) DISTRIBUTION: the images that are a character (its photos, its planche) or a place in
 * the Distribution of their project (castOf), as AVIS: none chosen at first, one chosen shows its takes alone.
 */
export const ROLES = [
  { id: 'character', icon: 'person', label: 'Personnages' },
  { id: 'place', icon: 'place', label: 'Lieux' },
];
export const OPINIONS = [
  { id: 'favorite', icon: 'star', label: 'Favoris' },
  { id: 'like', icon: 'like', label: 'J’aime' },
  { id: 'dislike', icon: 'dislike', label: 'Je n’aime pas' },
];
/**
 * (0.6.896, Léo le 13/12 : « par défaut tout désélectionné ») The rule of AVIS, here alone: a filter as the others.
 * `chosen`: the lines chosen (a Set), or null when none is; `marks`: those of a take (facetsOf: 'favorite', 'like' or
 * 'dislike', none for a take without any). None chosen: every take. As soon as one is: only the takes that have a
 * mark chosen (a favorite that is « J'aime » too is shown by either). It was the three lit at first, and a line put out
 * hid the takes without a mark too: one expected to hide a kind and saw almost nothing left.
 */
export function opinionShown(chosen, marks) {
  if (!chosen?.size) return true;
  return (marks ?? []).some(mark => chosen.has(mark));
}
const SECTIONS = [
  { id: 'kinds', title: 'Type' },
  { id: 'roles', title: 'Distribution' },
  { id: 'opinions', title: 'Avis' },
  { id: 'formats', title: 'Format' },
  { id: 'projects', title: 'Projets' },
];
const SECTION_IDS = SECTIONS.map(section => section.id);
// (0.6.894, Léo le 13/12) The sections of the panel: the projects and their conversations are chosen in the bar of the
// top, where the Chat and the Studio name theirs (« Tous les projets / Toutes les conversations »).
const PANEL = SECTIONS.filter(section => section.id !== 'projects');
// (0.6.198) What a take is, as its filter says it (« Vidéos »): « Vidéo », no longer « Clip ».
const NAMES = { image: 'Image', video: 'Vidéo', audio: 'Son', object: OBJECT_KIND };
/**
 * (0.6.621) The height of a row of the sheet, the room between two takes of a row and between two rows; how far a row
 * that goes from one edge to the other may be from ROW (± 15 %). A take is as wide as its format makes it.
 */
export const ROW = 160,
  GAP = 6,
  LINE_GAP = 12,
  SLACK = 0.15;
/**
 * (0.6.830, « j'aimerais bien qu'on puisse zoomer dans les archives ») The height of a row as the cursor above the
 * sheet sets it, from many small takes to a few large ones, by steps of ROW_STEP; a notch of the wheel with Ctrl, two
 * steps. Kept by the browser (ZOOM_KEY). At ROW_MIN a take in 9:16 is still 57 px wide in a row 15 % lower.
 */
export const ROW_MIN = 120,
  ROW_MAX = 320,
  ROW_STEP = 8;
const ZOOM_KEY = 'moodix.archives.zoom',
  WHEEL_STEP = 50,
  // The notches of one turn of the wheel: less than this many ms apart, the pointer still.
  WHEEL_HOLD = 1500;
/** (0.6.830) The height of a row from what was kept or asked: a step between ROW_MIN and ROW_MAX, ROW without one. */
export function rowOf(value) {
  const asked = Number(value);
  if (!Number.isFinite(asked) || !(asked > 0)) return ROW;
  return Math.max(ROW_MIN, Math.min(ROW_MAX, Math.round(asked / ROW_STEP) * ROW_STEP));
}
/**
 * (0.6.830) What is written over a take needs room: no take is laid narrower than NARROWEST px at the height of its
 * row (a strip of 1:4 is cut by its tile), none lower than LOWEST px alone in its row (a panorama of 12:1). The
 * formats of Moodix, from 9:16 to 21:9, never are. Under NARROW px wide or SHORT px high, its marks are smaller
 * (`is-narrow`); under SLIM or FLAT, what is left of a row the sheet nearly never makes, only its number (`is-slim`).
 * A sound under SMALL px wide leaves its name and its length to its fiche and shows one bar of its wave in two
 * (`is-small`). These are classes given with the place of a tile: nothing asks its size of the page as it scrolls.
 */
export const NARROWEST = 64,
  LOWEST = 96;
// (0.6.841) These sizes are those of the tile of a take, the same in the Studio (take-tile.mjs).
/** (0.6.622) A sound: a square tile (its wave and its bars: take-tile.mjs). */
const SOUND = 1;
/**
 * (0.6.622) A bobine: a strip of film with three of its pictures, square, as high as the row but 10 px above and under
 * them (its holes), 3 px apart, 6 px from its ends. (0.6.830) At the height of the rows as they are now.
 */
const REEL_PICTURES = 3,
  reelRatio = row => (REEL_PICTURES * (row - 20) + (REEL_PICTURES - 1) * 3 + 12) / row;
/** (0.6.622) The fiche of a take: half a second under the pointer, 320 px wide. */
const FICHE_MS = 500,
  FICHE = 320;
/**
 * (0.6.624, maquette « Une pile ouverte ») Under a row that holds tries of a pile unfolded: room for their fine line
 * and « Replier les 3 essais » (20 px high, 2 px under the row). A line shorter than FOLD_ROOM has its button at its
 * left.
 */
const PILE_FOOT = 22,
  FOLD_ROOM = 170;
/** (0.6.621) How long the month of the sheet stays beside the handle of its bar once it stops scrolling. */
export const WHEN_MS = 800;
/** (0.6.598) How many screens of the sheet are in the page above and under the one shown. */
const AROUND = 2;
/** (0.6.598) The tiles kept out of the page, the last seen, for them not to be made again when they come back. */
const KEPT = 400;
/** (0.6.598) The thumbnails the sheet makes at a time, from the files of the takes on screen. */
const MAKING = 2;
/** (0.6.598) The size of the sheet until it can be measured (a page that does not lay out). */
const WIDTH = 1180,
  HEIGHT = 720;
/** (0.6.598) The formats of the tiles of a sheet that waits for the creations. */
const WAITING = [1, 16 / 9, 9 / 16, 16 / 9, 4 / 3, 1, 16 / 9, 3 / 4, 16 / 9, 1, 9 / 16, 16 / 9];

/** The kind of a creation: its media type, or what its first file says. */
export function mediaOf(record) {
  if (record.mediaType === 'video' || record.mediaType === 'audio') return record.mediaType;
  // (0.6.527) An object in 3D: shown by its picture, « 3D » at its bottom right (objects.mjs).
  if (record.mediaType === 'object') return 'object';
  const output = outputOf(record);
  const mime = String(output.mime ?? output.source?.mime ?? '');
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'image';
}

/**
 * (0.6.625) What the panel of filters reads of a take: its kind, (0.6.830) its marks (its star, « J'aime » or « Je
 * n'aime pas »: none, one or two), its format (that of an image or a clip; a sound and an object have none) and its
 * project.
 */
export function facetsOf(record) {
  const media = mediaOf(record),
    output = outputOf(record),
    width = output.width ?? record.parameters?.width,
    height = output.height ?? record.parameters?.height,
    opinions = [];
  if (output.favorite === true) opinions.push('favorite');
  if (output.opinion === 'like' || output.opinion === 'dislike') opinions.push(output.opinion);
  return {
    kinds: media,
    opinions,
    formats: (media === 'image' || media === 'video') && width > 0 && height > 0 ? nearestFormat(width, height).id : '',
    projects: record.projectId || 'inbox',
  };
}
/** (0.6.625) A bobine kept in the Archives, as the panel reads it: no opinion, its format, its project. */
const reelFacets = bobine => ({
  kinds: 'bobine',
  roles: '',
  opinions: [],
  formats: bobine.format ?? '',
  projects: bobine.project || 'inbox',
});
/** (0.6.625) Whether `value` passes the section `id` as `chosen` says (null: « Tout »; AVIS: opinionShown). */
const passes = (id, chosen, value) =>
  id === 'opinions' ? opinionShown(chosen, value) : chosen ? chosen.has(value) : true;

// (0.6.841) A length as everywhere: written by the tile of a take (take-tile.mjs), said here as before.
export { lengthText };
/**
 * (0.6.596) The file a tile shows: a run of several takes (a batch) is shown take by take, each with its place in
 * the run (`outputIndex`, refresh). Only the first was shown, « 1 prise » for two, the second never opened.
 */
const outputOf = record => record.outputs?.[record.outputIndex ?? 0] ?? {};
/** The runs of the server, a batch as one entry per take. */
const byTake = runs =>
  runs.flatMap(record =>
    (record.outputs ?? []).flatMap((output, outputIndex) =>
      output.gone || output.removed ? [] : [record.outputs.length === 1 ? record : { ...record, outputIndex }]),
  );
/** (0.6.624) A take, wherever it is: its conversation, its run, its place in the run. */
const takeId = record => `${record.conversationId}/${record.id}/${record.outputIndex ?? 0}`;
/**
 * (0.6.624, claude_design/archives-plan.md § 4) The tries of one request, which the sheet piles in one tile: the takes
 * of one run (made together), those of one request of the Studio (`parameters.versions`: its « − 1 + », made one after
 * the other) and a take with the one it was made again from (« Refaire », `parameters.remade_from`), from one to the
 * next. Never two requests that only have the same prompt. `records`: by take (byTake), every one of them, whatever
 * the filters (a try hidden by one still holds the others together). Returns, for each take of a pile of two or more
 * (takeId), its pile: the smallest takeId of its takes, the same whatever their order.
 */
export function pilesOf(records) {
  const parent = new Map(),
    firsts = new Map();
  const root = id => {
    let at = id;
    while (parent.get(at) !== at) at = parent.get(at);
    // Each one on the way straight to it: the next search is short.
    for (let next = id; next !== at; ) {
      const up = parent.get(next);
      parent.set(next, at);
      next = up;
    }
    return at;
  };
  const join = (one, two) => {
    const a = root(one),
      b = root(two);
    if (a !== b) parent.set(a < b ? b : a, a < b ? a : b);
  };
  // The first take of a run, of a request: the others join it.
  const together = (group, id) => {
    if (firsts.has(group)) join(id, firsts.get(group));
    else firsts.set(group, id);
  };
  for (const record of records) parent.set(takeId(record), takeId(record));
  for (const record of records) {
    const id = takeId(record),
      { versions, remade_from: again } = record.parameters ?? {};
    together('run ' + record.conversationId + '/' + record.id, id);
    if (typeof versions === 'string' && versions) together('versions ' + record.conversationId + '/' + versions, id);
    if (typeof again?.output_id === 'string') {
      const conversation =
          typeof again.output_conversation === 'string' ? again.output_conversation : record.conversationId,
        index = Number.isInteger(again.output_index) ? again.output_index : 0,
        from = `${conversation}/${again.output_id}/${index}`;
      if (parent.has(from)) join(id, from);
    }
  }
  const sizes = new Map(),
    piles = new Map();
  for (const id of parent.keys()) sizes.set(root(id), (sizes.get(root(id)) ?? 0) + 1);
  for (const id of parent.keys()) if (sizes.get(root(id)) > 1) piles.set(id, root(id));
  return piles;
}
/** The length of a creation, from its settings: a clip continued is as long as its file (take-length.mjs). */
const secondsOf = takeSeconds;
/** The shape of a creation, width over height: its file, its settings, or that of its kind. */
const ratioOf = (record, media) => {
  const output = outputOf(record),
    width = output.width ?? record.parameters?.width,
    height = output.height ?? record.parameters?.height;
  if (width > 0 && height > 0) return width / height;
  return media === 'video' ? 16 / 9 : 1;
};
// (0.6.598) One way of writing a date, made once: `toLocaleDateString` made one at each call, 32 µs each, nine
// tenths of the time the sheet took at 10 000 takes.
const DAY_MONTH = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' }),
  DAY_MONTH_YEAR = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const dateOf = value => {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date : null;
};
function shortDate(value, now = new Date()) {
  const date = dateOf(value);
  if (!date) return '';
  return (date.getFullYear() === now.getFullYear() ? DAY_MONTH : DAY_MONTH_YEAR).format(date);
}
// (0.6.621) « NOV. 2026 »: the month of the first row in sight, beside the handle of the bar while the sheet scrolls.
const MONTH_YEAR = new Intl.DateTimeFormat('fr-FR', { month: 'short', year: 'numeric' });
export function monthOf(value) {
  const date = dateOf(value);
  return date ? MONTH_YEAR.format(date).toUpperCase() : '';
}

/**
 * (0.6.621, « des rangées justifiées, comme Flickr ou Google Photos ») `items` ({ ratio }, width over height) laid
 * out in rows `width` px wide, in their order: each keeps its format, the takes of a row at one height, `gap` px
 * between two, `lineGap` px between two rows. The breaks are chosen over the whole sheet, as the lines of a paragraph
 * are: every row but the last goes from one edge to the other at the height closest to `row` it can (the square of
 * the difference, ten times dearer beyond ± SLACK); the last row keeps `row` and stands in the middle. Each edge of a
 * take is rounded on its own, so that the gap stays `gap` px exactly and a full row ends on the right edge. Known
 * from the formats alone, without the pictures: 10 000 takes in a few milliseconds. (0.6.624) A row that holds an item
 * with a `foot` has that much more room under it (the line of a pile unfolded). Returns { lines: [{ index, top, height,
 * foot, cells: [{ item, x, w }] }], height }.
 */
export function justify(items, width, options = {}) {
  const { row = ROW, gap = GAP, lineGap = LINE_GAP, narrow = 0.05, wide = Infinity } = options,
    count = items.length,
    lines = [];
  if (!count || !(width > 0)) return { lines, height: 0 };
  const sums = new Float64Array(count + 1);
  // (0.6.830) `narrow`, `wide`: the formats a take is laid between (a thinner or a wider one is cut by its tile).
  for (let at = 0; at < count; at++)
    sums[at + 1] = sums[at] + Math.min(Math.max(narrow, wide), Math.max(narrow, Number(items[at].ratio) || 1));
  const best = new Float64Array(count + 1).fill(Infinity),
    from = new Int32Array(count + 1).fill(0),
    lowest = row * 0.4,
    cost = height => {
      const off = Math.abs(height - row) / row;
      return off * off + (off > SLACK ? 10 * (off - SLACK) * (off - SLACK) : 0);
    };
  best[0] = 0;
  for (let end = 1; end <= count; end++)
    for (let start = end - 1; start >= 0; start--) {
      const many = end - start,
        height = (width - (many - 1) * gap) / (sums[end] - sums[start]);
      // More takes only make the row lower: none of them is worth it past this one (a take alone always is).
      if (many > 1 && height < lowest) break;
      const total = best[start] + cost(height);
      if (total < best[end]) {
        best[end] = total;
        from[end] = start;
      }
    }
  // The last row: the takes that fit at `row` px, after the best rows for those before them.
  let last = count - 1,
    least = Infinity;
  for (let start = count - 1; start >= 0; start--) {
    const natural = (sums[count] - sums[start]) * row + (count - start - 1) * gap;
    if (start < count - 1 && natural > width + 0.01) break;
    if (best[start] <= least) {
      least = best[start];
      last = start;
    }
  }
  const starts = [];
  for (let at = last; at > 0; at = from[at]) starts.push(from[at]);
  starts.reverse().push(last);
  let top = 0;
  starts.forEach((start, at) => {
    const end = at + 1 < starts.length ? starts[at + 1] : count,
      many = end - start,
      ratio = sums[end] - sums[start],
      full = end < count,
      exact = Math.min(full ? Infinity : row, (width - (many - 1) * gap) / ratio),
      height = Math.max(1, Math.round(exact)),
      cells = [];
    let x = full ? 0 : (width - ratio * exact - (many - 1) * gap) / 2,
      foot = 0;
    for (let n = start; n < end; n++) {
      const wide = (sums[n + 1] - sums[n]) * exact,
        left = Math.round(x);
      cells.push({ item: items[n], x: left, w: Math.max(1, Math.round(x + wide) - left) });
      x += wide + gap;
      foot = Math.max(foot, Number(items[n].foot) || 0);
    }
    lines.push({ index: lines.length, top, height, foot, cells });
    top += height + foot + lineGap;
  });
  const end = lines.at(-1);
  return { lines, height: end.top + end.height + end.foot };
}

/**
 * (0.6.621) The sheet at `width`: its rows (justify), the place of each take among them all (`position`, for a screen
 * reader), and where each one is (`byKey`: its row and its cell).
 */
export function layoutSheet(items, width, row = ROW) {
  // (0.6.830) No take narrower than NARROWEST px at the height of its row, none lower than LOWEST px alone in its row.
  const { lines, height } = justify(items, width, { row, narrow: NARROWEST / row, wide: width / LOWEST }),
    byKey = new Map();
  let position = 0;
  for (const line of lines)
    for (const cell of line.cells) {
      cell.item.position = ++position;
      byKey.set(cell.item.key, { line, cell });
    }
  return { lines, height, width, row, byKey, size: position };
}

export function setupLibrary({
  $,
  state,
  node,
  icon,
  api,
  viewOutput,
  // (0.6.622) No longer here: the conversation of a take opens from the window of the take (media-window.mjs).
  openConversation: _openConversation,
  newConversation,
  onFilter = () => {},
  // (0.6.147) `remove(record)`: the take leaves its conversation (the Studio's deletion); whether it
  // went. `busy()`: why nothing can be deleted now ('' when it can), said by `notice`. (0.6.623) `removeAll(records)`:
  // several at once, those that went.
  remove = null,
  removeAll = null,
  busy = () => '',
  notice = () => {},
  // (0.6.154) `openBobine({ project, id })`: a bobine of the Archives opened again in the Bobine.
  openBobine = null,
  // (0.6.623) `toBobine(records)`: takes chosen, at the end of the bobine of their project (« Mettre dans une
  // bobine »).
  toBobine = null,
  // (0.6.843) « En faire un personnage », « En faire un lieu » on the tile of an image: `cast(record, kind)`.
  cast = null,
  // (0.6.907) What an image is in the Distribution of its project: `castOf(record)` gives « character », « place »,
  // « sheet » or ''. Its tile wears it as in the Prises of the Studio; `castChanged()` paints the tiles again.
  castOf = null,
  // (0.6.598) `thumbnail(api, record, index)`: the thumbnail of a take that has none, made from its file (its address,
  // or null).
  thumbnail = missingThumbnail,
  // (0.6.830) Where the browser keeps what is chosen once for all: the lines of AVIS lit, the height of the rows.
  storage = globalThis.localStorage,
}) {
  /** What the browser kept under `key` ('' without it, or when it refuses). */
  const recall = key => {
    try {
      return storage?.getItem?.(key) ?? '';
    } catch {
      return '';
    }
  };
  const remember = (key, value) => {
    try {
      if (value) storage?.setItem?.(key, value);
      else storage?.removeItem?.(key);
    } catch {
      // A browser that keeps nothing: the choice lasts as long as the page.
    }
  };
  // (0.6.625) The filters of the panel: each section « Tout » (null) or what is chosen in it (a Set). (0.6.896) AVIS
  // as the others: nothing chosen at first, nothing kept from one opening to the next.
  const filter = Object.fromEntries(SECTION_IDS.map(id => [id, null]));
  // (0.6.870) The conversations chosen (null: none), each in a project chosen too; the projects they narrow.
  filter.conversations = null;
  /** (0.6.920) What an image is in the Distribution of its project, as DISTRIBUTION reads it (a planche: its character). */
  const roleOf = record => {
    const word = castOf?.(record) ?? '';
    return word === 'sheet' ? 'character' : word;
  };
  let narrowed = new Set();
  // (0.6.830) The height of the rows of the sheet, as the cursor left it.
  let row = rowOf(recall(ZOOM_KEY));
  const search = $('library-search');
  search.oninput = () => {
    unaskAll();
    paintGrid();
  };
  search.onkeydown = event => {
    if (event.key !== 'Escape' || !search.value) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    search.value = '';
    search.oninput();
  };
  let runs = [],
    // (0.6.154) The bobines put in the Archives, of every project: { id, name, format, project, archived }.
    bobines = [],
    version = 0,
    failed = '',
    // (0.6.598) The creations read once: until then, the sheet waits (« Aucune création » was said meanwhile).
    loaded = false,
    // (0.6.624) The pile of each take that has one (pilesOf), from all the takes read; the piles unfolded, by pile.
    piles = new Map(),
    // (0.6.870) The conversations that have takes: of each, its newest take and its project; by project, the newest first.
    talks = new Map(),
    talksIn = new Map();
  // (0.6.624) The piles unfolded: (0.6.625) each with the try it shows first, kept while it is unfolded (a star given
  // there moves none of its tries under the pointer).
  const opened = new Map();
  // The tiles drawn, kept from one drawing to the next (another filter, a project renamed):
  // their pictures are not loaded again. (0.6.598) The last seen at the end: those out of the page beyond KEPT go.
  const cards = new Map();
  const projects = () => (state.projects?.length ? state.projects : [{ id: 'inbox', name: 'Conversations' }]);
  // Outside any project: « Sans projet » (0.6.0), whatever the stored name of the group.
  const projectName = id =>
    (id || 'inbox') === 'inbox' ? 'Sans projet' : (projects().find(project => project.id === id)?.name ?? 'Sans projet');
  const titleOf = id =>
    (state.historyItems || []).find(item => item.id === id)?.title ?? (id === state.conversationId ? 'Nouvelle conversation' : 'Conversation');

  // (0.6.625) ------------------------------------------------------------- the panel of filters
  // At the left of the Archives, always there (maquette « Deux projets choisis »): « FILTRES », « Tout remettre » once
  // a filter is on, the search, then TYPE, AVIS, FORMAT and PROJETS. « Tout » heads each section and is chosen at
  // first; a click on a line leaves « Tout » for that line alone, other clicks add lines or take them, none left is
  // « Tout » again, « Tout » puts its section back. Each line its number, never « Tout »: what it would show with the
  // other sections as they are. (0.6.830, « on retire Tout ») AVIS has no « Tout »: Favoris, J'aime and Je n'aime
  // pas, lit or not, the three lit the first time and as they were left afterwards (opinionShown says what they show);
  // the last one lit stays lit (a sheet is never emptied by them).
  const lists = {},
    choices = new Map(),
    reset = $('library-reset');
  // (0.6.894) The list of the projects is not in the panel: in the small window of « Tous les projets », in the bar.
  lists.projects = node('div', 'library-choices');
  for (const { id, title } of PANEL) {
    const box = node('div', 'library-section'),
      head = node('h3', 'library-section-title', title),
      list = node('div', id === 'formats' ? 'library-chips' : 'library-choices');
    head.id = 'library-section-' + id;
    box.dataset.section = id;
    box.setAttribute('role', 'group');
    box.setAttribute('aria-labelledby', head.id);
    box.append(head, list);
    lists[id] = list;
    $('library-sections').append(box);
  }
  /** (0.6.870) The name of a conversation in the panel: as everywhere, or why it has none. */
  const talkName = id => {
    const { record } = talks.get(id) ?? {};
    return record?.legacy ? 'Sans conversation' : record?.unsaved ? 'Non enregistrée' : titleOf(id);
  };
  /** (0.6.870) A name that may be cut by « … »: whole under the pointer. */
  const tipped = (element, name) => {
    if (name.length > 20) element.dataset.tip = name;
    else delete element.dataset.tip;
  };
  /** (0.6.870) The projects the conversations chosen narrow, read again after each change of them. */
  function narrow() {
    if (!filter.conversations?.size) filter.conversations = null;
    narrowed = new Set([...(filter.conversations ?? [])].map(id => talks.get(id)?.project));
  }
  /** (0.6.870) A conversation chosen or let go, in its line of the panel or in the window of them all. */
  function pickTalk(id) {
    const chosen = new Set(filter.conversations ?? []);
    if (!chosen.delete(id)) {
      chosen.add(id);
      filter.projects = new Set(filter.projects ?? []).add(talks.get(id).project);
    }
    filter.conversations = chosen;
    changed();
  }
  /**
   * A line of a section (a chip of FORMAT), made once: its icon, or the picture of a project, its name, its number. A
   * checkbox: chosen or not.
   */
  function choiceOf(section, value, { glyph = 'grid', label = 'Tout', cover = false } = {}) {
    const key = section + ' ' + value;
    let kept = choices.get(key);
    if (kept) return kept;
    const chip = section === 'formats',
      none = value === 'inbox',
      button = node('button', chip ? 'library-chip' : 'library-choice' + (none ? ' is-none' : ''));
    button.type = 'button';
    button.dataset.value = value;
    button.setAttribute('role', 'checkbox');
    kept = { button, section, value };
    if (chip) {
      button.textContent = label;
      // (0.6.870) Its shape drawn before its name (moodix.css): 12 px on its longest side.
      const { ratio } = FORMATS.find(format => format.id === value) ?? {};
      if (ratio) {
        setVar(button, '--chip-w', Math.round(Math.min(1, ratio) * 12) + 'px');
        setVar(button, '--chip-h', Math.round(Math.min(1, 1 / ratio) * 12) + 'px');
      }
    } else {
      const mark = node('span', cover ? 'library-cover' + (none ? ' is-none' : '') : 'library-choice-icon');
      mark.setAttribute('aria-hidden', 'true');
      if (!cover) mark.append(icon(glyph));
      kept.cover = cover ? mark : null;
      kept.name = node('span', 'library-choice-name', label);
      kept.count = node('span', 'library-choice-count');
      button.append(mark, kept.name, kept.count);
    }
    button.onclick = () => pickChoice(section, value);
    choices.set(key, kept);
    return kept;
  }
  /** A line chosen or not, and its number (none for « Tout »). */
  function markChoice(kept, on, count = null) {
    kept.button.setAttribute('aria-checked', String(on));
    if (!kept.count) return;
    const said = count === null ? '' : String(count);
    if (kept.count.textContent !== said) kept.count.textContent = said;
  }
  /** A line clicked: « Tout » puts its section back; another is added or taken (none left: « Tout »). */
  function pickChoice(section, value) {
    if (value === 'all') filter[section] = null;
    else {
      const chosen = new Set(filter[section] ?? []);
      if (chosen.has(value)) chosen.delete(value);
      else chosen.add(value);
      filter[section] = chosen.size ? chosen : null;
    }
    if (section === 'projects') dropTalks();
    changed();
  }
  /** (0.6.870) The conversations chosen of a project that is not chosen any more, or that have no take left, let go. */
  function dropTalks() {
    if (!filter.conversations) return;
    filter.conversations = new Set(
      [...filter.conversations].filter(id => talks.has(id) && filter.projects?.has(talks.get(id).project)),
    );
    narrow();
  }
  /** Whether a filter is on: a section not at « Tout », or words searched. */
  const active = () => SECTION_IDS.some(id => filter[id]) || Boolean(search.value.trim());
  // « Tout remettre »: every section « Tout », (0.6.830) the three lines of AVIS lit, no search; the focus on the
  // search (the button goes).
  reset.onclick = () => {
    for (const id of SECTION_IDS) filter[id] = null;
    dropTalks();
    search.value = '';
    changed();
    search.focus?.();
  };
  /**
   * The projects in the order of the panel: « Sans projet » first, then the one with the newest take, down to those
   * without any (the newest made first); each with the picture of its newest take that has one.
   */
  function projectOrder() {
    const newest = new Map(),
      covers = new Map();
    for (const record of runs) {
      const id = record.projectId || 'inbox';
      if (!newest.has(id)) newest.set(id, String(record.createdAt ?? ''));
      if (!covers.has(id)) {
        const url = pictureOf(record, mediaOf(record));
        if (url) covers.set(id, url);
      }
    }
    const others = projects().filter(project => project.id !== 'inbox'),
      dated = others.filter(project => newest.has(project.id)),
      empty = others.filter(project => !newest.has(project.id)).reverse();
    dated.sort((a, b) => newest.get(b.id).localeCompare(newest.get(a.id)));
    return ['inbox', ...dated.map(project => project.id), ...empty.map(project => project.id)].map(id => ({
      id,
      cover: covers.get(id) ?? '',
    }));
  }
  // (0.6.870) ------------------------------------------------------------- the conversations of a project
  /** The conversations of a project the other filters leave a take to, and those chosen; the newest first. */
  const talksShown = (project, counts) =>
    (talksIn.get(project) ?? []).filter(id => counts.conversations.get(id) || filter.conversations?.has(id));
  /** The line of a conversation, under its project or in their window (`date`): its name, its number. */
  function talkLine(lines, id, counts, date = false) {
    let kept = lines.get(id);
    if (!kept) {
      const button = node('button', 'library-choice is-talk');
      button.type = 'button';
      button.dataset.value = id;
      button.setAttribute('role', 'checkbox');
      kept = { button, name: node('span', 'library-choice-name'), count: node('span', 'library-choice-count') };
      button.append(
        kept.name,
        ...(date ? [node('span', 'library-choice-date', shortDate(talks.get(id)?.record.createdAt))] : []),
        kept.count,
      );
      button.onclick = () => pickTalk(id);
      lines.set(id, kept);
    }
    const name = talkName(id);
    if (kept.name.textContent !== name) {
      kept.name.textContent = name;
      tipped(kept.button, name);
    }
    markChoice(kept, filter.conversations?.has(id) ?? false, counts.conversations.get(id) ?? 0);
    return kept.button;
  }
  /**
   * The window of all the conversations of a project, (0.6.894) under « Toutes les conversations » in the bar: a search,
   * then each with the date of its newest take and its number. A click chooses or lets go, the window stays; Échap or a
   * click elsewhere closes it. (0.6.920, son retour du 14/12) With no project chosen, or several (`project` null): the
   * five newest conversations of the Archives, whatever their project, each with it; one pressed is shown alone, its
   * project chosen in the bar (« Tout » there shows everything again). It said « Choisissez un seul projet » before.
   */
  let talksOpen = null,
    seenCounts = null;
  const RECENT = 5;
  function openTalks(project, opener) {
    closeTalks();
    closeProjects();
    const box = node('div', 'library-talks-window' + (project ? '' : ' is-recent')),
      field = node('label', 'library-find'),
      words = node('input', 'library-find-words'),
      list = node('div', 'library-talks-list'),
      none = node('p', 'library-talks-none', 'Aucune conversation à ce nom.');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', project ? 'Conversations de ' + projectName(project) : 'Dernières conversations');
    Object.assign(words, { type: 'search', placeholder: 'Chercher une conversation…', autocomplete: 'off' });
    words.setAttribute('aria-label', 'Chercher une conversation de ' + projectName(project));
    field.append(icon('search'), words);
    box.append(...(project ? [field] : []), list, none);
    talksOpen = { project, opener, box, words, list, none, lines: new Map() };
    words.oninput = () => paintTalks();
    box.addEventListener?.('keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeTalks({ refocus: true });
    });
    $('library-view').append(box);
    opener.setAttribute('aria-expanded', 'true');
    paintTalks();
    openPopup(box, opener, { align: 'start' });
    // Its height stays while its search leaves fewer lines.
    if (project && box.offsetHeight) box.style.height = box.offsetHeight + 'px';
    (project ? words : list.querySelector?.('button'))?.focus?.();
    globalThis.document?.addEventListener?.('pointerdown', besideTalks, true);
  }
  function besideTalks(event) {
    if (talksOpen && !talksOpen.box.contains(event.target) && !talksOpen.opener.contains(event.target)) closeTalks();
  }
  function closeTalks({ refocus = false } = {}) {
    if (!talksOpen) return;
    const { box, opener } = talksOpen;
    talksOpen = null;
    globalThis.document?.removeEventListener?.('pointerdown', besideTalks, true);
    closePopup(box);
    box.remove();
    opener.setAttribute('aria-expanded', 'false');
    if (refocus) opener.focus?.();
  }
  /** Its lines, as the filters and its own search leave them; it closes with its project. */
  function paintTalks() {
    if (!talksOpen) return;
    const { project, words, list, none, lines } = talksOpen;
    if (!project) {
      const newest = [...talks.keys()].filter(id => !talks.get(id).record.legacy && !talks.get(id).record.unsaved).slice(0, RECENT);
      put(
        list,
        newest.map(id => recentLine(lines, id)),
      );
      none.textContent = 'Aucune conversation.';
      none.hidden = newest.length > 0;
      return;
    }
    if (!filter.projects?.has(project) || !talksIn.has(project)) return closeTalks();
    const asked = plain(words.value.trim()),
      found = talksShown(project, seenCounts).filter(id => !asked || plain(talkName(id)).includes(asked));
    put(
      list,
      found.map(id => talkLine(lines, id, seenCounts, true)),
    );
    none.hidden = found.length > 0;
  }
  /** (0.6.920) A conversation among the newest: its name, its project, the date of its newest take; pressed, shown alone. */
  function recentLine(lines, id) {
    let kept = lines.get(id);
    if (!kept) {
      const { project, record } = talks.get(id),
        button = node('button', 'library-choice is-talk is-recent'),
        name = node('span', 'library-choice-name', talkName(id));
      button.type = 'button';
      button.dataset.value = id;
      button.append(name, node('span', 'library-choice-place', projectName(project)), node('span', 'library-choice-date', shortDate(record.createdAt)));
      tipped(button, talkName(id));
      button.onclick = () => {
        closeTalks({ refocus: true });
        filter.projects = new Set([talks.get(id).project]);
        filter.conversations = new Set([id]);
        narrow();
        changed();
      };
      kept = { button };
      lines.set(id, kept);
    }
    return kept.button;
  }
  // (0.6.894) ------------------------------------------------------------- the projects and the conversations, in the bar
  /**
   * The window of the projects, under « Tous les projets » in the bar: « Tout », then each project with its picture and
   * its number, as the panel listed them. A click chooses or lets go, the window stays; Échap or a click elsewhere
   * closes it.
   */
  let projectsOpen = null;
  function openProjects(opener) {
    closeTalks();
    closeProjects();
    const box = node('div', 'library-talks-window is-projects');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Projets des Archives');
    box.append(lists.projects);
    projectsOpen = { opener, box };
    box.addEventListener?.('keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeProjects({ refocus: true });
    });
    $('library-view').append(box);
    opener.setAttribute('aria-expanded', 'true');
    openPopup(box, opener, { align: 'start' });
    globalThis.document?.addEventListener?.('pointerdown', besideProjects, true);
  }
  function besideProjects(event) {
    if (projectsOpen && !projectsOpen.box.contains(event.target) && !projectsOpen.opener.contains(event.target)) closeProjects();
  }
  function closeProjects({ refocus = false } = {}) {
    if (!projectsOpen) return;
    const { box, opener } = projectsOpen;
    projectsOpen = null;
    globalThis.document?.removeEventListener?.('pointerdown', besideProjects, true);
    closePopup(box);
    box.remove();
    opener.setAttribute('aria-expanded', 'false');
    if (refocus) opener.focus?.();
  }
  const threadProject = $('library-project'),
    threadTalk = $('library-talk');
  /** The one project chosen, whose conversations can be chosen; null with none or several. */
  const oneProject = () => (filter.projects?.size === 1 ? [...filter.projects][0] : null);
  if (threadProject) threadProject.onclick = () => (projectsOpen ? closeProjects() : openProjects(threadProject));
  if (threadTalk)
    threadTalk.onclick = () => {
      const project = oneProject();
      if (talksOpen) closeTalks();
      else openTalks(project && talksIn.has(project) ? project : null, threadTalk);
    };
  /** What the bar says of the filters: « Tous les projets », a project, « 3 projets »; the same for its conversations. */
  function paintThread(order) {
    if (!threadProject || !threadTalk) return;
    const chosen = filter.projects ? order.filter(item => filter.projects.has(item.id)) : [],
      picked = [...(filter.conversations ?? [])],
      project = !chosen.length ? 'Tous les projets' : chosen.length === 1 ? projectName(chosen[0].id) : chosen.length + ' projets',
      talk = !picked.length ? 'Toutes les conversations' : picked.length === 1 ? talkName(picked[0]) : picked.length + ' conversations';
    if ($('library-project-name').textContent !== project) $('library-project-name').textContent = project;
    if ($('library-talk-name').textContent !== talk) $('library-talk-name').textContent = talk;
    threadProject.setAttribute('aria-label', 'Projets des Archives : ' + project);
    threadTalk.setAttribute('aria-label', 'Conversations des Archives : ' + talk);
  }
  /** Words without their accents nor their capitals: « foret » finds « Forêt brumeuse ». */
  const plain = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  /** The panel as the filters and the takes are now: what is chosen, the numbers, the projects and their pictures. */
  function paintPanel(counts, order) {
    seenCounts = counts;
    // (0.6.870) A section at « Tout » is calm; once it filters, what is chosen in it stands out (moodix.css).
    for (const { id } of PANEL) lists[id].parentElement?.classList.toggle('is-filtered', Boolean(filter[id]));
    const all = section => {
      const kept = choiceOf(section, 'all');
      markChoice(kept, !filter[section]);
      return kept.button;
    };
    const line = (section, value, options, count) => {
      const kept = choiceOf(section, value, options);
      markChoice(kept, filter[section]?.has(value) ?? false, count);
      return kept;
    };
    const named = list => list.map(item => line(item.section, item.id, item, item.count).button);
    put(lists.kinds, [
      all('kinds'),
      ...named(
        KINDS.map(kind => ({ section: 'kinds', ...kind, glyph: kind.icon, count: counts.kinds.get(kind.id) ?? 0 })),
      ),
    ]);
    // (0.6.830) AVIS: its three lines; (0.6.896) none chosen at first, one chosen shows its takes alone.
    put(
      lists.roles,
      ROLES.map(item => {
        const kept = choiceOf('roles', item.id, { glyph: item.icon, label: item.label });
        markChoice(kept, filter.roles?.has(item.id) ?? false, counts.roles.get(item.id) ?? 0);
        return kept.button;
      }),
    );
    put(
      lists.opinions,
      OPINIONS.map(item => {
        const kept = choiceOf('opinions', item.id, { glyph: item.icon, label: item.label });
        markChoice(kept, filter.opinions?.has(item.id) ?? false, counts.opinions.get(item.id) ?? 0);
        // (0.6.870) Its drawing and its number alone in the panel: its name under the pointer.
        kept.button.dataset.tip = item.label;
        return kept.button;
      }),
    );
    put(lists.formats, [
      all('formats'),
      ...FORMATS.map(format => {
        const kept = line('formats', format.id, { label: format.id }, null);
        // A format without a take here: paler.
        kept.button.classList.toggle('is-empty', !counts.formats.get(format.id));
        return kept.button;
      }),
    ]);
    put(lists.projects, [
      all('projects'),
      ...order.flatMap(({ id, cover }) => {
        const name = projectName(id),
          kept = line('projects', id, { cover: true, label: name }, counts.projects.get(id) ?? 0),
          url = id === 'inbox' || !cover ? 'none' : `url(${JSON.stringify(cover)})`;
        // Its name as it was typed (renamed since), its newest picture.
        if (kept.name.textContent !== name) kept.name.textContent = name;
        tipped(kept.button, name);
        // (0.6.870) Some of its conversations chosen: not the whole of it.
        if (narrowed.has(id)) kept.button.setAttribute('aria-checked', 'mixed');
        if (kept.url !== url) {
          kept.url = url;
          setVar(kept.cover, '--cover', url);
        }
        return [kept.button];
      }),
    ]);
    paintThread(order);
    paintTalks();
    reset.hidden = !active();
  }
  /** (0.6.625) What the page is told: the project shown when only one is (the logo opens a chat in it). */
  const summary = () => ({ project: filter.projects?.size === 1 ? [...filter.projects][0] : 'all' });
  /** (0.6.870) What follows the name of a project narrowed to some of its conversations: their names, or how many. */
  function talksSaid(project) {
    if (!narrowed.has(project)) return '';
    const chosen = (talksIn.get(project) ?? []).filter(id => filter.conversations.has(id));
    return ' › ' + (chosen.length > 2 ? chosen.length + ' conversations' : chosen.map(talkName).join(', '));
  }
  /**
   * (0.6.621) The line above the sheet: the projects shown, as they were typed and in the order of the panel (none
   * when every project is), and the number of takes shown (« 157 PRISES », moodix.css writes it in capitals); the
   * bobines only when none is a take, or when only they are asked.
   */
  function paintTotal(takes, reels, order) {
    const onlyReels = filter.kinds?.size === 1 && filter.kinds.has('bobine'),
      bobines = onlyReels || (!takes && reels > 0);
    $('library-total').textContent = bobines
      ? reels + (reels > 1 ? ' bobines' : ' bobine')
      : takes + (takes > 1 ? ' prises' : ' prise');
    const named = filter.projects
        ? order
            .filter(item => filter.projects.has(item.id))
            .map(item => projectName(item.id) + talksSaid(item.id))
            .join(', ')
        : '',
      shownNames = $('library-shown');
    shownNames.hidden = !named;
    if (shownNames.textContent !== named) {
      shownNames.textContent = named;
      // Cut by « … » past its room: whole under the pointer.
      if (named) shownNames.dataset.tip = named;
      else delete shownNames.dataset.tip;
    }
  }
  /**
   * (0.6.622) Nothing plays in the sheet any more: a sound is heard in the window of its take. (0.6.870) The Archives
   * left: the window of the conversations closes.
   */
  function hush() {
    closeTalks();
    closeProjects();
  }
  // (0.6.622) The kind of a take as its fiche writes it, in capitals; a sound by what it is.
  const KIND_WORDS = { image: 'IMAGE', video: 'VIDÉO', object: 'OBJET 3D' };
  const kindWord = (record, media) =>
    media === 'audio'
      ? /musi|ace-?step|song/i.test(record.workflowName || '')
        ? 'MUSIQUE'
        : 'BRUITAGE'
      : KIND_WORDS[media];
  /**
   * (0.6.622) What a tile says of its kind. (0.6.923, maquette « les boutons d'une prise ») A clip, an object: its
   * full pictogram before its number, nothing written (take-tile.mjs, kindOf); a sound, which has no picture: its
   * pictogram and its length at its bottom left; nothing for an image. The length of a clip is in its fiche and in its
   * window.
   */
  /** (0.6.830) The length of a clip or of a sound, as its fiche and the tile of a sound write it ('' for others). */
  const lengthOf = (record, media) =>
    media === 'video' || media === 'audio' ? lengthText(secondsOf(record)) : '';
  /** Where a take was made: its project and its conversation (`joiner` between them), or why it has none. */
  const whereOf = (record, joiner) =>
    record.legacy
      ? 'Sans conversation'
      : record.unsaved
        ? 'Conversation non enregistrée'
        : projectName(record.projectId) + joiner + titleOf(record.conversationId);
  // (A screen without a pointer shows the marks of every tile, moodix.css: they are made with it.)
  const ALWAYS_SEEN = globalThis.matchMedia?.('(hover: none)')?.matches === true;
  /**
   * (0.6.830) « J'aime » and « Je n'aime pas » of a tile, at the right of its foot: made the first time they can be
   * seen (the pointer or the keyboard on the tile, an opinion given), not with the tile: seven elements less on each
   * of the takes that scroll by. Until then the foot keeps their room (moodix.css): nothing moves when they come.
   */
  function opinionsOf(kept) {
    // (0.6.843) With them, on an image: « En faire un personnage », « En faire un lieu », at the left of its foot.
    if (cast) tileCast(kept, { node, icon, press: kind => cast(kept.record, kind) });
    // (0.6.841) The same buttons as on a take of the Studio (take-tile.mjs).
    tileOpinions(kept, {
      node,
      icon,
      given: outputOf(kept.record).opinion,
      press: name => void mark(kept, { opinion: outputOf(kept.record).opinion === name ? null : name }),
    });
  }
  /**
   * (0.6.622, maquette D1) A tile, the same for every kind of take: its picture, nothing written on it but, each at its
   * place, its number at its top left, always there (« la prise 147 » can be said aloud without opening it); under the
   * pointer, (0.6.830) the star at its top right, « J'aime » and « Je n'aime pas » at its bottom right (each stays in
   * sight once given). A sound is a square dark tile, its wave in ivory and its name, small and grey, under its
   * number. A click opens the take in its window; half a second under the pointer, its fiche comes under it.
   */
  function build(record) {
    // (0.6.841) Its pieces are those of a take of the Studio (take-tile.mjs): one tile for both.
    const media = mediaOf(record),
      output = outputOf(record),
      // (A sound: its name, its wave and its length, as the tile lays them.)
      sound = media === 'audio' ? soundOf(record) : null,
      kept = Object.assign(takeTile({ node, icon, media, sound, chooses: true }), { record }),
      { card, pick } = kept;
    card.dataset.id = record.id;
    // (0.6.623) Maj + clic: every take from the last chosen; Ctrl + clic, or a click while takes are chosen: this one
    // chosen or let go; else it opens.
    pick.onclick = event => {
      if (event?.shiftKey) return void stretch(kept);
      if (event?.ctrlKey || event?.metaKey || choosing()) return void toggle(kept);
      openTake(kept);
    };
    // (0.6.830) Between its number and its foot, over its picture and never taking the pointer from it: the name and
    // the wave of a sound. Laid out by the tile (moodix.css): nothing of it can stand on what is around it. (0.6.923)
    // The kind of a clip or of an object is said before its number (take-tile.mjs, kindOf).
    // Its wave, read by the server from its file (waveOf) once the tile is on screen: flat until then.
    if (media === 'audio') kept.lacks = Boolean(output.waveUrl);
    else {
      // (0.6.598) Its thumbnail, never its original nor a player of the browser: until it comes, the gradient of the
      // tile (moodix.css), which it covers in a tenth of a second. Without one, it is made from the file, off the page,
      // once the tile is on screen (`lacks`). (0.6.622) An object in 3D: from the picture beside its GLB.
      const picture = node('img');
      Object.assign(picture, { alt: '', loading: 'lazy', decoding: 'async' });
      picture.hidden = true;
      picture.onload = () => seen(kept);
      kept.picture = picture;
      pick.append(picture);
      const url = pictureOf(record, media);
      if (url) show(kept, url);
      else kept.lacks = wanting(record, media);
    }
    // (0.6.830) Its foot: « ▣ 3 » of a pile (paintPile) and the kind of a sound at its left, « J'aime » and « Je n'aime
    // pas » at its right (opinionsOf), as in the window of a take; what does not fit beside them goes to a line above.
    // (Its number written by tile, at each reading: it may change, its conversation moved to another project.)
    // (0.6.623) A button: « Choisir la prise 147 ». While takes are chosen, its small box shows, ticked once chosen.
    kept.number.onclick = event => (event?.shiftKey ? stretch(kept) : toggle(kept));
    // (0.6.830, « bouton like et dislike en bas à droite, le bouton favori en haut à droite, dans tous les médias »)
    // The star, « J'aime » and « Je n'aime pas » of the window of a take (media-window.mjs): the same drawings, the
    // same names, the same marks kept with the take (one opinion at most).
    kept.star.onclick = () => void mark(kept, { favorite: outputOf(kept.record).favorite !== true });
    card.append(...tileParts(kept));
    if (castOf) castKind(kept, castOf(record), { icon });
    if (ALWAYS_SEEN) opinionsOf(kept);
    // (0.6.623) No bin on the take any more: it is chosen, then « Supprimer » in the bar of the choice.
    // (0.6.622) Its fiche, half a second after the pointer came, or the keyboard.
    card.addEventListener?.('pointerenter', () => {
      opinionsOf(kept);
      hover(kept);
    });
    card.addEventListener?.('focusin', () => opinionsOf(kept));
    card.addEventListener?.('pointerleave', () => unhover(kept));
    pick.addEventListener?.('focus', () => pick.matches?.(':focus-visible') && hover(kept));
    pick.addEventListener?.('blur', () => unhover(kept));
    owners.set(card, kept);
    return kept;
  }
  /**
   * (0.6.622) A take opened in its window; the takes shown, which its arrows go through. (0.6.921, son idée du 14/12)
   * They are its thread, the fil and the scene too: the sheet as its filters leave it, across projects with « Tous les
   * projets », within a project, a conversation, « Je n'aime pas », a search… (media-window.mjs, threadFor).
   */
  function openTake(kept) {
    hideFiche();
    viewOutput(kept.record, kept.record.outputIndex ?? 0, undefined, {
      list: () => shownList(),
      at: () => shownList().indexOf(kept.record),
      thread: () => shownList(),
    });
  }
  /** (0.6.622) The picture of a tile: its thumbnail; an object's, made from the picture beside its GLB, once kept. */
  const pictureOf = (record, media) => {
    const output = outputOf(record);
    if (media === 'object') return output.thumbUrl && output.thumbUrl !== output.pictureUrl ? output.thumbUrl : '';
    return output.thumbUrl || '';
  };
  /**
   * (0.6.598) Whether a take without a thumbnail can have one made from its file (a picture or a clip of Moodix);
   * (0.6.622) an object in 3D from its picture.
   */
  const wanting = (record, media) => {
    const output = outputOf(record);
    if (record.provider !== 'native') return false;
    if (media === 'object') return Boolean(output.pictureUrl);
    return (media === 'image' || media === 'video') && Boolean(output.originalUrl);
  };
  /**
   * (0.6.598) The picture of a tile at `url`. The first time, it covers the gradient once loaded and decoded (seen),
   * at once when the browser already holds it; another one (made again) takes its place once it is there.
   */
  function show(kept, url) {
    if (!kept.picture || kept.src === url) return;
    kept.src = url;
    kept.lacks = false;
    if (watching) watching.unobserve(kept.card);
    const { picture } = kept;
    picture.hidden = false;
    picture.src = url;
    if (!kept.shown && picture.complete && picture.naturalWidth) {
      kept.shown = true;
      picture.classList.add('is-shown');
    }
  }
  /**
   * (0.6.598) A picture of a tile loaded: shown, decoded first (it fades in over the gradient, moodix.css). What its
   * thumbnail says, read once in a while: black (a clip's, kept before 0.5.125), made again from its clip; its colors,
   * when the server has none, kept with it.
   */
  function seen(kept) {
    const { picture } = kept;
    if (!kept.shown) {
      const done = () => {
        kept.shown = true;
        picture.classList.add('is-shown');
      };
      if (picture.decode) picture.decode().then(done, done);
      else done();
    }
    const record = kept.record,
      output = outputOf(record);
    if (kept.media === 'object' || !output.thumbUrl || kept.src !== output.thumbUrl || tintOf(output.colors)) return;
    idle(() => {
      if (kept.record !== record || tintOf(output.colors)) return;
      const look = pictureLook(picture);
      if (!look) return;
      if (look.blank) return void (kept.media === 'video' && want(kept, 'heal'));
      output.colors = look.colors;
      tint(kept, look.colors);
      void sendColors(api, record, record.outputIndex ?? 0, look.colors);
    });
  }
  const idle = work =>
    globalThis.requestIdleCallback ? requestIdleCallback(work, { timeout: 1000 }) : setTimeout(work, 0);
  /** (0.6.598) The colors of the gradient of a tile (tintOf), in its variables. */
  function tint(kept, colors) {
    const four = tintOf(colors),
      said = four?.join(',') ?? '';
    if (!four || kept.tint === said) return;
    kept.tint = said;
    four.forEach((color, at) => kept.card.style?.setProperty?.('--tint-' + (at + 1), color));
  }
  /** (0.6.622) The wave of a sound, read by the server from its file (waveOf), drawn in the bars of its tile. */
  async function readWave(kept) {
    const url = outputOf(kept.record).waveUrl;
    if (!url || typeof globalThis.fetch !== 'function') return;
    const answer = await fetch(url);
    if (!answer.ok) return;
    const { levels } = await answer.json();
    kept.lacks = false;
    watching?.unobserve(kept.card);
    paintWave(kept, Array.isArray(levels) ? levels : null);
  }
  /** Its levels (from 0 to 1) in its bars, as many as it has; none known: a flat wave. */
  function paintWave(kept, levels) {
    kept.levels = levels;
    paintBars(kept, levels);
  }
  // (0.6.622) ------------------------------------------------- the star and « Je n'aime pas » of a tile
  /** As its take says them (kept with it: lib/gallery.mjs, mark); the star stays in sight on a favorite. */
  function paintMarks(kept) {
    if (!kept.star) return;
    const output = outputOf(kept.record);
    // (0.6.830) An opinion given is seen: its buttons made now, if they were not.
    if (output.opinion) opinionsOf(kept);
    // (0.6.625) « Je n'aime pas » shown among other takes: paler; (0.6.830) not when AVIS shows them alone.
    paintTile(kept, output, { pale: filter.opinions?.size !== 1 });
  }
  /**
   * A star or « Je n'aime pas » pressed on a tile: shown at once, kept with the take (POST /api/gallery/mark, as the
   * window of a take keeps it), put back as it was when the server refuses it, the refusal said. (0.6.841) By the
   * piece the Studio and the window of a take keep theirs with (take-tile.mjs, keepMark): each says it to the others.
   */
  const mark = (kept, change) => keepMark(api, kept.record, kept.record.outputIndex ?? 0, change, notice);
  /**
   * (0.6.841) A mark given or taken back, here or elsewhere (a take of the Studio, the window of a take): the take of
   * the sheet that is the same one says it at once, its tile drawn again, AVIS counted again.
   */
  let own = false;
  watchMarks(told => {
    // (The takes chosen marked together: drawn once by who marks them, markAll.)
    if (own) return;
    for (const record of runs) {
      if (!sameTake(record, told) || (record.outputIndex ?? 0) !== told.index) continue;
      const output = outputOf(record);
      if (output !== told.output) marked(output, told.change);
      // (Shown elsewhere meanwhile: the sheet is drawn from its takes when the Archives come back.)
      if (state.view && state.view !== 'library') continue;
      const kept = cards.get(keyOf(record));
      if (kept?.record === record) {
        paintMarks(kept);
        remarked(kept);
      } else paintGrid({ keep: true });
    }
  });
  /**
   * (0.6.624) A pile folded shows its favorite, else its newest: a star given or taken on it may show another one.
   * (0.6.625) The numbers of AVIS follow the marks, and a take « Je n'aime pas » leaves « Tout »: the sheet is drawn
   * again at once, the take where it was on the screen; the focus it had goes to the tile now at its place.
   */
  function remarked(kept) {
    const had = kept.card.contains?.(globalThis.document?.activeElement),
      at = model.findIndex(item => item.key === kept.key);
    paintGrid({ keep: true, anchor: kept.key });
    if (!had || inPage.get(kept.key) === kept) return;
    const now =
      (kept.pile && model.find(item => item.pile?.id === kept.pile.id)) || model[Math.min(at, model.length - 1)];
    if (now?.record) focusKey(now.key);
  }
  /** (0.6.598) A take of the sheet in hand: its row put in the page if it is not, its picture focused. */
  function focusKey(key) {
    focused = key;
    paintWindow(true);
    cards.get(key)?.pick.focus?.();
  }
  const keyOf = record => [record.conversationId, record.id, record.outputIndex ?? 0, outputOf(record).originalUrl || ''].join('|');
  // (0.6.154) A bobine: drawn again when it is put in the Archives again.
  // (0.6.160) And when the picture of one of its takes comes (a clip whose small picture was just made).
  // (0.6.444) And when the bobine its click opens changes: its length, its takes, its format (the width of its card),
  // said by the server of the bobine as it is now (lib/montages.mjs `archivedSummary`).
  const reelKey = bobine =>
    ['bobine', bobine.project, bobine.id, bobine.archived.at, bobine.name, bobine.format, ...reelPictures(bobine)]
      .concat(bobine.archived.seconds, bobine.archived.plans)
      .join('|');
  /**
   * The picture of a take a bobine names, if it is still among the creations: (0.6.622) its thumbnail only, never its
   * file in the sheet (an image without one was put there whole).
   */
  const reelPicture = source => {
    const run = runs.find(
      run =>
        run.id === source.runId &&
        run.conversationId === source.conversationId &&
        (run.outputIndex ?? 0) === (source.output ?? 0),
    );
    return (run && outputOf(run).thumbUrl) || '';
  };
  /** The pictures of the first three takes of a bobine, as its strip shows them ('' : an empty frame). */
  const reelPictures = bobine => bobine.archived.pictures.slice(0, 3).map(reelPicture);
  /**
   * (0.6.622, maquette D1) A bobine kept in the Archives: a strip of film, perforated along it, with three of its
   * pictures (an empty frame for a take without one), and at its foot « ▤ its name · its length ». A click opens it
   * again in the Studio. It is not a take: no number, no star, no fiche.
   */
  function reel(bobine, key = reelKey(bobine)) {
    let kept = cards.get(key);
    if (kept) {
      // (0.6.598) The last seen at the end of the tiles kept.
      cards.delete(key);
      cards.set(key, kept);
      return kept;
    }
    const { archived } = bobine,
      card = node('article', 'library-tile is-bobine'),
      pick = node('button', 'library-pick'),
      strip = node('span', 'library-reel'),
      count = archived.plans + (archived.plans > 1 ? ' prises' : ' prise'),
      length = lengthText(archived.seconds);
    card.dataset.media = 'bobine';
    card.dataset.id = bobine.id;
    strip.setAttribute('aria-hidden', 'true');
    const urls = reelPictures(bobine);
    for (let at = 0; at < REEL_PICTURES; at++) {
      const url = urls[at] ?? '';
      if (!url) {
        strip.append(node('span', 'library-reel-blank'));
        continue;
      }
      const picture = node('img');
      Object.assign(picture, { alt: '', loading: 'lazy', decoding: 'async', src: url });
      strip.append(picture);
    }
    // (0.6.923) At its bottom left, as the label of a sound: its pictogram, its name and its length, over the shadow of
    // its foot (take-tile.mjs, shadeOf).
    const said = node('span', 'library-type is-reel');
    said.setAttribute('aria-hidden', 'true');
    said.append(icon('pl-bob'), node('span', 'library-reel-name', [bobine.name, length].filter(Boolean).join(' · ')));
    pick.type = 'button';
    pick.setAttribute(
      'aria-label',
      [`Bobine ${bobine.name}`, length, count, 'enregistrée le ' + shortDate(archived.at), 'l’ouvrir dans le Studio']
        .filter(Boolean)
        .join(' · '),
    );
    pick.dataset.tip = 'Ouvrir dans le Studio';
    // (0.6.623) Never chosen: while takes are, a click on it does nothing.
    pick.onclick = () => void (choosing() || openBobine?.({ project: bobine.project, id: bobine.id }));
    pick.append(strip);
    card.append(pick, shadeOf(node), said);
    kept = { card, pick, key };
    cards.set(key, kept);
    owners.set(card, kept);
    return kept;
  }
  /** The tile of a take, kept or made; what it says follows the drawing of the sheet (its filter, its reading). */
  function tile(record, key = keyOf(record)) {
    let kept = cards.get(key);
    if (kept) cards.delete(key);
    else kept = Object.assign(build(record), { key });
    cards.set(key, kept);
    if (kept.record === record && kept.drawn === drawn) return kept;
    kept.record = record;
    kept.drawn = drawn;
    // Its project said, (0.6.625) unless one project alone is shown.
    const where = record.legacy
      ? 'Sans conversation'
      : record.unsaved
        ? 'Conversation non enregistrée'
        : (filter.projects?.size === 1 ? '' : projectName(record.projectId) + ' · ') + titleOf(record.conversationId);
    // For a screen reader, everything at once: its take (its kind without one), its prompt, where it was made and when.
    const output = outputOf(record),
      take = output.take;
    // (0.6.348) Its number may change from one reading to the next (its conversation gone to another project, a
    // project deleted): the card is kept. (0.6.622) Alone, at its top left; none, none written.
    const number = Number.isInteger(take) ? String(take) : '';
    if (kept.numberText.textContent !== number) {
      kept.numberText.textContent = number;
      // (0.6.623) Without a number, its label shows only while takes are chosen: its box alone.
      const said = number ? 'Choisir la prise ' + number : 'Choisir cette prise';
      kept.number.setAttribute('aria-label', said);
      kept.number.dataset.tip = said;
    }
    kept.number.hidden = !number;
    kept.pick.setAttribute(
      'aria-label',
      [
        Number.isInteger(take) ? 'Prise ' + take : (NAMES[kept.media] ?? 'Création'),
        layoutCaption(record.prompt) || '',
        where,
        shortDate(record.createdAt),
      ]
        .filter(Boolean)
        .join(' · '),
    );
    paintMarks(kept);
    // (0.6.598) Its colors and its thumbnail as the server says them now (one made elsewhere since, made again).
    tint(kept, output.colors);
    if (kept.picture) {
      const url = pictureOf(record, kept.media);
      if (url) show(kept, url);
      else if (!kept.src) kept.lacks = wanting(record, kept.media);
    }
    return kept;
  }
  // (0.6.622) ------------------------------------------------------------- the fiche of a take
  // Half a second under the pointer (or the keyboard's focus), its fiche comes under the tile, 320 px wide, without a
  // button: « PRISE 147 » in the hollow label of the window of a take, « IMAGE · Krea 2 · 9:16 » in grey mono, its
  // prompt on three lines at most, « Space / Astronaute dans une grotte de lave · 30 nov., 22:41 ». The only place of
  // the Archives where the conversation of a take and its date are seen. Above the tile when the screen has no room
  // under it; gone as the pointer leaves, the sheet scrolls, or the take opens.
  const fiche = node('div', 'library-fiche'),
    ficheTake = node('span', 'library-fiche-take'),
    ficheInfo = node('span', 'library-fiche-info'),
    // (0.6.714) A take of a CLOUD model: « CLOUD · OpenRouter · 0,37 $ », a line of its own under its head.
    ficheCloud = node('span', 'library-fiche-info library-fiche-cloud'),
    fichePrompt = node('p', 'library-fiche-prompt'),
    ficheTalk = node('span', 'library-fiche-talk'),
    ficheDate = node('span', 'library-fiche-date');
  {
    const head = node('div', 'library-fiche-head'),
      where = node('div', 'library-fiche-where');
    head.append(ficheTake, ficheInfo);
    where.append(icon('bubble'), ficheTalk, ficheDate);
    fiche.append(head, ficheCloud, fichePrompt, where);
    fiche.setAttribute('aria-hidden', 'true');
  }
  let ficheTimer = 0,
    ficheOn = null;
  function hover(kept) {
    clearTimeout(ficheTimer);
    // (0.6.623) No fiche while takes are chosen.
    if (choosing()) return;
    ficheTimer = setTimeout(() => showFiche(kept), FICHE_MS);
  }
  function unhover(kept) {
    clearTimeout(ficheTimer);
    if (ficheOn === kept) hideFiche();
  }
  function hideFiche() {
    clearTimeout(ficheTimer);
    if (!ficheOn) return;
    ficheOn = null;
    fiche.remove?.();
  }
  function showFiche(kept) {
    if (!kept.box || inPage.get(kept.key) !== kept || choosing()) return;
    const record = kept.record,
      media = kept.media,
      output = outputOf(record),
      take = output.take,
      width = output.width ?? record.parameters?.width,
      height = output.height ?? record.parameters?.height,
      format =
        (media === 'image' || media === 'video') && width > 0 && height > 0 ? nearestFormat(width, height)?.id : '';
    ficheTake.textContent = Number.isInteger(take) ? 'PRISE ' + take : (NAMES[kept.media] ?? 'Création').toUpperCase();
    // (0.6.830) The length of a clip, no longer on its tile, and of a sound: after its kind (the end of the line is
    // what a narrow fiche cuts).
    ficheInfo.textContent = [kindWord(record, media), lengthOf(record, media), shortModel(record.workflowName), format]
      .filter(Boolean)
      .join(' · ');
    const words = hasPrompt(record, media) ? String(layoutCaption(record.prompt) ?? '') : '';
    fichePrompt.textContent = words;
    fichePrompt.hidden = !words;
    const cloud = cloudTake(record);
    ficheCloud.textContent = cloud ? ['CLOUD', cloud.value].filter(Boolean).join(' · ') : '';
    ficheCloud.hidden = !cloud;
    ficheTalk.textContent = whereOf(record, ' / ');
    const when = dateWord(record.createdAt);
    ficheDate.textContent = when ? '· ' + when : '';
    ficheOn = kept;
    grid.append(fiche);
    const room = widthOf(),
      wide = Math.min(FICHE, room),
      box = kept.box,
      high = fiche.offsetHeight || 0,
      { top, height: screen } = screenOf();
    let y = box.y + box.h + 10;
    if (y + high > top + screen && box.y - 10 - high >= top) y = box.y - 10 - high;
    setVar(fiche, '--fiche-x', px(Math.max(0, Math.min(room - wide, box.x + box.w / 2 - wide / 2))));
    setVar(fiche, '--fiche-y', px(y));
  }
  // The creations shown, in their order (a pile folded: all its tries). (0.6.624) What the arrows of a take opened go
  // through: the takes the sheet shows, in its order (a pile folded: the one in sight).
  let shown = [];
  const shownList = () => model.flatMap(item => (item.record ? [item.record] : []));

  // (0.6.598) ------------------------------------------------------------- the sheet in the page
  const grid = $('library-grid');
  /** What scrolls: the part of the page under its head (moodix.css, `#library-view > .library-creations`). */
  const scroller = () => grid.parentElement ?? null;
  // The tiles of the cards (card → kept), for the focus and the thumbnails to find their take.
  const owners = new WeakMap();
  // (0.6.621) `model`: the creations of the sheet in their order ({ key, ratio, date, record | bobine }).
  let model = [],
    sheet = layoutSheet([], WIDTH),
    band = null, // { from, to }: the part of the sheet in the page, in its pixels
    drawn = 0, // the drawing of the sheet: what a tile says follows it
    focused = null, // the key of the tile that has the focus: never taken out of the page
    waiting = null; // the sheet that waits for the creations
  const inPage = new Map(); // key → kept: the tiles in the page
  const widthOf = () => grid.clientWidth || sheet.width || WIDTH;
  /** (0.6.621) The first row of the sheet whose foot is at `y` or under it (its rows are in their order, top down). */
  function rowAt(y) {
    const { lines } = sheet;
    let low = 0,
      high = lines.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (lines[middle].top + lines[middle].height < y) low = middle + 1;
      else high = middle;
    }
    return low;
  }
  /** Where the screen is on the sheet, and how high it is. */
  function screenOf() {
    const box = scroller();
    return { top: Math.max(0, (box?.scrollTop || 0) - (grid.offsetTop || 0)), height: box?.clientHeight || HEIGHT };
  }
  const setVar = (element, name, value) => element.style?.setProperty?.(name, value);
  const px = value => Math.round(value * 100) / 100 + 'px';
  // Where a tile is in its row, and its size (moodix.css, `#library-grid .library-tile`).
  const TILE = ['--tile-x', '--tile-y', '--tile-w', '--tile-h'];
  /** A tile at its place in its row, and where it stands among those of the sheet (for a screen reader). */
  function place(kept, cell, line) {
    const at = [cell.x, line.top, cell.w, line.height].map(px);
    // (0.6.622) Where it is on the sheet, for its fiche.
    kept.box = { x: cell.x, y: line.top, w: cell.w, h: line.height };
    if (kept.at !== at.join()) {
      kept.at = at.join();
      TILE.forEach((name, n) => setVar(kept.card, name, at[n]));
      // (0.6.830) What is written over it follows its size: smaller on a narrow or a low one, its number alone on what
      // is left of a row the sheet nearly never makes; a small sound leaves its length to its fiche.
      // (0.6.841) By the rule of the tile, the same in the Studio (take-tile.mjs).
      sizeTile(kept, cell.w, line.height);
      if (kept.media === 'audio') kept.card.classList.toggle('is-small', cell.w < SMALL);
    }
    if (kept.position !== cell.item.position || kept.size !== sheet.size) {
      kept.position = cell.item.position;
      kept.size = sheet.size;
      kept.card.setAttribute('aria-posinset', String(cell.item.position));
      kept.card.setAttribute('aria-setsize', String(sheet.size));
    }
  }
  /**
   * The rows within two screens of the one shown in the page, and those of the tile that has the focus and of the take
   * whose deletion is asked; the others out of it. Again only when less than a screen is left above or under the one
   * shown (`force`: at once, the sheet laid out again).
   */
  function paintWindow(force = false) {
    if (!loaded) return;
    const { top, height } = screenOf();
    const above = band && (band.from <= 0 || top - height >= band.from),
      under = band && (band.to >= sheet.height || top + 2 * height <= band.to);
    if (!force && above && under) return;
    band = { from: top - AROUND * height, to: top + (AROUND + 1) * height };
    const pinned = [focused],
      rows = new Set(pinned.map(key => key && sheet.byKey.get(key)?.line.index).filter(Number.isInteger)),
      now = new Map(),
      tiles = [];
    for (let at = rowAt(band.from); at < sheet.lines.length && sheet.lines[at].top <= band.to; at++) rows.add(at);
    // (0.6.621) The tiles in the order of the sheet (that of the keyboard), each row whole.
    for (const at of [...rows].sort((a, b) => a - b)) {
      const line = sheet.lines[at];
      line.cells.forEach((cell, n) => {
        const { item } = cell,
          kept = item.bobine ? reel(item.bobine, item.key) : tile(item.record, item.key);
        place(kept, cell, line);
        if (item.record) paintPile(kept, item);
        paintChosen(kept);
        now.set(item.key, kept);
        tiles.push(kept.card);
        // (0.6.624) After the last try of a pile unfolded on this row: the line under them, then « Replier ».
        if (item.pile?.open && line.cells[n + 1]?.item.pile !== item.pile) tiles.push(foldOf(line, n));
      });
    }
    // (0.6.622) The fiche shown stays over the tiles while its take is in the page.
    if (ficheOn && now.get(ficheOn.key) !== ficheOn) hideFiche();
    put(grid, ficheOn ? [...tiles, fiche] : tiles);
    for (const [key, kept] of inPage) if (now.get(key) !== kept) leave(kept);
    for (const [key, kept] of now) {
      if (!inPage.has(key) && kept.lacks) watcher()?.observe(kept.card);
      inPage.set(key, kept);
    }
    for (const key of [...inPage.keys()]) if (!now.has(key)) inPage.delete(key);
    trim();
  }
  /**
   * (0.6.624) A tile and its pile. Folded, it stands for all its tries (chosen with it): two edges of cards above it (4
   * and 8 px) and at its bottom left (0.6.830: at its right before) « ▣ 3 » (« Voir les 3 essais »), which unfolds
   * them; unfolded, or a take alone, nothing of it (made the first time it is a pile).
   */
  function paintPile(kept, item) {
    const pile = item.pile && !item.pile.open ? item.pile : null;
    kept.pile = item.pile ?? null;
    kept.members = pile ? item.members.map(keyOf) : null;
    if (!pile && !kept.pileButton) return;
    if (!kept.pileButton) {
      kept.edges = ['is-far', 'is-near'].map(side => {
        const edge = node('span', 'library-edge ' + side);
        edge.setAttribute('aria-hidden', 'true');
        return edge;
      });
      kept.card.prepend(...kept.edges);
      const button = (kept.pileButton = node('button', 'library-pile'));
      button.type = 'button';
      kept.pileCount = node('span', 'library-pile-count');
      button.append(icon('pile'), kept.pileCount);
      button.onclick = () => unfold(kept);
      // (0.6.830) At the left of its foot, « J'aime » and « Je n'aime pas » at its right; above them on a narrow take.
      kept.foot.prepend(button);
    }
    kept.card.classList.toggle('is-pile', Boolean(pile));
    for (const edge of kept.edges) edge.hidden = !pile;
    kept.pileButton.hidden = !pile;
    if (!pile) return;
    const count = String(pile.count),
      said = `Voir les ${pile.count} essais`;
    if (kept.pileCount.textContent !== count) kept.pileCount.textContent = count;
    if (kept.pileButton.getAttribute('aria-label') !== said) {
      kept.pileButton.setAttribute('aria-label', said);
      kept.pileButton.dataset.tip = said;
    }
  }
  // (0.6.624) The fine line under the tries of a pile unfolded, row by row, and under the last one « Replier les 3
  // essais » at its right end (at its left when the line is too short for it). Kept from one drawing to the next (its
  // button keeps its focus); its focus holds its row in the page, as a tile's does.
  const folds = new Map();
  function foldOf(line, end) {
    const { cells } = line,
      { pile } = cells[end].item;
    let start = end;
    while (start > 0 && cells[start - 1].item.pile === pile) start--;
    const key = pile.id + ' ' + cells[start].item.key;
    let kept = folds.get(key);
    if (!kept) {
      const box = node('div', 'library-fold'),
        rule = node('span', 'library-fold-line'),
        button = node('button', 'library-fold-button');
      rule.setAttribute('aria-hidden', 'true');
      button.type = 'button';
      box.append(rule, button);
      kept = { box, button };
      folds.set(key, kept);
      owners.set(box, kept);
    }
    const x = cells[start].x,
      right = cells[end].x + cells[end].w,
      last = cells[end].item.last === true;
    Object.assign(kept, { key: cells[end].item.key, pile: pile.id });
    kept.button.hidden = !last;
    kept.box.classList.toggle('is-start', right < FOLD_ROOM);
    setVar(kept.box, '--fold-x', px(x));
    setVar(kept.box, '--fold-y', px(line.top + line.height + 2));
    setVar(kept.box, '--fold-w', px(right - x));
    if (last) {
      const words = `Replier les ${pile.count} essais`;
      if (kept.button.textContent !== words) kept.button.textContent = words;
      kept.button.onclick = () => fold(pile, kept.button);
    }
    return kept.box;
  }
  /** (0.6.624) « ▣ 3 »: the tries unfolded in place, after it (the rows laid out again), the focus on it. */
  function unfold(kept) {
    if (!kept.pile || kept.pile.open) return;
    const had = kept.card.contains?.(globalThis.document?.activeElement);
    opened.set(kept.pile.id, kept.key);
    paintGrid({ keep: true, anchor: kept.key });
    if (had) focusKey(kept.key);
    showFold(kept.pile.id);
  }
  /**
   * (0.6.642) The line of a pile just unfolded and its « Replier », brought into sight when they fall under the bottom
   * of the screen: a pile on the last row in sight had its button under the window (y 722 at 1280 × 720). The sheet
   * moves just enough, never so far that its first try leaves the top.
   */
  function showFold(id) {
    const box = scroller(),
      tries = model.filter(item => item.pile?.id === id),
      first = tries[0] && sheet.byKey.get(tries[0].key)?.line,
      end = tries.find(item => item.last === true),
      line = end && sheet.byKey.get(end.key)?.line;
    if (!box || !first || !line) return;
    const top = grid.offsetTop || 0,
      over = top + line.top + line.height + PILE_FOOT - ((box.scrollTop || 0) + (box.clientHeight || 0));
    if (!(over > 0)) return;
    // (Moved by the page, not by the user: the month of the sheet is not said for it.)
    quietUntil = Date.now() + 150;
    box.scrollTop = Math.min((box.scrollTop || 0) + over, top + first.top);
    paintWindow();
  }
  /** « Replier les 3 essais »: one tile again, the favorite or the newest, which takes the focus the button had. */
  function fold(pile, button) {
    const had = globalThis.document?.activeElement === button;
    opened.delete(pile.id);
    paintGrid({ keep: true, anchor: pile.head });
    if (had) focusKey(model.find(item => item.pile?.id === pile.id)?.key ?? pile.head);
  }
  /** A tile out of the page: its thumbnail is no longer waited for. */
  function leave(kept) {
    kept.near = false;
    unwant(kept);
    if (watching) watching.unobserve(kept.card);
  }
  /** The tiles kept out of the page beyond KEPT go, the least recently seen first (never the sound that plays). */
  function trim() {
    let over = cards.size - inPage.size - KEPT;
    if (over <= 0) return;
    for (const [key, kept] of cards) {
      if (over <= 0) break;
      if (inPage.has(key) || kept === ficheOn) continue;
      cards.delete(key);
      leave(kept);
      over--;
    }
  }
  /**
   * The sheet laid out at its width, then put in the page; `keep`: the take at the top of the screen stays there.
   * (0.6.624) `held`: that take instead, while its row is in sight (a pile folded or unfolded stays under the pointer).
   */
  function relayout(keep = false, held = null, spot = null) {
    const box = scroller();
    let anchor = spot;
    if (!anchor && keep && box?.scrollTop > 0) {
      const { top, height } = screenOf(),
        mine = held && sheet.byKey.get(held)?.line,
        line = mine && mine.top + mine.height > top && mine.top < top + height ? mine : sheet.lines[rowAt(top + 0.5)];
      if (line) anchor = { key: line === mine ? held : line.cells[0].item.key, offset: line.top - top };
    }
    sheet = layoutSheet(model, widthOf(), row);
    setVar(grid, '--sheet-height', px(sheet.height));
    const found = anchor && sheet.byKey.get(anchor.key);
    if (found) {
      // (0.6.621) Moved by the page, not by the user: the month of the sheet is not said for it.
      quietUntil = Date.now() + 150;
      // (0.6.830) `spot` (zoomTo): the same part of the height of the take, where it was on the screen.
      box.scrollTop =
        (grid.offsetTop || 0) +
        ('part' in anchor
          ? found.line.top + anchor.part * found.line.height - anchor.at
          : found.line.top - anchor.offset);
    }
    paintWindow(true);
  }
  // (0.6.830) ------------------------------------------------------------- the height of the rows
  // A small cursor at the right of the line above the sheet, without a word (its name in its bubble): from ROW_MIN,
  // many small takes, to ROW_MAX, a few large ones. Ctrl + the wheel anywhere in the Archives does the same, two steps
  // a notch, and the page itself is not zoomed. The take under the pointer stays under it (the same part of its
  // height); with the cursor, the one at the top of the screen stays there. Kept by the browser.
  const zoom = $('library-zoom');
  Object.assign(zoom, { min: String(ROW_MIN), max: String(ROW_MAX), step: String(ROW_STEP) });
  function sayZoom() {
    if (zoom.value !== String(row)) zoom.value = String(row);
    zoom.setAttribute('aria-valuetext', Math.round((row / ROW) * 100) + ' %');
  }
  sayZoom();
  /**
   * The take the sheet keeps in place while its rows change height: the one under `pointer` ({ x, y } from the left of
   * the sheet and the top of what scrolls it), or the first of the row at the top of the screen; `at`: how far under
   * that top, `part`: which part of its height is there. None at the very top of the sheet without a pointer.
   */
  function spotAt(pointer = null) {
    const box = scroller();
    if (!loaded || !box || !sheet.lines.length) return null;
    if (!pointer && !(box.scrollTop > (grid.offsetTop || 0))) return null;
    const at = pointer ? Math.max(0, Math.min(box.clientHeight || 0, pointer.y)) : 0,
      y = (box.scrollTop || 0) - (grid.offsetTop || 0) + at,
      line = sheet.lines[Math.min(sheet.lines.length - 1, rowAt(y))],
      cell =
        (pointer && line.cells.find(item => pointer.x < item.x + item.w + GAP / 2)) ||
        (pointer ? line.cells.at(-1) : line.cells[0]);
    return { key: cell.item.key, at, part: Math.max(0, Math.min(1, (y - line.top) / line.height)) };
  }
  /** The rows `next` px high; `spot` (spotAt): the take that stays where it is on the screen. */
  function zoomTo(next, spot = spotAt()) {
    const to = rowOf(next);
    if (to === row) return sayZoom();
    row = to;
    remember(ZOOM_KEY, row === ROW ? '' : String(row));
    sayZoom();
    hideFiche();
    if (!loaded) {
      waiting = null;
      return paintWaiting();
    }
    // (A bobine: its strip as high as the rows.)
    for (const item of model) if (item.bobine) item.ratio = reelRatio(row);
    relayout(false, null, spot);
  }
  zoom.oninput = () => zoomTo(Number(zoom.value));
  // Ctrl + the wheel: what the notches of one frame add up to, applied once; what is left of a step waits for more.
  // The take under the pointer at the first notch is the one kept under it for all the notches that follow while the
  // pointer stays there (a row laid out again puts another take under it: notch after notch, the first would drift).
  const wheel = { sum: 0, pointer: null, frame: 0, spot: null, where: '', when: 0 };
  function wheeled() {
    wheel.frame = 0;
    const steps = Math.trunc(wheel.sum / WHEEL_STEP);
    if (!steps) return;
    wheel.sum -= steps * WHEEL_STEP;
    const next = rowOf(row - steps * ROW_STEP);
    // (At an end, nothing waits: the first notch back counts.)
    if (next === row) wheel.sum = 0;
    const where = wheel.pointer ? wheel.pointer.x + ' ' + wheel.pointer.y : '',
      now = Date.now(),
      same = wheel.spot && where === wheel.where && now - wheel.when < WHEEL_HOLD && sheet.byKey.has(wheel.spot.key);
    if (!same) wheel.spot = spotAt(wheel.pointer);
    Object.assign(wheel, { where, when: now });
    zoomTo(next, wheel.spot);
  }
  $('library-view').addEventListener?.(
    'wheel',
    event => {
      if (!event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault?.();
      const box = scroller(),
        inside = box?.contains?.(event.target),
        frame = inside ? box.getBoundingClientRect?.() : null,
        sheetBox = frame ? grid.getBoundingClientRect?.() : null;
      wheel.sum += (event.deltaY || 0) * (event.deltaMode === 1 ? 33 : 1);
      wheel.pointer =
        frame && sheetBox
          ? { x: Math.round(event.clientX - sheetBox.left), y: Math.round(event.clientY - frame.top) }
          : null;
      if (wheel.frame) return;
      if (globalThis.requestAnimationFrame) wheel.frame = requestAnimationFrame(wheeled);
      else wheeled();
    },
    { passive: false },
  );
  /**
   * Another size (the window, the page shown, its bar): laid out again before the page is drawn (a ResizeObserver is
   * told after the layout, before the drawing), never a frame at the width of before.
   */
  function resized() {
    if (!loaded) return paintWaiting();
    const width = grid.clientWidth;
    if (width && Math.abs(width - sheet.width) > 0.5) relayout(true);
    else paintWindow();
  }
  // (0.6.621) ----------------------------------------------------- the month beside the handle of the bar
  // While the sheet scrolls (the wheel, the keys, the handle of its bar dragged), a small label follows the handle at
  // the right: the month and the year of the first row in sight (« NOV. 2026 »), in mono on a little glass. It fades
  // WHEN_MS after the sheet stops (moodix.css), and never takes room in the page.
  const when = $('library-when');
  let whenTimer = 0,
    quietUntil = 0;
  function sayWhen() {
    const box = scroller();
    if (!loaded || !box || !sheet.lines.length || !(box.scrollHeight > box.clientHeight + 1)) return hideWhen();
    const { top } = screenOf(),
      first = sheet.lines[rowAt(top + 0.5)],
      words = monthOf(first?.cells[0]?.item.date);
    if (!words) return hideWhen();
    if (when.textContent !== words) when.textContent = words;
    // The middle of the handle: as long against the bar as the screen is against the sheet (24 px at least).
    const room = box.clientHeight,
      whole = box.scrollHeight,
      handle = Math.max(24, (room * room) / whole),
      along = (Math.min(box.scrollTop, whole - room) / Math.max(1, whole - room)) * (room - handle) + handle / 2;
    setVar(when, '--when-y', px((box.offsetTop || 0) + along));
    setVar(when, '--when-bar', px(Math.max(0, (box.offsetWidth || 0) - (box.clientWidth || 0))));
    when.classList.add('is-shown');
    clearTimeout(whenTimer);
    whenTimer = setTimeout(hideWhen, WHEN_MS);
  }
  function hideWhen() {
    clearTimeout(whenTimer);
    when.classList.remove('is-shown');
  }
  // Scrolled: the rows in the page follow (a scroll is said once a frame, before it is drawn), and the month.
  scroller()?.addEventListener?.(
    'scroll',
    () => {
      // (0.6.622) The fiche of a take goes as the sheet moves under the pointer.
      hideFiche();
      paintWindow();
      if (Date.now() >= quietUntil) sayWhen();
    },
    { passive: true },
  );
  if (globalThis.ResizeObserver) {
    const sizes = new ResizeObserver(resized);
    sizes.observe(grid);
    if (scroller()) sizes.observe(scroller());
  }
  // The tile that has the focus stays in the page, wherever the sheet is scrolled to.
  grid.addEventListener?.('focusin', event => {
    for (let element = event.target; element && element !== grid; element = element.parentElement)
      if (owners.has(element)) return void (focused = owners.get(element).key ?? null);
  });
  grid.addEventListener?.('focusout', event => {
    if (!grid.contains?.(event.relatedTarget)) focused = null;
  });
  /** (0.6.598) The sheet while the creations are read: empty tiles under the grain, as many as fill the screen. */
  function paintWaiting() {
    const width = widthOf(),
      { height } = screenOf();
    if (!waiting || waiting.width !== width) {
      // (0.6.830) At the height of the rows as they are (the smallest: more of them fill the screen).
      const many = Array.from({ length: Math.ceil((4 * ROW * ROW) / (row * row)) }, () => WAITING).flat(),
        items = many.map((ratio, at) => ({ key: 'waiting-' + at, ratio })),
        lines = justify(items, width, { row }).lines.filter(line => line.top < Math.max(height, HEIGHT)),
        tiles = [];
      // (0.6.621) Its tiles in the sheet itself, as the takes will be, kept from the eyes of a screen reader.
      for (const line of lines)
        for (const cell of line.cells) {
          const card = node('article', 'library-tile is-waiting');
          card.setAttribute('aria-hidden', 'true');
          card.append(node('span', 'library-pick'));
          [cell.x, line.top, cell.w, line.height].forEach((value, n) => setVar(card, TILE[n], px(value)));
          tiles.push(card);
        }
      const last = lines.at(-1);
      waiting = { width, tiles, height: last ? last.top + last.height : 0 };
    }
    grid.setAttribute('aria-busy', 'true');
    setVar(grid, '--sheet-height', px(waiting.height));
    put(grid, waiting.tiles);
  }

  // (0.6.598) --------------------------------------------------- the thumbnails the sheet lacks
  // Those of the tiles on screen or nearly (half a screen above and under it), seen by an IntersectionObserver, made
  // from their file (thumbnail), MAKING at a time; a tile that leaves before its turn is no longer waited for. A
  // thumbnail found black (healThumbnail) waits its turn the same way.
  const queue = [],
    working = new Set();
  let watching = null;
  function watcher() {
    if (watching || !globalThis.IntersectionObserver) return watching;
    watching = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          const kept = owners.get(entry.target);
          if (!kept) continue;
          kept.near = entry.isIntersecting;
          if (entry.isIntersecting) want(kept, 'make');
          else unwant(kept);
        }
      },
      { root: scroller(), rootMargin: '50% 0px' },
    );
    return watching;
  }
  function want(kept, job) {
    if (job === 'make' && !kept.lacks) return;
    if (working.has(kept) || queue.some(item => item.kept === kept)) return;
    queue.push({ kept, job });
    pump();
  }
  function unwant(kept) {
    const at = queue.findIndex(item => item.kept === kept);
    if (at >= 0) queue.splice(at, 1);
  }
  function pump() {
    while (working.size < MAKING && queue.length) {
      const { kept, job } = queue.shift();
      working.add(kept);
      void make(kept, job)
        .catch(() => {})
        .finally(() => {
          working.delete(kept);
          pump();
        });
    }
  }
  async function make(kept, job) {
    // (0.6.622) A sound: its wave, read by the server from its file.
    if (kept.media === 'audio') return readWave(kept);
    const record = kept.record,
      at = record.outputIndex ?? 0;
    if (job === 'heal') {
      await healThumbnail(api, record, at, kept.picture);
      kept.src = outputOf(record).thumbUrl ?? kept.src;
      return tint(kept, outputOf(record).colors);
    }
    const url = await thumbnail(api, record, at);
    if (!url) return;
    watching?.unobserve(kept.card);
    tint(kept, outputOf(record).colors);
    show(kept, url);
  }
  // The page shown again: the thumbnails of the tiles on screen, which a hidden page could not make.
  globalThis.document?.addEventListener?.('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    for (const kept of inPage.values()) if (kept.near && kept.lacks) want(kept, 'make');
  });

  // (0.6.623) ------------------------------------------------------------- the choice of several takes
  // A take is chosen by a click on its number (« Choisir la prise 147 »), by Ctrl + clic on it, by Maj + clic (every
  // take between the last chosen and this one, in the order of the sheet), or by the box above the sheet (every take
  // shown). As soon as one is, the number of every take becomes a box, a simple click on a take chooses it or lets it
  // go instead of opening it, no fiche comes, and the bar at the foot of the page acts on those chosen; when none is
  // any more, the choice ends. Échap lets go of all and Ctrl + A chooses all, only while the sheet has the focus. A
  // bobine is not a take: it is never chosen. Those no longer shown (another filter) are let go. (0.6.624) A pile
  // folded stands for all its tries: chosen, they all are (« 3 prises choisies »).
  const chosen = new Set();
  // The takes of the tile chosen last (a pile folded: all its tries), where Maj + clic starts from.
  let anchor = null;
  const choosing = () => chosen.size > 0;
  /** The takes of a tile of the sheet: the tries of a pile folded, else its own. */
  const takesOf = item => item.members ?? [item.record];
  /** The keys of the takes shown, in the order of the sheet. */
  const shownKeys = () => model.flatMap(item => (item.record ? takesOf(item).map(keyOf) : []));
  /** The takes chosen, in the order of the sheet. */
  const chosenRecords = () =>
    model.flatMap(item => (item.record ? takesOf(item) : [])).filter(record => chosen.has(keyOf(record)));
  function setChosen(keys, on) {
    for (const key of keys) {
      if (on) chosen.add(key);
      else chosen.delete(key);
    }
    if (!chosen.size) anchor = null;
    sayChoice();
  }
  function toggle(kept) {
    const keys = kept.members ?? [kept.key],
      on = !keys.every(key => chosen.has(key));
    if (on) anchor = keys;
    setChosen(keys, on);
  }
  /** Maj + clic: every take from the last chosen to this one, in the order of the sheet (it alone without one). */
  function stretch(kept) {
    const keys = shownKeys(),
      mine = kept.members ?? [kept.key],
      ends = [...(anchor ?? []), ...mine].map(key => keys.indexOf(key)).filter(at => at >= 0);
    if (!anchor?.some(key => keys.includes(key)) || !mine.some(key => keys.includes(key))) return toggle(kept);
    anchor = mine;
    setChosen(keys.slice(Math.min(...ends), Math.max(...ends) + 1), true);
  }
  const chooseAll = () => setChosen(shownKeys(), true);
  const letGo = () => setChosen([...chosen], false);
  /** A tile chosen or not: its label in lilac, its tick, its lilac filet (moodix.css, `.is-chosen`). */
  function paintChosen(kept) {
    if (!kept.number) return;
    const on = (kept.members ?? [kept.key]).every(key => chosen.has(key));
    if (kept.on === on) return;
    kept.on = on;
    kept.card.classList.toggle('is-chosen', on);
    kept.number.setAttribute('aria-pressed', String(on));
  }
  /** What the page shows of the choice: the boxes, the tiles chosen, the box above the sheet, the bar at the foot. */
  function sayChoice() {
    grid.classList.toggle('is-choosing', choosing());
    for (const kept of inPage.values()) paintChosen(kept);
    if (choosing()) hideFiche();
    const keys = shownKeys(),
      some = keys.reduce((count, key) => count + (chosen.has(key) ? 1 : 0), 0);
    allBox.setAttribute('aria-checked', some === 0 ? 'false' : some === keys.length ? 'true' : 'mixed');
    allBox.setAttribute('aria-disabled', String(!keys.length));
    paintBar();
  }
  /** Those no longer shown let go (another filter, a take gone): never acted on unseen. */
  function keepShown() {
    const shownNow = new Set(shownKeys());
    for (const key of [...chosen]) if (!shownNow.has(key)) chosen.delete(key);
    if (anchor && !anchor.some(key => shownNow.has(key))) anchor = null;
    sayChoice();
  }
  // The box above the sheet: every take shown chosen, or none if one is.
  const allBox = $('library-all');
  allBox.onclick = () => {
    if (allBox.getAttribute('aria-disabled') === 'true') return;
    if (choosing()) letGo();
    else chooseAll();
  };
  // Échap and Ctrl + A while the sheet has the focus (a take, or the sheet itself): never anywhere else.
  scroller()?.addEventListener?.('keydown', event => {
    if (event.key === 'Escape' && choosing()) {
      event.preventDefault?.();
      event.stopPropagation?.();
      letGo();
    } else if ((event.ctrlKey || event.metaKey) && !event.altKey && /^a$/i.test(event.key ?? '')) {
      event.preventDefault?.();
      chooseAll();
    }
  });

  // (0.6.623) ---------------------------------------------------------------- the bar of the choice
  // At the foot of the page, in its middle, in opaque glass: « 4 prises choisies », Télécharger · Mettre dans une
  // bobine · Favoris · Je n’aime pas · Supprimer, each its icon and its name, then a × that lets go of all. What
  // cannot be done is greyed, why under the pointer.
  const bar = $('library-bar'),
    barCount = node('span', 'library-bar-count'),
    acts = {};
  {
    const act = (id, glyph, words, run) => {
      const button = node('button', 'library-act');
      button.type = 'button';
      button.append(icon(glyph), node('span', '', words));
      button.onclick = () => {
        if (button.getAttribute('aria-disabled') === 'true') return void notice(button.dataset.tip || words);
        run();
      };
      return (acts[id] = button);
    };
    const rule = () => {
      const line = node('span', 'library-bar-rule');
      line.setAttribute('aria-hidden', 'true');
      return line;
    };
    const close = node('button', 'library-act is-close');
    close.type = 'button';
    close.append(icon('close'));
    close.setAttribute('aria-label', 'Tout désélectionner');
    close.dataset.tip = 'Tout désélectionner (Échap)';
    close.onclick = () => letGo();
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Prises choisies');
    barCount.setAttribute('role', 'status');
    bar.append(
      barCount,
      rule(),
      act('download', 'download', 'Télécharger', () => void download(chosenRecords())),
      act('bobine', 'reel', 'Mettre dans une bobine', () => void toBobine?.(chosenRecords())),
      act('favorite', 'star', 'Favoris', () => void markAll('favorite')),
      act('dislike', 'dislike', 'Je n’aime pas', () => void markAll('dislike')),
      act('remove', 'trash', 'Supprimer', () => askRemove()),
      rule(),
      close,
    );
    bar.hidden = true;
  }
  /** Greyed with why (a reason under the pointer, still reached by the keys), or not. */
  function held(button, why) {
    button.setAttribute('aria-disabled', String(Boolean(why)));
    if (why) button.dataset.tip = why;
    else delete button.dataset.tip;
  }
  function paintBar() {
    const records = chosenRecords();
    bar.hidden = !records.length;
    if (!records.length) return unaskAll();
    barCount.textContent = records.length + (records.length > 1 ? ' prises choisies' : ' prise choisie');
    const files = records.some(record => outputOf(record).originalUrl);
    held(acts.download, files ? '' : 'Ces prises n’ont pas leur fichier ici.');
    const places = new Set(records.map(record => record.projectId || 'inbox'));
    held(
      acts.bobine,
      !toBobine
        ? 'Les bobines ne sont pas disponibles ici.'
        : places.size > 1
          ? 'Choisissez des prises d’un seul projet.'
          : records.every(record => mediaOf(record) === 'object')
            ? 'Un objet 3D ne va pas sur une bobine.'
            : '',
    );
    acts.favorite.setAttribute('aria-pressed', String(records.every(record => outputOf(record).favorite === true)));
    acts.dislike.setAttribute('aria-pressed', String(records.every(record => outputOf(record).opinion === 'dislike')));
    held(acts.remove, busy() || '');
  }
  /**
   * « Télécharger »: one take, its file; several, one ZIP of their files made by the server (POST /api/takes/zip), with
   * the browser's own download in both cases.
   */
  async function download(records) {
    const files = records.filter(record => outputOf(record).originalUrl);
    if (!files.length) return;
    try {
      if (files.length === 1) {
        const output = outputOf(files[0]);
        return save(output.originalUrl, output.source?.filename ?? '');
      }
      const asked = files.map(record => ({
          conversationId: record.conversationId,
          id: record.id,
          index: record.outputIndex ?? 0,
        })),
        { url, name } = await (await api('takes/zip', { takes: asked })).json();
      save(url, name);
    } catch (error) {
      notice(error.message);
    }
  }
  function save(url, name) {
    const link = node('a');
    link.href = url;
    link.download = name;
    link.click?.();
  }
  /**
   * « Favoris » and « Je n'aime pas » on the takes chosen: set on all of them, or taken from all of them when they all
   * have it already; kept with each take as the star of a tile is. A refusal is said, the sheet read again.
   */
  async function markAll(kind) {
    const records = chosenRecords(),
      all = records.every(record =>
        kind === 'favorite' ? outputOf(record).favorite === true : outputOf(record).opinion === 'dislike',
      ),
      change = kind === 'favorite' ? { favorite: !all } : { opinion: all ? null : 'dislike' };
    // (0.6.841) Said to the other places that show these takes (the Prises of the Studio); drawn here once for all.
    own = true;
    for (const record of records) {
      marked(outputOf(record), change);
      saidMark(record, record.outputIndex ?? 0, change);
    }
    own = false;
    for (const kept of inPage.values()) paintMarks(kept);
    // (0.6.624) A pile shows its favorite, else its newest; (0.6.625) the numbers of AVIS, the takes « Je n'aime pas »
    // out of « Tout »: the sheet drawn again.
    paintGrid({ keep: true });
    paintBar();
    try {
      for (const record of records)
        await api('gallery/mark', {
          conversationId: record.conversationId,
          id: record.id,
          index: record.outputIndex ?? 0,
          ...change,
        });
    } catch (error) {
      notice(error.message);
      await refresh();
    }
  }
  /** « Supprimer »: asked above the bar first, how many takes go, the bobines that use them; ✕ or Échap keep them. */
  let askingAll = null;
  function askRemove() {
    const records = chosenRecords(),
      why = busy();
    if (!records.length) return;
    if (why) return void notice(why);
    unaskAll();
    const montages = [...new Set(records.flatMap(record => outputOf(record).montages ?? []))],
      question = deleteQuestion({
        node,
        icon,
        record: { outputs: records.map(record => outputOf(record)), montages },
        media: mediaOf(records[0]),
        many: records.length > 1,
        onKeep: () => {
          unaskAll();
          acts.remove.focus?.();
        },
        onDelete: () => void eraseAll(records),
      });
    askingAll = question;
    bar.append(question);
    question.querySelector?.('.studio-confirm-no')?.focus?.();
  }
  function unaskAll() {
    askingAll?.remove?.();
    askingAll = null;
  }
  /** The takes chosen leave their conversations (the Studio's own deletion); the take after them has the focus. */
  async function eraseAll(records) {
    unaskAll();
    const keys = shownKeys(),
      at = Math.min(...records.map(record => keys.indexOf(keyOf(record))).filter(index => index >= 0));
    const gone = removeAll ? await removeAll(records) : await removeEach(records);
    for (const record of gone) chosen.delete(keyOf(record));
    await refresh();
    // (0.6.624) A tile of the sheet (a pile folded: the one in sight).
    const tiles = model.filter(item => item.record),
      next = tiles.find(item => keys.indexOf(item.key) >= at) ?? tiles.at(-1);
    if (next) focusKey(next.key);
  }
  /** Without the Studio's deletion of several takes: one after the other. */
  async function removeEach(records) {
    const gone = [];
    for (const record of records) if (await remove?.(record)) gone.push(record);
    return gone;
  }
  /**
   * The contact sheet: (0.6.621) one sheet by date, the newest at the top left, the bobines among the takes at the date
   * they were put there; no title of a day, of a project nor of a conversation. (0.6.624) The tries of a pile at the
   * place of the newest: folded, one tile (its favorite, else its newest); unfolded, that one then the others, newest
   * first. `anchor`: the take that stays where it is on the screen (relayout).
   */
  function paintGrid({ keep = false, anchor: held = null } = {}) {
    drawn++;
    const empty = $('library-empty');
    if (!loaded) {
      // (0.6.598) Nothing is said until the creations are there: they may be many.
      $('library-total').textContent = '';
      $('library-shown').hidden = true;
      empty.hidden = true;
      empty.replaceChildren();
      return paintWaiting();
    }
    grid.setAttribute('aria-busy', 'false');
    const words = search.value.trim(),
      titles = words ? new Map((state.historyItems || []).map(item => [item.id, String(item.title ?? '')])) : null,
      // (0.6.625) The search finds a take by the name of its conversation too.
      found = record =>
        !words ||
        takeFound(
          titles.has(record.conversationId)
            ? { ...record, workflowName: `${record.workflowName ?? ''} ${titles.get(record.conversationId)}` }
            : record,
          words,
        ),
      onlyReels = filter.kinds?.size === 1 && filter.kinds.has('bobine'),
      counts = Object.fromEntries([...SECTION_IDS, 'conversations'].map(id => [id, new Map()])),
      // (0.6.625) Shown: what passes every section. It adds to the number of a line when it passes all the other
      // sections (a project: its takes; its bobines when only they are asked).
      // (0.6.870) `talk`: the conversation of a take (none for a bobine). A project narrowed to some of its
      // conversations passes with theirs alone; each of them counts as its project does.
      tally = (facets, take, talk = null) => {
        let missed = null;
        for (const id of SECTION_IDS)
          if (
            !passes(id, filter[id], facets[id]) ||
            (id === 'projects' && narrowed.has(facets.projects) && !filter.conversations.has(talk))
          ) {
            if (missed) return false;
            missed = id;
          }
        for (const id of SECTION_IDS) {
          if ((missed && missed !== id) || (id === 'projects' && take === onlyReels)) continue;
          // (0.6.830) A take counts in each line of AVIS it has the mark of.
          for (const value of id === 'opinions' ? facets[id] : [facets[id]])
            if (value) counts[id].set(value, (counts[id].get(value) ?? 0) + 1);
          if (id === 'projects' && talk) counts.conversations.set(talk, (counts.conversations.get(talk) ?? 0) + 1);
        }
        return !missed;
      };
    shown = runs.filter(record => found(record) && tally({ ...facetsOf(record), roles: roleOf(record) }, true, record.conversationId));
    // (0.6.154) The bobines among the takes, at the date they were put in the Archives.
    const reels = bobines.filter(
        bobine => (!words || reelNameFound(bobine.name, words)) && tally(reelFacets(bobine), false),
      ),
      dated = [
        ...shown.map(record => ({ at: record.createdAt ?? '', record })),
        ...reels.map(bobine => ({ at: bobine.archived.at, bobine })),
      ];
    if (reels.length) dated.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    // (0.6.624) The tries shown of each pile, in the order of the sheet.
    const tries = new Map();
    for (const record of shown) {
      const pile = piles.get(takeId(record));
      if (!pile) continue;
      const list = tries.get(pile);
      if (list) list.push(record);
      else tries.set(pile, [record]);
    }
    const itemOf = (record, at) => {
      const media = mediaOf(record);
      return { key: keyOf(record), record, date: at, ratio: media === 'audio' ? SOUND : ratioOf(record, media) };
    };
    model = [];
    for (const { at, record, bobine } of dated) {
      if (bobine) {
        model.push({ key: reelKey(bobine), bobine, date: at, ratio: reelRatio(row) });
        continue;
      }
      const id = piles.get(takeId(record)),
        list = id ? tries.get(id) : null;
      if (!list || list.length < 2) {
        model.push(itemOf(record, at));
        continue;
      }
      // Laid with the newest of its tries; the others are in it.
      if (list[0] !== record) continue;
      // Its favorite, else its newest; (0.6.625) unfolded, the one it showed first, as long as it is there.
      const first = opened.has(id) ? list.find(take => keyOf(take) === opened.get(id)) : null,
        head = first ?? list.find(take => outputOf(take).favorite === true) ?? list[0],
        members = [head, ...list.filter(take => take !== head)],
        pile = { id, count: members.length, open: opened.has(id), head: keyOf(head) };
      if (!pile.open) model.push({ ...itemOf(head, at), pile, members });
      else
        members.forEach((take, n) =>
          model.push({
            ...itemOf(take, at),
            pile,
            foot: PILE_FOOT,
            ...(n === members.length - 1 ? { last: true } : {}),
          }),
        );
    }
    // The lines of the piles folded since go.
    for (const [key, kept] of folds) if (!opened.has(kept.pile)) folds.delete(key);
    relayout(keep, held);
    const order = projectOrder();
    paintTotal(shown.length, reels.length, order);
    paintPanel(counts, order);
    // (0.6.623) The takes chosen that are no longer shown let go.
    keepShown();
    empty.hidden = dated.length > 0;
    if (dated.length) return empty.replaceChildren();
    if (!failed && words) {
      empty.replaceChildren(node('p', 'library-note', `Aucune création ne correspond à « ${words} ».`));
      return;
    }
    // A project with nothing in it (capture 39): its sentence, and one way to begin. (0.6.625) One project chosen,
    // nothing else.
    const one = filter.projects?.size === 1 ? [...filter.projects][0] : null;
    if (!failed && one && SECTION_IDS.every(id => id === 'projects' || !filter[id])) {
      empty.replaceChildren(
        node('p', 'library-empty-title', 'Rien dans ce projet pour l’instant.'),
        node('p', 'library-empty-text', 'Les images, les vidéos et les sons faits dans ce projet arrivent ici, la dernière en haut à gauche.'),
      );
      const begin = node('button', 'library-door');
      begin.type = 'button';
      begin.append(icon('plus'), node('span', '', 'Nouvelle conversation'));
      begin.setAttribute('aria-label', 'Nouvelle conversation dans ' + projectName(one));
      begin.onclick = () => newConversation(one);
      empty.append(begin);
      return;
    }
    empty.replaceChildren(
      node(
        'p',
        'library-note',
        failed
          ? 'Archives illisibles : ' + failed
          : onlyReels
            ? 'Aucune bobine ici : « Enregistrer », dans la Bobine, en range une dans les Archives.'
            : runs.length || bobines.length
              ? 'Aucune prise avec ces filtres.'
              : 'Aucune création pour l’instant. Les images, vidéos et sons faits dans le Studio ou dans un chat ' +
                'arrivent ici.',
      ),
    );
  }
  /** The sheet and the panel drawn again; a project deleted leaves the filter (none left: every project again). */
  function render({ keep = true } = {}) {
    let gone = false;
    if (filter.projects) {
      const known = new Set(['inbox', ...projects().map(project => project.id)]);
      for (const id of [...filter.projects])
        if (!known.has(id)) {
          filter.projects.delete(id);
          gone = true;
        }
      if (!filter.projects.size) filter.projects = null;
    }
    dropTalks();
    paintGrid({ keep });
    if (gone) onFilter(summary());
  }
  /**
   * (0.6.625) Another filter: the sheet from its top again (the newest first), a question left open not found later
   * on takes that come back.
   */
  function changed() {
    unaskAll();
    const box = scroller();
    if (box) box.scrollTop = 0;
    render({ keep: false });
    onFilter(summary());
  }
  /** The creations again, from the server (every conversation, and the one open if not saved yet). */
  async function refresh() {
    const asked = ++version,
      open = state.conversationId
        ? `&conversation=${encodeURIComponent(state.conversationId)}&project=${encodeURIComponent(state.projectId || 'inbox')}`
        : '';
    try {
      const result = await (await api('library?images=0' + open)).json();
      if (asked !== version) return;
      runs = byTake(result.runs ?? []);
      bobines = (result.bobines ?? []).filter(bobine => bobine?.archived);
      failed = '';
    } catch (error) {
      if (asked !== version) return;
      runs = [];
      bobines = [];
      failed = error.message;
    }
    loaded = true;
    // (0.6.870) The conversations of the takes read (the newest take first: so are they).
    talks = new Map();
    talksIn = new Map();
    for (const record of runs) {
      const id = record.conversationId,
        project = record.projectId || 'inbox';
      if (!id || talks.has(id)) continue;
      talks.set(id, { project, record });
      if (talksIn.has(project)) talksIn.get(project).push(id);
      else talksIn.set(project, [id]);
    }
    // (0.6.624) The piles of all the takes read; those unfolded that are no more forgotten.
    piles = pilesOf(runs);
    const still = new Set(piles.values());
    for (const id of [...opened.keys()]) if (!still.has(id)) opened.delete(id);
    // Only the tiles of these creations are kept.
    const keys = new Set([...runs.map(keyOf), ...bobines.map(reelKey)]);
    for (const [key, kept] of [...cards])
      if (!keys.has(key)) {
        cards.delete(key);
        leave(kept);
      }
    render();
  }
  return {
    /** Reopen the current selection, or start a fresh view of an explicitly requested project. */
    async show({ project } = {}) {
      unaskAll();
      if (project !== undefined) {
        // (0.6.830) AVIS stays as it was left: it is remembered, the other sections are not.
        for (const id of SECTION_IDS) if (id !== 'opinions') filter[id] = null;
        dropTalks();
        if (project !== 'all') filter.projects = new Set([project]);
      }
      render({ keep: false });
      // The page knows at once the project shown (the logo opens a chat in it).
      onFilter(summary());
      await refresh();
    },
    refresh,
    render: () => render(),
    /** (0.6.625) The filters as they are: each section null (« Tout ») or what is chosen in it; the words searched. */
    filter: () => ({
      ...Object.fromEntries(SECTION_IDS.map(id => [id, filter[id] ? [...filter[id]] : null])),
      // (0.6.870) The conversations chosen, when there are.
      ...(filter.conversations ? { conversations: [...filter.conversations] } : {}),
      words: search.value.trim(),
    }),
    /** (0.6.625) Sections set at once, as the panel would (`{ kinds: ['video'], projects: null }`). */
    choose(change) {
      for (const id of SECTION_IDS) if (id in change) filter[id] = change[id]?.length ? new Set(change[id]) : null;
      changed();
    },
    /** (0.6.830) The height of the rows of the sheet, in px; `zoom(px)` sets it as the cursor would. */
    row: () => row,
    zoom: next => zoomTo(next),
    /** Leaving the Pellicule: the sound that plays stops. */
    hush,
    /**
     * (0.6.907) The Distribution of a project changed, or is read: the tiles in the page say whose image they are.
     * (0.6.920) The sheet too, as DISTRIBUTION counts and filters them.
     */
    castChanged() {
      if (castOf) for (const kept of inPage.values()) if (kept.record) castKind(kept, castOf(kept.record), { icon });
      render();
    },
  };
}
