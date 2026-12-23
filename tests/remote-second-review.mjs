import test from 'node:test';
import assert from 'node:assert/strict';
import { setupRemoteModels } from '../public/remote-llm-ui.mjs';
import { setupModelChoice } from '../public/model-choice.mjs';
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
 * The pill of the bar of the chat, « Modèle Medium ⌄ », in a page of its own; `options()` answers
 * /api/remote/options. (Its window: tests/model-menu.mjs.)
 */
function modelMenu({
  status,
  options,
  choice = async () => ({}),
  thinking = true,
  localName = 'Qwen 3.5',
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
  ids['model-choice-menu'] = new FakeNode(page, 'div', 'glass-menu model-menu');
  ids['model-choice-menu'].hidden = true;
  page.body.append(ids['model-choice-menu']);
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
    onStatus: next => (current = next),
  });
  return {
    page,
    control,
    asked,
    thinking: () => reflecting,
    button: ids['model-choice'],
    root: ids['model-choice-menu'],
    said: () => ids['model-choice-text'].textContent,
    level: () => ids['effort-choice-text'].textContent,
  };
}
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
  const remote = setupRemoteModels({ $, api, node, icon, demander: async () => true });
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
    demander: async () => true,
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
    demander: () => assert.fail('nothing is asked'),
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
  assert.equal(ui.root.hidden, true, 'nothing opened');
  assert.deepEqual([ui.said(), ui.level()], ['GPT-5.2', 'High']);
  assert.equal(ui.button.getAttribute('aria-label'), 'Modèle : GPT-5.2 · ChatGPT. Réflexion : High');
});

// ——— (0.6.842, Léo le 05/12) Un LLM qui ne peut plus servir : grisé avec sa raison ; le modèle dans la petite fenêtre ———


test('(23/12) un service lent : sa liste de modèles n’entre pas dans la page d’un autre serveur ouverte entre-temps', async () => {
  const { $, node, icon } = fakePage();
  const server = {
    connections: [],
    active: null,
    presets: { ollama: { name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', key: false } },
    chatgpt: {},
    openrouter: { pending: false, error: '' },
    claude: { library: 'ready', error: '' },
  };
  let answer;
  const remote = setupRemoteModels({
    $,
    api: async path => {
      if (path === 'remote') return Response.json(server);
      if (path === 'remote/models') {
        await new Promise(done => (answer = done));
        return Response.json({ models: [] });
      }
      throw Error('unexpected ' + path);
    },
    node,
    icon,
    demander: async () => true,
  });
  await remote.load();
  $('add-api').onclick();
  $('api-list').onclick();
  await settled();
  $('api-cancel').onclick();
  $('add-api').onclick();
  const said = () => $('api-status').textContent;
  const before = said();
  answer();
  await settled();
  // La réponse vide de l'ancien serveur ne dit rien sur le nouveau.
  assert.equal(said(), before);
});
