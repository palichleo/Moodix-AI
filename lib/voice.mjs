import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { problem } from './engine.mjs';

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
  }) {
    const windows = platform === 'win32';
    this.python =
      env.MOODIX_VOICE_PYTHON ||
      join(dataDir, 'engines', 'voice', windows ? 'Scripts' : 'bin', windows ? 'python.exe' : 'python');
    this.hfHome = env.MOODIX_VOICE_HF_HOME || join(modelsDir, 'voice', 'hf');
    Object.assign(this, { spawnProcess, fetchImpl, idleMs, threads, startMs, script, env });
    this.child = null;
    this.base = '';
    this.key = '';
    this.state = 'stopped';
    this.failure = '';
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

  /** Whether its Python and its model are on this computer. */
  async installed() {
    const [python, model] = await Promise.all([
      stat(this.python).catch(() => null),
      stat(join(this.hfHome, 'hub', `models--${REPOSITORY.replace('/', '--')}`)).catch(() => null),
    ]);
    return Boolean(python?.isFile() && model?.isDirectory());
  }

  async status() {
    const installed = await this.installed();
    return {
      installed,
      voice: VOICE_NAME,
      model: {
        name: 'Pocket TTS',
        repository: REPOSITORY,
        license: { name: 'CC-BY-4.0', url: `https://huggingface.co/${REPOSITORY}` },
      },
      engine: { state: this.state, error: this.failure },
      ...(installed ? {} : { reason: NOT_INSTALLED }),
    };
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
    if (!(await this.installed())) throw problem(NOT_INSTALLED, 409);
    const { python, sitePackages } = await voicePython(this.python);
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
        if (line.startsWith('FAILED ')) {
          this.failure = line.slice(7);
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
          this.failure ||= this.#said() || `la voix s’est arrêtée (code ${code})`;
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
      return response.body;
    } catch (error) {
      if (signal?.aborted) throw problem('Phrase arrêtée.', 499);
      if (error.status) throw error;
      throw problem(`La voix ne répond pas${error.cause?.code ? ` (${error.cause.code})` : ''}.`, 502);
    } finally {
      this.speaking--;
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
    await this.starting?.catch(() => {});
    await this.stop();
  }
}

/** A stream of the voice (a web stream from fetch) as Node writes it to a response. */
export const nodeStream = body => (body ? Readable.fromWeb(body) : null);
