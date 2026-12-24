import test from 'node:test';
import assert from 'node:assert/strict';
import { setupRemoteModels } from '../public/remote-llm-ui.mjs';

// ------------------------------------------------------------------ la page : « Vos LLM », le serveur à une adresse

/** The few elements setupRemoteModels touches, without a browser. */
function fakePage() {
  const elements = new Map();
  const element = () => ({
    hidden: false,
    disabled: false,
    open: false,
    value: '',
    checked: false,
    placeholder: '',
    textContent: '',
    title: '',
    className: '',
    children: [],
    attributes: {},
    dataset: {},
    classList: { toggle() {} },
    listeners: {},
    addEventListener(type, listener) {
      (this.listeners[type] ||= []).push(listener);
    },
    fire(type) {
      for (const listener of this.listeners[type] ?? []) listener();
    },
    replaceChildren(...children) {
      this.children = children;
    },
    append(...children) {
      this.children.push(...children);
    },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    focus() {},
    remove() {},
  });
  const $ = id => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const node = (tag, className = '', text = '') => Object.assign(element(), { tag, className, textContent: text });
  return { $, node, icon: () => element() };
}
const PRESETS = {
  chatgpt: { name: 'ChatGPT', baseUrl: '', key: false },
  openrouter: { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', key: true },
  ollama: { name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', key: false },
  custom: { name: 'Autre', baseUrl: '', key: false },
};
const connection = (id, preset, extra = {}) => ({
  id,
  preset,
  name: PRESETS[preset].name,
  baseUrl: PRESETS[preset].baseUrl,
  model: 'm',
  vision: false,
  hasKey: PRESETS[preset].key,
  ...extra,
});
/** The line of « Vos LLM » named `key`: `{ row, pick, said }`. */
const lineOf = (remote, key) => {
  const row = remote.lines(false).find(item => item.dataset.line === key);
  return row && { row, pick: row.children[0], said: row.children[0].children[2] };
};
const settled = async () => {
  for (let turn = 0; turn < 6; turn++) await new Promise(setImmediate);
};

test('« Vos LLM »: a choice refused is said on its line, where the click was; nothing leaves the list', async () => {
  const { $, node, icon } = fakePage();
  let server = {
    connections: [connection('c1', 'chatgpt'), connection('o1', 'openrouter'), connection('s1', 'ollama')],
    active: null,
    presets: PRESETS,
    chatgpt: { connected: true, plan: true },
    openrouter: { pending: false, error: '' },
  };
  const refusal = 'Votre compte ChatGPT ne peut pas servir ici : il faut un abonnement ChatGPT Plus ou Pro.';
  const calls = [];
  let refuse = { chatgpt: refusal, s1: 'Attendez la fin de l’opération en cours.' },
    drawn = 0;
  const api = async (path, body) => {
    calls.push([path, body]);
    if (path === 'remote') return Response.json(server);
    if (path === 'remote/provider') {
      if (refuse[body.provider]) throw Error(refuse[body.provider]);
      server = { ...server, active: server.connections.find(item => item.preset === body.provider).id };
      return Response.json(server);
    }
    if (path === 'models/add') return Response.json({ models: [{ id: 'abc' }] });
    if (path === 'models/select') {
      if (refuse[body.id]) throw Error(refuse[body.id]);
      return Response.json({ config: { modelPath: 'abc.gguf' }, modelName: 'abc', status: { remote: null } });
    }
    if (path === 'remote/select') {
      if (refuse[body.id]) throw Error(refuse[body.id]);
      server = { ...server, active: body.id };
      return Response.json(server);
    }
    throw Error('unexpected ' + path);
  };
  const remote = setupRemoteModels({ $, api, node, icon, demander: async () => true, onChange: () => drawn++ });
  await remote.load();
  assert.deepEqual(
    remote.lines(false).map(row => row.dataset.line),
    ['chatgpt', 'openrouter', 'service:s1'],
  );
  assert.equal(lineOf(remote, 'chatgpt').said.textContent, 'Abonnement · connecté');

  // ChatGPT refuses: its line says why (whole in its bubble, announced), still there, not lit; the account read again.
  const before = drawn;
  lineOf(remote, 'chatgpt').pick.onclick();
  await settled();
  let line = lineOf(remote, 'chatgpt');
  assert.match(line.row.className, /\bis-refused\b/);
  assert.doesNotMatch(line.row.className, /\bis-chosen\b/);
  assert.equal(line.said.textContent, refusal);
  assert.deepEqual([line.said.attributes.role, line.said.title], ['alert', refusal]);
  assert.equal(remote.refused('chatgpt'), refusal);
  assert.ok(drawn > before, 'the list is drawn again');
  assert.deepEqual(calls.slice(-2).map(([path]) => path), ['remote/provider', 'remote']);

  // A server refuses too: on its own line (before 0.6.790, in the editor of a server, a page that is not shown);
  // one refusal at a time, the last.
  lineOf(remote, 'service:s1').pick.onclick();
  await settled();
  assert.equal(lineOf(remote, 'service:s1').said.textContent, 'Attendez la fin de l’opération en cours.');
  assert.equal($('api-status').textContent, '');
  assert.equal(remote.refused('chatgpt'), '');
  assert.equal(lineOf(remote, 'chatgpt').said.textContent, 'Abonnement · connecté');

  // The local LLM taken back from a remote model, refused: kept for its own line (app.js draws it).
  refuse = { abc: 'Attendez la fin de la réponse.' };
  assert.equal(await remote.local({ id: 'abc' }), false);
  assert.deepEqual(calls.at(-1), ['models/select', { id: 'abc', chat: true }]);
  assert.equal(remote.refused('local:abc'), 'Attendez la fin de la réponse.');
  assert.equal(remote.refused('service:s1'), '');

  // OpenRouter accepts: lit, and nothing refused is shown any more.
  refuse = {};
  lineOf(remote, 'openrouter').pick.onclick();
  await settled();
  assert.match(lineOf(remote, 'openrouter').row.className, /\bis-chosen\b/);
  assert.equal(remote.refused('local:abc'), '');
  assert.equal(remote.lines(false).some(row => /\bis-refused\b/.test(row.className)), false);

  // The local LLM accepted, found in a folder: kept in the list first; no line of a service is lit any more.
  const taken = await remote.local({ id: 'abc', name: 'abc', modelPath: 'abc.gguf', projectorPath: '', found: true });
  assert.deepEqual([taken.config.modelPath, taken.models], ['abc.gguf', [{ id: 'abc' }]]);
  assert.deepEqual(calls.slice(-2).map(([path]) => path), ['models/add', 'models/select']);
  assert.equal(remote.lines(false).some(row => /\bis-chosen\b/.test(row.className)), false);
});

test('« Vos LLM »: a session of ChatGPT that expired keeps its line, greyed with its reason', async () => {
  const { $, node, icon } = fakePage();
  let server = {
    connections: [connection('c1', 'chatgpt')],
    active: null,
    presets: PRESETS,
    chatgpt: { connected: true, plan: true },
    openrouter: { pending: false, error: '' },
  };
  const calls = [],
    opened = [];
  const api = async path => {
    calls.push(path);
    if (path === 'remote') return Response.json(server);
    if (path === 'remote/provider') {
      // As the server does: the renewal refused, the tokens gone, the account said expired.
      server = { ...server, chatgpt: { connected: false, expired: true, plan: true } };
      throw Error('La connexion à ChatGPT a expiré : reconnectez-vous dans Paramètres › Cloud.');
    }
    throw Error('unexpected ' + path);
  };
  const remote = setupRemoteModels({ $, api, node, icon, demander: async () => true, onAccount: id => opened.push(id) });
  await remote.load();
  lineOf(remote, 'chatgpt').pick.onclick();
  await settled();
  const line = lineOf(remote, 'chatgpt');
  assert.ok(line, 'the line stays (before 0.6.790 it left the list without a word)');
  assert.match(line.row.className, /\bis-off\b/);
  assert.equal(line.said.textContent, 'Abonnement · session expirée');
  assert.equal(line.pick.attributes['aria-disabled'], 'true');
  // (0.6.791) Connected again where its icon Réglages leads, in Moodix AI: no other tab is named.
  assert.equal(line.pick.title, 'La connexion à ChatGPT a expiré : reconnectez-vous dans ses Réglages.');
  assert.equal(line.pick.onclick, undefined, 'greyed: its round asks nothing more');
  assert.equal(remote.connected('chatgpt'), false);
  assert.deepEqual(remote.accounts()[0], { id: 'chatgpt', name: 'ChatGPT', connected: false });
  // Its icon Réglages leads to its account, where it is connected again.
  line.row.children[1].onclick();
  assert.deepEqual(opened, ['chatgpt']);
  // Its fiche of Moodix AI says it once, the button beside it: the refusal is not repeated under it with the name
  // of another tab.
  const [fiche] = remote.fiches('chatgpt');
  assert.deepEqual(
    fiche.children.map(part => part.className),
    ['llm-fiche-text', 'provider-actions'],
  );
  assert.equal(fiche.children[0].children[1].textContent, 'Session expirée : reconnectez-vous');
  assert.deepEqual(fiche.children[1].children.map(item => item.textContent), ['Continuer avec ChatGPT']);
  // Its card of the tab Cloud says it too, the same way.
  const card = remote.rows(false).find(row => row.dataset.account === 'chatgpt');
  assert.equal(card.children[0].children[2].textContent, 'Session expirée : reconnectez-vous');
  assert.deepEqual(card.children.map(part => part.className), ['llm-pick', 'provider-actions']);
  // An account never connected has no line.
  server = { ...server, connections: [], chatgpt: { connected: false, expired: false } };
  await remote.load();
  assert.equal(lineOf(remote, 'chatgpt'), undefined);
});

test('the fiches of the accounts in Moodix AI: those still to connect, or one by its name', async () => {
  const { $, node, icon } = fakePage();
  let server = {
    connections: [],
    active: null,
    presets: PRESETS,
    chatgpt: { connected: false },
    openrouter: { pending: false, error: '' },
  };
  const calls = [];
  let drawn = 0;
  const api = async (path, body) => {
    calls.push([path, body]);
    if (path === 'remote') return Response.json(server);
    if (path === 'remote/provider') {
      if (body.key === 'sk-ant-refused') throw Error('Claude refuse cette clé (erreur 401).');
      server = {
        ...server,
        connections: [...server.connections, { ...connection('k1', 'openrouter'), preset: 'claude', name: 'Claude' }],
        active: 'k1',
      };
      return Response.json(server);
    }
    throw Error('unexpected ' + path);
  };
  const remote = setupRemoteModels({ $, api, node, icon, demander: async () => true, onChange: () => drawn++ });
  await remote.load();
  const names = list => list.map(row => row.dataset.account),
    buttons = row => row.children.find(part => part.className === 'provider-actions').children,
    words = row => buttons(row).map(item => item.textContent);

  // « Un compte »: the three accounts, none connected yet. Each a name, what it says, its button; no round to choose.
  let all = remote.fiches();
  assert.deepEqual(names(all), ['chatgpt', 'claude', 'openrouter']);
  assert.deepEqual(all.map(row => row.className), ['llm-fiche', 'llm-fiche', 'llm-fiche']);
  assert.deepEqual(
    all.map(row => row.children.map(part => part.className)),
    Array(3).fill(['llm-fiche-text', 'provider-actions']),
  );
  assert.deepEqual(
    all.map(row => row.children[0].children.map(part => part.textContent)[0]),
    ['ChatGPT', 'Claude', 'OpenRouter'],
  );
  assert.deepEqual(all.map(words), [['Continuer avec ChatGPT'], ['Associer une clé'], ['Se connecter']]);
  // What Paramètres › Cloud takes for its own pages: the same words, the same buttons (one code for both).
  const cards = remote.rows(false).filter(row => row.dataset.account);
  assert.deepEqual(cards.map(words), all.map(words));
  assert.deepEqual(
    cards.map(row => row.children[0].children[2].textContent),
    all.map(row => row.children[0].children[1].textContent),
  );

  // The key of Claude: its field under its line, in its fiche; a key refused is said there, announced.
  const before = drawn;
  buttons(all[1])[0].onclick();
  assert.equal(drawn, before + 1, 'the page is told: it draws the fiches again');
  let claude = remote.fiches('claude')[0];
  assert.deepEqual(
    claude.children.map(part => part.className),
    ['llm-fiche-text', 'provider-actions', 'provider-key'],
  );
  const [field, keep] = claude.children[2].children;
  assert.equal(field.type, 'password');
  field.value = 'sk-ant-refused';
  keep.onclick();
  await settled();
  claude = remote.fiches('claude')[0];
  const stopped = claude.children.at(-1);
  assert.deepEqual(
    [stopped.className, stopped.textContent, stopped.attributes.role],
    ['config-error provider-error', 'Claude refuse cette clé (erreur 401).', 'alert'],
  );
  assert.equal(claude.children[2].children[0], field, 'the same field: what was typed stays');

  // (22/12) Paramètres › Cloud asks for the card of each account in turn: only the one asked is drawn, so that the one
  // field of the key stays in the card of Claude (drawn again for the next account, it left with a card thrown away).
  assert.deepEqual(names(remote.rows(false, 'claude')), ['claude']);
  assert.ok(remote.rows(false, 'claude')[0].children.some(part => part.className === 'provider-key'));
  assert.deepEqual(names(remote.rows(false, 'openrouter')), ['openrouter']);
  assert.ok(!remote.rows(false, 'openrouter')[0].children.some(part => part.className === 'provider-key'));
  assert.deepEqual(remote.rows(false, 'service:nobody'), []);

  // A key accepted: the account is connected, it leaves « Un compte »; its own fiche says it, « Se déconnecter ».
  field.value = 'sk-ant-test';
  keep.onclick();
  await settled();
  assert.deepEqual(calls.at(-1), ['remote/provider', { provider: 'claude', key: 'sk-ant-test' }]);
  assert.equal(remote.connected('claude'), true);
  assert.deepEqual(names(remote.fiches()), ['chatgpt', 'openrouter']);
  claude = remote.fiches('claude')[0];
  assert.deepEqual(claude.children.map(part => part.className), ['llm-fiche-text', 'provider-actions']);
  assert.deepEqual(words(claude), ['Changer la clé', 'Se déconnecter']);
  // A name that is no account: no fiche.
  assert.deepEqual(remote.fiches('service:s1'), []);
});

test('a server at an address: « Ajouter » adds and chooses it; one of the list saves a field changed', async () => {
  const { $, node, icon } = fakePage();
  let server = {
    connections: [],
    active: null,
    presets: PRESETS,
    chatgpt: {},
    openrouter: { pending: false, error: '' },
  };
  const calls = [],
    events = [];
  let refuseChoice = false;
  const api = async (path, body) => {
    calls.push([path, body]);
    if (path === 'remote') return Response.json(server);
    if (path === 'remote/models') return Response.json({ models: [{ id: 'gemma3:12b' }, { id: 'qwen3.5:9b' }] });
    if (path === 'remote/save') {
      if (!body.model.trim()) throw Error('Indiquez le nom du modèle.');
      const id = body.id ?? 'n' + (server.connections.length + 1),
        saved = { ...connection(id, body.preset), ...body, id, key: undefined };
      server = { ...server, connections: [...server.connections.filter(item => item.id !== saved.id), saved] };
      return Response.json({ saved, ...server });
    }
    if (path === 'remote/select') {
      if (refuseChoice) throw Error('Attendez la fin de l’opération en cours.');
      server = { ...server, active: body.id };
      return Response.json(server);
    }
    throw Error('unexpected ' + path);
  };
  const remote = setupRemoteModels({
    $,
    api,
    node,
    icon,
    demander: () => assert.fail('nothing is asked'),
    onAddress: item => events.push(['page', item?.id ?? null]),
    onAdded: item => events.push(['added', item.id, remote.editing()]),
    onChange: () => events.at(-1)?.[0] === 'added' && !remote.editing() && events.push(['closed']),
  });
  await remote.load();

  // A new one: « Ajouter » and « Annuler » are its buttons; its models in a menu, with no sentence that sends to it.
  $('add-api').onclick();
  assert.equal($('api-save').textContent, 'Ajouter');
  assert.deepEqual([$('api-save').hidden, $('api-cancel').hidden], [false, false]);
  await $('api-list').onclick();
  await settled();
  assert.equal($('api-status').textContent, '');
  assert.equal($('api-list').hidden, true, 'the menu of the models takes the place of « Voir les modèles »');
  // Another address: the models listed were those of the address before.
  $('api-url').value = 'http://127.0.0.1:8818/v1';
  $('api-url').fire('input');
  assert.equal($('api-list').hidden, false);
  // Without a model: said under the fields, nothing added, the page still there.
  await $('api-save').onclick();
  await settled();
  assert.equal($('api-status').textContent, 'Indiquez le nom du modèle.');
  assert.equal(remote.editing(), true);
  // A field of a new server changed saves nothing: it is not in the list yet.
  $('api-model').value = 'qwen3.5:9b';
  $('api-model').fire('change');
  await settled();
  assert.equal(calls.filter(([path]) => path === 'remote/save').length, 1);
  // Added: saved, chosen for the chat, said to the page before its editor closes (the page then shows its line).
  await $('api-save').onclick();
  await settled();
  assert.deepEqual(calls.slice(-2).map(([path]) => path), ['remote/save', 'remote/select']);
  assert.deepEqual([server.connections.length, server.active], [1, 'n1']);
  assert.deepEqual(events.slice(-2), [['added', 'n1', true], ['closed']]);
  assert.equal(remote.editing(), false);
  assert.match(lineOf(remote, 'service:n1').row.className, /\bis-chosen\b/);

  // One of the list: no button to save it; a field changed is saved at once, and never chosen for that.
  server = { ...server, active: null };
  await remote.load();
  lineOf(remote, 'service:n1').row.children[1].onclick();
  assert.deepEqual(events.at(-1), ['page', 'n1']);
  assert.deepEqual([$('api-save').hidden, $('api-cancel').hidden], [true, true]);
  assert.equal(remote.dirty(), false);
  let saves = calls.length;
  $('api-model').value = 'gemma3:12b';
  $('api-model').fire('change');
  await settled();
  assert.deepEqual(calls.slice(saves).map(([path]) => path), ['remote/save']);
  assert.equal(calls.at(-1)[1].id, 'n1');
  assert.equal(server.connections[0].model, 'gemma3:12b');
  assert.equal(server.active, null);
  assert.equal($('api-status').textContent, 'Enregistré.');
  assert.equal(remote.dirty(), false);
  // Left as it is: nothing sent.
  saves = calls.length;
  $('api-model').fire('change');
  await settled();
  assert.equal(calls.length, saves);
  // A change the service refuses: said, and still to save.
  $('api-model').value = ' ';
  $('api-model').fire('change');
  await settled();
  assert.equal($('api-status').textContent, 'Indiquez le nom du modèle.');
  assert.equal(remote.dirty(), true);
  // The page left with a field just written (« ‹ », Échap): saved as it was written, the editor closed, nothing asked.
  $('api-model').value = 'llava:13b';
  $('api-vision').checked = true;
  remote.leave();
  assert.equal(remote.editing(), false);
  await settled();
  assert.deepEqual([server.connections[0].model, server.connections[0].vision], ['llava:13b', true]);

  // A new one begun then left: given up, nothing saved, nothing asked; « Annuler » the same.
  saves = calls.length;
  for (const leave of [() => remote.leave(), () => $('api-cancel').onclick()]) {
    $('add-api').onclick();
    $('api-url').value = 'http://exemple.invalid/v1';
    $('api-model').value = 'x';
    leave();
    assert.equal(remote.editing(), false);
  }
  await settled();
  assert.equal(calls.length, saves);
  // Reopened: a blank one.
  $('add-api').onclick();
  assert.deepEqual([$('api-url').value, $('api-model').value], [PRESETS.ollama.baseUrl, '']);

  // Added while the chat cannot change of model: added all the same, and what refused its choice is on its line.
  refuseChoice = true;
  $('api-model').value = 'm2';
  await $('api-save').onclick();
  await settled();
  assert.equal(server.connections.length, 2);
  assert.equal(lineOf(remote, 'service:n2').said.textContent, 'Attendez la fin de l’opération en cours.');
  assert.equal(remote.editing(), false);

  // (0.6.824) Another server asked while a field of this one was just written (it asked « Abandonner les
  // modifications de ce service ? »): saved as it was written, the other one opened, nothing asked.
  const modelOf = id => server.connections.find(item => item.id === id).model;
  lineOf(remote, 'service:n1').row.children[1].onclick();
  $('api-model').value = 'phi4:14b';
  lineOf(remote, 'service:n2').row.children[1].onclick();
  assert.deepEqual(events.at(-1), ['page', 'n2']);
  assert.equal($('api-model').value, 'm2');
  await settled();
  assert.deepEqual([modelOf('n1'), modelOf('n2')], ['phi4:14b', 'm2']);
  // A new one begun, then one of the list asked: given up, nothing saved, nothing asked.
  saves = calls.length;
  $('add-api').onclick();
  $('api-model').value = 'x';
  lineOf(remote, 'service:n1').row.children[1].onclick();
  await settled();
  assert.equal(calls.length, saves);
  assert.equal($('api-model').value, 'phi4:14b');
  remote.leave();
  // A key of Claude typed and not sent yet (its own button sends it): a server asked meanwhile asks nothing either,
  // and the key stays in its field.
  const claude = () => remote.fiches('claude')[0];
  claude().children.find(part => part.className === 'provider-actions').children[0].onclick();
  claude().children[2].children[0].value = 'sk-ant-typed';
  assert.equal(remote.dirty(), true);
  $('add-api').onclick();
  assert.equal(remote.editing(), true);
  assert.equal(claude().children[2].children[0].value, 'sk-ant-typed');
  remote.leave();
  await settled();
  assert.equal(calls.length, saves);
});
