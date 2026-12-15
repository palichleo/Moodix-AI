// (0.6.603, l'atelier, étape 3) The tools of the chat model for the takes the user talks about (lib/remarks-tool.mjs):
// offered for a message that names takes, their calls read for the page, their answers for the model.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApplication } from '../server.mjs';
import { nativeFields } from '../lib/native-messages.mjs';
import {
  CHOICE_TOOL,
  REMARKS_TOOL,
  namedTakes,
  takeToolRequest,
  takeToolsFor,
} from '../lib/remarks-tool.mjs';

const said = content => [{ role: 'assistant', content: 'x' }, { role: 'user', content }];
const call = (name, args) => ({ id: 'c1', function: { name, arguments: JSON.stringify(args) } });

test('the takes named in a message, once each, in their order', () => {
  assert.deepEqual(namedTakes('[Dictée 0:42] [Prise 183] Celle-là. [Prise 97] Trop forte. [Prise 183] Encore.'), [183, 97]);
  assert.deepEqual(namedTakes('la prise 12, sans marque'), []);
});

test('offered only for a message that names takes: the remarks from two, the choice from one', () => {
  const names = messages => takeToolsFor(messages).map(tool => tool.function.name);
  assert.deepEqual(names(said('Bonjour')), []);
  assert.deepEqual(names(said('[Prise 183] plus chaude')), [CHOICE_TOOL]);
  assert.deepEqual(names(said('[Prise 183] gardée. [Prise 97] trop forte.')), [REMARKS_TOOL, CHOICE_TOOL]);
  // A message of the application in the user's name does not count; the parts of a message with pictures do.
  assert.deepEqual(names([...said('[Prise 1] a [Prise 2] b'), { role: 'user', internal: true, content: 'rien' }]), [
    REMARKS_TOOL,
    CHOICE_TOOL,
  ]);
  assert.deepEqual(names(said([{ type: 'text', text: '[Prise 4] et [Prise 5]' }, { type: 'image_url', image_url: {} }])), [
    REMARKS_TOOL,
    CHOICE_TOOL,
  ]);
  // The words of a large model are longer; the schema is the same.
  const [capable] = takeToolsFor(said('[Prise 1] a [Prise 2] b'), { capable: true });
  assert.match(capable.function.description, /Before doing anything/);
  assert.deepEqual(capable.function.parameters.required, ['items']);
});

test('a call read for the page, or refused with why', () => {
  assert.deepEqual(
    takeToolRequest(call(REMARKS_TOOL, { items: [{ take: 183, understood: ' À garder telle quelle. ' }, { take: 'x', understood: 'non' }] })),
    { kind: 'remarks', call: call(REMARKS_TOOL, { items: [{ take: 183, understood: ' À garder telle quelle. ' }, { take: 'x', understood: 'non' }] }), items: [{ take: 183, understood: 'À garder telle quelle.' }] },
  );
  assert.throws(() => takeToolRequest(call(REMARKS_TOOL, { items: [] })), /items doit donner/);
  const asked = takeToolRequest(call(CHOICE_TOOL, { question: 'Laquelle ?', takes: [86, 184] }));
  assert.deepEqual([asked.kind, asked.question, asked.takes], ['choice', 'Laquelle ?', [86, 184]]);
  assert.throws(() => takeToolRequest(call(CHOICE_TOOL, { question: 'Laquelle ?', takes: [86, 86] })), /deux numéros/);
  assert.equal(takeToolRequest(call('create_image', {})), null);
});


test('(0.6.943) the user asked the same thing twice for one message: sent back, with what to do', () => {
  const remarks = items => call(REMARKS_TOOL, { items: items.map(take => ({ take, understood: 'Plus sombre.' })) }),
    choice = (...takes) => call(CHOICE_TOOL, { question: 'Laquelle ?', takes }),
    answered = (made, result) => [
      ...said('[Prise 1] a [Prise 2] b'),
      { role: 'assistant', content: '', tool_calls: [made] },
      { role: 'tool', tool_call_id: made.id, content: JSON.stringify(result) },
    ];
  const validated = answered(remarks([1, 2]), { status: 'validated', items: [] });
  assert.throws(() => takeToolRequest(remarks([1, 2]), validated), /déjà répondu à ces remarques/);
  // Declined: they were asked too, and answered.
  assert.throws(
    () => takeToolRequest(remarks([1, 2]), answered(remarks([1, 2]), { status: 'not_validated' })),
    /déjà répondu à ces remarques/,
  );
  // A call sent back for its arguments asked nothing: the corrected one is put to the user.
  const refused = answered(remarks([1, 2]), { status: 'error', message: 'items doit donner…' });
  assert.equal(takeToolRequest(remarks([1, 2]), refused).kind, 'remarks');
  // A doubt between two other takes is another question; the same two, in either order, are not.
  const chosen = answered(choice(1, 2), { status: 'chosen', take: 1 });
  assert.equal(takeToolRequest(choice(1, 3), chosen).kind, 'choice');
  assert.throws(() => takeToolRequest(choice(2, 1), chosen), /déjà répondu pour ces deux prises/);
  // The next message of the user begins again.
  assert.equal(takeToolRequest(remarks([1, 2]), [...validated, { role: 'user', content: '[Prise 1] c [Prise 2] d' }]).kind, 'remarks');
});

test('(0.6.943) through the application: every tool offered may be called, and these two reach the page', { timeout: 30000 }, async t => {
  // Since the 0.6.603 both were offered and refused when called: « Appel de fonction invalide. » ended the answer.
  const fixture = fileURLToPath(new URL('./fixtures/fake-tool-engine.mjs', import.meta.url)),
    root = await mkdtemp(join(tmpdir(), 'moodix-remarks-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const app = await createApplication({
    port: 0,
    dataDir: root,
    openUrl: () => {},
    spawnProcess: (_command, args, options) => spawn(process.execPath, [fixture, ...args], options),
  });
  t.after(() => app.close());
  const boot = await (await fetch(app.url + '/api/bootstrap')).json(),
    post = (path, body) =>
      fetch(app.url + '/api/' + path, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + boot.token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    modelPath = join(root, 'llm.gguf'),
    conversationId = randomUUID();
  await writeFile(modelPath, 'GGUF\x03\0\0\0');
  const memory = { contextSize: 8192, maxOutputTokens: 4096, gpuLayers: 0 };
  assert.equal((await post('config', { enginePath: process.execPath, modelPath, projectorPath: '', ...memory })).status, 200);
  assert.equal((await post('start', {})).status, 202);
  const ready = async () =>
    (await (await fetch(app.url + '/api/status', { headers: { Authorization: 'Bearer ' + boot.token } })).json()).state;
  for (let i = 0; i < 400 && (await ready()) !== 'ready'; i++) await new Promise(resolve => setTimeout(resolve, 25));
  /** The events of the answer to `messages`. */
  const ask = async messages =>
    (await (await post('chat', { messages, conversationId, turnId: randomUUID() })).text())
      .split('\n')
      .filter(line => line.startsWith('data: {'))
      .map(line => JSON.parse(line.slice(6)));
  const user = content => ({ role: 'user', content });

  const offered = (await ask([user('inspect tool context [Prise 1] plus sombre [Prise 2] gardée')])).find(
    event => event.local_test_payload,
  ).local_test_payload.tools;
  assert.ok([REMARKS_TOOL, CHOICE_TOOL].every(name => offered.some(tool => tool.function.name === name)));
  for (const { function: tool } of offered)
    assert.doesNotThrow(
      () =>
        nativeFields({ role: 'assistant', tool_calls: [{ id: 'c1', type: 'function', function: { name: tool.name, arguments: '{}' } }] }),
      tool.name,
    );

  const items = [
      { take: 1, understood: '[Prise 1] plus sombre' },
      { take: 2, understood: '[Prise 2] gardée' },
    ],
    remarked = user(`generate call ${REMARKS_TOOL} ${JSON.stringify({ items })}`),
    asked = await ask([remarked]),
    request = asked.find(event => event.local_tool_request)?.local_tool_request;
  assert.deepEqual([asked.find(event => event.error)?.error, request?.kind, request?.items], [undefined, 'remarks', items]);
  const between = await ask([user(`generate call ${CHOICE_TOOL} ${JSON.stringify({ question: '[Prise 1] ou [Prise 2] ?', takes: [1, 2] })}`)]);
  assert.equal(between.find(event => event.local_tool_request)?.local_tool_request.kind, 'choice');

  // What the page keeps of it is a conversation the server takes: saved, and sent again with its answer.
  const answer = { role: 'tool', tool_call_id: request.call.id, content: JSON.stringify({ status: 'validated', items }) },
    kept = [remarked, { role: 'assistant', content: '', tool_calls: [request.call] }, answer];
  const saved = await post('history/save', { id: conversationId, messages: kept });
  assert.equal(saved.status, 200, await saved.clone().text());
  assert.equal((await ask(kept)).find(event => event.error), undefined);
});
