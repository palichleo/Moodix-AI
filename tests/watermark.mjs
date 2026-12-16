import test from 'node:test';
import assert from 'node:assert/strict';
import { setupInterfaceSettings } from '../public/interface-settings.mjs';
import { WATERMARKS, WATERMARK_DEFAULT, watermarkSetting } from '../public/watermark.mjs';

// (0.6.187) The watermark of the videos that go out of Moodix (claude_design/maquettes/watermark-maquette.md),
// set in Paramètres › Interface only, L'Éclipse by default (decision of 21/11).

test('the watermark: three choices, L’Éclipse when none is kept or what is kept cannot be read', () => {
  assert.deepEqual(WATERMARKS, ['aucun', 'eclipse', 'eclipse-nom']);
  assert.equal(WATERMARK_DEFAULT, 'eclipse');
  assert.deepEqual([undefined, null, '', 'logo', 'aucun', 'eclipse-nom'].map(watermarkSetting), ['eclipse', 'eclipse', 'eclipse', 'eclipse', 'aucun', 'eclipse-nom']);
});

class Element {
  constructor(tag = 'div', className = '', text = '') {
    Object.assign(this, { tag, className, textContent: text, children: [], attributes: {}, dataset: {}, style: {}, value: '' });
    const marks = new Set();
    this.classList = { toggle: (name, on) => (on ? marks.add(name) : marks.delete(name)) };
  }
  append(...items) {
    this.children.push(...items);
  }
  replaceChildren(...items) {
    this.children = items;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  focus() {
    globalThis.document.activeElement = this;
  }
}

function settings(t) {
  const previous = globalThis.document,
    nodes = new Map(),
    $ = id => {
      if (!nodes.has(id)) nodes.set(id, new Element('div', id));
      return nodes.get(id);
    };
  globalThis.document = { activeElement: null };
  t.after(() => {
    globalThis.document = previous;
  });
  const sent = [],
    // (0.6.800) Each choice made is told at once: the settings keep it then (app.js, the part « room »).
    told = [],
    ui = setupInterfaceSettings({
      onChange: () => told.push(mark()),
      $,
      node: (...args) => new Element(...args),
      api: async (route, body) => (sent.push([route, body]), Response.json({ preferences: body ?? {} })),
      root: { dataset: {}, style: { setProperty() {} } },
    });
  const choices = () => $('watermark-choices').children,
    chosen = () => choices().filter(item => item.attributes['aria-checked'] === 'true').map(item => item.dataset.watermark);
  const mark = () => chosen()[0];
  return { ui, $, sent, told, choices, chosen };
}

test('Paramètres › Génération, « Ce qui sort de Moodix » (0.6.653): the three watermarks in a row of choices; L’Éclipse when none is kept', t => {
  const { ui, $, choices, chosen } = settings(t);
  ui.load({});
  assert.deepEqual(chosen(), ['eclipse']);
  assert.deepEqual(
    choices().map(item => [item.dataset.watermark, item.attributes.role, item.className, item.textContent]),
    [
      ['aucun', 'radio', 'settings-segment', 'Aucun'],
      ['eclipse', 'radio', 'settings-segment', 'L’Éclipse'],
      ['eclipse-nom', 'radio', 'settings-segment', 'L’Éclipse et le nom'],
    ],
  );
  assert.equal($('watermark-choices').attributes['aria-disabled'], 'false');
  assert.equal(ui.dirty(), false);
});

test('(0.6.801) under the line of the Watermark, its three examples: each shows its watermark, the one chosen marked, a click chooses it', t => {
  // (Léo, 05/12, on 0.6.780: the three examples had left with the pictures of Interface; back under the line.)
  const { ui, $, told, choices, chosen } = settings(t);
  ui.load({});
  const examples = () => $('watermark-examples').children,
    marked = () => examples().map(item => item.attributes['aria-pressed']);
  assert.deepEqual(
    examples().map(item => [item.tag, item.type, item.dataset.watermark, item.attributes['aria-label']]),
    [
      ['button', 'button', 'aucun', 'Exemple : Aucun'],
      ['button', 'button', 'eclipse', 'Exemple : L’Éclipse'],
      ['button', 'button', 'eclipse-nom', 'Exemple : L’Éclipse et le nom'],
    ],
  );
  // The picture of each, with its watermark laid on it (none on « Aucun »), and no word under it: the choice says them.
  assert.deepEqual(
    examples().map(item => [item.children.length, item.children[0].className, item.children[0].children.map(laid => laid.src)]),
    [
      [1, 'watermark-frame', []],
      [1, 'watermark-frame', ['/assets/watermark-eclipse.svg']],
      [1, 'watermark-frame', ['/assets/watermark-eclipse-nom.svg']],
    ],
  );
  assert.deepEqual(marked(), ['false', 'true', 'false']);
  // The choice stays, in its three words; the examples are not a second group of choices for a screen reader.
  assert.deepEqual(choices().map(item => item.attributes.role), ['radio', 'radio', 'radio']);
  assert.equal(examples().some(item => item.attributes.role === 'radio'), false);
  // A click on an example chooses it, as its word does: told at once (the settings keep it then).
  examples()[2].onclick();
  assert.deepEqual([chosen(), marked(), told], [['eclipse-nom'], ['false', 'false', 'true'], ['eclipse-nom']]);
  choices()[0].onclick();
  assert.deepEqual([chosen(), marked()], [['aucun'], ['true', 'false', 'false']]);
  // Made on the keyboard, the choice keeps the focus on the example drawn in its place.
  const last = examples()[1];
  last.focus();
  last.onclick();
  assert.notEqual(examples()[1], last, 'drawn again');
  assert.equal(globalThis.document.activeElement, examples()[1]);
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
