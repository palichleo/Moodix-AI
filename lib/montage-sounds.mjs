/**
 * (0.6.517) The sounds brought from the computer for the bobines of a project: a file dropped on the track « Audio »
 * of the Bobine is a sound of that bobine, nothing else (« Règle le souci mais intègre-le quand même, c'est
 * obligatoire », 30/11). It is no take: never in the gallery, so neither in « Prises », the Sortie of the Studio,
 * the Archives nor what Moodix AI is told of the takes, and it takes no number « Prise N ».
 *
 * Copied once into the folder of the bobines of its project, `montages/<project>/sons/<id>.wav`, written by the
 * Python of the engine as the one kind of sound the application plays (runner/video/import_sound.py), the file it
 * came from never read again; beside it `<id>.json`: { version, file, name, seconds, rate, channels, wave,
 * createdAt }, its name on the computer and its wave as a take has it (lib/take-film.mjs). A bobine names it by
 * `source: { file: '<id>.wav' }` (lib/montages.mjs). It follows its bobines: a project that goes moves it with them
 * (Montages.moveProject), a bobine in the corbeille or the Archives keeps it.
 *
 * It goes once no bobine of its project names it any more, at a launch of the application (`sweep`), a week at
 * least after the last time a bobine that named it was kept (each keeping touches the files it names and those the
 * « Annuler » of its page could bring back, `touch`): never while a step of « Annuler » may still lay it again.
 */
import { randomUUID } from 'node:crypto';
import {
  copyFile,
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  rm,
  rmdir,
  stat,
  utimes,
} from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { problem } from './engine.mjs';
import { projectId } from './projects.mjs';
import { SOUND_FILE } from './montages.mjs';
import { waveOf } from './take-film.mjs';
import { atomicFile, plainFolder, renameWithRetry } from './update-files.mjs';
import { BOOTSTRAP } from './video-still.mjs';

/** The largest file taken: a sound of two hours, a video of a film too (its sound alone is kept). */
export const IMPORT_LIMIT = 512 * 1024 ** 2;
/** What may be dropped: the sounds runner/video/film.py reads, and the videos (their sound alone). */
export const IMPORT_EXTENSIONS = ['.wav', '.mp3', '.flac', '.ogg', '.oga', '.opus', '.m4a', '.aac']
  .concat(['.mp4', '.webm', '.mov', '.mkv']);
// A week without a bobine that names it, at a launch: then it goes.
const UNUSED_MS = 7 * 24 * 60 * 60 * 1000;
// What a write stopped half-way left (atomicFile, renameWithRetry): gone at a launch a day later.
const LEFT_MS = 24 * 60 * 60 * 1000;
const KEPT = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.(wav|json)$/;
// Where a film being exported reads them, in the folder of the outputs (MontageSounds.lender).
const LENT = '.sons-importes';

/** Its name on the computer, checked: what the piece of the timeline shows. */
export function soundName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 255 || /[\\/\x00-\x1f\x7f]/.test(name)) throw problem('Nom de fichier invalide.');
  if (!IMPORT_EXTENSIONS.includes(extname(name).toLowerCase()))
    throw problem('Déposez un son (MP3, WAV, FLAC, OGG, M4A…) ou une vidéo dont le son sera gardé.', 415);
  return name;
}

/**
 * The sound of `input` written as the WAV `output`, its wave as `wave` (runner/video/import_sound.py): { seconds,
 * rate, channels }. As the film of a take is read (lib/take-film.mjs): a command of the Python of the engine on the
 * processor, which ends, no model loaded. Its refusal (no sound, a silent one, a file that cannot be read) is the
 * last line it wrote, in the user's words.
 */
export async function convertSound({ python, root, input, output, wave, env = process.env, run, timeoutMs = 600000 }) {
  if (!python || typeof run !== 'function')
    throw Error(
      'l’environnement de génération n’est pas installé (Paramètres › Application › Ordinateur et moteurs)',
    );
  let done;
  try {
    done = await run(
      python,
      ['-s', '-c', BOOTSTRAP, resolve(root), 'import-sound', '--input', input, '--output', output, '--wave', wave],
      {
        cwd: resolve(root),
        // (As film.py: NumPy sets aside no buffer for each thread of the processor.)
        env: { ...env, PYTHONIOENCODING: 'utf-8', PYTHONNOUSERSITE: '1', OPENBLAS_NUM_THREADS: '1' },
        signal: AbortSignal.timeout(timeoutMs),
      },
    );
  } catch (error) {
    if (error?.name === 'TimeoutError') throw Error('la lecture du fichier a dépassé le délai');
    if (error?.code === 'ENOENT') throw Error('le Python du moteur de génération est introuvable');
    const reason = String(error?.message || '')
      .trim()
      .split(/\r?\n/)
      .at(-1);
    throw Error(reason || 'le fichier n’a pas pu être lu');
  }
  let result = null;
  try {
    result = JSON.parse(String(done?.stdout ?? '').trim().split(/\r?\n/).at(-1));
  } catch {}
  if (!(result?.seconds > 0) || !Number.isInteger(result.rate) || ![1, 2].includes(result.channels))
    throw Error('le son importé est illisible');
  return { seconds: result.seconds, rate: result.rate, channels: result.channels };
}

const missing = error => error?.code === 'ENOENT';

export class MontageSounds {
  /**
   * `dir`: the folder of the bobines (lib/montages.mjs). `workDir`: a folder of the application where a file sent
   * waits while it is read, then goes. `convert(input, output, wave)`: what writes its sound (convertSound, by the
   * engine: GenerationService.importSound).
   */
  constructor({ dir, workDir, convert }) {
    this.dir = dir;
    this.workDir = workDir;
    this.convert = convert;
  }
  #folder(project) {
    return join(this.dir, projectId(project), 'sons');
  }
  /**
   * A file sent by the page (`stream`, `length` bytes as it says), named `name` on the computer, brought into the
   * bobines of `project`: { file, name, seconds }. What was sent goes in every case, read or refused.
   */
  async add(stream, { project, name, length, limit = IMPORT_LIMIT }) {
    name = soundName(name);
    const folder = this.#folder(project),
      large = () => problem(`Fichier trop volumineux : ${Math.round(IMPORT_LIMIT / 1024 ** 2)} Mo au plus.`, 413);
    if (Number(length) > limit) throw large();
    await plainFolder(this.workDir, true);
    const work = await mkdtemp(join(resolve(this.workDir), 'import-'));
    try {
      const input = join(work, 'source' + extname(name).toLowerCase()),
        handle = await open(input, 'wx', 0o600);
      let size = 0;
      try {
        for await (const chunk of stream) {
          size += chunk.length;
          if (size > limit) throw large();
          await handle.writeFile(chunk);
        }
      } finally {
        await handle.close();
      }
      if (!size) throw problem('Ce fichier est vide.');
      const output = join(work, 'sound.wav'),
        waveFile = join(work, 'wave.json');
      let result;
      try {
        result = await this.convert(input, output, waveFile);
      } catch (error) {
        throw error.status ? error : problem(sentence(error.message), 422);
      }
      const wave = waveOf(JSON.parse(await readFile(waveFile, 'utf8')));
      if (!wave) throw problem('L’onde du son importé est illisible.', 500);
      const id = randomUUID(),
        record = {
          version: 1,
          file: id + '.wav',
          name,
          seconds: result.seconds,
          rate: result.rate,
          channels: result.channels,
          wave,
          createdAt: new Date().toISOString(),
        };
      await mkdir(folder, { recursive: true });
      // The sound first, then what says it: a sound without its card goes at a launch, never a card without sound.
      await renameWithRetry(output, join(folder, record.file)).catch(async error => {
        if (error.code !== 'EXDEV') throw error;
        await copyFile(output, join(folder, record.file));
      });
      await atomicFile(join(folder, id + '.json'), JSON.stringify(record));
      return { file: record.file, name, seconds: record.seconds };
    } finally {
      if (dirname(work) === resolve(this.workDir)) await rm(work, { recursive: true, force: true }).catch(() => {});
    }
  }
  /** What is kept of the sound `file` of `project`: { file, name, seconds, rate, channels, wave, createdAt }. */
  async info(project, file) {
    if (!SOUND_FILE.test(file ?? '')) throw problem('Son importé invalide.');
    let text;
    try {
      text = await readFile(join(this.#folder(project), file.slice(0, -4) + '.json'), 'utf8');
    } catch (error) {
      if (missing(error)) throw problem('Ce son importé n’est plus sur le disque.', 404);
      throw error;
    }
    const record = JSON.parse(text);
    if (record?.file !== file || typeof record.name !== 'string' || !(record.seconds > 0) || !waveOf(record.wave))
      throw problem('Ce son importé est abîmé.', 500);
    return record;
  }
  /** The sounds kept for the bobines of `project`: { file, name, seconds } each, the last brought first. */
  async list(project) {
    const names = await readdir(this.#folder(project)).catch(error => (missing(error) ? [] : Promise.reject(error)));
    const found = [];
    for (const name of names) {
      if (KEPT.exec(name)?.[2] !== 'wav') continue;
      try {
        const record = await this.info(project, name);
        found.push({ file: record.file, name: record.name, seconds: record.seconds, createdAt: record.createdAt });
      } catch {
        // One that cannot be read leaves the others: its piece says it is gone.
      }
    }
    return found.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }
  /**
   * The file of the sound `file` of `project`, checked: a file, no symbolic link. (Lent to a film being exported, it
   * has a second name for that time: `lender`.)
   */
  async path(project, file) {
    if (!SOUND_FILE.test(file ?? '')) throw problem('Son importé invalide.');
    const path = join(this.#folder(project), file);
    const info = await lstat(path).catch(error => {
      if (missing(error)) throw problem('Ce son importé n’est plus sur le disque.', 404);
      throw error;
    });
    if (!info.isFile() || info.isSymbolicLink()) throw problem('Son importé invalide.');
    return path;
  }
  /**
   * What a film of the bobines of `project` reads its imported sounds by while it is exported: the engine reads only
   * files of the folder of the outputs (runner/video/montage.py), so each one gets a second name there for that time,
   * `<outputs>/.sons-importes/<export>/` (a hard link, else a copy), gone with `release()` (or at the next launch:
   * `sweep`). `path(file)`: that name.
   */
  lender(project, outputDir) {
    const folder = join(outputDir, LENT, randomUUID());
    let made = false;
    return {
      path: async file => {
        const from = await this.path(project, file),
          to = join(folder, file);
        if (!made) await mkdir(folder, { recursive: true });
        made = true;
        await link(from, to).catch(async error => {
          if (error.code === 'EEXIST') return;
          await copyFile(from, to);
        });
        return to;
      },
      release: async () => {
        if (!made) return;
        await rm(folder, { recursive: true, force: true }).catch(() => {});
        await rmdir(dirname(folder)).catch(() => {});
      },
    };
  }
  /** Its file opened for the page (lib/resource-media.mjs): { handle, info, mime }. */
  async media(project, file) {
    const handle = await open(await this.path(project, file), 'r');
    try {
      const info = await handle.stat();
      if (!info.isFile() || !info.size) throw problem('Son importé invalide.');
      return { handle, info, mime: 'audio/wav' };
    } catch (error) {
      await handle.close();
      throw error;
    }
  }
  /** The sounds `files` of `project` named by a bobine kept now: a week more before they may go (`sweep`). */
  async touch(project, files) {
    const at = new Date();
    for (const file of new Set(files)) {
      if (!SOUND_FILE.test(file ?? '')) continue;
      await utimes(join(this.#folder(project), file.slice(0, -4) + '.json'), at, at).catch(() => {});
    }
  }
  /**
   * At a launch: the sounds no bobine names any more (`used(project)`: the files its bobines name, in the corbeille
   * and the Archives too, or null when one of them cannot be read: nothing goes in that project then), a week after
   * the last time a bobine that named one was kept; and what a write stopped half-way left, the names lent to a film
   * an export stopped short left in `outputDir` too (no film is exported at a launch). What went: [{ project, file }].
   */
  async sweep(used, { now = Date.now(), outputDir = null } = {}) {
    const gone = [];
    if (outputDir) await rm(join(outputDir, LENT), { recursive: true, force: true }).catch(() => {});
    const entries = await readdir(this.dir, { withFileTypes: true }).catch(error =>
      missing(error) ? [] : Promise.reject(error),
    );
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      let folder, names;
      try {
        folder = this.#folder(entry.name);
        names = await readdir(folder);
      } catch {
        continue;
      }
      const named = await used(entry.name).catch(() => null);
      if (!named) continue;
      const ids = new Set();
      for (const name of names) {
        const found = KEPT.exec(name);
        if (found) ids.add(found[1]);
        else if (name.endsWith('.tmp')) {
          const left = await stat(join(folder, name)).catch(() => null);
          if (left && now - left.mtimeMs > LEFT_MS) await rm(join(folder, name), { force: true }).catch(() => {});
        }
      }
      for (const id of ids) {
        const file = id + '.wav';
        if (named.has(file)) continue;
        const card = await stat(join(folder, id + '.json')).catch(() => null),
          sound = card ? null : await stat(join(folder, file)).catch(() => null),
          since = (card ?? sound)?.mtimeMs;
        if (since === undefined || now - since <= UNUSED_MS) continue;
        // The sound first: a card left alone says nothing and goes at the next launch.
        const removed = await rm(join(folder, file), { force: true }).then(() => true, () => false);
        if (!removed) continue;
        await rm(join(folder, id + '.json'), { force: true }).catch(() => {});
        gone.push({ project: entry.name, file });
      }
    }
    return gone;
  }
}

/** A reason of the engine as a sentence of the page: its capital, its full stop. */
function sentence(text) {
  const said = String(text || 'le fichier n’a pas pu être lu').trim();
  return said.charAt(0).toUpperCase() + said.slice(1) + (/[.!?…]$/.test(said) ? '' : '.');
}
