import assert from 'node:assert/strict';
import test from 'node:test';
import { dossierIntrouvable, suivreLeDossierDesModeles } from '../public/dossier-modeles.mjs';

test('le dossier des modèles introuvable : un avis par disparition, effacé au retour, jamais un autre', () => {
  let montre = '';
  const dits = [],
    changements = [];
  const suivre = suivreLeDossierDesModeles({
    dire: texte => {
      montre = texte;
      dits.push(texte);
    },
    montre: () => montre,
    changer: chemin => changements.push(chemin),
  });
  const chemin = 'E:\\Modèles',
    phrase = 'Dossier des modèles introuvable : E:\\Modèles. Son disque est-il branché ?';
  assert.equal(dossierIntrouvable(chemin), phrase);
  suivre({ modelsFolderMissing: '' });
  assert.deepEqual([dits, changements], [[], []]);
  suivre({ modelsFolderMissing: chemin });
  suivre({ modelsFolderMissing: chemin });
  assert.deepEqual([dits, changements], [[phrase], [chemin]]);
  // Fermé par l'utilisateur : il n'est pas redit tant que le dossier manque.
  montre = '';
  suivre({ modelsFolderMissing: chemin });
  assert.deepEqual(dits, [phrase]);
  // Au retour, rien à effacer : le reste de la page se redit.
  suivre({ modelsFolderMissing: '' });
  assert.deepEqual([dits, changements], [[phrase], [chemin, '']]);
  // Il disparaît de nouveau : redit ; au retour, effacé.
  suivre({ modelsFolderMissing: chemin });
  suivre({ modelsFolderMissing: '' });
  assert.deepEqual([dits, montre], [[phrase, phrase, ''], '']);
  // Un autre avis affiché entre-temps reste.
  suivre({ modelsFolderMissing: chemin });
  montre = 'Un autre avis.';
  suivre({ modelsFolderMissing: '' });
  assert.equal(montre, 'Un autre avis.');
  // Un autre dossier choisi, absent lui aussi : le sien est dit.
  suivre({ modelsFolderMissing: chemin });
  suivre({ modelsFolderMissing: 'F:\\IA' });
  assert.equal(montre, dossierIntrouvable('F:\\IA'));
});
