/**
 * What Moodix knows of a creation, kept inside its own file (16/11): its model, its prompt, its
 * settings, its seed… travel with the image, the clip or the sound, whatever its name becomes and
 * wherever it is copied. No file beside it is needed to read them back.
 * - PNG: an `iTXt` chunk named « moodix », before the pixels.
 * - MP4: a `uuid` box of Moodix's own, after everything else (players skip a box they do not know).
 * - WAV: a `MDIX` chunk, after the sound.
 * - GLB (0.6.527, an object in 3D): `extras.moodix` of its JSON, the field glTF keeps for what an application adds.
 * Each holds the same JSON (`{ moodix: 1, … }`, written by lib/media-info.mjs). This module reads it,
 * in the page as on the server, and builds the bytes that hold it; it never touches a file.
 */
export const KEYWORD = 'moodix';
export const CHUNK = 'MDIX';
// The extended type of the box: « moodix.creation! » in ASCII, so that it is recognised by eye too.
export const BOX = Uint8Array.from('moodix.creation!', letter => letter.charCodeAt(0));
/** No sheet is longer than this: what is larger is not Moodix's. */
export const MAX_INFO = 256 * 1024;

const encoder = new TextEncoder(),
  decoder = new TextDecoder();
const ascii = (bytes, from, length) => String.fromCharCode(...bytes.subarray(from, from + length));
const be32 = (bytes, at) => ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
const le32 = (bytes, at) => (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
const put32 = (value, little = false) => {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value >>> 0, little);
  return bytes;
};
const join = parts => {
  const whole = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
};
const same = (bytes, at, expected) => expected.every((value, index) => bytes[at + index] === value);

const TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index++) {
    let value = index;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();
/** The CRC of a PNG chunk (its type and its data). */
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Which of the four a file is, from its first twelve bytes; null for anything else. */
export function kindOf(head) {
  if (head.length >= 8 && same(head, 0, [137, 80, 78, 71, 13, 10, 26, 10])) return 'png';
  // (0.6.527) An object in 3D: a GLB (glTF 2.0 in one file), its sheet in `extras` of its JSON (glbJson).
  if (head.length >= 12 && ascii(head, 0, 4) === 'glTF' && le32(head, 4) === 2) return 'glb';
  if (head.length >= 12 && ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WAVE') return 'wav';
  if (head.length >= 12 && ascii(head, 4, 4) === 'ftyp') return 'mp4';
  return null;
}

const sheet = info => encoder.encode(JSON.stringify(info));
/** The chunk of a PNG that holds the sheet (length, type, data, CRC). */
export function pngChunk(info) {
  const body = join([encoder.encode('iTXt'), encoder.encode(KEYWORD), Uint8Array.of(0, 0, 0, 0, 0), sheet(info)]);
  return join([put32(body.length - 4), body, put32(crc32(body))]);
}
/** The box of an MP4 that holds the sheet. */
export function mp4Box(info) {
  const body = sheet(info);
  return join([put32(8 + BOX.length + body.length), encoder.encode('uuid'), BOX, body]);
}
/** The chunk of a WAV that holds the sheet (padded to an even length, as RIFF wants). */
export function wavChunk(info) {
  const body = sheet(info);
  return join([encoder.encode(CHUNK), put32(body.length, true), body, body.length % 2 ? Uint8Array.of(0) : new Uint8Array(0)]);
}

/** (0.6.527) No GLB of Moodix has a longer JSON (ours: a few hundred bytes); one longer is not read. */
export const MAX_GLB_JSON = 4 * 1024 * 1024;
const GLB_JSON = 0x4e4f534a;
/**
 * (0.6.527) The JSON chunk of a GLB with the sheet in `extras.moodix` (glTF lets any object carry `extras`; the
 * other keys of `extras` are kept): its header and its text, padded with spaces to four bytes as glTF asks.
 */
export function glbJson(gltf, info) {
  const extras = gltf.extras && typeof gltf.extras === 'object' && !Array.isArray(gltf.extras) ? gltf.extras : {},
    text = encoder.encode(JSON.stringify({ ...gltf, extras: { ...extras, moodix: info } })),
    padded = join([text, new Uint8Array((4 - (text.length % 4)) % 4).fill(0x20)]);
  return join([put32(padded.length, true), put32(GLB_JSON, true), padded]);
}

function parse(bytes) {
  try {
    const info = JSON.parse(decoder.decode(bytes));
    return info && typeof info === 'object' && info.moodix === 1 ? info : null;
  } catch {
    return null;
  }
}

/**
 * Where the pieces of a file are: `{ kind, parts, info }`. `parts` are the chunks of a PNG, the boxes
 * of an MP4 or the chunks of a WAV, each `{ type, at, size, mine }` (`mine`: it holds the sheet of
 * Moodix; `at` and `size` cover its whole, header included); null when the file is none of the three
 * or is not well formed. `source`: `{ size, read(offset, length) }`, which gives bytes.
 */
export async function layout(source) {
  const head = await source.read(0, Math.min(12, source.size)),
    kind = kindOf(head);
  if (!kind) return null;
  if (kind === 'glb') return glbLayout(source, head);
  const parts = [];
  let info = null,
    count = 0,
    at = kind === 'png' ? 8 : kind === 'wav' ? 12 : 0;
  for (; at < source.size && count < 8192; count++) {
    if (kind === 'png') {
      if (at + 12 > source.size) return null;
      const header = await source.read(at, 8),
        length = be32(header, 0),
        type = ascii(header, 4, 4),
        size = 12 + length;
      if (at + size > source.size) return null;
      let mine = false,
        engine = false;
      if (type === 'iTXt' || type === 'tEXt' || type === 'zTXt') {
        const start = await source.read(at + 8, Math.min(length, 8));
        mine = type === 'iTXt' && ascii(start, 0, KEYWORD.length) === KEYWORD && start[KEYWORD.length] === 0;
        // What the engine wrote of its own (the paths of its files among it): replaced by the sheet.
        // Whatever the chunk and its length: Pillow writes « tEXt » only when the text is Latin-1, and
        // « iTXt » as soon as the prompt holds « ’ », « — », « œ » or an emoji (kept as « tEXt » alone,
        // the whole job stayed in those images, the paths of the models with it).
        engine = ascii(start, 0, 7) === 'atelier' && start[7] === 0;
        if (mine && length <= MAX_INFO) {
          const data = await source.read(at + 8, length);
          // keyword, 0, compression flag, compression method, language, 0, translated keyword, 0, text
          let text = KEYWORD.length + 3;
          for (let zeros = 0; zeros < 2 && text < data.length; text++) if (data[text] === 0) zeros++;
          if (data[KEYWORD.length + 1] === 0) info = parse(data.subarray(text)) ?? info;
        }
      }
      parts.push({ type, at, size, mine, engine });
      at += size;
      if (type === 'IEND') break;
    } else if (kind === 'mp4') {
      if (at + 8 > source.size) return null;
      const header = await source.read(at, Math.min(16, source.size - at));
      let size = be32(header, 0),
        own = 8;
      const type = ascii(header, 4, 4);
      if (size === 1) {
        if (header.length < 16) return null;
        size = be32(header, 8) * 2 ** 32 + be32(header, 12);
        own = 16;
      } else if (size === 0) size = source.size - at;
      if (size < own || at + size > source.size) return null;
      let mine = false;
      if (type === 'uuid' && size >= own + BOX.length) {
        mine = same(await source.read(at + own, BOX.length), 0, [...BOX]);
        if (mine && size - own - BOX.length <= MAX_INFO)
          info = parse(await source.read(at + own + BOX.length, size - own - BOX.length)) ?? info;
      }
      parts.push({ type, at, size, mine, open: be32(header, 0) === 0 });
      at += size;
    } else {
      if (at + 8 > source.size) break;
      const header = await source.read(at, 8),
        type = ascii(header, 0, 4),
        length = le32(header, 4),
        size = Math.min(8 + length + (length % 2), source.size - at);
      if (at + 8 + length > source.size) return null;
      const mine = type === CHUNK;
      if (mine && length <= MAX_INFO) info = parse(await source.read(at + 8, length)) ?? info;
      parts.push({ type, at, size, mine });
      at += size;
    }
  }
  // Not read to its end (more pieces than any file Moodix makes): not a file to write in.
  if (count >= 8192 && at < source.size) return null;
  return { kind, parts, info };
}

/**
 * (0.6.527) The pieces of a GLB: its JSON chunk first (`gltf`, read; `mine` when it holds a sheet), then the others
 * (its binary chunk). Null when it is not formed as glTF says (its length, its first chunk, a JSON that cannot be
 * read or is too long to be Moodix's).
 */
async function glbLayout(source, head) {
  if (le32(head, 8) !== source.size || source.size < 20) return null;
  const parts = [];
  let gltf = null,
    info = null;
  for (let at = 12, count = 0; at < source.size; count++) {
    if (at + 8 > source.size || count >= 64) return null;
    const header = await source.read(at, 8),
      length = le32(header, 0),
      type = le32(header, 4),
      size = 8 + length;
    if (at + size > source.size || (count === 0 && type !== GLB_JSON)) return null;
    let mine = false;
    if (count === 0) {
      if (length > MAX_GLB_JSON) return null;
      try {
        gltf = JSON.parse(decoder.decode(await source.read(at + 8, length)));
      } catch {
        return null;
      }
      if (!gltf || typeof gltf !== 'object' || Array.isArray(gltf)) return null;
      const kept = gltf.extras?.moodix;
      mine = Boolean(kept && typeof kept === 'object');
      if (kept?.moodix === 1 && JSON.stringify(kept).length <= MAX_INFO) info = kept;
    }
    parts.push({ type: count === 0 ? 'JSON' : ascii(header, 4, 4), at, size, mine });
    at += size;
  }
  return parts.length ? { kind: 'glb', parts, info, gltf } : null;
}

/** The sheet a file carries, or null: `source` as for `layout`. */
export async function readInfo(source) {
  try {
    return (await layout(source))?.info ?? null;
  } catch {
    return null;
  }
}
/** The sheet a file of the page carries (a `File`, a `Blob`), or null. Only the bytes needed are read. */
export const fileInfo = file =>
  readInfo({
    size: file.size,
    read: async (offset, length) => new Uint8Array(await file.slice(offset, offset + length).arrayBuffer()),
  });
/** The sheet held by bytes already in memory. */
export const bytesInfo = bytes =>
  readInfo({ size: bytes.length, read: async (offset, length) => bytes.subarray(offset, offset + length) });
