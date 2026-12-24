import assert from 'node:assert/strict';
import test from 'node:test';
import { taper, withReference, withoutReference } from '../public/reference-tokens.mjs';

test('a file joined to a message writes « #ref3 » where the cursor is, spaced', () => {
  assert.deepEqual(withReference('', '#ref3'), { text: '#ref3 ', caret: 6 });
  assert.deepEqual(withReference('anime', '#ref3'), { text: 'anime #ref3 ', caret: 12 });
  assert.deepEqual(withReference('anime ', '#ref3'), { text: 'anime #ref3 ', caret: 12 });
  assert.deepEqual(withReference('anime en pluie', '#ref3', 6), { text: 'anime #ref3 en pluie', caret: 12 });
  // A selection is replaced.
  assert.deepEqual(withReference('anime ceci', '#ref3', 6, 10), { text: 'anime #ref3 ', caret: 12 });
});

test('its attachment removed, « #ref3 » leaves the message, never « #ref31 »', () => {
  assert.equal(withoutReference('anime #ref3 en pluie', '#ref3'), 'anime en pluie');
  assert.equal(withoutReference('#ref3 anime', '#ref3'), 'anime');
  assert.equal(withoutReference('#ref31 et #ref3 ensemble', '#ref3'), '#ref31 et ensemble');
  assert.equal(withoutReference('rien ici', '#ref3'), 'rien ici');
});

/** Une saisie et sa page, qui notent ce qui y est tapé. */
function saisie(value, { grisee = false } = {}) {
  const frappes = [],
    page = { activeElement: null },
    box = {
      value,
      selectionStart: value.length,
      selectionEnd: value.length,
      focus: () => grisee || (page.activeElement = box),
      blur: () => (page.activeElement = null),
      setSelectionRange: (a, b) => Object.assign(box, { selectionStart: a, selectionEnd: b }),
    };
  page.execCommand = (commande, _, piece = '') => {
    frappes.push([commande, box.selectionStart, box.selectionEnd, piece]);
    box.value = box.value.slice(0, box.selectionStart) + piece + box.value.slice(box.selectionEnd);
    return true;
  };
  return { box, page, frappes };
}

test('« #ref3 » est tapé comme au clavier, pour que Ctrl+Z l’annule, et le focus reste où il était', () => {
  const { box, page, frappes } = saisie('anime ceci'),
    bouton = { focus: () => (page.activeElement = bouton) };
  page.activeElement = bouton;
  taper(box, 'anime ceci #ref3 ', 17, page);
  assert.deepEqual(frappes, [['insertText', 10, 10, ' #ref3 ']]);
  assert.deepEqual([box.value, box.selectionStart, page.activeElement], ['anime ceci #ref3 ', 17, bouton]);
  // Retiré avec sa pièce : effacé de même, seul.
  taper(box, 'anime ceci ', 11, page);
  assert.deepEqual(frappes.at(-1), ['delete', 11, 17, '']);
  assert.equal(box.value, 'anime ceci ');
});

test('une saisie grisée reçoit son texte quand même', () => {
  const { box, page, frappes } = saisie('anime', { grisee: true });
  taper(box, 'anime #ref3 ', 12, page);
  assert.deepEqual([box.value, frappes], ['anime #ref3 ', []]);
});
