import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Thumbnails } from '../lib/thumbnails.mjs';
import { createApplication } from '../server.mjs';
import { Gallery } from '../lib/gallery.mjs';
import { blank, healThumbnail, thumbnailOf } from '../public/thumbnails.mjs';

const conversation = 'a1111111-1111-4111-8111-111111111111',
  other = 'b2222222-2222-4222-8222-222222222222',
  run = 'c3333333-3333-4333-8333-333333333333';
// The first bytes of a JPEG are enough for what the server checks.
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);

test('thumbnails are kept once per output, read back and forgotten with their conversation', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'atelier-thumbs-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const thumbs = await new Thumbnails(join(directory, 'thumbnails')).load();
  const key = Thumbnails.key(conversation, run, 0);
  assert.equal(thumbs.has(key), false);
  assert.equal(await thumbs.write(key, jpeg), true);
  // A creation does not change: its thumbnail is written once.
  assert.equal(await thumbs.write(key, Buffer.concat([jpeg, Buffer.alloc(8)])), false);
  assert.deepEqual(await thumbs.read(key), jpeg);
  await thumbs.write(Thumbnails.key(other, run, 2), jpeg);

  // Another start of the application finds them on the disk.
  const again = await new Thumbnails(join(directory, 'thumbnails')).load();
  assert.equal(again.has(key), true);
  assert.equal(again.has(Thumbnails.key(other, run, 2)), true);

  await again.forget(conversation);
  assert.equal(again.has(key), false);
  assert.equal(again.has(Thumbnails.key(other, run, 2)), true);
  await assert.rejects(again.read(key), /introuvable/);
  await again.forget();
  assert.deepEqual(await readdir(join(directory, 'thumbnails')), []);
});

test('only a small JPEG under a well-formed name is kept', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'atelier-thumbs-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const thumbs = await new Thumbnails(directory).load();
  const key = Thumbnails.key(conversation, run, 0);
  await assert.rejects(thumbs.write(key, Buffer.from('<svg onload=alert(1)>')), /JPEG/);
  await assert.rejects(thumbs.write(key, Buffer.concat([jpeg, Buffer.alloc(500 * 1024)])), /trop lourde/);
  assert.throws(() => Thumbnails.key('../..', run, 0), /invalide/);
  assert.throws(() => Thumbnails.key(conversation, run, '0/../x'), /invalide/);
  // A stray file in the folder is not taken for a thumbnail.
  await writeFile(join(directory, 'notes.jpg'), jpeg);
  assert.equal((await new Thumbnails(directory).load()).known.size, 0);
});

test('the page sends a thumbnail once; the gallery, the cover and the Studio then serve it', async t => {
  const data = await mkdtemp(join(tmpdir(), 'atelier-thumbs-app-'));
  const app = await createApplication({ port: 0, dataDir: data });
  t.after(async () => {
    await app.close();
    await rm(data, { recursive: true, force: true });
  });
  const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json();
  const auth = { Authorization: 'Bearer ' + token };
  const send = (headers, body = jpeg) =>
    fetch(app.url + '/api/gallery/thumbnail', {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'image/jpeg', 'X-Conversation-Id': conversation, ...headers },
      body,
    });
  // Not without the token, and not for a creation that does not exist.
  assert.equal((await fetch(app.url + '/api/gallery/thumbnail', { method: 'POST', body: jpeg })).status, 401);
  assert.equal((await send({ 'X-Run-Id': run, 'X-Output-Index': '0' })).status, 404);
  // A conversation with nothing to show has no cover: an empty answer, not an error.
  const cover = await fetch(app.url + '/media/previews/' + conversation + '?key=' + '0'.repeat(64));
  assert.equal(cover.status, 401);
  assert.equal((await readdir(data)).includes('thumbnails'), false, 'nothing was written');
});

test('a thumbnail found black is written again in its place only when asked, under a new address', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'atelier-thumbs-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const thumbs = await new Thumbnails(directory).load(),
    key = Thumbnails.key(conversation, run, 0),
    again = Buffer.concat([jpeg, Buffer.alloc(8, 2)]);
  assert.equal(thumbs.version(key), 0);
  await thumbs.write(key, jpeg);
  const first = thumbs.version(key);
  assert.ok(first > 0);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(await thumbs.write(key, again), false, 'never without asking');
  assert.equal(thumbs.version(key), first);
  assert.equal(await thumbs.write(key, again, { replace: true }), true);
  assert.deepEqual(await thumbs.read(key), again);
  assert.notEqual(thumbs.version(key), first);
  // Another start reads the same time from the disk: the address stays the same.
  assert.equal((await new Thumbnails(directory).load()).version(key), thumbs.version(key));
});

test('the server takes a thumbnail again only to replace a black one; its address then changes', async t => {
  const data = await mkdtemp(join(tmpdir(), 'atelier-thumbs-app-'));
  await new Gallery({ historyDir: join(data, 'history') }).put(
    {
      id: run,
      conversationId: conversation,
      provider: 'native',
      mediaType: 'video',
      workflowId: 'basic',
      workflowName: 'Basic',
      prompt: 'Un renard',
      parameters: {},
      createdAt: '2026-11-15T10:00:00.000Z',
      outputs: [{ source: { filename: 'clip.mp4', subfolder: '', type: 'output' } }],
    },
    { persist: true },
  );
  const app = await createApplication({ port: 0, dataDir: data });
  t.after(async () => {
    await app.close();
    await rm(data, { recursive: true, force: true });
  });
  const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json();
  const auth = { Authorization: 'Bearer ' + token };
  const send = async (headers, body) => {
    const response = await fetch(app.url + '/api/gallery/thumbnail', {
      method: 'POST',
      headers: {
        ...auth,
        'Content-Type': 'image/jpeg',
        'X-Conversation-Id': conversation,
        'X-Run-Id': run,
        'X-Output-Index': '0',
        ...headers,
      },
      body,
    });
    return (await response.json()).thumbUrl;
  };
  const black = jpeg,
    picture = Buffer.concat([jpeg, Buffer.alloc(16, 7)]);
  const first = await send({}, black);
  assert.match(first, /\?key=[0-9a-f]{64}&v=[0-9a-z]+$/);
  assert.equal(await send({}, picture), first, 'written once');
  assert.deepEqual(Buffer.from(await (await fetch(app.url + first)).arrayBuffer()), black);
  await new Promise(resolve => setTimeout(resolve, 20));
  const replaced = await send({ 'X-Replace': '1' }, picture);
  assert.notEqual(replaced, first);
  assert.deepEqual(Buffer.from(await (await fetch(app.url + replaced)).arrayBuffer()), picture);
  const listed = await (await fetch(app.url + '/api/gallery/' + conversation + '?images=0', { headers: auth })).json();
  assert.equal(listed.runs[0].outputs[0].thumbUrl, replaced, 'the creations give the new address');
});

// A page of the browser, as much as the thumbnails need: canvases that say how bright what was
// drawn on them is, clips that load and seek.
function browser(t, { hidden = false } = {}) {
  const previous = globalThis.document,
    clips = [];
  globalThis.document = {
    visibilityState: hidden ? 'hidden' : 'visible',
    createElement(tag) {
      if (tag === 'canvas') {
        const canvas = {
          width: 0,
          height: 0,
          drawn: null,
          getContext: () => ({
            drawImage: source => (canvas.drawn = source),
            getImageData: (x, y, width, height) => {
              const data = new Uint8ClampedArray(width * height * 4);
              for (let i = 0; i < data.length; i += 4) {
                data[i] = data[i + 1] = data[i + 2] = canvas.drawn?.light ?? 0;
                data[i + 3] = canvas.drawn ? 255 : 0;
              }
              return { data };
            },
          }),
          toBlob: resolve => resolve(new Blob(['jpeg'])),
        };
        return canvas;
      }
      // A clip: its first frame not decoded yet (black), a little further a picture.
      const clip = {
        light: 0,
        removeAttribute() {},
        load() {},
        set src(value) {
          this.source = value;
          setTimeout(() => {
            this.videoWidth = 640;
            this.videoHeight = 360;
            this.onloadeddata?.();
          });
        },
        set currentTime(value) {
          this.time = value;
          setTimeout(() => {
            this.light = 180;
            this.onseeked?.();
          });
        },
      };
      clips.push(clip);
      return clip;
    },
  };
  t.after(() => {
    globalThis.document = previous;
  });
  const sent = [];
  const api = async (route, body, options) => {
    sent.push([route, options.headers]);
    return Response.json({ thumbUrl: '/media/thumbs/new' });
  };
  return { clips, sent, api };
}

test('nothing drawn, or black, is not a picture', () => {
  const context = pixels => ({ getImageData: () => ({ data: Uint8ClampedArray.from(pixels) }) });
  assert.equal(blank(context([0, 0, 0, 255, 3, 5, 8, 255]), 2, 1), true);
  assert.equal(blank(context([0, 0, 0, 255, 40, 30, 20, 255]), 2, 1), false);
  assert.equal(blank(context([200, 200, 200, 0]), 1, 1), true, 'transparent: nothing drawn');
});

test('no thumbnail is kept from a hidden page, nor from a black frame: the next display tries again', async t => {
  const record = { provider: 'native', conversationId: conversation, id: 'd4444444-4444-4444-8444-444444444444', outputs: [{}] },
    frame = light => ({ videoWidth: 640, videoHeight: 360, light });
  const { sent, api } = browser(t, { hidden: true });
  await thumbnailOf(api, record, 0, frame(180));
  assert.deepEqual([record.outputs[0].thumbUrl, sent], [undefined, []]);
  globalThis.document.visibilityState = 'visible';
  await thumbnailOf(api, record, 0, frame(0));
  assert.deepEqual([record.outputs[0].thumbUrl, sent], [undefined, []], 'a black frame is not sent');
  await thumbnailOf(api, record, 0, frame(180));
  assert.equal(record.outputs[0].thumbUrl, '/media/thumbs/new');
  assert.equal(sent.length, 1);
  assert.equal(sent[0][1]['X-Replace'], undefined);
  // Once from this page: the same output read again without its thumbnail is not sent a second time.
  await thumbnailOf(api, { ...record, outputs: [{}] }, 0, frame(180));
  assert.equal(sent.length, 1, 'once');
});

test('the black thumbnail of a clip is made again from the clip, sent in its place and shown', async t => {
  const { clips, sent, api } = browser(t);
  const output = { thumbUrl: '/media/thumbs/old', originalUrl: '/media/generated/clip' },
    record = {
      id: 'e5555555-5555-4555-8555-555555555555',
      conversationId: conversation,
      provider: 'native',
      mediaType: 'video',
      outputs: [output],
    },
    picture = { naturalWidth: 512, naturalHeight: 288, light: 0, src: output.thumbUrl };
  await healThumbnail(api, record, 0, picture);
  assert.equal(clips.length, 1);
  assert.equal(clips[0].source, '/media/generated/clip#t=0.1');
  assert.equal(clips[0].time, 0.4, 'its first frame black: a little further');
  assert.equal(sent.length, 1);
  assert.equal(sent[0][1]['X-Replace'], '1');
  assert.equal(sent[0][1]['X-Run-Id'], record.id);
  assert.equal(picture.src, '/media/thumbs/new');
  assert.equal(output.thumbUrl, '/media/thumbs/new');
  // Once a session; never for a picture that is not black, nor for an image.
  await healThumbnail(api, record, 0, { ...picture, src: output.thumbUrl });
  const fine = { ...record, id: 'f6666666-6666-4666-8666-666666666666', outputs: [{ ...output }] };
  await healThumbnail(api, fine, 0, { naturalWidth: 512, light: 120 });
  const image = { ...record, id: 'a7777777-7777-4777-8777-777777777777', mediaType: 'image', outputs: [{ ...output }] };
  await healThumbnail(api, image, 0, picture);
  assert.equal(clips.length, 1);
  assert.equal(sent.length, 1);
});

test('the addresses of the media keep their key from one launch to the next (0.5.128)', async t => {
  const data = await mkdtemp(join(tmpdir(), 'atelier-thumbs-secret-')),
    other = await mkdtemp(join(tmpdir(), 'atelier-thumbs-secret-'));
  t.after(async () => {
    await rm(data, { recursive: true, force: true });
    await rm(other, { recursive: true, force: true });
  });
  await new Gallery({ historyDir: join(data, 'history') }).put(
    {
      id: run,
      conversationId: conversation,
      provider: 'native',
      mediaType: 'image',
      workflowId: 'basic',
      workflowName: 'Basic',
      prompt: 'Un lac',
      parameters: {},
      createdAt: '2026-11-15T10:00:00.000Z',
      outputs: [{ source: { filename: 'lac.png', subfolder: '', type: 'output' } }],
    },
    { persist: true },
  );
  const sendThumbnail = async app => {
    const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json();
    return (
      await (
        await fetch(app.url + '/api/gallery/thumbnail', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'image/jpeg',
            'X-Conversation-Id': conversation,
            'X-Run-Id': run,
            'X-Output-Index': '0',
          },
          body: jpeg,
        })
      ).json()
    ).thumbUrl;
  };
  let app = await createApplication({ port: 0, dataDir: data });
  const address = await sendThumbnail(app),
    firstToken = (await (await fetch(app.url + '/api/bootstrap?brief=1')).json()).token;
  await app.close();
  // Started again: a new key for the page, the same for the media.
  app = await createApplication({ port: 0, dataDir: data });
  try {
    assert.notEqual((await (await fetch(app.url + '/api/bootstrap?brief=1')).json()).token, firstToken);
    const again = await fetch(app.url + address);
    assert.equal(again.status, 200);
    assert.deepEqual(Buffer.from(await again.arrayBuffer()), jpeg);
    assert.equal((await readFile(join(data, 'media-secret'))).length, 32);
  } finally {
    await app.close();
  }
  // Another installation has its own secret: the addresses of one are no good for the other.
  await mkdir(join(other, 'thumbnails'), { recursive: true });
  await new Gallery({ historyDir: join(other, 'history') }).put(
    {
      id: run,
      conversationId: conversation,
      provider: 'native',
      mediaType: 'image',
      workflowId: 'basic',
      workflowName: 'Basic',
      prompt: 'Un lac',
      parameters: {},
      createdAt: '2026-11-15T10:00:00.000Z',
      outputs: [{ source: { filename: 'lac.png', subfolder: '', type: 'output' } }],
    },
    { persist: true },
  );
  const elsewhere = await createApplication({ port: 0, dataDir: other });
  try {
    const own = await sendThumbnail(elsewhere);
    assert.notEqual(own.split('key=')[1], address.split('key=')[1]);
    assert.equal((await fetch(elsewhere.url + address)).status, 401);
  } finally {
    await elsewhere.close();
  }
});

test('the thumbnails of one creation leave with it; those of the others of its conversation stay', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'atelier-thumbs-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const thumbs = await new Thumbnails(join(directory, 'thumbnails')).load(),
    kept = 'd4444444-4444-4444-8444-444444444444';
  for (const key of [Thumbnails.key(conversation, run, 0), Thumbnails.key(conversation, run, 1), Thumbnails.key(conversation, kept, 0), Thumbnails.key(other, run, 0)])
    await thumbs.write(key, jpeg);
  await thumbs.forget(conversation, run);
  assert.deepEqual(
    [Thumbnails.key(conversation, run, 0), Thumbnails.key(conversation, run, 1), Thumbnails.key(conversation, kept, 0), Thumbnails.key(other, run, 0)].map(key => thumbs.has(key)),
    [false, false, true, true],
  );
  assert.deepEqual((await readdir(join(directory, 'thumbnails'))).sort(), [Thumbnails.key(conversation, kept, 0) + '.jpg', Thumbnails.key(other, run, 0) + '.jpg'].sort());
});

// (0.6.598) The colors of a thumbnail, kept with it: painted while a picture comes (the Archives, a take opened).
test('(0.6.598) the colors of a picture are the means of its quarters; a gradient takes 2, 3 or 4', async () => {
  const { colorsOf, tintOf } = await import('../public/thumbnails.mjs');
  // 2 × 2: one color a quarter; a pixel not drawn is not counted.
  const data = Uint8ClampedArray.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 10, 20, 30, 0]);
  assert.deepEqual(colorsOf(data, 2, 2), ['#ff0000', '#00ff00', '#0000ff', '#555555']);
  assert.deepEqual(colorsOf(new Uint8ClampedArray(16), 2, 2), [], 'nothing drawn');
  assert.deepEqual(tintOf(['#111111', '#222222']), ['#111111', '#111111', '#222222', '#222222']);
  assert.deepEqual(tintOf(['#111111', '#222222', '#333333']), ['#111111', '#222222', '#333333', '#333333']);
  const five = ['#AABBCC', '#222222', '#333333', '#444444', '#555555'];
  assert.deepEqual(tintOf(five), ['#aabbcc', '#222222', '#333333', '#444444']);
  for (const colors of [undefined, [], ['#111111'], ['red', 'blue'], 'x']) assert.equal(tintOf(colors), null);
});

test('(0.6.598) a thumbnail is sent with its colors (X-Colors)', async t => {
  const { sent, api } = browser(t),
    record = { provider: 'native', conversationId: conversation, id: 'a8888888-8888-4888-8888-888888888888', outputs: [{}] };
  await thumbnailOf(api, record, 0, { videoWidth: 640, videoHeight: 360, light: 180 });
  assert.equal(record.outputs[0].thumbUrl, '/media/thumbs/new');
  assert.equal(sent[0][1]['X-Colors'], '#b4b4b4,#b4b4b4,#b4b4b4,#b4b4b4');
});

test('(0.6.598) a take without a thumbnail has one made from its file off the page, with its colors, once', async t => {
  const { missingThumbnail } = await import('../public/thumbnails.mjs');
  const { clips, sent, api } = browser(t),
    pictures = [],
    create = globalThis.document.createElement;
  // An image of the page: decoded when asked, its file given up after.
  globalThis.document.createElement = tag => {
    if (tag !== 'img') return create(tag);
    const picture = {
      light: 90,
      removeAttribute(name) {
        this.dropped = name;
      },
      decode: async () => Object.assign(picture, { naturalWidth: 1024, naturalHeight: 1024 }),
    };
    pictures.push(picture);
    return picture;
  };
  const record = (id, extra = {}) => ({
    id,
    conversationId: conversation,
    provider: 'native',
    mediaType: 'image',
    outputs: [{ originalUrl: '/media/generated/' + id }],
    ...extra,
  });
  const image = record('b9999999-9999-4999-8999-999999999999');
  assert.equal(await missingThumbnail(api, image, 0), '/media/thumbs/new');
  assert.deepEqual([pictures[0].src, pictures[0].dropped], [image.outputs[0].originalUrl, 'src']);
  assert.deepEqual([sent[0][1]['X-Run-Id'], sent[0][1]['X-Colors']], [image.id, '#5a5a5a,#5a5a5a,#5a5a5a,#5a5a5a']);
  assert.deepEqual(image.outputs[0], {
    originalUrl: '/media/generated/b9999999-9999-4999-8999-999999999999',
    thumbUrl: '/media/thumbs/new',
    colors: Array(4).fill('#5a5a5a'),
  });
  // Once: it has one now, and an output tried is not tried again this session.
  image.outputs[0].thumbUrl = undefined;
  assert.equal(await missingThumbnail(api, image, 0), null);
  // A clip: its first frame (black at first, a little further a picture).
  const clip = record('c1010101-1010-4010-8010-101010101010', { mediaType: 'video' });
  assert.equal(await missingThumbnail(api, clip, 0), '/media/thumbs/new');
  assert.deepEqual([clips[0].source, clips[0].time], [clip.outputs[0].originalUrl + '#t=0.1', 0.4]);
  // Never for a take that has one, a sound, an object in 3D, nor one not made by Moodix.
  for (const other of [
    record('d1111111-1111-4111-8111-111111111112', { outputs: [{ originalUrl: '/x', thumbUrl: '/t' }] }),
    record('d1111111-1111-4111-8111-111111111113', { mediaType: 'audio' }),
    record('d1111111-1111-4111-8111-111111111114', { mediaType: 'object' }),
    record('d1111111-1111-4111-8111-111111111115', { provider: undefined }),
  ])
    assert.equal(await missingThumbnail(api, other, 0), null);
  assert.equal(sent.length, 2);
  // Hidden, the page decodes nothing: tried the next time it is shown.
  const later = record('e1212121-1212-4212-8212-121212121212');
  globalThis.document.visibilityState = 'hidden';
  assert.equal(await missingThumbnail(api, later, 0), null);
  globalThis.document.visibilityState = 'visible';
  assert.equal(await missingThumbnail(api, later, 0), '/media/thumbs/new');
});

test('(0.6.598) the colors of a thumbnail kept without them are sent once, alone', async () => {
  const { sendColors } = await import('../public/thumbnails.mjs');
  const sent = [],
    api = async (route, body) => (sent.push([route, body]), Response.json({})),
    record = { id: 'f1313131-1313-4313-8313-131313131313', conversationId: conversation, provider: 'native' },
    colors = ['#010203', '#040506', '#070809', '#0a0b0c'];
  record.outputs = [{ thumbUrl: '/t' }];
  assert.equal(await sendColors(api, record, 0, colors), true);
  assert.equal(await sendColors(api, record, 0, colors), false, 'once');
  assert.equal(await sendColors(api, { ...record, id: 'other', outputs: [{}] }, 0, colors), false, 'no thumbnail');
  const body = { conversationId: conversation, runId: record.id, index: 0, colors };
  assert.deepEqual(sent, [['gallery/thumbnail-colors', body]]);
});
