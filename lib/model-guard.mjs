import { TASKS } from './tasks.mjs';
import { ROLE_WORDS } from './model-table.mjs';

/**
 * (0.6.673, cloud-moteur, étape 4) Le garde-fou, par le code : avant la proposition et avant l'accord, une demande
 * qui contient une entrée que le modèle ne prend pas n'est pas proposée avec ce modèle. Jamais une création payante
 * qui laisse de côté, sans le dire, une image ou une consigne : la proposition passe alors par un modèle qui sait le
 * faire, et la carte le dit ; sans aucun, rien n'est proposé et Moodix dit pourquoi.
 */

/** Ce qu'une demande donne, par rôle : `{ rôle: [{ media }] }` (`media` : 'image', 'video' ou 'audio'). */
export async function givenOf(verb, args, mediaOf = async () => 'image') {
  const given = {};
  for (const [role, spec] of Object.entries(TASKS[verb]?.roles ?? {})) {
    const value = args?.[role];
    if (value === undefined || value === null) continue;
    const list = Array.isArray(value) ? value : [value];
    for (const source of list) {
      if (!source || typeof source !== 'object') continue;
      let media;
      try {
        media = await mediaOf(source);
      } catch {
        media = spec.media[0];
      }
      (given[role] ??= []).push({ media });
    }
  }
  return given;
}

const counted = (count, words) => (count > 1 ? `${count} ${words}` : words);

/**
 * Ce qu'un modèle de la table (lib/model-table.mjs) fait de ce qui est donné pour un verbe :
 * `{ ok, refused: [{ role, why }], missing: [rôles], said }` ; `said` : la phrase en français.
 */
export function check(entry, verb, given) {
  const use = entry?.uses?.[verb],
    refused = [],
    missing = [];
  if (!use) {
    const why = `${entry?.name ?? 'Ce modèle'} ne fait pas cela`;
    return { ok: false, refused: [{ role: null, why }], missing, said: why };
  }
  for (const [role, items] of Object.entries(given)) {
    if (!items.length) continue;
    const cap = use.roles?.[role] ?? 0,
      words = ROLE_WORDS[role] ?? role;
    if (!cap) {
      refused.push({ role, why: `ne prend pas ${words}` });
      continue;
    }
    if (items.length > cap) refused.push({ role, why: `prend ${counted(cap, words)} au plus, pas ${items.length}` });
    const kinds = use.media?.[role];
    const odd = kinds?.length ? items.find(item => !kinds.includes(item.media)) : null;
    if (odd) refused.push({ role, why: `ne prend pas de ${odd.media === 'video' ? 'vidéo' : 'son'} à cette place` });
    // Un modèle CLOUD qui ne reçoit pas un fichier de cet ordinateur (une vidéo à une adresse publique seulement).
    if (entry.where === 'cloud')
      for (const kind of ['video', 'audio'])
        if (items.some(item => item.media === kind) && use.fromComputer?.[kind] === false)
          refused.push({
            role,
            why: `ne peut pas recevoir ${kind === 'video' ? 'une vidéo' : 'un son'} de cet ordinateur`,
          });
  }
  const filled = (use.apart ?? []).filter(group => group.some(role => given[role]?.length));
  if (filled.length > 1)
    refused.push({
      role: null,
      why:
        'ne prend pas ' +
        filled
          .map(group =>
            group
              .filter(role => given[role]?.length)
              .map(role => ROLE_WORDS[role])
              .join(' et '),
          )
          .join(' avec '),
    });
  for (const role of use.needs ?? []) if (!given[role]?.length) missing.push(role);
  const parts = [
    ...refused.map(item => item.why),
    ...missing.map(role => `il lui faut ${ROLE_WORDS[role] ?? role}`),
  ];
  return {
    ok: !refused.length && !missing.length,
    refused,
    missing,
    said: parts.length ? `${entry.name} ${parts.join(', ')}` : '',
  };
}

/**
 * Les modèles qui savent faire ce qui est demandé, du plus naturel au moins : un modèle LOCAL prêt d'abord (gratuit),
 * celui que Moodix prend par défaut en tête (`first`), puis les modèles CLOUD. Jamais celui qui vient d'être refusé.
 */
export function alternatives(entries, verb, given, { exclude = [], first = null } = {}) {
  return entries
    .filter(entry => !exclude.includes(entry.id) && entry.ready && entry.offered && check(entry, verb, given).ok)
    .sort((a, b) => {
      const rank = entry => [entry.where === 'local' ? 1 : 0, entry.id === first ? 1 : 0, entry.preference ?? 0];
      const x = rank(a),
        y = rank(b);
      const index = x.findIndex((value, at) => value !== y[at]);
      return index < 0 ? 0 : y[index] - x[index];
    });
}

/** La note de la carte : pourquoi un modèle a été laissé, et par lequel la proposition passe. */
export const rerouteNote = (refusal, other) =>
  `${refusal.said} : la proposition passe par ${other.name}${other.where === 'cloud' ? ' (CLOUD)' : ''}.`;

/** Ce que Moodix dit quand aucun modèle ne sait faire ce qui est demandé avec ce qui est donné. */
export const nobodyNote = refusal =>
  `${refusal.said}, et aucun autre modèle prêt ne le fait avec ce qui est donné : rien n’est proposé. ` +
  'Retirez l’entrée en trop, ou choisissez un autre modèle.';
