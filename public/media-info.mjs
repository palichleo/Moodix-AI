/**
 * What Axolithe knows of a creation, kept inside its own file (16/11): its model, its prompt, its
 * settings, its seed… travel with the image, the clip or the sound, whatever its name becomes and
 * wherever it is copied. No file beside it is needed to read them back.
 * - PNG: an `iTXt` chunk named « axolithe », before the pixels.
 * - MP4: a `uuid` box of Axolithe's own, after everything else (players skip a box they do not know).
 * - WAV: an `AXLT` chunk, after the sound.
 * - GLB (0.6.527, an object in 3D): `extras.axolithe` of its JSON, the field glTF keeps for what an application adds.
 * Each holds the same JSON (`{ axolithe: 1, … }`), written by the server (axolithe-media). This module only reads it, and
 * reads as well what was made under the former name (ancien-nom.mjs).
 */
import { BOITE, MORCEAU, MOT } from './ancien-nom.mjs';

export const KEYWORD = 'axolithe';
export const CHUNK = 'AXLT';
const letters = text => Uint8Array.from(text, letter => letter.charCodeAt(0));
// The extended type of the box: « axolithe.recette » in ASCII, so that it is recognised by eye too.
export const BOX = letters('axolithe.recette');
const KEYWORDS = [KEYWORD, MOT],
  BOXES = [BOX, letters(BOITE)];
/** The sheet is ours. */
const ours = info => Boolean(info && typeof info === 'object' && KEYWORDS.some(word => info[word] === 1));
/** No sheet is longer than this: what is larger is not Axolithe's. */
export const MAX_INFO = 256 * 1024;

const decoder = new TextDecoder();
const ascii = (bytes, from, length) => String.fromCharCode(...bytes.subarray(from, from + length));
const be32 = (bytes, at) => ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
const le32 = (bytes, at) => (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
const same = (bytes, at, expected) => expected.every((value, index) => bytes[at + index] === value);

/** Which of the four a file is, from its first twelve bytes; null for anything else. */
export function kindOf(head) {
  if (head.length >= 8 && same(head, 0, [137, 80, 78, 71, 13, 10, 26, 10])) return 'png';
  // (0.6.527) An object in 3D: a GLB (glTF 2.0 in one file), its sheet in `extras` of its JSON.
  if (head.length >= 12 && ascii(head, 0, 4) === 'glTF' && le32(head, 4) === 2) return 'glb';
  if (head.length >= 12 && ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WAVE') return 'wav';
  if (head.length >= 12 && ascii(head, 4, 4) === 'ftyp') return 'mp4';
  return null;
}

/** (0.6.527) No GLB of Axolithe has a longer JSON (ours: a few hundred bytes); one longer is not read. */
export const MAX_GLB_JSON = 4 * 1024 * 1024;
const GLB_JSON = 0x4e4f534a;

function parse(bytes) {
  try {
    const info = JSON.parse(decoder.decode(bytes));
    return ours(info) ? info : null;
  } catch {
    return null;
  }
}

/**
 * Where the pieces of a file are: `{ kind, parts, info }`. `parts` are the chunks of a PNG, the boxes
 * of an MP4 or the chunks of a WAV, each `{ type, at, size, mine }` (`mine`: it holds the sheet of
 * Axolithe; `at` and `size` cover its whole, header included); null when the file is none of the three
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
        const start = await source.read(at + 8, Math.min(length, 16)),
          word = KEYWORDS.find(word => type === 'iTXt' && ascii(start, 0, word.length) === word && start[word.length] === 0);
        mine = Boolean(word);
        // What the engine wrote of its own (the paths of its files among it): replaced by the sheet.
        // Whatever the chunk and its length: Pillow writes « tEXt » only when the text is Latin-1, and
        // « iTXt » as soon as the prompt holds « ’ », « — », « œ » or an emoji (kept as « tEXt » alone,
        // the whole job stayed in those images, the paths of the models with it).
        engine = ascii(start, 0, 7) === 'atelier' && start[7] === 0;
        if (mine && length <= MAX_INFO) {
          const data = await source.read(at + 8, length);
          // keyword, 0, compression flag, compression method, language, 0, translated keyword, 0, text
          let text = word.length + 3;
          for (let zeros = 0; zeros < 2 && text < data.length; text++) if (data[text] === 0) zeros++;
          if (data[word.length + 1] === 0) info = parse(data.subarray(text)) ?? info;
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
        const box = await source.read(at + own, BOX.length);
        mine = BOXES.some(one => same(box, 0, [...one]));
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
      const mine = type === CHUNK || type === MORCEAU;
      if (mine && length <= MAX_INFO) info = parse(await source.read(at + 8, length)) ?? info;
      parts.push({ type, at, size, mine });
      at += size;
    }
  }
  // Not read to its end (more pieces than any file Axolithe makes): not a file to write in.
  if (count >= 8192 && at < source.size) return null;
  return { kind, parts, info };
}

/**
 * (0.6.527) The pieces of a GLB: its JSON chunk first (`gltf`, read; `mine` when it holds a sheet), then the others
 * (its binary chunk). Null when it is not formed as glTF says (its length, its first chunk, a JSON that cannot be
 * read or is too long to be Axolithe's).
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
      const kept = KEYWORDS.map(word => gltf.extras?.[word]).find(Boolean);
      mine = Boolean(kept && typeof kept === 'object');
      if (ours(kept) && JSON.stringify(kept).length <= MAX_INFO) info = kept;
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
