/** Les onglets de la barre : ce que chacun dit, ses gestes, et le signe d'une création ratée (public/fenetre/barre.mjs). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { setupTabs } from '../public/fenetre/barre.mjs';
import { attendre, leBouton, poserPage } from './fixtures/page.mjs';

function laBarre(t, { historyItems = [], ouverte = null, derniere, garde = new Map(), vignette, toursEnCours } = {}) {
  const { $, corps } = poserPage(t),
    state = { historyItems, conversationId: ouverte, projectId: 'inbox', messages: [], saveHistory: true },
    stockage = { getItem: cle => garde.get(cle) ?? null, setItem: (cle, valeur) => garde.set(cle, valeur) },
    faits = [],
    barre = setupTabs({
      $,
      state,
      ouvrir: async id => void (faits.push(['ouvrir', id]), (state.conversationId = id), ($('conversation-title').textContent = historyItems.find(item => item.id === id)?.title ?? '')),
      commencer: async projet => void (faits.push(['commencer', projet]), (state.conversationId = null)),
      renommer: async (id, nom) => void (faits.push(['renommer', id, nom]), (historyItems.find(item => item.id === id).title = nom)),
      derniere,
      stockage,
      vignette,
      toursEnCours,
    });
  // Ce que disent l'onglet et le panneau des projets (la même fonction) : « ambre » (raté), « ivoire » (pas vu) ou rien.
  const carre = id => ({ rate: 'ambre', 'non-vu': 'ivoire' })[barre.ditDe(id).signe] ?? barre.ditDe(id).signe;
  const onglets = () => $('bar-tabs').querySelectorAll('.onglet'),
    noms = () => onglets().map(onglet => onglet.querySelector('.coupe').textContent);
  return { state, barre, carre, garde, faits, $, corps, onglets, noms };
}
const enCours = { id: 'j1', state: 'running', conversationId: 'a' };

test('une création ratée dans un autre onglet : ambre, d’après ce que le serveur dit d’elle une fois finie', async t => {
  for (const [vue, attendu] of [
    [{ id: 'j1', state: 'error' }, 'ambre'],
    // Arrêtée par l'utilisateur, faite, faite puis suivie d'une erreur, ou une autre création : jamais ambre.
    [{ id: 'j1', state: 'cancelled' }, 'ivoire'],
    [{ id: 'j1', state: 'done', record: {} }, 'ivoire'],
    [{ id: 'j1', state: 'error', record: {} }, 'ivoire'],
    [{ id: 'j2', state: 'error' }, 'ivoire'],
    [null, 'ivoire'],
  ]) {
    const { barre, carre } = laBarre(t, { historyItems: [{ id: 'a' }, { id: 'b' }], ouverte: 'b', derniere: async () => vue });
    barre.statut({ toolJob: enCours });
    // (Finie : l'état du serveur ne dit plus rien d'elle.)
    barre.statut({ toolJob: null });
    await attendre();
    assert.equal(carre('a'), attendu, JSON.stringify(vue));
  }
});

test('la création finie, sa réponse continue : l’onglet travaille encore ; tout fini, il dit une fois « pas vu »', async t => {
  const { barre } = laBarre(t, { historyItems: [{ id: 'a' }, { id: 'b' }], ouverte: 'b' }),
    ecoutes = {},
    tour = etat => ecoutes.tour({ quoi: 'etat', id: 't1', conversationId: 'a', etat });
  barre.suivre({ ecouter: (genre, rappel) => (ecoutes[genre] = rappel) });
  tour('effet');
  barre.statut({ toolJob: enCours });
  assert.equal(barre.ditDe('a').signe, 'en-cours');
  barre.statut({ toolJob: null });
  assert.equal(barre.ditDe('a').signe, 'en-cours');
  // Dans l'autre ordre : la réponse finie pendant que la création va encore.
  barre.statut({ toolJob: { ...enCours, id: 'j2' } });
  tour('fini');
  assert.equal(barre.ditDe('a').signe, 'en-cours');
  barre.statut({ toolJob: null });
  await attendre();
  assert.equal(barre.ditDe('a').signe, 'non-vu');
});

test('ratée pendant que la page n’était pas là : la liste le dit ; vue une fois, l’ambre s’en va et ne revient pas', async t => {
  const garde = new Map(),
    historyItems = [{ id: 'a', echec: 'appel-1' }, { id: 'b', echec: null }],
    un = laBarre(t, { historyItems, garde });
  assert.equal(un.carre('a'), 'ambre');
  assert.equal(un.carre('b'), '');
  un.state.conversationId = 'a';
  un.barre.sync();
  assert.equal(un.carre('a'), '');
  // La page rechargée ensuite : déjà vu. Une autre création y rate : de nouveau.
  const deux = laBarre(t, { historyItems, garde, ouverte: 'b' });
  assert.equal(deux.carre('a'), '');
  deux.barre.echec('a', 'appel-2');
  assert.equal(deux.carre('a'), 'ambre');
  deux.barre.echec('a', null);
  assert.equal(deux.carre('a'), '');
  // Dans la conversation ouverte, l'échec est sous les yeux.
  deux.barre.echec('b', 'appel-3');
  assert.equal(deux.carre('b'), '');
  assert.equal(laBarre(t, { historyItems, garde }).carre('b'), '');
});

const trois = () => [{ id: 'a', title: 'Le phare', projectId: 'inbox' }, { id: 'b', title: 'Le port', projectId: 'inbox' }, { id: 'c', title: 'La digue', projectId: 'inbox' }];
/** Trois conversations ouvertes, la dernière montrée. */
function ouvertes(t, plus = {}) {
  const page = laBarre(t, { historyItems: trois(), ...plus });
  page.barre.relire();
  for (const { id, title } of trois()) {
    page.state.conversationId = id;
    page.$('conversation-title').textContent = title;
    page.barre.sync();
  }
  return page;
}

test('chaque onglet dit son nom et son signe, sinon sa dernière prise ; redessiné, il garde ses éléments', t => {
  const { barre, onglets, noms } = ouvertes(t, { vignette: id => (id === 'b' ? '/v.webp' : '') });
  assert.deepEqual(noms(), ['Le phare', 'Le port', 'La digue']);
  const [phare, port, digue] = onglets();
  assert.deepEqual([phare, port, digue].map(onglet => onglet.querySelector('.onglet-corps').getAttribute('aria-current')), [null, null, 'page']);
  assert.equal(port.querySelector('img').getAttribute('src') ?? port.querySelector('img').src, '/v.webp');
  let entendre;
  barre.suivre({ ecouter: (nom, geste) => nom === 'tour' && (entendre = geste) });
  entendre({ quoi: 'etat', id: 't1', conversationId: 'b', etat: 'attente' });
  assert.equal(port.querySelector('.signe').getAttribute('aria-label'), 'À vous');
  assert.equal(port.querySelector('img'), null, 'le signe prend la place de la vignette');
  assert.deepEqual(onglets(), [phare, port, digue], 'les mêmes éléments');
  // Un message resté sans réponse vous attend aussi, dans la conversation ouverte comme dans une autre.
  barre.bloquee('c', true);
  assert.equal(digue.querySelector('.signe').getAttribute('aria-label'), 'À vous');
  barre.bloquee('c', false);
  assert.equal(digue.querySelector('.signe'), null);
  // Fini : pas encore vu, jusqu'à ce qu'on y aille.
  entendre({ quoi: 'etat', id: 't1', conversationId: 'b', etat: 'fini' });
  assert.equal(port.querySelector('.signe').getAttribute('aria-label'), 'Fini, pas vu');
});

test('au lancement, et après un trou du fil, chaque onglet dit ce que le serveur conduit vraiment', async t => {
  let tours = [{ id: 't1', conversationId: 'aide', racine: 'b', etat: 'attente' }];
  const { barre } = ouvertes(t, { toursEnCours: async () => tours }),
    dits = () => ['a', 'b', 'c'].map(id => barre.ditDe(id).signe),
    ecoutes = {};
  barre.suivre({ ecouter: (nom, geste) => (ecoutes[nom] = geste) });
  await attendre();
  // La question d'un sous-agent est celle de sa conversation principale.
  assert.deepEqual(dits(), ['', 'a-vous', '']);
  // Finie pendant que le fil était coupé : pas encore vue ; une autre a commencé.
  tours = [{ id: 't2', conversationId: 'a', racine: 'a', etat: 'modele' }];
  ecoutes.trou();
  await attendre();
  assert.deepEqual(dits(), ['en-cours', 'non-vu', '']);
});

test('un agent en fond : son onglet travaille avec lui, page rechargée comprise, et n’en garde rien une fois qu’il a fini', async t => {
  const fond = { principale: 'b', appel: 'x', reponse: 'r', nom: 'Devis Martin', genre: 'explore' },
    { barre } = ouvertes(t, { toursEnCours: async () => [{ id: 't1', conversationId: 'agent', racine: 'b', etat: 'modele', fond }] }),
    ecoutes = {},
    dire = etat => ecoutes.tour({ quoi: 'etat', id: 't1', conversationId: 'agent', etat, tour: { fond } });
  barre.suivre({ ecouter: (nom, geste) => (ecoutes[nom] = geste) });
  await attendre();
  assert.equal(barre.ditDe('b').signe, 'en-cours');
  dire('attente');
  assert.equal(barre.ditDe('b').signe, 'a-vous');
  dire('fini');
  assert.equal(barre.ditDe('b').signe, 'non-vu');
});

test('un clic ouvre, × et le clic du milieu ferment, « + » commence une conversation dans le même projet', async t => {
  const { faits, onglets, noms, $, state } = ouvertes(t);
  onglets()[0].querySelector('.onglet-corps').click();
  await attendre();
  assert.deepEqual(faits, [['ouvrir', 'a']]);
  leBouton(onglets()[1], 'Fermer l’onglet').click();
  assert.deepEqual([noms(), faits.length], [['Le phare', 'La digue'], 1], 'un autre que l’ouvert : rien ne bouge dans la page');
  onglets()[1].querySelector('.onglet-corps').dire('auxclick', { button: 1 });
  assert.deepEqual(noms(), ['Le phare']);
  leBouton($('bar-tabs'), 'Nouvelle conversation').click();
  await attendre();
  assert.deepEqual([faits.at(-1), state.conversationId, noms().length], [['commencer', 'inbox'], null, 2]);
});

test('la nouvelle conversation écrite garde son onglet quand une autre s’ouvre, même redessinée entre-temps (« + »)', async t => {
  const { barre, state, noms, $ } = laBarre(t, { historyItems: trois() });
  barre.relire();
  barre.sync();
  $('prompt').value = 'Un texte pas fini';
  barre.ecrit($('prompt').value);
  barre.nouvel();
  await attendre(60);
  state.conversationId = 'a';
  barre.sync();
  assert.deepEqual(noms(), ['Nouvelle conversation', 'Le phare']);
});

test('la nouvelle conversation où seule une image, une vidéo est jointe garde son onglet aussi', t => {
  for (const jointe of ['images', 'videos']) {
    const { barre, state, noms } = laBarre(t, { historyItems: trois() });
    barre.relire();
    state[jointe] = [{ name: 'phare' }];
    barre.sync();
    state.conversationId = 'a';
    state[jointe] = [];
    barre.sync();
    assert.deepEqual(noms(), ['Nouvelle conversation', 'Le phare'], jointe);
  }
});

test('le clic droit donne le menu ; Renommer s’écrit dans l’onglet, Échap le laisse', async t => {
  const { faits, onglets, noms, corps } = ouvertes(t),
    ecrire = async (texte, key) => {
      onglets()[0].querySelector('.onglet-corps').dire('contextmenu');
      corps.querySelectorAll('[role="menu"] button').find(un => un.textContent.includes('Renommer')).click();
      const champ = onglets()[0].querySelector('input');
      assert.equal(champ.value, 'Le phare');
      champ.value = texte;
      champ.dire('keydown', { key });
      await attendre(160);
      assert.equal(onglets()[0].querySelector('input'), null);
    };
  await ecrire('Autre', 'Escape');
  assert.deepEqual([faits, noms()[0]], [[], 'Le phare']);
  await ecrire('  Le grand   phare ', 'Enter');
  assert.deepEqual([faits, noms()[0]], [[['renommer', 'a', 'Le grand phare']], 'Le grand phare']);
});

test('une fenêtre qui ne dessine plus (recouverte, ordinateur chargé) : la conversation choisie vient quand même', async t => {
  globalThis.requestAnimationFrame = () => 0;
  t.after(() => delete globalThis.requestAnimationFrame);
  const { barre, faits } = laBarre(t, { historyItems: trois(), ouverte: 'a' });
  barre.nouvel();
  assert.deepEqual(faits, [], 'l’onglet s’allume d’abord');
  await new Promise(suite => setTimeout(suite, 90));
  assert.deepEqual(faits.map(([quoi]) => quoi), ['commencer']);
});
