import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApplication } from '../server.mjs';
import { fakeOpenRouter, fakeRunware, MP4 } from './fixtures/fake-cloud.mjs';
import { CloudLedger, periods } from '../lib/cloud/ledger.mjs';

/**
 * (0.6.674-0.6.676, cloud-moteur, étapes 6 et 7) La création CLOUD de bout en bout, par les routes de l'application,
 * contre de faux services (jamais une vraie clé, jamais un appel payant) :
 * - celui qui n'a aucun compte ne voit ni ne reçoit rien de cloud, et le montant du mois dit « 0,00 $ » ;
 * - l'interrupteur des créations est éteint par défaut, et la première fois il demande l'accord du compte ;
 * - rien ne part sans l'accord de CETTE demande à CE prix, au clic : ni « auto », ni « always », ni un autre prix ;
 * - le plafond arrête, avant la proposition et avant l'envoi ;
 * - la prise est rangée dans les Archives avec sa fiche (modèle, compte, prix), le registre compte sa dépense.
 */
const folder = async t => {
  const path = await mkdtemp(join(tmpdir(), 'moodix-cloud-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
};
const CONNECTION = '11111111-2222-4333-8444-555555555555';
/** Une connexion OpenRouter du chat, avec sa clé de test (comme lib/remote-models.mjs la range). */
async function openRouterAccount(data) {
  await mkdir(data, { recursive: true });
  await writeFile(
    join(data, 'remote-llms.json'),
    JSON.stringify({
      version: 1,
      active: null,
      connections: [
        {
          id: CONNECTION,
          name: 'OpenRouter',
          preset: 'openrouter',
          baseUrl: 'https://openrouter.ai/api/v1',
          model: 'vendor/model',
          vision: false,
          contextSize: 131072,
        },
      ],
    }),
  );
  await writeFile(join(data, 'remote-llm-keys.json'), JSON.stringify({ [CONNECTION]: 'sk-or-test' }));
}
async function start(t, data, cloud = {}) {
  const app = await createApplication({
    port: 0,
    dataDir: data,
    outputDir: join(data, 'output'),
    openUrl: () => {},
    cloud: { pollMs: 5, ...cloud },
  });
  t.after(() => app.close());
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
/** Une demande du Studio nommant un modèle CLOUD (la main de l'utilisateur). */
const ask = (api, args) =>
  api('/api/tools/action', {
    studio: true,
    conversationId: conversation,
    name: 'create_video',
    arguments: { prompt: 'A red fox runs through snow.', workflow: 'Seedance 2.0 Mini', duration: 5, ...args },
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

test('aucun compte : rien de cloud nulle part, et « 0,00 $ » pour le mois', async t => {
  const data = await folder(t);
  const { api } = await start(t, data);
  const summary = (await api('/api/cloud')).body;
  assert.deepEqual(summary.month, { usd: 0, label: '0,00 $' });
  assert.equal(summary.creating, false);
  assert.ok(summary.accounts.every(account => account.connected === false && account.creations === false));
  const table = (await api('/api/capabilities')).body;
  assert.equal(table.cloud.on, false);
  assert.ok(table.models.every(model => model.where === 'local'));
  // Un modèle cloud nommé sans compte : jamais une proposition cloud (le routeur local répond qu'il ne le connaît pas).
  const asked = await ask(api, {});
  assert.notEqual(asked.status, 200);
  assert.equal((await api('/api/cloud/catalog?account=openrouter')).status, 409);
  // Activer sans compte : refusé.
  assert.equal((await api('/api/cloud/creations', { account: 'openrouter', on: true, accord: ACCORD })).status, 409);
});

test('une création CLOUD : prix, accord à chaque fois, envoi, suivi, prise et fiche, dépense', async t => {
  const fake = await fakeOpenRouter({ polls: 1 });
  t.after(fake.close);
  const data = await folder(t);
  await openRouterAccount(data);
  const { api } = await start(t, data, { bases: { openrouter: fake.base } });
  // L'interrupteur, éteint par défaut ; la première fois, l'accord du compte est exigé.
  let summary = (await api('/api/cloud')).body;
  const account = summary.accounts.find(item => item.id === 'openrouter');
  assert.equal(account.connected, true);
  assert.equal(account.creations, false);
  assert.deepEqual(account.serves, ['MOODIX AI']);
  assert.equal(JSON.stringify(summary).includes('sk-or-test'), false);
  assert.equal((await api('/api/cloud/creations', { account: 'openrouter', on: true })).status, 400);
  const odd = { account: 'openrouter', on: true, accord: { ...ACCORD, cap: 7 } };
  assert.equal((await api('/api/cloud/creations', odd)).status, 400);
  assert.equal((await api('/api/cloud/creations', { account: 'openrouter', on: true, accord: ACCORD })).status, 200);
  summary = (await api('/api/cloud')).body;
  assert.equal(summary.creating, true);
  assert.equal(summary.accounts[0].cap, 10);
  // Le catalogue relu, ses prix ; un modèle ajouté à la liste entre dans la table, avec son prix.
  const catalog = (await api('/api/cloud/catalog?account=openrouter')).body;
  const seedance = catalog.models.find(model => model.name === 'Seedance 2.0 Mini');
  assert.equal(seedance.priceLabel, '≈ 0,38 $ les 5 s');
  assert.equal((await api('/api/cloud/models', { model: seedance.id, added: true })).status, 200);
  const table = (await api('/api/capabilities')).body;
  assert.equal(table.cloud.on, true);
  const entry = table.models.find(model => model.id === 'cloud:seedance-2-0-mini');
  assert.equal(entry.where, 'cloud');
  // Sans modèle local (cette copie n'en a aucun) : le modèle cloud est celui de l'usage.
  assert.deepEqual(table.usages.find(usage => usage.id === 'video').default, {
    id: 'cloud:seedance-2-0-mini',
    explicit: false,
  });
  // La proposition : CLOUD, le modèle, le compte, le prix ; jamais de départ seul.
  const proposed = await ask(api, {});
  assert.equal(proposed.status, 200, JSON.stringify(proposed.body));
  const proposal = proposed.body;
  assert.equal(proposal.autoAllow, false);
  assert.equal(proposal.cloud.where, 'CLOUD');
  assert.equal(proposal.cloud.model, 'Seedance 2.0 Mini');
  assert.equal(proposal.cloud.accountName, 'OpenRouter');
  assert.ok(Math.abs(proposal.cloud.price - 0.378) < 1e-6);
  assert.equal(proposal.cloud.priceLabel, '≈ 0,38 $ les 5 s');
  const execute = body =>
    api('/api/tools/execute', { requestId: proposal.requestId, approvalToken: proposal.approvalToken, ...body });
  // Rien ne part sans l'accord de cette demande à ce prix, au clic.
  assert.equal((await execute({ permission: 'auto', cloudAgreement: proposal.cloud.agreement })).status, 403);
  assert.equal((await execute({ permission: 'always', cloudAgreement: proposal.cloud.agreement })).status, 403);
  assert.equal((await execute({ permission: 'once' })).status, 403);
  assert.equal(
    (await execute({ permission: 'once', cloudAgreement: { ...proposal.cloud.agreement, usd: 0.01 } })).status,
    403,
  );
  assert.equal(
    (await execute({ permission: 'once', cloudAgreement: { token: randomUUID(), usd: proposal.cloud.price } })).status,
    403,
  );
  assert.equal(fake.log.filter(line => line.method === 'POST').length, 0, 'rien n’est parti');
  const started = await execute({ permission: 'once', cloudAgreement: proposal.cloud.agreement });
  assert.equal(started.status, 202, JSON.stringify(started.body));
  const job = await finished(api);
  assert.equal(job.state, 'done', job.error);
  const record = job.record;
  assert.equal(record.workflowName, 'Seedance 2.0 Mini');
  assert.equal(record.mediaType, 'video');
  assert.deepEqual(record.parameters.cloud, {
    where: 'CLOUD',
    model: 'Seedance 2.0 Mini',
    modelId: 'cloud:seedance-2-0-mini',
    account: 'openrouter',
    accountName: 'OpenRouter',
    providerModel: 'bytedance/seedance-2.0-mini',
    price: proposal.cloud.price,
    cost: 0.37,
  });
  assert.ok(Number.isInteger(record.outputs[0].take));
  const files = await readdir(join(data, 'output', 'video'));
  assert.equal(files.length, 1);
  assert.match(files[0], /_seedance-2-0-mini_[0-9a-f]{4}\.mp4$/);
  // (Sa fiche est écrite dans le fichier, par la même voie qu'une prise locale.)
  assert.ok((await readFile(join(data, 'output', 'video', files[0]))).length >= MP4.length);
  // Le jeton ne sert qu'une fois.
  assert.equal((await execute({ permission: 'once', cloudAgreement: proposal.cloud.agreement })).status, 409);
  // Les dépenses : le coût réel, pour le compte et le mois.
  summary = (await api('/api/cloud')).body;
  assert.equal(summary.month.label, '0,37 $');
  assert.equal(summary.accounts[0].spentLabel.today, '0,37 $');
  assert.ok(Math.abs(summary.accounts[0].remaining - 9.63) < 1e-9);
  const spent = (await api('/api/cloud/spent', { account: 'openrouter' })).body;
  assert.equal(spent.reads.month, 1.2);
  // La clé n'est partie que vers le faux OpenRouter.
  assert.ok(fake.log.filter(line => line.auth).every(line => line.auth === 'Bearer sk-or-test'));
});

test('le plafond arrête, avant la proposition comme avant l’envoi', async t => {
  const fake = await fakeOpenRouter({ polls: 0 });
  t.after(fake.close);
  const data = await folder(t);
  await openRouterAccount(data);
  const { api } = await start(t, data, { bases: { openrouter: fake.base } });
  await api('/api/cloud/creations', { account: 'openrouter', on: true, accord: ACCORD });
  await api('/api/cloud/models', { model: 'cloud:seedance-2-0-mini', added: true });
  const proposal = (await ask(api, {})).body;
  assert.ok(proposal.cloud, JSON.stringify(proposal));
  // Ce mois-ci, 9,80 $ déjà dépensés par ce compte (le registre local).
  const ledger = new CloudLedger(data);
  await ledger.add({ account: 'openrouter', model: 'x', estimate: 9.8, state: 'done', cost: 9.8 });
  const refused = await api('/api/tools/execute', {
    requestId: proposal.requestId,
    approvalToken: proposal.approvalToken,
    permission: 'once',
    cloudAgreement: proposal.cloud.agreement,
  });
  assert.equal(refused.status, 403);
  assert.match(refused.body.error, /^Plafond de 10,00 \$ atteint pour OpenRouter ce mois-ci : 9,80 \$ dépensés/);
  assert.equal(fake.log.filter(line => line.method === 'POST').length, 0);
  const again = await ask(api, {});
  assert.equal(again.status, 403);
  // Plafond relevé : la création se propose de nouveau.
  await api('/api/cloud/cap', { account: 'openrouter', cap: 25 });
  assert.equal((await ask(api, {})).status, 200);
  // Un mois passé ne compte pas pour celui-ci.
  assert.ok(periods(new Date(2026, 11, 5)).month === new Date(2026, 11, 1).getTime());
});

test('le garde-fou avant le prix : une entrée que le modèle CLOUD ne prend pas, rien n’est proposé', async t => {
  const fake = await fakeOpenRouter();
  t.after(fake.close);
  const data = await folder(t);
  await openRouterAccount(data);
  const { api } = await start(t, data, { bases: { openrouter: fake.base } });
  await api('/api/cloud/creations', { account: 'openrouter', on: true, accord: ACCORD });
  await api('/api/cloud/models', { model: 'cloud:seedance-2-0-mini', added: true });
  const refused = await ask(api, { reference: [{ image: 0 }] });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /^Seedance 2\.0 Mini ne prend pas des sujets, et aucun autre modèle prêt/);
  // Une durée que le modèle ne fait pas : dite sur la carte, jamais en silence.
  const long = (await ask(api, { duration: 20 })).body;
  assert.equal(long.args.duration, 15);
  assert.ok(long.notes.includes('Seedance 2.0 Mini ne fait pas 20 s : la proposition est de 15 s.'));
  // Le service refuse (crédit épuisé) : dit en français, rien de compté.
  const broke = (await ask(api, { prompt: 'CREDIT please' })).body;
  await api('/api/tools/execute', {
    requestId: broke.requestId,
    approvalToken: broke.approvalToken,
    permission: 'once',
    cloudAgreement: broke.cloud.agreement,
  });
  const job = await finished(api);
  assert.equal(job.state, 'error');
  assert.match(job.error, /^Crédit insuffisant sur le compte OpenRouter/);
  assert.equal((await api('/api/cloud')).body.month.label, '0,00 $');
  // Un modèle sans prix publié avant (K3 Edit, facturé au jeton) : grisé avec sa raison, jamais proposé.
  await api('/api/cloud/models', { model: 'cloud:k3-edit', added: true });
  const k3 = (await api('/api/capabilities')).body.models.find(model => model.id === 'cloud:k3-edit');
  assert.equal(k3.ready, false);
  assert.equal(k3.reason, 'Prix inconnu avant la création : jamais proposé');
});

test('Runware : une clé collée pour créer, rangée à part, jamais renvoyée', async t => {
  const fake = await fakeRunware();
  t.after(fake.close);
  const data = await folder(t);
  const { api } = await start(t, data, {
    bases: { runware: fake.base },
    catalogBases: { runware: fake.catalogBase },
  });
  assert.equal((await api('/api/cloud/key', { account: 'openrouter', key: 'x' })).status, 409);
  const saved = await api('/api/cloud/key', { account: 'runware', key: 'rw-test' });
  assert.equal(saved.status, 200);
  assert.equal(JSON.stringify(saved.body).includes('rw-test'), false);
  assert.equal(saved.body.accounts.find(item => item.id === 'runware').connected, true);
  assert.deepEqual(JSON.parse(await readFile(join(data, 'cloud-keys.json'), 'utf8')), { runware: 'rw-test' });
  await api('/api/cloud/creations', { account: 'runware', on: true, accord: { ...ACCORD, cap: null } });
  const catalog = (await api('/api/cloud/catalog?account=runware')).body;
  assert.ok(catalog.models.some(model => model.name === 'Seedance 2.0 Mini'));
  await api('/api/cloud/models', { model: 'cloud:seedance-2-0-mini', added: true });
  const proposal = (await ask(api, {})).body;
  assert.equal(proposal.cloud.accountName, 'Runware', JSON.stringify(proposal));
  await api('/api/tools/execute', {
    requestId: proposal.requestId,
    approvalToken: proposal.approvalToken,
    permission: 'once',
    cloudAgreement: proposal.cloud.agreement,
  });
  const job = await finished(api);
  assert.equal(job.state, 'done', job.error);
  assert.equal(job.record.parameters.cloud.cost, 0.41);
  // Retirer la clé coupe les créations du compte.
  await api('/api/cloud/key', { account: 'runware', key: '' });
  assert.equal((await api('/api/cloud')).body.creating, false);
});

test('une vidéo CLOUD arrêtée : Moodix cesse de la suivre, dit qu’elle sera payée, et la compte', async t => {
  const fake = await fakeOpenRouter({ polls: 100000 });
  t.after(fake.close);
  const data = await folder(t);
  await openRouterAccount(data);
  const { api } = await start(t, data, { bases: { openrouter: fake.base }, pollMs: 20 });
  await api('/api/cloud/creations', { account: 'openrouter', on: true, accord: ACCORD });
  await api('/api/cloud/models', { model: 'cloud:seedance-2-0-mini', added: true });
  const proposal = (await ask(api, {})).body;
  await api('/api/tools/execute', {
    requestId: proposal.requestId,
    approvalToken: proposal.approvalToken,
    permission: 'once',
    cloudAgreement: proposal.cloud.agreement,
  });
  for (let i = 0; i < 200 && !fake.jobs.size; i++) await new Promise(resolve => setTimeout(resolve, 10));
  const running = (await api('/api/tools/job')).body;
  assert.equal(running.cloud.accountName, 'OpenRouter');
  // Une seule création à la fois, cloud compris.
  const other = (await ask(api, {})).body;
  const busy = await api('/api/tools/execute', {
    requestId: other.requestId,
    approvalToken: other.approvalToken,
    permission: 'once',
    cloudAgreement: other.cloud.agreement,
  });
  assert.equal(busy.status, 409);
  await api('/api/tools/cancel', { requestId: proposal.requestId });
  const job = await finished(api);
  assert.equal(job.state, 'cancelled');
  assert.equal(job.error, 'Moodix ne suit plus cette vidéo : elle continue chez OpenRouter et sera payée.');
  assert.equal((await api('/api/cloud')).body.month.label, '0,38 $');
});

test('deux comptes : la table a le prix dès l’ajout, la fenêtre du prix ne dit que le compte qui crée', async t => {
  // (0.6.770, relecture de l'interface) Runware ne donne son prix qu'avec le schéma du modèle : ajouté, il était
  // « prix inconnu » et grisé jusqu'à la réouverture des Paramètres. Et une création d'OpenRouter disait aussi
  // « continue chez Runware » : les phrases de tous les comptes du modèle étaient réunies.
  const openrouter = await fakeOpenRouter({ polls: 1 }),
    runware = await fakeRunware();
  t.after(openrouter.close);
  t.after(runware.close);
  const data = await folder(t);
  await openRouterAccount(data);
  const { api } = await start(t, data, {
    bases: { openrouter: openrouter.base, runware: runware.base },
    catalogBases: { runware: runware.catalogBase },
  });
  await api('/api/cloud/key', { account: 'runware', key: 'rw-test' });
  await api('/api/cloud/creations', { account: 'runware', on: true, accord: ACCORD });
  const added = (await api('/api/cloud/models', { model: 'cloud:mirelo-sfx-1-5', added: true })).body;
  const mirelo = added.models.find(model => model.id === 'cloud:mirelo-sfx-1-5');
  assert.equal(mirelo?.ready, true, JSON.stringify(mirelo));
  assert.notEqual(mirelo.priceFrom, null);
  await api('/api/cloud/creations', { account: 'openrouter', on: true, accord: ACCORD });
  await api('/api/cloud/models', { model: 'cloud:seedance-2-0-mini', added: true });
  const proposal = (await ask(api, {})).body;
  assert.equal(proposal.cloud.accountName, 'OpenRouter', JSON.stringify(proposal));
  assert.ok(proposal.cloud.limits.length > 0);
  assert.ok(!proposal.cloud.limits.some(line => /Runware/.test(line)), proposal.cloud.limits.join(' | '));
});

test('un compte retiré : ses modèles partent, ceux de l’autre compte restent, et reviennent avec lui', async t => {
  // (0.6.774, relecture de l'interface, E) Retirer la clé de Runware vidait tous les catalogues : la table perdait
  // aussi Seedance d'OpenRouter jusqu'à la réouverture des Paramètres. La table dit maintenant qu'un catalogue se
  // relit (cloud.reading), la page la redemande.
  const openrouter = await fakeOpenRouter({ polls: 1 }),
    runware = await fakeRunware();
  t.after(openrouter.close);
  t.after(runware.close);
  const data = await folder(t);
  await openRouterAccount(data);
  const { api } = await start(t, data, {
    bases: { openrouter: openrouter.base, runware: runware.base },
    catalogBases: { runware: runware.catalogBase },
  });
  await api('/api/cloud/key', { account: 'runware', key: 'rw-test' });
  await api('/api/cloud/creations', { account: 'runware', on: true, accord: ACCORD });
  await api('/api/cloud/creations', { account: 'openrouter', on: true, accord: ACCORD });
  await api('/api/cloud/models', { model: 'cloud:seedance-2-0-mini', added: true });
  await api('/api/cloud/models', { model: 'cloud:mirelo-sfx-1-5', added: true });
  const ids = table => table.models.filter(model => model.where === 'cloud').map(model => model.id).sort();
  assert.deepEqual(ids((await api('/api/capabilities')).body), ['cloud:mirelo-sfx-1-5', 'cloud:seedance-2-0-mini']);
  await api('/api/cloud/key', { account: 'runware', key: '' });
  // Tout de suite : Seedance par OpenRouter reste ; Mirelo, de Runware seul, part (le contrat du cloud).
  assert.deepEqual(ids((await api('/api/capabilities')).body), ['cloud:seedance-2-0-mini']);
  // Le compte remis : ses modèles ajoutés reviennent, la table disant qu'elle relit tant qu'ils ne sont pas lus.
  await api('/api/cloud/key', { account: 'runware', key: 'rw-test' });
  await api('/api/cloud/creations', { account: 'runware', on: true, accord: ACCORD });
  let table = (await api('/api/capabilities')).body;
  if (!ids(table).includes('cloud:mirelo-sfx-1-5'))
    assert.equal(table.cloud.reading, true, 'absent sans relecture dite');
  for (let i = 0; i < 200 && table.cloud.reading; i++) {
    await new Promise(resolve => setTimeout(resolve, 20));
    table = (await api('/api/capabilities')).body;
  }
  table = (await api('/api/capabilities')).body;
  assert.deepEqual(ids(table), ['cloud:mirelo-sfx-1-5', 'cloud:seedance-2-0-mini']);
  assert.equal(table.cloud.reading, false);
});

test('Runware : un modèle pas encore ajouté dit « Prix lu à l’ajout », pas « prix inconnu »', async t => {
  // (0.6.774, relecture de l'interface, F) Son prix est dans son schéma, lu quand il est ajouté : il n'est pas inconnu.
  const runware = await fakeRunware();
  t.after(runware.close);
  const data = await folder(t);
  const { api } = await start(t, data, {
    bases: { runware: runware.base },
    catalogBases: { runware: runware.catalogBase },
  });
  await api('/api/cloud/key', { account: 'runware', key: 'rw-test' });
  await api('/api/cloud/creations', { account: 'runware', on: true, accord: ACCORD });
  const catalog = (await api('/api/cloud/catalog?account=runware')).body,
    veo = catalog.models.find(model => model.name === 'Veo 3.1 Lite');
  assert.equal(veo.priceLabel, 'Prix lu à l’ajout');
  assert.equal(veo.unread, true);
  const table = (await api('/api/cloud/models', { model: veo.id, added: true })).body,
    added = table.models.find(model => model.id === veo.id);
  assert.notEqual(added.priceFrom, null);
  assert.equal(added.unread, false);
});
