import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicJson } from '../update-files.mjs';
import { apiKey } from '../remote-models.mjs';
import { problem } from '../engine.mjs';

/**
 * (0.6.675, cloud-moteur) Les clés des comptes qui ne servent qu'à créer (Runware…), rangées comme le code range
 * déjà celles des modèles de chat (lib/remote-models.mjs, data/remote-llm-keys.json) : un fichier JSON à part,
 * data/cloud-keys.json, jamais renvoyé à la page, jamais écrit dans un journal. La clé d'OpenRouter, elle, reste
 * celle de sa connexion de chat : rien n'est déplacé (décision du 05/12, B.9 : rangement inchangé).
 */
export class CloudKeys {
  constructor(dataDir) {
    this.file = join(dataDir, 'cloud-keys.json');
    this.pending = Promise.resolve();
  }
  async #read({ strict = false } = {}) {
    try {
      const keys = JSON.parse(await readFile(this.file, 'utf8'));
      if (keys && typeof keys === 'object' && !Array.isArray(keys)) return keys;
      throw new SyntaxError('not an object');
    } catch (error) {
      if (error.code === 'ENOENT' || !strict) return {};
      throw problem('Le fichier des clés (data/cloud-keys.json) ne se lit pas : rien n’a été changé.', 500);
    }
  }
  #queue(task) {
    const run = this.pending.then(task);
    this.pending = run.catch(() => {});
    return run;
  }
  /** La clé d'un fournisseur, pour le serveur seulement ; '' sans clé. */
  async get(provider) {
    await this.pending;
    const key = (await this.#read())[provider];
    return typeof key === 'string' ? key : '';
  }
  async has(provider) {
    return Boolean(await this.get(provider));
  }
  /** Garde une clé (vérifiée comme celles du chat : sans espace) ; vide, la retire. */
  set(provider, value) {
    const key = value === '' ? '' : apiKey(value);
    return this.#queue(async () => {
      const keys = await this.#read({ strict: true });
      if (key) keys[provider] = key;
      else delete keys[provider];
      if (Object.keys(keys).length) await atomicJson(this.file, keys);
      else await rm(this.file, { force: true });
    });
  }
}
