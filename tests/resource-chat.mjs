import test from 'node:test';
import assert from 'node:assert/strict';
import { messagesQuiAttendent } from '../public/chat/saisie/attendre.mjs';
import { envoi } from '../public/chat/saisie/envoyer.mjs';
import { registre } from '../public/conversations/registre.mjs';
import { assembler } from './fixtures/axolithe.mjs';

test('a failed description save keeps the composer intact and never sends a chat request', async () => {
  // Axolithe n'y demande rien : aucune création proposée qu'un « vas-y » ferait partir.
  const state = { demarree: true, config: { enginePath: 'engine', modelPath: 'model' }, demandes: { enCours: () => null, question: () => null } },
    prompt = { value: 'Keep my message' },
    send = { disabled: false };
  let calls = 0,
    warning = '';
  const context = {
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
  assembler(context, registre, messagesQuiAttendent, envoi);
  await context.sendMessage({ preventDefault() {} });
  assert.equal(calls, 0);
  assert.equal(prompt.value, 'Keep my message');
  assert.equal(state.preparing, false);
  assert.match(warning, /description/);
});
