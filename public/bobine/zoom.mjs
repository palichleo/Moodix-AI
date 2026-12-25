/**
 * La bande à l'écran : sa règle, son zoom et son défilement, sa taille mesurée une fois pour ses images, et le glissement de ses
 * plans d'une place à l'autre. `b` : la bobine (montage.mjs).
 */
import { icone } from '../composants/noeud.mjs';
import { rulerMarks, rulerWord } from '../montage-model.mjs';

const ZOOM_MAX = 16;
const ZOOM_STEP = 1.5;
// How wide the timeline is guessed before it was ever measured on the screen (paintFilms), in pixels.
const WIDE_GUESS = 1000;
// (0.6.169) How long the takes of the timeline slide to their new place, in milliseconds.
const SLIDE = 180;
// (0.6.173, « ça saute ») At its fastest at once, then slower and slower: a sixth of the way at the first
// image of the screen. (The curve of 0.6.169 went more than a third of the way at the first, two thirds
// at the second: a jump, then a crawl.)
const SLIDING = 'cubic-bezier(0.25, 0.46, 0.45, 0.94)';
// (0.6.169) How far the take in the hand must jump, in pixels, to slide there rather than follow it
// (0.6.173: further than the hand itself went, which may go fast).
const JUMP = 24;

export function setupZoom(b) {
  // (0.6.149) How much the timeline is zoomed (1: the whole bobine), and how far it is scrolled.
  let zoom = 1,
    scrolled = 0,
    // How wide the track of the takes is on the screen, in pixels, as last measured (paintFilms): what the marks of the
    // ruler and the pictures of the takes are laid by. 0 before it was measured.
    laneWidth = 0,
    // La hauteur de leurs images à l'écran ; 0 tant que la bobine est repliée.
    laneSide = 0,
    // (A window resized: measured again a moment after.)
    resized = null,
    // Ce qui dit que la piste des plans a changé de taille.
    taille = null;
  Object.defineProperties(b, { laneWidth: { get: () => laneWidth }, laneSide: { get: () => laneSide } });
  // (0.6.173) The slides going on: for a take or a photo of the timeline (`id|rank`), where it left from
  // and where it goes on the screen, and since when. The takes move at each change (a take that follows the
  // hand: at each move): a slide goes on from where it was, it does not begin again.
  const flights = new Map(),
    motions = new Set(),
    enMouvement = motion => {
      if (motion) motions.add(motion);
      return motion;
    };
  /** The marks of the ruler, for the width the timeline has on the screen (laneWidth; guessed before it was measured). */
  function sayRuler(ruler = b.live.ruler) {
    if (!ruler) return;
    const whole = b.span(),
      wide = laneWidth || WIDE_GUESS * zoom;
    if (b.live.regle === whole + '|' + wide) return;
    b.live.regle = whole + '|' + wide;
    ruler.replaceChildren(
      ...rulerMarks(whole, wide).map(({ at, tier }) => {
        // (0.6.939, maquette « la barre du haut ») The time over the middle of its mark, but « 0:00 », at its right: the
        // column of the tracks would cut it.
        const tick = b.node('span', 'montage-tick is-' + tier + (at === 0 ? ' is-start' : ''), tier === 'label' ? rulerWord(at) : '');
        tick.style.left = b.percent(at);
        return tick;
      }),
    );
  }
  /**
   * Once the timeline is on the page: how wide its track of the takes is, how high their pictures, and when that changed
   * (its first time, the window resized, the timeline zoomed, la bobine ouverte ou tirée), its ruler and the pictures of
   * its takes laid again for it.
   */
  function paintFilms() {
    const width = b.live.lane?.isConnected === false ? 0 : (b.live.lane?.getBoundingClientRect?.()?.width ?? 0);
    if (!(width > 0)) return;
    const side = Math.round(b.live.paints?.find(({ frames }) => frames)?.frames.getBoundingClientRect?.()?.height || laneSide),
      meme = Math.abs(width - laneWidth) < 0.5;
    if (meme && side === laneSide) return;
    [laneWidth, laneSide] = [width, side];
    if (!meme) sayRuler();
    for (const entry of b.live.paints ?? []) b.paintPiece(entry);
  }
  /** The window resized, la bobine ouverte ou tirée (elle grandit en 0,3 s) : the timeline measured again a moment after. */
  function onResize() {
    if (resized !== null) b.timers.clear(resized);
    resized = b.timers.set(() => {
      resized = null;
      paintFilms();
      fitBar();
    }, 150);
  }
  /** Le zoom dans le coin de la bande : − et +, et une glissière entre les deux ; tout à gauche, toute la bobine. Et la molette. */
  function poserLeZoom({ zooms, reel, inner }) {
    const less = b.button('bouton-icone bobine-zoom-button', '', () => zoomTo(zoom / ZOOM_STEP)),
      more = b.button('bouton-icone bobine-zoom-button', '', () => zoomTo(zoom * ZOOM_STEP), null, 'Voir de plus près (Ctrl + molette)'),
      range = b.node('input', 'bobine-zoom-range');
    less.append(icone('moins', 'petite'));
    more.append(icone('plus', 'petite'));
    Object.assign(range, { type: 'range', min: '0', max: '100', step: '1' });
    range.setAttribute('aria-label', 'Zoom de la bobine');
    range.oninput = () => zoomTo(ZOOM_MAX ** (Number(range.value) / 100));
    zooms.append(less, range, more, b.node('span', 'bobine-zoom-rule'));
    b.live.zoom = { inner, reel, less, more, range };
    sayZoom();
    // (How far it is scrolled is given back once it is on the page: draw, update.)
    reel.onscroll = () => (scrolled = reel.scrollLeft);
    reel.onwheel = event => {
      if (event.ctrlKey) {
        event.preventDefault?.();
        return zoomTo(zoom * (event.deltaY < 0 ? 1.25 : 0.8), event.clientX);
      }
      // (Zoomed, the wheel scrolls it from side to side.)
      if (zoom > 1 && Math.abs(event.deltaY) > Math.abs(event.deltaX ?? 0)) {
        event.preventDefault?.();
        reel.scrollLeft = scrolled = Math.max(0, (reel.scrollLeft ?? 0) + event.deltaY);
      }
    };
  }
  /** La piste des plans remesurée quand elle change de taille, jusqu'à `oublierLaTaille`. */
  function suivreLaTaille() {
    taille?.disconnect();
    taille = b.page?.ResizeObserver ? new b.page.ResizeObserver(onResize) : null;
    taille?.observe(b.live.lane);
  }
  function oublierLaTaille() {
    if (resized !== null) b.timers.clear(resized);
    resized = null;
    taille?.disconnect();
  }
  /** (0.6.149) The timeline zoomed stays where it was scrolled: set once it is on the page. */
  function remettreLeDefilement() {
    if (b.live.reel) b.live.reel.scrollLeft = scrolled;
  }
  const auZoom = () => ({ zoom, scrolled });
  /** Le zoom, là où il se voit : la largeur de la piste, ses deux boutons et sa glissière. */
  function sayZoom() {
    const { inner, less, more, range } = b.live.zoom ?? {};
    if (!inner) return;
    const pressed = b.page?.document?.activeElement;
    inner.style.setProperty?.('--zoom', String(zoom));
    b.live.zoom.reel.dataset.zoomed = String(zoom > 1);
    less.disabled = zoom <= 1;
    more.disabled = zoom >= ZOOM_MAX;
    less.title = zoom <= 1 ? 'Toute la bobine est là' : 'Voir plus large';
    less.setAttribute('aria-label', less.title);
    range.value = String(Math.round((100 * Math.log(zoom)) / Math.log(ZOOM_MAX)));
    // (Éteint sous le doigt, il perdait les touches de la bobine.)
    if (pressed === less || pressed === more) b.holdFocus(pressed.disabled ? b.root : pressed);
  }
  /**
   * (0.6.149) The timeline zoomed to `wanted` (1: the whole bobine, up to ZOOM_MAX), the instant under
   * `clientX` (the pointer; by default the middle of what is shown) staying where it is on the screen.
   */
  function zoomTo(wanted, clientX = null) {
    const next = Math.min(ZOOM_MAX, Math.max(1, Math.round(wanted * 100) / 100));
    if (next === zoom || !b.parts) return;
    const reelBox = b.live.reel?.getBoundingClientRect?.(),
      x = clientX ?? (reelBox ? reelBox.left + reelBox.width / 2 : 0),
      box = b.live.lane?.getBoundingClientRect?.(),
      time = box?.width ? ((x - box.left) / box.width) * b.span() : b.head;
    zoom = next;
    if (zoom === 1) scrolled = 0;
    // (Rien n'est redessiné : la glissière partait de sous la main au premier pas, et une longue bobine se refaisait à chaque cran.)
    sayZoom();
    if (b.live.reel) b.live.reel.scrollLeft = scrolled;
    paintFilms();
    fitBar();
    const after = b.live.lane?.getBoundingClientRect?.();
    if (zoom > 1 && after?.width && b.live.reel) b.live.reel.scrollLeft = scrolled = Math.max(0, (b.live.reel.scrollLeft ?? 0) + after.left + (time / b.span()) * after.width - x);
  }
  /**
   * (0.6.155) The bar of the take chosen never lies over its photos nor their empty places (capture 78:
   * its trash covered the place of the start): centred, it does when the take is narrow; it then goes
   * into the take, at its top. Measured once on the page.
   */
  function fitBar() {
    const { bar, id } = b.live.pop ?? {};
    if (!bar?.isConnected || !bar.getBoundingClientRect) return;
    const box = bar.getBoundingClientRect();
    if (!box.width) return;
    const over = (b.live.pieces?.get(id) ?? []).slice(1).some(pin => {
      const at = pin.getBoundingClientRect();
      return at.width > 0 && at.left < box.right - 1 && at.right > box.left + 1;
    });
    bar.dataset.inside = String(over);
  }
  /**
   * (0.6.169) Where each take of the timeline and its photos are on the screen now, and at what scale; null
   * when nothing will slide (an edge pulled or a take drawn: what touches it follows the hand; the motion
   * reduced), the page not measured for nothing.
   */
  function placesNow() {
    if (['trim', 'draw'].includes(b.gesture)) return null;
    if (b.page?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches || b.page?.document?.documentElement?.dataset?.motion === 'fige') return null;
    const places = new Map();
    for (const [id, elements] of b.live.pieces ?? [])
      elements.forEach((element, at) => {
        const box = element?.getBoundingClientRect?.();
        if (box?.width > 0) places.set(id + '|' + at, box.left);
      });
    return { places, span: b.span(), zoom };
  }
  /**
   * (0.6.169) « C'est fluide et ça colle tout seul » : the takes a change moves slide from where they were
   * to their place (a take laid before them, one taken away, one dragged among them), the one in the hand
   * too when it jumps past a neighbour; a take that comes appears softly. Not when the scale changed, nor
   * when placesNow measured nothing.
   * (0.6.173, « ça zozote, ça saute quand on drag des prises ») The timeline is drawn again at each change,
   * so at each move of a hand that drags a take: a slide going on then goes on (`flights`), from where it
   * left and at the time it has reached. It began again each time, and never went further than its first
   * image while the hand moved: the takes waited where they were, then jumped once the hand stopped.
   */
  function slide(before) {
    for (const motion of motions) motion.cancel?.();
    motions.clear();
    if (!before?.places.size || before.span !== b.span() || before.zoom !== zoom) return void flights.clear();
    const at = b.now();
    for (const [key, flight] of flights) if (at - flight.since >= SLIDE) flights.delete(key);
    for (const [id, elements] of b.live.pieces ?? []) {
      elements.forEach((element, rank) => {
        if (typeof element?.animate !== 'function') return;
        const key = id + '|' + rank,
          box = element.getBoundingClientRect(),
          was = before.places.get(key);
        if (!(box.width > 0)) return;
        if (was === undefined) {
          flights.delete(key);
          if (!b.held) enMouvement(element.animate([{ opacity: 0, transform: 'scale(0.97)' }, { opacity: 1, transform: 'none' }], { duration: SLIDE, easing: SLIDING }));
          return;
        }
        // (The take in the hand follows it as it goes; it slides only when it jumps, past a neighbour:
        // when it goes further than the hand itself did.)
        const to = box.left,
          slack = id === b.moving ? Math.abs(b.strode) + JUMP : 0.5,
          going = flights.get(key);
        let flight = null;
        // Going where it went already (the take in the hand: as the hand goes): the same slide, further on.
        if (going && Math.abs(to - going.to) <= slack) flight = { from: going.from + (to - going.to), to, since: going.since };
        // Going elsewhere: a slide from where it is now.
        else if (Math.abs(to - was) > slack) flight = { from: was, to, since: at };
        if (!flight) return void flights.delete(key);
        flights.set(key, flight);
        const motion = enMouvement(element.animate([{ transform: `translateX(${flight.from - to}px)` }, { transform: 'none' }], { duration: SLIDE, easing: SLIDING }));
        if (motion && at > flight.since) motion.currentTime = at - flight.since;
      });
    }
  }
  return { sayRuler, paintFilms, onResize, poserLeZoom, suivreLaTaille, oublierLaTaille, remettreLeDefilement, auZoom, zoomTo, fitBar, placesNow, slide };
}
