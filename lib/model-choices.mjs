import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicJson } from './update-files.mjs';
import { problem } from './engine.mjs';
import { USAGES, usageOf } from './model-table.mjs';

/**
 * (0.6.671, cloud-moteur, étape 2) Les choix de l'utilisateur sur ses modèles, dans data/model-choices.json :
 * - `defaults` : le modèle par défaut d'un usage, quand il l'a choisi (« Prendre par défaut ») ;
 * - `words` : « Quand il le choisit », le texte que Moodix AI lit d'un modèle, quand il l'a réécrit (le texte
 *   d'origine reste celui du workflow ou du catalogue : « Rétablir » retire la ligne) ;
 * - `added`, `offered` : les modèles CLOUD ajoutés à sa liste, et s'ils sont proposés à Moodix AI (un modèle local
 *   garde son interrupteur d'avant, `enabled` du workflow et `offered` de data/model-versions.json).
 * Fichier absent : aucun choix, Moodix choisit comme avant (implicitDefault).
 */
const EMPTY = () => ({ defaults: {}, words: {}, added: [], offered: {} });
const ID = /^(cloud:[a-z0-9-]{1,80}|[A-Za-z0-9_-]{1,128})$/;
export const WORDS_MAX = 2000;

/**
 * Comment Moodix choisit aujourd'hui, quand rien n'est nommé (ToolCatalog.route) : le modèle qui mène le verbe dans
 * le chat (`chatFirst` : LTX 2.5 pour une vidéo, Qwen-Image-Edit pour une image donnée), un modèle prêt avant un
 * modèle à télécharger, puis la préférence de sa famille (`preference` : Krea 2 avant MOSS Image, SeedVR2 avant
 * Real-ESRGAN). Ici sans entrée : ce que la page Modèles montre « par défaut » à qui n'a rien choisi.
 */
export function implicitDefault(usage, entries) {
  const spec = usageOf(usage);
  if (!spec) return null;
  const local = entries.filter(entry => entry.where === 'local' && entry.usages.includes(usage) && entry.offered);
  const rank = entry => [
    entry.chatFirst?.includes(spec.verb) ? 1 : 0,
    entry.ready ? 1 : 0,
    entry.preference ?? 0,
    entry.builtin ? 1 : 0,
  ];
  const sorted = [...local].sort((a, b) => {
    const x = rank(a),
      y = rank(b);
    const first = x.findIndex((value, index) => value !== y[index]);
    return first < 0 ? a.id.localeCompare(b.id) : y[first] - x[first];
  });
  // Aucun modèle local pour cet usage (une personne sans carte graphique) : le premier modèle CLOUD de sa liste.
  return (
    sorted[0]?.id ??
    entries.find(entry => entry.where === 'cloud' && entry.offered && entry.usages.includes(usage))?.id ??
    null
  );
}

export class ModelChoices {
  constructor(dataDir) {
    this.file = join(dataDir, 'model-choices.json');
    this.pending = Promise.resolve();
  }
  async read() {
    await this.pending;
    try {
      const data = JSON.parse(await readFile(this.file, 'utf8'));
      const plain = value => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
      const state = EMPTY();
      for (const [usage, id] of Object.entries(plain(data.defaults)))
        if (usageOf(usage) && typeof id === 'string' && ID.test(id)) state.defaults[usage] = id;
      for (const [id, text] of Object.entries(plain(data.words)))
        if (ID.test(id) && typeof text === 'string' && text.trim()) state.words[id] = text.slice(0, WORDS_MAX);
      state.added = (Array.isArray(data.added) ? data.added : []).filter(
        id => typeof id === 'string' && id.startsWith('cloud:') && ID.test(id),
      );
      for (const [id, value] of Object.entries(plain(data.offered)))
        if (ID.test(id) && typeof value === 'boolean') state.offered[id] = value;
      return state;
    } catch (error) {
      if (error.code === 'ENOENT' || error instanceof SyntaxError) return EMPTY();
      throw error;
    }
  }
  #change(change) {
    const run = this.pending.then(async () => {
      let state;
      try {
        state = JSON.parse(await readFile(this.file, 'utf8'));
      } catch (error) {
        if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
        state = {};
      }
      const next = { ...EMPTY(), ...state };
      change(next);
      await atomicJson(this.file, { version: 1, ...next });
    });
    this.pending = run.catch(() => {});
    return run;
  }
  /** Le modèle par défaut d'un usage ; null le rend à Moodix (implicitDefault). */
  async setDefault(usage, id) {
    if (!usageOf(usage)) throw problem('Usage inconnu.');
    if (id !== null && (typeof id !== 'string' || !ID.test(id))) throw problem('Modèle inconnu.');
    await this.#change(state => {
      state.defaults = { ...state.defaults };
      if (id === null) delete state.defaults[usage];
      else state.defaults[usage] = id;
    });
  }
  /** « Quand il le choisit » d'un modèle ; null ou vide : le texte d'origine. */
  async setWords(id, text) {
    if (typeof id !== 'string' || !ID.test(id)) throw problem('Modèle inconnu.');
    if (text !== null && (typeof text !== 'string' || text.length > WORDS_MAX || /[\0\x07\x1b]/.test(text)))
      throw problem(`Le texte tient en ${WORDS_MAX} caractères.`);
    await this.#change(state => {
      state.words = { ...state.words };
      if (text === null || !text.trim()) delete state.words[id];
      else state.words[id] = text.trim();
    });
  }
  async setAdded(id, added) {
    if (typeof id !== 'string' || !id.startsWith('cloud:') || !ID.test(id)) throw problem('Modèle cloud inconnu.');
    await this.#change(state => {
      const list = (state.added ?? []).filter(item => item !== id);
      state.added = added ? [...list, id] : list;
      if (!added) {
        state.defaults = Object.fromEntries(Object.entries(state.defaults ?? {}).filter(([, value]) => value !== id));
        state.offered = Object.fromEntries(Object.entries(state.offered ?? {}).filter(([key]) => key !== id));
      }
    });
  }
  async setOffered(id, offered) {
    if (typeof id !== 'string' || !id.startsWith('cloud:') || !ID.test(id)) throw problem('Modèle cloud inconnu.');
    await this.#change(state => {
      state.offered = { ...state.offered, [id]: offered === true };
    });
  }
}

/**
 * Le modèle par défaut de chaque usage : `{ usage: { id, explicit } }`. Un choix de l'utilisateur qui ne vaut plus
 * (modèle retiré, compte cloud coupé, modèle qui ne sert plus cet usage) est laissé de côté : Moodix choisit alors
 * comme avant, et la page le dit (`lost`).
 * (0.6.781) Un choix qui est celui que Moodix ferait de lui-même n'est pas « choisi par vous » : la page disait
 * « Par défaut · choisi par vous » d'un modèle remis à sa place (LTX 2.5 pour « Animer une image », le 05/12), et le
 * chat le recevait comme un défaut imposé. La route qui pose un défaut retire ce choix (lib/model-routes.mjs) ; un
 * choix gardé d'avant est lu de même ici.
 */
export function defaultsOf(entries, choices) {
  const result = {};
  for (const usage of USAGES) {
    const asked = choices.defaults[usage.id],
      entry = asked ? entries.find(item => item.id === asked) : null,
      // (Relecture, M3) Un modèle CLOUD sans prix publié ne vaut pas un défaut : les règles d'avant le remplacent.
      valid = entry && entry.usages.includes(usage.id) && (entry.where === 'local' || entry.ready),
      implicit = implicitDefault(usage.id, entries);
    result[usage.id] =
      valid && entry.id !== implicit
        ? { id: entry.id, explicit: true }
        : { id: implicit, explicit: false, ...(asked && !valid ? { lost: asked } : {}) };
  }
  return result;
}
