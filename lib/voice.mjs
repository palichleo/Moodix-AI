import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, readdir, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { problem } from './engine.mjs';
import { ModelDownloads, formatBytes } from './model-downloads.mjs';
import { PythonEnvironment } from './python-environment.mjs';

/**
 * (0.6.524) La voix de la conversation vocale (claude_design/vocal-continu-30-11, PLAN.md, part 6; his choice of
 * 30/11: Pocket TTS, the voice « estelle », the small French model of 6 layers), modelled on lib/dictation.mjs:
 * - It runs in a process of its own (runner/voice/serve.py), on the processor, started at the first phrase and
 *   stopped five minutes after the last one, with all the programs it started (`taskkill /T` on Windows).
 * - Its environment is its own, never the engine's: `uv sync` of the engine would take pocket-tts out of it again,
 *   and the check of lib/python-environment.mjs reads any other line as a change. Its Python, its site-packages
 *   and its models are where `python` and `hfHome` say (data/engines/voice, models/voice/hf), or where the
 *   developer points them (MOODIX_VOICE_PYTHON, MOODIX_VOICE_HF_HOME: the environment of a trial, read only).
 * - Without them, the voice is « not installed », and the page speaks with the voice of the system.
 * - Nothing leaves this computer: Hugging Face is never asked once it is installed (HF_HUB_OFFLINE), the card is
 *   never used (CUDA_VISIBLE_DEVICES empty), no token is passed on.
 *
 * (0.6.525) Installed from Paramètres › Moodix AI › Voix, as the dictation is (one « Télécharger », its licence said
 * first, « Retirer »): its environment made by uv in data/engines/voice from runner/voice/uv.lock (lib/python-
 * environment.mjs, as the engine's, never in it), and the three files of the open repository of Kyutai at their
 * fixed revisions (runner/downloads.json), laid where Hugging Face would have put them (models/voice/hf/hub), which
 * Pocket then reads without asking for them. One bar for the two, the files first (lib/model-downloads.mjs: resumed,
 * checked, the room on the disk read before), the environment after.
 */
export const VOICE_NAME = 'estelle';
export const LANGUAGE = 'french';
export const REPOSITORY = 'kyutai/pocket-tts-without-voice-cloning';
export const NOT_INSTALLED =
  'La voix de Moodix n’est pas installée : la conversation vocale parle avec la voix du système.';
const CLOSING = () => problem('L’application se ferme : la voix s’arrête.', 409);
const IDLE_MS = 5 * 60000;
const MAX_TEXT = 600;
const here = dirname(fileURLToPath(import.meta.url));
/** The files of the voice in runner/downloads.json, by their role. */
export const FILES = Object.freeze({
  model: 'pocket-tts-french-model.safetensors',
  tokenizer: 'pocket-tts-french-tokenizer.json',
  voice: 'pocket-tts-french-estelle.safetensors',
});
/** What the downloads see of the voice: a workflow of its own, whose three files are fixed. */
const WORKFLOW = {
  id: 'voice',
  name: 'Voix',
  builtin: true,
  pipeline: 'voice',
  components: Object.fromEntries(
    Object.entries(FILES).map(([role, file]) => [role, { policy: 'fixed', file, asset: `voice-${role}` }]),
  ),
};
/**
 * (0.6.525) Its environment, measured on 30/11 on Windows (a first installation on a copy, uv 0.13.7): `bytes`, what
 * it downloads (uv, its Python, the libraries of runner/voice/uv.lock with PyTorch for the processor); `room`, what it
 * takes on the disk once made, the cache of uv included. Read before anything is downloaded (lib/model-downloads.mjs).
 * Measured: 202 701 537 bytes of wheels (50 libraries, torch for the processor 126,6 Mo of them, as uv.lock and the
 * index of PyTorch give them), 21 901 844 of Python 3.13.14, 15 236 317 of uv; 843 513 605 bytes on the disk (uv links
 * the files of its cache into the environment rather than copying them). With the three files of Kyutai (226 846 855
 * bytes), 467 Mo downloaded in 78 s (28 s for the files, 50 for the environment).
 */
export const ENVIRONMENT = Object.freeze({ bytes: 239839698, room: 843513605 });
// What its check imports, in a process of its own, once the environment is made: Pocket, and PyTorch without CUDA.
const CHECK =
  'import torch,numpy,safetensors,sentencepiece,pocket_tts;from pocket_tts import TTSModel;' +
  'assert torch.version.cuda is None;assert not torch.cuda.is_available()';
const LATE =
  'L’installation de la voix a dépassé une heure : la connexion à Internet est sans doute lente. Relancez-la : ' +
  'ce qui est déjà téléchargé est gardé.';
export const NO_NETWORK =
  'Pas de connexion à Internet : la voix ne s’est pas installée. Réessayez une fois connecté, ce qui est déjà ' +
  'téléchargé est gardé.';
export const NO_ROOM = room =>
  `Pas assez de place sur le disque pour la voix : libérez ${formatBytes(room)} environ, puis réessayez.`;
export const NO_MEMORY_START =
  'Plus assez de mémoire pour démarrer la voix : fermez un programme ou attendez la fin de la génération, puis ' +
  'réessayez.';
export const UNSUPPORTED = 'La voix de Moodix demande Windows ou Linux, sur un processeur x64.';
// What uv, Node and Python say of a network that is not there (in their words, read in their errors).
const NETWORK = new RegExp(
  [
    'ENOTFOUND|EAI_AGAIN|getaddrinfo|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed|dns error|tcp connect',
    'error sending request|Could not connect|connexion a été coupée|Failed to fetch|failed to download|network',
  ].join('|'),
  'i',
);
const DISK = /ENOSPC|No space left|os error 112|not enough space|Pas assez de place|espace insuffisant/i;
const MEMORY = new RegExp(
  'MemoryError|not enough memory|DefaultCPUAllocator|bad_alloc|paging file|fichier de pagination|' +
    'os error 1455|WinError 1455|mémoire',
  'i',
);
// Its end by a lack of memory on Windows (0xC0000005, 0xC0000017, 0xC00000FD).
const MEMORY_CODES = new Set([3221225477, 3221225495, 3221225725, -1073741819, -1073741801, -1073741571]);

/** The program that ends a process with its children: `taskkill /T` on Windows, a kill elsewhere. */
function endTree(child, waitMs = 3000, spawnProcess = spawn) {
  if (!child?.pid || child.exitCode !== null) return Promise.resolve();
  if (process.platform !== 'win32') {
    child.kill();
    return Promise.resolve();
  }
  return new Promise(done => {
    let settled = false;
    const alone = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      done();
    };
    const timer = setTimeout(alone, waitMs);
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
 * The Python that runs the voice, and the site-packages of its environment: the Python a venv was made from when
 * its `pyvenv.cfg` says it, so that one process runs it (the python.exe of a venv starts that Python again as its
 * child on Windows: measured on 30/11, the family had to be ended to stop the voice).
 */
export async function voicePython(python) {
  const folder = dirname(dirname(python));
  try {
    const config = await readFile(join(folder, 'pyvenv.cfg'), 'utf8'),
      home = /^\s*home\s*=\s*(.+?)\s*$/m.exec(config)?.[1];
    if (home) {
      const windows = process.platform === 'win32',
        base = join(home, windows ? 'python.exe' : 'python3'),
        version = windows ? '' : ((await readdir(join(folder, 'lib'))).find(name => /^python3/.test(name)) ?? ''),
        sitePackages = windows ? join(folder, 'Lib', 'site-packages') : join(folder, 'lib', version, 'site-packages');
      if ((await stat(base).catch(() => null))?.isFile()) return { python: base, sitePackages };
    }
  } catch {
    // Not a venv (an environment of its own): its Python as it is.
  }
  return { python, sitePackages: '' };
}

export class Voice {
  constructor({
    dataDir,
    modelsDir,
    env = process.env,
    spawnProcess = spawn,
    fetchImpl = fetch,
    idleMs = IDLE_MS,
    // One thread or two: the first sound came in 0.05 to 0.07 s either way (30/11), and the processor stays to the
    // dictation and to the chat.
    threads = 2,
    startMs = 60000,
    script = join(here, '..', 'runner', 'voice', 'serve.py'),
    platform = process.platform,
    arch = process.arch,
    // (0.6.525) Where Moodix is, its catalog of downloads; tests give their own downloads and environment.
    root = join(here, '..'),
    catalogPath = join(root, 'runner', 'downloads.json'),
    downloads = null,
    environment = null,
    statfs = undefined,
  }) {
    // The environment of a trial, given by the developer (read only: never made nor taken away from here).
    this.given = Boolean(env.MOODIX_VOICE_PYTHON);
    this.hfHome = env.MOODIX_VOICE_HF_HOME || join(modelsDir, 'voice', 'hf');
    this.modelsFolder = join(modelsDir, 'voice');
    this.supported = ['win32', 'linux'].includes(platform) && arch === 'x64';
    this.makeEnvironment = () =>
      environment ??
      new PythonEnvironment({
        root,
        dataDir,
        directory: join(dataDir, 'engines', 'voice'),
        project: join(root, 'runner', 'voice'),
        check: CHECK,
        late: LATE,
        platform,
        arch,
      });
    this.environment = this.makeEnvironment();
    // The interpreter of its own environment is asked for at the start only (#start), never at construction.
    this.python = env.MOODIX_VOICE_PYTHON || '';
    this.sources = null;
    this.downloads =
      downloads ??
      new ModelDownloads({
        catalogPath,
        dataDir,
        fetchImpl,
        ...(statfs ? { statfs } : {}),
        families: () => ({ voice: true }),
        folderOf: (_family, role) => {
          const path = this.#where(role);
          return path ? dirname(path) : null;
        },
        assets: {
          // Found where Hugging Face keeps them, at their size (a file cut short is not one).
          resolve: async (_asset, { kind }) => {
            const path = this.#where(kind),
              info = path ? await stat(path).catch(() => null) : null;
            if (!info?.isFile() || info.size !== this.sources?.[FILES[kind]]?.size)
              throw Object.assign(new Error('not found'), { code: 'ENOENT' });
            return { path };
          },
          register: async () => {},
        },
        // Its environment comes with the files, in the same bar, once they are there.
        engine: {
          bytes: ENVIRONMENT.bytes,
          room: ENVIRONMENT.room,
          folder: this.environment.directory,
          needed: async () => !(await this.environment.prepared()),
          prepare: signal => this.#prepare(signal),
          progress: () => 'Préparation de la voix',
        },
      });
    this.job = { state: 'idle' };
    this.synced = false;
    Object.assign(this, { spawnProcess, fetchImpl, idleMs, threads, startMs, script, env });
    this.child = null;
    this.base = '';
    this.key = '';
    this.state = 'stopped';
    this.failure = '';
    // (0.6.547, S2) What it said of a phrase it could not say once ready (its memory): for the page that said it, not
    // a failure of its start shown in Paramètres; gone at the next phrase said.
    this.phraseFailure = '';
    // (0.6.547, S1) Counted at each stop: a start under way when it is stopped does not go on.
    this.epoch = 0;
    this.logs = [];
    this.starting = null;
    this.timer = null;
    this.closed = false;
    // The phrases being said: what a relaunch would cut (server.mjs, working).
    this.speaking = 0;
  }

  get busy() {
    return this.speaking > 0;
  }

  /** (0.6.525) Its three files in runner/downloads.json, read once. */
  async #sources() {
    this.sources ??= await this.downloads.catalog();
    return this.sources;
  }

  /** Where a file of the voice is, as Hugging Face keeps it: hub/models--…/snapshots/<revision>/<path>. */
  #where(role) {
    const source = this.sources?.[FILES[role]];
    if (!source?.revision || !source.path) return null;
    const repository = `models--${REPOSITORY.replace('/', '--')}`;
    return join(this.hfHome, 'hub', repository, 'snapshots', source.revision, ...source.path.split('/'));
  }

  /** Its three files, each with its size and whether it is here whole. */
  async #files() {
    const sources = await this.#sources(),
      files = [];
    for (const [role, file] of Object.entries(FILES)) {
      const size = sources[file]?.size ?? 0,
        path = this.#where(role),
        info = path ? await stat(path).catch(() => null) : null;
      files.push({ role, file, size, present: Boolean(size && info?.isFile() && info.size === size) });
    }
    return files;
  }

  /** Whether its environment and its files are on this computer (those of a trial, when the developer gives them). */
  async installed() {
    const files = await this.#files();
    if (!files.every(file => file.present)) return false;
    if (this.given) return Boolean((await stat(this.python).catch(() => null))?.isFile());
    return this.environment.prepared().catch(() => false);
  }

  async status() {
    const files = await this.#files(),
      sources = await this.#sources(),
      prepared = this.given || (await this.environment.prepared().catch(() => false)),
      installed = files.every(file => file.present) && (await this.installed()),
      license = sources[FILES.model]?.license;
    const bytes = files.reduce((sum, file) => sum + file.size, 0) + ENVIRONMENT.bytes,
      left = files.reduce((sum, file) => sum + (file.present ? 0 : file.size), 0) + (prepared ? 0 : ENVIRONMENT.bytes);
    return {
      installed,
      voice: VOICE_NAME,
      model: {
        name: 'Pocket TTS',
        repository: REPOSITORY,
        bytes,
        left,
        license: license?.name ? { name: license.name, url: license.url || '', limits: license.limits || '' } : null,
      },
      job: this.#jobView(),
      engine: { state: this.state, error: this.failure, ...(this.phraseFailure ? { phrase: this.phraseFailure } : {}) },
      // Greyed, not hidden: why it cannot be installed here.
      available: this.supported,
      ...(this.supported ? {} : { why: UNSUPPORTED }),
      ...(installed ? {} : { reason: NOT_INSTALLED }),
    };
  }

  /** The download as the page shows it: one bar, the files then the environment. */
  #jobView() {
    const job = this.job;
    if (job.state !== 'running') return { state: job.state, error: job.error ?? '' };
    const { received = 0, total = 0, current = '' } = this.downloads.status();
    return { state: 'running', received, total, current };
  }

  /** A failure of the installation in the user's words: no network, a full disk, else its reason. */
  #installFailure(error) {
    const text = String(error?.message ?? error ?? '');
    if (error?.status === 507 || DISK.test(text)) return NO_ROOM(this.#room());
    if (error?.cut || NETWORK.test(text)) return NO_NETWORK;
    // (lib/model-downloads.mjs speaks of the engine of the generations: here, the environment of the voice.)
    const reason = text.replace(/^(?:Les fichiers sont là, mais le|Le) moteur de génération/, 'son environnement');
    return `La voix ne s’est pas installée : ${reason.slice(0, 400)}`;
  }

  /** What an installation takes on the disk (the margin of lib/model-downloads.mjs left aside). */
  #room() {
    const files = Object.values(FILES).reduce((sum, file) => sum + (this.sources?.[file]?.size ?? 0), 0);
    return files + (ENVIRONMENT.room || ENVIRONMENT.bytes);
  }

  /** « Télécharger »: its files, then its environment, in one bar. */
  async download() {
    if (this.job.state === 'running') throw problem('La voix se télécharge déjà.', 409);
    if (!this.supported) throw problem(UNSUPPORTED, 409);
    if (this.given) throw problem('Cette voix est celle d’un essai : elle ne se télécharge pas d’ici.', 409);
    if (await this.installed()) return this.status();
    const job = { state: 'running' };
    this.job = job;
    this.cancelled = false;
    this.task = (async () => {
      await this.downloads.start(WORKFLOW);
      if (this.cancelled) this.downloads.cancel();
      await this.downloads.task;
      const { state, error } = this.downloads.status();
      if (state === 'cancelled' || this.cancelled) throw problem('Téléchargement arrêté.');
      if (state !== 'done') throw problem(error || 'Téléchargement arrêté.', 502);
    })().then(
      () => {
        if (this.job === job) this.job = { state: 'done' };
      },
      error => {
        if (this.job === job)
          this.job = this.cancelled ? { state: 'cancelled' } : { state: 'error', error: this.#installFailure(error) };
      },
    );
    return this.status();
  }

  /** The environment of the voice, made by uv (« Arrêter » stops uv: what it brought whole stays in its cache). */
  async #prepare(signal) {
    const stop = () => void this.environment.cancel?.();
    signal.addEventListener('abort', stop, { once: true });
    try {
      signal.throwIfAborted();
      await this.environment.ensure({ engineReads: false });
      this.synced = true;
    } finally {
      signal.removeEventListener('abort', stop);
    }
  }

  cancel() {
    if (this.job.state !== 'running') return;
    this.cancelled = true;
    this.downloads.cancel();
    void this.environment.cancel?.();
  }

  /** « Retirer »: its files and its environment leave this computer. */
  async remove() {
    if (this.job.state === 'running') throw problem('Arrêtez d’abord le téléchargement de la voix.', 409);
    if (this.given) throw problem('Cette voix est celle d’un essai : elle ne se retire pas d’ici.', 409);
    await this.stop();
    // (Windows lets go of a program a moment after it ended: tried again a second.)
    const gone = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 };
    await rm(this.modelsFolder, gone);
    await rm(this.environment.directory, gone);
    // Its environment known as made no more (prepared() answers from its state first).
    this.environment = this.makeEnvironment();
    this.synced = false;
    this.job = { state: 'idle' };
    this.failure = '';
    return this.status();
  }

  /** Started once, waited for: loading, then ready (its first line says its port, its next one that it is ready). */
  #ensure() {
    if (this.closed) return Promise.reject(CLOSING());
    if (this.state === 'ready' && this.child) {
      this.#touch();
      return Promise.resolve();
    }
    this.starting ??= this.#start().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  async #start() {
    const epoch = this.epoch,
      stopped = () => epoch !== this.epoch;
    if (!(await this.installed())) throw problem(NOT_INSTALLED, 409);
    // (0.6.525) Once a session, its environment as runner/voice/uv.lock says (an update may change it): uv finds
    // it all there in a moment, and the check it passed at its installation is not made again.
    if (!this.given && !this.synced) {
      try {
        await this.environment.ensure({ engineReads: true });
      } catch (error) {
        throw problem(`La voix ne démarre pas : son environnement n’est plus complet (${error.message}).`, 502);
      }
      this.synced = true;
    }
    const { python, sitePackages } = await voicePython(this.given ? this.python : this.environment.interpreter());
    // (0.6.547, S1) « Arrêter le modèle » (/api/stop) while it was being prepared: it gives its memory back, never
    // started behind the stop (5 minutes of memory taken).
    if (stopped()) throw problem('La voix a été arrêtée.', 409);
    this.key = randomBytes(24).toString('hex');
    this.failure = '';
    this.logs = [];
    this.state = 'loading';
    const env = {
      ...this.env,
      MOODIX_VOICE_KEY: this.key,
      CUDA_VISIBLE_DEVICES: '',
      HF_HOME: this.hfHome,
      HF_HUB_OFFLINE: '1',
      HF_HUB_DISABLE_TELEMETRY: '1',
      PYTHONDONTWRITEBYTECODE: '1',
      PYTHONIOENCODING: 'utf-8',
    };
    // No token of the user goes to it: the models it reads are public, and nothing is asked of Hugging Face.
    delete env.HF_TOKEN;
    delete env.HUGGING_FACE_HUB_TOKEN;
    const child = this.spawnProcess(
      python,
      ['-I', '-B', this.script, '--threads', String(this.threads), '--voice', VOICE_NAME, '--language', LANGUAGE,
        ...(sitePackages ? ['--site', sitePackages] : [])],
      { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true },
    );
    this.child = child;
    const said = line => {
      this.logs.push(line);
      if (this.logs.length > 60) this.logs.splice(0, this.logs.length - 60);
    };
    let ready, failed;
    const loaded = new Promise((resolve, reject) => {
      ready = resolve;
      failed = reject;
    });
    let rest = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      rest += chunk;
      const lines = rest.split(/\r?\n/);
      rest = lines.pop();
      for (const line of lines) {
        said(line);
        const port = /^PORT (\d+)$/.exec(line);
        if (port) this.base = `http://127.0.0.1:${port[1]}`;
        if (line === 'READY') ready();
        // (0.6.547, S2) Ready, it failed a phrase: said to the page of that phrase (engine.phrase), not as its start.
        if (line.startsWith('FAILED ') && this.state === 'ready' && this.child === child) {
          this.phraseFailure = line.slice(7);
          continue;
        }
        if (line.startsWith('FAILED ')) {
          // (0.6.525) A lack of memory in the words the page reads as one (public/voice-out.mjs, outOfMemory).
          this.failure = MEMORY.test(line) ? NO_MEMORY_START : line.slice(7);
          failed(problem(this.failure, 502));
        }
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => {
      for (const line of chunk.split(/\r?\n/)) if (line.trim()) said(line);
    });
    child.once('error', error => failed(problem(`La voix n’a pas démarré : ${error.message}`, 502)));
    child.once('exit', code => {
      if (this.child === child) {
        this.child = null;
        this.base = '';
        if (this.state !== 'stopped') {
          this.state = 'stopped';
          // (0.6.525) Ended by Windows for want of memory (its code), or saying so before its end.
          const memory = MEMORY_CODES.has(code) || MEMORY.test(this.logs.join('\n'));
          this.failure ||= memory ? NO_MEMORY_START : this.#said() || `la voix s’est arrêtée (code ${code})`;
        }
      }
      failed(problem(this.failure || `La voix s’est arrêtée (code ${code}).`, 502));
    });
    const late = setTimeout(() => failed(problem('La voix n’a pas démarré à temps.', 504)), this.startMs);
    try {
      await loaded;
    } catch (error) {
      await this.stop();
      this.failure = error.message;
      throw error;
    } finally {
      clearTimeout(late);
    }
    if (this.closed) {
      await this.stop();
      throw CLOSING();
    }
    if (stopped()) {
      await this.stop();
      throw problem('La voix a été arrêtée.', 409);
    }
    this.state = 'ready';
    this.#touch();
  }

  /** What Python said of its stop, its last error line (a MemoryError, a module missing). */
  #said() {
    const line = [...this.logs].reverse().find(text => /Error|error|mémoire|memory|Traceback/.test(text));
    return (line ?? '').trim().slice(0, 240);
  }

  #touch() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.stop().catch(() => {}), this.idleMs);
    this.timer.unref?.();
  }

  /** The first phrase of the mode: the voice starts while the user speaks (the button of the Chat, /api/voice/warm). */
  warm() {
    void this.#ensure().catch(() => {});
  }

  /**
   * A phrase said: the stream of its WAV (PCM 16 bits, mono, 24 kHz), to be sent to the page as it comes. `signal`:
   * the page let it go (« stop », the mode left), and the phrase stops there.
   */
  async speak(text, { signal } = {}) {
    const words = String(text ?? '').trim().slice(0, MAX_TEXT);
    if (!words) throw problem('Rien à dire.');
    this.speaking++;
    // (0.6.547, S3) Counted until its sound has been sent whole (or let go), not until its headers came.
    let open = true;
    const done = () => {
      if (open) this.speaking--;
      open = false;
    };
    try {
      await this.#ensure();
      signal?.throwIfAborted();
      const response = await this.fetchImpl(`${this.base}/speak`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: words }),
        signal,
      });
      if (!response.ok) {
        const said = await response.json().catch(() => ({}));
        throw problem(said.error || `La voix n’a pas pu dire cette phrase (${response.status}).`, 502);
      }
      this.#touch();
      this.phraseFailure = '';
      const reader = response.body.getReader();
      return new ReadableStream({
        async pull(controller) {
          try {
            const { value, done: over } = await reader.read();
            if (over) {
              done();
              controller.close();
            } else controller.enqueue(value);
          } catch (error) {
            done();
            controller.error(error);
          }
        },
        cancel(reason) {
          done();
          return reader.cancel(reason).catch(() => {});
        },
      });
    } catch (error) {
      done();
      if (signal?.aborted) throw problem('Phrase arrêtée.', 499);
      if (error.status) throw error;
      throw problem(`La voix ne répond pas${error.cause?.code ? ` (${error.cause.code})` : ''}.`, 502);
    }
  }

  /** « stop »: the phrase under way stops in the voice too (the page has cut its sound already). */
  async hush() {
    if (this.state !== 'ready' || !this.base) return false;
    try {
      await this.fetchImpl(`${this.base}/stop`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.key}` },
        signal: AbortSignal.timeout(2000),
      });
      return true;
    } catch {
      return false;
    }
  }

  async stop() {
    this.epoch++;
    clearTimeout(this.timer);
    this.timer = null;
    const child = this.child;
    this.child = null;
    this.base = '';
    this.state = 'stopped';
    if (!child) return;
    try {
      child.stdin?.end();
    } catch {
      // Already closed.
    }
    await endTree(child, 3000, this.spawnProcess);
  }

  /** The chat model stopped by hand (/api/stop): the voice gives its memory back too. */
  unload() {
    return this.stop();
  }

  async close() {
    this.closed = true;
    // (0.6.525) An installation under way stops: what came whole is kept for the next one.
    this.cancel();
    await this.task?.catch(() => {});
    await this.downloads.close?.();
    await this.environment.close?.();
    await this.starting?.catch(() => {});
    await this.stop();
  }
}

/** A stream of the voice (a web stream from fetch) as Node writes it to a response. */
export const nodeStream = body => (body ? Readable.fromWeb(body) : null);
