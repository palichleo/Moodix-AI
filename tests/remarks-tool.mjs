// (0.6.603, l'atelier, étape 3) The tools of the chat model for the takes the user talks about (lib/remarks-tool.mjs):
// offered for a message that names takes, their calls read for the page, their answers for the model.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHOICE_TOOL,
  REMARKS_TOOL,
  namedTakes,
  takeToolRequest,
  takeToolResult,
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

test('the answer of the user, as the model reads it', () => {
  const remarks = { kind: 'remarks', items: [{ take: 1, understood: 'a' }] };
  assert.deepEqual(takeToolResult(remarks, { validated: true, items: [{ take: 1, understood: 'b' }] }).items, [
    { take: 1, understood: 'b' },
  ]);
  assert.equal(takeToolResult(remarks, { validated: false }).status, 'cancelled');
  assert.equal(takeToolResult({ kind: 'choice' }, { take: 86 }).status, 'chosen');
  assert.equal(takeToolResult({ kind: 'choice' }, {}).status, 'cancelled');
});
