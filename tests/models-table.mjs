import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModelChoices } from '../lib/model-choices.mjs';
import { ModelDirector } from '../lib/model-director.mjs';
import { familyCatalog } from '../lib/families.mjs';
import { licensesByWorkflow } from '../lib/model-license-list.mjs';
import { openFolder } from '../lib/open-folder.mjs';
import {
  accountNames,
  chipNameOf,
  dropRefusal,
  filesOf,
  licenseOf,
  nameOf,
  purposesOf,
  rowsOf,
  saidSentence,
  settingsSummary,
  stateOf,
  USAGE_ICONS,
} from '../public/models-table.mjs';

/**
 * (0.6.680, Paramètres › Modèles, étape 6) The table of the usages: its rows and its models come from the server
 * (lib/model-director.mjs, table), named as the page « Modèles » named them, with their default, what greys them,
 * and why a model cannot be dropped on a usage.
 */
const shipped = fileURLToPath(new URL('../runner/workflows/', import.meta.url));
async function shippedWorkflows(more = {}) {
  const list = [];
  for (const file of (await readdir(shipped)).filter(name => name.endsWith('.json')).sort())
    list.push({ ...JSON.parse(await readFile(join(shipped, file), 'utf8')), ready: true, builtin: true, ...more });
  return list;
}
async function tableOf(t, workflows) {
  const data = await mkdtemp(join(tmpdir(), 'moodix-models-table-'));
  t.after(() => rm(data, { recursive: true, force: true }));
  const choices = new ModelChoices(data),
    director = new ModelDirector({ workflows: { list: async () => workflows }, choices });
  return { choices, director, table: await director.table() };
}
// The lines of the page « Modèles » as the server sends them (lib/generation-service.mjs): by family here.
function linesFor(workflows) {
  const named = {
    krea2: 'Krea 2',
    moss: 'MOSS Image',
    qwen_image_edit: 'Qwen-Image-Edit',
    ltx25: 'LTX 2.5',
    minimax_h3: 'MiniMax H3',
    pi_h3: 'pi H3',
    wan_scail2: 'Wan 2.1 SCAIL-2',
    wan22: 'Wan 2.2',
    wan22_camera: 'Wan 2.2 Caméra',
    acestep15: 'ACE-Step 1.5',
    moss_sfx: 'MOSS-SoundEffect v2',
    trellis: 'TRELLIS',
    trellis2: 'TRELLIS.2',
    seedvr2: 'SeedVR2',
    realesrgan_image: 'Real-ESRGAN',
    realesrgan_video: 'Real-ESRGAN',
    rife: 'RIFE',
    ltx25_refilm: 'Changer la caméra (LTX 2.5)',
  };
  const lines = new Map();
  for (const record of workflows) {
    const name = named[record.pipeline] ?? record.name;
    if (!lines.has(name)) lines.set(name, { name, does: '', group: 'image', workflows: [] });
    lines.get(name).workflows.push({ id: record.id, family: record.pipeline });
  }
  return [...lines.values()];
}
const idle = { offers: {}, versions: {}, job: { state: 'idle' } };

test('the rows are the twelve usages of the server, each with an icon of the sprite', async t => {
  const workflows = await shippedWorkflows(),
    { table } = await tableOf(t, workflows),
    rows = rowsOf(table, { lines: linesFor(workflows), workflows, downloads: idle });
  assert.deepEqual(
    rows.map(row => row.label),
    [
      'Créer une image',
      'Retoucher une image',
      'Créer une vidéo',
      'Animer une image',
      'Prolonger une vidéo',
      'Remplacer un personnage',
      'Changer la caméra',
      'Musique',
      'Bruitages',
      'Objet 3D',
      'Agrandir',
      'Interpoler',
    ],
  );
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  for (const icon of Object.values(USAGE_ICONS)) assert.match(html, new RegExp(`<symbol id="i-${icon}"`), icon);
  // (And those of the page: a model of an account, « Localiser », « + » and ✓ of a catalogue, to download.)
  for (const icon of ['cloud', 'target', 'plus', 'check', 'download', 'spark', 'open'])
    assert.match(html, new RegExp(`<symbol id="i-${icon}"`), icon);
  // Today's rules, unchanged until the user chooses (B.1 c): Krea 2 creates, Qwen-Image-Edit retouches, LTX 2.5 films.
  const by = id => rows.find(row => row.id === id);
  assert.equal(by('image').chips.default.name, 'Krea 2');
  assert.equal(by('image_edit').chips.default.name, 'Qwen-Image-Edit');
  assert.equal(by('video').chips.default.name, 'LTX 2.5');
  assert.equal(by('video').chips.default.explicit, false);
  assert.match(by('video').chips.default.title, /choix de Moodix/);
  // Named as the page « Modèles » names them: its line, and what it makes when it holds several.
  assert.deepEqual(by('upscale').chips.also.map(chip => chip.name).sort(), ['Real-ESRGAN · Images', 'Real-ESRGAN · Vidéos']);
  assert.ok(by('extend').chips.also.some(chip => chip.name === 'MiniMax H3'));
  // « Changer la caméra (LTX 2.5) » is « LTX 2.5 » on its chip, its whole name under the pointer.
  assert.equal(by('camera').chips.default.short, 'LTX 2.5');
  assert.match(by('camera').chips.default.title, /Changer la caméra \(LTX 2\.5\)/);
  assert.equal(by('camera').hand, true);
  // No account that creates: no cloud chip anywhere.
  assert.ok(rows.every(row => [row.chips.default, ...row.chips.also].every(chip => !chip || chip.where === 'local')));
});

test('the default chosen by the user is the one shown, and said apart from Moodix’s', async t => {
  const workflows = await shippedWorkflows(),
    { director, choices } = await tableOf(t, workflows),
    context = { lines: linesFor(workflows), workflows, downloads: idle },
    krea = workflows.find(record => record.pipeline === 'krea2');
  await choices.setDefault('image_edit', krea.id);
  const table = await director.table(),
    row = rowsOf(table, context).find(item => item.id === 'image_edit');
  assert.equal(row.chips.default.name, 'Krea 2');
  assert.equal(row.chips.default.explicit, true);
  assert.match(row.chips.default.title, /choisi par vous/);
  assert.ok(row.chips.also.some(chip => chip.name === 'Qwen-Image-Edit'));
  // On the page of Krea 2: default for both of its usages, chosen for one of them.
  const purposes = purposesOf(table, table.models.find(entry => entry.id === krea.id), context);
  assert.deepEqual(
    purposes.map(item => [item.label, item.isDefault, item.explicit]),
    [
      ['Créer une image', true, false],
      ['Retoucher une image', true, true],
    ],
  );
  // The page of Qwen-Image-Edit says who is taken today, and that it can be taken back.
  const qwen = table.models.find(entry => entry.name === 'Qwen-Image-Edit'),
    [edit] = purposesOf(table, qwen, context);
  assert.deepEqual([edit.isDefault, edit.today, edit.refusal], [false, 'Krea 2', '']);
  assert.match(edit.said, /^Prend /);
});

test('a model that cannot do a usage, or is withheld, cannot be dropped there; the reason says why', async t => {
  const workflows = await shippedWorkflows(),
    wan = workflows.find(record => record.pipeline === 'wan22_camera'),
    trellis = workflows.find(record => record.pipeline === 'trellis');
  wan.enabled = false;
  trellis.enabled = false;
  const { table } = await tableOf(t, workflows),
    context = { lines: linesFor(workflows), workflows, downloads: idle },
    krea = table.models.find(entry => entry.name === 'Krea 2');
  assert.equal(dropRefusal(table, krea.id, 'image_edit', context), '');
  assert.equal(dropRefusal(table, krea.id, 'animate', context), 'Krea 2 ne sait pas : animer une image.');
  assert.equal(dropRefusal(table, 'gone', 'image', context), 'Ce modèle n’est plus là.');
  // Not offered to Moodix AI: its chip greyed, with why, and not dropped on a usage the chat asks.
  assert.match(dropRefusal(table, wan.id, 'animate', context), /n’est pas proposé à Moodix AI/);
  const animate = rowsOf(table, context).find(row => row.id === 'animate'),
    chip = animate.chips.also.find(item => item.id === wan.id);
  assert.equal(chip.held, 'Pas proposé à Moodix AI : il reste dans le Studio.');
  assert.match(chip.title, /Pas proposé à Moodix AI/);
  // A usage of the Studio alone (an object in 3D): Moodix AI never makes it, its switch greys nothing there.
  assert.equal(dropRefusal(table, trellis.id, 'object', context), '');
  const object = rowsOf(table, context).find(row => row.id === 'object');
  assert.ok([object.chips.default, ...object.chips.also].every(item => !item.held));
});

test('a model to download, or that this computer cannot run, says so on its chip', async t => {
  const workflows = await shippedWorkflows(),
    ltx = workflows.find(record => record.pipeline === 'ltx25'),
    scail = workflows.find(record => record.pipeline === 'wan_scail2');
  ltx.ready = false;
  ltx.unavailableReason = 'Fichier introuvable pour « Modèle ».';
  scail.ready = false;
  scail.unavailableKind = 'hardware';
  scail.unavailableReason = 'Demande une carte NVIDIA.';
  const downloads = {
      offers: { [ltx.id]: { files: [{ role: 'model', file: 'a' }], bytes: 27.3 * 1024 ** 3, complete: true } },
      versions: {},
      job: { state: 'idle' },
    },
    { table } = await tableOf(t, workflows),
    context = { lines: linesFor(workflows), workflows, downloads },
    rows = rowsOf(table, context),
    video = rows.find(row => row.id === 'video').chips.default,
    replace = rows.find(row => row.id === 'replace').chips.default;
  assert.equal(video.state, 'download');
  assert.match(video.title, /À télécharger · 27,3 Go/);
  assert.equal(replace.state, 'unavailable');
  assert.equal(replace.held, 'Demande une carte NVIDIA.');
  assert.equal(dropRefusal(table, scail.id, 'replace', context), 'Demande une carte NVIDIA.');
  // A download under way.
  const running = { ...downloads, job: { state: 'running', workflowId: ltx.id } };
  assert.equal(stateOf(table.models.find(entry => entry.id === ltx.id), { ...context, downloads: running }).state, 'downloading');
});

test('a usage no model makes here is off, with its reason, and no chip', () => {
  const rows = rowsOf({
    usages: [{ id: 'camera', label: 'Changer la caméra', default: { id: null, explicit: false }, also: [], off: 'Aucun modèle ne le fait ici.' }],
    models: [],
  });
  assert.deepEqual([rows[0].off, rows[0].chips.default, rows[0].chips.also], ['Aucun modèle ne le fait ici.', null, []]);
});

test('a cloud model, when the server gives one, is named by its own name, with its price and its account (0.6.683)', () => {
  const seedance = {
    id: 'cloud:x',
    name: 'Seedance 2.0 Mini',
    where: 'cloud',
    offered: true,
    ready: true,
    usages: ['video'],
    priceFrom: 0.378,
    priceLabel: '≈ 0,38 $ les 5 s',
    routes: [{ account: 'openrouter' }, { account: 'runware' }],
  };
  const unpriced = {
    id: 'cloud:y',
    name: 'Seedream 5.5',
    where: 'cloud',
    offered: true,
    ready: false,
    reason: 'Prix inconnu avant la création : jamais proposé',
    usages: ['video'],
    priceFrom: null,
    priceLabel: 'Prix inconnu avant la création : jamais proposé',
    routes: [{ account: 'openrouter' }],
  };
  const capabilities = {
    usages: [{ id: 'video', label: 'Créer une vidéo', default: { id: 'cloud:x', explicit: true }, also: ['cloud:y'] }],
    models: [seedance, unpriced],
  };
  const [row] = rowsOf(capabilities, { lines: [] });
  assert.deepEqual([row.chips.default.name, row.chips.default.where, row.chips.default.price], ['Seedance 2.0 Mini', 'cloud', '≈ 0,38 $ les 5 s']);
  assert.equal(row.chips.default.title, 'Cloud · ≈ 0,38 $ les 5 s · OpenRouter ou Runware · Par défaut · choisi par vous');
  // Without a price published before: greyed, with its reason, and never the default.
  const [y] = row.chips.also;
  assert.deepEqual([y.state, y.held, y.price], ['unavailable', 'Prix inconnu avant la création : jamais proposé', 'prix inconnu']);
  assert.equal(dropRefusal(capabilities, 'cloud:y', 'video'), 'Prix inconnu avant la création : jamais proposé');
  assert.equal(accountNames(seedance), 'OpenRouter ou Runware');
});

test('the three people: no card that runs a model, and no model of an account, the usage is off, its chips greyed', () => {
  const local = (id, name) => ({ id, name, where: 'local', media: 'video', offered: true, ready: false, usages: ['extend', 'video'] });
  const lines = [{ name: 'LTX 2.5', workflows: [{ id: 'ltx' }] }, { name: 'Wan', workflows: [{ id: 'wan' }] }];
  const workflows = ['ltx', 'wan'].map(id => ({ id, ready: false, unavailableKind: 'hardware', unavailableReason: 'Demande une carte NVIDIA.' }));
  const capabilities = {
    usages: [
      { id: 'extend', label: 'Prolonger une vidéo', default: { id: 'ltx', explicit: false }, also: ['wan'] },
      { id: 'video', label: 'Créer une vidéo', default: { id: 'ltx', explicit: false }, also: ['cloud:x'] },
    ],
    models: [
      local('ltx', 'LTX 2.5'),
      local('wan', 'Wan'),
      { id: 'cloud:x', name: 'Seedance 2.0 Mini', where: 'cloud', offered: true, ready: true, usages: ['video'], priceFrom: 0.38, priceLabel: '≈ 0,38 $', routes: [{ account: 'openrouter' }] },
    ],
  };
  const [extend, video] = rowsOf(capabilities, { lines, workflows, downloads: { offers: {}, job: { state: 'idle' } } });
  assert.equal(extend.only, 'Local seulement : Demande une carte NVIDIA.');
  assert.deepEqual([extend.chips.default.held, extend.chips.also[0].held], ['Demande une carte NVIDIA.', 'Demande une carte NVIDIA.']);
  // A model of an account makes it: the usage is on.
  assert.equal(video.only, '');
});

test('names: a line of several models says what each makes; a chip leaves out the usage it was named after', () => {
  const lines = [{ name: 'Real-ESRGAN', workflows: [{ id: 'a' }, { id: 'b' }] }, { name: 'RIFE', workflows: [{ id: 'c' }] }];
  assert.equal(nameOf({ id: 'a', where: 'local', media: 'image', name: 'Upscale rapide' }, lines), 'Real-ESRGAN · Images');
  assert.equal(nameOf({ id: 'b', where: 'local', media: 'video', name: 'Upscale vidéo' }, lines), 'Real-ESRGAN · Vidéos');
  assert.equal(nameOf({ id: 'c', where: 'local', media: 'video', name: 'Interpoler (RIFE 4.26)' }, lines), 'RIFE');
  assert.equal(nameOf({ id: 'z', where: 'local', name: 'Mon modèle' }, lines), 'Mon modèle');
  assert.equal(chipNameOf('Changer la caméra (LTX 2.5)'), 'LTX 2.5');
  assert.equal(chipNameOf('Krea 2'), 'Krea 2');
});

test('its settings on one line: figures and choices of the user, then its LoRA', () => {
  const families = familyCatalog(),
    family = name => families.find(item => item.family === name);
  const krea = {
    parameters: {
      prompt: { policy: 'model' },
      seed: { policy: 'random' },
      width: { policy: 'model', default: 1024 },
      steps: { policy: 'fixed', value: 8 },
      cfg: { policy: 'fixed', value: 1 },
      denoise: { policy: 'model', default: 0.6 },
      expandPrompt: { policy: 'fixed', value: false },
    },
    loras: [],
  };
  assert.equal(settingsSummary(krea, family('krea2')), 'Étapes 8 · Guidage 1 · Aucun LoRA');
  assert.equal(
    settingsSummary({ ...krea, loras: [{ id: 'a' }, { id: 'b' }, { id: 'c', file: 'shipped.safetensors' }] }, family('krea2')),
    'Étapes 8 · Guidage 1 · 2 LoRA',
  );
  // A value its versions replace: that of the final one; a family that takes no LoRA says nothing of them.
  assert.equal(
    settingsSummary({ parameters: { steps: { policy: 'fixed', value: 30 }, shift: { policy: 'fixed', value: 5 } }, profiles: { final: { parameters: { steps: 20 } } } }, { loras: { max: 0 } }),
    'Étapes 20 · Décalage (shift) 5',
  );
  assert.equal(settingsSummary(null), '');
});

test('its files: how many are found, by what they are', () => {
  const families = familyCatalog(),
    krea = families.find(item => item.family === 'krea2'),
    record = {
      ready: false,
      components: {
        model: { asset: 'm', file: 'm.safetensors' },
        textEncoder: { asset: 't' },
        vae: { asset: 'v' },
        tokenizer: { asset: 'k' },
      },
    };
  const missing = filesOf(record, krea, { files: [{ role: 'model' }] });
  assert.deepEqual([missing.total, missing.found, missing.label], [4, 3, '3 sur 4 trouvés']);
  assert.equal(missing.names.length, 4);
  assert.equal(filesOf({ ...record, ready: true }, krea, null).label, '4 fichiers trouvés');
  // Not ready, and nothing Moodix knows to download: how many it has, not how many are found.
  assert.equal(filesOf(record, krea, null).label, '4 fichiers');
});

test('its licence: the name, its text, the limits under the pointer; those with conditions first', () => {
  assert.equal(licenseOf([]), null);
  const line = licenseOf([
    { name: 'Apache-2.0', url: 'https://a', limits: '', restricted: false },
    { name: 'LTX-2 Community License', url: 'https://ltx', limits: 'Seuil de 10 M$.', restricted: true },
    { name: 'Apache-2.0', url: 'https://a', limits: '', restricted: false },
  ]);
  assert.deepEqual(
    [line.name, line.url, line.limits, line.restricted],
    ['LTX-2 Community License et 1 autre', 'https://ltx', 'LTX-2 Community License : Seuil de 10 M$.', true],
  );
  assert.equal(licenseOf([{ name: 'MIT', url: '', limits: 'Reconditionné.', restricted: false }]).limits, 'Reconditionné.');
});

test('the licences of each model come from the files its workflow names, here or not (0.6.681)', async () => {
  const catalog = JSON.parse(await readFile(new URL('../runner/downloads.json', import.meta.url), 'utf8')),
    workflows = await shippedWorkflows(),
    licenses = licensesByWorkflow(workflows, catalog),
    of = family => licenses[workflows.find(record => record.pipeline === family).id];
  // Those with conditions first: LTX 2.5, MiniMax H3 (its limits in the EU), Krea 2.
  assert.match(of('ltx25')[0].name, /^LTX-2/);
  assert.equal(of('ltx25')[0].restricted, true);
  assert.match(of('minimax_h3')[0].limits, /Union européenne/);
  assert.match(of('krea2')[0].name, /^Krea 2/);
  assert.equal(of('rife')[0].name, 'MIT');
  // Each model that downloads files has its licence.
  for (const record of workflows)
    if (Object.values(record.components ?? {}).some(policy => catalog[policy?.file])) assert.ok(licenses[record.id], record.name);
});

test('« Ouvrir » opens a folder of the models, and no other path (0.6.683)', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'moodix-open-folder-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const spawned = [],
    spawnProcess = (command, args, options) => {
      spawned.push([command, args, options.shell]);
      return { once() {}, unref() {} };
    };
  assert.deepEqual(await openFolder(folder + '/', [folder], { platform: 'win32', spawnProcess }), { opened: folder });
  assert.deepEqual(spawned, [['explorer.exe', [folder], false]]);
  await assert.rejects(openFolder('C:/Windows', [folder], { platform: 'win32', spawnProcess }), /Seuls les dossiers des modèles/);
  await assert.rejects(openFolder('', [folder], { spawnProcess }), /Aucun dossier/);
  await assert.rejects(openFolder(join(folder, 'absent'), [join(folder, 'absent')], { spawnProcess }), /n’existe pas encore/);
  assert.equal(spawned.length, 1);
});

test('what a model takes, in a sentence for a bubble', () => {
  assert.equal(saidSentence({ takes: ['une image de début', 'une image de fin'], refuses: ['des sujets'] }), 'Prend une image de début et une image de fin. Ne prend pas des sujets.');
  assert.equal(saidSentence({ takes: [], refuses: [] }), 'Seulement depuis un texte.');
  assert.equal(saidSentence(null), '');
});
