import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { NO_BUILD, NO_FILE, SHORTCUT, STEPS, setupFirstLaunch, spaceText } from '../public/first-launch.mjs';
import { diskSpace, pythonView } from '../lib/first-launch.mjs';
import { NO_GRAIN } from '../public/interface-settings.mjs';

// (0.6.601) The first launch decided once, as the page starts: the model removed later in the settings showed it over
// them. Its lines of updateControls, run as they are.
test('(0.6.601) removing the selected model never reopens a completed first launch', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const controls = app.slice(
    app.indexOf('  if (state.booted) {', app.indexOf('function updateControls()')),
    app.indexOf("  $('cancel').setAttribute('aria-label', cancelLabel);"),
  );
  const dataset = {},
    calls = [];
  const state = { booted: true, setup: 'done', config: { enginePath: 'llama-server', modelPath: '' } };
  const update = () =>
    runInNewContext(controls, {
      state,
      s: {},
      document: { body: { dataset } },
      firstLaunch: null,
      firstLaunchPage: () => ({ sync: (...args) => calls.push(args) }),
    });
  update();
  assert.equal(dataset.setup, 'done');
  assert.equal(calls.length, 0);
  // An older installation already had a local model before it was added to the first launch.
  delete state.setupOpen;
  state.setup = '';
  state.config.modelPath = 'selected.gguf';
  update();
  state.config.modelPath = '';
  update();
  assert.equal(dataset.setup, 'done');
  assert.equal(calls.length, 0);
  // No model at the start, or a first launch under way: shown, and taken up where it was.
  for (const setup of ['', 'open']) {
    delete state.setupOpen;
    state.setup = setup;
    update();
    assert.equal(dataset.setup, 'open');
    assert.equal(calls.at(-1)[1].resume, setup === 'open');
  }
  // « Commencer »: the page of every day, even without a model yet.
  assert.match(app, /onDone: \(\) => \{\r?\n {6}state\.setup = 'done';\r?\n {6}state\.setupOpen = false;/);
});

// (0.6.591) The first launch, a page of its own (claude_design/premier-lancement): Modèle → Dossier → Installation →
// Salle → Prêt.
class Element {
  constructor(tag = '', className = '', text = '') {
    Object.assign(this, {
      tag,
      className,
      textContent: text,
      children: [],
      parent: null,
      attributes: {},
      dataset: {},
      style: {},
      value: '',
    });
    const marks = (this.marks = new Set());
    this.classList = {
      add: name => marks.add(name),
      remove: name => marks.delete(name),
      toggle: (name, on) => (on ? marks.add(name) : marks.delete(name)),
      contains: name => marks.has(name),
    };
  }
  append(...items) {
    for (const item of items) {
      if (typeof item !== 'object') {
        this.textContent += item;
        continue;
      }
      item.parent = this;
      this.children.push(item);
    }
  }
  replaceChildren(...items) {
    this.children = [];
    this.append(...items);
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
}
const node = (...args) => new Element(...args);
const icon = glyph => Object.assign(new Element('svg'), { glyph });
const under = root => [root, ...root.children.flatMap(child => under(child))];
const find = (root, name) => under(root).filter(item => String(item.className).split(' ').includes(name));
const one = (root, name, text) => {
  // Its words, or those of one of its parts (the name of a card).
  const found = find(root, name).filter(
    item => text === undefined || under(item).some(part => part.textContent === text),
  );
  assert.equal(found.length, 1, `${name} « ${text ?? ''} »: ${found.length}`);
  return found[0];
};
const settle = async (turns = 12) => {
  for (let turn = 0; turn < turns; turn++) await new Promise(resolve => setTimeout(resolve, 0));
};

const FOLDER = { path: 'D:/Moodix/models', free: 412 * 1024 ** 3, total: 1863 * 1024 ** 3, disk: 'D:' };

/** The page and the server it asks, as each test sets them. */
function firstLaunch({
  python = { available: true, state: 'idle', bytes: 2.1 * 1024 ** 3 },
  // « installing » until finishPython(): « Commencer » is seen greyed meanwhile.
  holdPython = false,
  shortcut = { available: true, exists: false },
  engine = [{ state: 'idle' }, { state: 'downloading', received: 100, total: 578 }],
  config = { enginePath: '', modelPath: '' },
  status = {},
  // The window to choose a file closed with nothing chosen.
  file = true,
  routes = {},
} = {}) {
  const page = { config, status, host: new Element('section'), asked: [], done: [] };
  page.room = { room: { room: 'velours', grain: 'film' }, watermark: 'eclipse' };
  let pythonState = python.state,
    dictationJob = { state: 'idle' },
    folder = FOLDER;
  const view = () => ({ python: { ...python, state: pythonState }, folder });
  page.finishPython = () => (pythonState = 'ready');
  const answers = {
    setup: () => view(),
    'setup/python': () => ((pythonState = holdPython ? 'installing' : 'ready'), view()),
    'setup/folder': ({ path }) => ((folder = { ...FOLDER, path }), view()),
    shortcut: body => (body ? { available: true, exists: true } : shortcut),
    preferences: body => ({ preferences: body }),
    'llama/check': () => ({ tag: 'b12359', candidates: [{ label: 'CUDA 13.5', size: 578 * 1048576 }] }),
    'llama/install': () => ({}),
    llama: () => engine.shift() ?? { state: 'done', result: { enginePath: 'C:/llama/llama-server.exe' } },
    dictation: () => {
      if (dictationJob.state !== 'running')
        return { installed: dictationJob.state === 'done', job: dictationJob, model: { bytes: 4.5e9, left: 4.5e9 } };
      dictationJob = { state: 'done' };
      return { installed: false, job: { state: 'running', received: 1e9, total: 4.5e9 } };
    },
    'dictation/download': () => ((dictationJob = { state: 'running' }), {}),
    'files/choose': ({ kind }) =>
      kind === 'directory'
        ? { path: 'E:/Modeles' }
        : file
          ? { path: 'D:/Modeles/Qwen3.5-9B-Q5_K_M.gguf', size: 6.6 * 1024 ** 3 }
          : {},
    'models/add': body => ({ profile: { id: 'q', ...body }, models: [{ id: 'q' }] }),
    'models/select': () => ({ config: { ...page.config, modelPath: 'D:/Modeles/Qwen3.5-9B-Q5_K_M.gguf' } }),
    config: body => ({ config: body }),
    remote: () => ({
      connections: [],
      active: null,
      presets: {},
      chatgpt: {},
      openrouter: {},
      claude: { library: 'ready' },
    }),
    'remote/provider': body => ({
      connections: [{ id: 'c', preset: body.provider, name: 'Claude Opus 5.5', hasKey: true }],
      active: 'c',
      status: { remote: { name: 'Claude Opus 5.5' } },
    }),
    ...routes,
  };
  page.ui = setupFirstLaunch({
    api: async (route, body) => {
      page.asked.push([route, body]);
      if (!answers[route]) throw new Error('Route introuvable : ' + route);
      return { json: async () => answers[route](body) };
    },
    node,
    icon,
    host: page.host,
    config: () => page.config,
    status: () => page.status,
    onConfig: next => (page.config = next),
    onStatus: next => (page.status = next),
    room: () => page.room,
    onRoom: kept => ((page.kept = kept), (page.room = { room: kept.room, watermark: kept.watermark })),
    onDone: preferences => page.done.push(preferences),
    root: { dataset: {}, style: { setProperty() {} } },
    // A turn of the event loop: the loops of the installation go on as the test settles.
    wait: () => new Promise(resolve => setTimeout(resolve, 0)),
  });
  page.title = () => one(page.host, 'fl-title').textContent;
  page.click = async (name, text) => {
    one(page.host, name, text).onclick();
    await settle();
  };
  page.posted = route => page.asked.filter(([at, body]) => at === route && body !== undefined).map(([, body]) => body);
  page.parts = () =>
    find(one(page.host, 'fl-main'), 'fl-row').map(row => [
      one(row, 'fl-row-name').textContent,
      under(row).find(item => /fl-state/.test(item.className))?.textContent ?? '',
    ]);
  return page;
}
/** Through « Sur cet ordinateur » to « Installation », its file chosen. */
async function toInstall(page) {
  page.ui.sync(true);
  await settle();
  await page.click('fl-card', 'Sur cet ordinateur');
  await page.click('fl-primary', 'Continuer');
  await page.click('fl-primary', 'Installer');
  await settle(40);
}

test('the steps at the top of every screen, the current one lit; the two ways, and no question of GPU or CPU', async () => {
  const page = firstLaunch();
  page.ui.sync(true);
  await settle();
  assert.equal(page.ui.shown, true);
  assert.equal(page.host.hidden, false);
  assert.deepEqual(
    find(page.host, 'fl-step').map(item => item.textContent),
    STEPS,
  );
  assert.deepEqual(
    find(page.host, 'is-current').map(item => [item.textContent, item.attributes['aria-current']]),
    [['Modèle', 'step']],
  );
  assert.equal(page.title(), 'Choisissez votre modèle');
  assert.deepEqual(
    find(page.host, 'fl-card-name').map(item => item.textContent),
    ['Sur cet ordinateur', 'En ligne'],
  );
  // Kept under way: it comes back at the next launch until « Commencer ».
  assert.deepEqual(page.posted('preferences'), [{ setup: 'open' }]);
  assert.equal(
    under(page.host).some(item => /GPU|CPU|processeur/i.test(item.textContent)),
    false,
  );
});

test('a model of this computer, up to « Commencer »: its file, the folder, the three parts, the room, the shortcut', async () => {
  const page = firstLaunch();
  page.ui.sync(true);
  await settle();
  // « Sur cet ordinateur »: the file is asked at once.
  await page.click('fl-card', 'Sur cet ordinateur');
  assert.equal(page.title(), 'Votre modèle');
  assert.deepEqual(page.posted('files/choose')[0], { kind: 'model', initialPath: '' });
  assert.deepEqual(
    find(page.host, 'fl-row-name').map(item => item.textContent),
    ['Qwen3.5-9B-Q5_K_M', 'Projecteur de vision'],
  );
  assert.deepEqual(
    find(page.host, 'fl-act').map(item => item.textContent),
    ['Localiser', 'Parcourir…'],
  );
  assert.equal(one(page.host, 'fl-primary', 'Continuer').attributes['aria-disabled'], undefined);
  await page.click('fl-primary', 'Continuer');
  assert.deepEqual(page.posted('models/add'), [
    { name: 'Qwen3.5-9B-Q5_K_M', modelPath: 'D:/Modeles/Qwen3.5-9B-Q5_K_M.gguf', projectorPath: '' },
  ]);

  // « Où ranger les modèles ? »: the folder, the room of its disk, « Localiser ».
  assert.equal(page.title(), 'Où ranger les modèles ?');
  assert.equal(one(page.host, 'fl-row-name').textContent, 'D:/Moodix/models');
  assert.match(one(page.host, 'fl-disk-legend').children[1].textContent, /^412 Go libres sur 1,8 To$/);
  await page.click('fl-act', 'Localiser');
  assert.deepEqual(page.posted('setup/folder'), [{ path: 'E:/Modeles' }]);
  assert.equal(one(page.host, 'fl-row-name').textContent, 'E:/Modeles');

  // « Installation »: a line each, in turn; all of it installed.
  await page.click('fl-primary', 'Installer');
  assert.equal(page.title(), 'Installation');
  await settle(40);
  assert.deepEqual(page.parts(), [
    ['Moteur du chat', 'Prêt'],
    ['Dictée', 'Prêt'],
    ['Python et ses librairies', 'Prêt'],
  ]);
  assert.equal(one(page.host, 'fl-whole-value').textContent, '100 %');
  assert.equal(page.config.enginePath, 'C:/llama/llama-server.exe');
  assert.equal(page.posted('llama/install').length, 1);
  assert.equal(page.posted('dictation/download').length, 1);
  assert.equal(page.posted('setup/python').length, 1);

  // « Choisissez votre salle »: the grain is Oui or Non; a grain saved before as « Film » is Oui.
  await page.click('fl-primary', 'Continuer');
  assert.equal(page.title(), 'Choisissez votre salle');
  const segments = find(page.host, 'settings-segments').find(item => item.attributes['aria-label'] === 'Grain');
  assert.deepEqual(
    segments.children.map(item => [item.textContent, item.attributes['aria-checked']]),
    [
      ['Oui', 'true'],
      ['Non', 'false'],
    ],
  );
  segments.children[1].onclick();
  assert.equal(one(page.host, 'fl-dose').disabled, true, 'Non: its dose greyed');
  assert.ok(find(page.host, 'room-grain-more').every(row => row.marks.has('is-faded')));
  assert.ok(find(page.host, 'room-grain-more').every(row => row.dataset.tip === NO_GRAIN));
  // Back to Oui: neither faded nor its bubble (a title would have stayed in data-tip, help-tips.mjs).
  const grain = () => find(page.host, 'settings-segments').find(item => item.attributes['aria-label'] === 'Grain');
  grain().children[0].onclick();
  assert.ok(find(page.host, 'room-grain-more').every(row => !row.marks.has('is-faded') && !row.dataset.tip));
  grain().children[1].onclick();
  await page.click('fl-primary', 'Continuer');
  assert.equal(page.kept.room.grain, 'aucun', 'kept as the settings keep it');

  // « Tout est prêt »: what was chosen, the shortcut checked, « Commencer » the only full button.
  assert.equal(page.title(), 'Tout est prêt');
  assert.deepEqual(
    find(page.host, 'fl-sum').map(item => item.children.map(part => part.textContent)),
    [
      ['Modèle', 'Qwen3.5-9B-Q5_K_M · sur cet ordinateur'],
      ['Dossier', 'E:/Modeles'],
      ['Installé', 'moteur du chat · dictée · Python'],
      ['Salle', 'Velours · Dernière prise · sans grain'],
    ],
  );
  const check = one(page.host, 'fl-check');
  assert.equal(check.textContent, SHORTCUT);
  assert.equal(check.attributes['aria-checked'], 'true');
  assert.equal(one(page.host, 'fl-start', 'Commencer').attributes['aria-disabled'], undefined);
  await page.click('fl-start', 'Commencer');
  assert.deepEqual(page.posted('shortcut'), [{}], 'checked: the shortcut made');
  assert.deepEqual(page.posted('preferences').at(-1), { setup: 'done' });
  assert.deepEqual(page.done, [{ setup: 'done' }]);
  assert.equal(page.host.hidden, true);
  assert.equal(page.ui.shown, false);
});

test('on line, with a key of Claude: no engine of the chat; the shortcut unchecked is not made', async () => {
  const page = firstLaunch();
  page.ui.sync(true);
  await settle();
  await page.click('fl-card', 'En ligne');
  assert.equal(page.title(), 'À quoi voulez-vous vous connecter ?');
  assert.deepEqual(
    find(page.host, 'fl-card-name').map(item => item.textContent),
    ['ChatGPT', 'Claude', 'OpenRouter'],
  );
  one(page.host, 'fl-other', 'Autre service (adresse)');
  await page.click('fl-card', 'Claude');
  assert.equal(page.title(), 'Votre clé Claude');
  // Nothing pasted: said on its screen.
  await page.click('fl-primary', 'Enregistrer');
  assert.equal(one(page.host, 'fl-error').textContent, 'Collez la clé d’API de votre Claude Console.');
  one(page.host, 'fl-input').value = 'sk-ant-essai';
  await page.click('fl-primary', 'Enregistrer');
  assert.deepEqual(page.posted('remote/provider'), [{ provider: 'claude', key: 'sk-ant-essai' }]);
  assert.equal(page.title(), 'Où ranger les modèles ?');
  await page.click('fl-primary', 'Installer');
  await settle(40);
  assert.deepEqual(page.parts(), [
    ['Dictée', 'Prêt'],
    ['Python et ses librairies', 'Prêt'],
  ]);
  assert.equal(page.posted('llama/install').length, 0);
  await page.click('fl-primary', 'Continuer');
  await page.click('fl-primary', 'Continuer');
  assert.equal(page.title(), 'Tout est prêt');
  assert.equal(find(page.host, 'fl-sum-value')[0].textContent, 'Claude Opus 5.5 · en ligne');
  await page.click('fl-check');
  assert.equal(one(page.host, 'fl-check').attributes['aria-checked'], 'false');
  await page.click('fl-start', 'Commencer');
  assert.deepEqual(page.posted('shortcut'), [], 'unchecked: no shortcut');
  assert.equal(page.done.length, 1);
});

test('« Continuer » during the installation: its pill at the top right; « Commencer » greyed with why, until the end', async () => {
  const page = firstLaunch({ holdPython: true });
  await toInstall(page);
  assert.deepEqual(page.parts().at(-1), ['Python et ses librairies', 'En cours']);
  await page.click('fl-primary', 'Continuer');
  assert.equal(page.title(), 'Choisissez votre salle');
  assert.equal(one(page.host, 'fl-pill-name').textContent, 'Installation');
  assert.match(one(page.host, 'fl-pill-value').textContent, /^\d+ %$/);
  await page.click('fl-primary', 'Continuer');
  const start = one(page.host, 'fl-start', 'Commencer');
  assert.equal(start.attributes['aria-disabled'], 'true');
  assert.match(start.dataset.tip, /^Attendez la fin de l’installation \(\d+ %\)$/);
  await page.click('fl-start', 'Commencer');
  assert.equal(page.done.length, 0, 'greyed: nothing');
  // Over: « Commencer » comes back in place, the pill goes.
  page.finishPython();
  await settle(10);
  assert.equal(start.attributes['aria-disabled'], undefined);
  assert.equal(find(page.host, 'fl-pill').length, 0);
});

test('an engine that cannot come: « Réessayer » and « Localiser un llama-server »; « Installation arrêtée » after', async () => {
  const page = firstLaunch({ engine: [{ state: 'idle' }, { state: 'error', error: NO_BUILD }] });
  await toInstall(page);
  const failed = one(page.host, 'is-error');
  assert.equal(one(failed, 'fl-row-detail').textContent, NO_BUILD);
  assert.deepEqual(
    find(failed, 'fl-act').map(item => item.textContent),
    ['Réessayer', 'Localiser un llama-server'],
  );
  assert.deepEqual(page.parts().slice(1), [
    ['Dictée', 'Prêt'],
    ['Python et ses librairies', 'Prêt'],
  ]);
  await page.click('fl-primary', 'Continuer');
  assert.equal(one(page.host, 'fl-pill-name').textContent, 'Installation arrêtée');
  // A llama-server of one's own: its part ready.
  await page.click('fl-pill');
  assert.equal(page.title(), 'Installation');
  await page.click('fl-act', 'Localiser un llama-server');
  assert.equal(page.parts()[0][1], 'Prêt');
});

test('no file chosen yet: « Continuer » greyed, its reason in its bubble; « Retour » to the two ways', async () => {
  const page = firstLaunch({ file: false });
  page.ui.sync(true);
  await settle();
  await page.click('fl-card', 'Sur cet ordinateur');
  assert.equal(one(page.host, 'fl-row-name', 'Aucun fichier choisi').textContent, 'Aucun fichier choisi');
  const next = one(page.host, 'fl-primary', 'Continuer');
  assert.deepEqual([next.attributes['aria-disabled'], next.dataset.tip], ['true', NO_FILE]);
  await page.click('fl-primary', 'Continuer');
  assert.deepEqual(page.posted('models/add'), []);
  await page.click('fl-back', 'Retour');
  assert.equal(page.title(), 'Choisissez votre modèle');
});

test('where Python cannot be prepared (a Mac), its line is not there', async () => {
  const page = firstLaunch({ python: { available: false, state: 'idle', bytes: 0 } });
  page.ui.sync(true);
  await settle();
  await page.click('fl-card', 'En ligne');
  await page.click('fl-card', 'Claude');
  one(page.host, 'fl-input').value = 'sk-ant-essai';
  await page.click('fl-primary', 'Enregistrer');
  await page.click('fl-primary', 'Installer');
  await settle(40);
  assert.deepEqual(page.parts(), [['Dictée', 'Prêt']]);
  assert.equal(page.posted('setup/python').length, 0);
});

test('under way at an earlier launch, its model chosen: it goes on from « Installation »', async () => {
  const page = firstLaunch({ config: { enginePath: 'C:/llama/llama-server.exe', modelPath: 'D:/Modeles/Gemma.gguf' } });
  page.ui.sync(true, { resume: true });
  await settle(40);
  assert.equal(page.title(), 'Installation');
  assert.deepEqual(page.posted('preferences'), [], 'kept « open » already');
  assert.deepEqual(page.parts(), [
    ['Moteur du chat', 'Prêt'],
    ['Dictée', 'Prêt'],
    ['Python et ses librairies', 'Prêt'],
  ]);
  assert.equal(page.posted('llama/install').length, 0, 'its engine there already');
});

for (const inFlight of [false, true]) {
  test(`changing the folder rechecks dictation after its ${inFlight ? 'pending' : 'completed'} check`, async () => {
    let folder = FOLDER.path;
    const folders = ['E:/A', 'E:/B'], installed = new Set([FOLDER.path, 'E:/A']);
    const oldCheck = Promise.withResolvers(), newDownload = Promise.withResolvers();
    const page = firstLaunch({
      config: { modelPath: 'C:/chat.gguf', enginePath: 'C:/llama-server.exe' },
      python: { available: false, state: 'idle', bytes: 0 },
      routes: {
        'files/choose': () => ({ path: folders.shift() }),
        'setup/folder': ({ path }) => ({ folder: { path: (folder = path) }, python: { available: false } }),
        dictation: async () => {
          const present = installed.has(folder);
          if (inFlight && folder === 'E:/A') await oldCheck.promise;
          return { installed: present, job: { state: 'idle' } };
        },
        'dictation/download': async () => {
          await newDownload.promise;
          installed.add(folder);
        },
      },
    });
    page.ui.sync(true, { resume: true });
    await settle();
    await page.click('fl-back', 'Retour');
    await page.click('fl-act', 'Localiser');
    await page.click('fl-primary', 'Installer');
    if (!inFlight) assert.deepEqual(page.parts().at(-1), ['Dictée', 'Prêt']);
    await page.click('fl-back', 'Retour');
    await page.click('fl-act', 'Localiser');
    await page.click('fl-primary', 'Installer');
    oldCheck.resolve();
    await settle();
    try {
      assert.deepEqual(page.parts().at(-1), ['Dictée', 'En cours']);
      await page.click('fl-primary', 'Continuer');
      await page.click('fl-primary', 'Continuer');
      assert.equal(one(page.host, 'fl-start').attributes['aria-disabled'], 'true');
    } finally {
      newDownload.resolve();
    }
    await settle();
    assert.ok(installed.has('E:/B'));
    assert.equal(one(page.host, 'fl-start').attributes['aria-disabled'], undefined);
  });
}

test('resuming a remote setup allows going back and choosing a service', async () => {
  const page = firstLaunch({ status: { remote: { id: 'my-service', name: 'Mon service' } } });
  page.ui.sync(true, { resume: true });
  await settle();
  await page.click('fl-back', 'Retour');
  await page.click('fl-back', 'Retour');
  await page.click('fl-card', 'Claude');
  one(page.host, 'fl-input').value = 'sk-ant-essai';
  await page.click('fl-primary', 'Enregistrer');
  assert.equal(page.title(), 'Où ranger les modèles ?');
  assert.deepEqual(page.posted('remote/provider'), [{ provider: 'claude', key: 'sk-ant-essai' }]);
});

test('without a native picker the GGUF, projector, models folder and llama-server paths can be typed', async () => {
  const page = firstLaunch({
    engine: [{ state: 'error', error: NO_BUILD }, { state: 'error', error: NO_BUILD }],
    routes: {
      'files/choose': () => {
        throw Object.assign(new Error('Aucun sélecteur disponible (zenity ou kdialog). Vous pouvez saisir le chemin directement.'), { status: 503 });
      },
    },
  });
  const enterPath = async path => {
    one(page.host, 'fl-input').value = path;
    await page.click('fl-primary', 'Valider');
  };
  page.ui.sync(true);
  await settle();
  await page.click('fl-card', 'Sur cet ordinateur');
  await enterPath('/home/test/Mon modèle.gguf');
  await page.click('fl-act', 'Parcourir…');
  await enterPath('/home/test/mmproj.gguf');
  await page.click('fl-primary', 'Continuer');
  assert.deepEqual(page.posted('models/add'), [{
    name: 'Mon modèle', modelPath: '/home/test/Mon modèle.gguf', projectorPath: '/home/test/mmproj.gguf',
  }]);
  await page.click('fl-act', 'Localiser');
  await enterPath('/mnt/modeles');
  assert.deepEqual(page.posted('setup/folder'), [{ path: '/mnt/modeles' }]);
  await page.click('fl-primary', 'Installer');
  await page.click('fl-act', 'Localiser un llama-server');
  await enterPath('/usr/local/bin/llama-server');
  assert.equal(page.config.enginePath, '/usr/local/bin/llama-server');
  assert.deepEqual(page.parts()[0], ['Moteur du chat', 'Prêt']);
});

test('the room of a disk: « 412 Go »; read on the nearest folder that is there', async () => {
  assert.equal(spaceText(412 * 1024 ** 3), '412 Go');
  const read = [];
  const space = await diskSpace('D:/Moodix/models/pas-encore', {
    statfs: async at => {
      read.push(at);
      if (/pas-encore/.test(at)) throw Object.assign(new Error('absent'), { code: 'ENOENT' });
      return { bavail: 100n, bsize: 4096n, blocks: 1000n };
    },
  });
  assert.equal(read.length, 2);
  assert.deepEqual(space, { free: 409600, total: 4096000, disk: process.platform === 'win32' ? 'D:' : '/' });
});

test('Python as the first launch sees it: prepared on Windows and Linux x64, not on a Mac; one of the user’s is ready', async () => {
  const generation = (pythonPath = '', prepared = false) => ({
    config: { pythonPath },
    environment: { status: () => ({ state: 'idle', progress: '', error: '' }), prepared: async () => prepared },
  });
  assert.equal((await pythonView(generation(), { platform: 'win32', arch: 'x64' })).available, true);
  assert.equal((await pythonView(generation(), { platform: 'linux', arch: 'x64' })).available, true);
  assert.equal((await pythonView(generation(), { platform: 'darwin', arch: 'arm64' })).available, false);
  assert.equal((await pythonView(generation('', true), { platform: 'win32', arch: 'x64' })).state, 'ready');
  const own = await pythonView(generation('C:/Python/python.exe'), { platform: 'darwin', arch: 'arm64' });
  assert.deepEqual([own.available, own.state, own.bytes], [true, 'ready', 0]);
});
