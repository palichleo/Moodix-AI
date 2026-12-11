/**
 * Paramètres › Application › Cartes graphiques (claude_design/cartes-graphiques, maquette V3 and Léo's prompt of
 * 11/12): three lines, Génération · LLM · Dictée, each a row of choices of the same size: Automatique, one per
 * card detected, « Les deux » (« Toutes » past two cards), Processeur. What cannot be chosen is greyed with its reason
 * in its bubble, never hidden; what Moodix takes by itself, in Automatique, is marked by a discreet ground.
 *
 * This module is the reckoning alone, without the page (graphics-cards-ui.mjs draws it): the cards named, the choices
 * kept (the server reads them with the same function, /api/preferences), what Automatique takes, what is greyed and
 * why, and whether the generation and the local LLM share a card.
 *
 * (First step, the interface alone: no engine reads these choices yet. Automatique shows the rules of the prompt
 * (§5) where they are new, and what Moodix does today where the settings of before decide it: « Où il tourne » of
 * the LLM in use, « Où » of the dictation.)
 */

export const ROWS = Object.freeze(['generation', 'llm', 'dictation']);
export const ROW_NAMES = Object.freeze({ generation: 'Génération', llm: 'LLM', dictation: 'Dictée' });
/** The values of a choice besides a card (whose value is its identifier). */
export const AUTO = 'auto',
  ALL = 'all',
  CPU = 'cpu';
/**
 * The generation engine is PyTorch built for CUDA 13 (runner/pyproject.toml, cu130), which no longer serves the cards
 * before Turing (compute capability 7.5, the GeForce RTX 20): the same limit lib/llama-builds.mjs keeps for the CUDA 13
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
 * table of the usages (GET /api/capabilities, lib/model-director.mjs): 'cloud' when no usage takes a model of this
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
 * The cards as the server reads them (lib/system-live.mjs: { id, name, memory, computeCap }), in its order, named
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

/**
 * What Moodix takes by itself for each line, as card identifiers or `cpu` (none for the LLM that runs elsewhere):
 * - the LLM in use runs here on a card (its « Où il tourne » not on the processor): the largest card that can generate
 *   goes to the generation, the smallest other one that holds the LLM goes to it; one that holds it nowhere alone
 *   takes the card of the generation if that one holds it, else every card (llama.cpp spreads it over them). The size
 *   of the LLM (`need`, its files in bytes) is unknown: the smallest. Never a figure in gigabytes written here.
 * - the LLM in the cloud, behind a server at an address, or on the processor: every card that can generate goes to
 *   the generation, none stays kept for it.
 * - the generation in the cloud by default (generationPlace): no card is kept for it; the LLM takes every card
 *   (Léo, 11/12: « il prend les 2, sauf s'il en a besoin que d'une »), or the largest alone when its files are known
 *   to fit on it.
 * - one card: it, for both.
 * - the dictation: as today (« Où » of its page): the processor, or the cards llama.cpp sees, without a choice of one
 *   (no --device given: it spreads over all of them).
 * - no card that can generate: the processor (the models that run there).
 */
export function automatic(context) {
  const generationCards = usableCards('generation', context),
    llmCards = usableCards('llm', context),
    dictationCards = usableCards('dictation', context),
    llm = context.llm ?? {},
    llmHere = (llm.place ?? 'local') === 'local',
    llmOnCard = llmHere && Number(llm.gpuLayers ?? 999) !== 0 && llmCards.length > 0,
    generationHere = (context.generation?.place ?? 'local') === 'local',
    largest = [...generationCards].sort((a, b) => b.memory - a.memory)[0];
  let generation = !generationHere ? [] : !generationCards.length ? [CPU] : !llmOnCard ? ids(generationCards) : [largest.id];
  let llmTaken = [];
  if (!llmHere) llmTaken = [];
  else if (!llmOnCard) llmTaken = [CPU];
  else if (llmCards.length === 1) llmTaken = ids(llmCards);
  else if (!generationHere) {
    const need = Number(llm.need) || 0,
      biggest = [...llmCards].sort((a, b) => b.memory - a.memory)[0];
    llmTaken = need && need <= biggest.memory ? [biggest.id] : ids(llmCards);
  } else {
    const need = Number(llm.need) || 0,
      holds = card => !need || card.memory >= need,
      others = llmCards.filter(card => !generation.includes(card.id)).sort(bySize),
      found = others.find(holds) ?? [...llmCards].sort(bySize).find(holds);
    llmTaken = found ? [found.id] : ids(llmCards);
  }
  const dictationOnCard = context.dictation?.place === 'gpu' && dictationCards.length > 0;
  return { generation, llm: llmTaken, dictation: dictationOnCard ? ids(dictationCards) : [CPU] };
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
    return usableCards(row, context).length < 2 ? REASONS.oneForGeneration : '';
  }
  const card = cardsOf.find(item => item.id === value);
  return card ? cardReason(row, card, context) : REASONS.missing;
}

/** The resources a line uses with the choices `choices`: its choice when it can be taken, else Automatique. */
function inEffect(row, choices, context, auto, cardsOf) {
  const value = choices[row];
  if (value === AUTO || choiceReason(row, value, context, cardsOf)) return auto[row];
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
    auto = automatic(context),
    generation = inEffect('generation', choices, context, auto, cardsOf),
    llm = inEffect('llm', choices, context, auto, cardsOf);
  return context.cards.filter(card => generation.includes(card.id) && llm.includes(card.id)).map(card => card.name);
}
/** The bubble of the sign of sharing. */
export function shareTip(names) {
  const said = names.length > 1 ? `les cartes ${names.slice(0, -1).join(', ')} et ${names.at(-1)}` : `la ${names[0]}`;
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
 * segments in the same order, whatever can be chosen on it.
 *
 * `context`: { cards: namedCards(…), llm: { place: 'local' | 'cloud' | 'address', gpuLayers, need },
 * dictation: { place: 'cpu' | 'gpu', card: { available, reason } }, generation: { place: generationPlace(…) } }.
 */
export function blockModel(context, choices = gpuChoices()) {
  const given = { cards: [], ...context },
    kept = gpuChoices(choices),
    cardsOf = withMissing(given, kept),
    auto = automatic(given),
    shared = sharedCards(given, kept),
    place = given.llm?.place ?? 'local',
    allName = given.cards.length > 2 ? 'Toutes' : 'Les deux';
  return ROWS.map(row => {
    const value = kept[row],
      // Automatique is shown when it is chosen, or stands in for a choice that cannot be taken now (a card gone).
      autoShown = place !== 'local' && row === 'llm' ? false : value === AUTO || Boolean(choiceReason(row, value, given, cardsOf)),
      taken = auto[row],
      usable = ids(usableCards(row, given)),
      // Every card that can serve the line, two at least: « Les deux » / « Toutes » says it, not each card.
      whole = row !== 'dictation' && taken.length > 1 && usable.length > 1 && usable.every(id => taken.includes(id)),
      marked = segment => autoShown && (segment === ALL ? whole : !whole && taken.includes(segment)),
      segments = [
        { value: AUTO, label: 'Automatique' },
        ...cardsOf.map(card => ({ value: card.id, label: card.name, sub: card.missing ? 'non détectée' : card.size, card: true })),
        { value: ALL, label: allName },
        { value: CPU, label: 'Processeur' },
      ].map(segment => ({
        ...segment,
        sub: segment.sub ?? '',
        card: Boolean(segment.card),
        checked: segment.value === value,
        auto: marked(segment.value),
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
            ? { kind: 'shared', tip: shareTip(shared) }
            : null;
    return { id: row, name: ROW_NAMES[row], segments, note };
  });
}
