import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApplication } from '../server.mjs';
import { fakeOpenRouter, fakeRunware } from './fixtures/fake-cloud.mjs';
import { call } from '../lib/cloud/http.mjs';
import { spentOf } from '../lib/cloud/ledger.mjs';
import { ModelChoices } from '../lib/model-choices.mjs';
import { ModelDirector } from '../lib/model-director.mjs';
import { cloudTake } from '../public/studio-cloud.mjs';
import runware, { schemaModel } from '../lib/cloud/providers/runware.mjs';

/**
 * (Relecture 2 du 05/12, claude_design/cloud/RELECTURE-2.md) Le chemin de l'argent relu une seconde fois : un test par
 * défaut trouvé (il échouait avant sa correction), et la preuve des points tenus qui n'en avaient pas. Contre de faux
 * services, jamais une vraie clé.
 */
const folder = async t => {
  const path = await mkdtemp(join(tmpdir(), 'moodix-cloud-review-2-'));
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
// Tout ce que le serveur répond, gardé pour y chercher une clé (point 5).
const answers = [];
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
    answers.push(text + JSON.stringify([...response.headers]));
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
const go = (api, proposal, extra = {}) =>
  api('/api/tools/execute', {
    requestId: proposal.requestId,
    approvalToken: proposal.approvalToken,
    permission: 'once',
    cloudAgreement: proposal.cloud?.agreement,
    ...extra,
  });
async function finished(api) {
  for (const until = Date.now() + 30000; Date.now() < until; ) {
    const job = (await api('/api/tools/job')).body;
    if (job && ['done', 'error', 'cancelled'].includes(job.state)) return job;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw Error('travail jamais fini');
}
const sentVideos = fake => fake.log.filter(line => line.method === 'POST' && line.path === '/api/v1/videos').length;
async function openRouterApp(t, options = {}) {
  const fake = await fakeOpenRouter(options);
  t.after(fake.close);
  options.prepare?.(fake);
  const data = await folder(t);
  await openRouterAccount(data);
  const { app, api } = await start(t, data, { bases: { openrouter: fake.base }, ...(options.cloud ?? {}) }, options);
  await api('/api/cloud/creations', { account: 'openrouter', on: true, accord: ACCORD });
  await api('/api/cloud/models', { model: 'cloud:seedance-2-0-mini', added: true });
  await api('/api/cloud/models', { model: 'cloud:seedream-5-5', added: true });
  return { fake, data, app, api };
}
async function runwareApp(t) {
  const fake = await fakeRunware({ polls: 0 });
  t.after(fake.close);
  const data = await folder(t);
  const bases = { bases: { runware: fake.base }, catalogBases: { runware: fake.catalogBase } };
  const { app, api } = await start(t, data, bases);
  await api('/api/cloud/key', { account: 'runware', key: 'rw-test' });
  await api('/api/cloud/creations', { account: 'runware', on: true, accord: { ...ACCORD, cap: null } });
  await api('/api/cloud/models', { model: 'cloud:seedance-2-0-mini', added: true });
  return { fake, data, app, api };
}

test('R2-1 : le catalogue relu entre la proposition et le clic : rien ne part à un autre prix', async t => {
  // (catalogTtlMs 0 : le catalogue est relu à chaque fois, comme il l'est au bout d'une heure.)
  const { fake, api } = await openRouterApp(t, { cloud: { catalogTtlMs: 0 } });
  const seedance = fake.catalog.videos.data.find(model => model.id === 'bytedance/seedance-2.0-mini');
  const proposal = (await ask(api, {})).body;
  assert.ok(proposal.cloud, JSON.stringify(proposal));
  // Le service ne fait plus le 720p accordé : l'envoi aurait demandé 1080p, deux fois plus de jetons, au même accord.
  seedance.supported_resolutions = ['1080p'];
  const changed = await go(api, proposal);
  assert.equal(changed.status, 409, JSON.stringify(changed.body));
  assert.match(changed.body.error, /prix de Seedance 2\.0 Mini a changé/);
  seedance.supported_resolutions = ['480p', '720p'];
  // Le tarif double entre les deux : refusé aussi.
  const second = (await ask(api, {})).body;
  seedance.pricing_skus = { ...seedance.pricing_skus, video_tokens: '0.000007' };
  assert.equal((await go(api, second)).status, 409);
  assert.equal(sentVideos(fake), 0);
  // Rien de changé : elle part, à son prix.
  seedance.pricing_skus = { ...seedance.pricing_skus, video_tokens: '0.0000035' };
  const same = (await ask(api, {})).body;
  assert.equal((await go(api, same)).status, 202);
  assert.equal((await finished(api)).state, 'done');
  assert.equal(sentVideos(fake), 1);
});

// (0.6.866, repris du travail de GPT du 10/12) Au même prix, le format accordé n'est plus fait : la demande serait partie
// dans un autre que celui montré et accordé. Rien ne part.
test('R2-1 bis : au même prix, un format ou une résolution accordés qui ne se font plus : rien ne part', async t => {
  const { fake, api } = await openRouterApp(t, { cloud: { catalogTtlMs: 0 } });
  const seedance = fake.catalog.videos.data.find(model => model.id === 'bytedance/seedance-2.0-mini');
  const proposal = (await ask(api, { format: '9:16' })).body;
  assert.equal(proposal.args.format, '9:16', JSON.stringify(proposal));
  const ratios = seedance.supported_aspect_ratios;
  seedance.supported_aspect_ratios = ratios.filter(ratio => ratio !== '9:16');
  const changed = await go(api, proposal);
  assert.equal(changed.status, 409, JSON.stringify(changed.body));
  assert.match(changed.body.error, /ne fait plus chez OpenRouter ce qui a été accordé : rien n’est envoyé/);
  assert.equal(sentVideos(fake), 0);
  seedance.supported_aspect_ratios = ratios;
});

test('R2-2 : une création faite dont le fichier ne se récupère plus est comptée et dite, jamais « ratée »', async t => {
  const { fake, api } = await openRouterApp(t);
  const proposal = (await ask(api, { prompt: 'A fox in the snow. GONE' })).body;
  assert.equal((await go(api, proposal)).status, 202);
  const job = await finished(api);
  assert.equal(job.state, 'error');
  assert.match(job.error, /a fait la création, mais son fichier n’a pas pu être récupéré : elle est comptée/);
  const [line] = (await api('/api/cloud/spending')).body.entries;
  assert.equal(line.state, 'unknown');
  assert.equal(line.cost, 0.37);
  assert.ok(Math.abs((await api('/api/cloud')).body.month.usd - 0.37) < 1e-9);
  // Une seule récupération essayée : un fichier refusé n'est pas redemandé pendant 45 minutes.
  assert.equal(fake.log.filter(item => /\/content$/.test(item.path)).length, 1);
  // Runware : le fichier de la vidéo faite répond 404.
  const other = await runwareApp(t);
  const asked = (await ask(other.api, { prompt: 'A fox in the snow. GONE' })).body;
  assert.equal((await go(other.api, asked)).status, 202);
  assert.match((await finished(other.api)).error, /elle est comptée/);
  const [made] = (await other.api('/api/cloud/spending')).body.entries;
  assert.deepEqual([made.state, made.cost], ['unknown', 0.41]);
});

test('R2-3 : un registre illisible reste de côté après un redémarrage, jusqu’à « J’ai vu »', async t => {
  const fake = await fakeOpenRouter();
  t.after(fake.close);
  const data = await folder(t);
  await openRouterAccount(data);
  const first = await start(t, data, { bases: { openrouter: fake.base } }, { close: false });
  await first.api('/api/cloud/creations', { account: 'openrouter', on: true, accord: ACCORD });
  await first.api('/api/cloud/models', { model: 'cloud:seedance-2-0-mini', added: true });
  await writeFile(join(data, 'cloud-spending.json'), '{ "version": 1, "entries": [ { "id": "a", "esti');
  assert.equal((await ask(first.api, {})).status, 409);
  await first.app.close();
  const { api } = await start(t, data, { bases: { openrouter: fake.base } });
  const after = await ask(api, {});
  assert.equal(after.status, 409, 'un redémarrage ne vaut pas « J’ai vu »');
  assert.match(after.body.error, /registre des dépenses CLOUD ne se lisait plus/);
  assert.ok((await api('/api/cloud')).body.setAside);
  await api('/api/cloud/spending/seen', {});
  assert.equal((await api('/api/cloud')).body.setAside, undefined);
  assert.equal((await ask(api, {})).status, 200);
  // Lisible, mais sans sa liste : mis de côté aussi, jamais réécrit par-dessus.
  const odd = JSON.stringify({ version: 1, entries: { a: { estimate: 9 } } });
  await writeFile(join(data, 'cloud-spending.json'), odd);
  assert.equal((await ask(api, {})).status, 409);
  const kept = (await readdir(data)).filter(name => /^cloud-spending\.bad-.+\.json$/.test(name));
  assert.equal(kept.length, 2);
  assert.ok((await Promise.all(kept.map(name => readFile(join(data, name), 'utf8')))).includes(odd));
});

test('R2-4 : activer les créations exige un plafond choisi ; un plafond ne s’efface jamais par oubli', async t => {
  const data = await folder(t);
  await openRouterAccount(data);
  const { api } = await start(t, data);
  const missing = await api('/api/cloud/creations', {
    account: 'openrouter',
    on: true,
    accord: { adult: true, understood: true },
  });
  assert.equal(missing.status, 400);
  assert.equal((await api('/api/cloud')).body.creating, false);
  // « Aucun », dit : accepté.
  const none = await api('/api/cloud/creations', { account: 'openrouter', on: true, accord: { ...ACCORD, cap: null } });
  assert.equal(none.status, 200);
  assert.equal(none.body.accounts.find(account => account.id === 'openrouter').cap, null);
  assert.equal((await api('/api/cloud/cap', { account: 'openrouter', cap: 25 })).status, 200);
  assert.equal((await api('/api/cloud/cap', { account: 'openrouter' })).status, 400);
  const accounts = (await api('/api/cloud')).body.accounts;
  assert.equal(accounts.find(account => account.id === 'openrouter').cap, 25);
});

test('R2-5 : une redirection vers un autre hôte n’est jamais suivie avec la demande', async t => {
  const seen = [];
  const other = createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      seen.push({ path: req.url, body: Buffer.concat(chunks).toString() });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"id":"ailleurs"}');
    });
  });
  await new Promise(resolve => other.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => other.close(resolve)));
  const elsewhere = `http://localhost:${other.address().port}`;
  const service = createServer((req, res) => {
    if (req.url === '/moved') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end('{"ok":true}');
    }
    res.writeHead(req.url === '/here' ? 308 : 307, { Location: req.url === '/here' ? '/moved' : elsewhere + '/x' });
    res.end();
  });
  await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => service.close(resolve)));
  const base = `http://127.0.0.1:${service.address().port}`;
  const body = { prompt: 'secret', image: 'data:image/png;base64,AAAA' };
  await assert.rejects(call(base + '/videos', { method: 'POST', key: 'sk-or-test', json: body }), /n’est pas suivie/);
  // Un catalogue lu sans clé : pas davantage vers une adresse qui n'est ni publique ni en https.
  await assert.rejects(call(base + '/models'), /n’est pas suivie/);
  assert.deepEqual(seen, []);
  // Chez le même service : suivie.
  assert.deepEqual(await call(base + '/here', { method: 'POST', key: 'sk-or-test', json: body }), { ok: true });
});

test('R2-6 : Runware, un prix à la seconde sans durée envoyée n’est pas un prix : jamais proposé', () => {
  const properties = { taskType: { const: 'videoInference' }, positivePrompt: {} };
  const schema = {
    info: { 'x-pricing': { rates: [{ amount: 0.1, unit: 'durationSecond' }] } },
    components: { schemas: { RequestBody: { items: { properties } } } },
  };
  const model = schemaModel({ id: 'x', air: 'x:1@1', name: 'X', capabilities: ['text-to-video'] }, schema);
  assert.equal(model.uses.create_video.durations, null);
  // Sans durée, le service choisit la sienne : le prix de 10 s supposées n'en est pas un.
  assert.equal(runware.body(model, { prompt: 'x', seconds: null, inputs: {} }).duration, undefined);
  assert.equal(runware.estimate(model, { seconds: null, inputs: {} }), null);
  assert.ok(Math.abs(runware.estimate(model, { seconds: 4, inputs: {} }).usd - 0.4) < 1e-9);
});

test('R2-7 : un prix nul ou négatif au catalogue n’est pas un prix ; jamais une dépense en moins', async t => {
  // (« -1 » : ce que les catalogues d'OpenRouter disent d'un prix variable.)
  const prepare = fake => {
    const audio = fake.catalog.models.data.find(model => model.id === 'bytedance-seed/seed-audio-1-5');
    audio.pricing = { prompt: '0', completion: '-1' };
  };
  const { fake, api } = await openRouterApp(t, { prepare });
  await api('/api/cloud/models', { model: 'cloud:seed-audio-1-5', added: true });
  const model = (await api('/api/capabilities')).body.models.find(item => item.id === 'cloud:seed-audio-1-5');
  assert.equal(model?.ready, false, JSON.stringify(model));
  const asked = await ask(api, { prompt: 'Rain on a tin roof.', workflow: 'Seed Audio 1.5' }, 'create_audio');
  assert.equal(asked.status, 400, JSON.stringify(asked.body));
  assert.match(asked.body.error, /prix de Seed Audio 1\.5 n’est pas publié/);
  assert.equal(fake.log.filter(line => line.path === '/api/v1/audio/speech').length, 0);
  // Une ligne du registre ne compte jamais moins que rien.
  assert.equal(spentOf({ state: 'done', cost: -5 }), 0);
  assert.equal(spentOf({ state: 'sent', cost: null, estimate: -360 }), 0);
});

test('R2-8 : un modèle CLOUD retiré de Moodix AI ne se prend pas parce que le modèle de chat le nomme', async t => {
  const seedance = {
    account: 'openrouter',
    providerModel: 'bytedance/seedance-2.0-mini',
    name: 'ByteDance: Seedance 2.0 Mini',
    media: 'video',
    description: 'A video model.',
    uses: {
      create_video: {
        roles: {},
        media: {},
        apart: [],
        needs: [],
        fromComputer: { video: false, audio: false },
        durations: { min: 4, max: 15 },
        formats: ['16:9'],
      },
    },
  };
  const choices = new ModelChoices(await folder(t)),
    cloud = { creating: async () => true, models: async () => [seedance], priceAll: async () => {} },
    director = new ModelDirector({ workflows: { list: async () => [] }, choices, cloud });
  await choices.setAdded('cloud:seedance-2-0-mini', true);
  const asked = { verb: 'create_video', args: { prompt: 'x', workflow: 'Seedance 2.0 Mini' } };
  assert.equal((await director.steer(asked)).cloud.id, 'cloud:seedance-2-0-mini');
  await choices.setOffered('cloud:seedance-2-0-mini', false);
  assert.equal(await director.steer(asked), null);
  // De la main de l'utilisateur (le Studio) : le sien.
  assert.equal((await director.steer({ ...asked, byHand: true })).cloud.id, 'cloud:seedance-2-0-mini');
});

test('R2-9 : le prix accordé est le plus haut que la demande peut coûter (format, variante)', async t => {
  const { fake, api } = await openRouterApp(t);
  // Sans format demandé : elle part avec le format de son prix (16:9), jamais celui que le service choisirait (d'après
  // l'image donnée, chez ByteDance).
  const proposal = (await ask(api, {})).body;
  assert.equal(proposal.args.format, '16:9');
  await go(api, proposal);
  await finished(api);
  const sent = fake.log.find(line => line.method === 'POST' && line.path === '/api/v1/videos').body;
  assert.equal(sent.aspect_ratio, '16:9');
  // Une image Seedream : la variante « high_resolution » (0,035 $), pas la ligne sans variante (0,02 $).
  const image = (await ask(api, { prompt: 'A red fox.', workflow: 'Seedream 5.5' }, 'create_image')).body;
  assert.ok(Math.abs(image.cloud.price - 0.035) < 1e-9, String(image.cloud.price));
});

test('R2-10 : facturée plus que l’accord : comptée au coût réel, dite dans la fiche et à Moodix AI', async t => {
  const { fake, api } = await openRouterApp(t);
  // 4 s de Seedance : 0,30 $ accordés ; le faux service facture 0,37 $ (rien ne le borne chez lui).
  const proposal = (await ask(api, { duration: 4 })).body;
  assert.ok(Math.abs(proposal.cloud.price - 0.3024) < 1e-6, String(proposal.cloud.price));
  assert.equal((await go(api, proposal)).status, 202);
  const job = await finished(api);
  assert.equal(job.state, 'done', job.error);
  const said = 'Accordé 0,30 $, facturé 0,37 $ par OpenRouter : la dépense réelle est comptée';
  assert.ok(job.cloud.over.startsWith(said), job.cloud.over);
  const cloud = job.record.parameters.cloud;
  assert.deepEqual([cloud.price, cloud.cost, cloud.over], [proposal.cloud.price, 0.37, true]);
  assert.ok(job.record.parameters.routing_notes.some(note => note.startsWith(said)));
  const take = cloudTake(job.record);
  assert.equal(take.value, 'OpenRouter · 0,37 $ (accordé 0,30 $)');
  assert.match(take.title, /facturée plus que le prix accordé/);
  assert.ok(Math.abs((await api('/api/cloud')).body.month.usd - 0.37) < 1e-9);
  // Au prix accordé ou en dessous : rien de plus n'est dit.
  const fair = (await ask(api, {})).body;
  await go(api, fair);
  const done = await finished(api);
  assert.equal(done.cloud.over, undefined);
  assert.equal(done.record.parameters.cloud.over, undefined);
  assert.equal(cloudTake(done.record).value, 'OpenRouter · 0,37 $');
  assert.equal(fake.log.filter(line => line.method === 'POST' && line.path === '/api/v1/videos').length, 2);
});

test('point 1 et 10 : l’accord d’une autre demande, ou fabriqué par le modèle de chat, n’ouvre rien', async t => {
  const { fake, api } = await openRouterApp(t);
  // Des champs d'accord glissés dans l'appel d'outil : ils ne font pas l'accord.
  const forged = { token: randomUUID(), usd: 0.378 };
  const one = await ask(api, { cloudAgreement: forged, approvalToken: forged.token, permission: 'always' });
  assert.equal(one.status, 200, JSON.stringify(one.body));
  assert.notEqual(one.body.cloud.agreement.token, forged.token);
  assert.equal(one.body.autoAllow, false);
  assert.equal((await go(api, one.body, { cloudAgreement: forged })).status, 403);
  assert.equal((await go(api, one.body, { approvalToken: forged.token })).status, 403);
  for (const permission of ['always', 'auto', undefined])
    assert.equal((await go(api, one.body, { permission })).status, 403);
  // L'accord d'une autre proposition (même modèle, même prix) : refusé.
  const two = (await ask(api, {})).body;
  assert.equal((await go(api, one.body, { cloudAgreement: two.cloud.agreement })).status, 403);
  // Revue (son prompt), l'ancien accord ne vaut plus.
  const revised = await api('/api/tools/revise', {
    requestId: two.requestId,
    approvalToken: two.approvalToken,
    edits: { prompt: 'A grey fox.' },
  });
  assert.equal(revised.status, 200);
  assert.equal((await go(api, two)).status, 403);
  assert.equal(sentVideos(fake), 0);
  // Son propre accord : une fois, puis plus jamais.
  assert.equal((await go(api, revised.body)).status, 202);
  await finished(api);
  assert.equal((await go(api, revised.body)).status, 409);
  assert.equal(sentVideos(fake), 1);
});

test('point 13 : Moodix fermé pendant une vidéo CLOUD : elle reste comptée au redémarrage', async t => {
  const { fake, data, app, api } = await openRouterApp(t, { polls: 1000000, close: false });
  const proposal = (await ask(api, {})).body;
  assert.equal((await go(api, proposal)).status, 202);
  for (const until = Date.now() + 20000; Date.now() < until; ) {
    if (fake.log.some(line => line.method === 'GET' && /\/videos\/gen-vid-1$/.test(line.path))) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  await app.close();
  const again = await start(t, data, { bases: { openrouter: fake.base } });
  const [line] = (await again.api('/api/cloud/spending')).body.entries;
  assert.equal(line.state, 'unknown');
  assert.equal(line.job, 'gen-vid-1');
  assert.ok(Math.abs((await again.api('/api/cloud')).body.month.usd - proposal.cloud.price) < 1e-9);
});

test('point 5 : aucune clé dans une réponse, un journal, un fichier créé ou sa fiche', async t => {
  const said = [],
    kept = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  for (const name of Object.keys(kept)) console[name] = (...items) => said.push(items.map(String).join(' '));
  t.after(() => Object.assign(console, kept));
  answers.length = 0;
  const { data, api } = await openRouterApp(t);
  const video = (await ask(api, {})).body;
  await go(api, video);
  assert.equal((await finished(api)).state, 'done');
  // Une image, un refus du service, un compte qui lit ses dépenses.
  const image = (await ask(api, { prompt: 'A red fox.', workflow: 'Seedream 5.5' }, 'create_image')).body;
  assert.ok(image.cloud, JSON.stringify(image));
  await go(api, image);
  assert.equal((await finished(api)).state, 'done');
  const refused = (await ask(api, { prompt: 'A fox. CREDIT' })).body;
  await go(api, refused);
  assert.match((await finished(api)).error, /Crédit insuffisant/);
  await api('/api/cloud/spent', { account: 'openrouter' });
  for (const path of ['/api/cloud', '/api/cloud/spending', '/api/capabilities', '/api/studio', '/api/tools/job'])
    await api(path);
  const runwareSide = await runwareApp(t);
  const task = (await ask(runwareSide.api, {})).body;
  await go(runwareSide.api, task);
  await finished(runwareSide.api);
  await runwareSide.api('/api/cloud');
  const files = [];
  const walk = async dir => {
    for (const name of await readdir(dir)) {
      const path = join(dir, name);
      if ((await stat(path)).isDirectory()) await walk(path);
      else if (!['remote-llm-keys.json', 'cloud-keys.json'].includes(name)) files.push(path);
    }
  };
  await walk(data);
  await walk(runwareSide.data);
  assert.ok(files.some(path => path.endsWith('.mp4')) && files.some(path => path.endsWith('.png')));
  const texts = [...answers, ...said, ...(await Promise.all(files.map(path => readFile(path, 'latin1'))))];
  // (Ce qui est cherché est bien lu : le prompt et le compte y sont.)
  assert.ok(texts.some(text => text.includes('A red fox runs through snow.')));
  assert.ok(texts.some(text => text.includes('OpenRouter')) && answers.length > 20);
  for (const key of ['sk-or-test', 'rw-test'])
    assert.equal(texts.filter(text => text.includes(key)).length, 0, `${key} trouvée`);
});
