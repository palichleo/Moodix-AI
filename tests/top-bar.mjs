import assert from 'node:assert/strict';
import test from 'node:test';
import { vues } from '../public/fenetre/vues.mjs';
import { assembler, poserLeMonde } from './fixtures/axolithe.mjs';

// The top bar of « Salle obscure » (0.6.0), which takes the place of the sidebar (sidebar-rows.mjs
// before): what those tests checked of the places, the library and the model, now on the top bar.
/** La page, hors de vue : elle change de lieu d'un coup. */
function poserLaPage(t, plus = {}) {
  const document = { body: { dataset: {} }, documentElement: { dataset: {} }, visibilityState: 'hidden', ...plus };
  poserLeMonde({ document }, t);
  return document;
}

test('a page of its own: the conversation kept first, then the library on screen, on a project or on all', async t => {
  const state = { status: {}, view: 'chat' },
    shown = [];
  let rendered = 0;
  const context = {
    libraryUI: { show: options => shown.push(options) },
    state,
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
  const { body } = poserLaPage(t, { body: { dataset: { chat: 'open' } } });
  const { showLibrary } = vues(context);
  await showLibrary();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(state.view, 'library');
  assert.equal(state.libraryProject, 'all');
  assert.equal(rendered, 1);
  assert.equal(body.dataset.chat, undefined);
  // On a project: the library on it.
  await showLibrary({ project: 'p1' });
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
  body.dataset.chat = 'open';
  await showLibrary();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(state.view, 'library');
  assert.equal(body.dataset.chat, 'open');
});

test('(0.6.942) a tab lights at the press, not once the page has changed; one pressed while the Archives open comes after them', async t => {
  const parts = {},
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
    state,
    $,
    libraryUI: { show() {} },
    studioUI: {},
    updateControls: () => state.placeAsked && context.goAsked(),
    notice() {},
    sayInput() {},
    scrollToBottom() {},
    assetsUI: { flush: async () => true },
    dejaGardee: () => false,
    persistConversation: () => new Promise(resolve => (kept = resolve)),
    requestSettingsClose: action => action(),
    projectUI: { render: () => views.push(state.view), held: () => Boolean(state.loadingHistory) },
  };
  poserLaPage(t);
  assembler(context, vues);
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

test('(21/12) in the Archives, the button keeps its word, their icon and the tabs lead back to the face left', async t => {
  const parts = {},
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
    state,
    $,
    libraryUI: { show() {} },
    studioUI: { bobine: () => ({ desk: () => null }), open: async () => {} },
    updateControls() {},
    notice() {},
    sayInput() {},
    scrollToBottom() {},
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
    newConversation: async (project, { behind = false } = {}) => {
      asked.push([project, behind]);
      state.conversationId = null;
    },
  };
  poserLaPage(t);
  const { openInFace, backFromLibrary } = vues(context);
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
  await openInFace('b');
  assert.deepEqual(asked.splice(0), [['b', false]]);
  // Left from the Studio: the conversation changes behind the Archives, then the Studio comes; a new one too.
  state.view = 'studio';
  await archives();
  await openInFace('c');
  assert.deepEqual([asked.splice(0), state.view], [[['c', true]], 'studio']);
  await archives();
  await openInFace(null, 'p1');
  assert.deepEqual([asked.splice(0), state.view], [[['p1', true]], 'studio']);
  // Opened straight in the Archives, no face left: the Chat.
  Object.assign(state, { view: 'library', face: undefined });
  backFromLibrary();
  await tick();
  assert.equal(state.view, 'chat');
});

test('the accueil is a new conversation in the project in hand, from any view (16/11)', async t => {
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
      $: () => ({ setAttribute() {} }),
      requestSettingsClose: run => run(),
      // (Le lieu changé : la barre l'apprend.)
      projectUI: { render: () => done.push(['view', state.view]) },
      updateControls() {},
      newConversation: async into => done.push(['new', into]),
    };
    const { body } = poserLaPage(t, { body: { dataset: { chat: 'open' } } }),
      { goHome } = vues(context);
    goHome();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(done, [['view', 'chat'], ['new', project]], view);
    // « + Nouvelle conversation » of the Pellicule: the welcome in the project it names.
    done.length = 0;
    state.view = view;
    goHome('p3');
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(done, [['view', 'chat'], ['new', 'p3']], view + ', a project named');
    assert.equal(state.view, 'chat');
    assert.equal(body.dataset.chat, undefined, 'the chat of the Studio is folded');
  }
  // Nothing while the application updates or closes.
  const busy = { state: { view: 'studio', updating: true }, $: () => ({}), requestSettingsClose: () => assert.fail('not while it updates') };
  vues(busy).goHome();
});
