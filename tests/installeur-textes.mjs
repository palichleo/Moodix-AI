import assert from 'node:assert/strict';
import test from 'node:test';
import { T } from '../rust/crates/moodix-setup/interface/textes.mjs';

test('l’accueil dit ce qui manque vraiment pour créer ici, pas toujours une carte NVIDIA', () => {
  const suite = ', vos images et vos vidéos se créeront en ligne.';
  assert.equal(T.sansCreation('Demande une carte NVIDIA'), 'Sans carte NVIDIA' + suite);
  assert.equal(T.sansCreation('Demande un pilote NVIDIA plus récent'), 'Sans pilote NVIDIA plus récent' + suite);
  assert.equal(T.sansCreation('Demande une RTX 20 ou plus récente'), 'Sans RTX 20 ou plus récente' + suite);
  assert.equal(T.sansCreation('Pas encore sur Mac'), 'Vos images et vos vidéos se créeront en ligne.');
});
