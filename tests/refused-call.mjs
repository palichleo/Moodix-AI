import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { refusedCall } from '../lib/refused-call.mjs';
import { unreadAnswer } from '../lib/tool-runtime.mjs';

// (0.6.513) A call whole and right that the llama-server of Ollama refuses because an optional parameter is written
// before a required one: read by the application from the message of the error, which holds the call.
const WORKFLOW = 'e06b6ac9-0d3f-4538-b9ff-bf41cf3ef38f';
const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'create_video',
      parameters: {
        type: 'object',
        properties: {
          prompt: { type: 'string', minLength: 1, maxLength: 8000 },
          workflow: { type: 'string', enum: [WORKFLOW, 'eaec4e2f-0649-4e56-9bd9-809dc9390452'] },
          duration: { type: ['number', 'null'], minimum: 0.5, maximum: 120 },
          format: { type: 'string' },
          seed: { type: 'integer' },
          stage: { type: 'string' },
          intention: { type: 'string' },
          reference: { type: 'array', items: { type: 'object' } },
          start_image: { anyOf: [{ type: 'object', properties: { take: { type: 'integer' } } }] },
        },
        required: ['prompt', 'duration', 'intention'],
        additionalProperties: false,
      },
    },
  },
  { type: 'function', function: { name: 'make_film', parameters: { type: 'object', properties: { request: { type: 'string' } }, required: ['request'] } } },
];
const PROMPT =
  'A red fox with fluffy fur and pointed ears runs at full speed through a snow-covered forest at dawn. The white ' +
  'snow crunches under its paws.\nTall pine trees line the path.';
// As his engine said it on 28/11 (the prompt shortened): `workflow` before `intention`.
const said = (parameters, name = 'create_video') =>
  'Failed to parse input at pos 397: <tool_call>\n<function=' +
  name +
  '>\n' +
  parameters.map(([key, value]) => `<parameter=${key}>\n${value}\n</parameter>\n`).join('') +
  '</function>\n</tool_call>';
const REFUSED = said([
  ['prompt', PROMPT],
  ['duration', '8'],
  ['workflow', WORKFLOW],
  ['intention', 'An 8-second video of a fox running through snow in a forest, with MiniMax H3.'],
]);

test('the call the engine refused for the order of its parameters is read, each value in the type of its tool', () => {
  assert.equal(unreadAnswer(new Error(REFUSED)), true);
  const read = refusedCall(REFUSED, TOOLS, 'create_video');
  assert.equal(read.name, 'create_video');
  assert.deepEqual(JSON.parse(read.arguments), {
    prompt: PROMPT,
    duration: 8,
    workflow: WORKFLOW,
    intention: 'An 8-second video of a fox running through snow in a forest, with MiniMax H3.',
  });
  // No call begun by the engine (nothing streamed of it): any tool offered.
  assert.equal(refusedCall(REFUSED, TOOLS).name, 'create_video');
  // null for « no length given », a whole number, a decimal one, an object, a list.
  const typed = JSON.parse(
    refusedCall(
      said([
        ['prompt', 'A fox.'],
        ['duration', 'null'],
        ['seed', '42'],
        ['start_image', '{"take": 12}'],
        ['reference', '[{"take": 3}, {"take": 4}]'],
        ['intention', 'Un renard.'],
      ]),
      TOOLS,
    ).arguments,
  );
  assert.deepEqual(typed, { prompt: 'A fox.', duration: null, seed: 42, start_image: { take: 12 }, reference: [{ take: 3 }, { take: 4 }], intention: 'Un renard.' });
  assert.equal(JSON.parse(refusedCall(said([['prompt', 'x'], ['duration', '7.5'], ['intention', 'y']]), TOOLS).arguments).duration, 7.5);
  // A prompt that is a number, or JSON, stays the text it is.
  assert.equal(JSON.parse(refusedCall(said([['prompt', '2001'], ['duration', '5'], ['intention', 'y']]), TOOLS).arguments).prompt, '2001');
  // The call written as an object (another template).
  const json = 'Failed to parse input at pos 12: <tool_call>\n{"name": "make_film", "arguments": {"request": "Un film de 30 s."}}\n</tool_call>';
  assert.deepEqual(refusedCall(json, TOOLS), { name: 'make_film', arguments: '{"request":"Un film de 30 s."}' });
});

test('nothing is guessed: what cannot be read with certainty gives null, and the user is told as before', () => {
  const ok = [['prompt', 'x'], ['duration', '5'], ['intention', 'y']];
  // Not this error; a tool that was not offered; another call than the one the engine had begun.
  assert.equal(refusedCall('terminated', TOOLS), null);
  assert.equal(refusedCall(said(ok, 'modify_video'), TOOLS), null);
  assert.equal(refusedCall(said(ok), TOOLS, 'make_film'), null);
  // Cut before its end; a required parameter missing; one the tool does not have; the same one twice.
  assert.equal(refusedCall(REFUSED.slice(0, -20), TOOLS), null);
  assert.equal(refusedCall(said(ok.slice(0, 2)), TOOLS), null);
  assert.equal(refusedCall(said([...ok, ['camera', 'zoom']]), TOOLS), null);
  assert.equal(refusedCall(said([...ok, ['duration', '6']]), TOOLS), null);
  // A value that is not of its type: a length in words, a seed with a decimal, an image that is not an object.
  assert.equal(refusedCall(said([['prompt', 'x'], ['duration', 'huit secondes'], ['intention', 'y']]), TOOLS), null);
  assert.equal(refusedCall(said([...ok, ['seed', '4.5']]), TOOLS), null);
  assert.equal(refusedCall(said([...ok, ['start_image', 'prise 12']]), TOOLS), null);
  // Words between its parameters: not a call this reads.
  assert.equal(refusedCall(REFUSED.replace('<parameter=duration>', 'et aussi <parameter=duration>'), TOOLS), null);
  // An object with an argument the tool does not have.
  assert.equal(refusedCall('Failed to parse input at pos 1: <tool_call>{"name":"make_film","arguments":{"request":"x","plans":3}}</tool_call>', TOOLS), null);
});

test('the server makes the call read so, and says the error only when it could not be read', async () => {
  const server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.match(
    server,
    /if \(!firstWholeCall\(calls\)\) \{[\s\S]{0,400}read = calls\.length <= 1 \? refusedCall\(unread\.message, definitions, begun\) : null;\s+if \(!read\) \{\s+console\.error\([^\n]+\n\s+throw problem\('Le moteur n’a pas su lire la réponse du modèle\. Renvoyez votre message\.', 502\);\s+\}\s+calls\.length = 0;\s+const id = 'call_' \+ [^\n]+\s+calls\.push\(\{ id, type: 'function', function: read \}\);/,
  );
});
