/**
 * Paramètres › Application › Cartes graphiques (claude_design/cartes-graphiques, maquette V3 and Léo's prompt of
 * 11/12): three lines, Génération · LLM · Dictée, each a row of choices of the same size: Automatique, one per
 * card detected, « Les deux » (« Toutes » past two cards), Processeur. What cannot be chosen is greyed with its reason
 * in its bubble, never hidden; what Moodix takes by itself, in Automatique, is marked by a discreet ground. (Léo, 12/12:
 * « Quand on n'a qu'une seule carte graphique, ça n'a aucun sens. On l'affiche pas du tout. ») « Les deux » is not
 * there at all with fewer than two cards detected.
 *
 * This module is the reckoning alone, without the page (graphics-cards-ui.mjs draws it): the cards named, the choices
 * kept (the server reads them with the same function, /api/preferences), what Automatique takes, what is greyed and
 * why, and whether the generation and the local LLM share a card.
 *
 * The server runs each engine where `placement` says (moodix-machine/affectation.rs): the same reckoning as the page, so that
 * what the page shows in Automatique is what the engines do. « Où il tourne » of the LLM in use still says how much of
 * it goes on its card, « Où » of the dictation where it runs in Automatique: the block says which card.
 */

export const ROWS = Object.freeze(['generation', 'llm', 'dictation']);
export const ROW_NAMES = Object.freeze({ generation: 'Génération', llm: 'LLM', dictation: 'Dictée' });
/** The values of a choice besides a card (whose value is its identifier). */
export const AUTO = 'auto',
  ALL = 'all',
  CPU = 'cpu';
/**
 * The generation engine is PyTorch built for CUDA 13 (runner/pyproject.toml, cu130), which no longer serves the cards
 * before Turing (compute capability 7.5, the GeForce RTX 20): the same limit moodix-machine/detection.rs keeps for the CUDA 13
 * builds of llama.cpp. Those cards still take llama.cpp (its CUDA 12 builds): the LLM and the dictation.
 */
export const GENERATION_CAPABILITY = 7.5;
const GIB = 1024 ** 3;
// A card identifier as nvidia-smi gives it (GPU-…), or its place when it gives none (pci:…, index:…).
const CARD_ID = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,79}$/;

export const REASONS = Object.freeze({
  noCard: 'Aucune carte graphique n’est détectée.',
  oneCard: 'Une seule carte graphique est détectée.',
  oneForGeneration: 'Une seule de vos cartes sert à la génération.',
  // The engine of the generation does not split a model over several cards yet: each creation runs on one.
  generationAll: 'Une création ne tourne encore que sur une carte à la fois.',
  generationCpu: 'Les modèles d’image et de vidéo ont besoin d’une carte graphique.',
  generationCard: 'Le moteur de génération ne prend pas cette carte en charge : il lui faut une RTX 20 ou plus récente.',
  dictationAll: 'La dictée tient sur une seule carte : la répartir ne l’accélère pas.',
  dictationCard: 'La dictée n’a pas de llama.cpp fait pour une carte graphique.',
  missing: 'Cette carte n’est plus détectée. En attendant, Moodix fait comme en Automatique.',
  cloud: 'Moodix AI passe par un LLM cloud : aucune carte ne lui sert. Votre choix est gardé pour le retour à un LLM local.',
  address:
    'Moodix AI passe par un serveur à une adresse, qui choisit lui-même où il tourne. Votre choix est gardé pour le retour à un LLM local.',
  generationCloud:
    'Vos créations passent par défaut par des modèles cloud, qui ne prennent aucune carte : aucune ne leur est réservée. Ce réglage vaut pour un modèle de cet ordinateur choisi pour une création.',
});

/**
 * (Léo, 11/12: « les modèles cloud de génération sont aussi possibles ») Where the generation runs by default, from the
 * table of the usages (GET /api/capabilities, moodix-agent/directeur.rs): 'cloud' when no usage takes a model of this
 * computer by default, or when no model of this computer is ready; else 'local'. Not read yet (null): 'local', as
 * before. There is no single model of generation: each creation takes its own, local and cloud side by side.
 */
export function generationPlace(table) {
  const usages = Array.isArray(table?.usages) ? table.usages : null,
    models = Array.isArray(table?.models) ? table.models : [];
  if (!usages?.length) return 'local';
  const where = id => models.find(model => model?.id === id)?.where,
    localDefault = usages.some(usage => usage?.default?.id && where(usage.default.id) === 'local'),
    localReady = models.some(model => model?.where === 'local' && model.ready === true);
  return localDefault && localReady ? 'local' : 'cloud';
}
/** The bubble of the segment Moodix takes by itself. */
export const AUTO_TIP = 'Ce que Moodix prend en Automatique.';
/** The same on the line of the generation, when a picture is made on another card than a video (`besideCard`). */
const BIG_TIP = 'En Automatique : les vidéos et les objets 3D, et tout le reste quand Moodix AI est arrêté.',
  BESIDE_TIP = 'En Automatique : les images et les sons quand Moodix AI est ouvert. Il continue de répondre.';

/** « NVIDIA GeForce RTX 4070 SUPER » → « RTX 4070 SUPER »: the maker and the range said by the rest of Moodix. */
export function shortCardName(name) {
  return (
    String(name || '')
      .replace(/^\s*NVIDIA\s+/i, '')
      .replace(/^GeForce\s+/i, '')
      .replace(/\s+/g, ' ')
      .trim() || 'Carte graphique'
  );
}
/** « 24 Go »: the memory of a card, rounded as the line of the engines says it (1 Go = 1024³ bytes). */
export function cardSize(bytes) {
  const value = Number(bytes);
  return Number.isFinite(value) && value > 0 ? `${Math.max(1, Math.round(value / GIB))} Go` : '';
}

/**
 * The cards as the server reads them (moodix-machine/direct.rs: { id, name, memory, computeCap }), in its order, named
 * for the page: their short name, and #1, #2… after the name of identical cards, in that same order (the order of
 * nvidia-smi, that of their slots: stable while they stay in place). Their identifier is never their name.
 */
export function namedCards(gpus) {
  const list = (Array.isArray(gpus) ? gpus : []).filter(card => card && CARD_ID.test(String(card.id || '')));
  const short = list.map(card => shortCardName(card.name)),
    count = name => short.filter(other => other === name).length,
    seen = {};
  return list.map((card, index) => {
    const name = short[index],
      number = count(name) > 1 ? ` #${(seen[name] = (seen[name] ?? 0) + 1)}` : '',
      capability = Number(card.computeCap);
    return {
      id: String(card.id),
      name: name + number,
      memory: Number(card.memory) > 0 ? Number(card.memory) : 0,
      size: cardSize(card.memory),
      computeCap: Number.isFinite(capability) && capability > 0 ? capability : null,
    };
  });
}

/**
 * The choices kept (preferences.json, `gpus`), whatever was written: each line Automatique, the processor, every
 * card, or one card by its identifier; and the name and the memory of the cards chosen, so that a card no longer
 * there is still named where it stays chosen. Nothing else is kept.
 */
export function gpuChoices(value) {
  const given = value && typeof value === 'object' && !Array.isArray(value) ? value : {},
    known = given.cards && typeof given.cards === 'object' && !Array.isArray(given.cards) ? given.cards : {},
    result = { generation: AUTO, llm: AUTO, dictation: AUTO, cards: {} };
  for (const row of ROWS) {
    const choice = String(given[row] ?? AUTO);
    result[row] = [AUTO, ALL, CPU].includes(choice) || CARD_ID.test(choice) ? choice : AUTO;
  }
  for (const row of ROWS) {
    const id = result[row];
    if ([AUTO, ALL, CPU].includes(id) || id in result.cards) continue;
    const card = known[id] && typeof known[id] === 'object' ? known[id] : {},
      memory = Number(card.memory);
    result.cards[id] = {
      name: typeof card.name === 'string' && card.name.trim() ? card.name.trim().slice(0, 80) : 'Carte graphique',
      memory: Number.isFinite(memory) && memory > 0 ? memory : 0,
    };
  }
  return result;
}

/** Whether `card` can serve `row`, else why not. */
function cardReason(row, card, context) {
  if (card.missing) return REASONS.missing;
  if (row === 'generation' && card.computeCap !== null && card.computeCap < GENERATION_CAPABILITY)
    return REASONS.generationCard;
  if (row === 'dictation' && context.dictation?.card && context.dictation.card.available === false)
    return context.dictation.card.reason || REASONS.dictationCard;
  return '';
}
/** The cards detected that can serve `row`. */
const usableCards = (row, context) => context.cards.filter(card => !cardReason(row, card, context));
const ids = cards => cards.map(card => card.id);
const bySize = (a, b) => a.memory - b.memory;

/** The largest card that can generate, or undefined. */
const largestFor = context => [...usableCards('generation', context)].sort((a, b) => b.memory - a.memory)[0];

/**
 * What Moodix takes by itself for each line, as card identifiers or `cpu` (none for the LLM that runs elsewhere):
 * - the generation: the largest card that can generate, alone, wherever the LLM runs (its engine does not split a
 *   model over several cards yet). (23/12) Each creation chooses again when it starts: a picture or a sound goes on a
 *   card the open LLM does not use (`besideCard`), so that it stays open (moodix-machine/affectation/creation.rs).
 * - the LLM in use runs here on a card (its « Où il tourne » not on the processor): the fewest cards other than the
 *   generation's that are enough for it, the smallest ones; else the fewest of them all; else every card (llama.cpp
 *   spreads it over them). The server reckons which groups are enough (`enough`, `cards` of /api/models); unknown: the
 *   smallest. Never a figure in gigabytes written here.
 * - the LLM in the cloud, behind a server at an address, or on the processor: no card stays kept for it.
 * - the generation in the cloud by default (generationPlace): no card is kept for it (a creation made here all the
 *   same takes the largest: `placement`); the LLM takes every card (Léo, 11/12: « il prend les 2, sauf s'il en a
 *   besoin que d'une »), or the fewest that are enough, the largest ones.
 * - one card: it, for both.
 * - the dictation: where « Où » of its page puts it; on a card, one alone, the one the LLM does not keep it from: the
 *   LLM's own when it runs here on a card (the smallest of them when it has several), else the smallest.
 * - no card that can generate: the processor (the models that run there).
 * Every line in Automatique here; with choices made by hand, `automaticWith`.
 */
export function automatic(context) {
  const generation = automaticGeneration(context),
    llm = automaticLlm(context, generation);
  return { generation, llm, dictation: automaticDictation(context, llm) };
}

/**
 * What each line takes in Automatique with the choices `choices`: a line follows what the lines before it really take,
 * chosen by hand or not. The LLM is placed against the generation in effect, the dictation follows the LLM in effect;
 * the generation comes first (the largest card that can generate, even with the LLM put on it by hand). The server
 * reckons the same (moodix-machine, `placement`).
 */
function automaticWith(context, choices, cardsOf) {
  const generation = automaticGeneration(context),
    llm = automaticLlm(context, inEffect('generation', choices, context, generation, cardsOf));
  return { generation, llm, dictation: automaticDictation(context, inEffect('llm', choices, context, llm, cardsOf)) };
}

/** The generation in Automatique: the largest card that can generate, the processor without one, none in the cloud. */
function automaticGeneration(context) {
  const generationCards = usableCards('generation', context),
    generationHere = (context.generation?.place ?? 'local') === 'local';
  return !generationHere ? [] : !generationCards.length ? [CPU] : [largestFor(context).id];
}

/**
 * The card of a picture or a sound in Automatique, when the LLM open here uses the largest one: the largest of the
 * others that can generate. Null when there is none, or when the generation has a card chosen by hand. The server also
 * looks at the size of the model and at what is free then (moodix-machine/affectation/creation.rs).
 */
function besideCard(context, choices, cardsOf, generation, llm) {
  const byHand = choices.generation !== AUTO && !choiceReason('generation', choices.generation, context, cardsOf);
  if (byHand || (context.llm?.place ?? 'local') !== 'local' || !generation.some(id => llm.includes(id))) return null;
  const free = usableCards('generation', context).filter(card => !llm.includes(card.id));
  return free.sort((a, b) => b.memory - a.memory)[0] ?? null;
}

/** The LLM in Automatique, against the generation in effect (`generation`: none when it runs in the cloud by default). */
function automaticLlm(context, generation) {
  const llmCards = usableCards('llm', context),
    llm = context.llm ?? {},
    llmHere = (llm.place ?? 'local') === 'local',
    llmOnCard = llmHere && Number(llm.gpuLayers ?? 999) !== 0 && llmCards.length > 0,
    generationHere = generation.length > 0;
  let llmTaken = [];
  if (!llmHere) llmTaken = [];
  else if (!llmOnCard) llmTaken = [CPU];
  else if (llmCards.length === 1) llmTaken = ids(llmCards);
  else {
    const others = generationHere ? llmCards.filter(card => !generation.includes(card.id)) : [],
      here = group => group.every(id => context.cards.some(card => card.id === id)),
      // Reckoned for other cards than those shown: nothing is known.
      enough = llm.enough?.length && !llm.enough.some(here) ? null : llm.enough;
    llmTaken = fewestCards(enough, others, generationHere) ?? fewestCards(enough, llmCards, generationHere) ?? ids(llmCards);
  }
  return llmTaken;
}

/**
 * The fewest of `cards` that are enough for the LLM (`enough`: the groups that are): one card answers faster than two.
 * Between groups of as many cards, the smallest ones, or the largest when no generation is made here. Undefined: no
 * group is known to be enough.
 */
function fewestCards(enough, cards, generationHere) {
  if (!Array.isArray(enough)) return generationHere && cards.length ? [[...cards].sort(bySize)[0].id] : undefined;
  const total = group => group.reduce((sum, card) => sum + card.memory, 0),
    groups = enough
      .map(group => cards.filter(card => group.includes(card.id)))
      .filter((group, index) => group.length && group.length === enough[index].length);
  groups.sort((a, b) => a.length - b.length || (total(a) - total(b)) * (generationHere ? 1 : -1));
  return groups.length ? ids(groups[0]) : undefined;
}

/** The dictation in Automatique: « Où » in Automatique too, where it is now (the processor when it rests); on a card, the smallest of those of the LLM in effect (`llm`), else the smallest. */
function automaticDictation(context, llm) {
  const dictationCards = usableCards('dictation', context),
    now = context.dictation?.now;
  if (context.dictation?.place === 'auto') {
    const card = dictationCards.find(card => card.id === now) ?? (now && dictationCards.length === 1 ? dictationCards[0] : null);
    return [card?.id ?? CPU];
  }
  if (context.dictation?.place !== 'gpu' || !dictationCards.length) return [CPU];
  const smallest = list => [...list].sort(bySize)[0],
    withLlm = dictationCards.filter(card => llm.includes(card.id));
  return [smallest(withLlm.length ? withLlm : dictationCards).id];
}

/**
 * Where each engine runs now, line by line, as card identifiers, `cpu`, or nothing (the LLM that runs elsewhere): the
 * choice of the line when it can be taken, else Automatique. The server runs the engines with it (moodix-machine/affectation.rs),
 * the page shows the same. One thing more than the page marks: the generation in the cloud by default keeps no card
 * in Automatique, and a creation made here all the same takes the largest that can generate.
 */
export function placement(context, choices = gpuChoices()) {
  const given = { cards: [], ...context },
    kept = gpuChoices(choices),
    cardsOf = withMissing(given, kept),
    auto = automaticWith(given, kept, cardsOf),
    result = Object.fromEntries(ROWS.map(row => [row, inEffect(row, kept, given, auto[row], cardsOf)]));
  if (!result.generation.length) result.generation = [largestFor(given)?.id ?? CPU];
  return result;
}

/** Why the choice `value` of `row` cannot be taken, or ''. */
function choiceReason(row, value, context, cardsOf) {
  const place = context.llm?.place ?? 'local';
  if (row === 'llm' && place !== 'local') return place === 'cloud' ? REASONS.cloud : REASONS.address;
  if (value === AUTO) return '';
  if (value === CPU) return row === 'generation' && usableCards('generation', context).length ? REASONS.generationCpu : '';
  if (value === ALL) {
    if (row === 'dictation') return REASONS.dictationAll;
    if (!context.cards.length) return REASONS.noCard;
    if (context.cards.length === 1) return REASONS.oneCard;
    if (usableCards(row, context).length < 2) return REASONS.oneForGeneration;
    return row === 'generation' ? REASONS.generationAll : '';
  }
  const card = cardsOf.find(item => item.id === value);
  return card ? cardReason(row, card, context) : REASONS.missing;
}

/**
 * The resources a line uses with the choices `choices`: its choice when it can be taken, else `auto`, what it takes in
 * Automatique.
 */
function inEffect(row, choices, context, auto, cardsOf) {
  const value = choices[row];
  if (value === AUTO || choiceReason(row, value, context, cardsOf)) return auto;
  if (value === CPU) return [CPU];
  if (value === ALL) return ids(usableCards(row, context));
  return [value];
}

/**
 * The cards the generation and the local LLM both use, by their names (none when the LLM is not here): the reason of
 * the discreet sign of sharing (the prompt, §6), and of its bubble.
 */
export function sharedCards(context, choices = gpuChoices()) {
  if ((context.llm?.place ?? 'local') !== 'local') return [];
  const cardsOf = withMissing(context, choices),
    auto = automaticWith(context, choices, cardsOf),
    generation = inEffect('generation', choices, context, auto.generation, cardsOf),
    llm = inEffect('llm', choices, context, auto.llm, cardsOf);
  return context.cards.filter(card => generation.includes(card.id) && llm.includes(card.id)).map(card => card.name);
}
/** The bubble of the sign of sharing; `beside`: the card where the pictures are made without stopping it. */
export function shareTip(names, beside = '') {
  const said = names.length > 1 ? `les cartes ${names.slice(0, -1).join(', ')} et ${names.at(-1)}` : `la ${names[0]}`;
  if (beside)
    return `La génération et le LLM partagent ${said}. Pendant une vidéo ou un objet 3D, Moodix AI s’arrête, puis revient. Les images se font sur la ${beside} : il reste ouvert.`;
  return `La génération et le LLM partagent ${said}. Pendant une création sur cet ordinateur, Moodix AI s’arrête, puis revient une fois la création finie.`;
}

/** The cards detected, then those chosen on a line that are no longer there (named as they were). */
function withMissing(context, choices) {
  const missing = [];
  for (const row of ROWS) {
    const id = choices[row];
    if ([AUTO, ALL, CPU].includes(id) || context.cards.some(card => card.id === id) || missing.some(card => card.id === id))
      continue;
    const kept = choices.cards?.[id] ?? {};
    missing.push({ id, name: kept.name || 'Carte graphique', memory: Number(kept.memory) || 0, size: '', computeCap: null, missing: true });
  }
  return [...context.cards, ...missing];
}

/**
 * What the block shows, line by line: its name, its segments (value, label, the small line of a card, whether it is
 * chosen, whether Moodix takes it in Automatique, why it cannot be chosen) and the sign beside its name, if any
 * (`shared`: the generation and the LLM on one card; `cloud`, `address`: the LLM runs elsewhere; `cloud` on the line
 * of the generation: its models by default are cloud ones, its choices stay in reach). Every line has the same
 * segments in the same order, whatever can be chosen on it. (Léo, 12/12) « Les deux » only with two cards detected
 * or more: with one, or none, it is on no line, and a choice « all » kept from before shows Automatique chosen, which
 * stands in for it (placement does the same: the server runs it as Automatique).
 *
 * `context`: { cards: namedCards(…), llm: { place: 'local' | 'cloud' | 'address', gpuLayers, enough },
 * dictation: { place: 'auto' | 'cpu' | 'gpu', now, card: { available, reason } }, generation: { place: generationPlace(…) } }.
 */
export function blockModel(context, choices = gpuChoices()) {
  const given = { cards: [], ...context },
    kept = gpuChoices(choices),
    cardsOf = withMissing(given, kept),
    auto = automaticWith(given, kept, cardsOf),
    shared = sharedCards(given, kept),
    beside = besideCard(given, kept, cardsOf, auto.generation, inEffect('llm', kept, given, auto.llm, cardsOf)),
    place = given.llm?.place ?? 'local',
    allName = given.cards.length > 2 ? 'Toutes' : 'Les deux',
    several = given.cards.length > 1;
  return ROWS.map(row => {
    const value = kept[row],
      // « all » kept, one card or none: no segment says it, Automatique is the one chosen.
      chosen = value === ALL && !several ? AUTO : value,
      // Automatique is shown when it is chosen, or stands in for a choice that cannot be taken now (a card gone).
      autoShown = place !== 'local' && row === 'llm' ? false : value === AUTO || Boolean(choiceReason(row, value, given, cardsOf)),
      taken = auto[row],
      usable = ids(usableCards(row, given)),
      // Every card that can serve the line, two at least: « Les deux » / « Toutes » says it, not each card.
      whole = row !== 'dictation' && taken.length > 1 && usable.length > 1 && usable.every(id => taken.includes(id)),
      // (23/12) The generation takes one card or the other, a creation at a time: both are marked, each says for what.
      others = row === 'generation' && beside ? [beside.id] : [],
      marked = segment => autoShown && (segment === ALL ? whole : !whole && (taken.includes(segment) || others.includes(segment))),
      segments = [
        { value: AUTO, label: 'Automatique' },
        ...cardsOf.map(card => ({ value: card.id, label: card.name, sub: card.missing ? 'non détectée' : card.size, card: true })),
        ...(several ? [{ value: ALL, label: allName }] : []),
        { value: CPU, label: 'Processeur' },
      ].map(segment => ({
        ...segment,
        sub: segment.sub ?? '',
        card: Boolean(segment.card),
        checked: segment.value === chosen,
        auto: marked(segment.value),
        autoTip: !others.length ? AUTO_TIP : others.includes(segment.value) ? BESIDE_TIP : BIG_TIP,
        reason: choiceReason(row, segment.value, given, cardsOf),
      }));
    const note =
      row === 'generation'
        ? (given.generation?.place ?? 'local') === 'local'
          ? null
          : { kind: 'cloud', tip: REASONS.generationCloud }
        : row !== 'llm'
        ? null
        : place !== 'local'
          ? { kind: place, tip: place === 'cloud' ? REASONS.cloud : REASONS.address }
          : shared.length
            ? { kind: 'shared', tip: shareTip(shared, beside?.name) }
            : null;
    return { id: row, name: ROW_NAMES[row], segments, note };
  });
}
