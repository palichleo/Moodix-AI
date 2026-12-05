import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createApplication } from '../server.mjs';
import { fakeOpenRouter, fakeRunware } from './fixtures/fake-cloud.mjs';
import { CloudCreations } from '../lib/cloud/creations.mjs';
import { CloudLedger } from '../lib/cloud/ledger.mjs';
import { fileUrl, mayHaveLeft } from '../lib/cloud/http.mjs';
import { loadProviders } from '../lib/cloud/providers.mjs';
import { openRouterUrl } from '../lib/cloud/providers/openrouter.mjs';
import { ModelChoices, defaultsOf } from '../lib/model-choices.mjs';
import { ModelDirector } from '../lib/model-director.mjs';
import { cloudId } from '../lib/model-table.mjs';
import { ToolCatalog } from '../lib/tool-catalog.mjs';
import { CAPABLE } from '../lib/model-wording.mjs';

/**
 * (0.6.678, cloud-moteur) Les défauts trouvés par la relecture du 05/12 (claude_design/cloud/RELECTURE.md), un test
 * chacun : il échouait sur 318aaad, il passe après la correction. Contre de faux services, jamais une vraie clé.
 */
const folder = async t => {
  const path = await mkdtemp(join(tmpdir(), 'moodix-cloud-review-'));
  t.after(() => rm(path, { recursive: true, force: true, maxRetries: 5 }));
  return path;
};
const CONNECTION = '11111111-2222-4333-8444-555555555555';
async function openRouterAccount(data) {
  await mkdir(data, { recursive: true });
  const connection = {
    id: CONNECTION,
    name: 'OpenRouter',
    preset: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'vendor/model',
    vision: false,
    contextSize: 131072,
  };
  const listed = { version: 1, active: null, connections: [connection] };
  await writeFile(join(data, 'remote-llms.json'), JSON.stringify(listed));
  await writeFile(join(data, 'remote-llm-keys.json'), JSON.stringify({ [CONNECTION]: 'sk-or-test' }));
}
async function start(t, data, cloud = {}, { close = true } = {}) {
  const app = await createApplication({
    port: 0,
    dataDir: data,
    outputDir: join(data, 'output'),
    openUrl: () => {},
    cloud: { pollMs: 5, ...cloud },
  });
  if (close) t.after(() => app.close());
  const boot = await (await fetch(app.url + '/api/bootstrap')).json();
  const api = async (path, body) => {
    const response = await fetch(app.url + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + boot.token, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
    return { status: response.status, body: parsed };
  };
  return { app, api };
}
const ACCORD = { adult: true, understood: true, cap: 10 };
const conversation = randomUUID();
const ask = (api, args, name = 'create_video') =>
  api('/api/tools/action', {
    studio: true,
    conversationId: conversation,
    name,
    arguments: { prompt: 'A red fox runs through snow.', workflow: 'Seedance 2.0 Mini', duration: 5, ...args },
  });
const go = (api, proposal) =>
  api('/api/tools/execute', {
    requestId: proposal.requestId,
    approvalToken: proposal.approvalToken,
    permission: 'once',
    cloudAgreement: proposal.cloud.agreement,
  });
async function finished(api) {
  // (Sous la charge de la suite complète : jusqu'à 30 s.)
  for (const until = Date.now() + 30000; Date.now() < until; ) {
    const job = (await api('/api/tools/job')).body;
    if (job && ['done', 'error', 'cancelled'].includes(job.state)) return job;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw Error('travail jamais fini');
}
async function openRouterApp(t, options = {}) {
  const fake = await fakeOpenRouter(options);
  t.after(fake.close);
  const data = await folder(t);
  await openRouterAccount(data);
  const { app, api } = await start(t, data, { bases: { openrouter: fake.base }, ...(options.cloud ?? {}) }, options);
  await api('/api/cloud/creations', { account: 'openrouter', on: true, accord: ACCORD });
  await api('/api/cloud/models', { model: 'cloud:seedance-2-0-mini', added: true });
  await api('/api/cloud/models', { model: 'cloud:seedream-5-5', added: true });
  return { fake, data, app, api };
}

test('C1 : deux « Générer » simultanés avec le même accord : un seul envoi', async t => {
  const { fake, api } = await openRouterApp(t);
  const proposal = (await ask(api, {})).body;
  const answers = await Promise.all([go(api, proposal), go(api, proposal)]);
  assert.deepEqual(answers.map(answer => answer.status).sort(), [202, 409]);
  assert.equal((await finished(api)).state, 'done');
  assert.equal(fake.log.filter(line => line.method === 'POST' && line.path === '/api/v1/videos').length, 1);
  // Deux propositions différentes lancées ensemble : une seule part, « une création à la fois » tient.
  const [one, two] = [(await ask(api, {})).body, (await ask(api, {})).body];
  const both = await Promise.all([go(api, one), go(api, two)]);
  assert.deepEqual(both.map(answer => answer.status).sort(), [202, 409]);
  await finished(api);
  assert.equal(fake.log.filter(line => line.method === 'POST' && line.path === '/api/v1/videos').length, 2);
});

test('C2 : Runware, le prix accordé est celui de la vidéo envoyée (720p), par le vrai chemin', async t => {
  const fake = await fakeRunware({ polls: 0 });
  t.after(fake.close);
  const data = await folder(t);
  const { api } = await start(t, data, { bases: { runware: fake.base }, catalogBases: { runware: fake.catalogBase } });
  await api('/api/cloud/key', { account: 'runware', key: 'rw-test' });
  await api('/api/cloud/creations', { account: 'runware', on: true, accord: { ...ACCORD, cap: null } });
  await api('/api/cloud/models', { model: 'cloud:seedance-2-0-mini', added: true });
  const proposal = (await ask(api, {})).body;
  // 0,08168 $/s en 720p × 5 s (et non 0,03798 $/s, le tarif 480p).
  assert.ok(Math.abs(proposal.cloud.price - 0.4084) < 1e-6, String(proposal.cloud.price));
  await go(api, proposal);
  const job = await finished(api);
  assert.equal(job.state, 'done', job.error);
  const task = fake.log.find(line => line.method === 'POST' && line.body?.[0]?.taskType === 'videoInference').body[0];
  assert.deepEqual([task.width, task.height], [1280, 720]);
  assert.ok(Math.abs(job.record.parameters.cloud.price - job.record.parameters.cloud.cost) < 0.01);
});

test('H2 : un modèle nommé passe avant le défaut ; jamais un modèle payant à la place d’un modèle nommé', async t => {
  const shipped = fileURLToPath(new URL('../runner/workflows/', import.meta.url)),
    workflows = [];
  for (const file of (await readdir(shipped)).filter(name => name.endsWith('.json')).sort())
    workflows.push({ ...JSON.parse(await readFile(join(shipped, file), 'utf8')), ready: true, builtin: true });
  const seedance = {
    account: 'openrouter',
    providerModel: 'bytedance/seedance-2.0-mini',
    name: 'ByteDance: Seedance 2.0 Mini',
    media: 'video',
    description: 'A video model.',
    uses: {
      create_video: {
        roles: { start_image: 1 },
        media: { start_image: ['image'] },
        apart: [],
        needs: [],
        fromComputer: { video: false, audio: false },
        durations: { min: 4, max: 15 },
        formats: ['16:9'],
      },
    },
  };
  const wan = { ...seedance, providerModel: 'alibaba/wan-2.2', name: 'Alibaba: Wan 2.2' };
  const choices = new ModelChoices(await folder(t)),
    cloud = {
      creating: async () => true,
      models: async () => [seedance, wan],
      priceAll: async entries => entries.forEach(entry => Object.assign(entry, { priceFrom: 0.38 })),
    },
    director = new ModelDirector({ workflows: { list: async () => workflows }, choices, cloud });
  await choices.setAdded(cloudId(seedance.name), true);
  await choices.setAdded(cloudId(wan.name), true);
  await choices.setDefault('video', cloudId(seedance.name));
  // Le modèle de chat nomme LTX 2.5 par son nom : le routeur d'avant, jamais Seedance payant.
  assert.equal(await director.steer({ verb: 'create_video', args: { prompt: 'x', workflow: 'LTX 2.5' } }), null);
  // Un défaut local (pi H3) ne remplace pas non plus un modèle nommé par son nom.
  await choices.setDefault('video', workflows.find(item => item.name === 'pi H3').id);
  assert.equal(await director.steer({ verb: 'create_video', args: { prompt: 'x', workflow: 'LTX 2.5' } }), null);
  // Un nom que personne ne porte : le routeur d'avant répond (son erreur), jamais un défaut à sa place.
  assert.equal(await director.steer({ verb: 'create_video', args: { prompt: 'x', workflow: 'Inconnu' } }), null);
  // Un modèle cloud qui porte le nom d'un modèle local : le local garde son nom, le cloud se nomme « (CLOUD) ».
  const localWan = { prompt: 'x', workflow: 'Wan 2.2', start_image: { image: 0 } };
  assert.equal(await director.steer({ verb: 'create_video', args: localWan }), null);
  const cloudWan = await director.steer({
    verb: 'create_video',
    args: { prompt: 'x', workflow: 'Wan 2.2 (CLOUD)', start_image: { image: 0 } },
  });
  assert.equal(cloudWan.cloud.id, cloudId(wan.name));
  const catalog = new ToolCatalog({ list: async () => workflows });
  const tools = await director.adapt(await catalog.definitions(undefined, { wording: CAPABLE }), { capable: true });
  const names = tools.find(tool => tool.function.name === 'create_video').function.parameters.properties.workflow.enum;
  assert.ok(names.includes('Wan 2.2') && names.includes('Wan 2.2 (CLOUD)'));
});

test('H3 : Runware, une tâche refusée dans `errors` est ratée, dite et non comptée', async t => {
  const fake = await fakeRunware({ polls: 0 });
  t.after(fake.close);
  const runware = (await loadProviders()).get('runware');
  const models = await runware.models({ catalogBase: fake.catalogBase, detailed: ['bytedance:seedance@2.0-mini'] });
  const seedance = models.find(model => model.providerModel === 'bytedance:seedance@2.0-mini');
  const asked = { key: 'rw-test', base: fake.base, model: seedance };
  const sent = await runware.submit({ ...asked, request: { prompt: 'REJECT', seconds: 5, inputs: {} } });
  const polled = await runware.poll({ ...asked, job: sent.job });
  assert.equal(polled.state, 'failed');
  assert.match(polled.error, /Blocked by moderation/);
  await assert.rejects(runware.submit({ ...asked, request: { prompt: 'REFUSE', seconds: 5, inputs: {} } }), error =>
    /refuse un réglage/.test(runware.failure(error, { name: 'Seedance' }).message),
  );
  // De bout en bout : l'erreur, et rien au registre.
  const data = await folder(t);
  const { api } = await start(t, data, { bases: { runware: fake.base }, catalogBases: { runware: fake.catalogBase } });
  await api('/api/cloud/key', { account: 'runware', key: 'rw-test' });
  await api('/api/cloud/creations', { account: 'runware', on: true, accord: { ...ACCORD, cap: null } });
  await api('/api/cloud/models', { model: 'cloud:seedance-2-0-mini', added: true });
  await go(api, (await ask(api, { prompt: 'REJECT this' })).body);
  const job = await finished(api);
  assert.equal(job.state, 'error');
  assert.match(job.error, /Blocked by moderation/);
  assert.equal((await api('/api/cloud')).body.month.label, '0,00 $');
});

test('H4 : une connexion coupée après l’envoi : « a pu partir », comptée au prix accordé', async t => {
  assert.equal(mayHaveLeft(new DOMException('délai', 'TimeoutError')), true);
  assert.equal(mayHaveLeft(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })), true);
  assert.equal(mayHaveLeft(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })), false);
  const openrouter = (await loadProviders()).get('openrouter');
  assert.equal(openrouter.failure(new DOMException('délai', 'TimeoutError')).sent, true);
  const { api } = await openRouterApp(t);
  const proposal = (await ask(api, { prompt: 'HANG please', workflow: 'Seedream 5.5' }, 'create_image')).body;
  assert.ok(proposal.cloud, JSON.stringify(proposal));
  await go(api, proposal);
  const job = await finished(api);
  assert.equal(job.state, 'error');
  assert.match(job.error, /a pu partir et être facturée/);
  // (Relecture 2, R2-9 : le prix accordé est celui de la variante la plus chère, 0,035 $.)
  assert.equal((await api('/api/cloud')).body.month.label, '0,04 $');
});

test('M1, M2, B4 : le son en mp3, l’adresse régionale d’OpenRouter, le prix des images', async t => {
  const openrouter = (await loadProviders()).get('openrouter');
  assert.equal(openrouter.body({ media: 'audio', providerModel: 'x' }, { prompt: 'rain' }).response_format, 'mp3');
  const base = 'https://openrouter.ai/api/v1';
  assert.equal(openRouterUrl('https://eu.openrouter.ai/api/v1/videos/x', base), true);
  assert.equal(openRouterUrl('http://eu.openrouter.ai/api/v1/videos/x', base), false);
  assert.equal(openRouterUrl('https://openrouter.ai.evil.example/x', base), false);
  const image = (pricings, inputs = {}) =>
    openrouter.estimate({ media: 'image', price: { kind: 'image', pricings } }, { inputs });
  const cheap = [{ billable: 'output_image', unit: 'image', cost_usd: 0.02 }];
  const dear = [
    { billable: 'output_image', unit: 'image', cost_usd: 0.03 },
    { billable: 'input_reference', unit: 'image', cost_usd: 0.01 },
  ];
  assert.ok(Math.abs(image([cheap, dear], { reference: 2 }).usd - 0.05) < 1e-9);
  assert.equal(image([[{ billable: 'output_image', unit: 'megapixel', cost_usd: 0.01 }]]), null);
});

test('M3 : un défaut CLOUD sans prix publié n’est pas accepté, et ne bloque jamais l’usage', async t => {
  const { api } = await openRouterApp(t);
  await api('/api/cloud/models', { model: 'cloud:k3-edit', added: true });
  const refused = await api('/api/capabilities/default', { usage: 'image_edit', model: 'cloud:k3-edit' });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /Prix inconnu avant la création/);
  const entries = [{ id: 'cloud:k', where: 'cloud', ready: false, usages: ['image_edit'], offered: true }];
  const defaults = defaultsOf(entries, { defaults: { image_edit: 'cloud:k' }, words: {}, added: [], offered: {} });
  assert.equal(defaults.image_edit.explicit, false);
  assert.equal(defaults.image_edit.lost, 'cloud:k');
});

test('M4, B8 : une série dite, une prise CLOUD non refaite', async t => {
  const { api } = await openRouterApp(t);
  const series = (await ask(api, { workflow: 'Seedream 5.5', series: ['a cat', 'a dog'] }, 'create_image')).body;
  assert.ok(
    series.notes.some(note => note.startsWith('En CLOUD, une création à la fois : seule la première image')),
    JSON.stringify(series.notes),
  );
  await go(api, (await ask(api, {})).body);
  const job = await finished(api);
  const remade = await api('/api/tools/remake', { conversationId: job.record.conversationId, id: job.record.id });
  assert.equal(remade.status, 400);
  assert.match(remade.body.error, /^Une prise CLOUD ne se refait pas encore/);
});

test('M4, B1, B2, B3 : images citées, image d’une vidéo, propositions bornées, limite par message', async t => {
  const fake = await fakeOpenRouter();
  t.after(fake.close);
  const data = await folder(t);
  const cloud = new CloudCreations({
    dataDir: data,
    outputDir: join(data, 'output'),
    remotes: { provider: async () => ({ key: 'sk-or-test' }) },
    gallery: null,
    bases: { openrouter: fake.base },
  });
  await cloud.setCreations('openrouter', true, ACCORD);
  const runtime = { pending: new Map(), turns: new Map(), getConfig: () => ({ maxIterations: 2 }), now: () => 0 };
  const entry = {
    id: 'cloud:seedance-2-0-mini',
    name: 'Seedance 2.0 Mini',
    limits: [],
    routes: [{ account: 'openrouter', providerModel: 'bytedance/seedance-2.0-mini' }],
  };
  const call = { id: 'c', function: { name: 'create_video', arguments: '{}' } };
  const propose = (args, cited = []) =>
    cloud.propose(runtime, {
      call,
      entry,
      args: { prompt: 'x', duration: 5, ...args },
      conversationId: conversation,
      turnId: 't',
      messages: [],
      cited,
    });
  // (B1) Une image d'une vidéo de référence (`frame`) : refusée avant le prix, jamais après le clic.
  await assert.rejects(propose({ start_image: { resource: 'r2', frame: 1 } }), /image tirée d’une vidéo/);
  const cited = await propose({}, [{ id: 'r1', label: '#ref1', reference: 1 }]);
  assert.ok(cited.notes.some(note => note.startsWith('#ref1 n’est pas transmise')), JSON.stringify(cited.notes));
  for (let i = 0; i < 40; i++) await propose({});
  assert.ok([...runtime.pending.values()].filter(held => held.cloud).length <= 32);
  runtime.turns.set('t', 2);
  const last = await propose({});
  await assert.rejects(
    cloud.execute(runtime, {
      requestId: last.requestId,
      permission: 'once',
      approvalToken: last.approvalToken,
      cloudAgreement: last.cloud.agreement,
    }),
    /limite de générations/,
  );
});

test('M5 : fermer Moodix n’attend pas une requête CLOUD sans réponse', async t => {
  const { app, api } = await openRouterApp(t, { close: false });
  await go(api, (await ask(api, { prompt: 'SLOW please', workflow: 'Seedream 5.5' }, 'create_image')).body);
  await new Promise(resolve => setTimeout(resolve, 100));
  const began = Date.now();
  await app.close();
  assert.ok(Date.now() - began < 5000, `fermé en ${Date.now() - began} ms`);
});

test('M6 : un fichier à une adresse interne, ou d’un autre genre, n’est jamais rangé', async t => {
  assert.equal(fileUrl('https://cdn.example.com/v.mp4'), true);
  const refused = [
    'http://cdn.example.com/v.mp4',
    'https://192.168.1.5/v.mp4',
    'https://127.0.0.1/v',
    'https://localhost/v',
  ];
  for (const url of refused)
    assert.equal(fileUrl(url), false, url);
  const runware = (await loadProviders()).get('runware');
  const inside = { videoURL: 'https://169.254.169.254/latest' };
  await assert.rejects(runware.result(inside, { media: 'video' }), /adresse refusée/);
  const { api, data } = await openRouterApp(t);
  await go(api, (await ask(api, { prompt: 'HTML instead' })).body);
  const job = await finished(api);
  assert.equal(job.state, 'error');
  assert.match(job.error, /pas du genre attendu/);
  assert.deepEqual(await readdir(join(data, 'output', 'video')).catch(() => []), []);
});

test('M7 : un registre illisible est gardé de côté, dit, et les créations attendent', async t => {
  const { api, data } = await openRouterApp(t);
  await writeFile(join(data, 'cloud-spending.json'), '{ pas du json');
  const refused = await ask(api, {});
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /registre des dépenses CLOUD ne se lisait plus/);
  assert.ok((await readdir(data)).some(name => /^cloud-spending\.bad-.+\.json$/.test(name)));
  assert.ok((await api('/api/cloud')).body.setAside);
  await api('/api/cloud/spending/seen', {});
  assert.equal((await ask(api, {})).status, 200);
  const ledger = new CloudLedger(await folder(t));
  assert.equal((await ledger.totals()).setAside, undefined);
});

test('M8 : le Studio ne lit jamais le catalogue ; un catalogue périmé sert pendant sa relecture', async t => {
  let asked = 0;
  const director = new ModelDirector({
    workflows: { list: async () => [] },
    choices: { read: async () => ({ defaults: { video: 'x' }, words: {}, added: [], offered: {} }) },
    cloud: { creating: async () => true, models: async () => (asked++, []) },
  });
  await director.firsts();
  assert.equal(asked, 0);
  const fake = await fakeOpenRouter();
  t.after(fake.close);
  const data = await folder(t);
  const cloud = new CloudCreations({
    dataDir: data,
    outputDir: join(data, 'output'),
    remotes: { provider: async () => ({ key: 'sk-or-test' }) },
    bases: { openrouter: fake.base },
    catalogTtlMs: 0,
  });
  const first = await cloud.catalogOf('openrouter');
  assert.ok(first.length);
  fake.delay = 3000;
  const began = Date.now();
  const stale = await cloud.catalogOf('openrouter', [], { wait: false });
  assert.ok(Date.now() - began < 500);
  assert.equal(stale.length, first.length);
});

test('B5, B7 : un son Runware dit sa durée ; deux noms longs restent deux modèles', async t => {
  const fake = await fakeRunware();
  t.after(fake.close);
  const runware = (await loadProviders()).get('runware');
  const models = await runware.models({ catalogBase: fake.catalogBase, detailed: ['mirelo:1@1'] });
  const mirelo = models.find(model => model.providerModel === 'mirelo:1@1');
  assert.deepEqual(mirelo.uses.create_audio.durations, { min: 1, max: 10 });
  assert.equal(runware.body(mirelo, { prompt: 'rain', seconds: 10, inputs: {} }).duration, 10);
  assert.notEqual(
    cloudId('A very long model name for testing purposes version one'),
    cloudId('A very long model name for testing purposes version two'),
  );
});
