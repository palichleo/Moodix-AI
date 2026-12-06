import { readdir, readFile, lstat, open } from 'node:fs/promises';
import { basename, dirname, join, resolve, isAbsolute, posix, win32 } from 'node:path';
import { createHash } from 'node:crypto';
import { atomicJson, plainFolder } from './update-files.mjs';
import { normalizeConfig, problem } from './engine.mjs';
import { relocate } from './relocate.mjs';
import { families } from './families.mjs';
import { ALIASES, FORMER, MODEL_TREE } from './model-tree.mjs';

// Folders under models/ that hold generation weights rather than chat model folders.
const GENERATION_FOLDERS = new Set([
  'llms',
  'vision',
  'lora',
  // (0.6.443) Made empty by the versions before, no longer: what is in them is still no chat model.
  'controlnet',
  'audio_encoders',
  // (0.6.454) The model of the dictation and its projector (lib/dictation.mjs): offered in « Vos LLM » before.
  'dictation',
  ...[...MODEL_TREE, ...Object.values(ALIASES).flat(), ...Object.values(FORMER)].map(name => name.toLowerCase()),
  ...Object.values(families()).flatMap(manifest =>
    Object.values(manifest.components).map(spec => spec.folder.toLowerCase()),
  ),
]);

export function modelFolderName(path) {
  return path ? basename(dirname(path)) : '';
}

/**
 * (0.6.656) The memory and the computing of a LLM (Paramètres › Moodix AI › its page): the three values of
 * config.json the engine reads, kept for each LLM in models.json (`settings`, by its id). A LLM never set keeps
 * `initial`: the values of config.json when a first LLM was given values of its own (before, they were the same for
 * every LLM); until then, those of config.json. So nothing changes for whoever touches nothing: models.json is not
 * even written.
 */
export const MEMORY_KEYS = Object.freeze(['contextSize', 'maxOutputTokens', 'gpuLayers']);
export function memoryOf(config) {
  return Object.fromEntries(MEMORY_KEYS.map(key => [key, config?.[key]]));
}
/** The three values checked as config.json checks them (lib/engine.mjs); a refusal says why. */
export function memoryValues(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw problem('Réglages du LLM invalides.');
  return memoryOf(normalizeConfig({ enginePath: '', modelPath: '', projectorPath: '', ...memoryOf(input) }));
}
/** The values given for several LLMs (`llms` of /api/settings: id → values), each checked; {} when none. */
export function llmSettings(input) {
  if (input === undefined || input === null) return {};
  if (typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length > 1000)
    throw problem('Réglages des LLM invalides.');
  return Object.fromEntries(
    Object.entries(input).map(([id, values]) => {
      if (!/^[a-f0-9]{64}$/.test(id)) throw problem('Identifiant de modèle invalide.');
      return [id, memoryValues(values)];
    }),
  );
}
const sameMemory = (one, other) => MEMORY_KEYS.every(key => one?.[key] === other?.[key]);
const ID = /^[a-f0-9]{64}$/;
/** What models.json keeps of the values of each LLM: those that can be read, the others left out. */
function keptSettings(value) {
  const kept = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return kept;
  for (const [id, values] of Object.entries(value).slice(0, 10000))
    try {
      if (ID.test(id)) kept[id] = memoryValues(values);
    } catch {}
  return kept;
}
function keptInitial(value) {
  try {
    return value ? memoryValues(value) : null;
  } catch {
    return null;
  }
}
function paths(input, stored = false) {
  const result = {};
  for (const key of ['modelPath', 'projectorPath']) {
    const value = input?.[key] ?? '';
    if (typeof value !== 'string' || value.length > 4096 || /[\0\r\n]/.test(value))
      throw problem('Chemin de modèle invalide.');
    const path = value.trim().replace(/^"(.*)"$/, '$1');
    if (
      (key === 'modelPath' || path) &&
      !(stored ? posix.isAbsolute(path) || win32.isAbsolute(path) : isAbsolute(path))
    )
      throw problem('Indiquez un chemin absolu vers le GGUF.');
    result[key] = path ? (stored ? path : resolve(path)) : '';
  }
  return result;
}
async function gguf(path) {
  if (!/\.gguf$/i.test(path)) throw problem('Un fichier GGUF est attendu.');
  let handle;
  try {
    if (!(await lstat(path)).isFile()) throw Error('not a regular file');
    handle = await open(path, 'r');
    const header = Buffer.alloc(8),
      { bytesRead } = await handle.read(header, 0, 8, 0);
    if (bytesRead !== 8 || header.toString('ascii', 0, 4) !== 'GGUF' || ![2, 3].includes(header.readUInt32LE(4)))
      throw Error('invalid header');
  } catch {
    throw problem('Fichier GGUF invalide ou inaccessible : ' + path);
  } finally {
    await handle?.close();
  }
}
async function validate(input) {
  const result = paths(input);
  if (/mmproj/i.test(basename(result.modelPath)))
    throw problem('Un fichier mmproj est un projecteur, pas le modèle principal.');
  if (result.projectorPath === result.modelPath) throw problem('Le modèle et le projecteur doivent être différents.');
  await gguf(result.modelPath);
  if (result.projectorPath) await gguf(result.projectorPath);
  return result;
}
function modelName(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 120 || /[\x00-\x1f\x7f]/.test(value))
    throw problem('Le nom doit contenir entre 1 et 120 caractères.');
  return value.trim();
}
/** The id of a LLM: its two paths, whatever their case on Windows. */
export function modelId(modelPath, projectorPath = '') {
  const pair = [modelPath || '', projectorPath || ''];
  const key = JSON.stringify(process.platform === 'win32' ? pair.map(p => p.toLowerCase()) : pair);
  return createHash('sha256').update(key).digest('hex');
}
function profile(value, name) {
  return {
    id: modelId(value.modelPath, value.projectorPath),
    name: modelName(name, modelFolderName(value.modelPath)),
    ...value,
  };
}
export class ModelLibrary {
  /**
   * (0.6.656) `extra()`: the folders searched as well, as `<directory>\LLMs` is (each subfolder a LLM): the
   * folder LLMs of the folder of the models the user chose (Paramètres › Modèles), where a LLM downloaded by Moodix
   * goes. Never made: a folder that is not there is not searched.
   */
  constructor(file, directory, { extra = () => [] } = {}) {
    this.file = file;
    this.directory = resolve(directory);
    this.extra = extra;
    this.pending = Promise.resolve();
  }
  /** The folders searched for LLMs: `<Moodix>\models\LLMs`, `<Moodix>\models`, then those of `extra`, once each. */
  folders() {
    const same = path => (process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path));
    const found = [join(this.directory, 'LLMs'), this.directory];
    for (const path of this.extra() || [])
      if (typeof path === 'string' && isAbsolute(path) && !found.some(other => same(other) === same(path)))
        found.push(resolve(path));
    return found;
  }
  /** Writes models.json: its LLMs (paths and names), those taken off the list, and the values of each LLM. */
  async #write(data, models, excluded) {
    await plainFolder(dirname(this.file), true);
    await atomicJson(this.file, {
      version: 1,
      models: models.map(({ modelPath, projectorPath, name }) => ({ modelPath, projectorPath, name })),
      excluded,
      ...(Object.keys(data.settings || {}).length ? { settings: data.settings } : {}),
      ...(data.initial ? { initial: data.initial } : {}),
    });
  }
  /** The values of the LLM `id`, `globals` being config.json as it is (see MEMORY_KEYS). */
  static memory(data, id, globals) {
    return data.settings?.[id] ?? data.initial ?? memoryOf(globals);
  }
  /** The values of each LLM listed (`ids`), by id. */
  async settingsFor(ids, globals) {
    const data = await this.read();
    return Object.fromEntries(ids.map(id => [id, ModelLibrary.memory(data, id, globals)]));
  }
  /** The values of the LLM `id`. */
  async settingsOf(id, globals) {
    return ModelLibrary.memory(await this.read(), id, globals);
  }
  /**
   * Keeps values of their own for the LLMs given (`entries`: id → values), `globals` being config.json before the
   * change. Values that are those the LLM has already change nothing, and write nothing. The first LLM given its own
   * values freezes `initial`: every other keeps what it had. Resolves with the values of the LLMs given.
   */
  async remember(entries, globals) {
    const given = Object.entries(entries || {});
    if (given.length > 1000) throw problem('Trop de LLM à la fois.');
    const checked = given.map(([id, values]) => {
      if (!ID.test(id)) throw problem('Identifiant de modèle invalide.');
      return [id, memoryValues(values)];
    });
    const previous = this.pending,
      task = (async () => {
        await previous;
        const data = await this.read({ wait: false });
        let changed = false;
        for (const [id, values] of checked) {
          if (sameMemory(ModelLibrary.memory(data, id, globals), values)) continue;
          data.initial ??= memoryValues(memoryOf(globals));
          data.settings[id] = values;
          changed = true;
        }
        if (changed) await this.#write(data, data.models, data.excluded);
        return Object.fromEntries(checked.map(([id]) => [id, ModelLibrary.memory(data, id, globals)]));
      })();
    this.pending = task.then(
      () => {},
      () => {},
    );
    return task;
  }
  async read({ wait = true } = {}) {
    if (wait) await this.pending;
    let data;
    try {
      const info = await lstat(this.file);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 10 * 1024 ** 2)
        throw problem('Bibliothèque de modèles invalide.');
      data = JSON.parse(await readFile(this.file, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return { version: 1, models: [], excluded: [], settings: {}, initial: null };
      throw error;
    }
    // (0.6.656) The values of each LLM: one that cannot be read is left out (the LLM takes `initial`).
    data.settings = keptSettings(data.settings);
    data.initial = keptInitial(data.initial);
    if (data.version !== 1 || !Array.isArray(data.models) || data.models.length > 1000)
      throw problem('Bibliothèque de modèles invalide.');
    data.excluded ??= [];
    if (
      !Array.isArray(data.excluded) ||
      data.excluded.length > 10000 ||
      data.excluded.some(id => typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id))
    )
      throw problem('Bibliothèque de modèles invalide.');
    // Keep foreign absolute paths readable so a moved installation can reopen Configuration.
    const root = dirname(this.directory);
    data.models = data.models.map(item =>
      profile(
        paths(
          { modelPath: relocate(item.modelPath, root), projectorPath: relocate(item.projectorPath ?? '', root) },
          true,
        ),
        item.name,
      ),
    );
    return data;
  }
  async list(options) {
    return (await this.read(options)).models;
  }
  async add(input) {
    const value = await validate(input),
      item = profile(value, input.name),
      previous = this.pending;
    if (input.id !== undefined && (typeof input.id !== 'string' || !/^[a-f0-9]{64}$/.test(input.id)))
      throw problem('Identifiant de modèle invalide.');
    const task = (async () => {
      await previous;
      const data = await this.read({ wait: false }),
        saved = data.models,
        existing = saved.find(p => p.id === item.id);
      if (input.id && !saved.some(p => p.id === input.id)) throw problem('Modèle enregistré introuvable.', 404);
      if (input.id && existing && existing.id !== input.id)
        throw problem('Ces chemins appartiennent déjà à un autre LLM.', 409);
      if (existing && input.name === undefined) return existing;
      const remaining = saved.filter(p => p.id !== (input.id || item.id));
      if (remaining.length >= 1000) throw problem('Bibliothèque limitée à 1 000 modèles.');
      await this.#write(
        data,
        [...remaining, item],
        data.excluded.filter(id => id !== item.id),
      );
      return item;
    })();
    this.pending = task.then(
      () => {},
      () => {},
    );
    return task;
  }
  /**
   * (0.6.790) A file .gguf located by the user (Paramètres › Moodix AI › Ajouter un LLM), added at once, without a
   * page to fill: `{ profile, known }`. A LLM of the list already made of that file is given back as it is (`known`),
   * nothing changed. Else it is saved with the one projector mmproj of its folder, when there is one (as a folder
   * searched pairs them), and named after its file: its folder may be any folder (« Téléchargements »).
   */
  async locate(path) {
    const { modelPath } = await validate({ modelPath: path, projectorPath: '' }).catch(error => {
        // Said by the name of the file, under the row clicked: its whole path filled two lines there.
        if (!/GGUF invalide/.test(error.message)) throw error;
        throw problem(`« ${basename(String(path))} » n’est pas un fichier GGUF lisible.`);
      }),
      key = value => (process.platform === 'win32' ? value.toLowerCase() : value),
      listed = [...(await this.list()), ...(await this.scan()).detected],
      known = listed.find(item => key(item.modelPath) === key(modelPath));
    if (known) return { profile: known, known: true };
    const name = basename(modelPath)
      .replace(/\.gguf$/i, '')
      .slice(0, 120);
    let visions = [];
    try {
      visions = (await readdir(dirname(modelPath), { withFileTypes: true }))
        .filter(entry => entry.isFile() && /mmproj/i.test(entry.name) && /\.gguf$/i.test(entry.name))
        .map(entry => join(dirname(modelPath), entry.name));
    } catch {
      // A folder that cannot be listed: the LLM alone.
    }
    if (visions.length === 1)
      try {
        return { profile: await this.add({ modelPath, projectorPath: visions[0], name }), known: false };
      } catch (error) {
        // A projector that is none (its header): the LLM alone; any other refusal is said.
        if (!/GGUF invalide/.test(error.message)) throw error;
      }
    return { profile: await this.add({ modelPath, projectorPath: '', name }), known: false };
  }
  async remove(id) {
    if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw problem('Identifiant de modèle invalide.');
    const previous = this.pending,
      task = (async () => {
        await previous;
        const data = await this.read({ wait: false }),
          item =
            data.models.find(p => p.id === id) || (await this.scan({ wait: false })).detected.find(p => p.id === id);
        if (!item) throw problem('Modèle enregistré introuvable.', 404);
        if (!data.excluded.includes(id)) data.excluded.push(id);
        if (data.excluded.length > 10000) throw problem('Trop de modèles retirés de la bibliothèque.');
        await this.#write(
          data,
          data.models.filter(p => p.id !== id),
          data.excluded,
        );
        return item;
      })();
    this.pending = task.then(
      () => {},
      () => {},
    );
    return task;
  }
  async get(id) {
    if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw problem('Identifiant de modèle invalide.');
    const item = (await this.list()).find(p => p.id === id);
    if (!item) throw problem('Modèle enregistré introuvable.', 404);
    await validate(item);
    return item;
  }
  async scan(options) {
    const { excluded } = await this.read(options);
    await plainFolder(this.directory, true);
    const llms = join(this.directory, 'LLMs');
    await plainFolder(llms, true);
    const detected = [],
      errors = [],
      folders = [];
    // (0.6.656) Then `<dossier des modèles>\LLMs`, when it is there (never made here).
    const others = [];
    for (const folder of this.folders().slice(2))
      try {
        await plainFolder(folder);
        others.push(folder);
      } catch {}
    const seen = new Set();
    for (const parent of [llms, this.directory, ...others])
      for (const entry of await readdir(parent, { withFileTypes: true })) {
        const key = join(parent, entry.name);
        if (seen.has(process.platform === 'win32' ? key.toLowerCase() : key)) continue;
        seen.add(process.platform === 'win32' ? key.toLowerCase() : key);
        if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
        if (parent === this.directory && GENERATION_FOLDERS.has(entry.name.toLowerCase())) continue;
        folders.push({ name: entry.name, directory: join(parent, entry.name) });
      }
    for (const { name, directory } of folders.sort((a, b) => a.name.localeCompare(b.name))) {
      try {
        await plainFolder(directory);
        const files = (await readdir(directory, { withFileTypes: true })).filter(f => f.isFile());
        const main = files.filter(f => /\.gguf$/i.test(f.name) && !/mmproj/i.test(f.name));
        // Partial downloads do not count as projectors. A complete file of the wrong type is still reported.
        const isProjector = f => /mmproj/i.test(f.name) && !/\.part$/i.test(f.name);
        let vision = files.filter(isProjector).map(f => join(directory, f.name));
        if (!vision.length) {
          const paired = join(this.directory, 'vision', name);
          try {
            await plainFolder(paired);
            vision = (await readdir(paired, { withFileTypes: true }))
              .filter(f => f.isFile() && isProjector(f))
              .map(f => join(paired, f.name));
          } catch (error) {
            if (error.code !== 'ENOENT') throw error;
          }
        }
        if (!main.length && !vision.length && files.every(f => !/\.gguf$/i.test(f.name))) continue;
        if (main.length !== 1 || vision.length > 1)
          throw problem('Un seul GGUF principal et au maximum un projecteur mmproj sont attendus.');
        const item = profile(
          await validate({ modelPath: join(directory, main[0].name), projectorPath: vision[0] || '' }),
        );
        if (!excluded.includes(item.id)) detected.push(item);
      } catch (error) {
        errors.push({ name, error: error.message });
      }
    }
    return { detected, errors };
  }
}
