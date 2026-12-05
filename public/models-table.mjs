/**
 * (0.6.680) Paramètres › Modèles, the table of what Moodix knows how to do (maquette du 05/12, planche « Modèles »):
 * a row a usage, its model PAR DÉFAUT and the others (AUSSI), each a chip that opens the page of its model. The rows
 * and the models come from the server (`GET /api/capabilities`, lib/model-table.mjs: runner/families and
 * lib/tasks.json), never from a list written here; what a model of this computer lacks or is doing (a download, a
 * card it cannot run on) from the lines of /api/generation (`models`, models-page.mjs). Nothing here draws: the words,
 * the states and the refusals, for public/models-ui.mjs to put on the page.
 *
 * One entry of the server is one model as Moodix runs it (a workflow, or a model of an account). It is named as the
 * page « Modèles » named it before: the name of its line (« MiniMax H3 », not « MiniMax H3 Omni »), with what it
 * makes when its line holds several (« Real-ESRGAN · Vidéos »).
 */
import { lineOf, sizeText } from './models-page.mjs';
import { kindOf } from './model-sections.mjs';
import { ASKED, CHOICE_NAMES, SETTING_NAMES, VALUE_NAMES } from './setting-names.mjs';

/** The icon of each usage in the sprite of index.html (#i-…). */
export const USAGE_ICONS = Object.freeze({
  image: 'image',
  image_edit: 'edit',
  video: 'video',
  animate: 'act-animate',
  extend: 'act-extend',
  replace: 'swap',
  camera: 'camera',
  music: 'sound',
  sound: 'wave',
  object: 'cube',
  upscale: 'act-upscale',
  interpolate: 'act-interpolate',
});

/** The line of the page « Modèles » that holds a model (`models` of /api/generation), or null (a cloud model). */
export const lineHolding = (id, lines) =>
  (lines ?? []).find(line => (line.workflows ?? []).some(item => item.id === id)) ?? null;

/** The name of a model on this page: its line's, and what it makes when its line holds several. */
export function nameOf(entry, lines) {
  if (!entry) return '';
  const line = entry.where === 'local' ? lineHolding(entry.id, lines) : null;
  if (!line) return entry.name;
  return (line.workflows?.length ?? 0) > 1 ? `${line.name} · ${kindOf({ mediaType: entry.media })}` : line.name;
}

/**
 * The name on its chip: the model, without the usage its line was named after (« Changer la caméra (LTX 2.5) » is
 * « LTX 2.5 » in the row « Changer la caméra »; its whole name is said under the pointer and on its page).
 */
export function chipNameOf(name) {
  const within = /^(.+?) \(([^()]+)\)$/.exec(name);
  return within ? within[2] : name;
}

/**
 * What a model of this computer is doing or lacks, as its line of the page said it (models-page.mjs, lineOf), for its
 * own workflow alone: { state, note, bytes }. A cloud model is always 'ready'.
 */
export function stateOf(entry, { lines, workflows, downloads } = {}) {
  if (!entry) return { state: 'ready', note: '', bytes: 0 };
  // (0.6.683) A model of an account: ready, or greyed with its reason (no price published before: never proposed).
  if (entry.where !== 'local')
    return entry.ready === false
      ? { state: 'unavailable', note: entry.reason || 'Indisponible.', bytes: 0 }
      : { state: 'ready', note: '', bytes: 0 };
  const line = lineHolding(entry.id, lines);
  if (!line) return { state: entry.ready ? 'ready' : 'problem', note: entry.reason || '', bytes: 0 };
  const own = { ...line, workflows: line.workflows.filter(item => item.id === entry.id) },
    shown = lineOf(own, workflows, downloads);
  // « off » (not offered to Moodix AI) is a switch, not a state of its files: those decide.
  if (shown.state === 'off') {
    const record = (workflows ?? []).find(item => item.id === entry.id);
    return record?.ready === false
      ? { state: record.unavailableKind === 'hardware' ? 'unavailable' : 'problem', note: entry.reason, bytes: 0 }
      : { state: 'ready', note: '', bytes: 0 };
  }
  return { state: shown.state, note: shown.note, bytes: shown.bytes };
}

/** Why a model's chip is greyed (the bubble says it), or '': not offered to Moodix AI, or this computer cannot. */
export function heldOf(entry, usage, state) {
  if (state.state === 'unavailable') return state.note || 'Indisponible sur cet ordinateur.';
  // (A usage of the Studio alone, Moodix AI never makes it: its switch says nothing there.)
  if (!usage?.hand && entry.offered === false) return 'Pas proposé à Moodix AI : il reste dans le Studio.';
  return '';
}

/**
 * The chip of a model in a row: { id, name (its whole name), short (on the chip), where, state, bytes, held,
 * isDefault, explicit, price, title }. `usage`: the row of the server.
 */
export function chipOf(entry, usage, context) {
  const state = stateOf(entry, context),
    name = nameOf(entry, context?.lines),
    isDefault = usage.default?.id === entry.id,
    explicit = isDefault && usage.default.explicit === true,
    held = heldOf(entry, usage, state),
    said = [];
  if (chipNameOf(name) !== name) said.push(name);
  // (A model of an account: its price, and the account it goes through, the first of its routes.)
  if (entry.where === 'cloud')
    said.push(
      ['Cloud', entry.priceFrom != null ? entry.priceLabel : '', accountNames(entry)].filter(Boolean).join(' · '),
    );
  if (isDefault) said.push(explicit ? 'Par défaut · choisi par vous' : 'Par défaut · choix de Moodix');
  if (held) said.push(held);
  else if (state.state === 'download') said.push('À télécharger · ' + sizeText(state.bytes));
  else if (state.state === 'downloading') said.push('Téléchargement en cours');
  else if (state.note && ['problem', 'waiting'].includes(state.state)) said.push(state.note);
  return {
    id: entry.id,
    name,
    short: chipNameOf(name),
    where: entry.where,
    state: state.state,
    bytes: state.bytes,
    held,
    isDefault,
    explicit,
    price: entry.where === 'cloud' ? (entry.priceFrom != null ? entry.priceLabel || '' : 'prix inconnu') : '',
    title: said.join(' · ') || name,
  };
}

/**
 * The rows of the table, in the order of the server: { id, label, icon, hand, off, chips: { default, also } }. A
 * usage no model makes here is off (« Aucun modèle ne le fait ici. »), with no chip. A default the server lost (a
 * model since removed) is said on the row (`lost`).
 */
export function rowsOf(capabilities, context = {}) {
  const models = new Map((capabilities?.models ?? []).map(entry => [entry.id, entry]));
  return (capabilities?.usages ?? []).map(usage => {
    const first = usage.default?.id ? models.get(usage.default.id) : null,
      also = (usage.also ?? []).map(id => models.get(id)).filter(Boolean);
    return {
      id: usage.id,
      label: usage.label,
      icon: USAGE_ICONS[usage.id] ?? 'grid',
      hand: usage.hand === true,
      off: usage.off || (!first && !also.length ? 'Aucun modèle ne le fait ici.' : ''),
      only: onlyHere(first, also, context),
      lost: usage.default?.lost ? true : false,
      chips: {
        default: first ? chipOf(first, usage, context) : null,
        also: also.map(entry => chipOf(entry, usage, context)),
      },
    };
  });
}

/** The accounts a cloud model goes through, by name (« OpenRouter », « OpenRouter ou Runware »). */
export const ACCOUNT_NAMES = Object.freeze({ openrouter: 'OpenRouter', runware: 'Runware' });
export function accountNames(entry) {
  const names = [...new Set((entry?.routes ?? []).map(route => ACCOUNT_NAMES[route.account] ?? route.account))];
  return names.join(' ou ');
}

/**
 * (0.6.683, « les trois personnes ») A usage whose every model is one this computer cannot run, and that no model of an
 * account makes: off, with why (« Local seulement »). Its chips stay, greyed: nothing is hidden for a reason of
 * hardware.
 */
function onlyHere(first, also, context) {
  const all = [first, ...also].filter(Boolean);
  if (!all.length || all.some(entry => entry.where !== 'local')) return '';
  const states = all.map(entry => stateOf(entry, context));
  if (!states.every(state => state.state === 'unavailable')) return '';
  return 'Local seulement : ' + (states[0].note || 'aucun modèle de cet ordinateur ne le fait.');
}

/**
 * Why a model cannot be the default of a usage (a chip dropped on its cell, « Prendre par défaut »), or '' when it can.
 * Refused with its reason: a model that does not do it, one this computer cannot run, one not offered to Moodix AI
 * (the chat would take a model the user withheld from it; a usage of the Studio alone is not asked of Moodix AI).
 */
export function dropRefusal(capabilities, modelId, usageId, context = {}) {
  const usage = (capabilities?.usages ?? []).find(item => item.id === usageId),
    entry = (capabilities?.models ?? []).find(item => item.id === modelId);
  if (!usage || !entry) return 'Ce modèle n’est plus là.';
  const name = nameOf(entry, context.lines);
  if (!(entry.usages ?? []).includes(usageId)) return `${name} ne sait pas : ${usage.label.toLowerCase()}.`;
  const state = stateOf(entry, context);
  if (state.state === 'unavailable') return state.note || `${name} ne tourne pas sur cet ordinateur.`;
  if (!usage.hand && entry.offered === false)
    return `${name} n’est pas proposé à Moodix AI : allumez-le dans sa page d’abord.`;
  return '';
}

/** What a model takes and refuses for a verb, in a sentence (`said` of the server), for a bubble. */
export function saidSentence(said) {
  if (!said) return '';
  const list = items => (items.length > 1 ? items.slice(0, -1).join(', ') + ' et ' + items.at(-1) : items[0]);
  return [
    said.takes?.length ? 'Prend ' + list(said.takes) + '.' : 'Seulement depuis un texte.',
    said.refuses?.length ? 'Ne prend pas ' + list(said.refuses) + '.' : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * « Pour quoi », in the page of a model: each of its usages, whether it is their default (and who chose it), else the
 * model taken today, and what it takes there (the bubble). { id, label, verb, hand, isDefault, explicit, today,
 * refusal, said }.
 */
export function purposesOf(capabilities, entry, context = {}) {
  const models = new Map((capabilities?.models ?? []).map(item => [item.id, item]));
  return (capabilities?.usages ?? [])
    .filter(usage => (entry?.usages ?? []).includes(usage.id))
    .map(usage => {
      const isDefault = usage.default?.id === entry.id,
        today = isDefault ? '' : nameOf(models.get(usage.default?.id), context.lines);
      return {
        id: usage.id,
        label: usage.label,
        verb: usage.verb,
        hand: usage.hand === true,
        isDefault,
        explicit: isDefault && usage.default.explicit === true,
        today,
        refusal: isDefault ? '' : dropRefusal(capabilities, entry.id, usage.id, context),
        said: saidSentence(entry.said?.[usage.verb]),
      };
    });
}

/** A value as the summary writes it: « 8 », « 0,7 », « Brouillon », « 2048 px ». */
function valueText(name, value) {
  if (VALUE_NAMES[name]?.[value] !== undefined) return VALUE_NAMES[name][value];
  if (CHOICE_NAMES[value]) return CHOICE_NAMES[value];
  return typeof value === 'number' ? String(value).replace('.', ',') : String(value);
}

/**
 * « Ses réglages de départ » on one line (planche « Krea 2 »: « Étapes 8 · Guidage 1 · Aucun LoRA »): the first
 * settings of the model that are figures or choices, at most `most`, then its LoRA when it takes some. A setting is
 * what the user alone changes (setting-names.mjs, ASKED: never the prompt, the size, the length); a value its
 * versions (draft, final) replace is that of the final one. `family`: its manifest (`families` of /api/generation).
 */
export function settingsSummary(record, family, most = 3) {
  if (!record) return '';
  const said = [],
    profiled = name =>
      Object.values(record.profiles ?? {}).some(profile => Object.hasOwn(profile?.parameters ?? {}, name));
  // (The figures that say most first, as the maquette: « Étapes 8 · Guidage 1 ».)
  const FIRST = ['steps', 'cfg', 'guidance_scale', 'shift'],
    order = Object.entries(record.parameters ?? {}).sort(
      ([a], [b]) => (FIRST.indexOf(a) + 1 || 99) - (FIRST.indexOf(b) + 1 || 99),
    );
  for (const [name, policy] of order) {
    if (said.length >= most) break;
    if (ASKED.has(name) || family?.parameters?.[name]?.unused) continue;
    // A value its versions replace: that of its final version (« Vidéo finale »), the one a creation keeps.
    const value = profiled(name)
      ? record.profiles?.final?.parameters?.[name]
      : policy?.policy === 'fixed'
        ? policy.value
        : policy?.default;
    if (typeof value !== 'number' && !(typeof value === 'string' && value && CHOICE_NAMES[value])) continue;
    said.push(`${SETTING_NAMES[name] ?? name} ${valueText(name, value)}`);
  }
  if ((family?.loras?.max ?? 0) > 0) {
    // The LoRA the user added (a LoRA Moodix ships with the model names its file).
    const own = (record.loras ?? []).filter(lora => !lora.file).length;
    said.push(own ? `${own} LoRA` : 'Aucun LoRA');
  }
  return said.join(' · ');
}

/**
 * The files of a model on its page: « 4 fichiers trouvés » and what they are (« modèle · encodeur de texte · VAE ·
 * tokenizer »), or how many are missing. `offer`: what Moodix would download of it (its missing files), when it
 * knows. { total, found, names, label }.
 */
export function filesOf(record, family, offer) {
  const roles = Object.entries(record?.components ?? {})
      .filter(([, policy]) => policy && (policy.asset || policy.file))
      .map(([role]) => role),
    missing = new Set((offer?.files ?? []).map(file => file.role)),
    named = role => {
      const label = family?.components?.[role]?.label ?? SETTING_NAMES[role] ?? role;
      return label.replace(/\s*\(.*\)$/, '').toLowerCase();
    };
  const total = roles.length,
    found = record?.ready === false && !offer ? null : roles.filter(role => !missing.has(role)).length;
  const label =
    found === null
      ? `${total} ${total > 1 ? 'fichiers' : 'fichier'}`
      : found === total
        ? `${total} ${total > 1 ? 'fichiers trouvés' : 'fichier trouvé'}`
        : `${found} sur ${total} trouvés`;
  return { total, found, names: [...new Set(roles.map(named))], label };
}

/**
 * The licence line of a model (decision of 05/12, B.8 b): the name of its licence (several: those with conditions
 * first, « et 2 autres »), « Lire » its text, and the sentence of its limits under the pointer. Nothing is withheld
 * for a licence. `licenses`: those of its files ({ name, url, limits, restricted }), or none known.
 */
export function licenseOf(licenses) {
  const list = [...(licenses ?? [])].sort((a, b) => Number(b.restricted) - Number(a.restricted)),
    names = [...new Set(list.map(item => item.name))];
  if (!names.length) return null;
  const first = list[0],
    // (Several licences: each limit says whose it is.)
    limits = [
      ...new Set(
        list.filter(item => item.limits).map(item => (names.length > 1 ? `${item.name} : ` : '') + item.limits),
      ),
    ];
  return {
    name: names.length > 1 ? `${names[0]} et ${names.length - 1} autre${names.length > 2 ? 's' : ''}` : names[0],
    url: first.url || '',
    limits: limits.join(' '),
    restricted: list.some(item => item.restricted),
    all: names,
  };
}
