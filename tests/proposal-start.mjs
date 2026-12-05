// (0.6.538) Who starts a proposal of Moodix AI: the server decides when it goes by itself (« auto »), from the
// settings read again when it runs; a click of the user (« once ») otherwise. A stop stops it for real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ToolRuntime } from '../lib/tool-runtime.mjs';

const id = 'a1111111-1111-4111-8111-111111111111';

/** A runtime with one image model and one video model; `settings` changed by the test as the user would. */
function fixture(settings = {}, { run } = {}) {
  const config = { enabled: true, autoAllow: false, autoAllowVideos: false, maxIterations: 50, ...settings };
  const image = {
      schemaVersion: 1,
      id: 'img',
      name: 'Images',
      digest: 'i'.repeat(64),
      pipeline: 'krea2',
      mediaType: 'image',
      enabled: true,
      ready: true,
      parameters: { prompt: { policy: 'model', type: 'string' } },
      references: [],
    },
    video = { ...image, id: 'vid', name: 'Vidéos', digest: 'v'.repeat(64), pipeline: 'ltx25', mediaType: 'video' };
  const seen = { runs: 0 };
  const job = workflow => ({
    workflow,
    job: {
      pipeline: workflow.pipeline,
      parameters: { prompt: 'p', seed: 3, width: 512, height: 512, ...(workflow === video ? { stage: 'draft' } : {}) },
      components: {},
      loras: [],
      references: [],
    },
  });
  const rt = new ToolRuntime({
    engine: { state: 'ready', busy: false, stop: async () => {}, start: async () => {} },
    catalog: {
      list: async () => [image, video],
      read: async wanted => (wanted === 'vid' ? video : image),
      prepare: async wanted => job(wanted === 'vid' ? video : image),
    },
    gallery: { put: async record => record, list: async () => ({ runs: [] }) },
    getConfig: () => config,
    engineConfig: () => ({}),
    clientFactory: () => ({
      status: async () => ({ idle: true }),
      preflight: async () => {},
      run: async (asked, options) => {
        seen.runs++;
        if (run) return run(asked, options);
        return { outputs: [{ filename: 'x.png', subfolder: '', type: 'output' }] };
      },
      free: async options => ({ kept: options?.keep === true }),
    }),
  });
  const ask = (name, args) => {
    const call = { id: 'call_' + seen.runs + name, type: 'function', function: { name, arguments: '' } };
    call.function.arguments = JSON.stringify(args);
    return rt.request([call], { conversationId: id, turnId: id, messages: [] });
  };
  const make = async (proposal, permission, token = proposal.approvalToken) => {
    await rt.execute({ requestId: proposal.requestId, permission, approvalToken: token });
    await rt.finished;
    return rt.job.state;
  };
  return { rt, config, seen, ask, make };
}

test('a series of images waits for « Générer » when images wait; once begun, it follows', async () => {
  const { rt, seen, ask, make } = fixture({ autoAllow: false });
  const first = await ask('create_image', { prompt: 'image 1', series: ['image 2', 'image 3'] });
  // The defect of 0.6.528: the first image of a series said it went by itself, and went, the setting off.
  assert.equal(first.autoAllow, false);
  await assert.rejects(make(first, 'auto'), { status: 403 });
  await assert.rejects(rt.execute({ requestId: first.requestId }), { status: 403 });
  assert.equal(seen.runs, 0);
  // « Générer » (or « vas-y »): the first one goes, and the next ones follow by themselves.
  assert.equal(await make(first, 'once'), 'done');
  const second = await rt.next({ series: first.series.id });
  assert.equal(second.autoAllow, true);
  // Still with the token of its own proposal.
  await assert.rejects(make(second, 'auto', 'autre'), { status: 403 });
  assert.equal(await make(second, 'auto'), 'done');
  const third = await rt.next({ series: first.series.id });
  assert.equal(third.autoAllow, true);
  assert.equal(await make(third, 'auto'), 'done');
  assert.equal(seen.runs, 3);
});

test('a series starts by itself when images do, as one image does', async () => {
  const { rt, ask, make } = fixture({ autoAllow: true });
  const first = await ask('create_image', { prompt: 'image 1', series: ['image 2'] });
  assert.equal(first.autoAllow, true);
  assert.equal(await make(first, 'auto'), 'done');
  const second = await rt.next({ series: first.series.id });
  assert.equal(await make(second, 'auto'), 'done');
});

test('an image starts by itself only as the settings say when it runs, never on the word of the page', async () => {
  const { rt, config, seen, ask, make } = fixture({ autoAllow: true });
  const allowed = await ask('create_image', { prompt: 'un phare' });
  assert.equal(allowed.autoAllow, true);
  assert.equal(await make(allowed, 'auto'), 'done');
  // The setting switched off between the proposal and its start: it waits for the user. (0.6.554) Held for their
  // « Générer » (409, `held`): a 403 lost it, the page let it go.
  const proposal = await ask('create_image', { prompt: 'un autre phare' });
  config.autoAllow = false;
  await assert.rejects(make(proposal, 'auto'), { status: 409, held: true });
  assert.equal(seen.runs, 1);
  // Held: never by itself any more.
  await assert.rejects(make(proposal, 'auto'), { status: 403 });
  // Not with an unknown permission either; with « Générer » it goes.
  await assert.rejects(make(proposal, 'peut-être'), { status: 403 });
  assert.equal(await make(proposal, 'once'), 'done');
  // Proposed while they did not start by themselves: switched on since, the page is not trusted with it.
  const before = await ask('create_image', { prompt: 'encore' });
  assert.equal(before.autoAllow, false);
  config.autoAllow = true;
  await assert.rejects(make(before, 'auto'), { status: 403 });
});

test('a video starts by itself with its token as « vidéos seules » says, unless the application holds it', async () => {
  const { rt, config, seen, ask, make } = fixture({ autoAllowVideos: true });
  const video = await ask('create_video', { intention: 'Une astronaute' });
  assert.equal(video.autoAllow, true);
  await assert.rejects(make(video, 'auto', 'autre'), /confirmation explicite/);
  await assert.rejects(make(video, 'always'), /confirmation explicite/);
  assert.equal(await make(video, 'auto'), 'done');
  // Held (not agreed on in words, lib/video-brief.mjs): only « Générer », even after a change of the user.
  const held = await ask('create_video', { intention: 'Un phare' });
  rt.hold(held.requestId);
  await assert.rejects(make(held, 'auto'), /confirmation explicite/);
  const revised = await rt.revise({ requestId: held.requestId, approvalToken: held.approvalToken, edits: { seed: 9 } });
  assert.equal(revised.autoAllow, false);
  await assert.rejects(make(revised, 'auto'), /confirmation explicite/);
  assert.equal(await make(revised, 'once'), 'done');
  // « Vidéos seules » switched off before it runs: it waits.
  const later = await ask('create_video', { intention: 'Une forêt' });
  config.autoAllowVideos = false;
  await assert.rejects(make(later, 'auto'), { status: 409, held: true });
  await assert.rejects(make(later, 'auto'), /confirmation explicite/);
  assert.equal(seen.runs, 2);
  assert.equal(await make(later, 'once'), 'done');
});

test('« Arrêter » stops the engine at once, and the series of the image being made with it', async () => {
  let stopped = null;
  const { rt, ask } = fixture(
    { autoAllow: true },
    {
      // The engine works until it is stopped (its worker is stopped, lib/generation-worker.mjs).
      run: (asked, { signal }) =>
        new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => {
            stopped = Date.now();
            reject(Object.assign(Error('Génération arrêtée.'), { name: 'AbortError' }));
          });
        }),
    },
  );
  const first = await ask('create_image', { prompt: 'image 1', series: ['image 2', 'image 3'] });
  await rt.execute({ requestId: first.requestId, permission: 'auto', approvalToken: first.approvalToken });
  for (let tries = 0; tries < 200 && rt.job.state !== 'generating'; tries++) await new Promise(r => setTimeout(r, 5));
  assert.equal(rt.job.state, 'generating');
  const asked = Date.now();
  rt.cancel({ requestId: first.requestId });
  await rt.finished;
  assert.ok(stopped !== null && stopped - asked < 50, 'the engine is told at once');
  assert.deepEqual([rt.job.state, rt.job.error], ['cancelled', 'Génération arrêtée.']);
  // Nothing of it goes on: its next images are gone.
  await assert.rejects(rt.next({ series: first.series.id }), /terminée/);
});

test('(0.6.554) a stop after the end, the card still held, leaves the series as it is', async () => {
  // (Review of 1/12, point 9) `active` is true too while the card is not given back (gpuBlocked): a « Arrêter »
  // that came after the image was over took its series away, and the next image said « terminée ».
  const { rt, ask } = fixture({ autoAllow: true }, { run: async () => Promise.reject(Error('rien')) });
  const given = rt.clientFactory;
  rt.clientFactory = () => ({ ...given(), free: async () => Promise.reject(Error('carte prise')) });
  const first = await ask('create_image', { prompt: 'image 1', series: ['image 2'] });
  await rt.execute({ requestId: first.requestId, permission: 'auto', approvalToken: first.approvalToken });
  await rt.finished;
  assert.deepEqual([rt.job.state, rt.gpuBlocked, rt.active], ['error', true, true]);
  assert.ok(rt.series.has(first.series.id), 'its series is still there');
  rt.cancel({ requestId: first.requestId });
  assert.ok(rt.series.has(first.series.id), 'a stop of what is over takes nothing away');
});

test('a video kept for the user is held where its page is told so: with its words, or not seen yet', async () => {
  const server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
  const held = server.match(/request\.autoAllow = runtime\.hold\(request\.requestId\);/g) ?? [];
  // (0.6.552) And a proposal that asks a question (tests/proposal-question.mjs).
  assert.equal(held.length, 3);
  assert.doesNotMatch(server, /request\.autoAllow = false;/);
  // The page asks « auto » and never says « once » for what it did not ask the user.
  const page = await readFile(new URL('../public/generation-runtime.mjs', import.meta.url), 'utf8');
  assert.match(page, /if \(request\.autoAllow\) return 'auto';/);
});

test('(0.6.554) the help of the settings says how a proposal starts now, in short', async () => {
  // (Review of 1/12, point 4) « une série d’images que vous demandez part toujours seule, dans le Studio aussi »:
  // its first image waits since 0.6.538 when images wait; and since 0.6.551 nothing of the Chat is on a card.
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const tip = id => html.match(new RegExp('<label class="history-toggle" title="([^"]*)"><input id="' + id + '"'))?.[1];
  assert.equal(tip('generation-auto'), 'Pour une image proposée par Moodix AI, dans le Studio ou depuis le Chat. ' +
    'Dans une série, la première suit ce réglage, les suivantes partent seules.');
  assert.doesNotMatch(html, /part toujours seule|sur sa carte|carte de proposition|se créent tout de suite/);
  // (0.6.664) « Demander avant de remplacer un personnage » left the settings (decision of 05/12).
  assert.doesNotMatch(tip('generation-auto-video'), /Dans le Studio seulement/);
  assert.doesNotMatch(html, /generation-confirm-replace|generation-enabled/);
});
