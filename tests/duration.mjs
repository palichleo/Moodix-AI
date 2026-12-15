import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { filmToolFor } from '../lib/film-tool.mjs';
import { FILM_NOTE, ToolCatalog, framesFor } from '../lib/tool-catalog.mjs';
import { resolveNativeWorkflow, validateNativeWorkflow } from '../lib/native-workflows.mjs';

const MINIMAX_FRAMES = [124, 141, 158, 175, 192, 209, 226, 243, 260, 277, 294, 311, 328, 345];
const minimax = (frames = { policy: 'model', type: 'integer', choices: MINIMAX_FRAMES, default: 124 }) =>
  validateNativeWorkflow({
    schemaVersion: 1,
    id: 'minimax',
    enabled: true,
    pipeline: 'minimax_h3',
    mediaType: 'video',
    name: 'MiniMax H3',
    description: 'Video',
    components: Object.fromEntries(
      ['model', 'textEncoder', 'tokenizer', 'vae', 'audioVae'].map(role => [role, { policy: 'fixed', asset: role }]),
    ),
    parameters: {
      prompt: { policy: 'model', type: 'string', maxLength: 8000 },
      seed: { policy: 'random', type: 'integer' },
      width: { policy: 'fixed', value: 768 },
      height: { policy: 'fixed', value: 448 },
      steps: { policy: 'fixed', value: 8 },
      stage: { policy: 'model', type: 'string', choices: ['draft', 'final'], default: 'draft' },
      frames,
      fps: { policy: 'fixed', value: 24 },
      audio: { policy: 'fixed', value: true },
      overlap_frames: { policy: 'fixed', value: 22 },
    },
    profiles: {
      draft: { parameters: { width: 768, height: 448, frames: 124, fps: 24, steps: 8 } },
      final: { parameters: { width: 1344, height: 768, frames: 124, fps: 24, steps: 8 } },
    },
    loras: [],
    references: [{ id: 'source', role: 'source_video', required: false, name: 'Vidéo à prolonger' }],
  });
const assets = { resolve: async id => ({ id, path: join(tmpdir(), `${id}.safetensors`) }) };
const media = { mediaOf: async source => (source.output ? 'video' : 'image') };

test('a requested length becomes the closest frame count the workflow allows', () => {
  const workflow = minimax();
  assert.deepEqual(framesFor(workflow, 10), { frames: 243, seconds: 243 / 24 });
  assert.equal(framesFor(workflow, 1).frames, 124, 'below the shortest clip: the shortest');
  assert.equal(framesFor(workflow, 60).frames, 345, 'beyond the longest clip: the longest');
  // A continuation re-renders 22 source frames: "3 more seconds" needs 22 + 72 frames, and 124 is the least.
  assert.equal(framesFor(workflow, 3, { continuation: true }).frames, 124);
  assert.equal(framesFor(workflow, 8, { continuation: true }).frames, 209);
});

test('the model asks for seconds; the router picks frames and says when it rounded', async () => {
  const tools = new ToolCatalog({ list: async () => [{ ...minimax(), ready: true }] });
  const definitions = Object.fromEntries((await tools.definitions()).map(tool => [tool.function.name, tool.function]));
  // Always asked for (null = the workflow's default), so a length is not left in the prompt.
  assert.deepEqual(definitions.create_video.parameters.properties.duration.type, ['number', 'null']);
  assert.ok(definitions.create_video.parameters.required.includes('duration'));
  assert.ok(definitions.extend_video.parameters.required.includes('duration'));
  const unset = await tools.route('create_video', { prompt: 'x', intention: 'y', duration: null }, media);
  assert.equal(unset.args.frames, 124, 'null is the workflow’s standard length');
  assert.equal(definitions.create_video.parameters.properties.frames, undefined, 'no raw frame count');
  assert.match(definitions.extend_video.parameters.properties.duration.description, /new footage/);
  const created = await tools.route('create_video', { prompt: 'x', intention: 'y', duration: 10 }, media);
  assert.equal(created.args.frames, 243);
  // (0.6.460) With the comma of a French sentence (« 14.38 s » was read under a proposal).
  assert.match(created.notes.join(), /10 s → 10,13 s/);
  const decimal = await tools.route('create_video', { prompt: 'x', intention: 'y', duration: 2.5 }, media);
  assert.match(decimal.notes.join(), /^Durée : 2,5 s → 5,17 s, la plus proche que /);
  const extended = await tools.route(
    'extend_video',
    { prompt: 'x', intention: 'y', duration: 3, source: { output: '22222222-2222-4222-8222-222222222222' } },
    media,
  );
  assert.equal(extended.args.frames, 124);
  assert.match(extended.notes.join(), /ajoutée : 3 s → 4,25 s/);
  await assert.rejects(tools.route('create_video', { prompt: 'x', intention: 'y', duration: -1 }, media), /duration/);
});

test('(0.6.461) a film asked of one clip: the card says where a film is made, and a capable model how long a clip is', async () => {
  // (27/11, a real request to his chat model: « un petit film de 30 secondes avec trois plans » was answered
  // « ces trois plans de dix secondes », with one clip of 14,38 s at most on its card and not a word of the Bobine.)
  const { CAPABLE } = await import('../lib/model-wording.mjs');
  const tools = new ToolCatalog({ list: async () => [{ ...minimax(), ready: true }] });
  const film = 'Un film plus long, ou en plusieurs plans, se monte dans la Bobine : un plan par prise.';
  const asked = duration => tools.route('create_video', { prompt: 'x', intention: 'y', duration }, media);
  // Much longer than the longest clip: its length rounded, and where a film is made.
  assert.deepEqual((await asked(30)).notes, ['Durée : 30 s → 14,38 s, la plus proche que MiniMax H3 permet.', film]);
  // A little longer, or shorter: a clip, nothing of a film.
  for (const duration of [15, 10, 2.5]) assert.equal((await asked(duration)).notes.includes(film), false, String(duration));
  // The continuation of a clip is no film.
  const more = await tools.route(
    'extend_video',
    { prompt: 'x', intention: 'y', duration: 60, source: { output: '22222222-2222-4222-8222-222222222222' } },
    media,
  );
  assert.equal(more.notes.includes(film), false);
  // A capable model is told how long one clip is, and where a longer film goes; the local one by the tool of the film.
  const told = async wording =>
    (await tools.definitions(undefined, wording ? { wording } : {})).find(tool => tool.function.name === 'create_video')
      .function.parameters.properties.duration.description;
  assert.match(
    await told(CAPABLE),
    / One clip is 14\.38 seconds at most here; up to 2 seconds more are brought back to it\. A longer film does not fit in one clip: /,
  );
  assert.doesNotMatch(await told(), /make_film|at most here/);
});

test('(0.6.943) the length said of a clip is that of the model the video goes to, whatever is installed', async () => {
  // The longest of every model was said: 14,38 s (MiniMax H3), where LTX 2.5, taken since the 27/11 when the user names
  // none, makes 10,04 s. Asked for 14 s, the chat proposed a clip, and the router made a film of the Bobine of it.
  const { CAPABLE, RAILS } = await import('../lib/model-wording.mjs');
  const folder = fileURLToPath(new URL('../runner/workflows/', import.meta.url)),
    shipped = [];
  for (const file of (await readdir(folder)).filter(name => name.endsWith('.json')).sort()) {
    const workflow = JSON.parse(await readFile(folder + file, 'utf8'));
    if (workflow.mediaType === 'video') shipped.push({ ...workflow, ready: true, builtin: true });
  }
  const video = async (list, options) => {
    const catalog = new ToolCatalog({ list: async () => list }),
      tools = await catalog.definitions(undefined, options);
    return { catalog, tools, create: tools.find(tool => tool.function.name === 'create_video')?.function };
  };
  const { create, tools } = await video(shipped, { wording: CAPABLE });
  assert.match(
    create.parameters.properties.duration.description,
    / One clip is 10\.04 seconds at most here with LTX 2\.5, the model used when the user names none \(14\.38 with MiniMax H3 Omni or pi H3, 5\.06 with Wan 2\.2\); up to 2 seconds more/,
  );
  assert.match(filmToolFor({ clips: tools.clips }).function.description, /\(more than 12 seconds in all; 16 with MiniMax H3 Omni or pi H3 when/);
  // Every choice of models that make a video, with one of them still to download too: what is said is what is made.
  const makers = shipped.filter(workflow => workflow.enabled && ['MiniMax H3 Omni', 'LTX 2.5', 'pi H3', 'Wan 2.2'].includes(workflow.name));
  assert.equal(makers.length, 4);
  let compared = 0;
  for (let mask = 1; mask < 16; mask++)
    for (const lacking of [null, 'LTX 2.5']) {
      const list = makers
        .filter((_, at) => mask & (1 << at))
        .map(workflow => (workflow.name === lacking ? { ...workflow, ready: false, unavailableKind: 'files' } : workflow));
      const { catalog, tools, create } = await video(list, { wording: RAILS });
      // (Nothing makes a video from words alone: Wan 2.2 by itself starts from an image.)
      const ask = duration => catalog.route('create_video', { prompt: 'x', intention: 'y', duration }, media).catch(() => null),
        usual = await ask(5);
      if (!create || !usual) continue;
      assert.equal(tools.clips.name, usual.workflow.name, list.map(item => item.name).join());
      const film = Number(/more than (\d+) seconds/.exec(filmToolFor({ clips: tools.clips }).function.description)[1]);
      for (let seconds = 1; seconds <= 30; seconds++, compared++)
        assert.equal(seconds > film, (await ask(seconds)).notes.includes(FILM_NOTE), `${tools.clips.name} ${seconds} s`);
    }
  assert.ok(compared > 500, String(compared));
});

test('a locked clip length keeps the workflow’s value and tells the model', async () => {
  const tools = new ToolCatalog({
    list: async () => [{ ...minimax({ policy: 'fixed', value: 124 }), ready: true }],
  });
  const definitions = Object.fromEntries((await tools.definitions()).map(tool => [tool.function.name, tool.function]));
  assert.equal(definitions.create_video.parameters.properties.duration, undefined);
  const routed = await tools.route('create_video', { prompt: 'x', intention: 'y', duration: 10 }, media);
  assert.equal(routed.args.frames, undefined);
  assert.match(routed.notes.join(), /Durée ignorée/);
});

test('a length the model chose outlives the draft and final profiles', async () => {
  const workflow = minimax();
  for (const stage of ['draft', 'final']) {
    const job = await resolveNativeWorkflow(workflow, { prompt: 'x', intention: 'y', stage, frames: 243 }, assets, {
      seed: 1,
    });
    assert.equal(job.parameters.frames, 243);
  }
  const plain = await resolveNativeWorkflow(workflow, { prompt: 'x', intention: 'y', stage: 'final' }, assets, {
    seed: 1,
  });
  assert.equal(plain.parameters.frames, 124, 'without a choice, the profile still decides');
  assert.equal(plain.parameters.width, 1344);
});

test('without a chosen length, a continuation adds one profile-length clip of new footage', async () => {
  const workflow = minimax();
  const source = { references: [{ input: 'source', output_id: '22222222-2222-4222-8222-222222222222' }] };
  const options = { seed: 1, allowPendingReferences: true };
  const extended = await resolveNativeWorkflow(workflow, { prompt: 'x', intention: 'y', ...source }, assets, options);
  // 124 frames would re-render 22 source frames and add 102: 141 adds 119, the closest to 124.
  assert.equal(extended.parameters.frames, 141);
  const chosen = await resolveNativeWorkflow(
    workflow,
    { prompt: 'x', intention: 'y', frames: 124, ...source },
    assets,
    options,
  );
  assert.equal(chosen.parameters.frames, 124, 'a chosen length is kept');
  const created = await resolveNativeWorkflow(workflow, { prompt: 'x', intention: 'y' }, assets, options);
  assert.equal(created.parameters.frames, 124, 'a new clip keeps the profile length');
  const fixed = await resolveNativeWorkflow(
    minimax({ policy: 'fixed', value: 124 }),
    { prompt: 'x', intention: 'y', ...source },
    assets,
    options,
  );
  assert.equal(fixed.parameters.frames, 124, 'a locked length stays locked');
});

test('without a length, a draft is the standard clip, not the short one of its profile', async () => {
  // As LTX is shipped (a draft profile of 25 frames, a standard clip of 121), with MiniMax's numbers.
  const base = minimax({ policy: 'model', type: 'integer', choices: MINIMAX_FRAMES, default: 243 });
  const workflow = {
    ...base,
    ready: true,
    profiles: {
      draft: { parameters: { width: 768, height: 448, frames: 124, fps: 24, steps: 8 } },
      final: { parameters: { width: 1344, height: 768, frames: 243, fps: 24, steps: 8 } },
    },
  };
  const tools = new ToolCatalog({ list: async () => [workflow] });
  const created = await tools.route('create_video', { prompt: 'x', intention: 'y', duration: null }, media);
  assert.equal(created.args.frames, 243);
  const job = await resolveNativeWorkflow(workflow, created.args, assets, { seed: 1 });
  assert.equal(job.parameters.frames, 243, 'the standard length');
  assert.equal(job.parameters.width, 768, 'at the size of the draft');
  const extended = await tools.route(
    'extend_video',
    { prompt: 'x', intention: 'y', duration: null, source: { output: '22222222-2222-4222-8222-222222222222' } },
    media,
  );
  // 22 frames of the source are rendered again: 260 adds 238 new ones, the closest to 243.
  assert.equal(extended.args.frames, 260);
  const asked = await tools.route('create_video', { prompt: 'x', intention: 'y', duration: 5 }, media);
  assert.equal(asked.args.frames, 124, 'a length that was asked for is kept');
});

test('a clip length the model made up is recognised: nobody spoke of a length', async () => {
  const { inventedLength } = await import('../lib/tool-runtime.mjs');
  const user = content => ({ role: 'user', content });
  const request =
    'je veux une video qui commence avec la fille dans la balencoire, elle pointe vers la droite, puis la caméra va sur l’escalier';
  assert.equal(inventedLength([user(request)]), true);
  // « court » the verb and « le long de » the place say nothing of a length.
  for (const text of ['fais une vidéo d’un chien qui court sur la plage', 'elle marche le long de la rivière'])
    assert.equal(inventedLength([user(text)]), true, text);
  assert.equal(inventedLength([user([{ type: 'text', text: request }])]), true);
  // A number or a word about time keeps the model's answer, here or earlier in the conversation.
  for (const text of [
    'une vidéo de 8 secondes',
    'huit secondes de pluie',
    'plus longue',
    'un clip très court',
    'une vidéo courte',
    'un long plan',
    'a short clip',
    'durée libre',
    'une vidéo de 8',
  ])
    assert.equal(inventedLength([user(text)]), false, text);
  // A number that names something says nothing of a length: the label of a reference, the number of
  // a take, a format, a size, a factor. (« Any number » kept the ten seconds the model made up for
  // « anime #ref1 »: requests name references and takes by their number.)
  for (const text of [
    'Anime #ref1, la caméra avance lentement',
    'anime la ref 3',
    'pars de la référence n°3 et finis sur la Ref 12',
    'avec les refs 1 et 2',
    'Anime la prise 12',
    'reprends les PRISES 12 et 13',
    'une vidéo en 9:16',
    'au format 16/9',
    'en 1152 × 2048',
    'en 1152x2048',
    'une vidéo en 4K',
    'en 1080p',
    'agrandis-la x2 puis anime-la',
    // The model asked for by its name (the request of the 16/11: « en 9:16 sur ltx »).
    'je veux prolonger cette vidéo en 9:16 sur ltx, brouillon pour l’instant',
    'prolonge-la avec LTX 2.5',
    'une vidéo avec MiniMax H3 Omni',
    'anime-la sur ltx-2.5',
    'pars de l’image faite avec Krea 2',
    'avec H3',
  ])
    assert.equal(inventedLength([user(text)]), true, text);
  // A length said beside one of them is still a length.
  for (const text of [
    'Anime #ref1 pendant 8 secondes',
    'anime #ref1, 8',
    'la prise 12, 8 s',
    'prise 3 et 5s',
    'en 9:16, dix secondes',
    'en 1080p sur 6 s',
    '#ref2 : plus longue',
    'sur LTX 2.5, 8 secondes',
    'avec MiniMax H3 pendant 6 s',
    'LTX 2.5 10',
  ])
    assert.equal(inventedLength([user(text)]), false, text);
  assert.equal(inventedLength([user('10 secondes'), { role: 'assistant', content: 'ok' }, user('refais-la')]), false);
  // A length the model proposed and the user answered was agreed on.
  const agreed = [user(request), { role: 'assistant', content: 'Je propose 8 secondes. On y va ?' }, user('go')];
  assert.equal(inventedLength(agreed), false);
  // What the application says for the user (a review prompt) is not the user speaking.
  assert.equal(inventedLength([user(request), { role: 'user', internal: true, content: 'frame_times 0 s' }]), true);
  // An output button asks without a conversation: its length is not the model's.
  assert.equal(inventedLength([]), false);
  assert.equal(inventedLength([{ role: 'assistant', content: 'une vidéo' }]), false);
});

test('the numbers of a list of takes or of references are no length: « les prises 3, 4 et 5 » (0.6.306)', async () => {
  const { inventedLength } = await import('../lib/tool-runtime.mjs');
  const user = content => ({ role: 'user', content });
  // After a comma, the numbers of a list stayed in the text and passed for a length: the ten seconds the
  // model made up were kept.
  for (const text of [
    'enchaîne les prises 3, 4 et 5',
    'avec les refs 1, 2 et 3',
    'pars des références n°1, n°2, et n°3',
    'reprends les PRISES 12, 13 et 14 puis la ref 2',
    'enchaîne les prises 3 et 4',
  ])
    assert.equal(inventedLength([user(text)]), true, text);
  // A length said after one of them is still one: after a comma alone, with its unit, or as a format.
  for (const text of [
    'anime #ref1, 8',
    'la prise 12, 8 s',
    'la ref 1 et 8 s',
    'anime la prise 3 et 6 secondes de plus',
    'les prises 3, 4 et 5, 8 s',
    'avec les refs 1, 2 et 3 pendant 6 secondes',
  ])
    assert.equal(inventedLength([user(text)]), false, text);
});

test('a length said right after the name of a model is kept: « sur ltx 8 s » (0.6.307)', async () => {
  const { inventedLength } = await import('../lib/tool-runtime.mjs');
  const user = content => ({ role: 'user', content });
  // The number was taken for the version of the model, and the « s » left alone says nothing: the eight
  // seconds asked for were erased, and the video made with the length of its workflow.
  for (const text of [
    'anime #ref1 sur ltx 8 s',
    'avec minimax 6 s',
    'sur wan 5 s',
    'sur ltx 12 sec',
    'avec Krea 2 min',
    'sur LTX-2.5 8 s',
    'anime #ref1 avec LTX 2.5 8 s',
    'sur wan 2.2 5 secondes',
  ])
    assert.equal(inventedLength([user(text)]), false, text);
  // The version of a model is still no length.
  for (const text of ['prolonge-la avec LTX 2.5', 'sur wan 2.2', 'avec MiniMax H3 Omni', 'pars de l’image faite avec Krea 2', 'sur ltx 2'])
    assert.equal(inventedLength([user(text)]), true, text);
});


test('a workflow whose clips are all shorter than what a continuation renders again says so (0.6.404)', () => {
  // None of its frame counts is longer than the 22 frames taken again from the source: it threw « Reduce of
  // empty array with no initial value ». No workflow shipped is so; one imported could be.
  const short = {
    pipeline: 'minimax_h3',
    parameters: {
      frames: { policy: 'model', type: 'integer', choices: [9, 17], default: 9 },
      fps: { policy: 'fixed', value: 24 },
      overlap_frames: { policy: 'fixed', value: 22 },
    },
  };
  assert.throws(
    () => framesFor(short, 3, { continuation: true }),
    error => error.status === 400 && /ne peut pas prolonger une vidéo.*22 images/.test(error.message),
  );
  // A clip of its own is still given its closest length.
  assert.deepEqual(framesFor(short, 3), { frames: 17, seconds: 17 / 24 });
});
