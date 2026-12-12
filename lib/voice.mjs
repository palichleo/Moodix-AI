import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Engine, problem } from './engine.mjs';
import { cardState } from './llm-profiles.mjs';
import { serverIn } from './llama-builds.mjs';
import { ModelDownloads } from './model-downloads.mjs';
import { creationName, OUTPUT_FOLDERS } from './output-names.mjs';
import { atomicJson } from './update-files.mjs';

/**
 * (0.6.720) La voix : une réplique dite avec une voix donnée (un enregistrement de 5 à 60 s, ou une voix intégrée au
 * modèle), par un llama-server officiel lancé à la demande, comme la dictée (lib/dictation.mjs). Le son fait est rangé
 * aux Archives comme une prise de son, sa fiche dans le fichier dit que c'est une voix de synthèse et par quel modèle.
 *
 * Mesuré le 05/12/2026 sur sa carte (claude_design/voix-levres-planches/RAPPORT.md, section 4.1) : ZONOS3 Mini
 * (Zyphra, Apache-2.0) est le plus rapide des quatre modèles essayés (10,9 fois le temps réel), le plus léger (2,7 Go
 * de carte) et la dictée de Moodix réentend ses phrases françaises presque sans faute (1 erreur sur 106 mots).
 *
 * - Le modèle vient de VOICE_MODELS : un autre prend sa place par une entrée de plus (ses fichiers, ses langues, ses
 *   voix intégrées, la forme de sa demande), sans rien changer au service.
 * - Ses fichiers sont dans le dossier des modèles, sous `voice` (runner/downloads.json), ou dans le dossier que dit
 *   le réglage `folder` de data/voice.json.
 * - Sur la carte, avec la version officielle de llama.cpp faite pour elle que le chat a installée, quand elle a la
 *   place (VOICE_MODELS[].cardBytes de libres) ; sinon sur le processeur (une version « cpu » de la dictée ou du
 *   chat). Jamais pendant une création : refusée tant qu'elle tourne, et arrêtée quand une création commence
 *   (release, comme la dictée). Arrêtée une minute après la dernière réplique.
 * - Un enregistrement n'est copié qu'avec l'accord dit par l'utilisateur (« C'est ma voix, ou j'ai l'accord de la
 *   personne »), gardé avec lui ; les voix intégrées n'en demandent pas.
 */
const GIB = 1024 ** 3;
/** The 27 voices of ZONOS3 Mini, as its projector names them (mmproj-ZONOS3-Mini-F32.gguf, read on 05/12). */
const ZONOS3_VOICES = [
  'Gaspard_fr_M_1',
  'Savannah_en-American_F_1',
  'Wyatt_en-American_M_1',
  'Imogen_en-British_F_1',
  'Rupert_en-British_M_1',
  'Cillian_en-Irish_M_1',
  'Jett_en-energetic_M_1',
  'Morgana_en-witch_F_1',
  'Sakura_en-anime_F_1',
  'Thaddeus_en-announcervoice_M_1',
  'Willow_en-asrm_F_1',
  'Liesel_de_F_1',
  'Wolfgang_de_M_1',
  'Ximena_es_F_1',
  'Rodrigo_es_M_1',
  'Ginevra_it_F_1',
  'Lorenzo_it_M_1',
  'Leonor_pt_F_1',
  'Thiago_pt_M_1',
  'Ananya_hi_F_1',
  'Arjun_hi_M_1',
  'Sravya_te_F_1',
  'Chaitanya_te_M_1',
  'Meilin_zh-energetic_F_1',
  'Haoran_zh-energetic_M_1',
  'Seoyeon_ko_F_1',
  'Minjun_ko_M_1',
];
const LANGUAGE_NAMES = {
  fr: 'français',
  en: 'anglais',
  de: 'allemand',
  es: 'espagnol',
  it: 'italien',
  pt: 'portugais',
  hi: 'hindi',
  te: 'télougou',
  zh: 'chinois',
  ko: 'coréen',
};
/** « Gaspard_fr_M_1 » → { id, name: 'Gaspard', language: 'fr', said: 'Gaspard · français, homme' }. */
export function builtinVoice(id) {
  const [name, tongue, gender] = String(id).split('_'),
    language = String(tongue).split('-')[0];
  return {
    id,
    name,
    language,
    said: `${name} · ${LANGUAGE_NAMES[language] ?? language}, ${gender === 'F' ? 'femme' : 'homme'}`,
  };
}

/** The models of the voice, the first being the one used unless data/voice.json names another. */
export const VOICE_MODELS = Object.freeze({
  'zonos3-mini': Object.freeze({
    id: 'zonos3-mini',
    name: 'ZONOS3 Mini',
    author: 'Zyphra',
    model: 'ZONOS3-Mini-Q8_0.gguf',
    projector: 'mmproj-ZONOS3-Mini-F32.gguf',
    // 2.7 GB measured on the card (05/12), with some room for the card's own needs.
    cardBytes: 3.2 * GIB,
    contextSize: 8192,
    // The 43 languages of its file (general.languages).
    languages: [
      'fr', 'en', 'es', 'de', 'it', 'pt', 'nl', 'pl', 'ru', 'sv', 'tr', 'uk', 'cs', 'da', 'fi', 'el', 'hu', 'no',
      'ro', 'sk', 'bg', 'zh', 'ja', 'ko', 'ar', 'he', 'vi', 'id', 'th', 'tl', 'ms', 'ka', 'hi', 'bn', 'ta', 'te',
      'mr', 'gu', 'kn', 'ml', 'pa', 'or', 'ur',
    ],
    voices: ZONOS3_VOICES.map(builtinVoice),
    defaultVoice: 'Gaspard_fr_M_1',
    // What llama-server is asked (POST /v1/audio/speech): a WAV of 44.1 kHz comes back.
    request: ({ text, language, seed, sample, voice }) => ({
      model: 'tts',
      input: text,
      lang: language,
      seed,
      response_format: 'wav',
      ...(sample ? { speaker_ref_b64: sample.toString('base64') } : { voice }),
    }),
  }),
});
export const DEFAULT_MODEL = 'zonos3-mini';
export const MAX_TEXT = 600;
export const SAMPLE_SECONDS = Object.freeze({ min: 5, max: 60 });
export const MAX_SAMPLE_BYTES = 20 * 1024 * 1024;
export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;
export const CONSENT = 'C’est ma voix, ou j’ai l’accord de la personne';
export const UNAVAILABLE = 'Voix indisponible : son modèle n’est pas installé.';
const NO_ENGINE = 'Voix indisponible : installez llama.cpp dans Paramètres › Application › Ordinateur et moteurs.';
export const BUSY = 'Une création occupe la carte graphique : la voix attend sa fin.';
const CLOSING = () => problem('L’application se ferme : la voix s’arrête.', 409);
const IDLE_MS = 60000;
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** The settings of data/voice.json: the model, and the folder its files are in ('' : the folder of the models). */
export function voiceSettings(input) {
  const given = input && typeof input === 'object' && !Array.isArray(input) ? input : {},
    folder = typeof given.folder === 'string' ? given.folder.trim() : '';
  return {
    model: Object.hasOwn(VOICE_MODELS, given.model) ? given.model : DEFAULT_MODEL,
    folder: folder && folder.length <= 4096 && !/[\0\r\n]/.test(folder) && isAbsolute(folder) ? folder : '',
  };
}

/** MPEG audio: the bit rates (kbit/s) and the sample rates by version, for the length of an MP3. */
const BITRATES = {
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

/** The frame of MPEG audio layer III at `offset`: { seconds, length }, or null when there is none. */
function mp3Frame(data, offset) {
  if (offset + 4 > data.length || data[offset] !== 0xff || (data[offset + 1] & 0xe0) !== 0xe0) return null;
  const version = (data[offset + 1] >> 3) & 3,
    layer = (data[offset + 1] >> 1) & 3,
    bitrate = BITRATES[version === 3 ? 1 : 2][(data[offset + 2] >> 4) & 15],
    rate = RATES[version]?.[(data[offset + 2] >> 2) & 3],
    padding = (data[offset + 2] >> 1) & 1;
  if (version === 1 || layer !== 1 || !bitrate || !rate) return null;
  const samples = version === 3 ? 1152 : 576;
  return { seconds: samples / rate, length: Math.floor(((samples / 8) * bitrate * 1000) / rate) + padding };
}

/**
 * The length of an MP3 (layer III), frame by frame; 0 when none is found. (0.6.743, relecture) A frame counts when it
 * is chained to another one (the frame after it, or the one before it, begins where it should) or ends the file: any
 * file has scattered bytes that look like the head of a frame, and 5 Mo of noise were read as 12 s of sound.
 */
function mp3Seconds(data) {
  let offset = 0,
    seconds = 0,
    chained = false;
  if (data.toString('latin1', 0, 3) === 'ID3' && data.length > 10)
    offset = 10 + ((data[6] & 0x7f) << 21) + ((data[7] & 0x7f) << 14) + ((data[8] & 0x7f) << 7) + (data[9] & 0x7f);
  while (offset + 4 <= data.length) {
    const frame = mp3Frame(data, offset),
      next = frame ? offset + frame.length : 0;
    if (!frame || !(chained || next >= data.length || mp3Frame(data, next))) {
      chained = false;
      offset++;
      continue;
    }
    seconds += frame.seconds;
    offset = next;
    chained = true;
  }
  return seconds;
}

/**
 * What a sound file is and how long it lasts: `{ kind: 'wav' | 'mp3', seconds }`. A WAV of any PCM or float format,
 * an MP3 (what a phone or a recorder gives); anything else is refused (415).
 */
export function soundInfo(bytes) {
  const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? []);
  if (data.length >= 12 && data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WAVE') {
    let rate = 0;
    for (let offset = 12; offset + 8 <= data.length; ) {
      const id = data.toString('latin1', offset, offset + 4),
        size = data.readUInt32LE(offset + 4),
        body = offset + 8;
      if (id === 'fmt ' && size >= 16 && body + 16 <= data.length) rate = data.readUInt32LE(body + 8);
      else if (id === 'data' && rate > 0) return { kind: 'wav', seconds: Math.min(size, data.length - body) / rate };
      offset = body + size + (size % 2);
    }
  } else {
    const seconds = mp3Seconds(data);
    if (seconds > 0) return { kind: 'mp3', seconds };
  }
  throw problem('Ce fichier n’est pas un son lisible : un WAV ou un MP3 est attendu.', 415);
}

export class Voice {
  constructor({
    dataDir,
    // The folder of the models, or what gives it as it is now.
    modelsDir,
    catalogPath,
    // The official builds of the chat (its LlamaBuilds), and of the dictation: those made for a card, and for the
    // processor.
    chatBuilds = null,
    dictationBuilds = null,
    // Where a take is kept: the folder of the outputs, the gallery (put), its sheet written into its file (stamp),
    // and whether the history is kept (persist).
    outputDir,
    gallery = null,
    stamp = null,
    persist = () => false,
    // Whether a creation holds the card: no voice is made meanwhile.
    cardBusy = () => false,
    readCard = cardState,
    // (Cartes graphiques) The cards its llama-server is given: those of the generation (lib/gpu-devices.mjs).
    devices = null,
    downloads = null,
    engine = null,
    spawnProcess,
    fetchImpl = fetch,
    idleMs = IDLE_MS,
    answerMs = 120000,
    platform = process.platform,
    now = () => new Date(),
  }) {
    Object.assign(this, { modelsDir, chatBuilds, dictationBuilds, outputDir, gallery, stamp, persist, cardBusy });
    Object.assign(this, { readCard, idleMs, answerMs, platform, now });
    this.settingsPath = join(dataDir, 'voice.json');
    this.samplesDir = join(dataDir, 'voices');
    this.program = platform === 'win32' ? 'llama-server.exe' : 'llama-server';
    this.settings = voiceSettings({});
    this.downloads =
      downloads ??
      new ModelDownloads({
        catalogPath,
        dataDir,
        fetchImpl,
        families: () => ({ voice: true }),
        folderOf: () => this.folder,
        assets: {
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
    this.engine = engine ?? new Engine({ spawnProcess, cacheDir: join(dataDir, 'model-cache'), devices });
    this.chain = Promise.resolve();
    this.running = null;
    this.failure = '';
    this.timer = null;
    this.speaking = 0;
    this.closed = false;
  }

  /** The model in use (VOICE_MODELS). */
  get model() {
    return VOICE_MODELS[this.settings.model];
  }

  /** Where its files are: the folder of the setting, else `voice` in the folder of the models as it is now. */
  get folder() {
    const models = typeof this.modelsDir === 'function' ? this.modelsDir() : this.modelsDir;
    return this.settings.folder || join(models, 'voice');
  }

  /** A reply being said: what a relaunch or an update would cut short. */
  get busy() {
    return this.speaking > 0;
  }

  async load() {
    try {
      this.settings = voiceSettings(JSON.parse(await readFile(this.settingsPath, 'utf8')));
    } catch {
      this.settings = voiceSettings({});
    }
    return this;
  }

  /** (data/voice.json) Another model or another folder: the engine stops, and starts again on them. */
  async save(input) {
    const next = voiceSettings({ ...this.settings, ...(input && typeof input === 'object' ? input : {}) });
    await atomicJson(this.settingsPath, next);
    await this.#queue(() => this.stop());
    this.settings = next;
    return this.status();
  }

  #queue(task) {
    const run = this.chain.then(task);
    this.chain = run.catch(() => {});
    return run;
  }

  /** What download.json and the model folder look like for this model, as the downloads read a workflow. */
  #workflow() {
    const model = this.model;
    return {
      id: 'voice-' + model.id,
      name: model.name,
      builtin: true,
      pipeline: 'voice',
      components: {
        model: { policy: 'fixed', file: model.model, asset: 'voice-model' },
        projector: { policy: 'fixed', file: model.projector, asset: 'voice-projector' },
      },
    };
  }

  async #files() {
    const catalog = await this.downloads.catalog(),
      files = [];
    for (const file of [this.model.model, this.model.projector]) {
      const size = catalog[file]?.size ?? 0,
        info = await stat(join(this.folder, file)).catch(() => null);
      files.push({ file, size, present: Boolean(info?.isFile() && (!size || info.size === size)) });
    }
    return files;
  }

  /** The newest build under `root` whose kind matches (`cpu`, `cuda-13.4`…), with its program. */
  async #buildIn(root, kinds) {
    if (!root) return null;
    let entries;
    try {
      entries = await readdir(root, { withFileTypes: true });
    } catch {
      return null;
    }
    const builds = entries
      .map(entry => entry.isDirectory() && /^b(\d+)-(.+)$/i.exec(entry.name))
      .filter(match => match && kinds.test(match[2]))
      .sort((a, b) => Number(b[1]) - Number(a[1]) || /^cuda/i.test(b[2]) - /^cuda/i.test(a[2]));
    for (const [name, number, kind] of builds) {
      const path = await serverIn(join(root, name), this.program);
      if (path) return { path, tag: 'b' + number, kind };
    }
    return null;
  }

  #cardEngine() {
    return this.#buildIn(this.chatBuilds?.root, /^(?:cuda-[\d.]+|vulkan|rocm[\d.-]*|metal)$/i);
  }

  async #processorEngine() {
    return (
      (await this.#buildIn(this.dictationBuilds?.root, /^(?:cpu|metal)$/i)) ??
      (await this.#buildIn(this.chatBuilds?.root, /^(?:cpu)$/i))
    );
  }

  /** The recordings kept, without their sound: { id, name, seconds, consent, createdAt }. */
  async samples() {
    let names = [];
    try {
      names = await readdir(this.samplesDir);
    } catch {
      return [];
    }
    const found = [];
    for (const name of names.filter(item => /^[0-9a-f-]{36}\.json$/.test(item)))
      try {
        found.push(JSON.parse(await readFile(join(this.samplesDir, name), 'utf8')));
      } catch {
        // One that cannot be read leaves the others.
      }
    return found.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  }

  async status() {
    const [files, card, processor, catalog] = await Promise.all([
      this.#files(),
      this.#cardEngine(),
      this.#processorEngine(),
      this.downloads.catalog(),
    ]);
    const model = this.model,
      license = catalog[model.model]?.license,
      present = files.every(file => file.present),
      engine = Boolean(card || processor);
    return {
      installed: present && engine,
      reason: !present ? UNAVAILABLE : !engine ? NO_ENGINE : '',
      model: {
        id: model.id,
        name: model.name,
        author: model.author,
        bytes: files.reduce((sum, file) => sum + file.size, 0),
        left: files.reduce((sum, file) => sum + (file.present ? 0 : file.size), 0),
        // (0.6.785) Each of its files, here or not: said on its page, in Paramètres › Modèles.
        files: files.map(({ file, size, present }) => ({ file, size, present })),
        license: license?.name ? { name: license.name, url: license.url || '' } : null,
      },
      folder: this.folder,
      languages: [...model.languages],
      voices: model.voices.map(voice => ({ ...voice })),
      defaultVoice: model.defaultVoice,
      consent: CONSENT,
      sampleSeconds: { ...SAMPLE_SECONDS },
      maxText: MAX_TEXT,
      busy: Boolean(this.cardBusy()),
      job: this.#jobView(),
      engine: { state: this.engine.state, place: this.running?.place ?? null, error: this.failure },
    };
  }

  #jobView() {
    const { state, error } = this.downloads.status();
    if (state !== 'running') return { state, error: error ?? '' };
    const model = this.downloads.status();
    return { state, received: model.received ?? 0, total: model.total ?? 0, current: model.current || '' };
  }

  /** Downloads the files of the model (runner/downloads.json): resumed, checked by their SHA-256. */
  async download() {
    if (!(await this.downloads.missing(this.#workflow())).length) return this.status();
    await this.downloads.start(this.#workflow());
    return this.status();
  }

  cancel() {
    this.downloads.cancel();
  }

  /**
   * A recording given as a voice (`bytes`, WAV or MP3 of 5 to 60 s), kept in data/voices with what the user said
   * of it: never without « C'est ma voix, ou j'ai l'accord de la personne » (`consent`).
   */
  async addSample(bytes, { name = '', consent = false } = {}) {
    if (consent !== true) throw problem(`Cochez « ${CONSENT} » pour copier cette voix.`, 400);
    const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? []);
    if (data.length > MAX_SAMPLE_BYTES) throw problem('Enregistrement trop lourd : 20 Mo au plus.', 413);
    const { kind, seconds } = soundInfo(data);
    if (seconds < SAMPLE_SECONDS.min || seconds > SAMPLE_SECONDS.max + 0.5)
      throw problem(`L’enregistrement doit durer de ${SAMPLE_SECONDS.min} à ${SAMPLE_SECONDS.max} secondes.`, 400);
    const id = randomUUID(),
      at = this.now().toISOString(),
      sample = {
        id,
        name: String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Enregistrement',
        kind,
        seconds: Math.round(seconds * 10) / 10,
        consent: { said: CONSENT, at },
        createdAt: at,
      };
    await mkdir(this.samplesDir, { recursive: true });
    await writeFile(join(this.samplesDir, `${id}.${kind}`), data, { flag: 'wx', mode: 0o600 });
    await atomicJson(join(this.samplesDir, `${id}.json`), sample);
    return sample;
  }

  async #sample(id) {
    if (!ID.test(String(id))) throw problem('Enregistrement inconnu.', 404);
    let sample;
    try {
      sample = JSON.parse(await readFile(join(this.samplesDir, `${id}.json`), 'utf8'));
    } catch {
      throw problem('Cet enregistrement n’est plus là.', 404);
    }
    // Kept without the user's word (by hand, by an older version): never copied.
    if (sample?.consent?.said !== CONSENT) throw problem(`Cochez « ${CONSENT} » pour copier cette voix.`, 403);
    return { sample, bytes: await readFile(join(this.samplesDir, `${id}.${sample.kind === 'mp3' ? 'mp3' : 'wav'}`)) };
  }

  /** The sound of a recording kept, for « Écouter » ({ bytes, mime }). */
  async sampleSound(id) {
    const { sample, bytes } = await this.#sample(id);
    return { bytes, mime: sample.kind === 'mp3' ? 'audio/mpeg' : 'audio/wav' };
  }

  async removeSample(id) {
    if (!ID.test(String(id))) throw problem('Enregistrement inconnu.', 404);
    for (const extension of ['json', 'wav', 'mp3'])
      await rm(join(this.samplesDir, `${id}.${extension}`), { force: true });
    return { removed: id };
  }

  /** The voice asked, checked: { builtin } of the model, or { sample } kept with the user's word. */
  async #voiceOf(voice) {
    if (voice?.builtin !== undefined) {
      const found = this.model.voices.find(item => item.id === voice.builtin);
      if (!found) throw problem(`${this.model.name} n’a pas de voix « ${voice.builtin} ».`, 400);
      return { voice: found.id, sheet: { builtin: found.id, name: found.name } };
    }
    if (voice?.sample !== undefined) {
      const { sample, bytes } = await this.#sample(voice.sample);
      return { sample: bytes, sheet: { recording: sample.name, consent: sample.consent.said } };
    }
    const found = this.model.voices.find(item => item.id === this.model.defaultVoice);
    return { voice: found.id, sheet: { builtin: found.id, name: found.name } };
  }

  /**
   * Says `text` with `voice`, in `language`, from `seed`. `keep` (by default): the WAV becomes a take of the
   * conversation `conversationId` (the Archives of its project), whose record comes back; otherwise the sound
   * alone comes back ({ bytes, seconds }), as « Écouter » plays it. `character`: the name of who says it.
   */
  async speak({ text, language = 'fr', seed, voice = null, keep = true, conversationId = '', character = '' } = {}) {
    if (this.closed) throw CLOSING();
    const said = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (!said) throw problem('Écrivez la réplique à dire.', 400);
    if (said.length > MAX_TEXT) throw problem(`Une réplique fait ${MAX_TEXT} caractères au plus.`, 400);
    if (!this.model.languages.includes(language))
      throw problem(`${this.model.name} ne parle pas « ${language} ».`, 400);
    const drawn = seed === undefined || seed === null,
      used = drawn ? Math.floor(Math.random() * 2 ** 31) : seed;
    if (!Number.isSafeInteger(used) || used < 0 || used > 2 ** 32 - 1) throw problem('Graine invalide.', 400);
    if (keep && (!ID.test(String(conversationId)) || !this.gallery))
      throw problem('Conversation de la réplique invalide.', 400);
    if (this.cardBusy()) throw problem(BUSY, 409);
    const chosen = await this.#voiceOf(voice);
    this.speaking++;
    try {
      const made = await this.#queue(() => this.#say({ text: said, language, seed: used, ...chosen }));
      if (!keep) return made;
      return await this.#keep(made, {
        text: said,
        language,
        seed: used,
        drawn,
        sheet: chosen.sheet,
        conversationId,
        character: String(character ?? '').trim().slice(0, 80),
      });
    } finally {
      this.speaking--;
    }
  }

  async #say({ text, language, seed, voice, sample }) {
    // A creation started while this one waited its turn: it has the card.
    if (this.cardBusy()) throw problem(BUSY, 409);
    const began = performance.now();
    await this.#ensure();
    const loaded = performance.now();
    let response;
    try {
      response = await fetch(`${this.engine.base}/v1/audio/speech`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.engine.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(this.model.request({ text, language, seed, voice, sample })),
        signal: AbortSignal.timeout(this.answerMs),
      });
    } catch (error) {
      if (error.name === 'TimeoutError') {
        await this.stop().catch(() => {});
        throw problem('Le moteur de la voix n’a pas répondu à temps : il redémarrera à la prochaine réplique.', 504);
      }
      throw problem(`Le moteur de la voix ne répond pas${error.cause?.code ? ` (${error.cause.code})` : ''}.`, 502);
    } finally {
      if (this.running) this.#touch();
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!response.ok)
      throw problem(`Le moteur de la voix n’a pas pu dire cette réplique (${response.status}).`, 502);
    let info;
    try {
      info = soundInfo(bytes);
    } catch {
      throw problem('Le moteur de la voix n’a pas rendu de son.', 502);
    }
    if (info.kind !== 'wav' || info.seconds <= 0) throw problem('Le moteur de la voix n’a pas rendu de son.', 502);
    const ended = performance.now();
    return {
      bytes,
      seconds: Math.round(info.seconds * 100) / 100,
      place: this.running?.place ?? null,
      took: { total_ms: Math.round(ended - began), engine_ms: Math.round(ended - loaded) },
    };
  }

  /** The WAV in the folder of the sounds, then its take, with its sheet in its file. */
  async #keep(made, { text, language, seed, drawn, sheet, conversationId, character }) {
    const model = this.model,
      at = this.now(),
      folder = OUTPUT_FOLDERS.audio,
      filename = creationName(model.name, { at }) + '.wav';
    await mkdir(join(this.outputDir, folder), { recursive: true });
    await writeFile(join(this.outputDir, folder, filename), made.bytes, { flag: 'wx' });
    const record = {
      mediaType: 'audio',
      provider: 'native',
      id: randomUUID(),
      conversationId,
      workflowId: 'voice-' + model.id,
      workflowName: `Voix · ${model.name}`,
      prompt: text,
      parameters: {
        // What the file says of itself wherever it goes (lib/media-info.mjs): a voice of synthesis, and by what.
        synthetic_voice: `Voix de synthèse faite par ${model.name} (${model.author}) avec Moodix.`,
        voice_model: model.id,
        voice: sheet,
        ...(character ? { character } : {}),
        language,
        seed,
        ...(drawn ? {} : { seed_given: true }),
        seconds: made.seconds,
        generation_time: made.took,
      },
      createdAt: at.toISOString(),
      outputs: [{ source: { filename, subfolder: folder, type: 'output' } }],
    };
    const persist = this.persist();
    let saved;
    try {
      saved = await this.gallery.put(record, { persist });
    } catch (error) {
      if (!persist) throw error;
      saved = await this.gallery.put(record, { persist: false });
    }
    if (this.stamp)
      try {
        await this.stamp(saved);
      } catch (error) {
        console.error('Fiche de la voix non écrite dans son fichier :', error.message);
      }
    return saved;
  }

  /**
   * (0.6.722) A sound of the computer put in the case « Réplique » of the Studio: a WAV kept as a take of sound of the
   * conversation (its project's Archives), as the cases of a video take a take. Nothing is said of a voice of
   * synthesis: it is the user's file, named « Son importé ».
   */
  async importSound(bytes, { conversationId = '', name = '' } = {}) {
    if (!ID.test(String(conversationId)) || !this.gallery) throw problem('Conversation du son invalide.', 400);
    const data = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? []);
    if (data.length > MAX_IMPORT_BYTES) throw problem('Son trop lourd : 50 Mo au plus.', 413);
    const { kind, seconds } = soundInfo(data);
    if (kind !== 'wav') throw problem('La réplique se donne en WAV.', 415);
    if (seconds <= 0) throw problem('Ce son est vide.', 400);
    const at = this.now(),
      folder = OUTPUT_FOLDERS.audio,
      filename = creationName('son importé', { at }) + '.wav',
      said = String(name ?? '').replace(/\.wav$/i, '').replace(/\s+/g, ' ').trim().slice(0, 120);
    await mkdir(join(this.outputDir, folder), { recursive: true });
    await writeFile(join(this.outputDir, folder, filename), data, { flag: 'wx' });
    const record = {
      mediaType: 'audio',
      provider: 'native',
      id: randomUUID(),
      conversationId,
      workflowId: 'import-son',
      workflowName: 'Son importé',
      prompt: said || 'Son importé',
      parameters: { imported: true, seconds: Math.round(seconds * 100) / 100 },
      createdAt: at.toISOString(),
      outputs: [{ source: { filename, subfolder: folder, type: 'output' } }],
    };
    const persist = this.persist();
    try {
      return await this.gallery.put(record, { persist });
    } catch (error) {
      if (!persist) throw error;
      return this.gallery.put(record, { persist: false });
    }
  }

  /** Where it runs now: the card when it has its build and the room, the processor otherwise. */
  async #placeNow() {
    const card = await this.#cardEngine();
    if (card) {
      const state = await this.readCard().catch(() => null);
      // Already there: it stays. A card that does not say what is free is tried.
      if (this.running?.place === 'gpu' || !state || state.free >= this.model.cardBytes)
        return { place: 'gpu', build: card };
    }
    const processor = await this.#processorEngine();
    if (processor) return { place: 'cpu', build: processor };
    if (card) return { place: 'gpu', build: card };
    throw problem(NO_ENGINE, 409);
  }

  async #ensure() {
    if (this.closed) throw CLOSING();
    if (!(await this.#files()).every(file => file.present)) throw problem(UNAVAILABLE, 409);
    if (this.engine.state === 'ready' && this.running) return this.#touch();
    if (this.engine.state !== 'stopped') await this.engine.stop();
    this.running = null;
    this.failure = '';
    const { place, build } = await this.#placeNow();
    try {
      await this.#start(place, build);
    } catch (error) {
      if (this.closed) throw CLOSING();
      const processor = place === 'gpu' && error.status !== 409 ? await this.#processorEngine() : null;
      if (!processor) throw this.#failed(error);
      // The card refused it: the processor takes it.
      await this.engine.stop().catch(() => {});
      try {
        await this.#start('cpu', processor);
      } catch (second) {
        throw this.#failed(second);
      }
    }
    this.#touch();
  }

  async #start(place, build) {
    const running = { place, enginePath: build.path };
    this.running = running;
    try {
      await this.engine.start({
        enginePath: build.path,
        modelPath: join(this.folder, this.model.model),
        projectorPath: join(this.folder, this.model.projector),
        contextSize: this.model.contextSize,
        gpuLayers: place === 'gpu' ? 999 : 0,
        promptCache: false,
      });
      while (this.engine.state === 'loading') await delay(50);
      if (this.engine.state !== 'ready') throw problem(this.engine.error || 'Le moteur de la voix s’est arrêté.', 502);
    } catch (error) {
      if (this.running === running) this.running = null;
      throw error;
    }
  }

  #failed(error) {
    if (error.status === 409) return error;
    const line = [...this.engine.logs].reverse().find(text => /\b(?:error|failed|unknown|unable|cannot)\b/i.test(text)),
      said = (line ?? '').replace(/^[\d.]+\s+[A-Z]\s+/, '').trim().slice(0, 200);
    this.failure = `Le moteur de la voix n’a pas démarré : ${said ? `llama.cpp dit « ${said} »` : error.message}`;
    return problem(this.failure, 502);
  }

  #touch() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.#queue(() => this.stop()).catch(() => {}), this.idleMs);
    this.timer.unref?.();
  }

  async stop() {
    clearTimeout(this.timer);
    this.timer = null;
    this.running = null;
    await this.engine.stop();
  }

  /** A creation wants the card: the engine of the voice stops once the reply being said is done. */
  async release() {
    if (!this.running && this.engine.state === 'stopped') return false;
    return this.#queue(async () => {
      if (!this.running && this.engine.state === 'stopped') return false;
      await this.stop();
      return true;
    });
  }

  /** The chat model stopped by hand (/api/stop): the voice gives its memory back too. */
  async unload() {
    await this.#queue(() => this.stop());
  }

  async close() {
    this.closed = true;
    this.cancel();
    await this.downloads.close?.();
    clearTimeout(this.timer);
    await this.engine.stop().catch(() => {});
    await this.#queue(() => this.stop()).catch(() => {});
  }
}
