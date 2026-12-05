import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { modelId } from '../lib/models.mjs';
import { ChatGPTAccount } from '../lib/chatgpt.mjs';
import { ChatModel } from '../lib/chat-model.mjs';
import { createApplication } from '../server.mjs';
import { setupRemoteModels } from '../public/remote-llm-ui.mjs';
import { accountsOf } from '../public/cloud-settings.mjs';

/**
 * (0.6.790-0.6.790) Paramètres › Moodix AI › Ajouter un LLM, redone: a file .gguf is a LLM of the list as soon as it
 * is chosen, a server at an address as soon as « Ajouter »; and an account that can no longer serve says so, with
 * its reason, on the line that was clicked. Fake services on 127.0.0.1 only, never a real account.
 */
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'moodix-llm-add-ways-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const models = join(root, 'models');
  await mkdir(models);
  return { root, models, dataDir: join(root, 'data') };
}
/** A GGUF of version 3 with no value and no tensor: what the list asks of a file. */
async function gguf(folder, name) {
  await mkdir(folder, { recursive: true });
  const header = Buffer.alloc(24);
  header.write('GGUF', 0, 'ascii');
  header.writeUInt32LE(3, 4);
  const path = join(folder, name);
  await writeFile(path, header);
  return path;
}
async function application(t, options) {
  const app = await createApplication({
    port: 0,
    openUrl: () => {},
    // The local engine never starts here.
    spawnProcess: () => {
      throw Error('llama.cpp started');
    },
    ...options,
  });
  t.after(() => app.close());
  const { token } = await (await fetch(app.url + '/api/bootstrap')).json();
  const request = async (route, body) => {
    const response = await fetch(app.url + '/api/' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const answer = await response.json();
    if (!response.ok) throw Object.assign(new Error(answer.error || 'refused'), { status: response.status });
    return answer;
  };
  return { app, request };
}

// ------------------------------------------------------------------ un fichier .gguf

test('a file .gguf located is a LLM of the list at once: named by its file, its projector beside it, once', async t => {
  const { root, models, dataDir } = await fixture(t),
    downloads = join(root, 'Téléchargements');
  const file = await gguf(downloads, 'Qwen3.5-9B-Q6_K.gguf'),
    vision = await gguf(downloads, 'mmproj-Qwen3.5-9B.gguf');
  const { request } = await application(t, { dataDir, modelsDir: models });
  const located = await request('models/locate', { path: file });
  assert.equal(located.known, false);
  // Its folder may be any folder: its name is the one of its file, never « Téléchargements ».
  assert.deepEqual(located.profile, {
    id: modelId(file, vision),
    name: 'Qwen3.5-9B-Q6_K',
    modelPath: file,
    projectorPath: vision,
  });
  assert.deepEqual(
    located.models.map(item => item.id),
    [located.profile.id],
  );
  assert.deepEqual(
    (await request('models')).models.map(item => item.name),
    ['Qwen3.5-9B-Q6_K'],
  );
  // The same file again: the LLM already there, nothing written, nothing doubled.
  const kept = await readFile(join(dataDir, 'models.json'), 'utf8');
  const again = await request('models/locate', { path: file });
  assert.equal(again.known, true);
  assert.equal(again.profile.id, located.profile.id);
  assert.equal(await readFile(join(dataDir, 'models.json'), 'utf8'), kept);
  // Chosen for the chat by its round alone: adding it changed nothing of the LLM in use.
  assert.equal((await request('bootstrap')).config.modelPath, '');
});

test('a file that is no LLM is refused by its name; of two projectors none is taken; a LLM found is known', async t => {
  const { root, models, dataDir } = await fixture(t),
    elsewhere = join(root, 'Ailleurs');
  await mkdir(elsewhere);
  const { request } = await application(t, { dataDir, modelsDir: models });
  const notes = join(elsewhere, 'notes.gguf');
  await writeFile(notes, 'not a model');
  await assert.rejects(request('models/locate', { path: notes }), {
    status: 400,
    message: '« notes.gguf » n’est pas un fichier GGUF lisible.',
  });
  await assert.rejects(request('models/locate', { path: join(elsewhere, 'absent.gguf') }), { status: 400 });
  await assert.rejects(request('models/locate', { path: 'relative.gguf' }), { status: 400 });
  await assert.rejects(request('models/locate', {}), { status: 400 });
  assert.deepEqual((await request('models')).models, []);
  // Two projectors: which one is its own is not guessed.
  const pair = join(root, 'Deux');
  const main = await gguf(pair, 'main.gguf');
  await gguf(pair, 'mmproj-a.gguf');
  await gguf(pair, 'mmproj-b.gguf');
  assert.equal((await request('models/locate', { path: main })).profile.projectorPath, '');
  // A projector that is none: the LLM alone, not refused for it.
  const broken = join(root, 'Abîmé');
  const alone = await gguf(broken, 'alone.gguf');
  await writeFile(join(broken, 'mmproj-broken.gguf'), 'x');
  assert.equal((await request('models/locate', { path: alone })).profile.projectorPath, '');
  // A LLM the list found by itself in its folder: known, as it is named there, and not saved for that.
  const placed = await gguf(join(models, 'LLMs', 'Placed'), 'placed.gguf');
  const found = await request('models/locate', { path: placed });
  assert.equal(found.known, true);
  assert.equal(found.profile.name, 'Placed');
  assert.equal(
    found.models.some(item => item.modelPath === placed),
    false,
  );
});

test('the window of the system opens on the folder of the LLMs that the page shows, when it is there', async t => {
  const { root, models, dataDir } = await fixture(t),
    chosen = join(root, 'Mes modèles'),
    opened = [];
  await mkdir(chosen);
  const { request } = await application(t, {
    dataDir,
    modelsDir: models,
    filePicker: async (kind, { initialPath }) => (opened.push([kind, initialPath]), ''),
  });
  await request('setup/folder', { path: chosen });
  // Not there yet: the folder of Moodix, as before.
  await request('files/choose', { kind: 'model', initialPath: '' });
  await mkdir(join(chosen, 'LLMs'));
  await request('files/choose', { kind: 'model', initialPath: '' });
  assert.deepEqual(opened, [
    ['model', join(models, 'LLMs')],
    ['model', join(chosen, 'LLMs')],
  ]);
  assert.equal((await request('models')).folders.home, join(chosen, 'LLMs'));
});

// ------------------------------------------------------------------ un compte qui ne peut plus servir

/** A ChatGPT that answers as `fake.mode` says: ok, expired (the renewal refused), 401, 403, plan, empty. */
async function fakeChatGPT(t) {
  const fake = { mode: 'ok', asked: [] };
  const server = createServer(async (req, res) => {
    for await (const chunk of req) void chunk;
    const path = new URL(req.url, 'http://localhost').pathname;
    fake.asked.push(path);
    const json = (value, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    if (path === '/api/accounts/oauth/token')
      return fake.mode === 'expired'
        ? json({ error: 'invalid_grant', error_description: 'Token has been revoked' }, 400)
        : json({ access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 3600 });
    if (path === '/v1/models') {
      if (fake.mode === '401') return json({ error: { message: 'Unauthorized' } }, 401);
      if (fake.mode === '403') return json({ error: { message: 'Forbidden' } }, 403);
      if (fake.mode === 'plan')
        return json({ error: { code: 'subscription_sharing_user_not_eligible', message: 'No eligible plan' } }, 403);
      if (fake.mode === 'empty') return json({ models: [] });
      return json({ models: [{ slug: 'gpt-test', display_name: 'GPT Test' }] });
    }
    json({}, 404);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  fake.base = `http://127.0.0.1:${server.address().port}`;
  /** An account signed in before (its tokens kept in `dataDir`), to renew at once when `stale`. */
  fake.account = async (dataDir, { stale = false } = {}) => {
    await mkdir(dataDir, { recursive: true });
    await writeFile(
      join(dataDir, 'chatgpt-account.json'),
      JSON.stringify({
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        token_type: 'Bearer',
        expires_at: Date.now() + (stale ? -1000 : 3600_000),
        scopes: ['openid', 'chatgpt.tokens.use.direct'],
        email: 'reader@example.com',
        subject: 'user-1',
        client_id: 'oaiapp_test',
      }),
    );
    const account = new ChatGPTAccount({ dataDir, issuer: fake.base, api: `${fake.base}/v1`, openUrl: () => {} });
    t.after(() => account.close());
    return account;
  };
  return fake;
}

test('an account of ChatGPT that refuses is never chosen: the reason comes back, the chat keeps its LLM', async t => {
  const { models, dataDir } = await fixture(t),
    fake = await fakeChatGPT(t),
    { request } = await application(t, { dataDir, modelsDir: models, chatgpt: await fake.account(dataDir) });
  const refusals = {
    plan: /il faut un abonnement ChatGPT Plus ou Pro/,
    401: /ChatGPT n’accepte plus cette connexion/,
    403: /ChatGPT refuse l’accès/,
    empty: /ne propose aucun modèle utilisable ici/,
  };
  // Never chosen before (no connection kept): refused, nothing is made nor chosen.
  for (const [mode, reason] of Object.entries(refusals)) {
    fake.mode = mode;
    await assert.rejects(request('remote/provider', { provider: 'chatgpt' }), reason, mode);
    const view = await request('remote');
    assert.deepEqual([view.connections, view.active], [[], null], mode);
    // The account itself is still there: it is its use that is refused.
    assert.deepEqual([view.chatgpt.connected, view.chatgpt.expired], [true, false], mode);
  }
  // It serves: chosen, with a model of its list.
  fake.mode = 'ok';
  const chosen = await request('remote/provider', { provider: 'chatgpt' });
  assert.equal(chosen.active, chosen.connections[0].id);
  assert.equal(chosen.connections[0].model, 'gpt-test');
  assert.equal(chosen.status.remote.id, chosen.active);
  // Chosen once, then the subscription ended: asked again, it is refused, and the chat stays on the local LLM. Before
  // 0.6.790 the connection kept was chosen without asking the account, and failed at the first message.
  await request('remote/select', { id: null });
  for (const [mode, reason] of Object.entries(refusals)) {
    fake.mode = mode;
    await assert.rejects(request('remote/provider', { provider: 'chatgpt' }), reason, mode);
    const view = await request('remote');
    assert.equal(view.active, null, mode);
    assert.equal(view.connections[0].model, 'gpt-test', mode);
    assert.equal((await request('status')).remote ?? null, null, mode);
  }
});

test('a session of ChatGPT that expired is said expired, and stays so until signed in or out', async t => {
  const { models, dataDir } = await fixture(t),
    fake = await fakeChatGPT(t),
    account = await fake.account(dataDir, { stale: true }),
    { request } = await application(t, { dataDir, modelsDir: models, chatgpt: account });
  // Chosen once while it served (its token renewed).
  const chosen = await request('remote/provider', { provider: 'chatgpt' });
  await request('remote/select', { id: null });
  // The renewal refused for good: said, in the words of the place where it is repaired.
  const record = JSON.parse(await readFile(join(dataDir, 'chatgpt-account.json'), 'utf8'));
  await writeFile(join(dataDir, 'chatgpt-account.json'), JSON.stringify({ ...record, expires_at: Date.now() - 1000 }));
  fake.mode = 'expired';
  const expired = {
    status: 409,
    message: 'La connexion à ChatGPT a expiré : reconnectez-vous dans Paramètres › Cloud.',
  };
  await assert.rejects(request('remote/provider', { provider: 'chatgpt' }), /a expiré : reconnectez-vous/);
  let view = await request('remote');
  // Before 0.6.790 the account then looked « never connected », and its line left « Vos LLM » without a word.
  assert.deepEqual([view.chatgpt.connected, view.chatgpt.expired, view.chatgpt.email], [false, true, '']);
  assert.equal(view.active, null);
  assert.equal(view.connections[0].id, chosen.connections[0].id);
  // Asked again: the same words, with no call to the service (nothing is left to renew).
  const asked = fake.asked.length;
  await assert.rejects(request('remote/provider', { provider: 'chatgpt' }), expired);
  assert.equal(fake.asked.length, asked);
  // What the tab Cloud says of it.
  const offer = accountsOf({ remote: view }).offers.find(item => item.id === 'chatgpt');
  assert.equal(offer.state, 'Abonnement · session expirée');
  // Signed out: an account never connected again, nothing « expired » left.
  await request('remote/forget', { provider: 'chatgpt' });
  view = await request('remote');
  assert.deepEqual([view.chatgpt.connected, view.chatgpt.expired], [false, false]);
  await assert.rejects(request('remote/provider', { provider: 'chatgpt' }), {
    status: 409,
    message: 'Connectez-vous d’abord à ChatGPT dans Paramètres › Cloud.',
  });
});

// (0.6.842, Léo le 05/12) The bar of the chat says it too: the model of an account that can no longer serve is
// « unusable », with the reason the list of the settings says on its line (the same call to the account).
test('the bar of the chat: the model of an account of ChatGPT that can no longer serve is unusable, with why', async t => {
  const { models, dataDir } = await fixture(t),
    fake = await fakeChatGPT(t),
    { request } = await application(t, { dataDir, modelsDir: models, chatgpt: await fake.account(dataDir) });
  const read = async (again = false) => (await request('remote/options' + (again ? '?again=1' : ''))).options;
  // Chosen while it served: nothing to say.
  await request('remote/provider', { provider: 'chatgpt' });
  let options = await read();
  assert.deepEqual([options.model, options.unusable, options.error], ['gpt-test', '', '']);
  const reasons = {
    plan: 'Votre compte ChatGPT ne peut pas servir ici : il faut un abonnement ChatGPT Plus ou Pro.',
    401: 'ChatGPT n’accepte plus cette connexion : reconnectez-vous dans Paramètres › Cloud.',
    403: 'ChatGPT refuse l’accès (Forbidden).',
  };
  for (const [mode, reason] of Object.entries(reasons)) {
    // Its subscription ended since: asked again, its models are refused. The model kept is still named, greyed.
    fake.mode = mode;
    options = await read(true);
    assert.deepEqual(
      [options.unusable, options.error, options.models.map(item => [item.id, item.name])],
      // (Named as it was listed while it served, not by its identifier.)
      [reason, reason, [['gpt-test', 'GPT Test']]],
      mode,
    );
    // The models it listed before are no longer its models: read without « again », the same answer; and nothing can
    // be chosen (before, the list kept ten minutes let the choice go through).
    assert.equal((await read()).unusable, reason, mode);
    await assert.rejects(request('remote/choice', { model: 'gpt-test' }), /rien n’a été changé/, mode);
    // The same words as on its line of the settings, where it is chosen again.
    await request('remote/select', { id: null });
    await assert.rejects(request('remote/provider', { provider: 'chatgpt' }), { message: reason }, mode);
    fake.mode = 'ok';
    await request('remote/provider', { provider: 'chatgpt' });
    assert.equal((await read(true)).unusable, '', mode);
  }
  // A listing that only fails for now (no model listed is no refusal of the account): not greyed.
  fake.mode = 'empty';
  assert.equal((await read(true)).unusable, '');
});

test('the bar of the chat: a session of ChatGPT that expired is unusable, in the same words, without a call', async t => {
  const { models, dataDir } = await fixture(t),
    fake = await fakeChatGPT(t),
    account = await fake.account(dataDir, { stale: true }),
    { request } = await application(t, { dataDir, modelsDir: models, chatgpt: account });
  await request('remote/provider', { provider: 'chatgpt' });
  const record = JSON.parse(await readFile(join(dataDir, 'chatgpt-account.json'), 'utf8'));
  await writeFile(join(dataDir, 'chatgpt-account.json'), JSON.stringify({ ...record, expires_at: Date.now() - 1000 }));
  fake.mode = 'expired';
  const expired = 'La connexion à ChatGPT a expiré : reconnectez-vous dans Paramètres › Cloud.';
  // The renewal refused for good while it is the model of the chat: said, the model kept still named.
  let { options } = await request('remote/options?again=1');
  assert.deepEqual([options.unusable, options.models.map(item => item.id)], [expired, ['gpt-test']]);
  assert.equal((await request('remote')).chatgpt.expired, true);
  // Read again: the same words (before, « Connectez-vous d'abord », as if it had never been connected), no call.
  const asked = fake.asked.length;
  ({ options } = await request('remote/options'));
  assert.equal(options.unusable, expired);
  assert.equal(fake.asked.length, asked);
  await assert.rejects(account.models(), { message: expired, status: 409, gone: true });
});

test('a message refused for the account of its model: its models are asked again at the next reading', async () => {
  let listings = 0,
    served = true;
  const refusal = Object.assign(new Error('Votre compte ChatGPT ne peut pas servir ici.'), { status: 502, gone: true }),
    chat = new ChatModel({
      engine: {},
      remotes: {},
      chatgpt: {
        models: async () => {
          listings++;
          if (!served) throw refusal;
          return [{ id: 'gpt-test', name: 'GPT Test', efforts: ['low', 'high'] }];
        },
        respond: async () => {
          if (!served) throw refusal;
          return Response.json({});
        },
      },
    });
  chat.connection = { id: 'c1', preset: 'chatgpt', model: 'gpt-test', effort: 'high', baseUrl: 'https://chatgpt.com' };
  // Listed once, kept: a second reading asks nothing.
  assert.equal((await chat.options()).unusable, '');
  assert.deepEqual([(await chat.options()).efforts, listings], [['low', 'high'], 1]);
  await chat.request({ messages: [] });
  assert.equal(listings, 1);
  // The plan ended since: the message is refused, and the next reading asks the account again, which says why.
  served = false;
  await assert.rejects(chat.request({ messages: [] }), refusal);
  const options = await chat.options();
  assert.deepEqual([options.unusable, options.model, listings], [refusal.message, 'gpt-test', 2]);
  // A refusal of the request alone (a model that takes no such effort) changes nothing of what is kept.
  served = true;
  await chat.options();
  chat.chatgpt.respond = async () => {
    throw Object.assign(new Error('Ce modèle ne prend pas la force choisie.'), { status: 502 });
  };
  await assert.rejects(chat.request({ messages: [] }), /force choisie/);
  await chat.options();
  assert.equal(listings, 3);
});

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
    claude: { library: 'ready', error: '' },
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
    if (path === 'remote/select') {
      if (refuse[body.id]) throw Error(refuse[body.id]);
      server = { ...server, active: body.id };
      return Response.json(server);
    }
    throw Error('unexpected ' + path);
  };
  const remote = setupRemoteModels({ $, api, node, icon, confirmFn: () => true, onChange: () => drawn++ });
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
  refuse = { null: 'Attendez la fin de la réponse.' };
  assert.equal(await remote.select(null, 'local:abc'), false);
  assert.equal(remote.refused('local:abc'), 'Attendez la fin de la réponse.');
  assert.equal(remote.refused('service:s1'), '');

  // OpenRouter accepts: lit, and nothing refused is shown any more.
  refuse = {};
  lineOf(remote, 'openrouter').pick.onclick();
  await settled();
  assert.match(lineOf(remote, 'openrouter').row.className, /\bis-chosen\b/);
  assert.equal(remote.refused('local:abc'), '');
  assert.equal(remote.lines(false).some(row => /\bis-refused\b/.test(row.className)), false);
});

test('« Vos LLM »: a session of ChatGPT that expired keeps its line, greyed with its reason', async () => {
  const { $, node, icon } = fakePage();
  let server = {
    connections: [connection('c1', 'chatgpt')],
    active: null,
    presets: PRESETS,
    chatgpt: { connected: true, plan: true },
    openrouter: { pending: false, error: '' },
    claude: { library: 'ready', error: '' },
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
  const remote = setupRemoteModels({ $, api, node, icon, confirmFn: () => true, onAccount: id => opened.push(id) });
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
    claude: { library: 'ready', error: '' },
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
  const remote = setupRemoteModels({ $, api, node, icon, confirmFn: () => true, onChange: () => drawn++ });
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
    claude: { library: 'ready', error: '' },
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
    confirmFn: () => assert.fail('nothing is asked'),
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

test('the page of Ajouter un LLM: three gestures; the page of an account, in Moodix AI', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
    page = /<section class="settings-block llm-ways"[\s\S]*?<div class="settings-page llm-account-page"/.exec(html)[0],
    account = /<div class="settings-page llm-account-page"[\s\S]*?<div class="settings-page llm-address-page"/.exec(
      html,
    )[0],
    ai = html.slice(html.indexOf('id="settings-panel-ai"'), html.indexOf('id="settings-panel-generation"'));
  // Each gesture is a row that is clicked whole; the folder of the LLMs is an icon beside the file.
  assert.deepEqual(
    [...page.matchAll(/<button type="button" id="([\w-]+)" class="llm-way-go"/g)].map(match => match[1]),
    ['add-llm', 'llm-add-account', 'add-api'],
  );
  assert.match(page, /id="llm-home-open" class="llm-edit llm-way-side" aria-label="Ouvrir le dossier des LLM"/);
  assert.match(page, /id="llm-add-status" class="config-error llm-way-error" role="alert" hidden/);
  // No title that lists the rows, no row that repeats « Vos LLM », no button at the end of a row.
  assert.doesNotMatch(page, /<h3>|Vos comptes|class="secondary"/);
  for (const gone of ['llm-add-mine', 'llm-accounts', '<datalist', 'list="api-models"'])
    assert.equal(html.includes(gone), false, gone);
  // (0.6.791) The page of an account is a sub-page of Moodix AI: its « ‹ » named by the page (Ajouter un LLM, or
  // Moodix AI for the fiche of a LLM of the list), a card the fiches of remote-llm-ui.mjs fill. Not a second form:
  // no field, no button of its own; and no gesture of Moodix AI leads to another tab.
  assert.match(account, /^<div class="settings-page llm-account-page" data-settings-page="compte" hidden>/);
  assert.match(account, /<button type="button" id="account-back" class="settings-back" aria-label="Revenir à /);
  assert.match(account, /<h2 id="account-title" class="settings-panel-title">/);
  assert.match(account, /<div id="llm-account-cards" class="settings-card llm-account-cards"><\/div>/);
  assert.equal([...account.matchAll(/<(input|select|textarea|button)\b/g)].length, 1, 'its « ‹ » alone');
  assert.ok(ai.includes('data-settings-page="compte"') && ai.includes('data-settings-page="adresse"'));
  assert.doesNotMatch(ai, /data-settings-go=/);
  // The page of a server: its « ‹ » is named by the page (where it was opened from), « Ajouter » adds it.
  assert.match(html, /<button type="button" id="api-back" class="settings-back" aria-label="Revenir à Moodix AI"/);
  assert.match(html, /<button type="button" id="api-save" class="primary">Ajouter<\/button>/);
});
