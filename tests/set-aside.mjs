import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { vueDuTourEnCours } from '../public/tours.mjs';
import { poserLesLivres } from '../public/chat/attente.mjs';

/**
 * (21/12) A node of the page as the conversations set aside move them: appended, it leaves its parent; a fragment
 * appended gives its children (as a DocumentFragment does).
 */
class Box {
  constructor(name = '', fragment = false) {
    Object.assign(this, { name, fragment, childNodes: [], parentNode: null });
  }
  append(...items) {
    for (const item of items) {
      if (item.fragment) {
        this.append(...[...item.childNodes]);
        continue;
      }
      if (item.parentNode) item.parentNode.childNodes.splice(item.parentNode.childNodes.indexOf(item), 1);
      item.parentNode = this;
      this.childNodes.push(item);
    }
  }
  replaceChildren(...items) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    this.append(...items);
  }
  after(...items) {
    const parent = this.parentNode;
    for (const item of items) item.parentNode?.childNodes.splice(item.parentNode.childNodes.indexOf(item), 1);
    for (const item of items) item.parentNode = parent;
    parent.childNodes.splice(parent.childNodes.indexOf(this) + 1, 0, ...items);
  }
  before(item) {
    if (item.parentNode) item.parentNode.childNodes.splice(item.parentNode.childNodes.indexOf(item), 1);
    item.parentNode = this.parentNode;
    this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 0, item);
  }
  setAttribute() {}
  get childElementCount() {
    return this.childNodes.length;
  }
  contains(other) {
    return other === this || this.childNodes.some(child => child.contains(other));
  }
  names() {
    return this.childNodes.map(child => child.name);
  }
}

/**
 * (21/12) The page around the conversations set aside (public/app.js), run as the page runs it: where each one's
 * messages are (holderOf, messagesOf), the registry of turns, setAside and its kin, the end of a work (worksOver),
 * loadConversation and followServerTurn. `stored`: what the history gives of each conversation; `lives`: the turns
 * the server leads in them (tourVivant); `reprendre`: what follows one (reprendreLeTour).
 */
async function pageOfAsides({ enregistrer = null, saveHistory = true, stored = {}, lives = {}, reprendre = null, kept = {} } = {}) {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const piece = (from, end) => {
    const rest = source.slice(source.indexOf(from)),
      found = rest.match(end);
    assert.ok(source.includes(from) && found, from);
    return rest.slice(0, found.index);
  };
  const fields = {
    messages: new Box('messages'),
    prompt: { value: '', focus() {} },
    settings: { close() {} },
    welcome: { hidden: false },
    'conversation-title': { textContent: 'A' },
  };
  const seen = { asked: [], followed: [], confirms: [], rerendered: [], notices: [], bloques: [], relues: [] };
  const state = {
    view: 'chat',
    conversationId: 'A',
    projectId: 'inbox',
    messages: [{ role: 'user', content: 'a' }],
    images: [],
    videos: [],
    saveHistory,
    historyItems: [],
    turns: new Map(),
    asides: new Map(),
    arrivees: {
      waiting: new Set(),
      de: id => (state.arrivees.waiting.has(id) ? [{ id }] : []),
      charger() {},
      partis: ids => (seen.left ??= []).push(...ids),
      tousPartis: id => [{ id: 'm-' + id, message: { role: 'user', content: 'Parti de ' + id } }],
    },
  };
  fields.messages.append(new Box('a1'));
  let answer = true;
  const context = {
    state,
    $: id => fields[id],
    document: { createDocumentFragment: () => new Box('', true) },
    AbortController,
    api: async route => ({ json: async () => stored[decodeURIComponent(route.replace('history/', ''))] }),
    tourVivant: async (api, id) => (seen.asked.push(id), lives[id] ?? null),
    reprendreLeTour: reprendre ?? (async () => {}),
    vueDuTourEnCours,
    readAgain: async (id, { dit, dessinee }) => void seen.relues.push([id, dit, dessinee]),
    setTimeout: suite => suite(),
    conversationGardee: async (api, id) => kept[id],
    followServerTurn: null,
    demander: async (titre, { mots }) => (seen.confirms.push(mots), answer),
    // `enregistrer` : la conversation quittée n'est pas encore dans l'historique, et quand elle y est.
    saveBeforeLeaving: () => (enregistrer ? ((state.historyDirty = true), enregistrer()) : Promise.resolve(true)),
    noterGardee() {},
    leaveLibrary() {},
    projectUI: { render() {} },
    turnActions() {},
    renderAttachments() {},
    scrollToBottom() {},
    updateControls() {},
    unsentNote() {},
    // Un message resté sans réponse (chat/demandes/) : dit à l'ouverture, ou à la fin du tour qu'on suivait.
    sansReponse() {},
    bloquer: (id, raison) => seen.bloques.push([id, raison.erreur]),
    offerDetached: async () => {},
    notice: text => text && seen.notices.push(text),
    rememberConversation() {},
    contextMeter: { schedule() {} },
    citedTakes: { forget() {} },
    closedCalls: messages => [...messages],
    savedUser: message => ({ text: message.content, images: [], videos: [] }),
    setConversationTitle: title => (fields['conversation-title'].textContent = title),
    // Une création lancée à la main qui se fait encore dans la conversation ouverte : son cadre (app.js).
    suivreCelleQuiSeFait: async () => {},
    // The messages read back, drawn in the page: one node each.
    renderTranscript: messages => {
      for (const message of messages) fields.messages.append(new Box(message.content));
      return new Map();
    },
    rerender: id => (seen.rerendered.push(id), new Map()),
    UNTITLED: 'Nouvelle conversation',
    // A message of the user drawn (userMessage): its words as the name of its node.
    node: (tag, className, text) => new Box(text ?? tag),
    markReferences: body => body,
    texteEnAttente: message => message.content,
    poserLesLivres,
    assistantMessage: (parent, { host }) => {
      const article = new Box('next');
      host.append(article);
      return { article };
    },
  };
  runInNewContext(
    [
      piece('/** Who holds the fields of conversation', /\nfunction workHeld\(/),
      piece('function workHeld(', /\/\*\*\r?\n \* A work begins in the conversation on screen/),
      piece('function beginWork(', /\/\*\*\r?\n \* The take of the Chat being made/),
      piece('function setAside(', /\/\*\*\r?\n \* \(0\.6\.514\) « Envoyer » or Entrée/),
      piece('async function newConversation(', /\ndocument\.addEventListener\('keydown'/),
      piece('async function loadConversation(', /\/\*\* Les appels dont la création se fait encore/),
      piece('async function followServerTurn(', /\/\*\*\r?\n \* The end of a turn the server led/),
      // A message of the user, those that waited at the server (toursUI.livres, suivreLaSuite).
      piece('function userMessage(', /\/\*\*\r?\n \* Under the last exchange/),
      piece('async function suivreLaSuite(', /\/\*\* The verbs of a creation/),
      piece('const toursUI = {', /\/\*\*\r?\n \* The turn `tour` of conversation/),
      'this.toursUI = toursUI; this.suivreLaSuite = suivreLaSuite;',
      'this.newConversation = newConversation; this.brouillonDuProjetRetire = globalThis.brouillonDuProjetRetire;',
      'this.loadConversation = loadConversation; this.followServerTurn = followServerTurn; this.holderOf = holderOf;',
      'this.messagesOf = messagesOf; this.beginTurn = beginTurn; this.endTurn = endTurn; this.worksOver = worksOver;',
      'this.syncGenerating = syncGenerating; this.asideAtStake = asideAtStake; this.mayBeginBeside = mayBeginBeside;',
    ].join('\n'),
    context,
  );
  const follow = context.followServerTurn;
  // What loadConversation follows (a turn of the opened conversation), noted; the real one kept for those that ask it.
  context.followServerTurn = async (...args) => seen.followed.push(args);
  return { ...context, follow, fields, seen, state, refuse: () => (answer = false), accept: () => (answer = true) };
}
// Made in the page's own realm: compared as plain values.
const plain = value => JSON.parse(JSON.stringify(value));
const record = (title, content) => ({ messages: [{ role: 'user', content }], revision: 1, instructions: '', projectId: 'inbox', title });

test('(21/12) two conversations answering, the user goes to a third: both stay set aside, their pages alive', async () => {
  const page = await pageOfAsides({ stored: { B: record('B', 'b1'), C: record('C', 'c1') } });
  const { fields, seen, state } = page;
  // Moodix AI answers in A; the user opens B, and writes there: B answers too.
  page.beginTurn('A');
  await page.loadConversation('B');
  assert.deepEqual([state.conversationId, [...state.asides.keys()], fields.messages.names()], ['B', ['A'], ['b1']]);
  page.beginTurn('B');
  fields.prompt.value = 'et en bleu ?';
  fields.messages.append(new Box('b-live'));
  // Then C: B set aside beside A, never in its place (A's answer was lost on screen).
  await page.loadConversation('C');
  assert.deepEqual([state.conversationId, [...state.asides.keys()], fields.messages.names()], ['C', ['A', 'B'], ['c1']]);
  const [a, b] = [state.asides.get('A'), state.asides.get('B')];
  assert.deepEqual([a.nodes.names(), b.nodes.names(), b.draft.text], [['a1'], ['b1', 'b-live'], 'et en bleu ?']);
  // What each answer writes goes to its own page, never to the one shown; a conversation gone, to none of them.
  assert.deepEqual([page.holderOf('A'), page.holderOf('B'), page.messagesOf('A'), page.messagesOf('B')], [a, b, a.nodes, b.nodes]);
  assert.notEqual(page.messagesOf('Z'), fields.messages);
  // A goes on writing meanwhile; back to it, its page comes back as it is now, B still aside, C (no work) not set aside.
  page.messagesOf('A').append(new Box('a-more'));
  await page.loadConversation('A');
  assert.deepEqual([state.conversationId, fields.messages.names(), [...state.asides.keys()]], ['A', ['a1', 'a-more'], ['B']]);
  // Neither was asked at the server again: their turns are followed here already.
  assert.deepEqual([seen.asked, seen.followed], [['B', 'C'], []]);
});

test('(23/12) la réponse aux messages en attente, finie avant d’être trouvée : la conversation est relue', async () => {
  const page = await pageOfAsides({ stored: {} });
  let restent = [];
  Object.assign(page.state.arrivees, { charger: async () => {}, de: () => restent });
  await page.suivreLaSuite('A');
  assert.deepEqual(plain(page.seen.relues), [['A', false, false]]);
  // Il en reste : rien ne les a relancés, ils attendent encore, et rien n'est relu.
  restent = [{ id: 'm1' }];
  await page.suivreLaSuite('A');
  assert.equal(page.seen.relues.length, 1);
});

test('(22/12) une autre conversation s’ouvre sans attendre que la première soit enregistrée ; rien n’en est perdu', async () => {
  let fini;
  const page = await pageOfAsides({ stored: { B: record('B', 'b1'), C: record('C', 'c1') }, enregistrer: () => new Promise(suite => (fini = suite)) }),
    { fields, state, seen } = page;
  fields.prompt.value = 'un brouillon';
  await page.loadConversation('B');
  assert.deepEqual([state.conversationId, fields.messages.names()], ['B', ['b1']], 'ouverte, l’enregistrement encore en route');
  assert.deepEqual([[...state.asides.keys()], state.asides.get('A').historyDirty], [['A'], true]);
  // Enregistrée : elle quitte la page, son brouillon gardé.
  state.asides.get('A').historyDirty = false;
  fini(true);
  await new Promise(setImmediate);
  assert.equal(state.asides.size, 0);
  assert.equal(state.draftsLeft.get('A').text, 'un brouillon');
  // Elle ne peut pas l'être : aucune question, elle reste entière, même quand on en ouvre une autre encore.
  await page.loadConversation('C');
  fini(false);
  await new Promise(setImmediate);
  assert.deepEqual([...state.asides.keys()], ['B']);
  state.historyDirty = false;
  await page.loadConversation('A');
  assert.ok(state.asides.has('B'));
  await page.loadConversation('B');
  assert.deepEqual([state.conversationId, fields.messages.names(), seen.confirms], ['B', ['b1'], []]);
});

test('le brouillon d’une nouvelle conversation attend dans son projet, et le suit quand on supprime ce projet', async () => {
  const page = await pageOfAsides(),
    { fields, state } = page;
  Object.assign(state, { conversationId: null, messages: [], projectId: 'inbox' });
  fields.prompt.value = 'Un texte pas fini';
  await page.newConversation('film');
  assert.deepEqual([state.projectId, fields.prompt.value], ['film', '']);
  fields.prompt.value = 'Mon idée de film';
  await page.newConversation('inbox');
  assert.equal(fields.prompt.value, 'Un texte pas fini');
  // « Film » supprimé pendant qu'une autre conversation est à l'écran.
  state.conversationId = 'A';
  fields.prompt.value = '';
  page.brouillonDuProjetRetire('film');
  await page.newConversation('inbox');
  assert.equal(fields.prompt.value, 'Mon idée de film');
});

test('« + » dans le projet de la nouvelle conversation commencée : texte, images et vidéos restent ; ailleurs, rien ne passe', async () => {
  const page = await pageOfAsides(),
    { fields, state } = page,
    saisie = () => plain([fields.prompt.value, state.images.map(un => un.name), state.videos.map(un => un.id)]);
  const images = [{ name: 'phare.png' }],
    videos = [{ id: 'v1' }];
  Object.assign(state, { conversationId: null, messages: [], projectId: 'inbox', images, videos });
  fields.prompt.value = 'Un texte pas fini';
  await page.newConversation('inbox');
  assert.deepEqual([state.conversationId, ...saisie()], [null, 'Un texte pas fini', ['phare.png'], ['v1']]);
  // La même, telle quelle : ni relue ni redessinée, le curseur reste à sa place.
  assert.equal(state.images, images);
  // Dans un autre projet : la sienne est vide, et la première attend.
  await page.newConversation('film');
  assert.deepEqual(saisie(), ['', [], []]);
  await page.newConversation('inbox');
  assert.deepEqual(saisie(), ['Un texte pas fini', ['phare.png'], ['v1']]);
  // Une conversation qui a des messages : la neuve est vide, le brouillon reste à l'ancienne.
  Object.assign(state, { conversationId: 'A', messages: [{ role: 'user', content: 'a' }], images: [], videos: [] });
  fields.prompt.value = 'La suite de A';
  await page.newConversation('inbox');
  assert.deepEqual([state.conversationId, ...saisie()], [null, '', [], []]);
  assert.equal(state.draftsLeft.get('A').text, 'La suite de A');
});

test('(21/12) a conversation set aside whose answer ends while it is not shown leaves the page (history on), its draft kept', async () => {
  const page = await pageOfAsides({ stored: { B: record('B', 'b1'), C: record('C', 'c1') } });
  const { state } = page;
  page.beginTurn('A');
  page.beginTurn('B');
  await page.loadConversation('B');
  await page.loadConversation('C');
  state.asides.get('A').draft.text = 'la suite';
  // A's answer ends while C is shown: A leaves the page (opened again, it is read from the disk), its draft kept.
  page.endTurn('A');
  page.worksOver();
  assert.deepEqual([...state.asides.keys()], ['B']);
  assert.deepEqual(plain(state.draftsLeft.get('A')), { text: 'la suite', images: [], videos: [] });
  // Messages wait at the server in B: its next answer follows, B stays until it is over.
  state.arrivees.waiting.add('B');
  page.endTurn('B');
  page.worksOver();
  assert.deepEqual([...state.asides.keys()], ['B']);
  state.arrivees.waiting.delete('B');
  page.worksOver();
  assert.deepEqual([...state.asides.keys()], []);

  // Without the history it stays: nothing else keeps it.
  const off = await pageOfAsides({ saveHistory: false, stored: { B: record('B', 'b1') } });
  off.beginTurn('A');
  await off.loadConversation('B');
  off.endTurn('A');
  off.worksOver();
  assert.deepEqual([...off.state.asides.keys()], ['A']);
});

test('(21/12) without the history, only a conversation set aside that nothing holds any more is asked about, never one that answers', async () => {
  const page = await pageOfAsides({ saveHistory: false, stored: { B: record('B', 'b1'), C: record('C', 'c1') } });
  const { seen, state } = page;
  // A answers, B answers: set aside one after the other, nothing asked (nothing is lost).
  page.beginTurn('A');
  await page.loadConversation('B');
  page.beginTurn('B');
  await page.loadConversation('C');
  assert.deepEqual([seen.confirms, [...state.asides.keys()], page.asideAtStake()], [[], ['A', 'B'], false]);
  // A's answer over: A is the only one a work begun here would leave out of reach.
  page.endTurn('A');
  page.worksOver();
  assert.equal(page.asideAtStake(), true);
  page.refuse();
  assert.equal(await page.mayBeginBeside(), false);
  assert.equal(seen.confirms.length, 1);
  assert.match(seen.confirms[0], /^« A » n’est pas enregistrée/);
  assert.deepEqual([...state.asides.keys()], ['A', 'B'], 'refused: nothing goes');
  page.accept();
  assert.equal(await page.mayBeginBeside(), true);
  assert.deepEqual([...state.asides.keys()], ['B'], 'B answers still: it stays');
});

test('(21/12) a conversation opened while another answers: a turn the server leads in it is followed here', async () => {
  const live = { id: 't-D', etat: 'genere' };
  const page = await pageOfAsides({ stored: { D: record('D', 'd1') }, lives: { D: live } });
  const { seen, state } = page;
  page.beginTurn('A');
  page.syncGenerating();
  assert.equal(state.generating, true);
  await page.loadConversation('D');
  // Asked and followed, A's answer notwithstanding (it was not: « state.generating ? null »).
  assert.deepEqual(seen.asked, ['D']);
  assert.deepEqual(
    seen.followed.map(([id, tour]) => [id, tour]),
    [['D', live]],
  );
  assert.deepEqual([state.conversationId, [...state.asides.keys()]], ['D', ['A']]);
});

test('(21/12) an answer followed in a conversation set aside is read again there at its end, and drawn once it is shown', async () => {
  const finished = [
    { role: 'user', content: 'a' },
    { role: 'assistant', content: 'Voilà.' },
    { role: 'user', content: 'Et en rouge ?' },
  ];
  for (const saveHistory of [false, true]) {
    // The turn goes on at the server until `open`.
    let open;
    const gate = new Promise(resolve => (open = resolve));
    const reprendre = async ({ conversationId, debut, fin, relire }) => {
      debut();
      await gate;
      fin();
      await relire(conversationId, { arrete: false });
    };
    const page = await pageOfAsides({
      saveHistory,
      stored: { C: record('C', 'c1'), A: record('A', 'a') },
      reprendre,
      kept: { A: { messages: finished, incomplete: true, revision: 7 } },
    });
    const { seen, state } = page;
    const followed = page.follow('A', { id: 't-A' });
    // Its turn in the registry: the user leaves A for C, A is set aside.
    await page.loadConversation('C');
    assert.deepEqual(seen.notices, []);
    state.asides.get('A').draft.text = 'plutôt';
    open();
    await followed;
    assert.equal(state.revisions.get('A'), 7);
    if (saveHistory) {
      // History on: its answer over, it left the page; opened again it is read from the disk.
      assert.deepEqual([...state.asides.keys()], []);
      continue;
    }
    // Without the history it stays aside: its messages are the server's, its last message unsent back in its draft.
    const a = state.asides.get('A');
    assert.deepEqual(plain([a.messages, a.archiveSnapshot, a.draft.text, a.redraw]), [
      finished.slice(0, -1),
      { messages: finished, incomplete: true },
      'Et en rouge ?\n\nplutôt',
      true,
    ]);
    assert.deepEqual(seen.rerendered, [], 'not drawn over the conversation shown');
    // Back to it: drawn as the server kept it.
    await page.loadConversation('A');
    assert.deepEqual(plain([state.conversationId, state.messages, seen.rerendered]), ['A', finished.slice(0, -1), ['A']]);
    assert.deepEqual(seen.bloques, []);
  }
});

test('(23/12) une question écrite pendant une image, la page rechargée : sous l’image, une fois, jamais rendue à la saisie', async () => {
  const image = [
    { role: 'user', content: 'Crée une image.' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'i' }] },
    { role: 'tool', tool_call_id: 'i', content: '{"status":"success"}' },
  ];
  // Relue avant, puis après que la réponse suivante l'a écrite.
  for (const suite of [[], [{ role: 'user', content: 'Parti de A' }]]) {
    const page = await pageOfAsides({
      stored: { A: record('A', 'a') },
      lives: { A: { id: 't-A2', etat: 'contexte' } },
      reprendre: async ({ conversationId, debut, fin, relire }) => {
        debut();
        fin();
        await relire(conversationId, { arrete: false, fin: { etat: 'fini' } });
      },
      kept: { A: { messages: [...image, ...suite], incomplete: suite.length > 0, revision: 4 } },
    });
    const { state, fields, seen } = page;
    state.arrivees.waiting.add('A');
    await page.follow('A', { id: 't-A' });
    assert.deepEqual(plain([state.messages, state.archiveSnapshot, fields.prompt.value]), [image, { messages: image, incomplete: false }, '']);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual([fields.messages.childNodes.at(-1).childNodes[0].name, seen.followed.map(([, tour]) => tour.id)], ['Parti de A', ['t-A2']]);
  }
});

test('un tour suivi qui échoue sans un mot : son message reste dans le fil, et la page dit pourquoi', async () => {
  const messages = [{ role: 'user', content: 'Note mes idées.' }];
  const page = await pageOfAsides({
    saveHistory: false,
    stored: { A: record('A', 'a') },
    reprendre: async ({ conversationId, debut, fin, relire }) => {
      debut();
      fin();
      await relire(conversationId, { arrete: false, fin: { etat: 'echec', erreur: 'Le moteur s’est arrêté.' } });
    },
    kept: { A: { messages, incomplete: true, revision: 3 } },
  });
  const { seen, state, fields } = page;
  await page.follow('A', { id: 't-A' });
  assert.deepEqual(plain([state.messages, state.archiveSnapshot, fields.prompt.value]), [messages, { messages, incomplete: false }, '']);
  assert.deepEqual(seen.bloques, [['A', 'Le moteur s’est arrêté.']]);
});

test('(21/12) the messages that waited at the server go into the page of their conversation, shown or set aside, never into the one shown', async () => {
  const live = { id: 't-A2', etat: 'genere' };
  const page = await pageOfAsides({ stored: { C: record('C', 'c1') }, lives: { A: live } });
  const { fields, seen, state } = page;
  const said = box => box.names().map((name, index) => (name === 'article' ? box.childNodes[index].childNodes[0].name : name));
  // A answers, its block being written; the user goes to C.
  page.beginTurn('A');
  const block = new Box('a-block');
  fields.messages.append(block);
  await page.loadConversation('C');
  // A message waiting in A leaves to the model: drawn above A's block, in A's page set aside.
  const waited = (id, content) => [{ id, message: { role: 'user', content } }];
  page.toursUI.livres({ view: { article: block }, talkId: 'A', arrivees: waited('m1', 'Et la nuit ?') });
  assert.deepEqual(
    [said(state.asides.get('A').nodes), said(fields.messages), seen.left],
    [['a1', 'Et la nuit ?', 'a-block'], ['c1'], ['m1']],
  );

  // Moodix already kept something in A's block: the message goes under it, what follows in a new block, in A's page.
  const next = page.toursUI.livres({ view: { article: block }, talkId: 'A', arrivees: waited('m3', 'Et le jour ?'), coupe: true });
  assert.deepEqual([said(state.asides.get('A').nodes).slice(-3), next.article.parentNode === state.asides.get('A').nodes], [['a-block', 'Et le jour ?', 'next'], true]);
  // A's answer over, those still waiting begin the next: drawn in A's page, the answer followed there.
  await page.suivreLaSuite('A');
  assert.deepEqual(
    [said(state.asides.get('A').nodes).at(-1), said(fields.messages), seen.followed.map(([id]) => id)],
    ['Parti de A', ['c1'], ['A']],
  );
  // A conversation neither shown nor set aside: drawn nowhere here (read again once it is opened).
  page.toursUI.livres({ view: null, talkId: 'Z', arrivees: waited('m2', 'Ailleurs') });
  assert.deepEqual([said(fields.messages), seen.left], [['c1'], ['m1', 'm3', 'm2']]);
});
