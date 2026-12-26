import test from 'node:test';
import assert from 'node:assert/strict';
import { aJour, lignesDe, numeroDe, sorteDe } from '../public/parametres/llama.mjs';

/** Les versions de llama.cpp que l'on peut prendre (public/parametres/llama.mjs), d'après GET /api/llama/news. */
const stable = { tag: 'b13368', label: 'CUDA 13.5', size: 600, here: true },
  experimental = { tag: 'b13689', label: 'CUDA 13.5', size: 626, here: false },
  nouvelles = plus => ({ engine: true, ours: true, installed: 'b13368', missing: false, stable, experimental, error: '', ...plus });

test('le numéro d’une version, ou 0', () => {
  assert.deepEqual(['b13689', 'b1', '', undefined, 'v1.2.0', 'b12-cpu'].map(numeroDe), [13689, 1, 0, 0, 0, 0]);
});

test('celle qui sert : la stable, l’expérimentale, ou celle de l’utilisateur', () => {
  assert.equal(sorteDe(nouvelles()), 'stable');
  // Une stable d'avant reste une stable : « Mettre à jour » est sur sa ligne.
  assert.equal(sorteDe(nouvelles({ installed: 'b12977' })), 'stable');
  assert.equal(sorteDe(nouvelles({ installed: 'b13465' })), 'experimental');
  assert.equal(sorteDe(nouvelles({ ours: false, installed: 'b13500' })), 'mien');
  // Aucun llama.cpp : ce que « Installer » prendra.
  assert.equal(sorteDe(nouvelles({ engine: false, ours: false, installed: '', missing: true })), 'stable');
  // GitHub ne répond pas : rien ne dit laquelle c'est.
  assert.equal(sorteDe(nouvelles({ stable: null, experimental: null, error: 'x' })), '');
  assert.equal(sorteDe(null), '');
});

test('la coche ne ment pas : rien de plus récent dans la sorte de celle qui sert', () => {
  assert.equal(aJour(nouvelles()), true);
  assert.equal(aJour(nouvelles({ installed: 'b12977' })), false);
  // (Léo, 24/12 : « c'est marqué que c'est à jour, alors qu'il y en a un autre ».)
  assert.equal(aJour(nouvelles({ installed: 'b13465' })), false);
  assert.equal(aJour(nouvelles({ installed: 'b13689' })), true);
  assert.equal(aJour(nouvelles({ installed: 'b13689', experimental: null })), true);
  assert.equal(aJour(nouvelles({ installed: '', missing: true })), false);
  assert.equal(aJour(nouvelles({ stable: null, experimental: null, error: 'x' })), false);
  assert.equal(aJour(null), false);
});

/** Les lignes du menu, et ce que leur clic demande. */
function menu(dites, tenu = '') {
  const prises = [],
    lignes = lignesDe(dites, { prendre: tag => void prises.push(tag), place: octets => octets + ' Mo', mien: { choisir: () => void prises.push('fichier'), tenu } });
  assert.equal(lignes[2], null);
  return { prises, lignes: [lignes[0], lignes[1], lignes[3]] };
}

test('le menu : trois lignes, ce que chacune télécharge, et la version choisie qui s’installe', () => {
  const { lignes, prises } = menu(nouvelles());
  assert.deepEqual(lignes.map(une => [une.mot, une.note, une.choisi, une.eteint]), [
    ['Stable', 'b13368', true, ''],
    ['Expérimentale', 'b13689 · 626 Mo', false, ''],
    ['Choisir le mien…', undefined, false, ''],
  ]);
  // Celle qui sert déjà : rien n'est demandé.
  for (const une of lignes) une.action();
  assert.deepEqual(prises, ['b13689', 'fichier']);
});

test('sur l’expérimentale, une plus récente se prend, et l’on revient à la stable', () => {
  const { lignes, prises } = menu(nouvelles({ installed: 'b13465' }));
  assert.deepEqual(lignes.map(une => une.choisi), [false, true, false]);
  lignes[0].action();
  lignes[1].action();
  assert.deepEqual(prises, ['', 'b13689']);
});

test('avec son propre llama.cpp, du même numéro : celui d’Axolithe se prend quand même', () => {
  const { lignes, prises } = menu(nouvelles({ ours: false }));
  assert.deepEqual(lignes.map(une => une.choisi), [false, false, true]);
  lignes[0].action();
  assert.deepEqual(prises, ['']);
  const autre = menu(nouvelles({ ours: false, installed: 'b13689' }));
  autre.lignes[1].action();
  assert.deepEqual(autre.prises, ['b13689']);
});

test('indisponible, une version est grisée avec sa raison', () => {
  assert.deepEqual(menu(nouvelles({ experimental: null })).lignes.map(une => une.eteint), ['', 'Aucune version plus récente que la stable.', '']);
  const muet = 'Versions officielles indisponibles pour l’instant.';
  for (const dites of [null, nouvelles({ stable: null, experimental: null, error: 'x' })])
    assert.deepEqual(menu(dites, 'Arrêtez d’abord le LLM.').lignes.map(une => une.eteint), [muet, muet, 'Arrêtez d’abord le LLM.']);
  // La stable est connue, pas les autres : elle se prend quand même.
  assert.deepEqual(menu(nouvelles({ experimental: null, error: 'x' })).lignes.map(une => une.eteint), ['', muet, '']);
});
