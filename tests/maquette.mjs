import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAQUETTE_SAID as PAGE_SAID,
  framesBody,
  framesOf,
  maquetteReason,
  posesOf,
  sceneSize,
  trajectory,
  warning,
} from '../public/maquette.mjs';

test('(0.6.548) the path of the camera: from the ball, eased, around what the middle of the image shows', () => {
  const info = { fov: 38.3, distance: 4, subject: [0, 0, -4] },
    still = posesOf(null, info, 5);
  assert.equal(still.length, 5);
  for (const pose of still) {
    assert.deepEqual(pose.position.map(value => Math.round(value * 1e9) / 1e9), [0, 0, 0]);
    assert.equal(pose.fov, 38.3);
  }
  // Half a turn to the right of the subject: behind it at the end, half way at the middle.
  const orbit = posesOf(
    { start: { azimuth: 0, elevation: 0, distance: 1 }, end: { azimuth: 180, elevation: 0, distance: 1 } },
    info,
    3,
  );
  assert.ok(Math.abs(orbit[1].position[0] - 4) < 1e-9 && Math.abs(orbit[1].position[2] + 4) < 1e-9);
  assert.ok(Math.abs(orbit[2].position[2] + 8) < 1e-9);
  // A zoom narrows the field and does not move.
  const zoom = trajectory(
    {
      start: { azimuth: 0, elevation: 0, distance: 1 },
      end: { azimuth: 0, elevation: 0, distance: 0.5 },
      effect: 'zoom',
    },
    { eye: [0, 0, 0], subject: [0, 0, -4], frames: 2, fov: 40 },
  );
  assert.ok(zoom[1].fov < 40);
  assert.deepEqual(zoom[1].position.map(value => Math.round(value * 1e9) / 1e9), [0, 0, 0]);
  assert.equal(framesOf(5.04), 121);
  assert.deepEqual(sceneSize({ width: 960, height: 540 }), { width: 960, height: 544 });
});

test('(0.6.548) why the cube is greyed: the model, a new video, the start image, what Moodix lacks, the camera', () => {
  const ltx = { name: 'LTX 2.5', family: 'ltx25' },
    ready = { workflow: ltx, start: { source: { resource: 'r' } }, ball: {} },
    none = { lora: '', depth: '' };
  const wan = { name: 'Wan 2.2', family: 'wan22' };
  assert.equal(maquetteReason({ ...ready, workflow: wan }, none), PAGE_SAID.model('Wan 2.2'));
  assert.equal(PAGE_SAID.model('Wan 2.2'), 'Wan 2.2 ne suit pas une maquette : LTX 2.5 le fait.');
  assert.equal(maquetteReason({ ...ready, other: true }, none), PAGE_SAID.other);
  // (0.6.558, relecture B6) Under a proposal of Moodix AI, made without a guide: greyed, said in its bubble.
  assert.equal(maquetteReason({ ...ready, proposed: true }, none), PAGE_SAID.proposed);
  assert.equal(PAGE_SAID.proposed, 'La vidéo proposée par Moodix AI ne suit pas la maquette.');
  assert.equal(
    maquetteReason({ ...ready, start: null }, none),
    'Il faut une image de début : Moodix en tire la maquette.',
  );
  assert.equal(maquetteReason(ready, { lora: 'Il manque le LoRA.', depth: '' }), 'Il manque le LoRA.');
  assert.equal(maquetteReason(ready, { lora: '', depth: 'Il manque la profondeur.' }), 'Il manque la profondeur.');
  assert.equal(maquetteReason({ ...ready, ball: null }, none), PAGE_SAID.noCamera);
  assert.equal(maquetteReason(ready, none, { error: 'La scène a échoué.' }), 'La scène a échoué.');
  assert.equal(maquetteReason(ready, none), '');
});

test('(0.6.558) the preview of the maquette gives its memory back when its view is left', async t => {
  // (Relecture B7) Looked at, then another mode: its WebGL drawing and its shadow of 4096 stayed on the card.
  const { createMaquette } = await import('../public/maquette.mjs');
  const fake = () => {
    const made = {
      children: [],
      parentNode: null,
      isConnected: true,
      style: {},
      dataset: {},
      attributes: {},
      classList: { add() {}, remove() {} },
      setAttribute: (name, value) => (made.attributes[name] = value),
      getAttribute: name => made.attributes[name] ?? null,
      removeAttribute: name => delete made.attributes[name],
      append: (...items) => {
        for (const item of items) {
          made.children.push(item);
          item.parentNode = made;
        }
      },
      replaceChildren: (...items) => {
        made.children = [];
        made.append(...items);
      },
      contains: item => made.children.includes(item),
      remove: () => {
        if (made.parentNode) made.parentNode.children = made.parentNode.children.filter(item => item !== made);
        made.parentNode = null;
      },
      getBoundingClientRect: () => ({ width: 320 }),
    };
    return made;
  };
  const kept = { document: globalThis.document, raf: globalThis.requestAnimationFrame };
  globalThis.document = {};
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame ??= () => {};
  t.after(() => {
    globalThis.document = kept.document;
    globalThis.requestAnimationFrame = kept.raf;
  });
  const width = 64,
    height = 32,
    info = { width, height, fov: 40, distance: 4, subject: [0, 0, -4] };
  const routes = {
    'studio/maquette': { lora: '', depth: '' },
    'studio/scene': { key: 'k', width, height, info },
  };
  const api = async route => ({
    json: async () => routes[route],
    arrayBuffer: async () => new ArrayBuffer(4 * width * height),
  });
  const ctx = {
    mode: 'video',
    workflow: { name: 'LTX 2.5', family: 'ltx25' },
    start: { source: { resource: 'r' } },
    ball: { start: { azimuth: 0, elevation: 0, distance: 1 }, end: { azimuth: 20, elevation: 0, distance: 1 } },
    size: { width: 768, height: 448 },
    seconds: 5,
  };
  const worlds = [];
  const draw = async () => {
    const made = { canvas: fake(), disposed: 0, draw() {}, dispose: () => made.disposed++ };
    worlds.push(made);
    return made;
  };
  const maquette = createMaquette({ api, node: fake, icon: fake, context: () => ctx, draw, canDraw: () => true });
  const tick = () => new Promise(resolve => setTimeout(resolve, 5));
  maquette.state();
  await tick();
  maquette.state();
  await tick();
  const frame = fake();
  maquette.views();
  maquette.place(frame);
  // (0.6.893) One button: pressed, the maquette; pressed again, the image.
  const cube = () => maquette.views();
  cube().onclick();
  await tick();
  assert.equal(worlds.length, 1, 'drawn once');
  assert.equal(worlds[0].disposed, 0);
  // Another mode: given back at once.
  ctx.mode = 'image';
  maquette.place(frame);
  assert.equal(worlds[0].disposed, 1);
  // The cube chosen again in Vidéo: drawn anew.
  ctx.mode = 'video';
  maquette.place(frame);
  cube().onclick();
  await tick();
  assert.equal(worlds.length, 2);
  // The image chosen: given back too.
  cube().onclick();
  maquette.place(frame);
  assert.equal(worlds[1].disposed, 1);
});

test('(0.6.550) the warnings, never a limit: a path into the scene, a foreground very near', () => {
  // A wall at 4 in front of the camera, the whole picture.
  const width = 64,
    height = 32,
    info = { width, height, fov: 40, distance: 4, far: 48, subject: [0, 0, -4] },
    scene = { info, depths: new Float32Array(width * height).fill(4) },
    ball = end => ({ start: { azimuth: 0, elevation: 0, distance: 1 }, end: { azimuth: 0, elevation: 0, ...end } });
  assert.equal(warning(scene, posesOf(ball({ distance: 1 }), info, 25)), '');
  assert.equal(warning(scene, posesOf(ball({ distance: 2 }), info, 25)), '', 'going back');
  // Half a turn: behind the wall.
  assert.equal(warning(scene, posesOf(ball({ azimuth: 180, distance: 1 }), info, 25)), PAGE_SAID.entering);
  // A dolly in to half: 2 from the wall, not very near; to the wall itself (the ball goes to half only: the shift).
  assert.equal(warning(scene, posesOf(ball({ distance: 0.5 }), info, 25)), '');
  const near = { ...scene, depths: new Float32Array(width * height).fill(1.2) };
  assert.equal(warning(near, posesOf(ball({ distance: 0.5 }), { ...info }, 25)), PAGE_SAID.entering);
  const close = { ...scene, depths: new Float32Array(width * height).fill(2.6) };
  assert.equal(warning(close, posesOf(ball({ distance: 0.5 }), info, 25)), PAGE_SAID.near);
  assert.equal(warning(null, []), '');
});
