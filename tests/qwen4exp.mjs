import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { Engine } from '../lib/engine.mjs';
import { ChatModel } from '../lib/chat-model.mjs';
import { modelLayout, shardPaths } from '../lib/gguf-layout.mjs';
import { computeBytes, contextBytes, moeParts, moePlacement } from '../lib/moe-placement.mjs';
import {
  CHAT_SAMPLING,
  cardState,
  localRequest,
  modelProfile,
  outOfMemory,
  placementArgs,
  tooOldEngine,
  unreadableModel,
} from '../lib/llm-profiles.mjs';

// (0.6.630) The architecture `qwen4exp` (Qwen4-35B-A3B): its placement counted from the tensors of the file, the
// free memory of the card and the free RAM, for any computer; a model cut in several files; a launch that runs
// out of memory tried again; how far the loading is. The files here have the header of the real model
// (Q4_K_M, 36 GB: the same tensors by their sizes) and no weights.

const MIB = 1024 ** 2,
  GIB = 1024 ** 3;
const u32 = value => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
};
const u64 = value => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(value));
  return bytes;
};
const words = value => Buffer.concat([u64(Buffer.byteLength(value)), Buffer.from(value)]);
/** A GGUF with its metadata and its table of tensors ([name, bytes]), without their weights. */
function gguf(pairs, tensors = []) {
  const parts = [Buffer.from('GGUF'), u32(3), u64(tensors.length + 1), u64(pairs.length)];
  for (const [key, value] of pairs) {
    parts.push(words(key));
    if (typeof value === 'string') parts.push(u32(8), words(value));
    else if (typeof value === 'boolean') parts.push(u32(7), Buffer.from([value ? 1 : 0]));
    else if (Array.isArray(value)) parts.push(u32(9), u32(8), u64(value.length), Buffer.concat(value.map(words)));
    else parts.push(u32(4), u32(value));
  }
  let offset = 0;
  // A last tensor of nothing: the bytes of each one before it are read up to the next.
  for (const [name, bytes] of [...tensors, ['end.marker', 0]]) {
    parts.push(words(name), u32(1), u64(1), u32(0), u64(offset));
    offset += bytes;
  }
  return Buffer.concat([...parts, Buffer.alloc(64)]);
}

// Qwen4-35B-A3B Q4_K_M as its file says it: 41 blocks, the last one for the tokens to come; the experts that
// go down in Q6_K in some layers; attention in one layer out of four.
const WIDE = '11111001001001001001001001001001001111111';
const META = [
  ['general.architecture', 'qwen4exp'],
  ['general.name', 'Qwen4-35B-A3B'],
  ['qwen4exp.block_count', 41],
  ['qwen4exp.nextn_predict_layers', 1],
  ['qwen4exp.embedding_length', 2048],
  ['qwen4exp.attention.head_count_kv', 2],
  ['qwen4exp.attention.key_length', 256],
  ['qwen4exp.attention.value_length', 256],
  ['qwen4exp.ssm.inner_size', 4096],
  ['qwen4exp.ssm.state_size', 128],
  ['qwen4exp.expert_count', 256],
  ['tokenizer.ggml.add_bos_token', false],
];
function tensors() {
  const list = [
    ['token_embd.weight', 286064640],
    ['per_layer_token_embd.weight', 14080315392],
    ['output.weight', 400 * MIB],
  ];
  for (let layer = 0; layer < 41; layer++) {
    const attention = layer % 4 === 3 || layer === 40;
    list.push([`blk.${layer}.ffn_gate_inp.weight`, Math.round(29.1 * MIB) - (attention ? 589824 : 0)]);
    if (attention) list.push([`blk.${layer}.attn_k.weight`, 589824]);
    list.push([`blk.${layer}.ffn_down_exps.weight`, WIDE[layer] === '1' ? 220200960 : 150994944]);
    list.push([`blk.${layer}.ffn_gate_exps.weight`, 150994944]);
    list.push([`blk.${layer}.ffn_up_exps.weight`, 150994944]);
  }
  return list;
}
const PROJECTOR = 899283200;
const card = (total, free) => ({ total: total * MIB, free: free * MIB });
const ram = (total, free) => ({ total: total * GIB, free: free * GIB });

async function model(folder, name = 'qwen4.gguf', extra = []) {
  const path = join(folder, name);
  await writeFile(path, gguf([...META, ...extra], tensors()));
  return path;
}

test('le fichier : ses tenseurs lus dans l’en-tête, même long ; un modèle en plusieurs fichiers', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'moodix-qwen4-'));
  try {
    // A vocabulary of 6 MB before the tensors: the header is read wider until it is whole.
    const vocabulary = Array.from({ length: 300000 }, (_, index) => `mot-${index}-${'x'.repeat(8)}`);
    const path = await model(folder, 'qwen4.gguf', [['tokenizer.ggml.tokens', vocabulary]]);
    const layout = await modelLayout(path);
    assert.equal(layout.architecture, 'qwen4exp');
    assert.equal(layout.metadata['qwen4exp.block_count'], 41);
    assert.equal(layout.metadata['tokenizer.ggml.add_bos_token'], false);
    assert.equal(layout.tensors.get('per_layer_token_embd.weight'), 14080315392);
    assert.equal(layout.tensors.get('blk.0.ffn_down_exps.weight'), 220200960);
    assert.equal(layout.tensors.get('blk.5.ffn_down_exps.weight'), 150994944);
    assert.equal(layout.tensors.get('blk.40.ffn_up_exps.weight'), 150994944);
    assert.deepEqual(layout.files, [path]);
    // Not a GGUF, a file cut short, a file absent: no layout.
    await writeFile(join(folder, 'autre.gguf'), 'pas un modèle');
    assert.equal(await modelLayout(join(folder, 'autre.gguf')), null);
    await writeFile(join(folder, 'court.gguf'), gguf(META, tensors()).subarray(0, 900));
    assert.equal(await modelLayout(join(folder, 'court.gguf')), null);
    assert.equal(await modelLayout(join(folder, 'absent.gguf')), null);
    // One file: itself. Cut in three: its three parts, the first one first, whichever was chosen.
    assert.deepEqual(shardPaths(path), [path]);
    const part = number => join(folder, `Qwen4-35B-UD-IQ4_XS-0000${number}-of-00003.gguf`);
    assert.deepEqual(shardPaths(part(2)), [part(1), part(2), part(3)]);
    assert.deepEqual(shardPaths(part(1)), [part(1), part(2), part(3)]);
    const zeroParts = join(folder, 'modele-00001-of-00000.gguf');
    assert.deepEqual(shardPaths(zeroParts), [zeroParts]);
    // Its tensors are those of every part; what the model is, the first part says.
    const all = tensors();
    await writeFile(part(1), gguf([...META, ['split.count', 3]], all.slice(0, 2)));
    await writeFile(part(2), gguf([['general.architecture', 'qwen4exp']], all.slice(2, 60)));
    await writeFile(part(3), gguf([['general.architecture', 'qwen4exp']], all.slice(60)));
    const cut = await modelLayout(part(3));
    assert.equal(cut.metadata['qwen4exp.block_count'], 41);
    assert.equal(cut.tensors.size, layout.tensors.size);
    assert.equal(cut.tensors.get('blk.39.ffn_gate_exps.weight'), 150994944);
    assert.deepEqual(moeParts(cut), moeParts(layout));
    assert.equal((await modelProfile(part(1))).layout.tensors.size, layout.tensors.size);
    // A part missing: no layout (the engine says which, below).
    await rm(part(2));
    assert.equal(await modelLayout(part(1)), null);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('les parts du modèle et sa mémoire, comme llama.cpp les estime', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'moodix-qwen4-'));
  try {
    const layout = await modelLayout(await model(folder));
    const parts = moeParts(layout);
    // 40 layers computed (the 41st guesses the tokens to come), 465 MiB of experts each on average.
    assert.equal(parts.layers, 40);
    assert.equal(parts.experts.length, 40);
    const near = (bytes, mib, tolerance = 0.01) =>
      assert.ok(Math.abs(bytes / MIB - mib) <= mib * tolerance, `${Math.round(bytes / MIB)} Mio pour ${mib}`);
    // llama-fit-params (b12977) on the real file: 20 164 MiB on the card with every expert, 1 564 without.
    near(parts.experts.reduce((total, bytes) => total + bytes, 0), 20164 - 1564);
    near(parts.base, 1564);
    near(parts.table, 13428);
    near(parts.tokens, 273);
    // Its estimates of the context: 16 bits at 8 K, 64 K, 131 K, 262 K; 8 bits; 4 bits.
    near(contextBytes(parts, 8192, 'f16'), 263, 0.02);
    near(contextBytes(parts, 65536, 'f16'), 1663);
    near(contextBytes(parts, 131072, 'f16'), 3263);
    near(contextBytes(parts, 262144, 'f16'), 6463);
    near(contextBytes(parts, 65536, 'q8_0'), 918);
    near(contextBytes(parts, 131072, 'q8_0'), 1768);
    near(contextBytes(parts, 262144, 'q8_0'), 3468);
    near(contextBytes(parts, 65536, 'q4_0'), 518, 0.02);
    near(contextBytes(parts, 262144, 'q4_0'), 1868);
    // And of the buffers it computes in.
    near(computeBytes(parts, 8192, 'f16'), 509);
    near(computeBytes(parts, 65536, 'f16'), 525);
    near(computeBytes(parts, 262144, 'f16'), 580);
    near(computeBytes(parts, 131072, 'q8_0'), 571, 0.06);
    near(computeBytes(parts, 262144, 'q4_0'), 1071, 0.03);
    // A file without layers or without experts: no parts, and nothing placed.
    assert.equal(moeParts({ architecture: 'qwen4exp', metadata: {}, tensors: new Map() }), null);
    assert.equal(moeParts(null), null);
    const dense = new Map([['blk.0.ffn_up.weight', 1000]]);
    assert.equal(moeParts({ ...layout, tensors: dense }), null);
    assert.deepEqual(moePlacement({ ...layout, tensors: dense }, { card: card(12282, 11069), ram: ram(32, 22) }), {
      args: [],
      said: '',
    });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('le placement selon la carte et la RAM : 12 + 32, 12 + 16, 8 + 16, processeur seul', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'moodix-qwen4-'));
  try {
    const layout = await modelLayout(await model(folder));
    const place = options =>
      moePlacement(layout, { contextSize: 65536, projectorSize: PROJECTOR, gpuLayers: 999, ...options });
    // 12 GB and 32 GB of RAM, 22 free (the computer it was measured on): the RAM holds every expert, the most
    // used are cached on the card; 62 to 75 words a second measured with a cache of 5 000 MiB.
    const wide = place({ card: card(12282, 11069), ram: ram(31.8, 22) });
    assert.deepEqual(wide.args, ['--lazy-mode', 'on', '--cpu-moe', '--moe-cache-mib', '5335', '--cache-ram', '1024']);
    assert.equal(wide.notice, '');
    assert.match(wide.said, /^experts sur le processeur, les plus utilisés gardés sur la carte \(5[\s ]335 Mio\)/);
    assert.match(wide.said, /contexte en 16 bits, projecteur sur la carte$/);
    // What it should take on the card leaves the margin free.
    assert.ok(wide.expected <= 11069 * MIB - 512 * MIB && wide.expected >= 10000 * MIB);
    // Less RAM free (a browser open): the last layers on the card, the first ones on the processor.
    const busy = place({ card: card(12282, 11069), ram: ram(31.8, 20) });
    assert.deepEqual(busy.args, ['--lazy-mode', 'on', '--n-cpu-moe', '29', '--cache-ram', '3328']);
    assert.equal(busy.notice, '');
    // 262 K asked: the context in 4 bits, as in the launch its authors publish for 12 GB.
    const long = place({ card: card(12282, 11069), ram: ram(31.8, 22), contextSize: 262144 });
    assert.deepEqual(long.args.slice(0, 6), ['--lazy-mode', 'on', '--cache-type-k', 'q4_0', '--cache-type-v', 'q4_0']);
    assert.equal(long.contextSize, undefined);
    // 12 GB and 16 GB of RAM: as many layers on the card as fit (a compact context makes room), and the user
    // told the RAM lacks for the others.
    const tight = place({ card: card(12288, 11300), ram: ram(15.9, 11) });
    assert.deepEqual(tight.args, [
      '--lazy-mode',
      'on',
      '--cache-type-k',
      'q4_0',
      '--cache-type-v',
      'q4_0',
      '--n-cpu-moe',
      '26',
      '--cache-ram',
      '1024',
    ]);
    assert.equal(
      tight.notice,
      'Ce modèle risque d’être lent sur cet ordinateur : il lui manque environ 3 Go de mémoire vive.',
    );
    // 8 GB and 16 GB.
    const small = place({ card: card(8192, 7400), ram: ram(15.9, 11) });
    assert.deepEqual(small.args.slice(2, 8), ['--cache-type-k', 'q8_0', '--cache-type-v', 'q8_0', '--n-cpu-moe', '35']);
    assert.match(small.notice, /il lui manque environ 7 Go de mémoire vive\.$/);
    assert.ok(small.expected <= 7400 * MIB - 512 * MIB);
    // 8 GB with 32 GB of RAM: the same layers, nothing lacking.
    assert.equal(place({ card: card(8192, 7400), ram: ram(31.8, 22) }).notice, '');
    // The processor alone: said slow, whatever the RAM; nothing of the card in its arguments.
    const alone = place({ card: null, ram: ram(63.8, 50), gpuLayers: 0 });
    assert.deepEqual(alone.args, ['--lazy-mode', 'on']);
    assert.equal(alone.notice, 'Ce modèle sera lent sur cet ordinateur : il tourne sur le processeur seul.');
    assert.equal(alone.expected, undefined);
    assert.match(
      place({ card: null, ram: ram(15.9, 11), gpuLayers: 0 }).notice,
      /processeur seul, et il lui manque environ 13 Go de mémoire vive\.$/,
    );
    // A card that holds it all: nothing left on the processor but the table.
    const large = place({ card: card(32607, 31000), ram: ram(63.8, 50) });
    assert.deepEqual(large.args, ['--lazy-mode', 'on']);
    assert.match(large.said, /^tout le modèle sur la carte/);
    // A card too small for the model itself: the processor alone, said to the engine.
    const tiny = place({ card: card(2048, 1700), ram: ram(31.8, 22) });
    assert.equal(tiny.gpuLayers, 0);
    assert.match(tiny.notice, /processeur seul/);
    // A card of 4 GB: every expert and the projector on the processor.
    const four = place({ card: card(4096, 3500), ram: ram(31.8, 22) });
    assert.ok(four.args.includes('--cpu-moe') && four.args.includes('--no-mmproj-offload'));
    assert.ok(!four.args.includes('--moe-cache-mib'));
    // A card nobody could measure: left to llama.cpp's own fitting.
    const unknown = place({ card: null, ram: ram(31.8, 22) });
    assert.deepEqual(unknown, {
      args: ['--lazy-mode', 'on'],
      said: 'placement laissé à llama.cpp (mémoire de la carte inconnue)',
      fit: true,
    });
    // Without a projector: nothing said of it.
    const blind = place({ card: card(12282, 11069), ram: ram(31.8, 22), projectorSize: 0 });
    assert.ok(!/projecteur/.test(blind.said) && !blind.args.includes('--no-mmproj-offload'));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('le placement tient sur toute carte ; après un manque de mémoire, moins sur la carte', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'moodix-qwen4-'));
  try {
    const layout = await modelLayout(await model(folder));
    const parts = moeParts(layout);
    for (const contextSize of [8192, 65536, 262144])
      for (const memory of [8, 16, 32, 64, 128]) {
        let before = 0;
        for (let total = 3072; total <= 49152; total += 1024) {
          const free = total - 800,
            options = { contextSize, projectorSize: PROJECTOR, gpuLayers: 999 },
            hardware = { card: card(total, free), ram: ram(memory, memory * 0.7) },
            plan = moePlacement(layout, { ...options, ...hardware });
          const where = `${total} Mio, ${memory} Go, ${contextSize}`;
          if (plan.gpuLayers === 0) continue;
          // Never more than what is free, less the margin.
          assert.ok(plan.expected <= free * MIB - Math.max(512 * MIB, (total * MIB) / 20), where);
          // One way to place the experts at a time; the table always read from the disk.
          assert.deepEqual(plan.args.slice(0, 2), ['--lazy-mode', 'on'], where);
          assert.ok(!(plan.args.includes('--n-cpu-moe') && plan.args.includes('--cpu-moe')), where);
          const withCache = plan.args.includes('--cpu-moe') && /gardés/.test(plan.said);
          assert.equal(plan.args.includes('--moe-cache-mib'), withCache);
          // A larger card never holds less of the model.
          assert.ok(plan.expected >= before, where);
          before = plan.expected;
          // The context asked is kept from 8 GB up.
          if (total >= 8192) assert.equal(plan.contextSize, undefined, where);
          // A second and a third launch take less and less of the card.
          const second = moePlacement(layout, { ...options, ...hardware, attempt: 1 }),
            third = moePlacement(layout, { ...options, ...hardware, attempt: 2 });
          assert.ok(second.expected <= plan.expected && third.expected <= second.expected, where);
          assert.ok(third.args.includes('--cpu-moe') && third.args.includes('--no-mmproj-offload'), where);
          assert.ok(!third.args.includes('--moe-cache-mib'), where);
          assert.match(third.said, /nouvel essai après un manque de mémoire/);
        }
      }
    // A card of 4 GB keeps the model on it with a smaller context than the one asked, said.
    const reduced = moePlacement(layout, {
      card: card(4096, 3500),
      ram: ram(32, 22),
      contextSize: 262144,
      gpuLayers: 999,
    });
    assert.equal(reduced.contextSize, 65536);
    assert.match(reduced.said, /contexte réduit à [\d\s  ]+ tokens en 4 bits/);
    assert.ok(parts.base + contextBytes(parts, reduced.contextSize, 'q4_0') < 3500 * MIB);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('le profil : sa version de llama.cpp, son tirage, sa réflexion ; la carte et ses journaux', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'moodix-qwen4-'));
  try {
    const profile = await modelProfile(await model(folder));
    assert.equal(profile.name, 'Qwen4');
    assert.equal(profile.architecture, 'qwen4exp');
    assert.equal(profile.layout.tensors.get('token_embd.weight'), 286064640);
    // The card as the engine gives it (its size, what is free), the RAM read here when none is given.
    const placed = placementArgs(profile, {
      card: 12282 * MIB,
      cardFree: 11069 * MIB,
      ram: ram(31.8, 22),
      contextSize: 65536,
      projectorSize: PROJECTOR,
      gpuLayers: 999,
    });
    assert.deepEqual(placed.args.slice(2, 5), ['--cpu-moe', '--moe-cache-mib', '5335']);
    assert.ok(placementArgs(profile, { card: 12282 * MIB, contextSize: 65536, gpuLayers: 999 }).args.length >= 2);
    // A file whose tensors cannot be read: launched as a model without a profile.
    const unread = { ...profile, layout: null };
    assert.deepEqual(placementArgs(unread, { card: 12282 * MIB, contextSize: 65536, gpuLayers: 999 }), {
      args: [],
      said: '',
    });
    // The b12774 does not read it; the b12977 does.
    assert.match(
      tooOldEngine(profile, 'version: 1.1.0-dev (build 12774, commit c2d2fc6)'),
      /^Qwen4 demande une version plus récente de llama\.cpp \(b12977 ou plus ; ce moteur est la b12774\)/,
    );
    assert.equal(tooOldEngine(profile, 'version: 1.1.1-dev (build 12977, commit 1579b0254)'), '');
    const refused =
      "llama_model_load: error loading model: error loading model vocabulary: unknown pre-tokenizer type: 'qwen4'";
    const unreadable = /ne sait pas lire ce modèle \(découpage du texte « qwen4 »\)\. Installez/;
    assert.match(unreadableModel([refused]), unreadable);
    // The sampling written in the model, in place of the chat's; a prompt of the Studio keeps its own.
    const body = { messages: [], ...CHAT_SAMPLING, chat_template_kwargs: { enable_thinking: false } };
    assert.deepEqual(localRequest(profile, body), {
      messages: [],
      temperature: 1,
      top_p: 0.95,
      top_k: 20,
      min_p: 0,
      // Its template reads `enable_thinking`: nothing added.
      chat_template_kwargs: { enable_thinking: false },
    });
    assert.equal(localRequest(profile, { messages: [], temperature: 0.2 }).temperature, 0.2);
    // What nvidia-smi says of the card: its size, what is free, what is taken; the largest of several.
    const answer = (error, stdout) => ({ run: (_command, _args, _options, done) => done(error, stdout) });
    assert.deepEqual(await cardState(answer(null, '12282, 11069, 929\r\n')), {
      total: 12282 * MIB,
      free: 11069 * MIB,
      used: 929 * MIB,
    });
    assert.equal((await cardState(answer(null, '6144, 6000, 100\n12282, 500, 11700\n'))).free, 500 * MIB);
    assert.equal(await cardState(answer(new Error('absent'), '')), null);
    // What llama.cpp says when the memory lacks.
    const lacking = 'ggml_backend_cuda_buffer_type_alloc_buffer: allocating 6778.24 MiB: cudaMalloc failed';
    assert.ok(outOfMemory(['x', lacking]));
    assert.ok(outOfMemory(['llama_model_load: error loading model: unable to allocate CUDA0 buffer']));
    assert.ok(outOfMemory(['CUDA error: out of memory']));
    assert.ok(!outOfMemory(["error loading model architecture: unknown model architecture: 'x'"]));
    // What a conversation can hold: the context the engine runs with, when it had to reduce the one asked.
    const chat = new ChatModel({ engine: { contextSize: null }, remotes: {} });
    assert.equal(chat.limits({ contextSize: 65536, maxOutputTokens: 4096 }).capacity, 65536);
    chat.engine.contextSize = 16384;
    assert.equal(chat.limits({ contextSize: 65536, maxOutputTokens: 4096 }).capacity, 16384);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

// A llama-server that says what it was given at each launch, runs out of memory as many times as asked, and
// takes its time to be ready.
const FAKE = `
import http from 'node:http';
import { readdirSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2), dir = process.env.CAPTURE_DIR;
if (args[0] === '--version') { console.error('version: 1.1.1-dev (build 12977, commit 1579b0254)'); process.exit(0); }
const launch = readdirSync(dir).length;
writeFileSync(dir + '/launch-' + launch + '.json', JSON.stringify({ args, fit: process.env.LLAMA_ARG_FIT ?? null }));
if (launch < Number(process.env.FAKE_LACKING || 0)) {
  const lacking = 'ggml_backend_cuda_buffer_type_alloc_buffer: allocating 6778.24 MiB on device 0';
  console.error(lacking + ': cudaMalloc failed: out of memory');
  console.error('llama_model_load: error loading model: unable to allocate CUDA0 buffer');
  process.exit(1);
}
setTimeout(() => http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end('{"status":"ok"}');
}).listen(Number(args[args.indexOf('--port') + 1]), '127.0.0.1'), Number(process.env.FAKE_SLOW || 0));
`;

async function workspace() {
  const folder = await mkdtemp(join(tmpdir(), 'moodix-qwen4-'));
  const capture = join(folder, 'capture');
  await mkdir(capture);
  const fake = join(folder, 'faux-llama-server.mjs');
  await writeFile(fake, FAKE);
  const spawnWith =
    (extra = {}) =>
    (_command, args, options) =>
      spawn(process.execPath, [fake, ...args], { ...options, env: { ...options.env, CAPTURE_DIR: capture, ...extra } });
  const launches = async () =>
    Promise.all(
      (await readdir(capture)).sort().map(async name => JSON.parse(await readFile(join(capture, name), 'utf8'))),
    );
  return { folder, capture, spawnWith, launches };
}
async function settled(engine, timeout = 20000) {
  const until = Date.now() + timeout;
  while (engine.state === 'loading' && Date.now() < until) await new Promise(done => setTimeout(done, 50));
}
const value = (args, name) => args[args.indexOf(name) + 1];

test('le moteur : Qwen4 placé, sa progression, son avertissement', { timeout: 60000 }, async () => {
  const { folder, spawnWith, launches } = await workspace();
  let engine;
  try {
    const modelPath = await model(folder),
      projectorPath = join(folder, 'mmproj-F16.gguf');
    await writeFile(projectorPath, gguf([['general.architecture', 'clip']]));
    const sizes = { contextSize: 65536, maxOutputTokens: 4096 };
    const config = { enginePath: process.execPath, modelPath, projectorPath, ...sizes };
    // The card fills as the model loads: 929 MiB taken before, then some 10 GiB more; another program gives
    // some back on the way, and the progress never goes back.
    const read = [929, 3929, 3400, 6929, 9929];
    let asked = 0;
    const taken = () => read[Math.min(asked++, read.length - 1)] * MIB;
    const readCard = async () => ({ total: 12282 * MIB, free: 11069 * MIB, used: taken() });
    engine = new Engine({
      spawnProcess: spawnWith({ FAKE_SLOW: '2600' }),
      cacheDir: folder,
      readCard,
      readMemory: () => ram(15.9, 11),
    });
    await engine.start({ ...config, gpuLayers: 999 });
    assert.equal(engine.state, 'loading');
    const seen = new Set();
    while (engine.state === 'loading') {
      const status = engine.status();
      if (status.progress !== null) seen.add(status.progress);
      assert.match(status.notice, /^Ce modèle risque d’être lent sur cet ordinateur : il lui manque environ \d+/);
      await new Promise(done => setTimeout(done, 100));
    }
    assert.equal(engine.state, 'ready');
    // How far it was: whole numbers under 100, growing.
    const steps = [...seen];
    const whole = steps.every(step => Number.isInteger(step) && step >= 0 && step <= 99);
    assert.ok(steps.length >= 2 && whole, steps.join());
    assert.deepEqual(steps, [...steps].sort((a, b) => a - b));
    assert.equal(engine.status().progress, null);
    assert.match(engine.status().notice, /il lui manque/);
    assert.equal(engine.contextSize, 65536);
    const [{ args, fit }] = await launches();
    // As any model before its placement, which comes last.
    assert.equal(value(args, '--ctx-size'), '65536');
    assert.equal(value(args, '--n-gpu-layers'), '999');
    assert.equal(fit, 'off');
    assert.equal(value(args, '--mmproj'), projectorPath);
    const placed = args.slice(args.indexOf('--lazy-mode'));
    assert.deepEqual(placed.slice(0, 6), ['--lazy-mode', 'on', '--cache-type-k', 'q4_0', '--cache-type-v', 'q4_0']);
    assert.equal(placed[6], '--n-cpu-moe');
    assert.ok(engine.logs.some(line => /^Qwen4 : experts de \d+ couches sur 40 sur le processeur/.test(line)));
    assert.ok(engine.logs.some(line => line.startsWith('Ce modèle risque d’être lent')));
    await engine.stop();
    assert.equal(engine.status().notice, '');
    // The processor alone: the projector on the processor once, no card asked.
    asked = 0;
    await engine.start({ ...config, gpuLayers: 0 });
    await settled(engine);
    assert.equal(engine.state, 'ready');
    assert.equal(asked, 0);
    const alone = (await launches())[1].args;
    assert.equal(value(alone, '--n-gpu-layers'), '0');
    assert.equal(alone.filter(arg => arg === '--no-mmproj-offload').length, 1);
    assert.match(engine.status().notice, /il tourne sur le processeur seul/);
    await engine.stop();
    // A card nobody can measure: llama.cpp fits the model itself (no layers set, its fitting on).
    const unmeasured = { readCard: async () => null, readMemory: () => ram(32, 22) };
    engine = new Engine({ spawnProcess: spawnWith(), cacheDir: folder, ...unmeasured });
    await engine.start({ ...config, gpuLayers: 999 });
    await settled(engine);
    assert.equal(engine.state, 'ready');
    const left = (await launches())[2];
    assert.ok(!left.args.includes('--n-gpu-layers'));
    assert.equal(left.fit, 'on');
    assert.equal(engine.status().progress, null);
    await engine.stop();
    // A card too small for the model: the processor alone, said to llama.cpp.
    engine = new Engine({
      spawnProcess: spawnWith(),
      cacheDir: folder,
      readCard: async () => ({ total: 2048 * MIB, free: 1700 * MIB, used: 300 * MIB }),
      readMemory: () => ram(32, 22),
    });
    await engine.start({ ...config, gpuLayers: 999 });
    await settled(engine);
    const tiny = (await launches())[3].args;
    assert.equal(value(tiny, '--n-gpu-layers'), '0');
    assert.ok(tiny.includes('--no-mmproj-offload'));
  } finally {
    await engine?.stop().catch(() => {});
    await rm(folder, { recursive: true, force: true });
  }
});

test('le moteur : relancé avec moins sur la carte quand la mémoire manque', { timeout: 60000 }, async () => {
  const { folder, spawnWith, launches } = await workspace();
  let engine;
  try {
    const modelPath = await model(folder);
    const config = {
      enginePath: process.execPath,
      modelPath,
      projectorPath: '',
      contextSize: 65536,
      maxOutputTokens: 4096,
      gpuLayers: 999,
    };
    const readCard = async () => ({ ...card(12282, 11069), used: 929 * MIB });
    const hardware = { readCard, readMemory: () => ram(31.8, 22) };
    // Out of memory once: launched again with half of the card for the experts, and ready.
    engine = new Engine({ spawnProcess: spawnWith({ FAKE_LACKING: '1' }), cacheDir: folder, ...hardware });
    await engine.start(config);
    await settled(engine);
    assert.equal(engine.state, 'ready');
    assert.equal(engine.error, '');
    let run = await launches();
    assert.equal(run.length, 2);
    assert.ok(Number(value(run[0].args, '--moe-cache-mib')) > 5000);
    assert.ok(!run[1].args.includes('--moe-cache-mib'));
    assert.ok(Number(value(run[1].args, '--n-cpu-moe')) > 29);
    assert.ok(engine.logs.some(line => line.startsWith('Mémoire insuffisante : nouvel essai')));
    assert.ok(engine.logs.some(line => /nouvel essai après un manque de mémoire/.test(line)));
    // Stopped as any engine.
    await engine.stop();
    assert.equal(engine.state, 'stopped');
    // Out of memory at each launch: three of them, the last with every expert on the processor, then said.
    for (const name of await readdir(join(folder, 'capture'))) await rm(join(folder, 'capture', name));
    engine = new Engine({ spawnProcess: spawnWith({ FAKE_LACKING: '9' }), cacheDir: folder, ...hardware });
    await engine.start(config);
    await settled(engine);
    assert.equal(engine.state, 'error');
    assert.match(engine.error, /^La mémoire manque pour charger ce modèle, même avec ses experts sur le proc/);
    run = await launches();
    assert.equal(run.length, 3);
    assert.ok(run[2].args.includes('--cpu-moe') && !run[2].args.includes('--moe-cache-mib'));
    // Started again after that, as after any failure.
    for (const name of await readdir(join(folder, 'capture'))) await rm(join(folder, 'capture', name));
    engine = new Engine({ spawnProcess: spawnWith(), cacheDir: folder, ...hardware });
    await engine.start(config);
    await settled(engine);
    assert.equal(engine.state, 'ready');
    await engine.stop();
    // A model without a profile that says the same words is not launched again.
    for (const name of await readdir(join(folder, 'capture'))) await rm(join(folder, 'capture', name));
    const plain = join(folder, 'autre.gguf');
    await writeFile(plain, gguf([['general.architecture', 'qwen35']]));
    engine = new Engine({ spawnProcess: spawnWith({ FAKE_LACKING: '9' }), cacheDir: folder, ...hardware });
    await engine.start({ ...config, modelPath: plain });
    await settled(engine);
    await new Promise(done => setTimeout(done, 300));
    assert.equal(engine.state, 'error');
    assert.match(engine.error, /^Le moteur s’est arrêté \(code 1\)/);
    assert.equal((await launches()).length, 1);
  } finally {
    await engine?.stop().catch(() => {});
    await rm(folder, { recursive: true, force: true });
  }
});

test('le moteur : un modèle en plusieurs fichiers, lancé par sa première partie', { timeout: 60000 }, async () => {
  const { folder, spawnWith, launches } = await workspace();
  let engine;
  try {
    const part = number => join(folder, `Qwen4-35B-UD-IQ4_XS-0000${number}-of-00002.gguf`),
      all = tensors();
    await writeFile(part(1), gguf(META, all.slice(0, 80)));
    const config = {
      enginePath: process.execPath,
      modelPath: part(2),
      projectorPath: '',
      contextSize: 65536,
      maxOutputTokens: 4096,
      gpuLayers: 999,
    };
    engine = new Engine({
      spawnProcess: spawnWith(),
      cacheDir: folder,
      readCard: async () => ({ ...card(12282, 11069), used: 929 * MIB }),
      readMemory: () => ram(31.8, 22),
    });
    // A part missing: said, with which one, and nothing launched.
    await assert.rejects(engine.start(config), /^Error: Modèle \(partie 2 sur 2\) introuvable ou inaccessible : /);
    assert.equal(engine.state, 'error');
    assert.equal((await launches()).length, 0);
    // Both there: llama.cpp is given the first, though the second was chosen; its experts counted over both.
    await writeFile(part(2), gguf([['general.architecture', 'qwen4exp']], all.slice(80)));
    await engine.start(config);
    await settled(engine);
    assert.equal(engine.state, 'ready');
    const [{ args }] = await launches();
    assert.equal(value(args, '-m'), part(1));
    const whole = moePlacement(await modelLayout(await model(folder)), {
      card: card(12282, 11069),
      ram: ram(31.8, 22),
      contextSize: 65536,
      gpuLayers: 999,
    });
    assert.equal(value(args, '--moe-cache-mib'), value(whole.args, '--moe-cache-mib'));
    assert.ok(Number(value(args, '--moe-cache-mib')) > 6000);
  } finally {
    await engine?.stop().catch(() => {});
    await rm(folder, { recursive: true, force: true });
  }
});
