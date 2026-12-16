import test from 'node:test';
import assert from 'node:assert/strict';
import { EFFORT_NAMES, effortState, modelLabel } from '../public/model-choice.mjs';

test('the pill of the bar of the chat: the model, then its level, in English (0.6.595)', () => {
  // The local model: its name, On or Off.
  assert.equal(modelLabel({ remote: null }, null, 'Qwen 3.5'), 'Qwen 3.5');
  assert.equal(modelLabel({ remote: null }, null, ''), 'Aucun LLM');
  assert.deepEqual(effortState({ remote: null }, null, true), { label: 'On', off: false, why: '' });
  assert.deepEqual(effortState({ remote: null }, null, false), { label: 'Off', off: true, why: '' });
  const status = { remote: { id: 'x', model: 'claude-opus-5-5', effort: 'high' } };
  assert.equal(modelLabel(status, null), 'claude-opus-5-5');
  assert.equal(effortState(status, null, false).label, 'High', 'a remote model: the level, not the local switch');
  // The name from the listing; the level the one kept for the connection (the one sent).
  const listed = { model: 'claude-opus-5-5', effort: 'high', efforts: ['low', 'high', 'xhigh'], models: [{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5' }] };
  assert.equal(modelLabel(status, listed), 'Claude Opus 5.5');
  assert.equal(effortState({ remote: { ...status.remote, effort: 'xhigh' } }, listed, true).label, 'Extra high');
  // Every level in English, the one exception to the French of Moodix; nothing but the level on the pill.
  assert.deepEqual(Object.values(EFFORT_NAMES), ['None', 'Minimal', 'Low', 'Medium', 'High', 'Extra high', 'Max']);
  // None chosen yet: none is sent, the service decides, nothing after the name; « None »: none goes, greyed.
  assert.deepEqual(effortState({ remote: { model: 'openrouter/free', effort: '' } }, null, true), {
    label: '',
    off: false,
    why: 'Aucune force choisie : le service décide.',
  });
  assert.equal(effortState({ remote: { ...status.remote, effort: 'none' } }, listed, true).label, 'None');
  assert.equal(effortState({ remote: { ...status.remote, effort: 'none' } }, listed, true).off, true);
  // A model that lists no level and none kept, a service that refuses the one chosen: greyed, and why (in
  // French). One kept still goes (the server sends it): said.
  assert.equal(effortState(status, { ...listed, efforts: [] }, true).label, 'High');
  assert.deepEqual(effortState({ remote: { ...status.remote, effort: '' } }, { ...listed, efforts: [] }, true), {
    label: '',
    off: true,
    why: 'Ce modèle ne propose pas de réglage de la réflexion.',
  });
  assert.equal(effortState(status, { ...listed, ignored: true }, true).off, true);
  // A listing that failed: the level kept, which still goes, is said.
  assert.equal(effortState(status, { models: [], efforts: [], error: 'erreur 503' }, true).label, 'High');
});
