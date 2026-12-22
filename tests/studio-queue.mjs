import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { QUEUE_KEY, QUEUE_MOST, createQueue, queueParts } from '../public/studio-queue.mjs';
import { DICTATING, SEND_NOW } from '../public/dictation.mjs';
import { HELD_WORDS } from '../public/creation-mots.mjs';

/** A sessionStorage of the page: what it holds, and whether it refuses. */
function tabStorage(held = {}) {
  const items = new Map(Object.entries(held));
  return {
    items,
    refuse: false,
    getItem(key) {
      if (this.refuse) throw Error('refused');
      return items.has(key) ? items.get(key) : null;
    },
    setItem(key, value) {
      if (this.refuse) throw Error('refused');
      items.set(key, String(value));
    },
    removeItem(key) {
      items.delete(key);
    },
  };
}
const asked = (prompt, conversation = 'c1') => ({ mode: 'image', prompt, conversation, project: 'p1', tries: 1 });

test('(0.6.466) the requests go in the order they were asked, one at a time', () => {
  const queue = createQueue();
  const first = queue.begin(asked('A'));
  assert.equal(first.state, 'running');
  assert.equal(first.at, 1);
  const [b, c] = [queue.add(asked('B')), queue.add(asked('C'))];
  assert.deepEqual(queue.waiting().map(entry => entry.prompt), ['B', 'C']);
  // The one being made is not the next.
  assert.equal(queue.next().id, b.id);
  queue.done(first.id);
  queue.start(b.id);
  assert.equal(queue.running().id, b.id);
  assert.equal(queue.next().id, c.id);
  queue.done(b.id);
  queue.start(c.id);
  queue.done(c.id);
  assert.equal(queue.next(), null);
  assert.deepEqual(queue.entries(), []);
});

test('(0.6.466) 20 requests wait at most: the 21st is refused (D6)', () => {
  const queue = createQueue();
  queue.begin(asked('en cours'));
  for (let at = 0; at < QUEUE_MOST; at++) assert.ok(queue.add(asked('n' + at)));
  assert.equal(queue.full(), true);
  assert.equal(queue.add(asked('de trop')), null);
  assert.equal(queue.waits(), QUEUE_MOST);
  // One taken away: there is room again. A failure does not count.
  queue.remove(queue.waiting()[0].id);
  queue.fail(queue.waiting()[0].id, 'raté');
  assert.equal(queue.full(), false);
  assert.ok(queue.add(asked('encore')));
  assert.ok(queue.add(asked('et encore')));
  assert.equal(queue.add(asked('trop')), null);
});

test('(0.6.466) its cross takes one away, « Vider la file » those that wait in the conversation', () => {
  const queue = createQueue();
  const running = queue.begin(asked('en cours'));
  const [b, c] = [queue.add(asked('B')), queue.add(asked('C'))];
  const elsewhere = queue.add(asked('D', 'c2'));
  // Never the one being made: « Arrêter » stops it.
  assert.equal(queue.remove(running.id), false);
  assert.equal(queue.remove(b.id), true);
  assert.deepEqual(queue.waiting().map(entry => entry.prompt), ['C', 'D']);
  queue.fail(c.id, 'raté');
  queue.add(asked('E'));
  queue.pause('stopped');
  queue.clear('c1');
  // The failure stays, with its own cross; another conversation keeps its own.
  assert.deepEqual(queue.entries().map(entry => [entry.prompt, entry.state]), [
    ['en cours', 'running'],
    ['C', 'failed'],
    ['D', 'paused'],
  ]);
  assert.equal(queue.get(elsewhere.id).state, 'paused');
  queue.forget('c2');
  assert.equal(queue.get(elsewhere.id), null);
});

test('(0.6.466) a request that fails is kept with its reason, and the next one goes', () => {
  const queue = createQueue();
  const b = queue.add(asked('B')),
    c = queue.add(asked('C'));
  queue.start(b.id);
  queue.fail(b.id, 'L’image de départ a été retirée du projet.');
  assert.equal(queue.next().id, c.id);
  assert.deepEqual(
    queue.failed().map(entry => [entry.prompt, entry.reason]),
    [['B', 'L’image de départ a été retirée du projet.']],
  );
  assert.equal(queue.waits(), 1);
});

test('(0.6.466) paused, nothing goes until « Reprendre », in their order', () => {
  const queue = createQueue();
  const b = queue.add(asked('B')),
    c = queue.add(asked('C')),
    d = queue.add(asked('D', 'c2'));
  queue.pause('stopped');
  assert.equal(queue.next(), null);
  assert.deepEqual(queue.paused('c1').map(entry => [entry.prompt, entry.reason]), [['B', 'stopped'], ['C', 'stopped']]);
  // A request asked once the queue is paused goes in its turn: it is not paused.
  const e = queue.add(asked('E'));
  assert.equal(queue.next().id, e.id);
  queue.done(e.id);
  queue.resume('c1');
  assert.deepEqual(queue.waiting().map(entry => entry.id), [b.id, c.id]);
  assert.equal(queue.get(d.id).state, 'paused');
  // The card held while one was about to be made: it goes back at its place, paused, with the tries it has left.
  queue.start(b.id);
  queue.tried(b.id, 2);
  queue.hold(b.id, 'card', 3);
  queue.pause('card');
  assert.deepEqual(
    queue.paused('c1').map(entry => [entry.prompt, entry.reason, entry.tries, Boolean(entry.later)]),
    [
      ['B', 'card', 3, false],
      ['C', 'card', 1, false],
    ],
  );
  // Held between two of its tries: the next one draws a seed of its own when it goes (`later`).
  queue.resume('c1');
  queue.start(b.id);
  queue.hold(b.id, 'card', 2, true);
  assert.deepEqual([queue.get(b.id).state, queue.get(b.id).tries, queue.get(b.id).later], ['paused', 2, true]);
});

test('(0.6.466) kept in its tab: a reload of that tab finds it paused, with the tries not begun (B1)', () => {
  const storage = tabStorage(),
    queue = createQueue({ storage, tab: 'onglet-1' });
  const running = queue.begin({ ...asked('A'), tries: 3 });
  queue.tried(running.id, 2);
  queue.add(asked('B'));
  const c = queue.add(asked('C'));
  queue.fail(c.id, 'raté');
  queue.add({ ...asked('D'), tries: 1 });
  const kept = JSON.parse(storage.items.get(QUEUE_KEY));
  assert.equal(kept.tab, 'onglet-1');
  assert.equal(kept.entries.length, 4);
  const again = createQueue({ storage, tab: 'onglet-1' });
  // The try being made is followed by the page; the third one waits, with B and D. Nothing goes by itself (D3).
  // (The third one of A, `later`: its seed its own, as in a series.)
  const found = again
    .entries()
    .map(entry => [entry.prompt, entry.state, entry.tries, entry.reason, Boolean(entry.later)]);
  assert.deepEqual(found, [
    ['A', 'paused', 1, 'reload', true],
    ['B', 'paused', 1, 'reload', false],
    ['C', 'failed', 1, 'raté', false],
    ['D', 'paused', 1, 'reload', false],
  ]);
  assert.equal(again.next(), null);
  again.resume('c1');
  assert.equal(again.next().prompt, 'A');
  // Emptied, nothing is kept.
  for (const entry of again.entries()) again.done(entry.id);
  assert.equal(storage.items.has(QUEUE_KEY), false);
});

test('(22/12) Moodix redémarré de lui-même (une mise à jour) : ce qui attendait attend encore, sans « Reprendre »', () => {
  const kept = new Map(),
    storage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: key => kept.delete(key) },
    queue = createQueue({ storage, tab: 'onglet' }),
    entry = (prompt, tries = 1) => ({ prompt, tries, conversation: 'k', mode: 'image' });
  // Une série de quatre, retenue après son deuxième essai ; une qui attend ; une que l'utilisateur avait arrêtée.
  const series = queue.begin(entry('A', 4));
  queue.tried(series.id, 2);
  queue.add(entry('B'));
  queue.pause('stopped');
  queue.add(entry('C'));
  queue.suivra();
  queue.leaving();
  const back = createQueue({ storage, tab: 'onglet' }),
    said = one => one.entries().map(({ prompt, state, reason, tries }) => [prompt, state, reason, tries]);
  assert.deepEqual(said(back), [['A', 'waiting', '', 2], ['B', 'paused', 'stopped', 1], ['C', 'waiting', '', 1]]);
  assert.equal(back.next().prompt, 'A');
  // Pour cette fois seulement : rechargée ensuite par l'utilisateur, la file revient en pause comme avant.
  assert.deepEqual(new Set(createQueue({ storage, tab: 'onglet' }).entries().map(({ state, reason }) => state + ' ' + reason)), new Set(['paused reload']));
});

test('(0.6.466) a take of one try made when the page was reloaded leaves nothing to make', () => {
  const storage = tabStorage(),
    queue = createQueue({ storage, tab: 'onglet-1' });
  queue.begin(asked('A'));
  assert.deepEqual(createQueue({ storage, tab: 'onglet-1' }).entries(), []);
});

test('(0.6.466) a tab duplicated from it (another identity, navigation « navigate ») takes nothing', () => {
  const storage = tabStorage(),
    queue = createQueue({ storage, tab: 'onglet-1' });
  queue.add(asked('B'));
  // The copy has the storage of the first, and an identity of its own (app.js, TAB).
  const copy = createQueue({ storage: tabStorage(Object.fromEntries(storage.items)), tab: 'onglet-2' });
  assert.deepEqual(copy.entries(), []);
  assert.deepEqual(createQueue({ storage, tab: '' }).entries(), []);
});

test('(0.6.466) a storage unreadable or refused is ignored: the queue goes on in the page', () => {
  for (const held of ['{pas du json', JSON.stringify({ tab: 'onglet-1', entries: 'rien' }), JSON.stringify([1, 2])]) {
    const queue = createQueue({ storage: tabStorage({ [QUEUE_KEY]: held }), tab: 'onglet-1' });
    assert.deepEqual(queue.entries(), []);
  }
  const odd = tabStorage({
    [QUEUE_KEY]: JSON.stringify({
      tab: 'onglet-1',
      entries: [null, 3, { state: 'waiting' }, { id: 'x', state: 'waiting' }],
    }),
  });
  assert.deepEqual(createQueue({ storage: odd, tab: 'onglet-1' }).entries().map(entry => entry.id), ['x']);
  const refused = tabStorage();
  refused.refuse = true;
  const queue = createQueue({ storage: refused, tab: 'onglet-1' });
  queue.add(asked('B'));
  assert.equal(queue.next().prompt, 'B');
});

/**
 * (0.6.466) The Chat of the page (public/app.js) while the queue of the Studio goes on, run as the page runs it: what
 * decides whether a message leaves (updateControls), Entrée (sendMessage), ■ (its click), the work said held
 * elsewhere (workHeld), the question of the browser before the tab is closed (beforeunload). `studio`: what the
 * Studio says of its queue.
 */
async function chatOfPage() {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  // From `from` to `end` (a match of it kept: the end of a function, its closing brace).
  const piece = (from, end) => {
    const rest = source.slice(source.indexOf(from)),
      found = rest.match(end);
    assert.ok(source.includes(from) && found, from);
    return rest.slice(0, found.index + found[0].length);
  };
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id))
      nodes.set(id, {
        id,
        disabled: false,
        hidden: false,
        value: '',
        textContent: '',
        title: '',
        dataset: {},
        attributes: {},
        classList: { toggle() {} },
        setAttribute(name, value) {
          this.attributes[name] = value;
        },
        replaceChildren() {},
      });
    return nodes.get(id);
  };
  const notices = [],
    stops = [],
    calls = [],
    listeners = {},
    studio = { holds: true, queued: 2, waits: 2 };
  const state = {
    status: { state: 'ready', busy: false, logs: [], toolJob: { id: 'j', state: 'generating', fraction: 0.46 } },
    connected: true,
    config: {},
    messages: [],
    images: [],
    videos: [],
    saveHistory: true,
    conversationId: 'c1',
    work: { kind: 'studio', conversationId: 'c1' },
    // (21/12) The registry of turns (beginTurn): none yet.
    turns: new Map(),
    // Ce que Moodix demande dans le fil (chat/demandes/) : rien ici.
    demandes: { enCours: () => null, suivre() {}, carte() {}, debloquer() {} },
    studio: {
      queueHolds: () => studio.holds,
      queued: () => studio.queued,
      queueReason: () => (studio.queued ? 'Le chat attend la fin de la file du Studio.' : ''),
      queueWaits: () => studio.waits,
      stopQueue: () => stops.push('stop'),
      proposing: () => false,
    },
  };
  const context = {
    state,
    $: get,
    notice: text => notices.push(text),
    shownHere: id => !id || id === state.conversationId,
    titleOf: id => (id === 'c1' ? 'Un phare' : ''),
    api: async (...args) => (calls.push(args), {}),
    window: { addEventListener: (type, listener) => (listeners[type] = listener) },
    assetsUI: { hasDraft: () => false, setBusy() {} },
    settingsGuard: { isDirty: () => false },
    projectUI: { sync() {} },
    // (0.6.510) The cards of the films say what they wait for (public/film-card.mjs).
    tuneFilms() {},
    workflowsUI: { setBusy() {} },
    labels: { ready: 'Prêt' },
    HELD_WORDS,
    icon: () => ({}),
    document: { documentElement: { dataset: {} }, body: { dataset: {} }, querySelectorAll: () => [] },
    queueMicrotask,
    // (0.6.514) What « Envoyer » says while the dictation is held (public/dictation.mjs).
    DICTATING,
    // (0.6.657) No page of a LLM open here (Paramètres › Moodix AI).
    llmPageIsActive: () => false,
    // (0.6.802) The buttons of « Ordinateur et moteurs », greyed with their reason: not what is checked here.
    engineControls() {},
    // (21/12) A turn begun without its own stop is given a new one (beginTurn).
    AbortController,
    // (21/12) A message that leaves without a model chosen: what is missing said where it is set (model-ready.mjs).
    beforeSending: () => ({ said: 'Choisissez un LLM.', tab: 'llm' }),
    openSettings() {},
    settingsTabs: { select: tab => calls.push(['onglet', tab]) },
  };
  runInNewContext(
    [
      piece('function updateControls()', /(?=\/\*\* \(0\.6\.650\) The amount spent)/),
      // What another conversation holds (workHeld, awayWork, proposalAway), then (21/12) the registry of turns:
      // beginTurn, endTurn, turnOf, answering, anyTurn, busyHere, workIn, syncGenerating.
      piece('function workHeld(', /(?=\/\*\*\r?\n \* A work begins in the conversation on screen)/),
      piece('function sendAfterDictation() {', /\n\}\r?\n/),
      piece('async function sendMessage(event) {', /\n\}\r?\n/),
      // (21/12) Whether a message may wait at the server (written while Moodix AI answers here).
      piece('function peutAttendre() {', /\n\}\r?\n/),
      // (0.6.514) Entrée in the box.
      piece("$('prompt').onkeydown = event => {", /\n\};\r?\n/),
      piece("$('cancel').onclick = () => {", /\n\};\r?\n/),
      piece("window.addEventListener('beforeunload', event => {", /\n\}\);\r?\n/),
      'this.updateControls = updateControls; this.workHeld = workHeld; this.sendMessage = sendMessage;',
      'this.beginTurn = beginTurn; this.endTurn = endTurn; this.turnOf = turnOf; this.answering = answering;',
      'this.anyTurn = anyTurn; this.peutAttendre = peutAttendre; this.busyHere = busyHere;',
      'this.syncGenerating = syncGenerating; this.proposalAway = proposalAway;',
    ].join('\n'),
    context,
  );
  return { ...context, get, state, studio, notices, stops, calls, listeners };
}

// ■ says what it does, Entrée says why it waits (B3). (22/12) Ce que la file fait se lit au Studio et dans les cadres
// du fil : la saisie n'en dit plus rien.
test('(0.6.466) the Chat during the queue of the Studio (app.js): held from one request to the next', async () => {
  const page = await chatOfPage();
  const { get, state, studio, notices, stops, calls } = page;
  const chat = () => [
      state.sendHeld,
      get('send').hidden,
      get('cancel').hidden,
      get('cancel').title,
      get('compose-state').textContent,
    ],
    halt = 'Arrêter la génération : la file du Studio se met en pause';
  // A take of the Studio, two requests after it.
  page.updateControls();
  assert.deepEqual(chat(), [true, true, false, halt, '']);
  // Between two requests no take is on the server: the Chat is held all the same (a message would take the card).
  state.status.toolJob = null;
  studio.queued = 1;
  page.updateControls();
  assert.deepEqual(chat(), [true, true, false, halt, '']);
  // ■ then: the Studio pauses its queue, there is no take on the server to cancel.
  get('cancel').onclick();
  assert.deepEqual([stops, calls], [['stop'], []]);
  // Entrée with a message written: it waits, and the page says why (it said nothing); the box empty, nothing.
  get('prompt').value = 'Bonjour';
  page.updateControls();
  await page.sendMessage({ preventDefault() {} });
  get('prompt').value = '';
  page.updateControls();
  await page.sendMessage({ preventDefault() {} });
  assert.deepEqual(notices, ['Le chat attend la fin de la file du Studio.']);
  // Another conversation shown meanwhile: the queue holds its box too, and ■ there says what it stops.
  state.conversationId = 'c2';
  page.updateControls();
  const said = page.workHeld().replace(/ /g, ' ');
  assert.deepEqual(
    [state.sendHeld, get('send').hidden, get('cancel').hidden, get('cancel').title, get('compose-state').textContent, said],
    [true, true, false, halt, '', 'Génération en cours dans « Un phare » : attendez sa fin.'],
  );
  // Paused: it holds nothing.
  Object.assign(state, { conversationId: 'c1', work: null });
  Object.assign(studio, { holds: false, queued: 0 });
  page.updateControls();
  assert.deepEqual(chat(), [false, false, true, 'Interrompre la réponse', '']);
});

// (21/12) Several conversations answer at once at the server: each its own turn in the registry.
test('(21/12) the registry of turns (app.js): one per conversation, ■ stops the shown one', async () => {
  const page = await chatOfPage();
  const { get, state, studio, calls } = page;
  Object.assign(state, { work: null, generating: true });
  Object.assign(studio, { holds: false, queued: 0 });
  state.status.toolJob = null;
  assert.deepEqual([page.answering(), page.anyTurn(), page.turnOf('c1')], [false, false, null]);
  const one = page.beginTurn('c1'),
    two = page.beginTurn('c2');
  // Per conversation: the one shown by default, any other by its id.
  assert.deepEqual(
    [page.answering(), page.answering('c1'), page.answering('c2'), page.answering('c3'), page.anyTurn()],
    [true, true, true, false, true],
  );
  assert.equal(page.turnOf('c2'), two);
  // A message written in c1 may wait at the server; in c3, where nothing answers, it may not.
  get('prompt').value = 'Et en bleu ?';
  assert.equal(page.peutAttendre(), true);
  state.conversationId = 'c3';
  assert.equal(page.peutAttendre(), false);
  // ■ in c1: its turn stops, not c2's, even when state.controller holds c2's (the last begun).
  state.conversationId = 'c1';
  state.controller = two.controller;
  get('cancel').onclick();
  assert.deepEqual([one.controller.signal.aborted, two.controller.signal.aborted], [true, false]);
  // Over: its end kept, out of the registry; c2 answers still.
  let over = false;
  one.ended.then(() => (over = true));
  page.endTurn('c1');
  await one.ended;
  assert.deepEqual([over, page.answering('c1'), page.answering('c2'), page.anyTurn()], [true, false, true, true]);
  // No turn in c1 now: ■ stops state.controller, as before (another work of the page).
  const work = new AbortController();
  state.controller = work;
  get('cancel').onclick();
  assert.deepEqual([work.signal.aborted, two.controller.signal.aborted, calls], [true, false, []]);
  // An older turn of c2 ended late leaves the newer one in the registry.
  const three = page.beginTurn('c2', new AbortController());
  page.endTurn('c2', two);
  assert.equal(page.turnOf('c2'), three);
  page.endTurn('c2');
  assert.equal(page.anyTurn(), false);
});

// (21/12) Several conversations answer at once: the box of each one is held by its own answer only.
test('(21/12) Moodix AI answering in another conversation holds nothing here; in this one, as before', async () => {
  const page = await chatOfPage();
  const { get, state, studio, notices, calls } = page;
  Object.assign(state, { work: null });
  Object.assign(studio, { holds: false, queued: 0 });
  // The model answers (the server says it busy): for c1, its model awaited first.
  state.status = { ...state.status, toolJob: null, busy: true };
  const one = page.beginTurn('c1');
  one.waitingForModel = true;
  page.syncGenerating();
  assert.equal(state.generating, true, 'something runs, for what needs it globally');
  const chat = () => [
    state.sendHeld,
    get('send').hidden,
    get('cancel').hidden,
    get('cancel').title,
    get('compose-state').textContent,
    Boolean(get('attach').disabled),
  ];
  // In c1: ■ cancels it while its model loads, then stops it (its own line, in the thread, says what it does).
  page.updateControls();
  assert.deepEqual(chat(), [true, true, false, 'Annuler le message en attente', '', true]);
  one.waitingForModel = false;
  page.updateControls();
  assert.deepEqual(chat(), [true, true, false, 'Interrompre la réponse', '', true]);
  // In c2: free, nothing said of c1 (its tab says it), nothing of it to stop from here.
  state.conversationId = 'c2';
  page.updateControls();
  assert.deepEqual(chat(), [false, false, true, 'Interrompre la réponse', '', false]);
  assert.deepEqual([page.workHeld(), page.busyHere(), get('send').disabled], ['', false, true]);
  get('prompt').value = 'Et un chat roux ?';
  page.updateControls();
  assert.equal(get('send').disabled, false);
  // Sent: it leaves at once, without waiting for c1 nor declining anything (here no LLM is chosen: said where it is set).
  let declined = 0;
  studio.decline = () => (declined++, true);
  state.studio.decline = studio.decline;
  await page.sendMessage({ preventDefault() {} });
  assert.deepEqual([notices, calls, declined], [['Choisissez un LLM.'], [['onglet', 'llm']], 0]);
  assert.equal(one.controller.signal.aborted, false);
  // ■ is hidden here; pressed all the same, it stops nothing of c1.
  get('cancel').onclick();
  assert.equal(one.controller.signal.aborted, false);
  // Its own turn too (the server takes both, each in its place): c2 held by it, c1 by its own.
  const two = page.beginTurn('c2');
  page.updateControls();
  // What is written meanwhile may wait in the thread (at the server): « Envoyer » stays, beside ■.
  assert.deepEqual([chat(), get('send').disabled], [[true, false, false, 'Interrompre la réponse', '', true], false]);
  get('prompt').value = '';
  page.updateControls();
  assert.deepEqual(chat(), [true, true, false, 'Interrompre la réponse', '', true]);
  get('cancel').onclick();
  assert.deepEqual([one.controller.signal.aborted, two.controller.signal.aborted], [false, true]);
  // Both over: nothing runs any more.
  page.endTurn('c2');
  page.endTurn('c1');
  page.syncGenerating();
  state.status.busy = false;
  page.updateControls();
  assert.deepEqual([state.generating, state.sendHeld], [false, false]);
});

test('(21/12) the box of another conversation: free of a creation on the card and of a proposal waiting elsewhere; held by another tab', async () => {
  const page = await chatOfPage();
  const { get, state, studio } = page;
  Object.assign(studio, { holds: false, queued: 0 });
  Object.assign(state, { work: null, creating: false });
  state.status = { ...state.status, toolJob: null };
  const said = () => page.workHeld().replace(/\u00a0/g, ' ');
  const chat = () => [state.sendHeld, get('send').hidden, get('cancel').hidden, get('compose-state').textContent];
  get('prompt').value = 'Et un chat roux ?';
  // A take of c1 made on the card (its answer's creation), c2 shown: free (the server gives the card to each in turn),
  // nothing to stop from here. The Studio, which makes one at a time, still says where it is.
  state.conversationId = 'c2';
  state.status.toolJob = { id: 'j', state: 'generating', fraction: 0.4, conversationId: 'c1' };
  page.updateControls();
  assert.deepEqual(chat(), [false, false, true, '']);
  assert.equal(said(), 'Génération en cours dans « Un phare » : attendez sa fin.');
  state.status.toolJob = null;
  // A proposal of an answer of c1 waiting in the Studio (it holds one at a time): c2 is free; the Studio says where.
  const one = page.beginTurn('c1');
  Object.assign(state.studio, { proposing: () => true, heldFor: () => 'c1' });
  page.syncGenerating();
  page.updateControls();
  assert.deepEqual(chat(), [false, false, true, '']);
  assert.deepEqual([page.proposalAway(), said()], ['c1', 'Moodix attend votre accord dans « Un phare » : répondez-lui d’abord.']);
  // In c1, the proposal is its own: a message declines it.
  state.conversationId = 'c1';
  page.updateControls();
  assert.deepEqual([state.sendHeld, page.proposalAway(), page.workHeld()], [false, null, '']);
  Object.assign(state.studio, { proposing: () => false, heldFor: () => null });
  page.endTurn('c1', one);
  // The chat model busy for another tab, no answer of this page: held, as before.
  state.conversationId = 'c2';
  state.status.busy = true;
  page.syncGenerating();
  page.updateControls();
  assert.equal(state.sendHeld, true);
});

test('(22/12) a take made again from its window holds the box of no conversation: a message leaves beside it', async () => {
  const page = await chatOfPage();
  const { get, state, studio } = page;
  Object.assign(studio, { holds: false, queued: 0 });
  state.status = { ...state.status, toolJob: null };
  const chat = () => [state.sendHeld, get('send').hidden, get('cancel').hidden, get('compose-state').textContent];
  get('prompt').value = 'Et un chat roux ?';
  // (app.js, makeFromWindow: a creation of the page, state.creating, followed wherever the user goes.)
  state.controller = new AbortController();
  Object.assign(state, { conversationId: 'c1', work: { kind: 'action', conversationId: 'c1' }, creating: true });
  page.syncGenerating();
  page.updateControls();
  // No « ■ » either, here or in c2: it stops an answer, never a creation.
  assert.deepEqual(chat(), [false, false, true, '']);
  state.conversationId = 'c2';
  page.updateControls();
  assert.deepEqual(chat(), [false, false, true, '']);
});

test('(0.6.514) the Chat (app.js): « Envoyer » lit while the dictation listens, sent after it', async () => {
  const page = await chatOfPage();
  const { get, state, studio } = page;
  Object.assign(state, { work: null });
  Object.assign(studio, { holds: false, queued: 0 });
  state.status.toolJob = null;
  const pressed = [],
    submitted = [];
  let dictating = true;
  state.dictation = {
    busy: where => dictating && where === 'chat',
    sendTip: () => SEND_NOW,
    sendAfter: (where, then) => pressed.push({ where, then }),
  };
  get('chat-form').requestSubmit = () => submitted.push(get('prompt').value);
  const send = get('send'),
    arrow = () => [send.disabled, send.dataset.tip, send.attributes['aria-label']];
  // The box empty, its words to come: lit all the same, and it says what it does.
  page.updateControls();
  assert.deepEqual(arrow(), [false, SEND_NOW, SEND_NOW]);
  // Pressed: handed to the dictation, which ends; nothing leaves yet.
  await page.sendMessage({ preventDefault() {}, submitter: send });
  assert.deepEqual([pressed.length, pressed[0].where, typeof pressed[0].then, submitted], [1, 'chat', 'function', []]);
  // Sent from elsewhere meanwhile (« Reprendre la demande »): nothing, as before.
  await page.sendMessage({ preventDefault() {} });
  assert.equal(pressed.length, 1);
  // Entrée in the box (its focus given back by a click of the mouse on the microphone): the same as the arrow, and
  // nothing submitted yet; Maj+Entrée is a line.
  let prevented = 0;
  get('prompt').onkeydown({ key: 'Enter', shiftKey: true, preventDefault: () => prevented++ });
  get('prompt').onkeydown({ key: 'Enter', preventDefault: () => prevented++ });
  assert.deepEqual([pressed.length, typeof pressed[1].then, prevented, submitted], [2, 'function', 1, []]);
  pressed.pop();
  // Its words written: the message leaves with them, « Envoyer » itself again.
  dictating = false;
  get('prompt').value = 'Un chat roux';
  pressed[0].then();
  assert.deepEqual(submitted, ['Un chat roux']);
  assert.deepEqual(arrow(), [false, undefined, 'Envoyer le message']);
  // Another conversation shown before the words come: nothing leaves there.
  dictating = true;
  page.updateControls();
  await page.sendMessage({ preventDefault() {}, submitter: send });
  state.conversationId = 'c2';
  dictating = false;
  pressed[1].then();
  assert.deepEqual(submitted, ['Un chat roux']);
  // Something else holds the message (the history read): the dictation ends, nothing will leave; greyed as before.
  Object.assign(state, { conversationId: 'c1', loadingHistory: true });
  dictating = true;
  page.updateControls();
  assert.deepEqual(arrow(), [true, DICTATING, 'Envoyer le message']);
  await page.sendMessage({ preventDefault() {}, submitter: send });
  assert.equal(pressed[2].then, null);
});

test('(0.6.466, B1) the tab closed while requests of the Studio wait, paused too: the browser asks first', async () => {
  const { state, studio, listeners } = await chatOfPage();
  const asks = () => {
    const event = {
      prevented: false,
      preventDefault() {
        this.prevented = true;
      },
    };
    listeners.beforeunload(event);
    return event.prevented;
  };
  state.work = null;
  assert.equal(asks(), true);
  studio.waits = 0;
  assert.equal(asks(), false);
  // A take of the Studio alone, as before: reloaded, the page follows it again.
  state.work = { kind: 'studio', conversationId: 'c1' };
  assert.equal(asks(), false);
});

test('(0.6.470) a page that goes away keeps its queue as it was: what its failing requests do to it is not kept', async () => {
  // The page reloaded while a take is made, another request waiting: its requests fail in the browser, and what
  // it then made of its queue (the take « failed », the others paused for a stop) came back with the reload.
  const storage = tabStorage(),
    queue = createQueue({ storage, tab: 't1' }),
    running = queue.begin(asked('A')),
    waiting = queue.add(asked('B'));
  queue.leaving();
  queue.fail(running.id, 'Failed to fetch');
  queue.pause('stopped');
  queue.remove(waiting.id);
  // Read again by the page reloaded: the take under way is followed by the page (not a request any more), the one
  // that waited comes back paused by the reload, not by a stop, and nothing failed.
  const again = createQueue({ storage, tab: 't1' });
  assert.deepEqual(
    again.entries().map(entry => [entry.prompt, entry.state, entry.reason]),
    [['B', 'paused', 'reload']],
  );
  // Shown again as it was left (the browser kept the page): it keeps what it holds from then on.
  queue.leaving(false);
  assert.deepEqual(JSON.parse(storage.items.get(QUEUE_KEY)).entries.map(entry => [entry.prompt, entry.state]), [['A', 'failed']]);
});

// (0.6.478) What the window at the bottom right draws (work-miniature.mjs): a part per conversation, in the order the
// requests were asked; the one being made is the take of the window, without a line.
test('(0.6.478) queueParts: a part per conversation, each line with its words and its bubble', () => {
  const queue = createQueue();
  const labelled = (prompt, conversation, more = {}) => ({
    ...asked(prompt, conversation),
    ...more,
    label: { prompt, model: more.model ?? 'Krea 2', format: more.format ?? '16:9' },
  });
  const STATES = ['waiting', 'paused', 'failed'],
    said = parts => parts.map(part => [part.conversation, ...STATES.map(state => part[state].map(row => row.prompt))]);
  queue.begin(labelled('A', 'c1'));
  const b = queue.add(labelled('B', 'c1', { mode: 'video', model: 'LTX 2.5', format: '16:9 · 05.04 S' })),
    d = queue.add(labelled('D', 'c2', { tries: 3 })),
    c = queue.add(labelled('C', 'c1', { mode: 'audio', model: 'Bruitages', format: '' }));
  queue.fail(c.id, '');
  const parts = queueParts(queue.entries());
  assert.deepEqual(said(parts), [
    ['c1', ['B'], [], ['C']],
    ['c2', ['D'], [], []],
  ]);
  assert.deepEqual(parts[0].waiting, [
    {
      id: b.id,
      kind: 'video',
      icon: 'video',
      prompt: 'B',
      what: 'LTX 2.5 · 16:9 · 05.04 S',
      tries: 1,
      reason: '',
      tip: 'Vidéo · LTX 2.5 · 16:9 · 05.04 S\nB',
    },
  ]);
  // Its tries in its bubble; one that failed says why (the server gave nothing here), and what a click does.
  const [next] = parts[1].waiting,
    [failed] = parts[0].failed;
  assert.deepEqual([next.id, next.tries, next.tip], [d.id, 3, 'Image · Krea 2 · 16:9 · × 3\nD']);
  assert.deepEqual(
    [failed.kind, failed.icon, failed.tries, failed.reason, failed.tip],
    ['audio', 'wave', 1, 'La génération a échoué.', 'C\nUn clic remet ses réglages dans le Studio.'],
  );
  // Paused, each stays at its place in its part; the failure stays under them.
  queue.pause('stopped');
  assert.deepEqual(said(queueParts(queue.entries())), [
    ['c1', [], ['B'], ['C']],
    ['c2', [], ['D'], []],
  ]);
});
