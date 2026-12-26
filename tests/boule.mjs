/** Axolithe, la boule et le petit chat : leurs places (public/chat/boule.mjs), ce que la boule dit et ses gestes (public/chat/petit.mjs). */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  BOULE,
  auClavier,
  bouleDepuis,
  gardeDe,
  gardeDeLaBoule,
  petitDepuis,
  placeDeLaBoule,
  placeGardee,
  serre,
  tailleDuPetit,
  tenirLaBoule,
} from '../public/chat/boule.mjs';
import { petitChat } from '../public/chat/petit.mjs';
import { poserPage } from './fixtures/page.mjs';

const page = { largeur: 1280, hauteur: 720, haut: 40 };

test('(23/12) la boule passe devant tout ce qu’on tire avec un étage à lui : posée dessus, la souris est à elle', async () => {
  const lire = chemin => readFile(new URL('../public/' + chemin, import.meta.url), 'utf8'),
    etage = (feuille, selecteur) => Number(feuille.match(new RegExp('^' + selecteur + ' \\{[^}]*?z-index: (\\d+);', 'm'))[1]),
    boule = etage(await lire('chat/petit.css'), '#top');
  assert.ok(boule > etage(await lire('studio/bords.css'), '\\.bord'), 'les bords du Studio');
  // Ses menus et ses bulles restent devant elle.
  assert.ok(boule < etage(await lire('studio/bobine.css'), '\\.montage-pop-layer'));
  assert.ok(boule < etage(await lire('composants/bulle.css'), '\\.help-bubble'));
});

test('en bas à droite au départ, à 20 px des bords, 56 de plus au-dessus d’une bande ; gardée en distance aux bords', () => {
  assert.deepEqual(placeDeLaBoule(page), { x: 1280 - 58 - 20, y: 720 - 58 - 20 });
  assert.deepEqual(placeDeLaBoule(page, null, true), { x: 1280 - 58 - 20, y: 720 - 58 - 76 });
  const garde = gardeDeLaBoule({ x: 600, y: 300 }, page);
  assert.deepEqual(placeDeLaBoule(page, garde), { x: 600, y: 300 });
  // Posée par l'utilisateur, la bande ne la pousse pas.
  assert.deepEqual(placeDeLaBoule(page, garde, true), { x: 600, y: 300 });
  // La fenêtre rétrécie : jamais hors de la page, 8 px des bords au moins.
  const petite = { largeur: 500, hauteur: 300, haut: 40 };
  assert.deepEqual(placeDeLaBoule(petite, { droite: 2000, bas: 2000 }), { x: 8, y: 48 });
  assert.deepEqual(placeDeLaBoule(petite, { droite: -50, bas: -50 }), { x: 500 - BOULE - 8, y: 300 - BOULE - 8 });
  // Une garde illisible : au coin.
  assert.deepEqual(placeDeLaBoule(page, { droite: 'x' }), placeDeLaBoule(page));
});

test('la boule reste dans la page ; au clavier, 10 px par appui', () => {
  const depart = { x: 600, y: 300 };
  assert.deepEqual(tenirLaBoule({ x: -9999, y: -9999 }, page), { x: 8, y: 48 });
  assert.deepEqual(tenirLaBoule({ x: 5000, y: 5000 }, page), { x: 1280 - 58 - 8, y: 720 - 58 - 8 });
  assert.deepEqual(auClavier(depart, 'ArrowLeft', page), { x: 590, y: 300 });
  assert.deepEqual(auClavier(depart, 'ArrowDown', page), { x: 600, y: 310 });
  assert.equal(auClavier(depart, 'Enter', page), null);
});

test('le petit chat : 404 × 560, au-dessus de la boule, sinon dessous, sinon à côté ; jamais hors de la page', () => {
  const taille = tailleDuPetit(page);
  assert.deepEqual(taille, { largeur: 404, hauteur: 560 });
  // En bas à droite : au-dessus, à 16 px, bord droit sur celui de la boule.
  const coin = placeDeLaBoule(page);
  assert.deepEqual(petitDepuis(coin, taille, page), { x: coin.x + 58 - 404, y: coin.y - 16 - 560 });
  // En haut : dessous ; à gauche : aligné sur le bord gauche de la boule.
  assert.deepEqual(petitDepuis({ x: 20, y: 60 }, taille, page), { x: 20, y: 60 + 58 + 16 });
  // Au milieu de la hauteur, ni au-dessus ni dessous : à côté.
  const cote = petitDepuis({ x: 900, y: 350 }, taille, page);
  assert.equal(cote.x, 900 - 16 - 404);
  // Partout, dans la page, à 8 px au moins, et jamais sur la boule quand la page a la place.
  for (let x = 8; x <= 1214; x += 67)
    for (let y = 48; y <= 654; y += 53) {
      const p = petitDepuis({ x, y }, taille, page);
      assert.ok(p.x >= 8 && p.y >= 48 && p.x + 404 <= 1272 && p.y + 560 <= 712, JSON.stringify([x, y, p]));
      const touche = p.x < x + 58 && p.x + 404 > x && p.y < y + 58 && p.y + 560 > y;
      assert.equal(touche, false, 'sur la boule : ' + JSON.stringify([x, y, p]));
    }
  // Une bande a fait monter la boule, dans une page basse : il se serre au-dessus d'elle, il ne saute pas à côté.
  const montee = placeDeLaBoule(page, null, true),
    serree = serre(montee, taille, page);
  assert.deepEqual(serree, { largeur: 404, hauteur: 522 });
  assert.deepEqual(petitDepuis(montee, serree, page), { x: coin.x + 58 - 404, y: 48 });
  assert.equal(serre(coin, taille, page), taille);
  assert.equal(serre({ x: 900, y: 300 }, taille, page), taille, 'trop serré : à côté');
  // Une page plus petite que lui : il rétrécit, dans la page.
  assert.deepEqual(tailleDuPetit({ largeur: 360, hauteur: 400, haut: 40 }), { largeur: 344, hauteur: 344 });
});

test('tiré par sa barre, la boule le suit : sous lui, sinon à côté, sinon au-dessus', () => {
  const taille = tailleDuPetit(page),
    haute = { largeur: 1440, hauteur: 900, haut: 40 };
  assert.deepEqual(bouleDepuis({ x: 700, y: 60 }, taille, haute), { x: 700 + 404 - 58, y: 60 + 560 + 16 });
  assert.deepEqual(bouleDepuis({ x: 100, y: 60 }, taille, haute), { x: 100, y: 60 + 560 + 16 });
  // Pas la place dessous : à côté, son pied sur le sien.
  assert.deepEqual(bouleDepuis({ x: 700, y: 150 }, taille, page), { x: 700 + 404 + 16, y: 150 + 560 - 58 });
  assert.deepEqual(bouleDepuis({ x: 8, y: 150 }, taille, page), { x: 8 + 404 + 16, y: 150 + 560 - 58 });
  // Sa place, gardée et rendue.
  const petit = { x: 700, y: 60 };
  assert.deepEqual(placeGardee(gardeDe(petit, taille, haute), taille, haute), petit);
});

/** Le petit chat dans une page de 1440 × 900 ; `garde` : ce que le navigateur a gardé. */
function monter(t, garde = {}) {
  const { $, corps } = poserPage(t),
    faits = [],
    avant = Object.fromEntries(['innerWidth', 'innerHeight', 'localStorage', 'matchMedia', 'IntersectionObserver'].map(nom => [nom, Object.getOwnPropertyDescriptor(globalThis, nom)]));
  const poser = (nom, value) => Object.defineProperty(globalThis, nom, { value, configurable: true, writable: true });
  poser('innerWidth', 1440);
  poser('innerHeight', 900);
  poser('localStorage', { getItem: cle => garde[cle] ?? null, setItem: (cle, valeur) => void (garde[cle] = valeur) });
  // Ce qui vit (vivant/vif.mjs) : rien n'est à l'écran, rien ne se dessine.
  poser('matchMedia', () => ({ matches: true }));
  poser('IntersectionObserver', class { observe() {} });
  const racine = { style: { traits: {}, setProperty(nom, valeur) { this.traits[nom] = valeur; } } };
  document.documentElement = racine;
  for (const id of ['top', 'chat-panel']) $(id).style.setProperty = function (nom, valeur) { this[nom] = valeur; };
  t.after(() => {
    for (const [nom, trait] of Object.entries(avant)) trait ? Object.defineProperty(globalThis, nom, trait) : delete globalThis[nom];
  });
  let ouvert = false;
  const petit = petitChat({
    hote: $('top'),
    panneau: $('chat-panel'),
    barre: { getBoundingClientRect: () => ({ bottom: 40 }) },
    ouvert: () => ouvert,
    basculer: () => (faits.push('basculer'), (ouvert = !ouvert), petit.ouvrir(ouvert)),
    agrandir: () => faits.push('agrandir'),
    fermer: () => (faits.push('fermer'), (ouvert = false), petit.ouvrir(false)),
  });
  const place = () => [$('top').style['--droite'], $('top').style['--bas']],
    /** Tire `element` de `dx`, `dy`. */
    tirer = (element, dx, dy, sur = element) => {
      sur.dire('pointerdown', { clientX: 0, clientY: 0, pointerId: 1 });
      element.dire('pointermove', { clientX: dx, clientY: dy });
      element.dire('pointerup', {});
      element.dire('click');
    };
  return { $, corps, petit, faits, garde, place, tirer, boule: $('agent-open'), tete: $('conv-head') };
}

test('la boule dit ce qu’Axolithe fait, sans un mot à l’écran : son nom pour qui l’entend, sa bulle, le métal quand il travaille', t => {
  const { petit, boule, faits } = monter(t);
  assert.deepEqual([boule.getAttribute('aria-label'), boule.dataset.state], ['Parler à Axolithe', 'rest']);
  assert.equal(boule.textContent, '');
  petit.dire({ state: 'working', text: 'Écrit les prises', fraction: 0.5 });
  assert.equal(boule.getAttribute('aria-label'), 'Écrit les prises · parler à Axolithe');
  assert.ok(boule.querySelector('canvas'), 'le métal vit');
  petit.dire({ state: 'question', text: 'Une question sur la 184' });
  assert.deepEqual([boule.dataset.state, boule.dataset.tip], ['question', 'Une question sur la 184']);
  assert.equal(boule.querySelector('canvas'), null);
  petit.dire({ state: 'failed', text: 'La 71 n’a pas pu être créée', why: 'Le modèle manque.' });
  assert.equal(boule.dataset.tip, 'La 71 n’a pas pu être créée : Le modèle manque.');
  // Ouvert, elle le referme ; le petit chat dit son projet et sa conversation.
  boule.dire('click');
  assert.deepEqual([faits, boule.getAttribute('aria-label')], [['basculer'], 'Refermer le petit chat']);
  petit.titre('Le phare', 'Le phare, de nuit');
  const tete = document.getElementById('conv-head');
  assert.deepEqual([tete.hidden, document.getElementById('conv-head-title').textContent], [false, 'Le phare/Le phare, de nuit']);
  assert.deepEqual(tete.querySelectorAll('button').map(un => un.getAttribute('aria-label')), ['Ouvrir en grand', 'Refermer']);
  document.getElementById('conv-large').dire('click');
  document.getElementById('conv-fold').dire('click');
  assert.deepEqual([faits.slice(1), tete.hidden], [['agrandir', 'fermer'], true]);
});

test('on tire la boule, ou le petit chat par toute sa barre : l’autre suit, leurs places sont gardées ; un glisser n’ouvre rien', t => {
  const { $, petit, boule, tete, faits, garde, place, tirer } = monter(t);
  assert.deepEqual(place(), ['20px', '20px']);
  // En deçà de 4 px : un clic.
  tirer(boule, 2, 2);
  assert.deepEqual([place(), faits, garde], [['20px', '20px'], ['basculer'], {}]);
  tirer(boule, -300, -200);
  assert.deepEqual([place(), faits.length], [['320px', '220px'], 1]);
  assert.deepEqual(JSON.parse(garde['axolithe.boule']), { droite: 320, bas: 220, petit: null });
  // Le petit chat, par sa barre : la boule suit (à côté de lui, ici : pas la place dessous).
  petit.ouvrir(true);
  const avant = $('chat-panel').style['--petit-droite'];
  tirer(tete, -100, 0);
  assert.equal(parseInt($('chat-panel').style['--petit-droite']), parseInt(avant) + 100);
  assert.notDeepEqual(place(), ['320px', '220px']);
  assert.ok(JSON.parse(garde['axolithe.boule']).petit);
  // Ses deux boutons ne le tirent pas.
  const tenue = place();
  tirer(tete, 200, 0, $('conv-large'));
  assert.deepEqual(place(), tenue);
  // Au clavier aussi ; retrouvées à l'ouverture suivante.
  boule.dire('keydown', { key: 'ArrowLeft' });
  const gardee = JSON.parse(garde['axolithe.boule']);
  assert.equal(gardee.petit, null);
  assert.deepEqual(monter(t, garde).place(), [gardee.droite + 'px', gardee.bas + 'px']);
});
