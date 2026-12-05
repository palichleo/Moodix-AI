import test from 'node:test';
import assert from 'node:assert/strict';
import { castOf, mentions, named } from '../public/distribution-model.mjs';

/**
 * (0.6.768, relecture de la Bobine, A1) Un texte aux accents décomposés (NFD : collé depuis un Mac ou certains
 * fichiers) nomme le membre comme le même texte composé (NFC), et la mention couvre ses lettres et leurs accents dans
 * le texte tel qu'il est écrit (le soulignement).
 */
const LEON = { id: 'leon', kind: 'character', name: 'Léon', aliases: ['the keeper'] },
  ELOISE = { id: 'eloise', kind: 'character', name: 'Éloïse', aliases: [] },
  PLACE = { id: 'cafe', kind: 'place', name: 'Café de la Gare', aliases: [] };
const MEMBERS = [LEON, ELOISE, PLACE];
const nfd = text => text.normalize('NFD'),
  nfc = text => text.normalize('NFC');

test('un texte en NFD nomme le membre comme le même texte en NFC, et la mention couvre ses accents', () => {
  for (const text of ['Léon waits for Éloïse at the Café de la Gare.', 'Éloïse et Léon.']) {
    const decomposed = nfd(text);
    assert.notEqual(decomposed, text);
    assert.deepEqual(named(decomposed, MEMBERS), named(nfc(text), MEMBERS), text);
    for (const { start, end, id } of mentions(decomposed, MEMBERS)) {
      const member = MEMBERS.find(item => item.id === id);
      // Ce qui est souligné : le nom tel qu'il est écrit, accents compris (rien de coupé avant une marque).
      assert.equal(nfc(decomposed.slice(start, end)), member.name, `${id} in ${text}`);
    }
  }
  assert.deepEqual(named(nfd('Léon waits.'), [LEON]), ['leon']);
  // Un nom gardé en NFD, un texte en NFC : de même.
  const stored = { ...LEON, name: nfd('Léon') };
  assert.deepEqual(named('Léon waits.', [stored]), ['leon']);
  // Ni avant, ni après : « Léonard » n'est pas « Léon », même décomposé.
  assert.deepEqual(named(nfd('Léonard waits.'), [LEON]), []);
  // Les prises suivent : le texte décomposé d'une prise contient les mêmes membres.
  const text = 'Éloïse sits at the Café de la Gare.';
  assert.deepEqual(
    castOf(nfd(text), null, MEMBERS).map(member => member.id),
    castOf(text, null, MEMBERS).map(member => member.id),
  );
});

test('un texte sans accent décomposé : les mêmes mentions qu’avant, aux mêmes places', () => {
  const text = 'Léon  waits — the keeper, then Café de la Gare.';
  assert.deepEqual(
    mentions(text, MEMBERS).map(({ start, end, id }) => [text.slice(start, end), id]),
    [
      ['Léon', 'leon'],
      ['the keeper', 'leon'],
      ['Café de la Gare', 'cafe'],
    ],
  );
});
