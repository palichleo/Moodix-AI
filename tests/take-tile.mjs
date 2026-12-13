import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  CAST_MARKS,
  TIGHT,
  TIGHT_NARROW,
  castOf,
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
  tileLook,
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
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
}
const node = (tag, className, text) => new Element(tag, className, text),
  icon = name => new Element('svg', 'icon-' + name),
  shape = element => [element.tag, element.className, element.children.map(child => child.className)];

test('the pieces of a tile: its picture, its number, its star, the sign of its kind, its foot', () => {
  // A clip of the Archives: its number is a button with its box (takes are chosen by it), ▶ in its middle.
  const clip = takeTile({ node, icon, media: 'video', chooses: true });
  assert.deepEqual(shape(clip.card), ['article', 'library-tile', []]);
  assert.equal(clip.card.dataset.media, 'video');
  assert.deepEqual(
    tileParts(clip).map(shape),
    [
      ['button', 'library-pick', []],
      ['button', 'library-number', ['library-box', 'library-number-text']],
      ['button', 'library-star', ['icon-star']],
      ['span', 'library-sign', ['icon-play']],
      ['div', 'library-foot', []],
    ],
  );
  assert.deepEqual([clip.pick.type, clip.number.type, clip.star.type], ['button', 'button', 'button']);
  assert.deepEqual([clip.number.attributes['aria-pressed'], clip.sign.attributes['aria-hidden']], ['false', 'true']);
  // A take of the Prises of the Studio: the same pieces; its number a label (no take is chosen there), the classes of
  // its place after its own.
  const prise = takeTile({ node, icon, media: 'object', named: 'montage-take is-refused' });
  assert.equal(prise.card.className, 'library-tile montage-take is-refused');
  assert.deepEqual(
    tileParts(prise).map(shape),
    [
      ['button', 'library-pick', []],
      ['span', 'library-number', ['library-number-text']],
      ['button', 'library-star', ['icon-star']],
      ['span', 'library-sign', ['icon-cube']],
      ['div', 'library-foot', []],
    ],
  );
  // An image: nothing in its middle.
  assert.deepEqual(tileParts(takeTile({ node, icon, media: 'image' })).map(part => part.className), [
    'library-pick',
    'library-number',
    'library-star',
    'library-foot',
  ]);
  // A sound has no picture: its name and its wave (40 bars) between its number and its foot, the wave and its length
  // at the left of its foot.
  const sound = takeTile({ node, icon, media: 'audio', sound: { name: 'Vagues', length: '03.00 S' } });
  assert.equal(sound.card.className, 'library-tile is-sound');
  assert.deepEqual(tileParts(sound).map(part => part.className), [
    'library-pick',
    'library-number',
    'library-star',
    'library-sound',
    'library-foot',
  ]);
  assert.deepEqual(
    [shape(sound.middle), sound.bars.length, sound.middle.children[0].textContent],
    [['span', 'library-sound', ['library-sound-name', 'library-wave']], 40, 'Vagues'],
  );
  assert.deepEqual(sound.foot.children.map(shape), [['span', 'library-type', ['icon-wave', 'library-type-words']]]);
  // (Its name, cut by « … » on a narrow tile, is whole in a bubble.)
  assert.equal(sound.middle.children[0].dataset.tip, 'Vagues');
  assert.equal(sound.foot.children[0].children[1].textContent, '03.00 S');
  // A take that is not there yet (being made): nothing to press.
  assert.equal(takeTile({ node, icon, media: 'image', still: true }).pick.tag, 'span');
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
  assert.deepEqual(
    [
      [160, 160],
      [129, 97],
      [129, 96],
      [115, 86],
      [95, 160],
      [160, 95],
      [50, 60],
      [49, 160],
      [160, 59],
    ].map(([width, height]) => tileLook(width, height)),
    ['', '', '', 'narrow', 'narrow', 'narrow', 'narrow', 'slim', 'slim'],
  );
  const kept = takeTile({ node, icon, media: 'image' });
  // (0.6.843) Under 120 px wide, no room at the left of its foot for « En faire un personnage » and « En faire un lieu »
  // beside its opinions: `is-tight`. Under 96 px on a tile drawn narrow (by its height: 115 × 86 in the Prises at
  // 1158 px), whose marks are of 22 px.
  sizeTile(kept, 115, 86);
  assert.equal(kept.card.className, 'library-tile is-narrow');
  sizeTile(kept, 95, 86);
  assert.equal(kept.card.className, 'library-tile is-narrow is-tight');
  sizeTile(kept, 40, 40);
  assert.equal(kept.card.className, 'library-tile is-tight is-slim');
  sizeTile(kept, 129, 97);
  assert.equal(kept.card.className, 'library-tile');
  sizeTile(kept, 119.5, 97);
  assert.equal(kept.card.className, 'library-tile is-tight');
  sizeTile(kept, 120, 97);
  assert.equal(kept.card.className, 'library-tile');
  assert.deepEqual([TIGHT, TIGHT_NARROW], [120, 96]);
});

test('(0.6.843) the tile of an image: « En faire un personnage » and « En faire un lieu » at the left of its foot', async () => {
  const kept = takeTile({ node, icon, media: 'image' }),
    pressed = [];
  castOf(kept, { node, icon, press: (kind, event) => pressed.push([kind, event]) });
  castOf(kept, { node, icon, press: () => assert.fail('made once') });
  opinionsOf(kept, { node, icon, press() {} });
  // Before its opinions in its foot: at its left, they at its right (moodix.css).
  assert.deepEqual(shape(kept.foot), ['div', 'library-foot has-opinions', ['library-cast', 'library-opinions']]);
  assert.deepEqual([kept.foot.children[0].attributes.role, kept.foot.children[0].attributes['aria-label']], ['group', 'Distribution']);
  assert.deepEqual(
    kept.castMarks.map(button => [
      button.className,
      button.type,
      button.dataset.kind,
      button.attributes['aria-label'],
      button.dataset.tip,
      button.children[0].className,
    ]),
    [
      ['library-cast-mark', 'button', 'character', 'En faire un personnage', 'En faire un personnage', 'icon-person'],
      ['library-cast-mark', 'button', 'place', 'En faire un lieu', 'En faire un lieu', 'icon-place'],
    ],
  );
  assert.deepEqual(CAST_MARKS.map(([kind]) => kind), ['character', 'place']);
  kept.castMarks[1].onclick('pressed');
  kept.castMarks[0].onclick('again');
  assert.deepEqual(pressed, [
    ['place', 'pressed'],
    ['character', 'again'],
  ]);
  // An image only: a clip, a sound, an object become no character.
  for (const media of ['video', 'audio', 'object']) {
    const other = takeTile({ node, icon, media, sound: media === 'audio' ? { name: 'Vagues', length: '' } : null });
    castOf(other, { node, icon, press() {} });
    assert.equal(other.castMarks, undefined, media);
    assert.ok(!other.foot.children.some(child => child.className === 'library-cast'), media);
  }
  // Drawn as its opinions (under the pointer or the keyboard), in the two pages; out of sight on a tile too narrow
  // and on a pile, never laid over its number nor its opinions (the foot is a row: they are beside them).
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n'),
    all = ':is(.library-star, .library-like, .library-dislike, .library-cast-mark)';
  assert.ok(css.includes(`:is(#library-view, #bobine-view) ${all} {\n  flex: none;\n  width: var(--mark);\n  height: var(--mark);`));
  assert.ok(
    css.includes(
      `:is(#library-view, #bobine-view)\n  .library-tile:is(:hover, :has(:focus-visible))\n  ${all},\n` +
        `:is(#library-view, #bobine-view) :is(.library-star, .library-like, .library-dislike)[aria-pressed='true'] {\n  opacity: 1;\n}`,
    ),
  );
  assert.ok(
    css.includes(
      ':is(#library-view, #bobine-view) .library-cast {\n  flex: none;\n  margin-left: -4px;\n  display: flex;\n  pointer-events: auto;\n}',
    ),
  );
  assert.ok(
    css.includes(':is(#library-view, #bobine-view) .library-tile:is(.is-tight, .is-pile) .library-cast {\n  display: none;\n}'),
  );
  const rules = css.slice(css.indexOf('/* (0.6.843, « Pas assez mis en valeur ») « En faire un personnage »'), css.indexOf('/* « J\'aime » and « Je n\'aime pas » are made'));
  assert.ok(rules.length > 300);
  assert.doesNotMatch(rules, /translate|position: absolute/);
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
  // Its opinions: made once, at the right of its foot, each with its name and its bubble.
  opinionsOf(kept, { node, icon, given: 'like', press: name => pressed.push(name) });
  opinionsOf(kept, { node, icon, press: () => assert.fail('made once') });
  assert.deepEqual(shape(kept.foot), ['div', 'library-foot has-opinions', ['library-opinions']]);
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
  // A favorite « Je n'aime pas »: the star lit and named again, the tile paler among the others (not when asked so).
  paintMarks(kept, { favorite: true, opinion: 'dislike' });
  assert.deepEqual(
    [said(), kept.star.attributes['aria-label'], kept.card.className],
    [['true', 'false', 'true'], 'Retirer des favoris', 'library-tile is-favorite is-disliked'],
  );
  paintMarks(kept, { favorite: true, opinion: 'dislike' }, { pale: false });
  assert.equal(kept.card.className, 'library-tile is-favorite');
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

test('one piece and one CSS: the Archives, the Studio and the window of a take use the tile and its marks', async () => {
  const read = name => readFile(new URL('../public/' + name, import.meta.url), 'utf8');
  const [library, montage, media, server] = await Promise.all([
    read('library.mjs'),
    read('montage.mjs'),
    read('media-window.mjs'),
    readFile(new URL('../server.mjs', import.meta.url), 'utf8'),
  ]);
  for (const [name, text] of Object.entries({ library, montage })) {
    assert.match(text, /from '\.\/take-tile\.mjs';/, name);
    assert.match(text, /\btakeTile\(\{/, name);
    assert.match(text, /\bkeepMark\(api, /, name);
    assert.match(text, /\bwatchMarks\(told => \{/, name);
    // (0.6.907) Nor the veil and the picture of a character or of a place: said by the same piece in both.
    assert.match(text, /\bcastSign\(kept, /, name);
    // Neither draws a tile of its own: its pieces are made in one place.
    assert.doesNotMatch(text, /node\('(button|span|div)', 'library-(star|like|dislike|opinions|sign|foot|number)'/, name);
  }
  assert.match(media, /const mark = \(record, index, change\) => keepMark\(api, record, index, change, notice\);/);
  assert.match(media, /\bwatchMarks\(told => \{/);
  // One route for the three, asked in one place; but the takes chosen in the Archives, marked together there, which
  // say it to the others all the same (saidMark).
  for (const [name, text] of Object.entries({ montage, media })) assert.doesNotMatch(text, /api\('gallery\/mark'/, name);
  assert.equal(library.split("api('gallery/mark'").length - 1, 1);
  assert.match(library, /marked\(outputOf\(record\), change\);\s+saidMark\(record, record\.outputIndex \?\? 0, change\);/);
  assert.match(server, /\['\/take-tile\.mjs', \['take-tile\.mjs', 'text\/javascript; charset=utf-8'\]\]/);
});
