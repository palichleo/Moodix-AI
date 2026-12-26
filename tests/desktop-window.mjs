import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { arret } from '../public/fenetre/arret.mjs';

// (0.6.588) The window of Axolithe (desktop/src/main.rs): one window only, and the cross that closes Axolithe but while a
// creation goes on. What the window does is only seen in the real window; here, what it is written to do.
const read = async name => (await readFile(new URL('../' + name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');

test('(0.6.588) what the page says a creation is: a take, the Bobine; never an answer of the chat', async () => {
  // (Ce que la fenêtre appelle est bien cette fonction-là.)
  assert.match(await read('public/app.js'), /\ndonner\(globalThis, 'axolitheCreations', creationsEnCours\);\n/);
  const creating = state => arret({ state }).creationsEnCours();
  const job = fields => ({ status: { toolJob: { state: 'generating', ...fields } } });
  // Nothing, or Axolithe answering in the chat: Axolithe may close.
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
  assert.equal(creating({ studio: { bobine: () => ({ creating: () => false }) } }), false);
  // The Bobine.
  assert.equal(creating({ studio: { bobine: () => ({ creating: () => true }) } }), true);
});
