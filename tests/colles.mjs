/** Ce qui est collé et encore dans le message part en `message.colle` ; un collage retouché n'en est plus un. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { suiviDesColles, textesColles } from '../public/chat/saisie/colles.mjs';

/** Une saisie imitée : ce qu'on y tape, colle ou efface, avec les événements de la page. */
function saisie() {
  const gestes = {},
    element = { value: '', selectionStart: 0, selectionEnd: 0, addEventListener: (nom, geste) => (gestes[nom] = geste) },
    colles = suiviDesColles();
  colles.ecouter(element);
  /** La sélection `[de, a]` remplacée par `texte`. */
  const ecrire = (texte, { de = element.value.length, a = de, type = 'insertText' } = {}) => {
    Object.assign(element, { selectionStart: de, selectionEnd: a });
    gestes.beforeinput();
    element.value = element.value.slice(0, de) + texte + element.value.slice(a);
    element.selectionStart = element.selectionEnd = de + texte.length;
    gestes.input({ inputType: type });
  };
  return {
    colles,
    element,
    lacher: (texte, ou) => ecrire(texte, { ...ou, type: 'insertFromDrop' }),
    geste: nom => gestes[nom]?.(),
    /** « Annuler » ou « Rétablir » : la saisie redevient `valeur`. */
    annuler: (valeur, type = 'historyUndo') => ecrire(valeur, { de: 0, a: element.value.length, type }),
    taper: (texte, ou) => ecrire(texte, ou),
    coller: (texte, ou) => ecrire(texte, { ...ou, type: 'insertFromPaste' }),
    /** « Envoyer » : les places prises, avec le texte qu'elles désignent. */
    envoyer() {
      const envoye = element.value.trim(),
        places = colles.prendre(element.value, envoye);
      element.value = '';
      return { places, textes: textesColles(envoye, places) };
    },
  };
}

test('un collage encore là part avec sa place, ce qui est tapé autour le décale', () => {
  const s = saisie();
  s.taper('Regarde : ');
  s.coller('je préfère le bleu 🎨');
  s.taper(' merci');
  s.taper('Dis, ', { de: 0 });
  assert.deepEqual(s.envoyer(), { places: [[15, 36]], textes: ['je préfère le bleu 🎨'] });
  // Parti, il ne part pas une deuxième fois.
  s.taper('je préfère le bleu 🎨');
  assert.deepEqual(s.envoyer().places, []);
});

test('les blancs d’un bout à l’autre ne comptent pas, et un message rogné garde les bonnes places', () => {
  const s = saisie();
  s.taper('  ');
  s.coller('\n  une ligne collée  \n');
  assert.deepEqual(s.envoyer(), { places: [[0, 16]], textes: ['une ligne collée'] });
});

test('un collage retouché ou effacé n’en est plus un ; deux collages côte à côte restent deux', () => {
  const s = saisie();
  s.coller('premier texte');
  s.taper(' X ', {});
  s.coller('second texte');
  // Une lettre au milieu du premier.
  s.taper('z', { de: 3 });
  assert.deepEqual(s.envoyer().textes, ['second texte']);
  s.coller('tout');
  s.taper('', { de: 0, a: 4, type: 'deleteContentBackward' });
  s.taper('tout');
  assert.deepEqual(s.envoyer().places, [], 'retapé, ce n’est plus un collage');
  s.coller('abc');
  s.coller('def');
  assert.deepEqual(s.envoyer(), { places: [[0, 6]], textes: ['abcdef'] });
});

test('un message remis dans la saisie garde ce qui y était collé', () => {
  const s = saisie();
  s.element.value = 'Voici : un article';
  s.colles.reprendre(['un article']);
  s.taper(' à résumer');
  assert.deepEqual(s.envoyer(), { places: [[8, 18]], textes: ['un article'] });
  assert.deepEqual(textesColles('abc', undefined), []);
});

test('un texte lâché à la souris est collé ; vos mots déplacés dans la saisie restent les vôtres', () => {
  const s = saisie();
  s.taper('Regarde : ');
  s.lacher('un mail reçu');
  assert.deepEqual(s.envoyer().textes, ['un mail reçu']);
  s.taper('un deux');
  s.geste('dragstart');
  s.taper('', { de: 3, a: 7, type: 'deleteByDrag' });
  s.lacher('deux', { de: 0 });
  s.geste('dragend');
  assert.deepEqual(s.envoyer().places, []);
});

test('un collage effacé puis rendu par « Annuler » ou « Rétablir » reste un collage', () => {
  const s = saisie();
  s.coller('le mot de passe du mail');
  s.taper('', { de: 0, a: s.element.value.length, type: 'deleteContentBackward' });
  s.annuler('le mot de passe du mail');
  assert.deepEqual(s.envoyer().textes, ['le mot de passe du mail']);
  s.coller('un article');
  s.annuler('');
  s.annuler('un article', 'historyRedo');
  assert.deepEqual(s.envoyer().textes, ['un article']);
});
