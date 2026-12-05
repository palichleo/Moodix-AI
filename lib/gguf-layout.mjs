import { open } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

/**
 * (0.6.630) What a GGUF holds, tensor by tensor: the bytes of each one, read in its header (its metadata, then
 * its table of tensors), never in its weights. A profile of lib/llm-profiles.mjs that places a model on the
 * card and in the RAM counts with it. A model cut in several files (`…-00001-of-00003.gguf`) is read as one.
 */

const MIB = 1024 ** 2;
const SPLIT = /^(.*)-(\d{5})-of-(\d{5})\.gguf$/i;

/**
 * The files of a model: itself, or every part of a model cut in several (`name-00001-of-00003.gguf`, the way
 * llama.cpp cuts and reads them), the first one first, whichever part was chosen. llama.cpp is given the
 * first and finds the others beside it.
 */
export function shardPaths(path) {
  const match = SPLIT.exec(basename(path));
  if (!match) return [path];
  const [, stem, , of] = match,
    count = Number(of);
  if (count < 1 || count > 999) return [path];
  return Array.from({ length: count }, (_, index) =>
    join(dirname(path), `${stem}-${String(index + 1).padStart(5, '0')}-of-${of}.gguf`),
  );
}

class Cut extends RangeError {}

/** The metadata kept (strings, whole numbers, booleans) and the tensors of one header; throws Cut when short. */
function parse(buffer, fileSize) {
  let cursor = 0;
  const advance = length => {
    if (!Number.isSafeInteger(length) || length < 0) throw new RangeError();
    if (cursor + length > buffer.length) throw new Cut();
    const at = cursor;
    cursor += length;
    return at;
  };
  const u32 = () => buffer.readUInt32LE(advance(4));
  const u64 = () => {
    const value = Number(buffer.readBigUInt64LE(advance(8)));
    if (!Number.isSafeInteger(value)) throw new RangeError();
    return value;
  };
  const text = () => {
    const length = u64(),
      at = advance(length);
    return buffer.toString('utf8', at, at + length);
  };
  const widths = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
  if (buffer.length < 24) throw new Cut();
  if (buffer.toString('latin1', 0, 4) !== 'GGUF') throw new RangeError();
  advance(4);
  if (u32() !== 3) throw new RangeError();
  const count = u64(),
    pairs = u64();
  if (count > 1e6 || pairs > 1e5) throw new RangeError();
  const metadata = {};
  for (let index = 0; index < pairs; index++) {
    const key = text(),
      type = u32();
    if (type === 8) metadata[key] = text();
    else if (type === 9) {
      const element = u32(),
        length = u64();
      if (widths[element]) advance(widths[element] * length);
      else if (element === 8) for (let item = 0; item < length; item++) advance(u64());
      else throw new RangeError();
    } else if (widths[type]) {
      const at = advance(widths[type]);
      if (type === 4) metadata[key] = buffer.readUInt32LE(at);
      else if (type === 5) metadata[key] = buffer.readInt32LE(at);
      else if (type === 7) metadata[key] = buffer.readUInt8(at) !== 0;
      else if (type === 10) metadata[key] = Number(buffer.readBigUInt64LE(at));
    } else throw new RangeError();
  }
  const listed = [];
  for (let index = 0; index < count; index++) {
    const name = text(),
      dimensions = u32();
    if (dimensions > 8) throw new RangeError();
    advance(dimensions * 8 + 4);
    listed.push({ name, offset: u64() });
  }
  const alignment = Number.isInteger(metadata['general.alignment']) ? metadata['general.alignment'] : 32,
    data = Math.ceil(cursor / alignment) * alignment,
    ordered = [...listed].sort((a, b) => a.offset - b.offset),
    tensors = new Map();
  // The bytes of a tensor: up to the next one in the file (its padding with it, 31 bytes at most).
  ordered.forEach((tensor, index) => {
    const end = index + 1 < ordered.length ? ordered[index + 1].offset : fileSize - data;
    tensors.set(tensor.name, Math.max(0, end - tensor.offset));
  });
  return { metadata, tensors };
}

async function readHeader(path, limit) {
  const handle = await open(path, 'r');
  try {
    const size = (await handle.stat()).size;
    // The header of a model with a large vocabulary takes some 10 MB: read wider until it is whole.
    for (let length = Math.min(size, 4 * MIB); ; length = Math.min(size, length * 4)) {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, 0);
      try {
        return { ...parse(buffer.subarray(0, bytesRead), size), size };
      } catch (error) {
        if (!(error instanceof Cut) || length >= size || length >= limit) throw error;
      }
    }
  } finally {
    await handle.close();
  }
}

/**
 * The layout of the model at `path` (any of its parts): { architecture, metadata, tensors (Map name → bytes),
 * size (bytes of its files), files }. null when one of its files cannot be read as a GGUF.
 */
export async function modelLayout(path, { limit = 512 * MIB } = {}) {
  const files = shardPaths(path),
    tensors = new Map();
  let metadata = null,
    size = 0;
  try {
    for (const file of files) {
      const header = await readHeader(file, limit);
      // The first part says what the model is; the others repeat little of it.
      metadata ??= header.metadata;
      for (const [name, bytes] of header.tensors) tensors.set(name, bytes);
      size += header.size;
    }
  } catch {
    return null;
  }
  const architecture = typeof metadata['general.architecture'] === 'string' ? metadata['general.architecture'] : '';
  return { architecture, metadata, tensors, size, files };
}
