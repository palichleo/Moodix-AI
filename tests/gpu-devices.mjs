import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { GpuPlanner, apart, cudaBuild, cudaEnvironment, engineDevices, smiId } from '../lib/gpu-devices.mjs';
import { Engine } from '../lib/engine.mjs';
import { GenerationService } from '../lib/generation-service.mjs';
import { environmentVariables } from '../lib/python-environment.mjs';
import { ToolRuntime } from '../lib/tool-runtime.mjs';
import { cardState, placementArgs } from '../lib/llm-profiles.mjs';
import { SystemLive } from '../lib/system-live.mjs';
import { namedCards } from '../public/graphics-cards.mjs';

// Paramètres › Application › Cartes graphiques in the engines (lib/gpu-devices.mjs). Above all: a computer with one
// card (every user of today) launches every engine as before, to the byte.
const MIB = 1024 * 1024;
const RTX3090 = { id: 'GPU-3090aaaa-0000-0000-0000-000000000000', name: 'RTX 3090', memory: 24576 * MIB, computeCap: 8.6 },
  RTX4070 = { id: 'GPU-4070bbbb-0000-0000-0000-000000000000', name: 'RTX 4070 SUPER', memory: 12282 * MIB, computeCap: 8.9 };
const ONE = [RTX4070],
  TWO = [RTX3090, RTX4070];
const planner = (gpus, options = {}) =>
  new GpuPlanner({
    readCards: async () => gpus,
    environment: {},
    llm: async () => ({ place: 'local', gpuLayers: 999, need: 0, ...options.llm }),
    dictation: async () => ({ place: options.dictation ?? 'cpu' }),
    choices: () => options.choices,
    ...options.planner,
  });

test('a card is given by its UUID, by its place in the order of nvidia-smi when it has none, never when it would change nothing', () => {
  const cards = namedCards(TWO);
  assert.deepEqual(cudaEnvironment([RTX4070.id], cards, {}), { CUDA_VISIBLE_DEVICES: RTX4070.id });
  // Every card, one card in the computer, none, the processor, the user's own variable: nothing.
  assert.deepEqual(cudaEnvironment([RTX3090.id, RTX4070.id], cards, {}), {});
  assert.deepEqual(cudaEnvironment([RTX4070.id], namedCards(ONE), {}), {});
  assert.deepEqual(cudaEnvironment(['cpu'], cards, {}), {});
  assert.deepEqual(cudaEnvironment([], cards, {}), {});
  assert.deepEqual(cudaEnvironment([RTX4070.id], cards, { CUDA_VISIBLE_DEVICES: '0' }), {});
  // A driver that says no UUID: the place on the bus, in the order of nvidia-smi.
  const old = namedCards([
    { id: 'pci:00000000:01:00.0', name: 'A', memory: MIB },
    { id: 'pci:00000000:02:00.0', name: 'B', memory: MIB },
  ]);
  assert.deepEqual(cudaEnvironment(['pci:00000000:02:00.0'], old, {}), { CUDA_DEVICE_ORDER: 'PCI_BUS_ID', CUDA_VISIBLE_DEVICES: '1' });
  assert.deepEqual([smiId(RTX4070.id), smiId('pci:00000000:02:00.0'), smiId('index:1')], [RTX4070.id, '00000000:02:00.0', '1']);
  // Which llama-server reads the variable.
  assert.equal(cudaBuild('F:\\data\\engines\\llama.cpp\\b13010-cuda-13.4\\llama-server.exe'), true);
  assert.equal(cudaBuild('/data/engines/llama.cpp/b13010-vulkan/bin/llama-server'), false);
  assert.equal(cudaBuild('F:\\data\\engines\\dictation\\b13010-cpu\\llama-server.exe'), false);
  assert.equal(cudaBuild('C:\\Ollama\\llama-server.exe', { GGML_BACKEND_PATH: 'C:\\Ollama\\cuda_v12\\ggml-cuda.dll' }), true);
  assert.equal(cudaBuild('C:\\llama\\llama-server.exe'), null);
  assert.equal(apart([RTX4070.id], [RTX3090.id]), true);
  assert.equal(apart([RTX4070.id, RTX3090.id], [RTX3090.id]), false);
  assert.equal(apart(null, [RTX3090.id]), false);
  assert.equal(apart([RTX4070.id], [null]), false);
  assert.equal(apart(['cpu'], [RTX3090.id]), false);
});

test('one card, the preferences by default: every engine is given nothing', async () => {
  for (const options of [{}, { llm: { gpuLayers: 0 } }, { dictation: 'gpu' }, { choices: { generation: RTX4070.id, llm: RTX4070.id } }]) {
    const one = planner(ONE, options);
    assert.deepEqual(await one.generation(), { env: {}, card: null }, JSON.stringify(options));
    const llm = await one.devices('llm');
    assert.ok(llm === null || (Object.keys(llm.env).length === 0 && llm.card === null && llm.several === false && !llm.cpu));
    assert.equal(await one.dictationPlace(), null);
  }
  // No NVIDIA card read (a Mac, a card of another maker): its LLM runs where its own settings say, as before.
  assert.equal(await planner([]).devices('llm'), null);
  assert.equal(await planner([]).devices('dictation'), null);
  // A failure to read the cards: as none.
  assert.equal(await planner(null, { planner: { readCards: async () => Promise.reject(new Error('nvidia-smi')) } }).devices('llm'), null);
});

test('two cards: the generation on the largest alone, the LLM on the other, the dictation where it is chosen', async () => {
  const two = planner(TWO);
  assert.deepEqual(await two.generation(), { env: { CUDA_VISIBLE_DEVICES: RTX3090.id }, card: RTX3090.id });
  assert.deepEqual(await two.devices('llm'), {
    cpu: false,
    cards: [RTX4070.id],
    env: { CUDA_VISIBLE_DEVICES: RTX4070.id },
    card: RTX4070.id,
    several: false,
  });
  // The LLM on both: it sees both, llama.cpp spreads it.
  assert.deepEqual(await planner(TWO, { choices: { llm: 'all' } }).devices('llm'), {
    cpu: false,
    cards: [RTX3090.id, RTX4070.id],
    env: {},
    card: null,
    several: true,
  });
  // « Processeur » chosen in the block: no layer on a card, whatever « Où il tourne » says.
  assert.equal((await planner(TWO, { choices: { llm: 'cpu' } }).devices('llm')).cpu, true);
  assert.equal((await planner(ONE, { choices: { llm: 'cpu' } }).devices('llm')).cpu, true);
  // The dictation: Automatique follows its « Où »; a choice by hand comes first.
  assert.equal(await planner(TWO, { dictation: 'gpu' }).dictationPlace(), null);
  assert.deepEqual((await planner(TWO, { dictation: 'gpu' }).devices('dictation')).env, { CUDA_VISIBLE_DEVICES: RTX4070.id });
  assert.equal(await planner(TWO, { choices: { dictation: RTX3090.id } }).dictationPlace(), 'gpu');
  assert.equal(await planner(TWO, { dictation: 'gpu', choices: { dictation: 'cpu' } }).dictationPlace(), 'cpu');
  // A card chosen that is gone: Automatique.
  assert.equal(await planner(TWO, { choices: { dictation: 'GPU-gone' } }).dictationPlace(), null);
  // The user's own CUDA_VISIBLE_DEVICES: Moodix gives no card.
  const own = planner(TWO, { planner: { environment: { CUDA_VISIBLE_DEVICES: '1' } } });
  assert.deepEqual(await own.generation(), { env: {}, card: null });
  assert.deepEqual([(await own.devices('llm')).env, (await own.devices('llm')).card], [{}, null]);
  // The models of the generation by default in the cloud: the LLM takes both, as the page shows; asked only then.
  let asked = 0;
  const cloudy = planner(TWO, {
    planner: {
      generationTable: async () => (asked++, { usages: [{ id: 'image', default: { id: 'seedance' } }], models: [{ id: 'seedance', where: 'cloud' }] }),
    },
  });
  assert.deepEqual((await cloudy.devices('llm')).cards, [RTX3090.id, RTX4070.id]);
  assert.deepEqual((await cloudy.generation()).card, RTX3090.id, 'a creation made here all the same takes the largest');
  assert.ok(asked > 0);
  asked = 0;
  await planner(ONE, { planner: { generationTable: async () => (asked++, null) } }).plan();
  assert.equal(asked, 0, 'one card: never asked');
});

/** A llama-server that is never run: what it is launched with, captured. */
function fakeSpawn(calls) {
  return (command, args, options) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => setImmediate(() => (child.emit('exit', 0, null), child.emit('close', 0, null)));
    calls.push({ command, args: [...args], env: { ...options.env } });
    if (args[0] === '--version')
      setImmediate(() => {
        child.stdout.emit('data', 'version: 13010 (abcdef0)\n');
        child.emit('close', 0);
      });
    return child;
  };
}
const u32 = value => Buffer.from(Uint32Array.of(value).buffer);
const u64 = value => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(value));
  return bytes;
};
const words = value => Buffer.concat([u64(Buffer.byteLength(value)), Buffer.from(value)]);
const gguf = architecture =>
  Buffer.concat([Buffer.from('GGUF'), u32(3), u64(0), u64(1), words('general.architecture'), u32(8), words(architecture)]);

async function launched(folder, { devices, enginePath, gpuLayers = 999, architecture = 'llama' }) {
  const calls = [],
    modelPath = join(folder, `modele-${architecture}.gguf`);
  await writeFile(modelPath, gguf(architecture));
  const engine = new Engine({
    spawnProcess: fakeSpawn(calls),
    cacheDir: join(folder, 'cache'),
    readCard: async () => ({ total: 12282 * MIB, free: 11000 * MIB, used: 500 * MIB }),
    ...(devices === undefined ? {} : { devices }),
  });
  await engine.start({ enginePath, modelPath, projectorPath: '', contextSize: 8192, maxOutputTokens: 4096, gpuLayers });
  await engine.stop();
  const strip = call => ({
    ...call,
    args: call.args.map((arg, index) => (['--port', '--api-key'].includes(call.args[index - 1]) ? '<>' : arg)),
  });
  return { calls: calls.map(strip), engine };
}

test('the engine of the LLM, of the dictation, of the voice: one card, the same arguments and environment, to the byte', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'moodix-cartes-'));
  try {
    const build = join(folder, 'b13010-cuda-13.4');
    await mkdir(build);
    const enginePath = join(build, process.platform === 'win32' ? 'llama-server.exe' : 'llama-server');
    await writeFile(enginePath, '');
    for (const gpuLayers of [999, 0])
      for (const [row, options] of [
        ['llm', {}],
        ['dictation', { dictation: 'gpu' }],
        ['dictation', {}],
        ['generation', {}],
      ]) {
        const before = await launched(folder, { enginePath, gpuLayers });
        const one = planner(ONE, { ...options, llm: { gpuLayers } });
        const after = await launched(folder, { enginePath, gpuLayers, devices: () => one.devices(row) });
        assert.deepEqual(after.calls, before.calls, `${row} ${gpuLayers}`);
        assert.equal(after.calls.length, 2);
        assert.ok(!('CUDA_VISIBLE_DEVICES' in after.calls[1].env) || process.env.CUDA_VISIBLE_DEVICES !== undefined);
      }
    // Two cards: the LLM sees its own; a Vulkan build sees them all, as before, and its journal says so.
    const two = planner(TWO);
    const given = await launched(folder, { enginePath, devices: () => two.devices('llm') });
    assert.equal(given.calls[1].env.CUDA_VISIBLE_DEVICES, RTX4070.id);
    const vulkan = join(folder, 'b13010-vulkan');
    await mkdir(vulkan);
    const other = join(vulkan, process.platform === 'win32' ? 'llama-server.exe' : 'llama-server');
    await writeFile(other, '');
    const seen = await launched(folder, { enginePath: other, devices: () => two.devices('llm') });
    assert.equal(seen.calls[1].env.CUDA_VISIBLE_DEVICES, process.env.CUDA_VISIBLE_DEVICES);
    assert.ok(seen.engine.logs.some(line => /pas fait pour CUDA/.test(line)));
    // « Processeur » chosen: no layer on a card.
    const cpu = planner(TWO, { choices: { llm: 'cpu' } });
    const none = await launched(folder, { enginePath, devices: () => cpu.devices('llm') });
    assert.equal(none.calls[1].args[none.calls[1].args.indexOf('--n-gpu-layers') + 1], '0');
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('a model Moodix places itself: counted on the card it is given, left to llama.cpp on several, all on its card said', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'moodix-cartes-'));
  try {
    const build = join(folder, 'b13010-cuda-13.4');
    await mkdir(build);
    const enginePath = join(build, process.platform === 'win32' ? 'llama-server.exe' : 'llama-server');
    await writeFile(enginePath, '');
    // Inkling 2 without its loop in the header: the prudent way, its experts on the processor; not all on the card.
    const alone = await launched(folder, { enginePath, architecture: 'inkling2_loop', devices: () => planner(TWO).devices('llm') });
    assert.equal(alone.engine.placed.whole, false);
    assert.deepEqual(alone.engine.placed.cards, [RTX4070.id]);
    const spread = await launched(folder, {
      enginePath,
      architecture: 'inkling2_loop',
      devices: () => planner(TWO, { choices: { llm: 'all' } }).devices('llm'),
    });
    const args = spread.calls[1].args;
    assert.equal(args.includes('--n-gpu-layers'), false, 'left to llama.cpp');
    assert.equal(spread.calls[1].env.LLAMA_ARG_FIT, 'on');
    assert.ok(spread.engine.logs.some(line => /plusieurs cartes graphiques/.test(line)));
    assert.equal(spread.engine.placed.whole, false);
    // A model without a profile: nothing says it is all on the card (doubt: it leaves for a creation).
    const plain = await launched(folder, { enginePath, devices: () => planner(TWO).devices('llm') });
    assert.equal(plain.engine.placed.whole, false);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  // The placement of a profile on several cards; on one, as before.
  const inkling = { placement: () => ({ args: ['x'], said: 'un' }), header: {} };
  assert.deepEqual(placementArgs(inkling, { card: 1, contextSize: 8192, gpuLayers: 999 }), { args: ['x'], said: 'un' });
  assert.deepEqual(placementArgs(inkling, { card: 1, contextSize: 8192, gpuLayers: 999, several: true }), {
    args: [],
    said: 'placement laissé à llama.cpp (plusieurs cartes graphiques)',
    fit: true,
  });
  assert.deepEqual(placementArgs(inkling, { card: 1, contextSize: 8192, gpuLayers: 0, several: true }), { args: ['x'], said: 'un' });
  // The memory of the card given, asked of it alone; without one, the question of before.
  const asked = [];
  const run = (command, args, options, done) => (asked.push(args), done(null, '12282, 11000, 500\n'));
  await cardState({ run });
  await cardState({ run, card: RTX4070.id });
  assert.deepEqual(asked, [
    ['--query-gpu=memory.total,memory.free,memory.used', '--format=csv,noheader,nounits'],
    ['--query-gpu=memory.total,memory.free,memory.used', '--format=csv,noheader,nounits', '--id=' + RTX4070.id],
  ]);
});

test('the engine of the generation: one card, started as before; another card chosen, started again when it does nothing', async t => {
  const root = await mkdtemp(join(tmpdir(), 'moodix-cartes-gen-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const started = [];
  let busy = false;
  const worker = {
    state: 'stopped',
    config: null,
    status() {
      return { state: this.state, busy, capabilities: {} };
    },
    idle() {
      return this.state === 'ready' && !busy;
    },
    async start(config) {
      if (this.state === 'ready') return this.status();
      started.push(config);
      this.config = config;
      this.state = 'ready';
      return this.status();
    },
    async close() {
      this.state = 'stopped';
    },
  };
  const service = await new GenerationService({
    root,
    dataDir: join(root, 'data'),
    workflowDir: join(root, 'workflow'),
    outputDir: join(root, 'output'),
    worker,
    environment: { close: async () => {}, status: () => ({ state: 'ready' }), exists: async () => true, ensure: async () => process.execPath },
  }).init();
  t.after(() => service.close());
  // Before the block: what the engine was started with.
  await service.start();
  const before = started.at(-1);
  assert.deepEqual(before.env, environmentVariables(join(root, 'data', 'runtime')));
  assert.equal('card' in before, false);
  // One card: the same, to the byte.
  let gpus = ONE,
    choices = undefined;
  const cards = new GpuPlanner({ readCards: async () => gpus, environment: {}, choices: () => choices });
  service.devices = () => cards.generation();
  await worker.close();
  await service.start();
  assert.deepEqual(started.at(-1), before);
  assert.equal(service.cardInUse(), null);
  assert.equal(await service.applyCards(), false, 'nothing to change');
  // Two cards: the largest; the 4070 chosen while it does nothing: started again on it at once.
  gpus = TWO;
  cards.read = null;
  await worker.close();
  await service.start();
  assert.deepEqual(started.at(-1).env, { ...before.env, CUDA_VISIBLE_DEVICES: RTX3090.id });
  assert.equal(service.cardInUse(), RTX3090.id);
  choices = { generation: RTX4070.id };
  busy = true;
  assert.equal(await service.applyCards(), false, 'under a creation, never');
  assert.equal(service.cardInUse(), RTX3090.id);
  busy = false;
  assert.equal(await service.applyCards(), true);
  assert.equal(service.cardInUse(), RTX4070.id);
  assert.equal(started.at(-1).env.CUDA_VISIBLE_DEVICES, RTX4070.id);
});

test('a creation leaves the local LLM where it is only when it is apart, all of it on its cards', async () => {
  const workflow = {
    schemaVersion: 1,
    id: 'image',
    name: 'Image',
    description: '',
    digest: 'a'.repeat(64),
    mediaType: 'image',
    pipeline: 'krea2',
    enabled: true,
    ready: true,
    parameters: { prompt: { policy: 'model', type: 'string' } },
    references: [],
  };
  const made = async chatApart => {
    const events = [];
    const engine = {
      busy: false,
      state: 'ready',
      stop: async () => (events.push('llm stopped'), (engine.state = 'stopped')),
      start: async () => (events.push('llm started'), (engine.state = 'ready')),
    };
    const id = 'a1111111-1111-4111-8111-111111111111';
    const runtime = new ToolRuntime({
      engine,
      catalog: {
        list: async () => [workflow],
        read: async () => workflow,
        prepare: async () => ({
          workflow,
          job: {
            schemaVersion: 1,
            id,
            pipeline: 'krea2',
            mediaType: 'image',
            workflowId: 'image',
            workflowDigest: workflow.digest,
            parameters: { prompt: 'boat', seed: 1, width: 512, height: 512 },
            components: {},
            loras: [],
            references: [],
          },
          outputNodes: [],
        }),
      },
      gallery: { put: async record => record },
      getConfig: () => ({ enabled: true, autoAllow: false, maxIterations: 5, baseUrl: 'native' }),
      engineConfig: () => ({}),
      clientFactory: () => ({
        status: async () => ({ idle: true }),
        preflight: async () => events.push('preflight'),
        run: async () => (events.push('generate'), { outputs: [{ filename: 'image.png', subfolder: '', type: 'output' }] }),
        free: async () => events.push('gpu released'),
      }),
      ...(chatApart === undefined ? {} : { chatApart }),
    });
    const call = { id: 'call', type: 'function', function: { name: 'create_image', arguments: JSON.stringify({ prompt: 'boat' }) } };
    const request = await runtime.request([call], { conversationId: id, turnId: id, messages: [{ role: 'user', content: 'boat' }] });
    await runtime.execute({ requestId: request.requestId, permission: 'once' });
    await runtime.finished;
    assert.equal(runtime.status().state, 'done', runtime.status().error);
    return events;
  };
  const before = ['preflight', 'llm stopped', 'generate', 'gpu released', 'llm started'];
  assert.deepEqual(await made(undefined), before);
  assert.deepEqual(await made(() => false), before, 'shared, or in doubt: as before');
  assert.deepEqual(await made(() => true), ['preflight', 'generate', 'gpu released'], 'apart: it stays, nothing comes back');
});

test('the curves: one card, every line as before; several, the card of the generation alone', async () => {
  const calls = [];
  const spawnProcess = (command, args) => {
    calls.push(args);
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.kill = () => {};
    return child;
  };
  let card = null;
  const live = new SystemLive({ spawnProcess, card: () => card, idleMs: 60000 });
  live.live();
  card = RTX3090.id;
  live.live();
  live.live();
  live.stop();
  assert.deepEqual(calls, [
    ['--query-gpu=memory.used,memory.total,utilization.gpu,power.draw,temperature.gpu', '--format=csv,noheader,nounits', '-lms', '1000'],
    [
      '--query-gpu=memory.used,memory.total,utilization.gpu,power.draw,temperature.gpu',
      '--format=csv,noheader,nounits',
      '-lms',
      '1000',
      '--id=' + RTX3090.id,
    ],
  ]);
});

test('the server reads the cards it is given and keeps the choices as before', async () => {
  const { createApplication } = await import('../server.mjs');
  const dataDir = await mkdtemp(join(tmpdir(), 'moodix-cartes-srv-'));
  let app;
  try {
    let read = 0;
    app = await createApplication({ port: 0, dataDir, readGpus: async () => (read++, TWO) });
    const initial = await (await fetch(`${app.url}/api/bootstrap`)).json();
    const answer = await fetch(`${app.url}/api/preferences`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${initial.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ gpus: { generation: RTX4070.id } }),
    });
    assert.equal(answer.status, 200);
    assert.equal(JSON.parse(await readFile(join(dataDir, 'preferences.json'), 'utf8')).gpus.generation, RTX4070.id);
  } finally {
    await app?.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
