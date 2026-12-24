/**
 * Une conversation que le serveur, ou une autre fenêtre, écrit pendant que cette page la tient (public/app.js) : rien ne s'écrase,
 * et le message suivant part. Les vraies fonctions de la page, contre un serveur qui tient les révisions.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { estUneNote } from '../public/chat/remettre.mjs';
import { withoutCopies } from '../public/session-copies.mjs';
import { conversationGardee } from '../public/tours.mjs';
import { STUDIO_LINE, closedCalls } from '../public/transcript.mjs';

const source = (await readFile(new URL('../public/app.js', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
/** De `debut` à `fin`, qui n'en est pas. */
function morceau(debut, fin) {
  const depuis = source.indexOf(debut),
    jusque = source.indexOf(fin, depuis + 1);
  assert.ok(depuis >= 0 && jusque > depuis, debut);
  return source.slice(depuis, jusque);
}
const souffle = async () => {
  for (let tour = 0; tour < 20; tour++) await new Promise(setImmediate);
};
const dit = (role, content, plus = {}) => ({ role, content, ...plus });
const creation = (id, resultat, lieu = 'Studio · Image : Un phare') => [
  dit('user', lieu, { internal: true }),
  dit('assistant', '', { tool_calls: [{ id, type: 'function', function: { name: 'create_image', arguments: '{}' } }] }),
  dit('tool', JSON.stringify(resultat), { tool_call_id: id }),
];

/**
 * La page qui montre la conversation `c1`, lue à la révision 3 ; `films` : `aSaPrise` ; `recu` : ce que les créations disent
 * d'un résultat écrit (vrai : leur cadre est déjà là).
 */
function page({ messages = [dit('user', 'Un'), dit('assistant', 'Un.')], films = () => false, recu = () => false } = {}) {
  const serveur = { c1: { messages: [...messages], revision: 3, incomplete: false } },
    ecoutes = {},
    vu = { envoyes: [], redessinee: 0, dites: [], tours: {}, erreur: null, listes: 0, retirees: [], suivis: [] },
    champs = { prompt: { value: '' }, messages: {}, 'conversation-title': { textContent: '' } };
  async function api(route, corps) {
    vu.envoyes.push([route, corps]);
    if (vu.erreur?.route === route) throw vu.erreur;
    const [, id] = /^history\/(.+)$/.exec(route) ?? [];
    if (route === 'history/save') {
      const garde = (serveur[corps.id] ??= { revision: 0 });
      if (Number.isInteger(corps.revision) && corps.revision !== garde.revision) throw Object.assign(new Error('Conversation changée.'), { stale: true });
      Object.assign(garde, { messages: corps.messages, incomplete: corps.incomplete, revision: garde.revision + 1 });
      return { json: async () => ({ conversation: { id: corps.id, revision: garde.revision } }) };
    }
    if (id) {
      if (!serveur[id]) throw Object.assign(new Error('Introuvable.'), { status: 404 });
      return { json: async () => ({ title: 'T', ...serveur[id], messages: [...serveur[id].messages] }) };
    }
    if (route === 'tours') return { json: async () => ({ enAttente: { id: 1, conversationId: corps.conversationId, message: corps.message } }) };
    throw new Error('Route inattendue : ' + route);
  }
  const state = {
      conversationId: 'c1',
      projectId: 'inbox',
      saveHistory: true,
      messages: [...messages],
      archiveSnapshot: { messages: [...messages], incomplete: false },
      historyDirty: false,
      historyItems: [{ id: 'c1' }],
      images: [],
      videos: [],
      revisions: new Map([['c1', 3]]),
      turns: new Map(),
      asides: new Map(),
      arrivees: { ajouter: arrivee => (vu.arrivee = arrivee), de: () => [] },
      creations: { recu },
      films: { aSaPrise: films },
      fil: { ecouter: (genre, rappel) => (ecoutes[genre] = rappel) },
    },
    rien = () => {},
    contexte = {
      state,
      api,
      $: id => champs[id],
      conversationGardee,
      closedCalls,
      withoutCopies,
      STUDIO_LINE,
      estUneNote,
      tourVivant: async (_, id) => vu.tours[id] ?? null,
      crypto,
      AbortController,
      console,
      document: { createDocumentFragment: () => ({}) },
      notice: texte => texte && vu.dites.push(texte),
      savedUser: message => ({ text: message.content, images: [], videos: [] }),
      rerender: (id, { live = null } = {}) => (vu.redessinee++, new Map([['live', live]])),
      followServerTurn: async (id, tour) => void vu.suivis.push([id, tour.id]),
      thinkingLevel: niveau => niveau,
      conversationTitle: texte => texte,
      noeud: rien,
      projectUI: { sync: rien, refresh: async () => {} },
      tabsUI: { echec: rien, retiree: id => vu.retirees.push(id) },
      refreshHistory: async () => void vu.listes++,
      refreshStatus: async () => void (state.status = { ...state.status, busy: vu.statuts.shift() }),
      setTimeout,
    };
  for (const nom of ['updateControls', 'renderAttachments', 'renderHistory', 'rememberConversation', 'setConversationTitle', 'suivreCelleQuiSeFait', 'offerDetached', 'suivreLesAvis', 'nameHere', 'suivreLaSuite'])
    contexte[nom] = rien;
  runInNewContext(
    [
      'let historyWrite = Promise.resolve();',
      morceau('/** Who holds the fields of conversation', '\n/**\n * Why nothing else can be made now'),
      morceau('/**\n * (21/12) Un tour commence dans la conversation', '\n/**\n * A work begins in the conversation on screen'),
      morceau('/** (21/12) Une création ou une réponse finie', '/**\n * The take of the Chat being made'),
      morceau('/**\n * (21/12) Les conversations mises de côté que plus rien ne retient', '\n/**\n * (21/12) La réponse de `talkId` interrompue par vous'),
      morceau('/** What the message box of the conversation shown holds', '\n/**\n * Whether the conversation set aside may leave the page'),
      morceau('/**\n * The conversation set aside leaves the page', '\n/** Back to the conversation set aside'),
      morceau("/**\n * Ce que l'historique a déjà", '\n/** « Mettre à la corbeille »'),
      morceau('function saveBeforeLeaving(', '\nasync function loadConversation('),
      morceau('async function mettreEnAttente(', '\n/**\n * (21/12) Une réponse finie avec des messages en attente'),
      morceau('async function suivreLaReponseQuiVientSeule(', '\n/** The verbs of a creation'),
      morceau('async function keptByServer(', '\n// (0.6.92: no « ● Studio »'),
      morceau('/** La conversation `id` dessinée de nouveau', '\n/**\n * The conversation shown, drawn again'),
      morceau('/** La ligne interne d’une création lancée à la main'.replace('’', "'"), '\n/**\n * Ce que `appel` a donné'),
      morceau("  state.fil.ecouter('conversation'", '  suivreLesAvis(state.fil);'),
      // Ouverte à l'instant : la page l'a lue telle que l'historique la garde.
      "noterGardee('c1', state.archiveSnapshot, state.conversationInstructions, state.projectId);",
      'Object.assign(this, { saveBeforeLeaving, persistConversation, mettreEnAttente, keptByServer, beginTurn, endTurn });',
    ].join('\n'),
    contexte,
  );
  return { ...contexte, state, serveur, vu, champs, dire: (genre, donnees) => ecoutes[genre](donnees), enregistre: () => vu.envoyes.filter(([route]) => route === 'history/save') };
}
// (Les listes de la page viennent de son monde à elle : refaites ici, elles se comparent.)
const roles = messages => Array.from(messages, message => message.role);
const contenus = messages => Array.from(messages, message => message.content);
const fini = { quoi: 'etat', etat: 'fini', conversationId: 'c1' };

const NOTE = dit('user', 'Note from Moodix, not written by the user: the user undid the file changes of an earlier answer of yours. Back as before it: a.txt.', { internal: true });

test('la note d’une remise, dite par le fil et par la réponse du serveur, entre une fois, sans rien redessiner ; ce qui suit s’enregistre sans conflit', async () => {
  for (const autreFois of [4, 5]) {
    const { state, serveur, vu, dire, persistConversation } = page(),
      relues = [];
    state.remises = { relire: id => relues.push(id) };
    serveur.c1 = { messages: [...state.messages, NOTE], revision: 4, incomplete: false };
    const ecrite = { id: 'c1', revision: 4, ajoutes: [NOTE], remplace: null };
    dire('conversation', ecrite);
    dire('conversation', ecrite);
    await souffle();
    assert.deepEqual([contenus(state.messages), state.revisions.get('c1'), vu.redessinee], [['Un', 'Un.', NOTE.content], 4, 0]);
    assert.deepEqual(contenus(state.archiveSnapshot.messages), contenus(state.messages));
    assert.deepEqual(relues, ['c1', 'c1'], 'ses icônes se relisent');
    // Rétablie puis remise encore : la même phrase, à une autre révision, est une autre note.
    if (autreFois === 5) {
      serveur.c1 = { ...serveur.c1, messages: [...serveur.c1.messages, NOTE], revision: 5 };
      dire('conversation', { ...ecrite, revision: 5 });
      await souffle();
      assert.equal(state.messages.length, 4);
    }
    assert.equal(await persistConversation(), true);
    assert.deepEqual([serveur.c1.messages.length, vu.dites], [autreFois - 1, []]);
  }
});

test('la note d’une remise après ce que cette page n’a pas lu : la conversation est relue, la note n’y est qu’une fois', async () => {
  const { state, serveur, dire } = page();
  serveur.c1 = { messages: [...state.messages, dit('user', 'Deux'), dit('assistant', 'Deux.'), NOTE], revision: 6, incomplete: false };
  for (let fois = 0; fois < 2; fois++) dire('conversation', { id: 'c1', revision: 6, ajoutes: [NOTE], remplace: null });
  await souffle();
  assert.deepEqual([contenus(state.messages), state.revisions.get('c1')], [['Un', 'Un.', 'Deux', 'Deux.', NOTE.content], 6]);
});

test('la note d’une remise se range devant un message resté sans réponse, comme au serveur', async () => {
  const { state, dire } = page({ messages: [dit('user', 'Un'), dit('assistant', 'Un.'), dit('user', 'Deux')] });
  dire('conversation', { id: 'c1', revision: 4, ajoutes: [NOTE], remplace: null });
  await souffle();
  const attendus = ['Un', 'Un.', NOTE.content, 'Deux'];
  assert.deepEqual([contenus(state.messages), contenus(state.archiveSnapshot.messages), state.revisions.get('c1')], [attendus, attendus, 4]);
});

test('historique éteint : la note n’a pas de révision, elle entre dans la page', async () => {
  const { state, dire } = page();
  dire('conversation', { id: 'c1', revision: null, ajoutes: [NOTE] });
  await souffle();
  assert.deepEqual([contenus(state.messages), state.revisions.get('c1')], [['Un', 'Un.', NOTE.content], 3]);
});

test('une réponse qu’aucun message n’a lancée (une lecture finie, le dernier agent en fond) est suivie une fois, après celle qui se fait', async () => {
  const { state, vu, serveur, dire, beginTurn, endTurn } = page(),
    seule = (id, etat = 'contexte', conversationId = 'c1') => ({ quoi: 'etat', etat, id, conversationId, tour: { id, etat, suite: true } });
  vu.tours.c1 = { id: 'r1', etat: 'modele' };
  // La page suit encore la réponse à votre message : la reprise attend sa fin.
  const encours = beginTurn('c1');
  dire('tour', seule('r1'));
  dire('tour', seule('r9', 'contexte', 'c2'));
  dire('tour', seule('r1', 'modele'));
  await souffle();
  assert.deepEqual(vu.suivis, []);
  serveur.c1 = { ...serveur.c1, messages: [...serveur.c1.messages, dit('user', '<task id="a" state="completed">', { internal: true, suite: true })], revision: 4 };
  endTurn('c1', encours);
  await souffle();
  assert.deepEqual(vu.suivis, [['c1', 'r1']]);
  assert.equal(state.messages.at(-1).suite, true);
  // Finie avant d'être trouvée : relue, avec elle.
  vu.tours = {};
  serveur.c1 = { ...serveur.c1, messages: [...serveur.c1.messages, dit('assistant', 'Voici le tableau.')], revision: 5 };
  dire('tour', seule('r2'));
  await souffle();
  assert.deepEqual([contenus(state.messages).at(-1), vu.suivis.length], ['Voici le tableau.', 1]);
});

test('ouverte pendant une réponse, la page tenait le modèle pour occupé : elle le relit à la fin, jusqu’à ce qu’il soit libre', async () => {
  const { state, vu, dire } = page();
  state.status = { state: 'ready', busy: true };
  // (Le serveur se dit libre un instant après la fin.)
  vu.statuts = [true, false];
  dire('tour', { ...fini, etat: 'modele' });
  await souffle();
  assert.equal(vu.statuts.length, 2, 'rien n’est demandé avant');
  // Celle d'une conversation qui n'est pas à l'écran l'occupait aussi.
  dire('tour', { ...fini, conversationId: 'c2' });
  for (let tour = 0; tour < 40 && state.status.busy; tour++) await new Promise(suite => setTimeout(suite, 20));
  assert.deepEqual([state.status.busy, vu.statuts], [false, []]);
  dire('tour', fini);
  await souffle();
  assert.equal(state.status.busy, false, 'libre, rien n’est redemandé');
});

test('une réponse conduite par une autre fenêtre : cette page ne prend pas sa révision, et la relit à sa fin', async () => {
  const { state, serveur, vu, dire, saveBeforeLeaving, enregistre } = page();
  // L'autre fenêtre écrit : le message, puis la réponse.
  serveur.c1 = { messages: [...state.messages, dit('user', 'Deux')], revision: 4, incomplete: true };
  vu.tours.c1 = { id: 't' };
  dire('conversation', { id: 'c1', revision: 4 });
  assert.equal(state.revisions.get('c1'), 3, 'elle n’a pas lu ce qui s’y est écrit');
  // Quittée à cet instant : rien n'y a changé ici, rien ne s'enregistre ni ne se demande.
  assert.equal(await saveBeforeLeaving(), true);
  assert.deepEqual(enregistre(), []);
  serveur.c1 = { messages: [...state.messages, dit('user', 'Deux'), dit('assistant', 'Deux.')], revision: 5, incomplete: false };
  vu.tours.c1 = null;
  dire('conversation', { id: 'c1', revision: 5 });
  dire('tour', fini);
  await souffle();
  assert.deepEqual([contenus(state.messages), state.revisions.get('c1'), vu.redessinee, vu.dites], [['Un', 'Un.', 'Deux', 'Deux.'], 5, 1, []]);
  // Relue : de nouveau rien à enregistrer.
  assert.equal(await saveBeforeLeaving(), true);
  assert.deepEqual(enregistre(), []);
});

test('tout l’historique supprimé dans une autre fenêtre : la liste se relit une fois, les onglets partent, sauf celui à l’écran', async () => {
  const { state, vu, dire } = page();
  state.historyItems = [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }];
  // (Relue, la liste a encore c3, revenue entre-temps.)
  const relire = state.historyItems;
  dire('conversation', { toutes: true });
  relire.splice(0, 2);
  await souffle();
  assert.deepEqual([vu.listes, Array.from(vu.retirees), state.conversationId], [1, ['c2'], 'c1']);
});

test('relue pendant qu’une autre fenêtre y reçoit une réponse, elle la suit elle aussi, et le message reste à sa place', async () => {
  const { state, serveur, vu, champs, dire } = page();
  // Une création d'une autre fenêtre vient de s'y écrire, puis un message y est parti.
  serveur.c1 = { messages: [...state.messages, dit('user', 'Deux')], revision: 6, incomplete: true };
  vu.tours.c1 = { id: 't2', etat: 'modele' };
  dire('conversation', { id: 'c1', revision: 6, ajoutes: creation('a1', { status: 'queued' }), remplace: null });
  await souffle();
  assert.deepEqual([contenus(state.messages), champs.prompt.value, vu.suivis], [['Un', 'Un.', 'Deux'], '', [['c1', 't2']]]);
});

test('ce qui a changé ici sur une copie dépassée n’écrase pas ce qu’une autre fenêtre a écrit', async () => {
  const { state, serveur, dire, persistConversation } = page();
  serveur.c1 = { messages: [...state.messages, dit('user', 'Deux'), dit('assistant', 'Deux.')], revision: 5, incomplete: false };
  dire('conversation', { id: 'c1', revision: 5 });
  assert.equal(await persistConversation(), false);
  assert.equal(serveur.c1.messages.length, 4);
  await souffle();
  assert.equal(state.messages.length, 4, 'elle est relue');
});

test('une autre conversation qui répond ici ne retarde pas cette relecture ; ce qui n’est pas encore enregistré ne se jette pas', async () => {
  const { state, serveur, vu, dire, beginTurn } = page(),
    ailleurs = { messages: [...state.messages, dit('user', 'Deux'), dit('assistant', 'Deux.')], revision: 5, incomplete: false };
  beginTurn('c2');
  serveur.c1 = ailleurs;
  dire('tour', fini);
  await souffle();
  assert.equal(state.messages.length, 4);
  // « Modifier » vient de retirer un message, pas encore enregistré : son enregistrement, refusé, le dira.
  serveur.c1 = { ...ailleurs, revision: 7 };
  state.messages = state.messages.slice(0, 2);
  state.historyDirty = true;
  dire('tour', fini);
  await souffle();
  assert.deepEqual([state.messages.length, vu.dites], [2, []]);
});

test('écrite pendant que la page relisait la fin de sa réponse, la conversation est relue une fois de plus', async () => {
  const messages = [dit('user', 'Un'), ...creation('a1', { status: 'queued' })],
    { state, serveur, dire, beginTurn, endTurn, keptByServer } = page({ messages }),
    tour = beginTurn('c1'),
    finie = { messages: [...messages, dit('user', 'Deux'), dit('assistant', 'Deux.')], revision: 5, incomplete: false },
    faite = dit('tool', '{"status":"success"}', { tool_call_id: 'a1' });
  serveur.c1 = finie;
  dire('conversation', { id: 'c1', revision: 6, ajoutes: [], remplace: faite });
  // La fin de la réponse, lue juste avant cette écriture-là.
  await keptByServer('c1', { output: 'Deux.', reste: false, parti: true, text: 'Deux', images: [], videos: [], view: { note: {} } });
  serveur.c1 = { ...finie, messages: finie.messages.map(message => (message.tool_call_id === 'a1' ? faite : message)), revision: 6 };
  endTurn('c1', tour);
  await souffle();
  assert.deepEqual([state.revisions.get('c1'), state.messages[3].content], [6, faite.content]);
});

test('le résultat d’une création, ou les réglages qu’elle garde : la page suit la révision, et le message suivant part', async () => {
  const messages = [dit('user', 'Un'), ...creation('a1', { status: 'denied' })],
    { state, vu, dire } = page({ messages });
  dire('conversation', { id: 'c1', revision: 4, ajoutes: [], remplace: dit('tool', '{"status":"denied"}', { tool_call_id: 'a1', reprise: { modifs: [] } }) });
  await souffle();
  assert.deepEqual([state.revisions.get('c1'), state.messages.at(-1).reprise, state.archiveSnapshot.messages.at(-1).reprise], [4, { modifs: [] }, { modifs: [] }]);
  assert.equal(vu.redessinee, 1);
});

test('autre chose s’est écrit entre-temps : la conversation est relue en entier', async () => {
  const { state, serveur, vu, dire } = page();
  serveur.c1 = { messages: [...state.messages, dit('user', 'Deux'), dit('assistant', 'Deux.'), ...creation('a1', { status: 'queued' })], revision: 6, incomplete: false };
  dire('conversation', { id: 'c1', revision: 6, ajoutes: creation('a1', { status: 'queued' }), remplace: null });
  await souffle();
  assert.deepEqual([roles(state.messages), state.revisions.get('c1'), vu.dites], [['user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'tool'], 6, []]);
});

test('retirée de la file avant de se faire : ses trois messages quittent la conversation', async () => {
  const messages = [dit('user', 'Un'), dit('assistant', 'Un.'), ...creation('a1', { status: 'queued' }), ...creation('a2', { status: 'queued' })],
    { state, dire } = page({ messages });
  dire('conversation', { id: 'c1', revision: 4, ajoutes: [], remplace: null, retire: 'a1' });
  await souffle();
  assert.deepEqual([contenus(state.messages).slice(0, 2), state.messages.length, state.messages[3].tool_calls[0].id, state.archiveSnapshot.messages.length], [['Un', 'Un.'], 5, 'a2', 5]);
});

test('une conversation partie avec la seule création qu’elle avait quitte la liste, et son onglet quand elle n’est pas à l’écran', async () => {
  const { state, vu, dire } = page({ messages: creation('a1', { status: 'queued' }) }),
    retiree = id => dire('conversation', { id, revision: null, title: null, ajoutes: [], remplace: null, retire: 'a1' });
  retiree('c1');
  await souffle();
  assert.deepEqual([state.messages.length, vu.listes, vu.retirees], [0, 1, []]);
  state.historyItems = [{ id: 'c1' }, { id: 'c2' }];
  retiree('c2');
  dire('conversation', { id: 'c1', revision: 4 });
  assert.deepEqual([vu.listes, vu.retirees], [2, ['c2']]);
  dire('conversation', { id: 'c3', revision: 1, title: 'Neuve' });
  assert.equal(vu.listes, 3, 'une nouvelle y entre');
});

test('un plan de film fini : le film le montre déjà, la conversation ne se redessine pas', async () => {
  const messages = [dit('user', 'Un film'), ...creation('a1', { status: 'queued' }, 'Bobine · Vidéo : Un phare')],
    { vu, dire } = page({ messages, films: (id, ligne) => /^Bobine/.test(ligne?.content ?? '') });
  dire('conversation', { id: 'c1', revision: 4, ajoutes: [], remplace: dit('tool', '{"status":"success"}', { tool_call_id: 'a1' }) });
  await souffle();
  assert.equal(vu.redessinee, 0);
});

test('ce qui s’écrit à l’instant où une réponse finit ici se dessine une fois cette réponse rangée', async () => {
  const messages = [dit('user', 'Un'), ...creation('a1', { status: 'queued' })],
    { vu, dire, beginTurn, endTurn } = page({ messages }),
    tour = beginTurn('c1');
  dire('conversation', { id: 'c1', revision: 4, ajoutes: [], remplace: dit('tool', '{"status":"success"}', { tool_call_id: 'a1' }) });
  await souffle();
  assert.equal(vu.redessinee, 0);
  endTurn('c1', tour);
  await souffle();
  assert.equal(vu.redessinee, 1);
});

test('« Entrée » deux fois pendant une réponse : un seul message attend ; refusé, il revient dans la saisie', async () => {
  const { vu, champs, mettreEnAttente } = page(),
    partis = () => vu.envoyes.filter(([route]) => route === 'tours').length;
  champs.prompt.value = 'Et la nuit ?';
  const un = mettreEnAttente();
  assert.equal(champs.prompt.value, '', 'la saisie se vide avant que le serveur ne réponde');
  champs.prompt.value = 'La suite';
  await un;
  assert.deepEqual([partis(), vu.arrivee.message.content, champs.prompt.value], [1, 'Et la nuit ?', 'La suite']);
  vu.erreur = Object.assign(new Error('Non.'), { route: 'tours' });
  await mettreEnAttente();
  assert.deepEqual([champs.prompt.value, vu.dites], ['La suite', ['Non.']]);
});

test('un message que le serveur n’a pas reçu reste dans la conversation, au bout de ce que le serveur en garde', async () => {
  const fin = { output: '', reasoning: '', usedTool: false, nothing: false, complete: false, reste: true, text: 'Deux', images: [], videos: [], view: { note: {} } },
    { state, serveur, keptByServer } = page();
  await keptByServer('c1', { ...fin, parti: false, content: 'Deux' });
  assert.deepEqual([contenus(state.messages), contenus(serveur.c1.messages)], [['Un', 'Un.', 'Deux'], ['Un', 'Un.', 'Deux']]);
  // Reçu, le serveur l'a déjà : il n'y est pas deux fois.
  await keptByServer('c1', { ...fin, parti: true, content: 'Deux' });
  assert.equal(state.messages.length, 3);

  // Une conversation qui commençait par lui, que le serveur n'a jamais eue.
  const neuve = page({ messages: [dit('user', 'Bonjour')] });
  delete neuve.serveur.c1;
  neuve.state.revisions.clear();
  await neuve.keptByServer('c1', { ...fin, parti: false, content: 'Bonjour' });
  assert.deepEqual(contenus(neuve.serveur.c1.messages), ['Bonjour']);
});
