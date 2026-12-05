import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { getPriority, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { problem } from '../lib/engine.mjs';
import { newMontage, validateMontage } from '../lib/montages.mjs';
import {
  REEL_MANIFEST,
  REEL_WORK,
  ReelExports,
  cpuEncoder,
  galleryTakes,
  reelFilm,
  reelFilmOf,
  reelFolder,
  reelManifest,
  runProcess,
} from '../lib/reel-export.mjs';

// (Studio et Bobine réunis, étape 4: « Exporter tout seul ») The files of a bobine kept by the server by itself: each
// take that is a video or a sound alone, and from two things on the whole bobine in one file, replaced in place.
const C = '11111111-1111-4111-8111-111111111111',
  id = n => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`,
  take = n => ({ conversationId: C, runId: id(n), output: 0 });
const BOBINE = id(900),
  FOLDER = 'Le renard en hiver';
const film = (changes = {}) =>
  validateMontage({ ...newMontage({ name: FOLDER, id: BOBINE, now: '2026-12-05T10:00:00.000Z' }), ...changes });
// The plan `plan` of the bobine, showing the take `n` (« Prise n »).
const video = (plan, n, more = {}) => ({ id: id(plan), source: take(n), kind: 'video', from: 0, to: 4, ...more });
const music = (sound, n, more = {}) => ({
  id: id(sound),
  source: take(n),
  track: 'music',
  at: 0,
  from: 0,
  to: 2,
  ...more,
});
const there = path =>
  lstat(path).then(
    () => true,
    () => false,
  );
const files = async (dir, folder = FOLDER) => (await readdir(join(dir, 'bobines', folder)).catch(() => [])).sort();
const content = async (dir, file, folder = FOLDER) =>
  JSON.parse(await readFile(join(dir, 'bobines', folder, file), 'utf8'));
// Its takes as the engine was asked them (their numbers): what a file holds.
const takesOf = request => request.plans.map(plan => Number(basename(plan.path).slice(0, 8)));
const stop = message => Object.assign(new Error(message), { name: 'AbortError' });

/** A clock moved by hand: its timers run when `tick` reaches them, in order, what they start moving between them. */
function fakeClock() {
  let now = 0,
    count = 0;
  const timers = new Map();
  return {
    setTimeout: (run, ms) => {
      timers.set(++count, { at: now + ms, run });
      return count;
    },
    clearTimeout: timer => void timers.delete(timer),
    async tick(ms) {
      const end = now + ms;
      for (;;) {
        const [due] = [...timers]
          .filter(([, timer]) => timer.at <= end)
          .sort((a, b) => a[1].at - b[1].at || a[0] - b[0]);
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].run();
        await new Promise(resolve => setImmediate(resolve));
      }
      now = end;
    },
  };
}
/** Waits for `ready()` (real files being written meanwhile), five seconds at most. */
async function until(ready, label = 'the moment awaited') {
  for (const started = Date.now(); !(await ready()); ) {
    if (Date.now() - started > 5000) throw new Error(`${label} never came`);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}
/** Held until it is stopped: what `state.hold` returns for the job it holds. */
const holding = signal =>
  new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));

/**
 * A folder of the outputs, the bobines by « project/id », the takes `gone` and those that are films with a watermark
 * (`marked`), and an engine that writes what it is asked where it is asked: never over a file (montage.py refuses),
 * held by `state.hold(job, signal)` when a test wants it. What it was asked: `jobs`; the bobines it read: `reads`.
 */
async function bench(t, { busy = () => false, renameFile = rename, outputDir = null, pending = true } = {}) {
  const dir = outputDir ?? (await mkdtemp(join(tmpdir(), 'moodix-reels-')));
  const clock = fakeClock(),
    bobines = new Map(),
    gone = new Set(),
    marked = new Set(),
    jobs = [],
    logs = [],
    reads = [],
    state = { watermark: 'aucun', busy, hold: null };
  const encode = async (job, { signal } = {}) => {
    jobs.push(job);
    await state.hold?.(job, signal);
    signal?.throwIfAborted();
    const target = job.kind === 'film' ? join(dir, ...job.request.exportTo.split('/')) : job.output;
    assert.equal(await there(target), false, 'nothing is written over');
    await mkdir(dirname(target), { recursive: true });
    const said = job.kind === 'film' ? { takes: takesOf(job.request), watermark: job.request.watermark ?? null } : job;
    await writeFile(target, JSON.stringify(said));
  };
  encode.ready = async () => {};
  const fileOf = Object.assign(
    async (source, label) => {
      if (source.file) return join(dir, '.sons-importes', source.file);
      if (gone.has(source.runId)) throw problem(`${label} : cette prise n’existe plus.`, 409);
      return join(dir, 'video', source.runId + '.mp4');
    },
    { watermarked: path => [...marked].some(run => path.includes(run)) },
  );
  const reels = new ReelExports({
    outputDir: dir,
    read: async (project, bobine) => {
      reads.push(bobine);
      const found = bobines.get(project + '/' + bobine);
      if (!found) throw problem('Cette bobine n’existe plus.', 404);
      return found;
    },
    describe: async (project, source, label) => {
      if (gone.has(source.runId)) throw problem(`${label} : cette prise n’existe plus.`, 409);
      return { take: Number(source.runId.slice(0, 8)), watermarked: marked.has(source.runId) };
    },
    files: () => ({ fileOf, release: async () => {} }),
    encode,
    watermark: () => state.watermark,
    busy: () => state.busy(),
    clock,
    renameFile,
    pendingPath: pending ? join(dir, 'reel-exports.json') : null,
    log: error => logs.push(error),
  });
  // (Closed first: what it writes is written before its folder goes.)
  t.after(async () => {
    await reels.close();
    if (!outputDir) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  // A change kept: asked, then made once the changes stop.
  const change = async (montage, project = 'inbox') => {
    bobines.set(project + '/' + montage.id, montage);
    reels.schedule(project, montage.id);
    await clock.tick(1500);
    await reels.settled();
  };
  return { dir, clock, bobines, gone, marked, jobs, logs, reads, state, reels, change, encode };
}

test('the files of a bobine follow its takes: each alone, from two on the whole bobine, replaced in place', async t => {
  const { dir, jobs, reels, change } = await bench(t);
  // Takes 1: its file alone, no assembly.
  await change(film({ plans: [video(1, 12)] }));
  assert.deepEqual(await files(dir), [REEL_MANIFEST, 'Prise 12.mp4']);
  assert.deepEqual(
    jobs.map(job => [job.kind, takesOf(job.request), job.request.exportTo, job.request.sounds]),
    [['film', [12], `bobines/${REEL_WORK}/100.mp4`, []]],
  );
  // (As « Un fichier par prise »: the take alone from 0, at the size of the bobine.)
  const [{ request }] = jobs;
  assert.deepEqual([request.width, request.height, request.fps, request.plans[0].at], [1344, 768, 24, 0]);
  assert.match(request.outputName, /^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d_bobine-auto_[0-9a-f]{4}$/);
  assert.deepEqual(await reels.status('inbox', BOBINE), {
    state: 'idle',
    takes: [{ plan: id(1), file: `bobines/${FOLDER}/Prise 12.mp4` }],
    assembly: null,
    error: '',
  });
  // Takes 1, 2: 1, 2 and the assembly 1+2; the first is not made again.
  jobs.length = 0;
  await change(film({ plans: [video(1, 12), video(2, 13)] }));
  assert.deepEqual(await files(dir), [REEL_MANIFEST, `${FOLDER}.mp4`, 'Prise 12.mp4', 'Prise 13.mp4']);
  assert.deepEqual(jobs.map(job => takesOf(job.request)), [[13], [12, 13]]);
  assert.deepEqual((await content(dir, `${FOLDER}.mp4`)).takes, [12, 13]);
  // Takes 1, 2, 3: the assembly 1+2+3 in the place of the 1+2, which is no more.
  jobs.length = 0;
  await change(film({ plans: [video(1, 12), video(2, 13), video(3, 15)] }));
  assert.deepEqual(await files(dir), [REEL_MANIFEST, `${FOLDER}.mp4`, 'Prise 12.mp4', 'Prise 13.mp4', 'Prise 15.mp4']);
  assert.deepEqual(jobs.map(job => takesOf(job.request)), [[15], [12, 13, 15]]);
  assert.deepEqual((await content(dir, `${FOLDER}.mp4`)).takes, [12, 13, 15]);
  const status = await reels.status('inbox', BOBINE);
  assert.deepEqual(status.assembly, { file: `bobines/${FOLDER}/${FOLDER}.mp4`, takes: [id(1), id(2), id(3)] });
  assert.deepEqual(
    status.takes.map(item => item.file.split('/').pop()),
    ['Prise 12.mp4', 'Prise 13.mp4', 'Prise 15.mp4'],
  );
  // Nothing left where files are written before they take their place.
  assert.equal(await there(join(dir, 'bobines', REEL_WORK)), false);
  // Its manifest: what each file was made from.
  const manifest = reelManifest(await content(dir, REEL_MANIFEST));
  assert.deepEqual(
    [manifest.id, manifest.project, manifest.name, manifest.takes.map(entry => entry.plan), manifest.assembly.takes],
    [BOBINE, 'inbox', FOLDER, [id(1), id(2), id(3)], [id(1), id(2), id(3)]],
  );
  // The same bobine kept again: nothing is made.
  jobs.length = 0;
  await change(film({ plans: [video(1, 12), video(2, 13), video(3, 15)] }));
  assert.deepEqual(jobs, []);
});

test('an image has no file of its own but is in the assembly; a take to create leaves the assembly', async t => {
  const { dir, jobs, reels, change } = await bench(t);
  const image = { id: id(2), source: take(20), kind: 'image', to: 2 };
  await change(film({ plans: [video(1, 12), image] }));
  assert.deepEqual(await files(dir), [REEL_MANIFEST, `${FOLDER}.mp4`, 'Prise 12.mp4']);
  assert.deepEqual(jobs.map(job => takesOf(job.request)), [[12], [12, 20]]);
  // A take to create: no film is made of a bobine that has one (assemblyOf refuses it); the one made stays as it is.
  jobs.length = 0;
  const todo = { id: id(3), kind: 'video', todo: { prompt: 'Il se lève.' }, from: 0, to: 3 };
  await change(film({ plans: [video(1, 12), image, todo] }));
  assert.deepEqual(jobs, []);
  assert.deepEqual((await content(dir, `${FOLDER}.mp4`)).takes, [12, 20]);
  assert.deepEqual((await reels.status('inbox', BOBINE)).assembly.takes, [id(1), id(2)]);
  // Made: its file alone, and the assembly of the three.
  await change(film({ plans: [video(1, 12), image, video(3, 14)] }));
  assert.deepEqual(jobs.map(job => takesOf(job.request)), [[14], [12, 20, 14]]);
  assert.deepEqual(await files(dir), [REEL_MANIFEST, `${FOLDER}.mp4`, 'Prise 12.mp4', 'Prise 14.mp4']);
  // Two images: no file alone, their assembly.
  const other = await bench(t);
  await other.change(film({ plans: [image, { ...image, id: id(4), source: take(21) }] }));
  assert.deepEqual(await files(other.dir), [REEL_MANIFEST, `${FOLDER}.mp4`]);
  assert.deepEqual(other.jobs.map(job => takesOf(job.request)), [[20, 21]]);
});

test('a sound that is a take has its file alone; one brought from the computer is in the assembly only', async t => {
  const { dir, jobs, change } = await bench(t);
  const sound = music(50, 16, { at: 1, from: 0.5, to: 3, volume: 0.4 }),
    imported = { id: id(51), source: { file: `${id(60)}.wav` }, track: 'effects', at: 0, from: 0, to: 2, volume: 1 };
  await change(film({ plans: [video(1, 12)], sounds: [sound, imported] }));
  assert.deepEqual(await files(dir), [REEL_MANIFEST, `${FOLDER}.mp4`, 'Prise 12.mp4', 'Prise 16.wav']);
  const alone = jobs.find(job => job.kind === 'sound');
  assert.deepEqual(
    [basename(alone.path), alone.from, alone.length, alone.volume, basename(dirname(alone.output))],
    [`${id(16)}.mp4`, '0.5', '2.5', '0.4', REEL_WORK],
  );
  // The assembly: its take and both sounds (one plan and two sounds heard: three things).
  assert.deepEqual(
    jobs.at(-1).request.sounds.map(item => [basename(item.path), item.at]),
    [
      [`${id(16)}.mp4`, 1],
      [`${id(60)}.wav`, 0],
    ],
  );
  // A sound moved: the assembly only (its file alone does not say where it is heard).
  jobs.length = 0;
  await change(film({ plans: [video(1, 12)], sounds: [{ ...sound, at: 2 }, imported] }));
  assert.deepEqual(
    jobs.map(job => job.kind),
    ['film'],
  );
  // A bobine of sounds alone: their files, no assembly (a film is made of takes, assemblyOf).
  const other = await bench(t);
  await other.change(film({ sounds: [sound, music(52, 17)] }));
  assert.deepEqual(await files(other.dir), [REEL_MANIFEST, 'Prise 16.wav', 'Prise 17.wav']);
  assert.deepEqual(
    other.jobs.map(job => job.kind),
    ['sound', 'sound'],
  );
});

test('a take taken out keeps its file; « Annuler » takes it back as it was; changed, a take is made again', async t => {
  const { dir, jobs, change } = await bench(t);
  const three = [video(1, 12), video(2, 13), video(3, 15)];
  await change(film({ plans: three }));
  // The second taken out: its file stays where it is, kept; the assembly is made again without it.
  jobs.length = 0;
  await change(film({ plans: [three[0], three[2]] }));
  assert.deepEqual(jobs.map(job => takesOf(job.request)), [[12, 15]]);
  assert.deepEqual(await files(dir), [REEL_MANIFEST, `${FOLDER}.mp4`, 'Prise 12.mp4', 'Prise 13.mp4', 'Prise 15.mp4']);
  const kept = reelManifest(await content(dir, REEL_MANIFEST));
  assert.deepEqual(
    [kept.takes.map(entry => entry.file), kept.kept.map(entry => entry.file)],
    [['Prise 12.mp4', 'Prise 15.mp4'], ['Prise 13.mp4']],
  );
  // « Annuler »: its file back as it was, nothing made but the assembly.
  jobs.length = 0;
  await change(film({ plans: three }));
  assert.deepEqual(jobs.map(job => takesOf(job.request)), [[12, 13, 15]]);
  assert.deepEqual(reelManifest(await content(dir, REEL_MANIFEST)).kept, []);
  // Shortened: its file made again in its place, under its name.
  jobs.length = 0;
  await change(film({ plans: [{ ...three[0], to: 3 }, three[1], three[2]] }));
  assert.deepEqual(
    jobs.map(job => [takesOf(job.request), job.request.plans[0].to]),
    [
      [[12], 3],
      [[12, 13, 15], 3],
    ],
  );
  assert.deepEqual(await files(dir), [REEL_MANIFEST, `${FOLDER}.mp4`, 'Prise 12.mp4', 'Prise 13.mp4', 'Prise 15.mp4']);
  // Created again (another take on its plan): the new take its file, the one of before kept.
  jobs.length = 0;
  await change(film({ plans: [{ ...three[0], to: 3 }, three[1], video(3, 17)] }));
  assert.deepEqual(jobs.map(job => takesOf(job.request)), [[17], [12, 13, 17]]);
  assert.deepEqual((await files(dir)).slice(2), ['Prise 12.mp4', 'Prise 13.mp4', 'Prise 15.mp4', 'Prise 17.mp4']);
  // Two parts of one take: one file each.
  await change(film({ plans: [video(1, 12, { to: 3 }), video(4, 12, { from: 5, to: 7 })] }));
  assert.deepEqual(
    (await files(dir)).filter(name => name.startsWith('Prise 12')),
    ['Prise 12 (2).mp4', 'Prise 12.mp4'],
  );
  // Under two takes: no assembly any more.
  jobs.length = 0;
  await change(film({ plans: [video(1, 12, { to: 3 })] }));
  assert.deepEqual(jobs, []);
  assert.equal((await files(dir)).includes(`${FOLDER}.mp4`), false);
  assert.equal(reelManifest(await content(dir, REEL_MANIFEST)).assembly, null);
});

test('never a moment without the assembly: the new one written beside takes its place in one rename', async t => {
  const renames = [];
  const renameFile = async (from, to) => {
    // What is there at the instant of the rename: the file of before, whole, and those beside it.
    const before = await readFile(to, 'utf8').catch(() => null),
      beside = await readdir(dirname(to)).catch(() => []);
    renames.push({ from: basename(from), to: basename(to), before, beside });
    return rename(from, to);
  };
  const { dir, jobs, reels, state, change } = await bench(t, { renameFile });
  await change(film({ plans: [video(1, 12), video(2, 13)] }));
  // While the new one is being written, the one of before is there, whole.
  const witnessed = [];
  state.hold = async job => {
    if (job.kind === 'film' && job.request.plans.length > 1)
      witnessed.push((await content(dir, `${FOLDER}.mp4`)).takes);
  };
  renames.length = 0;
  await change(film({ plans: [video(1, 12), video(2, 13), video(3, 15)] }));
  assert.deepEqual(witnessed, [[12, 13]]);
  const placed = renames.find(item => item.to === `${FOLDER}.mp4`);
  assert.equal(placed.from, '100.mp4');
  assert.deepEqual(JSON.parse(placed.before).takes, [12, 13], 'the one of before stays until the rename');
  assert.deepEqual((await content(dir, `${FOLDER}.mp4`)).takes, [12, 13, 15]);
  state.hold = null;
  // The bobine renamed: its folder and its assembly follow, renamed; nothing is made again.
  jobs.length = 0;
  await change(film({ name: 'Le renard au printemps', plans: [video(1, 12), video(2, 13), video(3, 15)] }));
  assert.deepEqual(jobs, []);
  assert.deepEqual(await files(dir, 'Le renard au printemps'), [
    REEL_MANIFEST,
    'Le renard au printemps.mp4',
    'Prise 12.mp4',
    'Prise 13.mp4',
    'Prise 15.mp4',
  ]);
  assert.equal(await there(join(dir, 'bobines', FOLDER)), false);
  // Renamed and changed at once: the new one in its place first, then the one of before goes.
  renames.length = 0;
  await change(film({ name: 'Le renard', plans: [video(1, 12), video(2, 13)] }));
  const moved = renames.find(item => item.to === 'Le renard.mp4');
  assert.ok(moved.beside.includes('Le renard au printemps.mp4'), 'the one of before is there until then');
  assert.deepEqual(await files(dir, 'Le renard'), [
    REEL_MANIFEST,
    'Le renard.mp4',
    'Prise 12.mp4',
    'Prise 13.mp4',
    'Prise 15.mp4',
  ]);
  assert.deepEqual((await reels.status('inbox', BOBINE)).assembly.file, 'bobines/Le renard/Le renard.mp4');
});

test('close changes are made once, on the last state; a change meanwhile stops the files and starts again', async t => {
  let held = null;
  const { dir, jobs, reads, reels, bobines, clock, state } = await bench(t);
  // Three changes within a second and a half of one another: one export, of the last.
  for (const [wait, plans] of [
    [0, [video(1, 12)]],
    [500, [video(1, 12), video(2, 13)]],
    [700, [video(1, 12), video(2, 13), video(3, 15)]],
  ]) {
    await clock.tick(wait);
    bobines.set('inbox/' + BOBINE, film({ plans }));
    assert.equal(reels.schedule('inbox', BOBINE), 'waiting');
  }
  await clock.tick(1400);
  assert.deepEqual([reads.length, jobs.length, (await reels.status('inbox', BOBINE)).state], [0, 0, 'waiting']);
  await clock.tick(100);
  await reels.settled();
  assert.equal(reads.length, 1);
  assert.deepEqual(jobs.map(job => takesOf(job.request)), [[12], [13], [15], [12, 13, 15]]);
  // The assembly being written when the bobine changes: stopped, and made again of the last state.
  jobs.length = 0;
  state.hold = (job, signal) => {
    if (job.kind !== 'film' || job.request.plans.length < 2 || held) return null;
    held = job;
    return holding(signal);
  };
  bobines.set('inbox/' + BOBINE, film({ plans: [video(1, 12), video(2, 13), video(3, 15), video(4, 16)] }));
  reels.schedule('inbox', BOBINE);
  await clock.tick(1500);
  await until(() => held, 'the assembly being written');
  assert.equal((await reels.status('inbox', BOBINE)).state, 'running');
  // Meanwhile the one of before is there, whole.
  assert.deepEqual((await content(dir, `${FOLDER}.mp4`)).takes, [12, 13, 15]);
  const last = [video(1, 12), video(2, 13), video(3, 15), video(4, 16), video(5, 18)];
  bobines.set('inbox/' + BOBINE, film({ plans: last }));
  reels.schedule('inbox', BOBINE);
  await reels.settled();
  assert.equal((await reels.status('inbox', BOBINE)).state, 'waiting');
  // What was stopped left nothing where files are written, and the assembly of before is still there.
  assert.equal(await there(join(dir, 'bobines', REEL_WORK)), false);
  assert.deepEqual((await content(dir, `${FOLDER}.mp4`)).takes, [12, 13, 15]);
  await clock.tick(1500);
  await reels.settled();
  assert.deepEqual((await content(dir, `${FOLDER}.mp4`)).takes, [12, 13, 15, 16, 18]);
  assert.equal((await reels.status('inbox', BOBINE)).state, 'idle');
  // (Take 16 was in its place before the stop: not made again.)
  assert.deepEqual(jobs.map(job => takesOf(job.request)), [[16], [12, 13, 15, 16], [18], [12, 13, 15, 16, 18]]);
});

test('a creation first: nothing is written while one runs, and one that starts stops the files being made', async t => {
  let creating = true,
    held = false;
  const { dir, jobs, reels, bobines, clock, state } = await bench(t, { busy: () => creating });
  bobines.set('inbox/' + BOBINE, film({ plans: [video(1, 12), video(2, 13)] }));
  reels.schedule('inbox', BOBINE);
  await clock.tick(1500);
  await clock.tick(5000);
  await reels.settled();
  assert.deepEqual([jobs.length, (await reels.status('inbox', BOBINE)).state], [0, 'waiting']);
  // Its end: made at the next look (a second later).
  creating = false;
  await clock.tick(1000);
  await reels.settled();
  assert.deepEqual([jobs.length, (await reels.status('inbox', BOBINE)).state], [3, 'idle']);
  // A creation that starts while the files are being made: they stop, and are made once it is over.
  jobs.length = 0;
  state.hold = (job, signal) => {
    if (job.kind !== 'film' || job.request.plans.length < 2 || held) return null;
    held = true;
    return holding(signal);
  };
  bobines.set('inbox/' + BOBINE, film({ plans: [video(1, 12), video(2, 13), video(3, 15)] }));
  reels.schedule('inbox', BOBINE);
  await clock.tick(1500);
  await until(() => held, 'the assembly being written');
  creating = true;
  await clock.tick(1000);
  await reels.settled();
  assert.equal((await reels.status('inbox', BOBINE)).state, 'waiting');
  assert.deepEqual((await content(dir, `${FOLDER}.mp4`)).takes, [12, 13]);
  await clock.tick(3000);
  await reels.settled();
  assert.equal(jobs.length, 2);
  creating = false;
  await clock.tick(1000);
  await reels.settled();
  assert.deepEqual((await content(dir, `${FOLDER}.mp4`)).takes, [12, 13, 15]);
  assert.deepEqual(jobs.map(job => takesOf(job.request)), [[15], [12, 13, 15], [12, 13, 15]]);
});

test('the application that closes stops the file being written, its temporary files with it', async t => {
  let held = null;
  const { dir, reels, bobines, clock, state } = await bench(t);
  state.hold = (job, signal) => {
    if (job.kind !== 'film' || job.request.plans.length < 2) return null;
    held = job;
    return holding(signal);
  };
  bobines.set('inbox/' + BOBINE, film({ plans: [video(1, 12), video(2, 13)] }));
  reels.schedule('inbox', BOBINE);
  await clock.tick(1500);
  await until(() => held, 'the assembly being written');
  await reels.close();
  assert.equal(reels.schedule('inbox', BOBINE), 'idle');
  assert.equal(await there(join(dir, 'bobines', REEL_WORK)), false);
  assert.deepEqual(await files(dir), [REEL_MANIFEST, 'Prise 12.mp4', 'Prise 13.mp4']);
  // Said in a file of the data: the next launch makes it.
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'reel-exports.json'), 'utf8')).pending, { [BOBINE]: 'inbox' });
});

test('at the next launch, what a stop left goes, and what no longer matches its bobine is made again', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'moodix-reels-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  // « Le renard en hiver » and « La mer » made; « Le phare » never, left waiting by a stop.
  const fox = film({ plans: [video(1, 12), video(2, 13)] }),
    sea = film({ id: id(901), name: 'La mer', plans: [video(1, 30), video(2, 31)] }),
    lighthouse = film({ id: id(902), name: 'Le phare', plans: [video(1, 40)] });
  const before = await bench(t, { outputDir: dir, pending: false });
  await before.change(fox);
  await before.change(sea);
  await before.reels.close();
  await writeFile(join(dir, 'reel-exports.json'), JSON.stringify({ version: 1, pending: { [id(902)]: 'inbox' } }));
  // What a stop left: a file being written, a film begun by the assembly; and the file of a creation, not ours.
  await mkdir(join(dir, 'bobines', REEL_WORK), { recursive: true });
  await writeFile(join(dir, 'bobines', REEL_WORK, '123.mp4'), 'half');
  await writeFile(join(dir, '2026-12-05_10-00-00_bobine-auto_ab12.tmp.mp4'), 'half');
  await writeFile(join(dir, '2026-12-05_10-00-00_ltx-2-5_ab12.tmp.mp4'), 'a creation');
  // The next launch; « Le renard en hiver » changed meanwhile (its second take more quiet).
  const next = await bench(t, { outputDir: dir });
  next.bobines.set('inbox/' + BOBINE, film({ plans: [video(1, 12), video(2, 13, { volume: 0.5 })] }));
  next.bobines.set('inbox/' + id(901), sea);
  next.bobines.set('inbox/' + id(902), lighthouse);
  next.reels.start();
  await until(async () => !(await there(join(dir, 'bobines', REEL_WORK))), 'what a stop left gone');
  assert.equal(await there(join(dir, '2026-12-05_10-00-00_bobine-auto_ab12.tmp.mp4')), false);
  assert.equal(await there(join(dir, '2026-12-05_10-00-00_ltx-2-5_ab12.tmp.mp4')), true, 'a creation is not ours');
  // Never waited for: the check comes a moment later.
  assert.deepEqual([next.jobs, next.reads], [[], []]);
  await next.clock.tick(10000);
  await until(() => [BOBINE, id(901), id(902)].every(bobine => next.reads.includes(bobine)), 'the check');
  await next.reels.settled();
  // « Le renard en hiver »: its second take and its assembly; « La mer »: nothing; « Le phare »: made.
  assert.deepEqual(next.jobs.map(job => takesOf(job.request).join('+')).sort(), ['12+13', '13', '40']);
  assert.deepEqual(await files(dir, 'Le phare'), [REEL_MANIFEST, 'Prise 40.mp4']);
  // (Its file of the data written once closed at the latest.)
  await next.reels.close();
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'reel-exports.json'), 'utf8')).pending, {});
  // A file taken away by hand: made again at the next launch.
  await rm(join(dir, 'bobines', 'La mer', 'Prise 30.mp4'));
  const after = await bench(t, { outputDir: dir });
  after.bobines.set('inbox/' + id(901), sea);
  await after.reels.reconcile();
  await until(() => after.reads.includes(id(901)), 'the check');
  await after.reels.settled();
  assert.deepEqual(after.jobs.map(job => takesOf(job.request)), [[30]]);
  await after.reels.close();
});

test('the watermark of the exports: on each file, never over a take that carries one, its change followed', async t => {
  const { jobs, marked, state, change } = await bench(t);
  state.watermark = 'eclipse';
  // Take 12 is a film exported before, its watermark in it.
  marked.add(id(12));
  await change(film({ plans: [video(1, 12), video(2, 13)] }));
  assert.deepEqual(
    jobs.map(({ request }) => [
      takesOf(request),
      request.watermark ?? null,
      request.plans.map(plan => !!plan.watermarked),
    ]),
    [
      [[12], null, [false]],
      [[13], 'eclipse', [false]],
      [[12, 13], 'eclipse', [true, false]],
    ],
  );
  // None any more: the files that had one are made again; the take that carries its own is not.
  jobs.length = 0;
  state.watermark = 'aucun';
  await change(film({ plans: [video(1, 12), video(2, 13)] }));
  assert.deepEqual(
    jobs.map(({ request }) => [takesOf(request), request.watermark ?? null]),
    [
      [[13], null],
      [[12, 13], null],
    ],
  );
});

test('a take that cannot be found is said, the other files are made; nothing is made without the engine', async t => {
  const { dir, jobs, gone, reels, clock, change } = await bench(t);
  gone.add(id(13));
  await change(film({ plans: [video(1, 12), video(2, 13, { at: 4 })] }));
  assert.deepEqual(await reels.status('inbox', BOBINE), {
    state: 'failed',
    takes: [{ plan: id(1), file: `bobines/${FOLDER}/Prise 12.mp4` }],
    assembly: null,
    error: 'Prise de 04.00 à 08.00 : cette prise n’existe plus.',
  });
  assert.deepEqual(jobs.map(job => takesOf(job.request)), [[12]]);
  // Back: made at the next change.
  gone.clear();
  await change(film({ plans: [video(1, 12), video(2, 13, { at: 4 })] }));
  assert.equal((await reels.status('inbox', BOBINE)).state, 'idle');
  assert.deepEqual(await files(dir), [REEL_MANIFEST, `${FOLDER}.mp4`, 'Prise 12.mp4', 'Prise 13.mp4']);
  // A bobine that is no longer there (in the corbeille): nothing is made.
  jobs.length = 0;
  reels.schedule('inbox', id(999));
  await clock.tick(1500);
  await reels.settled();
  assert.deepEqual([jobs, (await reels.status('inbox', id(999))).state], [[], 'idle']);
  // Without the Python of the engine: said in the user's words, and no folder made for it.
  const lacking = await bench(t);
  const NO_ENGINE = 'Le moteur de génération n’est pas installé : les fichiers de la bobine viendront avec lui.';
  lacking.encode.ready = async () => {
    throw problem(NO_ENGINE, 409);
  };
  await lacking.change(film({ plans: [video(1, 12)] }));
  const said = await lacking.reels.status('inbox', BOBINE);
  assert.deepEqual([said.state, said.error], ['failed', NO_ENGINE]);
  assert.equal(await there(join(lacking.dir, 'bobines')), false);
});

test('the folder of a bobine: its name, the next free one beside another, never one that is not its own', async t => {
  const { dir, change } = await bench(t);
  // A folder of « Un fichier par prise » there before: never written into.
  await mkdir(join(dir, 'bobines', FOLDER), { recursive: true });
  await writeFile(join(dir, 'bobines', FOLDER, '01.mp4'), 'by hand');
  await change(film({ plans: [video(1, 12)] }));
  assert.deepEqual(await files(dir), ['01.mp4']);
  assert.deepEqual(await files(dir, `${FOLDER} 2`), [REEL_MANIFEST, 'Prise 12.mp4']);
  // Another bobine of that name: the next one.
  await change(film({ id: id(901), plans: [video(1, 14)] }));
  assert.deepEqual(await files(dir, `${FOLDER} 3`), [REEL_MANIFEST, 'Prise 14.mp4']);
  // A file of the user's under the name of the assembly: never written over.
  await writeFile(join(dir, 'bobines', `${FOLDER} 2`, `${FOLDER}.mp4`), 'mine');
  await change(film({ plans: [video(1, 12), video(2, 13)] }));
  assert.equal(await readFile(join(dir, 'bobines', `${FOLDER} 2`, `${FOLDER}.mp4`), 'utf8'), 'mine');
  assert.ok((await files(dir, `${FOLDER} 2`)).includes(`${FOLDER} (2).mp4`));
  // Names as Windows takes them, never a dot first; an assembly never under the name of the file of a take.
  assert.deepEqual(
    ['.en-cours', 'CON', '  ', 'Le renard / l’hiver ?'].map(reelFolder),
    ['en-cours', 'Bobine CON', 'Bobine', 'Le renard l’hiver'],
  );
  assert.deepEqual(['Prise 12', 'prise', 'Le renard'].map(reelFilm), ['Prise 12 (film)', 'prise (film)', 'Le renard']);
  // What makes an assembly: two things at least, a plan among them; a take to create keeps the one there.
  assert.deepEqual(reelFilmOf(film({ plans: [video(1, 12)] })), {});
  assert.deepEqual(reelFilmOf(film({ plans: [video(1, 12)], sounds: [music(50, 16)] })).takes, [id(1)]);
  const todo = { id: id(3), kind: 'video', todo: { prompt: '' }, from: 0, to: 2 };
  assert.deepEqual(reelFilmOf(film({ plans: [video(1, 12), todo] })), { keep: true });
  // (A manifest that is not one of ours, or that names a file elsewhere: nothing of it.)
  assert.equal(reelManifest({ version: 2, id: BOBINE }), null);
  const elsewhere = { plan: id(1), file: '../x.mp4', print: 'a'.repeat(64) };
  assert.deepEqual(reelManifest({ version: 1, id: BOBINE, takes: [elsewhere] }).takes, []);
});

test('the takes are found in the gallery; never is a take of the gallery made of these files', async t => {
  const put = [],
    lent = [];
  const gallery = {
    get: async (conversationId, runId) => {
      if (runId === id(13)) throw problem('gone', 404);
      return {
        mediaType: 'video',
        parameters: runId === id(14) ? { watermark: 'eclipse' } : {},
        outputs: [
          { source: { filename: runId + '.mp4', subfolder: 'video', type: 'output' }, take: Number(runId.slice(0, 8)) },
        ],
      };
    },
    put: async record => {
      put.push(record);
      throw new Error('never a take of the gallery');
    },
  };
  const taken = galleryTakes({
    gallery,
    pathOf: async source => `D:/sorties/video/${source.filename}`,
    projectOf: async () => 'inbox',
    lender: project => ({
      path: async file => (lent.push([project, file]), `D:/sorties/.sons-importes/x/${file}`),
      release: async () => {},
    }),
  });
  assert.deepEqual(await taken.describe('inbox', take(12), 'Prise 1'), { take: 12, watermarked: false });
  assert.deepEqual(await taken.describe('inbox', take(14), 'Prise 1'), { take: 14, watermarked: true });
  await assert.rejects(taken.describe('inbox', take(13), 'Prise de 04.00 à 08.00'), {
    message: 'Prise de 04.00 à 08.00 : cette prise n’existe plus.',
  });
  const { fileOf } = taken.files('inbox');
  assert.equal(await fileOf(take(12), 'Prise 1'), `D:/sorties/video/${id(12)}.mp4`);
  assert.equal(await fileOf({ file: `${id(60)}.wav` }, 'Son 1'), `D:/sorties/.sons-importes/x/${id(60)}.wav`);
  assert.deepEqual(lent, [['inbox', `${id(60)}.wav`]]);
  // Through the whole of it: every file written where files are written first, never a creation of the outputs.
  const dir = await mkdtemp(join(tmpdir(), 'moodix-reels-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const clock = fakeClock(),
    jobs = [],
    montage = film({ plans: [video(1, 12), video(2, 14)], sounds: [music(50, 16)] });
  const encode = async job => {
    jobs.push(job);
    const target = job.kind === 'film' ? join(dir, ...job.request.exportTo.split('/')) : job.output;
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, 'x');
  };
  const reels = new ReelExports({ outputDir: dir, read: async () => montage, ...taken, encode, clock, log: () => {} });
  t.after(() => reels.close());
  reels.schedule('inbox', BOBINE);
  await clock.tick(1500);
  await reels.settled();
  assert.equal((await reels.status('inbox', BOBINE)).state, 'idle');
  assert.deepEqual(await files(dir), [REEL_MANIFEST, `${FOLDER}.mp4`, 'Prise 12.mp4', 'Prise 14.mp4', 'Prise 16.wav']);
  for (const job of jobs)
    if (job.kind === 'film') assert.match(job.request.exportTo, /^bobines\/\.en-cours\/\d{3}\.mp4$/);
    else assert.equal(basename(dirname(job.output)), REEL_WORK);
  assert.deepEqual(put, []);
  await reels.close();
});

// ---- On the processor, apart from the engine -----------------------------------------------------------------------

test('a command runs at the lowest priority, what it starts too, and stops with what it started', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'moodix-reels-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const node = process.execPath;
  await runProcess(node, ['-e', 'process.stderr.write("rien")']);
  // Its refusal: the last line it wrote, without the name of its exception.
  const said = 'Traceback (most recent call last):\\nValueError: Son 1 : ce fichier n’a pas de son.';
  await assert.rejects(runProcess(node, ['-e', `console.error("${said}"); process.exitCode = 1`]), {
    message: 'Son 1 : ce fichier n’a pas de son.',
  });
  // A command that starts another one, which writes who it is and waits.
  const pidFile = join(dir, 'pid'),
    wait = 'setInterval(() => {}, 1000);',
    grandchild = `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); ${wait}`,
    started = `[${JSON.stringify('-e')}, ${JSON.stringify(grandchild)}]`,
    parent = `require('child_process').spawn(process.execPath, ${started}, { stdio: 'ignore' })`;
  const controller = new AbortController(),
    running = runProcess(node, ['-e', `${parent}; ${wait}`], { signal: controller.signal });
  await until(async () => (await there(pidFile)) && (await readFile(pidFile, 'utf8')) !== '', 'the command it starts');
  const pid = Number(await readFile(pidFile, 'utf8'));
  assert.equal(getPriority(pid), 19, 'what it starts runs at the lowest priority too');
  controller.abort(stop('Arrêtée.'));
  await assert.rejects(running, { message: 'Arrêtée.' });
  const alive = () => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  await until(() => !alive(), 'the end of the command it started');
});

/** Commands that are not run: what each was asked, ended as the test says. */
function fakeSpawn({ code = 0, stderr = '', wait = false } = {}) {
  const asked = [];
  const spawnProcess = (command, args, options) => {
    const child = new EventEmitter(),
      item = { command, args, options };
    child.pid = command === 'taskkill' ? 0 : 2 ** 30;
    child.stderr = new PassThrough();
    let ended = false;
    const end = value => {
      if (ended) return;
      ended = true;
      child.stderr.end();
      setImmediate(() => child.emit('close', value));
    };
    child.kill = () => end(1);
    asked.push(item);
    if (command === 'taskkill') end(0);
    else
      void (async () => {
        // What it reads, as Python would.
        item.script = await readFile(args[1], 'utf8');
        item.job = JSON.parse(await readFile(args[3], 'utf8'));
        if (wait) return;
        child.stderr.write(stderr);
        end(code);
      })();
    return child;
  };
  return { asked, spawnProcess };
}

test('the files are written by the Python of the engine in a command of its own, on the processor alone', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'moodix-reels-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const work = join(dir, 'runtime', 'tmp'),
    outputName = '2026-12-05_10-00-00_bobine-auto_ab12',
    request = { id: id(1), outputName, exportTo: `bobines/${REEL_WORK}/100.mp4` },
    quiet = t.mock.method(console, 'error', () => {});
  void quiet;
  // Without it: refused, nothing run.
  const none = fakeSpawn();
  const lacking = cpuEncoder({
    root: dir,
    outputDir: dir,
    workDir: work,
    python: async () => ({ python: '' }),
    spawnProcess: none.spawnProcess,
  });
  await assert.rejects(lacking.ready(), { status: 409, message: /pas installé/ });
  await assert.rejects(lacking({ kind: 'film', request }), { status: 409 });
  assert.equal(none.asked.length, 0);
  // With it: the script and the job in a folder of its own, its temporary files there too, no card shown to it.
  const ran = fakeSpawn();
  const encode = cpuEncoder({
    root: dir,
    outputDir: join(dir, 'output'),
    workDir: work,
    python: async () => ({ python: 'python.exe', env: { PATH: 'x', TEMP: 'C:/Temp' } }),
    platform: 'win32',
    spawnProcess: ran.spawnProcess,
  });
  await encode({ kind: 'film', request });
  const [{ command, args, options, script, job }] = ran.asked;
  assert.deepEqual(
    [command, args[0], basename(args[1]), args[2], basename(args[3]), args[4]],
    ['python.exe', '-s', 'reel.py', dir, 'job.json', join(dir, 'output')],
  );
  assert.deepEqual(job, { kind: 'film', request });
  assert.match(script, /montage\.assemble\(job\['request'\], \{'outputRoot': outputs\}/);
  assert.match(script, /'-c:a', 'pcm_s16le'/);
  assert.deepEqual(
    [options.env.CUDA_VISIBLE_DEVICES, options.env.TEMP, options.env.PATH, options.stdio],
    ['-1', dirname(args[1]), 'x', ['ignore', 'ignore', 'pipe']],
  );
  assert.deepEqual(await readdir(work), [], 'its folder goes with it');
  // Its refusal in the user's words; a film ffmpeg could not write, said simply.
  for (const [said, message] of [
    [
      'Traceback (most recent call last):\nValueError: Plan 1 : ce fichier n’existe plus.\n',
      'Plan 1 : ce fichier n’existe plus.',
    ],
    ['RuntimeError: Film assembly failed: [libx264] error\nConversion failed!\n', 'L’assemblage du film a échoué.'],
  ]) {
    const failing = fakeSpawn({ code: 1, stderr: said });
    const refused = cpuEncoder({
      root: dir,
      outputDir: dir,
      workDir: work,
      python: async () => ({ python: 'py' }),
      spawnProcess: failing.spawnProcess,
    });
    await assert.rejects(refused({ kind: 'film', request }), { status: 422, message });
  }
  // Stopped: ended with what it started (taskkill /T), the film begun in the folder of the outputs taken away.
  const stuck = fakeSpawn({ wait: true });
  await writeFile(join(dir, outputName + '.tmp.mp4'), 'half');
  const stoppable = cpuEncoder({
    root: dir,
    outputDir: dir,
    workDir: work,
    python: async () => ({ python: 'py' }),
    platform: 'win32',
    spawnProcess: stuck.spawnProcess,
  });
  const controller = new AbortController(),
    writing = stoppable({ kind: 'film', request }, { signal: controller.signal });
  await until(() => stuck.asked[0]?.job, 'the command');
  controller.abort(stop('La bobine a changé.'));
  await assert.rejects(writing, { message: 'La bobine a changé.' });
  assert.deepEqual([stuck.asked[1].command, stuck.asked[1].args], ['taskkill', ['/pid', String(2 ** 30), '/T', '/F']]);
  assert.equal(await there(join(dir, outputName + '.tmp.mp4')), false);
  assert.deepEqual(await readdir(work), []);
});

// ---- The server ----------------------------------------------------------------------------------------------------

test('the server keeps the files of a bobine by itself: after a save, when the page asks, never a take', async t => {
  const { createApplication } = await import('../server.mjs');
  const { Gallery } = await import('../lib/gallery.mjs');
  const data = await mkdtemp(join(tmpdir(), 'moodix-reels-app-'));
  t.after(() => rm(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const output = join(data, 'output'),
    conversation = '22222222-2222-4222-8222-222222222222',
    run = id(7);
  await mkdir(join(output, 'video'), { recursive: true });
  await writeFile(join(output, 'video', 'renard.mp4'), 'mp4');
  // A take of « Sans projet », the 7th: a video.
  await new Gallery({ historyDir: join(data, 'history') }).put(
    {
      mediaType: 'video',
      provider: 'native',
      id: run,
      conversationId: conversation,
      workflowId: 'essai',
      workflowName: 'LTX 2.5',
      prompt: 'Un renard dans la neige',
      parameters: {},
      createdAt: '2026-12-05T10:00:00.000Z',
      outputs: [
        { source: { filename: 'renard.mp4', subfolder: 'video', type: 'output' }, take: 7, width: 1344, height: 768 },
      ],
    },
    { persist: true },
  );
  const asked = [];
  const reelEncode = async job => {
    asked.push(job);
    const target = job.kind === 'film' ? join(output, ...job.request.exportTo.split('/')) : job.output;
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, 'mp4');
  };
  reelEncode.ready = async () => {};
  const app = await createApplication({
    port: 0,
    dataDir: data,
    outputDir: output,
    openUrl: () => {},
    spawnProcess: () => {
      throw Error('llama.cpp started');
    },
    reelEncode,
  });
  t.after(() => app.close());
  const boot = await (await fetch(app.url + '/api/bootstrap')).json(),
    headers = { Authorization: 'Bearer ' + boot.token, 'Content-Type': 'application/json' },
    post = (path, body) => fetch(app.url + path, { method: 'POST', headers, body: JSON.stringify(body) }),
    state = async (query = `project=inbox&id=${BOBINE}`) =>
      (await fetch(`${app.url}/api/montages/autoexport?${query}`, { headers })).json();
  const source = { conversationId: conversation, runId: run, output: 0 },
    montage = {
      schemaVersion: 1,
      id: BOBINE,
      name: 'Le renard',
      format: '16:9',
      width: 1344,
      height: 768,
      fps: 24,
      plans: [
        { id: id(1), source, kind: 'video', from: 0, to: 2 },
        { id: id(2), source, kind: 'video', from: 2, to: 4 },
      ],
      sounds: [],
    };
  assert.equal((await post('/api/montages/save', { project: 'inbox', montage })).status, 200);
  // Kept: its files follow by themselves, once the changes stop.
  assert.equal((await state()).state, 'waiting');
  await until(async () => (await state()).state === 'idle', 'the files of the bobine');
  assert.deepEqual(await state(), {
    state: 'idle',
    takes: [
      { plan: id(1), file: 'bobines/Le renard/Prise 7.mp4' },
      { plan: id(2), file: 'bobines/Le renard/Prise 7 (2).mp4' },
    ],
    assembly: { file: 'bobines/Le renard/Le renard.mp4', takes: [id(1), id(2)] },
    error: '',
  });
  for (const file of ['Prise 7.mp4', 'Prise 7 (2).mp4', 'Le renard.mp4'])
    assert.equal(await there(join(output, 'bobines', 'Le renard', file)), true);
  // With the watermark of the exports by hand (L'Éclipse, none chosen), as Paramètres › Interface says it.
  assert.deepEqual(
    asked.map(job => job.request.watermark),
    ['eclipse', 'eclipse', 'eclipse'],
  );
  // Never a take: the conversation holds its one take.
  const listed = await (await fetch(`${app.url}/api/gallery/${conversation}?images=0`, { headers })).json();
  assert.deepEqual(
    listed.runs.map(item => item.id),
    [run],
  );
  // The page asks as often as it likes: 202 and its state; nothing changed, nothing made again.
  const again = await post('/api/montages/autoexport', { project: 'inbox', id: BOBINE });
  assert.deepEqual([again.status, await again.json()], [202, { state: 'waiting' }]);
  await until(async () => (await state()).state === 'idle', 'the check');
  assert.equal(asked.length, 3);
  // Refused in the user's words.
  const wrong = await post('/api/montages/autoexport', { project: 'inbox', id: 'x' });
  assert.deepEqual([wrong.status, (await wrong.json()).error], [400, 'Bobine invalide.']);
  const nowhere = await fetch(`${app.url}/api/montages/autoexport?id=${BOBINE}`, { headers });
  assert.deepEqual([nowhere.status, (await nowhere.json()).error], [400, 'Projet invalide.']);
  // (Closed before its folder goes: what it writes is written by then.)
  await app.close();
});
