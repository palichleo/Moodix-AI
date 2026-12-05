import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import {
  BUSY,
  CONSENT,
  UNAVAILABLE,
  VOICE_MODELS,
  Voice,
  builtinVoice,
  soundInfo,
  voiceSettings,
} from '../lib/voice.mjs';
import { voiceAction, voiceRequest } from '../lib/voice-routes.mjs';
import { readFileInfo, stampRecord } from '../lib/media-info.mjs';

const fixture = fileURLToPath(new URL('./fixtures/fake-voice-engine.mjs', import.meta.url));
const PROGRAM = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';
const GGUF = Buffer.from('GGUF\x03\0\0\0');
const GIB = 1024 ** 3;
const MODEL = VOICE_MODELS['zonos3-mini'];
const CONVERSATION = '11111111-2222-4333-8444-555555555555';
const playing = (env = {}) => (command, args, options) =>
  spawn(process.execPath, [fixture, ...args], { ...options, env: { ...options.env, ...env, FAKE_COMMAND: command } });

/** A WAV of `seconds` of silence: PCM 16 bits by default, or 32-bit float. */
function wav(seconds, { rate = 24000, channels = 1, bits = 16, float = false } = {}) {
  const data = Math.round(seconds * rate) * channels * (bits / 8),
    bytes = Buffer.alloc(44 + data);
  bytes.write('RIFF', 0, 'latin1');
  bytes.writeUInt32LE(36 + data, 4);
  bytes.write('WAVEfmt ', 8, 'latin1');
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(float ? 3 : 1, 20);
  bytes.writeUInt16LE(channels, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * channels * (bits / 8), 28);
  bytes.writeUInt16LE(channels * (bits / 8), 32);
  bytes.writeUInt16LE(bits, 34);
  bytes.write('data', 36, 'latin1');
  bytes.writeUInt32LE(data, 40);
  return bytes;
}
/** An MP3 of `frames` frames of MPEG-1 layer III, 128 kbit/s, 44.1 kHz (1152 samples each), behind an ID3 tag. */
function mp3(frames) {
  const length = Math.floor((144 * 128000) / 44100),
    frame = Buffer.alloc(length);
  frame.set([0xff, 0xfb, 0x90, 0x00]);
  const tag = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 10, ...Array(10).fill(0)]);
  return Buffer.concat([tag, ...Array.from({ length: frames }, () => frame)]);
}

async function program(folder) {
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, PROGRAM), 'engine', { mode: 0o700 });
}

/** A gallery that keeps what it is given, as lib/gallery.mjs answers (a take numbered). */
function keeper() {
  const kept = [];
  const numbered = record => ({ ...record, outputs: record.outputs.map(output => ({ ...output, take: 7 })) });
  return { kept, put: async (record, options) => (kept.push({ record, options }), numbered(record)) };
}

async function setup(t, given = {}) {
  const { model = true, card = true, cpu = true, free = 8 * GIB, env = {}, busy = () => false, ...options } = given;
  const root = await mkdtemp(join(tmpdir(), 'moodix-voice-'));
  const dataDir = join(root, 'data'),
    modelsDir = join(root, 'models'),
    outputDir = join(root, 'output');
  if (model) {
    await mkdir(join(modelsDir, 'voice'), { recursive: true });
    for (const file of [MODEL.model, MODEL.projector]) await writeFile(join(modelsDir, 'voice', file), GGUF);
  }
  if (card) await program(join(dataDir, 'engines', 'llama.cpp', 'b12977-cuda-13.5'));
  if (cpu) await program(join(dataDir, 'engines', 'dictation', 'b12774-cpu'));
  const gallery = keeper(),
    stamped = [];
  const voice = await new Voice({
    dataDir,
    modelsDir,
    catalogPath: join(root, 'no-catalog.json'),
    chatBuilds: { root: join(dataDir, 'engines', 'llama.cpp') },
    dictationBuilds: { root: join(dataDir, 'engines', 'dictation') },
    outputDir,
    gallery,
    stamp: async record => stamped.push(record),
    persist: () => true,
    cardBusy: busy,
    readCard: async () => ({ total: 12 * GIB, free, used: 12 * GIB - free }),
    spawnProcess: playing(env),
    ...options,
  }).load();
  t.after(async () => {
    await voice.close();
    await rm(root, { recursive: true, force: true });
  });
  return { root, dataDir, modelsDir, outputDir, voice, gallery, stamped };
}

const said = (voice, what) =>
  voice.engine.logs.filter(line => line.startsWith(what + ' : ')).map(line => JSON.parse(line.slice(what.length + 3)));

test('a sound is read for what it is and how long it lasts: a WAV of any format, an MP3', () => {
  assert.deepEqual(soundInfo(wav(6)), { kind: 'wav', seconds: 6 });
  const float = wav(2.5, { rate: 48000, channels: 2, bits: 32, float: true });
  assert.deepEqual(soundInfo(float), { kind: 'wav', seconds: 2.5 });
  const { kind, seconds } = soundInfo(mp3(200));
  assert.equal(kind, 'mp3');
  assert.ok(Math.abs(seconds - (200 * 1152) / 44100) < 0.01, String(seconds));
  assert.throws(() => soundInfo(Buffer.from('not a sound at all')), error => error.status === 415);
});

test('the settings: the model of the table, a folder only when it is absolute', () => {
  assert.deepEqual(voiceSettings({}), { model: 'zonos3-mini', folder: '' });
  assert.deepEqual(voiceSettings({ model: 'other', folder: 'relative/path' }), { model: 'zonos3-mini', folder: '' });
  const folder = join(tmpdir(), 'voix');
  assert.equal(voiceSettings({ folder }).folder, folder);
});

test('the voices of ZONOS3 Mini are named in French, the French one first', () => {
  assert.deepEqual(builtinVoice('Gaspard_fr_M_1'), {
    id: 'Gaspard_fr_M_1',
    name: 'Gaspard',
    language: 'fr',
    said: 'Gaspard · français, homme',
  });
  assert.equal(MODEL.voices.length, 27);
  assert.equal(MODEL.voices[0].id, MODEL.defaultVoice);
  assert.equal(builtinVoice('Imogen_en-British_F_1').said, 'Imogen · anglais, femme');
});

test('without its files the voice says why, and nothing is launched', async t => {
  const { voice } = await setup(t, { model: false });
  const status = await voice.status();
  assert.equal(status.installed, false);
  assert.equal(status.reason, UNAVAILABLE);
  // (0.6.785) Each of its files, here or not: said on its page, in Paramètres › Modèles.
  assert.deepEqual(status.model.files.map(file => [file.file, file.present]), [[MODEL.model, false], [MODEL.projector, false]]);
  assert.equal(status.model.left, status.model.files.reduce((sum, file) => sum + file.size, 0));
  await assert.rejects(voice.speak({ text: 'Bonjour.', conversationId: CONVERSATION }), error => error.status === 409);
  assert.equal(voice.engine.state, 'stopped');
});

test('the folder of the setting is where its files are read (the files of a trial left where they are)', async t => {
  const { voice, root } = await setup(t, { model: false });
  const elsewhere = join(root, 'ailleurs');
  await mkdir(elsewhere, { recursive: true });
  for (const file of [MODEL.model, MODEL.projector]) await writeFile(join(elsewhere, file), GGUF);
  assert.equal((await voice.status()).installed, false);
  await voice.save({ folder: elsewhere });
  const status = await voice.status();
  assert.equal(status.installed, true);
  assert.equal(status.folder, elsewhere);
  assert.deepEqual(status.model.files.map(file => [file.file, file.present]), [[MODEL.model, true], [MODEL.projector, true]]);
  const { bytes } = await voice.speak({ text: 'Bonjour.', keep: false });
  assert.equal(soundInfo(bytes).kind, 'wav');
  assert.equal(said(voice, 'Lancé')[0].model, join(elsewhere, MODEL.model));
});

test('a reply said with a voice of the model becomes a take of sound, its sheet saying it is synthetic', async t => {
  const { voice, gallery, stamped, outputDir } = await setup(t);
  const record = await voice.speak({
    text: '  Tu entends ce silence ?  ',
    language: 'fr',
    seed: 7,
    voice: { builtin: 'Gaspard_fr_M_1' },
    conversationId: CONVERSATION,
    character: 'Estelle',
  });
  const [{ record: kept, options }] = gallery.kept;
  assert.equal(options.persist, true);
  assert.equal(kept.mediaType, 'audio');
  assert.equal(kept.provider, 'native');
  assert.equal(kept.conversationId, CONVERSATION);
  assert.equal(kept.workflowName, 'Voix · ZONOS3 Mini');
  assert.equal(kept.prompt, 'Tu entends ce silence ?');
  assert.match(kept.parameters.synthetic_voice, /^Voix de synthèse faite par ZONOS3 Mini \(Zyphra\)/);
  assert.deepEqual(kept.parameters.voice, { builtin: 'Gaspard_fr_M_1', name: 'Gaspard' });
  assert.equal(kept.parameters.character, 'Estelle');
  assert.equal(kept.parameters.seed, 7);
  assert.equal(kept.parameters.seed_given, true);
  assert.equal(kept.outputs[0].source.subfolder, 'son');
  assert.match(kept.outputs[0].source.filename, /^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d_zonos3-mini_[0-9a-f]{4}\.wav$/);
  assert.equal(record.outputs[0].take, 7);
  assert.equal(stamped.length, 1);
  const file = await readFile(join(outputDir, 'son', kept.outputs[0].source.filename));
  assert.equal(soundInfo(file).seconds, kept.parameters.seconds);
  // What the engine was asked: the voice by its name, the language, the seed; a WAV back.
  const [asked] = said(voice, 'Reçu');
  const input = 'Tu entends ce silence ?';
  const wanted = { model: 'tts', input, lang: 'fr', seed: 7, response_format: 'wav', voice: 'Gaspard_fr_M_1' };
  assert.deepEqual(asked, wanted);
  // On the card, with the build made for it.
  const [launched] = said(voice, 'Lancé');
  assert.equal(launched.layers, '999');
  assert.match(launched.command, /b12977-cuda-13\.5/);
});

test('the sheet written into the WAV says the voice is one of synthesis, with no path of this computer', async t => {
  const { voice, outputDir } = await setup(t, {
    stamp: null,
  });
  const record = await voice.speak({ text: 'Bonjour à toi.', seed: 3, conversationId: CONVERSATION });
  await stampRecord(outputDir, record, { version: '0.6.720' });
  const info = await readFileInfo(join(outputDir, 'son', record.outputs[0].source.filename));
  assert.equal(info.mediaType, 'audio');
  assert.equal(info.workflowName, 'Voix · ZONOS3 Mini');
  assert.match(info.parameters.synthetic_voice, /Voix de synthèse/);
  assert.equal(info.parameters.generation_time, undefined);
  assert.ok(!JSON.stringify(info).includes(outputDir.replaceAll('\\', '\\\\')));
});

test('a recording is never kept as a voice without the word of the user, and is kept with it', async t => {
  const { voice, dataDir } = await setup(t);
  const unsaid = error => error.status === 400 && error.message.includes(CONSENT);
  await assert.rejects(voice.addSample(wav(8), { name: 'Estelle' }), unsaid);
  await assert.rejects(voice.addSample(wav(3), { consent: true }), /de 5 à 60 secondes/);
  await assert.rejects(voice.addSample(wav(65), { consent: true }), /de 5 à 60 secondes/);
  const sample = await voice.addSample(wav(8), { name: ' Estelle ', consent: true });
  assert.equal(sample.name, 'Estelle');
  assert.equal(sample.kind, 'wav');
  assert.equal(sample.seconds, 8);
  assert.equal(sample.consent.said, CONSENT);
  assert.deepEqual((await voice.samples()).map(item => item.id), [sample.id]);
  assert.deepEqual((await readdir(join(dataDir, 'voices'))).sort(), [`${sample.id}.json`, `${sample.id}.wav`].sort());
  // An MP3 too.
  const other = await voice.addSample(mp3(300), { consent: true });
  assert.equal(other.kind, 'mp3');
  assert.equal(other.name, 'Enregistrement');
  assert.equal((await voice.sampleSound(other.id)).mime, 'audio/mpeg');
  await voice.removeSample(other.id);
  assert.deepEqual((await voice.samples()).map(item => item.id), [sample.id]);
});

test('a reply said with a recording sends its sound to the engine; one kept without the word is refused', async t => {
  const { voice, dataDir, gallery } = await setup(t);
  const bytes = wav(8),
    sample = await voice.addSample(bytes, { name: 'Estelle', consent: true });
  await voice.speak({ text: 'Bonsoir.', voice: { sample: sample.id }, conversationId: CONVERSATION });
  const [asked] = said(voice, 'Reçu');
  assert.equal(asked.speaker_ref_b64, `${bytes.toString('base64').length} caractères`);
  assert.equal(asked.voice, undefined);
  assert.deepEqual(gallery.kept[0].record.parameters.voice, { recording: 'Estelle', consent: CONSENT });
  // Its word taken out of its sheet (by hand): never copied.
  const path = join(dataDir, 'voices', `${sample.id}.json`);
  await writeFile(path, JSON.stringify({ ...sample, consent: null }));
  const again = id => voice.speak({ text: 'Bonsoir.', voice: { sample: id }, keep: false });
  await assert.rejects(again(sample.id), error => error.status === 403);
  await assert.rejects(again('00000000-0000-4000-8000-000000000000'), error => error.status === 404);
});

test('no voice while a creation holds the card: refused, nothing launched', async t => {
  let busy = true;
  const { voice, gallery } = await setup(t, { busy: () => busy });
  const refused = error => error.status === 409 && error.message === BUSY;
  await assert.rejects(voice.speak({ text: 'Bonjour.', conversationId: CONVERSATION }), refused);
  assert.equal(voice.engine.state, 'stopped');
  assert.equal(gallery.kept.length, 0);
  assert.equal((await voice.status()).busy, true);
  busy = false;
  await voice.speak({ text: 'Bonjour.', keep: false });
  assert.equal(voice.engine.state, 'ready');
});

test('a creation that starts stops the engine of the voice (release); the next reply starts it again', async t => {
  const { voice } = await setup(t);
  assert.equal(await voice.release(), false);
  await voice.speak({ text: 'Bonjour.', keep: false });
  assert.equal(voice.engine.state, 'ready');
  assert.equal(await voice.release(), true);
  assert.equal(voice.engine.state, 'stopped');
  await voice.speak({ text: 'Encore.', keep: false });
  assert.equal(said(voice, 'Lancé').length, 1, 'the logs start again with each launch');
});

test('the card without room for it: on the processor, with the build of the dictation', async t => {
  const { voice } = await setup(t, { free: 1 * GIB });
  await voice.speak({ text: 'Bonjour.', keep: false });
  const [launched] = said(voice, 'Lancé');
  assert.equal(launched.layers, '0');
  assert.match(launched.command, /b12774-cpu/);
  assert.equal((await voice.status()).engine.place, 'cpu');
});

test('a card that refuses it: the processor takes it', async t => {
  const { voice } = await setup(t, { env: { FAKE_REFUSE: '1' } });
  await voice.speak({ text: 'Bonjour.', keep: false });
  assert.equal(voice.running.place, 'cpu');
});

test('without any build of llama.cpp, the voice says where to install one', async t => {
  const { voice } = await setup(t, { card: false, cpu: false });
  const status = await voice.status();
  assert.equal(status.installed, false);
  // (0.6.786) Where llama.cpp is installed today (« Paramètres › Mise à jour › Composants » is gone).
  assert.match(status.reason, /Paramètres › Application › Ordinateur et moteurs\.$/);
  await assert.rejects(voice.speak({ text: 'Bonjour.', keep: false }), /Application › Ordinateur et moteurs/);
});

test('the engine stops a while after the last reply', async t => {
  const { voice } = await setup(t, { idleMs: 200 });
  await voice.speak({ text: 'Bonjour.', keep: false });
  assert.equal(voice.engine.state, 'ready');
  for (let tries = 0; tries < 50 && voice.engine.state !== 'stopped'; tries++) await delay(50);
  assert.equal(voice.engine.state, 'stopped');
});

test('what is asked is checked: a reply, its length, its language, its seed', async t => {
  const { voice } = await setup(t);
  await assert.rejects(voice.speak({ text: '   ', keep: false }), /Écrivez la réplique/);
  await assert.rejects(voice.speak({ text: 'a'.repeat(601), keep: false }), /600 caractères/);
  await assert.rejects(voice.speak({ text: 'Hola.', language: 'xx', keep: false }), /ne parle pas/);
  await assert.rejects(voice.speak({ text: 'Hola.', seed: -1, keep: false }), /Graine/);
  await assert.rejects(voice.speak({ text: 'Hola.', voice: { builtin: 'Nobody' }, keep: false }), /n’a pas de voix/);
  await assert.rejects(voice.speak({ text: 'Hola.', conversationId: 'nope' }), /Conversation/);
  assert.equal(voice.engine.state, 'stopped');
});

test('an engine that cannot say the reply is said, and nothing is kept', async t => {
  const { voice, gallery } = await setup(t, { env: { FAKE_FAIL: '1' } });
  const asked = voice.speak({ text: 'Bonjour.', conversationId: CONVERSATION });
  await assert.rejects(asked, /n’a pas pu dire cette réplique \(500\)/);
  assert.equal(gallery.kept.length, 0);
});

/** A request and a response as the server gives them to the routes. */
function exchange(method, url, body = null) {
  const sent = {};
  const req = Object.assign(
    (async function* () {
      if (body) yield body;
    })(),
    { method, headers: { 'content-length': String(body?.length ?? 0) } },
  );
  const res = {
    headers: {},
    setHeader: (key, value) => (res.headers[key] = value),
    writeHead: (status, headers) => Object.assign(sent, { status, headers }),
    end: bytes => (sent.bytes = bytes),
  };
  const send = (status, value) => Object.assign(sent, { status, value });
  const parsed = new URL(url, 'http://127.0.0.1');
  return { sent, req, res, send, url: parsed, path: parsed.pathname };
}

test('the routes: the state, a recording sent as it is, a reply kept or only heard', async t => {
  const { voice } = await setup(t);
  let call = exchange('GET', '/api/voice');
  assert.equal(await voiceRequest({ voice, ...call }), true);
  assert.equal(call.sent.value.installed, true);
  assert.deepEqual(call.sent.value.samples, []);
  call = exchange('POST', '/api/voice/samples?name=Estelle&consent=1', wav(6));
  assert.equal(await voiceRequest({ voice, ...call }), true);
  assert.equal(call.sent.status, 201);
  const id = call.sent.value.id;
  call = exchange('POST', '/api/voice/samples?name=Autre', wav(6));
  await assert.rejects(voiceRequest({ voice, ...call }), error => error.status === 400);
  call = exchange('GET', `/api/voice/samples/${id}`);
  assert.equal(await voiceRequest({ voice, ...call }), true);
  assert.equal(call.sent.headers['Content-Type'], 'audio/wav');
  // Heard only (« Écouter »): the WAV itself, no take.
  call = exchange('POST', '/api/voice/speak');
  const heard = { text: 'Bonjour.', keep: false, voice: { sample: id } };
  assert.equal(await voiceAction({ voice, ...call, body: heard }), true);
  assert.equal(call.sent.headers['Content-Type'], 'audio/wav');
  assert.equal(soundInfo(call.sent.bytes).kind, 'wav');
  // Kept: its conversation named in its project.
  const named = [];
  call = exchange('POST', '/api/voice/speak');
  await voiceAction({
    voice,
    ...call,
    body: { text: 'Bonjour.', conversationId: CONVERSATION, project: 'p1' },
    nameProject: (conversation, project) => named.push([conversation, project]),
  });
  assert.equal(call.sent.value.record.conversationId, CONVERSATION);
  assert.deepEqual(named, [[CONVERSATION, 'p1']]);
  assert.equal(await voiceRequest({ voice, ...exchange('GET', '/api/other') }), false);
});

test('(0.6.722) a WAV put in the case « Réplique » is kept as a take of sound, said as imported', async t => {
  const { voice, gallery, outputDir } = await setup(t);
  const record = await voice.importSound(wav(3), { conversationId: CONVERSATION, name: 'ma réplique.wav' });
  const [{ record: kept }] = gallery.kept;
  assert.equal(kept.mediaType, 'audio');
  assert.equal(kept.workflowName, 'Son importé');
  assert.equal(kept.prompt, 'ma réplique');
  assert.deepEqual(kept.parameters, { imported: true, seconds: 3 });
  assert.equal(record.outputs[0].take, 7);
  assert.equal(soundInfo(await readFile(join(outputDir, 'son', kept.outputs[0].source.filename))).seconds, 3);
  await assert.rejects(voice.importSound(mp3(100), { conversationId: CONVERSATION }), error => error.status === 415);
  await assert.rejects(voice.importSound(wav(1), { conversationId: 'nope' }), error => error.status === 400);
  // By its route, its conversation named in its project.
  const named = [];
  const call = exchange('POST', `/api/voice/import?conversationId=${CONVERSATION}&project=p2&name=r.wav`, wav(2));
  const nameProject = (conversation, project) => named.push([conversation, project]);
  assert.equal(await voiceRequest({ voice, ...call, nameProject }), true);
  assert.equal(call.sent.status, 201);
  assert.equal(call.sent.value.record.prompt, 'r');
  assert.deepEqual(named, [[CONVERSATION, 'p2']]);
});

test('(0.6.723) a reply said by a character of the Distribution takes the voice of its sheet', async t => {
  const { voice, gallery } = await setup(t);
  const sheets = {
    m1: { name: 'Estelle', voice: { builtin: 'Gaspard_fr_M_1' } },
    m2: { name: 'Muet', voice: null },
  };
  const memberVoice = async (project, id) => (project === 'p1' ? (sheets[id] ?? null) : null);
  const sent = { builtin: 'Imogen_en-British_F_1' };
  const body = { text: 'Bonjour.', conversationId: CONVERSATION, project: 'p1', voice: sent };
  let call = exchange('POST', '/api/voice/speak');
  await voiceAction({ voice, ...call, body: { ...body, member: 'm1' }, memberVoice });
  const [{ record }] = gallery.kept;
  assert.deepEqual(record.parameters.voice, { builtin: 'Gaspard_fr_M_1', name: 'Gaspard' });
  assert.equal(record.parameters.character, 'Estelle');
  // One without a voice of its own: the voice the page sent.
  call = exchange('POST', '/api/voice/speak');
  await voiceAction({ voice, ...call, body: { ...body, member: 'm2' }, memberVoice });
  assert.deepEqual(gallery.kept[1].record.parameters.voice, { builtin: 'Imogen_en-British_F_1', name: 'Imogen' });
  // No voice at all, or a character gone: said.
  const { voice: _sent, ...bare } = body;
  call = exchange('POST', '/api/voice/speak');
  const mute = voiceAction({ voice, ...call, body: { ...bare, member: 'm2' }, memberVoice });
  await assert.rejects(mute, /Muet n’a pas de voix/);
  call = exchange('POST', '/api/voice/speak');
  const gone = voiceAction({ voice, ...call, body: { ...body, member: 'm9' }, memberVoice });
  await assert.rejects(gone, error => error.status === 404);
});

test('(0.6.766) a voice of the model speaks its own language; a recording, or no voice, French as before', async t => {
  const { voice, gallery } = await setup(t);
  const speak = async body => {
    const call = exchange('POST', '/api/voice/speak');
    await voiceAction({ voice, ...call, body: { conversationId: CONVERSATION, ...body } });
    return said(voice, 'Reçu').at(-1).lang;
  };
  // Imogen, British English, an English line (essais réels of 05/12: sent « fr »).
  const imogen = { builtin: 'Imogen_en-British_F_1' };
  assert.equal(await speak({ text: 'This one was my grandmother’s favourite book.', voice: imogen }), 'en');
  assert.equal(gallery.kept.at(-1).record.parameters.language, 'en');
  assert.equal(await speak({ text: 'Hallo.', voice: { builtin: 'Liesel_de_F_1' } }), 'de');
  assert.equal(await speak({ text: '你好。', voice: { builtin: 'Meilin_zh-energetic_F_1' } }), 'zh');
  // Asked by the page: its language.
  assert.equal(await speak({ text: 'Bonjour.', voice: imogen, language: 'fr' }), 'fr');
  // No voice (Gaspard), a recording: French.
  assert.equal(await speak({ text: 'Bonjour.' }), 'fr');
  const sample = await voice.addSample(wav(6), { name: 'Estelle', consent: true });
  assert.equal(await speak({ text: 'Bonjour.', voice: { sample: sample.id } }), 'fr');
  // A character of the Distribution: the language of the voice of its sheet.
  const memberVoice = async () => ({ name: 'Nora', voice: imogen });
  const call = exchange('POST', '/api/voice/speak');
  const body = { text: 'Hello.', conversationId: CONVERSATION, project: 'p1', member: 'm1' };
  await voiceAction({ voice, ...call, body, memberVoice });
  assert.equal(said(voice, 'Reçu').at(-1).lang, 'en');
  // Every voice of the table says its language, one the model speaks.
  for (const item of MODEL.voices) assert.ok(MODEL.languages.includes(item.language), item.id);
});
