import test from 'node:test';
import assert from 'node:assert/strict';
import { BOX, CORNER, boxFit, bumpOf, placeOf, setupScene, veilOf, windowLayout } from '../public/take-scene.mjs';

// (0.6.912, « voir une prise », étape 2) The scene of the window of a take (claude_design/maquette-voir-une-prise).

test('(0.6.912) the box keeps the place of the maquette, never larger, smaller when the room under the bar is', () => {
  // The maquette: a window of 1912 × 1020, the room under the bar of 52 px.
  assert.deepEqual(windowLayout(1912, 968), {
    scale: 1,
    box: { width: 1180, height: 720, left: 366, top: 100 },
    fil: { top: 32 },
    bar: { top: 836 },
    opinion: { top: 888 },
  });
  // The four sizes of the window: in height the box takes what the fil, the bar and the opinion leave; in width, it and
  // the panel beside it (440 px) hold with 16 px at the edges.
  const box = (width, height) => {
    const seen = windowLayout(width, height - 52);
    return [seen.box.width, seen.box.height];
  };
  assert.deepEqual(box(1280, 720), [688, 420]);
  assert.deepEqual(box(1440, 900), [948, 578]);
  assert.deepEqual(box(1920, 1080), [1180, 720]);
  assert.deepEqual(box(2560, 1440), [1180, 720]);
  for (const [width, height] of [
    [1280, 720],
    [1440, 900],
    [1920, 1080],
    [2560, 1440],
  ]) {
    const seen = windowLayout(width, height - 52);
    // The box and the panel open beside it, inside the window; the bar and the opinion under the box, inside it.
    assert.ok(seen.box.left - 230 >= 16 - 1, `${width} : ${seen.box.left}`);
    assert.ok(seen.box.left - 230 + seen.box.width + 20 + 440 <= width - 16 + 1, String(width));
    assert.ok(seen.opinion.top + 34 <= height - 52, String(height));
    assert.ok(seen.fil.top + 40 <= seen.box.top - 28, String(height));
  }
});

test('(0.6.912) the take in its box: contained, 28 px around it at least, centred', () => {
  assert.deepEqual(boxFit(9 / 16), { x: 403, y: 28, width: 374, height: 664 });
  assert.deepEqual(boxFit(21 / 9), { x: 28, y: 119, width: 1124, height: 482 });
  assert.deepEqual(boxFit(1), { x: 258, y: 28, width: 664, height: 664 });
  // Unknown: the room of the box.
  assert.deepEqual(boxFit(0), { x: 28, y: 28, width: BOX.width - 56, height: BOX.height - 56 });
});

test('(0.6.912) the places of the cards, their parallax, the bump, the veil: the values of the maquette', () => {
  assert.deepEqual(placeOf(0), { transform: 'none', opacity: 1, hidden: false, media: 0, light: 0 });
  assert.deepEqual(placeOf(1), {
    transform: 'translateX(1205px) translateZ(-700px) rotateY(42deg)',
    opacity: 1,
    hidden: false,
    media: -46,
    light: 30,
  });
  assert.equal(placeOf(-2).transform, 'translateX(-1720px) translateZ(-1150px) rotateY(-42deg)');
  assert.deepEqual([placeOf(-2).opacity, placeOf(-2).hidden, placeOf(3).hidden], [0, false, true]);
  assert.equal(bumpOf(1), 'translateX(-26px) translateZ(-14px) rotateY(3deg)');
  assert.equal(veilOf(-1), 'linear-gradient(90deg, rgba(12, 12, 11, 0.9), rgba(12, 12, 11, 0.32))');
  assert.equal(veilOf(1, true), 'linear-gradient(90deg, rgba(12, 12, 11, 0.1), rgba(12, 12, 11, 0.75))');
});

/** A page made here: the elements the scene makes, their classes, their styles, their children. */
class Element {
  constructor(tag, className = '') {
    Object.assign(this, { tagName: tag.toUpperCase(), className, children: [], dataset: {}, attributes: {}, hidden: false });
    const marks = (this.marks = new Set());
    this.style = {};
    this.classList = {
      toggle: (name, on = !marks.has(name)) => (on ? marks.add(name) : marks.delete(name), on),
      add: (...names) => names.forEach(name => marks.add(name)),
      remove: (...names) => names.forEach(name => marks.delete(name)),
      contains: name => marks.has(name),
    };
  }
  append(...children) {
    this.children.push(...children);
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
  get offsetWidth() {
    return 1180;
  }
  // (0.6.917) Its listeners, called by the test as the browser would (transitionend).
  addEventListener(type, listener) {
    (this.listeners ??= {})[type] = [...(this.listeners?.[type] ?? []), listener];
  }
  removeEventListener(type, listener) {
    if (this.listeners?.[type]) this.listeners[type] = this.listeners[type].filter(item => item !== listener);
  }
  ended(propertyName = 'transform') {
    for (const listener of this.listeners?.transitionend ?? []) listener({ target: this, currentTarget: this, propertyName });
  }
}
const partOf = (card, name) => card.children.find(child => child.className === name);
const node = (tag, className) => new Element(tag, className);
function scene({ motion = true } = {}) {
  const rail = node('div', 'media-rail'),
    gone = [],
    made = setupScene({ rail, node, onGo: k => gone.push(k), motion: () => motion });
  const placed = () =>
    Object.fromEntries(
      rail.children
        .filter(card => !card.hidden)
        .map(card => [card.dataset.place, card.marks.has('is-empty') ? 'vide' : card.children[1].children[0].src]),
    );
  return { rail, made, gone, placed };
}
const slot = key => ({ key, fill: parts => (parts.still.src = key) });

test('(0.6.912) five cards at most, the same from one turn to the next; the end of the thread an empty card', () => {
  const { rail, made, gone, placed } = scene();
  // (0.6.917) One card more than the five places: the card of before, on its way to a corner while the takes are laid.
  assert.equal(rail.children.length, 6);
  // The newest take: nothing at its left but the end of the thread.
  made.lay({ [-1]: { empty: true }, 0: slot('a'), 1: slot('b'), 2: slot('c') }, { instant: true });
  assert.deepEqual(placed(), { '-1': 'vide', 0: 'a', 1: 'b', 2: 'c' });
  const cardOf = key => rail.children.find(card => card.children[1].children[0].src === key);
  const b = cardOf('b');
  assert.deepEqual([b.marks.has('is-side'), b.style.transform], [true, placeOf(1).transform]);
  // A turn to the right: the same card brings b to the middle; d comes in at 2 (instant, then where it goes).
  made.lay({ [-2]: { empty: true }, [-1]: slot('a'), 0: slot('b'), 1: slot('c'), 2: slot('d') }, { by: 1 });
  assert.equal(cardOf('b'), b);
  assert.deepEqual([b.marks.has('is-here'), b.marks.has('is-still'), b.style.transform], [true, false, 'none']);
  assert.deepEqual(placed(), { '-2': 'vide', '-1': 'a', 0: 'b', 1: 'c', 2: 'd' });
  // The card at the left, pressed: its place said; the one of the middle and an empty one, nothing.
  for (const card of rail.children) partOf(card, 'take-card-hit').onclick?.();
  assert.deepEqual(gone, [-1, 1]);
  // The panel open: the cards beside the box are gone (no button to them any more), and come back closed.
  made.panel(true);
  assert.deepEqual(
    [cardOf('a').style.opacity, cardOf('a').marks.has('is-side'), partOf(cardOf('a'), 'take-card-hit').tabIndex],
    ['0', false, -1],
  );
  made.panel(false);
  assert.deepEqual([cardOf('a').style.opacity, cardOf('a').marks.has('is-side')], ['1', true]);
});

test('(0.6.917) the small picture pressed: its take from that corner to the middle, the one of before to the corner, then gone', () => {
  const { rail, made } = scene(),
    cardOf = key => rail.children.find(card => !card.hidden && card.children[1].children[0].src === key);
  made.lay({ 0: slot('photo'), 1: slot('b') }, { instant: true });
  const photo = cardOf('photo');
  assert.equal(CORNER, 'translate(456px, 272px) scale(0.2)');
  // The planche (its small picture on the photo) to the front: put at the corner at once, then to the middle; the photo
  // to the corner meanwhile, above it and ringed (the maquette).
  made.lay({ 0: slot('sheet'), 1: slot('photo') }, { zoom: true });
  const sheet = cardOf('sheet');
  assert.deepEqual(
    [sheet.style.transform, sheet.marks.has('is-still'), sheet.marks.has('is-zooming'), sheet.style.zIndex],
    ['none', false, true, '11'],
  );
  assert.deepEqual(
    [photo.style.transform, photo.marks.has('is-still'), photo.marks.has('is-here'), photo.marks.has('is-leaving'), photo.style.zIndex],
    [CORNER, false, false, true, '12'],
  );
  // (The take of before beside the one that came: another card, laid at once, while it goes to the corner.)
  const photos = rail.children.filter(card => !card.hidden && card.children[1].children[0].src === 'photo');
  assert.deepEqual([photos.length, made.here().card], [2, sheet]);
  // Arrived, both (transitionend, not a time): the one of before leaves without a movement, the small picture shows.
  photo.ended('opacity');
  sheet.ended();
  assert.equal(photo.hidden, false, 'not yet: the other one is on its way');
  photo.ended();
  assert.deepEqual([photo.hidden, sheet.marks.has('is-zooming'), sheet.marks.has('is-still'), sheet.style.zIndex], [true, false, true, '10']);
});

test('(0.6.912) with fewer animations, every card is put at once, the scene in a fade', () => {
  const { rail, made } = scene({ motion: false });
  made.lay({ 0: slot('a'), 1: slot('b') }, { instant: true });
  made.lay({ [-1]: slot('a'), 0: slot('b') }, { by: 1 });
  assert.ok(rail.children.filter(card => !card.hidden).every(card => card.marks.has('is-still')));
  assert.equal(rail.marks.has('is-fading'), true);
});
