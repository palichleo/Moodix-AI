import { TASKS } from './tasks.mjs';
import { USAGES, cloudEntries } from './model-table.mjs';
import { loadProviders } from './cloud/providers.mjs';
import { FORMATS } from '../public/formats.mjs';

/**
 * (0.6.714) Les modèles CLOUD dans le Studio. Le Studio (public/studio.mjs) liste pour chaque verbe les modèles de cet
 * ordinateur (ToolCatalog.studio) ; ici, ceux d'un compte qui crée et que l'utilisateur a ajoutés (Paramètres ›
 * Modèles), sous la même forme, avec `cloud` : leur compte, leur prix par durée et par format, ce qu'ils ne prennent
 * pas et pourquoi. Sans compte qui crée : rien (null), et le Studio est celui d'avant, mot pour mot.
 *
 * Rien n'attend le réseau : ce que les catalogues gardent sert (CloudCreations.models, `wait: false`) ; un catalogue
 * en cours de lecture est dit (`later`), et la page relit les outils un peu plus tard.
 *
 * Ce qu'un modèle CLOUD prend, ses cases et ses réglages viennent de la table (lib/model-table.mjs) : rien d'autre.
 * Aucune vidéo ni aucun son de cet ordinateur ne part vers un service : ces places ont zéro case, et leur raison.
 */
export const STUDIO_CLOUD_VERBS = Object.freeze(['create_image', 'create_video', 'create_audio']);
/** Pourquoi une place qui prend une vidéo ou un son de l'ordinateur est grisée pour un modèle CLOUD. */
export const FROM_COMPUTER = 'Aucune vidéo ni aucun son de cet ordinateur ne part vers un service CLOUD.';
const round = value => Math.round(value * 1e6) / 1e6;

/** Les durées qu'un modèle fait, en secondes : sa liste, sinon chaque seconde entre ses bornes (comme l'envoi). */
function secondsOf(durations) {
  if (!durations) return null;
  if (durations.list?.length) return [...durations.list].sort((a, b) => a - b);
  const low = Math.ceil(durations.min),
    high = Math.floor(durations.max),
    list = [];
  for (let value = low; value <= high && list.length < 120; value++) list.push(value);
  return list.length ? list : null;
}

/**
 * Le prix d'un modèle par réglage, compté comme la proposition le compte (CloudCreations.requestOf, puis l'estimation
 * de son fournisseur) : `{ by: { 'durée|format': dollars }, each: { rôle: dollars de plus par entrée }, max, unit,
 * standard }`. Null quand son prix n'est pas publié avant.
 */
function pricesOf(cloud, provider, model, verb, seconds, formats) {
  if (!provider || !model) return null;
  const quote = args => {
    const request = cloud.requestOf(verb, { prompt: 'Moodix', ...args }, model),
      estimate = provider.estimate(model, request);
    return estimate ? { usd: round(estimate.usd), max: estimate.max === true, request } : null;
  };
  const by = {};
  let max = false;
  for (const length of seconds ?? [null])
    for (const format of formats.length ? formats : [null]) {
      const found = quote({ ...(length !== null ? { duration: length } : {}), ...(format ? { format } : {}) });
      if (!found) continue;
      by[`${length ?? ''}|${format ?? ''}`] = found.usd;
      max ||= found.max;
    }
  if (!Object.keys(by).length) return null;
  // La durée d'une demande sans durée : celle que l'envoi prendrait.
  const plain = quote({}),
    each = {};
  for (const [role, count] of Object.entries(model.uses?.[verb]?.roles ?? {})) {
    if (!count) continue;
    const more = quote({ [role]: [{}] });
    if (plain && more && more.usd > plain.usd) each[role] = round(more.usd - plain.usd);
  }
  return {
    by,
    each,
    max,
    unit: model.media === 'video' ? 'video' : model.media === 'image' ? 'image' : 'other',
    standard: plain?.request.seconds ?? null,
    resolution: plain?.request.resolution ?? null,
  };
}

/** Une entrée CLOUD de la table, pour un verbe, sous la forme d'un modèle du Studio (ToolCatalog.studio). */
function studioEntry(entry, verb, { route, model, provider, cloud }) {
  const use = entry.uses[verb],
    roles = {},
    off = {};
  for (const [role, spec] of Object.entries(TASKS[verb]?.roles ?? {})) {
    if (spec.hand) continue;
    const images = spec.media.includes('image'),
      count = images ? (use.roles?.[role] ?? 0) : 0;
    roles[role] = {
      count,
      media: ['image'],
      many: Boolean(spec.many),
      ...(count && use.needs?.includes(role) ? { required: true } : {}),
    };
    // (Ce qu'il ne prend pas d'autre, le Studio le dit d'après `count` : public/studio-cloud.mjs.)
    if (!images) off[role] = FROM_COMPUTER;
  }
  const seconds = model?.media === 'image' ? null : secondsOf(use.durations),
    formats = (use.formats ?? []).filter(id => FORMATS.some(format => format.id === id)),
    prices = route ? pricesOf(cloud, provider, model, verb, seconds, formats) : null,
    standard = prices?.standard ?? (seconds?.includes(5) ? 5 : (seconds?.[0] ?? null));
  // Pas proposable : sans compte qui le donne, sans prix publié avant (décision : grisé, sa raison).
  const unavailable = !entry.ready
    ? entry.reason || entry.priceLabel || 'Indisponible.'
    : !route
      ? `Aucun compte qui crée ne donne ${entry.name}.`
      : !prices
        ? `Le prix de ${entry.name} n’est pas publié avant la création : Moodix ne le propose pas.`
        : '';
  return {
    id: entry.id,
    name: entry.name,
    description: entry.description,
    media: entry.media,
    verb,
    ...(unavailable ? { unavailable } : {}),
    // Un LoRA n'est jamais d'un modèle CLOUD : une famille à lui seul.
    family: entry.id,
    does: '',
    for: '',
    styled: false,
    layout: false,
    direct: false,
    assistantSize: false,
    stages: false,
    seeded: false,
    roles,
    inputs: {},
    ...(use.apart?.length > 1 ? { exclusive: structuredClone(use.apart) } : {}),
    ...(seconds ? { lengths: { seconds, standard } } : {}),
    loras: [],
    settings: [],
    cloud: {
      where: 'CLOUD',
      account: route?.account ?? null,
      accountName: provider?.name ?? '',
      maker: entry.maker ?? '',
      formats,
      // La résolution qui part (720p quand il la fait), celle de son prix : montrée grisée dans le Studio.
      resolution: prices?.resolution ?? null,
      off,
      apart: structuredClone(use.apart ?? []),
      limits: [...(entry.limits ?? [])],
      realPeople: entry.realPeople ?? null,
      ...(prices ? { prices } : {}),
    },
  };
}

/**
 * Les modèles CLOUD du Studio, par verbe, et le modèle par défaut de chaque verbe quand l'utilisateur a choisi un
 * modèle CLOUD (Paramètres › Modèles, « Prendre par défaut ») : `{ tools: { verbe: [..] }, first: { verbe: id },
 * later }`. Null sans compte qui crée.
 */
export async function studioCloud({ cloud, choices }) {
  if (!cloud || !(await cloud.creating())) return null;
  const chosen = await choices.read(),
    models = await cloud.models(chosen, { wait: false }),
    later = Boolean(cloud.reading?.size),
    entries = cloudEntries(models, { added: chosen.added, offered: chosen.offered });
  await cloud.priceAll(entries);
  const providers = await loadProviders(),
    tools = {};
  for (const entry of entries) {
    const route = await cloud.routeFor(entry),
      model = route
        ? models.find(item => item.account === route.account && item.providerModel === route.providerModel)
        : null;
    for (const verb of Object.keys(entry.uses)) {
      if (!STUDIO_CLOUD_VERBS.includes(verb)) continue;
      (tools[verb] ??= []).push(
        studioEntry(entry, verb, { route, model, provider: providers.get(route?.account), cloud }),
      );
    }
  }
  // Le défaut d'un verbe, comme ModelDirector.firsts le lit pour un modèle local : l'usage sans entrée exigée.
  const first = {};
  for (const verb of Object.keys(tools)) {
    const usage = USAGES.find(item => item.verb === verb && !item.role && chosen.defaults[item.id]),
      id = usage ? chosen.defaults[usage.id] : null,
      found = tools[verb].find(item => item.id === id && !item.unavailable);
    if (found) first[verb] = found.id;
  }
  return { tools, first, later };
}

/**
 * Les outils du Studio avec ses modèles CLOUD : après ceux de cet ordinateur, sauf le défaut CLOUD d'un verbe, en tête
 * (celui que le Studio a en main à l'ouverture du mode). Sans rien de cloud : les outils tels quels.
 */
export function withCloud(tools, cloud) {
  if (!cloud) return tools;
  const merged = { ...tools };
  for (const [verb, list] of Object.entries(cloud.tools)) {
    const own = merged[verb] ?? [],
      lead = list.filter(item => item.id === cloud.first[verb]),
      rest = list.filter(item => item.id !== cloud.first[verb]);
    merged[verb] = [...lead, ...own, ...rest];
  }
  return merged;
}
