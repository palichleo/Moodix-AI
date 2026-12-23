import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import * as sessionCopies from '../public/session-copies.mjs';

// The top bar of « Salle obscure » (0.6.0), which takes the place of the sidebar (sidebar-rows.mjs
// before): what those tests checked of the places, the library and the model, now on the top bar.
const read = async name => (await readFile(new URL('../public/' + name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');

test('a page of its own: the conversation kept first, then the library on screen, on a project or on all', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    state = { status: {}, view: 'chat' },
    shown = [];
  let rendered = 0;
  const context = {
    libraryUI: { show: options => shown.push(options) },
    ...sessionCopies,
    state,
    document: { body: { dataset: { chat: 'open' } } },
    $: () => ({ setAttribute() {} }),
    updateControls() {},
    notice() {},
    sayInput() {},
    assetsUI: { flush: async () => true },
    dejaGardee: () => false,
    persistConversation: async () => true,
    requestSettingsClose: action => action(),
    projectUI: { render: () => rendered++ },
  };
  runInNewContext(
    source.slice(source.indexOf('function showLibrary('), source.indexOf('async function newConversation(')) +
      ';this.page=showLibrary;',
    context,
  );
  await context.page();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(state.view, 'library');
  assert.equal(state.libraryProject, 'all');
  assert.equal(rendered, 1);
  assert.equal(context.document.body.dataset.chat, undefined);
  // On a project: the library on it.
  await context.page({ project: 'p1' });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(state.view, 'library');
  assert.equal(state.libraryProject, 'p1');
  assert.deepEqual(
    shown.map(options => options.project),
    [undefined, 'p1'],
  );
  // (0.6.841, Léo le 05/12) From the Studio, the small window of the conversation stays open over the Archives (it
  // was folded on the way); from the Chat, above, there is none.
  state.view = 'studio';
  context.document.body.dataset.chat = 'open';
  await context.page();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(state.view, 'library');
  assert.equal(context.document.body.dataset.chat, 'open');
});

test('(0.6.942) a tab lights at the press, not once the page has changed; one pressed while the Archives open comes after them', async () => {
  const source = await read('app.js'),
    parts = {},
    $ = id =>
      (parts[id] ??= {
        attributes: {},
        style: {},
        offsetWidth: 100,
        setAttribute(name, value) {
          this.attributes[name] = value;
        },
        focus() {},
        scrollTo() {},
      }),
    current = () => ['chat', 'studio', 'library'].filter(view => $(view + '-open').attributes['aria-current'] === 'page'),
    tick = () => new Promise(resolve => setTimeout(resolve, 0)),
    state = { status: {}, view: 'studio', screensRead: true },
    views = [];
  let kept;
  const context = {
    ...sessionCopies,
    state,
    $,
    document: { body: { dataset: {} }, documentElement: { dataset: {} }, visibilityState: 'hidden' },
    libraryUI: { show() {} },
    studioUI: {},
    queueMicrotask,
    updateControls: () => state.placeAsked && context.asked(),
    notice() {},
    sayInput() {},
    refreshFilms() {},
    assetsUI: { flush: async () => true },
    dejaGardee: () => false,
    persistConversation: () => new Promise(resolve => (kept = resolve)),
    requestSettingsClose: action => action(),
    projectUI: { render: () => views.push(state.view), held: () => Boolean(state.loadingHistory) },
  };
  runInNewContext(
    source.slice(source.indexOf('function showLibrary('), source.indexOf('async function newConversation(')) + ';this.asked=goAsked;',
    context,
  );
  // The Archives pressed, the conversation being kept: their tab already, the page still the Studio.
  $('library-open').onclick();
  await tick();
  assert.deepEqual([current(), state.view], [['library'], 'studio']);
  // The Chat pressed meanwhile: its tab; it opens once the Archives did (the press was lost).
  $('chat-open').onclick();
  assert.deepEqual([current(), state.view], [['chat'], 'studio']);
  kept(true);
  await tick();
  assert.deepEqual([current(), state.view, views], [['chat'], 'chat', ['library', 'chat']]);
  assert.equal(state.placeAsked, null);
  // A conversation that cannot be kept: the page stays where it is, and the light goes back under its tab.
  $('library-open').onclick();
  await tick();
  kept(false);
  await tick();
  assert.deepEqual([current(), state.view], [['chat'], 'chat']);
});

test('(21/12) in the Archives, the button keeps its word, their icon and the tabs lead back to the face left', async () => {
  const source = await read('app.js'),
    parts = {},
    $ = id =>
      (parts[id] ??= {
        attributes: {},
        setAttribute(name, value) {
          this.attributes[name] = value;
        },
        focus() {},
        scrollTo() {},
        replaceChildren() {},
      }),
    // The face the button shows (chat/menus.css: neither the one on screen nor the one left).
    word = () => ['chat', 'studio'].filter(view => $(view + '-open').attributes['aria-current'] !== 'page' && $(view + '-open').attributes['data-left'] !== 'true').join(),
    tip = () => $('library-open').attributes.title,
    tick = () => new Promise(resolve => setTimeout(resolve, 0)),
    state = { status: {}, view: 'studio', screensRead: true, conversationId: 'a' },
    asked = [];
  const context = {
    ...sessionCopies,
    state,
    $,
    document: { body: { dataset: {} }, documentElement: { dataset: {} }, visibilityState: 'hidden' },
    libraryUI: { show() {} },
    studioUI: { bobine: () => ({ desk: () => null }), open: async () => {} },
    queueMicrotask,
    updateControls() {},
    notice() {},
    sayInput() {},
    refreshFilms() {},
    assetsUI: { flush: async () => true },
    dejaGardee: () => false,
    persistConversation: async () => true,
    requestSettingsClose: action => action(),
    projectUI: { render() {}, held: () => false },
    loadConversation: async (id, { behind = false } = {}) => {
      asked.push([id, behind]);
      state.conversationId = id;
      if (!behind) state.view = 'chat';
    },
    goHome: project => asked.push(['accueil', project]),
    newConversation: async (project, { behind = false } = {}) => {
      asked.push([project, behind]);
      state.conversationId = null;
    },
  };
  // (Up to the logo, whose goHome is told here.)
  runInNewContext(
    source.slice(source.indexOf('function showLibrary('), source.indexOf('/**\n * The logo, from any view')) + ';this.open=openInFace;this.back=backFromLibrary;',
    context,
  );
  const archives = async () => {
    $('library-open').onclick();
    await tick();
  };
  await archives();
  assert.deepEqual([state.view, word(), tip()], ['library', 'chat', 'Revenir au Studio']);
  await archives();
  assert.deepEqual([state.view, word(), tip()], ['studio', 'chat', 'Archives']);
  state.view = 'chat';
  await archives();
  assert.deepEqual([state.view, word(), tip()], ['library', 'studio', 'Revenir au Chat']);
  // A tab, from the Archives left for from the Chat: as before.
  await context.open('b');
  assert.deepEqual(asked.splice(0), [['b', false]]);
  // Left from the Studio: the conversation changes behind the Archives, then the Studio comes; a new one too.
  state.view = 'studio';
  await archives();
  await context.open('c');
  assert.deepEqual([asked.splice(0), state.view], [[['c', true]], 'studio']);
  await archives();
  await context.open(null, 'p1');
  assert.deepEqual([asked.splice(0), state.view], [[['p1', true]], 'studio']);
  // Opened straight in the Archives, no face left: the Chat.
  Object.assign(state, { view: 'library', face: undefined });
  context.back();
  await tick();
  assert.equal(state.view, 'chat');
});

test('the accueil is a new conversation in the project in hand, from any view (16/11)', async () => {
  const app = await read('app.js'),
    source = app.slice(app.indexOf('function goHome('), app.indexOf('// (0.6.588) Asked by the window of Moodix'));
  for (const [view, libraryProject, project] of [
    ['studio', undefined, 'p1'],
    ['chat', undefined, 'p1'],
    // The Pellicule of one project: the accueil of that project; of all of them, the conversation's.
    ['library', 'p2', 'p2'],
    ['library', 'all', 'p1'],
  ]) {
    const state = { view, projectId: 'p1', libraryProject },
      done = [];
    const context = {
      state,
      document: { body: { dataset: { chat: 'open' } } },
      requestSettingsClose: run => run(),
      switchView: async (kind, apply) => {
        done.push(['view', kind]);
        apply();
      },
      projectUI: { render() {} },
      updateControls() {},
      newConversation: async into => done.push(['new', into]),
    };
    runInNewContext(source + '\nthis.goHome = goHome;', context);
    context.goHome();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(done, [['view', 'chat'], ['new', project]], view);
    // « + Nouvelle conversation » of the Pellicule: the welcome in the project it names.
    done.length = 0;
    state.view = view;
    context.goHome('p3');
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(done, [['view', 'chat'], ['new', 'p3']], view + ', a project named');
    assert.equal(state.view, 'chat');
    assert.equal(context.document.body.dataset.chat, undefined, 'the chat of the Studio is folded');
  }
  // Nothing while the application updates or closes.
  const busy = { state: { view: 'studio', updating: true }, requestSettingsClose: () => assert.fail('not while it updates') };
  runInNewContext(source + '\nthis.goHome = goHome;', busy);
  busy.goHome();
});
