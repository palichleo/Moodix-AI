import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import * as sessionCopies from '../public/session-copies.mjs';
import { settledNotes } from '../public/transcript.mjs';
test('global context appears once at the start of the model context and never grows with successive messages', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    begin = source.indexOf('function chatRequest('),
    end = source.indexOf('async function sendMessage(', begin);
  const state = { messages: [], globalInstructions: 'Initial guidance', conversationInstructions: null };
  const sandbox = { state, ...sessionCopies, settledNotes };
  runInNewContext(source.slice(begin, end) + '\nthis.request=chatRequest;', sandbox);
  let request = sandbox.request([{ role: 'user', content: 'Hi' }]);
  assert.equal(request.messages[0].role, 'system');
  assert.match(request.messages[0].content, /Contexte fourni par l’utilisateur/);
  assert.equal(request.messages.filter(m => m.content.includes('Initial guidance')).length, 1);
  state.conversationInstructions = state.globalInstructions;
  state.globalInstructions = 'Changed guidance';
  state.messages = [
    { role: 'user', content: 'Hi' },
    { role: 'assistant', content: 'Answer' },
  ];
  request = sandbox.request([...state.messages, { role: 'user', content: 'Continue' }]);
  assert.match(request.messages[0].content, /Initial guidance/);
  assert.doesNotMatch(JSON.stringify(request), /Changed guidance/);
  assert.equal(request.messages.filter(m => m.content.includes('Initial guidance')).length, 1);
  state.conversationInstructions = '';
  request = sandbox.request(state.messages);
  assert.doesNotMatch(JSON.stringify(request), /Changed guidance/);
});
