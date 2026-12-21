import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

test('(0.6.800) the settings save themselves: every field of Génération the server keeps is kept as it changes', () => {
  // (0.6.94) Six were not watched by the question of the settings: « Demander avant de remplacer un personnage » and
  // five folders. (0.6.800) No question any more: each is kept at its change (a switch) or once left (a folder).
  // What is sent of Génération (native-workflow-ui.mjs, values() and folderControls).
  // (0.6.664) « Activer la génération locale » and « Demander avant de remplacer un personnage » left the settings.
  // (21/12) Ce que Moodix AI lance seul a quitté Génération (les Autorisations de Moodix AI, POST /api/auto-launch).
  const saved = [
    'generation-review-images',
    'generation-smart-enrich',
    'generation-review',
    'generation-warm',
    'generation-models-dir',
    'native-convert-root',
    'generation-vae-root',
    'generation-lora-root',
    'generation-text-encoder-root',
    'generation-tokenizer-root',
    'generation-upscale-root',
    'generation-latent-upscale-root',
  ];
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8'),
    ui = readFileSync(new URL('../public/native-workflow-ui.mjs', import.meta.url), 'utf8');
  for (const id of saved) {
    assert.match(html, new RegExp(`id="${id}"`), id);
    assert.match(ui, new RegExp(`'${id}'`), `${id} is read by values()`);
  }
  // What the page keeps as it changes (app.js: the switches at their change, the folders once their field is left).
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8'),
    listed = name =>
      [...app.match(new RegExp('const ' + name + ' = \\[([\\s\\S]*?)\\];'))[1].matchAll(/'([a-z-]+)'/g)].map(
        match => match[1],
      );
  assert.deepEqual([...listed('GENERATION_SWITCHES'), ...listed('GENERATION_FOLDERS')], saved);
  assert.ok(
    app.includes(
      'for (const id of GENERATION_SWITCHES) ' +
        "$(id)?.addEventListener?.('change', () => void keepSetting('generation'));",
    ),
  );
  assert.ok(app.includes("...GENERATION_FOLDERS.map(id => [$(id), 'generation']),"));
  // The folders of values() are all there, and nothing else is saved of Génération.
  const folders = [...ui.match(/const folderControls = \{([\s\S]*?)\};/)[1].matchAll(/\['([a-z-]+)'/g)].map(match => match[1]);
  assert.equal(folders.length, 8);
  for (const id of folders) assert.ok(saved.includes(id), id);
});
