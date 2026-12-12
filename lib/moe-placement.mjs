/**
 * (0.6.630) Where a model of the architecture `qwen4exp` goes on a computer, counted from the bytes of its
 * tensors (lib/gguf-layout.mjs), the free memory of the graphics card and the free RAM: nothing here is set
 * for one computer. Such a model is a mixture of experts (256 by layer, 8 used for a token) with a table of
 * n-grams (`per_layer_token_embd`, 13 GiB in Q4_K_M) read from the disk row by row, never loaded.
 *
 * Measured on 5/12 with Qwen4-35B-A3B Q4_K_M (36 GB) on llama.cpp b12977, an RTX 4070 SUPER 12 GB, 32 GB of
 * RAM, an i5-14600KF (claude_design/qwen4exp/RAPPORT.md):
 * - everything asked of the card, as Moodix did: 23 GiB for 12, 13 of them in the memory the driver lends
 *   from the RAM; loaded in 75 s, 8 words a second, the RAM empty;
 * - the experts of 29 layers on the processor (`--n-cpu-moe 29`): 57 words a second;
 * - llama.cpp's own fitting (`--fit`): 52 to 54;
 * - every expert on the processor: 44 to 45, with 5 GiB taken on the card;
 * - every expert on the processor and a cache of 5 000 MiB of them on the card (`--moe-cache-mib`): 62 to
 *   75; with a cache of 2 000 MiB: 39 to 49, no better than without;
 * - the processor alone: 18 to 20, the RAM full;
 * - the head that guesses the next tokens (`--spec-type draft-mtp`, in the file): 24 to 48, slower: left off.
 * The estimates of the memory (the context, the buffers) are those of llama.cpp for this architecture
 * (`llama-fit-params --fit-print on`), found again within 1 % by the count below.
 */

const MIB = 1024 ** 2,
  GIB = 1024 ** 3;
/** The bytes of one value of the context kept, by its type (llama.cpp: a block of 32 values and its scale). */
const KV_BYTES = { f16: 2, q8_0: 34 / 32, q4_0: 18 / 32 };
const KV_TYPES = ['f16', 'q8_0', 'q4_0'];
/** What the engine takes on the card beside the model (its runtime); measured from 100 to 210 MiB with CUDA. */
const RUNTIME = 256 * MIB;
/** The smallest context this placement goes down to before leaving the card. */
const SMALLEST_CONTEXT = 8192;

const sum = values => values.reduce((total, value) => total + value, 0);
const mib = bytes => Math.round(bytes / MIB).toLocaleString('fr-FR');

/**
 * The parts of the model, in bytes, from its layout: the experts of each layer the engine computes, the table
 * read from the disk, what stays on the processor whatever the card, what goes on the card first. null when
 * the layout does not say them (no layers, no experts).
 */
export function moeParts(layout) {
  const arch = layout?.architecture,
    metadata = layout?.metadata ?? {},
    number = key => (Number.isInteger(metadata[`${arch}.${key}`]) ? metadata[`${arch}.${key}`] : 0),
    blocks = number('block_count'),
    // The last blocks guess the tokens to come (MTP): the engine leaves them aside unless asked.
    layers = blocks - number('nextn_predict_layers');
  if (!layout?.tensors?.size || layers < 1 || layers > 1024) return null;
  const experts = Array.from({ length: layers }, () => 0);
  let table = 0,
    tokens = 0,
    aside = 0,
    base = 0,
    attention = 0;
  for (const [name, bytes] of layout.tensors) {
    const layer = /^blk\.(\d+)\./.exec(name)?.[1];
    if (layer !== undefined && Number(layer) >= layers) aside += bytes;
    else if (layer !== undefined && /\.ffn_.*_exps\./.test(name)) experts[Number(layer)] += bytes;
    else if (name.startsWith('per_layer_token_embd.')) table += bytes;
    else if (name.startsWith('token_embd.')) tokens += bytes;
    else {
      base += bytes;
      if (layer !== undefined && /\.attn_k\.weight$/.test(name)) attention++;
    }
  }
  if (!sum(experts)) return null;
  const heads = number('attention.head_count_kv') || 1,
    key = number('attention.key_length'),
    value = number('attention.value_length') || key;
  return {
    layers,
    experts,
    table,
    tokens,
    aside,
    base,
    // A token kept: its keys and values in each layer of attention, and the key of its indexer (as wide as one
    // head's). The other layers keep one state, whatever the length of the conversation.
    values: attention * (heads * (key + value) + key),
    state: (layers - attention) * number('ssm.inner_size') * number('ssm.state_size') * 4,
    width: number('embedding_length'),
  };
}

/** The bytes of a context of `tokens` kept in `type`. */
export function contextBytes(parts, tokens, type) {
  return Math.round(tokens * parts.values * KV_BYTES[type]) + parts.state;
}

/**
 * The buffers llama.cpp computes in (batches of 512 tokens): 509 MiB at 8 K, 525 at 64 K, 580 at 262 K for a
 * model 2 048 wide, and 491 more beyond 131 K when the context is not kept in 16 bits.
 */
export function computeBytes(parts, tokens, type) {
  const wide = (parts.width || 2048) / 2048;
  return Math.round(wide * 507 * MIB + tokens * 293 + (type !== 'f16' && tokens > 131072 ? 512 * MIB : 0));
}

/** The projector on the card: its file and the buffer it sees an image in (248 MiB measured). */
const projectorBytes = size => (size ? size + 256 * MIB : 0);

/** The type the context is kept in: 16 bits while it takes less than a fifth of `room`, then 8, then 4. */
function contextType(parts, tokens, room, from = 0) {
  for (const type of KV_TYPES.slice(from)) if (contextBytes(parts, tokens, type) <= room / 5) return type;
  return 'q4_0';
}

const gigabytes = bytes => Math.max(1, Math.round(bytes / GIB));
const slow = missing =>
  'Ce modèle risque d’être lent sur cet ordinateur : ' +
  `il lui manque environ ${gigabytes(missing)} Go de mémoire vive.`;

/**
 * The placement: { args, said, notice, expected, contextSize, gpuLayers, fit }.
 * - `card`: { total, free } in bytes, null when it is not known; `ram`: { total, free }.
 * - `attempt`: 0, then 1 and 2 after a launch that ran out of memory: half of the experts' room on the card,
 *   then none.
 * - `expected`: the bytes it should take on the card (the progress of the loading); `notice`: what the user is
 *   told when the model will be slow here; `fit`: left to llama.cpp's own fitting (a card not measured).
 */
export function moePlacement(layout, { card, ram, contextSize, projectorSize = 0, gpuLayers, attempt = 0 }) {
  const parts = moeParts(layout);
  // The table is read from the disk, whatever llama.cpp's own threshold.
  const always = ['--lazy-mode', 'on'];
  if (!parts) return { args: [], said: '' };
  const experts = sum(parts.experts),
    reserve = ram ? Math.max(2 * GIB, ram.total / 10) : 0,
    hostFree = ram ? ram.free - reserve : Infinity;
  const kept = type => (type === 'f16' ? [] : ['--cache-type-k', type, '--cache-type-v', type]);
  const bits = { f16: '16 bits', q8_0: '8 bits', q4_0: '4 bits' };
  // What is left of the RAM for the conversations kept beside the one in progress (8 GiB by default).
  const promptCache = host => {
    const left = hostFree - host;
    if (!(left < 8 * GIB)) return [];
    return ['--cache-ram', String(Math.max(1024, Math.floor(left / MIB / 256) * 256))];
  };

  // The processor alone: everything in the RAM but the table.
  if (!(gpuLayers > 0)) {
    const type = contextType(parts, contextSize, ram ? ram.total : Infinity),
      host = experts + parts.base + parts.tokens + projectorSize + contextBytes(parts, contextSize, type);
    const alone = 'Ce modèle sera lent sur cet ordinateur : il tourne sur le processeur seul';
    return {
      args: [...always, ...kept(type), ...promptCache(host)],
      said: `sur le processeur seul, contexte en ${bits[type]}`,
      notice:
        host > hostFree
          ? `${alone}, et il lui manque environ ${gigabytes(host - hostFree)} Go de mémoire vive.`
          : `${alone}.`,
    };
  }
  // A card nobody could measure (no nvidia-smi): llama.cpp fits the model itself to what it sees free.
  if (!card?.total || !Number.isFinite(card.free))
    return { args: always, said: 'placement laissé à llama.cpp (mémoire de la carte inconnue)', fit: true };

  const margin = Math.max(512 * MIB, card.total / 20),
    budget = card.free - margin - RUNTIME,
    share = attempt <= 0 ? 1 : attempt === 1 ? 0.5 : 0;
  let best = null;
  // From the type the context fits in, to more compact ones while the RAM lacks for the experts left on it.
  for (let from = KV_TYPES.indexOf(contextType(parts, contextSize, card.total)); from < KV_TYPES.length; from++) {
    let tokens = contextSize,
      type = contextType(parts, tokens, card.total, from);
    const fixed = () => parts.base + contextBytes(parts, tokens, type) + computeBytes(parts, tokens, type);
    // A card too small for the context asked: the context is halved, down to 8 K.
    while (fixed() > budget && tokens > SMALLEST_CONTEXT) {
      tokens = Math.max(SMALLEST_CONTEXT, Math.floor(tokens / 2 / 1024) * 1024);
      type = 'q4_0';
    }
    // Too small for the model itself: the processor alone.
    if (fixed() > budget)
      return { ...moePlacement(layout, { ram, contextSize, projectorSize, gpuLayers: 0 }), gpuLayers: 0 };
    const projector = projectorBytes(projectorSize),
      // The projector on the card while the experts keep more of it than it takes.
      seen = projector > 0 && attempt < 2 && budget - fixed() - projector >= projector,
      left = Math.max(0, (budget - fixed() - (seen ? projector : 0)) * share),
      other = parts.tokens + (seen ? 0 : projectorSize);
    const plan = { tokens, type, seen, onCard: fixed() + (seen ? projector : 0) + RUNTIME };
    if (left >= experts) Object.assign(plan, { way: 'card', host: other, onCard: plan.onCard + experts });
    else if (experts + other <= hostFree && left >= experts / 5) {
      // The RAM holds every expert: all of them on the processor, the most used cached on the card.
      const cache = Math.floor(left / MIB);
      Object.assign(plan, { way: 'cache', cache, host: experts + other, onCard: plan.onCard + cache * MIB });
    } else {
      // The last layers on the card, as many as fit whole; the first ones on the processor.
      let onProcessor = parts.layers,
        taken = 0;
      while (onProcessor > 0 && taken + parts.experts[onProcessor - 1] <= left) taken += parts.experts[--onProcessor];
      Object.assign(plan, { way: 'layers', onProcessor, host: experts - taken + other, onCard: plan.onCard + taken });
    }
    plan.missing = Math.max(0, plan.host - hostFree);
    if (!best || plan.missing < best.missing) best = plan;
    if (!plan.missing || tokens !== contextSize) break;
  }
  const { way, tokens, type, seen } = best,
    args = [...always, ...kept(type)];
  let said;
  if (way === 'card') said = 'tout le modèle sur la carte';
  else if (way === 'cache') {
    args.push('--cpu-moe', '--moe-cache-mib', String(best.cache));
    said = `experts sur le processeur, les plus utilisés gardés sur la carte (${mib(best.cache * MIB)} Mio)`;
  } else if (best.onProcessor >= parts.layers) {
    args.push('--cpu-moe');
    said = 'tous les experts sur le processeur';
  } else {
    args.push('--n-cpu-moe', String(best.onProcessor));
    said = `experts de ${best.onProcessor} couches sur ${parts.layers} sur le processeur`;
  }
  if (projectorSize && !seen) args.push('--no-mmproj-offload');
  args.push(...promptCache(best.host));
  const reduced = tokens === contextSize ? '' : `réduit à ${tokens.toLocaleString('fr-FR')} tokens `;
  said += `, contexte ${reduced}en ${bits[type]}`;
  if (projectorSize) said += seen ? ', projecteur sur la carte' : ', projecteur sur le processeur';
  if (attempt > 0) said += ' (nouvel essai après un manque de mémoire)';
  return {
    args,
    said,
    notice: best.missing ? slow(best.missing) : '',
    expected: best.onCard,
    ...(tokens === contextSize ? {} : { contextSize: tokens }),
    // (Cartes graphiques) All of it on the card: nothing of its weights in the RAM a creation would need.
    ...(way === 'card' ? { whole: true } : {}),
  };
}
