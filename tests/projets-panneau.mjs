import test from 'node:test';
import assert from 'node:assert/strict';
import { montrees, trouver } from '../public/fenetre/projets.mjs';

test('une recherche qui trouve des milliers de conversations n’en dessine que trois par projet', () => {
  const projets = [{ id: 'inbox' }, { id: 'film' }],
    de = id => Array.from({ length: 2500 }, (_, i) => ({ id: id + i, nom: 'Forêt ' + i, quand: String(i).padStart(5, '0') })),
    dessinees = cherche => {
      const { groupes, toutes } = trouver(projets, de, cherche);
      return groupes.reduce((somme, { trouvees }) => somme + montrees(trouvees, { tout: toutes }).liste.length, 0);
    };
  assert.equal(dessinees('foret'), 6);
  // Peu de résultats : tous, sans rien à déplier.
  assert.equal(dessinees('foret 249'), 2 * 11);
  assert.equal(dessinees(''), 6);
  assert.equal(dessinees('phare'), 0);
});
