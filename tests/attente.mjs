/** Les messages écrits pendant une réponse : ils attendent au bout du fil, se reprennent, se retirent (public/chat/attente.mjs). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { messagesEnAttente, texteDe } from '../public/chat/attente.mjs';
import { attendre, leBouton, poserPage } from './fixtures/page.mjs';

const UNE = { id: 1, conversationId: 'c1', message: { role: 'user', content: "Ajoute aussi l'AVIF si c'est simple" } },
  DEUX = { id: 2, conversationId: 'c1', message: { role: 'user', content: 'Et le PNG.' } },
  AILLEURS = { id: 3, conversationId: 'c2', message: { role: 'user', content: 'Ailleurs.' } };

/** Ceux qui attendent dans une page, avec un faux serveur (`refuse` : l'identifiant qu'il ne rend pas) et ce qui lui est demandé. */
function monter(t, attendent, options = {}) {
  const { $ } = poserPage(t),
    racine = $('en-attente'),
    demandes = [],
    dits = [],
    repris = [],
    etat = { boite: [...attendent], refuse: null, montree: 'c1', saisies: 0 };
  const attente = messagesEnAttente({
    racine,
    api: async (chemin, corps) => {
      demandes.push([chemin, corps]);
      const [, id] = chemin.match(/^arrivees\/(\d+)\/retirer$/) ?? [];
      if (id && Number(id) === etat.refuse) throw new Error('Le serveur ne répond pas.');
      if (id) etat.boite = etat.boite.filter(arrivee => arrivee.id !== Number(id));
      return { json: async () => ({ arrivees: etat.boite.filter(arrivee => chemin.endsWith(`=${arrivee.conversationId}`)) }) };
    },
    montree: id => id === etat.montree,
    reprendre: (message, conversationId) => repris.push([texteDe(message), conversationId]),
    saisir: () => etat.saisies++,
    notice: texte => dits.push(texte),
    ...options,
  });
  return { attente, racine, demandes, dits, repris, etat, textes: () => racine.children.map(bulle => bulle.querySelector('.attend-texte').textContent) };
}

test('le texte d’un message : ses mots, ou ses parties de texte sans ses images', () => {
  assert.equal(texteDe({ content: 'Bonjour' }), 'Bonjour');
  assert.equal(texteDe({ content: [{ type: 'text', text: 'Avant' }, { type: 'image_url', file: 'a.png' }, { type: 'text', text: 'Après' }] }), 'Avant\nAprès');
  assert.deepEqual([texteDe({}), texteDe(null)], ['', '']);
});

test('chacun est une bulle au bout du fil de sa conversation, avec Modifier et Retirer ; une autre conversation montre les siens', async t => {
  const { attente, racine, etat, textes } = monter(t, [UNE, AILLEURS]);
  assert.equal(racine.hidden, true);
  await attente.charger('c1');
  await attente.charger('c2');
  assert.equal(racine.hidden, false);
  assert.deepEqual(textes(), ["Ajoute aussi l'AVIF si c'est simple"]);
  const [bulle] = racine.children;
  assert.deepEqual([bulle.getAttribute('role'), bulle.getAttribute('aria-label')], ['group', 'Message en attente']);
  assert.ok(bulle.querySelector('.a-venir'), 'son signe : à venir');
  assert.deepEqual(bulle.querySelectorAll('button').map(geste => [geste.getAttribute('aria-label'), geste.dataset.tip]), [['Modifier le message en attente', 'Modifier'], ['Retirer le message en attente', 'Retirer']]);
  etat.montree = 'c2';
  attente.suivre();
  assert.deepEqual(textes(), ['Ailleurs.']);
  etat.montree = 'c3';
  attente.suivre();
  assert.equal(racine.hidden, true);
});

test('la page qui se redessine laisse les bulles telles quelles : le geste que l’on vise reste le même', async t => {
  const { attente, racine } = monter(t, [UNE, DEUX]);
  await attente.charger('c1');
  const [bulle] = racine.children;
  attente.suivre();
  await attente.charger('c1');
  assert.equal(racine.children[0], bulle);
  attente.partis([1]);
  assert.deepEqual([racine.children.length, racine.children[0] === bulle], [1, false]);
});

test('Modifier le reprend dans la saisie, Retirer l’enlève : au serveur d’abord, et le clavier retourne à la saisie', async t => {
  const { attente, racine, repris, etat, demandes, textes } = monter(t, [UNE, DEUX]);
  await attente.charger('c1');
  leBouton(racine, 'Modifier le message en attente').click();
  // Le serveur répond : pas un second geste entre-temps.
  assert.ok(racine.querySelectorAll('button').every(geste => geste.disabled));
  await attendre();
  assert.deepEqual(repris, [["Ajoute aussi l'AVIF si c'est simple", 'c1']]);
  assert.deepEqual([etat.boite.map(arrivee => arrivee.id), textes(), etat.saisies], [[2], ['Et le PNG.'], 1]);
  leBouton(racine, 'Retirer le message en attente').click();
  await attendre();
  assert.deepEqual([etat.boite, racine.hidden, repris.length, etat.saisies], [[], true, 1, 2]);
  assert.deepEqual(demandes.slice(1), [['arrivees/1/retirer', { conversationId: 'c1' }], ['arrivees/2/retirer', { conversationId: 'c1' }]]);
});

test('déjà parti au modèle, le serveur le refuse : c’est dit, il reste, et rien ne revient dans la saisie', async t => {
  const { attente, racine, repris, dits, etat, textes } = monter(t, [DEUX]);
  etat.refuse = 2;
  await attente.charger('c1');
  leBouton(racine, 'Modifier le message en attente').click();
  await attendre();
  assert.deepEqual([dits, repris, textes()], [['Le serveur ne répond pas.'], [], ['Et le PNG.']]);
  assert.ok(racine.querySelectorAll('button').every(geste => !geste.disabled));
});

test('interrompue par vous, ses messages reviennent à la saisie, dans l’ordre ; au premier refus, le reste attend encore', async t => {
  const { attente, dits, etat, demandes } = monter(t, [UNE, DEUX, AILLEURS]);
  await attente.charger('c1');
  await attente.charger('c2');
  // Celui d'une réponse déjà lancée rejoint la conversation : il ne se reprend plus.
  attente.ajouter({ id: 'tour-9', conversationId: 'c1', message: { role: 'user', content: 'Déjà lancé.' } });
  etat.refuse = 2;
  assert.deepEqual(await attente.rendre('c1'), [UNE.message]);
  assert.deepEqual([dits, etat.boite.map(a => a.id), attente.de('c1').map(a => a.id)], [['Le serveur ne répond pas.'], [2, 3], [2, 'tour-9']]);
  etat.refuse = null;
  assert.deepEqual(await attente.rendre('c1'), [DEUX.message]);
  assert.deepEqual(etat.boite.map(a => a.id), [3], 'l’autre conversation garde le sien');
  const avant = demandes.length;
  assert.deepEqual(await attente.rendre('c1'), []);
  assert.equal(demandes.length, avant, 'rien n’attend : rien n’est demandé');
});

test('partis au modèle, ils quittent l’attente, dans l’ordre où ils ont été écrits ; le même n’est jamais deux fois', async t => {
  const { attente, racine } = monter(t, [UNE, DEUX, AILLEURS]);
  await attente.charger('c1');
  const encore = { id: 4, conversationId: 'c1', message: { role: 'user', content: 'Encore.' } };
  attente.ajouter(encore);
  attente.ajouter({ ...encore });
  attente.ajouter(null);
  assert.equal(racine.children.length, 3);
  assert.deepEqual(attente.partis([2]).map(a => a.id), [2]);
  assert.deepEqual(attente.tousPartis('c1').map(a => a.id), [1, 4]);
  assert.equal(racine.hidden, true);
  assert.deepEqual(attente.partis([1]), []);
});

test('le serveur ne répond pas à l’ouverture d’une conversation : ceux qu’on connaît restent', async t => {
  const { attente, textes } = monter(t, [], { api: async () => Promise.reject(new Error('coupé')) });
  attente.ajouter(UNE);
  await attente.charger('c1');
  assert.deepEqual(textes(), ["Ajoute aussi l'AVIF si c'est simple"]);
});
