import { TASKS } from './tasks.mjs';
import { USAGES, modelTable, saidOf } from './model-table.mjs';
import { defaultsOf, implicitDefault } from './model-choices.mjs';
import { alternatives, check, givenOf, nobodyNote, rerouteNote } from './model-guard.mjs';
import { adaptTools, cloudCallName } from './model-prompt.mjs';
import { problem } from './engine.mjs';

/**
 * (0.6.671, cloud-moteur) Ce qui réunit la table des modèles, les choix de l'utilisateur et les comptes cloud : la page
 * Modèles la lit (`table`), Moodix AI la reçoit (`adapt`), et chaque demande de création passe par elle avant d'être
 * routée (`steer`, appelé par ToolRuntime.request).
 */

// (0.6.749) La raison d'un modèle CLOUD sans prix lu, comme lib/cloud/creations.mjs (priceAll) la dit.
const UNPRICED = 'Prix inconnu avant la création : jamais proposé';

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
  async state({ wait = true, local = false } = {}) {
    const [workflows, choices] = await Promise.all([this.workflows.list(), this.choices.read()]);
    if (local) {
      const { entries } = modelTable(workflows, []);
      return { entries, choices, defaults: defaultsOf(entries, choices) };
    }
    // (Relecture, M8) `wait: false` : ce que les catalogues gardent, sans attendre le réseau (la table, un message).
    const cloudModels = (await this.cloud?.models?.(choices, { wait }).catch(() => [])) ?? [];
    const { entries } = modelTable(workflows, cloudModels, { added: choices.added, offered: choices.offered });
    for (const entry of entries) if (choices.words[entry.id]) entry.description = choices.words[entry.id];
    // Le prix publié de chaque modèle CLOUD (son catalogue) : dit à Moodix AI et sur la page.
    // (0.6.749, relecture 2, S5) Un prix qui ne se lit pas : ce modèle est grisé avec sa raison, jamais laissé « prêt ».
    const priced = entries.filter(entry => entry.where === 'cloud');
    await this.cloud?.priceAll?.(priced).catch(() => {
      for (const entry of priced.filter(item => item.priceFrom === undefined))
        Object.assign(entry, { ready: false, reason: UNPRICED, priceFrom: null, priceLabel: UNPRICED });
    });
    return { entries, choices, defaults: defaultsOf(entries, choices) };
  }

  /** La page Modèles : une ligne par usage (PAR DÉFAUT, AUSSI), et chaque modèle avec ce qu'il prend. */
  async table() {
    const { entries, choices, defaults } = await this.state({ wait: false });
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
      // (0.6.774) `reading` : un catalogue se relit encore ; la page redemande la table quand il est lu.
      cloud: {
        on: Boolean(this.cloud && (await this.cloud.creating?.())),
        reading: Boolean(this.cloud?.readingCatalogs?.()),
      },
    };
  }

  /**
   * Le modèle LOCAL que l'utilisateur a choisi par défaut, par verbe du Studio (ToolCatalog.studio, `firsts`) : celui
   * qu'il a en main en s'ouvrant. L'usage sans entrée du verbe (créer une image, une vidéo), sinon son seul usage.
   */
  async firsts() {
    if (await this.#idle()) return {};
    // (Relecture, M8) Le Studio n'attend jamais le réseau : ses modèles sont ceux de cet ordinateur.
    const { entries, defaults } = await this.state({ local: true });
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
    const { entries, choices, defaults } = await this.state({ wait: false });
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
    // (Relecture, H2) Un modèle nommé passe avant tout défaut, comme dans le routeur : un modèle LOCAL par son
    // identifiant ou par son nom d'abord (un modèle de chat « capable » nomme les modèles par leur nom), un modèle
    // CLOUD par son nom ensuite (« Nom (CLOUD) » quand un modèle local porte le même). Un nom que personne ne porte :
    // le routeur d'avant répond, jamais un défaut à sa place.
    const said = typeof args.workflow === 'string' ? args.workflow : null,
      named = said
        ? (entries.find(entry => entry.where === 'local' && (entry.id === said || entry.name === said)) ??
          // (Relecture 2, R2-8) Comme un modèle local : un modèle CLOUD que l'utilisateur ne propose pas à Moodix AI ne
          // se prend que de sa main (le Studio), jamais parce que le modèle de chat le nomme.
          entries.find(
            entry =>
              entry.where === 'cloud' &&
              (byHand || entry.offered) &&
              (cloudCallName(entry, entries) === said || entry.id === said),
          ))
        : null;
    if (named?.where === 'local' || (said && !named)) return null;
    const given = await givenOf(verb, args, mediaOf),
      usage = usageFor(verb, given),
      // (0.6.730) Le chat n'emploie jamais un modèle non proposé à Moodix AI, même mis par défaut : les règles d'avant
      // à sa place (sauf un usage fait dans le Studio seulement, que le chat ne demande pas).
      picked =
        !byHand && usage && defaults[usage]?.explicit ? entries.find(entry => entry.id === defaults[usage].id) : null,
      chosen = named ?? (picked && (picked.offered || TASKS[verb]?.hand) ? picked : null);
    // (Relecture, M3) Un défaut CLOUD qui ne vaut plus (sans prix publié, compte coupé) : les règles d'avant, et la
    // carte le dit.
    const lost = !named && !byHand && usage ? entries.find(entry => entry.id === defaults[usage]?.lost) : null;
    if (!chosen && lost?.where === 'cloud')
      return {
        args,
        notes: [`${lost.name} (CLOUD), choisi par défaut, n’est pas disponible : ${lost.reason || 'compte coupé'}.`],
      };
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
