import test from 'node:test';
import assert from 'node:assert/strict';
import { familyCatalog } from './fixtures/contrats.mjs';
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
} from '../public/models-table.mjs';

test('a usage no model makes here is off, with its reason, and no chip', () => {
  const rows = rowsOf({
    usages: [{ id: 'camera', label: 'Changer d’angle', default: { id: null, explicit: false }, also: [], off: 'Aucun modèle ne le fait ici.' }],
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
  assert.equal(chipNameOf('Changer d’angle (LTX 2.5)'), 'LTX 2.5');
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

test('what a model takes, in a sentence for a bubble', () => {
  assert.equal(saidSentence({ takes: ['une image de début', 'une image de fin'], refuses: ['des sujets'] }), 'Prend une image de début et une image de fin. Ne prend pas des sujets.');
  assert.equal(saidSentence({ takes: [], refuses: [] }), 'Seulement depuis un texte.');
  assert.equal(saidSentence(null), '');
});
