/**
 * Où va chaque chose d'une réponse d'Axolithe (public/chat/fil/ecrire.mjs, assistantMessage) : sa ligne et sa trace, puis, pour chaque
 * passage du tour, ses mots, sa note et ses créations ; ce qu'il fait en ce moment reste en dernier.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { noeud } from '../public/composants/noeud.mjs';
import { maquettesDuChat } from '../public/chat/apercu/maquettes.mjs';
import { filDuChat } from '../public/chat/fil/ecrire.mjs';
import { poserPage } from './fixtures/page.mjs';

function page(t, state = { conversationId: 'c1' }) {
  const { $ } = poserPage(t),
    lues = [];
  state.maquettes = maquettesDuChat({});
  const { assistantMessage } = filDuChat({
    $,
    state,
    notice() {},
    // Le contenu exact d'une étape se demande au serveur, à la conversation de cette réponse.
    api: async route => {
      const [, conversation, appel] = /^history\/(.+)\/appels\/(.+)$/.exec(route);
      lues.push([conversation, appel]);
      return { json: async () => ({ nom: 'shell', arguments: '{"command":"ls"}', resultat: 'a.png' }) };
    },
  });
  return { assistantMessage, messages: $('messages'), ailleurs: $('mise-de-cote'), lues };
}
const noms = article => article.children.map(enfant => enfant.className);

test('une réponse d’un seul passage : sa ligne, sa trace, ses mots, ses créations sous eux, puis ce qu’il fait', t => {
  const { assistantMessage, messages, ailleurs } = page(t),
    vue = assistantMessage();
  assert.deepEqual(noms(vue.article), ['tete', 'trace', 'message-body', 'message-note', 'creations', 'etape']);
  assert.equal(vue.article.getAttribute('aria-label'), 'Réponse du modèle');
  assert.deepEqual([messages.children, vue.article.querySelector('.tete-nom').textContent], [[vue.article], 'Axolithe']);
  // Dans la page d'une conversation mise de côté ; un sous-agent répond à son nom.
  const autre = assistantMessage(null, { host: ailleurs, nom: 'Grille' });
  assert.deepEqual([ailleurs.children, autre.article.querySelector('.tete-nom').textContent], [[autre.article], 'Grille']);
});

test('ce qu’une étape a fait se demande à SA conversation, même quand une autre est à l’écran', async t => {
  const state = { conversationId: 'c1' },
    { assistantMessage, ailleurs, lues } = page(t, state),
    etapes = [{ genre: 'commande', ms: 900, resume: 'ls', appel: 'a1' }],
    ouvrir = vue => {
      vue.trace.finir(etapes);
      vue.trace.tete.click();
      vue.trace.bloc.children[0].querySelector('button').click();
    };
  const ici = assistantMessage(),
    dehors = assistantMessage(null, { host: ailleurs, talkId: 'c2' });
  state.conversationId = 'c3';
  ouvrir(ici);
  ouvrir(dehors);
  state.vueSousAgent = { conversation: () => 's1' };
  ouvrir(assistantMessage(null, { nom: 'Grille' }));
  assert.deepEqual(lues, [['c1', 'a1'], ['c2', 'a1'], ['s1', 'a1']]);
});

test('(17/11) un passage qui propose a sa création sous ses propres mots, jamais au-dessus', t => {
  const { assistantMessage, messages } = page(t),
    premier = assistantMessage(),
    deuxieme = assistantMessage(premier);
  // Le premier n'a rien créé (il a lu une référence) : la place des créations passe sous les mots du deuxième.
  assert.deepEqual([deuxieme.article, deuxieme.trace, deuxieme.generations], [premier.article, premier.trace, premier.generations]);
  assert.deepEqual(noms(premier.article), ['tete', 'trace', 'message-body', 'message-note', 'message-body', 'message-note', 'creations', 'etape']);
  // Le deuxième fait une image ; le troisième en parle et propose une vidéo : sa place à lui, l'image reste où elle est.
  deuxieme.generations.append(noeud('figure', { classe: 'creation' }));
  const troisieme = assistantMessage(deuxieme),
    ordre = premier.article.children;
  assert.notEqual(troisieme.generations, deuxieme.generations);
  assert.deepEqual(ordre.slice(-4), [troisieme.body, troisieme.note, troisieme.generations, premier.trace.seule]);
  assert.ok(ordre.indexOf(troisieme.body) > ordre.indexOf(deuxieme.generations), 'les mots qui suivent une création sont dessous');
  assert.equal(messages.children.length, 1);
});

test('la ligne d’un sous-agent se pose là où la réponse en est : sous les mots déjà écrits, au-dessus de la suite', t => {
  const { assistantMessage } = page(t),
    premier = assistantMessage(),
    ligne = noeud('div', { classe: 'sous-agent' });
  premier.placer(ligne);
  const suite = assistantMessage(premier),
    ordre = premier.article.children;
  assert.ok(ordre.indexOf(premier.body) < ordre.indexOf(ligne) && ordre.indexOf(ligne) < ordre.indexOf(suite.body));
  assert.equal(ordre.at(-1), premier.trace.seule);
});
