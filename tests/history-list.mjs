import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setupProjectNavigation, projectGroups, projectLabel, shortDate } from '../public/project-navigation.mjs';
import * as sessionCopies from '../public/session-copies.mjs';
class Element {
  constructor(tag = '', className = '', textContent = '') {
    Object.assign(this, {
      tag,
      className,
      textContent,
      children: [],
      dataset: {},
      attributes: {},
      hidden: false,
      disabled: false,
      value: '',
      scrollTop: 0,
      style: {},
      offsetWidth: 268,
      offsetHeight: 200,
    });
    const element = this;
    this.classList = {
      add: name => (element.className = `${element.className} ${name}`.trim()),
      remove() {},
      // (0.6.582) « Reprendre » marks its short titles (project-navigation.mjs, renderResume).
      toggle(name, on) {
        const names = element.className.split(' ').filter(item => item && item !== name);
        element.className = [...names, ...(on ? [name] : [])].join(' ');
      },
    };
  }
  get lastChild() {
    return this.children.at(-1);
  }
  append(...items) {
    this.children.push(...items);
  }
  prepend(...items) {
    this.children.unshift(...items);
  }
  select() {
    this.selected = true;
  }
  replaceChildren(...items) {
    this.children = items;
    this.scrollTop = 0;
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  addEventListener() {}
  querySelector() {
    return null;
  }
  contains(other) {
    return walk(this).includes(other);
  }
  getBoundingClientRect() {
    return { left: 36, top: 81, right: 144, bottom: 114, width: 108, height: 33 };
  }
  remove() {
    this.removed = true;
  }
  focus() {}
  close() {
    this.open = false;
  }
  showModal() {
    this.open = true;
  }
}
const walk = element => [element, ...element.children.flatMap(walk)];
const find = (element, className) => walk(element).find(item => item.className === className);
/** « Nouvelle conversation », at the foot of the panel. */
function fixture(t, patch = {}) {
  const previous = globalThis.document,
    previousWindow = globalThis.window,
    nodes = new Map(),
    menus = [],
    $ = id => {
      if (!nodes.has(id)) nodes.set(id, new Element());
      return nodes.get(id);
    };
  globalThis.document = {
    body: { dataset: {}, append: element => menus.push(element) },
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.window = { innerWidth: 1440, innerHeight: 900, addEventListener() {}, removeEventListener() {} };
  t.after(() => {
    globalThis.document = previous;
    globalThis.window = previousWindow;
  });
  $('conversation-title').textContent = 'Current conversation';
  const state = {
      projects: [
        { id: 'inbox', name: 'Conversations' },
        { id: 'project', name: 'A project' },
      ],
      projectId: 'project',
      view: 'chat',
      saveHistory: true,
      status: {},
      conversationId: 'current',
      messages: [{ role: 'user', content: 'Hello' }],
      historyItems: [
        { id: 'past', title: 'Past', projectId: 'project', updatedAt: '2026-11-07' },
        { id: 'current', title: 'Current', projectId: 'project', updatedAt: '2026-11-08' },
      ],
      ...patch,
    },
    calls = [];
  const ui = setupProjectNavigation({
    $,
    state,
    node: (...args) => new Element(...args),
    icon: name => new Element('svg', name),
    api: async (route, body) => {
      // (0.6.937) The takes of each conversation, read for the panel: what it shows, not what is done.
      if (route === 'takes/conversations') return Response.json({ conversations: state.takes ?? [] });
      calls.push([route, body]);
      // What a move would give the takes of a conversation (lib/takes.mjs).
      if (route.startsWith('takes/preview')) return Response.json(state.preview ?? { count: 4, first: 33, last: 36 });
      const item = state.historyItems.find(entry => entry.id === body?.id) ?? state.historyItems[0];
      return Response.json({
        // Renamed, a project keeps its id (lib/projects.mjs); a new one gets its own.
        project: { id: route === 'projects/save' && body?.id ? body.id : 'created', name: body?.name },
        conversation: { ...item, ...(body?.title ? { title: body.title } : {}), ...(body?.projectId ? { projectId: body.projectId } : {}) },
      });
    },
    openConversation: id => calls.push(['open', id]),
    newConversation: id => calls.push(['new', id]),
    // (21/12) The « + » of a project: a new tab in it.
    newTab: id => calls.push(['tab', id]),
    removeConversation: item => calls.push(['delete', item.id]),
    setTitle: title => calls.push(['title', title]),
  });
  ui.render();
  // (0.6.937) The panel of the bar opened by the pastille (opened again when it already is: the pastille closes it).
  const panels = () => menus.filter(element => element.className === 'thread-panel');
  const open = () => {
    $('thread-pill').onclick();
    if (panels().at(-1)?.removed) $('thread-pill').onclick();
    return panels().at(-1);
  };
  /** The small window of a wheel (« Renommer ou déplacer »). */
  const pop = () => menus.filter(element => element.className === 'thread-pop').at(-1);
  /**
   * (21/12, one column) The lines of the panel: its projects (`is-projects`) or its conversations (`is-talks`), in its
   * one list: their name (a conversation: its own, after « Projet / »), their button, their tools.
   */
  const rows = (panel, kind) =>
    walk(panel)
      .filter(element => /^thread-row(\s|$)/.test(element.className) && element.className.includes(kind === 'is-projects' ? 'is-project' : 'is-talk'))
      .map(row => {
        const pick = walk(row).find(element => /^thread-row-pick/.test(element.className));
        return {
          row,
          pick,
          name: (walk(row).find(element => element.className === 'thread-row-talk') ?? walk(row).find(element => /^thread-row-name/.test(element.className)))?.textContent,
          project: walk(row).find(element => element.className === 'thread-row-project')?.textContent,
          field: walk(row).find(element => element.className === 'thread-field'),
          tool: label => walk(row).find(element => element.attributes?.['aria-label'] === label),
          current: /\bis-on\b/.test(pick?.className ?? ''),
        };
      });
  return { ui, state, $, calls, open, rows, pop, menus };
}
test('(21/12) the panel in one column: each project a head, the default first; the project of the open tab open, its conversations « Projet / Conversation », the open one lit; tools under the pointer, none for the default project', async t => {
  const { calls, open, rows } = fixture(t);
  const panel = open();
  assert.deepEqual(
    rows(panel, 'is-projects').map(row => [row.name, row.row.className.includes('is-open'), !!row.tool('Renommer'), !!row.tool('Supprimer')]),
    [
      ['Default project', false, false, false],
      ['A project', true, true, true],
    ],
  );
  // Each head its « + », the default project too.
  assert.deepEqual(rows(panel, 'is-projects').map(row => !!row.tool('Nouvelle conversation dans ' + row.name)), [true, true]);
  const talks = rows(panel, 'is-talks');
  assert.deepEqual(talks.map(row => row.project), ['A project', 'A project']);
  assert.deepEqual(
    talks.map(row => [row.name, row.current, !!row.tool('Renommer ou déplacer'), !!row.tool('Supprimer')]),
    [
      ['Current', true, true, true],
      ['Past', false, true, true],
    ],
  );
  // Its wheel renames or moves: its tooltip says both.
  assert.equal(talks[0].tool('Renommer ou déplacer').dataset.tip, 'Renommer ou déplacer');
  // Its bin asks in its line first: « Garder » leaves it, « Supprimer » deletes it.
  talks[0].tool('Supprimer').onclick();
  const asking = () => walk(panel).find(element => element.className?.includes?.('is-asking'));
  assert.equal(find(asking(), 'thread-ask-words').textContent, 'Supprimer « Current » ?');
  find(asking(), 'thread-ask-keep').onclick();
  assert.equal(asking(), undefined);
  rows(panel, 'is-talks')[0].tool('Supprimer').onclick();
  await find(asking(), 'thread-ask-go').onclick();
  assert.deepEqual(calls, [['delete', 'current']]);
  // A conversation pressed opens; the panel closes.
  rows(panel, 'is-talks')[1].pick.onclick();
  assert.deepEqual(calls.at(-1), ['open', 'past']);
  assert.equal(panel.removed, true);
});
test('history disabled still shows the current unsaved conversation only in its project, without tools', t => {
  const { open, rows } = fixture(t, { saveHistory: false, historyItems: [], conversationId: null });
  assert.deepEqual(
    rows(open(), 'is-talks').map(row => [row.name, row.current, !!row.tool('Supprimer'), !!row.tool('Renommer ou déplacer')]),
    [['Current conversation', true, false, false]],
  );
});
test('a project head opens or closes, several open at once; its « + » asks a new tab in it and closes the panel', t => {
  const { calls, open, rows, $ } = fixture(t);
  const panel = open(),
    head = name => rows(panel, 'is-projects').find(row => row.name === name);
  head('Default project').pick.onclick();
  assert.equal(panel.removed, undefined);
  assert.deepEqual([head('Default project').row.className.includes('is-open'), head('A project').row.className.includes('is-open')], [true, true]);
  head('A project').pick.onclick();
  assert.deepEqual(rows(panel, 'is-talks'), []);
  assert.equal($('thread-project-name').textContent, 'A project');
  head('Default project').tool('Nouvelle conversation dans Default project').onclick();
  assert.deepEqual(calls, [['tab', 'inbox']]);
  assert.equal(panel.removed, true);
});
test('the « + » of a project leaves the page as it is: the tabs open the new conversation, nothing saved', t => {
  const { calls, open, rows, state } = fixture(t, { conversationId: null, messages: [], historyItems: [] });
  rows(open(), 'is-projects')
    .find(row => row.name === 'Default project')
    .tool('Nouvelle conversation dans Default project')
    .onclick();
  assert.equal(state.projectId, 'project');
  assert.deepEqual(calls, [['tab', 'inbox']]);
});
test('a saved conversation is renamed or moved in the small window of its wheel: one request each, the open one renamed at once', async t => {
  const { calls, open, rows, pop, state } = fixture(t);
  const wheel = name =>
    rows(open(), 'is-talks')
      .find(row => row.name === name)
      .tool('Renommer ou déplacer')
      .onclick();
  wheel('Current');
  const box = pop(),
    field = find(box, 'thread-field is-large'),
    choices = () => walk(box).filter(element => element.attributes?.role === 'radio');
  assert.equal(field.value, 'Current');
  // « DÉPLACER VERS »: the projects, the one of the conversation ticked; nothing to keep yet.
  assert.deepEqual(
    choices().map(choice => [find(choice, 'thread-row-name')?.textContent ?? find(choice, 'thread-row-name is-none').textContent, choice.attributes['aria-checked']]),
    [
      ['Default project', 'false'],
      ['A project', 'true'],
    ],
  );
  assert.equal(find(box, 'thread-pop-foot').hidden, true);
  // Its name only: Annuler · Enregistrer come with the change.
  field.value = '  Un   renard  ';
  field.oninput();
  assert.equal(find(box, 'thread-pop-foot').hidden, false);
  await find(box, 'thread-pop-save').onclick();
  assert.deepEqual(calls, [
    ['history/rename', { id: 'current', title: 'Un renard' }],
    ['title', 'Un renard'],
  ]);
  assert.equal(box.removed, true);
  // Its project only: moved, its name unchanged.
  calls.length = 0;
  wheel('Past');
  walk(pop()).filter(element => element.attributes?.role === 'radio')[0].onclick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await find(pop(), 'thread-pop-save').onclick();
  assert.deepEqual(calls.filter(([route]) => !route.startsWith('takes/preview')), [['projects/move', { id: 'past', projectId: 'inbox' }]]);
  assert.equal(state.historyItems.find(item => item.id === 'past').projectId, 'inbox');
  assert.equal(state.projectId, 'project', 'the open conversation stays in its project');
});
test('the conversation set aside during a work, moved from the panel or left without its project, follows it (0.6.87)', async t => {
  // Taken back, its next save put it back in the project it had left (a save names its project), or
  // failed for good in one deleted.
  const { open, rows, pop, state } = fixture(t);
  // (21/12) Several set aside at once (state.asides): each follows its own conversation, not another's.
  const aside = { conversationId: 'past', projectId: 'project', title: 'Past' },
    other = { conversationId: 'elsewhere', projectId: 'project', title: 'Ailleurs' };
  state.asides = new Map([
    ['past', aside],
    ['elsewhere', other],
  ]);
  rows(open(), 'is-talks')
    .find(row => row.name === 'Past')
    .tool('Renommer ou déplacer')
    .onclick();
  walk(pop()).filter(element => element.attributes?.role === 'radio')[0].onclick();
  await find(pop(), 'thread-pop-save').onclick();
  assert.equal(aside.projectId, 'inbox');
  assert.equal(other.projectId, 'project', 'another set aside stays in its project');
  assert.equal(state.projectId, 'project', 'the one shown stays in its project');
  // Its project deleted (the server moves its conversations to « Default project »): every one set aside in it.
  aside.projectId = 'project';
  const panel = open();
  rows(panel, 'is-projects')
    .find(row => row.name === 'A project')
    .tool('Supprimer')
    .onclick();
  await find(walk(panel).find(element => element.className?.includes?.('is-asking')), 'thread-ask-go').onclick();
  assert.deepEqual([aside.projectId, other.projectId], ['inbox', 'inbox']);
});
test('before a move, the small window says the numbers its takes will take, so that they do not surprise', async t => {
  const { calls, open, rows, pop, state } = fixture(t);
  rows(open(), 'is-talks')
    .find(row => row.name === 'Current')
    .tool('Renommer ou déplacer')
    .onclick();
  const box = pop(),
    line = find(box, 'thread-pop-line'),
    choose = name => walk(box).find(element => element.attributes?.role === 'radio' && walk(element).some(part => part.textContent === name)).onclick(),
    settled = () => new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(line.hidden, true, 'nothing said while the project is its own');
  choose('Default project');
  await settled();
  assert.deepEqual(calls.at(-1), ['takes/preview?conversation=current&project=inbox', undefined]);
  assert.deepEqual([line.textContent, line.hidden], ['Ses 4 prises prendront les numéros 33 à 36 dans « Default project ».', false]);
  // One take; none; back in its own project: said, then nothing.
  state.preview = { count: 1, first: 12, last: 12 };
  choose('A project');
  choose('Default project');
  await settled();
  assert.equal(line.textContent, 'Sa prise prendra le numéro 12 dans « Default project ».');
  state.preview = { count: 0, first: 12, last: 11 };
  choose('A project');
  choose('Default project');
  await settled();
  assert.equal(line.hidden, true);
  choose('A project');
  assert.equal(line.hidden, true);
});

test('unknown old project associations stay visible in the default group and sorting does not mutate history', () => {
  const items = [
      { id: 'old', projectId: 'missing', updatedAt: '2025' },
      { id: 'new', updatedAt: '2026' },
    ],
    groups = projectGroups([{ id: 'inbox', name: 'Conversations' }], items);
  assert.deepEqual(
    groups[0].conversations.map(item => item.id),
    ['new', 'old'],
  );
  assert.equal(items[0].id, 'old');
});

test('(21/12) an open project shows its three last conversations and that of the open tab; « Tout voir » shows the others, « Voir moins » folds them; a search shows all it finds', t => {
  const items = [1, 2, 3, 4, 5, 6].map(n => ({ id: 'c' + n, title: 'Talk ' + n, projectId: 'project', updatedAt: '2026-11-0' + n })),
    { state, ui, open, rows } = fixture(t, { conversationId: 'c6', historyItems: items });
  let panel = open();
  const names = () => rows(panel, 'is-talks').map(row => row.name),
    more = () => walk(panel).find(element => /is-more/.test(element.className ?? '')),
    button = () => find(more(), 'thread-row-pick');
  assert.deepEqual(names(), ['Talk 6', 'Talk 5', 'Talk 4']);
  assert.deepEqual([button().textContent, button().attributes['aria-expanded']], ['Tout voir', 'false']);
  button().onclick();
  assert.equal(names().length, 6);
  assert.deepEqual([button().textContent, button().attributes['aria-expanded']], ['Voir moins', 'true']);
  button().onclick();
  assert.equal(names().length, 3);
  // Closed, the choice is forgotten; the open conversation always there, at its place.
  button().onclick();
  state.conversationId = 'c2';
  ui.render();
  panel = open();
  assert.deepEqual(names(), ['Talk 6', 'Talk 5', 'Talk 4', 'Talk 2']);
  const field = walk(panel).find(element => element.className === 'thread-search-words');
  field.value = 'talk';
  field.oninput();
  assert.equal(names().length, 6);
  assert.equal(more(), undefined);
  // Four, one of them the open one beyond the three: nothing left to show, no button.
  state.historyItems = items.slice(1, 5);
  field.value = '';
  field.oninput();
  assert.deepEqual([names().length, more()], [4, undefined]);
});
test('(21/12, décision 18) the conversations by their last activity; opening an older one keeps the order of the projects', t => {
  const newer = { id: 'new', title: 'New', projectId: 'project', createdAt: '2026-11-08', updatedAt: '2026-11-08' },
    older = { id: 'old', title: 'Old', projectId: 'project', createdAt: '2026-11-07', updatedAt: '2026-11-07' };
  const { ui, state, calls, open, rows } = fixture(t, { conversationId: newer.id, historyItems: [newer, older] });
  const panel = open(),
    projects = rows(panel, 'is-projects').map(row => row.name);
  assert.deepEqual(
    rows(panel, 'is-talks').map(row => row.name),
    ['New', 'Old'],
  );
  rows(panel, 'is-talks')[1].pick.onclick();
  assert.deepEqual(calls, [['open', 'old']]);
  state.conversationId = older.id;
  older.updatedAt = '2026-11-09';
  state.historyItems = [older, newer];
  ui.render();
  const again = open();
  assert.deepEqual(
    rows(again, 'is-talks').map(row => [row.name, row.current]),
    [
      ['Old', true],
      ['New', false],
    ],
  );
  assert.deepEqual(
    rows(again, 'is-projects').map(row => row.name),
    projects,
  );
});

test('a new unsaved conversation is first under its project and stays first after saving', t => {
  const past = { id: 'past', title: 'Past', projectId: 'project', createdAt: '2026-11-07', updatedAt: '2026-11-09' },
    other = { id: 'other', title: 'Other', projectId: 'inbox', createdAt: '2026-11-08', updatedAt: '2026-11-08' };
  const { ui, state, open, rows } = fixture(t, { conversationId: null, historyItems: [past, other] });
  const names = () => rows(open(), 'is-talks').map(row => row.name);
  assert.deepEqual(names(), ['Current conversation', 'Past']);
  state.conversationId = 'created';
  state.historyItems.push({
    id: 'created',
    title: 'New',
    projectId: 'project',
    createdAt: '2026-11-09',
    updatedAt: '2026-11-09',
  });
  ui.render();
  assert.deepEqual(names(), ['New', 'Past']);
  const groups = projectGroups(state.projects, [
    { id: 'b', createdAt: 'same', projectId: 'inbox' },
    { id: 'a', createdAt: 'same', projectId: 'inbox' },
  ]);
  assert.deepEqual(
    groups.map(group => group.id),
    ['inbox', 'project'],
  );
  assert.deepEqual(
    groups[0].conversations.map(item => item.id),
    ['a', 'b'],
  );
});

test('a conversation not begun is not listed: « Nouvelle conversation » is that one already', t => {
  const { open, rows, $ } = fixture(t, { conversationId: null, historyItems: [] });
  $('conversation-title').textContent = 'Nouvelle conversation';
  const panel = open();
  assert.deepEqual(rows(panel, 'is-talks'), []);
  // Its project is there, open, empty; « Aucune conversation » only when a search finds none.
  const empty = find(panel, 'thread-empty');
  assert.deepEqual([empty.textContent, empty.hidden], ['Aucune conversation', true]);
});

test('the search of the panel finds only conversations, by their words, case and accents aside: their projects open, with them alone', t => {
  const items = [
    { id: 'a', title: 'Renard sous la neige', projectId: 'project', createdAt: '2026-11-08' },
    { id: 'b', title: 'Été à la plage', projectId: 'project', createdAt: '2026-11-07' },
  ];
  const { open, rows } = fixture(t, { conversationId: 'a', historyItems: items });
  const panel = open(),
    field = find(panel, 'thread-search-words');
  assert.equal(field.placeholder, 'Chercher une conversation');
  field.value = 'ete';
  field.oninput();
  assert.deepEqual(
    [rows(panel, 'is-projects').map(row => row.name), rows(panel, 'is-talks').map(row => row.name)],
    [['A project'], ['Été à la plage']],
  );
  field.value = ' PLAGE ';
  field.oninput();
  assert.deepEqual(rows(panel, 'is-talks').map(row => row.name), ['Été à la plage']);
  // The name of a project finds nothing: the search is for conversations.
  field.value = 'project';
  field.oninput();
  assert.deepEqual(rows(panel, 'is-projects'), []);
  field.value = 'chat';
  field.oninput();
  assert.equal(find(panel, 'thread-empty').hidden, false);
});

test('the date of a conversation in the panel: minutes, hours, « hier », then the day', () => {
  const now = new Date(2026, 10, 16, 15, 30);
  assert.equal(shortDate(new Date(2026, 10, 16, 15, 29, 40).toISOString(), now), 'à l’instant');
  assert.equal(shortDate(new Date(2026, 10, 16, 15, 5).toISOString(), now), 'il y a 25 min');
  assert.equal(shortDate(new Date(2026, 10, 16, 13, 10).toISOString(), now), 'il y a 2 h');
  assert.equal(shortDate(new Date(2026, 10, 15, 23, 50).toISOString(), now), 'hier');
  assert.equal(shortDate(new Date(2026, 10, 12, 9).toISOString(), now), '12 nov.');
  assert.equal(shortDate(new Date(2025, 10, 12, 9).toISOString(), now), '12 nov. 2025');
  assert.equal(shortDate('', now), '');
  assert.equal(shortDate('pas une date', now), '');
});

test('outside any project, the conversations are « Default project », whatever the stored name of their group', () => {
  assert.equal(projectLabel({ id: 'inbox', name: 'Conversations' }), 'Default project');
  assert.equal(projectLabel({ id: 'p1', name: 'Clips de Noël' }), 'Clips de Noël');
  assert.equal(projectLabel(undefined), 'Default project');
});

test('the Pellicule keeps the current messages and draft', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    state = {
      projectWorking: false,
      status: {},
      view: 'chat',
      conversationId: 'kept',
      messages: [{ role: 'user', content: 'Keep' }],
    },
    prompt = { value: 'An unsent draft' },
    attributes = {},
    document = { body: { dataset: {} } };
  let pending,
    saves = 0,
    renders = 0;
  const context = {
    ...sessionCopies,
    requestSettingsClose: action => context.settingsGuard.requestClose(action),
    updateControls() {},
    notice() {},
    state,
    document,
    $: id => (id === 'prompt' ? prompt : { setAttribute: (name, value) => (attributes[name] = value) }),
    assetsUI: { flush: async () => true },
    persistConversation: async () => {
      saves++;
      return true;
    },
    settingsGuard: {
      requestClose: action => {
        pending = action();
      },
    },
    projectUI: { render: () => renders++ },
    libraryUI: { show: () => shows++ },
    // (0.6.841) The words of the small window, kept open over the Archives, are said for the page that comes.
    sayInput: () => said++,
  };
  let shows = 0,
    said = 0;
  runInNewContext(
    source.slice(source.indexOf('function showLibrary('), source.indexOf('async function newConversation(')) +
      ';this.show=showLibrary;',
    context,
  );
  context.show();
  await pending;
  assert.equal(state.view, 'library');
  assert.equal(shows, 1);
  assert.equal(said, 1);
  assert.deepEqual(state.messages, [{ role: 'user', content: 'Keep' }]);
  assert.equal(prompt.value, 'An unsent draft');
  assert.equal(saves, 1);
  assert.equal(renders, 1);
});

// With the Pellicule attached, the fil heads it (tests/library.mjs).
test('(21/12) in the Archives the panel is the same: the conversation of the open tab lit, a click opens it', t => {
  const { $, calls, open, rows } = fixture(t, {
    view: 'library',
    conversationId: null,
    historyItems: [],
    messages: [{ role: 'user', content: 'Unsaved' }],
    saveHistory: false,
  });
  const [row] = rows(open(), 'is-talks');
  assert.equal(row.current, true);
  row.pick.onclick();
  assert.deepEqual(calls, [['open', null]]);
});

// (21/12, les onglets en haut) No pastille any more: the tab of the conversation says « Projet / Conversation » in its
// bubble, in the Archives too.
test('the Pellicule on screen: the conversation unchanged, its tab says « Projet / Conversation »', t => {
  const { ui, state, $ } = fixture(t),
    before = JSON.stringify(state.historyItems);
  state.view = 'library';
  ui.render();
  assert.equal($('tab-open').title, `${$('thread-project-name').textContent} / ${$('conversation-title').textContent}`);
  assert.match($('tab-open').title, / \/ /);
  assert.equal(JSON.stringify(state.historyItems), before);
  assert.equal(state.conversationId, 'current');
});

test('the library locks navigation while pending descriptions and saves complete', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    state = { status: {}, view: 'chat' },
    document = { body: { dataset: {} } };
  let release, pending;
  const gate = new Promise(resolve => {
      release = resolve;
    }),
    context = {
      ...sessionCopies,
      requestSettingsClose: action => context.settingsGuard.requestClose(action),
      state,
      document,
      $: () => ({ setAttribute() {} }),
      updateControls() {},
      notice() {},
      assetsUI: { flush: () => gate },
      persistConversation: async () => true,
      settingsGuard: {
        requestClose: action => {
          pending = action();
        },
      },
      projectUI: { render() {} },
      libraryUI: { show() {} },
    };
  runInNewContext(
    source.slice(source.indexOf('function showLibrary('), source.indexOf('async function newConversation(')) +
      ';this.home=showLibrary;',
    context,
  );
  try {
    context.home();
    assert.equal(state.loadingHistory, true);
  } finally {
    release(true);
    await pending;
  }
  assert.equal(state.loadingHistory, false);
  assert.equal(state.view, 'library');
});
test('an action clicked before the page knows its token waits for it instead of being refused', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    state = { token: '' },
    sent = [];
  const context = {
    state,
    fetch: async (url, options) => {
      sent.push([url, options.headers.Authorization]);
      return { ok: true };
    },
  };
  runInNewContext(
    source.slice(source.indexOf('let tokenKnown;'), source.indexOf('let historyWrite')) +
      ';this.api=api;this.tokenKnown=tokenKnown;',
    context,
  );
  // The first answer of the server takes seconds while the model loads; the page is already usable.
  const clicked = context.api('studio');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(sent, [], 'nothing leaves without a token');
  state.token = 'abc';
  context.tokenKnown();
  await clicked;
  assert.deepEqual(sent, [['/api/studio', 'Bearer abc']]);
});
test('Chat and Studio are two views of one conversation: switching is immediate, even during an answer', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    state = { status: {}, view: 'chat', conversationId: 'kept', generating: true },
    document = { body: { dataset: {} } };
  let loaded,
    opened,
    // The controls follow the view at each switch (0.6.92: no « ● Studio » of the message box to sync).
    synced = 0;
  // (0.6.600) What is drawn in the page by id: the bobine under the Studio, its desk with its fil.
  const drawn = [],
    said = [];
  const tools = new Promise(resolve => {
      loaded = resolve;
    }),
    context = {
      ...sessionCopies,
      requestSettingsClose: action => action(),
      state,
      document,
      $: id => ({ id, setAttribute() {}, focus() {}, replaceChildren: (...nodes) => drawn.push([id, ...nodes]) }),
      updateControls: () => synced++,
      // (0.6.841) The words of the small window are those of the Studio as it comes.
      sayInput: () => said.push(state.view),
      scrollToBottom() {},
      notice() {},
      assetsUI: { flush: async () => true },
      persistConversation: async () => assert.fail('nothing to save: it is the same conversation'),
      projectUI: { render() {} },
      // (0.6.510) The receipts of the films read their bobine again when the Chat comes back.
      refreshFilms() {},
      // GET /api/studio takes seconds; the Studio is on screen meanwhile.
      studioUI: {
        open() {
          opened = state.loadingHistory;
          return tools;
        },
        bobine: () => ({ desk: () => ({ desk: 'bobine' }) }),
      },
    };
  runInNewContext(
    source.slice(source.indexOf('function showLibrary('), source.indexOf('async function newConversation(')) +
      ';this.studio=showStudio;this.chat=showChat;',
    context,
  );
  try {
    // An answer is being written: the Studio still opens, nothing is locked.
    context.studio();
    assert.equal(state.view, 'studio');
    assert.equal(opened, undefined, 'the tools load without locking the page');
    assert.equal(synced, 1);
    assert.deepEqual(said, ['studio']);
    // (0.6.600) The bobine under it, drawn at once; (0.6.939) its name on its band, nothing of it in the bar.
    assert.deepEqual(drawn, [['bobine-body', { desk: 'bobine' }]]);
    context.chat();
    assert.equal(state.view, 'chat');
    assert.equal(synced, 2);
  } finally {
    loaded();
  }
});
test('a deferred library action opens the Pellicule though an answer began meanwhile; an update begun meanwhile holds it', async () => {
  // Until 0.6.80 nothing opened while an answer was written: the page held its navigation. Since
  // 0.6.81 any page opens during a work (it goes on in its conversation, the miniature shows it);
  // what still holds the page (an update, a load) is looked at again when the action comes.
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  for (const [began, opens] of [
    ['generating', true],
    ['updating', false],
  ]) {
    const state = { status: {}, view: 'chat' };
    let deferred,
      flushes = 0,
      shown = 0;
    const context = {
      ...sessionCopies,
      requestSettingsClose: action => context.settingsGuard.requestClose(action),
      state,
      document: { body: { dataset: {} }, documentElement: { dataset: {} }, visibilityState: 'hidden' },
      $: () => ({ setAttribute() {} }),
      updateControls() {},
      notice() {},
      assetsUI: {
        flush: async () => {
          flushes++;
          return true;
        },
      },
      persistConversation: async () => true,
      settingsGuard: {
        requestClose: action => {
          deferred = action;
        },
      },
      projectUI: { render() {} },
      libraryUI: { show: () => shown++ },
      // (0.6.841) The words of the small window for the page that comes.
      sayInput() {},
    };
    runInNewContext(
      source.slice(source.indexOf('function showLibrary('), source.indexOf('async function newConversation(')) +
        ';this.home=showLibrary;',
      context,
    );
    context.home();
    state[began] = true;
    await deferred();
    assert.equal(state.view, opens ? 'library' : 'chat', began);
    assert.equal(flushes, opens ? 1 : 0, began);
    assert.equal(shown, opens ? 1 : 0, began);
  }
});
test('failed library preparation keeps the chat visible and releases navigation controls', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  for (const failure of [false, new Error('Description save failed')]) {
    const state = { status: {}, view: 'chat' };
    let pending,
      renders = 0,
      notices = [];
    const context = {
      ...sessionCopies,
      requestSettingsClose: action => context.settingsGuard.requestClose(action),
      state,
      document: { body: { dataset: {} } },
      $: () => ({ setAttribute() {} }),
      updateControls() {},
      notice: text => notices.push(text),
      assetsUI: {
        flush: async () => {
          if (failure) throw failure;
          return false;
        },
      },
      persistConversation: async () => {
        throw Error('Must not save');
      },
      settingsGuard: {
        requestClose: action => {
          pending = action();
        },
      },
      projectUI: { render: () => renders++ },
      libraryUI: { show: () => assert.fail('nothing shown when the conversation could not be kept') },
    };
    runInNewContext(
      source.slice(source.indexOf('function showLibrary('), source.indexOf('async function newConversation(')) +
        ';this.home=showLibrary;',
      context,
    );
    context.home();
    await pending;
    assert.equal(state.view, 'chat');
    assert.equal(state.loadingHistory, false);
    assert.equal(renders, 0);
    assert.equal(notices.length, failure ? 1 : 0);
  }
});

test('a project is renamed in its line with its pencil (Entrée keeps it, Échap leaves it) and deleted after the question of its bin', async t => {
  const { $, calls, state, open, rows } = fixture(t);
  const panel = open(),
    project = () => rows(panel, 'is-projects').find(row => row.name === 'A project' || row.field);
  project().tool('Renommer').onclick();
  let field = project().field;
  assert.equal(field.value, 'A project');
  field.value = 'Autre nom';
  field.onkeydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls, []);
  project().tool('Renommer').onclick();
  field = project().field;
  field.value = '  Alpha   2 ';
  field.onkeydown({ key: 'Enter', preventDefault() {} });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls, [['projects/save', { id: 'project', name: 'Alpha 2' }]]);
  assert.equal($('thread-project-name').textContent, 'Alpha 2');
  // Its bin: the question in its line, then deleted; its conversations go to « Default project ».
  rows(panel, 'is-projects')
    .find(row => row.name === 'Alpha 2')
    .tool('Supprimer')
    .onclick();
  const asking = walk(panel).find(element => element.className?.includes?.('is-asking'));
  assert.equal(find(asking, 'thread-ask-words').textContent, 'Supprimer « Alpha 2 » ?');
  await find(asking, 'thread-ask-go').onclick();
  assert.deepEqual(calls.at(-1), ['projects/delete', { id: 'project', confirm: true }]);
  assert.deepEqual(
    state.projects.map(item => item.id),
    ['inbox'],
  );
  assert.equal(state.projectId, 'inbox');
  assert.equal($('thread-project-name').textContent, 'Default project');
});

test('a renamed project keeps its place; the panel lists the projects the newest first', async t => {
  const { calls, state, open, rows } = fixture(t, {
    projects: [
      { id: 'inbox', name: 'Conversations' },
      { id: 'project', name: 'Alpha' },
      { id: 'second', name: 'Bravo' },
      { id: 'third', name: 'Charlie' },
    ],
  });
  const panel = open();
  rows(panel, 'is-projects')
    .find(row => row.name === 'Alpha')
    .tool('Renommer')
    .onclick();
  const field = rows(panel, 'is-projects').find(row => row.field).field;
  field.value = 'Alpha 2';
  field.onkeydown({ key: 'Enter', preventDefault() {} });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls.at(-1), ['projects/save', { id: 'project', name: 'Alpha 2' }]);
  // The server renames it where it is: put last here, it went back to its place at the next launch.
  assert.deepEqual(
    state.projects.map(item => item.name),
    ['Conversations', 'Alpha 2', 'Bravo', 'Charlie'],
  );
  // Without takes, the newest made first.
  assert.deepEqual(
    rows(panel, 'is-projects').map(row => row.name),
    ['Default project', 'Charlie', 'Bravo', 'Alpha 2'],
  );
});

test('« + Nouveau projet », fixed at the foot: its field and « Créer » in its place; the project made is in the list, open, empty, the page as it was', async t => {
  const { calls, state, open, rows } = fixture(t);
  const panel = open();
  walk(panel)
    .find(element => element.className === 'thread-new')
    .onclick();
  const foot = find(panel, 'thread-foot'),
    field = walk(foot).find(element => element.className === 'thread-field');
  assert.deepEqual([field.attributes['aria-label'], field.placeholder, find(foot, 'thread-make').textContent], ['Nom du projet', 'Nom du projet', 'Créer']);
  field.value = 'A new idea';
  field.onkeydown({ key: 'Enter', preventDefault() {} });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.ok(state.projects.some(item => item.name === 'A new idea'));
  assert.deepEqual(calls, [['projects/save', { name: 'A new idea' }]]);
  assert.equal(rows(panel, 'is-projects').find(row => row.name === 'A new idea')?.row.className.includes('is-open'), true);
  assert.equal(state.projectId, 'project');
});

// The requests of the page, with what serverRestarted needs: the answers of a server started again.
async function restartedServer({ token = 'old', version = '0.5.128', next = { token: 'new', version: '0.5.128' }, updating = false, valid = next.token } = {}) {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    state = { token, version, updating, closingApp: false, messages: [], images: [], videos: [], thinking: true, view: 'chat', historyItems: [] },
    sent = [],
    kept = new Map(),
    reloads = [];
  let asked = 0;
  const context = {
    state,
    AbortSignal,
    $: id => (id === 'prompt' ? { value: 'Un brouillon' } : { textContent: 'Une conversation' }),
    sessionStorage: { setItem: (key, value) => kept.set(key, value) },
    location: { reload: () => reloads.push(true) },
    fetch: async (url, options = {}) => {
      if (url.startsWith('/api/bootstrap')) {
        asked++;
        await new Promise(resolve => setTimeout(resolve, 5));
        return { json: async () => next };
      }
      const key = options.headers.Authorization.slice(7);
      sent.push([url, key]);
      // The server knows its key only.
      return key === valid ? { ok: true, status: 200 } : { ok: false, status: 401, json: async () => ({ error: 'Accès refusé. Rechargez la page.' }) };
    },
  };
  runInNewContext(
    source.slice(source.indexOf('let tokenKnown;'), source.indexOf('let historyWrite')) +
      ';this.api=api;this.tokenKnown=tokenKnown;this.RESUME=RESUME;',
    context,
  );
  context.tokenKnown();
  return { context, state, sent, kept, reloads, asked: () => asked };
}

test('a page left open through a restart takes the new key itself and asks again (the same version)', async () => {
  const page = await restartedServer();
  // Two requests refused at once: one question to the server, both asked again with the new key.
  await Promise.all([page.context.api('status'), page.context.api('history')]);
  assert.equal(page.state.token, 'new');
  assert.equal(page.asked(), 1);
  assert.deepEqual(
    page.sent.filter(([, key]) => key === 'new').map(([url]) => url).sort(),
    ['/api/history', '/api/status'],
  );
  assert.deepEqual(page.reloads, [], 'no reload: the media keep their keys');
});

test('a refusal with the key still valid is a refusal; during an update, the update reloads the page', async () => {
  const same = await restartedServer({ next: { token: 'old', version: '0.5.128' }, valid: 'other' });
  await assert.rejects(same.context.api('status'), { status: 401 });
  const updating = await restartedServer({ updating: true });
  await assert.rejects(updating.context.api('status'), { status: 401 });
  assert.equal(updating.asked(), 0);
});

test('a page of an older version reloads, its draft kept in its tab for the page that replaces it', async () => {
  const page = await restartedServer({ next: { token: 'new', version: '0.5.129' } });
  let settled = false;
  void page.context.api('status').finally(() => (settled = true));
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.deepEqual(page.reloads, [true]);
  assert.equal(page.state.updateReload, true, 'no « Quitter la page ? »');
  assert.equal(settled, false, 'what asked waits: the page goes');
  const kept = JSON.parse(page.kept.get(page.context.RESUME));
  assert.equal(kept.prompt, 'Un brouillon');
  assert.equal(kept.title, 'Une conversation');
  assert.equal(kept.view, 'chat');
  // Not in the history: its messages go with it.
  assert.deepEqual(kept.messages, []);
});

test('any page opens while a work goes on (0.6.81): the places and the panel stay open; moving or deleting waits, and says why', t => {
  const { ui, state, $, calls, open, rows, pop } = fixture(t, {
    generating: true,
    status: { toolJob: { id: 'job', state: 'generating' } },
    // (21/12) Moodix AI answers in it: its turn in the registry of turns (no work of the page any more).
    turns: new Map([['current', {}]]),
  });
  // (0.6.600) No tab « Bobine » any more: the bobine is under the Studio.
  const places = ['chat-open', 'studio-open', 'library-open', 'thread-pill'].map(id => $(id));
  // (21/12) The buttons of the tabs too (none in this page).
  globalThis.document.querySelectorAll = selector =>
    selector === '#thread-pill,#chat-open,#studio-open,#library-open,#bar-tabs button' ? places : [];
  ui.sync();
  // Until 0.6.80 they were greyed, without a word, as long as Moodix worked.
  assert.deepEqual(places.map(place => place.disabled), [false, false, false, false]);
  // The panel opens; a conversation pressed opens it.
  const past = () => rows(open(), 'is-talks').find(item => item.name === 'Past');
  assert.equal(past().pick.disabled, false);
  past().pick.onclick();
  assert.deepEqual(calls.at(-1), ['open', 'past']);
  // Its bin waits for the end of the work, and says why under the pointer.
  const bin = past().tool('Supprimer');
  assert.equal(bin.disabled, true);
  assert.match(bin.dataset.tip, /ne peut être ni déplacé ni supprimé : attendez sa fin\.$/);
  // Its wheel renames it; its project stays, the line under the projects says why.
  const wheel = past().tool('Renommer ou déplacer');
  assert.equal(wheel.disabled, false);
  wheel.onclick();
  const box = pop(),
    line = find(box, 'thread-pop-line');
  assert.ok(walk(box).filter(element => element.attributes?.role === 'radio').every(choice => choice.disabled));
  assert.equal(line.hidden, false);
  assert.match(line.textContent, /ne peut être ni déplacé ni supprimé : attendez sa fin\.$/);
  // While Moodix AI sets the Studio on screen (2 to 3 s, 0.6.19), the places wait for it, and say why.
  state.studio = { settingUp: () => true };
  ui.sync();
  assert.deepEqual(places.map(place => place.disabled), [true, true, true, true]);
  assert.equal($('studio-open').dataset.tip, 'Moodix AI règle le Studio…');
  state.studio = { settingUp: () => false };
  ui.sync();
  assert.ok(places.every(place => !place.disabled));
  assert.equal($('studio-open').dataset.tip, undefined);
  // (0.6.942) What holds the page for an instant (a conversation kept as the Archives open, a message leaving) greys
  // nothing: the bar went out and came back at each change of view. It is told to who asks (app.js, goTo).
  for (const hold of ['loadingHistory', 'preparing']) {
    state[hold] = true;
    ui.sync();
    assert.deepEqual([ui.held(), places.some(place => place.disabled)], [true, false], hold);
    state[hold] = false;
  }
  assert.equal(ui.held(), false);
  // The page ending (an update): greyed.
  state.updating = true;
  ui.sync();
  assert.ok(places.every(place => place.disabled));
  state.updating = false;
  ui.sync();
  // The work over: the bin as before.
  Object.assign(state, { generating: false, status: {}, turns: new Map() });
  find(box, 'thread-pop-cancel').onclick();
  const after = past();
  assert.equal(after.tool('Supprimer').disabled, false);
  assert.equal(after.tool('Supprimer').dataset.tip, 'Supprimer');
});

