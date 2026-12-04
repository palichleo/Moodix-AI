import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { problem } from './engine.mjs';
import { atomicFile } from './update-files.mjs';
import { waveOf } from './take-film.mjs';

/**
 * Small pictures of the creations, shown where the original would be shrunk anyway: the cover
 * of a project, a banner or a card of the Studio, a tile while its original loads. The page
 * makes them (it has the original decoded, of an image as of a video) and sends them here once;
 * the server has no image library and only keeps the files.
 * (0.6.459, Bobine Pro) Beside them, the film of a take on the timeline of the Bobine, read once by the server
 * from its file (lib/take-film.mjs): the loudness of its sound (`<key>.wave.json`, with how many pictures its
 * strip has) and, for a video, pictures taken along it (`<key>.strip.jpg`).
 */
const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const KEY = new RegExp(`^${ID}\\.${ID}\\.\\d{1,3}$`);
const MAX_BYTES = 400 * 1024;
const FILM = '.wave.json',
  STRIP = '.strip.jpg',
  MAX_STRIP = 2 * 1024 * 1024;
// (0.6.598) The colours of the thumbnails, all in one file beside them (10 000 takes, 10 000 files otherwise), and
// how long after a change it is written: the page sends those of the takes that have none one after the other.
const COLORS = 'colors.json',
  COLORS_LATER_MS = 1000,
  COLOR = /^#[0-9a-f]{6}$/;

/**
 * (0.6.598) The colours of a thumbnail as the page gives them, for the gradient it draws while a take loads: 2 to 4
 * `#rrggbb` in small letters, a list or the words of `X-Colors` (separated by commas). Anything else: null.
 */
export function thumbnailColors(value) {
  const list = typeof value === 'string' ? value.split(',') : value;
  if (!Array.isArray(list) || list.length < 2 || list.length > 4) return null;
  return list.every(color => typeof color === 'string' && COLOR.test(color)) ? [...list] : null;
}

export class Thumbnails {
  constructor(directory) {
    this.directory = directory;
    this.known = new Set();
    // When each was written: in its address, so that one made again is asked for anew.
    this.versions = new Map();
    // (0.6.459) The takes whose film is kept.
    this.films = new Set();
    // (0.6.598) The colours of each thumbnail that has some (thumbnailColors), kept in COLORS.
    this.palette = new Map();
    this.colorsChanged = false;
    this.colorsTimer = null;
    this.colorsWrite = Promise.resolve();
  }

  /** The name a thumbnail is kept under: its conversation, its run and the output in that run. */
  static key(conversationId, runId, index = 0) {
    const key = `${conversationId}.${runId}.${Number(index)}`;
    if (!KEY.test(key)) throw problem('Vignette invalide.');
    return key;
  }

  /** Reads what is on the disk, once: has() then answers from memory. */
  async load() {
    // (0.6.598) The colours first: a file that cannot be read gives none, each made again by the page.
    try {
      const kept = JSON.parse(await readFile(join(this.directory, COLORS), 'utf8'));
      for (const [key, colors] of Object.entries(kept?.version === 1 && kept.colors ? kept.colors : {}))
        if (KEY.test(key) && thumbnailColors(colors)) this.palette.set(key, thumbnailColors(colors));
    } catch {}
    try {
      for (const name of await readdir(this.directory)) {
        if (name.endsWith(FILM) && KEY.test(name.slice(0, -FILM.length))) {
          this.films.add(name.slice(0, -FILM.length));
          continue;
        }
        const key = name.slice(0, -4);
        if (!name.endsWith('.jpg') || !KEY.test(key)) continue;
        this.known.add(key);
        await this.#stamp(key);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    return this;
  }

  has(key) {
    return this.known.has(key);
  }

  /** A number that changes when the thumbnail is written again (the time it was written). */
  version(key) {
    return this.versions.get(key) ?? 0;
  }

  async #stamp(key) {
    try {
      this.versions.set(key, Math.floor((await stat(join(this.directory, key + '.jpg'))).mtimeMs));
    } catch {
      this.versions.set(key, 0);
    }
  }

  /**
   * Keeps a JPEG the page made. Written once: a creation does not change. `replace`: made again,
   * the one kept being black (a frame the browser had not decoded, before 0.5.125).
   */
  async write(key, bytes, { replace = false } = {}) {
    if (!KEY.test(key)) throw problem('Vignette invalide.');
    if (!Buffer.isBuffer(bytes) || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff)
      throw problem('Une vignette est une image JPEG.');
    if (bytes.length > MAX_BYTES) throw problem('Vignette trop lourde.', 413);
    if (this.known.has(key) && !replace) return false;
    await mkdir(this.directory, { recursive: true });
    await atomicFile(join(this.directory, key + '.jpg'), bytes);
    // (0.6.598) Made again: the colours of the one it replaces are no longer its own.
    if (this.known.has(key) && this.palette.delete(key)) this.#colorsLater();
    this.known.add(key);
    await this.#stamp(key);
    return true;
  }

  /** (0.6.598) The colours of the thumbnail `key` (thumbnailColors), or undefined. */
  colors(key) {
    return this.palette.get(key);
  }

  /** (0.6.598) Keeps the colours of the thumbnail `key` (2 to 4 `#rrggbb`), written a moment later with the others. */
  paint(key, colors) {
    if (!KEY.test(key)) throw problem('Vignette invalide.');
    const checked = thumbnailColors(colors);
    if (!checked) throw problem('Couleurs de vignette invalides.');
    if (this.palette.get(key)?.join() === checked.join()) return;
    this.palette.set(key, checked);
    this.#colorsLater();
  }

  /** (0.6.598) The colours written COLORS_LATER_MS after the last change, all at once. */
  #colorsLater() {
    this.colorsChanged = true;
    if (this.colorsTimer) return;
    this.colorsTimer = setTimeout(() => {
      this.colorsTimer = null;
      void this.flush();
    }, COLORS_LATER_MS);
    this.colorsTimer.unref?.();
  }

  /** (0.6.598) The colours changed written now (a closing asks it): one file, replaced whole (atomicFile). */
  flush() {
    clearTimeout(this.colorsTimer);
    this.colorsTimer = null;
    this.colorsWrite = this.colorsWrite.then(async () => {
      if (!this.colorsChanged) return;
      this.colorsChanged = false;
      try {
        await mkdir(this.directory, { recursive: true });
        const kept = { version: 1, colors: Object.fromEntries(this.palette) };
        await atomicFile(join(this.directory, COLORS), JSON.stringify(kept));
      } catch (error) {
        // Tried again with the next change; lost, the page makes them again.
        this.colorsChanged = true;
        console.error('Couleurs des vignettes non enregistrées :', error.message);
      }
    });
    return this.colorsWrite;
  }

  async read(key) {
    if (!this.known.has(key)) throw problem('Vignette introuvable.', 404);
    try {
      return await readFile(join(this.directory, key + '.jpg'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      this.known.delete(key);
      this.versions.delete(key);
      throw problem('Vignette introuvable.', 404);
    }
  }

  /** (0.6.459) The film of a take kept: { wave, frames } (no pictures for a sound: 0), or null. */
  async film(key) {
    if (!this.films.has(key)) return null;
    try {
      const kept = JSON.parse(await readFile(join(this.directory, key + FILM), 'utf8')),
        wave = waveOf(kept);
      if (wave && Number.isInteger(kept.frames) && kept.frames >= 0 && kept.frames <= 96) return { wave, frames: kept.frames };
    } catch (error) {
      if (error.code && error.code !== 'ENOENT') throw error;
    }
    // Gone, or not what was written: read again from the take.
    this.films.delete(key);
    return null;
  }

  /** Keeps the film of a take (lib/take-film.mjs): its wave and the number of pictures of its strip, then the strip. */
  async keepFilm(key, { wave, strip = null, frames = 0 }) {
    if (!KEY.test(key)) throw problem('Vignette invalide.');
    const read = waveOf(wave);
    if (!read) throw problem('Onde invalide.');
    if (strip && (!Buffer.isBuffer(strip) || strip[0] !== 0xff || strip[1] !== 0xd8 || strip[2] !== 0xff))
      throw problem('Une bande d’images est une image JPEG.');
    if (strip && strip.length > MAX_STRIP) throw problem('Bande d’images trop lourde.', 413);
    if (strip && !(Number.isInteger(frames) && frames > 0 && frames <= 96)) throw problem('Bande d’images invalide.');
    await mkdir(this.directory, { recursive: true });
    // (The strip first: a wave kept says its strip is there.)
    if (strip) await atomicFile(join(this.directory, key + STRIP), strip);
    await atomicFile(join(this.directory, key + FILM), JSON.stringify({ ...read, frames: strip ? frames : 0 }));
    this.films.add(key);
  }

  /** The strip of pictures of the film of a video. */
  async strip(key) {
    if (!this.films.has(key)) throw problem('Images introuvables.', 404);
    try {
      return await readFile(join(this.directory, key + STRIP));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      throw problem('Images introuvables.', 404);
    }
  }

  /**
   * The thumbnails of a conversation (of every one, without it), or of one of its creations (`runId`:
   * a take removed from the Studio; kept, its thumbnail stayed the cover of its conversation).
   */
  async forget(conversationId = null, runId = null, outputIndex) {
    const start = conversationId ? conversationId + '.' + (runId ? runId + '.' : '') : '';
    const matches = outputIndex === undefined ? key => key.startsWith(start) : key => key === start + outputIndex;
    for (const key of [...this.known]) {
      if (!matches(key)) continue;
      this.known.delete(key);
      this.versions.delete(key);
      await rm(join(this.directory, key + '.jpg'), { force: true });
    }
    // (0.6.459) Their films with them.
    for (const key of [...this.films]) {
      if (!matches(key)) continue;
      this.films.delete(key);
      await rm(join(this.directory, key + FILM), { force: true });
      await rm(join(this.directory, key + STRIP), { force: true });
    }
    // (0.6.598) And their colours.
    const painted = [...this.palette.keys()].filter(matches);
    for (const key of painted) this.palette.delete(key);
    if (painted.length) this.#colorsLater();
  }
}
