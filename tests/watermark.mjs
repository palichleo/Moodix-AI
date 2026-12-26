import test from 'node:test';
import assert from 'node:assert/strict';
import { setupInterfaceSettings } from '../public/parametres/interface.mjs';
import { fausseLaPage } from './faux/page.mjs';
import { WATERMARKS, WATERMARK_DEFAULT, watermarkSetting } from '../public/watermark.mjs';

// (0.6.187) The watermark of the videos that go out of Axolithe (claude_design/maquettes/watermark-maquette.md),
// set in Paramètres › Création only, L'Éclipse by default (decision of 21/11).

test('the watermark: three choices, L’Éclipse when none is kept or what is kept cannot be read', () => {
  assert.deepEqual(WATERMARKS, ['aucun', 'eclipse', 'eclipse-nom']);
  assert.equal(WATERMARK_DEFAULT, 'eclipse');
  assert.deepEqual([undefined, null, '', 'logo', 'aucun', 'eclipse-nom'].map(watermarkSetting), ['eclipse', 'eclipse', 'eclipse', 'eclipse', 'aucun', 'eclipse-nom']);
});

function settings(t) {
  const { $, node } = fausseLaPage(t);
  const sent = [],
    // (0.6.800) Each choice made is told at once: the settings keep it then (app.js, the part « room »).
    told = [],
    ui = setupInterfaceSettings({
      onChange: () => told.push(mark()),
      $,
      node,
      api: async (route, body) => (sent.push([route, body]), Response.json({ preferences: body ?? {} })),
      root: { dataset: {}, style: { setProperty() {} } },
    });
  const choices = () => $('watermark-choices').children,
    chosen = () => choices().filter(item => item.attributes['aria-checked'] === 'true').map(item => item.dataset.watermark);
  const mark = () => chosen()[0];
  return { ui, $, sent, told, choices, chosen };
}

test('Paramètres › Création, « Watermark des films exportés »: three pictures, their names under them; L’Éclipse when none is kept', t => {
  const { ui, $, choices, chosen } = settings(t);
  ui.load({});
  assert.deepEqual(chosen(), ['eclipse']);
  assert.deepEqual(
    choices().map(item => [item.dataset.watermark, item.attributes.role, item.className, item.children[1].textContent]),
    [
      ['aucun', 'radio', 'watermark-choice', 'Aucun'],
      ['eclipse', 'radio', 'watermark-choice', 'L’Éclipse'],
      ['eclipse-nom', 'radio', 'watermark-choice', 'L’Éclipse et le nom'],
    ],
  );
  assert.equal($('watermark-choices').attributes['aria-disabled'], 'false');
  assert.equal(ui.dirty(), false);
});

test('(22/12) the picture of each choice shows its watermark, the one chosen is marked, a click chooses it', t => {
  const { ui, told, choices, chosen } = settings(t);
  ui.load({});
  const marked = () => choices().map(item => item.attributes['aria-checked']);
  // The picture of each, with its watermark laid on it (none on « Aucun »).
  assert.deepEqual(
    choices().map(item => [item.tag, item.type, item.children[0].className, item.children[0].children.map(laid => laid.src)]),
    [
      ['button', 'button', 'watermark-frame', []],
      ['button', 'button', 'watermark-frame', ['/assets/watermark-eclipse.svg']],
      ['button', 'button', 'watermark-frame', ['/assets/watermark-eclipse-nom.svg']],
    ],
  );
  assert.deepEqual(marked(), ['false', 'true', 'false']);
  choices()[2].onclick();
  assert.deepEqual([chosen(), marked(), told], [['eclipse-nom'], ['false', 'false', 'true'], ['eclipse-nom']]);
  choices()[0].onclick();
  assert.deepEqual([chosen(), marked()], [['aucun'], ['true', 'false', 'false']]);
  // Made on the keyboard, the choice keeps the focus on the picture drawn in its place.
  const last = choices()[1];
  last.focus();
  last.onclick();
  assert.notEqual(choices()[1], last, 'drawn again');
  assert.equal(globalThis.document.activeElement, choices()[1]);
});

test('(0.6.800) the watermark chosen is told at once and kept alone if the room is as it was; refused, the one kept comes back', async t => {
  const { ui, sent, told, choices, chosen } = settings(t);
  ui.load({ room: 'velours' }, 'eclipse-nom');
  assert.deepEqual(chosen(), ['eclipse-nom']);
  choices()[0].onclick();
  assert.deepEqual(chosen(), ['aucun']);
  assert.equal(ui.dirty(), true);
  assert.deepEqual(told, ['aucun']);
  await ui.save();
  assert.deepEqual(sent, [['preferences', { watermark: 'aucun' }]]);
  assert.equal(ui.dirty(), false);
  // Changed, and its save refused: what was kept (the settings take it back, settings-autosave.mjs).
  choices()[1].onclick();
  ui.revert();
  assert.deepEqual(chosen(), ['aucun']);
  assert.equal(ui.dirty(), false);
});

test('« Rétablir les réglages par défaut » of Interface puts the room back, not the watermark of Génération (0.6.653)', t => {
  const { ui, $, chosen } = settings(t);
  ui.load({ room: 'nuit' }, 'aucun');
  $('room-reset').onclick();
  assert.deepEqual(chosen(), ['aucun']);
  assert.equal(ui.dirty(), true, 'the room changed');
});
