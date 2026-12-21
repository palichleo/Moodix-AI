/** Les onglets de la barre de la fenêtre (public/onglets.mjs ; les onglets en haut, 21/12). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { NOUVELLE, bulleDe, nomDe } from '../public/barre-onglets.mjs';
import { CLE, apres, ongletDuTour, selonLesTours, selonLeTour, sortie, aller, deplacee, depart, fermer, garder, nouvelle, ouvert, projetRetire, relire, retiree, suivre, voisin } from '../public/onglets.mjs';

const ids = etat => etat.liste.map(onglet => onglet.id);
const montre = etat => ouvert(etat).id;

test('au départ, un onglet de nouvelle conversation, ouvert', () => {
  const etat = depart('p1');
  assert.deepEqual([ids(etat), ouvert(etat).projet], [[null], 'p1']);
});

test('une conversation créée dans l’onglet ouvert le garde ; une autre ouverte va à la fin, jamais deux fois', () => {
  let etat = suivre(depart('p1'), { id: 'a', projet: 'p1', cree: true });
  assert.deepEqual(ids(etat), ['a']);
  etat = suivre(etat, { id: 'b', projet: 'p2' });
  assert.deepEqual([ids(etat), montre(etat)], [['a', 'b'], 'b']);
  etat = suivre(etat, { id: 'a', projet: 'p1' });
  assert.deepEqual([ids(etat), montre(etat)], [['a', 'b'], 'a']);
});

test('une nouvelle conversation vide laisse sa place à celle qu’on ouvre ; écrite, elle reste', () => {
  let etat = nouvelle(suivre(depart('p1'), { id: 'a', projet: 'p1', cree: true }), 'p1');
  assert.deepEqual(ids(etat), ['a', null]);
  assert.deepEqual(ids(suivre(etat, { id: 'b', projet: 'p1', vide: true })), ['a', 'b']);
  assert.deepEqual(ids(suivre(etat, { id: 'b', projet: 'p1', vide: false })), ['a', null, 'b']);
});

test('« + » : une nouvelle conversation dans le projet de l’onglet ouvert ; son onglet vide s’il en a un', () => {
  let etat = suivre(depart('p1'), { id: 'a', projet: 'p2', cree: true });
  etat = nouvelle(etat);
  assert.deepEqual([ids(etat), ouvert(etat).projet], [['a', null], 'p2']);
  const vide = etat.ouvert;
  etat = nouvelle(aller(etat, etat.liste[0].cle));
  assert.deepEqual([ids(etat), etat.ouvert], [['a', null], vide]);
  etat = nouvelle(etat, 'p3');
  assert.deepEqual(ids(etat), ['a', null, null]);
});

test('× : l’ouvert fermé, celui de gauche s’ouvre (de droite s’il était le premier) ; un autre fermé, rien ne bouge', () => {
  let etat = ['a', 'b', 'c'].reduce((e, id) => suivre(e, { id, projet: 'p1', cree: id === 'a' }), depart('p1'));
  assert.equal(montre(etat), 'c');
  etat = fermer(etat, etat.liste[2].cle);
  assert.deepEqual([ids(etat), montre(etat)], [['a', 'b'], 'b']);
  etat = fermer(etat, etat.liste[0].cle);
  assert.deepEqual([ids(etat), montre(etat)], [['b'], 'b']);
  etat = suivre(etat, { id: 'd', projet: 'p1' });
  etat = fermer(aller(etat, etat.liste[0].cle), etat.liste[0].cle);
  assert.deepEqual([ids(etat), montre(etat)], [['d'], 'd']);
});

test('le dernier onglet fermé : une nouvelle conversation dans son projet', () => {
  const etat = suivre(depart('p1'), { id: 'a', projet: 'p2', cree: true }),
    apres = fermer(etat, etat.ouvert);
  assert.deepEqual([ids(apres), ouvert(apres).projet], [[null], 'p2']);
});

test('Ctrl+Tab et Ctrl+Maj+Tab tournent ; une conversation supprimée perd son onglet ; déplacée, il la suit', () => {
  let etat = ['a', 'b', 'c'].reduce((e, id) => suivre(e, { id, projet: 'p1', cree: id === 'a' }), depart('p1'));
  assert.equal(montre(voisin(etat, 1)), 'a');
  assert.equal(montre(voisin(etat, -1)), 'b');
  assert.deepEqual(ids(retiree(etat, 'b')), ['a', 'c']);
  // Celle de la page : la page devient une nouvelle conversation, son onglet aussi, à sa place.
  assert.deepEqual([ids(retiree(etat, 'c')), retiree(etat, 'c').ouvert], [['a', 'b', null], etat.ouvert]);
  assert.equal(deplacee(etat, 'b', 'p9').liste[1].projet, 'p9');
  assert.deepEqual(projetRetire(deplacee(etat, 'b', 'p9'), 'p9').liste.map(o => o.projet), ['p1', 'inbox', 'p1']);
});

test('gardés au redémarrage, et relus sans rien croire de ce qui est gardé', () => {
  const memoire = new Map(),
    stockage = { getItem: cle => memoire.get(cle) ?? null, setItem: (cle, valeur) => memoire.set(cle, valeur) };
  const etat = suivre(suivre(depart('p1'), { id: 'a', projet: 'p1', cree: true }), { id: 'b', projet: 'p2' });
  garder(etat, stockage);
  assert.deepEqual(relire(stockage), etat);
  for (const abime of ['{', '[]', '{"liste":[]}', '{"liste":[1,null,{"cle":5}]}'])
    assert.equal(relire({ getItem: () => abime }), null, abime);
  // Deux fois la même conversation : une seule ; l'ouvert perdu : le premier.
  memoire.set(CLE, JSON.stringify({ liste: [{ cle: 'x', id: 'a' }, { cle: 'y', id: 'a' }, { cle: 'z', id: null }], ouvert: 'q' }));
  assert.deepEqual(relire(stockage), { liste: [{ cle: 'x', id: 'a', projet: 'inbox', vue: null }, { cle: 'z', id: null, projet: 'inbox', vue: null }], ouvert: 'x' });
  assert.equal(relire({ getItem: () => { throw new Error('refusé'); } }), null);
});

test('rien n’est changé en place : chaque geste rend un nouvel état', () => {
  const etat = depart('p1'),
    copie = JSON.stringify(etat);
  suivre(etat, { id: 'a', cree: true });
  nouvelle(etat, 'p2');
  fermer(etat, etat.ouvert);
  assert.equal(JSON.stringify(etat), copie);
});

test('un onglet dit le nom de sa conversation, et « Projet / Conversation » dans sa bulle', () => {
  const historique = [{ id: 'a', title: 'Astronaute' }],
    projets = [{ id: 'inbox', name: 'Conversations' }, { id: 'p1', name: 'Space' }];
  assert.equal(nomDe({ id: 'a' }, historique), 'Astronaute');
  assert.equal(nomDe({ id: null }, historique), NOUVELLE);
  assert.equal(nomDe({ id: 'perdue' }, historique), NOUVELLE);
  assert.equal(bulleDe({ projet: 'p1' }, 'Astronaute', projets), 'Space / Astronaute');
  assert.equal(bulleDe({ projet: 'inbox' }, NOUVELLE, projets), 'Default project / Nouvelle conversation');
});

test('ce qui sort : le rond cache la vignette ; quand Moodix AI attend, rien ne tourne, le carré ivoire ; ambre pour une prise ratée', () => {
  assert.deepEqual(sortie(), { rond: false, vignette: '', carre: '' });
  assert.deepEqual(sortie({ vignette: 'v.jpg' }), { rond: false, vignette: 'v.jpg', carre: '' });
  assert.deepEqual(sortie({ travaille: true, vignette: 'v.jpg' }), { rond: true, vignette: '', carre: '' });
  assert.deepEqual(sortie({ travaille: true, attend: true, vignette: 'v.jpg' }), { rond: false, vignette: 'v.jpg', carre: 'ivoire' });
  assert.deepEqual(sortie({ nonVu: true, vignette: 'v.jpg' }), { rond: false, vignette: 'v.jpg', carre: 'ivoire' });
  assert.deepEqual(sortie({ nonVu: true, rate: true }), { rond: false, vignette: '', carre: 'ambre' });
});

test('fini pendant que son onglet n’est pas ouvert : pas encore vu ; un tour qui attend ne tourne plus', () => {
  assert.deepEqual(selonLeTour('outil'), { travaille: true, attend: false });
  assert.deepEqual(selonLeTour('attente'), { travaille: false, attend: true });
  for (const fin of ['fini', 'interrompu', 'echec']) assert.deepEqual(selonLeTour(fin), { travaille: false, attend: false });
  assert.equal(apres({ travaille: true }, selonLeTour('fini'), false).nonVu, true);
  assert.equal(apres({ travaille: true }, selonLeTour('fini'), true).nonVu, undefined);
  assert.equal(apres({ attend: true }, selonLeTour('fini'), false).nonVu, true);
  assert.equal(apres({}, selonLeTour('fini'), false).nonVu, undefined);
  assert.deepEqual(apres({ travaille: true }, { travaille: false, rate: true }, false), { travaille: false, rate: true, nonVu: true });
});

test('(sous-agents, § 8.3) les signes d’un onglet viennent de tous ses tours, rangés sous sa conversation principale', () => {
  assert.deepEqual(selonLesTours([]), { travaille: false, attend: false });
  assert.deepEqual(selonLesTours(['fini', 'outil']), { travaille: true, attend: false });
  assert.deepEqual(selonLesTours(['attente', 'fini']), { travaille: false, attend: true });
  assert.deepEqual(selonLesTours(['attente', 'modele']), { travaille: true, attend: true });
  assert.equal(ongletDuTour({ conversationId: 'c' }), 'c');
  assert.equal(ongletDuTour({ conversationId: 'sous', parent: 'c' }), 'c');
  assert.equal(ongletDuTour({}), null);
});

test('(sous-agents, § 8.3) un onglet garde { conversation, vue } ; vue vide aujourd’hui, gardée au redémarrage', () => {
  const memoire = new Map(),
    stockage = { getItem: cle => memoire.get(cle) ?? null, setItem: (cle, valeur) => memoire.set(cle, valeur) };
  const etat = suivre(depart('p1'), { id: 'a', projet: 'p1', cree: true });
  assert.equal(etat.liste[0].vue, null);
  garder(etat, stockage);
  assert.equal(relire(stockage).liste[0].vue, null);
});
