// (0.6.527) Objets 3D, lot 2: an object in 3D (a GLB, runner/pipelines/trellis.py) is a take as an image is: its
// folder, its type, its sheet in its file, its picture wherever a take is shown small, its deletion, its download.
// Every object here is a small GLB written by the test itself (a tetrahedron coloured by vertex).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { OUTPUT_FOLDERS, outputFolder } from '../lib/output-names.mjs';
import { generatedFile, objectPicture } from '../lib/generated-media.mjs';
import { Gallery } from '../lib/gallery.mjs';
import { describe as sheetOf, readFileInfo, stamp, stampRecord } from '../lib/media-info.mjs';
import { moveManifests } from '../lib/output-manifests.mjs';
import { bytesInfo, kindOf } from '../public/media-info.mjs';
import { createApplication } from '../server.mjs';

/** A GLB as runner/objects/glb.py writes one: POSITION, NORMAL, COLOR_0 (bytes), indices of 32 bits. */
export function glb({ extras } = {}) {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
    normals = new Float32Array([-1, -1, -1, 1, 0, 0, 0, 1, 0, 0, 0, 1].map(value => value / Math.sqrt(3))),
    colours = new Uint8Array([200, 30, 30, 255, 30, 200, 30, 255, 30, 30, 200, 255, 230, 230, 230, 255]),
    indices = new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]);
  const pieces = [positions, normals, colours, indices].map(array => Buffer.from(array.buffer));
  let offset = 0;
  const views = pieces.map((piece, index) => {
    const view = { buffer: 0, byteOffset: offset, byteLength: piece.length, target: index === 3 ? 34963 : 34962 };
    offset += piece.length;
    return view;
  });
  const gltf = {
    asset: { version: '2.0', generator: 'Moodix' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3, mode: 4 }] }],
    buffers: [{ byteLength: offset }],
    bufferViews: views,
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 1] },
      { bufferView: 1, componentType: 5126, count: 4, type: 'VEC3' },
      { bufferView: 2, componentType: 5121, normalized: true, count: 4, type: 'VEC4' },
      { bufferView: 3, componentType: 5125, count: 12, type: 'SCALAR' },
    ],
    ...(extras ? { extras } : {}),
  };
  let text = Buffer.from(JSON.stringify(gltf));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const binary = Buffer.concat(pieces),
    head = Buffer.alloc(12),
    chunk = (length, type) => {
      const bytes = Buffer.alloc(8);
      bytes.writeUInt32LE(length, 0);
      bytes.writeUInt32LE(type, 4);
      return bytes;
    };
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + 8 + text.length + 8 + binary.length, 8);
  return Buffer.concat([head, chunk(text.length, 0x4e4f534a), text, chunk(binary.length, 0x004e4942), binary]);
}
/** The JSON and the binary chunk of a GLB, checked as glTF says. */
export function chunks(bytes) {
  assert.equal(bytes.readUInt32LE(0), 0x46546c67);
  assert.equal(bytes.readUInt32LE(4), 2);
  assert.equal(bytes.readUInt32LE(8), bytes.length, 'the length its header says');
  const length = bytes.readUInt32LE(12);
  assert.equal(bytes.readUInt32LE(16), 0x4e4f534a);
  assert.equal(length % 4, 0);
  const binary = 20 + length;
  assert.equal(binary % 4, 0);
  assert.equal(bytes.readUInt32LE(binary + 4), 0x004e4942);
  return {
    gltf: JSON.parse(bytes.subarray(20, 20 + length).toString('utf8')),
    binary: bytes.subarray(binary + 8, binary + 8 + bytes.readUInt32LE(binary)),
  };
}
// A picture of the object, as the engine writes it beside its GLB (runner/objects/thumbnail.py).
export const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6rLkAAAAASUVORK5CYII=',
  'base64',
);
const NAME = '2026-12-01_09-15-00_trellis_a3f9';
export const OBJECT = { filename: NAME + '.glb', subfolder: 'objet', type: 'output' };
export const objectRecord = (overrides = {}) => ({
  id: randomUUID(),
  conversationId: randomUUID(),
  provider: 'native',
  mediaType: 'object',
  workflowId: 'trellis-object',
  workflowName: 'TRELLIS',
  // TRELLIS reads no prompt: a take keeps one all the same (lib/gallery.mjs), as the window of capture 2a shows it.
  prompt: 'Un champignon rouge à pois blancs, fond gris uni',
  parameters: {
    seed: 1,
    detail: 'normal',
    references: [{ role: 'source_image', output_id: randomUUID(), output_index: 0, input: 'source' }],
    generation_time: { total_ms: 15000 },
    workflow_digest: 'abc',
  },
  createdAt: '2026-12-01T08:15:00.000Z',
  outputs: [{ source: OBJECT, take: 4 }],
  ...overrides,
});
async function folder(t, prefix = 'moodix-objets-') {
  const path = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}
/** A folder of outputs with one object in `objet` and its picture beside it. */
async function outputs(root) {
  const output = join(root, 'output');
  await mkdir(join(output, 'objet'), { recursive: true });
  await writeFile(join(output, 'objet', OBJECT.filename), glb());
  await writeFile(join(output, 'objet', NAME + '.png'), png);
  return output;
}

test('(0.6.527) an object has its folder, « objet », among the folders a take may name', () => {
  assert.deepEqual(OUTPUT_FOLDERS, { image: 'image', video: 'video', audio: 'son', object: 'objet' });
  assert.equal(outputFolder('objet'), true);
  for (const value of ['objets', 'Objet', 'objet/..', 'object', '3d']) assert.equal(outputFolder(value), false, value);
});

test('(0.6.527) the file of an object is a GLB of its own type; its picture is the PNG of the same name', async t => {
  const output = await outputs(await folder(t));
  const found = await generatedFile(output, OBJECT);
  assert.equal(found.mime, 'model/gltf-binary');
  assert.deepEqual(objectPicture(OBJECT), { ...OBJECT, filename: NAME + '.png' });
  assert.equal((await generatedFile(output, objectPicture(OBJECT))).mime, 'image/png');
  // Only a GLB has a picture beside it.
  for (const other of [{ ...OBJECT, filename: NAME + '.png' }, { ...OBJECT, filename: 'a.glb.png' }, null, {}])
    assert.equal(objectPicture(other), null, JSON.stringify(other));
});

test('(0.6.527) the gallery keeps a take of an object; a kind it does not know is still refused', async t => {
  const root = await folder(t),
    historyDir = join(root, 'history'),
    made = objectRecord();
  await new Gallery({ historyDir }).put(made, { persist: true });
  const again = await new Gallery({ historyDir }).get(made.conversationId, made.id);
  assert.equal(again.mediaType, 'object');
  assert.deepEqual(again.outputs[0], { source: OBJECT, take: 4 });
  for (const mediaType of ['objet', '3d', 'model', 'Object'])
    await assert.rejects(new Gallery({ historyDir }).put(objectRecord({ mediaType })), /Type de média invalide/);
});

test('(0.6.527) the sheet of an object is in its GLB (`extras.moodix`), never a path; its mesh stays', async t => {
  const root = await folder(t),
    output = await outputs(root),
    path = join(output, 'objet', OBJECT.filename),
    before = chunks(await readFile(path)),
    made = objectRecord();
  assert.equal(kindOf(await readFile(path)), 'glb');
  assert.equal(await readFileInfo(path), null, 'none before');
  assert.deepEqual(await stampRecord(output, made, { version: '0.6.527' }), [OBJECT.filename]);
  const bytes = await readFile(path),
    after = chunks(bytes),
    info = await readFileInfo(path);
  assert.deepEqual(info, sheetOf(made, 0, { version: '0.6.527' }));
  assert.deepEqual([info.mediaType, info.take], ['object', 4]);
  assert.deepEqual([info.parameters.detail, info.parameters.seed], ['normal', 1]);
  // What made it, never what is this computer's own: its time, its digest, where its inputs are.
  assert.equal('generation_time' in info.parameters, false);
  assert.equal('workflow_digest' in info.parameters, false);
  assert.doesNotMatch(JSON.stringify(info), /[A-Za-z]:\\|\/Users\/|\\\\/);
  // The page reads it from the bytes alone, as a file dropped on the Studio.
  assert.deepEqual(await bytesInfo(new Uint8Array(bytes)), info);
  // Everything else as it was: the mesh byte for byte, every key of its JSON.
  assert.deepEqual(after.binary, before.binary);
  const { extras, ...rest } = after.gltf;
  assert.deepEqual(rest, before.gltf);
  assert.deepEqual(Object.keys(extras), ['moodix']);
  // Written again (its take numbered again): one sheet, the new one; what another program put in `extras` stays.
  await writeFile(path, glb({ extras: { auteur: 'quelqu’un' } }));
  assert.equal(await stamp(path, { ...info, take: 9 }), true);
  assert.equal(await stamp(path, { ...info, take: 12 }), true);
  const twice = chunks(await readFile(path));
  assert.deepEqual(twice.gltf.extras, { auteur: 'quelqu’un', moodix: { ...info, take: 12 } });
  assert.deepEqual(twice.binary, before.binary);
  assert.deepEqual(await readdir(join(output, 'objet')), [OBJECT.filename, NAME + '.png'].sort(), 'nothing left');
});

test('(0.6.527) a GLB that is not formed as glTF says is left as it is, with no sheet', async t => {
  const root = await folder(t),
    good = glb(),
    broken = {
      short: good.subarray(0, good.length - 4),
      length: Buffer.concat([good.subarray(0, 8), Buffer.from([1, 0, 0, 0]), good.subarray(12)]),
      version: Buffer.concat([good.subarray(0, 4), Buffer.from([1, 0, 0, 0]), good.subarray(8)]),
      json: (() => {
        const bytes = Buffer.from(good);
        bytes.write('{{{{', 20);
        return bytes;
      })(),
      binaryFirst: (() => {
        const bytes = Buffer.from(good);
        bytes.writeUInt32LE(0x004e4942, 16);
        return bytes;
      })(),
    };
  for (const [name, bytes] of Object.entries(broken)) {
    const path = join(root, name + '.glb');
    await writeFile(path, bytes);
    assert.equal(await stamp(path, { moodix: 1, id: 'x' }), false, name);
    assert.deepEqual(await readFile(path), bytes, name);
    assert.equal(await readFileInfo(path), null, name);
  }
  // A sheet that is not Moodix's (no `moodix: 1`) is not read as one.
  const other = join(root, 'other.glb');
  await writeFile(other, glb({ extras: { moodix: { id: 'x' } } }));
  assert.equal(await readFileInfo(other), null);
});

test('(0.6.527) a stopped object leaves no half-written GLB; its manifest moves as the others do', async t => {
  const { leftTemporaries } = await import('../lib/generation-service.mjs');
  const root = await folder(t);
  for (const file of [NAME + '.glb.tmp', NAME + '.png.tmp', 'autre.glb.tmp']) await writeFile(join(root, file), 'x');
  await leftTemporaries(root, NAME);
  assert.deepEqual(await readdir(root), ['autre.glb.tmp']);
  // A manifest an earlier version left beside its creation (none was ever made so: what moveManifests does).
  const manifests = join(root, 'manifests');
  await writeFile(join(root, 'vieux.glb'), glb());
  await writeFile(join(root, 'vieux.json'), JSON.stringify({ jobId: 'x', outputs: [], metadata: {} }));
  assert.equal(await moveManifests(root, manifests), 1);
  assert.deepEqual(await readdir(manifests), ['vieux.json']);
});

/** The application on a data folder of its own, with one object take in a saved conversation. */
async function application(t) {
  const data = await folder(t, 'moodix-objets-app-'),
    output = await outputs(data),
    made = objectRecord(),
    image = {
      ...objectRecord({ conversationId: made.conversationId, mediaType: undefined, workflowName: 'Krea 2' }),
      outputs: [{ source: { filename: 'image.png', subfolder: 'image', type: 'output' }, take: 1 }],
    };
  delete image.mediaType;
  await mkdir(join(output, 'image'));
  await writeFile(join(output, 'image', 'image.png'), png);
  const gallery = new Gallery({ historyDir: join(data, 'history') });
  for (const run of [image, made]) await gallery.put(run, { persist: true });
  const app = await createApplication({ port: 0, dataDir: data });
  t.after(() => app.close());
  const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json();
  const auth = { Authorization: 'Bearer ' + token },
    call = (path, body) =>
      fetch(app.url + '/api/' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
  const list = async () => (await call('gallery/' + made.conversationId + '?images=0')).json();
  return { app, data, output, made, image, call, list, auth };
}

test('(0.6.527) the application lists an object with its GLB and its picture, each served with its type', async t => {
  const { app, made, image, list, auth } = await application(t);
  const listed = await list();
  const object = listed.runs.find(run => run.id === made.id),
    [view] = object.outputs;
  assert.equal(object.mediaType, 'object');
  assert.match(view.originalUrl, /^\/media\/generated\//);
  assert.match(view.pictureUrl, /^\/media\/pictures\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/0\?key=[0-9a-f]{64}$/);
  // Its picture is its small picture too, until the page keeps one: no page makes one of the GLB.
  assert.equal(view.thumbUrl, view.pictureUrl);
  // No film: it never goes on the timeline of the Bobine.
  assert.equal(view.filmUrl, undefined);
  const file = await fetch(app.url + view.originalUrl);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'model/gltf-binary');
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), glb());
  // As « Télécharger » of its window and the page ask it.
  const direct = await fetch(`${app.url}/api/gallery/${made.conversationId}/${made.id}/0`, { headers: auth });
  assert.equal(direct.headers.get('content-type'), 'model/gltf-binary');
  const picture = await fetch(app.url + view.pictureUrl);
  assert.equal(picture.status, 200);
  assert.equal(picture.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await picture.arrayBuffer()), png);
  // The key of one take opens no other, and a take that is no object has no picture of this kind.
  const otherKey = view.pictureUrl.replace(made.id, image.id);
  assert.equal((await fetch(app.url + otherKey)).status, 401);
  assert.equal((await fetch(app.url + view.pictureUrl.replace(/key=.*/, 'key=' + '0'.repeat(64)))).status, 401);
  const imageView = listed.runs.find(run => run.id === image.id).outputs[0];
  assert.equal(imageView.pictureUrl, undefined);
  assert.notEqual(imageView.thumbUrl, view.pictureUrl);
});

test('(0.6.527) the cover of a conversation whose last take is an object is its picture, never its GLB', async t => {
  const { made, call, app } = await application(t);
  // (No call makes an object yet: the cover reads only the take a result names.)
  const asked = { id: 'call_objet', type: 'function', function: { name: 'create_image', arguments: '{}' } },
    messages = [
      { role: 'user', content: 'Un champignon en 3D' },
      { role: 'assistant', content: '', tool_calls: [asked] },
      { role: 'tool', tool_call_id: 'call_objet', content: JSON.stringify({ run_id: made.id }) },
    ];
  const saved = await call('history/save', { id: made.conversationId, messages });
  assert.equal(saved.status, 200, await saved.clone().text());
  const item = (await (await call('history')).json()).conversations.find(entry => entry.id === made.conversationId),
    cover = await fetch(app.url + item.previewUrl);
  assert.equal(cover.status, 200);
  assert.equal(cover.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await cover.arrayBuffer()), png);
});

test('(0.6.527) an object removed leaves the Studio and the Archives; its files stay on the disk', async t => {
  const { app, made, call, list, output } = await application(t);
  const picture = (await list()).runs.find(run => run.id === made.id).outputs[0].pictureUrl;
  assert.equal((await call('studio/delete', { conversationId: made.conversationId, id: made.id })).status, 200);
  assert.equal((await list()).runs.some(run => run.id === made.id), false);
  assert.equal((await fetch(app.url + picture)).status, 404);
  assert.deepEqual(await readdir(join(output, 'objet')), [OBJECT.filename, NAME + '.png'].sort());
  assert.deepEqual(await readFile(join(output, 'objet', OBJECT.filename)), glb());
});
