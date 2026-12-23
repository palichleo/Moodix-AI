/**
 * Small pictures of the creations. An output says `thumbUrl` when the server already keeps one;
 * otherwise the first place that shows the original (an image, or a frame of a video) makes it
 * and sends it, once, for every later display. A picture with nothing drawn, or black, is never
 * kept (a hidden page, a frame not decoded yet); one kept so before 0.5.125 is made again from its
 * clip when it is shown (healThumbnail).
 * (0.6.598) With its colors: 4 of them, the mean of each quarter of the picture (`X-Colors`), which the Archives and
 * the window of a take paint in a gradient while the picture comes (tintOf). A thumbnail kept before them has its
 * colors read once it is shown, and sent alone (sendColors). The Archives make the thumbnails they lack from the file
 * itself, off the page (missingThumbnail): a tile never holds the original.
 */
const SIDE = 512;
const sent = new Set();
const healing = new Set();
// (0.6.598) The outputs whose thumbnail was tried off the page, and those whose colors were sent, this session.
const tried = new Set();
const pendingPictures = new WeakMap();
const tinted = new Set();
let tinting = Promise.resolve();
const COLOR = /^#[0-9a-f]{6}$/;
// Celles faites par cette page, par sortie : la même prise lue ailleurs (le Chat, le Studio, la bobine) la reçoit aussi.
const faites = new Map();
const auditeurs = new Set();
/** `dire({ conversationId, runId, index })` à chaque vignette neuve de cette page ; rend de quoi ne plus l'écouter. */
export function surVignette(dire) {
  auditeurs.add(dire);
  return () => auditeurs.delete(dire);
}
/** La vignette que cette page a faite pour cette sortie, posée sur `output` ; vrai quand il y en a une. */
export function vignetteFaite(record, index) {
  const output = record?.outputs?.[index],
    faite = output && !output.thumbUrl ? faites.get(`${record.conversationId}/${record.id}/${index}`) : null;
  if (faite) Object.assign(output, faite);
  return Boolean(faite);
}
function garder(where, id, thumbUrl, colors) {
  faites.set(id, { thumbUrl, colors });
  for (const dire of [...auditeurs]) dire(where);
}

/** True when nothing is drawn on the canvas, or only black. */
export function blank(context, width, height) {
  return blankData(context.getImageData(0, 0, width, height).data);
}
function blankData(data) {
  for (let i = 0; i < data.length; i += 4)
    if (data[i + 3] > 0 && (data[i] > 8 || data[i + 1] > 8 || data[i + 2] > 8)) return false;
  return true;
}
const hex = value => Math.round(value).toString(16).padStart(2, '0');
/**
 * (0.6.598) The colors of a picture: the mean of each of its quarters, top left, top right, bottom left, bottom right,
 * as `#rrggbb`; what is not drawn is not counted (a quarter with nothing drawn takes the mean of the whole).
 */
export function colorsOf(data, width, height) {
  const sums = Array.from({ length: 5 }, () => [0, 0, 0, 0]),
    middle = [width / 2, height / 2];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (!data[i + 3]) continue;
      for (const sum of [sums[(y < middle[1] ? 0 : 2) + (x < middle[0] ? 0 : 1)], sums[4]]) {
        sum[0] += data[i];
        sum[1] += data[i + 1];
        sum[2] += data[i + 2];
        sum[3]++;
      }
    }
  if (!sums[4][3]) return [];
  return sums.slice(0, 4).map(sum => {
    const [r, g, b, n] = sum[3] ? sum : sums[4];
    return '#' + hex(r / n) + hex(g / n) + hex(b / n);
  });
}
/**
 * (0.6.598) The four colors a gradient is painted with (top left, top right, bottom left, bottom right) from those the
 * server keeps: 2 (top, bottom), 3 (top left, top right, bottom) or 4; null when they are not colors.
 */
const colorList = colors =>
  Array.isArray(colors)
    ? colors
        .map(color => String(color).toLowerCase())
        .filter(color => COLOR.test(color))
        .slice(0, 4)
    : [];
export function tintOf(colors) {
  const list = colorList(colors);
  if (list.length < 2) return null;
  if (list.length === 2) return [list[0], list[0], list[1], list[1]];
  if (list.length === 3) return [list[0], list[1], list[2], list[2]];
  return list.slice(0, 4);
}

/** A JPEG of at most 512 px a side, and its colors; null when empty or black (`black`: a black one is kept too). */
async function shrunk(media, { black = false } = {}) {
  const width = media.naturalWidth || media.videoWidth || 0,
    height = media.naturalHeight || media.videoHeight || 0;
  if (!width || !height) return null;
  const scale = Math.min(1, SIDE / Math.max(width, height)),
    canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(media, 0, 0, canvas.width, canvas.height);
  // (0.6.598) Read once: whether anything is drawn, and its colors.
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  if (!black && blankData(data)) return null;
  const colors = colorsOf(data, canvas.width, canvas.height);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
  return blob ? { blob, colors } : null;
}

/** Sends a JPEG to the server; its address there, or null. `replace`: in place of the one kept. */
async function upload(api, where, blob, replace, colors = []) {
  try {
    const result = await (
      await api('gallery/thumbnail', blob, {
        raw: true,
        headers: {
          'Content-Type': 'image/jpeg',
          'X-Conversation-Id': where.conversationId,
          ...(where.preview ? { 'X-Preview': '1' } : { 'X-Run-Id': where.runId, 'X-Output-Index': String(where.index) }),
          ...(replace ? { 'X-Replace': '1' } : {}),
          // (0.6.598) Its colors, kept with it (2 to 4, `#rrggbb`).
          ...(colors.length >= 2 ? { 'X-Colors': colors.join(',') } : {}),
        },
      })
    ).json();
    return result.thumbUrl ?? null;
  } catch {
    return null;
  }
}

const hidden = () => globalThis.document?.visibilityState === 'hidden';
/**
 * Sends a thumbnail made from `media`, unless one was already sent from this page: `{ url, colors }`, or null.
 * `where` names the output ({ conversationId, runId, index }) or, with `preview`, the cover of
 * a conversation (the server knows which creation it shows). Never an error: a missing
 * thumbnail only means the original is shown again. Nothing is made while the page is hidden
 * (no frame is decoded then), nor from an empty or black picture: the next display tries again.
 */
async function keep(api, where, media, options) {
  const id = where.preview ? 'preview/' + where.conversationId : `${where.conversationId}/${where.runId}/${where.index}`;
  if (sent.has(id) || hidden()) return null;
  sent.add(id);
  let made = null;
  try {
    made = await shrunk(media, options);
  } catch {
    // Unreadable: the original stays.
  }
  if (!made) {
    sent.delete(id);
    return null;
  }
  const url = await upload(api, where, made.blob, false, made.colors);
  return url ? { url, colors: made.colors } : null;
}

/** A thumbnail for an output of a gallery record that has none; its `thumbUrl` is set once the server keeps it. */
export async function thumbnailOf(api, record, index, media) {
  const output = record?.outputs?.[index];
  if (!output || output.thumbUrl || record.provider !== 'native' || vignetteFaite(record, index)) return;
  const where = { conversationId: record.conversationId, runId: record.id, index },
    kept = await keep(api, where, media);
  if (!kept) return;
  output.thumbUrl = kept.url;
  output.colors = kept.colors;
  garder(where, `${record.conversationId}/${record.id}/${index}`, kept.url, kept.colors);
}

const event = (target, names, wait) =>
  new Promise(resolve => {
    const late = setTimeout(() => done(false), wait);
    function done(value) {
      clearTimeout(late);
      for (const name of names) target[name] = null;
      resolve(value);
    }
    target[names[0]] = () => done(true);
    target[names[1]] = () => done(false);
  });

/** (0.6.598) A thumbnail of the first frame of a clip, read off the page (`{ blob, colors }`), or null. */
async function frameOf(url) {
  const clip = document.createElement('video');
  Object.assign(clip, { muted: true, preload: 'auto', playsInline: true, src: url + '#t=0.1' });
  let made = null;
  if (await event(clip, ['onloadeddata', 'onerror'], 20000)) {
    made = await shrunk(clip).catch(() => null);
    // Its first frame not ready yet: a little further.
    if (!made) {
      clip.currentTime = 0.4;
      if (await event(clip, ['onseeked', 'onerror'], 8000)) made = await shrunk(clip).catch(() => null);
    }
  }
  clip.removeAttribute('src');
  clip.load?.();
  return made;
}

/**
 * The thumbnail of a clip, once shown: found black (kept before 0.5.125 from a frame the browser
 * had not decoded), it is made again from the clip, in the background, sent in place of the
 * black one and shown. Once a session per output; not while the page is hidden.
 */
export async function healThumbnail(api, record, index, picture) {
  const output = record?.outputs?.[index];
  if (record?.mediaType !== 'video' || record.provider !== 'native' || !output?.thumbUrl || !output.originalUrl) return;
  const id = `${record.conversationId}/${record.id}/${index}`;
  if (healing.has(id) || !picture.naturalWidth || hidden()) return;
  // A copy of 24 × 24 says whether anything is drawn.
  const probe = document.createElement('canvas');
  probe.width = probe.height = 24;
  const context = probe.getContext('2d', { willReadFrequently: true });
  context.drawImage(picture, 0, 0, 24, 24);
  if (!blank(context, 24, 24)) return;
  healing.add(id);
  const made = await frameOf(output.originalUrl);
  const where = { conversationId: record.conversationId, runId: record.id, index },
    url = made && (await upload(api, where, made.blob, true, made.colors));
  if (!url) return;
  output.thumbUrl = url;
  output.colors = made.colors;
  picture.src = url;
}

/**
 * (0.6.598) A thumbnail shown (an `<img>` loaded): whether it is black, and its colors, read on a copy of 16 × 16;
 * null when it cannot be read.
 */
export function pictureLook(picture, side = 16) {
  if (!picture?.naturalWidth || !globalThis.document?.createElement) return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = side;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.imageSmoothingQuality = 'high';
    context.drawImage(picture, 0, 0, side, side);
    const { data } = context.getImageData(0, 0, side, side);
    return { blank: blankData(data), colors: colorsOf(data, side, side) };
  } catch {
    // A picture this page may not read: nothing said.
    return null;
  }
}

/**
 * (0.6.598) The colors of a thumbnail kept before they were (pictureLook), sent once a session for the server to keep
 * them with it; one request at a time. Whether they were sent.
 */
export function sendColors(api, record, index, colors) {
  const output = record?.outputs?.[index],
    list = colorList(colors);
  if (!output?.thumbUrl || record.provider !== 'native' || list.length < 2) return Promise.resolve(false);
  const id = `${record.conversationId}/${record.id}/${index}`;
  if (tinted.has(id)) return Promise.resolve(false);
  tinted.add(id);
  const body = { conversationId: record.conversationId, runId: record.id, index, colors: list };
  tinting = tinting.then(() => api('gallery/thumbnail-colors', body).then(() => true, () => false));
  return tinting;
}

/**
 * (0.6.598) The thumbnail of an output that has none, made from its file off the page: an image decoded on its own,
 * or the first frame of a clip; never put in a tile. Sent with its colors; its `thumbUrl` and `colors` are set once
 * the server keeps it. Its address, or null. Tried once a session per output, not while the page is hidden (nothing
 * is decoded then: the next time it is shown, it is tried).
 */
export async function missingThumbnail(api, record, index) {
  const output = record?.outputs?.[index];
  if (!output) return null;
  if (pendingPictures.has(output)) return pendingPictures.get(output);
  const reading = makeThumbnail(api, record, index);
  pendingPictures.set(output, reading);
  try {
    return await reading;
  } finally {
    pendingPictures.delete(output);
  }
}

async function makeThumbnail(api, record, index) {
  const output = record?.outputs?.[index],
    video = record?.mediaType === 'video',
    // (0.6.622) An object in 3D: made from the picture written beside its GLB, never from the GLB; the server says that
    // picture as its `thumbUrl` until a thumbnail of it is kept.
    object = record?.mediaType === 'object',
    from = object ? output?.pictureUrl : output?.originalUrl,
    kept = object ? output?.thumbUrl && output.thumbUrl !== output.pictureUrl : output?.thumbUrl;
  if (!output || kept || record.provider !== 'native' || !from) return null;
  if (!['image', 'video', 'object', undefined].includes(record.mediaType) || !globalThis.document?.createElement)
    return null;
  if (vignetteFaite(record, index)) return output.thumbUrl;
  const id = `${record.conversationId}/${record.id}/${index}`;
  if (tried.has(id) || sent.has(id) || hidden()) return null;
  tried.add(id);
  const where = { conversationId: record.conversationId, runId: record.id, index };
  let made = null;
  if (video) made = await frameOf(output.originalUrl).catch(() => null);
  else {
    const picture = document.createElement('img');
    picture.decoding = 'async';
    picture.src = from;
    try {
      await picture.decode();
      // An image decoded is drawn whole: one that is black is black, and kept so.
      made = await shrunk(picture, { black: true });
    } catch {
      // Unreadable, or gone: its tile keeps its gradient.
    }
    picture.removeAttribute('src');
  }
  // Hidden meanwhile: tried again the next time it is shown.
  if (hidden()) tried.delete(id);
  if (!made || hidden() || sent.has(id)) return null;
  sent.add(id);
  const url = await upload(api, where, made.blob, false, made.colors);
  if (!url) return null;
  output.thumbUrl = url;
  output.colors = made.colors;
  garder(where, id, url, made.colors);
  return url;
}
