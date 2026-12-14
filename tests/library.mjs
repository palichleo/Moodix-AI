import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { access, mkdir, writeFile } from 'node:fs/promises';
import {
  LOWEST,
  NARROWEST,
  OPINIONS,
  ROW,
  ROW_MAX,
  ROW_MIN,
  WHEN_MS,
  facetsOf,
  justify,
  layoutSheet,
  lengthText,
  mediaOf,
  monthOf,
  opinionShown,
  pilesOf,
  rowOf,
  setupLibrary,
} from '../public/library.mjs';
import { deleteWords, montageWords } from '../public/take-delete.mjs';
import { dateWord } from '../public/media-details.mjs';
import { setupProjectNavigation } from '../public/project-navigation.mjs';
import { createApplication } from '../server.mjs';
import { Gallery } from '../lib/gallery.mjs';
import { newMontage } from '../lib/montages.mjs';
import { STUDIO_ID } from '../lib/studio.mjs';

class Element {
  constructor(tag = '', className = '', textContent = '') {
    Object.assign(this, { tag, className, textContent, children: [], dataset: {}, attributes: {} });
    Object.assign(this, { hidden: false, value: '' });
    // (0.6.598) Its variables, as the page sets them (the place of a tile, its colors).
    this.style = { setProperty: (name, value) => (this.style[name] = value) };
    // The classes it gains and loses while shown (« is-playing » on the button of a sound).
    const marks = (this.marks = new Set());
    this.classList = {
      add: name => marks.add(name),
      remove: name => marks.delete(name),
      // (0.6.582) « Reprendre » marks its short titles (project-navigation.mjs, renderResume).
      toggle: (name, on) => (on ? marks.add(name) : marks.delete(name)),
    };
  }
  append(...items) {
    for (const item of items) if (item instanceof Element) item.parent = this;
    this.children.push(...items);
  }
  replaceChildren(...items) {
    for (const item of items) if (item instanceof Element) item.parent = this;
    this.children = items;
  }
  // (0.6.624) The edges of a pile, under the picture of its tile.
  prepend(...items) {
    for (const item of items) if (item instanceof Element) item.parent = this;
    this.children.unshift(...items);
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  // (0.6.598) The element it is in (the tile of a button that takes the focus).
  get parentElement() {
    return this.parent ?? null;
  }
  // What the fil and its menus ask of an element (project-navigation.mjs). (0.6.622) The last listener of each event
  // kept, for a test to call it (the pointer over a tile).
  addEventListener(name, listener) {
    (this.listeners ??= {})[name] = listener;
  }
  querySelector() {
    return null;
  }
  contains(other) {
    return walk(this).includes(other);
  }
  getBoundingClientRect() {
    return { left: 36, top: 90, right: 180, bottom: 123, width: 144, height: 33 };
  }
  // Out of the element it was in (the question of a take, answered).
  remove() {
    this.removed = true;
    if (this.parent) this.parent.children = this.parent.children.filter(item => item !== this);
  }
  // The element that has the focus last (after a take deleted, the one after it).
  focus() {
    Element.focused = this;
  }
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
  }
}
const walk = element => [element, ...element.children.flatMap(walk)];
const find = (element, className) => walk(element).find(item => item.className === className);
const tiles = element => walk(element).filter(item => item.className?.startsWith?.('library-tile')).map(item => item.dataset.id);
// (0.6.625) A line of the panel of filters (`section`: kinds, opinions, formats or projects; `value` 'all': « Tout »),
// its number, and a project there.
// (0.6.894) The projects are no longer in the panel: in their small window, opened from « Tous les projets » in the bar
// of the top (opened here when it is not).
const projectList = f => {
  const shown = () => walk(f.$('library-view')).find(item => item.className === 'library-talks-window is-projects');
  if (!shown()) f.$('library-project').onclick();
  return shown().children[0];
};
const choice = (f, section, value) =>
  section === 'projects'
    ? projectList(f).children.find(item => item.dataset?.value === value)
    : walk(f.$('library-sections')).find(
        item => item.parent?.parent?.dataset?.section === section && item.dataset?.value === value,
      );
const number = (f, section, value) => find(choice(f, section, value), 'library-choice-count')?.textContent;
const project = (f, id) => choice(f, 'projects', id);
const card = (f, id) => walk(f.$('library-grid')).find(item => item.className?.startsWith?.('library-tile') && item.dataset.id === id);

const PROJECTS = [
  { id: 'inbox', name: 'Conversations' },
  { id: 'p1', name: 'Voyage' },
];
const HISTORY = [
  { id: 'c1', title: 'Plage', projectId: 'p1', createdAt: '2026-11-14T10:00:00.000Z' },
  { id: 'c2', title: 'Idées', projectId: 'inbox', createdAt: '2026-11-13T10:00:00.000Z' },
];
const november14 = '14 nov.' + (new Date().getFullYear() === 2026 ? '' : ' 2026');
const output = (conversation, id, extra = {}) => ({ originalUrl: `/media/generated/${conversation}/${id}/0?key=k`, ...extra });
// As the server sends them: the newest first, each with its project.
const RUNS = [
  {
    id: 'r1',
    conversationId: 'c1',
    projectId: 'p1',
    prompt: 'Une plage',
    createdAt: '2026-11-14T10:00:00.000Z',
    outputs: [output('c1', 'r1', { thumbUrl: '/media/thumbnail/r1' })],
  },
  {
    id: 'r2',
    conversationId: 'c2',
    projectId: 'inbox',
    mediaType: 'video',
    prompt: 'Un clip',
    // (0.6.141) A clip continued: 121 frames, then 232 more. Its file plays 14,71 s; the 241 frames it
    // generated, overlap included, read « 10.04 S ».
    parameters: { frames: 241, fps: 24, continuation: { overlapFrames: 9, sourceFrames: 121, newFrames: 232 } },
    outputs: [output('c2', 'r2')],
  },
  { id: 'r3', conversationId: 'open', projectId: 'p1', mediaType: 'audio', prompt: 'Des vagues', outputs: [output('open', 'r3')] },
  { id: 'r4', conversationId: STUDIO_ID, projectId: 'inbox', legacy: true, prompt: '', outputs: [output(STUDIO_ID, 'r4')] },
];

function fixture({
  runs = RUNS,
  historyItems = HISTORY,
  fail = '',
  conversationId = 'open',
  sheet = null,
  ...more
} = {}) {
  const nodes = new Map(),
    $ = id => {
      if (!nodes.has(id)) nodes.set(id, new Element('', id));
      return nodes.get(id);
    };
  // (0.6.598) `sheet`: a page that lays the sheet out, `width` wide, in what scrolls it, `height` high (`scroller`);
  // the events of the sheet itself (the focus) in `listeners`.
  let scroller = null;
  if (sheet) {
    const grid = $('library-grid');
    scroller = { clientHeight: sheet.height, scrollTop: 0, listeners: {} };
    scroller.addEventListener = (name, fn) => (scroller.listeners[name] = fn);
    grid.listeners = {};
    grid.addEventListener = (name, fn) => (grid.listeners[name] = fn);
    Object.defineProperty(grid, 'parentElement', { value: scroller });
    grid.clientWidth = sheet.width;
  }
  const state = { projects: [...PROJECTS], historyItems, conversationId, projectId: 'p1' },
    asked = [],
    viewed = [],
    opened = [],
    created = [],
    filters = [];
  const library = setupLibrary({
    $,
    state,
    node: (...args) => new Element(...args),
    icon: name => new Element('svg', 'icon-' + name),
    api: async route => {
      asked.push(route);
      if (fail) throw new Error(fail);
      return Response.json({ runs });
    },
    viewOutput: (record, index) => viewed.push([record.id, index]),
    openConversation: id => opened.push(id),
    newConversation: id => created.push(id),
    onFilter: filter => filters.push(filter),
    ...more,
  });
  return { library, $, state, asked, viewed, opened, created, filters, scroller };
}

test('Archives search the current output of each batch by number, prompt and model, within the selected filters', async () => {
  const image = { ...RUNS[0], prompt: 'Une île', workflowName: 'Éclipse',
    outputs: [{ originalUrl: '/a.png', take: 80 }, { originalUrl: '/b.png', take: 81 }] };
  const clip = { ...RUNS[1], outputs: [output('c2', 'r2', { take: 810 })] };
  const f = fixture({ runs: [image, clip] });
  await f.library.show();
  const grid = f.$('library-grid'), field = f.$('library-search');
  field.value = '81';
  field.oninput?.();
  assert.deepEqual(tiles(grid), ['r1', 'r2']);
  // (0.6.622) Its number alone, at the top left of its tile, always there.
  const numbers = walk(grid).filter(item => item.className === 'library-number');
  assert.deepEqual(numbers.map(item => find(item, 'library-number-text').textContent), ['81', '810']);
  assert.ok(numbers.every(item => item.parent.className.startsWith('library-tile') && !item.hidden));
  find(grid, 'library-pick').onclick();
  assert.deepEqual(f.viewed, [['r1', 1]]);
  field.value = ' ile ECLIPSE 81 ';
  field.oninput();
  assert.deepEqual(tiles(grid), ['r1']);
  f.library.choose({ projects: ['p1'], kinds: ['video'] });
  assert.deepEqual(tiles(grid), []);
  assert.match(find(f.$('library-empty'), 'library-note').textContent, /ile ECLIPSE 81/);
  await f.library.show({ project: 'p1' });
  assert.deepEqual(tiles(grid), ['r1']);
  field.onkeydown({ key: 'Escape' });
  assert.equal(field.value, '');
  // (0.6.624) The two takes of the run, made together: one pile, its two tries counted.
  assert.deepEqual([tiles(grid), find(grid, 'library-pile').attributes['aria-label']], [['r1'], 'Voir les 2 essais']);
  assert.equal(f.$('library-total').textContent, '2 prises');
});

test('Archives search reel names by words including digits in Tout and Bobines', async () => {
  const reels = [
    { id: 'b1', project: 'p1', name: 'Été 2026', archived: { at: '2026-07-01', plans: 0, pictures: [] } },
    { id: 'b2', project: 'p1', name: 'Été 2025', archived: { at: '2025-07-01', plans: 0, pictures: [] } },
  ];
  const f = fixture({ api: async () => Response.json({ runs: RUNS, bobines: reels }) });
  await f.library.show();
  const grid = f.$('library-grid'), field = f.$('library-search');
  field.value = '2026 ete';
  field.oninput?.();
  assert.deepEqual(tiles(grid), ['b1']);
  assert.equal(f.$('library-total').textContent, '1 bobine');
  f.library.choose({ kinds: ['bobine'] });
  assert.deepEqual(tiles(grid), ['b1']);
  f.library.choose({ projects: ['inbox'] });
  assert.deepEqual(tiles(grid), []);
});

test('a length rounded up to the next minute is said with it: « 2:00 », never « 1:60 » (0.6.280)', () => {
  assert.deepEqual([6.04, 59.996, 75, 119.4, 119.6].map(lengthText), ['06.04 S', '1:00', '1:15', '1:59', '2:00']);
});

test('a creation is of its media type, or of what its file says; (0.6.625) the filters of the panel keep it', () => {
  assert.equal(mediaOf({ mediaType: 'video' }), 'video');
  assert.equal(mediaOf({ mediaType: 'audio' }), 'audio');
  assert.equal(mediaOf({ outputs: [{ source: { mime: 'video/webm' } }] }), 'video');
  assert.equal(mediaOf({ outputs: [{ mime: 'audio/flac' }] }), 'audio');
  assert.equal(mediaOf({ outputs: [{}] }), 'image');
  const runs = [
    { id: 'a', projectId: 'p1', conversationId: 'c1' },
    { id: 'b', projectId: 'inbox', conversationId: 'c2', mediaType: 'video' },
    // Without a project: « Sans projet » (0.6.0).
    { id: 'c', conversationId: 'c3', mediaType: 'audio' },
  ];
  // What the panel reads of each: its project and its kind.
  assert.deepEqual(runs.map(run => [facetsOf(run).projects, facetsOf(run).kinds]), [['p1', 'image'], ['inbox', 'video'], ['inbox', 'audio']]);
  // (0.6.830) AVIS: the marks of a take, none, one or two; its format (a sound has none).
  const marked = [
    { id: 'liked', outputs: [{ favorite: true, width: 1344, height: 768 }] },
    { id: 'disliked', mediaType: 'video', outputs: [{ favorite: true, opinion: 'dislike', width: 768, height: 1344 }] },
    { id: 'plain', mediaType: 'audio', outputs: [{}] },
  ];
  assert.deepEqual(marked.map(run => facetsOf(run).opinions), [['favorite'], ['favorite', 'dislike'], []]);
  assert.deepEqual(marked.map(run => facetsOf(run).formats), ['16:9', '9:16', '']);
});

test('(0.6.896) AVIS, every combination of its three lines: none chosen shows all, else only the takes with a mark chosen', () => {
  // Every take a person can make: no mark, each mark alone, the star with each opinion (one opinion at most).
  const takes = {
    none: {},
    star: { favorite: true },
    like: { opinion: 'like' },
    dislike: { opinion: 'dislike' },
    'star+like': { favorite: true, opinion: 'like' },
    'star+dislike': { favorite: true, opinion: 'dislike' },
  };
  const runs = Object.entries(takes).map(([id, marks]) => ({ id, outputs: [marks] })),
    shown = chosen => {
      const marks = chosen?.length ? new Set(chosen) : null;
      return runs.filter(run => opinionShown(marks, facetsOf(run).opinions)).map(run => run.id);
    },
    all = Object.keys(takes);
  assert.deepEqual(OPINIONS.map(item => [item.id, item.label]), [
    ['favorite', 'Favoris'],
    ['like', 'J’aime'],
    ['dislike', 'Je n’aime pas'],
  ]);
  // None chosen: everything, the takes without a mark too (his word of 13/12: « par défaut tout désélectionné »).
  assert.deepEqual([shown(null), shown([])], [all, all]);
  // The three chosen: every take that has a mark, never one without.
  assert.deepEqual(shown(['favorite', 'like', 'dislike']), all.slice(1));
  // Two of them.
  assert.deepEqual(shown(['favorite', 'like']), ['star', 'like', 'star+like', 'star+dislike']);
  assert.deepEqual(shown(['favorite', 'dislike']), ['star', 'dislike', 'star+like', 'star+dislike']);
  assert.deepEqual(shown(['like', 'dislike']), ['like', 'dislike', 'star+like', 'star+dislike']);
  // One alone: its takes only; a favorite that is « J'aime » too is there under either.
  assert.deepEqual(shown(['favorite']), ['star', 'star+like', 'star+dislike']);
  assert.deepEqual(shown(['like']), ['like', 'star+like']);
  assert.deepEqual(shown(['dislike']), ['dislike', 'star+dislike']);
  // The rule itself.
  assert.equal(opinionShown(new Set(['favorite', 'like', 'dislike']), []), false);
  assert.equal(opinionShown(new Set(['favorite']), ['favorite']), true);
  assert.equal(opinionShown(new Set(), []), true);
  assert.equal(opinionShown(null, []), true);
});

test('every project: each creation with its project and its conversation; a click shows it', async () => {
  const f = fixture();
  await f.library.show();
  // The open conversation is asked for too, even before it is saved.
  assert.deepEqual(f.asked, ['library?images=0&conversation=open&project=p1']);
  const grid = f.$('library-grid');
  assert.deepEqual(tiles(grid), ['r1', 'r2', 'r3', 'r4']);
  assert.equal(f.$('library-total').textContent, '4 prises');
  assert.equal(f.$('library-empty').hidden, true);
  // (0.6.625) The numbers of the panel of filters: each project (« Sans projet » too), each kind.
  assert.deepEqual(
    [number(f, 'projects', 'p1'), number(f, 'projects', 'inbox'), number(f, 'kinds', 'image')],
    ['2', '2', '2'],
  );
  // (0.6.621) One sheet by date: its takes in the sheet itself, no title of a day nor of a project between them.
  assert.ok(grid.children.every(item => item.className.startsWith('library-tile')));
  assert.equal(walk(grid).some(item => /library-day/.test(item.className ?? '')), false);
  // Every project shown: no name on the line above the sheet.
  assert.equal(f.$('library-shown').hidden, true);
  const [image, clip, sound, before] = walk(grid).filter(item => item.className?.startsWith?.('library-tile'));
  // (0.6.622) One tile for every kind: its picture (a click opens it), its number; (0.6.830) then its foot, « J'aime »
  // and « Je n'aime pas » as in the window of a take, the same drawings and the same names; nothing else written on
  // it, its prompt and where it was made in its fiche (below). (0.6.923) Its shadows over its picture, under its
  // number. (0.6.924) Its star in the group of its marks, at the right of its foot, after « J'aime » and « Je n'aime
  // pas »: in the corner.
  assert.deepEqual(
    image.children.map(item => item.className),
    ['library-pick', 'library-shade', 'library-number', 'library-foot'],
  );
  const marksOf = item => {
    const group = find(item, 'library-marks');
    return [
      group.parent.className,
      group.attributes.role,
      ...group.children.map(button =>
        [
          button.className,
          button.children[0].className,
          button.attributes['aria-label'],
          button.dataset.tip,
          button.attributes['aria-pressed'],
        ].join(' | '),
      ),
    ];
  };
  // « J'aime » and « Je n'aime pas » are made when they can be seen, not with the tile (four elements less on each
  // take that scrolls by): the pointer on it, or the keyboard; made once, before the star.
  const star = 'library-star | icon-star | Mettre en favori | Mettre en favori | false';
  for (const item of [image, clip, sound, before]) {
    assert.deepEqual([find(item, 'library-like'), marksOf(item)], [undefined, ['library-foot', 'group', star]]);
    item.listeners[item === clip ? 'focusin' : 'pointerenter']();
    assert.deepEqual(marksOf(item), [
      'library-foot',
      'group',
      'library-like | icon-like | J’aime | J’aime | false',
      'library-dislike | icon-dislike | Je n’aime pas | Je n’aime pas | false',
      star,
    ]);
    item.listeners.pointerenter();
    item.listeners.pointerleave();
    assert.equal(walk(item).filter(part => part.className === 'library-like').length, 1);
  }
  assert.deepEqual(
    [find(image, 'library-star').children[0].className, find(image, 'library-star').attributes['aria-label']],
    ['icon-star', 'Mettre en favori'],
  );
  assert.equal(find(image, 'library-pick').attributes['aria-label'], 'Image · Une plage · Voyage · Plage · ' + november14);
  assert.equal(find(sound, 'library-pick').attributes['aria-label'], 'Son · Des vagues · Voyage · Nouvelle conversation');
  assert.equal(find(before, 'library-pick').attributes['aria-label'], 'Image · Sans conversation');
  // The picture: its thumbnail; (0.6.598) never a player in the sheet, nor the file of a take in its tile: a clip
  // without its thumbnail waits on its gradient, its picture not shown yet (the thumbnails the sheet lacks: see below).
  assert.equal(walk(image).find(item => item.tag === 'img').src, '/media/thumbnail/r1');
  assert.equal(walk(grid).some(item => item.tag === 'video'), false);
  assert.deepEqual(['hidden', 'src'].map(name => walk(clip).find(item => item.tag === 'img')[name]), [true, undefined]);
  // (0.6.923, maquette « les boutons d'une prise ») A clip: the full pictogram of a clip before its number, kept from
  // a screen reader, nothing in its middle and no length written on it; an image: its number alone.
  assert.deepEqual(clip.children.map(item => item.className), [
    'library-pick',
    'library-shade',
    'library-number',
    'library-foot',
  ]);
  const play = find(clip, 'library-kind');
  assert.deepEqual(
    [play.children.map(part => part.className), play.attributes['aria-hidden'], play.parent.className],
    [['icon-pl-video', 'icon-pl-video'], 'true', 'library-number'],
  );
  assert.equal(walk(clip).some(item => /\d\d\.\d\d S/.test(item.textContent ?? '')), false);
  assert.equal(find(clip, 'library-type'), undefined);
  assert.equal(find(image, 'library-type'), undefined);
  assert.deepEqual([find(image, 'library-kind').hidden, find(image, 'library-kind').children], [true, []]);
  // A sound, which has no picture, keeps what says it: square, its name small under its number, its wave (flat until
  // it is read) in its middle, the wave and its length at the left of its foot; no player, nothing that plays.
  assert.deepEqual(sound.children.map(item => item.className), [
    'library-pick',
    'library-shade',
    'library-number',
    'library-sound',
    'library-foot',
  ]);
  const names = name => find(sound, name).children.map(part => part.className);
  assert.deepEqual(names('library-foot'), ['library-type', 'library-marks']);
  assert.deepEqual(names('library-type'), ['icon-pl-son', 'library-type-words']);
  assert.equal(find(sound, 'library-sound-name').textContent, 'Des vagues');
  assert.equal(find(sound, 'library-sound-name').parent.className, 'library-sound');
  assert.equal(find(sound, 'library-wave').children.length, 40);
  assert.equal(walk(grid).some(item => item.tag === 'audio' || /library-listen/.test(item.className ?? '')), false);
  // (0.6.198) Without a number of take, what it is as the filters say it: « Vidéo » (« Clip » before); no label.
  assert.equal(find(clip, 'library-pick').attributes['aria-label'], 'Vidéo · Un clip · Sans projet · Idées');
  assert.equal(find(clip, 'library-number').hidden, true);
  find(image, 'library-pick').onclick();
  assert.deepEqual(f.viewed, [['r1', 0]]);
});

test('archives show, count, open and confirm deletion of the selected output of a batch', async () => {
  const batch = { ...RUNS[0], outputs: [
    { take: 7, thumbUrl: '/first.jpg', originalUrl: '/first.png' },
    { take: 8, thumbUrl: '/second.jpg', originalUrl: '/second.png', montages: ['Le second plan'] },
  ] };
  let opened, removed;
  const f = fixture({ runs: [batch], viewOutput: (record, index, blob, around) => { opened = { record, index, around }; }, remove: async record => { removed = record; return true; } });
  await f.library.show();
  const grid = f.$('library-grid');
  assert.equal(f.$('library-total').textContent, '2 prises');
  assert.equal(number(f, 'kinds', 'image'), '2');
  // (0.6.624) Made together: one pile, unfolded by « ▣ 2 ».
  find(grid, 'library-pile').onclick();
  const picks = walk(grid).filter(item => item.className === 'library-pick');
  assert.deepEqual(picks.map(pick => [pick.children[0].src, pick.getAttribute('aria-label').split(' · ')[0]]),
    [['/first.jpg', 'Prise 7'], ['/second.jpg', 'Prise 8']]);
  picks[1].onclick();
  assert.equal(opened.index, 1);
  assert.equal(opened.record.outputs[opened.index].originalUrl, '/second.png');
  assert.equal(opened.around.at(), 1);
  // (0.6.623) Chosen by its number, then « Supprimer » in the bar of the choice: the Studio's question, its deletion.
  walk(grid).filter(item => item.className === 'library-number')[1].onclick({});
  const bar = f.$('library-bar');
  bar.children.find(item => item.children?.[1]?.textContent === 'Supprimer').onclick();
  assert.equal(find(bar, 'studio-confirm-text').textContent, 'Supprimer la prise 8 ?');
  assert.equal(find(bar, 'studio-confirm-note').textContent, 'Elle sert dans la bobine « Le second plan »');
  find(bar, 'studio-confirm-yes').onclick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual([removed.id, removed.outputIndex], [batch.id, 1]);
});

test('archives skip missing batch outputs and keep the original index of tiles and reel pictures', async () => {
  const batch = { ...RUNS[0], outputs: [
    { gone: true, thumbUrl: '/missing.jpg' },
    { take: 8, thumbUrl: '/second.jpg' },
    { removed: true },
    { take: 10, thumbUrl: '/fourth.jpg' },
  ] };
  const bobines = [{ id: 'reel', name: 'Film', project: 'p1', archived: {
    at: batch.createdAt, seconds: 2, plans: 2,
    pictures: [0, 3].map(output => ({ runId: batch.id, conversationId: batch.conversationId, output })),
  } }];
  const f = fixture({ api: async () => Response.json({ runs: [batch], bobines }) });
  await f.library.show();
  const grid = f.$('library-grid');
  assert.equal(number(f, 'kinds', 'image'), '2');
  // (0.6.624) Its two takes left: one pile, unfolded.
  find(grid, 'library-pile').onclick();
  const picks = walk(grid).filter(item => item.className === 'library-pick' && item.children[0]?.tag === 'img');
  assert.deepEqual(picks.map(pick => pick.children[0].src), ['/second.jpg', '/fourth.jpg']);
  for (const pick of picks) pick.onclick();
  assert.deepEqual(f.viewed, [[batch.id, 1], [batch.id, 3]]);
  // (0.6.622) Three frames: a take gone, an empty one.
  assert.deepEqual(find(grid, 'library-reel').children.map(cell => cell.src ?? null), [null, '/fourth.jpg', null]);
});

test('(0.6.625) on a project: its takes, without its name; the search finds the name of a conversation', async () => {
  const f = fixture();
  await f.library.show({ project: 'p1' });
  assert.equal(f.$('library-total').textContent, '2 prises');
  assert.deepEqual(f.library.filter(), { kinds: null, roles: null, opinions: null, formats: null, projects: ['p1'], words: '' });
  assert.deepEqual(f.filters.at(-1), { project: 'p1' });
  // Its creations only, the open conversation's among them, without the project in their line.
  assert.deepEqual(tiles(f.$('library-grid')), ['r1', 'r3']);
  assert.equal(find(f.$('library-grid'), 'library-pick').attributes['aria-label'], 'Image · Une plage · Plage · ' + november14);
  // Every project: « Idées », the name of the conversation of the clip, finds it (without accents nor capitals).
  await f.library.show({ project: 'all' });
  f.$('library-search').value = 'IDEES';
  f.$('library-search').oninput();
  assert.deepEqual(tiles(f.$('library-grid')), ['r2']);
  assert.deepEqual(f.opened, [], 'the Chat does not open');
});

test('(0.6.625) the fil no longer heads the Archives: hidden there, its menu of projects that of the Chat', async t => {
  const f = fixture(),
    previous = [globalThis.document, globalThis.window],
    menus = [];
  globalThis.document = {
    body: { dataset: {}, append: element => menus.push(element) },
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.window = { innerWidth: 1280, innerHeight: 720, addEventListener() {}, removeEventListener() {} };
  t.after(() => ([globalThis.document, globalThis.window] = previous));
  Object.assign(f.state, { view: 'library', saveHistory: true, status: {}, messages: [] });
  f.$('conversation-title').textContent = 'Nouvelle conversation';
  const fil = setupProjectNavigation({
    $: f.$,
    state: f.state,
    node: (...args) => new Element(...args),
    icon: name => new Element('svg', 'icon-' + name),
    api: async () => Response.json({}),
    openConversation() {},
    newConversation() {},
    removeConversation() {},
  });
  await f.library.show();
  fil.render();
  // Their panel of filters chooses the projects shown: the fil is hidden there, and knows nothing of the Archives.
  assert.equal(f.$('thread').hidden, true);
  assert.equal('useLibrary' in fil, false);
  // Its menu of projects: those of the conversation open, as in the Chat; no « Tous les projets », no numbers.
  f.$('thread-project').onclick();
  const menu = menus.at(-1);
  assert.deepEqual(
    walk(menu)
      .filter(item => item.className === 'thread-choice-name')
      .map(item => item.textContent),
    ['Voyage', 'Sans projet'],
  );
  assert.equal(walk(menu).some(item => /thread-choice-count|is-shelf/.test(item.className ?? '')), false);
});

test('returning to Archives restores the filters; (0.6.625) a project gone leaves them', async () => {
  const f = fixture();
  await f.library.show();
  f.library.choose({ projects: ['p1'], kinds: ['image'] });
  await f.library.show();
  assert.deepEqual(f.library.filter(), {
    kinds: ['image'],
    roles: null,
    opinions: null,
    formats: null,
    projects: ['p1'],
    words: '',
  });
  assert.deepEqual(tiles(f.$('library-grid')), ['r1']);
  f.state.projects = f.state.projects.filter(project => project.id !== 'p1');
  await f.library.show();
  assert.deepEqual(f.library.filter(), { kinds: ['image'], roles: null, opinions: null, formats: null, projects: null, words: '' });
  assert.deepEqual(f.filters.at(-1), { project: 'all' });
});

test('an older year appears on the take', async () => {
  const year = new Date().getFullYear() - 1;
  const f = fixture({ runs: [{ ...RUNS[0], createdAt: new Date(year, 10, 14, 12).toISOString() }] });
  await f.library.show();
  assert.match(find(f.$('library-grid'), 'library-pick').attributes['aria-label'], new RegExp(' · 14 nov\\. ' + year + '$'));
});

// (0.6.625) Two images 16:9 of « Voyage », one a favorite; a clip 9:16 « Je n'aime pas » and a sound of no project.
const PANEL = [
  ['v1', 'p1', 'c1', '', 'Une plage', { favorite: true, width: 1344, height: 768, thumbUrl: '/media/thumbs/v1' }],
  ['v2', 'p1', 'c1', '', 'Une dune', { width: 1344, height: 768 }],
  ['n1', 'inbox', 'c2', 'video', 'Un clip', { opinion: 'dislike', width: 768, height: 1344 }],
  ['s1', 'inbox', 'c2', 'audio', 'Des vagues', {}],
].map(([id, projectId, conversationId, mediaType, prompt, extra], at) => ({
  id,
  conversationId,
  projectId,
  ...(mediaType ? { mediaType } : {}),
  prompt,
  createdAt: new Date(Date.parse('2026-11-14T10:00:00.000Z') - at * 3600000).toISOString(),
  outputs: [output(conversationId, id, extra)],
}));
const lines = (f, section) =>
  section === 'projects'
    ? projectList(f).children
    : f.$('library-sections').children.find(item => item.dataset.section === section).children[1].children;
const ticked = (f, section) =>
  lines(f, section)
    .filter(row => row.attributes['aria-checked'] === 'true')
    .map(row => row.dataset.value);

test('(0.6.625) the panel of filters: TYPE, (0.6.920) DISTRIBUTION, AVIS, FORMAT, « Tout » at the head of each; (0.6.894) the projects in the bar', async () => {
  const f = fixture({ runs: PANEL });
  await f.library.show();
  const sections = f.$('library-sections'),
    said = section =>
      lines(f, section).map(row => [
        row.dataset.value,
        row.attributes.role,
        row.attributes['aria-checked'],
        find(row, 'library-choice-name')?.textContent ?? row.textContent,
        find(row, 'library-choice-count')?.textContent ?? null,
      ]);
  // Four groups, each named by its title; the projects are chosen in the bar of the top.
  assert.deepEqual(
    sections.children.map(item => [
      item.dataset.section,
      item.attributes.role,
      item.children[0].textContent,
      item.attributes['aria-labelledby'] === item.children[0].id,
    ]),
    [
      ['kinds', 'group', 'Type', true],
      ['roles', 'group', 'Distribution', true],
      ['opinions', 'group', 'Avis', true],
      ['formats', 'group', 'Format', true],
    ],
  );
  // « Tout » chosen in each, without a number; every other line its number, with the other sections as they are
  // ((0.6.830) the clip « Je n'aime pas » is shown, and counted, with the others).
  assert.deepEqual(said('kinds'), [
    ['all', 'checkbox', 'true', 'Tout', ''],
    ['image', 'checkbox', 'false', 'Images', '2'],
    ['video', 'checkbox', 'false', 'Vidéos', '1'],
    ['audio', 'checkbox', 'false', 'Sons', '1'],
    ['object', 'checkbox', 'false', '3D', '0'],
    ['bobine', 'checkbox', 'false', 'Bobines', '0'],
  ]);
  // (0.6.920) DISTRIBUTION: its two lines, no « Tout », none chosen at first (no image of a character here).
  assert.deepEqual(said('roles'), [
    ['character', 'checkbox', 'false', 'Personnages', '0'],
    ['place', 'checkbox', 'false', 'Lieux', '0'],
  ]);
  // (0.6.830, « on retire Tout », « il y a favori, j'aime et je n'aime pas ») AVIS: its three lines, no « Tout »;
  // (0.6.896) none chosen at first.
  assert.deepEqual(said('opinions'), [
    ['favorite', 'checkbox', 'false', 'Favoris', '1'],
    ['like', 'checkbox', 'false', 'J’aime', '0'],
    ['dislike', 'checkbox', 'false', 'Je n’aime pas', '1'],
  ]);
  assert.deepEqual(
    lines(f, 'opinions').map(row => row.children[0].children[0].className),
    ['icon-star', 'icon-like', 'icon-dislike'],
  );
  // FORMAT in chips: « Tout », then the formats Moodix makes; one without a take paler ((0.6.830) the upright clip
  // « Je n'aime pas » counts: 9:16 has a take).
  assert.deepEqual(
    lines(f, 'formats').map(chip => [
      chip.className,
      chip.textContent,
      chip.attributes['aria-checked'],
      chip.marks.has('is-empty'),
    ]),
    [
      ['library-chip', 'Tout', 'true', false],
      ['library-chip', '16:9', 'false', false],
      ['library-chip', '9:16', 'false', false],
      ['library-chip', '1:1', 'false', true],
      ['library-chip', '4:3', 'false', true],
      ['library-chip', '3:4', 'false', true],
      ['library-chip', '3:2', 'false', true],
      ['library-chip', '2:3', 'false', true],
      ['library-chip', '21:9', 'false', true],
    ],
  );
  // PROJETS: « Sans projet » apart at the head (in italics, a hatched square for a picture), then the projects, the
  // newest take first, each with its newest picture.
  assert.deepEqual(said('projects'), [
    ['all', 'checkbox', 'true', 'Tout', ''],
    ['inbox', 'checkbox', 'false', 'Sans projet', '2'],
    ['p1', 'checkbox', 'false', 'Voyage', '2'],
  ]);
  const none = project(f, 'inbox');
  assert.deepEqual([none.className, none.children[0].className], ['library-choice is-none', 'library-cover is-none']);
  assert.equal(find(project(f, 'p1'), 'library-cover').style['--cover'], 'url("/media/thumbs/v1")');
  // Nothing on: no « Tout remettre »; (0.6.830) every take in the sheet and in its number, « Je n'aime pas » too
  // (paler among the others).
  assert.deepEqual([f.$('library-reset').hidden, f.$('library-total').textContent], [true, '4 prises']);
  assert.deepEqual(tiles(f.$('library-grid')), ['v1', 'v2', 'n1', 's1']);
  assert.equal(card(f, 'n1').marks.has('is-disliked'), true);
  assert.equal(walk(sections).some(item => /Écartées|Sans avis/.test(item.textContent ?? '')), false);
});

test('(0.6.920) DISTRIBUTION: the images of a character (its planche with it) or of a place, as their projects say', async () => {
  // What the Distribution of their projects says of them, read later for one (castChanged).
  const roles = { v1: 'character', v2: 'sheet' },
    f = fixture({ runs: PANEL, castOf: record => roles[record.id] ?? '' });
  await f.library.show();
  assert.deepEqual([number(f, 'roles', 'character'), number(f, 'roles', 'place')], ['2', '0']);
  choice(f, 'roles', 'character').onclick();
  assert.deepEqual([tiles(f.$('library-grid')), f.library.filter().roles], [['v1', 'v2'], ['character']]);
  roles.n1 = 'place';
  f.library.castChanged();
  assert.equal(number(f, 'roles', 'place'), '1');
  choice(f, 'roles', 'place').onclick();
  assert.deepEqual(tiles(f.$('library-grid')), ['v1', 'v2', 'n1']);
});

test('(0.6.625) a line alone, then others, « Tout » again; the number at the top; « Tout remettre »', async () => {
  const f = fixture({ runs: PANEL });
  await f.library.show();
  const grid = f.$('library-grid'),
    reset = f.$('library-reset'),
    total = () => f.$('library-total').textContent;
  // A line clicked: « Tout » left for it alone; the sheet, its number at the top and « Tout remettre » follow.
  choice(f, 'kinds', 'audio').onclick();
  assert.deepEqual([ticked(f, 'kinds'), tiles(grid), total(), reset.hidden], [['audio'], ['s1'], '1 prise', false]);
  // The other sections count with it: no favorite among the sounds, none in Voyage.
  assert.deepEqual(
    [number(f, 'opinions', 'favorite'), number(f, 'projects', 'p1'), number(f, 'projects', 'inbox')],
    ['0', '0', '1'],
  );
  // Another one added; both taken: « Tout » again.
  choice(f, 'kinds', 'image').onclick();
  assert.deepEqual([ticked(f, 'kinds'), tiles(grid), total()], [['image', 'audio'], ['v1', 'v2', 's1'], '3 prises']);
  choice(f, 'kinds', 'audio').onclick();
  choice(f, 'kinds', 'image').onclick();
  assert.deepEqual([ticked(f, 'kinds'), reset.hidden], [['all'], true]);
  // « Tout » puts its section back at once.
  choice(f, 'kinds', 'video').onclick();
  choice(f, 'kinds', 'all').onclick();
  assert.deepEqual(ticked(f, 'kinds'), ['all']);
  // (0.6.896) AVIS, a filter as the others, without « Tout »: nothing chosen at first, every take; a line chosen, its
  // takes alone, « Tout remettre » offered.
  assert.equal(choice(f, 'opinions', 'all'), undefined);
  assert.deepEqual(ticked(f, 'opinions'), []);
  choice(f, 'opinions', 'favorite').onclick();
  assert.deepEqual(
    [ticked(f, 'opinions'), tiles(grid), total(), reset.hidden, choice(f, 'opinions', 'favorite').dataset.tip],
    [['favorite'], ['v1'], '1 prise', false, 'Favoris'],
  );
  // « Je n'aime pas » beside it: its clip too, paler among others; alone, not paler.
  choice(f, 'opinions', 'dislike').onclick();
  const pale = () => card(f, 'n1').marks.has('is-disliked');
  assert.deepEqual([ticked(f, 'opinions'), tiles(grid), pale()], [['favorite', 'dislike'], ['v1', 'n1'], true]);
  choice(f, 'opinions', 'favorite').onclick();
  assert.deepEqual([ticked(f, 'opinions'), tiles(grid), pale()], [['dislike'], ['n1'], false]);
  // « J'aime » alone: none here.
  choice(f, 'opinions', 'dislike').onclick();
  choice(f, 'opinions', 'like').onclick();
  assert.deepEqual([ticked(f, 'opinions'), tiles(grid)], [['like'], []]);
  // Let go: every take again, no « Tout remettre ».
  choice(f, 'opinions', 'like').onclick();
  assert.deepEqual(
    [ticked(f, 'opinions'), tiles(grid), reset.hidden, f.library.filter().opinions],
    [[], ['v1', 'v2', 'n1', 's1'], true, null],
  );
  // FORMAT: its takes, never a sound.
  choice(f, 'formats', '16:9').onclick();
  assert.deepEqual(tiles(grid), ['v1', 'v2']);
  choice(f, 'formats', 'all').onclick();
  // PROJETS: the line above the sheet names them as they were typed, in the order of the panel; one alone is told to
  // the page (the logo opens a chat there).
  project(f, 'p1').onclick();
  assert.deepEqual(
    [tiles(grid), f.$('library-shown').textContent, f.$('library-shown').hidden, f.filters.at(-1)],
    [['v1', 'v2'], 'Voyage', false, { project: 'p1' }],
  );
  project(f, 'inbox').onclick();
  assert.deepEqual(
    [tiles(grid), f.$('library-shown').textContent, f.filters.at(-1)],
    [['v1', 'v2', 'n1', 's1'], 'Sans projet, Voyage', { project: 'all' }],
  );
  // Several sections and words searched: « Tout remettre » puts back every section and the search, (0.6.896) lets
  // the lines of AVIS go, then the focus goes to the search.
  choice(f, 'kinds', 'image').onclick();
  choice(f, 'opinions', 'favorite').onclick();
  f.$('library-search').value = 'plage';
  f.$('library-search').oninput();
  assert.deepEqual([tiles(grid), total(), reset.hidden], [['v1'], '1 prise', false]);
  reset.onclick();
  assert.deepEqual(
    ['kinds', 'opinions', 'formats', 'projects'].map(section => ticked(f, section)),
    [['all'], [], ['all'], ['all']],
  );
  assert.deepEqual(
    [f.$('library-search').value, reset.hidden, tiles(grid), total(), f.$('library-shown').hidden],
    ['', true, ['v1', 'v2', 'n1', 's1'], '4 prises', true],
  );
  assert.equal(Element.focused, f.$('library-search'));
});

test('(0.6.870) the conversations of a project chosen, (0.6.894) in their window under « Toutes les conversations » in the bar', async () => {
  // Voyage with eleven conversations, the newest first, the second with two takes; « Sans projet » with one.
  const titles = ['Plage', 'Forêt brumeuse', ...Array.from({ length: 9 }, (_, n) => 'Essai ' + (n + 3))],
    talks = titles.map((title, n) => ({ id: 't' + (n + 1), title, projectId: 'p1' })),
    take = (id, conversationId, at, extra = {}) => ({
      id,
      conversationId,
      projectId: 'p1',
      prompt: id,
      createdAt: new Date(Date.parse('2026-11-14T10:00:00.000Z') - at * 3600000).toISOString(),
      outputs: [output(conversationId, id)],
      ...extra,
    }),
    runs = [
      take('a1', 't1', 0),
      take('a2', 't2', 1),
      take('b2', 't2', 2, { mediaType: 'video' }),
      ...talks.slice(2).map((talk, n) => take('a' + (n + 3), talk.id, n + 3)),
      take('z1', 'c2', 20, { projectId: 'inbox' }),
    ],
    f = fixture({ runs, historyItems: [...talks, ...HISTORY] });
  await f.library.show();
  const bar = () => [f.$('library-project-name').textContent, f.$('library-talk-name').textContent],
    box = () => walk(f.$('library-view')).find(item => item.className === 'library-talks-window'),
    said = () =>
      walk(box())
        .filter(item => item.className === 'library-choice is-talk')
        .map(row => [
          find(row, 'library-choice-name').textContent,
          find(row, 'library-choice-count').textContent,
          row.attributes['aria-checked'],
        ]),
    names = () => said().map(([name]) => name),
    talk = id => walk(box()).find(item => item.dataset.value === id),
    // (The window of the projects, opened to read or to click one, closes theirs.)
    open = () => void (box() || f.$('library-talk').onclick()),
    above = () => [f.$('library-shown').textContent, f.$('library-total').textContent];
  // (0.6.920, son retour du 14/12) No project chosen: « Toutes les conversations » gives the five newest of every project,
  // each with its project and its date (« Choisissez un seul projet » before); one pressed is shown alone, its project
  // chosen in the bar, the window closed.
  assert.deepEqual(bar(), ['Tous les projets', 'Toutes les conversations']);
  f.$('library-talk').onclick();
  const recent = () => walk(f.$('library-view')).find(item => item.className === 'library-talks-window is-recent'),
    lineOf = row => [find(row, 'library-choice-name').textContent, find(row, 'library-choice-place').textContent];
  assert.deepEqual(
    [recent().attributes['aria-label'], walk(recent()).filter(item => item.className === 'library-choice is-talk is-recent').map(lineOf)],
    ['Dernières conversations', [['Plage', 'Voyage'], ['Forêt brumeuse', 'Voyage'], ['Essai 3', 'Voyage'], ['Essai 4', 'Voyage'], ['Essai 5', 'Voyage']]],
  );
  walk(recent()).find(item => item.dataset.value === 't2').onclick();
  assert.deepEqual([recent(), bar(), f.library.filter().projects, f.library.filter().conversations], [undefined, ['Voyage', 'Forêt brumeuse'], ['p1'], ['t2']]);
  // « Tout » of the projects: everything again.
  f.$('library-reset').onclick();
  assert.deepEqual(bar(), ['Tous les projets', 'Toutes les conversations']);
  // One project chosen: its conversations can be. All of them in their window, the newest first, each its number.
  project(f, 'p1').onclick();
  assert.deepEqual(bar(), ['Voyage', 'Toutes les conversations']);
  open();
  assert.deepEqual(
    [names(), said()[1], box().attributes['aria-label'], f.$('library-talk').attributes['aria-expanded']],
    [titles, ['Forêt brumeuse', '2', 'false'], 'Conversations de Voyage', 'true'],
  );
  // Its search, without accents nor capitals.
  const words = find(box(), 'library-find-words');
  words.value = 'foret';
  words.oninput();
  assert.deepEqual([names(), find(box(), 'library-talks-none').hidden], [['Forêt brumeuse'], true]);
  words.value = 'rien';
  words.oninput();
  assert.deepEqual([names(), find(box(), 'library-talks-none').hidden], [[], false]);
  words.value = '';
  words.oninput();
  // One chosen, the window stays: its takes alone, the bar and the line above say it; its project chosen in part.
  talk('t2').onclick();
  assert.deepEqual([tiles(f.$('library-grid')), above(), bar()[1], Boolean(box())], [['a2', 'b2'], ['Voyage › Forêt brumeuse', '2 prises'], 'Forêt brumeuse', true]);
  assert.deepEqual(f.library.filter().conversations, ['t2']);
  assert.deepEqual([project(f, 'p1').attributes['aria-checked'], number(f, 'projects', 'p1')], ['mixed', '12']);
  // The other sections count with it, and it with them: « Vidéos » leaves the only conversation that has one.
  assert.equal(number(f, 'kinds', 'video'), '1');
  choice(f, 'kinds', 'video').onclick();
  open();
  assert.deepEqual(said(), [['Forêt brumeuse', '1', 'true']]);
  choice(f, 'kinds', 'all').onclick();
  // Another whole project beside it: all its takes; with two projects, no conversation is chosen from the bar.
  project(f, 'inbox').onclick();
  assert.deepEqual([tiles(f.$('library-grid')), above()[0], bar()], [['a2', 'b2', 'z1'], 'Sans projet, Voyage › Forêt brumeuse', ['2 projets', 'Forêt brumeuse']]);
  project(f, 'inbox').onclick();
  // A second one, a third: the bar says how many.
  open();
  talk('t11').onclick();
  assert.deepEqual([tiles(f.$('library-grid')), above()[0], bar()[1]], [['a2', 'b2', 'a11'], 'Voyage › Forêt brumeuse, Essai 11', '2 conversations']);
  talk('t1').onclick();
  assert.equal(above()[0], 'Voyage › 3 conversations');
  // The Archives left: it closes.
  f.library.hush();
  assert.deepEqual([box(), f.$('library-talk').attributes['aria-expanded']], [undefined, 'false']);
  // None left: the whole project again. A project let go takes its conversations with it.
  open();
  for (const id of ['t1', 't2', 't11']) talk(id).onclick();
  assert.deepEqual([above(), bar()[1]], [['Voyage', '12 prises'], 'Toutes les conversations']);
  assert.equal('conversations' in f.library.filter(), false);
  talk('t2').onclick();
  project(f, 'p1').onclick();
  assert.deepEqual([above()[1], 'conversations' in f.library.filter(), bar()], ['13 prises', false, ['Tous les projets', 'Toutes les conversations']]);
  // « Tout remettre » too; and a conversation whose takes are gone leaves the filter.
  project(f, 'p1').onclick();
  open();
  talk('t2').onclick();
  f.$('library-reset').onclick();
  assert.deepEqual([above()[1], 'conversations' in f.library.filter()], ['13 prises', false]);
  project(f, 'p1').onclick();
  open();
  talk('t2').onclick();
  runs.splice(1, 2);
  await f.library.refresh();
  assert.deepEqual([above(), 'conversations' in f.library.filter()], [['Voyage', '10 prises'], false]);
});

test('(0.6.896) AVIS is a filter as the others: nothing chosen at an opening, nothing kept for the next', async () => {
  const kept = new Map(),
    storage = {
      getItem: key => kept.get(key) ?? null,
      setItem: (key, value) => kept.set(key, String(value)),
      removeItem: key => kept.delete(key),
    };
  // (What a version before 0.6.896 kept there is no longer read.)
  kept.set('moodix.archives.avis', '["favorite","like"]');
  const first = fixture({ runs: PANEL, storage });
  await first.library.show();
  assert.deepEqual([ticked(first, 'opinions'), tiles(first.$('library-grid')).length], [[], 4]);
  choice(first, 'opinions', 'dislike').onclick();
  assert.deepEqual([ticked(first, 'opinions'), kept.get('moodix.archives.avis')], [['dislike'], '["favorite","like"]']);
  const again = fixture({ runs: PANEL, storage });
  await again.library.show();
  assert.deepEqual(ticked(again, 'opinions'), []);
});

test('(0.6.625) a star or an opinion on a tile: the numbers of AVIS at once; (0.6.896) the take stays while its mark is chosen', async () => {
  const runs = structuredClone(PANEL),
    f = fixture({ runs });
  await f.library.show();
  // (The pointer on the tile: « J'aime » and « Je n'aime pas » are made then.)
  card(f, 'v2').listeners.pointerenter();
  card(f, 'v2').listeners.pointerleave();
  find(card(f, 'v2'), 'library-star').onclick();
  assert.equal(number(f, 'opinions', 'favorite'), '2');
  find(card(f, 'v2'), 'library-dislike').onclick();
  assert.deepEqual(
    [tiles(f.$('library-grid')), number(f, 'opinions', 'dislike'), number(f, 'opinions', 'favorite')],
    [['v1', 'v2', 'n1', 's1'], '2', '2'],
  );
  // « J'aime » takes the place of « Je n'aime pas » (one opinion at most), as in the window of a take.
  find(card(f, 'v2'), 'library-like').onclick();
  assert.deepEqual(
    [
      number(f, 'opinions', 'like'),
      number(f, 'opinions', 'dislike'),
      find(card(f, 'v2'), 'library-like').attributes['aria-pressed'],
      find(card(f, 'v2'), 'library-dislike').attributes['aria-pressed'],
    ],
    ['1', '1', 'true', 'false'],
  );
  // « Favoris » chosen: the take just starred is among them; its star taken away, it goes.
  choice(f, 'opinions', 'favorite').onclick();
  assert.deepEqual(tiles(f.$('library-grid')), ['v1', 'v2']);
  find(card(f, 'v2'), 'library-star').onclick();
  assert.deepEqual(tiles(f.$('library-grid')), ['v1']);
});

test('(0.6.622) a sound: its wave read by the server once its tile is on screen, never its file; a click opens it', async t => {
  const watched = new Set(),
    previous = [globalThis.IntersectionObserver, globalThis.fetch],
    asked = [];
  let tell;
  globalThis.IntersectionObserver = class {
    constructor(callback) {
      tell = callback;
    }
    observe(target) {
      watched.add(target);
    }
    unobserve(target) {
      watched.delete(target);
    }
  };
  globalThis.fetch = async url => {
    asked.push(url);
    return Response.json({ levels: [0, 0.5, 1, 0.25] });
  };
  t.after(() => ([globalThis.IntersectionObserver, globalThis.fetch] = previous));
  const sound = { ...RUNS[2], provider: 'native', outputs: [output('open', 'r3', { waveUrl: '/media/waves/r3?key=k', take: 4 })] },
    f = fixture({ runs: [sound] });
  await f.library.show();
  const tile = card(f, 'r3'),
    levels = () => find(tile, 'library-wave').children.map(bar => bar.style['--level'] ?? null);
  assert.ok(watched.has(tile));
  assert.ok(levels().every(level => level === null), 'flat until it is read');
  tell([{ target: tile, isIntersecting: true }]);
  for (let n = 0; n < 40 && levels()[0] === null; n++) await new Promise(resolve => setTimeout(resolve, 5));
  // Its 40 bars: the four levels, each as wide as it is in the sound.
  assert.deepEqual(asked, ['/media/waves/r3?key=k']);
  assert.deepEqual(levels(), [...Array(10).fill('0'), ...Array(10).fill('0.5'), ...Array(10).fill('1'), ...Array(10).fill('0.25')]);
  assert.equal(watched.has(tile), false);
  // Never its file in the page, nothing that plays: a click opens it in its window.
  assert.equal(walk(f.$('library-grid')).some(item => ['audio', 'video'].includes(item.tag)), false);
  find(tile, 'library-pick').onclick();
  assert.deepEqual(f.viewed, [['r3', 0]]);
  f.library.hush();
});

test('(0.6.622) the star and « Je n’aime pas » of a tile: kept with the take, said at once, put back when refused', async () => {
  const marks = [];
  let refuse = false;
  const runs = [{ ...RUNS[0], outputs: [output('c1', 'r1', { thumbUrl: '/media/thumbnail/r1', take: 7, opinion: 'like' })] }],
    f = fixture({
      runs,
      api: async (route, body) => {
        if (route === 'gallery/mark') {
          marks.push(body);
          if (refuse) throw new Error('Sortie introuvable.');
          return Response.json({});
        }
        return Response.json({ runs });
      },
      notice: text => marks.push(text),
    });
  await f.library.show();
  const tile = card(f, 'r1'),
    star = find(tile, 'library-star'),
    dislike = find(tile, 'library-dislike'),
    like = find(tile, 'library-like'),
    state = () => [star.attributes['aria-pressed'], star.attributes['aria-label'], dislike.attributes['aria-pressed'], tile.marks.has('is-marked')];
  // (0.6.830) Its J'aime, given in the window of a take, is said on its tile too; (0.6.924) a mark given, the tile is
  // marked (the shadow of its foot stays at rest).
  assert.deepEqual(state(), ['false', 'Mettre en favori', 'false', true]);
  assert.equal(like.attributes['aria-pressed'], 'true');
  assert.deepEqual([dislike.attributes['aria-label'], dislike.dataset.tip, star.dataset.tip], ['Je n’aime pas', 'Je n’aime pas', 'Mettre en favori']);
  star.onclick();
  assert.deepEqual(state(), ['true', 'Retirer des favoris', 'false', true]);
  await new Promise(resolve => setTimeout(resolve, 0));
  dislike.onclick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(marks, [
    { conversationId: 'c1', id: 'r1', index: 0, favorite: true },
    { conversationId: 'c1', id: 'r1', index: 0, opinion: 'dislike' },
  ]);
  assert.deepEqual(state(), ['true', 'Retirer des favoris', 'true', true]);
  // (0.6.830) One opinion at most: « Je n'aime pas » took the place of its « J'aime ».
  assert.equal(like.attributes['aria-pressed'], 'false');
  // Pressed again, it goes; refused by the server, it comes back as it was, and why is said.
  refuse = true;
  dislike.onclick();
  assert.equal(dislike.attributes['aria-pressed'], 'false');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(marks.slice(2), [{ conversationId: 'c1', id: 'r1', index: 0, opinion: null }, 'Sortie introuvable.']);
  assert.deepEqual(state(), ['true', 'Retirer des favoris', 'true', true]);
  // (0.6.830) « J'aime » on a tile: kept as the window of a take keeps it, and taken back the same way.
  refuse = false;
  like.onclick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(marks.at(-1), { conversationId: 'c1', id: 'r1', index: 0, opinion: 'like' });
  assert.deepEqual([like.attributes['aria-pressed'], dislike.attributes['aria-pressed']], ['true', 'false']);
  like.onclick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(marks.at(-1), { conversationId: 'c1', id: 'r1', index: 0, opinion: null });
  assert.equal(like.attributes['aria-pressed'], 'false');
});

test('(0.6.841) a mark given elsewhere (the Studio, the window of a take) is on the tile of the Archives at once', async () => {
  // (His words of 05/12: « il faut vraiment qu'on garde le même format partout ».) The Studio holds its own copy of the
  // take: its star pressed there (take-tile.mjs, keepMark) is said to the Archives, which read nothing again.
  const { keepMark } = await import('../public/take-tile.mjs');
  const runs = [{ ...RUNS[0], outputs: [output('c1', 'r1', { thumbUrl: '/media/thumbnail/r1', take: 7 })] }],
    asked = [],
    f = fixture({
      runs,
      api: async route => {
        asked.push(route);
        return Response.json({ runs });
      },
    });
  await f.library.show();
  const tile = card(f, 'r1'),
    read = asked.length,
    state = () => [
      find(tile, 'library-star').attributes['aria-pressed'],
      find(tile, 'library-like')?.attributes['aria-pressed'] ?? null,
      tile.marks.has('is-marked'),
      number(f, 'opinions', 'favorite'),
    ];
  assert.deepEqual(state(), ['false', null, false, '0']);
  // The copy the Studio holds: another object, the same take.
  const copy = { id: 'r1', conversationId: 'c1', outputs: [{ take: 7 }] },
    sent = [];
  await keepMark(async (route, body) => void sent.push([route, body]), copy, 0, { favorite: true });
  assert.deepEqual(sent, [['gallery/mark', { conversationId: 'c1', id: 'r1', index: 0, favorite: true }]]);
  assert.deepEqual(state(), ['true', null, true, '1']);
  // An opinion: its buttons are made for it (they come with the pointer otherwise), « J'aime » lit.
  await keepMark(async () => {}, copy, 0, { opinion: 'like' });
  assert.deepEqual(state(), ['true', 'true', true, '1']);
  // Refused by the server over there: put back here too.
  await keepMark(async () => Promise.reject(new Error('Refusé.')), copy, 0, { favorite: false });
  assert.deepEqual(state(), ['true', 'true', true, '1']);
  // Another take, or the same number in another conversation: nothing changes.
  await keepMark(async () => {}, { id: 'r1', conversationId: 'c9', outputs: [{}] }, 0, { opinion: 'dislike' });
  assert.deepEqual(state(), ['true', 'true', true, '1']);
  // Nothing was read again for any of it.
  assert.equal(asked.length, read);
});

test('(0.6.622) the fiche of a take: half a second under the pointer, under its tile, where and when it was made', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const runs = [
      {
        ...RUNS[0],
        workflowName: 'Krea 2 (dev)',
        parameters: { width: 768, height: 1344 },
        outputs: [output('c1', 'r1', { thumbUrl: '/media/thumbnail/r1', take: 147 })],
      },
      { ...RUNS[2], workflowName: 'Bruitages (MOSS-SoundEffect v2)' },
      { ...RUNS[3], mediaType: 'object', workflowName: 'TRELLIS.2', prompt: '', createdAt: '2026-11-30T21:41:00.000Z' },
      {
        ...RUNS[1],
        workflowName: 'LTX 2.5',
        parameters: { width: 768, height: 1344, frames: 121, fps: 24 },
        outputs: [output('c2', 'r2', { take: 148 })],
      },
      { ...RUNS[2], id: 'r5', workflowName: 'Bruitages (MOSS-SoundEffect v2)', parameters: { seconds: 6.04 } },
    ],
    f = fixture({ runs, sheet: { width: 1180, height: 700 } });
  await f.library.show();
  const grid = f.$('library-grid'),
    over = id => card(f, id).listeners?.pointerenter,
    fiche = () => grid.children.find(item => item.className === 'library-fiche'),
    said = () => walk(fiche()).filter(item => item.tag !== 'svg' && !item.children.length && item.textContent).map(item => item.textContent);
  // The cards of this fixture hear nothing: their listeners are read from what the module added.
  for (const id of ['r1', 'r3', 'r4']) assert.equal(typeof over(id), 'function', id);
  over('r1')();
  t.mock.timers.tick(499);
  assert.equal(fiche(), undefined, 'not before half a second');
  t.mock.timers.tick(1);
  assert.deepEqual(said(), ['PRISE 147', 'IMAGE · Krea 2 · 9:16', 'Une plage', 'Voyage / Plage', '· ' + dateWord(runs[0].createdAt)]);
  assert.equal(fiche().attributes['aria-hidden'], 'true');
  // Under its tile, inside the sheet.
  const box = card(f, 'r1');
  assert.equal(fiche().style['--fiche-y'], parseFloat(box.style['--tile-y']) + parseFloat(box.style['--tile-h']) + 10 + 'px');
  // The pointer leaves: gone; a sound, an object (no prompt, a take of the Studio of before).
  card(f, 'r1').listeners.pointerleave();
  assert.equal(fiche(), undefined);
  over('r3')();
  t.mock.timers.tick(500);
  assert.deepEqual(said(), ['SON', 'BRUITAGE · Bruitages', 'Des vagues', 'Voyage / Nouvelle conversation']);
  card(f, 'r3').listeners.pointerleave();
  over('r4')();
  t.mock.timers.tick(500);
  assert.deepEqual(said(), ['OBJET 3D', 'OBJET 3D · TRELLIS.2', 'Sans conversation', '· ' + dateWord(runs[2].createdAt)]);
  // (0.6.830) The length of a clip, no longer written on its tile, and of a sound: after its kind (the end of the
  // line is what a narrow fiche cuts).
  card(f, 'r4').listeners.pointerleave();
  over('r2')();
  t.mock.timers.tick(500);
  assert.deepEqual(said().slice(0, 2), ['PRISE 148', 'VIDÉO · 05.04 S · LTX 2.5 · 9:16']);
  assert.equal(find(card(f, 'r2'), 'library-foot').textContent, '');
  card(f, 'r2').listeners.pointerleave();
  over('r5')();
  t.mock.timers.tick(500);
  assert.deepEqual(said().slice(0, 2), ['SON', 'BRUITAGE · 06.04 S · Bruitages']);
  card(f, 'r5').listeners.pointerleave();
  // The sheet scrolls under the pointer: gone. A take opened: gone, and none comes.
  f.scroller.listeners.scroll();
  assert.equal(fiche(), undefined);
  over('r1')();
  find(card(f, 'r1'), 'library-pick').onclick();
  t.mock.timers.tick(500);
  assert.equal(fiche(), undefined);
});

test('a creation of a conversation never saved says so', async () => {
  const f = fixture({
    runs: [{ id: 'u1', conversationId: 'gone', projectId: 'inbox', unsaved: true, prompt: 'Un renard', outputs: [output('gone', 'u1')] }],
  });
  await f.library.show();
  assert.equal(find(f.$('library-grid'), 'library-pick').attributes['aria-label'], 'Image · Un renard · Conversation non enregistrée');
});

test('the tiles are kept from one drawing to the next: their pictures are not loaded again', async () => {
  const f = fixture();
  await f.library.show();
  const first = card(f, 'r1');
  project(f, 'p1').onclick();
  assert.equal(card(f, 'r1'), first);
  assert.equal(find(first, 'library-pick').attributes['aria-label'], 'Image · Une plage · Plage · ' + november14, 'its words follow the filter');
  await f.library.refresh();
  assert.equal(card(f, 'r1'), first, 'the same creation read again');
  find(first, 'library-pick').onclick();
  assert.deepEqual(f.viewed, [['r1', 0]]);
});

test('a project gone shows every project again; an empty project offers one way to begin; an error is said', async () => {
  const f = fixture({ runs: [], conversationId: null });
  await f.library.show({ project: 'p1' });
  // No conversation open: only the saved ones.
  assert.deepEqual(f.asked, ['library?images=0']);
  // A project with nothing in it (capture 39): its sentence, a line, « + Nouvelle conversation » alone.
  const empty = f.$('library-empty');
  assert.equal(empty.hidden, false);
  assert.equal(f.$('library-total').textContent, '0 prise');
  assert.deepEqual(
    empty.children.map(item => item.className),
    ['library-empty-title', 'library-empty-text', 'library-door'],
  );
  assert.equal(empty.children[0].textContent, 'Rien dans ce projet pour l’instant.');
  const begin = empty.children[2];
  assert.deepEqual(begin.children.map(item => item.className || item.textContent), ['icon-plus', 'Nouvelle conversation']);
  assert.equal(begin.attributes['aria-label'], 'Nouvelle conversation dans Voyage');
  begin.onclick();
  assert.deepEqual(f.created, ['p1']);
  f.state.projects = f.state.projects.filter(item => item.id !== 'p1');
  f.library.render();
  assert.equal(f.library.filter().projects, null);
  assert.deepEqual(f.filters.at(-1), { project: 'all' });
  assert.match(f.$('library-empty').children[0].textContent, /^Aucune création pour l’instant\. Les images, vidéos et sons/);
  const broken = fixture({ fail: 'Disque illisible.' });
  await broken.library.show();
  assert.equal(broken.$('library-empty').hidden, false);
  assert.equal(broken.$('library-empty').children[0].textContent, 'Archives illisibles : Disque illisible.');
});

test('GET /api/library: the creations of every project, each with its own, the open one, those never saved and those of before', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'atelier-library-')),
    historyDir = join(folder, 'history');
  let app;
  try {
    app = await createApplication({ port: 0, dataDir: folder, historyDir });
    const token = (await (await fetch(`${app.url}/api/bootstrap`)).json()).token;
    const call = (route, body) =>
      fetch(`${app.url}/api/${route}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    assert.equal((await call('preferences', { saveHistory: true })).status, 200);
    const project = (await (await call('projects/save', { name: 'Voyage' })).json()).project;
    // `orphan`: a conversation never saved (a creation of the Studio before any message).
    const [trip, idea, open, orphan] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const said = content => [{ role: 'user', content }];
    assert.equal((await call('history/save', { id: trip, projectId: project.id, messages: said('Une plage') })).status, 200);
    assert.equal((await call('history/save', { id: idea, messages: said('Une idée') })).status, 200);
    const gallery = new Gallery({ historyDir }),
      made = {};
    for (const [name, conversationId, createdAt, mediaType] of [
      ['orphan', orphan, '2026-11-09T10:00:00.000Z', 'image'],
      ['before', STUDIO_ID, '2026-11-10T10:00:00.000Z', 'image'],
      ['trip', trip, '2026-11-11T10:00:00.000Z', 'image'],
      ['idea', idea, '2026-11-12T10:00:00.000Z', 'video'],
      ['open', open, '2026-11-13T10:00:00.000Z', 'audio'],
    ]) {
      made[name] = randomUUID();
      await gallery.put(
        {
          id: made[name],
          conversationId,
          provider: 'native',
          mediaType,
          workflowId: 'basic',
          workflowName: 'Basic',
          prompt: 'Prompt ' + name,
          parameters: {},
          createdAt,
          outputs: [{ source: { filename: name + '.png', subfolder: '', type: 'output' } }],
        },
        { persist: true },
      );
    }
    const library = async query => (await (await call('library' + query)).json()).runs;
    const listed = await library(`?images=0&conversation=${open}&project=${project.id}`);
    assert.deepEqual(
      listed.map(run => [run.id, run.projectId, run.legacy === true, run.unsaved === true]),
      [
        [made.open, project.id, false, false],
        [made.idea, 'inbox', false, false],
        [made.trip, project.id, false, false],
        [made.before, 'inbox', true, false],
        [made.orphan, 'inbox', false, true],
      ],
      'the newest first, each with its project',
    );
    assert.match(listed[0].outputs[0].originalUrl, new RegExp(`^/media/generated/${open}/${made.open}/0\\?key=`));
    assert.equal(listed[0].mediaType, 'audio');
    // Not said open: the conversation of the open one, never saved, is one of those never saved.
    assert.deepEqual(
      (await library('?images=0')).map(run => [run.id, run.unsaved === true]),
      [
        [made.open, true],
        [made.idea, false],
        [made.trip, false],
        [made.before, false],
        [made.orphan, true],
      ],
    );
    assert.equal((await call('library?conversation=' + open + '&project=..')).status, 400, 'an invalid project');
    // Without the history: the open one and those of before.
    assert.equal((await call('preferences', { saveHistory: false })).status, 200);
    assert.deepEqual(
      (await library(`?images=0&conversation=${open}&project=inbox`)).map(run => [run.id, run.projectId]),
      [
        [made.open, 'inbox'],
        [made.before, 'inbox'],
      ],
    );
    assert.equal((await fetch(`${app.url}/api/library`)).status, 401, 'not without the key of the page');
  } finally {
    await app?.close();
    await rm(folder, { recursive: true, force: true });
  }
});

test('(0.6.147) the question of a take: its number, else what it is; the montages that use it', () => {
  // (0.6.198) « la prise 12 », as its badge says it (« #12 » before).
  assert.equal(deleteWords({ outputs: [{ take: 12 }] }, 'image'), 'Supprimer la prise 12\u00a0?');
  // Without a number of take: what it is (« cette vidéo », as the filters say « Vidéos »; « ce clip » before 0.6.198).
  assert.deepEqual(
    ['image', 'video', 'audio', undefined].map(media => deleteWords({ outputs: [{}] }, media)),
    ['Supprimer cette image\u00a0?', 'Supprimer cette vidéo\u00a0?', 'Supprimer ce son\u00a0?', 'Supprimer cette création\u00a0?'],
  );
  assert.equal(montageWords(undefined), '');
  assert.equal(montageWords([]), '');
  assert.equal(montageWords(['Le pêcheur']), 'Elle sert dans la bobine « Le pêcheur »');
  assert.equal(montageWords(['Bis', 'Le pêcheur']), 'Elle sert dans 2 bobines : « Bis », « Le pêcheur »');
  // (0.6.623) Several takes asked at once (the choice of the Archives): where they serve, without « Elle sert ».
  assert.equal(montageWords(['Le pêcheur'], true), 'Dans la bobine « Le pêcheur »');
});


test('(0.6.147) GET /api/library and the Sortie: each take with the montages of its project that use it; deleted, it leaves them, its file stays', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'atelier-library-montages-')),
    historyDir = join(folder, 'history');
  let app;
  try {
    app = await createApplication({ port: 0, dataDir: folder, historyDir });
    const token = (await (await fetch(`${app.url}/api/bootstrap`)).json()).token;
    const call = (route, body) =>
      fetch(`${app.url}/api/${route}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    assert.equal((await call('preferences', { saveHistory: true })).status, 200);
    const talk = randomUUID();
    assert.equal((await call('history/save', { id: talk, messages: [{ role: 'user', content: 'Le pêcheur' }] })).status, 200);
    const gallery = new Gallery({ historyDir }),
      made = {};
    await mkdir(join(folder, 'output'), { recursive: true });
    let minute = 10;
    for (const [name, mediaType] of [
      ['plan', 'image'],
      ['photo', 'image'],
      ['sound', 'audio'],
      ['free', 'image'],
    ]) {
      made[name] = randomUUID();
      await writeFile(join(folder, 'output', name + '.png'), 'fichier');
      await gallery.put(
        {
          id: made[name],
          conversationId: talk,
          provider: 'native',
          mediaType,
          workflowId: 'basic',
          workflowName: 'Basic',
          prompt: 'Prompt ' + name,
          parameters: {},
          createdAt: `2026-11-20T10:${minute++}:00.000Z`,
          outputs: [{ source: { filename: name + '.png', subfolder: '', type: 'output' } }],
        },
        { persist: true },
      );
    }
    const take = name => ({ conversationId: talk, runId: made[name], output: 0 });
    // A plan, a take to create and the photo it starts on (0.6.159: only a take to create has photos), a
    // sound under them; another montage of the plan twice (said once), changed last.
    const first = {
      ...newMontage({ name: 'Le pêcheur' }),
      plans: [
        { id: randomUUID(), kind: 'image', source: take('plan'), from: 0, to: 2, frame: 'fit' },
        { id: randomUUID(), kind: 'video', todo: { prompt: '' }, from: 0, to: 2, photos: { start: take('photo') } },
      ],
      sounds: [{ id: randomUUID(), source: take('sound'), track: 'music', at: 0, from: 0, to: 2, volume: 1 }],
    };
    assert.equal((await call('montages/save', { project: 'inbox', montage: first })).status, 200);
    await new Promise(resolve => setTimeout(resolve, 15));
    const second = {
      ...newMontage({ name: 'Bis' }),
      plans: [
        { id: randomUUID(), kind: 'image', source: take('plan'), from: 0, to: 2, frame: 'fit' },
        { id: randomUUID(), kind: 'image', source: take('plan'), from: 0, to: 2, frame: 'fit' },
      ],
      sounds: [],
    };
    assert.equal((await call('montages/save', { project: 'inbox', montage: second })).status, 200);
    const uses = runs => Object.fromEntries(runs.map(run => [Object.keys(made).find(name => made[name] === run.id), run.montages ?? null]));
    const expected = { free: null, sound: ['Le pêcheur'], photo: ['Le pêcheur'], plan: ['Bis', 'Le pêcheur'] };
    assert.deepEqual(uses((await (await call('library?images=0')).json()).runs), expected);
    assert.deepEqual(uses((await (await call('project-gallery/inbox?images=0')).json()).runs), expected);
    // (0.6.154) « Enregistrer »: the bobine in the Archives, with what its card shows; the other is not there.
    assert.deepEqual((await (await call('library?images=0')).json()).bobines, []);
    assert.equal((await call('montages/save', { project: 'inbox', montage: first, archive: true })).status, 200);
    const [shelved, ...others] = (await (await call('library?images=0')).json()).bobines;
    assert.deepEqual(
      [others, shelved.id, shelved.name, shelved.project, shelved.archived.seconds, shelved.archived.plans, shelved.archived.pictures],
      [[], first.id, 'Le pêcheur', 'inbox', 4, 2, [take('plan')]],
    );
    // « Un fichier par prise » of a bobine with nothing made: refused in the user's words, nothing asked of the engine.
    const waiting = { ...newMontage({ name: 'À faire' }), plans: [{ id: randomUUID(), kind: 'video', todo: { prompt: '' }, from: 0, to: 2 }], sounds: [] };
    assert.equal((await call('montages/save', { project: 'inbox', montage: waiting })).status, 200);
    const refused = await call('montages/export-takes', { project: 'inbox', id: waiting.id });
    assert.deepEqual([refused.status, (await refused.json()).error], [400, 'Aucune prise de cette bobine n’est encore créée.']);
    // The take goes (the route of the Studio, that of the Pellicule): listed nowhere, its file still there.
    assert.equal((await call('studio/delete', { id: made.plan, conversationId: talk })).status, 200);
    assert.equal((await (await call('library?images=0')).json()).runs.some(run => run.id === made.plan), false);
    assert.equal((await (await call('project-gallery/inbox?images=0')).json()).runs.some(run => run.id === made.plan), false);
    await access(join(folder, 'output', 'plan.png'));
    // The montages are untouched: their plan says « Prise introuvable » (public/montage.mjs).
    assert.equal((await (await call(`montages/inbox/${first.id}`)).json()).plans[0].source.runId, made.plan);
  } finally {
    await app?.close();
    await rm(folder, { recursive: true, force: true });
  }
});

test('(0.6.154) the bobines put in the Archives: among the takes at their date, a card of their own; « Bobines » shows them alone; a click opens one', async () => {
  // (Capture 92.)
  const bobines = [
      {
        id: 'b1',
        name: 'Le renard en hiver',
        format: '16:9',
        project: 'p1',
        archived: { at: '2026-11-14T12:00:00.000Z', seconds: 22.04, plans: 7, pictures: [{ conversationId: 'c1', runId: 'r1', output: 0 }, { conversationId: 'c9', runId: 'gone', output: 0 }] },
      },
      { id: 'b2', name: 'Le phare', format: '9:16', project: 'inbox', archived: { at: '2026-11-15T09:00:00.000Z', seconds: 4, plans: 1, pictures: [] } },
    ],
    wanted = [];
  const f = fixture({ api: async () => Response.json({ runs: RUNS, bobines }), openBobine: asked => wanted.push(asked) });
  await f.library.show();
  const grid = f.$('library-grid');
  // At the date they were put there, the newest first; not counted as takes (0.6.621: the takes alone are counted).
  assert.deepEqual([tiles(grid), f.$('library-total').textContent], [['b2', 'b1', 'r1', 'r2', 'r3', 'r4'], '4 prises']);
  // (0.6.625) Counted in TYPE › Bobines; the number of a project is that of its takes.
  assert.deepEqual([number(f, 'kinds', 'bobine'), number(f, 'projects', 'p1')], ['2', '2']);
  const reel = card(f, 'b1');
  assert.deepEqual([reel.className, reel.dataset.media], ['library-tile is-bobine', 'bobine']);
  // (0.6.622) A strip of film with three of its pictures (a take gone, or fewer takes: an empty frame), and at its
  // foot « ▤ its name · its length »; no number, no star: it is not a take.
  const strip = find(reel, 'library-reel');
  assert.deepEqual(strip.children.map(cell => [cell.tag, cell.className, cell.src ?? null]), [
    ['img', '', '/media/thumbnail/r1'],
    ['span', 'library-reel-blank', null],
    ['span', 'library-reel-blank', null],
  ]);
  // (0.6.923) Its label at its bottom left, over the shadow of its foot, as the label of a sound.
  assert.deepEqual(reel.children.map(part => part.className), ['library-pick', 'library-shade', 'library-type is-reel']);
  assert.deepEqual(find(reel, 'library-type is-reel').children.map(part => part.className || part.textContent), [
    'icon-pl-bob',
    'library-reel-name',
  ]);
  assert.equal(find(reel, 'library-reel-name').textContent, 'Le renard en hiver · 22.04 S');
  assert.equal(find(reel, 'library-number'), undefined);
  assert.equal(find(reel, 'library-star'), undefined);
  const pick = find(reel, 'library-pick');
  assert.equal(pick.attributes['aria-label'], 'Bobine Le renard en hiver · 22.04 S · 7 prises · enregistrée le ' + november14 + ' · l’ouvrir dans le Studio');
  assert.deepEqual(find(card(f, 'b2'), 'library-reel').children.map(cell => cell.className), Array(3).fill('library-reel-blank'));
  // A click opens it again in the Studio, in its project.
  pick.onclick();
  assert.deepEqual(wanted, [{ project: 'p1', id: 'b1' }]);
  // « Bobines »: they alone, counted as bobines (the numbers of the projects theirs then); of a project; (0.6.830)
  // gone as soon as a line of AVIS is off (a bobine has no opinion), back once the three are lit again.
  const kind = id => choice(f, 'kinds', id);
  kind('bobine').onclick();
  assert.deepEqual([tiles(grid), f.$('library-total').textContent], [['b2', 'b1'], '2 bobines']);
  assert.deepEqual([number(f, 'projects', 'p1'), number(f, 'projects', 'inbox')], ['1', '1']);
  project(f, 'p1').onclick();
  assert.deepEqual([tiles(grid), f.$('library-total').textContent], [['b1'], '1 bobine']);
  choice(f, 'opinions', 'dislike').onclick();
  assert.deepEqual([tiles(grid), f.$('library-empty').hidden], [[], false]);
  choice(f, 'opinions', 'dislike').onclick();
  assert.deepEqual(tiles(grid), ['b1']);
  // Another kind: none of them.
  kind('bobine').onclick();
  kind('image').onclick();
  assert.deepEqual(tiles(grid), ['r1']);
  // (0.6.160) A clip without its small picture: an empty place (its address was put in a picture, drawn
  // broken); (0.6.622) an image without one too: never the file of a take in the sheet. Its small picture made since:
  // the card is drawn again.
  const clips = [{ id: 'b3', name: 'Le clip', format: '16:9', project: 'inbox', archived: { at: '2026-11-16T09:00:00.000Z', seconds: 8, plans: 2, pictures: [{ conversationId: 'c2', runId: 'r2', output: 0 }, { conversationId: STUDIO_ID, runId: 'r4', output: 0 }] } }];
  let seen = RUNS;
  const g = fixture({ api: async () => Response.json({ runs: seen, bobines: clips }) });
  await g.library.show();
  const cells = () => find(card(g, 'b3'), 'library-reel').children.map(cell => [cell.tag, cell.className, cell.src ?? null]);
  const blank = ['span', 'library-reel-blank', null];
  assert.deepEqual(cells(), [blank, blank, blank]);
  seen = RUNS.map(run => (run.id === 'r2' ? { ...run, outputs: [{ ...run.outputs[0], thumbUrl: '/media/thumbnail/r2' }] } : run));
  await g.library.refresh();
  assert.deepEqual(cells(), [['img', '', '/media/thumbnail/r2'], blank, blank]);
  // None in the Archives: said.
  const bare = fixture();
  await bare.library.show();
  bare.library.choose({ kinds: ['bobine'] });
  assert.equal(bare.$('library-empty').children[0].textContent, 'Aucune bobine ici : « Enregistrer », dans la Bobine, en range une dans les Archives.');
});

test('a take numbered again (its conversation moved) is said with its new number on its card (0.6.348)', async () => {
  // The card is kept from one reading to the next: « PRISE 7 » at the head of a sound and on its bin stayed, its
  // name for a screen reader said « Prise 12 ». (0.6.622) Its number alone, at its top left.
  const sound = { ...RUNS[2], conversationId: 'c1', outputs: [output('c1', 'r3', { take: 7 })] },
    runs = [sound],
    f = fixture({ runs, remove: async () => true });
  await f.library.show();
  const said = () => {
    const number = find(card(f, 'r3'), 'library-number');
    return [find(number, 'library-number-text').textContent, number.attributes['aria-label']];
  };
  assert.deepEqual(said(), ['7', 'Choisir la prise 7']);
  const first = card(f, 'r3');
  runs[0] = { ...sound, projectId: 'inbox', outputs: [output('c1', 'r3', { take: 12 })] };
  f.library.choose({ project: 'all' });
  await f.library.refresh();
  assert.deepEqual(said(), ['12', 'Choisir la prise 12']);
  // The same card, and the question of its deletion says it so too.
  assert.equal(card(f, 'r3'), first);
  find(card(f, 'r3'), 'library-number').onclick({});
  const bar = f.$('library-bar');
  bar.children.find(item => item.children?.[1]?.textContent === 'Supprimer').onclick();
  assert.equal(find(bar, 'studio-confirm-text').textContent, 'Supprimer la prise 12 ?');
});


test('a badly written address is refused, not an unexpected error of the server (0.6.400)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'moodix-address-')),
    app = await createApplication({ port: 0, dataDir: root });
  try {
    const { token } = await (await fetch(app.url + '/api/bootstrap')).json(),
      headers = { Authorization: 'Bearer ' + token };
    for (const route of ['project-gallery/%E0', 'montages/%E0', 'montages/inbox/%E0%A4']) {
      const response = await fetch(app.url + '/api/' + route, { headers });
      assert.deepEqual([response.status, (await response.json()).error], [400, 'Adresse invalide.'], route);
    }
    // One well written is read as before, its escapes too.
    assert.equal((await fetch(app.url + '/api/project-gallery/inbox?images=0', { headers })).status, 200);
    assert.deepEqual(await (await fetch(app.url + '/api/montages/in%62ox', { headers })).json(), { montages: [] });
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('a bobine card follows the bobine its click opens: length, takes, format (0.6.444)', async () => {
  // (Z6-11) Said by the server of the bobine as it is now; kept from one reading to the next, the card stayed as
  // it was drawn until the bobine was put in the Archives again.
  const picture = { conversationId: 'c1', runId: 'r1', output: 0 },
    archived = { at: '2026-11-14T12:00:00.000Z', seconds: 22.04, plans: 7, pictures: [picture] };
  let bobines = [{ id: 'b1', name: 'Le renard', format: '16:9', project: 'p1', archived }];
  const f = fixture({ api: async () => Response.json({ runs: RUNS, bobines }) }),
    meta = () => find(card(f, 'b1'), 'library-reel-name').textContent;
  await f.library.show();
  assert.equal(meta(), 'Le renard · 22.04 S');
  bobines = [{ ...bobines[0], archived: { ...archived, seconds: 4, plans: 2 } }];
  await f.library.refresh();
  assert.equal(meta(), 'Le renard · 04.00 S');
  assert.match(find(card(f, 'b1'), 'library-pick').attributes['aria-label'], / · 04\.00 S · 2 prises · /);
  // Another format: drawn again.
  const drawn = card(f, 'b1');
  bobines = [{ ...bobines[0], format: '9:16' }];
  await f.library.refresh();
  assert.notEqual(card(f, 'b1'), drawn);
});

// (0.6.527) Objets 3D, lot 2: an object in 3D is a take of the Archives as an image is, shown by its picture.
test('a 3D object appears in Tout and in « 3D », with its picture and a 3D badge', async () => {
  const picture = '/media/pictures/c1/o1/0?key=k',
    object = {
      id: 'o1',
      conversationId: 'c1',
      projectId: 'p1',
      mediaType: 'object',
      prompt: 'Un champignon',
      createdAt: '2026-11-14T11:00:00.000Z',
      outputs: [output('c1', 'o1', { pictureUrl: picture, thumbUrl: picture })],
    };
  assert.equal(mediaOf(object), 'object');
  assert.equal(facetsOf(object).kinds, 'object');
  const f = fixture({ runs: [object, ...RUNS] });
  await f.library.show();
  // (0.6.625) « 3D » in TYPE, with its number.
  const three = choice(f, 'kinds', 'object');
  assert.deepEqual([find(three, 'library-choice-name').textContent, number(f, 'kinds', 'object')], ['3D', '1']);
  three.onclick();
  assert.deepEqual(f.library.filter().kinds, ['object']);
  assert.deepEqual(tiles(f.$('library-grid')), ['o1']);
  const tile = card(f, 'o1'),
    pictures = walk(tile).filter(item => item.tag === 'img'),
    videos = walk(tile).filter(item => item.tag === 'video');
  assert.equal(tile.dataset.media, 'object');
  // (0.6.622) Never the picture written beside its GLB in the sheet (it may be large): its thumbnail, made from that
  // picture once the tile is on screen (the thumbnails the sheet lacks), its gradient until then; (0.6.923) the full
  // pictogram of an object in 3D before its number, as the triangle of a clip: no « 3D » written.
  assert.deepEqual(pictures.map(item => [item.src, item.hidden]), [[undefined, true]]);
  assert.deepEqual(videos, []);
  assert.equal(find(tile, 'library-type'), undefined);
  const sign = find(tile, 'library-kind');
  assert.deepEqual(
    [sign.children.map(part => part.className), sign.attributes['aria-hidden'], sign.textContent],
    [['icon-pl-3d', 'icon-pl-3d'], 'true', ''],
  );
  find(tile, 'library-pick').onclick();
  assert.deepEqual(f.viewed, [['o1', 0]]);
  assert.match(deleteWords({ outputs: [{}] }, 'object'), /^Supprimer cet objet 3D\s\?$/);
  // Its thumbnail kept by the server: shown; loaded, it covers the gradient, nothing more.
  const kept = { ...object, provider: 'native', outputs: [output('c1', 'o1', { pictureUrl: picture, thumbUrl: '/media/thumbs/o1' })] },
    g = fixture({ runs: [kept] });
  await g.library.show();
  const shown = walk(card(g, 'o1')).find(item => item.tag === 'img');
  assert.equal(shown.src, '/media/thumbs/o1');
  shown.onload();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.ok(shown.marks.has('is-shown'));
  assert.deepEqual(g.asked.filter(route => !route.startsWith('library')), []);
});

// (0.6.598) The sheet laid out by the page, as the rows of moodix.css placed the takes.
test('(0.6.621) the sheet: rows from one edge to the other at 160 px give or take 15 %, 6 px apart, the last in the middle', () => {
  const items = (...ratios) => ratios.map((ratio, at) => ({ key: 'k' + at, ratio }));
  // Seven squares in 1 000 px: six in a row from one edge to the other (162 px), the seventh alone at 160 px, in the
  // middle; 12 px between the rows. Each edge rounded on its own: 6 px exactly between two takes.
  const seven = justify(items(1, 1, 1, 1, 1, 1, 1), 1000);
  assert.deepEqual(seven.lines.map(line => [line.top, line.height, line.cells.length]), [[0, 162, 6], [174, 160, 1]]);
  assert.deepEqual(
    seven.lines[0].cells.map(cell => [cell.x, cell.w]),
    [[0, 162], [168, 161], [335, 162], [503, 162], [671, 161], [838, 162]],
  );
  assert.deepEqual(seven.lines[1].cells.map(cell => [cell.x, cell.w]), [[420, 160]]);
  assert.equal(seven.height, 334);
  // A take wider than the sheet: alone, as wide as it, lower. Nothing: no row.
  assert.deepEqual(justify(items(7), 500).lines.map(line => [line.height, line.cells[0].x, line.cells[0].w]), [[71, 0, 500]]);
  assert.deepEqual(justify([], 1000), { lines: [], height: 0 });
  // 2 000 takes of every format at three widths: each full row from one edge to the other, 6 px exactly between two
  // takes, about 160 px high; 12 px between two rows; the last at 160 px, in the middle; the order kept.
  const ratios = [16 / 9, 9 / 16, 1, 4 / 3, 3 / 4, 3 / 2, 2 / 3, 21 / 9];
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const width of [944, 1252, 1576]) {
    const many = Array.from({ length: 2000 }, (_, at) => ({ key: at, ratio: ratios[Math.floor(random() * ratios.length)] })),
      { lines, height } = justify(many, width),
      wrong = [];
    assert.deepEqual(lines.flatMap(line => line.cells.map(cell => cell.item.key)), many.map(item => item.key));
    lines.forEach((line, at) => {
      const last = at === lines.length - 1,
        end = line.cells.at(-1);
      line.cells.slice(1).forEach((cell, n) => {
        if (cell.x - (line.cells[n].x + line.cells[n].w) !== 6) wrong.push('écart dans la rangée ' + at);
      });
      if (!last && (line.cells[0].x !== 0 || end.x + end.w !== width)) wrong.push('bords de la rangée ' + at);
      if (!last && (line.height < 128 || line.height > 192)) wrong.push('rangée de ' + line.height + ' px');
      if (last && (line.height !== 160 || Math.abs(line.cells[0].x - (width - end.x - end.w)) > 1)) wrong.push('dernière');
      if (at && line.top !== lines[at - 1].top + lines[at - 1].height + 12) wrong.push('entre les rangées ' + at);
    });
    assert.deepEqual(wrong, [], String(width));
    const near = lines.slice(0, -1).filter(line => Math.abs(line.height - 160) <= 24).length;
    assert.ok(near >= (lines.length - 1) * 0.97, `${near} rangées sur ${lines.length - 1} à 15 % de 160 px`);
    assert.equal(height, lines.at(-1).top + 160);
  }
  // 10 000 takes in a few milliseconds (less than 150 here, on a machine under load).
  const lots = Array.from({ length: 10000 }, () => ({ ratio: ratios[Math.floor(random() * ratios.length)] })),
    started = performance.now();
  justify(lots, 1576);
  assert.ok(performance.now() - started < 150);
  // Each take its place among them all (for a screen reader), and where it is.
  const sheet = layoutSheet(items(1, 1, 1, 1, 1, 1, 1), 1000),
    found = sheet.byKey.get('k6');
  assert.deepEqual([sheet.size, found.cell.x, found.line.index, found.cell.item.position], [7, 420, 1, 7]);
});

const squares = (count, extra = () => ({})) =>
  Array.from({ length: count }, (_, at) => ({
    id: 'm' + at,
    conversationId: 'c1',
    projectId: 'p1',
    prompt: 'Image ' + at,
    createdAt: '2026-11-14T10:00:00.000Z',
    parameters: { width: 1024, height: 1024 },
    outputs: [output('c1', 'm' + at, { thumbUrl: '/media/thumbs/m' + at, take: count - at, ...extra(at) })],
  }));

test('(0.6.598) only the rows within two screens of the one shown are in the page, as it scrolls', async () => {
  const f = fixture({ runs: squares(300), sheet: { width: 1180, height: 700 } }),
    grid = f.$('library-grid'),
    shown = () => walk(grid).filter(item => item.className === 'library-tile');
  await f.library.show();
  // (0.6.621) 300 squares, seven a row from one edge to the other (163 px high, 175 px with the 12 px under it), the
  // last six at 160 px: 43 rows. The bar of the page as long as all of them.
  assert.equal(grid.style['--sheet-height'], 42 * 175 + 160 + 'px');
  assert.equal(f.$('library-total').textContent, '300 prises');
  // The screen (700 px) and two more under it: 13 rows, 91 takes. Each at its place, its place among the 300.
  assert.equal(shown().length, 91);
  const first = card(f, 'm0');
  const at = tile => ['--tile-x', '--tile-y', '--tile-w', '--tile-h'].map(name => tile.style[name]);
  assert.deepEqual(at(first), ['0px', '0px', '163px', '163px']);
  assert.deepEqual(at(card(f, 'm1')), ['169px', '0px', '164px', '163px']);
  assert.deepEqual(['--tile-x', '--tile-y'].map(name => card(f, 'm7').style[name]), ['0px', '175px']);
  assert.deepEqual([first.attributes['aria-posinset'], first.attributes['aria-setsize']], ['1', '300']);
  // The tiles in the sheet itself, in its order.
  assert.deepEqual(grid.children.slice(0, 3).map(item => item.dataset.id), ['m0', 'm1', 'm2']);
  // Scrolled to 5 000 px: the rows from two screens above it to two under it (20 to 40), no others.
  f.scroller.scrollTop = 5000;
  f.scroller.listeners.scroll();
  const places = () => [shown().length, ...[shown()[0], shown().at(-1)].map(item => item.attributes['aria-posinset'])];
  assert.deepEqual(places(), [147, '141', '287']);
  assert.equal(card(f, 'm0'), undefined);
  // A little further: more than a screen still in the page around it, nothing changes.
  const before = shown();
  f.scroller.scrollTop = 5300;
  f.scroller.listeners.scroll();
  assert.deepEqual(shown(), before);
  // Back at the top: the same tiles, kept (their pictures are not loaded again).
  f.scroller.scrollTop = 0;
  f.scroller.listeners.scroll();
  assert.equal(card(f, 'm0'), first);
  // The tile that has the focus stays in the page wherever the sheet goes, and so does a question of deletion.
  grid.listeners.focusin({ target: find(first, 'library-pick') });
  f.scroller.scrollTop = 9000;
  f.scroller.listeners.scroll();
  assert.equal(card(f, 'm0'), first);
  assert.ok(card(f, 'm4'), 'its whole row');
  grid.listeners.focusout({ relatedTarget: null });
  f.scroller.scrollTop = 9100;
  f.scroller.listeners.scroll();
  f.scroller.scrollTop = 3000;
  f.scroller.listeners.scroll();
  assert.equal(card(f, 'm0'), undefined);
  // The window narrower: laid out again, the take at the top of the screen kept there. At 3 000 px, the row of m119
  // (the 18th, at 2 975 px) began 25 px above it; six a row of 151 px now, m119 is in the 20th, at 3 097 px: the screen
  // follows it.
  grid.clientWidth = 935;
  f.library.render();
  assert.deepEqual(['--tile-x', '--tile-y', '--tile-w'].map(name => card(f, 'm119').style[name]), ['784px', '3097px', '151px']);
  assert.equal(f.scroller.scrollTop, 3097 + 25);
});

test('(0.6.830) the cursor above the sheet: rows from 120 to 320 px, kept, the take at the top of the screen kept there', async () => {
  // What is kept or asked: a step of 8 px between 120 and 320, 160 without one.
  assert.deepEqual([ROW, ROW_MIN, ROW_MAX], [160, 120, 320]);
  assert.deepEqual(
    [undefined, '', 'abc', -4, 50, 1000, 163, 165, '208'].map(rowOf),
    [160, 160, 160, 160, 120, 320, 160, 168, 208],
  );
  const kept = new Map(),
    storage = {
      getItem: key => kept.get(key) ?? null,
      setItem: (key, value) => kept.set(key, String(value)),
      removeItem: key => kept.delete(key),
    },
    open = () => fixture({ runs: squares(300), sheet: { width: 1180, height: 700 }, storage }),
    f = open(),
    grid = f.$('library-grid'),
    zoom = f.$('library-zoom'),
    shown = () => walk(grid).filter(item => item.className === 'library-tile'),
    at = id => ['--tile-y', '--tile-h'].map(name => parseFloat(card(f, id).style[name])),
    said = () => [f.library.row(), zoom.value, zoom.attributes['aria-valuetext'], kept.get('moodix.archives.zoom')];
  await f.library.show();
  // The first time: 160 px, nothing kept; its ends and its step are those of the sheet.
  assert.deepEqual([zoom.min, zoom.max, zoom.step], ['120', '320', '8']);
  assert.deepEqual(said(), [160, '160', '100 %', undefined]);
  assert.equal(shown().length, 91);
  // Larger: fewer takes a row (four squares of 290 px in 1 180 px), fewer in the page; kept.
  zoom.value = '280';
  zoom.oninput();
  assert.deepEqual(said(), [280, '280', '175 %', '280']);
  assert.deepEqual(at('m0'), [0, 291]);
  assert.equal(shown().length, 4 * 7);
  // (The last row is never stretched: at 280 px, in the middle.)
  assert.equal(parseFloat(grid.style['--sheet-height']), 74 * (291 + 12) + 280);
  // Smaller: nine squares a row.
  f.library.zoom(120);
  assert.deepEqual(said(), [120, '120', '75 %', '120']);
  assert.deepEqual([at('m0'), at('m9')], [[0, 126], [138, 126]]);
  // Past its ends: its ends. Back at 160: nothing kept any more.
  f.library.zoom(9999);
  assert.equal(f.library.row(), 320);
  f.library.zoom(1);
  assert.equal(f.library.row(), 120);
  f.library.zoom(160);
  assert.deepEqual(said(), [160, '160', '100 %', undefined]);
  // Scrolled: the first take of the row at the top of the screen stays there, the same part of its height. At
  // 3 000 px the row of m119 (at 2 975 px, 163 px high) is 25 px in: 15 % of its height.
  f.scroller.scrollTop = 3000;
  f.scroller.listeners.scroll();
  f.library.zoom(240);
  const [y, h] = at('m119');
  assert.ok(Math.abs(f.scroller.scrollTop - (y + (25 / 163) * h)) < 0.01, `${f.scroller.scrollTop} pour ${y} + ${h}`);
  assert.ok(card(f, 'm119'), 'in the page');
  // Opened again: as it was left; what was kept by something else: 160.
  const again = open();
  await again.library.show();
  assert.deepEqual([again.library.row(), again.$('library-zoom').value], [240, '240']);
  assert.equal(parseFloat(card(again, 'm0').style['--tile-h']), 231);
  kept.set('moodix.archives.zoom', 'grand');
  assert.equal(open().library.row(), 160);
  // While the takes are read, the empty tiles follow it too.
  kept.set('moodix.archives.zoom', '320');
  let answer;
  const slow = fixture({
    runs: [],
    sheet: { width: 1180, height: 700 },
    storage,
    api: () => new Promise(resolve => (answer = resolve)),
  });
  const coming = slow.library.show();
  const waits = () => walk(slow.$('library-grid')).filter(item => item.className === 'library-tile is-waiting');
  const high = () => waits().map(item => parseFloat(item.style['--tile-h']));
  assert.ok(high().length > 0 && high().every(tall => tall >= 240 && tall <= 400), high().join());
  slow.library.zoom(120);
  assert.ok(high().length > 0 && high().every(tall => tall >= 90 && tall <= 150), high().join());
  answer(Response.json({ runs: [] }));
  await coming;
});

test('(0.6.830) Ctrl + the wheel in the Archives: two steps a notch, the page not zoomed, the take under the pointer kept there', async () => {
  const f = fixture({ runs: squares(300), sheet: { width: 1180, height: 700 } }),
    grid = f.$('library-grid'),
    wheel = f.$('library-view').listeners.wheel;
  await f.library.show();
  let stopped = 0;
  const turn = more => wheel({ ctrlKey: true, deltaY: -100, preventDefault: () => stopped++, ...more });
  // Without Ctrl, or with another key: the wheel of the page, nothing of the sheet.
  for (const keys of [{ ctrlKey: false }, { shiftKey: true }, { altKey: true }]) turn(keys);
  assert.deepEqual([f.library.row(), stopped], [160, 0]);
  // A notch up: two steps larger, and the browser does not zoom the page. A notch down: back.
  turn();
  assert.deepEqual([f.library.row(), stopped, f.$('library-zoom').value], [176, 1, '176']);
  turn({ deltaY: 100 });
  assert.equal(f.library.row(), 160);
  // In lines (a mouse that says so): 33 px a line, 99 px for three: one step, and 1 px more makes the second.
  turn({ deltaY: -3, deltaMode: 1 });
  assert.equal(f.library.row(), 168);
  turn({ deltaY: -1 });
  assert.equal(f.library.row(), 176);
  turn({ deltaY: 100 });
  // A pad: its small moves add up to a step.
  for (let n = 0; n < 4; n++) turn({ deltaY: 12 });
  assert.equal(f.library.row(), 160);
  turn({ deltaY: 2 });
  assert.equal(f.library.row(), 152);
  turn({ deltaY: -50 });
  assert.equal(f.library.row(), 160);
  // At an end it stays there, and the first notch back counts.
  for (let n = 0; n < 30; n++) turn({ deltaY: 100 });
  assert.equal(f.library.row(), 120);
  turn();
  assert.equal(f.library.row(), 136);
  f.library.zoom(160);
  // The pointer over the sheet, 300 px under the top of what scrolls it and 600 px from its left, the sheet at
  // 3 000 px: the take there (m136: the row at 3 150 px, its fourth square) keeps that part of its height there,
  // notch after notch, while the pointer does not move.
  Object.assign(f.scroller, { contains: () => true, getBoundingClientRect: () => ({ top: 100, left: 300 }) });
  grid.getBoundingClientRect = () => ({ top: -2900, left: 300 });
  f.scroller.scrollTop = 3000;
  f.scroller.listeners.scroll();
  const under = id => {
    const tile = card(f, id),
      [y, h, x, w] = ['--tile-y', '--tile-h', '--tile-x', '--tile-w'].map(name => parseFloat(tile.style[name]));
    return { part: (f.scroller.scrollTop + 300 - y) / h, x, w };
  };
  const before = under('m129');
  assert.ok(before.part > 0 && before.part < 1 && before.x <= 600 && before.x + before.w > 600, JSON.stringify(before));
  const over = { target: grid, clientX: 900, clientY: 400 };
  for (let n = 0; n < 5; n++) {
    turn(over);
    assert.ok(Math.abs(under('m129').part - before.part) < 0.001, `cran ${n} : ${under('m129').part}`);
  }
  assert.equal(f.library.row(), 240);
  // Elsewhere in the Archives (its filters): the top of the screen kept instead.
  Object.assign(f.scroller, { contains: () => false });
  const first = walk(grid)
    .filter(item => item.className === 'library-tile')
    .map(item => [item.dataset.id, parseFloat(item.style['--tile-y']), parseFloat(item.style['--tile-h'])])
    .map(([id, y, h]) => ({ id, y, h }))
    // (Its bottom under the top of the screen: the first row in sight.)
    .filter(item => item.y + item.h > f.scroller.scrollTop)
    .sort((a, b) => a.y - b.y)[0];
  const part = (f.scroller.scrollTop - first.y) / first.h;
  turn({ target: f.$('library-filters'), clientX: 100, clientY: 400, deltaY: 100 });
  const [y, h] = ['--tile-y', '--tile-h'].map(name => parseFloat(card(f, first.id).style[name]));
  assert.equal(f.library.row(), 224);
  assert.ok(Math.abs((f.scroller.scrollTop - y) / h - part) < 0.001);
});

test('(0.6.830) no take narrower than 64 px at the height of its row, none lower than 96 px alone in its row', () => {
  assert.deepEqual([NARROWEST, LOWEST], [64, 96]);
  const items = (...ratios) => ratios.map((ratio, at) => ({ key: 'k' + at, ratio }));
  // A strip of 1:6 among squares, rows of 120 px: laid 64 px wide for 120 px high (its picture cut by its tile), not
  // 20 px.
  const strip = layoutSheet(items(1, 1 / 6, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1), 1180, 120),
    thin = strip.byKey.get('k1');
  assert.ok(thin.cell.w / thin.line.height >= 64 / 120 - 0.02, `${thin.cell.w} × ${thin.line.height}`);
  assert.ok(thin.cell.w >= 54);
  // A panorama of 30:1, 1 180 px wide: alone in its row, 96 px high, not 39.
  const wide = layoutSheet(items(30, 1), 1180, 160).byKey.get('k0');
  assert.deepEqual([wide.line.cells.length, wide.cell.w, wide.line.height], [1, 1180, 96]);
  // The formats of Moodix are laid as they are at every height of row.
  for (const row of [120, 160, 320]) {
    const formats = [9 / 16, 9 / 16, 21 / 9, 9 / 16, 1, 16 / 9, 9 / 16, 9 / 16, 3 / 4, 21 / 9, 9 / 16],
      sheet = layoutSheet(items(...formats), 1180, row);
    for (const line of sheet.lines.slice(0, -1))
      for (const cell of line.cells)
        assert.ok(Math.abs(cell.w / line.height - cell.item.ratio) < 0.03, `${row} : ${cell.w} × ${line.height}`);
  }
});

test('(0.6.830) what is written over a take follows its size: (0.6.924) its marks in a column on a narrow one, its length off a small sound', async () => {
  const run = (id, width, height, extra = {}) => ({
    id,
    conversationId: 'c1',
    projectId: 'p1',
    prompt: 'Prise ' + id,
    createdAt: '2026-11-14T10:00:00.000Z',
    parameters: { width, height },
    outputs: [output('c1', id, { width, height, take: 123456 })],
    ...extra,
  });
  const runs = [
      run('wide', 1344, 768),
      run('tall', 768, 1344),
      run('thin', 256, 2048),
      { ...run('sound', 0, 0, { mediaType: 'audio' }), parameters: { seconds: 6.04 } },
      ...squares(8),
    ],
    f = fixture({ runs, sheet: { width: 1180, height: 700 } });
  await f.library.show();
  const marks = id => ['is-column', 'is-slim', 'is-small'].filter(name => card(f, id).marks.has(name)),
    wide = id => parseFloat(card(f, id).style['--tile-w']);
  // Under 200 px wide, its marks in a column (by its width, not its format); a sound under 140 px wide is small. At
  // 160 px: a strip of 1:8 (laid 64 px wide for 160), an upright take, a square and a sound have them in a column; a
  // wide take does not.
  const wanted = id => [
    ...(wide(id) < 200 ? ['is-column'] : []),
    ...(id === 'sound' && wide(id) < 140 ? ['is-small'] : []),
  ];
  const all = ['wide', 'tall', 'thin', 'sound', 'm0'];
  assert.ok(wide('thin') < 96 && wide('wide') > 200 && wide('sound') >= 140, all.map(wide).join());
  assert.deepEqual(all.map(marks), all.map(wanted));
  assert.deepEqual(['wide', 'thin', 'sound', 'm0'].map(marks), [[], ['is-column'], ['is-column'], ['is-column']]);
  // Its number whole in its bubble, whatever its tile shows of it.
  const number = find(card(f, 'thin'), 'library-number');
  assert.deepEqual(
    [find(number, 'library-number-text').textContent, number.dataset.tip, number.attributes['aria-label']],
    ['123456', 'Choisir la prise 123456', 'Choisir la prise 123456'],
  );
  // At 120 px: the sound, under 140 px wide, leaves its length to its fiche; at 320 px a square and a sound are laid
  // wide enough for their marks in a row again, the strip and an upright take not.
  f.library.zoom(120);
  assert.ok(wide('sound') < 140 && wide('tall') < 96, all.map(wide).join());
  assert.deepEqual(all.map(marks), all.map(wanted));
  assert.deepEqual(['wide', 'tall', 'sound'].map(marks), [[], ['is-column'], ['is-column', 'is-small']]);
  f.library.zoom(320);
  assert.deepEqual(all.map(marks), all.map(wanted));
  assert.deepEqual(['wide', 'thin', 'sound', 'm0'].map(marks), [[], ['is-column'], [], []]);
});

test('(0.6.621) the month of the first row in sight follows the handle of the bar while the sheet scrolls, then fades', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-12-05T12:00:00Z') });
  // Seventy takes a month, from November 2026 back.
  const runs = squares(300).map((run, at) => ({
    ...run,
    createdAt: new Date(Date.UTC(2026, 10 - Math.floor(at / 70), 15, 12)).toISOString(),
  }));
  assert.deepEqual(
    [monthOf(runs[0].createdAt), monthOf(runs[299].createdAt), monthOf('pas une date')],
    ['NOV. 2026', 'JUIL. 2026', ''],
  );
  const f = fixture({ runs, sheet: { width: 1180, height: 700 } }),
    when = f.$('library-when');
  Object.assign(f.scroller, { scrollHeight: 7510, offsetTop: 120, offsetWidth: 1192, clientWidth: 1180 });
  await f.library.show();
  assert.equal(when.marks.has('is-shown'), false, 'not before it scrolls');
  // At 2 975 px, row 17 is the first in sight: its takes (m119…) are of October.
  f.scroller.scrollTop = 2975;
  f.scroller.listeners.scroll();
  assert.deepEqual([when.textContent, when.marks.has('is-shown')], ['OCT. 2026', true]);
  // Beside the middle of the handle of the bar (65 px long for 700 px of 7 510), at the left of the bar (12 px).
  const handle = (700 * 700) / 7510,
    middle = 120 + (2975 / (7510 - 700)) * (700 - handle) + handle / 2;
  assert.equal(when.style['--when-y'], Math.round(middle * 100) / 100 + 'px');
  assert.equal(when.style['--when-bar'], '12px');
  // Still there while it scrolls; gone 0.8 s after it stops.
  t.mock.timers.tick(700);
  f.scroller.scrollTop = 3100;
  f.scroller.listeners.scroll();
  t.mock.timers.tick(700);
  assert.equal(when.marks.has('is-shown'), true);
  t.mock.timers.tick(WHEN_MS);
  assert.equal(when.marks.has('is-shown'), false);
  // Laid out again by the page (the window narrower), the sheet moved by it: not said.
  f.scroller.scrollTop = 3000;
  f.$('library-grid').clientWidth = 935;
  f.library.render();
  f.scroller.listeners.scroll();
  assert.equal(when.marks.has('is-shown'), false);
});

test('(0.6.621) the line above the sheet: the project shown as it was typed, the number of takes', async () => {
  const f = fixture();
  await f.library.show({ project: 'p1' });
  const shownNames = f.$('library-shown');
  assert.deepEqual([shownNames.hidden, shownNames.textContent, shownNames.dataset.tip], [false, 'Voyage', 'Voyage']);
  assert.equal(f.$('library-total').textContent, '2 prises');
  f.library.choose({ projects: null });
  assert.deepEqual([shownNames.hidden, shownNames.textContent, shownNames.dataset.tip], [true, '', undefined]);
});

test('(0.6.598) while the takes are read: empty tiles; « Aucune création » once read, and none', async () => {
  let answer;
  const f = fixture({ api: () => new Promise(resolve => (answer = resolve)) }),
    grid = f.$('library-grid');
  const opening = f.library.show();
  const waiting = walk(grid).filter(item => item.className === 'library-tile is-waiting');
  assert.ok(waiting.length >= 10, String(waiting.length));
  assert.ok(waiting.every(item => item.children[0].tag === 'span' && item.children[0].className === 'library-pick'));
  // (0.6.621) In the sheet itself, as the takes will be; kept from a screen reader.
  assert.deepEqual(grid.children, waiting);
  assert.ok(waiting.every(item => item.attributes['aria-hidden'] === 'true'));
  assert.equal(grid.attributes['aria-busy'], 'true');
  assert.deepEqual([f.$('library-empty').hidden, f.$('library-total').textContent], [true, '']);
  answer(Response.json({ runs: [] }));
  await opening;
  assert.deepEqual(walk(grid).filter(item => item.className?.includes('is-waiting')), []);
  assert.deepEqual([grid.attributes['aria-busy'], f.$('library-empty').hidden], ['false', false]);
  assert.match(f.$('library-empty').children[0].textContent, /^Aucune création pour l’instant\./);
  assert.equal(f.$('library-total').textContent, '0 prise');
});

test('(0.6.598) the thumbnails lacking are made from the files, for the takes on screen, two at a time', async t => {
  // An IntersectionObserver as the page has one: what it watches, and what it tells.
  const watched = new Set(),
    previous = globalThis.IntersectionObserver;
  let tell;
  globalThis.IntersectionObserver = class {
    constructor(callback) {
      tell = callback;
    }
    observe(target) {
      watched.add(target);
    }
    unobserve(target) {
      watched.delete(target);
    }
  };
  t.after(() => (globalThis.IntersectionObserver = previous));
  const lacking = ['a', 'b', 'c', 'd'].map((id, at) => ({
      id,
      conversationId: 'c1',
      projectId: 'p1',
      provider: 'native',
      mediaType: at % 2 ? 'video' : 'image',
      prompt: id,
      createdAt: '2026-11-14T10:00:00.000Z',
      outputs: [output('c1', id, { take: at + 1 })],
    })),
    made = [],
    ends = {},
    tick = () => new Promise(resolve => setTimeout(resolve, 0));
  const f = fixture({
    runs: [...lacking, { ...RUNS[0], provider: 'native' }],
    thumbnail: (api, record, index) => {
      made.push(record.id);
      return new Promise(resolve => {
        ends[record.id] = url => {
          Object.assign(record.outputs[index], { thumbUrl: url, colors: ['#102030', '#405060'] });
          resolve(url);
        };
      });
    },
  });
  await f.library.show();
  // Watched: the four without a thumbnail, never r1, which has one; no clip, no original in their tiles.
  assert.deepEqual([...watched].map(item => item.dataset.id).sort(), ['a', 'b', 'c', 'd']);
  assert.equal(walk(f.$('library-grid')).some(item => item.tag === 'video' || /generated/.test(item.src ?? '')), false);
  // On screen, or nearly: two at a time.
  tell([...watched].map(target => ({ target, isIntersecting: true })));
  assert.deepEqual(made, ['a', 'b']);
  // One that leaves before its turn is no longer waited for.
  tell([{ target: card(f, 'd'), isIntersecting: false }]);
  ends.a('/media/thumbs/a');
  await tick();
  assert.deepEqual(made, ['a', 'b', 'c']);
  // Made: shown in its tile, its gradient in its colors, no longer watched.
  const tile = card(f, 'a'),
    picture = walk(tile).find(item => item.tag === 'img');
  assert.deepEqual([picture.hidden, picture.src, watched.has(tile)], [false, '/media/thumbs/a', false]);
  assert.deepEqual([1, 2, 3, 4].map(at => tile.style['--tint-' + at]), ['#102030', '#102030', '#405060', '#405060']);
  // Loaded, then decoded: it covers the gradient.
  let decoded;
  picture.decode = () => new Promise(resolve => (decoded = resolve));
  picture.onload();
  assert.equal(picture.marks.has('is-shown'), false);
  decoded();
  await tick();
  assert.equal(picture.marks.has('is-shown'), true);
  // Back on screen: its turn again.
  tell([{ target: card(f, 'd'), isIntersecting: true }]);
  ends.b('/media/thumbs/b');
  await tick();
  assert.deepEqual(made, ['a', 'b', 'c', 'd']);
});

test('(0.6.598) a tile takes the colors of its take; unknown, read and sent once', async t => {
  const previous = globalThis.document,
    sent = [],
    tick = () => new Promise(resolve => setTimeout(resolve, 5));
  // A canvas that reads one color everywhere.
  globalThis.document = {
    visibilityState: 'visible',
    createElement: () => ({
      getContext: () => ({
        drawImage() {},
        getImageData: (x, y, width, height) => ({
          data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, at) => [200, 100, 50, 255][at % 4]),
        }),
      }),
    }),
  };
  t.after(() => (globalThis.document = previous));
  const runs = [
    {
      ...RUNS[0],
      id: 'tinted',
      provider: 'native',
      outputs: [
        output('c1', 'tinted', {
          thumbUrl: '/media/thumbs/tinted',
          colors: ['#111111', '#222222', '#333333', '#444444'],
        }),
      ],
    },
    {
      ...RUNS[0],
      id: 'plain',
      provider: 'native',
      outputs: [output('c1', 'plain', { thumbUrl: '/media/thumbs/plain' })],
    },
  ];
  const f = fixture({
    runs,
    api: async (route, body) => {
      if (route.startsWith('gallery/')) sent.push([route, body]);
      return Response.json({ runs });
    },
  });
  await f.library.show();
  const tints = id => [1, 2, 3, 4].map(at => card(f, id).style['--tint-' + at]);
  assert.deepEqual(tints('tinted'), ['#111111', '#222222', '#333333', '#444444']);
  assert.equal(card(f, 'plain').style['--tint-1'], undefined, 'the gradient of its kind');
  const picture = walk(card(f, 'plain')).find(item => item.tag === 'img');
  picture.naturalWidth = 512;
  picture.onload();
  await tick();
  assert.deepEqual([1, 4].map(at => card(f, 'plain').style['--tint-' + at]), ['#c86432', '#c86432']);
  const colors = Array(4).fill('#c86432');
  assert.deepEqual(sent, [['gallery/thumbnail-colors', { conversationId: 'c1', runId: 'plain', index: 0, colors }]]);
  picture.onload();
  walk(card(f, 'tinted')).find(item => item.tag === 'img').onload();
  await tick();
  assert.equal(sent.length, 1, 'once');
});

test('(0.6.598) a take without a date, or with one that is not, is shown all the same, without a date', async () => {
  const f = fixture({ runs: [{ ...RUNS[0], createdAt: 'pas une date' }] });
  await f.library.show();
  assert.deepEqual(tiles(f.$('library-grid')), ['r1']);
  assert.equal(find(f.$('library-grid'), 'library-pick').attributes['aria-label'], 'Image · Une plage · Voyage · Plage');
});

test('(0.6.623) choosing takes: their number, Ctrl + clic, Maj + clic, the box above the sheet; Échap and Ctrl + A on the sheet', async () => {
  const bobines = [{ id: 'b1', name: 'Le phare', format: '9:16', project: 'p1', archived: { at: '2026-11-15T09:00:00.000Z', seconds: 4, plans: 1, pictures: [] } }],
    opened = [];
  const g = fixture({
    runs: squares(6),
    sheet: { width: 1180, height: 700 },
    api: async () => Response.json({ runs: squares(6), bobines }),
    openBobine: asked => opened.push(asked),
  });
  await g.library.show();
  const grid = g.$('library-grid'),
    all = g.$('library-all'),
    bar = g.$('library-bar'),
    number = id => find(card(g, id), 'library-number'),
    pick = id => find(card(g, id), 'library-pick'),
    chosen = () => walk(grid).filter(item => item.marks?.has('is-chosen')).map(item => item.dataset.id);
  // Nothing chosen: no box, no bar, the box above empty; a click opens; its number says what it does.
  assert.deepEqual([grid.marks.has('is-choosing'), bar.hidden, all.attributes['aria-checked']], [false, true, 'false']);
  assert.deepEqual(
    [number('m0').tag, number('m0').attributes['aria-label'], number('m0').dataset.tip, number('m0').attributes['aria-pressed']],
    ['button', 'Choisir la prise 6', 'Choisir la prise 6', 'false'],
  );
  assert.equal(find(number('m0'), 'library-number-text').textContent, '6');
  pick('m0').onclick({});
  assert.deepEqual(g.viewed, [['m0', 0]]);
  // Its number: chosen, the choice begins (its box shows, the bar comes).
  number('m1').onclick({});
  assert.deepEqual([chosen(), grid.marks.has('is-choosing'), bar.hidden, all.attributes['aria-checked']], [['m1'], true, false, 'mixed']);
  assert.equal(number('m1').attributes['aria-pressed'], 'true');
  assert.equal(find(bar, 'library-bar-count').textContent, '1 prise choisie');
  // A simple click chooses instead of opening; Maj + clic: every take from the last chosen to it; a bobine is never one.
  pick('m3').onclick({});
  pick('m5').onclick({ shiftKey: true });
  assert.deepEqual(chosen(), ['m1', 'm3', 'm4', 'm5']);
  find(card(g, 'b1'), 'library-pick').onclick({});
  assert.deepEqual([g.viewed.length, opened], [1, []]);
  // Ctrl + clic lets one go; its number too.
  pick('m4').onclick({ ctrlKey: true });
  number('m5').onclick({});
  assert.deepEqual(chosen(), ['m1', 'm3']);
  assert.equal(find(bar, 'library-bar-count').textContent, '2 prises choisies');
  // The box above: some chosen, it lets all go (the choice ends); none, every take shown.
  all.onclick();
  assert.deepEqual([chosen(), bar.hidden, grid.marks.has('is-choosing'), all.attributes['aria-checked']], [[], true, false, 'false']);
  all.onclick();
  assert.deepEqual([chosen().length, all.attributes['aria-checked']], [6, 'true']);
  // Échap on the sheet lets all go; Ctrl + A there chooses all.
  let stopped = 0;
  g.scroller.listeners.keydown({ key: 'Escape', preventDefault() {}, stopPropagation: () => stopped++ });
  assert.deepEqual([chosen(), stopped], [[], 1]);
  g.scroller.listeners.keydown({ key: 'a', ctrlKey: true, preventDefault() {} });
  assert.equal(chosen().length, 6);
  // Échap with nothing chosen is not the sheet's: left to the page.
  g.scroller.listeners.keydown({ key: 'Escape', preventDefault() {}, stopPropagation: () => stopped++ });
  g.scroller.listeners.keydown({ key: 'Escape', preventDefault() {}, stopPropagation: () => stopped++ });
  assert.equal(stopped, 2);
  // Those no longer shown let go: never acted on unseen.
  g.scroller.listeners.keydown({ key: 'a', ctrlKey: true, preventDefault() {} });
  g.$('library-search').value = '4';
  g.$('library-search').oninput();
  assert.deepEqual([chosen(), find(bar, 'library-bar-count').textContent], [['m2'], '1 prise choisie']);
  // No fiche while takes are chosen.
  card(g, 'm2').listeners.pointerenter();
  await new Promise(resolve => setTimeout(resolve, 520));
  assert.equal(grid.children.some(item => item.className === 'library-fiche'), false);
});

test('(0.6.928) a right click on a take: the menu of the take of the Studio, the sheet read again once it is deleted', async () => {
  // (Léo le 14/12 : « dans Archive, quand on clique droit sur quelque chose, ça nous propose juste un truc de base […]
  // Il faut que ce soit homogène ».)
  const asked = [],
    read = [];
  const f = fixture({
    api: async route => (route.startsWith('library') && read.push(route), Response.json({ runs: RUNS })),
    takeMenu: (record, tile, pick, hooks) => asked.push([record.id, tile.className, pick.className, hooks]),
  });
  await f.library.show();
  const tile = card(f, 'r1');
  let prevented = 0;
  tile.oncontextmenu({ preventDefault: () => prevented++ });
  assert.deepEqual(
    asked.map(([id, tile, pick]) => [id, tile, pick]),
    [['r1', tile.className, 'library-pick']],
  );
  assert.equal(prevented, 1);
  // « Supprimer » there: the sheet read again.
  const before = read.length;
  asked[0][3].gone();
  for (let n = 0; n < 20 && read.length === before; n++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(read.length > before, 'read again');
  // Without the menu of the Studio (another page): the browser's own.
  const bare = fixture({ runs: RUNS });
  await bare.library.show();
  let left = 0;
  card(bare, 'r1').oncontextmenu({ preventDefault: () => left++ });
  assert.equal(left, 0);
});

test('(0.6.623) the bar of the choice: Télécharger, Mettre dans une bobine, Favoris, (0.6.928) J’aime, Je n’aime pas, Supprimer, ×', async () => {
  const list = [
      { ...RUNS[0], provider: 'native', outputs: [output('c1', 'r1', { take: 12, montages: ['Le pêcheur'] })] },
      { ...RUNS[1], provider: 'native', outputs: [output('c2', 'r2', { take: 3 })] },
      { ...RUNS[3], mediaType: 'object', conversationId: 'c1', projectId: 'p1', legacy: false, outputs: [output('c1', 'r4', { take: 13 })] },
    ],
    calls = [],
    made = [],
    brought = [],
    removed = [];
  let why = '';
  const f = fixture({
    runs: list,
    node: (...args) => {
      const element = new Element(...args);
      if (args[0] === 'a') made.push(Object.assign(element, { click: () => calls.push(['download', element.href, element.download]) }));
      return element;
    },
    api: async (route, body) => {
      if (route.startsWith('library')) return Response.json({ runs: list });
      calls.push([route, body]);
      if (route === 'takes/zip') return Response.json({ url: '/media/zips/z?key=k', name: 'Moodix · 2 prises.zip' });
      return Response.json({});
    },
    toBobine: records => brought.push(records.map(record => record.id)),
    removeAll: async records => {
      removed.push(records.map(record => record.id));
      for (const record of records) list.splice(list.findIndex(run => run.id === record.id), 1);
      return records;
    },
    busy: () => why,
  });
  await f.library.show();
  const bar = f.$('library-bar'),
    number = id => find(card(f, id), 'library-number'),
    act = name => bar.children.find(item => item.className?.startsWith('library-act') && item.children[1]?.textContent === name),
    tip = name => [act(name).attributes['aria-disabled'], act(name).dataset.tip];
  number('r1').onclick({});
  // Its words, each action with its icon and its name, then × that lets all go; (0.6.928) under them, its light (the
  // glass of the panel Infos of a sound: take-choice.mjs).
  assert.deepEqual(
    bar.children.map(item => item.className === 'library-act is-close' ? item.attributes['aria-label'] : item.className === 'choice-light' ? 'lumière' : item.children[1]?.textContent ?? item.textContent),
    ['lumière', '1 prise choisie', '', 'Télécharger', 'Mettre dans une bobine', 'Favoris', 'J’aime', 'Je n’aime pas', 'Supprimer', '', 'Tout désélectionner'],
  );
  assert.deepEqual(bar.children[0].children.map(item => item.className), ['choice-glow is-left', 'choice-glow is-right', 'choice-grain']);
  assert.deepEqual([bar.attributes.role, bar.attributes['aria-label']], ['toolbar', 'Prises choisies']);
  assert.deepEqual(
    ['Télécharger', 'Mettre dans une bobine', 'Favoris', 'J’aime', 'Je n’aime pas', 'Supprimer'].map(name => act(name).children[0].className),
    ['icon-download', 'icon-reel', 'icon-star', 'icon-like', 'icon-dislike', 'icon-trash'],
  );
  // One take: its file, downloaded by the browser.
  act('Télécharger').onclick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls.at(-1), ['download', '/media/generated/c1/r1/0?key=k', '']);
  // Several of two projects: one ZIP; no bobine for them (why under the pointer); an object alone: none either.
  number('r2').onclick({});
  assert.deepEqual(tip('Mettre dans une bobine'), ['true', 'Choisissez des prises d’un seul projet.']);
  act('Télécharger').onclick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls.slice(-2), [
    ['takes/zip', { takes: [{ conversationId: 'c1', id: 'r1', index: 0 }, { conversationId: 'c2', id: 'r2', index: 0 }] }],
    ['download', '/media/zips/z?key=k', 'Moodix · 2 prises.zip'],
  ]);
  number('r2').onclick({});
  number('r1').onclick({});
  number('r4').onclick({});
  assert.deepEqual(tip('Mettre dans une bobine'), ['true', 'Un objet 3D ne va pas sur une bobine.']);
  // Greyed, pressed: why said, nothing done.
  act('Mettre dans une bobine').onclick();
  assert.deepEqual(brought, []);
  number('r1').onclick({});
  assert.deepEqual(tip('Mettre dans une bobine'), ['false', undefined]);
  act('Mettre dans une bobine').onclick();
  assert.deepEqual(brought, [['r1', 'r4']]);
  // Favoris: on all of them, then taken from all of them; kept with each take.
  act('Favoris').onclick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(
    [act('Favoris').attributes['aria-pressed'], find(card(f, 'r1'), 'library-star').attributes['aria-pressed']],
    ['true', 'true'],
  );
  assert.deepEqual(calls.filter(call => call[0] === 'gallery/mark').map(call => [call[1].id, call[1].favorite]), [['r1', true], ['r4', true]]);
  act('Favoris').onclick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(act('Favoris').attributes['aria-pressed'], 'false');
  // (0.6.928) « J'aime » as « Je n'aime pas »: one opinion at most, on all of them.
  act('J’aime').onclick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(
    [calls.filter(call => call[0] === 'gallery/mark').slice(-2).map(call => call[1].opinion), act('J’aime').attributes['aria-pressed']],
    [['like', 'like'], 'true'],
  );
  act('Je n’aime pas').onclick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls.filter(call => call[0] === 'gallery/mark').slice(-2).map(call => call[1].opinion), ['dislike', 'dislike']);
  assert.deepEqual([act('J’aime'), act('Je n’aime pas')].map(button => button.attributes['aria-pressed']), ['false', 'true']);
  // (0.6.896) No line of AVIS chosen: they stay in the sheet, paler, and in the choice. « Favoris » chosen (none is
  // one any more): out of the sheet, so out of the choice; let go, they are back.
  assert.deepEqual([tiles(f.$('library-grid')), bar.hidden], [['r1', 'r2', 'r4'], false]);
  assert.deepEqual(['r1', 'r2', 'r4'].map(id => card(f, id).marks.has('is-disliked')), [true, false, true]);
  choice(f, 'opinions', 'favorite').onclick();
  assert.deepEqual([tiles(f.$('library-grid')), bar.hidden], [[], true]);
  choice(f, 'opinions', 'favorite').onclick();
  assert.deepEqual(tiles(f.$('library-grid')), ['r1', 'r2', 'r4']);
  number('r1').onclick({});
  number('r4').onclick({});
  // Supprimer: asked first, how many go, the bobines that use them; ✕ keeps them.
  act('Supprimer').onclick();
  const asked = () => bar.children.find(item => item.className === 'studio-item-confirm');
  assert.deepEqual(
    // (0.6.928) Its words over the light of the glass of the bar.
    asked().children.slice(1, 3).map(item => item.textContent),
    ['Supprimer ces 2 prises ?', 'Dans la bobine « Le pêcheur »'],
  );
  find(asked(), 'studio-confirm-no').onclick();
  assert.equal(asked(), undefined);
  // During a generation: greyed, why under the pointer; nothing asked.
  why = 'Attendez la fin de la génération en cours pour supprimer.';
  number('r1').onclick({});
  number('r1').onclick({});
  assert.deepEqual(tip('Supprimer'), ['true', why]);
  act('Supprimer').onclick();
  assert.deepEqual([asked(), removed], [undefined, []]);
  // The light bin: the Studio's deletion of both, the sheet read again without them.
  why = '';
  number('r1').onclick({});
  number('r1').onclick({});
  act('Supprimer').onclick();
  find(asked(), 'studio-confirm-yes').onclick();
  for (let n = 0; n < 20 && tiles(f.$('library-grid')).length > 1; n++)
    await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual([removed, tiles(f.$('library-grid')), bar.hidden], [[['r1', 'r4']], ['r2'], true]);
  // ×: every take let go.
  number('r2').onclick({});
  bar.children.at(-1).onclick();
  assert.equal(bar.hidden, true);
});

test('(0.6.624) a pile: the takes of a run, the versions of a request of the Studio, the « Refaire » of one', () => {
  const take = (conversationId, id, parameters = {}, outputIndex) => ({
    conversationId,
    id,
    ...(outputIndex === undefined ? {} : { outputIndex }),
    parameters,
  });
  const records = [
    // Two takes of one run, made together.
    take('c1', 'run', {}, 0),
    take('c1', 'run', {}, 1),
    // Three versions of one request of the Studio (« − 1 + »); another request of the same prompt stays alone.
    take('c1', 'v1', { versions: 'q1', prompt: 'un phare' }),
    take('c1', 'v2', { versions: 'q1', prompt: 'un phare' }),
    take('c1', 'v3', { versions: 'q1', prompt: 'un phare' }),
    take('c1', 'alone', { versions: 'q2', prompt: 'un phare' }),
    // The same request said in another conversation: not the same one.
    take('c2', 'w1', { versions: 'q1' }),
    // « Refaire » of the second take of the run, then « Refaire » of that one: in the pile of the run.
    take('c1', 'again', { remade_from: { output_id: 'run', output_index: 1 } }),
    take('c1', 'again2', { remade_from: { output_id: 'again' } }),
    // Made again from a take of another conversation: with it; from a take no longer there: alone.
    take('c2', 'away', { remade_from: { output_id: 'v2', output_conversation: 'c1' } }),
    take('c1', 'lost', { remade_from: { output_id: 'gone' } }),
  ];
  const run = 'c1/again/0',
    versions = 'c1/v1/0',
    wanted = [
      ['c1/run/0', run],
      ['c1/run/1', run],
      ['c1/v1/0', versions],
      ['c1/v2/0', versions],
      ['c1/v3/0', versions],
      ['c1/again/0', run],
      ['c1/again2/0', run],
      ['c2/away/0', versions],
    ];
  assert.deepEqual([...pilesOf(records)].sort(), wanted.sort());
  // The same piles whatever the order of the takes; a try that is not read any more does not hold the others.
  assert.deepEqual([...pilesOf([...records].reverse())].sort(), wanted.sort());
  // (Without it, the run is a pile of its own two takes, its second « Refaire » alone.)
  assert.deepEqual(
    [...pilesOf(records.filter(record => record.id !== 'again'))].sort(),
    [
      ['c1/run/0', 'c1/run/0'],
      ['c1/run/1', 'c1/run/0'],
      ...wanted.filter(([id]) => !/again|run/.test(id)),
    ].sort(),
  );
  assert.deepEqual([...pilesOf([])], []);
});

test('(0.6.624) a row with the tries of a pile unfolded has room under it for their line', () => {
  const items = [{ ratio: 1 }, { ratio: 1, foot: 22 }, { ratio: 1 }, { ratio: 1 }];
  // Three squares a row in 500 px: the first row holds a try, 22 px more under it; the last one none.
  const { lines, height } = justify(items, 500);
  assert.deepEqual(lines.map(line => [line.top, line.height, line.foot]), [[0, 163, 22], [197, 160, 0]]);
  assert.equal(height, 197 + 160);
  // At the end of the sheet too.
  assert.equal(justify([{ ratio: 1, foot: 22 }], 400).height, 182);
});

// (0.6.624) Six squares of one conversation, the newest first: three of them versions of one request (t1, t2, t3), the
// second one a favorite.
const PILED = [
  ['a', 10, {}],
  ['t1', 9, { versions: 'q1' }],
  ['b', 8, {}],
  ['t2', 7, { versions: 'q1' }, { favorite: true }],
  ['t3', 6, { versions: 'q1' }],
  ['c', 5, {}],
].map(([id, take, parameters, marks = {}], at) => ({
  id,
  conversationId: 'c1',
  projectId: 'p1',
  provider: 'native',
  prompt: 'Un phare',
  createdAt: new Date(Date.parse('2026-11-14T12:00:00.000Z') - at * 60000).toISOString(),
  parameters: { width: 1024, height: 1024, ...parameters },
  outputs: [output('c1', id, { thumbUrl: '/media/thumbs/' + id, take, ...marks })],
}));

test('(0.6.624) a pile: one tile, its favorite, where its newest is; « ▣ 3 » unfolds, « Replier » folds', async () => {
  let around = null;
  const runs = structuredClone(PILED),
    f = fixture({
      runs,
      sheet: { width: 1180, height: 700 },
      api: async () => Response.json({ runs }),
      viewOutput: (record, index, blob, list) => (around = { id: record.id, list }),
    }),
    grid = f.$('library-grid'),
    folds = () => walk(grid).filter(item => item.className === 'library-fold');
  await f.library.show();
  // Folded: one tile, its favorite, where the newest of its tries is; every take counted.
  assert.deepEqual(tiles(grid), ['a', 't2', 'b', 'c']);
  assert.equal(f.$('library-total').textContent, '6 prises');
  const pile = card(f, 't2'),
    button = find(pile, 'library-pile');
  assert.ok(pile.marks.has('is-pile'));
  // Two edges of cards above it, its picture over them; (0.6.830) « ▣ 3 » at the left of its foot, (0.6.924) before
  // the group of its marks in its corner: in the order of the keyboard, after its number.
  assert.deepEqual(
    pile.children.map(item => item.className),
    ['library-edge is-far', 'library-edge is-near', 'library-pick', 'library-shade', 'library-number', 'library-foot'],
  );
  pile.listeners.focusin();
  assert.deepEqual(
    find(pile, 'library-foot').children.map(item => item.className),
    ['library-pile', 'library-marks'],
  );
  assert.ok(pile.children.slice(0, 2).every(edge => !edge.hidden && edge.attributes['aria-hidden'] === 'true'));
  assert.deepEqual(
    [
      button.tag,
      button.hidden,
      button.attributes['aria-label'],
      button.dataset.tip,
      find(button, 'library-pile-count').textContent,
    ],
    ['button', false, 'Voir les 3 essais', 'Voir les 3 essais', '3'],
  );
  assert.deepEqual(button.children.map(item => item.className), ['icon-pile', 'library-pile-count']);
  // A take alone has nothing of a pile.
  assert.equal(walk(card(f, 'a')).some(item => /library-(edge|pile)/.test(item.className ?? '')), false);
  // Its picture opens its take, the tiles in sight around it.
  find(pile, 'library-pick').onclick({});
  assert.deepEqual(
    [around.id, around.list.list().map(record => record.id), around.list.at()],
    ['t2', ['a', 't2', 'b', 'c'], 1],
  );
  assert.equal(folds().length, 0);
  // Unfolded in place: its favorite, then the others, the newest first; nothing of a pile on them any more.
  button.onclick();
  assert.deepEqual(tiles(grid), ['a', 't2', 't1', 't3', 'b', 'c']);
  assert.equal(pile.marks.has('is-pile'), false);
  assert.ok(pile.children.slice(0, 2).every(edge => edge.hidden) && button.hidden);
  assert.equal(walk(card(f, 't1')).some(item => item.className === 'library-pile'), false);
  // Every take a tile: its picture opens it among all of them.
  find(card(f, 't3'), 'library-pick').onclick({});
  assert.deepEqual([around.id, around.list.at(), around.list.list().length], ['t3', 3, 6]);
  // Six squares in a row of 1 180 px: the last row, at 160 px; a fine line under the three tries, « Replier les 3
  // essais » at its right end, 22 px more under the row.
  const [line] = folds(),
    x = card(f, 't2').style['--tile-x'];
  assert.equal(folds().length, 1);
  assert.deepEqual(
    ['--fold-x', '--fold-y', '--fold-w'].map(name => line.style[name]),
    [x, '162px', 3 * 160 + 2 * 6 + 'px'],
  );
  assert.equal(grid.style['--sheet-height'], '182px');
  const [rule, fold] = line.children;
  assert.deepEqual([rule.className, rule.attributes['aria-hidden']], ['library-fold-line', 'true']);
  assert.deepEqual(
    [fold.tag, fold.className, fold.hidden, fold.textContent],
    ['button', 'library-fold-button', false, 'Replier les 3 essais'],
  );
  assert.equal(line.marks.has('is-start'), false);
  // In the order of the keyboard: after the last try.
  assert.deepEqual(
    grid.children.map(item => item.dataset.id ?? item.className),
    ['a', 't2', 't1', 't3', 'library-fold', 'b', 'c'],
  );
  // « Replier »: one tile again, the line gone.
  fold.onclick();
  assert.deepEqual([tiles(grid), folds().length, grid.style['--sheet-height']], [['a', 't2', 'b', 'c'], 0, '160px']);
  // Unfolded, it stays so when the sheet is read again; its tries no longer a pile (one deleted): a take alone.
  find(card(f, 't2'), 'library-pile').onclick();
  await f.library.refresh();
  assert.deepEqual(tiles(grid), ['a', 't2', 't1', 't3', 'b', 'c']);
  runs.splice(1, 1);
  runs.splice(2, 1);
  await f.library.refresh();
  assert.deepEqual([tiles(grid), folds().length], [['a', 'b', 't3', 'c'], 0]);
});

test('(0.6.642) a pile unfolded low: the sheet shows « Replier », never past its first try', async () => {
  // One take a row (170 px wide): its three tries one under the other, « Replier » under the last.
  const unfolded = async height => {
    const runs = structuredClone(PILED),
      f = fixture({ runs, sheet: { width: 170, height }, api: async () => Response.json({ runs }) }),
      grid = f.$('library-grid'),
      y = id => parseFloat(card(f, id).style['--tile-y']);
    await f.library.show();
    assert.equal(f.scroller.scrollTop, 0);
    find(card(f, 't2'), 'library-pile').onclick();
    const last = walk(grid).find(item => item.className === 'library-fold-button' && !item.hidden),
      bottom = parseFloat(walk(grid).find(item => item.className === 'library-fold' && item.children[1] === last)
        .style['--fold-y']) + 20;
    return { top: f.scroller.scrollTop, first: y('t2'), bottom };
  };
  // A screen that holds the whole pile: just enough for « Replier » to be at its bottom.
  const tall = await unfolded(700);
  assert.ok(tall.bottom > 700 && tall.top > 0 && tall.top < tall.first, JSON.stringify(tall));
  assert.equal(tall.top + 700, tall.bottom);
  // A screen too short for it: the first try at its top, no further.
  const short = await unfolded(400);
  assert.equal(short.top, short.first);
});

test('(0.6.624) a pile folded is chosen whole; a star given on it shows its favorite at once', async () => {
  const runs = structuredClone(PILED),
    marks = [],
    f = fixture({
      runs,
      sheet: { width: 1180, height: 700 },
      api: async (route, body) => {
        if (route === 'gallery/mark') marks.push([body.id, body.favorite]);
        return Response.json({ runs });
      },
    }),
    grid = f.$('library-grid'),
    bar = f.$('library-bar'),
    number = id => find(card(f, id), 'library-number'),
    count = () => find(bar, 'library-bar-count').textContent,
    chosen = () => walk(grid).filter(item => item.marks?.has('is-chosen')).map(item => item.dataset.id);
  await f.library.show();
  // Its number: its three tries chosen.
  number('t2').onclick({});
  assert.deepEqual([chosen(), count(), number('t2').attributes['aria-pressed']], [['t2'], '3 prises choisies', 'true']);
  number('t2').onclick({});
  assert.equal(bar.hidden, true);
  // Maj + clic across it: every take from the first to the last, its tries with it.
  number('a').onclick({});
  find(card(f, 'b'), 'library-pick').onclick({ shiftKey: true });
  assert.deepEqual([chosen(), count()], [['a', 't2', 'b'], '5 prises choisies']);
  // Unfolded: its tries chosen each in its tile; folded again, it is chosen whole only when all of them are.
  find(card(f, 't2'), 'library-pile').onclick();
  assert.deepEqual(chosen(), ['a', 't2', 't1', 't3', 'b']);
  find(card(f, 't1'), 'library-pick').onclick({});
  walk(grid).find(item => item.className === 'library-fold-button').onclick();
  assert.deepEqual([chosen(), count()], [['a', 'b'], '4 prises choisies']);
  // The box above the sheet: all of them, the tries of the pile too.
  f.$('library-all').onclick();
  f.$('library-all').onclick();
  assert.deepEqual([chosen(), count()], [['a', 't2', 'b', 'c'], '6 prises choisies']);
  f.$('library-all').onclick();
  // Its star taken: no favorite left, its newest shown in its place at once.
  find(card(f, 't2'), 'library-star').onclick();
  assert.deepEqual(tiles(grid), ['a', 't1', 'b', 'c']);
  assert.equal(find(card(f, 't1'), 'library-pile').attributes['aria-label'], 'Voir les 3 essais');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(marks, [['t2', false]]);
  // A star on a take alone changes nothing of the sheet.
  find(card(f, 'a'), 'library-star').onclick();
  assert.deepEqual(tiles(grid), ['a', 't1', 'b', 'c']);
});

test('(0.6.624) the tries of a pile deleted together: the Studio told of the three', async () => {
  const runs = structuredClone(PILED),
    removed = [],
    f = fixture({
      runs,
      sheet: { width: 1180, height: 700 },
      api: async () => Response.json({ runs }),
      removeAll: async records => {
        removed.push(records.map(record => record.id));
        for (const record of records) runs.splice(runs.findIndex(run => run.id === record.id), 1);
        return records;
      },
    }),
    grid = f.$('library-grid'),
    bar = f.$('library-bar');
  await f.library.show();
  find(card(f, 't2'), 'library-number').onclick({});
  bar.children.find(item => item.children?.[1]?.textContent === 'Supprimer').onclick();
  assert.equal(find(bar, 'studio-confirm-text').textContent, 'Supprimer ces 3 prises\u00a0?');
  find(bar, 'studio-confirm-yes').onclick();
  for (let n = 0; n < 20 && tiles(grid).length > 3; n++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual([removed, tiles(grid)], [[['t2', 't1', 't3']], ['a', 'b', 'c']]);
});

test('(0.6.624) a pile unfolded over two rows: a line under each part, « Replier » under the last one folds it', async () => {
  const runs = structuredClone(PILED),
    f = fixture({ runs, sheet: { width: 500, height: 700 }, api: async () => Response.json({ runs }) }),
    grid = f.$('library-grid'),
    folds = () => walk(grid).filter(item => item.className === 'library-fold');
  await f.library.show();
  find(card(f, 't2'), 'library-pile').onclick();
  // Three squares a row: « a, t2, t1 » then « t3, b, c »; the line under t2 and t1, then under t3 with « Replier ».
  assert.deepEqual(tiles(grid), ['a', 't2', 't1', 't3', 'b', 'c']);
  assert.deepEqual(
    folds().map(line => [line.style['--fold-y'], line.children[1].hidden]),
    [['165px', true], ['359px', false]],
  );
  folds()[1].children[1].onclick();
  assert.deepEqual([tiles(grid), folds().length], [['a', 't2', 'b', 'c'], 0]);
});
