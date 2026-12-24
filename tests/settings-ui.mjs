import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { setupSettingsGuard } from '../public/settings-guard.mjs';
import { setupSettingsAutosave, watchSettingsFields } from '../public/settings-autosave.mjs';
import { DICTATING } from '../public/dictation.mjs';
import { whereLine } from '../public/dictation-settings.mjs';
import { HELD_WORDS } from '../public/creation-mots.mjs';
import { etatDeLEnvoi } from '../public/chat/envoi.mjs';
import { seraitPerdu } from '../public/fenetre/depart.mjs';
import { suivreLaCarteOccupee } from '../public/chat/carte-occupee.mjs';
import { suivreLeDossierDesModeles } from '../public/dossier-modeles.mjs';
import * as sessionCopies from '../public/session-copies.mjs';
import * as transcript from '../public/transcript.mjs';
import * as llmLines from '../public/llm-lines.mjs';
import * as llamaVersions from '../public/parametres/llama.mjs';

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
  demander = async () => true,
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
        // (0.6.802) Its attributes are kept: a button greyed says so (aria-disabled) and why (its bubble).
        attributes: {},
        setAttribute(name, value) {
          this.attributes[name] = String(value);
        },
        getAttribute(name) {
          return this.attributes[name] ?? null;
        },
        removeAttribute(name) {
          delete this.attributes[name];
        },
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
    // The sub-page each tab of the settings shows (settings-pages.mjs).
    subPages = {},
    // La température que montre la page d'un LLM.
    temperature = { choisie: 'auto', setValues({ temperature }) { this.choisie = temperature ?? 'auto'; }, values() { return { temperature: this.choisie }; }, retablir() { this.choisie = 'auto'; } },
    windowListeners = {};
  let workflowOptions,
    meterOptions,
    // (La carte restée prise, telle que la page l'a dite la dernière fois au fil.)
    carte = [false],
    meterSchedules = 0;
  const workflowsUI = {
    refresh: options => {
      refreshes.push(options);
      return refresh(options);
    },
    saved,
    cancelSettings() {},
    setBusy() {},
    modelsFolderMissing() {},
    // What the fields of Génération hold (a test changes `generationFields` as a switch or a folder would).
    values: () => ({ ...generationFields }),
    reset() {},
  };
  const generationFields = { ...savedGeneration };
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
    setupProjectNavigation: () => ({ render() {}, sync() {}, refresh: async () => {}, takesChanged() {} }),
    // (0.6.474) The words of the card held, in the Chat as in the Studio.
    HELD_WORDS,
    seraitPerdu,
    // La file des créations du serveur (studio/file.mjs, studio/lancer.mjs) : rien n'y attend ici.
    fileDesCreations: () => ({ ecouter: () => () => {}, suivre: async () => {}, elements: () => [], attendent: () => [], enCours: () => null }),
    parLaFile: () => ({ run: async () => ({ record: null }), inconnue: () => null }),
    blocDeLaFile: () => ({}),
    // (22/12) La boule et le petit chat (chat/petit.mjs), ce qui vit et les icônes : rien de ces essais.
    petitChat: () => ({ boule: $('agent-open'), dire() {}, titre() {}, poser() {}, ouvrir() {} }),
    icone: nom => ({ nom }),
    vif: nom => ({ nom }),
    avancer() {},
    pillView: () => ({ state: 'rest', text: '', fraction: null }),
    lookedWords: () => '',
    // (0.6.811) What was looked at, on the screen now or no longer: nothing is looked at here.
    lookedBubble: () => '',
    lookedOnScreen: () => false,
    lookedSent: (looked, now, studioScreen = null) => ({ screen: studioScreen, before: null }),
    sameLook: (a, b) => a === b,
    markTakes: body => body,
    takeMark: () => '',
    DONE_MS: 1000,
    // (22/12) La mise à jour (fenetre/mise-a-jour.mjs) : ses propres essais, tests/mise-a-jour.mjs.
    setupMiseAJour: () => ({ chercher: async () => {}, ouverts() {}, reprendre: async () => {}, annoncee: () => false, redemarre() {}, installeeDite: async () => {}, revenue() {} }),
    outputActions: () => () => null,
    // (0.6.906) What the microphone of the bar holds, put by the tiles' own piece (take-tile.mjs).
    put: (parent, elements) => parent.replaceChildren(...elements),
    setupAssets: () => ({ setBusy() {}, pause() {}, hasDraft: () => false, quitterLaMaquette() {}, maquettesChangees() {}, dire() {} }),
    maquettesDuChat: () => ({ versions: { ecouter() {} } }),
    setupStudio: () => ({ open: async () => {}, render() {}, busy: () => false, fileChanged() {}, letGo() {}, watch() {}, busyChanged() {} }),
    demander,
    setupSettingsSearch: () => ({ reset() {}, refresh() {} }),
    setupHelpTips: () => ({ hide() {}, refresh() {} }),
    // (22/12) Un nom coupé se lit dans sa bulle.
    wholeWhenCut() {},
    setupGlassSelects() {},
    // (0.6.783) The links that leave Moodix (external-links.mjs): nothing of these tests.
    setupExternalLinks() {},
    setupChemins() {},
    vignette: image => image,
    setupModelChoice: () => ({ render() {}, refresh: async () => {} }),
    // (20/12) The chapters of the conversation (chat/chapitres.mjs): nothing of these tests.
    chapitres: ({ node }) => ({ element: node('nav', 'chat-chapters') }),
    filLeger() {},
    suivreLaCarteOccupee,
    suivreLeDossierDesModeles,
    // (20/12) The work plan of the model (chat/plan.mjs): nothing of these tests.
    panneauDuPlan: () => ({ element: $('chat-plan'), montrer() {}, retirer() {}, suivre() {} }),
    // Ce que Moodix demande dans le fil (chat/demandes/) : la carte restée prise seulement, comme la page la dit.
    demandesDuChat: () => ({ enCours: () => null, question: () => null, accord() {}, suivre() {}, debloquer() {}, bloquee: () => false, carte: (...dit) => (carte = dit) }),
    blocageDit: () => ({}),
    // Remettre les fichiers d'une réponse (chat/remettre.mjs) : rien de ces essais.
    remisesDuChat: () => ({ regarder() {}, suivre() {}, suit() {}, repond() {}, relire() {} }),
    estUneNote: () => false,
    pasParti: () => null,
    // (21/12) The messages written during an answer, waiting (chat/attente.mjs): nothing of these tests.
    messagesEnAttente: () => ({ charger: async () => {}, ajouter() {}, partis: () => [], tousPartis: () => [], de: () => [], suivre() {} }),
    texteEnAttente: () => '',
    // (21/12) The sub-agents: their lines and their view (chat/sous-agents.mjs, chat/vue-sous-agent.mjs): nothing of these tests.
    // (24/12) Les programmes que l'agent laisse tourner (chat/programmes.mjs) : aucun ne tourne.
    bandeDuChat: () => ({ source: () => () => {} }),
    programmesDuChat: () => ({ brancher() {}, suivre() {}, relire: async () => {}, laisserPartir: async () => true }),
    registreDesSousAgents: () => ({ brancher() {}, suivre() {}, enFond: () => false, annonce() {}, message() {}, depuisLesAppels() {}, relire: async () => {} }),
    vueSousAgent: () => ({ ouverte: () => false, suivre() {}, peindre() {}, touche: () => false, arreter: () => false }),
    estUnSousAgent: () => false,
    lecturesDuChat: () => ({ brancher() {}, relire: async () => {}, toutRelire() {}, deLAppel: () => null }),
    estUneLecture: () => false,
    quiDemande: () => '',
    setupWorkspace: () => ({ lire: async () => {}, vue: () => null, fermer() {} }),
    // (21/12) Les Autorisations de Moodix AI (autorisations.mjs) : rien de ces essais.
    setupAutorisations: () => ({ peindre() {}, mode: () => 'agent', menu: () => null, fermer() {} }),
    // (21/12) The tabs of the bar of the window (fenetre/barre.mjs): nothing of these tests.
    setupTabs: () => ({ sync() {}, ecrit() {}, relire() {}, reprendre: () => false, retiree() {}, suivre() {}, statut() {} }),
    setupRemoteModels: () => ({
      load: async () => ({}),
      rows: () => [],
      dirty: () => false,
      save: async () => true,
      select: async () => true,
      lock() {},
    }),
    setupCitedTakes: () => ({ show() {}, forget() {} }),
    // Les créations du Chat (chat/creations/) : rien de ces essais.
    prisesDuFil: () => () => {},
    gestesDesPrises: () => () => {},
    creationsDuChat: () => ({ suit: () => false, recu: () => false, finir() {} }),
    filmsDuChat: () => ({ relire: () => false, aSaPrise: () => false, tient: () => false, suivre() {} }),
    retourALOnglet: () => ({ garder() {}, reprendre: async () => false }),
    setupLibrary: () => ({
      show: async () => {},
      refresh: async () => {},
      render() {},
      filter: () => ({ project: 'all' }),
    }),
    setupSettingsTabs: () => ({ select() {}, matches() {}, mark() {}, opened() {}, current: () => 'ai' }),
    // (0.6.650) The sub-pages and the amount of the cloud.
    setupSettingsPages: () => ({
      open(tab, page) {
        subPages[tab] = page || '';
      },
      reset() {},
      page: tab => subPages[tab] || '',
    }),
    cloudAmount: async () => '0,00 $',
    // (0.6.685) Paramètres › Cloud, its accounts.
    setupCloudSettings: () => ({ load: async () => {}, amount: async () => '0,00 $', render() {}, shown() {} }),
    // (0.6.663) The computer, live: never measured here.
    setupComputerLive: () => ({ open: async () => {}, close() {}, running: false }),
    setupInterfaceSettings: () => ({ load() {}, dirty: () => false, save: async () => {}, revert() {} }),
    // The dictation (0.6.452): no microphone here, and its settings keep nothing of their own.
    DICTATING,
    etatDeLEnvoi,
    whereLine,
    setupDictation: () => ({ adopt() {}, watch() {}, busy: () => false }),
    setupDictationSettings: () => ({
      load: async () => {},
      draft: () => null,
      dirty: () => false,
      save: async () => {},
      revert() {},
      close() {},
    }),
    // Application › Cartes graphiques: no card here, nothing kept of its own (tests/graphics-cards.mjs).
    setupGraphicsCards: () => ({ load() {}, show() {}, dirty: () => false, save: async () => null, revert() {} }),
    namedCards: () => [],
    generationPlace: () => 'local',
    // (0.6.800) The settings save themselves: the real queue and the real watch of their fields.
    setupSettingsGuard,
    setupSettingsAutosave,
    watchSettingsFields,
    setupCopy() {},
    // (23/12) The welcome, the references and the errors are set up before the startup of the page, no longer after it:
    // nothing of these tests.
    setupPromptExamples: () => ({ refresh() {} }),
    MutationObserver: class {
      observe() {}
    },
    setupFond: () => null,
    refreshLight: async () => undefined,
    setupReferencePicker() {},
    setupReferencePeek() {},
    setupUnexpectedErrors() {},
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
    setupModelCopies: () => ({ load: async () => {} }),
    // (24/12) La version de llama.cpp (parametres/llama.mjs).
    ...llamaVersions,
    setupCoquille: ({ $ }) => ({ montrer: () => $('settings').showModal() }),
    setupTokenControls: () => ({ setValues() {}, values: () => ({ contextSize: 4096, maxOutputTokens: 2048 }) }),
    setupComputeControls: () => ({
      setValues(config) {
        $('compute-mode').value = String(config.gpuLayers);
      },
      values: () => ({ gpuLayers: 999 }),
    }),
    setupTemperatureControl: () => temperature,
    setupNativeWorkflows: options => {
      workflowOptions = options;
      return workflowsUI;
    },
    document: {
      getElementById: $,
      querySelectorAll: selector => (selector === 'button,input,textarea,select' ? [...nodes.values()] : []),
      documentElement: { dataset: {} },
      body: { dataset: {} },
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
      // (0.6.800) One part at a time: the server answers with the rest as it holds it.
      if (call.route === 'settings')
        return Response.json({
          config: call.body.config ?? context.app.state.config,
          instructions: call.body.instructions ?? context.app.state.globalInstructions ?? '',
          generation: call.body.generation ?? savedGeneration,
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
      '\nthis.app = { state, tokenKnown, openSettings, keepSetting, keepLLMMemory, settingsAutosave, settingsKept,' +
      ' requestSettingsClose, changePreferences, persistConversation, saveBeforeLeaving, refreshHistory, updateControls,' +
      ' refreshStatus, checkComponents, applyModelLibrary, addLLM, chooseLLM, removeLLM, modelDraft,' +
      ' modelEditorDirty, chooseDetectedModel, openLLMPage, openAccountPage, clearHistory, shutdownApplication, restartApplication, refreshTrash };',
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
    carte: () => carte,
    generationFields,
    page: context.document,
    async open() {
      context.app.openSettings();
      await tick();
    },
    /** A field changed then left, as the browser says it (`change`); awaited until what it asked is kept or refused. */
    async leave(id, value) {
      if (value !== undefined) $(id).value = value;
      // (0.6.802) The path of the engine is no longer typed: « Localiser le mien » writes it and keeps it (app.js,
      // the buttons `data-file-kind`).
      if (id === 'engine-path') void context.app.keepSetting('engine');
      for (const listener of $(id).listeners.change || []) listener({ target: $(id) });
      await tick();
      await context.app.settingsAutosave.flush();
    },
    /** Entrée in a field. */
    async enter(id) {
      let prevented = false;
      for (const listener of $(id).listeners.keydown || [])
        listener({ key: 'Enter', target: $(id), preventDefault: () => (prevented = true) });
      await tick();
      await context.app.settingsAutosave.flush();
      return prevented;
    },
    /** What was sent to POST /api/settings, in order. */
    kept: () => calls.filter(call => call.route === 'settings').map(call => call.body),
    temperature,
  };
}

test('« Envoyer » grisé dit ce qui le retient, dans sa bulle ; libre ou vide, il dit ce qu’il fait', async () => {
  const ui = await settingsUI(),
    bulle = () => (ui.updateControls(), [ui.$('send').disabled, ui.$('send').dataset.tip]);
  ui.$('prompt').value = 'Un renard';
  assert.deepEqual(bulle(), [false, 'Envoyer (Entrée)']);
  for (const [retient, dit] of [
    [{ connected: false }, 'Connexion interrompue'],
    [{ loadingHistory: true }, 'Attendez la fin de l’opération en cours.'],
    [{ status: { ...ui.state.status, state: 'stopping' } }, 'Arrêt en cours…'],
    // Le modèle répond pour un autre onglet.
    [{ status: { ...ui.state.status, busy: true } }, 'Attendez la fin de la réponse en cours.'],
    [{ status: { ...ui.state.status, toolJob: { id: 'j', blocked: true } } }, HELD_WORDS],
  ]) {
    const avant = Object.fromEntries(Object.keys(retient).map(nom => [nom, ui.state[nom]]));
    Object.assign(ui.state, retient);
    assert.deepEqual(bulle(), [true, dit]);
    Object.assign(ui.state, avant);
  }
  ui.$('prompt').value = '';
  assert.deepEqual(bulle(), [true, 'Envoyer (Entrée)']);
});

test('the button that stops says what it stops: the answer of Moodix, a message that waits (0.6.180)', async () => {
  // (Audit of 21/11, B4: « Interrompre la réponse » stopped a take of the Bobine too, where the Studio says « Arrêter la génération ».)
  // (22/12) A creation of the card is stopped by the cross of its frame, in the thread: this button stops the answer.
  const ui = await settingsUI();
  const says = () => ui.$('cancel').title;
  ui.state.generating = true;
  ui.updateControls();
  assert.equal(says(), 'Interrompre la réponse');
  ui.state.status = { ...ui.state.status, toolJob: { id: 'j', state: 'running' } };
  ui.updateControls();
  assert.deepEqual([says(), ui.$('cancel').hidden], ['Interrompre la réponse', true]);
  // (21/12) The model awaited by the turn of the conversation shown (the registry of turns), not by another one's.
  ui.state.conversationId = 'c1';
  ui.state.turns.set('c2', { waitingForModel: true });
  ui.updateControls();
  assert.equal(says(), 'Interrompre la réponse');
  ui.state.turns.set('c1', { waitingForModel: true });
  ui.updateControls();
  assert.equal(says(), 'Annuler le message en attente');
});

test('(22/12) a creation of another conversation, or of this one, holds nothing in the box: nothing is said of it there', async () => {
  // (Étude du 27/11, défaut 6, then: « 40 % » and a ■ that stopped a generation of elsewhere.) The server gives the card
  // to each in turn: the box is free, the creation says where it is in its own frame.
  const SHOWN = 'a1111111-1111-4111-8111-111111111111',
    OTHER = 'e5555555-5555-4555-8555-555555555555';
  const ui = await settingsUI(),
    line = ui.$('compose-state');
  Object.assign(ui.state, { conversationId: SHOWN, historyItems: [{ id: OTHER, title: 'Le pêcheur à l’aube' }] });
  ui.$('prompt').value = 'Et un chat roux ?';
  ui.state.status = {
    ...ui.state.status,
    toolJob: { id: 'j', state: 'running', fraction: 0.4, conversationId: OTHER, studio: true },
  };
  for (const conversationId of [SHOWN, OTHER]) {
    ui.state.conversationId = conversationId;
    ui.updateControls();
    assert.deepEqual([line.textContent, ui.$('cancel').hidden], ['', true]);
    assert.deepEqual([ui.$('send').hidden, ui.$('send').disabled, ui.$('send').dataset.tip], [false, false, 'Envoyer (Entrée)']);
  }
});

test('la carte restée prise : le fil le dit, avec les mots du Studio ; Envoyer grisé dit pourquoi', async () => {
  const ui = await settingsUI(),
    line = ui.$('compose-state');
  ui.state.status = {
    ...ui.state.status,
    toolJob: { id: 'j', state: 'error', blocked: true, conversationId: 'e5555555-5555-4555-8555-555555555555' },
  };
  ui.updateControls();
  assert.deepEqual([ui.carte()[0], ui.carte()[1].dit, typeof ui.carte()[1].liberer], [true, HELD_WORDS, 'function']);
  assert.deepEqual([ui.$('send').hidden, ui.$('send').disabled, ui.$('send').dataset.tip], [false, true, HELD_WORDS]);
  assert.equal(line.textContent, '');
  // Rendue : plus rien.
  ui.state.status = { ...ui.state.status, toolJob: null };
  ui.updateControls();
  assert.deepEqual([ui.carte()[0], line.textContent, ui.$('send').dataset.tip], [false, '', 'Envoyer (Entrée)']);
});

test('des agents en fond occupent le modèle : envoyer, et fermer Moodix, restent possibles ; occupé pour une autre fenêtre, non', async () => {
  let enFond = false;
  const registre = { brancher() {}, suivre() {}, enFond: () => enFond, annonce() {}, message() {}, depuisLesAppels() {}, relire: async () => {} },
    ui = await settingsUI({ pieces: { registreDesSousAgents: () => registre } });
  ui.$('prompt').value = 'C’est quoi, le HT ?';
  ui.state.status = { ...ui.state.status, busy: true };
  ui.updateControls();
  assert.deepEqual([ui.$('send').disabled, ui.$('shutdown-app').disabled, ui.$('restart-app').disabled], [true, true, true]);
  enFond = true;
  ui.updateControls();
  assert.deepEqual([ui.$('send').disabled, ui.$('shutdown-app').disabled, ui.$('restart-app').disabled], [false, false, false]);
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
  assert.equal(ui.$('config-fields').disabled, true);
  // (0.6.800) Nothing is in hand before the settings are read: a field left meanwhile keeps nothing.
  await ui.leave('global-instructions', 'Typed before the settings were read');
  assert.deepEqual(ui.kept(), []);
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
  // Never read: still locked, and nothing of what the fields show is kept over what Moodix holds.
  for (const id of ['config-fields', 'global-instructions']) assert.equal(ui.$(id).disabled, true, id);
  // (0.6.802) The group of the engine is no longer locked as a whole: « Localiser le mien » says what it waits for.
  assert.equal(ui.$('engine-fields').disabled, false);
  assert.deepEqual(
    [ui.$('engine-locate').getAttribute('aria-disabled'), ui.$('engine-locate').dataset.tip],
    ['true', 'Les réglages se chargent.'],
  );
  await ui.leave('global-instructions', 'Typed over settings never read');
  await ui.leave('engine-path', 'D:/llama/llama-server.exe');
  await ui.leave('generation-vae-root', 'D:/VAE');
  await ui.settingsAutosave.flush();
  assert.deepEqual(ui.kept(), []);
});

test('(0.6.800) a field of text is kept once it is left, never at each key; and what the server keeps is shown', async () => {
  const ui = await settingsUI({
    request: call =>
      call.route === 'settings'
        ? Response.json({
            config: savedConfig,
            instructions: call.body.instructions.trim(),
            generation: savedGeneration,
            workflows: [],
          })
        : undefined,
  });
  await ui.open();
  const field = ui.$('global-instructions');
  // Typed, key after key: nothing leaves the page.
  for (const text of ['S', 'So', 'Soyez bref.  ']) {
    field.value = text;
    field.oninput?.({ target: field });
    for (const listener of field.listeners.input || []) listener({ target: field });
  }
  await tick();
  assert.deepEqual(ui.kept(), []);
  // Left: kept, that part alone (the server leaves the rest as it is), and nothing is said of it.
  await ui.leave('global-instructions');
  assert.deepEqual(ui.kept(), [{ instructions: 'Soyez bref.  ' }]);
  assert.equal(field.value, 'Soyez bref.');
  assert.equal(ui.state.globalInstructions, 'Soyez bref.');
  assert.equal(ui.$('config-error').hidden, true);
  assert.equal(ui.$('settings').open, true);
  // Left again unchanged: nothing more to keep.
  await ui.leave('global-instructions');
  assert.equal(ui.kept().length, 1);
});

test('(0.6.800) Entrée in a field keeps it; back to what is kept, nothing is sent', async () => {
  // (0.6.802) A folder of Génération: the path of the engine is no longer typed (« Localiser le mien » chooses it).
  const ui = await settingsUI(),
    id = 'generation-upscale-root';
  await ui.open();
  ui.generationFields[id] = 'D:/modèles/upscale';
  // Entrée is the field's own: it never submits the form of the settings.
  assert.equal(await ui.enter(id), true);
  assert.equal(ui.kept().length, 1);
  assert.equal(ui.kept()[0].generation[id], 'D:/modèles/upscale');
  ui.generationFields[id] = 'draft';
  ui.generationFields[id] = 'D:/modèles/upscale';
  await ui.leave(id);
  assert.equal(ui.kept().length, 1);
  // The path of the engine has no field to leave any more: nothing listens to it.
  assert.deepEqual(Object.keys(ui.$('engine-path').listeners), []);
});

test('(0.6.800) the settings reopened while a setting is still being kept are read once it is kept, never before', async () => {
  const pending = deferred();
  let kept = '';
  const ui = await settingsUI({
    request: call =>
      call.route === 'settings'
        ? pending.promise
        : call.route === 'bootstrap'
          ? Response.json({ config: savedConfig, instructions: kept, preferences: { saveHistory: true } })
          : undefined,
  });
  const reads = () => ui.calls.filter(call => call.route === 'bootstrap').length;
  await ui.open();
  ui.$('global-instructions').value = 'Soyez bref.';
  ui.$('global-instructions').listeners.change[0]();
  await tick();
  ui.$('settings').close();
  await ui.open();
  // Read before, they would show what the save is about to replace.
  assert.equal(reads(), 1);
  kept = 'Soyez bref.';
  pending.resolve(
    Response.json({ config: savedConfig, instructions: kept, generation: savedGeneration, workflows: [] }),
  );
  await tick();
  await tick();
  assert.equal(reads(), 2);
  assert.equal(ui.$('settings').open, true);
  assert.equal(ui.$('global-instructions').value, 'Soyez bref.');
  assert.equal(ui.state.settingsReady, true);
});

test('(0.6.800) a save refused once the settings are closed is said in the notice of the page', async () => {
  const pending = deferred();
  const ui = await settingsUI({ request: call => (call.route === 'settings' ? pending.promise : undefined) });
  await ui.open();
  ui.$('global-instructions').value = 'Soyez bref.';
  ui.$('global-instructions').listeners.change[0]();
  await tick();
  ui.$('settings').close();
  pending.resolve(Response.json({ error: 'Attendez la fin de l’opération en cours.' }, { status: 409 }));
  await ui.settingsAutosave.flush();
  assert.equal(ui.$('notice-text').textContent, 'Attendez la fin de l’opération en cours.');
  assert.equal(ui.$('notice').hidden, false);
  assert.equal(ui.$('config-error').hidden, true);
  // And the field is back to what Moodix holds.
  assert.equal(ui.$('global-instructions').value, '');
});

test('(0.6.800) a folder of Génération is kept once left, by the settings result, without a second read', async () => {
  let result;
  const ui = await settingsUI({
    saved: saved => {
      assert.ok(saved, 'saved settings response is required');
      result = saved;
    },
  });
  await ui.open();
  ui.generationFields.vaeRoot = 'D:/VAE';
  await ui.leave('generation-vae-root', 'D:/VAE');
  await ui.settingsAutosave.flush();
  // Its part alone: the LLM, its engine and the consignes are left as they are. (22/12) And that folder alone: another one,
  // changed in another window, stays what it became there.
  assert.deepEqual(ui.kept(), [{ generation: { vaeRoot: 'D:/VAE' } }]);
  assert.equal(result.config.modelPath, 'saved.gguf');
  assert.equal(ui.$('settings').open, true);
  assert.equal(ui.$('config-error').hidden, true);
});

test('(0.6.800) every folder of Génération keeps itself, one save for one change', async () => {
  // (21/12) Ce que Moodix AI lance seul a quitté Génération pour les Autorisations de Moodix AI.
  const folders = [
      'generation-models-dir',
      'native-convert-root',
      'generation-vae-root',
      'generation-lora-root',
      'generation-text-encoder-root',
      'generation-tokenizer-root',
      'generation-upscale-root',
      'generation-latent-upscale-root',
    ];
  const ui = await settingsUI();
  await ui.open();
  let sent = 0;
  for (const id of folders) {
    // Typed: nothing. Left: kept. Left again as it is: nothing more.
    ui.generationFields[id] = 'D:/dossier de ' + id;
    await tick();
    assert.equal(ui.kept().length, sent, id);
    await ui.leave(id);
    assert.equal(ui.kept().length, ++sent, id);
    assert.deepEqual(Object.keys(ui.kept().at(-1)), ['generation'], id);
    assert.equal(ui.kept().at(-1).generation[id], 'D:/dossier de ' + id, id);
    await ui.leave(id);
    assert.equal(ui.kept().length, sent, id);
    // « Détecter » writes its field itself: kept once it did.
    ui.generationFields[id] = 'D:/trouvé pour ' + id;
    ui.$(id + '-detect').listeners.click[0]();
    await tick();
    await ui.settingsAutosave.flush();
    assert.equal(ui.kept().length, ++sent, id + ' detected');
  }
});

test('(0.6.800) a setting refused is said and goes back to what is kept: Génération as the server holds it', async () => {
  const shown = [];
  const ui = await settingsUI({
    saved: saved => shown.push(saved.generation),
    request: call =>
      call.route === 'settings'
        ? Response.json({ error: 'Attendez la fin de l’opération en cours.' }, { status: 409 })
        : undefined,
  });
  await ui.open();
  ui.state.generation = { ...savedGeneration };
  ui.generationFields.vaeRoot = 'D:/VAE';
  await ui.leave('generation-vae-root', 'D:/VAE');
  await ui.settingsAutosave.flush();
  assert.equal(ui.$('config-error').hidden, false);
  assert.equal(ui.$('config-error').textContent, 'Attendez la fin de l’opération en cours.');
  // Its fields drawn again from what Moodix holds (native-workflow-ui.mjs, saved).
  assert.deepEqual(shown, [savedGeneration]);
  // The notice leaves when the next setting is kept.
  ui.context.fetch = async () =>
    Response.json({ config: savedConfig, instructions: 'Bref.', generation: savedGeneration, workflows: [] });
  await ui.leave('global-instructions', 'Bref.');
  assert.equal(ui.$('config-error').hidden, true);
});

test('a generation settings operation locks the model fields and the engine start; what it wrote is kept once over', async () => {
  const ui = await settingsUI();
  await ui.open();
  assert.equal(typeof ui.workflowOptions.onSettingsBusyChange, 'function');
  ui.workflowOptions.onSettingsBusyChange(true);
  assert.equal(ui.$('config-fields').disabled, true);
  assert.deepEqual(
    [ui.$('engine-locate').getAttribute('aria-disabled'), ui.$('engine-locate').dataset.tip],
    ['true', 'Une autre opération est en cours. Attendez un instant.'],
  );
  // (« Détecter » looks for a folder: its field is written when it is over.)
  ui.generationFields.modelRoot = 'D:/models';
  await tick();
  assert.deepEqual(ui.kept(), []);
  ui.workflowOptions.onSettingsBusyChange(false);
  assert.equal(ui.$('config-fields').disabled, false);
  await ui.settingsAutosave.flush();
  assert.deepEqual(ui.kept(), [{ generation: { modelRoot: 'D:/models' } }]);
});

test('(0.6.800) during a creation or an answer, what cannot be kept is greyed, and its line says why', async () => {
  const ui = await settingsUI();
  await ui.open();
  // The lines of two settings the page of the models leaves free (native-workflow-ui.mjs, setBusy).
  const lines = Object.fromEntries(
    ['generation-tokenizer-root', 'generation-models-dir'].map(id => {
      const own = 'Les tokenizers que Moodix lit.',
        line = { dataset: id === 'generation-tokenizer-root' ? { tip: own } : {} };
      ui.$(id).closest = () => line;
      return [id, line];
    }),
  );
  const held = () =>
    ['generation-tokenizer-root', 'generation-models-dir', 'generation-models-dir-browse', 'global-instructions'].map(id =>
      Boolean(ui.$(id).disabled),
    );
  ui.updateControls();
  assert.deepEqual(held(), [false, false, false, false]);
  // A creation runs on the card.
  ui.state.status = { ...ui.state.status, toolJob: { id: 'j', state: 'running' } };
  ui.updateControls();
  assert.deepEqual(held(), [true, true, true, true]);
  for (const line of Object.values(lines)) assert.equal(line.dataset.tip, 'Attendez la fin de la création en cours.');
  // Moodix AI answers.
  ui.state.status = { ...ui.state.status, toolJob: null };
  ui.state.generating = true;
  ui.updateControls();
  assert.deepEqual(held(), [true, true, true, true]);
  for (const line of Object.values(lines)) assert.equal(line.dataset.tip, 'Attendez la fin de la réponse en cours.');
  // Over: free again, and each line says its own bubble again (or none).
  ui.state.generating = false;
  ui.updateControls();
  assert.deepEqual(held(), [false, false, false, false]);
  assert.equal(lines['generation-tokenizer-root'].dataset.tip, 'Les tokenizers que Moodix lit.');
  assert.equal('tip' in lines['generation-models-dir'].dataset, false);
  assert.equal('idleTip' in lines['generation-tokenizer-root'].dataset, false);
});

test('a field refused is said with its reason and goes back to what is kept; engine polling keeps the reason', async () => {
  // (The model started from another tab meanwhile: its engine cannot change under it.)
  const reason = 'Arrêtez le modèle avant de modifier ses réglages.';
  const ui = await settingsUI({
    request: call =>
      call.route === 'settings'
        ? Response.json({ error: reason }, { status: 409 })
        : call.route === 'status'
          ? Response.json({ state: 'error', error: 'Previous engine error', logs: [] })
          : undefined,
  });
  await ui.open();
  await ui.leave('engine-path', 'D:/llama/llama-server.exe');
  assert.equal(ui.$('config-error').hidden, false);
  assert.equal(ui.$('config-error').textContent, reason);
  assert.equal(ui.$('engine-path').value, savedConfig.enginePath);
  assert.equal(ui.state.config.enginePath, savedConfig.enginePath);
  await ui.refreshStatus();
  assert.equal(ui.$('config-error').textContent, reason);
});

test('un autre programme occupe la carte du modèle : dit dans les avis de la page une fois le modèle ouvert', async () => {
  const cardTaken = 'Un autre programme occupe la RTX 3090 (23 Go sur 24) : ce modèle sera plus lent.';
  const ui = await settingsUI({
    request: call => (call.route === 'status' ? Response.json({ state: 'ready', logs: [], cardTaken }) : undefined),
  });
  await ui.refreshStatus();
  assert.equal(ui.$('notice').hidden, false);
  assert.equal(ui.$('notice-text').textContent, cardTaken);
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
  // The engine leaves alone: the model of the page, chosen again in another window since, went with it and undid that
  // choice. The server keeps the rest (moodix-server/tests/creation.rs).
  await ui.leave('engine-path', 'D:/llama/llama-server.exe');
  assert.deepEqual(ui.kept(), [{ config: { enginePath: 'D:/llama/llama-server.exe' } }]);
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

test('l’historique rallumé garde aussi les conversations mises de côté, avec leurs prises', async () => {
  const ui = await settingsUI();
  ui.state.saveHistory = false;
  ui.state.conversationId = 'ici';
  ui.state.messages = [{ role: 'user', content: 'Celle à l’écran' }];
  ui.state.asides = new Map([
    ['cote', { conversationId: 'cote', projectId: 'inbox', messages: [{ role: 'user', content: 'Mise de côté' }], draft: { text: '', images: [], videos: [] } }],
  ]);
  ui.$('history-enabled').checked = true;
  await ui.$('history-enabled').onchange();
  const envoyees = route => ui.calls.filter(call => call.route === route).map(call => call.body.id ?? call.body.conversationId);
  assert.deepEqual(envoyees('history/save').sort(), ['cote', 'ici']);
  assert.deepEqual(envoyees('gallery/persist').sort(), ['cote', 'ici']);
});

test('(22/12) une conversation quittée ne s’enregistre que si elle a changé depuis', async () => {
  const ui = await settingsUI({
    request: call =>
      call.route === 'history/save'
        ? Response.json({ conversation: { id: call.body.id, title: 'Le phare', revision: 4, updatedAt: '2026-12-22T00:00:00.000Z' } })
        : undefined,
  });
  Object.assign(ui.state, { saveHistory: true, messages: [{ role: 'user', content: 'Le phare' }] });
  const saves = () => ui.calls.filter(call => call.route === 'history/save').length;
  assert.equal(await ui.saveBeforeLeaving(), true);
  assert.equal(await ui.saveBeforeLeaving(), true);
  assert.equal(saves(), 1, 'quittée deux fois sans rien y changer');
  // Un message de plus, un message complété sur place, d'autres consignes, un autre projet : enregistrée.
  ui.state.messages.push({ role: 'assistant', content: 'Voilà.' });
  await ui.saveBeforeLeaving();
  ui.state.messages[1].etapes = [{ genre: 'pense', ms: 1000 }];
  await ui.saveBeforeLeaving();
  ui.state.conversationInstructions = 'Réponds court';
  await ui.saveBeforeLeaving();
  assert.equal(saves(), 4);
  // Un enregistrement qui avait échoué est toujours refait.
  ui.state.historyDirty = true;
  await ui.saveBeforeLeaving();
  assert.equal(saves(), 5);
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
  // (0.6.800) And the setting still in hand, kept before the server stops.
  ui.$('global-instructions').value = 'Soyez bref.';
  ui.page.activeElement = ui.$('global-instructions');
  await ui.shutdownApplication();
  const routes = ui.calls.map(call => call.route);
  assert.ok(routes.indexOf('history/save') < routes.indexOf('shutdown'));
  assert.ok(routes.indexOf('settings') >= 0 && routes.indexOf('settings') < routes.indexOf('shutdown'));
  assert.deepEqual(ui.kept(), [{ instructions: 'Soyez bref.' }]);
  assert.equal(ui.$('settings').open, false);
  assert.equal(ui.state.connected, false);
  assert.equal(ui.$('shutdown-app').disabled, true);
});

test('« Fermer » et « Redémarrer » : un programme de l’agent tourne encore, rien ne s’arrête sans un oui', async () => {
  const ui = await settingsUI();
  await ui.open();
  const demandes = [];
  let oui = false;
  ui.state.programmes = { suivre() {}, laisserPartir: async quoi => (demandes.push(quoi?.redemarrer === true), oui) };
  await ui.shutdownApplication();
  await ui.restartApplication();
  assert.deepEqual([demandes, Boolean(ui.state.closingApp), ui.$('settings').open], [[false, true], false, true]);
  assert.equal(ui.calls.some(call => ['shutdown', 'relaunch'].includes(call.route)), false);
  // Oui, mais Moodix s'est mis à répondre pendant la question : il ne s'arrête pas.
  oui = true;
  ui.state.programmes.laisserPartir = async () => ((ui.$('shutdown-app').disabled = true), oui);
  await ui.shutdownApplication();
  assert.equal(ui.calls.some(call => call.route === 'shutdown'), false);
  ui.$('shutdown-app').disabled = false;
  ui.state.programmes.laisserPartir = async () => true;
  await ui.shutdownApplication();
  assert.equal(ui.calls.some(call => call.route === 'shutdown'), true);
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
  assert.equal(ui.$('settings-open').disabled, false);
  assert.equal(
    ui.calls.some(call => call.route === 'shutdown'),
    false,
  );
});

test('une bobine qui ne s’enregistre pas : Moodix reste ouvert et le dit dans les Paramètres, d’où on le ferme', async () => {
  const ui = await settingsUI();
  await ui.open();
  let gardee = false;
  ui.state.studio = { ...ui.state.studio, bobine: () => ({ garder: async () => gardee }) };
  await ui.shutdownApplication();
  assert.deepEqual(
    [ui.$('config-error').hidden, ui.$('config-error').textContent, ui.state.closingApp, ui.calls.some(call => call.route === 'shutdown')],
    [false, 'La bobine n’a pas été enregistrée. L’application reste ouverte.', false, false],
  );
  await ui.restartApplication();
  assert.deepEqual([ui.$('settings').open, ui.calls.some(call => call.route === 'relaunch')], [true, false]);
  gardee = true;
  await ui.shutdownApplication();
  assert.equal(ui.calls.some(call => call.route === 'shutdown'), true);
});

test('(0.6.800) the settings closed with a field still in hand: closed at once, nothing asked, the field kept', async () => {
  // The wheel, a tab of the bar and Échap all close them the same way (settings-guard.mjs).
  for (const close of [
    ui => ui.$('settings-open').onclick(),
    ui => ui.requestSettingsClose(),
  ]) {
    const ui = await settingsUI();
    await ui.open();
    // No `change` comes from a field that goes with its window: the one that has the focus is kept.
    ui.$('global-instructions').value = 'Soyez bref.';
    ui.page.activeElement = ui.$('global-instructions');
    close(ui);
    assert.equal(ui.$('settings').open, false);
    await ui.settingsAutosave.flush();
    assert.deepEqual(ui.kept(), [{ instructions: 'Soyez bref.' }]);
    // The browser is not asked to warn before the page goes: nothing is unsaved.
    let prevented = false;
    ui.windowListeners.beforeunload({
      preventDefault() {
        prevented = true;
      },
    });
    assert.equal(prevented, false);
    // Opened again: what was kept.
    ui.context.fetch = (previous => async (url, options) =>
      url.endsWith('/bootstrap')
        ? Response.json({ config: savedConfig, instructions: 'Soyez bref.', preferences: { saveHistory: true } })
        : previous(url, options))(ui.context.fetch);
    await ui.open();
    assert.equal(ui.$('global-instructions').value, 'Soyez bref.');
  }
});
test('(0.6.800) closed with nothing changed, or with what waits for the close: nothing sent, and it goes on', async () => {
  const ui = await settingsUI();
  await ui.open();
  const before = ui.$('global-instructions').value;
  ui.$('global-instructions').value = 'draft';
  ui.$('global-instructions').value = before;
  ui.page.activeElement = ui.$('global-instructions');
  let after = 0;
  ui.requestSettingsClose(() => after++);
  assert.deepEqual([ui.$('settings').open, after], [false, 1]);
  await ui.settingsAutosave.flush();
  assert.deepEqual(ui.kept(), []);
  // No window of the settings asks anything any more.
  for (const id of ['settings-unsaved', 'settings-keep', 'settings-discard', 'save-config', 'settings-cancel'])
    assert.equal(ui.$(id).open || Boolean(ui.$(id).onclick), false, id);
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
  await ui.settingsAutosave.flush();
  assert.deepEqual(asked('models/locate').at(-1).body, { path: profile.modelPath });
  assert.equal(ui.$('llm-add-status').hidden, true);
  assert.equal(ui.state.detectedModels.some(item => item.id === 'new'), true);
  assert.equal(ui.state.llmFound.key, 'local:new');
  assert.equal(ui.$('detected-model').value, chosen);
  assert.equal(ui.$('model-paths').open, false);
  for (const route of ['models/add', 'models/select', 'settings']) assert.equal(asked(route).length, 0, route);
  // (0.6.824) Nothing waits to be kept: the settings close at once, nothing asked, nothing sent.
  ui.$('settings-open').onclick();
  assert.equal(ui.$('settings').open, false);
  await ui.settingsAutosave.flush();
  for (const route of ['models/add', 'models/select', 'settings']) assert.equal(asked(route).length, 0, route);
});
test('(0.6.824) « Un fichier .gguf » asks nothing: what the page of a LLM was keeping is kept first', async () => {
  // (0.6.790 asked « Abandonner les modifications de ce LLM ? » when a name had been changed in the page of a LLM.)
  const active = { id: 'active', name: 'Active', modelPath: 'saved.gguf', projectorPath: '' },
    added = { id: 'new', name: 'model', modelPath: '/external/model.gguf', projectorPath: '' };
  let located = false,
    asked = 0,
    renamed = deferred();
  const order = [];
  const ui = await settingsUI({
    demander: async () => (asked++, false),
    request: async call => {
      if (call.route === 'models')
        return Response.json({ models: located ? [added, active] : [active], detected: [], errors: [] });
      if (call.route === 'models/add') {
        order.push('add:' + call.body.name);
        await renamed.promise;
        const profile = { ...active, name: call.body.name };
        return Response.json({ profile, models: [profile] });
      }
      if (call.route === 'files/choose') return (order.push('choose'), Response.json({ path: added.modelPath }));
      if (call.route === 'models/locate') {
        located = true;
        return (order.push('locate'), Response.json({ profile: added, known: false, models: [added, active] }));
      }
    },
  });
  await ui.open();
  assert.equal(ui.openLLMPage('active'), true);
  // Its name changed, its field left: being kept (the server has not answered) when « Un fichier .gguf » is clicked.
  ui.$('llm-name').value = 'Renamed';
  for (const listener of ui.$('llm-name').listeners.change || []) listener({ target: ui.$('llm-name') });
  await tick();
  const adding = ui.addLLM();
  await tick();
  assert.deepEqual(order, ['add:Renamed'], 'the window of the system waits for what is being kept');
  renamed.resolve();
  await adding;
  await ui.settingsAutosave.flush();
  assert.deepEqual(order, ['add:Renamed', 'choose', 'locate']);
  assert.equal(asked, 0, 'no question');
  assert.equal(ui.state.detectedModels.some(item => item.id === 'new'), true);
  // The LLM of the chat is the one it was: one was configured, the new one waits for its round.
  assert.equal(ui.calls.some(call => call.route === 'models/select'), false);
  assert.equal(ui.$('detected-model').value, 'active');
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
test('(0.6.824) the first LLM of this computer, added by its file, is the one of the chat; with one already there, its round chooses it', async () => {
  // (0.6.800 said it of the page « Nouveau LLM », gone since 0.6.790: the file is a LLM as soon as it is located.)
  for (const configured of [true, false]) {
    const pair = { id: 'saved', name: 'model', modelPath: '/external/Manual/model.gguf', projectorPath: '' };
    let located = false;
    const ui = await settingsUI({
      request: call => {
        if (call.route === 'bootstrap' && !configured)
          return Response.json({ config: { ...savedConfig, modelPath: '' }, preferences: { saveHistory: true } });
        if (call.route === 'files/choose') return Response.json({ path: pair.modelPath });
        if (call.route === 'models/locate') {
          located = true;
          return Response.json({ profile: pair, known: false, models: [pair] });
        }
        if (call.route === 'models' && located) return Response.json({ models: [pair], detected: [], errors: [] });
        if (call.route === 'models/select')
          return Response.json({
            config: { ...savedConfig, modelPath: pair.modelPath, projectorPath: pair.projectorPath },
            modelName: pair.name,
            status: { state: 'stopped', logs: [] },
          });
      },
    });
    await ui.open();
    const asked = route => ui.calls.filter(call => call.route === route).map(call => call.body);
    ui.$('global-instructions').value = 'Unrelated draft';
    await ui.addLLM();
    await ui.settingsAutosave.flush();
    assert.deepEqual(asked('models/locate'), [{ path: pair.modelPath }]);
    assert.equal(ui.$('settings').open, true);
    assert.equal(ui.state.detectedModels.some(item => item.id === 'saved'), true);
    assert.equal(ui.state.llmFound.key, 'local:saved');
    // One was configured: it stays the one of the chat (chosen at once, the model would restart under the page).
    assert.deepEqual(asked('models/select'), configured ? [] : [{ id: 'saved' }]);
    assert.equal(ui.state.config.modelPath, configured ? 'saved.gguf' : pair.modelPath);
    assert.equal(ui.$('detected-model').value, configured ? 'current' : 'saved');
    // What is in hand elsewhere stays there, and nothing else was sent for it.
    assert.equal(ui.$('global-instructions').value, 'Unrelated draft');
    assert.deepEqual(ui.kept(), []);
    // Its round chooses it afterwards.
    if (configured) {
      assert.equal(ui.chooseLLM('saved'), true);
      await ui.settingsAutosave.flush();
      assert.deepEqual(asked('models/select'), [{ id: 'saved' }]);
      assert.equal(ui.state.config.modelPath, pair.modelPath);
    }
    // Located once, never added a second time by what keeps the LLMs.
    assert.deepEqual(asked('models/add'), []);
  }
});
test('(0.6.824) the page of a LLM keeps its name and its files once its field is left; what is in hand elsewhere stays', async () => {
  // (« saving an LLM retains unrelated global drafts and uses the edited name and paths », without « Enregistrer ».)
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
  ui.$('global-instructions').value = 'Unrelated draft';
  // In the page of the LLM in use (a file .gguf located is added at once, with no page to fill).
  assert.equal(ui.openLLMPage('current'), true);
  ui.$('llm-name').value = 'Manual name';
  await ui.leave('model-path', '/external/Manual/model.gguf');
  const sent = route => ui.calls.filter(call => call.route === route).map(call => call.body);
  assert.deepEqual(sent('models/add'), [
    { name: 'Manual name', modelPath: '/external/Manual/model.gguf', projectorPath: '' },
  ]);
  // It was the one of the chat: it still is, under its new files.
  assert.deepEqual(sent('models/select'), [{ id: 'saved' }]);
  assert.equal(ui.state.config.modelPath, '/external/Manual/model.gguf');
  assert.equal(ui.$('settings').open, true);
  assert.equal(ui.$('model-paths').open, true, 'its page stays open');
  assert.equal(ui.$('llm-name').value, 'Manual name');
  assert.equal(ui.$('llm-error').hidden, true);
  // What is in hand elsewhere stays there, nothing sent for it; it is kept as the settings close, nothing asked.
  assert.equal(ui.$('global-instructions').value, 'Unrelated draft');
  assert.deepEqual(ui.kept(), []);
  ui.page.activeElement = ui.$('global-instructions');
  ui.$('settings-open').onclick();
  assert.equal(ui.$('settings').open, false);
  await ui.settingsAutosave.flush();
  assert.deepEqual(ui.kept(), [{ instructions: 'Unrelated draft' }]);
});
test('(0.6.800) a LLM refused is said in its page, which goes back to what is kept; the active model is untouched', async () => {
  const profile = { id: 'active', name: 'Active', modelPath: 'saved.gguf', projectorPath: '' };
  const ui = await settingsUI({
    request: call =>
      call.route === 'models'
        ? Response.json({ models: [profile], detected: [], errors: [] })
        : call.route === 'models/add'
          ? Response.json({ error: 'Bad GGUF' }, { status: 400 })
          : undefined,
  });
  await ui.open();
  ui.$('settings').dataset.tab = 'ai';
  const path = ui.state.config.modelPath;
  // The one of the list, its file changed for a bad one: said in its page, which stays open, and back to its file.
  // (A file that is none, added by « Un fichier .gguf », is said under its row: the test of 0.6.790 above.)
  assert.equal(ui.openLLMPage('active'), true);
  ui.$('llm-name').value = 'New';
  await ui.leave('model-path', 'bad');
  assert.equal(ui.state.config.modelPath, path);
  assert.equal(ui.$('model-paths').open, true);
  assert.equal(ui.$('llm-error').hidden, false);
  assert.match(ui.$('llm-error').textContent, /Bad GGUF/);
  assert.deepEqual([ui.$('llm-name').value, ui.$('model-path').value], ['Active', 'saved.gguf']);
  assert.equal(ui.$('detected-model').value, 'active');
  // Its name emptied: said, and back.
  await ui.leave('llm-name', '  ');
  assert.equal(ui.$('llm-error').textContent, 'Indiquez un nom.');
  assert.equal(ui.$('llm-name').value, 'Active');
  assert.equal(ui.calls.filter(call => call.route === 'models/add').length, 1);
});

test('(0.6.824) the first LLM added but not chosen (the server busy): no round, said; its round asked again only chooses it', async () => {
  let activations = 0,
    located = false,
    ids = [];
  const profile = { id: 'new-id', name: 'Saved name', modelPath: '/new/model.gguf', projectorPath: '' };
  const ui = await settingsUI({
    request: call => {
      if (call.route === 'bootstrap')
        return Response.json({ config: { ...savedConfig, modelPath: '' }, preferences: { saveHistory: true } });
      if (call.route === 'files/choose') return Response.json({ path: profile.modelPath });
      if (call.route === 'models/locate') {
        located = true;
        return Response.json({ profile, known: false, models: [profile] });
      }
      if (call.route === 'models' && located) return Response.json({ models: [profile], detected: [], errors: [] });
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
  ui.$('settings').dataset.tab = 'ai';
  await ui.addLLM();
  await ui.settingsAutosave.flush();
  assert.equal(ui.state.config.modelPath, '');
  // Said in the notice of the settings (the list is shown, no page of a LLM).
  assert.equal(ui.$('config-error').textContent, 'Busy');
  assert.equal(ui.$('config-error').hidden, false);
  // In the list, chosen by no round: what the page shows is what Moodix holds.
  assert.equal(ui.state.detectedModels.some(item => item.id === profile.id), true);
  assert.equal(ui.$('detected-model').value, '');
  assert.equal(ui.state.operation, false);
  // (0.6.657) Located once: its round asked again, it is only chosen, never added a second time.
  assert.equal(ui.chooseLLM(profile.id), true);
  await ui.settingsAutosave.flush();
  assert.deepEqual(ids, []);
  assert.equal(activations, 2);
  assert.equal(ui.state.config.modelPath, profile.modelPath);
  assert.equal(ui.$('detected-model').value, profile.id);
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
  // (0.6.800) Still in hand, it is kept as the settings close: nothing asked.
  ui.page.activeElement = ui.$('global-instructions');
  ui.$('settings-open').onclick();
  assert.equal(ui.$('settings').open, false);
  await ui.settingsAutosave.flush();
  assert.deepEqual(ui.kept(), [{ instructions: 'Keep this draft' }]);
});

test('removal is blocked while working and confirmation cancellation preserves the model', async () => {
  const profile = { id: 'active', name: 'Active', modelPath: 'saved.gguf', projectorPath: '' };
  const ui = await settingsUI({
    demander: async () => false,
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

test('un LLM dont le fichier a disparu le dit sur sa ligne, avec son chemin', async () => {
  const la = { id: 'la', name: 'Là', modelPath: 'D:/LLM/la.gguf', projectorPath: '' },
    parti = { id: 'parti', name: 'Parti', modelPath: 'E:/LLM/parti.gguf', projectorPath: '' };
  const ui = await settingsUI({
    request: call =>
      call.route === 'models'
        ? Response.json({ models: [la, parti], detected: [], errors: [], active: 'la', settings: {}, facts: { la: { quant: 'Q4_K_M', bytes: 2 * 1024 ** 3 }, parti: null } })
        : undefined,
  });
  await ui.open();
  const dit = nom => {
    const ligne = ui.$('llm-list').children.find(rang => rang.dataset?.line === 'local:' + nom),
      mots = ligne.children[0].children.find(un => un.className === 'llm-path');
    return [mots.textContent, mots.title ?? ''];
  };
  assert.deepEqual([dit('la'), dit('parti')], [['Q4_K_M · 2 Go', ''], ['Fichier introuvable', 'E:/LLM/parti.gguf']]);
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
  // Its memory changed in its page (the controls of this test say 4 K and 2 K). While its slider moves: nothing.
  ui.$('context-size').listeners.input[0]();
  await tick();
  assert.deepEqual(ui.kept(), []);
  // (0.6.800) Let go: kept for that LLM alone, that part alone (the configuration of the one in use is not sent).
  for (const listener of ui.$('context-size').listeners.change) listener();
  await ui.settingsAutosave.flush();
  const mine = { contextSize: 4096, maxOutputTokens: 2048, gpuLayers: 999, temperature: 'auto' };
  assert.deepEqual(ui.kept(), [{ llms: { [other.id]: mine } }]);
  assert.deepEqual(JSON.parse(JSON.stringify(ui.state.llmValues[other.id])), mine);
  assert.equal(JSON.stringify(ui.state.llmDrafts), '{}');
  // Unchanged, let go again: nothing more.
  for (const listener of ui.$('context-size').listeners.change) listener();
  await ui.settingsAutosave.flush();
  assert.equal(ui.kept().length, 1);
  // The one in use: its own, which the server sends to its engine (it puts them in config.json itself).
  assert.equal(ui.openLLMPage(active.id), true);
  ui.$('output-tokens').listeners.input[0]();
  for (const listener of ui.$('output-tokens').listeners.change) listener();
  await ui.settingsAutosave.flush();
  assert.deepEqual(ui.kept()[1], { llms: { [active.id]: mine } });
  assert.equal(ui.calls.some(call => call.route === 'models/select'), false);
  // Changed, then put back before the first change was answered: what it is put back to is sent too.
  assert.equal(ui.openLLMPage(other.id), true);
  ui.state.llmDrafts[other.id] = { contextSize: 32768, maxOutputTokens: 2048, gpuLayers: 999 };
  for (const listener of ui.$('context-size').listeners.change) listener();
  await ui.settingsAutosave.flush();
  assert.deepEqual(ui.kept()[2], { llms: { [other.id]: mine } });
  assert.equal(ui.openLLMPage(active.id), true);
  // Refused (a creation began meanwhile): said, and its page shows what it keeps.
  ui.context.fetch = async () => Response.json({ error: 'Attendez la fin de l’opération en cours.' }, { status: 409 });
  ui.state.llmValues[active.id] = { contextSize: 16384, maxOutputTokens: 8192, gpuLayers: 0 };
  ui.$('context-size').listeners.input[0]();
  for (const listener of ui.$('context-size').listeners.change) listener();
  await ui.settingsAutosave.flush();
  assert.equal(ui.$('config-error').textContent, 'Attendez la fin de l’opération en cours.');
  assert.equal(JSON.stringify(ui.state.llmDrafts), '{}');
});

test('la température d’un LLM se garde pour lui seul, aussi pendant qu’il tourne ; « Rétablir » la rend', async () => {
  const active = { id: 'a'.repeat(64), name: 'Active', modelPath: 'saved.gguf', projectorPath: '' };
  const ui = await settingsUI({
    request: call =>
      call.route === 'models'
        ? Response.json({ models: [active], detected: [], errors: [], active: active.id, settings: { [active.id]: { contextSize: 4096, maxOutputTokens: 2048, gpuLayers: 999, temperature: 0 } }, facts: {} })
        : undefined,
  });
  await ui.open();
  assert.equal(ui.openLLMPage(active.id), true);
  // Celle qui est gardée (zéro en est une) est montrée ; rien n'est changé tant qu'on n'y touche pas.
  assert.equal(ui.temperature.choisie, 0);
  for (const listener of ui.$('llm-temperature').listeners.change) listener();
  await ui.settingsAutosave.flush();
  assert.deepEqual(ui.kept(), []);
  // Le modèle tourne : sa mémoire est verrouillée, sa température non.
  ui.state.status = { ...ui.state.status, state: 'ready' };
  ui.context.updateControls();
  assert.deepEqual([ui.$('config-fields').disabled, ui.$('llm-answer-fields').disabled], [true, false]);
  const envoyee = temperature => ({ llms: { [active.id]: { contextSize: 4096, maxOutputTokens: 2048, gpuLayers: 999, temperature } } });
  ui.temperature.choisie = 1.2;
  ui.$('llm-temperature').listeners.input[0]();
  for (const listener of ui.$('llm-temperature').listeners.change) listener();
  await ui.settingsAutosave.flush();
  assert.deepEqual(ui.kept(), [envoyee(1.2)]);
  for (const listener of ui.$('temperature-auto').listeners.click) listener();
  await ui.settingsAutosave.flush();
  assert.deepEqual(ui.kept()[1], envoyee('auto'));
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

test('(Léo, 12/12) the bin of « Corbeille » asks first; « Supprimer définitivement » erases in one click', async () => {
  let asked = 0,
    trash = [
      { id: 'a', title: 'Un phare', reason: 'user', deletedAt: '2026-12-12T08:00:00.000Z' },
      { id: 'b', title: 'Une forêt', reason: 'user-all', deletedAt: '2026-12-12T08:00:00.000Z' },
    ];
  const ui = await settingsUI({
    demander: async () => (asked++, true),
    pieces: { shortDate: () => 'à l’instant' },
    request: async call => {
      if (call.route === 'history/trash') return Response.json({ conversations: trash });
      if (call.route === 'history/erase') {
        trash = trash.filter(item => item.id !== call.body.id);
        return Response.json({ erased: true });
      }
      return null;
    },
  });
  // « Supprimer tout l'historique », an icon beside « Ouvrir »: the confirmation of always.
  ui.$('history-clear').onclick();
  assert.equal(ui.$('history-delete-dialog').open, true);
  assert.equal(ui.$('history-delete-title').textContent, 'Mettre tout l’historique à la corbeille ?');
  assert.equal(ui.calls.some(call => call.route === 'history/clear'), false);
  ui.$('history-delete-dialog').open = false;
  await ui.refreshTrash();
  const list = ui.$('history-trash-list');
  assert.equal(list.children.length, 2);
  const [row] = list.children,
    erase = row.children[2];
  let gone = false;
  row.remove = () => (gone = true);
  assert.equal(erase.textContent, 'Supprimer définitivement');
  erase.onclick();
  // Its line goes at once, nothing asked; the server erases it, the bin is read again.
  assert.equal(gone, true);
  for (let turn = 0; turn < 5; turn++) await tick();
  assert.equal(asked, 0);
  assert.deepEqual(
    ui.calls.filter(call => call.route === 'history/erase').map(call => call.body),
    [{ id: 'a', confirm: true }],
  );
  assert.equal(list.children.length, 1);
  assert.equal(ui.$('history-trash-count').textContent, '1 conversation · vidées après 30 jours');
});

test('(0.6.871) the bin lists the takes deleted alone beside the conversations, under their number and their conversation', async () => {
  let trash = {
    conversations: [{ id: 'a', title: 'Un phare', reason: 'user', deletedAt: '2026-12-12T08:00:00.000Z' }],
    takes: [
      { id: 't1', conversationId: 'c', from: 'Le renard', takes: [65], deletedAt: '2026-12-12T09:00:00.000Z' },
      { id: 't2', conversationId: 'c', from: 'Le renard', takes: [66, 67], deletedAt: '2026-12-12T07:00:00.000Z' },
    ],
  };
  const ui = await settingsUI({
    pieces: { shortDate: () => 'à l’instant' },
    request: async call => {
      if (call.route === 'history/trash') return Response.json(trash);
      if (call.route === 'takes/restore' || call.route === 'takes/erase') {
        trash = { ...trash, takes: trash.takes.filter(item => item.id !== call.body.id) };
        return Response.json({});
      }
      return null;
    },
  });
  await ui.refreshTrash();
  const list = ui.$('history-trash-list'),
    titles = () => list.children.map(row => row.children[0].children[0].textContent);
  // The most recently deleted first, takes and conversations mixed; a take says where it comes from.
  assert.deepEqual(titles(), ['Prise 65', 'Un phare', 'Prises 66, 67']);
  assert.equal(list.children[0].children[0].children[1].textContent, 'De « Le renard » · à l’instant');
  assert.equal(ui.$('history-trash-count').textContent, '1 conversation, 2 prises · vidées après 30 jours');
  // « Restaurer » and « Supprimer définitivement » of a take go to its own routes.
  list.children[0].children[1].onclick();
  for (let turn = 0; turn < 5; turn++) await tick();
  assert.deepEqual(ui.calls.filter(call => call.route === 'takes/restore').map(call => call.body), [{ conversationId: 'c', id: 't1' }]);
  const row = list.children.find(item => item.children[0].children[0].textContent === 'Prises 66, 67');
  row.remove = () => {};
  row.children[2].onclick();
  for (let turn = 0; turn < 5; turn++) await tick();
  assert.deepEqual(ui.calls.filter(call => call.route === 'takes/erase').map(call => call.body), [{ conversationId: 'c', id: 't2', confirm: true }]);
  assert.deepEqual(titles(), ['Un phare']);
});

test('(22/12) une bobine supprimée attend dans la Corbeille, avec les conversations et les prises : elle revient, ou part pour de bon', async () => {
  const bobine = (id, name, heure) => ({ id, project: 'phare', name, deletedAt: `2026-12-12T${heure}:00:00.000Z` });
  let trash = {
    conversations: [{ id: 'a', title: 'Un phare', reason: 'user', deletedAt: '2026-12-12T08:00:00.000Z' }],
    takes: [{ id: 't1', conversationId: 'c', from: 'Le renard', takes: [65], deletedAt: '2026-12-12T07:00:00.000Z' }],
    montages: [bobine('b1', 'Le gardien', '09'), bobine('b2', 'Le port', '06')],
  };
  const ui = await settingsUI({
    pieces: { shortDate: () => 'à l’instant' },
    request: async call => {
      if (call.route === 'history/trash') return Response.json(trash);
      if (call.route.startsWith('montages/')) {
        trash = { ...trash, montages: trash.montages.filter(item => item.id !== call.body.id) };
        return Response.json({});
      }
      return null;
    },
  });
  await ui.refreshTrash();
  const list = ui.$('history-trash-list'),
    lignes = () => list.children.map(row => row.children[0].children.map(item => item.textContent));
  assert.deepEqual(lignes(), [
    ['Le gardien', 'Bobine supprimée par vous · à l’instant'],
    ['Un phare', 'Supprimée par vous · à l’instant'],
    ['Prise 65', 'De « Le renard » · à l’instant'],
    ['Le port', 'Bobine supprimée par vous · à l’instant'],
  ]);
  // Le même dessin, les mêmes gestes.
  assert.deepEqual(list.children.map(row => row.children.slice(1).map(item => item.textContent)), Array(4).fill(['Restaurer', 'Supprimer définitivement']));
  assert.equal(ui.$('history-trash-count').textContent, '1 conversation, 1 prise, 2 bobines · vidées après 30 jours');
  const demandes = route => ui.calls.filter(call => call.route === route).map(call => call.body);
  list.children[0].children[1].onclick();
  for (let turn = 0; turn < 5; turn++) await tick();
  assert.deepEqual(demandes('montages/restore'), [{ project: 'phare', id: 'b1' }]);
  const derniere = list.children.at(-1);
  derniere.remove = () => {};
  derniere.children[2].onclick();
  for (let turn = 0; turn < 5; turn++) await tick();
  assert.deepEqual(demandes('montages/erase'), [{ project: 'phare', id: 'b2', confirm: true }]);
  assert.deepEqual(lignes().map(([nom]) => nom), ['Un phare', 'Prise 65']);
});

test('(0.6.802) « Arrêter » is in reach while the LLM runs, (0.6.911) « Démarrer » once stopped; a button greyed in « Ordinateur et moteurs » says why', async () => {
  // (Léo, 05/12, on 0.6.780: « Arrêter » and « Localiser le mien » greyed without a word. The whole group was locked
  // as soon as the LLM ran: « Arrêter », which shows only then, could never be pressed.)
  const ui = await settingsUI();
  await ui.open();
  const off = id => [ui.$(id).getAttribute('aria-disabled'), ui.$(id).dataset.tip ?? ''],
    status = more => {
      ui.state.status = { state: 'stopped', logs: [], ...more };
      ui.updateControls();
    };
  ui.$('engine-locate').dataset.tip = 'Utiliser votre propre llama-server';
  // Stopped: « Localiser le mien » and « Libérer la mémoire » in reach.
  status();
  assert.deepEqual(off('engine-locate'), ['false', 'Utiliser votre propre llama-server']);
  assert.deepEqual(off('memory-free'), ['false', '']);
  // The LLM runs: « Localiser le mien » says what it waits for, and where to stop it.
  status({ state: 'ready' });
  assert.deepEqual(off('engine-locate'), [
    'true',
    'Arrêtez d’abord le LLM, dans Moodix AI : son moteur ne change pas pendant qu’il tourne.',
  ]);
  assert.deepEqual(off('memory-free'), ['false', '']);
  // The group itself is never locked: nothing in it is greyed without its own reason.
  assert.equal(ui.$('engine-fields').disabled, false);
  // A creation, then an answer under way: each button says it.
  status({ state: 'ready', toolJob: { id: 'creation' } });
  for (const id of ['llm-stop', 'engine-locate', 'memory-free', 'generation-test'])
    assert.deepEqual(off(id), ['true', 'Attendez la fin de la création en cours.'], id);
  status({ state: 'ready', busy: true });
  for (const id of ['llm-stop', 'engine-locate', 'memory-free', 'generation-test'])
    assert.deepEqual(off(id), ['true', 'Attendez la fin de la réponse en cours.'], id);
  // (0.6.826) « Vérifier l'environnement », greyed with its reason too (it was locked without a word): pressed
  // then, nothing is asked of the line; in reach again, its own check says so while it runs.
  for (const listener of ui.$('generation-test').listeners.click || []) listener();
  assert.equal(ui.state.environmentAsked, false);
  status();
  assert.deepEqual(off('generation-test'), ['false', '']);
  for (const listener of ui.$('generation-test').listeners.click || []) listener();
  ui.state.generationSettingsWorking = true;
  ui.updateControls();
  assert.deepEqual(off('generation-test'), ['true', 'Vérification en cours.']);
  ui.state.generationSettingsWorking = false;
  ui.state.environmentAsked = false;
  status({ state: 'loading' });
  assert.deepEqual(off('memory-free'), ['true', 'Le modèle se charge. Attendez un instant.']);
  // Free again: in reach, its own bubble back.
  status();
  assert.deepEqual(off('engine-locate'), ['false', 'Utiliser votre propre llama-server']);
  assert.deepEqual(off('memory-free'), ['false', '']);
  // (23/12, Léo) The line of llama.cpp starts and stops nothing: « Arrêter » is where the LLM is, in Moodix AI. Greyed,
  // it does nothing; in reach, it stops the LLM.
  status({ state: 'ready', toolJob: { id: 'creation' } });
  const before = ui.calls.length;
  await ui.$('llm-stop').onclick();
  assert.deepEqual(ui.calls.slice(before).map(call => call.route), []);
  status({ state: 'ready' });
  await ui.$('llm-stop').onclick();
  assert.equal(ui.calls.slice(before)[0]?.route, 'stop');
  assert.ok(!ui.calls.slice(before).some(call => call.route === 'start'));
});

test('« Arrêter » is on the line of the local LLM chosen only, at the left of its settings; greyed once it is stopped', async () => {
  const one = { id: 'one', name: 'Un', modelPath: 'C:\\LLMs\\un.gguf', projectorPath: '' },
    two = { id: 'two', name: 'Deux', modelPath: 'C:\\LLMs\\deux.gguf', projectorPath: '' };
  const ui = await settingsUI();
  await ui.open();
  ui.state.config = { ...ui.state.config, modelPath: one.modelPath, projectorPath: '' };
  const draw = status => {
    ui.state.status = { logs: [], ...status };
    ui.applyModelLibrary({ models: [one, two], detected: [], errors: [] });
    ui.updateControls();
    // La recherche est entre la ligne en tête et les autres : seules les lignes de modèles comptent ici.
    return ui.$('llm-list').children.filter(row => /\bllm-row\b/.test(row.className)).map(row => row.children.map(part => part.className));
  };
  const stop = () => ui.$('llm-list').children[0].children[1];
  assert.deepEqual(draw({ state: 'ready' }), [
    ['llm-pick', 'bouton creux settings-head-button llm-line-stop', 'llm-edit llm-settings'],
    ['llm-pick', 'llm-edit llm-settings'],
  ]);
  assert.equal(stop().getAttribute('aria-disabled'), 'false');
  const before = ui.calls.length;
  await stop().onclick();
  assert.equal(ui.calls.slice(before)[0]?.route, 'stop');
  // Stopped: the button stays with its line, greyed with its reason, and asks nothing.
  draw({ state: 'stopped' });
  assert.equal(stop().getAttribute('aria-disabled'), 'true');
  assert.equal(stop().dataset.tip, 'Déjà arrêté : votre prochain message le relance.');
  const after = ui.calls.length;
  await stop().onclick();
  assert.deepEqual(ui.calls.slice(after), []);
  // A remote model answers: no local LLM is chosen, no button.
  assert.deepEqual(draw({ state: 'stopped', remote: true })[0], ['llm-pick', 'llm-edit llm-settings']);
});

test('a local LLM chosen while a remote model answers takes the chat back in one request; refused, nothing changes', async () => {
  const one = { id: 'one', name: 'Un', modelPath: 'C:\\LLMs\\un.gguf', projectorPath: '' },
    two = { id: 'two', name: 'Deux', modelPath: 'C:\\LLMs\\deux.gguf', projectorPath: '' };
  let refus = 'Attendez la fin de l’opération en cours.';
  const ui = await settingsUI({
    request: call => {
      if (call.route === 'models/add') return Response.json({ profile: two, models: [one, two] });
      if (call.route !== 'models/select') return;
      if (refus) return Response.json({ error: refus }, { status: 409 });
      return Response.json({ config: { modelPath: two.modelPath, projectorPath: '' }, modelName: 'Deux', status: { state: 'stopped', logs: [], remote: null } });
    },
  });
  await ui.open();
  // Les vraies lignes et leur refus, la page autour d'elles étant fausse.
  const erreurs = {};
  ui.state.remoteUI = {
    ...ui.state.remoteUI,
    refused: key => erreurs[key] || '',
    lines: () => [],
    local: async item => {
      try {
        const models = item.found && (await (await ui.context.api('models/add', { modelPath: item.modelPath })).json()).models;
        return { ...(await (await ui.context.api('models/select', { id: item.id, chat: true })).json()), ...(models ? { models } : {}) };
      } catch (error) {
        erreurs['local:' + item.id] = error.message;
        return false;
      }
    },
  };
  ui.state.config = { ...ui.state.config, modelPath: one.modelPath, projectorPath: '' };
  ui.state.status = { state: 'ready', logs: [], remote: { id: 'c1' } };
  ui.applyModelLibrary({ models: [one], detected: [two], errors: [] });
  const choisir = async () => {
    ui.$('llm-list').children.find(row => row.dataset.line === 'local:two').children[0].onclick();
    for (let tour = 0; tour < 10; tour++) await tick();
  };
  await choisir();
  assert.equal(ui.state.status.remote?.id, 'c1');
  assert.equal(ui.state.config.modelPath, one.modelPath);
  refus = '';
  await choisir();
  assert.equal(ui.state.status.remote, null);
  assert.equal(ui.state.config.modelPath, two.modelPath);
  assert.equal(ui.$('detected-model').value, 'two');
  assert.deepEqual(ui.state.models.map(item => item.id), ['one', 'two']);
  assert.ok(!ui.calls.some(call => call.route === 'remote/select'));
});

test('(0.6.802) « Libérer la mémoire » asks the server once and writes nothing; greyed, it asks nothing; refused, it is said', async () => {
  let answer = () => Response.json({ state: 'stopped', logs: [], freed: { chat: true } });
  const ui = await settingsUI({ request: call => (call.route === 'memory/free' ? answer() : undefined) });
  await ui.open();
  const asked = () => ui.calls.filter(call => call.route === 'memory/free').length;
  ui.state.status = { state: 'ready', logs: [] };
  ui.updateControls();
  await ui.$('memory-free').onclick();
  assert.equal(asked(), 1);
  assert.equal(ui.$('live-status').textContent, 'Mémoire libérée.');
  assert.equal(ui.$('config-error').hidden, true);
  assert.equal(ui.state.operation, false);
  assert.equal(ui.$('memory-free').getAttribute('aria-disabled'), 'false');
  // Under a creation or an answer: greyed, and a click asks nothing.
  for (const more of [{ toolJob: { id: 'creation' } }, { busy: true }]) {
    ui.state.status = { state: 'ready', logs: [], ...more };
    ui.updateControls();
    await ui.$('memory-free').onclick();
    assert.equal(asked(), 1, JSON.stringify(more));
  }
  // Refused by the server all the same (a film being exported, which the page does not follow): said, nothing else.
  ui.state.status = { state: 'stopped', logs: [] };
  ui.updateControls();
  answer = () => Response.json({ error: 'La Bobine exporte un film. Attendez sa fin.' }, { status: 409 });
  await ui.$('memory-free').onclick();
  assert.equal(asked(), 2);
  assert.equal(ui.$('config-error').hidden, false);
  assert.equal(ui.$('config-error').textContent, 'La Bobine exporte un film. Attendez sa fin.');
  assert.equal(ui.state.operation, false);
});

test('(0.6.802) a line of « Versions » says a name, a version, a tick; the rest is in its bubble', async () => {
  const components = {
    version: '0.6.802',
    components: [
      { id: 'llama', name: 'llama.cpp', version: 'b13010', state: 'ok' },
      { id: 'python', name: 'Python', version: '3.12.4', state: 'ok' },
      { id: 'torch', name: 'PyTorch', version: '2.9.0', state: 'ok', detail: 'CUDA 13.0' },
      { id: 'diffusers', name: 'Diffusers', version: '0.36.0', state: 'ok' },
      { id: 'transformers', name: 'Transformers', version: '4.57.0', state: 'ok' },
      { id: 'node', name: 'Node.js', version: '24.1.0', state: 'ok' },
    ],
  };
  const dictation = {
    installed: true,
    engine: { build: 'b12977', place: 'cpu' },
    model: { name: 'whisper-large-v3-turbo' },
  };
  const ui = await settingsUI({
    request: call =>
      call.route === 'components'
        ? Response.json(components)
        : call.route === 'dictation'
          ? Response.json(dictation)
          : call.route === 'llama'
            ? Response.json({ state: 'idle' })
            : call.route === 'llama/news'
              ? Response.json({ stable: { tag: 'b13010', label: 'CUDA 13.5', size: 1, here: true }, experimental: null, error: '', installed: 'b13010', engine: true, ours: true })
              : undefined,
  });
  await ui.open();
  ui.state.config.enginePath = 'D:/llama/llama-server.exe';
  ui.$('generation-status').textContent = 'Environnement de génération : Prêt';
  await ui.checkComponents({ again: true });
  for (let turns = 0; turns < 20; turns++) await tick();
  const line = name => [ui.$(name + '-said').dataset.tip, ui.$(name + '-said').dataset.tipLines];
  // On the lines: a version each, a tick each, its word in its bubble (24/12, Léo: « beaucoup trop de texte »).
  assert.deepEqual(
    ['llama-version', 'dictation-engine', 'python-versions', 'moodix-versions'].map(id => ui.$(id).textContent),
    ['b13010', 'b12977', 'Python 3.12.4', '0.6.802'],
  );
  assert.deepEqual(
    ['llama-state', 'dictation-engine-state', 'python-state', 'moodix-state'].map(id => [ui.$(id).textContent, ui.$(id).dataset.state, ui.$(id).dataset.tip]),
    [['', 'fine', 'À jour'], ['', 'fine', 'Installée'], ['', 'fine', 'Installé'], ['', 'fine', 'À jour']],
  );
  assert.deepEqual([ui.$('llama-sorte').textContent, ui.$('llama-go').hidden], ['Stable', true]);
  assert.equal(ui.$('llama-note').textContent, '');
  // In the bubbles: whether the LLM runs and where its engine is; the model of the dictation and where it runs; the
  // libraries and the environment; Node.js.
  assert.deepEqual(line('llama'), ['Moteur arrêté\nD:/llama/llama-server.exe', 'plain mono']);
  assert.deepEqual(line('dictation'), ['whisper-large-v3-turbo\nEn marche au processeur', 'mono plain']);
  assert.deepEqual(line('python'), [
    'PyTorch 2.9.0 · CUDA 13.0 · Diffusers 0.36.0 · Transformers 4.57.0\nEnvironnement de génération : Prêt',
    'mono plain',
  ]);
  assert.deepEqual(line('moodix'), ['Node.js 24.1.0', 'mono']);
  // « Vérifier » pressed: the word of the line is what the environment answered.
  for (const listener of ui.$('generation-test').listeners.click || []) listener();
  ui.updateControls();
  assert.equal(ui.$('python-state').textContent, 'Prêt');
  // An environment that is not there says so on the line, its reason in the bubble.
  ui.$('generation-status').textContent = 'Environnement de génération : Indisponible · Python introuvable';
  ui.updateControls();
  assert.deepEqual([ui.$('python-state').textContent, ui.$('python-state').dataset.state], ['Indisponible', 'problem']);
  assert.match(ui.$('python-said').dataset.tip, /Python introuvable/);
});

test('(24/12) la ligne de llama.cpp : « Mettre à jour » pour une stable plus récente, jamais pour l’expérimentale, et pas de coche qui mente', async () => {
  const offre = (tag, here = false) => ({ tag, label: 'CUDA 13.5', size: 626 * 1048576, here });
  let installee = 'b13368',
    news = {};
  const marques = [],
    ui = await settingsUI({
      pieces: { setupSettingsTabs: () => ({ select() {}, matches() {}, mark: (onglet, voulu) => void marques.push(voulu), opened() {}, current: () => 'application' }) },
      request: call =>
        call.route === 'components'
          ? Response.json({ version: '0.7.298', components: [{ id: 'llama', name: 'llama.cpp', version: installee, state: 'ok' }] })
          : call.route === 'dictation'
            ? Response.json({ installed: false })
            : call.route === 'llama'
              ? Response.json({ state: 'idle', ours: true })
              : call.route === 'llama/news'
                ? Response.json({ engine: true, ours: true, installed: installee, stable: offre('b13368', true), experimental: offre('b13689'), error: '', ...news })
                : call.route === 'llama/install'
                  ? Response.json({ state: 'idle' })
                  : undefined,
    });
  await ui.open();
  const ligne = async (version, dites = {}) => {
    installee = version;
    news = dites;
    await ui.checkComponents({ again: true });
    for (let tours = 0; tours < 20; tours++) await tick();
    return [ui.$('llama-sorte').textContent, ui.$('llama-state').dataset.tip ?? '', ui.$('llama-go').hidden ? '' : ui.$('llama-go').textContent, marques.at(-1)];
  };
  assert.deepEqual(await ligne('b13368'), ['Stable', 'À jour', '', false]);
  assert.deepEqual(await ligne('b12977'), ['Stable', '', 'Mettre à jour', true]);
  assert.equal(ui.$('llama-go').title, 'b13368 · CUDA 13.5');
  // Une expérimentale plus récente : ni bouton, ni point sur l'onglet ; pas de coche non plus.
  assert.deepEqual(await ligne('b13465'), ['Expérimentale', '', '', false]);
  assert.deepEqual(await ligne('b13689'), ['Expérimentale', 'À jour', '', false]);
  assert.deepEqual(await ligne('b13500', { ours: false }), ['Le mien', 'À jour', '', false]);
  // GitHub ne répond pas : rien n'est dit à jour.
  assert.deepEqual(await ligne('b13368', { stable: null, experimental: null, error: 'GitHub répond 403.' }), ['Version', '', '', false]);
  assert.match(ui.$('llama-said').dataset.tip, /Versions officielles indisponibles pour l’instant\./);
});

test('(23/12) aucun LLM choisi : aucun rond dans « Vos LLM », et renommer un LLM trouvé ne le choisit pas', async () => {
  const one = { id: 'one', name: 'Un', modelPath: 'C:\\LLMs\\un.gguf', projectorPath: '' };
  const ui = await settingsUI();
  await ui.open();
  ui.state.config = { ...ui.state.config, modelPath: '', projectorPath: '' };
  ui.applyModelLibrary({ models: [], detected: [one], errors: [] });
  assert.equal(ui.$('detected-model').value, '');
  const [line] = ui.$('llm-list').children.filter(row => /\bllm-row\b/.test(row.className));
  assert.ok(!/is-chosen/.test(line.className));
  assert.deepEqual(line.children.map(part => part.className), ['llm-pick', 'llm-edit llm-settings']);
});
