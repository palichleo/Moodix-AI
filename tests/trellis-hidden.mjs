import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const shipped = () =>
  readdirSync(new URL('../runner/workflows/', import.meta.url))
    .filter(name => name.endsWith('.json'))
    .map(name => read(`../runner/workflows/${name}`));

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
