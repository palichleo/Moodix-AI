/** La planche des prises du Studio (public/studio/planche.mjs). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { ECART, aLEcran, formatDeTuile, poserLesPrises } from '../public/studio/planche.mjs';

test('chaque prise garde son format ; un son est une bande, un objet un carré, rien d’illisible', () => {
  const prise = (width, height, mediaType = 'image') => ({ mediaType, outputs: [{ width, height }] });
  assert.equal(formatDeTuile(prise(1152, 768)), 1.5);
  assert.equal(formatDeTuile(prise(768, 1344)), 768 / 1344);
  assert.deepEqual([formatDeTuile(prise(4000, 500)), formatDeTuile(prise(100, 900))], [2.6, 0.5]);
  assert.deepEqual([formatDeTuile(prise(0, 0, 'audio')), formatDeTuile(prise(0, 0, 'object'))], [2.2, 1]);
  // Sans sa taille : celle demandée, sinon l'usage de son média.
  assert.equal(formatDeTuile({ mediaType: 'video', parameters: { width: 1344, height: 768 }, outputs: [{}] }), 1.75);
  assert.deepEqual([formatDeTuile({ mediaType: 'video', outputs: [{}] }), formatDeTuile({ outputs: [] })], [16 / 9, 1]);
  // Une image d'un lot : la sienne.
  assert.equal(formatDeTuile({ outputIndex: 1, outputs: [{ width: 1, height: 1 }, { width: 3, height: 2 }] }), 1.5);
});

test('deux colonnes : la suivante sous la plus courte, dans l’ordre ; une seule dans un panneau serré', () => {
  const { colonnes, large, places, haut } = poserLesPrises([1.5, 2.5, 1, 1], 276);
  assert.deepEqual([colonnes, large], [2, 134]);
  assert.deepEqual(places.map(place => [place.x > 0 ? 2 : 1, place.y]), [[1, 0], [2, 0], [2, 54 + ECART], [1, 89 + ECART]]);
  assert.equal(haut, 89 + ECART + 134);
  const seule = poserLesPrises([1, 1], 142);
  assert.deepEqual([seule.colonnes, seule.large, seule.haut], [1, 142, 284 + ECART]);
  assert.deepEqual(poserLesPrises([], 276).haut, 0);
});

test('mille prises : seules celles de l’écran et de ses voisins sont dans la page, sans trou', () => {
  const planche = poserLesPrises(Array.from({ length: 1000 }, (_, rang) => [1, 1.5, 0.57][rang % 3]), 276);
  assert.ok(aLEcran(planche, 0, 600).length < 40);
  const milieu = aLEcran(planche, 30000, 600);
  assert.ok(milieu.length > 5 && milieu.length < 60);
  // Tout ce qui se voit vraiment y est.
  planche.places.forEach((place, rang) => {
    if (place.y + place.haut > 30000 && place.y < 30600) assert.ok(milieu.includes(rang));
  });
});
