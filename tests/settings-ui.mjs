import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { setupSettingsGuard } from '../public/settings-guard.mjs';
import { DICTATING } from '../public/dictation.mjs';
import { HELD_TIP, HELD_WORDS } from '../public/generation-ui.mjs';
import * as sessionCopies from '../public/session-copies.mjs';
import * as transcript from '../public/transcript.mjs';
import * as llmLines from '../public/llm-lines.mjs';

const tick = () => new Promise(setImmediate);
const savedConfig = {
  enginePath: 'engine.exe',
  modelPath: 'saved.gguf',
  projectorPath: '',
  contextSize: 4096,
  maxOutputTokens: 2048,
  gpuLayers: 999,
};
const savedGeneration = {
  enabled: false,
  autoAllow: false,
  maxIterations: 5,
  pythonPath: '',
  tokenizerPath: '',
  modelRoot: '',
};
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};

async function settingsUI({
  request,
  refresh = async () => {},
  saved = () => {},
  confirm = () => true,
  miniature = null,
  // (0.6.791) A test's own pieces of the page, in place of those below (the sub-pages, the remote models).
  pieces = {},
} = {}) {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const nodes = new Map();
  const $ = id => {
    if (!nodes.has(id))
      nodes.set(id, {
        value: '',
        textContent: '',
        hidden: true,
        disabled: false,
        open: false,
        checked: false,
        dataset: {},
        listeners: {},
        style: {},
        children: [],
        classList: { toggle() {}, contains: () => false, add() {}, remove() {} },
        addEventListener(name, fn) {
          (this.listeners[name] ||= []).push(fn);
        },
        setAttribute() {},
        getAttribute: () => null,
        append(...children) {
          this.children.push(...children);
        },
        replaceChildren(...children) {
          this.children = children;
        },
        contains: () => false,
        focus() {},
        close() {
          this.open = false;
          for (const listener of this.listeners.close || []) listener();
        },
        showModal() {
          this.open = true;
        },
      });
    return nodes.get(id);
  };
  const calls = [],
    refreshes = [],
    windowListeners = {};
  let workflowOptions,
    meterOptions,
    meterSchedules = 0;
  const workflowsUI = {
    refresh: options => {
      refreshes.push(options);
      return refresh(options);
    },
    saved,
    cancelSettings() {},
    setBusy() {},
    values: () => savedGeneration,
    reset() {},
  };
  const context = {
    ...sessionCopies,
    ...transcript,
    // (0.6.656) What the lines of « Vos LLM » say, and their pages.
    ...llmLines,
    // (0.6.659) Ajouter un LLM: nothing advised here.
    setupLlmAdd: () => ({ load: async () => ({}), paint() {}, view: () => ({ advice: null }) }),
    console,
    AbortController,
    AbortSignal,
    // (What the page defers while a generation runs: the button that stops, 0.6.180.)
    queueMicrotask,
    // (0.6.790) The mark of a line just added goes after a moment: never here.
    setTimeout: () => 0,
    crypto: { randomUUID: () => '11111111-1111-4111-8111-111111111111' },
    setupProjectNavigation: () => ({ render() {}, sync() {}, refresh: async () => {}, useLibrary() {} }),
    setupGenerationUI: () => ({ clear() {}, restore() {}, held() {} }),
    // (0.6.474) The words of the card held, and the bubble of « Libérer le GPU », in the Chat as in the Studio.
    HELD_TIP,
    HELD_WORDS,
    // The miniature of the chat (0.6.81): no work here, it shows nothing (unless a test gives its own).
    setupMiniature: () => miniature ?? { element: null, work: null, running: false, begin() {}, end() {}, take() {}, place() {}, forget() {} },
    // (0.6.602) The pill of the conversation and its small window (conversation-corner.mjs).
    setupPill: () => ({ element: $('agent-open'), show() {} }),
    setupConvWindow: () => ({ place() {}, box: () => null }),
    pillView: () => ({ state: 'rest', text: '', fraction: null }),
    lookedWords: () => '',
    // (0.6.811) What was looked at, on the screen now or no longer: nothing is looked at here.
    lookedBubble: () => '',
    lookedOnScreen: () => false,
    lookedSent: (looked, now, studioScreen = null) => ({ screen: studioScreen, before: null }),
    sameLook: (a, b) => a === b,
    markTakes: body => body,
    dictatedText: () => '',
    takeMark: () => '',
    DONE_MS: 1000,
    TIP: '',
    TIP_KEY: 'moodix.dictation.atelierTip',
    setupCompris: () => ({ element: $('compris'), update() {}, state: 'waiting' }),
    setupRemarks: () => ({ element: $('remarks'), answer() {} }),
    setupChoice: () => ({ element: $('choice'), answer() {} }),
    // What the page finds of a creation made while no page followed it (0.6.82): nothing here.
    setupTakeRecovery: () => ({
      waiting: () => new Set(),
      complete: async () => {},
      rememberTab() {},
      resumeTab: async () => false,
      followElsewhere: async () => {},
    }),
    outputActions: () => () => null,
    setupAssets: () => ({ setBusy() {}, pause() {}, hasDraft: () => false }),
    setupStudio: () => ({ open: async () => {}, render() {}, busy: () => false }),
    confirm,
    setupSettingsSearch: () => ({ reset() {}, refresh() {} }),
    setupHelpTips: () => ({ hide() {}, refresh() {} }),
    setupGlassSelects() {},
    // (0.6.783) The links that leave Moodix (external-links.mjs): nothing of these tests.
    setupExternalLinks() {},
    setupModelChoice: () => ({ render() {}, refresh: async () => {} }),
    setupRemoteModels: () => ({
      load: async () => ({}),
      rows: () => [],
      dirty: () => false,
      save: async () => true,
      select: async () => true,
      lock() {},
    }),
    setupCitedTakes: () => ({ show() {}, forget() {} }),
    setupLibrary: () => ({
      show: async () => {},
      refresh: async () => {},
      render() {},
      filter: () => ({ project: 'all' }),
    }),
    setupSettingsTabs: () => ({ select() {}, matches() {}, mark() {}, opened() {}, current: () => 'ai' }),
    // (0.6.650) The sub-pages and the amount of the cloud.
    setupSettingsPages: () => ({ open() {}, reset() {}, page: () => '' }),
    cloudAmount: async () => '0,00 $',
    // (0.6.685) Paramètres › Cloud, its accounts.
    setupCloudSettings: () => ({ load: async () => {}, amount: async () => '0,00 $', render() {}, shown() {} }),
    // (0.6.663) The computer, live: never measured here.
    setupComputerLive: () => ({ open: async () => {}, close() {}, running: false }),
    setupInterfaceSettings: () => ({ load() {}, dirty: () => false, save: async () => {}, revert() {} }),
    // The dictation (0.6.452): no microphone here, and its settings keep nothing of their own.
    DICTATING,
    setupDictation: () => ({ adopt() {}, watch() {}, busy: () => false }),
    setupDictationSettings: () => ({
      load: async () => {},
      draft: () => null,
      save: async () => {},
      revert() {},
      close() {},
    }),
    // (0.6.525) Paramètres › Moodix AI › Voix: nothing kept at « Enregistrer ».
    setupSettingsGuard,
    setupCopy() {},
    setupContextMeter: options => {
      meterOptions = options;
      return {
        schedule() {
          meterSchedules++;
        },
        pause() {},
        observe() {},
      };
    },
    setupMaterialLighting() {},
    dismissSettingsOnOutsideClick() {},
    setupTokenControls: () => ({ setValues() {}, values: () => ({ contextSize: 4096, maxOutputTokens: 2048 }) }),
    setupComputeControls: () => ({
      setValues(config) {
        $('compute-mode').value = String(config.gpuLayers);
      },
      values: () => ({ gpuLayers: 999 }),
    }),
    setupNativeWorkflows: options => {
      workflowOptions = options;
      return workflowsUI;
    },
    document: {
      getElementById: $,
      querySelectorAll: selector => (selector === 'button,input,textarea,select' ? [...nodes.values()] : []),
      documentElement: { dataset: {} },
      addEventListener() {},
      createElement: () => $('node-' + nodes.size),
      createElementNS: () => $('node-' + nodes.size),
    },
    window: {
      addEventListener(name, listener) {
        windowListeners[name] = listener;
      },
    },
    fetch: async (url, options = {}) => {
      const call = {
        route: url.replace('/api/', ''),
        body: options.body === undefined ? undefined : JSON.parse(options.body),
        options,
      };
      calls.push(call);
      if (request) {
        const response = await request(call);
        if (response) return response;
      }
      if (call.route === 'models') return Response.json({ models: [], detected: [], errors: [] });
      if (call.route === 'bootstrap')
        return Response.json({
          config: savedConfig,
          preferences: { saveHistory: true },
          status: { state: 'stopped', logs: [] },
        });
      if (call.route === 'shutdown') return Response.json({ stopping: true });
      if (call.route === 'status') return Response.json({ state: 'stopped', logs: [] });
      if (call.route === 'history') return Response.json({ conversations: [], skipped: 0 });
      if (call.route === 'preferences')
        return Response.json({ preferences: { saveHistory: call.body.saveHistory ?? true } });
      if (call.route === 'settings')
        return Response.json({
          config: call.body.config,
          instructions: call.body.instructions || '',
          generation: savedGeneration,
          workflows: [],
        });
      if (call.route === 'models/select')
        return Response.json({ config: savedConfig, modelName: 'Saved', status: { state: 'stopped', logs: [] } });
      if (call.route === 'history/save')
        return Response.json({
          conversation: { id: call.body.id, title: 'Saved', updatedAt: '2026-11-08T00:00:00.000Z' },
        });
      if (call.route === 'gallery/persist') return Response.json({});
      throw new Error('Unexpected route ' + call.route);
    },
    ...pieces,
  };
  const application = source.slice(0, source.lastIndexOf('\ntry {')).replace(/^import .*;\r?\n/gm, '');
  runInNewContext(
    application +
      '\nthis.app = { state, tokenKnown, openSettings, saveConfiguration, changePreferences, persistConversation, refreshHistory, updateControls, refreshStatus, applyModelLibrary, addLLM, saveLLM, removeLLM, cancelLLM, modelDraft, modelEditorDirty, chooseDetectedModel, openLLMPage, openAccountPage, clearHistory, shutdownApplication: typeof shutdownApplication === "function" ? shutdownApplication : null };',
    context,
  );
  Object.assign(context.app.state, { token: 'test', config: { ...savedConfig }, connected: true });
  // What the page does once its first request has answered: its actions stop waiting.
  context.app.tokenKnown();
  return {
    ...context.app,
    // (0.6.474) The page itself, for a test to put its own in place of one of its functions.
    context,
    $,
    calls,
    refreshes,
    windowListeners,
    workflowsUI,
    workflowOptions,
    meterOptions,
    meterSchedules: () => meterSchedules,
    async open() {
      context.app.openSettings();
      await tick();
    },
  };
}

test('the button that stops says what it stops: a generation, the answer of Moodix, a message that waits (0.6.180)', async () => {
  // (Audit of 21/11, B4: « Interrompre la réponse » stopped a take of the Bobine too, where the Studio says « Arrêter la génération ».)
  const ui = await settingsUI();
  const says = () => ui.$('cancel').title;
  ui.state.generating = true;
  ui.updateControls();
  assert.equal(says(), 'Interrompre la réponse');
  // A generation runs on the card: that is what the button stops.
  ui.state.status = { ...ui.state.status, toolJob: { id: 'j', state: 'running' } };
  ui.updateControls();
  assert.equal(says(), 'Arrêter la génération');
  ui.state.generating = false;
  ui.updateControls();
  assert.equal(says(), 'Arrêter la génération');
  // The card still held by the last generation, over: nothing of it to stop.
  ui.state.status.toolJob.blocked = true;
  ui.updateControls();
  assert.equal(says(), 'Interrompre la réponse');
  ui.state.waitingForModel = true;
  ui.updateControls();
  assert.equal(says(), 'Annuler le message en attente');
});

test('(0.6.474) a generation of another conversation that no work of this page follows is named as the Studio names it, and leads there', async () => {
  // (Étude du 27/11, défaut 6.) Another tab, in the Chat of a conversation of another project: « 40 % » and a ■ that
  // stopped that generation, without a word of where it was.
  const SHOWN = 'a1111111-1111-4111-8111-111111111111',
    OTHER = 'e5555555-5555-4555-8555-555555555555',
    NAME = '« Le pêcheur à l’aube »';
  const ui = await settingsUI(),
    line = ui.$('compose-state'),
    went = [];
  ui.context.backToWork = work => went.push(work);
  Object.assign(ui.state, { conversationId: SHOWN, historyItems: [{ id: OTHER, title: 'Le pêcheur à l’aube' }] });
  ui.state.status = {
    ...ui.state.status,
    toolJob: { id: 'j', state: 'running', fraction: 0.4, conversationId: OTHER, studio: true },
  };
  ui.updateControls();
  assert.equal(line.textContent, 'Génération en cours dans ' + NAME);
  assert.equal(ui.$('cancel').hidden, true, 'nothing of it is stopped from here');
  assert.deepEqual([ui.$('send').hidden, ui.$('send').disabled], [false, true]);
  assert.equal(ui.$('send').dataset.tip, `Génération en cours dans ${NAME} : attendez sa fin.`);
  // The line leads there, its Studio (the Studio makes it): by a click, or by Entrée.
  assert.equal(line.dataset.tip, 'Aller à ' + NAME);
  line.onclick({ preventDefault() {}, stopPropagation() {} });
  line.onkeydown({ key: 'Enter', preventDefault() {}, stopPropagation() {} });
  line.onkeydown({ key: 'a' });
  assert.deepEqual(JSON.parse(JSON.stringify(went)), [
    { conversationId: OTHER, studio: true },
    { conversationId: OTHER, studio: true },
  ]);
  // In its own conversation: its progress and the button that stops it, as before; the line leads nowhere.
  ui.state.conversationId = OTHER;
  ui.updateControls();
  assert.deepEqual([line.textContent, Boolean(ui.$('cancel').hidden), line.dataset.tip], ['40 %', false, undefined]);
  line.onclick({ preventDefault() {}, stopPropagation() {} });
  assert.equal(went.length, 2);
});

test('(0.6.474) the card held: the words of the Studio beside « Libérer le GPU », and its bubble', async () => {
  // (Étude du 27/11, défaut 7.) The button alone in the box of the Chat: no sentence, no bubble.
  const ui = await settingsUI(),
    line = ui.$('compose-state');
  assert.equal(ui.$('composer-recover').dataset.tip, HELD_TIP);
  ui.state.status = {
    ...ui.state.status,
    toolJob: { id: 'j', state: 'error', blocked: true, conversationId: 'e5555555-5555-4555-8555-555555555555' },
  };
  ui.updateControls();
  assert.equal(ui.$('composer-recover').hidden, false);
  assert.deepEqual([line.textContent, line.dataset.tip], [HELD_WORDS, HELD_WORDS]);
  // Free again: neither.
  ui.state.status = { ...ui.state.status, toolJob: null };
  ui.updateControls();
  assert.deepEqual([ui.$('composer-recover').hidden, line.textContent, line.dataset.tip], [true, '', undefined]);
});

test('an older settings load cannot unlock the next dialog', async () => {
  const pending = [];
  const ui = await settingsUI({
    refresh: () => {
      const load = deferred();
      pending.push(load);
      return load.promise;
    },
  });
  await ui.open();
  ui.$('settings').close();
  await ui.open();
  pending[0].resolve();
  await tick();
  assert.equal(ui.state.settingsLoading, true);
  assert.equal(ui.$('save-config').disabled, true);
  pending[1].resolve();
  await tick();
  assert.equal(ui.state.settingsLoading, false);
});

test('settings fields remain locked until every settings load succeeds', async () => {
  const pending = deferred();
  const ui = await settingsUI({ refresh: () => pending.promise });
  await ui.open();
  assert.equal(ui.$('config-fields').disabled, true);
  pending.reject(new Error('Cannot read generation settings'));
  await tick();
  assert.equal(ui.$('save-config').disabled, true);
  await ui.saveConfiguration();
  assert.equal(
    ui.calls.some(call => call.route === 'settings'),
    false,
  );
});

test('a save finishing after reopening preserves the new dialog and its draft', async () => {
  const pending = deferred();
  const ui = await settingsUI({ request: call => (call.route === 'settings' ? pending.promise : undefined) });
  await ui.open();
  const saving = ui.saveConfiguration();
  ui.$('settings').close();
  await ui.open();
  ui.$('model-path').value = 'new-draft.gguf';
  pending.resolve(
    Response.json({
      config: { ...savedConfig, modelPath: 'just-saved.gguf' },
      generation: savedGeneration,
      workflows: [],
    }),
  );
  await saving;
  assert.equal(ui.$('settings').open, true);
  assert.equal(ui.$('model-path').value, 'new-draft.gguf');
});

test('a stale save error never appears in reopened settings', async () => {
  const pending = deferred();
  const ui = await settingsUI({ request: call => (call.route === 'settings' ? pending.promise : undefined) });
  await ui.open();
  const saving = ui.saveConfiguration();
  ui.$('settings').close();
  await ui.open();
  pending.reject(new Error('Old save failed'));
  await saving;
  assert.equal(ui.$('config-error').hidden, true);
});

test('saving uses the settings result without a second network read', async () => {
  let result;
  const ui = await settingsUI({
    saved: saved => {
      assert.ok(saved, 'saved settings response is required');
      result = saved;
    },
  });
  await ui.open();
  await ui.saveConfiguration();
  assert.equal(result.config.modelPath, 'saved.gguf');
  assert.equal(ui.$('settings').open, false);
});

test('a generation settings operation locks settings saving, model fields and engine start', async () => {
  const ui = await settingsUI();
  await ui.open();
  assert.equal(typeof ui.workflowOptions.onSettingsBusyChange, 'function');
  ui.workflowOptions.onSettingsBusyChange(true);
  for (const id of ['save-config', 'config-fields', 'toggle-engine']) assert.equal(ui.$(id).disabled, true, id);
  // An update is never held by the page: the server refuses while busy, and the page asks again.
  assert.equal(ui.$('settings-update-install').disabled, false);
  await ui.saveConfiguration();
  assert.equal(
    ui.calls.some(call => call.route === 'settings'),
    false,
  );
  ui.workflowOptions.onSettingsBusyChange(false);
  assert.equal(ui.$('save-config').disabled, false);
});

test('engine polling preserves the settings validation error', async () => {
  const ui = await settingsUI({
    request: call =>
      call.route === 'settings'
        ? Response.json({ error: 'Select a valid model' }, { status: 400 })
        : call.route === 'status'
          ? Response.json({ state: 'error', error: 'Previous engine error', logs: [] })
          : undefined,
  });
  await ui.open();
  await ui.saveConfiguration();
  await ui.refreshStatus();
  assert.equal(ui.$('config-error').textContent, 'Select a valid model');
});

test('reopening settings reads current model configuration from the server', async () => {
  const ui = await settingsUI({
    request: call =>
      call.route === 'bootstrap'
        ? Response.json({ config: { ...savedConfig, modelPath: 'other-tab.gguf' } })
        : undefined,
  });
  await ui.open();
  assert.equal(ui.$('model-path').value, 'other-tab.gguf');
  await ui.saveConfiguration();
  assert.equal(ui.calls.find(call => call.route === 'settings').body.config.modelPath, 'other-tab.gguf');
});

test('enabling history saves the current conversation even when listing history fails', async () => {
  const ui = await settingsUI({
    request: call => (call.route === 'history' ? Response.json({ error: 'Cannot list' }, { status: 500 }) : undefined),
  });
  ui.state.saveHistory = false;
  ui.state.messages = [{ role: 'user', content: 'Keep this conversation' }];
  ui.$('history-enabled').checked = true;
  await ui.$('history-enabled').onchange();
  assert.equal(ui.state.saveHistory, true);
  assert.equal(ui.calls.filter(call => call.route === 'history/save').length, 1);
  assert.equal(ui.calls.filter(call => call.route === 'gallery/persist').length, 1);
});

test('disabling history waits for accepted queued writes before changing the preference', async () => {
  const firstWrite = deferred();
  let writes = 0;
  const ui = await settingsUI({
    request: call => (call.route === 'history/save' && ++writes === 1 ? firstWrite.promise : undefined),
  });
  ui.state.messages = [{ role: 'user', content: 'First message' }];
  const first = ui.persistConversation();
  await tick();
  ui.state.messages = [{ role: 'user', content: 'Second message' }];
  const second = ui.persistConversation();
  const disabling = ui.changePreferences({ saveHistory: false });
  await tick();
  assert.equal(
    ui.calls.some(call => call.route === 'preferences'),
    false,
  );
  firstWrite.resolve(
    Response.json({
      conversation: { id: ui.state.conversationId, title: 'First', updatedAt: '2026-11-08T00:00:00.000Z' },
    }),
  );
  await Promise.all([first, second, disabling]);
  assert.equal(ui.calls.filter(call => call.route === 'history/save').length, 2);
  assert.equal(ui.state.historyDirty, false);
  assert.equal(ui.state.saveHistory, false);
});

test('opening settings reflects history changed in another tab', async () => {
  const ui = await settingsUI({
    request: call =>
      call.route === 'bootstrap'
        ? Response.json({ config: savedConfig, preferences: { theme: 'light', saveHistory: false } })
        : undefined,
  });
  await ui.open();
  // (0.6.434) A theme still named, as a server of before said it: the page keeps nothing of it.
  assert.equal('theme' in ui.state, false);
  assert.equal(ui.state.saveHistory, false);
  assert.equal(ui.$('history-enabled').checked, false);
});

test('closing the application saves accepted conversation writes before shutting the server down', async () => {
  const ui = await settingsUI();
  assert.equal(typeof ui.shutdownApplication, 'function');
  await ui.open();
  ui.state.messages = [{ role: 'user', content: 'Keep this conversation' }];
  await ui.shutdownApplication();
  const routes = ui.calls.map(call => call.route);
  assert.ok(routes.indexOf('history/save') < routes.indexOf('shutdown'));
  assert.equal(ui.$('settings').open, false);
  assert.equal(ui.state.connected, false);
  assert.equal(ui.$('shutdown-app').disabled, true);
});

test('a history save failure leaves the app open and restores the settings controls', async () => {
  const ui = await settingsUI({
    request: call =>
      call.route === 'history/save' ? Response.json({ error: 'Disk full' }, { status: 500 }) : undefined,
  });
  await ui.open();
  ui.state.messages = [{ role: 'user', content: 'Keep me' }];
  await ui.shutdownApplication();
  assert.equal(ui.state.connected, true);
  assert.equal(ui.$('settings-close').disabled, false);
  assert.equal(ui.$('settings-open').disabled, false);
  assert.equal(
    ui.calls.some(call => call.route === 'shutdown'),
    false,
  );
});

test('changed paths warn on close and on browser closure; keep and discard preserve the intended settings', async () => {
  const ui = await settingsUI();
  await ui.open();
  ui.$('model-path').value = 'unsaved.gguf';
  ui.$('settings-close').onclick();
  assert.equal(ui.$('settings').open, true);
  assert.equal(ui.$('settings-unsaved').open, true);
  let prevented = false;
  ui.windowListeners.beforeunload({
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  ui.$('settings-keep').onclick();
  assert.equal(ui.$('model-path').value, 'unsaved.gguf');
  assert.equal(ui.$('settings').open, true);
  ui.$('settings-close').onclick();
  ui.$('settings-discard').onclick();
  assert.equal(ui.$('settings').open, false);
  await ui.open();
  assert.equal(ui.$('model-path').value, savedConfig.modelPath);
});
test('immediately saved preferences and reverted fields do not create a false unsaved warning', async () => {
  const ui = await settingsUI();
  await ui.open();
  ui.$('model-path').value = 'draft';
  ui.$('model-path').value = savedConfig.modelPath;
  ui.$('history-enabled').checked = false;
  ui.$('settings-close').onclick();
  assert.equal(ui.$('settings').open, false);
  assert.equal(ui.$('settings-unsaved').open, false);
});

test('edited VAE and LoRA folders participate in unsaved-settings protection', async () => {
  for (const id of ['generation-vae-root', 'generation-lora-root']) {
    const ui = await settingsUI();
    await ui.open();
    const previous = ui.$(id).value;
    ui.$(id).value = 'D:/edited component folder';
    ui.$('settings-close').onclick();
    assert.equal(ui.$('settings-unsaved').open, true);
    ui.$('settings-keep').onclick();
    ui.$(id).value = previous;
    ui.$('settings-close').onclick();
    assert.equal(ui.$('settings').open, false);
  }
});

test('slow status checks cannot accumulate concurrent polling requests', async () => {
  const gate = deferred();
  let calls = 0;
  const ui = await settingsUI({
    request: call => {
      if (call.route === 'status') {
        calls++;
        assert.ok(call.options.signal);
        return gate.promise.then(response => response.clone());
      }
    },
  });
  const first = ui.refreshStatus();
  await ui.refreshStatus();
  await ui.refreshStatus();
  assert.equal(calls, 1);
  gate.resolve(Response.json({ state: 'ready', vision: false, logs: [] }));
  await first;
  await ui.refreshStatus();
  assert.equal(calls, 2);
  assert.equal(ui.state.connected, true);
});

test('(0.6.503) the engine installed, started, stopped or failed: the Studio reads its tools again', async () => {
  // « Préparation du moteur » of a download: the Studio kept the tools read before, which said the engine stopped, and
  // the « Reprendre » of its queue went while nothing could be made. As once it is ready, it reads them again.
  const runners = [],
    read = [];
  let fetched = 0;
  const ui = await settingsUI({
    request: call =>
      call.route === 'status' ? Response.json({ state: 'stopped', logs: [], runner: runners.shift() }) : undefined,
  });
  ui.state.status.runner = { state: 'stopped' };
  ui.state.studio = {
    invalidate: options => read.push(options.tools && ui.state.status.runner.state),
    prefetch: async () => void fetched++,
  };
  // Stopped, installed, starting, ready; back after a take stopped (`recovering`): read again once it is ready, as
  // before. Then a preparation that fails on the way.
  for (const runner of [
    { state: 'stopped' },
    { state: 'installing' },
    { state: 'installing' },
    { state: 'starting' },
    { state: 'ready' },
    { state: 'stopping', recovering: true },
    { state: 'starting', recovering: true },
    { state: 'ready' },
    { state: 'stopped' },
    { state: 'installing' },
    { state: 'unavailable', error: 'uv : réseau coupé' },
  ]) {
    runners.push(runner);
    await ui.refreshStatus();
  }
  const said = ['installing', 'starting', 'ready', 'ready', 'stopped', 'installing', 'unavailable'];
  assert.deepEqual([read, fetched], [said, said.length]);
});

test('opening settings rescans folders; the page of one fills both paths, choosing no engine nor the LLM', async () => {
  let scans = 0;
  const profile = {
    id: 'a',
    name: 'Folder name',
    modelPath: '/models/Folder name/main.gguf',
    projectorPath: '/models/Folder name/mmproj.gguf',
  };
  const ui = await settingsUI({
    request: call =>
      call.route === 'models' ? (scans++, Response.json({ models: [], detected: [profile], errors: [] })) : undefined,
  });
  await ui.open();
  assert.equal(scans, 1);
  // (0.6.657) Its page opened (its line's icon Réglages): its files, and the LLM of the chat unchanged.
  ui.$('detected-model').value = '';
  assert.equal(ui.openLLMPage('a'), true);
  assert.equal(ui.$('detected-model').value, '');
  assert.equal(ui.$('model-path').value, profile.modelPath);
  assert.equal(ui.$('projector-path').value, profile.projectorPath);
  assert.equal(ui.$('engine-path').value, 'engine.exe');
  ui.$('settings').close();
  await ui.open();
  assert.equal(scans, 2);
});
test('the start/stop button: green play when stopped, red stop while running, amber stop during a generation', async () => {
  const ui = await settingsUI();
  const button = ui.$('toggle-engine');
  ui.state.status = { state: 'stopped', logs: [] };
  ui.updateControls();
  assert.match(button.className, /is-off/);
  assert.match(button.title, /Démarrer/);
  ui.state.status = { state: 'ready', logs: [] };
  ui.updateControls();
  assert.match(button.className, /is-running/);
  assert.doesNotMatch(button.className, /is-busy/);
  assert.match(button.title, /Arrêter/);
  ui.state.status = { state: 'stopped', logs: [], toolJob: { state: 'generating' } };
  ui.updateControls();
  assert.match(button.className, /is-paused/);
  assert.match(button.title, /pause/);
});

test('LLM dropdown initially selects the current model and details remain collapsed', async () => {
  const profile = { id: 'active', name: 'Active name', modelPath: 'saved.gguf', projectorPath: '' },
    other = { id: 'other', name: 'Other', modelPath: 'other.gguf', projectorPath: '' };
  const ui = await settingsUI({
    request: call =>
      call.route === 'models' ? Response.json({ models: [other, profile], detected: [], errors: [] }) : undefined,
  });
  await ui.open();
  assert.equal(ui.$('detected-model').value, 'active');
  assert.equal(ui.$('llm-name').value, 'Active name');
  assert.equal(ui.$('model-paths').open, false);
  assert.equal(ui.$('detected-model').children.length, 2);
});
test('(0.6.790) « Un fichier .gguf » asks for the file and adds it at once: no page to fill', async () => {
  const profile = { id: 'new', name: 'model.Q4_K_M', modelPath: '/external/model.Q4_K_M.gguf', projectorPath: '' };
  let picked = '',
    located = false;
  const ui = await settingsUI({
    request: call => {
      if (call.route === 'files/choose') return Response.json({ path: picked });
      if (call.route === 'models/locate') {
        if (/bad\.gguf$/.test(call.body.path))
          return Response.json({ error: '« bad.gguf » n’est pas un fichier GGUF lisible.' }, { status: 400 });
        located = true;
        return Response.json({ profile, known: false, models: [profile] });
      }
      if (call.route === 'models' && located) return Response.json({ models: [profile], detected: [], errors: [] });
    },
  });
  await ui.open();
  const asked = route => ui.calls.filter(call => call.route === route);
  // The window of the system left without a file: nothing asked of the list, no page opened, nothing said.
  await ui.addLLM();
  assert.deepEqual(asked('files/choose')[0].body, { kind: 'model', initialPath: '' });
  assert.equal(asked('models/locate').length, 0);
  assert.equal(ui.$('model-paths').open, false);
  assert.equal(ui.$('llm-add-status').hidden, true);
  // A file that is no GGUF: said under the row, by its name; the list as it was.
  picked = '/external/bad.gguf';
  await ui.addLLM();
  assert.equal(ui.$('llm-add-status').hidden, false);
  assert.match(ui.$('llm-add-status').textContent, /bad\.gguf/);
  assert.equal(ui.state.detectedModels.some(item => item.id === 'new'), false);
  // A LLM: in the list at once, its line the one shown; neither chosen for the chat, nor a draft to save.
  picked = profile.modelPath;
  const chosen = ui.$('detected-model').value;
  await ui.addLLM();
  assert.deepEqual(asked('models/locate').at(-1).body, { path: profile.modelPath });
  assert.equal(ui.$('llm-add-status').hidden, true);
  assert.equal(ui.state.detectedModels.some(item => item.id === 'new'), true);
  assert.equal(ui.state.llmFound.key, 'local:new');
  assert.equal(ui.$('detected-model').value, chosen);
  assert.equal(ui.$('model-paths').open, false);
  for (const route of ['models/add', 'models/select', 'settings']) assert.equal(asked(route).length, 0, route);
  ui.$('settings-close').onclick();
  assert.equal(ui.$('settings-unsaved').open, false, 'nothing waits for « Enregistrer »');
});
test('(0.6.791) the page of an account is a page of Moodix AI: no gesture there leads to another tab', async () => {
  const accounts = [
    { id: 'chatgpt', name: 'ChatGPT', connected: false },
    { id: 'openrouter', name: 'OpenRouter', connected: false },
  ];
  const shown = [],
    tabs = [];
  let page = '',
    remote,
    pages;
  const ui = await settingsUI({
    pieces: {
      setupSettingsPages: options => {
        pages = options;
        return {
          open(panel, name = '') {
            shown.push([panel, name]);
            page = name;
          },
          reset() {},
          page: () => page,
        };
      },
      setupSettingsTabs: () => ({
        select: name => tabs.push(name),
        matches() {},
        mark() {},
        opened() {},
        current: () => 'ai',
      }),
      setupRemoteModels: options => {
        remote = options;
        return {
          load: async () => ({}),
          rows: () => [],
          dirty: () => false,
          save: async () => true,
          select: async () => true,
          lock() {},
          accounts: () => accounts,
          // The fiches of remote-llm-ui.mjs: those still to connect, or the one named.
          fiches: id =>
            accounts
              .filter(item => (id ? item.id === id : !item.connected))
              .map(item => ({ dataset: { account: item.id } })),
        };
      },
    },
  });
  await ui.open();
  ui.$('settings').dataset.tab = 'ai';
  const cards = () => ui.$('llm-account-cards').children.map(item => item.dataset.account),
    head = () => [ui.$('account-title').textContent, ui.$('account-back-name').textContent, ui.$('account-back').title];

  // « Un compte » of Ajouter un LLM: a page of Moodix AI, the accounts still to connect, « ‹ Ajouter un LLM ».
  ui.openAccountPage();
  assert.deepEqual(shown.at(-1), ['ai', 'compte']);
  assert.deepEqual(head(), ['Un compte', 'Ajouter un LLM', 'Revenir à Ajouter un LLM']);
  assert.deepEqual(cards(), ['chatgpt', 'openrouter']);
  // A sign-in begun, a key asked: the fiches drawn again, the page stays.
  const before = ui.$('llm-account-cards').children[0];
  remote.onChange();
  assert.deepEqual([page, cards()], ['compte', ['chatgpt', 'openrouter']]);
  assert.notEqual(ui.$('llm-account-cards').children[0], before);
  // Connected there: back to « Vos LLM », its line the one shown.
  accounts[1].connected = true;
  remote.onChange();
  assert.deepEqual(shown.at(-1), ['ai', '']);
  assert.equal(ui.state.llmFound.key, 'openrouter');
  assert.equal(ui.state.accountPage, null);

  // « Réglages » of a LLM CLOUD of the list: its fiche alone, in Moodix AI, « ‹ Moodix AI ».
  remote.onAccount('openrouter');
  assert.deepEqual(shown.at(-1), ['ai', 'compte']);
  assert.deepEqual(head(), ['OpenRouter', 'Moodix AI', 'Revenir à Moodix AI']);
  assert.deepEqual(cards(), ['openrouter']);
  // Another account connected meanwhile is not what was asked there: its fiche stays.
  ui.state.llmFound = null;
  accounts[0].connected = true;
  remote.onChange();
  assert.deepEqual([page, cards(), ui.state.llmFound], ['compte', ['openrouter'], null]);
  accounts[0].connected = false;
  // The account left from its fiche (« Se déconnecter »): its line is gone, back to the list.
  accounts[1].connected = false;
  remote.onChange();
  assert.deepEqual(shown.at(-1), ['ai', '']);
  assert.equal(ui.state.accountPage, null);
  // A name that is no account opens nothing.
  const count = shown.length;
  remote.onAccount('service:s1');
  assert.equal(shown.length, count);

  // The page left for another tab: an account connected there afterwards (Paramètres › Cloud) leads nowhere.
  ui.openAccountPage();
  pages.onChange('cloud', '');
  ui.state.llmFound = null;
  accounts[0].connected = true;
  remote.onChange();
  assert.equal(ui.state.llmFound, null);
  assert.deepEqual(tabs, [], 'no tab chosen by any of these gestures');
  assert.equal(shown.every(([panel]) => panel === 'ai'), true);
});
test('saving an LLM retains unrelated global drafts and uses the edited name and paths', async () => {
  let pair;
  const ui = await settingsUI({
    request: call => {
      if (call.route === 'models/add') {
        pair = {
          id: 'saved',
          name: call.body.name,
          modelPath: call.body.modelPath,
          projectorPath: call.body.projectorPath,
        };
        return Response.json({ profile: pair, models: [pair] });
      }
      if (call.route === 'models/select')
        return Response.json({
          config: { ...savedConfig, modelPath: pair.modelPath, projectorPath: pair.projectorPath },
          modelName: pair.name,
          status: { state: 'stopped', logs: [] },
        });
    },
  });
  await ui.open();
  ui.$('generation-auto').checked = true;
  ui.$('global-instructions').value = 'Unrelated draft';
  // (0.6.790) In the page of a LLM (a file .gguf located is added at once, with no page to fill).
  assert.equal(ui.openLLMPage('current'), true);
  ui.$('llm-name').value = 'Manual name';
  ui.$('model-path').value = '/external/Manual/model.gguf';
  assert.equal(await ui.saveLLM(), true);
  assert.equal(ui.$('model-paths').open, false);
  assert.equal(ui.$('settings').open, true);
  assert.equal(ui.$('llm-name').value, 'Manual name');
  assert.equal(ui.$('global-instructions').value, 'Unrelated draft');
  ui.$('settings-close').onclick();
  assert.equal(ui.$('settings-unsaved').open, true, 'other drafts must still warn');
});
test('a failed local LLM save keeps the editor and does not overwrite the active model', async () => {
  const ui = await settingsUI({
    request: call => (call.route === 'models/add' ? Response.json({ error: 'Bad GGUF' }, { status: 400 }) : undefined),
  });
  await ui.open();
  const path = ui.state.config.modelPath;
  assert.equal(ui.openLLMPage('current'), true);
  ui.$('llm-name').value = 'New';
  ui.$('model-path').value = 'bad';
  assert.equal(await ui.saveLLM(), false);
  assert.equal(ui.state.config.modelPath, path);
  assert.equal(ui.$('model-paths').open, true);
  assert.match(ui.$('llm-error').textContent, /Bad GGUF/);
});

test('a saved profile can be retried if activation fails after its identity changed', async () => {
  let activations = 0,
    ids = [];
  const profile = { id: 'new-id', name: 'Saved name', modelPath: '/new/model.gguf', projectorPath: '' };
  const ui = await settingsUI({
    request: call => {
      if (call.route === 'models/add') {
        ids.push(call.body.id);
        return Response.json({ profile, models: [profile] });
      }
      if (call.route === 'models/select') {
        if (++activations === 1) return Response.json({ error: 'Busy' }, { status: 409 });
        return Response.json({
          config: { ...savedConfig, modelPath: profile.modelPath },
          modelName: profile.name,
          status: { state: 'stopped', logs: [] },
        });
      }
    },
  });
  await ui.open();
  assert.equal(ui.openLLMPage('current'), true);
  ui.$('llm-name').value = profile.name;
  ui.$('model-path').value = profile.modelPath;
  assert.equal(await ui.saveLLM(), false);
  assert.equal(ui.state.config.modelPath, 'saved.gguf');
  // (0.6.657) Saved once: tried again, it is only chosen, never saved a second time.
  assert.equal(await ui.saveLLM(), true);
  assert.deepEqual(ids, [undefined]);
  assert.equal(activations, 2);
  assert.equal(ui.state.config.modelPath, profile.modelPath);
});

test('context counting contains only the selected conversation and typing does not schedule a recount', async () => {
  const ui = await settingsUI();
  ui.$('prompt').value = 'Unsent draft';
  assert.equal(ui.meterOptions.getRequest(), null);
  const sent = { role: 'user', content: 'Already sent' },
    reply = { role: 'assistant', content: 'Already answered' };
  ui.state.messages = [sent, reply];
  ui.state.conversationId = 'selected-conversation';
  const payload = ui.meterOptions.getRequest();
  assert.equal(payload.conversationId, ui.state.conversationId);
  assert.equal(payload.messages.length, 3);
  assert.equal(payload.messages[1].content, 'Already sent');
  assert.equal(payload.messages[2].content, 'Already answered');
  assert.ok(!JSON.stringify(payload).includes('Unsent draft'));
  const scheduled = ui.meterSchedules();
  ui.$('prompt').oninput();
  assert.equal(ui.meterSchedules(), scheduled);
});

test('removing an active LLM refreshes selectors without losing conversations or unrelated drafts', async () => {
  const profile = { id: 'active', name: 'Active', modelPath: 'saved.gguf', projectorPath: '' },
    empty = { ...savedConfig, modelPath: '', projectorPath: '' };
  const ui = await settingsUI({
    request: call => {
      if (call.route === 'models') return Response.json({ models: [profile], detected: [profile], errors: [] });
      if (call.route === 'models/remove') {
        assert.equal(call.body.id, profile.id);
        return Response.json({
          models: [],
          detected: [],
          errors: [],
          config: empty,
          modelName: '',
          status: { state: 'stopped', logs: [] },
        });
      }
    },
  });
  await ui.open();
  ui.state.messages = [{ role: 'user', content: 'Keep this' }];
  ui.$('global-instructions').value = 'Keep this draft';
  await ui.removeLLM();
  assert.equal(ui.state.config.modelPath, '');
  assert.equal(ui.state.models.length, 0);
  assert.equal(ui.$('detected-model').value, '');
  assert.equal(ui.$('remove-llm').disabled, true);
  assert.equal(ui.$('model-path').value, '');
  assert.equal(ui.state.messages[0].content, 'Keep this');
  assert.equal(ui.$('global-instructions').value, 'Keep this draft');
  ui.$('settings-close').onclick();
  assert.equal(ui.$('settings-unsaved').open, true);
});

test('removal is blocked while working and confirmation cancellation preserves the model', async () => {
  const profile = { id: 'active', name: 'Active', modelPath: 'saved.gguf', projectorPath: '' };
  const ui = await settingsUI({
    confirm: () => false,
    request: call =>
      call.route === 'models' ? Response.json({ models: [profile], detected: [], errors: [] }) : undefined,
  });
  await ui.open();
  ui.state.generating = true;
  ui.updateControls();
  assert.equal(ui.$('remove-llm').disabled, true);
  await ui.removeLLM();
  ui.state.generating = false;
  ui.updateControls();
  assert.equal(ui.$('remove-llm').disabled, false);
  await ui.removeLLM();
  assert.equal(
    ui.calls.some(call => call.route === 'models/remove'),
    false,
  );
  assert.equal(ui.state.models.length, 1);
});

test('a rejected removal preserves the selected profile and its edited paths', async () => {
  const profile = { id: 'active', name: 'Active', modelPath: 'saved.gguf', projectorPath: '' };
  const ui = await settingsUI({
    request: call =>
      call.route === 'models'
        ? Response.json({ models: [profile], detected: [], errors: [] })
        : call.route === 'models/remove'
          ? Response.json({ error: 'Busy' }, { status: 409 })
          : undefined,
  });
  await ui.open();
  ui.$('llm-name').value = 'Unsaved name';
  await ui.removeLLM();
  assert.equal(ui.state.models.length, 1);
  assert.equal(ui.state.config.modelPath, 'saved.gguf');
  assert.equal(ui.$('llm-name').value, 'Unsaved name');
  assert.equal(ui.$('remove-llm').disabled, false);
});

test('(0.6.657) the memory of a LLM set in its page is saved for it alone; the one in use to its engine', async () => {
  const active = { id: 'a'.repeat(64), name: 'Active', modelPath: 'saved.gguf', projectorPath: '' },
    other = { id: 'b'.repeat(64), name: 'Other', modelPath: 'other.gguf', projectorPath: '' };
  const ui = await settingsUI({
    request: call =>
      call.route === 'models'
        ? Response.json({
            models: [active, other],
            detected: [],
            errors: [],
            active: active.id,
            settings: {
              [active.id]: { contextSize: 16384, maxOutputTokens: 8192, gpuLayers: 0 },
              [other.id]: { contextSize: 8192, maxOutputTokens: 4096, gpuLayers: 999 },
            },
            facts: {},
          })
        : undefined,
  });
  await ui.open();
  // The page of the other one opened: the LLM of the chat stays.
  assert.equal(ui.openLLMPage(other.id), true);
  assert.equal(ui.$('detected-model').value, active.id);
  // Its memory changed in its page (the controls of this test say 4 K and 2 K).
  ui.$('context-size').listeners.input[0]();
  ui.$('settings-close').onclick();
  assert.equal(ui.$('settings-unsaved').open, true, 'a memory changed is something to save');
  ui.$('settings-unsaved').close();
  await ui.saveConfiguration();
  const saved = ui.calls.find(call => call.route === 'settings').body;
  assert.deepEqual(saved.llms, { [other.id]: { contextSize: 4096, maxOutputTokens: 2048, gpuLayers: 999 } });
  // The one in use keeps its own, sent to its engine.
  assert.deepEqual(
    [saved.config.contextSize, saved.config.maxOutputTokens, saved.config.gpuLayers],
    [16384, 8192, 0],
  );
  assert.equal(ui.calls.some(call => call.route === 'models/select'), false);
});

test('saving an older conversation never moves it ahead of a newer creation', async () => {
  const old = { id: 'old', title: 'Old', createdAt: '2026-11-07', updatedAt: '2026-11-07' },
    recent = { id: 'new', title: 'New', createdAt: '2026-11-08', updatedAt: '2026-11-08' };
  const ui = await settingsUI({
    request: call =>
      call.route === 'history/save' ? Response.json({ conversation: { ...old, updatedAt: '2026-11-09' } }) : undefined,
  });
  ui.state.conversationId = old.id;
  ui.state.historyItems = [recent, old];
  ui.state.messages = [{ role: 'user', content: 'Existing message' }];
  assert.equal(await ui.persistConversation(), true);
  assert.equal(ui.state.historyItems[0].id, recent.id);
  assert.equal(ui.state.historyItems[1].id, old.id);
});

test('the miniature of a work over leaves with its conversation when the history is cleared (0.6.87)', async () => {
  // Over in the conversation shown, the Paramètres open: « Effacer l'historique » left its « Prise
  // prête », whose click could not read the conversation any more.
  const shown = '22222222-2222-4222-8222-222222222222',
    forgotten = [],
    miniature = {
      element: null,
      work: { conversationId: shown, title: 'Un phare' },
      running: false,
      begin() {},
      end() {},
      take() {},
      place() {},
      answer() {},
      forget() {
        forgotten.push(this.work?.conversationId);
        this.work = null;
      },
    };
  const ui = await settingsUI({
    miniature,
    request: async call => (call.route === 'history/clear' ? Response.json({ removed: 1 }) : null),
  });
  Object.assign(ui.state, { conversationId: shown, historyItems: [{ id: shown, title: 'Un phare' }], messages: [{ role: 'user', content: 'Un phare' }] });
  // In the Paramètres, where the history is cleared: its conversation is not seen, the miniature stays.
  ui.$('settings').open = true;
  await ui.clearHistory();
  assert.deepEqual(forgotten, [shown]);
  assert.equal(ui.calls.some(call => call.route === 'history/clear'), true);
  // One still running is kept (deleting is refused during a work; the page never asks it then).
  miniature.work = { conversationId: shown };
  miniature.running = true;
  await ui.clearHistory();
  assert.deepEqual(forgotten, [shown]);
});
