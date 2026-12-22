/** Ce qui se tire dans le Studio : une durée (public/studio/duree.mjs), le bord d'un panneau (bords.mjs). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { BOBINE, PRISES, SCENE, bordsDuStudio, hauteurDeBobine, placer } from '../public/studio/bords.mjs';
import { dureeReglable, glissee, lireLaDuree, plusProche } from '../public/studio/duree.mjs';
import { poserPage } from './fixtures/page.mjs';

const LISTE = Array.from({ length: 28 }, (_, rang) => Math.round((8 * rang + 17) / 0.24) / 100),
  geste = (x, plus = {}) => ({ button: 0, pointerId: 1, clientX: x, clientY: x, preventDefault() {}, stopPropagation() {}, ...plus });
function duree(t, plus = {}) {
  poserPage(t);
  const changes = [],
    finies = [],
    element = dureeReglable({ liste: LISTE, valeur: LISTE[13], dit: s => s.toFixed(2) + ' S', change: s => changes.push(s), fini: s => finies.push(s), ...plus });
  document.body?.append(element);
  return { element, changes, finies };
}

test('glisser à droite allonge, à gauche raccourcit ; toute l’étendue du modèle tient dans le geste', () => {
  assert.equal(glissee(LISTE, LISTE[0], 220), LISTE.at(-1));
  assert.equal(glissee(LISTE, LISTE.at(-1), -500), LISTE[0]);
  assert.ok(glissee(LISTE, LISTE[13], 40) > LISTE[13] && glissee(LISTE, LISTE[13], -40) < LISTE[13]);
  assert.deepEqual(['6,04', '6.04 s', '1:05', '.7', 'six', ''].map(lireLaDuree), [6.04, 6.04, 65, 0.7, null, null]);
});

test('la durée suit la main, ne se garde qu’une fois lâchée ; un geste interrompu la rend', t => {
  const { element, changes, finies } = duree(t);
  element.onpointerdown(geste(100));
  element.onpointermove(geste(101));
  assert.deepEqual(changes, []);
  element.onpointermove(geste(180));
  assert.equal(element.classList.contains('tire'), true);
  assert.deepEqual([changes.length, finies.length], [1, 0]);
  element.onpointerup(geste(180, { type: 'pointerup' }));
  assert.deepEqual(finies, changes);
  element.onpointerdown(geste(100));
  element.onpointermove(geste(20));
  element.onpointercancel(geste(20, { type: 'pointercancel' }));
  assert.deepEqual([changes.at(-1), finies.length], [finies[0], 1]);
});

test('un simple clic l’écrit au clavier : Entrée prend la plus proche, Échap laisse', t => {
  const { element, finies } = duree(t),
    cliquer = () => (element.onpointerdown(geste(5)), element.onpointerup(geste(5, { type: 'pointerup' })), element.querySelector('input')),
    touche = key => ({ key, preventDefault() {}, stopPropagation() {} });
  let champ = cliquer();
  champ.value = '3,1';
  champ.onkeydown(touche('Enter'));
  assert.deepEqual([finies, element.querySelector('input')], [[plusProche(LISTE, 3.1)], null]);
  champ = cliquer();
  champ.value = '9';
  champ.onkeydown(touche('Escape'));
  champ = cliquer();
  champ.value = 'neuf';
  champ.onkeydown(touche('Enter'));
  assert.equal(finies.length, 1);
  element.onkeydown(touche('End'));
  element.onkeydown(touche('ArrowRight'));
  element.onkeydown(touche('ArrowLeft'));
  assert.deepEqual(finies.slice(1), [LISTE.at(-1), LISTE.at(-2)]);
});

test('éteinte, elle dit pourquoi et ne bouge pas', t => {
  const { element, changes } = duree(t, { eteint: 'Une création est en cours.' });
  element.onpointerdown(geste(0));
  element.onpointermove(geste(200));
  element.onkeydown({ key: 'End' });
  assert.deepEqual([changes, element.dataset.tip], [[], 'Une création est en cours.']);
});

test('la bobine tirée sous 104 px se replie d’un coup ; une petite fenêtre serre les prises, puis plie la bobine, puis ferme les prises', () => {
  assert.deepEqual([103, 104, 200, 900].map(hauteurDeBobine), [BOBINE.pliee, BOBINE.min, 200, BOBINE.max]);
  const choix = { prises: PRISES.max, bobine: BOBINE.depart },
    dans = (largeur, hauteur) => placer({ largeur, hauteur }, choix);
  assert.deepEqual(dans(1440, 860), { prises: 300, bobine: 216 });
  assert.deepEqual(dans(1168, 680), { prises: 300, bobine: 216 });
  assert.deepEqual(dans(1080, 540), { prises: 220, bobine: 180 });
  assert.deepEqual(dans(1080, 480), { prises: 220, bobine: BOBINE.pliee });
  assert.deepEqual(dans(300 + SCENE.largeur + PRISES.min - 1, 480), { prises: 0, bobine: BOBINE.pliee });
});

test('les tailles choisies sont gardées ; double-clic replie et rend ; un cran au clavier rouvre une bobine repliée', t => {
  const page = poserPage(t),
    racine = document.createElement('div'),
    prises = document.createElement('div'),
    bobine = document.createElement('div'),
    gardees = new Map(),
    garde = { getItem: cle => gardees.get(cle) ?? null, setItem: (cle, valeur) => gardees.set(cle, valeur) };
  page.corps.append(racine);
  racine.style.setProperty = (nom, valeur) => (racine.style[nom] = valeur);
  Object.assign(racine, { clientWidth: 1440, clientHeight: 860 });
  const monter = () => bordsDuStudio({ racine, prises, bobine, garde });
  let bords = monter();
  const [droite] = prises.children,
    [bas] = bobine.children;
  droite.onpointerdown(geste(1000));
  droite.onpointermove(geste(1090));
  droite.onpointerup(geste(1090, { type: 'pointerup' }));
  assert.deepEqual([bords.vue(), racine.dataset.prises, racine.style['--prises']], [{ prises: 210, bobine: 216 }, 'une', '210px']);
  bas.onpointerdown(geste(600));
  bas.onpointermove(geste(560));
  bas.onpointerup(geste(560, { type: 'pointerup' }));
  bas.ondblclick();
  assert.deepEqual([bords.vue().bobine, racine.dataset.bobine], [BOBINE.pliee, 'pliee']);
  bords = monter();
  assert.deepEqual(bords.vue(), { prises: 210, bobine: BOBINE.pliee });
  bas.onkeydown({ key: 'ArrowUp', preventDefault() {}, stopPropagation() {} });
  assert.equal(racine.dataset.bobine, 'ouverte');
  assert.equal(racine.style['--bobine'], '256px');
});

test('la bobine : ouverte pour une vidéo, repliée pour le reste au départ ; chacun retrouve la hauteur qu’on lui a donnée', t => {
  const page = poserPage(t),
    racine = document.createElement('div'),
    gardees = new Map(),
    garde = { getItem: cle => gardees.get(cle) ?? null, setItem: (cle, valeur) => gardees.set(cle, valeur) },
    monter = () => bordsDuStudio({ racine, prises: document.createElement('div'), bobine: document.createElement('div'), garde });
  page.corps.append(racine);
  racine.style.setProperty = (nom, valeur) => (racine.style[nom] = valeur);
  Object.assign(racine, { clientWidth: 1440, clientHeight: 860 });
  let bords = monter();
  const hauteurs = () => [true, false].map(video => (bords.pour(video), bords.vue().bobine));
  assert.deepEqual(hauteurs(), [BOBINE.depart, BOBINE.pliee]);
  // Ouverte à la main pour une image : gardée pour elle, celle d'une vidéo ne bouge pas.
  bords.plier(false);
  bords.pour(true);
  bords.plier(true);
  assert.deepEqual(hauteurs(), [BOBINE.pliee, BOBINE.depart]);
  bords = monter();
  assert.deepEqual(hauteurs(), [BOBINE.pliee, BOBINE.depart]);
});
