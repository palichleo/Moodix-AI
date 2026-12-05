import { mkdir, lstat, open, readdir, rm } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join, resolve, parse, relative, sep } from 'node:path';
import { problem } from './engine.mjs';
import { atomicFile } from './update-files.mjs';
import { outputFolder } from './output-names.mjs';

const validId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const maxImage = 5 * 1024 * 1024;

function checkId(value) {
  if (typeof value !== 'string' || !validId.test(value)) throw problem('Identifiant de galerie invalide.');
  return value;
}
function text(value, max, required = false) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim()))
    throw problem('Texte de galerie invalide.');
  return value;
}
function metadata(value, max) {
  const visit = (item, depth = 0) => {
    if (depth > 20) throw problem('Métadonnées de galerie trop profondes.');
    if (typeof item === 'string') {
      if (/data:image\//i.test(item)) throw problem('Les images doivent être des copies d’analyse séparées.');
      return;
    }
    if (item === null || typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item))) return;
    if (!item || typeof item !== 'object' || (!Array.isArray(item) && Object.getPrototypeOf(item) !== Object.prototype))
      throw problem('Métadonnées de galerie invalides.');
    for (const child of Object.values(item)) visit(child, depth + 1);
  };
  visit(value);
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json) > max) throw problem('Métadonnées de galerie trop volumineuses.');
  return JSON.parse(json);
}
function source(input) {
  if (!input || input.type !== 'output') throw problem('Source de sortie invalide.');
  const segment = value =>
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 255 &&
    !/[\\/:%\x00-\x1f\x7f]/.test(value) &&
    !['.', '..'].includes(value) &&
    !/[. ]$/.test(value);
  if (
    !segment(input.filename) ||
    typeof input.subfolder !== 'string' ||
    input.subfolder.length > 1000 ||
    (input.subfolder && !input.subfolder.split('/').every(segment))
  )
    throw problem('Chemin de sortie invalide.');
  return { filename: input.filename, subfolder: input.subfolder, type: 'output' };
}
// Records created before the native runner point to a ComfyUI server; only their compressed copies remain usable.
function legacyComfyUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) throw problem('Adresse ComfyUI historique invalide.');
  return value;
}

function imageBytes(value) {
  if (
    typeof value !== 'string' ||
    value.length > 4 * Math.ceil(maxImage / 3) + 30 ||
    !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  )
    throw problem('Copie d’analyse invalide.');
  const encoded = value.slice(value.indexOf(',') + 1);
  const bytes = Buffer.from(encoded, 'base64');
  const png = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (
    bytes.length > maxImage ||
    bytes.toString('base64') !== encoded ||
    (value.startsWith('data:image/png') ? !png : !jpeg)
  )
    throw problem('Contenu de copie d’analyse invalide.');
  return { bytes, extension: png ? 'png' : 'jpg' };
}
/** (0.6.613) What the user thinks of a take (the foot of its window): « J'aime », « Je n'aime pas ». */
export const OPINIONS = ['like', 'dislike'];
/** (0.6.613) Its star and its opinion, as they are kept: nothing for a take that has neither. */
const marksOf = output => ({
  ...(output?.favorite === true ? { favorite: true } : {}),
  ...(OPINIONS.includes(output?.opinion) ? { opinion: output.opinion } : {}),
});

function record(input) {
  if (!input || typeof input !== 'object') throw problem('Entrée de galerie invalide.');
  // (0.6.527) An object in 3D too: a GLB, with its picture beside it (lib/generated-media.mjs objectPicture).
  if (input.mediaType !== undefined && !['image', 'video', 'audio', 'object'].includes(input.mediaType))
    throw problem('Type de média invalide.');
  if (input.provider !== undefined && !['native', 'comfy'].includes(input.provider))
    throw problem('Fournisseur de média invalide.');
  if (typeof input.workflowId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(input.workflowId))
    throw problem('Workflow de galerie invalide.');
  if (!input.parameters || Array.isArray(input.parameters) || typeof input.parameters !== 'object')
    throw problem('Paramètres de galerie invalides.');
  if (
    typeof input.createdAt !== 'string' ||
    input.createdAt.length > 40 ||
    !Number.isFinite(Date.parse(input.createdAt))
  )
    throw problem('Date de galerie invalide.');
  if (!Array.isArray(input.outputs) || !input.outputs.length || input.outputs.length > 64)
    throw problem('Sorties de galerie invalides.');
  return {
    ...(input.mediaType !== undefined ? { mediaType: input.mediaType } : {}),
    id: checkId(input.id),
    conversationId: checkId(input.conversationId),
    workflowId: input.workflowId,
    workflowName: text(input.workflowName, 200, true),
    prompt: text(input.prompt, 200000, true),
    parameters: metadata(input.parameters, input.provider === 'native' ? 64000 : 20000),
    ...(input.provider === 'native' ? { provider: 'native' } : { comfyUrl: legacyComfyUrl(input.comfyUrl) }),
    createdAt: input.createdAt,
    outputs: input.outputs.map(output => {
      // Keep the index used by media URLs, references and montages after one take of a batch leaves.
      if (output?.removed === true) return { removed: true };
      const normalized = { source: source(output?.source) };
      // A creation of the application is in its folder of outputs: in the folder itself (those made
      // before the three folders), or in the folder of its kind (image, video, son). A record of
      // an earlier ComfyUI names a folder of that ComfyUI, which is never read here.
      if (input.provider === 'native' && !outputFolder(normalized.source.subfolder))
        throw problem('Chemin de sortie invalide.');
      // Its number in its project, « PRISE n » (lib/takes.mjs).
      if (output.take !== undefined) {
        if (!Number.isInteger(output.take) || output.take < 1 || output.take > 10000000)
          throw problem('Numéro de prise invalide.');
        normalized.take = output.take;
      }
      // (0.6.613) The star and the opinion of the user (the window of a take): never told to a model.
      Object.assign(normalized, marksOf(output));
      if (output.width !== undefined || output.height !== undefined) {
        if (![output.width, output.height].every(value => Number.isInteger(value) && value > 0 && value <= 131072))
          throw problem('Résolution de sortie invalide.');
        normalized.width = output.width;
        normalized.height = output.height;
      }
      if (output.analysisDataUrl !== undefined) {
        imageBytes(output.analysisDataUrl);
        normalized.analysisDataUrl = output.analysisDataUrl;
      }
      if (output.analysisFrames !== undefined) {
        if (
          input.mediaType !== 'video' ||
          !Array.isArray(output.analysisFrames) ||
          !output.analysisFrames.length ||
          output.analysisFrames.length > 3
        )
          throw problem('Images d’analyse vidéo invalides.');
        let last = -1;
        normalized.analysisFrames = output.analysisFrames.map(frame => {
          if (!frame || !Number.isFinite(frame.time) || frame.time < 0 || frame.time > 86400 || frame.time <= last)
            throw problem('Horodatage vidéo invalide.');
          last = frame.time;
          imageBytes(frame.url);
          return { time: frame.time, url: frame.url };
        });
      }
      return normalized;
    }),
    ...(input.analysis === undefined ? {} : { analysis: metadata(input.analysis, 200000) }),
    // The call of the conversation it answers (0.6.82): the page that shows the conversation finds
    // the take of a call left without its result (the page reloaded or closed while it was made).
    // One it cannot keep is left out, never the take with it.
    ...(callId(input.callId) ? { callId: input.callId } : {}),
    // (0.6.181) Asked in the Bobine: where it goes there (bobinePlace). Left out when it cannot be kept.
    ...(bobinePlace(input.bobine) ? { bobine: bobinePlace(input.bobine) } : {}),
  };
}

const callId = value => typeof value === 'string' && /^[\x21-\x7e]{1,256}$/.test(value);
/**
 * (0.6.181) Where a take asked in the Bobine goes: `{ id, plan, from }`, its bobine, the take to create it
 * was asked for, and from which second of its file it is shown there (a suite holds the video it goes on
 * from). The page that asked lays it itself; reloaded or closed meanwhile, the Bobine finds its place
 * here when it opens (public/montage.mjs `layMissed`): the take stayed « à créer », its take made in
 * « Prises ». Checked, or null.
 */
export function bobinePlace(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { id, plan, from = 0 } = value;
  if (![id, plan].every(item => typeof item === 'string' && validId.test(item))) return null;
  if (typeof from !== 'number' || !Number.isFinite(from) || from < 0 || from > 86400) return null;
  return { id, plan, from };
}

async function folder(directory, create = false) {
  const absolute = resolve(directory);
  const root = parse(absolute).root;
  let current = root;
  // Validate every ancestor before creating a child, including a configured history root.
  for (const part of relative(root, absolute).split(sep).filter(Boolean)) {
    current = join(current, part);
    let info;
    try {
      info = await lstat(current);
    } catch (error) {
      if (error.code !== 'ENOENT' || !create) throw error;
      try {
        await mkdir(current, { mode: 0o700 });
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      info = await lstat(current);
    }
    if (!info.isDirectory() || info.isSymbolicLink()) throw problem('Dossier de galerie invalide.');
  }
}
async function file(path, max = 2 * 1024 * 1024) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > max)
    throw problem('Fichier de galerie invalide.');
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.nlink !== 1 || opened.size > max) throw problem('Fichier de galerie invalide.');
    const bytes = await handle.readFile();
    if (bytes.length > max) throw problem('Fichier de galerie trop volumineux.');
    return bytes;
  } finally {
    await handle.close();
  }
}
// (0.6.598) The manifests read at the same time by a listing: one after the other, every folder above each
// checked again, the 10 000 takes of the Archives took 11 s (audit of 4/12).
const AT_ONCE = 32;
/** (0.6.598) `work(item)` for each of `items`, AT_ONCE at a time; the results in the order of the items. */
export async function eachAtOnce(items, work) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const at = next++;
      results[at] = await work(items[at]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, worker));
  return results;
}
/** (0.6.598) The folder at `path` itself, its parents checked already: a plain folder, never a link. */
async function plainFolder(path) {
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink()) throw problem('Dossier de galerie invalide.');
}
/** The record of the manifest of run `runId` in `directory`, a folder whose parents are checked. */
async function manifest(directory, conversationId, runId) {
  let stored;
  try {
    stored = JSON.parse((await file(join(directory, 'manifest.json'))).toString('utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) throw problem('Entrée de galerie illisible.');
    throw error;
  }
  if (
    stored?.version !== 1 ||
    stored.id !== runId ||
    stored.conversationId !== conversationId ||
    !Array.isArray(stored.outputs)
  )
    throw problem('Entrée de galerie incohérente.');
  // Copies written by earlier versions (analysisImage, analysisFrames) are no longer read:
  // the model's copies are made again from the originals in the current session.
  const outputs = stored.outputs.map(output => output?.removed === true ? { removed: true } : ({
    source: source(output?.source),
    ...(output?.take !== undefined ? { take: output.take } : {}),
    ...(output?.width !== undefined ? { width: output.width, height: output.height } : {}),
    ...marksOf(output),
  }));
  return record({ ...stored, outputs });
}
/**
 * (0.6.598) Run `runId` of the folder `generated` of a conversation, that folder and those above it checked once
 * by the listing: its own folder (lstat, never a link), then its manifest (file: lstat, never a link, one name).
 */
async function readIn(generated, conversationId, runId) {
  const directory = join(generated, runId);
  try {
    await plainFolder(directory);
    return await manifest(directory, conversationId, runId);
  } catch (error) {
    if (error.code === 'ENOENT') throw problem('Entrée ou copie d’analyse introuvable.', 404);
    throw error;
  }
}
/** (0.6.598) A record kept by the index, shared by its listings: frozen, so that none of them changes it. */
function frozen(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) frozen(child);
  }
  return value;
}
/**
 * (0.6.598) The Gallery objects that keep an index of a folder of the history (index()), by that folder: what one of
 * them writes there (the server's, a test's) is read again by the others at their next listing. Held weakly.
 */
const indexes = new Map();

async function atomic(path, bytes) {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) throw problem('Fichier de galerie invalide.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  // On Windows a file that is being read cannot be replaced at that instant (a listing of the
  // takes, a media address read the manifest): tried again, as the other files of the data are
  // (lib/update-files.mjs). Given up at once, a move left its takes half renumbered.
  await atomicFile(path, bytes);
}

export class Gallery {
  // (0.6.598) The index (index()): conversation → { failed } (its folder could not be read: listed nowhere, read
  // again by the next listing) or { runs: run → record, or null for a manifest that could not be read (read again
  // each time) }. A conversation without a folder of takes on the disk is not in it.
  #disk = new Map();
  // The takes written since the last listing (conversation → their runs), read again by the next one.
  #written = new Map();
  #indexing = null;
  #settling = Promise.resolve();
  /**
   * `numbering(conversationId, count)`: the numbers of `count` new takes of a conversation
   * (server.mjs, from lib/takes.mjs); without it, takes have no number.
   */
  constructor({ historyDir, numbering = null }) {
    if (typeof historyDir !== 'string' || !historyDir) throw problem('Dossier de galerie invalide.');
    this.numbering = numbering;
    this.directory = resolve(historyDir);
    this.records = new Map();
    // Compressed copies for the model live for this session only, keyed by conversation/run:
    // never written to disk, they are made again from the originals when needed.
    this.analysis = new Map();
    this.pending = Promise.resolve();
  }
  clearMemory() {
    this.records.clear();
    this.analysis.clear();
  }

  forgetConversation(conversationId) {
    checkId(conversationId);
    for (const [key, record] of this.records) if (record.conversationId === conversationId) this.records.delete(key);
    for (const key of this.analysis.keys()) if (key.startsWith(conversationId + '/')) this.analysis.delete(key);
  }

  /** The record with its session analysis copies, when asked for images. */
  #withAnalysis(record, includeImages, outputIndex) {
    const copies = includeImages ? this.analysis.get(`${record.conversationId}/${record.id}`) : null;
    return {
      ...record,
      outputs: record.outputs.map(({ analysisDataUrl, analysisFrames, ...output }, index) => {
        const copy = copies?.[index];
        if (!copy || (outputIndex !== undefined && outputIndex !== index)) return output;
        return {
          ...output,
          ...(copy.analysisDataUrl ? { analysisDataUrl: copy.analysisDataUrl } : {}),
          ...(copy.analysisFrames ? { analysisFrames: copy.analysisFrames } : {}),
        };
      }),
    };
  }

  async put(input, { persist = false } = {}) {
    const normalized = record(input);
    if (typeof persist !== 'boolean') throw problem('Persistance de galerie invalide.');
    const write = this.pending.then(async () => {
      const key = `${normalized.conversationId}/${normalized.id}`;
      let previous = this.records.get(key);
      if (!previous && persist) {
        try {
          previous = await this.#read(normalized.conversationId, normalized.id);
        } catch (error) {
          if (error.status !== 404) throw error;
        }
      }
      const copies = this.analysis.get(key) || [];
      for (const [index, output] of normalized.outputs.entries()) {
        if (previous?.outputs[index]?.removed || output.removed) {
          normalized.outputs[index] = { removed: true };
          delete copies[index];
          continue;
        }
        const prior = previous?.outputs.find(item => JSON.stringify(item.source) === JSON.stringify(output.source));
        if (output.width === undefined && prior?.width) {
          output.width = prior.width;
          output.height = prior.height;
        }
        // A take saved again keeps its number, (0.6.613) its star and its opinion.
        if (output.take === undefined && prior?.take) output.take = prior.take;
        if (output.favorite === undefined && output.opinion === undefined) Object.assign(output, marksOf(prior));
        const copy = { ...copies[index] };
        if (output.analysisDataUrl !== undefined) copy.analysisDataUrl = output.analysisDataUrl;
        if (output.analysisFrames !== undefined) copy.analysisFrames = output.analysisFrames;
        copies[index] = copy;
        delete output.analysisDataUrl;
        delete output.analysisFrames;
      }
      if (copies.some(copy => copy.analysisDataUrl || copy.analysisFrames)) this.analysis.set(key, copies);
      // A new take is numbered as it is made (its number never changes but by a move of project).
      const unnumbered = normalized.outputs.filter(output => !output.removed && output.take === undefined);
      if (unnumbered.length && this.numbering) {
        const numbers = await this.numbering(normalized.conversationId, unnumbered.length).catch(error => {
          console.error('Numéros de prise :', error.message);
          return [];
        });
        unnumbered.forEach((output, index) => {
          if (Number.isInteger(numbers[index])) output.take = numbers[index];
        });
      }
      if (persist) {
        const directory = join(this.directory, normalized.conversationId, 'generated', normalized.id);
        await folder(directory, true);
        await atomic(join(directory, 'manifest.json'), JSON.stringify({ version: 1, ...normalized }, null, 2));
        this.#touched(normalized.conversationId, normalized.id);
      }
      // Disk-backed records need not remain pinned in RAM for the entire session.
      if (persist) this.records.delete(key);
      else this.records.set(key, normalized);
      return structuredClone(this.#withAnalysis(normalized, true));
    });
    this.pending = write.then(
      () => {},
      () => {},
    );
    return write;
  }

  /** Forgets a selected output, or the whole run when no index is given. Originals stay in output. */
  async remove(conversationId, runId, outputIndex) {
    checkId(conversationId);
    checkId(runId);
    if (outputIndex !== undefined && (!Number.isInteger(outputIndex) || outputIndex < 0 || outputIndex > 63))
      throw problem('Index de sortie invalide.');
    const removal = this.pending.then(async () => {
      const key = `${conversationId}/${runId}`,
        directory = join(this.directory, conversationId, 'generated', runId);
      if (outputIndex !== undefined) {
        const cached = this.records.get(key);
        let stored;
        try {
          stored = await this.#read(conversationId, runId);
        } catch (error) {
          if (!cached || error.status !== 404) throw error;
        }
        const current = cached ?? stored;
        if (!current.outputs[outputIndex]) throw problem('Sortie introuvable.', 404);
        if (current.outputs.some((output, i) => i !== outputIndex && !output.removed)) {
          if (stored) {
            stored.outputs[outputIndex] = { removed: true };
            await atomic(join(directory, 'manifest.json'), JSON.stringify({ version: 1, ...stored }, null, 2));
            this.#touched(conversationId, runId);
          }
          if (cached) cached.outputs[outputIndex] = { removed: true };
          const copies = this.analysis.get(key);
          if (copies) delete copies[outputIndex];
          return;
        }
      }
      try {
        await rm(directory, { recursive: true, force: true });
      } finally {
        // (Gone in part, too: read again.)
        this.#touched(conversationId, runId);
      }
      this.records.delete(key);
      this.analysis.delete(key);
    });
    this.pending = removal.then(
      () => {},
      () => {},
    );
    return removal;
  }

  /**
   * The numbers of the takes of a run given again (`takes`, one per output): a conversation that goes
   * to another project, or the takes of earlier versions numbered once.
   */
  async setTakes(conversationId, runId, takes) {
    checkId(conversationId);
    checkId(runId);
    if (!Array.isArray(takes) || takes.some(take => take !== null && (!Number.isInteger(take) || take < 1 || take > 10000000)))
      throw problem('Numéro de prise invalide.');
    const update = this.pending.then(async () => {
      const cached = this.records.get(`${conversationId}/${runId}`);
      cached?.outputs.forEach((output, index) => {
        if (!output.removed && takes[index]) output.take = takes[index];
      });
      let stored;
      try {
        stored = await this.#read(conversationId, runId);
      } catch (error) {
        // Not on the disk (history off): the copy in memory was enough.
        if (error.status === 404) return;
        throw error;
      }
      const outputs = stored.outputs.map((output, index) =>
        !output.removed && takes[index] ? { ...output, take: takes[index] } : output);
      await atomic(
        join(this.directory, conversationId, 'generated', runId, 'manifest.json'),
        JSON.stringify({ version: 1, ...stored, outputs }, null, 2),
      );
      this.#touched(conversationId, runId);
    });
    this.pending = update.then(
      () => {},
      () => {},
    );
    return update;
  }

  /**
   * (0.6.613) The star and the opinion of output `outputIndex` of a run (the foot of the window of a take), kept in its
   * manifest: `favorite` true or false, `opinion` 'like', 'dislike' or null (none). Never told to a model, never
   * written in the file of the take (what made it is). Returns the record as it is now.
   */
  async mark(conversationId, runId, outputIndex, { favorite, opinion } = {}) {
    checkId(conversationId);
    checkId(runId);
    if (!Number.isInteger(outputIndex) || outputIndex < 0 || outputIndex > 63)
      throw problem('Index de sortie invalide.');
    if (favorite !== undefined && typeof favorite !== 'boolean') throw problem('Favori invalide.');
    if (opinion !== undefined && opinion !== null && !OPINIONS.includes(opinion)) throw problem('Avis invalide.');
    const marking = this.pending.then(async () => {
      const key = `${conversationId}/${runId}`,
        cached = this.records.get(key);
      let stored = null;
      try {
        stored = await this.#read(conversationId, runId);
      } catch (error) {
        // Not on the disk (history off): the copy in memory is the take.
        if (!cached || error.status !== 404) throw error;
      }
      const apply = target => {
        const output = target.outputs[outputIndex];
        if (!output || output.removed) throw problem('Sortie introuvable.', 404);
        if (favorite === true) output.favorite = true;
        else if (favorite === false) delete output.favorite;
        if (opinion) output.opinion = opinion;
        else if (opinion === null) delete output.opinion;
      };
      if (stored) {
        apply(stored);
        await atomic(
          join(this.directory, conversationId, 'generated', runId, 'manifest.json'),
          JSON.stringify({ version: 1, ...stored }, null, 2),
        );
        this.#touched(conversationId, runId);
      }
      if (cached) apply(cached);
      return structuredClone(this.#withAnalysis(cached ?? stored, false));
    });
    this.pending = marking.then(
      () => {},
      () => {},
    );
    return marking;
  }

  async #read(conversationId, runId) {
    const directory = join(this.directory, conversationId, 'generated', runId);
    try {
      await folder(directory);
      return await manifest(directory, conversationId, runId);
    } catch (error) {
      if (error.code === 'ENOENT') throw problem('Entrée ou copie d’analyse introuvable.', 404);
      throw error;
    }
  }

  async get(conversationId, runId, { includeImages = true, outputIndex } = {}) {
    checkId(conversationId);
    checkId(runId);
    if (outputIndex !== undefined && (!Number.isInteger(outputIndex) || outputIndex < 0 || outputIndex > 63))
      throw problem('Index de sortie invalide.');
    await this.pending;
    const cached = this.records.get(`${conversationId}/${runId}`);
    const found = cached ? structuredClone(cached) : await this.#read(conversationId, runId);
    return structuredClone(this.#withAnalysis(found, includeImages, outputIndex));
  }

  /**
   * The conversations that hold creations: those with a folder of creations on the disk, saved
   * or not (a creation of the Studio made before any message, a chat closed before its first
   * save), and those of this session.
   */
  async conversations() {
    await this.pending;
    const ids = new Set();
    try {
      await folder(this.directory);
      for (const entry of await readdir(this.directory, { withFileTypes: true })) {
        if (!entry.isDirectory() || !validId.test(entry.name)) continue;
        try {
          await folder(join(this.directory, entry.name, 'generated'));
          ids.add(entry.name);
        } catch {
          // No creation in it (attachments only), or not a plain folder.
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    for (const cached of this.records.values()) ids.add(cached.conversationId);
    return [...ids];
  }

  async list(conversationId, { includeImages = true } = {}) {
    checkId(conversationId);
    await this.pending;
    const runs = new Map();
    let skipped = 0;
    const directory = join(this.directory, conversationId, 'generated');
    try {
      // The folders above its takes checked once (0.6.598), then AT_ONCE manifests read at a time, in the order of
      // their names (that of the disk on Windows, the same everywhere now).
      await folder(directory);
      const names = (await readdir(directory)).filter(name => validId.test(name)).sort();
      const read = await eachAtOnce(names, name => readIn(directory, conversationId, name).catch(() => null));
      names.forEach((name, at) => (read[at] ? runs.set(name, this.#withAnalysis(read[at], includeImages)) : skipped++));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    for (const cached of this.records.values())
      if (cached.conversationId === conversationId)
        runs.set(cached.id, structuredClone(this.#withAnalysis(cached, includeImages)));
    return { runs: [...runs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), skipped };
  }

  /**
   * (0.6.598) The index of the takes: the records of the manifests of every conversation, read once at the launch
   * (AT_ONCE at a time, not waited for by it), then kept as the writes of this object and of the others of this
   * folder change them (put, remove, setTakes). Each listing (lists) first looks again at the names of the folders
   * of the takes it gives (a readdir each: 11 ms for 834 conversations), so that a take another process wrote there
   * (the verification of the interface), or a folder the user moved by hand, is read. What it does not see: a
   * manifest of a take already read that another process writes again (a number, an output removed).
   */
  index() {
    if (!this.#indexing) {
      const kept = indexes.get(this.directory) ?? new Set();
      kept.add(new WeakRef(this));
      indexes.set(this.directory, kept);
      this.#indexing = this.#settle(null).then(() => {}, error => console.error('Index des prises :', error.message));
    }
    return this.#indexing;
  }

  /** (0.6.598) The index at rest: its building and the listing under way ended (a closing waits for it). */
  whenIdle() {
    return this.#settling.then(() => {});
  }

  /** (0.6.598) What this object or another of the same folder wrote of run `runId`: read again by every index. */
  #touched(conversationId, runId) {
    const kept = indexes.get(this.directory);
    for (const ref of kept ?? []) {
      const gallery = ref.deref();
      if (!gallery) {
        kept.delete(ref);
        continue;
      }
      if (!gallery.#written.has(conversationId)) gallery.#written.set(conversationId, new Set());
      gallery.#written.get(conversationId).add(runId);
    }
  }

  /**
   * (0.6.598) The index brought up to the disk for `ids` (all the conversations of the folder: null), one listing at a
   * time. False when the folder of the history itself cannot be read (no conversation could be listed, as before).
   */
  #settle(ids) {
    const settled = this.#settling.then(() => this.#settleNow(ids));
    this.#settling = settled.catch(() => {});
    return settled;
  }

  async #settleNow(ids) {
    try {
      // The folders above the history checked once for the whole listing.
      await folder(this.directory);
    } catch (error) {
      if (error.code !== 'ENOENT') return false;
      this.#disk.clear();
      this.#written.clear();
      return true;
    }
    if (!ids) {
      const found = new Set();
      for (const entry of await readdir(this.directory, { withFileTypes: true }))
        if (entry.isDirectory() && validId.test(entry.name)) found.add(entry.name);
      // A conversation gone from the folder (to the bin, by hand): its takes with it.
      for (const id of this.#disk.keys()) if (!found.has(id)) this.#disk.delete(id);
      for (const id of this.#written.keys()) if (!found.has(id)) this.#written.delete(id);
      ids = [...found];
    }
    await eachAtOnce(ids, id => {
      // Taken before its folder is read: a write that ends meanwhile is read again by the next listing.
      const written = this.#written.get(id);
      this.#written.delete(id);
      return this.#settleOne(id, written);
    });
    return true;
  }

  /** (0.6.598) Conversation `id` of the index as its folder of takes is now; `written`: its runs written since. */
  async #settleOne(id, written) {
    const conversation = join(this.directory, id),
      generated = join(conversation, 'generated'),
      kept = this.#disk.get(id)?.runs;
    let names, wanted;
    try {
      // In the order of their names, as list() reads them.
      names = (await readdir(generated)).filter(name => validId.test(name)).sort();
      // New, written since, or that could not be read: read (again).
      wanted = names.filter(name => !kept?.get(name) || written?.has(name));
      // Its folder and that of its takes checked as list() checks them, whenever a manifest is read there.
      if (!kept || wanted.length) {
        await plainFolder(conversation);
        await plainFolder(generated);
      }
    } catch (error) {
      // No folder of takes: none on the disk. Anything else (not a folder, a link): refused, as list() refuses it.
      if (error.code === 'ENOENT') this.#disk.delete(id);
      else this.#disk.set(id, { failed: true });
      return;
    }
    const read = await eachAtOnce(wanted, name => readIn(generated, id, name).then(frozen, () => null)),
      fresh = new Map(wanted.map((name, at) => [name, read[at]])),
      runs = new Map(names.map(name => [name, fresh.has(name) ? fresh.get(name) : kept.get(name)]));
    this.#disk.set(id, { runs });
  }

  /**
   * (0.6.598) What list(id).runs gives for each of `ids`, from the index: a conversation that cannot be read has no
   * entry, as list() refused it. `all`: besides, `conversations`, every conversation that holds takes as
   * conversations() names them (those of the disk in the order of their names, then those of this session), and
   * their lists. The records are shared with the index (frozen): a listing makes its own objects of them.
   */
  async lists(ids, { includeImages = true, all = false } = {}) {
    await this.pending;
    const wanted = [...new Set(ids)].filter(id => typeof id === 'string' && validId.test(id));
    await this.index();
    const lists = new Map(),
      conversations = [];
    if (!(await this.#settle(all ? null : wanted))) return { lists, conversations };
    // The records of this session (not on the disk, or not yet), by conversation.
    const session = new Map();
    for (const cached of this.records.values()) {
      if (!session.has(cached.conversationId)) session.set(cached.conversationId, []);
      session.get(cached.conversationId).push(cached);
    }
    const listed = new Set(wanted);
    if (all) {
      const named = new Set([...this.#disk.keys()].filter(id => !this.#disk.get(id).failed).sort());
      for (const id of session.keys()) named.add(id);
      conversations.push(...named);
      for (const id of named) listed.add(id);
    }
    for (const id of listed) {
      const kept = this.#disk.get(id);
      if (kept?.failed) continue;
      const runs = new Map();
      for (const [runId, found] of kept?.runs ?? [])
        if (found) runs.set(runId, this.#withAnalysis(found, includeImages));
      for (const cached of session.get(id) ?? [])
        runs.set(cached.id, structuredClone(this.#withAnalysis(cached, includeImages)));
      lists.set(id, [...runs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    }
    return { lists, conversations };
  }
}
