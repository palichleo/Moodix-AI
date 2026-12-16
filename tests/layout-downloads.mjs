import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';

// (0.6.535) Maquette 3D, lot 2: the files of the grey mock-up a take is filmed from. The IC-LoRA « Layout to
// Render » of Lightricks, behind a licence gate (the Hugging Face account of Paramètres › Modèles), and the depth of
// Depth Anything V2 Small (Apache-2.0), which the engine reads to make the mock-up of a first image (lot 3).
const LORA = 'ltx-2.5-22b-ic-lora-layout-to-render-1.0.safetensors',
  DEPTH = 'depth-anything-v2-small';
const catalogUrl = new URL('../runner/downloads.json', import.meta.url);
const read = async url => JSON.parse(await readFile(url, 'utf8'));

test('(0.6.535) the files of the mock-up are listed at a fixed revision, with their sizes and licences', async () => {
  const sources = await read(catalogUrl);
  const lora = sources[LORA];
  assert.equal(lora.repo, 'Lightricks/LTX-2.5-22b-IC-LoRA-Layout-To-Render');
  assert.match(lora.revision, /^[0-9a-f]{40}$/);
  assert.equal(lora.path, LORA);
  // The size is what the engine knows it by (runner/families/ltx25.json, icLoras): the two say the same.
  const ltx = await read(new URL('../runner/families/ltx25.json', import.meta.url));
  assert.equal(lora.size, ltx.icLoras.find(sheet => sheet.file === LORA).size);
  // Behind a gate, as the files of LTX 2.5: Hugging Face gives its digest to the account that accepted the licence.
  assert.equal(lora.gated, true);
  assert.equal(lora.page, 'https://huggingface.co/Lightricks/LTX-2.5-22b-IC-LoRA-Layout-To-Render');
  assert.equal(lora.sha256, undefined);
  const model = sources['ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors'];
  assert.deepEqual(lora.license, model.license);
  assert.equal(lora.license.restricted, true);

  const depth = sources[DEPTH];
  assert.equal(depth.repo, 'depth-anything/Depth-Anything-V2-Small-hf');
  assert.match(depth.revision, /^[0-9a-f]{40}$/);
  assert.equal(depth.folder, true);
  assert.equal(depth.license.name, 'Apache-2.0');
  assert.equal(depth.gated, undefined);
  assert.deepEqual(depth.files.map(file => file.path).sort(), [
    'config.json',
    'model.safetensors',
    'preprocessor_config.json',
  ]);
  for (const file of depth.files) assert.match(file.sha256, /^[0-9a-f]{64}$/, file.path);
  assert.equal(depth.size, depth.files.reduce((sum, file) => sum + file.size, 0));
});

test('(0.6.535) no shipped workflow offers them yet: the page of the cube will (lots 4 and 5)', async () => {
  const folder = new URL('../runner/workflows/', import.meta.url);
  const named = [];
  for (const name of (await readdir(folder)).filter(file => file.endsWith('.json')))
    named.push(await readFile(new URL(name, folder), 'utf8'));
  for (const file of [LORA, DEPTH]) assert.equal(named.join('\n').includes(file), false, file);
});
