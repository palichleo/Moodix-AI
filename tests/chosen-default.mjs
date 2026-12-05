import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS } from '../lib/tasks.mjs';
import { USAGES } from '../lib/model-table.mjs';
import { ModelChoices } from '../lib/model-choices.mjs';
import { ModelDirector } from '../lib/model-director.mjs';
import { ToolCatalog } from '../lib/tool-catalog.mjs';
import { CAPABLE, RAILS } from '../lib/model-wording.mjs';
import { withChosenDefault } from '../lib/unnamed-workflow.mjs';

/**
 * (0.6.765) « Faut que ça soit adaptatif » : le modèle que l'utilisateur a choisi par défaut pour un usage est celui
 * avec lequel Moodix AI crée, pour tous les verbes. Essais réels du 05/12 : le défaut de l'image passé à MOSS Image,
 * 9 tirages sur 12 partaient avec Krea 2 que l'utilisateur n'avait pas nommé, et la ligne de Krea 2 disait encore
 * « Modèle d'image par défaut ». Sans défaut choisi, rien ne change (tests/model-prompt.mjs, au caractère près).
 */
const shipped = fileURLToPath(new URL('../runner/workflows/', import.meta.url));
async function shippedWorkflows() {
  const list = [];
  for (const file of (await readdir(shipped)).filter(name => name.endsWith('.json')).sort())
    list.push({ ...JSON.parse(await readFile(join(shipped, file), 'utf8')), ready: true, builtin: true });
  return list;
}
async function setup(t) {
  const path = await mkdtemp(join(tmpdir(), 'moodix-chosen-default-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  const workflows = await shippedWorkflows(),
    choices = new ModelChoices(path),
    director = new ModelDirector({ workflows: { list: async () => workflows }, choices }),
    id = name => workflows.find(item => item.name === name).id;
  return { path, workflows, choices, director, id, catalog: new ToolCatalog({ list: async () => workflows }) };
}
const user = text => [{ role: 'user', content: text }];
const call = more => JSON.stringify({ prompt: 'A red cat asleep on a window sill.', intention: 'x', ...more });
/** What the server does before routing (lib/unnamed-workflow.mjs), then what ModelDirector.steer makes of it. */
async function made(director, verb, args, asked) {
  const text = withChosenDefault(JSON.stringify(args), verb, user(asked), await director.state({ wait: false }));
  const routed = JSON.parse(text),
    // (Ce qu'est une prise donnée : la vidéo d'une suite, l'image de tout le reste.)
    mediaOf = async () => (verb === 'extend_video' ? 'video' : 'image'),
    steered = await director.steer({ verb, args: routed, mediaOf });
  return { passed: routed.workflow, workflow: steered ? steered.args?.workflow : routed.workflow };
}

test('une image : le défaut choisi l’emporte sur un modèle que l’utilisateur n’a pas nommé', async t => {
  const { choices, director, id } = await setup(t),
    asked = 'Fais-moi une image d’un chat roux endormi sur un rebord de fenêtre.',
    krea = { prompt: 'A red cat.', workflow: id('Krea 2') };
  // Rien de choisi : Krea 2 passé par le modèle de chat part tel quel (il choisit d'après les descriptions).
  const asIs = JSON.stringify(krea);
  assert.equal(withChosenDefault(asIs, 'create_image', user(asked), await director.state()), asIs);
  assert.deepEqual(await made(director, 'create_image', krea, asked), { passed: id('Krea 2'), workflow: id('Krea 2') });
  await choices.setDefault('image', id('MOSS Image'));
  // Le défaut choisi : Krea 2 retiré de l'appel, steer prend MOSS Image ; rien passé : MOSS Image aussi.
  assert.deepEqual(await made(director, 'create_image', krea, asked), {
    passed: undefined,
    workflow: id('MOSS Image'),
  });
  assert.equal((await made(director, 'create_image', { prompt: 'A red cat.' }, asked)).workflow, id('MOSS Image'));
  // Par son nom (un modèle « capable ») de même ; le reste de l'appel gardé.
  const byName = JSON.parse(
    withChosenDefault(call({ workflow: 'Krea 2', format: '1:1' }), 'create_image', user(asked), await director.state()),
  );
  assert.deepEqual(byName, { prompt: 'A red cat asleep on a window sill.', intention: 'x', format: '1:1' });
  // L'utilisateur nomme Krea 2 : Krea 2, toujours.
  for (const named of ['Fais-la avec Krea 2.', 'avec krea, un chat roux', 'Prends KREA-2 pour celle-là'])
    assert.equal((await made(director, 'create_image', krea, named)).workflow, id('Krea 2'), named);
  // Le défaut passé par le modèle de chat : gardé tel quel.
  const moss = call({ workflow: id('MOSS Image') });
  assert.equal(withChosenDefault(moss, 'create_image', user(asked), await director.state()), moss);
  // Une image donnée à retoucher : l'usage « Retoucher une image », sans défaut choisi : rien ne change.
  const edit = { prompt: 'Make it blue.', workflow: id('Krea 2'), source: { image: 0 } };
  assert.equal((await made(director, 'create_image', edit, asked)).passed, id('Krea 2'));
  // Défaut choisi pour la retouche aussi : Qwen-Image-Edit passé de lui-même laisse la place à Krea 2.
  await choices.setDefault('image_edit', id('Krea 2'));
  const qwen = { prompt: 'Make it blue.', workflow: id('Qwen-Image-Edit'), source: { image: 0 } };
  assert.deepEqual(await made(director, 'create_image', qwen, 'Rends-la bleue.'), {
    passed: undefined,
    workflow: id('Krea 2'),
  });
  // Rendu à Moodix : le choix du modèle de chat, de nouveau.
  await choices.setDefault('image', null);
  await choices.setDefault('image_edit', null);
  assert.equal((await made(director, 'create_image', krea, asked)).workflow, id('Krea 2'));
});

test('une vidéo, une suite, un agrandissement : le défaut choisi, sauf un modèle nommé', async t => {
  const { choices, director, id } = await setup(t),
    asked = 'Fais une vidéo de 5 secondes d’un renard roux qui court dans la neige.';
  await choices.setDefault('video', id('pi H3'));
  const ltx = { prompt: 'A fox.', duration: 5, workflow: id('LTX 2.5') };
  assert.deepEqual(await made(director, 'create_video', ltx, asked), { passed: undefined, workflow: id('pi H3') });
  assert.equal((await made(director, 'create_video', ltx, asked + ' Avec LTX 2.5.')).workflow, id('LTX 2.5'));
  // Une image de début : l'usage « Animer une image », rien de choisi : le modèle passé reste.
  const animate = { ...ltx, start_image: { image: 0 } };
  assert.equal((await made(director, 'create_video', animate, 'Anime-la.')).passed, id('LTX 2.5'));
  // Prolonger : MiniMax H3 Omni choisi, LTX 2.5 passé de lui-même.
  await choices.setDefault('extend', id('MiniMax H3 Omni'));
  const more = { prompt: 'It runs on.', duration: 5, workflow: id('LTX 2.5'), source: { take: 2 } };
  assert.deepEqual(await made(director, 'extend_video', more, 'Prolonge la prise 2.'), {
    passed: undefined,
    workflow: id('MiniMax H3 Omni'),
  });
  // Agrandir : Real-ESRGAN ×4 choisi, SeedVR2 passé de lui-même ; nommé, SeedVR2.
  await choices.setDefault('upscale', id('Upscale rapide (Real-ESRGAN ×4)'));
  const seed = { workflow: id('Upscale SeedVR2'), source: { take: 3 } };
  assert.deepEqual(await made(director, 'upscale', seed, 'Agrandis la prise 3.'), {
    passed: undefined,
    workflow: id('Upscale rapide (Real-ESRGAN ×4)'),
  });
  assert.equal((await made(director, 'upscale', seed, 'Agrandis-la avec SeedVR2.')).workflow, id('Upscale SeedVR2'));
});

test('chaque verbe de Moodix AI suit le défaut choisi de son usage, et rien sans défaut choisi', () => {
  // Deux modèles par usage, « Alpha » passé par le modèle de chat, « Beta » choisi par défaut.
  const usages = USAGES.filter(usage => !TASKS[usage.verb].hand);
  for (const usage of usages) {
    const verb = usage.verb,
      role = usage.role,
      entry = name => ({
        id: `${usage.id}-${name}`,
        name: `${name} ${usage.id}`,
        where: 'local',
        uses: { [verb]: { roles: {} } },
        usages: [usage.id],
      }),
      entries = [entry('Alpha'), entry('Beta')],
      given = {
        ...(role ? { [role]: { image: 0 } } : {}),
        // (Ce que le verbe demande toujours : la vidéo d'une suite, l'image à agrandir.)
        ...(TASKS[verb].roles.source && !['create_image', 'create_video'].includes(verb)
          ? { source: { take: 1 } }
          : {}),
      },
      text = JSON.stringify({ prompt: 'x', ...given, workflow: entries[0].id }),
      asked = user('Fais-le.'),
      chosen = { [usage.id]: { id: entries[1].id, explicit: true } };
    // Sans défaut choisi (celui de Moodix seulement), avec un défaut perdu : tel quel.
    assert.equal(withChosenDefault(text, verb, asked, { entries, defaults: {} }), text, usage.id);
    const implicit = { [usage.id]: { id: entries[1].id, explicit: false } };
    assert.equal(withChosenDefault(text, verb, asked, { entries, defaults: implicit }), text, usage.id);
    // Défaut choisi : retiré, ou pour un son remplacé par le défaut de son usage (steer ne route pas un son par usage).
    const after = JSON.parse(withChosenDefault(text, verb, asked, { entries, defaults: chosen }));
    if (verb === 'create_audio') assert.equal(after.workflow, entries[1].id, usage.id);
    else assert.equal(after.workflow, undefined, usage.id);
    assert.equal(after.prompt, 'x', usage.id);
    // Nommé par l'utilisateur : tel quel.
    assert.equal(withChosenDefault(text, verb, user(`Avec Alpha ${usage.id}.`), { entries, defaults: chosen }), text);
  }
  // Ce qui ne se lit pas, ou que la table ne connaît pas : tel quel (le routeur répond).
  const entries = [{ id: 'a', name: 'Alpha', where: 'local', uses: { create_image: {} }, usages: ['image'] }];
  const defaults = { image: { id: 'b', explicit: true } };
  for (const text of ['{pas du JSON', JSON.stringify({ prompt: 'x' }), JSON.stringify({ workflow: 'inconnu' })])
    assert.equal(withChosenDefault(text, 'create_image', user('x'), { entries, defaults }), text);
  // Un défaut choisi qui n'est plus dans la table : tel quel.
  assert.equal(
    withChosenDefault(JSON.stringify({ workflow: 'a' }), 'create_image', user('x'), { entries, defaults }),
    JSON.stringify({ workflow: 'a' }),
  );
});

test('un défaut CLOUD choisi : le modèle local passé de lui-même laisse la place à la proposition CLOUD', () => {
  const entries = [
      { id: 'ltx', name: 'LTX 2.5', where: 'local', uses: { create_video: {} }, usages: ['video'] },
      {
        id: 'cloud:seedance-2-0-mini',
        name: 'Seedance 2.0 Mini',
        where: 'cloud',
        uses: { create_video: {} },
        usages: ['video'],
      },
      { id: 'ace', name: 'Musique (ACE-Step)', where: 'local', uses: { create_audio: {} }, usages: ['music'] },
      { id: 'cloud:lyria', name: 'Lyria', where: 'cloud', uses: { create_audio: {} }, usages: ['music', 'sound'] },
    ],
    defaults = {
      video: { id: 'cloud:seedance-2-0-mini', explicit: true },
      music: { id: 'cloud:lyria', explicit: true },
    };
  const video = JSON.stringify({ prompt: 'x', workflow: 'ltx' });
  const after = (text, verb, asked) => JSON.parse(withChosenDefault(text, verb, user(asked), { entries, defaults }));
  assert.equal(after(video, 'create_video', 'Une vidéo.').workflow, undefined);
  // Une musique : le nom du modèle CLOUD à sa place (steer en fait la proposition, prix et accord).
  const music = JSON.stringify({ prompt: 'x', workflow: 'ace' });
  assert.equal(after(music, 'create_audio', 'Une musique.').workflow, 'Lyria');
  // Un modèle CLOUD passé, pour un son dont il pourrait être les deux : on ne sait pas lequel, tel quel.
  const both = JSON.stringify({ prompt: 'x', workflow: 'Lyria' });
  assert.equal(withChosenDefault(both, 'create_audio', user('Un son.'), { entries, defaults }), both);
});

test('ce que le modèle de chat reçoit : aucun autre modèle « par défaut » quand un défaut est choisi', async t => {
  const { path, choices, director, catalog, id } = await setup(t);
  const read = async (wording, verb) =>
    (await director.adapt(await catalog.definitions(undefined, { wording }), { capable: wording === CAPABLE }))
      .find(tool => tool.function.name === verb).function.description;
  // Rien de choisi : la ligne de Krea 2 telle qu'elle est livrée.
  for (const wording of [RAILS, CAPABLE])
    assert.match(await read(wording, 'create_image'), /Krea 2\. Créer une image : .* Modèle d’image par défaut, /);
  await choices.setDefault('image', id('MOSS Image'));
  for (const wording of [RAILS, CAPABLE]) {
    const image = await read(wording, 'create_image');
    assert.match(image, /Default for a new image from a description: MOSS Image;/);
    assert.doesNotMatch(image, /par défaut/, wording);
    assert.match(image, /Krea 2\. Créer une image : photo, illustration, ou retouche d’une image existante\. Modèle/);
    assert.match(image, /existante\. Modèle d’image rapide\. \(/);
  }
  // Krea 2 choisi pour la retouche seulement : il reste un défaut (celui de l'image, de Moodix), sa ligne aussi.
  await choices.setDefault('image', null);
  await choices.setDefault('image_edit', id('Krea 2'));
  assert.match(await read(RAILS, 'create_image'), /Modèle d’image par défaut, rapide\./);
  await choices.setDefault('image_edit', null);
  // Un texte de l'utilisateur (« Quand il le choisit ») qui le dit : retiré de ce que reçoit le modèle, pas du disque.
  await choices.setWords(id('Krea 2'), 'Modèle d’image par défaut, pour les photos.');
  await choices.setDefault('image', id('MOSS Image'));
  assert.match(await read(RAILS, 'create_image'), /Krea 2\. Modèle d’image pour les photos\./);
  const kept = JSON.parse(await readFile(join(path, 'model-choices.json'), 'utf8'));
  assert.equal(kept.words[id('Krea 2')], 'Modèle d’image par défaut, pour les photos.');
  // Agrandir : Real-ESRGAN ×4 choisi, « SeedVR2 est l’agrandissement par défaut » disparaît ; un réglage « par
  // défaut » reste (« Une passe ×2 par défaut »).
  await choices.setDefault('upscale', id('Upscale rapide (Real-ESRGAN ×4)'));
  for (const wording of [RAILS, CAPABLE]) {
    const upscale = await read(wording, 'upscale');
    assert.doesNotMatch(upscale, /SeedVR2 est l’agrandissement par défaut/);
    assert.match(upscale, /Agrandir une image ×4 avec Real-ESRGAN, sans diffusion\. Seulement quand l’utilisateur/);
    assert.match(upscale, /demande un agrandissement rapide ou simple\. \(/);
    assert.match(upscale, /Une passe ×2 par défaut ;/);
  }
  // SeedVR2 choisi : sa phrase reste.
  await choices.setDefault('upscale', id('Upscale SeedVR2'));
  assert.match(await read(RAILS, 'upscale'), /SeedVR2 est l’agrandissement par défaut\./);
});

test('une durée hors des bornes du défaut choisi : ramenée à la plus proche, et la carte le dit', async t => {
  const { choices, director, catalog, id } = await setup(t);
  await choices.setDefault('video', id('pi H3'));
  const read = async wording =>
    (await director.adapt(await catalog.definitions(undefined, { wording }), { capable: wording === CAPABLE }))
      .find(tool => tool.function.name === 'create_video').function.description;
  assert.match(await read(RAILS), /5\.2 to 14\.4 seconds\. Another length asked is made at the nearest length it/);
  // Une vidéo de 3 s demandée, aucun modèle nommé : pi H3, à sa plus courte durée, dite sur la carte.
  const asked = { prompt: 'A cat.', intention: 'x', duration: 3 },
    steered = await director.steer({ verb: 'create_video', args: asked });
  assert.equal(steered.args.workflow, id('pi H3'));
  const routed = await catalog.route('create_video', steered.args, { mediaOf: async () => 'image' });
  assert.equal(routed.args.workflow_id, id('pi H3'));
  assert.match(routed.notes.join(' '), /^Durée : 3 s → 5,\d+ s, la plus proche que pi H3 permet\./);
});

test('le serveur le fait dans le Chat, après le retrait d’une vidéo non nommée, avant le routage', async () => {
  const server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
  const spaced = text => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'));
  assert.match(
    server,
    spaced(
      'body.inStudio !== true && /"workflow"/.test(calls[0].function.arguments) && ' +
        'Object.keys((await director.choices.read()).defaults).length ) ' +
        'calls[0].function.arguments = withChosenDefault( calls[0].function.arguments, calls[0].function.name, ' +
        'body.messages, await director.state({ wait: false }), );',
    ),
  );
  const stripped = server.search(/withoutUnnamedWorkflow\(\r?\n/),
    chosen = server.search(/withChosenDefault\(\r?\n/);
  assert.ok(stripped > 0 && chosen > stripped);
});

test('(0.6.781) un choix gardé qui est celui de Moodix n’est « choisi par vous » ni au chat ni au Studio', async t => {
  // Retour du 05/12 : pi H3 glissé par défaut d'« Animer une image », puis LTX 2.5 remis ; la bulle disait « choisi
  // par vous ». Le choix écrit avant 0.6.781 (data/model-choices.json) se lit comme celui de Moodix tant qu'il l'est.
  const { choices, director, id } = await setup(t),
    animate = async () => (await director.table()).usages.find(usage => usage.id === 'animate').default,
    asked = { verb: 'create_video', args: { prompt: 'x', start_image: { image: 0 } }, mediaOf: async () => 'image' },
    mine = { id: id('LTX 2.5'), explicit: false };
  assert.deepEqual(await animate(), mine);
  await choices.setDefault('animate', id('pi H3'));
  assert.deepEqual(await animate(), { id: id('pi H3'), explicit: true });
  assert.equal((await director.steer(asked)).args.workflow, id('pi H3'));
  await choices.setDefault('animate', id('LTX 2.5'));
  assert.deepEqual(await animate(), mine);
  const table = await director.table();
  assert.ok(!table.models.find(model => model.id === id('pi H3')).defaultFor.includes('animate'));
  assert.ok(table.models.find(model => model.id === id('LTX 2.5')).defaultFor.includes('animate'));
  // Le chat : aucun défaut imposé, la demande part comme sans choix (le routeur d'avant décide).
  assert.equal(await director.steer(asked), null);
  // Le Studio : rien en main qu'il n'aurait pas pris seul.
  await choices.setDefault('video', id('LTX 2.5'));
  assert.deepEqual(await director.firsts(), {});
  await choices.setDefault('video', id('pi H3'));
  assert.deepEqual(await director.firsts(), { create_video: id('pi H3') });
});
