import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApplication } from '../server.mjs';
import { Gallery } from '../lib/gallery.mjs';
import { newMontage } from '../lib/montages.mjs';
import { setupInterfaceSettings } from '../public/interface-settings.mjs';
import { WATERMARKS, WATERMARK_DEFAULT, watermarkSetting } from '../public/watermark.mjs';

// (0.6.187) The watermark of the videos that go out of Moodix (claude_design/maquettes/watermark-maquette.md),
// set in Paramètres › Interface only, L'Éclipse by default (decision of 21/11).

test('the watermark: three choices, L’Éclipse when none is kept or what is kept cannot be read', () => {
  assert.deepEqual(WATERMARKS, ['aucun', 'eclipse', 'eclipse-nom']);
  assert.equal(WATERMARK_DEFAULT, 'eclipse');
  assert.deepEqual([undefined, null, '', 'logo', 'aucun', 'eclipse-nom'].map(watermarkSetting), ['eclipse', 'eclipse', 'eclipse', 'eclipse', 'aucun', 'eclipse-nom']);
});

class Element {
  constructor(tag = 'div', className = '', text = '') {
    Object.assign(this, { tag, className, textContent: text, children: [], attributes: {}, dataset: {}, style: {}, value: '' });
    const marks = new Set();
    this.classList = { toggle: (name, on) => (on ? marks.add(name) : marks.delete(name)) };
  }
  append(...items) {
    this.children.push(...items);
  }
  replaceChildren(...items) {
    this.children = items;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  focus() {
    globalThis.document.activeElement = this;
  }
}

function settings(t, { watermarks = 'segments' } = {}) {
  const previous = globalThis.document,
    nodes = new Map(),
    $ = id => {
      if (!nodes.has(id)) nodes.set(id, new Element('div', id));
      return nodes.get(id);
    };
  globalThis.document = { activeElement: null };
  t.after(() => {
    globalThis.document = previous;
  });
  const sent = [],
    // (0.6.800) Each choice made is told at once: the settings keep it then (app.js, the part « room »).
    told = [],
    ui = setupInterfaceSettings({
      onChange: () => told.push(mark()),
      $,
      node: (...args) => new Element(...args),
      api: async (route, body) => (sent.push([route, body]), Response.json({ preferences: body ?? {} })),
      root: { dataset: {}, style: { setProperty() {} } },
      watermarks,
    });
  const choices = () => $('watermark-choices').children,
    chosen = () => choices().filter(item => item.attributes['aria-checked'] === 'true').map(item => item.dataset.watermark);
  const mark = () => chosen()[0];
  return { ui, $, sent, told, choices, chosen };
}

test('Paramètres › Génération, « Ce qui sort de Moodix » (0.6.653): the three watermarks in a row of choices; L’Éclipse when none is kept', t => {
  const { ui, $, choices, chosen } = settings(t);
  ui.load({});
  assert.deepEqual(chosen(), ['eclipse']);
  assert.deepEqual(
    choices().map(item => [item.dataset.watermark, item.attributes.role, item.className, item.textContent]),
    [
      ['aucun', 'radio', 'settings-segment', 'Aucun'],
      ['eclipse', 'radio', 'settings-segment', 'L’Éclipse'],
      ['eclipse-nom', 'radio', 'settings-segment', 'L’Éclipse et le nom'],
    ],
  );
  assert.equal($('watermark-choices').attributes['aria-disabled'], 'false');
  assert.equal(ui.dirty(), false);
});

test('(0.6.801) under the line of the Watermark, its three examples: each shows its watermark, the one chosen marked, a click chooses it', t => {
  // (Léo, 05/12, on 0.6.780: the three examples had left with the pictures of Interface; back under the line.)
  const { ui, $, told, choices, chosen } = settings(t);
  ui.load({});
  const examples = () => $('watermark-examples').children,
    marked = () => examples().map(item => item.attributes['aria-pressed']);
  assert.deepEqual(
    examples().map(item => [item.tag, item.type, item.dataset.watermark, item.attributes['aria-label']]),
    [
      ['button', 'button', 'aucun', 'Exemple : Aucun'],
      ['button', 'button', 'eclipse', 'Exemple : L’Éclipse'],
      ['button', 'button', 'eclipse-nom', 'Exemple : L’Éclipse et le nom'],
    ],
  );
  // The picture of each, with its watermark laid on it (none on « Aucun »), and no word under it: the choice says them.
  assert.deepEqual(
    examples().map(item => [item.children.length, item.children[0].className, item.children[0].children.map(laid => laid.src)]),
    [
      [1, 'watermark-frame', []],
      [1, 'watermark-frame', ['/assets/watermark-eclipse.svg']],
      [1, 'watermark-frame', ['/assets/watermark-eclipse-nom.svg']],
    ],
  );
  assert.deepEqual(marked(), ['false', 'true', 'false']);
  // The choice stays, in its three words; the examples are not a second group of choices for a screen reader.
  assert.deepEqual(choices().map(item => item.attributes.role), ['radio', 'radio', 'radio']);
  assert.equal(examples().some(item => item.attributes.role === 'radio'), false);
  // A click on an example chooses it, as its word does: told at once (the settings keep it then).
  examples()[2].onclick();
  assert.deepEqual([chosen(), marked(), told], [['eclipse-nom'], ['false', 'false', 'true'], ['eclipse-nom']]);
  choices()[0].onclick();
  assert.deepEqual([chosen(), marked()], [['aucun'], ['true', 'false', 'false']]);
  // Made on the keyboard, the choice keeps the focus on the example drawn in its place.
  const last = examples()[1];
  last.focus();
  last.onclick();
  assert.notEqual(examples()[1], last, 'drawn again');
  assert.equal(globalThis.document.activeElement, examples()[1]);
});

test('the first launch keeps them on their pictures, each its name under it; L’Éclipse chosen when none is kept', t => {
  const { ui, choices, chosen } = settings(t, { watermarks: 'pictures' });
  ui.load({});
  assert.deepEqual(chosen(), ['eclipse']);
  assert.deepEqual(
    choices().map(item => [item.dataset.watermark, item.attributes.role, item.children.at(-1).textContent]),
    [
      ['aucun', 'radio', 'Aucun'],
      ['eclipse', 'radio', 'L’Éclipse'],
      ['eclipse-nom', 'radio', 'L’Éclipse et le nom'],
    ],
  );
  // The picture of each, with its watermark laid on it (none on « Aucun »).
  assert.deepEqual(
    choices().map(item => item.children[0].children.map(laid => laid.src)),
    [[], ['/assets/watermark-eclipse.svg'], ['/assets/watermark-eclipse-nom.svg']],
  );
  assert.equal(ui.dirty(), false);
});

test('(0.6.800) the watermark chosen is told at once and kept alone if the room is as it was; refused, the one kept comes back', async t => {
  const { ui, sent, told, choices, chosen } = settings(t);
  ui.load({ room: 'velours' }, 'eclipse-nom');
  assert.deepEqual(chosen(), ['eclipse-nom']);
  choices()[0].onclick();
  assert.deepEqual(chosen(), ['aucun']);
  assert.equal(ui.dirty(), true);
  assert.deepEqual(told, ['aucun']);
  await ui.save();
  assert.deepEqual(sent, [['preferences', { watermark: 'aucun' }]]);
  assert.equal(ui.dirty(), false);
  // Changed, and its save refused: what was kept (the settings take it back, settings-autosave.mjs).
  choices()[1].onclick();
  ui.revert();
  assert.deepEqual(chosen(), ['aucun']);
  assert.equal(ui.dirty(), false);
});

test('« Rétablir les réglages par défaut » of Interface puts the room back, not the watermark of Génération (0.6.653)', t => {
  const { ui, $, chosen } = settings(t);
  ui.load({ room: 'nuit' }, 'aucun');
  $('room-reset').onclick();
  assert.deepEqual(chosen(), ['aucun']);
  assert.equal(ui.dirty(), true, 'the room changed');
});

test('a choice made on the keyboard keeps the focus on the picture drawn in its place', t => {
  const { ui, choices } = settings(t, { watermarks: 'pictures' });
  ui.load({});
  const last = choices()[2];
  last.focus();
  last.onclick();
  assert.notEqual(choices()[2], last, 'drawn again');
  assert.equal(globalThis.document.activeElement, choices()[2]);
});

/** Moodix with an engine that only says what it was asked to assemble; a take and a bobine made of it. */
async function moodix(t, { before } = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'moodix-watermark-')),
    historyDir = join(folder, 'history'),
    outputDir = join(folder, 'output');
  t.after(() => rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const asked = [];
  // Always ready, closed or not: an engine not ready is started, and starting it first installs its
  // environment (Python, PyTorch…) in the folder of the test.
  const worker = {
    status() {
      return { state: 'ready', error: '', capabilities: {} };
    },
    async unload() {},
    async start() {
      throw new Error('this test never starts an engine');
    },
    async close() {},
    async release() {
      return { released: true, allocatedGiB: 0, kept: false };
    },
    async request(method, params) {
      if (method !== 'assemble') return {};
      asked.push(params);
      // (0.6.429) What a test holds a film on, while it asks for something else.
      await before?.(params);
      if (params.exportTo) return { outputs: [{ filename: params.exportTo.split('/').pop(), subfolder: 'bobines', type: 'export' }] };
      await mkdir(join(outputDir, 'video'), { recursive: true });
      await writeFile(join(outputDir, 'video', params.outputName + '.mp4'), 'film');
      return { jobId: params.id, outputs: [{ filename: params.outputName + '.mp4', subfolder: 'video', type: 'output', width: params.width, height: params.height }], metadata: {} };
    },
  };
  // (`launcher`: a relaunch a test asks for, were it accepted, starts nothing on this computer.)
  const launcher = () => {};
  let app = await createApplication({ port: 0, dataDir: folder, historyDir, outputDir, generationWorker: worker, launcher });
  t.after(() => app.close());
  let token = (await (await fetch(`${app.url}/api/bootstrap`)).json()).token;
  const call = async (route, body) => {
    const response = await fetch(`${app.url}/api/${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  };
  assert.equal((await call('preferences', { saveHistory: true })).status, 200);
  const talk = randomUUID(),
    plan = randomUUID();
  assert.equal((await call('history/save', { id: talk, messages: [{ role: 'user', content: 'Le pêcheur' }] })).status, 200);
  await mkdir(outputDir, { recursive: true });
  await writeFile(join(outputDir, 'plan.png'), 'fichier');
  await new Gallery({ historyDir }).put(
    {
      id: plan,
      conversationId: talk,
      provider: 'native',
      mediaType: 'image',
      workflowId: 'basic',
      workflowName: 'Basic',
      prompt: 'Le pêcheur',
      parameters: {},
      createdAt: '2026-11-21T10:00:00.000Z',
      outputs: [{ source: { filename: 'plan.png', subfolder: '', type: 'output' } }],
    },
    { persist: true },
  );
  const bobine = {
    ...newMontage({ name: 'Le pêcheur' }),
    plans: [{ id: randomUUID(), kind: 'image', source: { conversationId: talk, runId: plan, output: 0 }, from: 0, to: 2, frame: 'fit' }],
    sounds: [],
  };
  assert.equal((await call('montages/save', { project: 'inbox', montage: bobine })).status, 200);
  const restart = async () => {
    await app.close();
    app = await createApplication({ port: 0, dataDir: folder, historyDir, outputDir, generationWorker: worker, launcher });
    const boot = await (await fetch(`${app.url}/api/bootstrap`)).json();
    token = boot.token;
    return boot;
  };
  return { call, asked, talk, bobine, folder, restart };
}

test('both exports of the Bobine carry the watermark of Paramètres › Interface, L’Éclipse by default; the film says it carries one', async t => {
  const { call, asked, talk, bobine, folder, restart } = await moodix(t);
  const film = () => call('montages/export', { project: 'inbox', id: bobine.id, conversation: talk }),
    takes = () => call('montages/export-takes', { project: 'inbox', id: bobine.id });
  // Nothing chosen: L'Éclipse, on the film and on each file of « Un fichier par prise ».
  const made = await film();
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal((await takes()).status, 200);
  assert.deepEqual(asked.map(request => request.watermark), ['eclipse', 'eclipse']);
  const { body: listed } = await call('library?images=0');
  const kept = listed.runs.find(run => run.id === made.body.id);
  assert.equal(kept?.parameters?.watermark, 'eclipse');
  // « L'Éclipse et le nom », then « Aucun »: nothing is asked of it then, and the film says nothing of one.
  assert.equal((await call('preferences', { watermark: 'eclipse-nom' })).body.preferences.watermark, 'eclipse-nom');
  await film();
  assert.equal(asked.at(-1).watermark, 'eclipse-nom');
  assert.equal((await call('preferences', { watermark: 'aucun' })).status, 200);
  const plain = await film();
  await takes();
  assert.deepEqual(asked.slice(-2).map(request => 'watermark' in request), [false, false]);
  const again = (await call('library?images=0')).body.runs.find(run => run.id === plain.body.id);
  assert.equal('watermark' in (again?.parameters ?? {}), false);
  // Kept for the next start.
  assert.equal(JSON.parse(await readFile(join(folder, 'preferences.json'), 'utf8')).watermark, 'aucun');
  assert.equal((await restart()).preferences.watermark, 'aucun');
  await film();
  assert.equal('watermark' in asked.at(-1), false);
});

test('the preferences take one of the three watermarks only, and say none before one is chosen', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'moodix-watermark-'));
  t.after(() => rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  // Kept before 0.6.187, or damaged: not said, L'Éclipse is the one (watermarkSetting).
  await writeFile(join(folder, 'preferences.json'), JSON.stringify({ theme: 'dark', saveHistory: true, watermark: '../logo.png' }));
  const app = await createApplication({ port: 0, dataDir: folder });
  t.after(() => app.close());
  const boot = await (await fetch(`${app.url}/api/bootstrap`)).json();
  assert.equal('watermark' in boot.preferences, false);
  const send = body =>
    fetch(`${app.url}/api/preferences`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${boot.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  for (const wrong of ['logo', '', null, 1, { name: 'eclipse' }]) {
    const refused = await send({ watermark: wrong });
    assert.deepEqual([refused.status, (await refused.json()).error], [400, 'Watermark invalide.'], JSON.stringify(wrong));
  }
  for (const name of WATERMARKS) assert.equal((await (await send({ watermark: name })).json()).preferences.watermark, name);
});

// (0.6.193) The film exported from a bobine is a take of its project, with its watermark: laid on another bobine and
// exported, it received a second one (two in 9:16, one more opaque in 16:9). The engine is told which takes carry one
// already (their record says `parameters.watermark`), and lays none over them (runner/video/montage.py).
test('a take that is a film exported with a watermark is said to carry one, alone, and only when the new film has one (0.6.193)', async t => {
  const { call, asked, talk, bobine } = await moodix(t);
  const exported = async () => {
    const made = await call('montages/export', { project: 'inbox', id: bobine.id, conversation: talk });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    return made.body.id;
  };
  // A film with L'Éclipse (the default); of a picture only, nothing said of its take.
  const marked = await exported();
  assert.deepEqual(asked[0].plans.map(plan => 'watermarked' in plan), [false]);
  // A film without a watermark is a take as the others.
  assert.equal((await call('preferences', { watermark: 'aucun' })).status, 200);
  const plain = await exported();
  // Both on another bobine, between two takes of the picture.
  const picture = () => ({ id: randomUUID(), kind: 'image', source: bobine.plans[0].source, from: 0, to: 2, frame: 'fit' }),
    film = runId => ({ id: randomUUID(), kind: 'video', source: { conversationId: talk, runId, output: 0 }, from: 0, to: 2, frame: 'fit', volume: 1 });
  const again = { ...newMontage({ name: 'Compilation' }), plans: [picture(), film(marked), film(plain), picture()], sounds: [] };
  assert.equal((await call('montages/save', { project: 'inbox', montage: again })).status, 200);
  const exportAgain = async () => {
    const made = await call('montages/export', { project: 'inbox', id: again.id, conversation: talk });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    return asked.at(-1);
  };
  // « L'Éclipse et le nom » asked: said of the film that carries one, and of it alone.
  assert.equal((await call('preferences', { watermark: 'eclipse-nom' })).status, 200);
  const told = await exportAgain();
  assert.equal(told.watermark, 'eclipse-nom');
  assert.deepEqual(told.plans.map(plan => plan.watermarked), [undefined, true, undefined, undefined]);
  assert.deepEqual(told.plans.map(plan => 'watermarked' in plan), [false, true, false, false]);
  // (0.6.197) « Un fichier par prise »: each take alone in its file, with the watermark; but the film that
  // carries one already, asked without (it received a second one, as the film did before 0.6.193).
  const before = asked.length,
    takes = await call('montages/export-takes', { project: 'inbox', id: again.id });
  assert.deepEqual([takes.status, takes.body.files], [200, ['01.mp4', '02.mp4', '03.mp4', '04.mp4']]);
  assert.deepEqual(asked.slice(before).map(file => file.watermark), ['eclipse-nom', undefined, 'eclipse-nom', 'eclipse-nom']);
  assert.deepEqual(asked.slice(before).map(file => 'watermark' in file || 'watermarked' in file.plans[0]), [true, false, true, true]);
  // No watermark asked: nothing of it.
  assert.equal((await call('preferences', { watermark: 'aucun' })).status, 200);
  const none = await exportAgain();
  assert.equal('watermark' in none, false);
  assert.deepEqual(none.plans.map(plan => 'watermarked' in plan), [false, false, false, false]);
});


test('a film being assembled is an occupation: no relaunch, no closing « if idle », no other settings of the engine under it (0.6.429)', async t => {
  // « Redémarrer » or an update during an export closed the engine after 3 s: the film, minutes of work, was lost.
  let free;
  const held = new Promise(done => (free = done));
  const { call, asked, talk, bobine } = await moodix(t, { before: () => held });
  const film = call('montages/export', { project: 'inbox', id: bobine.id, conversation: talk });
  for (let tries = 0; !asked.length && tries < 200; tries++) await new Promise(done => setTimeout(done, 25));
  assert.equal(asked.length, 1, 'the engine is assembling');
  const boot = (await call('bootstrap')).body;
  let refused = await call('relaunch', { always: true });
  assert.deepEqual([refused.status, refused.body.error], [409, 'Termine l’opération en cours avant de relancer l’application.']);
  refused = await call('shutdown', { onlyIfIdle: true, installationId: boot.installationId, sourceRevision: boot.sourceRevision });
  assert.equal(refused.status, 409);
  const exporting = 'La Bobine exporte un film. Attendez sa fin.';
  refused = await call('settings', { generation: { ...boot.generation, pythonPath: 'C:/autre/python.exe' } });
  assert.deepEqual([refused.status, refused.body.error], [409, exporting]);
  // The settings of the page: refused only for what closes the engine (another Python). (0.6.664) Generation is no
  // longer switched off: asked so, it stays on, and nothing closes.
  refused = await call('settings', { config: boot.config, generation: { ...boot.generation, enabled: false } });
  assert.deepEqual([refused.status, refused.body.generation?.enabled], [200, true]);
  assert.equal((await call('settings', { config: boot.config, generation: boot.generation })).status, 200);
  // Still there, and the film is made.
  free();
  const made = await film;
  assert.equal(made.status, 200, JSON.stringify(made.body));
  // Once it is made nothing is refused for it any more.
  const after = await call('settings', { config: boot.config, generation: { ...boot.generation, enabled: false } });
  assert.notEqual(after.body.error, exporting);
  assert.equal(after.status, 200, JSON.stringify(after.body));
});
