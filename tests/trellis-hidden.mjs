import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { families, family, familyCatalog } from '../lib/families.mjs';
import { validateNativeWorkflow } from '../lib/native-workflows.mjs';
import { STUDIO_VERBS } from '../lib/studio.mjs';
import { TASKS } from '../lib/tasks.mjs';
import { ToolCatalog } from '../lib/tool-catalog.mjs';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const manifests = () =>
  readdirSync(new URL('../runner/families/', import.meta.url))
    .filter(name => name.endsWith('.json'))
    .map(name => [name.slice(0, -5), read(`../runner/families/${name}`)]);
const shipped = () =>
  readdirSync(new URL('../runner/workflows/', import.meta.url))
    .filter(name => name.endsWith('.json'))
    .map(name => read(`../runner/workflows/${name}`));

// (0.6.526) Objets 3D, lot 1: TRELLIS was a family of the engine the application did not offer (`hidden`).
// (0.6.555) Lot 4: it is offered, in the tab « Objet 3D » of the Studio; no family is hidden any more.
test('(0.6.555) TRELLIS is offered: its family, its shipped workflow, its verb of the user’s own hand', () => {
  assert.equal(Object.hasOwn(families(), 'trellis'), true);
  assert.equal(family('trellis').mediaType, 'object');
  const workflow = shipped().find(item => item.pipeline === 'trellis');
  assert.ok(workflow, 'a shipped workflow runs TRELLIS');
  assert.doesNotThrow(() => validateNativeWorkflow(workflow));
  // Its « Finesse » as the editor saves it (a choice of the user's, « Normale » at first).
  assert.deepEqual(workflow.parameters.detail, {
    policy: 'fixed',
    value: 'normal',
    choices: ['light', 'normal', 'fine', 'max'],
  });
  // Never a tool of the chat model (lib/tool-catalog.mjs skips a verb of the hand), made from one image, no prompt.
  assert.equal(TASKS.create_object.hand, true);
  assert.equal(TASKS.create_object.output, 'object');
  assert.equal(TASKS.create_object.prompt, undefined);
  assert.deepEqual(TASKS.create_object.roles.source.media, ['image']);
});

test('(0.6.555) the Studio has TRELLIS, its fineness and its image; Moodix AI never has it', async () => {
  const workflow = { ...shipped().find(item => item.pipeline === 'trellis'), ready: true, enabled: true },
    catalog = new ToolCatalog({ list: async () => [workflow] });
  const [tool] = (await catalog.studio()).create_object;
  assert.deepEqual([tool.name, tool.media, tool.verb, tool.follows], ['TRELLIS', 'object', 'create_object', undefined]);
  // (0.6.575) The image of the object, then up to three other views of it, sent as a list.
  assert.deepEqual(tool.roles.source, { count: 4, media: ['image'], many: true, required: true });
  // (Its policy as the shipped file has it; the server makes it the user's, « fixed », as every model setting.)
  assert.deepEqual(
    tool.settings.map(({ key, type, choices, default: start }) => ({ key, type, choices, default: start })),
    [
      { key: 'detail', type: 'string', choices: ['light', 'normal', 'fine', 'max'], default: 'normal' },
      // (0.6.576) The texture, the steps and the guidance: in the panel of the Studio, the user’s to choose.
      { key: 'texture', type: 'integer', choices: [0, 2048, 4096], default: 2048 },
      { key: 'steps', type: 'integer', choices: undefined, default: 25 },
      { key: 'cfg', type: 'number', choices: undefined, default: 5 },
    ],
  );
  // No size, no length: an object has neither.
  for (const key of ['limits', 'size', 'lengths']) assert.equal(tool[key], undefined, key);
  // « En objet 3D », a button of an image.
  assert.deepEqual((await catalog.actions()).create_object, ['image']);
  // Never a tool of the chat model, ready or to download; asked by its hand, refused.
  assert.ok(!(await catalog.definitions()).some(definition => definition.function.name === 'create_object'));
  const absent = new ToolCatalog({ list: async () => [{ ...workflow, ready: false }] });
  assert.ok(!(await absent.definitions()).some(definition => definition.function.name === 'create_object'));
  const media = { mediaOf: async () => 'image', originOf: async () => null },
    args = { source: { output: '11111111-1111-4111-8111-111111111111' } };
  await assert.rejects(catalog.route('create_object', args, media), { status: 400 });
  const routed = await catalog.route('create_object', args, { ...media, byHand: true });
  assert.equal(routed.workflow.id, workflow.id);
  // (The real trial of 01/12: « Générer » answered « Action inconnue. ») A verb the Studio may start itself.
  assert.ok(STUDIO_VERBS.includes('create_object'));
});

test('(0.6.526) a family the engine runs before it is offered is none of the application’s', () => {
  const hidden = manifests().filter(([, manifest]) => manifest.hidden);
  assert.deepEqual(hidden.map(([name]) => name), []);
  for (const [name, manifest] of hidden) {
    assert.ok(typeof manifest.hidden === 'string' && manifest.hidden.trim(), name + ': hidden without its reason');
    // Nothing of the application sees it: the families, the catalog sent to the page, a workflow made of it.
    assert.equal(Object.hasOwn(families(), name), false, name);
    assert.equal(familyCatalog().some(item => item.family === name), false, name);
    assert.throws(() => family(name), error => error.status === 400 && /Unsupported pipeline/.test(error.message));
    assert.throws(() => validateNativeWorkflow({ schemaVersion: 1, id: 'objet', name: 'Objet', enabled: true,
      pipeline: name, mediaType: manifest.mediaType, components: {}, parameters: {}, loras: [], references: [] }));
    // No workflow shipped runs it, so nothing offers its files to download; no verb of the chat makes an object.
    assert.equal(shipped().some(workflow => workflow.pipeline === name), false, name);
    for (const task of manifest.tasks) assert.equal(Object.hasOwn(TASKS, task), false, task);
  }
  // The others are all there, as before.
  assert.deepEqual(Object.keys(families()).sort(), manifests().filter(([, m]) => !m.hidden).map(([n]) => n).sort());
});

test('(0.6.526) the files of TRELLIS are listed at a fixed revision, with their sizes, digests and licences', () => {
  const sources = read('../runner/downloads.json');
  const trellis = sources['TRELLIS-image-large'];
  assert.equal(trellis.repo, 'microsoft/TRELLIS-image-large');
  assert.match(trellis.revision, /^[0-9a-f]{40}$/);
  assert.equal(trellis.license.name, 'MIT');
  const weights = trellis.files.filter(file => file.path.endsWith('.safetensors'));
  assert.equal(weights.length, 4);
  for (const file of weights) assert.match(file.sha256, /^[0-9a-f]{64}$/, file.path);
  assert.equal(trellis.size, trellis.files.reduce((sum, file) => sum + file.size, 0));
  const dinov2 = sources['dinov2_vitl14_reg4_pretrain.pth'];
  assert.match(dinov2.url, /^https:\/\/dl\.fbaipublicfiles\.com\/dinov2\//);
  assert.match(dinov2.sha256, /^[0-9a-f]{64}$/);
  assert.equal(dinov2.license.name, 'Apache-2.0');
  // (0.6.555) Offered by the shipped workflow of TRELLIS, by the names their downloads write.
  const named = JSON.stringify(shipped().filter(workflow => workflow.pipeline === 'trellis'));
  for (const file of ['TRELLIS-image-large', 'dinov2_vitl14_reg4_pretrain.pth'])
    assert.equal(named.includes(`"file":"${file}"`), true, file);
});
