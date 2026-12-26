import test from 'node:test';
import assert from 'node:assert/strict';
import { corbeille } from '../public/conversations/corbeille.mjs';
import { rechercheDite } from '../public/fenetre/recherche-dite.mjs';
import { setupProjectNavigation, projectGroups, projectLabel, shortDate } from '../public/project-navigation.mjs';
import { bulleDe } from '../public/fenetre/barre.mjs';
import { RESUME, restauration } from '../public/conversations/restaurer.mjs';
import { vues } from '../public/fenetre/vues.mjs';
import { demarrage } from '../public/page/demarrage.mjs';
import { versLeServeur } from '../public/page/serveur.mjs';
import { assembler, poserLeMonde } from './fixtures/axolithe.mjs';
import { attendre, leBouton, poserPage } from './fixtures/page.mjs';

function fixture(t, patch = {}) {
  const { $, corps, passer } = poserPage(t);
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
    node: (tag, className = '', text = '') => Object.assign(document.createElement(tag), { className, textContent: text }),
    icon: name => Object.assign(document.createElement('svg'), { className: name }),
    api: async (route, body) => {
      if (route === 'projects') return Response.json({ projects: state.projects });
      if (state.refuse === route) throw new Error('Déjà pris.');
      if (route === 'agent/travaux') return Response.json(state.works ?? { path: '', travaux: [] });
      // (0.6.937) The takes of each conversation, read for the panel: what it shows, not what is done.
      if (route === 'takes/conversations') return Response.json({ conversations: state.takes ?? [] });
      // La recherche dans ce qui a été dit (fenetre/recherche-dite.mjs).
      if (route.startsWith('history/search')) return Response.json({ trouvees: state.trouvees?.(decodeURIComponent(route.split('?q=')[1])) ?? [] });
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
    // (21/12) The « + » of a project: a new tab in it.
    newTab: id => calls.push(['tab', id]),
    onMoved: (id, project) => (state.onglets = { ...state.onglets, [id]: project }),
    removeConversation: item => {
      calls.push(['delete', item.id]);
      // (Comme dans la page, quand l'essai le demande : elle sort de la liste, redessinée.)
      if (!state.effacer) return;
      state.historyItems = state.historyItems.filter(entry => entry.id !== item.id);
      ui.render();
    },
    setTitle: title => calls.push(['title', title]),
    notice: text => calls.push(['notice', text]),
    says: id => state.says?.[id] ?? { signe: '', vignette: '' },
  });
  ui.render();
  /** The panel, opened by the folder of the bar (closed first when it already is). */
  const shown = () => corps.querySelector('.projets'),
    open = () => {
      for (;;) {
        passer(200);
        $('thread-pill').onclick();
        if (shown()) return shown();
      }
    };
  /** The projects of the panel, and their conversations: what is read, what is pressed. */
  const row = element => ({
      row: element,
      name: element.querySelector('.coupe')?.textContent,
      pick: element.querySelector('.projets-corps'),
      more: element.querySelector('.projets-gestes'),
      plus: element.querySelector('.projets-plus'),
      current: element.querySelector('.projets-corps')?.getAttribute('aria-current') === 'true',
      field: element.querySelector('input'),
    }),
    projects = () => shown().querySelectorAll('.projets-ligne.projet').map(row),
    talks = (project = '') =>
      shown()
        .querySelectorAll('.projets-groupe')
        .filter(group => !project || group.getAttribute('aria-label') === project)
        .flatMap(group => group.querySelectorAll('.projets-ligne.une').map(row)),
    /** « … » of a line: its menu, each choice by its words. */
    menu = line => {
      passer(200);
      line.more.click();
      const box = corps.querySelectorAll('[role="menu"]').at(-1);
      return { box, choices: box.querySelectorAll('button').map(choice => choice.querySelector('.menu-mot').textContent), choice: name => box.querySelectorAll('button').find(choice => choice.querySelector('.menu-mot').textContent === name) };
    },
    asking = () => shown().querySelector('.projets-question'),
    press = async button => (button.click(), await attendre(), await attendre()),
    search = async words => {
      const field = shown().querySelector('.champ input');
      field.value = words;
      field.oninput();
    },
    /** Written in the field open in the panel, then Entrée or Échap. */
    write = async (field, words, key = 'Enter') => (assert.ok(field), (field.value = words), field.dire('keydown', { key }), await attendre(), await attendre());
  return { ui, state, $, calls, open, shown, projects, talks, menu, asking, press, search, write };
}
test('the panel: each project and its conversations, the open one lit; « + » on each project, « … » on what can change', async t => {
  const { calls, open, shown, projects, talks, menu, asking, press } = fixture(t, { historyItems: [
    { id: 'past', title: 'Past', projectId: 'project', updatedAt: '2026-11-07' },
    { id: 'current', title: 'Current', projectId: 'project', updatedAt: '2026-11-08' },
    { id: 'alone', title: 'Alone', projectId: 'inbox', updatedAt: '2026-11-08' },
  ] });
  open();
  // The default project first; it is neither renamed nor deleted.
  assert.deepEqual(projects().map(line => [line.name, Boolean(line.more), line.plus.getAttribute('aria-label')]), [
    ['Default project', false, 'Nouvelle conversation dans Default project'],
    ['A project', true, 'Nouvelle conversation dans A project'],
  ]);
  assert.deepEqual(talks('A project').map(line => [line.name, line.current]), [['Current', true], ['Past', false]]);
  assert.ok(talks().every(line => line.row.querySelector('.projets-dans').textContent === '/' && line.more));
  assert.deepEqual(menu(talks('A project')[0]).choices, ['Renommer', 'Supprimer', 'Default project', 'A project']);
  // Deleting asks in its line first: « Garder » leaves it, « Supprimer » deletes it.
  await press(menu(talks('A project')[0]).choice('Supprimer'));
  assert.match(asking().textContent, /^Supprimer « Current » \?/);
  assert.deepEqual(calls, []);
  await press(leBouton(asking(), 'Garder'));
  assert.equal(asking(), null);
  assert.deepEqual(calls, []);
  await press(menu(talks('A project')[0]).choice('Supprimer'));
  await press(leBouton(asking(), 'Supprimer'));
  assert.deepEqual(calls, [['delete', 'current']]);
  // A conversation pressed opens; the panel closes.
  await press(talks('A project')[1].pick);
  assert.deepEqual(calls.at(-1), ['open', 'past']);
  assert.equal(shown(), null);
});
test('history disabled still shows the current unsaved conversation only in its project, with nothing to change', t => {
  const { open, talks } = fixture(t, { saveHistory: false, historyItems: [], conversationId: null });
  open();
  assert.deepEqual(talks().map(line => [line.name, line.current, Boolean(line.more)]), [['Current conversation', true, false]]);
  assert.equal(talks('A project').length, 1);
});
test('the « + » of a project asks a new tab in it and closes the panel; the page is left as it is', async t => {
  const { calls, open, projects, press, shown, state, $ } = fixture(t, { conversationId: null, messages: [], historyItems: [] });
  open();
  await press(projects().find(line => line.name === 'Default project').plus);
  assert.equal(state.projectId, 'project');
  assert.equal($('thread-project-name').textContent, 'A project');
  assert.deepEqual(calls, [['tab', 'inbox']]);
  assert.equal(shown(), null);
});
test('a saved conversation is renamed in its line, or moved from its menu: one request each, the open one renamed at once', async t => {
  const { calls, open, talks, menu, press, write, shown, state } = fixture(t, { preview: { count: 0 } });
  open();
  const line = name => talks().find(item => item.name === name);
  await press(menu(line('Current')).choice('Renommer'));
  const field = () => shown().querySelector('.s-ecrit input');
  assert.equal(field().value, 'Current');
  // Échap leaves it.
  await write(field(), 'Autre', 'Escape');
  assert.deepEqual([calls, field()], [[], null]);
  await press(menu(line('Current')).choice('Renommer'));
  await write(field(), '  Un   renard  ');
  assert.deepEqual(calls, [
    ['history/rename', { id: 'current', title: 'Un renard' }],
    ['title', 'Un renard'],
  ]);
  assert.ok(line('Un renard'));
  // Its project only: the menu ticks its own; moved, its name unchanged.
  calls.length = 0;
  const choices = menu(line('Past'));
  assert.deepEqual(['Default project', 'A project'].map(name => choices.choice(name).getAttribute('aria-checked')), ['false', 'true']);
  await press(choices.choice('Default project'));
  assert.deepEqual(calls.filter(([route]) => !route.startsWith('takes/preview')), [['projects/move', { id: 'past', projectId: 'inbox' }]]);
  assert.equal(state.historyItems.find(item => item.id === 'past').projectId, 'inbox');
  assert.deepEqual(talks('Default project').map(item => item.name), ['Past']);
  assert.equal(state.projectId, 'project', 'the open conversation stays in its project');
});
test('the conversation set aside during a work, moved from the panel or left without its project, follows it (0.6.87)', async t => {
  // Taken back, its next save put it back in the project it had left (a save names its project), or
  // failed for good in one deleted.
  const { open, projects, talks, menu, press, asking, state } = fixture(t, { preview: { count: 0 } });
  // (21/12) Several set aside at once (state.asides): each follows its own conversation, not another's.
  const aside = { conversationId: 'past', projectId: 'project', title: 'Past' },
    other = { conversationId: 'elsewhere', projectId: 'project', title: 'Ailleurs' };
  state.asides = new Map([
    ['past', aside],
    ['elsewhere', other],
  ]);
  open();
  await press(menu(talks().find(line => line.name === 'Past')).choice('Default project'));
  assert.equal(aside.projectId, 'inbox');
  assert.equal(other.projectId, 'project', 'another set aside stays in its project');
  assert.equal(state.projectId, 'project', 'the one shown stays in its project');
  // Its project deleted (the server moves its conversations to « Default project »): every one set aside in it.
  aside.projectId = 'project';
  await press(menu(projects().find(line => line.name === 'A project')).choice('Supprimer'));
  await press(leBouton(asking(), 'Supprimer'));
  assert.deepEqual([aside.projectId, other.projectId], ['inbox', 'inbox']);
});
test('before a move, the panel says the numbers its takes will take, and waits for « Déplacer »; nothing to say, it moves at once', async t => {
  const { calls, open, talks, menu, asking, press, state } = fixture(t),
    move = () => press(menu(talks().find(line => line.name === 'Current')).choice('Default project')),
    moved = () => calls.some(([route]) => route === 'projects/move');
  open();
  await move();
  assert.deepEqual(calls.at(-1), ['takes/preview?conversation=current&project=inbox', undefined]);
  assert.equal(asking().querySelector('span').textContent, 'Ses 4 prises prendront les numéros 33 à 36 dans « Default project ».');
  // « Garder »: it stays. One take: said for one.
  await press(leBouton(asking(), 'Garder'));
  assert.deepEqual([asking(), moved()], [null, false]);
  state.preview = { count: 1, first: 12, last: 12 };
  await move();
  assert.equal(asking().querySelector('span').textContent, 'Sa prise prendra le numéro 12 dans « Default project ».');
  await press(leBouton(asking(), 'Déplacer'));
  assert.deepEqual([asking(), moved(), state.historyItems.find(item => item.id === 'current').projectId], [null, true, 'inbox']);
  // None: nothing asked.
  state.preview = { count: 0, first: 12, last: 11 };
  await press(menu(talks().find(line => line.name === 'Past')).choice('Default project'));
  assert.deepEqual([asking(), state.historyItems.find(item => item.id === 'past').projectId], [null, 'inbox']);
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

test('a project shows its three last conversations and that of the open tab; « Voir les 3 autres » shows the others, « Réduire » folds them; a search shows all it finds', async t => {
  const items = [1, 2, 3, 4, 5, 6].map(n => ({ id: 'c' + n, title: 'Talk ' + n, projectId: 'project', updatedAt: '2026-11-0' + n })),
    { state, ui, open, shown, talks, press, search } = fixture(t, { conversationId: 'c6', historyItems: items });
  open();
  const names = () => talks().map(line => line.name),
    more = () => shown().querySelector('.projets-ligne.autres button');
  assert.deepEqual(names(), ['Talk 6', 'Talk 5', 'Talk 4']);
  assert.deepEqual([more().textContent, more().getAttribute('aria-expanded')], ['Voir les 3 autres', 'false']);
  await press(more());
  assert.equal(names().length, 6);
  // The keyboard goes to the first one it uncovers.
  assert.equal(document.activeElement.closest('.projets-ligne').dataset.cle, 'c:c3');
  assert.deepEqual([more().textContent, more().getAttribute('aria-expanded')], ['Réduire', 'true']);
  await press(more());
  assert.equal(names().length, 3);
  // Closed, the choice is forgotten; the open conversation always there, at its place.
  await press(more());
  state.conversationId = 'c2';
  ui.render();
  await attendre();
  open();
  assert.deepEqual(names(), ['Talk 6', 'Talk 5', 'Talk 4', 'Talk 2']);
  await search('talk');
  assert.equal(names().length, 6);
  assert.equal(more(), null);
  // Four, one of them the open one beyond the three: nothing left to show, no button.
  state.historyItems = items.slice(1, 5);
  await search('');
  assert.deepEqual([names().length, more()], [4, null]);
});
test('(21/12, décision 18) the conversations by their last activity; opening an older one keeps the order of the projects', async t => {
  const newer = { id: 'new', title: 'New', projectId: 'project', createdAt: '2026-11-08', updatedAt: '2026-11-08' },
    older = { id: 'old', title: 'Old', projectId: 'project', createdAt: '2026-11-07', updatedAt: '2026-11-07' };
  const { ui, state, calls, open, projects, talks, press } = fixture(t, { conversationId: newer.id, historyItems: [newer, older] });
  open();
  const order = projects().map(line => line.name);
  assert.deepEqual(talks().map(line => line.name), ['New', 'Old']);
  await press(talks()[1].pick);
  assert.deepEqual(calls, [['open', 'old']]);
  state.conversationId = older.id;
  older.updatedAt = '2026-11-09';
  state.historyItems = [older, newer];
  ui.render();
  await attendre();
  open();
  assert.deepEqual(talks().map(line => [line.name, line.current]), [['Old', true], ['New', false]]);
  assert.deepEqual(projects().map(line => line.name), order);
});

test('a new unsaved conversation is first under its project and stays first after saving', t => {
  const past = { id: 'past', title: 'Past', projectId: 'project', createdAt: '2026-11-07', updatedAt: '2026-11-09' },
    other = { id: 'other', title: 'Other', projectId: 'inbox', createdAt: '2026-11-08', updatedAt: '2026-11-08' };
  const { ui, state, open, talks } = fixture(t, { conversationId: null, historyItems: [past, other] });
  const names = () => (open(), talks('A project').map(line => line.name));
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
  const { open, talks, projects, shown, $ } = fixture(t, { conversationId: null, historyItems: [] });
  $('conversation-title').textContent = 'Nouvelle conversation';
  open();
  assert.deepEqual(talks(), []);
  // Its project is there, empty; the default one, empty too, goes last. « Aucune conversation » only when a search finds none.
  assert.deepEqual(projects().map(line => line.name), ['A project', 'Default project']);
  const empty = shown().querySelector('.projets-vide');
  assert.deepEqual([empty.textContent, empty.hidden], ['Aucune conversation', true]);
});

test('the search of the panel finds only conversations, by their words, case and accents aside: their projects, with them alone', async t => {
  const items = [
    { id: 'a', title: 'Renard sous la neige', projectId: 'project', createdAt: '2026-11-08' },
    { id: 'b', title: 'Été à la plage', projectId: 'project', createdAt: '2026-11-07' },
  ];
  const { open, shown, projects, talks, search } = fixture(t, { conversationId: 'a', historyItems: items });
  open();
  // The keyboard is in it as the panel opens.
  assert.equal(document.activeElement, shown().querySelector('.champ input'));
  assert.equal(document.activeElement.placeholder, 'Chercher une conversation');
  await search('ete');
  assert.deepEqual([projects().map(line => line.name), talks().map(line => line.name)], [['A project'], ['Été à la plage']]);
  await search(' PLAGE ');
  assert.deepEqual(talks().map(line => line.name), ['Été à la plage']);
  // The name of a project finds nothing: the search is for conversations.
  await search('project');
  assert.deepEqual(projects(), []);
  await search('chat');
  // (25/12) « Rien trouvé. » une fois que le serveur a répondu : d'ici là, rien.
  assert.equal(shown().querySelector('.projets-vide').hidden, true);
  await attendre(200);
  const empty = shown().querySelector('.projets-vide');
  assert.deepEqual([empty.textContent, empty.hidden], ['Rien trouvé.', false]);
});

test('(25/12) la recherche du panneau trouve aussi ce qui a été dit : le passage sous le nom, les mots en clair, sans déplacer les noms', async t => {
  const items = [
    { id: 'a', title: 'Trouver un logo', projectId: 'project', createdAt: '2026-11-08' },
    { id: 'b', title: 'Ranger les images', projectId: 'project', createdAt: '2026-11-09' },
    { id: 'c', title: 'Un voyage', projectId: 'inbox', createdAt: '2026-11-07' },
  ];
  const demandes = [];
  const passages = {
    logo: [
      { conversation: 'b', extrait: [['Le fichier ', false], ['logo', true], ['.png passe à 36 Ko', false]] },
      { conversation: 'a', extrait: [['Trois idées de ', false], ['logo', true]] },
      { conversation: 'c', extrait: [['Un ', false], ['logo', true], [' de gare', false]] },
      // (Une conversation que la page ne liste pas : rien pour elle.)
      { conversation: 'partie', extrait: [['logo', true]] },
    ],
  };
  const { open, shown, projects, talks, search } = fixture(t, { historyItems: items, trouvees: mots => (demandes.push(mots), passages[mots]) });
  open();
  await search('lo');
  await search('log');
  await search('logo');
  // Les noms tout de suite, sans attendre le serveur.
  assert.deepEqual(talks().map(line => line.name), ['Trouver un logo']);
  assert.deepEqual(demandes, []);
  await attendre(200);
  // Une seule demande, pour ce qui est tapé à la fin de la frappe.
  assert.deepEqual(demandes, ['logo']);
  assert.deepEqual(projects().map(line => line.name), ['A project', 'Default project']);
  // Le nom trouvé reste à sa place, son passage dessous ; ce que le serveur seul trouve vient après.
  assert.deepEqual(talks().map(line => line.name), ['Trouver un logo', 'Ranger les images', 'Un voyage']);
  const premier = talks()[0].row;
  assert.ok(premier.classList.contains('avec-extrait'));
  assert.equal(premier.querySelector('.projets-extrait').textContent, 'Trois idées de logo');
  assert.equal(premier.querySelector('.projets-extrait b').textContent, 'logo');
  // Une lettre de plus : le passage d'avant reste tant qu'il porte encore les mots, sinon il part aussitôt.
  await search('logo.');
  assert.deepEqual(talks().map(line => line.name), ['Ranger les images']);
  // La réponse pour ces mots-là remplace ce qui attendait.
  await attendre(200);
  assert.deepEqual(talks(), []);
  assert.equal(shown().querySelector('.projets-vide').textContent, 'Rien trouvé.');
});

test('a conversation says in the panel what its tab says: its sign, its last picture; the folder of a project beside its name', t => {
  const { open, projects, talks } = fixture(t, {
    projects: [{ id: 'inbox', name: 'Conversations' }, { id: 'project', name: 'A project', workspace: 'F:\\Projets\\site' }],
    says: { past: { signe: 'a-vous', vignette: '/v.webp' } },
  });
  open();
  const past = talks().find(line => line.name === 'Past').row;
  assert.equal(past.querySelector('.signe').getAttribute('aria-label'), 'À vous');
  assert.equal(past.querySelector('img').getAttribute('src'), '/v.webp');
  assert.equal(talks().find(line => line.name === 'Current').row.querySelector('.signe, img'), null);
  assert.equal(projects().find(line => line.name === 'A project').row.querySelector('.projets-chemin').textContent, 'F:\\Projets\\site');
});

test('the folders where the agent worked in no project: under the default one, « En faire un projet » makes one of its own', async t => {
  const travaux = [
      { folder: 'compteur', path: 'D:\\travaux\\compteur', about: 'Un compteur', project: null },
      { folder: 'site', path: 'D:\\travaux\\site', about: '', project: null },
      { folder: 'fait', path: 'D:\\travaux\\fait', about: '', project: 'project' },
    ],
    { open, shown, calls, press } = fixture(t, { works: { path: 'D:\\travaux', travaux } });
  open();
  await attendre();
  const more = () => shown().querySelectorAll('.projets-ligne.autres button').at(-1),
    folders = () => shown().querySelectorAll('.projets-ligne.travail');
  // Folded; the one made a project is no longer there.
  assert.deepEqual([more().textContent, folders().length], ['Voir ses 2 dossiers', 0]);
  await press(more());
  assert.deepEqual(folders().map(line => line.querySelector('.coupe').textContent), ['compteur', 'site']);
  await press(leBouton(folders()[0], 'En faire un projet'));
  assert.deepEqual(calls.filter(([route]) => route === 'agent/travaux/projet'), [['agent/travaux/projet', { folder: 'compteur' }]]);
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

test('the Pellicule keeps the current messages and draft', async t => {
  const state = {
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
    requestSettingsClose: action => context.settingsGuard.requestClose(action),
    updateControls() {},
    notice() {},
    state,
    $: id => (id === 'prompt' ? prompt : { setAttribute: (name, value) => (attributes[name] = value) }),
    assetsUI: { flush: async () => true },
    dejaGardee: () => false,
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
  poserLeMonde({ document }, t);
  vues(context).showLibrary();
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
test('(21/12) in the Archives the panel is the same: the conversation of the open tab lit, a click opens it', async t => {
  const { calls, open, talks, press } = fixture(t, {
    view: 'library',
    conversationId: null,
    historyItems: [],
    messages: [{ role: 'user', content: 'Unsaved' }],
    saveHistory: false,
  });
  open();
  const [line] = talks();
  assert.equal(line.current, true);
  await press(line.pick);
  assert.deepEqual(calls, [['open', null]]);
});

// (21/12, les onglets en haut) No pastille any more: the tab of the conversation says « Projet / Conversation » in its
// bubble, in the Archives too.
test('the Pellicule on screen: the conversation unchanged, its tab says « Projet / Conversation »', t => {
  const { ui, state, $ } = fixture(t),
    before = JSON.stringify(state.historyItems);
  state.view = 'library';
  ui.render();
  assert.equal(bulleDe({ projet: state.projectId }, $('conversation-title').textContent, state.projects), 'A project / Current conversation');
  assert.equal($('thread-project-name').textContent, 'A project');
  assert.equal(JSON.stringify(state.historyItems), before);
  assert.equal(state.conversationId, 'current');
});

test('the library locks navigation while pending descriptions and saves complete', async t => {
  const state = { status: {}, view: 'chat' },
    document = { body: { dataset: {} } };
  let release, pending;
  const gate = new Promise(resolve => {
      release = resolve;
    }),
    context = {
      requestSettingsClose: action => context.settingsGuard.requestClose(action),
      state,
      $: () => ({ setAttribute() {} }),
      updateControls() {},
      notice() {},
      sayInput() {},
      assetsUI: { flush: () => gate },
      dejaGardee: () => false,
      persistConversation: async () => true,
      settingsGuard: {
        requestClose: action => {
          pending = action();
        },
      },
      projectUI: { render() {} },
      libraryUI: { show() {} },
    };
  poserLeMonde({ document }, t);
  try {
    vues(context).showLibrary();
    assert.equal(state.loadingHistory, true);
  } finally {
    release(true);
    await pending;
  }
  assert.equal(state.loadingHistory, false);
  assert.equal(state.view, 'library');
});
test('an action clicked before the page knows its token waits for it instead of being refused', async t => {
  const state = { token: '' },
    sent = [];
  const context = versLeServeur({ state });
  poserLeMonde({
    fetch: async (url, options) => {
      sent.push([url, options.headers.Authorization]);
      return { ok: true };
    },
  }, t);
  // The first answer of the server takes seconds while the model loads; the page is already usable.
  const clicked = context.api('studio');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(sent, [], 'nothing leaves without a token');
  state.token = 'abc';
  context.tokenKnown();
  await clicked;
  assert.deepEqual(sent, [['/api/studio', 'Bearer abc']]);
});
test('Chat and Studio are two views of one conversation: switching is immediate, even during an answer', async t => {
  const state = { status: {}, view: 'chat', conversationId: 'kept', generating: true },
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
      requestSettingsClose: action => action(),
      state,
      $: id => ({ id, setAttribute() {}, focus() {}, replaceChildren: (...nodes) => drawn.push([id, ...nodes]) }),
      updateControls: () => synced++,
      // (0.6.841) The words of the small window are those of the Studio as it comes.
      sayInput: () => said.push(state.view),
      scrollToBottom() {},
      notice() {},
      assetsUI: { flush: async () => true },
      dejaGardee: () => false,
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
  poserLeMonde({ document }, t);
  const { showStudio, showChat } = vues(context);
  try {
    // An answer is being written: the Studio still opens, nothing is locked.
    showStudio();
    assert.equal(state.view, 'studio');
    assert.equal(opened, undefined, 'the tools load without locking the page');
    assert.equal(synced, 1);
    assert.deepEqual(said, ['studio']);
    // (0.6.600) The bobine under it, drawn at once; (0.6.939) its name on its band, nothing of it in the bar.
    assert.deepEqual(drawn, [['bobine-body', { desk: 'bobine' }]]);
    showChat();
    assert.equal(state.view, 'chat');
    assert.equal(synced, 2);
  } finally {
    loaded();
  }
});
test('a deferred library action opens the Pellicule though an answer began meanwhile; an update begun meanwhile holds it', async t => {
  // Until 0.6.80 nothing opened while an answer was written: the page held its navigation. Since
  // 0.6.81 any page opens during a work (it goes on in its conversation, the miniature shows it);
  // what still holds the page (an update, a load) is looked at again when the action comes.
  poserLeMonde({ document: { body: { dataset: {} }, documentElement: { dataset: {} }, visibilityState: 'hidden' } }, t);
  for (const [began, opens] of [
    ['generating', true],
    ['updating', false],
  ]) {
    const state = { status: {}, view: 'chat' };
    let deferred,
      flushes = 0,
      shown = 0;
    const context = {
      requestSettingsClose: action => context.settingsGuard.requestClose(action),
      state,
      $: () => ({ setAttribute() {} }),
      updateControls() {},
      notice() {},
      assetsUI: {
        flush: async () => {
          flushes++;
          return true;
        },
      },
      dejaGardee: () => false,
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
    vues(context).showLibrary();
    state[began] = true;
    await deferred();
    assert.equal(state.view, opens ? 'library' : 'chat', began);
    assert.equal(flushes, opens ? 1 : 0, began);
    assert.equal(shown, opens ? 1 : 0, began);
  }
});
test('failed library preparation keeps the chat visible and releases navigation controls', async t => {
  poserLeMonde({ document: { body: { dataset: {} } } }, t);
  for (const failure of [false, new Error('Description save failed')]) {
    const state = { status: {}, view: 'chat' };
    let pending,
      renders = 0,
      notices = [];
    const context = {
      requestSettingsClose: action => context.settingsGuard.requestClose(action),
      state,
      $: () => ({ setAttribute() {} }),
      updateControls() {},
      notice: text => notices.push(text),
      assetsUI: {
        flush: async () => {
          if (failure) throw failure;
          return false;
        },
      },
      dejaGardee: () => false,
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
    vues(context).showLibrary();
    await pending;
    assert.equal(state.view, 'chat');
    assert.equal(state.loadingHistory, false);
    assert.equal(renders, 0);
    assert.equal(notices.length, failure ? 1 : 0);
  }
});

test('a project is renamed in its line (Entrée keeps it, Échap leaves it) and deleted after its question', async t => {
  const { $, calls, state, open, shown, projects, menu, asking, press, write } = fixture(t);
  open();
  const field = () => shown().querySelector('.s-ecrit input'),
    project = name => projects().find(line => line.name === name);
  assert.deepEqual(menu(project('A project')).choices, ['Renommer', 'Supprimer']);
  project('A project').more.click();
  await press(menu(project('A project')).choice('Renommer'));
  assert.equal(field().value, 'A project');
  await write(field(), 'Autre nom', 'Escape');
  assert.deepEqual(calls, []);
  await press(menu(project('A project')).choice('Renommer'));
  await write(field(), '  Alpha   2 ');
  assert.deepEqual(calls, [['projects/save', { id: 'project', name: 'Alpha 2' }]]);
  assert.equal($('thread-project-name').textContent, 'Alpha 2');
  // The question in its line, then deleted; its conversations go to « Default project ».
  await press(menu(project('Alpha 2')).choice('Supprimer'));
  assert.match(asking().textContent, /^Supprimer « Alpha 2 » \?/);
  await press(leBouton(asking(), 'Supprimer'));
  assert.deepEqual(calls.at(-1), ['projects/delete', { id: 'project', confirm: true }]);
  assert.deepEqual(
    state.projects.map(item => item.id),
    ['inbox'],
  );
  assert.equal(state.projectId, 'inbox');
  assert.equal($('thread-project-name').textContent, 'Default project');
});

test('a renamed project keeps its place; the panel lists the projects the newest first', async t => {
  const { calls, state, open, shown, projects, menu, press, write } = fixture(t, {
    projects: [
      { id: 'inbox', name: 'Conversations' },
      { id: 'project', name: 'Alpha' },
      { id: 'second', name: 'Bravo' },
      { id: 'third', name: 'Charlie' },
    ],
    historyItems: [{ id: 'current', title: 'Current', projectId: 'inbox', updatedAt: '2026-11-08' }],
  });
  open();
  await press(menu(projects().find(line => line.name === 'Alpha')).choice('Renommer'));
  await write(shown().querySelector('.s-ecrit input'), 'Alpha 2');
  assert.deepEqual(calls.at(-1), ['projects/save', { id: 'project', name: 'Alpha 2' }]);
  // The server renames it where it is: put last here, it went back to its place at the next launch.
  assert.deepEqual(
    state.projects.map(item => item.name),
    ['Conversations', 'Alpha 2', 'Bravo', 'Charlie'],
  );
  // Without takes, the newest made first.
  assert.deepEqual(projects().map(line => line.name), ['Default project', 'Charlie', 'Bravo', 'Alpha 2']);
});

test('« Nouveau projet », at the foot: its name in its place; the project made is in the list, empty, the page as it was', async t => {
  const { calls, state, open, shown, projects, press, write } = fixture(t);
  open();
  const foot = shown().querySelector('.projets-pied');
  await press(leBouton(foot, 'Nouveau projet'));
  const field = foot.querySelector('input');
  assert.deepEqual([field.getAttribute('aria-label'), field.placeholder, document.activeElement === field], ['Nom du projet', 'Nom du projet', true]);
  await write(field, 'A new idea');
  assert.ok(state.projects.some(item => item.name === 'A new idea'));
  assert.deepEqual(calls, [['projects/save', { name: 'A new idea' }]]);
  assert.ok(projects().some(line => line.name === 'A new idea'));
  assert.ok(leBouton(foot, 'Nouveau projet'), 'the button is back');
  assert.equal(state.projectId, 'project');
});

// The requests of the page, with what serverRestarted needs: the answers of a server started again.
async function restartedServer(t, { token = 'old', version = '0.5.128', next = { token: 'new', version: '0.5.128' }, updating = false, valid = next.token } = {}) {
  const state = { token, version, updating, closingApp: false, messages: [], images: [], videos: [], thinking: true, view: 'chat', historyItems: [] },
    sent = [],
    kept = new Map(),
    reloads = [];
  let asked = 0;
  const context = { state, $: id => (id === 'prompt' ? { value: 'Un brouillon' } : { textContent: 'Une conversation' }) };
  poserLeMonde({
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
  }, t);
  assembler(context, versLeServeur, restauration);
  context.tokenKnown();
  return { context, state, sent, kept, reloads, asked: () => asked };
}

test('a page left open through a restart takes the new key itself and asks again (the same version)', async t => {
  const page = await restartedServer(t);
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

test('a refusal with the key still valid is a refusal; during an update, the update reloads the page', async t => {
  const same = await restartedServer(t, { next: { token: 'old', version: '0.5.128' }, valid: 'other' });
  await assert.rejects(same.context.api('status'), { status: 401 });
  const updating = await restartedServer(t, { updating: true });
  await assert.rejects(updating.context.api('status'), { status: 401 });
  assert.equal(updating.asked(), 0);
});

test('a page of an older version reloads, its draft kept in its tab for the page that replaces it', async t => {
  const page = await restartedServer(t, { next: { token: 'new', version: '0.5.129' } });
  let settled = false;
  void page.context.api('status').finally(() => (settled = true));
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.deepEqual(page.reloads, [true]);
  assert.equal(page.state.updateReload, true, 'no « Quitter la page ? »');
  assert.equal(settled, false, 'what asked waits: the page goes');
  const kept = JSON.parse(page.kept.get(RESUME));
  assert.equal(kept.prompt, 'Un brouillon');
  assert.equal(kept.title, 'Une conversation');
  assert.equal(kept.view, 'chat');
  // Not in the history: its messages go with it.
  assert.deepEqual(kept.messages, []);
});

test('any page opens while a work goes on (0.6.81): the places and the panel stay open; moving or deleting waits, and says why', async t => {
  const { ui, state, $, calls, open, talks, menu, press, shown } = fixture(t, {
    generating: true,
    status: { toolJob: { id: 'job', state: 'generating' } },
    // (21/12) Axolithe answers in it: its turn in the registry of turns (no work of the page any more).
    turns: new Map([['current', {}]]),
  });
  // (0.6.600) No tab « Bobine » any more: the bobine is under the Studio.
  const places = ['chat-open', 'studio-open', 'library-open', 'thread-pill'].map(id => $(id));
  // (21/12) The buttons of the tabs too (none in this page).
  globalThis.document.querySelectorAll = selector =>
    selector === '#thread-pill,#chat-open,#studio-open,#library-open,#bar-tabs button' ? places : [];
  ui.sync();
  // Until 0.6.80 they were greyed, without a word, as long as Axolithe worked.
  assert.deepEqual(places.map(place => place.disabled), [false, false, false, false]);
  // The panel opens; a conversation pressed opens it.
  const past = () => (shown() || open(), talks().find(line => line.name === 'Past'));
  await press(past().pick);
  assert.deepEqual(calls.at(-1), ['open', 'past']);
  // Deleting it or moving it waits for the end of the work, and says why under the pointer; its name may change.
  const choices = menu(past()),
    held = name => [choices.choice(name).getAttribute('aria-disabled'), choices.choice(name).dataset.tip];
  assert.equal(held('Renommer')[0], null);
  for (const name of ['Supprimer', 'Default project']) {
    assert.equal(held(name)[0], 'true');
    assert.match(held(name)[1], /ne peut être ni déplacé ni supprimé : attendez sa fin\.$/);
    choices.choice(name).click();
  }
  assert.deepEqual(calls.at(-1), ['open', 'past'], 'pressed, it does nothing');
  await press(past().more);
  // While Axolithe sets the Studio on screen (2 to 3 s, 0.6.19), the places wait for it, and say why.
  state.studio = { settingUp: () => true };
  ui.sync();
  assert.deepEqual(places.map(place => place.disabled), [true, true, true, true]);
  assert.equal($('studio-open').dataset.tip, 'Axolithe règle le Studio…');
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
  const after = menu(past());
  for (const name of ['Supprimer', 'Default project']) assert.equal(after.choice(name).getAttribute('aria-disabled'), null);
});


test('un projet supprimé dans une autre fenêtre : la page et ses conversations de côté passent dans « Default project »', t => {
  const { state, ui } = fixture(t, { conversationId: null, messages: [], projectId: 'project' }),
    aCote = { conversationId: 'loin', projectId: 'project' };
  state.asides = new Map([['loin', aCote]]);
  assert.ok(state.projects.some(projet => projet.id === 'project'));
  ui.recevoir(state.projects.filter(projet => projet.id !== 'project'));
  assert.deepEqual([state.projectId, aCote.projectId, state.historyItems.some(item => item.projectId === 'project')], ['inbox', 'inbox', false]);
});

test('renommée ou déplacée dans une autre fenêtre, une conversation l’est ici : la liste, son onglet, la page, celle de côté', t => {
  const { $, state, ui, calls } = fixture(t),
    aCote = { conversationId: 'past', projectId: 'project', title: 'Past' },
    ecouteurs = {};
  state.asides = new Map([['past', aCote]]);
  state.fil = { ecouter: (genre, suite) => (ecouteurs[genre] = suite) };
  demarrage({ $, state, projectUI: ui, tabsUI: { echec() {} }, nameHere() {} }).ecouterLesConversations();
  const dit = (id, title, projet) => ecouteurs.conversation({ id, revision: 1, title, echec: null, projet });
  dit('past', 'Le phare', 'inbox');
  assert.deepEqual([aCote.title, aCote.projectId], ['Le phare', 'inbox']);
  dit('current', 'Le port', 'inbox');
  assert.equal(state.projectId, 'inbox');
  assert.deepEqual(calls.filter(([quoi]) => quoi === 'title'), [['title', 'Le port']]);
  assert.deepEqual(state.onglets, { past: 'inbox', current: 'inbox' });
  assert.deepEqual(
    state.historyItems.map(item => [item.id, item.title, item.projectId]),
    [['past', 'Le phare', 'inbox'], ['current', 'Le port', 'inbox']],
  );
});

test('un déplacement refusé par le serveur laisse son onglet dans son projet', async t => {
  const { state, calls, open, talks, menu, press } = fixture(t, { refuse: 'projects/move', preview: { count: 0 } });
  open();
  await press(menu(talks('A project').find(line => line.name === 'Past')).choice('Default project'));
  assert.deepEqual(calls.at(-1), ['notice', 'Déjà pris.']);
  assert.equal(state.onglets, undefined);
  assert.equal(state.historyItems[0].projectId, 'project');
});

test('« + » depuis l’accueil : les cartes récentes, dessinées pendant le changement, se cliquent encore après', t => {
  const { $, state, ui } = fixture(t, { conversationId: null, messages: [] }),
    grisees = () => [...$('resume-list').children].map(carte => carte.disabled);
  state.loadingHistory = true;
  ui.render();
  assert.deepEqual(grisees(), [true, true]);
  state.loadingHistory = false;
  ui.sync();
  assert.deepEqual(grisees(), [false, false]);
});

test('un seul signe se cherche quand son écriture en fait un mot (chinois, japonais, coréen), pas une lettre seule', () => {
  const demandes = [],
    dites = rechercheDite({ chercher: async mots => (demandes.push(mots), []), arrivee: () => {}, plusTard: faire => faire(), annuler: () => {} });
  for (const lettre of ['a', 'é', 'я', 'ω', 'ש', '7', '.', '😀']) dites.taper(lettre);
  assert.deepEqual(demandes, []);
  // Un signe hors du premier plan d'Unicode compte pour un, comme les autres.
  const signes = ['猫', '𠮷', 'ね', 'ネ', '집'];
  for (const signe of signes) dites.taper(signe);
  assert.deepEqual(demandes, signes);
  dites.taper('ab');
  assert.equal(demandes.at(-1), 'ab');
});

test('une conversation supprimée après sa question laisse le clavier à sa voisine, pas au vide', async t => {
  const items = ['a', 'b', 'c'].map((id, rang) => ({ id, title: 'Titre ' + id, projectId: 'project', updatedAt: '2026-11-0' + (9 - rang) }));
  const { open, talks, menu, asking, press } = fixture(t, { historyItems: items, effacer: true });
  open();
  const supprimer = async nom => {
    await press(menu(talks().find(line => line.name === nom)).choice('Supprimer'));
    const oui = leBouton(asking(), 'Supprimer');
    oui.focus();
    await press(oui);
  };
  const tenue = () => talks().find(line => line.row.contains(document.activeElement))?.name;
  await supprimer('Titre b');
  assert.equal(tenue(), 'Titre c', 'celle qui prend sa place');
  await supprimer('Titre c');
  assert.equal(tenue(), 'Titre a', 'sinon la dernière');
});

test('une ligne de la Corbeille dit les souvenirs que « Supprimer définitivement » emporte, seulement quand il y en a', async t => {
  const { $ } = poserPage(t);
  const jetee = (id, plus) => ({ id, title: id, reason: 'user', deletedAt: '2026-12-25T10:00:00.000Z', ...plus });
  const { refreshTrash } = corbeille({
    $,
    state: {},
    node: (tag, className = '', text = '') => Object.assign(document.createElement(tag), { className, textContent: text }),
    api: async () => Response.json({ conversations: [jetee('a', { memories: 0 }), jetee('b', { memories: 1 }), jetee('c', { memories: 3 })] }),
  });
  await refreshTrash();
  const fins = $('history-trash-list').children.map(ligne => ligne.querySelector('.history-trash-why').textContent.split(' · ').slice(2));
  assert.deepEqual(fins, [[], ['avec 1 souvenir'], ['avec 3 souvenirs']]);
});

test('dans la Corbeille, au clavier, restaurer ou effacer garde le clavier : la ligne qui prend la place, sinon « Application »', async t => {
  const { $ } = poserPage(t);
  const page = document.createElement('div'),
    retour = document.createElement('button'),
    liste = $('history-trash-list');
  page.setAttribute('data-settings-page', 'corbeille');
  retour.className = 'settings-back';
  page.append(retour, liste);
  document.body.append(page);
  let jetees = ['a', 'b', 'c'].map(id => ({ id, title: 'Titre ' + id, reason: 'user', deletedAt: '2026-12-25T10:00:00.000Z' }));
  const { refreshTrash } = corbeille({
    $,
    state: { view: 'chat' },
    node: (tag, className = '', text = '') => Object.assign(document.createElement(tag), { className, textContent: text }),
    api: async (route, body) => {
      if (route !== 'history/trash') jetees = jetees.filter(une => une.id !== body.id);
      return Response.json({ conversations: jetees });
    },
    notice: () => {},
    refreshHistory: async () => {},
  });
  await refreshTrash();
  const presser = async (titre, mot) => {
    const bouton = leBouton(liste.children.find(rang => rang.textContent.includes(titre)), mot);
    bouton.focus();
    bouton.click();
    await attendre(5);
  };
  const tenue = () => liste.children.find(rang => rang.contains(document.activeElement))?.textContent.match(/Titre \w/)[0];
  await presser('Titre b', 'Restaurer');
  assert.equal(tenue(), 'Titre c');
  await presser('Titre c', 'Supprimer définitivement');
  assert.equal(tenue(), 'Titre a');
  await presser('Titre a', 'Restaurer');
  assert.equal(document.activeElement, retour);
});
