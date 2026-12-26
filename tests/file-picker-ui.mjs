import test from 'node:test';
import assert from 'node:assert/strict';
import { ouvertureDesParametres } from '../public/parametres/ouvrir.mjs';
import { assembler, poserLeMonde } from './fixtures/axolithe.mjs';

async function pickerUI(t) {
  const nodes = new Map();
  const $ = id => {
    if (!nodes.has(id))
      nodes.set(id, {
        value: '',
        hidden: true,
        disabled: false,
        open: false,
        listeners: {},
        addEventListener(name, fn) {
          this.listeners[name] = fn;
        },
        close() {
          this.open = false;
          this.listeners.close?.();
        },
        showModal() {
          this.open = true;
        },
      });
    return nodes.get(id);
  };
  const grises = new Set();
  const buttons = ['engine', 'model', 'projector'].map(kind => ({
    dataset: { fileKind: kind },
    disabled: false,
    // (0.6.802) A button greyed with its reason (« Localiser le mien » while the LLM runs) opens nothing.
    getAttribute: nom => (nom === 'aria-disabled' ? String(grises.has(kind)) : null),
  }));
  const requests = [],
    kept = [];
  const state = { operation: false, config: { modelPath: 'saved.gguf' }, status: {} };
  const context = {
    $,
    state: Object.assign(state, {
      miseAJour: { ouverts() {} },
      // (0.6.650) The amount of the cloud and the update of Axolithe, read as the settings open: not what is checked here.
      cloudUI: { amount: async () => {} },
    }),
    // (0.6.800) The settings save themselves: nothing waits here, and a file chosen is kept at once.
    settingsAutosave: { flush: () => Promise.resolve() },
    keepSetting: name => kept.push(name),
    showPathEnds() {},
    applyModelLibrary() {
      $('model-path').value = state.config.modelPath;
    },
    // Les Paramètres sont une page sous la barre (parametres/coquille.mjs) : la montrer les ouvre.
    // La fenêtre d'une prise se ferme avant que les Paramètres se montrent.
    mediaDialog: { open: false, close() {} },
    coquille: { montrer: () => $('settings').showModal() },
    settingsSearch: { reset() {}, refresh() {} },
    settingsTabs: { opened() {} },
    tokenControls: { setValues() {} },
    workflowsUI: { refresh: async () => {}, cancelSettings() {}, values: () => ({}) },
    computeControls: { setValues() {} },
    notice() {},
    updateControls() {},
    // The bin of the history, read as the settings open (0.6.103): not what is checked here.
    refreshTrash: async () => {},
    // The dictation, read as the settings open (0.6.452): nor is it.
    dictationUI: { load: async () => {} },
    // (0.6.662) Nor whether a llama.cpp more recent is out.
    ligneLlama: { chercher: async () => {} },
    api: (_route, _body, options) =>
      _route === 'models'
        ? Promise.resolve(Response.json({ models: [], detected: [], errors: [] }))
        : _route === 'bootstrap'
          ? Promise.resolve(Response.json({ config: state.config }))
          : new Promise((resolve, reject) =>
              requests.push({ resolve: path => resolve(Response.json({ path })), reject, signal: options?.signal }),
            ),
  };
  poserLeMonde({ document: { querySelectorAll: () => buttons } }, t);
  assembler(context, ouvertureDesParametres);
  $('settings').addEventListener('close', context.parametresFermes);
  context.ecouterLocaliser();
  context.openSettings();
  await new Promise(setImmediate);
  return { $, state, context, buttons, grises, requests, kept };
}

test('closing settings cancels browsing and an old result cannot overwrite reopened settings', async t => {
  const { $, state, context, buttons, requests } = await pickerUI(t);
  const pending = buttons[1].onclick();
  $('settings').close();
  context.openSettings();
  assert.equal(requests[0].signal?.aborted, true);
  requests[0].resolve('old-dialog.gguf');
  await pending;
  assert.equal($('model-path').value, 'saved.gguf');
  assert.equal(state.operation, false);
});

test('late errors after closing settings stay out of the new dialog', async t => {
  const { $, context, buttons, requests } = await pickerUI(t);
  const pending = buttons[0].onclick();
  $('settings').close();
  context.openSettings();
  requests[0].reject(new Error('old failure'));
  await pending;
  assert.equal($('config-error').hidden, true);
});

test('cancellation preserves a typed path; successful browse changes only the chosen field', async t => {
  const { $, buttons, requests, kept } = await pickerUI(t);
  $('model-path').value = 'unsaved.gguf';
  $('engine-path').value = 'engine.exe';
  const canceled = buttons[1].onclick();
  requests[0].resolve(null);
  await canceled;
  assert.equal($('model-path').value, 'unsaved.gguf');
  // (0.6.800) Nothing chosen, nothing to keep; a file chosen is kept at once, by the part of its field.
  assert.deepEqual(kept, []);
  const selected = buttons[2].onclick();
  requests[1].resolve('vision.gguf');
  await selected;
  assert.equal($('projector-path').value, 'vision.gguf');
  assert.equal($('engine-path').value, 'engine.exe');
  assert.deepEqual(kept, ['llm']);
});

test('opening already visible settings preserves unsaved paths and duplicate browse clicks do nothing', async t => {
  const { $, context, buttons, grises, requests } = await pickerUI(t);
  $('model-path').value = 'unsaved.gguf';
  context.openSettings();
  assert.equal($('model-path').value, 'unsaved.gguf');
  const pending = buttons[1].onclick();
  await buttons[0].onclick();
  assert.equal(requests.length, 1);
  requests[0].resolve(null);
  await pending;
  // (0.6.802) Greyed with its reason (the LLM runs), « Localiser le mien » opens no picker; in reach again, it does.
  grises.add('engine');
  await buttons[0].onclick();
  assert.equal(requests.length, 1);
  grises.delete('engine');
  const again = buttons[0].onclick();
  assert.equal(requests.length, 2);
  requests[1].resolve(null);
  await again;
});

test('a delayed close event from the old dialog cannot cancel a new file selection', async t => {
  const { $, context, buttons, requests } = await pickerUI(t);
  const dialog = $('settings');
  dialog.close = () => {
    dialog.open = false;
  };
  const oldSelection = buttons[1].onclick();
  dialog.close();
  context.openSettings();
  requests[0].resolve(null);
  await oldSelection;
  const newSelection = buttons[0].onclick();
  dialog.listeners.close();
  assert.equal(requests[1].signal.aborted, false);
  requests[1].resolve('new-engine.exe');
  await newSelection;
  assert.equal($('engine-path').value, 'new-engine.exe');
});
