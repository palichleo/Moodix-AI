/** Moodix AI, la boule : sa place et celle de sa fenêtre (public/boule.mjs ; les onglets en haut, 21/12, étape 4). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { BOULE, auClavier, contenir, gardeDe, glisser, placeDeLaBoule, placeDeLaFenetre } from '../public/boule.mjs';

const page = { largeur: 1280, hauteur: 680, haut: 40 };

test('en bas à droite au départ, à 20 px des bords ; gardée en distance aux bords, elle y reste quand la fenêtre change', () => {
  const place = placeDeLaBoule(page);
  assert.deepEqual(place, { x: 1280 - 54 - 20, y: 680 - 54 - 20 });
  const garde = gardeDe({ x: 600, y: 300 }, page);
  assert.deepEqual(placeDeLaBoule(page, garde), { x: 600, y: 300 });
  // La fenêtre rétrécie : jamais hors de la page, 8 px des bords au moins.
  const petite = { largeur: 500, hauteur: 300, haut: 40 };
  assert.deepEqual(placeDeLaBoule(petite, { droite: 2000, bas: 2000 }), { x: 8, y: 48 });
  assert.deepEqual(placeDeLaBoule(petite, { droite: -50, bas: -50 }), { x: 500 - BOULE - 8, y: 300 - BOULE - 8 });
});

test('un glisser ne compte qu’au-delà de 4 px ; la boule reste dans la page ; au clavier, 10 px par appui', () => {
  const depart = { x: 600, y: 300 };
  assert.equal(glisser(depart, 3, 2, page), null);
  assert.deepEqual(glisser(depart, 3, 4, page), { x: 603, y: 304 });
  assert.deepEqual(glisser(depart, 1, 1, page, true), { x: 601, y: 301 });
  assert.deepEqual(glisser(depart, -9999, -9999, page), { x: 8, y: 48 });
  assert.deepEqual(contenir({ x: 5000, y: 5000 }, page), { x: 1280 - 54 - 8, y: 680 - 54 - 8 });
  assert.deepEqual(auClavier(depart, 'ArrowLeft', page), { x: 590, y: 300 });
  assert.deepEqual(auClavier(depart, 'ArrowDown', page), { x: 600, y: 310 });
  assert.equal(auClavier(depart, 'Enter', page), null);
});

test('sa fenêtre : au-dessus, alignée sur son bord droit, à 10 px ; sinon dessous ; sinon sur son bord gauche', () => {
  // En bas à droite : au-dessus, bord droit sur celui de la boule.
  const coin = placeDeLaBoule(page),
    dessus = placeDeLaFenetre(coin, page);
  assert.deepEqual(dessus, { x: coin.x + 54 - 384, y: coin.y - 10 - 470, largeur: 384, hauteur: 470, cote: 'dessus' });
  // En haut : dessous.
  const enHaut = placeDeLaFenetre({ x: 900, y: 60 }, page);
  assert.deepEqual([enHaut.y, enHaut.cote], [60 + 54 + 10, 'dessous']);
  // À gauche : alignée sur le bord gauche de la boule.
  const aGauche = placeDeLaFenetre({ x: 20, y: 600 }, page);
  assert.equal(aGauche.x, 20);
  // Près des quatre bords, toujours dans la page, à 8 px au moins.
  for (const place of [{ x: 8, y: 48 }, { x: 1218, y: 48 }, { x: 8, y: 618 }, { x: 1218, y: 618 }]) {
    const f = placeDeLaFenetre(place, page);
    assert.ok(f.x >= 8 && f.y >= 48 && f.x + f.largeur <= 1272 && f.y + f.hauteur <= 672, JSON.stringify([place, f]));
  }
  // Une page plus petite que la fenêtre : elle rétrécit, dans la page.
  const minuscule = placeDeLaFenetre({ x: 300, y: 200 }, { largeur: 360, hauteur: 400, haut: 40 });
  assert.deepEqual([minuscule.largeur, minuscule.hauteur, minuscule.x, minuscule.y], [344, 344, 8, 48]);
});
