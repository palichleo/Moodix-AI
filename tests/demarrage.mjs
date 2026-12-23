/** Le démarrage de la page (public/app.js) : il dessine le fil, qui ne peut se servir que de ce qui existe déjà. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('(23/12) rien ne se déclare après le démarrage : le fil relu au rechargement trouve tout ce qu’il appelle', async () => {
  const page = (await readFile(new URL('../public/app.js', import.meta.url), 'utf8')).split(/\r?\n/);
  const demarrage = page.indexOf('try {');
  assert.ok(demarrage > 0 && page.lastIndexOf('try {') === demarrage, 'un seul démarrage, au premier niveau');
  // Une fonction existe avant d'être lue ; un « const », un « let » ou une classe, seulement après sa ligne.
  assert.deepEqual(page.slice(demarrage).filter(line => /^(const|let|var|class)\b/.test(line)), []);
});
