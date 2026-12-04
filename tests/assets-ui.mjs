import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setupAssets } from '../public/assets-ui.mjs';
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
    this.children.push(...children);
  }
  replaceChildren(...children) {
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
  showModal() {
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
 * (0.6.610) What a line of the panel says: its text, or for the pieces of a take (small pictures with their number,
 * which go to the line) the numbers of their takes, « PRISE 2, PRISE 3 », as the line said them before.
 */
const said = item =>
  item.className === 'media-pieces'
    ? item.children
        .map(chip => chip.children.at(-1).textContent)
        .map(number => (number === '·' ? 'Une création' : 'PRISE ' + number))
        .join(', ')
    : item.textContent;
// (0.6.598) `gallery(route, options)`: the originals of the takes, as the server gives them.
async function fixture(t, { gallery = null } = {}) {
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
    if (gallery && route.startsWith('gallery/')) return gallery(route, options);
    throw Error('Unexpected ' + route);
  };
  const state = { resourceWorking: false };
  const ui = setupAssets({
    api,
    state,
    node: (...args) => new Element(...args),
    icon: () => new Element('svg'),
    notice: text => notices.push(text),
    prepare: async file => ({ mime: file.type, width: 1, height: 1, frames: [] }),
  });
  await ui.refresh();
  return { ui, $, calls, state, notices };
}
test('no panel: a file is kept as a reference of the project it comes from', async t => {
  const { ui, calls, state } = await fixture(t);
  assert.equal(ui.resource('one').name, 'Reference');
  const file = new File(['x'], 'pluie.png', { type: 'image/png' });
  const [kept] = await ui.importFiles([file], { project: 'p' });
  assert.equal(kept.id, 'two');
  const upload = calls.find(call => call.route === 'resources/upload');
  assert.equal(upload.options.headers['X-Resource-Project'], 'p');
  assert.deepEqual(calls.at(-1).body, { id: 'two', patch: { prepared: { mime: 'image/png', width: 1, height: 1, frames: [] } } });
  assert.equal(ui.resource('two').id, 'two');
  assert.equal(state.resourceWorking, false);
  // Busy (a reply, a generation): nothing is kept meanwhile.
  ui.setBusy(true);
  assert.deepEqual(await ui.importFiles([file]), []);
  ui.setBusy(false);
  assert.equal(await ui.flush(), true);
  assert.equal(ui.hasDraft(), false);
});
test('output details expose full prompts, workflow, seed and available parameters', async t => {
  const { ui, $ } = await fixture(t);
  const record = {
    id: 'run',
    conversationId: 'conversation',
    workflowName: 'Portrait workflow',
    prompt: 'A full prompt with details',
    createdAt: '2026-01-02T12:00:00Z',
    parameters: { seed: 42, width: 1024, height: 768 },
    outputs: [{ source: { filename: 'result.png' }, analysisDataUrl: 'data:image/png;base64,AA==', take: 12 }],
  };
  const list = [{ ...record, id: 'newer' }, record, { ...record, id: 'older' }];
  await ui.viewOutput(record, 0, undefined, { list: () => list, at: () => 1 });
  assert.equal($('original-dialog').open, true);
  // Its head (capture 33): « PRISE 12 · IMAGE » and « 2 / 3 »; ‹ › to the takes beside it.
  assert.equal($('media-title').textContent, 'PRISE 12 · IMAGE');
  assert.equal($('media-position').textContent, '2 / 3');
  assert.deepEqual([$('media-prev').hidden, $('media-next').hidden], [false, false]);
  // The next one, then back: where it stands follows the take shown, not the one first opened.
  $('media-next').onclick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal($('media-position').textContent, '3 / 3');
  assert.equal($('media-next').hidden, true);
  $('media-prev').onclick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal($('media-position').textContent, '2 / 3');
  // The prompt whole, with Copier; then Modèle, Format, Résolution, Seed, Date and how long it took.
  assert.equal($('media-prompt').textContent, record.prompt);
  const texts = $('media-metadata').children.map(said);
  assert.deepEqual(texts.filter((_, at) => at % 2 === 0), ['Modèle', 'Format', 'Résolution', 'Seed', 'Date', 'Temps de génération']);
  assert.ok(texts.includes(record.workflowName));
  assert.ok(texts.includes('42'));
  assert.ok(texts.includes('1024 × 768'));
  // The rest under « Plus de détails »: its file, its id, its parameters.
  const more = $('media-more-list').children.map(said);
  assert.ok(more.includes('result.png'));
  assert.ok(more.includes('run'));
  assert.ok(more.some(text => text.includes('1024')));
  assert.match($('media-error').textContent, /Aperçu compressé/);
  $('original-close').onclick();
  assert.equal($('original-dialog').open, false);
});

// (0.6.477, B32, B33) Its caption, « Boîtes · 3 », each of its boxes under « Plus de détails », its eye.
test('(0.6.477) the page of a take made with boxes', async t => {
  const { ui, $ } = await fixture(t);
  const { layoutBoxes, layoutPrompt } = await import('../public/layout-boxes.mjs');
  // (The elements of this page are taken away as the browser takes them: the eye of the take before goes.)
  const remove = Element.prototype.remove;
  Element.prototype.remove = function () {
    this.removed = true;
  };
  t.after(() => {
    if (remove) Element.prototype.remove = remove;
    else delete Element.prototype.remove;
  });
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
      parameters: { seed: 418920355, width: 1024, height: 1024, replay_args: { prompt, seed: 418920355 } },
      outputs: [{ source: { filename: 'moss.png' }, analysisDataUrl: 'data:image/png;base64,AA==', take: 6 }],
    },
    blob = () => new Blob(['x'], { type: 'image/png' });
  // The lines of a list of the page: [its name, its value], as they are read.
  const pairs = id =>
    $(id).children.reduce((all, item, at) => {
      if (at % 2) all.at(-1).push(item.textContent);
      else all.push([item.textContent]);
      return all;
    }, []);
  await ui.viewOutput(record, 0, blob());
  // Its prompt is its caption, and « Copier » copies it; never the JSON.
  assert.deepEqual([$('media-prompt').textContent, $('media-copy').hidden], ['A minimalist travel poster.', false]);
  // B32: « Boîtes : 3 », after « Résolution ».
  const lines = pairs('media-metadata'),
    names = ['Modèle', 'Format', 'Résolution', 'Seed', 'Date', 'Temps de génération'];
  assert.deepEqual(lines.map(([name]) => name), [...names.slice(0, 3), 'Boîtes', ...names.slice(3)]);
  assert.deepEqual(lines[3], ['Boîtes', '3']);
  // B33: under « Plus de détails », first a line for each box (its type, its words, its description), then their
  // prompt as the model read it; « Paramètres » without that JSON a second time.
  const more = pairs('media-more-list'),
    nbsp = String.fromCharCode(0xa0);
  assert.deepEqual(more.slice(0, 4), [
    ['Boîte 1 · Texte', `«${nbsp}EXPLORE${nbsp}» · Large dark-blue uppercase title.`],
    ['Boîte 2 · Objet', 'A flat blue mountain illustration.'],
    ['Boîte 3 · Personnage', 'A small hiker with a red backpack.'],
    ['Prompt des boîtes (lu par le modèle)', prompt],
  ]);
  const [, settings] = more.find(([name]) => name === 'Paramètres');
  assert.deepEqual(JSON.parse(settings), { width: 1024, height: 1024, replay_args: { seed: 418920355 } });
  // Its eye at the top right of the picture, over the stage at its size: pressed, the three boxes in thin lines.
  const eyes = () => $('media-stage').children.filter(child => child.className === 'take-eye' && !child.removed),
    [eye] = eyes(),
    button = eye.children.at(-1);
  assert.equal(eyes().length, 1);
  assert.deepEqual(
    [button.className, button.attributes['aria-label'], button.attributes['aria-pressed'], button.title],
    [
      'take-eye-button',
      'Ce que le modèle a reçu',
      'true',
      'Ce que le modèle a reçu : les 3 boîtes. Cliquez pour voir l’image seule.',
    ],
  );
  const place = line => [line.className, ...['left', 'top', 'width', 'height'].map(side => line.style[side])];
  assert.deepEqual(eye.children.slice(0, -1).map(place), [
    ['take-eye-box', '25%', '6.25%', '50%', '12.5%'],
    ['take-eye-box', '31.25%', '31.25%', '37.5%', '50%'],
    ['take-eye-box', '6.25%', '62.5%', '12.5%', '18.75%'],
  ]);
  // Another take, made without boxes: the eye of this one goes, nor « Boîtes » nor lines of boxes.
  const plain = { ...record, id: 'plain', prompt: 'a cat', parameters: { seed: 1, width: 1024, height: 1024 } };
  await ui.viewOutput(plain, 0, blob());
  assert.deepEqual([eye.removed, eyes().length], [true, 0]);
  assert.deepEqual(pairs('media-metadata').map(([name]) => name), names);
  assert.equal(pairs('media-more-list').some(([name]) => /^(Boîte|Prompt des boîtes)/.test(name)), false);
  // A video is never read for boxes.
  const clip = { ...record, id: 'clip', mediaType: 'video', outputs: [{ source: { filename: 'c.mp4' }, take: 7 }] };
  await ui.viewOutput(clip, 0);
  assert.deepEqual([eyes().length, pairs('media-metadata').some(([name]) => name === 'Boîtes')], [0, false]);
  $('original-close').onclick();
  assert.equal(eye.removed, true);
});

test('the archive viewer steps between the numbered outputs of one generation', async t => {
  const { ui, $ } = await fixture(t);
  const record = { id: 'batch', conversationId: 'c1', outputs: [
    { source: { filename: 'one.png' }, take: 7 },
    { source: { filename: 'two.png' }, take: 8 },
  ] };
  const list = [0, 1].map(outputIndex => ({ ...record, outputIndex }));
  await ui.viewOutput(list[0], 0, undefined, { list: () => list, at: () => 0 });
  $('media-next').onclick();
  assert.equal($('media-title').textContent, 'PRISE 8 · IMAGE');
  assert.equal($('media-position').textContent, '2 / 2');
  $('media-prev').onclick();
  assert.equal($('media-title').textContent, 'PRISE 7 · IMAGE');
});

test('the arrow that had the focus gone (the first take, the last): the take itself takes it, the keys still move', async t => {
  const { ui, $ } = await fixture(t),
    record = {
      id: 'run',
      conversationId: 'conversation',
      workflowName: 'Workflow',
      prompt: 'Prompt',
      parameters: {},
      outputs: [{ source: { filename: 'result.png' }, analysisDataUrl: 'data:image/png;base64,AA==', take: 2 }],
    },
    list = [{ ...record, id: 'newer' }, record, { ...record, id: 'older' }],
    dialog = $('original-dialog'),
    tick = () => new Promise(resolve => setTimeout(resolve, 0)),
    press = key => dialog.listeners.keydown.forEach(fn => fn({ key, target: document.activeElement }));
  // As in a page: what is hidden no longer has the focus, the page has it (seen in Brave: read after
  // the arrow was hidden, `activeElement` was already the body).
  let focused = dialog;
  const body = new Element('body');
  Object.defineProperty(document, 'activeElement', { get: () => (focused.hidden ? body : focused), set: element => (focused = element) });
  dialog.focus = () => (focused = dialog);
  await ui.viewOutput(record, 0, undefined, { list: () => list, at: () => 1 });
  // ‹ clicked (it has the focus) up to the first take: hidden there. Its focus fell on the page,
  // and the keys of the keyboard no longer reached the window of the take.
  document.activeElement = $('media-prev');
  $('media-prev').onclick();
  await tick();
  assert.equal($('media-position').textContent, '1 / 3');
  assert.equal($('media-prev').hidden, true);
  assert.equal(document.activeElement, dialog);
  press('ArrowRight');
  await tick();
  assert.equal($('media-position').textContent, '2 / 3');
  // An arrow that stays shown keeps the focus it has.
  document.activeElement = $('media-prev');
  $('media-next').onclick();
  await tick();
  assert.equal($('media-position').textContent, '3 / 3');
  assert.equal($('media-next').hidden, true);
  assert.equal(document.activeElement, $('media-prev'));
  // › with the focus, on the last take: the same.
  $('media-prev').onclick();
  await tick();
  document.activeElement = $('media-next');
  $('media-next').onclick();
  await tick();
  assert.equal($('media-next').hidden, true);
  assert.equal(document.activeElement, dialog);
  $('original-close').onclick();
});

test('› clicked up to the last take then once more at the same place: the take stays open; its margins still close it', async t => {
  const { ui, $ } = await fixture(t),
    record = {
      id: 'run',
      conversationId: 'conversation',
      workflowName: 'Workflow',
      prompt: 'Prompt',
      parameters: {},
      outputs: [{ source: { filename: 'result.png' }, analysisDataUrl: 'data:image/png;base64,AA==', take: 2 }],
    },
    list = [{ ...record, id: 'newer' }, record, { ...record, id: 'older' }],
    dialog = $('original-dialog'),
    layout = { classList: { contains: name => name === 'media-details-layout' } },
    tick = () => new Promise(resolve => setTimeout(resolve, 0)),
    // A press and its click at one point, on the window itself unless said otherwise.
    press = (x, y, target = dialog) => {
      for (const name of ['pointerdown', 'click']) dialog.listeners[name].forEach(fn => fn({ clientX: x, clientY: y, target }));
    };
  await ui.viewOutput(record, 0, undefined, { list: () => list, at: () => 1 });
  // The window is 500 px wide and high here: › stands 4 px from its right edge, at mid-height.
  $('media-next').onclick();
  await tick();
  assert.equal($('media-next').hidden, true);
  // › is no longer there: the click falls on the padding of the window, where it stood.
  press(476, 250);
  press(458, 268);
  assert.equal(dialog.open, true);
  // The same for ‹, back at the first take.
  $('media-prev').onclick();
  await tick();
  $('media-prev').onclick();
  await tick();
  assert.equal($('media-prev').hidden, true);
  press(24, 250);
  assert.equal(dialog.open, true);
  // The place of an arrow that is shown is not a margin either (a click between its edge and its picture).
  press(476, 250);
  assert.equal(dialog.open, true);
  // Above the arrow, the margin of the window closes the take, as the grid around the take does.
  press(476, 120);
  assert.equal(dialog.open, false);
  await ui.viewOutput(record, 0, undefined, { list: () => list, at: () => 1 });
  press(120, 250, layout);
  assert.equal(dialog.open, false);
  // Outside the window, at the height of the arrows: closed too.
  await ui.viewOutput(record, 0, undefined, { list: () => list, at: () => 1 });
  dialog.getBoundingClientRect = () => ({ left: 100, top: 0, right: 500, bottom: 500 });
  press(60, 250);
  assert.equal(dialog.open, false);
});

test('where ‹ and › stand is read from the arrows themselves while they are shown: a change of their style is followed', async t => {
  const { ui, $ } = await fixture(t),
    record = {
      id: 'run',
      conversationId: 'conversation',
      workflowName: 'Workflow',
      prompt: 'Prompt',
      parameters: {},
      outputs: [{ source: { filename: 'result.png' }, analysisDataUrl: 'data:image/png;base64,AA==', take: 2 }],
    },
    list = [{ ...record, id: 'newer' }, record, { ...record, id: 'older' }],
    dialog = $('original-dialog'),
    tick = () => new Promise(resolve => setTimeout(resolve, 0)),
    press = (x, y) => {
      for (const name of ['pointerdown', 'click']) dialog.listeners[name].forEach(fn => fn({ clientX: x, clientY: y, target: dialog }));
    };
  // As if moodix.css had changed: 56 px wide and high, 20 px from a side of the window (500 px
  // wide and high here), where it said 40 px and 4 px.
  let box = { left: 0, top: 0, right: 500, bottom: 500 };
  const arrow = from => () => {
    const left = from === 'left' ? box.left + 20 : box.right - 76,
      top = (box.top + box.bottom) / 2 - 28;
    return { left, right: left + 56, top, bottom: top + 56, width: 56, height: 56 };
  };
  dialog.getBoundingClientRect = () => box;
  $('media-prev').getBoundingClientRect = arrow('left');
  $('media-next').getBoundingClientRect = arrow('right');
  await ui.viewOutput(record, 0, undefined, { list: () => list, at: () => 1 });
  $('media-next').onclick();
  await tick();
  assert.equal($('media-next').hidden, true);
  // Where › stood, 4 px more around: not a margin (the 48 px and 24 px of before stopped at 452 and 274).
  press(430, 250);
  press(478, 280);
  assert.equal(dialog.open, true);
  // The window moved since: counted from its sides and the middle of its height, not from where
  // the arrow was on the screen.
  box = { left: 100, top: 100, right: 600, bottom: 600 };
  press(530, 350);
  assert.equal(dialog.open, true);
  press(430, 250);
  assert.equal(dialog.open, false);
  // Beside where it stood, the margin of the window closes the take as before.
  await ui.viewOutput(list[2], 0, undefined, { list: () => list, at: () => 2 });
  press(510, 350);
  assert.equal(dialog.open, false);
  // ‹ too, from its own side.
  await ui.viewOutput(list[0], 0, undefined, { list: () => list, at: () => 0 });
  assert.equal($('media-prev').hidden, true);
  press(178, 350);
  assert.equal(dialog.open, true);
  press(190, 350);
  assert.equal(dialog.open, false);
});

test('the file of a take opened is said with its sub-folder of the output folder; it is downloaded under its name alone', async t => {
  const { ui, $ } = await fixture(t),
    take = source => ({
      id: 'run',
      conversationId: 'conversation',
      workflowName: 'Workflow',
      prompt: 'Prompt',
      parameters: {},
      outputs: [{ source, width: 1024, height: 1024 }],
    }),
    file = () => {
      const more = $('media-more-list').children.map(said);
      return more[more.indexOf('Fichier') + 1];
    },
    saved = [],
    click = Element.prototype.click;
  // The link « Télécharger » makes and clicks: the name it gives the file.
  Element.prototype.click = function () {
    saved.push(this.download);
  };
  t.after(() => {
    Element.prototype.click = click;
  });
  // A take of today: in « image/ », « video/ » or « son/ » of the output folder.
  await ui.viewOutput(take({ filename: 'Moodix_00012_.png', subfolder: 'image' }), 0, new Blob(['x'], { type: 'image/png' }));
  assert.equal(file(), 'image/Moodix_00012_.png');
  $('media-download').onclick();
  assert.deepEqual(saved, ['Moodix_00012_.png']);
  // A folder written as the disk writes it: one forward slash all the same.
  await ui.viewOutput(take({ filename: 'clip.mp4', subfolder: 'video\\' }), 0, new Blob(['x'], { type: 'image/png' }));
  assert.equal(file(), 'video/clip.mp4');
  // A take of before the sub-folders: its name alone.
  for (const source of [{ filename: 'ancien.png', subfolder: '' }, { filename: 'ancien.png' }]) {
    await ui.viewOutput(take(source), 0, new Blob(['x'], { type: 'image/png' }));
    assert.equal(file(), 'ancien.png');
  }
  $('original-close').onclick();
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
  const count = calls.length;
  await ui.viewOutput(record, 0, original);
  assert.equal(calls.length, count);
  assert.equal($('media-download').disabled, false);
  assert.ok($('media-metadata').children.some(item => item.textContent === '1448 × 1448'));
  assert.equal(await (await fetch($('original-image').src)).text(), 'Original');
  $('original-close').onclick();
});

test('a take made with LoRAs of the user names them among its settings, by their file and their strength', async t => {
  const { ui, $ } = await fixture(t);
  const record = {
    id: 'run',
    conversationId: 'conversation',
    workflowName: 'Krea 2',
    prompt: 'un phare',
    createdAt: '2026-01-02T12:00:00Z',
    parameters: {
      seed: 42,
      width: 1024,
      height: 1024,
      styles: [
        { name: 'styles\\70sSCiFiKrea2Raw.safetensors', strength: 0.8 },
        { name: 'krea2_detail_slider.safetensors', strength: 1 },
      ],
    },
    outputs: [{ source: { filename: 'result.png' }, analysisDataUrl: 'data:image/png;base64,AA==', take: 3 }],
  };
  await ui.viewOutput(record, 0, undefined, { list: () => [record], at: () => 0 });
  const texts = $('media-metadata').children.map(said);
  assert.deepEqual(texts.filter((_, at) => at % 2 === 0), ['Modèle', 'Format', 'Résolution', 'LoRA', 'Seed', 'Date', 'Temps de génération']);
  assert.equal(texts[texts.indexOf('LoRA') + 1], '70sSCiFiKrea2Raw · 0,8\nkrea2_detail_slider · 1');
  // (0.6.610) One a line, each whole in its bubble (cut by « … » when longer than the panel); the line itself none.
  const lines = $('media-metadata').children[texts.indexOf('LoRA') + 1];
  assert.deepEqual(
    lines.children.map(line => [line.textContent, line.title]),
    [
      ['70sSCiFiKrea2Raw · 0,8', '70sSCiFiKrea2Raw · 0,8'],
      ['krea2_detail_slider · 1', 'krea2_detail_slider · 1'],
    ],
  );
  assert.equal(lines.title, undefined);
});

test('(0.6.610) the pieces of a take: a small picture each with its number, found where its take is', async t => {
  // A take made from a start image, an end image and three subjects: five small pictures, the subjects on one line
  // that goes to the line; each opens its take. One that is not among those shown is read from its conversation, once.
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
      return Response.json({ runs: [made(4, 'elsewhere'), made(5, 'elsewhere')] });
    },
  });
  const from = (role, n, conversation) => ({
      role,
      output_id: 'take-' + n,
      ...(conversation ? { output_conversation: conversation } : {}),
    }),
    lora = 'un-nom-de-lora-vraiment-tres-long-qui-ne-tient-pas-dans-le-panneau.safetensors';
  const shown = {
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
      styles: [{ name: lora, strength: 0.8 }],
    },
    outputs: [{ source: { filename: 'clip.mp4', subfolder: 'video' }, originalUrl: '/clip.mp4', take: 9 }],
  };
  const list = [shown, made(1), made(2), made(3)];
  await ui.viewOutput(shown, 0, undefined, { list: () => list, at: () => 0 });
  await new Promise(resolve => setTimeout(resolve, 0));
  const items = $('media-metadata').children,
    at = label => items.findIndex(item => item.textContent === label) + 1;
  assert.equal(said(items[at('Image de début')]), 'PRISE 1');
  assert.equal(said(items[at('Image de fin')]), 'PRISE 2');
  assert.equal(said(items[at('Sujet')]), 'PRISE 3, PRISE 4, PRISE 5');
  // Read once for the two subjects of the other conversation.
  assert.deepEqual(read, ['gallery/elsewhere?images=0']);
  const chips = items[at('Sujet')].children;
  assert.deepEqual(
    chips.map(chip => [chip.children[0].src, chip.title, chip.disabled]),
    [
      ['/thumb/3', 'Prise 3', false],
      ['/thumb/4', 'Prise 4', false],
      ['/thumb/5', 'Prise 5', false],
    ],
  );
  assert.equal(chips[0].attributes['aria-label'], 'Ouvrir la prise 3 (Sujet)');
  // The long name of a LoRA on its line, whole in its bubble.
  assert.equal(items[at('LoRA')].children[0].title, lora.replace('.safetensors', '') + ' · 0,8');
  // A click opens the take of the piece: the subject of the other conversation, its own window.
  chips[1].onclick();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal($('media-title').textContent, 'PRISE 4 · IMAGE');
  // Each part of the panel stays within its width (moodix.css).
  const css = await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8');
  assert.match(css, /#original-dialog \.media-information \{\r?\n  overflow-x: hidden;\r?\n\}/);
  assert.match(css, /#original-dialog #media-metadata dd\.media-pieces \{\r?\n  display: flex;\r?\n  flex-wrap: wrap;/);
  $('original-close').onclick();
});

test('the window of a take names what it was made from by the role it played: « Sujet », no more « Référence » (0.6.190)', async t => {
  // (0.6.190, capture 107) A subject is the case that receives a character, an object or a place. What a take
  // modifies, enlarges or follows says so; a role the page does not know is an « Entrée », never a guess.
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
  const lines = () => {
    const texts = $('media-metadata').children.map(said);
    return Object.fromEntries(texts.flatMap((text, at) => (at % 2 ? [] : [[text, texts[at + 1]]])));
  };
  const open = async (workflowName, references, mediaType = 'video') => {
    const shown = {
      id: 'shown',
      conversationId: 'conversation',
      mediaType,
      workflowName,
      prompt: 'Un phare',
      createdAt: '2026-11-21T10:00:00Z',
      parameters: { seed: 7, width: 1344, height: 768, references },
      outputs: [
        mediaType === 'video'
          ? { source: { filename: 'clip.mp4', subfolder: 'video' }, originalUrl: '/clip.mp4', take: 9 }
          : { source: { filename: 'image.png' }, analysisDataUrl: 'data:image/png;base64,AA==', take: 9 },
      ],
    };
    await ui.viewOutput(shown, 0, undefined, { list: () => [shown, ...list], at: () => 0 });
    return lines();
  };
  const from = (role, n) => ({ role, output_id: 'take-' + n });
  // LTX 2.5: its start image, then its subject.
  let shown = await open('LTX 2.5', [from('start_image', 1), from('msr_image', 2)]);
  assert.deepEqual([shown['Image de début'], shown['Sujet'], 'Référence' in shown], ['PRISE 1', 'PRISE 2', false]);
  // MiniMax H3: its two subjects on one line.
  shown = await open('MiniMax H3 Omni', [from('reference_image', 2), from('reference_image', 3)]);
  assert.equal(shown['Sujet'], 'PRISE 2, PRISE 3');
  // SCAIL-2: the video it follows, and who it puts in it.
  shown = await open('Wan 2.1 SCAIL-2', [from('driving_video', 5), from('reference_image', 2)]);
  assert.deepEqual([shown['Vidéo suivie'], shown['Sujet']], ['PRISE 5', 'PRISE 2']);
  // Krea 2 modifies an image, SeedVR2 enlarges one: neither is a subject.
  shown = await open('Krea 2', [from('img2img', 3)], 'image');
  assert.deepEqual([shown['Image modifiée'], 'Sujet' in shown], ['PRISE 3', false]);
  shown = await open('Upscale SeedVR2', [from('source_image', 1)], 'image');
  assert.deepEqual([shown['Image agrandie'], 'Sujet' in shown], ['PRISE 1', false]);
  // A role it does not know: an input, without a guess.
  shown = await open('Autre', [from('mask_image', 1)], 'image');
  assert.deepEqual([shown['Entrée'], 'Sujet' in shown, 'Référence' in shown], ['PRISE 1', false, false]);
  $('original-close').onclick();
});

test('the window of a take says how long it took to make, apart from « Durée », the length of its clip (0.6.93)', async t => {
  const { ui, $ } = await fixture(t);
  const take = parameters => ({
    id: 'run',
    conversationId: 'conversation',
    mediaType: 'video',
    workflowName: 'LTX 2.5',
    prompt: 'Un escalier au-dessus des nuages',
    createdAt: '2026-11-18T18:12:00Z',
    parameters: { seed: 7, width: 1088, height: 1920, frames: 593, fps: 24, ...parameters },
    outputs: [{ source: { filename: 'clip.mp4', subfolder: 'video' }, originalUrl: '/clip.mp4', take: 44 }],
  });
  // Its lines as the window shows them, by their label.
  const lines = id => {
    const texts = $(id).children.map(said);
    return Object.fromEntries(texts.flatMap((text, at) => (at % 2 ? [] : [[text, texts[at + 1]]])));
  };
  await ui.viewOutput(take({ generation_time: { total_ms: 125400, prepare_ms: 3100, engine_ms: 122300 }, generation_duration_ms: 122300 }), 0);
  let shown = lines('media-metadata');
  assert.deepEqual(Object.keys(shown), ['Modèle', 'Format', 'Résolution', 'Durée', 'Seed', 'Date', 'Temps de génération']);
  // How long it lasts, and how long it took to make: two lines, two ways of writing them.
  assert.deepEqual([shown['Durée'], shown['Temps de génération']], ['24.71 S', '2 min 05 s']);
  // Its detail under « Plus de détails »: what came before the engine, and the engine itself; not
  // again among its other parameters.
  const more = lines('media-more-list');
  assert.deepEqual([more['Temps de préparation'], more['Temps du moteur']], ['3 s', '2 min 02 s']);
  assert.doesNotMatch(more['Paramètres'], /generation_time/);
  // A take of before: the engine's time alone was kept, said as such, never as the whole of it.
  await ui.viewOutput(take({ generation_duration_ms: 116300, runner_duration_ms: 116300 }), 0);
  shown = lines('media-metadata');
  assert.deepEqual([shown['Temps du moteur'], shown['Temps de génération']], ['1 min 56 s', undefined]);
  // (0.6.141) A clip continued: « Durée » is that of its file, the clip it continues counted (121
  // frames, then 232 more: 14,71 s; « 10.04 S » was read from the 241 it generated).
  await ui.viewOutput(take({ frames: 241, continuation: { overlapFrames: 9, sourceFrames: 121, newFrames: 232 } }), 0);
  assert.equal(lines('media-metadata')['Durée'], '14.71 S');
  // Nothing measured: said so.
  await ui.viewOutput(take({}), 0);
  assert.equal(lines('media-metadata')['Temps de génération'], 'Non mesuré');
  $('original-close').onclick();
});

test('(0.6.198) the page of a take says « Prompt enrichi » and « Enrichir le prompt », as the Studio and the page of a model do', async t => {
  // (Vérification du 21/11, C1 and C2) « Prompt amélioré (utilisé pour l’image) » and « Prompt enhance : Activé »
  // under « Plus de détails ». Only an image is ever enriched (the text encoder of Krea 2 rewrites its prompt).
  const { ui, $ } = await fixture(t);
  const take = parameters => ({
    id: 'run',
    conversationId: 'conversation',
    workflowName: 'Krea 2',
    prompt: 'Un phare',
    createdAt: '2026-11-21T10:00:00Z',
    parameters: { seed: 7, width: 1024, height: 1024, ...parameters },
    outputs: [{ source: { filename: 'image.png' }, analysisDataUrl: 'data:image/png;base64,AA==', take: 3 }],
  });
  const lines = () => {
    const texts = $('media-more-list').children.map(said);
    return Object.fromEntries(texts.flatMap((text, at) => (at % 2 ? [] : [[text, texts[at + 1]]])));
  };
  await ui.viewOutput(take({ expandPrompt: true, expanded_prompt: 'A white lighthouse at dusk, its lamp lit.' }), 0);
  let more = lines();
  assert.deepEqual(
    [more['Prompt enrichi (utilisé pour l’image)'], more['Enrichir le prompt']],
    ['A white lighthouse at dusk, its lamp lit.', 'Activé'],
  );
  assert.ok(!Object.keys(more).some(label => /amélioré|enhance/i.test(label)), Object.keys(more).join(' | '));
  await ui.viewOutput(take({ expandPrompt: false }), 0);
  more = lines();
  assert.deepEqual([more['Prompt enrichi (utilisé pour l’image)'], more['Enrichir le prompt']], [undefined, 'Désactivé']);
  $('original-close').onclick();
});

test('the prompt of a take opened: cut, a round arrow shows it whole and folds it again; short, no arrow; folded again at another take', async t => {
  const { ui, $ } = await fixture(t);
  const take = (id, prompt) => ({
    id,
    conversationId: 'conversation',
    workflowName: 'Krea 2',
    prompt,
    createdAt: '2026-01-02T12:00:00Z',
    parameters: { seed: 1, width: 1024, height: 1024 },
    outputs: [{ source: { filename: id + '.png' }, analysisDataUrl: 'data:image/png;base64,AA==', take: 19 }],
  });
  const more = $('media-prompt-more'),
    row = $('media-prompt-row'),
    prompt = $('media-prompt');
  // A long prompt: taller than the room its panel leaves it (what the page measures).
  Object.assign(prompt, { scrollHeight: 456 });
  Object.assign(row, { clientHeight: 100 });
  const long = take('long', 'The clip starts on the supplied vertical view. '.repeat(12));
  await ui.viewOutput(long, 0, undefined, { list: () => [long], at: () => 0 });
  assert.equal(more.hidden, false);
  assert.deepEqual([more.attributes['aria-expanded'], more.attributes['aria-label']], ['false', 'Voir tout le prompt']);
  // The arrow shows it whole (the panel scrolls, its actions staying at its foot: moodix.css), then folds it.
  more.onclick();
  assert.deepEqual([more.hidden, more.attributes['aria-expanded'], more.attributes['aria-label']], [false, 'true', 'Replier le prompt']);
  more.onclick();
  assert.deepEqual([more.hidden, more.attributes['aria-expanded']], [false, 'false']);
  // Left open, another take comes folded.
  more.onclick();
  await ui.viewOutput(long, 0, undefined, { list: () => [long], at: () => 0 });
  assert.equal(more.attributes['aria-expanded'], 'false');
  // A short prompt has the room it needs: no arrow.
  Object.assign(prompt, { scrollHeight: 24 });
  Object.assign(row, { clientHeight: 24 });
  const short = take('short', 'A fox.');
  await ui.viewOutput(short, 0, undefined, { list: () => [short], at: () => 0 });
  assert.equal(more.hidden, true);
  // The actions are a part of the panel that stays at its foot, the prompt the part that gives way.
  const css = await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8');
  assert.match(css, /#original-dialog \.media-information > \.media-actions \{\r?\n  position: sticky;\r?\n  bottom: 0;/);
  assert.match(css, /#original-dialog \.media-information > \.media-prompt-row \{\r?\n  position: relative;\r?\n  flex: 0 1 auto;/);
});

test('(0.6.211) the window of a take names its camera after what it was made from, and says the sentence added to its prompt under « Plus de détails »', async t => {
  // (LOTS.md, lot 14; capture 107) « Caméra : Travelling avant, lent ». Its prompt is shown as it was written: the
  // sentence the application added after it for the camera is said apart, as the prompt enriched of an image is.
  const { ui, $ } = await fixture(t);
  const take = parameters => ({
    id: 'run',
    conversationId: 'conversation',
    mediaType: 'video',
    workflowName: 'LTX 2.5',
    prompt: 'Le pêcheur lève les yeux',
    createdAt: '2026-11-22T10:00:00Z',
    parameters: { seed: 7, width: 1344, height: 768, frames: 121, fps: 24, ...parameters },
    outputs: [{ source: { filename: 'clip.mp4', subfolder: 'video' }, originalUrl: '/clip.mp4', take: 4 }],
  });
  const lines = id => {
    const texts = $(id).children.map(said);
    return Object.fromEntries(texts.flatMap((text, at) => (at % 2 ? [] : [[text, texts[at + 1]]])));
  };
  const first = { id: 'take-1', conversationId: 'conversation', mediaType: 'image', workflowName: 'Krea 2', prompt: 'x', parameters: {}, outputs: [{ source: { filename: '1.png' }, take: 1 }] },
    // (Its sentence as the take keeps it: what its model was given then, were the table to say it otherwise since.)
    filmed = take({ camera: { move: 'dolly_in', speed: 'slow' }, camera_prompt: 'The camera slowly moves in.', references: [{ role: 'start_image', output_id: 'take-1' }] });
  await ui.viewOutput(filmed, 0, undefined, { list: () => [filmed, first], at: () => 0 });
  const shown = lines('media-metadata');
  assert.deepEqual(Object.keys(shown), ['Modèle', 'Format', 'Résolution', 'Durée', 'Image de début', 'Caméra', 'Seed', 'Date', 'Temps de génération']);
  assert.equal(shown['Caméra'], 'Travelling avant, lent');
  assert.equal($('media-prompt').textContent, 'Le pêcheur lève les yeux');
  assert.equal(lines('media-more-list')['Ajouté au prompt (caméra)'], 'The camera slowly moves in.');
  // A sheet that keeps the choice alone (a file from elsewhere): the sentence of the table for that choice.
  await ui.viewOutput(take({ camera: { move: 'crane_up', speed: 'fast' } }), 0);
  assert.deepEqual([lines('media-metadata')['Caméra'], lines('media-more-list')['Ajouté au prompt (caméra)']], ['Grue montante, rapide', 'The camera quickly cranes up.']);
  // (0.6.222) A take of a model that reads the camera itself (Wan 2.2 Caméra) keeps it as two settings: named
  // the same way, and nothing was added to its prompt.
  await ui.viewOutput(take({ camera: 'orbit_left', camera_speed: 2 }), 0);
  assert.deepEqual([lines('media-metadata')['Caméra'], 'Ajouté au prompt (caméra)' in lines('media-more-list')], ['Orbite gauche, rapide', false]);
  await ui.viewOutput(take({ camera: 'static', camera_speed: 1 }), 0);
  assert.equal(lines('media-metadata')['Caméra'], 'Fixe');
  // (0.6.244) A clip filmed again from another camera (« Changer la caméra »): the camera placed by hand, as its
  // tool names it. It is no camera of a new video: no line « Caméra », nothing added to a prompt.
  await ui.viewOutput(take({ refilm: { camera: { azimuth: 30, elevation: 10, distance: 1 } } }), 0);
  assert.deepEqual(Object.keys(lines('media-metadata')), ['Modèle', 'Format', 'Résolution', 'Durée', 'Caméra changée', 'Seed', 'Date', 'Temps de génération']);
  assert.deepEqual([lines('media-metadata')['Caméra changée'], 'Ajouté au prompt (caméra)' in lines('media-more-list')], ['Fixe, 30° · 10°', false]);
  await ui.viewOutput(take({ refilm: { camera: { azimuth: 40, elevation: 0, distance: 1 }, camera_start: { azimuth: -10, elevation: 5, distance: 1 } } }), 0);
  assert.equal(lines('media-metadata')['Caméra changée'], '-10° · 5° → 40° · 0°');
  // (0.6.245) Its clip is named: « Vidéo refilmée », by the number of its take (« Entrée » before).
  const clip = { ...take({}), id: 'clip-1', outputs: [{ source: { filename: 'c.mp4', subfolder: 'video' }, originalUrl: '/c.mp4', take: 3 }] },
    again = take({ refilm: { camera: { azimuth: 30, elevation: 10, distance: 1 } }, references: [{ role: 'refilm_source', output_id: 'clip-1' }] });
  await ui.viewOutput(again, 0, undefined, { list: () => [again, clip], at: () => 0 });
  assert.deepEqual([lines('media-metadata')['Vidéo refilmée'], 'Entrée' in lines('media-metadata'), lines('media-metadata')['Caméra changée']], ['PRISE 3', false, 'Fixe, 30° · 10°']);
  for (const refilm of [undefined, null, {}, { camera: 'orbit_left' }]) {
    await ui.viewOutput(take(refilm === undefined ? {} : { refilm }), 0);
    assert.equal('Caméra changée' in lines('media-metadata'), false, JSON.stringify(refilm));
  }
  // No camera, or a choice that is none of the list: no line of it, above nor under « Plus de détails ».
  for (const camera of [undefined, null, { move: 'spin' }, 'none', 'spin']) {
    await ui.viewOutput(take(camera === undefined ? {} : { camera, camera_prompt: 'x' }), 0);
    assert.deepEqual(['Caméra' in lines('media-metadata'), 'Ajouté au prompt (caméra)' in lines('media-more-list')], [false, false], JSON.stringify(camera));
  }
  $('original-close').onclick();
});

test('(0.6.528) the window of an object in 3D: its rows (capture 2a), its picture, its GLB to download', async t => {
  const { ui, $ } = await fixture(t),
    saved = [],
    click = Element.prototype.click;
  // A browser without WebGL 2: the canvas of the viewer gives no context (this document goes with the test).
  globalThis.document.createElement = tag => Object.assign(new Element(tag), { getContext: () => null });
  Element.prototype.click = function () {
    saved.push([this.href, this.download]);
  };
  Element.prototype.remove = function () {
    this.removed = true;
  };
  t.after(() => {
    Element.prototype.click = click;
    delete Element.prototype.remove;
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
      prompt: 'Une lampe',
      createdAt: '2026-11-30T10:00:00Z',
      parameters: { seed: 7, detail: 'normal', references: [{ role: 'source_image', output_id: 'picture' }] },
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
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal($('media-title').textContent, 'PRISE 4 · OBJET 3D');
  const texts = $('media-metadata').children.map(said),
    rows = Object.fromEntries(texts.flatMap((text, at) => (at % 2 ? [] : [[text, texts[at + 1]]])));
  // Capture 2a: Modèle, Image de départ, Finesse; never a format, a size in pixels nor a length.
  assert.deepEqual([rows['Modèle'], rows['Image de départ'], rows['Finesse'], rows['Seed']], [
    'TRELLIS',
    'PRISE 3',
    'Normale',
    '7',
  ]);
  for (const label of ['Format', 'Résolution', 'Durée', 'Image agrandie']) assert.equal(label in rows, false, label);
  // Its picture shown, never its GLB; this browser cannot turn it: said, the picture stays.
  assert.deepEqual([$('original-image').src, $('original-image').hidden], ['/media/pictures/lampe', false]);
  assert.equal($('media-error').textContent, 'Ce navigateur ne sait pas montrer un objet 3D.');
  // « Télécharger » gives its GLB, under its name.
  assert.equal($('media-download').disabled, false);
  $('media-download').onclick();
  assert.deepEqual(saved, [['/media/generated/lampe.glb', 'lampe.glb']]);
  $('original-close').onclick();
});

test('(0.6.598) a take opened: its thumbnail at once, its original once decoded; ‹ › keeps the originals', async t => {
  // A browser that decodes when it is told to.
  const decoding = [],
    images = [],
    previous = globalThis.Image,
    revoke = URL.revokeObjectURL,
    revoked = [],
    asked = [],
    tick = () => new Promise(resolve => setTimeout(resolve, 0));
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
  URL.revokeObjectURL = url => revoked.push(url);
  t.after(() => {
    globalThis.Image = previous;
    URL.revokeObjectURL = revoke;
  });
  const { ui, $ } = await fixture(t, {
    gallery: (route, options) => {
      asked.push([route, options.priority]);
      return new Response(new Blob(['png ' + route], { type: 'image/png' }));
    },
  });
  const take = (id, extra = {}) => ({
      id,
      conversationId: 'c',
      workflowName: 'Krea 2',
      prompt: 'Prise ' + id,
      parameters: { width: 1024, height: 768 },
      outputs: [{ source: { filename: id + '.png' }, thumbUrl: '/media/thumbs/' + id, take: 1, ...extra }],
    }),
    tinted = { thumbUrl: undefined, colors: ['#101010', '#202020', '#303030', '#404040'] },
    list = [take('a'), take('b'), take('c', tinted)],
    around = { list: () => list, at: () => 0 },
    stage = $('media-stage'),
    image = $('original-image');
  const opening = ui.viewOutput(list[0], 0, undefined, around);
  await tick();
  // At once, its thumbnail as the picture of the stage; its original asked first, not shown before it is decoded.
  assert.deepEqual([stage.style['--media-still'], stage.marks.has('has-still')], ['url("/media/thumbs/a")', true]);
  assert.deepEqual(asked, [['gallery/c/a/0', 'high']]);
  assert.deepEqual([image.hidden, image.src], [true, undefined]);
  // The thumbnail of the take after it, read ahead.
  assert.deepEqual(images.filter(item => /thumbs/.test(item.src)).map(item => item.src), ['/media/thumbs/b']);
  decoding.shift()();
  await opening;
  const first = image.src;
  assert.match(first, /^blob:/);
  assert.deepEqual([image.hidden, image.marks.has('is-coming'), $('media-download').disabled], [false, false, false]);
  assert.ok($('media-metadata').children.some(item => item.textContent === '1024 × 768'));
  // ›: its thumbnail at once, the picture of the take before gone.
  $('media-next').onclick();
  await tick();
  assert.deepEqual([stage.style['--media-still'], image.hidden], ['url("/media/thumbs/b")', true]);
  decoding.shift()();
  await tick();
  await tick();
  assert.match(image.src, /^blob:/);
  // ‹: the original of the first, kept, not read again.
  $('media-prev').onclick();
  await tick();
  await tick();
  assert.deepEqual([image.src, asked.length, decoding.length], [first, 2, 0]);
  // A take without a thumbnail: the gradient of its colors, under the grain, while it comes.
  const opened = ui.viewOutput(list[2], 0, undefined, { list: () => list, at: () => 2 });
  await tick();
  assert.deepEqual(
    [stage.marks.has('is-tinted'), stage.marks.has('has-still'), stage.style['--media-still']],
    [true, false, undefined],
  );
  assert.deepEqual([1, 2, 3, 4].map(at => stage.style['--tint-' + at]), ['#101010', '#202020', '#303030', '#404040']);
  decoding.shift()();
  await opened;
  // A clip: its thumbnail as its poster.
  const clip = {
    ...take('v'),
    mediaType: 'video',
    outputs: [{ source: { filename: 'v.mp4' }, originalUrl: '/v.mp4', thumbUrl: '/media/thumbs/v', take: 2 }],
  };
  await ui.viewOutput(clip, 0);
  assert.equal($('original-video').poster, '/media/thumbs/v');
  assert.equal(stage.marks.has('is-tinted'), false);
  // Closed: the originals kept are given up.
  $('original-close').onclick();
  assert.equal(revoked.length, 3);
  assert.ok(revoked.includes(first));
});
