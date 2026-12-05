import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { family } from '../lib/families.mjs';
import { TASKS } from '../lib/tasks.mjs';
import { resolveNativeWorkflow, unreadParameters, validateNativeWorkflow } from '../lib/native-workflows.mjs';
import { ToolCatalog, fitInputs, verbSlots } from '../lib/tool-catalog.mjs';

/**
 * (0.6.721) La réplique dans LTX 2.5 : un son, un seul, que la vidéo dit (runner/video/dialogue.py). Ici, ce que le
 * serveur en sait : la case et le réglage de la famille et du workflow fourni, qu'aucun outil de Moodix AI ne la
 * propose, et qu'une vidéo sans réplique est demandée au moteur exactement comme avant.
 */
const LTX = 'eaec4e2f-0649-4e56-9bd9-809dc9390452';
const shipped = async () =>
  JSON.parse(await readFile(new URL(`../runner/workflows/${LTX}.json`, import.meta.url), 'utf8'));
/** The shipped workflow as it was before the reply: without its case and its setting. */
async function before() {
  const workflow = await shipped();
  delete workflow.parameters.follow_sound;
  workflow.references = workflow.references.filter(slot => slot.role !== 'dialogue');
  return workflow;
}
const assets = { resolve: async id => ({ id, path: join(tmpdir(), `${id}.safetensors`) }) };
const START = { input: 'start', output_id: '11111111-2222-4333-8444-555555555555' };
const REPLY = { input: 'dialogue', output_id: '22222222-2222-4333-8444-555555555555' };

test('the family of LTX 2.5 takes one reply, a sound, and reads « Suivre le son » with it only', () => {
  const ltx = family('ltx25');
  assert.deepEqual(
    { ...ltx.roles.dialogue, note: undefined },
    { as: 'dialogue', media: 'audio', max: 1, label: 'Réplique', note: undefined },
  );
  assert.deepEqual(ltx.parameters.follow_sound.onlyWith, { role: 'dialogue' });
  assert.equal(ltx.template.parameters.follow_sound.value, 3);
  // Exclusive with a video to continue; with the subjects, it goes.
  assert.deepEqual(ltx.exclusive, [['source'], ['reference', 'dialogue']]);
});

test('the shipped workflow has the case « Réplique » and the guidance Lightricks advise', async () => {
  const workflow = validateNativeWorkflow(await shipped());
  assert.deepEqual(
    workflow.references.find(slot => slot.role === 'dialogue'),
    { id: 'dialogue', role: 'dialogue', required: false, name: 'Réplique' },
  );
  assert.deepEqual(workflow.parameters.follow_sound, { policy: 'fixed', value: 3 });
});

test('the reply is a role of the user’s hand only: never a tool of Moodix AI', async () => {
  assert.equal(TASKS.create_video.roles.dialogue.hand, true);
  assert.deepEqual(TASKS.create_video.roles.dialogue.media, ['audio']);
  const workflow = { ...validateNativeWorkflow(await shipped()), ready: true };
  const catalog = new ToolCatalog({ list: async () => [workflow] });
  const tools = await catalog.definitions();
  const video = tools.find(tool => tool.function.name === 'create_video');
  assert.ok(video, 'create_video offered');
  assert.ok(!JSON.stringify(video).includes('dialogue'), 'the reply is not in the tool of Moodix AI');
  // Nor on the card of a proposal of Moodix AI (verbSlots)…
  assert.ok(!verbSlots(workflow, 'create_video').some(slot => slot.id === 'dialogue'));
  // …but in the Studio, its case, a sound, for a new video; none in a continuation.
  const studio = await catalog.studio();
  const made = studio.create_video.find(item => item.id === LTX);
  assert.deepEqual(made.roles.dialogue, { count: 1, media: ['audio'], many: false });
  assert.equal(made.inputs.dialogue, 'dialogue');
  assert.equal(studio.extend_video.find(item => item.id === LTX).roles.dialogue, undefined);
});

test('a reply goes with an image and with subjects, never with a video to continue', async () => {
  const workflow = validateNativeWorkflow(await shipped());
  const sound = { media: 'audio' },
    picture = { media: 'image' };
  const fit = fitInputs(workflow, { start_image: [picture], reference: [picture], dialogue: [sound] }, 'create_video');
  assert.deepEqual(fit.left, []);
  assert.deepEqual(fit.placed.map(item => item.slot.id).sort(), ['dialogue', 'start', 'subject-1']);
  const apart = fitInputs(workflow, { source: [{ media: 'video' }], dialogue: [sound] }, 'create_video');
  assert.deepEqual(apart.left, [{ role: 'dialogue', index: 0, kind: 'apart' }]);
});

test('without a reply, a video is asked of the engine exactly as before: « Suivre le son » is no part of it', async () => {
  const options = { seed: 11, allowPendingReferences: true, byHand: true, jobId: '33333333-2222-4333-8444-555555555555' };
  const args = { prompt: 'A lighthouse at dusk', intention: 'x', frames: 121, references: [START] };
  const now = await resolveNativeWorkflow(await shipped(), args, assets, options);
  const then = await resolveNativeWorkflow(await before(), args, assets, options);
  assert.equal(now.parameters.follow_sound, undefined);
  assert.deepEqual(now.parameters, then.parameters);
  assert.deepEqual(now.references, then.references);
  assert.deepEqual(now.components, then.components);
  assert.deepEqual(now.loras, then.loras);
  const workflow = validateNativeWorkflow(await shipped());
  assert.ok(Object.hasOwn(unreadParameters(workflow, [START]), 'follow_sound'));
  assert.ok(!Object.hasOwn(unreadParameters(workflow, [START, REPLY]), 'follow_sound'));
  // And without any input at all.
  const bare = { prompt: 'A lighthouse at dusk', intention: 'x', frames: 121 };
  assert.deepEqual(
    (await resolveNativeWorkflow(await shipped(), bare, assets, options)).parameters,
    (await resolveNativeWorkflow(await before(), bare, assets, options)).parameters,
  );
});

test('with a reply, the job carries it and « Suivre le son »', async () => {
  const options = { seed: 11, allowPendingReferences: true, byHand: true };
  const job = await resolveNativeWorkflow(
    await shipped(),
    { prompt: 'She says it', intention: 'x', frames: 121, references: [START, REPLY] },
    assets,
    options,
  );
  assert.equal(job.parameters.follow_sound, 3);
  assert.deepEqual(
    job.references.map(ref => ref.role),
    ['start_image', 'dialogue'],
  );
});
