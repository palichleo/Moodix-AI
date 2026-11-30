import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { families, family, familyCatalog } from '../lib/families.mjs';
import { validateNativeWorkflow } from '../lib/native-workflows.mjs';
import { TASKS } from '../lib/tasks.mjs';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const manifests = () =>
  readdirSync(new URL('../runner/families/', import.meta.url))
    .filter(name => name.endsWith('.json'))
    .map(name => [name.slice(0, -5), read(`../runner/families/${name}`)]);
const shipped = () =>
  readdirSync(new URL('../runner/workflows/', import.meta.url))
    .filter(name => name.endsWith('.json'))
    .map(name => read(`../runner/workflows/${name}`));

// (0.6.526) Objets 3D, lot 1: TRELLIS is a family of the engine (runner/families/trellis.json, runner/pipelines/
// trellis.py), which the application does not offer yet. Its manifest says why in `hidden`.
test('(0.6.526) a family the engine runs before it is offered is none of the application’s', () => {
  const hidden = manifests().filter(([, manifest]) => manifest.hidden);
  assert.deepEqual(hidden.map(([name]) => name), ['trellis']);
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
  // Offered by no workflow shipped (lot 4 will).
  const named = JSON.stringify(shipped());
  for (const file of ['TRELLIS-image-large', 'dinov2_vitl14_reg4_pretrain.pth'])
    assert.equal(named.includes(file), false, file);
});
