import test from 'node:test';
import assert from 'node:assert/strict';
import { loadProviders, wellFormed } from '../lib/cloud/providers.mjs';
import { fakeOpenRouter, fakeRunware, MP4, PNG, WAV } from './fixtures/fake-cloud.mjs';
import { cloudEntries, cloudId } from '../lib/model-table.mjs';

/**
 * (0.6.673, cloud-moteur, étape 5) Les comptes de création, comme une liste de fournisseurs : OpenRouter et Runware,
 * chacun un fichier de lib/cloud/providers/. Lus contre de faux serveurs qui imitent les réponses documentées et
 * le catalogue public (extraits lus sans clé le 05/12/2026, tests/fixtures/cloud-*-catalog.json). Jamais essayés
 * avec une vraie clé.
 */
const near = (a, b) => Math.abs(a - b) < 1e-6;

test('les fournisseurs : un fichier chacun, OpenRouter d’abord, jamais essayés avec une vraie clé', async () => {
  const providers = await loadProviders();
  assert.deepEqual([...providers.keys()], ['openrouter', 'runware']);
  for (const provider of providers.values()) {
    assert.equal(provider.tried, false);
    assert.ok(provider.docs.length);
  }
  assert.equal(providers.get('openrouter').key, 'remote');
  assert.equal(providers.get('runware').key, 'own');
  assert.equal(wellFormed({ id: 'x', name: 'X' }), false);
});

test('OpenRouter : le catalogue relu dit ce que chaque modèle prend, et son prix se calcule avant', async t => {
  const fake = await fakeOpenRouter();
  t.after(fake.close);
  const openrouter = (await loadProviders()).get('openrouter');
  const models = await openrouter.models({ base: fake.base, detailed: ['bytedance-seed/seedream-5-5'] });
  const of = id => models.find(model => model.providerModel === id);
  const seedance = of('bytedance/seedance-2.0-mini');
  assert.deepEqual(seedance.uses.create_video.roles, { start_image: 1, end_image: 1 });
  assert.equal(seedance.uses.create_video.durations.min, 4);
  assert.equal(seedance.uses.create_video.durations.max, 15);
  assert.equal(seedance.realPeople, false);
  assert.equal(seedance.uses.create_video.fromComputer.video, false);
  assert.ok(seedance.limits.some(text => /vraie personne/.test(text)));
  // Une retouche de vidéo seule (Aleph), sans durée à choisir : aucun verbe de Moodix ne la demande.
  assert.equal(of('runway/aleph-2'), undefined);
  assert.deepEqual(of('x-ai/grok-imagine-video-1.5-lite').uses.create_video.roles, { start_image: 1 });
  // Images : Seedream prend jusqu'à dix images ; K3 Edit ne fait que retoucher.
  assert.deepEqual(of('bytedance-seed/seedream-5-5').uses.create_image.roles, { source: 1, reference: 9 });
  assert.deepEqual(of('krea/k3-edit').uses.create_image.needs, ['source']);
  // Un son facturé à la seconde (Seed Audio) ; une voix facturée au caractère n'en est pas un.
  assert.equal(of('bytedance-seed/seed-audio-1-5').media, 'audio');
  assert.equal(of('openai/gpt-x'), undefined);
  // Les prix, d'après le catalogue (formules de la documentation).
  const seedancePrice = openrouter.estimate(seedance, { seconds: 5, format: '16:9', inputs: {} });
  assert.ok(near(seedancePrice.usd, 0.378), seedancePrice.usd); // 1280 × 720 × 5 × 24 / 1024 jetons × 3,5 $/M
  const veo = openrouter.estimate(of('google/veo-3.1-lite'), { seconds: 8, inputs: {} });
  assert.ok(near(veo.usd, 0.4), veo.usd); // 0,05 $/s en 720p avec le son
  const hailuo = openrouter.estimate(of('minimax/hailuo-3'), { seconds: 5, inputs: {} });
  assert.ok(near(hailuo.usd, 0.65), hailuo.usd);
  const seedream = openrouter.estimate(of('bytedance-seed/seedream-5-5'), { inputs: { source: 1 } });
  // 0,035 $ (la variante « high_resolution », la plus chère : relecture 2, R2-9) + 0,008 $ par image donnée
  assert.ok(near(seedream.usd, 0.043), seedream.usd);
  // Prix inconnu avant : jamais proposé (null).
  assert.equal(openrouter.estimate(of('krea/k3-edit'), { inputs: {} }), null);
  const audio = openrouter.estimate(of('bytedance-seed/seed-audio-1-5'), {});
  assert.equal(audio.max, true);
  assert.ok(near(audio.usd, 0.9));
  // Le catalogue se lit sans clé.
  assert.ok(fake.log.filter(line => line.path.endsWith('/models')).every(line => line.auth === null));
});

test('OpenRouter : une vidéo envoyée, suivie, récupérée ; la clé ne va que chez OpenRouter', async t => {
  const fake = await fakeOpenRouter({ polls: 2 });
  t.after(fake.close);
  const openrouter = (await loadProviders()).get('openrouter');
  const models = await openrouter.models({ base: fake.base });
  const seedance = models.find(model => model.providerModel === 'bytedance/seedance-2.0-mini');
  const sent = await openrouter.submit({
    key: 'sk-or-test',
    base: fake.base,
    model: seedance,
    request: {
      prompt: 'a fox',
      seconds: 5,
      format: '16:9',
      inputs: { start_image: [{ bytes: PNG, mime: 'image/png' }] },
    },
  });
  assert.equal(sent.job.id, 'gen-vid-1');
  const body = fake.log.find(line => line.method === 'POST' && line.path === '/api/v1/videos').body;
  assert.equal(body.model, 'bytedance/seedance-2.0-mini');
  assert.equal(body.duration, 5);
  assert.equal(body.resolution, '720p');
  assert.equal(body.frame_images[0].frame_type, 'first_frame');
  assert.match(body.frame_images[0].image_url.url, /^data:image\/png;base64,/);
  assert.equal(body.provider.data_collection, 'deny');
  assert.equal(fake.log.at(-1).headers['x-openrouter-app-visibility'], 'hidden');
  assert.equal((await openrouter.poll({ key: 'sk-or-test', base: fake.base, job: sent.job })).state, 'running');
  assert.equal((await openrouter.poll({ key: 'sk-or-test', base: fake.base, job: sent.job })).progress, 40);
  const done = await openrouter.poll({ key: 'sk-or-test', base: fake.base, job: sent.job });
  assert.equal(done.state, 'done');
  assert.ok(done.files[0].bytes.equals(MP4));
  assert.equal(done.cost, 0.37);
  // Une adresse de suivi ailleurs qu'OpenRouter : remplacée par la sienne, la clé n'y part pas.
  const before = fake.log.length;
  const elsewhere = { id: 'gen-vid-1', polling: 'http://evil.example/x' };
  await openrouter.poll({ key: 'sk-or-test', base: fake.base, job: elsewhere });
  assert.equal(fake.log.length, before + 2);
});

test('OpenRouter : une image et un son reviennent tout de suite ; les dépenses de la clé se lisent', async t => {
  const fake = await fakeOpenRouter();
  t.after(fake.close);
  const openrouter = (await loadProviders()).get('openrouter');
  const models = await openrouter.models({ base: fake.base, detailed: ['bytedance-seed/seedream-5-5'] });
  const image = await openrouter.submit({
    key: 'sk-or-test',
    base: fake.base,
    model: models.find(model => model.providerModel === 'bytedance-seed/seedream-5-5'),
    request: { prompt: 'a fox', inputs: {} },
  });
  assert.ok(image.done.files[0].bytes.equals(PNG));
  assert.equal(image.done.cost, 0.028);
  const sound = await openrouter.submit({
    key: 'sk-or-test',
    base: fake.base,
    model: models.find(model => model.providerModel === 'bytedance-seed/seed-audio-1-5'),
    request: { prompt: 'rain on a tin roof', inputs: {} },
  });
  assert.ok(sound.done.files[0].bytes.equals(WAV));
  assert.equal(sound.done.generationId, 'gen-audio-1');
  const spent = await openrouter.spending({ key: 'sk-or-test', base: fake.base });
  assert.deepEqual(spent, { limitRemaining: null, limit: null, today: 0.4, week: 0.9, month: 1.2 });
});

test('OpenRouter : refus, crédit épuisé, panne et tâche ratée sont dits en français', async t => {
  const fake = await fakeOpenRouter({ polls: 0 });
  t.after(fake.close);
  const openrouter = (await loadProviders()).get('openrouter');
  const seedance = (await openrouter.models({ base: fake.base })).find(
    model => model.providerModel === 'bytedance/seedance-2.0-mini',
  );
  const attempt = async (prompt, key = 'sk-or-test') => {
    try {
      await openrouter.submit({ key, base: fake.base, model: seedance, request: { prompt, seconds: 5, inputs: {} } });
      return null;
    } catch (error) {
      return openrouter.failure(error, { name: 'Seedance 2.0 Mini' });
    }
  };
  assert.match((await attempt('CREDIT')).message, /^Crédit insuffisant sur le compte OpenRouter/);
  assert.equal(
    (await attempt('PERSON')).message,
    'Seedance 2.0 Mini refuse les images qui peuvent montrer une vraie personne.',
  );
  const boom = await attempt('BOOM');
  assert.equal(boom.sent, true);
  assert.match(boom.message, /a pu partir/);
  assert.match((await attempt('x', 'wrong')).message, /clé du compte OpenRouter est refusée/);
  const sent = await openrouter.submit({
    key: 'sk-or-test',
    base: fake.base,
    model: seedance,
    request: { prompt: 'FAIL', seconds: 5, inputs: {} },
  });
  const failed = await openrouter.poll({ key: 'sk-or-test', base: fake.base, job: sent.job });
  assert.equal(failed.state, 'failed');
  assert.match(failed.error, /Content blocked/);
});

test('Runware : catalogue public, modes du schéma, prix, tâche suivie, fichier récupéré sans la clé', async t => {
  const fake = await fakeRunware({ polls: 1 });
  t.after(fake.close);
  const runware = (await loadProviders()).get('runware');
  const models = await runware.models({
    catalogBase: fake.catalogBase,
    detailed: ['bytedance:seedance@2.0-mini', 'bytedance:seedream@5.5'],
  });
  const seedance = models.find(model => model.providerModel === 'bytedance:seedance@2.0-mini');
  assert.deepEqual(seedance.uses.create_video.roles, { start_image: 1, end_image: 1, reference: 9 });
  assert.deepEqual(seedance.uses.create_video.apart, [['start_image', 'end_image'], ['reference']]);
  assert.deepEqual(seedance.uses.create_video.durations, { min: 4, max: 15 });
  const price = runware.estimate(seedance, { seconds: 5, resolution: '720p', inputs: {} });
  assert.ok(near(price.usd, 0.4084), price.usd);
  // Sans son schéma (non détaillé), un modèle de l'index n'a pas de prix : jamais proposé.
  const veo = models.find(model => model.providerModel === 'google:veo@3.1-lite');
  assert.equal(runware.estimate(veo, { seconds: 4, inputs: {} }), null);
  // Le même Seedance par OpenRouter et par Runware : une seule entrée de la table, deux comptes.
  const openrouterModel = {
    ...seedance,
    account: 'openrouter',
    providerModel: 'bytedance/seedance-2.0-mini',
    name: 'ByteDance: Seedance 2.0 Mini',
  };
  const [entry] = cloudEntries([openrouterModel, seedance], { added: [cloudId('Seedance 2.0 Mini')] });
  assert.deepEqual(entry.routes.map(route => route.account), ['openrouter', 'runware']);
  // Une vidéo : envoyée en async, suivie, téléchargée sans la clé.
  const asked = { key: 'rw-test', base: fake.base };
  const fox = { prompt: 'a fox', seconds: 5, inputs: {} };
  const sent = await runware.submit({ ...asked, model: seedance, request: fox });
  const task = fake.log.find(line => line.method === 'POST').body[0];
  assert.equal(task.taskType, 'videoInference');
  assert.equal(task.deliveryMethod, 'async');
  assert.equal(task.includeCost, true);
  assert.deepEqual([task.width, task.height], [1280, 720]);
  assert.equal((await runware.poll({ ...asked, job: sent.job, model: seedance })).state, 'running');
  const done = await runware.poll({ key: 'rw-test', base: fake.base, job: sent.job, model: seedance });
  assert.equal(done.state, 'done');
  assert.ok(done.files[0].bytes.equals(MP4));
  assert.equal(done.cost, 0.41);
  assert.equal(fake.log.find(line => line.path === '/files/video.mp4').auth, null);
  // Une image : tout de suite.
  const seedream = models.find(model => model.providerModel === 'bytedance:seedream@5.5');
  const image = await runware.submit({ ...asked, model: seedream, request: { prompt: 'x', inputs: {} } });
  assert.ok(image.done.files[0].bytes.equals(PNG));
  // Crédit épuisé, clé refusée : en français.
  try {
    await runware.submit({ ...asked, model: seedream, request: { prompt: 'CREDIT', inputs: {} } });
    assert.fail('refus attendu');
  } catch (error) {
    assert.match(runware.failure(error).message, /^Solde insuffisant sur le compte Runware/);
  }
});
