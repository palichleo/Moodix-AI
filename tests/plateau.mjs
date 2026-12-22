/** Le plateau de la caméra (public/camera/) : ce que la main fait, ce que le modèle permet, le chemin montré. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { ballFor, gestureMove } from '../public/camera-gesture.mjs';
import { CAMERA_MOVES } from '../public/camera.mjs';
import { derriere, solDe } from '../public/camera/decor.mjs';
import {
  allure, approcher, axeDe, basculerEffet, capacites, combienPres, faconDe, nommer, noteDe, placer, poseA, poser, refus, tirer,
} from '../public/camera/geste.mjs';
import { posesOf } from '../public/maquette.mjs';

const WAN = { moves: CAMERA_MOVES.map(({ id }) => id).filter(id => !/zoom|handheld|follow/.test(id)), speed: true },
  guide = capacites({ camera: true, guide: true, modele: 'LTX 2.5' }),
  mots = capacites({ camera: true, modele: 'LTX 2.5' }),
  wan = capacites({ camera: WAN, modele: 'Wan 2.2 Caméra' }),
  image = capacites({ cas: 'image' }),
  prise = capacites({ cas: 'prise' });
const tire = (boule, facon, dx, dy, peut) => poser(tirer(boule, facon, dx, dy, peut, { axe: axeDe(dx, dy, peut) }), peut);

test('le retour montre exactement le trajet du guide que le modèle reçoit', () => {
  const boule = { end: { azimuth: 45, elevation: 10, distance: 0.7 }, aim: { x: 12, y: -6 }, shift: { x: 8, y: 9 }, effect: 'handheld' },
    images = 49,
    poses = posesOf(boule, { distance: 4, fov: 38 }, images);
  for (const i of [0, 7, 24, 48]) {
    const { o, d, fov } = poseA(boule, i / (images - 1), { fov: 38, duree: (images - 1) / 24, allure: allure(boule, guide, images) }),
      { position, target } = poses[i],
      long = Math.hypot(...target.map((v, k) => v - position[k]));
    for (let k = 0; k < 3; k++) {
      assert.ok(Math.abs(o[k] - position[k] / 4) < 1e-9, `image ${i}, sa place`);
      assert.ok(Math.abs(d[k] - (target[k] - position[k]) / long) < 1e-9, `image ${i}, où elle regarde`);
    }
    assert.equal(fov, 38);
  }
});

test('guidée par le relief, tout se combine ; ailleurs, le nouveau mouvement remplace l’ancien', () => {
  let boule = tire(null, 'pied', 160, -100, guide);
  boule = tire(boule, 'rails', -150, 0, guide);
  assert.ok(boule.aim.x > 20 && boule.aim.y > 10 && boule.shift.x < -20);
  assert.equal(nommer(boule, guide).suite, ' + 2 mouvements');
  assert.equal(noteDe(guide, allure(boule, guide)), '');
  for (const peut of [mots, wan]) {
    boule = tire(null, 'pied', 160, 0, peut);
    boule = tire(boule, 'pied', 0, -160, peut);
    assert.deepEqual([boule.aim.x, boule.aim.y > 20], [0, true], 'de côté puis vers le haut : le dernier reste');
    boule = tire(boule, 'rails', -160, 20, peut);
    assert.deepEqual([boule.aim, boule.shift.y, boule.shift.x < -20], [{ x: 0, y: 0 }, 0, true]);
    boule = approcher(boule, 0.6, 'rails', peut);
    assert.deepEqual([boule.shift.x, gestureMove(boule).move, gestureMove(boule).lost], [0, 'dolly_in', []]);
    assert.match(noteDe(peut, allure(boule, peut)), /Un seul mouvement à la fois/);
  }
  // Une main qui n'a pas encore choisi son sens ne remplace rien.
  assert.deepEqual(tire(ballFor({ move: 'pan_left', speed: 'normal' }), 'rails', 2, 2, wan).aim, { x: -30, y: 0 });
});

test('ce que le modèle ne sait pas est éteint, avec sa raison', () => {
  assert.match(mots.raisons.tour, /LTX 2\.5 avec une image de début/);
  // LTX 2.5 et son image sont là, le relief non (pas de 3D ici) : la vraie raison, jamais « prenez LTX 2.5 ».
  const sans3D = capacites({ modele: 'LTX 2.5', pourquoi: 'La 3D n’est pas disponible ici.' });
  assert.deepEqual([sans3D.tour, sans3D.raisons.tour], [false, 'Tourner autour du sujet demande le relief de l’image. La 3D n’est pas disponible ici.']);
  assert.deepEqual(tire(null, 'tour', 200, 0, mots).end, tire(null, 'pied', 0, 0, mots).end);
  assert.equal(tire(null, 'rails', 0, -200, mots).shift.y, 0, 'pas de grue par les mots');
  assert.equal(wan.raisons.tour, '');
  assert.equal(tire(null, 'tour', 100, -100, wan).end.elevation, 0, 'Wan tourne à hauteur : la grue est sur les rails');
  for (const effet of ['zoom', 'handheld', 'follow']) assert.ok(wan.raisons[effet], effet);
  assert.ok(guide.raisons.follow);
  assert.equal(basculerEffet(null, 'follow', guide).effect, null);
  assert.equal(combienPres(approcher(null, 0.5, 'pied', wan)), 0, 'Wan ne zoome pas');
  // « À l'épaule » avec un mouvement : guidée seulement.
  const avance = approcher(null, 0.6, 'rails', guide);
  assert.ok(basculerEffet(avance, 'handheld', guide).end.distance < 0.7);
  assert.equal(basculerEffet(avance, 'handheld', mots).end.distance, 1);
});

test('chaque mouvement de la liste se redit sous le même nom', () => {
  for (const { id, name } of CAMERA_MOVES) {
    const boule = poser(ballFor({ move: id, speed: 'normal' }), mots),
      { nom } = nommer(boule, mots);
    assert.equal(nom, id === 'static' ? 'Plan fixe' : name);
    assert.equal(gestureMove(boule).move, id);
  }
  assert.deepEqual(nommer(ballFor({ move: 'orbit_left', speed: 'slow' }), guide), { nom: 'Orbite gauche', suite: ', lente', tout: 'Orbite gauche, lente' });
  assert.equal(nommer(tire(null, 'tour', 0, -120, guide), guide).nom, 'Plongée');
  assert.deepEqual(['pan_left', 'zoom_in', 'crane_up', 'orbit_left'].map(move => faconDe(ballFor({ move, speed: 'normal' }), guide)), ['pied', 'pied', 'rails', 'tour']);
  assert.equal(faconDe(null, guide), 'rails', 'rien de choisi : sur rails');
});

test('un petit geste revient à zéro ; une vidéo s’arrête derrière le sujet, une image en fait le tour', () => {
  assert.equal(nommer(tire(null, 'rails', 20, 3, guide), guide).nom, 'Plan fixe');
  assert.equal(poser(approcher(null, 0.05, 'pied', guide), guide).effect, null, 'un zoom de rien');
  assert.equal(tire(null, 'tour', 900, 0, guide).end.azimuth, 180);
  let boule = placer({ end: { azimuth: 180, elevation: 0, distance: 1 } });
  boule = poser(tirer(boule, 'tour', 45, 0, image, { pas: 1 }), image);
  assert.equal(nommer(boule, image).nom, '3/4 dos gauche');
  assert.deepEqual(boule.start, boule.end);
});

test('Wan 2.2 Caméra : le retour montre le chemin parcouru, et le dit quand il est coupé', () => {
  const normal = ballFor({ move: 'truck_right', speed: 'normal' }),
    fort = { shift: { x: 60, y: 0 } };
  assert.ok(allure(normal, wan, 33).part > 0.95, 'le pas s’allonge sur un plan court');
  assert.equal(allure(normal, wan, 81).doux, false);
  const { part } = allure(fort, wan, 33);
  assert.ok(part > 0.75 && part < 0.82, String(part));
  assert.match(noteDe(wan, { part }), /^Plan court : la caméra n’ira qu’à \d+ % de ce mouvement\.$/);
  const fin = poseA(fort, 1, { fov: 38, allure: { part, doux: false } }).o[0],
    voulu = poseA(fort, 1, { fov: 38 }).o[0];
  assert.ok(Math.abs(fin / voulu - part) < 1e-9);
  assert.equal(allure(fort, guide, 33).part, 1);
});

test('changer l’angle d’une prise : dans ce que le modèle sait, sinon « Créer » dit pourquoi', () => {
  assert.match(refus(placer(null), prise), /Trop près/);
  const droite = poser(tirer(placer(null), 'tour', 200, 0, prise, { pas: 1 }), prise);
  assert.deepEqual([droite.end.azimuth, refus(droite, prise)], [90, '']);
  assert.match(refus(poser(tirer(droite, 'tour', 0, -30, prise, { pas: 1 }), prise), prise), /Hors de ce que/);
  const fixe = capacites({ cas: 'prise', refilm: { distance: { min: 1, max: 1, unavailable: 'Il garde la distance.' } } });
  assert.equal(fixe.raisons.distance, 'Il garde la distance.');
  assert.equal(approcher(droite, 0.7, 'tour', fixe).end.distance, 1);
});

test('derrière ce qui est devant, le fond passe d’un bord à l’autre', () => {
  // Une rangée : le fond à 4 (rouge à gauche, bleu à droite), le sujet à 1 au milieu.
  const z = [4, 4, 4, 1, 1, 1, 4, 4, 4, 4],
    couleurs = z.flatMap((v, x) => (v === 1 ? [0, 255, 0] : x < 5 ? [255, 0, 0] : [0, 0, 255])),
    fond = derriere(z, couleurs, 10, 1);
  assert.ok([...fond.z].every(v => v === 4));
  assert.ok([...fond.couleurs].filter((_, k) => k % 3 === 1).every(v => v === 0), 'plus de vert');
  assert.ok(fond.couleurs[3 * 3] > fond.couleurs[5 * 3]);
});

test('le sol se pose sous ce qui est proche', () => {
  const width = 64, height = 36, tan = Math.tan((38 * Math.PI) / 360),
    depths = new Float32Array(width * height).fill(40);
  // Un sol plat, à 0,3 sous la caméra (le sujet est à 4).
  for (let y = 19; y < height; y++) for (let x = 0; x < width; x++) depths[y * width + x] = (0.3 * 4) / ((((y + 0.5) / height) * 2 - 1) * tan);
  const sol = solDe({ info: { width, height, distance: 4, fov: 38 }, depths });
  assert.ok(Math.abs(sol + 0.31) < 0.01, String(sol));
});

test('un angle que le modèle ne fait pas est éteint sur le plateau, avec sa raison ; une prise trop près aussi', () => {
  const pose = azimuth => ({ azimuth, elevation: 0, distance: 1 }),
    tenue = azimuth => ({ start: pose(azimuth), end: pose(azimuth) }),
    qwen = capacites({ cas: 'image', camera: 'turn', modele: 'Qwen-Image-Edit' }),
    krea = capacites({ cas: 'image', camera: 'angle', modele: 'Krea 2' }),
    prise = capacites({ cas: 'prise' });
  for (const cote of [135, 180, -135]) {
    assert.match(refus(tenue(cote), qwen), /^Qwen-Image-Edit ne passe pas derrière le sujet/);
    assert.equal(refus(tenue(cote), krea), '');
  }
  for (const cote of [0, 45, 90, -45, -90]) assert.equal(refus(tenue(cote), qwen), '');
  assert.notEqual(refus(tenue(0), prise), '');
});
