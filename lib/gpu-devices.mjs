/**
 * Paramètres › Application › Cartes graphiques, in the engines: which cards each process of Moodix is given.
 *
 * Where each engine runs is decided by public/graphics-cards.mjs (`placement`), the reckoning the page shows: here it
 * becomes what a process is launched with. A card is known by the identifier lib/system-live.mjs reads (its UUID, as
 * nvidia-smi says it), and a process sees its cards by CUDA_VISIBLE_DEVICES, which takes those UUIDs on every system
 * (CUDA Programming Guide, « CUDA Environment Variables »: « UUID strings should follow the same format as given by
 * nvidia-smi »). A card without a UUID (a driver too old to say it) is given by its place in the order of nvidia-smi,
 * with CUDA_DEVICE_ORDER=PCI_BUS_ID: the default order of CUDA (FASTEST_FIRST) is not that of nvidia-smi.
 *
 * A computer with one card (or none) is given nothing: the same arguments and the same environment as before the
 * block existed, to the byte. So is a process that sees every card anyway, and a computer whose user set
 * CUDA_VISIBLE_DEVICES himself (his choice stays).
 */
import { AUTO, CPU, generationPlace, gpuChoices, namedCards, placement } from '../public/graphics-cards.mjs';

/** The identifier of a card as nvidia-smi takes it after --id: its UUID, its place on the bus, or its index. */
export function smiId(id) {
  const text = String(id ?? '');
  if (text.startsWith('pci:')) return text.slice(4);
  if (text.startsWith('index:')) return text.slice(6);
  return text;
}

/**
 * The variables that give a CUDA process the cards `chosen` (identifiers, `cards` as namedCards gives them, in the order
 * of nvidia-smi): {} when it would see what it sees without them.
 */
export function cudaEnvironment(chosen, cards, environment = process.env) {
  const list = Array.isArray(chosen) ? chosen.filter(id => id !== CPU) : [];
  if (cards.length < 2 || !list.length || environment.CUDA_VISIBLE_DEVICES !== undefined) return {};
  const picked = cards.filter(card => list.includes(card.id));
  if (!picked.length || picked.length === cards.length) return {};
  if (picked.every(card => /^GPU-[0-9a-f-]+$/i.test(card.id)))
    return { CUDA_VISIBLE_DEVICES: picked.map(card => card.id).join(',') };
  return { CUDA_DEVICE_ORDER: 'PCI_BUS_ID', CUDA_VISIBLE_DEVICES: picked.map(card => cards.indexOf(card)).join(',') };
}

/**
 * Whether a llama-server reads CUDA_VISIBLE_DEVICES: an official build of CUDA (its folder `b13010-cuda-13.4`), or the
 * copy of Ollama given its CUDA library; false for an official build of another kind (Vulkan, processor, ROCm), whose
 * cards are left as they were; null when it cannot be told (a build of the user's), which is given them: a build that
 * is not CUDA does not read them.
 */
export function cudaBuild(enginePath, env = {}) {
  const kind = /(?:^|[\\/])b\d+-([^\\/]+)[\\/]/i.exec(String(enginePath ?? ''))?.[1];
  if (kind) return /^cuda/i.test(kind);
  if (/ggml-cuda/i.test(String(env.GGML_BACKEND_PATH ?? ''))) return true;
  return null;
}

/**
 * What a process of llama.cpp is launched with for the resources `taken` (a line of `placement`): null when it runs
 * elsewhere (a LLM of a service); `cpu`: no layer on a card; `cards`: those it sees (their identifiers); `env`: the
 * variables that say them; `card`: the card whose memory its placement counts with (null: as before, the largest of
 * the computer, which is the only one when there is one); `several`: it sees several cards, llama.cpp spreads it.
 */
export function engineDevices(taken, cards, environment = process.env) {
  if (!Array.isArray(taken) || !taken.length) return null;
  if (taken[0] === CPU) return { cpu: true, cards: [], env: {}, card: null, several: false };
  const known = taken.filter(id => cards.some(card => card.id === id)),
    own = environment.CUDA_VISIBLE_DEVICES !== undefined;
  return {
    cpu: false,
    cards: known,
    env: cudaEnvironment(known, cards, environment),
    card: cards.length > 1 && known.length === 1 && !own ? known[0] : null,
    several: known.length > 1 && !own,
  };
}

/** Whether two lists of cards have none in common (both known, neither empty nor the processor). */
export function apart(one, other) {
  const cards = list => (Array.isArray(list) ? list.filter(id => id && id !== CPU) : []);
  const a = cards(one),
    b = cards(other);
  return a.length > 0 && b.length > 0 && !a.some(id => b.includes(id));
}

/**
 * The server's side of the block: the cards read once (`readCards`, lib/system-live.mjs), what decides Automatique as
 * the page reads it (`llm`: { place, gpuLayers, need }; `dictation`: { place }; `generationTable`: the table of the
 * usages, asked only when it decides something, with two cards or more), the choices kept (`choices`).
 */
export class GpuPlanner {
  constructor({
    readCards = async () => [],
    choices = () => gpuChoices(),
    llm = async () => ({ place: 'local', gpuLayers: 999, need: 0 }),
    dictation = async () => ({ place: 'cpu' }),
    generationTable = async () => null,
    environment = process.env,
  } = {}) {
    Object.assign(this, { readCards, choices, llm, dictation, generationTable, environment });
    this.read = null;
    // The last reckoning (plan), for what asks without waiting: null before the first.
    this.last = null;
  }
  /** The cards, read once a session (a card does not come or go while the computer runs). */
  cards() {
    return (this.read ??= Promise.resolve()
      .then(() => this.readCards())
      .then(gpus => namedCards(gpus))
      .catch(() => []));
  }
  /** { cards, choices, placement } now. */
  async plan() {
    const cards = await this.cards(),
      choices = gpuChoices(this.choices()),
      [llm, dictation] = await Promise.all([this.llm(), this.dictation()]);
    // The place of the generation by default changes only what the LLM takes in Automatique, on two cards or more.
    const generation =
      cards.length > 1 && choices.llm === AUTO && llm?.place === 'local'
        ? { place: generationPlace(await this.generationTable().catch(() => null)) }
        : { place: 'local' };
    // The dictation is said able to take a card: without a llama.cpp made for one, it runs on the processor by itself.
    const context = { cards, llm, dictation: { ...dictation, card: { available: true } }, generation };
    return (this.last = { cards, choices, placement: placement(context, choices) });
  }
  /** What the engine of `row` ('generation', 'llm', 'dictation') is launched with: engineDevices of its line. */
  async devices(row) {
    const { cards, choices, placement: taken } = await this.plan(),
      devices = engineDevices(taken[row], cards, this.environment);
    // The processor in Automatique (no NVIDIA card read, « Où il tourne » on the processor): the engine's own settings
    // decide, as before (a Mac, a card of another maker run their LLM there). « Processeur » chosen by hand comes first.
    if (devices?.cpu && choices[row] !== CPU) return null;
    return devices;
  }
  /**
   * The variables of the engine of the generation, and the card it sees (null when it is given none: one card, or the
   * user's own variable). One card always: the engine does not split a model over several yet.
   */
  async generation() {
    const { cards, placement: taken } = await this.plan(),
      env = cudaEnvironment(taken.generation, cards, this.environment);
    return { env, card: Object.keys(env).length ? taken.generation[0] : null };
  }
  /**
   * Where the dictation runs by the block: 'cpu' or 'gpu' when it is chosen there by hand and can be taken, null in
   * Automatique (its own « Où » decides, as before), and for a card chosen that is gone.
   */
  async dictationPlace() {
    const { choices, placement: taken } = await this.plan(),
      chosen = choices.dictation;
    if (chosen === AUTO) return null;
    if (chosen === CPU) return taken.dictation[0] === CPU ? 'cpu' : null;
    return taken.dictation[0] === chosen ? 'gpu' : null;
  }
}
