/** La mémoire à l'écran, hors de la réflexion : ses mots, le rangement de l'événement du fil, le bloc et la page des Paramètres. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { indexDu, rangDe, rangerDansLesMessages, rangerLaMemoire } from '../public/memoire/fil.mjs';
import { groupesDe, listeDeLaMemoire } from '../public/memoire/liste.mjs';
import { compte, jourDit, lieuDit, lieuxDits, oubliee, quandDit } from '../public/memoire/mots.mjs';
import { memoireDeLaPage } from '../public/memoire/page.mjs';
import { compteDit } from '../public/memoire/reglages.mjs';
import { memoireDuServeur } from '../public/memoire/serveur.mjs';
import { traceDeReponse } from '../public/chat/trace/trace.mjs';
import { attendre, leBouton, poserPage } from './fixtures/page.mjs';

const projets = [{ id: 'inbox', name: 'Conversations' }, { id: 'p1', name: 'Page d’accueil' }, { id: 'p2', name: 'Le logo' }];
const souvenir = (id, plus = {}) => ({ id, texte: 'Phrase ' + id, ou: 'projet', projet: 'p1', conversation: 'c1', titre: 'Le titre', dit: 'dit ' + id, le: '2026-12-25T10:00:00', oublie: false, ...plus });

test('de quand est un souvenir, et où il sert', () => {
  const midi = new Date(2026, 11, 25, 12, 0),
    il_y_a = minutes => new Date(midi - minutes * 60000).toISOString();
  assert.deepEqual([0, 5, 130, 60 * 20].map(m => quandDit(il_y_a(m), midi)), ['à l’instant', 'il y a 5 min', 'il y a 2 h', 'hier']);
  assert.equal(quandDit(new Date(2026, 9, 12).toISOString(), midi), '12 octobre');
  assert.equal(jourDit(new Date(2025, 9, 12).toISOString(), midi), '12 octobre 2025');
  assert.deepEqual([quandDit(null, midi), jourDit('pas une date', midi)], ['', '']);
  assert.deepEqual([compte(1), compte(4)], ['1 souvenir', '4 souvenirs']);
  assert.equal(lieuxDits([{ ou: 'projet' }, { ou: 'partout' }, { ou: 'projet' }]), 'Partout, ce projet');
  assert.equal(lieuDit(souvenir('a'), { ici: 'p1', projets }), 'Ce projet');
  assert.equal(lieuDit(souvenir('a'), { ici: 'p2', projets }), 'Page d’accueil', 'rangé ailleurs, il nomme son projet');
  assert.equal(lieuDit(souvenir('a', { ou: 'partout' }), { ici: 'p2', projets }), 'Partout');
});

test('un souvenir remis après avoir été oublié se lit comme un souvenir en service', () => {
  assert.equal(oubliee({ fait: 'oublie', souvenir: { oublie: false } }), false);
  assert.equal(oubliee({ fait: 'retenu', souvenir: { oublie: true } }), true);
  assert.equal(oubliee({ fait: 'oublie', souvenir: {} }), true);
});

const fil = () => [
  { role: 'user', content: 'un' },
  { role: 'assistant', content: 'a', etapes: [{ genre: 'lit' }, { genre: 'retient', souvenir: { id: 'vieux' } }] },
  { role: 'user', content: 'une image', resourceId: 'r' },
  { role: 'user', content: 'deux' },
  { role: 'assistant', content: 'b', etapes: [{ genre: 'retient', souvenir: { id: 'b' } }] },
  { role: 'assistant', content: 'c' },
];

test('le rang est celui des messages que la conversation garde : ceux d’une création de la page n’y comptent pas', () => {
  const messages = fil();
  assert.deepEqual([rangDe(messages, 0), rangDe(messages, 3)], [0, 2]);
  assert.deepEqual([indexDu(messages, 0), indexDu(messages, 2), indexDu(messages, 9)], [0, 3, -1]);
});

test('l’événement du fil remplace les étapes « retient » de cette réponse, et d’elle seule', () => {
  const messages = fil(),
    neuve = { genre: 'retient', souvenir: { id: 'n' } };
  assert.equal(rangerDansLesMessages(messages, 2, [neuve]), 3);
  assert.deepEqual(messages[4].etapes, [], 'celle d’avant s’en va du message qui la tenait');
  assert.deepEqual(messages[5].etapes, [neuve]);
  assert.equal(messages[1].etapes.length, 2, 'la réponse d’avant ne change pas');
  rangerDansLesMessages(messages, 2, []);
  assert.deepEqual(messages[5].etapes, []);
  // La trace de cette réponse le reçoit ; une trace sans place est celle du dernier message.
  const trace = place => ({ recu: null, rang: () => place, memoire(etapes) { this.recu = etapes; } }),
    premiere = trace(0),
    derniere = trace(null);
  assert.equal(rangerLaMemoire({ messages, traces: [premiere, derniere] }, { rang: 0, etapes: [neuve] }), premiere);
  assert.equal(rangerLaMemoire({ messages, traces: [premiere, derniere] }, { rang: 2, etapes: [neuve] }), derniere);
  assert.deepEqual(derniere.recu, [neuve]);
  assert.equal(rangerLaMemoire({ messages: null, traces: [premiere] }, { rang: 2, etapes: [neuve] }), null);
});

test('le bloc des Paramètres dit combien, et de quand est le dernier', () => {
  const midi = new Date(2026, 11, 25, 12, 0);
  assert.equal(compteDit([], midi), 'Aucun');
  assert.equal(compteDit([souvenir('a', { le: midi.toISOString() }), souvenir('b')], midi), '2 · le dernier à l’instant');
  assert.equal(compteDit([souvenir('a', { le: new Date(2026, 11, 3).toISOString() })], midi), '1 · le dernier le 3 décembre');
});

test('la liste range « Partout » d’abord, puis les projets par leur souvenir le plus récent', () => {
  const groupes = groupesDe(
    [
      souvenir('vieux', { le: '2026-01-01' }),
      souvenir('logo', { projet: 'p2', le: '2026-12-01' }),
      souvenir('partout', { ou: 'partout', projet: null, le: '2025-01-01' }),
      souvenir('orphelin', { ou: 'conversation', projet: null, conversation: null, titre: null, le: '2026-02-01' }),
    ],
    projets,
  );
  assert.deepEqual(groupes.map(groupe => [groupe.nom, groupe.souvenirs.map(un => un.id)]), [
    ['Partout', ['partout']],
    ['Le logo', ['logo']],
    ['Default project', ['orphelin']],
    ['Page d’accueil', ['vieux']],
  ]);
});

/** La page « Mémoire » posée sur une page d'essai, avec un serveur imité. */
function liste(t, souvenirs, plus = {}) {
  const { $, corps, passer } = poserPage(t);
  globalThis.CSS = { escape: texte => texte };
  t.after(() => void delete globalThis.CSS);
  const appels = [],
    ouvertes = [],
    lus = [];
  const tenus = souvenirs.map(un => ({ ...un }));
  const gestes = memoireDuServeur(async (route, body) => {
    appels.push(body ? [route, body] : [route]);
    if (route === 'memoire/tout-oublier') return Response.json({ nombre: tenus.length });
    const un = tenus.find(un => un.id === body?.id);
    Object.assign(un, {
      'memoire/corriger': { texte: body?.texte },
      'memoire/deplacer': { ou: body?.ou, ...(body?.projet ? { projet: body.projet } : {}) },
      'memoire/oublier': { oublie: true },
      'memoire/remettre': { oublie: false },
    }[route]);
    return Response.json({ souvenir: { ...un } });
  });
  const racine = $('memoire-liste');
  $('page').append(racine);
  const page = listeDeLaMemoire({ racine: () => racine, gestes, projets: () => projets, notice: texte => appels.push(['dit', texte]), ouvrirConversation: id => ouvertes.push(id), change: lue => lus.push(lue.souvenirs.length) });
  page.ouvrir();
  page.dire({ allumee: true, possible: true, souvenirs, ...plus });
  const zone = () => racine;
  return {
    page,
    appels,
    ouvertes,
    lus,
    corps,
    zone,
    titres: () => zone().querySelectorAll('h3').map(titre => titre.textContent),
    lignes: () => zone().querySelectorAll('.history-trash-title').map(ligne => ligne.textContent),
    ligne: id => zone().querySelector(`[data-souvenir="${id}"]`),
    async menu(id, mot) {
      passer(200);
      leBouton(zone().querySelector(`[data-souvenir="${id}"]`), 'Corriger, déplacer ou oublier').click();
      const boite = corps.querySelectorAll('[role="menu"]').at(-1);
      boite.querySelectorAll('button').find(un => un.querySelector('.menu-mot')?.textContent === mot).click();
      await attendre();
      await attendre();
    },
  };
}

test('la page montre quatre souvenirs d’un groupe qui en a plus de cinq, puis les autres à la demande', t => {
  const six = Array.from({ length: 6 }, (_, rang) => souvenir('s' + rang, { le: `2026-12-2${5 - rang}` }));
  const p = liste(t, six);
  assert.deepEqual(p.titres(), ['Page d’accueil']);
  assert.equal(p.lignes().length, 4);
  leBouton(p.zone(), 'Voir les 2 autres').click();
  assert.equal(p.lignes().length, 6);
  // Cinq tiennent sans ce bouton.
  p.page.dire({ allumee: true, possible: true, souvenirs: six.slice(0, 5) });
  assert.equal(p.lignes().length, 5);
});

test('un souvenir oublié reste barré avec « Remettre » ; corrigé, déplacé, ouvert depuis sa conversation', async t => {
  const p = liste(t, [souvenir('a'), souvenir('b', { ou: 'conversation' }), souvenir('c', { conversation: null, titre: null })]);
  assert.match(p.ligne('b').querySelector('.history-trash-why').textContent, /^Seulement dans Le titre · /);
  p.ligne('a').querySelector('.souvenir-de').click();
  assert.deepEqual(p.ouvertes, ['c1']);
  // Sa conversation partie : rien à ouvrir, sans phrase.
  assert.equal(p.ligne('c').querySelector('.souvenir-de'), null);
  await p.menu('a', 'Oublier');
  assert.deepEqual(p.appels.at(-1), ['memoire/oublier', { id: 'a' }]);
  assert.ok(p.ligne('a').classList.contains('oubliee'));
  assert.equal(p.lus.at(-1), 2);
  leBouton(p.ligne('a'), 'Remettre').click();
  await attendre();
  await attendre();
  assert.equal(p.ligne('a').classList.contains('oubliee'), false);
  await p.menu('a', 'Partout');
  assert.deepEqual(p.appels.at(-1), ['memoire/deplacer', { id: 'a', ou: 'partout' }]);
  assert.deepEqual(p.titres(), ['Partout', 'Page d’accueil']);
  await p.menu('a', 'Le logo');
  assert.deepEqual(p.appels.at(-1), ['memoire/deplacer', { id: 'a', ou: 'projet', projet: 'p2' }]);
  // « Corriger » : le champ à la place de la phrase ; Entrée garde, Échap laisse.
  await p.menu('b', 'Corriger');
  const saisie = p.ligne('b').querySelector('.souvenir-champ input');
  saisie.value = 'Autre phrase';
  saisie.dire('keydown', { key: 'Enter' });
  await attendre();
  await attendre();
  assert.deepEqual(p.appels.at(-1), ['memoire/corriger', { id: 'b', texte: 'Autre phrase' }]);
  assert.equal(p.ligne('b').querySelector('.history-trash-title').textContent, 'Autre phrase');
});

test('« Tout oublier » demande d’abord ; « Garder » a le clavier et Échap vaut « Garder »', async t => {
  const p = liste(t, [souvenir('a'), souvenir('b')]);
  leBouton(p.zone(), 'Tout oublier').click();
  assert.match(p.zone().textContent, /Oublier les 2 souvenirs \?/);
  assert.equal(document.activeElement.textContent, 'Garder');
  const echap = document.activeElement.dire('keydown', { key: 'Escape' });
  assert.equal(echap.arrete, true, 'Échap ne ferme pas les Paramètres');
  assert.equal(p.appels.length, 0);
  leBouton(p.zone(), 'Tout oublier').click();
  leBouton(p.zone(), 'Oublier').click();
  await attendre();
  await attendre();
  assert.deepEqual(p.appels, [['memoire/tout-oublier', { confirm: true }]]);
  assert.match(p.zone().textContent, /Aucun souvenir\./);
  assert.equal(leBouton(p.zone(), 'Tout oublier'), undefined);
});

test('éteinte, la page le dit et garde la liste', t => {
  const p = liste(t, [souvenir('a')], { allumee: false });
  assert.match(p.zone().textContent, /Éteinte : rien n’est retenu, rien n’est montré au modèle\./);
  assert.equal(p.lignes().length, 1);
});

test('le bloc et l’événement : rien n’est lu tant que rien n’est montré ; l’interrupteur dit la préférence', async t => {
  const { $ } = poserPage(t),
    appels = [];
  let lue = { allumee: true, possible: true, souvenirs: [souvenir('a')] };
  const { memoireUI } = memoireDeLaPage({
    $,
    state: { projects: projets, historyItems: [] },
    api: async (route, body) => (appels.push(body ? [route, body] : [route]), Response.json(lue)),
    notice: texte => appels.push(['dit', texte]),
    holderOf: () => ({ messages: [] }),
    messagesOf: () => ({ children: [] }),
  });
  memoireUI.recevoir({ liste: true });
  assert.deepEqual(appels, []);
  memoireUI.montree('');
  await attendre();
  await attendre();
  assert.deepEqual(appels, [['memoire']]);
  assert.match($('memoire-compte').textContent, /^1/);
  assert.deepEqual([$('memoire-mise').checked, $('memoire-mise').disabled, $('memoire-mise-note').hidden], [true, false, true]);
  lue = { allumee: false, possible: false, souvenirs: [] };
  $('memoire-mise').checked = false;
  await $('memoire-mise').onchange();
  await attendre();
  assert.deepEqual(appels.slice(1), [['preferences', { memory: false }], ['memoire']]);
  assert.deepEqual([$('memoire-mise').disabled, $('memoire-mise-note').hidden, $('memoire-mise-note').textContent, $('memoire-compte').textContent], [true, false, 'Éteint : vos conversations ne sont pas conservées', 'Aucun']);
  memoireUI.ouvrirConversation('partie');
  assert.deepEqual(appels.at(-1), ['dit', 'Cette conversation n’est plus dans votre historique.']);
});

test('deux messages pour une même réponse : le souvenir du second va à la trace située au premier', () => {
  const messages = [
      { role: 'user', content: 'un' },
      { role: 'assistant', content: 'a' },
      { role: 'user', content: 'deux' },
      { role: 'user', content: 'trois' },
      { role: 'assistant', content: 'b' },
    ],
    trace = place => ({ recu: null, rang: () => place, memoire(etapes) { this.recu = etapes; } }),
    premiere = trace(0),
    seconde = trace(2),
    etapes = [{ genre: 'retient', souvenir: { id: 'n' } }];
  assert.equal(rangerLaMemoire({ messages, traces: [premiere, seconde] }, { rang: 3, etapes }), seconde);
  assert.deepEqual(seconde.recu, etapes);
  assert.equal(premiere.recu, null, 'la réponse d’avant ne reçoit rien');
});

test('un menu « … » ouvert : la liste ne bouge pas sous lui, puis se redessine et le clavier reste sur sa ligne', async t => {
  const p = liste(t, [souvenir('a'), souvenir('b')]);
  const ancre = leBouton(p.ligne('b'), 'Corriger, déplacer ou oublier');
  ancre.focus();
  ancre.click();
  const menu = p.corps.querySelectorAll('[role="menu"]').at(-1);
  p.page.dire({ allumee: true, possible: true, souvenirs: [souvenir('neuf', { le: '2026-12-26T10:00:00' }), souvenir('a'), souvenir('b')] });
  assert.equal(p.ligne('neuf'), null, 'rien ne s’insère sous le menu');
  assert.equal(leBouton(p.ligne('b'), 'Corriger, déplacer ou oublier'), ancre);
  menu.dire('keydown', { key: 'Escape' });
  await attendre();
  assert.ok(p.ligne('neuf'), 'le menu fermé, la liste dit tout');
  assert.equal(document.activeElement, leBouton(p.ligne('b'), 'Corriger, déplacer ou oublier'));
});

test('oublié, un souvenir sort des « Rappelé » à l’écran et de côté, comme à la réouverture', async t => {
  const { $ } = poserPage(t);
  const rappele = id => ({ id, texte: 'Phrase ' + id, ou: 'partout' }),
    rappel = () => ({ genre: 'rappelle', ms: 0, resume: '3 souvenirs', souvenirs: ['a', 'b', 'c'].map(rappele) });
  /** Une réponse affichée, sa trace ouverte. */
  const affichee = () => {
    const article = document.createElement('article'),
      trace = traceDeReponse({ nom: 'Axolithe', outils: { ici: () => 'p1', quandChange: () => {} } });
    trace.relire({ etapes: [rappel()], bilan: { ms: 900 } });
    article.append(trace.tete, trace.bloc);
    article.trace = trace;
    trace.tete.click();
    return article;
  };
  const vue = affichee(),
    cachee = affichee(),
    nodes = document.createElement('div');
  $('messages').append(vue);
  nodes.append(cachee);
  const state = { projects: projets, historyItems: [], messages: [{ role: 'assistant', etapes: [rappel()] }] },
    aside = { conversationId: 'c2', nodes, messages: [{ role: 'assistant', etapes: [rappel()] }] };
  const { memoireUI } = memoireDeLaPage({
    $,
    state,
    api: async (route, body) => Response.json(route === 'memoire/oublier' ? { souvenir: souvenir(body.id, { oublie: true }) } : { nombre: 1 }),
    notice: () => {},
    holderOf: () => state,
    messagesOf: () => $('messages'),
    allAsides: () => [aside],
  });
  const dit = article => (article.trace.bloc.hidden ? [] : article.trace.bloc.children.map(ligne => ligne.querySelector('.ligne-objet').textContent)),
    gardes = tenue => tenue.messages[0].etapes.flatMap(etape => etape.souvenirs.map(un => un.id));
  await memoireUI.gestes.oublier('a');
  assert.deepEqual([dit(vue), dit(cachee)], [['2 souvenirs'], ['2 souvenirs']]);
  assert.deepEqual([gardes(state), gardes(aside)], [['b', 'c'], ['b', 'c']]);
  // Dit par la conversation (« oublie ça ») : l'événement du fil le porte.
  memoireUI.recevoir({ conversation: 'c1', rang: 7, etapes: [{ genre: 'retient', souvenir: souvenir('b', { oublie: true }) }] });
  assert.deepEqual([dit(vue), dit(cachee)], [['1 souvenir'], ['1 souvenir']]);
  await memoireUI.gestes.toutOublier();
  assert.deepEqual([dit(vue), dit(cachee)], [[], []], 'la ligne sans souvenir s’en va');
  assert.deepEqual([state.messages[0].etapes, aside.messages[0].etapes], [[], []]);
});

test('dans le menu « … », un titre trop long est coupé, et entier au survol de sa ligne', t => {
  const titre = 'Un titre de conversation bien trop long pour tenir sur une ligne de menu, jusqu’au bout',
    p = liste(t, [souvenir('a', { titre })]);
  leBouton(p.ligne('a'), 'Corriger, déplacer ou oublier').click();
  const rangee = p.corps.querySelectorAll('[role="menu"]').at(-1).querySelectorAll('button').find(un => un.textContent.includes(titre)),
    texte = rangee.querySelector('.menu-mot');
  assert.equal(texte.textContent, 'Seulement dans « ' + titre + ' »');
  Object.assign(texte, { scrollWidth: 620, clientWidth: 280 });
  rangee.dire('pointerover');
  assert.equal(rangee.dataset.tip, texte.textContent);
  // Entier, il n'a pas de bulle.
  Object.assign(texte, { scrollWidth: 280 });
  rangee.dire('pointerover');
  assert.equal(rangee.dataset.tip, undefined);
});
