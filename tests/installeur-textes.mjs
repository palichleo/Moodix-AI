import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { nouvelles } from '../rust/crates/axolithe-setup/interface/journal.mjs';
import { T } from '../rust/crates/axolithe-setup/interface/textes.mjs';

test('l’accueil dit que tout se créera en ligne, et sa bulle ce qui manque vraiment, pas toujours une carte NVIDIA', () => {
  const debut = 'Pour les créer sur cet ordinateur, il faut ';
  assert.equal(T.sansCreation, 'Vos images et vos vidéos se créeront en ligne.');
  assert.equal(T.sansCreationBulle('Demande une carte NVIDIA'), debut + 'une carte NVIDIA.');
  assert.equal(T.sansCreationBulle('Demande un pilote NVIDIA plus récent'), debut + 'un pilote NVIDIA plus récent.');
  assert.equal(T.sansCreationBulle('Demande une RTX 20 ou plus récente'), debut + 'une RTX 20 ou plus récente.');
  assert.equal(T.sansCreationBulle('Demande un processeur x64'), debut + 'un processeur x64.');
  assert.equal(T.sansCreationBulle('Pas encore sur Mac'), 'Axolithe ne les crée pas encore sur Mac.');
});

test('le journal n’ajoute que ses lignes neuves, même quand les plus vieilles sont parties', () => {
  assert.deepEqual(nouvelles([], ['a', 'b']), ['a', 'b']);
  assert.deepEqual(nouvelles(['a', 'b'], ['a', 'b']), []);
  assert.deepEqual(nouvelles(['a', 'b', 'c', 'd'], ['c', 'd', 'e', 'e']), ['c', 'd', 'e', 'e'], 'plus assez pour se retrouver : tout');
  assert.deepEqual(nouvelles(['a', 'b', 'c', 'd'], ['b', 'c', 'd', 'e', 'e']), ['e', 'e']);
});

test('une raison longue se dit en peu de mots, les autres telles quelles', () => {
  assert.equal(T.raison('Le disque est plein.'), 'Le disque est plein.');
  // Les phrases du programme elles-mêmes : reformulées là-bas, elles ne se reconnaîtraient plus ici.
  const phrases = readFileSync(new URL('../rust/crates/axolithe-core/textes/fr.toml', import.meta.url), 'utf8');
  for (const [cle, courte] of [
    ['installation-fichier-tenu', 'Un antivirus ou un programme ouvert tient sans doute un de ses fichiers.'],
    ['installation-programme-disparu', 'Un de ses fichiers a disparu, sans doute retiré par un antivirus.\nAutorisez Axolithe dans l’antivirus, puis réparez-le.'],
    ['moteur-pas-llama-server-repond', 'Ce fichier n’est pas un llama-server.'],
    ['moteur-pas-llama-server-muet', 'Ce fichier n’est pas un llama-server.'],
    ['visual-cpp-non-telecharge', 'Visual C++ n’a pas pu être téléchargé. Vérifiez votre connexion.'],
    ['visual-cpp-non-signe', 'Le fichier reçu n’est pas signé par Microsoft.'],
  ])
    assert.equal(T.raison(phrases.match(new RegExp(`^"${cle}" = "(.*)"`, 'm'))[1]), courte);
});
