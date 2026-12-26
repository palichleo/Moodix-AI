/** Les Archives sans la page : les sortes de prises, les piles des essais d’une même demande, les rangées justifiées. */
import { takeSeconds } from '../take-length.mjs';
import { OBJECT_KIND } from '../objects.mjs';
import { nearestFormat } from '../formats.mjs';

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
export const SECTIONS = [
  { id: 'kinds', title: 'Type' },
  { id: 'roles', title: 'Distribution' },
  { id: 'opinions', title: 'Avis' },
  { id: 'formats', title: 'Format' },
  { id: 'projects', title: 'Projets' },
];
export const SECTION_IDS = SECTIONS.map(section => section.id);
/**
 * (0.6.870) The conversations shown under a project chosen: (0.6.871, « uniquement les 3 dernières ») the three with the
 * newest takes; the others in their window, opened by three dots. (21/12, Léo : « un début des conversations et 3 petits
 * points pour afficher les autres » : back from before the pastille.)
 */
export const TALKS = 3;
// How long they take to unfold (prises/archives.css, .library-talks), and a little more.
export const UNFOLD_MS = 240;
// (0.6.894, Léo le 13/12) The projects and their conversations were chosen in the pastille of the bar. (21/12, les
// onglets en haut, décision 13) The pastille is gone: PROJETS is back in the panel, as TYPE and AVIS; a conversation is
// no longer chosen alone.
export const PANEL = SECTIONS;
// (0.6.198) What a take is, as its filter says it (« Vidéos »): « Vidéo », no longer « Clip ».
export const NAMES = { image: 'Image', video: 'Vidéo', audio: 'Son', object: OBJECT_KIND };
/**
 * (0.6.621) The height of a row of the sheet, the room between two takes of a row and between two rows; how far a row
 * that goes from one edge to the other may be from ROW (± 15 %). A take is as wide as its format makes it.
 */
export const ROW = 160;
export const GAP = 6;
export const LINE_GAP = 6;
export const SLACK = 0.15;
/**
 * (0.6.830, « j'aimerais bien qu'on puisse zoomer dans les archives ») The height of a row as the cursor above the
 * sheet sets it, from many small takes to a few large ones, by steps of ROW_STEP; a notch of the wheel with Ctrl, two
 * steps. Kept by the browser (ZOOM_KEY). (0.6.936, Léo le 15/12 : « la taille la plus petite, rehaussée ») From the
 * height the sheet has at first: at ROW_MIN a take in 9:16 is 76 px wide in a row 15 % lower.
 */
export const ROW_MIN = 160;
export const ROW_MAX = 320;
export const ROW_STEP = 8;
export const ZOOM_KEY = 'axolithe.archives.zoom';
export const WHEEL_STEP = 50;
// The notches of one turn of the wheel: less than this many ms apart, the pointer still.
export const WHEEL_HOLD = 1500;
/** (0.6.830) The height of a row from what was kept or asked: a step between ROW_MIN and ROW_MAX, ROW without one. */
export function rowOf(value) {
  const asked = Number(value);
  if (!Number.isFinite(asked) || !(asked > 0)) return ROW;
  return Math.max(ROW_MIN, Math.min(ROW_MAX, Math.round(asked / ROW_STEP) * ROW_STEP));
}
/**
 * (0.6.830) What is written over a take needs room: no take is laid narrower than NARROWEST px at the height of its
 * row (a strip of 1:4 is cut by its tile), none lower than LOWEST px alone in its row (a panorama of 12:1). The
 * formats of Axolithe, from 9:16 to 21:9, never are. Under COLUMN px wide, its marks are laid in a column
 * (`is-column`); under SLIM or FLAT, what is left of a row the sheet nearly never makes, only its number (`is-slim`).
 * These are classes given with the place of a tile: nothing asks its size of the page as it scrolls. (0.6.936) A sound
 * is never small here any more (`is-small`, in the Studio): its tile is square, 136 px at the least.
 */
export const NARROWEST = 64;
export const LOWEST = 96;
// (0.6.841) These sizes are those of the tile of a take, the same in the Studio (take-tile.mjs).
/** (0.6.622) A sound: a square tile (its wave and its bars: take-tile.mjs). */
export const SOUND = 1;
/** (0.6.622) The fiche of a take: half a second under the pointer, 320 px wide. */
export const FICHE_MS = 500;
export const FICHE = 320;
/**
 * (0.6.624, maquette « Une pile ouverte ») Under a row that holds tries of a pile unfolded: room for their fine line
 * and « Replier les 3 essais » (20 px high, 2 px under the row). A line shorter than FOLD_ROOM has its button at its
 * left.
 */
export const PILE_FOOT = 22;
export const FOLD_ROOM = 170;
/** (0.6.621) How long the month of the sheet stays beside the handle of its bar once it stops scrolling. */
export const WHEN_MS = 800;
/** (0.6.598) How many screens of the sheet are in the page above and under the one shown. */
export const AROUND = 2;
/** Ce que l'écran parcourt, en hauteurs d'écran, avant que les rangées de la page le suivent : une ou deux à la fois. Un
 * écran entier d'un coup coûtait 34 ms de styles (mille prises, mesuré). */
export const STEP = 0.25;
/** (0.6.598) The tiles kept out of the page, the last seen, for them not to be made again when they come back. */
export const KEPT = 400;
/** (0.6.598) The thumbnails the sheet makes at a time, from the files of the takes on screen. */
export const MAKING = 2;
/** (0.6.598) The size of the sheet until it can be measured (a page that does not lay out). */
export const WIDTH = 1180;
export const HEIGHT = 720;
/** (0.6.598) The formats of the tiles of a sheet that waits for the creations. */
export const WAITING = [1, 16 / 9, 9 / 16, 16 / 9, 4 / 3, 1, 16 / 9, 3 / 4, 16 / 9, 1, 9 / 16, 16 / 9];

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
/**
 * (0.6.625) A bobine kept in the Archives, as the panel reads it: no opinion, its format. It is of no project: under each of those
 * whose takes it shows (`projects`).
 */
export const reelFacets = (bobine, projects = []) => ({
  kinds: 'bobine',
  roles: '',
  opinions: [],
  formats: bobine.format ?? '',
  projects,
});
/** (0.6.625) Whether `value` passes the section `id` as `chosen` says (null: « Tout »; AVIS: opinionShown). */
export const passes = (id, chosen, value) =>
  id === 'opinions' ? opinionShown(chosen, value) : chosen ? [value].flat().some(one => chosen.has(one)) : true;

/**
 * (0.6.596) The file a tile shows: a run of several takes (a batch) is shown take by take, each with its place in
 * the run (`outputIndex`, refresh). Only the first was shown, « 1 prise » for two, the second never opened.
 */
export const outputOf = record => record.outputs?.[record.outputIndex ?? 0] ?? {};
/** The runs of the server, a batch as one entry per take. */
export const byTake = runs =>
  runs.flatMap(record =>
    (record.outputs ?? []).flatMap((output, outputIndex) =>
      output.gone || output.removed ? [] : [record.outputs.length === 1 ? record : { ...record, outputIndex }]),
  );
/** (0.6.624) A take, wherever it is: its conversation, its run, its place in the run. */
export const takeId = record => `${record.conversationId}/${record.id}/${record.outputIndex ?? 0}`;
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
export const secondsOf = takeSeconds;
/** The shape of a creation, width over height: its file, its settings, or that of its kind. */
export const ratioOf = (record, media) => {
  const output = outputOf(record),
    width = output.width ?? record.parameters?.width,
    height = output.height ?? record.parameters?.height;
  if (width > 0 && height > 0) return width / height;
  return media === 'video' ? 16 / 9 : 1;
};
// (0.6.598) One way of writing a date, made once: `toLocaleDateString` made one at each call, 32 µs each, nine
// tenths of the time the sheet took at 10 000 takes.
export const DAY_MONTH = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
export const DAY_MONTH_YEAR = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
export const dateOf = value => {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date : null;
};
export function shortDate(value, now = new Date()) {
  const date = dateOf(value);
  if (!date) return '';
  return (date.getFullYear() === now.getFullYear() ? DAY_MONTH : DAY_MONTH_YEAR).format(date);
}
// (0.6.621) « NOV. 2026 »: the month of the first row in sight, beside the handle of the bar while the sheet scrolls.
export const MONTH_YEAR = new Intl.DateTimeFormat('fr-FR', { month: 'short', year: 'numeric' });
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
    let x = 0, // La dernière rangée part de la gauche (maquette).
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

