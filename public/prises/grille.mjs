/** La grille : seules les rangées proches de l’écran sont dans la page ; la taille des vignettes, Ctrl + molette, le mois. */
import { stripRatio } from '../reel-pictures.mjs';
import { put, sizeTile } from '../take-tile.mjs';
import { ROW, GAP, ROW_MIN, ROW_MAX, ROW_STEP, ZOOM_KEY, WHEEL_STEP, WHEEL_HOLD, rowOf, PILE_FOOT, FOLD_ROOM, WHEN_MS, AROUND, STEP, KEPT, WIDTH, HEIGHT, WAITING, monthOf, justify, layoutSheet } from './rangees.mjs';

export const setVar = (element, name, value) => element.style?.setProperty?.(name, value);
export function setupGrille(a) {
  // The creations shown, in their order (a pile folded: all its tries). (0.6.624) What the arrows of a take opened go
  // through: the takes the sheet shows, in its order (a pile folded: the one in sight).
  a.shown = [];
  const shownList = () => a.model.flatMap(item => (item.record ? [item.record] : []));

  // (0.6.598) ------------------------------------------------------------- the sheet in the page
  const grid = a.$('library-grid');
  /** What scrolls: the part of the page under its head (prises/archives.css, `#library-view > .library-creations`). */
  const scroller = () => grid.parentElement ?? null;
  // The tiles of the cards (card → kept), for the focus and the thumbnails to find their take.
  const owners = new WeakMap();
  // (0.6.621) `model`: the creations of the sheet in their order ({ key, ratio, date, record | bobine }).
  a.model = [],
    a.sheet = layoutSheet([], WIDTH),
    a.band = null, // { from, to }: the part of the sheet in the page, in its pixels
    a.drawn = 0, // the drawing of the sheet: what a tile says follows it
    a.focused = null, // the key of the tile that has the focus: never taken out of the page
    a.waiting = null; // the sheet that waits for the creations
  const inPage = new Map(); // key → kept: the tiles in the page
  const widthOf = () => grid.clientWidth || a.sheet.width || WIDTH;
  /** (0.6.621) The first row of the sheet whose foot is at `y` or under it (its rows are in their order, top down). */
  function rowAt(y) {
    const { lines } = a.sheet;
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
  const px = value => Math.round(value * 100) / 100 + 'px';
  // Where a tile is in its row, and its size (prises/tuile.css, `#library-grid .library-tile`).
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
      // is left of a row the sheet nearly never makes.
      // (0.6.841) By the rule of the tile, the same in the Studio (take-tile.mjs).
      sizeTile(kept, cell.w, line.height);
    }
    if (kept.position !== cell.item.position || kept.size !== a.sheet.size) {
      kept.position = cell.item.position;
      kept.size = a.sheet.size;
      kept.card.setAttribute('aria-posinset', String(cell.item.position));
      kept.card.setAttribute('aria-setsize', String(a.sheet.size));
    }
  }
  // Les écrans de rangées que la page tient au-dessus et au-dessous : moins, le temps des images qui suivent un saut.
  let reach = AROUND,
    widening = 0;
  const widen = () => {
    widening = 0;
    reach = Math.min(AROUND, reach + 0.5);
    paintWindow(true);
  };
  /**
   * The rows within two screens of the one shown in the page, and those of the tile that has the focus and of the take
   * whose deletion is asked; the others out of it. Again as soon as the screen has moved by a quarter of its height (STEP ; `force`: at once,
   * the sheet laid out again).
   */
  function paintWindow(force = false) {
    if (!a.loaded) return;
    const { top, height } = screenOf();
    // Un saut (la barre tirée, Origine, Fin) : ce qui se voit n'était pas dans la page. L'écran d'abord, le reste aux
    // images suivantes ; les cinq écrans d'un coup coûtaient 80 ms (mille prises, mesuré).
    const jumped = a.band && (top < a.band.from || (top + height > a.band.to && a.band.to < a.sheet.height));
    if (jumped && globalThis.requestAnimationFrame) reach = STEP;
    const above = a.band && (a.band.from <= 0 || top - (reach - STEP) * height >= a.band.from),
      under = a.band && (a.band.to >= a.sheet.height || top + (reach + 1 - STEP) * height <= a.band.to);
    if (!force && above && under) return;
    a.band = { from: top - reach * height, to: top + (reach + 1) * height };
    // (Une image passe d'abord : la demande de la suivante arrive avant que celle-ci ne soit dessinée.)
    if (reach < AROUND && !widening) widening = requestAnimationFrame(() => (widening = requestAnimationFrame(widen)));
    const pinned = [a.focused],
      rows = new Set(pinned.map(key => key && a.sheet.byKey.get(key)?.line.index).filter(Number.isInteger)),
      now = new Map(),
      tiles = [];
    for (let at = rowAt(a.band.from); at < a.sheet.lines.length && a.sheet.lines[at].top <= a.band.to; at++) rows.add(at);
    // (0.6.621) The tiles in the order of the sheet (that of the keyboard), each row whole.
    for (const at of [...rows].sort((a, b) => a - b)) {
      const line = a.sheet.lines[at];
      line.cells.forEach((cell, n) => {
        const { item } = cell,
          kept = item.bobine ? a.reel(item.bobine, item.key) : a.tile(item.record, item.key);
        place(kept, cell, line);
        if (item.record) paintPile(kept, item);
        a.paintChosen(kept);
        now.set(item.key, kept);
        tiles.push(kept.card);
        // (0.6.624) After the last try of a pile unfolded on this row: the line under them, then « Replier ».
        if (item.pile?.open && line.cells[n + 1]?.item.pile !== item.pile) tiles.push(foldOf(line, n));
      });
    }
    // (0.6.622) The fiche shown stays over the tiles while its take is in the page.
    if (a.ficheOn && now.get(a.ficheOn.key) !== a.ficheOn) a.hideFiche();
    put(grid, a.ficheOn ? [...tiles, a.fiche] : tiles);
    for (const [key, kept] of inPage) if (now.get(key) !== kept) leave(kept);
    for (const [key, kept] of now) {
      if (!inPage.has(key) && kept.lacks) a.watcher()?.observe(kept.card);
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
    kept.members = pile ? item.members.map(a.keyOf) : null;
    if (!pile && !kept.pileButton) return;
    if (!kept.pileButton) {
      kept.edges = ['is-far', 'is-near'].map(side => {
        const edge = a.node('span', 'library-edge ' + side);
        edge.setAttribute('aria-hidden', 'true');
        return edge;
      });
      kept.card.prepend(...kept.edges);
      const button = (kept.pileButton = a.node('button', 'library-pile'));
      button.type = 'button';
      kept.pileCount = a.node('span', 'library-pile-count');
      button.append(a.icon('pile'), kept.pileCount);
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
      const box = a.node('div', 'library-fold'),
        rule = a.node('span', 'library-fold-line'),
        button = a.node('button', 'library-fold-button');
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
    a.opened.set(kept.pile.id, kept.key);
    a.paintGrid({ keep: true, anchor: kept.key });
    if (had) a.focusKey(kept.key);
    showFold(kept.pile.id);
  }
  /**
   * (0.6.642) The line of a pile just unfolded and its « Replier », brought into sight when they fall under the bottom
   * of the screen: a pile on the last row in sight had its button under the window (y 722 at 1280 × 720). The sheet
   * moves just enough, never so far that its first try leaves the top.
   */
  function showFold(id) {
    const box = scroller(),
      tries = a.model.filter(item => item.pile?.id === id),
      first = tries[0] && a.sheet.byKey.get(tries[0].key)?.line,
      end = tries.find(item => item.last === true),
      line = end && a.sheet.byKey.get(end.key)?.line;
    if (!box || !first || !line) return;
    const top = grid.offsetTop || 0,
      over = top + line.top + line.height + PILE_FOOT - ((box.scrollTop || 0) + (box.clientHeight || 0));
    if (!(over > 0)) return;
    // (Moved by the page, not by the user: the month of the sheet is not said for it.)
    a.quietUntil = Date.now() + 150;
    box.scrollTop = Math.min((box.scrollTop || 0) + over, top + first.top);
    paintWindow();
  }
  /** « Replier les 3 essais »: one tile again, the favorite or the newest, which takes the focus the button had. */
  function fold(pile, button) {
    const had = globalThis.document?.activeElement === button;
    a.opened.delete(pile.id);
    a.paintGrid({ keep: true, anchor: pile.head });
    if (had) a.focusKey(a.model.find(item => item.pile?.id === pile.id)?.key ?? pile.head);
  }
  /** A tile out of the page: its thumbnail is no longer waited for. */
  function leave(kept) {
    kept.near = false;
    a.unwant(kept);
    if (a.watching) a.watching.unobserve(kept.card);
  }
  /** The tiles kept out of the page beyond KEPT go, the least recently seen first (never the sound that plays). */
  function trim() {
    let over = a.cards.size - inPage.size - KEPT;
    if (over <= 0) return;
    for (const [key, kept] of a.cards) {
      if (over <= 0) break;
      if (inPage.has(key) || kept === a.ficheOn) continue;
      a.cards.delete(key);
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
        mine = held && a.sheet.byKey.get(held)?.line,
        line = mine && mine.top + mine.height > top && mine.top < top + height ? mine : a.sheet.lines[rowAt(top + 0.5)];
      if (line) anchor = { key: line === mine ? held : line.cells[0].item.key, offset: line.top - top };
    }
    // La grille reposée de zéro (ouverture, filtre, taille) : l’écran d’abord, le reste aux images suivantes, comme
    // après un saut. À grande fenêtre, ses cinq écrans d’un coup coûtaient trois fois plus à l’ouverture.
    // (Les prises tout juste lues aussi : la page n'en avait encore aucune.)
    if ((!keep || !inPage.size) && globalThis.requestAnimationFrame) reach = STEP;
    a.sheet = layoutSheet(a.model, widthOf(), a.row);
    setVar(grid, '--sheet-height', px(a.sheet.height));
    const found = anchor && a.sheet.byKey.get(anchor.key);
    if (found) {
      // (0.6.621) Moved by the page, not by the user: the month of the sheet is not said for it.
      a.quietUntil = Date.now() + 150;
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
  const zoom = a.$('library-zoom');
  Object.assign(zoom, { min: String(ROW_MIN), max: String(ROW_MAX), step: String(ROW_STEP) });
  function sayZoom() {
    if (zoom.value !== String(a.row)) zoom.value = String(a.row);
    zoom.setAttribute('aria-valuetext', Math.round((a.row / ROW) * 100) + ' %');
  }
  sayZoom();
  /**
   * The take the sheet keeps in place while its rows change height: the one under `pointer` ({ x, y } from the left of
   * the sheet and the top of what scrolls it), or the first of the row at the top of the screen; `at`: how far under
   * that top, `part`: which part of its height is there. None at the very top of the sheet without a pointer.
   */
  function spotAt(pointer = null) {
    const box = scroller();
    if (!a.loaded || !box || !a.sheet.lines.length) return null;
    if (!pointer && !(box.scrollTop > (grid.offsetTop || 0))) return null;
    const at = pointer ? Math.max(0, Math.min(box.clientHeight || 0, pointer.y)) : 0,
      y = (box.scrollTop || 0) - (grid.offsetTop || 0) + at,
      line = a.sheet.lines[Math.min(a.sheet.lines.length - 1, rowAt(y))],
      cell =
        (pointer && line.cells.find(item => pointer.x < item.x + item.w + GAP / 2)) ||
        (pointer ? line.cells.at(-1) : line.cells[0]);
    return { key: cell.item.key, at, part: Math.max(0, Math.min(1, (y - line.top) / line.height)) };
  }
  /** The rows `next` px high; `spot` (spotAt): the take that stays where it is on the screen. */
  function zoomTo(next, spot = spotAt()) {
    const to = rowOf(next);
    if (to === a.row) return sayZoom();
    a.row = to;
    a.remember(ZOOM_KEY, a.row === ROW ? '' : String(a.row));
    sayZoom();
    a.hideFiche();
    if (!a.loaded) {
      a.waiting = null;
      return paintWaiting();
    }
    // (A bobine: its strip as high as the rows.)
    for (const item of a.model) if (item.bobine) item.ratio = stripRatio(a.row, item.pictures);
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
    const next = rowOf(a.row - steps * ROW_STEP);
    // (At an end, nothing waits: the first notch back counts.)
    if (next === a.row) wheel.sum = 0;
    const where = wheel.pointer ? wheel.pointer.x + ' ' + wheel.pointer.y : '',
      now = Date.now(),
      same = wheel.spot && where === wheel.where && now - wheel.when < WHEEL_HOLD && a.sheet.byKey.has(wheel.spot.key);
    if (!same) wheel.spot = spotAt(wheel.pointer);
    Object.assign(wheel, { where, when: now });
    zoomTo(next, wheel.spot);
  }
  a.$('library-view').addEventListener?.(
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
    if (!a.loaded) return paintWaiting();
    const width = grid.clientWidth;
    if (width && Math.abs(width - a.sheet.width) > 0.5) relayout(true);
    else paintWindow();
  }
  // (0.6.621) ----------------------------------------------------- the month beside the handle of the bar
  // While the sheet scrolls (the wheel, the keys, the handle of its bar dragged), a small label follows the handle at
  // the right: the month and the year of the first row in sight (« NOV. 2026 »), in mono on a little glass. It fades
  // WHEN_MS after the sheet stops (prises/archives.css), and never takes room in the page.
  const when = a.$('library-when');
  let whenTimer = 0;
    a.quietUntil = 0;
  function sayWhen() {
    const box = scroller();
    if (!a.loaded || !box || !a.sheet.lines.length || !(box.scrollHeight > box.clientHeight + 1)) return hideWhen();
    const { top } = screenOf(),
      first = a.sheet.lines[rowAt(top + 0.5)],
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
      a.hideFiche();
      paintWindow();
      if (Date.now() >= a.quietUntil) sayWhen();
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
      if (owners.has(element)) return void (a.focused = owners.get(element).key ?? null);
  });
  grid.addEventListener?.('focusout', event => {
    if (!grid.contains?.(event.relatedTarget)) a.focused = null;
  });
  /** (0.6.598) The sheet while the creations are read: empty tiles under the grain, as many as fill the screen. */
  function paintWaiting() {
    const width = widthOf(),
      { height } = screenOf();
    if (!a.waiting || a.waiting.width !== width) {
      // (0.6.830) At the height of the rows as they are (the smallest: more of them fill the screen).
      const many = Array.from({ length: Math.ceil((4 * ROW * ROW) / (a.row * a.row)) }, () => WAITING).flat(),
        items = many.map((ratio, at) => ({ key: 'waiting-' + at, ratio })),
        lines = justify(items, width, { row: a.row }).lines.filter(line => line.top < Math.max(height, HEIGHT)),
        tiles = [];
      // (0.6.621) Its tiles in the sheet itself, as the takes will be, kept from the eyes of a screen reader.
      for (const line of lines)
        for (const cell of line.cells) {
          const card = a.node('article', 'library-tile is-waiting');
          card.setAttribute('aria-hidden', 'true');
          card.append(a.node('span', 'library-pick'));
          [cell.x, line.top, cell.w, line.height].forEach((value, n) => setVar(card, TILE[n], px(value)));
          tiles.push(card);
        }
      const last = lines.at(-1);
      a.waiting = { width, tiles, height: last ? last.top + last.height : 0 };
    }
    grid.setAttribute('aria-busy', 'true');
    setVar(grid, '--sheet-height', px(a.waiting.height));
    put(grid, a.waiting.tiles);
  }

  Object.assign(a, { shownList, grid, scroller, owners, widthOf, rowAt, screenOf, setVar, px, place, paintWindow, leave, relayout, zoomTo, paintWaiting, inPage, folds });
}
