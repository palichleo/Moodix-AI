import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cloudEntries, cloudId, localEntries, modelTable, saidOf, USAGES } from '../lib/model-table.mjs';
import { ModelChoices, defaultsOf, implicitDefault } from '../lib/model-choices.mjs';
import { ModelDirector } from '../lib/model-director.mjs';
import { ToolCatalog } from '../lib/tool-catalog.mjs';
import { createApplication } from '../server.mjs';

/**
 * (0.6.670-0.6.671, cloud-moteur, étapes 1 et 2) La table de ce que chaque modèle sait faire, tirée des familles et
 * de lib/tasks.json (jamais d'une liste écrite à la main), et le modèle par défaut de chaque usage : celui d'avant
 * tant que l'utilisateur n'a rien choisi, le sien ensuite, dans le chat comme dans le Studio.
 */
const shipped = fileURLToPath(new URL('../runner/workflows/', import.meta.url));
async function shippedWorkflows() {
  const list = [];
  for (const file of (await readdir(shipped)).filter(name => name.endsWith('.json')).sort())
    list.push({ ...JSON.parse(await readFile(join(shipped, file), 'utf8')), ready: true, builtin: true });
  return list;
}
const byName = (entries, name) => entries.find(entry => entry.name === name);
const folder = async t => {
  const path = await mkdtemp(join(tmpdir(), 'moodix-model-table-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
};

/** Un modèle cloud tel qu'un adaptateur le rend (lib/cloud/providers/) : ici écrit pour le test. */
const cloudModel = (account, name, roles, extra = {}) => ({
  account,
  providerModel: `${account}/${name}`,
  name,
  media: 'video',
  description: 'A video model.',
  uses: {
    create_video: {
      roles,
      media: Object.fromEntries(Object.keys(roles).map(role => [role, ['image']])),
      apart: [],
      needs: [],
      fromComputer: { video: false, audio: false },
      durations: { min: 4, max: 15 },
      formats: ['16:9', '9:16'],
    },
  },
  price: null,
  ...extra,
});

test('la table des modèles locaux vient des familles et des verbes', async () => {
  const entries = localEntries(await shippedWorkflows());
  const ltx = byName(entries, 'LTX 2.5'),
    wan = byName(entries, 'Wan 2.2'),
    qwen = byName(entries, 'Qwen-Image-Edit'),
    krea = byName(entries, 'Krea 2');
  assert.deepEqual(ltx.uses.create_video.roles, { start_image: 1, end_image: 1, reference: 2 });
  assert.deepEqual(ltx.usages, ['video', 'animate', 'extend']);
  // Wan 2.2 ne fait une vidéo qu'à partir d'une image : il anime, il ne crée pas depuis un texte.
  assert.deepEqual(wan.uses.create_video.needs, ['start_image']);
  assert.deepEqual(wan.usages, ['animate']);
  assert.equal(wan.uses.create_video.durations.max, 5.1);
  // Qwen-Image-Edit ne fait que retoucher ; Krea 2 crée et retouche.
  assert.deepEqual(qwen.usages, ['image_edit']);
  assert.deepEqual(krea.usages, ['image', 'image_edit']);
  // Musique et bruitages : ce que chaque famille dit être (`chooseFor`).
  assert.deepEqual(byName(entries, 'Musique (ACE-Step 1.5 XL)').usages, ['music']);
  assert.deepEqual(byName(entries, 'Bruitages (MOSS-SoundEffect v2)').usages, ['sound']);
  // Changer la caméra est son propre modèle, du Studio seulement.
  assert.deepEqual(byName(entries, 'Changer la caméra (LTX 2.5)').usages, ['camera']);
  // Les douze usages de la page, chacun servi par au moins un modèle livré.
  const table = modelTable(await shippedWorkflows());
  assert.equal(table.usages.length, USAGES.length);
  for (const usage of table.usages) assert.ok(usage.models.length, usage.id);
  // Ce que la page dit d'un modèle : ce qu'il prend, ce qu'il ne prend pas.
  const said = saidOf(byName(entries, 'pi H3'), 'create_video');
  assert.deepEqual(said.takes, ['une image de début', 'une image de fin']);
  assert.deepEqual(said.refuses, ['des sujets']);
});

test('un même modèle par deux comptes reste un seul modèle, qui prend ce que les deux prennent', () => {
  const entries = cloudEntries(
    [
      cloudModel('openrouter', 'ByteDance: Seedance 2.0 Mini', { start_image: 1, end_image: 1 }, { realPeople: false }),
      cloudModel('runware', 'Seedance 2.0 Mini', { start_image: 1, end_image: 1, reference: 9 }),
    ],
    { added: [cloudId('Seedance 2.0 Mini')] },
  );
  assert.equal(entries.length, 1);
  const [seedance] = entries;
  assert.equal(seedance.id, 'cloud:seedance-2-0-mini');
  assert.equal(seedance.name, 'Seedance 2.0 Mini');
  assert.deepEqual(seedance.routes.map(route => route.account), ['openrouter', 'runware']);
  assert.deepEqual(seedance.uses.create_video.roles, { start_image: 1, end_image: 1 });
  assert.equal(seedance.realPeople, false);
  assert.deepEqual(seedance.usages, ['video', 'animate']);
  // Un modèle du catalogue que l'utilisateur n'a pas ajouté n'entre pas dans la table.
  assert.equal(cloudEntries([cloudModel('openrouter', 'Veo 3.1 Lite', {})], { added: [] }).length, 0);
});

test('sans choix, le modèle par défaut de chaque usage est celui que Moodix prenait', async () => {
  const workflows = await shippedWorkflows(),
    { entries } = modelTable(workflows),
    id = name => byName(entries, name).id;
  // Les règles d'aujourd'hui : chatFirst (LTX 2.5, Qwen-Image-Edit), puis la préférence de la famille.
  assert.equal(implicitDefault('video', entries), id('LTX 2.5'));
  assert.equal(implicitDefault('animate', entries), id('LTX 2.5'));
  assert.equal(implicitDefault('extend', entries), id('LTX 2.5'));
  assert.equal(implicitDefault('image', entries), id('Krea 2'));
  assert.equal(implicitDefault('image_edit', entries), id('Qwen-Image-Edit'));
  assert.equal(implicitDefault('upscale', entries), id('Upscale SeedVR2'));
  const defaults = defaultsOf(entries, { defaults: {}, words: {}, added: [], offered: {} });
  assert.ok(Object.values(defaults).every(value => value.explicit === false));
  // Un choix qui ne vaut plus (un modèle qui ne fait pas cet usage) : Moodix choisit comme avant, et le dit.
  const lost = defaultsOf(entries, { defaults: { video: id('Wan 2.2') }, words: {}, added: [], offered: {} });
  assert.deepEqual(lost.video, { id: id('LTX 2.5'), explicit: false, lost: id('Wan 2.2') });
});

test('le défaut choisi passe avant les règles, dans le chat (steer) et dans le Studio', async t => {
  const data = await folder(t),
    workflows = await shippedWorkflows(),
    choices = new ModelChoices(data),
    director = new ModelDirector({ workflows: { list: async () => workflows }, choices }),
    wan = workflows.find(item => item.name === 'Wan 2.2').id,
    ltx = workflows.find(item => item.name === 'LTX 2.5').id;
  const image = { image: 0 };
  // Rien de choisi : rien ne change (le routage d'avant décide).
  assert.equal(await director.steer({ verb: 'create_video', args: { prompt: 'x', start_image: image } }), null);
  await choices.setDefault('animate', wan);
  const steered = await director.steer({ verb: 'create_video', args: { prompt: 'x', start_image: image } });
  assert.equal(steered.args.workflow, wan);
  // Sans image de début, l'usage est « Créer une vidéo » : son défaut n'a pas changé.
  assert.equal(await director.steer({ verb: 'create_video', args: { prompt: 'x' } }), null);
  // Un modèle nommé par l'utilisateur passe toujours avant le défaut.
  assert.equal(
    await director.steer({ verb: 'create_video', args: { prompt: 'x', start_image: image, workflow: ltx } }),
    null,
  );
  // Le garde-fou : Wan 2.2 ne prend pas d'image de fin ; la proposition passe par un modèle qui la prend, et le dit.
  const rerouted = await director.steer({
    verb: 'create_video',
    args: { prompt: 'x', start_image: image, end_image: { image: 1 } },
  });
  assert.equal(rerouted.args.workflow, ltx);
  assert.match(rerouted.notes[0], /Wan 2\.2 ne prend pas une image de fin : la proposition passe par LTX 2\.5\./);
  // Dans le Studio : le modèle choisi est celui qu'il a en main en s'ouvrant (le premier de sa liste).
  await choices.setDefault('video', workflows.find(item => item.name === 'pi H3').id);
  const catalog = new ToolCatalog({ list: async () => workflows });
  const before = (await catalog.studio()).create_video.workflows?.[0] ?? (await catalog.studio()).create_video[0];
  catalog.firsts = () => director.firsts();
  const studio = await catalog.studio(),
    first = (studio.create_video.workflows ?? studio.create_video)[0];
  assert.notEqual(before.name, 'pi H3');
  assert.equal(first.name, 'pi H3');
  // Rendu à Moodix : comme avant.
  await choices.setDefault('video', null);
  const again = await catalog.studio();
  assert.equal((again.create_video.workflows ?? again.create_video)[0].name, before.name);
});

test('un défaut qui n’est plus proposé à Moodix AI : le chat ne l’emploie pas, ni ne le lit (0.6.730)', async t => {
  const data = await folder(t),
    workflows = await shippedWorkflows(),
    choices = new ModelChoices(data),
    director = new ModelDirector({ workflows: { list: async () => workflows }, choices }),
    catalog = new ToolCatalog({ list: async () => workflows }),
    wan = workflows.find(item => item.name === 'Wan 2.2');
  const image = { image: 0 },
    animate = () => director.steer({ verb: 'create_video', args: { prompt: 'x', start_image: image } }),
    said = async () =>
      (await director.adapt(await catalog.definitions(), {})).find(tool => tool.function?.name === 'create_video')
        .function.description;
  await choices.setDefault('animate', wan.id);
  assert.equal((await animate()).args.workflow, wan.id);
  assert.match(await said(), /Default for animating an image: Wan 2\.2;/);
  // Mis par défaut, puis plus proposé à Moodix AI (son interrupteur) : les règles d'avant, et rien n'en est dit.
  wan.enabled = false;
  assert.equal(await animate(), null);
  assert.doesNotMatch(await said(), /Default for animating an image/);
  // Proposé de nouveau : il revient.
  wan.enabled = true;
  assert.equal((await animate()).args.workflow, wan.id);
});

test('« Quand il le choisit » se réécrit et revient au texte d’origine', async t => {
  const data = await folder(t),
    workflows = await shippedWorkflows(),
    choices = new ModelChoices(data),
    director = new ModelDirector({ workflows: { list: async () => workflows }, choices }),
    krea = workflows.find(item => item.name === 'Krea 2');
  await choices.setWords(krea.id, 'Pour les photos réalistes.');
  let entry = (await director.state()).entries.find(item => item.id === krea.id);
  assert.equal(entry.description, 'Pour les photos réalistes.');
  assert.equal(entry.original, krea.description);
  await choices.setWords(krea.id, null);
  entry = (await director.state()).entries.find(item => item.id === krea.id);
  assert.equal(entry.description, krea.description);
  await assert.rejects(choices.setWords(krea.id, 'x'.repeat(2001)), /2000 caractères/);
});

test('les routes de la table : lire, choisir un défaut, le rendre', async t => {
  const data = await folder(t);
  const app = await createApplication({ port: 0, dataDir: data, outputDir: join(data, 'output'), openUrl: () => {} });
  t.after(() => app.close());
  const boot = await (await fetch(app.url + '/api/bootstrap')).json();
  const api = async (path, body) => {
    const response = await fetch(app.url + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + boot.token, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  };
  const table = await api('/api/capabilities');
  assert.equal(table.status, 200);
  assert.deepEqual(table.body.usages.map(usage => usage.id), USAGES.map(usage => usage.id));
  assert.equal(table.body.cloud.on, false);
  // Sans aucun modèle (une copie vide), chaque usage est éteint avec sa raison.
  assert.ok(table.body.usages.every(usage => usage.off));
  const unknown = await api('/api/capabilities/default', { usage: 'video', model: 'nope' });
  assert.equal(unknown.status, 404);
  const reset = await api('/api/capabilities/default', { usage: 'video', model: null });
  assert.equal(reset.status, 200);
  assert.equal((await api('/api/capabilities/default', { usage: 'inconnu', model: null })).status, 400);
});
