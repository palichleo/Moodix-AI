import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ModelLibrary, modelId } from '../lib/models.mjs';
import { llmFacts, quantOf, sizeLabel } from '../lib/llm-facts.mjs';
import { LlmAdvice, chooseVariant } from '../lib/llm-advice.mjs';
import { createApplication } from '../server.mjs';

/**
 * (0.6.656-0.6.660) Paramètres › Moodix AI, the server: the memory and the computing of each LLM (models.json),
 * the folder LLMs of the folder of the models, what the list says of each LLM, and the LLM advised.
 */

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'moodix-llm-settings-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const models = join(root, 'models');
  await mkdir(models);
  return { root, models };
}
/** A GGUF of version 3 whose header holds `values` (strings and 32-bit numbers), no tensor. */
function ggufBytes(values = {}) {
  const parts = [Buffer.from('GGUF'), u32(3), u64(0), u64(Object.keys(values).length)];
  for (const [key, value] of Object.entries(values)) {
    parts.push(text(key));
    if (typeof value === 'string') parts.push(u32(8), text(value));
    else parts.push(u32(4), u32(value));
  }
  return Buffer.concat(parts);
}
function u32(value) {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32LE(value);
  return buffer;
}
function u64(value) {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64LE(BigInt(value));
  return buffer;
}
function text(value) {
  const bytes = Buffer.from(value, 'utf8');
  return Buffer.concat([u64(bytes.length), bytes]);
}
async function gguf(folder, name, values) {
  await mkdir(folder, { recursive: true });
  const path = join(folder, name);
  await writeFile(path, ggufBytes(values));
  return path;
}
async function application(t, options) {
  const app = await createApplication({ port: 0, ...options });
  t.after(() => app.close());
  const { token } = await (await fetch(app.url + '/api/bootstrap')).json();
  const request = async (route, body) => {
    const response = await fetch(app.url + '/api/' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const answer = await response.json();
    if (!response.ok) throw Object.assign(new Error(answer.error || 'refused'), { status: response.status });
    return answer;
  };
  return { app, request };
}
const ENGINE = { enginePath: '', contextSize: 16384, maxOutputTokens: 2048, gpuLayers: 999 };
/** config.json as a version before 0.6.656 left it, `modelPath` in use. */
async function before(dataDir, modelPath) {
  await mkdir(dataDir, { recursive: true });
  await writeFile(join(dataDir, 'config.json'), JSON.stringify({ ...ENGINE, modelPath, projectorPath: '' }, null, 2));
}
/** Enregistrer, as the page sends it (`extra`: the generation as it is, and the values of the LLMs given). */
function settings(request, config, extra = {}) {
  return request('settings', { config, ...extra });
}

test('a LLM never set keeps the values of before: nothing changes, nothing of its values is written', async t => {
  const { root, models } = await fixture(t),
    dataDir = join(root, 'data');
  const one = await gguf(join(models, 'LLMs', 'One'), 'one.gguf'),
    two = await gguf(join(models, 'LLMs', 'Two'), 'two.gguf');
  // The values of today, as an older version left them: in config.json, for every LLM.
  await before(dataDir, one);
  const { request } = await application(t, { dataDir, modelsDir: models });
  const boot = await request('bootstrap');
  const configBefore = await readFile(join(dataDir, 'config.json'), 'utf8');
  const library = await request('models');
  const ids = library.detected.map(item => item.id);
  assert.deepEqual(
    ids.map(id => library.settings[id]),
    ids.map(() => ({ contextSize: 16384, maxOutputTokens: 2048, gpuLayers: 999 })),
  );
  // Another LLM chosen, then the first again, then saved as it is: config.json says the same.
  await request('models/add', { modelPath: two, projectorPath: '' });
  await request('models/select', { id: modelId(two) });
  const switched = JSON.parse(await readFile(join(dataDir, 'config.json'), 'utf8'));
  assert.deepEqual(
    { ...switched, modelPath: one },
    JSON.parse(configBefore),
  );
  await request('models/add', { modelPath: one, projectorPath: '' });
  await request('models/select', { id: modelId(one) });
  await settings(request, JSON.parse(configBefore), { generation: boot.generation });
  assert.deepEqual(JSON.parse(await readFile(join(dataDir, 'config.json'), 'utf8')), JSON.parse(configBefore));
  // models.json holds the two LLMs added, as before: nothing of their values.
  assert.deepEqual(Object.keys(JSON.parse(await readFile(join(dataDir, 'models.json'), 'utf8'))), [
    'version',
    'models',
    'excluded',
  ]);
});

test('values of its own for each LLM: the one in use goes to config.json, the others wait for their turn', async t => {
  const { root, models } = await fixture(t),
    dataDir = join(root, 'data');
  const one = await gguf(join(models, 'LLMs', 'One'), 'one.gguf'),
    two = await gguf(join(models, 'LLMs', 'Two'), 'two.gguf'),
    three = await gguf(join(models, 'LLMs', 'Three'), 'three.gguf');
  await before(dataDir, one);
  const { request } = await application(t, { dataDir, modelsDir: models });
  const { generation } = await request('bootstrap');
  // The one in use given 64 K and the processor, by its page.
  await settings(
    request,
    { ...ENGINE, modelPath: one, projectorPath: '' },
    { generation, llms: { [modelId(one)]: { contextSize: 65536, maxOutputTokens: 8192, gpuLayers: 0 } } },
  );
  let config = JSON.parse(await readFile(join(dataDir, 'config.json'), 'utf8'));
  assert.deepEqual([config.contextSize, config.maxOutputTokens, config.gpuLayers], [65536, 8192, 0]);
  // Another, not in use, given 4 K: config.json does not move.
  await settings(request, config, {
    generation,
    llms: { [modelId(two)]: { contextSize: 4096, maxOutputTokens: 1024, gpuLayers: 20 } },
  });
  assert.deepEqual(JSON.parse(await readFile(join(dataDir, 'config.json'), 'utf8')), config);
  const library = await request('models');
  assert.deepEqual(library.settings[modelId(two)], { contextSize: 4096, maxOutputTokens: 1024, gpuLayers: 20 });
  // A third, never set: the values of before, not those of the first one changed.
  assert.deepEqual(library.settings[modelId(three)], { contextSize: 16384, maxOutputTokens: 2048, gpuLayers: 999 });
  for (const [path, values] of [
    [two, [4096, 1024, 20]],
    [three, [16384, 2048, 999]],
    [one, [65536, 8192, 0]],
  ]) {
    await request('models/add', { modelPath: path, projectorPath: '' });
    config = (await request('models/select', { id: modelId(path) })).config;
    assert.deepEqual([config.contextSize, config.maxOutputTokens, config.gpuLayers], values, path);
  }
  const saved = JSON.parse(await readFile(join(dataDir, 'models.json'), 'utf8'));
  assert.deepEqual(saved.initial, { contextSize: 16384, maxOutputTokens: 2048, gpuLayers: 999 });
  assert.deepEqual(Object.keys(saved.settings).sort(), [modelId(one), modelId(two)].sort());
  // A value config.json refuses is refused for a LLM as well, and nothing is written.
  await assert.rejects(
    settings(request, config, {
      generation,
      llms: { [modelId(two)]: { contextSize: 512, maxOutputTokens: 128, gpuLayers: 1 } },
    }),
    { status: 400 },
  );
  await assert.rejects(settings(request, config, { generation, llms: { '../x': {} } }), { status: 400 });
  assert.deepEqual(JSON.parse(await readFile(join(dataDir, 'models.json'), 'utf8')), saved);
});

test('the values of each LLM survive taking a LLM off the list and adding one', async t => {
  const { root, models } = await fixture(t);
  const library = new ModelLibrary(join(root, 'models.json'), models);
  const one = await gguf(join(root, 'One'), 'one.gguf'),
    two = await gguf(join(root, 'Two'), 'two.gguf');
  const globals = { contextSize: 8192, maxOutputTokens: 4096, gpuLayers: 999 };
  const added = await library.add({ modelPath: one, projectorPath: '' });
  await library.remember({ [added.id]: { contextSize: 32768, maxOutputTokens: 4096, gpuLayers: 999 } }, globals);
  await library.add({ modelPath: two, projectorPath: '' });
  await library.remove(modelId(two));
  assert.deepEqual(await library.settingsOf(added.id, globals), {
    contextSize: 32768,
    maxOutputTokens: 4096,
    gpuLayers: 999,
  });
  assert.deepEqual(await library.settingsOf(modelId(two), { ...globals, contextSize: 1024 }), globals);
  // A value that cannot be read (written by hand) is left out: the LLM takes those of before.
  const data = JSON.parse(await readFile(join(root, 'models.json'), 'utf8'));
  data.settings[added.id] = { contextSize: 'big' };
  await writeFile(join(root, 'models.json'), JSON.stringify(data));
  assert.deepEqual(await library.settingsOf(added.id, globals), globals);
  assert.equal((await library.list()).length, 1);
});

test('the LLMs are searched in the folder LLMs of the folder of the models as well, never made there', async t => {
  const { root, models } = await fixture(t),
    dataDir = join(root, 'data'),
    chosen = join(root, 'Mes modèles');
  await mkdir(chosen);
  const { request } = await application(t, { dataDir, modelsDir: models });
  // The folder of the models chosen in Paramètres › Modèles (the settings save the generation with it).
  await request('settings', { generation: { ...(await request('generation')).config, modelsDir: chosen } });
  let library = await request('models');
  assert.equal(library.folders.home, join(chosen, 'LLMs'));
  assert.deepEqual(library.folders.searched, [join(models, 'LLMs'), models, join(chosen, 'LLMs')]);
  await assert.rejects(stat(join(chosen, 'LLMs')), { code: 'ENOENT' });
  // (0.6.730) « Ouvrir » the folder of the LLMs: allowed, said absent while it is not there (nothing opened here);
  // any other folder refused.
  assert.equal(library.folders.there, false);
  await assert.rejects(request('files/open', { path: join(chosen, 'LLMs') }), { status: 404 });
  await assert.rejects(request('files/open', { path: root }), { status: 400 });
  const placed = await gguf(join(chosen, 'LLMs', 'Placed'), 'placed.Q6_K.gguf', { 'general.architecture': 'qwen35' });
  await gguf(join(models, 'LLMs', 'Before'), 'before.gguf');
  library = await request('models');
  assert.deepEqual(
    library.detected.map(item => item.name),
    ['Before', 'Placed'],
  );
  assert.equal(library.detected[1].modelPath, placed);
  assert.equal(library.facts[modelId(placed)].quant, 'Q6_K');
  assert.equal(library.folders.there, true);
});

test('what the list says of a LLM is read in its header: size, quantification, placed by Moodix or not', async t => {
  const { root } = await fixture(t);
  const qwen4 = await gguf(join(root, 'Qwen4'), 'Qwen4-35B-A3B-Abliterated.gguf', {
    'general.architecture': 'qwen4exp',
    'general.size_label': '35B-A3B',
    'general.file_type': 15,
  });
  assert.deepEqual(await llmFacts(qwen4), {
    bytes: (await stat(qwen4)).size,
    quant: 'Q4_K_M',
    size: '35 B (3 B actifs)',
    architecture: 'qwen4exp',
    family: 'Qwen4',
    minBuild: 12977,
    automatic: true,
  });
  const plain = await gguf(join(root, 'Plain'), 'DeepSeek-V4-Qwen3.5-9B.Q6_K.gguf', {
    'general.architecture': 'qwen35',
    'general.size_label': '9B',
  });
  const facts = await llmFacts(plain);
  assert.deepEqual([facts.size, facts.quant, facts.automatic, facts.minBuild], ['9 B', 'Q6_K', false, null]);
  assert.equal(quantOf('x-UD-Q4_K_XL-00001-of-00002.gguf'), 'UD-Q4_K_XL');
  assert.equal(quantOf('model.gguf', { 'general.file_type': 7 }), 'Q8_0');
  assert.equal(quantOf('model.gguf'), '');
  assert.equal(sizeLabel('1.5B'), '1,5 B');
  assert.equal(await llmFacts(join(root, 'absent.gguf')), null);
});

const GIB = 1024 ** 3;
const TABLE_MODEL = {
  id: 'essai',
  name: 'Essai',
  license: { name: 'MIT', url: 'https://example.test/licence' },
  folder: 'Essai-9B',
  minBuild: 13000,
  variants: [
    { quant: 'Q8_0', card: 16, ram: 16, model: { repo: 'x/y', revision: 'r', path: 'essai.Q8_0.gguf', size: 9 } },
    {
      quant: 'Q6_K',
      card: 12,
      ram: 16,
      model: { repo: 'x/y', revision: 'r', path: 'essai.Q6_K.gguf', size: 7 },
      projector: { repo: 'x/y', revision: 'r', path: 'mmproj-essai.gguf', size: 3 },
    },
    { quant: 'Q4_K_M', card: 0, ram: 16, model: { repo: 'x/y', revision: 'r', path: 'essai.Q4_K_M.gguf', size: 5 } },
  ],
};

test('the version advised is the first of the table that holds in the card, the processor without one', () => {
  const at = (card, ram) => chooseVariant(TABLE_MODEL, { card, ram })?.quant ?? null;
  assert.equal(at(24 * GIB, 32 * GIB), 'Q8_0');
  // 12 GB as nvidia-smi says it (11.99 GiB).
  assert.equal(at(12282 * 1024 ** 2, 32 * GIB), 'Q6_K');
  assert.equal(at(8 * GIB, 32 * GIB), 'Q4_K_M');
  assert.equal(at(null, 32 * GIB), 'Q4_K_M');
  assert.equal(at(null, 8 * GIB), null);
  assert.equal(chooseVariant({ variants: [] }, { card: 24 * GIB, ram: 64 * GIB }), null);
});

test('the table holds what its publisher puts out: no GGUF of MiMo V2.6 by Xiaomi, nothing advised', async t => {
  const { root } = await fixture(t);
  const shipped = JSON.parse(await readFile(new URL('../lib/llm-advice.json', import.meta.url), 'utf8'));
  for (const model of shipped.models) {
    assert.match(model.page, /^https:\/\/huggingface\.co\//);
    for (const variant of model.variants) assert.ok(variant.model.sha256 && variant.model.size > 0, model.id);
  }
  const advice = new LlmAdvice({
    modelsDir: () => root,
    dataDir: root,
    hardware: async () => ({ card: 12 * GIB, ram: 32 * GIB }),
    engineBuild: async () => 12977,
  });
  assert.equal((await advice.view()).advice, null);
  await assert.rejects(advice.download(), { status: 404 });
});

test('the LLM advised: llama.cpp too old first, then its files land in LLMs of the folder of the models', async t => {
  const { root } = await fixture(t);
  const bytes = { 'essai.Q6_K.gguf': ggufBytes({ a: 'b' }), 'mmproj-essai.gguf': ggufBytes() };
  const variant = structuredClone(TABLE_MODEL.variants[1]);
  for (const source of [variant.model, variant.projector]) {
    source.size = bytes[source.path].length;
    source.sha256 = createHash('sha256').update(bytes[source.path]).digest('hex');
  }
  await writeFile(join(root, 'table.json'), JSON.stringify({ models: [{ ...TABLE_MODEL, variants: [variant] }] }));
  const asked = [];
  const server = createServer((req, res) => {
    asked.push(req.url);
    const name = decodeURIComponent(req.url.split('/').pop());
    res.end(bytes[name]);
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  let build = 12977;
  const advice = new LlmAdvice({
    tablePath: join(root, 'table.json'),
    modelsDir: () => join(root, 'Mes modèles'),
    dataDir: root,
    hardware: async () => ({ card: 12 * GIB, ram: 32 * GIB }),
    engineBuild: async () => build,
    fetchImpl: (url, options) => fetch(String(url).replace('https://huggingface.co', base), options),
  });
  advice.downloads.statfs = async () => ({ bavail: 100 * GIB, bsize: 1 });
  let view = (await advice.view()).advice;
  assert.deepEqual(
    [view.name, view.quant, view.bytes, view.vision, view.present, view.needsLlama, view.minBuild, view.build],
    [
      'Essai',
      'Q6_K',
      bytes['essai.Q6_K.gguf'].length + bytes['mmproj-essai.gguf'].length,
      true,
      false,
      true,
      13000,
      12977,
    ],
  );
  assert.equal(view.folder, join(root, 'Mes modèles', 'LLMs', 'Essai-9B'));
  await assert.rejects(advice.download(), { status: 409, message: /b13000/ });
  assert.deepEqual(asked, []);
  build = 13010;
  await advice.download();
  await advice.downloads.task;
  assert.equal(advice.downloads.status().state, 'done');
  assert.deepEqual(asked.sort(), ['/x/y/resolve/r/essai.Q6_K.gguf', '/x/y/resolve/r/mmproj-essai.gguf']);
  view = (await advice.view()).advice;
  assert.deepEqual([view.present, view.needsLlama], [true, false]);
  // Where the list of the LLMs finds it.
  const library = new ModelLibrary(join(root, 'models.json'), join(root, 'models'), {
    extra: () => [join(root, 'Mes modèles', 'LLMs')],
  });
  const found = (await library.scan()).detected;
  assert.equal(found.length, 1);
  assert.match(found[0].projectorPath, /mmproj-essai\.gguf$/);
});

test('/api/llm/advice answers without a block when nothing is advised, and a test can give its own', async t => {
  const { root, models } = await fixture(t);
  const given = {
    view: async () => ({ advice: { name: 'Essai' }, job: { state: 'idle' } }),
    download: async () => ({ state: 'running' }),
    cancel() {},
  };
  const { request } = await application(t, { dataDir: join(root, 'data'), modelsDir: models, llmAdvice: given });
  assert.equal((await request('llm/advice')).advice.name, 'Essai');
  assert.equal((await request('llm/advice/download', {})).state, 'running');
});
