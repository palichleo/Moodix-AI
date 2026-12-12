import { open } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { freemem, totalmem } from 'node:os';
import { modelLayout } from './gguf-layout.mjs';
import { moePlacement } from './moe-placement.mjs';
import { smiId } from './gpu-devices.mjs';

/**
 * (0.6.530) What a local chat model needs beyond Moodix's usual way of running it, by the architecture its
 * GGUF declares (never by the name of its file). An architecture absent from the table changes nothing: the
 * same arguments for llama-server, the same request, to the byte (tests/llm-profiles.mjs holds both).
 */

/** The sampling the chat asks of every local model (server.mjs, chatPayload). */
export const CHAT_SAMPLING = Object.freeze({ temperature: 0.7, top_p: 0.95, top_k: 20 });

const MIB = 1024 ** 2,
  GIB = 1024 ** 3;

/**
 * The experts (the tensors `ffn_*_exps` of a mixture of experts) of the layers listed kept in the RAM, on
 * the processor: what does not fit on the card. Said by their names, as llama.cpp's --override-tensor takes
 * them.
 */
export function expertsOnProcessor(layers) {
  return ['--override-tensor', `blk\\.(${layers.join('|')})\\.ffn_.*_exps\\.=CPU`];
}

/**
 * Inkling 2 (architecture `inkling2_loop`): its layers from `loop.start` to `loop.end` (excluded) are passed
 * `loop.count` times for each token, the others once. Measured on an RTX 4070 SUPER 12 GB with Inkling 2 Mini
 * UD-Q4_K_M, 16.6 GB (30/11-01/12, F:\Programmation\essai-inkling\RAPPORT.md and lot-moodix\): the experts of
 * the layers passed once on the processor, those of the loop on the card, writes 31 to 35 words a second; all
 * the experts on the processor, 11 to 15 (and the card fills all the same: 6.9 GB of buffers to compute);
 * llama.cpp's own --fit, 15; --n-cpu-moe 12 or 14 go beyond the card.
 */
function inklingPlacement({ metadata, size }, { card, contextSize, projectorSize, gpuLayers }) {
  // Nothing on the card: nothing to place.
  if (!(gpuLayers > 0)) return { args: [], said: '' };
  const blocks = metadata['inkling2_loop.block_count'],
    start = metadata['inkling2_loop.loop.start'],
    end = metadata['inkling2_loop.loop.end'];
  const layers = (from, to) => Array.from({ length: Math.max(0, to - from) }, (_, index) => from + index);
  // The way that holds least on the card: the experts on the processor, and llama.cpp not bringing them to
  // the card to read a prompt (which takes 6.9 GB there): --no-op-offload. Measured on the 12 GB card only, at
  // 32 K with the projector: 4.0 GB on the card, 14 to 16 words a second, a prompt read at 45 (a long one
  // takes minutes). Not measured on a smaller card, nor without an NVIDIA card.
  const safest = {
    args: ['--override-tensor', '\\.ffn_.*_exps\\.=CPU', '--no-op-offload'],
    said: 'tous les experts sur le processeur (réglage prudent, non mesuré sur une petite carte)',
  };
  const loop = Number.isInteger(blocks) && Number.isInteger(start) && Number.isInteger(end);
  if (!loop || start < 1 || end <= start || end > blocks || blocks > 512) return safest;
  // Unknown card (no nvidia-smi, another maker): the prudent way.
  if (!card) return safest;
  // The whole model on the card when it holds it with room to spare. Estimated, not measured (no card that
  // large here): the file, the context at 32 KiB a token (+ 240 MiB, measured on Inkling 2 Mini), the
  // projector, and 2.5 GiB for the buffers, CUDA and the screen.
  const context = contextSize * 32 * 1024 + 240 * MIB;
  if (size + context + projectorSize + 2.5 * GIB <= card) return { args: [], said: '', whole: true };
  // A card of 12 GB (11.5 GiB and more).
  if (card >= 11.5 * GIB) {
    const outside = [...layers(0, start), ...layers(end, blocks)];
    // Measured: up to 32 K, the loop on the card (peak 11.0 to 11.5 GB; 11.8 with the projector).
    if (contextSize <= 32768)
      return { args: expertsOnProcessor(outside), said: `experts de ${outside.length} couches sur le processeur` };
    // Measured at 64 K with the projector (lot-moodix, 01/12, three runs): the loop kept on the card, the
    // context in 8 bits: peak 11.65 to 11.80 GB, 27 to 39 words a second, a prompt read at 530 to 600. The
    // context in 16 bits: peak 11.92 GB, 24 to 32. Two layers of the loop on the processor: peak 11.95 to
    // 11.96 GB, at the edge of the card, 22 to 31, a prompt read at 176 to 504.
    if (contextSize <= 65536)
      return {
        args: [...expertsOnProcessor(outside), '--cache-type-k', 'q8_0', '--cache-type-v', 'q8_0'],
        said: `experts de ${outside.length} couches sur le processeur, contexte en 8 bits`,
      };
    return safest;
  }
  return safest;
}

/**
 * The table: by architecture, the oldest build of llama.cpp that reads it (`minBuild`), where its weights go
 * (`placement`), what goes with a request when the reflection is cut (`quiet`), the sampling its authors
 * advise for the conversation (`sampling`, in place of CHAT_SAMPLING).
 */
const PROFILES = {
  inkling2_loop: {
    name: 'Inkling 2',
    minBuild: 12611,
    placement: inklingPlacement,
    // Its template reads `reasoning_effort` (none, minimal, low, medium, high, xhigh, max, or 0 to 0.99), never
    // `enable_thinking`; without it, 0.9. Reflection on: its own default, nothing sent. Off: none (it still
    // reflects a little, 300 to 1 100 characters measured).
    quiet: { reasoning_effort: 'none' },
    // Written in the model (general.sampling.*) and on its card.
    sampling: { temperature: 1.0, top_p: 1.0, top_k: 0, min_p: 0 },
  },
  // (0.6.630) Qwen4-35B-A3B and its kin: a mixture of experts with a table of n-grams read from the disk.
  qwen4exp: {
    name: 'Qwen4',
    // Measured with the b12977 only. The b12774 does not read its file (« unknown pre-tokenizer type: 'qwen4' »).
    minBuild: 12977,
    // Counted from the tensors of the file, the free memory of the card and the free RAM (lib/moe-placement.mjs).
    layout: true,
    placement: (_header, hardware, layout) => moePlacement(layout, hardware),
    // Its template reads `enable_thinking` as the chat sends it (false: « Reasoning effort is set to off »):
    // no word of its own. Its sampling: written in the model (general.sampling.*) and in the launch its
    // authors publish.
    sampling: { temperature: 1.0, top_p: 0.95, top_k: 20, min_p: 0 },
  },
};

/**
 * What the header of a GGUF says: its architecture and the numbers and words of its metadata, read in its
 * first megabytes (the tables of the tokenizer, after them, are not needed). null when it cannot be read.
 */
export async function modelHeader(path, { limit = 2 * MIB } = {}) {
  let handle;
  try {
    handle = await open(path, 'r');
    const size = (await handle.stat()).size;
    const buffer = Buffer.alloc(Math.min(size, limit));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return { ...readMetadata(buffer.subarray(0, bytesRead)), size };
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

function readMetadata(buffer) {
  let cursor = 0;
  const advance = length => {
    if (!Number.isSafeInteger(length) || length < 0 || cursor + length > buffer.length) throw new RangeError();
    const at = cursor;
    cursor += length;
    return at;
  };
  const u32 = () => buffer.readUInt32LE(advance(4));
  const u64 = () => {
    const value = Number(buffer.readBigUInt64LE(advance(8)));
    if (!Number.isSafeInteger(value)) throw new RangeError();
    return value;
  };
  const text = () => {
    const length = u64(),
      at = advance(length);
    return buffer.toString('utf8', at, at + length);
  };
  const widths = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
  const metadata = {};
  if (buffer.length < 24 || buffer.toString('latin1', 0, 4) !== 'GGUF') return { architecture: '', metadata };
  advance(4);
  if (u32() !== 3) return { architecture: '', metadata };
  u64();
  const pairs = u64();
  try {
    for (let index = 0; index < Math.min(pairs, 10000); index++) {
      const key = text(),
        type = u32();
      if (type === 8) metadata[key] = text();
      else if (type === 9) {
        const element = u32(),
          count = u64();
        if (widths[element]) advance(widths[element] * count);
        else if (element === 8) for (let item = 0; item < count; item++) text();
        else break;
      } else if (widths[type]) {
        const at = advance(widths[type]);
        if (type === 4) metadata[key] = buffer.readUInt32LE(at);
        else if (type === 5) metadata[key] = buffer.readInt32LE(at);
        else if (type === 10) metadata[key] = Number(buffer.readBigUInt64LE(at));
      } else break;
    }
  } catch (error) {
    // Cut at the end of what was read: what came before stays.
    if (!(error instanceof RangeError)) throw error;
  }
  const architecture = typeof metadata['general.architecture'] === 'string' ? metadata['general.architecture'] : '';
  return { architecture, metadata };
}

/**
 * (0.6.656) What the table says of an architecture, for the page of a LLM: its name, the oldest build of llama.cpp
 * that reads it (null: not known), and whether Moodix places its weights itself (`automatic`). null when the table
 * does not know it.
 */
export function architectureFacts(architecture) {
  if (!architecture || !Object.hasOwn(PROFILES, architecture)) return null;
  const profile = PROFILES[architecture];
  return { name: profile.name, minBuild: profile.minBuild ?? null, automatic: typeof profile.placement === 'function' };
}

/** The profile of the model at `path`, or null: an architecture the table does not know (most of them). */
export async function modelProfile(path) {
  const header = await modelHeader(path);
  const profile = header && Object.hasOwn(PROFILES, header.architecture) ? PROFILES[header.architecture] : null;
  if (!profile) return null;
  const found = { ...profile, architecture: header.architecture, header };
  // (0.6.630) The bytes of its tensors, for a profile that counts with them (every part of a model cut in
  // files); null when they cannot be read.
  if (profile.layout) found.layout = await modelLayout(path);
  return found;
}

/**
 * The arguments of llama-server for this profile on this card (`card`: its memory in bytes, null unknown).
 * (0.6.630) A profile that counts with the tensors of the model (`layout`) is given the card as { total, free }
 * (`cardFree`: what is free of it), the RAM (`ram`: { total, free }) and which launch this is (`attempt`: 1
 * and 2 after one that ran out of memory); it may answer more than arguments (lib/moe-placement.mjs).
 * (Cartes graphiques) `several`: the model sees several cards (Paramètres › Application › Cartes graphiques): llama.cpp
 * spreads it over them by its own fitting (`fit`), as for a card nobody could measure; Moodix counts for one card only.
 * `whole` in the answer: Moodix's count put all of the model on the card.
 */
export function placementArgs(
  profile,
  { card = null, cardFree = null, ram = null, contextSize, projectorSize = 0, gpuLayers, attempt = 0, several = false },
) {
  if (!profile?.placement) return { args: [], said: '' };
  if (several && gpuLayers > 0) {
    const left =
      'layout' in profile
        ? profile.layout?.tensors
          ? placementArgs(profile, { ram, contextSize, projectorSize, gpuLayers, attempt })
          : { args: [], said: '' }
        : { args: [], said: '', fit: true };
    return left.fit ? { ...left, said: 'placement laissé à llama.cpp (plusieurs cartes graphiques)' } : left;
  }
  if (!('layout' in profile))
    return profile.placement(profile.header, { card, contextSize, projectorSize, gpuLayers });
  // A file whose tensors cannot be read: launched as a model without a profile.
  if (!profile.layout?.tensors) return { args: [], said: '' };
  const hardware = {
    card: card ? { total: card, free: cardFree ?? card } : null,
    ram: ram ?? memoryState(),
    contextSize,
    projectorSize,
    gpuLayers,
    attempt,
  };
  return profile.placement(profile.header, hardware, profile.layout);
}

/** The RAM of this computer in bytes: all of it, and what is free (the files the system keeps count as free). */
export function memoryState() {
  return { total: totalmem(), free: freemem() };
}

/** Whether llama.cpp says the memory of the card or of the computer lacks for what it was asked. */
export function outOfMemory(logs) {
  return logs.some(line =>
    /out of memory|failed to allocate|unable to allocate|OutOfDeviceMemory|cudaMalloc failed|bad_alloc/i.test(line),
  );
}

/**
 * The build of llama.cpp that answered --version: "version: 6912 (a1b2c3d)", or "version: 1.1.0-dev (build
 * 12870, commit c2d2fc6a1)". null when it says none: the copy of Ollama ("version: 1"), a build of one's own
 * ("version: 0").
 */
export function engineBuild(output) {
  const text = String(output || '');
  const named = text.match(/\bversion:\s*\d+\.[\w.+-]*\s*\(\s*build\s+(\d+)/i);
  const plain = named ? null : text.match(/\bversion:\s*(\d+)\b(?!\.)/i);
  const build = Number((named ?? plain)?.[1]);
  return Number.isInteger(build) && build > 1 ? build : null;
}

const INSTALL = 'Paramètres › Application › Ordinateur et moteurs, « Installer » sur la ligne llama.cpp';

/** The refusal said before launching a build too old for this profile, or '' (a build that says no number). */
export function tooOldEngine(profile, versionOutput) {
  const build = engineBuild(versionOutput);
  if (!profile?.minBuild || build === null || build >= profile.minBuild) return '';
  return (
    `${profile.name} demande une version plus récente de llama.cpp (b${profile.minBuild} ou plus ; ` +
    `ce moteur est la b${build}). Installez-la : ${INSTALL}.`
  );
}

/**
 * What llama.cpp says when it does not know a model's architecture ("unknown model architecture:
 * 'inkling2_loop'"), said to the user: what to do. '' when its journal says nothing of the sort.
 */
export function unreadableModel(logs) {
  for (const line of [...logs].reverse()) {
    const found = /unknown (?:model )?architecture:?\s*'?([\w.-]+)'?/i.exec(line);
    if (found)
      return (
        `Ce moteur llama.cpp ne sait pas lire ce modèle (architecture « ${found[1]} »). ` +
        `Installez la version récente : ${INSTALL}.`
      );
    // (0.6.630) A build that knows the architecture but not the way its text is cut (the b12774 with Qwen4).
    const cut = /unknown pre-tokenizer type:?\s*'?([\w.-]+)'?/i.exec(line);
    if (cut)
      return (
        `Ce moteur llama.cpp ne sait pas lire ce modèle (découpage du texte « ${cut[1]} »). ` +
        `Installez la version récente : ${INSTALL}.`
      );
  }
  return '';
}

/**
 * A request for the local model as its profile wants it: `body` itself, untouched, without a profile. With
 * one: its word for a reflection cut, and its sampling in place of the conversation's (a request that asks a
 * sampling of its own, such as the prompts of the Studio, keeps it).
 */
export function localRequest(profile, body) {
  if (!profile || !body || typeof body !== 'object') return body;
  let result = body;
  const kwargs = body.chat_template_kwargs;
  if (profile.quiet && kwargs?.enable_thinking === false)
    result = { ...result, chat_template_kwargs: { ...kwargs, ...profile.quiet } };
  if (
    profile.sampling &&
    body.temperature === CHAT_SAMPLING.temperature &&
    body.top_p === CHAT_SAMPLING.top_p &&
    body.top_k === CHAT_SAMPLING.top_k
  )
    result = { ...result, ...profile.sampling };
  return result;
}

/**
 * The memory of the graphics card in bytes, the largest when there are several (llama.cpp's main one is
 * not always the first nvidia-smi lists); null without an NVIDIA card that answers in 8 s.
 */
export function cardMemory({ run = execFile } = {}) {
  return cardState({ run }).then(state => state?.total ?? null);
}

/**
 * (0.6.630) The same card with what is free and taken of it: { total, free, used } in bytes; null without an
 * NVIDIA card that answers in 8 s. (Cartes graphiques) `card`: that card (its identifier, lib/system-live.mjs), not
 * the largest.
 */
export function cardState({ run = execFile, card = null } = {}) {
  return new Promise(done => {
    try {
      run(
        'nvidia-smi',
        [
          '--query-gpu=memory.total,memory.free,memory.used',
          '--format=csv,noheader,nounits',
          // (Cartes graphiques) The card a llama-server is given, when it is given one of several.
          ...(card ? ['--id=' + smiId(card)] : []),
        ],
        { timeout: 8000, windowsHide: true },
        (error, stdout) => {
          if (error) return done(null);
          const cards = String(stdout)
            .split(/\r?\n/)
            .map(line => line.split(',').map(value => Number(value.trim())))
            .filter(([total]) => Number.isFinite(total) && total > 0)
            .sort((a, b) => b[0] - a[0]);
          if (!cards.length) return done(null);
          const [total, free, used] = cards[0];
          done({
            total: total * MIB,
            // An answer with the size alone: the card counted as free.
            free: (Number.isFinite(free) ? free : total) * MIB,
            used: (Number.isFinite(used) ? used : 0) * MIB,
          });
        },
      );
    } catch {
      done(null);
    }
  });
}
