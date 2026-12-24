import test from 'node:test';
import assert from 'node:assert/strict';
import { tourDuServeur } from '../public/chat/tour.mjs';
test('global context appears once at the start of the model context and never grows with successive messages', async () => {
  const state = { messages: [], globalInstructions: 'Initial guidance', conversationInstructions: null };
  const { chatRequest } = tourDuServeur({ state });
  let request = chatRequest([{ role: 'user', content: 'Hi' }]);
  assert.equal(request.messages[0].role, 'system');
  assert.match(request.messages[0].content, /Contexte fourni par l’utilisateur/);
  assert.equal(request.messages.filter(m => m.content.includes('Initial guidance')).length, 1);
  state.conversationInstructions = state.globalInstructions;
  state.globalInstructions = 'Changed guidance';
  state.messages = [
    { role: 'user', content: 'Hi' },
    { role: 'assistant', content: 'Answer' },
  ];
  request = chatRequest([...state.messages, { role: 'user', content: 'Continue' }]);
  assert.match(request.messages[0].content, /Initial guidance/);
  assert.doesNotMatch(JSON.stringify(request), /Changed guidance/);
  assert.equal(request.messages.filter(m => m.content.includes('Initial guidance')).length, 1);
  state.conversationInstructions = '';
  request = chatRequest(state.messages);
  assert.doesNotMatch(JSON.stringify(request), /Changed guidance/);
});
