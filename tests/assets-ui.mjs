import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setupAssets } from '../public/assets-ui.mjs';
import {
  childrenOf,
  conversationsOf,
  filWindow,
  givenWord,
  roleWord,
  takeKey,
  takesOf,
} from '../public/media-window.mjs';
class Element {
  constructor(tag = 'div', className = '', text = '') {
    Object.assign(this, {
      tagName: tag.toUpperCase(),
      className,
      textContent: text,
      children: [],
      attributes: {},
      dataset: {},
      value: '',
      open: false,
      disabled: false,
      hidden: false,
      listeners: {},
      offsetWidth: 0,
    });
    // (0.6.598) Its classes and its variables, as the page sets them (the stage of a take while its original comes).
    const marks = (this.marks = new Set()),
      style = (this.style = {});
    style.setProperty = (name, value) => (style[name] = value);
    style.removeProperty = name => delete style[name];
    this.classList = {
      toggle: (name, on = !marks.has(name)) => (on ? marks.add(name) : marks.delete(name), on),
      add: (...names) => names.forEach(name => marks.add(name)),
      remove: (...names) => names.forEach(name => marks.delete(name)),
      contains: name => marks.has(name),
    };
  }
  querySelectorAll(selector) {
    return this.children.flatMap(child => [
      ...(child.tagName === selector.toUpperCase() ? [child] : []),
      ...child.querySelectorAll(selector),
    ]);
  }
  append(...children) {
    for (const child of children) child.parent?.children && child.remove();
    for (const child of children) child.parent = this;
    this.children.push(...children);
  }
  prepend(...children) {
    for (const child of children) child.parent = this;
    this.children.unshift(...children);
  }
  // (0.6.612) Put before this one in its parent (a bar drawn again at the head of the row).
  before(...children) {
    const parent = this.parent;
    if (!parent) return;
    for (const child of children) child.parent?.children && child.remove();
    for (const child of children) child.parent = parent;
    parent.children.splice(parent.children.indexOf(this), 0, ...children);
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this);
    this.parent = null;
    this.removed = true;
  }
  replaceChildren(...children) {
    for (const child of children) child.parent = this;
    this.children = [...children];
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
  addEventListener(name, fn) {
    (this.listeners[name] ??= []).push(fn);
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, right: 500, bottom: 500 };
  }
  focus() {}
  pause() {}
  load() {}
  click() {}
  show() {
    this.open = true;
  }
  close() {
    this.open = false;
    for (const fn of this.listeners.close || []) fn();
  }
  contains() {
    return false;
  }
}
/**
 * (0.6.610) What a line of the panel says: its text; (0.6.915) the value of a tile (after its small outline), the name
 * of the conversation a link opens.
 */
const said = item =>
  item.className.includes('has-copy')
    ? item.children[0].textContent
    : item.className === 'media-lines'
      ? item.children.map(line => line.textContent).join('\n')
      : item.className.startsWith('media-tile-value')
        ? item.children.at(-1).textContent
        : item.children[0]?.className === 'media-line-link'
          ? item.children[0].textContent
          : item.textContent;
/**
 * (0.6.915) The chain of the panel (the maquette): what the take comes from, « Cette prise », what it gave; each
 * picture said « 3 · Image de départ » (its number, « · » while its take is not known, its role).
 */
const chainOf = $ => {
  const [before, , here, toAfter, after] = $('media-lineage').children;
  return { from: before.children, here: here.children[0], given: toAfter.hidden ? [] : after.children };
};
const sayLink = item =>
  [item.children.find(part => part.className === 'media-chain-number')?.textContent, item.children.at(-1).textContent]
    .filter(Boolean)
    .join(' · ');
/**
 * (0.6.912) The cards of the scene of the window, by their place (-2 … 2): the take each one shows (the name its button
 * says), « vide » at the end of the thread.
 */
const cardsOf = $ =>
  Object.fromEntries(
    $('media-rail')
      .children.filter(card => !card.hidden && card.dataset.place !== undefined)
      .map(card => [
        card.dataset.place,
        card.marks.has('is-empty')
          ? 'vide'
          : partOf(card, 'take-card-hit').attributes['aria-label'].replace(/^Aller à la (.)/, (_, first) => first.toUpperCase()),
      ]),
  );
const partOf = (card, name) =>
  card.children.flatMap(child => [child, ...child.children]).find(child => child.className === name);
const hereOf = $ => $('media-rail').children.find(card => card.marks.has('is-here'));
/** (0.6.913) The squares of the fil of the window (its line left out); what the number of the card of the middle says. */
const filOf = $ => $('media-fil-takes').children.filter(item => item.className.startsWith('media-fil-take'));
const numberOf = $ => {
  const number = partOf(hereOf($), 'take-card-number');
  return number.hidden ? '' : number.children.map(item => item.icon ?? item.textContent).join(' ');
};
/** The lines of a list of the panel, by their name; (0.6.915) its tiles too. */
const linesOf = list => {
  const texts = list.children.flatMap(child => (child.className === 'media-tile' ? child.children : [child])).map(said);
  return Object.fromEntries(texts.flatMap((text, at) => (at % 2 ? [] : [[text, texts[at + 1]]])));
};
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
/**
 * (0.6.598) `gallery(route, options)`: the originals of the takes, as the server gives them. (0.6.611) `projects`: the
 * takes of each project as /api/project-gallery lists them ({ [project]: runs }); `describe`: where a take was made.
 * (0.6.612) `actions`: what the bar of the actions does (app.js); `verbs`: what GET /api/tools/actions says.
 */
async function fixture(
  t,
  { gallery = null, projects = null, describe = () => null, actions = null, verbs = null, cast = null } = {},
) {
  const previous = globalThis.document,
    html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
    nodes = new Map([...html.matchAll(/id="([^"]+)"/g)].map(match => [match[1], new Element()]));
  const $ = id => {
    assert.ok(nodes.has(id), 'Missing HTML id ' + id);
    return nodes.get(id);
  };
  globalThis.document = { getElementById: $ };
  t.after(() => {
    globalThis.document = previous;
  });
  let stored = [
    {
      id: 'one',
      name: 'Reference',
      mime: 'image/png',
      description: 'Light',
      ready: true,
      enabled: true,
      frames: [],
      originalUrl: '/original',
      previewUrl: '/preview',
      reference: 3,
      label: '#ref3',
    },
  ];
  const calls = [],
    notices = [];
  const api = async (route, body, options) => {
    calls.push({ route, body, options });
    if (route === 'resources') return Response.json({ resources: structuredClone(stored) });
    if (route === 'resources/update') {
      const record = stored.find(item => item.id === body.id);
      Object.assign(record, body.patch);
      return Response.json(record);
    }
    if (route === 'resources/delete') {
      stored = stored.filter(item => item.id !== body.id);
      return Response.json({ deleted: true });
    }
    if (route === 'resources/upload') {
      const record = { id: 'two', name: decodeURIComponent(options.headers['X-Resource-Name']), mime: 'image/png' };
      stored.push(record);
      return Response.json(record);
    }
    if (projects && route.startsWith('project-gallery/')) {
      const project = decodeURIComponent(route.slice('project-gallery/'.length).split('?')[0]);
      return Response.json({ runs: structuredClone(projects[project] ?? []) });
    }
    if (gallery && route.startsWith('gallery/')) return gallery(route, options, body);
    if (verbs && route === 'tools/actions') return Response.json(verbs);
    throw Error('Unexpected ' + route);
  };
  const state = { resourceWorking: false };
  const ui = setupAssets({
    api,
    state,
    node: (...args) => new Element(...args),
    icon: name => Object.assign(new Element('svg'), { icon: name }),
    notice: text => notices.push(text),
    prepare: async file => ({ mime: file.type, width: 1, height: 1, frames: [] }),
    describe,
    actions,
    cast,
  });
  await ui.refresh();
  return { ui, $, calls, state, notices };
}
test('no panel: a file is kept as a reference of the project it comes from', async t => {
  const { ui, calls, state } = await fixture(t);
  assert.equal(ui.resource('one').name, 'Reference');
  // (23/12) Its first reading said: a clip joined to a message drawn before then comes after it (app.js, messageClip).
  assert.equal(await Promise.race([ui.read.then(() => 'lu'), new Promise(done => setTimeout(done, 200, 'jamais'))]), 'lu');
  const file = new File(['x'], 'pluie.png', { type: 'image/png' });
  const [kept] = await ui.importFiles([file], { project: 'p' });
  assert.equal(kept.id, 'two');
  const upload = calls.find(call => call.route === 'resources/upload');
  assert.equal(upload.options.headers['X-Resource-Project'], 'p');
  assert.deepEqual(calls.at(-1).body, {
    id: 'two',
    patch: { prepared: { mime: 'image/png', width: 1, height: 1, frames: [] } },
  });
  assert.equal(ui.resource('two').id, 'two');
  assert.equal(state.resourceWorking, false);
  // Busy (a reply, a generation): nothing is kept meanwhile.
  ui.setBusy(true);
  assert.deepEqual(await ui.importFiles([file]), []);
  ui.setBusy(false);
  assert.equal(await ui.flush(), true);
  assert.equal(ui.hasDraft(), false);
});

// ------------------------------------------------------------------ (0.6.611) the window of a take
test('(0.6.913) the number of a take on its card: (0.6.926) the pictogram of its kind before it, an image too', async t => {
  const take = (id, number) => ({
    id,
    conversationId: 'c',
    workflowName: 'Krea 2',
    prompt: id,
    createdAt: '2026-12-14T10:00:00Z',
    parameters: { width: 1024, height: 1024 },
    outputs: [{ source: { filename: id + '.png' }, take: number }],
  });
  const kinds = { hero: 'character', town: 'place' },
    { ui, $ } = await fixture(t, {
      cast: { mark: record => (kinds[record.id] ? { kind: kinds[record.id] } : null), open: async () => null, close() {} },
    }),
    png = () => new Blob(['x'], { type: 'image/png' });
  await ui.viewOutput(take('hero', 3), 0, png());
  assert.equal(numberOf($), 'pl-perso 3');
  await ui.viewOutput(take('town', 4), 0, png());
  assert.equal(numberOf($), 'pl-lieu 4');
  await ui.viewOutput(take('plain', 5), 0, png());
  assert.equal(numberOf($), 'pl-image 5');
  await ui.viewOutput(take('draft'), 0, png());
  assert.equal(numberOf($), '');
  $('original-dialog').close();
});

test('(0.6.915) the tabs of the panel: Infos, and « Personnage » while the image is one; its chevron closes it; (0.6.916) the bar says its name', async t => {
  const take = (id, minute) => ({
    ...native(id),
    createdAt: new Date(Date.UTC(2026, 11, 14, 10, minute)).toISOString(),
    outputs: [{ source: { filename: id + '.png' }, take: minute }],
  });
  const left = [];
  let hooks = null;
  const { ui, $, notices } = await fixture(t, {
      verbs: { animate: ['image'], upscale: ['image'], turn: ['image'], engine: {} },
      actions: { act() {}, held: () => '', make: async () => null },
      cast: {
        mark: record => (['hero', 'hero2'].includes(record.id) ? { kind: 'character', name: 'Astronaute' } : null),
        open: async (record, index, kind, given) => ((hooks = given), { kind }),
        // (As the Distribution does: its sheet closed, the window told.)
        leave: async record => (left.push(record.id), hooks.closed()),
        close: () => hooks?.closed(),
      },
    }),
    png = () => new Blob(['x'], { type: 'image/png' }),
    tab = $('media-tab-cast'),
    infos = $('media-tab-infos'),
    body = $('media-panel-body'),
    bar = () => Object.fromEntries(actionsOf($).map(button => [button.dataset.action, button]));
  await ui.viewOutput(take('plain', 1), 0, png());
  assert.deepEqual([tab.hidden, infos.attributes['aria-pressed']], [true, 'true']);
  // A character: its tab, the panel on Infos (the maquette); « Personnage » pressed says its name, « Lieu » greyed.
  await ui.viewOutput(take('hero', 2), 0, png());
  await tick();
  assert.deepEqual(
    [tab.hidden, tab.children.map(item => item.icon ?? item.textContent), tab.attributes['aria-pressed'], body.hidden],
    [false, ['Personnage'], 'false', false],
  );
  assert.deepEqual(
    [bar().person.attributes['aria-pressed'], nameOf(bar().person), bar().place.attributes['aria-disabled'], bar().place.title],
    ['true', 'Astronaute', 'true', 'Lieu\nC’est déjà un personnage.'],
  );
  bar().place.onclick();
  await tick();
  assert.equal($('media-dit').textContent, 'C’est déjà un personnage.');
  // « Personnage » pressed again: the panel opens on its sheet; it is not undone.
  bar().person.onclick();
  await tick();
  assert.deepEqual([$('media-panel').marks.has('is-open'), tab.attributes['aria-pressed'], body.hidden, left], [true, 'true', true, []]);
  // Infos chosen: its details again, the image still a character; its tab: its sheet back.
  infos.onclick();
  assert.deepEqual([tab.attributes['aria-pressed'], infos.attributes['aria-pressed'], body.hidden, tab.hidden], ['false', 'true', false, false]);
  tab.onclick();
  assert.equal(body.hidden, true);
  // Another take of the same role, its sheet shown: it stays on its sheet; a take of none: Infos.
  await ui.viewOutput(take('hero2', 3), 0, png());
  await tick();
  assert.deepEqual([tab.attributes['aria-pressed'], body.hidden], ['true', true]);
  // « Ne plus en faire un personnage » at the foot of its sheet: the window undoes it (the hook it gives the sheet).
  hooks.leave();
  await tick();
  assert.deepEqual(left, ['hero2']);
  await ui.viewOutput(take('plain', 1), 0, png());
  await tick();
  assert.deepEqual([tab.hidden, body.hidden], [true, false]);
  // Closed by its chevron.
  assert.equal($('media-panel').marks.has('is-open'), true);
  $('media-panel-close').onclick();
  assert.deepEqual([$('media-panel').marks.has('is-open'), $('media-panel').inert], [false, true]);
  $('original-dialog').close();
});

test('(0.6.917) the photo of a character shows its planche small at its bottom right, and the planche its photo; pressed, it comes to the front', async t => {
  const take = (id, minute, width, height) => ({
    ...native(id),
    createdAt: new Date(Date.UTC(2026, 11, 14, 10, minute)).toISOString(),
    parameters: { width, height },
    outputs: [{ source: { filename: id + '.png' }, thumbUrl: '/thumbs/' + id, take: minute }],
  });
  const photo = take('photo', 149, 768, 1376),
    sheet = take('sheet', 184, 1920, 1080),
    other = take('other', 150, 1024, 1024),
    pairs = { photo: sheet, sheet: photo };
  const { ui, $ } = await fixture(t, {
    projects: { p: [sheet, other, photo] },
    gallery: () => new Response(new Blob(['png'], { type: 'image/png' })),
    describe: () => ({ project: 'P', title: 'Astronaute', projectId: 'p', open() {} }),
    cast: {
      mark: record => (pairs[record.id] ? { kind: 'character', name: 'Astronaute', role: record.id === 'sheet' ? 'sheet' : 'reference' } : null),
      pair: record => (pairs[record.id] ? { record: pairs[record.id], index: 0 } : null),
      open: async () => ({ kind: 'character' }),
      close() {},
    },
  });
  const mini = () => partOf(hereOf($), 'take-card-mini');
  await ui.viewOutput(photo, 0, new Blob(['x'], { type: 'image/png' }));
  await tick();
  // On the photo: its planche, small, its picture at its format in a box at 20 % (16:9: 224.8 × 126.4, 5.6 px from its
  // left), its name in its bubble; nothing written.
  const still = partOf(mini(), 'take-card-mini-still');
  assert.deepEqual(
    [mini().hidden, mini().title, still.src, still.style.left, still.style.width, still.style.height],
    [false, 'Prise 184', '/thumbs/sheet', '5.6px', '224.8px', '126.4px'],
  );
  // Pressed: the planche at the front, the photo small on it.
  mini().onclick();
  await tick();
  assert.equal($('original-name').textContent, 'Prise 184');
  assert.deepEqual([mini().hidden, mini().title], [false, 'Prise 149']);
  // A take that is nobody's: none.
  await ui.viewOutput(other, 0, new Blob(['x'], { type: 'image/png' }));
  await tick();
  assert.equal(mini().hidden, true);
  $('original-dialog').close();
});

test('(0.6.611) the takes of a conversation, the newest at the left; (0.6.913) seven sharp in the fil, one blurred more each side', () => {
  const run = (id, at, takes) => ({
    id,
    conversationId: 'c',
    createdAt: new Date(Date.UTC(2026, 11, 5, 10, at)).toISOString(),
    outputs: takes.map(take => ({ source: { filename: id + take }, take })),
  });
  // A run of two outputs: the newest output first; an output removed or whose file is gone left out.
  const other = { ...run('x', 7, [9]), conversationId: 'd' },
    runs = [run('old', 1, [1]), run('new', 9, [4, 5]), run('mid', 5, [2, 3]), other];
  runs[2].outputs[1].gone = true;
  assert.deepEqual(takesOf(runs, 'c').map(entry => entry.take), [5, 4, 2, 1]);
  assert.equal(takesOf(runs, 'c')[0].key, takeKey(runs[1], 1));
  assert.deepEqual(conversationsOf(runs), ['c', 'd']);
  // The fil (the maquette): seven sharp around the take shown, never an empty end; one blurred more each side when
  // there are more. Nine at most in the page, whatever the count.
  assert.deepEqual(filWindow(1, 0), { from: 0, to: 1, first: 0, last: 1 });
  assert.deepEqual(filWindow(7, 6), { from: 0, to: 7, first: 0, last: 7 });
  assert.deepEqual(filWindow(9, 0), { from: 0, to: 8, first: 0, last: 7 });
  assert.deepEqual(filWindow(9, 4), { from: 0, to: 9, first: 1, last: 8 });
  assert.deepEqual(filWindow(9, 8), { from: 1, to: 9, first: 2, last: 9 });
  for (const [count, at] of [[86, 48], [400, 0], [400, 199], [400, 399], [5000, 2500]]) {
    const { from, to, first, last } = filWindow(count, at);
    assert.ok(first <= at && at < last && last - first === 7, `${count} ${at}`);
    assert.ok(to - from <= 9, `${count} ${at}: ${to - from}`);
  }
  // The words of a piece by its role.
  assert.equal(roleWord('start_image', 'video'), 'Image de début');
  assert.equal(roleWord('source_image', 'object'), 'Image de départ');
  assert.equal(roleWord('source_image', 'image'), 'Image agrandie');
  assert.equal(roleWord('msr_image', 'video'), 'Sujet');
  assert.equal(roleWord('mask_image', 'image'), 'Entrée');
});

test('(0.6.611) an image: where it was made, (0.6.913) its number on its card, its prompt, its lines', async t => {
  const opened = [];
  const { ui, $ } = await fixture(t, {
    describe: record =>
      record.conversationId === 'conversation'
        ? { project: 'Space', title: 'Est-ce que tu es là ?', projectId: 'space', open: () => opened.push(record.id) }
        : null,
  });
  const record = {
    id: 'run',
    conversationId: 'conversation',
    workflowName: 'Bruitages (MOSS-SoundEffect v2)',
    prompt: 'A full prompt with details',
    createdAt: '2026-01-02T12:00:00Z',
    parameters: {
      seed: 42,
      width: 1024,
      height: 1024,
      pipeline: 'krea2',
      steps: 8,
      cfg: 4.5,
      denoise: 1,
      generation_time: { total_ms: 28000, prepare_ms: 2000, engine_ms: 26000 },
      replay_args: { prompt: 'x' },
      native_components: ['a'],
    },
    outputs: [
      {
        source: { filename: 'result.png', subfolder: 'image' },
        analysisDataUrl: 'data:image/png;base64,AA==',
        take: 12,
      },
    ],
  };
  await ui.viewOutput(record, 0, new Blob(['x'.repeat(1500000)], { type: 'image/png' }));
  assert.equal($('original-dialog').open, true);
  // « 12 » at the top left of its card; (0.6.915) where it was made, « Space / Est-ce que tu es là ? », first of « Plus
  // de détails » (a click opens the conversation).
  assert.equal(numberOf($), 'pl-image 12');
  const where = $('media-more-list').children[1].children[0];
  assert.deepEqual(
    [$('media-more-list').children[0].textContent, where.textContent, where.attributes['aria-label']],
    ['Conversation', 'Space / Est-ce que tu es là ?', 'Ouvrir la conversation Est-ce que tu es là ?'],
  );
  assert.equal($('original-name').textContent, 'Prise 12');
  // Its prompt whole, Copier beside it; nothing written on the take.
  assert.deepEqual([$('media-prompt').textContent, $('media-prompt-row').hidden], [record.prompt, false]);
  // The essential, (0.6.915) in tiles: the short name of the model (its whole name in its bubble), its format and its
  // size with its small outline (a square), its date.
  const meta = linesOf($('media-metadata'));
  assert.deepEqual(Object.keys(meta), ['Modèle', 'Format', 'Date']);
  assert.equal(meta['Modèle'], 'Bruitages');
  const [model, format] = $('media-metadata').children.map(tile => tile.children[1]);
  assert.equal(model.title, 'Bruitages (MOSS-SoundEffect v2)');
  assert.equal(meta['Format'], '1:1 · 1024 × 1024');
  assert.deepEqual([format.children[0].className, format.children[0].style.width, format.children[0].style.height], [
    'media-tile-shape',
    '16px',
    '16px',
  ]);
  // « Plus de détails », folded: Seed (copied by its button), its time (its parts in its bubble), the settings of its
  // model in words, its file (« PNG · 1,4 Mo », its place in its bubble). Never its JSON, nor a denoise at 1.
  // (0.6.919) Folded and unrolled by its button alone (prises/infos.css), never hidden.
  const toggle = $('media-more-toggle');
  assert.deepEqual([toggle.marks.has('is-open'), toggle.attributes['aria-expanded'], $('media-more-list').hidden], [false, 'false', false]);
  toggle.onclick();
  assert.deepEqual([toggle.marks.has('is-open'), toggle.attributes['aria-expanded']], [true, 'true']);
  const more = linesOf($('media-more-list'));
  assert.deepEqual(Object.keys(more), ['Conversation', 'Seed', 'Temps de génération', 'Étapes', 'Guidage', 'Fichier']);
  assert.deepEqual(
    [more['Seed'], more['Temps de génération'], more['Étapes'], more['Guidage']],
    ['42', '28 s', '8', '4,5'],
  );
  assert.equal(more['Fichier'], 'PNG · 1,4 Mo');
  const items = $('media-more-list').children;
  assert.equal(items[5].title, 'Préparation 2 s · Moteur 26 s');
  assert.equal(items.at(-1).title, 'image/result.png');
  assert.equal(items[3].children[1].attributes['aria-label'], 'Copier la seed');
  // (0.6.920) No bubble saying the value again (« 1 » over « 1 »): a bubble only when it says more.
  assert.deepEqual([items[7].title, items[7].dataset.tip], [undefined, undefined]);
  // (0.6.920) Another take: « Plus de détails » folded again, at once.
  toggle.marks.add('is-moving');
  await ui.viewOutput({ ...record, id: 'other' }, 0, new Blob(['y'], { type: 'image/png' }));
  assert.deepEqual([toggle.attributes['aria-expanded'], toggle.marks.has('is-open'), toggle.marks.has('is-moving')], ['false', false, false]);
  $('media-more-list').children[1].children[0].onclick();
  assert.deepEqual([$('original-dialog').open, opened], [false, ['other']]);
});

test('(0.6.913) the fil; (0.6.912) the scene: ← → and a card at the side go through it; (0.6.921) one thread across the conversations of its project', async t => {
  const run = (conversationId, id, minute, take) => ({
    id,
    conversationId,
    workflowName: 'Krea 2',
    prompt: 'Prise ' + take,
    createdAt: new Date(Date.UTC(2026, 11, 5, 10, minute)).toISOString(),
    parameters: { width: 1024, height: 1024 },
    outputs: [{ source: { filename: id + '.png' }, thumbUrl: '/thumbs/' + id, take }],
  });
  // Conversation A, the newest: takes 9, 8, 7; B, older: 5 and 4.
  const runs = [
    run('a', 'a9', 30, 9),
    run('a', 'a8', 20, 8),
    run('a', 'a7', 10, 7),
    run('b', 'b5', 5, 5),
    run('b', 'b4', 4, 4),
  ];
  const titles = { a: 'Des phares', b: 'Une forêt' };
  const { ui, $ } = await fixture(t, {
    projects: { p: runs },
    gallery: () => new Response(new Blob(['png'], { type: 'image/png' })),
    describe: record => ({ project: 'P', title: titles[record.conversationId], projectId: 'p', open() {} }),
  });
  const dialog = $('original-dialog'),
    press = key => dialog.listeners.keydown.forEach(fn => fn({ key, target: dialog, preventDefault() {} })),
    bars = () => filOf($),
    lit = () => bars().findIndex(bar => bar.marks.has('is-shown')),
    shown = () => $('original-name').textContent;
  // Opened from a list that has the middle take alone: its square alone, then (0.6.921, his idea of 14/12) the takes of
  // its project as one thread, the conversations one after the other, without their names.
  await ui.viewOutput(runs[1], 0, undefined, { list: () => [runs[1]], at: () => 0 });
  await tick();
  await tick();
  assert.deepEqual(bars().map(bar => bar.attributes['aria-label']), ['Prise 9', 'Prise 8', 'Prise 7', 'Prise 5', 'Prise 4']);
  assert.equal(lit(), 1);
  assert.deepEqual(
    bars().map(bar => [bar.marks.has('is-blurred'), bar.tabIndex]),
    [
      [false, -1],
      [false, 0],
      [false, -1],
      [false, -1],
      [false, -1],
    ],
  );
  assert.equal(bars()[1].attributes['aria-current'], 'true');
  assert.equal($('media-fil-line').style['--fil-at'], '1');
  // Its squares: the thumbnails of the takes.
  assert.equal(bars()[0].children[0].src, '/thumbs/a9');
  // The scene: the take and those beside it, up to two steps, across the conversations of the project (the newest
  // at the left, the older ones at the right); beyond the newest take of all, the end of the thread.
  assert.deepEqual(cardsOf($), { '-2': 'vide', '-1': 'Prise 9', 0: 'Prise 8', 1: 'Prise 7', 2: 'Prise 5' });
  // →: to the older take; past the end of the conversation, to the newest take of the next one, the same fil.
  press('ArrowRight');
  await tick();
  assert.deepEqual([shown(), lit()], ['Prise 7', 2]);
  press('ArrowRight');
  await tick();
  assert.deepEqual([shown(), lit(), bars().length], ['Prise 5', 3, 5]);
  // The last of all: at its right, an empty card; → does nothing more but bump (a click on the card never closes the
  // window, nor goes anywhere).
  press('ArrowRight');
  await tick();
  assert.equal(shown(), 'Prise 4');
  assert.deepEqual(cardsOf($), { '-2': 'Prise 7', '-1': 'Prise 5', 0: 'Prise 4', 1: 'vide' });
  press('ArrowRight');
  await tick();
  assert.equal(shown(), 'Prise 4');
  const empty = $('media-rail').children.find(card => card.marks.has('is-empty'));
  assert.equal(partOf(empty, 'take-card-hit').disabled, true);
  for (const name of ['pointerdown', 'click'])
    dialog.listeners[name].forEach(fn => fn({ clientX: 10, clientY: 10, target: empty, detail: 1 }));
  assert.equal(dialog.open, true);
  // The card at the left pressed: it comes to the front.
  const left = $('media-rail').children.find(card => card.dataset.place === '-1');
  partOf(left, 'take-card-hit').onclick();
  await tick();
  assert.equal(shown(), 'Prise 5');
  press('ArrowRight');
  await tick();
  // ‹ back across the conversations: the oldest take of the newer one.
  press('ArrowLeft');
  press('ArrowLeft');
  await tick();
  assert.equal(shown(), 'Prise 7');
  // A square pressed opens its take, in another conversation too.
  bars()[0].onclick();
  await tick();
  assert.equal(shown(), 'Prise 9');
  bars()[4].onclick();
  await tick();
  assert.equal(shown(), 'Prise 4');
  // A click beside the window closes it.
  for (const name of ['pointerdown', 'click'])
    dialog.listeners[name].forEach(fn => fn({ clientX: 10, clientY: 10, target: $('media-box'), detail: 1 }));
  assert.equal(dialog.open, false);
});

test('(0.6.921) the thread the page gives (the Archives: their sheet as filtered): across projects, within a filter; a take out of it, its project', async t => {
  const run = (projectId, conversationId, id, minute, take) => ({
    id,
    projectId,
    conversationId,
    workflowName: 'Krea 2',
    prompt: 'Prise ' + take,
    createdAt: new Date(Date.UTC(2026, 11, 5, 10, minute)).toISOString(),
    parameters: { width: 1024, height: 1024 },
    outputs: [{ source: { filename: id + '.png' }, take }],
  });
  // Two projects; the sheet of the Archives shows three takes of them (the others filtered out), the newest first.
  const p1 = [run('p1', 'a', 'a9', 30, 9), run('p1', 'a', 'a8', 20, 8)],
    p2 = [run('p2', 'b', 'b5', 25, 5), run('p2', 'b', 'b4', 4, 4)],
    sheet = [p1[0], p2[0], p1[1]];
  const { ui, $ } = await fixture(t, {
    projects: { p1, p2 },
    gallery: () => new Response(new Blob(['png'], { type: 'image/png' })),
    describe: record => ({ project: record.projectId, title: record.conversationId, projectId: record.projectId, open() {} }),
  });
  const dialog = $('original-dialog'),
    press = key => dialog.listeners.keydown.forEach(fn => fn({ key, target: dialog, preventDefault() {} })),
    bars = () => filOf($).map(bar => bar.attributes['aria-label']),
    shown = () => $('original-name').textContent,
    context = { list: () => sheet, at: () => 0, thread: () => sheet };
  await ui.viewOutput(p2[0], 0, undefined, context);
  await tick();
  await tick();
  // Its fil and its scene: the sheet itself, across the projects, without b4 that the filters left out.
  assert.deepEqual([bars(), shown()], [['Prise 9', 'Prise 5', 'Prise 8'], 'Prise 5']);
  assert.deepEqual(cardsOf($), { '-2': 'vide', '-1': 'Prise 9', 0: 'Prise 5', 1: 'Prise 8', 2: 'vide' });
  press('ArrowRight');
  await tick();
  assert.equal(shown(), 'Prise 8');
  press('ArrowRight');
  await tick();
  assert.equal(shown(), 'Prise 8', 'the end of the sheet: the end of the thread');
  // A take out of it (« Vient de », a sheet of a character): the thread of its project.
  await ui.viewOutput(p2[1], 0, undefined, context);
  await tick();
  await tick();
  assert.deepEqual([bars(), shown()], [['Prise 5', 'Prise 4'], 'Prise 4']);
  await tick();
  dialog.listeners.keydown.forEach(fn => fn({ key: 'Escape', target: dialog, preventDefault() {} }));
});

test('(0.6.919) the wheel: a take a notch, at once, three notches three takes; a touchpad, a take each 100 px', async t => {
  // One conversation, takes 8 (the newest, at the left) to 1.
  const runs = Array.from({ length: 8 }, (_, at) => ({
    id: 'w' + at,
    conversationId: 'c',
    workflowName: 'Krea 2',
    prompt: 'Prise ' + (8 - at),
    createdAt: new Date(Date.UTC(2026, 11, 5, 10, 8 - at)).toISOString(),
    parameters: { width: 1024, height: 1024 },
    outputs: [{ source: { filename: 'w' + at + '.png' }, take: 8 - at }],
  }));
  const { ui, $ } = await fixture(t, {
    projects: { inbox: runs },
    gallery: () => new Response(new Blob(['png'], { type: 'image/png' })),
  });
  const dialog = $('original-dialog'),
    shown = () => $('original-name').textContent;
  let time = 0;
  const wheel = (deltaY, wheelDeltaY, pause = 16) =>
    dialog.listeners.wheel.forEach(fn => fn({ target: dialog, deltaY, deltaMode: 0, wheelDeltaY, timeStamp: (time += pause), preventDefault() {} }));
  await ui.viewOutput(runs[3], 0);
  await tick();
  assert.equal(shown(), 'Prise 5');
  // A mouse (its wheelDelta in whole 120s): three notches up in a row, three takes to the right, at once.
  for (let n = 0; n < 3; n++) wheel(-100, 120);
  assert.equal(shown(), 'Prise 2');
  // A notch back: a take back (what was turned before does not carry it on).
  wheel(100, -120);
  assert.equal(shown(), 'Prise 3');
  // Three notches in one event, two takes left: as far as the thread goes.
  wheel(-300, 360);
  assert.equal(shown(), 'Prise 1');
  // A touchpad (fine steps): a take each 100 px…
  for (let n = 0; n < 3; n++) wheel(30, -36);
  assert.equal(shown(), 'Prise 1');
  wheel(30, -36);
  assert.equal(shown(), 'Prise 2');
  // …counted from naught when it turns back, or after a pause of 200 ms.
  for (let n = 0; n < 3; n++) wheel(-30, 36);
  assert.equal(shown(), 'Prise 2');
  wheel(-30, 36, 300);
  assert.equal(shown(), 'Prise 2');
  for (let n = 0; n < 3; n++) wheel(-30, 36);
  assert.equal(shown(), 'Prise 1');
  await tick();
  dialog.listeners.keydown.forEach(fn => fn({ key: 'Escape', target: dialog, preventDefault() {} }));
  assert.equal(dialog.open, false);
});

test('Échap ferme d’abord le panneau d’infos, puis la vue', async t => {
  const run = {
    id: 'e1',
    conversationId: 'c',
    workflowName: 'Krea 2',
    prompt: 'Une planche',
    createdAt: new Date(Date.UTC(2026, 11, 5)).toISOString(),
    parameters: {},
    outputs: [{ source: { filename: 'e1.png' }, take: 1 }],
  };
  const { ui, $ } = await fixture(t, {
    projects: { inbox: [run] },
    gallery: () => new Response(new Blob(['png'], { type: 'image/png' })),
  });
  const dialog = $('original-dialog'),
    press = key => dialog.listeners.keydown.forEach(fn => fn({ key, target: dialog, preventDefault() {} })),
    etat = () => [dialog.open, $('media-panel').classList.contains('is-open')];
  await ui.viewOutput(run, 0);
  await tick();
  press('i');
  assert.deepEqual(etat(), [true, true]);
  press('Escape');
  assert.deepEqual(etat(), [true, false]);
  press('Escape');
  assert.equal(dialog.open, false);
  // Le même, le clavier à côté de la vue (app.js).
  await ui.viewOutput(run, 0);
  await tick();
  press('i');
  ui.reculerDeLaVue();
  assert.deepEqual(etat(), [true, false]);
  ui.reculerDeLaVue();
  assert.equal(dialog.open, false);
});

test('(0.6.913) a conversation of 400 takes: nine squares at most in the page, the same ones kept from one to the next', async t => {
  const runs = Array.from({ length: 400 }, (_, at) => ({
    id: 'r' + at,
    conversationId: 'big',
    workflowName: 'Krea 2',
    prompt: 'Planche ' + at,
    createdAt: new Date(Date.UTC(2026, 11, 5, 0, 0, 400 - at)).toISOString(),
    parameters: {},
    outputs: [{ source: { filename: at + '.png' }, take: 400 - at }],
  }));
  const { ui, $ } = await fixture(t, {
    projects: { inbox: runs },
    gallery: () => new Response(new Blob(['png'], { type: 'image/png' })),
  });
  await ui.viewOutput(runs[199], 0, new Blob(['x'], { type: 'image/png' }));
  await tick();
  await tick();
  const names = () => filOf($).map(item => item.attributes['aria-label']);
  assert.deepEqual(names(), ['Prise 205', 'Prise 204', 'Prise 203', 'Prise 202', 'Prise 201', 'Prise 200', 'Prise 199', 'Prise 198', 'Prise 197']);
  assert.deepEqual(filOf($).map(item => item.marks.has('is-blurred')), [true, false, false, false, false, false, false, false, true]);
  assert.equal($('media-fil-line').style['--fil-at'], '4');
  const kept = filOf($)[2];
  // One more to the right: the fil goes by one, the squares that stay are the same elements.
  const right = { key: 'ArrowRight', target: $('original-dialog'), preventDefault() {} };
  $('original-dialog').listeners.keydown.forEach(fn => fn(right));
  await tick();
  assert.equal(names().length, 9);
  assert.equal(names()[4], 'Prise 200');
  assert.equal(filOf($).find(item => item.attributes['aria-label'] === 'Prise 203'), kept);
  $('original-dialog').close();
});

test('(0.6.611) « Vient de »: a small picture each with its number and its role', async t => {
  // A take made from a start image, an end image and three subjects: five pieces that go to the line; each opens its
  // take. One that is not among those shown is read from its conversation, once.
  const read = [];
  const made = (n, conversationId = 'conversation') => ({
    id: 'take-' + n,
    conversationId,
    workflowName: 'Krea 2',
    prompt: 'Prise ' + n,
    parameters: {},
    outputs: [{ source: { filename: n + '.png' }, thumbUrl: '/thumb/' + n, take: n }],
  });
  const { ui, $ } = await fixture(t, {
    gallery: route => {
      read.push(route);
      const runs = [made(4, 'elsewhere'), made(5, 'elsewhere')];
      return route.includes('?') ? Response.json({ runs }) : new Response('png');
    },
  });
  const from = (role, n, conversation) => ({
      role,
      output_id: 'take-' + n,
      ...(conversation ? { output_conversation: conversation } : {}),
    }),
    shown = {
      id: 'shown',
      conversationId: 'conversation',
      mediaType: 'video',
      workflowName: 'LTX 2.5',
      prompt: 'Un phare',
      createdAt: '2026-12-05T10:00:00Z',
      parameters: {
        seed: 7,
        width: 1344,
        height: 768,
        references: [
          from('start_image', 1),
          from('end_image', 2),
          from('msr_image', 3),
          from('msr_image', 4, 'elsewhere'),
          from('msr_image', 5, 'elsewhere'),
        ],
      },
      outputs: [{ source: { filename: 'clip.mp4', subfolder: 'video' }, originalUrl: '/clip.mp4', take: 9 }],
    },
    list = [shown, made(1), made(2), made(3)];
  await ui.viewOutput(shown, 0, undefined, { list: () => list, at: () => 0 });
  for (let n = 0; n < 4; n++) await tick();
  // (0.6.915) The chain: what it comes from at the left, one under the other, its picture, its number, its role.
  const chips = chainOf($).from;
  assert.deepEqual(
    chips.map(chip => [chip.children[0].src, sayLink(chip), chip.disabled]),
    [
      ['/thumb/1', '1 · Image de début', false],
      ['/thumb/2', '2 · Image de fin', false],
      ['/thumb/3', '3 · Sujet', false],
      ['/thumb/4', '4 · Sujet', false],
      ['/thumb/5', '5 · Sujet', false],
    ],
  );
  assert.deepEqual(
    [chips[0].title, chips[0].attributes['aria-label']],
    ['Aller à la prise 1', 'Aller à la prise 1 (Image de début)'],
  );
  // In the middle, « Cette prise »; nothing at the right, it gave none.
  assert.deepEqual([sayLink(chainOf($).here), chainOf($).given], ['9 · Cette prise', []]);
  // Read once, for the two subjects of the other conversation.
  assert.deepEqual(read.filter(route => route.startsWith('gallery/elsewhere?')), ['gallery/elsewhere?images=0']);
  // A click opens the take of the piece: the subject of the other conversation, its own window.
  chips[3].onclick();
  await tick();
  assert.equal(numberOf($), 'pl-image 4');
  $('original-dialog').close();
});

test('(0.6.611) the words of what a take was made from: « Sujet », never « Référence » (0.6.190)', async t => {
  const { ui, $ } = await fixture(t);
  const made = (n, mediaType = 'image') => ({
    id: 'take-' + n,
    conversationId: 'conversation',
    mediaType,
    workflowName: 'Krea 2',
    prompt: 'Prise ' + n,
    parameters: {},
    outputs: [{ source: { filename: n + '.png' }, take: n }],
  });
  const list = [made(1), made(2), made(3), made(5, 'video')];
  const open = async (workflowName, references, mediaType = 'video', pipeline = '') => {
    const shown = {
      id: 'shown',
      conversationId: 'conversation',
      mediaType,
      workflowName,
      prompt: 'Un phare',
      createdAt: '2026-11-21T10:00:00Z',
      parameters: { seed: 7, width: 1344, height: 768, references, pipeline },
      outputs: [
        mediaType === 'video'
          ? { source: { filename: 'clip.mp4', subfolder: 'video' }, originalUrl: '/clip.mp4', take: 9 }
          : { source: { filename: 'image.png' }, analysisDataUrl: 'data:image/png;base64,AA==', take: 9 },
      ],
    };
    const blob = new Blob(['x'], { type: 'image/png' });
    await ui.viewOutput(shown, 0, blob, { list: () => [shown, ...list], at: () => 0 });
    return chainOf($).from.map(chip => `${chip.children.at(-1).textContent} ${chip.children[1].textContent}`);
  };
  const from = (role, n) => ({ role, output_id: 'take-' + n });
  let pieces = await open('LTX 2.5', [from('start_image', 1), from('msr_image', 2)]);
  assert.deepEqual(pieces, ['Image de début 1', 'Sujet 2']);
  pieces = await open('MiniMax H3 Omni', [from('reference_image', 2), from('reference_image', 3)]);
  assert.deepEqual(pieces, ['Sujet 2', 'Sujet 3']);
  pieces = await open('Wan 2.1 SCAIL-2', [from('driving_video', 5), from('reference_image', 2)], 'video', 'wan_scail2');
  assert.deepEqual(pieces, ['Vidéo suivie 5', 'Personnage 2']);
  // (0.6.612) The image Qwen-Image-Edit modifies, and the others it is given.
  pieces = await open(
    'Qwen-Image-Edit',
    [from('edit_image', 1), from('reference_image', 2)],
    'image',
    'qwen_image_edit',
  );
  assert.deepEqual(pieces, ['Image modifiée 1', 'Image de référence 2']);
  assert.deepEqual(await open('Krea 2', [from('img2img', 3)], 'image'), ['Image modifiée 3']);
  assert.deepEqual(await open('Upscale SeedVR2', [from('source_image', 1)], 'image', 'seedvr2'), ['Image agrandie 1']);
  assert.deepEqual(await open('Interpoler', [from('source_video', 5)], 'video', 'rife'), ['Vidéo de départ 5']);
  assert.deepEqual(await open('Autre', [from('mask_image', 1)], 'image'), ['Entrée 1']);
  $('original-dialog').close();
});

test('(0.6.611) a clip: its length, at its format; (0.6.913) its reading at the foot of the box, the full screen too', async t => {
  const { ui, $ } = await fixture(t);
  const take = parameters => ({
    id: 'run',
    conversationId: 'conversation',
    mediaType: 'video',
    workflowName: 'LTX 2.5',
    prompt: 'Un escalier au-dessus des nuages',
    createdAt: '2026-11-18T18:12:00Z',
    parameters: {
      ...{ seed: 7, width: 1088, height: 1920, frames: 593, fps: 24, pipeline: 'ltx25', stage: 'final', audio: true },
      ...parameters,
    },
    outputs: [{ source: { filename: 'clip.mp4', subfolder: 'video' }, originalUrl: '/clip.mp4', take: 44 }],
  });
  await ui.viewOutput(take({ generation_time: { total_ms: 125400, prepare_ms: 3100, engine_ms: 122300 } }), 0);
  const meta = linesOf($('media-metadata'));
  assert.deepEqual(Object.keys(meta), ['Modèle', 'Format', 'Durée', 'Date']);
  assert.deepEqual([meta['Format'], meta['Durée']], ['9:16 · 1088 × 1920', '24.71 S']);
  const more = linesOf($('media-more-list'));
  assert.deepEqual(
    [more['Temps de génération'], more['Version'], more['Images par seconde'], more['Son']],
    ['2 min 05 s', 'Vidéo finale', '24', 'Gardé'],
  );
  // At its format in its box (0.6.912: 28 px around it). (0.6.913) Its reading as the maquette has it: ▶, its time
  // (« 00.00 », then « / 24.71 S » in grey), its line, its sound, the full screen.
  const size = $('media-frame').style;
  assert.deepEqual(
    [size['--frame-left'], size['--frame-top'], size['--frame-width'], size['--frame-height']],
    ['402px', '28px', '376px', '664px'],
  );
  const player = $('take-player');
  assert.equal(player.hidden, false);
  const bar = player.children[1];
  assert.deepEqual(
    bar.children.map(item => item.className),
    ['take-player-small', 'take-player-time', 'take-player-seek', 'take-player-sound', 'take-player-whole'],
  );
  assert.deepEqual(
    bar.children[1].children.map(item => [item.className, item.textContent]),
    [
      ['take-player-passed', '00.00'],
      ['take-player-length', ' / 24.71 S'],
    ],
  );
  assert.equal(bar.children.at(-1).attributes['aria-label'], 'Plein écran');
  assert.equal($('original-video').src, '/clip.mp4');
  // A take of before: the engine's time alone was kept, said as such, never as the whole of it.
  await ui.viewOutput(take({ generation_duration_ms: 116300 }), 0);
  assert.equal(linesOf($('media-more-list'))['Temps du moteur'], '1 min 56 s');
  // (0.6.141) A clip continued: « Durée » is that of its file, the clip it continues counted.
  await ui.viewOutput(take({ frames: 241, continuation: { overlapFrames: 9, sourceFrames: 121, newFrames: 232 } }), 0);
  assert.equal(linesOf($('media-metadata'))['Durée'], '14.71 S');
  // Nothing measured: said so.
  await ui.viewOutput(take({}), 0);
  assert.equal(linesOf($('media-more-list'))['Temps de génération'], 'Non mesuré');
  $('original-dialog').close();
  assert.equal(player.hidden, true);
});

test('(0.6.611) a sound: its wave on the scene is a slider; (0.6.913) read by the reading of a clip, not the bar', async t => {
  const { ui, $ } = await fixture(t);
  const sound = {
    id: 'sound',
    conversationId: 'conversation',
    mediaType: 'audio',
    workflowName: 'Bruitages (MOSS-SoundEffect v2)',
    prompt: 'son de mouche',
    createdAt: '2026-12-04T23:01:00Z',
    parameters: { seed: 5, seconds: 10, pipeline: 'moss_sfx', guidance_scale: 4 },
    outputs: [{ source: { filename: 'mouche.wav', subfolder: 'son' }, originalUrl: '/mouche.wav', take: 63 }],
  };
  await ui.viewOutput(sound, 0);
  assert.deepEqual(Object.keys(linesOf($('media-metadata'))), ['Modèle', 'Durée', 'Date']);
  assert.equal(linesOf($('media-metadata'))['Durée'], '10.00 S');
  assert.equal($('media-box').dataset.media, 'audio');
  const wave = $('media-wave');
  assert.deepEqual(
    [wave.hidden, wave.attributes.role, wave.attributes['aria-label']],
    [false, 'slider', 'Position dans le son'],
  );
  assert.equal(wave.children[0].children.length, 150);
  // Read as a clip is, at the foot of its box (its full screen left out by the page); nothing of it in the bar.
  const player = $('take-player');
  assert.deepEqual([player.hidden, player.marks.has('is-audio')], [false, true]);
  assert.equal(player.children[1].children[1].children[1].textContent, ' / 10.00 S');
  assert.equal(
    $('media-take-actions').children.some(item => /media-sound/.test(item.className)),
    false,
  );
  assert.equal(linesOf($('media-more-list'))['Guidage'], '4');
  // Another take: the wave and its reading go.
  await ui.viewOutput({ ...sound, mediaType: 'image', id: 'image' }, 0, new Blob(['x'], { type: 'image/png' }));
  assert.deepEqual([wave.hidden, player.hidden, wave.children.length], [true, true, 0]);
  $('original-dialog').close();
});

test('(0.6.611) the prompt: (0.6.915) longer than 260 characters, folded; short, no button; an object, none', async t => {
  const { ui, $ } = await fixture(t);
  const take = (id, prompt, mediaType = 'image') => ({
    id,
    conversationId: 'conversation',
    mediaType,
    workflowName: 'Krea 2',
    prompt,
    createdAt: '2026-01-02T12:00:00Z',
    parameters: { seed: 1, width: 1024, height: 1024 },
    outputs: [{ source: { filename: id + '.png' }, analysisDataUrl: 'data:image/png;base64,AA==', take: 19 }],
  });
  const more = $('media-prompt-more'),
    row = $('media-prompt-row'),
    blob = () => new Blob(['x'], { type: 'image/png' });
  // A long prompt (the maquette: more than 260 characters): folded, « Tout lire » under it.
  await ui.viewOutput(take('long', 'The clip starts on the supplied vertical view. '.repeat(6)), 0, blob());
  assert.deepEqual([more.hidden, row.marks.has('is-folded')], [false, true]);
  assert.deepEqual([more.attributes['aria-expanded'], more.textContent], ['false', 'Tout lire']);
  // (0.6.919) Pressed, it unrolls at its height (is-moving); another take comes folded at once.
  more.onclick();
  assert.deepEqual([row.marks.has('is-folded'), row.marks.has('is-moving')], [false, true]);
  assert.deepEqual([more.attributes['aria-expanded'], more.textContent], ['true', 'Réduire']);
  // Left open, another take comes folded.
  await ui.viewOutput(take('again', 'Another long one. '.repeat(30)), 0, blob());
  assert.deepEqual([more.attributes['aria-expanded'], row.marks.has('is-folded'), row.marks.has('is-moving')], ['false', true, false]);
  // 260 characters and less: whole, no button.
  await ui.viewOutput(take('short', 'A fox. '.repeat(37)), 0, blob());
  assert.deepEqual([more.hidden, row.marks.has('is-folded')], [true, false]);
  // An object in 3D, an upscale: no block of prompt at all.
  await ui.viewOutput({ ...take('object', 'Objet 3D · #ref18', 'object'), parameters: { detail: 'normal' } }, 0);
  assert.equal(row.hidden, true);
  await ui.viewOutput({ ...take('big', 'Agrandissement · PRISE 3'), parameters: { pipeline: 'seedvr2' } }, 0, blob());
  assert.equal(row.hidden, true);
  $('original-dialog').close();
});

test('(0.6.611) « Plus de détails » in words, model by model: never the JSON, nor the inside of a model', async t => {
  const { ui, $ } = await fixture(t);
  const take = (parameters, mediaType = 'image', prompt = 'Un phare') => ({
    id: 'run',
    conversationId: 'conversation',
    mediaType,
    workflowName: 'X',
    prompt,
    createdAt: '2026-11-21T10:00:00Z',
    parameters: { seed: 7, width: 1024, height: 1024, ...parameters },
    outputs: [{ source: { filename: 'image.png' }, analysisDataUrl: 'data:image/png;base64,AA==', take: 3 }],
  });
  const more = () => linesOf($('media-more-list')),
    blob = () => new Blob(['x'], { type: 'image/png' });
  // Krea 2: « Prompt enrichi » and « Enrichir le prompt » (0.6.198); a denoise only with an image to modify.
  const enriched = { expandPrompt: true, expanded_prompt: 'A white lighthouse at dusk.' };
  await ui.viewOutput(
    take({ pipeline: 'krea2', ...enriched, denoise: 0.6, references: [{ role: 'img2img', output_id: 'x' }] }),
    0,
    blob(),
  );
  let shown = more();
  assert.deepEqual(
    [shown['Prompt enrichi (utilisé pour l’image)'], shown['Enrichir le prompt'], shown['Débruitage']],
    ['A white lighthouse at dusk.', 'Activé', '0,6'],
  );
  const labels = Object.keys(shown);
  assert.ok(!labels.some(label => /amélioré|enhance|Paramètres|Identifiant/i.test(label)), labels.join(' | '));
  await ui.viewOutput(take({ pipeline: 'krea2', expandPrompt: false, denoise: 1 }), 0, blob());
  shown = more();
  assert.deepEqual(
    [shown['Prompt enrichi (utilisé pour l’image)'], shown['Enrichir le prompt'], shown['Débruitage']],
    [undefined, 'Désactivé', undefined],
  );
  // LoRA: one a line, each whole in its bubble.
  const styles = [
    { name: 'styles\\70sSCiFiKrea2Raw.safetensors', strength: 0.8 },
    { name: 'krea2_detail_slider.safetensors', strength: 1 },
  ];
  await ui.viewOutput(take({ pipeline: 'krea2', styles }), 0, blob());
  assert.equal(more()['LoRA'], '70sSCiFiKrea2Raw · 0,8\nkrea2_detail_slider · 1');
  // (0.6.920) Whole in its bubble when it is cut only, as the pointer comes on it.
  const lora = $('media-more-list').children.find(item => item.className === 'media-lines'),
    [first, second] = lora.children;
  Object.assign(first, { scrollWidth: 300, clientWidth: 120 });
  Object.assign(second, { scrollWidth: 120, clientWidth: 120 });
  for (const one of [first, second]) one.listeners.pointerover.forEach(fn => fn({ target: one }));
  assert.deepEqual([first.title, first.dataset.tip, second.dataset.tip], [undefined, '70sSCiFiKrea2Raw · 0,8', undefined]);
  // (0.6.920) The analysis of the model: its markdown read, in a box of its own.
  await ui.viewOutput({ ...take({ pipeline: 'krea2' }), analysis: { text: 'Un **bon** cadrage.' } }, 0, blob());
  const analysis = $('media-more-list').children.find(item => item.className === 'media-text media-analysis');
  assert.equal(analysis.innerHTML, '<p>Un <strong>bon</strong> cadrage.</p>');
  // TRELLIS.2: its quality, its texture, its steps and its guidance; « Finesse » in the essential.
  const trellis = { pipeline: 'trellis2', quality: 512, texture: 2048, steps: 12, cfg: 7.5, detail: 'max' };
  await ui.viewOutput(take(trellis, 'object'), 0);
  assert.deepEqual(Object.keys(linesOf($('media-metadata'))), ['Modèle', 'Finesse', 'Date']);
  assert.equal(linesOf($('media-metadata'))['Finesse'], 'Maximale');
  shown = more();
  assert.deepEqual(
    [shown['Qualité'], shown['Texture'], shown['Étapes'], shown['Guidage']],
    ['512', '2048 px', '12', '7,5'],
  );
  // (0.6.211) A camera: its line, and the sentence added to the prompt.
  const camera = { move: 'dolly_in', speed: 'slow' };
  await ui.viewOutput(take({ pipeline: 'ltx25', camera, camera_prompt: 'The camera slowly moves in.' }, 'video'), 0);
  shown = more();
  assert.deepEqual(
    [shown['Caméra'], shown['Ajouté au prompt (caméra)']],
    ['Travelling avant, lent', 'The camera slowly moves in.'],
  );
  // (0.6.244) A clip filmed again from another camera.
  const refilm = { camera: { azimuth: 30, elevation: 10, distance: 1 } };
  await ui.viewOutput(take({ pipeline: 'ltx25_refilm', refilm }, 'video'), 0);
  assert.deepEqual([more()['Angle changé'], 'Ajouté au prompt (caméra)' in more()], ['Fixe, 30° · 10°', false]);
  $('original-dialog').close();
});

// (0.6.477, B32, B33) Its caption, each of its boxes under « Plus de détails », its eye.
test('(0.6.477) the window of a take made with boxes: its caption, its boxes in words, its eye', async t => {
  const { ui, $ } = await fixture(t);
  const { layoutBoxes, layoutPrompt } = await import('../public/layout-boxes.mjs');
  const title = { label: 'text', caption: 'Large dark-blue uppercase title.', text: 'EXPLORE' },
    boxes = layoutBoxes([
      { x: 0.25, y: 0.0625, w: 0.5, h: 0.125, ...title },
      { x: 0.3125, y: 0.3125, w: 0.375, h: 0.5, caption: 'A flat blue mountain illustration.' },
      { x: 0.0625, y: 0.625, w: 0.125, h: 0.1875, label: 'character', caption: 'A small hiker with a red backpack.' },
    ]);
  const prompt = layoutPrompt('A minimalist travel poster.', boxes, { width: 1024, height: 1024 }),
    record = {
      id: 'run',
      conversationId: 'conversation',
      mediaType: 'image',
      workflowName: 'MOSS Image',
      prompt,
      createdAt: '2026-11-21T14:51:00Z',
      parameters: {
        ...{ seed: 418920355, width: 1024, height: 1024, pipeline: 'moss' },
        replay_args: { prompt, seed: 418920355 },
      },
      outputs: [{ source: { filename: 'moss.png' }, analysisDataUrl: 'data:image/png;base64,AA==', take: 6 }],
    },
    blob = () => new Blob(['x'], { type: 'image/png' });
  await ui.viewOutput(record, 0, blob());
  // Its prompt is its caption, and « Copier » copies it; never the JSON.
  assert.equal($('media-prompt').textContent, 'A minimalist travel poster.');
  // Its boxes under « Plus de détails »: their number, each in words, then their prompt as the model read it.
  const nbsp = String.fromCharCode(0xa0),
    more = linesOf($('media-more-list'));
  assert.equal(more['Boîtes'], '3');
  assert.deepEqual(
    [
      more['Boîte 1 · Texte'],
      more['Boîte 2 · Objet'],
      more['Boîte 3 · Personnage'],
      more['Prompt des boîtes (lu par le modèle)'],
    ],
    [
      `«${nbsp}EXPLORE${nbsp}» · Large dark-blue uppercase title.`,
      'A flat blue mountain illustration.',
      'A small hiker with a red backpack.',
      prompt,
    ],
  );
  // Its eye over the take: pressed, the three boxes in thin lines.
  const eyes = () => $('media-frame').children.filter(child => child.className === 'take-eye' && !child.removed),
    [eye] = eyes();
  assert.equal(eyes().length, 1);
  assert.equal(eye.children.at(-1).attributes['aria-label'], 'Ce que le modèle a reçu');
  // Another take, made without boxes: the eye of this one goes.
  await ui.viewOutput({ ...record, id: 'plain', prompt: 'a cat', parameters: { seed: 1 } }, 0, blob());
  assert.deepEqual([eye.removed, eyes().length, 'Boîtes' in linesOf($('media-more-list'))], [true, 0, false]);
  $('original-dialog').close();
});

test('(0.6.611) an object in 3D: its lines, « Vient de » its image, its tools, its GLB to download', async t => {
  const { ui, $ } = await fixture(t),
    saved = [],
    click = Element.prototype.click;
  // A browser without WebGL 2: the canvas of the viewer gives no context (this document goes with the test).
  globalThis.document.createElement = tag => Object.assign(new Element(tag), { getContext: () => null });
  Element.prototype.click = function () {
    saved.push([this.href, this.download]);
  };
  t.after(() => {
    Element.prototype.click = click;
  });
  const image = {
      id: 'picture',
      conversationId: 'conversation',
      workflowName: 'Krea 2',
      prompt: 'Une lampe',
      parameters: {},
      outputs: [{ source: { filename: 'lampe.png' }, take: 3 }],
    },
    object = {
      id: 'object',
      conversationId: 'conversation',
      mediaType: 'object',
      workflowName: 'TRELLIS',
      prompt: 'Objet 3D · #ref18',
      createdAt: '2026-11-30T10:00:00Z',
      parameters: {
        ...{ seed: 7, detail: 'normal', pipeline: 'trellis' },
        references: [{ role: 'source_image', output_id: 'picture' }],
      },
      outputs: [
        {
          source: { filename: 'lampe.glb', subfolder: 'objet' },
          originalUrl: '/media/generated/lampe.glb',
          pictureUrl: '/media/pictures/lampe',
          thumbUrl: '/media/pictures/lampe',
          take: 4,
        },
      ],
    };
  await ui.viewOutput(object, 0, undefined, { list: () => [object, image], at: () => 0 });
  await tick();
  assert.equal(numberOf($), 'pl-3d 4');
  const rows = linesOf($('media-metadata'));
  assert.deepEqual(Object.keys(rows), ['Modèle', 'Finesse', 'Date']);
  assert.deepEqual([rows['Modèle'], rows['Finesse']], ['TRELLIS', 'Normale']);
  assert.deepEqual(chainOf($).from.map(sayLink), ['3 · Image de départ']);
  assert.equal(chainOf($).here.children[0].className, 'media-chain-picture is-object');
  // No prompt of its own: no block of prompt.
  assert.equal($('media-prompt-row').hidden, true);
  // Its picture shown, never its GLB; this browser cannot turn it: said, the picture stays.
  assert.deepEqual([$('original-image').src, $('original-image').hidden], ['/media/pictures/lampe', false]);
  assert.equal($('media-error').textContent, 'Ce navigateur ne sait pas montrer un objet 3D.');
  // On the take, the round of its loading alone (no word); (0.6.914) Recentrer la vue and Tourner tout seul in the
  // middle of the bar, greyed with why: nothing to turn.
  const tools = $('media-frame').children.find(child => child.className === 'media-object-tools');
  assert.deepEqual(tools.children.map(child => child.className), ['media-object-loading']);
  assert.equal(tools.children[0].attributes['aria-label'], 'Chargement de l’original');
  assert.deepEqual(
    actionsOf($).map(button => [nameOf(button), button.attributes['aria-disabled'], button.title.split('\n')[1]]),
    [
      ['Recentrer la vue', 'true', 'Ce navigateur ne sait pas montrer un objet 3D.'],
      ['Tourner tout seul', 'true', 'Ce navigateur ne sait pas montrer un objet 3D.'],
    ],
  );
  // « Télécharger » gives its GLB, under its name.
  assert.equal($('media-download').disabled, false);
  $('media-download').onclick();
  assert.deepEqual(saved, [['/media/generated/lampe.glb', 'lampe.glb']]);
  $('original-dialog').close();
  assert.equal(tools.removed, true);
});

test('(0.6.598) a take opened: its thumbnail at once, its original once decoded; those beside it ahead', async t => {
  // A browser that decodes when it is told to.
  const decoding = [],
    images = [],
    previous = globalThis.Image,
    revoke = URL.revokeObjectURL,
    revoked = [],
    asked = [];
  globalThis.Image = class {
    constructor() {
      images.push(this);
    }
    decode() {
      return new Promise(resolve =>
        decoding.push(() => {
          Object.assign(this, { naturalWidth: 1024, naturalHeight: 768 });
          resolve();
        }),
      );
    }
  };
  const flush = async () => {
    for (let round = 0; round < 6; round++) {
      while (decoding.length) decoding.shift()();
      await tick();
    }
  };
  URL.revokeObjectURL = url => revoked.push(url);
  t.after(() => {
    globalThis.Image = previous;
    URL.revokeObjectURL = revoke;
  });
  const { ui, $ } = await fixture(t, {
    gallery: (route, options) => {
      if (route.includes('?')) return Response.json({ runs: [] });
      asked.push([route, options?.priority]);
      return new Response(new Blob(['png ' + route], { type: 'image/png' }));
    },
  });
  const take = (id, minute, extra = {}) => ({
      id,
      conversationId: 'c',
      workflowName: 'Krea 2',
      prompt: 'Prise ' + id,
      createdAt: new Date(Date.UTC(2026, 11, 5, 10, minute)).toISOString(),
      parameters: { width: 1024, height: 768 },
      outputs: [{ source: { filename: id + '.png' }, thumbUrl: '/media/thumbs/' + id, take: 1, ...extra }],
    }),
    tinted = { thumbUrl: undefined, colors: ['#101010', '#202020', '#303030', '#404040'] },
    list = [take('a', 3), take('b', 2), take('c', 1, tinted)],
    frame = $('media-frame'),
    image = $('original-image');
  const opening = ui.viewOutput(list[0], 0, undefined, { list: () => list, at: () => 0 });
  await tick();
  // At once, its thumbnail (0.6.912: the picture of its card, under the frame); its original asked first, not shown
  // before it is decoded.
  assert.equal(partOf(hereOf($), 'take-card-still').src, '/media/thumbs/a');
  assert.deepEqual(asked[0], ['gallery/c/a/0', 'high']);
  assert.deepEqual([image.hidden, image.src], [true, undefined]);
  await flush();
  await opening;
  const first = image.src;
  assert.match(first, /^blob:/);
  assert.deepEqual([image.hidden, image.marks.has('is-coming'), $('media-download').disabled], [false, false, false]);
  // Its card shows the original too, once decoded: turned away, it keeps it.
  assert.equal(partOf(hereOf($), 'take-card-still').src, first);
  assert.equal(linesOf($('media-metadata'))['Format'], '4:3 · 1024 × 768');
  // The take beside it, read ahead: its original (asked after the one shown, low); its thumbnail on its card.
  assert.ok(asked.some(([route, priority]) => route === 'gallery/c/b/0' && priority === 'low'), JSON.stringify(asked));
  const beside = $('media-rail').children.find(card => card.dataset.place === '1');
  assert.equal(partOf(beside, 'take-card-still').src, '/media/thumbs/b');
  // →: the original of the next one already there (not asked again), on its card once decoded.
  const before = asked.length,
    dialog = $('original-dialog'),
    press = key => dialog.listeners.keydown.forEach(fn => fn({ key, target: dialog, preventDefault() {} }));
  press('ArrowRight');
  await tick();
  await flush();
  assert.match(partOf(hereOf($), 'take-card-still').src, /^blob:/);
  assert.match(image.src, /^blob:/);
  assert.equal(asked.filter(([route]) => route === 'gallery/c/b/0').length, 1);
  // ←: the original of the first, kept, not read again.
  press('ArrowLeft');
  await flush();
  assert.deepEqual([image.src, asked.filter(([route]) => route === 'gallery/c/a/0').length], [first, 1]);
  assert.ok(asked.length >= before);
  // A take without a thumbnail, opened anew (nothing of it read ahead): the gradient of its colors while it comes.
  $('original-dialog').close();
  const opened = ui.viewOutput(list[2], 0, undefined, { list: () => list, at: () => 2 });
  await tick();
  assert.deepEqual([frame.marks.has('is-tinted'), partOf(hereOf($), 'take-card-still').hidden], [true, true]);
  assert.deepEqual([1, 2, 3, 4].map(at => frame.style['--tint-' + at]), ['#101010', '#202020', '#303030', '#404040']);
  await flush();
  await opened;
  // A clip: its thumbnail as its poster.
  const clip = {
    ...take('v', 0),
    mediaType: 'video',
    outputs: [{ source: { filename: 'v.mp4' }, originalUrl: '/v.mp4', thumbUrl: '/media/thumbs/v', take: 2 }],
  };
  await ui.viewOutput(clip, 0);
  assert.equal($('original-video').poster, '/media/thumbs/v');
  assert.equal(frame.marks.has('is-tinted'), false);
  // Closed: the originals kept are given up.
  $('original-dialog').close();
  assert.ok(revoked.includes(first));
});

test('the file of a take: « PNG », its place in its bubble; downloaded under its name alone', async t => {
  const { ui, $ } = await fixture(t),
    take = source => ({
      id: 'run',
      conversationId: 'conversation',
      workflowName: 'Workflow',
      prompt: 'Prompt',
      parameters: {},
      outputs: [{ source, width: 1024, height: 1024 }],
    }),
    file = () => $('media-more-list').children.find(item => item.dataset.line === 'file'),
    saved = [],
    click = Element.prototype.click;
  // The link « Télécharger » makes and clicks: the name it gives the file.
  Element.prototype.click = function () {
    saved.push(this.download);
  };
  t.after(() => {
    Element.prototype.click = click;
  });
  const png = new Blob(['x'], { type: 'image/png' });
  await ui.viewOutput(take({ filename: 'Moodix_00012_.png', subfolder: 'image' }), 0, png);
  assert.deepEqual([file().textContent, file().title], ['PNG · 1 Ko', 'image/Moodix_00012_.png']);
  $('media-download').onclick();
  assert.deepEqual(saved, ['Moodix_00012_.png']);
  // A folder written as the disk writes it: one forward slash all the same.
  await ui.viewOutput(take({ filename: 'clip.png', subfolder: 'video\\' }), 0, new Blob(['x'], { type: 'image/png' }));
  assert.equal(file().title, 'video/clip.png');
  // A take of before the sub-folders: its name alone.
  for (const source of [{ filename: 'ancien.png', subfolder: '' }, { filename: 'ancien.png' }]) {
    await ui.viewOutput(take(source), 0, new Blob(['x'], { type: 'image/png' }));
    assert.equal(file().title, 'ancien.png');
  }
  $('original-dialog').close();
});

test('chat details reuse the displayed original blob and persisted original dimensions', async t => {
  const { ui, $, calls } = await fixture(t),
    original = new Blob(['Original'], { type: 'image/png' }),
    record = {
      id: 'run',
      conversationId: 'conversation',
      workflowName: 'Workflow',
      prompt: 'Prompt',
      createdAt: '2026-01-02T12:00:00Z',
      parameters: {},
      outputs: [{ source: { filename: 'original.png' }, width: 1448, height: 1448 }],
    };
  await ui.viewOutput(record, 0, original);
  // Its original was not asked again (only the takes of its conversation, for its bars).
  assert.equal(calls.filter(call => /^gallery\/conversation\/run/.test(call.route)).length, 0);
  assert.equal($('media-download').disabled, false);
  assert.equal(linesOf($('media-metadata'))['Format'], '1:1 · 1448 × 1448');
  assert.equal(await (await fetch($('original-image').src)).text(), 'Original');
  $('original-dialog').close();
});

// ------------------------------------------------------------------ (0.6.612) the bar of the actions
/** The buttons of the bar of the actions, in their order: those of its kind, then Refaire. */
/**
 * (0.6.914) The buttons of the actions of the bar of the window, in the order of the page: Refaire at its left edge,
 * then those of its middle; the name each one says.
 */
const inside = item => [item, ...item.children.flatMap(inside)];
const actionsOf = $ => ['media-bar-start', 'media-bar-middle'].flatMap(id => inside($(id)).filter(item => item.dataset?.action));
const nameOf = button => inside(button).find(item => item.className.includes('media-action-name'))?.textContent;
const native = (id, more = {}) => ({
  id,
  conversationId: 'a',
  provider: 'native',
  workflowName: 'Krea 2',
  prompt: 'Un phare',
  createdAt: '2026-12-05T10:00:00Z',
  parameters: { seed: 1, width: 1024, height: 1024, replay_args: { workflow_id: 'krea2', prompt: 'Un phare' } },
  outputs: [{ source: { filename: id + '.png' }, analysisDataUrl: 'data:image/png;base64,AA==', take: 3 }],
  ...more,
});

test('(0.6.612) the bar of the actions: (0.6.914) icon and name each, Refaire at the left edge; why greyed', async t => {
  const acted = [];
  let held = '';
  const { ui, $, notices } = await fixture(t, {
    verbs: {
      upscale: ['image'],
      interpolate: ['video'],
      extend_video: ['video'],
      refilm_video: [],
      animate: ['image'],
      turn: [],
      engine: {},
    },
    actions: {
      act: (record, index, id) => acted.push([record.id, index, id]),
      held: () => held,
      make: async () => null,
    },
  });
  const blob = () => new Blob(['x'], { type: 'image/png' }),
    bar = $('media-take-actions');
  await ui.viewOutput(native('image'), 0, blob());
  await tick();
  // An image: Refaire at the left edge; in the middle Changer d’angle · Upscale · Animer, a small grey square, then
  // (0.6.843) its role, Personnage · Lieu. Their bubble says their name, and why when greyed.
  let buttons = actionsOf($);
  assert.deepEqual(buttons.map(nameOf), ['Refaire', 'Ouvrir dans le Studio', 'Changer d’angle', 'Upscale', 'Animer', 'Personnage', 'Lieu']);
  assert.deepEqual($('media-bar-start').children.map(item => item.className), ['media-edge is-start', 'media-edge is-start']);
  assert.deepEqual($('media-bar-middle').children.map(item => item.className), ['media-bar-group', 'media-bar-dot', 'media-bar-group']);
  assert.deepEqual(
    buttons.map(button => button.title),
    ['Refaire', 'Ouvrir dans le Studio', 'Changer d’angle\nAucun modèle ne sait montrer une image sous un autre angle.', 'Upscale', 'Animer', 'Personnage', 'Lieu'],
  );
  // Greyed, not hidden: still a button the keys reach, which says why when pressed.
  assert.deepEqual(
    buttons.map(button => button.attributes['aria-disabled']),
    ['false', 'false', 'true', 'false', 'false', 'false', 'false'],
  );
  assert.equal(buttons[2].marks.has('is-off'), true);
  buttons[2].onclick();
  await tick();
  assert.equal($('media-dit').textContent, 'Aucun modèle ne sait montrer une image sous un autre angle.');
  // Upscale opens its page (the Studio): the window gives the take, its output and the action.
  buttons[3].onclick();
  await tick();
  assert.deepEqual(acted, [['image', 0, 'upscale']]);
  // (22/12, maquette) « Ouvrir dans le Studio », à côté de Refaire : la page l'y pose.
  buttons[1].onclick();
  await tick();
  assert.deepEqual(acted.at(-1), ['image', 0, 'studio']);
  // A clip: Refaire, then Prolonger · Changer d’angle · Upscale · Interpoler; no model here to upscale a clip.
  await ui.viewOutput(
    native('clip', {
      mediaType: 'video',
      outputs: [{ source: { filename: 'clip.mp4' }, originalUrl: '/clip.mp4', take: 4 }],
    }),
    0,
  );
  await tick();
  buttons = actionsOf($);
  assert.deepEqual(buttons.map(nameOf), ['Refaire', 'Ouvrir dans le Studio', 'Prolonger', 'Changer d’angle', 'Upscale', 'Interpoler']);
  assert.deepEqual(
    buttons.filter(button => button.attributes['aria-disabled'] === 'true').map(button => button.title.split('\n')[1]),
    ['Aucun modèle ne sait changer l’angle d’une vidéo.', 'Aucun modèle ne sait agrandir une vidéo.'],
  );
  assert.deepEqual([buttons[2].title, buttons[5].title], ['Prolonger', 'Interpoler']);
  // An object in 3D: Refaire, then Recentrer la vue · Tourner tout seul (they were on the object), greyed until it is
  // drawn.
  const object = native('object', { mediaType: 'object', outputs: [{ source: { filename: 'o.glb' }, take: 5 }] });
  await ui.viewOutput(object, 0);
  assert.deepEqual(actionsOf($).map(nameOf), ['Refaire', 'Ouvrir dans le Studio', 'Recentrer la vue', 'Tourner tout seul']);
  // A sound: Refaire and the Studio alone (0.6.913: its time and its ▶ are those of its reading, on its box).
  await ui.viewOutput(
    native('sound', {
      mediaType: 'audio',
      outputs: [{ source: { filename: 's.wav' }, originalUrl: '/s.wav', take: 6 }],
    }),
    0,
  );
  assert.deepEqual([actionsOf($).map(nameOf), $('media-bar-middle').children], [['Refaire', 'Ouvrir dans le Studio'], []]);
  // Refaire greyed with why: a take of before (its settings not all kept), one guided by the maquette of the Studio.
  const again = async record => {
    await ui.viewOutput(record, 0, blob());
    return actionsOf($)[0];
  };
  let remake = await again(native('old', { provider: 'comfyui' }));
  assert.deepEqual(
    [remake.attributes['aria-disabled'], remake.title.split('\n')[1]],
    ['true', 'Cette prise est trop ancienne : ses réglages n’ont pas tous été gardés.'],
  );
  remake = await again(native('guided', { parameters: { ...native('x').parameters, maquette: true } }));
  assert.equal(remake.title.split('\n')[1], 'Refaites-la dans le Studio : le relief qui l’a guidée se dessine là.');
  // Its guide kept with it (22/12): made again with the same movement of the camera.
  remake = await again(native('guided', { parameters: { ...native('x').parameters, maquette: true, guide: 'clip-1' } }));
  assert.equal(remake.attributes['aria-disabled'], 'false');
  // The page busy (an answer of Moodix AI): Animer and Refaire say it; the others open their page as before
  // ((0.6.843) Personnage and Lieu among them: the sheet of the Distribution, in the Studio).
  held = 'Moodix AI répond : attendez la fin de sa réponse.';
  await ui.viewOutput(native('image'), 0, blob());
  buttons = actionsOf($);
  assert.deepEqual(
    buttons.map(button => button.attributes['aria-disabled']),
    ['true', 'false', 'true', 'false', 'true', 'false', 'false'],
  );
  assert.deepEqual(
    [buttons[0], buttons[4]].map(button => button.title),
    ['Refaire\nMoodix AI répond : attendez la fin de sa réponse.', 'Animer\nMoodix AI répond : attendez la fin de sa réponse.'],
  );
  $('original-dialog').close();
});

test('Animer garde la prise intacte et laisse le Studio suivre la vidéo', async t => {
  const run = (id, minute, take) => ({
    ...native(id),
    createdAt: new Date(Date.UTC(2026, 11, 5, 10, minute)).toISOString(),
    outputs: [{ source: { filename: id + '.png' }, thumbUrl: '/thumbs/' + id, take }],
  });
  const runs = [run('a9', 30, 9), run('a8', 20, 8)];
  let finish = null,
    progress = null;
  const asked = [];
  const { ui, $, notices } = await fixture(t, {
    projects: { p: runs },
    gallery: () => new Response(new Blob(['png'], { type: 'image/png' })),
    describe: () => ({ project: 'P', title: 'Des phares', projectId: 'p', open() {} }),
    verbs: { animate: ['image'], upscale: ['image'], turn: ['image'], engine: {} },
    actions: {
      act() {},
      held: () => '',
      make: (kind, record, index, options) => {
        asked.push([kind, record.id, index]);
        progress = options?.onProgress;
        return new Promise(resolve => (finish = resolve));
      },
    },
  });
  const bars = () => filOf($);
  await ui.viewOutput(runs[0], 0, undefined, { list: () => runs, at: () => 0 });
  await tick();
  await tick();
  assert.deepEqual(bars().map(item => item.attributes['aria-label']), ['Prise 9', 'Prise 8']);
  const animate = actionsOf($).find(button => button.dataset.action === 'animate');
  animate.onclick();
  await tick();
  assert.deepEqual(asked, [['animate', 'a9', 0]]);
  assert.equal(progress, undefined, 'la fenêtre ne reçoit aucun aperçu de la vidéo');
  assert.equal(animate.marks.has('is-making'), false);
  assert.deepEqual(bars().map(item => item.attributes['aria-label']), ['Prise 9', 'Prise 8']);
  assert.equal($('media-zone').children.some(item => item.className === 'media-live'), false);
  assert.equal(chainOf($).given.length, 0);
  finish({ ...run('a10', 40, 10), mediaType: 'video' });
  await tick();
  assert.match(numberOf($), /9$/);
  assert.deepEqual(notices, []);
  $('original-dialog').close();
});

test('(0.6.612) Refaire from the window: its round fills, its take heads the fil in Flux, then its place', async t => {
  const run = (id, minute, take) => ({
    ...native(id),
    createdAt: new Date(Date.UTC(2026, 11, 5, 10, minute)).toISOString(),
    outputs: [{ source: { filename: id + '.png' }, thumbUrl: '/thumbs/' + id, take }],
  });
  const runs = [run('a9', 30, 9), run('a8', 20, 8)];
  let finish = null,
    progress = null;
  const asked = [];
  const { ui, $, notices } = await fixture(t, {
    projects: { p: runs },
    gallery: () => new Response(new Blob(['png'], { type: 'image/png' })),
    describe: () => ({ project: 'P', title: 'Des phares', projectId: 'p', open() {} }),
    verbs: { animate: ['image'], upscale: ['image'], turn: ['image'], engine: {} },
    actions: {
      act() {},
      held: () => '',
      make: (kind, record, index, options) => {
        asked.push([kind, record.id, index]);
        progress = options.onProgress;
        return new Promise(resolve => (finish = resolve));
      },
    },
  });
  const bars = () => filOf($),
    bar = $('media-take-actions');
  await ui.viewOutput(runs[0], 0, undefined, { list: () => runs, at: () => 0 });
  await tick();
  await tick();
  assert.deepEqual(bars().map(item => item.attributes['aria-label']), ['Prise 9', 'Prise 8']);
  const remake = actionsOf($)[0];
  remake.onclick();
  await tick();
  assert.deepEqual(asked, [['remake', 'a9', 0]]);
  // Its button: the round that fills in the place of its icon, busy; Animer waits meanwhile, and says why.
  assert.deepEqual(
    [remake.marks.has('is-making'), remake.attributes['aria-busy'], remake.title],
    [true, 'true', 'Nouvelle prise en cours'],
  );
  assert.equal(remake.children[0].children[0].className, 'media-ring');
  const animate = actionsOf($).find(button => button.dataset.action === 'animate');
  assert.deepEqual(
    [animate.attributes['aria-disabled'], animate.title.split('\n')[1]],
    ['true', 'Attendez la fin de la génération en cours.'],
  );
  progress('Génération…', 0.5);
  // Its take at the head of the fil, in the colours of Flux; ← does not go to it, a press says it is coming.
  assert.deepEqual(bars().map(item => item.attributes['aria-label']), ['Prise en cours', 'Prise 9', 'Prise 8']);
  assert.equal(bars()[0].marks.has('is-making'), true);
  assert.equal(bars()[1].marks.has('is-shown'), true);
  assert.equal(cardsOf($)['-1'], 'vide');
  // (16/12) Carried to it as it begins: its step over what it has so far; the square of the image comes back to it, its
  // own goes there again.
  const live = () => $('media-zone').children.find(item => item.className === 'media-live');
  assert.deepEqual([live().hidden, live().children.at(-1).textContent], [false, 'Génération… · 50 %']);
  bars()[1].onclick();
  assert.equal(live().hidden, true);
  bars()[0].onclick();
  assert.equal(live().hidden, false);
  remake.onclick();
  await tick();
  assert.equal($('media-dit').textContent, 'Nouvelle prise en cours.');
  assert.equal(asked.length, 1, 'one making at a time');
  // (0.6.613) What it gave: the take being made, in the colours of Flux, at the right of the chain.
  const given = () => chainOf($).given;
  assert.deepEqual(given().map(chip => chip.attributes['aria-label']), ['Prise en cours (Refaite)']);
  assert.equal(given()[0].className, 'media-chain-item is-making');
  // Made: listed again, the new take in the place of its square; the button as it was.
  runs.unshift({
    ...run('a10', 40, 10),
    mediaType: 'image',
    parameters: { ...native('a10').parameters, references: [{ role: 'start_image', output_id: 'a9' }] },
  });
  finish(runs[0]);
  await tick();
  await tick();
  await tick();
  assert.deepEqual(bars().map(item => item.attributes['aria-label']), ['Prise 10', 'Prise 9', 'Prise 8']);
  // The take made is the one shown: carried to it, its image was still looked at.
  assert.equal(bars()[0].marks.has('is-shown'), true);
  assert.match(numberOf($), /10$/);
  $('original-dialog').close();
});

test('(0.6.612) Refaire from the window, and a refusal said in the bubble of the page', async t => {
  const asked = [];
  let refusal = null;
  const { ui, $, notices } = await fixture(t, {
    verbs: { upscale: [], animate: [], turn: [], engine: {} },
    actions: {
      act() {},
      held: () => '',
      make: async (kind, record, index) => {
        asked.push([kind, record.id, index]);
        if (refusal) throw new Error(refusal);
        return null;
      },
    },
  });
  const record = native('image', {
    outputs: [{ source: { filename: 'a.png' }, take: 3 }, { source: { filename: 'b.png' }, take: 4 }],
  });
  await ui.viewOutput(record, 1, new Blob(['x'], { type: 'image/png' }));
  const remake = () => actionsOf($)[0];
  remake().onclick();
  await tick();
  await tick();
  assert.deepEqual(asked, [['remake', 'image', 1]]);
  // Nothing made (stopped): the button as it was, nothing said.
  assert.deepEqual([remake().marks.has('is-making'), notices.length], [false, 0]);
  refusal = 'Krea 2 n’est plus là : cette prise ne peut pas être refaite.';
  remake().onclick();
  await tick();
  await tick();
  assert.equal($('media-dit').textContent, refusal);
  $('original-dialog').close();
});

// ------------------------------------------------------------------ (0.6.613) lineage, marks, looking closer
test('(0.6.613) what a take gave: by the role it played in each take made from it, the oldest first', () => {
  const take = (id, minute, parameters = {}, more = {}) => ({
    id,
    conversationId: 'a',
    createdAt: new Date(Date.UTC(2026, 11, 5, 10, minute)).toISOString(),
    parameters,
    outputs: [{ source: { filename: id }, take: minute }],
    ...more,
  });
  const image = take('img', 1),
    from = (role, more = {}) => ({ references: [{ role, output_id: 'img', ...more }] });
  const runs = [
    take('suite', 9, { pipeline: 'ltx25', ...from('start_image') }, { mediaType: 'video' }),
    take('big', 3, { pipeline: 'seedvr2', ...from('source_image') }),
    take('object', 4, { pipeline: 'trellis2', ...from('source_image') }, { mediaType: 'object' }),
    take('turned', 5, { pipeline: 'qwen_image_edit', ...from('edit_image') }),
    take('again', 6, { remade_from: { output_id: 'img' } }),
    // Its second output, another conversation's take of the same name, a take of the user's project: none of it.
    take('second', 7, from('img2img', { output_index: 1 })),
    take('elsewhere', 8, from('img2img', { output_conversation: 'b' })),
    { ...take('gone', 2, from('img2img')), outputs: [{ removed: true }] },
    image,
  ];
  assert.deepEqual(
    childrenOf(runs, image, 0).map(item => [item.take, item.role]),
    [
      [3, 'Upscale'],
      [4, 'Objet 3D'],
      [5, 'Modifiée'],
      [6, 'Refaite'],
      [9, 'Animée'],
    ],
  );
  // A clip of another conversation that names this one's take: given too.
  const there = {
    ...take('there', 10, from('end_image', { output_conversation: 'a' }), { mediaType: 'video' }),
    conversationId: 'b',
  };
  assert.deepEqual(childrenOf([there], image).map(item => item.role), ['Vidéo']);
  // The words of each role (plan § 6).
  const word = (role, pipeline, mediaType) => givenWord(role, { mediaType, parameters: { pipeline } });
  assert.deepEqual(
    [
      word('source_video', 'ltx25', 'video'),
      word('source_video', 'rife', 'video'),
      word('source_video', 'realesrgan_video', 'video'),
      word('msr_image', 'ltx25', 'video'),
      word('reference_image', 'wan_scail2', 'video'),
      word('driving_video', 'wan_scail2', 'video'),
      word('refilm_source', 'ltx25_refilm', 'video'),
      word('reference_image', 'qwen_image_edit'),
    ],
    ['Suite', 'Interpolée', 'Upscale', 'Sujet', 'Personnage', 'Personnage remplacé', 'Angle changé', 'Référence'],
  );
});

test('(0.6.613) « Vient de » and « A donné » in the panel; the draft, the take made again, « #ref3 »', async t => {
  const made = (id, minute, take, { mediaType, parameters = {} } = {}) => ({
    id,
    conversationId: 'a',
    ...(mediaType ? { mediaType } : {}),
    provider: 'native',
    workflowName: 'Krea 2',
    prompt: 'Prise ' + take,
    createdAt: new Date(Date.UTC(2026, 11, 5, 10, minute)).toISOString(),
    parameters: { width: 1024, height: 1024, ...parameters },
    outputs: [{ source: { filename: id + '.png' }, thumbUrl: '/thumbs/' + id, take }],
  });
  const runs = [
    made('img', 1, 1),
    made('clip', 2, 2, {
      mediaType: 'video',
      parameters: { pipeline: 'ltx25', references: [{ role: 'start_image', output_id: 'img' }] },
    }),
    made('big', 3, 3, {
      parameters: { pipeline: 'seedvr2', references: [{ role: 'source_image', output_id: 'img' }] },
    }),
    made('again', 4, 4, { parameters: { remade_from: { output_id: 'img' } } }),
    made('final', 5, 5, { mediaType: 'video', parameters: { reused_from: 'clip' } }),
    made('ref', 6, 6, { parameters: { references: [{ role: 'img2img', resource_id: 'one' }] } }),
  ];
  const { ui, $ } = await fixture(t, {
    projects: { p: runs },
    gallery: () => new Response(new Blob(['png'], { type: 'image/png' })),
    describe: () => ({ project: 'P', title: 'Des phares', projectId: 'p', open() {} }),
  });
  // (0.6.915) The chain: what it comes from (« D’un prompt seul » when nothing), what it gave.
  const rows = () => {
    const { from, given } = chainOf($);
    return { from: from.map(sayLink), given: given.map(sayLink) };
  };
  const open = async run => {
    await ui.viewOutput(run, 0, new Blob(['x'], { type: 'image/png' }), { list: () => runs, at: () => 0 });
    await tick();
    await tick();
    return rows();
  };
  assert.deepEqual(await open(runs[0]), {
    from: ['D’un prompt seul'],
    given: ['2 · Animée', '3 · Upscale', '4 · Refaite'],
  });
  // A picture opens its take: the clip, made from the image, made final since.
  chainOf($).given[0].onclick();
  await tick();
  await tick();
  assert.deepEqual(rows(), { from: ['1 · Image de début'], given: ['5 · Version finale'] });
  assert.deepEqual(await open(runs[4]), { from: ['2 · Brouillon'], given: [] });
  assert.deepEqual(await open(runs[3]), { from: ['1 · Refaite'], given: [] });
  // A reference of the project: its name and its picture, nothing to open.
  assert.deepEqual(await open(runs[5]), { from: ['#ref3 · Image modifiée'], given: [] });
  const chip = chainOf($).from[0];
  assert.deepEqual([chip.disabled, chip.children[0].src, chip.title], [true, '/preview', 'Image modifiée · #ref3']);
  $('original-dialog').close();
});

test('(0.6.613) the star, « J’aime » and « Je n’aime pas »: kept with the take, put back when refused', async t => {
  const asked = [];
  let refuse = false;
  const { ui, $, notices } = await fixture(t, {
    gallery: async (route, options, body) => {
      if (route !== 'gallery/mark') return new Response(new Blob(['png'], { type: 'image/png' }));
      asked.push(body);
      if (refuse) throw new Error('Attendez la fin de l’opération en cours.');
      return Response.json({});
    },
  });
  const blob = () => new Blob(['x'], { type: 'image/png' }),
    take = native('image');
  await ui.viewOutput(take, 0, blob());
  const star = $('media-favorite'),
    like = $('media-like'),
    dislike = $('media-dislike'),
    pressed = () => [star, like, dislike].map(button => button.attributes['aria-pressed']);
  assert.deepEqual(pressed(), ['false', 'false', 'false']);
  star.onclick();
  await tick();
  assert.deepEqual(asked.at(-1), { conversationId: 'a', id: 'image', index: 0, favorite: true });
  assert.deepEqual([pressed(), take.outputs[0].favorite], [['true', 'false', 'false'], true]);
  // One opinion at most; pressed again, none.
  like.onclick();
  await tick();
  assert.deepEqual(asked.at(-1), { conversationId: 'a', id: 'image', index: 0, opinion: 'like' });
  dislike.onclick();
  await tick();
  assert.deepEqual(pressed(), ['true', 'false', 'true']);
  dislike.onclick();
  await tick();
  assert.deepEqual(
    [asked.at(-1).opinion, take.outputs[0].opinion, pressed()],
    [null, undefined, ['true', 'false', 'false']],
  );
  // Refused by the server: as it was, and why.
  refuse = true;
  star.onclick();
  await tick();
  assert.deepEqual([pressed()[0], take.outputs[0].favorite, $('media-dit').textContent], [
    'true',
    true,
    'Attendez la fin de l’opération en cours.',
  ]);
  // Another take: its own.
  const liked = native('liked', {
    outputs: [{ source: { filename: 'l.png' }, take: 9, favorite: true, opinion: 'dislike' }],
  });
  await ui.viewOutput(liked, 0, blob());
  assert.deepEqual(pressed(), ['true', 'false', 'true']);
  $('original-dialog').close();
});

test('(0.6.613) looking closer: an image at 100 %, moved, whole again; a clip picture by picture', async t => {
  const { ui, $ } = await fixture(t);
  await ui.viewOutput(native('big'), 0, new Blob(['x'], { type: 'image/png' }));
  const frame = $('media-frame'),
    image = $('original-image'),
    dialog = $('original-dialog');
  Object.assign(image, { naturalWidth: 2048, naturalHeight: 2048 });
  frame.offsetWidth = 608;
  frame.getBoundingClientRect = () => ({ left: 100, top: 50, right: 708, bottom: 658, width: 608, height: 608 });
  const dblclick = (clientX, clientY) =>
    frame.listeners.dblclick.forEach(fn => fn({ clientX, clientY, target: frame, preventDefault() {} }));
  // In its middle: the middle of the image under the pointer.
  dblclick(404, 354);
  assert.equal(frame.marks.has('is-zoomed'), true);
  assert.deepEqual(
    [image.style['--zoom-width'], image.style['--zoom-x'], image.style['--zoom-y'], frame.tabIndex],
    ['2048.0px', '-720.0px', '-720.0px', 0],
  );
  // The arrows move it while it has the focus, never to another take; never past its edges.
  let stopped = 0;
  const key = name =>
    frame.listeners.keydown.forEach(fn => fn({ key: name, preventDefault() {}, stopPropagation: () => stopped++ }));
  key('ArrowLeft');
  assert.deepEqual([image.style['--zoom-x'], stopped], ['-672.0px', 1]);
  for (let n = 0; n < 20; n++) key('ArrowLeft');
  assert.equal(image.style['--zoom-x'], '0.0px');
  // Échap: the whole image again, the window still open; the image whole, Échap closes the window (0.6.911: the
  // window itself, no longer a modal dialog that the browser closes).
  let held = 0;
  const escape = () =>
    dialog.listeners.keydown.forEach(fn => fn({ key: 'Escape', target: frame, preventDefault: () => held++ }));
  escape();
  assert.deepEqual(
    [held, frame.marks.has('is-zoomed'), dialog.open, image.style['--zoom-x']],
    [1, false, true, undefined],
  );
  escape();
  assert.deepEqual([held, dialog.open], [2, false]);
  await ui.viewOutput(native('big'), 0, new Blob(['x'], { type: 'image/png' }));
  // Near its corner: that corner kept under the pointer; double-clicked again, whole.
  dblclick(120, 70);
  assert.deepEqual([image.style['--zoom-x'], image.style['--zoom-y']], ['-47.4px', '-47.4px']);
  dblclick(120, 70);
  assert.equal(frame.marks.has('is-zoomed'), false);
  // A clip: « , » and « . » one picture back and forward, at the rate it was made at, paused.
  const clip = native('clip', {
    mediaType: 'video',
    parameters: { ...native('x').parameters, fps: 25 },
    outputs: [{ source: { filename: 'c.mp4' }, originalUrl: '/c.mp4', take: 5 }],
  });
  await ui.viewOutput(clip, 0);
  const video = $('original-video');
  let paused = 0;
  Object.assign(video, { paused: false, currentTime: 1, duration: 5, pause: () => ((video.paused = true), paused++) });
  const press = name => dialog.listeners.keydown.forEach(fn => fn({ key: name, target: dialog, preventDefault() {} }));
  press(',');
  assert.deepEqual([paused, video.currentTime], [1, 0.96]);
  press('.');
  press('.');
  assert.equal(video.currentTime.toFixed(2), '1.04');
  dialog.close();
});

test('(0.6.614) a clip without a thumbnail lights the scene with its own first picture, read once', async t => {
  const { ui, $ } = await fixture(t);
  const drawn = [],
    painted = [];
  const context = {
    drawImage: picture => drawn.push(picture),
    getImageData: (x, y, width, height) => ({ data: new Uint8ClampedArray(width * height * 4).fill(140) }),
    createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }),
    putImageData: data => painted.push(data),
    clearRect: () => painted.push(null),
  };
  globalThis.document.createElement = () => ({ getContext: () => context, toDataURL: () => 'lumière' });
  const clip = native('clip', {
    mediaType: 'video',
    outputs: [{ source: { filename: 'c.mp4' }, originalUrl: '/c.mp4', take: 5 }],
  });
  await ui.viewOutput(clip, 0);
  await tick();
  // (0.6.912) The light of its card: nothing to light it with yet.
  partOf(hereOf($), 'take-card-canvas').getContext = () => context;
  const video = $('original-video');
  assert.equal(video.preload, 'auto', 'la première image doit être disponible avant Lecture');
  Object.assign(video, { videoWidth: 54, videoHeight: 96 });
  const read = context.getImageData;
  context.getImageData = (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) });
  video.onloadeddata();
  assert.ok(!painted.some(Boolean), 'une première image noire ne fige pas le fond');
  context.getImageData = read;
  video.ontimeupdate();
  assert.deepEqual([drawn.at(-1), painted.at(-1) !== null], [video, true]);
  assert.equal(video.ontimeupdate, null);
  const count = painted.length;
  video.onloadeddata();
  assert.equal(painted.length, count, 'its light kept, not read again');
  $('original-dialog').close();
});

test('(Léo, 22/12) un clic à côté de la prise ferme sa fenêtre : le tour de l’image, la bande vide, les vides du haut ; pas l’image, un bouton ni le panneau, pas un tirer, pas le clic qui referme un menu', async t => {
  const heard = [],
    previous = globalThis.addEventListener;
  globalThis.addEventListener = (name, fn) => heard.push(fn);
  t.after(() => (globalThis.addEventListener = previous));
  const { $ } = await fixture(t),
    dialog = $('original-dialog'),
    band = new Element();
  band.classList.add('media-bar-group');
  let menu = null;
  globalThis.document.querySelector = () => menu;
  const click = (target, to = { x: 10, y: 10 }) => {
    dialog.open = true;
    heard.forEach(fn => fn({}));
    dialog.listeners.pointerdown.forEach(fn => fn({ type: 'pointerdown', clientX: 10, clientY: 10, target, detail: 1 }));
    dialog.listeners.click.forEach(fn => fn({ type: 'click', clientX: to.x, clientY: to.y, target, detail: 1 }));
    return !dialog.open;
  };
  for (const id of ['media-box', 'media-scene', 'media-rail', 'media-zone', 'media-fil', 'media-fil-takes', 'media-take-actions', 'media-bar-middle', 'media-bar-start', 'media-opinions'])
    assert.equal(click($(id)), true, id);
  assert.equal(click(band), true, 'entre deux actions');
  for (const id of ['media-frame', 'original-image', 'media-wave', 'take-player', 'media-download', 'media-like', 'media-panel', 'media-panel-body', 'media-prompt'])
    assert.equal(click($(id)), false, id);
  // Tiré de plus de 5 px : ce n'est pas un clic.
  assert.equal(click($('media-zone'), { x: 40, y: 10 }), false);
  // Un menu ouvert : ce clic le referme, la prise reste.
  menu = {};
  assert.equal(click($('media-zone')), false);
});

test('(Léo, 22/12) Échap dans un champ de la fiche le quitte et garde la prise ouverte ; hors d’un champ, il la ferme', async t => {
  const { $ } = await fixture(t),
    dialog = $('original-dialog');
  let held = 0;
  dialog.focus = () => held++;
  const escape = target => dialog.listeners.keydown.forEach(fn => fn({ key: 'Escape', target, preventDefault() {} }));
  dialog.open = true;
  escape({ tagName: 'INPUT' });
  escape({ tagName: 'TEXTAREA' });
  assert.deepEqual([dialog.open, held], [true, 2]);
  escape(dialog);
  assert.equal(dialog.open, false);
});

test('(24/12) sa tuile partie avec son fichier, la prise fermée rend la main à celle qui a pris sa place', async t => {
  const { ui, $ } = await fixture(t),
    record = { ...native('partie'), outputs: [{ source: { filename: 'partie.png' }, take: 1 }] },
    page = {},
    rendue = [],
    tuile = nom => ({ isConnected: true, classList: ['library-pick'], focus: () => rendue.push(nom) }),
    liste = { isConnected: true, tuiles: [tuile('avant'), tuile('elle'), tuile('après')], getElementsByClassName: () => liste.tuiles },
    elle = liste.tuiles[1];
  elle.parentElement = liste;
  globalThis.document.body = page;
  globalThis.document.activeElement = elle;
  await ui.viewOutput(record, 0, new Blob(['x'], { type: 'image/png' }));
  elle.isConnected = false;
  liste.tuiles = [liste.tuiles[0], liste.tuiles[2]];
  globalThis.document.activeElement = page;
  $('original-dialog').close();
  assert.deepEqual(rendue, ['après']);
});

test('(clavier) la prise fermée rend la main à ce qui l’avait ; un autre foyer pris entre-temps le garde', async t => {
  const { ui, $ } = await fixture(t),
    dialog = $('original-dialog'),
    record = { ...native('clavier'), outputs: [{ source: { filename: 'clavier.png' }, take: 1 }] },
    page = {},
    rendue = [],
    tuile = { isConnected: true, focus: () => rendue.push('tuile') };
  globalThis.document.body = page;
  const ouvrir = async () => {
    globalThis.document.activeElement = tuile;
    await ui.viewOutput(record, 0, new Blob(['x'], { type: 'image/png' }));
  };
  await ouvrir();
  globalThis.document.activeElement = page;
  dialog.close();
  assert.deepEqual(rendue.splice(0), ['tuile']);
  await ouvrir();
  globalThis.document.activeElement = { ailleurs: true };
  dialog.close();
  assert.deepEqual(rendue, []);
});
