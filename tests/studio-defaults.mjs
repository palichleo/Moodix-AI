import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ToolCatalog } from '../lib/tool-catalog.mjs';
import { implicitDefault } from '../lib/model-choices.mjs';
import { localEntries } from '../lib/model-table.mjs';

/**
 * (0.6.767) Un dossier de données neuf : le Studio ouvrait la vidéo sur MiniMax H3 Omni (son fichier venait le premier
 * à préférence égale), quand la table des modèles donne LTX 2.5 (décision du 27/11). Tant que rien n'est choisi, le
 * Studio a en main le défaut de la table pour la vidéo ; le défaut choisi (`firsts`, tests/model-table.mjs) et la
 * dernière prise du Studio passent avant.
 */
const shipped = fileURLToPath(new URL('../runner/workflows/', import.meta.url));
async function shippedWorkflows(ready = () => true) {
  const list = [];
  for (const file of (await readdir(shipped)).filter(name => name.endsWith('.json')).sort()) {
    const workflow = JSON.parse(await readFile(join(shipped, file), 'utf8'));
    list.push({ ...workflow, ready: ready(workflow), builtin: true });
  }
  return list;
}

test('un Studio neuf a en main, pour la vidéo, le modèle que la table des modèles donne par défaut', async () => {
  const workflows = await shippedWorkflows(),
    studio = await new ToolCatalog({ list: async () => workflows }).studio(),
    table = implicitDefault('video', localEntries(workflows));
  assert.equal(studio.create_video[0].name, 'LTX 2.5');
  assert.equal(studio.create_video[0].id, table);
  // L'image et l'agrandissement l'avaient déjà : Krea 2 et SeedVR2, comme la table.
  assert.equal(studio.create_image[0].id, implicitDefault('image', localEntries(workflows)));
  assert.equal(studio.upscale[0].id, implicitDefault('upscale', localEntries(workflows)));
  // LTX 2.5 pas sur cet ordinateur : un modèle prêt d'abord, comme avant.
  const without = await shippedWorkflows(workflow => workflow.name !== 'LTX 2.5'),
    other = await new ToolCatalog({ list: async () => without }).studio();
  assert.notEqual(other.create_video[0].name, 'LTX 2.5');
  assert.equal(other.create_video[0].unavailable, undefined);
});
