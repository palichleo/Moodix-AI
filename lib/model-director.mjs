import { TASKS } from './tasks.mjs';
import { USAGES, modelTable, saidOf } from './model-table.mjs';
import { defaultsOf, implicitDefault } from './model-choices.mjs';
import { alternatives, check, givenOf, nobodyNote, rerouteNote } from './model-guard.mjs';
import { adaptTools } from './model-prompt.mjs';
import { problem } from './engine.mjs';

/**
 * (0.6.671, cloud-moteur) Ce qui réunit la table des modèles, les choix de l'utilisateur et les comptes cloud : la page
 * Modèles la lit (`table`), Moodix AI la reçoit (`adapt`), et chaque demande de création passe par elle avant d'être
 * routée (`steer`, appelé par ToolRuntime.request).
 */

/** L'usage d'une demande, d'après son verbe et ce qu'elle donne. */
export function usageFor(verb, given = {}) {
  if (verb === 'create_image') return given.source?.length || given.reference?.length ? 'image_edit' : 'image';
  if (verb === 'create_video') return given.start_image?.length ? 'animate' : 'video';
  if (verb === 'create_audio') return null;
  return USAGES.find(usage => usage.verb === verb)?.id ?? null;
}

export class ModelDirector {
  /**
   * `workflows` : le catalogue des workflows (`list()`), `choices` : lib/model-choices.mjs ; `cloud` : le service
   * des créations cloud (lib/cloud/creations.mjs), qui donne ses modèles quand un compte crée, sinon rien.
   */
  constructor({ workflows, choices, cloud = null }) {
    Object.assign(this, { workflows, choices, cloud });
  }

  /**
   * Rien de choisi et aucun compte qui crée : la table n'a rien à changer, et ne lit pas les workflows (leur liste
   * vérifie les fichiers de chacun, une bonne partie d'une seconde sur un disque dur).
   */
  async #idle() {
    const choices = await this.choices.read();
    const quiet = !Object.keys(choices.defaults).length && !Object.keys(choices.words).length;
    return quiet && !(this.cloud && (await this.cloud.creating?.()));
  }

  /** La table telle qu'elle vaut maintenant : entrées (mots de l'utilisateur appliqués), défauts, choix. */
  async state() {
    const [workflows, choices] = await Promise.all([this.workflows.list(), this.choices.read()]);
    const cloudModels = (await this.cloud?.models?.(choices).catch(() => [])) ?? [];
    const { entries } = modelTable(workflows, cloudModels, { added: choices.added, offered: choices.offered });
    for (const entry of entries) if (choices.words[entry.id]) entry.description = choices.words[entry.id];
    // Le prix publié de chaque modèle CLOUD (son catalogue) : dit à Moodix AI et sur la page.
    await this.cloud?.priceAll?.(entries.filter(entry => entry.where === 'cloud')).catch(() => {});
    return { entries, choices, defaults: defaultsOf(entries, choices) };
  }

  /** La page Modèles : une ligne par usage (PAR DÉFAUT, AUSSI), et chaque modèle avec ce qu'il prend. */
  async table() {
    const { entries, choices, defaults } = await this.state();
    return {
      usages: USAGES.map(usage => {
        const models = entries.filter(entry => entry.usages.includes(usage.id)).map(entry => entry.id);
        return {
          id: usage.id,
          label: usage.label,
          verb: usage.verb,
          hand: TASKS[usage.verb]?.hand === true,
          default: defaults[usage.id],
          also: models.filter(id => id !== defaults[usage.id].id),
          // (La personne sans carte graphique : un usage sans aucun modèle est éteint, avec sa raison.)
          ...(models.length ? {} : { off: 'Aucun modèle ne le fait ici.' }),
        };
      }),
      models: entries.map(({ kindText, chatFirst, preference, ...entry }) => ({
        ...entry,
        words: choices.words[entry.id] ?? null,
        said: Object.fromEntries(Object.keys(entry.uses).map(verb => [verb, saidOf(entry, verb)])),
        defaultFor: USAGES.filter(usage => defaults[usage.id].id === entry.id).map(usage => usage.id),
      })),
      cloud: { on: Boolean(this.cloud && (await this.cloud.creating?.())) },
    };
  }

  /**
   * Le modèle LOCAL que l'utilisateur a choisi par défaut, par verbe du Studio (ToolCatalog.studio, `firsts`) : celui
   * qu'il a en main en s'ouvrant. L'usage sans entrée du verbe (créer une image, une vidéo), sinon son seul usage.
   */
  async firsts() {
    if (await this.#idle()) return {};
    const { entries, defaults } = await this.state();
    const result = {};
    for (const verb of Object.keys(TASKS)) {
      const usage = USAGES.find(item => item.verb === verb && !item.role && defaults[item.id]?.explicit);
      const entry = usage ? entries.find(item => item.id === defaults[usage.id].id) : null;
      if (entry?.where === 'local') result[verb] = entry.id;
    }
    return result;
  }

  /** Les outils de Moodix AI d'après la table (lib/model-prompt.mjs) : inchangés pour qui n'a rien choisi. */
  async adapt(tools, { available, capable = false } = {}) {
    if (await this.#idle()) return tools;
    const { entries, choices, defaults } = await this.state();
    return adaptTools(tools, { entries, defaults, words: choices.words, available, capable });
  }

  /**
   * Avant le routage d'une demande (ToolRuntime.request) : le modèle par défaut de son usage quand l'utilisateur en a
   * choisi un, une création CLOUD quand c'est un modèle cloud, et le garde-fou. Rend null (rien ne change), ou
   * `{ args, notes }` (le workflow local à prendre), ou `{ cloud: entrée, notes }` (une proposition cloud).
   */
  async steer({ verb, args, byHand = false, mediaOf }) {
    if (!TASKS[verb] || args?.reuse_output !== undefined || (await this.#idle())) return null;
    const { entries, defaults } = await this.state();
    const named =
      typeof args.workflow === 'string'
        ? (entries.find(entry => entry.id === args.workflow) ??
          entries.find(entry => entry.where === 'cloud' && entry.name === args.workflow))
        : null;
    // Un modèle local nommé, ou rien de choisi : le routage d'avant, tel quel.
    if (named?.where === 'local') return null;
    const given = await givenOf(verb, args, mediaOf),
      usage = usageFor(verb, given),
      chosen =
        named ??
        (!byHand && usage && defaults[usage]?.explicit ? entries.find(entry => entry.id === defaults[usage].id) : null);
    if (!chosen) {
      // Rien de nommé, aucun défaut choisi : un modèle CLOUD seulement quand aucun modèle LOCAL proposé à Moodix AI
      // ne sait faire la demande, prêt ou à télécharger (décision du 05/12, B.2 de l'inventaire). Sans compte qui
      // crée, aucune entrée cloud : rien ne change.
      if (byHand || !entries.some(entry => entry.where === 'cloud')) return null;
      const local = entries.filter(entry => entry.where === 'local' && entry.offered && entry.uses[verb]);
      if (local.some(entry => check(entry, verb, given).ok)) return null;
      const clouds = alternatives(entries, verb, given).filter(entry => entry.where === 'cloud');
      if (!clouds.length) return null;
      const { workflow, ...rest } = args;
      return {
        cloud: clouds[0],
        args: rest,
        notes: [`Aucun modèle de cet ordinateur ne le fait : la proposition passe par ${clouds[0].name} (CLOUD).`],
      };
    }
    const { workflow, ...rest } = args;
    const refusal = check(chosen, verb, given);
    if (refusal.ok)
      return chosen.where === 'cloud'
        ? { cloud: chosen, args: rest, notes: [] }
        : { args: { ...rest, workflow: chosen.id }, notes: [] };
    // Le garde-fou : jamais avec ce modèle. Un autre qui sait le faire, LOCAL d'abord, sinon rien et pourquoi.
    const first = usage ? implicitDefault(usage, entries) : null,
      others = alternatives(entries, verb, given, { exclude: [chosen.id], first });
    if (!others.length) throw problem(nobodyNote(refusal), 400);
    const other = others[0],
      notes = [rerouteNote(refusal, other)];
    return other.where === 'cloud'
      ? { cloud: other, args: rest, notes }
      : { args: { ...rest, workflow: other.id }, notes };
  }
}
