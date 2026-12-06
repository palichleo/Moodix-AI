/**
 * (0.6.623) Several takes chosen in the Archives downloaded at once (« Télécharger »): one ZIP of their files as they
 * are, without compression (pictures, clips and sounds are compressed already), each read whole in its turn. Written
 * by Node alone, no dependency: a local header and the bytes of each file, then the central directory and its end.
 * No ZIP64: an archive past ZIP_LIMIT is refused before it is begun.
 */
import { crc32 } from 'node:zlib';
import { open } from 'node:fs/promises';
import { once } from 'node:events';

/** The largest archive written: under 4 GiB, room kept for its headers. */
export const ZIP_LIMIT = 0xffffffff - 16 * 1024 * 1024;
/** The most takes in one archive (a ZIP without ZIP64 holds 65 535 files). */
export const ZIP_FILES = 5000;

/** The length of the archive of `files` ([{ name, size }]), known before it is written (its Content-Length). */
export function zipLength(files) {
  return files.reduce((total, file) => total + 30 + 46 + 2 * Buffer.byteLength(file.name, 'utf8') + file.size, 22);
}

/** The names of the files in the archive, in their order: each its own; a second « nuit.png », « nuit (2).png ». */
export function zipNames(names) {
  const taken = new Set();
  return names.map(name => {
    const dot = name.lastIndexOf('.'),
      stem = dot > 0 ? name.slice(0, dot) : name,
      extension = dot > 0 ? name.slice(dot) : '';
    let given = name,
      count = 1;
    while (taken.has(given.toLowerCase())) given = `${stem} (${++count})${extension}`;
    taken.add(given.toLowerCase());
    return given;
  });
}

/** The time and the day of `date` (local), as a ZIP writes them (from 1980). */
function dosOf(date) {
  const when = date instanceof Date && Number.isFinite(date.getTime()) && date.getFullYear() >= 1980 ? date : new Date(1980, 0, 1);
  return {
    time: (when.getHours() << 11) | (when.getMinutes() << 5) | Math.floor(when.getSeconds() / 2),
    day: ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate(),
  };
}

/** Sends the archive until the response drains or the client disconnects. */
export async function sendZip(response, files) {
  const controller = new AbortController();
  const close = () => controller.abort();
  response.once('close', close);
  try {
    await writeZip(files, async bytes => {
      if (response.destroyed) close();
      controller.signal.throwIfAborted();
      if (!response.write(bytes)) await once(response, 'drain', { signal: controller.signal });
    });
  } finally {
    response.off('close', close);
  }
}

/**
 * Writes the archive of `files` ([{ name, path, size, date }]) through `write(bytes)`, which resolves once it may go on
 * (the answer of the server drained). A file whose size changed since it was measured stops it: thrown.
 */
export async function writeZip(files, write) {
  const entries = [];
  let offset = 0;
  for (const file of files) {
    const handle = await open(file.path, 'r');
    let bytes;
    try {
      bytes = await handle.readFile();
    } finally {
      await handle.close();
    }
    if (bytes.length !== file.size) throw new Error('Un fichier a changé pendant la préparation de l’archive.');
    const name = Buffer.from(file.name, 'utf8'),
      crc = crc32(bytes),
      { time, day } = dosOf(file.date),
      head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    // Its name in UTF-8 (bit 11), stored as it is (method 0).
    head.writeUInt16LE(0x0800, 6);
    head.writeUInt16LE(0, 8);
    head.writeUInt16LE(time, 10);
    head.writeUInt16LE(day, 12);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(bytes.length, 18);
    head.writeUInt32LE(bytes.length, 22);
    head.writeUInt16LE(name.length, 26);
    head.writeUInt16LE(0, 28);
    await write(Buffer.concat([head, name]));
    await write(bytes);
    entries.push({ name, crc, size: bytes.length, time, day, offset });
    offset += 30 + name.length + bytes.length;
  }
  const directory = entries.map(entry => {
    const row = Buffer.alloc(46);
    row.writeUInt32LE(0x02014b50, 0);
    row.writeUInt16LE(20, 4);
    row.writeUInt16LE(20, 6);
    row.writeUInt16LE(0x0800, 8);
    row.writeUInt16LE(0, 10);
    row.writeUInt16LE(entry.time, 12);
    row.writeUInt16LE(entry.day, 14);
    row.writeUInt32LE(entry.crc, 16);
    row.writeUInt32LE(entry.size, 20);
    row.writeUInt32LE(entry.size, 24);
    row.writeUInt16LE(entry.name.length, 28);
    row.writeUInt32LE(entry.offset, 42);
    return Buffer.concat([row, entry.name]);
  });
  const size = directory.reduce((total, row) => total + row.length, 0),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  await write(Buffer.concat([...directory, end]));
}
