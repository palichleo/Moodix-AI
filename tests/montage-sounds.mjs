import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { createApplication } from '../server.mjs';
import { Gallery } from '../lib/gallery.mjs';
import { Montages, assemblyOf, newMontage, soundFilesOf, validateMontage } from '../lib/montages.mjs';
import { MontageSounds, convertSound, soundName } from '../lib/montage-sounds.mjs';
import { takeFiles } from '../lib/montage-export.mjs';

// (0.6.517) The sounds brought from the computer for a bobine (lib/montage-sounds.mjs): a sound of that bobine,
// nothing else (« Règle le souci mais intègre-le quand même, c'est obligatoire », 30/11). No take, no number.

const DAY = 24 * 60 * 60 * 1000;
const WAVE = { rate: 12, sound: true, levels: [10, 40, 80] };

async function folder(t, name = 'moodix-sounds-') {
  const made = await mkdtemp(join(tmpdir(), name));
  t.after(() => rm(made, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return made;
}

/** What the engine writes of a file sent, as runner/video/import_sound.py: refused when it holds « muet ». */
function engine(calls = []) {
  return async (input, output, wave) => {
    const bytes = await readFile(input);
    calls.push({ input, bytes: bytes.toString() });
    if (bytes.includes('muet')) throw Error('Le son de ce fichier est muet : rien à entendre.');
    if (bytes.includes('vide')) throw Error('ce fichier ne contient aucun son');
    await writeFile(output, Buffer.concat([Buffer.from('RIFF'), bytes]));
    await writeFile(wave, JSON.stringify(WAVE));
    return { seconds: 24.5, rate: 48000, channels: 2 };
  };
}

const sent = text => Readable.from([Buffer.from(text)]);
const sound = (file, extra = {}) => ({
  id: randomUUID(),
  source: { file },
  track: 'music',
  at: 0,
  from: 0,
  to: 2,
  volume: 1,
  ...extra,
});
const image = source => ({ id: randomUUID(), kind: 'image', source, from: 0, to: 3, frame: 'fit' });

test('a file sent is written by the engine beside the bobines of its project, with its card; nothing else', async t => {
  const root = await folder(t),
    calls = [],
    sounds = new MontageSounds({ dir: join(root, 'montages'), workDir: join(root, 'tmp'), convert: engine(calls) });
  const kept = await sounds.add(sent('pluie'), { project: 'inbox', name: 'Pluie d’été.MP3', length: 5 });
  assert.match(kept.file, /^[0-9a-f-]{36}\.wav$/);
  assert.deepEqual({ ...kept, file: '' }, { file: '', name: 'Pluie d’été.MP3', seconds: 24.5 });
  // Sent under its own extension, read from a folder of its own, gone once read.
  assert.match(calls[0].input, /[\\/]tmp[\\/]import-[^\\/]+[\\/]source\.mp3$/);
  assert.deepEqual(await readdir(join(root, 'tmp')), []);
  const place = join(root, 'montages', 'inbox', 'sons');
  assert.deepEqual((await readdir(place)).sort(), [kept.file.replace('.wav', '.json'), kept.file].sort());
  assert.equal(await readFile(join(place, kept.file), 'utf8'), 'RIFFpluie');
  const card = await sounds.info('inbox', kept.file);
  assert.deepEqual(
    [card.name, card.seconds, card.rate, card.channels, card.wave],
    ['Pluie d’été.MP3', 24.5, 48000, 2, WAVE],
  );
  assert.deepEqual((await sounds.list('inbox')).map(item => item.file), [kept.file]);
  assert.deepEqual(await sounds.list(randomUUID()), []);
  const media = await sounds.media('inbox', kept.file);
  await media.handle.close();
  assert.deepEqual([media.mime, media.info.size], ['audio/wav', 9]);
});

test('a file refused is said in a sentence, and nothing of it stays', async t => {
  const root = await folder(t),
    sounds = new MontageSounds({ dir: join(root, 'montages'), workDir: join(root, 'tmp'), convert: engine() });
  const refusal = async (text, options) => {
    const error = await sounds.add(sent(text), { project: 'inbox', name: 'son.wav', length: 5, ...options }).then(
      () => null,
      failed => failed,
    );
    assert.ok(error, text);
    return [error.status, error.message];
  };
  assert.deepEqual(await refusal('muet'), [422, 'Le son de ce fichier est muet : rien à entendre.']);
  // (A reason of the engine without its capital nor its point gets them.)
  assert.deepEqual(await refusal('vide'), [422, 'Ce fichier ne contient aucun son.']);
  assert.deepEqual(await refusal(''), [400, 'Ce fichier est vide.']);
  assert.deepEqual(await refusal('x', { length: 600 * 1024 ** 2 }), [413, 'Fichier trop volumineux : 512 Mo au plus.']);
  assert.deepEqual(await refusal('trop long', { limit: 4 }), [413, 'Fichier trop volumineux : 512 Mo au plus.']);
  const picture = await refusal('image', { name: 'photo.png' });
  assert.equal(picture[0], 415);
  assert.match(picture[1], /^Déposez un son/);
  assert.deepEqual(await readdir(join(root, 'tmp')), []);
  assert.deepEqual(await readdir(join(root, 'montages')).catch(() => []), []);
  for (const wrong of ['', '../son.wav', 'a\u0001.wav', 'x'.repeat(256) + '.wav', 'son'])
    assert.throws(() => soundName(wrong), { status: wrong === 'son' ? 415 : 400 });
  assert.equal(soundName('  clip.MKV '), 'clip.MKV');
});

test('a bobine names a sound brought from the computer by its file alone; a take is still a take', () => {
  const file = randomUUID() + '.wav',
    montage = { ...newMontage({ name: 'Pluie' }), sounds: [sound(file)] };
  assert.deepEqual(validateMontage(montage).sounds[0].source, { file });
  assert.deepEqual(soundFilesOf({ ...montage, archived: { sounds: [sound('x.wav'), sound(file)] } }), [file, file]);
  for (const wrong of ['../x.wav', randomUUID() + '.mp3', 3, null])
    assert.throws(
      () => validateMontage({ ...montage, sounds: [sound(wrong)] }),
      /Son 1 : (son importé|prise) invalide/,
    );
  // A take to show is never a file of the computer.
  assert.throws(() => validateMontage({ ...montage, plans: [image({ file })] }), /Prise 1 : prise invalide/);
});

test('the uses of the takes leave the sounds from the computer out; their files are those of every bobine', async t => {
  const root = await folder(t),
    montages = new Montages({ dir: join(root, 'montages') }),
    talk = randomUUID(),
    run = randomUUID(),
    [one, two, three] = [randomUUID(), randomUUID(), randomUUID()].map(id => id + '.wav');
  const take = sound(null, { source: { conversationId: talk, runId: run, output: 0 }, track: 'effects', to: 1 });
  const first = await montages.save('inbox', { ...newMontage({ name: 'Une' }), sounds: [take, sound(one)] }),
    second = await montages.save('inbox', { ...newMontage({ name: 'Deux' }), sounds: [sound(two)] }, { archive: true });
  await montages.save('inbox', { ...second, sounds: [] });
  const third = await montages.save('inbox', { ...newMontage({ name: 'Trois' }), sounds: [sound(three)] });
  await montages.remove('inbox', third.id);
  assert.deepEqual([...(await montages.uses('inbox')).keys()], [`${talk}/${run}`]);
  // The one open, the one in the Archives (only there now), the one in the corbeille.
  assert.deepEqual([...(await montages.soundFiles('inbox'))].sort(), [one, two, three].sort());
  assert.ok(first);
  // One file that cannot be read: what it names is not known.
  await writeFile(join(root, 'montages', 'inbox', randomUUID() + '.json'), '{ abîmé');
  assert.equal(await montages.soundFiles('inbox'), null);
  assert.deepEqual([...(await montages.soundFiles(randomUUID()))], []);
});

test('the sounds go with the bobines of a project that goes; a film reads them by a second name', async t => {
  const root = await folder(t),
    dir = join(root, 'montages'),
    montages = new Montages({ dir }),
    sounds = new MontageSounds({ dir, workDir: join(root, 'tmp'), convert: engine() }),
    project = randomUUID();
  const { file } = await sounds.add(sent('vent'), { project, name: 'vent.wav', length: 4 });
  const bobine = await montages.save(project, {
    ...newMontage({ name: 'Vent' }),
    sounds: [sound(file, { at: 1, to: 1.5 })],
  });
  await montages.moveProject(project, 'inbox');
  await assert.rejects(stat(join(dir, project)), { code: 'ENOENT' });
  assert.equal((await sounds.info('inbox', file)).name, 'vent.wav');
  // Exported: the engine reads only files of the folder of the outputs.
  const outputs = join(root, 'output'),
    lent = sounds.lender('inbox', outputs),
    moved = await montages.read('inbox', bobine.id),
    plan = image({ conversationId: randomUUID(), runId: randomUUID(), output: 0 });
  const fileOf = takeFiles({
    project: 'inbox',
    gallery: { get: async () => ({ outputs: [{ source: {} }] }) },
    pathOf: async () => join(outputs, 'image', 'x.png'),
    projectOf: async () => 'inbox',
    soundOf: lent.path,
  });
  const assembly = await assemblyOf({ ...moved, plans: [plan] }, fileOf);
  const path = assembly.sounds[0].path;
  assert.ok(path.startsWith(join(outputs, '.sons-importes')), path);
  assert.equal(await readFile(path, 'utf8'), 'RIFFvent');
  assert.deepEqual([assembly.sounds[0].at, assembly.sounds[0].to], [1, 1.5]);
  await lent.release();
  await assert.rejects(stat(join(outputs, '.sons-importes')), { code: 'ENOENT' });
  assert.equal(await readFile(await sounds.path('inbox', file), 'utf8'), 'RIFFvent');
  // One that is gone is said by its place in the bobine.
  const gone = { ...moved, plans: [plan], sounds: [sound(randomUUID() + '.wav')] };
  await assert.rejects(assemblyOf(gone, fileOf), { message: 'Son 1 : ce son importé n’est plus sur le disque.' });
  await lent.release();
});

test('a sound no bobine names goes at a launch a week after a bobine last kept named it, never before', async t => {
  const root = await folder(t),
    dir = join(root, 'montages'),
    montages = new Montages({ dir }),
    sounds = new MontageSounds({ dir, workDir: join(root, 'tmp'), convert: engine() }),
    add = async name => (await sounds.add(sent(name), { project: 'inbox', name: name + '.wav', length: 4 })).file,
    used = project => montages.soundFiles(project);
  const [named, archived, aside, held] = [await add('a'), await add('b'), await add('c'), await add('d')];
  const left = await add('e');
  const bobine = await montages.save(
    'inbox',
    { ...newMontage({ name: 'A' }), sounds: [sound(named), sound(archived)] },
    { archive: true },
  );
  await montages.save('inbox', { ...bobine, sounds: [sound(named)] });
  const other = await montages.save('inbox', { ...newMontage({ name: 'C' }), sounds: [sound(aside)] });
  await montages.remove('inbox', other.id);
  const card = file => join(dir, 'inbox', 'sons', file.replace('.wav', '.json'));
  // All of them a month old; « held » kept by the page an instant ago (touch: what its « Annuler » may lay again).
  const old = new Date(Date.now() - 30 * DAY);
  for (const file of [named, archived, aside, held, left]) await utimes(card(file), old, old);
  await sounds.touch('inbox', [held, '../x.wav']);
  const outputs = join(root, 'output');
  await mkdir(join(outputs, '.sons-importes', 'stopped'), { recursive: true });
  const gone = await sounds.sweep(used, { outputDir: outputs });
  assert.deepEqual(gone, [{ project: 'inbox', file: left }]);
  assert.deepEqual((await sounds.list('inbox')).map(item => item.file).sort(), [named, archived, aside, held].sort());
  await assert.rejects(stat(join(outputs, '.sons-importes')), { code: 'ENOENT' });
  // A week later, « held » goes too; nothing goes while a bobine of the project cannot be read.
  const later = Date.now() + 8 * DAY,
    broken = randomUUID() + '.json';
  await writeFile(join(dir, 'inbox', broken), '{ abîmé');
  assert.deepEqual(await sounds.sweep(used, { now: later }), []);
  await rm(join(dir, 'inbox', broken));
  assert.deepEqual(await sounds.sweep(used, { now: later }), [{ project: 'inbox', file: held }]);
});

test('the engine is asked as the film of a take is, and its refusal is its last line', async t => {
  const asked = [];
  const run = async (python, args, options) => {
    asked.push({ python, args, env: options.env });
    if (args.includes('silent.wav')) throw Error('Traceback…\nLe son de ce fichier est muet : rien à entendre.');
    return { stdout: 'note\n{"seconds": 2.5, "rate": 44100, "channels": 1}\n' };
  };
  const files = { root: '.', input: 'in.mp3', output: 'out.wav', wave: 'w.json' };
  const result = await convertSound({ python: 'py', ...files, env: {}, run });
  assert.deepEqual(result, { seconds: 2.5, rate: 44100, channels: 1 });
  assert.deepEqual(asked[0].args.slice(4), [
    'import-sound',
    '--input',
    'in.mp3',
    '--output',
    'out.wav',
    '--wave',
    'w.json',
  ]);
  assert.equal(asked[0].env.PYTHONNOUSERSITE, '1');
  await assert.rejects(convertSound({ python: 'py', root: '.', input: 'silent.wav', output: 'o', wave: 'w', run }), {
    message: 'Le son de ce fichier est muet : rien à entendre.',
  });
  await assert.rejects(
    convertSound({ python: '', root: '.', input: 'a', output: 'o', wave: 'w', run }),
    /n’est pas installé/,
  );
  t.diagnostic('engine command checked');
});

/** Moodix with an engine that writes what it is sent as a sound, and assembles nothing but says what it was asked. */
async function moodix(t) {
  const root = await folder(t, 'moodix-sounds-app-'),
    historyDir = join(root, 'history'),
    outputDir = join(root, 'output'),
    asked = [];
  const worker = {
    status: () => ({ state: 'ready', error: '', capabilities: {} }),
    async unload() {},
    async start() {
      throw new Error('this test never starts an engine');
    },
    async close() {},
    release: async () => ({ released: true, allocatedGiB: 0, kept: false }),
    async request(method, params) {
      if (method !== 'assemble') return {};
      // What the engine would read, there while it is asked.
      asked.push({ params, heard: await Promise.all(params.sounds.map(item => readFile(item.path, 'utf8'))) });
      await mkdir(join(outputDir, 'video'), { recursive: true });
      await writeFile(join(outputDir, 'video', params.outputName + '.mp4'), 'film');
      const made = {
        filename: params.outputName + '.mp4',
        subfolder: 'video',
        type: 'output',
        width: params.width,
        height: params.height,
      };
      return { jobId: params.id, outputs: [made], metadata: {} };
    },
  };
  const app = await createApplication({
    port: 0,
    dataDir: root,
    historyDir,
    outputDir,
    generationWorker: worker,
    importSound: engine(),
    launcher: () => {},
  });
  t.after(() => app.close());
  const { token } = await (await fetch(`${app.url}/api/bootstrap`)).json();
  const call = async (route, body) => {
    const response = await fetch(`${app.url}/api/${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  };
  const upload = async (text, name, project = 'inbox') => {
    const response = await fetch(`${app.url}/api/montages/import-sound`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'audio/mpeg',
        'X-Sound-Name': encodeURIComponent(name),
        'X-Sound-Project': encodeURIComponent(project),
      },
      body: text,
    });
    return { status: response.status, body: await response.json() };
  };
  assert.equal((await call('preferences', { saveHistory: true })).status, 200);
  const talk = randomUUID(),
    picture = randomUUID();
  const said = await call('history/save', { id: talk, messages: [{ role: 'user', content: 'La pluie' }] });
  assert.equal(said.status, 200);
  await mkdir(outputDir, { recursive: true });
  await writeFile(join(outputDir, 'plan.png'), 'fichier');
  await new Gallery({ historyDir }).put(
    {
      id: picture,
      conversationId: talk,
      provider: 'native',
      mediaType: 'image',
      workflowId: 'basic',
      workflowName: 'Basic',
      prompt: 'La pluie',
      parameters: {},
      createdAt: '2026-11-30T10:00:00.000Z',
      outputs: [{ source: { filename: 'plan.png', subfolder: '', type: 'output' }, take: 1 }],
    },
    { persist: true },
  );
  return { app, root, historyDir, outputDir, asked, call, upload, talk, picture };
}

async function filesUnder(path) {
  const found = [];
  for (const entry of await readdir(path, { withFileTypes: true, recursive: true }).catch(() => []))
    if (entry.isFile()) found.push(join(entry.parentPath ?? entry.path, entry.name));
  return found.sort();
}

test('a sound dropped on the Bobine is no take: in no list of the takes, no number, not in the gallery', async t => {
  const { app, historyDir, call, upload, talk, picture } = await moodix(t);
  const lists = async () => ({
    library: (await call('library?images=0')).body.runs.map(run => run.id),
    project: (await call(`project-gallery/inbox?conversation=${talk}`)).body,
    conversation: (await call(`gallery/${talk}?images=0`)).body.runs.map(run => run.id),
    takes: (await call(`takes/preview?project=inbox&conversation=${talk}`)).body,
  });
  const before = await lists(),
    stored = await filesUnder(historyDir);
  assert.deepEqual(before.library, [picture]);
  const kept = await upload('pluie', 'Pluie d’été.mp3');
  assert.equal(kept.status, 201, JSON.stringify(kept.body));
  assert.deepEqual([kept.body.name, kept.body.seconds], ['Pluie d’été.mp3', 24.5]);
  assert.match(kept.body.originalUrl, /^\/media\/montage-sounds\/inbox\/[0-9a-f-]{36}\.wav\?key=[0-9a-f]{64}$/);
  assert.match(kept.body.filmUrl, /^\/media\/montage-waves\/inbox\/[0-9a-f-]{36}\.wav\?key=[0-9a-f]{64}$/);
  // The Archives, « Prises » and the Sortie of the Studio (the takes of the project), the takes of the conversation
  // (what Moodix AI is told and reads: the gallery), the numbers: as before, and nothing written in the history.
  assert.deepEqual(await lists(), before);
  assert.deepEqual(await filesUnder(historyDir), stored);
  // Its file and its wave, by their keys only.
  const heard = await fetch(app.url + kept.body.originalUrl, { headers: { Range: 'bytes=0-3' } });
  assert.deepEqual([heard.status, heard.headers.get('content-type'), await heard.text()], [206, 'audio/wav', 'RIFF']);
  assert.deepEqual(await (await fetch(app.url + kept.body.filmUrl)).json(), { ...WAVE, frames: 0 });
  // (0.6.522) Another key, whatever its first digit: one key in sixteen begins with « 0 », and was sent unchanged.
  const wrong = kept.body.originalUrl.replace(/key=(.)/, (_, first) => 'key=' + (first === '0' ? '1' : '0'));
  assert.equal((await fetch(app.url + wrong)).status, 401);
  assert.deepEqual((await call('montage-sounds/inbox')).body.sounds.map(item => item.file), [kept.body.file]);
  // Refused, said; nothing kept.
  const silent = await upload('muet', 'silence.wav');
  assert.deepEqual([silent.status, silent.body.error], [422, 'Le son de ce fichier est muet : rien à entendre.']);
  const picture2 = await upload('image', 'photo.png');
  assert.equal(picture2.status, 415);
  assert.equal((await upload('x', 'son.wav', randomUUID())).status, 404);
  assert.equal((await call('montage-sounds/inbox')).body.sounds.length, 1);
});

test('a bobine with a sound dropped is kept, read again and exported with it; the engine reads it', async t => {
  const { root, outputDir, asked, call, upload, talk, picture } = await moodix(t);
  const { body: kept } = await upload('pluie', 'pluie.wav');
  const bobine = {
    ...newMontage({ name: 'La pluie' }),
    plans: [image({ conversationId: talk, runId: picture, output: 0 })],
    sounds: [sound(kept.file, { at: 0.5, to: 2 })],
  };
  const saved = await call('montages/save', { project: 'inbox', montage: bobine, held: [kept.file] });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual((await call(`montages/inbox/${bobine.id}`)).body.sounds[0].source, { file: kept.file });
  const made = await call('montages/export', { project: 'inbox', id: bobine.id, conversation: talk });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.deepEqual(asked[0].heard, ['RIFFpluie']);
  assert.ok(asked[0].params.sounds[0].path.startsWith(join(outputDir, '.sons-importes')));
  assert.deepEqual([asked[0].params.sounds[0].at, asked[0].params.sounds[0].to], [0.5, 2]);
  // The second name it had for the engine is gone; the film is a take, the sound is not.
  await assert.rejects(stat(join(outputDir, '.sons-importes')), { code: 'ENOENT' });
  const runs = (await call('library?images=0')).body.runs;
  assert.deepEqual(runs.map(run => run.workflowName).sort(), ['Basic', 'Bobine']);
  assert.ok(await stat(join(root, 'montages', 'inbox', 'sons', kept.file)));
});

test('the sound follows its bobine: to the corbeille and back, to « Sans projet » with its project', async t => {
  const { app, call, upload } = await moodix(t);
  const project = (await call('projects/save', { name: 'Orage' })).body.project.id,
    { body: kept } = await upload('tonnerre', 'tonnerre.flac', project);
  assert.equal(kept.originalUrl.split('/')[3], project);
  const bobine = { ...newMontage({ name: 'Orage' }), sounds: [sound(kept.file)] };
  assert.equal((await call('montages/save', { project, montage: bobine })).status, 200);
  // Set aside, then back: its sound is there still.
  assert.equal((await call('montages/remove', { project, id: bobine.id })).status, 200);
  assert.equal((await call('montages/restore', { project, id: bobine.id })).status, 200);
  assert.deepEqual((await call(`montage-sounds/${project}`)).body.sounds.map(item => item.file), [kept.file]);
  // Its project deleted: the bobine and its sound in « Sans projet », read there by their new addresses.
  assert.equal((await call('projects/delete', { id: project, confirm: true })).status, 200);
  assert.deepEqual((await call(`montages/inbox/${bobine.id}`)).body.sounds[0].source, { file: kept.file });
  const [moved] = (await call('montage-sounds/inbox')).body.sounds;
  assert.equal(moved.file, kept.file);
  assert.equal(await (await fetch(app.url + moved.originalUrl)).text(), 'RIFFtonnerre');
});
