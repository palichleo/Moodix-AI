import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import * as module from '../public/update-ui.mjs';
import * as sessionCopies from '../public/session-copies.mjs';
import * as chatVideos from '../public/chat-videos.mjs';
test('install click sends the session once and reloads only when a replacement server is ready', async () => {
  assert.equal(typeof module.installFromButton, 'function');
  let sent = 0,
    reads = 0,
    reloaded = 0;
  const progress = [];
  await module.installFromButton({
    token: 'old-token',
    session: { prompt: 'draft' },
    api: async (route, body) => {
      if (body) {
        assert.equal(route, 'updates/install');
        assert.equal(body.session.prompt, 'draft');
        sent++;
        return Response.json({ state: 'preparing' });
      }
      return Response.json({ state: 'preparing' });
    },
    bootstrap: async () =>
      ++reads === 1 ? { token: 'old-token', updating: true } : { token: 'new-token', updating: false },
    pause: async () => {},
    onProgress: message => progress.push(message),
    reload: () => {
      reloaded++;
    },
  });
  assert.equal(sent, 1);
  assert.equal(reloaded, 1);
  assert.equal(reads, 2);
  assert.ok(progress.length > 0);
});
test('a busy server keeps the click: the install is asked again until it can start', async () => {
  let asked = 0,
    reloaded = 0;
  const progress = [];
  await module.installFromButton({
    token: 'old',
    session: { prompt: 'draft' },
    api: async (route, body) => {
      if (body) {
        asked++;
        if (asked < 3)
          throw Object.assign(new Error('Attendez la fin de l’opération en cours avant la mise à jour.'), {
            status: 409,
            busy: true,
          });
        return Response.json({ state: 'preparing' });
      }
      return Response.json({ state: 'restarting' });
    },
    bootstrap: async () => ({ token: 'new', updating: false }),
    pause: async () => {},
    onProgress: message => progress.push(message),
    reload: () => {
      reloaded++;
    },
  });
  assert.equal(asked, 3);
  assert.equal(reloaded, 1);
  assert.ok(progress.some(message => /démarrera ensuite/.test(message)));
  // Another refusal (no update to install) is said at once.
  await assert.rejects(
    module.installFromButton({
      token: 'old',
      session: {},
      api: async () => {
        throw Object.assign(new Error('Aucune mise à jour installable.'), { status: 409 });
      },
      bootstrap: async () => ({ token: 'old' }),
      pause: async () => {},
      onProgress() {},
    }),
    /Aucune mise à jour installable/,
  );
});
test('a failed install surfaces its error and leaves the current page and draft intact', async () => {
  assert.equal(typeof module.installFromButton, 'function');
  let reloaded = false;
  await assert.rejects(
    module.installFromButton({
      token: 'old',
      session: { prompt: 'keep' },
      api: async (_route, body) =>
        Response.json(body ? { state: 'preparing' } : { state: 'error', error: 'Download failed' }),
      bootstrap: async () => ({ token: 'old', updating: false }),
      pause: async () => {},
      onProgress() {},
      reload: () => {
        reloaded = true;
      },
    }),
    /Download failed/,
  );
  assert.equal(reloaded, false);
});

test('download failure keeps configuration, file selection and composer controls usable', async () => {
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const controls = source.slice(
    source.indexOf('function updateControls()'),
    source.indexOf('async function checkUpdates('),
  );
  const install = source.slice(source.indexOf('async function installUpdate('), source.indexOf('function updateControls()'));
  // (21/12) What another conversation holds (workHeld) and the registry of turns (busyHere, turnOf…): none here.
  const turns = source.slice(source.indexOf('function workHeld('), source.indexOf('function beginWork('));
  // What the session of an update keeps of the page (0.6.103: with its revision, and the conversation set aside).
  const session = source.slice(source.indexOf('function sessionOfPage('), source.indexOf('let historyWrite'));
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id))
      nodes.set(id, {
        disabled: false,
        value: '',
        textContent: '',
        open: false,
        hidden: false,
        children: [],
        dataset: {},
        classList: { toggle() {}, contains: () => false },
        setAttribute() {},
        replaceChildren() {},
        append() {},
        close() {
          this.open = false;
        },
        showModal() {
          this.open = true;
        },
      });
    return nodes.get(id);
  };
  for (const id of ['settings-open', 'settings-close', 'image-input', 'model-path', 'prompt', 'send']) get(id);
  const state = {
    status: { state: 'stopped', busy: false, logs: [] },
    connected: true,
    config: {},
    messages: [],
    images: [],
    videos: [],
    token: 'old',
  };
  const context = {
    ...sessionCopies,
    ...chatVideos,
    projectUI: { sync() {} },
    // (0.6.510) The cards of the films say what they wait for (public/film-card.mjs).
    tuneFilms() {},
    assetsUI: { setBusy() {} },
    // (0.6.800) The settings close and keep what they hold in hand before an update: nothing here.
    leaveSettings: async () => {},
    // (0.6.802) The buttons of « Ordinateur et moteurs », greyed with their reason: not what is checked here.
    engineControls() {},
    // No answer goes on: a message written now does not wait for it.
    peutAttendre: () => false,
    compactSession: module.compactSession,
    state,
    $: get,
    document: {
      // The room reads on the root whether a generation runs (0.6.0).
      documentElement: { dataset: {} },
      querySelectorAll: selector => (selector === 'button,input,textarea,select' ? [...nodes.values()] : []),
    },
    labels: { stopped: 'Stopped' },
    icon: () => ({}),
    node: () => ({}),
    moodixMark: () => [],
    workflowsUI: { setBusy() {} },
    persistConversation: async () => true,
    historyWrite: Promise.resolve(),
    installFromButton: module.installFromButton,
    api: async (_route, body) =>
      Response.json(body ? { state: 'preparing' } : { state: 'error', error: 'Download failed' }),
    notice: () => {},
    refreshStatus: async () => context.updateControls(),
  };
  runInNewContext(
    controls + '\n' + turns + '\n' + session + '\n' + install + '\nthis.updateControls=updateControls;this.installUpdate=installUpdate;',
    context,
  );
  await context.installUpdate();
  for (const id of ['settings-open', 'settings-close', 'image-input', 'model-path', 'prompt', 'send'])
    assert.equal(!!get(id).disabled, id === 'send', id + ' availability after failure');
  assert.equal(state.updating, false);
  // The failure stays in the panel, with « Réessayer » (etats-maquette.md, 56); closing it, the
  // page is as it was.
  assert.equal(get('update-dialog').open, true);
  assert.equal(get('update-failure').hidden, false);
  assert.equal(get('update-failure-text').textContent, 'Download failed');
  // « Envoyer » greyed by its empty box only: what « Régénérer » reads first is not held (0.6.90).
  assert.equal(state.sendHeld, false);
  get('prompt').value = 'Un renard';
  state.connected = false;
  context.updateControls();
  assert.deepEqual([state.sendHeld, get('send').disabled], [true, true], 'the server away: held, whatever the message');
  state.connected = true;
  context.updateControls();
  assert.deepEqual([state.sendHeld, get('send').disabled], [false, false]);
});

test('what an update or « Redémarrer » keeps of the page: the revision read, and without the history the conversation set aside (0.6.103)', async () => {
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const fields = { prompt: { value: 'un brouillon' }, 'conversation-title': { textContent: 'Un chat roux' } };
  const aside = {
    conversationId: 'b2222222-2222-4222-8222-222222222222',
    projectId: 'inbox',
    messages: [{ role: 'user', content: 'Un renard' }],
    archiveSnapshot: null,
    conversationInstructions: '',
    title: 'Un renard',
    draft: { text: 'et un loup', images: [], videos: [] },
  };
  const state = {
    saveHistory: false,
    conversationId: 'a1111111-1111-4111-8111-111111111111',
    messages: [{ role: 'user', content: 'Un chat roux' }],
    archiveSnapshot: null,
    images: [],
    thinking: true,
    revisions: new Map([['a1111111-1111-4111-8111-111111111111', 3]]),
    // (21/12) Several set aside at once (state.asides): the last one with messages is the one kept (the server keeps
    // one); one set aside after it with nothing in it yet does not take its place.
    asides: new Map([
      [aside.conversationId, aside],
      ['c3333333-3333-4333-8333-333333333333', { conversationId: 'c3333333-3333-4333-8333-333333333333', messages: [], draft: { text: '' } }],
    ]),
  };
  const context = { state, $: id => fields[id], compactSession: module.compactSession };
  runInNewContext(source.slice(source.indexOf('function sessionOfPage('), source.indexOf('let historyWrite')) + ';this.sessionOfPage=sessionOfPage;', context);
  const kept = context.sessionOfPage();
  assert.equal(kept.revision, 3);
  assert.deepEqual([kept.aside.conversationId, kept.aside.prompt, kept.aside.title], [aside.conversationId, 'et un loup', 'Un renard']);
  // (21/12) One set aside later with messages: that one, the last.
  const later = { ...aside, conversationId: 'd4444444-4444-4444-8444-444444444444', title: 'Un loup', draft: { text: 'gris', images: [], videos: [] } };
  state.asides.set(later.conversationId, later);
  assert.deepEqual([context.sessionOfPage().aside.conversationId, context.sessionOfPage().aside.prompt], [later.conversationId, 'gris']);
  state.asides.delete(later.conversationId);
  // With the history, the one set aside is on the disk: not kept twice.
  state.saveHistory = true;
  assert.equal(context.sessionOfPage().aside, undefined);

  // (0.6.293) The draft goes whole: the videos joined, the numbers of its images, the project it is in. A
  // conversation not sent yet is in no list of the history: it came back in « Default project », without its videos.
  const video = { id: 'e5555555-5555-4555-8555-555555555555', label: '#ref3', name: 'plage.mp4' },
    image = { name: 'chat.png', url: 'data:image/png;base64,iVBORw0KGgo=', ref: '#ref4' };
  Object.assign(state, { saveHistory: false, videos: [video], images: [image], projectId: 'voyage-2' });
  aside.draft.videos = [{ ...video, label: '#ref7' }];
  const whole = JSON.parse(JSON.stringify(context.sessionOfPage()));
  assert.deepEqual([whole.videos, whole.projectId, whole.images[0].ref], [[video], 'voyage-2', '#ref4']);
  assert.deepEqual(whole.aside.videos, [{ ...video, label: '#ref7' }]);
  // Before any project is chosen, and for a page that never joined a video: « Default project », none.
  Object.assign(state, { videos: undefined, projectId: undefined });
  const bare = JSON.parse(JSON.stringify(context.sessionOfPage()));
  assert.deepEqual([bare.videos, bare.projectId], [[], 'inbox']);

  // A page of an older version reloaded keeps the same in its tab (keepForReload), its project too (0.6.293).
  const stored = new Map(),
    reloading = {
      state: { ...state, videos: [video], images: [{ ...image, source: {} }], projectId: 'voyage-2', historyItems: [], view: 'chat' },
      $: id => fields[id],
      sessionStorage: { setItem: (key, value) => stored.set(key, value) },
      RESUME: 'reprise',
    },
    start = source.indexOf('function keepForReload(');
  runInNewContext(source.slice(start, source.indexOf('/**', start)) + ';this.keepForReload=keepForReload;', reloading);
  reloading.keepForReload();
  const tab = JSON.parse(stored.get('reprise'));
  assert.deepEqual([tab.projectId, tab.videos, tab.images], ['voyage-2', [video], [image]]);
});

test('(0.6.803) the block of the update: two fixed rows in every state, a few words on one line', async () => {
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const read = name => readFile(new URL('../public/' + name, import.meta.url), 'utf8');
  const source = await read('app.js');
  // The words (app.js): short, the whole sentence in the bubble.
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id))
      nodes.set(id, {
        textContent: '',
        hidden: false,
        disabled: false,
        dataset: {},
        title: '',
        classList: { toggle() {} },
        setAttribute() {},
      });
    return nodes.get(id);
  };
  let answer = () => Response.json({ available: false });
  const state = { version: '0.6.803' },
    context = { $: get, state, api: async () => answer(), Date, updateCheckLine: module.updateCheckLine };
  const from = source.indexOf('function newerThanInstalled('),
    start = source.indexOf('async function checkUpdates(');
  runInNewContext(
    source.slice(from, source.indexOf('\n}', from) + 2) +
      source.slice(start, source.indexOf('\n}', start) + 2) +
      ';this.checkUpdates = checkUpdates;',
    context,
  );
  const line = get('settings-update-checked'),
    said = () => [get('settings-update').dataset.state, line.textContent, line.dataset.tip];
  // Looking: said at once, and the button held.
  let reached;
  answer = () => new Promise(resolve => (reached = resolve));
  const looking = context.checkUpdates({ refresh: true });
  assert.deepEqual(said(), ['checking', 'Recherche…', 'Recherche d’une mise à jour de Moodix…']);
  assert.equal(get('settings-update-check').disabled, true);
  reached(Response.json({ available: false }));
  await looking;
  assert.deepEqual([said()[0], said()[2], get('settings-update-check').disabled], ['current', undefined, false]);
  assert.match(line.textContent, /^À jour · vérifié à \d\d:\d\d$/);
  assert.equal(get('settings-update-offer').hidden, true);
  // A look that failed.
  answer = () => Promise.reject(new TypeError('offline'));
  await context.checkUpdates({ refresh: true });
  assert.deepEqual(said(), ['current', 'Vérification impossible', 'Vérification impossible (hors ligne ?)']);
  // (19/12) The server answered, but its source did not (a 404: no version published): never « À jour ».
  answer = () => Response.json({ available: false, error: 'La source de https://x/canal.json répond 404.' });
  await context.checkUpdates({ refresh: true });
  assert.deepEqual(said(), [
    'current',
    'Vérification impossible',
    'Vérification impossible : La source de https://x/canal.json répond 404.',
  ]);
  // The look of the launch not answered yet: nothing said.
  answer = () => Response.json({ available: false, checked: false });
  await context.checkUpdates();
  assert.deepEqual(said(), ['current', '', undefined]);
  // An update: the offer in the place of the line, which says nothing.
  answer = () => Response.json({ available: true, version: '0.6.999' });
  await context.checkUpdates({ refresh: true });
  assert.deepEqual(said(), ['available', '', undefined]);
  const text = id => get(id).textContent;
  assert.deepEqual(
    [get('settings-update-offer').hidden, text('settings-version'), text('settings-update-status')],
    [false, '0.6.999', ' est disponible'],
  );
});

test('a program of development (x.y.z-dev) is older than its release and than any newer version', async () => {
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const from = source.indexOf('function newerThanInstalled('),
    state = { version: '' },
    context = { state };
  runInNewContext(source.slice(from, source.indexOf('\n}', from) + 2) + ';this.newer = newerThanInstalled;', context);
  const newer = (installed, offered) => ((state.version = installed), context.newer(offered));
  assert.equal(newer('0.7.0-dev', '9.9.999'), true);
  assert.equal(newer('0.7.0-dev', '0.7.0'), true);
  assert.equal(newer('0.7.0', '0.7.0-dev'), false);
  assert.equal(newer('0.7.0-dev', '0.7.0-dev'), false);
  assert.equal(newer('0.7.0-dev', '0.6.999'), false);
  assert.equal(newer('0.6.947', '0.6.948'), true);
  assert.equal(newer('0.6.947', '0.6.947'), false);
  assert.equal(newer('0.6.947', 'b13010'), false);
});
test('the line under the version never says « À jour » for a look that failed or has not answered', () => {
  const { updateCheckLine } = module;
  assert.deepEqual(updateCheckLine({ available: false }, '15:48'), {
    words: 'À jour · vérifié à 15:48',
    whole: '',
    checked: true,
  });
  // The source answered 404 (no version published), or did not answer: said, the reason in the bubble.
  const failed = updateCheckLine({ available: false, error: 'La source de https://x/canal.json répond 404.' }, '15:48');
  assert.equal(failed.words, 'Vérification impossible');
  assert.match(failed.whole, /répond 404/);
  assert.equal(failed.checked, true);
  // The look of the launch has not answered yet: nothing said, not counted as done.
  assert.deepEqual(updateCheckLine({ available: false, checked: false }, '15:48'), {
    words: '',
    whole: '',
    checked: false,
  });
  // An update offered: the line is left to the offer.
  assert.equal(updateCheckLine({ available: true, error: 'x' }, '15:48').words, '');
});
