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
  const install = source.slice(source.indexOf('async function installUpdate('), source.indexOf('let firstLaunch = null;'));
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
    controls + '\n' + session + '\n' + install + '\nthis.updateControls=updateControls;this.installUpdate=installUpdate;',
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
    aside,
  };
  const context = { state, $: id => fields[id], compactSession: module.compactSession };
  runInNewContext(source.slice(source.indexOf('function sessionOfPage('), source.indexOf('let historyWrite')) + ';this.sessionOfPage=sessionOfPage;', context);
  const kept = context.sessionOfPage();
  assert.equal(kept.revision, 3);
  assert.deepEqual([kept.aside.conversationId, kept.aside.prompt, kept.aside.title], [aside.conversationId, 'et un loup', 'Un renard']);
  // With the history, the one set aside is on the disk: not kept twice.
  state.saveHistory = true;
  assert.equal(context.sessionOfPage().aside, undefined);

  // (0.6.293) The draft goes whole: the videos joined, the numbers of its images, the project it is in. A
  // conversation not sent yet is in no list of the history: it came back in « Sans projet », without its videos.
  const video = { id: 'e5555555-5555-4555-8555-555555555555', label: '#ref3', name: 'plage.mp4' },
    image = { name: 'chat.png', url: 'data:image/png;base64,iVBORw0KGgo=', ref: '#ref4' };
  Object.assign(state, { saveHistory: false, videos: [video], images: [image], projectId: 'voyage-2' });
  aside.draft.videos = [{ ...video, label: '#ref7' }];
  const whole = JSON.parse(JSON.stringify(context.sessionOfPage()));
  assert.deepEqual([whole.videos, whole.projectId, whole.images[0].ref], [[video], 'voyage-2', '#ref4']);
  assert.deepEqual(whole.aside.videos, [{ ...video, label: '#ref7' }]);
  // Before any project is chosen, and for a page that never joined a video: « Sans projet », none.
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
  const [source, html, css] = await Promise.all([read('app.js'), read('index.html'), read('moodix.css')]);
  // The page: the name on its row, then one row that holds the line of the state and the offer, in the same cell.
  const at = html.indexOf('<section id="settings-update"'),
    block = html.slice(at, html.indexOf('</section>', at));
  assert.match(block, /^<section[^>]*><p class="settings-update-name">.*<\/p><div class="settings-update-row">/);
  const row = block.slice(block.indexOf('<div class="settings-update-row">'));
  assert.ok(row.indexOf('class="settings-update-line"') < row.indexOf('id="settings-update-offer"'));
  assert.match(row, /id="settings-update-checked"[\s\S]*id="settings-update-check"[\s\S]*id="settings-update-install"/);
  const rule = selector => {
    const at = css.indexOf(selector + ' {');
    assert.ok(at >= 0, selector);
    return css.slice(at, css.indexOf('}', at));
  };
  assert.match(rule('#settings .settings-update-row'), /grid-template: 32px \/ minmax\(0, 1fr\)/);
  assert.match(rule('#settings .settings-update-row > *'), /grid-area: 1 \/ 1/);
  assert.match(rule('#settings .settings-update-name'), /height: 17px[\s\S]*white-space: nowrap/);
  assert.match(rule('#settings .settings-update-line small'), /white-space: nowrap[\s\S]*text-overflow: ellipsis/);
  // What is not shown keeps its place: the dot of an update, the line under « Mettre à jour Moodix ».
  assert.match(rule('#settings .settings-update-dot'), /visibility: hidden/);
  assert.match(
    rule('#settings .settings-update:has(#settings-update-offer:not([hidden])) .settings-update-line'),
    /visibility: hidden/,
  );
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
    context = { $: get, state, api: async () => answer(), Date };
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
