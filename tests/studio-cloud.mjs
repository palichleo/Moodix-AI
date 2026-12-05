import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApplication } from '../server.mjs';
import { fakeOpenRouter, fakeRunware } from './fixtures/fake-cloud.mjs';
import { CloudLedger } from '../lib/cloud/ledger.mjs';
import { withCloud } from '../lib/studio-cloud.mjs';
import {
  FROM_COMPUTER,
  ONE_AT_A_TIME,
  cloudAddOff,
  cloudAlternative,
  cloudGo,
  cloudGoTip,
  cloudMismatch,
  cloudNote,
  cloudOption,
  cloudPrice,
  cloudRefusal,
  cloudShapeHeld,
  cloudSizing,
  cloudTake,
  cloudTriesHeld,
  cloudWanted,
  draftPrice,
} from '../public/studio-cloud.mjs';
import { essentials } from '../public/media-details.mjs';

/**
 * (0.6.714) Le Studio sait créer avec un modèle CLOUD : les modèles d'un compte qui crée sont dans ses listes, avec
 * CLOUD et leur prix ; leurs cases et leurs réglages sont ceux de la table ; le prix suit les réglages et c'est celui
 * de la fenêtre d'accord ; rien ne part sans le clic ; sans compte qui crée, rien ne change. Contre les faux services
 * des tests (jamais une vraie clé, jamais un appel payant).
 */
const folder = async t => {
  const path = await mkdtemp(join(tmpdir(), 'moodix-studio-cloud-'));
  t.after(() => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return path;
};
const CONNECTION = '11111111-2222-4333-8444-555555555555';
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
    return { status: response.status, body: parsed, text };
  };
  return { app, api };
}
const ACCORD = { adult: true, understood: true, cap: 10 };
/** Les outils du Studio, relus jusqu'à ce que les catalogues soient lus (comme la page le fait, `cloudLater`). */
async function studioTools(api) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const studio = (await api('/api/studio')).body;
    if (!studio.cloudLater && Object.values(studio.tools).flat().some(item => item.cloud)) return studio;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  throw Error('les modèles CLOUD ne sont jamais venus');
}
const cloudOf = studio => Object.values(studio.tools).flat().filter(item => item.cloud);

test('sans compte qui crée, le Studio est celui d’avant : aucun mot du cloud', async t => {
  const fake = await fakeOpenRouter();
  t.after(fake.close);
  const data = await folder(t);
  const { api } = await start(t, data, { bases: { openrouter: fake.base } });
  // Aucun compte.
  let studio = await api('/api/studio');
  assert.equal(studio.status, 200);
  assert.doesNotMatch(studio.text, /cloud/i);
  // Un compte connecté (la clé du chat), ses créations éteintes : rien non plus.
  await openRouterAccount(data);
  studio = await api('/api/studio');
  assert.doesNotMatch(studio.text, /cloud/i);
  assert.equal(fake.log.length, 0, 'aucune requête vers le service');
  // Ce que la page en ferait : un modèle de cet ordinateur ne dit rien de CLOUD.
  const local = { id: 'ltx', name: 'LTX 2.5', roles: {}, lengths: { seconds: [5], standard: 5 } };
  assert.equal(cloudNote(local), '');
  assert.equal(cloudGo(local, { length: 5 }), '');
  assert.equal(cloudTriesHeld(local), '');
  assert.equal(cloudRefusal(local, { end_image: [{ source: { resource: 'r' } }] }), '');
  assert.equal(cloudAddOff(local, 'Image de fin'), '');
  const wanted = { verb: 'create_video', args: { prompt: 'x', width: 512 }, edits: { seed: 3 }, styles: [], model: local };
  assert.equal(cloudWanted(wanted, local, {}), wanted);
  assert.equal(withCloud({ create_video: [local] }, null).create_video[0], local);
  assert.equal(cloudTake({ parameters: { width: 512 } }), null);
  assert.ok(!essentials({ workflowName: 'LTX 2.5', parameters: {} }, 'video').some(line => line.key === 'cloud'));
});

test('un compte qui crée : ses modèles ajoutés dans le Studio, CLOUD, leurs cases et leurs réglages de la table', async t => {
  const openrouter = await fakeOpenRouter();
  const runware = await fakeRunware();
  t.after(openrouter.close);
  t.after(runware.close);
  const data = await folder(t);
  await openRouterAccount(data);
  const { api } = await start(t, data, {
    bases: { openrouter: openrouter.base, runware: runware.base },
    catalogBases: { runware: runware.catalogBase },
  });
  assert.equal((await api('/api/cloud/creations', { account: 'openrouter', on: true, accord: ACCORD })).status, 200);
  // Rien d'ajouté : aucun modèle CLOUD (seuls ceux de sa liste entrent dans la table).
  assert.equal(cloudOf((await api('/api/studio')).body).length, 0);
  for (const model of ['seedance-2-0-mini', 'grok-imagine-video-1-5-lite', 'seedream-5-5', 'k3-edit', 'seed-audio-1-5'])
    await api('/api/cloud/models', { model: `cloud:${model}`, added: true });
  const studio = await studioTools(api);
  const names = verb => studio.tools[verb].map(item => item.name);
  assert.deepEqual(names('create_video'), ['Grok Imagine Video 1.5 Lite', 'Seedance 2.0 Mini']);
  assert.deepEqual(names('create_image'), ['Seedream 5.5', 'K3 Edit']);
  assert.deepEqual(names('create_audio'), ['Seed Audio 1.5']);
  // Jamais dans les verbes qui demandent une vidéo de cet ordinateur.
  for (const verb of ['extend_video', 'replace_character', 'refilm_video', 'upscale', 'interpolate'])
    assert.ok(!(studio.tools[verb] ?? []).some(item => item.cloud), verb);
  const seedance = studio.tools.create_video.find(item => item.id === 'cloud:seedance-2-0-mini');
  // Ses cases : celles que la table dit (image de début et de fin), pas de référence ; aucune taille, graine, LoRA.
  assert.deepEqual(
    Object.fromEntries(Object.entries(seedance.roles).map(([role, spec]) => [role, spec.count])),
    { start_image: 1, end_image: 1, reference: 0 },
  );
  assert.deepEqual(seedance.settings, []);
  assert.deepEqual(seedance.loras, []);
  assert.equal(seedance.limits, undefined);
  assert.equal(seedance.seeded, false);
  assert.equal(seedance.styled, false);
  // Ses durées et ses formats : ceux du catalogue (4 à 15 s ; ses formats que le Studio connaît).
  assert.deepEqual(seedance.lengths, { seconds: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], standard: 5 });
  assert.deepEqual(seedance.cloud.formats, ['1:1', '3:4', '9:16', '4:3', '16:9', '21:9']);
  assert.equal(seedance.cloud.account, 'openrouter');
  assert.equal(seedance.cloud.accountName, 'OpenRouter');
  assert.equal(seedance.cloud.resolution, '720p');
  // Dans la liste : son nom, puis « CLOUD · ≈ 0,38 $ les 5 s » (le prix publié, 16:9 et 5 s).
  assert.equal(cloudNote(seedance), 'CLOUD · ≈ 0,38 $ les 5 s');
  const option = { dataset: {}, textContent: '' };
  cloudOption(option, seedance);
  assert.deepEqual(
    { text: option.textContent, ...option.dataset },
    { text: 'Seedance 2.0 Mini', note: 'CLOUD · ≈ 0,38 $ les 5 s', face: 'Seedance 2.0 Mini', faceMore: 'CLOUD' },
  );
  // Un modèle sans prix publié avant : grisé, avec sa raison, jamais proposable.
  const k3 = studio.tools.create_image.find(item => item.name === 'K3 Edit');
  assert.match(k3.unavailable, /Prix inconnu avant la création/);
  assert.equal(cloudPrice(k3), null);
  // Un son facturé à la seconde produite : son plafond, « au plus ».
  assert.equal(cloudNote(studio.tools.create_audio[0]), 'CLOUD · au plus 0,90 $');
  // Aucune vidéo de cet ordinateur : la place « Vidéo d’entrée » grisée, avec la raison.
  assert.equal(cloudAddOff(seedance, 'Vidéo d’entrée'), FROM_COMPUTER);
  assert.equal(cloudAddOff(seedance, 'Référence'), 'Seedance 2.0 Mini ne prend pas de référence.');
  assert.equal(cloudAddOff(seedance, 'Image de fin'), '');
  const grok = studio.tools.create_video.find(item => item.name === 'Grok Imagine Video 1.5 Lite');
  assert.equal(cloudAddOff(grok, 'Image de fin'), 'Grok Imagine Video 1.5 Lite ne prend pas d’image de fin.');
  // Une création à la fois : pas de « − 1 + ».
  assert.equal(cloudTriesHeld(seedance), ONE_AT_A_TIME);
  // Ses formats : le format du mode gardé quand il le fait, sinon 16:9.
  const draft = { format: '2:3' };
  assert.deepEqual(
    cloudSizing(seedance, draft).formats.map(format => format.id),
    ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
  );
  assert.equal(draft.format, '16:9');
  assert.equal(cloudShapeHeld(seedance), '');
  assert.equal(cloudShapeHeld(studio.tools.create_audio[0]), 'Seed Audio 1.5 choisit lui-même son format.');
});

test('le prix du Studio suit les réglages, et c’est celui de la fenêtre d’accord ; rien ne part sans le clic', async t => {
  const fake = await fakeOpenRouter({ polls: 0 });
  t.after(fake.close);
  const data = await folder(t);
  await openRouterAccount(data);
  const { api } = await start(t, data, { bases: { openrouter: fake.base } });
  await api('/api/cloud/creations', { account: 'openrouter', on: true, accord: ACCORD });
  for (const model of ['seedance-2-0-mini', 'grok-imagine-video-1-5-lite', 'seedream-5-5'])
    await api('/api/cloud/models', { model: `cloud:${model}`, added: true });
  const studio = await studioTools(api);
  const conversationId = randomUUID();
  /** « Créer » du Studio : sa demande (studio.mjs, `request`, puis cloudWanted), envoyée comme il l'envoie. */
  const ask = (model, draft, args = {}) => {
    const wanted = cloudWanted(
      {
        verb: model.verb,
        // Ce que request() met pour un modèle local et qu'un modèle CLOUD ne prend pas : retiré.
        args: { prompt: 'A red fox runs through snow.', intention: 'Création demandée dans le Studio.', ...args },
        edits: { width: 1344, height: 768 },
        styles: [{ name: 'grain.safetensors', strength: 0.6 }],
        model,
        maquette: { guide: true },
      },
      model,
      draft,
    );
    assert.deepEqual(wanted.edits, {});
    assert.deepEqual(wanted.styles, []);
    assert.equal(wanted.maquette, undefined);
    return api('/api/tools/action', {
      studio: true,
      conversationId,
      name: wanted.verb,
      arguments: wanted.args,
    }).then(answer => ({ ...answer, wanted }));
  };
  const seedance = studio.tools.create_video.find(item => item.id === 'cloud:seedance-2-0-mini');
  for (const [length, format] of [
    [5, '16:9'],
    [8, '1:1'],
    [15, '21:9'],
  ]) {
    const draft = { length, format, inputs: {} };
    const shown = draftPrice(seedance, draft);
    const asked = await ask(seedance, draft, { duration: length, width: 512, seed: 4, loras: [], camera: 'push in' });
    assert.equal(asked.status, 200, asked.text);
    assert.deepEqual(Object.keys(asked.wanted.args).sort(), ['duration', 'format', 'intention', 'prompt', 'workflow']);
    const proposal = asked.body;
    // Un modèle CLOUD demandé, le même proposé : rien à dire.
    assert.equal(cloudMismatch(asked.wanted, proposal), '');
    assert.equal(proposal.cloud.model, 'Seedance 2.0 Mini');
    assert.equal(proposal.autoAllow, false);
    // Le prix montré par le Studio est celui de la fenêtre.
    assert.ok(Math.abs(shown.usd - proposal.cloud.price) < 1e-6, `${shown.usd} ≠ ${proposal.cloud.price}`);
    assert.equal(shown.label, proposal.cloud.priceLabel);
    assert.equal(cloudGo(seedance, draft), `Créer · ${shown.short}`);
    assert.match(cloudGoTip(seedance, draft), /^Seedance 2\.0 Mini · CLOUD · OpenRouter · ≈ .* · votre accord/);
  }
  // Plus long, plus cher ; un autre format, un autre prix (au jeton vidéo : la taille compte).
  const at = (length, format) => draftPrice(seedance, { length, format, inputs: {} }).usd;
  assert.ok(at(10, '16:9') > at(5, '16:9'));
  assert.ok(at(5, '1:1') < at(5, '16:9'));
  // Une image donnée qui se paie : le prix la compte, comme la fenêtre.
  const grok = studio.tools.create_video.find(item => item.name === 'Grok Imagine Video 1.5 Lite');
  const seedream = studio.tools.create_image.find(item => item.name === 'Seedream 5.5');
  const image = { source: { image: 'data:image/png;base64,AAAA' } };
  assert.ok(draftPrice(seedream, { format: '1:1', inputs: { reference: [image] } }).usd > cloudPrice(seedream).usd);
  assert.equal(draftPrice(grok, { length: 5, format: '16:9', inputs: {} }).label, '≈ 0,15 $ les 5 s');
  // Rien n'est parti : aucune création envoyée au service.
  assert.equal(fake.log.filter(line => line.method === 'POST').length, 0);
  // Sans l'accord (le clic de la fenêtre), refusé ; avec, la prise arrive comme une prise du Studio.
  const draft = { length: 5, format: '9:16', inputs: {} };
  const proposal = (await ask(seedance, draft, { duration: 5 })).body;
  const execute = body =>
    api('/api/tools/execute', { requestId: proposal.requestId, approvalToken: proposal.approvalToken, ...body });
  assert.equal((await execute({ permission: 'once', studio: true })).status, 403);
  assert.equal(fake.log.filter(line => line.method === 'POST').length, 0);
  const started = await execute({ permission: 'once', studio: true, cloudAgreement: proposal.cloud.agreement });
  assert.equal(started.status, 202, started.text);
  let job;
  for (const until = Date.now() + 30000; Date.now() < until; ) {
    job = (await api('/api/tools/job')).body;
    if (job && ['done', 'error', 'cancelled'].includes(job.state)) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(job.state, 'done', job.error);
  const runs = (await api(`/api/gallery/${conversationId}?images=0`)).body.runs;
  const take = runs.find(run => run.id === job.record.id);
  assert.ok(take, 'la prise est rangée avec les prises de sa conversation');
  assert.equal(take.workflowName, 'Seedance 2.0 Mini');
  assert.equal(take.parameters.format, '9:16');
  assert.equal(take.parameters.cloud.accountName, 'OpenRouter');
  assert.ok(Number.isInteger(take.outputs[0].take));
  // Sa fiche : le modèle, CLOUD, le compte et ce qu'elle a coûté (le coût que le service a dit).
  assert.deepEqual(cloudTake(take), {
    account: 'OpenRouter',
    amount: '0,37 $',
    value: 'OpenRouter · 0,37 $',
    title: 'Créée chez OpenRouter · prix accordé 0,38 $ · coût 0,37 $',
  });
  const lines = essentials(take, 'video');
  assert.deepEqual(
    lines.slice(0, 2).map(line => [line.label, line.value]),
    [
      ['Modèle', 'Seedance 2.0 Mini'],
      ['CLOUD', 'OpenRouter · 0,37 $'],
    ],
  );
});

test('les refus du serveur, dits en français, sur le chemin du Studio', async t => {
  const fake = await fakeOpenRouter({ polls: 50 });
  t.after(fake.close);
  const data = await folder(t);
  await openRouterAccount(data);
  const { api } = await start(t, data, { bases: { openrouter: fake.base } });
  await api('/api/cloud/creations', { account: 'openrouter', on: true, accord: ACCORD });
  await api('/api/cloud/models', { model: 'cloud:grok-imagine-video-1-5-lite', added: true });
  let studio = await studioTools(api);
  const grok = studio.tools.create_video.find(item => item.name === 'Grok Imagine Video 1.5 Lite');
  const conversationId = randomUUID();
  const ask = (model, args = {}) =>
    api('/api/tools/action', {
      studio: true,
      conversationId,
      name: 'create_video',
      arguments: cloudWanted(
        { verb: 'create_video', args: { prompt: 'A red fox.', duration: 5, ...args }, edits: {}, styles: [], model },
        model,
        { format: '16:9' },
      ).args,
    });
  // Une entrée que le modèle ne prend pas (une image de fin pour Grok), si la page la laissait passer : refusée, et
  // aucun autre modèle ici ne le fait (cette copie n'a aucun modèle local) : rien n'est proposé.
  const end = { image: 'data:image/png;base64,AAAA' };
  const refused = await ask(grok, { end_image: end });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /^Grok Imagine Video 1\.5 Lite ne prend pas une image de fin.*rien n’est proposé/);
  // La page, elle, grise « Créer » d'abord, et dit pourquoi.
  assert.equal(
    cloudRefusal(grok, { end_image: [{ source: end }] }),
    'Grok Imagine Video 1.5 Lite ne prend pas d’image de fin.',
  );
  // Un autre modèle CLOUD qui la prend : le serveur le propose à sa place (sa note le dit) ; le Studio n'envoie rien.
  await api('/api/cloud/models', { model: 'cloud:seedance-2-0-mini', added: true });
  studio = await studioTools(api);
  const seedance = studio.tools.create_video.find(item => item.id === 'cloud:seedance-2-0-mini');
  const rerouted = await ask(grok, { end_image: end });
  assert.equal(rerouted.status, 200, rerouted.text);
  assert.equal(rerouted.body.cloud.model, 'Seedance 2.0 Mini');
  assert.match(
    cloudMismatch({ model: grok }, rerouted.body),
    /^Grok Imagine Video 1\.5 Lite ne prend pas une image de fin : la proposition passe par Seedance 2\.0 Mini/,
  );
  await api('/api/tools/cancel', { requestId: rerouted.body.requestId });
  // Le plafond : 9,80 $ déjà dépensés ce mois-ci, la création de 0,38 $ ne se propose pas.
  const ledger = new CloudLedger(data);
  await ledger.add({ account: 'openrouter', model: 'x', estimate: 9.8, state: 'done', cost: 9.8 });
  const capped = await ask(seedance);
  assert.equal(capped.status, 403);
  assert.match(capped.body.error, /^Plafond de 10,00 \$ atteint pour OpenRouter ce mois-ci/);
  await api('/api/cloud/cap', { account: 'openrouter', cap: 25 });
  // Une autre création en cours : une à la fois, CLOUD compris.
  const first = (await ask(seedance)).body,
    second = (await ask(seedance)).body;
  const go = proposal =>
    api('/api/tools/execute', {
      requestId: proposal.requestId,
      approvalToken: proposal.approvalToken,
      permission: 'once',
      studio: true,
      cloudAgreement: proposal.cloud.agreement,
    });
  assert.equal((await go(first)).status, 202);
  const busy = await go(second);
  assert.equal(busy.status, 409);
  assert.equal(busy.body.error, 'Une création est déjà en cours : une à la fois.');
  await api('/api/tools/cancel', { jobId: (await api('/api/tools/job')).body.id });
  // Le compte coupé : plus rien de CLOUD n'est proposé.
  await api('/api/cloud/creations', { account: 'openrouter', on: false });
  const off = await ask(seedance);
  assert.notEqual(off.status, 200);
  assert.equal(typeof off.body.error, 'string');
  assert.ok(!cloudOf((await api('/api/studio')).body).length, 'le Studio ne les liste plus');
});

test('le modèle CLOUD choisi par défaut est celui que le Studio a en main ; sans carte graphique, il reste prêt', async t => {
  const fake = await fakeOpenRouter();
  t.after(fake.close);
  const data = await folder(t);
  await openRouterAccount(data);
  const { api } = await start(t, data, { bases: { openrouter: fake.base } });
  await api('/api/cloud/creations', { account: 'openrouter', on: true, accord: ACCORD });
  for (const model of ['seedance-2-0-mini', 'grok-imagine-video-1-5-lite'])
    await api('/api/cloud/models', { model: `cloud:${model}`, added: true });
  await studioTools(api);
  assert.equal((await api('/api/capabilities/default', { usage: 'video', model: 'cloud:seedance-2-0-mini' })).status, 200);
  const studio = await studioTools(api);
  assert.equal(studio.tools.create_video[0].id, 'cloud:seedance-2-0-mini');
  // Comme le serveur les range avec les modèles de cet ordinateur : le défaut CLOUD en tête, les autres CLOUD après.
  const local = (id, more = {}) => ({ id, name: id, roles: {}, ...more });
  const cloud = {
    tools: { create_video: [local('cloud:a', { cloud: {} }), local('cloud:b', { cloud: {} })] },
    first: { create_video: 'cloud:b' },
  };
  assert.deepEqual(
    withCloud({ create_video: [local('ltx'), local('wan')] }, cloud).create_video.map(item => item.id),
    ['cloud:b', 'ltx', 'wan', 'cloud:a'],
  );
  // Sans carte graphique : les modèles locaux grisés avec leur raison (le Studio prend le premier qui ne l'est pas),
  // les modèles CLOUD prêts.
  const nvidia = name => `${name} demande une carte graphique NVIDIA : son pilote n’en voit aucune sur cet ordinateur.`;
  const listed = withCloud({ create_video: [local('ltx', { unavailable: nvidia('LTX 2.5') })] }, {
    tools: { create_video: studio.tools.create_video },
    first: {},
  }).create_video;
  assert.equal(listed[0].unavailable, nvidia('LTX 2.5'));
  assert.equal(listed.find(item => !item.unavailable).id, studio.tools.create_video[0].id);
});

test('le garde-fou du Studio : ce qui est dans les cases, et un modèle qui sait le faire', () => {
  const image = id => ({ source: { resource: id } });
  const seedance = {
    id: 'cloud:seedance',
    name: 'Seedance 2.0 Mini',
    roles: { start_image: { count: 1 }, end_image: { count: 1 }, reference: { count: 0 } },
    cloud: { apart: [['start_image', 'end_image'], ['reference']], formats: [] },
  };
  const ltx = {
    id: 'ltx',
    name: 'LTX 2.5',
    roles: { start_image: { count: 1 }, end_image: { count: 1 }, reference: { count: 3 } },
  };
  const wan = { id: 'wan', name: 'Wan 2.2', roles: { start_image: { count: 1 } }, unavailable: 'Pas de carte.' };
  const veo = {
    id: 'cloud:veo',
    name: 'Veo 3.1 Lite',
    roles: { start_image: { count: 1 }, end_image: { count: 1 }, reference: { count: 2 } },
    cloud: { apart: [], formats: [] },
  };
  assert.equal(cloudRefusal(seedance, {}), '');
  assert.equal(cloudRefusal(seedance, { start_image: [image('a')], end_image: [image('b')] }), '');
  assert.equal(cloudRefusal(seedance, { reference: [image('a')] }), 'Seedance 2.0 Mini ne prend pas de référence.');
  // Une case vide (sans source) ne compte pas.
  assert.equal(cloudRefusal(seedance, { reference: [{ preview: 'x' }] }), '');
  // Une vidéo à suivre (une place que son verbe n'a pas) : jamais vers un service.
  assert.equal(cloudRefusal(seedance, { source: [image('v')] }), FROM_COMPUTER);
  // Une image tirée d'une vidéo.
  assert.match(cloudRefusal(seedance, { start_image: [{ source: { output: 'o', frame: 'last' } }] }), /tirée d’une vidéo/);
  // Ce qui ne va pas ensemble chez lui.
  const apart = { ...seedance, roles: { ...seedance.roles, reference: { count: 2 } } };
  assert.equal(
    cloudRefusal(apart, { start_image: [image('a')], reference: [image('b')] }),
    'Seedance 2.0 Mini ne prend pas l’image de début avec les références.',
  );
  // Une suite : rien à refuser ici (sa vidéo n'est pas une case).
  assert.equal(cloudRefusal(seedance, { reference: [image('a')] }, { id: 'clip' }), '');
  // Un modèle qui sait le faire : LOCAL prêt d'abord, puis CLOUD ; jamais un grisé.
  const given = { reference: [image('a')] };
  assert.equal(cloudAlternative([seedance, wan, veo, ltx], seedance, given).id, 'ltx');
  assert.equal(cloudAlternative([seedance, wan, veo], seedance, given).id, 'cloud:veo');
  assert.equal(cloudAlternative([seedance, wan], seedance, given), null);
  // Un modèle CLOUD demandé, un autre proposé (le garde-fou du serveur) : rien ne part, et pourquoi.
  assert.equal(
    cloudMismatch({ model: seedance }, { notes: ['Seedance 2.0 Mini ne prend pas des sujets : la proposition passe par LTX 2.5.'] }),
    'Seedance 2.0 Mini ne prend pas des sujets : la proposition passe par LTX 2.5.',
  );
  assert.match(cloudMismatch({ model: ltx }, { cloud: {} }), /CLOUD à la place du modèle choisi/);
  assert.equal(cloudMismatch({ model: ltx }, {}), '');
});
