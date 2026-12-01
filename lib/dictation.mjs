import { availableParallelism } from 'node:os';
import { readdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Engine, problem } from './engine.mjs';
import { LlamaBuilds, serverIn } from './llama-builds.mjs';
import { ModelDownloads } from './model-downloads.mjs';
import { atomicJson } from './update-files.mjs';
import { isStop } from '../public/voice-mode.mjs';

/**
 * La dictée (0.6.451): what is said into the microphone, written into the field by Qwen3-ASR 1.7B (Alibaba,
 * Apache-2.0), which a second llama-server runs apart from the chat's. Measured on 26/11 on 100 French sentences of
 * FLEURS, through Moodix (0.6.453, on a copy, claude_design/chat-vocal/outil/essai-moodix.mjs): 4 % of the words
 * wrong, a sentence of 9 s written in 2.1 s on the processor alone (i5-14600KF), its engine at 3.0 GB; on the card,
 * in 0.3 s, the card then holding 3.6 GB (claude_design/chat-vocal/ETUDE.md). The 1.7 s of the study « on the
 * processor » most likely had the card's help: a build made for a card hands it the reading of the prompt, even
 * with no layer there (--op-offload), and the build of the processor here has no card to hand it to.
 *
 * - On the processor, it runs on an official build of llama.cpp of its own (data/engines/dictation), downloaded
 *   with the model: the engine of the chat is never changed for it. On the card, on the newest official build
 *   installed for the chat (data/engines/llama.cpp) that is made for a card; with none, « Carte graphique » says
 *   where to install one.
 * - The two files of the model go to models/dictation, from runner/downloads.json (resumed, checked).
 * - Started at the click on the microphone (`warm`), while the user speaks; stopped five minutes after the last
 *   dictation. On the card, it leaves it to a generation as the chat model does (`release`), and a dictation made
 *   meanwhile runs on the processor.
 * - The sound never leaves this computer and is not kept: the WAV goes from the page to the engine in memory.
 */
export const MODEL = 'Qwen3-ASR-1.7B-Q8_0.gguf';
export const PROJECTOR = 'mmproj-Qwen3-ASR-1.7B-BF16.gguf';
export const LANGUAGES = ['fr', 'en', 'auto'];
export const PLACES = ['cpu', 'gpu'];
// The names of the models and of the LoRAs are added to these by themselves (vocabulary).
export const DEFAULT_WORDS = 'Moodix, Moodix AI, LoRA, prompt, 4K';
// (0.6.537) The words of stop of the conversation vocale, first among those to expect in it: « Arrête. » said alone
// (0.36 s, a voice of Pocket) was written « Art. » 4 times out of 4 without them, « Arrête. » 4 out of 4 with them,
// in as long (claude_design/vocal-continu-code/essai-reel/mots-arret.json).
// (0.6.556, lot 7) And the names of the pages, which a phrase alone opens (« ouvre la bobine »): written well 25 times
// out of 26 with them, 22 without (« Va dans la Bobby. »), the other phrases written as before, but for a comma
// (claude_design/vocal-continu-code/nuit-1-12/lot7/banc-nav-2.json, two rounds alternated).
export const LIVE_WORDS = 'Stop, Arrête, Chut, Attends, Bobine, Studio, Archives, Chat';
export const MAX_SECONDS = 120;
// PCM 16 bits, mono, 16 kHz: 32 000 bytes a second, with room for the header and a second more.
export const MAX_BYTES = 4096 + 32000 * (MAX_SECONDS + 1);
const RATE = 16000;
// Two minutes of speech are some 1 500 tokens of sound and 600 of text (measured, 26/11: 9.4 s of French are
// 150 tokens read and 47 written). The 64 K that llama.cpp takes by default kept 7 GB for nothing.
const CONTEXT = 4096;
const IDLE_MS = 5 * 60000;
// The words come first in what the engine reads: read at the first dictation after it starts (1 s more, measured
// on 26/11 with 342 characters), kept by its slot for the next ones. A few dozen, not a dictionary.
const VOCABULARY_LENGTH = 400;
const DEFAULTS = Object.freeze({ language: 'fr', place: 'cpu', words: DEFAULT_WORDS });
export const UNAVAILABLE =
  'Dictée indisponible : son modèle n’est pas installé. Installez-le dans Paramètres › Moodix AI › Dictée.';
const NO_CARD =
  'Pour la carte graphique, installez la version officielle de llama.cpp faite pour elle : Paramètres › Mise à jour › Composants.';
const CLOSING = () => problem('L’application se ferme : la dictée s’arrête.', 409);
/** What the downloads see of the dictation: a workflow shipped with Moodix, whose two files are fixed. */
const WORKFLOW = {
  id: 'dictation',
  name: 'Dictée',
  builtin: true,
  pipeline: 'dictation',
  components: {
    model: { policy: 'fixed', file: MODEL, asset: 'dictation-model' },
    projector: { policy: 'fixed', file: PROJECTOR, asset: 'dictation-projector' },
  },
};

/**
 * The threads that write, one word after the other: 8, or half of what this processor runs at once when that is
 * fewer. Neither more nor fewer write faster (measured on 26/11 on an i5-14600KF, which runs 20 at once: 26.7 ms a
 * word with 8, 27.6 with 12, 27.9 with 6): each word reads the whole model from memory, and the memory sets the pace.
 */
export const defaultThreads = (count = availableParallelism()) => Math.max(1, Math.min(8, Math.floor(count / 2)));

/**
 * The threads that read, all at once, what the engine is given (the words, and the sound made into tokens): seven
 * tenths of what this processor runs at once, the rest left to the page and to a generation. Measured on 26/11 (20
 * sentences, two rounds alternated): 14 of 20 read 15 % faster than 8 (8.2 ms a token against 9.7), and the 20
 * sentences are written 7 % sooner (48.1 s against 51.6 s); all 20 do no better (48.3 s), 12 for all less (49.1 s).
 */
export const batchThreads = (count = availableParallelism()) => Math.max(defaultThreads(count), Math.round(count * 0.7));

/** The settings of the dictation, what is not one of them taken from `base`. */
export function dictationSettings(input, base = DEFAULTS) {
  const given = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  return {
    language: LANGUAGES.includes(given.language) ? given.language : base.language,
    place: PLACES.includes(given.place) ? given.place : base.place,
    words: typeof given.words === 'string' ? given.words.replace(/[\0\r]/g, '').slice(0, 2000) : base.words,
  };
}

/** A name as it is said: a LoRA's file name without its folders nor its extension, its « _ » as spaces. */
const spoken = name =>
  String(name)
    .split(/[\\/]/)
    .pop()
    .replace(/\.safetensors$/i, '')
    .replace(/_+/g, ' ');

/**
 * The words the model is told to expect: the user's first, then the names given (models, LoRAs), each once
 * whatever its case, within VOCABULARY_LENGTH characters. Measured on twelve requests to Moodix (26/11): 4.28 %
 * of the words wrong without them, 2.33 % with them.
 */
export function vocabulary(words = '', names = []) {
  const seen = new Set(),
    kept = [];
  let length = 0;
  for (const raw of [...String(words).split(/[,;\n]/), ...names.map(spoken)]) {
    const word = raw.replace(/\s+/g, ' ').trim();
    // A file named by a hash or a number says nothing to listen for.
    if (!word || word.length > 40 || !/\p{L}/u.test(word) || /^[0-9a-f]{12,}$/i.test(word)) continue;
    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    const added = (kept.length ? 2 : 0) + word.length;
    if (length + added > VOCABULARY_LENGTH) break;
    seen.add(key);
    kept.push(word);
    length += added;
  }
  return kept.join(', ');
}

/** The length in seconds of a WAV, once checked to be what the page sends: PCM 16 bits, mono, 16 kHz. */
export function wavSeconds(bytes) {
  const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  const wrong = () => problem('Le son reçu n’est pas celui de la dictée (WAV PCM 16 bits, mono, 16 kHz).', 415);
  if (data.length < 12 || data.toString('latin1', 0, 4) !== 'RIFF' || data.toString('latin1', 8, 12) !== 'WAVE')
    throw wrong();
  let format = null;
  for (let offset = 12; offset + 8 <= data.length; ) {
    const id = data.toString('latin1', offset, offset + 4),
      size = data.readUInt32LE(offset + 4),
      body = offset + 8;
    if (id === 'fmt ' && size >= 16 && body + 16 <= data.length)
      format = {
        code: data.readUInt16LE(body),
        channels: data.readUInt16LE(body + 2),
        rate: data.readUInt32LE(body + 4),
        bits: data.readUInt16LE(body + 14),
      };
    else if (id === 'data') {
      if (format?.code !== 1 || format.channels !== 1 || format.rate !== RATE || format.bits !== 16) throw wrong();
      return Math.min(size, data.length - body) / (RATE * 2);
    }
    offset = body + size + (size % 2);
  }
  throw wrong();
}

/** What the engine wrote, as the field takes it (the marks of Qwen3-ASR, if any came through, left out). */
const cleanText = text =>
  String(text ?? '')
    .replace(/^\s*language\s+[a-z]+\s*<asr_text>/i, '')
    .replace(/<\/?asr_text>/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
/**
 * (0.6.556) Whether what the engine wrote is its list of words to write well said back (« Stop, Arrête, Chut, … »):
 * a breath or a cough of 0.2 to 0.4 s, without a word in it, came back so for 8 of the 16 short noises of the bench
 * of lot 7, at each round (claude_design/vocal-continu-code/nuit-1-12/lot7/banc-nav.json), « Ouvre le studio. » said
 * once; sent as a message from the conversation vocale above 0.4 s. Three of its words or more, nothing else: nothing
 * was said.
 */
export function echoesWords(text, prompt) {
  const items = String(prompt ?? '')
    .split(',')
    .map(item => item.trim().toLowerCase())
    .filter(Boolean);
  const said = String(text ?? '')
    .toLowerCase()
    .replace(/\(\s*language\s*:?\s*[a-z]+\s*\)/g, '')
    .split(/[,;.]/)
    .map(item => item.trim())
    .filter(Boolean);
  // (0.6.558, relecture A1) Never a word of stop (« Stop. Stop. Stop. », « Stop, arrête, chut. »: shouted so, it was
  // erased and stopped nothing), and three of its words that differ: the engine writes its list, not one word again.
  if (isStop(text)) return false;
  return new Set(said).size >= 3 && said.every(item => items.includes(item));
}

/**
 * (0.6.560, his trial of 1/12) What the engine wrote without its list of words said back at its head. The list came
 * back whole before his own words (« Stop, Arrête, Chut, … Wan 2.2 (language: fr) vas-y génère, génère »), and alone
 * (echoesWords did not know it: the names with a point, « LTX 2.5 », were cut in two): the message left with it, and
 * he read « Chut », which he never said. Five items of the list or more at the head, in its order (its four words of
 * stop and « Bobine »: no one says that; « Stop, arrête, chut, ça suffit » is the user's): they go, with the mark of
 * the language behind them.
 */
export function withoutEcho(text, prompt) {
  const said = String(text ?? ''),
    list = String(prompt ?? '');
  if (!list || isStop(said)) return said;
  const flat = value => value.toLowerCase().replace(/\s+/g, ' ');
  const a = flat(said),
    b = flat(list);
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  // Whole items only: stopped inside an item of the list, cut back to the comma before it.
  if (same < b.length && b[same] !== ',') same = a.lastIndexOf(',', same - 1) + 1;
  if (b.slice(0, same).split(',').filter(item => item.trim()).length < 5) return said;
  // The same count of characters in what was written (its spaces were already single: cleanText).
  return said
    .slice(same)
    .replace(/^[\s,;.]*\(\s*language\s*:?\s*[a-z]+\s*\)/i, '')
    .replace(/^[\s,;.]+/, '');
}
/** The languages written in Latin letters: a sign of another writing in their dictation is not the user's. */
const LATIN = new Set(['fr', 'en', 'es', 'de', 'it', 'pt', 'nl']);
/** (0.6.560) « 嗯。 » at the head of his French words (1/12): the signs of Chinese, Japanese and Korean left out. */
export const latinOnly = text =>
  String(text ?? '')
    .replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+[。、，！？\s]*/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export class Dictation {
  constructor({
    dataDir,
    modelsDir,
    catalogPath,
    // The official builds of the chat (its LlamaBuilds): one made for a card runs the dictation there.
    chatBuilds = null,
    // Tests give their own builds, downloads and engine.
    builds = null,
    downloads = null,
    engine = null,
    spawnProcess,
    fetchImpl = fetch,
    // The names of the models and of the LoRAs, added to the words of the user.
    names = async () => [],
    // Whether a generation holds the card: a dictation started meanwhile runs on the processor.
    cardBusy = () => false,
    threads = defaultThreads(),
    threadsBatch = batchThreads(),
    idleMs = IDLE_MS,
    // How long a dictation is waited for: two minutes of speech are written in some 30 s on the processor.
    answerMs = 180000,
    platform = process.platform,
    arch = process.arch,
  }) {
    this.folder = join(modelsDir, 'dictation');
    this.settingsPath = join(dataDir, 'dictation.json');
    this.program = platform === 'win32' ? 'llama-server.exe' : 'llama-server';
    this.builds =
      builds ??
      new LlamaBuilds({
        root: join(dataDir, 'engines', 'dictation'),
        fetchImpl,
        platform,
        arch,
        // The processor build alone: the card, when it is chosen, takes the chat's (#cardEngine).
        detect: async () => ({ platform, arch, gpus: [] }),
      });
    this.downloads =
      downloads ??
      new ModelDownloads({
        catalogPath,
        dataDir,
        fetchImpl,
        families: () => ({ dictation: true }),
        folderOf: () => this.folder,
        assets: {
          // Found by their names in their folder, where the downloads leave them. (0.6.454) At their size: one
          // cut short was taken as here, and « Télécharger » ended at once without a word, the dictation still
          // not installed. The downloads now say that a file of that name is there without suiting.
          resolve: async (_asset, { file }) => {
            const path = join(this.folder, file),
              info = await stat(path),
              size = (await this.downloads.catalog())[file]?.size;
            if (!info.isFile() || (size && info.size !== size))
              throw Object.assign(new Error('not found'), { code: 'ENOENT' });
            return { path };
          },
          register: async () => {},
        },
      });
    this.engine = engine ?? new Engine({ spawnProcess, cacheDir: join(dataDir, 'model-cache') });
    Object.assign(this, { chatBuilds, names, cardBusy, threads, threadsBatch, idleMs, answerMs, platform, arch });
    this.settings = { ...DEFAULTS };
    this.job = { state: 'idle' };
    this.chain = Promise.resolve();
    // Where the engine runs once started: { place, enginePath }.
    this.running = null;
    this.failure = '';
    this.note = '';
    this.cardFailed = false;
    this.timer = null;
    this.namesCache = null;
    // The dictations being written (busy), and the application closing: nothing starts behind it.
    this.writing = 0;
    this.closed = false;
  }

  /** (0.6.454) A dictation being written: what a relaunch or an update would cut short (server.mjs, working). */
  get busy() {
    return this.writing > 0;
  }

  async load() {
    try {
      this.settings = dictationSettings(JSON.parse(await readFile(this.settingsPath, 'utf8')));
    } catch {
      this.settings = { ...DEFAULTS };
    }
    return this;
  }

  /** One thing at a time: the engine starts once, the dictations are written one after the other. */
  #queue(task) {
    const run = this.chain.then(task);
    this.chain = run.catch(() => {});
    return run;
  }

  /** The two files of the model, each with its size and whether it is here whole. */
  async #files() {
    const catalog = await this.downloads.catalog();
    const files = [];
    for (const file of [MODEL, PROJECTOR]) {
      const size = catalog[file]?.size ?? 0;
      const info = await stat(join(this.folder, file)).catch(() => null);
      files.push({ file, size, present: Boolean(info?.isFile() && (!size || info.size === size)) });
    }
    return files;
  }

  /** The newest build of `root` whose kind (`cpu`, `cuda-13.4`, `vulkan`…) matches, with its program. */
  async #buildIn(root, kinds) {
    let entries;
    try {
      entries = await readdir(root, { withFileTypes: true });
    } catch {
      return null;
    }
    const builds = entries
      .map(entry => entry.isDirectory() && /^b(\d+)-(.+)$/i.exec(entry.name))
      .filter(match => match && kinds.test(match[2]))
      // The newest first; at the same number, CUDA before Vulkan.
      .sort((a, b) => Number(b[1]) - Number(a[1]) || /^cuda/i.test(b[2]) - /^cuda/i.test(a[2]));
    for (const [name, number, kind] of builds) {
      const path = await serverIn(join(root, name), this.program);
      if (path) return { path, tag: 'b' + number, kind };
    }
    return null;
  }

  #ownEngine() {
    return this.#buildIn(this.builds.root, /^(?:cpu|metal)$/i);
  }

  #cardEngine() {
    // A Mac has one build, which runs on its card as well.
    if (this.platform === 'darwin')
      return this.arch === 'arm64' ? this.#buildIn(this.builds.root, /^metal$/i) : Promise.resolve(null);
    return this.chatBuilds
      ? this.#buildIn(this.chatBuilds.root, /^(?:cuda-[\d.]+|vulkan|rocm[\d.-]*)$/i)
      : Promise.resolve(null);
  }

  async status() {
    const [files, own, card, catalog] = await Promise.all([
      this.#files(),
      this.#ownEngine(),
      this.#cardEngine(),
      this.downloads.catalog(),
    ]);
    const license = catalog[MODEL]?.license;
    return {
      installed: files.every(file => file.present) && Boolean(own),
      model: {
        name: 'Qwen3-ASR 1.7B',
        bytes: files.reduce((sum, file) => sum + file.size, 0),
        left: files.reduce((sum, file) => sum + (file.present ? 0 : file.size), 0),
        license: license?.name ? { name: license.name, url: license.url || '' } : null,
      },
      job: this.#jobView(),
      engine: { state: this.engine.state, place: this.running?.place ?? null, error: this.failure, note: this.note },
      settings: { ...this.settings },
      card: card
        ? { available: true, label: card.kind.replace(/^cuda-/i, 'CUDA ').replace(/^vulkan$/i, 'Vulkan') }
        : { available: false, reason: NO_CARD },
      maxSeconds: MAX_SECONDS,
    };
  }

  /** The download as the page shows it: one bar, the engine of the dictation and its model together. */
  #jobView() {
    const job = this.job;
    if (job.state !== 'running') return { state: job.state, error: job.error ?? '' };
    if (job.step === 'engine') {
      const build = this.builds.status(),
        total = build.total ?? 0,
        received = build.state === 'downloading' ? (build.received ?? 0) : build.state === 'checking' ? 0 : total;
      return { state: 'running', received, total: total + job.modelBytes, current: build.step || '' };
    }
    const model = this.downloads.status();
    return {
      state: 'running',
      received: job.engineBytes + (model.received ?? 0),
      total: job.engineBytes + (model.total || job.modelBytes),
      current: model.current || '',
    };
  }

  /** Downloads what the dictation lacks: its build of llama.cpp, then the files of its model. */
  async download() {
    if (this.job.state === 'running') throw problem('La dictée se télécharge déjà.', 409);
    const files = await this.#files();
    const job = {
      state: 'running',
      step: 'engine',
      engineBytes: 0,
      modelBytes: files.reduce((sum, file) => sum + (file.present ? 0 : file.size), 0),
    };
    this.job = job;
    this.cancelled = false;
    this.task = this.#download(job).then(
      () => {
        if (this.job === job) this.job = { state: 'done' };
      },
      error => {
        if (this.job === job) this.job = this.cancelled ? { state: 'cancelled' } : { state: 'error', error: error.message };
      },
    );
    return this.status();
  }

  async #download(job) {
    const stopped = () => {
      if (this.cancelled) throw problem('Téléchargement arrêté.');
    };
    if (!(await this.#ownEngine())) {
      stopped();
      await this.builds.install({ inUse: this.running?.enginePath ?? '' });
      job.engineBytes = this.builds.status().total ?? 0;
    }
    stopped();
    job.step = 'model';
    if (!(await this.downloads.missing(WORKFLOW)).length) return;
    stopped();
    await this.downloads.start(WORKFLOW);
    // (0.6.454) « Arrêter » clicked while the download started: it had nothing to stop yet, and the model came
    // whole (2.8 GB) behind the click.
    if (this.cancelled) this.downloads.cancel();
    await this.downloads.task;
    const { state, error } = this.downloads.status();
    if (state !== 'done') throw problem(error || 'Téléchargement arrêté.', 502);
  }

  cancel() {
    if (this.job.state !== 'running') return;
    this.cancelled = true;
    this.builds.cancel();
    this.downloads.cancel();
  }

  /** « Retirer »: the files of the model and the build of the dictation leave this computer (its settings stay). */
  async remove() {
    if (this.job.state === 'running') throw problem('Arrêtez d’abord le téléchargement de la dictée.', 409);
    // (0.6.454) The files go in the queue, behind the stop: a click on the microphone meanwhile started the engine
    // on them again.
    await this.#queue(async () => {
      await this.stop();
      // (Windows lets go of a program a moment after it ended: tried again a second.)
      const gone = { force: true, maxRetries: 5, retryDelay: 200 };
      for (const file of [MODEL, PROJECTOR]) {
        await rm(join(this.folder, file), gone);
        await rm(join(this.folder, file) + '.part', gone);
      }
      await rm(this.builds.root, { ...gone, recursive: true });
    });
    this.job = { state: 'idle' };
    this.failure = '';
    this.cardFailed = false;
    return this.status();
  }

  /** The settings of Paramètres › Moodix AI › Dictée; asked elsewhere, the engine starts again there. */
  async save(input) {
    const next = dictationSettings(input, this.settings),
      moved = next.place !== this.settings.place;
    await atomicJson(this.settingsPath, next);
    this.settings = next;
    if (moved) {
      this.cardFailed = false;
      await this.#queue(() => this.stop());
    }
    return this.status();
  }

  /** The microphone is clicked: the engine starts while the user speaks, and (0.6.454) the names are read. */
  warm() {
    void this.#names();
    void this.#queue(() => this.#ensure()).catch(() => {});
  }

  /** Where this dictation runs: the card when it is chosen, has its build and no generation holds it. */
  async #placeNow() {
    if (this.settings.place !== 'gpu') {
      this.note = '';
      return 'cpu';
    }
    // Refused by the card a moment ago: not asked again at every dictation, until the engine has rested.
    if (this.cardFailed) return 'cpu';
    if (this.cardBusy()) {
      // (0.6.561) Already on the card when the generation started: it stays there (release). Not there yet: the
      // processor, as before; its 3.6 GB are not loaded on the card in the middle of a generation.
      if (this.#onCard()) {
        this.note = '';
        return 'gpu';
      }
      this.note = 'Une génération occupe la carte graphique : la dictée tourne sur le processeur jusqu’à sa fin.';
      return 'cpu';
    }
    if (!(await this.#cardEngine())) {
      this.note = NO_CARD;
      return 'cpu';
    }
    this.note = '';
    return 'gpu';
  }

  async #ensure() {
    if (this.closed) throw CLOSING();
    const place = await this.#placeNow();
    if (this.engine.state === 'ready' && this.running?.place === place) return this.#touch();
    if (this.engine.state !== 'stopped') await this.engine.stop();
    this.running = null;
    this.failure = '';
    try {
      await this.#start(place);
    } catch (error) {
      // (0.6.454) Stopped by the closing while it loaded on the card: no refusal of the card, nor a start on the
      // processor behind the closing.
      if (this.closed) throw CLOSING();
      if (place !== 'gpu' || error.status === 409) throw this.#failed(error);
      // The card refused it (no room left, a build that does not read this model): the processor takes it.
      this.cardFailed = true;
      this.note = `La carte graphique n’a pas pu prendre la dictée (${this.#said() || error.message}) : elle tourne sur le processeur.`;
      await this.engine.stop().catch(() => {});
      try {
        await this.#start('cpu');
      } catch (second) {
        throw this.#failed(second);
      }
    }
    this.#touch();
  }

  async #start(place) {
    const own = await this.#ownEngine();
    if (!own || !(await this.#files()).every(file => file.present)) throw problem(UNAVAILABLE, 409);
    const card = place === 'gpu' ? await this.#cardEngine() : null,
      running = { place: card ? 'gpu' : 'cpu', enginePath: card?.path ?? own.path };
    if (this.closed) throw CLOSING();
    // Known from the launch on: a generation that starts while it loads on the card has it stopped (release).
    this.running = running;
    try {
      await this.engine.start({
        enginePath: running.enginePath,
        modelPath: join(this.folder, MODEL),
        projectorPath: join(this.folder, PROJECTOR),
        contextSize: CONTEXT,
        gpuLayers: card ? 999 : 0,
        threads: this.threads,
        threadsBatch: this.threadsBatch,
        // Every sound is new: what llama.cpp would keep of the dictations already made is never read again.
        promptCache: false,
      });
      // start() returns once the program is launched: the model is waited for, loaded or failed.
      while (this.engine.state === 'loading') await delay(50);
      if (this.engine.state !== 'ready') throw problem(this.engine.error || 'Le moteur de la dictée s’est arrêté.', 502);
    } catch (error) {
      if (this.running === running) this.running = null;
      throw error;
    }
  }

  /**
   * What llama.cpp said of its stop, when it said something (its time, level and function left out): the reason,
   * where the engine only knows that it stopped.
   */
  #said() {
    const line = [...this.engine.logs].reverse().find(text => /\b(?:error|failed|unknown|unable|cannot)\b/i.test(text));
    return (line ?? '')
      .replace(/^[\d.]+\s+[A-Z]\s+/, '')
      .replace(/^\w+:\s+/, '')
      .trim()
      .slice(0, 200);
  }

  /** Why the engine did not start, in the words of llama.cpp when it gave some. */
  #failed(error) {
    if (error.status === 409) return error;
    const said = this.#said();
    this.failure = `Le moteur de la dictée n’a pas démarré : ${said ? `llama.cpp dit « ${said} »` : error.message}`;
    return problem(this.failure, 502);
  }

  /** Five minutes after the last dictation, the engine stops and gives its memory back. */
  #touch() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      // Rested, the card is asked again next time: what held it may have let it go.
      this.cardFailed = false;
      void this.#queue(() => this.stop()).catch(() => {});
    }, this.idleMs);
    this.timer.unref?.();
  }

  /** The names of the models and of the LoRAs, read once a minute at most (without them, the user's words alone). */
  #names() {
    if (!this.namesCache || Date.now() - this.namesCache.at > 60000)
      this.namesCache = {
        at: Date.now(),
        names: Promise.resolve()
          .then(() => this.names())
          .catch(() => []),
      };
    return this.namesCache.names;
  }

  /** The text of what the WAV says, written by the engine; `signal`: the page gave up (Échap, closed). */
  async transcribe(wav, { signal, live = false } = {}) {
    const seconds = wavSeconds(wav);
    if (seconds > MAX_SECONDS + 1) throw problem('La dictée dure deux minutes au plus.', 413);
    // Under a third of a second, nothing was said.
    if (seconds < 0.3) return { text: '', seconds };
    this.writing++;
    try {
      return await this.#queue(() => this.#write(wav, seconds, signal, live));
    } finally {
      this.writing--;
    }
  }

  async #write(wav, seconds, signal, live = false) {
    signal?.throwIfAborted();
    await this.#ensure();
    signal?.throwIfAborted();
    const form = new FormData();
    form.set('model', 'dictation');
    form.set('response_format', 'json');
    if (this.settings.language !== 'auto') form.set('language', this.settings.language);
    const words = live ? `${LIVE_WORDS}, ${this.settings.words}` : this.settings.words,
      prompt = vocabulary(words, await this.#names());
    if (prompt) form.set('prompt', prompt);
    form.set('file', new Blob([wav], { type: 'audio/wav' }), 'dictee.wav');
    const began = performance.now();
    let response;
    try {
      response = await fetch(`${this.engine.base}/v1/audio/transcriptions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.engine.apiKey}` },
        body: form,
        signal: AbortSignal.any([AbortSignal.timeout(this.answerMs), ...(signal ? [signal] : [])]),
      });
    } catch (error) {
      if (signal?.aborted) throw problem('Dictée annulée.', 499);
      // (0.6.454) Said in French (« The operation was aborted due to timeout » before), and the engine that did not
      // answer stopped: the next dictation starts it again rather than waiting for it as long.
      if (error.name === 'TimeoutError') {
        await this.stop().catch(() => {});
        throw problem('Le moteur de la dictée n’a pas répondu à temps : il redémarrera à la prochaine dictée.', 504);
      }
      throw problem(`Le moteur de la dictée ne répond pas${error.cause?.code ? ` (${error.cause.code})` : ''}.`, 502);
    } finally {
      if (this.running) this.#touch();
    }
    if (!response.ok) throw problem(`Le moteur de la dictée n’a pas pu écrire ce son (${response.status}).`, 502);
    const body = await response.json(),
      written = cleanText(body.text),
      own = live && prompt ? withoutEcho(written, prompt) : written,
      text = LATIN.has(this.settings.language) ? latinOnly(own) : own;
    return {
      // (0.6.558, relecture A1) In the conversation vocale only, where a breath came back as the list: a dictation
      // of names of the list (models, LoRAs, its own words) is the user's, and stays.
      text: live && prompt && echoesWords(text, prompt) ? '' : text,
      seconds,
      spent: Math.round(performance.now() - began) / 1000,
    };
  }

  async stop() {
    clearTimeout(this.timer);
    this.timer = null;
    this.running = null;
    // (0.6.454) What was said of where it ran goes with it: « Une génération occupe la carte graphique » stayed in
    // the settings for good once the engine had rested.
    this.note = '';
    await this.engine.stop();
  }

  /**
   * A generation wants the card: the dictation that runs there stops, once the one being written is done.
   * (0.6.454) With « Carte graphique » chosen, always behind what is queued: a dictation being placed on the card
   * when the generation started was not known to run there yet, and went to the card behind the generation.
   */
  async release() {
    if (this.running?.place !== 'gpu' && this.settings.place !== 'gpu') return false;
    // (0.6.561, measured on 1/12 on his card, claude_design/vocal-carte-1-12: his word « même si on doit sacrifier 5
    // secondes de génération ») Ready on the card, it stays there during the generation: an image takes as long
    // (15.0 s, 14.9 s with it), a video LTX 2.5 of 5 s in 1344 × 768 takes 6 to 8 s more (52 to 59 s, 58 to 67 s with
    // it), and a phrase said meanwhile (« stop ») is written in 0.2 s, not in 2 s after an engine started again on
    // the processor. Still loading there, it is stopped as before.
    if (this.#onCard()) return false;
    return this.#queue(async () => {
      if (this.running?.place !== 'gpu') return false;
      await this.stop();
      return true;
    });
  }

  /** Whether its engine is loaded on the card, ready to write. */
  #onCard() {
    return this.running?.place === 'gpu' && this.engine.state === 'ready';
  }

  /** (0.6.454) The chat model stopped by hand (/api/stop): the engine of the dictation gives its memory back too. */
  async unload() {
    await this.#queue(() => this.stop());
  }

  async close() {
    // (0.6.454) Said first, and the engine stopped once what is queued has ended: a dictation that loaded while the
    // application closed started an engine behind it, on the processor when the card had been stopped under it.
    this.closed = true;
    this.cancel();
    await this.task?.catch(() => {});
    await this.downloads.close?.();
    clearTimeout(this.timer);
    await this.engine.stop().catch(() => {});
    await this.#queue(() => this.stop()).catch(() => {});
  }
}
