import test from 'node:test';
import assert from 'node:assert/strict';
import { GpuPlanner, apart, cudaBuild, cudaEnvironment, engineDevices, smiId } from '../lib/gpu-devices.mjs';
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
