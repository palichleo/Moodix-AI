import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { namesModel, withoutUnnamedWorkflow } from '../lib/unnamed-workflow.mjs';

// (0.6.512) In the Chat, the model of a video is named by the user or chosen by the application: one the chat model
// names on its own is left out of its call (his real trial of 28/11: MiniMax H3 Omni for « une vidéo de 8 secondes »).
const MODELS = [
  { family: 'ltx25', name: 'LTX 2.5', create_video: { id: 'ltx-id', name: 'LTX 2.5' }, extend_video: { id: 'ltx-id', name: 'LTX 2.5' } },
  { family: 'minimax_h3', name: 'MiniMax H3', create_video: { id: 'h3-id', name: 'MiniMax H3 Omni' }, extend_video: null },
  { family: 'pi_h3', name: 'pi H3', create_video: { id: 'pi-id', name: 'pi H3' }, extend_video: null },
  { family: 'wan22', name: 'Wan 2.2', create_video: { id: 'wan-id', name: 'Wan 2.2' }, extend_video: null },
];
const user = content => [{ role: 'user', content }];
const args = more => JSON.stringify({ prompt: 'A fox runs in the snow.', duration: 8, ...more });
const left = (asked, more, verb = 'create_video') => JSON.parse(withoutUnnamedWorkflow(args(more), verb, user(asked), MODELS));

test('a workflow the user did not name is left out of the call of a video; the rest of the call is kept', () => {
  const routed = left('Fais-moi une vidéo de 8 secondes d’un renard qui court dans la neige.', { workflow: 'h3-id' });
  assert.deepEqual(routed, { prompt: 'A fox runs in the snow.', duration: 8 });
  // By its name too (a capable model is shown names), and for a continuation.
  assert.equal(left('Une vidéo d’un renard.', { workflow: 'MiniMax H3 Omni' }).workflow, undefined);
  assert.equal(left('Prolonge-la.', { workflow: 'ltx-id', source: { take: 3 } }, 'extend_video').workflow, undefined);
});

test('a workflow the user names is kept, however they write it', () => {
  for (const asked of [
    'Fais une vidéo d’un renard avec MiniMax H3.',
    'une vidéo d’un renard, avec minimax-h3 omni',
    'Utilise Minimax pour cette vidéo.',
    'avec MINIMAXH3 stp',
  ])
    assert.equal(left(asked, { workflow: 'h3-id' }).workflow, 'h3-id', asked);
  assert.equal(left('Fais-la avec Wan 2.2.', { workflow: 'wan-id' }).workflow, 'wan-id');
  assert.equal(left('fais la avec wan', { workflow: 'wan-id' }).workflow, 'wan-id');
  assert.equal(left('Essaie avec pi H3.', { workflow: 'pi-id' }).workflow, 'pi-id');
  assert.equal(left('avec LTX-2.5', { workflow: 'ltx-id' }).workflow, 'ltx-id');
  // Named in an earlier message of the conversation: still theirs.
  const earlier = [
    { role: 'user', content: 'Pour les vidéos, prends MiniMax H3.' },
    { role: 'assistant', content: 'D’accord.' },
    { role: 'user', content: [{ type: 'text', text: 'Une vidéo d’un renard.' }] },
  ];
  assert.equal(JSON.parse(withoutUnnamedWorkflow(args({ workflow: 'h3-id' }), 'create_video', earlier, MODELS)).workflow, 'h3-id');
});

test('a word that only looks like a name names nothing; another model named does not keep this one', () => {
  // « swan », « pixel », « wanted »: not Wan 2.2, not pi H3.
  assert.equal(namesModel(user('A swan on a lake, wanted in pixel art.'), ['Wan 2.2', 'pi H3']), false);
  assert.equal(left('Fais une vidéo avec LTX 2.5.', { workflow: 'h3-id' }).workflow, undefined);
  // What the application wrote in the name of the user (`internal`) names nothing; nor what Moodix said.
  const told = [
    { role: 'user', content: 'Une vidéo d’un renard.' },
    { role: 'assistant', content: 'Un clip pour MiniMax H3 Omni.' },
    { role: 'user', internal: true, content: 'Référence : MiniMax H3.' },
  ];
  assert.equal(JSON.parse(withoutUnnamedWorkflow(args({ workflow: 'h3-id' }), 'create_video', told, MODELS)).workflow, undefined);
});

test('anything else comes back as it is', () => {
  const same = (text, verb = 'create_video') => assert.equal(withoutUnnamedWorkflow(text, verb, user('Un renard.'), MODELS), text);
  // Another verb (the workflows of a sound are the model's to choose), no workflow, one the list does not know (the
  // router answers it), arguments that cannot be read.
  same(args({ workflow: 'h3-id' }), 'create_audio');
  same(args({ workflow: 'h3-id' }), 'create_image');
  same(args({}));
  same(args({ workflow: 'inconnu' }));
  same('{pas du JSON');
  same(args({ workflow: 12 }));
});

test('the server looks itself in the Chat, before the call is routed', async () => {
  const server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.match(
    server,
    /if \(body\.inStudio !== true && \/"workflow"\/\.test\(calls\[0\]\.function\.arguments\)\)\s+calls\[0\]\.function\.arguments = withoutUnnamedWorkflow\(\s+calls\[0\]\.function\.arguments,\s+calls\[0\]\.function\.name,\s+body\.messages,\s+await runtime\.tools\.videoModels\(\),\s+\);/,
  );
});
