/**
 * (0.6.867, maquette « Polar V2 » du 11/12) Le format et la résolution de ce qui sera fait, en un seul instrument : un
 * quart de cercle dont l'origine est en bas à gauche. L'angle est le format (le plus vertical en haut, le plus large à
 * droite), la distance à l'origine la résolution. Chaque intersection d'un rayon et d'un arc est une taille ; le point
 * de l'accent est celle choisie. Fermé, c'est un bouton : la silhouette du format, son rapport, ses pixels.
 *
 * Rien n'est calculé ici : les tailles viennent de ceux qui l'emploient (le Studio, la Bobine), qui les tiennent de
 * public/formats.mjs et des limites de chaque modèle. Les arcs sont les tailles du format choisi, de la plus petite à la
 * plus grande ; sur un autre rayon, l'intersection d'un arc est la taille de ce format la plus proche de ce niveau (le
 * petit côté pour une vidéo, comme « 720p » ; la surface pour une image), aucune quand elle en est loin.
 */
import { sizeLabel, sizeTag } from './formats.mjs';

const SVG = 'http://www.w3.org/2000/svg';
// The drawing, in the units of its viewBox: the origin, the outer arc, the first arc (a fraction of the last), the
// silhouettes beyond the rays, the angles of the first and last rays (degrees).
const VIEW = { width: 318, height: 338 },
  O = { x: 22, y: 292 },
  R = 240,
  FIRST = 0.2,
  TIP = 28,
  TOP = 86,
  LOW = 6,
  // A silhouette of the format: its surface, in units (9:16 is 9 × 16, 21:9 is 20 × 9).
  MARK = 150,
  // How near a size of another format must be to the level of an arc to be its intersection (on a scale of ratios).
  NEAR = 0.13;
const kindOf = media => (media === 'image' ? 'image' : 'video');
/** The level of a size: its short side for a video (« 720p »), the side of a square of its surface for an image. */
const levelOf = (size, media) =>
  kindOf(media) === 'image'
    ? Math.log(size.width * size.height) / 2
    : Math.log(Math.min(size.width, size.height));
const same = (a, b) => Boolean(a && b) && a.width === b.width && a.height === b.height;
/**
 * What an arc is called under the graph: « 720p » (« 896p » when it has no usual name); for an image its millions of
 * pixels, « 1,0 » (« Mpx » said once, at the end of the baseline: seven names must hold under seven arcs).
 */
export function levelName(size, media = 'video') {
  if (size?.fixed) return size.label ?? '';
  if (!(size?.width > 0 && size?.height > 0)) return '';
  if (kindOf(media) === 'image')
    return (size.width * size.height / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
  return sizeTag(size, 'video') || Math.min(size.width, size.height) + 'p';
}
/** The sizes of a format as the host gives them, the smallest first, each once. */
function listOf(model, id) {
  const seen = new Set();
  return (model.sizes?.(id) ?? [])
    .filter(size => size?.fixed || (size?.width > 0 && size?.height > 0))
    .sort((a, b) => (a.fixed ? 0 : a.width * a.height) - (b.fixed ? 0 : b.width * b.height))
    .filter(size => {
      const key = size.fixed ? 'fixed' : size.width + 'x' + size.height;
      return !seen.has(key) && seen.add(key);
    });
}
/**
 * The geometry of the graph for `model`, its arcs those of the format `base` (the one chosen; the one a drag began on,
 * which does not move under the pointer): { rays: [{ id, ratio, off, angle }], arcs: [{ label, radius, size }],
 * cells: { [format]: [item at each arc, or undefined] } }.
 */
export function polarLayout(model, base = model?.format) {
  const formats = [...(model?.formats ?? [])].sort((a, b) => a.ratio - b.ratio),
    step = formats.length > 1 ? (TOP - LOW) / (formats.length - 1) : 0,
    rays = formats.map((format, at) => ({ ...format, angle: formats.length > 1 ? TOP - at * step : 45 })),
    own = listOf(model, base),
    count = own.length,
    arcs = own.map((size, at) => ({
      label: levelName(size, model.media),
      radius: count > 1 ? R * (FIRST + ((1 - FIRST) * at) / (count - 1)) : R * 0.62,
      size,
      level: size.fixed ? 0 : levelOf(size, model.media),
    })),
    cells = {};
  for (const ray of rays) {
    const row = (cells[ray.id] = new Array(count).fill(undefined));
    if (ray.id === base) {
      own.forEach((size, at) => (row[at] = size));
      continue;
    }
    const near = new Array(count).fill(Infinity);
    for (const size of listOf(model, ray.id)) {
      if (size.fixed) {
        if (count) row[0] = size;
        continue;
      }
      const level = levelOf(size, model.media);
      let best = -1;
      arcs.forEach((arc, at) => {
        if (best < 0 || Math.abs(arc.level - level) < Math.abs(arcs[best].level - level)) best = at;
      });
      const distance = best < 0 ? Infinity : Math.abs(arcs[best].level - level);
      if (distance <= NEAR && distance < near[best]) {
        near[best] = distance;
        row[best] = size;
      }
    }
  }
  return { rays, arcs, cells };
}
/** Where a ray at `angle` (degrees) meets the circle of `radius`. */
const at = (angle, radius) => {
  const turn = (angle * Math.PI) / 180;
  return { x: O.x + radius * Math.cos(turn), y: O.y - radius * Math.sin(turn) };
};
/** The arc of the cell `size` of format `id` in `layout`: its index, or -1. */
const arcOfCell = (layout, id, size) =>
  size ? (layout.cells[id] ?? []).findIndex(item => item && (item.fixed ? size.fixed || !size.width : same(item, size))) : -1;
/** A silhouette of the format `ratio` inside a box of `width` × `height`, whole. */
export function markSize(ratio, width = 18, height = 14) {
  if (!(ratio > 0)) return { width, height };
  return ratio >= width / height ? { width, height: width / ratio } : { width: height * ratio, height };
}

/**
 * The picker: `element`, the button and its panel, which the host puts in its bar; `update(model)` each time it draws.
 * `model`: { formats: [{ id, ratio, off }], format, size, sizeText, sizes(id), media, held, tip, label }.
 * `onPick(format, size, { live })`: a size chosen (`live` while the point is being dragged: the host may follow, the
 * same one comes again at the end without it); `onFormat(format)`: a format alone, its resolution kept by the host.
 */
export function createShapePicker({ node, doc = globalThis.document, view = globalThis, onPick, onFormat, openPopup, closePopup }) {
  const wrap = node('div', 'polar-shape'),
    face = node('button', 'polar-face'),
    mark = node('span', 'polar-face-mark'),
    rect = node('span', 'polar-face-rect'),
    ratio = node('span', 'polar-face-ratio'),
    size = node('span', 'polar-face-size'),
    panel = node('div', 'polar-panel');
  face.type = 'button';
  face.setAttribute('aria-haspopup', 'dialog');
  face.setAttribute('aria-expanded', 'false');
  mark.setAttribute('aria-hidden', 'true');
  mark.append(rect);
  face.append(mark, ratio, size);
  panel.setAttribute('role', 'dialog');
  panel.hidden = true;
  wrap.append(face, panel);
  let model = null,
    open = false,
    svg = null,
    drag = null, // { base, pointer, chosen: { format, size } } while the point is held
    restoring = false;
  /** What is shown as chosen: the cell under a drag, else the model's. */
  const chosen = () => drag?.chosen ?? (model ? { format: model.format, size: model.size } : null);
  function paintFace() {
    const pick = chosen(),
      format = model?.formats?.find(item => item.id === pick?.format),
      text = drag ? (pick.size?.fixed ? pick.size.label : sizeLabel(pick.size)) : (model?.sizeText ?? sizeLabel(model?.size)),
      // (0.6.893) In a box of 14 × 11: the size of the other pictures of the bar (it was 18 × 14, larger than them).
      // (0.6.894) On whole pixels, its height odd: with its pixel of margin under it (moodix.css), its middle is on
      // the axis of the figures beside it (10,5 px high, it sat half a pixel lower than them).
      shape = markSize(format?.ratio ?? model?.ratio, 14, 11);
    rect.style.width = Math.max(3, Math.round(shape.width)) + 'px';
    rect.style.height = 2 * Math.floor(shape.height / 2) + 1 + 'px';
    ratio.textContent = pick?.format ?? '';
    size.textContent = text || '';
    const tip = model?.tip ?? '';
    face.disabled = !model || Boolean(model.held);
    face.title = model?.held || tip;
    face.setAttribute('aria-label', [tip, [pick?.format, text].filter(Boolean).join(' · ')].filter(Boolean).join(' : '));
    face.setAttribute('aria-expanded', String(open));
    face.classList.toggle('is-open', open);
  }
  // ------------------------------------------------------------------ the graph
  const make = (tag, attributes = {}, parent = null) => {
    const element = doc.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
    parent?.append(element);
    return element;
  };
  const titled = (element, words) => {
    if (words) make('title', {}, element).textContent = words;
    return element;
  };
  function layoutNow() {
    return polarLayout(model, drag?.base ?? model?.format);
  }
  function paintGraph() {
    if (!svg || !model) return;
    const layout = layoutNow(),
      pick = chosen(),
      ray = layout.rays.find(item => item.id === pick?.format),
      lit = ray ? arcOfCell(layout, ray.id, pick.size) : -1,
      arc = layout.arcs[lit];
    svg.replaceChildren();
    svg.setAttribute('aria-label', `${model.label ?? 'Format et résolution'} : ${[pick?.format, pick?.size?.fixed ? pick.size.label : sizeLabel(pick?.size)].filter(Boolean).join(' · ')}`);
    // The sector between the baseline and the ray chosen, as far as its arc.
    if (ray && arc) {
      const end = at(ray.angle, arc.radius);
      make('path', { class: 'polar-sector', d: `M${O.x} ${O.y}L${O.x + arc.radius} ${O.y}A${arc.radius} ${arc.radius} 0 0 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}Z` }, svg);
    }
    const grid = make('g', { class: 'polar-grid' }, svg);
    make('line', { class: 'polar-base', x1: O.x, y1: O.y, x2: O.x + R + 8, y2: O.y }, grid);
    layout.arcs.forEach((item, index) => {
      const r = item.radius.toFixed(2);
      make('path', { class: 'polar-arc' + (index === lit ? ' is-on' : ''), d: `M${O.x + item.radius} ${O.y}A${r} ${r} 0 0 0 ${O.x} ${(O.y - item.radius).toFixed(2)}` }, grid);
    });
    for (const item of layout.rays) {
      const end = at(item.angle, R + 8);
      make('line', { class: 'polar-ray' + (item.id === ray?.id ? ' is-on' : '') + (item.off ? ' is-off' : ''), x1: O.x, y1: O.y, x2: end.x.toFixed(2), y2: end.y.toFixed(2) }, grid);
    }
    // The intersections: a small point each, dimmed when it cannot be chosen; a larger round to aim at.
    const dots = make('g', { class: 'polar-dots' }, svg);
    for (const item of layout.rays)
      layout.arcs.forEach((level, index) => {
        const cell = layout.cells[item.id][index];
        if (!cell) return;
        const point = at(item.angle, level.radius),
          off = item.off || cell.off || '',
          words = `${item.id} · ${cell.fixed ? cell.label : sizeLabel(cell)}${off ? ' : ' + off : ''}`;
        make('circle', { class: 'polar-dot' + (off ? ' is-off' : ''), cx: point.x.toFixed(2), cy: point.y.toFixed(2), r: 1.7 }, dots);
        titled(make('circle', { class: 'polar-hit', cx: point.x.toFixed(2), cy: point.y.toFixed(2), r: 9 }, dots), words);
      });
    // The silhouettes of the formats at the end of their rays, their ratio under them.
    const marks = make('g', { class: 'polar-marks' }, svg);
    for (const item of layout.rays) {
      const centre = at(item.angle, R + TIP),
        width = Math.sqrt(MARK * item.ratio),
        height = Math.sqrt(MARK / item.ratio),
        group = make('g', { class: 'polar-mark' + (item.id === ray?.id ? ' is-on' : '') + (item.off ? ' is-off' : ''), 'data-format': item.id }, marks);
      titled(group, item.off || item.id);
      make('rect', { class: 'polar-mark-hit', x: (centre.x - 22).toFixed(2), y: (centre.y - height / 2 - 6).toFixed(2), width: 44, height: (height + 26).toFixed(2), rx: 6 }, group);
      make('rect', { class: 'polar-mark-shape', x: (centre.x - width / 2).toFixed(2), y: (centre.y - height / 2).toFixed(2), width: width.toFixed(2), height: height.toFixed(2), rx: 1.6 }, group);
      make('text', { class: 'polar-mark-text', x: centre.x.toFixed(2), y: (centre.y + height / 2 + 13).toFixed(2), 'text-anchor': 'middle' }, group).textContent = item.id;
    }
    // The names of the levels under the baseline, each under its arc (12 px, as every text of Moodix); when they would
    // touch, on two rows, one in two a little lower.
    const names = make('g', { class: 'polar-levels' }, svg),
      room = layout.arcs.length > 1 ? layout.arcs[1].radius - layout.arcs[0].radius : R,
      widest = Math.max(0, ...layout.arcs.map(item => item.label.length)) * 7.2 + 3,
      crowded = widest > room;
    layout.arcs.forEach((item, index) => {
      const x = O.x + item.radius,
        low = crowded && index % 2 === 1 ? 15 : 0,
        off = item.size.off || '',
        group = make('g', { class: 'polar-level' + (index === lit ? ' is-on' : '') + (off ? ' is-off' : ''), 'data-arc': index }, names);
      titled(group, off ? `${sizeLabel(item.size)} : ${off}` : item.size.fixed ? item.label : sizeLabel(item.size));
      make('rect', { class: 'polar-level-hit', x: (x - Math.max(room, widest / 2) / 2).toFixed(2), y: O.y + 6 + low, width: Math.max(18, room, widest / 2).toFixed(2), height: 18 }, group);
      make('text', { class: 'polar-level-text', x: x.toFixed(2), y: O.y + 20 + low, 'text-anchor': 'middle' }, group).textContent = item.label;
      if (index === lit) make('line', { class: 'polar-tick', x1: x, y1: O.y - 3, x2: x, y2: O.y + 6 + low }, group);
    });
    if (kindOf(model.media) === 'image' && layout.arcs.some(item => !item.size.fixed))
      make('text', { class: 'polar-unit', x: VIEW.width - 2, y: O.y + 20, 'text-anchor': 'end' }, names).textContent = 'Mpx';
    // The point chosen, with a faint halo.
    if (ray && arc) {
      const point = at(ray.angle, arc.radius);
      make('circle', { class: 'polar-halo', cx: point.x.toFixed(2), cy: point.y.toFixed(2), r: 10 }, svg);
      make('circle', { class: 'polar-point', cx: point.x.toFixed(2), cy: point.y.toFixed(2), r: 5 }, svg);
    }
  }
  /** The point of the drawing under a pointer event, in the units of the viewBox. */
  function pointOf(event) {
    const box = svg.getBoundingClientRect();
    return {
      x: ((event.clientX - box.left) * VIEW.width) / Math.max(1, box.width),
      y: ((event.clientY - box.top) * VIEW.height) / Math.max(1, box.height),
    };
  }
  /** The cell that can be chosen nearest to a point, by its angle and its distance to the origin. */
  function nearest(point) {
    const layout = layoutNow(),
      angle = (Math.atan2(O.y - point.y, point.x - O.x) * 180) / Math.PI,
      radius = Math.hypot(point.x - O.x, point.y - O.y),
      steps = {
        angle: layout.rays.length > 1 ? (TOP - LOW) / (layout.rays.length - 1) : 90,
        radius: layout.arcs.length > 1 ? layout.arcs[1].radius - layout.arcs[0].radius : R,
      };
    let best = null;
    for (const ray of layout.rays) {
      if (ray.off) continue;
      layout.arcs.forEach((arc, index) => {
        const cell = layout.cells[ray.id][index];
        if (!cell || cell.off) return;
        const score = ((ray.angle - angle) / steps.angle) ** 2 + ((arc.radius - radius) / steps.radius) ** 2;
        if (!best || score < best.score) best = { score, format: ray.id, size: cell };
      });
    }
    return best;
  }
  function follow(event) {
    if (!drag) return;
    const cell = nearest(pointOf(event));
    if (!cell || (cell.format === drag.chosen?.format && same(cell.size, drag.chosen?.size) && !cell.size.fixed)) return;
    if (cell.size.fixed && cell.format === drag.chosen?.format) return;
    drag.chosen = { format: cell.format, size: cell.size };
    paintFace();
    paintGraph();
    onPick?.(cell.format, cell.size, { live: true });
  }
  function release(event) {
    view.removeEventListener?.('pointermove', follow);
    view.removeEventListener?.('pointerup', release);
    view.removeEventListener?.('pointercancel', release);
    if (!drag) return;
    const pick = drag.chosen;
    drag = null;
    if (event?.type === 'pointercancel' || !pick) {
      // (What the host showed while the point was held goes back to what is chosen.)
      if (model?.size) onPick?.(model.format, model.size, { live: true });
      return paint();
    }
    onPick?.(pick.format, pick.size, { live: false });
    paint();
  }
  function grab(event) {
    if (!model || model.held || event.button > 0) return;
    // A silhouette or a name of a level: a click of its own (choose).
    if (event.target?.closest?.('.polar-mark, .polar-level')) return;
    const cell = nearest(pointOf(event));
    if (!cell) return;
    event.preventDefault();
    // (0.6.930) The graph takes the focus, for its keys after the click, but shows no ring for it: a press is no key
    // (after the keyboard, the browser lit the ring of a focus given by a script).
    svg.focus?.({ preventScroll: true, focusVisible: false });
    drag = { base: model.format, chosen: { format: model.format, size: model.size } };
    view.addEventListener?.('pointermove', follow);
    view.addEventListener?.('pointerup', release);
    view.addEventListener?.('pointercancel', release);
    follow(event);
  }
  function choose(event) {
    if (!model || model.held) return;
    const markHit = event.target?.closest?.('.polar-mark'),
      levelHit = event.target?.closest?.('.polar-level');
    if (markHit) {
      const id = markHit.getAttribute('data-format');
      if (model.formats.find(item => item.id === id)?.off || id === model.format) return;
      onFormat?.(id);
    } else if (levelHit) {
      const item = layoutNow().arcs[Number(levelHit.getAttribute('data-arc'))]?.size;
      if (item && !item.off && !same(item, model.size)) onPick?.(model.format, item, { live: false });
    }
  }
  /** The keys of the graph: ← → the resolution, ↑ ↓ the format (toward the upright, toward the wide), Début, Fin. */
  function keys(event) {
    if (!model || model.held) return;
    const layout = layoutNow(),
      list = layout.cells[model.format] ?? [],
      here = arcOfCell(layout, model.format, model.size),
      free = list.map((item, index) => (item && !item.off ? index : -1)).filter(index => index >= 0);
    let size = null,
      format = null;
    if (event.key === 'ArrowRight') size = list[free.find(index => index > here)];
    else if (event.key === 'ArrowLeft') size = list[free.filter(index => index < here).at(-1)];
    else if (event.key === 'Home') size = list[free[0]];
    else if (event.key === 'End') size = list[free.at(-1)];
    else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const rays = layout.rays,
        index = rays.findIndex(item => item.id === model.format),
        way = event.key === 'ArrowUp' ? -1 : 1;
      for (let next = index + way; next >= 0 && next < rays.length; next += way)
        if (!rays[next].off) {
          format = rays[next].id;
          break;
        }
    } else return;
    // (The keys of the player under it, screenKeys, are not theirs.)
    event.preventDefault();
    event.stopPropagation?.();
    if (format) onFormat?.(format);
    else if (size && !same(size, model.size)) onPick?.(model.format, size, { live: false });
  }
  function build() {
    if (svg || typeof doc?.createElementNS !== 'function') return;
    svg = make('svg', { class: 'polar-graph', viewBox: `0 0 ${VIEW.width} ${VIEW.height}`, tabindex: 0, role: 'group' });
    svg.setAttribute('aria-roledescription', 'sélecteur de format et de résolution');
    svg.addEventListener('pointerdown', grab);
    svg.addEventListener('click', choose);
    svg.addEventListener('keydown', keys);
    panel.append(svg);
  }
  function paint() {
    paintFace();
    if (open) paintGraph();
  }
  // ------------------------------------------------------------------ open and close
  function show(entering) {
    build();
    paintGraph();
    panel.hidden = false;
    openPopup?.(panel, face, { prefer: 'above', align: 'end', view });
    if (entering) {
      panel.classList.remove('is-entering');
      void panel.offsetWidth;
      panel.classList.add('is-entering');
    }
  }
  function openPanel() {
    if (!model || model.held) return;
    open = true;
    paintFace();
    show(true);
  }
  function close({ refocus = false } = {}) {
    if (!open) return;
    open = false;
    if (drag) release({ type: 'pointercancel' });
    closePopup?.(panel);
    panel.hidden = true;
    paintFace();
    if (refocus) face.focus?.();
  }
  face.onclick = () => (open ? close() : openPanel());
  panel.addEventListener?.('animationend', () => panel.classList.remove('is-entering'));
  // (0.6.868) A press outside closes it. Read on the way down (capture) and from the path of the event: the graph is
  // drawn again by the press itself (the point follows), and the round pressed, no longer in the page once the event
  // came up to the document, counted as « outside »: the panel closed under a click beside a size.
  doc?.addEventListener?.('pointerdown', event => {
    if (!open) return;
    const path = event.composedPath?.() ?? [];
    if (path.includes(wrap) || wrap.contains?.(event.target)) return;
    close();
  }, true);
  doc?.addEventListener?.('keydown', event => {
    if (open && event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation?.();
      close({ refocus: true });
    }
  }, true);
  return {
    element: wrap,
    face,
    get open() {
      return open;
    },
    get dragging() {
      return Boolean(drag);
    },
    close,
    /**
     * Drawn again by its host (the bar is drawn again around it): the same nodes, open or not as they were, the focus
     * back where it was once they are in the page again.
     */
    update(next) {
      model = next;
      const active = doc?.activeElement,
        focused = active && wrap.contains?.(active) ? (active === face ? face : svg) : null,
      // (0.6.930) Given back with its ring as it was: given by a script, the focus of a click lit it after the keyboard.
      ring = Boolean(focused?.matches?.(':focus-visible'));
      // The light of Moodix AI put on the button last time (lightUp), taken off: the host puts it again if it still is.
      delete face.dataset.aiLit;
      face.replaceChildren(mark, ratio, size);
      if (open && (!model || model.held)) close();
      paint();
      if (restoring || (!open && !focused)) return;
      restoring = true;
      globalThis.queueMicrotask?.(() => {
        restoring = false;
        if (!wrap.isConnected) return;
        if (open && !panel.matches?.(':popover-open')) show(false);
        if (focused && doc.activeElement !== focused) focused.focus?.({ preventScroll: true, focusVisible: ring });
      });
    },
  };
}
