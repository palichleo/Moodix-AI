// Un message écrit juste après « Arrêter », ou avant que celui d'avant soit au serveur : il part, dans l'ordre, chez lui.
import test from 'node:test';
import assert from 'node:assert/strict';
import { messagesQuiAttendent } from '../public/chat/saisie/attendre.mjs';
import { tourDuServeur } from '../public/chat/tour.mjs';
import { assembler, poserLeMonde } from './fixtures/axolithe.mjs';
import { poserPage } from './fixtures/page.mjs';

// (L'heure des essais, quand la page attend la sienne.)
const delai = setTimeout;
function page() {
  const fait = [],
    champs = { prompt: { value: '', focus() {} }, messages: { replaceChildren() {} }, 'chat-form': { requestSubmit: () => fait.push(['envoyé', state.conversationId]) } },
    state = { conversationId: 'A', projectId: 'inbox', view: 'chat', turns: new Map(), messages: [], images: [], videos: [], status: {}, config: { enginePath: 'x', modelPath: 'y' }, demandes: { debloquer() {} }, arrivees: { ajouter: arrivee => fait.push(['attend', arrivee.id]) } };
  const contexte = {
    state,
    $: id => champs[id],
    turnOf: id => state.turns.get(id) ?? null,
    answering: id => state.turns.has(id),
    shownHere: id => state.conversationId === id,
    holderOf: () => state,
    api: async (route, corps) => (fait.push(['serveur', corps.message.content]), { json: async () => ({ enAttente: { id: 7 } }) }),
    sendMessage: async evenement => void fait.push(['part', evenement.answer]),
    remettreDansLaSaisie: (id, { text }) => fait.push(['saisie', id, text]),
    thinkingLevel: () => 'auto',
    notice: mots => fait.push(['dit', mots]),
    busyHere: () => false,
    updateControls() {},
    conversationGardee: async () => {
      throw new Error('serveur muet');
    },
  };
  poserLeMonde({ setTimeout: suite => void contexte.pendantLAttente?.() || setImmediate(suite) });
  assembler(contexte, messagesQuiAttendent, tourDuServeur);
  const tour = (plus = {}) => {
    const controller = new AbortController(),
      un = { controller, ...plus };
    un.ended = new Promise(finir => (un.finir = () => (state.turns.delete('A'), finir())));
    state.turns.set('A', un);
    return un;
  };
  return { state, champs, contexte, fait, tour };
}
const souffle = () => new Promise(suite => delai(suite, 5));

test('écrit juste après « Arrêter », le message part seul dès que la réponse a fini et que sa conversation est relue', async () => {
  const { champs, contexte, fait, tour } = page();
  let relue;
  const arretee = tour({ relue: new Promise(suite => (relue = suite)) });
  arretee.controller.abort();
  champs.prompt.value = 'Plutôt ça';
  const envoi = contexte.mettreEnAttente();
  arretee.finir();
  await souffle();
  assert.deepEqual([fait, champs.prompt.value], [[], '']);
  relue();
  await envoi;
  assert.deepEqual(fait, [['part', 'Plutôt ça']]);
});

test('le serveur encore occupé un instant après l’arrêt : le message l’attend ; retenu pour de bon, il revient dans la saisie, jamais perdu', async () => {
  for (const [tours, attendu] of [[3, ['part', 'Plutôt ça']], [Infinity, ['saisie', 'A', 'Plutôt ça']]]) {
    const { state, champs, contexte, fait, tour } = page(),
      arretee = tour();
    let passes = 0;
    state.sendHeld = true;
    contexte.pendantLAttente = () => void (++passes >= tours && (state.sendHeld = false));
    arretee.controller.abort();
    champs.prompt.value = 'Plutôt ça';
    const envoi = contexte.mettreEnAttente();
    arretee.finir();
    await envoi;
    assert.deepEqual(fait, [attendu]);
  }
});

test('une autre conversation ouverte avant la fin de l’arrêt : le message attend dans la saisie de la sienne', async () => {
  const { state, champs, contexte, fait, tour } = page(),
    arretee = tour();
  arretee.controller.abort();
  champs.prompt.value = 'Plutôt ça';
  const envoi = contexte.mettreEnAttente();
  state.conversationId = 'B';
  arretee.finir();
  await envoi;
  assert.deepEqual(fait, [['saisie', 'A', 'Plutôt ça']]);
});

test('un deuxième message n’arrive jamais au serveur avant le premier', async () => {
  const { champs, contexte, fait, tour } = page();
  let recu;
  const premiere = tour({ aPartir: true, recu: new Promise(suite => (recu = suite)) });
  champs.prompt.value = 'Second';
  const envoi = contexte.mettreEnAttente();
  await souffle();
  assert.deepEqual(fait, []);
  premiere.aPartir = false;
  recu();
  await envoi;
  assert.deepEqual(fait, [['serveur', 'Second'], ['attend', 7]]);
});

test('coupée ou arrêtée après un outil, la réponse dit pourquoi une seule fois', async t => {
  poserPage(t);
  const { contexte } = page(),
    poses = [];
  for (const mots of ['La connexion a été coupée.', '']) {
    const view = { body: { replaceChildren() {} }, note: { textContent: mots }, placer: quoi => poses.push(quoi === view.note ? mots : quoi.textContent) };
    await contexte.keptByServer('A', { output: '', reasoning: '', usedTool: true, nothing: false, complete: false, view });
  }
  assert.deepEqual(poses, ['La connexion a été coupée.', 'Interrompu.']);
});
