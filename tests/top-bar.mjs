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

test('the Éclipse of the window opens the accueil, a new conversation in the project in hand, from any view (16/11)', async () => {
  const app = await read('app.js'),
    source = app.slice(app.indexOf('function goHome('), app.indexOf('globalThis.moodixAccueil'));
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
