/** Ce que l'écran dit de la caméra, ce que le guide montre et ce que le modèle reçoit ne font qu'un (22/12). */
import assert from 'node:assert/strict';
import test from 'node:test';
import { ballOf, ballPlayed, gestureAmount, gestureMove } from '../public/camera-gesture.mjs';
import { cameraOf, cameraSpeedOver } from '../public/camera.mjs';
import { capacites, tirer } from '../public/camera/geste.mjs';
import { maquetteReason, posesOf } from '../public/maquette.mjs';

const info = { fov: 40, distance: 4, subject: [0, 0, -4] };
const fin = boule => posesOf(ballPlayed(boule), info, 121).at(-1);

test('« Zoom » allumé seul : le guide zoome, comme le nom le dit', () => {
  assert.equal(gestureMove({ effect: 'zoom' }).move, 'zoom_in');
  assert.ok(fin({ effect: 'zoom' }).fov < 30);
});

test('« Fixe » : le guide ne bouge pas du tout', () => {
  const boule = { end: { azimuth: 5, elevation: 3, distance: 1.05 }, aim: { x: 4, y: 3 }, shift: { x: 5, y: 3 } };
  assert.equal(gestureMove(boule).move, 'static');
  assert.ok(Math.hypot(...fin(boule).position) < 1e-9);
});

test('un geste franc reste tel quel', () => {
  for (const boule of [
    { end: { azimuth: 45, elevation: 20, distance: 0.6 }, aim: { x: 20, y: -10 }, shift: { x: 30, y: 10 } },
    { effect: 'zoom', end: { distance: 1.5 } },
    { effect: 'handheld', aim: { x: 30, y: 0 } },
  ])
    assert.deepEqual(ballPlayed(boule), ballOf(boule));
});

test('suivre le sujet, ou des images de sujets : pas de guide, les mots partent', () => {
  const contexte = { workflow: { family: 'ltx25', name: 'LTX 2.5' }, start: {}, ball: {} },
    rien = { lora: '', depth: '' };
  assert.equal(maquetteReason(contexte, rien), '');
  assert.ok(maquetteReason({ ...contexte, ball: { effect: 'follow' } }, rien));
  assert.ok(maquetteReason({ ...contexte, subjects: true }, rien));
});

test('« À l’épaule » part de l’image, et tremble pareil à toute durée', () => {
  const poses = images => posesOf({ effect: 'handheld' }, info, images),
    [{ position, target }] = poses(121);
  assert.ok(Math.hypot(...position, target[0], target[1]) < 1e-9);
  poses(49)[30].position.forEach((v, i) => assert.ok(Math.abs(v - poses(241)[30].position[i]) < 1e-9));
});

test('une vidéo tirée derrière le sujet ne repart pas de l’autre côté ; une image en fait le tour', () => {
  const loin = peut => tirer({ start: { azimuth: 0 }, end: { azimuth: 170 } }, 'tour', 400, 0, peut).end.azimuth;
  assert.equal(loin(capacites({ cas: 'video', guide: true })), 180);
  assert.ok(tirer({ start: { azimuth: 170 }, end: { azimuth: 170 } }, 'tour', 60, 0, capacites({ cas: 'image' })).start.azimuth < 0);
});

test('Wan 2.2 Caméra : le mouvement réglé, entier, à toute durée', () => {
  assert.equal(cameraSpeedOver(1, 81), 1);
  assert.equal(cameraSpeedOver(1, 33), 2.45);
  assert.equal(cameraSpeedOver(1.5, 81), 1.5);
  assert.equal(cameraSpeedOver(2, 33), 4, 'jamais plus de quatre fois');
  assert.equal(gestureAmount({ end: { azimuth: 45 } }), 1.5);
  assert.deepEqual(cameraOf({ camera: 'orbit_left', camera_speed: 2.45, frames: 33 }), { move: 'orbit_left', speed: 'normal' });
});
