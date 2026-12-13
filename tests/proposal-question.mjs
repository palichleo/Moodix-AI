import test from 'node:test';
import assert from 'node:assert/strict';
import { QUESTION_MAX, questionAsked, questionFor, questionIn } from '../lib/proposal-question.mjs';

const call = (name, args, id = 'c1') => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const user = content => ({ role: 'user', content });
const calls = (...made) => ({ role: 'assistant', content: '', tool_calls: made });
const result = (id, status) => ({ role: 'tool', tool_call_id: id, content: JSON.stringify({ status }) });
const ASKED = 'Plutôt au couchant, comme la prise 3, ou en plein jour ?';

test('(0.6.552) the question of a call: one sentence of a creation, trimmed; nothing else', () => {
  assert.equal(questionIn(call('create_video', { prompt: 'A walk.', question: `  ${ASKED}\n` })), ASKED);
  assert.equal(questionIn(call('create_image', { prompt: 'A cat.', question: 'Quel  format ?' })), 'Quel format ?');
  // None, empty, not a string, too long for one sentence, or a call that makes nothing.
  assert.equal(questionIn(call('create_video', { prompt: 'A walk.' })), '');
  assert.equal(questionIn(call('create_video', { prompt: 'A walk.', question: '  ' })), '');
  assert.equal(questionIn(call('create_video', { prompt: 'A walk.', question: 3 })), '');
  assert.equal(questionIn(call('create_video', { prompt: 'A walk.', question: 'x'.repeat(QUESTION_MAX + 1) })), '');
  assert.equal(questionIn(call('read_takes', { takes: [1], question: ASKED })), '');
  assert.equal(questionIn({ function: { name: 'create_video', arguments: '{not json' } }), '');
});

test('(0.6.552) one question per proposal: asked again right after its answer, it is let go', () => {
  const first = call('create_video', { prompt: 'A walk.', question: ASKED }, 'a');
  // Asked a first time: put with the proposal.
  assert.equal(questionFor([user('Anime la prise 3')], first), ASKED);
  // The user answered it (their message declined the proposal that waited): the call that comes is set as it is.
  const answered = [user('Anime la prise 3'), calls(first), result('a', 'denied'), user('Au couchant')];
  assert.equal(questionAsked(answered), true);
  assert.equal(questionFor(answered, call('create_video', { prompt: 'A walk at sunset.', question: ASKED }, 'b')), '');
  // A proposal without a question before the last message: a question may be asked.
  const plain = [
    user('Anime la prise 3'),
    calls(call('create_video', { prompt: 'A walk.' }, 'a')),
    result('a', 'denied'),
  ];
  assert.equal(questionAsked([...plain, user('Plus long')]), false);
  // Another talk since (the user wrote twice, no call between): a new request, a new question.
  assert.equal(questionAsked([...answered, { role: 'assistant', content: 'D’accord.' }, user('Une autre')]), false);
  assert.equal(questionAsked([]), false);
  assert.equal(questionAsked(null), false);
});
