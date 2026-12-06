import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApplication } from '../server.mjs';
import { CloudLedger } from '../lib/cloud/ledger.mjs';
import { held } from './fixtures/held-renames.mjs';
import { fakeOpenRouter, fakeRunware } from './fixtures/fake-cloud.mjs';
import { CloudCreations, lostSaid } from '../lib/cloud/creations.mjs';
import { RemoteModels } from '../lib/remote-models.mjs';
import { ModelChoices } from '../lib/model-choices.mjs';
import { ModelDirector } from '../lib/model-director.mjs';
import { cloudBilled } from '../public/studio-cloud.mjs';

/**
 * (0.6.746-0.6.749) Ce que la seconde relecture du cloud a laissé (claude_design/cloud/RELECTURE-2.md) : une création
 * perdue de vue quand Moodix s'arrête (D-2 : dite, retrouvée sans nouvel envoi), un compte OpenRouter reconnecté (C-1),
 * un modèle CLOUD sans prix lu (S5), un dépassement dit à la fin d'une création du Studio (R2-10). Contre les faux
 * services de tests/fixtures/fake-cloud.mjs : jamais une vraie clé, jamais un vrai service.
 */
const folder = async t => {
  const path = await mkdtemp(join(tmpdir(), 'moodix-cloud-finitions-'));
  t.after(() => rm(path, { recursive: true, force: true, maxRetries: 5 }));
  return path;
};
test('the cloud ledger stays intact when its damaged copy cannot be set aside', async t => {
  const data = await folder(t);
  const date = new Date('2026-12-06T12:00:00.000Z');
  const ledger = new CloudLedger(data, { now: () => date });
  const backup = join(data, 'cloud-spending.bad-2026-12-06T12-00-00-000Z.json');
  await writeFile(ledger.file, '{"entries":');
  await held([backup], async () => {
    await assert.rejects(ledger.add({ account: 'test' }), { code: 'EPERM' });
    assert.equal(await readFile(ledger.file, 'utf8'), '{"entries":');
    assert.equal(ledger.setAside, undefined);
  });
});

test('concurrent cloud summaries set the damaged ledger aside once', async t => {
  const data = await folder(t);
  const ledger = new CloudLedger(data);
  await writeFile(ledger.file, 'damaged');
  const summaries = await Promise.all([ledger.totals(), ledger.totals(), ledger.totals()]);
  const backup = summaries[0].setAside.file;
  for (const summary of summaries) assert.equal(summary.setAside.file, backup);
  assert.deepEqual((await readdir(data)).filter(name => name.startsWith('cloud-spending.bad-')), [backup]);
  assert.equal(await readFile(join(data, backup), 'utf8'), 'damaged');
  await ledger.acknowledge();
  assert.equal((await new CloudLedger(data).totals()).setAside, undefined);
});

test('recovering a cloud job reuses its already saved take when the ledger was interrupted', async t => {
  const line = {
    id: randomUUID(), runId: randomUUID(), conversationId: randomUUID(),
    state: 'sent', job: 'remote-job', account: 'openrouter', cost: null,
  };
  const dataDir = await folder(t);
  const cloud = new CloudCreations({
    dataDir,
    gallery: {
      async get(conversationId, runId) {
        assert.deepEqual([conversationId, runId], [line.conversationId, line.runId]);
        return { id: runId, conversationId, parameters: { cloud: { cost: 0.37 } }, outputs: [{ take: 7 }] };
      },
    },
  });
  cloud.ledger = {
    entries: async () => [line],
    settle: async (id, change) => {
      assert.equal(id, line.id);
      Object.assign(line, change);
    },
  };
  const found = await cloud.find(line.id);
  assert.equal(found.take, 7);
  assert.equal(found.record.id, line.runId);
  assert.deepEqual([line.state, line.cost, line.take], ['done', 0.37, 7]);
});

const CONNECTION = '11111111-2222-4333-8444-555555555555';
const OPENROUTER = {
  id: CONNECTION,
  name: 'OpenRouter',
  preset: 'openrouter',
  baseUrl: 'https://openrouter.ai/api/v1',
  model: 'vendor/model',
  vision: false,
  contextSize: 131072,
};
async function openRouterAccount(data) {
  await mkdir(data, { recursive: true });
  const listed = { version: 1, active: null, connections: [OPENROUTER] };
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
const ask = (api, args) =>
  api('/api/tools/action', {
    studio: true,
    conversationId: conversation,
    name: 'create_video',
    arguments: { prompt: 'A red fox runs through snow.', workflow: 'Seedance 2.0 Mini', duration: 5, ...args },
  });
const go = (api, proposal) =>
  api('/api/tools/execute', {
    requestId: proposal.requestId,
    approvalToken: proposal.approvalToken,
    permission: 'once',
    cloudAgreement: proposal.cloud?.agreement,
  });
const until = async (check, what) => {
  for (const end = Date.now() + 20000; Date.now() < end; ) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw Error(what + ' : jamais');
};
const sentVideos = fake => fake.log.filter(line => line.method === 'POST' && line.path === '/api/v1/videos').length;

/** Une vidéo OpenRouter partie, puis Moodix fermé pendant son suivi, puis relancé : la ligne `unknown` du point 13. */
async function stoppedDuringVideo(t, prompt = 'A red fox runs through snow.', duration = 5) {
  const fake = await fakeOpenRouter({ polls: 1000000 });
  t.after(fake.close);
  const data = await folder(t);
  await openRouterAccount(data);
  const bases = { bases: { openrouter: fake.base } };
  const first = await start(t, data, bases, { close: false });
  await first.api('/api/cloud/creations', { account: 'openrouter', on: true, accord: ACCORD });
  await first.api('/api/cloud/models', { model: 'cloud:seedance-2-0-mini', added: true });
  const proposal = (await ask(first.api, { prompt, duration })).body;
  assert.ok(proposal.cloud, JSON.stringify(proposal));
  assert.equal((await go(first.api, proposal)).status, 202);
  // Pendant son suivi, ce lancement-ci la suit : rien n'est « perdu de vue ».
  await until(() => fake.log.some(line => line.method === 'GET' && /\/videos\/gen-vid-1$/.test(line.path)), 'suivi');
  assert.equal((await first.api('/api/cloud')).body.lost, undefined);
  await first.app.close();
  const again = await start(t, data, bases);
  return { fake, data, proposal, ...again };
}

test('(D-2) une vidéo CLOUD en cours quand Moodix s’arrête : dite au redémarrage, rien ne repart seul', async t => {
  const { fake, proposal, api } = await stoppedDuringVideo(t);
  const summary = (await api('/api/cloud')).body;
  assert.equal(summary.lost?.length, 1, JSON.stringify(summary.lost));
  const [lost] = summary.lost;
  assert.equal(lost.said, 'Une vidéo CLOUD était en cours quand Moodix s’est arrêté : elle a pu être payée.');
  assert.deepEqual([lost.account, lost.accountName, lost.model, lost.media], [
    'openrouter',
    'OpenRouter',
    'Seedance 2.0 Mini',
    'video',
  ]);
  // La conversation le dit aussi, par l'appel de la création (app.js, lostCloud).
  assert.equal(summary.lostCalls?.[proposal.call.id], lost.said);
  // Pas de reprise au démarrage : aucune nouvelle requête de suivi ni d'envoi depuis le redémarrage.
  const before = fake.log.length;
  await new Promise(resolve => setTimeout(resolve, 100));
  await api('/api/cloud');
  assert.equal(fake.log.length, before);
  assert.equal(sentVideos(fake), 1);
  // Les mots selon la sorte de création.
  assert.equal(lostSaid('audio'), 'Un son CLOUD était en cours quand Moodix s’est arrêté : il a pu être payé.');
  assert.match(lostSaid('image'), /^Une image CLOUD/);
});

test('(D-2) « Retrouver » : une lecture chez le service, la prise rangée, la ligne au coût réel une fois', async t => {
  const { fake, data, proposal, api } = await stoppedDuringVideo(t);
  const [lost] = (await api('/api/cloud')).body.lost;
  // Encore en cours chez le service : dit, rien de changé, rien d'envoyé.
  const running = await api('/api/cloud/lost/find', { id: lost.id });
  assert.equal(running.status, 200, JSON.stringify(running.body));
  assert.equal(running.body.found.state, 'running');
  assert.match(running.body.found.said, /^Encore en cours chez OpenRouter \(40 %\)/);
  assert.equal(running.body.lost.length, 1);
  // Finie : son fichier rangé comme une prise ordinaire, avec sa fiche et son appel ; la ligne mise à 0,37 $.
  fake.jobs.get('gen-vid-1').polls = 2000000;
  const done = await api('/api/cloud/lost/find', { id: lost.id });
  assert.equal(done.body.found.state, 'done', JSON.stringify(done.body.found));
  assert.match(done.body.found.said, /^Retrouvée : prise \d+, dans les Archives\./);
  assert.equal(done.body.lost, undefined);
  assert.equal(done.body.lostCalls, undefined, 'faite : la conversation montre sa prise, plus la phrase');
  assert.equal(sentVideos(fake), 1, 'jamais un nouvel envoi');
  const { entries } = (await api('/api/cloud/spending')).body;
  assert.equal(entries.length, 1, 'la même ligne, jamais une seconde');
  assert.deepEqual([entries[0].state, entries[0].cost], ['done', 0.37]);
  assert.ok(Number.isInteger(entries[0].take));
  assert.ok(Math.abs(done.body.month.usd - 0.37) < 1e-9, String(done.body.month.usd));
  // La prise : dans output/video, sa fiche CLOUD, son appel (la conversation la retrouve : take-recovery.mjs).
  const record = (await api(`/api/gallery/${conversation}/${done.body.found.record.id}`)).body;
  assert.equal(record.callId, proposal.call.id);
  assert.equal(record.parameters.cloud.cost, 0.37);
  assert.equal(record.parameters.cloud.account, 'openrouter');
  assert.match(record.parameters.routing_notes.join(' '), /Retrouvée chez OpenRouter après un arrêt de Moodix/);
  assert.equal((await readdir(join(data, 'output', 'video'))).filter(name => name.endsWith('.mp4')).length, 1);
  // Une seconde fois : plus rien à retrouver.
  assert.equal((await api('/api/cloud/lost/find', { id: lost.id })).status, 409);
});

test('(D-2) retrouvée et facturée plus que l’accord : dit, comptée au coût réel, sa fiche le porte', async t => {
  // Seedance 4 s : accordé 0,30 $ ; le faux service facture 0,37 $.
  const { fake, api } = await stoppedDuringVideo(t, 'A red fox runs through snow.', 4);
  const [lost] = (await api('/api/cloud')).body.lost;
  fake.jobs.get('gen-vid-1').polls = 2000000;
  const { found, month } = (await api('/api/cloud/lost/find', { id: lost.id })).body;
  assert.match(found.said, /^Retrouvée : prise \d+, dans les Archives · 0,37 \$ \(accordé 0,30 \$\)\.$/);
  assert.match(found.over, /Accordé 0,30 \$, facturé 0,37 \$ par OpenRouter/);
  assert.ok(Math.abs(month.usd - 0.37) < 1e-9);
  const record = (await api(`/api/gallery/${conversation}/${found.record.id}`)).body;
  assert.deepEqual([record.parameters.cloud.over, record.parameters.cloud.cost], [true, 0.37]);
});

test('(D-2) « Retrouver » garde les gardes du suivi : un fichier d’un autre genre n’est jamais rangé', async t => {
  const { fake, data, api } = await stoppedDuringVideo(t, 'A red fox. HTML');
  const [lost] = (await api('/api/cloud')).body.lost;
  fake.jobs.get('gen-vid-1').polls = 2000000;
  const answer = await api('/api/cloud/lost/find', { id: lost.id });
  assert.equal(answer.body.found.state, 'error');
  assert.match(answer.body.found.said, /pas du genre attendu/);
  // Toujours à voir, toujours comptée ; aucun fichier rangé.
  assert.equal(answer.body.lost.length, 1);
  const files = await readdir(join(data, 'output', 'video')).catch(() => []);
  assert.deepEqual(files, []);
});

test('(D-2) « J’ai vu » retire la ligne ; le registre garde ce qu’il a compté', async t => {
  const { proposal, api } = await stoppedDuringVideo(t);
  const before = (await api('/api/cloud')).body,
    [lost] = before.lost;
  const after = (await api('/api/cloud/lost/seen', { id: lost.id })).body;
  assert.equal(after.lost, undefined);
  assert.ok(Math.abs(after.month.usd - before.month.usd) < 1e-9);
  assert.ok(Math.abs(after.month.usd - proposal.cloud.price) < 1e-9);
  // La conversation garde la phrase : c'est ce que fut cet appel.
  assert.equal(after.lostCalls?.[proposal.call.id], lost.said);
  assert.equal((await api('/api/cloud/lost/seen', { id: 'inconnue' })).status, 404);
});

test('(D-2) seules les lignes d’avant, de moins de trois jours, avec un travail et sans prise sont dites', async t => {
  const data = await folder(t);
  const day = 24 * 60 * 60 * 1000,
    line = (id, extra) => ({
      id,
      at: new Date(Date.now() - day).toISOString(),
      account: 'runware',
      model: 'cloud:seedance-2-0-mini',
      modelName: 'Seedance 2.0 Mini',
      estimate: 0.41,
      cost: null,
      state: 'unknown',
      job: 'task-' + id,
      media: 'video',
      ...extra,
    });
  const entries = [
    line('vue'),
    line('envoyee', { state: 'sent' }),
    line('vieille', { at: new Date(Date.now() - 4 * day).toISOString(), callId: 'call_vieille' }),
    line('faite', { state: 'done', take: 4 }),
    line('ratee', { state: 'failed' }),
    line('sans-travail', { job: undefined }),
    line('deja-vue', { seen: true }),
  ];
  await writeFile(join(data, 'cloud-spending.json'), JSON.stringify({ version: 1, entries }));
  const { api } = await start(t, data);
  const summary = (await api('/api/cloud')).body;
  assert.deepEqual(summary.lost.map(item => item.id), ['vue', 'envoyee']);
  assert.equal(summary.lost[0].price, '0,41 $');
  // La conversation : vue ou vieille, la phrase de son appel reste.
  assert.deepEqual(Object.keys(summary.lostCalls), ['call_vieille']);
  // Sans clé Runware : « Retrouver » le dit, rien ne part.
  const answer = await api('/api/cloud/lost/find', { id: 'vue' });
  assert.equal(answer.status, 409);
  assert.match(answer.body.error, /Runware n’est plus connecté/);
});

test('(D-2) Runware : « Retrouver » par getResponse, la prise rangée au coût dit', async t => {
  const fake = await fakeRunware({ polls: 1000000 });
  t.after(fake.close);
  const data = await folder(t);
  const bases = { bases: { runware: fake.base }, catalogBases: { runware: fake.catalogBase } };
  const first = await start(t, data, bases, { close: false });
  await first.api('/api/cloud/key', { account: 'runware', key: 'rw-test' });
  await first.api('/api/cloud/creations', { account: 'runware', on: true, accord: { ...ACCORD, cap: null } });
  await first.api('/api/cloud/models', { model: 'cloud:seedance-2-0-mini', added: true });
  const proposal = (await ask(first.api, {})).body;
  assert.equal((await go(first.api, proposal)).status, 202);
  await until(() => [...fake.tasks.values()].some(task => task.polls > 0), 'suivi');
  await first.app.close();
  const { api } = await start(t, data, bases);
  const [lost] = (await api('/api/cloud')).body.lost;
  assert.equal(lost.accountName, 'Runware');
  const [task] = fake.tasks.values();
  task.polls = 2000000;
  const sent = fake.log.filter(line => line.body?.[0]?.taskType === 'videoInference').length;
  const done = (await api('/api/cloud/lost/find', { id: lost.id })).body;
  assert.equal(done.found.state, 'done', JSON.stringify(done.found));
  assert.equal(fake.log.filter(line => line.body?.[0]?.taskType === 'videoInference').length, sent);
  assert.equal(fake.log.at(-2).body[0].taskType, 'getResponse');
  const [line] = (await api('/api/cloud/spending')).body.entries;
  assert.deepEqual([line.state, line.cost], ['done', 0.41]);
});

test('(C-1) OpenRouter : sa clé retirée ou remplacée coupe ses créations ; on les rallume soi-même', async t => {
  const data = await folder(t);
  await openRouterAccount(data);
  const remotes = new RemoteModels(data),
    cloud = new CloudCreations({ dataDir: data, outputDir: join(data, 'output'), remotes, gallery: null });
  remotes.keyChanged = preset => cloud.keyChanged(preset);
  const creating = async () => (await cloud.accounts()).find(account => account.id === 'openrouter').creations;
  await cloud.setCreations('openrouter', true, ACCORD);
  assert.equal(await creating(), true);
  // La même clé enregistrée de nouveau (un autre réglage de la connexion) : rien ne change.
  await remotes.save({ ...OPENROUTER, key: 'sk-or-test' });
  await remotes.save({ ...OPENROUTER });
  assert.equal(await creating(), true);
  // La clé d'un autre compte : coupées.
  await remotes.save({ ...OPENROUTER, key: 'sk-or-autre' });
  assert.equal(await creating(), false);
  // Rallumées par l'utilisateur, par le même interrupteur (l'accord donné vaut toujours, comme pour Runware).
  await cloud.setCreations('openrouter', true);
  assert.equal(await creating(), true);
  // Déconnecté (sa clé retirée), puis reconnecté : rien ne se rallume seul.
  await remotes.save({ ...OPENROUTER, key: '' });
  await remotes.save({ ...OPENROUTER, key: 'sk-or-test' });
  assert.equal(await creating(), false);
  assert.equal((await cloud.settings()).accounts.openrouter.creations, false);
  // Retiré de la liste des LLM : coupées aussi.
  await cloud.setCreations('openrouter', true);
  await remotes.remove(CONNECTION);
  assert.equal((await cloud.settings()).accounts.openrouter.creations, false);
  // Aucune empreinte de clé écrite nulle part (seul le fichier des clés les garde).
  for (const name of await readdir(data))
    if (name !== 'remote-llm-keys.json')
      assert.ok(!/sk-or/.test(await readFile(join(data, name), 'utf8')), `${name} ne garde aucune clé`);
});

test('(C-1) par le serveur : la connexion de chat d’OpenRouter changée de clé coupe ses créations', async t => {
  const data = await folder(t);
  await openRouterAccount(data);
  const { api } = await start(t, data);
  await api('/api/cloud/creations', { account: 'openrouter', on: true, accord: ACCORD });
  assert.equal((await api('/api/cloud')).body.creating, true);
  const saved = await api('/api/remote/save', { ...OPENROUTER, key: 'sk-or-autre' });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal((await api('/api/cloud')).body.creating, false);
});

test('(S5) un modèle CLOUD dont le prix ne se lit pas est grisé avec sa raison, jamais « prêt »', async t => {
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
    cloud = {
      creating: async () => true,
      models: async () => [seedance],
      priceAll: async () => {
        throw Error('catalogue illisible');
      },
    },
    director = new ModelDirector({ workflows: { list: async () => [] }, choices, cloud });
  await choices.setAdded('cloud:seedance-2-0-mini', true);
  const entry = (await director.state()).entries.find(item => item.id === 'cloud:seedance-2-0-mini');
  assert.equal(entry.ready, false);
  assert.equal(entry.reason, 'Prix inconnu avant la création : jamais proposé');
  assert.equal(entry.priceFrom, null);
});

test('(R2-10) la fin d’une création du Studio facturée plus que l’accord le dit sous l’écran', () => {
  const record = {
    outputs: [{ take: 7 }],
    parameters: { cloud: { where: 'CLOUD', accountName: 'OpenRouter', price: 0.3, cost: 0.37, over: true } },
  };
  const said = 'Prise 7 : 0,37 $ (accordé 0,30 $) chez OpenRouter. La dépense réelle est comptée.';
  assert.equal(cloudBilled(record), said);
  assert.equal(cloudBilled({ ...record, parameters: { cloud: { ...record.parameters.cloud, over: false } } }), '');
  assert.equal(cloudBilled({ outputs: [{ take: 2 }], parameters: {} }), '');
  assert.equal(cloudBilled(null), '');
});
