/** Les intertitres du panneau des projets (public/intertitres.mjs ; les onglets en haut, 21/12, étape 3). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { intertitre, parIntertitres } from '../public/intertitres.mjs';

// Le jeudi 24 décembre 2026, 15 h (heure de la machine) : lundi était le 21.
const maintenant = new Date(2026, 11, 24, 15, 0);
const le = (annee, mois, jour, heure = 12) => new Date(annee, mois - 1, jour, heure).toISOString();

test('aujourd’hui, cette semaine (depuis lundi), plus tôt dans le mois, puis un intertitre par mois', () => {
  assert.equal(intertitre(le(2026, 12, 24, 1), maintenant), 'AUJOURD’HUI');
  assert.equal(intertitre(le(2026, 12, 21, 0), maintenant), 'CETTE SEMAINE');
  assert.equal(intertitre(le(2026, 12, 20, 23), maintenant), 'PLUS TÔT EN DÉCEMBRE');
  assert.equal(intertitre(le(2026, 12, 1), maintenant), 'PLUS TÔT EN DÉCEMBRE');
  assert.equal(intertitre(le(2026, 11, 30), maintenant), 'NOVEMBRE');
  assert.equal(intertitre(le(2026, 2, 3), maintenant), 'FÉVRIER');
  assert.equal(intertitre(le(2025, 12, 31), maintenant), 'DÉCEMBRE 2025');
  assert.equal(intertitre('', maintenant), 'PLUS ANCIENNES');
});

test('à cheval sur un mois et sur une année : la semaine commencée le mois d’avant reste « cette semaine »', () => {
  // Le vendredi 2 janvier 2026 : lundi était le 29 décembre 2025.
  const nouvelAn = new Date(2026, 0, 2, 10);
  assert.equal(intertitre(le(2025, 12, 30), nouvelAn), 'CETTE SEMAINE');
  assert.equal(intertitre(le(2025, 12, 28), nouvelAn), 'DÉCEMBRE 2025');
  assert.equal(intertitre(le(2026, 1, 2, 8), nouvelAn), 'AUJOURD’HUI');
  // Le jeudi 3 décembre 2026 : lundi était le 30 novembre, de cette semaine aussi.
  const debutDeMois = new Date(2026, 11, 3, 10);
  assert.equal(intertitre(le(2026, 12, 1), debutDeMois), 'CETTE SEMAINE');
  assert.equal(intertitre(le(2026, 11, 30), debutDeMois), 'CETTE SEMAINE');
  assert.equal(intertitre(le(2026, 11, 29), debutDeMois), 'NOVEMBRE');
});

test('les conversations rangées sous leurs intertitres, les plus récentes d’abord, seuls ceux qui en ont', () => {
  const groupes = parIntertitres(
    [
      { id: 'a', when: le(2026, 11, 2) },
      { id: 'b', when: le(2026, 12, 24, 9) },
      { id: 'c', when: le(2026, 12, 24, 11) },
      { id: 'd', when: le(2026, 10, 5) },
    ],
    c => c.when,
    maintenant,
  );
  assert.deepEqual(
    groupes.map(g => [g.titre, g.conversations.map(c => c.id)]),
    [
      ['AUJOURD’HUI', ['c', 'b']],
      ['NOVEMBRE', ['a']],
      ['OCTOBRE', ['d']],
    ],
  );
});
