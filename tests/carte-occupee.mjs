import assert from 'node:assert/strict';
import test from 'node:test';
import { suivreLaCarteOccupee } from '../public/chat/carte-occupee.mjs';

test('la carte occupée par un autre programme se dit une fois le modèle ouvert, et reste à lire', () => {
  let montre = '';
  const dits = [];
  const suivre = suivreLaCarteOccupee({
    dire: texte => {
      montre = texte;
      dits.push(texte);
    },
    montre: () => montre,
  });
  const phrase = 'Un autre programme occupe la RTX 3090 (23 Go sur 24) : ce modèle sera plus lent.';
  suivre({ state: 'loading', cardTaken: phrase });
  assert.deepEqual(dits, [], 'pendant l’ouverture, la ligne du chargement le dit déjà');
  suivre({ state: 'ready', cardTaken: phrase });
  suivre({ state: 'ready', cardTaken: phrase });
  assert.deepEqual(dits, [phrase]);
  // Fermé par l'utilisateur, puis le modèle rendu à une création et revenu : il n'est pas redit.
  montre = '';
  suivre({ state: 'stopped' });
  suivre({ state: 'ready', cardTaken: phrase });
  assert.deepEqual(dits, [phrase]);
  // Rouvert sans ce programme : un autre avis affiché entre-temps reste.
  montre = 'Un autre avis.';
  suivre({ state: 'ready' });
  assert.equal(montre, 'Un autre avis.');
  // Le programme revient, puis repart : l'avis s'efface de lui-même.
  suivre({ state: 'ready', cardTaken: phrase });
  assert.equal(montre, phrase);
  suivre({ state: 'ready' });
  assert.equal(montre, '');
});
