import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { access, open, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { basename, isAbsolute, resolve, dirname, join, delimiter } from 'node:path';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { prepareModel } from './gguf.mjs';
import { shardPaths } from './gguf-layout.mjs';
import {
  cardState,
  memoryState,
  modelProfile,
  outOfMemory,
  placementArgs,
  tooOldEngine,
  unreadableModel,
} from './llm-profiles.mjs';
import { cudaBuild } from './gpu-devices.mjs';

export function problem(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

export const defaults = Object.freeze({
  enginePath: '',
  modelPath: '',
  projectorPath: '',
  contextSize: 8192,
  maxOutputTokens: 4096,
  gpuLayers: 999,
});

export function normalizeConfig(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw problem('Configuration invalide.');
  const result = {};
  for (const key of ['enginePath', 'modelPath', 'projectorPath']) {
    if (typeof input[key] !== 'string' || input[key].length > 4096 || /[\0\r\n]/.test(input[key])) {
      throw problem(`Chemin invalide : ${key}.`);
    }
    result[key] = input[key].trim().replace(/^"(.*)"$/, '$1');
  }
  if (!Number.isInteger(input.contextSize) || input.contextSize < 1024 || input.contextSize > 262144) {
    throw problem('Le contexte doit être compris entre 1 024 et 262 144 tokens.');
  }
  const maxOutputTokens = input.maxOutputTokens ?? Math.min(4096, input.contextSize);
  if (
    !Number.isInteger(maxOutputTokens) ||
    maxOutputTokens < 128 ||
    maxOutputTokens > Math.min(32768, input.contextSize)
  )
    throw problem('La sortie doit être comprise entre 128 tokens et le minimum du contexte et de 32 768 tokens.');
  if (!Number.isInteger(input.gpuLayers) || input.gpuLayers < 0 || input.gpuLayers > 999) {
    throw problem('Le nombre de couches GPU doit être compris entre 0 et 999.');
  }
  return { ...result, contextSize: input.contextSize, maxOutputTokens, gpuLayers: input.gpuLayers };
}

async function checkFile(path, label, gguf = false) {
  if (!path || !isAbsolute(path)) throw problem(`${label} : indique un chemin absolu vers le fichier.`);
  try {
    if (!(await stat(path)).isFile()) throw new Error('not a file');
    await access(path, gguf || process.platform === 'win32' ? constants.R_OK : constants.X_OK);
  } catch (error) {
    if (!gguf && process.platform === 'linux' && ['EACCES', 'EPERM'].includes(error.code))
      throw problem(`${label} non exécutable : ${path}. Vérifiez les permissions du fichier (chmod +x) et du dossier.`);
    throw problem(`${label} introuvable ou inaccessible : ${path}`);
  }
  if (!gguf) return;
  if (!/\.gguf$/i.test(path)) throw problem(`${label} : un fichier .gguf est attendu.`);
  const handle = await open(path, 'r');
  try {
    const header = Buffer.alloc(4);
    const { bytesRead } = await handle.read(header, 0, 4, 0);
    if (bytesRead !== 4 || header.toString('ascii') !== 'GGUF')
      throw problem(`${label} : le fichier n’est pas un GGUF valide.`);
  } finally {
    await handle.close();
  }
}

async function freePort() {
  const probe = createServer();
  await new Promise((yes, no) => {
    probe.once('error', no);
    probe.listen(0, '127.0.0.1', yes);
  });
  const port = probe.address().port;
  await new Promise(yes => probe.close(yes));
  return port;
}

export async function nativeEnvironment(config, environment = process.env) {
  const env = { ...environment },
    directories = [dirname(config.enginePath)];
  // Ollama place CUDA à côté du moteur, mais ne l'ajoute pas au chemin du processus lancé seul.
  if (config.gpuLayers > 0 && !env.GGML_BACKEND_PATH) {
    for (const folder of ['cuda_v12', 'cuda_v13']) {
      const directory = join(dirname(config.enginePath), folder);
      const library = join(directory, process.platform === 'win32' ? 'ggml-cuda.dll' : 'libggml-cuda.so');
      try {
        await access(library, constants.R_OK);
      } catch {
        continue;
      }
      env.GGML_BACKEND_PATH = library;
      directories.unshift(directory);
      break;
    }
  }
  const prepend = value =>
    [...new Set([...directories, ...(value || '').split(delimiter).filter(Boolean)])].join(delimiter);
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') || 'PATH';
  env[pathKey] = prepend(env[pathKey]);
  if (process.platform === 'linux') env.LD_LIBRARY_PATH = prepend(env.LD_LIBRARY_PATH);
  return env;
}

/** What tells one launch from another for its placement: the model, its context, its layers, its cards. */
export function placedKey(config, devices) {
  return JSON.stringify([
    config.modelPath,
    config.projectorPath || '',
    config.contextSize,
    config.gpuLayers,
    devices?.cards ?? null,
  ]);
}

export class Engine {
  constructor({ spawnProcess = spawn, cacheDir, readCardMemory, readCard, readMemory = memoryState, devices = null } = {}) {
    this.spawnProcess = spawnProcess;
    this.cacheDir = cacheDir;
    // (Cartes graphiques) The cards this llama-server is given, asked at each start (lib/gpu-devices.mjs,
    // engineDevices): null, or a computer with one card, launches it as before, to the byte.
    this.devices = devices;
    // What the last launch put where: { key, cards, whole } (whole: Moodix's own count put all of the model on its
    // card), kept after a stop. Read when a generation decides whether the model has to leave (lib/tool-runtime.mjs).
    this.placed = null;
    // (0.6.530) Asked only for a model the table of lib/llm-profiles.mjs knows; tests pass their own.
    // (0.6.630) The card with what is free and taken of it ({ total, free, used }); a reader of its size alone
    // (`readCardMemory`, as before) counts it as free.
    this.readCard =
      readCard ??
      (readCardMemory
        ? async () => {
            const total = await readCardMemory();
            return total ? { total, free: total, used: 0 } : null;
          }
        : card => cardState(card ? { card } : undefined));
    this.readMemory = readMemory;
    // (0.6.630) What the placement of the model launched says beyond its arguments: the context it runs with
    // when the one asked does not fit, what the user is told when it will be slow here, how far it is loaded.
    this.contextSize = null;
    this.notice = '';
    this.progress = null;
    // The lines logged since the start, those dropped from `logs` included.
    this.logged = 0;
    // The profile of the model launched (lib/llm-profiles.mjs), null for most: ChatModel.request reads it.
    this.profile = null;
    this.state = 'stopped';
    this.logs = [];
    this.error = '';
    this.busy = false;
    this.child = null;
    this.vision = false;
    this.activeRequest = null;
  }

  status() {
    return {
      state: this.state,
      vision: this.vision,
      busy: this.busy,
      logs: [...this.logs],
      error: this.error,
      // (0.6.630) While it loads: the share of what it takes on the card that is there (null: not known).
      progress: this.state === 'loading' ? this.progress : null,
      notice: ['loading', 'ready'].includes(this.state) ? this.notice : '',
    };
  }

  log(text) {
    const clean = String(text).replace(/\x1b\[[0-9;]*m/g, '');
    for (const line of clean.split(/\r?\n/)) {
      if (!line.trim()) continue;
      this.logs.push(line.slice(0, 1500));
      this.logged++;
    }
    this.logs = this.logs.slice(-70);
    // (0.6.530) Its last words may come after its exit: an architecture it does not know is said all the same.
    if (this.state === 'error' && !this.child) {
      const unreadable = unreadableModel(clean.split(/\r?\n/));
      if (unreadable) this.error = unreadable;
    }
  }

  /**
   * The file chosen as the engine must be llama-server: a folder of llama.cpp holds a dozen
   * programs, and another one (a launcher with commands, Ollama…) fails later with a message
   * about its own arguments ("unknown command '-m'"). llama-server answers --version with
   * "version: <number>"; a program that answers something else is named for what it is.
   */
  async #checkEngine(path, env) {
    let output = '';
    const code = await new Promise(done => {
      let child;
      try {
        child = this.spawnProcess(path, ['--version'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env });
      } catch {
        return done(null);
      }
      const timer = setTimeout(() => {
        child.kill?.();
        done(null);
      }, 15000);
      for (const stream of [child.stdout, child.stderr])
        stream?.on('data', chunk => {
          if (output.length < 4000) output += chunk;
        });
      child.once('error', () => {
        clearTimeout(timer);
        done(null);
      });
      child.once('close', value => {
        clearTimeout(timer);
        done(value);
      });
    });
    // Nothing said in time, or not started: the launch itself will tell.
    if (code === null) return '';
    // (0.6.530) What it said, for its version (lib/llm-profiles.mjs, tooOldEngine).
    if (/\bversion:\s*\d+/i.test(output)) return output;
    const said = output
      .split(/\r?\n/)
      .map(line => line.trim())
      .find(Boolean);
    throw problem(
      `Ce fichier n’est pas llama-server : ${basename(path)}` +
        (said ? ` répond « ${said.slice(0, 160)} »` : ' ne répond pas comme llama-server') +
        '. Choisissez llama-server' +
        (process.platform === 'win32' ? '.exe' : '') +
        ' dans le dossier de llama.cpp (pas llama, llama-cli ni Ollama).',
    );
  }

  async start(config) {
    if (this.child || this.state === 'loading' || this.state === 'stopping')
      throw problem('Le moteur est déjà démarré. Arrêtez-le avant de changer de modèle.', 409);
    this.state = 'loading';
    this.error = '';
    this.logs = [];
    this.vision = false;
    this.profile = null;
    this.contextSize = null;
    this.notice = '';
    this.progress = null;
    this.logged = 0;
    const loadController = new AbortController();
    this.loadController = loadController;
    this.placed = null;
    try {
      // (Cartes graphiques) « Processeur » chosen in the block: no layer on a card, whatever « Où il tourne » says.
      // Not known (asked too early, a failure): launched as before.
      const devices = (await (async () => this.devices?.(config))().catch(() => null)) ?? null;
      if (devices?.cpu && config.gpuLayers !== 0) config = { ...config, gpuLayers: 0 };
      await checkFile(config.enginePath, 'Moteur llama-server');
      if (process.platform === 'win32' && !/\.exe$/i.test(config.enginePath))
        throw problem('Sous Windows, sélectionne llama-server.exe.');
      if (config.projectorPath) {
        await checkFile(config.projectorPath, 'Projecteur de vision', true);
        if (resolve(config.projectorPath) === resolve(config.modelPath))
          throw problem('Le modèle et son projecteur doivent être deux fichiers différents.');
      }
      // (0.6.630) A model cut in several files (`…-00001-of-00003.gguf`): each part must be there, and llama.cpp
      // is given the first, whichever was chosen. A model in one file: itself, as before.
      const parts = shardPaths(config.modelPath);
      for (const [index, part] of parts.entries())
        await checkFile(part, parts.length > 1 ? `Modèle (partie ${index + 1} sur ${parts.length})` : 'Modèle', true);
      const modelPath = parts[0];
      const prepared = await prepareModel(modelPath, this.cacheDir, message => this.log(message));
      // (0.6.530) What its architecture needs (lib/llm-profiles.mjs): for most models, nothing, and nothing asked.
      const profile = await modelProfile(modelPath);
      const projectorSize = profile && config.projectorPath ? (await stat(config.projectorPath)).size : 0;
      const env = await nativeEnvironment(config);
      // The layers on the card and the context are always set here: llama.cpp's own fitting
      // (« --fit », on by default, which adjusts only what is unset) has nothing to change, and
      // probed the card at every start. Said by its variable, which a build without it ignores
      // (an unknown argument would stop it); one set by the user stays.
      env.LLAMA_ARG_FIT ??= 'off';
      // (0.6.453) The dictation keeps in memory only the prompt of its slot (lib/dictation.mjs): the cache of the
      // other prompts (8 GiB at most by default) held every dictation, some 20 MB each (measured, 26/11: 3.0 GB
      // then 5.3 GB after 100 of them). Said by its variable too.
      if (config.promptCache === false) env.LLAMA_ARG_CACHE_RAM ??= '0';
      // (Cartes graphiques) The cards it is given, for a build of CUDA; another kind (Vulkan…) sees them all as before.
      if (devices && Object.keys(devices.env).length) {
        if (cudaBuild(config.enginePath, env) !== false) Object.assign(env, devices.env);
        else if (config.gpuLayers > 0)
          this.log('Ce llama.cpp n’est pas fait pour CUDA : le choix des cartes graphiques ne s’applique pas à lui.');
      }
      if (loadController.signal.aborted) throw problem('Démarrage interrompu.');
      const version = await this.#checkEngine(config.enginePath, env);
      // Stopped while the file was being asked what it is: nothing is launched behind the stop.
      if (loadController.signal.aborted) throw problem('Démarrage interrompu.');
      // (0.6.530) A build that says its number, older than this architecture: said before anything is loaded.
      const tooOld = profile ? tooOldEngine(profile, version) : '';
      if (tooOld) throw problem(tooOld);
      this.apiKey = randomBytes(24).toString('hex');
      this.profile = profile;
      await new Promise((launched, refused) => {
        this.exited = new Promise(done => {
          const launch = { config, prepared, profile, projectorSize, env, loadController, done, devices };
          this.#launch(launch).then(launched, error => {
            done();
            refused(error);
          });
        });
      });
    } catch (error) {
      if (
        this.loadController === loadController &&
        !loadController.signal.aborted &&
        this.state !== 'stopping' &&
        this.state !== 'stopped'
      ) {
        this.state = 'error';
        this.error = error.message;
      }
      throw error;
    }
  }

  /**
   * One launch of llama-server. (0.6.630) A model whose profile counts its placement (lib/moe-placement.mjs)
   * that runs out of memory while it loads is launched again, twice at most, with more of it on the processor
   * (`attempt`); `done` ends the wait of stop() once the last launch is over.
   */
  async #launch(launch) {
    const { config, prepared, profile, projectorSize, env, loadController, done, devices, attempt = 0 } = launch;
    const counted = Boolean(profile?.layout),
      // (Cartes graphiques) Several cards seen: llama.cpp spreads the model over them itself (Moodix counts for one).
      several = Boolean(devices?.several),
      cardId = devices?.card ?? null;
    // The card as it is now: what the launch before took of it is given back. (Cartes graphiques) The card it is
    // given, when it is given one of several.
    const card = profile && config.gpuLayers > 0 && !several ? await this.readCard(cardId ?? undefined) : null;
    const placement = profile
      ? placementArgs(profile, {
          card: card?.total ?? null,
          cardFree: card?.free ?? null,
          ram: counted ? this.readMemory() : null,
          contextSize: config.contextSize,
          projectorSize,
          gpuLayers: config.gpuLayers,
          attempt,
          several,
        })
      : { args: [], said: '' };
    const port = await freePort();
    // Stopped while the card was asked: nothing is launched behind the stop.
    if (loadController.signal.aborted) throw problem('Démarrage interrompu.');
    this.port = port;
    this.base = `http://127.0.0.1:${port}`;
    // What the placement changes of the settings: a context that does not fit, a card too small for the model.
    const contextSize = placement.contextSize ?? config.contextSize,
      gpuLayers = placement.gpuLayers ?? config.gpuLayers;
    const args = [
      '-m',
      prepared.path,
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--api-key',
      this.apiKey,
      '--ctx-size',
      String(contextSize),
      // (0.6.630) A card nobody could measure: left unset, for llama.cpp's own fitting to set it (below).
      ...(placement.fit ? [] : ['--n-gpu-layers', String(gpuLayers)]),
      '--parallel',
      '1',
      '--jinja',
      '--reasoning-format',
      'deepseek',
      '--offline',
    ];
    // (0.6.451) The dictation sets the threads it was measured with (lib/dictation.mjs), those that write and
    // (0.6.453) those that read; the chat leaves them to llama.cpp.
    if (config.threads) args.push('--threads', String(config.threads));
    if (config.threadsBatch) args.push('--threads-batch', String(config.threadsBatch));
    if (config.projectorPath) args.push('--mmproj', config.projectorPath);
    if (gpuLayers === 0) args.push('--no-mmproj-offload');
    if (prepared.override) {
      args.push('--override-kv', prepared.override);
      this.log('Compatibilité Qwen3.5 : MTP déclaré sans poids, désactivé en mémoire. Fichier GGUF inchangé.');
    }
    // (0.6.530) Last, after every argument of before: a model the table does not know is launched as before.
    if (placement.args.length) {
      args.push(...placement.args.filter(arg => arg !== '--no-mmproj-offload' || !args.includes(arg)));
      this.log(`${profile.name} : ${placement.said}.`);
      // (Cartes graphiques) Left to llama.cpp on several cards, without an argument of its own: said all the same.
    } else if (placement.fit && placement.said) this.log(`${profile.name} : ${placement.said}.`);
    this.contextSize = contextSize;
    this.placed = {
      key: placedKey(config, devices),
      cards: devices?.cards ?? null,
      // Said by Moodix's own count only: a model it does not count, or left to llama.cpp, may hold part of the RAM.
      whole: gpuLayers > 0 && placement.whole === true,
    };
    this.notice = placement.notice ?? '';
    this.progress = null;
    if (this.notice) this.log(this.notice);
    const from = this.logged;
    const child = this.spawnProcess(config.enginePath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: placement.fit ? { ...env, LLAMA_ARG_FIT: 'on' } : env,
    });
    this.child = child;
    const finish = (code, signal) => {
      if (this.child !== child) return done();
      this.child = null;
      const said = this.logged - from,
        lacked = counted && said > 0 && outOfMemory(this.logs.slice(-said));
      // (0.6.630) Out of memory while loading: once more with more of the model on the processor.
      if (this.state === 'loading' && !loadController.signal.aborted && lacked && attempt < 2) {
        this.log('Mémoire insuffisante : nouvel essai avec une plus grande part du modèle sur le processeur.');
        this.#launch({ ...launch, attempt: attempt + 1 }).catch(error => {
          if (!loadController.signal.aborted && this.state === 'loading') {
            this.state = 'error';
            this.error = error.message;
          }
          done();
        });
        return;
      }
      loadController.abort();
      this.activeRequest?.abort();
      this.busy = false;
      this.vision = false;
      this.progress = null;
      if (this.state !== 'stopping') {
        this.state = 'error';
        // (0.6.530) A build that does not know the model's architecture (the copy of Ollama, an older
        // llama.cpp): what to do, rather than a code.
        this.error ||= unreadableModel(this.logs);
        if (lacked)
          this.error ||=
            'La mémoire manque pour charger ce modèle, même avec ses experts sur le processeur. ' +
            'Fermez d’autres programmes ou réduisez le contexte.';
        this.error ||= `Le moteur s’est arrêté (${signal || `code ${code}`}). Consultez les journaux.`;
      }
      done();
    };
    // Its last words may come a moment after its exit: a counted model that leaves while it loads is given that
    // moment, for a lack of memory to be read before the launch is called failed.
    child.once('exit', (code, signal) => {
      if (counted && this.state === 'loading' && this.child === child) setTimeout(() => finish(code, signal), 250);
      else finish(code, signal);
    });
    child.once('error', error => {
      this.error = `Impossible de lancer le moteur : ${error.message}`;
      finish(null, null);
    });
    child.stdout?.on('data', data => this.log(data));
    child.stderr?.on('data', data => this.log(data));
    this.log('Chargement des fichiers locaux…');
    this.waitForReady(child, Boolean(config.projectorPath));
    if (placement.expected > 0 && card) this.#watch(child, card.used, placement.expected, cardId);
  }

  /**
   * (0.6.630) How far the loading is, for a model whose placement says what it takes on the card: what the
   * card holds more than before the launch, out of what is expected, asked every second until it is ready.
   */
  async #watch(child, before, expected, cardId = null) {
    while (this.child === child && this.state === 'loading') {
      const card = await this.readCard(cardId ?? undefined).catch(() => null);
      if (this.child !== child || this.state !== 'loading') break;
      // Never back: another program gives some of the card back while the model loads (seen: 2, 1, 67, 97, 96).
      if (card)
        this.progress = Math.max(this.progress ?? 0, Math.min(99, Math.round(((card.used - before) / expected) * 100)));
      await delay(1000);
    }
    if (this.child === child || !this.child) this.progress = null;
  }

  async waitForReady(child, vision) {
    const signal = this.loadController.signal;
    const deadline = Date.now() + 300000;
    try {
      while (!signal.aborted && this.child === child) {
        try {
          const response = await fetch(`${this.base}/health`, {
            headers: { Authorization: `Bearer ${this.apiKey}` },
            signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]),
          });
          const body = await response.json();
          if (response.ok && body.status === 'ok' && !signal.aborted && this.child === child) {
            this.state = 'ready';
            this.vision = vision;
            this.log('Moteur prêt.');
            return;
          }
        } catch {
          /* Le port n'écoute pas encore pendant le chargement. */
        }
        if (Date.now() > deadline)
          throw new Error('Le chargement dépasse cinq minutes. Vérifiez les journaux et la mémoire disponible.');
        await delay(500, undefined, { signal });
      }
    } catch (error) {
      if (signal.aborted || this.child !== child) return;
      this.error = error.message;
      this.state = 'error';
      child.kill();
    }
  }

  async stop() {
    this.activeRequest?.abort();
    this.loadController?.abort();
    this.vision = false;
    if (!this.child) {
      this.state = 'stopped';
      this.busy = false;
      this.error = '';
      return;
    }
    this.state = 'stopping';
    const child = this.child;
    child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 3000);
    force.unref();
    await this.exited;
    clearTimeout(force);
    this.state = 'stopped';
    this.error = '';
  }
}
