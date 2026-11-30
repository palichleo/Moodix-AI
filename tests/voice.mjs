// (0.6.524) The voice of the conversation vocale on the server (lib/voice.mjs): its environment found, its process
// started at the first phrase with what it needs (the processor, no token, Hugging Face never asked), the sound of a
// phrase passed on, « stop », the process and its children ended. Pocket itself is tried apart, with the
// environment of a trial (claude_design/vocal-continu-code/outil/voix-serveur.mjs): it is not on every computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { NOT_INSTALLED, Voice, voicePython } from '../lib/voice.mjs';

async function folder() {
  const root = await mkdtemp(join(tmpdir(), 'moodix-voix-'));
  return { root, done: () => rm(root, { recursive: true, force: true }) };
}

/** A process of the voice as serve.py is: it says its port, then that it is ready (or why not). */
function fakeProcess(lines = ['PORT 41234', 'READY']) {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.stdin = new PassThrough();
  child.pid = 4242;
  child.exitCode = null;
  child.kill = () => {
    child.exitCode = 1;
    child.emit('exit', 1);
  };
  setImmediate(() => child.stdout.write(lines.map(line => line + '\n').join('')));
  return child;
}

async function installed(root) {
  const python = join(root, 'venv', 'Scripts', 'python.exe'),
    hf = join(root, 'hf');
  await mkdir(join(root, 'venv', 'Scripts'), { recursive: true });
  await writeFile(python, '');
  await mkdir(join(hf, 'hub', 'models--kyutai--pocket-tts-without-voice-cloning'), { recursive: true });
  return { MOODIX_VOICE_PYTHON: python, MOODIX_VOICE_HF_HOME: hf, HF_TOKEN: 'hf_secret', PATH: process.env.PATH };
}

test('without its environment, the voice is not installed and says so', async () => {
  const { root, done } = await folder();
  try {
    const voice = new Voice({ dataDir: join(root, 'data'), modelsDir: join(root, 'models'), env: {} });
    const status = await voice.status();
    assert.equal(status.installed, false);
    assert.equal(status.reason, NOT_INSTALLED);
    assert.equal(status.model.license.name, 'CC-BY-4.0');
    await assert.rejects(voice.speak('Bonjour.'), error => error.status === 409);
  } finally {
    await done();
  }
});

test('the Python a venv was made from runs the voice, with the site-packages of that venv', async () => {
  const { root, done } = await folder();
  try {
    const home = join(root, 'base');
    await mkdir(home, { recursive: true });
    await writeFile(join(home, process.platform === 'win32' ? 'python.exe' : 'python3'), '');
    await mkdir(join(root, 'venv', 'Scripts'), { recursive: true });
    await mkdir(join(root, 'venv', 'lib', 'python3.13'), { recursive: true });
    await writeFile(join(root, 'venv', 'pyvenv.cfg'), `home = ${home}\ninclude-system-site-packages = false\n`);
    const found = await voicePython(join(root, 'venv', 'Scripts', 'python.exe'));
    assert.equal(found.python, join(home, process.platform === 'win32' ? 'python.exe' : 'python3'));
    assert.match(found.sitePackages, /site-packages$/);
    const alone = await voicePython(join(root, 'other', 'python.exe'));
    assert.deepEqual(alone, { python: join(root, 'other', 'python.exe'), sitePackages: '' });
  } finally {
    await done();
  }
});

test('a phrase starts the voice on the processor, without a token, and its sound is passed on', async () => {
  const { root, done } = await folder();
  try {
    const env = await installed(root),
      started = [],
      asked = [];
    const voice = new Voice({
      dataDir: join(root, 'data'),
      modelsDir: join(root, 'models'),
      env,
      spawnProcess: (command, args, options) => {
        started.push({ command, args, options });
        return fakeProcess();
      },
      fetchImpl: async (url, init) => {
        asked.push({ url, init });
        if (url.endsWith('/stop')) return new Response('{}');
        return new Response(new Uint8Array([82, 73, 70, 70]), { headers: { 'Content-Type': 'audio/wav' } });
      },
    });
    const body = await voice.speak('  Que voulez-vous créer ?  ');
    assert.ok(body);
    assert.equal(started.length, 1);
    const [{ args, options }] = started;
    assert.ok(args.includes('-I') && args.includes('--voice') && args[args.indexOf('--voice') + 1] === 'estelle');
    assert.equal(args[args.indexOf('--language') + 1], 'french');
    assert.equal(options.env.CUDA_VISIBLE_DEVICES, '');
    assert.equal(options.env.HF_HUB_OFFLINE, '1');
    assert.equal(options.env.HF_HOME, env.MOODIX_VOICE_HF_HOME);
    assert.equal(options.env.HF_TOKEN, undefined, 'no token of the user goes to it');
    assert.ok(options.env.MOODIX_VOICE_KEY.length >= 32);
    assert.equal(asked[0].url, 'http://127.0.0.1:41234/speak');
    assert.equal(JSON.parse(asked[0].init.body).text, 'Que voulez-vous créer ?');
    assert.equal(asked[0].init.headers.Authorization, `Bearer ${options.env.MOODIX_VOICE_KEY}`);
    // The next phrase: the same process.
    await voice.speak('Je lance l’image.');
    assert.equal(started.length, 1);
    assert.equal(await voice.hush(), true);
    assert.ok(asked.at(-1).url.endsWith('/stop'));
    await voice.close();
    assert.equal(voice.state, 'stopped');
    // On Windows, its children ended with it.
    if (process.platform === 'win32') assert.equal(started.at(-1).command, 'taskkill');
  } finally {
    await done();
  }
});

test('a voice that does not load says why, and the next phrase tries again', async () => {
  const { root, done } = await folder();
  try {
    const env = await installed(root);
    let lines = ['PORT 41235', 'FAILED Plus assez de mémoire pour charger la voix.'];
    const voice = new Voice({
      dataDir: join(root, 'data'),
      modelsDir: join(root, 'models'),
      env,
      spawnProcess: command => (command === 'taskkill' ? fakeProcess([]) : fakeProcess(lines)),
      fetchImpl: async () => new Response(new Uint8Array([1, 2])),
    });
    await assert.rejects(voice.speak('Bonjour.'), /mémoire/);
    assert.equal(voice.state, 'stopped');
    lines = ['PORT 41236', 'READY'];
    assert.ok(await voice.speak('Bonjour.'));
    await voice.close();
  } finally {
    await done();
  }
});
