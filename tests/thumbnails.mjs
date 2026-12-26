import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, healThumbnail, surVignette, thumbnailOf } from '../public/thumbnails.mjs';

const conversation = 'a1111111-1111-4111-8111-111111111111',
  other = 'b2222222-2222-4222-8222-222222222222',
  run = 'c3333333-3333-4333-8333-333333333333';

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
  // Once: the same take read elsewhere in the page (another record of it) receives the one made, nothing is sent again.
  const ailleurs = record(image.id);
  assert.equal(await missingThumbnail(api, ailleurs, 0), '/media/thumbs/new');
  assert.deepEqual([ailleurs.outputs[0].thumbUrl, ailleurs.outputs[0].colors, sent.length], ['/media/thumbs/new', Array(4).fill('#5a5a5a'), 1]);
  // A clip: its first frame (black at first, a little further a picture).
  const clip = record('c1010101-1010-4010-8010-101010101010', { mediaType: 'video' });
  // La prise et la bobine qui la contient deviennent visibles ensemble.
  const tile = missingThumbnail(api, clip, 0);
  const strip = missingThumbnail(api, clip, 0);
  assert.deepEqual(await Promise.all([tile, strip]), ['/media/thumbs/new', '/media/thumbs/new']);
  assert.equal(clips.length, 1);
  assert.deepEqual([clips[0].source, clips[0].time], [clip.outputs[0].originalUrl + '#t=0.1', 0.4]);
  // Never for a take that has one, a sound, an object in 3D, nor one not made by Axolithe.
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

test('(23/12) une vignette faite à un endroit de la page est dite aux autres, une seule fois envoyée', async t => {
  const { sent, api } = browser(t),
    fiche = () => ({ id: 'f1313131-1313-4313-8313-131313131313', conversationId: conversation, provider: 'native', mediaType: 'video', outputs: [{ originalUrl: '/x' }] }),
    dites = [],
    arreter = surVignette(dite => dites.push(dite)),
    [chat, studio] = [fiche(), fiche()];
  await thumbnailOf(api, chat, 0, { light: 90, videoWidth: 640, videoHeight: 360 });
  assert.deepEqual(dites, [{ conversationId: conversation, runId: chat.id, index: 0 }]);
  await thumbnailOf(api, studio, 0, { light: 90, videoWidth: 640, videoHeight: 360 });
  assert.deepEqual([studio.outputs[0].thumbUrl, sent.length, dites.length], [chat.outputs[0].thumbUrl, 1, 1]);
  arreter();
  await thumbnailOf(api, { ...fiche(), id: 'f1313131-1313-4313-8313-131313131314' }, 0, { light: 90, videoWidth: 640, videoHeight: 360 });
  assert.deepEqual([sent.length, dites.length], [2, 1]);
});
