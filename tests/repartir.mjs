// « Régénérer » : le même message repart (app.js, `sendMessage` et son `refaire`). Ce que le serveur garde de la conversation est essayé
// chez lui (moodix-boucle, conduite/repartir.rs) ; ici, qu'aucun message ni aucune réponse ne quitte la page pour rien.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import * as chatVideos from '../public/chat-videos.mjs';
import { imageReference } from '../public/reference-tokens.mjs';
import { closedCalls, conversationTitle } from '../public/transcript.mjs';
import { withoutCopies } from '../public/session-copies.mjs';

const SOURCE = (await readFile(new URL('../public/app.js', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
/** Une fonction de app.js, telle quelle. */
const fonction = nom => {
  const debut = SOURCE.search(new RegExp(`^(?:async )?function ${nom}\\(`, 'm'));
  assert.ok(debut >= 0, nom);
  return SOURCE.slice(debut, SOURCE.indexOf('\n}\n', debut) + 3);
};
const RIEN = new Proxy(() => RIEN, { get: (_, nom) => (nom === Symbol.toPrimitive ? () => '' : nom === 'then' ? undefined : RIEN), set: () => true });

const IMAGE = { type: 'image_url', file: 'a.png', view: '/a' },
  VOUS = { role: 'user', content: [{ type: 'text', text: 'Et là ?' }, IMAGE] },
  NOTE = { role: 'user', internal: true, content: 'Note from Moodix, not written by the user: x' },
  AVANT = [{ role: 'user', content: 'Bonjour' }, { role: 'assistant', content: 'Oui ?' }],
  TOUT = [...AVANT, VOUS, { role: 'assistant', content: 'Ancienne réponse.' }, NOTE];

/** La page, sa conversation, et le tour que `conduire(t)` joue à la place du serveur ; `fait` : ce qui se montre et se demande. */
function page(conduire, { saveHistory = true, gardee = null } = {}) {
  const fait = [],
    champs = { prompt: { value: '', focus() {} }, 'chat-form': RIEN, messages: { replaceChildren: () => fait.push('vide') }, welcome: {} },
    state = {
      demarree: true, saveHistory, conversationId: 'A', projectId: 'inbox', view: 'chat', messages: TOUT, images: [], videos: [], status: { remote: true }, config: {},
      conversationInstructions: '', turns: new Map(), revisions: new Map([['A', 4]]), arrivees: { de: () => [], rendre: async () => [] }, creations: { aRedessiner: () => false },
      demandes: { question: () => null, enCours: () => null, debloquer() {}, bloquer: (_, dit) => fait.push('bloqué : ' + dit) },
    },
    contexte = vm.createContext({
      ...chatVideos, imageReference, closedCalls, conversationTitle, withoutCopies, state, AbortController, performance, crypto, Promise, console,
      $: id => (champs[id] ??= {}),
      api: RIEN,
      assetsUI: { flush: async () => true },
      busyHere: () => false, peutAttendre: () => false, mayBeginBeside: () => true, asideOf: () => null, titleOf: () => 'Titre', contextMeter: RIEN, partir: () => () => {},
      shownHere: id => state.conversationId === id,
      holderOf: () => state,
      beginTurn: (id, controller) => (state.turns.set(id, { controller }), state.turns.get(id)),
      endTurn: id => state.turns.delete(id),
      userMessage: (text, images) => (fait.push(`vous : ${text} (${images.length})`), { remove: () => fait.push('retiré') }),
      assistantMessage: () => ({ article: { remove() {} }, note: { textContent: '', classList: RIEN }, body: RIEN, trace: RIEN, placer() {} }),
      renderTranscript: messages => fait.push('fil ' + messages.length),
      redessiner: () => fait.push('redessine ' + state.messages.length),
      readAgain: async () => void fait.push('relit'),
      notice: dit => dit && fait.push('dit : ' + dit),
      bloquer: (_, fin) => fait.push('bloqué : ' + fin.erreur),
      conversationGardee: async () => gardee ?? { messages: TOUT, revision: 4, incomplete: false },
      persistConversation: async () => void fait.push('enregistre'),
      toursUI: {}, CREATION_VERBS: [],
      tourParLeServeur: async t => (fait.push('demande'), conduire(t)),
      ...Object.fromEntries(['updateControls', 'syncGenerating', 'scrollToBottom', 'turnActions', 'worksOver', 'renderAttachments', 'unsentNote', 'dropUnsentNote', 'modelLoading', 'nameHere', 'nameConversation'].map(nom => [nom, () => RIEN])),
    });
  for (const nom of ['savedUser', 'userContent', 'archiveMessages', 'storeAttachments', 'remettreDansLaSaisie', 'rendreLesMessages', 'repartie', 'keptByServer', 'sendMessage']) vm.runInContext(fonction(nom), contexte);
  return { state, champs, fait, regenerer: () => contexte.sendMessage({ preventDefault() {}, refaire: VOUS }), signal: () => state.turns.get('A').controller };
}
const simple = valeur => JSON.parse(JSON.stringify(valeur)),
  /** Le serveur a pris la demande : ce qu'il garde, le message le dernier. */
  PRIS = { conversation: { id: 'A', messages: [...AVANT, NOTE, VOUS] } };

test('le même message repart, son image avec lui ; la conversation devient ce que le serveur en garde', async () => {
  let demande, pendant;
  const garde = [...AVANT, NOTE, VOUS, { role: 'assistant', content: 'Neuve.' }],
    une = page(t => {
      demande = t;
      pendant = [une.state.messages.length];
      t.recu(PRIS);
      pendant.push(simple(une.state.messages), une.state.archiveSnapshot.incomplete);
      t.poser({ output: 'Neuve.', reasoning: '', complete: true, usedTool: false, view: t.view });
    }, { gardee: { messages: garde, revision: 9, incomplete: false } });
  await une.regenerer();
  assert.deepEqual([demande.regenerer, simple(demande.content), demande.messages, demande.revision], [true, VOUS.content, null, 4]);
  // Avant que le serveur la prenne, la page n'a rien retiré ; ensuite, elle a ce qu'il garde, la note comprise.
  assert.deepEqual(pendant, [TOUT.length, [...AVANT, NOTE], true]);
  assert.deepEqual([simple(une.state.messages), une.state.revisions.get('A'), une.champs.prompt.value], [garde, 9, '']);
  assert.deepEqual(une.fait, ['vide', 'fil 2', 'vous : Et là ? (1)', 'demande']);
});

test('l’historique éteint, la page donne toute sa conversation : le serveur seul décide de ce qui en part', async () => {
  let donnes;
  const une = page(t => ((donnes = t.messages), t.recu(PRIS)), { saveHistory: false });
  await une.regenerer();
  assert.equal(donnes.length, TOUT.length);
});

test('jamais arrivé au serveur : l’ancienne réponse revient, rien n’est enregistré ni rendu à la saisie', async () => {
  const coupee = page(() => Promise.reject(new Error('La connexion a été interrompue.')));
  await coupee.regenerer();
  assert.deepEqual(coupee.fait.slice(4), ['dit : La connexion a été interrompue.', 'redessine 5', 'relit']);
  // Changée dans une autre fenêtre : relue à la fin du travail (worksOver).
  const ailleurs = page(() => Promise.reject(Object.assign(new Error('Changée ailleurs.'), { stale: true })));
  await ailleurs.regenerer();
  assert.deepEqual(ailleurs.fait.slice(4), ['dit : Changée ailleurs.', 'redessine 5']);
  assert.ok(ailleurs.state.staleIds.has('A'));
  // « Arrêter » avant que la demande parte.
  const arretee = page(() => (arretee.signal().abort(), Promise.reject(Object.assign(new Error('Interrompu.'), { name: 'AbortError' }))));
  await arretee.regenerer();
  assert.deepEqual(arretee.fait.slice(4), ['redessine 5', 'relit']);
  for (const { state, champs } of [coupee, ailleurs, arretee]) assert.deepEqual([simple(state.messages), state.archiveSnapshot, champs.prompt.value, state.images.length], [TOUT, undefined, '', 0]);
});

test('pris par le serveur puis arrêté avant le premier mot, il revient dans la saisie, son image avec lui ; refusé par le modèle, il reste dans le fil', async () => {
  const arretee = page(
    t => {
      t.recu(PRIS);
      arretee.signal().abort();
      throw Object.assign(new Error('Interrompu.'), { name: 'AbortError', fin: { rendu: true } });
    },
    { gardee: { messages: PRIS.conversation.messages, revision: 6, incomplete: true } },
  );
  await arretee.regenerer();
  assert.deepEqual([arretee.champs.prompt.value, simple(arretee.state.images).map(image => image.file), simple(arretee.state.messages)], ['Et là ?', ['a.png'], [...AVANT, NOTE]]);
  const refusee = page(
    t => {
      t.recu(PRIS);
      throw Object.assign(new Error('Clé refusée.'), { fin: { sansReponse: true } });
    },
    { gardee: { messages: PRIS.conversation.messages, revision: 6, incomplete: false } },
  );
  await refusee.regenerer();
  assert.deepEqual([refusee.champs.prompt.value, simple(refusee.state.messages), refusee.fait.at(-1)], ['', PRIS.conversation.messages, 'bloqué : Clé refusée.']);
});

test('la conversation relue pendant que le message se préparait : il ne part pas à la place d’un autre', async () => {
  const une = page(() => assert.fail('rien ne part'));
  const envoi = une.regenerer();
  une.state.messages = simple(TOUT);
  await envoi;
  assert.deepEqual([une.fait, une.state.messages.length], [[], 5]);
});
