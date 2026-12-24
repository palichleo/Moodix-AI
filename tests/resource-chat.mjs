import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import * as sessionCopies from '../public/session-copies.mjs';
import * as chatVideos from '../public/chat-videos.mjs';
import * as transcript from '../public/transcript.mjs';

test('a failed description save keeps the composer intact and never sends a chat request', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    // Moodix n'y demande rien : aucune création proposée qu'un « vas-y » ferait partir.
    state = { demarree: true, config: { enginePath: 'engine', modelPath: 'model' }, demandes: { enCours: () => null, question: () => null } },
    prompt = { value: 'Keep my message' },
    send = { disabled: false };
  let calls = 0,
    warning = '';
  const context = {
    ...sessionCopies,
    ...chatVideos,
    ...transcript,
    turnActions() {},
    state,
    $: id => (id === 'send' ? send : prompt),
    assetsUI: { flush: async () => false },
    // Nothing set aside beside it (0.6.90): it may begin.
    mayBeginBeside: () => true,
    citedTakes: { show() {}, forget() {} },
    updateControls() {},
    notice: text => {
      warning = text;
    },
    api: () => {
      calls++;
    },
  };
  const fn =
    source.slice(source.indexOf('async function sendMessage('), source.indexOf('// (0.6.92: no « ● Studio »')) +
    // (21/12) What another conversation holds (workHeld, proposalAway) and the registry of turns (busyHere…): none here.
    source.slice(source.indexOf('function workHeld('), source.indexOf('function beginWork('));
  runInNewContext(fn + '\nthis.send=sendMessage;', context);
  await context.send({ preventDefault() {} });
  assert.equal(calls, 0);
  assert.equal(prompt.value, 'Keep my message');
  assert.equal(state.preparing, false);
  assert.match(warning, /description/);
});
