import test from 'node:test';
import assert from 'node:assert/strict';
import { setupRemoteModels } from '../public/remote-llm-ui.mjs';
import { setupModelChoice, unusableOf } from '../public/model-choice.mjs';
const settled = async (times = 6) => {
  for (let i = 0; i < times; i++) await new Promise(resolve => setImmediate(resolve));
};

/** The few elements setupRemoteModels touches, without a browser (as in tests/openrouter.mjs). */
function fakePage() {
  const elements = new Map();
  const element = () => ({
    hidden: false,
    disabled: false,
    open: false,
    value: '',
    checked: false,
    placeholder: '',
    href: '',
    textContent: '',
    focused: false,
    children: [],
    classList: { toggle() {} },
    listeners: {},
    addEventListener(type, listener) {
      this.listeners[type] = listener;
    },
    replaceChildren(...children) {
      this.children = children;
    },
    append(...children) {
      this.children.push(...children);
    },
    setAttribute() {},
    focus() {
      this.focused = true;
    },
  });
  const $ = id => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const node = (tag, className = '', text = '') => Object.assign(element(), { tag, className, textContent: text });
  return { $, node, icon: () => element() };
}

/** A node of a page as far as the menu of the model uses it: a tree, simple selectors, the focus. */
class FakeNode {
  constructor(page, tag = 'div', className = '', text = '') {
    Object.assign(this, { page, tag, className, textContent: text, children: [], parent: null, hidden: false });
    Object.assign(this, { disabled: false, dataset: {}, style: {}, attributes: {}, listeners: {}, value: '', width: 0 });
    const self = this;
    this.classList = {
      toggle(name, on) {
        const names = new Set(self.className.split(/\s+/).filter(Boolean));
        if (on ?? !names.has(name)) names.add(name);
        else names.delete(name);
        self.className = [...names].join(' ');
      },
      contains: name => self.className.split(/\s+/).includes(name),
      add: name => self.classList.toggle(name, true),
      remove: name => self.classList.toggle(name, false),
    };
  }
  get ownerDocument() {
    return this.page;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  hasAttribute(name) {
    return name in this.attributes;
  }
  append(...nodes) {
    for (const item of nodes) {
      item.parent = this;
      this.children.push(item);
    }
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parent = null;
    this.children = [];
    this.append(...nodes);
    // The focus of a node taken out of the page goes to its body, as in a browser.
    if (this.page.activeElement && !this.page.body.contains(this.page.activeElement))
      this.page.activeElement = this.page.body;
  }
  contains(other) {
    for (let at = other; at; at = at.parent) if (at === this) return true;
    return false;
  }
  *walk() {
    for (const child of this.children) {
      yield child;
      yield* child.walk();
    }
  }
  matches(selector) {
    if (selector === 'button:not(:disabled)') return this.tag === 'button' && !this.disabled;
    if (selector === '[data-key]') return 'key' in this.dataset;
    if (selector.startsWith('.')) return this.className.split(/\s+/).includes(selector.slice(1));
    return this.tag === selector;
  }
  querySelectorAll(selector) {
    return [...this.walk()].filter(item => item.matches(selector));
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  addEventListener(type, listener, capture = false) {
    (this.listeners[type] ??= []).push({ listener, capture: Boolean(capture) });
  }
  removeEventListener(type, listener, capture = false) {
    this.listeners[type] = (this.listeners[type] ?? []).filter(
      item => item.listener !== listener || item.capture !== Boolean(capture),
    );
  }
  focus() {
    this.page.activeElement = this;
  }
  getBoundingClientRect() {
    return this.rect ?? { top: 0, bottom: 0, left: 0, right: 0, width: this.width, height: 0 };
  }
  setSelectionRange() {}
}
/** A key pressed where the focus is: the page first (capture), then from the element up. */
function press(page, key) {
  const event = {
    key,
    target: page.activeElement ?? page.body,
    stopped: false,
    preventDefault() {},
    stopPropagation() {
      this.stopped = true;
    },
  };
  const chain = [];
  for (let at = event.target; at; at = at.parent) chain.push(at);
  for (const at of [...chain].reverse())
    for (const { listener, capture } of at.listeners.keydown ?? []) if (capture && !event.stopped) listener(event);
  for (const at of chain)
    for (const { listener, capture } of at.listeners.keydown ?? []) if (!capture && !event.stopped) listener(event);
}
/**
 * (0.6.595) The pill of the bar of the chat, « Modèle Medium ⌄ », its menu of two lines and the two lists beside
 * it, in a page of their own; `options()` answers /api/remote/options.
 */
function modelMenu({
  status,
  options,
  choice = async () => ({}),
  view = { innerHeight: 720, innerWidth: 1280 },
  thinking = true,
  localName = 'Qwen 3.5',
  openModels = null,
}) {
  const page = new FakeNode(null, '#document');
  page.page = page;
  page.activeElement = null;
  page.body = new FakeNode(page, 'body');
  page.body.parent = page;
  const ids = {};
  ids['model-choice'] = new FakeNode(page, 'button', 'model-choice');
  for (const id of ['model-choice-text', 'effort-choice-text']) {
    ids[id] = new FakeNode(page, 'span');
    ids['model-choice'].append(ids[id]);
  }
  page.body.append(ids['model-choice']);
  for (const id of ['model-choice-menu', 'model-list-menu', 'effort-choice-menu']) {
    ids[id] = new FakeNode(page, 'div', 'glass-menu');
    ids[id].hidden = true;
    page.body.append(ids[id]);
  }
  let current = status,
    reflecting = thinking;
  const asked = [];
  const api = async (path, body) => {
    asked.push([path, body]);
    if (path.startsWith('remote/options')) return options();
    if (path === 'remote/choice') {
      const result = await choice(body);
      return Response.json(result);
    }
    throw Error('unexpected ' + path);
  };
  const control = setupModelChoice({
    $: id => ids[id],
    api,
    node: (tag, className = '', text = '') => new FakeNode(page, tag, className, text),
    getStatus: () => current,
    getThinking: () => reflecting,
    setThinking: on => (reflecting = on),
    getLocalName: () => localName,
    openModels,
    onStatus: next => (current = next),
    view,
  });
  const list = id => ({
    menu: ids[id],
    texts: () => [...ids[id].walk()].map(item => item.textContent),
    buttons: () => ids[id].querySelectorAll('button'),
    click: text => ids[id].querySelectorAll('button').find(item => item.textContent === text).onclick(),
  });
  /** A line of the menu, « Modèle » or « Réflexion »: under the pointer, or clicked. */
  const row = key => [...ids['model-choice-menu'].walk()].find(item => item.dataset.key === 'row:' + key);
  const hover = key => {
    for (const { listener } of row(key).listeners.pointerenter) listener();
  };
  return {
    page,
    control,
    asked,
    thinking: () => reflecting,
    button: ids['model-choice'],
    root: ids['model-choice-menu'],
    said: () => ids['model-choice-text'].textContent,
    level: () => ids['effort-choice-text'].textContent,
    row,
    hover,
    models: list('model-list-menu'),
    efforts: list('effort-choice-menu'),
    shown: () => ['model-choice-menu', 'model-list-menu', 'effort-choice-menu'].map(id => !ids[id].hidden),
  };
}
const optionsOf = (model, models, extra = {}) => ({
  preset: 'openrouter',
  model,
  effort: 'medium',
  efforts: models.find(item => item.id === model)?.efforts ?? [],
  models,
  error: '',
  ...extra,
});

// ——— À l'écran : les réglages ———

test('1 · a key of Claude typed, then « Enregistrer » of the settings: it is kept and Claude chosen', async () => {
  const { $, node, icon } = fakePage();
  let server = {
    connections: [],
    active: null,
    presets: { custom: { name: 'Autre', baseUrl: '', key: false } },
    chatgpt: {},
    openrouter: { pending: false, error: '' },
    claude: { library: 'ready', error: '' },
  };
  const calls = [];
  const api = async (path, body) => {
    calls.push([path, body]);
    if (path === 'remote') return Response.json(server);
    if (path === 'remote/provider') {
      const made = { id: 'k1', preset: 'claude', name: 'Claude', baseUrl: 'https://api.anthropic.com/v1' };
      server = { ...server, connections: [{ ...made, model: 'claude-opus-5-5', hasKey: true }], active: 'k1' };
      return Response.json({ ...server, status: { state: 'ready', remote: { id: 'k1' } } });
    }
    throw Error('unexpected ' + path);
  };
  const remote = setupRemoteModels({ $, api, node, icon, confirmFn: () => true });
  await remote.load();
  remote.rows(false)[1].children[0].onclick();
  const keyField = () => remote.rows(false)[1].children[2]?.children[0];
  keyField().value = 'sk-ant-typed-key-0123';
  // Something not saved: opening another service asks first (dirty()).
  assert.equal(remote.dirty(), true);
  // Its own « Enregistrer » (or Entrée) keeps it. (0.6.800) The settings have no « Enregistrer » of their own left.
  assert.equal(await remote.save(), true);
  assert.deepEqual(calls.find(([path]) => path === 'remote/provider')?.[1], {
    provider: 'claude',
    key: 'sk-ant-typed-key-0123',
  });
  assert.equal(remote.dirty(), false);
});

test('2 · a key being typed stays when the list is drawn again, or « Autre service » opened; a poll draws only a change', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { $, node, icon } = fakePage();
  const server = {
    connections: [],
    active: null,
    presets: { ollama: { name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', key: false } },
    chatgpt: { pending: true },
    openrouter: { pending: false, error: '' },
    claude: { library: 'ready', error: '' },
  };
  let drawn = 0;
  const remote = setupRemoteModels({
    $,
    api: async path => {
      if (path === 'remote') return Response.json(server);
      throw Error('unexpected ' + path);
    },
    node,
    icon,
    confirmFn: () => true,
    onChange: () => drawn++,
  });
  await remote.load();
  await settled();
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(5000);
    await settled();
  }
  // Waiting for ChatGPT, nothing changed: the list is not drawn again (its « Annuler » keeps the focus).
  assert.equal(drawn, 1);

  remote.rows(false)[1].children[0].onclick();
  const keyField = () => remote.rows(false)[1].children[2]?.children[0];
  keyField().value = 'sk-ant-half-typed';
  assert.equal(keyField().value, 'sk-ant-half-typed', 'drawn again, the field keeps what is typed');
  $('add-api').onclick();
  assert.equal(keyField().value, 'sk-ant-half-typed', '« Autre service » opened, the field keeps it too');
  server.chatgpt = { pending: false };
  t.mock.timers.tick(5000);
  await settled();
});

test('7 · « Autre service »: another service chosen takes its own address; opened and left as it was, nothing is to save', async () => {
  const { $, node, icon } = fakePage();
  const presets = {
    groq: { name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', key: true },
    mistral: { name: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', key: true },
    custom: { name: 'Autre', baseUrl: '', key: false },
  };
  const server = {
    connections: [
      {
        id: 'g1',
        preset: 'groq',
        name: 'Groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'llama-4',
        vision: false,
        hasKey: true,
      },
    ],
    active: null,
    presets,
    chatgpt: {},
    openrouter: { pending: false, error: '' },
    claude: { library: 'ready', error: '' },
  };
  const sent = [];
  const remote = setupRemoteModels({
    $,
    api: async (path, body) => (sent.push([path, body?.baseUrl]), Response.json(server)),
    node,
    icon,
    confirmFn: () => assert.fail('nothing is asked'),
  });
  await remote.load();
  // Its pencil: the editor opens on Groq, with nothing changed yet.
  remote.rows(false).at(-1).children[1].onclick();
  assert.equal($('api-url').value, 'https://api.groq.com/openai/v1');
  assert.equal(remote.dirty(), false);
  // Mistral chosen in the list of glass (no focus event reaches the list under it).
  $('api-preset').value = 'mistral';
  $('api-preset').listeners.change();
  assert.equal($('api-url').value, 'https://api.mistral.ai/v1', 'not a « Groq » that talks to Mistral');
  // (0.6.824) A service of the list: what changed is saved as it changes (0.6.790), with its own address; nothing
  // waits to be saved, and nothing is asked about it (before, « Annuler » and another service asked).
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(sent.at(-1), ['remote/save', 'https://api.mistral.ai/v1']);
  assert.equal(remote.dirty(), false);
});

// ——— À l'écran : le menu du modèle ———

const twoModels = [
  { id: 'm1', name: 'Modèle 1', efforts: ['low', 'medium', 'high'] },
  { id: 'm2', name: 'Modèle 2', efforts: ['low', 'medium', 'high'] },
];
const remoteOf = (model, effort = 'medium') => ({ id: 'c1', name: 'OpenRouter', model, effort });

test('3 · the menu of the model by the keyboard: a choice kept closes it, the focus back on the pill; Échap closes the list, then the menu, even while it reads', async () => {
  let kept = 'm1';
  const ui = modelMenu({
    status: { state: 'ready', remote: remoteOf('m1') },
    options: () => Response.json({ options: optionsOf(kept, twoModels) }),
    choice: async ({ model }) => {
      kept = model;
      return { options: optionsOf(model, twoModels), status: { state: 'ready', remote: remoteOf(model) } };
    },
  });
  await settled();
  ui.button.onclick();
  await settled();
  assert.deepEqual(ui.shown(), [true, false, false], 'the menu alone, no list yet');
  assert.equal(ui.page.activeElement, ui.row('model'), 'opened, the focus on its first line');
  // → opens the list of the line, the focus in it, on the one chosen.
  press(ui.page, 'ArrowRight');
  assert.deepEqual(ui.shown(), [true, true, false]);
  assert.equal(ui.page.activeElement?.textContent, 'Modèle 1');
  ui.models.click('Modèle 2');
  await settled();
  assert.equal(kept, 'm2');
  assert.deepEqual(ui.shown(), [false, false, false], 'kept: all of it closes');
  assert.equal(ui.page.activeElement, ui.button, 'the focus back on the pill');
  assert.equal(ui.said(), 'Modèle 2');
  // ↓ from one line to the next; ← back from a list to its line; Échap closes the list, then the menu.
  ui.button.onclick();
  await settled();
  press(ui.page, 'ArrowDown');
  assert.equal(ui.page.activeElement, ui.row('effort'));
  ui.row('model').onclick();
  assert.deepEqual(ui.shown(), [true, true, false]);
  press(ui.page, 'ArrowLeft');
  assert.deepEqual(ui.shown(), [true, false, false]);
  assert.equal(ui.page.activeElement, ui.row('model'));
  ui.row('model').onclick();
  press(ui.page, 'Escape');
  assert.deepEqual(ui.shown(), [true, false, false], 'Échap: the list first');
  assert.equal(ui.page.activeElement, ui.row('model'));
  press(ui.page, 'Escape');
  assert.deepEqual(ui.shown(), [false, false, false]);
  assert.equal(ui.page.activeElement, ui.button, 'closed, the focus is back on the pill');

  // A choice refused: the list stays, the focus on the one chosen.
  const refused = modelMenu({
    status: { state: 'ready', remote: remoteOf('m1') },
    options: () => Response.json({ options: optionsOf('m1', twoModels) }),
    choice: async () => {
      throw Error('Refusé.');
    },
  });
  await settled();
  refused.button.onclick();
  await settled();
  refused.row('model').onclick();
  refused.models.click('Modèle 2');
  await settled();
  assert.deepEqual(refused.shown(), [true, true, false]);
  assert.equal(refused.page.activeElement?.textContent, 'Modèle 1');

  // While its models are read, and when they cannot be: Échap closes it all the same.
  for (const options of [
    () => new Promise(() => {}),
    () => {
      throw Error('Le service ne répond pas.');
    },
  ]) {
    const reading = modelMenu({ status: { state: 'ready', remote: remoteOf('m1') }, options });
    await settled();
    reading.button.onclick();
    await settled();
    reading.row('model').onclick();
    assert.deepEqual(reading.shown(), [true, true, false]);
    press(reading.page, 'Escape');
    press(reading.page, 'Escape');
    assert.deepEqual(reading.shown(), [false, false, false]);
  }
});

test('4 · a list placed again at each drawing: as tall as the window lets it, never narrower than it was', async () => {
  const models = Array.from({ length: 20 }, (_, i) => ({
    id: `m${i + 1}`,
    name: `Modèle ${i + 1}`,
    efforts: ['low', 'medium', 'high'],
  }));
  const ui = modelMenu({
    status: { state: 'ready', remote: remoteOf('m1') },
    options: () => Response.json({ options: optionsOf('m1', models) }),
    view: { innerHeight: 400, innerWidth: 1280 },
  });
  await settled();
  ui.button.onclick();
  await settled();
  ui.models.menu.width = 420;
  ui.row('model').onclick();
  // 400 high: the list as tall as the window less its margins (8 px above and under).
  assert.equal(ui.models.menu.style.maxHeight, '384px');
  assert.equal(ui.models.menu.style.minWidth, '420px');
  // A filter typed: placed again; the list gets narrower, the menu does not jump.
  ui.models.menu.width = 260;
  const field = ui.models.menu.querySelector('.glass-menu-filter');
  field.value = 'Modèle 1';
  for (const { listener } of field.listeners.input) listener();
  assert.equal(ui.models.menu.style.minWidth, '420px');
  assert.equal(ui.models.buttons().length, 11, 'Modèle 1 and Modèle 10 to 19');
});

test('5 · as soon as the page opens, the pill says the name of the model and its level, in English', async () => {
  const ui = modelMenu({
    status: { state: 'ready', remote: { id: 'c1', name: 'ChatGPT', model: 'gpt-5.2', effort: 'high' } },
    options: () =>
      Response.json({
        options: {
          preset: 'chatgpt',
          model: 'gpt-5.2',
          effort: 'high',
          efforts: ['low', 'medium', 'high'],
          models: [{ id: 'gpt-5.2', name: 'GPT-5.2', efforts: ['low', 'medium', 'high'] }],
          error: '',
        },
      }),
  });
  await settled();
  assert.deepEqual(ui.shown(), [false, false, false], 'nothing opened');
  assert.deepEqual([ui.said(), ui.level()], ['GPT-5.2', 'High']);
  assert.equal(ui.button.getAttribute('aria-label'), 'Modèle : GPT-5.2 · ChatGPT. Réflexion : High');
});

test('6 · many models said so, the level never hidden by a long name, no tip over the open menu, ↑ to the last, a failure said alone', async () => {
  const many = Array.from({ length: 300 }, (_, i) => ({ id: `vendor/model-${i}`, name: `Modèle ${i}`, efforts: [] }));
  const ui = modelMenu({
    status: { state: 'ready', remote: { ...remoteOf('vendor/model-0'), effort: 'high' } },
    options: () => Response.json({ options: { ...optionsOf('vendor/model-0', many), effort: 'high' } }),
  });
  await settled();
  // The level in a span of its own, which the CSS never shrinks (the name of the model is cut instead).
  assert.equal(ui.level(), 'High');
  // In a list, a name longer than the list is wide (a local file of some fifty characters) is
  // cut short on its line, with no bar to scroll the list sideways; under the pointer or the
  // keyboard its line shows it whole, on as many lines as it takes.
  ui.button.onclick();
  await settled();
  ui.hover('model');
  assert.ok(
    ui.models.texts().some(text => /200 modèles montrés sur 300/.test(text)),
    'the models not shown are said',
  );
  assert.equal(ui.button.dataset.tip, undefined, 'no tip over the open menu');
  ui.models.menu.querySelector('.glass-menu-filter').focus();
  press(ui.page, 'ArrowUp');
  assert.equal(ui.page.activeElement, ui.models.buttons().at(-1), '↑ from the filter goes to the last');

  const failed = modelMenu({
    status: { state: 'ready', remote: remoteOf('m1') },
    options: () => {
      throw Error('OpenRouter ne donne pas la liste de ses modèles (erreur 503).');
    },
  });
  await settled();
  failed.button.onclick();
  await settled();
  failed.hover('model');
  assert.ok(failed.models.texts().includes('OpenRouter ne donne pas la liste de ses modèles (erreur 503).'));
  assert.equal(failed.models.texts().includes('Aucun modèle trouvé.'), false, 'the failure is said alone');
});

test('6 · « Modèle » and « Réflexion »: one list at a time beside the menu; the levels of the model; greyed with why; the local model', async () => {
  const models = [
    { id: 'm1', name: 'Modèle 1', efforts: ['low', 'medium', 'high'] },
    { id: 'm2', name: 'Modèle 2', efforts: [] },
  ];
  let kept = { model: 'm1', effort: 'medium' };
  const settings = [];
  const ui = modelMenu({
    status: { state: 'ready', remote: { ...remoteOf('m1'), effort: 'medium' } },
    options: () => Response.json({ options: { ...optionsOf(kept.model, models), effort: kept.effort } }),
    choice: async change => {
      kept = { ...kept, ...change, ...(change.model === 'm2' ? { effort: '' } : {}) };
      return {
        options: { ...optionsOf(kept.model, models), effort: kept.effort },
        status: { state: 'ready', remote: { ...remoteOf(kept.model), effort: kept.effort } },
      };
    },
    openModels: () => settings.push('ai'),
  });
  await settled();
  assert.deepEqual([ui.said(), ui.level()], ['Modèle 1', 'Medium']);
  // The two lines say the model and its level.
  ui.button.onclick();
  await settled();
  assert.deepEqual(
    ['model', 'effort'].map(key => ui.row(key).children.map(part => part.textContent)),
    [
      ['Modèle', 'Modèle 1', ''],
      ['Réflexion', 'Medium', ''],
    ],
  );
  // The pointer on « Modèle », then on « Réflexion »: never both lists at once.
  ui.hover('model');
  assert.deepEqual(ui.shown(), [true, true, false]);
  assert.equal(ui.models.texts().includes('Low'), false, 'no level in the list of the models');
  assert.ok(ui.models.texts().includes('Changer de service…'));
  ui.hover('effort');
  assert.deepEqual(ui.shown(), [true, false, true], 'one list at a time');
  assert.deepEqual(
    ui.efforts.buttons().map(item => [item.textContent, item.attributes['aria-checked']]),
    [
      ['Low', 'false'],
      ['Medium', 'true'],
      ['High', 'false'],
    ],
  );
  ui.efforts.click('High');
  await settled();
  assert.deepEqual(ui.asked.at(-1), ['remote/choice', { effort: 'high' }]);
  assert.deepEqual(ui.shown(), [false, false, false], 'kept: closed');
  assert.equal(ui.level(), 'High');
  // A model that lists no level: nothing after its name, the line greyed, and why.
  ui.button.onclick();
  await settled();
  ui.hover('model');
  ui.models.click('Modèle 2');
  await settled();
  assert.deepEqual([ui.said(), ui.level()], ['Modèle 2', '']);
  assert.match(ui.button.getAttribute('aria-label'), /Ce modèle ne propose pas de réglage de la réflexion\.$/);
  ui.button.onclick();
  await settled();
  assert.equal(ui.row('effort').classList.contains('is-off'), true);
  ui.hover('effort');
  assert.ok(ui.efforts.texts().includes('Ce modèle ne propose pas de réglage de la réflexion.'));
  press(ui.page, 'Escape');
  press(ui.page, 'Escape');
  // « Changer de service… »: the settings, all of it closed.
  ui.button.onclick();
  await settled();
  ui.hover('model');
  ui.models.click('Changer de service…');
  assert.deepEqual(settings, ['ai']);
  assert.deepEqual(ui.shown(), [false, false, false]);

  // The local model: its name, « Changer de modèle… »; the reflection at one of its four levels; nothing asked.
  const local = modelMenu({ status: { state: 'ready', remote: null }, options: () => assert.fail('no listing'), openModels: () => settings.push('local') });
  await settled();
  assert.deepEqual([local.said(), local.level()], ['Qwen 3.5', 'High']);
  local.button.onclick();
  await settled();
  local.hover('model');
  assert.deepEqual(
    local.models.buttons().map(item => item.textContent),
    ['Qwen 3.5', 'Changer de modèle…'],
  );
  local.models.buttons().at(-1).onclick();
  assert.deepEqual(settings, ['ai', 'local']);
  local.button.onclick();
  await settled();
  local.hover('effort');
  assert.deepEqual(local.efforts.buttons().map(item => item.textContent), ['Instant', 'Low', 'Medium', 'High']);
  local.efforts.click('Instant');
  assert.equal(local.thinking(), false);
  assert.equal(local.level(), 'Instant');
  assert.deepEqual(local.shown(), [false, false, false]);
  assert.deepEqual(local.asked, []);
});

// ——— (0.6.842, Léo le 05/12) Un LLM qui ne peut plus servir : grisé avec sa raison ; le modèle dans la petite fenêtre ———

test('a model that can no longer serve: the pill, the two lines, each model and each level greyed with why; the settings one press away', async () => {
  const reason = 'Votre compte ChatGPT ne peut pas servir ici : il faut un abonnement ChatGPT Plus ou Pro.',
    models = [
      { id: 'm1', name: 'Modèle 1', efforts: ['low', 'medium'] },
      { id: 'm2', name: 'Modèle 2', efforts: [] },
    ],
    settings = [];
  let gone = reason;
  const ui = modelMenu({
    status: { state: 'ready', remote: { ...remoteOf('m1'), name: 'ChatGPT' } },
    options: () => Response.json({ options: optionsOf('m1', models, gone ? { error: gone, unusable: gone } : {}) }),
    choice: () => assert.fail('nothing is chosen while it cannot serve'),
    openModels: () => settings.push('ai'),
  });
  await settled();
  // The pill: its name still said, greyed, the reason in its bubble and for who hears it (in the place of its level).
  assert.deepEqual([ui.said(), ui.level()], ['Modèle 1', 'Medium']);
  assert.equal(ui.button.classList.contains('is-off'), true);
  assert.equal(ui.button.dataset.tip, 'Modèle : Modèle 1 · ChatGPT · ' + reason);
  assert.equal(ui.button.getAttribute('aria-label'), 'Modèle : Modèle 1 · ChatGPT. ' + reason);
  assert.equal(ui.button.disabled, false, 'greyed, never shut: its menu still opens');
  // Its menu: the two lines greyed, each list says why.
  ui.button.onclick();
  await settled();
  assert.deepEqual(['model', 'effort'].map(key => ui.row(key).classList.contains('is-off')), [true, true]);
  ui.hover('model');
  const offered = ui.models.buttons().filter(item => item.attributes.role === 'menuitemradio');
  assert.deepEqual(
    offered.map(item => [item.textContent, item.attributes['aria-disabled'], item.dataset.tip, item.disabled]),
    [
      ['Modèle 1', 'true', reason, false],
      ['Modèle 2', 'true', reason, false],
    ],
  );
  // (The reason once in words, not twice: it is also what stopped the listing.)
  assert.equal(ui.models.texts().filter(text => text === reason).length, 1);
  // A press on a greyed model changes nothing and closes nothing.
  ui.models.click('Modèle 2');
  await settled();
  assert.deepEqual(ui.shown(), [true, true, false]);
  assert.equal(ui.asked.some(([path]) => path === 'remote/choice'), false);
  ui.hover('effort');
  assert.deepEqual(
    ui.efforts.buttons().map(item => [item.textContent, item.attributes['aria-disabled'], item.dataset.tip]),
    [
      ['Low', 'true', reason],
      ['Medium', 'true', reason],
    ],
  );
  assert.equal(ui.efforts.texts().filter(text => text === reason).length, 1);
  // « Changer de service… » is not greyed: the settings, where another LLM is chosen.
  ui.hover('model');
  const elsewhere = ui.models.buttons().find(item => item.textContent === 'Changer de service…');
  assert.equal(elsewhere.attributes['aria-disabled'], undefined);
  elsewhere.onclick();
  assert.deepEqual([settings, ui.shown()], [['ai'], [false, false, false]]);
  // It serves again (signed in again): read again, nothing greyed is left.
  gone = '';
  await ui.control.refresh();
  await settled();
  assert.equal(ui.button.classList.contains('is-off'), false);
  assert.equal(ui.button.dataset.tip, 'Modèle : Modèle 1 · ChatGPT · Réflexion : Medium');
  ui.button.onclick();
  await settled();
  ui.hover('model');
  assert.deepEqual(
    ui.models.buttons().filter(item => item.attributes.role === 'menuitemradio').map(item => item.attributes['aria-disabled']),
    [undefined, undefined],
  );
  assert.deepEqual(['model', 'effort'].map(key => ui.row(key).classList.contains('is-off')), [false, false]);
  // The local model is never « unusable » here, whatever was read before.
  assert.equal(unusableOf({ remote: null }, { unusable: reason }), '');
  assert.equal(unusableOf({ remote: remoteOf('m1') }, { unusable: reason }), reason);
  assert.equal(unusableOf({ remote: remoteOf('m1') }, { error: 'Pas de réseau.' }), '');
});
