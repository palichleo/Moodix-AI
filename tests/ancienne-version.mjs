import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// L'ancienne version (avant Rust) lit `package.json` de `main` : sous ce nom, avec une version, il s'y mettrait à jour et ne
// s'ouvrirait plus. Le jeu entier : rust/outils/essai-ancienne-version.mjs.
test('l’ancienne version ne voit jamais ces sources comme sa mise à jour', async () => {
  const info = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.notEqual(info.name, 'atelier-local');
  assert.equal(info.version, undefined);
});

test('ses lanceurs, après un git pull, disent où aller et comment garder l’ancien', async () => {
  const lire = nom => readFile(new URL(`../${nom}`, import.meta.url), 'utf8');
  const windows = await lire('Lancer-Windows.cmd');
  assert.match(windows, /https:\/\/github\.com\/palichleo\/Moodix-AI\/releases\/latest/);
  assert.match(await lire('Mettre-a-jour-Windows.cmd'), /call "%~dp0Lancer-Windows\.cmd"/);
  assert.match(await lire('mettre-a-jour-linux.sh'), /lancer-linux\.sh/);
  for (const texte of [windows, await lire('lancer-linux.sh')]) assert.match(texte, /git checkout v0\.6\.947/);
});
