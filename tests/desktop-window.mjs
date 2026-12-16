import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

// (0.6.588) The window of Moodix (desktop/src/main.rs): one window only, and the cross that closes Moodix but while a
// creation goes on. What the window does is only seen in the real window; here, what it is written to do.
const read = async name => (await readFile(new URL('../' + name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');

test('(0.6.588) what the page says a creation is: a take, the queue of the Studio, the Bobine; never an answer of the chat', async () => {
  const app = await read('public/app.js');
  const source = app.match(/\nglobalThis\.moodixCreations = (\(\) => \{\n[^]*?\n\});\n/)?.[1];
  const creating = state => runInNewContext(`(${source})`, { state })();
  const job = fields => ({ status: { toolJob: { state: 'generating', ...fields } } });
  // Nothing, or Moodix answering in the chat: Moodix may close.
  assert.equal(creating({}), false);
  assert.equal(creating({ work: { kind: 'turn' }, status: { toolJob: null } }), false);
  // A take being made, of the Chat, of the Studio, or followed again.
  assert.equal(creating(job({})), true);
  assert.equal(creating(job({ state: 'restarting' })), true);
  assert.equal(creating({ work: { kind: 'studio' } }), true);
  assert.equal(creating({ work: { kind: 'follow' } }), true);
  // Its end: done, failed, or the card not confirmed free (nothing to wait for: closing gives it back).
  for (const state of ['done', 'error', 'cancelled']) assert.equal(creating(job({ state })), false);
  assert.equal(creating(job({ blocked: true })), false);
  // The queue of the Studio, between two of its requests too; paused, it waits for the user.
  assert.equal(creating({ studio: { queueHolds: () => true } }), true);
  assert.equal(creating({ studio: { queueHolds: () => false, bobine: () => ({ creating: () => false }) } }), false);
  // The Bobine.
  assert.equal(creating({ studio: { queueHolds: () => false, bobine: () => ({ creating: () => true }) } }), true);
});
