import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

// (0.6.134) Wan 2.2, image to video, as Axolithe ships it: the user's request of 19/11 (« intègre wan2.2 »).
const folder = new URL('../runner/workflows/', import.meta.url);
const shipped = readdirSync(folder)
  .filter(name => name.endsWith('.json'))
  .sort()
  .map(name => ({ ...JSON.parse(readFileSync(new URL(name, folder), 'utf8')), ready: true, builtin: true }));
const wan = shipped.find(workflow => workflow.pipeline === 'wan22');

test('a file of a shipped model has an identifier of its own family: none is shared between two (0.6.134)', () => {
  // (The registry of the files keeps one family an identifier: Wan 2.2 written with the identifiers
  // of the encoder and the VAE of SCAIL-2, the same files, was « Fichier incompatible » on the
  // first real try.)
  const owners = new Map();
  for (const workflow of shipped)
    for (const entry of [...Object.values(workflow.components ?? {}), ...(workflow.loras ?? [])])
      if (entry.asset) owners.set(entry.asset, (owners.get(entry.asset) ?? new Set()).add(workflow.pipeline));
  const sharedIds = [...owners].filter(([, families]) => families.size > 1).map(([id, families]) => [id, [...families]]);
  assert.deepEqual(sharedIds, []);
  assert.equal(new Set(Object.values(wan.components).map(component => component.asset)).size, 6);
});
