/**
 * (0.6.912, « voir une prise », étape 2) The scene of the window of a take (claude_design/maquette-voir-une-prise):
 * the take in a box of 1180 × 720 whatever its format, the takes before and after it seen at an angle on each side,
 * darkened by a veil; a turn brings one of them to the front. Five cards at most are in the page (the take shown, ±1,
 * ±2), the same elements from one turn to the next: with hundreds of takes, nothing more is drawn. Each card holds what
 * is of its take (its light, its picture, its veil; 0.6.913, étape 3: its number, and on the card of the middle Infos
 * and the reading of a clip or a sound) and moves with it. What is heavy (the original, a clip, an object) lives on the
 * card of the middle only (media-window.mjs).
 *
 * The geometry, the curve and the times are those of the maquette: a perspective of 1400 px from the middle of the box,
 * ±1 at translateX(±1205px) translateZ(-700px) rotateY(±42deg), ±2 at translateX(±1720px) translateZ(-1150px), invisible
 * (the way in and out), beyond hidden; 0.42 s on cubic-bezier(.16,1,.3,1), transform and opacity only.
 */

/** The box of the take, at the size of the maquette (a window of 1912 × 1020). */
export const BOX = Object.freeze({ width: 1180, height: 720 });
/** The space around the take in its box. */
export const INSET = 28;
/** The panel at the right of the box once open, and the space between them: the box goes left by half of both. */
export const PANEL = Object.freeze({ width: 440, gap: 20 });
export const SHIFT = (PANEL.width + PANEL.gap) / 2;
/**
 * What is laid around the box, from the top of the room under the bar: the fil of the takes (40 px), 28 px, the box,
 * 16 px, the bar of the actions (40 px), 12 px, the opinion (34 px); the room left above and below, as 32 to 46.
 */
const STACK = Object.freeze({ fil: 40, toBox: 28, toBar: 16, bar: 40, toOpinion: 12, opinion: 34, above: 32, below: 46 });
const AROUND = STACK.above + STACK.fil + STACK.toBox + STACK.toBar + STACK.bar + STACK.toOpinion + STACK.opinion + STACK.below;
/** Below this the box is not made smaller: the window is too small to be used, it is cut. */
const LEAST = 0.35;

/**
 * Where everything is for a room of `width` × `height` (the window of Moodix under its bar), in pixels of that room.
 * The box keeps its ratio and its place; it is never larger than in the maquette, and smaller when the room is: in
 * height, what remains once the fil, the bar and the opinion have theirs; in width, the box and the panel beside it
 * (the panel keeps its 440 px), with 16 px at each edge. The neighbours are cut by the edges of the window. The texts
 * and buttons around the box keep their size; they follow it. Rounded to whole pixels.
 */
export function windowLayout(width, height) {
  const scale = Math.max(
      LEAST,
      Math.min(1, (height - AROUND) / BOX.height, (width - PANEL.width - PANEL.gap - 32) / BOX.width),
    ),
    box = { width: Math.round(BOX.width * scale), height: Math.round(BOX.height * scale) },
    stack = STACK.fil + STACK.toBox + box.height + STACK.toBar + STACK.bar + STACK.toOpinion + STACK.opinion,
    // The room left above and below, shared as in the maquette (32 above, 46 below).
    left = Math.max(0, height - stack),
    top = Math.round((left * STACK.above) / (STACK.above + STACK.below));
  box.left = Math.round((width - box.width) / 2);
  box.top = top + STACK.fil + STACK.toBox;
  return {
    scale,
    box,
    fil: { top },
    bar: { top: box.top + box.height + STACK.toBar },
    opinion: { top: box.top + box.height + STACK.toBar + STACK.bar + STACK.toOpinion },
  };
}

/** The take of format `ratio` (width / height) in the box, contained with 28 px around it: { x, y, width, height }. */
export function boxFit(ratio) {
  const room = { width: BOX.width - 2 * INSET, height: BOX.height - 2 * INSET },
    wide = ratio > 0 ? ratio : room.width / room.height;
  let width = room.width,
    height = width / wide;
  if (height > room.height) {
    height = room.height;
    width = height * wide;
  }
  return {
    x: Math.round((BOX.width - width) / 2),
    y: Math.round((BOX.height - height) / 2),
    width: Math.round(width),
    height: Math.round(height),
  };
}

/**
 * The place of the card `k` steps from the take shown (k < 0: before it, at the left): its transform, its opacity,
 * whether it is drawn at all; the parallax of its picture (46 px) and of its light (30 px), against the turn.
 */
export function placeOf(k) {
  const side = Math.sign(k),
    far = Math.abs(k);
  const at = (x, z) => `translateX(${side * x}px) translateZ(${z}px) rotateY(${side * 42}deg)`;
  if (far === 0) return { transform: 'none', opacity: 1, hidden: false, media: 0, light: 0 };
  return {
    transform: far === 1 ? at(1205, -700) : at(1720, -1150),
    opacity: far === 1 ? 1 : 0,
    hidden: far > 2,
    media: -side * 46,
    light: side * 30,
  };
}
/** The take of the middle pushed past the end of the thread (`by`: -1 or 1): it goes 26 px towards that edge, then back. */
export const bumpOf = by => `translateX(${-by * 26}px) translateZ(-14px) rotateY(${by * 3}deg)`;
/** The veil of a card at the left or at the right: darker on its outer side. */
const VEILS = {
  take: ['rgba(12, 12, 11, 0.9)', 'rgba(12, 12, 11, 0.32)'],
  empty: ['rgba(12, 12, 11, 0.75)', 'rgba(12, 12, 11, 0.1)'],
};
export const veilOf = (k, empty = false) => {
  const [outer, inner] = VEILS[empty ? 'empty' : 'take'];
  return k < 0 ? `linear-gradient(90deg, ${outer}, ${inner})` : `linear-gradient(90deg, ${inner}, ${outer})`;
};
/** The places a card can be at: -2 … 2. */
export const PLACES = Object.freeze([-2, -1, 0, 1, 2]);

/**
 * The cards of the scene, in `rail` (the element turned as a whole when the panel opens). `node(tag, className)` makes
 * an element; `onGo(k)` is a card at the side pressed; `onInfos()` the button Infos of the card of the middle.
 * `lay(slots, { by, instant })` puts each take where it goes: `slots` maps each place (-2 … 2) to { key, fill(parts) }
 * for a take (`fill` draws it in a card not drawing it yet), { empty: true } for the end of the thread, or nothing;
 * `by`: the direction of the turn (the takes come from that side), 0 for none.
 */
export function setupScene({ rail, node, onGo = () => {}, onInfos = () => {}, motion = () => true }) {
  const cards = PLACES.map(() => makeCard());
  let alone = false,
    bumping = 0;
  function makeCard() {
    const card = node('div', 'take-card'),
      light = node('span', 'take-card-light'),
      media = node('span', 'take-card-media'),
      still = node('img', 'take-card-still'),
      // (0.6.913) Its number at the top left, with the sign of a character or a place; under the veil at the side.
      number = node('span', 'take-card-number'),
      veil = node('span', 'take-card-veil'),
      hit = node('button', 'take-card-hit'),
      infos = node('button', 'take-card-infos');
    still.alt = '';
    still.decoding = 'async';
    still.draggable = false;
    media.append(still);
    hit.type = infos.type = 'button';
    hit.tabIndex = -1;
    infos.setAttribute('aria-label', 'Infos');
    infos.title = 'Infos';
    infos.setAttribute('aria-pressed', 'false');
    infos.append(panelGlyph(node));
    number.hidden = true;
    card.append(light, media, number, veil, hit, infos);
    card.hidden = true;
    rail.append(card);
    const parts = { card, light, media, still, number, veil, hit, infos, key: '', k: null, empty: false };
    hit.onclick = () => {
      if (parts.k === -1 || parts.k === 1) onGo(parts.k);
    };
    infos.onclick = () => onInfos();
    return parts;
  }
  /** A card at place `k`, at once (`instant`) or by the turn. */
  function put(parts, k, { instant = false } = {}) {
    const place = placeOf(k),
      side = Math.abs(k) === 1,
      // (Panel open: no neighbour, at the left nor at the right.)
      gone = alone && side;
    parts.k = k;
    parts.card.dataset.place = String(k);
    parts.card.classList.toggle('is-still', instant);
    parts.card.classList.toggle('is-here', k === 0);
    parts.card.classList.toggle('is-side', side && !gone && !parts.empty);
    parts.card.hidden = place.hidden;
    parts.card.style.transform = k === 0 && bumping ? bumpOf(bumping) : place.transform;
    parts.card.style.opacity = String(gone ? 0 : place.opacity);
    parts.card.style.zIndex = String(10 - Math.abs(k) * 2);
    parts.media.style.transform = place.media ? `translateX(${place.media}px)` : '';
    parts.light.style.transform = place.light ? `translateX(${place.light}px)` : '';
    // (The veil of a card at the side: its gradient here; seen or not, by its place: moodix.css.)
    if (k !== 0) parts.veil.style.background = veilOf(k, parts.empty);
    // At the side: a button to that take (the keys reach it); elsewhere nothing to press.
    parts.hit.tabIndex = side && !gone && !parts.empty ? 0 : -1;
    parts.hit.disabled = parts.empty || !(side && !gone) && k !== 0;
    parts.infos.tabIndex = k === 0 ? 0 : -1;
    parts.card.setAttribute('aria-hidden', String(k !== 0 && !(side && !gone && !parts.empty)));
  }
  /** Forgets what a card showed: it is free for another take. */
  function free(parts) {
    parts.key = '';
    parts.empty = false;
    parts.card.classList.remove('is-empty', 'is-here', 'is-side');
    parts.card.hidden = true;
    delete parts.card.dataset.place;
    parts.still.removeAttribute('src');
    parts.still.hidden = true;
    parts.number.hidden = true;
    parts.k = null;
  }
  function lay(slots, { by = 0, instant = false } = {}) {
    const moving = !instant && motion();
    const wanted = PLACES.map(k => ({ k, slot: slots[k] ?? null })).filter(item => item.slot);
    // The cards that keep their take go to its new place; the others are free for the takes that come.
    const kept = new Map(),
      taken = new Set();
    for (const item of wanted) {
      if (item.slot.empty) continue;
      const found = cards.find(parts => !taken.has(parts) && parts.key === item.slot.key && !parts.empty);
      if (found) {
        kept.set(item.k, found);
        taken.add(found);
      }
    }
    // The others leave (beyond ±2 a card is not drawn): free for the takes that come.
    const left = cards.filter(parts => !taken.has(parts));
    for (const parts of left) free(parts);
    for (const item of wanted) {
      let parts = kept.get(item.k);
      const coming = !parts;
      if (coming) {
        parts = left.shift();
        free(parts);
        parts.empty = Boolean(item.slot.empty);
        parts.card.classList.toggle('is-empty', parts.empty);
        if (!parts.empty) {
          parts.key = item.slot.key;
          item.slot.fill?.(parts);
        }
        // A card that comes: from the far side of the turn, at once and invisible, then where it goes. Without a
        // turn (or with fewer animations), at once where it goes.
        if (moving && by) {
          put(parts, Math.max(-2, Math.min(2, item.k + by * 2)), { instant: true });
          void parts.card.offsetWidth;
        }
      }
      put(parts, item.k, { instant: !moving || (coming && !by) });
    }
    // (Fewer animations: the scene comes back in a fade.)
    if (!moving && by && !instant) {
      rail.classList.remove('is-fading');
      void rail.offsetWidth;
      rail.classList.add('is-fading');
    }
    return here();
  }
  /** The card of the middle (its parts), or null. */
  const here = () => cards.find(parts => parts.k === 0 && !parts.empty) ?? null;
  /** The take of the middle pushed past the end of the thread, towards `by`. */
  function bump(by) {
    const parts = here();
    if (!parts || !motion()) return;
    bumping = by;
    parts.card.classList.add('is-bumping');
    put(parts, 0);
    // 0.15 s there, 0.15 s back (moodix.css, .is-bumping).
    globalThis.setTimeout?.(() => {
      bumping = 0;
      put(parts, 0);
      globalThis.setTimeout?.(() => parts.card.classList.remove('is-bumping'), 150);
    }, 150);
  }
  /** The panel open (`on`): no neighbour; closed, they come back. */
  function panel(on) {
    alone = on;
    for (const parts of cards) if (parts.k !== null && Math.abs(parts.k) === 1) put(parts, parts.k);
    for (const parts of cards) parts.infos.setAttribute('aria-pressed', String(on));
  }
  /** Everything forgotten (the window closed). */
  function clear() {
    for (const parts of cards) free(parts);
  }
  return { lay, here, bump, panel, clear, cards: () => cards };
}

/** The drawing of Infos (the maquette): a panel at the right of a frame. */
function panelGlyph(node) {
  const svgNS = 'http://www.w3.org/2000/svg';
  if (!globalThis.document?.createElementNS) return node('span', 'take-card-glyph');
  const svg = document.createElementNS(svgNS, 'svg'),
    frame = document.createElementNS(svgNS, 'rect'),
    lines = document.createElementNS(svgNS, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'take-card-glyph');
  for (const [name, value] of Object.entries({ x: 3.5, y: 4.5, width: 17, height: 15, rx: 2.5 }))
    frame.setAttribute(name, String(value));
  lines.setAttribute('d', 'M14.5 4.5v15M17 8.5h1M17 11.5h1');
  svg.append(frame, lines);
  return svg;
}
