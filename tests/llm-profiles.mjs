import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { createApplication } from '../server.mjs';
import { Engine } from '../lib/engine.mjs';
import { ChatModel } from '../lib/chat-model.mjs';
import { waitForModel } from '../public/model-ready.mjs';
import {
  CHAT_SAMPLING,
  cardState,
  engineBuild,
  expertsOnProcessor,
  localRequest,
  modelHeader,
  modelProfile,
  placementArgs,
  tooOldEngine,
  unreadableModel,
} from '../lib/llm-profiles.mjs';

// (0.6.530) The table by architecture of lib/llm-profiles.mjs: a model it does not know is launched and asked
// as before, to the byte; Inkling 2 (`inkling2_loop`) gets its placement, its word for the reflection, its
// sampling, and a build too old is said.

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
/** A GGUF of metadata only (no tensor): strings, numbers, and an array of strings when given one. */
function gguf(pairs) {
  const parts = [Buffer.from('GGUF'), u32(3), u64(0), u64(pairs.length)];
  for (const [key, value] of pairs) {
    parts.push(words(key));
    if (typeof value === 'string') parts.push(u32(8), words(value));
    else if (Array.isArray(value)) parts.push(u32(9), u32(8), u64(value.length), ...value.map(words));
    else parts.push(u32(4), u32(value));
  }
  return Buffer.concat(parts);
}
const INKLING = [
  ['general.architecture', 'inkling2_loop'],
  ['general.name', 'Essai'],
  ['tokenizer.ggml.tokens', ['a', 'b', 'c']],
  ['inkling2_loop.block_count', 24],
  ['inkling2_loop.loop.count', 3],
  ['inkling2_loop.loop.start', 6],
  ['inkling2_loop.loop.end', 18],
  ['inkling2_loop.expert_count', 128],
];
const MIB = 1024 ** 2,
  GIB = 1024 ** 3;
// Inkling 2 Mini UD-Q4_K_M and its projector, in bytes; an RTX 4070 SUPER as nvidia-smi says it (MiB).
const INKLING_SIZE = 16610544608,
  PROJECTOR_SIZE = 639348160,
  CARD_12 = 12282 * MIB;

// A llama-server that only says what it was given: its arguments, then the body of each request, in files.
const FAKE = `
import http from 'node:http';
import { writeFileSync } from 'node:fs';
const args = process.argv.slice(2), dir = process.env.CAPTURE_DIR;
if (args[0] === '--version') { console.error(process.env.FAKE_VERSION || 'version: 6912 (a1b2c3d)'); process.exit(0); }
writeFileSync(dir + '/args.json', JSON.stringify({ args, fit: process.env.LLAMA_ARG_FIT ?? null }));
if (process.env.FAKE_UNKNOWN) {
  console.error("llama_model_load: error loading model: error loading model architecture: unknown model " +
    "architecture: '" + process.env.FAKE_UNKNOWN + "'");
  process.exit(1);
}
let count = 0;
http.createServer(async (req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end('{"status":"ok"}');
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  writeFileSync(dir + '/body-' + String(count++).padStart(3, '0') + '.json', Buffer.concat(chunks));
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'Bonjour.' } }] }) + '\\n\\n');
  res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\\n\\n');
  res.end('data: [DONE]\\n\\n');
}).listen(Number(args[args.indexOf('--port') + 1]), '127.0.0.1');
`;

async function workspace() {
  const folder = await mkdtemp(join(tmpdir(), 'moodix-profils-'));
  const capture = join(folder, 'capture');
  await mkdir(capture);
  const fake = join(folder, 'faux-llama-server.mjs');
  await writeFile(fake, FAKE);
  const spawnWith =
    (extra = {}) =>
    (_command, args, options) =>
      spawn(process.execPath, [fake, ...args], { ...options, env: { ...options.env, CAPTURE_DIR: capture, ...extra } });
  return { folder, capture, spawnWith };
}

const PNG =
  'data:image/png;base64,' +
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

for (const architecture of ['qwen35', 'llama'])
  test(`un modèle « ${architecture} » : llama-server et requêtes comme avant`, { timeout: 30000 }, async () => {
    const { folder, capture, spawnWith } = await workspace();
    let app;
    try {
      const modelPath = join(folder, 'modele.gguf'),
        projectorPath = join(folder, 'projecteur-mmproj.gguf');
      await writeFile(modelPath, gguf([['general.architecture', architecture], [`${architecture}.block_count`, 32]]));
      await writeFile(projectorPath, gguf([['general.architecture', 'clip']]));
      app = await createApplication({ port: 0, dataDir: folder, spawnProcess: spawnWith() });
      const { token } = await (await fetch(`${app.url}/api/bootstrap`)).json();
      const api = (route, body, options = {}) =>
        fetch(`${app.url}/api/${route}`, {
          method: body === undefined ? 'GET' : 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          ...options,
        });
      const config = {
        enginePath: process.execPath,
        modelPath,
        projectorPath,
        contextSize: 65536,
        maxOutputTokens: 16384,
        gpuLayers: 999,
      };
      assert.equal((await api('config', config)).status, 200);
      await waitForModel(api, new AbortController().signal, () => {});
      const image = [
        { type: 'text', text: 'Décris' },
        { type: 'image_url', image_url: { url: PNG } },
      ];
      for (const ask of [
        { messages: [{ role: 'user', content: 'Bonjour' }] },
        { messages: [{ role: 'user', content: 'Bonjour' }], thinking: false },
        { messages: [{ role: 'user', content: image }] },
      ]) {
        const response = await api('chat', ask);
        assert.equal(response.status, 200);
        await response.text();
      }
      await api('stop', {});
      const { args, fit } = JSON.parse(await readFile(join(capture, 'args.json'), 'utf8'));
      const at = flag => args.indexOf(flag) + 1;
      assert.match(args[at('--port')], /^\d+$/);
      assert.match(args[at('--api-key')], /^[0-9a-f]{48}$/);
      args[at('--port')] = '<port>';
      args[at('--api-key')] = '<clé>';
      // As 0.6.528 launched them (captured before the table, lot-moodix\capture-avant.json).
      assert.deepEqual(args, [
        '-m',
        modelPath,
        '--host',
        '127.0.0.1',
        '--port',
        '<port>',
        '--api-key',
        '<clé>',
        '--ctx-size',
        '65536',
        '--n-gpu-layers',
        '999',
        '--parallel',
        '1',
        '--jinja',
        '--reasoning-format',
        'deepseek',
        '--offline',
        '--mmproj',
        projectorPath,
      ]);
      assert.equal(fit, 'off');
      const bodies = [];
      for (const name of (await readdir(capture)).filter(name => name.startsWith('body-')).sort())
        bodies.push(await readFile(join(capture, name), 'utf8'));
      const sent = (content, thinking) =>
        JSON.stringify({
          model: 'local',
          messages: [{ role: 'user', content }],
          stream: true,
          stream_options: { include_usage: true },
          temperature: 0.7,
          top_p: 0.95,
          top_k: 20,
          max_tokens: 16384,
          reasoning_format: 'deepseek',
          chat_template_kwargs: { enable_thinking: thinking },
        });
      // To the byte, as 0.6.528 sent them.
      assert.deepEqual(bodies, [sent('Bonjour', true), sent('Bonjour', false), sent(image, true)]);
    } finally {
      await app?.close();
      await rm(folder, { recursive: true, force: true });
    }
  });

test('l’en-tête du GGUF : architecture et nombres, sans lire les tables du tokenizer', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'moodix-profils-'));
  try {
    const path = join(folder, 'inkling.gguf');
    await writeFile(path, gguf(INKLING));
    const header = await modelHeader(path);
    assert.equal(header.architecture, 'inkling2_loop');
    assert.equal(header.metadata['inkling2_loop.loop.start'], 6);
    assert.equal(header.metadata['inkling2_loop.block_count'], 24);
    assert.equal((await modelProfile(path)).name, 'Inkling 2');
    // Another architecture, a file cut short, a file that is not a GGUF: no profile.
    await writeFile(path, gguf([['general.architecture', 'qwen35']]));
    assert.equal(await modelProfile(path), null);
    await writeFile(path, gguf(INKLING).subarray(0, 30));
    assert.equal(await modelProfile(path), null);
    await writeFile(path, 'pas un modèle');
    assert.equal(await modelProfile(path), null);
    assert.equal(await modelProfile(join(folder, 'absent.gguf')), null);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('Inkling 2 : les experts placés selon la carte, le contexte et le projecteur', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'moodix-profils-'));
  try {
    const path = join(folder, 'inkling.gguf');
    await writeFile(path, gguf(INKLING));
    const found = await modelProfile(path);
    const profile = { ...found, header: { ...found.header, size: INKLING_SIZE } };
    const place = options =>
      placementArgs(profile, { contextSize: 32768, projectorSize: PROJECTOR_SIZE, gpuLayers: 999, ...options }).args;
    const outside = expertsOnProcessor([0, 1, 2, 3, 4, 5, 18, 19, 20, 21, 22, 23]);
    // 12 GB up to 32 K: the experts of the layers passed once on the processor, as measured.
    assert.deepEqual(place({ card: CARD_12 }), outside);
    assert.deepEqual(place({ card: CARD_12, contextSize: 8192, projectorSize: 0 }), outside);
    // The pattern written from the loop of the model takes the same tensors as the one measured by hand.
    const measured = new RegExp('blk\\.([0-5]|1[89]|2[0-3])\\.ffn_.*_exps\\.');
    const written = new RegExp(outside[1].replace(/=CPU$/, ''));
    const tensors = ['ffn_gate_up_exps.weight', 'ffn_down_exps.weight', 'ffn_down_exps.scale', 'attn_q.weight'];
    for (let layer = 0; layer < 24; layer++)
      for (const tensor of tensors) {
        const name = `blk.${layer}.${tensor}`;
        assert.equal(written.test(name), measured.test(name), name);
      }
    // At 64 K: the same, the context in 8 bits.
    const at64 = [...outside, '--cache-type-k', 'q8_0', '--cache-type-v', 'q8_0'];
    assert.deepEqual(place({ card: CARD_12, contextSize: 65536 }), at64);
    // Beyond, a smaller card, an unknown one: the prudent way.
    const safest = ['--override-tensor', '\\.ffn_.*_exps\\.=CPU', '--no-op-offload'];
    assert.deepEqual(place({ card: CARD_12, contextSize: 131072 }), safest);
    assert.deepEqual(place({ card: 8 * GIB }), safest);
    assert.deepEqual(place({ card: null }), safest);
    // A card that holds it all: nothing placed. Nothing on the card: nothing either.
    assert.deepEqual(place({ card: 24 * GIB }), []);
    assert.deepEqual(place({ card: 24 * GIB, contextSize: 262144 }), safest);
    assert.deepEqual(place({ card: CARD_12, gpuLayers: 0 }), []);
    // A file without its loop said: the prudent way.
    await writeFile(path, gguf(INKLING.filter(([key]) => !key.includes('loop.'))));
    const plain = { card: CARD_12, contextSize: 32768, gpuLayers: 999 };
    assert.deepEqual(placementArgs(await modelProfile(path), plain).args, safest);
    assert.deepEqual(placementArgs(null, plain).args, []);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('la requête : sans profil, le même objet ; Inkling, sa réflexion coupée et son tirage', () => {
  const body = {
    messages: [{ role: 'user', content: 'Bonjour' }],
    ...CHAT_SAMPLING,
    chat_template_kwargs: { enable_thinking: false },
  };
  assert.equal(localRequest(null, body), body);
  assert.equal(localRequest(undefined, body), body);
  const inkling = { quiet: { reasoning_effort: 'none' }, sampling: { temperature: 1, top_p: 1, top_k: 0, min_p: 0 } };
  assert.deepEqual(localRequest(inkling, body), {
    messages: body.messages,
    temperature: 1,
    top_p: 1,
    top_k: 0,
    min_p: 0,
    chat_template_kwargs: { enable_thinking: false, reasoning_effort: 'none' },
  });
  // Unchanged, the body given: the reflection on keeps the model's own effort.
  assert.deepEqual(body.chat_template_kwargs, { enable_thinking: false });
  const thinking = { ...body, chat_template_kwargs: { enable_thinking: true } };
  assert.deepEqual(localRequest(inkling, thinking).chat_template_kwargs, { enable_thinking: true });
  // A request with a sampling of its own (a prompt of the Studio) keeps it.
  const studio = { messages: body.messages, temperature: 0.2, chat_template_kwargs: { enable_thinking: false } };
  assert.equal(localRequest(inkling, studio).temperature, 0.2);
  assert.equal(localRequest(inkling, studio).top_k, undefined);
});

test('ChatModel envoie au moteur local la requête de son profil', async () => {
  const sent = [];
  const fetchImpl = async (_url, options) => {
    sent.push(options.body);
    return new Response('{}');
  };
  const body = { messages: [{ role: 'user', content: 'Bonjour' }], chat_template_kwargs: { enable_thinking: false } };
  const engine = { base: 'http://127.0.0.1:1', apiKey: 'k', profile: null };
  const chat = new ChatModel({ engine, remotes: {}, fetchImpl });
  await chat.request(body);
  engine.profile = { quiet: { reasoning_effort: 'none' } };
  await chat.request(body);
  assert.equal(sent[0], JSON.stringify(body));
  assert.equal(JSON.parse(sent[1]).chat_template_kwargs.reasoning_effort, 'none');
});

test('la version du moteur : son numéro, ou rien quand il n’en dit pas', () => {
  assert.equal(engineBuild('version: 6912 (a1b2c3d)\nbuilt with MSVC'), 6912);
  assert.equal(engineBuild('version: 1.1.0-dev (build 12870, commit c2d2fc6a1)'), 12870);
  assert.equal(engineBuild('version: 0.9.0-dev (build 12110, commit cd959bae9)'), 12110);
  // Ollama's copy, a build of one's own: no number.
  assert.equal(engineBuild('version: 1 (6f3a9f3de)'), null);
  assert.equal(engineBuild('version: 0 (unknown)'), null);
  assert.equal(engineBuild('version: 1.1.0-dev'), null);
  assert.equal(engineBuild(''), null);
  const profile = { name: 'Inkling 2', minBuild: 12611 };
  assert.match(tooOldEngine(profile, 'version: 6912 (a1b2c3d)'), /b12611 ou plus ; ce moteur est la b6912\)/);
  assert.match(tooOldEngine(profile, 'version: 6912 (a1b2c3d)'), /Paramètres › Application › Ordinateur et moteurs/);
  assert.equal(tooOldEngine(profile, 'version: 1.1.0-dev (build 12611, commit c2d2fc6a1)'), '');
  assert.equal(tooOldEngine(profile, 'version: 1 (6f3a9f3de)'), '');
  assert.equal(tooOldEngine(null, 'version: 6912 (a1b2c3d)'), '');
  const said = "llama_model_load: error loading model architecture: unknown model architecture: 'inkling2_loop'";
  assert.match(
    unreadableModel(['x', said]),
    /ne sait pas lire ce modèle \(architecture « inkling2_loop »\)\. Installez la version récente/,
  );
  assert.equal(unreadableModel(['error loading model: tensor not found']), '');
});

test('la mémoire de la carte : la plus grande que nvidia-smi donne, rien sans réponse', async () => {
  const answer = (error, stdout) => ({ run: (_command, _args, _options, done) => done(error, stdout) }),
    total = async given => (await cardState(given))?.total ?? null;
  assert.equal(await total(answer(null, '12282\r\n')), CARD_12);
  assert.equal(await total(answer(null, '6144\n12282\n')), CARD_12);
  assert.equal(await total(answer(new Error('absent'), '')), null);
  assert.equal(await total(answer(null, 'No devices were found')), null);
});

async function launched(engine, timeout = 10000) {
  const until = Date.now() + timeout;
  while (engine.state === 'loading' && Date.now() < until) await new Promise(done => setTimeout(done, 50));
}

test('le moteur : Inkling placé ; trop ancien ou ne le lisant pas, dit quoi faire', { timeout: 30000 }, async () => {
  const { folder, capture, spawnWith } = await workspace();
  let engine;
  try {
    const modelPath = join(folder, 'inkling.gguf'),
      otherPath = join(folder, 'autre.gguf');
    await writeFile(modelPath, gguf(INKLING));
    await writeFile(otherPath, gguf([['general.architecture', 'qwen35']]));
    const config = {
      enginePath: process.execPath,
      modelPath,
      projectorPath: '',
      contextSize: 32768,
      maxOutputTokens: 4096,
      gpuLayers: 999,
    };
    let asked = 0;
    // A small card: the file of a few bytes would fit whole on a card of 12 GB (placementArgs is tried above).
    const readCardMemory = async () => (asked++, 3 * GIB);
    // A recent build: the experts placed, last; the profile kept for the requests.
    const recent = spawnWith({ FAKE_VERSION: 'version: 1.1.0-dev (build 12870, commit c2d2fc6)' });
    engine = new Engine({ spawnProcess: recent, cacheDir: folder, readCardMemory });
    await engine.start(config);
    await launched(engine);
    assert.equal(engine.state, 'ready');
    assert.equal(engine.profile.name, 'Inkling 2');
    assert.equal(asked, 1);
    const { args } = JSON.parse(await readFile(join(capture, 'args.json'), 'utf8'));
    assert.deepEqual(args.slice(-3), ['--override-tensor', '\\.ffn_.*_exps\\.=CPU', '--no-op-offload']);
    assert.deepEqual(args.slice(0, -3).slice(-2), ['deepseek', '--offline']);
    assert.ok(engine.logs.some(line => line.startsWith('Inkling 2 : tous les experts sur le processeur')));
    await engine.stop();
    // Another architecture: the card never asked, no profile.
    await rm(join(capture, 'args.json'));
    await engine.start({ ...config, modelPath: otherPath });
    await launched(engine);
    assert.equal(engine.state, 'ready');
    assert.equal(engine.profile, null);
    assert.equal(asked, 1);
    const other = JSON.parse(await readFile(join(capture, 'args.json'), 'utf8')).args;
    assert.ok(!other.includes('--override-tensor'));
    await engine.stop();
    // A build that says it is older: refused before anything is launched.
    await rm(join(capture, 'args.json'));
    engine = new Engine({ spawnProcess: spawnWith(), cacheDir: folder, readCardMemory });
    await assert.rejects(engine.start(config), /b12611 ou plus ; ce moteur est la b6912\)/);
    assert.equal(engine.state, 'error');
    assert.match(engine.error, /Installez-la : Paramètres › Application › Ordinateur et moteurs/);
    await assert.rejects(readFile(join(capture, 'args.json')), { code: 'ENOENT' });
    // Ollama's copy (no number) that does not know the architecture: launched, and its refusal said.
    engine = new Engine({
      spawnProcess: spawnWith({ FAKE_VERSION: 'version: 1 (6f3a9f3de)', FAKE_UNKNOWN: 'inkling2_loop' }),
      cacheDir: folder,
      readCardMemory,
    });
    await engine.start(config);
    await launched(engine);
    await new Promise(done => setTimeout(done, 300));
    assert.equal(engine.state, 'error');
    assert.match(engine.error, /^Ce moteur llama\.cpp ne sait pas lire ce modèle \(architecture « inkling2_loop »/);
    assert.equal(engine.profile.name, 'Inkling 2');
  } finally {
    // A failure on the way leaves no fake engine running.
    await engine?.stop().catch(() => {});
    await rm(folder, { recursive: true, force: true });
  }
});
