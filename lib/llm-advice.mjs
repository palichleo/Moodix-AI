import { readFile, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModelDownloads } from './model-downloads.mjs';

/**
 * (0.6.660) « Conseillé pour votre carte » (Paramètres › Moodix AI › Ajouter un LLM): a LLM Moodix downloads by
 * itself, in the version that holds in this card, from a small table (lib/llm-advice.json). The table holds only
 * what was read on the official page of the publisher of the model; without a GGUF the publisher itself puts out,
 * a model has no variant, and nothing is advised: the block is not shown.
 *
 * A model of the table: { id, name, publisher, repo, revision, page, license: { name, url }, params, minBuild, folder,
 * variants }. A variant, the best first: { quant, card, ram, model, projector }, where `card` is the memory of the
 * card it asks in GiB (0: it runs on the processor), `ram` the RAM in GiB, `model` and `projector` (null: none) the
 * sources of its files as runner/downloads.json writes them ({ repo, revision, path, size, sha256 }).
 *
 * The files go to `<dossier des modèles>\LLMs\<folder>\`, the GGUF and its projector together, where the search of
 * the LLMs finds them (lib/models.mjs); they are downloaded, resumed and checked by lib/model-downloads.mjs.
 */
const TABLE = join(dirname(fileURLToPath(import.meta.url)), 'llm-advice.json');
const GIB = 1024 ** 3;

/** The variant of `model` for this computer (`card`: its memory in bytes, null without one; `ram`: in bytes). */
export function chooseVariant(model, { card = null, ram = 0 } = {}) {
  for (const variant of model?.variants ?? []) {
    if (!variant?.model?.path || !(variant.model.size > 0)) continue;
    const asked = Number(variant.card) || 0;
    if (asked > 0 && !(card >= asked * GIB * 0.97)) continue;
    if ((Number(variant.ram) || 0) * GIB * 0.97 > ram) continue;
    return variant;
  }
  return null;
}

/** The files of a variant, by the names they take in their folder. */
function filesOf(variant) {
  return [
    ['model', variant.model],
    ['projector', variant.projector],
  ].filter(([, source]) => source?.path && source.size > 0);
}

export class LlmAdvice {
  /**
   * `modelsDir()`: the folder of the models as it is now; `hardware()`: { card, ram } in bytes; `engineBuild()`: the
   * build of the llama.cpp the chat runs on (null: not known).
   */
  constructor({ tablePath = TABLE, modelsDir, dataDir, hardware, engineBuild, fetchImpl = fetch, downloads = null }) {
    Object.assign(this, { tablePath, modelsDir, hardware, engineBuild });
    this.tableCache = null;
    this.chosen = null;
    this.downloads =
      downloads ??
      new ModelDownloads({
        catalogPath: '',
        dataDir,
        fetchImpl,
        families: () => ({ llm: true }),
        folderOf: () => this.folder(this.chosen?.model),
        catalog: {},
        assets: {
          resolve: async (_asset, { file }) => {
            const source = this.downloads.catalogCache[file],
              info = await stat(join(this.folder(this.chosen?.model), file));
            if (!info.isFile() || (source?.size && info.size !== source.size))
              throw Object.assign(new Error('not found'), { code: 'ENOENT' });
            return { path: join(this.folder(this.chosen?.model), file) };
          },
          register: async () => {},
        },
      });
  }
  async table() {
    if (!this.tableCache)
      try {
        const read = JSON.parse(await readFile(this.tablePath, 'utf8'));
        this.tableCache = Array.isArray(read?.models) ? read.models : [];
      } catch {
        this.tableCache = [];
      }
    return this.tableCache;
  }
  folder(model) {
    const name = String(model?.folder || model?.id || 'LLM').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    return join(this.modelsDir(), 'LLMs', name);
  }
  /** The model advised and its variant here, or null. */
  async #choice() {
    const hardware = (await this.hardware()) ?? {};
    for (const model of await this.table()) {
      const variant = chooseVariant(model, hardware);
      if (variant) return { model, variant, card: hardware.card ?? null };
    }
    return null;
  }
  /** What the page shows: null (no block), or the model, its version here, and what stops its download. */
  async view() {
    const choice = await this.#choice();
    const job = this.downloads.status();
    if (!choice) return { advice: null, job };
    const { model, variant, card } = choice,
      folder = this.folder(model),
      files = filesOf(variant);
    let present = true;
    for (const [, source] of files) {
      const info = await stat(join(folder, basename(source.path))).catch(() => null);
      if (!info?.isFile() || info.size !== source.size) present = false;
    }
    const minBuild = Number.isInteger(model.minBuild) ? model.minBuild : null,
      build = minBuild ? await this.engineBuild() : null;
    return {
      advice: {
        id: model.id,
        name: model.name,
        publisher: model.publisher || '',
        page: /^https:\/\//.test(model.page || '') ? model.page : '',
        license: model.license?.name ? { name: model.license.name, url: model.license.url || '' } : null,
        params: model.params || '',
        quant: variant.quant || '',
        bytes: files.reduce((sum, [, source]) => sum + source.size, 0),
        vision: files.some(([role]) => role === 'projector'),
        card,
        folder,
        present,
        minBuild,
        build,
        // Said only when both are known: a build that says no number is not taken as too old.
        needsLlama: Boolean(minBuild && build && build < minBuild),
      },
      job,
    };
  }
  /** « Télécharger »: refused while llama.cpp is too old for it (« Mettre à jour llama.cpp » comes first). */
  async download() {
    const choice = await this.#choice();
    if (!choice) throw Object.assign(new Error('Aucun LLM conseillé pour cet ordinateur.'), { status: 404 });
    const { advice } = await this.view();
    if (advice.needsLlama)
      throw Object.assign(
        new Error(`${advice.name} demande llama.cpp b${advice.minBuild} ou plus récent : mettez-le à jour d’abord.`),
        { status: 409 },
      );
    const catalog = {},
      components = {};
    for (const [role, source] of filesOf(choice.variant)) {
      const file = basename(source.path);
      catalog[file] = { ...source, license: choice.model.license };
      components[role] = { policy: 'fixed', file, asset: `llm-${choice.model.id}-${role}` };
    }
    this.chosen = choice;
    this.downloads.catalogCache = catalog;
    return this.downloads.start({
      id: `llm-${choice.model.id}`,
      name: choice.model.name,
      builtin: true,
      pipeline: 'llm',
      components,
    });
  }
  cancel() {
    this.downloads.cancel?.();
  }
}
