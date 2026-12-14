/**
 * (0.6.867, maquette « Polar V2 » du 11/12 ; 0.6.931, maquette « l'éventail réparé » du 14/12) Le format et la
 * résolution de ce qui sera fait, en un seul instrument : un quart de cercle dont l'origine est en bas à gauche. L'angle
 * est le format (le plus vertical en haut, le plus large à droite), la distance à l'origine la taille : sa surface, sur
 * une échelle fixe (en log), la même pour tous les formats d'un modèle, qui ne bouge pas quand on change de format.
 * Chaque taille est un point à sa vraie distance sur le rayon de son format ; le trait d'un format va de sa plus petite
 * à sa plus grande taille (on voit où il s'arrête : 21:9 en a moins que 3:2) ; le cercle en pointillés, au rayon de la
 * taille choisie, passe par celles des autres formats qui la valent. Fermé, c'est un bouton : la silhouette du format,
 * son rapport, ses pixels.
 *
 * Rien n'est calculé ici : les tailles viennent de ceux qui l'emploient (le Studio, la Bobine), qui les tiennent de
 * public/formats.mjs et des limites de chaque modèle. Une taille qu'ils disent hors de leurs listes (`outside` : celle
 * d'une prise, d'une bobine) ne compte pas dans l'échelle, qui ne bougerait plus seulement avec le modèle.
 */
import { sizeLabel } from './formats.mjs';

const SVG = 'http://www.w3.org/2000/svg';
// The drawing, in the units of its viewBox (at the scale 1 in its panel): the origin, the outer and the inner radius of
// the sizes, the silhouettes beyond the rays, the angles of the first and last rays (degrees). (The origin of the
// maquette, 38 × 268, left 38 units at the left and 34,8 at the right, 13,8 at the top and 12,9 at the bottom, measured
// in the page: moved by 1,6 and 0,4 so that the drawing is in the middle of its box.)
const VIEW = { width: 332, height: 300 },
  O = { x: 36.4, y: 267.6 },
  R = 222,
  R0 = 50,
  TIP = 26,
  TOP = 84,
  LOW = 6,
  // A silhouette of a format: its surface, in units (9:16 is 8,6 × 15,2).
  MARK = 130,
  // The circles of reference (Mpx): those within the scale of the model.
  RINGS = [0.1, 0.25, 0.5, 1, 2, 4],
  // How near a size of another format is to the one chosen to be worth it (on a scale of ratios).
  EQUAL = 0.12,
  // How near the pointer is to a size for its bubble (units).
  REACH = 13,
  // How long the pointer rests on another format before the screen shows the frame to come (ms): swept across the
  // drawing, it shows nothing.
  SETTLE = 80,
  // The bar that closes the trace of a format, across it (units).
  BAR = 7;
const mpx = size => (size.width * size.height) / 1e6;
const same = (a, b) =>
  Boolean(a && b) && (a.fixed ? Boolean(b.fixed) : !b.fixed && a.width === b.width && a.height === b.height);
/** What the bubble of a size says: its pixels and its millions of pixels, « 1600 × 896 · 1,4 Mpx ». */
export function sizeWords(size) {
  if (size?.fixed) return size.label ?? '';
  if (!(size?.width > 0 && size?.height > 0)) return '';
  const figures = mpx(size).toLocaleString('fr-FR', { minimumSignificantDigits: 2, maximumSignificantDigits: 2 });
  return `${sizeLabel(size)} · ${figures} Mpx`;
}
/** The sizes of a format as the host gives them, the smallest first, each once. */
function listOf(model, id) {
  const seen = new Set();
  return (model.sizes?.(id) ?? [])
    .filter(size => size?.fixed || (size?.width > 0 && size?.height > 0))
    .sort((a, b) => (a.fixed ? 0 : mpx(a)) - (b.fixed ? 0 : mpx(b)))
    .filter(size => {
      const key = size.fixed ? 'fixed' : size.width + 'x' + size.height;
      return !seen.has(key) && seen.add(key);
    });
}
/**
 * The geometry of the graph for `model`, whatever format is chosen: { rays: [{ id, ratio, off, angle }], sizes:
 * { [format]: [size…] }, scale: { min, max } } (Mpx, among all the sizes of all its formats, refused ones too, not those
 * `outside` its lists; null when none has pixels: a CLOUD model).
 */
export function fanLayout(model) {
  const formats = [...(model?.formats ?? [])].sort((a, b) => a.ratio - b.ratio),
    step = formats.length > 1 ? (TOP - LOW) / (formats.length - 1) : 0,
    rays = formats.map((format, at) => ({ ...format, angle: formats.length > 1 ? TOP - at * step : 45 })),
    sizes = Object.fromEntries(rays.map(ray => [ray.id, model ? listOf(model, ray.id) : []])),
    counted = Object.values(sizes)
      .flat()
      .filter(size => !size.fixed && !size.outside)
      .map(mpx);
  return { rays, sizes, scale: counted.length ? { min: Math.min(...counted), max: Math.max(...counted) } : null };
}
/** How far from the origin `value` Mpx is drawn on `scale`, within it; in the middle without a scale. */
function reach(value, scale) {
  const span = scale ? Math.log(scale.max) - Math.log(scale.min) : 0;
  if (!(span > 0) || !(value > 0)) return (R0 + R) / 2;
  return Math.max(R0, Math.min(R, R0 + ((R - R0) * (Math.log(value) - Math.log(scale.min))) / span));
}
/** How far from the origin a size is drawn: its surface on the scale (a CLOUD model's one size, in the middle). */
export function radiusOf(size, scale) {
  return size?.width > 0 && !size.fixed ? reach(mpx(size), scale) : (R0 + R) / 2;
}
/** Where a ray at `angle` (degrees) meets the circle of `radius`. */
const at = (angle, radius) => {
  const turn = (angle * Math.PI) / 180;
  return { x: O.x + radius * Math.cos(turn), y: O.y - radius * Math.sin(turn) };
};
const quarter = radius => `M${(O.x + radius).toFixed(2)} ${O.y}A${radius.toFixed(2)} ${radius.toFixed(2)} 0 0 0 ${O.x} ${(O.y - radius).toFixed(2)}`;
/**
 * Every point drawn: { format, size, at, free } (`free`: it can be chosen). A CLOUD model has one on each format it
 * makes; a model of this computer, each size of each format, the refused ones too (they cannot be chosen).
 */
function pointsOf(layout) {
  const points = [];
  for (const ray of layout.rays)
    for (const size of layout.sizes[ray.id] ?? []) {
      if (size.fixed && ray.off) continue;
      points.push({ format: ray.id, size, at: at(ray.angle, radiusOf(size, layout.scale)), free: !ray.off && !size.off });
    }
  return points;
}
/** A silhouette of the format `ratio` inside a box of `width` × `height`, whole. */
export function markSize(ratio, width = 18, height = 14) {
  if (!(ratio > 0)) return { width, height };
  return ratio >= width / height ? { width, height: width / ratio } : { width: height * ratio, height };
}

/**
 * The picker: `element`, the button and its panel, which the host puts in its bar; `update(model)` each time it draws.
 * `model`: { formats: [{ id, ratio, off }], format, size, sizeText, sizes(id), held, tip, label }.
 * `onPick(format, size, { live })`: a size chosen (`live` while the point is being dragged: the host may follow, the
 * same one comes again at the end without it); `onFormat(format)`: a format alone, its surface kept by the host.
 * `screen()`: the frame of the screen under it and the size it would take for a format (`sizeFor({ format, size })`,
 * `size` null for a format alone), or null: the frame to come is shown on it while the pointer rests on another format.
 */
export function createShapePicker({ node, doc = globalThis.document, view = globalThis, onPick, onFormat, openPopup, closePopup, screen = () => null }) {
  const wrap = node('div', 'polar-shape'),
    face = node('button', 'polar-face'),
    mark = node('span', 'polar-face-mark'),
    rect = node('span', 'polar-face-rect'),
    ratio = node('span', 'polar-face-ratio'),
    size = node('span', 'polar-face-size'),
    panel = node('div', 'polar-panel'),
    // (0.6.931) What a size is, near the pointer: one line, no help (capture 02 of the maquette).
    bubble = node('div', 'polar-bubble');
  face.type = 'button';
  face.setAttribute('aria-haspopup', 'dialog');
  face.setAttribute('aria-expanded', 'false');
  mark.setAttribute('aria-hidden', 'true');
  mark.append(rect);
  face.append(mark, ratio, size);
  panel.setAttribute('role', 'dialog');
  panel.hidden = true;
  bubble.setAttribute('aria-hidden', 'true');
  bubble.hidden = true;
  wrap.append(face, panel);
  let model = null,
    open = false,
    svg = null,
    drag = null, // { chosen: { format, size } } while the point is held
    restoring = false;
  /** What is shown as chosen: the size under a drag, else the model's. */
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
  function paintGraph() {
    if (!svg || !model) return;
    const layout = fanLayout(model),
      { scale } = layout,
      pick = chosen(),
      ray = layout.rays.find(item => item.id === pick?.format),
      lit = ray && (pick.size?.fixed || pick.size?.width > 0) ? radiusOf(pick.size, scale) : null;
    svg.replaceChildren();
    svg.setAttribute('aria-label', `${model.label ?? 'Format et résolution'} : ${[pick?.format, pick?.size?.fixed ? pick.size.label : sizeLabel(pick?.size)].filter(Boolean).join(' · ')}`);
    // The grid: the circles of reference of the scale (none for a CLOUD model), the baseline, the eight rays whole.
    const grid = make('g', { class: 'polar-grid' }, svg),
      rings = scale ? RINGS.filter(value => value >= scale.min * 0.98 && value <= scale.max * 1.02) : [];
    for (const value of rings) make('path', { class: 'polar-ring', d: quarter(reach(value, scale)) }, grid);
    make('line', { class: 'polar-base', x1: O.x, y1: O.y, x2: O.x + R + 10, y2: O.y }, grid);
    for (const item of layout.rays) {
      const end = at(item.angle, R);
      make('line', { class: 'polar-ray', x1: O.x, y1: O.y, x2: end.x.toFixed(2), y2: end.y.toFixed(2) }, grid);
    }
    // Their figures under the baseline, each under its circle, on one line; « Mpx » once, after the last.
    if (rings.length) {
      const figures = make('g', { class: 'polar-rings' }, svg);
      for (const value of rings)
        make('text', { class: 'polar-ring-text', x: (O.x + reach(value, scale)).toFixed(2), y: O.y + 16, 'text-anchor': 'middle' }, figures).textContent =
          value.toLocaleString('fr-FR');
      make('text', { class: 'polar-unit', x: O.x + R + 16, y: O.y + 16 }, figures).textContent = 'Mpx';
    }
    // The trace of each format on its ray, from its smallest size to its largest, closed by a bar across it.
    if (scale) {
      const traces = make('g', { class: 'polar-traces' }, svg);
      for (const item of layout.rays) {
        const list = (layout.sizes[item.id] ?? []).filter(entry => !entry.fixed);
        if (!list.length) continue;
        const from = at(item.angle, radiusOf(list[0], scale)),
          to = at(item.angle, radiusOf(list.at(-1), scale)),
          turn = (item.angle * Math.PI) / 180,
          across = { x: (Math.sin(turn) * BAR) / 2, y: (Math.cos(turn) * BAR) / 2 };
        make('path', {
          class: 'polar-trace' + (item.id === ray?.id ? ' is-on' : ''),
          d: `M${from.x.toFixed(2)} ${from.y.toFixed(2)}L${to.x.toFixed(2)} ${to.y.toFixed(2)}M${(to.x - across.x).toFixed(2)} ${(to.y - across.y).toFixed(2)}L${(to.x + across.x).toFixed(2)} ${(to.y + across.y).toFixed(2)}`,
        }, traces);
      }
    }
    // The circle of the equivalents: at the distance of the size chosen.
    if (lit !== null) make('path', { class: 'polar-equal', d: quarter(lit) }, svg);
    // The sizes: those of the format chosen, those worth the one chosen, the others; refused, an empty round.
    const dots = make('g', { class: 'polar-dots' }, svg),
      worth = pick?.size?.fixed ? 0 : pick?.size?.width > 0 ? mpx(pick.size) : null;
    for (const point of pointsOf(layout)) {
      const own = point.format === pick?.format,
        equal =
          !own &&
          worth !== null &&
          (point.size.fixed ? worth === 0 : worth > 0 && Math.abs(Math.log(mpx(point.size) / worth)) < EQUAL),
        kind = !point.free ? 'is-off' : own ? 'is-own' : equal ? 'is-equal' : '',
        radius = { 'is-off': 2.3, 'is-own': 2.1, 'is-equal': 2.3 }[kind] ?? 1.9;
      make('circle', { class: ('polar-dot ' + kind).trim(), cx: point.at.x.toFixed(2), cy: point.at.y.toFixed(2), r: radius }, dots);
    }
    // The silhouettes of the formats at the end of their rays, their ratio under them: buttons (a click chooses the
    // format, its surface kept); one the model does not make greyed, without a word.
    const marks = make('g', { class: 'polar-marks' }, svg);
    for (const item of layout.rays) {
      const centre = at(item.angle, R + TIP),
        width = Math.sqrt(MARK * item.ratio),
        height = Math.sqrt(MARK / item.ratio),
        group = make('g', {
          class: 'polar-mark' + (item.id === ray?.id ? ' is-on' : '') + (item.off ? ' is-off' : ''),
          'data-format': item.id,
          role: 'button',
          'aria-label': 'Format ' + item.id,
        }, marks);
      if (item.off) group.setAttribute('aria-disabled', 'true');
      make('rect', { class: 'polar-mark-hit', x: (centre.x - 18).toFixed(2), y: (centre.y - height / 2 - 5).toFixed(2), width: 36, height: (height + 22).toFixed(2) }, group);
      make('rect', { class: 'polar-mark-shape', x: (centre.x - width / 2).toFixed(2), y: (centre.y - height / 2).toFixed(2), width: width.toFixed(2), height: height.toFixed(2), rx: 1 }, group);
      make('text', { class: 'polar-mark-text', x: centre.x.toFixed(2), y: (centre.y + height / 2 + 12).toFixed(2), 'text-anchor': 'middle' }, group).textContent = item.id;
    }
    // The size chosen, with a faint halo.
    if (lit !== null) {
      const point = at(ray.angle, lit);
      make('circle', { class: 'polar-halo', cx: point.x.toFixed(2), cy: point.y.toFixed(2), r: 11 }, svg);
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
  /** The size drawn nearest to a point (by its plain distance in the drawing), among those that can be chosen. */
  function nearest(point, { free = true } = {}) {
    let best = null;
    for (const item of pointsOf(fanLayout(model))) {
      if (free && !item.free) continue;
      const distance = Math.hypot(item.at.x - point.x, item.at.y - point.y);
      if (!best || distance < best.distance) best = { ...item, distance };
    }
    return best;
  }
  /**
   * The bubble over the size `item` ({ size, at }), centred over its point, or none. Placed in the panel (it holds it,
   * fixed), from where the drawing is in it.
   */
  function tell(item) {
    const words = item ? sizeWords(item.size) : '';
    if (!words || !svg) {
      bubble.hidden = true;
      return;
    }
    const box = svg.getBoundingClientRect(),
      frame = panel.getBoundingClientRect(),
      scale = box.width / VIEW.width;
    bubble.textContent = words;
    bubble.style.left = (box.left - frame.left - (panel.clientLeft || 0) + item.at.x * scale).toFixed(1) + 'px';
    bubble.style.top = (box.top - frame.top - (panel.clientTop || 0) + item.at.y * scale).toFixed(1) + 'px';
    bubble.hidden = false;
  }
  /** The size chosen, where it is drawn: what the bubble says while the point is dragged. */
  function chosenPoint() {
    const pick = chosen(),
      layout = fanLayout(model),
      ray = layout.rays.find(item => item.id === pick?.format);
    return ray && pick.size ? { size: pick.size, at: at(ray.angle, radiusOf(pick.size, layout.scale)) } : null;
  }
  // ------------------------------------------------------------------ the frame to come, on the screen
  // (0.6.933, maquette « l'éventail réparé », capture 02) The pointer resting on a silhouette or on a size of another
  // format: the screen shows the shape of the frame it would take, a dashed line and nothing else, as discreet as can be.
  // The frame itself moves only at the click. Drawn in the page (fixed, over the screen: out of what clips it).
  let ghost = null,
    ghostFrame = null,
    wanted = null,
    settling = null;
  const keyOf = target => (target ? target.format + '|' + (target.size ? target.size.width + 'x' + target.size.height : '') : '');
  /** What the screen should foresee (`{ format, size }`, or null): taken once the pointer has rested on it. */
  function foresee(target) {
    if (keyOf(target) === keyOf(wanted)) return;
    wanted = target;
    view.clearTimeout?.(settling);
    settling = view.setTimeout?.(() => {
      settling = null;
      drawGhost(wanted);
    }, SETTLE);
  }
  /** Nothing foreseen, now (a drag, a click, the panel closed). */
  function unforesee() {
    view.clearTimeout?.(settling);
    settling = null;
    wanted = null;
    drawGhost(null);
  }
  function drawGhost(target) {
    const place = target ? screen?.() : null,
      size = place?.frame?.isConnected ? place.sizeFor(target) : null;
    if (!(size?.width > 0 && size?.height > 0) || typeof doc?.createElementNS !== 'function') {
      ghost?.classList.remove('is-shown');
      return;
    }
    if (!ghost) {
      ghost = make('svg', { class: 'polar-ghost', 'aria-hidden': 'true' });
      ghostFrame = make('rect', { x: 0.5, y: 0.5, rx: 2 }, ghost);
    }
    if (!ghost.isConnected) doc.body.append(ghost);
    const box = place.frame.getBoundingClientRect(),
      width = Math.round(size.width),
      height = Math.round(size.height);
    Object.assign(ghost.style, {
      left: Math.round(box.left + box.width / 2 - width / 2) + 'px',
      top: Math.round(box.top + box.height / 2 - height / 2) + 'px',
      width: width + 'px',
      height: height + 'px',
    });
    ghostFrame.setAttribute('width', String(Math.max(0, width - 1)));
    ghostFrame.setAttribute('height', String(Math.max(0, height - 1)));
    // (Laid out once at 0 before it is lit: it fades in the first time too.)
    void ghost.getBoundingClientRect();
    ghost.classList.add('is-shown');
  }
  /**
   * Under a pointer that holds nothing: the bubble of the size it is near (13 units), none on a silhouette; the frame
   * to come for a silhouette or a size of another format that can be chosen.
   */
  function hover(event) {
    if (drag || !model || event.buttons) return;
    const mark = event.target?.closest?.('.polar-mark');
    if (mark) {
      tell(null);
      const id = mark.getAttribute('data-format'),
        format = model.formats.find(item => item.id === id);
      return foresee(format && !format.off && id !== model.format ? { format: id, size: null } : null);
    }
    const near = nearest(pointOf(event), { free: false }),
      item = near && near.distance <= REACH ? near : null;
    tell(item);
    foresee(item?.free && item.format !== model.format ? { format: item.format, size: item.size.fixed ? null : item.size } : null);
  }
  function follow(event) {
    if (!drag) return;
    const cell = nearest(pointOf(event));
    if (!cell) return;
    if (cell.format !== drag.chosen?.format || !same(cell.size, drag.chosen?.size)) {
      drag.chosen = { format: cell.format, size: cell.size };
      paintFace();
      paintGraph();
      onPick?.(cell.format, cell.size, { live: true });
    }
    tell(chosenPoint());
  }
  function release(event) {
    view.removeEventListener?.('pointermove', follow);
    view.removeEventListener?.('pointerup', release);
    view.removeEventListener?.('pointercancel', release);
    if (!drag) return;
    const pick = drag.chosen;
    drag = null;
    tell(null);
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
    // A silhouette: a click of its own (choose its format).
    if (event.target?.closest?.('.polar-mark')) return;
    const cell = nearest(pointOf(event));
    if (!cell) return;
    event.preventDefault();
    // (0.6.930) The graph takes the focus, for its keys after the click, but shows no ring for it: a press is no key
    // (after the keyboard, the browser lit the ring of a focus given by a script).
    svg.focus?.({ preventScroll: true, focusVisible: false });
    // (0.6.933) While the point is dragged, the frame itself follows: no dashed line.
    unforesee();
    drag = { chosen: { format: model.format, size: model.size } };
    view.addEventListener?.('pointermove', follow);
    view.addEventListener?.('pointerup', release);
    view.addEventListener?.('pointercancel', release);
    follow(event);
  }
  function choose(event) {
    if (!model || model.held) return;
    const id = event.target?.closest?.('.polar-mark')?.getAttribute('data-format');
    if (!id || id === model.format || model.formats.find(item => item.id === id)?.off) return;
    tell(null);
    unforesee();
    onFormat?.(id);
  }
  /** The keys of the graph: ← → the size beside in the format (not the refused ones), ↑ ↓ the format, Début, Fin. */
  function keys(event) {
    if (!model || model.held) return;
    const layout = fanLayout(model),
      ray = layout.rays.find(item => item.id === model.format),
      free = ray?.off ? [] : (layout.sizes[model.format] ?? []).filter(item => !item.fixed && !item.off),
      here = model.size?.width > 0 ? mpx(model.size) : null;
    let size = null,
      format = null;
    if (event.key === 'ArrowRight') size = here === null ? null : free.find(item => mpx(item) > here);
    else if (event.key === 'ArrowLeft') size = here === null ? null : free.filter(item => mpx(item) < here).at(-1);
    else if (event.key === 'Home') size = free[0];
    else if (event.key === 'End') size = free.at(-1);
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
    tell(null);
    unforesee();
    if (format) onFormat?.(format);
    else if (size && !same(size, model.size)) onPick?.(model.format, size, { live: false });
  }
  function build() {
    if (svg || typeof doc?.createElementNS !== 'function') return;
    svg = make('svg', { class: 'polar-graph', viewBox: `0 0 ${VIEW.width} ${VIEW.height}`, tabindex: 0, role: 'group' });
    svg.setAttribute('aria-roledescription', 'sélecteur de format et de résolution');
    svg.addEventListener('pointerdown', grab);
    svg.addEventListener('pointermove', hover);
    svg.addEventListener('pointerleave', () => {
      if (drag) return;
      tell(null);
      foresee(null);
    });
    svg.addEventListener('click', choose);
    svg.addEventListener('keydown', keys);
    panel.append(svg, bubble);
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
    // (0.6.932) Over its button, its middle on it, 8 px above (under it when there is no room).
    openPopup?.(panel, face, { prefer: 'above', align: 'center', gap: 8, view });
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
    tell(null);
    unforesee();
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
        // (0.6.930) Given back with its ring as it was: given by a script, the focus of a click lit it after the
        // keyboard.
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
