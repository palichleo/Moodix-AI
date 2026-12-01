import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Maquette, MAQUETTE_SAID, findBySize, findDepth, readFrames, sourceRef } from '../lib/maquette.mjs';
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

// (0.6.548 to 0.6.550) The grey maquette of a video of LTX 2.5 in the Studio: the server's part (the scene of an image,
// the guide written from the frames of the page, the LoRA found by its size) and what the page works out alone (the
// path of the camera, why the cube is greyed, the warnings of lot 6).
const folder = async t => {
  const made = await mkdtemp(join(tmpdir(), 'maquette-'));
  t.after(() => rm(made, { recursive: true, force: true }));
  return made;
};
/** A PNG as readFrames reads it: its signature, its header chunk with its size (the rest is not read). */
const png = (width, height) => {
  const bytes = Buffer.alloc(45);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
};
const body = frames =>
  Buffer.concat(
    frames.flatMap(frame => {
      const length = Buffer.alloc(4);
      length.writeUInt32BE(frame.length);
      return [length, frame];
    }),
  );

test('(0.6.549) the frames of a guide: each its length and a PNG, all of one size, refused otherwise', () => {
  const read = readFrames(body([png(960, 544), png(960, 544), png(960, 544)]));
  assert.deepEqual([read.frames.length, read.width, read.height], [3, 960, 544]);
  for (const wrong of [
    body([png(960, 544)]),
    body([png(960, 544), png(960, 512)]),
    body([png(32, 32), png(32, 32)]),
    Buffer.concat([body([png(960, 544), png(960, 544)]), Buffer.from([0, 0])]),
    body([png(960, 544), Buffer.from('not a picture at all, nor a header')]),
    Buffer.alloc(0),
  ])
    assert.throws(() => readFrames(wrong), { message: MAQUETTE_SAID.frames });
});

test('(0.6.549) the page sends the frames as the server reads them', async () => {
  const sent = Buffer.from(await framesBody([new Uint8Array(png(64, 64)), new Uint8Array(png(64, 64))]).arrayBuffer());
  assert.deepEqual(readFrames(sent).frames.length, 2);
});

test('(0.6.548) the LoRA is found by its size two folders deep, under any name; the depth model too', async t => {
  const root = await folder(t),
    first = join(root, 'loras'),
    other = join(root, 'other');
  await mkdir(join(first, 'ltx', 'ic'), { recursive: true });
  await mkdir(join(first, 'a', 'b', 'c'), { recursive: true });
  await mkdir(other, { recursive: true });
  await writeFile(join(first, 'style.safetensors'), 'xx');
  await writeFile(join(first, 'a', 'b', 'c', 'deep.safetensors'), 'layout');
  assert.equal(await findBySize([first, other], 6), null, 'three levels down: not read');
  await writeFile(join(other, 'renamed.SAFETENSORS'), 'layout');
  assert.equal(await findBySize([first, other], 6), join(other, 'renamed.SAFETENSORS'));
  await writeFile(join(first, 'ltx', 'ic', 'layout.safetensors'), 'layout');
  assert.equal(await findBySize([first, other], 6), join(first, 'ltx', 'ic', 'layout.safetensors'), 'the first folder');
  await writeFile(join(first, 'layout.bin'), 'layout');
  assert.equal(await findBySize([join(root, 'nowhere')], 6), null);

  const depth = join(root, '3d', 'depth-anything-v2-small');
  await mkdir(depth, { recursive: true });
  await writeFile(join(depth, 'config.json'), '{}');
  await writeFile(join(depth, 'preprocessor_config.json'), '{}');
  assert.equal(await findDepth([join(root, '3d')]), null, 'a file missing');
  await writeFile(join(depth, 'model.safetensors'), 'x');
  assert.equal(await findDepth([join(root, 'none'), join(root, '3d')]), depth);
});

test('(0.6.548) a source of the Studio as the runtime reads its original file', () => {
  assert.deepEqual(sourceRef({ resource: 'r' }), { resource_id: 'r' });
  assert.deepEqual(sourceRef({ output: 'o', index: 1, conversation: 'c' }), {
    output_id: 'o',
    output_index: 1,
    output_conversation: 'c',
  });
  assert.deepEqual(sourceRef({ output: 'o' }), { output_id: 'o' });
  assert.throws(() => sourceRef({ attachment: 'a' }), { message: 'Image de début invalide.' });
});

/** The service with an engine in memory: its folders, make_scene and the guide's ffmpeg. */
function service(root, { depth = true, ready = true } = {}) {
  const calls = [];
  const generation = {
    foldersOf: () => [join(root, 'loras')],
    foldersNamed: () => [join(root, '3d')],
    makeScene: async params => {
      calls.push(['scene', params]);
      if (!ready) throw Object.assign(new Error('pas prêt'), { status: 503 });
      const key = 'a'.repeat(64);
      return { scene: join(root, 'scenes', key, 'scene.f32'), info: { width: params.width, height: params.height } };
    },
    encodeGuide: async (frames, output) => {
      calls.push(['guide', (await readdir(frames)).sort(), output]);
      await writeFile(output, 'mp4');
    },
  };
  const maquette = new Maquette({
    generation,
    dataDir: root,
    original: async () => ({
      mime: 'image/png',
      handle: { readFile: async () => Buffer.from('image'), close: async () => {} },
    }),
  });
  return { maquette, calls, depth };
}

test('(0.6.548) the scene of a start image: a copy of its original, the engine asked, its depths found', async t => {
  const root = await folder(t),
    { maquette, calls } = service(root);
  await assert.rejects(maquette.scene({ source: { resource: 'r' }, width: 960, height: 544 }), {
    status: 409,
    message: MAQUETTE_SAID.depth(join(root, '3d')),
  });
  const depth = join(root, '3d', 'depth-anything-v2-small');
  await mkdir(depth, { recursive: true });
  for (const name of ['config.json', 'preprocessor_config.json', 'model.safetensors'])
    await writeFile(join(depth, name), 'x');
  for (const [width, height] of [
    [960, 540],
    [32, 64],
    [960.5, 544],
  ])
    await assert.rejects(maquette.scene({ source: { resource: 'r' }, width, height }), {
      message: 'Taille de maquette invalide.',
    });
  const made = await maquette.scene({ source: { resource: 'r' }, conversationId: 'c', width: 960, height: 544 });
  assert.deepEqual([made.key, made.width, made.height], ['a'.repeat(64), 960, 544]);
  const [[, asked]] = calls;
  assert.deepEqual([asked.width, asked.height, asked.depth], [960, 544, depth]);
  assert.match(asked.image, /runner-input[\\/]maquette[\\/][0-9a-f]{64}\.png$/);
  assert.ok((await stat(asked.image)).isFile());
  assert.equal(maquette.depths(made.key), join(root, 'generation-cache', 'scenes', made.key, 'scene.f32'));
  assert.throws(() => maquette.depths('../../secret'), { status: 404 });
  // The engine not ready: said in words (503), the page asks again later.
  const off = service(root, { ready: false });
  await assert.rejects(off.maquette.scene({ source: { resource: 'r' }, width: 960, height: 544 }), {
    status: 503,
    message: MAQUETTE_SAID.engine,
  });
});

test('(0.6.549) the guide: its frames written one by one, made a video by the engine, the folder gone', async t => {
  const root = await folder(t),
    { maquette, calls } = service(root);
  const guide = await maquette.guide(body([png(960, 544), png(960, 544), png(960, 544)]));
  assert.deepEqual([guide.width, guide.height, guide.frames], [960, 544, 3]);
  assert.match(guide.path, /runner-input[\\/]maquette[\\/]guides[\\/][0-9a-f-]{36}\.mp4$/);
  assert.deepEqual(calls.at(-1).slice(0, 2), ['guide', ['0000.png', '0001.png', '0002.png']]);
  assert.deepEqual(await readdir(join(root, 'runner-input', 'maquette', 'guides')), [guide.path.split(/[\\/]/).at(-1)]);
  await assert.rejects(maquette.guide(body([png(960, 544)])), { message: MAQUETTE_SAID.frames });
});

test('(0.6.548) what the cube lacks: the LoRA, the depth model, each with where to put it', async t => {
  const root = await folder(t),
    { maquette } = service(root),
    lacking = await maquette.status();
  assert.equal(lacking.lora, MAQUETTE_SAID.lora(join(root, 'loras')));
  assert.equal(lacking.depth, MAQUETTE_SAID.depth(join(root, '3d')));
  assert.match(lacking.lora, /^Il manque le LoRA « Layout to Render » de LTX 2\.5 .*: posez son fichier dans /);
});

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
  const cube = () => maquette.views().children.find(tab => tab.dataset.maquette === 'cube');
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
  maquette.views().children.find(tab => tab.dataset.maquette !== 'cube').onclick();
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
