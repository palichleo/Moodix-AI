import test from 'node:test';
import assert from 'node:assert/strict';
import { STUDIO_ID, STUDIO_VERBS, enrichedPrompt, enrichMessages } from '../lib/studio.mjs';
import { ToolRuntime, checkStyles } from '../lib/tool-runtime.mjs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createApplication } from '../server.mjs';
import { setupCitedTakes } from '../public/cited-takes.mjs';
import { preparationBytes } from '../lib/python-environment.mjs';

// (0.6.506) The engine of a new installation as the server says it on Windows (measured on 27/11): « 2,1 Go ».
const ENGINE = preparationBytes('win32');

/** The project each file dropped in the Studio was kept in (« #ref3 » of that project). */
const importedInto = [];

test('a prompt is enriched from what the user typed, for the creation it is for', () => {
  const [system, user] = enrichMessages('  un renard dans la neige  ');
  // What was typed is the whole request; the model is told to keep it and add what is missing.
  assert.equal(user.content, 'un renard dans la neige');
  assert.match(system.content, /the prompt of an image/);
  assert.match(system.content, /Keep everything the user asked for/);
  assert.match(system.content, /Answer with the prompt alone/);
  // The same guidance as when the chat model writes a prompt itself, per kind of creation.
  assert.match(system.content, /three to six sentences in English/);
  const [video] = enrichMessages('un renard', { verb: 'create_video' });
  assert.match(video.content, /the prompt of a video clip/);
  assert.match(video.content, /present tense/);
  assert.match(enrichMessages('la suite', { verb: 'extend_video' })[0].content, /continuation of a video clip/);
  // An unknown verb is an image; the user's standing instructions come last and win.
  assert.match(enrichMessages('x', { verb: 'nope' })[0].content, /the prompt of an image/);
  assert.doesNotMatch(system.content, /standing instructions/);
  const [wished] = enrichMessages('un renard', { preferences: ' 500 caractères, en anglais ' });
  assert.match(
    wished.content,
    /standing instructions, which come first where they differ: 500 caractères, en anglais$/,
  );
});

test('« Enrichissement intelligent »: the inputs given to the generator are shown to the model, labelled (0.6.589)', () => {
  // His case of 2/12: « je veux juste qu'il lève la main », an astronaut on the Moon as the start image.
  const [system, user] = enrichMessages('il lève la main', {
    verb: 'create_video',
    pictures: [
      { role: 'start_image', url: 'data:image/png;base64,AAAA' },
      { role: 'reference', url: 'data:image/png;base64,BBBB' },
      { role: 'reference', url: '' },
      { role: 'end_image', url: 'data:image/png;base64,CCCC' },
    ],
  });
  assert.match(system.content, /a generator that is given the pictures shown here and this prompt\./);
  assert.match(system.content, /must agree with the pictures shown.*nothing they contradict/);
  assert.match(system.content, /What the user typed says what must happen or change/);
  assert.deepEqual(
    user.content.map(part => (part.type === 'text' ? part.text : part.image_url.url)),
    [
      'The picture the clip starts on:',
      'data:image/png;base64,AAAA',
      'Subject 1, a character, an object or a place to show as it looks here:',
      'data:image/png;base64,BBBB',
      'The picture the clip ends on:',
      'data:image/png;base64,CCCC',
      'What the user typed:\nil lève la main',
    ],
  );
  // The image to edit, the clip followed; none at all: the words alone, as before.
  assert.equal(
    enrichMessages('en rouge', { pictures: [{ role: 'source', url: 'u' }] })[1].content[0].text,
    'The image to edit:',
  );
  assert.equal(
    enrichMessages('la suite', { verb: 'extend_video', pictures: [{ role: 'source', url: 'u' }] })[1].content[0].text,
    'The last picture of the clip this one goes on from:',
  );
  const [plain, words] = enrichMessages('il lève la main', { verb: 'create_video', pictures: [] });
  assert.equal(words.content, 'il lève la main');
  assert.doesNotMatch(plain.content, /pictures/);
  // « Son » is asked the prompt of a sound, no longer of an image.
  assert.match(enrichMessages('une pluie fine', { verb: 'create_audio' })[0].content, /the prompt of a sound/);
});

test('the wand of the Studio hands over its start image; a model blind to images is said (0.6.589)', async () => {
  const clip = {
    id: 'v',
    name: 'Clip',
    verb: 'create_video',
    limits: sizes,
    size: { width: 768, height: 448 },
    settings: [],
    seeded: true,
    roles: { start_image: { count: 1, media: ['image'], many: false } },
  };
  let answer = { prompt: 'An astronaut on the Moon raises his hand.', seen: 1 };
  const page = await studioPage({ create_video: [clip] }, { 'studio/enrich': () => answer });
  const { body, asked, restore } = page;
  try {
    page.mode('video');
    const wand = () => body.find('studio-enrich-go')[0],
      enriched = () => asked.filter(([route]) => route === 'studio/enrich');
    page.prompt().value = 'il lève la main';
    page.prompt().oninput();
    body.find('studio-slot')[0].ondrop({
      preventDefault() {},
      stopPropagation() {},
      dataTransfer: { files: [{ name: 'lune.png', type: 'image/png' }], setData() {} },
    });
    await new Promise(resolve => setTimeout(resolve, 5));
    await wand().onclick();
    await settle();
    assert.deepEqual(enriched().at(-1)[1], {
      prompt: 'il lève la main',
      verb: 'create_video',
      inputs: [{ role: 'start_image', source: { resource: 'r1' } }],
      conversationId: 'c1',
    });
    assert.equal(page.prompt().value, 'An astronaut on the Moon raises his hand.');
    // A model of chat that does not see images: written from the words, and said.
    answer = { prompt: 'A young man raises his hand.', unseen: 'blind' };
    page.prompt().value = 'il lève la main';
    page.prompt().oninput();
    await wand().onclick();
    await settle();
    assert.match(page.notices.at(-1), /texte seul : ce modèle de chat ne voit pas les images/);
  } finally {
    restore();
  }
});

test('the wand asks Qwen-Image-Edit an instruction that edits its images, any other model what it was asked (0.6.282)', async () => {
  const { TASKS } = await import('../lib/tasks.mjs');
  // Any other model: the words written before, to the letter.
  const [usual] = enrichMessages('la voiture en rouge');
  assert.equal(
    usual.content,
    'You rewrite what the user typed into the prompt of an image, for a generator that only reads this prompt. ' +
      'Keep everything the user asked for (the subject, the action, the place, the mood, any words to show or to say) and add what is missing. ' +
      `What the prompt must be: ${TASKS.create_image.prompt} ` +
      'Answer with the prompt alone: no preamble, no title, no quotes, no list, no explanation.',
  );
  for (const family of ['krea2', 'moss', 'nope', '__proto__', 'constructor', '', undefined, null, 7])
    assert.equal(enrichMessages('la voiture en rouge', { family })[0].content, usual.content, String(family));
  // A verb the family does not read its own way: the guide of that verb.
  assert.equal(
    enrichMessages('un renard', { verb: 'create_video', family: 'qwen_image_edit' })[0].content,
    enrichMessages('un renard', { verb: 'create_video' })[0].content,
  );
  // Qwen-Image-Edit sees its images and changes only what it is told: an instruction, nothing of the whole picture.
  const [edit, typed] = enrichMessages('  la voiture en rouge ', { family: 'qwen_image_edit' });
  assert.equal(typed.content, 'la voiture en rouge');
  assert.match(edit.content, /^You rewrite what the user typed into the prompt of an image\. Keep everything the user asked for\. /);
  assert.match(edit.content, /What the prompt must be: An editing instruction in English, for a model that sees the images given/);
  assert.match(edit.content, /Picture 1 is the image to modify; Picture 2 and Picture 3 are the other images given/);
  assert.match(edit.content, /what is not named stays as it is\. Answer with the prompt alone/);
  assert.doesNotMatch(edit.content, /three to six sentences|add what is missing|only reads this prompt/);
  // The user's standing instructions still come last, and win.
  assert.match(
    enrichMessages('x', { family: 'qwen_image_edit', preferences: ' court ' })[0].content,
    /standing instructions, which come first where they differ: court$/,
  );
});

test('the answer is kept as the prompt alone', () => {
  assert.equal(
    enrichedPrompt('<think>hmm</think>\n"Prompt: A red fox sits in fresh snow.\n\nSoft morning light."\n'),
    'A red fox sits in fresh snow.\nSoft morning light.',
  );
  assert.equal(enrichedPrompt('Enriched prompt: « A fox »'), 'A fox');
  assert.equal(enrichedPrompt('x'.repeat(5000)).length, 4000);
  assert.equal(enrichedPrompt(null), '');
});

test('the Studio has its own identifier and the verbs it may start', () => {
  assert.match(STUDIO_ID, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  for (const verb of ['create_image', 'create_video', 'extend_video', 'create_audio'])
    assert.ok(STUDIO_VERBS.includes(verb));
});

test('style LoRAs: three at most, a name and a strength within limits', () => {
  assert.deepEqual(checkStyles([{ name: 'a.safetensors' }, { name: 'sub\\b.safetensors', strength: 0.5 }]), [
    { name: 'a.safetensors', strength: 1 },
    { name: 'sub\\b.safetensors', strength: 0.5 },
  ]);
  assert.throws(() => checkStyles([{ name: '' }]), /Style invalide/);
  assert.throws(() => checkStyles([{ name: 'a', strength: 9 }]), /Style invalide/);
  assert.equal(checkStyles(Array(3).fill({ name: 'a' })).length, 3);
  assert.throws(() => checkStyles(Array(4).fill({ name: 'a' })), /trois/);
});

const krea = styles => ({
  id: '00000000-0000-4000-8000-000000000000',
  pipeline: 'krea2',
  mediaType: 'image',
  references: [],
  loras: [],
  styles,
  parameters: { prompt: 'un renard', seed: 1, width: 1024, height: 1024, steps: 8, attention: 'comfy_kitchen' },
  components: { model: 'm/krea.safetensors', textEncoder: 'm/qwen.safetensors', vae: 'm/vae.safetensors' },
});

test('a model this computer cannot run is shown greyed with its reason, others not ready stay out', async () => {
  const { readFile, readdir } = await import('node:fs/promises');
  const { ToolCatalog } = await import('../lib/tool-catalog.mjs');
  const folder = new URL('../runner/workflows/', import.meta.url);
  const reason = 'Krea2 demande une carte graphique NVIDIA : son pilote n’en voit aucune sur cet ordinateur.';
  const workflows = [];
  for (const name of await readdir(folder)) {
    const workflow = JSON.parse(await readFile(new URL(name, folder), 'utf8'));
    // No NVIDIA card: the image and video models of the built-in engine cannot compute; a
    // workflow whose file is missing is another matter, and the sounds still run.
    if (workflow.pipeline === 'krea2')
      workflows.push({ ...workflow, ready: false, unavailableReason: reason, unavailableKind: 'hardware' });
    else if (workflow.pipeline === 'minimax_h3')
      workflows.push({ ...workflow, ready: false, unavailableReason: 'Fichier introuvable pour « Modèle ».' });
    else workflows.push({ ...workflow, ready: true });
  }
  const catalog = new ToolCatalog({ list: async () => workflows });
  const tools = await catalog.studio();
  const images = tools.create_image.map(item => [item.family, item.unavailable]);
  // The ready model first (it is the one in hand), the greyed one after it with its reason.
  assert.deepEqual(images, [
    ['moss', undefined],
    // (0.6.264) Behind the others: its preference is below theirs, as Wan 2.2's.
    ['qwen_image_edit', undefined],
    ['krea2', reason],
  ]);
  assert.ok(tools.create_image.find(item => item.family === 'krea2').limits, 'described as the others, for the page to draw it');
  // Not ready for another reason: left out, as before.
  assert.deepEqual(
    tools.create_video.map(item => item.family),
    // (0.6.223) Wan 2.2 Caméra with them, shipped since. (0.6.423) pi H3 too, behind the usual model as Wan 2.2.
    ['ltx25', 'pi_h3', 'wan22', 'wan22_camera'],
  );
  // The chat model is not offered what cannot run, and a request for it finds no workflow.
  const offered = (await catalog.definitions()).find(tool => tool.function.name === 'create_image');
  assert.doesNotMatch(offered.function.description, /Krea 2/);
});

test('(0.6.256) the Studio is told the models of Agrandir and Interpoler with their factor: × 2 · × 4 for SeedVR2 and RIFE, the one of its name for Real-ESRGAN, none of their settings', async () => {
  const { readFile, readdir } = await import('node:fs/promises');
  const { ToolCatalog } = await import('../lib/tool-catalog.mjs');
  const folder = new URL('../runner/workflows/', import.meta.url);
  const workflows = [];
  for (const name of await readdir(folder))
    workflows.push({ ...JSON.parse(await readFile(new URL(name, folder), 'utf8')), ready: true });
  const tools = await new ToolCatalog({ list: async () => workflows }).studio();
  const shown = verb => tools[verb].map(item => [item.family, item.media, item.finish, item.settings, Boolean(item.follows), item.roles.source.required]);
  assert.deepEqual(shown('upscale'), [
    // (0.6.261) SeedVR2 held to 8192 even at 0, as its engine; Real-ESRGAN reduces to an even side.
    ['seedvr2', 'image', { key: 'scale', choices: [2, 4], standard: 2, maxSide: 8192 }, [], false, true],
    ['realesrgan_video', 'video', { factor: 2, maxSide: 3840, even: true }, [], false, true],
    ['realesrgan_image', 'image', { factor: 4, even: true }, [], false, true],
  ]);
  assert.deepEqual(shown('interpolate'), [['rife', 'video', { key: 'multiplier', choices: [2, 4], standard: 2 }, [], false, true]]);
  // A name that says no factor: the size is the model's.
  const plain = workflows.find(item => item.pipeline === 'realesrgan_image');
  const [own] = (await new ToolCatalog({ list: async () => [{ ...plain, name: 'Agrandir' }] }).studio()).upscale;
  assert.deepEqual(own.finish, { factor: 4, even: true }, 'its family says « ×4 Plus »');
});

test('the Studio is told, per verb, the ready workflows with their inputs, sizes, lengths and settings', async () => {
  const { readFile, readdir } = await import('node:fs/promises');
  const { ToolCatalog } = await import('../lib/tool-catalog.mjs');
  const folder = new URL('../runner/workflows/', import.meta.url);
  const workflows = [];
  for (const name of await readdir(folder))
    workflows.push({ ...JSON.parse(await readFile(new URL(name, folder), 'utf8')), ready: true });
  const tools = await new ToolCatalog({ list: async () => workflows }).studio();
  const named = (verb, name) => tools[verb].find(item => item.name.startsWith(name));

  const krea = named('create_image', 'Krea 2');
  assert.deepEqual(krea.size, { width: 1024, height: 1024 });
  // Each model with its family: the page keeps a family's LoRAs to itself.
  assert.equal(krea.family, 'krea2');
  assert.equal(named('create_image', 'MOSS').family, 'moss');
  // (0.6.477) MOSS Image reads boxes placed in the picture (its family says so, runner/families/moss.json); not Krea 2.
  assert.equal(named('create_image', 'MOSS').layout, true);
  assert.equal(krea.layout, false);
  assert.ok(Object.values(tools).flat().every(tool => tool.layout === (tool.family === 'moss')));
  assert.equal(krea.limits.width.max, 4096);
  assert.equal(krea.roles.source.count, 1);
  // The name each input has in the record of a take, and the case of the Studio it goes back to.
  assert.ok(Object.values(krea.inputs).includes('source'));
  for (const tool of Object.values(tools).flat())
    for (const role of Object.values(tool.inputs)) assert.ok(tool.roles[role]?.count > 0, tool.name + ' · ' + role);

  const h3 = named('create_video', 'MiniMax');
  assert.deepEqual(h3.size, { width: 768, height: 448 });
  assert.deepEqual(h3.final, { width: 1344, height: 768 });
  // No start or end image: its model (Omni-Ref) does not follow them; references only.
  assert.deepEqual([h3.roles.start_image.count, h3.roles.end_image.count, h3.roles.reference.count], [0, 0, 3]);
  const ltxFrames = named('create_video', 'LTX');
  assert.deepEqual([ltxFrames.roles.start_image.count, ltxFrames.roles.end_image.count], [1, 1]);
  assert.ok(Math.abs(h3.lengths.seconds[0] - 124 / 24) < 1e-9);
  assert.ok(h3.exclusive);

  const ltx = named('create_video', 'LTX');
  assert.ok(ltx.lengths.seconds.includes(5) || ltx.lengths.seconds.some(s => Math.abs(s - 121 / 24) < 1e-9));
  const more = named('extend_video', 'MiniMax');
  assert.equal(more.roles.source.count, 1);
  // 141 frames with 22 taken from the source: 119 new ones.
  assert.ok(more.lengths.seconds.some(s => Math.abs(s - 119 / 24) < 1e-9));

  const music = named('create_audio', 'Musique');
  assert.deepEqual(music.settings.filter(item => !item.fixed).map(item => item.key).sort(), ['language', 'lyrics', 'seconds']);
  // (0.6.102) Those it fixes too, at their value: « Fixe » holds Moodix AI, the user may change it.
  assert.deepEqual(
    music.settings.filter(item => item.fixed).map(item => [item.key, item.default]),
    [
      ['steps', 50],
      ['guidance_scale', 7],
      ['shift', 3],
    ],
  );
  assert.match(music.for, /music/);
  assert.equal(named('create_audio', 'Bruitages').settings.find(item => item.key === 'seconds').max, 30);

  // A character put in a video: a verb of its own, a video and an image both needed, who is who
  // in two settings; no size nor length, which are the video's.
  const [scail] = tools.replace_character;
  assert.equal(scail.family, 'wan_scail2');
  assert.deepEqual([scail.verb, scail.follows], ['replace_character', true]);
  assert.deepEqual(scail.roles, {
    source: { count: 1, media: ['video'], many: false, required: true },
    reference: { count: 1, media: ['image'], many: false, required: true },
  });
  assert.deepEqual(
    scail.settings.filter(item => !item.fixed).map(item => [item.key, item.default]),
    [
      ['subject', 'person'],
      ['reference_subject', 'person'],
    ],
  );
  assert.deepEqual([scail.limits, scail.size, scail.lengths], [undefined, undefined, undefined]);
  // The other verbs say theirs, and are not told to follow a video.
  assert.deepEqual([h3.verb, h3.follows, more.verb, more.follows], ['create_video', undefined, 'extend_video', undefined]);
  assert.equal(h3.roles.reference.many, true);
});

test('a character replaced in a video: its model among the videos, a video and an image handed over, who is who', async () => {
  const clip = {
      id: 'v',
      name: 'Clip',
      verb: 'create_video',
      limits: sizes,
      size: { width: 768, height: 448 },
      settings: [],
      seeded: true,
      roles: { start_image: { count: 1, media: ['image'], many: false } },
    },
    scail = {
      id: 's',
      name: 'SCAIL-2',
      verb: 'replace_character',
      follows: true,
      seeded: true,
      roles: {
        source: { count: 1, media: ['video'], many: false, required: true },
        reference: { count: 1, media: ['image'], many: false, required: true },
      },
      settings: [
        { key: 'subject', type: 'string', maxLength: 200, default: 'person' },
        { key: 'reference_subject', type: 'string', maxLength: 200, default: 'person' },
      ],
    };
  const page = await studioPage(
    { create_video: [clip], replace_character: [scail] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
      'studio/enrich': () => ({ prompt: 'A woman in a white top wipes an apple in an orchard.', seen: true }),
    },
  );
  const { body, asked, notices, restore } = page;
  try {
    page.mode('video');
    const wand = () => body.find('studio-enrich-go')[0],
      enriched = () => asked.filter(([route]) => route === 'studio/enrich');
    // (0.6.201) The plateau is one block without a name: its rows are named.
    const blocks = () => [...body.find('studio-frames'), ...body.find('studio-pieces')].map(group => group.attributes['aria-label']),
      slots = () => body.find('studio-slot'),
      event = files => ({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files, setData() {} } }),
      drop = async (index, file) => {
        slots()[index].ondrop(event([file]));
        await new Promise(resolve => setTimeout(resolve, 5));
      },
      generate = async () => {
        await body.find('studio-go')[0].onclick();
        await settle();
      },
      sent = () => asked.filter(([route]) => route === 'tools/action');
    // Both models in the one list of the videos; the first is the one that makes a clip.
    const pick = body.find('studio-model-pick')[0];
    assert.equal(pick.children.length, 2);
    assert.deepEqual(blocks(), ['Image de début']);
    pick.value = 's';
    pick.onchange();
    // Its inputs: the video and the character. No rare setting but the seed.
    assert.deepEqual(blocks(), ['Vidéo à suivre et personnage']);
    assert.deepEqual(
      body.find('studio-slot-pick').map(pick => pick.attributes['aria-label']),
      ['Ajouter la vidéo à suivre', 'Ajouter l’image du personnage'],
    );
    // (0.6.201, capture 97) The two on one row of the plateau, their words under them; no title. (0.6.204) The
    // plateau alone: « Qui est qui » left the column, each of its two fields is in the window of its piece.
    // (Its model just chosen: it says so for a moment, « is-flash ».)
    assert.deepEqual(
      body.find('studio-input-block').map(block => block.className.replace(' is-flash', '')),
      ['studio-input-block studio-plateau'],
    );
    assert.deepEqual(body.find('studio-piece-word').map(word => word.textContent), ['À suivre', 'Personnage']);
    assert.deepEqual(body.find('studio-input-title'), []);
    assert.equal(page.prompt().placeholder, 'Décrivez la vidéo avec votre personnage…');
    // (0.6.204) No window for a piece that is not given, and no block « Qui est qui » under the plateau.
    const pane = () => body.find('studio-piece-window'),
      who = () => pane()[0].find('studio-field'),
      cases = () => body.find('studio-slot-pick');
    assert.deepEqual([body.find('studio-who').length, pane().length], [0, 0]);
    assert.deepEqual(cases().map(pick => [pick.attributes['aria-haspopup'], pick.attributes['aria-expanded']]), [[undefined, undefined], [undefined, undefined]]);
    assert.equal(body.find('studio-rare')[0].children.length, 1);
    // The wand writes the prompt from the video and the character: it waits for both, not for words.
    assert.equal(wand().disabled, true);
    assert.equal(wand().title, 'Ajoutez d’abord la vidéo et le personnage');
    await wand().onclick();
    assert.equal(enriched().length, 0);
    // What the model cannot do without is asked for in plain words, nothing is sent. (0.6.253) In the bubble of
    // « Générer » greyed and pressed (generer-maquette.md), no longer on a line under it.
    page.prompt().value = 'Une femme en haut blanc mange une pomme dans un verger.';
    page.prompt().oninput();
    await generate();
    assert.match(page.said.at(-1), /Ajoutez la vidéo à suivre/);
    assert.equal(sent().length, 0);
    // An image is not a video: the slot says so and stays empty.
    await drop(0, { name: 'photo.png', type: 'image/png' });
    assert.match(notices.at(-1), /attend une vidéo/);
    await drop(0, { name: 'clip.mp4', type: 'video/mp4' });
    assert.match(slots()[0].className, /is-filled/);
    // Kept as a reference of the project of the conversation (Conversations here).
    assert.equal(importedInto.at(-1), 'inbox');
    await generate();
    assert.match(page.said.at(-1), /Ajoutez l’image du personnage/);
    await drop(1, { name: 'clip.mp4', type: 'video/mp4' });
    assert.match(notices.at(-1), /attend une image/);
    await drop(1, { name: 'perso.png', type: 'image/png' });
    // (0.6.204, capture 97) A click on the video given opens its small window, hung under it: its whole name,
    // « Qui remplacer », what it is, « Changer… » and « Retirer ». One window at a time.
    assert.deepEqual(cases().map(pick => [pick.attributes['aria-haspopup'], pick.attributes['aria-expanded']]), [['dialog', 'false'], ['dialog', 'false']]);
    cases()[0].onclick();
    assert.deepEqual(cases().map(pick => pick.attributes['aria-expanded']), ['true', 'false']);
    assert.deepEqual(body.find('studio-piece').map(piece => /is-open/.test(piece.className)), [true, false]);
    assert.deepEqual(
      [pane().length, pane()[0].attributes.role, pane()[0].attributes['aria-label'], pane()[0].children[0].className, pane()[0].children[0].textContent],
      [1, 'dialog', 'Vidéo à suivre', 'studio-window-title', 'Vidéo à suivre'],
    );
    const fields = () => who().map(field => [field.children[0].textContent, field.children[1].value, field.children[1].placeholder, field.children[1].dataset.ai]);
    assert.deepEqual(fields(), [['Qui remplacer', 'person', 'girl, handkerchief', 'setting-subject']]);
    const foot = () => pane()[0].find('studio-window-foot')[0].children.map(part => [part.className, part.textContent || part.children[0].textContent]);
    assert.deepEqual(foot(), [
      ['studio-window-said', '#ref1 · clip.mp4'],
      ['studio-window-button', 'Changer…'],
      ['studio-window-button', 'Retirer'],
    ]);
    // Each says what it is for in its « ? », as the settings do: at once under the pointer.
    const tipOf = field => field.children[0].children.find(child => /help-tip/.test(child.className)),
      first = tipOf(who()[0]);
    // (0.6.205) Its help beside the window: above its « ? », it covered the name of the window.
    assert.deepEqual([first.textContent, first.tabIndex, first.attributes.role, first.dataset.tipSide], ['?', 0, 'img', 'right']);
    assert.match(first.dataset.help, /« penguin ».*\n.*« girl, handkerchief »/s);
    assert.equal(first.attributes['aria-label'], 'Aide : ' + first.dataset.help);
    // The name and its « ? », nothing else (0.6.92: no mark « Moodix AI peut régler ce paramètre »).
    assert.equal(who()[0].children[0].children.length, 1);
    // The character: its own window, « Qui dessiner »; that of the video is closed.
    cases()[1].onclick();
    assert.deepEqual(cases().map(pick => pick.attributes['aria-expanded']), ['false', 'true']);
    assert.deepEqual([pane().length, pane()[0].attributes['aria-label']], [1, 'Personnage']);
    assert.deepEqual(fields(), [['Qui dessiner', 'person', 'woman', 'setting-reference_subject']]);
    assert.match(tipOf(who()[0]).dataset.help, /décor de l’image est laissé de côté/);
    // A click on its case again closes it.
    cases()[1].onclick();
    assert.deepEqual([pane().length, cases()[1].attributes['aria-expanded']], [0, 'false']);
    // Both given: the wand is ready, even with nothing typed, and hands the two over.
    page.prompt().value = '';
    page.prompt().oninput();
    assert.equal(wand().disabled, false);
    // Drawn again (another model and back), the wand is still ready: the page itself says so.
    page.studio.render();
    assert.equal(wand().disabled, false);
    assert.match(wand().title, /^Écrire le prompt d’après la vidéo et le personnage/);
    await generate();
    // (0.6.253) In the bubble of « Générer » greyed and pressed, no longer on a line under it.
    assert.match(page.said.at(-1), /cliquez sur la baguette/);
    await wand().onclick();
    await settle();
    assert.deepEqual(enriched().at(-1)[1], {
      prompt: '',
      verb: 'replace_character',
      source: { resource: 'r1' },
      reference: { resource: 'r2' },
      // A video or a character made in the conversation is found there.
      conversationId: 'c1',
    });
    assert.equal(page.prompt().value, 'A woman in a white top wipes an apple in an orchard.');
    // Typed in the window of the video; the Studio drawn again meanwhile (a step of a work elsewhere, another
    // format), the window is still open with what was typed.
    cases()[0].onclick();
    const subject = who()[0].children[1];
    subject.value = 'girl, handkerchief';
    subject.oninput();
    page.studio.render();
    assert.deepEqual([pane().length, who()[0].children[1].value], [1, 'girl, handkerchief']);
    await generate();
    const [, action] = sent().at(-1);
    assert.equal(action.name, 'replace_character');
    // The video and the character each alone (not a list); who is drawn is left to its default.
    assert.deepEqual(action.arguments, {
      prompt: 'A woman in a white top wipes an apple in an orchard.',
      intention: 'Personnage remplacé, demandé dans le Studio.',
      source: { resource: 'r1' },
      reference: { resource: 'r2' },
      subject: 'girl, handkerchief',
    });
    // Back to the model of the clips: its own inputs, and its own verb.
    body.find('studio-model-pick')[0].value = 'v';
    body.find('studio-model-pick')[0].onchange();
    // (0.6.202) The video and the character given stay, greyed, for the model that takes them; one line says so.
    assert.deepEqual(blocks(), ['Image de début', 'Gardées pour un autre modèle']);
    assert.deepEqual(
      body.find('studio-kept')[0].children.map(piece => [piece.children[1].textContent, piece.children[0].children[0].title]),
      [
        ['À suivre', 'Vidéo à suivre gardée : Clip ne la prend pas.'],
        ['Sujet', 'Sujet 1 gardé : Clip ne le prend pas.'],
      ],
    );
    assert.equal(body.find('studio-plateau-note')[0].children.at(-1).textContent, 'La vidéo à suivre et le sujet ne partiront pas avec Clip.');
    await generate();
    assert.equal(sent().at(-1)[1].name, 'create_video');
    assert.deepEqual(['source' in sent().at(-1)[1].arguments, 'reference' in sent().at(-1)[1].arguments], [false, false]);
  } finally {
    restore();
  }
});

test('the page module loads and offers the sizes of a format', async () => {
  const { sizeChoices } = await import('../public/studio.mjs');
  const limits = { width: { min: 256, max: 2048, multipleOf: 32 }, height: { min: 256, max: 2048, multipleOf: 32 } };
  const { sizes, nearest } = sizeChoices({ limits }, '16:9', 768 * 448);
  assert.ok(sizes.length > 2);
  assert.ok(sizes.every(size => size.width > size.height && size.width % 32 === 0 && size.height % 32 === 0));
  assert.ok(Math.abs(nearest.width * nearest.height - 768 * 448) < 768 * 448 * 0.4);
});

test('Krea 2 offers its own sizes in the Studio, two smaller ones less and two larger ones more; another model the common ones (0.6.92)', async () => {
  // As lib/tool-catalog.mjs gives them: the limits of the family, its pipeline as `family`.
  const any = { width: { min: 64, max: 4096, multipleOf: 8 }, height: { min: 64, max: 4096, multipleOf: 8 } },
    model = (id, name, family) => ({
      id,
      name,
      family,
      direct: true,
      seeded: true,
      roles: {},
      limits: any,
      size: { width: 1024, height: 1024 },
      settings: [],
    }),
    clip = { ...model('v', 'LTX 2.5', 'ltx25'), direct: false, limits: sizes, size: { width: 768, height: 448 } };
  const page = await studioPage({
    create_image: [model('k', 'Krea 2', 'krea2'), model('m', 'MOSS Image', 'moss')],
    create_video: [clip],
  });
  const { body, restore } = page;
  // (0.6.518) What « ··· » of the resolution offers: the bar of sizes gave way to the named resolutions.
  const offered = () => resolutionShown(body).offered,
    shown = () => resolutionShown(body).size,
    each = (...list) => list.map(([width, height]) => `${width} × ${height}`),
    common = each([512, 288], [768, 448], [1024, 576], [1344, 768], [1600, 896], [1920, 1088]);
  try {
    // Krea 2 in 1:1 at its own size, 1024 × 1024 as before; from 768 × 768 to 2048 × 2048.
    assert.equal(shown(), '1024 × 1024');
    assert.deepEqual(offered(), each([768, 768], [1024, 1024], [1280, 1280], [1536, 1536], [1792, 1792], [2048, 2048]));
    assert.deepEqual(
      [body.find('studio-bar-size')[0].children.find(option => option.value === 'size:768x768')?.textContent,
        body.find('studio-bar-size')[0].children.find(option => option.value === 'size:768x768')?.dataset.note],
      // (0.6.865) Its pixels, no « 0,75K »: an image has no usual name beside them.
      ['768 × 768', ''],
    );
    chooseFormat(body, '16:9');
    assert.equal(shown(), '1344 × 768');
    assert.deepEqual(offered(), each([1024, 576], [1344, 768], [1600, 896], [1920, 1088], [2240, 1248], [2560, 1440]));
    // MOSS Image: the common sizes, the same limits; (0.6.518) and its 2K, computed on its grid (the list stops at
    // 1920 × 1088), 1K kept as it was in 16:9.
    const pick = body.find('studio-model-pick')[0];
    pick.value = 'm';
    pick.onchange();
    assert.deepEqual(offered(), [...common, '2728 × 1536']);
    assert.deepEqual([shown(), resolutionShown(body).named], ['1344 × 768', '1K']);
    // (0.6.586) Not written beside « Résolution »: (0.6.600) beside its name in the list under the screen only.
    const [menu] = body.find('studio-bar-size'),
      lit = menu.children.find(option => option.value === menu.value);
    assert.deepEqual([lit.textContent, lit.dataset.note], ['1344 × 768', '']);
    // A video model: the common sizes it accepts.
    page.mode('video');
    assert.deepEqual(offered(), common);
    assert.deepEqual(
      [body.find('studio-bar-size')[0].children.find(option => option.value === 'size:512x288')?.textContent,
        body.find('studio-bar-size')[0].children.find(option => option.value === 'size:512x288')?.dataset.note],
      // (0.6.865) No « 288p », a name nobody uses: its pixels alone.
      ['512 × 288', ''],
    );
  } finally {
    restore();
  }
});

// A named one kept across a format and a model, its size computed for each, one a model does not make greyed with why.
test('(0.6.518) the resolution is chosen apart from the format', async () => {
  // As lib/tool-catalog.mjs gives them: MiniMax H3 (a grid of 32, 2048 px at most), Wan 2.2 (16, 1280 px at most).
  const wan = { width: { min: 256, max: 1280, multipleOf: 16 }, height: { min: 256, max: 1280, multipleOf: 16 } },
    model = (id, name, family, limits) => ({
      id,
      name,
      family,
      media: 'video',
      direct: false,
      seeded: true,
      roles: {},
      limits,
      size: { width: 768, height: 448 },
      settings: [],
    });
  const page = await studioPage({
    create_image: [still],
    create_video: [model('m', 'MiniMax H3', 'minimax_h3', sizes), model('w', 'Wan 2.2', 'wan22', wan)],
  });
  const { body, restore } = page;
  const shown = () => resolutionShown(body),
    format = id => chooseFormat(body, id),
    pick = id => {
      const list = body.find('studio-model-pick')[0];
      list.value = id;
      list.onchange();
    };
  try {
    page.mode('video');
    // MiniMax H3 starts at its draft, which is 480p; the three named ones, then (0.6.600) the other sizes of the list.
    assert.deepEqual([shown().size, shown().named], ['768 × 448', '480p']);
    assert.deepEqual(
      shown().chips.map(([name, off]) => [name, off]),
      [
        ['480p', false],
        ['720p', false],
        ['1080p', false],
      ],
    );
    assert.equal(shown().chips[2][2], 'Plus long à générer');
    // No cran chosen by hand: each model at the size it starts from, as before 0.6.518. Wan 2.2 at 768 × 448 (its
    // times are measured there), which is not its 480p (848 × 480): « ··· » lit, not a cran that would change it.
    pick('w');
    assert.deepEqual([shown().size, shown().named], ['768 × 448', '···']);
    format('9:16');
    assert.deepEqual([shown().size, shown().named], ['448 × 768', '···']);
    format('16:9');
    pick('m');
    assert.deepEqual([shown().size, shown().named], ['768 × 448', '480p']);
    // 1080p, then 9:16: 1088 × 1920 (the defect seen on 30/11: it gave back 448 × 768, the draft of the model).
    shown().choose({ id: '1080p' });
    assert.equal(shown().size, '1920 × 1088');
    format('9:16');
    assert.deepEqual([shown().size, shown().named], ['1088 × 1920', '1080p']);
    format('16:9');
    // Wan 2.2 does not make 1080p: greyed with why, the nearest it makes taken, at its own size (1280 × 720).
    pick('w');
    assert.deepEqual([shown().size, shown().named], ['1280 × 720', '720p']);
    assert.deepEqual(shown().chips[2], ['1080p', true, 'Wan 2.2 fait au plus 1280 px de côté.']);
    // (Its own 768 × 448 among them, beside its 480p: one can go back to it.)
    assert.deepEqual(shown().offered, ['512 × 288', '768 × 448', '848 × 480', '1024 × 576', '1280 × 720']);
    assert.deepEqual(shown().off, [
      ['1600 × 896', 'Wan 2.2 fait au plus 1280 px de côté.'],
      ['1920 × 1088', 'Wan 2.2 fait au plus 1280 px de côté.'],
    ]);
    // A greyed one changes nothing. Back to MiniMax H3, the 1080p asked comes back.
    shown().choose({ id: '1080p' });
    assert.equal(shown().size, '1280 × 720');
    pick('m');
    assert.equal(shown().size, '1920 × 1088');
    // The 480p of Wan 2.2 is its own 848 × 480; that of MiniMax H3 its draft.
    pick('w');
    shown().choose({ id: '480p' });
    assert.equal(shown().size, '848 × 480');
    pick('m');
    assert.equal(shown().size, '768 × 448');
    // A size of « ··· » that is none of the three: « ··· » lit; another format keeps its points.
    shown().choose({ size: '1024 × 576' });
    assert.deepEqual([shown().size, shown().named], ['1024 × 576', '···']);
    format('1:1');
    assert.deepEqual([shown().size, shown().named], ['768 × 768', '720p']);
  } finally {
    restore();
  }
});

/**
 * (0.6.518) The size each shipped model starts from, as the Studio gave it before the named resolutions (4a20cd3,
 * read there by its bar of sizes, this same test run on it): opened on it, passed to with nothing chosen by hand,
 * and in each of its formats picked in turn, then its own again. Its times are measured at those sizes (57 to 61 s
 * of Wan 2.2 at 768 × 448): a named resolution gives its own size only once it is clicked.
 */
const STARTS = {
  'Krea 2': ['1:1', '1024 × 1024'],
  'MOSS Image': ['1:1', '1024 × 1024'],
  'MiniMax H3 Omni': ['16:9', '768 × 448'],
  'LTX 2.5': ['9:16', '288 × 512'],
  'pi H3': ['16:9', '768 × 448'],
  'Wan 2.2': ['16:9', '768 × 448'],
  'Wan 2.2 Caméra': ['16:9', '768 × 448'],
};
// Passed to from MiniMax H3 Omni, LTX 2.5 keeps its 768 × 448 (it makes it), as before.
const PASSED = { ...STARTS, 'LTX 2.5': ['16:9', '768 × 448'] };
const VIDEO_STARTS = [
    ...['16:9 768 × 448', '9:16 448 × 768', '1:1 512 × 512', '4:3 640 × 480'],
    ...['3:4 480 × 640', '3:2 768 × 512', '2:3 512 × 768', '21:9 896 × 384', '16:9 768 × 448'],
  ],
  IMAGE_STARTS = [
    ...['16:9 1344 × 768', '9:16 768 × 1344', '1:1 1024 × 1024', '4:3 1280 × 960'],
    ...['3:4 960 × 1280', '3:2 1344 × 896', '2:3 896 × 1344', '21:9 1792 × 768', '1:1 1024 × 1024'],
  ];
// Each format the one of its list nearest the model's own size: LTX 2.5 (288 × 512) small in all of them.
const STARTS_IN_FORMATS = {
  'Krea 2': IMAGE_STARTS,
  'MOSS Image': IMAGE_STARTS,
  'MiniMax H3 Omni': VIDEO_STARTS,
  'LTX 2.5': [
    ...['16:9 512 × 288', '9:16 288 × 512', '1:1 384 × 384', '4:3 512 × 384'],
    ...['3:4 384 × 512', '3:2 576 × 384', '2:3 384 × 576', '21:9 672 × 288', '16:9 512 × 288'],
  ],
  'pi H3': VIDEO_STARTS,
  'Wan 2.2': VIDEO_STARTS,
  'Wan 2.2 Caméra': VIDEO_STARTS,
};
test('(0.6.518) each shipped model starts at the size it started from before the named resolutions', async () => {
  const { readFile, readdir } = await import('node:fs/promises');
  const { ToolCatalog } = await import('../lib/tool-catalog.mjs');
  const folder = new URL('../runner/workflows/', import.meta.url);
  const workflows = [];
  for (const name of await readdir(folder))
    workflows.push({ ...JSON.parse(await readFile(new URL(name, folder), 'utf8')), ready: true });
  const tools = await new ToolCatalog({ list: async () => workflows }).studio();
  // (0.6.600) The format and the resolution in their lists under the screen.
  const now = body => [body.find('studio-bar-format')[0]?.value, resolutionShown(body).size],
    pick = (body, id) => {
      const list = body.find('studio-model-pick')[0];
      list.value = id;
      list.onchange();
    },
    formatsOf = body => formatsOffered(body),
    choose = (body, id) => chooseFormat(body, id);
  const opened = {},
    passed = {},
    formats = {};
  for (const [index, verb] of [
    ['image', 'create_image'],
    ['video', 'create_video'],
  ]) {
    const sized = tools[verb].filter(item => item.size);
    // Opened on each one (the first of its list).
    for (const item of sized) {
      const page = await studioPage({ ...tools, [verb]: [item, ...tools[verb].filter(other => other !== item)] });
      try {
        page.mode(index);
        opened[item.name] = now(page.body);
      } finally {
        page.restore();
      }
    }
    // Passed to, each one in turn from the first. (0.6.767) From MiniMax H3 Omni, the first of the videos when these
    // sizes were read: LTX 2.5 is the first now (the default of the table), and a size passed on depends on the first.
    const before = tools[verb].filter(item => item.name === 'MiniMax H3 Omni'),
      ordered = { ...tools, [verb]: [...before, ...tools[verb].filter(item => !before.includes(item))] };
    let page = await studioPage(ordered);
    try {
      page.mode(index);
      for (const item of sized) {
        pick(page.body, item.id);
        passed[item.name] = now(page.body);
      }
    } finally {
      page.restore();
    }
    // Each model, its formats picked one after the other, then its own again.
    for (const item of sized) {
      page = await studioPage(ordered);
      try {
        page.mode(index);
        pick(page.body, item.id);
        const own = now(page.body)[0],
          list = [];
        for (const id of [...formatsOf(page.body), own]) {
          choose(page.body, id);
          list.push(now(page.body).join(' '));
        }
        formats[item.name] = list;
      } finally {
        page.restore();
      }
    }
  }
  assert.deepEqual(opened, STARTS);
  assert.deepEqual(passed, PASSED);
  assert.deepEqual(formats, STARTS_IN_FORMATS);
});

test('the format frame keeps the ratio and fits its box, wide or tall', async () => {
  const { frameSize } = await import('../public/studio.mjs');
  const box = { width: 264, height: 176 };
  assert.deepEqual(frameSize(16 / 9, box), { width: 264, height: 149 });
  assert.deepEqual(frameSize(9 / 16, box), { width: 99, height: 176 });
  assert.deepEqual(frameSize(1, box), { width: 176, height: 176 });
  for (const ratio of [16 / 9, 4 / 3, 3 / 2, 1, 2 / 3, 3 / 4, 9 / 16]) {
    const size = frameSize(ratio, box);
    assert.ok(size.width <= box.width && size.height <= box.height);
    assert.ok(Math.abs(size.width / size.height / ratio - 1) < 0.02);
  }
});

test('« Enregistrer » keeps the settings of a model in a file of its own, and gives them with the tools of the Studio', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'atelier-preset-'));
  const app = await createApplication({ port: 0, dataDir: directory });
  t.after(async () => {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });
  const { readdir } = await import('node:fs/promises');
  const before = await readdir(directory);
  const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json();
  const api = (route, body) =>
    fetch(app.url + '/api/' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const preset = {
    length: 193 / 24,
    format: '16:9',
    size: '768x448',
    seed: '42',
    styles: [{ name: 'grain.safetensors', strength: 0.8 }],
    loras: { msr: { on: true, strength: 1.2 } },
  };
  const saved = await api('studio/preset', { workflow: 'h3', preset });
  assert.equal(saved.status, 200);
  const kept = (await saved.json()).preset;
  assert.equal(kept.seed, '42');
  assert.ok(kept.savedAt);
  // Given with the tools of the Studio, as kept.
  const studio = await (await api('studio')).json();
  assert.deepEqual(studio.presets.h3.loras, { msr: { on: true, strength: 1.2 } });
  assert.equal(studio.presets.h3.size, '768x448');
  // What is not a setting of the Studio is left out; what is wrong is refused, nothing kept.
  const other = await (
    await api('studio/preset', { workflow: 'ltx', preset: { length: 5, prompt: 'non', steps: 99 } })
  ).json();
  assert.deepEqual(Object.keys(other.preset).sort(), ['length', 'savedAt']);
  assert.equal((await api('studio/preset', { workflow: 'h3', preset: { seed: 'abc' } })).status, 400);
  assert.equal((await api('studio/preset', { workflow: '../x', preset: {} })).status, 400);
  assert.equal((await api('studio/preset', { workflow: 'h3', preset: { size: '768x448' } })).status, 400);
  assert.equal((await (await api('studio')).json()).presets.h3.seed, '42');
  // A file of its own, beside the others (the workflows are not written): both models in it.
  assert.ok(!before.includes('studio-presets.json'));
  const { readFile } = await import('node:fs/promises');
  const file = JSON.parse(await readFile(join(directory, 'studio-presets.json'), 'utf8'));
  assert.deepEqual(Object.keys(file.models).sort(), ['h3', 'ltx']);
});

test('a style the model does not write in time is said as such, and the model is free again', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'atelier-style-'));
  const app = await createApplication({
    port: 0,
    dataDir: directory,
    // (0.6.284) Long enough for three requests to be refused while it is held, on a loaded computer too.
    enrichTimeoutMs: 1500,
    spawnProcess: (_command, args, options) =>
      spawn(
        process.execPath,
        [fileURLToPath(new URL('./fixtures/fake-engine.mjs', import.meta.url)), ...args],
        options,
      ),
  });
  t.after(async () => {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });
  const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json();
  const api = (route, body) =>
    fetch(app.url + '/api/' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const modelPath = join(directory, 'model.gguf');
  await writeFile(modelPath, Buffer.from('GGUF\x03\0\0\0'));
  await api('config', {
    enginePath: process.execPath,
    modelPath,
    projectorPath: '',
    contextSize: 4096,
    maxOutputTokens: 1024,
    gpuLayers: 0,
  });
  assert.equal((await api('start', {})).status, 202);
  for (let tries = 0; tries < 200 && (await (await api('status')).json()).state !== 'ready'; tries++)
    await new Promise(resolve => setTimeout(resolve, 25));
  // The simulated engine never finishes this one, like a model crawling on a shared graphics card.
  // Nothing to enrich is said at once, without asking the model.
  assert.equal((await api('studio/enrich', { prompt: '   ' })).status, 400);
  // A character put in a video: nothing typed is fine, the prompt comes from the two pictures.
  // (This simulated model does not see pictures: said as such, not as « write a few words ».)
  const blind = await api('studio/enrich', {
    prompt: '',
    verb: 'replace_character',
    source: { resource: '11111111-1111-4111-8111-111111111111' },
    reference: { resource: '22222222-2222-4222-8222-222222222222' },
  });
  assert.equal(blind.status, 502);
  assert.match((await blind.json()).error, /ne voit pas les images/);
  assert.equal((await api('studio/enrich', { prompt: '', verb: 'replace_character' })).status, 400);
  const asking = api('studio/enrich', { prompt: 'aquarelle, sans réponse', verb: 'create_image' });
  // (0.6.284) While it is held, every request that holds the chat model on its own is refused the same way:
  // the wand, the words of a plan, the plan of a bobine (server.mjs, holdChat).
  for (let tries = 0; tries < 200 && !(await (await api('status')).json()).busy; tries++)
    await new Promise(resolve => setTimeout(resolve, 10));
  const bobine = { schemaVersion: 1, id: '0e0f1a2b-3c4d-4e5f-8a6b-7c8d9e0f1a2b', name: 'Sans titre', format: '16:9' };
  for (const [route, body] of [
    ['studio/enrich', { prompt: 'une autre idée', verb: 'create_image' }],
    ['montages/describe', { seconds: 5, verb: 'create_video', start: { resource: '11111111-1111-4111-8111-111111111111' } }],
    ['montages/arrange', { project: 'inbox', request: 'un film', montage: { ...bobine, width: 1344, height: 768, fps: 24, plans: [], sounds: [] } }],
  ]) {
    const refused = await api(route, body);
    assert.deepEqual([refused.status, (await refused.json()).error], [409, 'Une réponse est déjà en cours.'], route);
  }
  const late = await asking;
  assert.equal(late.status, 504);
  assert.match((await late.json()).error, /n’a pas répondu en 2 secondes.*carte graphique/);
  assert.equal((await (await api('status')).json()).busy, false);
  // Each lets it go, whatever its answer: the words of a plan, asked of a model that does not see the images.
  const unseen = await api('montages/describe', { seconds: 5, verb: 'create_video', start: { resource: '11111111-1111-4111-8111-111111111111' } });
  assert.deepEqual(
    [unseen.status, (await unseen.json()).error],
    [502, 'Ce modèle de chat ne voit pas les images : écrivez vous-même ce qui se passe dans cette prise.'],
  );
  const status = await (await api('status')).json();
  assert.deepEqual([status.state, status.busy], ['ready', false]);
});

test('the workflows are listed once for a whole answer, whatever the number of verbs', async () => {
  const { readFile, readdir } = await import('node:fs/promises');
  const { ToolCatalog } = await import('../lib/tool-catalog.mjs');
  const folder = new URL('../runner/workflows/', import.meta.url);
  const workflows = [];
  for (const name of await readdir(folder))
    workflows.push({ ...JSON.parse(await readFile(new URL(name, folder), 'utf8')), ready: true });
  // Each listing checks the files of every workflow: 0.6 s on the machine it was measured on.
  let listed = 0;
  const tools = new ToolCatalog({
    list: async () => {
      listed++;
      return workflows;
    },
  });
  const studio = await tools.studio();
  assert.equal(listed, 1, 'the Studio');
  assert.ok(studio.create_image.length && studio.create_video.length);
  listed = 0;
  const offered = await tools.definitions({ images: 0, resources: [], outputs: [] });
  assert.equal(listed, 1, 'the tools offered to the model');
  assert.ok(offered.length > 1);
  listed = 0;
  assert.ok((await tools.actions()).upscale.length);
  assert.equal(listed, 1, 'the buttons under a creation');
});

test('under the preview: 1:1, 16:9 and 9:16, and a fourth format takes the place of « ··· »', async () => {
  const { shownFormats } = await import('../public/studio.mjs');
  const all = ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9'];
  assert.deepEqual(shownFormats(all, '16:9'), { main: ['1:1', '16:9', '9:16'], extra: null });
  assert.deepEqual(shownFormats(all, '4:3'), { main: ['1:1', '16:9', '9:16'], extra: '4:3' });
  // A model that cannot make a square shows the two others.
  assert.deepEqual(shownFormats(['16:9', '9:16', '21:9'], '21:9'), { main: ['16:9', '9:16'], extra: '21:9' });
});

test('a proposal of Moodix AI read in the Studio’s terms, with what the assistant may change', async () => {
  const { proposedValues } = await import('../public/studio.mjs');
  const offered = [
    { id: 'ltx', name: 'LTX 2.5', settings: [] },
    { id: 'minimax', name: 'MiniMax H3 Omni', settings: [{ key: 'language' }] },
  ];
  const values = proposedValues(
    {
      tool: 'create_video',
      workflowName: 'MiniMax H3 Omni',
      resolution: { width: 768, height: 448 },
      plan: {
        prompt: 'Un renard se lève',
        stage: 'draft',
        parameters: { width: 768, height: 448, frames: 125, fps: 24, seed: 42, language: 'fr' },
        editable: {
          prompt: true,
          parameters: [
            { key: 'frames', type: 'integer', value: 125, choices: [125, 193] },
            // « Fixe » in the workflow: shown, never changed by the pointer.
            { key: 'width', type: 'integer', value: 768, locked: 'Fixé par le workflow' },
            { key: 'height', type: 'integer', value: 448, locked: 'Fixé par le workflow' },
            { key: 'seed', type: 'integer', value: 42 },
          ],
          references: [[{ role: 'start_image' }, { role: 'reference' }]],
        },
        references: [{ role: 'start_image', resource_id: 'r1', label: 'Renard' }],
      },
    },
    offered,
  );
  assert.equal(values.workflow, 'minimax');
  assert.equal(values.prompt, 'Un renard se lève');
  assert.equal(values.promptFree, true);
  assert.equal(values.format, '16:9');
  assert.equal(values.size, '768x448');
  assert.equal(values.sizeFree, false);
  assert.ok(Math.abs(values.seconds - 125 / 24) < 1e-9);
  assert.equal(values.framesFree, true);
  assert.deepEqual(values.framesChoices, [125, 193]);
  assert.equal(values.seed, 42);
  assert.deepEqual(values.settings, { language: 'fr' });
  assert.deepEqual(values.settingsFree, { language: false });
  assert.equal(values.references.length, 1);
  assert.equal(values.source, null);
  // A continuation: its added length is counted after the overlap with its clip.
  const more = proposedValues(
    {
      tool: 'extend_video',
      workflowName: 'LTX 2.5',
      plan: {
        prompt: 'La suite',
        parameters: { width: 512, height: 288, frames: 73, fps: 24, overlap_frames: 25 },
        editable: { prompt: true, parameters: [] },
        references: [{ role: 'source_video', output_id: 'clip' }],
      },
    },
    offered,
  );
  assert.equal(more.source, 'clip');
  assert.equal(more.seconds, 2);
  assert.deepEqual(more.references, []);
});

test('another mode stops following the size of the frame it leaves', async () => {
  // Just enough of a page for the Studio to draw itself.
  class Element {
    children = [];
    style = {};
    dataset = {};
    classList = { toggle() {}, add() {}, remove() {} };
    append(...nodes) {
      this.children.push(...nodes);
    }
    replaceChildren(...nodes) {
      this.children = nodes;
    }
    add(option) {
      this.children.push(option);
    }
    setAttribute() {}
    removeAttribute() {}
    querySelector() {
      return new Element();
    }
    querySelectorAll() {
      return [];
    }
  }
  const page = Object.fromEntries(['studio-view', 'studio-kinds', 'studio-body'].map(id => [id, new Element()]));
  const observers = [];
  const globals = {
    document: { getElementById: id => page[id] ?? null, querySelector: () => null },
    Option: class {
      constructor(text, value) {
        Object.assign(this, { textContent: text, value, dataset: {} });
      }
    },
    ResizeObserver: class {
      constructor(callback) {
        Object.assign(this, { callback, watched: null });
        observers.push(this);
      }
      observe(target) {
        this.watched = target;
      }
      disconnect() {
        this.watched = null;
      }
    },
  };
  const before = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]));
  Object.assign(globalThis, globals);
  try {
    const { setupStudio } = await import('../public/studio.mjs');
    const limits = { width: { min: 256, max: 2048, multipleOf: 32 }, height: { min: 256, max: 2048, multipleOf: 32 } };
    const workflow = (id, media) => ({
      id,
      name: id,
      roles: {},
      limits,
      size: { width: 1024, height: 576 },
      settings: [],
      seeded: true,
      media,
    });
    const info = {
      enabled: true,
      styles: [],
      tools: { create_image: [workflow('i', 'image')], create_video: [workflow('v', 'video')] },
    };
    const studio = setupStudio({
      api: async route => ({ json: async () => (route === 'studio' ? info : { runs: [] }) }),
      node: () => new Element(),
      icon: () => new Element(),
      notice() {},
      assets: {},
      viewOutput() {},
      waitForModel: async () => {},
      blocked: () => '',
      onChange() {},
      conversation: () => 'c1',
    });
    await studio.open();
    // No page of three choices any more: the Studio opens on a mode, Image first.
    assert.equal(page['studio-body'].dataset.mode, 'image');
    // (0.6.555) Objet 3D, the fourth. (0.6.600) Vidéo first: Vidéo · Image · Son · 3D.
    assert.deepEqual(
      page['studio-kinds'].children.map(tab => tab.dataset.mode),
      ['video', 'image', 'audio', 'object'],
    );
    const following = observers.at(-1);
    assert.ok(following.watched, 'the frame follows its stage');
    page['studio-kinds'].children[0].onclick();
    assert.equal(page['studio-body'].dataset.mode, 'video');
    // Still watched, the stage left was reported once more as it went.
    assert.equal(following.watched, null);
    assert.equal(observers.filter(observer => observer.watched).length, 1);
  } finally {
    Object.assign(globalThis, before);
  }
});

/** A runtime with one image workflow, a chat model and a generator that only note what they are asked. */
function handover({ keepMs, fails = false, tight = false, onRun } = {}) {
  const turn = 'a1111111-1111-4111-8111-111111111111';
  const workflow = {
    schemaVersion: 1,
    id: 'image',
    name: 'Image',
    description: '',
    digest: 'a'.repeat(64),
    mediaType: 'image',
    pipeline: 'krea2',
    enabled: true,
    ready: true,
    parameters: { prompt: { policy: 'model', type: 'string' } },
    references: [],
  };
  const events = [];
  const engine = {
    busy: false,
    state: 'ready',
    stop: async () => {
      events.push('llm stopped');
      engine.state = 'stopped';
    },
    start: async () => {
      events.push('llm started');
      engine.state = 'ready';
    },
  };
  const runtime = new ToolRuntime({
    engine,
    ...(keepMs ? { keepMs } : {}),
    catalog: {
      list: async () => [workflow],
      read: async () => workflow,
      prepare: async () => ({
        workflow,
        job: {
          schemaVersion: 1,
          id: turn,
          pipeline: 'krea2',
          mediaType: 'image',
          workflowId: 'image',
          workflowDigest: workflow.digest,
          parameters: { prompt: 'boat', seed: 1, width: 512, height: 512 },
          components: {},
          loras: [],
          references: [],
        },
        outputNodes: [],
      }),
    },
    gallery: { put: async record => record },
    getConfig: () => ({ enabled: true, autoAllow: false, maxIterations: 5, baseUrl: 'native' }),
    engineConfig: () => ({}),
    clientFactory: () => ({
      status: async () => ({ idle: true }),
      preflight: async () => {},
      run: async (job, options) => {
        events.push('generate');
        await onRun?.(options);
        if (fails) throw Error('Mémoire vidéo insuffisante.');
        return { outputs: [{ filename: 'image.png', subfolder: '', type: 'output' }] };
      },
      // Asked to stay loaded, the generator does so unless main memory is short with its models in it.
      free: async options => {
        const kept = Boolean(options?.keep) && !tight;
        events.push(kept ? 'sources removed' : 'gpu released');
        return kept ? { kept: true } : {};
      },
    }),
  });
  /** One image asked from this conversation, run to its end; `studio`: started in its Studio. */
  async function create(conversationId, { studio = false } = {}) {
    const request = await runtime.request(
      [{ id: 'call', type: 'function', function: { name: 'create_image', arguments: '{"prompt":"boat"}' } }],
      { conversationId, turnId: turn, messages: [] },
    );
    await runtime.execute({ requestId: request.requestId, permission: 'once', ...(studio ? { studio } : {}) });
    await runtime.finished;
    return runtime.status();
  }
  return { runtime, events, create, turn };
}

test('a Studio generation unloads the chat model and leaves it unloaded; a conversation gets it back', async () => {
  for (const studio of [true, false]) {
    const { runtime, events, create, turn } = handover();
    const status = await create(studio ? STUDIO_ID : turn);
    assert.equal(status.state, 'done', status.error);
    assert.deepEqual(
      events,
      studio
        ? // The generator stays loaded for the next creation: only the copies of the sources go.
          ['llm stopped', 'generate', 'sources removed']
        : ['llm stopped', 'generate', 'gpu released', 'llm started'],
    );
    // The chat model is wanted (a message, a style): the card is given back first, once.
    events.length = 0;
    assert.equal(await runtime.yieldGpu(), studio);
    assert.deepEqual(events, studio ? ['gpu released'] : []);
    assert.equal(await runtime.yieldGpu(), false);
    await runtime.close();
  }
});

test('in a conversation, a creation started from its Studio keeps the generator and leaves the chat model unloaded', async () => {
  const { runtime, events, create, turn } = handover();
  const status = await create(turn, { studio: true });
  assert.equal(status.state, 'done', status.error);
  // The user may well make another one at once: nothing reloads, only the copies of the sources go.
  assert.deepEqual(events, ['llm stopped', 'generate', 'sources removed']);
  // The next message of the chat gives the card back first.
  events.length = 0;
  assert.equal(await runtime.yieldGpu(), true);
  assert.deepEqual(events, ['gpu released']);
  await runtime.close();
});

test('the generator a Studio creation left loaded gives the card back by itself after a while', async () => {
  const { runtime, events, create } = handover({ keepMs: 40 });
  await create(STUDIO_ID);
  await create(STUDIO_ID);
  // Two creations in a row: nothing was unloaded between them.
  assert.deepEqual(events, [
    'llm stopped',
    'generate',
    'sources removed',
    'llm stopped',
    'generate',
    'sources removed',
  ]);
  events.length = 0;
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.deepEqual(events, ['gpu released']);
  assert.equal(await runtime.yieldGpu(), false);
  await runtime.close();
});

test('a generator that leaves the machine short of main memory is not kept loaded', async () => {
  // A video model: seventeen gigabytes of main memory beside the card, three left out of thirty-two.
  const { runtime, events, create } = handover({ tight: true });
  const status = await create(STUDIO_ID);
  assert.equal(status.state, 'done', status.error);
  assert.deepEqual(events, ['llm stopped', 'generate', 'gpu released']);
  // Nothing is left to give back later, and the chat model still stays away.
  assert.equal(await runtime.yieldGpu(), false);
  assert.deepEqual(events, ['llm stopped', 'generate', 'gpu released']);
  await runtime.close();
});

test('a failed Studio creation, a conversation or closing give the whole card back', async () => {
  // A failure may have left the card full: nothing is kept after it.
  const failed = handover({ fails: true });
  const status = await failed.create(STUDIO_ID);
  assert.equal(status.state, 'error');
  assert.deepEqual(failed.events, ['llm stopped', 'generate', 'gpu released']);
  assert.equal(await failed.runtime.yieldGpu(), false);
  await failed.runtime.close();

  // A creation asked in a conversation ends with the chat model back: what the Studio left
  // loaded leaves before it, with the generator of that creation.
  const mixed = handover();
  await mixed.create(STUDIO_ID);
  mixed.events.length = 0;
  await mixed.create(mixed.turn);
  assert.deepEqual(mixed.events, ['llm stopped', 'generate', 'gpu released', 'gpu released', 'llm started']);
  await mixed.runtime.close();

  // Closing the application does not leave the generator holding the card.
  const closed = handover();
  await closed.create(STUDIO_ID);
  closed.events.length = 0;
  await closed.runtime.close();
  assert.deepEqual(closed.events, ['gpu released']);
});

test('the picture the generator has so far is kept one at a time, and dropped with the job', async () => {
  const first = { bytes: Buffer.from([0xff, 0xd8, 0xff, 1]), mime: 'image/jpeg' },
    second = { bytes: Buffer.from([0xff, 0xd8, 0xff, 2]), mime: 'image/jpeg' };
  let during;
  const { runtime, create } = handover({
    onRun: ({ onProgress }) => {
      onProgress({ stage: 'generating', step: 1, total: 8 });
      const before = runtime.status();
      onProgress({ preview: first });
      onProgress({ preview: second });
      const { id, preview, progress } = runtime.status();
      during = { before: before.preview, preview, progress, kept: runtime.preview(id), other: runtime.preview('x') };
    },
  });
  const status = await create(STUDIO_ID);
  // Its number only goes with the status; the bytes are asked for apart, for this job alone.
  assert.equal(during.before, undefined);
  assert.equal(during.preview, 2);
  assert.deepEqual(during.kept, { ...second, seq: 2 });
  assert.equal(during.other, null);
  // A picture is not a stage of the work: the progress line is not touched by it.
  assert.doesNotMatch(String(during.progress), /preview|object/i);
  // Once the creation is there, nothing of it stays in memory.
  assert.equal(status.preview, undefined);
  assert.equal(runtime.preview(status.id), null);
  await runtime.close();
});

/**
 * (0.6.518) The resolution of the Studio as it is read: the exact size in hand, the named resolution chosen (480p ·
 * 720p · 1080p, 1K · 1,5K · 2K; « ··· » for a size of the list that is none of them, as « ··· » was lit), each named
 * one with whether it is greyed and its bubble, the sizes the model makes (`offered`, by their points), those greyed
 * with why (`off`), and the place of the one in hand in the list (`at`, `of`). (0.6.600) Read in the list
 * « Résolution » under the screen (select.studio-bar-size): the named ones first, then the other sizes of the format.
 */
function resolutionShown(body) {
  const [menu] = body.find('studio-bar-size'),
    options = menu?.children ?? [],
    named = option => String(option.value).startsWith('step:'),
    // (0.6.865) Each line its pixels (« 768 × 448 »), the usual name of a video size in its note (« 480p »).
    px = option => (named(option) || String(option.value).startsWith('size:') ? option.textContent : ''),
    step = option => String(option.value).slice(5),
    points = text => text.split(' × ').reduce((product, side) => product * Number(side), 1),
    chosen = options.find(option => option.value === menu?.value) ?? null,
    sized = options.filter(option => px(option)).sort((a, b) => points(px(a)) - points(px(b)));
  return {
    size: (chosen && px(chosen)) || null,
    named:
      !chosen || chosen.value === 'held' ? (chosen?.textContent ?? null) : named(chosen) ? step(chosen) : '···',
    chips: options.filter(named).map(option => [step(option), Boolean(option.disabled), option.title ?? '']),
    offered: sized.filter(option => !option.disabled).map(px),
    off: sized.filter(option => option.disabled).map(option => [px(option), option.title]),
    at: sized.indexOf(chosen),
    of: sized.length,
    /** Chooses the named resolution `id`, or (`size`: « 512 × 288 ») another size of the list. */
    choose: ({ id, size }) => {
      menu.value = id ? 'step:' + id : 'size:' + size.replace(' × ', 'x');
      menu.onchange();
    },
  };
}
/** (0.6.600) The format of what will be made, chosen in its list under the screen (select.studio-bar-format). */
const chooseFormat = (body, id) => {
  const [menu] = body.find('studio-bar-format');
  menu.value = id;
  menu.onchange();
};
/** (0.6.600) The formats that list offers, in its order. (0.6.866) Those it lists greyed are not offered. */
const formatsOffered = body =>
  (body.find('studio-bar-format')[0]?.children ?? []).filter(option => !option.disabled).map(option => option.value);
/** (0.6.866) The formats it lists greyed, with why. */
const formatsGreyed = body =>
  (body.find('studio-bar-format')[0]?.children ?? []).filter(option => option.disabled).map(option => [option.value, option.title]);

/** A page that remembers what each element is, with the Studio set up in it; `routes` answers its requests. */
// The view of the Studio a test set up last: locked (`inert`) while Moodix AI lays a proposal out (settle).
let lastView = null;
async function studioPage(tools, routes = {}, options = {}) {
  // (0.6.600) Where each element was put, as a page knows it (not compared: not enumerable).
  const adopt = (parent, nodes) => {
    for (const child of nodes)
      if (child instanceof Element)
        Object.defineProperty(child, 'parentNode', { value: parent, writable: true, configurable: true });
  };
  class Element {
    constructor(tag = '', className = '', textContent = '') {
      Object.assign(this, { tag, className, textContent, children: [], style: {}, dataset: {} });
      // (0.6.600) What its classes say (the menu of a take of the Prises looks for its first entry not greyed).
      this.classList = {
        toggle() {},
        add() {},
        remove() {},
        contains: name => String(this.className).split(' ').includes(name),
      };
      // (0.6.261) An image as a browser has it (options.pageAddress): an empty address reads as the address of the page.
      if (tag === 'img' && options.pageAddress) {
        let address;
        Object.defineProperty(this, 'src', {
          enumerable: true,
          get: () => (address === undefined ? '' : address === '' ? options.pageAddress : address),
          set: value => (address = String(value)),
        });
      }
    }
    append(...nodes) {
      adopt(this, nodes);
      this.children.push(...nodes);
    }
    replaceChildren(...nodes) {
      adopt(this, nodes);
      this.children = nodes;
    }
    add(option) {
      this.children.push(option);
    }
    /** (0.6.600) As a page does it: the question of Moodix AI goes under the prompt this way. */
    insertBefore(child, before) {
      adopt(this, [child]);
      const at = before ? this.children.indexOf(before) : -1;
      if (at < 0) this.children.push(child);
      else this.children.splice(at, 0, child);
      return child;
    }
    get nextSibling() {
      const list = this.parentNode?.children ?? [],
        at = list.indexOf(this);
      return at < 0 ? null : (list[at + 1] ?? null);
    }
    get lastChild() {
      return this.children.at(-1) ?? null;
    }
    /** (0.6.600) The choices of a list (the format and the resolution under the screen). */
    get options() {
      return this.children;
    }
    setAttribute(name, value) {
      (this.attributes ??= {})[name] = value;
    }
    removeAttribute(name) {
      delete this.attributes?.[name];
    }
    querySelector(selector) {
      // (0.6.600) Elements looked for by their tags alone are found (the clip or the sound the bar under the screen
      // reads); any other selector, an element of no use as before.
      if (/^[a-z]+(, *[a-z]+)*$/.test(String(selector))) {
        const tags = String(selector).split(',').map(tag => tag.trim()),
          under = element =>
            element.children.flatMap(child => (child instanceof Element ? [child, ...under(child)] : []));
        return under(this).find(element => tags.includes(element.tag)) ?? null;
      }
      return new Element();
    }
    querySelectorAll() {
      return [];
    }
    addEventListener(type, listener) {
      (this.listeners ??= {})[type] = listener;
    }
    click() {
      this.clicks = (this.clicks ?? 0) + 1;
    }
    /** Every element under this one whose classes include `name`. */
    find(name) {
      return this.children.flatMap(child =>
        child instanceof Element
          ? [...(child.className.split(' ').includes(name) ? [child] : []), ...child.find(name)]
          : [],
      );
    }
  }
  // (0.6.600) The page « Studio » (#atelier, which screen shows) and the place of « Moodix AI » at its top left.
  const page = Object.fromEntries(
    ['studio-view', 'studio-kinds', 'studio-body', 'ai-status', 'ai-takeover', 'atelier', 'atelier-agent'].map(id => [
      id,
      new Element(),
    ]),
  );
  lastView = page['studio-view'];
  // What the page itself listens to: keys pressed with the focus on no field.
  const pageKeys = [],
    pagePointers = [];
  const globals = {
    document: {
      getElementById: id => page[id] ?? null,
      // A setting Moodix AI sets (options.targets): somewhere on the page. (options.querySelector:
      // the page a test lays out itself, 0.6.102.)
      querySelector: options.querySelector
        ? options.querySelector
        : options.targets
        ? () => ({
            getBoundingClientRect: () => ({ left: 100, top: 100, width: 40, height: 40 }),
            scrollIntoView() {},
            style: { setProperty() {} },
            // « Générer » itself, while a creation it started runs.
            classList: { toggle() {} },
            querySelector: () => null,
            setAttribute() {},
          })
        : () => null,
      // (0.6.600) Where the menu of a take of the Prises goes (its tile is in no block of the Studio).
      body: new Element('body'),
      addEventListener: (type, listener) =>
        type === 'keydown' ? pageKeys.push(listener) : type === 'pointerdown' && pagePointers.push(listener),
    },
    Option: class {
      constructor(text, value) {
        Object.assign(this, { textContent: text, value, dataset: {} });
      }
    },
    ResizeObserver: undefined,
  };
  const before = Object.fromEntries(Object.keys(globals).map(key => [key, globalThis[key]]));
  Object.assign(globalThis, globals);
  const { setupStudio } = await import('../public/studio.mjs');
  const asked = [],
    notices = [],
    revealed = [],
    said = [];
  let imported = 0;
  const runs = options.runs ?? [];
  const studio = setupStudio({
    api: async (route, body) => {
      asked.push([route, body]);
      // (0.6.480) The generation engine while it is not ready (options.engine), as the server says it when asked; the
      // answer given late when the test wants (options.studioLate). The tools then as they were when asked, a copy as
      // a server gives (the Studio compares what it read before with what it reads).
      const engine = route === 'studio' ? options.engine?.() : null,
        listed = route === 'studio' && (options.engine || options.studioLate) ? structuredClone(tools) : tools;
      if (route === 'studio') await options.studioLate?.();
      return {
        json: async () =>
          route === 'studio'
            ? {
                enabled: true,
                styles: ['a.safetensors', 'b.safetensors'],
                tools: listed,
                // (0.6.461) The models of the Bobine, one by family (videoModels), when the test gives them.
                ...(options.video ? { video: options.video } : {}),
                presets: options.presets ?? {},
                ...(engine ? { engine } : {}),
              }
            : (route.startsWith('gallery/') || route.startsWith('project-gallery/')) && options.gallery
              ? // (0.6.301) Its answers as the test gives them, late when it wants.
                options.gallery(route)
              : route.startsWith('gallery/') || route.startsWith('project-gallery/')
              ? {
                  runs: route.includes(STUDIO_ID) ? (options.legacy ?? []) : runs,
                  ...(options.nextTake ? { nextTake: options.nextTake } : {}),
                }
              : (routes[route]?.(body) ?? {}),
      };
    },
    node: (tag, className, text) => new Element(tag, className, text),
    icon: glyph => Object.assign(new Element('svg'), { glyph }),
    notice: text => notices.push(text),
    // Each file dropped becomes a reference of the project, with its own preview.
    assets: {
      importFiles: async (files, kept) => {
        // (0.6.325) As the test gives it, late when it wants.
        if (options.importFiles) return options.importFiles(files, kept);
        importedInto.push(kept?.project);
        return files.map(file => ({
          id: 'r' + ++imported,
          label: '#ref' + imported,
          name: file.name,
          previewUrl: '/preview/' + file.name,
          width: 1280,
          height: 720,
        }));
      },
      resource: options.resource ?? (id => ({ previewUrl: '/preview/' + id })),
    },
    viewOutput: options.viewOutput ?? (() => {}),
    waitForModel: options.waitForModel ?? (async () => {}),
    blocked: () => '',
    onChange() {},
    // `null`: a conversation not begun; nothing said, « c1 ».
    conversation: () => (options.conversation?.() === null ? null : (options.conversation?.() ?? 'c1')),
    ...(options.project ? { project: options.project } : {}),
    ensureConversation: async () => options.conversation?.() ?? 'c1',
    reveal: () => revealed.push(true),
    pace: 0,
    ...(options.run ? { run: options.run } : {}),
    ...(options.openAgent ? { openAgent: options.openAgent } : {}),
    ...(options.openStudio ? { openStudio: options.openStudio } : {}),
    // (0.6.253) The bubble shown at once by « Générer » greyed and pressed: what it says then.
    sayTip: element => said.push(element.title),
    // What else a test gives it (0.6.81: onWork, elsewhere, nameOf).
    ...(options.extra ?? {}),
  });
  if (options.open !== false) await studio.open();
  return {
    studio,
    page,
    body: page['studio-body'],
    asked,
    notices,
    revealed,
    said,
    pageKeys,
    pagePointers,
    runs,
    restore: () => Object.assign(globalThis, before),
    /** Opens a mode by its tab ('image', 'video', 'audio', 'object'): (0.6.600) Vidéo · Image · Son · 3D since. */
    mode: id => page['studio-kinds'].children.find(tab => tab.dataset.mode === id).onclick(),
    /** The prompt of the Entrée block. */
    prompt: () => page['studio-body'].find('studio-prompt-field')[0].children[0],
  };
}
const sizes = { width: { min: 256, max: 2048, multipleOf: 32 }, height: { min: 256, max: 2048, multipleOf: 32 } };
/**
 * What the page had begun is done: 15 ms, then (0.6.415) as long as Moodix AI lays a proposal out, the Studio
 * locked meanwhile (`inert`), up to a second more. The 15 ms alone did not always suffice on a busy computer:
 * the proposal not laid yet, its model was not the one expected, and a « Générer » clicked on the locked Studio
 * answered nothing, the test waiting for good (and the tests after it in the file given up with it).
 */
const settle = async () => {
  await new Promise(resolve => setTimeout(resolve, 15));
  for (let at = 0; at < 500 && lastView?.inert; at++) await new Promise(resolve => setTimeout(resolve, 2));
};
/**
 * What the screen shows: an image, or a clip, in a box of its own with the player of a take (0.6.97). (0.6.600) A
 * clip or a sound in a box with its position at its foot (its reading under the screen).
 */
const screenOf = shown =>
  /\bstudio-frame-(clip|sound)\b/.test(String(shown?.className ?? '')) ? shown.children[0] : shown;
/**
 * (0.6.600, Studio et Bobine réunis) The Sortie is no longer drawn: the takes of the project are the Prises of the
 * bobine, on the same page (public/montage.mjs). Its tiles, drawn again; the tile of a take.
 */
const prises = page => page.studio.bobine().desk().find('montage-take');
const priseOf = (page, id) => prises(page).find(tile => tile.dataset.id === id);
// (0.6.841) A tile of the Prises is the tile of the Archives (public/take-tile.mjs): the button of its picture, which
// says its name; its number alone at its top left.
const pictureOf = tile => tile.find('library-pick')[0];
const numberOf = tile => tile.find('library-number-text')[0]?.textContent;
/**
 * (0.6.600) The menu of a take of the Prises, opened by a right click on its tile (studio.mjs takeMenu): every action
 * of the Sortie of before. Its entries, their words, and the one of a word.
 */
const takeMenuOf = (page, id) => {
  const tile = priseOf(page, id);
  tile.oncontextmenu({ preventDefault() {} });
  const menu = globalThis.document.body.find('studio-take-menu').at(-1),
    entries = () => menu.find('glass-menu-item');
  return {
    tile,
    menu,
    words: () => entries().map(entry => entry.children[0]?.textContent),
    entry: word => entries().find(entry => entry.children[0]?.textContent === word),
  };
};

test('Image, Vidéo and Son at the top of the screen: icons named, there from the start, opening the Studio in their mode', async () => {
  const image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    video = { id: 'v', name: 'Clip', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [] };
  const opened = [];
  const { page, body, restore } = await studioPage(
    { create_image: [image], create_video: [video] },
    {},
    { open: false, openStudio: () => opened.push(true) },
  );
  try {
    // Drawn before the Studio is ever opened: the sidebar shows them from the Chat too.
    const tabs = page['studio-kinds'].children;
    assert.deepEqual(
      tabs.map(tab => [tab.attributes.role, tab.attributes['aria-label'], tab.title, tab.children.at(-1).textContent]),
      [
        // (0.6.600, Studio et Bobine réunis) Vidéo first, at the top of the panel of creation: Vidéo · Image · Son ·
        // 3D.
        ['tab', 'Vidéo', 'Vidéo', 'Vidéo'],
        ['tab', 'Image', 'Image', 'Image'],
        ['tab', 'Son', 'Son', 'Son'],
        // (0.6.555) Objet 3D, after Son (capture 1a of objets-3d-30-11). (0.6.600) « 3D » on its tab, its whole name
        // for screen readers and in its tooltip.
        ['tab', 'Objet 3D', 'Objet 3D', '3D'],
      ],
      'an icon each and its name (shown beside it for the one chosen), for screen readers and in its tooltip',
    );
    assert.equal(tabs[1].attributes['aria-selected'], 'true');
    // From the Chat: the mode is chosen as the selector of the Studio did, and the Studio opens.
    tabs[0].onclick();
    assert.equal(body.dataset.mode, 'video');
    assert.equal(opened.length, 1);
    // In the Studio: the mode changes, nothing else opens.
    globalThis.document.body.dataset = { view: 'studio' };
    tabs[1].onclick();
    assert.equal(body.dataset.mode, 'image');
    assert.equal(opened.length, 1);
    // The arrows go from one mode to the next, along the row or down the column.
    page['studio-kinds'].onkeydown({ key: 'ArrowDown', preventDefault() {} });
    assert.equal(body.dataset.mode, 'audio');
    page['studio-kinds'].onkeydown({ key: 'ArrowLeft', preventDefault() {} });
    assert.equal(body.dataset.mode, 'image');
    page['studio-kinds'].onkeydown({ key: 'ArrowLeft', preventDefault() {} });
    assert.equal(body.dataset.mode, 'video');
    // (0.6.148) No fourth mode any more: the Bobine (ex-Montage) is a page of its own. The arrows go
    // round the three: before Image is Son, after Son is Image. (0.6.555) The four. (0.6.600) Before Vidéo is 3D.
    assert.equal(tabs.length, 4);
    page['studio-kinds'].onkeydown({ key: 'ArrowLeft', preventDefault() {} });
    assert.equal(body.dataset.mode, 'object');
    assert.deepEqual(tabs.map(tab => tab.attributes['aria-selected']), ['false', 'false', 'false', 'true']);
    page['studio-kinds'].onkeydown({ key: 'ArrowRight', preventDefault() {} });
    assert.equal(body.dataset.mode, 'video');
    assert.doesNotMatch(String(body.children[0].className), /is-montage/);
  } finally {
    restore();
  }
});

test('the last creation stays on the screen; another conversation starts from an empty screen', async () => {
  const workflow = {
    id: 'w',
    name: 'Image',
    roles: {},
    limits: sizes,
    direct: true,
    size: { width: 1024, height: 1024 },
    settings: [],
    seeded: true,
  };
  const made = { id: 'r1', prompt: 'un phare', outputs: [{ originalUrl: '/media/generated/phare' }] };
  const opened = [];
  let conversation = 'c1';
  const page = await studioPage(
    { create_image: [workflow] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => {
        // The creation is made at once, and listed by the gallery from then on.
        page.runs.unshift(made);
        return { id: 'j', state: 'done', record: made };
      },
    },
    { viewOutput: record => opened.push(record.id), conversation: () => conversation },
  );
  const { body, studio, asked, restore } = page;
  try {
    assert.deepEqual(body.find('studio-frame-result'), [], 'an empty screen to begin with');
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    // Made in the conversation, as a creation of its Studio.
    const [, action] = asked.find(([route]) => route === 'tools/action');
    assert.equal(action.conversationId, 'c1');
    assert.equal(action.studio, true);
    // (0.6.624) One take asked: no versions to pile.
    assert.equal(action.versions, undefined);
    assert.equal(asked.find(([route]) => route === 'tools/execute')[1].studio, true);
    const [kept] = body.find('studio-frame-result');
    assert.equal(kept.tag, 'img');
    assert.equal(kept.src, '/media/generated/phare');
    assert.match(body.find('studio-frame')[0].className, /has-result/);
    // A click shows it whole, with its settings.
    kept.onclick();
    assert.deepEqual(opened, ['r1']);
    // (0.6.600) In the Prises of the page (the Sortie of before), « Supprimer » in its menu; on the screen still after
    // a visit of the chat.
    assert.deepEqual(prises(page).map(tile => tile.dataset.id), ['r1']);
    assert.ok(takeMenuOf(page, 'r1').entry('Supprimer'));
    // A creation is shown as it is, with no grain over it. No title on the blocks: their colour says what they are for.
    assert.deepEqual(body.find('picture-grain'), []);
    assert.deepEqual(body.find('studio-block-title'), []);
    await studio.open();
    assert.equal(body.find('studio-frame-result').length, 1);
    // Another conversation: its own Studio, an empty screen.
    conversation = 'c2';
    page.runs.length = 0;
    await studio.open();
    assert.deepEqual(body.find('studio-frame-result'), []);
    assert.deepEqual(prises(page), []);
  } finally {
    restore();
  }
});

test('« Ouvrir » on a card puts the creation on the screen of its mode', async () => {
  const video = {
    id: 'v',
    name: 'Clip',
    roles: {},
    limits: sizes,
    size: { width: 768, height: 448 },
    settings: [],
    seeded: true,
  };
  const clip = { id: 'c', mediaType: 'video', prompt: 'un renard', outputs: [{ originalUrl: '/clip.mp4' }] },
    picture = { id: 'p', prompt: 'un terrier', outputs: [{ originalUrl: '/p.png' }] };
  const opened = [];
  const page = await studioPage(
    { create_video: [video] },
    {},
    { runs: [picture, clip], viewOutput: record => opened.push(record.id) },
  );
  const { studio, body, restore } = page;
  try {
    // The Studio opens on the mode of the newest take of the conversation: an image.
    assert.equal(body.dataset.mode, 'image');
    studio.show(clip);
    assert.equal(body.dataset.mode, 'video');
    const [box] = body.find('studio-frame-result'),
      shown = screenOf(box);
    assert.equal(shown.tag, 'video');
    // Never the browser's controls (0.6.97). (0.6.600, EcranBarres) No player of a take over it any more: a click on
    // the clip reads it, its position at the foot of the frame, its reading in the middle of the bar under the screen.
    assert.ok(!shown.controls);
    assert.deepEqual([body.find('take-player').length, box.find('studio-seek').length], [0, 1]);
    let played = 0;
    shown.play = () => {
      played++;
      return Promise.resolve();
    };
    shown.paused = true;
    shown.onclick();
    assert.equal(played, 1, 'a clip plays on the screen');
    body.find('studio-transport')[0].find('studio-play')[0].onclick();
    assert.equal(played, 2, 'and from the bar under the screen');
    assert.ok(!shown.controls);
    // (0.6.821, his feedback of 05/12) Shown whole, its line of progress over its foot, the time gone by and its length
    // at its sides (take-player.mjs, screenProgress). The screen takes the keys of its player when it is pressed: the
    // space bar, ← →, Origine and Fin; a button in the hand of the keyboard keeps its own.
    assert.deepEqual(
      box.find('screen-progress').map(line => line.children.map(child => child.tag)),
      [['span', 'input', 'span']],
    );
    const [preview] = body.find('is-preview'),
      key = (name, target = preview) => {
        let taken = false;
        preview.onkeydown({ key: name, target, currentTarget: preview, preventDefault: () => (taken = true) });
        return taken;
      };
    assert.equal(preview.tabIndex, -1);
    Object.assign(shown, { duration: 6, currentTime: 2 });
    assert.deepEqual([key(' '), played], [true, 3]);
    assert.deepEqual([key('ArrowRight'), shown.currentTime], [true, 3]);
    assert.deepEqual([key('End'), shown.currentTime], [true, 6]);
    assert.deepEqual([key('ArrowLeft'), shown.currentTime], [true, 5]);
    assert.deepEqual([key('Home'), shown.currentTime], [true, 0]);
    assert.deepEqual([key(' ', { tagName: 'BUTTON' }), key('a'), played], [false, false, 3]);
    // « Ouvrir » (« Voir en grand » of the player before): the take in its window, from the menu of its take.
    takeMenuOf(page, 'c').entry('Ouvrir').onclick();
    assert.deepEqual(opened, ['c']);
  } finally {
    restore();
  }
});

test('the screen takes the format chosen, the take whole in it, « PRISE n » on it; while one is made, the number to come', async () => {
  const video = { id: 'v', name: 'Clip', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true };
  // A square clip while 16:9 is the format chosen: the screen is 16:9, the clip whole inside (16/11).
  const clip = {
    id: 'c',
    mediaType: 'video',
    prompt: 'un renard',
    outputs: [{ originalUrl: '/clip.mp4', take: 4 }],
    parameters: { width: 512, height: 512, frames: 145, fps: 24 },
  };
  let page = await studioPage({ create_video: [video] }, {}, { runs: [clip] });
  try {
    const { studio, body } = page;
    studio.show(clip);
    const [frame] = body.find('studio-frame');
    const [width, height] = [frame.style.width, frame.style.height].map(value => parseFloat(value));
    assert.ok(Math.abs(width / height - 16 / 9) < 0.02, `16:9 with a square take in it (${width} × ${height})`);
    const [label] = body.find('studio-frame-label');
    assert.equal(label.textContent, 'PRISE 4');
    assert.equal(label.className, 'studio-frame-label is-take');
    // The same take is what Moodix AI is told the user has on their screen (app.js, `screen`).
    assert.deepEqual(studio.screenTake(), { take: 4, media: 'video' });
    // The readout says the format chosen, which the screen has.
    assert.match(body.find('studio-readout')[0].textContent, /^16:9/);
  } finally {
    page.restore();
  }
  // While a take is made: the number it will have (the counter of the project), in the accent.
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
  let finish;
  page = await studioPage(
    { create_image: [image] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'running', progress: 'Génération…' }),
      'tools/job': () =>
        new Promise(resolve => {
          finish = () => resolve({ id: 'j', state: 'error', error: 'rien' });
        }),
    },
    { runs: [{ id: 'p', prompt: 'un phare', outputs: [{ originalUrl: '/p.png', take: 30 }] }], nextTake: 32 },
  );
  try {
    const { body } = page;
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    const made = body.find('studio-go')[0].onclick();
    // Asked for its state after a pause of the Studio (0,7 s).
    for (let tries = 0; !finish && tries < 120; tries++) await settle();
    const [label] = body.find('studio-frame-label');
    assert.equal(label.textContent, 'PRISE 32', 'its counter, not the last take + 1 (a take deleted keeps its number)');
    assert.equal(label.className, 'studio-frame-label is-take is-coming');
    // A take being made is not one the user can speak of yet.
    assert.equal(page.studio.screenTake(), null);
    finish();
    await made;
    await settle();
    assert.equal(body.find('studio-frame-label')[0].textContent, 'PRISE 30', 'done: the last take again');
    assert.deepEqual(page.studio.screenTake(), { take: 30, media: 'image' });
  } finally {
    page.restore();
  }
});

// (0.6.600) The Sortie is gone: its strips and its cards of sounds became the tiles of the Prises, all alike, their
// number and the icon of their kind (public/montage.mjs).
test('in the Prises a clip and a sound are tiles of their kind, named by the number of their take', async () => {
  const video = { id: 'v', name: 'Clip', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true },
    sound = { id: 'a', name: 'ACE-Step', roles: {}, settings: [{ key: 'seconds', default: 30 }] },
    runs = [
      {
        id: 'song',
        mediaType: 'audio',
        workflowName: 'ACE-Step 1.5',
        prompt: 'Brume d’automne\nau piano',
        outputs: [{ originalUrl: '/song.wav', take: 9 }],
        parameters: { seconds: 105 },
      },
      { id: 'rain', mediaType: 'audio', workflowName: 'MOSS-SFX', prompt: 'La pluie', outputs: [{ originalUrl: '/rain.wav' }], parameters: { seconds: 8 } },
      {
        id: 'clip',
        mediaType: 'video',
        prompt: 'un renard',
        outputs: [{ originalUrl: '/clip.mp4', thumbUrl: '/clip.jpg', take: 7 }],
        parameters: { width: 448, height: 768, frames: 145, fps: 24 },
      },
    ];
  const page = await studioPage({ create_video: [video], create_audio: [sound] }, {}, { runs });
  try {
    // The Prises show them all, whatever the mode (16/11).
    page.mode('video');
    const shown = () =>
      prises(page).map(tile => [
        tile.dataset.id,
        tile.dataset.kind,
        pictureOf(tile).attributes['aria-label'],
        numberOf(tile),
      ]);
    assert.deepEqual(shown(), [
      ['song', 'music', 'Prise 9, son', '9'],
      ['rain', 'effects', 'Création, son', ''],
      ['clip', 'video', 'Prise 7, vidéo', '7'],
    ]);
    page.mode('audio');
    assert.equal(shown().length, 3);
  } finally {
    page.restore();
  }
});

test('the creations of the former Studio are no longer shown, nothing chooses them; empty, the Prises say so', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] };
  const old = { id: 'o', prompt: 'avant', outputs: [{ originalUrl: '/old.png' }] };
  const page = await studioPage({ create_image: [image] }, {}, { legacy: [old] });
  const { body, restore } = page;
  try {
    // moodix-design.md 7 bis 7: no « Cette conversation / Ancien Studio »; their files stay in output.
    assert.deepEqual(body.find('studio-source-pick'), []);
    // (0.6.600) What the Prises of the page will hold (the Sortie of before), in words alone.
    assert.deepEqual(prises(page), []);
    const [empty] = page.studio.bobine().desk().find('montage-none');
    assert.equal(empty.textContent, 'Aucune prise dans ce projet.');
  } finally {
    restore();
  }
});

// (0.6.600) The Sortie is no longer drawn (its badges, its strip that the wheel scrolled, its kinds, the take shown
// ringed, its bin): the takes are the Prises of the bobine, whose tile opens by a right click the menu of the actions
// the Sortie had (studio.mjs takeMenu).
test('the menu of a take of the Prises: the actions of the Sortie, « Supprimer » asked in its place', async () => {
  const image = {
      id: 'i',
      name: 'Image',
      styled: true,
      limits: sizes,
      size: { width: 1024, height: 1024 },
      settings: [],
      seeded: true,
      roles: { source: { count: 1, media: ['image'] } },
    },
    video = {
      id: 'v',
      name: 'Clip',
      styled: true,
      limits: sizes,
      size: { width: 768, height: 448 },
      settings: [],
      seeded: true,
      roles: { start_image: { count: 1, media: ['image'] }, reference: { count: 2, media: ['image'] } },
      exclusive: [['start_image'], ['reference']],
    },
    runs = [
      {
        id: 'p2',
        prompt: 'un phare',
        outputs: [{ originalUrl: '/p2.png' }],
        parameters: { width: 1024, height: 1024 },
      },
      {
        id: 'c2',
        mediaType: 'video',
        prompt: 'la suite',
        outputs: [{ originalUrl: '/c2.mp4' }],
        parameters: { references: [{ role: 'source_video', output_id: 'c1' }] },
      },
      {
        id: 'p1',
        prompt: 'un renard',
        outputs: [{ originalUrl: '/p1.png' }],
        parameters: { width: 1024, height: 1024 },
      },
      { id: 'c1', mediaType: 'video', prompt: 'un renard qui court', outputs: [{ originalUrl: '/c1.mp4' }] },
    ];
  const opened = [];
  const page = await studioPage(
    { create_image: [image], create_video: [video] },
    {},
    { runs, viewOutput: record => opened.push(record.id) },
  );
  const { body, restore, mode, asked } = page;
  try {
    assert.deepEqual(body.find('studio-item'), []);
    // A clip: « Prolonger », « Ouvrir » (the same view, « Détails » before 0.6.198), « Supprimer ».
    let menu = takeMenuOf(page, 'c2');
    assert.deepEqual([menu.menu.attributes.role, menu.menu.attributes['aria-label']], ['menu', 'Actions · Création']);
    assert.deepEqual(menu.words(), ['Prolonger', 'Ouvrir', 'Supprimer']);
    menu.entry('Ouvrir').onclick();
    assert.deepEqual(opened, ['c2']);
    // « Supprimer » asks in the place of the menu before anything goes: (0.6.200) its short form, « Supprimer ? », the
    // take named to a screen reader (check of 21/11, overload, point G).
    menu = takeMenuOf(page, 'c2');
    menu.entry('Supprimer').onclick();
    const [ask] = menu.menu.find('studio-item-confirm');
    assert.deepEqual([menu.menu.attributes.role, ask.attributes.role], ['dialog', 'alertdialog']);
    const [brief] = ask.find('studio-confirm-brief');
    assert.deepEqual([brief.textContent, brief.attributes['aria-hidden']], ['Supprimer ?', 'true']);
    assert.equal(ask.find('studio-confirm-text')[0].textContent, 'Supprimer #3 ?');
    // ✕ keeps it.
    ask.find('studio-confirm-no')[0].onclick();
    assert.equal(menu.menu.hidden, true);
    assert.equal(asked.filter(([route]) => route === 'studio/delete').length, 0);
    // A reply of the chat named a take meanwhile (cited-takes.mjs): the project was read for it, once.
    let reads = 0;
    const cited = setupCitedTakes({
        node: () => assert.fail('nothing to draw'),
        icon: () => null,
        load: async () => (reads++, []),
        project: () => 'p1',
        references: () => [],
        viewOutput() {},
      }),
      reply = { body: {} };
    cited.show(reply, 'la prise 99');
    await settle();
    cited.show(reply, 'la prise 99.');
    await settle();
    assert.equal(reads, 1);
    // « Supprimer », then the light bin: it goes.
    menu = takeMenuOf(page, 'c2');
    menu.entry('Supprimer').onclick();
    menu.menu.find('studio-confirm-yes')[0].onclick();
    await settle();
    assert.equal(asked.find(([route]) => route === 'studio/delete')[1].id, 'c2');
    // What the replies read of the project is forgotten with it: the next one that names a take
    // reads the project again, and no longer draws the take deleted.
    cited.show(reply, 'la prise 99.');
    await settle();
    assert.equal(reads, 2);

    // « Animer »: (0.6.256, lot 4) the picture goes to the start (« Début ») of the first video model that takes one,
    // in place of the one there: never to its references any more (the video did not start from it).
    const start = () => body.find('studio-slot').find(tile => tile.dataset.slot === 'start_image-0')?.children[0]?.children[0]?.src ?? null,
      subjects = () => body.find('studio-slot').filter(tile => tile.dataset.slot?.startsWith('reference-') && tile.className.includes('is-filled')).length;
    mode('image');
    takeMenuOf(page, 'p2').entry('Animer').onclick();
    assert.equal(body.dataset.mode, 'video');
    assert.deepEqual([start(), subjects()], ['/p2.png', 0]);
    mode('image');
    takeMenuOf(page, 'p2').entry('Animer').onclick();
    assert.deepEqual([start(), subjects()], ['/p2.png', 0], 'there already: the same');
    mode('image');
    takeMenuOf(page, 'p1').entry('Animer').onclick();
    assert.deepEqual([start(), subjects()], ['/p1.png', 0], 'in place of the one there');
    // An image's menu keeps « Modifier » (a model of images takes one to start from); (0.6.600, his choice 13 of 04/12)
    // « Changer la caméra » of an image too, greyed with why without Qwen Image Edit.
    mode('image');
    const words = takeMenuOf(page, 'p2');
    // (0.6.690, maquette « Distribution », D4) En tête : « En faire un personnage », « En faire un lieu ».
    assert.deepEqual(words.words(), ['En faire un personnage', 'En faire un lieu', 'Animer', 'Changer la caméra', 'Modifier', 'Ouvrir', 'Supprimer']);
    assert.equal(words.entry('Changer la caméra').attributes['aria-disabled'], 'true');
  } finally {
    restore();
  }
});

// (0.6.194, audit of 21/11) The gestures of the menus of the Studio, as those of the other menus.
const menuImage = {
  id: 'i',
  name: 'Image',
  styled: true,
  limits: sizes,
  size: { width: 1024, height: 1024 },
  settings: [],
  seeded: true,
  roles: { source: { count: 1, media: ['image'] } },
};

test('the menu of a take closes on a press beside it, at Tab and at Échap, the focus back on its take (0.6.194)', async () => {
  // (A6: its focus gone, or never in it, the menu of a right click stayed open whatever was clicked; only
  // Échap closed it, with its focus still in it.) (0.6.600) The menu of a take of the Prises, as the Sortie's was.
  const page = await studioPage(
    { create_image: [menuImage] },
    {},
    {
      runs: [
        {
          id: 'p1',
          prompt: 'un phare',
          outputs: [{ originalUrl: '/p1.png' }],
          parameters: { width: 1024, height: 1024 },
        },
      ],
    },
  );
  const { restore, pagePointers } = page;
  try {
    const press = target => pagePointers.forEach(listener => listener({ target }));
    let { tile, menu } = takeMenuOf(page, 'p1');
    const [entry] = menu.find('glass-menu-item');
    menu.contains = node => node === entry;
    // A press in it (one of its actions): it stays.
    press(entry);
    assert.equal(menu.hidden, false);
    // Beside it, anywhere on the page: closed at once where it is (the click goes to what was pressed).
    press({});
    assert.equal(menu.hidden, true);
    // The focus gone to another control (Tab): closed, the focus left where it went.
    ({ menu } = takeMenuOf(page, 'p1'));
    menu.onkeydown({ key: 'Tab', preventDefault() {} });
    assert.equal(menu.hidden, true);
    // Échap: closed, the focus back on its take.
    let focused = 0;
    ({ tile, menu } = takeMenuOf(page, 'p1'));
    // (0.6.841) On the button of its picture: its tile is no button any more.
    pictureOf(tile).focus = () => focused++;
    menu.onkeydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
    assert.deepEqual([menu.hidden, focused], [true, 1]);
  } finally {
    restore();
  }
});

// (0.6.600) « ··· » of the formats is gone: the format is one of our lists under the screen (select.studio-bar-format),
// which closes with Échap as every list does (glass-menu.mjs, tests/glass-menu.mjs).

// (0.6.600) The captions of the Sortie (« ↳ SUITE », « ↳ INTERPOLÉE », « ↳ AGRANDIE », their lengths, « suite de la
// prise 23 » to a screen reader) are gone with it: a tile of the Prises says three things and nothing else, its
// picture, « Prise n » and the icon of its kind (his rule of 04/12, public/montage.mjs).

test('(0.6.198) a take is said « Prise n », as its badge shows it; « Ouvrir » and « Animer » say what the bar of a take says', async () => {
  // (Vérification du 21/11, B1, B3, B4) Its badge said « PRISE 4 », its bubble and its name « Clip #4 », its
  // place in the Sortie; its menu « Détails » for the page « Ouvrir » opens everywhere else; « Animer · en faire
  // une vidéo » beside « Animer : une vidéo qui part de cette prise » on the bar of the screen. (0.6.600) Its tile in
  // the Prises, its menu there.
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    video = { id: 'v', name: 'Clip', roles: { start_image: { count: 1, media: ['image'] } }, limits: sizes, size: { width: 768, height: 448 }, settings: [] },
    runs = [
      {
        id: 'c2',
        mediaType: 'video',
        prompt: 'la suite',
        parameters: { frames: 121, fps: 24, references: [{ role: 'source_video', output_id: 'c1' }] },
        outputs: [{ originalUrl: '/c2.mp4', take: 9 }],
      },
      { id: 'p1', prompt: 'un phare', parameters: { width: 1024, height: 1024 }, outputs: [{ originalUrl: '/p1.png', thumbUrl: '/p1.jpg', take: 8 }] },
      { id: 'c1', mediaType: 'video', prompt: 'un renard qui court', outputs: [{ originalUrl: '/c1.mp4', take: 4 }] },
    ];
  const opened = [];
  const page = await studioPage(
    { create_image: [image], create_video: [video] },
    {},
    { runs, viewOutput: record => opened.push(record.id) },
  );
  const { restore } = page;
  try {
    assert.deepEqual(
      ['c1', 'c2', 'p1'].map(id => pictureOf(priseOf(page, id)).attributes['aria-label']),
      ['Prise 4, vidéo', 'Prise 9, vidéo', 'Prise 8, image'],
    );
    // Its menu: « Ouvrir », with the words of the bar of a take, opens its page.
    const { menu, entry } = takeMenuOf(page, 'p1'),
      entries = menu.find('glass-menu-item');
    assert.equal(menu.attributes['aria-label'], 'Actions · Prise 8');
    assert.deepEqual(
      entries.map(item => [item.children[0].textContent, item.dataset.tip]),
      [
        // (0.6.690, D4) La Distribution du projet, en tête du menu d'une image.
        ['En faire un personnage', 'Dans la distribution du projet : son nom, écrit dans le texte d’une prise à créer, y joint cette image'],
        ['En faire un lieu', 'Dans la distribution du projet : son nom, écrit dans le texte d’une prise à créer, y joint cette image'],
        ['Animer', 'Animer : une vidéo qui part de cette prise'],
        // (0.6.600, his choice 13 of 04/12) Greyed without a model that turns the view of an image here.
        ['Changer la caméra', 'Aucun modèle ne sait changer l’angle d’une image ici : il faut Qwen Image Edit.'],
        ['Ouvrir', 'Ouvrir : l’original, ses paramètres, Télécharger'],
        ['Supprimer', 'Supprimer (la prise va 30 jours dans la corbeille)'],
      ],
    );
    // Their bubbles beside the menu (help-tips.mjs): above its line, that of « Ouvrir » covered the line before.
    assert.deepEqual(entries.map(item => item.dataset.tipSide), ['left', 'left', 'left', 'left', 'left', 'left']);
    entry('Ouvrir').onclick();
    assert.deepEqual(opened, ['p1']);
    // Its question: « Supprimer la prise 4 ? ».
    const clip = takeMenuOf(page, 'c1');
    assert.equal(clip.menu.attributes['aria-label'], 'Actions · Prise 4');
    clip.entry('Supprimer').onclick();
    assert.equal(clip.menu.find('studio-confirm-text')[0].textContent, 'Supprimer la prise 4 ?');
  } finally {
    restore();
  }
});

test('(0.6.198) the Studio says « modèle » where it said « workflow »: a seed of the model, its LoRA always on, no model of sound', async () => {
  // (Vérification du 21/11, A8) « Seed : … ou vide pour celle du workflow. », « LoRA du workflow », « Force fixée
  // dans Workflows », « Aucun workflow de son prêt ».
  const krea = {
    id: 'k',
    name: 'Krea 2',
    family: 'krea2',
    seedFixed: 7,
    roles: {},
    limits: sizes,
    direct: true,
    size: { width: 1024, height: 1024 },
    settings: [],
    loras: [
      { id: 'grain', name: 'film_grain', description: 'Grain de film', assistant: true, on: false, strength: { min: 0, max: 1.5, default: 0.8 } },
      { id: 'net', name: 'net', description: '', assistant: false, on: true, strength: { value: 1 } },
    ],
  };
  const page = await studioPage({ create_image: [krea] }, { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }) });
  const { body, restore } = page;
  try {
    // Its LoRA always on: its padlock and its strength say where they are set.
    const net = body.find('studio-lora-row')[1],
      [lock] = net.find('studio-lora-lock');
    assert.deepEqual(
      [lock.attributes['aria-label'], lock.title, net.find('studio-bar-value')[0].title],
      ['LoRA du modèle', 'LoRA du modèle : réglé dans Paramètres › Modèles', 'Force fixée dans Paramètres › Modèles'],
    );
    // A seed the model fixes: what to type instead of a wrong one.
    body.find('studio-more-pill')[0].onclick();
    const seed = body.find('studio-seed')[0].children[1];
    seed.value = '-3';
    seed.oninput();
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    // (0.6.474) The line under the screen, above the buttons, is there before anything is said in it: its place kept
    // (moodix.css), so that « Générer » does not go up under the pointer when a failure comes. (0.6.600) Above the bar
    // under the screen.
    const under = () => body.find('studio-under'),
      order = () => body.find('is-preview')[0].children[0].children.map(child => child.className.split(' ')[0]);
    assert.equal(under().length, 1);
    assert.deepEqual(under()[0].children, []);
    assert.deepEqual(order().slice(-3), ['studio-under', 'player-line', 'studio-screen-bar']);
    await body.find('studio-go')[0].onclick();
    assert.equal(body.find('studio-error')[0]?.textContent, 'Seed : un entier positif, ou vide pour celle du modèle.');
    assert.equal(under().length, 1);
    assert.deepEqual(
      under()[0].children.map(line => line.className),
      ['studio-error'],
      'said in that line, not under it',
    );
    // Cut at the width of the window (moodix.css), whole in its bubble as the pointer comes on it; whole, none.
    const [said] = under()[0].children;
    Object.assign(said, { scrollWidth: 900, clientWidth: 400 });
    said.listeners.pointerover();
    assert.equal(said.dataset.tip, 'Seed : un entier positif, ou vide pour celle du modèle.');
    said.scrollWidth = 400;
    said.listeners.pointerover();
    assert.equal(said.dataset.tip, undefined);
    // Son, without a model of sound: (0.6.474) where they are downloaded, Paramètres › Modèles, not a folder.
    page.mode('audio');
    assert.equal(
      body.find('asset-empty')[0]?.textContent,
      'Aucun modèle de son prêt : téléchargez les modèles de musique et de bruitages dans Paramètres › Modèles.',
    );
  } finally {
    restore();
  }
});

test('(0.6.147) « Supprimer » asks with the number of the take and the montages that use it; a take of a conversation left goes, its Studio as left', async () => {
  const krea = { id: 'k', name: 'Krea 2', seeded: true, roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    made = (id, conversationId, prompt, take, more = {}) => ({
      id,
      conversationId,
      workflowId: 'k',
      mediaType: 'image',
      prompt,
      parameters: { width: 1024, height: 1024 },
      outputs: [{ originalUrl: `/${id}.png`, thumbUrl: `/${id}.jpg`, take }],
      ...more,
    }),
    // The newest first; take 6 was deleted: the take 7 is the second of the Prises.
    all = [
      made('b2', 'c2', 'une barque', 9),
      made('a3', 'c1', 'un phare la nuit', 7, { montages: ['Le pêcheur'] }),
      made('a2', 'c1', 'un phare au matin', 5),
    ];
  let conversation = 'c1';
  const page = await studioPage({ create_image: [krea] }, {}, { runs: all, conversation: () => conversation, project: () => 'p1' });
  const { studio, asked, restore } = page;
  // (0.6.600) « Supprimer » of the menu of a take of the Prises (the bin of the Sortie before): its question in its
  // place.
  const ask = id => {
    const { menu, entry } = takeMenuOf(page, id);
    entry('Supprimer').onclick();
    return menu.find('studio-item-confirm')[0];
  };
  try {
    let question = ask('a3');
    // Its number, as the Pellicule asks it (« #2 » before: its place in the Sortie); the montage under it.
    // (0.6.198) « la prise 7 », as its badge says it (« #7 » before).
    assert.equal(question.find('studio-confirm-text')[0].textContent, 'Supprimer la prise 7 ?');
    // Too small for the name of the montage: in short, whole under the pointer and to a screen reader.
    assert.equal(question.find('studio-confirm-note')[0].textContent, 'Dans une bobine');
    assert.equal(question.find('studio-confirm-note')[0].title, 'Elle sert dans la bobine « Le pêcheur »');
    assert.equal(question.attributes['aria-label'], 'Supprimer la prise 7 ? Elle sert dans la bobine « Le pêcheur ».');
    assert.equal(
      question.find('studio-confirm-yes')[0].title,
      'Supprimer (la prise va 30 jours dans la corbeille)',
    );
    question.find('studio-confirm-no')[0].onclick();
    // In no montage: no line.
    question = ask('a2');
    assert.equal(question.find('studio-confirm-text')[0].textContent, 'Supprimer la prise 5 ?');
    assert.deepEqual(question.find('studio-confirm-note'), []);
    question.find('studio-confirm-no')[0].onclick();
    assert.equal(asked.filter(([route]) => route === 'studio/delete').length, 0);
    // What the user writes in « c1 » stays there while « c2 » is shown.
    page.prompt().value = 'un phare sous la pluie';
    page.prompt().oninput();
    conversation = 'c2';
    studio.conversationChanged();
    await settle();
    assert.equal(page.prompt().value, 'une barque');
    // The newest take of « c1 » goes from the Pellicule, by the Studio's own deletion.
    all.splice(1, 1);
    assert.equal(await studio.remove(made('a3', 'c1', 'un phare la nuit', 7)), true);
    assert.deepEqual(asked.find(([route]) => route === 'studio/delete')[1], { id: 'a3', conversationId: 'c1' });
    // Back in « c1 »: as it was left, not with the settings of the take before the one deleted.
    conversation = 'c1';
    studio.conversationChanged();
    await settle();
    assert.equal(page.prompt().value, 'un phare sous la pluie');
  } finally {
    restore();
  }
});

test('an image dragged to another slot changes role; a move that would not combine is refused', async () => {
  const video = {
    id: 'v',
    name: 'Clip',
    styled: true,
    limits: sizes,
    size: { width: 768, height: 448 },
    settings: [],
    seeded: true,
    // As MiniMax: a start and an end, or references, never both.
    exclusive: [['start_image', 'end_image'], ['reference']],
    roles: {
      start_image: { count: 1, media: ['image'] },
      end_image: { count: 1, media: ['image'] },
      reference: { count: 2, media: ['image'] },
    },
  };
  const { body, restore, mode } = await studioPage({ create_video: [video] });
  try {
    mode('video');
    const slots = () => body.find('studio-slot'),
      shown = () => slots().map(tile => (tile.className.includes('is-filled') ? tile.children[0].children[0].src : '')),
      event = files => ({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files, setData() {} } }),
      drop = async (index, name) => {
        slots()[index].ondrop(event([{ name }]));
        await new Promise(resolve => setTimeout(resolve, 5));
      },
      drag = (from, to) => {
        slots()[from].children[0].ondragstart(event([]));
        slots()[to].ondrop(event([]));
      };
    assert.equal(slots().length, 3, 'start, end, and one empty reference slot at a time');

    await drop(0, 'a.png');
    assert.deepEqual(shown(), ['/preview/a.png', '', '']);
    // References do not combine with a start image: their slots say so, and still take the move.
    assert.match(slots()[2].className, /is-blocked/);
    drag(0, 2);
    assert.deepEqual(shown(), ['', '', '/preview/a.png', '']);
    assert.doesNotMatch(slots()[2].className, /is-blocked/);
    assert.match(slots()[0].className, /is-blocked/);

    // To the end slot, then a start image beside it: the two swap when one is dropped on the other.
    drag(2, 1);
    await drop(0, 'b.png');
    assert.deepEqual(shown(), ['/preview/b.png', '/preview/a.png', '']);
    drag(0, 1);
    assert.deepEqual(shown(), ['/preview/a.png', '/preview/b.png', '']);

    // A reference beside an end image is what the model cannot take: nothing moves, and it is said.
    drag(0, 2);
    assert.deepEqual(shown(), ['/preview/a.png', '/preview/b.png', '']);
    assert.match(body.find('studio-error')[0].textContent, /ne se combine pas avec : Image de fin/);
  } finally {
    restore();
  }
});

test('(0.6.202) what is given that the model in hand does not take stays on the plateau, greyed, with one line, and does not go', async () => {
  // (Capture 96: an end image and a subject given to LTX 2.5, then Wan 2.2, which takes a start image only. They
  // were gone from the page without a word, kept in the draft.)
  const lengths = { seconds: [121 / 24], standard: 121 / 24 },
    base = { limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true, lengths },
    image = { count: 1, media: ['image'] },
    ltx = { ...base, id: 'l', name: 'LTX 2.5', roles: { start_image: image, end_image: image, reference: { count: 3, media: ['image'] } } },
    wan = { ...base, id: 'w', name: 'Wan 2.2', roles: { start_image: image } },
    // (No model of today takes an end without a start: the line of time is drawn for one all the same.)
    endOnly = { ...base, id: 'e', name: 'Fin seule', roles: { end_image: image } },
    scail = {
      ...base,
      id: 's',
      name: 'SCAIL-2',
      verb: 'replace_character',
      follows: true,
      roles: { source: { count: 1, media: ['video'], many: false }, reference: { count: 1, media: ['image'], many: false } },
    };
  const page = await studioPage(
    { create_video: [ltx, wan, endOnly], replace_character: [scail] },
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
  );
  const { body, asked, notices, restore } = page;
  try {
    page.mode('video');
    const slots = () => body.find('studio-slot'),
      // Each piece: its word, whether it is greyed (the piece and its case).
      pieces = () => body.find('studio-piece').map(piece => [piece.children[1].textContent, /is-off/.test(piece.className), /is-off/.test(piece.children[0].className)]),
      note = () => body.find('studio-plateau-note').map(line => [line.attributes.role, line.children.length, line.children.at(-1).textContent]),
      event = files => ({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files, setData() {} } }),
      drop = async (index, name) => {
        slots()[index].ondrop(event([{ name }]));
        await new Promise(resolve => setTimeout(resolve, 5));
      },
      model = id => {
        const pick = body.find('studio-model-pick')[0];
        pick.value = id;
        pick.onchange();
      },
      sent = async () => {
        await body.find('studio-go')[0].onclick();
        await settle();
        return asked.findLast(([route]) => route === 'tools/action')[1].arguments;
      };
    page.prompt().value = 'Un phare';
    page.prompt().oninput();
    // (The subject first: what is greyed is said in the order of the plateau, not in the order it was given.)
    await drop(2, 'sujet.png');
    await drop(0, 'debut.png');
    await drop(1, 'fin.png');
    // LTX 2.5 takes them all: nothing greyed, no line.
    assert.deepEqual(pieces(), [['Début', false, false], ['Fin', false, false], ['Sujet', false, false], ['Sujet', false, false]]);
    assert.deepEqual(note(), []);

    // Wan 2.2: the end and the subject stay, greyed, and one line says that they will not go.
    model('w');
    assert.deepEqual(pieces(), [['Début', false, false], ['Fin', true, true], ['Sujet', true, true]]);
    assert.deepEqual(note(), [['note', 2, 'L’image de fin et le sujet ne partiront pas avec Wan 2.2.']]);
    // The end at its end of the line of time, the subject after the pieces of the model, in a group of its own.
    assert.deepEqual(body.find('studio-frames')[0].children.map(part => part.className.split(' ')[0]), ['studio-piece', 'studio-span', 'studio-piece']);
    assert.deepEqual(body.find('studio-swap'), [], 'no swap with an end this model does not take');
    assert.deepEqual(body.find('studio-kept').map(row => [row.attributes.role, row.attributes['aria-label'], row.children.length]), [['group', 'Gardées pour un autre modèle', 1]]);
    // Each says why in its tooltip and aloud, and on a click; it has no name for a hand that carries a take (it
    // lights up for none), takes no drop, keeps its picture, its badge and its ×.
    const off = () => slots().slice(1);
    assert.deepEqual(
      off().map(tile => [tile.children[0].title, tile.children[0].attributes['aria-label'], tile.children[0].attributes['aria-disabled'], tile.dataset.media, tile.dataset.name, tile.ondrop, tile.ondragover]),
      [
        ['Image de fin gardée : Wan 2.2 ne la prend pas.', 'Image de fin gardée : Wan 2.2 ne la prend pas.', 'true', undefined, undefined, null, null],
        ['Sujet 1 gardé : Wan 2.2 ne le prend pas.', 'Sujet 1 gardé : Wan 2.2 ne le prend pas.', 'true', undefined, undefined, null, null],
      ],
    );
    assert.deepEqual(off().map(tile => [tile.children[0].children[0].src, tile.find('studio-slot-badge')[0].textContent, tile.find('studio-slot-remove').length]), [
      ['/preview/fin.png', '', 1],
      ['/preview/sujet.png', '@1', 1],
    ]);
    off()[0].children[0].onclick();
    assert.equal(notices.at(-1), 'Image de fin gardée : Wan 2.2 ne la prend pas.');
    // Sent with Wan 2.2: its start image, neither the end nor the subject.
    const withWan = await sent();
    assert.deepEqual([Boolean(withWan.start_image), 'end_image' in withWan, 'reference' in withWan], [true, false, false]);

    // Back to LTX 2.5: nothing greyed, no line, and both go.
    model('l');
    assert.deepEqual(pieces(), [['Début', false, false], ['Fin', false, false], ['Sujet', false, false], ['Sujet', false, false]]);
    assert.deepEqual(note(), []);
    const withLtx = await sent();
    assert.deepEqual([Boolean(withLtx.start_image), Boolean(withLtx.end_image), withLtx.reference?.length], [true, true, 1]);

    // A model with no line of time (a character put in a video): the start, the end after its own pieces; its
    // character is the subject given. One alone: « ne partira pas ».
    model('s');
    assert.deepEqual(pieces(), [['À suivre', false, false], ['Personnage', false, false], ['Début', true, true], ['Fin', true, true]]);
    assert.deepEqual(note(), [['note', 2, 'L’image de début et l’image de fin ne partiront pas avec SCAIL-2.']]);
    // × on a greyed piece takes it away for good; the line follows.
    slots()[2].find('studio-slot-remove')[0].onclick();
    assert.deepEqual(pieces(), [['À suivre', false, false], ['Personnage', false, false], ['Fin', true, true]]);
    assert.deepEqual(note(), [['note', 2, 'L’image de fin ne partira pas avec SCAIL-2.']]);
    // A greyed piece dragged to a case of the model takes that role (the end becomes the start of Wan 2.2).
    model('w');
    assert.deepEqual(pieces(), [['Début', false, false], ['Fin', true, true], ['Sujet', true, true]]);
    slots()[1].children[0].ondragstart(event([]));
    slots()[0].ondrop(event([]));
    assert.deepEqual(pieces(), [['Début', false, false], ['Sujet', true, true]]);
    assert.equal(slots()[0].children[0].children[0].src, '/preview/fin.png');
    assert.deepEqual(note(), [['note', 2, 'Le sujet ne partira pas avec Wan 2.2.']]);
    // More subjects than the model takes: those past its most, « les sujets ».
    model('l');
    await drop(3, 'deux.png');
    model('s');
    assert.deepEqual(pieces(), [['À suivre', false, false], ['Personnage', false, false], ['Début', true, true], ['Sujet', true, true]]);
    assert.equal(slots()[3].children[0].title, 'Sujet 2 gardé : SCAIL-2 ne le prend pas.');
    assert.deepEqual(note(), [['note', 2, 'L’image de début et le sujet ne partiront pas avec SCAIL-2.']]);
    // Two subjects this model does not take: « les sujets ».
    model('w');
    assert.deepEqual(pieces(), [['Début', false, false], ['Sujet', true, true], ['Sujet', true, true]]);
    assert.deepEqual(note(), [['note', 2, 'Les sujets ne partiront pas avec Wan 2.2.']]);
    assert.deepEqual(slots().slice(1).map(tile => tile.find('studio-slot-badge')[0].textContent), ['@1', '@2']);
    // The first dragged to the start, emptied: the one left is « Sujet 1 », no hole is kept before it.
    slots()[0].find('studio-slot-remove')[0].onclick();
    slots()[1].children[0].ondragstart(event([]));
    slots()[0].ondrop(event([]));
    assert.deepEqual(pieces(), [['Début', false, false], ['Sujet', true, true]]);
    assert.deepEqual(
      [slots()[0].children[0].children[0].src, slots()[1].children[0].children[0].src, slots()[1].children[0].title, slots()[1].find('studio-slot-badge')[0].textContent],
      ['/preview/sujet.png', '/preview/deux.png', 'Sujet 1 gardé : Wan 2.2 ne le prend pas.', '@1'],
    );
    // × on a subject kept takes it away for good too: nothing greyed is left, nor the line.
    slots()[1].find('studio-slot-remove')[0].onclick();
    assert.deepEqual(pieces(), [['Début', false, false]]);
    assert.deepEqual(note(), []);
    // A model that takes an end only: the start given keeps its end of the line of time, greyed.
    model('e');
    assert.deepEqual(pieces(), [['Début', true, true], ['Fin', false, false]]);
    assert.deepEqual(body.find('studio-frames')[0].children.map(part => part.className.split(' ')[0]), ['studio-piece', 'studio-span', 'studio-piece']);
    assert.deepEqual(note(), [['note', 2, 'L’image de début ne partira pas avec Fin seule.']]);
    // In the page: greyed, its word too; the line in 13 px.
    const { readFile } = await import('node:fs/promises');
    const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
    const rule = selector => css.slice(css.lastIndexOf('\n' + selector + ' {'), css.indexOf('}', css.lastIndexOf('\n' + selector + ' {')));
    assert.match(rule('#studio-view .studio-piece.is-off .studio-slot-pick'), /opacity: 0\.38;\n  filter: grayscale\(1\);/);
    assert.match(rule('.studio-piece.is-off .studio-piece-word'), /color: var\(--text-4\);/);
    assert.match(rule('.studio-plateau-note'), /font: 400 13px\/1\.4 var\(--font-ui\);/);
  } finally {
    restore();
  }
});

test('(0.6.203) « Ajouter », the last piece of the plateau: its four choices, greyed where the model in hand takes none', async () => {
  // (Captures 93, 94, 100 and 101. Before: nothing said that a video can be followed or that a song has lyrics
  // with another model, and the lyrics had a button of their own under the prompt.) (0.6.600, PlanVideo, his choice
  // 10 of 04/12) Always the same four choices, « Pas pour cette prise » in the bubble of those the model does not take
  // or whose place is taken: no more names of other models under a rule. The lyrics are in the window of the Réglages.
  const image = { count: 1, media: ['image'] },
    shape = { limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true },
    moss = { ...shape, id: 'm', name: 'MOSS Image', family: 'moss', roles: {} },
    krea = { ...shape, id: 'k', name: 'Krea 2', family: 'krea2', roles: { source: { ...image, many: false } } },
    // (One this computer cannot run, listed first.)
    turbo = { ...krea, id: 't', name: 'Krea 2 Turbo', unavailable: 'Krea 2 Turbo demande une carte graphique NVIDIA.' },
    // (One that takes subjects only, listed before LTX 2.5.)
    omni = { ...shape, id: 'o', name: 'MiniMax H3 Omni', family: 'minimax_h3', lengths: { seconds: [121 / 24], standard: 121 / 24 }, roles: { reference: { count: 2, media: ['image'] } } },
    ltx = { ...shape, id: 'l', name: 'LTX 2.5', family: 'ltx25', lengths: { seconds: [121 / 24], standard: 121 / 24 }, roles: { reference: { count: 3, media: ['image'] }, end_image: image, start_image: image } },
    // (As MiniMax H3: a start image or subjects, never both.)
    either = { ...shape, id: 'h', name: 'L’un ou l’autre', lengths: { seconds: [121 / 24], standard: 121 / 24 }, exclusive: [['start_image'], ['reference']], roles: { start_image: image, reference: { count: 2, media: ['image'] } } },
    scail = {
      ...shape,
      id: 's',
      name: 'Wan 2.1 SCAIL-2',
      family: 'wan_scail2',
      verb: 'replace_character',
      follows: true,
      roles: { source: { count: 1, media: ['video'], many: false }, reference: { count: 1, media: ['image'], many: false } },
    },
    sfx = { id: 'x', name: 'Bruitages (MOSS-SoundEffect v2)', family: 'moss_sfx', roles: {}, settings: [] },
    ace = { id: 'a', name: 'Musique (ACE-Step 1.5 XL)', family: 'acestep15', roles: {}, settings: [{ key: 'lyrics', type: 'string', maxLength: 4000 }] };
  const page = await studioPage(
    { create_image: [moss, turbo, krea], create_video: [omni, ltx, either], replace_character: [scail], create_audio: [sfx, ace] },
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => new Promise(() => {}) },
  );
  const { body, studio, pagePointers, pageKeys, restore } = page;
  try {
    const picker = page.page['studio-view'].children.find(child => child.tag === 'input'),
      add = () => body.find('studio-add')[0],
      pick = () => add().children[0],
      menu = () => add().children[2],
      // Each line of the list: greyed or not, its name and what is said of it, its reason; « — » for the rule.
      list = () => menu().children.map(item => (item.className === 'glass-menu-rule' ? '—' : [/is-off/.test(item.className), item.children.map(part => part.textContent).join(' · '), item.dataset.tip ?? ''])),
      choose = name => menu().children.find(item => item.children?.[0]?.textContent === name).onclick(),
      model = id => {
        const chosen = body.find('studio-model-pick')[0];
        chosen.value = id;
        chosen.onchange();
      },
      give = async (name, type = 'image/png') => {
        picker.files = [{ name, type }];
        await picker.onchange();
        await new Promise(resolve => setTimeout(resolve, 5));
      },
      NOT_HERE = 'Pas pour cette prise',
      none = name => [true, name, NOT_HERE];
    // Image, a model that takes nothing: the plateau is « Ajouter » alone, its word for screen readers only.
    assert.deepEqual(body.find('studio-plateau')[0].children.map(row => row.children.map(part => part.className)), [['studio-add']]);
    assert.deepEqual(add().children.map(part => part.className), ['studio-add-pick', 'studio-add-word sr-only', 'glass-menu studio-add-menu']);
    assert.deepEqual(
      [pick().attributes['aria-label'], pick().attributes['aria-haspopup'], pick().attributes['aria-expanded'], pick().disabled, pick().title],
      // (0.6.820) Its « + » alone on the screen: what it adds, in its bubble.
      ['Ajouter', 'menu', 'false', false, 'Ajouter une image, une référence, une vidéo, un personnage ou un lieu'],
    );
    assert.deepEqual([add().children[1].textContent, add().children[1].attributes['aria-hidden']], ['Ajouter', 'true']);
    assert.deepEqual([menu().hidden, menu().attributes.role, menu().attributes['aria-label']], [true, 'menu', 'Ajouter']);
    // The four, greyed: MOSS Image takes none of them (capture 100). (0.6.843, « Pas assez mis en valeur ») Under a
    // rule, « Nouveau personnage » and « Nouveau lieu », whatever the model: the Distribution of the project.
    const CAST = ['—', [false, 'Nouveau personnage', ''], [false, 'Nouveau lieu', '']];
    assert.deepEqual(list(), [
      none('Image de début'),
      none('Image de fin'),
      none('Référence'),
      none('Vidéo d’entrée'),
      ...CAST,
    ]);
    const [greyed] = menu().children;
    assert.deepEqual(
      [greyed.attributes.role, greyed.attributes['aria-disabled'], greyed.dataset.tipSide, greyed.children.length],
      ['menuitem', 'true', 'right', 1],
    );
    // Opened by its case; drawn again meanwhile, still open; a greyed choice does nothing; its case closes it.
    pick().onclick();
    assert.deepEqual([pick().attributes['aria-expanded'], menu().hidden], ['true', false]);
    studio.render();
    assert.deepEqual([add().className, pick().attributes['aria-expanded'], menu().hidden], ['studio-add is-open', 'true', false]);
    choose('Image de début');
    assert.deepEqual([picker.clicks ?? 0, menu().hidden], [0, false]);
    pick().onclick();
    assert.deepEqual([pick().attributes['aria-expanded'], menu().hidden], ['false', true]);
    // A press beside it closes it, Échap too; a press on it leaves it open.
    pick().onclick();
    pagePointers.forEach(listener => listener({ target: { closest: selector => (/studio-add/.test(selector) ? {} : null) } }));
    studio.render();
    assert.equal(menu().hidden, false);
    pagePointers.forEach(listener => listener({ target: { closest: () => null } }));
    studio.render();
    assert.deepEqual([add().className, menu().hidden], ['studio-add', true]);
    pick().onclick();
    let taken = 0;
    pageKeys.forEach(listener => listener({ key: 'Escape', target: {}, preventDefault: () => taken++ }));
    studio.render();
    assert.deepEqual([menu().hidden, taken], [true, 1]);

    // Krea 2: its image to modify is « Image de début », which opens the files of the computer for its case; given,
    // greyed.
    model('k');
    assert.deepEqual(body.find('studio-plateau')[0].children.map(row => row.children.map(part => part.className)), [['studio-pieces studio-sources', 'studio-add']]);
    assert.deepEqual(list(), [
      [false, 'Image de début', ''],
      none('Image de fin'),
      none('Référence'),
      none('Vidéo d’entrée'),
      ...CAST,
    ]);
    pick().onclick();
    choose('Image de début');
    assert.deepEqual([picker.clicks, picker.accept], [1, 'image/png,image/jpeg,image/webp']);
    studio.render();
    assert.equal(menu().hidden, true, 'closed by a choice');
    await give('visage.png');
    assert.match(body.find('studio-slot')[0].className, /is-filled/);
    assert.deepEqual(list()[0], none('Image de début'));

    // Another mode: the list left open is closed.
    pick().onclick();
    page.mode('video');
    assert.equal(menu().hidden, true);
    // Vidéo, LTX 2.5 (capture 94): its start, its end, its subjects as « Référence »; no video to follow.
    model('l');
    assert.deepEqual(list(), [
      [false, 'Image de début', ''],
      [false, 'Image de fin', ''],
      [false, 'Référence', ''],
      none('Vidéo d’entrée'),
      ...CAST,
    ]);
    // « Image de fin » opens the files for the end; « Référence », for the next subject free, until the three are
    // given.
    choose('Image de fin');
    await give('fin.png');
    assert.deepEqual(body.find('studio-slot').map(tile => /is-filled/.test(tile.className)), [false, true, false]);
    for (const name of ['un.png', 'deux.png', 'trois.png']) {
      choose('Référence');
      await give(name);
    }
    assert.deepEqual(body.find('studio-references')[0].find('studio-slot').map(tile => tile.children[0].children[0].src), ['/preview/un.png', '/preview/deux.png', '/preview/trois.png']);
    assert.deepEqual(list().slice(0, 3), [[false, 'Image de début', ''], none('Image de fin'), none('Référence')]);
    assert.deepEqual(body.find('studio-plateau')[0].children.at(-1).children.map(part => part.className), ['studio-pieces studio-references', 'studio-add']);
    // A model whose start image does not combine with the subjects given: greyed; its two subjects are given already.
    model('h');
    assert.deepEqual([list()[0], list()[2]], [none('Image de début'), none('Référence')]);
    // SCAIL-2: its video is « Vidéo d’entrée » (the files of videos), its character a « Référence », given already.
    model('s');
    assert.deepEqual(list(), [
      none('Image de début'),
      none('Image de fin'),
      none('Référence'),
      [false, 'Vidéo d’entrée', ''],
      ...CAST,
    ]);
    choose('Vidéo d’entrée');
    assert.equal(picker.accept, 'video/mp4,video/webm');

    // Son (capture 101): no « Ajouter », a sound has no piece. The lyrics of a model that sings are in the window of
    // its Réglages, always (no button « + Paroles » of their own, nor a choice of « Ajouter » any more).
    page.mode('audio');
    assert.deepEqual(body.find('studio-add'), []);
    // (The field of the lyrics: the one the pointer of Moodix AI aims at, « setting-lyrics ».)
    const under = element => [element, ...(element.children ?? []).flatMap(child => (child?.children ? under(child) : []))],
      lyrics = (root = body) => under(root).filter(element => element.dataset?.ai === 'setting-lyrics').length;
    assert.deepEqual([body.find('studio-lyrics-toggle').length, lyrics()], [0, 0]);
    model('a');
    assert.equal(lyrics(), 1);
    assert.equal(lyrics(body.find('studio-settings-window')[0]), 1);

    // (0.6.466) While a take of the Studio is made: free, the next request is set meanwhile; its list as it was.
    page.mode('video');
    model('l');
    pick().onclick();
    page.prompt().value = 'Un phare';
    page.prompt().oninput();
    void body.find('studio-go')[0].onclick();
    await settle();
    assert.deepEqual([body.find('studio-stop').length, pick().disabled, menu().hidden], [1, false, false]);
    // In the page: its case as the others, its word in 12 px.
    const { readFile } = await import('node:fs/promises');
    const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
    const rule = selector => css.slice(css.lastIndexOf('\n' + selector + ' {'), css.indexOf('}', css.lastIndexOf('\n' + selector + ' {')));
    assert.match(rule('#studio-view .studio-add-pick'), /width: 52px;\n  height: 52px;/);
    assert.match(rule('.studio-add-word'), /font: 400 12px\/1\.2 var\(--font-ui\);/);
    assert.match(rule('.glass-menu.studio-add-menu .glass-menu-item'), /justify-content: space-between;/);
    assert.doesNotMatch(css, /studio-lyrics-toggle/);
  } finally {
    restore();
  }
});

// (0.6.477, B20 to B28) « Boîtes » of MOSS Image: greyed under Krea 2; « Retirer » keeps them.
test('(0.6.477) « Boîtes »: added by « Ajouter », drawn by a gesture, described, sent as their layout', async () => {
  const { LAYOUT_HINT } = await import('../public/layout-editor.mjs');
  const { layoutPrompt, layoutUnread } = await import('../public/layout-boxes.mjs');
  const shape = { limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    moss = { ...shape, id: 'm', name: 'MOSS Image', family: 'moss', layout: true, roles: {} },
    krea = { ...shape, id: 'k', name: 'Krea 2', family: 'krea2', roles: {} };
  const page = await studioPage(
    { create_image: [moss, krea] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: { width: 1024, height: 1024 } } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
  );
  const { body, studio, asked, said, pageKeys, restore } = page;
  // (What a gesture draws meanwhile leaves the frame as the browser takes it away.)
  Object.getPrototypeOf(body).remove = function () {
    this.removed = true;
  };
  try {
    const add = () => body.find('studio-add')[0],
      menu = () => add().children[2],
      // Each line of « Ajouter »: greyed or not, its name and what is said of it, its reason; « — » for the rule.
      words = item => item.children.map(part => part.textContent).join(' · '),
      line = item => [/is-off/.test(item.className), words(item), item.dataset.tip ?? ''],
      list = () => menu().children.map(item => (item.className === 'glass-menu-rule' ? '—' : line(item))),
      model = id => {
        const chosen = body.find('studio-model-pick')[0];
        chosen.value = id;
        chosen.onchange();
      },
      piece = () => body.find('studio-boxes')[0],
      count = () => body.find('studio-boxes-count')[0]?.textContent,
      windows = () => body.find('studio-piece-window').map(found => found.attributes['aria-label']),
      layers = () => body.find('studio-layout').map(found => found.className),
      go = () => body.find('studio-go')[0],
      sent = async () => {
        await go().onclick();
        await settle();
        return asked.findLast(([route]) => route === 'tools/action')[1].arguments;
      };
    // The frame where the boxes are drawn, laid out as a page lays it out: 512 px square, at 100, 50.
    const RECT = { left: 100, top: 50, width: 512, height: 512, right: 612, bottom: 562 },
      canvas = () => {
        const [root] = body.find('studio-layout').filter(found => /is-drawing/.test(found.className));
        return Object.assign(root.children[0], { getBoundingClientRect: () => RECT, querySelector: () => null });
      },
      // A gesture of the hand, in fractions of the frame: pressed, moved, released.
      drag = (from, to) => {
        const frame = canvas(),
          at = ([x, y]) => ({ pointerId: 1, clientX: RECT.left + x * RECT.width, clientY: RECT.top + y * RECT.height });
        frame.onpointerdown({ ...at(from), button: 0, target: { closest: () => null }, preventDefault() {} });
        frame.onpointermove(at([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]));
        frame.onpointermove(at(to));
        frame.onpointerup(at(to));
      };
    // MOSS Image: « Boîtes », (0.6.600, his choice 10 of 04/12) a line of the window of the Réglages, no longer a
    // choice of « Ajouter »; not on the plateau yet, nothing over the frame.
    const boxesRow = () => body.find('studio-settings-window')[0]?.find('studio-boxes-set')[0],
      row = () => {
        const [label, put] = boxesRow().children;
        return [label.textContent, put.children[0]?.textContent, put.disabled, put.title];
      },
      putBoxes = () => {
        body.find('studio-settings-pick')[0].onclick();
        boxesRow().children[1].onclick();
      };
    assert.equal(body.find('studio-model-pick')[0].value, 'm');
    assert.deepEqual(row(), ['Boîtes', 'Ajouter', false, undefined]);
    // (0.6.843) Then, under a rule, « Nouveau personnage » and « Nouveau lieu ».
    assert.deepEqual(list().slice(0, 4).map(([off, name]) => [off, name]), [
      [true, 'Image de début'],
      [true, 'Image de fin'],
      [true, 'Référence'],
      [true, 'Vidéo d’entrée'],
    ]);
    assert.deepEqual(list().slice(4).map(line => (line === '—' ? line : line[1])), ['—', 'Nouveau personnage', 'Nouveau lieu']);
    assert.deepEqual([piece(), layers()], [undefined, []]);
    // Chosen (B20): its piece, its count, its window open; the empty frame says what to do, ready to be drawn in.
    putBoxes();
    assert.deepEqual(
      [piece().className, piece().children[1].textContent, count(), windows()],
      ['studio-piece studio-boxes is-open', 'Boîtes', '0', ['Boîtes']],
    );
    assert.equal(body.find('studio-boxes-window')[0].find('studio-boxes-said')[0].textContent, LAYOUT_HINT);
    assert.deepEqual(
      [body.find('studio-blank-title')[0]?.textContent, body.find('studio-blank-text')[0]?.textContent],
      ['Tracez une boîte.', 'Appuyez, glissez, relâchez.'],
    );
    assert.deepEqual(layers(), ['studio-layout is-drawing is-blank']);
    assert.deepEqual(row(), [
      'Boîtes',
      'déjà posées',
      true,
      'Les boîtes sont déjà posées : cliquez sur leur case pour les changer.',
    ]);
    // Drawn (B21, B22): box 1 where the hand went, its window open beside it; the frame says nothing any more.
    drag([0.25, 0.25], [0.75, 0.5]);
    assert.deepEqual([count(), windows(), body.find('studio-blank-title')], ['1', ['Boîte 1'], []]);
    const place = box => [box.className, ...['left', 'top', 'width', 'height'].map(side => box.style[side])];
    assert.deepEqual(body.find('studio-layout-box').map(place), [
      ['studio-layout-box is-chosen', '25%', '25%', '50%', '25%'],
    ]);
    // A prompt and a box without its description (B24): « Créer » greyed, why in its tooltip; pressed, said.
    page.prompt().value = 'A minimalist travel poster.';
    page.prompt().oninput();
    studio.render();
    assert.deepEqual([go().disabled, go().title, windows()], [true, 'Décrivez la boîte 1 pour créer', ['Boîte 1']]);
    await go().onclick();
    await settle();
    assert.deepEqual(
      [said.at(-1), asked.filter(([route]) => route === 'tools/action').length],
      ['Décrivez la boîte 1 pour créer', 0],
    );
    // Described in its window: « Créer » lit; sent, the prompt is their layout at the size made (lot 2).
    const [field] = body.find('studio-box-window')[0].find('studio-box-field');
    assert.deepEqual(
      [field.children[0].textContent, field.children[1].placeholder],
      ['Description', 'Ce qu’on voit dans cette boîte : la chose, sa matière, ses couleurs'],
    );
    field.children[1].value = 'A red hot-air balloon.';
    field.children[1].oninput();
    studio.render();
    assert.equal(go().disabled, false);
    const balloon = { x: 0.25, y: 0.25, w: 0.5, h: 0.25, label: 'object', caption: 'A red hot-air balloon.' },
      laid = layoutPrompt('A minimalist travel poster.', [balloon], { width: 1024, height: 1024 }),
      withMoss = await sent();
    assert.deepEqual([withMoss.workflow, withMoss.prompt], ['m', laid]);
    assert.deepEqual(JSON.parse(withMoss.prompt).items, [
      { label: 'object', caption: 'A red hot-air balloon.', bbox: [-256, -256, 0, 256] },
    ]);
    // Krea 2 does not read them (B25, B28): the piece greyed, the boxes greyed over the frame, the line under the
    // plateau; its window says why; no line « Boîtes » in its Réglages; sent, the prompt alone.
    model('k');
    assert.match(piece().className, /is-off/);
    assert.deepEqual(body.find('studio-layout-box').map(box => box.className), ['studio-layout-box is-greyed']);
    assert.deepEqual(
      body.find('studio-plateau-note').map(line => line.children.at(-1).textContent),
      [layoutUnread('Krea 2', 1)],
    );
    assert.equal(boxesRow(), undefined);
    piece().children[0].children[0].onclick();
    assert.deepEqual(
      body.find('studio-boxes-window').map(pane => [pane.className, pane.find('studio-boxes-said')[0].textContent]),
      [['glass-menu studio-piece-window studio-boxes-window is-greyed', layoutUnread('Krea 2', 1, { window: true })]],
    );
    pageKeys.forEach(listener => listener({ key: 'Escape', target: {}, preventDefault() {} }));
    studio.render();
    assert.deepEqual(windows(), []);
    const withKrea = await sent();
    assert.deepEqual([withKrea.workflow, withKrea.prompt], ['k', 'A minimalist travel poster.']);
    // Back to MOSS Image, then « Retirer » (its ×, N8): the piece leaves the plateau and the frame, its box kept;
    // the prompt goes alone; its line says the box kept, « Ajouter » puts it back with its words.
    model('m');
    assert.doesNotMatch(piece().className, /is-off/);
    piece().children[0].children[1].onclick();
    assert.deepEqual([piece(), layers(), body.find('studio-plateau-note')], [undefined, [], []]);
    assert.deepEqual(
      [...row(), boxesRow().find('glass-menu-note')[0]?.textContent],
      ['Boîtes', 'Ajouter', false, undefined, '1 boîte gardée'],
    );
    assert.equal((await sent()).prompt, 'A minimalist travel poster.');
    putBoxes();
    assert.deepEqual([count(), windows()], ['1', ['Boîtes']]);
    assert.deepEqual(
      body
        .find('studio-boxes-window')[0]
        .find('studio-boxes-line')
        .map(line => line.children[0].attributes['aria-label']),
      ['Boîte 1 · Objet · A red hot-air balloon.'],
    );
    assert.equal((await sent()).prompt, laid);
  } finally {
    delete Object.getPrototypeOf(body).remove;
    restore();
  }
});

// (0.6.477, B31, N9) Its caption, « Boîtes · 3 », its eye over the picture; the boxes over it while their window
// is open.
test('(0.6.477) a take made with boxes comes back in the Studio with them', async () => {
  const { layoutPrompt } = await import('../public/layout-boxes.mjs');
  const { proposedValues } = await import('../public/studio.mjs');
  const shape = { limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    moss = { ...shape, id: 'm', name: 'MOSS Image', family: 'moss', layout: true, roles: {} },
    title = { label: 'text', caption: 'Large dark-blue uppercase title.', text: 'EXPLORE' },
    poster = [
      { x: 0.25, y: 0.0625, w: 0.5, h: 0.125, ...title },
      { x: 0.3125, y: 0.3125, w: 0.375, h: 0.5, label: 'object', caption: 'A flat blue mountain illustration.' },
      { x: 0.0625, y: 0.625, w: 0.125, h: 0.1875, label: 'character', caption: 'A small hiker with a red backpack.' },
    ],
    prompt = layoutPrompt('A minimalist travel poster.', poster, { width: 1024, height: 1024 }),
    record = {
      id: 'poster',
      conversationId: 'c1',
      workflowId: 'm',
      mediaType: 'image',
      prompt,
      parameters: { seed: 418920355, width: 1024, height: 1024 },
      outputs: [{ originalUrl: '/poster.png', take: 6, width: 1024, height: 1024 }],
    },
    opened = [];
  // A proposal of Moodix AI made with boxes: its caption in the prompt, its boxes on their piece.
  const plan = { prompt, parameters: { width: 1024, height: 1024 } },
    proposed = proposedValues({ tool: 'create_image', plan }, [moss]);
  assert.deepEqual(
    [proposed.prompt, proposed.boxes.map(box => [box.label, box.x, box.y, box.w, box.h])],
    ['A minimalist travel poster.', poster.map(box => [box.label, box.x, box.y, box.w, box.h])],
  );
  const page = await studioPage(
    { create_image: [moss] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: { width: 1024, height: 1024 } } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
    { runs: [record], viewOutput: shown => opened.push(shown.id) },
  );
  const { body, studio, asked, pageKeys, restore } = page;
  const eye = () => body.find('take-eye-button')[0],
    click = { preventDefault() {}, stopPropagation() {} };
  try {
    const piece = () => body.find('studio-boxes')[0],
      layers = () => body.find('studio-layout').map(found => [found.className, Boolean(found.hidden)]),
      windows = () => body.find('studio-piece-window').map(found => found.attributes['aria-label']),
      go = () => body.find('studio-go')[0];
    // Its prompt is its caption, never the JSON; its picture named so; its boxes back on their piece.
    assert.equal(page.prompt().value, 'A minimalist travel poster.');
    assert.equal(body.find('studio-frame-result')[0].alt, 'A minimalist travel poster.');
    assert.deepEqual(
      [body.find('studio-boxes-count')[0].textContent, piece().children[0].children[0].attributes['aria-label']],
      ['3', 'Boîtes · 3'],
    );
    // Over its picture, the eye alone (B31): pressed, the three boxes in thin lines; nothing to draw in.
    assert.deepEqual(layers(), [['studio-layout is-eye', false]]);
    assert.deepEqual(
      [eye().attributes['aria-pressed'], eye().title],
      ['true', 'Ce que le modèle a reçu : les 3 boîtes. Cliquez pour voir l’image seule.'],
    );
    assert.deepEqual(body.find('take-eye-box').map(line => line.hidden), [false, false, false]);
    // A click on the eye: the picture alone, its page not opened; a click on the picture opens it.
    eye().onclick(click);
    assert.deepEqual(
      [eye().attributes['aria-pressed'], body.find('take-eye-box').map(line => line.hidden), opened],
      ['false', [true, true, true], []],
    );
    body.find('studio-frame-result')[0].onclick();
    assert.deepEqual(opened, ['poster']);
    eye().onclick(click);
    // Their window opened by their case (N9): the boxes of the draft over the picture, to change; the eye hidden.
    piece().children[0].children[0].onclick();
    assert.deepEqual(layers(), [['studio-layout is-eye', true], ['studio-layout is-drawing', false]]);
    assert.deepEqual(windows(), ['Boîtes']);
    const shown = body.find('studio-layout-box');
    assert.deepEqual(shown.map(box => box.dataset.index), ['0', '1', '2']);
    // A click on box 2 (pressed and released on it): its window, beside it; Échap closes it in place, the eye back
    // over the picture.
    const [drawing] = body.find('studio-layout').filter(found => /is-drawing/.test(found.className)),
      frame = Object.assign(drawing.children[0], {
        getBoundingClientRect: () => ({ left: 100, top: 50, width: 512, height: 512, right: 612, bottom: 562 }),
        querySelector: () => null,
      }),
      on = { pointerId: 1, clientX: 356, clientY: 306 },
      target = { closest: name => (name === '.studio-layout-box' ? shown[1] : null) };
    frame.onpointerdown({ ...on, button: 0, target, preventDefault() {} });
    frame.onpointerup(on);
    assert.deepEqual(windows(), ['Boîte 2']);
    pageKeys.forEach(listener => listener({ key: 'Escape', target: {}, preventDefault() {} }));
    assert.deepEqual(layers(), [['studio-layout is-eye', false], ['studio-layout is-drawing', true]]);
    studio.render();
    assert.deepEqual([layers(), windows()], [[['studio-layout is-eye', false]], []]);
    // Made again: the same layout goes, at the size of the take.
    assert.equal(go().disabled, false);
    await go().onclick();
    await settle();
    assert.equal(asked.findLast(([route]) => route === 'tools/action')[1].arguments.prompt, prompt);
  } finally {
    // (The eye is pressed for the whole page: as it was for the tests after this one.)
    if (eye()?.attributes['aria-pressed'] === 'false') eye().onclick(click);
    restore();
  }
});

test('(0.6.204) the window of a piece closes at a press beside it, at Échap, with its piece, for the list « Ajouter »; under a proposal its images are those of Moodix AI', async () => {
  const image = { count: 1, media: ['image'] },
    shape = { limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true, lengths: { seconds: [121 / 24], standard: 121 / 24 } },
    ltx = { ...shape, id: 'l', name: 'LTX 2.5', roles: { start_image: image, end_image: image, reference: { count: 3, media: ['image'] } } },
    wan = { ...shape, id: 'w', name: 'Wan 2.2', roles: { start_image: image } },
    still = { id: 'i', name: 'Image', roles: { source: { ...image, many: false } }, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    scail = { ...shape, id: 's', name: 'SCAIL-2', verb: 'replace_character', follows: true, roles: { source: { count: 1, media: ['video'], many: false }, reference: { ...image, many: false } } };
  let page = await studioPage(
    { create_image: [still], create_video: [ltx, wan], replace_character: [scail] },
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => new Promise(() => {}) },
  );
  try {
    const { body, studio, pagePointers, pageKeys } = page;
    page.mode('video');
    const pane = () => body.find('studio-piece-window').map(found => found.attributes['aria-label']),
      open = index => body.find('studio-slot-pick')[index].onclick(),
      model = id => {
        const pick = body.find('studio-model-pick')[0];
        pick.value = id;
        pick.onchange();
      },
      press = target => {
        pagePointers.forEach(listener => listener({ target }));
        // (Closed without drawing the Studio again, a press being a click too: seen once it is drawn.)
        studio.render();
      };
    for (const [index, name] of [[0, 'debut.png'], [1, 'fin.png']]) {
      body.find('studio-slot')[index].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [{ name }], setData() {} } });
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    open(1);
    assert.deepEqual(pane(), ['Image de fin']);
    // A press on its piece (its case, its window) leaves it open; beside it, it closes.
    press({ closest: selector => (selector === '.studio-piece.is-open' ? {} : null) });
    assert.deepEqual(pane(), ['Image de fin']);
    press({ closest: () => null });
    assert.deepEqual(pane(), []);
    // Échap closes it, and is taken: nothing else hears it.
    open(0);
    assert.deepEqual(pane(), ['Image de début']);
    let taken = 0;
    pageKeys.forEach(listener => listener({ key: 'Escape', target: {}, preventDefault: () => taken++ }));
    studio.render();
    assert.deepEqual([pane(), taken], [[], 1]);
    // The list « Ajouter » and a window: one at a time, each closes for the other.
    const add = () => body.find('studio-add')[0];
    open(1);
    add().children[0].onclick();
    studio.render();
    assert.deepEqual([pane(), add().children[2].hidden], [[], false]);
    open(1);
    assert.deepEqual([pane(), add().children[2].hidden], [['Image de fin'], true]);
    // Another model, which does not take its piece: closed, and not open again back with the first.
    model('w');
    assert.deepEqual(pane(), []);
    model('l');
    assert.deepEqual(pane(), []);
    // Another mode: closed.
    open(0);
    page.mode('image');
    page.mode('video');
    assert.deepEqual(pane(), []);
    // « Retirer » on a subject: its window goes with it, it does not pass to the subject that takes its place.
    const drop = async (index, name) => {
      body.find('studio-slot')[index].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [{ name }], setData() {} } });
      await new Promise(resolve => setTimeout(resolve, 5));
    };
    await drop(2, 'un.png');
    await drop(3, 'deux.png');
    open(2);
    assert.deepEqual(pane(), ['Sujet 1']);
    body.find('studio-window-foot')[0].children.find(part => part.children[0]?.textContent === 'Retirer').onclick();
    assert.deepEqual([pane(), body.find('studio-references')[0].find('studio-slot')[0].children[0].children[0].src], [[], '/preview/deux.png']);
    // A piece dragged to another case leaves no window behind: its case given again, none opens by itself.
    body.find('studio-slot')[1].find('studio-slot-remove')[0].onclick();
    open(0);
    assert.deepEqual(pane(), ['Image de début']);
    body.find('studio-slot')[0].children[0].ondragstart({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [], setData() {} } });
    body.find('studio-slot')[1].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [], setData() {} } });
    assert.deepEqual([pane(), body.find('studio-slot').slice(0, 2).map(tile => /is-filled/.test(tile.className))], [[], [false, true]]);
    await drop(0, 'debut.png');
    assert.deepEqual(pane(), []);
    // Another mode where the piece of the same place is given too (the image to modify of Image, the video to
    // follow of Vidéo): the window does not pass from one to the other.
    model('s');
    body.find('studio-slot')[0].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [{ name: 'clip.mp4', type: 'video/mp4' }], setData() {} } });
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.match(body.find('studio-slot')[0].className, /is-filled/);
    page.mode('image');
    await drop(0, 'photo.png');
    open(0);
    assert.deepEqual(pane(), ['Image à modifier']);
    page.mode('video');
    assert.deepEqual([body.find('studio-model-pick')[0].value, pane()], ['s', []]);
    model('l');
    // (0.6.466) While a take of the Studio is made, its window stays: the next request is set meanwhile.
    open(0);
    page.prompt().value = 'Un phare';
    page.prompt().oninput();
    void body.find('studio-go')[0].onclick();
    await settle();
    assert.deepEqual(
      [body.find('studio-stop').length, pane(), body.find('studio-slot-pick')[0].disabled],
      [1, ['Image de début'], false],
    );
    // In the page: 292 px wide, its fields 34 px high, a line of the accent around the case of its piece.
    const { readFile } = await import('node:fs/promises');
    const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
    const rule = selector => css.slice(css.lastIndexOf('\n' + selector + ' {'), css.indexOf('}', css.lastIndexOf('\n' + selector + ' {')));
    assert.match(rule('.glass-menu.studio-piece-window'), /width: 292px;/);
    assert.match(rule("#studio-view .studio-piece-window input[type='text']"), /height: 34px;/);
    assert.match(rule('#studio-view .studio-piece.is-open .studio-slot-pick'), /box-shadow: 0 0 0 1\.5px var\(--accent\);/);
    assert.doesNotMatch(css, /\.studio-who\b/);
  } finally {
    page.restore();
  }
  // Under a proposal of Moodix AI: the window of its image opens, « Changer… » greyed with why, no « Retirer ».
  const { clip, request } = proposalOf();
  request.plan.references = [{ role: 'start_image', roleLabel: 'Image de début', preview: '/debut.jpg' }];
  page = await studioPage({ create_video: [clip] }, {});
  try {
    const answer = page.studio.propose(request, new AbortController().signal);
    await settle();
    assert.equal(page.studio.proposing(), true);
    page.body.find('studio-slot-pick')[0].onclick();
    const foot = page.body.find('studio-window-foot')[0].children;
    assert.deepEqual(
      foot.map(part => [part.className, part.textContent || part.children[0].textContent, part.disabled, part.title]),
      [
        ['studio-window-said', 'Image de début', undefined, undefined],
        ['studio-window-button', 'Changer…', true, 'Les images de cette proposition sont celles de Moodix AI : demandez-lui dans le chat pour en changer.'],
      ],
    );
    page.studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    page.restore();
  }
});

// (0.6.600, PlanVideo) « Ajouter » no longer leaves a continuation: its end, its subjects when its model takes them.
const continuedChoices = page =>
  page.body
    .find('studio-add')[0]
    .children[2].children.filter(item => item.className !== 'glass-menu-rule')
    .map(item => [item.children[0].textContent, /is-off/.test(item.className)])
    // (0.6.843) Without « Nouveau personnage » and « Nouveau lieu », the same whatever the model (tested above).
    .slice(0, 4);
test('(0.6.203) « Ajouter » in a continuation for what its model takes besides its clip; under a proposal of Moodix AI it is greyed, the images are its own', async () => {
  const { tools, runs } = continuing();
  tools.extend_video[0].roles = { ...tools.extend_video[0].roles, end_image: { count: 1, media: ['image'] } };
  let page = await studioPage(tools, {}, { runs });
  try {
    page.mode('video');
    assert.equal(page.body.find('studio-add').length, 1);
    prolonger(page).onclick();
    assert.equal(prolonged(page.body).length, 1);
    assert.deepEqual(continuedChoices(page).slice(0, 3), [
      ['Image de début', true],
      ['Image de fin', false],
      ['Référence', true],
    ]);
  } finally {
    page.restore();
  }
  const { clip, request } = proposalOf();
  page = await studioPage({ create_video: [clip] }, {});
  try {
    const answer = page.studio.propose(request, new AbortController().signal);
    await settle();
    assert.equal(page.studio.proposing(), true);
    const [pick] = page.body.find('studio-add-pick');
    assert.deepEqual([pick.disabled, pick.title], [true, 'Les images de cette proposition sont celles de Moodix AI : demandez-lui dans le chat pour en changer.']);
    page.studio.decline();
    assert.equal(await answer, 'deny');
    const [free] = page.body.find('studio-add-pick');
    assert.deepEqual([free.disabled, free.title], [false, 'Ajouter une image, une référence, une vidéo, un personnage ou un lieu']);
  } finally {
    page.restore();
  }
});

// (0.6.600) In a continuation « Vidéo d’entrée » of « Ajouter » is greyed: the clip continued is its video (a video
// dropped is refused there too: NO_VIDEO).
test('(0.6.600) in a continuation, « Vidéo d’entrée » of « Ajouter » is greyed', async () => {
  const { tools, runs } = continuing();
  const page = await studioPage(tools, {}, { runs });
  try {
    page.mode('video');
    prolonger(page).onclick();
    assert.deepEqual(continuedChoices(page).at(-1), ['Vidéo d’entrée', true]);
  } finally {
    page.restore();
  }
});

test('proposals and continuations keep the unsupported end slot without showing a kept image', async () => {
  const greyed = body => [body.find('studio-plateau-note').length, body.find('studio-piece').filter(piece => /is-off/.test(piece.className)).length];
  const end = body => body.find('studio-slot').find(tile => tile.dataset.slot === 'end_image-0');
  // A proposal whose image has a role its model has not (an end image, for a model that takes a start only): its
  // note says that it does not go, the plateau does not say it a second time.
  const { clip, request } = proposalOf();
  request.plan.references = [{ role: 'end_image', roleLabel: 'Image de fin', preview: '/fin.jpg' }];
  request.notes = ['L’image de fin ne part pas avec Clip.'];
  let page = await studioPage({ create_video: [clip] }, {});
  try {
    const answer = page.studio.propose(request, new AbortController().signal);
    await settle();
    assert.equal(page.studio.proposing(), true);
    assert.deepEqual(page.body.find('studio-proposal-note').map(note => note.textContent), ['L’image de fin ne part pas avec Clip.']);
    assert.deepEqual(greyed(page.body), [0, 1]);
    assert.doesNotMatch(end(page.body).className, /is-filled/);
    assert.equal(end(page.body).find('studio-slot-pick')[0].disabled, true);
    page.studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    page.restore();
  }
  // A continuation: the start image given for a new clip is no part of it, and is not said to stay behind.
  const { tools, runs } = continuing();
  page = await studioPage(tools, {}, { runs });
  try {
    page.mode('video');
    page.body.find('studio-slot')[0].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [{ name: 'debut.png' }], setData() {} } });
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.match(page.body.find('studio-slot')[0].className, /is-filled/);
    prolonger(page).onclick();
    // The clip replaces the start slot, and the unsupported end stays visible.
    assert.deepEqual(greyed(page.body), [0, 1]);
    assert.deepEqual(page.body.find('studio-slot').map(tile => tile.dataset.slot), ['source-0', 'end_image-0']);
    assert.equal(end(page.body).find('studio-slot-pick')[0].disabled, true);
  } finally {
    page.restore();
  }
});

test('the plateau (0.6.201): one block without a title, a word under each piece, start and end on a line of time, subjects numbered without holes', async () => {
  const lengths = { seconds: [121 / 24, 193 / 24, 241 / 24], standard: 121 / 24 },
    video = {
      id: 'v',
      name: 'Clip',
      styled: true,
      limits: sizes,
      size: { width: 768, height: 448 },
      settings: [],
      seeded: true,
      lengths,
      exclusive: [['start_image', 'end_image'], ['reference']],
      roles: {
        start_image: { count: 1, media: ['image'] },
        end_image: { count: 1, media: ['image'] },
        reference: { count: 3, media: ['image'] },
      },
    },
    // A model that takes a start image only.
    other = { ...video, id: 'w', name: 'Autre', exclusive: [], roles: { start_image: { count: 1, media: ['image'] } } };
  const { body, restore, mode } = await studioPage({ create_video: [video, other] });
  try {
    mode('video');
    const slots = () => body.find('studio-slot'),
      picks = () => body.find('studio-slot-pick'),
      shown = () => slots().map(tile => (tile.className.includes('is-filled') ? tile.children[0].children[0].src : '')),
      badges = () => body.find('studio-slot-badge').map(badge => badge.textContent),
      event = files => ({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files, setData() {} } }),
      drop = async (index, name) => {
        slots()[index].ondrop(event([{ name }]));
        await new Promise(resolve => setTimeout(resolve, 5));
      },
      model = id => {
        const pick = body.find('studio-model-pick')[0];
        pick.value = id;
        pick.onchange();
      };
    // (0.6.201, captures 93 and 108) One block, the plateau, where there were two with their titles (« Début et
    // fin », « Sujets »): the start and the end on its first row, the subjects on the next; no « is-flash » yet.
    const plateau = () => body.find('studio-input-block'),
      [frames] = body.find('studio-frames'),
      [references] = body.find('studio-references');
    assert.deepEqual(plateau().map(block => block.className), ['studio-input-block studio-plateau']);
    assert.deepEqual(plateau()[0].children.map(row => row.className), ['studio-plateau-row studio-frames', 'studio-plateau-row']);
    assert.deepEqual(body.find('studio-input-title'), []);
    assert.equal(frames.attributes['aria-label'], 'Début et fin');
    // (0.6.190) « Sujets », no longer « Références »: the case receives a character, an object or a place
    // (#ref and « Références du projet » are files, and keep their name).
    assert.equal(references.attributes['aria-label'], 'Sujets');
    // (0.6.201, his decision of 21/11) A word under each piece, for the eye: its button says its whole name aloud.
    const words = () => body.find('studio-piece').map(piece => piece.children.map(part => part.className.split(' ')[0] + ':' + part.textContent).at(-1));
    assert.deepEqual(words(), ['studio-piece-word:Début', 'studio-piece-word:Fin', 'studio-piece-word:Sujet']);
    assert.deepEqual(body.find('studio-piece-word').map(word => word.attributes['aria-hidden']), ['true', 'true', 'true']);
    assert.deepEqual(body.find('studio-piece').map(piece => /is-empty/.test(piece.className)), [true, true, true]);
    assert.deepEqual(
      picks().map(pick => pick.attributes['aria-label']),
      ['Ajouter l’image de début', 'Ajouter l’image de fin', 'Ajouter le sujet 1'],
    );
    assert.equal(picks()[1].title, 'Image de fin (facultatif) · glisser, coller ou cliquer');
    // (0.6.201) Which subject it is of how many, in the tooltip of the empty case: « n/3 » is gone from the block.
    assert.equal(picks()[2].title, 'Sujet 1 sur 3 : personnage, objet ou décor · glisser, coller ou cliquer');
    assert.deepEqual(body.find('studio-references-count'), []);
    // (0.6.187) What each case is named for the hand that carries a take over it: its short name; « Changer »
    // once it holds something (« Remplacer » was cut in 12 px, longer than its case).
    // (0.6.190) « Sujet 1 », no longer « Réf. 1 ».
    assert.deepEqual(slots().map(tile => tile.dataset.name), ['Début', 'Fin', 'Sujet 1']);
    // Empty, the start and the end show their pictos, a reference « @ ».
    assert.equal(picks()[0].children[0].tag, 'svg');
    assert.equal(picks()[2].children[0].textContent, '@');

    // The length set, on the line, in the colour of the duration bar: the ivory of the room.
    const [time] = body.find('studio-span-time'),
      [line] = body.find('studio-span-line');
    assert.equal(time.textContent, '05.04 S');
    assert.equal(time.style.color, 'rgb(238, 232, 222)');
    // (0.6.861) A video with three lengths: one duration control, the sliding pill — the bar of
    // Réglages is gone. Moved to the longest by its keys: the line follows at once, without
    // drawing the Studio again.
    assert.equal(body.find('studio-bar').filter(item => item.dataset.ai === 'duration').length, 0);
    time.onkeydown({ key: 'End', preventDefault() {} });
    assert.equal(time.textContent, '10.04 S');
    assert.equal(time.style.color, 'rgb(238, 232, 222)');
    assert.equal(line.style.backgroundSize, '100% 100%');

    // A start image: its picto stays, small, in a badge; the former swap button is gone.
    await drop(0, 'a.png');
    assert.equal(slots()[0].find('studio-slot-badge').length, 1);
    assert.equal(picks()[0].attributes['aria-label'], 'Image de début · #ref1 · a.png');
    assert.equal(picks()[0].title, 'Image de début · glissez-la vers un autre emplacement pour changer son rôle');
    assert.deepEqual(slots().map(tile => tile.dataset.name).slice(0, 2), ['Changer', 'Fin']);
    assert.deepEqual(body.find('studio-swap'), []);
    assert.deepEqual(shown(), ['/preview/a.png', '', '']);

    // A piece given is no longer « is-empty » (its word a little lighter then).
    assert.deepEqual(body.find('studio-piece').map(piece => /is-empty/.test(piece.className)), [false, true, true]);
    // Taken back, then subjects one at a time, numbered; the empty case says which one it is of the three.
    slots()[0].find('studio-slot-remove')[0].onclick();
    await drop(2, 'b.png');
    await drop(3, 'c.png');
    assert.deepEqual(badges(), ['@1', '@2']);
    assert.equal(picks()[4].title, 'Sujet 3 sur 3 : personnage, objet ou décor · glisser, coller ou cliquer');
    assert.deepEqual(words().slice(2), ['studio-piece-word:Sujet', 'studio-piece-word:Sujet', 'studio-piece-word:Sujet']);
    assert.match(picks()[2].attributes['aria-label'], /^Sujet 1 · /);
    // (0.6.190) « glissez-le » : the subject, no longer « la » of « la référence ».
    assert.equal(picks()[2].title, 'Sujet 1 · glissez-le vers un autre emplacement pour changer son rôle');
    assert.deepEqual([picks()[4].attributes['aria-label'], slots()[4].dataset.name], ['Ajouter le sujet 3', 'Sujet 3']);
    assert.equal(slots().length, 5, 'start, end, two references and one empty slot');
    // @1 taken back: the next one becomes @1, no hole.
    body.find('studio-references')[0].find('studio-slot-remove')[0].onclick();
    assert.deepEqual(badges(), ['@1']);
    assert.equal(
      body.find('studio-references')[0].find('studio-slot')[0].children[0].children[0].src,
      '/preview/c.png',
    );
    assert.equal(picks()[3].title, 'Sujet 2 sur 3 : personnage, objet ou décor · glisser, coller ou cliquer');

    // Another model: its plateau says so for a moment (a light line); the unsupported end stays greyed.
    model('w');
    assert.equal(plateau().length, 1);
    // (0.6.202) The subject kept, which this model does not take, after its own pieces, and the line that says so.
    assert.deepEqual(
      plateau()[0].children.map(row => [row.className, row.attributes?.['aria-label']]),
      [
        ['studio-plateau-row studio-frames', 'Début et fin'],
        ['studio-plateau-row', undefined],
        ['studio-plateau-note', undefined],
      ],
    );
    assert.match(plateau()[0].className, /is-flash/);
    assert.deepEqual(words(), ['studio-piece-word:Début', 'studio-piece-word:Fin', 'studio-piece-word:Sujet']);
    // (0.6.201) In the page: the word in 12 px under its case; while a take is carried over the cases that take
    // it, the name of each case (« CHANGER », « FIN ») stands in the place of its word, never two words under one.
    const { readFile } = await import('node:fs/promises');
    const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
    // (A rule by the selector that begins its line: « .studio-piece-word » ends other selectors too.)
    const rule = selector => css.slice(css.lastIndexOf('\n' + selector + ' {'), css.indexOf('}', css.lastIndexOf('\n' + selector + ' {')));
    assert.match(rule('.studio-piece-word'), /font: 400 12px\/1\.2 var\(--font-ui\);/);
    assert.match(rule('.studio-piece'), /flex-direction: column;\n  align-items: center;\n  gap: 6px;/);
    assert.match(
      rule("#studio-view .studio-desk[data-carrying='video'] .studio-piece:has(> .studio-slot[data-media='video']:not(.is-blocked)) .studio-piece-word"),
      /visibility: hidden;/,
    );
    assert.doesNotMatch(css, /studio-input-title|studio-references-count/);
    assert.deepEqual(body.find('studio-swap'), []);
    assert.equal(body.find('studio-span-time')[0].textContent, '10.04 S');
    // Back: the reference kept comes back with it.
    model('v');
    assert.deepEqual(badges(), ['@1']);
  } finally {
    restore();
  }
});

test('the screen: its format and length at the top left, no « i » (a click in the Sortie shows the details)', async () => {
  const video = {
      id: 'v',
      name: 'Clip',
      styled: true,
      limits: sizes,
      size: { width: 768, height: 448 },
      settings: [],
      seeded: true,
      stages: true,
      lengths: { seconds: [121 / 24, 193 / 24], standard: 121 / 24 },
      roles: {},
      loras: [{ id: 'grain', name: 'Grain', assistant: false, on: true, strength: { value: 0.8 } }],
    },
    image = {
      id: 'i',
      name: 'Image',
      styled: true,
      limits: sizes,
      size: { width: 1024, height: 1024 },
      settings: [],
      seeded: true,
      roles: {},
    },
    sound = {
      id: 's',
      name: 'Bruitages',
      roles: {},
      settings: [{ key: 'seconds', type: 'number', min: 1, max: 30, default: 10 }],
    },
    clip = {
      id: 'c',
      mediaType: 'video',
      prompt: 'un renard',
      workflowId: 'v',
      workflowName: 'Clip',
      parameters: {
        width: 512,
        height: 288,
        frames: 124,
        fps: 24,
        stage: 'draft',
        loras: [{ id: 'grain', strength: 0.8 }],
        styles: [{ name: 'sub\\light.safetensors', strength: 1 }],
      },
      outputs: [{ originalUrl: '/clip.mp4' }],
    };
  const { studio, body, restore, mode } = await studioPage(
    { create_image: [image], create_video: [video], create_audio: [sound] },
    {},
    { runs: [clip] },
  );
  try {
    const readout = () => body.find('studio-readout')[0].textContent;
    // The Studio opened on the mode of the last take, a clip (16/11). An image: its format; a sound:
    // its length; a clip: both (« BROUILLON » is in Détails now).
    assert.equal(body.dataset.mode, 'video');
    mode('image');
    assert.equal(readout(), '1:1');
    mode('audio');
    assert.equal(readout(), '10.00 S');
    mode('video');
    assert.equal(readout(), '16:9 - 05.04 S');
    // No « i » on the screen, nothing it opened.
    studio.show(clip);
    assert.deepEqual(body.find('studio-details-go'), []);
    assert.deepEqual(body.find('studio-details'), []);
  } finally {
    restore();
  }
});

test('the floppy disk keeps the settings of the model, given back each time it is chosen; nothing « Fixe » is kept', async () => {
  const lengths = { seconds: [121 / 24, 193 / 24, 241 / 24], standard: 121 / 24 },
    free = {
      id: 'h',
      name: 'H3',
      styled: true,
      direct: true,
      seeded: true,
      limits: sizes,
      size: { width: 768, height: 448 },
      settings: [],
      lengths,
      roles: {},
      loras: [
        { id: 'msr', name: 'MSR', assistant: true, on: false, strength: { min: 0, max: 2, default: 1 } },
        { id: 'net', name: 'Net', assistant: false, on: true, strength: { value: 0.7 } },
      ],
    },
    // Length, size and seed fixed in Workflows: no bar, no seed, nothing of them kept.
    fixed = {
      id: 'f',
      name: 'Fixe',
      styled: true,
      direct: false,
      seeded: false,
      limits: sizes,
      size: { width: 768, height: 448 },
      settings: [],
      roles: {},
    };
  const posted = [];
  const { body, restore, mode } = await studioPage(
    { create_video: [free, fixed] },
    {
      'studio/preset': request => {
        posted.push(request);
        return { workflow: request.workflow, preset: { ...request.preset, savedAt: 'maintenant' } };
      },
    },
  );
  try {
    mode('video');
    const disk = () => body.find('studio-save')[0],
      // (0.6.861) The duration of a video with three lengths: the sliding pill, no bar of Réglages.
      duration = () => body.find('studio-span-time')[0],
      model = id => {
        const pick = body.find('studio-model-pick')[0];
        pick.value = id;
        pick.onchange();
      };
    // In the Modèle block, its name for screen readers and in its tooltip; quiet at first. (0.6.600) At the top of the
    // window of the Réglages.
    assert.equal(body.find('studio-settings-window')[0].find('studio-settings-top')[0].find('studio-save').length, 1);
    assert.equal(disk().dataset.state, 'still');
    assert.match(disk().attributes['aria-label'], /^Enregistrer ces réglages pour H3/);
    // A setting moved: a light pill. (0.6.861) The duration moves by the keys of the pill.
    duration().onkeydown({ key: 'ArrowRight', preventDefault() {} });
    assert.equal(disk().dataset.state, 'changed');
    // A seed and the LoRA left to the assistant, then saved: what is free, nothing else.
    body.find('studio-more-pill')[0].onclick();
    const seed = body.find('studio-seed')[0].children[1];
    seed.value = '42';
    seed.oninput();
    body.find('studio-lora-switch')[0].checked = true;
    body.find('studio-lora-switch')[0].onchange();
    await disk().onclick();
    await settle();
    const [first] = posted;
    assert.equal(first.workflow, 'h');
    assert.equal(first.preset.length, 193 / 24);
    assert.equal(first.preset.seed, '42');
    assert.equal(first.preset.format, '16:9');
    assert.deepEqual(first.preset.styles, []);
    assert.deepEqual(first.preset.loras, { msr: { on: true, strength: 1 } }, 'the LoRA fixed in Workflows is not kept');
    // Just saved: the check.
    assert.equal(disk().dataset.state, 'saved');
    assert.match(disk().attributes['aria-label'], /^Réglages enregistrés pour H3/);

    // Changed again, then another model: its own, nothing saved for it yet. (0.6.861) By the keys.
    duration().onkeydown({ key: 'End', preventDefault() {} });
    model('f');
    assert.equal(disk().dataset.state, 'still');
    await disk().onclick();
    await settle();
    assert.deepEqual(Object.keys(posted[1].preset), ['styles'], 'length, size and seed fixed: none of them kept');
    // Back to H3: its saved settings come back. (0.6.861) The length of the pill, its raw value.
    model('h');
    assert.equal(duration().attributes['aria-valuenow'], String(193 / 24));
    assert.equal(duration().attributes['aria-valuetext'], '08.04 S');
    assert.equal(body.find('studio-seed')[0].children[1].value, '42');
    assert.equal(body.find('studio-lora-switch')[0].checked, true);
    assert.equal(disk().dataset.state, 'still');
  } finally {
    restore();
  }
});

test('the settings saved for a model come back the first time the Studio shows it', async () => {
  const video = {
    id: 'h',
    name: 'H3',
    styled: true,
    direct: true,
    seeded: true,
    limits: sizes,
    size: { width: 768, height: 448 },
    settings: [],
    lengths: { seconds: [121 / 24, 193 / 24, 241 / 24], standard: 121 / 24 },
    roles: {},
  };
  const { body, restore, mode } = await studioPage(
    { create_video: [video] },
    {},
    {
      presets: {
        h: { length: 241 / 24, seed: '7', styles: [{ name: 'b.safetensors', strength: 0.5 }], savedAt: 'hier' },
      },
    },
  );
  try {
    mode('video');
    // (0.6.861) The duration of a video with three lengths: the sliding pill, no bar of Réglages.
    const duration = body.find('studio-span-time')[0];
    assert.equal(duration.attributes['aria-valuetext'], '10.04 S');
    assert.equal(body.find('studio-seed')[0].children[1].value, '7');
    assert.equal(body.find('studio-lora-row').length, 1);
  } finally {
    restore();
  }
});

test('a model this computer cannot run is greyed in the list with its reason, and never generates', async () => {
  const reason = 'Krea2 demande une carte graphique NVIDIA : son pilote n’en voit aucune sur cet ordinateur.';
  const model = (id, more = {}) => ({
    id,
    name: id,
    roles: {},
    limits: sizes,
    direct: true,
    size: { width: 1024, height: 1024 },
    settings: [],
    seeded: true,
    ...more,
  });
  const routes = { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }) };
  const started = asked => asked.filter(([route]) => route === 'tools/action').length;
  // Another model can run: it is the one in hand, the other is greyed in the list, its reason in its bubble.
  // (0.6.200) Nothing under the list: the model chosen can run (check of 21/11, overload, problem 8).
  let studio = await studioPage({ create_image: [model('moss'), model('krea', { unavailable: reason })] }, routes);
  try {
    const [usable, greyed] = studio.body.find('studio-model-pick')[0].children;
    assert.equal(usable.disabled, undefined);
    assert.deepEqual([greyed.disabled, greyed.title], [true, reason]);
    assert.deepEqual(studio.body.find('studio-model-note'), []);
    // « Générer » waits for a prompt only (55), not for the model greyed in the list.
    assert.deepEqual(
      [studio.body.find('studio-go')[0].disabled, studio.body.find('studio-go')[0].title],
      [true, 'Décrivez d’abord votre image.'],
    );
    studio.prompt().value = 'un phare';
    studio.prompt().oninput();
    studio.studio.render();
    assert.equal(studio.body.find('studio-go')[0].disabled, false);
  } finally {
    studio.restore();
  }
  // No other model: it is shown all the same, « Générer » greyed and saying why.
  studio = await studioPage({ create_image: [model('krea', { unavailable: reason })] }, routes);
  try {
    const go = studio.body.find('studio-go')[0];
    assert.deepEqual([go.disabled, go.title], [true, reason]);
    assert.equal(studio.body.find('studio-model-note')[0].textContent, reason);
    // Asked all the same (Ctrl + Entrée, or the button reached otherwise): nothing starts, and
    // the reason is said.
    studio.prompt().value = 'un phare';
    studio.prompt().oninput();
    studio.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    await settle();
    await go.onclick();
    await settle();
    assert.equal(started(studio.asked), 0);
    // (0.6.253) In the bubble of « Générer » greyed, at once, as generer-maquette.md has it (a notice before).
    assert.equal(studio.said.at(-1), reason);
  } finally {
    studio.restore();
  }
  // (0.6.200) None can run (a computer without an NVIDIA card): under the list, the reason of the one in hand
  // alone, one sentence; the others greyed in the list, each its reason in its bubble. The four were said there.
  const other = 'MOSS Image demande une carte graphique NVIDIA : son pilote n’en voit aucune sur cet ordinateur.';
  studio = await studioPage({ create_image: [model('krea', { unavailable: reason }), model('moss', { unavailable: other })] }, routes);
  try {
    const options = studio.body.find('studio-model-pick')[0].children;
    assert.deepEqual(studio.body.find('studio-model-note').map(note => note.textContent), [reason]);
    assert.deepEqual(options.map(option => [option.disabled, option.title]), [[true, reason], [true, other]]);
  } finally {
    studio.restore();
  }
});

/**
 * (0.6.480) A model not on this computer, as lib/tool-catalog.mjs tells it to the Studio (studio({ offers })): greyed
 * for the router (`unavailable`), what it is for (`does`), and what to download for it (`missing`). `ready`: it is
 * there.
 */
const FREE = { name: 'Apache-2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0', limits: '', restricted: false };
const absentModel = (id, name, { ready = false, bytes = 19e9, license = FREE, ...more } = {}) => ({
  id,
  name,
  roles: {},
  limits: sizes,
  direct: true,
  size: { width: 1024, height: 1024 },
  settings: [],
  seeded: true,
  does: 'Photos, illustrations, retouche d’une image.',
  ...(ready
    ? {}
    : {
        unavailable: `Fichier introuvable pour « Modèle » : ${id}.safetensors.`,
        missing: {
          workflowId: id,
          files: [{ role: 'model', file: id + '.safetensors', size: bytes, license }],
          bytes,
          left: bytes,
          needsToken: false,
          page: '',
        },
      }),
  ...more,
});
/** (0.6.480) Waits for what the page does by itself (a download followed once a second): three seconds at most. */
const untilSeen = async (done, ms = 3000) => {
  for (const end = Date.now() + ms; !done() && Date.now() < end; )
    await new Promise(resolve => setTimeout(resolve, 20));
  return done();
};
const labelOf = control => control?.find('studio-go-label')[0]?.textContent;

test('a model not on this computer: the Studio whole, « Télécharger · 17,7 Go » in the place of « Générer », then « Générer » again, the prompt kept (0.6.480)', async () => {
  const tools = { create_image: [absentModel('krea', 'Krea 2')] };
  let job = null;
  const page = await studioPage(tools, {
    'downloads/start': body => ({ state: 'running', workflowId: body.id, name: 'Krea 2', received: 0, total: 19e9 }),
    downloads: () => ({ job }),
  });
  try {
    const { body, asked, said } = page;
    const started = () => asked.filter(([route]) => route === 'downloads/start' || route === 'tools/action');
    // (Capture of 27/11: one grey sentence.) The Studio whole: its prompt, its screen, its settings and its Sortie.
    // (0.6.600) Its panel of creation (the settings in its window) and its screen.
    assert.equal(body.find('asset-empty').length, 0);
    assert.equal(body.find('studio-prompt-field').length, 1);
    assert.equal(body.find('studio-block').length, 2);
    // The model named in amber, what it is for, then « Pas sur cet ordinateur · 17,7 Go ».
    const [name] = body.find('studio-model-name');
    assert.deepEqual([name.textContent, name.className], ['Krea 2', 'studio-model-name is-absent']);
    const [note] = body.find('studio-absent-note');
    assert.deepEqual(
      [note.textContent, note.children.map(part => [part.className, part.textContent])],
      ['Photos, illustrations, retouche d’une image. ', [['studio-absent-size', 'Pas sur cet ordinateur · 17,7 Go']]],
    );
    // « Télécharger · 17,7 Go » in the glass of « Générer », its licence in its bubble; « × n » gone. (0.6.600)
    // Moodix AI at the top left of the page.
    const [get] = body.find('studio-get');
    assert.deepEqual(
      [labelOf(get), get.title, get.disabled, get.children[0].glyph],
      ['Télécharger · 17,7 Go', 'Licence : Apache-2.0. En téléchargeant, vous l’acceptez.', false, 'download'],
    );
    assert.deepEqual([body.find('studio-go').length, body.find('studio-tries').length], [1, 0]);
    assert.equal(page.page['atelier-agent'].children[0].id, 'agent-open');
    // What it lacks, in amber above the buttons (0.6.474: in the line kept there).
    assert.deepEqual(
      body.find('studio-absent-line').map(line => line.textContent),
      ['Krea 2 n’est pas sur cet ordinateur.'],
    );
    // The prompt is written meanwhile; the keys of « Générer » never download: why, in the bubble.
    page.prompt().value = 'un phare dans la tempête';
    page.prompt().oninput();
    page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    await settle();
    assert.equal(said.at(-1), 'Krea 2 n’est pas sur cet ordinateur : téléchargez-le d’abord.');
    assert.deepEqual(started(), []);
    // Pressed: downloaded (a free licence: nothing to confirm), its bar in the glass, « Arrêter » at its right.
    await body.find('studio-get')[0].onclick();
    await settle();
    assert.deepEqual(started(), [['downloads/start', { id: 'krea' }]]);
    const [bar] = body.find('studio-get');
    assert.deepEqual(
      [bar.attributes.role, labelOf(bar), body.find('studio-stop').length],
      ['progressbar', '0 / 17,7 Go', 1],
    );
    assert.deepEqual(
      body.find('studio-absent-line').map(line => line.textContent),
      ['Krea 2 se télécharge : « Créer » revient à la fin.'],
    );
    // As it goes: its figures in the same button, the Studio not drawn again.
    job = { state: 'running', workflowId: 'krea', name: 'Krea 2', received: 3.4 * 1024 ** 3, total: 19e9 };
    assert.ok(await untilSeen(() => labelOf(bar) === '3,4 / 17,7 Go'), labelOf(bar));
    assert.equal(body.find('studio-get')[0], bar);
    // There: « Générer » again, lit, the prompt as it was written; nothing said in amber any more.
    tools.create_image = [absentModel('krea', 'Krea 2', { ready: true })];
    job = { state: 'done', workflowId: 'krea', name: 'Krea 2', received: 19e9, total: 19e9 };
    assert.ok(await untilSeen(() => body.find('studio-get').length === 0));
    const [go] = body.find('studio-go');
    assert.deepEqual([labelOf(go), go.disabled, page.prompt().value], ['Créer', false, 'un phare dans la tempête']);
    assert.deepEqual([body.find('studio-absent-line').length, body.find('studio-absent-note').length], [0, 0]);
    assert.ok(asked.some(([route]) => route === 'studio'));
  } finally {
    page.restore();
  }
});

test('a model whose source asks for an account: « Télécharger » greyed, where its token goes said under it (0.6.480)', async () => {
  const ltx = absentModel('ltx', 'LTX 2.5', { bytes: 41e9, does: 'Vidéos et prolongations.' });
  Object.assign(ltx.missing, { needsToken: true, page: 'https://huggingface.co/Lightricks/LTX-2' });
  const page = await studioPage(
    { create_video: [ltx] },
    { 'downloads/start': () => assert.fail('nothing is downloaded') },
  );
  try {
    page.mode('video');
    // (0.6.479) Where the token is made, as the Bobine and the card of the chat say it.
    const whole =
      'LTX 2.5 demande un compte Hugging Face : acceptez sa licence sur https://huggingface.co/Lightricks/LTX-2 ' +
      'avec ce compte, créez un jeton de lecture sur huggingface.co/settings/tokens, ' +
      'puis enregistrez votre jeton dans Paramètres › Cloud › Hugging Face.';
    const [get] = page.body.find('studio-get');
    assert.deepEqual([labelOf(get), get.disabled, get.title], ['Télécharger · 38,2 Go', true, whole]);
    const [line] = page.body.find('studio-absent-line');
    assert.deepEqual(
      [line.textContent, line.title],
      ['LTX 2.5 demande un compte Hugging Face : Paramètres › Cloud › Hugging Face.', whole],
    );
    // Pressed all the same: why, in its bubble; nothing is downloaded.
    await get.onclick();
    await settle();
    assert.equal(page.said.at(-1), whole);
    assert.equal(page.asked.filter(([route]) => route.startsWith('downloads')).length, 0);
  } finally {
    page.restore();
  }
});

test('a licence with conditions is read on the screen before anything is downloaded, refused or accepted (0.6.480)', async () => {
  const license = {
    name: 'Krea 2 Community License',
    url: 'https://example.invalid/krea-2-licence',
    limits: 'Usage commercial réservé aux structures de moins d’un million de dollars de revenus.',
    restricted: true,
  };
  let job = null;
  const page = await studioPage(
    { create_image: [absentModel('krea', 'Krea 2', { license })] },
    {
      'downloads/start': body => ({ state: 'running', workflowId: body.id, received: 0, total: 19e9 }),
      downloads: () => ({ job }),
    },
  );
  try {
    const { body, asked } = page;
    const starts = () => asked.filter(([route]) => route === 'downloads/start');
    assert.equal(
      body.find('studio-get')[0].title,
      'Licence : Krea 2 Community License (à conditions). En téléchargeant, vous l’acceptez.',
    );
    await body.find('studio-get')[0].onclick();
    await settle();
    // Nothing downloaded: its licence on the screen, « J’ai lu, télécharger » in the place of « Télécharger ».
    assert.deepEqual(starts(), []);
    const [pane] = body.find('studio-license-pane');
    assert.deepEqual(
      [pane.find('license-name')[0].textContent, pane.find('license-limits')[0].textContent],
      [license.name, license.limits],
    );
    assert.equal(labelOf(body.find('studio-get')[0]), 'J’ai lu, télécharger · 17,7 Go');
    // The line above the buttons stays: nothing moves under the pointer.
    assert.deepEqual(
      body.find('studio-absent-line').map(line => line.textContent),
      ['Krea 2 n’est pas sur cet ordinateur.'],
    );
    // Refused: as it was, nothing downloaded.
    pane.find('studio-decline')[0].onclick();
    assert.deepEqual(
      [body.find('studio-license-pane').length, labelOf(body.find('studio-get')[0])],
      [0, 'Télécharger · 17,7 Go'],
    );
    assert.deepEqual(starts(), []);
    // Read and accepted: downloaded, the licence said accepted to the server.
    await body.find('studio-get')[0].onclick();
    await settle();
    await body.find('studio-get')[0].onclick();
    await settle();
    assert.deepEqual(starts(), [['downloads/start', { id: 'krea', accepted: true }]]);
    assert.equal(body.find('studio-license-pane').length, 0);
    // Stopped (« Arrêter »): « Télécharger » again, what is left of it read again with the tools.
    body.find('studio-stop')[0].onclick();
    job = { state: 'cancelled', workflowId: 'krea' };
    assert.ok(await untilSeen(() => body.find('studio-stop').length === 0));
    assert.ok(asked.some(([route]) => route === 'downloads/cancel'));
    assert.equal(labelOf(body.find('studio-get')[0]), 'Télécharger · 17,7 Go');
  } finally {
    page.restore();
  }
});

test('a ready model stays the one in hand; one not on this computer is chosen by hand, and waits for another download (0.6.480)', async () => {
  let job = null;
  const page = await studioPage(
    { create_image: [absentModel('moss', 'MOSS Image', { ready: true }), absentModel('krea', 'Krea 2')] },
    { downloads: () => ({ job }) },
  );
  try {
    const { body } = page;
    // The ready one in hand, « Générer »; the other in the list, never greyed there, its name alone on the face.
    assert.equal(body.find('studio-get').length, 0);
    const pick = body.find('studio-model-pick')[0];
    assert.equal(pick.className, 'studio-model-pick');
    assert.deepEqual(
      pick.children.map(option => [option.textContent, option.disabled, option.title, option.dataset.face]),
      [
        ['MOSS Image', undefined, undefined, undefined],
        ['Krea 2 · pas sur cet ordinateur', undefined, '17,7 Go à télécharger', 'Krea 2'],
      ],
    );
    // Chosen: in hand, in amber, « Télécharger » in the place of « Générer », and it stays so drawn again.
    pick.value = 'krea';
    pick.onchange();
    page.studio.render();
    assert.deepEqual(
      [body.find('studio-model-pick')[0].value, body.find('studio-model-pick')[0].className],
      ['krea', 'studio-model-pick is-absent'],
    );
    assert.equal(labelOf(body.find('studio-get')[0]), 'Télécharger · 17,7 Go');
    // Another model downloads (from Paramètres › Modèles): « Télécharger » greyed, and why, until its end.
    job = { state: 'running', workflowId: 'other', name: 'MiniMax H3 Omni', received: 1, total: 2 };
    page.studio.invalidate({ tools: true });
    await page.studio.prefetch();
    page.studio.render();
    assert.ok(await untilSeen(() => body.find('studio-get')[0]?.disabled === true));
    const waiting = 'MiniMax H3 Omni se télécharge : attendez sa fin.';
    assert.equal(body.find('studio-get')[0].title, waiting);
    assert.deepEqual(body.find('studio-absent-line').map(line => line.textContent), [waiting]);
    job = { state: 'done', workflowId: 'other', name: 'MiniMax H3 Omni' };
    assert.ok(await untilSeen(() => body.find('studio-get')[0]?.disabled === false));
    assert.deepEqual(
      body.find('studio-absent-line').map(line => line.textContent),
      ['Krea 2 n’est pas sur cet ordinateur.'],
    );
  } finally {
    page.restore();
  }
});

test('while the generation engine starts, the Studio says so in the place of « Générer », never « Aucun modèle prêt », and is whole once ready (0.6.480)', async () => {
  let engine = { state: 'starting' };
  const tools = {};
  const page = await studioPage(tools, {}, { engine: () => engine });
  try {
    const { body } = page;
    const words = () => body.find('studio-engine-go').map(labelOf);
    // (27/11: « Aucun modèle prêt : vérifiez Paramètres › Modèles » for ten seconds, on a computer that has them all.)
    assert.deepEqual(words(), ['Le moteur démarre…']);
    assert.equal(body.find('asset-empty').length, 0);
    assert.deepEqual(
      body.find('sr-only').map(said => [said.textContent, said.attributes.role]),
      [['Le moteur de génération démarre…', 'status']],
    );
    // Its blocks as they will be (0.6.600: the panel and the screen), Moodix AI at hand (at the top left of the page);
    // nothing to press.
    assert.deepEqual([body.find('studio-block').length, body.find('studio-go').length], [2, 0]);
    assert.equal(page.page['atelier-agent'].children[0].id, 'agent-open');
    // In each mode.
    page.mode('audio');
    assert.deepEqual(words(), ['Le moteur démarre…']);
    page.mode('image');
    // Installed the first time: said so.
    engine = { state: 'installing' };
    page.studio.invalidate({ tools: true });
    await page.studio.prefetch();
    assert.deepEqual(words(), ['Installation du moteur…']);
    // Its keys make nothing meanwhile (they asked generate(), whose « Aucun modèle prêt » stayed under the Studio).
    page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    await settle();
    assert.equal(page.asked.filter(([route]) => route === 'generate' || route === 'tools/action').length, 0);
    // Ready: the Studio whole, « Générer », and nothing failed meanwhile.
    engine = null;
    tools.create_image = [absentModel('krea', 'Krea 2', { ready: true })];
    page.studio.invalidate({ tools: true });
    await page.studio.prefetch();
    assert.deepEqual(
      [words(), labelOf(body.find('studio-go')[0]), body.find('studio-error').length],
      [[], 'Créer', 0],
    );
  } finally {
    page.restore();
  }
});

test('(0.6.767) while the engine starts, « Créer » with a CLOUD model waits for nothing; a local one waits', async () => {
  // (RAPPORT-STUDIO of 05/12: « Créer » waited for the engine of this computer, which a CLOUD creation never uses.)
  const engine = { state: 'starting' },
    cloud = absentModel('cloud:seedance-2-0-mini', 'Seedance 2.0 Mini', {
      ready: true,
      cloud: {
        account: 'openrouter',
        accountName: 'OpenRouter',
        formats: ['16:9'],
        prices: { unit: 'image', by: { '|16:9': 0.04 } },
      },
    }),
    local = absentModel('ltx', 'LTX 2.5', { ready: true });
  for (const [models, held] of [
    [[cloud, local], false],
    [[local, cloud], true],
  ]) {
    const routes = { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }) };
    const page = await studioPage({ create_image: models }, routes, { engine: () => engine });
    try {
      page.mode('image');
      page.prompt().value = 'A red cat asleep on a window sill.';
      page.prompt().oninput();
      page.studio.render();
      // (0.6.866) Every format listed under the screen, those it does not make greyed with why, never hidden.
      if (models[0] === cloud) {
        assert.deepEqual(formatsOffered(page.body), ['16:9']);
        assert.equal(formatsGreyed(page.body).length, 7);
        assert.deepEqual(formatsGreyed(page.body)[0], ['9:16', 'Seedance 2.0 Mini ne fait pas le format 9:16.']);
      }
      const [go] = page.body.find('studio-go');
      go.onclick?.({ detail: 1 });
      await settle();
      const asked = page.asked.filter(([route]) => route === 'tools/action').length;
      assert.equal(asked === 0, held, `${models[0].name}: ${go.title}`);
      assert.equal(/Le moteur de génération démarre/.test(go.title ?? ''), held, `${models[0].name}: ${go.title}`);
    } finally {
      page.restore();
    }
  }
});

test('(0.6.767) a CLOUD take opened again puts its model in hand', async () => {
  // (RAPPORT-STUDIO of 05/12: its `workflowId` is « cloud-seedance-… », the Studio's « cloud:seedance-… »: the first
  // model of the list was put in hand.)
  const cloud = absentModel('cloud:seedream-5-5', 'Seedream 5.5', {
      ready: true,
      cloud: { account: 'openrouter', formats: [], prices: { unit: 'image', by: { '|': 0.03 } } },
    }),
    local = absentModel('krea', 'Krea 2', { ready: true });
  const made = {
    id: 'r1',
    prompt: 'A red cat.',
    workflowId: 'cloud-seedream-5-5',
    workflowName: 'Seedream 5.5',
    parameters: { cloud: { where: 'CLOUD', model: 'Seedream 5.5', modelId: 'cloud:seedream-5-5' } },
    outputs: [{ originalUrl: '/r1.png', thumbUrl: '' }],
  };
  const page = await studioPage({ create_image: [local, cloud] }, {}, { runs: [made] });
  try {
    page.studio.show(made);
    assert.equal(page.body.find('studio-model-pick')[0].value, 'cloud:seedream-5-5');
    // A take of this computer: its model, as before.
    page.studio.show({ ...made, id: 'r2', workflowId: 'krea', workflowName: 'Krea 2', parameters: {} });
    assert.equal(page.body.find('studio-model-pick')[0].value, 'krea');
  } finally {
    page.restore();
  }
});

test('the Studio is drawn whole once its engine is ready, even when a reading under way still said it started (0.6.480)', async () => {
  let engine = { state: 'starting' },
    gate = null;
  const tools = {};
  const page = await studioPage(tools, {}, { engine: () => engine, studioLate: () => gate });
  try {
    assert.equal(page.body.find('studio-engine-go').length, 1);
    // A reading begins while the engine starts (the Studio opened again, a minute gone by), and answers late.
    let answer;
    gate = new Promise(resolve => (answer = resolve));
    page.studio.invalidate({ tools: true });
    const first = page.studio.prefetch();
    // The engine is ready meanwhile: app.js asks for the tools again (refreshStatus), and shares that reading.
    engine = null;
    gate = null;
    tools.create_image = [absentModel('krea', 'Krea 2', { ready: true })];
    page.studio.invalidate({ tools: true });
    const second = page.studio.prefetch();
    answer();
    await Promise.all([first, second]);
    assert.equal(page.body.find('studio-engine-go').length, 0);
    assert.equal(labelOf(page.body.find('studio-go')[0]), 'Créer');
  } finally {
    page.restore();
  }
});

test('the engine stopped or failed, no model ready: that is said, not « vérifiez Paramètres › Modèles » (0.6.480)', async () => {
  let engine = { state: 'unavailable', error: 'Python est introuvable.' };
  const tools = {};
  const page = await studioPage(tools, {}, { engine: () => engine });
  try {
    const said = () => page.body.find('asset-empty').map(line => line.textContent);
    assert.deepEqual(said(), ['Moteur de génération indisponible : Python est introuvable.']);
    engine = { state: 'stopped' };
    page.studio.invalidate({ tools: true });
    await page.studio.prefetch();
    assert.deepEqual(said(), [
      'Moteur de génération arrêté : préparez-le dans Paramètres › Application › Ordinateur et moteurs ' +
        '(« Vérifier l’environnement »).',
    ]);
    // A model not on this computer all the same (a new installation): the Studio whole, its download offered.
    tools.create_image = [absentModel('krea', 'Krea 2')];
    page.studio.invalidate({ tools: true });
    await page.studio.prefetch();
    assert.deepEqual([said(), labelOf(page.body.find('studio-get')[0])], [[], 'Télécharger · 17,7 Go']);
  } finally {
    page.restore();
  }
});

test('(0.6.474) a model not on this computer: what it lacks in the line kept above the buttons, one sentence at a time, and the engine that starts keeps that line', async () => {
  // (0.6.480 said it after the bar: « Télécharger » stood 39.5 px higher than « Générer ». Without that line, the screen
  // of « Le moteur démarre… » was 23 px taller than the Studio once ready.)
  const order = body => body.find('is-preview')[0].children[0].children.map(child => child.className.split(' ')[0]),
    said = body => body.find('studio-under')[0].children.map(line => [line.className, line.textContent]);
  let job = null;
  const page = await studioPage(
    { create_image: [absentModel('krea', 'Krea 2')] },
    {
      'downloads/start': body => ({ state: 'running', workflowId: body.id, name: 'Krea 2', received: 0, total: 19e9 }),
      downloads: () => ({ job }),
    },
  );
  try {
    const { body } = page;
    // (0.6.600) Above the bar under the screen.
    assert.deepEqual(order(body).slice(-3), ['studio-under', 'player-line', 'studio-screen-bar']);
    assert.deepEqual(said(body), [['studio-absent-line', 'Krea 2 n’est pas sur cet ordinateur.']]);
    // A failure (Ctrl+E, nothing written): said in its place, one sentence in a line one line high.
    page.page['studio-view'].onkeydown({ key: 'e', ctrlKey: true, preventDefault() {} });
    await settle();
    assert.deepEqual(said(body), [['studio-error', 'Écrivez d’abord quelques mots.']]);
    // « Télécharger » pressed: the download is what the line says now.
    await body.find('studio-get')[0].onclick();
    await settle();
    assert.deepEqual(said(body), [['studio-absent-line', 'Krea 2 se télécharge : « Créer » revient à la fin.']]);
    // It fails: why, in the same line, nothing after the buttons.
    job = { state: 'error', workflowId: 'krea', error: 'Réseau injoignable.' };
    assert.ok(await untilSeen(() => said(body)[0]?.[0] === 'studio-error'));
    assert.deepEqual(said(body), [['studio-error', 'Téléchargement impossible : Réseau injoignable.']]);
    assert.deepEqual(order(body).slice(-3), ['studio-under', 'player-line', 'studio-screen-bar']);
  } finally {
    page.restore();
  }
  // An account asked: the line keeps its own bubble, the whole sentence, the pointer on it or not.
  const ltx = absentModel('ltx', 'LTX 2.5', { bytes: 41e9 });
  Object.assign(ltx.missing, { needsToken: true, page: 'https://huggingface.co/Lightricks/LTX-2' });
  const account = await studioPage(
    { create_video: [ltx] },
    { 'downloads/start': () => assert.fail('nothing is downloaded') },
  );
  try {
    account.mode('video');
    const [line] = account.body.find('studio-under')[0].children,
      whole = line.title;
    assert.equal(line.className, 'studio-absent-line');
    assert.match(whole, /^LTX 2\.5 demande un compte Hugging Face : acceptez sa licence/);
    // (help-tips.mjs makes a title a bubble of ours.) Not cut: the bubble stays all the same.
    line.dataset.tip = whole;
    Object.assign(line, { scrollWidth: 400, clientWidth: 400 });
    line.listeners?.pointerover?.();
    assert.equal(line.dataset.tip, whole);
  } finally {
    account.restore();
  }
  // The engine that starts: the line there, empty, between the screen and its bar. (0.6.600) The page as it will be
  // once ready, its two blocks (shell), « Créer » waiting at the foot of the prompt, Moodix AI at the top left.
  const starting = await studioPage({}, {}, { engine: () => ({ state: 'starting' }) });
  try {
    assert.equal(starting.body.find('studio-engine-go').length, 1);
    assert.deepEqual(order(starting.body).slice(-2), ['studio-under', 'studio-screen-bar']);
    assert.deepEqual(said(starting.body), []);
    assert.deepEqual(
      [
        starting.body.find('studio-block').length,
        starting.body.find('studio-prompt-foot')[0].find('studio-engine-go').length,
      ],
      [2, 1],
    );
    assert.equal(starting.page['atelier-agent'].children[0]?.id, 'agent-open');
  } finally {
    starting.restore();
  }
});

test('(0.6.479) new installation: the engine counted, alone when the files are here, « Préparation… »', async () => {
  // (27/11, the computer of a friend: Qwen-Image-Edit downloaded, « Générer » answered « Moteur de génération
  // arrêté ». Never the screen of the engine that starts beside its download.)
  const engineOffer = { bytes: ENGINE },
    krea = absentModel('krea', 'Krea 2'),
    qwen = absentModel('qwen', 'Qwen-Image-Edit'),
    tools = { create_image: [krea, qwen] };
  krea.missing.engine = engineOffer;
  Object.assign(qwen.missing, { files: [], bytes: 0, left: 0, engine: engineOffer });
  let engine = null,
    job = null;
  const page = await studioPage(
    tools,
    {
      'downloads/start': body =>
        (job = {
          state: 'running',
          workflowId: body.id,
          name: 'Qwen-Image-Edit',
          received: 0,
          total: ENGINE,
          engine: 'preparing',
          current: 'Préparation du moteur',
        }),
      downloads: () => ({ job }),
    },
    { engine: () => engine },
  );
  try {
    const { body } = page,
      line = () => body.find('studio-absent-line').map(said => said.textContent),
      alone =
        'Les fichiers sont là : il manque le moteur de génération de Moodix, environ 2,1 Go, ' +
        'installé une seule fois pour tous les modèles.';
    // Its files and the engine its click prepares: counted in its button, said in its bubble.
    const [get] = body.find('studio-get');
    assert.deepEqual(
      [labelOf(get), get.title],
      [
        'Télécharger · 19,8 Go',
        'Licence : Apache-2.0. En téléchargeant, vous l’acceptez. Le moteur de génération de Moodix se télécharge ' +
          'avec : environ 2,1 Go, une seule fois pour tous les modèles.',
      ],
    );
    assert.equal(body.find('studio-absent-size')[0].textContent, 'Pas sur cet ordinateur · 19,8 Go');
    const pick = body.find('studio-model-pick')[0];
    assert.deepEqual(
      pick.children.map(option => [option.textContent, option.title]),
      [
        ['Krea 2 · pas sur cet ordinateur', '19,8 Go à télécharger'],
        ['Qwen-Image-Edit · il manque le moteur', '2,1 Go à télécharger'],
      ],
    );
    // Its files all here: the engine alone, never « pas sur cet ordinateur ».
    pick.value = 'qwen';
    pick.onchange();
    page.studio.render();
    const [only] = body.find('studio-get');
    assert.deepEqual([labelOf(only), only.title], ['Télécharger · 2,1 Go', alone]);
    assert.equal(body.find('studio-absent-size')[0].textContent, 'Il manque le moteur de génération · 2,1 Go');
    assert.deepEqual(line(), ['Les fichiers de Qwen-Image-Edit sont là : il manque le moteur de génération.']);
    assert.equal(body.find('studio-absent-line')[0].title, alone);
    page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    await settle();
    assert.equal(page.said.at(-1), alone);
    // Pressed: the engine is prepared at once, uv untelling its bytes: « Préparation… », as a take of unknown advance.
    await body.find('studio-get')[0].onclick();
    await settle();
    // The engine installs meanwhile: the tools read again say so, and the Studio stays as it is.
    engine = { state: 'installing' };
    page.studio.invalidate({ tools: true });
    await page.studio.prefetch();
    page.studio.render();
    assert.equal(body.find('studio-engine-go').length, 0);
    const [bar] = body.find('studio-get');
    assert.deepEqual(
      [labelOf(bar), bar.attributes['aria-label'], bar.attributes['aria-valuenow'], body.find('studio-stop').length],
      ['Préparation…', 'Préparation du moteur de génération', undefined, 1],
    );
    const installs = 'Le moteur de génération s’installe, une seule fois : « Créer » revient à la fin.';
    assert.deepEqual([line(), bar.title], [[installs], installs]);
    // Its keys say what it does, not that the engine starts.
    page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    await settle();
    assert.equal(page.said.at(-1), installs);
    // It starts: said in the same button, the Studio not drawn again.
    job = { ...job, current: 'Démarrage du moteur' };
    assert.ok(await untilSeen(() => labelOf(bar) === 'Démarrage…'), labelOf(bar));
    assert.deepEqual(line(), ['Le moteur de génération démarre : « Créer » revient à la fin.']);
    assert.equal(bar.attributes['aria-label'], 'Démarrage du moteur de génération');
    // Ready: « Générer ».
    engine = null;
    tools.create_image = [absentModel('krea', 'Krea 2'), absentModel('qwen', 'Qwen-Image-Edit', { ready: true })];
    job = { state: 'done', workflowId: 'qwen', name: 'Qwen-Image-Edit', engine: 'ready' };
    assert.ok(await untilSeen(() => body.find('studio-get').length === 0));
    assert.deepEqual([labelOf(body.find('studio-go')[0]), body.find('studio-engine-go').length], ['Créer', 0]);
  } finally {
    page.restore();
  }
});

test('(0.6.479) an engine prepared by a download begun elsewhere: in « Télécharger », no second screen', async () => {
  const qwen = absentModel('qwen', 'Qwen-Image-Edit'),
    job = {
      state: 'running',
      workflowId: 'qwen',
      name: 'Qwen-Image-Edit',
      received: 0,
      total: ENGINE,
      engine: 'preparing',
      current: 'Préparation du moteur',
    };
  Object.assign(qwen.missing, { files: [], bytes: 0, left: 0, engine: { bytes: ENGINE } });
  const page = await studioPage(
    { create_image: [qwen] },
    { downloads: () => ({ job }) },
    { engine: () => ({ state: 'installing' }) },
  );
  try {
    // (Begun in Paramètres › Modèles: « Installation du moteur… », nothing to press, until it is found.)
    assert.ok(await untilSeen(() => page.body.find('studio-get').length === 1));
    assert.deepEqual(
      [page.body.find('studio-engine-go').length, labelOf(page.body.find('studio-get')[0])],
      [0, 'Préparation…'],
    );
    // A page of the Studio without a model: the screen of the engine, as before.
    page.mode('audio');
    assert.equal(page.body.find('studio-engine-go').length, 1);
  } finally {
    page.restore();
  }
});

test('(0.6.506) Agrandir of a model whose files are here: « Télécharger · 2,1 Go » for its engine', async () => {
  // 27/11: « Agrandir » greyed, « Aucun modèle ne sait agrandir une image. », while SeedVR2 waited for the engine of a
  // new installation alone. Lit now (tools/actions, `engine`): its page says what it lacks and brings it, as the Studio
  // does for a model to make an image with.
  const image = {
      id: 'w',
      name: 'Image',
      roles: {},
      limits: sizes,
      direct: true,
      size: { width: 1024, height: 1024 },
      settings: [],
      seeded: true,
    },
    waiting = (id, name, finish) => ({
      id,
      name,
      media: 'image',
      verb: 'upscale',
      roles: { source: { count: 1, media: ['image'], required: true } },
      settings: [],
      finish,
      unavailable: 'Le moteur de génération n’est pas encore installé.',
      missing: { workflowId: id, files: [], bytes: 0, left: 0, needsToken: false, page: '', engine: { bytes: ENGINE } },
    }),
    seedvr = waiting('sv', 'Upscale SeedVR2', { key: 'scale', choices: [2, 4], standard: 2 }),
    esrgan = waiting('es', 'Upscale rapide (Real-ESRGAN ×4)', { factor: 4 });
  let job = { state: 'idle' };
  const page = await studioPage(
    { create_image: [image], upscale: [seedvr, esrgan] },
    {
      'tools/actions': () => ({ upscale: [], engine: { upscale: { image: 'Upscale SeedVR2' } } }),
      'downloads/start': body =>
        (job = { state: 'running', workflowId: body.id, name: 'Upscale SeedVR2', received: 0, total: ENGINE }),
      downloads: () => ({ job }),
    },
    { runs: [{ id: 'a', conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', take: 1 }] }] },
  );
  const { body, asked, restore } = page;
  const rail = name => body.find('studio-bar-acts')[0]?.find('output-action-' + name)[0],
    lines = () => body.find('studio-absent-line').map(line => line.textContent),
    alone =
      'Les fichiers sont là : il manque le moteur de génération de Moodix, environ 2,1 Go, ' +
      'installé une seule fois pour tous les modèles.';
  try {
    await settle();
    assert.equal(rail('upscale').disabled, false);
    rail('upscale').onclick();
    assert.equal(body.find('studio-finish').length, 1);
    // SeedVR2 in hand, its factor as when it is there; « Télécharger · 2,1 Go » in the place of « ▶ Agrandir ».
    const [get] = body.find('studio-get');
    assert.deepEqual([labelOf(get), get.title], ['Télécharger · 2,1 Go', alone]);
    assert.deepEqual(lines(), ['Les fichiers de Upscale SeedVR2 sont là : il manque le moteur de génération.']);
    assert.equal(body.find('studio-absent-size')[0].textContent, 'Il manque le moteur de génération · 2,1 Go');
    assert.deepEqual(
      body.find('studio-finish-chip').map(chip => [chip.children[0].textContent, chip.attributes['aria-checked']]),
      [
        ['× 2', 'true'],
        ['× 4', 'false'],
      ],
    );
    // The other, chosen in its list: in hand, waiting for the same engine.
    const pick = body.find('studio-model-pick')[0];
    assert.deepEqual(
      pick.children.map(option => option.textContent),
      ['Upscale SeedVR2 · il manque le moteur', 'Upscale rapide (Real-ESRGAN ×4) · il manque le moteur'],
    );
    pick.value = 'es';
    pick.onchange();
    assert.deepEqual(
      [body.find('studio-finish-factor')[0]?.textContent, lines()],
      ['× 4', ['Les fichiers de Upscale rapide (Real-ESRGAN ×4) sont là : il manque le moteur de génération.']],
    );
    body.find('studio-model-pick')[0].value = 'sv';
    body.find('studio-model-pick')[0].onchange();
    // Pressed: the engine downloaded for it; what comes back at its end is « Agrandir », the button of this page.
    await body.find('studio-get')[0].onclick();
    await settle();
    assert.deepEqual(
      asked.filter(([route]) => route === 'downloads/start').map(([, sent]) => sent),
      [{ id: 'sv' }],
    );
    assert.deepEqual(lines(), ['Upscale SeedVR2 se télécharge : « Agrandir » revient à la fin.']);
    job = { ...job, engine: 'preparing', current: 'Préparation du moteur' };
    const installs = 'Le moteur de génération s’installe, une seule fois : « Agrandir » revient à la fin.';
    assert.ok(await untilSeen(() => lines()[0] === installs), lines()[0]);
  } finally {
    restore();
  }
});

test('(0.6.479) why a download failed stays with its model, never said on another page of the Studio', async () => {
  const page = await studioPage(
    { create_image: [absentModel('krea', 'Krea 2')], create_video: [absentModel('ltx', 'LTX 2.5', { bytes: 41e9 })] },
    {
      'downloads/start': () => {
        throw new Error('Pas assez de place.');
      },
    },
  );
  try {
    const said = () => page.body.find('studio-under')[0].children.map(line => [line.className, line.textContent]);
    await page.body.find('studio-get')[0].onclick();
    await settle();
    assert.deepEqual(said(), [['studio-error', 'Téléchargement impossible : Pas assez de place.']]);
    page.mode('video');
    assert.deepEqual(said(), [['studio-absent-line', 'LTX 2.5 n’est pas sur cet ordinateur.']]);
    page.mode('image');
    assert.deepEqual(said(), [['studio-absent-line', 'Krea 2 n’est pas sur cet ordinateur.']]);
  } finally {
    page.restore();
  }
});

test('a proposal of Moodix AI is never set with a model said not on this computer: the tools are read again (0.6.480)', async () => {
  // The tools were read before the download of Clip ended: not on this computer, they said. Moodix AI proposes it.
  const { clip, request } = proposalOf(),
    other = absentModel('h3', 'MiniMax H3 Omni'),
    absent = { ...clip, unavailable: 'Fichier introuvable pour « Modèle » : v.safetensors.' },
    tools = { create_video: [other, { ...absent, missing: absentModel('v', 'Clip').missing }] };
  // (A copy at each reading, as a server gives.)
  const page = await studioPage(tools, {}, { studioLate: () => {} });
  try {
    const { body, asked } = page,
      read = () => asked.filter(([route]) => route === 'studio').length,
      before = read();
    tools.create_video = [clip, other];
    const answer = page.studio.propose(request, new AbortController().signal);
    await settle();
    assert.deepEqual([read() - before, page.studio.proposing(), body.find('studio-get').length], [1, true, 0]);
    // Refused: Clip stays in hand, « Générer » in its place. « Télécharger » for MiniMax H3 Omni came back there.
    page.studio.decline();
    assert.equal(await answer, 'deny');
    assert.deepEqual([labelOf(body.find('studio-go')[0]), body.find('studio-get').length], ['Créer', 0]);
  } finally {
    page.restore();
  }
});

test('the tools of the Studio say the generation engine while it is not ready, with the shipped models it would download (0.6.480)', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'atelier-studio-engine-'));
  let state = 'starting';
  const worker = {
    status: () => ({ state, capabilities: {}, error: state === 'unavailable' ? 'Python est introuvable.' : '' }),
    start: async () => {},
    close: async () => {},
  };
  const app = await createApplication({
    port: 0,
    dataDir: directory,
    modelsDir: join(directory, 'models'),
    builtinWorkflowDir: fileURLToPath(new URL('../runner/workflows', import.meta.url)),
    generationWorker: worker,
  });
  t.after(async () => {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });
  const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json();
  const studio = async () =>
    (await fetch(app.url + '/api/studio', { headers: { Authorization: 'Bearer ' + token } })).json();
  // It starts: said. Nothing is on this computer: the models of an image, a video and a sound, with what each would
  // download; those that make a take larger or smoother are not offered from here.
  let read = await studio();
  assert.deepEqual(read.engine, { state: 'starting' });
  for (const verb of ['create_image', 'create_video', 'create_audio'])
    assert.ok(
      read.tools[verb].length && read.tools[verb].every(item => item.missing?.bytes > 0 && item.unavailable),
      verb,
    );
  assert.deepEqual(read.tools.upscale, []);
  const krea = read.tools.create_image.find(item => item.name === 'Krea 2');
  assert.equal(krea.does, 'Photos, illustrations, retouche d’une image.');
  assert.equal(krea.missing.left, krea.missing.bytes);
  assert.ok(krea.missing.files.some(file => file.license?.name));
  // An account asked by the source of LTX 2.5, no token kept here.
  assert.equal(read.tools.create_video.find(item => item.name === 'LTX 2.5').missing.needsToken, true);
  // Ready: nothing said of it. Failed: its error.
  state = 'ready';
  read = await studio();
  assert.equal(read.engine, undefined);
  state = 'unavailable';
  read = await studio();
  assert.deepEqual(read.engine, { state: 'unavailable', error: 'Python est introuvable.' });
});

/**
 * (0.6.188) The page as it is laid out, for what follows the prompt without drawing the Studio again
 * (goable): « Générer » there is the one drawn last.
 */
const laidOutGo = selector =>
  selector === '#studio-view .studio-go' ? (globalThis.document.getElementById('studio-body')?.find('studio-go')[0] ?? null) : null;
/**
 * (0.6.600) The bubble of « Créer » (« Générer » before) with nothing missing: its word and its keys. As a key is typed
 * (goable), the page still says « Générer » there: only its keys are read then (GO_TYPED), its word in the test set
 * aside below.
 */
const GO_READY = /^Créer \((Ctrl|⌘)\+Entrée\)$/,
  GO_TYPED = / \((Ctrl|⌘)\+Entrée\)$/;
// (0.6.600) The bubble of « Créer » says « Créer » with its keys as the prompt is typed (goable), as form() draws it.
test('(0.6.600) as the prompt is typed, the bubble of « Créer » says « Créer » with its keys', async () => {
  const image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
  const page = await studioPage({ create_image: [image] }, {}, { querySelector: laidOutGo });
  try {
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    assert.match(page.body.find('studio-go')[0].title, GO_READY);
  } finally {
    page.restore();
  }
});
/** (0.6.188) Wan 2.2 as lib/tool-catalog.mjs tells it to the Studio: its start image is required (runner/families/wan22.json). */
const wanStudio = () => ({
  id: 'wan',
  name: 'Wan 2.2',
  verb: 'create_video',
  limits: sizes,
  size: { width: 768, height: 448 },
  settings: [],
  seeded: true,
  roles: {
    start_image: { count: 1, media: ['image'], many: false, required: true },
    end_image: { count: 0, media: [], many: false },
    reference: { count: 0, media: [], many: true },
  },
  inputs: { start_image: 'start_image' },
});

test('« Générer » is greyed while an input its model cannot do without is missing: its tooltip says which, it comes back once given (0.6.188)', async () => {
  // (0.6.188, capture 96) It stayed lit, and said what was missing only once pressed (request). What cannot be done
  // is greyed with its reason written: the sentence request() says. SCAIL-2 needs the video and the character; the
  // image to modify of Krea 2 is optional. Each as lib/tool-catalog.mjs tells it to the Studio.
  const scail = {
      id: 's',
      name: 'SCAIL-2',
      verb: 'replace_character',
      follows: true,
      seeded: true,
      roles: {
        source: { count: 1, media: ['video'], many: false, required: true },
        reference: { count: 1, media: ['image'], many: false, required: true },
      },
      inputs: { driving_video: 'source', reference_image: 'reference' },
      settings: [
        { key: 'subject', type: 'string', maxLength: 200, default: 'person' },
        { key: 'reference_subject', type: 'string', maxLength: 200, default: 'person' },
      ],
    },
    krea = {
      id: 'k',
      name: 'Krea 2',
      verb: 'create_image',
      direct: true,
      limits: sizes,
      size: { width: 1024, height: 1024 },
      settings: [],
      seeded: true,
      roles: { source: { count: 1, media: ['image'], many: false }, reference: { count: 0, media: [], many: true } },
      inputs: { img2img: 'source' },
    };
  const page = await studioPage(
    { create_image: [krea], create_video: [wanStudio()], replace_character: [scail] },
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }) },
    { querySelector: laidOutGo },
  );
  const { body, asked, said, restore } = page;
  const go = () => body.find('studio-go')[0],
    shown = () => [go().disabled, go().title],
    ready = GO_READY,
    type = text => {
      page.prompt().value = text;
      page.prompt().oninput();
    },
    drop = async (index, file) => {
      body.find('studio-slot')[index].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [file], setData() {} } });
      await settle();
    },
    started = () => asked.filter(([route]) => route === 'tools/action').length;
  try {
    page.mode('video');
    assert.equal(body.find('studio-model-pick')[0].value, 'wan');
    // Nothing typed: the prompt is asked for first, as request() asks for it (55). (0.6.253) « Décrivez d’abord
    // votre vidéo. » (generer-maquette.md), no longer « Écrivez un prompt pour générer ».
    assert.deepEqual(shown(), [true, 'Décrivez d’abord votre vidéo.']);
    // Typed, it stays greyed while the start image is missing, and says so: as typed (goable, which lit it from the
    // prompt alone), drawn again, and one key more.
    type('Le vieux pêcheur lève lentement les yeux vers le large');
    assert.deepEqual(shown(), [true, 'Ajoutez l’image de début.']);
    page.studio.render();
    assert.deepEqual(shown(), [true, 'Ajoutez l’image de début.']);
    type('Le vieux pêcheur lève lentement les yeux vers le large.');
    assert.deepEqual(shown(), [true, 'Ajoutez l’image de début.']);
    // Asked all the same (Ctrl + Entrée): nothing starts, the sentence is said. (0.6.253) In the bubble of « Générer »
    // at once, as a press on it says it (generer-maquette.md), no longer on a line under it (request).
    page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    await settle();
    assert.equal(started(), 0);
    assert.deepEqual([said.at(-1), body.find('studio-error')], ['Ajoutez l’image de début.', []]);
    // The image dropped on its case (the Studio is drawn again): lit, and typing keeps it so. Taken back: greyed again.
    await drop(0, { name: 'pecheur.png', type: 'image/png' });
    assert.match(body.find('studio-slot')[0].className, /is-filled/);
    // (What was asked for is given: its sentence is gone from under the button. It stayed there, the button lit.)
    assert.deepEqual(body.find('studio-error'), []);
    assert.equal(go().disabled, false);
    assert.match(go().title, ready);
    type('Le vieux pêcheur lève les yeux.');
    assert.equal(go().disabled, false);
    assert.match(go().title, GO_TYPED);
    body.find('studio-slot-remove')[0].onclick();
    assert.deepEqual(shown(), [true, 'Ajoutez l’image de début.']);

    // SCAIL-2: the video to follow, then the image of the character.
    const pick = body.find('studio-model-pick')[0];
    pick.value = 's';
    pick.onchange();
    assert.deepEqual(shown(), [true, 'Ajoutez la vidéo à suivre.']);
    type('Une femme en haut blanc mange une pomme dans un verger.');
    assert.deepEqual(shown(), [true, 'Ajoutez la vidéo à suivre.']);
    await drop(0, { name: 'clip.mp4', type: 'video/mp4' });
    assert.deepEqual(shown(), [true, 'Ajoutez l’image du personnage.']);
    type('Une femme en haut blanc mange une pomme.');
    assert.deepEqual(shown(), [true, 'Ajoutez l’image du personnage.']);
    await drop(1, { name: 'perso.png', type: 'image/png' });
    assert.equal(go().disabled, false);
    assert.match(go().title, ready);

    // Krea 2: its image to modify is optional, never asked for.
    page.mode('image');
    type('Un phare dans la brume');
    assert.equal(go().disabled, false);
    assert.match(go().title, GO_TYPED);
    page.studio.render();
    assert.deepEqual([go().disabled, /is-filled/.test(body.find('studio-slot')[0].className)], [false, false]);
    assert.match(go().title, ready);
  } finally {
    restore();
  }
});

test('typing does not light « Générer » greyed while another conversation makes a creation (0.6.188)', async () => {
  // (Read by the sub-agent of lot 3, 21/11.) The form greys it and says why (0.6.81); a key lit it again from the
  // prompt alone, its tooltip back to « Générer »: its click was refused all the same.
  let why = 'Une création est en cours dans « Renard dans la neige » : attendez sa fin.';
  const image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
  const page = await studioPage({ create_image: [image] }, {}, { querySelector: laidOutGo, extra: { elsewhere: () => why } });
  try {
    const go = () => page.body.find('studio-go')[0],
      type = words => {
        page.prompt().value = words;
        page.prompt().oninput();
      };
    type('un phare');
    page.studio.render();
    assert.deepEqual([go().disabled, go().title], [true, why]);
    type('un phare dans la tempête');
    assert.deepEqual([go().disabled, go().title], [true, why]);
    // Over elsewhere: the Studio is drawn again (busyChanged, 0.6.86), and what is typed lights it as before.
    why = '';
    page.studio.busyChanged();
    type('un phare');
    assert.equal(go().disabled, false);
    assert.match(go().title, GO_TYPED);
  } finally {
    page.restore();
  }
});

test('« Générer » is not greyed for an input a proposal of Moodix AI puts itself, a character being checked, the clip of a continuation; typing leaves « Libérer le GPU » alone (0.6.188)', async () => {
  // A proposal puts its images itself, as it writes its prompt (55): its « Générer » is the answer. Refused, the
  // Studio is the user's again, and so is the rule.
  const { clip, request } = proposalOf();
  clip.roles.start_image.required = true;
  let page = await studioPage({ create_video: [clip] }, {}, { querySelector: laidOutGo });
  try {
    const answer = page.studio.propose(request, new AbortController().signal);
    await settle();
    assert.equal(page.studio.proposing(), true);
    assert.equal(/is-filled/.test(page.body.find('studio-slot')[0].className), false);
    const go = page.body.find('studio-go')[0];
    assert.equal(go.disabled, false);
    assert.match(go.title, /^Créer la proposition de Moodix AI \((Ctrl|⌘)\+Entrée\)$/);
    page.studio.decline();
    assert.equal(await answer, 'deny');
    assert.equal(page.prompt().value, 'Un renard se lève');
    assert.deepEqual([page.body.find('studio-go')[0].disabled, page.body.find('studio-go')[0].title], [true, 'Ajoutez l’image de début.']);
  } finally {
    page.restore();
  }

  // A character waits for its check: from Vidéo, « Générer » brings its question back (it is no answer there).
  const image = { id: 'k', name: 'Krea 2', verb: 'create_image', direct: true, roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    runs = [{ id: 'made', conversationId: 'c1', workflowId: 'k', prompt: 'A full-length photo of a player', parameters: {}, outputs: [{ originalUrl: '/made.png', thumbUrl: '/made.jpg' }] }];
  page = await studioPage({ create_image: [image], create_video: [wanStudio()] }, {}, { runs, querySelector: laidOutGo });
  try {
    const check = page.studio.checkCharacter(runs[0], new AbortController().signal);
    await settle();
    page.mode('video');
    page.prompt().value = 'une mouette au-dessus du port';
    page.prompt().oninput();
    page.studio.render();
    assert.equal(page.body.find('studio-go')[0].disabled, false);
    await page.body.find('studio-go')[0].onclick();
    await settle();
    assert.deepEqual([page.body.dataset.mode, page.body.find('studio-check-question').length], ['image', 1]);
    await page.body.find('studio-go')[0].onclick();
    assert.equal((await check).decision, 'ok');
  } finally {
    page.restore();
  }

  // A continuation: its clip is the one continued, never asked for (its source is required by extend_video).
  const more = continuing();
  page = await studioPage(more.tools, {}, { runs: more.runs, querySelector: laidOutGo });
  try {
    prolonger(page).onclick();
    assert.equal(page.body.find('studio-go-label')[0].textContent, 'Créer');
    page.prompt().value = 'il s’arrête';
    page.prompt().oninput();
    assert.equal(page.body.find('studio-go')[0].disabled, false);
    page.studio.render();
    assert.equal(page.body.find('studio-go')[0].disabled, false);
    assert.match(page.body.find('studio-go')[0].title, GO_READY);
  } finally {
    page.restore();
  }

  // A creation under way (one followed again after a reload): its bar says it, nothing of an input.
  page = await studioPage({ create_video: [wanStudio()] }, {});
  try {
    page.mode('video');
    page.prompt().value = 'Le vieux pêcheur lève les yeux';
    page.prompt().oninput();
    page.studio.followAgain();
    const go = page.body.find('studio-go')[0];
    assert.deepEqual([go.disabled, page.body.find('studio-go-label')[0].textContent], [true, 'En cours…']);
    assert.notEqual(go.title, 'Ajoutez l’image de début.');
    await page.studio.settled({ record: null });
    assert.deepEqual([page.body.find('studio-go')[0].disabled, page.body.find('studio-go')[0].title], [true, 'Ajoutez l’image de début.']);
  } finally {
    page.restore();
  }

  // The card held by the last creation (54): « Libérer le GPU » takes the place of « Générer », and what is typed
  // does not touch it (goable found it under the name of « Générer »). (0.6.455) Nor a dictation in the prompt, which
  // greys « Générer » (goable, at its start and its end, without drawing the Studio again).
  let speaking = false,
    followed = null;
  const dictation = {
    mic: () => null,
    busy: where => speaking && where === 'studio',
    watch: follow => {
      followed = follow;
    },
  };
  page = await studioPage(
    { create_video: [wanStudio()] },
    {},
    { querySelector: laidOutGo, extra: { gpuBlocked: () => true, dictation } },
  );
  try {
    page.mode('video');
    const free = () => page.body.find('studio-go')[0],
      held = 'La carte graphique est restée prise par la dernière génération : la libérer';
    assert.match(free().className, /studio-recover/);
    assert.deepEqual([free().disabled, free().title], [undefined, held]);
    page.prompt().value = 'Le vieux pêcheur lève les yeux';
    page.prompt().oninput();
    assert.deepEqual([free().disabled, free().title], [undefined, held]);
    page.prompt().value = '';
    page.prompt().oninput();
    assert.deepEqual([free().disabled, free().title], [undefined, held]);
    speaking = true;
    followed();
    assert.deepEqual([free().disabled, free().title], [undefined, held]);
    speaking = false;
    followed();
    assert.deepEqual([free().disabled, free().title], [undefined, held]);
  } finally {
    page.restore();
  }
});

test('Ctrl + Entrée generates from anywhere in the Studio, and the button says so in its tooltip', async () => {
  const image = {
    id: 'w',
    name: 'Image',
    roles: {},
    limits: sizes,
    direct: true,
    size: { width: 1024, height: 1024 },
    settings: [],
    seeded: true,
  };
  const studio = await studioPage(
    { create_image: [image] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
  );
  const { page, body, asked, said, pageKeys, restore } = studio;
  try {
    const key = (overrides = {}) => ({ key: 'Enter', ctrlKey: true, preventDefault() {}, ...overrides }),
      started = () => asked.filter(([route]) => route === 'tools/action').length;
    // « Créer » (0.6.600: « Générer » and its triangle before), its word alone; the keys in its tooltip, no more
    // « Ctrl ↵ » in the button.
    const go = body.find('studio-go')[0];
    assert.deepEqual(
      go.children.map(part => [part.className, part.textContent]),
      [
        ['studio-go-label', 'Créer'],
        ['studio-go-bar', ''],
      ],
    );
    assert.equal(body.find('studio-go-key').length, 0);
    // Nothing typed, it is greyed and says why (55); a prompt typed, the keys are in its tooltip.
    assert.deepEqual([go.disabled, go.title], [true, 'Décrivez d’abord votre image.']);
    studio.prompt().value = 'un phare';
    studio.prompt().oninput();
    studio.studio.render();
    assert.match(body.find('studio-go')[0].title, GO_READY);
    studio.prompt().value = '';
    studio.prompt().oninput();
    // Nothing typed: a prompt is asked for, nothing starts. (0.6.253) In the bubble of « Générer », as a press on
    // it greyed says it, no longer on a line under it.
    page['studio-view'].onkeydown(key());
    await settle();
    assert.equal(started(), 0);
    assert.deepEqual([said.at(-1), body.find('studio-error')], ['Décrivez d’abord votre image.', []]);
    studio.prompt().value = 'un phare';
    studio.prompt().oninput();
    // Entrée alone is a line in the prompt.
    page['studio-view'].onkeydown(key({ ctrlKey: false }));
    assert.equal(started(), 0);
    // The message box of the chat sends with Entrée: the key is not the Studio's there.
    page['studio-view'].onkeydown(key({ target: { id: 'prompt' } }));
    assert.equal(started(), 0);
    page['studio-view'].onkeydown(key());
    await settle();
    const [, sent] = asked.find(([route]) => route === 'tools/action');
    // What is typed is what is sent: no style line is added any more.
    assert.equal(sent.arguments.prompt, 'un phare');

    // After a click beside the fields the focus is on none: the key reaches the page itself, and
    // generates too, but only while the Studio is the view on screen.
    const onPage = () => pageKeys.forEach(listener => listener({ ...key(), target: document.body }));
    assert.equal(started(), 1);
    onPage();
    assert.equal(started(), 1, 'the Studio is not on screen');
    page['studio-view'].offsetParent = {};
    onPage();
    await settle();
    assert.equal(started(), 2);
    // A key pressed in a field of another view is not the Studio's.
    pageKeys.forEach(listener => listener({ ...key(), target: {} }));
    assert.equal(started(), 2);
  } finally {
    restore();
  }
});

test('« Moodix AI » (« Agent » before), at the top left of the page, opens the chat as the band at the foot did', async () => {
  const image = {
    id: 'w',
    name: 'Image',
    roles: {},
    limits: sizes,
    direct: true,
    size: { width: 1024, height: 1024 },
    settings: [],
    seeded: true,
  };
  let opened = 0;
  const { page, body, restore } = await studioPage({ create_image: [image] }, {}, { openAgent: () => opened++ });
  try {
    const group = body.find('studio-go-group')[0],
      [agent] = page['atelier-agent'].children,
      go = body.find('studio-go')[0];
    assert.equal(agent.id, 'agent-open');
    // (0.6.600, until the conversation has its pastille there) « Moodix AI » at the top left of the page, no longer
    // beside « Créer »: [« − 1 + » | « Créer »] at the foot of the prompt.
    const [glass] = body.find('studio-go-glass'),
      [tries] = body.find('studio-tries');
    assert.deepEqual([group.children, glass.children, body.find('studio-agent')], [[tries, glass], [go], []]);
    assert.equal(tries.attributes['aria-label'], 'Nombre de versions');
    assert.deepEqual(tries.find('studio-tries-count').map(count => count.textContent), ['1']);
    // (0.6.454) The number alone, no × before it (27/11, « je veux juste le numero »), between one less and one more.
    assert.deepEqual(
      tries.children.map(child => child.attributes?.['aria-label'] ?? child.className),
      ['Une version de moins', 'studio-tries-count', 'Une version de plus'],
    );
    assert.equal(agent.find('studio-agent-word')[0].textContent, 'Moodix AI');
    // An icon, its word, its name for screen readers and in its tooltip.
    assert.equal(agent.attributes['aria-label'], 'Demander à Moodix AI');
    assert.equal(agent.title, 'Demander à Moodix AI');
    assert.equal(agent.attributes['aria-controls'], 'chat-panel');
    // No colour along its foot (moodix-design.md 7 bis 22), only the light of its work.
    assert.equal(agent.find('studio-agent-rule').length, 0);
    assert.equal(agent.find('studio-agent-light').length, 1);
    agent.onclick();
    assert.equal(opened, 1);
    // No colour along a foot any more; (0.6.600) no Sortie.
    assert.deepEqual([body.find('moodix-rule').length, body.find('is-output').length], [0, 0]);
  } finally {
    restore();
  }
  // Nothing ready to make: the chat stays at hand all the same, (0.6.600) at the top left of the page.
  const empty = await studioPage({ create_image: [] }, {}, { openAgent: () => opened++ });
  try {
    const [agent] = empty.page['atelier-agent'].children;
    assert.ok(agent?.className.includes('studio-agent'), 'Agent shown with the message');
    assert.equal(empty.body.find('studio-agent').length, 0);
    agent.onclick();
    assert.equal(opened, 2);
  } finally {
    empty.restore();
  }
});

test('(0.6.255) the actions of the take stand at the right of the media (0.6.868; under the screen in 0.6.600); each has its bubble (0.6.820), the reason of one greyed under its words; held while a take is made; none for a sound or a clip continued', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    sound = { id: 's', name: 'Bruitages', roles: {}, settings: [] };
  const held = [];
  const page = await studioPage(
    { create_image: [image], create_video: [wanStudio()], create_audio: [sound], extend_video: [{ ...wanStudio(), verb: 'extend_video' }] },
    {
      'tools/actions': () => ({ upscale: ['image', 'video'], extend_video: ['video'], refilm_video: ['video'] }),
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => {
        // While it is made: the actions of the take on the screen, each greyed with why (0.6.466, D7: held before).
        const row = rail()[0];
        held.push([row?.inert, row?.className, ...named().map(([, , greyed, title]) => [greyed, title])]);
        return { id: 'j', state: 'error', error: 'rien' };
      },
    },
    {
      runs: [
        { id: 'a', conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', take: 1 }] },
        { id: 'c', conversationId: 'c1', mediaType: 'video', workflowId: 'wan', prompt: 'la mer', outputs: [{ originalUrl: '/c.mp4', take: 2 }] },
        { id: 's', conversationId: 'c1', mediaType: 'audio', workflowId: 's', prompt: 'des vagues', outputs: [{ originalUrl: '/s.wav', take: 3 }] },
      ],
    },
  );
  const { body, restore } = page;
  const rail = () => body.find('studio-bar-acts')[0]?.find('output-actions') ?? [],
    buttons = () => rail()[0]?.find('output-action') ?? [],
    named = () => buttons().map(button => [button.className.split(' ')[1], button.children[1].textContent, button.disabled, button.title]);
  try {
    await settle();
    // An image: « Changer la caméra » (0.6.600, his choice 13 of 04/12: greyed with why without Qwen Image Edit),
    // « Agrandir », « Animer », in icons at the left of the bar under the screen; « Créer » keeps its glass alone.
    assert.equal(body.dataset.mode, 'image');
    assert.equal(rail().length, 1);
    assert.deepEqual(body.find('studio-go-group')[0].find('output-action'), []);
    // (0.6.820, Léo on 05/12: « on n'a aucune indication sur ce qu'ils font ») Icons alone there: each says what it
    // does in its bubble, the words of the same action in the Chat; greyed, why under them.
    const reangle = 'Aucun modèle ne sait changer l’angle d’une image ici : il faut Qwen Image Edit.',
      words = [
        'Changer la caméra : la même image, vue d’un autre angle',
        'Upscale : agrandir et affiner les détails',
        'Animer : une vidéo qui part de cette prise',
        'En objet 3D : un objet à tourner, fait de cette image',
      ];
    assert.deepEqual(named(), [
      ['output-action-reangle', 'Changer la caméra', true, words[0] + '\n' + reangle],
      ['output-action-upscale', 'Upscale', false, words[1]],
      ['output-action-animate', 'Animer', true, words[2] + '\nAucun modèle vidéo ne part d’une image.'],
      // (0.6.555, capture 1f) « Objet 3D », greyed with why while no model of that page is here.
      ['output-action-object', 'Objet 3D', true, words[3] + '\nAucun modèle ne fait d’objet 3D ici.'],
    ]);
    // Its words are still said to a screen reader.
    assert.equal(buttons()[1].attributes['aria-label'], 'Upscale : agrandir et affiner les détails');
    // (0.6.261) Greyed, it still answers, as « Générer »: by aria-disabled (Tab reaches it), its reason in its bubble
    // at its click, nothing done (« Animer » went to Vidéo meanwhile).
    assert.deepEqual([buttons()[2].attributes['aria-disabled'], buttons()[1].attributes['aria-disabled']], ['true', undefined]);
    buttons()[2].onclick();
    await settle();
    assert.deepEqual([page.said, body.dataset.mode], [[words[2] + '\nAucun modèle vidéo ne part d’une image.'], 'image']);
    // Greyed while a take is made, why in its bubble (0.6.466, D7: the form is free, they wait), lit again at its end.
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    await settle();
    const waits = 'Attendez la fin de la génération en cours.';
    // (0.6.555) « Objet 3D » too, and (0.6.600) « Changer la caméra » of an image.
    assert.deepEqual(held, [[false, 'output-actions', ...words.map(said => [true, said + '\n' + waits])]]);
    // Lit again: the words alone.
    assert.equal(named()[1][3], words[1]);
    assert.equal(rail()[0].inert, false);
    assert.deepEqual(
      named().map(([, , greyed]) => greyed),
      [true, false, true, true],
    );
    // A clip: its four, in that order.
    page.mode('video');
    await settle();
    assert.deepEqual(
      named().map(([, name, greyed]) => [name, greyed]),
      [
        ['Prolonger', false],
        ['Changer la caméra', false],
        ['Interpoler', true],
        ['Upscale', false],
      ],
    );
    // Continued: its actions go (as they went from the bar before 0.6.255).
    buttons()[0].onclick();
    assert.equal(prolonged(body).length, 1);
    assert.deepEqual(rail(), []);
    // A sound: none.
    page.mode('audio');
    await settle();
    assert.deepEqual([body.dataset.mode, rail()], ['audio', []]);
  } finally {
    restore();
  }
});

test('(0.6.256) « Agrandir » prepares its page and waits for « ▶ Agrandir »: the take in « À agrandir », the prompt greyed, the model and its size; made, glued to its take; left by ×, by its button, by another page', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    finishing = (id, name, finish) => ({ id, name, media: 'image', verb: 'upscale', roles: { source: { count: 1, media: ['image'], required: true } }, settings: [], finish }),
    seedvr = finishing('sv', 'Upscale SeedVR2', { key: 'scale', choices: [2, 4], standard: 2 }),
    esrgan = finishing('es', 'Upscale rapide (Real-ESRGAN ×4)', { factor: 4 });
  const seen = [];
  const page = await studioPage(
    // (A model of clips first: not offered for an image.)
    { create_image: [image], create_video: [wanStudio()], upscale: [{ ...finishing('ev', 'Upscale vidéo (Real-ESRGAN ×2)', { factor: 2 }), media: 'video' }, seedvr, esrgan] },
    {
      'tools/actions': () => ({ upscale: ['image'] }),
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => {
        // While it is made: the take on the screen, veiled with its band; (0.6.600) the take to come first in the
        // Prises.
        const frame = page.body.find('studio-frame')[0];
        seen.push([frame.className.includes('is-finishing'), frame.find('studio-finish-band').length, screenOf(page.body.find('studio-frame-result')[0])?.src]);
        seen.push(prises(page).map(tile => [tile.className, numberOf(tile)]));
        const record = {
          id: 'u',
          conversationId: 'c1',
          prompt: 'un phare',
          parameters: { pipeline: 'seedvr2', references: [{ role: 'source_image', output_id: 'a' }] },
          outputs: [{ originalUrl: '/u.png', take: 2, width: 4096, height: 4096 }],
        };
        page.runs.unshift(record);
        return { id: 'j', state: 'done', record };
      },
    },
    { runs: [{ id: 'a', conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', take: 1, width: 1024, height: 1024 }] }] },
  );
  const { body, asked, restore } = page;
  const rail = name => body.find('studio-bar-acts')[0]?.find('output-action-' + name)[0],
    sent = () => asked.filter(([route]) => route === 'tools/action'),
    chips = () => body.find('studio-finish-chip').map(chip => [chip.children[0].textContent, chip.attributes['aria-checked']]),
    size = () => body.find('studio-finish-result')[0]?.textContent,
    goWord = () => body.find('studio-go-label')[0].textContent;
  try {
    await settle();
    page.prompt().value = 'un phare au loin';
    page.prompt().oninput();
    // Pressed: nothing made, its page.
    rail('upscale').onclick();
    assert.equal(sent().length, 0, 'it waits for its button');
    const [piece] = body.find('studio-finish');
    assert.equal(piece.find('studio-piece-word')[0].textContent, 'À agrandir');
    assert.equal(piece.find('studio-slot-pick')[0].title, 'À agrandir · PRISE 1 · IMAGE');
    // Its prompt greyed, empty, why under the pointer; the prompt of Image kept in its draft.
    const field = body.find('studio-prompt-field')[0];
    assert.deepEqual([page.prompt().disabled, page.prompt().value, field.className.includes('is-needless'), field.title], [true, '', true, 'Agrandir n’a pas besoin de prompt.']);
    assert.equal(body.find('studio-enrich').length, 0);
    // « ▶ Agrandir », lit; the button of the take pressed.
    assert.deepEqual([goWord(), body.find('studio-go')[0].disabled], ['Agrandir', false]);
    assert.deepEqual([rail('upscale').className.includes('is-on'), rail('upscale').attributes['aria-pressed']], [true, 'true']);
    // At the right: the model, « Taille » × 2 · × 4, the size it gives; no format, no LoRA, no « Plus de réglages ».
    // (0.6.600) Its factor and its size in the window of the Réglages, alone there; the format and the resolution under
    // the screen greyed, why in their bubble.
    assert.equal(body.find('studio-model-pick')[0].value, 'sv');
    assert.deepEqual([chips(), size()], [[['× 2', 'true'], ['× 4', 'false']], '2048 × 2048']);
    const [settings] = body.find('studio-settings-window');
    assert.deepEqual([settings.find('studio-lora-block').length, settings.find('studio-set-rare').length], [0, 0]);
    assert.equal(settings.find('studio-finish-chip').length, 2);
    const kept = 'Elle garde le format et la taille de sa prise.';
    assert.deepEqual(
      ['studio-bar-format', 'studio-bar-size'].map(name => [body.find(name)[0].disabled, body.find(name)[0].title]),
      [
        [true, kept],
        [true, kept],
      ],
    );
    body.find('studio-finish-chip')[1].onclick();
    assert.deepEqual([chips(), size()], [[['× 2', 'false'], ['× 4', 'true']], '4096 × 4096']);
    // Real-ESRGAN: its factor alone, said by its name.
    const pick = body.find('studio-model-pick')[0];
    pick.value = 'es';
    pick.onchange();
    assert.deepEqual([chips(), body.find('studio-finish-factor')[0]?.textContent, size()], [[], '× 4', '4096 × 4096']);
    pick.value = 'sv';
    body.find('studio-model-pick')[0].onchange.call(pick);
    // Left by its ×: Image as it was, its model and its prompt.
    body.find('studio-finish')[0].find('studio-slot-remove')[0].onclick();
    assert.deepEqual([body.find('studio-finish').length, goWord(), page.prompt().value, body.find('studio-model-name')[0]?.textContent ?? body.find('studio-model-pick')[0]?.value], [0, 'Créer', 'un phare au loin', 'Image']);
    // Left by its button pressed again, and by another page of the Studio.
    rail('upscale').onclick();
    rail('upscale').onclick();
    assert.equal(body.find('studio-finish').length, 0);
    rail('upscale').onclick();
    page.mode('video');
    page.mode('image');
    assert.equal(body.find('studio-finish').length, 0);
    // Made: the take, the model of the page named, its factor (× 4 chosen before: the page starts again from × 2).
    rail('upscale').onclick();
    body.find('studio-finish-chip')[1].onclick();
    await body.find('studio-go')[0].onclick();
    await settle();
    const [, action] = sent().at(-1);
    assert.equal(action.name, 'upscale');
    assert.deepEqual(action.arguments, { source: { output: 'a' }, workflow: 'sv', intention: 'Agrandir l’image.', scale: 4 });
    assert.deepEqual(seen, [
      [true, 1, '/a.png'],
      [
        ['library-tile montage-take is-coming', '2'],
        ['library-tile montage-take', '1'],
      ],
    ]);
    // Its page left, the take agrandie on the screen, (0.6.600) first in the Prises.
    assert.equal(body.find('studio-finish').length, 0);
    assert.equal(screenOf(body.find('studio-frame-result')[0]).src, '/u.png');
    assert.deepEqual(prises(page).map(tile => tile.dataset.id), ['u', 'a']);
  } finally {
    restore();
  }
});

test('(0.6.256) « Animer » always starts the video from the image: its Début with the first model that takes one, on the screen at half its light, its format greyed, the cursor in the prompt', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    // The first video model takes subjects only: the picture goes to the next one, which starts from it.
    subjects = { id: 'h3', name: 'MiniMax H3', verb: 'create_video', limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true, roles: { reference: { count: 3, media: ['image'], many: true } } };
  // (0.6.261) Refused the first time, made the second.
  let tried = 0;
  const page = await studioPage(
    { create_image: [image], create_video: [subjects, wanStudio()] },
    {
      'tools/actions': () => ({ animate: ['image'] }),
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => {
        if (!tried++) return { id: 'j', state: 'error', error: 'rien' };
        const record = { id: 'v', conversationId: 'c1', mediaType: 'video', workflowId: 'wan', prompt: 'la mer monte', outputs: [{ originalUrl: '/v.mp4', thumbUrl: '/v.jpg', take: 2 }] };
        page.runs.unshift(record);
        return { id: 'j', state: 'done', record };
      },
    },
    { runs: [{ id: 'a', conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', take: 1, width: 768, height: 1344 }] }] },
  );
  const { body, restore } = page;
  const start = () => body.find('studio-slot').find(tile => tile.dataset.slot === 'start_image-0')?.children[0]?.children[0]?.src ?? null,
    // (0.6.600) The format under the screen, its list.
    format = () => body.find('studio-bar-format')[0],
    // (0.6.600) « − 1 + » at the left of « Créer » (« × n ⌄ » before).
    tries = () => body.find('studio-tries')[0],
    count = () => tries().find('studio-tries-count')[0].textContent;
  try {
    await settle();
    // « 3 » in Image: back to one in Vidéo.
    tries().children[2].onclick();
    tries().children[2].onclick();
    assert.equal(count(), '3');
    body.find('studio-bar-acts')[0].find('output-action-animate')[0].onclick();
    assert.equal(body.dataset.mode, 'video');
    assert.equal(body.find('studio-model-pick')[0].value, 'wan');
    assert.deepEqual([start(), count()], ['/a.png', '1']);
    // On the screen: the picture at half its light, « DÉBUT » at its top left; no actions under it (no take on it).
    assert.equal(body.find('studio-frame-start')[0]?.src, '/a.png');
    assert.equal(body.find('studio-frame-label')[0].textContent, 'DÉBUT');
    assert.deepEqual(body.find('studio-bar-acts')[0].children, []);
    // Its format, greyed and why; the prompt waits for the movement.
    assert.deepEqual(
      [format().value, format().disabled, format().title],
      ['9:16', true, 'Le format suit l’image de début.'],
    );
    chooseFormat(body, '16:9');
    assert.equal(format().value, '9:16');
    assert.equal(page.prompt().placeholder, 'Décrivez le mouvement…');
    // A prompt written before in Vidéo is kept.
    page.mode('image');
    page.mode('video');
    page.prompt().value = 'la mer monte';
    page.prompt().oninput();
    page.mode('image');
    body.find('studio-bar-acts')[0].find('output-action-animate')[0].onclick();
    assert.equal(page.prompt().value, 'la mer monte');
    // (0.6.261) Refused: the picture stays on the screen under « DÉBUT », its format greyed (it went as the video left).
    await body.find('studio-go')[0].onclick();
    await settle();
    assert.deepEqual([body.find('studio-frame-start').length, body.find('studio-frame-label')[0]?.textContent, body.find('studio-error')[0]?.textContent], [1, 'DÉBUT', 'rien']);
    assert.equal(format().disabled, true);
    // Made: the screen is the take's again (the picture stays its Début).
    await body.find('studio-go')[0].onclick();
    await settle();
    assert.deepEqual([body.find('studio-frame-start').length, start()], [0, '/a.png']);
  } finally {
    restore();
  }
});

test('(0.6.256) « Interpoler » prepares its page as Agrandir: « À interpoler », « Images » × 2 · × 4 and the images a second it gives', async () => {
  const rife = {
    id: 'rife',
    name: 'Interpoler (RIFE 4.26)',
    media: 'video',
    verb: 'interpolate',
    roles: { source: { count: 1, media: ['video'], required: true } },
    settings: [],
    finish: { key: 'multiplier', choices: [2, 4], standard: 2 },
  };
  const page = await studioPage(
    { create_image: [], create_video: [wanStudio()], interpolate: [rife] },
    { 'tools/actions': () => ({ interpolate: ['video'] }), 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    { runs: [{ id: 'c', conversationId: 'c1', mediaType: 'video', prompt: 'la mer', parameters: { fps: 24, frames: 121 }, outputs: [{ originalUrl: '/c.mp4', take: 4 }] }] },
  );
  const { body, asked, restore } = page;
  try {
    page.mode('video');
    await settle();
    body.find('studio-bar-acts')[0].find('output-action-interpolate')[0].onclick();
    assert.equal(body.find('studio-finish')[0].find('studio-piece-word')[0].textContent, 'À interpoler');
    assert.equal(body.find('studio-prompt-field')[0].title, 'Interpoler n’a pas besoin de prompt.');
    // Lit without a prompt: it needs none.
    assert.deepEqual([body.find('studio-go-label')[0].textContent, body.find('studio-go')[0].disabled, page.prompt().value], ['Interpoler', false, '']);
    assert.match(body.find('studio-go')[0].title, /^Interpoler \((Ctrl|⌘)\+Entrée\)$/);
    assert.equal(body.find('studio-finish-line')[0].children[0].textContent, 'Images');
    assert.equal(body.find('studio-finish-result')[0].textContent, '48 images par seconde');
    body.find('studio-finish-chip')[1].onclick();
    assert.equal(body.find('studio-finish-result')[0].textContent, '96 images par seconde');
    await body.find('studio-go')[0].onclick();
    await settle();
    const [, action] = asked.findLast(([route]) => route === 'tools/action');
    assert.deepEqual([action.name, action.arguments], ['interpolate', { source: { output: 'c' }, workflow: 'rife', intention: 'Rendre la vidéo plus fluide.', multiplier: 4 }]);
    // Not made: its page stays, its reason said.
    assert.deepEqual([body.find('studio-finish').length, body.find('studio-error')[0]?.textContent], [1, 'rien']);
  } finally {
    restore();
  }
});

test('(0.6.261) the size the page Agrandir says is the one its engine makes: SeedVR2 held to 8192, Real-ESRGAN reduced to an even side, a half rounded as Python does', async () => {
  const { roundHalfEven } = await import('../public/studio.mjs');
  assert.deepEqual([4680.5, 4681.5, 803.5, 2.4, 2.6].map(roundHalfEven), [4680, 4682, 804, 2, 3]);
  const finishing = (id, name, media, finish) => ({ id, name, media, verb: 'upscale', roles: { source: { count: 1, media: [media], required: true } }, settings: [], finish }),
    seedvr = finishing('sv', 'Upscale SeedVR2', 'image', { key: 'scale', choices: [2, 4], standard: 2, maxSide: 8192 }),
    clips = finishing('ev', 'Upscale vidéo (Real-ESRGAN ×2)', 'video', { factor: 2, maxSide: 3840, even: true });
  const page = await studioPage(
    { create_image: [still], create_video: [wanStudio()], upscale: [clips, seedvr] },
    { 'tools/actions': () => ({ upscale: ['image', 'video'] }) },
    {
      runs: [
        { id: 'a', conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', take: 1, width: 2688, height: 1536 }] },
        { id: 'c', conversationId: 'c1', mediaType: 'video', workflowId: 'wan', prompt: 'la mer', outputs: [{ originalUrl: '/c.mp4', thumbUrl: '/c.jpg', take: 2, width: 3440, height: 1440 }] },
      ],
    },
  );
  const { body, restore } = page;
  const size = () => body.find('studio-finish-result')[0]?.textContent,
    upscale = () => body.find('studio-bar-acts')[0].find('output-action-upscale')[0].onclick();
  try {
    await settle();
    upscale();
    // × 2: 5376 × 3072, under 8192, as it is; × 4: 10752 × 6144 held to 8192 (8192 × 4681.14…), as SeedVR2 makes it.
    assert.equal(size(), '5376 × 3072');
    body.find('studio-finish-chip')[1].onclick();
    assert.equal(size(), '8192 × 4681');
    // A clip of 3440 × 1440, × 2, held to 3840: 1607.4 brought to an even side, 1608 (1607 said before).
    page.mode('video');
    await settle();
    upscale();
    assert.equal(size(), '3840 × 1608');
  } finally {
    restore();
  }
});

test('(0.6.261) « Animer »: the nearest format the model makes for a picture of none of the list, « DÉBUT » for a file put on the screen too', async () => {
  const be = value => {
      const bytes = Buffer.alloc(4);
      bytes.writeUInt32BE(value);
      return bytes;
    },
    chunk = (type, data) => Buffer.concat([be(data.length), Buffer.from(type, 'ascii'), data, be(0)]),
    photo = new File([Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', Buffer.alloc(13)), chunk('IEND', Buffer.alloc(0))])], 'photo.png', { type: 'image/png' });
  const page = await studioPage(
    { create_image: [still], create_video: [wanStudio()] },
    {
      'tools/actions': () => ({ animate: ['image'] }),
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
    { runs: [{ id: 'a', conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', take: 1, width: 1280, height: 800 }] }], project: () => 'p1' },
  );
  const { body, asked, restore } = page;
  const format = () => body.find('studio-bar-format')[0],
    animate = () => body.find('studio-bar-acts')[0].find('output-action-animate')[0].onclick(),
    // (The size chosen in the Studio goes with its changes to the plan.)
    sentSize = () => asked.findLast(([route]) => route === 'tools/revise')?.[1].edits ?? {};
  try {
    await settle();
    // Vidéo in 9:16 before.
    page.mode('video');
    chooseFormat(body, '9:16');
    page.mode('image');
    // A picture of 1280 × 800 (16:10, none of the list): the nearest format the model makes, 3:2 (9:16 kept before).
    animate();
    assert.equal(body.dataset.mode, 'video');
    page.prompt().value = 'la mer monte';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    await settle();
    const sent = sentSize();
    assert.equal(sent.width / sent.height, 3 / 2, JSON.stringify(sent));
    // A file of the computer put on the screen of Image (kept as a reference of the project): « DÉBUT » as for a take.
    page.mode('image');
    body.find('studio-stage')[0].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [photo], types: ['Files'] } });
    for (let tries = 0; tries < 40 && screenOf(body.find('studio-frame-result')[0])?.src !== '/preview/photo.png'; tries++) await settle();
    assert.equal(screenOf(body.find('studio-frame-result')[0])?.src, '/preview/photo.png');
    animate();
    assert.deepEqual(
      [body.dataset.mode, body.find('studio-frame-start')[0]?.src, body.find('studio-frame-label')[0]?.textContent, body.find('studio-bar-acts')[0].children.length, page.prompt().placeholder],
      ['video', '/preview/photo.png', 'DÉBUT', 0, 'Décrivez le mouvement…'],
    );
    // Its format, 16:9 (the file is of 1280 × 720), greyed and why.
    assert.deepEqual(
      [format().value, format().disabled, format().title],
      ['16:9', true, 'Le format suit l’image de début.'],
    );
  } finally {
    restore();
  }
});

test('(0.6.261) a take of the Chat made larger keeps the draft of Image as it is; the page Agrandir of a take is left once another take comes on its screen', async () => {
  const seedvr = { id: 'sv', name: 'Upscale SeedVR2', media: 'image', verb: 'upscale', roles: { source: { count: 1, media: ['image'], required: true } }, settings: [], finish: { key: 'scale', choices: [2, 4], standard: 2 } };
  let take = null;
  const page = await studioPage(
    { create_image: [still], upscale: [seedvr] },
    { 'tools/actions': () => ({ upscale: ['image'] }) },
    { runs: [{ id: 'a', conversationId: 'c1', workflowId: 'w', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', take: 1, width: 1024, height: 1024 }] }], extra: { making: () => take } },
  );
  const { body, studio, restore } = page;
  globalThis.document.body.dataset = { view: 'studio' };
  const source = () => body.find('studio-slot').find(tile => tile.dataset.slot === 'source_image-0' && tile.className.includes('is-filled'));
  try {
    await settle();
    page.prompt().value = 'mon brouillon';
    page.prompt().oninput();
    // Asked in the Chat, followed here: Image, its draft as it was (lot 4 emptied its prompt for the whole take).
    const request = {
      requestId: 'q',
      approvalToken: 't',
      tool: 'upscale',
      mediaType: 'image',
      workflowName: 'Upscale SeedVR2',
      call: { id: 'call', type: 'function', function: { name: 'upscale', arguments: '{}' } },
      plan: { parameters: { scale: 2 }, references: [{ role: 'source_image', output_id: 'a' }], editable: { parameters: [], references: [] } },
    };
    take = chatTakeOf(request, { label: 'Agrandissement…' });
    studio.watch();
    assert.equal(studio.busy(), true);
    assert.deepEqual([body.dataset.mode, page.prompt().value, source()], ['image', 'mon brouillon', undefined]);
    Object.assign(take, { running: false, ended: { type: 'failed', record: null, message: 'rien' } });
    studio.watch();
    assert.equal(studio.busy(), false);
    // The page Agrandir of the take 1 open, a take of the Chat comes on the screen (PRISE 2): the page is left.
    body.find('studio-bar-acts')[0].find('output-action-upscale')[0].onclick();
    assert.equal(body.find('studio-finish').length, 1);
    const made = { id: 'b', conversationId: 'c1', workflowId: 'w', prompt: 'un bateau', outputs: [{ originalUrl: '/b.png', take: 2, width: 1024, height: 1024 }] };
    take = chatTakeOf({ ...request, requestId: 'q2', tool: 'create_image', workflowName: 'Autre' }, { label: 'Génération…' });
    studio.watch();
    page.runs.unshift(made);
    Object.assign(take, { running: false, ended: { type: 'done', record: made, message: '' } });
    studio.watch();
    for (let tries = 0; studio.screenTake()?.take !== 2 && tries < 40; tries++) await settle();
    assert.deepEqual(studio.screenTake(), { take: 2, media: 'image' });
    assert.deepEqual([body.find('studio-finish').length, body.find('studio-go-label')[0].textContent], [0, 'Créer']);
  } finally {
    restore();
  }
});

test('(0.6.261) the case of a clip without its miniature shows the sign of a clip, not a broken image (« À interpoler », « À prolonger »)', async () => {
  const rife = { id: 'rife', name: 'Interpoler (RIFE 4.26)', media: 'video', verb: 'interpolate', roles: { source: { count: 1, media: ['video'], required: true } }, settings: [], finish: { key: 'multiplier', choices: [2, 4], standard: 2 } };
  const page = await studioPage(
    { create_image: [], create_video: [wanStudio()], interpolate: [rife], extend_video: [{ ...wanStudio(), verb: 'extend_video' }] },
    { 'tools/actions': () => ({ interpolate: ['video'], extend_video: ['video'] }) },
    {
      runs: [{ id: 'c', conversationId: 'c1', mediaType: 'video', workflowId: 'wan', prompt: 'la mer', parameters: { fps: 24 }, outputs: [{ take: 4 }] }],
      pageAddress: 'http://127.0.0.1:8787/',
    },
  );
  const { body, restore } = page;
  const shown = piece => body.find(piece)[0].find('studio-slot-pick')[0].children.map(child => child.glyph ?? child.tag);
  try {
    page.mode('video');
    await settle();
    body.find('studio-bar-acts')[0].find('output-action-interpolate')[0].onclick();
    assert.deepEqual(shown('studio-finish'), ['video', 'span']);
    body.find('studio-finish')[0].find('studio-slot-remove')[0].onclick();
    body.find('studio-bar-acts')[0].find('output-action-extend')[0].onclick();
    assert.deepEqual(shown('studio-prolong'), ['video', 'span']);
  } finally {
    restore();
  }
});

test('(0.6.253) « Générer » greyed still answers: pressed or its keys, its reason in its bubble, the prompt lit with the cursor in it, or the case of the image missing; nothing is made', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
  // What a press lights: the field of the prompt, the case of the start image; where the cursor goes.
  const lit = [],
    focused = [],
    element = name => ({
      classList: { add: name2 => lit.push([name, name2]), remove() {} },
      focus: () => focused.push(name),
      offsetWidth: 0,
    }),
    field = element('prompt'),
    slot = element('start_image'),
    cursor = element('cursor'),
    querySelector = selector =>
      selector === '#studio-view .studio-prompt-field'
        ? field
        : selector === '#studio-view .studio-slot[data-slot="start_image-0"]'
          ? slot
          : selector === '#studio-prompt'
            ? cursor
            : null;
  const page = await studioPage(
    { create_image: [image], create_video: [wanStudio()] },
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    { querySelector },
  );
  const { body, asked, said, restore } = page;
  const go = () => body.find('studio-go')[0],
    started = () => asked.filter(([route]) => route === 'tools/action').length;
  try {
    // Nothing typed: greyed for the eye and screen readers (aria-disabled), not for the pointer: it still answers.
    assert.deepEqual([go().disabled, go().attributes['aria-disabled'], go().title], [true, 'true', 'Décrivez d’abord votre image.']);
    await go().onclick();
    await settle();
    assert.equal(started(), 0);
    assert.deepEqual([said, lit, focused], [['Décrivez d’abord votre image.'], [['prompt', 'is-called']], ['cursor']]);
    // Vidéo, its own words; a prompt typed, the start image missing: its keys light its case, not the prompt.
    page.mode('video');
    assert.equal(go().title, 'Décrivez d’abord votre vidéo.');
    page.prompt().value = 'Le vieux pêcheur lève les yeux.';
    page.prompt().oninput();
    lit.length = focused.length = 0;
    page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    await settle();
    assert.equal(started(), 0);
    assert.deepEqual([said.at(-1), lit, focused], ['Ajoutez l’image de début.', [['start_image', 'is-called']], []]);
    // A prompt in Image: lit, it generates, nothing said in a bubble.
    page.mode('image');
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    page.studio.render();
    assert.deepEqual([go().disabled, go().attributes?.['aria-disabled']], [false, undefined]);
    const before = said.length;
    await go().onclick();
    await settle();
    assert.deepEqual([started(), said.length], [1, before]);
  } finally {
    restore();
  }
});

// « 1/3 » beside « Générer ensuite » (0.6.466); one again on another page of the Studio; a failure ends the series.
test('(0.6.254) « 3 »: three takes one after the other, the same settings and a new seed for each', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
  let made = 0,
    fails = 0;
  const labels = [];
  const page = await studioPage(
    { create_image: [image], create_video: [wanStudio()] },
    {
      'tools/action': () => ({ requestId: 'q' + (made + 1), plan: { parameters: {} } }),
      'tools/execute': () => {
        // What « Créer » says while this one is made: « Créer ensuite », which try at its right (0.6.466).
        labels.push(
          ['studio-go-label', 'studio-go-percent'].map(name => page.body.find(name)[0]?.textContent).join(' '),
        );
        if (fails && made + 1 === fails) return { id: 'j', state: 'error', error: 'rien' };
        const record = { id: 'r' + ++made, conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: `/r${made}.png`, take: made }] };
        page.runs.unshift(record);
        return { id: 'j', state: 'done', record };
      },
    },
    { runs: [] },
  );
  const { body, asked, restore } = page;
  const sent = () => asked.filter(([route]) => route === 'tools/action').map(([, action]) => action.arguments),
    tries = () => body.find('studio-tries')[0],
    // (0.6.600, his choice 8 of 04/12) « − 1 + » at the left of « Créer » (« × n ⌄ » and its list before): the count
    // between one less and one more.
    count = () => tries().find('studio-tries-count')[0].textContent,
    choose = wanted => {
      while (Number(count()) < wanted) tries().children[2].onclick();
      while (Number(count()) > wanted) tries().children[0].onclick();
    };
  try {
    // 1 to 4: one less greyed at 1, one more at 4; (0.6.454) its number alone (no × before it).
    const steps = () => [tries().children[0].disabled, count(), tries().children[2].disabled];
    assert.deepEqual(steps(), [true, '1', false]);
    choose(4);
    assert.deepEqual(steps(), [false, '4', true]);
    tries().children[2].onclick();
    assert.equal(count(), '4');
    choose(3);
    assert.deepEqual(steps(), [false, '3', false]);
    // A seed named: the first take has it, the two others one each of their own.
    body.find('studio-more-pill')[0].onclick();
    const seed = body.find('studio-seed')[0].children[1];
    seed.value = '42';
    seed.oninput();
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    await settle();
    const seeds = sent().map(args => args.seed);
    assert.deepEqual([made, sent().map(args => args.prompt), seeds[0]], [3, ['un phare', 'un phare', 'un phare'], 42]);
    assert.ok(seeds.slice(1).every(value => Number.isSafeInteger(value) && value >= 0 && value !== 42), String(seeds));
    assert.notEqual(seeds[1], seeds[2]);
    assert.deepEqual(labels, ['Créer ensuite 1/3', 'Créer ensuite 2/3', 'Créer ensuite 3/3']);
    // Three takes in the Prises; the count stays for the next « Créer ».
    assert.deepEqual([page.runs.map(record => record.id), count()], [['r3', 'r2', 'r1'], '3']);
    // A failure: the series ends there, its reason said.
    fails = made + 2;
    await body.find('studio-go')[0].onclick();
    await settle();
    assert.deepEqual([made, sent().length, body.find('studio-error')[0]?.textContent], [4, 5, 'rien']);
    // Another page of the Studio, and back: one try again.
    page.mode('video');
    assert.equal(count(), '1');
    page.mode('image');
    assert.equal(count(), '1');
    // Chosen again, the same page chosen again: kept (only a visit).
    choose(2);
    page.mode('image');
    assert.equal(count(), '2');
  } finally {
    restore();
  }
});

// Another conversation opened, it goes on in its own (0.6.466, D9).
test('(0.6.260) a series ends at « Arrêter » pressed once its take is saved, or between two takes', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
  let made = 0,
    shown = 'c1',
    // What the take being asked does: its job as the server answers it, and a hand that presses meanwhile.
    asked = null,
    // Pressed when the Studio reads its takes again (its take saved, or just made and being put on its screen).
    onRead = null;
  const page = await studioPage(
    { create_image: [image] },
    {
      'tools/action': () => ({ requestId: 'q' + (made + 1), plan: { parameters: {} } }),
      'tools/execute': () => {
        const record = { id: 'r' + ++made, conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: `/r${made}.png`, take: made }] };
        page.runs.unshift(record);
        return asked?.(record) ?? { id: 'j', state: 'done', record };
      },
      // Stopped once its take was saved: the server ends it « cancelled », the take kept.
      'tools/job': () => ({ id: 'j', state: 'cancelled', record: page.runs[0] }),
    },
    { runs: [], conversation: () => shown, extra: { onRuns: () => onRead?.() } },
  );
  const { body, notices, restore } = page;
  const tries = () => body.find('studio-tries')[0],
    // (0.6.600, his choice 8 of 04/12) « − 1 + » at the left of « Créer » (« × n ⌄ » and its list before): the count
    // between one less and one more.
    count = () => tries().find('studio-tries-count')[0].textContent,
    choose = wanted => {
      while (Number(count()) < wanted) tries().children[2].onclick();
      while (Number(count()) > wanted) tries().children[0].onclick();
    },
    halt = () => {
      onRead = null;
      body.find('studio-stop')[0].onclick();
    },
    go = async () => {
      page.prompt().value = 'un phare';
      page.prompt().oninput();
      await body.find('studio-go')[0].onclick();
      // A take followed by the page waits 700 ms between two of its answers.
      await new Promise(resolve => setTimeout(resolve, 1000));
    };
  try {
    // Its take saved, then « Arrêter »: that take kept, no other one.
    choose(3);
    asked = record => ((onRead = halt), { id: 'j', state: 'running', record });
    await go();
    assert.deepEqual([made, page.runs.map(record => record.id), body.find('studio-go-label')[0].textContent], [1, ['r1'], 'Créer']);
    // Between two takes, the first being put on its screen: the second does not go. (0.6.466) Said, as any stop.
    asked = null;
    onRead = halt;
    await go();
    assert.deepEqual([made, body.find('studio-error')[0]?.textContent], [2, 'Génération arrêtée.']);
    // (0.6.466, D9) Another conversation opened while the first take is made: the series goes on in its own, the
    // Studio held there meanwhile (« Studio occupé »), and the other one's at its end. Nothing to say.
    assert.equal(count(), '3');
    const away = [];
    asked = record => {
      shown = 'c2';
      page.studio.conversationChanged();
      away.push(body.find('studio-away').length);
      return { id: 'j', state: 'done', record };
    };
    await go();
    const where = page.asked.filter(([route]) => route === 'tools/action').slice(-3);
    assert.deepEqual(
      [made, where.map(([, action]) => action.conversationId), away],
      [5, ['c1', 'c1', 'c1'], [1, 1, 1]],
    );
    // (0.6.624) Its three versions say their request (`versions`, the same for the three, another for the request
    // before): one pile in the Archives.
    const versions = where.map(([, action]) => action.versions),
      [first] = page.asked.find(([route]) => route === 'tools/action').slice(1);
    assert.ok(typeof versions[0] === 'string' && versions[0].length > 0, String(versions[0]));
    assert.deepEqual(versions, [versions[0], versions[0], versions[0]]);
    assert.notEqual(first.versions, versions[0]);
    assert.ok(!notices.some(text => /Série arrêtée/.test(text)), notices.join(' | '));
    assert.deepEqual([page.studio.holds(), body.find('studio-away').length], [false, 0]);
  } finally {
    restore();
  }
});

test('(0.6.260) « − 1 + » is at one and greyed where « Créer » makes one take (the page Agrandir, a proposal of Moodix AI), and back to one whatever changes the page', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    seedvr = { id: 'sv', name: 'Upscale SeedVR2', media: 'image', verb: 'upscale', roles: { source: { count: 1, media: ['image'], required: true } }, settings: [], finish: { key: 'scale', choices: [2, 4], standard: 2 } };
  const clip = { id: 'c', conversationId: 'c1', mediaType: 'video', workflowId: 'wan', prompt: 'la mer', outputs: [{ originalUrl: '/c.mp4', take: 2, width: 832, height: 480 }] };
  const page = await studioPage(
    { create_image: [image], create_video: [wanStudio()], upscale: [seedvr] },
    {
      'tools/actions': () => ({ upscale: ['image'] }),
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
    { runs: [clip, { id: 'a', conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', take: 1, width: 1024, height: 1024 }] }] },
  );
  const { body, asked, said, restore } = page;
  const tries = () => body.find('studio-tries')[0],
    // (0.6.600, his choice 8 of 04/12) « − 1 + » at the left of « Créer » (« × n ⌄ » and its list before): the count
    // between one less and one more.
    count = () => tries().find('studio-tries-count')[0].textContent,
    choose = wanted => {
      while (Number(count()) < wanted) tries().children[2].onclick();
      while (Number(count()) > wanted) tries().children[0].onclick();
    },
    sent = () => asked.filter(([route]) => route === 'tools/action'),
    held = () => [count(), tries().children[0].disabled, tries().children[2].disabled, tries().title];
  try {
    await settle();
    page.mode('image');
    choose(3);
    // The page Agrandir: at one, greyed, why in its bubble; one enlargement.
    body.find('studio-bar-acts')[0].find('output-action-upscale')[0].onclick();
    const once = 'Agrandir fait une seule prise : la même prise agrandie deux fois donne la même image.';
    assert.deepEqual(held(), ['1', true, true, once]);
    tries().children[2].onclick();
    await settle();
    assert.deepEqual([count(), said.at(-1)], ['1', once]);
    await body.find('studio-go')[0].onclick();
    await settle();
    assert.deepEqual(sent().map(([, action]) => action.name), ['upscale']);
    // « Afficher dans le Studio » of a clip: another page, one try again.
    body.find('studio-finish')[0].find('studio-slot-remove')[0].onclick();
    choose(3);
    page.studio.show(clip);
    assert.equal(count(), '1');
  } finally {
    restore();
  }
  // Under a proposal of Moodix AI: at one, greyed; made, still one.
  const { clip: model, request } = proposalOf();
  const proposed = await studioPage({ create_video: [model] }, {});
  try {
    proposed.mode('video');
    const pick = () => proposed.body.find('studio-tries')[0];
    pick().children[2].onclick();
    pick().children[2].onclick();
    assert.equal(pick().find('studio-tries-count')[0].textContent, '3');
    // (0.6.820) « − » and « + » are icons alone: their words in their bubble.
    assert.deepEqual([pick().children[0].title, pick().children[2].title], ['Une version de moins', 'Une version de plus']);
    const answer = proposed.studio.propose(request, new AbortController().signal);
    await settle();
    assert.deepEqual(
      [pick().find('studio-tries-count')[0].textContent, pick().children[2].disabled, pick().title],
      ['1', true, 'Une proposition de Moodix AI se génère une fois.'],
    );
    proposed.studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    proposed.restore();
  }
});

// (0.6.600) « × n ⌄ » and its list are gone (« − 1 + », his choice 8 of 04/12): no list to close once a creation goes.

test('(0.6.260) « Libérer le GPU » is in the glass of « Générer », as before 0.6.253', async () => {
  const page = await studioPage({ create_video: [wanStudio()] }, {}, { extra: { gpuBlocked: () => true } });
  try {
    page.mode('video');
    const group = page.body.find('studio-go-group')[0],
      [glass] = group.children;
    assert.deepEqual([group.children.length, glass.className, glass.children.map(child => child.className)], [1, 'studio-go-glass', ['studio-go studio-recover']]);
  } finally {
    page.restore();
  }
});

test('(0.6.463) the card held after a take that was made: neither « Échec » nor « Rien n’a été enregistré »', async () => {
  // (The engine could not say the card was free again after a retouch that had worked, 8 MiB left there: the Studio
  // said « ÉCHEC … Rien n’a été enregistré » over a take that was in its Sortie.)
  let made = true;
  const held = { gpuBlocked: () => true, gpuMade: () => made };
  const page = await studioPage({ create_video: [wanStudio()] }, {}, { extra: held });
  const { body, restore } = page;
  const shown = () => [
    body.find('studio-failed-chip').length,
    body.find('studio-held-kicker')[0]?.textContent,
    body.find('studio-held-text')[0]?.children.map(line => line.textContent),
  ];
  try {
    page.mode('video');
    assert.deepEqual(shown(), [
      0,
      'Carte prise',
      ['La carte graphique est restée prise par la dernière génération.', ' La prise est faite : elle est dans les Prises.'],
    ]);
    // « Libérer le GPU » is still the only thing to do.
    assert.match(body.find('studio-go')[0].className, /studio-recover/);
    // Nothing made: as before.
    made = false;
    page.studio.render();
    assert.deepEqual(shown(), [
      1,
      'Arrêtée',
      ['La carte graphique est restée prise par la dernière génération.', ' Rien n’a été enregistré.'],
    ]);
  } finally {
    restore();
  }
});

test('(0.6.456) the card held after a take that failed: the Studio says why under its screen, held and once free', async () => {
  const image = {
    id: 'w',
    name: 'Image',
    roles: {},
    limits: sizes,
    direct: true,
    size: { width: 1024, height: 1024 },
    settings: [],
    seeded: true,
  };
  const cause = 'La carte graphique n’a pas assez de mémoire pour cette image (1024 × 1024).';
  // As the server says it (lib/tool-runtime.mjs, #handBackGpu), and its status while the card is held (app.js).
  const error = `${cause} Libération du moteur de génération non confirmée : GPU cleanup incomplete`;
  let held = false;
  const page = await studioPage(
    { create_image: [image] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error }),
    },
    { extra: { gpuBlocked: () => held, gpuError: () => (held ? error : '') } },
  );
  const { body, restore } = page;
  const veil = () => body.find('studio-held-text')[0]?.children.map(line => line.textContent) ?? null,
    lines = () => body.find('studio-error').map(line => line.textContent);
  try {
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    await settle();
    // The engine did not say it let the card go: « ÉCHEC » and what holds the card on the screen (54), and under it
    // why the take failed, as for any failure, without what the server added for the card held. (A screen of 9:16 is
    // 150 px wide at 1280 × 720: the reason went out of it.)
    held = true;
    page.studio.render();
    assert.equal(body.find('studio-failed-chip')[0]?.textContent, 'Échec');
    assert.deepEqual(veil(), [
      'La carte graphique est restée prise par la dernière génération.',
      ' Rien n’a été enregistré.',
    ]);
    assert.deepEqual(lines(), [cause]);
    // « Libérer le GPU » did: the same reason, alone.
    held = false;
    page.studio.render();
    assert.deepEqual([veil(), lines()], [null, [cause]]);
  } finally {
    restore();
  }
});

test('(0.6.253) while the chat answers, « Générer » waits greyed with its reason, and comes back at its end; Moodix AI stays at hand', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
  const reason = 'Attendez la fin de la réponse en cours.';
  let busy = reason,
    opened = 0;
  const page = await studioPage(
    { create_image: [image] },
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    { openAgent: () => opened++, extra: { blocked: () => busy } },
  );
  const { body, asked, said, notices, restore } = page;
  const go = () => body.find('studio-go')[0],
    started = () => asked.filter(([route]) => route === 'tools/action').length;
  try {
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    page.studio.render();
    assert.deepEqual([go().disabled, go().title], [true, reason]);
    await go().onclick();
    await settle();
    assert.deepEqual([started(), said.at(-1), notices], [0, reason, []]);
    // (0.6.600) At the top left of the page.
    page.page['atelier-agent'].children[0].onclick();
    assert.equal(opened, 1);
    // The answer ended: told by the page (busyChanged), the Studio is drawn again, « Générer » lit.
    busy = '';
    page.studio.busyChanged();
    assert.equal(go().disabled, false);
    assert.match(go().title, GO_READY);
    await go().onclick();
    await settle();
    assert.equal(started(), 1);
    // The chat answers again (a message sent from the Chat, the Studio drawn): greyed again, at once.
    busy = reason;
    page.studio.busyChanged();
    assert.deepEqual([go().disabled, go().title], [true, reason]);
  } finally {
    restore();
  }
});

test('« Enrichir le prompt » names the family of the model in hand: Qwen-Image-Edit is asked an instruction (0.6.282)', async () => {
  const edit = {
    id: 'q',
    name: 'Qwen-Image-Edit',
    family: 'qwen_image_edit',
    roles: { source: { count: 1, media: ['image'], required: true } },
    limits: sizes,
    size: { width: 1024, height: 1024 },
    settings: [],
    seeded: true,
  };
  const studio = await studioPage(
    { create_image: [edit] },
    { 'studio/enrich': () => ({ prompt: 'Make the car of Picture 1 red; the rest stays as it is.' }) },
  );
  const { body, asked, restore } = studio;
  try {
    studio.prompt().value = 'la voiture en rouge';
    studio.prompt().oninput();
    await body.find('studio-enrich-go')[0].onclick();
    assert.deepEqual(asked.find(([route]) => route === 'studio/enrich')[1], {
      prompt: 'la voiture en rouge',
      verb: 'create_image',
      family: 'qwen_image_edit',
    });
    assert.equal(studio.prompt().value, 'Make the car of Picture 1 red; the rest stays as it is.');
  } finally {
    restore();
  }
});

test('« Améliorer le prompt » rewrites what is typed, which can be taken back; three LoRAs at most', async () => {
  const image = {
    id: 'w',
    name: 'Image',
    styled: true,
    roles: {},
    limits: sizes,
    direct: true,
    size: { width: 1024, height: 1024 },
    settings: [],
    seeded: true,
  };
  // The chat model answers when the test says (answer): meanwhile, the wand says it is at work.
  let answer = null;
  const studio = await studioPage(
    { create_image: [image] },
    {
      'studio/enrich': ({ prompt }) =>
        new Promise(resolve => (answer = () => resolve({ prompt: 'A lighthouse at dusk. (' + prompt + ')' }))),
    },
  );
  const { body, asked, restore } = studio;
  try {
    const wand = () => body.find('studio-enrich-go')[0];
    // « Enrichir », the word of the Bobine too (21/11). (0.6.600, PlanVideo, his choice 9 of 04/12) « Améliorer le
    // prompt », two sparks: its name for screen readers, in it and on it.
    assert.deepEqual(
      [wand().children.at(-1).textContent, wand().attributes['aria-label'], wand().children[0].glyph],
      ['Améliorer le prompt', 'Améliorer le prompt', 'sparks'],
    );
    // Fewer than three letters: the wand waits, and says why.
    assert.equal(wand().disabled, true);
    assert.equal(wand().title, 'Écrivez d’abord quelques mots');

    // Nothing typed: nothing is asked of the model.
    await wand().onclick();
    assert.equal(asked.filter(([route]) => route === 'studio/enrich').length, 0);
    assert.match(body.find('studio-error')[0].textContent, /quelques mots/);
    studio.prompt().value = 'un';
    studio.prompt().oninput();
    await wand().onclick();
    assert.equal(asked.filter(([route]) => route === 'studio/enrich').length, 0);

    studio.prompt().value = 'un phare';
    studio.prompt().oninput();
    // Ready: it says what it does, and its keys.
    studio.studio.render();
    assert.match(wand().title, /^Améliorer le prompt avec Moodix AI \((Ctrl|⌘)\+E\)$/);
    const asking = body.find('studio-enrich-go')[0].onclick();
    await settle();
    // At work: greyed, its name and its tooltip say what Moodix AI is doing.
    assert.deepEqual(
      [wand().children.at(-1).textContent, wand().attributes['aria-label'], wand().title, wand().disabled],
      ['Amélioration du prompt…', 'Amélioration du prompt…', 'Moodix AI enrichit votre texte…', true],
    );
    answer();
    await asking;
    assert.deepEqual(asked.find(([route]) => route === 'studio/enrich')[1], {
      prompt: 'un phare',
      verb: 'create_image',
    });
    assert.equal(studio.prompt().value, 'A lighthouse at dusk. (un phare)');
    // What was typed is one click away.
    const back = body.find('studio-enrich')[0].children.find(child => child.className === 'studio-link');
    back.onclick();
    assert.equal(studio.prompt().value, 'un phare');
    assert.equal(body.find('studio-enrich')[0].children.length, 1);

    // The seed is rare: (0.6.600) in the window of the Réglages, under its icon named for screen readers (« Plus de
    // réglages » before), closed at first.
    const [more] = body.find('studio-more-pill');
    assert.equal(more.attributes['aria-label'], 'Réglages de Image');
    assert.equal(body.find('studio-rare')[0].hidden, true);
    more.onclick();
    assert.equal(body.find('studio-rare')[0].hidden, false);
    assert.equal(body.find('studio-seed').length, 1);
    // (0.6.206, captures 110 and 111) Its lines in a window of glass named as its pill, not in a block of the
    // column: (0.6.600) nothing grows when it opens; « Enregistrer » at its top.
    // (Shown above the page once it is laid out, showMore: hidden in the line until then.)
    const [pane] = body.find('studio-more-window');
    assert.deepEqual(
      [pane.className, pane.attributes.role, pane.attributes['aria-label'], pane.children.map(part => [part.className, part.hidden])],
      [
        'glass-menu studio-more-window studio-settings-window',
        'dialog',
        'Réglages de Image',
        [
          ['studio-settings-top', undefined],
          ['studio-rare', false],
        ],
      ],
    );
    assert.deepEqual(
      [body.find('studio-more-pill')[0].attributes['aria-haspopup'], body.find('studio-more-pill')[0].attributes['aria-expanded'], body.find('studio-more-pill')[0].className],
      ['dialog', 'true', 'studio-settings-pick studio-more-pill is-open'],
    );
    // The LoRAs in their own block: « LoRA · n / 3 », a line each, and no fourth.
    for (let added = 0; added < 3; added++) body.find('studio-lora-plus')[0].onclick();
    assert.equal(body.find('studio-lora-row').length, 3);
    assert.equal(body.find('studio-lora-count')[0].textContent, '· 3 / 3');
    assert.deepEqual(body.find('studio-lora-plus'), []);
    body.find('studio-lora-drop')[0].onclick();
    assert.equal(body.find('studio-lora-row').length, 2);
    assert.equal(body.find('studio-lora-plus').length, 1);
  } finally {
    restore();
  }
});

test('the wand says « Enrichir » everywhere (21/11), « Améliorer le prompt » in the Studio (04/12): its old words are nowhere in the application', async () => {
  // (0.6.198) Nor on the page Modèles, where the text encoder of the model rewrites the prompt: « Enrichir le
  // prompt avant chaque image », its « Consigne d’enrichissement »; « Prompt enrichi » on the page of a take
  // and for its setting (« Prompt amélioré », « Prompt enhance », « Expansion du prompt » before). (0.6.600, PlanVideo,
  // his choice 9 of 04/12) The wand of the Studio says « Améliorer le prompt » again (« Amélioration du prompt… » at
  // work): its words are no longer among the old ones.
  const { readFile, readdir } = await import('node:fs/promises'),
    root = new URL('../', import.meta.url),
    files = ['server.mjs', 'README.md'],
    old = /[Cc]onsigne d’amélioration|Prompt amélioré|Prompt enhance|Expansion du prompt|« Améliorer »|réécrit votre texte/;
  for (const folder of ['public/', 'lib/', 'scripts/'])
    for (const name of await readdir(new URL(folder, root)))
      if (/\.(m?js|css|html)$/.test(name)) files.push(folder + name);
  assert.ok(files.length > 100, 'the files of the application are read');
  const saying = [];
  for (const name of files) if (old.test(await readFile(new URL(name, root), 'utf8'))) saying.push(name);
  assert.deepEqual(saying, []);
});

test('(0.6.199) what a generation is doing never says « images de référence »: the page names a start, an end, a subject', async () => {
  // (« Préparation des images de référence… » for the start image of Wan 2.2 as for the subjects of MiniMax H3.)
  const { readFile, readdir } = await import('node:fs/promises'),
    root = new URL('../lib/', import.meta.url),
    saying = [];
  for (const name of await readdir(root)) if (/\.mjs$/.test(name) && /images? de référence/.test(await readFile(new URL(name, root), 'utf8'))) saying.push(name);
  assert.deepEqual(saying, []);
  assert.match(await readFile(new URL('tool-runtime.mjs', root), 'utf8'), /'encoding references': 'Préparation des images…',[\s\S]*'subjects found': 'Préparation des images…',/);
});

test('Ctrl+E improves the prompt from the Studio; an image pasted or dropped on its column goes to the first free slot', async () => {
  const video = {
    id: 'v',
    name: 'Clip',
    styled: true,
    limits: sizes,
    size: { width: 768, height: 448 },
    settings: [],
    seeded: true,
    exclusive: [['start_image', 'end_image'], ['reference']],
    roles: {
      start_image: { count: 1, media: ['image'] },
      end_image: { count: 1, media: ['image'] },
      reference: { count: 2, media: ['image'] },
    },
  };
  const studio = await studioPage(
    { create_video: [video], create_audio: [{ id: 's', name: 'Son', roles: {}, settings: [] }] },
    { 'studio/enrich': ({ prompt }) => ({ prompt: 'Better: ' + prompt }) },
  );
  const { page, body, asked, notices, restore, mode } = studio;
  try {
    mode('video');
    const improved = () => asked.filter(([route]) => route === 'studio/enrich').length,
      key = (overrides = {}) => ({ key: 'e', ctrlKey: true, preventDefault() {}, ...overrides });
    studio.prompt().value = 'un bateau';
    studio.prompt().oninput();
    // In the message box of the chat, Ctrl+E is not the Studio's.
    page['studio-view'].onkeydown(key({ target: { id: 'prompt' } }));
    await settle();
    assert.equal(improved(), 0);
    page['studio-view'].onkeydown(key());
    await settle();
    assert.equal(improved(), 1);
    assert.equal(studio.prompt().value, 'Better: un bateau');

    // Pasted, then dropped on the column: the first free slots, in their order.
    const write = body.find('studio-write')[0],
      file = name => ({ name, type: 'image/png' }),
      shown = () =>
        body
          .find('studio-slot')
          .map(tile => (tile.className.includes('is-filled') ? tile.children[0].children[0].src : ''));
    let stopped = 0;
    write.onpaste({ clipboardData: { files: [file('a.png')] }, preventDefault: () => stopped++ });
    await settle();
    assert.equal(stopped, 1, 'the image is not pasted as text');
    assert.deepEqual(shown(), ['/preview/a.png', '', '']);
    body.find('studio-write')[0].ondrop({ dataTransfer: { files: [file('b.png')] }, preventDefault() {} });
    await settle();
    // The references do not combine with a start image: the end takes it.
    assert.deepEqual(shown(), ['/preview/a.png', '/preview/b.png', '']);
    body.find('studio-write')[0].onpaste({ clipboardData: { files: [file('c.png')] }, preventDefault() {} });
    await settle();
    assert.equal(notices.at(-1), 'Toutes les cases d’images sont prises.');
    // Text pasted stays text.
    stopped = 0;
    body.find('studio-write')[0].onpaste({ clipboardData: { files: [] }, preventDefault: () => stopped++ });
    assert.equal(stopped, 0);
    // (0.6.331) Text that comes with a picture of itself (cells of Excel) too: the picture takes no case.
    const before = notices.length;
    body.find('studio-write')[0].onpaste({
      clipboardData: { files: [file('cells.png')], getData: type => (type === 'text/plain' ? 'a\tb' : '') },
      preventDefault: () => stopped++,
    });
    await settle();
    assert.deepEqual([stopped, notices.length], [0, before]);

    // A sound: no wand, and Ctrl+E does nothing.
    mode('audio');
    studio.prompt().value = 'pluie';
    studio.prompt().oninput();
    assert.deepEqual(body.find('studio-enrich-go'), []);
    page['studio-view'].onkeydown(key());
    await settle();
    assert.equal(improved(), 1);
  } finally {
    restore();
  }
});

test('the LoRAs of a model do not follow to a model of another family, and come back with theirs', async () => {
  const image = (id, name, family) => ({
    id,
    name,
    family,
    styled: true,
    roles: {},
    limits: sizes,
    direct: true,
    size: { width: 1024, height: 1024 },
    settings: [],
    seeded: true,
  });
  const studio = await studioPage(
    {
      create_image: [
        image('k', 'Krea 2', 'krea2'),
        image('k2', 'Krea 2 rétro', 'krea2'),
        image('m', 'MOSS Image', 'moss'),
      ],
    },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
  );
  const { body, asked, restore } = studio;
  try {
    const model = to => {
        const control = body.find('studio-model-pick')[0];
        control.value = to;
        control.onchange();
      },
      generate = async () => {
        studio.prompt().value = 'une affiche';
        studio.prompt().oninput();
        await body.find('studio-go')[0].onclick();
        await settle();
        return asked.filter(([route]) => route === 'tools/action').at(-1)[1];
      };
    body.find('studio-lora-plus')[0].onclick();
    body.find('studio-lora-plus')[0].onclick();
    assert.equal(body.find('studio-lora-row').length, 2);

    // Another workflow of the same family keeps them.
    model('k2');
    assert.equal(body.find('studio-lora-row').length, 2);

    // MOSS Image: none of Krea 2's LoRAs is shown, and none is sent.
    model('m');
    assert.equal(body.find('studio-lora-row').length, 0);
    assert.equal(body.find('studio-lora-count')[0].textContent, '· 0 / 3');
    const sent = await generate();
    assert.equal(sent.arguments.workflow ?? 'm', 'm');
    assert.equal(sent.styles, undefined);

    // One of its own, then back to Krea 2: each family finds its own again.
    body.find('studio-lora-plus')[0].onclick();
    model('k');
    assert.equal(body.find('studio-lora-row').length, 2);
    assert.equal((await generate()).styles.length, 2);
    model('m');
    assert.equal(body.find('studio-lora-row').length, 1);
  } finally {
    restore();
  }
});

/** A video workflow with three lengths and a proposal of Moodix AI for it. */
function proposalOf({ prompt = 'Un renard se lève', frames = 121 } = {}) {
  const clip = {
    id: 'v',
    name: 'Clip',
    roles: { start_image: { count: 1, media: ['image'] } },
    limits: sizes,
    size: { width: 768, height: 448 },
    final: { width: 1344, height: 768 },
    stages: true,
    seeded: true,
    lengths: { seconds: [121 / 24, 193 / 24, 241 / 24], standard: 121 / 24 },
    settings: [],
  };
  const request = {
    requestId: 'q',
    approvalToken: 't',
    tool: 'create_video',
    mediaType: 'video',
    workflowName: 'Clip',
    resolution: { width: 768, height: 448 },
    call: { id: 'call', type: 'function', function: { name: 'create_video', arguments: '{}' } },
    plan: {
      prompt,
      stage: 'draft',
      parameters: { prompt, width: 768, height: 448, frames, fps: 24, seed: 7 },
      editable: {
        prompt: true,
        stages: ['draft', 'final'],
        parameters: [
          { key: 'frames', type: 'integer', value: frames, choices: [121, 193, 241] },
          { key: 'width', type: 'integer', value: 768 },
          { key: 'height', type: 'integer', value: 448 },
          { key: 'seed', type: 'integer', value: 7 },
        ],
        references: [],
      },
      references: [],
    },
  };
  return { clip, request };
}

/** A suite of tool calls recorded (tests/fixtures), replayed without a language model. */
async function recordedProposal() {
  const { readFile } = await import('node:fs/promises');
  return JSON.parse(await readFile(new URL('./fixtures/moodix-ai-studio.json', import.meta.url), 'utf8'));
}
/** The Studio of the replay: LTX 2.5 after MiniMax H3 Omni, and the take 1 of the project. */
function replayStudio() {
  const ltx = {
      id: 'ltx',
      name: 'LTX 2.5',
      roles: {
        start_image: { count: 1, media: ['image'] },
        end_image: { count: 1, media: ['image'] },
        reference: { count: 2, media: ['image'] },
      },
      limits: sizes,
      size: { width: 768, height: 448 },
      stages: true,
      seeded: true,
      lengths: { seconds: [121 / 24, 145 / 24, 193 / 24], standard: 121 / 24 },
      settings: [],
    },
    minimax = { ...ltx, id: 'h3', name: 'MiniMax H3 Omni' },
    portrait = {
      id: 'd91877b3-e6e4-4cf8-ae95-49665e6aa1ae',
      prompt: 'Un portrait',
      outputs: [{ take: 1, thumbUrl: '/portrait.webp', originalUrl: '/portrait.png', width: 1024, height: 1024 }],
    };
  return { tools: { create_video: [minimax, ltx] }, runs: [portrait] };
}
const until = async (check, tries = 400) => {
  for (let at = 0; at < tries && !check(); at++) await new Promise(resolve => setTimeout(resolve, 2));
};
/** (0.6.539) What wears the light of Moodix AI on the page of a test: the keys of the fields it set. */
function litOf({ page }) {
  const walk = element => (Array.isArray(element?.children) ? [element, ...element.children.flatMap(walk)] : [element]);
  // (The bar of the modes is in the head of the screen, in the body: once.)
  const elements = new Set([page['studio-kinds'], ...walk(page['studio-body'])]);
  return [...elements].map(element => element?.dataset?.aiLit).filter(Boolean);
}
/** (0.6.539) A proposal set and waiting for the user: the Studio theirs again (not inert), its light on. */
const setAndWaiting = studio => () =>
  studio.studio.proposing() && studio.page['studio-view'].inert === false && litOf(studio).length > 0;

test('(0.6.539) a recorded proposal replayed: set at once, what its call named lit, « Générer » waits', async () => {
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  const studio = await studioPage(tools, {}, { runs, targets: true });
  const { body, asked, restore } = studio;
  try {
    const answer = studio.studio.propose(structuredClone(recorded.request), new AbortController().signal);
    await until(setAndWaiting(studio));
    // No pointer any more (the mock-up of 1/12): the mode, the model, the prompt, the take in its case, the
    // format, the length, all set at once, each wearing the light of Moodix AI, its Éclipse at the corner.
    assert.deepEqual(litOf(studio).sort(), ['duration', 'kind', 'model', 'prompt', 'ratio', 'slot:start_image-0']);
    assert.equal(body.find('ai-lit-mark').length, litOf(studio).length);
    assert.equal(body.find('ai-lit-mark')[0].dataset.tip, 'Réglé par Moodix AI');
    assert.equal(body.find('ai-lit-mark')[0].children[0].glyph, 'lit');
    assert.equal(studio.page['ai-cursor'], undefined);
    assert.equal(body.dataset.mode, 'video');
    assert.equal(studio.prompt().value, recorded.request.plan.prompt);
    assert.equal(body.find('studio-slot')[0].children[0].children[0].src, '/portrait.webp');
    // (0.6.861) The length of a video set by Moodix AI: the sliding pill wears the light, no bar.
    const duration = body.find('studio-span-time')[0];
    assert.equal(duration.attributes['aria-valuetext'], '06.04 S');
    // It waits, « Refuser » beside « Générer »; nothing starts by itself.
    assert.equal(body.find('studio-decline').length, 1);
    assert.equal(body.find('studio-shelf').length, 0);
    assert.equal(asked.filter(([route]) => route.startsWith('tools/')).length, 0);
    studio.studio.decline();
    assert.equal(await answer, 'deny');
    // Declined: nothing of it is lit any more.
    assert.deepEqual(litOf(studio), []);
  } finally {
    restore();
  }
});

test('a model that cannot do without a subject asks for « un sujet »; Moodix AI lays a take there « comme sujet » (0.6.190)', async () => {
  // (0.6.190) The case that receives a character, an object or a place is a « Sujet », no longer a « Référence »
  // (#ref and « Références du projet » are files, and keep their name).
  const omni = {
    id: 'omni',
    name: 'MiniMax H3 Omni',
    verb: 'create_video',
    limits: sizes,
    size: { width: 768, height: 448 },
    settings: [],
    seeded: true,
    roles: { reference: { count: 3, media: ['image'], many: true, required: true } },
  };
  const page = await studioPage({ create_video: [omni] }, {}, { querySelector: laidOutGo });
  try {
    page.mode('video');
    page.prompt().value = 'Le vieux pêcheur lève les yeux vers le large.';
    page.prompt().oninput();
    const [go] = page.body.find('studio-go');
    assert.deepEqual([go.disabled, go.title], [true, 'Ajoutez un sujet.']);
  } finally {
    page.restore();
  }
  // A take Moodix AI lays in that case: the case of the subject wears its light (0.6.539).
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  Object.assign(recorded.request.plan.references[0], { input: 'subject-1', role: 'msr_image', roleLabel: 'Sujet' });
  const replay = await studioPage(tools, {}, { runs, targets: true });
  try {
    const answer = replay.studio.propose(structuredClone(recorded.request), new AbortController().signal);
    await until(setAndWaiting(replay));
    assert.ok(litOf(replay).includes('slot:reference-0'), litOf(replay).join(' | '));
    assert.equal(replay.body.find('studio-references')[0].find('studio-slot')[0].children[0].children[0].src, '/portrait.webp');
    replay.studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    replay.restore();
  }
});

test('while Moodix AI sets the Studio nothing answers; set, a field changed loses its light alone', async () => {
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  const studio = await studioPage(tools, {}, { runs, targets: true });
  const { body, page, restore } = studio;
  const view = page['studio-view'];
  // (0.6.861) The duration of a video with three lengths: the sliding pill, no bar of Réglages.
  const duration = () => body.find('studio-span-time')[0];
  try {
    const answer = studio.studio.propose(structuredClone(recorded.request), new AbortController().signal);
    // Locked (inert: the page gives it no click, no key, no drop) until it is set, in one go.
    assert.equal(view.inert, true);
    const early = { closest: () => page['studio-kinds'] };
    view.listeners.input({ isTrusted: true, type: 'input', target: early });
    await until(setAndWaiting(studio));
    assert.equal(studio.prompt().value, recorded.request.plan.prompt);
    assert.equal(duration().attributes['aria-valuetext'], '06.04 S');
    assert.ok(litOf(studio).includes('kind'), 'a touch while it was set took nothing away');
    // Set: nothing is locked any more, the settings answer. (0.6.539) The field changed loses its light at once,
    // the others keep theirs; one changed by a script (not the user) keeps it until it is drawn again.
    assert.equal(view.inert, false);
    const onDuration = { closest: () => duration() };
    view.listeners.input({ isTrusted: false, type: 'input', target: onDuration });
    assert.ok(litOf(studio).includes('duration'));
    view.listeners.input({ isTrusted: true, type: 'input', target: onDuration });
    assert.deepEqual(litOf(studio).sort(), ['kind', 'model', 'prompt', 'ratio', 'slot:start_image-0']);
    // (0.6.861) By the keys of the pill: the length moves to the next one.
    duration().onkeydown({ key: 'ArrowRight', preventDefault() {} });
    assert.equal(duration().attributes['aria-valuetext'], '08.04 S');
    // Drawn again, what was changed stays out, the rest stays lit.
    studio.studio.render();
    assert.deepEqual(litOf(studio).sort(), ['kind', 'model', 'prompt', 'ratio', 'slot:start_image-0']);
    // Changed however it was (here the prompt written, then the Studio drawn): its light goes as it is drawn.
    studio.prompt().value = 'Un autre plan.';
    studio.prompt().oninput();
    studio.studio.render();
    assert.deepEqual(litOf(studio).sort(), ['kind', 'model', 'ratio', 'slot:start_image-0']);
    studio.studio.decline();
    assert.equal(await answer, 'deny');
    assert.equal(view.inert, false);
  } finally {
    restore();
  }
});

test('the Studio held by a proposal of another conversation answers none of its keys there (0.6.87)', async () => {
  // « Studio occupé » shown in the place of everything: Ctrl + Entrée still answered the proposal
  // waiting in the other conversation, a video started without being on screen.
  const { clip, request } = proposalOf();
  let shown = 'c1';
  const studio = await studioPage({ create_video: [clip] }, {}, { conversation: () => shown });
  const { body, restore } = studio;
  try {
    const answer = studio.studio.propose(request, new AbortController().signal);
    await settle();
    assert.equal(studio.studio.proposing(), true);
    shown = 'c2';
    studio.studio.conversationChanged();
    assert.equal(body.find('studio-away').length, 1);
    let answered = false;
    void answer.then(() => (answered = true));
    studio.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    await settle();
    assert.equal(answered, false);
    assert.equal(studio.studio.proposing(), true);
    // Back in its conversation: its keys answer it.
    shown = 'c1';
    studio.studio.conversationChanged();
    studio.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    assert.equal(await answer, 'once');
  } finally {
    restore();
  }
});

test('a take just made stays its conversation’s until it is on its screen: the status read meanwhile does not move it (0.6.87)', async () => {
  // Its takes read again while the page read its status (every 1.2 s, letGo): the Studio went to the
  // conversation shown, and the take of the other came on its screen.
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] };
  let shown = 'c1';
  const studio = await studioPage({ create_image: [image] }, {}, { conversation: () => shown });
  const { restore } = studio;
  try {
    // Followed again after a reload, held by its conversation; another one shown meanwhile.
    studio.studio.followAgain();
    shown = 'c2';
    studio.studio.conversationChanged();
    assert.equal(studio.studio.heldFor(), 'c1');
    const record = {
      id: 'r1',
      conversationId: 'c1',
      mediaType: 'image',
      workflowId: 'w',
      workflowName: 'Image',
      prompt: 'un phare',
      parameters: {},
      outputs: [{ originalUrl: '/r1.png', thumbUrl: '/r1.jpg', take: 9 }],
    };
    const done = studio.studio.settled({ record });
    studio.studio.letGo();
    assert.equal(studio.studio.heldFor(), 'c1', 'still its own while its take comes to its screen');
    await done;
    await settle();
    assert.equal(studio.studio.heldFor(), null, 'then the one shown');
    assert.equal(studio.studio.screenTake(), null, 'without the take of the other');
  } finally {
    restore();
  }
});

test('Moodix AI sets its proposal in the Studio and waits: « Générer » is the answer, with the user’s changes', async () => {
  const { clip, request } = proposalOf();
  const studio = await studioPage(
    { create_video: [clip] },
    { 'tools/revise': ({ edits }) => ({ requestId: 'q2', approvalToken: 't2', revised: edits }) },
  );
  const { body, asked, revealed, restore } = studio;
  try {
    assert.equal(studio.studio.accepts('create_video'), true);
    assert.equal(studio.studio.accepts('upscale'), false);
    const answer = studio.studio.propose(request, new AbortController().signal);
    await settle();
    // The Studio came on screen, in Vidéo, with what the pointer set.
    assert.equal(revealed.length, 1);
    assert.equal(body.dataset.mode, 'video');
    assert.equal(studio.prompt().value, 'Un renard se lève');
    // (0.6.861) The lengths of the model on the sliding pill, step by step: the one proposed,
    // written as it is made — no bar of Réglages.
    const duration = () => body.find('studio-span-time')[0];
    assert.equal(duration().attributes['aria-valuenow'], String(121 / 24));
    assert.equal(duration().attributes['aria-valuetext'], '05.04 S');
    assert.equal(studio.studio.proposing(), true);
    // Nothing starts by itself: the pointer stops on « Générer », beside a way to decline.
    assert.equal(asked.filter(([route]) => route.startsWith('tools/')).length, 0);
    assert.equal(body.find('studio-decline').length, 1);
    // The user lengthens it by the keys of the pill, then generates: the change goes first.
    const length = duration();
    length.onkeydown({ key: 'ArrowRight', preventDefault() {} });
    assert.equal(length.attributes['aria-valuetext'], '08.04 S');
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.deepEqual(asked.find(([route]) => route === 'tools/revise')[1], {
      requestId: 'q',
      approvalToken: 't',
      edits: { frames: 193 },
    });
    // The proposal now is the revised one, and the generation is followed by the chat turn.
    assert.equal(request.requestId, 'q2');
    assert.equal(studio.studio.proposing(), false);
    assert.equal(studio.studio.busy(), true);
    studio.studio.follow('Génération…', 0.42);
    // (0.6.540) Its summary in the place of the step while its take is made (the button says how far it is).
    assert.equal(body.find('studio-progress')[0].hidden, true);
    assert.equal(body.find('studio-explain').length, 1);
    await studio.studio.settled({ record: null, error: 'Mémoire insuffisante.' });
    assert.equal(studio.studio.busy(), false);
    assert.match(body.find('studio-error')[0].textContent, /Mémoire insuffisante/);
    // The seed drawn for the proposal was its own: a creation by hand draws again.
    assert.equal(body.find('studio-seed')[0].children[1].value, '');
  } finally {
    restore();
  }
});

test('while a take is made the Studio says beside its step how long since its go, as the server counts it (0.6.93)', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] };
  const studio = await studioPage({ create_image: [image] });
  const { body, restore } = studio;
  try {
    // A creation the server makes for a page reloaded since: its time is the server's, from the go.
    studio.studio.followAgain();
    const time = () => body.find('studio-elapsed')[0];
    assert.equal(time().textContent, '');
    assert.equal(time().attributes?.['aria-hidden'], 'true', 'not read aloud every second with the step');
    studio.studio.follow('Génération · 5/8', 0.42, null, { ms: 72000, running: true });
    assert.equal(time().textContent, '1 min 12 s');
    // Its file written: its time, which no longer moves.
    studio.studio.follow('Libération du moteur de génération…', 0.95, null, { ms: 73400, running: false });
    assert.equal(time().textContent, '1 min 13 s');
    await studio.studio.settled({ record: null, error: 'Mémoire insuffisante.' });
    assert.equal(body.find('studio-elapsed').length, 0, 'nothing in the making, no time');
    // The next one counts from its own go, not from the last one's.
    studio.studio.followAgain();
    studio.studio.follow('Génération · 1/8', 0.1, null, { ms: 3000, running: true });
    assert.equal(time().textContent, '3 s');
    await studio.studio.settled({ record: null, error: 'Arrêtée.' });
  } finally {
    restore();
  }
});

test('(0.6.200) while a take is made the bubble of « Générer » says its step and its time, the words of the line of the step', async () => {
  // (Check of 21/11, overload, problem 3: it said « Générer (Ctrl+Entrée) » under « EN COURS · 40 % ».) Said in
  // place as the step goes on, the button not drawn again; drawn again, the same words.
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    // (« Générer » as it is laid out, its bar too: progress() writes in it.)
    laidOut = selector => {
      const go = laidOutGo(selector);
      if (go) go.style.setProperty ??= () => {};
      return go;
    };
  const page = await studioPage({ create_image: [image] }, {}, { querySelector: laidOut });
  const { body, studio, restore } = page;
  try {
    const go = () => body.find('studio-go')[0],
      step = () => body.find('studio-progress')[0].textContent;
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    // Followed again after a reload: its step, its time not known yet.
    studio.followAgain();
    assert.deepEqual([step(), go().title], ['Génération en cours…', 'Génération en cours…']);
    const drawn = go();
    studio.follow('Génération · 5/8', 0.42, null, { ms: 72000, running: true });
    assert.deepEqual([go() === drawn, go().title], [true, 'Génération · 5/8 · 1 min 12 s']);
    // Drawn again: the words of its line, « Génération · 5/8 » and « 1 min 12 s ».
    studio.render();
    assert.deepEqual([step(), body.find('studio-elapsed')[0].textContent, go().title], ['Génération · 5/8', '1 min 12 s', 'Génération · 5/8 · 1 min 12 s']);
    // A second later, by the count alone (no word from the server meanwhile): in its bubble too.
    const again = go();
    for (let at = 0; at < 150 && body.find('studio-elapsed')[0].textContent === '1 min 12 s'; at++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual([go() === again, body.find('studio-elapsed')[0].textContent, go().title], [true, '1 min 13 s', 'Génération · 5/8 · 1 min 13 s']);
    // Its file written: its time, which no longer moves.
    studio.follow('Libération du moteur de génération…', 0.95, null, { ms: 73400, running: false });
    assert.equal(go().title, 'Libération du moteur de génération… · 1 min 13 s');
    // Over: « Générer » again, with its keys.
    await studio.settled({ record: null, error: 'Arrêtée.' });
    assert.match(go().title, GO_READY);
  } finally {
    restore();
  }
});

test('(0.6.200) no word under 12 px where the check of 21/11 found one; « Supprimer ? » within a small take of the Sortie', async () => {
  // (Check of 21/11, overload, point G: the « ? » of the Paramètres at 11 px, the count of « Prises » at 11.5 px; the
  // question on a take of 120 px wrapped, went over the number under the picture, and out of the take.)
  const css = (await (await import('node:fs/promises')).readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n'),
    rule = selector => {
      const at = css.lastIndexOf(selector + ' {');
      assert.notEqual(at, -1, selector);
      return css.slice(at, css.indexOf('}', at));
    };
  assert.match(rule('#settings .settings-block > .help-tip'), /font: 400 12px\/18px var\(--font-ui\);/);
  assert.match(rule('.montage-count'), /font: 400 12px\/1 var\(--font-ui\);/);
  // On the picture only, the number under it left to be read; narrower than its words, « Supprimer ? » alone.
  assert.match(rule('#studio-view .studio-item-confirm'), /bottom: auto;\n  height: var\(--strip-h\);\n  container-type: inline-size;/);
  assert.match(rule('#studio-view .studio-confirm-brief'), /display: none;/);
  assert.match(css, /@container \(max-width: 179px\) \{\n  #studio-view \.studio-item-confirm \.studio-confirm-text \{\n    display: none;\n  \}\n  #studio-view \.studio-item-confirm \.studio-confirm-brief \{\n    display: block;\n  \}\n\}/);
  // The Pellicule asks on a card wide enough for its words: no short form there.
  const { deleteQuestion } = await import('../public/take-delete.mjs'),
    made = [],
    node = (tag, className = '', text = '') => {
      const element = {
        tag,
        className,
        textContent: text,
        children: [],
        attributes: {},
        append(...items) {
          this.children.push(...items);
        },
        setAttribute(name, value) {
          this.attributes[name] = String(value);
        },
      };
      made.push(element);
      return element;
    },
    asked = { node, icon: () => null, record: { outputs: [{ take: 12 }] }, media: 'image', onKeep() {}, onDelete() {} };
  deleteQuestion(asked);
  assert.deepEqual(made.filter(element => element.className === 'studio-confirm-brief'), []);
  deleteQuestion({ ...asked, short: true });
  assert.deepEqual(made.filter(element => element.className === 'studio-confirm-brief').map(element => element.textContent), ['Supprimer\u00a0?']);
});

test('a proposal left as it is goes as it is; declined, it is answered « deny »', async () => {
  const { clip, request } = proposalOf();
  const studio = await studioPage({ create_video: [clip] });
  const { body, asked, restore } = studio;
  try {
    let answer = studio.studio.propose(request, new AbortController().signal);
    await settle();
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.equal(asked.filter(([route]) => route === 'tools/revise').length, 0, 'nothing changed: nothing revised');
    await studio.studio.settled({ record: null });

    const second = proposalOf({ prompt: 'Un phare la nuit' });
    answer = studio.studio.propose(second.request, new AbortController().signal);
    await settle();
    assert.equal(studio.prompt().value, 'Un phare la nuit');
    body.find('studio-decline')[0].onclick();
    assert.equal(await answer, 'deny');
    assert.equal(studio.studio.proposing(), false);
    assert.deepEqual(body.find('studio-decline'), []);

    // A new message in the chat declines it too; a stopped turn takes it away.
    const third = proposalOf();
    answer = studio.studio.propose(third.request, new AbortController().signal);
    await settle();
    assert.equal(studio.studio.decline(), true);
    assert.equal(await answer, 'deny');
    const stopped = new AbortController();
    answer = studio.studio.propose(proposalOf().request, stopped.signal);
    await settle();
    stopped.abort();
    await assert.rejects(answer);
    assert.equal(studio.studio.proposing(), false);
  } finally {
    restore();
  }
});

test('the pointer only sets what the workflow leaves to the assistant', async () => {
  const { clip, request } = proposalOf({ frames: 193 });
  // « Fixe » in the workflow: the length is not the assistant's.
  request.plan.editable.parameters = request.plan.editable.parameters.filter(item => item.key !== 'frames');
  clip.lengths = null;
  const studio = await studioPage({ create_video: [clip] });
  const { body, restore } = studio;
  try {
    const answer = studio.studio.propose(request, new AbortController().signal);
    await settle();
    // No length to set: none is shown, none is sent. (0.6.861) No bar of Réglages, no pill either.
    assert.deepEqual(
      body.find('studio-bar').filter(bar => bar.dataset.ai === 'duration'),
      [],
    );
    assert.deepEqual(body.find('studio-span-time'), []);
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
  } finally {
    restore();
  }
});

test('the Studio reads its tools once at a time, and its creations only when something changed', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] };
  const { clip, request } = proposalOf();
  const studio = await studioPage({ create_image: [image], create_video: [clip] }, {}, { open: false });
  const { asked, restore } = studio;
  const tools = () => asked.filter(([route]) => route === 'studio').length,
    galleries = () =>
      asked.filter(([route]) => /^(project-)?gallery\//.test(route)).map(([route]) => route);
  try {
    // A proposal arrives as the Studio opens: one reading of the tools for both.
    const opening = studio.studio.open(),
      answer = studio.studio.propose(request, new AbortController().signal);
    await opening;
    await settle();
    assert.equal(tools(), 1);
    studio.studio.decline();
    await answer;
    // Its creations, without the copies kept for the model.
    assert.ok(galleries().length >= 1);
    assert.ok(galleries().every(route => /\?images=0(&|$)/.test(route)));
    // Going to the chat and back reads nothing again.
    const read = galleries().length;
    await studio.studio.open();
    await studio.studio.open();
    assert.equal(galleries().length, read);
    assert.equal(tools(), 1);
    // Something made from the chat: its creations are read again at the next opening.
    studio.studio.invalidate();
    await studio.studio.open();
    assert.equal(galleries().length, read + 1);
    // The settings closed: the tools too, in the background.
    studio.studio.invalidate({ tools: true });
    await studio.studio.open();
    await settle();
    assert.equal(tools(), 2);
  } finally {
    restore();
  }
});

// (0.6.600) The pictures of the Sortie kept from one drawing to the next: no Sortie any more (the Prises are the
// bobine's, public/montage.mjs).
test('drawn again, the Studio keeps what its screen shows', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] };
  const made = {
    id: 'r1',
    mediaType: 'image',
    prompt: 'un phare',
    outputs: [{ originalUrl: '/phare', thumbUrl: '/phare.jpg' }],
  };
  const { studio, body, restore } = await studioPage({ create_image: [image] }, {}, { runs: [made] });
  try {
    studio.show(made);
    const [shown] = body.find('studio-frame-result');
    studio.render();
    assert.equal(body.find('studio-frame-result')[0], shown);
  } finally {
    restore();
  }
});

test('the LoRAs chosen in a workflow are listed for the Studio, named by their file, those switched off left out', async () => {
  const { readFile } = await import('node:fs/promises');
  const { ToolCatalog } = await import('../lib/tool-catalog.mjs');
  const krea = JSON.parse(
    await readFile(new URL('../runner/workflows/fefb88eb-8311-4409-b636-6efbb42e952c.json', import.meta.url), 'utf8'),
  );
  const loras = [
    {
      id: 'grain',
      asset: 'a1',
      description: 'Grain de film',
      enabled: { policy: 'model', default: false },
      strength: { policy: 'model', min: 0, max: 1.5, default: 0.8 },
    },
    {
      id: 'net',
      asset: 'a2',
      description: '',
      enabled: { policy: 'fixed', value: true },
      strength: { policy: 'fixed', value: 1 },
    },
    {
      id: 'old',
      asset: 'a3',
      description: 'Hors service',
      enabled: { policy: 'off' },
      strength: { policy: 'fixed', value: 1 },
    },
  ];
  const tools = new ToolCatalog({
    list: async () => [{ ...krea, loras, ready: true }],
    // The registry names its files; a LoRA without one is named by its description.
    assets: {
      list: async () => [
        { id: 'a1', path: 'D:/loras/film_grain.safetensors' },
        { id: 'a2', name: 'net.safetensors', path: 'D:/x/autre.safetensors' },
      ],
    },
  });
  const [workflow] = (await tools.studio()).create_image;
  assert.deepEqual(workflow.loras, [
    {
      id: 'grain',
      name: 'film_grain',
      description: 'Grain de film',
      assistant: true,
      on: false,
      strength: { min: 0, max: 1.5, default: 0.8 },
    },
    { id: 'net', name: 'net', description: '', assistant: false, on: true, strength: { value: 1 } },
  ]);
});

/** A workflow that brings two LoRAs: one left to the assistant (off by default), one always on. */
const withLoras = workflow => ({
  ...workflow,
  loras: [
    {
      id: 'grain',
      name: 'film_grain',
      description: 'Grain de film',
      assistant: true,
      on: false,
      strength: { min: 0, max: 1.5, default: 0.8 },
    },
    { id: 'net', name: 'net', description: '', assistant: false, on: true, strength: { value: 1 } },
  ],
});

test('the LoRAs of the workflow show in the Studio: those of the assistant are switched there and go with the creation', async () => {
  const workflow = withLoras({
    id: 'w',
    name: 'Krea 2',
    family: 'krea2',
    roles: {},
    limits: sizes,
    direct: true,
    size: { width: 1024, height: 1024 },
    settings: [],
  });
  const page = await studioPage(
    { create_image: [workflow] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'arrêt' }),
    },
  );
  const { body, asked, restore } = page;
  try {
    // In the LoRA block, first, one line each, a padlock in place of ×.
    const rows = body.find('studio-lora-row');
    assert.equal(rows.length, 2);
    assert.match(rows[0].className, /is-off/, 'off by default, as the workflow says');
    // (0.6.92) No mark of Moodix AI beside its name: its switch says that it may be switched.
    assert.equal(rows[0].find('ai-mark').length, 0);
    assert.equal(rows[1].find('studio-lora-lock').length, 1);
    // A switch only for the one left to the assistant; « Activé » in Workflows is always applied,
    // its strength fixed there: its bar greyed.
    assert.equal(body.find('studio-lora-switch').length, 1);
    assert.equal(rows[1].find('studio-bar')[0].disabled, true);
    const [grain] = body.find('studio-lora-switch');
    grain.checked = true;
    grain.onchange();
    page.prompt().value = 'un renard';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    const [, action] = asked.find(([route]) => route === 'tools/action');
    // As the model would give it; the LoRA fixed in the workflow is not the creation's to set.
    assert.deepEqual(action.arguments.loras, { grain: { enabled: true, strength: 0.8 } });
  } finally {
    restore();
  }
});

test('a proposal of Moodix AI switches the LoRAs of the workflow as it has them; changed here, they go with « Générer »', async () => {
  const { clip, request } = proposalOf();
  request.plan.loras = [
    { id: 'grain', strength: 1.2 },
    { id: 'net', strength: 1 },
  ];
  const studio = await studioPage(
    { create_video: [withLoras(clip)] },
    { 'tools/revise': ({ edits }) => ({ requestId: 'q2', approvalToken: 't2', revised: edits }) },
  );
  const { body, asked, restore } = studio;
  try {
    const answer = studio.studio.propose(request, new AbortController().signal);
    await settle();
    const [grain] = body.find('studio-lora-switch');
    assert.equal(grain.checked, true, 'on, as Moodix AI has it');
    assert.equal(body.find('studio-lora-row')[0].find('studio-bar-value')[0].textContent, '1,20');
    // The user switches it off before generating: the change goes with the answer.
    grain.checked = false;
    grain.onchange();
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.deepEqual(asked.find(([route]) => route === 'tools/revise')[1].edits, {
      loras: { grain: { enabled: false } },
    });
  } finally {
    restore();
  }
});

test('a replacement proposed in the chat is set in the Studio: model, video, character, who is who', async () => {
  const scail = {
      id: 's',
      name: 'SCAIL-2',
      verb: 'replace_character',
      follows: true,
      seeded: true,
      roles: {
        source: { count: 1, media: ['video'], many: false, required: true },
        reference: { count: 1, media: ['image'], many: false, required: true },
      },
      settings: [
        { key: 'subject', type: 'string', maxLength: 200, default: 'person' },
        { key: 'reference_subject', type: 'string', maxLength: 200, default: 'person' },
      ],
    },
    clip = { id: 'v', name: 'Clip', verb: 'create_video', limits: sizes, size: { width: 768, height: 448 }, settings: [], roles: {} },
    runs = [
      {
        id: 'penguin',
        mediaType: 'video',
        prompt: 'un pingouin vole',
        outputs: [{ originalUrl: '/penguin.mp4', thumbUrl: '/penguin.jpg', width: 672, height: 672 }],
      },
      { id: 'player', prompt: 'un joueur', outputs: [{ originalUrl: '/player.png', thumbUrl: '/player.jpg' }] },
    ];
  const prompt = 'A volleyball player flies over the ice.';
  const request = {
    requestId: 'q',
    approvalToken: 't',
    tool: 'replace_character',
    mediaType: 'video',
    autoAllow: true,
    workflowName: 'SCAIL-2',
    call: { id: 'call', type: 'function', function: { name: 'replace_character', arguments: '{}' } },
    plan: {
      prompt,
      parameters: { prompt, width: 672, height: 672, frames: 121, fps: 24, seed: 3, subject: 'penguin', reference_subject: 'man' },
      editable: {
        prompt: true,
        parameters: [
          { key: 'subject', type: 'string', value: 'penguin' },
          { key: 'reference_subject', type: 'string', value: 'man' },
          { key: 'seed', type: 'integer', value: 3 },
          { key: 'width', type: 'integer', value: 672, locked: 'La vidéo prend la forme de celle qu’elle suit.' },
        ],
        references: [[], []],
      },
      // The slots' own roles, and the roles the verb gives them.
      references: [
        { input: 'video', role: 'driving_video', as: 'source', output_id: 'penguin', roleLabel: 'Vidéo à suivre' },
        { input: 'character', role: 'reference_image', as: 'reference', output_id: 'player', roleLabel: 'Personnage' },
      ],
    },
  };
  const studio = await studioPage({ create_video: [clip], replace_character: [scail] }, {}, { runs, targets: true });
  const { body, restore } = studio;
  try {
    assert.equal(studio.studio.accepts('replace_character'), true);
    const answer = studio.studio.propose(request, new AbortController().signal);
    // Allowed in the settings: set at once, then started (« auto », the server deciding: 0.6.538).
    assert.equal(await answer, 'auto');
    // (0.6.539) What it set stays lit while its take is made: its kind, its prompt, the video and the character.
    assert.deepEqual(litOf(studio).sort(), ['kind', 'prompt', 'slot:reference-0', 'slot:source-0']);
    assert.equal(body.dataset.mode, 'video');
    const pick = body.find('studio-model-pick')[0];
    assert.equal(pick.value, 's');
    // The video in its slot, the character in theirs, each with its picture.
    const tiles = body.find('studio-slot');
    assert.deepEqual(
      tiles.map(tile => tile.children[0].children[0]?.src),
      ['/penguin.jpg', '/player.jpg'],
    );
    // (0.6.204) Who is who, set by the proposal, read in the window of each piece: no window is left open by the
    // pointer, and none opens while its take is made.
    assert.deepEqual([body.find('studio-who').length, body.find('studio-piece-window').length], [0, 0]);
    body.find('studio-slot-pick')[0].onclick();
    assert.equal(body.find('studio-piece-window').length, 0, 'the take is being made');
    await studio.studio.settled({ record: null, error: 'Arrêtée.' });
    // (0.6.539) Stopped: what it had set keeps its light (the mock-up, c4).
    assert.deepEqual(litOf(studio).sort(), ['kind', 'prompt', 'slot:reference-0', 'slot:source-0']);
    const set = index => {
      body.find('studio-slot-pick')[index].onclick();
      return body.find('studio-piece-window')[0].find('studio-field').map(field => [field.children[0].textContent, field.children[1].value]);
    };
    assert.deepEqual([set(0), set(1)], [[['Qui remplacer', 'penguin']], [['Qui dessiner', 'man']]]);
    // What each is, at the foot of its window: a take by its number; a clip by its length once it is known.
    const what = index => {
      if (body.find('studio-slot-pick')[index].attributes['aria-expanded'] !== 'true') body.find('studio-slot-pick')[index].onclick();
      return body.find('studio-window-said')[0].textContent;
    };
    assert.deepEqual([what(0), what(1)], ['PRISE 2 · VIDÉO', 'PRISE 1 · IMAGE']);
    runs[0].parameters = { frames: 161, fps: 24 };
    studio.studio.render();
    assert.equal(what(0), 'PRISE 2 · 06.71 S');
    assert.equal(studio.prompt().value, prompt);
    // The screen has the shape of the video followed.
    assert.equal(body.find('studio-readout')[0]?.textContent ?? '1:1', '1:1');
  } finally {
    restore();
  }
  // (0.6.205) A proposal that waits for « Générer »: who is who set, the window of the last piece set is left
  // open, where the user sees its value (as « Plus de réglages » was for a setting of its own).
  const waiting = await studioPage({ create_video: [clip], replace_character: [scail] }, {}, { runs, targets: true });
  try {
    const answer = waiting.studio.propose({ ...structuredClone(request), autoAllow: false }, new AbortController().signal);
    await until(setAndWaiting(waiting), 1500);
    assert.deepEqual(
      waiting.body.find('studio-piece-window').map(pane => [pane.attributes['aria-label'], pane.find('studio-field')[0].children[1].value]),
      [['Personnage', 'man']],
    );
    // (0.6.206) Who is who is no setting of « Plus de réglages »: its window is not opened for it.
    assert.deepEqual(
      [waiting.body.find('studio-more-window')[0].hidden, waiting.body.find('studio-more-pill')[0].attributes['aria-expanded']],
      [true, 'false'],
    );
    waiting.studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    waiting.restore();
  }
  // (0.6.539) Who is who left as its model has it (« person »): no window opens over the Studio for it.
  const plain = await studioPage({ create_video: [clip], replace_character: [scail] }, {}, { runs, targets: true });
  try {
    const asked = structuredClone(request);
    Object.assign(asked, { autoAllow: false });
    Object.assign(asked.plan.parameters, { subject: 'person', reference_subject: 'person' });
    for (const item of asked.plan.editable.parameters) if (item.type === 'string') item.value = 'person';
    const answer = plain.studio.propose(asked, new AbortController().signal);
    await until(setAndWaiting(plain), 1500);
    assert.equal(plain.body.find('studio-piece-window').length, 0);
    plain.studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    plain.restore();
  }
});

test('the character Moodix AI made is checked: OK keeps it, « Autre image » has another made, « Annuler » stops', async () => {
  const krea = {
      id: 'k',
      name: 'Krea 2',
      verb: 'create_image',
      direct: true,
      limits: sizes,
      size: { width: 1024, height: 1024 },
      settings: [],
      roles: {},
    },
    runs = [{ id: 'made', prompt: 'A full-length photo of a player', outputs: [{ originalUrl: '/made.png', thumbUrl: '/made.jpg' }] }];
  const studio = await studioPage({ create_image: [krea] }, {}, { runs });
  const { body, revealed, restore } = studio;
  try {
    // The image of a character for a video of 1280 x 720: its format, about as many points.
    assert.deepEqual(studio.studio.imageSize({ width: 1280, height: 720 }), { width: 1344, height: 768 });
    assert.equal(studio.studio.imageSize(null), null);
    let check = studio.studio.checkCharacter(runs[0], new AbortController().signal);
    await settle();
    assert.equal(body.dataset.mode, 'image');
    assert.ok(revealed.length >= 1, 'the Studio comes on screen');
    assert.equal(studio.studio.proposing(), true);
    assert.equal(body.find('studio-check-question')[0].textContent, 'Ce personnage vous convient ?');
    assert.equal(body.find('studio-go-label')[0].textContent, 'OK');
    // The question on a line of its own, above its three answers.
    assert.match(body.find('studio-go-group')[0].className, /is-checking/);
    assert.deepEqual(
      body.find('studio-go-group')[0].children.map(child => child.className),
      ['studio-check-question', 'secondary studio-decline', 'secondary studio-again', 'primary studio-go'],
    );
    // The prompt of the screen, changed or not, is the one of the next image.
    studio.prompt().value = 'A full-length photo of a player in red';
    studio.prompt().oninput();
    body.find('studio-again')[0].onclick();
    assert.deepEqual(await check, { decision: 'again', prompt: 'A full-length photo of a player in red' });
    assert.equal(body.find('studio-check-question').length, 0);
    check = studio.studio.checkCharacter(runs[0], new AbortController().signal);
    await settle();
    await body.find('studio-go')[0].onclick();
    assert.equal((await check).decision, 'ok');
    check = studio.studio.checkCharacter(runs[0], new AbortController().signal);
    await settle();
    body.find('studio-decline')[0].onclick();
    assert.equal((await check).decision, 'cancel');
    // A new message in the chat cancels it too; a stopped turn stops it.
    check = studio.studio.checkCharacter(runs[0], new AbortController().signal);
    assert.equal(studio.studio.decline(), true);
    assert.equal((await check).decision, 'cancel');
    const stopped = new AbortController();
    check = studio.studio.checkCharacter(runs[0], stopped.signal);
    stopped.abort();
    await assert.rejects(check);
    assert.equal(studio.studio.proposing(), false);
  } finally {
    restore();
  }
});

test('a replacement whose character Moodix AI just made: the pointer has its prompt written from the video and that image', async () => {
  const scail = {
      id: 's',
      name: 'SCAIL-2',
      verb: 'replace_character',
      follows: true,
      seeded: true,
      roles: {
        source: { count: 1, media: ['video'], many: false, required: true },
        reference: { count: 1, media: ['image'], many: false, required: true },
      },
      settings: [
        { key: 'subject', type: 'string', maxLength: 200, default: 'person' },
        { key: 'reference_subject', type: 'string', maxLength: 200, default: 'person' },
      ],
    },
    runs = [
      {
        id: 'penguin',
        mediaType: 'video',
        prompt: 'un pingouin vole',
        outputs: [{ originalUrl: '/penguin.mp4', thumbUrl: '/penguin.jpg', width: 672, height: 672 }],
      },
      { id: 'player', prompt: 'une joueuse', outputs: [{ originalUrl: '/player.png', thumbUrl: '/player.jpg' }] },
    ];
  runs[1].outputs.push({ originalUrl: '/second-player.png', thumbUrl: '/second-player.jpg' });
  const drafted = 'A volleyball player takes the place of the penguin.',
    written =
      'A young woman in a navy volleyball jersey and black shorts flies over snowy peaks, arms spread wide, ' +
      'under a pale winter sky.';
  const proposal = () => ({
    requestId: 'q',
    approvalToken: 't',
    tool: 'replace_character',
    mediaType: 'video',
    autoAllow: true,
    workflowName: 'SCAIL-2',
    call: { id: 'call', type: 'function', function: { name: 'replace_character', arguments: '{}' } },
    plan: {
      prompt: drafted,
      parameters: { prompt: drafted, width: 672, height: 672, frames: 121, fps: 24, seed: 3 },
      editable: { prompt: true, parameters: [{ key: 'seed', type: 'integer', value: 3 }], references: [[], []] },
      references: [
        { input: 'video', role: 'driving_video', as: 'source', output_id: 'penguin', roleLabel: 'Vidéo à suivre' },
        { input: 'character', role: 'reference_image', as: 'reference', output_id: 'player', output_index: 1, roleLabel: 'Personnage' },
      ],
    },
    // Set by the page for a character it has just made: what the user asked.
    scene: { asked: 'remplace le pingouin par une joueuse de volley' },
  });
  let studio = await studioPage(
    { replace_character: [scail] },
    {
      'studio/enrich': () => ({ prompt: written, seen: true }),
      'tools/revise': ({ edits }) => ({ requestId: 'q2', approvalToken: 't2', revised: edits }),
    },
    { runs },
  );
  try {
    // (Allowed in the settings: started by itself, « auto », 0.6.538.)
    assert.equal(await studio.studio.propose(proposal(), new AbortController().signal), 'auto');
    // The chat model sees the video and the character where they were made, with what the user
    // asked and the prompt of Moodix AI as a draft.
    assert.deepEqual(studio.asked.find(([route]) => route === 'studio/enrich')[1], {
      prompt: 'remplace le pingouin par une joueuse de volley',
      draft: drafted,
      verb: 'replace_character',
      source: { output: 'penguin' },
      reference: { output: 'player', index: 1 },
      conversationId: 'c1',
    });
    assert.equal(studio.prompt().value, written);
    // What it wrote is what is made.
    assert.deepEqual(studio.asked.find(([route]) => route === 'tools/revise')[1].edits, { prompt: written });
  } finally {
    studio.restore();
  }
  // The chat model cannot write it: the prompt of Moodix AI is made, and the Studio says why.
  studio = await studioPage(
    { replace_character: [scail] },
    {
      'studio/enrich': () => {
        throw Error('Ce modèle de chat ne voit pas les images.');
      },
    },
    { runs },
  );
  try {
    assert.equal(await studio.studio.propose(proposal(), new AbortController().signal), 'auto');
    assert.equal(studio.notices.at(-1), 'Prompt de Moodix AI gardé : Ce modèle de chat ne voit pas les images.');
    assert.equal(studio.prompt().value, drafted);
    assert.equal(studio.asked.filter(([route]) => route === 'tools/revise').length, 0);
  } finally {
    studio.restore();
  }
  // A proposal of the chat itself (its own image given): its prompt, already written, is not
  // written again.
  studio = await studioPage({ replace_character: [scail] }, {}, { runs });
  try {
    const { scene, ...given } = proposal();
    assert.equal(await studio.studio.propose(given, new AbortController().signal), 'auto');
    assert.equal(studio.asked.filter(([route]) => route === 'studio/enrich').length, 0);
  } finally {
    studio.restore();
  }
});

test('the screen is the conversation’s, the Prises the project’s: a new conversation shows the takes of its project beside, none on the screen', async () => {
  const image = { id: 'w', name: 'Image', roles: { source: { count: 1, media: ['image'] } }, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    taken = { id: 'a', conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', thumbUrl: '/a.jpg', take: 3 }] },
    elsewhere = { id: 'b', conversationId: 'c2', prompt: 'une falaise', outputs: [{ originalUrl: '/b.png', thumbUrl: '/b.jpg', take: 4 }] },
    inProject = { p1: [elsewhere, taken], p2: [] };
  let conversation = 'c1',
    project = 'p1';
  const page = await studioPage({ create_image: [image] }, {}, { runs: [], conversation: () => conversation, project: () => project });
  const { body, studio, restore, runs } = page;
  // (0.6.600) The Prises of the bobine, on the same page (the Sortie under the screen before).
  const items = () => prises(page).map(tile => tile.dataset.id),
    onScreen = () => screenOf(body.find('studio-frame-result')[0])?.src ?? null,
    // (0.6.253) What the empty screen says, line by line.
    blankSaid = () => body.find('studio-blank').flatMap(blank => blank.children.filter(line => !line.hidden).map(line => line.textContent)),
    go = async (to, into = project) => {
      conversation = to;
      project = into;
      runs.splice(0, runs.length, ...inProject[into]);
      studio.conversationChanged();
      await settle();
    };
  try {
    await go('c1');
    // In the Prises, every take of the project, the newest first; on the screen, the one of this conversation.
    assert.deepEqual(items(), ['b', 'a']);
    assert.equal(onScreen(), '/a.png');
    // A new conversation of the project (no identifier yet): the same takes in the Prises, the screen empty.
    await go(null);
    assert.deepEqual(items(), ['b', 'a']);
    assert.equal(body.find('studio-frame')[0].className.includes('is-empty'), true);
    // (0.6.198) Not « Votre première prise » above the takes of its project: the next one will be the PRISE 5.
    // (0.6.253, generer-maquette.md, A00) No sentence any more, first or next: the format and the size to come.
    assert.deepEqual(blankSaid(), ['1:1 · 1024 × 1024']);
    // Another conversation of the project: its own take on the screen, the same Prises.
    await go('c2');
    assert.deepEqual(items(), ['b', 'a']);
    assert.equal(onScreen(), '/b.png');
    // Another project: its own takes (none), the Studio empty (etats-maquette.md, 55); its first take to come.
    await go('c9', 'p2');
    assert.deepEqual(items(), []);
    assert.equal(body.find('studio-frame')[0].className.includes('is-empty'), true);
    assert.deepEqual(blankSaid(), ['1:1 · 1024 × 1024']);
  } finally {
    restore();
  }
});

test('a conversation opened sets the Studio as its last take was made: model, prompt, format, settings, LoRAs, inputs; a seed only if it was named', async () => {
  const krea = {
      id: 'k',
      name: 'Krea 2',
      family: 'krea2',
      seeded: true,
      direct: true,
      styled: true,
      roles: { source: { count: 1, media: ['image'] }, reference: { count: 2, media: ['image'], many: true } },
      inputs: { source_image: 'source', reference_image: 'reference' },
      limits: sizes,
      size: { width: 1024, height: 1024 },
      settings: [{ key: 'steps', type: 'number', min: 1, max: 50, default: 8 }],
      loras: [{ id: 'detail', name: 'Détail', on: false, assistant: true, strength: { min: 0, max: 2, default: 1 } }],
    },
    moss = { id: 'm', name: 'MOSS Image', family: 'moss', seeded: true, roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    made = (id, conversationId, prompt, parameters, more = {}) => ({
      id,
      conversationId,
      workflowId: 'k',
      prompt,
      parameters: { width: 1024, height: 1024, seed: 111, ...parameters },
      outputs: [{ originalUrl: `/${id}.png`, thumbUrl: `/${id}.jpg` }],
      ...more,
    }),
    // The newest first, as the gallery lists them.
    all = [
      // Made from an image of the conversation, a reference of the project that is gone, and a take deleted.
      made('wide', 'c2', 'une plage en hiver', {
        width: 1344,
        height: 768,
        steps: 12,
        seed: 4242,
        seed_given: true,
        loras: [{ id: 'detail', strength: 1.5 }],
        styles: [{ name: 'a.safetensors', strength: 0.7 }, { name: 'gone.safetensors', strength: 1 }],
        references: [
          { input: 'edit', role: 'source_image', output_id: 'first' },
          { input: 'subject-1', role: 'reference_image', resource_id: 'kept' },
          { input: 'subject-2', role: 'reference_image', resource_id: 'erased' },
        ],
      }),
      made('first', 'c2', 'une plage', {}),
      // An enlargement, made by no model of the mode: the take before it gives the settings.
      made('large', 'c1', '', { width: 2048, height: 2048 }, { workflowId: 'upscaler' }),
      made('tall', 'c1', 'un phare la nuit', { width: 768, height: 1344, steps: 20 }),
    ];
  let conversation = 'c1';
  const page = await studioPage(
    { create_image: [moss, krea] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
    {
      runs: all,
      conversation: () => conversation,
      project: () => 'p1',
      resource: id => (id === 'kept' ? { id, label: '#ref2', name: 'visage.png', previewUrl: '/preview/kept', width: 800, height: 600 } : null),
    },
  );
  const { body, studio, asked, restore } = page;
  const slots = () => body.find('studio-slot').map(tile => tile.children[0].children[0]?.src ?? null),
    sent = async () => {
      await body.find('studio-go')[0].onclick();
      await settle();
      return asked.findLast(([route]) => route === 'tools/action')[1].arguments;
    };
  try {
    // « c1 »: on the screen its newest take (the enlargement); the settings of the last one a model made.
    assert.equal(body.find('studio-frame-result')[0].src, '/large.png');
    assert.equal(page.prompt().value, 'un phare la nuit');
    let args = await sent();
    assert.equal(args.workflow, 'k', 'its model, not the first of the list');
    assert.deepEqual([args.width, args.height, args.steps], [768, 1344, 20]);
    assert.equal(args.seed, undefined, 'its seed was drawn: another is drawn');
    assert.equal(args.source, undefined);
    // What the user writes there stays, there.
    page.prompt().value = 'un phare au matin';
    page.prompt().oninput();
    // « c2 »: the settings of its last take, its inputs in their cases; the reference that is gone
    // leaves its case empty, said in the Studio.
    conversation = 'c2';
    studio.conversationChanged();
    await settle();
    assert.equal(page.prompt().value, 'une plage en hiver');
    assert.deepEqual(slots(), ['/first.jpg', '/preview/kept', null]);
    // Its LoRA whose file left the folder is not put back either, and named: what the Studio shows
    // is not all that made the take.
    assert.equal(
      body.find('studio-error')[0].textContent,
      'Une image utilisée pour la dernière prise n’existe plus : sa case est restée vide. Un LoRA de la dernière prise n’est plus dans le dossier loras : gone.',
    );
    args = await sent();
    assert.deepEqual([args.width, args.height, args.steps, args.seed], [1344, 768, 12, 4242], 'the seed the user had named');
    assert.deepEqual(args.source, { output: 'first' });
    assert.deepEqual(args.reference, [{ resource: 'kept' }]);
    assert.deepEqual(args.loras, { detail: { enabled: true, strength: 1.5 } });
    // The LoRA of the user that is still in its folder, not the one that left it.
    assert.deepEqual(asked.findLast(([route]) => route === 'tools/action')[1].styles, [{ name: 'a.safetensors', strength: 0.7 }]);
    // Back in « c1 »: as it was left (no take made in it since), not the settings of « c2 ».
    conversation = 'c1';
    studio.conversationChanged();
    await settle();
    assert.equal(page.prompt().value, 'un phare au matin');
    args = await sent();
    assert.deepEqual([args.width, args.height, args.steps, args.seed], [768, 1344, 20, undefined]);
    assert.equal(args.loras?.detail?.enabled ?? false, false);
    // « Afficher dans le Studio » on a take made with LoRAs that left the folder: each named by its
    // file, without its folder nor « .safetensors »; the one still there is put back.
    const styled = styles => made('styled', 'c1', 'un phare', { styles });
    studio.show(
      styled([
        { name: 'styles\\70sSCiFiKrea2Raw.safetensors', strength: 0.8 },
        { name: 'a.safetensors', strength: 0.6 },
        { name: 'old/gone.safetensors', strength: 1 },
      ]),
    );
    assert.equal(body.find('studio-error')[0].textContent, '2 LoRA de cette prise ne sont plus dans le dossier loras : 70sSCiFiKrea2Raw, gone.');
    await sent();
    assert.deepEqual(asked.findLast(([route]) => route === 'tools/action')[1].styles, [{ name: 'a.safetensors', strength: 0.6 }]);
    studio.show(styled([{ name: 'styles\\70sSCiFiKrea2Raw.safetensors', strength: 0.8 }]));
    assert.equal(body.find('studio-error')[0].textContent, 'Un LoRA de cette prise n’est plus dans le dossier loras : 70sSCiFiKrea2Raw.');
    // All of them still there: nothing to say.
    studio.show(styled([{ name: 'a.safetensors', strength: 1 }]));
    assert.deepEqual(body.find('studio-error'), []);
  } finally {
    restore();
  }
});

test('a take made from the chat since the Studio was last seen sets it again; one it made itself does not', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    take = (id, prompt) => ({ id, conversationId: 'c1', workflowId: 'w', prompt, parameters: { width: 1024, height: 1024 }, outputs: [{ originalUrl: `/${id}.png`, thumbUrl: `/${id}.jpg` }] });
  const page = await studioPage(
    { create_image: [image] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'done', record: { id: 'b' } }),
    },
    { runs: [take('a', 'un renard')], project: () => 'p1' },
  );
  const { body, studio, runs, restore } = page;
  try {
    assert.equal(page.prompt().value, 'un renard');
    // Made here, with another prompt: the Studio keeps what the user goes on writing.
    page.prompt().value = 'un renard dans la neige';
    page.prompt().oninput();
    runs.unshift(take('b', 'un renard dans la neige'));
    await body.find('studio-go')[0].onclick();
    await settle();
    page.prompt().value = 'un renard qui court';
    page.prompt().oninput();
    await studio.open();
    assert.equal(page.prompt().value, 'un renard qui court');
    // Made from the chat meanwhile: the Studio takes its settings when it comes back on screen.
    runs.unshift(take('c', 'un lièvre'));
    studio.invalidate();
    await studio.open();
    assert.equal(page.prompt().value, 'un lièvre');
    assert.equal(body.find('studio-frame-result')[0].src, '/c.png');
  } finally {
    restore();
  }
});

test('the size a take was made at is the one shown, outside the lists too: asked in the Chat, of no format, of a proposal answered (0.6.92)', async () => {
  // Krea 2 makes any multiple of 8: the Chat asks sizes that no list of the Studio has (1920 × 1080).
  const any = { width: { min: 64, max: 4096, multipleOf: 8 }, height: { min: 64, max: 4096, multipleOf: 8 } },
    krea = {
      id: 'k',
      name: 'Krea 2',
      family: 'krea2',
      direct: true,
      seeded: true,
      roles: {},
      limits: any,
      size: { width: 1024, height: 1024 },
      settings: [],
    },
    take = (id, width, height) => ({
      id,
      conversationId: 'c1',
      workflowId: 'k',
      prompt: 'un phare',
      parameters: { width, height, seed: 3 },
      outputs: [{ originalUrl: `/${id}.png`, thumbUrl: `/${id}.jpg` }],
    }),
    // Moodix AI proposes a portrait of 1080 × 1920 from the chat of the Studio.
    proposed = {
      requestId: 'p',
      approvalToken: 't',
      tool: 'create_image',
      workflowName: 'Krea 2',
      resolution: { width: 1080, height: 1920 },
      call: { id: 'call-p', type: 'function', function: { name: 'create_image', arguments: '{}' } },
      plan: {
        prompt: 'un phare la nuit',
        parameters: { prompt: 'un phare la nuit', width: 1080, height: 1920, seed: 7 },
        editable: {
          prompt: true,
          stages: [],
          parameters: [
            { key: 'width', type: 'integer', value: 1080 },
            { key: 'height', type: 'integer', value: 1920 },
            { key: 'seed', type: 'integer', value: 7 },
          ],
          references: [],
        },
        references: [],
      },
    };
  const page = await studioPage(
    { create_image: [krea] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
    { runs: [take('a', 1920, 1080)], project: () => 'p1' },
  );
  const { body, studio, asked, runs, restore } = page;
  // (0.6.518) The size the line « Résolution » says, and the place of it among the sizes of its « ··· ».
  const size = () => resolutionShown(body).size,
    place = () => [resolutionShown(body).at, resolutionShown(body).of],
    // The format chosen, (0.6.600) in its list under the screen.
    format = () => body.find('studio-bar-format')[0]?.value,
    sent = async () => {
      await body.find('studio-go')[0].onclick();
      await settle();
      const { width, height } = asked.findLast(([route]) => route === 'tools/action')[1].arguments;
      return [width, height];
    };
  try {
    // Asked in the Chat at 1920 × 1080: shown so among the sizes of 16:9, by its pixels (before
    // 1920 × 1088), and made so again; not the size of the list nearest to 1024 × 1024 (1344 × 768).
    assert.equal(size(), '1920 × 1080');
    assert.deepEqual(place(), [3, 7]);
    // (0.6.518) None of the named resolutions: « ··· » lit in their place.
    assert.equal(resolutionShown(body).named, '···');
    assert.equal(format(), '16:9');
    assert.deepEqual(await sent(), [1920, 1080]);
    // 1280 × 800 (16:10): no format is that, the nearest one (3:2) in place of « ··· », and its very
    // size; not the format and the size of the take before.
    runs.unshift(take('b', 1280, 800));
    studio.invalidate();
    await studio.open();
    assert.equal(size(), '1280 × 800');
    assert.equal(format(), '3:2');
    assert.deepEqual(await sent(), [1280, 800]);
    // Another format chosen: a size of its list (the nearest by its points), and nothing else in « ··· ».
    chooseFormat(body, '1:1');
    assert.equal(size(), '1024 × 1024');
    assert.equal(resolutionShown(body).of, 6);
    // Proposed by Moodix AI at 1080 × 1920, then answered: its size stays once its take is made.
    const answer = studio.propose(proposed, new AbortController().signal);
    await settle();
    assert.equal(size(), '1080 × 1920');
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    runs.unshift(take('c', 1080, 1920));
    await studio.settled({ record: { id: 'c' } });
    assert.equal(body.find('studio-frame-result')[0].src, '/c.png');
    assert.equal(size(), '1080 × 1920');
    assert.equal(format(), '9:16');
    assert.deepEqual(await sent(), [1080, 1920]);
    // A proposal of no format (1280 × 800) is read with the nearest one: the format in hand stayed.
    const { proposedValues } = await import('../public/studio.mjs'),
      wide = { ...proposed.plan, parameters: { ...proposed.plan.parameters, width: 1280, height: 800 } };
    assert.deepEqual(
      ['format', 'size'].map(key => proposedValues({ ...proposed, plan: wide }, [krea])[key]),
      ['3:2', '1280x800'],
    );
  } finally {
    restore();
  }
});

test('the Prises are the project’s: the creations of its other conversations dragged into a slot become inputs', async () => {
  const scail = {
      id: 's',
      name: 'SCAIL-2',
      verb: 'replace_character',
      follows: true,
      seeded: true,
      roles: {
        source: { count: 1, media: ['video'], many: false, required: true },
        reference: { count: 1, media: ['image'], many: false, required: true },
      },
      settings: [],
    },
    runs = [
      // Made in another conversation of the project.
      {
        id: 'clip',
        conversationId: 'other',
        mediaType: 'video',
        prompt: 'une fille cueille une pomme',
        outputs: [{ originalUrl: '/clip.mp4', thumbUrl: '/clip.jpg', width: 896, height: 512 }],
      },
      { id: 'face', conversationId: 'c1', prompt: 'un joueur', outputs: [{ originalUrl: '/face.png', thumbUrl: '/face.jpg' }] },
    ];
  const page = await studioPage(
    { replace_character: [scail] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
    { runs, project: () => 'p1' },
  );
  const { body, asked, notices, restore } = page;
  try {
    // Read for the whole project, with the open conversation.
    assert.ok(asked.some(([route]) => route === 'project-gallery/p1?images=0&conversation=c1'));
    page.mode('video');
    // (0.6.600) A take of the Prises of the bobine carried into a case of the panel (the Sortie before).
    const items = () => prises(page),
      slots = () => body.find('studio-slot'),
      event = { preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [], setData() {} } },
      carry = (item, slot) => {
        items()[item].ondragstart(event);
        slots()[slot].ondrop(event);
      };
    // The whole project (16/11: the takes are shared in it): the clip of another conversation and
    // the image of this one.
    assert.equal(items().length, 2);
    // An image is not the video to follow; the clip is.
    carry(1, 0);
    assert.match(notices.at(-1), /attend une vidéo/);
    assert.doesNotMatch(slots()[0].className, /is-filled/);
    carry(0, 0);
    carry(1, 1);
    assert.deepEqual(
      slots().map(tile => tile.children[0].children[0]?.src),
      ['/clip.jpg', '/face.jpg'],
    );
    page.prompt().value = 'A young man picks an apple.';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    await settle();
    // The clip keeps its conversation: the server finds it there.
    const [, action] = asked.findLast(([route]) => route === 'tools/action');
    assert.deepEqual(action.arguments.source, { output: 'clip', conversation: 'other' });
    assert.deepEqual(action.arguments.reference, { output: 'face' });
  } finally {
    restore();
  }
});

test('a click on an empty case opens the files of the computer, on a piece given its small window with « Changer… » and « Retirer » (0.6.204)', async () => {
  const image = {
      id: 'w',
      name: 'Image',
      roles: { source: { count: 1, media: ['image'], many: false } },
      limits: sizes,
      size: { width: 1024, height: 1024 },
      settings: [],
    },
    runs = [{ id: 'face', conversationId: 'c1', prompt: 'un joueur', outputs: [{ originalUrl: '/face.png', thumbUrl: '/face.jpg' }] }];
  const page = await studioPage({ create_image: [image] }, {}, { runs, project: () => 'p1' });
  const { body, restore } = page;
  try {
    const picker = page.page['studio-view'].children.find(child => child.tag === 'input'),
      slot = () => body.find('studio-slot')[0];
    assert.equal(picker.clicks ?? 0, 0);
    slot().find('studio-slot-pick')[0].onclick();
    assert.equal(picker.clicks, 1, 'the files of the computer, at once');
    assert.equal(picker.accept, 'image/png,image/jpeg,image/webp');
    assert.equal(body.find('studio-shelf').length, 0);
    assert.equal(body.find('studio-input-block').length, 1, 'nothing opens under the inputs');
    // (0.6.201, capture 99) The image to modify alone on the plateau, its word under it; its row named whole.
    assert.deepEqual(body.find('studio-piece-word').map(word => word.textContent), ['À modifier']);
    assert.deepEqual(body.find('studio-pieces').map(row => row.attributes['aria-label']), ['Image à modifier']);
    // The file chosen fills the case. (0.6.204, capture 99) A click on it opens its small window, no longer the
    // files at once: its name, what it is, and at its foot « Changer… » and « Retirer ». Nothing to set with it.
    picker.files = [{ name: 'visage.png', type: 'image/png' }];
    await picker.onchange();
    await settle();
    assert.match(slot().className, /is-filled/);
    const pane = () => body.find('studio-piece-window'),
      foot = () => pane()[0].find('studio-window-foot')[0].children,
      press = name => foot().find(part => part.children[0]?.textContent === name);
    slot().find('studio-slot-pick')[0].onclick();
    assert.deepEqual([picker.clicks, pane().length], [1, 1]);
    assert.deepEqual(pane()[0].children.map(part => part.className), ['studio-window-title', 'studio-window-foot']);
    assert.deepEqual([pane()[0].children[0].textContent, foot()[0].textContent], ['Image à modifier', '#ref1 · visage.png']);
    assert.deepEqual(foot().slice(1).map(part => [part.children[0].textContent, part.disabled, part.title]), [
      ['Changer…', false, undefined],
      ['Retirer', undefined, undefined],
    ]);
    // « Changer… »: the files of the computer for this case, its window closed.
    press('Changer…').onclick();
    assert.deepEqual([picker.clicks, picker.accept], [2, 'image/png,image/jpeg,image/webp']);
    page.studio.render();
    assert.equal(pane().length, 0);
    picker.files = [{ name: 'autre.png', type: 'image/png' }];
    await picker.onchange();
    await settle();
    assert.equal(slot().children[0].children[0].src, '/preview/autre.png');
    // A take of the project carried into the case (0.6.600: from the Prises) says its number at the foot of its window.
    const carried = { preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [], setData() {} } };
    prises(page)[0].ondragstart(carried);
    slot().ondrop(carried);
    slot().find('studio-slot-pick')[0].onclick();
    assert.equal(foot()[0].textContent, 'PRISE 1 · IMAGE');
    // « Retirer »: the case empty again, its window gone with it.
    press('Retirer').onclick();
    assert.deepEqual([/is-filled/.test(slot().className), pane().length], [false, 0]);
    // Its × takes it back the same way, its window open or not.
    picker.files = [{ name: 'visage.png', type: 'image/png' }];
    slot().find('studio-slot-pick')[0].onclick();
    await picker.onchange();
    await settle();
    slot().find('studio-slot-pick')[0].onclick();
    assert.equal(pane().length, 1);
    slot().find('studio-slot-remove')[0].onclick();
    assert.deepEqual([/is-filled/.test(slot().className), pane().length], [false, 0]);
    // Given again: no window left open from before.
    slot().find('studio-slot-pick')[0].onclick();
    await picker.onchange();
    await settle();
    assert.deepEqual([/is-filled/.test(slot().className), pane().length], [true, 0]);
  } finally {
    restore();
  }
});

// (0.6.600) The round buttons « Prolonger » and « Animer » on the pictures of the Sortie, and its button that chose the
// kind shown, are gone with it: a tile of the Prises holds no button (its actions in its menu, takeMenu), their kinds
// chosen by « Tout ⌄ » of the Prises (public/montage.mjs, tests/montage-ui.mjs).

// ------------------------------------------------------------------ a creation looked at on the screen (16/11)
const lookModels = () => {
  const krea = {
      id: 'k',
      name: 'Krea 2',
      family: 'krea2',
      seeded: true,
      direct: true,
      roles: { source: { count: 1, media: ['image'] } },
      inputs: { img2img: 'source' },
      limits: sizes,
      size: { width: 1024, height: 1024 },
      settings: [{ key: 'steps', type: 'number', min: 1, max: 50, default: 8 }],
    },
    clip = {
      id: 'v',
      name: 'Clip',
      family: 'ltx25',
      seeded: true,
      direct: true,
      roles: { start_image: { count: 1, media: ['image'] } },
      inputs: { start_image: 'start_image' },
      limits: sizes,
      size: { width: 768, height: 448 },
      lengths: { seconds: [121 / 24, 193 / 24], standard: 121 / 24 },
      settings: [],
    };
  const sound = { id: 's', name: 'Bruitages', roles: {}, settings: [{ key: 'seconds', type: 'number', min: 1, max: 30, default: 10 }] };
  return { create_image: [krea], create_video: [clip], create_audio: [sound] };
};
const lookRuns = () => [
  {
    id: 'film',
    conversationId: 'c2',
    mediaType: 'video',
    workflowId: 'v',
    workflowName: 'Clip',
    prompt: 'un renard court dans la neige',
    parameters: { width: 1344, height: 768, frames: 193, fps: 24, seed: 777, references: [{ role: 'start_image', output_id: 'fox' }] },
    outputs: [{ originalUrl: '/film.mp4', thumbUrl: '/film.jpg', take: 9 }],
  },
  {
    id: 'fox',
    conversationId: 'c1',
    workflowId: 'k',
    workflowName: 'Krea 2',
    prompt: 'un renard',
    parameters: { width: 768, height: 1344, steps: 20, seed: 4242 },
    outputs: [{ originalUrl: '/fox.png', thumbUrl: '/fox.jpg', take: 3 }],
  },
];
const dropOn = (page, transfer) =>
  page.body.find('studio-stage')[0].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: transfer });
const seedOf = async page => {
  await page.body.find('studio-go')[0].onclick();
  await settle();
  return page.asked.findLast(([route]) => route === 'tools/action')[1].arguments;
};
const lookRoutes = {
  'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
  'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
};

test('a take dropped on the screen is shown there with all that made it, its very seed (« Plus de réglages » left closed, 0.6.206); « Revenir » gives the Studio back', async () => {
  const page = await studioPage(lookModels(), lookRoutes, { runs: lookRuns(), project: () => 'p1' });
  const { body, studio, restore } = page;
  const back = () => body.find('studio-look-back')[0],
    onScreen = () => screenOf(body.find('studio-frame-result')[0])?.src ?? null,
    slots = () => body.find('studio-slot').map(tile => tile.children[0].children[0]?.src ?? null);
  try {
    // The conversation « c1 »: its image on the screen, its settings (not its seed: it was drawn).
    assert.equal(body.dataset.mode, 'image');
    assert.equal(onScreen(), '/fox.png');
    assert.equal(back(), undefined, 'nothing looked at: no way back');
    page.prompt().value = 'mon idée en cours';
    page.prompt().oninput();
    assert.equal(body.find('studio-rare')[0].hidden, true);
    // The clip of another conversation of the project, dragged from the Prises (0.6.600, the Sortie before) to the
    // screen.
    const transfer = { files: [], types: [], setData() {} };
    priseOf(page, 'film').ondragstart({ dataTransfer: transfer });
    const stage = body.find('studio-stage')[0],
      over = { preventDefault: () => (over.taken = true), dataTransfer: transfer };
    stage.ondragover(over);
    assert.equal(over.taken, true, 'the screen takes it');
    dropOn(page, transfer);
    // Its kind is open, it is on the screen, and the Studio is as it was to make it.
    assert.equal(body.dataset.mode, 'video');
    assert.equal(onScreen(), '/film.mp4');
    assert.equal(page.prompt().value, 'un renard court dans la neige');
    assert.deepEqual(slots(), ['/fox.jpg', null], 'its start image back, with an empty end slot');
    // (0.6.206) « Plus de réglages » is not opened for it any more: a window now, it would hide the take
    // looked at. Its seed is there for the one who opens it.
    assert.equal(body.find('studio-rare')[0].hidden, true, '« Plus de réglages » left closed');
    assert.equal(body.find('studio-seed')[0].children[1].value, '777');
    // The actions of that take, on the bar under the screen.
    assert.ok(body.find('output-actions')[0].children.length > 0);
    let args = await seedOf(page);
    assert.deepEqual([args.width, args.height, args.seed], [1344, 768, 777], 'its very seed');
    assert.ok(Math.abs(args.duration - 193 / 24) < 1e-9);
    // « Revenir », (0.6.600) its icon on the line of the model, its words in its bubble: the clip leaves, the Studio is
    // as before.
    assert.deepEqual(
      [back().children.at(-1).glyph, back().attributes['aria-label']],
      ['undo', 'Revenir à mes réglages : retirer ce média de l’écran'],
    );
    assert.match(back().title, /remettre vos réglages d’avant/);
    back().onclick();
    assert.equal(body.dataset.mode, 'image');
    assert.equal(onScreen(), '/fox.png');
    assert.equal(page.prompt().value, 'mon idée en cours');
    assert.equal(body.find('studio-rare')[0].hidden, true);
    assert.equal(back(), undefined);
    args = await seedOf(page);
    assert.deepEqual([args.width, args.height, args.steps, args.seed], [768, 1344, 20, undefined]);
    // « Afficher dans le Studio », from the chat: the same.
    studio.show(lookRuns()[0]);
    assert.equal(body.dataset.mode, 'video');
    assert.equal(page.prompt().value, 'un renard court dans la neige');
    assert.ok(back());
    // Looked at twice in a row: « Revenir » still leads to the Studio of before the first.
    studio.show(lookRuns()[1]);
    assert.equal(page.prompt().value, 'un renard');
    assert.equal((await seedOf(page)).seed, 4242);
    back().onclick();
    assert.equal(page.prompt().value, 'mon idée en cours');
    // An image of a case is not a creation to look at: the screen leaves it.
    const slotDrag = { preventDefault: () => (slotDrag.taken = true), dataTransfer: { types: [], files: [] } };
    body.find('studio-stage')[0].ondragover(slotDrag);
    assert.equal(slotDrag.taken, undefined);
  } finally {
    restore();
  }
});

test('a file dropped on the screen: one Moodix made says what made it, whatever its name; one from elsewhere changes no setting', async () => {
  const { mp4Box, pngChunk } = await import('../public/media-info.mjs');
  const be = value => {
      const bytes = Buffer.alloc(4);
      bytes.writeUInt32BE(value);
      return bytes;
    },
    box = (type, data) => Buffer.concat([be(8 + data.length), Buffer.from(type, 'ascii'), data]),
    film = Buffer.concat([box('ftyp', Buffer.from('isomiso2', 'latin1')), box('mdat', Buffer.alloc(32))]),
    signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    picture = sheet => Buffer.concat([signature, box2('IHDR', Buffer.alloc(13)), ...(sheet ? [Buffer.from(pngChunk(sheet))] : []), box2('IEND', Buffer.alloc(0))]),
    box2 = (type, data) => Buffer.concat([be(data.length), Buffer.from(type, 'ascii'), data, be(0)]),
    file = (bytes, name, type) => new File([bytes], name, { type });
  const page = await studioPage(lookModels(), lookRoutes, { runs: lookRuns(), project: () => 'p1' });
  const { body, notices, restore } = page;
  const back = () => body.find('studio-look-back')[0],
    onScreen = () => screenOf(body.find('studio-frame-result')[0])?.src ?? null,
    drop = async dropped => {
      dropOn(page, { files: [dropped], types: ['Files'] });
      await settle();
    };
  try {
    page.prompt().value = 'mon idée en cours';
    page.prompt().oninput();
    // A clip of this project, renamed on the disk: its sheet names it; it is that take.
    await drop(file(Buffer.concat([film, Buffer.from(mp4Box({ moodix: 1, id: 'film', mediaType: 'video' }))]), 'vacances (1).mp4', 'video/mp4'));
    assert.equal(body.dataset.mode, 'video');
    assert.equal(onScreen(), '/film.mp4', 'the take itself, not a copy of the file');
    assert.equal(page.prompt().value, 'un renard court dans la neige');
    assert.equal((await seedOf(page)).seed, 777);
    back().onclick();
    // An image Moodix made elsewhere (another project, another computer): kept as a reference of the
    // project, shown from there, with what its sheet says made it.
    const elsewhere = { moodix: 1, id: 'ailleurs', mediaType: 'image', workflowId: 'k', workflowName: 'Krea 2', prompt: 'un phare', parameters: { width: 1344, height: 768, steps: 30, seed: 99 } };
    await drop(file(picture(elsewhere), 'phare.png', 'image/png'));
    assert.equal(body.dataset.mode, 'image');
    assert.equal(onScreen(), '/preview/phare.png');
    assert.equal(page.prompt().value, 'un phare');
    assert.equal(body.find('studio-rare')[0].hidden, true);
    let made = await seedOf(page);
    assert.deepEqual([made.width, made.height, made.steps, made.seed], [1344, 768, 30, 99]);
    // Its actions take it as a reference of the project.
    assert.ok(body.find('output-actions')[0].children.length > 0);
    back().onclick();
    assert.equal(page.prompt().value, 'mon idée en cours');
    // Made with a model this installation does not have: said, the settings untouched.
    await drop(file(picture({ ...elsewhere, workflowId: 'inconnu', workflowName: 'Flux 3' }), 'flux.png', 'image/png'));
    assert.equal(page.prompt().value, 'mon idée en cours');
    assert.equal(body.find('studio-error')[0].textContent, 'Créé avec Flux 3, qui n’est pas disponible ici : vos réglages sont restés tels quels.');
    back().onclick();
    // A photo from elsewhere: on the screen, and nothing of the settings changes.
    await drop(file(picture(null), 'photo.png', 'image/png'));
    assert.equal(onScreen(), '/preview/photo.png');
    assert.equal(page.prompt().value, 'mon idée en cours');
    assert.equal(body.find('studio-rare')[0].hidden, true);
    assert.equal(body.find('studio-error').length, 0);
    made = await seedOf(page);
    assert.deepEqual([made.steps, made.seed], [20, undefined], 'the settings of before');
    assert.ok(back());
    back().onclick();
    assert.equal(onScreen(), '/fox.png');
    // A sound: its kind opens, it plays from the file itself; no action on a sound.
    const made0 = [],
      given = [],
      urls = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = blob => (made0.push(blob), 'blob:son');
    URL.revokeObjectURL = address => given.push(address);
    try {
      await drop(file(Buffer.from('RIFF\x24\0\0\0WAVEfmt ', 'latin1'), 'pluie.wav', 'audio/wav'));
      assert.equal(body.dataset.mode, 'audio');
      back().onclick();
      assert.deepEqual(given, ['blob:son'], 'the address of the file given back');
    } finally {
      URL.createObjectURL = urls.create;
      URL.revokeObjectURL = urls.revoke;
    }
    // Neither an image, a clip nor a sound: said, nothing changes.
    await drop(file(Buffer.from('%PDF-1.7'), 'notes.pdf', 'application/pdf'));
    assert.match(notices.at(-1), /ni une image, ni une vidéo, ni un son/);
    assert.equal(back(), undefined);
  } finally {
    restore();
  }
  // A kind no model makes here has no screen to open: said, nothing changes, nothing is kept.
  const { create_image } = lookModels(),
    alone = await studioPage({ create_image }, lookRoutes, { runs: [lookRuns()[1]], project: () => 'p1' });
  try {
    dropOn(alone, { files: [file(Buffer.from('RIFF\x24\0\0\0WAVEfmt ', 'latin1'), 'pluie.wav', 'audio/wav')], types: ['Files'] });
    await settle();
    assert.equal(alone.notices.at(-1), 'Aucun modèle de son n’est prêt : ce média ne peut pas être montré dans le Studio.');
    assert.equal(alone.body.dataset.mode, 'image');
    assert.equal(alone.body.find('studio-look-back').length, 0);
  } finally {
    alone.restore();
  }
});

test('the take on the screen is a little smaller than its frame and rounded on its own, whatever the format chosen', async () => {
  const read = async name => (await (await import('node:fs/promises')).readFile(new URL('../public/' + name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const css = await read('moodix.css'),
    rule = selector => {
      const at = css.lastIndexOf('\n' + selector + ' {\n');
      assert.ok(at >= 0, selector);
      return css.slice(at, css.indexOf('\n}\n', at));
    };
  // 8 px all around, in the middle of the frame, corners of its own.
  const take = rule('#studio-view .studio-frame > :is(img, video, .studio-frame-clip).studio-frame-result');
  assert.match(take, /width: calc\(100% - 16px\);/);
  assert.match(take, /height: calc\(100% - 16px\);/);
  assert.match(take, /border-radius: 10px;/);
  assert.match(take, /top: 50%;\n  left: 50%;/);
  assert.match(take, /transform: translate\(-50%, -50%\);/);
  // Its box has its own shape, as large as the frame allows: rounded even in a frame of another format.
  const shaped = rule("#studio-view .studio-frame > :is(img, video, .studio-frame-clip).studio-frame-result[style*='--media-ratio']");
  assert.match(shaped, /width: min\(100cqw - 16px, \(100cqh - 16px\) \* var\(--media-ratio\)\);/);
  assert.match(shaped, /aspect-ratio: var\(--media-ratio\);/);
  assert.match(rule('#studio-view .studio-frame'), /container-type: size;/);
  const source = await read('studio.mjs');
  assert.match(source, /const known = sizeOfRecord\(record\);\n    if \(known\) shaped\(known\.width, known\.height\);/);
});

// (0.6.600) The reading under the screen (mediaTransport) listens to the clip beside the handler screenMedia gave it:
// the shape of a clip read (--media-ratio) and its size (measuredOnScreen) are taken once its file is read.
test('(0.6.600) the shape of a clip on the screen is taken from the clip once it is read', async () => {
  // That shape is said by the Studio: from the record at once, from the picture once it is read.
  const video = { id: 'v', name: 'Clip', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [] },
    clip = { id: 'c', mediaType: 'video', prompt: 'un renard', outputs: [{ originalUrl: '/clip.mp4' }], parameters: { width: 768, height: 448, frames: 121, fps: 24 } };
  const page = await studioPage({ create_video: [video] }, {}, { runs: [clip] });
  try {
    // (A clip: its box takes the shape, read from the clip in it, 0.6.97.)
    const [box] = page.body.find('studio-frame-result'),
      shown = screenOf(box),
      said = [];
    box.style.setProperty = (name, value) => said.push([name, value]);
    shown.videoWidth = 1024;
    shown.videoHeight = 1024;
    shown.onloadedmetadata();
    assert.deepEqual(said, [['--media-ratio', '1.0000']]);
  } finally {
    page.restore();
  }
});

test('Moodix AI continues a clip of the disk (« #ref1 »): the Studio shows that clip being continued, not the empty cases of a new video', async () => {
  // As the application describes them: a new video with LTX 2.5 takes a start, an end and references;
  // a continuation takes its clip alone.
  const create = {
      id: 'ltx',
      name: 'LTX 2.5',
      verb: 'create_video',
      roles: { start_image: { count: 1, media: ['image'] }, end_image: { count: 1, media: ['image'] }, reference: { count: 2, media: ['image'], many: true } },
      exclusive: [['source'], ['reference']],
      limits: sizes,
      size: { width: 768, height: 448 },
      stages: true,
      seeded: true,
      lengths: { seconds: [121 / 24, 145 / 24], standard: 121 / 24 },
      settings: [],
    },
    extend = {
      ...create,
      verb: 'extend_video',
      roles: { source: { count: 1, media: ['video'], many: false, required: true }, reference: { count: 0, media: [], many: true } },
      lengths: { seconds: [4, 5, 6], standard: 5 },
    },
    view = { id: '5126b40d', name: 'view.mp4', label: '#ref1', width: 1152, height: 2048, originalUrl: '/media/view/original', previewUrl: '/media/view/preview' },
    request = {
      requestId: 'q1',
      approvalToken: 't1',
      tool: 'extend_video',
      mediaType: 'video',
      workflowName: 'LTX 2.5',
      resolution: { width: 1152, height: 2048 },
      call: { id: 'call1', type: 'function', function: { name: 'extend_video', arguments: '{}' } },
      plan: {
        prompt: 'The video ends with a cut to a distant staircase climbing through clouds.',
        stage: 'draft',
        parameters: { width: 1152, height: 2048, frames: 129, fps: 24, seed: 5936987926593958, overlap_frames: 9 },
        editable: { prompt: true, stages: [], parameters: [{ key: 'frames', type: 'integer', value: 129 }], references: [[]] },
        references: [{ input: 'source', role: 'source_video', as: 'source', resource_id: '5126b40d', label: '#ref1 · view.mp4', roleLabel: 'Vidéo à prolonger' }],
        loras: [],
      },
    };
  const page = await studioPage(
    { create_video: [create], extend_video: [extend] },
    {},
    { runs: [], targets: true, resource: id => (id === view.id ? view : null) },
  );
  const { body, studio, restore } = page;
  try {
    const answer = studio.propose(structuredClone(request), new AbortController().signal);
    await until(setAndWaiting(page));
    assert.equal(body.dataset.mode, 'video');
    // The clip continued is named, and on the screen: it is not a take of the Sortie. (0.6.198) A video
    // without a number of take: « Suite de la vidéo » (« Suite du clip » before). (0.6.207) On its piece, the
    // first of the plateau, and in the window of that piece.
    assert.deepEqual(prolonged(body), ['À prolonger · view.mp4']);
    assert.equal(prolongWindow(body).about, 'Suite de la vidéo : view.mp4');
    const shown = screenOf(body.find('studio-frame-result')[0]);
    assert.deepEqual([shown.tag, shown.src, shown.poster], ['video', '/media/view/original', '/media/view/preview']);
    assert.equal(body.find('studio-go-label')[0].textContent, 'Créer');
    // The clip replaces the start slot, and the unsupported end stays visible and disabled.
    const titles = body.find('studio-piece-word').map(title => title.textContent);
    const [source, end] = body.find('studio-slot');
    assert.deepEqual([source.dataset.slot, end.dataset.slot], ['source-0', 'end_image-0']);
    assert.equal(end.find('studio-slot-pick')[0].disabled, true);
    assert.deepEqual(titles, ['À prolonger', 'Fin']);
    assert.equal(page.prompt().value, request.plan.prompt);
    // (0.6.113) A continuation the user did not want (« modifie cette prise », 19/11): no format to
    // choose in it, and no way out but « Refuser ». « Nouvelle vidéo », (0.6.207) at the foot of the window
    // of the clip, refuses it and leaves its prompt for a new video, whose format is the user's to set.
    // No « Retirer » nor × there: its clip is that of Moodix AI.
    // (0.6.518) Shown greyed, why in their bubble (maquette « format et résolution », capture 4a): they went before.
    // (0.6.600) In their lists under the screen.
    const [format] = body.find('studio-bar-format'),
      [size] = body.find('studio-bar-size');
    assert.deepEqual([format.disabled, size.disabled], [true, true], 'a continuation has the format of its clip');
    assert.match(format.title, /^Une suite garde le format et la taille de sa vidéo/);
    assert.equal(size.title, format.title);
    assert.deepEqual([prolongWindow(body).ways, body.find('studio-prolong')[0].find('studio-slot-remove').length], [['Nouvelle vidéo'], 0]);
    const way = prolongWindow(body).way('Nouvelle vidéo');
    assert.match(way.title, /garder son prompt et ses images pour une nouvelle vidéo/);
    way.onclick();
    assert.equal(await answer, 'deny');
    assert.deepEqual(prolonged(body), []);
    assert.equal(body.find('studio-go-label')[0].textContent, 'Créer');
    assert.equal(page.prompt().value, request.plan.prompt, 'its prompt stays');
    assert.equal(body.find('studio-bar-format')[0].disabled, false, 'the format can be chosen again');
    assert.equal(studio.proposing(), false);
  } finally {
    restore();
  }
});

test('a proposal without images shows empty cases: an image left there by the user is not part of what will be made', async () => {
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  // The same proposal, with no image at all.
  const request = structuredClone(recorded.request);
  request.plan.references = [];
  request.plan.editable.references = [];
  const page = await studioPage(tools, {}, { runs, targets: true });
  const { body, studio, restore } = page;
  const filled = () => body.find('studio-slot').filter(tile => tile.className.includes('is-filled')).map(tile => tile.dataset.slot);
  try {
    // The user had put the take of the project as a start image, by hand.
    page.mode('video');
    const event = { preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [], types: [], setData() {} } };
    prises(page)[0].ondragstart(event);
    body.find('studio-slot')[0].ondrop(event);
    assert.equal(filled().length, 1);
    const answer = studio.propose(request, new AbortController().signal);
    await until(setAndWaiting(page));
    assert.deepEqual(filled(), [], 'nothing shown that the proposal does not use');
    assert.equal(litOf(page).some(key => key.startsWith('slot:')), false);
    studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    restore();
  }
});

test('a clip of the disk is continued with the model chosen in the Studio, which is said to the server', async () => {
  const roles = { source: { count: 1, media: ['video'], many: false, required: true }, reference: { count: 0, media: [], many: true } },
    lengths = { seconds: [4, 5, 6], standard: 5 },
    base = { limits: sizes, size: { width: 768, height: 448 }, seeded: true, settings: [], lengths },
    create = [
      { ...base, id: 'h3', name: 'MiniMax H3 Omni', verb: 'create_video', roles: {} },
      { ...base, id: 'ltx', name: 'LTX 2.5', verb: 'create_video', roles: {} },
    ],
    extend = create.map(model => ({ ...model, verb: 'extend_video', roles }));
  const page = await studioPage(
    { create_video: create, extend_video: extend },
    {
      'tools/actions': () => ({ extend_video: ['video'] }),
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
    { runs: [], project: () => 'p1' },
  );
  const { body, asked, restore } = page;
  try {
    // A video of the computer dropped on the screen: kept as a reference of the project.
    const film = Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from('ftypisomiso2'), Buffer.from([0, 0, 0, 12]), Buffer.from('mdat'), Buffer.alloc(4)]);
    page.mode('video');
    body.find('studio-stage')[0].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [new File([film], 'view.mp4', { type: 'video/mp4' })], types: ['Files'] } });
    await settle();
    assert.equal(screenOf(body.find('studio-frame-result')[0]).src, '/preview/view.mp4');
    // « Prolonger », on the bar of the screen.
    await settle();
    const extendIt = body.find('output-action-extend')[0];
    assert.ok(extendIt, 'the action is offered for a clip of the disk');
    extendIt.onclick();
    assert.deepEqual(prolonged(body), ['À prolonger · view.mp4']);
    assert.equal(prolongWindow(body).about, 'Suite de la vidéo : view.mp4');
    assert.equal(body.find('studio-go-label')[0].textContent, 'Créer');
    // No model made this clip: the list of the models that can continue one, to choose from.
    const [model] = body.find('studio-model-pick');
    assert.ok(model, 'the model is chosen');
    model.value = 'ltx';
    model.onchange();
    page.prompt().value = 'La caméra recule et découvre la vallée.';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    await settle();
    const [, action] = asked.findLast(([route]) => route === 'tools/action');
    assert.equal(action.name, 'extend_video');
    assert.deepEqual(action.arguments.source, { resource: 'r1' });
    assert.equal(action.arguments.workflow, 'ltx', 'the model chosen, not the first of the list');
  } finally {
    restore();
  }
  // A clip made here keeps the model that made it: not chosen, not named (the server knows it).
  const made = { id: 'c', mediaType: 'video', workflowId: 'ltx', prompt: 'un renard', outputs: [{ originalUrl: '/c.mp4', thumbUrl: '/c.jpg' }] };
  const own = await studioPage(
    { create_video: create, extend_video: extend },
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    { runs: [made] },
  );
  try {
    prolonger(own, 'c').onclick();
    assert.equal(prolonged(own.body).length, 1);
    assert.equal(own.body.find('studio-model-pick').length, 0);
    own.prompt().value = 'Il saute.';
    own.prompt().oninput();
    await own.body.find('studio-go')[0].onclick();
    await settle();
    const [, action] = own.asked.findLast(([route]) => route === 'tools/action');
    assert.deepEqual([action.arguments.source, action.arguments.workflow], [{ output: 'c' }, undefined]);
  } finally {
    own.restore();
  }
});

test('what a proposal of Moodix AI says of itself is read in the Studio, at the head of its column, while it waits', async () => {
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  const request = structuredClone(recorded.request),
    note = '#ref2 n’est pas transmise : LTX 2.5 ne prend pas d’image pour la suite d’une vidéo. Le générateur ne la verra pas, seul le prompt peut la décrire.';
  request.notes = [note, 'Durée ajoutée : 10 s → 8 s, la plus proche que LTX 2.5 permet.'];
  const page = await studioPage(tools, {}, { runs, targets: true });
  const { body, studio, restore } = page;
  const notes = () => body.find('studio-proposal-note').map(line => line.textContent);
  try {
    assert.deepEqual(notes(), [], 'nothing to say without a proposal');
    const answer = studio.propose(request, new AbortController().signal);
    await until(setAndWaiting(page));
    assert.deepEqual(notes(), request.notes);
    // In the column of the inputs, before the prompt: read without scrolling it.
    const [write] = body.find('studio-write')[0].find('studio-block-body'),
      at = name => write.children.findIndex(child => String(child.className).includes(name));
    assert.ok(at('studio-proposal-note') >= 0 && at('studio-proposal-note') < at('studio-prompt-field'), 'above the prompt');
    studio.decline();
    assert.equal(await answer, 'deny');
    assert.deepEqual(notes(), [], 'gone with the proposal');
  } finally {
    restore();
  }
});

// (0.6.547) « trop de texte, c'est chiant »: a note of a few words, the rest in the bubble under the pointer.
test('a note of a proposal says its few words in the Studio and the rest under the pointer', async () => {
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  const request = structuredClone(recorded.request),
    kept = 'Prompt de Moodix AI : à relire.',
    why =
      'Gardé tel que Moodix AI l’a écrit (le modèle de chat ne voit pas les images) : ' +
      'il doit décrire ce que la vidéo montre.';
  request.notes = [kept, 'Durée ajoutée : 10 s → 8 s, la plus proche que LTX 2.5 permet.'];
  request.noteTips = { [kept]: why };
  const page = await studioPage(tools, {}, { runs, targets: true });
  const { body, studio, restore } = page;
  try {
    const answer = studio.propose(request, new AbortController().signal);
    await until(setAndWaiting(page));
    const lines = body.find('studio-proposal-note');
    assert.deepEqual(
      lines.map(line => [line.textContent, line.dataset.tip]),
      [[kept, why], [request.notes[1], undefined]],
    );
    studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    restore();
  }
});

/**
 * What the head of the screen says of a proposal (studio-explain.mjs): who, then what (its non-breaking
 * spaces read as spaces); null without one.
 */
const explained = body => {
  const [line] = body.find('studio-screen-head')[0]?.find('studio-explain') ?? [];
  return line
    ? [line.find('studio-explain-who')[0].textContent, line.find('studio-explain-said')[0].textContent.replace(/ /g, ' ')]
    : null;
};

test('(0.6.540) the summary of Moodix AI heads the screen with « ‹ Chat », until its take is made', async () => {
  // In the Chat its words come over the card; in the Studio the settings moved under a long prompt,
  // and nothing said what was meant unless the chat of the Agent was opened again.
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  // An image model too: the Studio opens in Image with its screen, then goes to Vidéo for the proposal.
  tools.create_image = [{ id: 'k', name: 'Krea 2', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] }];
  let chats = 0;
  const page = await studioPage(tools, {}, { runs, targets: true, extra: { openConversation: () => chats++ } });
  const { body, studio, restore } = page;
  try {
    assert.equal(explained(body), null, 'nothing to say without a proposal');
    let answer = studio.propose(structuredClone(recorded.request), new AbortController().signal, { said: recorded.content });
    await until(setAndWaiting(page));
    // Its first sentence (the mock-up of 1/12: one sentence), as French sets it: « : » never alone on a line.
    const first = 'Je règle le Studio : LTX 2.5, le portrait en image de début, 6 secondes en 9:16.';
    assert.deepEqual(explained(body), ['Moodix AI', first]);
    assert.match(body.find('studio-explain-said')[0].textContent, /Studio : LTX 2\.5/);
    // « ‹ Chat » goes back to the conversation; nothing unfolds there any more.
    const [back] = body.find('studio-explain-back');
    assert.equal(back.attributes['aria-label'], 'Revenir à la conversation');
    assert.equal(back.dataset.tip, 'Revenir à la conversation');
    assert.equal(back.find('studio-explain-back-word')[0].textContent, 'Chat');
    back.onclick();
    assert.equal(chats, 1);
    assert.equal(body.find('studio-explain-more').length, 0);
    // In the place of « Moodix AI règle le Studio »: the step of a generation is said there too.
    assert.equal(body.find('studio-ai-line').length, 0);
    assert.equal(body.find('studio-progress')[0].hidden, true);
    // Refused: it goes with the proposal.
    studio.decline();
    assert.equal(await answer, 'deny');
    assert.equal(explained(body), null);

    // Another proposal says its own words; a word of Markdown is read as plain text, its list left out.
    answer = studio.propose(structuredClone(recorded.request), new AbortController().signal, {
      said: '**Plan fixe** de 6 s : la neige tombe, elle lève la tête.\n\n- la neige ;\n- la tête.',
    });
    await until(setAndWaiting(page));
    const words = 'Plan fixe de 6 s : la neige tombe, elle lève la tête.';
    assert.deepEqual(explained(body), ['Moodix AI', words]);
    // Its words cut on their two lines: whole in its bubble, nothing to unfold.
    const [line] = body.find('studio-explain-text');
    assert.equal(line.dataset.tip, undefined, 'nothing cut, no bubble');
    Object.assign(line, { scrollHeight: 120, clientHeight: 38 });
    studio.render();
    assert.equal(line.dataset.tip.replace(/ /g, ' '), words);
    assert.equal(body.find('studio-explain-text')[0], line, 'the same line from one drawing to the next');
    // « Générer »: it stays while its take is made, with the light (the mock-up, a2), in the place of the step.
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.deepEqual(explained(body), ['Moodix AI', words]);
    assert.equal(body.find('studio-progress')[0].hidden, true);
    // Made: it goes with the light.
    const record = {
      id: 'r1',
      conversationId: 'c1',
      mediaType: 'video',
      workflowId: 'ltx',
      workflowName: 'LTX 2.5',
      prompt: 'neige',
      parameters: {},
      outputs: [{ originalUrl: '/r1.mp4', thumbUrl: '/r1.jpg', take: 9 }],
    };
    await studio.settled({ record });
    assert.equal(explained(body), null);
    assert.equal(litOf(page).length, 0);
  } finally {
    restore();
  }
});

test('(0.6.551) « vas-y » to the proposal that waits is its « Générer »; nothing waits, nothing goes', async () => {
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  const page = await studioPage(tools, {}, { runs, targets: true });
  try {
    assert.deepEqual(await page.studio.go(), { gone: true });
    const answer = page.studio.propose(structuredClone(recorded.request), new AbortController().signal);
    await until(setAndWaiting(page));
    assert.deepEqual(await page.studio.go(), { went: true });
    assert.equal(await answer, 'once');
    assert.deepEqual(await page.studio.go(), { gone: true });
  } finally {
    page.restore();
  }
});

test('(0.6.558) « vas-y » said before the proposal is set waits for it, never past « Générer » greyed', async () => {
  // (Relecture B3) Said at once, it found no values yet: false, and the Chat declined the proposal. Set, it went
  // past what greys « Générer » (its model not ready here).
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  const page = await studioPage(tools, {}, { runs, targets: true });
  try {
    const answer = page.studio.propose(structuredClone(recorded.request), new AbortController().signal),
      early = page.studio.go();
    assert.equal(page.studio.asking(), false);
    assert.deepEqual(await early, { went: true });
    assert.equal(await answer, 'once');
  } finally {
    page.restore();
  }
  const greyed = replayStudio();
  for (const workflow of greyed.tools.create_video)
    workflow.unavailable = 'Ce modèle n’est pas prêt sur cet ordinateur.';
  const held = await studioPage(greyed.tools, {}, { runs: greyed.runs, targets: true });
  try {
    let answered = false;
    void held.studio
      .propose(structuredClone(recorded.request), new AbortController().signal)
      .then(() => (answered = true), () => (answered = true));
    assert.deepEqual(await held.studio.go(), { why: 'Ce modèle n’est pas prêt sur cet ordinateur.' });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(answered, false, 'it still waits for « Générer »');
    assert.equal(held.studio.proposing(), true);
  } finally {
    held.restore();
  }
});

test('(0.6.558) the cube of the maquette under a proposal of Moodix AI: greyed, why in its bubble', async () => {
  // (Relecture B6) Lit under a proposal of LTX 2.5: its scene was made, but « Générer » makes the video without it.
  const { MAQUETTE_SAID } = await import('../public/maquette.mjs');
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  Object.assign(tools.create_video[1], { family: 'ltx25', camera: true });
  const page = await studioPage(tools, {}, { runs, targets: true });
  try {
    const answer = page.studio.propose(structuredClone(recorded.request), new AbortController().signal);
    await until(setAndWaiting(page));
    const cube = () => page.body.find('maquette-vue-tab').find(tab => tab.dataset.maquette === 'cube');
    assert.deepEqual([cube().dataset.tip, cube().attributes['aria-disabled']], [MAQUETTE_SAID.proposed, 'true']);
    assert.equal(page.asked.some(([route]) => route === 'studio/scene'), false);
    page.studio.decline();
    assert.equal(await answer, 'deny');
    assert.notEqual(cube().dataset.tip, MAQUETTE_SAID.proposed);
  } finally {
    page.restore();
  }
});

test('(0.6.554) a creation by hand after a proposal stopped: the summary and the light of Moodix AI go', async () => {
  // (Review of 1/12, point 1) Stopped, they stay (the mock-up, c4); the user then wrote a prompt of their own and
  // pressed « Générer »: during their creation the head of the screen still said the summary of Moodix AI, and
  // « Arrêter » its word, for good if it failed.
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 },
    settings: [], seeded: true };
  let finish;
  const page = await studioPage(
    { create_image: [image] },
    {
      'tools/action': () => ({ requestId: 'q2', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'running', progress: 'Génération…' }),
      'tools/job': () => new Promise(resolve => (finish = () => resolve({ id: 'j', state: 'error', error: 'rien' }))),
    },
    { runs: [] },
  );
  try {
    const prompt = 'Un chat roux dort sur un toit de Paris.',
      args = JSON.stringify({ prompt, intention: 'Un chat roux sur un toit.' });
    const request = {
      requestId: 'q',
      approvalToken: 't',
      tool: 'create_image',
      autoAllow: true,
      workflowName: 'Image',
      args: { workflow_id: 'w' },
      call: { id: 'call', type: 'function', function: { name: 'create_image', arguments: args } },
      plan: { prompt, parameters: { prompt, width: 1024, height: 1024, seed: 3 },
        editable: { prompt: true, parameters: [] }, references: [] },
    };
    assert.equal(await page.studio.propose(request, new AbortController().signal), 'auto');
    await page.studio.settled({ record: null, error: 'Génération arrêtée.' });
    const said = () => page.body.find('studio-explain-said')[0]?.textContent ?? '';
    assert.match(said(), /chat roux/, 'stopped: its summary stays');
    page.prompt().value = 'Un phare dans la tempête.';
    page.prompt().oninput();
    const made = page.body.find('studio-go')[0].onclick();
    for (let tries = 0; !finish && tries < 120; tries++) await settle();
    assert.ok(finish, 'the creation by hand began');
    assert.doesNotMatch(said(), /chat roux/, 'the summary of the proposal no longer heads the screen');
    assert.equal(litOf(page).length, 0, 'nothing lit');
    finish();
    await made;
  } finally {
    page.restore();
  }
});

test('(0.6.554) a proposal held by the server after « Générer » waits on screen for « Générer » again', async () => {
  // (Review of 1/12, point 5) A setting changed between the proposal and its start: the server holds it (409,
  // `held`), the page proposes it again (generation-runtime.mjs). The Studio still said « Préparation… » of the
  // first « Générer », which answered nothing any more.
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  const page = await studioPage(tools, {}, { runs, targets: true });
  const { body, studio, restore } = page;
  try {
    const first = studio.propose(structuredClone(recorded.request), new AbortController().signal);
    await until(setAndWaiting(page));
    await body.find('studio-go')[0].onclick();
    assert.equal(await first, 'once');
    const heldBack = Object.assign(structuredClone(recorded.request), { autoAllow: false, askedAgain: true }),
      again = studio.propose(heldBack, new AbortController().signal);
    await until(setAndWaiting(page));
    assert.ok(studio.proposing());
    await body.find('studio-go')[0].onclick();
    const late = new Promise(resolve => setTimeout(() => resolve('rien'), 300));
    assert.equal(await Promise.race([again, late]), 'once', '« Générer » answers it');
  } finally {
    restore();
  }
});

test('(0.6.554) the light of a continuation stays on its length while its take is made', async () => {
  // (Review of 1/12, point 6) « Générer » let go of the clip continued (`extending`): the light read the length of a
  // new video, and went out at once, when it stays during the creation. (An image joined to the message leaves its
  // case at « Générer », releaseInputs: its light has nothing left to be on.)
  const extend = {
      id: 'ltx',
      name: 'LTX 2.5',
      verb: 'extend_video',
      roles: { source: { count: 1, media: ['video'], many: false, required: true } },
      limits: sizes,
      size: { width: 768, height: 448 },
      stages: true,
      seeded: true,
      lengths: { seconds: [4, 5, 6], standard: 5 },
      settings: [],
    },
    create = { ...extend, verb: 'create_video', roles: { start_image: { count: 1, media: ['image'] } },
      lengths: { seconds: [121 / 24, 145 / 24], standard: 121 / 24 } },
    clip = { id: 'clip', prompt: 'Un phare', mediaType: 'video', workflowId: 'ltx',
      parameters: { width: 768, height: 448, frames: 121, fps: 24 },
      outputs: [{ take: 4, thumbUrl: '/clip.webp', originalUrl: '/clip.mp4', width: 768, height: 448 }] },
    request = {
      requestId: 'q1',
      approvalToken: 't1',
      tool: 'extend_video',
      mediaType: 'video',
      workflowName: 'LTX 2.5',
      resolution: { width: 768, height: 448 },
      call: { id: 'c1', type: 'function', function: { name: 'extend_video', arguments: '{"duration":4}' } },
      plan: {
        prompt: 'The beam of the lighthouse sweeps the sea.',
        stage: 'draft',
        parameters: { width: 768, height: 448, frames: 105, fps: 24, seed: 5, overlap_frames: 9 },
        editable: { prompt: true, stages: [], parameters: [{ key: 'frames', type: 'integer', value: 105 }],
          references: [[]] },
        references: [{ input: 'source', role: 'source_video', as: 'source', output_id: 'clip', output_index: 0,
          take: 4, label: 'Prise 4', roleLabel: 'Vidéo à prolonger' }],
        loras: [],
      },
    };
  const page = await studioPage({ create_video: [create], extend_video: [extend] }, {},
    { runs: [clip], targets: true });
  const { body, studio, restore } = page;
  try {
    const answer = studio.propose(structuredClone(request), new AbortController().signal);
    await until(setAndWaiting(page));
    assert.ok(litOf(page).includes('duration'), litOf(page).join(' | '));
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    studio.render();
    assert.ok(litOf(page).includes('duration'), 'its length stays lit while it is made: ' + litOf(page).join(' | '));
  } finally {
    restore();
  }
});

test('(0.6.552) the question of Moodix AI over « Générer »: its answer typed, kept, sent as a message', async () => {
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio(),
    answers = [];
  const page = await studioPage(tools, {}, { runs, targets: true, extra: { answer: text => answers.push(text) } });
  const { body, studio, restore } = page;
  const asked = () => body.find('studio-ask')[0] ?? null;
  try {
    // Without a question: nothing over « Générer ».
    let answer = studio.propose(structuredClone(recorded.request), new AbortController().signal, {});
    await until(setAndWaiting(page));
    assert.equal(asked(), null);
    studio.decline();
    assert.equal(await answer, 'deny');
    // With one: its sentence and its field, (0.6.600) under the prompt, over the pieces (between the line under the
    // screen and the bar of « Générer » before).
    const question = 'Plutôt au couchant, comme la prise 3, ou en plein jour ?';
    answer = studio.propose({ ...structuredClone(recorded.request), question }, new AbortController().signal, {});
    await until(setAndWaiting(page));
    const box = asked(),
      [field] = body.find('studio-prompt-field'),
      holder = body.find('studio-block-body').find(block => block.children.includes(field)),
      names = holder.children.map(child => child.className);
    assert.ok(box, 'the question is shown');
    assert.equal(box.attributes['aria-label'], 'Question de Moodix AI');
    assert.equal(box.find('studio-ask-text')[0].textContent, question);
    assert.equal(holder.children.indexOf(box), holder.children.indexOf(field) + 1, names.join(' | '));
    const [words] = box.find('studio-ask-words'),
      [send] = box.find('studio-ask-send');
    assert.equal(words.id, 'studio-ask-words');
    assert.equal(words.placeholder, 'Répondre…');
    // Empty: the arrow greyed, its reason in its bubble; nothing sent.
    assert.equal(send.disabled, true);
    assert.equal(send.title, 'Écrivez ou dites votre réponse');
    send.onclick();
    assert.deepEqual(answers, []);
    // Typed: kept from one drawing to the next.
    words.value = 'Au couchant';
    words.oninput();
    assert.equal(send.disabled, false);
    studio.render();
    const [again] = asked().find('studio-ask-words');
    assert.equal(again.value, 'Au couchant');
    // Entrée sends it, as a message of the conversation; Maj + Entrée does not.
    let prevented = 0;
    again.onkeydown({ key: 'Enter', shiftKey: true, preventDefault: () => prevented++ });
    assert.deepEqual(answers, []);
    again.onkeydown({ key: 'Enter', preventDefault: () => prevented++ });
    assert.deepEqual(answers, ['Au couchant']);
    assert.equal(prevented, 1);
    // « Générer » still answers too: pressed, the question goes with the proposal.
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.equal(asked(), null, 'nothing asked while its take is made');
  } finally {
    restore();
  }
});

test('(0.6.558) the field of the question is emptied once its answer has left only', async () => {
  // (Relecture B2) Emptied before: « Envoyer » greyed, the answer disappeared from it without a word.
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  let leaves = false;
  const answers = [];
  const answer = async text => (answers.push(text), leaves);
  const page = await studioPage(tools, {}, { runs, targets: true, extra: { answer } });
  const words = () => page.body.find('studio-ask')[0].find('studio-ask-words')[0];
  try {
    const question = 'Plutôt au couchant, ou en plein jour ?';
    void page.studio.propose({ ...structuredClone(recorded.request), question }, new AbortController().signal, {});
    await until(setAndWaiting(page));
    words().value = 'Au couchant';
    words().oninput();
    words().onkeydown({ key: 'Enter', preventDefault() {} });
    await settle();
    assert.deepEqual(answers, ['Au couchant']);
    assert.equal(words().value, 'Au couchant', 'not left: kept');
    page.studio.render();
    assert.equal(words().value, 'Au couchant', 'kept from one drawing to the next');
    leaves = true;
    words().onkeydown({ key: 'Enter', preventDefault() {} });
    await settle();
    assert.deepEqual(answers, ['Au couchant', 'Au couchant']);
    assert.equal(words().value, '');
    page.studio.render();
    assert.equal(words().value, '');
    page.studio.decline();
  } finally {
    page.restore();
  }
});

test('(0.6.552) the dictation answers a question in its own place, first for Ctrl+M', async () => {
  const { readFile } = await import('node:fs/promises'),
    source = (await readFile(new URL('../public/dictation.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  assert.match(source, /ask: \{\n\s+field: '#studio-ask-words',/);
  assert.match(source, /const ORDER = \['ask', 'studio', 'bobine', 'chat'\];/);
});

test('(0.6.540) the summary: the call, the first sentence, else the Studio', async () => {
  const { summaryOf, firstSentence } = await import('../public/studio-explain.mjs');
  const call = args => ({ call: { function: { name: 'create_video', arguments: JSON.stringify(args) } } });
  const astronaut = 'Une astronaute marche sur Mars au couchant.',
    request = { ...call({ prompt: 'x', intention: astronaut }), mediaType: 'video' };
  const spaced = text => text.replace(/ /g, ' ');
  // The intention a video asks for (« shown on the card of the proposal »), before any word of the message.
  const voice = 'Autre chose.\n\nEt encore.';
  assert.deepEqual(summaryOf({ said: voice, request }), { words: astronaut, spoken: true });
  // `resume`, were the tools to ask for it (not asked today), before the intention.
  const resumed = summaryOf({ request: call({ resume: 'Un phare la nuit.', intention: 'Autre.' }) });
  assert.equal(resumed.words, 'Un phare la nuit.');
  // An intention left empty: the next one, the first sentence of its words, and only it.
  const image = { tool: 'create_image', workflowName: 'Krea 2', call: { function: { arguments: '{"intention":""}' } } };
  const voiced = summaryOf({
    said: 'Un phare seul sur sa falaise.\n\nUn phare, la nuit, en tempête.',
    request: image,
  });
  assert.deepEqual(voiced, { words: 'Un phare seul sur sa falaise.', spoken: true });
  // The first sentence of its words, set as French sets it.
  const told = summaryOf({ said: 'Je fais 4 affiches : Mars, un phare. Dites « Générer ».', request: image });
  assert.equal(spaced(told.words), 'Je fais 4 affiches : Mars, un phare.');
  // No true sentence (a list, « Voici : », two words, a code): the sentence of the application, « Proposition ».
  const square = { ...image, plan: { parameters: { width: 1024, height: 1024 } } },
    plain = { words: 'Une image en 1:1 avec Krea 2.', spoken: false };
  for (const said of ['', 'Voici :\n- un phare', 'D’accord.', '```json\n{}\n```'])
    assert.deepEqual(summaryOf({ said, request: square }), plain, said);
  // A call that cannot be read is no summary either.
  const unread = { tool: 'create_video', call: { function: { arguments: '{' } } };
  assert.equal(summaryOf({ request: unread }).words, 'Une vidéo.');
  const shot = 'Une vidéo de 6.5 s, puis la caméra recule.';
  assert.equal(firstSentence(shot + ' Ensuite rien.'), shot);
});

test('when Moodix AI wrote nothing the Studio says the proposal in a sentence of its own, from the proposal (0.6.95)', async () => {
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  const page = await studioPage(tools, {}, { runs, targets: true });
  const { body, studio, restore } = page;
  try {
    // (The local model often calls its tool without a word: nothing is asked of it for this.)
    const answer = studio.propose(structuredClone(recorded.request), new AbortController().signal);
    await until(setAndWaiting(page));
    assert.deepEqual(explained(body), ['Proposition', 'Une vidéo de 6 secondes en 9:16 avec LTX 2.5, qui part de la prise 1.']);
    studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    restore();
  }
  // The sentence of each kind of proposal: its length, its format, its model, what it starts from.
  const { proposalSentence, plainWords } = await import('../public/studio-explain.mjs');
  const take = (n, role, more = {}) => ({ label: 'Prise ' + n, role, ...more });
  const video = (references, parameters = { width: 768, height: 448, frames: 121, fps: 24 }) => ({
    tool: 'create_video',
    mediaType: 'video',
    workflowName: 'LTX 2.5',
    plan: { parameters, references },
  });
  assert.equal(
    proposalSentence(video([take(2, 'start_image'), take(3, 'end_image'), { label: '#ref1', role: 'msr_image' }])),
    'Une vidéo de 5 secondes en 16:9 avec LTX 2.5, qui part de la prise 2 et finit sur la prise 3, avec #ref1 comme sujet.',
  );
  assert.equal(
    proposalSentence(video([take(4, 'end_image'), take(5, 'msr_image'), take(6, 'msr_image')])),
    'Une vidéo de 5 secondes en 16:9 avec LTX 2.5, qui finit sur la prise 4, avec la prise 5 et la prise 6 comme sujets.',
  );
  // A continuation: what it adds, its frames less those it takes again from the clip.
  assert.equal(
    proposalSentence({
      tool: 'extend_video',
      mediaType: 'video',
      workflowName: 'LTX 2.5',
      plan: { parameters: { width: 768, height: 448, frames: 105, fps: 24, overlap_frames: 9 }, references: [take(7, 'source_video')] },
    }),
    'La suite de la prise 7 : 4 secondes de plus avec LTX 2.5.',
  );
  assert.equal(
    proposalSentence({
      tool: 'replace_character',
      mediaType: 'video',
      workflowName: 'Wan 2.1 SCAIL-2',
      plan: {
        parameters: { width: 672, height: 672 },
        references: [take(8, 'driving_video', { as: 'source' }), take(9, 'reference_image', { as: 'reference' })],
      },
    }),
    'Le personnage de la prise 8 remplacé par celui de la prise 9, avec Wan 2.1 SCAIL-2.',
  );
  const image = { tool: 'create_image', workflowName: 'Krea 2', resolution: { width: 1024, height: 1024 } };
  assert.equal(proposalSentence(image), 'Une image en 1:1 avec Krea 2.');
  assert.equal(
    proposalSentence({ ...image, plan: { references: [{ label: 'Image 1', role: 'img2img', as: 'source' }] } }),
    'Une image en 1:1 avec Krea 2, qui modifie l’image jointe.',
  );
  assert.equal(proposalSentence({ ...image, series: { index: 2, total: 5 } }), 'Une image en 1:1 avec Krea 2 (image 2 sur 5).');
  assert.equal(
    proposalSentence({ ...image, resolution: { width: 448, height: 768 } }, { purpose: 'character' }),
    'L’image du personnage en 9:16 avec Krea 2 : vous la verrez avant le remplacement.',
  );
  assert.equal(
    proposalSentence({ tool: 'create_audio', mediaType: 'audio', workflowName: 'Bruitages', plan: { parameters: { seconds: 1 } } }),
    'Un son de 1 seconde avec Bruitages.',
  );
  // What is not known is left out rather than guessed.
  assert.equal(proposalSentence({ tool: 'create_video', mediaType: 'video' }), 'Une vidéo.');
  assert.equal(plainWords('## Le plan\n\n1. **Début** : `neige`\n2. [la fin](https://x)'), 'Le plan Début : neige la fin');
});

test('the empty screen says how to begin, but not while Moodix AI sets the Studio nor while its proposal waits (0.6.101)', async () => {
  // It said « laissez Moodix AI régler le Studio avec la moitié droite du bouton » as it did so. (0.6.253,
  // generer-maquette.md, A00) It says how to begin no more at all, nor where the take comes: the format and the size
  // to come, alone, in place. A hint is now a line of the empty screen other than that one.
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  let page = null;
  // (0.6.200) What is shown of it: its lines are drawn hidden, and shown again in place (sayBlank).
  const shownHints = () =>
    page
      ? page.body
          .find('studio-blank')
          .flatMap(blank => blank.children)
          .filter(line => line.className !== 'studio-blank-size' && !line.hidden).length
      : null;
  page = await studioPage(tools, {}, { runs, targets: true });
  const { body, studio, restore } = page;
  const size = () => body.find('studio-blank-size').map(line => [line.textContent, line.hidden]);
  try {
    const answer = studio.propose(structuredClone(recorded.request), new AbortController().signal, { said: recorded.content });
    await until(setAndWaiting(page));
    // (0.6.539) Set at once, then while it waits: nothing more than the size (what is proposed is said at the top
    // of the screen).
    assert.equal(shownHints(), 0);
    // (0.6.253) The format and the size Moodix AI set, under its prompt: what will be made.
    assert.deepEqual(size(), [['9:16 · 448 × 768', false]]);
    studio.decline();
    assert.equal(await answer, 'deny');
    // The Studio the user's again, its prompt and its start image kept, then both taken away: the size alone.
    assert.deepEqual(shownHints(), 0);
    page.prompt().value = '';
    page.prompt().oninput();
    body.find('studio-slot-remove')[0].onclick();
    assert.deepEqual([shownHints(), size().length], [0, 1]);
  } finally {
    restore();
  }
});

test('(0.6.200) in a project without takes, how to begin is not said either while Moodix AI sets the Studio nor while its proposal waits', async () => {
  // (Above, a project with a take, where it is not said at all.) The proposal recorded, without the take it carries.
  const recorded = await recordedProposal(),
    { tools } = replayStudio(),
    request = structuredClone(recorded.request),
    call = JSON.parse(request.call.function.arguments);
  delete call.start_image;
  delete request.plan.references;
  request.call.function.arguments = JSON.stringify(call);
  let page = null;
  // (0.6.253) How to begin is said no more (generer-maquette.md, A00): what the empty screen says, line by line.
  const shownHints = () =>
    page ? page.body.find('studio-blank').flatMap(blank => blank.children.filter(line => !line.hidden).map(line => line.textContent)) : null;
  // The Studio opens on an image model, its screen empty: how to begin is said there.
  const image = { id: 'k', name: 'Krea 2', verb: 'create_image', direct: true, roles: {}, inputs: {}, limits: sizes, settings: [] };
  page = await studioPage({ create_image: [image], ...tools }, {}, { runs: [], targets: true });
  const { body, studio, restore } = page;
  try {
    assert.deepEqual([body.dataset.mode, shownHints()], ['image', ['1:1 · 1024 × 1024']]);
    const answer = studio.propose(request, new AbortController().signal, { said: recorded.content });
    await until(setAndWaiting(page));
    // Set, the format and the size alone (those Moodix AI set), no sentence.
    const hints = shownHints();
    assert.ok(hints.length === 1 && / × /.test(hints[0]), JSON.stringify(hints));
    // Refused, its prompt taken away: the format and the size of the Studio of the user.
    studio.decline();
    assert.equal(await answer, 'deny');
    page.prompt().value = '';
    page.prompt().oninput();
    // (In Vidéo, where the proposal was: what its « Résolution » shows, under the screen since 0.6.600.)
    assert.deepEqual([body.dataset.mode, shownHints()], ['video', ['9:16 · ' + resolutionShown(body).size]]);
  } finally {
    restore();
  }
});

test('(0.6.200) the empty screen says where the take comes only while nothing is begun: the first one with how to begin, the next one alone; (0.6.253) the format and the size to come, alone, but over a clip continued, a sound, an error', async () => {
  // (Check of 21/11, overload, problem 1: the title, how to begin and « 16:9 · 512 × 288 » in 11 px stayed under a
  // prompt written, an image given, a clip continued, an error, over the wave of a sound.) Shown and taken away
  // in place: a key does not draw the Studio again.
  const image = {
      id: 'k',
      name: 'Krea 2',
      verb: 'create_image',
      direct: true,
      roles: { source: { count: 1, media: ['image'], many: false } },
      inputs: { img2img: 'source' },
      limits: sizes,
      size: { width: 1024, height: 1024 },
      settings: [],
      seeded: true,
    },
    // (A model without a case for it: what is put in its case for another is not given to this one.)
    plain = { ...image, id: 'p', name: 'Image simple', roles: {}, inputs: {} },
    sound = { id: 's', name: 'Bruitages', roles: {}, settings: [{ key: 'seconds', type: 'number', min: 1, max: 30, default: 10 }] },
    // (0.6.253, generer-maquette.md, A00) Every line of the empty screen: no sentence any more, the format and the
    // size to come, in mono (12 px, no longer 11), a prompt written or an image given; not under an error, over a
    // sound, over a clip continued.
    shown = body =>
      body
        .find('studio-blank')
        .flatMap(blank => blank.children)
        .filter(line => !line.hidden)
        .map(line => line.textContent),
    FIRST = ['1:1 · 1024 × 1024'];
  let page = await studioPage(
    { create_image: [image, plain], create_audio: [sound] },
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    { runs: [] },
  );
  try {
    const { body } = page,
      type = words => {
        page.prompt().value = words;
        page.prompt().oninput();
      };
    // A project without takes, nothing written, nothing given: (0.6.253) the format and the size to come, alone.
    assert.deepEqual([shown(body), body.find('studio-blank-size').length], [FIRST, 1]);
    // A prompt written: the same, in place (the same screen, the same field, the same line), from the first key.
    const frame = body.find('studio-frame')[0],
      field = page.prompt(),
      line = body.find('studio-blank-size')[0];
    type('U');
    assert.deepEqual([shown(body), body.find('studio-blank-size')[0] === line], [FIRST, true]);
    type('');
    assert.deepEqual([shown(body), body.find('studio-frame')[0] === frame, page.prompt() === field], [FIRST, true, true]);
    // An image given to modify, another model, the image taken back: what will be made, each time.
    body.find('studio-slot')[0].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [{ name: 'phare.png', type: 'image/png' }], setData() {} } });
    await settle();
    assert.deepEqual(shown(body), FIRST);
    const pick = model => {
      body.find('studio-model-pick')[0].value = model;
      body.find('studio-model-pick')[0].onchange();
    };
    pick('p');
    assert.deepEqual(shown(body), FIRST);
    pick('k');
    assert.deepEqual(shown(body), FIRST);
    body.find('studio-slot-remove')[0].onclick();
    assert.deepEqual(shown(body), FIRST);
    // A creation that failed: nothing while its reason is said under « Générer », its prompt taken away or not.
    type('Un phare');
    await body.find('studio-go')[0].onclick();
    await settle();
    assert.equal(body.find('studio-error').length, 1);
    type('');
    assert.deepEqual(shown(body), []);
    // Son: over its wave, nothing.
    page.mode('audio');
    assert.deepEqual([body.find('studio-bars').length, shown(body)], [1, []]);
  } finally {
    page.restore();
  }
  // A project with takes, in a conversation without any: (0.6.253) the size alone, « Votre prochaine prise » no more.
  // A clip of it continued (« Prolonger »), its prompt not written yet: nothing (its banner says what is made).
  const more = continuing();
  for (const record of more.runs) record.conversationId = 'c0';
  page = await studioPage(more.tools, {}, { runs: more.runs });
  try {
    assert.deepEqual(shown(page.body).map(said => / × /.test(said)), [true]);
    prolonger(page).onclick();
    assert.deepEqual(
      [page.body.dataset.mode, page.body.find('studio-frame')[0].className.includes('is-empty'), prolonged(page.body).length, shown(page.body)],
      ['video', true, 1, []],
    );
  } finally {
    page.restore();
  }
});

test('the prompt of a proposal is folded under what Moodix AI understood while it is set and waits; its arrow shows it whole (0.6.95)', async () => {
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio();
  const page = await studioPage(tools, {}, { runs, targets: true });
  const { body, studio, restore } = page;
  const field = () => body.find('studio-prompt-field')[0],
    folded = () => Boolean(field()?.className.split(' ').includes('is-folded'));
  try {
    assert.equal(body.find('studio-prompt-more').length, 0);
    let answer = studio.propose(structuredClone(recorded.request), new AbortController().signal, { said: recorded.content });
    await until(setAndWaiting(page));
    // Folded as the proposal is set (0.6.539: at once).
    assert.equal(folded(), true);
    assert.equal(page.prompt().value, recorded.request.plan.prompt, 'the prompt is all there, folded');
    // Its arrow shows it whole; drawn again, it stays so; the arrow, turned up, folds it again.
    const more = () => body.find('studio-prompt-more')[0];
    assert.equal(more().attributes['aria-label'], 'Voir tout le prompt');
    more().onclick();
    assert.equal(folded(), false);
    assert.equal(more().attributes['aria-label'], 'Replier le prompt');
    studio.render();
    assert.equal(folded(), false);
    more().onclick();
    assert.equal(folded(), true);
    // A click in it to write shows it whole at once, without drawing it again (its focus stays).
    const box = page.prompt();
    box.onfocus();
    studio.render();
    assert.equal(folded(), false);
    // Refused: the prompt as it always was, without its arrow.
    studio.decline();
    assert.equal(await answer, 'deny');
    assert.equal(folded(), false);
    assert.equal(body.find('studio-prompt-more').length, 0);
    // A new proposal is folded again.
    answer = studio.propose(structuredClone(recorded.request), new AbortController().signal);
    await until(setAndWaiting(page));
    assert.equal(folded(), true);
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.equal(folded(), false, 'its creation begun: as it always was');
  } finally {
    restore();
  }
});

/** An image model, a video model and what continues a clip, with a clip and an image of the conversation. */
function continuing({ more = true } = {}) {
  const image = { id: 'k', name: 'Krea 2', verb: 'create_image', direct: true, roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    clip = {
      id: 'v',
      name: 'LTX 2.5',
      verb: 'create_video',
      seeded: true,
      roles: { start_image: { count: 1, media: ['image'] } },
      limits: sizes,
      size: { width: 768, height: 448 },
      lengths: { seconds: [121 / 24, 193 / 24, 241 / 24], standard: 121 / 24 },
      settings: [],
    },
    // What it adds to a clip: its frames less those it takes again (9).
    extend = { ...clip, verb: 'extend_video', roles: { source: { count: 1, media: ['video'], required: true } }, lengths: { seconds: [112 / 24, 184 / 24, 232 / 24], standard: 112 / 24 } },
    runs = [
      // The newest of the conversation is an image: the Studio opens in Image.
      { id: 'fox', conversationId: 'c1', workflowId: 'k', prompt: 'un renard', parameters: { width: 1024, height: 1024 }, outputs: [{ originalUrl: '/fox.png', thumbUrl: '/fox.jpg', take: 2 }] },
      { id: 'film', conversationId: 'c1', mediaType: 'video', workflowId: 'v', prompt: 'un renard court', parameters: { width: 1344, height: 768, frames: 121, fps: 24 }, outputs: [{ originalUrl: '/film.mp4', thumbUrl: '/film.jpg', take: 1 }] },
    ];
  return { tools: { create_image: [image], create_video: [clip], ...(more ? { extend_video: [extend] } : {}) }, runs };
}
// (0.6.600) « Prolonger » of a clip: in the menu of its take in the Prises (on its tile in the Sortie before).
const prolonger = (page, id = 'film') => takeMenuOf(page, id).entry('Prolonger');
// (0.6.600) « Changer la caméra » of a clip: there too (the second round button of its tile in the Sortie before).
const cameraOf = (page, id = 'film') => takeMenuOf(page, id).entry('Changer la caméra');
/**
 * (0.6.207, captures 98 and 98b) The clip a continuation goes on from, the first piece of its plateau: what its
 * case says (« À prolonger · PRISE 1 · 05.04 S »), none out of a continuation. A banner above the prompt before.
 */
const prolonged = body => body.find('studio-prolong').map(piece => piece.find('studio-slot-pick')[0].title);
/** Its window, opened by a click on its case when it is not: what it continues, the buttons of its foot. */
const prolongWindow = body => {
  const [piece] = body.find('studio-prolong');
  if (!piece.find('studio-piece-window').length) piece.find('studio-slot-pick')[0].onclick();
  const [pane] = body.find('studio-prolong')[0].find('studio-piece-window');
  return {
    pane,
    about: pane.find('studio-window-about')[0]?.textContent ?? null,
    way: name => pane.find('studio-window-button').find(way => way.children[0].textContent === name),
    ways: pane.find('studio-window-button').map(way => way.children[0].textContent),
  };
};

test('« Prolonger » on a clip of the Prises opens Vidéo with its clip as the first piece, « À prolonger » (0.6.207), from Image too; greyed with its reason when nothing continues a video', async () => {
  const { tools, runs } = continuing();
  let page = await studioPage(
    tools,
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    { runs },
  );
  try {
    const { body, asked } = page;
    // In Image, the Prises show the whole project: the clip is there, « Prolonger » in its menu (0.6.600).
    assert.equal(body.dataset.mode, 'image');
    assert.equal(prolonger(page).attributes['aria-disabled'], undefined);
    prolonger(page).onclick();
    // A continuation is made in Vidéo, no format to choose. (0.6.207, captures 98 and 98b) No banner above the
    // prompt any more: its clip is the first piece of the plateau, in the place of the start of a new video,
    // the length it adds on its line of time, no « ⇄ ». (0.6.198) The clip by the number of its take.
    assert.equal(body.dataset.mode, 'video');
    assert.deepEqual([body.find('studio-extending'), prolonged(body)], [[], ['À prolonger · PRISE 1 · 05.04 S']]);
    const [frames] = body.find('studio-frames'),
      [piece] = body.find('studio-prolong');
    assert.deepEqual(
      [frames.attributes['aria-label'], frames.children.map(part => part.className.split(' ').slice(0, 2).join(' ')), body.find('studio-swap').length],
      ['Vidéo à prolonger et fin', ['studio-piece studio-prolong', 'studio-span is-both', 'studio-piece is-empty'], 0],
    );
    assert.equal(body.find('studio-span-time')[0].textContent, '04.67 S');
    const [tile, word] = piece.children,
      [pick] = piece.find('studio-slot-pick');
    assert.deepEqual(
      [tile.className, tile.dataset.slot, tile.dataset.media, tile.ondrop, word.textContent, word.attributes['aria-hidden']],
      ['studio-slot is-filled', 'source-0', undefined, undefined, 'À prolonger', 'true'],
    );
    assert.deepEqual(
      [pick.attributes['aria-label'], pick.attributes['aria-haspopup'], pick.attributes['aria-expanded'], pick.children[0].src, pick.find('studio-slot-badge')[0].children[0].glyph],
      ['À prolonger · PRISE 1 · 05.04 S', 'dialog', 'false', '/film.jpg', 'forward'],
    );
    // Its window: what it continues, in the words of its banner of before; what it is; « Retirer », no
    // « Changer… » (no file is chosen for the clip of a continuation).
    const opened = prolongWindow(body);
    assert.deepEqual(
      [opened.pane.attributes['aria-label'], opened.pane.children.map(part => part.className), opened.about, opened.ways],
      ['À prolonger', ['studio-window-title', 'studio-window-about', 'studio-window-foot'], 'Suite de la prise 1 : un renard court', ['Retirer']],
    );
    assert.equal(opened.pane.find('studio-window-said')[0].textContent, 'PRISE 1 · 05.04 S');
    assert.equal(body.find('studio-go-label')[0].textContent, 'Créer');
    // « Retirer » leaves the continuation, as « Annuler » of the banner did; so does the × of its case.
    opened.way('Retirer').onclick();
    assert.deepEqual([prolonged(body), body.find('studio-go-label')[0].textContent, body.find('studio-piece-window').length], [[], 'Créer', 0]);
    page.mode('image');
    prolonger(page).onclick();
    assert.equal(prolonged(body).length, 1);
    body.find('studio-prolong')[0].find('studio-slot-remove')[0].onclick();
    assert.deepEqual([prolonged(body), body.find('studio-go-label')[0].textContent], [[], 'Créer']);
    page.mode('image');
    prolonger(page).onclick();
    page.prompt().value = 'il s’arrête';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    await settle();
    const [, action] = asked.find(([route]) => route === 'tools/action');
    assert.equal(action.name, 'extend_video');
    assert.deepEqual(action.arguments.source, { output: 'film' });
    // Image is as it was: its formats, « Créer ».
    page.mode('image');
    assert.equal(body.find('studio-bar-format')[0].disabled, false);
    assert.equal(body.find('studio-go-label')[0].textContent, 'Créer');
    assert.deepEqual(prolonged(body), []);
  } finally {
    page.restore();
  }
  // No workflow continues a video: « Prolonger » is greyed and says why (in its bubble, 0.6.600: in the menu of its
  // take); pressed, the Studio stays.
  const alone = continuing({ more: false });
  alone.runs.reverse();
  page = await studioPage(alone.tools, {}, { runs: alone.runs });
  try {
    const { body } = page;
    assert.equal(body.dataset.mode, 'video');
    const main = prolonger(page);
    assert.equal(main.attributes['aria-disabled'], 'true');
    assert.match(main.className, /is-off/);
    assert.match(main.dataset.tip, /Aucun modèle ne sait prolonger une vidéo\./);
    main.onclick();
    assert.equal(body.find('studio-go').length, 1, 'the Studio is still there');
    assert.equal(prises(page).length, 2);
    assert.deepEqual(prolonged(body), []);
  } finally {
    page.restore();
  }
});

/** The continuation of the clip of `continuing()`, as Moodix AI proposes it: 193 frames, 9 of them taken again. */
function continuation() {
  const prompt = 'Le renard s’arrête et regarde la caméra';
  return {
    requestId: 'q',
    approvalToken: 't',
    tool: 'extend_video',
    mediaType: 'video',
    workflowName: 'LTX 2.5',
    resolution: { width: 1344, height: 768 },
    call: { id: 'call', type: 'function', function: { name: 'extend_video', arguments: '{}' } },
    plan: {
      prompt,
      stage: 'final',
      parameters: { prompt, width: 1344, height: 768, frames: 193, fps: 24, overlap_frames: 9, seed: 7 },
      editable: {
        prompt: true,
        stages: [],
        parameters: [
          { key: 'frames', type: 'integer', value: 193, choices: [121, 193, 241] },
          { key: 'width', type: 'integer', value: 1344, locked: 'Une continuation garde la taille de sa vidéo source.' },
          { key: 'height', type: 'integer', value: 768, locked: 'Une continuation garde la taille de sa vidéo source.' },
          { key: 'seed', type: 'integer', value: 7 },
        ],
        references: [[]],
      },
      references: [{ input: 'source', role: 'source_video', as: 'source', roleLabel: 'Vidéo à prolonger', label: 'Prise 1', output_id: 'film' }],
    },
  };
}

test('(0.6.207) a continuation keeps its end image last; Moodix AI sets in the window of its clip', async () => {
  const { tools, runs } = continuing();
  // (As LTX 2.5 continues a clip: an end image it may take, the images taken again from its clip. A start image
  // named among its roles is none of a continuation: its clip is its start.)
  Object.assign(tools.extend_video[0], {
    inputs: { source_video: 'source' },
    roles: { ...tools.extend_video[0].roles, start_image: { count: 1, media: ['image'] }, end_image: { count: 1, media: ['image'] } },
    settings: [{ key: 'overlap_frames', type: 'integer', choices: [1, 9, 17], default: 9, onlyWith: { role: 'source_video' } }],
  });
  const page = await studioPage(tools, {}, { runs, targets: true });
  const { body, studio, restore } = page;
  try {
    page.mode('video');
    prolonger(page).onclick();
    const [frames] = body.find('studio-frames');
    assert.deepEqual(
      [frames.attributes['aria-label'], frames.children.map(part => part.className.split(' ').slice(0, 2).join(' ')), body.find('studio-piece-word').map(word => word.textContent)],
      [
        'Vidéo à prolonger et fin',
        ['studio-piece studio-prolong', 'studio-span is-both', 'studio-piece is-empty'],
        ['À prolonger', 'Fin'],
      ],
    );
    assert.deepEqual(body.find('studio-swap'), []);
    studio.render();
    // A proposal that sets « Images de chevauchement »: the window of « À prolonger » is opened for it and left
    // open, where the user sees the value.
    const proposal = continuation();
    proposal.plan.parameters.overlap_frames = 17;
    proposal.plan.editable.parameters.push({ key: 'overlap_frames', type: 'integer', value: 17, choices: [1, 9, 17] });
    const answer = studio.propose(proposal, new AbortController().signal);
    await until(setAndWaiting(page));
    const opened = body.find('studio-prolong')[0].find('studio-piece-window');
    assert.deepEqual(
      [opened.map(pane => pane.attributes['aria-label']), opened[0]?.find('studio-field')[0].children[1].value, body.find('studio-more-pill')[0]?.attributes['aria-expanded'] ?? 'false'],
      [['À prolonger'], '17', 'false'],
    );
    studio.decline();
    assert.equal(await answer, 'deny');
    // In the page: what it continues in 13 px under the name of its window; the banner and its styles are gone.
    const { readFile } = await import('node:fs/promises');
    const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n'),
      code = await readFile(new URL('../public/studio.mjs', import.meta.url), 'utf8');
    const rule = selector => css.slice(css.lastIndexOf('\n' + selector + ' {'), css.indexOf('}', css.lastIndexOf('\n' + selector + ' {')));
    assert.match(rule('.studio-window-about'), /font: 400 13px\/1\.4 var\(--font-ui\);/);
    assert.match(rule("#studio-view .studio-piece-window :is(input[type='number'], button.glass-select)"), /height: 34px;/);
    assert.doesNotMatch(css, /\.studio-extending/);
    assert.doesNotMatch(code, /'studio-extending'/);
  } finally {
    restore();
  }
});

test('(0.6.251) après un changement de caméra fait ici, la barre de la taille dit le temps que cet ordinateur vient de mettre', async () => {
  // (Essai réel du 23/11 : la barre ne disait rien avant que le Studio soit rouvert, ses outils n'étant pas relus.)
  const { tools, runs } = continuing(),
    refilm = { made: [] },
    film = { id: 'r', name: 'Changer la caméra (LTX 2.5)', verb: 'refilm_video', family: 'ltx25_refilm', roles: { source: { count: 1, media: ['video'], required: true } }, settings: [], refilm },
    made = { id: 'again', conversationId: 'c1', mediaType: 'video', workflowId: 'r', prompt: 'un renard court', parameters: { width: 1024, height: 576, frames: 121, fps: 24, refilm: { camera: { azimuth: 30, elevation: 10, distance: 1 } } }, outputs: [{ originalUrl: '/again.mp4', thumbUrl: '/again.jpg', take: 5 }] },
    page = await studioPage(
      { ...tools, refilm_video: [film] },
      {
        'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
        // (The server keeps what the creation took: its next reading of the tools says it.)
        'tools/execute': () => (page.runs.unshift(made), refilm.made.push({ pixels: 1024 * 576, frames: 121, seconds: 272 }), { id: 'j', state: 'done', record: made }),
      },
      { runs },
    );
  const { body, asked } = page,
    second = () => cameraOf(page),
    said = () => body.find('studio-refilm-said')[0],
    read = () => asked.filter(([route]) => route === 'studio').length;
  try {
    page.mode('video');
    second().onclick();
    await settle();
    // Never made here: nothing to say, and its tools are not read again for it.
    assert.deepEqual([said().hidden, read()], [true, 1]);
    page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
    await settle();
    assert.deepEqual([body.find('studio-refilm').length, read()], [0, 1]);
    // The camera of that clip changed again: its tools are read again, and the bar says what it took here.
    second().onclick();
    await settle();
    assert.deepEqual([read(), said().hidden, said().textContent, said().dataset.warn], [2, false, 'Environ 4 min 30 sur cet ordinateur.', 'false']);
    // (Read once: not again at each change of camera.)
    body.find('studio-orbit-window')[0].find('studio-window-foot')[0].children.at(-1).onclick();
    second().onclick();
    await settle();
    assert.equal(read(), 2);
  } finally {
    page.restore();
  }
});

test('(0.6.244) a continuation Moodix AI proposes of the clip whose camera was being changed is a continuation', async () => {
  // (Before: the clip stayed « À refilmer », its camera beside it, under a proposal that continues it.)
  const said = [],
    { tools, runs } = continuing(),
    film = { id: 'r', name: 'Changer la caméra (LTX 2.5)', verb: 'refilm_video', family: 'ltx25_refilm', roles: { source: { count: 1, media: ['video'], required: true } }, settings: [] };
  Object.assign(tools.extend_video[0], { inputs: { source_video: 'source' } });
  const page = await studioPage({ ...tools, refilm_video: [film] }, {}, { runs, targets: true });
  const { body, studio, restore } = page;
  try {
    page.mode('video');
    cameraOf(page).onclick();
    assert.deepEqual([body.find('studio-refilm').length, body.find('studio-go-label')[0].textContent], [1, 'Changer la caméra']);
    const answer = studio.propose(continuation(), new AbortController().signal);
    await until(setAndWaiting(page));
    assert.deepEqual([body.find('studio-refilm').length, body.find('studio-orbit').length, body.find('studio-guide').length, prolonged(body).length], [0, 0, 0, 1]);
    assert.match(prolonged(body)[0], /^À prolonger · /);
    studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    restore();
  }
});

test('a continuation proposed by Moodix AI stays one while it waits: another mode visited, « Prolonger » on another clip, « Revenir »', async () => {
  const { tools, runs } = continuing();
  runs.push({ id: 'other', conversationId: 'c1', mediaType: 'video', workflowId: 'v', prompt: 'une mouette', parameters: { width: 768, height: 448, frames: 121, fps: 24 }, outputs: [{ originalUrl: '/other.mp4', thumbUrl: '/other.jpg', take: 0 }] });
  const sent = [];
  const page = await studioPage(tools, { 'tools/revise': ({ edits }) => (sent.push(edits), { requestId: 'q2', approvalToken: 't2' }) }, { runs });
  const { body, studio, restore } = page;
  const shown = () => ({
    banner: prolonged(body)[0] ?? null,
    go: body.find('studio-go-label')[0].textContent,
    // (0.6.518) A continuation shows its format greyed (the one of its clip): counted are those that can be chosen.
    // (0.6.600) In its list under the screen.
    formats: (list => (list && !list.disabled ? list.children.length : 0))(body.find('studio-bar-format')[0]),
    // (0.6.861) The length of a continuation: the sliding pill on the pieces line, no bar of Réglages.
    duration: body.find('studio-span-time')[0]?.attributes['aria-valuetext'],
  });
  try {
    // The image of the conversation is looked at first: « Revenir » is offered.
    studio.show(runs[0]);
    assert.equal(body.find('studio-look-back').length, 1);
    const answer = studio.propose(continuation(), new AbortController().signal);
    const proposed = { banner: 'À prolonger · PRISE 1 · 05.04 S', go: 'Créer', formats: 0, duration: '07.67 S' };
    // (0.6.204: until the pointer has set it all and given the Studio back, not a fixed 15 ms: with the whole
    // suite running beside it, its length was not always set yet, once in three runs.)
    await until(() => shown().duration === proposed.duration && page.page['studio-view'].inert === false);
    await settle();
    assert.deepEqual(shown(), proposed);
    // The other modes still work by hand: the user looks at Image, then comes back.
    page.mode('image');
    assert.deepEqual(prolonged(body), []);
    // No way back to the settings of before while it waits: they would come under the proposal.
    assert.deepEqual(body.find('studio-look-back'), []);
    page.mode('video');
    assert.deepEqual(shown(), proposed, 'still the continuation of its clip');
    assert.equal(body.find('studio-decline').length, 1);
    // « Prolonger » on another clip is held, and says why (0.6.600: in its bubble, in the menu of its take).
    const other = prolonger(page, 'other');
    assert.equal(other.attributes['aria-disabled'], 'true');
    assert.match(other.dataset.tip, /\nMoodix AI est en train de proposer$/);
    other.onclick();
    assert.deepEqual(shown(), proposed);
    // Nothing touched: nothing is sent as a change of the user.
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.deepEqual(sent, []);
    await studio.settled({ record: null });
    // Answered: the way back is offered again.
    assert.equal(body.find('studio-look-back').length, 1);
  } finally {
    restore();
  }
});

test('the images of a proposal change role as the server offers, said by its own names; answered, they are the user’s and move freely', async () => {
  const recorded = await recordedProposal(),
    { tools, runs } = replayStudio(),
    sent = [];
  const page = await studioPage(tools, { 'tools/revise': ({ edits }) => (sent.push(edits), { requestId: 'q2', approvalToken: 't2' }) }, { runs });
  const { body, studio, restore } = page;
  const event = files => ({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files, setData() {} } }),
    drag = (from, to) => {
      body.find('studio-slot')[from].children[0].ondragstart(event([]));
      body.find('studio-slot')[to].ondrop(event([]));
    },
    shown = () => body.find('studio-slot').map(tile => tile.children[0].children[0]?.src ?? null),
    error = () => body.find('studio-error')[0]?.textContent ?? null,
    // The pointer has set the whole proposal (several short waits, which a busy machine stretches:
    // « Générer » pressed before its end sent the size the Studio had as a change of the user).
    rested = async () => {
      for (let turn = 0; turn < 8; turn++) await settle();
    };
  try {
    // The fixture lists the roles as the server does (lib/tool-runtime.mjs, referenceRoles): by the
    // names of the slots of the family, « msr_image » for a reference of LTX 2.5.
    assert.deepEqual(
      recorded.request.plan.editable.references[0].map(choice => choice.role),
      ['start_image', 'end_image', 'msr_image'],
    );
    let answer = studio.propose(structuredClone(recorded.request), new AbortController().signal);
    await rested();
    assert.deepEqual(shown(), ['/portrait.webp', null, null]);
    // To « Sujet »: a role the server offers, under its own name.
    drag(0, 2);
    assert.equal(error(), null);
    assert.deepEqual(shown(), [null, null, '/portrait.webp', null]);
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    // Said to the server by the name it gave that role.
    assert.deepEqual(sent, [{ references: [{ index: 0, role: 'msr_image' }] }]);
    await studio.settled({ record: null });
    // Answered: the image is the user's, it goes where they put it.
    drag(2, 0);
    assert.equal(error(), null);
    assert.deepEqual(shown(), ['/portrait.webp', null, null]);
    drag(0, 1);
    assert.equal(error(), null);
    assert.deepEqual(shown(), [null, '/portrait.webp', null]);
    // Declined instead: the same.
    answer = studio.propose(structuredClone(recorded.request), new AbortController().signal);
    await rested();
    assert.deepEqual(shown(), ['/portrait.webp', null, null]);
    studio.decline();
    assert.equal(await answer, 'deny');
    drag(0, 1);
    assert.equal(error(), null);
    assert.deepEqual(shown(), [null, '/portrait.webp', null]);
    // While a proposal waits, a role the server does not offer its image stays refused.
    const narrow = structuredClone(recorded.request);
    narrow.plan.editable.references = [[{ role: 'start_image', label: 'Image de début' }]];
    answer = studio.propose(narrow, new AbortController().signal);
    await rested();
    drag(0, 1);
    assert.equal(error(), 'Image de fin : ce rôle n’est pas possible pour cette image avec ce modèle.');
    assert.deepEqual(shown(), ['/portrait.webp', null, null]);
    studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    restore();
  }
});

test('a proposal that starts from an image joined to the message shows it in its slot; answered, nothing without a source is left to send', async () => {
  const { tools } = continuing();
  const page = await studioPage(
    tools,
    { 'tools/action': () => ({ requestId: 'h', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    { runs: [] },
  );
  const { body, studio, asked, restore } = page;
  const prompt = 'La mer monte';
  // As lib/tool-runtime.mjs resolves an image joined to the message: neither a take nor a reference.
  const joined = () => ({
    requestId: 'q',
    approvalToken: 't',
    tool: 'create_video',
    mediaType: 'video',
    workflowName: 'LTX 2.5',
    resolution: { width: 768, height: 448 },
    call: { id: 'call', type: 'function', function: { name: 'create_video', arguments: '{}' } },
    plan: {
      prompt,
      parameters: { prompt, width: 768, height: 448, frames: 121, fps: 24, seed: 7 },
      editable: { prompt: true, parameters: [], references: [[{ role: 'start_image', label: 'Image de début' }]] },
      references: [
        { input: 'start', image: 0, attachment: 'a1b2.png', original: true, label: 'Image 1', role: 'start_image', as: 'start_image', roleLabel: 'Image de début', preview: '/media/attachments/c1/a1b2.png' },
      ],
    },
  });
  const tile = () => body.find('studio-slot')[0];
  try {
    let answer = studio.propose(joined(), new AbortController().signal);
    await settle();
    // Its picture, the one the server gives for the card of the proposal.
    assert.match(tile().className, /is-filled/);
    assert.equal(tile().children[0].children[0].src, '/media/attachments/c1/a1b2.png');
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    await studio.settled({ record: null });
    // Answered: the Studio cannot name that image (no take, no reference): its slot is empty again.
    assert.doesNotMatch(tile().className, /is-filled/);
    page.prompt().value = 'La mer monte encore';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    await settle();
    const [, action] = asked.findLast(([route]) => route === 'tools/action');
    assert.equal('start_image' in action.arguments, false, 'no input without a source is sent');
    // Refused instead: the same.
    answer = studio.propose(joined(), new AbortController().signal);
    await settle();
    assert.match(tile().className, /is-filled/);
    studio.decline();
    assert.equal(await answer, 'deny');
    assert.doesNotMatch(tile().className, /is-filled/);
  } finally {
    restore();
  }
});

test('on a proposal, the size chosen is what is made: its format and its size go with « final » when it is one', async () => {
  const sent = [];
  // As the server answers (lib/tool-runtime.mjs, revise): another version keeps the format of the
  // size given with it and takes the size of its own profile; a size alone is taken as it is.
  const revise = ({ edits }) => {
    sent.push(edits);
    const size = !edits.stage
      ? { width: edits.width, height: edits.height }
      : edits.width < edits.height
        ? { width: 768, height: 1344 }
        : { width: 1344, height: 768 };
    return { requestId: 'q' + sent.length, approvalToken: 't' + sent.length, plan: { stage: edits.stage ?? 'draft', parameters: size } };
  };
  const { clip } = proposalOf();
  const page = await studioPage({ create_video: [clip] }, { 'tools/revise': revise });
  const { body, studio, restore } = page;
  // (0.6.518) A size of « ··· » of the resolution (the bar of sizes gave way to the named resolutions).
  const size = () => resolutionShown(body).size,
    choose = shown => resolutionShown(body).choose({ size: shown }),
    proposed = async () => {
      const { request } = proposalOf(),
        answer = studio.propose(request, new AbortController().signal);
      await settle();
      assert.equal(size(), '768 × 448');
      return { request, answer };
    },
    generated = async ({ request, answer }) => {
      await body.find('studio-go')[0].onclick();
      assert.equal(await answer, 'once');
      await studio.settled({ record: null });
      return [sent.splice(0), request.requestId];
    };
  try {
    // A smaller draft: its size, nothing else.
    let waiting = await proposed();
    choose('512 × 288');
    assert.deepEqual(await generated(waiting), [[{ width: 512, height: 288 }], 'q1']);
    // Another format and a size that is a final: both go with « final », and the server gives them.
    // (0.6.518) No resolution chosen by hand: in another format, the size nearest the model's own, 448 × 768.
    waiting = await proposed();
    chooseFormat(body, '9:16');
    assert.equal(size(), '448 × 768');
    resolutionShown(body).choose({ id: '720p' });
    assert.equal(size(), '768 × 1344');
    assert.deepEqual(await generated(waiting), [[{ width: 768, height: 1344, stage: 'final' }], 'q1']);
    // A final larger than its profile: the server answers with the size of the profile, the size
    // chosen is asked again alone, and what is generated is that last proposal.
    waiting = await proposed();
    choose('1920 × 1088');
    assert.equal(size(), '1920 × 1088');
    assert.deepEqual(await generated(waiting), [
      [
        { width: 1920, height: 1088, stage: 'final' },
        { width: 1920, height: 1088 },
      ],
      'q2',
    ]);
  } finally {
    restore();
  }
});

// (0.6.518) What Moodix AI sets is made as it says: its size is not brought to a named resolution, even one in hand.
test('(0.6.518) the size of a proposal stays as it is, beside a resolution chosen by hand before it', async () => {
  const { clip, request } = proposalOf(),
    wide = { width: 1024, height: 576 };
  Object.assign(request, { resolution: wide });
  Object.assign(request.plan.parameters, wide);
  for (const item of request.plan.editable.parameters) if (item.key in wide) item.value = wide[item.key];
  const page = await studioPage({ create_video: [clip] });
  const { body, studio, restore } = page;
  const shown = () => [resolutionShown(body).size, resolutionShown(body).named];
  try {
    page.mode('video');
    resolutionShown(body).choose({ id: '720p' });
    assert.deepEqual(shown(), ['1344 × 768', '720p']);
    const answer = studio.propose(request, new AbortController().signal);
    await settle();
    // 1024 × 576, none of the three: « ··· » lit, not its 480p nor the 720p chosen before.
    assert.deepEqual(shown(), ['1024 × 576', '···']);
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    await studio.settled({ record: null });
    await settle();
    assert.deepEqual(shown(), ['1024 × 576', '···']);
  } finally {
    restore();
  }
});

test('what comes back late is not written elsewhere: a prompt improved for a conversation left, a file imported once another mode is shown', async () => {
  const krea = { id: 'k', name: 'Krea 2', verb: 'create_image', direct: true, roles: { source: { count: 1, media: ['image'] } }, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    scail = {
      id: 's',
      name: 'SCAIL-2',
      verb: 'replace_character',
      follows: true,
      roles: { source: { count: 1, media: ['video'], required: true }, reference: { count: 1, media: ['image'], required: true } },
      settings: [],
    },
    runs = [
      { id: 't2', conversationId: 'c2', workflowId: 'k', prompt: 'la prise de la conversation 2', parameters: { width: 1024, height: 1024 }, outputs: [{ originalUrl: '/t2.png', thumbUrl: '/t2.jpg', take: 1 }] },
    ];
  let conversation = 'c1',
    answer = null;
  const page = await studioPage(
    { create_image: [krea], replace_character: [scail] },
    {
      'studio/enrich': () => new Promise(resolve => (answer = resolve)),
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
    { runs, conversation: () => conversation },
  );
  const { body, studio, notices, asked, restore } = page;
  const event = files => ({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files, setData() {} } }),
    slots = () => body.find('studio-slot').map(tile => [tile.dataset.slot, tile.children[0].children[0]?.src ?? null]);
  try {
    // « Enrichir le prompt » in the first conversation; the chat model takes its time.
    page.prompt().value = 'un chat roux';
    page.prompt().oninput();
    void body.find('studio-enrich-go')[0].onclick();
    await settle();
    assert.equal(typeof answer, 'function');
    // Meanwhile the second conversation is opened: its Studio is set at once, as its last take was made.
    conversation = 'c2';
    studio.conversationChanged();
    await settle();
    assert.equal(page.prompt().value, 'la prise de la conversation 2');
    answer({ prompt: 'Un chat roux assis sur un mur de pierre, lumière dorée.' });
    await settle();
    // The answer is for the conversation left: nothing of it here, and it is said.
    assert.equal(page.prompt().value, 'la prise de la conversation 2');
    assert.deepEqual(body.find('studio-enrich')[0].find('studio-link'), [], 'no « Revenir à mon texte » either');
    assert.equal(notices.at(-1), 'Prompt non enrichi : la conversation ou le mode a changé entre-temps.');
    assert.equal(studio.busy(), false);
    // The first conversation comes back as it was left.
    conversation = 'c1';
    studio.conversationChanged();
    await settle();
    assert.equal(page.prompt().value, 'un chat roux');
    // Asked and answered in the same conversation and mode: written, as before.
    void body.find('studio-enrich-go')[0].onclick();
    await settle();
    answer({ prompt: 'Un chat roux, de près.' });
    await settle();
    assert.equal(page.prompt().value, 'Un chat roux, de près.');

    // A clip given to « Vidéo à suivre »; before its copy ends, the user is in Image, where a slot
    // has the same name (the image to modify).
    page.mode('video');
    assert.deepEqual(slots(), [['source-0', null], ['reference-0', null]]);
    body.find('studio-slot')[0].ondrop(event([{ name: 'danse.mp4', type: 'video/mp4' }]));
    page.mode('image');
    await settle();
    assert.deepEqual(slots(), [['source-0', null]], 'not the image to modify');
    assert.match(notices.at(-1), /^Vidéo gardée dans les références du projet, mais pas placée/);
    await body.find('studio-go')[0].onclick();
    await settle();
    assert.equal('source' in asked.findLast(([route]) => route === 'tools/action')[1].arguments, false);
    // Nor in another conversation.
    body.find('studio-slot')[0].ondrop(event([{ name: 'a.png', type: 'image/png' }]));
    conversation = 'c2';
    studio.conversationChanged();
    await settle();
    assert.deepEqual(slots(), [['source-0', null]]);
    // Given and copied with nothing changed meanwhile: in its slot.
    body.find('studio-slot')[0].ondrop(event([{ name: 'b.png', type: 'image/png' }]));
    await settle();
    assert.deepEqual(slots(), [['source-0', '/preview/b.png']]);
  } finally {
    restore();
  }
});

test('a creation looked at leaves with its conversation: the Studio kept is the one of before, its seed does not follow; a sound of the disk gives its address back with its place on the screen', async () => {
  let conversation = 'c1';
  const runs = lookRuns();
  const page = await studioPage(lookModels(), lookRoutes, { runs, project: () => 'p1', conversation: () => conversation });
  const { body, studio, restore } = page;
  const back = () => body.find('studio-look-back').length,
    seed = () => body.find('studio-seed')[0].children[1].value;
  try {
    page.mode('video');
    page.prompt().value = 'mon idée de vidéo';
    page.prompt().oninput();
    assert.equal(seed(), '');
    // The clip of another conversation is looked at: its settings and its very seed, a way back.
    studio.show(runs[0]);
    assert.equal(page.prompt().value, 'un renard court dans la neige');
    assert.equal(seed(), '777');
    assert.equal(back(), 1);
    // A conversation not begun, in the same project: the look is over, nothing of it follows.
    conversation = null;
    studio.conversationChanged();
    await settle();
    assert.equal(back(), 0);
    assert.equal(page.prompt().value, '');
    assert.equal(seed(), '', 'the seed of a take only looked at is not the one of the next takes');
    // The conversation left comes back as it was before the look.
    conversation = 'c1';
    studio.conversationChanged();
    await settle();
    assert.equal(body.dataset.mode, 'video');
    assert.equal(page.prompt().value, 'mon idée de vidéo');
    assert.equal(seed(), '');
    assert.equal(back(), 0);
    // The same when the page says « another conversation » for the one in hand (renamed in the fil).
    studio.show(runs[0]);
    assert.equal(back(), 1);
    studio.conversationChanged();
    await settle();
    assert.equal(page.prompt().value, 'mon idée de vidéo');
    assert.equal(seed(), '');
    assert.equal(back(), 0);
    assert.deepEqual(body.find('studio-frame-result'), [], 'the clip looked at left the screen');
  } finally {
    restore();
  }
  // A sound of the disk on the screen plays from an address made for it.
  const made = { id: 'new', conversationId: 'c1', workflowId: 'k', prompt: 'un phare', parameters: { width: 1024, height: 1024 }, outputs: [{ originalUrl: '/new.png', thumbUrl: '/new.jpg', take: 4 }] };
  const sounds = await studioPage(
    lookModels(),
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => (sounds.runs.unshift(made), { id: 'j', state: 'done', record: made }),
    },
    { runs: [] },
  );
  const given = [],
    urls = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  let count = 0;
  URL.createObjectURL = () => 'blob:son' + ++count;
  URL.revokeObjectURL = address => given.push(address);
  try {
    const drop = async name => {
        dropOn(sounds, { files: [new File([Buffer.from('RIFF\x24\0\0\0WAVEfmt ', 'latin1')], name, { type: 'audio/wav' })], types: ['Files'] });
        await settle();
      },
      onScreen = () => sounds.body.find('studio-frame-result').map(shown => screenOf(shown).src);
    await drop('pluie.wav');
    assert.equal(sounds.body.dataset.mode, 'audio');
    assert.deepEqual(onScreen(), ['blob:son1']);
    // Another one in its place: the address of the first is given back.
    await drop('vent.wav');
    assert.deepEqual(onScreen(), ['blob:son2']);
    assert.deepEqual(given, ['blob:son1']);
    // A take made in Image ends the look: the sound leaves the screen of Son with its address.
    sounds.mode('image');
    sounds.prompt().value = 'un phare';
    sounds.prompt().oninput();
    await sounds.body.find('studio-go')[0].onclick();
    await settle();
    assert.deepEqual(onScreen(), ['/new.png']);
    assert.deepEqual(given, ['blob:son1', 'blob:son2']);
    sounds.mode('audio');
    assert.deepEqual(onScreen(), [], 'no player left on an address given back');
  } finally {
    Object.assign(URL, { createObjectURL: urls.create, revokeObjectURL: urls.revoke });
    sounds.restore();
  }
});

test('(0.6.474) a conversation not begun put in another project keeps its prompt and its inputs; a new one of that project has none', async () => {
  // (Étude du 27/11, défaut 3.) Another project chosen in the fil moves the conversation not begun there (app.js,
  // projectUI: `moved`): its Studio was emptied as for another conversation, what was written lost, there and back.
  const { editor } = reviewed;
  let project = 'p1';
  const page = await studioPage(
    { create_image: [editor] },
    {},
    { runs: [], conversation: () => null, project: () => project },
  );
  const { body, studio, restore } = page;
  const source = () =>
    body.find('studio-slot').find(slot => slot.dataset.slot === 'source-0')?.children[0]?.children[0]?.src ?? null;
  try {
    page.prompt().value = 'Un phare dans la tempête, la nuit';
    page.prompt().oninput();
    const files = [{ name: 'a.png', type: 'image/png' }];
    body.find('studio-slot')[0].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files } });
    await settle();
    assert.equal(source(), '/preview/a.png');
    project = 'p2';
    studio.conversationChanged({ moved: true });
    await settle();
    assert.deepEqual([page.prompt().value, source()], ['Un phare dans la tempête, la nuit', '/preview/a.png']);
    // Back in the first project: the same.
    project = 'p1';
    studio.conversationChanged({ moved: true });
    await settle();
    assert.deepEqual([page.prompt().value, source()], ['Un phare dans la tempête, la nuit', '/preview/a.png']);
    // « Nouvelle conversation » in another project is another conversation: its Studio empty, as before.
    project = 'p2';
    studio.conversationChanged();
    await settle();
    assert.deepEqual([page.prompt().value, source()], ['', null]);
  } finally {
    restore();
  }
});

test('a proposal made with a model of another family shelves the LoRAs of the family left; they come back with their model', async () => {
  const krea = { id: 'k', name: 'Krea 2', verb: 'create_image', family: 'krea2', styled: true, seeded: true, direct: true, roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    moss = { ...krea, id: 'm', name: 'MOSS Image', family: 'moss' };
  const page = await studioPage(
    { create_image: [krea, moss] },
    { 'tools/action': () => ({ requestId: 'h', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
  );
  const { body, studio, asked, restore } = page;
  const loras = () => body.find('studio-lora-pick').map(pick => pick.value),
    byHand = async () => {
      await body.find('studio-go')[0].onclick();
      await settle();
      const [, action] = asked.findLast(([route]) => route === 'tools/action');
      return [action.arguments.workflow, action.styles ?? []];
    };
  try {
    // A LoRA made for Krea 2, added by hand.
    body.find('studio-lora-plus')[0].onclick();
    assert.deepEqual(loras(), ['a.safetensors']);
    // Moodix AI proposes an image with MOSS Image.
    const answer = studio.propose(
      {
        requestId: 'q',
        approvalToken: 't',
        tool: 'create_image',
        workflowName: 'MOSS Image',
        resolution: { width: 1024, height: 1024 },
        call: { id: 'call', type: 'function', function: { name: 'create_image', arguments: '{}' } },
        plan: { prompt: 'un phare', parameters: { prompt: 'un phare', width: 1024, height: 1024, seed: 3 }, editable: { prompt: true, parameters: [] }, references: [] },
      },
      new AbortController().signal,
    );
    await settle();
    assert.equal(body.find('studio-model-pick')[0].value, 'm');
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    await studio.settled({ record: null });
    // The Studio stays on MOSS Image, without the LoRA of the other family: none goes with it.
    assert.equal(body.find('studio-model-pick')[0].value, 'm');
    assert.deepEqual(loras(), []);
    assert.deepEqual(await byHand(), ['m', []]);
    // Krea 2 chosen again: its LoRA is back.
    const pick = body.find('studio-model-pick')[0];
    pick.value = 'k';
    pick.onchange();
    assert.deepEqual(loras(), ['a.safetensors']);
    assert.deepEqual(await byHand(), ['k', [{ name: 'a.safetensors', strength: 1 }]]);
  } finally {
    restore();
  }
});

test('a proposal whose model has a fixed length keeps it: the length left by another model is no change of the user', async () => {
  const { clip, request } = proposalOf({ frames: 241 });
  // Its length is « Fixe » in Configuration › Workflows: no list of lengths, no bar; the server
  // still lists `frames` among what the user may change on the card (editableParameters).
  const fixed = { ...clip, id: 'b', lengths: undefined },
    free = { ...clip, id: 'a', name: 'Libre' };
  const sent = [];
  const page = await studioPage({ create_video: [free, fixed] }, { 'tools/revise': ({ edits }) => (sent.push(edits), { requestId: 'q2', approvalToken: 't2' }) });
  const { body, studio, restore } = page;
  // (0.6.861) The length of a free model: the sliding pill on the pieces line, no bar of Réglages.
  const duration = () => body.find('studio-span-time').filter(pill => pill.dataset?.ai === 'duration');
  try {
    // Vidéo was shown with the other model: its length (05.04 S) is in the draft.
    page.mode('video');
    assert.equal(duration()[0].attributes['aria-valuetext'], '05.04 S');
    const answer = studio.propose(request, new AbortController().signal);
    await settle();
    assert.equal(body.find('studio-model-pick')[0].value, 'b');
    assert.deepEqual(duration(), [], 'no length to set');
    // Nothing touched: nothing is sent, the 241 frames proposed are made.
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.deepEqual(sent, []);
  } finally {
    restore();
  }
});

test('while a character waits for its check, « Générer » from another mode is no answer: the question comes back', async () => {
  const { tools } = continuing(),
    runs = [{ id: 'made', conversationId: 'c1', workflowId: 'k', prompt: 'A full-length photo of a player', parameters: {}, outputs: [{ originalUrl: '/made.png', thumbUrl: '/made.jpg' }] }];
  const page = await studioPage(tools, { 'tools/action': () => ({ requestId: 'h', plan: { parameters: {} } }) }, { runs });
  const { body, studio, notices, asked, restore } = page;
  try {
    let answered = null;
    const check = studio.checkCharacter(runs[0], new AbortController().signal);
    void check.then(answer => (answered = answer));
    await settle();
    assert.equal(body.find('studio-check-question').length, 1);
    // The user goes to Vidéo: no question there, the button reads « Générer ».
    page.mode('video');
    assert.equal(body.find('studio-check-question').length, 0);
    assert.equal(body.find('studio-go-label')[0].textContent, 'Créer');
    page.prompt().value = 'une mouette au-dessus du port';
    page.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    await settle();
    // Not taken for « OK », and nothing generated: the question is back, in Image.
    assert.equal(answered, null);
    assert.equal(asked.filter(([route]) => route === 'tools/action').length, 0);
    assert.equal(body.dataset.mode, 'image');
    assert.equal(body.find('studio-check-question').length, 1);
    assert.equal(notices.at(-1), 'Ce personnage vous convient ? Répondez d’abord : OK, Autre image ou Annuler.');
    // There, « OK » (the same button) keeps the character.
    await body.find('studio-go')[0].onclick();
    assert.deepEqual((await check).decision, 'ok');
  } finally {
    restore();
  }
});

test('« Modifier » chooses a model that takes an image when the one in hand takes none; held while Moodix AI proposes an image', async () => {
  const moss = { id: 'm', name: 'MOSS Image', verb: 'create_image', family: 'moss', direct: true, roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    krea = { ...moss, id: 'k', name: 'Krea 2', family: 'krea2', roles: { source: { count: 1, media: ['image'] } } },
    runs = [{ id: 'fox', conversationId: 'c1', workflowId: 'x', prompt: 'un renard', parameters: {}, outputs: [{ originalUrl: '/fox.png', thumbUrl: '/fox.jpg', take: 3 }] }];
  const page = await studioPage({ create_image: [moss, krea] }, {}, { runs });
  const { body, studio, restore } = page;
  // (0.6.600) In the menu of its take in the Prises (of its tile in the Sortie before).
  const modify = () => takeMenuOf(page, 'fox').entry('Modifier'),
    slots = () => body.find('studio-slot').map(tile => tile.children[0].children[0]?.src ?? null);
  try {
    // MOSS Image is in hand: it takes no image. Krea 2 does.
    assert.equal(body.find('studio-model-pick')[0].value, 'm');
    assert.deepEqual(slots(), []);
    modify().onclick();
    // The model that takes it is chosen, the image is in its slot.
    assert.equal(body.find('studio-model-pick')[0].value, 'k');
    assert.deepEqual(slots(), ['/fox.jpg']);
    // While Moodix AI proposes an image, the slots are those of its proposal: held, and said (in its bubble).
    const answer = studio.propose(
      {
        requestId: 'q',
        approvalToken: 't',
        tool: 'create_image',
        workflowName: 'Krea 2',
        resolution: { width: 1024, height: 1024 },
        call: { id: 'call', type: 'function', function: { name: 'create_image', arguments: '{}' } },
        plan: { prompt: 'un phare', parameters: { prompt: 'un phare', width: 1024, height: 1024, seed: 3 }, editable: { prompt: true, parameters: [] }, references: [] },
      },
      new AbortController().signal,
    );
    await settle();
    assert.deepEqual(slots(), [null], 'the slots of the proposal: it has no image');
    const held = modify();
    assert.deepEqual(
      [held.attributes['aria-disabled'], held.dataset.tip],
      ['true', 'Moodix AI est en train de proposer'],
    );
    held.onclick();
    assert.deepEqual(slots(), [null]);
    studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    restore();
  }
  // No model takes an image to modify: « Modifier » is not offered.
  const alone = await studioPage({ create_image: [moss] }, {}, { runs });
  try {
    assert.deepEqual(takeMenuOf(alone, 'fox').words(), ['En faire un personnage', 'En faire un lieu', 'Changer la caméra', 'Ouvrir', 'Supprimer']);
  } finally {
    alone.restore();
  }
});

test('the LoRAs of the user show on a proposal of Moodix AI and go with « Générer »; with none in the Studio, none is sent', async () => {
  const krea = { id: 'k', name: 'Krea 2', verb: 'create_image', family: 'krea2', styled: true, seeded: true, direct: true, roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    sent = [];
  const page = await studioPage(
    { create_image: [krea] },
    {
      'tools/revise': ({ edits }) => (
        sent.push(edits), { requestId: 'q' + sent.length, approvalToken: 't' + sent.length, ...(edits.styles?.length ? { styles: edits.styles } : {}) }
      ),
    },
  );
  const { body, studio, restore } = page;
  const loras = () => body.find('studio-lora-pick').map(pick => pick.value),
    proposed = id =>
      studio.propose(
        {
          requestId: id,
          approvalToken: 't-' + id,
          tool: 'create_image',
          workflowName: 'Krea 2',
          resolution: { width: 1024, height: 1024 },
          call: { id: 'call-' + id, type: 'function', function: { name: 'create_image', arguments: '{}' } },
          plan: { prompt: 'un phare', parameters: { prompt: 'un phare', width: 1024, height: 1024, seed: 3 }, editable: { prompt: true, parameters: [] }, references: [] },
        },
        new AbortController().signal,
      );
  try {
    // A LoRA the user added by hand, then Moodix AI proposes an image with the same model.
    body.find('studio-lora-plus')[0].onclick();
    const first = proposed('a');
    await settle();
    // It shows on the proposal (it was hidden there, and the image was made without it).
    assert.deepEqual(loras(), ['a.safetensors']);
    await body.find('studio-go')[0].onclick();
    assert.equal(await first, 'once');
    assert.deepEqual(sent, [{ styles: [{ name: 'a.safetensors', strength: 1 }] }]);
    await studio.settled({ record: null });
    // Taken out on the next proposal: nothing to say to the server, which has none for it.
    const second = proposed('b');
    await settle();
    assert.deepEqual(loras(), ['a.safetensors']);
    body.find('studio-lora-drop')[0].onclick();
    assert.deepEqual(loras(), []);
    await body.find('studio-go')[0].onclick();
    assert.equal(await second, 'once');
    assert.equal(sent.length, 1, 'no LoRA in the Studio: nothing revised');
  } finally {
    restore();
  }
});

test('an image of a series the user asked for goes by itself, the setting off; lit while it is made', async () => {
  const krea = { id: 'k', name: 'Krea 2', verb: 'create_image', family: 'krea2', seeded: true, direct: true, roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] };
  const page = await studioPage({ create_image: [krea] }, {}, { runs: [], targets: true });
  const { studio, restore } = page;
  try {
    const answer = studio.propose(
      {
        requestId: 'q2',
        approvalToken: 't',
        tool: 'create_image',
        workflowName: 'Krea 2',
        // Marked so by the server for every image of a series after a first one started (0.6.538, next).
        autoAllow: true,
        series: { id: 's', index: 2, total: 3 },
        resolution: { width: 1024, height: 1024 },
        call: { id: 'call', type: 'function', function: { name: 'create_image', arguments: '{}' } },
        plan: { prompt: 'a whale', parameters: { prompt: 'a whale', width: 1024, height: 1024, seed: 3 }, editable: { prompt: true, parameters: [] }, references: [] },
      },
      new AbortController().signal,
    );
    // No « Générer » to press: it starts once set (« auto », the server deciding: 0.6.538).
    assert.equal(await answer, 'auto');
    // (0.6.539) What it set stays lit while it is made, « Arrêter » named beside its square.
    assert.deepEqual(litOf(page).sort(), ['kind', 'prompt']);
    assert.deepEqual(page.body.find('studio-stop-word').map(word => word.textContent), ['Arrêter']);
    // Made: its light goes.
    const made = { id: 'r9', mediaType: 'image', prompt: 'a whale', parameters: {} };
    made.outputs = [{ originalUrl: '/r9.png' }];
    await studio.settled({ record: made });
    assert.deepEqual(litOf(page), []);
    assert.deepEqual(page.body.find('studio-stop-word'), []);
  } finally {
    restore();
  }
});

test('(0.6.538) the first image of a series waits for « Générer » when the server says so', async () => {
  const size = { width: 1024, height: 1024 },
    krea = { id: 'k', name: 'Krea 2', verb: 'create_image', family: 'krea2', seeded: true, direct: true, roles: {} };
  Object.assign(krea, { limits: sizes, size, settings: [] });
  const options = { runs: [], targets: true },
    { studio, body, restore } = await studioPage({ create_image: [krea] }, {}, options);
  try {
    let answered = null;
    const answer = studio.propose(
      {
        requestId: 'q1',
        approvalToken: 't',
        tool: 'create_image',
        workflowName: 'Krea 2',
        autoAllow: false,
        series: { id: 's', index: 1, total: 3 },
        resolution: size,
        call: { id: 'call', type: 'function', function: { name: 'create_image', arguments: '{}' } },
        plan: {
          prompt: 'a whale',
          parameters: { prompt: 'a whale', ...size, seed: 3 },
          editable: { prompt: true, parameters: [] },
          references: [],
        },
      },
      new AbortController().signal,
    );
    void answer.then(decision => (answered = decision));
    await settle();
    assert.equal(answered, null, 'nothing starts by itself');
    assert.equal(body.find('studio-stop').length, 0);
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
  } finally {
    restore();
  }
});

/**
 * Krea 2 as the Studio is told of it (lib/tool-catalog.mjs, studio): its denoise left to the
 * assistant between 0.6 and 0.7, read by the model only with an image to modify.
 */
const kreaWithDenoise = () => ({
  id: 'k',
  name: 'Krea 2',
  verb: 'create_image',
  family: 'krea2',
  seeded: true,
  direct: true,
  styled: true,
  roles: { source: { count: 1, media: ['image'], many: false } },
  inputs: { img2img: 'source' },
  limits: sizes,
  size: { width: 1024, height: 1024 },
  settings: [{ key: 'denoise', type: 'number', min: 0.6, max: 0.7, default: 0.6, onlyWith: { role: 'img2img', otherwise: 1 } }],
  loras: [],
});
const denoiseBar = body => body.find('studio-bar').find(bar => bar.dataset.ai === 'setting-denoise');
/**
 * « Débruitage » as the Studio shows it: its value, whether it answers, what its tip says (under the
 * pointer and on the focus: no line under it any more, 0.6.92), read by screen readers too.
 * (0.6.205, capture 99) It lives in the window of the image to modify, opened here by a click on its case
 * when it is not, and nowhere else: null while no image is given (not read, so not shown; it was greyed
 * under « Plus de réglages », « Sert seulement avec une image à modifier. »).
 */
const denoiseShown = body => {
  assert.deepEqual(
    body.find('studio-rare').flatMap(rare => rare.find('studio-fine')),
    [],
    'never under « Plus de réglages »',
  );
  if (!/is-filled/.test(body.find('studio-slot')[0]?.className ?? '')) {
    assert.deepEqual([body.find('studio-fine').length, denoiseBar(body)], [0, undefined], 'no bar without its image');
    return null;
  }
  if (!body.find('studio-piece-window').length) body.find('studio-slot-pick')[0].onclick();
  const [line] = body.find('studio-piece-window')[0].find('studio-fine'),
    tip = line.find('studio-bar-line')[0].title;
  assert.deepEqual(line.find('studio-fine-note'), [], 'no line under the bar');
  assert.equal(line.find('sr-only')[0]?.textContent, tip, 'what its tip says, for screen readers');
  assert.doesNotMatch(line.className, /is-idle/);
  return [denoiseBar(body).attributes['aria-valuetext'], !denoiseBar(body).disabled, tip];
};
/** The bar moved to `place` (its hundredths from 0,60), its window opened for it. */
const setDenoise = (body, place) => {
  denoiseShown(body);
  denoiseBar(body).value = String(place);
  denoiseBar(body).oninput();
};
const DENOISE_HELP = '0,6 garde la composition et change l’ambiance ; 0,7 laisse la composition changer.';
const pasteImage = async (body, name = 'a.png') => {
  body.find('studio-write')[0].onpaste({ clipboardData: { files: [{ name, type: 'image/png' }] }, preventDefault() {} });
  await settle();
};
const handRoutes = {
  'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
  'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
};

test('« Débruitage » of Krea 2 in the window of the image to modify (0.6.205): nowhere while no image is given, live with one, sent by hand only then', async () => {
  const page = await studioPage({ create_image: [kreaWithDenoise()] }, handRoutes);
  const { body, asked, restore } = page;
  const sent = async () => {
    await body.find('studio-go')[0].onclick();
    await settle();
    return asked.findLast(([route]) => route === 'tools/action')[1].arguments;
  };
  try {
    page.prompt().value = 'un escalier la nuit';
    page.prompt().oninput();
    body.find('studio-more-pill')[0].onclick();
    // No image to modify: the engine does not read it, the Studio does not show it (a setting is shown where
    // it is read): no bar, under « Plus de réglages » or elsewhere, and nothing says « Sert seulement… ».
    assert.equal(denoiseShown(body), null);
    assert.deepEqual(body.find('studio-rare')[0].find('is-idle'), []);
    let args = await sent();
    assert.deepEqual([args.source, args.denoise], [undefined, undefined]);
    // An image put in « image à modifier »: its window has the bar, from 0,60 to 0,70 by hundredths, which
    // says what its ends do in its tip; no mark of what Moodix AI may set (0.6.92).
    await pasteImage(body);
    assert.match(body.find('studio-slot')[0].className, /is-filled/);
    assert.deepEqual(denoiseShown(body), ['0,60', true, DENOISE_HELP]);
    const [pane] = body.find('studio-piece-window');
    assert.deepEqual(pane.children.map(part => part.className), ['studio-window-title', 'studio-fine', 'studio-window-foot']);
    // Its help beside the window (as the reason of a greyed choice of a list): above the bar, it covered the
    // name of the window.
    assert.equal(pane.find('studio-bar-line')[0].dataset.tipSide, 'right');
    assert.equal(pane.find('studio-bar-label')[0].textContent, 'Débruitage');
    assert.deepEqual(body.find('ai-mark'), []);
    assert.deepEqual([denoiseBar(body).min, denoiseBar(body).max], ['0', '10']);
    // Left as it is, the workflow's own value is used: nothing to send. Moved, it goes with « Générer ».
    args = await sent();
    assert.deepEqual([args.source, args.denoise], [{ resource: 'r1' }, undefined]);
    setDenoise(body, 5);
    assert.deepEqual(denoiseShown(body), ['0,65', true, DENOISE_HELP]);
    args = await sent();
    assert.deepEqual([args.source, args.denoise], [{ resource: 'r1' }, 0.65]);
    setDenoise(body, 10);
    assert.equal((await sent()).denoise, 0.7);
    // The image taken back: no bar any more, its value kept, and no longer sent.
    body.find('studio-slot-remove')[0].onclick();
    assert.equal(denoiseShown(body), null);
    args = await sent();
    assert.deepEqual([args.source, args.denoise], [undefined, undefined]);
    await pasteImage(body, 'b.png');
    assert.deepEqual(denoiseShown(body), ['0,70', true, DENOISE_HELP]);
    assert.equal((await sent()).denoise, 0.7);
  } finally {
    restore();
  }
});

test('a decimal setting between two close bounds is a bar; a wider one, or one fixed in its workflow, is not', async () => {
  const krea = kreaWithDenoise();
  // (A workflow of the user's: the denoise fixed there is no setting of the Studio at all.)
  const fixed = { ...kreaWithDenoise(), id: 'f', name: 'Krea fixe', settings: [{ key: 'steps', type: 'number', min: 1, max: 50, default: 8 }] };
  const { body, restore } = await studioPage({ create_image: [krea, fixed] });
  try {
    body.find('studio-more-pill')[0].onclick();
    // (0.6.205: the denoise is read with the image to modify, its bar is in the window of that image.)
    await pasteImage(body);
    assert.deepEqual(denoiseShown(body), ['0,60', true, DENOISE_HELP]);
    assert.equal(body.find('studio-fine').length, 1);
    const pick = body.find('studio-model-pick')[0];
    pick.value = 'f';
    pick.onchange();
    // (Its window stays open: this model takes the image too, with nothing to set with it.)
    assert.deepEqual([body.find('studio-piece-window').length, body.find('studio-fine').length], [1, 0]);
    assert.equal(denoiseBar(body), undefined);
    assert.equal(body.find('studio-rare')[0].find('studio-field').length, 1, 'its steps, in their field as before');
    // Its name alone, without the mark of Moodix AI (0.6.92).
    assert.deepEqual(body.find('studio-rare')[0].find('studio-label')[0].children, []);
  } finally {
    restore();
  }
});

test('(0.6.205) a setting the engine reads with one piece alone is set in the window of that piece; one read with two, or with none, stays under « Plus de réglages »', async () => {
  // (Capture 109, his answer 7 of 21/11: « Influence de l’image de fin » in the window of the end of LTX 2.5; that
  // of the start by symmetry. « Compression des images (CRF) » is read with either: it stays where it was.)
  const image = { count: 1, media: ['image'] },
    ltx = {
      id: 'l',
      name: 'LTX 2.5',
      family: 'ltx25',
      seeded: true,
      limits: sizes,
      size: { width: 768, height: 448 },
      lengths: { seconds: [121 / 24], standard: 121 / 24 },
      roles: { start_image: image, end_image: image },
      settings: [
        { key: 'start_strength', type: 'number', min: 0, max: 1, default: 1, onlyWith: { role: 'start_image' } },
        { key: 'end_strength', type: 'number', min: 0, max: 1, default: 1, onlyWith: { role: 'end_image' } },
        { key: 'image_compression', type: 'integer', min: 0, max: 51, default: 33, onlyWith: { roles: ['start_image', 'end_image'] } },
        // (Read with a clip to continue, which a new video has not: no piece of this model, it stays here.)
        { key: 'overlap_frames', type: 'integer', choices: [1, 9, 17], default: 9, onlyWith: { role: 'source_video' } },
        // (A bar read with either image: under « Plus de réglages » too, greyed there while neither is given.)
        { key: 'blend', type: 'number', min: 0, max: 1, default: 0.5, onlyWith: { roles: ['start_image', 'end_image'] } },
        { key: 'steps', type: 'integer', min: 1, max: 50, default: 8 },
      ],
    };
  const page = await studioPage({ create_video: [ltx] }, handRoutes);
  const { body, asked, restore } = page;
  try {
    page.mode('video');
    body.find('studio-more-pill')[0].onclick();
    // Each line of « Plus de réglages » by its name, and whether it is greyed: (0.6.600) its block of the window of the
    // Réglages, under the length.
    const rare = () => body.find('studio-set-rare')[0].children.map(line => [(line.find('studio-bar-label')[0] ?? line.find('studio-label')[0]).textContent, /is-idle/.test(line.className)]),
      pane = () => body.find('studio-piece-window')[0],
      bars = () => (pane()?.find('studio-fine') ?? []).map(line => [line.find('studio-bar-label')[0].textContent, line.find('studio-bar')[0].dataset.ai, line.find('studio-bar')[0].attributes['aria-valuetext']]),
      drop = async (index, name) => {
        body.find('studio-slot')[index].ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [{ name }], setData() {} } });
        await new Promise(resolve => setTimeout(resolve, 5));
      },
      sent = async () => {
        await body.find('studio-go')[0].onclick();
        await settle();
        return asked.findLast(([route]) => route === 'tools/action')[1].arguments;
      };
    page.prompt().value = 'Un phare';
    page.prompt().oninput();
    // Nothing given: the two influences are nowhere; the compression, read with a start or an end, is greyed.
    assert.deepEqual(rare(), [['Seed', false], ['Compression des images (CRF)', true], ['Images de chevauchement', true], ['blend', true], ['Étapes', false]]);
    // (Its reason above its line, as every tip of the column: only a bar in a window says it beside the window.)
    const [greyed] = body.find('studio-set-rare')[0].find('studio-bar-line');
    assert.deepEqual([greyed.title, greyed.dataset.tipSide], ['Sert seulement avec l’entrée « Image de début » ou « Image de fin ».', undefined]);
    assert.deepEqual(body.find('studio-fine').length, 1);
    // The start given: its window has its influence, on a bar; the compression is read now.
    await drop(0, 'debut.png');
    body.find('studio-slot-pick')[0].onclick();
    assert.deepEqual([pane().attributes['aria-label'], bars()], ['Image de début', [['Influence de l’image de début', 'setting-start_strength', '1,00']]]);
    assert.deepEqual(pane().children.map(part => part.className), ['studio-window-title', 'studio-fine', 'studio-window-foot']);
    assert.deepEqual(rare(), [['Seed', false], ['Compression des images (CRF)', false], ['Images de chevauchement', true], ['blend', false], ['Étapes', false]]);
    // The end given: its own window, its own influence.
    await drop(1, 'fin.png');
    body.find('studio-slot-pick')[1].onclick();
    assert.deepEqual([pane().attributes['aria-label'], bars()], ['Image de fin', [['Influence de l’image de fin', 'setting-end_strength', '1,00']]]);
    // Moved, it goes with « Générer »; the start, left as it is, sends nothing of its own.
    const [bar] = pane().find('studio-bar');
    bar.value = '50';
    bar.oninput();
    let args = await sent();
    assert.deepEqual([args.end_strength, 'start_strength' in args, Boolean(args.end_image)], [0.5, false, true]);
    // The end taken back: its influence is no longer sent, nor shown anywhere.
    body.find('studio-slot')[1].find('studio-slot-remove')[0].onclick();
    args = await sent();
    assert.deepEqual(['end_strength' in args, 'end_image' in args, body.find('studio-piece-window').length], [false, false, 0]);
  } finally {
    restore();
  }
  // (0.6.207) In a continuation, what is read with its clip is set in the window of that clip, « À prolonger »,
  // no longer under « Plus de réglages ».
  const { tools, runs } = continuing();
  Object.assign(tools.extend_video[0], {
    inputs: { source_video: 'source' },
    settings: [{ key: 'overlap_frames', type: 'integer', choices: [1, 9, 17], default: 9, onlyWith: { role: 'source_video' } }],
  });
  const suite = await studioPage(tools, {}, { runs });
  try {
    suite.mode('video');
    prolonger(suite).onclick();
    assert.deepEqual(suite.body.find('studio-rare').flatMap(rare => rare.find('studio-field')), []);
    assert.deepEqual(
      prolongWindow(suite.body).pane.find('studio-field').map(line => [line.find('studio-label')[0].textContent, /is-idle/.test(line.className), line.children[1].value]),
      [['Images de chevauchement', false, '9']],
    );
  } finally {
    suite.restore();
  }
});

test('(0.6.205) a proposal of Moodix AI that sets a bar of « Plus de réglages » opens it; one set with a piece does not', async () => {
  const krea = kreaWithDenoise();
  krea.settings.push({ key: 'shift', type: 'number', min: 0, max: 1, default: 0.5 });
  const page = await studioPage({ create_image: [krea] }, {}, { runs: [], targets: true });
  const { body, studio, restore } = page;
  try {
    const proposal = kreaProposal({ denoise: 0.7 });
    proposal.plan.parameters.shift = 0.8;
    proposal.plan.editable.parameters.push({ key: 'shift', type: 'number', value: 0.8, min: 0, max: 1 });
    const answer = studio.propose(proposal, new AbortController().signal);
    await until(setAndWaiting(page));
    const shift = body.find('studio-bar').find(bar => bar.dataset.ai === 'setting-shift');
    assert.deepEqual(
      [body.find('studio-more-pill')[0].attributes['aria-expanded'], body.find('studio-rare')[0].hidden, shift.attributes['aria-valuetext']],
      ['true', false, '0,80'],
    );
    // (Its help above it, as every bar of the column: only a bar in a window says it beside the window.)
    assert.equal(body.find('studio-rare')[0].find('studio-bar-line')[0].dataset.tipSide, undefined);
    // « Débruitage » is not among them: in the window of its image, set first. (0.6.206)
    // One thing open at a time: that window closed for « Plus de réglages », the last one set.
    assert.deepEqual(body.find('studio-rare')[0].find('studio-bar').map(bar => bar.dataset.ai), ['setting-shift']);
    assert.deepEqual(body.find('studio-piece-window'), []);
    body.find('studio-slot-pick')[0].onclick();
    assert.deepEqual(
      [body.find('studio-piece-window').map(pane => pane.find('studio-bar')[0].attributes['aria-valuetext']), body.find('studio-rare')[0].hidden],
      [['0,70'], true],
    );
    studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    restore();
  }
  // The other way round (a model whose settings come in that order), the bar of « Plus de réglages » first,
  // then the one of the piece: that window is the one left open, « Plus de réglages » closed for it.
  const reversed = kreaWithDenoise();
  reversed.settings.unshift({ key: 'shift', type: 'number', min: 0, max: 1, default: 0.5 });
  const other = await studioPage({ create_image: [reversed] }, {}, { runs: [], targets: true });
  try {
    const proposal = kreaProposal({ denoise: 0.62 });
    proposal.plan.parameters.shift = 0.3;
    proposal.plan.editable.parameters.push({ key: 'shift', type: 'number', value: 0.3, min: 0, max: 1 });
    const answer = other.studio.propose(proposal, new AbortController().signal);
    await until(setAndWaiting(other));
    assert.deepEqual(
      [
        other.body.find('studio-piece-window').map(pane => pane.find('studio-bar')[0].attributes['aria-valuetext']),
        other.body.find('studio-rare')[0].hidden,
        other.body.find('studio-more-pill')[0].attributes['aria-expanded'],
      ],
      [['0,62'], true, 'false'],
    );
    other.studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    other.restore();
  }
});

test('(0.6.206) « Plus de réglages » is a window: it closes at a press outside the Réglages and at Échap, one thing open at a time; the pointer of Moodix AI opens it for any of its settings', async () => {
  // (Captures 110 and 111. Under its pill, its lines made the column of the Réglages scroll.)
  const krea = kreaWithDenoise();
  krea.settings.push({ key: 'steps', type: 'integer', min: 1, max: 50, default: 8 });
  const page = await studioPage({ create_image: [krea] }, {});
  const { body, studio, pagePointers, pageKeys, restore } = page;
  try {
    // (0.6.600) The window of the Réglages under its icon: its lines shown (the window itself is shown above the page
    // once laid out, showMore).
    const pill = () => body.find('studio-more-pill')[0],
      open = () => [!body.find('studio-rare')[0].hidden, pill().attributes['aria-expanded']],
      press = target => {
        pagePointers.forEach(listener => listener({ target }));
        // (Closed without drawing the Studio again, a press being a click too: seen once it is drawn.)
        studio.render();
      },
      // (A key as the page hears it: once taken, `defaultPrevented` says so to those that hear it after.)
      key = (name, target = {}) => {
        const event = {
          key: name,
          target,
          taken: 0,
          defaultPrevented: false,
          preventDefault() {
            this.taken++;
            this.defaultPrevented = true;
          },
        };
        pageKeys.forEach(listener => listener(event));
        studio.render();
        return event.taken;
      };
    assert.deepEqual(open(), [false, 'false']);
    pill().onclick();
    assert.deepEqual(open(), [true, 'true']);
    // A press in the Réglages leaves it open (a format changed with it open, as when its lines were under its
    // pill); a press anywhere else closes it. (0.6.600) In its window or on its icon.
    press({ closest: selector => (selector === '.studio-settings-window, .studio-settings-pick' ? {} : null) });
    assert.deepEqual(open(), [true, 'true']);
    press({ closest: () => null });
    assert.deepEqual(open(), [false, 'false']);
    // Échap closes it and is taken; a list open in it takes Échap first. (0.6.600: no « ··· » of the formats any more.)
    pill().onclick();
    assert.equal(key('Escape', { closest: selector => (selector === '[role="listbox"]' ? {} : null) }), 0);
    assert.deepEqual(open(), [true, 'true']);
    assert.equal(key('Escape'), 1);
    assert.deepEqual(open(), [false, 'false']);
    assert.equal(key('Escape'), 0, 'nothing open: left to the page');
    // One thing open at a time: the window of a piece closes for it, and it for the window of a piece or the
    // list « Ajouter ».
    await pasteImage(body);
    body.find('studio-slot-pick')[0].onclick();
    assert.equal(body.find('studio-piece-window').length, 1);
    pill().onclick();
    assert.deepEqual([open(), body.find('studio-piece-window').length], [[true, 'true'], 0]);
    body.find('studio-slot-pick')[0].onclick();
    assert.deepEqual([open(), body.find('studio-piece-window').length], [[false, 'false'], 1]);
    pill().onclick();
    body.find('studio-add-pick')[0].onclick();
    studio.render();
    assert.deepEqual([open(), body.find('studio-add')[0].children[2].hidden], [[false, 'false'], false]);
    pill().onclick();
    assert.deepEqual([open(), body.find('studio-add')[0].children[2].hidden], [[true, 'true'], true]);
    pill().onclick();
    assert.deepEqual(open(), [false, 'false']);
    // One Échap closes one thing for the window of a piece and for the list « Ajouter » too.
    body.find('studio-slot-pick')[0].onclick();
    assert.deepEqual([key('Escape'), body.find('studio-piece-window').length], [1, 0]);
    body.find('studio-add-pick')[0].onclick();
    assert.deepEqual([key('Escape'), body.find('studio-add')[0].children[2].hidden], [1, true]);
    // In the page: fields of 34 px, a long text over both columns; (0.6.600) over the panel of creation, as wide as it
    // (showMore), its lines in one column that scrolls in it.
    const { readFile } = await import('node:fs/promises');
    const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
    const rule = selector => css.slice(css.lastIndexOf('\n' + selector + ' {'), css.indexOf('}', css.lastIndexOf('\n' + selector + ' {')));
    assert.match(rule('#atelier #studio-view .studio-settings-window'), /overflow: auto;/);
    assert.match(
      rule('#atelier #studio-view .studio-settings-window .studio-rare'),
      /display: flex;\n  flex-direction: column;/,
    );
    assert.match(rule('.studio-more-window .studio-rare > .studio-field.is-wide'), /grid-column: 1 \/ -1;/);
    assert.match(rule("#studio-view .studio-more-window .studio-rare :is(input[type='number'], input[type='text'], button.glass-select)"), /height: 34px;/);
    assert.doesNotMatch(css, /\.studio-rare > \* \+ \*/);
  } finally {
    restore();
  }
  // A proposal that sets a field of it (« Étapes »): the window is opened for it, where the user sees the value.
  const proposed = await studioPage({ create_image: [krea] }, {}, { runs: [], targets: true });
  try {
    const proposal = kreaProposal({ image: false });
    proposal.plan.parameters.steps = 12;
    proposal.plan.editable.parameters.push({ key: 'steps', type: 'integer', value: 12, min: 1, max: 50 });
    const answer = proposed.studio.propose(proposal, new AbortController().signal);
    await until(setAndWaiting(proposed));
    const steps = proposed.body.find('studio-rare')[0].find('studio-field').map(line => [line.find('studio-label')[0].textContent, line.children[1].value]);
    assert.deepEqual(
      [proposed.body.find('studio-rare')[0].hidden, proposed.body.find('studio-more-pill')[0].attributes['aria-expanded'], steps],
      [false, 'true', [['Étapes', '12']]],
    );
    proposed.studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    proposed.restore();
  }
  // The length of a sound is on the bar of Durée, never among them (one rule for its lines and for the pointer).
  const sound = {
      id: 's',
      name: 'Bruitages',
      roles: {},
      seeded: true,
      settings: [
        { key: 'seconds', type: 'number', min: 1, max: 30, default: 10 },
        { key: 'steps', type: 'integer', min: 1, max: 50, default: 8 },
      ],
    },
    audio = await studioPage({ create_audio: [sound] }, {});
  try {
    audio.mode('audio');
    audio.body.find('studio-more-pill')[0].onclick();
    assert.deepEqual(
      audio.body
        .find('studio-set-rare')[0]
        .children.map(line => (line.find('studio-bar-label')[0] ?? line.find('studio-label')[0]).textContent),
      ['Seed', 'Étapes'],
    );
  } finally {
    audio.restore();
  }
});

test('no mark « Moodix AI peut régler ce paramètre » in the Studio, nor the line under « Débruitage », nor their styles (0.6.92)', async () => {
  const { readFile } = await import('node:fs/promises'),
    read = name => readFile(new URL('../public/' + name, import.meta.url), 'utf8'),
    [studio, css] = await Promise.all([read('studio.mjs'), read('moodix.css')]);
  // There would be one on almost every setting: on none, a field, a bar or a LoRA of the workflow.
  assert.doesNotMatch(studio, /ai-mark|peut régler ce paramètre|mark: true|studio-fine-note/);
  assert.doesNotMatch(css, /\.ai-mark|\.studio-fine-note/);
});

/** A proposal of Moodix AI for Krea 2, as lib/tool-runtime.mjs describes it: with an image to modify, or none. */
function kreaProposal({ denoise = 0.7, image = true, id = 'q' } = {}) {
  const prompt = 'The same staircase at night.';
  return {
    requestId: id,
    approvalToken: 't-' + id,
    tool: 'create_image',
    workflowName: 'Krea 2',
    resolution: { width: 1024, height: 1024 },
    call: { id: 'call-' + id, type: 'function', function: { name: 'create_image', arguments: '{}' } },
    plan: {
      prompt,
      // Without an image the job says the denoise really used, 1, and lists no such setting.
      parameters: { prompt, width: 1024, height: 1024, seed: 7, steps: 8, denoise: image ? denoise : 1 },
      editable: {
        prompt: true,
        stages: [],
        parameters: [
          { key: 'width', type: 'integer', value: 1024 },
          { key: 'height', type: 'integer', value: 1024 },
          { key: 'seed', type: 'integer', value: 7 },
          ...(image ? [{ key: 'denoise', type: 'number', value: denoise, min: 0.6, max: 0.7 }] : []),
        ],
        references: image ? [[{ role: 'img2img', label: 'Image à modifier' }]] : [],
      },
      references: image
        ? [{ input: 'source', resource_id: 'kept', role: 'img2img', as: 'source', roleLabel: 'Image à modifier', label: '#ref2' }]
        : [],
    },
  };
}

test('Moodix AI sets « Débruitage », lit when named; changed, it goes with « Générer »; no image, none', async () => {
  const page = await studioPage(
    { create_image: [kreaWithDenoise()] },
    { 'tools/revise': ({ edits }) => ({ requestId: 'q2', approvalToken: 't2', revised: edits }) },
    { runs: [], targets: true },
  );
  const { body, studio, asked, restore } = page;
  const revisions = () => asked.filter(([route]) => route === 'tools/revise').map(([, sent]) => sent.edits);
  try {
    // 0.7 proposed with its image, named by its call: the bar is set, as its other settings, and lit (0.6.539).
    const named = kreaProposal({ denoise: 0.7 });
    named.call.function.arguments = JSON.stringify({ prompt: named.plan.prompt, denoise: 0.7 });
    let answer = studio.propose(named, new AbortController().signal);
    await until(setAndWaiting(page));
    assert.ok(litOf(page).includes('setting-denoise'), litOf(page).join(' | '));
    // (0.6.205) The window of the image to modify was opened for it, and is left open: the user sees the value
    // set. « Plus de réglages » stays closed: it is not there.
    assert.deepEqual(body.find('studio-piece-window').map(pane => pane.attributes['aria-label']), ['Image à modifier']);
    assert.equal(body.find('studio-more-pill')[0].attributes['aria-expanded'], 'false');
    assert.match(body.find('studio-slot')[0].className, /is-filled/);
    assert.deepEqual(denoiseShown(body), ['0,70', true, DENOISE_HELP]);
    // The user lowers it before « Générer »: sent as their change, and nothing else.
    setDenoise(body, 6);
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.deepEqual(revisions(), [{ denoise: 0.66 }]);
    await studio.settled({ record: null });

    // Proposed at the value the Studio shows already, its call naming nothing: nothing lit, nothing to send.
    answer = studio.propose(kreaProposal({ denoise: 0.66, id: 'r' }), new AbortController().signal);
    await until(setAndWaiting(page));
    assert.equal(litOf(page).includes('setting-denoise'), false, litOf(page).join(' | '));
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.equal(revisions().length, 1);
    await studio.settled({ record: null });

    // A proposal without an image to modify (its job says 1): the Studio keeps its own value, shown
    // nowhere (no image, no bar), and sends nothing of it.
    answer = studio.propose(kreaProposal({ image: false, id: 's' }), new AbortController().signal);
    await until(setAndWaiting(page));
    assert.equal(litOf(page).includes('setting-denoise'), false);
    assert.equal(denoiseShown(body), null);
    await body.find('studio-go')[0].onclick();
    assert.equal(await answer, 'once');
    assert.equal(revisions().length, 1);
  } finally {
    restore();
  }
});

test('the settings of a take: one made without an image does not give its denoise of 1 to the Studio, one made from an image gives its own back', async () => {
  const take = (id, denoise, references = []) => ({
    id,
    conversationId: 'c1',
    workflowId: 'k',
    prompt: 'un escalier',
    parameters: { width: 1024, height: 1024, seed: 5, denoise, references },
    outputs: [{ originalUrl: `/${id}.png`, thumbUrl: `/${id}.jpg` }],
  });
  const from = [{ input: 'source', role: 'img2img', resource_id: 'kept' }];
  // The newest first: the conversation opens on a take made from nothing.
  const page = await studioPage({ create_image: [kreaWithDenoise()] }, handRoutes, {
    runs: [take('alone', 1)],
    resource: id => ({ id, label: '#ref2', name: 'escalier.png', previewUrl: '/preview/' + id, width: 1024, height: 1024 }),
  });
  const { body, studio, asked, restore } = page;
  try {
    body.find('studio-more-pill')[0].onclick();
    // Its record says 1 (the picture was made from nothing): no setting, and no bar without an image.
    assert.equal(denoiseShown(body), null);
    // A take made from an image at 0.65: its image back in its case, its denoise on the bar.
    studio.show(take('edited', 0.65, from));
    assert.match(body.find('studio-slot')[0].className, /is-filled/);
    assert.deepEqual(denoiseShown(body), ['0,65', true, DENOISE_HELP]);
    await body.find('studio-go')[0].onclick();
    await settle();
    const args = asked.findLast(([route]) => route === 'tools/action')[1].arguments;
    assert.deepEqual([args.source, args.denoise], [{ resource: 'kept' }, 0.65]);
    // A take made from nothing looked at after it: no bar; the Studio keeps 0,65 (not 1, nor 0,70), seen
    // again once an image is given.
    studio.show(take('alone', 1));
    assert.doesNotMatch(body.find('studio-slot')[0].className, /is-filled/);
    assert.equal(denoiseShown(body), null);
    await pasteImage(body);
    assert.deepEqual(denoiseShown(body), ['0,65', true, DENOISE_HELP]);
    // One made from an image by an older workflow, at a denoise beyond the bounds of today: the nearest.
    studio.show(take('older', 0.75, from));
    assert.deepEqual(denoiseShown(body), ['0,70', true, DENOISE_HELP]);
    studio.show(take('lower', 0.5, from));
    assert.deepEqual(denoiseShown(body), ['0,60', true, DENOISE_HELP]);
  } finally {
    restore();
  }
});

test('« Enregistrer » keeps « Débruitage » with the other settings of the model, the case empty or not, and gives it back within its bounds', async () => {
  const posted = [];
  const save = {
    'studio/preset': request => {
      posted.push(request);
      return { workflow: request.workflow, preset: { ...request.preset, savedAt: 'maintenant' } };
    },
  };
  const first = await studioPage({ create_image: [kreaWithDenoise()] }, save);
  try {
    const { body } = first,
      disk = () => body.find('studio-save')[0];
    body.find('studio-more-pill')[0].onclick();
    // Not set yet: the disk is quiet. Set with an image: something to save.
    assert.equal(disk().dataset.state, 'still');
    await pasteImage(body);
    assert.equal(disk().dataset.state, 'still', 'an image in its case is no setting of the model');
    setDenoise(body, 5);
    assert.equal(disk().dataset.state, 'changed');
    // The image taken back, then saved: kept all the same, a setting of the model.
    body.find('studio-slot-remove')[0].onclick();
    assert.equal(denoiseShown(body), null);
    await disk().onclick();
    await settle();
    assert.deepEqual(posted[0], {
      workflow: 'k',
      preset: { format: '1:1', size: '1024x1024', seed: '', styles: [], settings: { denoise: 0.65 } },
    });
    assert.equal(disk().dataset.state, 'saved');
  } finally {
    first.restore();
  }
  // Never set: nothing of it is kept (the workflow's own value is used).
  const untouched = await studioPage({ create_image: [kreaWithDenoise()] }, save);
  try {
    await untouched.body.find('studio-save')[0].onclick();
    await settle();
    assert.deepEqual(Object.keys(posted[1].preset), ['format', 'size', 'seed', 'styles']);
  } finally {
    untouched.restore();
  }
  // Given back the first time the model is shown: at that value on its bar, once an image is given.
  const shownWith = async settings => {
    const page = await studioPage({ create_image: [kreaWithDenoise()] }, save, {
      presets: {
        k: { format: '1:1', size: '1024x1024', seed: '7', styles: [], ...(settings ? { settings } : {}), savedAt: 'hier' },
      },
    });
    try {
      page.body.find('studio-more-pill')[0].onclick();
      assert.equal(page.body.find('studio-seed')[0].children[1].value, '7');
      assert.equal(denoiseShown(page.body), null);
      await pasteImage(page.body);
      return [...denoiseShown(page.body), page.body.find('studio-save')[0].dataset.state];
    } finally {
      page.restore();
    }
  };
  assert.deepEqual(await shownWith({ denoise: 0.68 }), ['0,68', true, DENOISE_HELP, 'still']);
  // Saved when the workflow allowed more: within the bounds of today (no longer what is saved).
  assert.deepEqual(await shownWith({ denoise: 0.9 }), ['0,70', true, DENOISE_HELP, 'changed']);
  // Settings saved before the denoise was one of them: its default, and nothing « changed ».
  assert.deepEqual(await shownWith(null), ['0,60', true, DENOISE_HELP, 'still']);
});

test('the settings kept for a model: the length of a sound and the denoise, each checked; nothing else', async () => {
  const { checkPreset } = await import('../lib/studio-presets.mjs');
  assert.deepEqual(checkPreset({ settings: { denoise: 0.65 } }), { settings: { denoise: 0.65 } });
  assert.deepEqual(checkPreset({ settings: { seconds: 12 } }), { settings: { seconds: 12 } });
  assert.deepEqual(checkPreset({ seed: '7', settings: { seconds: 12, denoise: 1, steps: 40, prompt: 'non' } }), {
    seed: '7',
    settings: { seconds: 12, denoise: 1 },
  });
  for (const denoise of [0, -0.2, 1.01, '0.6', null, NaN, Infinity, [0.6]])
    assert.throws(() => checkPreset({ settings: { denoise } }), { status: 400, message: 'Débruitage invalide.' }, String(denoise));
  for (const settings of [{}, { steps: 40 }, { seconds: 0 }, { seconds: 'dix', denoise: 0.6 }, [], 'non', null])
    assert.throws(() => checkPreset({ settings }), { status: 400, message: 'Réglages invalides.' }, JSON.stringify(settings));
  // What was kept before stays as it was: a preset without settings has none.
  assert.deepEqual(checkPreset({ length: 5, seed: '' }), { length: 5, seed: '' });
});

test('the Studio stays the conversation’s whose take it makes: another one shown sees it held, and has it at the end (0.6.81)', async () => {
  // Until 0.6.80 nothing could be opened while it made a take. Since 0.6.81 the page may show another
  // conversation: the Studio keeps the one of its take (its drafts, its screen), says it is held
  // there, and is the other one's once the take is over.
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
  let finish,
    shown = 'c1',
    place = 'p1',
    elsewhere = '';
  const works = [];
  const page = await studioPage(
    { create_image: [image] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'running', progress: 'Génération…' }),
      'tools/job': () =>
        new Promise(resolve => {
          finish = () => resolve({ id: 'j', state: 'error', error: 'rien' });
        }),
    },
    {
      conversation: () => shown,
      extra: {
        onWork: id => works.push(id),
        nameOf: id => (id === 'c1' ? 'Renard dans la neige' : 'Autre'),
        elsewhere: () => elsewhere,
        project: () => place,
      },
    },
  );
  try {
    const { body, studio } = page;
    assert.equal(studio.heldProject(), null);
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    const made = body.find('studio-go')[0].onclick();
    for (let tries = 0; !finish && tries < 120; tries++) await settle();
    // Its work is the page's, in its conversation, from its first instant.
    assert.deepEqual(works, ['c1']);
    assert.equal(studio.heldFor(), 'c1');
    // Another conversation shown: the Studio is held, said so in place of its blocks.
    // (0.6.160) Of another project: the Studio, and the Bobine with it, stay in the project of the work.
    shown = 'c2';
    place = 'p2';
    assert.equal(studio.heldProject(), 'p1');
    studio.conversationChanged();
    const [held] = body.find('studio-away');
    assert.ok(held, 'held by the take of c1');
    assert.equal(held.find('studio-away-kicker')[0].textContent, 'Studio occupé');
    // (Non-breaking spaces inside the guillemets: a line never begins with « » ».)
    assert.equal(held.find('studio-away-text')[0].textContent, 'La génération de « Renard dans la neige » occupe le Studio jusqu’à sa fin.');
    assert.match(held.find('studio-away-hint')[0].textContent, /La miniature, en bas à droite, vous ramène à « Renard dans la neige »\./);
    assert.equal(body.find('studio-go').length, 0, 'nothing of c1 is drawn in c2');
    // Back in c1 meanwhile: as it was, the take in progress under « Générer ensuite » (0.6.466: the form free).
    shown = 'c1';
    studio.conversationChanged();
    assert.equal(body.find('studio-away').length, 0);
    assert.deepEqual(
      [
        body.find('studio-go')[0].disabled,
        body.find('studio-go-label')[0].textContent,
        body.find('studio-stop').length,
      ],
      [false, 'Créer ensuite', 1],
    );
    assert.equal(page.prompt().value, 'un phare');
    // Away again, and the take ends there: the Studio is c2's (its own drafts, empty).
    shown = 'c2';
    studio.conversationChanged();
    finish();
    await made;
    await settle();
    assert.deepEqual(works, ['c1', null]);
    assert.equal(studio.holds(), false);
    assert.equal(studio.heldFor(), null);
    assert.equal(studio.heldProject(), null);
    assert.equal(body.find('studio-away').length, 0);
    assert.equal(page.prompt().value, '');
    // c1 opened again: its drafts as they were left.
    shown = 'c1';
    studio.conversationChanged();
    await settle();
    assert.equal(page.prompt().value, 'un phare');
    // A work goes on in another conversation (the page says it): « Générer » is greyed, why on it,
    // and on the line of the step; « Enrichir le prompt » too.
    elsewhere = 'Génération en cours dans « Autre » : attendez sa fin.';
    studio.render();
    const [go] = body.find('studio-go');
    assert.equal(go.disabled, true);
    assert.equal(go.title, 'Génération en cours dans « Autre » : attendez sa fin.');
    assert.equal(body.find('studio-progress')[0].textContent, 'Génération en cours dans « Autre »');
    assert.equal(body.find('studio-progress')[0].hidden, false);
    assert.equal(body.find('studio-enrich-go')[0].disabled, true);
    elsewhere = '';
    studio.render();
    assert.equal(body.find('studio-go')[0].disabled, false);
    assert.equal(body.find('studio-progress')[0].hidden, true);
    // The work that greys it ends with nothing else drawing the Studio (its own creation drawn last
    // while it still counted, or a turn of Moodix ended in the Chat): the page says it changed, and
    // « Générer » is free again (0.6.86: it said « Moodix répond » until the next drawing).
    elsewhere = 'Moodix répond : attendez la fin de sa réponse.';
    studio.render();
    assert.equal(body.find('studio-go')[0].disabled, true);
    elsewhere = '';
    studio.busyChanged();
    assert.equal(body.find('studio-go')[0].disabled, false);
    assert.equal(body.find('studio-progress')[0].hidden, true);
    // Nothing changed: not drawn again (the page asks at each of its updates).
    const drawn = body.find('studio-go')[0];
    studio.busyChanged();
    assert.equal(body.find('studio-go')[0], drawn);
  } finally {
    page.restore();
  }
});

/** Every element under `root` (its controls too, whatever their class). */
const under = root => [root, ...(root.children ?? []).flatMap(child => (child && typeof child === 'object' ? under(child) : []))];
/** A take of the Chat as the page tells the Studio of it (app.js, chatTake): its request, its step. */
const chatTakeOf = (request, step = {}) => ({ request, running: true, label: '', fraction: null, preview: null, ended: null, ...step });
const still = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
const lighthouse = {
  id: 'r1',
  conversationId: 'c1',
  mediaType: 'video',
  workflowId: 'v',
  workflowName: 'Clip',
  prompt: 'Un phare dans la tempête',
  parameters: { width: 768, height: 448, frames: 121, fps: 24, seed: 7 },
  outputs: [{ originalUrl: '/r1.mp4', thumbUrl: '/r1.jpg', take: 3 }],
};

test('a take asked in the Chat is followed by the Studio of its conversation, with the settings it is made with (0.6.96)', async () => {
  // Chat and Studio are two views of one conversation: during a take asked in the Chat its Studio
  // showed it nowhere (its screen empty, the settings of before, the miniature in its corner).
  const { clip, request } = proposalOf({ prompt: 'Un phare dans la tempête' });
  let take = null;
  const stopped = [];
  const page = await studioPage({ create_image: [still], create_video: [clip] }, {}, { extra: { making: () => take, stopTurn: () => stopped.push(true) } });
  const { body, studio } = page;
  const ai = key => under(body).find(item => item.dataset?.ai === key);
  try {
    // What the user was writing in it, in Image.
    page.prompt().value = 'mon brouillon';
    page.prompt().oninput();
    // Asked, not begun (a card waiting in the Chat): nothing to follow.
    take = chatTakeOf(request, { running: false });
    studio.watch();
    assert.equal(studio.busy(), false);
    // Begun: its screen follows it, in Vidéo, with what it is made with, and how long since its go.
    Object.assign(take, { running: true, label: 'Génération · 3/8', fraction: 0.4, preview: '/media/job-preview/j/3', time: { ms: 12400, running: true } });
    studio.watch();
    assert.equal(studio.busy(), true);
    assert.equal(body.dataset.mode, 'video');
    assert.equal(page.prompt().value, 'Un phare dans la tempête');
    // (0.6.518) The size the line « Résolution » says, its named resolution checked.
    assert.deepEqual([resolutionShown(body).size, resolutionShown(body).named], ['768 × 448', '480p']);
    assert.equal(ai('duration'), body.find('studio-span-time')[0]);
    assert.equal(ai('duration').attributes['aria-valuetext'], '05.04 S');
    assert.equal(ai('seed').value, '7');
    assert.equal(body.find('studio-progress')[0].textContent, 'Génération · 3/8');
    assert.equal(body.find('studio-elapsed')[0]?.textContent, '12 s', 'its time, as its card counts it (0.6.93)');
    // « Générer » waits for its end and says why; « Arrêter » stops it with its turn.
    const [go] = body.find('studio-go');
    assert.equal(go.disabled, true);
    assert.equal(body.find('studio-go-label')[0].textContent, 'En cours…');
    assert.equal(go.title, 'Génération en cours dans cette conversation : attendez sa fin.');
    body.find('studio-stop')[0].onclick();
    assert.deepEqual(stopped, [true]);
    // It does not hold the Studio: the conversation's.
    assert.equal(studio.holds(), false);
    assert.equal(studio.heldFor(), null);
    // Its next step, as it comes (nothing new: nothing drawn again).
    Object.assign(take, { label: 'Génération · 5/8', time: { ms: 75200, running: true } });
    studio.watch();
    studio.render();
    assert.equal(body.find('studio-progress')[0].textContent, 'Génération · 5/8');
    assert.equal(body.find('studio-elapsed')[0]?.textContent, '1 min 15 s');
    const drawn = body.find('studio-go')[0];
    studio.watch();
    assert.equal(body.find('studio-go')[0], drawn);
    // Over while the Studio is not on screen: as it was, then its take with its settings once it comes.
    page.runs.push(lighthouse);
    Object.assign(take, { running: false, ended: { type: 'done', record: lighthouse, message: '' } });
    studio.watch();
    assert.equal(studio.busy(), false);
    assert.equal(body.dataset.mode, 'image');
    assert.equal(page.prompt().value, 'mon brouillon');
    assert.equal(body.find('studio-elapsed').length, 0, 'no count without a take being made');
    await studio.open();
    assert.equal(body.dataset.mode, 'video');
    assert.equal(page.prompt().value, 'Un phare dans la tempête');
    assert.deepEqual(studio.screenTake(), { take: 3, media: 'video' });
    // Its seed drawn again, as for any take (it was not named).
    assert.equal(ai('seed').value, '');
  } finally {
    page.restore();
  }
});

test('the take of the Chat followed with the Studio on screen: another conversation meanwhile, then its take there at once, or why it failed (0.6.96)', async () => {
  const { clip, request } = proposalOf({ prompt: 'Un phare' });
  let take = null,
    shown = 'c1';
  const page = await studioPage(
    { create_image: [still], create_video: [clip] },
    {},
    { conversation: () => shown, extra: { making: () => (shown === 'c1' ? take : null) } },
  );
  const { body, studio } = page;
  globalThis.document.body.dataset = { view: 'studio' };
  try {
    take = chatTakeOf(request, { label: 'Génération · 1/8', fraction: 0.1 });
    studio.watch();
    assert.equal(studio.busy(), true);
    // Another conversation shown: its own Studio (not « Studio occupé »: the take holds it not).
    shown = 'c2';
    studio.conversationChanged();
    await settle();
    assert.equal(studio.busy(), false);
    assert.equal(body.find('studio-away').length, 0);
    assert.equal(page.prompt().value, '');
    // Back in c1: followed again, as it is now.
    Object.assign(take, { label: 'Génération · 5/8', fraction: 0.6 });
    shown = 'c1';
    studio.conversationChanged();
    await settle();
    assert.equal(studio.busy(), true);
    assert.equal(body.find('studio-progress')[0].textContent, 'Génération · 5/8');
    assert.equal(page.prompt().value, 'Un phare');
    // Made under the user's eyes: on the screen at once.
    page.runs.push({ ...lighthouse, prompt: 'Un phare' });
    Object.assign(take, { running: false, ended: { type: 'done', record: lighthouse, message: '' } });
    studio.watch();
    for (let tries = 0; !studio.screenTake() && tries < 40; tries++) await settle();
    assert.deepEqual(studio.screenTake(), { take: 3, media: 'video' });
    assert.equal(studio.busy(), false);
    // The next one fails: why, under its screen, as for a creation of the Studio.
    take = chatTakeOf({ ...request }, { label: 'Génération · 2/8', fraction: 0.2 });
    studio.watch();
    Object.assign(take, { running: false, ended: { type: 'failed', record: null, message: 'La mémoire vidéo a manqué.' } });
    studio.watch();
    assert.equal(studio.busy(), false);
    assert.equal(body.find('studio-error')[0]?.textContent, 'La mémoire vidéo a manqué.');
    // Never over a proposal of Moodix AI waiting in it.
    const answer = studio.propose({ ...request, requestId: 'q3' }, new AbortController().signal);
    await settle();
    take = chatTakeOf({ ...request }, { label: 'Génération · 1/8' });
    studio.watch();
    assert.equal(studio.proposing(), true);
    assert.equal(studio.busy(), false);
    studio.decline();
    assert.equal(await answer, 'deny');
  } finally {
    page.restore();
  }
});

test('followed again with its request, the Studio shows the settings it is made with; its take, its own (0.6.96)', async () => {
  // After a reload, or an image of a series made while the Studio was not on screen: the screen
  // followed it with the settings of the last take (or of the image before it).
  const { clip, request } = proposalOf({ prompt: 'Un phare' });
  const page = await studioPage({ create_video: [clip] });
  const { body, studio } = page;
  const ai = key => under(body).find(item => item.dataset?.ai === key);
  try {
    assert.equal(studio.followAgain(request), true);
    assert.equal(studio.heldFor(), 'c1');
    assert.equal(body.dataset.mode, 'video');
    assert.equal(page.prompt().value, 'Un phare');
    assert.equal(ai('seed').value, '7');
    // Made: the settings of its take, its seed drawn again (it was not named).
    page.runs.push({ ...lighthouse, prompt: 'Un phare' });
    await studio.settled({ record: lighthouse });
    assert.equal(page.prompt().value, 'Un phare');
    assert.equal(ai('seed').value, '');
    assert.deepEqual(studio.screenTake(), { take: 3, media: 'video' });
    // Nothing made: the seed of before back. (Its size shown as it is made, though not one of the list.)
    studio.followAgain({
      ...request,
      resolution: { width: 800, height: 448 },
      plan: { ...request.plan, parameters: { ...request.plan.parameters, width: 800, height: 448, seed: 9 } },
    });
    assert.equal(ai('seed').value, '9');
    // (0.6.518) None of the named resolutions: « ··· » lit, the size said as it is.
    assert.deepEqual([resolutionShown(body).size, resolutionShown(body).named], ['800 × 448', '···']);
    await studio.settled({ error: 'La génération a échoué.' });
    assert.equal(ai('seed').value, '');
  } finally {
    page.restore();
  }
});

/** (0.6.461) The models of the bobine, one by family: LTX 2.5, its workflow « v ». */
const ltxBobine = (roles = { start_image: { count: 1 } }) => [
  { family: 'ltx25', name: 'LTX 2.5', create_video: { id: 'v', name: 'Clip', roles, longest: 10.042 } },
];

test('what is being written in another mode stays when a take is made in the conversation, by the Bobine or by the Chat (0.6.192)', async () => {
  // (Found by the check of 21/11.) The conversation has an image already; the user writes a prompt in Image,
  // without making it. A video is made meanwhile (a take of the Bobine since 0.6.177, a take of the Chat since
  // 0.6.96): the Studio took the settings of the last take of every mode, and the old image came over what
  // was being typed. Only the mode of the take new to it now.
  const photo = { id: 'p1', conversationId: 'c0', mediaType: 'image', prompt: 'Un pêcheur', parameters: {}, outputs: [{ take: 3, originalUrl: '/media/p1', thumbUrl: '/thumb/p1' }] },
    clip = { id: 'v9', conversationId: 'c1', mediaType: 'video', workflowId: 'v', workflowName: 'Clip', prompt: 'Il lève les yeux.', parameters: { frames: 121, fps: 24 }, outputs: [{ take: 9, originalUrl: '/media/v9' }] },
    video = { id: 'v', name: 'Clip', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true },
    image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    older = { id: 'i1', conversationId: 'c1', workflowId: 'i', workflowName: 'Image', prompt: 'Une vieille image', parameters: { width: 1024, height: 1024 }, outputs: [{ take: 1, originalUrl: '/media/i1' }] };
  const draft = page => {
    page.mode('image');
    page.prompt().value = 'mon brouillon';
    page.prompt().oninput();
  };
  // A take of the Bobine.
  const kept = [],
    stored = {
      schemaVersion: 1, id: 'm1', name: 'Film', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
      plans: [{ id: 'a', kind: 'video', todo: { prompt: 'Il lève les yeux.' }, from: 0, to: 5, frame: 'fit', volume: 1, photos: { start: { conversationId: 'c0', runId: 'p1', output: 0 } } }],
      createdAt: '2026-11-20T03:00:00.000Z',
      updatedAt: '2026-11-20T03:00:00.000Z',
    };
  const routes = new Proxy({}, {
    get: (_, route) =>
      typeof route !== 'string'
        ? undefined
        : route === 'tools/action'
          ? body => (body.estimate ? { workflowName: 'LTX 2.5', seconds: 5.042 } : proposalOf({ prompt: body.arguments.prompt }).request)
          : route === 'montages/save'
            ? body => (kept.push(body.montage), { ...body.montage, createdAt: 'a', updatedAt: 'b' })
            : /^montages\/[^/]+\/m1$/.test(route)
              ? () => stored
              : /^montages\/[^/]+$/.test(route)
                ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
                : undefined,
  });
  const runs = [older, photo];
  let page = await studioPage({ create_image: [image], create_video: [video] }, routes, {
    runs,
    // (0.6.461) The models of the bobine, one by family: the panel shows its take with the model of its family.
    video: ltxBobine(),
    run: async () => {
      runs.unshift(clip);
      return { record: clip };
    },
  });
  try {
    const desk = page.studio.bobine().desk();
    await until(() => desk.find('montage-piece').length === 1);
    draft(page);
    // (0.6.600) The take to create chosen on the timeline, set in the panel of creation, made by its « Créer ».
    desk.find('montage-piece')[0].onclick({ detail: 1 });
    assert.deepEqual([page.body.dataset.mode, page.prompt().value], ['video', 'Il lève les yeux.']);
    await page.body.find('studio-go')[0].onclick();
    await until(() => kept.some(montage => !montage.plans[0].todo));
    await until(() => page.body.dataset.mode === 'image');
    // Made, the panel lets it go: Image as it was being written (0.6.177: the Studio showed the take in Vidéo).
    assert.deepEqual([page.body.dataset.mode, page.prompt().value], ['image', 'mon brouillon']);
    page.mode('video');
    page.mode('image');
    assert.equal(page.prompt().value, 'mon brouillon');
  } finally {
    page.restore();
  }
  // A take of the Chat, the Studio not on screen: read when it opens.
  const { clip: chatClip, request } = proposalOf({ prompt: 'Un phare dans la tempête' });
  let take = null;
  const made = { id: 'r1', conversationId: 'c1', mediaType: 'video', workflowId: chatClip.id, workflowName: chatClip.name, prompt: 'Un phare dans la tempête', parameters: { width: 768, height: 448, frames: 121, fps: 24 }, outputs: [{ take: 2, originalUrl: '/media/r1' }] },
    chatRuns = [older];
  page = await studioPage({ create_image: [image], create_video: [chatClip] }, {}, { runs: chatRuns, extra: { making: () => take } });
  try {
    draft(page);
    take = chatTakeOf(request, { running: true });
    page.studio.watch();
    chatRuns.unshift(made);
    Object.assign(take, { running: false, ended: { type: 'done', record: made, message: '' } });
    page.studio.watch();
    await page.studio.open();
    assert.deepEqual([page.body.dataset.mode, page.prompt().value], ['video', 'Un phare dans la tempête']);
    page.mode('image');
    assert.equal(page.prompt().value, 'mon brouillon');
  } finally {
    page.restore();
  }
});

test('followed again before its tools are read (a page just reloaded), the Studio shows the settings of the take once they are (0.6.184)', async () => {
  // (Seen on the card on 21/11: the page reloaded during a take of the Bobine follows its job at once,
  // before the Studio has read its models. It stayed in Image, « En cours · 20 % » under the form of an
  // image, while LTX 2.5 made a video: what 0.6.96 and 0.6.177 had put right for a page that stays.)
  const { clip, request } = proposalOf({ prompt: 'Un phare' });
  const image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
  const page = await studioPage({ create_image: [image], create_video: [clip] }, {}, { open: false });
  const { studio } = page;
  try {
    assert.equal(studio.followAgain(request), true);
    // Its tools read (the Studio opens, or reads ahead as the page does at launch): in Vidéo, its text, its seed.
    await studio.open();
    const ai = key => under(page.body).find(item => item.dataset?.ai === key);
    assert.deepEqual([page.body.dataset.mode, page.prompt().value, ai('seed').value, studio.busy()], ['video', 'Un phare', '7', true]);
    // Made: the settings of its take, as when its request was shown at once.
    page.runs.push({ ...lighthouse, prompt: 'Un phare' });
    await studio.settled({ record: lighthouse });
    assert.deepEqual([page.prompt().value, ai('seed').value, studio.screenTake()], ['Un phare', '', { take: 3, media: 'video' }]);
  } finally {
    page.restore();
  }
  // Read ahead by the page (prefetch), the Studio not on screen: the same, drawn when it comes.
  const ahead = await studioPage({ create_image: [image], create_video: [clip] }, {}, { open: false });
  try {
    ahead.studio.followAgain(request);
    await ahead.studio.prefetch();
    await ahead.studio.open();
    assert.deepEqual([ahead.body.dataset.mode, ahead.prompt().value], ['video', 'Un phare']);
    // Nothing made: the seed of before back, as for a request shown at once.
    const ai = key => under(ahead.body).find(item => item.dataset?.ai === key);
    await ahead.studio.settled({ error: 'La génération a échoué.' });
    assert.equal(ai('seed').value, '');
  } finally {
    ahead.restore();
  }
  // Its tools read, but before the engine was ready: no model of video is offered yet (the first reading of a
  // page). Nothing can be shown then; read again with its model, its settings are.
  const tools = { create_image: [image], create_video: [] };
  const early = await studioPage(tools);
  try {
    early.studio.followAgain(request);
    assert.equal(early.body.dataset.mode, 'image');
    tools.create_video = [clip];
    // (0.6.192) Read ahead by the page once the engine is ready (app.js: invalidate, then prefetch, never open):
    // drawn there. Nothing drew it while the take went on, and the Studio stayed in Image under « En cours ».
    early.studio.invalidate({ tools: true });
    await early.studio.prefetch();
    assert.deepEqual([early.body.dataset.mode, early.prompt().value], ['video', 'Un phare']);
  } finally {
    early.restore();
  }
});

test('drawn again, Réglages and Entrée stay where they were scrolled to; « Plus de réglages », a window, scrolls nothing (0.6.206)', async () => {
  // (0.6.102) Each drawing sent them back to their top, as the Sortie was before (0.6.92): a LoRA
  // switched, a setting changed, « Plus de réglages » opened at the foot of a long column.
  const blocks = new Map();
  let desk = null;
  // The page as it is laid out: each block of the desk on the page now, its scroll its own.
  const querySelector = selector => {
    const now = globalThis.document.getElementById('studio-body')?.children[0] ?? null;
    if (now !== desk) {
      desk = now;
      blocks.clear();
    }
    if (!blocks.has(selector))
      blocks.set(selector, {
        scrollTop: 0,
        scrollLeft: 0,
        into: [],
        scrollIntoView(options) {
          this.into.push(options);
        },
      });
    return blocks.get(selector);
  };
  const image = {
    id: 'w',
    name: 'Image',
    roles: {},
    limits: sizes,
    size: { width: 1024, height: 1024 },
    seeded: true,
    settings: [{ key: 'steps', type: 'integer', min: 1, max: 50, default: 8 }],
  };
  const page = await studioPage({ create_image: [image] }, {}, { querySelector });
  const settings = '#studio-view .studio-block.is-settings > .studio-block-body',
    input = '#studio-view .studio-block.is-input',
    rare = '#studio-view .studio-rare';
  try {
    querySelector(settings).scrollTop = 140;
    querySelector(input).scrollTop = 60;
    page.studio.render();
    assert.notEqual(desk, null);
    assert.deepEqual([querySelector(settings).scrollTop, querySelector(input).scrollTop], [140, 60]);
    // (0.6.206) Opened: a window over the preview, the column is not scrolled to it (under its pill, it was
    // brought into sight, 0.6.102).
    page.body.find('studio-more-pill')[0].onclick();
    assert.equal(page.body.find('studio-rare')[0].hidden, false);
    assert.deepEqual([querySelector(rare).into, querySelector('#studio-view .studio-more-pill').into], [[], []]);
    assert.equal(querySelector(settings).scrollTop, 140);
    // Drawn again open (a setting changed): it stays where the user scrolled, nothing is brought.
    querySelector(settings).scrollTop = 300;
    page.studio.render();
    assert.deepEqual([querySelector(rare).into, querySelector(settings).scrollTop], [[], 300]);
    // Closed: nothing brought either.
    page.body.find('studio-more-pill')[0].onclick();
    assert.deepEqual(querySelector(rare).into, []);
  } finally {
    page.restore();
  }
});

test('a take to create of the bobine is made as a take of the Studio is, which follows it as it does a take of the Chat (0.6.142, 0.6.148, 0.6.177)', async () => {
  // (0.6.148) The Bobine (ex-Montage) is a page of its own beside the Studio, no fourth mode of it; the
  // Studio holds it all the same, because it creates its takes as its own. « Créer 1 prise » makes it at once.
  // (0.6.177, « studio ne suit pas exactement ce que fait bobine […] ça affiche Krea2 dans studio ») The Studio
  // stayed in the mode it was left in, a choice of the time the montage was one of its modes: it now follows
  // the take, in Vidéo with what it is made with, then shows it made, as for a take asked in the Chat.
  // (0.6.600, Studio et Bobine réunis, lot 4) No « À créer » any more: the take to create chosen on the timeline is set
  // in the panel of creation of the page, the bobine on the screen; « Créer » there makes it. Made, the panel lets it
  // go.
  // (The photo is a take of another conversation of the project: named as the Studio names such a take.)
  const photo = { id: 'p1', conversationId: 'c0', mediaType: 'image', prompt: 'Un pêcheur', parameters: {}, outputs: [{ take: 3, originalUrl: '/media/p1', thumbUrl: '/thumb/p1' }] },
    clip = { id: 'v9', conversationId: 'c1', mediaType: 'video', workflowId: 'v', workflowName: 'Clip', prompt: 'Il lève les yeux.', parameters: { frames: 121, fps: 24 }, outputs: [{ take: 9, originalUrl: '/media/v9' }] },
    video = { id: 'v', name: 'Clip', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true },
    image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    // (0.6.461) The models of the bobine: the panel shows its take with the model of its family.
    models = ltxBobine({ start_image: { count: 1 }, end_image: { count: 1 }, reference: { count: 3 } });
  const page = async (outcome, extra = {}) => {
    const runs = [photo],
      kept = [],
      stored = {
        schemaVersion: 1, id: 'm1', name: 'Film', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
        plans: [{ id: 'a', kind: 'video', todo: { prompt: 'Il lève les yeux.' }, from: 0, to: 5, frame: 'fit', volume: 1, photos: { start: { conversationId: 'c0', runId: 'p1', output: 0 } } }],
        // (0.6.181) When it was last kept: a take made since, that no page laid, is laid at its place.
        createdAt: '2026-11-20T03:00:00.000Z',
        updatedAt: '2026-11-20T03:00:00.000Z',
      };
    const routes = new Proxy({}, {
      get: (_, route) =>
        typeof route !== 'string'
          ? undefined
          : route === 'tools/action'
            ? body => (body.estimate ? { workflowName: 'LTX 2.5', seconds: 5.042 } : (asking.push(studio.body.dataset.mode), proposalOf({ prompt: body.arguments.prompt }).request))
            : route === 'tools/execute' && outcome.job
              ? () => outcome.job
            : route === 'montages/save'
              ? body => (kept.push(body.montage), { ...body.montage, createdAt: 'a', updatedAt: 'b' })
              : /^montages\/[^/]+\/m1$/.test(route)
                ? () => stored
                : /^montages\/[^/]+$/.test(route)
                  ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
                  : undefined,
    });
    const seen = [],
      // (0.6.177) The mode the Studio shows as the take is asked to the server.
      asking = [];
    let desk = null;
    const studio = await studioPage({ create_image: [image], create_video: [video] }, routes, {
      runs,
      video: models,
      // (`job`: no run of the page, the Studio asks the server itself and follows its job, as before 0.5.x.)
      run: outcome.job ? undefined : async (proposed, hooks) => {
        // (0.6.176) A run of the test's own: stopped by its signal, as the page's is.
        if (outcome.run) return outcome.run(proposed, hooks);
        // (0.6.182) With how long it has been in the making, as the server counts it.
        hooks.onProgress('Étape 2 sur 8', 0.25, null, { ms: 71800, running: true });
        seen.push({
          mode: studio.body.dataset.mode,
          prompt: studio.prompt().value,
          // (0.6.180) Said to the page: it writes « Bobine · Vidéo : … » in the conversation, for the model.
          bobine: hooks.bobine,
          // (0.6.181) And where its take goes there, for the server to keep with it.
          place: hooks.bobinePlace,
          // (0.6.600) The bobine on the screen, the take « En cours » on its track.
          screen: studio.page.atelier.dataset.screen,
          pieces: desk.find('montage-piece').map(piece => piece.children[0].textContent),
        });
        if (outcome.record) runs.push(outcome.record);
        return outcome;
      },
      extra,
    });
    desk = studio.studio.bobine().desk();
    await until(() => desk.find('montage-piece').length === 1);
    const actions = () => studio.asked.filter(([route]) => route === 'tools/action').map(([, sent]) => sent),
      // (0.6.600) The take to create chosen on the timeline: set in the panel of creation.
      choose = () => desk.find('montage-piece')[0].onclick({ detail: 1 }),
      go = () => studio.body.find('studio-go')[0];
    return { ...studio, desk, kept, seen, asking, actions, runs, choose, go };
  };
  let studio = await page({ record: clip });
  try {
    const { body, page: view, desk, kept, seen, asking, actions, choose, go } = studio;
    // The Studio: (0.6.600) Vidéo · Image · Son · 3D again, in its mode.
    assert.deepEqual(view['studio-kinds'].children.map(tab => tab.dataset.mode), ['video', 'image', 'audio', 'object']);
    assert.equal(body.dataset.mode, 'image');
    // What the user was writing in the Studio, in Image.
    studio.prompt().value = 'mon brouillon';
    studio.prompt().oninput();
    // Chosen on the timeline: in Vidéo, its text, its link at the left of the line of the model, the bobine on the
    // screen.
    choose();
    assert.deepEqual(
      [
        body.dataset.mode,
        studio.prompt().value,
        body.find('studio-reel-link-go')[0].children[0].textContent,
        view.atelier.dataset.screen,
      ],
      ['video', 'Il lève les yeux.', '↳ Début de la bobine', 'reel'],
    );
    // The model of the take, asked once to the server without making anything: in the conversation, as
    // its creation will be, its text left out (it does not choose the model).
    await until(() => actions().length === 1);
    assert.deepEqual(actions(), [
      { conversationId: 'c1', project: actions()[0].project, studio: true, name: 'create_video', estimate: true, size: { width: 1344, height: 768 }, arguments: { prompt: 'Prise.', intention: 'Prise d’une bobine, demandée dans la Bobine.', duration: 5, workflow: 'v', format: '16:9', start_image: { output: 'p1', conversation: 'c0' } } },
    ]);
    assert.deepEqual([desk.find('montage-piece')[0].children[0].textContent, body.find('studio-go-label')[0].textContent], ['', 'Créer']);
    await go().onclick();
    await until(() => kept.some(montage => !montage.plans[0].todo));
    // Asked as the Studio asks a clip: in the conversation, for the project, by the user's own hand, at the size of the film.
    const sent = actions().at(-1);
    assert.deepEqual([sent.conversationId, sent.studio, sent.name, sent.estimate, sent.size], ['c1', true, 'create_video', undefined, { width: 1344, height: 768 }]);
    assert.deepEqual(sent.arguments, { prompt: 'Il lève les yeux.', intention: 'Prise d’une bobine, demandée dans la Bobine.', duration: 5, workflow: 'v', format: '16:9', start_image: { output: 'p1', conversation: 'c0' } });
    // While it is made the bobine says it on the take; the Studio follows it, in Vidéo, with the text it is made with
    // (0.6.177: it showed Image and the draft of an image).
    assert.deepEqual(seen, [{ mode: 'video', prompt: 'Il lève les yeux.', bobine: true, place: { id: 'm1', plan: 'a', from: 0 }, screen: 'reel', pieces: ['En cours'] }]);
    // (In Vidéo from its first instant, before the server has said what it is made with.)
    assert.deepEqual(asking, ['video']);
    // Made: the take to create is the take made, kept as such.
    await until(() => desk.find('montage-piece')[0].children[0].textContent === 'Prise 9');
    assert.deepEqual([kept.at(-1).plans[0].source, kept.at(-1).plans[0].todo], [{ conversationId: 'c1', runId: 'v9', output: 0 }, undefined]);
    // (0.6.600) The panel lets it go: what the user was writing in Image is there again; the take made is at its place
    // on the bobine, on the screen.
    assert.deepEqual([body.dataset.mode, studio.prompt().value, view.atelier.dataset.screen, body.find('studio-reel-link').length], ['image', 'mon brouillon', 'reel', 0]);
  } finally {
    studio.restore();
  }
  // Made by a model the Studio does not list (its settings cannot be taken): on the screen all the same, (0.6.600) a
  // click on it in the Prises.
  studio = await page({ record: { ...clip, id: 'v10', workflowId: 'x', workflowName: 'Autre modèle', outputs: [{ take: 10, originalUrl: '/media/v10', thumbUrl: '/thumb/v10' }] } });
  try {
    const { desk, choose, go } = studio;
    choose();
    await go().onclick();
    await until(() => desk.find('montage-piece')[0].children[0].textContent === 'Prise 10');
    // (0.6.841) Carried from the Prises to the screen of the bobine and dropped there (a click opens it in the window of
    // a take now).
    const carried = priseOf(studio, 'v10');
    carried.ondragstart({ dataTransfer: { setData() {} } });
    desk.find('montage-stage')[0].ondrop({ preventDefault() {} });
    carried.ondragend();
    assert.deepEqual(
      [studio.page.atelier.dataset.screen, studio.studio.screenTake()],
      ['media', { take: 10, media: 'video' }],
    );
    // (0.6.820, his feedback of 05/12) That take on the screen: the space bar reads it there (it read the bobine
    // hidden behind it); the ruler of the bobine pressed brings the bobine back on the screen.
    const shown = screenOf(studio.body.find('studio-frame-result')[0]),
      key = name => desk.onkeydown({ key: name, target: { tagName: 'DIV' }, preventDefault() {} });
    let played = 0;
    Object.assign(shown, { paused: true, play: () => (played++, Promise.resolve()) });
    key(' ');
    assert.deepEqual(
      [played, studio.studio.bobine().state().playing, studio.page.atelier.dataset.screen],
      [1, false, 'media'],
    );
    desk.find('montage-ruler')[0].onpointerdown({ clientX: 10, button: 0, stopPropagation() {} });
    assert.equal(studio.page.atelier.dataset.screen, 'reel');
  } finally {
    studio.restore();
  }
  // Refused by the engine: said (0.6.600) under the prompt of the panel, where the take stays set, « Échec » on its
  // track, in amber; it can be tried again.
  studio = await page({ record: null, error: 'Mémoire vidéo insuffisante.' });
  try {
    const { body, desk, choose, go } = studio;
    choose();
    await go().onclick();
    await until(() => studio.studio.bobine().state().failed.size === 1);
    await settle();
    assert.deepEqual(
      [
        body.find('studio-reel-failed').map(line => line.textContent),
        desk.find('montage-piece').map(piece => [piece.className, piece.children[0].textContent]),
      ],
      [['Échec · Mémoire vidéo insuffisante.'], [['montage-piece is-todo is-failed', 'Échec']]],
    );
    assert.deepEqual([body.find('studio-go-label')[0].textContent, go().disabled, body.dataset.mode], ['Créer', false, 'video']);
  } finally {
    studio.restore();
  }
  // (0.6.176, audit of 21/11) A stop is a stop, wherever it comes from. « Arrêter » of the Studio during a
  // take of the Bobine, or « Interrompre la réponse » of the Chat (the server then says it cancelled): the
  // take was noted « Échec · Génération arrêtée. » (or « annulée »), where the Bobine's own « Arrêter » notes nothing.
  for (const outcome of [
    { run: (proposed, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))), stop: true },
    { record: null, failed: true, error: 'Génération arrêtée.', cancelled: true },
    { job: { id: 'j', state: 'cancelled', error: 'Génération arrêtée.' } },
  ]) {
    studio = await page(outcome);
    try {
      const { body, desk, choose, go } = studio,
        bobine = studio.studio.bobine();
      choose();
      void go().onclick();
      if (outcome.stop) {
        await until(() => body.find('studio-stop').length === 1 && studio.asked.some(([route, sent]) => route === 'tools/action' && !sent.estimate));
        await settle();
        body.find('studio-stop')[0].onclick();
      }
      await until(() => !bobine.state().filling && !bobine.state().making);
      await settle();
      assert.deepEqual(
        [bobine.state().failed.size, body.find('studio-reel-failed').length, desk.find('montage-piece')[0].children[0].textContent, body.find('studio-go-label')[0].textContent],
        [0, 0, '', 'Créer'],
      );
      assert.deepEqual(body.find('studio-error'), []);
    } finally {
      studio.restore();
    }
  }
  // (0.6.175, audit of 21/11) One creation at a time, and said: while a take of the Chat was made, or
  // Moodix answered, « Créer » stayed lit; the Studio refused its click without a word, and the take was
  // noted « Échec · La création n'a pas pu commencer. » (0.6.600) « Créer » of the panel, the take set there.
  const { request } = proposalOf({ prompt: 'Un phare dans la tempête' });
  let take = null,
    elsewhere = '',
    allowed = true;
  studio = await page({ record: clip }, { making: () => take, elsewhere: () => elsewhere, mayBegin: () => allowed });
  try {
    const { notices, actions, choose, go } = studio,
      shown = () => [go().disabled, go().title];
    choose();
    assert.deepEqual(shown(), [false, 'Créer (Ctrl+Entrée)']);
    // A take of the Chat of this conversation, which the Studio follows: « Créer » waits for its end, and says so.
    take = chatTakeOf(request);
    studio.studio.watch();
    studio.studio.busyChanged();
    assert.deepEqual(shown(), [true, 'Génération en cours dans cette conversation : attendez sa fin.']);
    take = null;
    studio.studio.watch();
    studio.studio.busyChanged();
    assert.deepEqual(shown(), [false, 'Créer (Ctrl+Entrée)']);
    // What greys « Créer » for a take of the page greys it for a take of the bobine: Moodix answering in this
    // conversation.
    elsewhere = 'Moodix répond : attendez la fin de sa réponse.';
    studio.studio.busyChanged();
    assert.deepEqual(shown(), [true, elsewhere]);
    elsewhere = '';
    studio.studio.busyChanged();
    assert.deepEqual(shown(), [false, 'Créer (Ctrl+Entrée)']);
    // The user says no to what the creation would cost (a conversation set aside): nothing is made, and
    // nothing has failed; the take is still to create.
    allowed = false;
    const before = actions().length;
    await go().onclick();
    await settle();
    await until(() => !studio.studio.bobine().state().filling);
    assert.deepEqual(
      [
        actions().length,
        studio.studio.bobine().state().failed.size,
        studio.body.find('studio-reel-failed').length,
        go().disabled,
        notices,
      ],
      [before, 0, 0, false, []],
    );
  } finally {
    studio.restore();
  }
  // (0.6.181, audit of 21/11, A5) The page reloaded while a take of the Bobine is made: the server kept
  // where it goes with its job, and the page follows that job again (take-recovery.mjs hands the Studio its
  // proposal). The Bobine says « En cours » on that take as the Studio counts; made, the take is laid at its place. It
  // stayed « à créer », its take in « Prises ».
  studio = await page({ record: clip });
  try {
    const { desk, kept, runs } = studio,
      place = { id: 'm1', plan: 'a', from: 0 },
      said = () => desk.find('montage-piece').map(piece => [piece.className, piece.children[0].textContent]);
    // (The Studio is the page shown, the bobine with it: it tells it when the takes of the project are read again.)
    globalThis.document.body.dataset = { view: 'studio' };
    assert.equal(studio.studio.bobineWorking(), false);
    assert.equal(studio.studio.followAgain({ ...request, bobine: place }), true);
    assert.deepEqual(said(), [['montage-piece is-todo is-making', 'En cours']]);
    // (0.6.192) The Bobine says it on its take: the miniature stays hidden there (app.js syncMiniature), as for
    // a take the Bobine asked itself. It came over the timeline after a reload.
    assert.equal(studio.studio.bobineWorking(), true);
    studio.studio.follow('Étape 4 sur 8', 0.5, null, { ms: 48000, running: true });
    assert.deepEqual(said(), [['montage-piece is-todo is-making', 'En cours']]);
    const made = { ...clip, createdAt: '2026-11-20T03:05:00.000Z', bobine: place };
    runs.push(made);
    await studio.studio.settled({ record: made });
    await until(() => kept.some(montage => !montage.plans[0].todo));
    assert.deepEqual([desk.find('montage-piece')[0].children[0].textContent, kept.at(-1).plans[0].source], ['Prise 9', { conversationId: 'c1', runId: 'v9', output: 0 }]);
  } finally {
    studio.restore();
  }
});

test('the bobine asks each take to its own model by its name, LTX 2.5 unless another was chosen, and names nothing else (0.6.151, 0.6.461)', async () => {
  // (« Oui, LTX 2.5 », 20/11: a take drawn had gone to the model the server prefers.)
  const photo = { id: 'p1', conversationId: 'c0', mediaType: 'image', prompt: 'Un pêcheur', parameters: {}, outputs: [{ take: 3, originalUrl: '/media/p1', thumbUrl: '/thumb/p1' }] },
    image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    clip = { id: 'v', name: 'MiniMax H3 Omni', family: 'minimax_h3', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true },
    ltx = { id: 'l', name: 'LTX 2.5', family: 'ltx25', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true, lengths: { seconds: [0.375, 5.042, 10.042], standard: 5.042 } },
    // (0.6.461, Bobine Pro, B04) The models of the Bobine, one by family (lib/tool-catalog.mjs videoModels): the workflow
    // of each verb, what it takes, the longest it makes at once (0.6.152: a take longer is made in equal parts).
    roles = (start, end, subjects) => ({ start_image: { count: start }, end_image: { count: end }, reference: { count: subjects } }),
    suiteRoles = (end, subjects) => ({ source: { count: 1, required: true }, reference: { count: subjects }, end_image: { count: end } }),
    ltxModel = { family: 'ltx25', name: 'LTX 2.5', sound: true, create_video: { id: 'l', name: 'LTX 2.5', roles: roles(1, 1, 2), longest: 10.042 }, extend_video: { id: 'l', name: 'LTX 2.5', roles: suiteRoles(1, 0), longest: 9.667 } },
    minimax = { family: 'minimax_h3', name: 'MiniMax H3', sound: true, create_video: { id: 'v', name: 'MiniMax H3 Omni', roles: roles(0, 0, 3), longest: 14.375 }, extend_video: { id: 'v', name: 'MiniMax H3 Omni', roles: suiteRoles(0, 3), longest: 13.458 } },
    stored = (model, bare) => ({
      schemaVersion: 1, id: 'm1', name: 'Film', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
      plans: [{ id: 'a', at: 0, kind: 'video', todo: { prompt: 'Il lève les yeux.', ...(model ? { model } : {}) }, from: 0, to: 12, frame: 'fit', volume: 1, ...(bare ? {} : { photos: { start: { conversationId: 'c0', runId: 'p1', output: 0 } } }) }],
    }),
    absent = { ...ltxModel, create_video: { ...ltxModel.create_video, missing: true } };
  // (0.6.600) How many parts the take is made in: « 2 × 06.00 s » in its line of « À créer » before.
  for (const [video, model, named, duration, parts, start, bare = false] of [
    // LTX 2.5 here: twelve seconds in two parts of six, from its image of start.
    [[ltxModel, minimax], undefined, 'l', 6, 2, true],
    // (0.6.464, relecture des lots 5 et 6, n° 1) Not on this computer, and MiniMax H3, here, does not take the image of
    // start: LTX 2.5 named all the same, the only one that makes the take as it is; the server offers its download.
    [[absent, minimax], undefined, 'l', 6, 2, true],
    // Without its image: MiniMax H3, here, makes it as it is; no download is offered for LTX 2.5, which nobody named.
    [[absent, minimax], undefined, 'v', 12, 1, false, true],
    // MiniMax H3 chosen in its card: one part (it makes 14,375 s at once), without the image of start it does not take.
    [[ltxModel, minimax], 'minimax_h3', 'v', 12, 1, false],
    // No list of the models: nothing named, the server chooses; nobody knows what it makes at once, in one part.
    [null, undefined, undefined, 12, 1, true],
  ]) {
    const routes = new Proxy({}, {
      get: (_, route) =>
        typeof route !== 'string'
          ? undefined
          : route === 'tools/action'
            ? () => ({ workflowName: 'LTX 2.5' })
            : /^montages\/[^/]+\/m1$/.test(route)
              ? () => stored(model, bare)
              : /^montages\/[^/]+$/.test(route)
                ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
                : undefined,
    });
    const studio = await studioPage({ create_image: [image], create_video: [clip, ltx] }, routes, { runs: [photo], ...(video ? { video } : {}) });
    try {
      const desk = studio.studio.bobine().desk(),
        bobine = studio.studio.bobine();
      // (0.6.600) The take to create chosen on the timeline, set in the panel of creation: its model asked then.
      await until(() => desk.find('montage-piece').length === 1);
      desk.find('montage-piece')[0].onclick({ detail: 1 });
      await until(() => studio.asked.some(([route]) => route === 'tools/action'));
      const [, sent] = studio.asked.find(([route]) => route === 'tools/action');
      assert.equal(sent.arguments.workflow, named, JSON.stringify([video?.map(item => item.name + (item.create_video?.missing ? ' (absent)' : '')), model, bare]));
      assert.deepEqual(
        [sent.arguments.duration, bobine.element('a').parts, Boolean(sent.arguments.start_image)],
        [duration, parts, start],
      );
    } finally {
      studio.restore();
    }
  }
});

test('the wand of the bobine: the chat model brought back, with what can stop the wait, then asked as the wand of the Studio (0.6.153)', async () => {
  // (Seen in the real page, 20/11: the wait for the chat model was given no signal, and the wand said
  // « Cannot read properties of undefined (reading 'throwIfAborted') ».) (0.6.600, his choice 9 of 04/12) The wand of
  // the bobine is gone: « Améliorer le prompt » of the panel, for the take to create set there, one at a time.
  const photo = { id: 'p1', conversationId: 'c0', mediaType: 'image', prompt: 'Un pêcheur', parameters: {}, outputs: [{ take: 3, originalUrl: '/media/p1', thumbUrl: '/thumb/p1' }] },
    // (Its model takes an image of start, as LTX 2.5: the panel hands it over with the text.)
    video = { id: 'v', name: 'Clip', roles: { start_image: { count: 1, media: ['image'] } }, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true },
    image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    stored = {
      schemaVersion: 1, id: 'm1', name: 'Film', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
      plans: [{ id: 'a', at: 0, kind: 'video', todo: { prompt: 'Il lève les yeux.' }, from: 0, to: 5, frame: 'fit', volume: 1, photos: { start: { conversationId: 'c0', runId: 'p1', output: 0 } } }],
    },
    seen = [];
  const routes = new Proxy({}, {
    get: (_, route) =>
      typeof route !== 'string'
        ? undefined
        : route === 'studio/enrich'
          ? () => ({ prompt: 'Gros plan : il lève lentement les yeux.' })
          : route === 'tools/action'
            ? () => ({ workflowName: 'LTX 2.5' })
            : route === 'montages/save'
              ? body => ({ ...body.montage, createdAt: 'a', updatedAt: 'b' })
              : /^montages\/[^/]+\/m1$/.test(route)
                ? () => stored
                : /^montages\/[^/]+$/.test(route)
                  ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
                  : undefined,
  });
  const studio = await studioPage({ create_image: [image], create_video: [video] }, routes, {
    runs: [photo],
    // (0.6.461) The models of the bobine: the panel shows its take with the model of its family.
    video: ltxBobine(),
    waitForModel: async (api, signal) => void seen.push(typeof signal?.throwIfAborted),
  });
  try {
    const desk = studio.studio.bobine().desk(),
      bobine = studio.studio.bobine();
    await until(() => desk.find('montage-piece').length === 1);
    desk.find('montage-piece')[0].onclick({ detail: 1 });
    await studio.body.find('studio-enrich-go')[0].onclick();
    // Its text in the panel, then on the take of the bobine, a moment after (syncElement).
    await until(() => bobine.element('a')?.prompt === 'Gros plan : il lève lentement les yeux.');
    assert.equal(studio.prompt().value, 'Gros plan : il lève lentement les yeux.');
    assert.equal(bobine.element('a').prompt, 'Gros plan : il lève lentement les yeux.');
    assert.deepEqual(seen, ['function']);
    const [, sent] = studio.asked.find(([route]) => route === 'studio/enrich');
    // (0.6.589) With its start image, named in the conversation shown.
    assert.deepEqual(sent, {
      prompt: 'Il lève les yeux.',
      verb: 'create_video',
      inputs: [{ role: 'start_image', source: { conversation: 'c0', output: 'p1' } }],
      conversationId: 'c1',
    });
  } finally {
    studio.restore();
  }
});

test('a request of the conversation (0.6.710; written in the bobine before): the chat model is brought back, then asked its plan with the bobine as the page has it (0.6.162)', async () => {
  const photo = { id: 'p1', conversationId: 'c0', mediaType: 'image', prompt: 'Un pêcheur', parameters: {}, outputs: [{ take: 3, originalUrl: '/media/p1', thumbUrl: '/thumb/p1' }] },
    video = { id: 'v', name: 'Clip', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true },
    image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    order = [];
  const routes = new Proxy({}, {
    get: (_, route) =>
      typeof route !== 'string'
        ? undefined
        : route === 'montages/arrange'
          ? () => (order.push('arrange'), { arrangement: { say: 'Une prise.', fill: [], add: [{ text: 'Le pêcheur lève les yeux.', seconds: 4, link: 'cut', start: 3, end: null }] }, problems: [] })
          : route === 'tools/action'
            ? () => ({ workflowName: 'LTX 2.5', seconds: 5.042 })
            : route === 'montages/save'
              ? body => ({ ...body.montage, createdAt: 'a', updatedAt: 'b' })
              : /^montages\/[^/]+$/.test(route)
                ? () => ({ montages: [] })
                : undefined,
  });
  const studio = await studioPage({ create_image: [image], create_video: [video] }, routes, { runs: [photo], waitForModel: async () => void order.push('model') });
  const { asked } = studio;
  try {
    const desk = studio.studio.bobine().desk();
    await until(() => desk.find('montage-pick').length === 1);
    // (0.6.710) No field in the fil: asked from the small window of the conversation (app.js, filmHere).
    assert.equal(desk.find('bobine-ask-words').length, 0);
    const outcome = await studio.studio.bobine().arrange('Une prise qui part de la prise 3.');
    // The chat model first (it may have left the card for a creation), then the request, with the
    // project, the conversation open (its takes are of the project even before it is kept) and the bobine.
    assert.deepEqual(order, ['model', 'arrange']);
    const [, sent] = asked.find(([route]) => route === 'montages/arrange');
    assert.deepEqual(Object.keys(sent).sort(), ['conversationId', 'montage', 'previous', 'project', 'request']);
    assert.deepEqual([sent.project, sent.conversationId, sent.request, sent.previous, sent.montage.plans.length, sent.montage.schemaVersion], ['inbox', 'c1', 'Une prise qui part de la prise 3.', [], 0, 1]);
    // Its plan is laid by the page: a take to create that starts on the photo of the project; nothing is made.
    // (0.6.600) Its text is the take's, on the bobine (« À créer » before).
    assert.deepEqual([outcome.count, outcome.say], [1, 'Une prise.']);
    const [laid] = studio.studio.bobine().state().montage.plans;
    assert.deepEqual([laid.todo.prompt, laid.photos?.start?.runId], ['Le pêcheur lève les yeux.', 'p1']);
    assert.equal(asked.filter(([route, body]) => route === 'tools/action' && !body.estimate).length, 0);
  } finally {
    studio.restore();
  }
});

test('the Éclipse of the bobine (0.6.710: no button any more, askAgent): the chat model is brought back, then asked what happens in the take, in the conversation (0.6.146, 0.6.148)', async () => {
  const photo = { id: 'p1', conversationId: 'c0', mediaType: 'image', prompt: 'Un pêcheur', parameters: {}, outputs: [{ take: 3, originalUrl: '/media/p1', thumbUrl: '/thumb/p1' }] },
    video = { id: 'v', name: 'Clip', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true },
    image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    stored = {
      schemaVersion: 1, id: 'm1', name: 'Film', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
      plans: [{ id: 'a', kind: 'video', todo: { prompt: '' }, from: 0, to: 5, frame: 'fit', volume: 1, photos: { start: { conversationId: 'c0', runId: 'p1', output: 0 } } }],
    },
    order = [];
  const routes = new Proxy({}, {
    get: (_, route) =>
      typeof route !== 'string'
        ? undefined
        : route === 'montages/describe'
          ? () => (order.push('describe'), { prompt: 'An old fisherman lifts his eyes towards the sea.' })
          : route === 'tools/action'
            ? () => ({ workflowName: 'LTX 2.5', seconds: 5.042 })
            : route === 'montages/save'
              ? body => ({ ...body.montage, createdAt: 'a', updatedAt: 'b' })
              : /^montages\/[^/]+\/m1$/.test(route)
                ? () => stored
                : /^montages\/[^/]+$/.test(route)
                  ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
                  : undefined,
  });
  const studio = await studioPage({ create_image: [image], create_video: [video] }, routes, { runs: [photo], waitForModel: async () => void order.push('model') });
  const { asked } = studio;
  try {
    // (0.6.600) The Éclipse in the middle of the fil of the bobine (« À créer » before): « Moodix AI écrit les prises
    // sans texte ».
    const desk = studio.studio.bobine().desk(),
      bobine = studio.studio.bobine();
    await until(() => bobine.element('a') !== null && bobine.element('a') !== undefined);
    assert.equal(desk.find('bobine-write').length, 0);
    void bobine.askAgent();
    await until(() => bobine.element('a')?.prompt === 'An old fisherman lifts his eyes towards the sea.');
    // The chat model first (it may have left the card for a creation), then the request, in the
    // conversation: the take of another conversation of the project is named with its own.
    assert.deepEqual(order, ['model', 'describe']);
    const [, sent] = asked.find(([route]) => route === 'montages/describe');
    assert.deepEqual(sent, { verb: 'create_video', seconds: 5, start: { output: 'p1', conversation: 'c0' }, conversationId: 'c1' });
    // Its text is the text of the take; nothing is made.
    assert.equal(asked.filter(([route, body]) => route === 'tools/action' && !body.estimate).length, 0);
    // (0.6.148) A take made or removed elsewhere while the Bobine is shown: the Studio reads the takes
    // of the project again, and the Bobine shows them as they are now.
    assert.equal(desk.find('library-number-text').length, 1);
    // (0.6.600) The bobine is under the Studio now.
    globalThis.document.body.dataset = { view: 'studio' };
    studio.runs.push({ id: 'p2', conversationId: 'c0', mediaType: 'image', prompt: 'La mer', parameters: {}, outputs: [{ take: 4, originalUrl: '/media/p2', thumbUrl: '/thumb/p2' }] });
    studio.studio.invalidate();
    await studio.studio.open();
    await until(() => desk.find('library-number-text').length === 2);
    assert.deepEqual(desk.find('library-number-text').map(tile => tile.textContent), ['3', '4']);
  } finally {
    studio.restore();
  }
});

/** (0.6.773) The bubble of the name of the camera: its name whole, then why (« Fixe. Jamais essayé… »). */
function why(name) {
  const tip = name.dataset.tip ?? '';
  assert.ok(tip.startsWith(name.textContent), 'la bulle dit le nom entier : ' + tip);
  return tip.slice(name.textContent.length).replace(/^. /, '');
}
test('(0.6.257, 0.6.521) the camera before a video: its block under the images, its switch, its ball moved by a hand, sent with « Générer »; greyed under a model that does not take it', async () => {
  // (claude_design/camera-boule-30-11, version 2) The menu of seventeen small balls of 0.6.257 is gone: one ball in
  // the block, the distance on a gauge at its left, « Zoom », « À l’épaule », « Suivi » at its right, « Début » and
  // « Fin » under it, the name of what it makes above; no degree, no sentence; why in the bubble only. What it gives
  // the model is what the menu gave (tests/camera-gesture.mjs): a movement of the list and its speed.
  const image = { count: 1, media: ['image'] },
    shape = {
      limits: sizes,
      size: { width: 768, height: 448 },
      settings: [],
      seeded: true,
      lengths: { seconds: [121 / 24], standard: 121 / 24 },
    },
    // (As the server describes them: `camera` for a new video of LTX 2.5 and of Wan 2.2.)
    ltx = {
      ...shape,
      id: 'l',
      name: 'LTX 2.5',
      family: 'ltx25',
      camera: true,
      roles: { start_image: image, end_image: image, reference: { count: 3, media: ['image'] } },
    },
    wan = { ...shape, id: 'w', name: 'Wan 2.2', family: 'wan22', camera: true, roles: { start_image: image } },
    omni = {
      ...shape,
      id: 'o',
      name: 'MiniMax H3 Omni',
      family: 'minimax_h3',
      roles: { reference: { count: 2, media: ['image'] } },
    },
    // A model that reads the camera itself: its own list, its settings set by `tools/revise` (its piece « Caméra » and
    // its small scenes of 0.6.211 are gone: it has the same ball).
    reads = {
      ...shape,
      id: 'c',
      name: 'Wan 2.2 Caméra',
      family: 'wan22_camera',
      camera: { moves: ['dolly_in', 'pan_left'], speed: true },
      roles: { start_image: image },
    },
    still = { id: 'i', name: 'Krea 2', family: 'krea2', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    // A take made with a camera, as its record keeps it: its prompt as written, the choice and the sentence beside it.
    made = {
      id: 'r1',
      mediaType: 'video',
      workflowId: 'l',
      workflowName: 'LTX 2.5',
      prompt: 'Le phare s’allume.',
      createdAt: '2026-11-22T10:00:00.000Z',
      parameters: {
        width: 768,
        height: 448,
        frames: 121,
        fps: 24,
        seed: 7,
        camera: { move: 'tilt_up', speed: 'fast' },
        camera_prompt: 'The camera quickly tilts up.',
      },
      outputs: [{ take: 4, originalUrl: '/v/4.mp4', thumbUrl: '/t/4.webp' }],
    },
    plain = {
      ...made,
      id: 'r2',
      prompt: 'La mer.',
      parameters: { width: 768, height: 448, frames: 121, fps: 24, seed: 8 },
      outputs: [{ take: 5, originalUrl: '/v/5.mp4', thumbUrl: '/t/5.webp' }],
    };
  // The parts of the block, found again after each drawing.
  // (0.6.564) The block is one line at every size: its whole ball is in the window its small ball opens. `closed`:
  // as it is drawn, without opening it.
  const parts = (body, { closed = false } = {}) => {
    let block = body.find('studio-camera-block')[0];
    const small = block?.find('camera-block-ball')[0];
    if (!closed && small && !small.disabled && !block.find('camera-block-pane')[0]) {
      small.onclick();
      block = body.find('studio-camera-block')[0];
    }
    return {
      block,
      toggle: block?.find('camera-block-switch')[0],
      remove: block?.find('camera-block-remove')[0],
      name: block?.find('camera-block-name')[0],
      why: block?.find('camera-block-why')[0],
      stage: block?.find('camera-block-stage')[0],
      gauge: block?.find('camera-gauge')[0],
      knob: block?.find('camera-gauge-knob')[0],
      ball: block?.find('camera-block-globe')[0],
      globe: block?.find('camera-block-globe')[0]?.find('camera-globe')[0],
      chips: block?.find('camera-block-effects')[0]?.children ?? [],
      ends: block?.find('camera-block-ends')[0]?.children ?? [],
      opener: block?.find('camera-block-ball')[0],
      pane: block?.find('camera-block-pane')[0],
    };
  };
  const words = control => control.children.map(part => part.textContent).join(''),
    pressed = list => list.filter(item => item.attributes['aria-pressed'] === 'true').map(words),
    greyed = list => list.map(item => item.disabled),
    // (0.6.773) Its bubble says its name whole first (cut in the line of the block): what follows is why.
    said = now => [now.name.textContent, now.name.dataset.state, why(now.name)],
    // A hand on the ball: pressed on a part of it (the camera anywhere, `aim` the cross, `line` the line), dragged by
    // (dx, dy) pixels, let go. (No box in this page: a pixel is a unit of the globe, 68 its radius, 30° ≈ 35.6 px.)
    drag = (ball, dx, dy, part) => {
      const target = { closest: () => (part ? { dataset: { part } } : null) };
      ball.onpointerdown({ target, clientX: 100, clientY: 100, pointerId: 1, preventDefault() {} });
      ball.onpointermove({ clientX: 100 + dx / 2, clientY: 100 + dy / 2 });
      ball.onpointermove({ clientX: 100 + dx, clientY: 100 + dy });
      ball.onpointerup();
    },
    press = (control, key, more = {}) => {
      let prevented = false;
      control.onkeydown({ key, ...more, preventDefault: () => (prevented = true) });
      return prevented;
    },
    wheel = (control, deltaY, times = 1) => {
      for (let turn = 0; turn < times; turn++) control.onwheel({ deltaY, preventDefault() {} });
    },
    DEG = (Math.PI * 68) / 180;
  let hang = false;
  const page = await studioPage(
    { create_image: [still], create_video: [ltx, wan, omni, reads] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      // Each made at once (an error), the last one left running.
      'tools/execute': () => (hang ? new Promise(() => {}) : { id: 'j', state: 'error', error: 'rien' }),
    },
    { runs: [] },
  );
  const { body, studio, asked, notices, restore } = page;
  try {
    page.mode('video');
    const add = () => body.find('studio-add')[0],
      menu = () => add().children[2],
      list = () =>
        menu().children.map(item =>
          item.className === 'glass-menu-rule' ? '—' : item.children.map(part => part.textContent).join(' · '),
        ),
      now = () => parts(body),
      sent = () => asked.filter(([route]) => route === 'tools/action').at(-1)[1].arguments,
      generate = async () => {
        page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
        await settle();
        ({ block, toggle, name, stage, gauge, knob, ball, globe, chips, ends } = now());
      };
    // LTX 2.5 (K02): « Ajouter » has no camera; the block is under the plateau, in the column of the images.
    assert.equal(list().filter(line => /Caméra/.test(line)).length, 0, JSON.stringify(list()));
    const column = body.find('studio-inputs')[0];
    assert.deepEqual(column.children.map(block => block.className), [
      'studio-input-block studio-plateau',
      'studio-input-block studio-camera-block is-line',
    ]);
    let { block, toggle, name, stage, gauge, knob, ball, globe, chips, ends } = now();
    assert.deepEqual([block.tag, block.attributes['aria-label'], block.find('camera-block-title')[0].textContent], [
      'section',
      'Caméra',
      'Caméra',
    ]);
    // (0.6.564) One line at every size: its head (the title, the switch), its small ball, the name; the whole ball
    // between its gauge and its chips, « Début » and « Fin », in the window the small ball opens.
    assert.match(block.className, / is-line/);
    assert.deepEqual(block.children.map(part => part.className.split(' ').at(-1)), [
      'camera-block-head',
      'camera-block-ball',
      'camera-block-name',
      'camera-block-pane',
    ]);
    assert.deepEqual(stage.children.map(part => part.className), ['camera-gauge', 'camera-block-globe', 'camera-block-effects']);
    // Nothing of the menu of 0.6.257: no speed, no sentence, no degree.
    for (const gone of ['camera-menu', 'camera-ball', 'camera-block-speeds', 'camera-menu-added'])
      assert.equal(body.find(gone).length, 0, gone);
    // At the start, « Au choix du modèle »: the switch off, the ball dimmed.
    assert.deepEqual(
      [toggle.attributes.role, toggle.attributes['aria-checked'], toggle.attributes['aria-label'], toggle.title],
      ['switch', 'false', 'Caméra choisie', 'Activer : la caméra de la boule revient'],
    );
    assert.deepEqual(said(now()), ['Au choix du modèle', 'model', '']);
    assert.deepEqual([block.className.includes('is-on'), globe.className], [false, 'camera-globe is-dim']);
    // The ball, the gauge and the chips are reached by Tab, and named for a screen reader.
    assert.deepEqual(
      [ball.attributes.role, ball.attributes['aria-roledescription'], ball.tabIndex, ball.dataset.ai, ball.attributes['aria-label']],
      ['slider', 'boule de la caméra', 0, 'camera-move', 'Caméra · Au choix du modèle'],
    );
    assert.deepEqual(
      [gauge.attributes.role, gauge.attributes['aria-orientation'], gauge.attributes['aria-label'], gauge.tabIndex, gauge.dataset.tip],
      ['slider', 'vertical', 'Distance', 0, 'Distance : la molette sur la boule'],
    );
    assert.deepEqual([gauge.attributes['aria-valuenow'], gauge.attributes['aria-valuetext'], knob.style.top], ['1', 'moyen', '50%']);
    assert.deepEqual([chips.map(words), chips.map(chip => chip.dataset.effect), greyed(chips), pressed(chips)], [
      ['Zoom', 'À l’épaule', 'Suivi'],
      ['zoom', 'handheld', 'follow'],
      [false, false, false],
      [],
    ]);
    // « Fin » is what the ball sets; « Début » is the first image, it does not move: why under the pointer, on a press.
    assert.deepEqual([ends.map(words), pressed(ends), ends.map(end => end.dataset.tip ?? '')], [
      ['Début', 'Fin'],
      ['Fin'],
      ['C’est le début de la vidéo : il ne se déplace pas.', ''],
    ]);
    ends[0].onclick();
    assert.equal(notices.at(-1), 'C’est le début de la vidéo : il ne se déplace pas.');
    // The sphere: the subject at its middle (the sign of an image while no image starts the video), the camera at its
    // start and at its end, its aim and the line; no path while nothing moved.
    assert.deepEqual(globe.children.map(part => part.className), [
      'camera-globe-sphere',
      'camera-globe-ring',
      'camera-globe-subject',
      'studio-orbit-trail',
      'camera-globe-line',
      'camera-globe-aim',
      'studio-orbit-mark is-start',
      'studio-orbit-mark is-end',
    ]);
    assert.equal(globe.children[2].children[0].glyph, 'image');
    assert.equal(globe.children[3].hidden, true);
    page.prompt().value = 'Le pêcheur lève les yeux';
    page.prompt().oninput();
    // On: a fixed camera, as the ball is; drawn in place, the screen as it was.
    const frame = body.find('studio-frame')[0];
    toggle.onclick();
    assert.deepEqual([block.className.includes('is-on'), toggle.attributes['aria-checked'], toggle.title, globe.className], [
      true,
      'true',
      'Désactiver : le modèle choisit',
      'camera-globe',
    ]);
    assert.deepEqual([said(now()), ball.attributes['aria-label']], [['Fixe', 'ok', ''], 'Caméra · Fixe']);
    assert.equal(body.find('studio-frame')[0], frame, 'the screen is not drawn again');
    // The camera dragged to the left, around the subject: an orbit, which LTX 2.5 does not do with words. Said by the
    // name greyed, why in its bubble only; the ball dimmed; nothing of it will be sent.
    drag(ball, -30 * DEG, 0);
    assert.deepEqual(said(now()), [
      'Orbite gauche',
      'off',
      'LTX 2.5 ne sait pas tourner autour du sujet : la vidéo partira sans ce mouvement. Wan 2.2 Caméra le sait.',
    ]);
    // (No line of why in the block: « trop de texte ».)
    assert.deepEqual([block.className.includes('is-refused'), globe.className, now().why], [true, 'camera-globe is-dim', undefined]);
    assert.equal(globe.children[3].hidden, false, 'its path drawn');
    assert.equal(body.find('studio-frame')[0], frame, 'the screen is not drawn again for a gesture');
    await generate();
    assert.deepEqual([sent().prompt, 'camera' in sent(), 'camera_speed' in sent()], ['Le pêcheur lève les yeux', false, false]);
    // Brought back by the arrows (5° each), then its aim to the left (Maj): a slow panoramic, the sentence of the menu.
    assert.equal(press(ball, 'ArrowRight'), true);
    for (let step = 0; step < 5; step++) press(ball, 'ArrowRight');
    assert.deepEqual(said(now()), ['Fixe', 'ok', '']);
    press(ball, 'ArrowLeft', { shiftKey: true });
    press(ball, 'ArrowLeft', { shiftKey: true });
    assert.deepEqual([said(now()), ball.attributes['aria-valuetext']], [['Panoramique gauche', 'ok', ''], 'Panoramique gauche']);
    await generate();
    assert.deepEqual([sent().prompt, sent().camera, sent().camera_speed], ['Le pêcheur lève les yeux', 'pan_left', 'slow']);
    assert.equal(page.prompt().value, 'Le pêcheur lève les yeux', 'nothing is written in the prompt of the Studio');
    // The cross dragged further: the same panoramic, faster.
    drag(ball, -50 * DEG, 0, 'aim');
    await generate();
    assert.deepEqual([now().name.textContent, sent().camera, sent().camera_speed], ['Panoramique gauche', 'pan_left', 'fast']);
    // The line dragged up: the camera and its aim carried together, a crane; greyed under LTX 2.5 as the orbit.
    drag(ball, 60 * DEG, 0, 'aim');
    drag(ball, 0, -40 * DEG, 'line');
    assert.deepEqual(said(now()).slice(0, 2), ['Grue montante', 'off']);
    drag(ball, 0, 40 * DEG, 'line');
    assert.deepEqual(said(now()), ['Fixe', 'ok', '']);
    // The wheel on the ball brings the camera nearer: a travelling forwards; the gauge follows it.
    wheel(ball, -100, 6);
    assert.deepEqual([said(now()), gauge.attributes['aria-valuenow'], gauge.attributes['aria-valuetext']], [
      ['Travelling avant', 'ok', ''],
      '0.66',
      'près',
    ]);
    assert.equal(Math.round(parseFloat(knob.style.top)), 20);
    await generate();
    assert.deepEqual([sent().camera, sent().camera_speed], ['dolly_in', 'normal']);
    // « Zoom »: the same distance read as a zoom; pressed again, a travelling.
    chips[0].onclick();
    assert.deepEqual([now().name.textContent, pressed(chips)], ['Zoom avant', ['Zoom']]);
    chips[0].onclick();
    assert.deepEqual([now().name.textContent, pressed(chips)], ['Travelling avant', []]);
    // The gauge by its keys: End as far as it goes, a travelling back, fast.
    assert.equal(press(gauge, 'End'), true);
    assert.deepEqual([now().name.textContent, gauge.attributes['aria-valuenow'], knob.style.top], ['Travelling arrière', '2', '100%']);
    await generate();
    assert.deepEqual([sent().camera, sent().camera_speed], ['dolly_out', 'fast']);
    // Page haut on the ball: nearer by a step.
    press(ball, 'PageUp');
    assert.equal(gauge.attributes['aria-valuenow'], '1.87');
    // « À l’épaule »: one at a time; a movement without speed goes alone.
    chips[1].onclick();
    chips[2].onclick();
    assert.deepEqual([now().name.textContent, pressed(chips)], ['Suivi du sujet', ['Suivi']]);
    chips[1].onclick();
    assert.deepEqual([now().name.textContent, pressed(chips)], ['À l’épaule', ['À l’épaule']]);
    await generate();
    assert.deepEqual([sent().camera, 'camera_speed' in sent()], ['handheld', false]);
    // Off: nothing of it is sent; on again, the ball as it was.
    toggle.onclick();
    assert.deepEqual([said(now()), pressed(chips), globe.className], [['Au choix du modèle', 'model', ''], [], 'camera-globe is-dim']);
    await generate();
    assert.deepEqual(['camera' in sent(), 'camera_speed' in sent()], [false, false]);
    toggle.onclick();
    assert.deepEqual([now().name.textContent, gauge.attributes['aria-valuenow']], ['À l’épaule', '1.87']);
    // Drawn again: the same.
    studio.render();
    assert.deepEqual([now().name.textContent, now().gauge.attributes['aria-valuenow'], pressed(now().chips)], [
      'À l’épaule',
      '1.87',
      ['À l’épaule'],
    ]);
    // An image in Début: it is the subject at the middle of the ball.
    add().children[0].onclick();
    menu().children.find(item => item.children?.[0]?.textContent === 'Image de début').onclick();
    const picker = page.page['studio-view'].children.find(child => child.tag === 'input');
    picker.files = [{ name: 'debut.png', type: 'image/png' }];
    await picker.onchange();
    await settle();
    ({ globe } = now());
    assert.deepEqual([globe.children[2].children[0].tag, globe.children[2].children[0].src], ['img', '/preview/debut.png']);
    // (0.6.466) While it is made: the block stays free, for the next request; what was sent stays as it was.
    hang = true;
    await generate();
    assert.deepEqual([toggle.disabled, ball.title, greyed(chips)], [false, '', [false, false, false]]);
    const before = notices.length;
    chips[1].onclick();
    press(ball, 'ArrowLeft');
    assert.deepEqual([notices.length, now().name.textContent, sent().camera], [before, 'Travelling arrière', 'handheld']);
  } finally {
    restore();
  }

  // Another Studio, nothing being made: what goes with each model, what is kept, a take looked at.
  const next = await studioPage(
    { create_image: [still], create_video: [ltx, wan, omni, reads] },
    {
      'tools/action': () => ({ requestId: 'q', approvalToken: 't', plan: { parameters: {} } }),
      'tools/revise': () => ({ requestId: 'q2', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
    { runs: [made, plain] },
  );
  try {
    const { body, studio, asked, notices } = next;
    next.mode('video');
    const add = () => body.find('studio-add')[0],
      menu = () => add().children[2],
      list = () =>
        menu().children.map(item =>
          item.className === 'glass-menu-rule' ? '—' : item.children.map(part => part.textContent).join(' · '),
        ),
      model = id => {
        const chosen = body.find('studio-model-pick')[0];
        chosen.value = id;
        chosen.onchange();
      },
      now = () => parts(body),
      sent = () => asked.filter(([route]) => route === 'tools/action').at(-1)[1].arguments,
      revised = () => asked.filter(([route]) => route === 'tools/revise').at(-1)?.[1].edits,
      generate = async () => {
        next.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
        await settle();
      },
      write = text => {
        next.prompt().value = text;
        next.prompt().oninput();
      };
    // The Studio opens on the settings of the newest take of its conversation: its camera with them, on the ball (the
    // movement of the menu it was made with, drawn as its gesture), and « Générer » sends it as it was.
    assert.deepEqual([now().toggle.attributes['aria-checked'], said(now()), next.prompt().value], [
      'true',
      ['Panoramique vers le haut', 'ok', ''],
      'Le phare s’allume.',
    ]);
    await generate();
    assert.deepEqual([sent().camera, sent().camera_speed], ['tilt_up', 'fast']);
    // Off: nothing of it is sent; on again, the camera of that take comes back.
    now().toggle.onclick();
    write('Un phare');
    await generate();
    assert.deepEqual(['camera' in sent(), 'camera_speed' in sent()], [false, false]);
    now().toggle.onclick();
    assert.equal(now().name.textContent, 'Panoramique vers le haut');
    // Wan 2.2 takes it too: the same block, the same ball.
    model('w');
    assert.deepEqual([now().block.className.includes('is-off'), now().toggle.attributes['aria-checked'], now().name.textContent], [
      false,
      'true',
      'Panoramique vers le haut',
    ]);
    // Wan 2.2 Caméra: the same ball. What is not in its list greyed: the chips (why in their bubble), the movement
    // (the name greyed, why in its bubble), and nothing of it sent.
    model('c');
    let shown = now();
    assert.deepEqual([shown.ball.attributes.role, greyed(shown.chips), shown.chips.map(chip => chip.dataset.tip)], [
      'slider',
      [true, true, true],
      ['Wan 2.2 Caméra ne le fait pas.', 'Wan 2.2 Caméra ne le fait pas.', 'Wan 2.2 Caméra ne le fait pas.'],
    ]);
    assert.deepEqual(said(shown), ['Panoramique vers le haut', 'off', 'Wan 2.2 Caméra ne fait pas ce mouvement : la vidéo partira sans.']);
    shown.chips[0].onclick();
    assert.deepEqual([notices.at(-1), pressed(now().chips)], ['Wan 2.2 Caméra ne le fait pas.', []]);
    assert.equal(body.find('studio-camera').length, 0, 'no piece « Caméra » of its own any more');
    await generate();
    assert.deepEqual(['camera' in sent(), revised()?.camera], [false, undefined]);
    // Its aim to the left: a panoramic of its list, its two settings as the menu set them.
    for (let step = 0; step < 8; step++) press(shown.ball, 'ArrowDown', { shiftKey: true });
    for (let step = 0; step < 6; step++) press(shown.ball, 'ArrowLeft', { shiftKey: true });
    assert.deepEqual(said(now()), ['Panoramique gauche', 'ok', '']);
    await generate();
    assert.deepEqual([revised().camera, revised().camera_speed, 'camera' in sent()], ['pan_left', 1, false]);
    // A model that does not take it (capture 96): the block kept, greyed, why under its name, its × in place of the
    // switch, no ball; a line under the plateau says it will not go; nothing of it is sent; « Ajouter » says nothing.
    model('o');
    const kept = now();
    assert.deepEqual(
      [kept.block.className.includes('is-off'), kept.toggle ?? null, kept.remove.attributes['aria-label'], kept.remove.title],
      [true, null, 'Retirer la caméra', 'Retirer'],
    );
    assert.deepEqual([kept.why.textContent, kept.why.hidden, kept.name.textContent, kept.ball ?? null], [
      'Caméra gardée : MiniMax H3 Omni ne la prend pas.',
      false,
      'Panoramique gauche',
      null,
    ]);
    assert.deepEqual(body.find('studio-plateau-note').map(line => line.children[1].textContent), [
      'La caméra ne partira pas avec MiniMax H3 Omni.',
    ]);
    assert.deepEqual([body.find('studio-camera').length, body.find('studio-kept').length], [0, 0]);
    assert.equal(list().filter(line => /Caméra/.test(line)).length, 0, JSON.stringify(list()));
    await generate();
    assert.deepEqual(['camera' in sent(), 'camera_speed' in sent()], [false, false]);
    // Back with LTX 2.5: the block as it was.
    model('l');
    assert.deepEqual([now().block.className.includes('is-off'), now().name.textContent], [false, 'Panoramique gauche']);
    // Kept, its × takes it away, and the line with it; back under LTX 2.5 off, its switch brings the ball back.
    model('o');
    now().remove.onclick();
    assert.deepEqual([body.find('studio-camera-block').length, body.find('studio-plateau-note').length], [0, 0]);
    model('l');
    assert.deepEqual([now().toggle.attributes['aria-checked'], now().name.textContent], ['false', 'Au choix du modèle']);
    now().toggle.onclick();
    assert.equal(now().name.textContent, 'Panoramique gauche');
    // Image: no model of images here takes a camera (Krea 2 without `camera`), so no block.
    next.mode('image');
    assert.deepEqual([body.find('studio-camera-block').length, body.find('studio-camera').length], [0, 0]);

    // A take made with a camera, looked at (« Afficher dans le Studio »): its prompt as it was written, its camera
    // back on the ball; one made without: the block off.
    studio.show(made);
    assert.deepEqual([body.dataset.mode, next.prompt().value, now().name.textContent], ['video', 'Le phare s’allume.', 'Panoramique vers le haut']);
    studio.show(plain);
    assert.deepEqual([next.prompt().value, now().toggle.attributes['aria-checked'], now().name.textContent], [
      'La mer.',
      'false',
      'Au choix du modèle',
    ]);
    // (0.6.212) One made with a movement the words do not hold since then: its prompt, the block off, none sent.
    studio.show({
      ...made,
      id: 'r3',
      parameters: { ...made.parameters, camera: { move: 'orbit_left', speed: 'slow' }, camera_prompt: 'The camera orbits.' },
    });
    assert.deepEqual([next.prompt().value, now().toggle.attributes['aria-checked']], ['Le phare s’allume.', 'false']);
    await generate();
    assert.deepEqual([sent().prompt, 'camera' in sent(), 'camera_speed' in sent()], ['Le phare s’allume.', false, false]);
    // (0.6.262) A piece kept for another model (the end image of LTX 2.5, under Wan 2.2): its line under the plateau,
    // and the block on one line, so that the column does not scroll: a small ball, which opens the whole one in its
    // window beside the block (Échap closes it). Kept itself, under MiniMax H3 Omni, the block is its one line.
    model('l');
    now().toggle.onclick();
    add().children[0].onclick();
    menu().children.find(item => item.children?.[0]?.textContent === 'Image de fin').onclick();
    const picker = next.page['studio-view'].children.find(child => child.tag === 'input');
    picker.files = [{ name: 'fin.png', type: 'image/png' }];
    await picker.onchange();
    await settle();
    const form = () => [
      now().block.className.includes('is-line'),
      now().block.className.includes('is-off'),
      body.find('studio-plateau-note').map(line => line.children[1].textContent),
    ];
    // (0.6.564) On one line already, as at every size.
    assert.deepEqual(form(), [true, false, []]);
    model('w');
    assert.deepEqual(form(), [true, false, ['L’image de fin ne partira pas avec Wan 2.2.']]);
    // Its window closed again (a click on the small ball), as it is before a click.
    if (parts(body, { closed: true }).pane) parts(body, { closed: true }).opener.onclick();
    studio.render();
    shown = parts(body, { closed: true });
    assert.deepEqual(
      [shown.opener.attributes['aria-haspopup'], shown.opener.attributes['aria-expanded'], shown.opener.attributes['aria-label'], shown.stage ?? null],
      ['dialog', 'false', 'Caméra · Panoramique gauche', null],
    );
    assert.equal(shown.opener.find('camera-globe')[0].className, 'camera-globe is-mini');
    shown.opener.onclick();
    shown = now();
    assert.deepEqual([shown.pane.attributes.role, shown.pane.attributes['aria-label'], shown.opener.attributes['aria-expanded']], [
      'dialog',
      'Caméra',
      'true',
    ]);
    // Its name above the ball, whole (cut in the line of the block), then the ball, « Début » and « Fin ».
    assert.deepEqual(shown.pane.children.map(part => part.className.split(' ').at(-1)), [
      'camera-block-pane-name',
      'camera-block-stage',
      'camera-block-ends',
    ]);
    assert.equal(shown.pane.children[0].textContent, 'Panoramique gauche');
    // The ball of the window is the one of the block: a gesture there names it in the block and above itself.
    press(shown.ball, 'ArrowRight', { shiftKey: true });
    press(shown.ball, 'ArrowRight', { shiftKey: true });
    assert.equal(now().name.textContent, 'Panoramique gauche');
    for (let step = 0; step < 8; step++) press(shown.ball, 'ArrowRight', { shiftKey: true });
    assert.deepEqual([now().name.textContent, shown.opener.attributes['aria-label'], shown.pane.children[0].textContent], [
      'Panoramique droit',
      'Caméra · Panoramique droit',
      'Panoramique droit',
    ]);
    shown.pane.onkeydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
    studio.render();
    const closed = parts(body, { closed: true });
    assert.deepEqual([closed.pane ?? null, closed.opener.attributes['aria-expanded']], [null, 'false']);
    model('o');
    assert.deepEqual(form(), [false, true, ['L’image de fin et la caméra ne partiront pas avec MiniMax H3 Omni.']]);
  } finally {
    next.restore();
  }
});

test('(0.6.211) the styles of the camera: its case with a full line, its window with its small scenes and the sentence added', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n'),
    rule = selector => {
      const at = css.indexOf('\n' + selector + ' {');
      assert.ok(at >= 0, selector);
      return css.slice(at, css.indexOf('}', at));
    };
  assert.match(rule('#studio-view .studio-camera .studio-slot.is-filled .studio-slot-pick'), /border: 1px solid rgba\(238, 232, 222, 0\.24\);/);
  // (0.6.215) Its window: wide for six small scenes a row, whole (it never scrolls); the name under a scene and
  // « pas fiable » are read: 12 px.
  assert.match(rule('#studio-view .studio-camera-window'), /width: 566px;\s+max-width: none;\s+max-height: none;\s+overflow: visible;/);
  assert.match(rule('.studio-camera-groups'), /grid-template-columns: repeat\(6, 82px\);/);
  for (const size of [2, 3, 4]) assert.match(rule(`.studio-camera-group[data-size='${size}']`), new RegExp(`grid-column: span ${size};`));
  assert.match(rule('#studio-view .studio-camera-move'), /width: 82px;[\s\S]*font: 400 12px\/1\.2 var\(--font-ui\);/);
  assert.match(rule('.studio-camera-move-note'), /font: 400 12px\/1 var\(--font-ui\);/);
  assert.match(rule('.studio-camera-move.is-off .camera-scene'), /opacity: 0\.42;/);
  assert.match(rule('.studio-camera-move.is-chosen .camera-scene'), /outline: 1\.5px solid var\(--text-1\);/);
  assert.match(rule("#studio-view .studio-camera-speed[aria-pressed='true']"), /color: var\(--text-1\);/);
  // The scenes: still, then played under the pointer, under the focus, and in a loop for the one chosen; at the
  // speed chosen in the window.
  assert.match(rule('.camera-scene'), /width: 82px;\s+height: 46px;\s+overflow: hidden;/);
  assert.match(rule('.camera-scene-world,\n.camera-scene-zoom,\n.camera-scene-subject'), /animation-duration: var\(--camera-time, 2\.6s\);[\s\S]*animation-iteration-count: infinite;\s+animation-play-state: paused;/);
  assert.match(rule('.studio-camera-move:is(:hover, :focus-visible, .is-chosen) :is(.camera-scene-world, .camera-scene-zoom, .camera-scene-subject)'), /animation-play-state: running;/);
  assert.match(rule(".studio-camera-window[data-speed='slow']"), /--camera-time: 4\.2s;/);
  assert.match(rule(".studio-camera-window[data-speed='fast']"), /--camera-time: 1\.5s;/);
  // Every movement of the list has a scene that moves: an animation of its own, which exists.
  const { CAMERA_MOVES } = await import('../public/camera.mjs');
  const names = new Set();
  for (const move of CAMERA_MOVES) {
    const moved = [...css.matchAll(new RegExp(`\\n\\.camera-scene\\[data-move='${move.id}'\\] \\.camera-scene-(?:world|zoom|subject) \\{([^}]*)\\}`, 'g'))];
    assert.ok(moved.length >= 1, move.id);
    const name = moved[0][1].match(/animation-name: ([a-z-]+);/)?.[1];
    assert.ok(name && css.includes(`\n@keyframes ${name} {`), `${move.id} : ${name}`);
    names.add(name);
  }
  assert.equal(names.size, CAMERA_MOVES.length, 'one animation each');
  // What each shows: an orbit turns the world about the subject, a zoom grows the picture as one, a travelling
  // brings the camera nearer, a panoramic turns it where it stands.
  const frames = name => css.slice(css.indexOf(`\n@keyframes ${name} {`), css.indexOf('\n}\n', css.indexOf(`\n@keyframes ${name} {`)));
  assert.match(frames('camera-orbit-left'), /translate3d\(0px, 8px, -30px\) rotateY\(-8deg\);[\s\S]*translate3d\(0px, 8px, -30px\) rotateY\(58deg\);/);
  assert.match(frames('camera-zoom-in'), /transform: scale\(1\);[\s\S]*transform: scale\(1\.55\);/);
  assert.match(frames('camera-dolly-in'), /translate3d\(0px, 8px, -34px\) rotateY\(0deg\);[\s\S]*translate3d\(0px, 8px, -2px\) rotateY\(0deg\);/);
  assert.match(frames('camera-pan-left'), /rotateY\(6deg\) translateZ\(-90px\)[\s\S]*rotateY\(-9deg\) translateZ\(-90px\)/);
  // Stopped for who asks for less motion.
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n  \.camera-scene-world,\n  \.camera-scene-zoom,\n  \.camera-scene-subject \{\n    animation: none;/);  // What is added to the prompt is read: 13 px, never under 12.
  assert.match(rule('.studio-camera-added'), /font: 400 12px\/1\.4 var\(--font-ui\);/);
  assert.match(rule('.studio-camera-sentence'), /font: 400 13px\/1\.45 var\(--font-ui\);/);
  // Its sign is one of the page's.
  assert.match(await readFile(new URL('../public/index.html', import.meta.url), 'utf8'), /<symbol id="i-camera" viewBox="0 0 24 24">/);
});

test('(0.6.211, 0.6.257, 0.6.521) the camera is for a new video made by hand: no block in a continuation, none under a proposal of Moodix AI; it is back after them', async () => {
  // A continuation starts from its clip alone, and a proposal has the pieces Moodix AI chose: the camera the user
  // had set is neither shown nor sent there, and waits for the next video made by hand. (0.6.257: its block, on.)
  const { tools, runs } = continuing();
  // (Its two tools with the camera, to see that the Studio itself leaves it out of a continuation: the server
  // gives it to a new video only.)
  for (const tool of [...tools.create_video, ...tools.extend_video]) tool.camera = true;
  let page = await studioPage(
    tools,
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    { runs },
  );
  const block = body => body.find('studio-camera-block')[0],
    film = body => block(body).find('camera-block-switch')[0].onclick(),
    // (0.6.521) A panoramic to the left, by the keys on the ball (its aim).
    opened = body => {
      const found = body.find('studio-camera-block')[0],
        small = found?.find('camera-block-ball')[0];
      if (small && !small.disabled && !found.find('camera-block-pane')[0]) small.onclick();
      return body.find('studio-camera-block')[0];
    },
    pan = body => {
      const ball = opened(body).find('camera-block-globe')[0];
      for (let step = 0; step < 6; step++) ball.onkeydown({ key: 'ArrowLeft', shiftKey: true, preventDefault() {} });
    },
    named = body => block(body).find('camera-block-name')[0].textContent;
  try {
    const { body, asked } = page,
      sent = () => asked.filter(([route]) => route === 'tools/action').at(-1)[1],
      generate = async () => {
        page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
        await settle();
      };
    page.mode('video');
    film(body);
    pan(body);
    assert.equal(named(body), 'Panoramique gauche');
    // « Prolonger »: its clip, no camera; nothing of it is sent.
    prolonger(page).onclick();
    assert.deepEqual([prolonged(body).length, body.find('studio-camera-block').length, body.find('studio-plateau-note').length], [
      1, 0, 0,
    ]);
    page.prompt().value = 'Il se lève.';
    page.prompt().oninput();
    await generate();
    assert.deepEqual([sent().name, 'camera' in sent().arguments, 'camera_speed' in sent().arguments], ['extend_video', false, false]);
    // The continuation left: the camera is in its block again, as it was set, and goes with a new video.
    prolongWindow(body).way('Retirer').onclick();
    assert.deepEqual([prolonged(body).length, named(body)], [0, 'Panoramique gauche']);
    await generate();
    assert.deepEqual([sent().name, sent().arguments.camera, sent().arguments.camera_speed], ['create_video', 'pan_left', 'normal']);
  } finally {
    page.restore();
  }
  // Under a proposal of Moodix AI: no camera of the user among its pieces; refused, the camera is back.
  const { clip, request } = proposalOf();
  page = await studioPage({ create_video: [{ ...clip, camera: true }] }, {});
  try {
    page.mode('video');
    film(page.body);
    assert.equal(block(page.body).find('camera-block-switch')[0].attributes['aria-checked'], 'true');
    const answer = page.studio.propose(request, new AbortController().signal);
    await settle();
    assert.deepEqual([page.studio.proposing(), page.body.find('studio-camera-block').length, page.body.find('studio-plateau-note').length], [
      true, 0, 0,
    ]);
    page.studio.decline();
    assert.equal(await answer, 'deny');
    assert.equal(block(page.body).find('camera-block-switch')[0].attributes['aria-checked'], 'true');
  } finally {
    page.restore();
  }
});

test('(0.6.521) the camera of an image: the same ball, its one pose, its angle named and amber (never tried), sent as the angle of the list', async () => {
  // (claude_design/camera-boule-30-11, version 2, v2-3 and v2-4) Krea 2 and MOSS Image make an image from where the
  // camera stands (`angle`, its pose at « Début »); Qwen-Image-Edit shows its image from another angle (`turn`, the
  // image at the front, the new angle at « Fin »). No aim, no chip (« Pour une vidéo seulement. »), no movement.
  const square = { limits: sizes, size: { width: 1024, height: 1024 }, settings: [] },
    image = { count: 1, media: ['image'] },
    krea = { ...square, id: 'k', name: 'Krea 2', family: 'krea2', camera: 'angle', roles: {} },
    qwen = { ...square, id: 'q', name: 'Qwen-Image-Edit', family: 'qwen_image_edit', camera: 'turn', roles: { source: image } },
    plain = { ...square, id: 'z', name: 'Z-Image', family: 'zimage', roles: {} },
    still = { ...square, id: 'v', name: 'LTX 2.5', family: 'ltx25', camera: true, roles: { start_image: image } };
  const page = await studioPage(
    { create_image: [krea, qwen, plain], create_video: [still] },
    { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    { runs: [] },
  );
  const { body, asked, notices, restore } = page;
  try {
    page.mode('image');
    const block = () => body.find('studio-camera-block')[0],
      opened = () => {
      const found = body.find('studio-camera-block')[0],
        small = found?.find('camera-block-ball')[0];
      if (small && !small.disabled && !found.find('camera-block-pane')[0]) small.onclick();
      return body.find('studio-camera-block')[0];
    },
      ball = () => opened().find('camera-block-globe')[0],
      name = () => block().find('camera-block-name')[0],
      said = () => [name().textContent, name().dataset.state, why(name())],
      chips = () => opened().find('camera-block-effects')[0].children,
      ends = () => opened().find('camera-block-ends')[0].children,
      globe = () => ball().find('camera-globe')[0],
      model = id => {
        const chosen = body.find('studio-model-pick')[0];
        chosen.value = id;
        chosen.onchange();
      },
      keys = (key, times, more = {}) => {
        for (let step = 0; step < times; step++) ball().onkeydown({ key, ...more, preventDefault() {} });
      },
      drag = (dx, dy) => {
        ball().onpointerdown({ target: { closest: () => null }, clientX: 0, clientY: 0, preventDefault() {} });
        ball().onpointermove({ clientX: dx, clientY: dy });
        ball().onpointerup();
      },
      sent = () => asked.filter(([route]) => route === 'tools/action').at(-1)[1].arguments,
      generate = async () => {
        page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
        await settle();
      },
      DEG = (Math.PI * 68) / 180;
    page.prompt().value = 'Un phare dans la brume';
    page.prompt().oninput();
    model('k');
    block().find('camera-block-switch')[0].onclick();
    // As it is made without the ball: « Face », nothing to say, nothing sent.
    assert.deepEqual(said(), ['Face', 'ok', '']);
    assert.deepEqual([chips().map(chip => chip.disabled), chips().map(chip => chip.dataset.tip)], [
      [true, true, true],
      ['Pour une vidéo seulement.', 'Pour une vidéo seulement.', 'Pour une vidéo seulement.'],
    ]);
    // One pose, at « Début »: « Fin » greyed with why; no aim, no line, no path, no end on the sphere.
    assert.deepEqual(
      [ends().map(end => end.attributes['aria-pressed']), ends()[1].disabled, ends()[1].dataset.tip],
      [['true', 'false'], true, 'Une image ne bouge pas.'],
    );
    assert.deepEqual([globe().find('camera-globe-aim').length, globe().find('camera-globe-line').length], [0, 0]);
    assert.deepEqual([globe().find('is-end')[0].hidden, globe().find('studio-orbit-trail')[0].hidden], [true, true]);
    ends()[1].onclick();
    assert.equal(notices.at(-1), 'Une image ne bouge pas.');
    await generate();
    assert.deepEqual([sent().prompt, 'camera' in sent()], ['Un phare dans la brume', false]);
    // The camera dragged to the right of the subject, raised, taken back: its angle, amber, why in its bubble.
    drag(45 * DEG, 0);
    assert.deepEqual(said(), ['3/4 droit', 'warn', 'Jamais essayé avec Krea 2.']);
    assert.equal(block().className.includes('is-warn'), true);
    keys('ArrowUp', 6);
    // (Maj on an image turns the camera as the arrows alone: it has no aim.)
    keys('ArrowRight', 1, { shiftKey: true });
    keys('ArrowLeft', 1);
    for (let turn = 0; turn < 5; turn++) ball().onwheel({ deltaY: 100, preventDefault() {} });
    assert.deepEqual(said(), ['3/4 droit, plongée, plan large', 'warn', 'Jamais essayé avec Krea 2.']);
    await generate();
    assert.deepEqual([sent().prompt, sent().camera, 'camera_speed' in sent()], ['Un phare dans la brume', 'angle:front_right:elevated:wide', false]);
    // Qwen-Image-Edit: the same angle, now the one to show its image from; « Début » is the image, « Fin » the angle.
    model('q');
    assert.deepEqual(said(), ['3/4 droit, plongée, plan large', 'warn', 'Jamais essayé avec Qwen-Image-Edit.']);
    assert.deepEqual([ends().map(end => end.attributes['aria-pressed']), ends()[0].disabled, ends()[0].dataset.tip], [
      ['false', 'true'],
      false,
      'C’est l’image à modifier, vue de face.',
    ]);
    assert.equal(globe().find('is-end')[0].hidden, false);
    await generate();
    assert.equal(sent().camera, 'turn:front_right:elevated:wide');
    // Back to the front, at its distance: nothing to say to the model.
    drag(-45 * DEG, 30 * DEG);
    for (let turn = 0; turn < 5; turn++) ball().onwheel({ deltaY: -100, preventDefault() {} });
    assert.deepEqual(said(), ['Face', 'ok', '']);
    await generate();
    assert.equal('camera' in sent(), false);
    // Under a model of images that takes no camera: kept, greyed, its line under the plateau; nothing of it sent.
    keys('ArrowLeft', 18);
    assert.equal(name().textContent, 'Profil gauche');
    model('z');
    assert.deepEqual([block().className.includes('is-off'), name().textContent, ball() ?? null], [true, 'Profil gauche', null]);
    assert.deepEqual(body.find('studio-plateau-note').map(line => line.children[1].textContent), ['La caméra ne partira pas avec Z-Image.']);
    await generate();
    assert.equal('camera' in sent(), false);
    // The camera of a video is its own: under LTX 2.5, off.
    page.mode('video');
    assert.deepEqual([block().find('camera-block-switch')[0].attributes['aria-checked'], name().textContent], ['false', 'Au choix du modèle']);
  } finally {
    restore();
  }
});

test('(0.6.240) « Changer la caméra » d’une vidéo faite : son bouton sur un clip, le clip et sa caméra sur le plateau, l’outil, ce qui est envoyé', async () => {
  // (Maquette du 22/11, claude_design/maquettes-camera) A clip filmed again from a camera placed by hand, by a
  // model made for it (verb refilm_video): one pose held, or two, the camera going from the first to the second.
  const { tools, runs } = continuing(),
    routes = { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    // What the server says its model holds: how far its bars go, its two zones (ellipses), how near the camera of
    // the clip nothing is made.
    bounds = {
      azimuth: { min: -90, max: 90 },
      elevation: { min: -35, max: 45 },
      distance: { min: 0.5, max: 2 },
      zones: { safe: { azimuth: 45, up: 30, down: 20 }, maybe: { azimuth: 90, up: 45, down: 35 } },
      near: 5,
    },
    // (0.6.600) In the menu of its take in the Prises (the second round button of its tile in the Sortie before).
    second = page => [cameraOf(page)].filter(Boolean);
  // Without a model that films a video again: no button of it on a clip.
  let page = await studioPage(tools, routes, { runs });
  try {
    page.mode('video');
    assert.equal(second(page).length, 0);
  } finally {
    page.restore();
  }
  // With one that lacks its files: the button greyed, with why (in its bubble); pressed, it changes nothing.
  const film = { id: 'r', name: 'LTX 2.5', verb: 'refilm_video', family: 'ltx25', roles: { source: { count: 1, media: ['video'], required: true } }, settings: [], refilm: bounds };
  page = await studioPage({ ...tools, refilm_video: [{ ...film, unavailable: 'Fichier absent : crossview-warp.safetensors.' }] }, routes, { runs });
  try {
    page.mode('video');
    const [held] = second(page);
    assert.deepEqual(
      [held.className, held.attributes['aria-disabled'], held.dataset.tip],
      [
        'glass-menu-item is-off',
        'true',
        'Changer la caméra : la même scène, vue d’un autre angle\nFichier absent : crossview-warp.safetensors.',
      ],
    );
    held.onclick();
    assert.equal(page.body.find('studio-refilm').length, 0);
  } finally {
    page.restore();
  }

  page = await studioPage({ ...tools, refilm_video: [film] }, routes, { runs });
  try {
    const { body, asked } = page,
      sent = () => asked.filter(([route]) => route === 'tools/action').at(-1)[1],
      generate = async () => {
        page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
        await settle();
      },
      pick = () => body.find('studio-orbit')[0].find('studio-slot-pick')[0],
      // (Its window closes with each creation: opened again from its case when it is not there.)
      pane = () => body.find('studio-orbit-window')[0] ?? (pick().onclick(), body.find('studio-orbit-window')[0]),
      modes = () => pane().find('studio-orbit-modes')[0].children,
      ends = () => pane().find('studio-orbit-ends')[0],
      bar = name => pane().find('studio-orbit-bar').find(line => line.children[0].textContent === name).children[1],
      told = () => [pane().find('studio-window-said')[0].textContent, pane().find('studio-window-said')[0].dataset.zone],
      mark = name => pane().find('studio-orbit-mark').find(item => item.className.includes('is-' + name)),
      guide = () => body.find('studio-guide')[0],
      world = () => guide().find('studio-guide-world')[0],
      warn = () => guide().find('studio-guide-warn')[0],
      go = () => body.find('studio-go')[0];
    page.mode('video');
    // On an image, (0.6.600) the « Changer la caméra » of an image (Qwen Image Edit), greyed here without it.
    assert.equal(
      cameraOf(page, 'fox').dataset.tip,
      'Aucun modèle ne sait changer l’angle d’une image ici : il faut Qwen Image Edit.',
    );
    // Its entry in the menu of the clip, beside « Prolonger »: its name, its words under the pointer.
    assert.deepEqual(takeMenuOf(page, 'film').words().slice(0, 2), ['Prolonger', 'Changer la caméra']);
    const [button] = second(page);
    assert.deepEqual([button.className, button.dataset.tip], ['glass-menu-item', 'Changer la caméra : la même scène, vue d’un autre angle']);
    button.onclick();
    // Its tool open at once: it is what the action is for.
    assert.equal(body.find('studio-orbit-window').length, 1);
    // The plateau: the clip « À refilmer », then its camera; no line of time, no other case.
    const [row] = body.find('studio-refilm');
    assert.deepEqual([row.className, row.attributes['aria-label'], row.children.map(piece => piece.find('studio-piece-word')[0].textContent)], [
      'studio-plateau-row studio-frames studio-refilm', 'Vidéo à refilmer et caméra', ['À refilmer', 'Caméra'],
    ]);
    const clip = body.find('studio-prolong')[0];
    assert.match(clip.find('studio-slot-pick')[0].title, /^À refilmer · /);
    assert.deepEqual([clip.find('studio-slot-badge')[0].children[0].glyph, clip.find('studio-slot-remove')[0].attributes['aria-label']], ['camera', 'Retirer la vidéo à refilmer']);
    assert.deepEqual([body.find('studio-span').length, body.find('studio-add').length], [0, 0]);
    // The tool, open at once: one pose held, a little to the right and above; its three bars within what the
    // model holds; on the sphere, that camera alone.
    assert.deepEqual([pane().className, pane().attributes.role, pane().attributes['aria-label'], pick().title, pick().attributes['aria-expanded'], pick().children[0].glyph], [
      'glass-menu studio-piece-window studio-orbit-window', 'dialog', 'Caméra', 'Caméra · fixe, 30° · 10°', 'true', 'camera',
    ]);
    assert.deepEqual(modes().map(choice => [choice.children[0].textContent, choice.dataset.mode, choice.attributes['aria-pressed']]), [
      ['Fixe', 'fixed', 'true'],
      ['Du début à la fin', 'move', 'false'],
    ]);
    assert.deepEqual(
      pane().find('studio-orbit-bar').map(line => [line.children[0].textContent, line.children[1].type, line.children[1].min, line.children[1].max, line.children[1].step, line.children[1].value, line.children[2].textContent]),
      [
        ['Azimut', 'range', '-90', '90', '5', '30', '30°'],
        ['Hauteur', 'range', '-35', '45', '1', '10', '10°'],
        ['Distance', 'range', '0.5', '2', '0.05', '1', '× 1,0'],
      ],
    );
    assert.deepEqual(pane().find('studio-orbit-scale').map(scale => scale.children.map(word => word.textContent).join(' ')), ['Gauche Face Droite', 'Bas Haut', 'Serré Large']);
    assert.deepEqual(pane().find('studio-orbit-bar').map(line => [line.className, line.children[1].disabled]), Array(3).fill(['studio-orbit-bar', false]));
    assert.deepEqual([ends().hidden, mark('fixed').hidden, mark('start').hidden, mark('end').hidden, pane().find('studio-orbit-trail')[0].hidden, pane().find('studio-orbit-play')[0].hidden], [true, false, true, true, true, true]);
    assert.deepEqual(pane().find('studio-orbit-zone').map(zone => [zone.dataset.zone, zone.textContent]), [['safe', 'sûr'], ['maybe', 'possible'], ['out', 'hors du modèle']]);
    assert.match(pane().find('studio-orbit-ring')[0].style.background, /^conic-gradient\(var\(--orbit-out\) 0deg 90deg, var\(--orbit-maybe\) 90deg 135deg, var\(--orbit-safe\) 135deg 225deg/);
    assert.deepEqual(told(), ['Angle sûr', 'safe']);
    // (Short words, read whole beside « Aperçu » and « Retirer »; what the angles are counted from is under the sphere.)
    assert.equal(body.find('studio-orbit-face')[0].textContent, 'face : la caméra de la vidéo');
    // The simple guide on the screen: the picture of the clip, seen from that pose; it says it is no preview.
    assert.deepEqual([guide().find('studio-guide-said')[0].textContent, guide().find('studio-guide-card').at(-1).children[0]?.src, world().style.transform, warn().hidden], [
      'Guide, pas le rendu : l’image de la vidéo, vue de la caméra réglée', runs[1].outputs[0].thumbUrl, 'translateZ(0cqw) rotateX(-10deg) rotateY(-30deg)', true,
    ]);
    // « Générer » is « Changer la caméra », lit without a prompt: the clip says what is filmed.
    // Its field is empty and closed: the prompt of the video being written is neither shown nor sent.
    assert.deepEqual(
      [body.find('studio-go-label')[0].textContent, go().disabled, page.prompt().placeholder, page.prompt().value, page.prompt().disabled],
      ['Changer la caméra', false, 'Rien à écrire : seule la caméra change.', '', true],
    );
    // A bar moved: its value, the name of the piece, the guide and what the tool says of that angle follow in place.
    const window = pane(),
      // (Its words when it is lit: those of « Générer », its keys with them.)
      lit = 'Créer (Ctrl+Entrée)',
      count = () => asked.filter(([route]) => route === 'tools/action').length;
    assert.equal(go().title, lit);
    // The camera of the clip itself, or hardly another: nothing is made of it. « Changer la caméra » is greyed and
    // says why, in place; its keys make nothing either.
    bar('Azimut').value = '0';
    bar('Azimut').oninput();
    bar('Hauteur').value = '3';
    bar('Hauteur').oninput();
    assert.deepEqual([told(), warn().hidden, warn().textContent, warn().dataset.zone], [['Trop près de l’origine', 'near'], false, 'Trop près de la caméra de la vidéo : à si peu d’écart, le modèle se comporte mal.', 'near']);
    assert.deepEqual([go().disabled, go().title, pane()], [true, 'Trop près de la caméra de la vidéo : à si peu d’écart, le modèle se comporte mal.', window]);
    const before = count();
    await generate();
    // (Its window stays open, and the screen says the same.) (0.6.253) In the bubble of « Générer » greyed and
    // pressed (generer-maquette.md), no longer on a line under it.
    assert.deepEqual([count(), body.find('studio-orbit-window').length, page.said.at(-1), body.find('studio-error')], [before, 1, 'Trop près de la caméra de la vidéo : à si peu d’écart, le modèle se comporte mal.', []]);
    const again = pane();
    bar('Hauteur').value = '10';
    bar('Hauteur').oninput();
    assert.deepEqual([told(), go().disabled, go().title], [['Angle sûr', 'safe'], false, lit]);
    bar('Azimut').value = '50';
    bar('Azimut').oninput();
    assert.deepEqual([bar('Azimut').value, pick().title, pane(), world().style.transform], ['50', 'Caméra · fixe, 50° · 10°', again, 'translateZ(0cqw) rotateX(-10deg) rotateY(-50deg)']);
    assert.deepEqual([told(), warn().hidden, warn().textContent, warn().dataset.zone], [['Angle moins sûr', 'maybe'], false, 'Angle possible, moins sûr : le modèle tourne souvent moins que demandé.', 'maybe']);
    bar('Distance').value = '1.5';
    bar('Distance').oninput();
    assert.deepEqual([pane().find('studio-orbit-bar')[2].children[2].textContent, world().style.transform], ['× 1,5', 'translateZ(-41cqw) rotateX(-10deg) rotateY(-50deg)']);
    // Sent: the verb, the clip, the pose held; no prompt, no length, no camera of a new video.
    await generate();
    assert.equal(sent().name, 'refilm_video');
    assert.deepEqual(sent().arguments.camera, { azimuth: 50, elevation: 10, distance: 1.5 });
    assert.deepEqual(
      [sent().arguments.intention, JSON.stringify(sent().arguments.source).includes('film'), 'camera_start' in sent().arguments, 'prompt' in sent().arguments, 'duration' in sent().arguments, 'camera_speed' in sent().arguments],
      ['Caméra changée, demandée dans le Studio.', true, false, false, false, false],
    );
    // « Du début à la fin »: its two ends, the one of the end in hand; on the sphere both, and the path between.
    modes()[1].onclick();
    assert.deepEqual([modes().map(choice => choice.attributes['aria-pressed']), ends().hidden, mark('fixed').hidden, mark('start').hidden, mark('end').hidden], [['false', 'true'], false, true, false, false]);
    assert.deepEqual(ends().children.map(end => [end.children[0].textContent, end.dataset.end, end.attributes['aria-pressed'], end.children[1].textContent]), [
      ['Début', 'start', 'false', '0° · 0°'],
      ['Fin', 'end', 'true', '30° · 10°'],
    ]);
    assert.deepEqual([pane().find('studio-orbit-trail')[0].hidden, pane().find('studio-orbit-trail')[0].children.length, pane().find('studio-orbit-play')[0].hidden, pick().title], [false, 13, false, 'Caméra · 0° · 0° → 30° · 10°']);
    assert.deepEqual([mark('end').dataset.active, mark('start').dataset.active, bar('Azimut').value], ['true', 'false', '30']);
    // The start in hand: the bars set it.
    ends().children[0].onclick();
    bar('Azimut').value = '-20';
    bar('Azimut').oninput();
    assert.deepEqual([ends().children.map(end => end.attributes['aria-pressed']), pick().title, mark('start').dataset.active], [['true', 'false'], 'Caméra · -20° · 0° → 30° · 10°', 'true']);
    // The guide says what the camera comes to as a whole, as the foot of the window does: its start less sure
    // here, while the end in hand, the one it shows, is sure.
    bar('Azimut').value = '60';
    bar('Azimut').oninput();
    ends().children[1].onclick();
    assert.deepEqual([told(), warn().dataset.zone, warn().hidden, world().style.transform], [['Angle moins sûr', 'maybe'], 'maybe', false, 'translateZ(0cqw) rotateX(-10deg) rotateY(-30deg)']);
    ends().children[0].onclick();
    bar('Azimut').value = '-20';
    bar('Azimut').oninput();
    assert.deepEqual([told(), warn().hidden], [['Angle sûr', 'safe'], true]);
    // The pointer on the sphere drags the camera in hand: to the right of the clip here, by steps of five degrees.
    const globe = pane().find('studio-orbit-globe')[0];
    globe.getBoundingClientRect = () => ({ left: 100, top: 50, width: 286, height: 176 });
    globe.onpointerdown({ clientX: 100 + 143 + 30, clientY: 50 + 86, pointerId: 1, target: mark('end') });
    const dragged = Number(bar('Azimut').value);
    assert.ok(dragged > 0 && dragged % 5 === 0, String(dragged));
    assert.deepEqual([ends().children.map(end => end.attributes['aria-pressed']), typeof globe.onpointermove], [['false', 'true'], 'function']);
    globe.onpointerup();
    assert.equal(globe.onpointermove, null);
    bar('Azimut').value = '70';
    bar('Azimut').oninput();
    assert.deepEqual([told(), go().disabled], [['Angle moins sûr', 'maybe'], false]);
    // Far to the side and high at once: out of what the model learnt (its zones are ellipses). Not made either.
    bar('Hauteur').value = '40';
    bar('Hauteur').oninput();
    assert.deepEqual([told(), warn().textContent, go().disabled, go().title], [['Hors du modèle', 'out'], 'Hors de ce que le modèle sait faire : il n’a pas appris cet angle.', true, 'Hors de ce que le modèle sait faire : il n’a pas appris cet angle.']);
    const held = count();
    await generate();
    assert.equal(count(), held);
    bar('Hauteur').value = '8';
    bar('Hauteur').oninput();
    assert.deepEqual([told(), go().disabled], [['Angle moins sûr', 'maybe'], false]);
    // « Aperçu »: the guide goes from the start to the end, once.
    pane().find('studio-orbit-play')[0].onclick();
    assert.deepEqual([world().style.transform, world().style.transition], ['translateZ(0cqw) rotateX(-8deg) rotateY(-70deg)', 'transform 3s cubic-bezier(0.45, 0, 0.3, 1)']);
    // Sent: the pose of the end, and the one of the start.
    await generate();
    assert.deepEqual([sent().name, sent().arguments.camera_start, sent().arguments.camera.azimuth, 'prompt' in sent().arguments], ['refilm_video', { azimuth: -20, elevation: 0, distance: 1 }, 70, false]);
    // « Retirer », at the foot of the tool: a new video again; « Prolonger » of the same clip is a continuation.
    pane().find('studio-window-foot')[0].children.at(-1).onclick();
    // (The prompt of the video being written is back in its field, as it was.)
    assert.deepEqual(
      [body.find('studio-refilm').length, body.find('studio-guide').length, body.find('studio-go-label')[0].textContent, page.prompt().value, page.prompt().disabled ?? false],
      [0, 0, 'Créer', 'un renard court', false],
    );
    prolonger(page).onclick();
    assert.deepEqual([prolonged(body).length, body.find('studio-orbit').length, body.find('studio-go-label')[0].textContent], [1, 0, 'Créer']);
    assert.match(prolonged(body)[0], /^À prolonger · /);
    await generate();
    assert.equal(sent().name, 'extend_video');
    // And the camera of the clip changed again keeps what was set.
    second(page)[0].onclick();
    assert.equal(pick().title, 'Caméra · -20° · 0° → 70° · 8°');
    // (0.6.244) « Prolonger » of the clip whose camera is being changed, without « Retirer » first: a continuation,
    // not the camera still.
    prolonger(page).onclick();
    assert.deepEqual([prolonged(body).length, body.find('studio-orbit').length, body.find('studio-refilm').length, body.find('studio-go-label')[0].textContent], [1, 0, 0, 'Créer']);
    second(page)[0].onclick();
    assert.deepEqual([body.find('studio-refilm').length, body.find('studio-go-label')[0].textContent], [1, 'Changer la caméra']);
    // Nothing written at all: it is made all the same (the clip says what is filmed).
    pane().find('studio-window-foot')[0].children.at(-1).onclick();
    page.prompt().value = '';
    page.prompt().oninput();
    second(page)[0].onclick();
    const last = count();
    await generate();
    assert.deepEqual([count(), sent().name, 'prompt' in sent().arguments], [last + 1, 'refilm_video', false]);
  } finally {
    page.restore();
  }

  // A model that does not hold the distance yet: its bar stays, greyed, and says why. (0.6.250) A clip long for
  // its size is not refused any more: its size is chosen, see below.
  const reason = 'La distance ne marche pas encore avec ce modèle : son auteur le dit.',
    less = { ...film, refilm: { ...bounds, distance: { min: 1, max: 1, unavailable: reason } } };
  page = await studioPage({ ...tools, refilm_video: [less] }, routes, { runs });
  try {
    const { body } = page;
    page.mode('video');
    second(page)[0].onclick();
    const pane = body.find('studio-orbit-window')[0],
      [, , distance] = pane.find('studio-orbit-bar'),
      [, , scale] = pane.find('studio-orbit-scale'),
      go = () => body.find('studio-go')[0];
    assert.deepEqual([distance.className, distance.title, distance.children[1].disabled, distance.children[1].min, distance.children[1].max, distance.children[2].textContent], ['studio-orbit-bar is-off', reason, true, '1', '1', '× 1,0']);
    assert.deepEqual([scale.className, scale.title, scale.children.map(word => word.textContent)], ['studio-orbit-scale is-off', reason, ['Pas encore avec ce modèle']]);
    assert.deepEqual(pane.find('studio-orbit-bar').slice(0, 2).map(line => line.children[1].disabled), [false, false]);
    assert.deepEqual([go().disabled, go().title], [false, 'Créer (Ctrl+Entrée)']);
  } finally {
    page.restore();
  }
});

test('(0.6.250) « Changer la caméra » : la taille à laquelle le clip est refilmé se choisit ; plus grand est dit plus long, jamais refusé', async () => {
  // (His words of 23/11: « je veux que l’user puisse choisir sa resolution d’entrée […] ne pas griser les grande
  // resolution, juste mettre un triger warning », then « la durée ne sera pas la meme en fonction des pc, donc
  // generalise »: the time said is the one this computer took, never one measured elsewhere.)
  const { tools, runs } = continuing(),
    routes = { 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    film = refilm => ({ id: 'r', name: 'Changer la caméra (LTX 2.5)', verb: 'refilm_video', family: 'ltx25_refilm', roles: { source: { count: 1, media: ['video'], required: true } }, settings: [], refilm }),
    // (0.6.600) In the menu of its take in the Prises (the second button of its tile in the Sortie before).
    second = (page, id = 'film') => cameraOf(page, id),
    looked = body => {
      const bar = body.find('studio-bar').find(item => item.dataset.ai === 'refilm-size'),
        [said] = body.find('studio-refilm-said');
      return { bar, said, now: [bar.max, bar.value, bar.attributes['aria-valuetext'], said.hidden ? '' : said.textContent, said.dataset.warn] };
    },
    move = (body, place) => {
      const { bar } = looked(body);
      bar.value = String(place);
      bar.oninput();
      return looked(body).now;
    };
  runs.push({ id: 'bare', conversationId: 'c1', mediaType: 'video', workflowId: 'v', prompt: 'un phare', parameters: { frames: 121, fps: 24 }, outputs: [{ originalUrl: '/b.mp4', thumbUrl: '/b.jpg', take: 4 }] });
  // (A smaller clip of the project: 768 × 448.)
  runs.push({ id: 'small', conversationId: 'c1', mediaType: 'video', workflowId: 'v', prompt: 'une mouette', parameters: { width: 768, height: 448, frames: 121, fps: 24 }, outputs: [{ originalUrl: '/s.mp4', thumbUrl: '/s.jpg', take: 3 }] });

  // A computer that never changed a camera. The clip is 1344 × 768, 5 s: its bar offers the sizes of its format
  // up to its own, and starts on the one advised (1024 × 576), with nothing said under it.
  let page = await studioPage({ ...tools, refilm_video: [film({})] }, routes, { runs });
  try {
    const { body, asked } = page,
      sent = () => asked.filter(([route]) => route === 'tools/action').at(-1)[1],
      generate = async () => {
        page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {} });
        await settle();
      },
      go = () => body.find('studio-go')[0];
    page.mode('video');
    second(page).onclick();
    assert.deepEqual(looked(body).now, ['3', '2', '1024 × 576', '', 'false']);
    // (Its line is not there while it says nothing.)
    assert.equal(looked(body).said.hidden, true);
    const [block] = body.find('studio-refilm-size');
    assert.deepEqual(
      [block.className, block.find('studio-bar-line')[0].title, block.find('studio-bar-label')[0].textContent, block.find('studio-bar-notch').length, looked(body).said.attributes.role],
      ['studio-set-block studio-set-shape studio-refilm-size', 'La vidéo est ramenée à cette taille avant d’être refilmée. Plus grand : plus long.', 'Résolution', 4, 'status'],
    );
    // (In the place of the format and the length of a new video: neither is offered for a clip filmed again.)
    assert.deepEqual([body.find('studio-formats').length, body.find('studio-bar').filter(item => ['size', 'duration'].includes(item.dataset.ai)).length], [0, 0]);
    // Its own size, larger: said longer, in the colour of a warning, by how much. Never refused: the button stays lit.
    assert.deepEqual(move(body, 3), ['3', '3', '1344 × 768', 'Plus long à cette taille : environ 2 fois le temps de 1024 × 576.', 'true']);
    assert.deepEqual([go().disabled, body.find('studio-go-label')[0].textContent, looked(body).said.hidden], [false, 'Changer la caméra', false]);
    await generate();
    assert.deepEqual([sent().name, sent().arguments.size], ['refilm_video', { width: 1344, height: 768 }]);
    // The smallest: nothing to warn of. Sent as chosen.
    second(page).onclick();
    assert.deepEqual(looked(body).now, ['3', '3', '1344 × 768', 'Plus long à cette taille : environ 2 fois le temps de 1024 × 576.', 'true'], 'kept while the clip is the same');
    assert.deepEqual(move(body, 0), ['3', '0', '512 × 288', '', 'false']);
    await generate();
    assert.deepEqual(sent().arguments.size, { width: 512, height: 288 });
    // Another clip starts again from what suits it: a clip of 768 × 448 on its own size, the largest it has.
    second(page, 'small').onclick();
    assert.deepEqual(looked(body).now, ['1', '1', '768 × 448', '', 'false']);
    await generate();
    assert.deepEqual(sent().arguments.size, { width: 768, height: 448 });
    // A clip whose size is not known (a file from elsewhere): no bar, and no size is sent; the server takes its own.
    second(page, 'bare').onclick();
    assert.deepEqual([body.find('studio-refilm-size').length, body.find('studio-refilm').length], [0, 1]);
    await generate();
    assert.deepEqual([sent().name, 'size' in sent().arguments], ['refilm_video', false]);
  } finally {
    page.restore();
  }

  // A computer that has changed a camera before (768 × 448, 121 frames, in 113 s): it says how long it would
  // take, and starts on the largest size within its patience (60 s of work for a second of video).
  page = await studioPage({ ...tools, refilm_video: [film({ made: [{ pixels: 768 * 448, frames: 121, seconds: 113 }], patience: 60 })] }, routes, { runs });
  try {
    const { body } = page;
    page.mode('video');
    second(page).onclick();
    assert.deepEqual(looked(body).now, ['3', '2', '1024 × 576', 'Environ 3 min 10 sur cet ordinateur.', 'false']);
    assert.deepEqual(move(body, 1), ['3', '1', '768 × 448', 'Environ 1 min 50 sur cet ordinateur.', 'false']);
    // Beyond its patience: a warning, with the time. The button stays lit.
    assert.deepEqual(move(body, 3), ['3', '3', '1344 × 768', 'Long à cette taille : environ 6 min sur cet ordinateur.', 'true']);
    assert.equal(body.find('studio-go')[0].disabled, false);
  } finally {
    page.restore();
  }
  // A slower computer (the same change of camera in 400 s): it starts lower, and warns sooner.
  page = await studioPage({ ...tools, refilm_video: [film({ made: [{ pixels: 768 * 448, frames: 121, seconds: 400 }] })] }, routes, { runs });
  try {
    const { body } = page;
    page.mode('video');
    second(page).onclick();
    assert.deepEqual(looked(body).now, ['3', '0', '512 × 288', 'Environ 2 min 50 sur cet ordinateur.', 'false']);
    assert.deepEqual(move(body, 1), ['3', '1', '768 × 448', 'Long à cette taille : environ 7 min sur cet ordinateur.', 'true']);
  } finally {
    page.restore();
  }
});

test('(0.6.258) an image made larger: its size at its bottom right, a loupe of 200 px at 100 % under the pointer (the image it was made from at the left), « Comparer » to take it away; none for another image, none while it is made larger again', async () => {
  const image = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    seedvr = { id: 'sv', name: 'Upscale SeedVR2', media: 'image', verb: 'upscale', roles: { source: { count: 1, media: ['image'], required: true } }, settings: [], finish: { key: 'scale', choices: [2, 4], standard: 2 } };
  const original = { id: 'a', conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', take: 1, width: 1024, height: 1024 }] },
    // (Its settings say what was asked of the model, the size of the image it was made from: its output says its own.)
    larger = (id, from, url) => ({
      id,
      conversationId: 'c1',
      prompt: 'un phare',
      parameters: { pipeline: 'seedvr2', width: 1024, height: 1024, references: [{ role: 'source_image', output_id: from, output_index: 0 }] },
      outputs: [{ originalUrl: url, take: 2, width: 2048, height: 2048 }],
    });
  const seen = [];
  const page = await studioPage(
    { create_image: [image], upscale: [seedvr] },
    {
      'tools/actions': () => ({ upscale: ['image'] }),
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => {
        // Made larger again: veiled, neither its loupe nor its size meanwhile.
        const frame = page.body.find('studio-frame')[0];
        seen.push([frame.className.includes('is-finishing'), frame.find('studio-loupe').length, frame.find('studio-frame-size').length]);
        return { id: 'j', state: 'error', error: 'rien' };
      },
    },
    { runs: [larger('u', 'a', '/u.png'), original] },
  );
  const { body, restore } = page;
  const frame = () => body.find('studio-frame')[0],
    loupe = () => body.find('studio-loupe')[0],
    compare = () => body.find('studio-bar-acts')[0]?.find('output-action-compare')[0],
    images = () => loupe().find('studio-loupe-half').map(half => half.children[0]),
    move = (clientX, clientY, pointerType = 'mouse') => {
      const picture = body.find('studio-frame-result')[0];
      picture.getBoundingClientRect = () => ({ left: 100, top: 50, width: 400, height: 400 });
      frame().getBoundingClientRect = () => ({ left: 92, top: 42, width: 416, height: 416 });
      frame().onpointermove({ clientX, clientY, pointerType });
    };
  try {
    await settle();
    assert.equal(screenOf(body.find('studio-frame-result')[0]).src, '/u.png');
    // Its size, from its output (not the size it was asked from).
    const [size] = body.find('studio-frame-size');
    assert.deepEqual([size.textContent, size.hidden], ['2048 × 2048', false]);
    // The loupe, hidden until the pointer comes: the image it was made from at the left, the one made larger at the right.
    // (0.6.262) Above the page (popover), never cut by the frame: placed in the window.
    assert.deepEqual([loupe().hidden, loupe().attributes['aria-hidden'], loupe().attributes.popover], [true, 'true', 'manual']);
    let lifted = false;
    Object.assign(loupe(), {
      matches: selector => selector === ':popover-open' && lifted,
      showPopover: () => void (lifted = true),
      hidePopover: () => void (lifted = false),
    });
    assert.deepEqual(
      loupe().find('studio-loupe-half').map(half => half.className),
      ['studio-loupe-half is-before', 'studio-loupe-half is-after'],
    );
    assert.deepEqual(images().map(item => item.src), ['/a.png', '/u.png']);
    assert.equal(loupe().find('studio-loupe-line').length, 1);
    // « Comparer », the last of the actions of the take (0.6.600: in the bar under the screen), pressed.
    const rail = body.find('studio-bar-acts')[0].find('output-actions')[0];
    assert.equal(rail.children.at(-1), compare());
    assert.deepEqual([compare().children[1].textContent, compare().attributes['aria-pressed']], ['Comparer', 'true']);
    assert.match(compare().attributes['aria-label'], /l’originale à gauche, l’agrandie à droite/);
    // Under the pointer, at the middle of the image and a quarter of its height: centred on it, at 100 % (2048 px).
    move(300, 150);
    assert.deepEqual([loupe().hidden, lifted], [false, true]);
    assert.equal(loupe().style.transform, 'translate(200px, 50px)');
    for (const item of images())
      assert.deepEqual([item.style.width, item.style.height, item.style.transform], ['2048px', '2048px', 'translate(-924px, -412px)']);
    // Out of the image (its frame around it): hidden; by touch, none.
    move(96, 150);
    assert.deepEqual([loupe().hidden, lifted], [true, false]);
    move(300, 150, 'touch');
    assert.equal(loupe().hidden, true);
    // « Comparer » released: no loupe, said in place (the focus stays on it); pressed again, it comes back.
    move(300, 150);
    const pressed = compare();
    pressed.onclick();
    assert.deepEqual([compare(), pressed.attributes['aria-pressed'], loupe().hidden], [pressed, 'false', true]);
    assert.match(pressed.attributes['aria-label'], /remettre la loupe/);
    move(300, 150);
    assert.equal(loupe().hidden, true);
    pressed.onclick();
    move(300, 150);
    assert.deepEqual([pressed.attributes['aria-pressed'], loupe().hidden], ['true', false]);
    // Made larger again: neither meanwhile.
    rail.find('output-action-upscale')[0].onclick();
    await body.find('studio-go')[0].onclick();
    await settle();
    assert.deepEqual(seen, [[true, 0, 0]]);
  } finally {
    restore();
  }
  // The image it was made from gone from the project: its size alone, no loupe, no « Comparer ». Another image: none.
  // (0.6.262) A photo of the computer made larger (put on the screen, kept as a reference: its source is the
  // reference): compared with it while it is in the project; its size alone once it is not.
  const fromFile = {
    id: 'f',
    conversationId: 'c1',
    prompt: '',
    parameters: { pipeline: 'seedvr2', width: 1024, height: 1024, references: [{ role: 'source_image', resource_id: 'r9' }] },
    outputs: [{ originalUrl: '/f.png', take: 3, width: 2048, height: 2048 }],
  };
  for (const [runs, wanted, resource = undefined, before = undefined] of [
    [[larger('v', 'gone', '/v.png')], [1, 0, false]],
    [[original], [0, 0, false]],
    [[fromFile], [1, 1, true], id => (id === 'r9' ? { id, originalUrl: '/ref/r9.png', previewUrl: '/preview/r9.webp' } : null), '/ref/r9.png'],
    [[fromFile], [1, 0, false], () => null],
  ]) {
    const other = await studioPage({ create_image: [image], upscale: [seedvr] }, { 'tools/actions': () => ({ upscale: ['image'] }) }, { runs, ...(resource ? { resource } : {}) });
    try {
      await settle();
      assert.deepEqual(
        [other.body.find('studio-frame-size').length, other.body.find('studio-loupe').length, Boolean(other.body.find('studio-bar-acts')[0]?.find('output-action-compare')[0])],
        wanted,
      );
      if (before)
        assert.deepEqual(other.body.find('studio-loupe-half').map(half => half.children[0].src), [before, '/f.png'], 'the reference at the left, the image made larger at the right');
    } finally {
      other.restore();
    }
  }
});

// (0.6.600) « Comparer » 8 px under the actions of the column: it is in the row of the bar under the screen now.
test('(0.6.258) the styles of the loupe: round, 200 px, cut in two; the size in mono at 12 px', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n'),
    from = css.indexOf('(0.6.258) The loupe of an image made larger'),
    // (Its part alone: the page goes on after it, the bobine with its own sizes since 0.6.600.)
    part = css.slice(from, css.indexOf('\n/* ---', from));
  assert.ok(part.length > 200);
  assert.match(part, /\.studio-loupe \{[^}]*width: 200px;[^}]*height: 200px;[^}]*border-radius: 50%;[^}]*pointer-events: none;/);
  assert.match(part, /\.is-before \{\s*clip-path: inset\(0 50% 0 0\);/);
  assert.match(part, /\.is-after \{\s*clip-path: inset\(0 0 0 50%\);/);
  assert.match(part, /\.studio-loupe-half > img \{[^}]*max-width: none;/);
  assert.match(part, /\.studio-frame-size \{[^}]*font: 500 12px\/1\.2 var\(--font-mono\);/);
  // (0.6.281) Hidden, never drawn: by the rule of the whole page, which wins over its display: grid.
  assert.match(css, /\n\[hidden\] \{\n  display: none !important;\n\}/);
  for (const [, size] of part.matchAll(/(\d+(?:\.\d+)?)px\/|font-size: (\d+)px/g)) if (size) assert.ok(Number(size) >= 12);
  // Its pictogram, beside those of the other actions.
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /<symbol id="i-act-compare" viewBox="0 0 24 24">/);
});

// ------------------------------------------------------------------ relecture du 25/11 (rapport 4)
// What the tests below share: a model that interpolates, one that makes bigger, one that edits an image, two takes.
const reviewed = {
  rife: { id: 'rife', name: 'Interpoler (RIFE 4.26)', media: 'video', verb: 'interpolate', family: 'rife', roles: { source: { count: 1, media: ['video'], required: true } }, settings: [], finish: { key: 'multiplier', choices: [2, 4], standard: 2 } },
  seedvr: { id: 'sv', name: 'Upscale SeedVR2', media: 'image', verb: 'upscale', family: 'seedvr2', roles: { source: { count: 1, media: ['image'], required: true } }, settings: [], finish: { key: 'scale', choices: [2, 4], standard: 2 } },
  editor: { id: 'k', name: 'Krea 2', family: 'krea2', verb: 'create_image', seeded: true, direct: true, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], roles: { source: { count: 1, media: ['image'], many: false }, reference: { count: 0, media: [], many: true } } },
  clip: { id: 'c', conversationId: 'c1', mediaType: 'video', workflowId: 'wan', prompt: 'la mer', parameters: { fps: 24, frames: 121, width: 768, height: 448 }, outputs: [{ originalUrl: '/c.mp4', thumbUrl: '/c.jpg', take: 4 }] },
  image: (id, take) => ({ id, conversationId: 'c1', workflowId: 'w', prompt: 'un phare', parameters: { width: 1024, height: 1024 }, outputs: [{ originalUrl: `/${id}.png`, thumbUrl: `/${id}.jpg`, take, width: 1024, height: 1024 }] }),
};

test('« Animer » and « Modifier » of a take leave the page « Agrandir » or « Interpoler » open before them (0.6.298)', async () => {
  // (Report 4, point 2. The same medium kept the page open: its button still said « Interpoler », the image went
  // in a case of the draft hidden behind it, and the click seemed to do nothing.)
  const { rife, seedvr, editor, clip, image } = reviewed,
    shown = body => ({
      mode: body.dataset.mode,
      finish: body.find('studio-finish').length,
      go: body.find('studio-go-label')[0].textContent,
    });
  const interpolating = await studioPage(
    { create_image: [still], create_video: [wanStudio()], interpolate: [rife] },
    { 'tools/actions': () => ({ interpolate: ['video'], animate: ['image'] }) },
    { runs: [clip, image('a', 1)] },
  );
  try {
    const { body } = interpolating;
    interpolating.mode('video');
    await settle();
    body.find('studio-bar-acts')[0].find('output-action-interpolate')[0].onclick();
    assert.deepEqual(shown(body), { mode: 'video', finish: 1, go: 'Interpoler' });
    // « Animer » of an image of the Prises (0.6.600: in the menu of its take): the page Vidéo, the image at its start.
    takeMenuOf(interpolating, 'a').entry('Animer').onclick();
    assert.deepEqual(shown(body), { mode: 'video', finish: 0, go: 'Créer' });
    assert.equal(body.find('studio-frame-start')[0]?.src, '/a.jpg');
  } finally {
    interpolating.restore();
  }
  const growing = await studioPage(
    { create_image: [editor], upscale: [seedvr] },
    { 'tools/actions': () => ({ upscale: ['image'] }) },
    { runs: [image('b', 2), image('a', 1)] },
  );
  try {
    const { body } = growing;
    await settle();
    body.find('studio-bar-acts')[0].find('output-action-upscale')[0].onclick();
    assert.deepEqual(shown(body), { mode: 'image', finish: 1, go: 'Agrandir' });
    // « Modifier » of another image, from its menu: the page Image, that image in « Image à modifier ».
    takeMenuOf(growing, 'a').entry('Modifier').onclick();
    assert.deepEqual(shown(body), { mode: 'image', finish: 0, go: 'Créer' });
    const source = body.find('studio-slot').find(slot => slot.dataset.slot === 'source-0');
    assert.ok(source.className.includes('is-filled'));
  } finally {
    growing.restore();
  }
});

test('(0.6.474) « Animer » and « Prolonger » asked from the viewer of the Sortie or from the Archives: what the buttons of the screen do', async () => {
  // (Étude du 27/11, défaut 1.) Through the Chat, a line was written in its box, out of sight, and the Studio went to
  // the newest take of the conversation: here a sound, in Son. Asked as the Studio comes on screen (app.js,
  // actInStudio), its takes being read: read and settled first, the newest take does not come over the picture.
  const { clip, image } = reviewed,
    noise = {
      id: 'n',
      conversationId: 'c1',
      mediaType: 'audio',
      workflowId: 's',
      prompt: 'des vagues',
      outputs: [{ originalUrl: '/n.wav', take: 6 }],
    },
    shown = body => [
      body.dataset.mode,
      body.find('studio-frame-start')[0]?.src ?? null,
      body.find('studio-go-label')[0]?.textContent,
    ];
  const page = await studioPage(
    {
      create_image: [still],
      create_video: [wanStudio()],
      create_audio: [{ id: 's', name: 'Bruitages', roles: {}, settings: [] }],
      extend_video: [{ ...wanStudio(), verb: 'extend_video' }],
    },
    { 'tools/actions': () => ({ animate: ['image'], extend_video: ['video'] }) },
    { runs: [noise, clip, image('a', 1)], open: false },
  );
  const { body, studio, restore } = page;
  try {
    assert.equal(typeof studio.act, 'function');
    // From the Archives: the Studio comes on screen (open) and is asked at once, its tools and its takes unread.
    const opening = studio.open();
    const batch = { ...image('a', 1), outputs: [image('a', 1).outputs[0], image('b', 2).outputs[0]], outputIndex: 1 };
    await studio.act(batch, 'animate');
    await opening;
    await settle();
    assert.deepEqual(shown(body), ['video', '/b.jpg', 'Créer']);
    // From the viewer of the Sortie, the Studio on screen in Son: the page Vidéo, the picture in « Début ».
    page.mode('audio');
    await studio.act(image('a', 1), 'animate');
    await settle();
    assert.deepEqual(shown(body), ['video', '/a.jpg', 'Créer']);
    // « Prolonger » of a clip: its suite in Vidéo, as from the bar of the screen.
    page.mode('image');
    await studio.act(clip, 'extend');
    await settle();
    assert.deepEqual([body.dataset.mode, body.find('studio-go-label')[0]?.textContent], ['video', 'Créer']);
  } finally {
    restore();
  }
});

test('a file dropped or pasted on the column never goes to a case the page does not draw (0.6.299)', async () => {
  // (Report 4, point 3. On « Agrandir » the image was imported as a reference of the project, nothing changed on
  // screen and no word was said; it came back later as « Image à modifier » of the page behind.)
  const { seedvr, editor, image } = reviewed,
    png = name => ({ name, type: 'image/png' }),
    mp4 = name => ({ name, type: 'video/mp4' }),
    drop = (body, file) => body.find('studio-write')[0].ondrop({ preventDefault() {}, dataTransfer: { files: [file] } }),
    paste = (body, file) => body.find('studio-write')[0].onpaste({ preventDefault() {}, clipboardData: { files: [file] } }),
    filled = body => body.find('studio-slot').filter(slot => slot.className.includes('is-filled')).map(slot => slot.dataset.slot),
    NO_FILE = 'Cette page part d’une prise des Prises : elle ne prend pas de fichier.';
  const growing = await studioPage(
    { create_image: [editor], upscale: [seedvr] },
    { 'tools/actions': () => ({ upscale: ['image'] }) },
    { runs: [image('a', 1)] },
  );
  try {
    const { body, notices } = growing;
    await settle();
    body.find('studio-bar-acts')[0].find('output-action-upscale')[0].onclick();
    const before = importedInto.length;
    drop(body, png('photo.png'));
    paste(body, png('collée.png'));
    drop(body, mp4('film.mp4'));
    await settle();
    // Nothing imported, and why said each time; the page is still « Agrandir ».
    assert.deepEqual([importedInto.length - before, notices, body.find('studio-finish').length], [0, [NO_FILE, NO_FILE, NO_FILE], 1]);
    // The page left: the case of the page behind it is as it was, empty.
    body.find('studio-finish')[0].find('studio-slot-remove')[0].onclick();
    assert.deepEqual(filled(body), []);
    // There, as before: the image dropped goes to its case.
    drop(body, png('photo.png'));
    await settle();
    assert.deepEqual([importedInto.length - before, filled(body)], [1, ['source-0']]);
  } finally {
    growing.restore();
  }

  // « Prolonger »: the clip it goes on from is the take chosen, never a file dropped; an image goes to a case it draws.
  const { tools, runs } = continuing(),
    [extend] = tools.extend_video;
  extend.roles = { ...extend.roles, end_image: { count: 1, media: ['image'] } };
  const going = await studioPage(tools, {}, { runs });
  try {
    const { body, notices } = going;
    prolonger(going).onclick();
    assert.deepEqual(prolonged(body), ['À prolonger · PRISE 1 · 05.04 S']);
    const before = importedInto.length;
    drop(body, mp4('autre.mp4'));
    await settle();
    assert.deepEqual(
      [importedInto.length - before, notices.at(-1), prolonged(body)],
      [0, 'Cette page part de la prise choisie dans les Prises : elle ne prend pas d’autre vidéo.', ['À prolonger · PRISE 1 · 05.04 S']],
    );
    drop(body, png('fin.png'));
    await settle();
    // (The clip it goes on from is drawn as its first piece, the case « source » of the page: still that take.)
    assert.deepEqual(
      [importedInto.length - before, filled(body), prolonged(body)],
      [1, ['source-0', 'end_image-0'], ['À prolonger · PRISE 1 · 05.04 S']],
    );
    // Its only case of an image taken: said as such, and nothing goes behind the clip.
    drop(body, png('autre.png'));
    await settle();
    assert.deepEqual([importedInto.length - before, notices.at(-1)], [1, 'Toutes les cases d’images sont prises.']);
  } finally {
    going.restore();
  }
});

test('a take deleted leaves nothing of it in the Studio: neither the take it looked at nor a case it filled (0.6.300)', async () => {
  // (Report 4, point 8.) Laid at the start of a video by « Animer », then deleted: its case stayed filled, and
  // « Générer » sent a take that was gone.
  const { clip, image } = reviewed,
    deleting = all => ({ 'studio/delete': body => (all.splice(all.findIndex(item => item.id === body.id), 1), {}) }),
    start = body => body.find('studio-slot').find(slot => slot.dataset.slot === 'start_image-0');
  const all = [image('a', 1)];
  const laid = await studioPage(
    { create_image: [still], create_video: [wanStudio()] },
    { ...deleting(all), 'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }), 'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }) },
    { runs: all },
  );
  try {
    const { body, studio, asked, notices } = laid;
    await settle();
    // (0.6.600) « Animer » in the menu of its take in the Prises (on its tile in the Sortie before).
    takeMenuOf(laid, 'a').entry('Animer').onclick();
    assert.deepEqual([body.dataset.mode, start(body).className.includes('is-filled')], ['video', true]);
    await studio.remove(all[0]);
    await settle();
    assert.deepEqual([start(body).className.includes('is-filled'), notices.at(-1)], [false, 'La prise supprimée a été retirée de sa case.']);
    laid.prompt().value = 'la mer monte';
    laid.prompt().oninput();
    await body.find('studio-go')[0].onclick();
    await settle();
    // (Whether the model can go without it or asks for another image first: the one that is gone is never sent.)
    const sent = asked.filter(([route]) => route === 'tools/action').map(([, asking]) => asking.arguments?.start_image?.output);
    assert.equal(sent.includes('a'), false);
  } finally {
    laid.restore();
  }

  // Looked at (« Afficher dans le Studio »), then deleted: the next take made in the Chat chooses the mode again.
  const modeAfter = async looked => {
    const takes = [image('a', 1)];
    const page = await studioPage(
      { create_image: [still], create_video: [{ ...wanStudio(), id: 'wan' }] },
      deleting(takes),
      { runs: takes },
    );
    try {
      await settle();
      if (looked) {
        page.studio.show(takes[0]);
        await page.studio.remove(takes[0]);
      }
      takes.unshift({ ...clip, id: 'v1' });
      page.studio.invalidate();
      await page.studio.open();
      await settle();
      return page.body.dataset.mode;
    } finally {
      page.restore();
    }
  };
  assert.deepEqual([await modeAfter(false), await modeAfter(true)], ['video', 'video']);

  // Deleted from another conversation of the project, or while another take is looked at: the case it filled is
  // empty when the Studio comes back to it.
  const animate = page => takeMenuOf(page, 'a').entry('Animer').onclick();
  let conversation = 'c1';
  // (A clip made after it stays in its conversation: the Studio comes back to it as it was left.)
  const takes = [clip, image('a', 1)],
    elsewhere = await studioPage(
      { create_image: [still], create_video: [{ ...wanStudio(), id: 'wan' }] },
      deleting(takes),
      { runs: takes, conversation: () => conversation, project: () => 'p1' },
    );
  try {
    const { body, studio } = elsewhere;
    await settle();
    animate(elsewhere);
    assert.equal(start(body).className.includes('is-filled'), true);
    conversation = 'c2';
    studio.conversationChanged();
    await settle();
    await studio.remove({ ...takes[1] });
    conversation = 'c1';
    studio.conversationChanged();
    await settle();
    assert.deepEqual([body.dataset.mode, start(body).className.includes('is-filled')], ['video', false]);
  } finally {
    elsewhere.restore();
  }
  const pair = [image('b', 2), image('a', 1)],
    looking = await studioPage({ create_image: [still], create_video: [wanStudio()] }, deleting(pair), { runs: pair });
  try {
    const { body, studio } = looking;
    await settle();
    animate(looking);
    studio.show(pair[0]);
    await studio.remove(pair[1]);
    await settle();
    body.find('studio-look-back')[0].onclick();
    assert.deepEqual([body.dataset.mode, start(body).className.includes('is-filled')], ['video', false]);
  } finally {
    looking.restore();
  }
});

test('the takes of a place left while they were read are never shown in the one the page is on (0.6.301)', async () => {
  // (Report 4, point 6. Two conversations opened one after the other, the first answered last: the Sortie of
  // the second showed the takes of the project of the first, and opening the Studio did not read them again.)
  // (0.6.600) The Prises of the page, the Sortie of before.
  let conversation = 'c1',
    project = 'p1';
  const waiting = new Map(),
    take = (id, conversationId, prompt) => ({ id, conversationId, workflowId: 'w', prompt, parameters: { width: 1024, height: 1024 }, outputs: [{ originalUrl: `/${id}.png`, take: 1 }] }),
    place = route => /project-gallery\/(p\d)/.exec(route)?.[1];
  const page = await studioPage(
    { create_image: [still] },
    {},
    {
      conversation: () => conversation,
      project: () => project,
      gallery: route =>
        place(route) === 'p1'
          ? { runs: [take('a1', 'c1', 'projet 1')] }
          : new Promise(resolve => waiting.set(place(route), resolve)),
    },
  );
  try {
    const { studio, asked } = page,
      sortie = () => prises(page).map(tile => tile.dataset.id),
      reads = () => asked.filter(([route]) => route.startsWith('project-gallery/')).length;
    await settle();
    assert.deepEqual(sortie(), ['a1']);
    conversation = 'c2';
    project = 'p2';
    studio.conversationChanged();
    conversation = 'c3';
    project = 'p3';
    studio.conversationChanged();
    await settle();
    assert.deepEqual([...waiting.keys()], ['p2', 'p3']);
    // The project the page is on answers first, the one it left after it.
    waiting.get('p3')({ runs: [take('a3', 'c3', 'projet 3')] });
    await settle();
    waiting.get('p2')({ runs: [take('a2', 'c2', 'projet 2')] });
    await settle();
    assert.deepEqual(sortie(), ['a3']);
    // Nothing to read again: what is shown is what was read for this place.
    const before = reads();
    await studio.open();
    await settle();
    assert.deepEqual([sortie(), reads() - before], [['a3'], 0]);
  } finally {
    page.restore();
  }
});

// ------------------------------------------------------------------ lot 3 du 25/11 (rapport 4)
/** The seed of the page (« Plus de réglages » opened for it), the clip it continues, the words of « Générer ». */
const reviewedShown = body => {
  if (!body.find('studio-seed').length) body.find('studio-more-pill')[0].onclick();
  const [seed] = body.find('studio-seed'),
    [go] = body.find('studio-go-label');
  return { seed: seed.children[1].value, suite: prolonged(body), go: go.textContent };
};

test('a proposal stopped with its turn gives back its seed and its clip, as declined (0.6.316)', async () => {
  // (Report 4, point 1. « Arrêter » during « Préparation… » of a proposal changed, then « Générer » on it: the seed 7
  // of the proposal stayed, hidden under « Plus de réglages », for every creation by hand after it, and the page
  // still said « Générer la suite ».)
  const { tools, runs } = continuing();
  const waiting = await studioPage(tools, {}, { runs });
  try {
    const { body, studio } = waiting,
      turn = new AbortController(),
      answer = studio.propose(continuation(), turn.signal);
    await until(() => body.find('studio-decline').length === 1);
    assert.equal(reviewedShown(body).seed, '7');
    turn.abort();
    await assert.rejects(answer);
    await studio.settled({ error: 'Génération arrêtée.' });
    assert.deepEqual(reviewedShown(body), { seed: '', suite: [], go: 'Créer' });
  } finally {
    waiting.restore();
  }
  let revised;
  const turn = new AbortController(),
    sending = await studioPage(
      tools,
      { 'tools/revise': () => new Promise(resolve => (revised = resolve)) },
      { runs, extra: { stopTurn: () => turn.abort() } },
    );
  try {
    const { body, studio } = sending,
      answer = studio.propose(continuation(), turn.signal);
    await until(() => body.find('studio-decline').length === 1);
    sending.prompt().value = 'Le renard saute dans la neige';
    sending.prompt().oninput();
    const going = body.find('studio-go')[0].onclick();
    await settle();
    body.find('studio-stop')[0].onclick();
    revised({ requestId: 'q2', approvalToken: 't2', plan: { parameters: {} } });
    await assert.rejects(answer);
    await going;
    await studio.settled({ error: 'Génération arrêtée.' });
    assert.deepEqual(reviewedShown(body), { seed: '', suite: [], go: 'Créer' });
  } finally {
    sending.restore();
  }
});

/** « Changer la caméra » as the catalog gives it (`follows`, lib/tool-catalog.mjs), and its page opened on a clip. */
const refilmer = {
  id: 'r',
  name: 'Changer la caméra (LTX 2.5)',
  verb: 'refilm_video',
  family: 'ltx25_refilm',
  follows: true,
  roles: { source: { count: 1, media: ['video'], required: true } },
  settings: [],
};
const refilmOn = (page, id = 'film') => {
  page.mode('video');
  cameraOf(page, id).onclick();
};

test('Ctrl+E rewrites no hidden prompt: neither on « Agrandir » nor on « Changer la caméra » (0.6.317)', async () => {
  // (Report 4, point 4. On « Agrandir » the key sent the prompt of Image, hidden behind the page, and wrote it again;
  // on « Changer la caméra » it said « Ajoutez d’abord la vidéo et le personnage. », as the title of its wand.)
  const { seedvr, editor, image } = reviewed,
    sent = [],
    routes = { 'studio/enrich': body => (sent.push(body), { prompt: 'A lighthouse in the fog, enriched.' }) },
    ctrlE = page => page.page['studio-view'].onkeydown({ key: 'e', ctrlKey: true, preventDefault() {}, target: {} });
  const growing = await studioPage(
    { create_image: [editor], upscale: [seedvr] },
    { ...routes, 'tools/actions': () => ({ upscale: ['image'] }) },
    { runs: [image('a', 1)] },
  );
  try {
    const { body } = growing;
    await settle();
    growing.prompt().value = 'un phare dans la brume';
    growing.prompt().oninput();
    body.find('studio-bar-acts')[0].find('output-action-upscale')[0].onclick();
    ctrlE(growing);
    await settle();
    body.find('studio-finish')[0].find('studio-slot-remove')[0].onclick();
    assert.deepEqual([sent.length, growing.prompt().value], [0, 'un phare dans la brume']);
  } finally {
    growing.restore();
  }
  const { tools, runs } = continuing(),
    filming = await studioPage({ ...tools, refilm_video: [refilmer] }, routes, { runs });
  try {
    const { body } = filming;
    refilmOn(filming);
    assert.deepEqual([body.find('studio-refilm').length, body.find('studio-enrich-go').length], [1, 0]);
    ctrlE(filming);
    await settle();
    assert.deepEqual([sent.length, body.find('studio-error').map(line => line.textContent)], [0, []]);
  } finally {
    filming.restore();
  }
});

test('an enriched prompt keeps the quotes of words said in it; only a pair around it all goes (0.6.318)', () => {
  // (Report 4, point 5. `A man says: "Hello."` came back as `A man says: "Hello.`: the guide of a continuation asks
  // for the words said between quotes, and those at the end of the answer lost their closing quote.)
  for (const kept of [
    'A man says: "Hello."',
    '"Hello," says the man, smiling.',
    'She whispers « Reviens »',
    "The sign reads 'OPEN'",
    '"Hello," she says. "Come back."',
  ])
    assert.equal(enrichedPrompt(kept), kept);
  assert.equal(enrichedPrompt('"A red fox sits in fresh snow."'), 'A red fox sits in fresh snow.');
  assert.equal(enrichedPrompt("'A fox's tail in the snow'"), "A fox's tail in the snow");
  assert.equal(enrichedPrompt('Prompt: "A man says: “Hello.”"'), 'A man says: “Hello.”');
});

test('the tries of a series « − n + » on a continuation draw their seed for its own model (0.6.319)', async () => {
  // (Report 4, point 7. Its model has a seed « Fixe », the one of Vidéo none: the page left the continuation after
  // the first try, the next one read the model of Vidéo and went with no new seed, the same as the first.)
  const { tools, runs } = continuing(),
    [, film] = runs;
  tools.extend_video[0] = { ...tools.extend_video[0], id: 'x', seeded: false, seedFixed: 5 };
  let made = 0;
  const take = () => ({
    ...film,
    id: 'n' + ++made,
    workflowId: 'x',
    outputs: [{ originalUrl: `/n${made}.mp4`, take: 10 + made }],
  });
  const page = await studioPage(
    tools,
    {
      'tools/action': () => ({ requestId: 'q' + (made + 1), approvalToken: 't', plan: { parameters: {} } }),
      'tools/revise': ({ requestId, edits }) => ({ requestId: requestId + 'b', plan: { parameters: edits } }),
      'tools/execute': () => {
        const record = take();
        page.runs.unshift(record);
        return { id: 'j', state: 'done', record };
      },
    },
    { runs },
  );
  const { body, asked } = page;
  try {
    page.mode('video');
    prolonger(page).onclick();
    page.prompt().value = 'Le renard saute';
    page.prompt().oninput();
    // (0.6.600) « + » of « − 1 + »: two versions.
    body.find('studio-tries')[0].children[2].onclick();
    assert.equal(body.find('studio-tries-count')[0].textContent, '2');
    await body.find('studio-go')[0].onclick();
    await until(() => made === 2);
    await settle();
    const [first] = asked.filter(([route]) => route === 'tools/action').map(([, sent]) => sent.arguments),
      revised = asked.filter(([route]) => route === 'tools/revise').map(([, sent]) => sent.edits);
    assert.equal(first.seed, undefined);
    assert.equal(revised.length, 1, 'the second try has a seed of its own');
    assert.ok(Number.isSafeInteger(revised[0].seed) && revised[0].seed !== 5);
  } finally {
    page.restore();
  }
});

// The screen keeps the shape of the take.
test('the format stays free during a take of the Studio, for the next request (0.6.466)', async () => {
  // (Report 4, point 9, 0.6.320: opened before Ctrl+Entrée, 4:3 changed the frame of the screen during the take; they
  // were greyed then. 0.6.466: the form is free for the next request, the screen shows the take as it was asked.)
  let done;
  const page = await studioPage(
    { create_image: [still] },
    {
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => new Promise(resolve => (done = resolve)),
    },
  );
  try {
    // (0.6.600) The format in its list under the screen (its chips and « ··· » before).
    const { body } = page,
      checked = () => body.find('studio-bar-format')[0].value;
    page.prompt().value = 'un phare';
    page.prompt().oninput();
    page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {}, target: {} });
    await settle();
    const before = checked(),
      [menu] = body.find('studio-bar-format'),
      readout = () => body.find('studio-readout')[0]?.textContent;
    assert.deepEqual([body.find('studio-stop').length, menu.disabled, formatsOffered(body).includes('4:3'), readout()], [1, false, true, before]);
    chooseFormat(body, '4:3');
    assert.deepEqual([checked(), readout()], ['4:3', before]);
    done({ id: 'j', state: 'error', error: 'rien' });
    await settle();
    // Once it is over, the screen is the form's.
    assert.equal(readout(), '4:3');
  } finally {
    page.restore();
  }
});

test('« Revenir » gives back « Changer la caméra » as it was, not a continuation of its clip (0.6.321)', async () => {
  // (Report 4, new point N3 of the sorting: what « Revenir » and the end of a take of the Chat followed give back
  // kept the clip in hand, not that its camera was being changed. « Prolonger » of that clip while another take was
  // looked at, then « Revenir »: « À prolonger », « Générer la suite ».)
  const { tools, runs } = continuing();
  const page = await studioPage({ ...tools, refilm_video: [refilmer] }, {}, { runs });
  try {
    const { body, studio } = page,
      shown = () => [body.find('studio-refilm').length, body.find('studio-go-label')[0].textContent];
    refilmOn(page);
    assert.deepEqual(shown(), [1, 'Changer la caméra']);
    studio.show(runs[0]);
    prolonger(page).onclick();
    assert.deepEqual(prolonged(body), ['À prolonger · PRISE 1 · 05.04 S']);
    body.find('studio-look-back')[0].onclick();
    assert.deepEqual(shown(), [1, 'Changer la caméra']);
  } finally {
    page.restore();
  }
});

test('the × of « À refilmer » leaves its change of camera: a continuation is one again (0.6.322)', async () => {
  // (Report 4, point 10, its part `leave`: left by its ×, the clip stayed the one filmed again for the page, and a
  // continuation of that clip followed from the Chat was shown « À refilmer ».)
  const { tools, runs } = continuing();
  let take = null;
  const page = await studioPage({ ...tools, refilm_video: [refilmer] }, {}, { runs, extra: { making: () => take } });
  try {
    const { body, studio } = page;
    refilmOn(page);
    body.find('studio-prolong')[0].find('studio-slot-remove')[0].onclick();
    assert.equal(body.find('studio-refilm').length, 0);
    take = chatTakeOf(continuation(), { label: 'Génération…' });
    studio.watch();
    assert.deepEqual([body.find('studio-refilm').length, prolonged(body)], [0, ['À prolonger · PRISE 1 · 05.04 S']]);
  } finally {
    page.restore();
  }
});

test('a continuation of the Chat is never « À refilmer » while followed; that page comes back (0.6.323)', async () => {
  // (Report 4, new point N2 of the sorting: point 10 without its ×. « Changer la caméra » open on a clip, a
  // continuation of the same clip asked in the Chat was followed « À refilmer ». Once it is over, the page of the
  // user is given back as it was, after an image of the Chat too.)
  const picture = {
    requestId: 'qi',
    approvalToken: 'ti',
    tool: 'create_image',
    mediaType: 'image',
    workflowName: 'Krea 2',
    resolution: { width: 1024, height: 1024 },
    call: { id: 'call-i', type: 'function', function: { name: 'create_image', arguments: '{}' } },
    plan: {
      prompt: 'un phare',
      stage: 'final',
      parameters: { prompt: 'un phare', width: 1024, height: 1024, seed: 3 },
      editable: { prompt: true, stages: [], parameters: [], references: [] },
      references: [],
    },
  };
  const followed = async request => {
    const { tools, runs } = continuing();
    let take = null;
    const page = await studioPage({ ...tools, refilm_video: [refilmer] }, {}, { runs, extra: { making: () => take } });
    try {
      const { body, studio } = page,
        shown = () => [body.find('studio-refilm').length, prolonged(body)];
      refilmOn(page);
      take = chatTakeOf(request, { label: 'Génération…' });
      studio.watch();
      const during = shown();
      Object.assign(take, { running: false, ended: { type: 'failed', record: null, message: 'rien' } });
      studio.watch();
      page.mode('video');
      return { during, after: [...shown(), body.find('studio-go-label')[0].textContent] };
    } finally {
      page.restore();
    }
  };
  const refilmed = [1, ['À refilmer · PRISE 1 · 05.04 S'], 'Changer la caméra'],
    going = await followed(continuation()),
    still = await followed(picture);
  assert.deepEqual(going, { during: [0, ['À prolonger · PRISE 1 · 05.04 S']], after: refilmed });
  assert.deepEqual(still.after, refilmed);
});

test('« Arrêter » before the server has answered cancels there the request it was making (0.6.324)', async () => {
  // (Report 4, point 11. Pressed during « Préparation… », before tools/action answered: the request stayed waiting on
  // the server for its 15 minutes, among the 32 it keeps. Pressed during tools/revise: the one the revision made.)
  let answer;
  const later = () => new Promise(resolve => (answer = resolve)),
    asking = { requestId: 'q', approvalToken: 't', plan: { parameters: {} } },
    sent = asked =>
      asked.filter(([route]) => route.startsWith('tools/')).map(([route, body]) => [route, body.requestId ?? null]),
    stopped = async (page, given) => {
      page.prompt().value = 'un phare';
      page.prompt().oninput();
      const going = page.body.find('studio-go')[0].onclick();
      await settle();
      page.body.find('studio-stop')[0].onclick();
      answer(given);
      await going;
      await settle();
      return sent(page.asked);
    };
  const acting = await studioPage({ create_image: [still] }, { 'tools/action': later, 'tools/cancel': () => ({}) });
  try {
    assert.deepEqual(await stopped(acting, asking), [['tools/action', null], ['tools/cancel', 'q']]);
  } finally {
    acting.restore();
  }
  // (A seed « Fixe » changed by the user goes as a change of the request: tools/revise.)
  const revising = await studioPage(
    { create_image: [{ ...still, id: 'f', seeded: false, seedFixed: 7 }] },
    { 'tools/action': () => asking, 'tools/revise': later, 'tools/cancel': () => ({}) },
  );
  try {
    revising.body.find('studio-more-pill')[0].onclick();
    const [seed] = revising.body.find('studio-seed');
    seed.children[1].value = '42';
    seed.children[1].oninput();
    assert.deepEqual(await stopped(revising, { ...asking, requestId: 'q2' }), [
      ['tools/action', null],
      ['tools/revise', 'q'],
      ['tools/cancel', 'q'],
      ['tools/cancel', 'q2'],
    ]);
  } finally {
    revising.restore();
  }
});

test('a file dropped on the screen is not shown in a conversation opened during its import (0.6.325)', async () => {
  // (Report 4, point 13, its true half: the copy of a file takes a moment; c2 opened meanwhile, the file dropped in c1
  // was shown on the screen of c2, with « Revenir ».)
  let conversation = 'c1',
    imported;
  const photo = new File([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])], 'photo.png', { type: 'image/png' }),
    resource = { id: 'r9', label: '#ref9', name: 'photo.png', previewUrl: '/preview/photo.png' };
  const page = await studioPage(
    { create_image: [still] },
    {},
    {
      runs: [reviewed.image('a', 1)],
      conversation: () => conversation,
      importFiles: () => new Promise(resolve => (imported = resolve)),
    },
  );
  try {
    const { body, studio, notices } = page;
    await settle();
    dropOn(page, { files: [photo], types: ['Files'] });
    await until(() => imported);
    conversation = 'c2';
    studio.conversationChanged();
    await settle();
    imported([{ ...resource, originalUrl: '/photo.png', width: 1280, height: 720 }]);
    await settle();
    assert.deepEqual(
      [screenOf(body.find('studio-frame-result')[0])?.src === '/photo.png', body.find('studio-look-back').length],
      [false, 0],
    );
    assert.equal(
      notices.at(-1),
      'Fichier gardé dans les références du projet, mais pas montré : la conversation a changé entre-temps.',
    );
  } finally {
    page.restore();
  }
});

test('the model of a request is found by its identifier, not by a name two models bear (0.6.326)', async () => {
  // (Report 4, point 14. Two workflows of the user named « Mon modèle », the request naming the second by its
  // identifier, as the server routes it: the Studio showed the first, without the seed the second takes.)
  const first = { ...still, id: 'w1', name: 'Mon modèle', seeded: false },
    request = {
      requestId: 'q',
      approvalToken: 't',
      tool: 'create_image',
      workflowName: 'Mon modèle',
      args: { workflow_id: 'w2', prompt: 'un phare' },
      resolution: { width: 1024, height: 1024 },
      call: { id: 'call', type: 'function', function: { name: 'create_image', arguments: '{}' } },
      plan: {
        prompt: 'un phare',
        parameters: { prompt: 'un phare', width: 1024, height: 1024, seed: 3 },
        editable: { prompt: true, parameters: [{ key: 'seed', type: 'integer', value: 3 }] },
        references: [],
      },
    };
  let take = null;
  const said = [],
    page = await studioPage(
      { create_image: [first, { ...first, id: 'w2', seeded: true }] },
      {},
      { targets: true, extra: { making: () => take } },
    );
  try {
    const { body, studio } = page,
      seed = () => {
        if (!body.find('studio-seed').length) body.find('studio-more-pill')[0]?.onclick();
        return body.find('studio-seed')[0]?.children[1]?.value ?? null;
      },
      shown = () => [body.find('studio-model-pick')[0].value, seed()];
    // Proposed by Moodix AI.
    const answer = studio.propose(request, new AbortController().signal);
    await until(setAndWaiting(page));
    assert.deepEqual(shown(), ['w2', '3']);
    studio.decline();
    await answer;
    // Asked in the Chat, followed here.
    take = chatTakeOf(request, { label: 'Génération…' });
    studio.watch();
    assert.deepEqual(shown(), ['w2', '3']);
  } finally {
    page.restore();
  }
});

test('a Studio settings file whose « models » is null is read as none kept, and written again (0.6.327)', async () => {
  // (Report 4, detail d1. A file changed by hand or damaged, `"models": null`: all() gave null, « Enregistrer » failed,
  // and so did every proposal of Moodix AI, the server reading there the styles kept for its model.)
  const { StudioPresets } = await import('../lib/studio-presets.mjs'),
    { readFile } = await import('node:fs/promises'),
    folder = await mkdtemp(join(tmpdir(), 'atelier-presets-'));
  try {
    const file = join(folder, 'studio-presets.json');
    await writeFile(file, JSON.stringify({ schemaVersion: 1, models: null }));
    const presets = new StudioPresets(file);
    assert.deepEqual(await presets.all(), {});
    assert.equal((await presets.save('krea', { seed: '42' })).seed, '42');
    assert.deepEqual(Object.keys(JSON.parse(await readFile(file, 'utf8')).models), ['krea']);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('the words of Moodix AI keep a size written with a star, « 1024*1024 » (0.6.328)', async () => {
  // (Report 4, detail d6: « Je fais une image en 1024*1024 et 512*512. » was said « en 10241024 et 512512 », its
  // stars taken for those of italics.)
  const { plainWords } = await import('../public/studio-explain.mjs');
  assert.equal(plainWords('Je fais une image en 1024*1024 et 512*512.'), 'Je fais une image en 1024*1024 et 512*512.');
  assert.equal(plainWords('un *renard* roux de 3*4 m'), 'un renard roux de 3*4 m');
});


test('(0.6.539) the pointer of Moodix AI is gone: no module, no element, no style; its light never moves', async () => {
  const { readFile, access } = await import('node:fs/promises'),
    read = name => readFile(new URL('../' + name, import.meta.url), 'utf8'),
    [studio, css, html, server] = await Promise.all(
      ['public/studio.mjs', 'public/moodix.css', 'public/index.html', 'server.mjs'].map(read),
    );
  await assert.rejects(access(new URL('../public/studio-pointer.mjs', import.meta.url)));
  for (const text of [studio, css, html, server]) assert.doesNotMatch(text, /studio-pointer|ai-cursor|setupPointer/);
  assert.doesNotMatch(css, /data-ai-active|data-ai-touched/);
  // The light (the mock-up of 1/12): fixed, no fade, nothing that blinks or moves.
  const block = /\n\/\* -+ the light of Moodix AI[\s\S]*?\n\.studio-stop-word \{[^}]*\}/,
    light = css.replace(/\r\n/g, '\n').match(block);
  assert.ok(light, 'the block of the light');
  assert.doesNotMatch(light[0], /transition|animation|@keyframes|opacity/);
  assert.match(light[0], /\.ai-lit \{[^}]*border: 1px solid var\(--ai-lit\);/);
  assert.match(light[0], /\.ai-lit-mark \{[^}]*border-radius: 50%;/);
  assert.match(html, /<symbol id="i-lit" viewBox="0 0 32 32">/);
});


test('(0.6.450) the page Agrandir is told the most pixels the card of this computer makes with a model, when its engine says it', async () => {
  const { readdir, readFile } = await import('node:fs/promises');
  const { ToolCatalog } = await import('../lib/tool-catalog.mjs');
  const folder = new URL('../runner/workflows/', import.meta.url);
  const workflows = [];
  for (const name of await readdir(folder))
    workflows.push({ ...JSON.parse(await readFile(new URL(name, folder), 'utf8')), ready: true });
  const finishes = async capabilities =>
    Object.fromEntries((await new ToolCatalog({ list: async () => workflows, capabilities }).studio()).upscale.map(item => [item.family, item.finish]));
  const plain = {
    seedvr2: { key: 'scale', choices: [2, 4], standard: 2, maxSide: 8192 },
    realesrgan_video: { factor: 2, maxSide: 3840, even: true },
    realesrgan_image: { factor: 4, even: true },
  };
  // What the worker says of an RTX 4070 SUPER of 12 Go (runner/registry.py, capabilities): SeedVR2 alone has one.
  const said = { ready: true, mediaType: 'image', reason: '' };
  assert.deepEqual(await finishes({ seedvr2: { ...said, maxPixels: 35320320 }, realesrgan_image: said, realesrgan_video: said }), {
    ...plain,
    seedvr2: { ...plain.seedvr2, maxPixels: 35320320 },
  });
  // A card too small for any image: said too (everything is greyed, with why).
  assert.equal((await finishes({ seedvr2: { ...said, maxPixels: 0 } })).seedvr2.maxPixels, 0);
  // The memory of the card not known, the engine not started yet, or anything but a count: nothing is greyed.
  for (const capabilities of [{ seedvr2: said }, {}, undefined, { seedvr2: { ...said, maxPixels: 'beaucoup' } }, { seedvr2: { ...said, maxPixels: -1 } }, { seedvr2: true }])
    assert.deepEqual(await finishes(capabilities), plain);
});

test('(0.6.450) a size the card of this computer cannot make is greyed on the page Agrandir, with why: its factor struck, the note under the size, « Agrandir » greyed when no size is left', async () => {
  // What the engine says of an RTX 4070 SUPER of 12 Go (runner/pipelines/seedvr2.py, reach): on it 5120 × 5120 was
  // made and 6144 × 6144 was not (26/11).
  const card = 35320320,
    spec = { key: 'scale', choices: [2, 4], standard: 2, maxSide: 8192, maxPixels: card },
    why = (factor, side) => `× ${factor} donnerait ${side} × ${side} : c’est trop pour la mémoire de la carte graphique de cet ordinateur.`;
  /** The page Agrandir of a square image of `side` under SeedVR2 as `finish` says it, read by `look`. */
  const opened = async (side, finish, look) => {
    const page = await studioPage(
      {
        create_image: [still],
        create_video: [wanStudio()],
        upscale: [{ id: 'sv', name: 'Upscale SeedVR2', media: 'image', verb: 'upscale', roles: { source: { count: 1, media: ['image'], required: true } }, settings: [], finish }],
      },
      {
        'tools/actions': () => ({ upscale: ['image'] }),
        'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
        'tools/execute': () => {
          const record = { id: 'u', conversationId: 'c1', prompt: 'un phare', parameters: { pipeline: 'seedvr2', references: [{ role: 'source_image', output_id: 'a' }] }, outputs: [{ originalUrl: '/u.png', take: 2, width: side * 2, height: side * 2 }] };
          page.runs.unshift(record);
          return { id: 'j', state: 'done', record };
        },
      },
      { runs: [{ id: 'a', conversationId: 'c1', prompt: 'un phare', outputs: [{ originalUrl: '/a.png', take: 1, width: side, height: side }] }] },
    );
    const { body, asked, notices, said, restore } = page;
    try {
      await settle();
      body.find('studio-bar-acts')[0].find('output-action-upscale')[0].onclick();
      await look({
        body,
        notices,
        said,
        chips: () => body.find('studio-finish-chip').map(chip => [chip.attributes['aria-label'], chip.attributes['aria-checked'], chip.className.includes('is-off'), chip.attributes['aria-disabled'] ?? null, chip.title ?? null]),
        size: () => body.find('studio-finish-result')[0]?.textContent,
        note: () => body.find('studio-finish-note').map(note => [note.textContent, note.attributes.role]),
        go: () => body.find('studio-go')[0],
        sent: () => asked.filter(([route]) => route === 'tools/action').map(([, action]) => action.arguments),
      });
    } finally {
      restore();
    }
  };
  // 1024 × 1024: 2048 and 4096 of side, both made on this card. Nothing is greyed, nothing is said.
  await opened(1024, spec, async ({ chips, size, note, go }) => {
    assert.deepEqual(chips(), [
      ['× 2', 'true', false, null, null],
      ['× 4', 'false', false, null, null],
    ]);
    assert.deepEqual([size(), note(), go().disabled], ['2048 × 2048', [], false]);
  });
  // 1280 × 1280, × 4: 5120 × 5120, the largest made on this card. Not greyed.
  await opened(1280, spec, async ({ chips, note }) => assert.deepEqual([chips().map(chip => chip[2]), note()], [[false, false], []]));
  // 1536 × 1536, × 4: 6144 × 6144, which this card did not make. Greyed, with why.
  await opened(1536, spec, async ({ chips, note }) => assert.deepEqual([chips().map(chip => chip[2]), note()], [[false, true], [[why(4, 6144), 'note']]]));
  // 2048 × 2048: × 4 would be 8192 × 8192. Greyed and said, × 2 stays; pressed, it says why and changes nothing.
  await opened(2048, spec, async ({ body, notices, chips, size, note, go, sent }) => {
    const drawn = [
      ['× 2', 'true', false, null, null],
      ['× 4, indisponible. ' + why(4, 8192), 'false', true, 'true', why(4, 8192)],
    ];
    assert.deepEqual(chips(), drawn);
    assert.deepEqual([size(), note(), go().disabled], ['4096 × 4096', [[why(4, 8192), 'note']], false]);
    body.find('studio-finish-chip')[1].onclick();
    assert.deepEqual([notices.at(-1), chips(), size()], [why(4, 8192), drawn, '4096 × 4096']);
    await go().onclick();
    await settle();
    assert.deepEqual(sent(), [{ source: { output: 'a' }, workflow: 'sv', intention: 'Agrandir l’image.', scale: 2 }]);
  });
  // The factor the model starts from is the one refused: the page starts from the one this card makes.
  await opened(2048, { ...spec, standard: 4 }, async ({ chips, size, go, sent }) => {
    assert.deepEqual([chips().map(chip => chip[1]), size()], [['true', 'false'], '4096 × 4096']);
    await go().onclick();
    await settle();
    assert.equal(sent().at(-1).scale, 2);
  });
  // 4096 × 4096: × 2 and × 4 (held to 8192) are both beyond it. None chosen, the smallest said, « Agrandir » greyed
  // with why; pressed, its reason in its bubble and nothing asked.
  await opened(4096, spec, async ({ said, chips, size, note, go, sent }) => {
    assert.deepEqual(chips().map(chip => chip.slice(1, 4)), [
      ['false', true, 'true'],
      ['false', true, 'true'],
    ]);
    // (No size is said as the one to come: the note names the one that cannot be.)
    assert.deepEqual([size(), note()], [undefined, [[why(2, 8192), 'note']]]);
    assert.deepEqual([go().disabled, go().title], [true, why(2, 8192)]);
    await go().onclick();
    await settle();
    assert.deepEqual([sent(), said.at(-1)], [[], why(2, 8192)]);
  });
  // A factor the model fixes (no choice on the page): said and greyed the same.
  await opened(2048, { ...spec, choices: [4], standard: 4 }, async ({ body, chips, note, go }) => {
    assert.deepEqual([chips(), body.find('studio-finish-factor')[0]?.textContent], [[], '× 4']);
    assert.deepEqual([note(), go().disabled, go().title], [[[why(4, 8192), 'note']], true, why(4, 8192)]);
  });
  // The largest side the user holds the model to (4096) brings × 4 back within reach: not greyed.
  await opened(2048, { ...spec, maxSide: 4096 }, async ({ chips, note }) => assert.deepEqual([chips().map(chip => chip[2]), note()], [[false, false], []]));
  // Exactly what the card makes is made; a pixel more is not.
  await opened(1024, { ...spec, maxPixels: 4096 * 4096 }, async ({ chips }) => assert.deepEqual(chips().map(chip => chip[2]), [false, false]));
  await opened(1024, { ...spec, maxPixels: 4096 * 4096 - 1 }, async ({ chips }) => assert.deepEqual(chips().map(chip => chip[2]), [false, true]));
  // A model that has its factor without a setting, were its engine to say what the card makes of it.
  await opened(2048, { factor: 4, maxPixels: card }, async ({ body, said, note, go, sent }) => {
    assert.deepEqual([body.find('studio-finish-factor')[0]?.textContent, note(), body.find('studio-finish-result').length], ['× 4', [[why(4, 8192), 'note']], 0]);
    assert.deepEqual([go().disabled, go().title], [true, why(4, 8192)]);
    await go().onclick();
    await settle();
    assert.deepEqual([sent(), said.at(-1)], [[], why(4, 8192)]);
  });
  await opened(1024, { factor: 4, maxPixels: card }, async ({ note, go }) => assert.deepEqual([note(), go().disabled], [[], false]));
  // The memory of the card not known: nothing is greyed, as before.
  const { maxPixels, ...unknown } = spec;
  assert.equal(maxPixels, card);
  await opened(4096, unknown, async ({ chips, note, go }) => {
    assert.deepEqual(chips(), [
      ['× 2', 'true', false, null, null],
      ['× 4', 'false', false, null, null],
    ]);
    assert.deepEqual([note(), go().disabled], [[], false]);
  });
});

// ------------------------------------------------------------------ (0.6.466) the queue of the Studio
/** (0.6.466) The sessionStorage of a tab, where the queue of the Studio is kept (studio-queue.mjs). */
const tabStore = (items = new Map()) => ({
  items,
  getItem: key => (items.has(key) ? items.get(key) : null),
  setItem: (key, value) => void items.set(key, String(value)),
  removeItem: key => void items.delete(key),
});
/**
 * (0.6.466) A Studio of Krea 2, Clip and Bruitages (lookModels) whose takes are made by the page (`run`, as app.js
 * runInStudio makes them), each one ended by the test: `takes` lists them as they are asked ({ verb, args,
 * conversationId }); `finish()` ends the oldest one still made, a take of its prompt in the Sortie (`{ error }`:
 * failed, as the server says it; an Error: thrown, as a refusal of the server is). A stop ends it as the page does.
 * `routes(route)`: what else the server answers.
 */
async function queueStudio(options = {}, routes = () => undefined) {
  const takes = [],
    runs = options.runs ?? [],
    media = { create_video: 'video', create_audio: 'audio' };
  let made = 0;
  const action = body =>
    body.estimate
      ? { workflowName: 'LTX 2.5', seconds: 5.042 }
      : {
          requestId: 'q' + (takes.length + 1),
          plan: { parameters: {} },
          asked: { name: body.name, arguments: body.arguments },
        };
  const answer = route => routes(route) ?? (route === 'tools/action' ? action : undefined);
  const table = new Proxy({}, { get: (_, route) => (typeof route !== 'string' ? undefined : answer(route)) });
  const page = await studioPage(options.tools ?? lookModels(), table, {
    ...options,
    runs,
    run: (proposed, hooks) =>
      new Promise((resolve, reject) => {
        const take = {
          verb: proposed.asked.name,
          args: proposed.asked.arguments,
          conversationId: hooks.conversationId,
          resolve,
          reject,
          over: false,
        };
        takes.push(take);
        hooks.signal.addEventListener('abort', () => {
          take.over = true;
          resolve({ record: null, cancelled: true, error: 'Génération arrêtée.' });
        });
      }),
  });
  function finish(outcome = null) {
    const take = takes.find(item => !item.over);
    take.over = true;
    if (outcome instanceof Error) return take.reject(outcome);
    if (outcome?.error) return take.resolve({ record: null, error: outcome.error });
    made += 1;
    const record = {
      id: 'r' + made,
      conversationId: take.conversationId,
      mediaType: media[take.verb] ?? 'image',
      prompt: take.args.prompt ?? '',
      parameters: {},
      outputs: [{ take: made, originalUrl: `/r${made}` }],
    };
    runs.unshift(record);
    take.resolve({ record });
  }
  const { body } = page;
  return {
    ...page,
    takes,
    finish,
    type: text => {
      page.prompt().value = text;
      page.prompt().oninput();
    },
    go: () => body.find('studio-go')[0],
    /** « Générer », « Générer ensuite » or « Reprendre · n », clicked. */
    press: () => body.find('studio-go')[0].onclick({ detail: 1 }),
    /** Ctrl+Entrée in the Studio. */
    keys: () => page.page['studio-view'].onkeydown({ key: 'Enter', ctrlKey: true, preventDefault() {}, target: {} }),
    /** Its words, how far the take is at their right. */
    label: () =>
      ['studio-go-label', 'studio-go-percent']
        .map(name => body.find(name)[0]?.textContent)
        .filter(Boolean)
        .join(' '),
    /**
     * The requests of the queue as its tiles of the Sortie said them (0.6.466), from the left: their word and their
     * rank (the next one at the right), their text; then those that failed, the newest first. (0.6.478, variante A:
     * read on the lines of the window at the bottom right, studio.mjs queueView; the Sortie has no tile any more.)
     */
    tiles: () => {
      assert.equal(body.find('is-queued').length, 0);
      const groups = page.studio.queueView().flatMap(part => part.groups),
        rows = state => groups.filter(group => group.state === state).flatMap(group => group.rows),
        waits = [...rows('waiting').map(row => ['En attente', row]), ...rows('paused').map(row => ['En pause', row])];
      return [
        ...waits.map(([word, row], at) => [`${word} ${at + 1}`, row.prompt]).reverse(),
        ...rows('failed')
          .reverse()
          .map(row => ['Échec', row.reason]),
      ];
    },
    /** (0.6.478) The lines of the window at the bottom right, of every conversation: { id, prompt, what, tip, … }. */
    rows: () => page.studio.queueView().flatMap(part => part.groups.flatMap(group => group.rows)),
    /** The line under the screen. */
    line: () => body.find('studio-error')[0]?.textContent ?? '',
    /** (0.6.600) The format chosen in its list under the screen. */
    format: text => chooseFormat(body, text),
    asks: () => takes.map(take => take.args.prompt),
  };
}
const NEXT_WORDS = 'Créer ensuite : cette demande attendra la fin de celle en cours (Ctrl+Entrée)',
  WAND_PAUSED = 'Moodix AI est en pause pendant la génération.',
  STILL_HERE = 'Génération en cours dans cette conversation : attendez sa fin.',
  refusedByCard = () => Object.assign(new Error('Une opération GPU est déjà en cours.'), { status: 409 });

// The request as it is written, Ctrl+Entrée too, a double click asks once; greyed for the reasons of « Générer »,
// and with 20 waiting (D6).
test('(0.6.466) a take of the Studio being made: the form free, « Générer ensuite » freezes a request', async () => {
  const page = await queueStudio();
  const { body, said, takes, restore } = page;
  try {
    page.type('un phare');
    page.press();
    await until(() => takes.length === 1);
    // The modes free, « Générer ensuite » over the bar of the take, ■ at its right; the wand paused, and why (B4).
    assert.deepEqual(
      [
        page.page['studio-kinds'].children.map(tab => tab.disabled),
        page.label(),
        page.go().disabled,
        page.go().title,
        body.find('studio-stop').length,
      ],
      // (0.6.555) The four tabs, Objet 3D the last.
      [[false, false, false, false], 'Créer ensuite', false, NEXT_WORDS, 1],
    );
    assert.deepEqual(
      [body.find('studio-enrich-go')[0].disabled, body.find('studio-enrich-go')[0].title],
      [true, WAND_PAUSED],
    );
    // Asked as it is written now: what is written after changes nothing of it.
    page.type('un bateau');
    page.press();
    page.type('une île au loin');
    assert.deepEqual(page.tiles(), [['En attente 1', 'un bateau']]);
    // Ctrl+Entrée the same; the second click of a double click asks nothing more.
    page.keys();
    page.go().onclick({ detail: 2 });
    assert.deepEqual(page.tiles(), [['En attente 2', 'une île au loin'], ['En attente 1', 'un bateau']]);
    // Nothing written: greyed, why in its bubble, said when pressed; nothing asked.
    page.type('');
    page.studio.render();
    assert.deepEqual([page.go().disabled, page.go().title], [true, 'Décrivez d’abord votre image.']);
    page.press();
    await settle();
    assert.deepEqual([said.at(-1), page.tiles().length], ['Décrivez d’abord votre image.', 2]);
    // Its cross takes one out of the queue (0.6.478: the cross of its line in the window at the bottom right).
    page.studio.queueRemove(page.rows()[1].id);
    assert.deepEqual(page.tiles(), [['En attente 1', 'un bateau']]);
    // 20 waiting at most: the 21st is greyed, and says why (under the list of the window too).
    page.type('encore');
    for (let at = 1; at < 20; at++) page.press();
    const full = 'La file est pleine : 20 demandes attendent.';
    assert.deepEqual([page.tiles().length, page.go().disabled, page.go().title], [20, true, full]);
    assert.equal(page.studio.queueView()[0].note, full);
    page.press();
    await settle();
    assert.deepEqual([said.at(-1), page.tiles().length], [full, 20]);
    // None of them was made meanwhile; the take over, the first one that waits goes.
    assert.equal(takes.length, 1);
    page.finish();
    await until(() => takes.length === 2);
    assert.deepEqual([page.asks(), page.tiles().length], [['un phare', 'un bateau'], 19]);
  } finally {
    restore();
  }
});

// The screen shows the one being made, the form is never written.
test('(0.6.466) three requests made in their order, each with its page, its model and its format', async () => {
  const tools = lookModels();
  tools.create_audio = tools.create_audio.map(model => ({ ...model, name: 'Bruitages (MOSS-SoundEffect v2)' }));
  const page = await queueStudio({ tools });
  const { body, takes, restore } = page;
  const readout = () => body.find('studio-readout')[0]?.textContent;
  try {
    // Each page set as it will be asked, and what the screen says of it: Vidéo at 9:16, Son, Image at 16:9.
    page.mode('video');
    page.type('la mer');
    page.format('9:16');
    const film = readout();
    page.mode('audio');
    page.type('des vagues');
    const sound = readout();
    page.mode('image');
    page.type('un phare');
    page.format('16:9');
    const still = readout();
    page.press();
    await until(() => takes.length === 1);
    // While the image is made: the video and the sound asked after it.
    page.mode('video');
    page.press();
    page.mode('audio');
    page.press();
    // The form is the user's meanwhile: Vidéo at 16:9 now, another image being written at 1:1.
    page.mode('video');
    page.format('16:9');
    page.mode('image');
    page.type('un brouillon');
    page.format('1:1');
    assert.deepEqual([readout(), page.tiles()], [still, [['En attente 2', 'des vagues'], ['En attente 1', 'la mer']]]);
    // Their foot: the model without what its name says in brackets, the format and the length as the screen said them.
    // (0.6.478: the lines of the window at the bottom right, in their order; their kind with them in their bubble.)
    const feet = page.rows().map(row => row.what);
    assert.deepEqual(feet, ['Clip · ' + film.replace(' - ', ' · '), 'Bruitages · ' + sound]);
    assert.deepEqual(
      page.rows().map(row => [row.kind, row.icon, row.tip.split('\n')[0]]),
      [
        ['video', 'video', 'Vidéo · Clip · ' + film.replace(' - ', ' · ')],
        ['audio', 'wave', 'Son · Bruitages · ' + sound],
      ],
    );
    assert.match(film, /^9:16 - \d\d\.\d\d S$/);
    page.finish();
    await until(() => takes.length === 2);
    // The video, at 9:16 as it was asked; the screen shows it, the form is as it was left.
    const [, clip] = takes;
    assert.deepEqual(
      [clip.verb, clip.args.prompt, clip.args.width < clip.args.height],
      ['create_video', 'la mer', true],
    );
    assert.deepEqual(
      [readout(), body.dataset.mode, page.prompt().value, page.tiles()],
      [film, 'image', 'un brouillon', [['En attente 1', 'des vagues']]],
    );
    page.finish();
    await until(() => takes.length === 3);
    assert.deepEqual(
      [takes[2].verb, takes[2].args.prompt, readout(), body.dataset.mode, page.prompt().value],
      ['create_audio', 'des vagues', sound, 'image', 'un brouillon'],
    );
    page.finish();
    await until(() => !page.studio.holds());
    await settle();
    // Over: nothing waits, the form as it was left, the screen its own again.
    assert.deepEqual(
      [page.tiles(), page.label(), body.dataset.mode, page.prompt().value, readout()],
      [[], 'Créer', 'image', 'un brouillon', '1:1'],
    );
    assert.deepEqual(
      [takes[0].args.width > takes[0].args.height, takes.map(take => take.conversationId)],
      [true, ['c1', 'c1', 'c1']],
    );
  } finally {
    restore();
  }
});

// Why as the server said it, its tries stop; a click on it gives its settings back to the Studio.
test('(0.6.466) a request that fails: its tile says « Échec » and why, the next one goes (D5)', async () => {
  const page = await queueStudio();
  const { body, takes, restore } = page;
  try {
    // « 2 » (0.6.600: « + » of « − 1 + »): each request its two tries, one after the other (D2).
    body.find('studio-tries')[0].children[2].onclick();
    page.type('A');
    page.press();
    await until(() => takes.length === 1);
    for (const prompt of ['B', 'C']) {
      page.type(prompt);
      page.press();
    }
    page.type('mon brouillon');
    page.finish();
    await until(() => takes.length === 2);
    page.finish();
    await until(() => takes.length === 3);
    // B fails at its first try: its second one is not made, C goes.
    page.finish({ error: 'Mémoire vidéo insuffisante.' });
    await until(() => takes.length === 4);
    assert.deepEqual([page.asks(), page.tiles()], [['A', 'A', 'B', 'C'], [['Échec', 'Mémoire vidéo insuffisante.']]]);
    // (0.6.478) Its line in the window at the bottom right: « Échec · » and why in place of its model and its tries,
    // under the title « ÉCHEC · 1 » while nothing else waits; in its bubble, its prompt and what a click does.
    const [{ groups }] = page.studio.queueView(),
      said = row => [row.prompt, row.reason, row.tip, row.tries];
    assert.deepEqual(
      groups.map(({ word, state, rows }) => [word, state, rows.map(said)]),
      [['Échec', 'failed', [['B', 'Mémoire vidéo insuffisante.', 'B\nUn clic remet ses réglages dans le Studio.', 1]]]],
    );
    // Said on its line, not under the screen of the take being made.
    assert.equal(page.line(), '');
    page.finish();
    await until(() => takes.length === 5);
    page.finish();
    await until(() => !page.studio.holds());
    await settle();
    assert.deepEqual(
      [page.asks(), page.tiles(), page.prompt().value],
      [['A', 'A', 'B', 'C', 'C'], [['Échec', 'Mémoire vidéo insuffisante.']], 'mon brouillon'],
    );
    // A click on it: its prompt and its tries in the Studio, why under the screen; its line goes.
    page.studio.queueTakeBack(page.rows()[0].id);
    assert.deepEqual(
      [page.prompt().value, body.find('studio-tries-count')[0].textContent, page.line(), page.tiles()],
      ['B', '2', 'Mémoire vidéo insuffisante.', []],
    );
    // « Revenir »: the Studio as it was.
    body.find('studio-look-back')[0].onclick();
    assert.equal(page.prompt().value, 'mon brouillon');
  } finally {
    restore();
  }
});

// 409 « Une opération GPU est déjà en cours. »: it waits for the end of what holds the card; no failure.
test('(0.6.466) a request refused because the card is still taken (409): it waits, then goes again', async () => {
  const seen = [],
    jobs = [{ id: 'j1', state: 'running' }];
  const page = await queueStudio({}, route =>
    route === 'tools/job'
      ? () => {
          const { body, studio } = page;
          seen.push([
            body.find('studio-progress')[0]?.textContent,
            page.label(),
            body.find('studio-enrich-go')[0]?.title,
            studio.queueHolds(),
            studio.holds(),
            studio.finishBlocked(),
          ]);
          return jobs.shift() ?? { id: 'j1', state: 'done' };
        }
      : undefined,
  );
  const { takes, restore } = page;
  try {
    page.type('A');
    page.press();
    await until(() => takes.length === 1);
    page.type('B');
    page.press();
    page.finish();
    await until(() => takes.length === 2);
    page.finish(refusedByCard());
    await until(() => takes.length === 3);
    assert.deepEqual(page.asks(), ['A', 'B', 'B']);
    // Meanwhile: said on the line of the step, the Chat and the wand held, « Générer ensuite » still there.
    const waiting = ['Attente de la carte graphique…', 'Créer ensuite', WAND_PAUSED, true, true, STILL_HERE];
    assert.deepEqual(seen, [waiting, waiting]);
    assert.deepEqual([page.tiles(), page.line()], [[], '']);
    page.finish();
    await until(() => !page.studio.holds());
    await settle();
    assert.deepEqual([page.tiles(), page.line(), page.label()], [[], '', 'Créer']);
  } finally {
    restore();
  }
});

// The take stops, what waits is « EN PAUSE », it goes again in its order; nothing goes by itself.
test('(0.6.466) « Arrêter »: what waits is paused, « Reprendre · n » makes it go again, × empties it', async () => {
  const page = await queueStudio();
  const { body, takes, restore } = page;
  const stop = () => body.find('studio-stop')[0];
  try {
    page.type('A');
    page.press();
    await until(() => takes.length === 1);
    for (const prompt of ['B', 'C']) {
      page.type(prompt);
      page.press();
    }
    // What ■ does to them, said; the Chat waits for them, and says why.
    assert.deepEqual(
      [stop().title, page.studio.queued(), page.studio.queueHolds(), page.studio.queueWaits()],
      ['Arrêter la création : la file se met en pause', 2, true, 2],
    );
    assert.equal(
      page.studio.queueReason(),
      'Le chat attend la fin de la file du Studio : 2 demandes en attente. Arrêter la met en pause.',
    );
    stop().onclick();
    await until(() => !page.studio.holds());
    await settle();
    assert.deepEqual(
      [page.label(), page.tiles(), page.line()],
      [
        'Reprendre · 2',
        [['En pause 2', 'C'], ['En pause 1', 'B']],
        'Génération arrêtée. Les 2 demandes de la file attendent « Reprendre ».',
      ],
    );
    assert.deepEqual(
      [page.go().title, body.find('studio-clear')[0].title, body.find('studio-go-glass')[0].className],
      [
        'Reprendre la file : les 2 demandes en attente, dans l’ordre (Ctrl+Entrée)',
        'Vider la file : retirer les 2 demandes en attente',
        'studio-go-glass is-paused',
      ],
    );
    // Paused, they hold nothing: the Chat and the Bobine are free. Closing the tab would lose them (B1).
    assert.deepEqual(
      [
        page.studio.queued(),
        page.studio.queueHolds(),
        page.studio.queueReason(),
        page.studio.queueWaits(),
        takes.length,
      ],
      [0, false, '', 2, 1],
    );
    // (0.6.478) The window at the bottom right says it too: why, « EN PAUSE · 2 », and at its foot « ▸ Reprendre · 2 »
    // and « Vider la file » (no shortcut: it is the Studio's); under the settings of this Studio, no foot (its button),
    // and no why (said under its screen, as the maquette's 4a-pause-studio).
    const [part] = page.studio.queueView();
    assert.deepEqual(
      [part.title, part.why, part.stopped, part.groups.map(group => group.word), part.foot.label, part.foot.icon],
      ['Nouvelle conversation', 'Génération arrêtée.', true, ['En pause'], 'Reprendre · 2', 'go'],
    );
    const [lying] = page.studio.queueView({ docked: true });
    assert.deepEqual(
      [part.foot.tip, part.foot.clear, lying.foot, lying.why, lying.groups.map(group => group.word)],
      [
        'Reprendre la file : les 2 demandes en attente, dans l’ordre',
        'Vider la file : retirer les 2 demandes en attente',
        null,
        '',
        ['En pause'],
      ],
    );
    // « Reprendre » (0.6.478: that of the window, from any page): B goes, C waits for its turn.
    page.studio.queueResume(part.conversation);
    await until(() => takes.length === 2);
    assert.deepEqual(
      [page.asks(), page.tiles(), page.label()],
      [['A', 'B'], [['En attente 1', 'C']], 'Créer ensuite'],
    );
    stop().onclick();
    await until(() => !page.studio.holds());
    await settle();
    assert.deepEqual(
      [page.label(), page.tiles(), page.line()],
      ['Reprendre · 1', [['En pause 1', 'C']], 'Génération arrêtée. La demande de la file attend « Reprendre ».'],
    );
    // Its ×: emptied, « Générer » again. (0.6.478) Told its click, as the browser tells it: it emptied nothing once
    // « Vider la file » took the conversation of the window (seen in the page, not here).
    body.find('studio-clear')[0].onclick({ type: 'click' });
    assert.deepEqual(
      [page.label(), page.tiles(), page.line(), page.studio.queueWaits(), takes.length],
      ['Créer', [], 'Génération arrêtée.', 0, 2],
    );
  } finally {
    restore();
  }
});

// (0.6.478) Its answer first: the window's « Reprendre » greyed, saying why, and lit again once Moodix AI is answered.
test('(0.6.478) « Reprendre » of the window greyed while Moodix AI waits in the Studio', async () => {
  const page = await queueStudio();
  const { body, takes, restore } = page;
  const AI_HELD = 'Moodix AI attend votre réponse dans le Studio : répondez-lui d’abord.';
  try {
    page.type('A');
    page.press();
    await until(() => takes.length === 1);
    page.type('B');
    page.press();
    body.find('studio-stop')[0].onclick();
    await until(() => !page.studio.holds());
    await settle();
    // A proposal of Moodix AI set in the Studio meanwhile: its answer first, said above the foot and in its bubble.
    const answer = page.studio.propose(proposalOf().request, new AbortController().signal);
    await settle();
    const [part] = page.studio.queueView();
    assert.deepEqual(
      [part.foot.label, part.foot.held, part.foot.tip, part.held],
      ['Reprendre · 1', true, AI_HELD, AI_HELD],
    );
    page.studio.decline();
    assert.equal(await answer, 'deny');
    await settle();
    const [again] = page.studio.queueView();
    assert.deepEqual(
      [again.foot.held, again.held, again.foot.tip],
      [false, '', 'Reprendre la file : la demande en attente'],
    );
  } finally {
    restore();
  }
});

// (0.6.478, the maquette's 7a) The queue paused, then the page reloaded during a take of the Bobine: « Reprendre » of
// the window greyed until that take is over, saying why (the requests never go before a take of the Bobine).
test('(0.6.478) « Reprendre » of the window greyed while the Bobine makes a take', async () => {
  const kept = { queueStorage: tabStore(), tab: 'onglet-1' },
    first = await queueStudio({ extra: kept });
  try {
    first.type('A');
    first.press();
    await until(() => first.takes.length === 1);
    first.type('B');
    first.press();
    first.body.find('studio-stop')[0].onclick();
    await until(() => !first.studio.holds());
    await settle();
  } finally {
    first.restore();
  }
  const page = await queueStudio({ extra: kept });
  try {
    const { request } = proposalOf();
    assert.equal(page.studio.followAgain({ ...request, bobine: { id: 'm1', plan: 'a', from: 0 } }), true);
    const [part] = page.studio.queueView();
    assert.deepEqual(
      [part.foot.label, part.foot.held, part.foot.tip, part.held],
      [
        'Reprendre · 1',
        true,
        'La Bobine fait une prise : attendez sa fin, puis reprenez la file.',
        'Attendez la fin de la prise de la Bobine.',
      ],
    );
  } finally {
    page.restore();
  }
});

// « Libérer le GPU » says it; freed, « Reprendre · n », nothing goes by itself.
test('(0.6.466, D4) the card held by the take that failed: what waits is paused, « Libérer le GPU »', async () => {
  let held = false;
  const page = await queueStudio({
    extra: { gpuBlocked: () => held, gpuError: () => 'Mémoire vidéo insuffisante.' },
  });
  const { body, takes, restore } = page;
  try {
    page.type('A');
    page.press();
    await until(() => takes.length === 1);
    page.type('B');
    page.press();
    held = true;
    page.finish({ error: 'Mémoire vidéo insuffisante.' });
    await until(() => !page.studio.holds());
    await settle();
    const free = body.find('studio-recover')[0];
    assert.deepEqual(
      [page.label(), free.title, page.line(), page.tiles()],
      [
        'Libérer le GPU',
        'La carte graphique est restée prise par la dernière génération : la libérer. La file attendra « Reprendre ».',
        'Mémoire vidéo insuffisante. La carte graphique est restée prise : la demande de la file attend.',
        [['En pause 1', 'B'], ['Échec', 'Mémoire vidéo insuffisante.']],
      ],
    );
    // (0.6.478) The window at the bottom right: why, « Libérer le GPU » at its foot (neither under the settings of this
    // Studio, whose button and line say them), the request that failed in red under the one paused, untitled.
    const [part] = page.studio.queueView();
    assert.deepEqual(
      [part.why, part.card, part.foot.label, part.foot.recover, part.groups.map(group => [group.word, group.state])],
      ['La carte graphique est restée prise.', true, 'Libérer le GPU', true, [['En pause', 'paused'], ['', 'failed']]],
    );
    assert.deepEqual(['foot', 'why'].map(key => page.studio.queueView({ docked: true })[0][key]), [null, '']);
    // Freed (what its button asks the server, recoverGPU; its drawing again 4 s later is left out here).
    held = false;
    page.studio.render();
    await settle();
    assert.deepEqual([page.label(), takes.length], ['Reprendre · 1', 1]);
    page.press();
    await until(() => takes.length === 2);
    assert.deepEqual(page.asks(), ['A', 'B']);
  } finally {
    restore();
  }
});

// The Studio held there (« Studio occupé »), the page’s again at its end.
test('(0.6.466, D9) another conversation opened while the queue goes on: it goes on in its own', async () => {
  let shown = 'c1';
  const page = await queueStudio({ conversation: () => shown });
  const { body, takes, notices, restore } = page;
  try {
    page.type('A');
    page.press();
    await until(() => takes.length === 1);
    page.type('B');
    page.press();
    shown = 'c2';
    page.studio.conversationChanged();
    assert.equal(body.find('studio-away').length, 1);
    page.finish();
    await until(() => takes.length === 2);
    const where = page.asked.filter(([route]) => route === 'tools/action').map(([, sent]) => sent.conversationId);
    assert.deepEqual(
      [
        page.asks(),
        takes.map(take => take.conversationId),
        where,
        body.find('studio-away').length,
        page.studio.heldFor(),
      ],
      [['A', 'B'], ['c1', 'c1'], ['c1', 'c1'], 1, 'c1'],
    );
    page.finish();
    await until(() => !page.studio.holds());
    await settle();
    assert.deepEqual(
      [body.find('studio-away').length, page.studio.heldFor(), notices.filter(text => /Série arrêtée/.test(text))],
      [0, null, []],
    );
  } finally {
    restore();
  }
});

// With the try of the take not begun (its seed its own); the take followed again ends; a tab duplicated from it
// takes nothing.
test('(0.6.466, D3, B1) the page reloaded: what its tab kept comes back paused, nothing goes by itself', async () => {
  const storage = tabStore(),
    kept = { queueStorage: storage, tab: 'onglet-1' };
  const first = await queueStudio({ extra: kept });
  try {
    const { body, takes } = first;
    // « 2 » (0.6.600: « + » of « − 1 + »).
    body.find('studio-tries')[0].children[2].onclick();
    body.find('studio-more-pill')[0].onclick();
    const seed = body.find('studio-seed')[0].children[1];
    seed.value = '42';
    seed.oninput();
    first.type('A');
    first.press();
    await until(() => takes.length === 1);
    first.type('B');
    first.press();
    // Closing the tab would lose B and the second try of A: the browser asks (B1).
    assert.equal(first.studio.queueWaits(), 2);
  } finally {
    first.restore();
  }
  // Reloaded: the same tab (its identity kept in it, app.js TAB).
  const again = await queueStudio({ extra: kept });
  try {
    const { body, takes } = again;
    assert.deepEqual(
      [again.tiles(), again.label(), again.line()],
      [
        [['En pause 2', 'B'], ['En pause 1', 'A']],
        'Reprendre · 2',
        'Page rechargée : les 2 demandes de la file attendent « Reprendre ».',
      ],
    );
    // The take of before followed again to its end: « EN COURS » beside them (B2), (0.6.600) first in the Prises;
    // nothing goes after it.
    again.studio.followAgain();
    assert.deepEqual(
      [
        prises(again).filter(tile => tile.className.includes('is-coming')).length,
        again.tiles().length,
        again.label().startsWith('Reprendre'),
      ],
      [1, 2, false],
    );
    const record = { id: 'r9', conversationId: 'c1', prompt: 'A', outputs: [{ take: 9, originalUrl: '/r9' }] };
    again.runs.unshift(record);
    await again.studio.settled({ record });
    await settle();
    assert.deepEqual([takes.length, again.label(), again.tiles().length], [0, 'Reprendre · 2', 2]);
    // « Reprendre »: the try of A not begun, with a seed of its own (its first one had 42); then B, with 42.
    again.press();
    await until(() => takes.length === 1);
    assert.deepEqual(
      [takes[0].args.prompt, takes[0].args.seed !== 42, again.tiles()],
      ['A', true, [['En attente 1', 'B']]],
    );
    again.finish();
    await until(() => takes.length === 2);
    assert.deepEqual([takes[1].args.prompt, takes[1].args.seed], ['B', 42]);
  } finally {
    again.restore();
  }
  // A tab duplicated from it: the same storage, another identity; nothing of it.
  const copy = await queueStudio({ extra: { queueStorage: tabStore(new Map(storage.items)), tab: 'onglet-2' } });
  try {
    assert.deepEqual([copy.tiles(), copy.label()], [[], 'Créer']);
  } finally {
    copy.restore();
  }
});

// (0.6.478, Q3 of claude_design/maquette-file-bas-droite) The window at the bottom right offers « Reprendre » at once:
// the requests go after the take followed again, in their order; that take stopped, they are paused again.
test('(0.6.478) the page reloaded during a take: « Reprendre » of the window, they go after it', async () => {
  /** A tab that made A and queued `queued`, reloaded while A is made: the page that follows A again. */
  async function reloaded(queued) {
    const kept = { queueStorage: tabStore(), tab: 'onglet-1' },
      first = await queueStudio({ extra: kept });
    try {
      first.type('A');
      first.press();
      await until(() => first.takes.length === 1);
      for (const prompt of queued) {
        first.type(prompt);
        first.press();
      }
    } finally {
      first.restore();
    }
    const again = await queueStudio({ extra: kept });
    again.studio.followAgain();
    return again;
  }
  const record = { id: 'r9', conversationId: 'c1', prompt: 'A', outputs: [{ take: 9, originalUrl: '/r9' }] };
  const page = await reloaded(['B', 'C']);
  try {
    const { takes } = page;
    // Why, and « Reprendre · 2 » lit, under the settings too: the button of the Studio says « En cours » meanwhile.
    const [part] = page.studio.queueView();
    assert.deepEqual(
      [part.conversation, part.why, part.foot.label, part.foot.held, part.foot.tip, part.held],
      [
        'c1',
        'Page rechargée : les 2 demandes attendent « Reprendre ».',
        'Reprendre · 2',
        false,
        'Reprendre la file : les 2 demandes partiront après la prise en cours, dans l’ordre',
        '',
      ],
    );
    // Under the settings, its foot and why: the line under the screen says the take meanwhile.
    const [lying] = page.studio.queueView({ docked: true });
    assert.deepEqual([lying.foot.label, lying.why], ['Reprendre · 2', part.why]);
    // Pressed: they wait for their turn, nothing goes before the end of the take; the Chat waits for them.
    page.studio.queueResume('c1');
    assert.deepEqual(
      [page.tiles(), takes.length, page.studio.queued(), page.studio.queueHolds(), page.studio.queueView()[0].foot],
      [[['En attente 2', 'C'], ['En attente 1', 'B']], 0, 2, true, null],
    );
    page.runs.unshift(record);
    await page.studio.settled({ record });
    await until(() => takes.length === 1);
    assert.deepEqual([page.asks(), page.tiles(), page.label()], [['B'], [['En attente 1', 'C']], 'Créer ensuite']);
    page.finish();
    await until(() => takes.length === 2);
    page.finish();
    await until(() => !page.studio.holds());
    assert.deepEqual([page.asks(), page.tiles()], [['B', 'C'], []]);
  } finally {
    page.restore();
  }
  // The take stopped meanwhile (« Arrêter »): paused again, nothing goes; « Vider la file » of the window empties it.
  const stopped = await reloaded(['B']);
  try {
    stopped.studio.queueResume('c1');
    await stopped.studio.settled({ error: 'Génération arrêtée.' });
    await settle();
    const [part] = stopped.studio.queueView();
    assert.deepEqual(
      [stopped.takes.length, stopped.tiles(), part.why, part.stopped, part.foot.label, stopped.label()],
      [0, [['En pause 1', 'B']], 'Génération arrêtée.', true, 'Reprendre · 1', 'Reprendre · 1'],
    );
    assert.equal(stopped.studio.queueView({ docked: true })[0].foot, null);
    stopped.studio.queueClear('c1');
    assert.deepEqual([stopped.tiles(), stopped.studio.queueView(), stopped.label()], [[], [], 'Créer']);
  } finally {
    stopped.restore();
  }
});

// No take yet, or none of the kind the Sortie keeps: drawn all the same.
test('(0.6.466, B2) a project with no take of the kind shown: « EN COURS » and what waits are drawn', async () => {
  // (0.6.600) The take being made is first in the Prises of the page (the Sortie before), its number already; what
  // waits is in the window at the bottom right.
  const coming = page =>
      prises(page)
        .filter(tile => tile.className.includes('is-coming'))
        .map(tile => tile.attributes['aria-label']),
    none = page => page.studio.bobine().desk().find('montage-none').map(line => line.textContent);
  const page = await queueStudio({ runs: [] });
  try {
    const { takes } = page;
    assert.deepEqual([none(page), coming(page)], [['Aucune prise dans ce projet.'], []]);
    page.type('un phare');
    page.press();
    await until(() => takes.length === 1);
    page.type('un bateau');
    page.press();
    assert.deepEqual(
      [none(page), coming(page), page.tiles()],
      [[], ['Prise 1, en cours de création'], [['En attente 1', 'un bateau']]],
    );
  } finally {
    page.restore();
  }
  // Only a video in the project, the Prises showing the images (« Images » of their « Tout ⌄ »): the same.
  const clip = {
    id: 'v1',
    conversationId: 'c1',
    mediaType: 'video',
    prompt: 'la mer',
    outputs: [{ take: 1, originalUrl: '/v1.mp4' }],
  };
  const other = await queueStudio({ runs: [clip] });
  try {
    const { takes } = other;
    await settle();
    other.mode('image');
    const desk = other.studio.bobine().desk();
    desk.find('montage-sort')[0].onclick();
    desk.find('montage-filter').find(pill => pill.children[0]?.textContent === 'Images').onclick();
    assert.deepEqual([none(other), coming(other)], [['Aucune prise de ce type.'], []]);
    other.type('un phare');
    other.press();
    await until(() => takes.length === 1);
    assert.deepEqual([none(other), coming(other)], [[], ['Prise 2, en cours de création']]);
  } finally {
    other.restore();
  }
});

// The queue for the page: ■ of the Chat between two requests (stopQueue).
test('(0.6.466) a conversation deleted takes its requests (forgetQueue); ■ of the Chat pauses them', async () => {
  const page = await queueStudio({}, route =>
    route === 'tools/job' ? () => (page.studio.stopQueue(), { id: 'j1', state: 'running' }) : undefined,
  );
  const { takes, restore } = page;
  try {
    page.type('A');
    page.press();
    await until(() => takes.length === 1);
    for (const prompt of ['B', 'C']) {
      page.type(prompt);
      page.press();
    }
    page.studio.forgetQueue('c2');
    assert.equal(page.tiles().length, 2);
    page.studio.forgetQueue('c1');
    assert.deepEqual([page.tiles(), page.studio.queued()], [[], 0]);
    // Every conversation deleted (the history emptied): the same.
    page.type('D');
    page.press();
    page.studio.forgetQueue(null);
    assert.deepEqual(page.tiles(), []);
    // ■ of the Chat between two requests (the card still taken, no take on the server to stop): paused.
    page.type('E');
    page.press();
    page.finish();
    await until(() => takes.length === 2);
    page.finish(refusedByCard());
    await until(() => !page.studio.holds());
    await settle();
    assert.deepEqual(
      [takes.length, page.tiles(), page.label(), page.line()],
      [2, [['En pause 1', 'E']], 'Reprendre · 1', 'Génération arrêtée. La demande de la file attend « Reprendre ».'],
    );
  } finally {
    restore();
  }
});

// Such a take writes in the form. The Bobine waits for the queue of the Studio, greyed with why, free once it is
// paused.
test('(0.6.466) no « Créer ensuite » during a take of the Chat or of the Bobine', async () => {
  const { clip: chatClip, request } = proposalOf({ prompt: 'Un phare dans la tempête' });
  let take = null;
  const chat = await queueStudio({
    tools: { ...lookModels(), create_video: [chatClip] },
    extra: { making: () => take },
  });
  const held = page => [
    page.go().className.includes('is-next'),
    page.label().startsWith('Créer ensuite'),
    page.page['studio-kinds'].children.map(tab => tab.disabled),
  ];
  try {
    chat.type('un bateau');
    take = chatTakeOf(request);
    chat.studio.watch();
    assert.deepEqual(held(chat), [false, false, [true, true, true, true]]);
    chat.press();
    chat.keys();
    await settle();
    assert.deepEqual([chat.tiles(), chat.studio.queued(), chat.takes.length], [[], 0, 0]);
  } finally {
    chat.restore();
  }
  const photo = {
    id: 'p1',
    conversationId: 'c0',
    mediaType: 'image',
    prompt: 'Un pêcheur',
    parameters: {},
    outputs: [{ take: 3, originalUrl: '/media/p1', thumbUrl: '/thumb/p1' }],
  },
    stored = {
      schemaVersion: 1, id: 'm1', name: 'Film', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
      plans: [
        {
          id: 'a',
          kind: 'video',
          todo: { prompt: 'Il lève les yeux.' },
          from: 0,
          to: 5,
          frame: 'fit',
          volume: 1,
          photos: { start: { conversationId: 'c0', runId: 'p1', output: 0 } },
        },
      ],
      createdAt: '2026-11-20T03:00:00.000Z',
      updatedAt: '2026-11-20T03:00:00.000Z',
    };
  const montages = route =>
    route === 'montages/save'
      ? body => ({ ...body.montage, createdAt: 'a', updatedAt: 'b' })
      : /^montages\/[^/]+\/m1$/.test(route)
        ? () => stored
        : /^montages\/[^/]+$/.test(route)
          ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
          : undefined;
  // (0.6.461) The models of the bobine: the panel shows its take with the model of its family.
  const video = ltxBobine();
  const page = await queueStudio({ runs: [photo], video }, montages);
  try {
    const { body, takes } = page,
      desk = page.studio.bobine().desk();
    await until(() => desk.find('montage-piece').length === 1);
    // (0.6.600) The take to create chosen on the timeline, set in the panel of creation: « Créer » there makes it.
    desk.find('montage-piece')[0].onclick({ detail: 1 });
    // A take of the Bobine: the form is its own meanwhile; no « Créer ensuite », nothing asked by its keys.
    body.find('studio-go')[0].onclick();
    await until(() => takes.length === 1);
    assert.deepEqual([takes[0].verb, takes[0].args.prompt], ['create_video', 'Il lève les yeux.']);
    assert.deepEqual(held(page), [false, false, [true, true, true, true]]);
    page.press();
    page.keys();
    await settle();
    assert.deepEqual([page.tiles(), page.studio.queued(), takes.length], [[], 0, 1]);
  } finally {
    page.restore();
  }
});

// (0.6.600) A take of the bobine set in the panel while a take of the Studio is made never goes into its queue (it would
// be made outside the bobine): « Créer » waits, greyed, and says why, as the « Créer » of the bobine did.
test('(0.6.600) a take of the bobine set in the panel never goes into the queue of the Studio', async () => {
  const photo = { id: 'p1', conversationId: 'c0', mediaType: 'image', prompt: 'Un pêcheur', parameters: {}, outputs: [{ take: 3, originalUrl: '/media/p1', thumbUrl: '/thumb/p1' }] },
    stored = {
      schemaVersion: 1, id: 'm1', name: 'Film', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
      plans: [{ id: 'a', kind: 'video', todo: { prompt: 'Il lève les yeux.' }, from: 0, to: 5, frame: 'fit', volume: 1, photos: { start: { conversationId: 'c0', runId: 'p1', output: 0 } } }],
      createdAt: '2026-11-20T03:00:00.000Z',
      updatedAt: '2026-11-20T03:00:00.000Z',
    },
    montages = route =>
      route === 'montages/save'
        ? body => ({ ...body.montage, createdAt: 'a', updatedAt: 'b' })
        : /^montages\/[^/]+\/m1$/.test(route)
          ? () => stored
          : /^montages\/[^/]+$/.test(route)
            ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
            : undefined,
    video = ltxBobine();
  const page = await queueStudio({ runs: [photo], video }, montages);
  try {
    const { takes } = page,
      desk = page.studio.bobine().desk();
    await until(() => desk.find('montage-piece').length === 1);
    // A take of the Studio, a request after it; then the take of the bobine set in the panel.
    page.type('un phare');
    page.press();
    await until(() => takes.length === 1);
    page.type('un bateau');
    page.press();
    desk.find('montage-piece')[0].onclick({ detail: 1 });
    page.studio.busyChanged();
    assert.equal(page.go().disabled, true);
    assert.match(page.go().title, /1 demande en file : attendez sa fin, ou arrêtez-la\./);
    page.press();
    await settle();
    assert.deepEqual(page.tiles(), [['En attente 1', 'un bateau']]);
  } finally {
    page.restore();
  }
});

// Left, the next request is asked.
test('(0.6.466, D7) the page Agrandir while its take is made: « Générer ensuite » greyed, not queued', async () => {
  const seedvr = {
    id: 'sv',
    name: 'Upscale SeedVR2',
    media: 'image',
    verb: 'upscale',
    roles: { source: { count: 1, media: ['image'], required: true } },
    settings: [],
    finish: { key: 'scale', choices: [2, 4], standard: 2 },
  },
    still = {
      id: 'a',
      conversationId: 'c1',
      prompt: 'un phare',
      outputs: [{ originalUrl: '/a.png', take: 1, width: 1024, height: 1024 }],
    };
  const page = await queueStudio({ tools: { ...lookModels(), upscale: [seedvr] }, runs: [still] }, route =>
    route === 'tools/actions' ? () => ({ upscale: ['image'] }) : undefined,
  );
  const { body, said, takes, restore } = page;
  try {
    await settle();
    page.mode('image');
    body.find('studio-bar-acts')[0].find('output-action-upscale')[0].onclick();
    page.press();
    await until(() => takes.length === 1);
    const why = 'Agrandir ne se met pas en file : attendez la fin de la génération en cours.';
    assert.deepEqual(
      [takes[0].verb, page.label(), page.go().disabled, page.go().title],
      ['upscale', 'Créer ensuite', true, why],
    );
    page.press();
    await settle();
    assert.deepEqual([said.at(-1), page.tiles()], [why, []]);
    // Its page left: an image of its own, asked after it.
    body.find('studio-finish')[0].find('studio-slot-remove')[0].onclick();
    page.type('un bateau');
    page.press();
    assert.deepEqual(page.tiles(), [['En attente 1', 'un bateau']]);
    page.finish();
    await until(() => takes.length === 2);
    assert.deepEqual([takes[1].verb, takes[1].args.prompt], ['create_image', 'un bateau']);
  } finally {
    restore();
  }
});

// (0.6.480, merged with the queue) The model of Image not on this computer, a take of Vidéo made: « Générer ensuite »
// over it, greyed with why, between two requests too (« Télécharger » came there for a moment). Paused: « Télécharger »
// in the glass, what it lacks above it, and « Reprendre · 1 » with why at the foot of the window; the keys of
// « Générer » resume nothing and download nothing.
test('(0.6.480, queue) a model not on this computer in hand: no « Générer ensuite » on « Télécharger »', async () => {
  const tools = lookModels();
  tools.create_image = [absentModel('h3', 'MiniMax H3 Omni')];
  // (The page busy a moment between two requests, freeAgain: what the Studio shows then stays to be looked at.)
  let busy = '';
  const page = await queueStudio({ tools, extra: { blocked: () => busy } });
  const { body, said, takes, asked, restore } = page;
  const why = 'MiniMax H3 Omni n’est pas sur cet ordinateur : téléchargez-le d’abord.',
    under = () => body.find('studio-under')[0].children.map(line => [line.className, line.textContent]);
  try {
    page.mode('video');
    page.type('A');
    page.press();
    await until(() => takes.length === 1);
    for (const prompt of ['B', 'C']) {
      page.type(prompt);
      page.press();
    }
    // Image in hand meanwhile: « Générer ensuite », greyed with why; pressed, it says it and queues nothing.
    page.mode('image');
    page.type('un phare');
    assert.deepEqual(
      [page.label(), page.go().disabled, page.go().title, body.find('studio-get').length],
      ['Créer ensuite', true, why, 0],
    );
    page.press();
    await settle();
    assert.deepEqual([said.at(-1), page.tiles().length], [why, 2]);
    // Between A and B: « Générer ensuite » stays, its bar waiting; never « Télécharger ».
    busy = 'Ouverture de la conversation…';
    page.finish();
    await settle();
    assert.deepEqual([takes.length, page.label(), body.find('studio-get').length], [1, 'Créer ensuite', 0]);
    busy = '';
    await until(() => takes.length === 2);
    // B stopped, C paused: « Télécharger · 17,7 Go » in the glass, what it lacks above it, never « Reprendre » there.
    body.find('studio-stop')[0].onclick();
    await until(() => !page.studio.holds());
    await settle();
    assert.deepEqual(
      [labelOf(body.find('studio-get')[0]), body.find('studio-clear').length, under()],
      ['Télécharger · 17,7 Go', 0, [['studio-absent-line', 'MiniMax H3 Omni n’est pas sur cet ordinateur.']]],
    );
    // Under the settings, the window says why and offers « Reprendre · 1 » (« Génération arrêtée. » said once).
    const [lying] = page.studio.queueView({ docked: true });
    assert.deepEqual(
      [lying.why, lying.foot?.label, lying.foot?.held, lying.groups.map(group => group.word)],
      ['Génération arrêtée.', 'Reprendre · 1', false, ['En pause']],
    );
    // The keys of « Générer »: why, in the bubble of « Télécharger »; nothing resumed, nothing downloaded.
    page.keys();
    await settle();
    assert.deepEqual(
      [said.at(-1), asked.filter(([route]) => route === 'downloads/start').length, takes.length, page.tiles()],
      [why, 0, 2, [['En pause 1', 'C']]],
    );
    // « Reprendre » of the window: C goes, with its own model (Clip, there); « Télécharger » again at its end.
    page.studio.queueResume(lying.conversation);
    await until(() => takes.length === 3);
    assert.deepEqual(
      [page.asks(), page.label(), body.find('studio-get').length],
      [['A', 'B', 'C'], 'Créer ensuite', 0],
    );
    page.finish();
    await until(() => !page.studio.holds());
    await settle();
    assert.deepEqual([labelOf(body.find('studio-get')[0]), page.tiles()], ['Télécharger · 17,7 Go', []]);
  } finally {
    restore();
  }
});

// (0.6.480, merged with the queue) A request of the queue whose model is not on this computer any more (its files taken
// away since it was asked, the tools read again): never sent, said on its line, and the next one goes. Said so by the
// server (the tools read before still had it): its download offered and no plan, never sent on to be made.
test('(0.6.480, queue) a request whose model is not here any more: said on its line, the next one goes', async () => {
  const gone = 'Krea 2 n’est pas sur cet ordinateur : téléchargez-le d’abord.',
    sent = asked => asked.filter(([route, body]) => route === 'tools/action' && !body?.estimate).length;
  const tools = lookModels(),
    page = await queueStudio({ tools });
  try {
    const { takes } = page;
    page.type('A');
    page.press();
    await until(() => takes.length === 1);
    page.type('B');
    page.press();
    page.mode('video');
    page.type('C');
    page.press();
    // Krea 2 taken away meanwhile (Paramètres › Modèles): the tools read again say it not on this computer.
    tools.create_image = [absentModel('k', 'Krea 2')];
    page.studio.invalidate({ tools: true });
    await page.studio.prefetch();
    page.finish();
    await until(() => takes.length === 2);
    assert.deepEqual([page.asks(), page.tiles(), sent(page.asked)], [['A', 'C'], [['Échec', gone]], 2]);
  } finally {
    page.restore();
  }
  let stale = false;
  const late = await queueStudio({}, route =>
    route === 'tools/action' && stale
      ? () => ({ requestId: 'm', workflowName: 'Krea 2', missing: absentModel('k', 'Krea 2').missing })
      : undefined,
  );
  try {
    const { takes } = late;
    late.type('A');
    late.press();
    await until(() => takes.length === 1);
    late.type('B');
    late.press();
    stale = true;
    late.finish();
    await until(() => !late.studio.holds());
    await settle();
    assert.deepEqual([late.asks(), late.tiles(), sent(late.asked)], [['A'], [['Échec', gone]], 2]);
  } finally {
    late.restore();
  }
});

// (0.6.480, merged with the queue) The page reloaded while the engine starts (Moodix launched again): what waited comes
// back paused; under « Le moteur démarre… » the window says why and its « Reprendre » is greyed, and asked all the same
// nothing is sent. The engine ready: « Reprendre · 1 » on the button of the Studio, and pressed, the request goes.
test('(0.6.480, queue) the engine that starts: « Reprendre » of the window greyed with why, nothing sent', async () => {
  const kept = { queueStorage: tabStore(), tab: 'onglet-1' },
    first = await queueStudio({ extra: kept });
  try {
    first.type('A');
    first.press();
    await until(() => first.takes.length === 1);
    first.type('B');
    first.press();
  } finally {
    first.restore();
  }
  // Every model said not ready while the engine starts, as the server says it.
  const tools = lookModels(),
    ready = on => {
      for (const model of Object.values(tools).flat())
        if (on) delete model.unavailable;
        else model.unavailable = 'Le moteur de génération démarre…';
    };
  ready(false);
  let engine = { state: 'starting' };
  const page = await queueStudio({ extra: kept, tools, engine: () => engine });
  const ENGINE = 'Le moteur de génération démarre.';
  try {
    const { body, takes, notices } = page;
    assert.deepEqual([body.find('studio-engine-go').length, body.find('studio-go').length], [1, 0]);
    const [lying] = page.studio.queueView({ docked: true });
    assert.deepEqual(
      [lying.why, lying.held, lying.foot?.label, lying.foot?.held, lying.foot?.tip],
      ['Page rechargée : la demande attend « Reprendre ».', ENGINE, 'Reprendre · 1', true, ENGINE],
    );
    // Asked all the same (the keys of the Studio, « Reprendre » of the window): nothing sent, nothing failed, why said.
    page.keys();
    page.studio.queueResume(lying.conversation);
    await settle();
    assert.deepEqual(
      [page.asked.filter(([route]) => route === 'tools/action').length, takes.length, page.tiles(), notices.at(-1)],
      [0, 0, [['En pause 1', 'B']], ENGINE],
    );
    // Ready: the Studio whole, « Reprendre · 1 » on its button, no foot in the window under its settings.
    engine = null;
    ready(true);
    page.studio.invalidate({ tools: true });
    await page.studio.prefetch();
    assert.deepEqual([page.label(), page.studio.queueView({ docked: true })[0].foot], ['Reprendre · 1', null]);
    page.press();
    await until(() => takes.length === 1);
    assert.deepEqual(page.asks(), ['B']);
  } finally {
    page.restore();
  }
});

// (0.6.501) A model not on this computer in hand, the take of the queue stopped, then « Vider la file » or the cross
// of each line: the line above the buttons keeps saying what the model lacks. « Génération arrêtée. » came back there
// alone once nothing waited, over « Télécharger », though nothing of this page had stopped (a video of the queue).
test('(0.6.501, queue) emptied under « Télécharger »: what the model lacks is said, not the stop', async () => {
  const lacks = [['studio-absent-line', 'MiniMax H3 Omni n’est pas sur cet ordinateur.']];
  for (const emptied of ['Vider la file', 'les croix']) {
    const tools = lookModels();
    tools.create_image = [absentModel('h3', 'MiniMax H3 Omni')];
    const page = await queueStudio({ tools });
    const { body, takes } = page,
      under = () => body.find('studio-under')[0].children.map(line => [line.className, line.textContent]),
      get = () => labelOf(body.find('studio-get')[0]);
    try {
      page.mode('video');
      page.type('A');
      page.press();
      await until(() => takes.length === 1);
      for (const prompt of ['B', 'C']) {
        page.type(prompt);
        page.press();
      }
      page.mode('image');
      body.find('studio-stop')[0].onclick();
      await until(() => !page.studio.holds());
      await settle();
      assert.deepEqual([get(), under(), page.tiles().length], ['Télécharger · 17,7 Go', lacks, 2]);
      if (emptied === 'Vider la file') page.studio.queueClear('c1');
      else for (const line of page.rows()) page.studio.queueRemove(line.id);
      assert.deepEqual([page.tiles(), get(), under()], [[], 'Télécharger · 17,7 Go', lacks], emptied);
    } finally {
      page.restore();
    }
  }
  // Krea 2 there: the stop is said as before once the queue is emptied (only « Télécharger » leaves it out).
  const page = await queueStudio();
  const { body, takes } = page,
    under = () => body.find('studio-under')[0].children.map(line => [line.className, line.textContent]);
  try {
    page.type('A');
    page.press();
    await until(() => takes.length === 1);
    page.type('B');
    page.press();
    body.find('studio-stop')[0].onclick();
    await until(() => !page.studio.holds());
    await settle();
    page.studio.queueClear('c1');
    assert.deepEqual([page.tiles(), page.label(), under()], [[], 'Créer', [['studio-error', 'Génération arrêtée.']]]);
  } finally {
    page.restore();
  }
});

// (0.6.501, queue) Where the window at the bottom right lies in the Studio (queueDock), with where the settings end
// and where the Sortie begins, from the foot of the page: its pill keeps off both (work-miniature.mjs). Measured at
// 1280 × 720, a model not on this computer in hand: 22 px under the settings, and the pill covered 6 px of them.
test('(0.6.501, queue) the window in the Studio: where its settings end and where its Sortie begins', async () => {
  const rects = {
      '.studio-block.is-settings': { left: 988, top: 120, width: 268, height: 369.5, bottom: 489.5 },
      '.studio-block.is-preview': { left: 342, top: 120, width: 628, height: 407.5, right: 970, bottom: 527.5 },
      '.studio-block.is-output': { left: 24, top: 541.5, width: 1232, height: 160.5, bottom: 702 },
    },
    querySelector = selector => {
      const rect = rects[selector.replace('#studio-view ', '')];
      return rect ? { getBoundingClientRect: () => rect } : null;
    };
  const page = await studioPage(lookModels(), {}, { querySelector });
  try {
    globalThis.document.documentElement = { clientHeight: 720 };
    const dock = { left: 988, width: 268, bottom: 193, room: 22, over: 407, under: 230 };
    assert.deepEqual(page.studio.queueDock(), { ...dock, floor: 179 });
    // Its Sortie not drawn: where the settings end, alone.
    delete rects['.studio-block.is-output'];
    assert.deepEqual(page.studio.queueDock(), dock);
  } finally {
    page.restore();
  }
});

/**
 * (0.6.501) A Studio of MOSS Image (it reads boxes) and Krea 2 (it does not), Clip and Bruitages (lookModels), opened
 * on a take of MOSS Image made with two boxes: its caption in the prompt, its boxes on their piece. `made(prompt)`: the
 * layout MOSS Image reads for that prompt and those boxes, at 1024 × 1024. `absent`: MOSS Image not on this computer.
 */
function boxesStudio(layoutPrompt, { absent = false } = {}) {
  const tools = lookModels(),
    [krea] = tools.create_image,
    own = { family: 'moss', layout: true, roles: {}, inputs: {}, settings: [] },
    moss = absent ? absentModel('m', 'MOSS Image', own) : { ...krea, ...own, id: 'm', name: 'MOSS Image' },
    size = { width: 1024, height: 1024 },
    boxes = [
      { x: 0.25, y: 0.0625, w: 0.5, h: 0.125, label: 'text', caption: 'Large dark-blue title.', text: 'EXPLORE' },
      { x: 0.3125, y: 0.3125, w: 0.375, h: 0.5, label: 'object', caption: 'A flat blue mountain illustration.' },
    ],
    made = prompt => layoutPrompt(prompt, boxes, size);
  tools.create_image = [moss, krea];
  const record = {
    id: 'poster',
    conversationId: 'c1',
    workflowId: 'm',
    mediaType: 'image',
    prompt: made('A minimalist travel poster.'),
    parameters: { seed: 418920355, ...size },
    outputs: [{ originalUrl: '/poster.png', take: 6, ...size }],
  };
  return { tools, record, made };
}
/** (0.6.501) What MOSS Image reads of a prompt: one JSON object (never a JSON of JSON), its caption, its boxes. */
const layoutRead = prompt => {
  const layout = JSON.parse(prompt);
  return [typeof layout, layout.summary?.caption, layout.items?.length];
};

// (0.6.501, queue × boxes) The queue of the Studio and the boxes of MOSS Image (0.6.477) met in 0.6.499: a request
// asked with boxes keeps them until it goes, its prompt their layout, once, Krea 2 in hand by then; its line, its
// bubble and the name of its conversation say their caption; one that failed comes back with them on their piece,
// their caption in the prompt (never the JSON), and goes again the same. Seen right on 27/11: kept as they are.
test('(0.6.501, queue) a request with boxes: kept until it goes, sent once as their layout, given back', async () => {
  const { layoutPrompt } = await import('../public/layout-boxes.mjs');
  const { conversationTitle } = await import('../public/transcript.mjs');
  const { tools, record, made } = boxesStudio(layoutPrompt),
    worked = [],
    page = await queueStudio({ tools, runs: [record], extra: { onWork: (id, prompt) => id && worked.push(prompt) } });
  const { body, takes } = page,
    count = () => body.find('studio-boxes-count')[0]?.textContent,
    off = () => /is-off/.test(body.find('studio-boxes')[0]?.className ?? ''),
    model = id => {
      const chosen = body.find('studio-model-pick')[0];
      chosen.value = id;
      chosen.onchange();
    };
  try {
    // Opened on the take made with boxes: its caption in the prompt, its two boxes on their piece.
    assert.deepEqual([page.prompt().value, count(), off()], ['A minimalist travel poster.', '2', false]);
    page.press();
    await until(() => takes.length === 1);
    assert.deepEqual([takes[0].args.workflow, takes[0].args.prompt], ['m', record.prompt]);
    // The name its conversation is given (app.js, conversationTitle): the caption, never the JSON.
    assert.deepEqual(worked.map(prompt => conversationTitle(prompt)), ['A minimalist travel poster.']);
    // While it is made: B with the same boxes (« Générer ensuite »), then C with Krea 2 in hand, which reads none.
    page.type('A travel poster at dusk.');
    page.press();
    model('k');
    page.type('un phare');
    page.press();
    const [b, c] = page.rows();
    assert.deepEqual(
      [b.prompt, b.what.split(' · ')[0], b.tip, c.prompt, c.what.split(' · ')[0]],
      ['A travel poster at dusk.', 'MOSS Image', `Image · ${b.what}\nA travel poster at dusk.`, 'un phare', 'Krea 2'],
    );
    // A made: B goes with MOSS Image and its layout, Krea 2 in hand meanwhile; then C, its prompt alone.
    page.finish();
    await until(() => takes.length === 2);
    assert.deepEqual([takes[1].args.workflow, takes[1].args.prompt], ['m', made('A travel poster at dusk.')]);
    assert.deepEqual(layoutRead(takes[1].args.prompt), ['object', 'A travel poster at dusk.', 2]);
    page.finish();
    await until(() => takes.length === 3);
    assert.deepEqual([takes[2].args.workflow, takes[2].args.prompt], ['k', 'un phare']);
    // D, MOSS Image chosen again, its boxes with it: made after C, it fails, its line says why.
    model('m');
    page.type('A poster in the rain.');
    page.press();
    page.finish();
    await until(() => takes.length === 4);
    page.finish({ error: 'Mémoire vidéo insuffisante.' });
    await until(() => !page.studio.holds());
    await settle();
    const [d] = page.rows();
    assert.deepEqual([page.tiles(), d.prompt], [[['Échec', 'Mémoire vidéo insuffisante.']], 'A poster in the rain.']);
    // Given back by a click, Krea 2 and another prompt in hand meanwhile: MOSS Image, its caption in the prompt, its
    // two boxes on their piece; « Générer » sends their layout again.
    model('k');
    page.type('autre chose');
    page.studio.queueTakeBack(d.id);
    assert.deepEqual(
      [body.find('studio-model-pick')[0].value, page.prompt().value, count(), off(), page.tiles()],
      ['m', 'A poster in the rain.', '2', false, []],
    );
    page.press();
    await until(() => takes.length === 5);
    assert.deepEqual([takes[4].args.workflow, takes[4].args.prompt], ['m', made('A poster in the rain.')]);
  } finally {
    page.restore();
  }
});

// (0.6.501, queue × boxes) « × 3 » with boxes: each try their layout, a seed of its own. The page reloaded meanwhile:
// what its tab kept (their layout once, their caption on the line) comes back paused, named by their caption, and
// « Reprendre » sends their layout as it was asked. Seen right on 27/11.
test('(0.6.501, queue) « × 3 » with boxes, and requests with boxes kept in the tab through a reload', async () => {
  const { layoutPrompt } = await import('../public/layout-boxes.mjs');
  const { tools, record, made } = boxesStudio(layoutPrompt),
    kept = { queueStorage: tabStore(), tab: 'onglet-1' },
    poster = record.prompt,
    dusk = made('A travel poster at dusk.'),
    first = await queueStudio({ tools, runs: [record], extra: kept });
  let seeds;
  try {
    const { body, takes } = first;
    // « 3 » (0.6.600: « + » of « − 1 + » twice).
    body.find('studio-tries')[0].children[2].onclick();
    body.find('studio-tries')[0].children[2].onclick();
    body.find('studio-more-pill')[0].onclick();
    const seed = body.find('studio-seed')[0].children[1];
    seed.value = '42';
    seed.oninput();
    first.press();
    await until(() => takes.length === 1);
    first.type('A travel poster at dusk.');
    first.press();
    first.finish();
    await until(() => takes.length === 2);
    seeds = takes.map(take => take.args.seed);
    assert.deepEqual([takes.map(take => take.args.prompt), seeds[0], seeds[1] !== 42], [[poster, poster], 42, true]);
    const saved = JSON.parse(kept.queueStorage.getItem('moodix.file')).entries;
    assert.deepEqual(
      saved.map(entry => [entry.state, entry.label.prompt, entry.wanted.args.prompt, entry.look.draft.boxes.length]),
      [
        ['running', 'A minimalist travel poster.', poster, 2],
        ['waiting', 'A travel poster at dusk.', dusk, 2],
      ],
    );
  } finally {
    first.restore();
  }
  // Reloaded during the second try: the third one and B (« × 3 » too) paused, named by their caption.
  const again = await queueStudio({ tools, runs: [record], extra: kept });
  try {
    const { takes } = again;
    assert.deepEqual(
      [again.rows().map(line => [line.prompt, line.tries]), again.label()],
      [
        [
          ['A minimalist travel poster.', 1],
          ['A travel poster at dusk.', 3],
        ],
        'Reprendre · 2',
      ],
    );
    // « Reprendre »: the third try of A, its layout and a seed of its own; then the three of B, their layout each.
    again.press();
    await until(() => takes.length === 1);
    assert.deepEqual([takes[0].args.prompt, seeds.includes(takes[0].args.seed)], [poster, false]);
    for (let at = 2; at <= 4; at++) {
      again.finish();
      await until(() => takes.length === at);
    }
    assert.deepEqual(takes.slice(1).map(take => take.args.prompt), [dusk, dusk, dusk]);
    assert.equal(new Set(takes.slice(1).map(take => take.args.seed)).size, 3);
    assert.deepEqual(layoutRead(takes[3].args.prompt), ['object', 'A travel poster at dusk.', 2]);
  } finally {
    again.restore();
  }
});

// (0.6.501, queue × boxes × a model not on this computer) MOSS Image not on this computer, its boxes on their piece,
// a queue paused: « Télécharger » in the place of « Reprendre », what it lacks above it, « Reprendre · 1 » at the
// foot of the window; the boxes kept as they are (their piece, their caption in the prompt); its keys neither resume
// the queue nor download the model.
test('(0.6.501, queue) MOSS Image absent, its boxes posed, a queue paused: nothing lost, nothing sent', async () => {
  const { layoutPrompt } = await import('../public/layout-boxes.mjs');
  const { tools, record } = boxesStudio(layoutPrompt, { absent: true }),
    page = await queueStudio({ tools, runs: [record] });
  const { body, takes, said } = page,
    under = () => body.find('studio-under')[0].children.map(line => [line.className, line.textContent]),
    why = 'MOSS Image n’est pas sur cet ordinateur : téléchargez-le d’abord.';
  try {
    page.mode('video');
    page.type('A');
    page.press();
    await until(() => takes.length === 1);
    page.type('B');
    page.press();
    body.find('studio-stop')[0].onclick();
    await until(() => !page.studio.holds());
    await settle();
    page.mode('image');
    const chosen = body.find('studio-model-pick')[0];
    chosen.value = 'm';
    chosen.onchange();
    assert.deepEqual(
      [
        labelOf(body.find('studio-get')[0]),
        under(),
        page.prompt().value,
        body.find('studio-boxes-count')[0]?.textContent,
        body.find('studio-clear').length,
      ],
      [
        'Télécharger · 17,7 Go',
        [['studio-absent-line', 'MOSS Image n’est pas sur cet ordinateur.']],
        'A minimalist travel poster.',
        '2',
        0,
      ],
    );
    const [lying] = page.studio.queueView({ docked: true });
    assert.deepEqual([lying.foot?.label, lying.foot?.held], ['Reprendre · 1', false]);
    page.keys();
    await settle();
    assert.deepEqual(
      [said.at(-1), page.asked.filter(([route]) => route === 'downloads/start').length, takes.length, page.tiles()],
      [why, 0, 1, [['En pause 1', 'B']]],
    );
  } finally {
    page.restore();
  }
});

/** (0.6.503) A Studio reloaded with the request « B » paused (as above), its models as `patch` makes them. */
async function pausedB(patch, engine) {
  const kept = { queueStorage: tabStore(), tab: 'onglet-1' },
    first = await queueStudio({ extra: kept });
  try {
    first.type('A');
    first.press();
    await until(() => first.takes.length === 1);
    first.type('B');
    first.press();
  } finally {
    first.restore();
  }
  const tools = lookModels();
  for (const model of Object.values(tools).flat()) Object.assign(model, patch(model));
  return queueStudio({ extra: kept, tools, engine: () => engine });
}

// (0.6.503) The engine installed the first time (« Préparation du moteur » of a download, minutes, which app.js now
// reads: refreshStatus): « Reprendre » of the window greyed with « s’installe », as its screen says it; nothing sent.
test('(0.6.503, queue) the engine being installed: « Reprendre » of the window says so, nothing sent', async () => {
  const INSTALLING = 'Le moteur de génération s’installe.',
    page = await pausedB(
      () => ({ unavailable: 'Le moteur de génération s’installe : quelques minutes, la première fois seulement…' }),
      { state: 'installing' },
    );
  try {
    const [lying] = page.studio.queueView({ docked: true });
    assert.deepEqual([lying.held, lying.foot?.held, lying.foot?.tip], [INSTALLING, true, INSTALLING]);
    page.keys();
    page.studio.queueResume(lying.conversation);
    await settle();
    assert.deepEqual(
      [page.asked.filter(([route]) => route === 'tools/action').length, page.takes.length, page.tiles()],
      [0, 0, [['En pause 1', 'B']]],
    );
    assert.equal(page.notices.at(-1), INSTALLING);
  } finally {
    page.restore();
  }
});

// (0.6.503) Its model lacks only the engine of a new installation (its files all here): its tile says that, never « pas
// sur cet ordinateur »; its model and what it lacks first (the tile of the window cuts its words at two lines).
test('(0.6.503, queue) a request whose model lacks only the engine: its tile says the engine lacks', async () => {
  const engine = { bytes: ENGINE },
    page = await pausedB(
      model => ({
        unavailable: 'Le moteur de génération n’est pas encore installé.',
        missing: { workflowId: model.id, files: [], bytes: 0, left: 0, engine },
      }),
      { state: 'stopped' },
    );
  try {
    const [lying] = page.studio.queueView({ docked: true });
    assert.deepEqual([lying.foot?.label, lying.foot?.held], ['Reprendre · 1', false]);
    page.studio.queueResume(lying.conversation);
    await settle();
    assert.equal(page.asked.filter(([route]) => route === 'tools/action').length, 0);
    assert.deepEqual(page.tiles(), [
      ['Échec', 'Krea 2 : il manque le moteur de génération, téléchargez-le d’abord.'],
    ]);
  } finally {
    page.restore();
  }
});

// (0.6.527) Objets 3D, lot 2: an object in 3D in the Sortie, as on capture 1b of objets-3d-30-11.
const objectTake = {
  id: 'o',
  mediaType: 'object',
  workflowName: 'TRELLIS',
  prompt: 'un champignon',
  parameters: { seed: 1, detail: 'normal' },
  outputs: [{ take: 4, originalUrl: '/objet.glb', pictureUrl: '/objet.png', thumbUrl: '/objet.png' }],
};
const objectTool = { id: 'w', name: 'Image', roles: {}, limits: sizes, direct: true, settings: [] };
objectTool.size = { width: 1024, height: 1024 };
// (0.6.600) In the Prises of the page (the Sortie before): the icon of its kind in place of « 3D ».
test('(0.6.527) an object in the Prises: its picture, never its GLB; the icon of its kind', async () => {
  const picture = { id: 'p', prompt: 'un champignon', outputs: [{ take: 1, originalUrl: '/p.png', width: 1024 }] },
    opened = [],
    image = objectTool;
  const page = await studioPage(
    { create_image: [image] },
    {},
    { runs: [objectTake, picture], viewOutput: record => opened.push(record.id) },
  );
  const { restore } = page;
  try {
    const tile = priseOf(page, 'o');
    assert.deepEqual([tile.dataset.kind, pictureOf(tile).attributes['aria-label']], ['object', 'Prise 4, objet 3D']);
    const [shown] = pictureOf(tile).children;
    assert.deepEqual([shown.tag, shown.src], ['img', '/objet.png']);
    // (0.6.841) Its number alone, the cube in its middle, as in the Archives.
    assert.deepEqual(numberOf(tile), '4');
    assert.deepEqual(tile.find('library-sign')[0].children.map(item => item.glyph), ['cube']);
    // Neither « Animer » nor « Prolonger » in its menu. « Ouvrir » opens its window.
    const menu = takeMenuOf(page, 'o');
    assert.deepEqual(menu.words(), ['Ouvrir', 'Supprimer']);
    menu.entry('Ouvrir').onclick();
    assert.deepEqual(opened, ['o']);
  } finally {
    restore();
  }
});

test('(0.6.528) an object is never on the screen of the Studio nor in a case of an image', async () => {
  const image = {
      id: 'w',
      name: 'Image',
      roles: { source: { count: 1, media: ['image'], many: false } },
      limits: sizes,
      size: { width: 1024, height: 1024 },
      settings: [],
    },
    picture = { id: 'p', conversationId: 'c1', prompt: 'un joueur', outputs: [{ take: 1, originalUrl: '/p.png' }] },
    runs = [picture, { ...objectTake, conversationId: 'c1' }],
    page = await studioPage({ create_image: [image] }, {}, { runs }),
    { body, notices, restore } = page;
  try {
    const slot = () => body.find('studio-slot')[0];
    // Carried into a case of an image, or on the screen: (0.6.600) not carried at all from the Prises (an object goes
    // on no track: refused there, why in its bubble); the case empty, the screen as it was.
    let refused = 0;
    const carried = { preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [], setData() {}, types: [] } },
      tile = priseOf(page, 'o');
    assert.equal(tile.draggable, false);
    tile.ondragstart({ ...carried, preventDefault: () => refused++ });
    slot().ondrop(carried);
    body.find('studio-stage')[0].ondrop(carried);
    assert.deepEqual(
      [refused, /is-filled/.test(slot().className), body.find('studio-frame-object').length],
      [1, false, 0],
    );
    // « Afficher dans le Studio » from elsewhere: refused, nothing of the Studio changed.
    // (0.6.555) Its page Objet 3D shows it now; without a model of that page here, refused with why.
    const none = 'Aucun modèle d’objet 3D n’est prêt : ce média ne peut pas être montré dans le Studio.';
    notices.length = 0;
    page.studio.show(objectTake);
    assert.deepEqual(notices, [none]);
    page.studio.render();
    assert.equal(body.find('studio-look-back').length, 0, 'no « Revenir »: nothing was looked at');
  } finally {
    restore();
  }
});

// (0.6.555) Objets 3D, lot 4: the page Objet 3D of the Studio (captures 1a to 1f of objets-3d-30-11).
const trellisTool = {
  id: 't',
  name: 'TRELLIS',
  media: 'object',
  verb: 'create_object',
  family: 'trellis',
  seeded: true,
  roles: { source: { count: 1, media: ['image'], many: false, required: true } },
  inputs: { source_image: 'source' },
  loras: [],
  settings: [{ key: 'detail', type: 'string', choices: ['light', 'normal', 'fine'], default: 'normal', fixed: true }],
};
const BACKGROUND = 'Le fond de cette image n’est pas uni : prenez une image sur fond uni, ou détourée.';
test('(0.6.555) Objet 3D: no prompt, one image, « Finesse », the object shown; a busy image greyed', async () => {
  const picture = {
      id: 'p',
      conversationId: 'c1',
      prompt: 'un champignon',
      outputs: [{ take: 1, originalUrl: '/p.png' }],
    },
    other = { id: 'q', conversationId: 'c1', prompt: 'un établi', outputs: [{ take: 2, originalUrl: '/q.png' }] },
    made = { ...objectTake, id: 'o', conversationId: 'c1', workflowId: 't', prompt: 'Objet 3D · Prise 2' };
  let refuse = true;
  const page = await studioPage(
    { create_image: [objectTool], create_object: [trellisTool] },
    {
      'tools/action': () => ({ requestId: 'r', approvalToken: 'k', plan: { parameters: { detail: 'normal' } } }),
      'tools/revise': () => ({ requestId: 'r2', approvalToken: 'k2', plan: { parameters: { detail: 'fine' } } }),
      'tools/execute': () => {
        if (refuse) return { id: 'j', state: 'error', error: BACKGROUND };
        page.runs.unshift(made);
        return { id: 'j', state: 'done', record: made };
      },
    },
    { runs: [other, picture] },
  );
  const { body, asked, restore } = page;
  const go = () => body.find('studio-go')[0],
    carried = { preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [], setData() {}, types: [] } },
    // (0.6.600) An image carried from the Prises (the Sortie before).
    put = id => {
      priseOf(page, id).ondragstart(carried);
      body.find('studio-slot')[0].ondrop(carried);
    };
  try {
    page.mode('object');
    assert.equal(body.dataset.mode, 'object');
    // Its prompt greyed and empty, why in its bubble (1d); no wand.
    const field = body.find('studio-prompt-field')[0];
    assert.match(field.className, /is-needless/);
    assert.doesNotMatch(field.className, /has-enrich/);
    assert.equal(field.title, 'TRELLIS n’a pas besoin de prompt : il part de l’image.');
    assert.deepEqual([page.prompt().disabled, page.prompt().value], [true, '']);
    // One case, « Image »; the cube on the empty screen; « Générer » greyed until an image is given (1a).
    assert.deepEqual(body.find('studio-piece-word').map(word => word.textContent), ['Image']);
    assert.ok(body.find('studio-blank')[0].children.some(child => child.glyph === 'cube'));
    assert.match(body.find('studio-frame')[0].className, /is-object/);
    assert.deepEqual([go().disabled, go().title], [true, 'Donnez d’abord une image.']);
    // « Finesse »: three words, « Normale » to begin with, no figure; nothing of it under « ··· » (0.6.600: among the
    // rare lines of the window of the Réglages, where it is with the length).
    const line = () => body.find('studio-detail-line')[0],
      chips = () => line().find('studio-cran');
    assert.equal(line().find('studio-bar-label')[0].textContent, 'Finesse');
    assert.deepEqual(
      chips().map(chip => [chip.children[0].textContent, chip.attributes['aria-checked']]),
      [
        ['Légère', 'false'],
        ['Normale', 'true'],
        ['Fine', 'false'],
      ],
    );
    assert.ok(chips().every(chip => !/\d/.test(chip.title)));
    assert.deepEqual(body.find('studio-set-rare').flatMap(block => block.find('studio-detail-line')), []);
    chips()[2].onclick();
    assert.equal(chips()[2].attributes['aria-checked'], 'true');
    // An image of the Prises in its case: « Créer » lit. Pressed: its image and its fineness, no prompt.
    put('p');
    assert.equal(go().disabled, false);
    await go().onclick();
    await settle();
    const [, action] = asked.find(([route]) => route === 'tools/action');
    assert.deepEqual([action.name, action.arguments], ['create_object', { source: { output: 'p' } }]);
    assert.deepEqual(asked.find(([route]) => route === 'tools/revise')[1].edits, { detail: 'fine' });
    // Refused for its background (1e): « Générer » greyed with why while that image is in its case.
    assert.deepEqual([go().disabled, go().title], [true, BACKGROUND]);
    put('q');
    assert.equal(go().disabled, false);
    put('p');
    assert.equal(go().disabled, true);
    put('q');
    // Made: the object on the whole screen, its picture until its GLB is read, « PRISE 4 » at its top left (1b).
    refuse = false;
    await go().onclick();
    await settle();
    const [shown] = body.find('studio-frame-object');
    assert.ok(shown, 'the object on the screen');
    assert.equal(shown.children[0].src, '/objet.png');
    assert.match(body.find('studio-frame')[0].className, /has-result/);
    assert.equal(body.find('studio-frame-label')[0].textContent, 'PRISE 4');
    // (0.6.600) Under it, « Recentrer la vue » and « Tourner tout seul », waiting for its viewer; no action of a take.
    const [turns] = body.find('studio-object-tools');
    assert.deepEqual(
      turns.children.map(button => [button.attributes['aria-label'], button.disabled]),
      [
        ['Recentrer la vue', true],
        ['Tourner tout seul', true],
      ],
    );
    const acts = body.find('studio-bar-acts')[0].find('output-action');
    assert.ok(acts.every(button => !/output-action-/.test(button.className)));
  } finally {
    restore();
  }
});

test('(0.6.555) « Objet 3D » in the column of an image: the page Objet 3D with that image in its case', async () => {
  const picture = {
    id: 'p',
    conversationId: 'c1',
    prompt: 'un champignon',
    outputs: [{ take: 1, originalUrl: '/p.png' }],
  };
  const page = await studioPage(
    { create_image: [objectTool], create_object: [trellisTool] },
    { 'tools/actions': () => ({ create_object: ['image'] }) },
    { runs: [picture] },
  );
  const { body, restore } = page;
  try {
    assert.equal(body.dataset.mode, 'image');
    await settle();
    page.studio.render();
    await settle();
    const [gesture] = body.find('output-action-object');
    assert.equal(gesture.children.at(-1).textContent, 'Objet 3D');
    assert.equal(gesture.disabled, false);
    gesture.onclick();
    assert.equal(body.dataset.mode, 'object');
    assert.match(body.find('studio-slot')[0].className, /is-filled/);
    assert.equal(body.find('studio-go')[0].disabled, false);
  } finally {
    restore();
  }
});
test('(0.6.722) the reply of LTX 2.5: a case for a sound, a WAV dropped there kept as a take and sent as « dialogue »', async () => {
  const ltx = {
    id: 'l',
    name: 'LTX 2.5',
    verb: 'create_video',
    limits: sizes,
    size: { width: 768, height: 448 },
    settings: [],
    seeded: true,
    roles: {
      start_image: { count: 1, media: ['image'], many: false },
      dialogue: { count: 1, media: ['audio'], many: false },
    },
  };
  const imported = 'voice/import?' + new URLSearchParams({ conversationId: 'c1', project: 'inbox', name: 'replique.wav' });
  const page = await studioPage(
    { create_video: [ltx] },
    {
      [imported]: () => ({ record: { id: 'a1', conversationId: 'c1', mediaType: 'audio', prompt: 'replique', outputs: [{}] } }),
      'tools/action': () => ({ requestId: 'q', plan: { parameters: {} } }),
      'tools/execute': () => ({ id: 'j', state: 'error', error: 'rien' }),
    },
  );
  const { body, asked, notices, restore } = page;
  try {
    page.mode('video');
    const reply = () => body.find('studio-slot').find(tile => tile.dataset.slot === 'dialogue-0');
    assert.ok(reply(), 'its case');
    assert.equal(reply().dataset.media, 'audio');
    assert.equal(reply().children[0].attributes['aria-label'], 'Ajouter la réplique');
    // Not among the choices of « Ajouter », which are for images and videos.
    // A WAV dropped on it: kept as a take of sound by the server, then put in its case, its picto in place of a picture.
    reply().ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [{ name: 'replique.wav', type: 'audio/wav' }], setData() {} } });
    await settle();
    assert.deepEqual(notices, []);
    assert.ok(asked.some(([route]) => route === imported));
    assert.ok(reply().className.includes('is-filled'));
    assert.equal(reply().children[0].children[0].glyph, 'wave');
    // A picture is refused there, in words.
    reply().ondrop({ preventDefault() {}, stopPropagation() {}, dataTransfer: { files: [{ name: 'a.png', type: 'image/png' }], setData() {} } });
    await settle();
    assert.deepEqual(notices, ['Cette case attend un son WAV.']);
    page.prompt().value = 'She says it';
    page.prompt().oninput?.();
    await body.find('studio-go')[0].onclick();
    await settle();
    const [, sent] = asked.find(([route]) => route === 'tools/action');
    assert.deepEqual(sent.arguments.dialogue, { output: 'a1' });
  } finally {
    restore();
  }
});
test('(0.6.742, relecture) the case « Réplique » of a take of the bobine is greyed with its reason', async () => {
  // (Found by the review of 06/12: the bobine keeps no reply. A WAV dropped there was taken, then lost once the take
  // was set again, and never sent.)
  const roles = {
      start_image: { count: 1, media: ['image'], many: false },
      dialogue: { count: 1, media: ['audio'], many: false },
    },
    video = {
      id: 'v',
      name: 'LTX 2.5',
      verb: 'create_video',
      roles,
      limits: sizes,
      size: { width: 768, height: 448 },
      settings: [],
      seeded: true,
    },
    stored = {
      schemaVersion: 1, id: 'm1', name: 'Film', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
      plans: [{ id: 'a', kind: 'video', todo: { prompt: 'Elle parle.' }, from: 0, to: 5, frame: 'fit', volume: 1 }],
      createdAt: '2026-12-06T03:00:00.000Z',
      updatedAt: '2026-12-06T03:00:00.000Z',
    };
  const routes = new Proxy({}, {
    get: (_, route) =>
      typeof route !== 'string'
        ? undefined
        : route === 'tools/action'
          ? () => ({ workflowName: 'LTX 2.5', seconds: 5.042 })
          : route === 'montages/save'
            ? body => ({ ...body.montage, createdAt: 'a', updatedAt: 'b' })
            : /^montages\/[^/]+\/m1$/.test(route)
              ? () => stored
              : /^montages\/[^/]+$/.test(route)
                ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
                : undefined,
  });
  const page = await studioPage({ create_video: [video] }, routes, { video: ltxBobine(roles) });
  const { body, notices, restore } = page;
  try {
    const desk = page.studio.bobine().desk();
    await until(() => desk.find('montage-piece').length === 1);
    const reply = () => body.find('studio-slot').find(tile => tile.dataset.slot === 'dialogue-0');
    // The Studio on its own: the case takes a sound.
    page.mode('video');
    assert.ok(!reply().className.includes('is-off'));
    // The take of the bobine set in the panel: greyed, its reason in its bubble and on a click; nothing dropped there.
    desk.find('montage-piece')[0].onclick({ detail: 1 });
    await until(() => body.find('studio-reel-link').length === 1);
    assert.ok(reply().className.includes('is-off'));
    const said = 'Une prise de la bobine ne prend pas de réplique : détachez-la (×) pour la créer avec un son.';
    assert.equal(reply().children[0].title, said);
    reply().children[0].onclick();
    assert.equal(notices.at(-1), said);
    assert.equal(reply().ondrop, null);
  } finally {
    restore();
  }
});

test('(0.6.841) a take to create of the bobine set in the panel: the number of the take its words name, and no other', async () => {
  const { lookOfElement } = await import('../public/studio.mjs');
  const look = (words, more = {}) => lookOfElement({ id: 'p1', words, ...more });
  // What montage.mjs writes (elementOf): « ↳ Suite de la 86 », « ↳ Après la 97 », and for a sound « ↳ Après la 97 ».
  assert.deepEqual(look('↳ Suite de la 86', { suite: true }), {
    todo: true,
    media: 'video',
    take: null,
    suite: 86,
    after: null,
    id: 'p1',
    thumb: '',
  });
  assert.deepEqual(look('↳ Après la 97'), { todo: true, media: 'video', take: null, suite: null, after: 97, id: 'p1', thumb: '' });
  assert.equal(look('↳ Après la 97', { sound: true }).after, 97);
  assert.equal(look('↳ Après la 97', { sound: true }).media, 'audio');
  assert.equal(look('↳ Après la 1203  ').after, 1203, 'spaces after it');
  // Its words name no take: none (« Et la prise à créer ? »).
  for (const words of ['↳ Début de la bobine', '↳ Après la prise à créer', '↳ Suite de sa vidéo', '↳ Après le son à créer', ''])
    assert.deepEqual([look(words).after, look(words, { suite: true }).suite], [null, null], words);
  // Figures that are not the number of a take: the instant of a sound, the name of a file brought, a date.
  for (const words of ['↳ À 0:12', '↳ À 1:05.50', '↳ Après IMG_2031', '↳ Après phare 2', '↳ Suite de plage-2024'])
    assert.deepEqual([look(words).after, look(words, { suite: true }).suite], [null, null], words);
  assert.deepEqual(lookOfElement(null), { todo: true, media: 'video', take: null, suite: null, after: null, id: '', thumb: '' });
  // The expression of 0.6.602 to 0.6.840 had lost its backslashes: it looked for the letters « d » and « s ».
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../public/studio.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /Number\(\/\(d\+\)s\*\$\/\.exec/);
});

/**
 * (0.6.874) The bobine of an empty Studio and its way back: his captures of 12/12. In Image, nothing chosen, the screen
 * empty; « Revenir à la bobine », then at the top right of the bobine « Voir l’image 3 », the last take of the project
 * (made in another conversation), which a click put on the screen. « Ça doit rester sans image si je n'ai pas choisi
 * d'image avant. »
 */
const emptyReel = {
  schemaVersion: 1, id: 'm1', name: 'Film', format: '2:3', width: 768, height: 1152, fps: 24, plans: [], sounds: [],
  createdAt: '2026-12-12T03:00:00.000Z', updatedAt: '2026-12-12T03:00:00.000Z',
};
const reelRoutes = (stored = emptyReel) =>
  new Proxy({}, {
    get: (_, route) =>
      typeof route !== 'string'
        ? undefined
        : route === 'montages/save'
          ? body => ({ ...body.montage, createdAt: 'a', updatedAt: 'b' })
          : /^montages\/[^/]+\/m1$/.test(route)
            ? () => stored
            : /^montages\/[^/]+$/.test(route)
              ? () => ({ montages: [{ id: 'm1', name: 'Film' }] })
              : undefined,
  });

test('(0.6.874) the bobine gives back the screen it was left from, empty when nothing was on it; never a take not chosen', async () => {
  const image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true },
    video = { id: 'v', name: 'Clip', roles: {}, limits: sizes, size: { width: 768, height: 448 }, settings: [], seeded: true },
    // The last take of the project, in another conversation: never chosen in this one.
    elsewhere = { id: 'p3', conversationId: 'c0', mediaType: 'image', prompt: 'Un phare', parameters: {}, outputs: [{ take: 3, originalUrl: '/media/p3', thumbUrl: '/thumb/p3' }] },
    runs = [elsewhere];
  const studio = await studioPage({ create_image: [image], create_video: [video] }, reelRoutes(), { runs });
  try {
    const { body, page: view } = studio,
      // (Drawn again when the takes are read again: asked each time.)
      desk = () => studio.studio.bobine().desk();
    await until(() => desk().find('montage-back').length === 1);
    const back = () => desk().find('montage-back')[0],
      said = () => (back().hidden ? null : back().children.at(-1)?.textContent),
      toReel = () => body.find('studio-to-reel')[0].onclick(),
      empty = () => body.find('studio-frame-result').length === 0 && studio.studio.screenTake() === null;
    studio.mode('image');
    assert.ok(empty(), 'an empty screen in Image');
    toReel();
    assert.deepEqual([view.atelier.dataset.screen, said(), back().dataset.glyph], ['reel', 'Revenir à l’image', 'image']);
    back().onclick();
    assert.equal(view.atelier.dataset.screen, 'media');
    assert.ok(empty(), 'the empty screen given back, no take put on it');
    // Another page in hand on the bobine: its own words, without a number.
    toReel();
    studio.mode('video');
    assert.equal(said(), 'Revenir à la vidéo');
    studio.mode('image');
    assert.equal(said(), 'Revenir à l’image');
    back().onclick();
    // A take of this conversation listed meanwhile (the bobine made it, the list was read again): the screen given back
    // empty stays so; it was the last of the page before.
    runs.unshift({ ...elsewhere, id: 'p4', conversationId: 'c1', outputs: [{ take: 4, originalUrl: '/media/p4', thumbUrl: '/thumb/p4' }] });
    await studio.studio.open();
    assert.ok(empty(), 'no take came by itself on the screen given back empty');
    // A take chosen (carried from the Prises to the screen): the bobine offers to come back to it, and does.
    const carried = priseOf(studio, 'p3');
    carried.ondragstart({ dataTransfer: { setData() {} } });
    desk().find('montage-stage')[0].ondrop({ preventDefault() {} });
    carried.ondragend();
    assert.deepEqual(studio.studio.screenTake(), { take: 3, media: 'image' });
    toReel();
    assert.equal(said(), 'Revenir à l’image 3');
    back().onclick();
    assert.deepEqual([view.atelier.dataset.screen, studio.studio.screenTake()], ['media', { take: 3, media: 'image' }]);
  } finally {
    studio.restore();
  }
  const source = (await import('node:fs')).readFileSync(new URL('../public/studio.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /'Voir'|runs\[0\] \?\? null\)\);/, 'no way back to a take that was not on the screen');
});

test('(0.6.874) the empty bobine has the empty frame of the Studio: black, the format and the size in the middle, no Éclipse', async () => {
  const image = { id: 'i', name: 'Image', roles: {}, limits: sizes, size: { width: 1024, height: 1024 }, settings: [], seeded: true };
  const studio = await studioPage({ create_image: [image] }, reelRoutes(), { runs: [] });
  try {
    const desk = studio.studio.bobine().desk();
    await until(() => desk.find('montage-blank-size')[0]?.textContent.startsWith('2:3'));
    const [frame] = desk.find('montage-frame'),
      [blank] = desk.find('montage-blank');
    // « 2:3 · 768 × 1152 », as the Studio says « 1:1 · 1024 × 1024 » on its own.
    assert.deepEqual(
      [frame.dataset.empty, desk.find('montage-blank-size')[0].textContent, blank.hidden],
      ['true', '2:3 · 768 × 1152', false],
    );
    assert.match(studio.body.find('studio-blank-size')[0].textContent, /^\d+:\d+ · \d+ × \d+$/);
  } finally {
    studio.restore();
  }
  // A take laid: nothing said in the middle (the Éclipse stays under a take to create without its picture).
  const laid = await studioPage(
    { create_image: [image] },
    reelRoutes({ ...emptyReel, plans: [{ id: 'a', kind: 'video', todo: { prompt: 'Il lève les yeux.' }, from: 0, to: 5, frame: 'fit', volume: 1 }] }),
    { runs: [] },
  );
  try {
    const desk = laid.studio.bobine().desk();
    await until(() => desk.find('montage-piece').length === 1);
    assert.deepEqual([desk.find('montage-frame')[0].dataset.empty, desk.find('montage-blank-size')[0].textContent], ['false', '']);
  } finally {
    laid.restore();
  }
  // Its look: the writing of the Studio's, the black of its frame and its fine line, no veil, no Éclipse.
  const { readFile } = await import('node:fs/promises');
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  assert.match(css, /#studio-view \.studio-blank-size,\n#bobine-view \.montage-blank-size \{\n {2}margin: 0;\n {2}color: var\(--text-4\);\n {2}font: 400 12px\/1\.4 var\(--font-mono\);/);
  assert.match(css, /#atelier #bobine-view \.montage-stage:not\(\.is-target\) > \.montage-frame\[data-empty='true'\] \{\n {2}outline: 1px solid rgba\(238, 232, 222, 0\.07\);\n {2}outline-offset: -1px;\n\}/);
  assert.match(css, /#atelier #bobine-view \.montage-frame\[data-empty='true'\] > \.montage-blank \{\n {2}border: 0;\n {2}background: none;\n\}/);
  assert.match(css, /#atelier #bobine-view \.montage-frame\[data-empty='true'\] > \.montage-blank > svg,\n#bobine-view \.montage-blank-size:empty \{\n {2}display: none;\n\}/);
  // The frame of the Studio it matches: black, the same fine line.
  assert.match(css, /#atelier #studio-view \.studio-block\.is-preview \.studio-frame \{\n {2}border-radius: 0;\n {2}background: #000;\n {2}outline-color: rgba\(238, 232, 222, 0\.07\);\n\}/);
});
