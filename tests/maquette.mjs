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

test('(0.6.548) why a video does not follow the relief of its image: the model, a new video, the start image, what Moodix lacks, the camera', () => {
  const ltx = { name: 'LTX 2.5', family: 'ltx25' },
    ready = { workflow: ltx, start: { source: { resource: 'r' } }, ball: {} },
    none = { lora: '', depth: '' };
  const wan = { name: 'Wan 2.2', family: 'wan22' };
  assert.equal(maquetteReason({ ...ready, workflow: wan }, none), PAGE_SAID.model('Wan 2.2'));
  assert.equal(PAGE_SAID.model('Wan 2.2'), 'Wan 2.2 ne suit pas le relief d’une image : LTX 2.5 le fait.');
  assert.equal(maquetteReason({ ...ready, other: true }, none), PAGE_SAID.other);
  // (0.6.558, relecture B6) Under a proposal of Moodix AI, made without a guide: greyed, said in its bubble.
  assert.equal(maquetteReason({ ...ready, proposed: true }, none), PAGE_SAID.proposed);
  assert.equal(PAGE_SAID.proposed, 'La vidéo proposée par Moodix AI suit les mots de la caméra, pas son trajet exact.');
  assert.equal(
    maquetteReason({ ...ready, start: null }, none),
    'Il faut une image de début : Moodix en tire le relief.',
  );
  assert.equal(maquetteReason(ready, { lora: 'Il manque le LoRA.', depth: '' }), 'Il manque le LoRA.');
  assert.equal(maquetteReason(ready, { lora: '', depth: 'Il manque la profondeur.' }), 'Il manque la profondeur.');
  assert.equal(maquetteReason({ ...ready, ball: null }, none), PAGE_SAID.noCamera);
  assert.equal(maquetteReason(ready, none, { error: 'La scène a échoué.' }), 'La scène a échoué.');
  assert.equal(maquetteReason(ready, none), '');
});

test('(22/12) le relief dit au plateau s’il guide la vidéo, et le guide rend sa mémoire', async t => {
  const { createMaquette } = await import('../public/maquette.mjs'),
    avant = globalThis.document;
  globalThis.document = {};
  t.after(() => (globalThis.document = avant));
  const width = 64,
    height = 32,
    info = { width, height, fov: 40, distance: 4, subject: [0, 0, -4] },
    demandes = [],
    manque = { lora: '', depth: '' };
  const api = async (route, corps, options) => {
    demandes.push([route, corps, options]);
    return {
      json: async () => ({ 'studio/maquette': manque, 'studio/scene': { key: 'k', width, height, info }, 'studio/guide': { parti: true } })[route],
      arrayBuffer: async () => new ArrayBuffer(4 * width * height),
    };
  };
  const ctx = {
    mode: 'video',
    workflow: { name: 'LTX 2.5', family: 'ltx25' },
    start: { source: { resource: 'r' } },
    ball: { start: { azimuth: 0, elevation: 0, distance: 1 }, end: { azimuth: 20, elevation: 0, distance: 1 } },
    size: { width: 768, height: 448 },
    seconds: 5,
  };
  const mondes = [],
    draw = async () => {
      const fait = { canvas: { toBlob: rendre => rendre(new Blob(['png'])) }, rendus: 0, draw() {}, dispose: () => fait.rendus++ };
      mondes.push(fait);
      return fait;
    };
  let dits = 0;
  const maquette = createMaquette({ api, context: () => ctx, onChange: () => dits++, draw, canDraw: () => true }),
    tick = () => new Promise(fini => setTimeout(fini, 5));
  // En attente de ce qui manque : le plateau montre déjà tous les mouvements, la vidéo ne partirait pas encore guidée.
  assert.deepEqual([maquette.relief().guide, maquette.lit()], [true, null]);
  await tick();
  // La caméra éteinte : le relief se prépare quand même, dès que l’image est là.
  ctx.ball = null;
  assert.equal(maquette.relief().preparing, true);
  await tick();
  const pret = maquette.relief();
  assert.deepEqual([pret.guide, pret.preparing, pret.lacking, pret.data.info, pret.data.depths.length], [true, false, '', info, width * height]);
  assert.ok(pret.key && dits >= 2);
  assert.equal(maquette.lit(), null);
  ctx.ball = { end: { azimuth: 20, elevation: 0, distance: 1 } };
  assert.deepEqual(maquette.lit(), { source: ctx.start.source, ball: ctx.ball, conversationId: '' });
  // Le guide : une image par instant, et la mémoire de la carte rendue.
  await maquette.guide({ requestId: 'q', plan: { parameters: { width: 768, height: 448, frames: 9 } } }, maquette.lit());
  assert.deepEqual([demandes.at(-1)[0], demandes.at(-1)[2].headers['X-Request-Id'], mondes.length, mondes[0].rendus], ['studio/guide', 'q', 1, 1]);
  // Un autre modèle, une proposition, une suite : pas de guide, et rien à en dire sur le plateau.
  for (const autre of [{ workflow: { name: 'Wan 2.2', family: 'wan22' } }, { other: true }, { proposed: true }, { start: null }]) {
    const dit = maquette.relief({ ...ctx, ...autre });
    assert.deepEqual([dit.guide, dit.lacking], [false, '']);
  }
  // Un fichier qui manque : dit.
  manque.lora = 'Il manque le LoRA.';
  const sans = createMaquette({ api, context: () => ctx, draw, canDraw: () => true });
  sans.relief();
  await tick();
  assert.deepEqual([sans.relief().guide, sans.relief().lacking], [false, 'Il manque le LoRA.']);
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
