import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setupSettingsGuard } from '../public/settings-guard.mjs';
import { setupCopy } from '../public/copy.mjs';
import { contextBudget, setupContextMeter } from '../public/context-meter.mjs';
import { countContext } from '../lib/context-count.mjs';
import { createApplication } from '../server.mjs';
function element() {
  return {
    open: false,
    disabled: false,
    textContent: '',
    hidden: false,
    dataset: {},
    style: {
      setProperty(name, value) {
        this[name] = value;
      },
    },
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    removeAttribute(name) {
      delete this.attributes[name];
    },
    listeners: {},
    addEventListener(name, fn) {
      (this.listeners[name] ??= []).push(fn);
    },
    emit(name, event = {}) {
      for (const fn of this.listeners[name] || []) fn(event);
    },
    showModal() {
      this.open = true;
    },
    close() {
      this.open = false;
      this.emit('close');
    },
  };
}
function settings() {
  const dialog = element(),
    confirmation = element(),
    keep = element(),
    discard = element(),
    saveButton = element();
  let draft = 'saved',
    saves = 0,
    ok = true;
  const guard = setupSettingsGuard({
    dialog,
    confirmation,
    keep,
    discard,
    saveButton,
    readDraft: () => draft,
    save: async () => {
      saves++;
      if (ok) {
        guard.markSaved();
        dialog.close();
      }
      return ok;
    },
  });
  dialog.showModal();
  guard.markSaved();
  return {
    guard,
    dialog,
    confirmation,
    keep,
    discard,
    saveButton,
    change: value => {
      draft = value;
    },
    saves: () => saves,
    fail: () => {
      ok = false;
    },
  };
}
test('settings close silently when unchanged, and a reverted draft is clean', () => {
  const ui = settings();
  ui.change('changed');
  assert.equal(ui.guard.isDirty(), true);
  ui.change('saved');
  assert.equal(ui.guard.isDirty(), false);
  ui.guard.requestClose();
  assert.equal(ui.dialog.open, false);
  assert.equal(ui.confirmation.open, false);
});
test('settings Escape offers keep, discard and save without losing an unsuccessful save', async () => {
  const ui = settings();
  ui.change('draft');
  let prevented = false;
  ui.dialog.emit('cancel', {
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(ui.confirmation.open, true);
  assert.equal(ui.dialog.open, true);
  ui.keep.onclick();
  assert.equal(ui.confirmation.open, false);
  assert.equal(ui.guard.isDirty(), true);
  ui.guard.requestClose();
  ui.fail();
  await ui.saveButton.onclick();
  assert.equal(ui.saves(), 1);
  assert.equal(ui.dialog.open, true);
  assert.equal(ui.guard.isDirty(), true);
  let closed = 0;
  ui.guard.requestClose(() => closed++);
  ui.discard.onclick();
  assert.equal(ui.dialog.open, false);
  assert.equal(closed, 1);
  const saved = settings();
  saved.change('new');
  saved.guard.requestClose(() => closed++);
  await saved.saveButton.onclick();
  assert.equal(saved.dialog.open, false);
  assert.equal(saved.guard.isDirty(), false);
  assert.equal(closed, 2);
});
test('Escape in the warning preserves settings and cancels the deferred action', () => {
  const ui = settings();
  ui.change('draft');
  let actions = 0;
  ui.guard.requestClose(() => actions++);
  ui.confirmation.emit('cancel', { preventDefault() {} });
  assert.equal(ui.dialog.open, true);
  assert.equal(ui.confirmation.open, false);
  assert.equal(actions, 0);
});
test('copying a quote uses its text and copying code excludes labels and fence markers', async () => {
  for (const code of [false, true]) {
    const root = element(),
      label = { textContent: 'Copier' },
      button = element(),
      writes = [],
      announcements = [];
    root.contains = target => target === button;
    button.querySelector = () => label;
    button.hasAttribute = () => code;
    button.closest = () => ({
      querySelector: () =>
        code
          ? { textContent: '<div>é & **literal**</div>' }
          : { nodeType: 3, textContent: 'Un prompt en texte simple.' },
    });
    setupCopy(root, { writeText: async text => writes.push(text), announce: text => announcements.push(text) });
    await root.listeners.click[0]({ target: { closest: () => button } });
    assert.deepEqual(writes, [code ? '<div>é & **literal**</div>' : 'Un prompt en texte simple.']);
    assert.equal(label.textContent, 'Copié');
    assert.match(announcements[0], /copié/);
  }
});
test('clipboard failure never reports success and restores the button', async () => {
  const root = element(),
    button = element(),
    label = { textContent: 'Copier' },
    announcements = [];
  root.contains = () => true;
  button.querySelector = () => label;
  button.hasAttribute = () => true;
  button.closest = () => ({ querySelector: () => ({ textContent: 'code' }) });
  setupCopy(root, {
    writeText: async () => {
      throw Error('Denied');
    },
    announce: text => announcements.push(text),
  });
  await root.listeners.click[0]({ target: { closest: () => button } });
  assert.equal(button.disabled, false);
  assert.equal(label.textContent, 'Copier');
  assert.match(announcements[0], /indisponible/);
});
test('context gauge fills only with used tokens, regardless of response reservation', () => {
  assert.equal(contextBudget({ used: 0, capacity: 65536, reserved: 32768 }).occupied, 0);
  assert.equal(contextBudget({ used: 8192, capacity: 65536, reserved: 32768 }).occupied, 12.5);
  assert.equal(contextBudget({ used: 5000, capacity: 10000, reserved: 4096 }).warning, '');
  assert.equal(contextBudget({ used: 9000, capacity: 10000, reserved: 0 }).warning, 'near');
  assert.equal(contextBudget({ used: 10000, capacity: 10000, reserved: 0 }).warning, 'full');
  const unknown = contextBudget({ used: null, capacity: 8192, reserved: 4096 });
  assert.equal(unknown.used, null);
  assert.equal(unknown.occupied, 0);
  assert.equal(unknown.warning, '');
});

test('(0.6.454) the bubble of the ring: the share in whole percents, the tokens in mono, the warning in amber; how it is counted for screen readers alone', () => {
  // agent-studio-maquette.md (25/11): « Contexte utilisé : 18 % », then « ≈ 1 475 / 8 192 tokens », then at 90 % and
  // more « Contexte presque rempli. », at 100 % « Contexte saturé. ».
  const box = element();
  let result = {};
  const meter = setupContextMeter({
    $: () => box,
    api: async () => Response.json(result),
    getRequest: () => null,
    getConfig: () => ({ contextSize: 8192 }),
    isReady: () => false,
    isBusy: () => false,
  });
  const said = (prompt_tokens, completion_tokens = 0) => {
    meter.observe({ usage: { prompt_tokens, completion_tokens } });
    return [box.title.split('\n'), box.dataset.tipLines, box.dataset.warning, box.style['--context-used']];
  };
  const tokens = value => new Intl.NumberFormat('fr-FR').format(value) + ' / 8 192 tokens';
  assert.deepEqual(said(1475), [['Contexte utilisé : 18 %', tokens(1475)], 'plain mono', '', String((100 * 1475) / 8192)]);
  // Never « 90 % » before the amber, nor « 100 % » before it is full: whole percents counted down.
  assert.deepEqual(said(7372).slice(0, 3), [['Contexte utilisé : 89 %', tokens(7372)], 'plain mono', '']);
  assert.deepEqual(said(7373).slice(0, 3), [['Contexte utilisé : 90 %', tokens(7373), 'Contexte presque rempli.'], 'plain mono warn', 'near']);
  assert.deepEqual(said(8191).slice(0, 3), [['Contexte utilisé : 99 %', tokens(8191), 'Contexte presque rempli.'], 'plain mono warn', 'near']);
  assert.deepEqual(said(8000, 900), [['Contexte utilisé : 100 %', tokens(8900), 'Contexte saturé.'], 'plain mono warn', 'full', '100']);
  // How it is counted: no more in the bubble, still for screen readers.
  assert.match(box.attributes['aria-valuetext'], /^Contexte utilisé : 8.900 \/ 8.192 tokens \(100 %\)\. Messages envoyés et réponses, avec les consignes et outils inclus dans cette conversation\. Contexte saturé\.$/);
  assert.doesNotMatch(box.title, /Messages envoyés/);
});

test('(0.6.454) the bubble of the ring says « ≈ » or « ≥ » before an estimate; without a count, one line', async () => {
  const box = element();
  let answer = {};
  const meter = setupContextMeter({
    $: () => box,
    api: async () => Response.json(answer),
    getRequest: () => ({ messages: [{ role: 'user', content: 'Sent' }] }),
    getConfig: () => ({ contextSize: 8192 }),
    isReady: () => true,
    isBusy: () => false,
    delay: 0,
  });
  const count = async value => {
    answer = value;
    meter.schedule();
    await new Promise(resolve => setTimeout(resolve, 10));
    return [box.title, box.dataset.tipLines];
  };
  assert.deepEqual(await count({ used: 1475, precision: 'estimated' }), ['Contexte utilisé : 18 %\n≈ 1 475 / 8 192 tokens', 'plain mono']);
  assert.deepEqual(await count({ used: 1475, precision: 'text-only' }), ['Contexte utilisé : 18 %\n≥ 1 475 / 8 192 tokens', 'plain mono']);
  assert.match(box.attributes['aria-valuetext'], /le coût des images est inconnu/);
  assert.deepEqual(await count({}), ['Contexte utilisé : comptage indisponible.', 'plain']);
  assert.match(box.attributes['aria-valuetext'], /^Contexte utilisé : comptage indisponible\. Le comptage nécessite un moteur prêt et compatible\.$/);
  meter.pause();
});

test('the context gauge is its ring alone: no figure beside it (16/11); the share stays in its bubble', async () => {
  const { readFile } = await import('node:fs/promises');
  const read = async name => readFile(new URL('../public/' + name, import.meta.url), 'utf8');
  assert.doesNotMatch(await read('index.html'), /context-figure/);
  assert.doesNotMatch(await read('moodix.css'), /context-figure/);
  const box = { style: { setProperty: (name, value) => (box.style[name] = value) }, dataset: {}, setAttribute() {}, removeAttribute() {} };
  let asked = [];
  setupContextMeter({
    $: id => (asked.push(id), id === 'context-meter' ? box : null),
    api: async () => ({ json: async () => ({}) }),
    getRequest: () => null,
    getConfig: () => ({ contextSize: 10000 }),
    isReady: () => false,
    isBusy: () => false,
  }).observe({ usage: { prompt_tokens: 2000, completion_tokens: 500 } });
  assert.deepEqual(asked, ['context-meter']);
  // (0.6.454) The share from 0 to 100, without a unit: the arcs of the ring are drawn on a length of 100.
  assert.equal(box.style['--context-used'], '25');
  assert.equal(box.title, 'Contexte utilisé : 25 %\n2 500 / 10 000 tokens');
});

test('no text of the interface is smaller than 12 px', async () => {
  // The whole of the one sheet (moodix.css, 0.5.122): its sizes by name, the smallest 12 px.
  const sheet = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  assert.match(sheet, /--size-1: 12px;\n {2}--size-2: 13px;\n {2}--size-3: 14px;\n {2}--size-4: 16px;/);
  for (const css of [sheet]) {
    // By `font-size` or by the `font` shorthand, whose size comes first on its own line.
    const small = [...css.matchAll(/font(?:-size)?:\s*(?:clamp\()?([\d.]+)px/g)].filter(
      ([, size]) => Number(size) < 12,
    );
    assert.deepEqual(
      small.map(([found]) => found),
      [],
      css.slice(0, 40),
    );
  }
  // (0.6.144) The second step of the montage wrote its sizes in the `font` shorthand, after a weight,
  // which the reading above does not see: several texts were under 12 px. Read here for its rules.
  const step = sheet.slice(sheet.indexOf('Montage, étape 2 (0.6.142)'));
  assert.ok(step.length > 2000 && step.length < sheet.length / 2);
  const under = [...step.matchAll(/([^{}]+)\{[^{}]*font:\s*\d+ ([\d.]+)px[^{}]*\}/g)].filter(([rule, , size]) => Number(size) < 12 && !(Number(size) === 10.5 && /letter-spacing: 0\.\d+em/.test(rule) && /text-transform: uppercase/.test(rule)));
  assert.deepEqual(under.map(([, selector, size]) => selector.trim() + ' ' + size), []);
  // A bare <small> does not fall back on the browser's « smaller » (11,7 px in a 14 px page).
  assert.match(sheet, /\nsmall \{\s+font-size: var\(--size-1\);/);
  // One exception, decided on 16/11: the small capitals of the labels (« SORTIE », « PRISE 4 »,
  // « PROPOSITION · VIDÉO »), 10,5 px as in the maquette, always with their spacing.
  assert.match(sheet, /--size-label: 10\.5px;/);
  const labels = [...sheet.matchAll(/[^{}]*\{[^{}]*var\(--size-label\)[^{}]*\}/g)].map(([rule]) => rule);
  assert.ok(labels.length > 10);
  for (const rule of labels) assert.match(rule, /letter-spacing: 0\.\d+em/, rule);
  // (21/11, decision 2 of the simple interface) The words that name a piece are no labels: 12 px, under
  // the images of a card of the Chat (« DÉBUT », « SUJET 1 »), on the track IMAGES of the Bobine (« Début »,
  // « Fin ») and under a slot a take is carried over (« FIN », « REMPLACER »).
  const naming = [
    /\n\.proposal-input figcaption \{[^}]*\}/,
    /\n\.montage-photo-side \{[^}]*\}/,
    /\{[^{}]*content: attr\(data-name\);[^}]*\}/,
  ];
  for (const rule of naming)
    assert.match(sheet.match(rule)?.[0] ?? '', /\n {2}font: \d+ var\(--size-1\)\/1 /, String(rule));
});

test('the context meter ignores stale counts; its details are in its tooltip', async () => {
  const nodes = new Map(),
    $ = id => {
      if (!nodes.has(id)) nodes.set(id, element());
      return nodes.get(id);
    };
  const calls = [];
  let ready = true;
  const meter = setupContextMeter({
    $,
    api: (_route, body, options) => new Promise(resolve => calls.push({ body, options, resolve })),
    getRequest: () => ({ messages: [{ role: 'user', content: 'Sent' }] }),
    getConfig: () => ({ contextSize: 8192, maxOutputTokens: 4096 }),
    isReady: () => ready,
    isBusy: () => false,
    delay: 0,
  });
  const tick = () => new Promise(resolve => setTimeout(resolve, 8));
  meter.schedule();
  await tick();
  meter.schedule();
  await tick();
  assert.equal(calls[0].options.signal.aborted, true);
  calls[1].resolve(Response.json({ used: 6000, precision: 'text-only' }));
  await tick();
  assert.match($('context-meter').title, /≥.*6/);
  assert.equal($('context-meter').dataset.warning, '');
  assert.equal($('context-meter').attributes['aria-valuenow'], '6000');
  calls[0].resolve(Response.json({ used: 1, precision: 'exact' }));
  await tick();
  assert.match($('context-meter').title, /6/);
  ready = false;
  meter.schedule();
  await tick();
  assert.equal(calls.length, 2);
  assert.equal($('context-meter').attributes['aria-valuenow'], '6000');
  meter.pause();
});

test('a new conversation resets the gauge to zero and never counts an unsent draft', async () => {
  const nodes = new Map(),
    $ = id => {
      if (!nodes.has(id)) nodes.set(id, element());
      return nodes.get(id);
    };
  let request = null,
    id = null,
    calls = 0;
  const meter = setupContextMeter({
    $,
    api: async () => {
      calls++;
      return Response.json({ used: 1024, precision: 'exact' });
    },
    getRequest: () => request,
    getConversation: () => id,
    getConfig: () => ({ contextSize: 8192, maxOutputTokens: 4096 }),
    isReady: () => true,
    isBusy: () => false,
    delay: 0,
  });
  meter.schedule();
  await new Promise(resolve => setTimeout(resolve, 8));
  assert.equal(calls, 0);
  assert.equal($('context-meter').style['--context-used'], '0');
  id = 'first';
  request = { messages: [{ role: 'user', content: 'Sent' }] };
  meter.schedule();
  await new Promise(resolve => setTimeout(resolve, 8));
  assert.equal(calls, 1);
  assert.equal($('context-meter').style['--context-used'], '12.5');
  meter.observe({ usage: { prompt_tokens: 1024, completion_tokens: 1024 } });
  assert.equal($('context-meter').style['--context-used'], '25');
  id = null;
  request = null;
  meter.schedule();
  assert.equal($('context-meter').style['--context-used'], '0');
  assert.equal($('context-meter').attributes['aria-valuenow'], '0');
  assert.equal(calls, 1);
  meter.pause();
});
async function countFixture(t, handler) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    requests.push({ path: req.url, body, authorization: req.headers.authorization });
    const result = handler(req.url, body);
    res.writeHead(result.status || 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result.body));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(
    () =>
      new Promise(resolve => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  );
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    apiKey: 'local-key',
    signal: AbortSignal.timeout(5000),
    requests,
  };
}
const payload = {
  messages: [
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Describe' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,image' } },
      ],
    },
  ],
  tools: [{ type: 'function' }],
  chat_template_kwargs: { enable_thinking: true },
};
test('native token counting forwards the exact chat inputs including vision and tools without generation', async t => {
  const fixture = await countFixture(t, () => ({ body: { input_tokens: 456 } }));
  assert.deepEqual(await countContext({ ...fixture, payload }), { used: 456, precision: 'exact' });
  assert.equal(fixture.requests.length, 1);
  assert.equal(fixture.requests[0].path, '/v1/chat/completions/input_tokens');
  assert.deepEqual(fixture.requests[0].body, payload);
  assert.equal(fixture.requests[0].authorization, 'Bearer local-key');
});
test('older engines count text without passing base64 to their tokenizer or claiming images were counted', async t => {
  const fixture = await countFixture(t, path =>
    path.includes('input_tokens')
      ? { status: 404, body: {} }
      : path === '/apply-template'
        ? { body: { prompt: 'formatted' } }
        : { body: { tokens: [1, 2, 3] } },
  );
  assert.deepEqual(await countContext({ ...fixture, payload }), { used: 3, precision: 'text-only' });
  assert.equal(fixture.requests[1].body.messages[0].content, 'Describe');
  assert.deepEqual(fixture.requests[1].body.tools, payload.tools);
  assert.equal(fixture.requests[2].body.content, 'formatted');
});
test('invalid native counts are rejected rather than displayed as zero', async t => {
  const fixture = await countFixture(t, () => ({ body: { input_tokens: -1 } }));
  await assert.rejects(countContext({ ...fixture, payload }), /Invalid token count/);
});
test('context API does not start a model and uses a ready local engine without starting chat inference', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'atelier-context-'));
  assert.equal(dirname(directory), tmpdir());
  const engineFile = fileURLToPath(new URL('./fixtures/fake-engine.mjs', import.meta.url));
  const app = await createApplication({
    port: 0,
    dataDir: directory,
    spawnProcess: (_cmd, args, options) => spawn(process.execPath, [engineFile, ...args], options),
  });
  t.after(async () => {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });
  const boot = await (await fetch(app.url + '/api/bootstrap')).json(),
    headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${boot.token}` };
  const api = (route, body) =>
    fetch(app.url + '/api/' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const input = { messages: [{ role: 'user', content: '' }] };
  let result = await (await api('context', input)).json();
  assert.equal(result.used, null);
  assert.equal((await (await api('status')).json()).state, 'stopped');
  const modelPath = join(directory, 'model.gguf');
  await writeFile(modelPath, Buffer.from('GGUF\x03\0\0\0'));
  await api('config', {
    enginePath: process.execPath,
    modelPath,
    projectorPath: '',
    contextSize: 8192,
    maxOutputTokens: 4096,
    gpuLayers: 0,
  });
  await api('start', {});
  const end = Date.now() + 10000;
  while ((await (await api('status')).json()).state !== 'ready') {
    if (Date.now() > end) assert.fail('Engine did not start');
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  result = await (await api('context', input)).json();
  assert.equal(result.used, 321);
  assert.equal(result.reserved, 4096);
  assert.equal(result.precision, 'exact');
  assert.equal((await (await api('status')).json()).busy, false);
  const completed = {
    messages: [
      { role: 'user', content: 'Sent' },
      { role: 'assistant', content: 'Answer' },
    ],
  };
  const counted = await api('context', completed);
  assert.equal(counted.status, 200);
  assert.equal((await counted.json()).used, 321);
  assert.equal((await api('chat', completed)).status, 400);
  assert.equal((await api('context', { messages: [] })).status, 400);
  assert.equal((await api('chat', input)).status, 400);
});

test('the whole box of the chat is where one writes: a click outside its buttons goes to the text (16/11)', async () => {
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const app = (await readFile(new URL('../public/app.js', import.meta.url), 'utf8')).replace(/\r\n/g, '\n'),
    from = app.indexOf("$('chat-form').addEventListener('click'"),
    source = app.slice(from, app.indexOf('});', from) + 3);
  assert.ok(from > 0);
  let click,
    focused = 0;
  const nodes = {
    'chat-form': { addEventListener: (type, listener) => type === 'click' && (click = listener) },
    prompt: { focus: () => focused++ },
  };
  runInNewContext(source, { $: id => nodes[id] });
  // What is under the pointer: itself or one of its parents is a button, a field, an attachment… or not.
  const on = inside => ({ target: { closest: selector => (inside && selector.split(', ').includes(inside) ? {} : null) } });
  click(on(null));
  assert.equal(focused, 1, 'the edge of the box, the row of its tools');
  for (const control of ['button', 'textarea', 'input', 'label', '.attachments > *']) click(on(control));
  assert.equal(focused, 1, 'a button keeps its own job');
});

test('the time of a turn is written at the top right of its message, on the line of its takes when it has some (16/11)', async () => {
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const read = async name => (await readFile(new URL('../public/' + name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const app = await read('app.js'),
    from = app.indexOf('function turnTime(view, started)'),
    source = app.slice(from, app.indexOf('\n}\n', from) + 3);
  const classes = [],
    attributes = {},
    view = {
      note: { textContent: '', classList: { add: name => classes.push(name) } },
      generations: { setAttribute: (name, value) => (attributes[name] = value) },
    };
  const { thoughtTime } = await import('../public/reflection.mjs');
  const context = { performance: { now: () => 118300 }, thoughtTime };
  runInNewContext(source + '\nthis.turnTime = turnTime;', context);
  context.turnTime(view, 2000);
  // 116.3 s: past a minute, as the lengths are written (16/11).
  assert.equal(view.note.textContent, '1:56');
  assert.deepEqual(classes, ['is-time']);
  assert.deepEqual(attributes, { 'data-time': '1:56' });
  // Under a minute, in seconds as before.
  context.turnTime(view, 101000);
  assert.equal(view.note.textContent, '17.3 s');
  context.turnTime(view, 58340);
  assert.equal(view.note.textContent, '1:00', 'never « 60.0 s »');
  // Both ends of a turn go through it, and its quiet end after a creation (0.6.99); nothing else writes
  // a time under the message.
  assert.equal(app.match(/turnTime\(view, started\)/g).length, 4);
  assert.doesNotMatch(app.replace(source, ''), /toFixed\(1\)\} s`/);
  const css = await read('moodix.css');
  // At the right of the line of the takes, at their right edge; else at the top right of the message.
  assert.match(css, /#messages \.generation-grid\[data-takes\] \{[^}]*position: relative;[^}]*width: fit-content;/);
  assert.match(css, /#messages \.generation-grid\[data-takes\]\[data-time\]::after \{[^}]*content: attr\(data-time\);[^}]*position: absolute;[^}]*top: 0;[^}]*right: 0;/);
  assert.match(css, /#messages \.message\.assistant > \.message-note\.is-time \{[^}]*position: absolute;[^}]*top: 4px;[^}]*right: 0;/);
  assert.match(css, /:has\(> \.generation-grid\[data-takes\]\[data-time\]\) > \.message-note\.is-time \{[^}]*display: none;/);
});

test('every progress of a take is handed on with its time: the card, the Studio and the miniature count as the server does (0.6.93)', async () => {
  const read = async name => (await readFile(new URL('../public/' + name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  for (const name of ['app.js', 'take-recovery.mjs', 'studio.mjs', 'generation-ui.mjs']) {
    const source = await read(name);
    // A progress handed on with its first three values only loses the count of the server (its fourth).
    assert.doesNotMatch(source, /\((?:progress|label|value), fraction, preview\)/, name);
  }
  // The page that follows a job hands its count on, as /api/tools/job gives it.
  assert.match(await read('generation-runtime.mjs'), /onProgress\(job\.progress, job\.fraction, job\.previewUrl, job\.elapsed\)/);
});

test('the picture of a plan of the montage is never stretched to the width of the plan (0.6.145)', async () => {
  // (His words of 20/11 with a capture, « c'est trop zoomé »: a portrait clip of 19,7 s, its small picture
  // made to cover a plan 1100 px wide: a blurred band of a few pixels of it. Whole at the height of the
  // track and repeated along the plan, as the pictures of a film, whatever the length of the plan.)
  const sheet = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const rule = selector => {
    const at = sheet.lastIndexOf('\n' + selector + ' {');
    assert.ok(at >= 0, selector);
    return sheet.slice(at, sheet.indexOf('}', at));
  };
  for (const selector of ['.montage-piece:not(.is-sound):not(.is-todo)', '.montage-piece.is-todo.is-replacing:not(.is-making)']) {
    const made = rule(selector);
    assert.match(made, /background-size: auto 100%;/, selector);
    assert.match(made, /background-repeat: repeat-x;/, selector);
    assert.match(made, /background-position: left center;/, selector);
    assert.doesNotMatch(made, /cover/, selector);
  }
  // (The rule of the plans comes after the one that gave them « cover »: it is the one read.)
  assert.ok(sheet.lastIndexOf('\n.montage-piece:not(.is-sound):not(.is-todo) {') > sheet.indexOf('\n.montage-piece {'));
});

test('(0.6.198) a sentence that sends the user to a setting names where it is, as the screen names it; one assistant, « Moodix AI »', async () => {
  // (Vérification du 21/11, A1, A2, A5) The token was said to be in « Paramètres › Mise à jour », the own
  // llama-server in « Réglages › Génération › Moteur llama.cpp », and Paramètres › Génération said « Moodix Agent ».
  const read = async name => (await readFile(new URL('../' + name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const html = await read('public/index.html');
  // « Paramètres › <the tab of its panel> › <the title of its block> », read from the page itself.
  const placeOf = id => {
    const at = html.indexOf(`id="${id}"`),
      before = html.slice(0, at),
      [, panel, tab] = [...before.matchAll(/role="tabpanel" id="([^"]+)"[^>]*aria-labelledby="([^"]+)"/g)].at(-1),
      name = new RegExp(`id="${tab}"[^>]*><span class="settings-tab-label">([^<]+)</span>`).exec(html)[1],
      block = [...before.matchAll(/<h3>([^<]+)<\/h3>/g)].at(-1),
      // (0.6.650) In a sub-page of a tab, the place is that sub-page, as its title says it.
      page = [...before.matchAll(/data-settings-page="([^"]*)"/g)].at(-1),
      sub = page?.[1] ? /settings-panel-title">([^<]+)</.exec(html.slice(page.index))[1] : '';
    assert.ok(at > 0 && block.index > before.lastIndexOf(`id="${panel}"`), id);
    return { tab, path: `Paramètres › ${name} › ${sub || block[1]}` };
  };
  // (0.6.730) The token of Hugging Face is typed in one place: the page of its account in Paramètres › Cloud, drawn by
  // cloud-settings.mjs (its field « Jeton Hugging Face »); no field of it in the page itself.
  const token = { path: 'Paramètres › Cloud › Hugging Face' },
    engine = placeOf('engine-path'),
    cloud = await read('public/cloud-settings.mjs');
  assert.equal(engine.path, 'Paramètres › Application › Ordinateur et moteurs');
  assert.ok(cloud.includes("name: 'Hugging Face',") && cloud.includes("'Jeton Hugging Face'"));
  assert.doesNotMatch(html, /<input id="hf-token"/);
  // (0.6.650) llama.cpp to install: the engine of the chat and the dictation send there, where its line is.
  for (const name of ['lib/llm-profiles.mjs', 'lib/dictation.mjs']) assert.ok((await read(name)).includes(engine.path), name);
  // The Hugging Face token: the Bobine, the card of a missing file in the Chat, the server's refusal, the README.
  for (const name of ['public/montage.mjs', 'public/missing-file.mjs', 'lib/model-downloads.mjs']) {
    const said = [...(await read(name)).matchAll(/enregistrez votre jeton dans ([^.`]+)\./g)].map(([, where]) => where);
    assert.ok(said.length > 0, name);
    for (const where of said) assert.equal(where, token.path, name);
  }
  assert.ok((await read('README.md')).includes(`(**${token.path}**)`), 'README');
  // Their own llama-server: « Localiser le mien » on the line of llama.cpp (0.6.662), beside its field, opens its
  // picker (the buttons `data-file-kind` of app.js).
  const row = html.slice(html.indexOf('id="llama-row"'), html.indexOf('</div>', html.indexOf('id="llama-row"')));
  assert.match(row, /<input id="engine-path"/);
  assert.match(row, /data-file-kind="engine"[^>]*title="Utiliser votre propre llama-server">.*Localiser le mien<\/button>/);
  // « Moodix Agent » nowhere on a screen: the assistant is « Moodix AI », two lines further too.
  const { readdir } = await import('node:fs/promises');
  for (const name of (await readdir(new URL('../public/', import.meta.url))).filter(file => /\.(m?js|html)$/.test(file)))
    assert.doesNotMatch(await read('public/' + name), /Moodix Agent/, name);
});

test('(0.6.509, then 0.6.784) a token saved is said to the page of the model and to the cards; it is asked for where it serves', async () => {
  // (27/11, a new installation) « Télécharger » of a model behind a Hugging Face account opened « Mise à jour »
  // since 0.5.15, then the field at the foot of « Modèles » (0.6.479): the friend was never asked for an account.
  // It is asked for under the line of the model (maquette A, 28/11, native-workflow-ui.mjs). (0.6.730) The token is
  // typed in Paramètres › Cloud › Hugging Face alone; here, what the page does with the token saved there.
  const read = async name => (await readFile(new URL('../' + name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const html = await read('public/index.html'),
    app = await read('public/app.js'),
    start = app.indexOf('function tokenSaved('),
    shown = app.slice(start, app.indexOf('\n}', start));
  assert.ok(start > 0);
  assert.ok(shown.includes("document.dispatchEvent(new CustomEvent('moodix:token', { detail: { hasToken } }));"), shown);
  // The page of the model open is read again: its step 1 says « Fait ».
  assert.ok(shown.includes('void workflowsUI.refresh({ settings: false })'), shown);
  assert.ok(app.includes('onToken: hasToken => tokenSaved(hasToken),'));
  assert.doesNotMatch(app, /showTokenField/);
  // (0.6.784, retour du 05/12 : « ne demander le jeton que là où il sert ») No state of the token kept in the tab
  // « Modèles » any more (its block « Hugging Face », read as the settings opened): the download that needs it leads
  // to the list of Paramètres › Cloud, Hugging Face lit, and so does « Modèles cloud » without an account that creates.
  assert.doesNotMatch(html, /hf-token/);
  assert.doesNotMatch(app, /hf-token|renderToken|refreshToken/);
  assert.ok(app.includes("onGoToken: why => openCloudLit('huggingface', why),"));
  assert.ok(app.includes("onGoAccounts: why => openCloudLit('add', why),"));
  const from = app.indexOf('function openCloudLit('),
    lit = app.slice(from, app.indexOf('\n}', from));
  assert.ok(lit.includes("settingsTabs.select('cloud');") && lit.includes('state.cloudUI?.light(id, why)'), lit);
});

test('(0.6.479) its files all here on a new installation, Moodix says its engine is missing, not a file', async () => {
  const app = (await readFile(new URL('../public/app.js', import.meta.url), 'utf8')).replace(/\r\n/g, '\n'),
    from = app.indexOf('function missingFile('),
    said = app.slice(from, app.indexOf('missingFileCard({', from)),
    lacks =
      "request.missing.files.length ? (many ? 'des fichiers' : 'un fichier') : " +
      "'le moteur de génération de Moodix'";
  assert.ok(said.includes(lacks), said);
  assert.ok(said.includes('il lui manque ` +\n      `${lacks}.'), said);
});

test('(0.6.198) what the page says to the user calls a model « modèle », never « workflow », and says « agrandir », never « upscale »', async () => {
  // (Vérification du 21/11, A8) Reasons of a greyed button, errors, names read. In these files every sentence is
  // the user's; what the chat model reads is written elsewhere (app.js, lib/tool-*.mjs) and keeps its words.
  const files = ['public/output-actions.mjs', 'public/studio.mjs', 'public/native-workflow-ui.mjs', 'public/video-plan.mjs', 'lib/model-downloads.mjs'],
    french = /\b(?:[Aa]ucun|ce|du|le|les|un|des|de|dans|par) [Ww]orkflows?\b|d’upscale|\bupscale (?:image|vidéo)\b/;
  for (const name of files) {
    const lines = (await readFile(new URL('../' + name, import.meta.url), 'utf8')).split(/\r?\n/);
    assert.deepEqual(lines.filter(line => !/^\s*(?:\/\/|\*|\/\*\*)/.test(line) && french.test(line)), [], name);
  }
  // The refusals of routes only the page calls: a download, a model set back.
  const server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8'),
    catalog = await readFile(new URL('../lib/native-workflows.mjs', import.meta.url), 'utf8');
  assert.ok(server.includes("problem('Modèle introuvable.', 404)"));
  assert.ok(catalog.includes("invalid('Seul un modèle fourni et modifié peut être rétabli.')"));
});


test('(0.6.427) a request has ten minutes to arrive whole: a large video sent as a reference was cut after thirty seconds', async () => {
  // (Node looks at its connections every thirty seconds: no test can wait for a request to be cut.)
  const server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.match(server, /\n  server\.requestTimeout = 10 \* 60 \* 1000;\r?\n/);
  assert.equal(server.split('server.requestTimeout =').length, 2, 'set once');
  // Its headers keep their fifteen seconds: nothing of a request is long to arrive but its body.
  assert.match(server, /\n  server\.headersTimeout = 15000;\r?\n/);
});
