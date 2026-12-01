// (0.6.547) Relecture du mode vocal (1/12), the voice on the server (lib/voice.mjs): S1 to S3, each failing without
// its correction. A fake process and a fake Python, nothing is started.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { FILES, NO_MEMORY_START, Voice } from '../lib/voice.mjs';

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
/** Its three files, small, where Hugging Face keeps them, and a Python of a trial. */
async function installed(root) {
  const real = JSON.parse(await readFile(new URL('../runner/downloads.json', import.meta.url), 'utf8')),
    catalog = {},
    hf = join(root, 'hf');
  for (const file of Object.values(FILES)) {
    const data = Buffer.from(`contenu de ${file}`);
    catalog[file] = { ...real[file], size: data.length, sha256: createHash('sha256').update(data).digest('hex') };
    const at = join(hf, 'hub', 'models--kyutai--pocket-tts-without-voice-cloning', 'snapshots', real[file].revision,
      ...real[file].path.split('/'));
    await mkdir(dirname(at), { recursive: true });
    await writeFile(at, data);
  }
  const catalogPath = join(root, 'downloads.json');
  await writeFile(catalogPath, JSON.stringify(catalog));
  const python = join(root, 'venv', 'Scripts', 'python.exe');
  await mkdir(dirname(python), { recursive: true });
  await writeFile(python, '');
  return { env: { MOODIX_VOICE_PYTHON: python, MOODIX_VOICE_HF_HOME: hf }, catalogPath };
}
async function voiceIn(t, { body = () => new Uint8Array([82, 73, 70, 70]) } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'moodix-voix-relue-')),
    spawned = [];
  const voice = new Voice({
    dataDir: join(root, 'data'),
    modelsDir: join(root, 'models'),
    ...(await installed(root)),
    spawnProcess: command => {
      if (command === 'taskkill') {
        const killer = new EventEmitter();
        setImmediate(() => killer.emit('close', 0));
        return killer;
      }
      const child = fakeProcess();
      spawned.push(child);
      return child;
    },
    fetchImpl: async () => new Response(body()),
  });
  t.after(async () => {
    await voice.close();
    await rm(root, { recursive: true, force: true });
  });
  return { voice, spawned };
}

test('S1 · stopped while it is being prepared, the voice does not start behind the stop', async t => {
  const { voice, spawned } = await voiceIn(t);
  voice.warm();
  await voice.unload();
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(spawned.length, 0, 'no process started after the stop');
  assert.equal(voice.state, 'stopped');
  // Asked again afterwards, it starts.
  await voice.speak('Bonjour.').then(body => body.cancel());
  assert.equal(voice.state, 'ready');
});

test('S2 · a phrase it could not say once ready is the page’s, not a failure of its start', async t => {
  const { voice, spawned } = await voiceIn(t);
  await (await voice.speak('Bonjour.')).cancel();
  spawned[0].stdout.write('FAILED Plus assez de mémoire pour la voix.\n');
  await new Promise(resolve => setTimeout(resolve, 50));
  const { engine } = await voice.status();
  assert.deepEqual(engine, { state: 'ready', error: '', phrase: 'Plus assez de mémoire pour la voix.' });
  assert.notEqual(engine.error, NO_MEMORY_START);
  await (await voice.speak('Encore.')).cancel();
  assert.deepEqual((await voice.status()).engine, { state: 'ready', error: '' }, 'gone at the next phrase said');
});

test('S3 · a phrase counts as being said until its sound is sent whole', async t => {
  const { voice } = await voiceIn(t);
  const body = await voice.speak('Une longue phrase.');
  assert.equal(voice.busy, true, 'its sound not read yet');
  const reader = body.getReader();
  while (!(await reader.read()).done);
  assert.equal(voice.busy, false);
  const cut = await voice.speak('Coupée.');
  await cut.cancel();
  assert.equal(voice.busy, false, 'let go: no longer counted');
});
