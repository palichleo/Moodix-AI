// (0.6.524) The voice of the conversation vocale on the server (lib/voice.mjs): its environment found, its process
// started at the first phrase with what it needs (the processor, no token, Hugging Face never asked), the sound of a
// phrase passed on, « stop », the process and its children ended. Pocket itself is tried apart, with the
// environment of a trial (claude_design/vocal-continu-code/outil/voix-serveur.mjs): it is not on every computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { FILES, NO_MEMORY_START, NO_NETWORK, NOT_INSTALLED, Voice, voicePython } from '../lib/voice.mjs';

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

/** (0.6.525) A catalog of the three files of the voice, small ones, and their bytes (for a fake Hugging Face). */
async function smallCatalog(root) {
  const real = JSON.parse(await readFile(new URL('../runner/downloads.json', import.meta.url), 'utf8')),
    catalog = {},
    bytes = {};
  for (const file of Object.values(FILES)) {
    const data = Buffer.from(`contenu de ${file}`);
    bytes[real[file].path] = data;
    catalog[file] = { ...real[file], size: data.length, sha256: createHash('sha256').update(data).digest('hex') };
  }
  const catalogPath = join(root, 'downloads.json');
  await writeFile(catalogPath, JSON.stringify(catalog));
  return { catalogPath, catalog, bytes };
}

/** Where Hugging Face keeps a file of the voice, under `hf`. */
const kept = (hf, source) =>
  join(hf, 'hub', 'models--kyutai--pocket-tts-without-voice-cloning', 'snapshots', source.revision, ...source.path.split('/'));

/** The voice of a trial (MOODIX_VOICE_PYTHON), its three files there. */
async function installed(root) {
  const python = join(root, 'venv', 'Scripts', 'python.exe'),
    hf = join(root, 'hf'),
    { catalogPath, catalog, bytes } = await smallCatalog(root);
  await mkdir(join(root, 'venv', 'Scripts'), { recursive: true });
  await writeFile(python, '');
  for (const source of Object.values(catalog)) {
    await mkdir(dirname(kept(hf, source)), { recursive: true });
    await writeFile(kept(hf, source), bytes[source.path]);
  }
  return {
    env: { MOODIX_VOICE_PYTHON: python, MOODIX_VOICE_HF_HOME: hf, HF_TOKEN: 'hf_secret', PATH: process.env.PATH },
    catalogPath,
  };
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
    const { env, catalogPath } = await installed(root),
      started = [],
      asked = [];
    const voice = new Voice({
      dataDir: join(root, 'data'),
      modelsDir: join(root, 'models'),
      env,
      catalogPath,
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
    const { env, catalogPath } = await installed(root);
    let lines = ['PORT 41235', 'FAILED Plus assez de mémoire pour charger la voix.'];
    const voice = new Voice({
      dataDir: join(root, 'data'),
      modelsDir: join(root, 'models'),
      env,
      catalogPath,
      spawnProcess: command => (command === 'taskkill' ? fakeProcess([]) : fakeProcess(lines)),
      fetchImpl: async () => new Response(new Uint8Array([1, 2])),
    });
    await assert.rejects(voice.speak('Bonjour.'), error => error.message === NO_MEMORY_START);
    assert.equal(voice.state, 'stopped');
    lines = ['PORT 41236', 'READY'];
    assert.ok(await voice.speak('Bonjour.'));
    await voice.close();
  } finally {
    await done();
  }
});

/** (0.6.525) An environment of the voice as lib/python-environment.mjs makes it, without uv: made at its first ensure. */
function fakeEnvironment(root, { fails = null } = {}) {
  const environment = {
    directory: join(root, 'data', 'engines', 'voice'),
    made: false,
    ensured: [],
    interpreter: () => join(environment.directory, 'venv', 'Scripts', 'python.exe'),
    prepared: async () => environment.made,
    async ensure(options) {
      environment.ensured.push(options);
      if (fails) throw new Error(fails);
      await mkdir(join(environment.directory, 'venv'), { recursive: true });
      await writeFile(join(environment.directory, 'verified.json'), '{}');
      environment.made = true;
      return environment.interpreter();
    },
    cancel: async () => {},
    close: async () => {},
  };
  return environment;
}

/** Hugging Face as the downloads ask it: /<repo>/resolve/<revision>/<path>, the bytes of the small catalog. */
const fakeHub = (bytes, asked = []) => async (url, init = {}) => {
  asked.push({ url, headers: init.headers ?? {} });
  const [, rest] = new URL(url).pathname.split('/resolve/'),
    path = rest.split('/').slice(1).map(decodeURIComponent).join('/');
  return bytes[path] ? new Response(bytes[path]) : new Response('absent', { status: 404 });
};
const roomy = async () => ({ bavail: 10 ** 12, bsize: 1 });
const HUB = 'https://huggingface.co/kyutai/pocket-tts-without-voice-cloning/resolve';

test('(0.6.525) « Télécharger »: the files of Kyutai where Hugging Face keeps them, then the environment, one bar', async () => {
  const { root, done } = await folder();
  try {
    const { catalogPath, catalog, bytes } = await smallCatalog(root),
      environment = fakeEnvironment(root),
      asked = [],
      modelsDir = join(root, 'models');
    const voice = new Voice({
      dataDir: join(root, 'data'),
      modelsDir,
      env: { HF_TOKEN: 'hf_secret' },
      catalogPath,
      environment,
      statfs: roomy,
      fetchImpl: fakeHub(bytes, asked),
    });
    let status = await voice.status();
    const files = Object.values(catalog).reduce((sum, source) => sum + source.size, 0);
    assert.equal(status.installed, false);
    assert.equal(status.model.left, files + 239839698, 'its files and its environment');
    assert.deepEqual(status.model.license.name, 'CC-BY-4.0');
    assert.equal(status.available, true);
    await voice.download();
    await voice.task;
    status = await voice.status();
    assert.equal(status.job.state, 'done', status.job.error);
    assert.equal(status.installed, true);
    // Laid where Pocket asks Hugging Face for them (snapshots/<revision>/<path>), offline from then on.
    for (const source of Object.values(catalog))
      assert.deepEqual(await readFile(kept(join(modelsDir, 'voice', 'hf'), source)), bytes[source.path]);
    assert.deepEqual(
      asked.map(({ url }) => url).sort(),
      Object.values(catalog)
        .map(({ revision, path }) => `${HUB}/${revision}/${path}`)
        .sort(),
    );
    assert.ok(asked.every(({ headers }) => !headers.Authorization), 'no token: the repository is open');
    assert.deepEqual(environment.ensured, [{ engineReads: false }], 'its environment made once, checked');
    // « Retirer »: nothing of it is left.
    status = await voice.remove();
    assert.equal(status.installed, false);
    assert.equal(await stat(join(modelsDir, 'voice')).catch(() => null), null);
    assert.equal(await stat(environment.directory).catch(() => null), null);
    await voice.close();
  } finally {
    await done();
  }
});

test('(0.6.525) an installation that fails says why in the words of the user: no network, a full disk', async () => {
  const { root, done } = await folder();
  try {
    const { catalogPath, bytes } = await smallCatalog(root);
    const tried = async options => {
      const voice = new Voice({
        dataDir: join(root, 'data'),
        modelsDir: join(root, 'models'),
        env: {},
        catalogPath,
        environment: fakeEnvironment(root, options),
        statfs: options.statfs ?? roomy,
        fetchImpl: options.fetchImpl ?? fakeHub(bytes),
      });
      await voice.download();
      await voice.task;
      const { job, installed: there } = await voice.status();
      await voice.close();
      await rm(join(root, 'models'), { recursive: true, force: true });
      return { ...job, there };
    };
    const offline = async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    };
    assert.deepEqual(await tried({ fetchImpl: offline }), { state: 'error', error: NO_NETWORK, there: false });
    // uv without network, once the files are there.
    const uv = await tried({ fails: 'error sending request for url (https://pypi.org/simple/torch/): dns error' });
    assert.deepEqual(uv, { state: 'error', error: NO_NETWORK, there: false });
    const full = await tried({ statfs: async () => ({ bavail: 1000, bsize: 1 }) });
    assert.equal(full.state, 'error');
    assert.match(full.error, /^Pas assez de place sur le disque pour la voix : libérez [\d,]+ (Mo|Go) environ/);
    // Anything else, with its reason.
    const other = await tried({ fails: 'uv a refusé le verrou' });
    assert.equal(
      other.error,
      'La voix ne s’est pas installée : son environnement n’a pas pu être préparé : uv a refusé le verrou',
    );
  } finally {
    await done();
  }
});

test('(0.6.525) the voice of a trial is neither downloaded nor taken away from the application', async () => {
  const { root, done } = await folder();
  try {
    const { env, catalogPath } = await installed(root);
    const voice = new Voice({ dataDir: join(root, 'data'), modelsDir: join(root, 'models'), env, catalogPath });
    assert.equal((await voice.status()).installed, true);
    await assert.rejects(voice.remove(), error => error.status === 409);
    assert.ok((await readdir(join(root, 'hf'))).length, 'its files stay');
  } finally {
    await done();
  }
});

test('(0.6.525) the voice that Windows ends for want of memory says so, as the page reads it', async () => {
  const { root, done } = await folder();
  try {
    const { env, catalogPath } = await installed(root);
    const voice = new Voice({
      dataDir: join(root, 'data'),
      modelsDir: join(root, 'models'),
      env,
      catalogPath,
      spawnProcess: command => {
        const child = fakeProcess(command === 'taskkill' ? [] : ['PORT 41237']);
        if (command !== 'taskkill')
          setTimeout(() => {
            child.exitCode = 3221225477;
            child.emit('exit', 3221225477);
          }, 20);
        return child;
      },
    });
    await assert.rejects(voice.speak('Bonjour.'), error => error.message === NO_MEMORY_START);
    assert.match(NO_MEMORY_START, /mémoire/, 'public/voice-out.mjs: outOfMemory');
    await voice.close();
  } finally {
    await done();
  }
});
