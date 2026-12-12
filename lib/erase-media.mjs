/**
 * (0.6.871) What a take erased for good leaves on the disk, taken away with it (Léo, 12/12: « Il faut pas une seule
 * trace de ce qui a été supprimé »): its file in the folder of the outputs, the picture beside an object in 3D, the
 * manifest the engine wrote of it (`data/output-manifests/<name>.json`, its job and its prompt), the lines of the journal
 * of the generations of that job, and the caches made from the prompts (cleared whole: nothing in them says whose).
 *
 * Never anything else, and never in doubt. A file goes only:
 * - as `generatedFile` finds it (lib/generated-media.mjs): in the folder of the outputs, in one of its own folders, no
 *   link on its way, a kind of creation (never a take of an earlier ComfyUI, which names none of them);
 * - one name for one file (`nlink` 1): never a file linked from elsewhere;
 * - named by no other take, alive or in a bin (Gallery.citedSources); a folder of the history that cannot be read is a
 *   doubt: nothing goes while it lasts.
 *
 * What Windows holds an instant (a player, the indexer: EPERM, EBUSY, EACCES) is tried again about a second, then kept
 * in `data/effacements.json` (their folder and their name, nothing else) and tried again at each launch and each pass of
 * the bins, checked again each time. The take itself has left the bin already.
 */
import { lstat, readFile, rm, unlink } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { join } from 'node:path';
import { generatedFile, objectPicture } from './generated-media.mjs';
import { sourceKey } from './gallery.mjs';
import { atomicFile } from './update-files.mjs';

const QUEUE = 'effacements.json';
const HELD = ['EPERM', 'EBUSY', 'EACCES'];
const JOB = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// The name of a manifest of the engine: that of its creation, without its extension (runner/media.py manifest_path).
const MANIFEST_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/;
/** The caches made from the prompts (lib/maquette.mjs, runner/models/conditioning.py), under the folder of the data. */
export const PROMPT_CACHES = [
  ['generation-cache', 'conditioning'],
  ['generation-cache', 'scenes'],
  ['runner-input', 'maquette'],
];

/** A source as the queue keeps it: its folder and its name. Null for anything else. */
function kept(source) {
  if (!source || typeof source.filename !== 'string' || typeof source.subfolder !== 'string') return null;
  return { subfolder: source.subfolder, filename: source.filename };
}

export class MediaEraser {
  /**
   * `cited()`: what the history still names (Gallery.citedSources). `busy()`: a creation under way (the journal of the
   * generations and the caches wait for its end). `unlinkFile`: in place of fs.unlink (a test holds a file).
   */
  constructor({ outputDir, dataDir, cited, busy = () => false, unlinkFile = unlink, retries = 12, log = console.error }) {
    this.outputDir = outputDir;
    this.dataDir = dataDir;
    this.cited = cited;
    this.busy = busy;
    this.unlinkFile = unlinkFile;
    this.retries = retries;
    this.log = log;
    this.path = join(dataDir, QUEUE);
    this.pending = Promise.resolve();
  }

  async #read() {
    try {
      const stored = JSON.parse(await readFile(this.path, 'utf8'));
      return {
        files: Array.isArray(stored?.files) ? stored.files.map(kept).filter(Boolean) : [],
        jobs: Array.isArray(stored?.jobs) ? stored.jobs.filter(job => typeof job === 'string' && JOB.test(job)) : [],
        caches: stored?.caches === true,
      };
    } catch {
      return { files: [], jobs: [], caches: false };
    }
  }

  async #write(queue) {
    if (!queue.files.length && !queue.jobs.length && !queue.caches) return rm(this.path, { force: true });
    await atomicFile(this.path, JSON.stringify({ version: 1, ...queue }));
  }

  #queue(work) {
    const run = this.pending.then(work);
    this.pending = run.catch(() => {});
    return run;
  }

  /**
   * The files of `sources` to erase, kept on the disk: before their takes leave the history (a stop meanwhile leaves
   * them to the next pass, never on the disk for good), erased by drain() once they have left it.
   */
  forget(sources) {
    return this.#queue(async () => {
      const queue = await this.#read(),
        known = new Set(queue.files.map(sourceKey));
      for (const source of sources) {
        const file = kept(source);
        if (file && !known.has(sourceKey(file))) {
          queue.files.push(file);
          known.add(sourceKey(file));
        }
      }
      queue.caches = true;
      await this.#write(queue);
    });
  }

  /** What waits in the queue, erased if it may be now: { erased, waiting }. */
  drain() {
    return this.#queue(async () => {
      const queue = await this.#read();
      const erased = [],
        waiting = [];
      if (queue.files.length) {
        const { keys, texts, doubt } = await this.cited();
        if (doubt) this.log('Effacement remis : un dossier de l’historique ne peut pas être lu.');
        for (const file of queue.files) {
          if (doubt) {
            waiting.push(file);
            continue;
          }
          if (keys.has(sourceKey(file)) || texts.some(text => text.includes(file.filename))) {
            this.log(`Fichier gardé, une autre prise le nomme : ${file.subfolder}/${file.filename}`);
            continue;
          }
          const result = await this.#erase(file, queue.jobs);
          if (result === 'held') waiting.push(file);
          else if (result === 'erased') erased.push(file);
        }
      }
      queue.files = waiting;
      if ((queue.jobs.length || queue.caches) && !this.busy()) {
        await this.#cleanJournal(queue.jobs);
        queue.jobs = [];
        if (queue.caches) {
          for (const parts of PROMPT_CACHES)
            await rm(join(this.dataDir, ...parts), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(
              error => this.log('Cache non vidé :', error.message),
            );
          queue.caches = false;
        }
      }
      await this.#write(queue);
      return { erased, waiting };
    });
  }

  /** One file and what goes with it: 'erased', 'held' (Windows refuses it: tried again later), or 'kept' (never). */
  async #erase(file, jobs) {
    const descriptor = { ...file, type: 'output' };
    let path;
    try {
      ({ path } = await generatedFile(this.outputDir, descriptor));
    } catch (error) {
      if (error.status !== 404) {
        this.log(`Fichier gardé, son chemin n’est pas sûr : ${file.subfolder}/${file.filename}`);
        return 'kept';
      }
      path = null;
    }
    if (path) {
      const info = await lstat(path);
      if (!info.isFile() || info.nlink !== 1) {
        this.log(`Fichier gardé, il a plusieurs noms : ${file.subfolder}/${file.filename}`);
        return 'kept';
      }
    }
    // The picture beside an object in 3D, checked the same way.
    const pictureOf = objectPicture(descriptor);
    let picture = null;
    if (pictureOf)
      try {
        picture = (await generatedFile(this.outputDir, pictureOf)).path;
        const info = await lstat(picture);
        if (!info.isFile() || info.nlink !== 1) picture = null;
      } catch {
        picture = null;
      }
    // The manifest of the engine, named after the creation, in its own folder: its job is read before it goes.
    const name = file.filename.replace(/\.[^.]+$/, ''),
      manifest = MANIFEST_NAME.test(name) ? join(this.dataDir, 'output-manifests', name + '.json') : null;
    let job = null,
      manifestPath = null;
    if (manifest)
      try {
        const info = await lstat(manifest);
        if (info.isFile() && info.nlink === 1) {
          manifestPath = manifest;
          const stored = JSON.parse(await readFile(manifest, 'utf8'));
          if (typeof stored?.jobId === 'string' && JOB.test(stored.jobId)) job = stored.jobId;
        }
      } catch {
        // Absent (a take of the voice, an image brought in), or no JSON: the file goes all the same if it is one.
      }
    for (const target of [path, picture, manifestPath].filter(Boolean)) {
      const gone = await this.#unlink(target);
      if (gone === 'held') return 'held';
    }
    if (job && !jobs.includes(job)) jobs.push(job);
    return 'erased';
  }

  async #unlink(path) {
    for (let attempt = 0; ; attempt++)
      try {
        await this.unlinkFile(path);
        return 'erased';
      } catch (error) {
        if (error.code === 'ENOENT') return 'erased';
        if (!HELD.includes(error.code)) throw error;
        if (attempt >= this.retries) return 'held';
        await delay(Math.min(100, 25 * (attempt + 1)));
      }
  }

  /**
   * The lines of the journal of the generations (`data/generation-journal.jsonl`, runner/journal.py) of the jobs `jobs`:
   * from the line that starts each (`event: 'start'`, its `job`) to the next start, the engine making one at a time.
   */
  async #cleanJournal(jobs) {
    if (!jobs.length) return;
    const path = join(this.dataDir, 'generation-journal.jsonl');
    let text;
    try {
      text = await readFile(path, 'utf8');
    } catch {
      return;
    }
    const wanted = new Set(jobs),
      lines = text.split('\n'),
      kept = [];
    let dropping = false;
    for (const line of lines) {
      let entry = null;
      try {
        entry = line ? JSON.parse(line) : null;
      } catch {}
      if (entry?.event === 'start') dropping = wanted.has(entry.job);
      if (!dropping) kept.push(line);
    }
    if (kept.length !== lines.length) await atomicFile(path, kept.join('\n'));
  }
}
