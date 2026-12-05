import { family } from './families.mjs';
import { TASKS } from './tasks.mjs';
import { lengthsOf, serves, sized, verbSlots } from './tool-catalog.mjs';
import { FORMATS } from '../public/formats.mjs';
import { modelSlug } from './output-names.mjs';

/**
 * (0.6.670, cloud-moteur, étape 1) Ce que chaque modèle sait faire, en une table : les modèles LOCAUX (ceux de
 * runner/families et de lib/tasks.json, par leurs workflows) et les modèles CLOUD (lus dans le catalogue de chaque
 * compte, relu en direct par son adaptateur, lib/cloud/providers/). Rien n'y est écrit à la main : une ligne par
 * modèle, ce qu'il prend par verbe (`uses`), et les usages de la page Modèles qu'il sert (`usages`).
 *
 * Une entrée : { id, name, where: 'local' | 'cloud', media, description, original, ready, reason, offered,
 * uses: { verbe: { roles: { rôle: nombre }, apart: [[rôles], [rôles]], needs: [rôles], fromComputer: { video,
 * audio }, durations: { min, max, list } | null, formats: [..] | null } }, usages: [..], realPeople, sound,
 * routes (cloud) : [{ account, providerModel, price }], limits: [phrases « À savoir »] }.
 */

/**
 * Les usages : une ligne par chose que Moodix sait faire (la page Modèles, PAR DÉFAUT et AUSSI). Une règle par
 * usage, jamais un modèle : le verbe, et l'entrée qu'il faut savoir prendre (`role`).
 */
export const USAGES = Object.freeze([
  { id: 'image', verb: 'create_image', fromText: true, label: 'Créer une image' },
  { id: 'image_edit', verb: 'create_image', role: 'source', label: 'Retoucher une image' },
  { id: 'video', verb: 'create_video', fromText: true, label: 'Créer une vidéo' },
  { id: 'animate', verb: 'create_video', role: 'start_image', label: 'Animer une image' },
  { id: 'extend', verb: 'extend_video', label: 'Prolonger une vidéo' },
  { id: 'replace', verb: 'replace_character', label: 'Remplacer un personnage' },
  { id: 'camera', verb: 'refilm_video', label: 'Changer la caméra' },
  { id: 'music', verb: 'create_audio', kind: /music|musique|song|chanson/i, label: 'Musique' },
  { id: 'sound', verb: 'create_audio', kind: /sound|bruit|effect|ambien/i, label: 'Bruitages' },
  { id: 'object', verb: 'create_object', label: 'Objet 3D' },
  { id: 'upscale', verb: 'upscale', label: 'Agrandir' },
  { id: 'interpolate', verb: 'interpolate', label: 'Interpoler' },
]);
export const usageOf = id => USAGES.find(usage => usage.id === id) ?? null;

/** Le nom en français d'un rôle, pour les phrases dites à l'utilisateur. */
export const ROLE_WORDS = Object.freeze({
  source: 'une image ou une vidéo à reprendre',
  start_image: 'une image de début',
  end_image: 'une image de fin',
  // (« Sujet » : le mot de la page, SUJET n, tests/studio.mjs 0.6.199.)
  reference: 'des sujets',
  guide: 'une vidéo guide',
});
/** Les mêmes, dites au modèle de chat (en anglais, comme ses outils). */
export const ROLE_ENGLISH = Object.freeze({
  source: 'a source',
  start_image: 'a start image',
  end_image: 'an end image',
  reference: 'reference images',
  guide: 'a guide video',
});

/** L'identifiant d'un modèle cloud, le même par tous les comptes : son nom sans son fabricant. */
export function cloudId(name) {
  const plain = String(name ?? '').replace(/^[^:]{1,40}:\s*/, '');
  // (Relecture, B7) Le nom entier, jamais coupé à 32 caractères : deux modèles qui ne diffèrent qu'à la fin restent
  // deux.
  const slug = plain
    .replace(/(\d)\.(\d)/g, '$1-$2')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
  return 'cloud:' + (slug || modelSlug(plain));
}
/** Le nom d'un modèle cloud tel que Moodix le montre : sans « ByteDance: ». */
export const cloudName = name => String(name ?? '').replace(/^[^:]{1,40}:\s*/, '').trim() || String(name ?? '');

const tenth = value => (Number.isFinite(value) ? Math.round(value * 10) / 10 : null);

/** Ce qu'un workflow local prend pour un verbe : ses places, ce qui ne va pas ensemble, ce qu'il exige. */
function localUse(workflow, verb) {
  const manifest = family(workflow.pipeline),
    task = TASKS[verb],
    roles = {},
    media = {};
  for (const slot of verbSlots(workflow, verb)) {
    const role = manifest.roles[slot.role];
    if (!role?.as || task.roles[role.as]?.hand) continue;
    roles[role.as] = (roles[role.as] ?? 0) + 1;
    (media[role.as] ??= new Set()).add(role.media);
  }
  const needs = [
    ...Object.entries(task.roles)
      .filter(([, spec]) => spec.required)
      .map(([role]) => role),
    ...workflow.references.filter(slot => slot.required).map(slot => manifest.roles[slot.role]?.as),
  ].filter((role, index, list) => role && list.indexOf(role) === index);
  const apart = (manifest.exclusive ?? [])
    .map(group => group.filter(role => roles[role]))
    .filter(group => group.length);
  const lengths = workflow.mediaType === 'video' ? lengthsOf(workflow, verb) : null,
    seconds = lengths?.seconds ?? [];
  return {
    roles,
    media: Object.fromEntries(Object.entries(media).map(([role, kinds]) => [role, [...kinds]])),
    apart: apart.length > 1 ? apart : [],
    needs,
    fromComputer: { video: true, audio: true },
    durations: seconds.length
      ? { min: tenth(seconds[0]), max: tenth(seconds.at(-1)), standard: tenth(lengths.standard) }
      : null,
    formats: workflow.mediaType === 'video' && sized(workflow) ? FORMATS.map(format => format.id) : null,
  };
}

/** Les usages qu'une entrée sert, d'après ce qu'elle prend par verbe. */
export function usagesOf(entry) {
  return USAGES.filter(usage => {
    const use = entry.uses[usage.verb];
    if (!use) return false;
    if (usage.role && !use.roles[usage.role]) return false;
    // (Créer depuis un texte : sans entrée qu'il ne peut pas laisser vide, comme l'image que Wan 2.2 anime.)
    if (usage.fromText && use.needs.length) return false;
    // Musique ou bruitages : ce qu'une famille locale dit être (`chooseFor`) ; un modèle cloud, ce que dit sa
    // description, et les deux quand elle ne dit rien.
    if (usage.kind) {
      // (Ce qu'il dit être d'abord : « sound effects, … without music » est un bruitage.)
      const said = String(entry.kindText ?? '').split(/[:,.]/)[0];
      const kinds = USAGES.filter(item => item.kind && item.verb === usage.verb && item.kind.test(said));
      return kinds.length ? kinds.includes(usage) : entry.where === 'cloud';
    }
    return true;
  }).map(usage => usage.id);
}

/** Les entrées locales : un workflow, une entrée (prêt ou à télécharger, offert ou non à Moodix AI). */
export function localEntries(workflows) {
  const entries = [];
  for (const workflow of workflows) {
    let manifest;
    try {
      manifest = family(workflow.pipeline);
    } catch {
      continue;
    }
    if (workflow.importDraft) continue;
    const uses = {};
    for (const verb of Object.keys(TASKS)) if (serves(workflow, verb)) uses[verb] = localUse(workflow, verb);
    if (!Object.keys(uses).length) continue;
    const entry = {
      id: workflow.id,
      name: workflow.name,
      where: 'local',
      family: workflow.pipeline,
      media: workflow.mediaType,
      description: workflow.description ?? '',
      original: workflow.base?.description ?? workflow.description ?? '',
      ready: workflow.ready === true,
      reason: workflow.ready === true ? '' : workflow.unavailableReason || '',
      offered: workflow.enabled !== false,
      builtin: workflow.builtin === true,
      uses,
      kindText: manifest.chooseFor ?? '',
      chatFirst: manifest.chatFirst ?? [],
      preference: manifest.preference ?? 0,
      realPeople: true,
      sound: null,
      limits: [],
    };
    entry.usages = usagesOf(entry);
    entries.push(entry);
  }
  return entries;
}

/**
 * Les entrées cloud : les modèles lus dans le catalogue de chaque compte (lib/cloud/providers/, `models`), un même
 * modèle par deux comptes réuni en une entrée (`routes`, un par compte). `added` : les modèles que l'utilisateur a
 * ajoutés à sa liste (Paramètres › Modèles), seuls à entrer dans la table ; `offered` : { id: proposé à Moodix AI }.
 */
export function cloudEntries(models, { added = null, offered = {} } = {}) {
  const byId = new Map();
  for (const model of models) {
    const id = cloudId(model.name);
    if (added && !added.includes(id)) continue;
    const route = { account: model.account, providerModel: model.providerModel, price: model.price ?? null };
    // (0.6.774) Un prix que le catalogue ne donne qu'une fois le modèle ajouté (Runware : son schéma).
    if (model.unread) route.unread = true;
    const found = byId.get(id);
    if (found) {
      found.routes.push(route);
      // Ce que le modèle prend : ce que tous ses comptes prennent (le plus prudent, avant de payer).
      for (const [verb, use] of Object.entries(found.uses))
        if (!model.uses[verb]) delete found.uses[verb];
        else found.uses[verb] = narrower(use, model.uses[verb]);
      found.limits = [...new Set([...found.limits, ...(model.limits ?? [])])];
      if (model.realPeople === false) found.realPeople = false;
      continue;
    }
    byId.set(id, {
      id,
      name: cloudName(model.name),
      where: 'cloud',
      maker: model.maker ?? '',
      media: model.media,
      description: model.description ?? '',
      original: model.description ?? '',
      ready: true,
      reason: '',
      offered: offered[id] !== false,
      uses: structuredClone(model.uses),
      kindText: model.description ?? '',
      realPeople: model.realPeople ?? null,
      sound: model.sound ?? null,
      limits: [...(model.limits ?? [])],
      routes: [route],
    });
  }
  const entries = [...byId.values()];
  for (const entry of entries) entry.usages = usagesOf(entry);
  return entries.filter(entry => entry.usages.length);
}

/** Ce que deux comptes d'un même modèle prennent tous les deux. */
function narrower(a, b) {
  const roles = {};
  for (const [role, count] of Object.entries(a.roles)) if (b.roles[role]) roles[role] = Math.min(count, b.roles[role]);
  const both = (x, y) => (x && y ? x.filter(item => y.includes(item)) : (x ?? y ?? null));
  return {
    roles,
    // (Relecture, B6) Ce que chaque place prend chez les deux comptes ; ce qui ne va pas ensemble chez l'un ou l'autre.
    media: Object.fromEntries(Object.keys(roles).map(role => [role, both(a.media?.[role], b.media?.[role]) ?? []])),
    apart: [...(a.apart ?? []), ...(b.apart ?? [])].filter(
      (group, index, list) => list.findIndex(other => other.join() === group.join()) === index,
    ),
    needs: [...new Set([...(a.needs ?? []), ...(b.needs ?? [])])],
    fromComputer: {
      video: Boolean(a.fromComputer?.video && b.fromComputer?.video),
      audio: Boolean(a.fromComputer?.audio && b.fromComputer?.audio),
    },
    durations:
      a.durations && b.durations
        ? {
            min: Math.max(a.durations.min, b.durations.min),
            max: Math.min(a.durations.max, b.durations.max),
            ...(a.durations.list && b.durations.list ? { list: both(a.durations.list, b.durations.list) } : {}),
          }
        : (a.durations ?? b.durations ?? null),
    formats: both(a.formats, b.formats),
  };
}

/** Ce qu'un modèle prend pour un verbe, en phrases de la page (« Pour quoi ») : prend, ne prend pas. */
export function saidOf(entry, verb) {
  const use = entry.uses[verb];
  if (!use) return null;
  const takes = [],
    refuses = [];
  for (const [role, spec] of Object.entries(TASKS[verb]?.roles ?? {})) {
    if (spec.hand) continue;
    const count = use.roles[role] ?? 0,
      words = ROLE_WORDS[role] ?? role;
    if (count) takes.push(spec.many && count > 1 ? `${words} (${count} au plus)` : words);
    else refuses.push(words);
  }
  if (entry.where === 'cloud') {
    if (use.roles.source && use.fromComputer?.video === false && TASKS[verb]?.roles.source?.media.includes('video'))
      refuses.push('une vidéo de cet ordinateur');
    if (entry.realPeople === false) refuses.push('les photos de vraies personnes');
  }
  if (use.apart?.length > 1)
    refuses.push(use.apart.map(group => group.map(role => ROLE_WORDS[role] ?? role).join(' ou ')).join(' avec '));
  return { takes, refuses, durations: use.durations, formats: use.formats };
}

/** La table : les entrées, et pour chaque usage les modèles qui le servent. */
export function modelTable(workflows, cloudModels = [], options = {}) {
  const entries = [...localEntries(workflows), ...cloudEntries(cloudModels, options)];
  return {
    entries,
    usages: USAGES.map(usage => ({
      ...usage,
      kind: undefined,
      models: entries.filter(entry => entry.usages.includes(usage.id)).map(entry => entry.id),
    })),
  };
}
