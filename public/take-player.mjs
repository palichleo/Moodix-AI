/**
 * The player of a take opened (16/11, capture 33): none of the browser's controls. The round ▶ in
 * the middle of the picture (a click on the picture pauses it); at its foot, a fine line of progress
 * in the accent (a click or a drag goes there, the arrows of the keyboard too), the time in mono
 * (« 02.00 / 06.04 »), and the sound, on or off. A sound has the same bar, its ▶ at the left.
 *
 * (0.6.97) The only player of a clip on the page: the user wants none of the browser's anywhere
 * (« le nôtre est tellement meilleur »). A card of the chat, the screen of the Studio and a video
 * joined to a message play with this one too (`clipPlayer`), with « Voir en grand » at the end of
 * its bar: the take in its window, which is the large view (there is no full screen; the window of
 * a take has none either). What its size leaves room for is in moodix.css: narrow, the time and the
 * buttons go over the line; tiny, the ▶ and the line alone. With the keyboard: the ▶ (Entrée,
 * Espace), which stays in the hand while the clip plays, as « pause »; on the line ← → a second,
 * Page ↑ ↓ a tenth, Début and Fin, and Espace plays or pauses; the sound; « Voir en grand ».
 */
export const figures = value => {
  // Au centième le plus proche, comme `mono` (montage-model.mjs) et le Studio : une durée se dit partout pareil.
  const seconds = Math.max(0, Math.round((Number(value) || 0) * 100) / 100);
  if (seconds >= 60) return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
  return seconds.toFixed(2).padStart(5, '0');
};
/** « 02.00 / 06.04 »: where the take is, and how long it lasts. */
export const playerTime = (current, total) => figures(current) + ' / ' + figures(total);
/** How far ← and → go in a clip, in seconds. */
export const STEP = 1;
const WINDOW_ICONS = { play: '#k-play', pause: '#k-pause', sound: '#k-vol', fullscreen: '#k-plein' };

/**
 * What would bring the browser's player back to a video, taken away (0.6.97): its controls, the
 * picture-in-picture and the casting it offers by itself. Its menu (a right click) is refused where
 * the video is shown: its « Afficher les commandes » showed them.
 */
function quiet(element) {
  element.removeAttribute?.('controls');
  element.controls = false;
  element.disablePictureInPicture = true;
  element.disableRemotePlayback = true;
  element.setAttribute?.('controlslist', 'nodownload nofullscreen noremoteplayback');
}
const noMenu = event => event?.preventDefault?.();
/** A clip shown as its first picture only (a tile of the Pellicule, a take cited): never a player of the browser. */
export function stillClip(video) {
  quiet(video);
  video.addEventListener?.('contextmenu', noMenu);
  return video;
}

/**
 * `onExpand`: « Voir en grand » at the end of the bar (a card: the take in its window). `label`:
 * the name of the player for a screen reader (« Lecteur · PRISE 12 »); `what`: what its line is
 * the position in (« la prise », « la vidéo »). (0.6.611, the window of a take) `inline`: a ▶ at the start of the bar
 * too; `fullscreen()`: the element shown in full screen by a button at the end of the bar.
 * `neuf` : dans le fil du Chat (chat/creations/) : les icônes de la maquette, « pause » dans le même rond, et un clic sur
 * l'image ouvre la prise en grand au lieu de la lire.
 */
export function setupTakePlayer({
  host,
  node,
  onExpand = null,
  label = '',
  what = 'la prise',
  inline = false,
  fullscreen = null,
  neuf = false,
}) {
  if (!host) return { attach() {}, detach() {}, toggle: () => false, element: null };
  const symbol = name => {
    const page = globalThis.document;
    if (!page?.createElementNS) return node('span', 'take-player-icon');
    const svg = page.createElementNS('http://www.w3.org/2000/svg', 'svg'),
      use = page.createElementNS('http://www.w3.org/2000/svg', 'use');
    svg.setAttribute('aria-hidden', 'true');
    // Dans la fenêtre d'une prise, les icônes de la maquette (« k- »).
    use.setAttribute('href', ((inline || neuf) && WINDOW_ICONS[name]) || '#i-' + name);
    svg.append(use);
    return svg;
  };
  const play = node('button', 'take-play take-player-play'),
    bar = node('div', 'take-player-bar'),
    seek = node('input', 'take-player-seek'),
    time = node('span', 'take-player-time', playerTime(0, 0)),
    sound = node('button', 'take-player-sound'),
    expand = onExpand ? node('button', 'take-player-expand') : null;
  play.type = sound.type = 'button';
  Object.assign(seek, { type: 'range', min: '0', max: '1000', step: '1', value: '0' });
  seek.setAttribute('aria-label', 'Position dans ' + what);
  sound.append(symbol('sound'));
  // (0.6.913) In the window of a take, as the maquette has it: the time before the line.
  bar.append(...(inline ? [time, seek] : [seek, time]), sound);
  if (expand) {
    expand.type = 'button';
    expand.append(symbol('act-open'));
    expand.setAttribute('aria-label', 'Voir en grand');
    expand.title = 'Voir en grand : la prise dans sa fenêtre, avec ses détails';
    bar.append(expand);
    host.classList.add('has-expand');
  }
  // (0.6.611) The ▶ of the bar, and the full screen (the window of a take: claude_design, planche Vidéo 9:16).
  const small = inline ? node('button', 'take-player-small') : null,
    whole = fullscreen ? node('button', 'take-player-whole') : null;
  if (small) {
    small.type = 'button';
    small.append(symbol('play'));
    bar.prepend(small);
  }
  if (whole) {
    whole.type = 'button';
    whole.append(symbol('fullscreen'));
    bar.append(whole);
  }
  // (0.6.913, « voir une prise ») In the window of a take, its time in two parts: « 04.02 », then « / 15.04 S » in grey
  // (moodix.css); « S » for seconds, not past a minute (« 1:05 / 1:45 »). In the Chat, « 04.02 / » is there only while it
  // plays or is pointed at (chat/creations/creations.css).
  const passed = inline || neuf ? node('span', 'take-player-passed') : null,
    lasting = passed && node('span', 'take-player-length');
  if (passed) time.replaceChildren(passed, lasting);
  const sayTime = (current, total) => {
    const said = playerTime(current, total);
    if (!passed) return void (time.textContent = said);
    const [now, all] = said.split(' / ');
    passed.textContent = now + (neuf ? ' / ' : '');
    lasting.textContent = (neuf ? '' : ' / ') + all + (all.includes('.') ? ' S' : '');
  };
  sayTime(0, 0);
  host.replaceChildren(play, bar);
  host.setAttribute?.('role', 'group');
  if (label) host.setAttribute?.('aria-label', label);
  host.hidden = true;

  let media = null,
    audio = false,
    // The length its record gives, until the file says its own (a card reads it once played).
    known = 0,
    // A place chosen on the line before the file was read: gone to once it is.
    wanted = null,
    seeking = false;
  const listeners = [];
  const on = (target, type, listener) => {
    target.addEventListener?.(type, listener);
    listeners.push([target, type, listener]);
  };
  const length = () => (Number.isFinite(media?.duration) && media.duration > 0 ? media.duration : known);
  function paint() {
    if (!media) return;
    const total = length(),
      at = wanted === null ? media.currentTime : wanted * total,
      share = total ? Math.min(1, at / total) : 0,
      said = playerTime(at, total),
      playing = media.paused === false && !media.ended;
    if (!seeking) seek.value = String(Math.round(share * 1000));
    seek.style?.setProperty?.('--progress', (share * 100).toFixed(2) + '%');
    seek.setAttribute('aria-valuetext', said);
    sayTime(at, total);
    // While a clip plays its ▶ is out of sight, not out of the hand (moodix.css): the keyboard finds it
    // there, as « pause ». (Hidden, it lost the focus, and nothing paused the clip any more.)
    host.classList.toggle('is-playing', playing);
    play.classList.toggle('is-playing', playing);
    if (neuf && play.dataset.shows !== String(playing)) {
      play.dataset.shows = String(playing);
      play.replaceChildren(symbol(playing ? 'pause' : 'play'));
    }
    play.setAttribute('aria-label', playing ? 'Mettre en pause' : 'Lire');
    play.title = playing ? 'Mettre en pause' : 'Lire';
    sound.classList.toggle('is-muted', Boolean(media.muted));
    sound.setAttribute('aria-pressed', String(Boolean(media.muted)));
    sound.setAttribute('aria-label', media.muted ? 'Remettre le son' : 'Couper le son');
    sound.title = media.muted ? 'Remettre le son' : 'Couper le son';
    if (small) {
      const said = playing ? 'Mettre en pause' : 'Lire';
      if (small.dataset.shows !== said) {
        small.replaceChildren(symbol(playing ? 'pause' : 'play'));
        small.dataset.shows = said;
      }
      small.setAttribute('aria-label', said);
      small.title = said;
    }
    if (whole) {
      const full = Boolean(globalThis.document?.fullscreenElement),
        said = full ? 'Quitter le plein écran' : 'Plein écran';
      if (whole.dataset.shows !== said) {
        whole.replaceChildren(symbol(full ? 'fullscreen-exit' : 'fullscreen'));
        whole.dataset.shows = said;
      }
      whole.setAttribute('aria-label', said);
      whole.title = said;
    }
  }
  /** Plays what is shown, or pauses it; false with nothing to play. */
  const toggle = () => {
    if (!media) return false;
    if (media.paused !== false || media.ended) void media.play?.()?.catch?.(() => {});
    else media.pause();
    return true;
  };
  play.onclick = toggle;
  if (small) small.onclick = toggle;
  if (whole) {
    // (0.6.611) The frame of the clip in full screen, with these controls over it; pressed again, back.
    whole.onclick = () => {
      const page = globalThis.document;
      if (page?.fullscreenElement) void page.exitFullscreen?.()?.catch?.(() => {});
      else void fullscreen()?.requestFullscreen?.()?.catch?.(() => {});
    };
    globalThis.document?.addEventListener?.('fullscreenchange', () => paint());
  }
  sound.onclick = () => {
    if (!media) return;
    media.muted = !media.muted;
    paint();
  };
  seek.oninput = () => {
    if (!media) return;
    seeking = true;
    const share = Number(seek.value) / 1000;
    if (Number.isFinite(media.duration) && media.duration > 0) media.currentTime = share * media.duration;
    else if (known && !media.readyState) {
      // Not read yet (a card reads its clip once played): read now, then there.
      wanted = share;
      media.preload = 'metadata';
      media.load?.();
    }
    paint();
  };
  seek.onchange = () => {
    seeking = false;
    paint();
  };
  const arrive = () => {
    if (wanted !== null && Number.isFinite(media?.duration)) media.currentTime = wanted * media.duration;
    wanted = null;
    paint();
  };
  if (expand)
    expand.onclick = () => {
      // The clip goes on in its window, not here as well.
      if (media?.paused === false) media.pause();
      onExpand();
    };
  // On the line, ← → go a second back or on (by its own steps, a thousandth of the clip, nothing
  // showed), the space plays or pauses as the ▶ does. Page ↑ ↓, Début and Fin are the line's own.
  host.addEventListener?.('keydown', event => {
    if (!media || event.target !== seek || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === ' ') {
      event.preventDefault();
      toggle();
      return;
    }
    const by = { ArrowLeft: -STEP, ArrowDown: -STEP, ArrowRight: STEP, ArrowUp: STEP }[event.key];
    if (!by || !(Number.isFinite(media.duration) && media.duration > 0)) return;
    event.preventDefault();
    media.currentTime = Math.min(media.duration, Math.max(0, media.currentTime + by));
    paint();
  });

  return {
    /** Where these controls are: over the clip, in the box that holds it. */
    element: host,
    toggle,
    /**
     * Plays `element` (the video or the sound of the take opened) with these controls. `length`: its
     * length in seconds as its record says it, shown until its file is read.
     */
    attach(element, { audio: sounding = false, length: given = 0 } = {}) {
      this.detach();
      media = element;
      audio = sounding;
      known = Number(given) > 0 ? Number(given) : 0;
      quiet(element);
      host.classList.toggle('is-audio', audio);
      host.hidden = false;
      for (const type of ['timeupdate', 'durationchange', 'play', 'pause', 'ended', 'volumechange', 'emptied'])
        on(element, type, paint);
      on(element, 'loadedmetadata', arrive);
      // A click on the picture plays it, or pauses it.
      if (!audio && !neuf) on(element, 'click', toggle);
      on(element, 'contextmenu', noMenu);
      paint();
    },
    /** The take closed or another opened: nothing plays any more. */
    detach() {
      for (const [target, type, listener] of listeners.splice(0)) target.removeEventListener?.(type, listener);
      media = null;
      known = 0;
      wanted = null;
      seeking = false;
      seek.value = '0';
      seek.style?.setProperty?.('--progress', '0%');
      sayTime(0, 0);
      host.classList.remove('is-playing');
      play.classList.remove('is-playing');
      play.setAttribute('aria-label', 'Lire');
      play.title = 'Lire';
      if (small && small.dataset.shows !== 'Lire') {
        small.replaceChildren(symbol('play'));
        small.dataset.shows = 'Lire';
        small.setAttribute('aria-label', 'Lire');
        small.title = 'Lire';
      }
      host.hidden = true;
    },
  };
}

/**
 * (0.6.821, his feedback of 05/12) The line of progress of a screen shown whole (the bobine, a take alone on the screen
 * of the Studio): the time gone by, the line of this player (a click or a drag goes there, its keys too), the whole
 * length. Laid over the foot of the picture (moodix.css, .screen-progress), never beside it: nothing moves when it
 * goes or comes. `seek(seconds)`: where the line is pulled to. `home()`: what takes the focus back once the line is
 * let go by the mouse, for the keys of the screen (the space bar, Origine, Fin) to go on. In the hand of the keyboard,
 * the line has the keys of the player of a take: ← → a second, the space bar reads or pauses (`toggle`).
 */
export function screenProgress({ node, what = 'la prise', seek, home = null, toggle = null }) {
  const bar = node('div', 'take-player-bar screen-progress'),
    gone = node('span', 'take-player-time', figures(0)),
    line = node('input', 'take-player-seek'),
    whole = node('span', 'take-player-time', figures(0));
  Object.assign(line, { type: 'range', min: '0', max: '1000', step: '1', value: '0' });
  line.setAttribute('aria-label', 'Position dans ' + what);
  let length = 0,
    now = 0,
    held = false,
    byHand = false;
  line.onpointerdown = () => void (byHand = true);
  line.onkeydown = event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const by = { ArrowLeft: -STEP, ArrowDown: -STEP, ArrowRight: STEP, ArrowUp: STEP }[event.key];
    if (event.key === ' ' && toggle) toggle();
    else if (by && length) seek(Math.min(length, Math.max(0, now + by)));
    else return;
    event.preventDefault?.();
  };
  line.oninput = () => {
    held = true;
    if (length > 0) seek((Number(line.value) / 1000) * length);
  };
  line.onchange = () => {
    held = false;
    if (byHand) home?.()?.focus?.({ preventScroll: true });
    byHand = false;
  };
  bar.append(gone, line, whole);
  return {
    element: bar,
    /** Where the screen is, in seconds, and how long what it shows lasts. */
    say(at, total) {
      length = Number(total) > 0 ? Number(total) : 0;
      now = Math.min(length, Math.max(0, Number(at) || 0));
      const share = length ? now / length : 0,
        [passed, all] = [figures(now), figures(length)];
      if (!held) line.value = String(Math.round(share * 1000));
      line.style?.setProperty?.('--progress', (share * 100).toFixed(2) + '%');
      line.setAttribute('aria-valuetext', passed + ' / ' + all);
      if (gone.textContent !== passed) gone.textContent = passed;
      if (whole.textContent !== all) whole.textContent = all;
    },
  };
}
/** How long the pointer rests before the line of a screen shown whole goes, in milliseconds. */
export const IDLE_MS = 2500;
const watched = new WeakSet();
/**
 * (0.6.821) Whether the pointer rests, said on the element shown whole (`data-idle`), for what goes with it then
 * (moodix.css): the pointer moved or pressed, a key typed, and it is awake for IDLE_MS. Set once for a page.
 */
export function watchIdle(page = globalThis.document, timers = globalThis) {
  if (!page?.addEventListener || watched.has(page)) return;
  watched.add(page);
  let timer = null,
    last = null;
  const wake = () => {
    const full = page.fullscreenElement ?? null;
    if (last && last !== full) delete last.dataset.idle;
    last = full;
    timers.clearTimeout(timer);
    if (!full) return;
    if (full.dataset.idle !== 'false') full.dataset.idle = 'false';
    timer = timers.setTimeout(() => {
      if (page.fullscreenElement === full) full.dataset.idle = 'true';
    }, IDLE_MS);
  };
  for (const type of ['pointermove', 'pointerdown', 'keydown', 'fullscreenchange'])
    page.addEventListener(type, wake, { capture: true, passive: true });
}

/**
 * A clip shown anywhere but in the window of a take (a card of the chat, the screen of the Studio, a
 * video joined to a message): the same player over it, `player.element` set beside the video in the
 * box that holds them (positioned). `length`: its length as its record says it.
 */
export function clipPlayer({ node, video, onExpand = null, label = '', what = 'la prise', length = 0, neuf = false }) {
  const player = setupTakePlayer({ host: node('div', 'take-player'), node, onExpand, label, what, neuf });
  player.attach(video, { length });
  return player;
}

/**
 * (0.6.868, maquette « lecteur V7 ») The line of progress of the player of the Studio, at the joint of its screen and of
 * the bar under it: very fine, the same under a take, an image and the bobine. Clicked or pulled, it goes there
 * (`seek(seconds)`); `cuts(times, total)` marks where the plans of a bobine meet; with nothing to read (an image, an
 * empty screen) it stays there, greyed. Let go by the mouse, the keys go back to `home()` (the screen).
 */
export function playerLine({ node, what = 'la prise', seek, home = null }) {
  const box = node('div', 'player-line is-still'),
    marks = node('span', 'player-line-cuts'),
    line = node('input', 'player-line-seek');
  Object.assign(line, { type: 'range', min: '0', max: '1000', step: '1', value: '0', disabled: true });
  line.setAttribute('aria-label', 'Position dans ' + what);
  marks.setAttribute('aria-hidden', 'true');
  let length = 0,
    held = false,
    byHand = false,
    drawn = '';
  line.onpointerdown = () => void (byHand = true);
  line.oninput = () => {
    held = true;
    if (length > 0) seek((Number(line.value) / 1000) * length);
  };
  line.onchange = () => {
    held = false;
    if (byHand) home?.()?.focus?.({ preventScroll: true });
    byHand = false;
  };
  box.append(marks, line);
  return {
    element: box,
    /** Where the screen is, in seconds, and how long what it shows lasts (0: nothing to read). */
    say(at, total) {
      length = Number(total) > 0 ? Number(total) : 0;
      const now = Math.min(length, Math.max(0, Number(at) || 0)),
        share = length ? now / length : 0,
        still = !length;
      if (line.disabled !== still) line.disabled = still;
      box.classList?.toggle?.('is-still', still);
      if (!held) line.value = String(Math.round(share * 1000));
      box.style?.setProperty?.('--progress', (share * 100).toFixed(2) + '%');
    },
    /** The cuts between the plans of a bobine: a small mark at each, none at its two ends. */
    cuts(times = [], total = 0) {
      const inside = total > 0 ? [...new Set(times.map(time => Math.round((time / total) * 10000) / 100))].filter(at => at > 0.2 && at < 99.8) : [],
        key = inside.join(' ');
      if (key === drawn) return;
      drawn = key;
      marks.replaceChildren?.(
        ...inside.map(at => {
          const mark = node('i', 'player-line-cut');
          mark.style?.setProperty?.('left', at + '%');
          return mark;
        }),
      );
    },
  };
}

// (0.6.868, maquette « lecteur V7 ») The margins of the player, in pixels: at each side of the media, above and under
// it, and what its corners take at its top. (0.6.870, his word of 12/12: « ça doit vraiment toucher les bords, peu
// importe la résolution ») None any more: the frame goes to the edges of its stage, and « PRISE 65 », « Revenir à la
// bobine » and the actions are drawn over it.
export const PLAYER = { side: 18, edge: 20, top: 0, reach: 0 };
/**
 * The largest frame of `ratio` (none: the whole room) the stage `box` ({ width, height }) holds within the margins of
 * the player: { width, height, top }, `top` true when room is kept at its top (the frame would have gone under what is
 * said in its corners, `reach` px wide), never otherwise: the media goes as high as it can.
 */
export function playerRoom(box, ratio, reach = PLAYER.reach) {
  const fit = (width, height) =>
      !(ratio > 0)
        ? { width, height }
        : ratio >= width / height
          ? { width, height: Math.round(width / ratio) }
          : { width: Math.round(height * ratio), height },
    width = Math.max(40, box.width - 2 * PLAYER.side),
    size = fit(width, Math.max(40, box.height - 2 * PLAYER.edge)),
    under = (box.height - size.height) / 2 < PLAYER.top && (box.width - size.width) / 2 < reach;
  return under ? { ...fit(width, Math.max(40, box.height - PLAYER.top - PLAYER.edge)), top: true } : { ...size, top: false };
}
