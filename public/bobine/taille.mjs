/**
 * Le format et la résolution de la bobine : ses tailles, celles que les modèles de ses prises à créer ne font pas, celle qu'elle
 * prend de sa première vidéo, et ce qui la fixe. `b` : la bobine (montage.mjs).
 */
import { FORMATS, sizeLabel, sizeRefusal, sizeTag } from '../formats.mjs';
import { isTodo, montageShapeOf, montageSizeChoices, montageSizeIn, sizeHeld, usualSize } from '../montage-model.mjs';
import { cadreDuFormat } from '../studio/format.mjs';

export function setupTaille(b) {
  // (0.6.519) The bobines whose format or resolution was chosen here by hand: they no longer take those of their
  // first video (firstShape). Kept while the page lives; the file has no place for it (axolithe-store/bobines/modele.rs keeps its
  // own fields).
  const handSized = new Set();
  // (0.6.867, maquette « Polar V2 ») The format and the resolution of the bobine under its screen, in one button and its
  // quarter of a circle (public/studio/format.mjs), as in the Studio: made once, put again in each bar drawn.
  let reelPicker = null;
  const pickerOf = () =>
    (reelPicker ??= cadreDuFormat({
      onPick: (format, size, { live }) => {
        // (0.6.868) While the point is held, the frame of the screen follows it; let go, the
        // bobine takes the size.
        if (live) b.frameTo(size);
        else shapeTo(format, `${size.width}x${size.height}`);
      },
      onFormat: format => formatTo(format),
    }));
  /** (0.6.867) What the button of the format of the bobine shows: its eight formats, the sizes of each (sizeLines), its own. */
  function reelModel() {
    if (!b.montage) return null;
    return {
      tip: 'Dimensions de la bobine',
      label: 'Format et résolution de la bobine',
      formats: FORMATS.map(format => ({ id: format.id, ratio: format.ratio, off: '' })),
      format: b.montage.format,
      size: { width: b.montage.width, height: b.montage.height },
      sizes: format => (format === b.montage.format ? sizeLines() : montageSizeChoices(format, sizeRefused)),
      held: heldWhy() || (b.busy() ? 'La bobine est en cours de création.' : ''),
    };
  }
  /** (0.6.867) The format of the bobine chosen, its resolution kept (montageSizeIn). */
  function formatTo(format) {
    if (!b.montage || heldWhy() || format === b.montage.format) return;
    handSized.add(b.montage.id);
    b.change({ ...b.montage, format, ...montageSizeIn(b.montage, format, sizeRefused) });
  }
  /** (0.6.867) A format and one of its sizes (« 1344x768 ») chosen at once. */
  function shapeTo(format, value) {
    if (!b.montage || heldWhy()) return;
    if (format === b.montage.format) return void (chooseSize(value) || sayFormat(b.live.format));
    const line = montageSizeChoices(format, sizeRefused).find(item => `${item.width}x${item.height}` === value);
    if (!line || line.off) return;
    handSized.add(b.montage.id);
    b.change({ ...b.montage, format, width: line.width, height: line.height });
  }
  /**
   * (0.6.519, question 4 of the maquette « format et résolution ») `next` with the format and the size of its first
   * video (montageShapeOf), when it lays it on this bobine while it is empty, at the size a new bobine has (16:9 ·
   * 720p), and nothing was chosen here by hand: a film of portrait clips becomes a portrait film by itself. Else
   * `next` as it is. (The usual size stands for « chosen by nobody » once the page is reloaded: the file does not
   * say who chose it.)
   */
  function firstShape(next) {
    const usual = usualSize('16:9');
    if (b.montage.plans.length || next.id !== b.montage.id || handSized.has(b.montage.id) || !sizeHeld(next)) return next;
    if (b.montage.format !== '16:9' || b.montage.width !== usual.width || b.montage.height !== usual.height) return next;
    const video = next.plans.find(plan => plan.kind === 'video' && !isTodo(plan)),
      record = b.recordOf(video?.source),
      output = b.outputOf(video?.source) ?? {},
      shape = montageShapeOf(output.width ?? record?.parameters?.width, output.height ?? record?.parameters?.height);
    return shape ? { ...next, ...shape } : next;
  }
  /**
   * The format of the bobine in its list: the one chosen, what the list shows of it (« 16:9 », glass-menu.mjs), and
   * whether it can be changed.
   */
  function sayFormat(format) {
    // (0.6.519) Its face says the format alone (« 16:9 »), the resolution has its own list; each line of the list says
    // the size the bobine would take in it, its resolution kept (montageSizeIn). A fixed size greys them (heldWhy).
    const held = heldWhy();
    for (const option of format.options ?? format.children ?? []) {
      const size = option.value === b.montage.format ? b.montage : montageSizeIn(b.montage, option.value, sizeRefused);
      if (size) Object.assign(option.dataset, { face: option.value, note: `${size.width} × ${size.height}` });
      delete option.dataset.faceMore;
      shut(option, held && option.value !== b.montage.format ? held : '');
    }
    holdList(format, held, 'Format de la bobine');
    // (Set even when it is the same: the list of glass says its face again, its size perhaps another.)
    format.value = b.montage.format;
    format.disabled = b.busy();
    if (b.live.resolution) sayResolution(b.live.resolution);
    reelPicker?.update(reelModel());
  }
  /**
   * (0.6.865, his word of 10/12) The list of the resolution: every size of its format (montageSizeChoices), each line
   * its pixels (« 1344 × 768 ») and the usual name of the size in its note (« 720p »), as the bar of the Studio says
   * them; one a model of its takes to create does not make greyed with why (sizeRefused: « Wan 2.2 fait au plus 1280 px
   * de côté. »). The size of a bobine of before that is none of them, a line of its own among them.
   */
  function sizeLines() {
    const lines = montageSizeChoices(b.montage.format, sizeRefused),
      own = lines.some(line => line.width === b.montage.width && line.height === b.montage.height);
    // (0.6.931) Out of the lists: the button of the format leaves it out of its scale, which does not move with it.
    if (!own) lines.push({ width: b.montage.width, height: b.montage.height, off: sizeRefused(b.montage), outside: true });
    return lines
      .sort((a, b) => a.width * a.height - b.width * b.height)
      .map(line => ({ ...line, value: `${line.width}x${line.height}`, label: sizeLabel(line), tag: sizeTag(line) }));
  }
  /**
   * (0.6.865) Why no take to create of this bobine can be made at `size` by its model: the first model of a new take
   * that does not make it (its `limits`, as the Studio greys it: sizeRefusal), '' when they all do. A suite keeps the
   * size of its video; a model this computer cannot run says its own reason on its card.
   */
  function sizeRefused(size) {
    for (const plan of b.montage?.plans ?? []) {
      if (!isTodo(plan) || b.verbOf(plan) !== 'create_video') continue;
      const id = b.modelFor('create_video', b.familyOf(plan)),
        tool = id ? b.workflowOf('create_video', id) : null,
        why = tool?.limits ? sizeRefusal(size, tool.limits, tool.name) : '';
      if (why) return why;
    }
    return '';
  }
  /** (0.6.865) The size `value` (« 1344x768 ») chosen for the bobine, if it may be: true when it is now its size. */
  function chooseSize(value) {
    const line = sizeLines().find(item => item.value === value);
    if (!b.montage || !line || line.off || heldWhy()) return false;
    // (Chosen by hand, even the size it has: its first video no longer gives it its own, handSized.)
    handSized.add(b.montage.id);
    if (line.width !== b.montage.width || line.height !== b.montage.height)
      b.change({ ...b.montage, width: line.width, height: line.height });
    return true;
  }
  function sayResolution(select) {
    const held = heldWhy(),
      lines = sizeLines(),
      chosen = `${b.montage.width}x${b.montage.height}`;
    const key = lines.map(line => line.value).join('|');
    if (select.dataset.lines !== key) {
      select.dataset.lines = key;
      select.replaceChildren(
        ...lines.map(line => {
          const option = Object.assign(b.node('option', '', line.label), { value: line.value });
          Object.assign(option.dataset, { face: line.label, note: line.tag });
          return option;
        }),
      );
    }
    for (const option of select.options ?? select.children ?? []) {
      const line = lines.find(item => item.value === option.value);
      option.selected = option.value === chosen;
      // (The size it has stays choosable even when refused: greyed, it would read as no size at all.)
      shut(option, option.value === chosen ? '' : line?.off || (held ? held : ''));
    }
    holdList(select, held, 'Résolution de la bobine');
    // (Its own size refused by a model of its takes: said in the bubble of the list, as on the card of the take.)
    const refused = lines.find(line => line.value === chosen)?.off;
    if (refused && !held) select.title = `${sizeLabel(b.montage)} : ${refused}`;
    select.value = chosen;
    select.disabled = b.busy();
  }
  /** (0.6.519) An option that cannot be chosen, with why in its bubble (glass-menu.mjs); `why` '' lets it be chosen. */
  function shut(option, why) {
    option.disabled = Boolean(why);
    if (why) option.title = why;
    else option.removeAttribute?.('title');
  }
  /**
   * (0.6.519, question 3 of the maquette) A list of the size greyed while the size is fixed, why in its bubble
   * (« Taille fixée : … Retirez-les pour la changer. »): it still opens, its other lines greyed with the same why.
   * Not disabled: a button disabled says nothing under the pointer. Its own words in its bubble else (the bubble
   * keeps the last one set).
   */
  function holdList(select, held, words) {
    // (Its other classes kept: the one the list of glass gives it once it is shown as a button hides it.)
    const named = (select.className.replace(/(^|\s)is-held(?=\s|$)/g, '') + (held ? ' is-held' : '')).trim();
    if (select.className !== named) select.className = named;
    const tip = held || words;
    if (select.getAttribute?.('title') !== tip && select.dataset?.tip !== tip) select.title = tip;
    if (held) select.setAttribute?.('aria-description', held);
    else select.removeAttribute?.('aria-description');
  }
  /**
   * (0.6.519) Why the format and the resolution of the bobine cannot be changed: a video is laid on it (sizeHeld).
   * « Taille fixée : la bobine a déjà des vidéos, en 16:9 · 720p · 1344 × 768. Retirez-les pour la changer. » ''
   * when they can.
   */
  function heldWhy() {
    if (!sizeHeld(b.montage)) return '';
    const said = [b.montage.format, sizeLabel(b.montage)].filter(Boolean);
    return `Taille fixée : la bobine a déjà des vidéos, en ${said.join(' · ')}. Retirez-les pour la changer.`;
  }
  /** Son bouton sous l'aperçu, tel qu'elle est maintenant. */
  function pickerNow() {
    const picker = pickerOf();
    picker.update(reelModel());
    return picker.element;
  }
  return { formatTo, shapeTo, firstShape, sayFormat, sizeLines, sizeRefused, chooseSize, heldWhy, pickerNow };
}
