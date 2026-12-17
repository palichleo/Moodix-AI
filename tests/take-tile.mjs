import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COLUMN,
  castKind,
  kindOf,
  keepMark,
  lengthText,
  marked,
  opinionsOf,
  paintMarks,
  paintWave,
  put,
  rowsInPage,
  sameTake,
  sizeTile,
  soundOf,
  takeTile,
  tileParts,
  watchMarks,
} from '../public/take-tile.mjs';

// (0.6.841, his words of 05/12: « il faut vraiment qu'on garde le même format partout ») The tile of a take, one piece
// for the Archives (public/library.mjs) and for the Prises of the Studio (public/montage.mjs): what it is made of, how
// it follows its size, and its marks, kept by one route and said to every place that shows the take.
class Element {
  constructor(tag, className = '', text = '') {
    Object.assign(this, { tag, className, textContent: text, children: [], dataset: {}, attributes: {}, style: {} });
    this.style.setProperty = (name, value) => (this.style[name] = value);
    const names = () => String(this.className).split(' ').filter(Boolean);
    this.classList = {
      add: name => void (this.className = [...new Set([...names(), name])].join(' ')),
      toggle: (name, on) =>
        void (this.className = (on ? [...new Set([...names(), name])] : names().filter(one => one !== name)).join(' ')),
    };
  }
  append(...items) {
    this.children.push(...items);
  }
  prepend(...items) {
    this.children.unshift(...items);
  }
  replaceChildren(...items) {
    this.children = items;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
}
const node = (tag, className, text) => new Element(tag, className, text),
  icon = name => new Element('svg', 'icon-' + name),
  shape = element => [element.tag, element.className, element.children.map(child => child.className)];

test('the pieces of a tile: its picture, its shadows, its number with the pictogram of its kind, its foot with its star', () => {
  // A clip of the Archives: its number is a button with its box (takes are chosen by it), (0.6.923) the full pictogram
  // of a clip before it; nothing in its middle.
  const clip = takeTile({ node, icon, media: 'video', chooses: true });
  assert.deepEqual(shape(clip.card), ['article', 'library-tile', []]);
  assert.equal(clip.card.dataset.media, 'video');
  assert.deepEqual(
    tileParts(clip).map(shape),
    [
      ['button', 'library-pick', []],
      ['span', 'library-shade', []],
      ['button', 'library-number', ['library-box', 'library-kind', 'library-number-text']],
      ['div', 'library-foot', ['library-marks']],
    ],
  );
  // (0.6.925) Its case before it, empty, and ticked (moodix.css shows one or the other), kept from a screen reader: the
  // number says itself chosen (aria-pressed).
  const box = clip.number.children[0];
  assert.deepEqual([shape(box), box.attributes['aria-hidden']], [['span', 'library-box', ['icon-case', 'icon-case-on']], 'true']);
  // (0.6.924) The star in the group of its marks, at the right of its foot: « J'aime » and « Je n'aime pas » come before
  // it once they can be seen (opinionsOf).
  assert.deepEqual(
    [shape(clip.marks), clip.marks.attributes.role, clip.marks.attributes['aria-label']],
    [['div', 'library-marks', ['library-star']], 'group', 'Votre avis'],
  );
  assert.deepEqual([clip.pick.type, clip.number.type, clip.star.type], ['button', 'button', 'button']);
  assert.deepEqual(
    [clip.number.attributes['aria-pressed'], clip.shade.attributes['aria-hidden'], clip.kind.attributes['aria-hidden']],
    ['false', 'true', 'true'],
  );
  assert.deepEqual([clip.kind.hidden, shape(clip.kind)], [false, ['span', 'library-kind', ['icon-pl-video', 'icon-pl-video']]]);
  // (0.6.929) Drawn twice: the first, dark and 1 px lower, its shadow (moodix.css).
  // A take of the Prises of the Studio: the same pieces; its number a label (no take is chosen there), the classes of
  // its place after its own.
  const prise = takeTile({ node, icon, media: 'object', named: 'montage-take is-refused' });
  assert.equal(prise.card.className, 'library-tile montage-take is-refused');
  assert.deepEqual(
    tileParts(prise).map(shape),
    [
      ['button', 'library-pick', []],
      ['span', 'library-shade', []],
      ['span', 'library-number', ['library-kind', 'library-number-text']],
      ['div', 'library-foot', ['library-marks']],
    ],
  );
  assert.deepEqual(prise.kind.children.map(child => child.className), ['icon-pl-3d', 'icon-pl-3d']);
  // An image: its number alone.
  const image = takeTile({ node, icon, media: 'image' });
  assert.deepEqual(tileParts(image).map(part => part.className), [
    'library-pick',
    'library-shade',
    'library-number',
    'library-foot',
  ]);
  assert.deepEqual([image.kind.hidden, image.kind.children.map(child => child.className)], [false, ['icon-pl-image', 'icon-pl-image']]);
  // A sound has no picture: its name and its wave (40 bars) between its number and its foot, the wave and its length
  // at the left of its foot.
  const sound = takeTile({ node, icon, media: 'audio', sound: { name: 'Vagues', length: '03.00 S' } });
  assert.equal(sound.card.className, 'library-tile is-sound');
  assert.deepEqual(tileParts(sound).map(part => part.className), [
    'library-pick',
    'library-shade',
    'library-number',
    'library-sound',
    'library-foot',
  ]);
  assert.deepEqual(
    [shape(sound.middle), sound.bars.length, sound.middle.children[0].textContent],
    [['span', 'library-sound', ['library-sound-name', 'library-wave']], 40, 'Vagues'],
  );
  // (0.6.923) Its pictogram is in its label, not before its number.
  assert.deepEqual(sound.foot.children.map(shape), [
    ['span', 'library-type', ['icon-pl-son', 'library-type-words']],
    ['div', 'library-marks', ['library-star']],
  ]);
  assert.equal(sound.kind.hidden, true);
  // (Its name, cut by « … » on a narrow tile, is whole in a bubble.)
  assert.equal(sound.middle.children[0].dataset.tip, 'Vagues');
  assert.equal(sound.foot.children[0].children[1].textContent, '03.00 S');
  // A take that is not there yet (being made): nothing to press.
  assert.equal(takeTile({ node, icon, media: 'image', still: true }).pick.tag, 'span');
});

test('(0.6.923) the pictogram of its kind: a clip, an object, a character (its sheet too), a place; an image, and a sound labelled at the foot', () => {
  assert.deepEqual(
    [['video'], ['object'], ['image'], ['audio'], ['image', 'character'], ['image', 'sheet'], ['image', 'place']].map(([media, cast]) =>
      kindOf(media, cast),
    ),
    ['pl-video', 'pl-3d', 'pl-image', '', 'pl-perso', 'pl-perso', 'pl-lieu'],
  );
  // The Distribution of its project makes an image a character, then a place, then nobody's: its pictogram follows,
  // painted alone (the tile is not drawn again), the same drawing not painted twice.
  const kept = takeTile({ node, icon, media: 'image' }),
    drawn = [];
  const counted = name => (drawn.push(name), icon(name));
  castKind(kept, 'character', { icon: counted });
  castKind(kept, 'character', { icon: counted });
  assert.deepEqual([kept.card.dataset.cast, kept.kind.hidden, kept.kind.children.map(child => child.className)], ['character', false, ['icon-pl-perso', 'icon-pl-perso']]);
  castKind(kept, 'sheet', { icon: counted });
  castKind(kept, 'place', { icon: counted });
  assert.deepEqual([kept.card.dataset.cast, kept.kind.children.map(child => child.className), drawn], ['place', ['icon-pl-lieu', 'icon-pl-lieu'], ['pl-perso', 'pl-perso', 'pl-lieu', 'pl-lieu']]);
  castKind(kept, '', { icon: counted });
  assert.deepEqual(['cast' in kept.card.dataset, kept.kind.hidden, kept.kind.children.map(child => child.className)], [false, false, ['icon-pl-image', 'icon-pl-image']]);
});

test('what a tile writes of a sound: the first line of its prompt, its length as everywhere', () => {
  assert.deepEqual(soundOf({ prompt: 'Vagues contre les rochers\nau loin', parameters: { seconds: 3 } }), {
    name: 'Vagues contre les rochers',
    length: '03.00 S',
  });
  assert.deepEqual(soundOf({}), { name: 'Son', length: '' });
  assert.deepEqual([lengthText(0), lengthText(6.04), lengthText(105), lengthText(119.6)], ['', '06.04 S', '1:45', '2:00']);
  // Its levels (0 to 1) in its bars, as many as it has; none known, a flat wave.
  const sound = takeTile({ node, icon, media: 'audio', sound: {} });
  paintWave(sound, [0, 1, 0.5, 2]);
  assert.deepEqual(
    [0, 10, 20, 30, 39].map(at => sound.bars[at].style['--level']),
    ['0', '1', '0.5', '1', '1'],
  );
  paintWave(sound, null);
  assert.deepEqual([...new Set(sound.bars.map(bar => bar.style['--level']))], ['0']);
});

test('what is written over a tile follows its size, by one rule for the two pages', () => {
  const kept = takeTile({ node, icon, media: 'image' });
  // (0.6.923) Under 200 px wide, what stands at its foot is laid in a column (`is-column`): by its width, not its
  // format. Under 50 px wide or 60 px high, its number alone (`is-slim`). (0.6.924) The same marks on every other tile.
  sizeTile(kept, 115, 86);
  assert.equal(kept.card.className, 'library-tile is-column');
  sizeTile(kept, 40, 40);
  assert.equal(kept.card.className, 'library-tile is-column is-slim');
  sizeTile(kept, 160, 59);
  assert.equal(kept.card.className, 'library-tile is-column is-slim');
  sizeTile(kept, 199.5, 160);
  assert.equal(kept.card.className, 'library-tile is-column');
  sizeTile(kept, 200, 160);
  assert.equal(kept.card.className, 'library-tile');
  assert.equal(COLUMN, 200);
});

test('the marks of a tile: its star, « J’aime » and « Je n’aime pas » once they can be seen', () => {
  const kept = takeTile({ node, icon, media: 'image' }),
    pressed = [],
    said = () => [kept.star, kept.like, kept.dislike].map(button => button?.attributes['aria-pressed'] ?? null);
  paintMarks(kept, {});
  assert.deepEqual(
    [said(), kept.star.attributes['aria-label'], kept.star.dataset.tip, kept.card.className],
    [['false', null, null], 'Mettre en favori', 'Mettre en favori', 'library-tile'],
  );
  // Its opinions: made once, before its star in the group of its marks, each with its name and its bubble.
  opinionsOf(kept, { node, icon, given: 'like', press: name => pressed.push(name) });
  opinionsOf(kept, { node, icon, press: () => assert.fail('made once') });
  assert.deepEqual(shape(kept.marks), ['div', 'library-marks', ['library-like', 'library-dislike', 'library-star']]);
  assert.deepEqual(
    [kept.like, kept.dislike].map(button => [button.attributes['aria-label'], button.dataset.tip, button.type]),
    [
      ['J’aime', 'J’aime', 'button'],
      ['Je n’aime pas', 'Je n’aime pas', 'button'],
    ],
  );
  assert.deepEqual(said(), ['false', 'true', 'false']);
  kept.like.onclick();
  kept.dislike.onclick();
  assert.deepEqual(pressed, ['like', 'dislike']);
  // A favorite « Je n'aime pas »: the star lit and named again, the tile marked (the shadow of its foot stays at rest)
  // and paler among the others (not when asked so).
  paintMarks(kept, { favorite: true, opinion: 'dislike' });
  assert.deepEqual(
    [said(), kept.star.attributes['aria-label'], kept.card.className],
    [['true', 'false', 'true'], 'Retirer des favoris', 'library-tile is-marked is-disliked'],
  );
  paintMarks(kept, { favorite: true, opinion: 'dislike' }, { pale: false });
  assert.equal(kept.card.className, 'library-tile is-marked');
  paintMarks(kept, {});
  assert.equal(kept.card.className, 'library-tile');
});

test('a mark is kept by one route and said to every place that shows the take; refused, put back everywhere', async () => {
  const output = {};
  marked(output, { favorite: true });
  marked(output, { opinion: 'like' });
  assert.deepEqual(output, { favorite: true, opinion: 'like' });
  marked(output, { favorite: false });
  marked(output, { opinion: null });
  assert.deepEqual(output, {});
  // Two places hold their own copy of the take; a third one holds another take.
  const studio = { id: 'r1', conversationId: 'c1', outputs: [{ take: 7 }] },
    archives = structuredClone(studio),
    other = { id: 'r2', conversationId: 'c1', outputs: [{}] },
    heard = [],
    listen = record => told => {
      if (!sameTake(record, told)) return;
      if (record.outputs[told.index] !== told.output) marked(record.outputs[told.index], told.change);
      heard.push([record === studio ? 'studio' : record === archives ? 'archives' : 'other', { ...told.change }]);
    },
    stops = [studio, archives, other].map(record => watchMarks(listen(record))),
    sent = [];
  let refuse = false;
  const api = async (route, body) => {
    sent.push([route, body]);
    if (refuse) throw new Error('Sortie introuvable.');
  };
  assert.equal(await keepMark(api, studio, 0, { favorite: true }), true);
  assert.deepEqual(sent, [['gallery/mark', { conversationId: 'c1', id: 'r1', index: 0, favorite: true }]]);
  assert.deepEqual(heard, [
    ['studio', { favorite: true }],
    ['archives', { favorite: true }],
  ]);
  assert.deepEqual([studio.outputs[0], archives.outputs[0], other.outputs[0]], [{ take: 7, favorite: true }, { take: 7, favorite: true }, {}]);
  // Refused: shown at once all the same, then put back as it was in both, the refusal said once.
  refuse = true;
  const notices = [];
  assert.equal(await keepMark(api, archives, 0, { opinion: 'dislike' }, text => notices.push(text)), false);
  assert.deepEqual(heard.slice(2), [
    ['studio', { opinion: 'dislike' }],
    ['archives', { opinion: 'dislike' }],
    ['studio', { favorite: true, opinion: null }],
    ['archives', { favorite: true, opinion: null }],
  ]);
  assert.deepEqual([studio.outputs[0], archives.outputs[0], notices], [{ take: 7, favorite: true }, { take: 7, favorite: true }, ['Sortie introuvable.']]);
  // A take without that output: nothing asked. A place that stopped listening hears nothing more.
  assert.equal(await keepMark(api, { id: 'x', outputs: [] }, 0, { favorite: true }), false);
  assert.equal(sent.length, 2);
  refuse = false;
  stops.forEach(stop => stop());
  await keepMark(api, studio, 0, { favorite: false });
  assert.deepEqual([heard.length, studio.outputs[0], archives.outputs[0]], [6, { take: 7 }, { take: 7, favorite: true }]);
});

test('(0.6.906) the Prises hold the rows on the screen and one screen above and under them; a tile that stays is not moved', () => {
  const rows = more => rowsInPage({ count: 2000, columns: 2, pitch: 106, height: 630, top: 0, ...more });
  // At the top: the screen and one more under it, in whole rows; in the middle, one above too.
  assert.deepEqual([rows(), rows({ top: 53000 })], [{ from: 0, to: 24 }, { from: 988, to: 1024 }]);
  // At the foot and past it, never more than there is; a last row of one tile; a grid not measured yet, nothing.
  assert.deepEqual(rows({ top: 1e9 }), { from: 2000, to: 2000 });
  assert.deepEqual(rowsInPage({ count: 5, columns: 2, pitch: 100, top: 0, height: 1000 }), { from: 0, to: 5 });
  assert.deepEqual(rowsInPage({ count: 5, columns: 2, pitch: 0, top: 0, height: 0 }), { from: 0, to: 0 });
  // What is put in the grid: those that stay are neither taken out nor put back (they would lose the keys).
  const moved = [],
    parent = {
      children: ['a', 'b', 'c'].map(name => ({ name })),
      get firstElementChild() {
        return this.children[0] ?? null;
      },
      insertBefore(element, before) {
        moved.push(element.name);
        this.children = this.children.filter(child => child !== element);
        this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, element);
      },
    };
  for (const child of parent.children) {
    Object.defineProperty(child, 'nextElementSibling', { get: () => parent.children[parent.children.indexOf(child) + 1] ?? null });
    child.remove = () => (parent.children = parent.children.filter(one => one !== child));
  }
  const [, b, c] = parent.children,
    d = { name: 'd' };
  Object.defineProperty(d, 'nextElementSibling', { get: () => parent.children[parent.children.indexOf(d) + 1] ?? null });
  put(parent, [b, d, c]);
  assert.deepEqual([parent.children.map(child => child.name), moved], [['b', 'd', 'c'], ['d']]);
});
