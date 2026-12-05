/**
 * (Studio et Bobine réunis, étape 4: « Exporter tout seul ») The files of a bobine, kept by the server by itself: no
 * button any more. In a folder of its own under `bobines` in the folder of the outputs, named after it, where « Un
 * fichier par prise » put the takes of a bobine (lib/montage-export.mjs):
 * - each take of the bobine that is a video or a sound, alone, as soon as it is made: a video as the film shows it (its
 *   part, its frame, at the size of the bobine), a sound its part at its volume, « Prise 12.mp4 », « Prise 14.wav »
 *   (its number in the project, as the Studio says it). An image is no file of its own, a take to create has none yet,
 *   and a sound brought from the computer is a file of the user's already;
 * - from two things on (its takes, its images, the sounds heard), the whole bobine in one file, its sound included,
 *   named after it: « Le renard en hiver.mp4 ». Each change writes the new one beside, then puts it in the place of
 *   the old one in one rename: never a moment without one, never a version more. It is no take: neither the gallery
 *   nor the Archives know it (the film of « Un seul fichier » was one, kept in a conversation).
 * Beside them `.bobine.json` (REEL_MANIFEST): what each was made from (its `print`), read again at each launch, where
 * what no longer matches its bobine is made again, in the background.
 *
 * The work never slows a creation: it waits for the end of one, and one that starts stops it (it starts again after).
 * It runs in a command of its own on the processor, at its lowest priority (cpuEncoder), never in the engine: the
 * engine answers one request after the other and refuses a creation while it assembles a film
 * (lib/generation-worker.mjs, lib/tool-runtime.mjs), and only its stop stops a film there, the models it keeps going
 * with it.
 */
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { constants, setPriority } from 'node:os';
import { join, resolve } from 'node:path';
import { problem } from './engine.mjs';
import { takeFiles } from './montage-export.mjs';
import { assemblyOf, montageSeconds, planName, planStarts } from './montages.mjs';
import { creationName } from './output-names.mjs';
import { environmentVariables } from './python-environment.mjs';
import { atomicFile, plainFolder, renameWithRetry } from './update-files.mjs';
import { folderName, isTodo } from '../public/montage-model.mjs';

/** What the folder of a bobine says of its files. */
export const REEL_MANIFEST = '.bobine.json';
/** Under `bobines`: where a file is written before it takes its place (runner/video/montage.py writes nowhere else). */
export const REEL_WORK = '.en-cours';
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const PRINT = /^[0-9a-f]{64}$/;
// A file being written in REEL_WORK; and the film montage.py writes first in the folder of the outputs itself, named
// as asked (creationName(OWN)): what a stop may leave of them.
const WORK_FILE = /^\d{3}\.(?:mp4|wav)$/;
const OWN = 'bobine-auto';
const LEFT_FILM = /^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d_bobine-auto_[0-9a-f]{4}\.tmp\.mp4$/;
// The file of a take alone: « Prise 12.mp4 », « Prise 14.wav », a second part of the same take « Prise 12 (2).mp4 ».
const TAKE_FILE = /^Prise(?: \d+)?(?: \(\d+\))?\.(?:mp4|wav)$/i;
// Tried again about five seconds while Windows refuses it (a player that holds the file of before).
const RENAME_RETRIES = 50;
const NO_ENGINE = 'Le moteur de génération n’est pas installé : les fichiers de la bobine viendront avec lui.';

const plain = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
/** A file of the folder as a manifest may name it: no folder, nothing Windows refuses, no dot nor space at its ends. */
const fileName = value =>
  typeof value === 'string' &&
  value.length <= 160 &&
  /^[^\x00-\x1f<>:"/\\|?*. ](?:[^\x00-\x1f<>:"/\\|?*]*[^\x00-\x1f<>:"/\\|?*. ])?$/.test(value);
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const printOf = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
/** A source as a fingerprint holds it: a take of the project, or a sound brought from the computer. */
const sourceOf = source =>
  source.file !== undefined
    ? { file: source.file }
    : { conversationId: source.conversationId, runId: source.runId, output: source.output ?? 0 };
/** Seconds as ffmpeg reads them, to the millisecond. */
const seconds = value => String(Math.round(value * 1000) / 1000);
const exists = path =>
  lstat(path).then(
    () => true,
    error => (error.code === 'ENOENT' ? false : Promise.reject(error)),
  );
const held = error => ['EPERM', 'EACCES', 'EBUSY'].includes(error?.code);

/** The folder of a bobine under `bobines`: its name as « Un fichier par prise » writes it (folderName), no dot first */
export function reelFolder(name) {
  return folderName(name).replace(/^[. ]+/, '') || 'Bobine';
}
/** The name of its assembly, without `.mp4`: its own; « (film) » after one that the file of a take could have. */
export function reelFilm(name) {
  const base = reelFolder(name);
  return TAKE_FILE.test(base + '.mp4') ? base + ' (film)' : base;
}

/**
 * The takes of `montage` its folder holds alone, in its order: its videos made, then its sounds that are takes, each
 * with what its file is made from (`print`). `describe(source, label)`: { take, watermarked }, its number in the
 * project and whether it is a film exported with a watermark (none is laid over it again, as exportTakes does), or a
 * refusal: said in `errors`, its file left as it was (`unknown`).
 */
export async function reelTakes(montage, { describe, watermark = 'aucun' }) {
  const starts = planStarts(montage),
    size = { width: montage.width, height: montage.height, fps: montage.fps },
    found = [],
    errors = [];
  const add = async (item, label, print) => {
    try {
      const { take, watermarked } = await describe(item.source, label),
        base = Number.isInteger(take) ? `Prise ${take}` : 'Prise';
      found.push({ ...item, label, base, print: print(watermarked) });
    } catch (error) {
      errors.push(error);
      found.push({ id: item.id, unknown: true });
    }
  };
  for (const [index, plan] of montage.plans.entries()) {
    if (isTodo(plan) || plan.kind !== 'video') continue;
    const { from, to, frame, volume = 1 } = plan,
      source = sourceOf(plan.source),
      item = { id: plan.id, kind: 'video', ext: '.mp4', source: plan.source, plan };
    await add(item, planName(starts[index], plan), own =>
      printOf({ kind: 'video', source, from, to, frame, volume, ...size, watermark: own ? 'aucun' : watermark }),
    );
  }
  for (const [index, sound] of montage.sounds.entries()) {
    // (A sound to create has no file yet; one brought from the computer is no take.)
    if (!sound.source?.runId) continue;
    const { from, to, volume = 1 } = sound,
      source = sourceOf(sound.source);
    await add({ id: sound.id, kind: 'sound', ext: '.wav', source: sound.source, sound }, `Son ${index + 1}`, () =>
      printOf({ kind: 'sound', source, from, to, volume }),
    );
  }
  return { found, errors };
}

/**
 * What the assembly of `montage` is to be: { print, takes } (the ids of its plans), from two things on: its plans,
 * images too, and the sounds heard (one that starts after the end of the film is not, lib/montages.mjs assemblyOf).
 * { keep: true } while a take is still to create: no film is made of a bobine that has one (assemblyOf refuses it), the
 * one made before stays. {} for none.
 */
export function reelFilmOf(montage, watermark = 'aucun') {
  if (montage.plans.some(isTodo)) return { keep: true };
  const total = montageSeconds(montage),
    starts = planStarts(montage),
    heard = montage.sounds.filter(sound => sound.at < total && sound.source);
  if (!montage.plans.length || montage.plans.length + heard.length < 2) return {};
  const { width, height, fps } = montage;
  return {
    print: printOf({
      width,
      height,
      fps,
      watermark,
      plans: montage.plans.map(({ source, kind, from, to, frame, volume = 1 }, index) => ({
        source: sourceOf(source),
        at: starts[index],
        kind,
        from,
        to,
        frame,
        volume,
      })),
      sounds: heard.map(({ source, at, from, to, volume = 1 }) => ({ source: sourceOf(source), at, from, to, volume })),
    }),
    takes: montage.plans.map(plan => plan.id),
  };
}

/**
 * A manifest as it is read, every field checked, nothing else carried over; null when it is none of ours.
 * { version, project, id, name, takes: [{ plan, file, print }] (the takes in the bobine now), kept: [{ file, print }]
 * (files of takes that left it: left as they are), assembly: { file, print, takes } | null, drop: [file] (to go, held
 * by another program when they were to) }.
 */
export function reelManifest(value) {
  if (!plain(value) || value.version !== 1 || !ID.test(value.id ?? '')) return null;
  const entry = item => plain(item) && fileName(item.file) && PRINT.test(item.print ?? ''),
    list = items => (Array.isArray(items) ? items : []);
  const { assembly } = value;
  return {
    version: 1,
    project: typeof value.project === 'string' ? value.project : 'inbox',
    id: value.id,
    name: typeof value.name === 'string' ? value.name.slice(0, 200) : '',
    takes: list(value.takes)
      .filter(item => entry(item) && ID.test(item.plan ?? ''))
      .map(({ plan, file, print }) => ({ plan, file, print })),
    kept: list(value.kept)
      .filter(entry)
      .map(({ file, print }) => ({ file, print })),
    assembly:
      plain(assembly) && entry(assembly)
        ? { file: assembly.file, print: assembly.print, takes: list(assembly.takes).filter(id => ID.test(id ?? '')) }
        : null,
    drop: list(value.drop).filter(fileName),
  };
}

/** The first name `stem` + `ext`, then `stem (2)` + `ext`…, that `taken(name)` leaves free. */
async function freeName(stem, ext, taken) {
  for (let count = 1; count <= 999; count++) {
    const name = count === 1 ? stem + ext : `${stem} (${count})${ext}`;
    if (!(await taken(name))) return name;
  }
  throw problem('Trop de fichiers de même nom dans le dossier de cette bobine.', 409);
}
/** Whether `file` is a name of the take `item`: « Prise 12.mp4 », or « Prise 12 (2).mp4 » for a second part of it. */
function fits(file, item) {
  if (!file.toLowerCase().endsWith(item.ext)) return false;
  const stem = file.slice(0, -item.ext.length),
    { base } = item;
  return same(stem, base) || (same(stem.slice(0, base.length), base) && /^ \(\d+\)$/.test(stem.slice(base.length)));
}

/**
 * Makes the files of `montage` match it, in the folder `place()` gives (made, or renamed with its bobine): each take
 * alone whose file is not what it is now, then its assembly. `previous`: its manifest (null: never exported).
 * `write(folder, manifest)` keeps the manifest, after each file put in its place. `fileOf`: the files of its takes
 * (lib/montage-export.mjs takeFiles). `encode(job, { signal })`: what writes a file (cpuEncoder): { kind: 'film',
 * request } as the engine assembles one, or { kind: 'sound', path, from, length, volume, output }. Stopped by `signal`,
 * what was put in its place stays, said by the manifest. A file that cannot be made is said in `errors`, the others
 * are made all the same. Returns { manifest, folder, errors } (no folder when there is nothing to keep yet).
 */
export async function exportReel({
  montage,
  project,
  previous = null,
  outputDir,
  place,
  write,
  describe,
  fileOf,
  encode,
  ready = async () => {},
  watermark = 'aucun',
  signal,
  renameFile = rename,
  name = () => creationName(OWN),
  id = () => randomUUID(),
}) {
  const marked = watermark && watermark !== 'aucun' ? { watermark } : {},
    { found, errors } = await reelTakes(montage, { describe, watermark: marked.watermark ?? 'aucun' }),
    film = reelFilmOf(montage, marked.watermark ?? 'aucun'),
    wanted = found.filter(item => !item.unknown),
    unknown = new Set(found.filter(item => item.unknown).map(item => item.id));
  // Nothing to keep yet: no folder.
  if (!previous && !wanted.length && !film.print) return { manifest: null, folder: null, errors };
  signal?.throwIfAborted();
  // (Without the Python of the engine nothing could be written: no folder is made for nothing.)
  if (!previous) await ready();
  const before = previous ?? { takes: [], kept: [], assembly: null, drop: [] },
    folder = await place(),
    dir = join(outputDir, 'bobines', folder),
    work = join(outputDir, 'bobines', REEL_WORK),
    there = file => exists(join(dir, file));
  const manifest = {
    version: 1,
    project,
    id: montage.id,
    name: montage.name,
    takes: [],
    kept: [],
    assembly: before.assembly,
    drop: [...before.drop],
  };
  // (A folder made again, its manifest with it: one without is none of ours at the next launch.)
  let written = previous && (await exists(join(dir, REEL_MANIFEST))) ? JSON.stringify(previous) : '';
  const save = async () => {
    const text = JSON.stringify(manifest);
    if (text === written) return;
    await write(folder, manifest);
    written = text;
  };
  // Removed now, or as soon as no program holds it any more.
  const drop = async file => {
    const gone = await rm(join(dir, file), { force: true }).then(
      () => true,
      () => false,
    );
    if (!gone && !manifest.drop.some(item => same(item, file))) manifest.drop.push(file);
  };
  /** `make(work, path)` writes a file in REEL_WORK; then it takes the place of `file`, the one there until then. */
  const placed = async (file, ext, make) => {
    await mkdir(work, { recursive: true });
    let named = '';
    for (let count = 100; !named; count++) {
      if (count > 999) throw problem('Le dossier de travail des bobines est plein.', 409);
      if (!(await exists(join(work, count + ext)))) named = count + ext;
    }
    try {
      await make(named, join(work, named));
      signal?.throwIfAborted();
      await renameWithRetry(join(work, named), join(dir, file), { renameFile, retries: RENAME_RETRIES, signal }).catch(
        error => {
          if (!held(error) || signal?.aborted) throw error;
          throw problem(`« ${file} » est ouvert dans un autre programme : remplacé à la prochaine modification.`, 409);
        },
      );
    } finally {
      await rm(join(work, named), { force: true }).catch(() => {});
      await rmdir(work).catch(() => {});
    }
  };

  // The kept files still there.
  for (const entry of before.kept) if (await there(entry.file)) manifest.kept.push(entry);
  // A take no longer in the bobine, or whose plan now shows another take: its file stays as it is, kept.
  const own = new Map(before.takes.map(entry => [entry.plan, entry]));
  for (const entry of before.takes) {
    if (unknown.has(entry.plan)) continue;
    const item = wanted.find(item => item.id === entry.plan);
    if (item && fits(entry.file, item)) continue;
    if ((await there(entry.file)) && !manifest.kept.some(kept => same(kept.file, entry.file)))
      manifest.kept.push({ file: entry.file, print: entry.print });
  }
  // (Said of the last 500 at most: those before stay on the disk, never written over, as any file not of a take.)
  manifest.kept.splice(0, Math.max(0, manifest.kept.length - 500));
  // Each take now: its own file, one of its own kept as it was (« Annuler » brings it back), or a name no file has.
  const used = new Set(before.takes.filter(entry => unknown.has(entry.plan)).map(entry => entry.file.toLowerCase())),
    steps = [];
  for (const item of wanted) {
    const mine = own.get(item.id);
    let file,
      made = false,
      old = null;
    if (mine && fits(mine.file, item) && !used.has(mine.file.toLowerCase())) {
      file = mine.file;
      if (await there(file)) {
        made = mine.print === item.print;
        old = mine.print;
      }
    } else {
      const back = manifest.kept.findIndex(
        kept => kept.print === item.print && fits(kept.file, item) && !used.has(kept.file.toLowerCase()),
      );
      if (back >= 0) {
        file = manifest.kept[back].file;
        made = true;
        manifest.kept.splice(back, 1);
      } else
        file = await freeName(
          item.base,
          item.ext,
          async candidate =>
            used.has(candidate.toLowerCase()) ||
            manifest.kept.some(kept => same(kept.file, candidate)) ||
            there(candidate),
        );
    }
    used.add(file.toLowerCase());
    steps.push({ item, file, made, old });
  }
  // The takes as the manifest says them, in the order of the bobine: those whose file is there, with what it is of.
  const listed = () =>
    found.flatMap(item => {
      if (item.unknown) return own.has(item.id) ? [own.get(item.id)] : [];
      const step = steps.find(entry => entry.item === item),
        print = step.made ? item.print : step.old;
      return print ? [{ plan: item.id, file: step.file, print }] : [];
    });
  manifest.takes = listed();
  await save();

  for (const step of steps) {
    if (step.made) continue;
    signal?.throwIfAborted();
    const { item } = step;
    try {
      await placed(step.file, item.ext, async (named, path) => {
        if (item.kind === 'sound') {
          const { sound } = item;
          await encode(
            {
              kind: 'sound',
              path: await fileOf(sound.source, item.label),
              from: seconds(sound.from),
              length: seconds(sound.to - sound.from),
              volume: String(sound.volume ?? 1),
              output: path,
            },
            { signal },
          );
          return;
        }
        // As « Un fichier par prise » did: the take alone, from 0, at the size of the bobine, its own sound only.
        const alone = { ...montage, plans: [{ ...item.plan, at: 0 }], sounds: [] },
          assembly = await assemblyOf(alone, source => fileOf(source, item.label)),
          mine = fileOf.watermarked?.(assembly.plans[0].path) ? {} : marked,
          request = { id: id(), outputName: name(), exportTo: ['bobines', REEL_WORK, named].join('/') };
        await encode({ kind: 'film', request: { ...request, ...mine, ...assembly } }, { signal });
      });
      step.made = true;
      manifest.takes = listed();
      await save();
    } catch (error) {
      if (signal?.aborted) throw error;
      errors.push(error);
    }
  }

  if (film.print) {
    const current = manifest.assembly && (await there(manifest.assembly.file)) ? manifest.assembly : null,
      ours = file =>
        (manifest.assembly && same(manifest.assembly.file, file)) || manifest.drop.some(item => same(item, file)),
      target = await freeName(reelFilm(montage.name), '.mp4', async candidate => !ours(candidate) && there(candidate));
    if (current?.print === film.print) {
      // Made already: renamed with its bobine (one rename), its takes said again.
      let file = current.file;
      if (file !== target)
        try {
          await renameWithRetry(join(dir, file), join(dir, target), { renameFile, retries: RENAME_RETRIES, signal });
          file = target;
        } catch (error) {
          if (signal?.aborted) throw error;
        }
      manifest.assembly = { file, print: current.print, takes: film.takes };
      await save();
    } else {
      signal?.throwIfAborted();
      try {
        await placed(target, '.mp4', async named => {
          // As « Un seul fichier » asked it, kept nowhere else than here.
          const assembly = await assemblyOf(montage, fileOf),
            request = { id: id(), outputName: name(), exportTo: ['bobines', REEL_WORK, named].join('/') };
          if (marked.watermark)
            for (const plan of assembly.plans) if (fileOf.watermarked?.(plan.path)) plan.watermarked = true;
          await encode({ kind: 'film', request: { ...request, ...marked, ...assembly } }, { signal });
        });
        const old = manifest.assembly?.file;
        manifest.assembly = { file: target, print: film.print, takes: film.takes };
        // The one of before under another name (its bobine renamed meanwhile) goes now: the new one is in place.
        if (old && !same(old, target)) await drop(old);
        await save();
      } catch (error) {
        if (signal?.aborted) throw error;
        errors.push(error);
      }
    }
  } else if (!film.keep && manifest.assembly) {
    // Under two things, or no take on the video track any more: no assembly.
    await drop(manifest.assembly.file);
    manifest.assembly = null;
    await save();
  }
  // What was to go: once no program holds it (never the assembly, when it took its name again).
  for (const file of [...manifest.drop]) {
    if (manifest.assembly && same(manifest.assembly.file, file)) {
      manifest.drop = manifest.drop.filter(item => item !== file);
      continue;
    }
    const gone = await rm(join(dir, file), { force: true }).then(
      () => true,
      () => false,
    );
    if (gone) manifest.drop = manifest.drop.filter(item => item !== file);
  }
  await save();
  return { manifest, folder, errors };
}

/**
 * What describes the takes of the bobines and finds their files, from the gallery (server.mjs): `describe(project,
 * source, label)` for reelTakes, `files(project)`: { fileOf, release }, the files of its takes and of the sounds
 * brought from the computer, lent meanwhile in the folder of the outputs where the engine reads them (`lender`,
 * lib/montage-sounds.mjs).
 */
export function galleryTakes({ gallery, pathOf, projectOf, lender }) {
  return {
    describe: async (project, source, label) => {
      const gone = () => problem(`${label} : cette prise n’existe plus.`, 409);
      let run;
      try {
        run = await gallery.get(source.conversationId, source.runId, { includeImages: false });
      } catch {
        throw gone();
      }
      const output = run.outputs?.[source.output ?? 0];
      if (!output || output.removed) throw gone();
      const take = Number.isInteger(output.take) ? output.take : null;
      return { take, watermarked: Boolean(run.parameters?.watermark) };
    },
    files: project => {
      const lent = lender(project);
      return { fileOf: takeFiles({ project, gallery, pathOf, projectOf, soundOf: lent.path }), release: lent.release };
    },
  };
}

const stopped = message => Object.assign(new Error(message), { name: 'AbortError' });

/**
 * The files of every bobine, kept by themselves (exportReel): asked after each change (`schedule`), made once the
 * changes stop (`delayMs` after the last one), one bobine at a time, never while a creation runs (`busy()`), and made
 * again from the start when the bobine changes meanwhile or a creation starts. Its state for the page: `status`.
 * `start()` once the server listens: what a stop left goes, then every bobine whose folder says what it was made of is
 * checked, with those a stop left waiting (`pendingPath`, a file of the data). `close()` stops what runs.
 * `read(project, id)`: the bobine (lib/montages.mjs), a refusal of status 404 when it is no longer there. `describe`,
 * `files`: galleryTakes. `encode`: cpuEncoder. `watermark()`: the one of Paramètres › Interface, as the export by hand.
 */
export class ReelExports {
  #reels = new Map();
  #queue = [];
  #current = null;
  #poll = null;
  #start = null;
  #closing = null;
  #swept = Promise.resolve();
  #places = new Map();
  #manifests = new Map();
  #scanned = null;
  #pending = new Map();
  #pendingRead;
  #pendingWrite = Promise.resolve();

  constructor({
    outputDir,
    read,
    describe,
    files,
    encode,
    watermark = () => 'aucun',
    busy = () => false,
    pendingPath = null,
    delayMs = 1500,
    pollMs = 1000,
    startMs = 10000,
    clock = { setTimeout: (run, ms) => setTimeout(run, ms), clearTimeout: timer => clearTimeout(timer) },
    renameFile = rename,
    log = error => console.error('Fichiers de la bobine :', error?.message ?? error),
  }) {
    Object.assign(this, { outputDir, read, describe, files, encode, watermark, busy, pendingPath, delayMs, pollMs });
    Object.assign(this, { startMs, clock, renameFile, log });
    this.#pendingRead = this.#readPending();
  }
  #reel(id) {
    let reel = this.#reels.get(id);
    if (!reel) this.#reels.set(id, (reel = { project: null, state: 'idle', error: '', timer: null }));
    return reel;
  }
  #later(run, ms) {
    const timer = this.clock.setTimeout(run, ms);
    timer?.unref?.();
    return timer;
  }
  #busy() {
    try {
      return Boolean(this.busy());
    } catch {
      return false;
    }
  }

  /** A change of the bobine `id` of `project` was kept: its files follow, once the changes stop. Its state. */
  schedule(project, id) {
    if (this.#closing) return 'idle';
    const reel = this.#reel(id);
    reel.project = project;
    this.clock.clearTimeout(reel.timer);
    reel.timer = this.#later(() => {
      reel.timer = null;
      this.#enqueue(id);
    }, this.delayMs);
    reel.state = 'waiting';
    reel.error = '';
    // Its files being made of what it was: stopped now, made again of what it is once the changes stop.
    if (this.#current?.id === id) this.#current.controller.abort(stopped('La bobine a changé.'));
    this.#mark(id, project);
    return reel.state;
  }
  /** What the page shows: { state, takes: [{ plan, file }], assembly: { file, takes } | null, error }. */
  async status(project, id) {
    const reel = this.#reels.get(id);
    await this.#scan().catch(() => {});
    const manifest = this.#manifests.get(id),
      folder = this.#places.get(id),
      path = file => ['bobines', folder, file].join('/');
    return {
      state: reel?.state ?? 'idle',
      takes: manifest && folder ? manifest.takes.map(entry => ({ plan: entry.plan, file: path(entry.file) })) : [],
      assembly:
        manifest?.assembly && folder
          ? { file: path(manifest.assembly.file), takes: [...manifest.assembly.takes] }
          : null,
      error: reel?.error ?? '',
    };
  }
  /** At launch, once the server listens, never waited for: what a stop left goes, and a moment later the check. */
  start() {
    if (this.#closing || this.#start) return;
    this.#swept = this.#sweep().catch(error => this.log(error));
    this.#start = this.#later(() => void this.reconcile().catch(error => this.log(error)), this.startMs);
  }
  /**
   * Every bobine whose folder says what its files were made of, and those a stop left waiting: each made again where
   * it no longer matches (exportReel makes only that), in the background, one after the other.
   */
  async reconcile() {
    await this.#swept;
    await this.#scan();
    await this.#pendingRead;
    if (this.#closing) return;
    for (const [id, manifest] of this.#manifests) this.#check(manifest.project, id);
    for (const [id, project] of this.#pending) this.#check(project, id);
  }
  /** Stops what is being written (its temporary files go with it); what waited is made at the next launch. */
  close() {
    if (this.#closing) return this.#closing;
    const current = this.#current;
    this.#closing = (async () => {
      await current?.task;
      await this.#pendingWrite;
    })();
    for (const reel of this.#reels.values()) {
      this.clock.clearTimeout(reel.timer);
      reel.timer = null;
    }
    this.clock.clearTimeout(this.#poll);
    this.clock.clearTimeout(this.#start);
    this.#poll = null;
    this.#queue.length = 0;
    current?.controller.abort(stopped('L’application se ferme.'));
    return this.#closing;
  }
  /** (For the tests.) Once nothing is being written. */
  async settled() {
    while (this.#current) await this.#current.task;
  }

  #check(project, id) {
    const reel = this.#reel(id);
    reel.project ??= project;
    if (reel.timer || this.#queue.includes(id) || this.#current?.id === id) return;
    reel.state = 'waiting';
    this.#enqueue(id);
  }
  #enqueue(id) {
    if (this.#closing) return;
    if (!this.#queue.includes(id)) this.#queue.push(id);
    this.#pump();
  }
  #pump() {
    if (this.#closing || this.#current || this.#poll || !this.#queue.length) return;
    // A creation first: asked again in a moment.
    if (this.#busy()) {
      this.#poll = this.#later(() => {
        this.#poll = null;
        this.#pump();
      }, this.pollMs);
      return;
    }
    this.#run(this.#queue.shift());
  }
  #run(id) {
    const reel = this.#reel(id),
      controller = new AbortController(),
      current = { id, controller, yielded: false, watch: null, task: null };
    this.#current = current;
    reel.state = 'running';
    // A creation that starts meanwhile: this stops, and starts again once it is over.
    const watch = () => {
      current.watch = this.#later(() => {
        if (!this.#busy()) return watch();
        current.yielded = true;
        controller.abort(stopped('Une création commence.'));
      }, this.pollMs);
    };
    watch();
    current.task = (async () => {
      try {
        await this.#swept;
        await this.#exportOne(id, controller.signal);
        reel.state = reel.timer || this.#queue.includes(id) ? 'waiting' : 'idle';
        reel.error = '';
        this.#unmark(id);
      } catch (error) {
        if (controller.signal.aborted) {
          if (this.#closing) return;
          if (current.yielded && !reel.timer && !this.#queue.includes(id)) this.#queue.unshift(id);
          reel.state = 'waiting';
          return;
        }
        reel.state = 'failed';
        reel.error = error?.status ? error.message : 'Les fichiers de cette bobine n’ont pas pu être écrits.';
        this.log(error);
      } finally {
        this.clock.clearTimeout(current.watch);
        this.#current = null;
        this.#pump();
      }
    })();
  }
  async #exportOne(id, signal) {
    const reel = this.#reel(id);
    let project = reel.project ?? 'inbox',
      montage;
    try {
      montage = await this.read(project, id);
    } catch (error) {
      // No longer there (in the corbeille): its files stay as they are.
      if (error?.status !== 404) throw error;
      if (project === 'inbox') return;
      // (A project that goes gives its bobines to « Sans projet », lib/montages.mjs moveProject.)
      try {
        montage = await this.read('inbox', id);
      } catch (again) {
        if (again?.status === 404) return;
        throw again;
      }
      project = reel.project = 'inbox';
    }
    await this.#scan();
    signal.throwIfAborted();
    const { fileOf, release } = this.files(project);
    try {
      const { errors } = await exportReel({
        montage,
        project,
        previous: this.#manifests.get(id) ?? null,
        outputDir: this.outputDir,
        place: () => this.#place(id, montage),
        write: (folder, manifest) => this.#write(id, folder, manifest),
        describe: (source, label) => this.describe(project, source, label),
        fileOf,
        encode: this.encode,
        ready: async () => this.encode.ready?.(),
        watermark: this.watermark(),
        signal,
        renameFile: this.renameFile,
      });
      if (errors.length) throw errors[0];
    } finally {
      await release?.();
    }
  }
  /** The folders of `bobines` that say what they hold, by the bobine each is of: read once, then kept up to date. */
  #scan() {
    this.#scanned ??= (async () => {
      const root = join(this.outputDir, 'bobines'),
        entries = await readdir(root, { withFileTypes: true }).catch(error =>
          error.code === 'ENOENT' ? [] : Promise.reject(error),
        );
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name === REEL_WORK) continue;
        let manifest = null;
        try {
          manifest = reelManifest(JSON.parse(await readFile(join(root, entry.name, REEL_MANIFEST), 'utf8')));
        } catch {}
        // (A folder that says nothing, or what nothing can read, is none of ours: never touched.)
        if (!manifest || this.#places.has(manifest.id)) continue;
        this.#places.set(manifest.id, entry.name);
        this.#manifests.set(manifest.id, manifest);
      }
    })().catch(error => {
      this.#scanned = null;
      throw error;
    });
    return this.#scanned;
  }
  /**
   * The folder of the bobine `id` now: its own while its name says the bobine (« Le renard », « Le renard 2 »);
   * renamed with it when it was renamed, to the first name no folder has; made the first time. One held by another
   * program stays where it is (renamed at a later change).
   */
  async #place(id, montage) {
    const root = join(this.outputDir, 'bobines'),
      base = reelFolder(montage.name),
      current = this.#places.get(id),
      named = folder =>
        same(folder, base) ||
        (same(folder.slice(0, base.length + 1), base + ' ') && /^\d{1,2}$/.test(folder.slice(base.length + 1)));
    const kept = current ? await exists(join(root, current)) : false;
    if (kept && named(current)) return current;
    await mkdir(root, { recursive: true });
    for (let count = 1; count < 100; count++) {
      const folder = count === 1 ? base : `${base} ${count}`;
      if (await exists(join(root, folder))) continue;
      if (kept)
        try {
          await renameWithRetry(join(root, current), join(root, folder), { renameFile: this.renameFile });
        } catch {
          return current;
        }
      else await mkdir(join(root, folder));
      this.#places.set(id, folder);
      return folder;
    }
    if (kept) return current;
    throw problem('Aucun dossier libre pour les fichiers de cette bobine.', 409);
  }
  async #write(id, folder, manifest) {
    await atomicFile(join(this.outputDir, 'bobines', folder, REEL_MANIFEST), JSON.stringify(manifest, null, 2));
    this.#places.set(id, folder);
    this.#manifests.set(id, structuredClone(manifest));
  }
  /** What a stop left: the files being written and the film begun in the folder of the outputs. */
  async #sweep() {
    const work = join(this.outputDir, 'bobines', REEL_WORK);
    for (const name of await readdir(work).catch(() => []))
      if (WORK_FILE.test(name)) await rm(join(work, name), { force: true }).catch(() => {});
    await rmdir(work).catch(() => {});
    for (const name of await readdir(this.outputDir).catch(() => []))
      if (LEFT_FILM.test(name)) await rm(join(this.outputDir, name), { force: true }).catch(() => {});
    await Promise.resolve(this.encode.sweep?.()).catch(() => {});
  }
  /** The bobines whose files are still to make, kept in a file of the data: made at the next launch if not now. */
  async #readPending() {
    if (!this.pendingPath) return;
    try {
      const kept = JSON.parse(await readFile(this.pendingPath, 'utf8'));
      for (const [id, project] of Object.entries(plain(kept?.pending) ? kept.pending : {}))
        if (ID.test(id) && typeof project === 'string' && !this.#pending.has(id)) this.#pending.set(id, project);
    } catch {}
  }
  #mark(id, project) {
    if (!this.pendingPath || this.#pending.get(id) === project) return;
    this.#pending.set(id, project);
    this.#savePending();
  }
  #unmark(id) {
    if (this.pendingPath && this.#pending.delete(id)) this.#savePending();
  }
  #savePending() {
    this.#pendingWrite = Promise.all([this.#pendingWrite, this.#pendingRead])
      .then(() => {
        const pending = Object.fromEntries(this.#pending);
        return atomicFile(this.pendingPath, JSON.stringify({ version: 1, pending }));
      })
      .catch(error => this.log(error));
  }
}

// ------------------------------------------------------------------ on the processor, apart from the engine

/** The Python of the engine as it is ('' without one: never installed for this), and its variables. */
export async function enginePython({ config, environment }, runtimeDir) {
  const python = config?.pythonPath || ((await environment?.exists?.()) ? (environment.interpreter?.() ?? '') : '');
  return { python, env: environmentVariables(runtimeDir) };
}

// What cpuEncoder runs: the film by the assembly of the engine itself (runner/video/montage.py: ffmpeg and libx264,
// the processor alone), a sound by the ffmpeg of the engine; a refusal is the last line it writes.
const SCRIPT = `"""A file of a bobine kept by the application by itself (lib/reel-export.mjs), apart from the engine.

    python -s reel.py ROOT JOB.json OUTPUTS
"""
import json
import subprocess
import sys

root, job_path, outputs = sys.argv[1:4]
sys.path.insert(0, root)
with open(job_path, encoding='utf-8') as held:
    job = json.load(held)
from runner.video import montage

if job['kind'] == 'film':
    montage.assemble(job['request'], {'outputRoot': outputs}, lambda **_: None)
else:
    import imageio_ffmpeg

    if not montage._audible(job['path']):
        sys.exit('Ce fichier n’a pas de son.')
    command = [
        imageio_ffmpeg.get_ffmpeg_exe(), '-nostdin', '-v', 'error', '-y', '-ss', job['from'], '-t', job['length'],
        '-i', job['path'], '-map', '0:a:0', '-af', 'volume=' + job['volume'], '-c:a', 'pcm_s16le', job['output'],
    ]
    done = subprocess.run(command, stderr=subprocess.PIPE, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    if done.returncode:
        sys.stderr.write(done.stderr.decode(errors='replace')[-1500:] + '\\n')
        sys.exit('Le son n’a pas pu être écrit.')
`;

/** The reason a command gave, as the page says it: the last line it wrote, without the name of its exception. */
function reasonOf(stderr) {
  const text = String(stderr ?? '');
  if (/Film assembly failed/.test(text)) return 'L’assemblage du film a échoué.';
  const line = (text.trim().split(/\r?\n/).at(-1) ?? '').replace(/^[A-Za-z_][\w.]*(?:Error|Exception): /, '').trim();
  if (!line) return 'Le fichier n’a pas pu être écrit.';
  return /[.!?…]$/.test(line) ? line : line + '.';
}

/**
 * Ends `child` with the programs it started: under Windows, ending Python alone left its ffmpeg encoding for nobody,
 * its file open (lib/generation-worker.mjs, endTree); elsewhere its group (it was started as one).
 */
function endTree(child, platform, spawnProcess) {
  if (!child.pid) return Promise.resolve();
  if (platform !== 'win32') {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
    return Promise.resolve();
  }
  return new Promise(done => {
    let settled = false;
    const alone = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill();
      } catch {}
      done();
    };
    const timer = setTimeout(alone, 5000);
    try {
      const killer = spawnProcess('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.once('error', alone);
      killer.once('close', alone);
    } catch {
      alone();
    }
  });
}

/**
 * Runs `command` at the lowest priority of the processor (what it starts takes it too): it takes the time no other
 * program wants. Stopped by `signal`, it ends with what it started. Resolves with what it wrote on its error output,
 * or a refusal carrying it (`stderr`).
 */
export function runProcess(
  command,
  args,
  {
    cwd,
    env,
    signal,
    spawnProcess = spawn,
    platform = process.platform,
    priority = constants.priority.PRIORITY_LOW,
  } = {},
) {
  if (signal?.aborted) return Promise.reject(signal.reason ?? stopped('Arrêté.'));
  return new Promise((yes, no) => {
    let stderr = '',
      failure = null,
      ending = null;
    const child = spawnProcess(command, args, {
      cwd,
      env,
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe'],
      detached: platform !== 'win32',
    });
    try {
      if (child.pid) setPriority(child.pid, priority);
    } catch {}
    const stop = () => {
      ending ??= endTree(child, platform, spawnProcess);
    };
    signal?.addEventListener('abort', stop, { once: true });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', text => {
      stderr = (stderr + text).slice(-8000);
    });
    child.once('error', error => {
      failure = error;
    });
    child.once('close', code => {
      signal?.removeEventListener('abort', stop);
      void Promise.resolve(ending).then(() => {
        if (signal?.aborted) no(signal.reason ?? stopped('Arrêté.'));
        else if (failure || code !== 0) no(Object.assign(failure ?? new Error(reasonOf(stderr)), { stderr }));
        else yes({ stderr });
      });
    });
  });
}

/**
 * What writes the files of the bobines (exportReel `encode`): the Python of the engine (`python()`, enginePython) in a
 * command of its own, on the processor alone (no card is shown to it), at its lowest priority; never the engine,
 * which may make a creation meanwhile. Its work in a folder of its own under `workDir` (the temporary files of
 * ffmpeg too), gone with it, stopped or not. `ready()` refuses without that Python; `sweep()` takes away what a stop
 * of the application left.
 */
export function cpuEncoder({
  root,
  outputDir,
  workDir,
  python,
  spawnProcess = spawn,
  platform = process.platform,
  timeoutMs = 3 * 60 * 60 * 1000,
}) {
  const ready = async () => {
    const found = await python();
    if (!found.python) throw problem(NO_ENGINE, 409);
    return found;
  };
  const encode = async (job, { signal } = {}) => {
    const { python: command, env } = await ready();
    await plainFolder(workDir, true);
    const folder = await mkdtemp(join(resolve(workDir), 'bobine-')),
      late = AbortSignal.timeout(timeoutMs);
    try {
      await writeFile(join(folder, 'reel.py'), SCRIPT);
      await writeFile(join(folder, 'job.json'), JSON.stringify(job));
      await runProcess(
        command,
        ['-s', join(folder, 'reel.py'), resolve(root), join(folder, 'job.json'), resolve(outputDir)],
        {
          cwd: resolve(root),
          env: { ...env, TEMP: folder, TMP: folder, TMPDIR: folder, CUDA_VISIBLE_DEVICES: '-1' },
          signal: signal ? AbortSignal.any([signal, late]) : late,
          spawnProcess,
          platform,
        },
      );
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? error;
      if (late.aborted) throw problem('L’écriture du fichier a dépassé le délai.', 504);
      if (error?.code === 'ENOENT') throw problem('Le Python du moteur de génération est introuvable.', 409);
      if (error?.stderr) console.error('Fichiers de la bobine :', error.stderr.trim().slice(-1500));
      throw problem(reasonOf(error?.stderr), 422);
    } finally {
      // (Stopped, the film begun in the folder of the outputs stays: montage.py could not take it away.)
      if (job.kind === 'film')
        await rm(join(outputDir, job.request.outputName + '.tmp.mp4'), {
          force: true,
          recursive: true,
          maxRetries: 5,
          retryDelay: 200,
        }).catch(() => {});
      await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    }
  };
  encode.ready = ready;
  encode.sweep = async () => {
    for (const name of await readdir(workDir).catch(() => []))
      if (/^bobine-[A-Za-z0-9]{6}$/.test(name))
        await rm(join(workDir, name), { recursive: true, force: true }).catch(() => {});
  };
  return encode;
}
