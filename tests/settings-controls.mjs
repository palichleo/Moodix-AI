import test from 'node:test';
import * as settingsControls from '../public/settings-controls.mjs';
import assert from 'node:assert/strict';
import {
  CONTEXT_SIZES,
  OUTPUT_LIMITS,
  contextsUpTo,
  setupTokenControls,
  dismissSettingsOnOutsideClick,
} from '../public/settings-controls.mjs';

function controls() {
  const nodes = new Map(
    [
      'context-size',
      'output-tokens',
      'context-value',
      'output-value',
    ].map(id => [
      id,
      {
        value: '0',
        attributes: {},
        style: { setProperty() {} },
        setAttribute(name, value) {
          this.attributes[name] = value;
        },
      },
    ]),
  );
  const $ = id => nodes.get(id);
  return { $, ui: setupTokenControls($) };
}
test('range steps preserve every previous context and output choice', () => {
  const { $, ui } = controls();
  assert.deepEqual(ui.values(), { contextSize: 32768, maxOutputTokens: null });
  for (const [index, tokens] of CONTEXT_SIZES.entries()) {
    $('context-size').value = String(index);
    $('context-size').oninput();
    assert.equal(ui.values().contextSize, tokens);
    assert.equal(ui.values().maxOutputTokens, null);
  }
  for (const [index, tokens] of OUTPUT_LIMITS.entries()) {
    $('output-tokens').value = String(index);
    $('output-tokens').oninput();
    assert.equal(ui.values().maxOutputTokens, tokens);
    assert.equal($('output-tokens').attributes['aria-valuetext'].replace(/\s/g, ''), `${tokens}tokens`);
  }
});
test('« Automatique » is the output of a model never set, at the end of the scale, and a number stays the one chosen', () => {
  const { $, ui } = controls(),
    output = $('output-tokens');
  assert.equal(output.value, output.max);
  assert.equal($('output-value').textContent, 'Automatique');
  assert.equal(output.attributes['aria-valuetext'], 'Automatique');
  // 4 096 was the default of before: kept, it stays shown as it is, « Automatique » one gesture away.
  ui.setValues({ contextSize: 65536, maxOutputTokens: 4096 });
  assert.equal(ui.values().maxOutputTokens, 4096);
  output.value = output.max;
  output.oninput();
  assert.deepEqual(ui.values(), { contextSize: 65536, maxOutputTokens: null });
  ui.setValues({ contextSize: 65536, maxOutputTokens: null });
  assert.equal(ui.values().maxOutputTokens, null);
});
test('reducing context to its smallest keeps the output, without sending range indices as token counts', () => {
  const { $, ui } = controls();
  ui.setValues({ contextSize: 262144, maxOutputTokens: 32768 });
  $('context-size').value = '0';
  $('context-size').oninput();
  // The smallest context (32 K) holds the largest output (32 K): nothing is taken from it.
  assert.deepEqual(ui.values(), { contextSize: 32768, maxOutputTokens: 32768 });
  assert.equal($('output-tokens').max, '6');
});
test('valid saved custom sizes remain selectable and invalid limits are rejected', () => {
  const { ui } = controls();
  for (const limits of [
    { contextSize: 49152, maxOutputTokens: 6000 },
    { contextSize: 32768, maxOutputTokens: 128 },
  ]) {
    ui.setValues(limits);
    assert.deepEqual(ui.values(), limits);
  }
  assert.throws(() => ui.setValues({ contextSize: 65536, maxOutputTokens: 65536 }));
  // The rule of every LLM: no context under 32 K, none over the largest choice.
  for (const contextSize of [1024, 4096, 16384, 32767, 2097152])
    assert.throws(() => ui.setValues({ contextSize, maxOutputTokens: 1024 }), /Limites de tokens invalides/);
});
test('the scale of the context ends at what the model takes, 1 M when it does not say', () => {
  const { $, ui } = controls();
  assert.equal($('context-size').max, String(CONTEXT_SIZES.length - 1));
  assert.equal(CONTEXT_SIZES.at(-1), 1048576);
  ui.setValues({ contextSize: 32768, maxOutputTokens: 4096, contextMax: 131072 });
  assert.equal($('context-size').max, '2');
  $('context-size').value = '2';
  $('context-size').oninput();
  assert.deepEqual(ui.values(), { contextSize: 131072, maxOutputTokens: 4096 });
  // What a model takes is not always one of the choices: it is the last notch.
  ui.setValues({ contextSize: 32768, maxOutputTokens: 4096, contextMax: 128000 });
  $('context-size').value = $('context-size').max;
  $('context-size').oninput();
  assert.equal(ui.values().contextSize, 128000);
  assert.deepEqual(contextsUpTo(128000), [32768, 65536, 128000]);
  // A model that says less than the least context keeps that one; one that says more than the largest, or nothing.
  assert.deepEqual(contextsUpTo(8192), [32768]);
  assert.deepEqual(contextsUpTo(4194304), [...CONTEXT_SIZES]);
  assert.deepEqual(contextsUpTo(undefined), [...CONTEXT_SIZES]);
  // A context kept beyond what the model takes stays shown: never changed in silence.
  ui.setValues({ contextSize: 262144, maxOutputTokens: 4096, contextMax: 131072 });
  assert.equal(ui.values().contextSize, 262144);
  assert.equal($('context-size').max, '3');
});
test('la température : automatique à la valeur du modèle, choisie dès qu’on la bouge, rendue par « Rétablir »', () => {
  const nodes = new Map(
      ['llm-temperature', 'temperature-value', 'temperature-auto', 'temperature-marks'].map(id => [
        id,
        { value: '', attributes: {}, style: { setProperty() {} }, setAttribute: function (nom, valeur) { this.attributes[nom] = valeur; } },
      ]),
    ),
    $ = id => nodes.get(id),
    ui = settingsControls.setupTemperatureControl($),
    saisie = $('llm-temperature'),
    dite = () => [$('temperature-value').textContent, saisie.attributes['aria-valuetext'], $('temperature-auto').hidden];
  // Jamais réglée : celle de tout modèle, puis celle que ses auteurs conseillent.
  assert.deepEqual([ui.values(), saisie.value, dite()], [{ temperature: 'auto' }, '70', ['Automatique · 0,7', 'Automatique · 0,7', true]]);
  ui.setValues({ temperature: undefined, automatic: 1 });
  assert.deepEqual([ui.values(), dite()], [{ temperature: 'auto' }, ['Automatique · 1', 'Automatique · 1', true]]);
  // Bougée, elle est choisie, même revenue sur la même valeur ; zéro en est une.
  for (const [valeur, attendue, mots] of [['100', 1, '1'], ['35', 0.35, '0,35'], ['0', 0, '0'], ['200', 2, '2']]) {
    saisie.value = valeur;
    saisie.oninput();
    assert.deepEqual([ui.values(), dite()], [{ temperature: attendue }, [mots, mots, false]]);
  }
  ui.retablir();
  assert.deepEqual([ui.values(), saisie.value, dite()[0]], [{ temperature: 'auto' }, '100', 'Automatique · 1']);
  ui.setValues({ temperature: 0, automatic: 1 });
  assert.deepEqual([ui.values(), dite()], [{ temperature: 0 }, ['0', '0', false]]);
  // Une valeur écrite à la main entre deux sauts reste la sienne.
  ui.setValues({ temperature: 0.63 });
  assert.deepEqual([ui.values(), saisie.step], [{ temperature: 0.63 }, '1']);
  ui.setValues({ temperature: 0.65 });
  assert.equal(saisie.step, '5');
});
test('settings close on a backdrop click and stay open after inside clicks or slider drags', () => {
  const listeners = {};
  let closed = 0;
  const dialog = {
    addEventListener(name, fn) {
      listeners[name] = fn;
    },
    getBoundingClientRect: () => ({ left: 100, right: 600, top: 80, bottom: 700 }),
    close: () => {
      closed++;
    },
  };
  dismissSettingsOnOutsideClick(dialog);
  const event = (x, y, target = dialog) => ({ clientX: x, clientY: y, target });
  listeners.pointerdown(event(200, 100, {}));
  listeners.click(event(200, 100, {}));
  assert.equal(closed, 0);
  listeners.pointerdown(event(200, 100, {}));
  listeners.click(event(20, 10));
  assert.equal(closed, 0);
  listeners.pointerdown(event(20, 10));
  listeners.click(event(20, 10));
  assert.equal(closed, 1);
  listeners.pointerdown(event(20, 10));
  listeners.pointercancel();
  listeners.click(event(20, 10));
  assert.equal(closed, 1);
});
test('a take opened closes on a click in the empty margins of its window, not on the take, its panel or its arrows', () => {
  const listeners = {};
  let closed = 0;
  const dialog = {
      addEventListener(name, fn) {
        listeners[name] = fn;
      },
      // The window of 1180 px around a narrow take (9:16) and its panel.
      getBoundingClientRect: () => ({ left: 115, right: 1295, top: 60, bottom: 830 }),
      close: () => closed++,
    },
    layout = { classList: { contains: name => name === 'media-details-layout' } },
    inside = { classList: { contains: () => false } };
  dismissSettingsOnOutsideClick(dialog, undefined, {
    empty: target => target === dialog || target?.classList?.contains('media-details-layout'),
  });
  const press = (x, y, target) => {
    listeners.pointerdown({ clientX: x, clientY: y, target });
    listeners.click({ clientX: x, clientY: y, target });
  };
  // The take, its panel, an arrow: it stays.
  press(500, 400, inside);
  assert.equal(closed, 0);
  // Its margins: the padding of the window (the window itself) and the grid around the take.
  press(160, 400, dialog);
  assert.equal(closed, 1);
  press(260, 400, layout);
  assert.equal(closed, 2);
  // Pressed on the take and released in a margin (a selection, a drag): it stays.
  listeners.pointerdown({ clientX: 500, clientY: 400, target: inside });
  listeners.click({ clientX: 260, clientY: 400, target: layout });
  assert.equal(closed, 2);
  // Outside its box, as before.
  press(20, 10, dialog);
  assert.equal(closed, 3);
});
test('pressed in a margin and released on the take or its words, the window stays: what is under the pointer decides', t => {
  const listeners = {};
  let closed = 0,
    under = null;
  const previous = globalThis.document;
  // As Chromium does: the click of a press and a release on two elements goes to what holds both
  // (the grid, the window), and `elementFromPoint` gives the element where it was released.
  globalThis.document = { elementFromPoint: () => under };
  t.after(() => {
    globalThis.document = previous;
  });
  const dialog = {
      addEventListener(name, fn) {
        listeners[name] = fn;
      },
      getBoundingClientRect: () => ({ left: 115, right: 1295, top: 60, bottom: 830 }),
      close: () => closed++,
    },
    layout = { classList: { contains: name => name === 'media-details-layout' } },
    inside = { classList: { contains: () => false } },
    seen = [];
  dismissSettingsOnOutsideClick(dialog, undefined, {
    empty: (target, event) => {
      seen.push(event?.clientX);
      return target === dialog || Boolean(target?.classList?.contains('media-details-layout'));
    },
  });
  const drag = (from, to, clicked) => {
    listeners.pointerdown({ clientX: from[0], clientY: from[1], target: from[2] });
    under = to[2];
    listeners.click({ clientX: to[0], clientY: to[1], target: clicked });
  };
  // From the gap between the take and its panel to the words of the panel (a selection of text).
  drag([700, 400, layout], [900, 400, inside], layout);
  assert.equal(closed, 0);
  // From the padding of the window to the take.
  drag([160, 400, dialog], [500, 400, inside], dialog);
  assert.equal(closed, 0);
  // Pressed and released in the margins: it closes, as before.
  drag([160, 400, dialog], [260, 400, layout], dialog);
  assert.equal(closed, 1);
  drag([260, 400, layout], [262, 401, layout], layout);
  assert.equal(closed, 2);
  // `empty` is given the event too (where the pointer is: the place of an arrow not shown).
  assert.ok(seen.length > 0 && seen.every(x => Number.isFinite(x)));
  // Outside the box, what is under the pointer is not asked: the backdrop closes, whatever is there.
  under = inside;
  listeners.pointerdown({ clientX: 20, clientY: 10, target: dialog });
  listeners.click({ clientX: 20, clientY: 10, target: dialog });
  assert.equal(closed, 3);
});
test('a window without empty parts: only its backdrop closes it, whatever is under the pointer', t => {
  const listeners = {};
  let closed = 0;
  const previous = globalThis.document,
    dialog = {
      addEventListener(name, fn) {
        listeners[name] = fn;
      },
      getBoundingClientRect: () => ({ left: 100, right: 600, top: 80, bottom: 700 }),
      close: () => closed++,
    };
  globalThis.document = { elementFromPoint: () => dialog };
  t.after(() => {
    globalThis.document = previous;
  });
  dismissSettingsOnOutsideClick(dialog);
  // Pressed inside, released on the backdrop (a slider dragged out): it stays.
  listeners.pointerdown({ clientX: 200, clientY: 100, target: {} });
  listeners.click({ clientX: 20, clientY: 10, target: dialog });
  assert.equal(closed, 0);
  // Inside its box, on the window itself (its padding): it stays.
  listeners.pointerdown({ clientX: 110, clientY: 90, target: dialog });
  listeners.click({ clientX: 110, clientY: 90, target: dialog });
  assert.equal(closed, 0);
  listeners.pointerdown({ clientX: 20, clientY: 10, target: dialog });
  listeners.click({ clientX: 20, clientY: 10, target: dialog });
  assert.equal(closed, 1);
});
test('the second click of a double click never closes a window: the first one opened it (0.6.194)', () => {
  // (Audit of 21/11, B13: a sound double-clicked in the Studio or the Archives showed its take, and the
  // second click, beside the narrow window, closed it at once.)
  const listeners = {};
  let closed = 0;
  const dialog = {
      addEventListener(name, fn) {
        listeners[name] = fn;
      },
      getBoundingClientRect: () => ({ left: 115, right: 1295, top: 60, bottom: 830 }),
      close: () => closed++,
    },
    layout = { classList: { contains: name => name === 'media-details-layout' } };
  dismissSettingsOnOutsideClick(dialog, undefined, {
    empty: target => target === dialog || Boolean(target?.classList?.contains('media-details-layout')),
  });
  const press = (x, y, target, detail) => {
    listeners.pointerdown({ clientX: x, clientY: y, target });
    listeners.click({ clientX: x, clientY: y, target, detail });
  };
  // Beside its box, in an empty part of it: the second click of a double click (and a third) leaves it open.
  press(20, 10, dialog, 2);
  press(260, 400, layout, 2);
  press(20, 10, dialog, 3);
  assert.equal(closed, 0);
  // A click of its own there closes it, as before.
  press(20, 10, dialog, 1);
  press(260, 400, layout, 1);
  assert.equal(closed, 2);
});

function computeControls() {
  const nodes = new Map([
    ['compute-mode', { value: '999' }],
    ['gpu-layers', { value: '20', disabled: true, required: false }],
    ['custom-layers-field', { hidden: true }],
  ]);
  const $ = id => nodes.get(id);
  return { $, ui: settingsControls.setupComputeControls($) };
}

test('GPU all sends the supported maximum and preserves saved custom layer counts', () => {
  const { $, ui } = computeControls();
  assert.deepEqual(ui.values(), { gpuLayers: 999 });
  for (const layers of [20, 99, 998]) {
    ui.setValues({ gpuLayers: layers });
    assert.equal($('compute-mode').value, 'custom');
    assert.equal($('gpu-layers').value, String(layers));
    assert.deepEqual(ui.values(), { gpuLayers: layers });
  }
  ui.setValues({ gpuLayers: 0 });
  assert.equal($('compute-mode').value, '0');
  assert.deepEqual(ui.values(), { gpuLayers: 0 });
});

test('irrelevant GPU input is disabled and custom input becomes required on every mode change', () => {
  const { $, ui } = computeControls();
  for (const mode of ['custom', '0', 'custom', '999']) {
    $('gpu-layers').value = '1000';
    $('compute-mode').value = mode;
    $('compute-mode').onchange();
    assert.equal($('gpu-layers').disabled, mode !== 'custom');
    assert.equal($('gpu-layers').required, mode === 'custom');
    assert.equal($('custom-layers-field').hidden, mode !== 'custom');
    if (mode !== 'custom') assert.deepEqual(ui.values(), { gpuLayers: Number(mode) });
  }
});

test('empty and invalid custom GPU counts cannot silently become CPU mode', () => {
  const { $, ui } = computeControls();
  $('compute-mode').value = 'custom';
  $('compute-mode').onchange();
  for (const invalid of ['', ' ', '-1', '1.5', '1000', 'no']) {
    $('gpu-layers').value = invalid;
    assert.throws(() => ui.values(), /couches GPU/);
  }
  for (const layers of ['0', '1', '999']) {
    $('gpu-layers').value = layers;
    assert.deepEqual(ui.values(), { gpuLayers: Number(layers) });
  }
});

test('the smallest output of before survives a context increase and a later reduction', () => {
  const { $, ui } = controls();
  ui.setValues({ contextSize: 32768, maxOutputTokens: 128 });
  $('context-size').value = '3';
  $('context-size').oninput();
  assert.deepEqual(ui.values(), { contextSize: 262144, maxOutputTokens: 128 });
  $('output-tokens').value = '6';
  $('output-tokens').oninput();
  assert.deepEqual(ui.values(), { contextSize: 262144, maxOutputTokens: 32768 });
  $('context-size').value = '0';
  $('context-size').oninput();
  assert.deepEqual(ui.values(), { contextSize: 32768, maxOutputTokens: 32768 });
  assert.equal($('output-tokens').max, '7');
});
