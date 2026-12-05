/**
 * (0.6.595) The examples of the welcome of the Chat (maquette « Accueil · grande icône », 03/12): in place of
 * a fixed hint, a request written in the message box letter by letter, held, erased fast, then the next, in a
 * loop; under the box, an icon of what it would make, drawn in moving lines, that changes with it (no fade).
 * - It is a layer over the box, never words in it: nothing of it is sent, the pointer goes through it, and
 *   whoever reads the page by voice hears the fixed label of the box (the layer is aria-hidden).
 * - Its caret does not blink: nothing blinks in Moodix.
 * - At the first letter typed, or with words already in the box (a draft given back), the examples stop and go
 *   for this conversation; the icon folds up (moodix.css) and comes back with a new conversation only.
 * - The system asks for less motion: the first example, whole, and its icon, still.
 */
export const EXAMPLES = Object.freeze([
  {
    kind: 'video',
    text: 'Un chat qui danse sur un toit de Paris au coucher du soleil, caméra qui tourne lentement autour de lui',
  },
  {
    kind: 'reel',
    text:
      'Écris-moi un court métrage en 7 plans sur un phare abandonné qui se rallume, puis monte-le dans la Bobine ' +
      'avec une musique',
  },
  { kind: 'image', text: 'Trois affiches pour un festival de jazz, façon années 70, avec le même saxophoniste de dos' },
  {
    kind: 'sound',
    text: 'Le son d’une forêt au petit matin : des oiseaux au loin, un ruisseau, puis la pluie qui arrive',
  },
  { kind: 'object', text: 'Un objet 3D de la théière de cette photo, en céramique craquelée' },
]);
// The pace of the maquette: a letter every 42 ms, the whole held 1.9 s, erased two letters at a time.
export const PACE = Object.freeze({ first: 400, letter: 42, hold: 1900, erase: 14, erased: 2, next: 350 });
// The words of the box when no example is shown (a conversation, the Studio, the examples stopped).
export const HINT = 'Écrivez à Moodix…';

/** The step after `at` (`{ index, shown, phase }`) and how long to wait before it: pure, for the tests. */
export function nextStep(at, examples = EXAMPLES, pace = PACE) {
  const whole = examples[at.index].text.length;
  if (at.phase === 'type')
    return at.shown < whole
      ? { at: { ...at, shown: at.shown + 1 }, wait: pace.letter }
      : { at: { ...at, phase: 'hold' }, wait: pace.hold };
  if (at.phase === 'hold') return { at: { ...at, phase: 'erase' }, wait: pace.erase };
  if (at.shown > 0) return { at: { ...at, shown: Math.max(0, at.shown - pace.erased) }, wait: pace.erase };
  return { at: { index: (at.index + 1) % examples.length, shown: 0, phase: 'type' }, wait: pace.next };
}

/** The icon of a kind, in lines (its moves are in moodix.css, under `.prompt-icon`). */
function drawIcon(kind, page) {
  const element = (tag, className = '') => {
    const made = page.createElement(tag);
    if (className) made.className = className;
    return made;
  };
  const spans = (parent, count) => {
    for (let n = 0; n < count; n++) parent.append(element('span'));
    return parent;
  };
  const svg = (box, paths, className = '') => {
    const made = page.createElementNS('http://www.w3.org/2000/svg', 'svg');
    made.setAttribute('viewBox', box);
    made.setAttribute('aria-hidden', 'true');
    if (className) made.setAttribute('class', className);
    for (const [tag, attributes] of paths) {
      const part = page.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [name, value] of Object.entries(attributes)) part.setAttribute(name, value);
      made.append(part);
    }
    return made;
  };
  if (kind === 'object') {
    const stage = element('div', 'pi-cube-stage');
    stage.append(spans(element('div', 'pi-cube'), 6));
    return stage;
  }
  if (kind === 'video') {
    const film = element('div', 'pi-film');
    film.append(
      element('span', 'pi-perfo is-top'),
      element('span', 'pi-perfo is-bottom'),
      spans(element('div', 'pi-frames'), 4),
    );
    return film;
  }
  if (kind === 'image') {
    const picture = element('div', 'pi-picture');
    const hill = svg('0 0 60 46', [['path', { d: 'M0 40l16-16 12 11 8-7 24 18' }]], 'pi-hill');
    picture.append(element('span', 'pi-sun'), hill);
    return picture;
  }
  if (kind === 'sound') return spans(element('div', 'pi-bars'), 6);
  const circle = (cx, cy, r) => ['circle', { cx, cy, r }];
  return svg(
    '0 0 24 24',
    [circle(12, 12, 9), circle(12, 12, 1.6), circle(12, 7, 1.8), circle(16.8, 10.5, 1.8), circle(15, 16, 1.8)]
      .concat([circle(9, 16, 1.8), circle(7.2, 10.5, 1.8)]),
    'pi-reel',
  );
}

/**
 * `prompt`: the message box; `layer` and `words`: the layer over it and its text; `icon`: the block under the
 * box; `shown()`: whether the welcome of the Chat is on screen (the examples are its own). (0.6.601) `held()`: the
 * scene of the start of the window of Moodix holds them (desktop/dist/scene.js): the box stays empty, without example
 * nor icon, and once let go, the first example begins at once, its icon with it.
 */
export function setupPromptExamples({ prompt, layer, words, icon, shown, held = () => false, view = globalThis }) {
  const page = prompt.ownerDocument;
  const still = () => Boolean(view.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  let at = { index: 0, shown: 0, phase: 'type' },
    timer = 0,
    // Stopped for this conversation: a letter typed, or words found in the box.
    stopped = false,
    // The welcome as it was at the last look: back after a conversation, the examples begin again.
    welcomed = false,
    // (0.6.601) Held at the last look (held).
    holding = false,
    drawnKind = '';

  /** The layer exactly over the text of the box: its place, its width and its margins. */
  function place() {
    const style = view.getComputedStyle?.(prompt);
    Object.assign(layer.style, {
      top: prompt.offsetTop + 'px',
      left: prompt.offsetLeft + 'px',
      width: prompt.offsetWidth + 'px',
      ...(style ? { padding: style.padding, fontSize: style.fontSize, lineHeight: style.lineHeight } : {}),
    });
  }
  function draw() {
    const example = EXAMPLES[at.index];
    words.textContent = still() ? example.text : example.text.slice(0, at.shown);
    if (drawnKind !== example.kind) {
      drawnKind = example.kind;
      icon.dataset.kind = example.kind;
      icon.replaceChildren(drawIcon(example.kind, page));
    }
  }
  function stop() {
    view.clearTimeout(timer);
    timer = 0;
  }
  function step() {
    timer = 0;
    if (!sync()) return;
    const next = nextStep(at);
    at = next.at;
    draw();
    timer = view.setTimeout(step, next.wait);
  }
  /** Shown or not, as the page is now; the timer runs only while the examples are seen. True when it should run. */
  function sync() {
    const welcome = Boolean(shown());
    // (0.6.601) Held by the scene of the start: nothing yet, the box empty (no hint either).
    holding = welcome && Boolean(held());
    if (holding) {
      layer.hidden = true;
      icon.hidden = true;
      if (prompt.placeholder === HINT) prompt.placeholder = '';
      stop();
      return false;
    }
    // A new conversation (the welcome back): the examples again, from the first.
    if (welcome && !welcomed) {
      stopped = false;
      at = { index: 0, shown: 0, phase: 'type' };
      // (The icon is not in sight while the welcome is not: it comes back unfolded, without moving.)
      icon.classList.remove('is-folded');
    }
    welcomed = welcome;
    if (welcome && prompt.value !== '') {
      // The icon folds up when the person writes (a draft given back takes it away at once: never seen).
      if (!stopped) icon.classList.add('is-folded');
      stopped = true;
    }
    // The words of the box set by another (the dictation, « Parlez… »): theirs, and no example over them.
    const foreign = prompt.placeholder !== '' && prompt.placeholder !== HINT,
      on = welcome && !stopped && !foreign;
    layer.hidden = !on;
    icon.hidden = !welcome;
    const hint = on ? '' : HINT;
    if (!foreign && prompt.placeholder !== hint) prompt.placeholder = hint;
    if (!on || page.hidden) {
      stop();
      return false;
    }
    place();
    draw();
    if (still()) {
      stop();
      return false;
    }
    return true;
  }
  /** A new conversation begun (« Nouvelle conversation », from the welcome too): the examples again, from the first. */
  function reset() {
    stopped = false;
    at = { index: 0, shown: 0, phase: 'type' };
    // Back at once, not unfolding.
    icon.style.transition = 'none';
    icon.classList.remove('is-folded');
    void icon.offsetHeight;
    icon.style.transition = '';
    stop();
    refresh();
  }
  /** Looked at again (the welcome came or went, the page shown again, a letter typed). */
  function refresh() {
    // (0.6.601) Let go by the scene of the start: its first letter at once (the time before it was the scene's).
    const released = holding;
    const run = sync();
    if (run && !timer)
      timer = view.setTimeout(step, released ? 0 : at.shown || at.phase !== 'type' ? PACE.letter : PACE.first);
  }
  prompt.addEventListener('input', refresh);
  // Its words given back by the dictation: the examples again, or the hint.
  if (view.MutationObserver)
    new view.MutationObserver(refresh).observe(prompt, { attributes: true, attributeFilter: ['placeholder'] });
  page.addEventListener('visibilitychange', refresh);
  view.addEventListener?.('resize', () => !layer.hidden && place());
  refresh();
  return { refresh, reset, state: () => ({ ...at, stopped }) };
}
