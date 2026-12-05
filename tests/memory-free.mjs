import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createApplication } from '../server.mjs';

// (0.6.802) « Libérer la mémoire » (Paramètres › Application › Ordinateur et moteurs): POST /api/memory/free gives
// back what Moodix holds in memory and on the card, by what « Arrêter » already does; never under a work.
const engineFixture = fileURLToPath(new URL('./fixtures/fake-engine.mjs', import.meta.url));

/** The engines of the dictation and of the voice, which only say what they were asked. */
function helper(name, asked) {
  return {
    builds: null,
    downloads: null,
    busy: false,
    load: async () => {},
    status: async () => ({ installed: false, engine: { state: 'stopped' } }),
    unload: async () => void asked.push(name + ' unload'),
    stop: async () => void asked.push(name + ' stop'),
    cancel() {},
    close: async () => {},
  };
}
async function moodix(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'moodix-memory-free-'));
  const asked = [];
  const app = await createApplication({
    port: 0,
    dataDir,
    filePicker: async () => null,
    dictation: helper('dictation', asked),
    voice: helper('voice', asked),
    spawnProcess: (_, args, opts) => spawn(process.execPath, [engineFixture, ...args], opts),
  });
  t.after(async () => {
    await app.close();
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const initial = await (await fetch(`${app.url}/api/bootstrap`)).json();
  const api = (route, body) =>
    fetch(`${app.url}/api/${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${initial.token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { app, api, asked, dataDir, initial };
}
/** A model of the chat started on the engine of the tests. */
async function started({ api, dataDir, initial }) {
  const modelPath = join(dataDir, 'model.gguf');
  await writeFile(modelPath, Buffer.from('GGUF\x03\0\0\0'));
  const config = { ...initial.config, enginePath: process.execPath, modelPath, projectorPath: '', gpuLayers: 0 };
  assert.equal((await api('settings', { config })).status, 200);
  assert.equal((await api('start', {})).status, 202);
  for (let tries = 0; tries < 100; tries++) {
    const status = await (await api('status')).json();
    if (status.state === 'ready') return;
    assert.notEqual(status.state, 'error', status.error);
    await new Promise(done => setTimeout(done, 50));
  }
  assert.fail('the model of the chat did not start');
}

test('« Libérer la mémoire » stops the chat model and unloads the dictation and the voice; it says what left', async t => {
  const page = await moodix(t),
    { api, asked } = page;
  await started(page);
  const answer = await api('memory/free', {});
  assert.equal(answer.status, 200, await answer.clone().text());
  const said = await answer.json();
  // The status of the page with it: the model of the chat is stopped, as after « Arrêter ».
  assert.equal(said.state, 'stopped');
  assert.equal((await (await api('status')).json()).state, 'stopped');
  assert.deepEqual(asked, ['dictation unload', 'voice unload']);
  assert.deepEqual(said.freed, { chat: true, card: false, models: false, dictation: true, voice: true });
  // Asked again with nothing held: nothing fails, and nothing more is said to have left the chat.
  const again = await (await api('memory/free', {})).json();
  assert.equal(again.freed.chat, false);
  assert.equal(again.state, 'stopped');
});

test('« Libérer la mémoire » is refused with its reason while Moodix AI answers; nothing is touched', async t => {
  const page = await moodix(t),
    { app, api, asked, initial } = page;
  await started(page);
  // An answer under way (the engine of the tests never ends the one to « lent »), until the page leaves it.
  const controller = new AbortController();
  const answering = fetch(`${app.url}/api/chat`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${initial.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages: [{ role: 'user', content: 'lent' }],
      conversationId: 'a1111111-1111-4111-8111-111111111111',
    }),
    signal: controller.signal,
  }).catch(() => null);
  let busy = false;
  for (let tries = 0; tries < 100 && !busy; tries++) {
    busy = (await (await api('status')).json()).busy === true;
    if (!busy) await new Promise(done => setTimeout(done, 25));
  }
  assert.equal(busy, true, 'the answer is under way');
  const answer = await api('memory/free', {});
  assert.equal(answer.status, 409);
  assert.equal((await answer.json()).error, 'Attendez la fin de la réponse en cours.');
  // Nothing was touched: the model still answers, the dictation and the voice were asked nothing.
  assert.equal((await (await api('status')).json()).state, 'ready');
  assert.deepEqual(asked, []);
  controller.abort();
  await answering;
  // The answer left: the memory can be given back.
  let freed = null;
  for (let tries = 0; tries < 100 && !freed; tries++) {
    const next = await api('memory/free', {});
    if (next.status === 200) freed = (await next.json()).freed;
    else await new Promise(done => setTimeout(done, 25));
  }
  assert.equal(freed?.chat, true);
});

test('« Arrêter » still gives everything back, the same way (the same code since 0.6.802)', async t => {
  const page = await moodix(t),
    { api, asked } = page;
  await started(page);
  const answer = await api('stop', {});
  assert.equal(answer.status, 200);
  const said = await answer.json();
  assert.equal(said.state, 'stopped');
  assert.equal('freed' in said, false);
  assert.deepEqual(asked, ['dictation unload', 'voice unload']);
});
