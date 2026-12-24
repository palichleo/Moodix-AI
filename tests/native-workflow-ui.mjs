import test from 'node:test';
import { familyCatalog } from './fixtures/contrats.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateNativeWorkflow } from './fixtures/contrats.mjs';
import { setupNativeWorkflows } from '../public/native-workflow-ui.mjs';
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
// (0.6.506) The engine of a new installation as the server says it on Windows (measured on 27/11): « 2,1 Go ».
const ENGINE = 2_300_676_470;

function fixture() {
  const nodes = new Map();
  class Element {
    constructor(tag = 'div', className = '', text = '') {
      this.tagName = tag.toUpperCase();
      this.className = className;
      this.textContent = text;
      this.children = [];
      this.listeners = {};
      this.hidden = false;
      this.value = '';
      this.checked = false;
      this.disabled = false;
      this.dataset = {};
      this.style = {};
      this.attributes = {};
      this.classList = { toggle() {}, add() {}, remove() {} };
    }
    set id(value) {
      this._id = value;
      nodes.set(value, this);
    }
    get id() {
      return this._id;
    }
    append(...items) {
      this.children.push(...items);
      for (const item of items) item.parent = this;
    }
    prepend(...items) {
      this.children.unshift(...items);
      for (const item of items) item.parent = this;
    }
    replaceChildren(...items) {
      this.children = [];
      this.append(...items);
    }
    remove() {
      if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this);
    }
    setAttribute(key, value) {
      this.attributes[key] = value;
    }
    getAttribute(key) {
      return this.attributes[key] ?? null;
    }
    addEventListener(type, fn) {
      (this.listeners[type] ??= []).push(fn);
    }
    focus() {
      this.focused = true;
    }
    scrollIntoView() {}
    querySelectorAll() {
      return this.children
        .flatMap(child => [child, ...child.querySelectorAll()])
        .filter(child => ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'FIELDSET'].includes(child.tagName));
    }
  }
  for (const match of html.matchAll(/<([a-z][a-z0-9]*)\b([^>]*\bid="([^"]+)"[^>]*)>/g)) {
    const element = new Element(match[1]);
    element.id = match[3];
    element.hidden = /\bhidden(?:\s|$)/.test(match[2]);
  }
  const $ = id => nodes.get(id) || null;
  // The page hears the keys too (Échap in the editor): `press` sends it one.
  const heard = {};
  const document = {
    getElementById: $,
    createElement: tag => new Element(tag),
    // Where the focus is when a model is opened: « Modèles », in the settings.
    activeElement: $('settings-tab-workflows'),
    addEventListener: (type, fn) => (heard[type] ??= []).push(fn),
    press: event => (heard.keydown ?? []).forEach(fn => fn(event)),
  };
  const template = {
    schemaVersion: 1,
    id: 'image-test',
    name: 'Portrait',
    description: 'Portraits in studio',
    enabled: false,
    pipeline: 'krea2',
    mediaType: 'image',
    components: {
      model: { policy: 'fixed', asset: 'model-one' },
      textEncoder: { policy: 'fixed', asset: 'encoder-one' },
      tokenizer: { policy: 'fixed', asset: 'tokenizer-one' },
      vae: { policy: 'fixed', asset: 'vae-one' },
    },
    parameters: {
      prompt: { policy: 'model', type: 'string', maxLength: 8000 },
      seed: { policy: 'random', type: 'integer' },
      width: { policy: 'fixed', value: 512 },
      height: { policy: 'fixed', value: 512 },
      steps: { policy: 'fixed', value: 8 },
    },
    loras: [],
    references: [],
  };
  const calls = [],
    tokenizerRequests = [],
    workflows = [structuredClone(template)];
  let failSave = false;
  const api = async (route, body) => {
    calls.push({ route, body: structuredClone(body) });
    if (route === 'generation')
      return Response.json({
        config: { enabled: true, autoAllow: false, maxIterations: 5, pythonPath: '' },
        folders: {
          model: 'C:/atelier/models/checkpoints',
          textEncoder: 'C:/atelier/models/LLMs',
          vae: 'C:/atelier/models/VAE',
          lora: 'C:/atelier/models/LoRa',
        },
        // (0.6.131) Where each kind of file is when no folder is set apart for it: the same here.
        defaultFolders: {
          model: 'C:/atelier/models/checkpoints',
          textEncoder: 'C:/atelier/models/LLMs',
          vae: 'C:/atelier/models/VAE',
          lora: 'C:/atelier/models/LoRa',
        },
        runner: { state: 'ready', capabilities: { krea2: true } },
        families: familyCatalog(),
        workflows,
        assets: [
          { id: 'model-one', kind: 'model', pipeline: 'krea2', path: 'model.safetensors' },
          { id: 'encoder-one', kind: 'textEncoder', pipeline: 'krea2', path: 'encoder.safetensors' },
          {
            id: 'tokenizer-one',
            kind: 'tokenizer',
            pipeline: 'krea2',
            path: 'C:/comfy/text_encoders/qwen25_tokenizer',
          },
          { id: 'vae-one', kind: 'vae', pipeline: 'krea2', path: 'vae.safetensors' },
          { id: 'lora-one', kind: 'lora', pipeline: 'krea2', path: 'lora.safetensors' },
        ],
      });
    if (route === 'files/choose') return Response.json({ path: 'C:/models/new.safetensors' });
    if (route === 'generation/assets')
      return Response.json({ asset: { id: 'model-new', path: body.path, kind: body.kind, family: body.family } });
    if (route === 'generation/tokenizer') {
      tokenizerRequests.push(body);
      return Response.json({
        asset: {
          id: 'tokenizer-one',
          kind: 'tokenizer',
          family: 'krea2',
          path: 'C:/comfy/text_encoders/qwen25_tokenizer',
        },
      });
    }
    if (route === 'generation/workflows' && body) {
      if (failSave) throw Error('Composant incompatible : choisissez un modèle Krea2.');
      const index = workflows.findIndex(item => item.id === body.id);
      if (index < 0) workflows.push(body);
      else workflows[index] = body;
      return Response.json({ workflow: body });
    }
    throw Error('Unexpected ' + route);
  };
  return {
    $,
    nodes,
    document,
    template,
    workflows,
    calls,
    tokenizerRequests,
    api,
    node: (...args) => new Element(...args),
    set failSave(value) {
      failSave = value;
    },
  };
}
async function setup(t) {
  const f = fixture(),
    previous = globalThis.document;
  globalThis.document = f.document;
  t.after(() => {
    globalThis.document = previous;
  });
  f.ui = setupNativeWorkflows({ api: f.api, state: {}, node: f.node, notice() {} });
  await f.ui.refresh();
  return f;
}

test('private setup progress refreshes without overwriting unsaved settings or blocking the editor', async t => {
  const f = await setup(t);
  f.$('generation-vae-root').value = 'D:/VAE';
  f.ui.updateRunner({ state: 'installing', progress: 'Installation des bibliothèques…' });
  assert.match(f.$('generation-status').textContent, /Préparation automatique.*bibliothèques/);
  assert.equal(f.$('generation-vae-root').value, 'D:/VAE');
  f.ui.updateRunner({ state: 'ready' });
  assert.match(f.$('generation-status').textContent, /Prêt/);
  assert.equal(f.$('generation-vae-root').value, 'D:/VAE');
});

test('the folder of the models not found is said over its field, in the place of its words, which come back with it', async t => {
  const f = await setup(t),
    line = f.$('generation-models-dir-said');
  line.textContent = 'Moodix y cherche tous vos modèles';
  const ui = setupNativeWorkflows({ api: f.api, state: {}, node: f.node, notice() {} });
  ui.modelsFolderMissing('E:\\Modèles');
  assert.equal(line.textContent, 'Dossier des modèles introuvable : E:\\Modèles. Son disque est-il branché ?');
  ui.modelsFolderMissing('');
  assert.equal(line.textContent, 'Moodix y cherche tous vos modèles');
});

test('invalid server save preserves editor and last valid workflow', async t => {
  const f = await setup(t);
  await f.ui.edit(f.template);
  f.$('native-workflow-description').value = 'Incompatible edit';
  f.failSave = true;
  assert.equal(await f.ui.saveEditor(), false);
  assert.equal(f.ui.isEditing(), true);
  assert.equal(f.workflows[0].description, 'Portraits in studio');
  assert.match(f.$('native-workflow-error').textContent, /incompatible/);
  assert.equal(f.$('native-workflow-description').value, 'Incompatible edit');
});

test('settings read native generation values and descriptions come from workflow records', async t => {
  const f = await setup(t);
  // (21/12) Ce que Moodix AI lance seul n'est plus envoyé d'ici : le serveur garde ce qu'il a.
  assert.deepEqual(f.ui.values(), {
    enabled: true,
    pythonPath: '',
    modelsDir: '',
    modelRoot: '',
    vaeRoot: '',
    loraRoot: '',
    textEncoderRoot: '',
    tokenizerRoot: '',
    upscaleRoot: '',
    latentUpscaleRoot: '',
  });
  assert.equal(
    f.calls.some(call => call.route === 'comfy'),
    false,
  );
});

test('an unchanged native prompt policy remains valid against the shared catalog contract', async t => {
  const { validateNativeWorkflow } = await import('./fixtures/contrats.mjs');
  const f = await setup(t);
  await f.ui.edit(f.template);
  await f.ui.saveEditor();
  const saved = f.calls.find(call => call.route === 'generation/workflows').body;
  assert.doesNotThrow(() => validateNativeWorkflow(saved));
});

test('shipped pipeline templates round-trip through the editor without corrupting their policy contract', async t => {
  const { validateNativeWorkflow } = await import('./fixtures/contrats.mjs'),
    { families, familyTemplate } = await import('./fixtures/contrats.mjs');
  for (const manifest of Object.values(families())) {
    const f = await setup(t),
      record = familyTemplate(manifest);
    await f.ui.edit(record);
    assert.equal(await f.ui.saveEditor(), true);
    assert.doesNotThrow(() => validateNativeWorkflow(f.calls.find(call => call.route === 'generation/workflows').body));
  }
});

test('closing settings cancels native refresh without surfacing an obsolete error', async t => {
  const f = await setup(t);
  const ui = setupNativeWorkflows({
    state: {},
    node: f.node,
    notice() {},
    api: async (route, body, { signal } = {}) => {
      if (route === 'generation')
        await new Promise((resolve, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
        );
      return f.api(route, body);
    },
  });
  const pending = ui.refresh();
  ui.cancelSettings();
  await assert.doesNotReject(pending);
});

// (0.6.547) Settings opened in the first second: their refresh was overtaken by the one of the start of the
// page and resolved with the fields still empty, kept as such, and « Annuler » asked about changes.
for (const later of [undefined, { settings: false }])
  test('a refresh overtaken by a newer one resolves once the settings fields are filled (' +
    (later ? 'newer without settings' : 'newer with settings') + ')', async t => {
    const f = fixture(),
      previous = globalThis.document;
    globalThis.document = f.document;
    t.after(() => {
      globalThis.document = previous;
    });
    let calls = 0,
      open;
    const gate = new Promise(resolve => (open = resolve));
    const ui = setupNativeWorkflows({
      state: {},
      node: f.node,
      notice() {},
      api: async (route, body) => {
        if (route === 'generation' && ++calls === 2) await gate;
        return f.api(route, body);
      },
    });
    const first = ui.refresh(),
      second = ui.refresh(later);
    setTimeout(open, 20);
    await first;
    assert.equal(f.$('generation-vae-root').value, 'C:/atelier/models/VAE');
    await second;
  });

test('every static control used during settings initialization exists in the shipped HTML', async t => {
  const f = await setup(t);
  assert.ok(f.ui);
  // (0.6.664) Génération in the groups of the maquette. (21/12) « Ce que Moodix AI lance seul » l'a quittée pour les
  // Autorisations de Moodix AI, avec la ligne « Une création cloud ».
  assert.doesNotMatch(html, /data-settings-section="Ce que Moodix AI lance seul"|id="generation-auto|id="generation-cloud"/);
  assert.match(html, /class="settings-block workflow-settings models-page" data-settings-section="Modèles"/);
  // (0.6.119) The page « Création »: its tab, no word of help, the buttons of before never shown,
  // and at its foot « Fichiers »: the folder of the models and the token.
  assert.match(html, /<span class="settings-tab-label">Création<\/span>/);
  assert.doesNotMatch(html, /<span class="settings-tab-label">Workflows<\/span>|<h2 class="settings-panel-title">Workflows<\/h2>/);
  const page = html.slice(html.indexOf('id="settings-panel-workflows"'), html.indexOf('id="settings-panel-interface"'));
  // (0.6.650) Its own page without a word of help; « Localiser mes modèles », a sub-page of it, has the folders.
  assert.doesNotMatch(page.slice(0, page.indexOf('data-settings-page="localiser"')), /help-tip|ComfyUI n’est pas|Enregistrer le jeton/);
  assert.match(page, /<label for="generation-models-dir">Dossier des modèles<\/label>.*<button id="generation-models-dir-browse"[^>]*>Localiser<\/button>/);
  // (0.6.784, retour du 05/12) No block « Hugging Face » in this tab any more, nor « Ajouter un modèle »: the token is
  // asked for by the download that needs it (Paramètres › Cloud), and the button of the head is « Modèles cloud ».
  const tab = page.slice(0, page.indexOf('id="settings-panel-cloud"'));
  assert.doesNotMatch(tab, /Hugging Face|hf-token|Coller un jeton|Ajouter un modèle|Un fichier sur cet ordinateur|Un LoRA/);
  assert.match(page, /<button type="button" id="models-cloud-open" class="bouton creux settings-head-button" data-settings-open="ajouter">.*<\/svg>Modèles cloud<\/button>/);
  assert.match(page, /data-settings-page="ajouter"[^>]*>.*<h2 class="settings-panel-title">Modèles cloud<\/h2>/s);
  assert.match(html, /<symbol id="i-sliders"/);
  assert.doesNotMatch(
    html,
    /Importer un JSON natif|Convertir Krea avec sauvegarde|Format d’origine|Seuls ces deux formats/,
  );
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(html.includes('native-comfy-file'), false);
});

test('Krea 2 is created by Atelier’s engine: its tokenizer is asked for, and proposed from the encoder', async t => {
  const f = await setup(t),
    record = structuredClone(f.template);
  delete record.components.tokenizer;
  await f.ui.edit(record);
  await new Promise(resolve => setImmediate(resolve));
  const ids = element => [element.id, ...element.children.flatMap(ids)].filter(Boolean);
  assert.ok(ids(f.$('native-workflow-components')).includes('native-component-textEncoder'));
  assert.ok(ids(f.$('native-workflow-components')).includes('native-component-tokenizer'));
  // The one that matches the encoder is asked of the server, and taken.
  assert.deepEqual(f.tokenizerRequests, [{ encoder: 'encoder-one', family: 'krea2' }]);
  assert.equal(await f.ui.saveEditor(), true);
  assert.deepEqual(f.workflows.at(-1).components.tokenizer, { policy: 'fixed', asset: 'tokenizer-one' });
});

// ----------------------------------------------------------------------------- (0.6.680-0.6.683) Paramètres › Modèles
// The table of the usages and the page of a model (public/models-ui.mjs, maquette du 05/12). Every action of the list
// of before (0.6.119-0.6.509) is in the page of its model: « Proposé à Moodix AI », its download and its licence, its
// account, its versions and « Utiliser », « Rétablir les réglages de Moodix », « Réafficher les modèles retirés ».
const GIGA = 1024 ** 3;
// (`under`, every element under a root, is the one of the tests of the page of a model, further down.)
const find = (root, name) => under(root).filter(item => String(item.className).split(' ').includes(name)),
  words = root => under(root).map(item => item.textContent).filter(Boolean);
/** An entry of the table of the server (GET /api/capabilities, lib/model-director.mjs). */
const entry = (id, name, usages, more = {}) => ({
  id,
  name,
  where: 'local',
  media: 'image',
  description: `${name} : ce que Moodix AI lit.`,
  original: `${name} : ce que Moodix AI lit.`,
  words: null,
  ready: true,
  reason: '',
  offered: true,
  builtin: true,
  usages,
  uses: { create_image: { roles: {}, needs: [] } },
  said: { create_image: { takes: ['une image à modifier'], refuses: ['des sujets'] } },
  defaultFor: [],
  ...more,
});
/** A row of the table: its default, the others. */
const usage = (id, label, first, also = [], more = {}) => ({
  id,
  label,
  verb: 'create_image',
  hand: false,
  default: { id: first, explicit: false },
  also,
  ...more,
});
async function modelsPage(t, { workflows = [], lines = [], table, downloads = null, licenses = {}, hidden = 0 } = {}) {
  const f = await setup(t);
  f.workflows.push(...workflows);
  f.table = structuredClone(table);
  f.downloads = downloads ?? { offers: {}, versions: {}, job: { state: 'idle' }, hasToken: false };
  f.lines = lines;
  f.hidden = hidden;
  f.pages = [];
  f.accounts = 0;
  f.whys = [];
  f.tokens = [];
  const api = f.api;
  f.api = async (route, body) => {
    if (route === 'generation')
      return Response.json({
        ...(await (await api(route)).json()),
        models: f.lines,
        downloads: f.downloads,
        hiddenWorkflows: f.hidden,
      });
    if (route === 'capabilities') return Response.json(f.table);
    if (route === 'model-licenses') return Response.json(licenses);
    if (route === 'capabilities/default') {
      f.calls.push({ route, body: structuredClone(body) });
      const row = f.table.usages.find(item => item.id === body.usage),
        before = row.default.id;
      row.default = body.model ? { id: body.model, explicit: true } : { id: row.moodix ?? before, explicit: false };
      row.also = [...new Set([before, ...row.also])].filter(id => id !== row.default.id);
      return Response.json(f.table);
    }
    if (route === 'capabilities/words') {
      f.calls.push({ route, body: structuredClone(body) });
      const model = f.table.models.find(item => item.id === body.model),
        changed = typeof body.text === 'string' && body.text.trim() !== '';
      model.words = changed ? body.text.trim() : null;
      model.description = changed ? body.text.trim() : model.original;
      return Response.json({ model: body.model, words: model.description, original: model.original, changed });
    }
    if (route === 'downloads/token') {
      f.tokens.push(body);
      f.downloads = { ...f.downloads, hasToken: true };
      for (const offer of Object.values(f.downloads.offers)) offer.needsToken = false;
      return Response.json({ hasToken: true });
    }
    if (['generation/models/version', 'generation/models/offered', 'generation/reset', 'generation/unhide'].includes(route)) {
      f.calls.push({ route, body: structuredClone(body) });
      if (route === 'generation/unhide') f.hidden = 0;
      return Response.json({ ...(await (await f.api('generation')).json()) });
    }
    return api(route, body);
  };
  f.ui = setupNativeWorkflows({
    api: (...args) => f.api(...args),
    state: {},
    node: f.node,
    notice() {},
    onShowPage: page => f.pages.push(page),
    // (0.6.784) Both lead to the list of Paramètres › Cloud, with why said there.
    onGoAccounts: why => {
      f.accounts++;
      f.whys.push(why);
    },
    // (0.6.730) The token is pasted in Paramètres › Cloud › Hugging Face; here, saved there as the server would.
    onGoToken: why => f.tokens.push(why),
    // The Studio reads its models again.
    onDownloaded: () => (f.downloaded = (f.downloaded ?? 0) + 1),
  });
  await f.ui.refresh();
  f.chip = (usageId, name) =>
    find(f.$('workflow-list'), 'mx-chip').find(
      chip =>
        (chip.dataset.usage === usageId || (chip.dataset.usages ?? '').split(' ').includes(usageId)) && words(chip).join(' ').includes(name),
    );
  f.row = usageId => find(f.$('workflow-list'), 'mx-row').find(row => row.dataset.usage === usageId);
  f.body = () => f.$('model-page-body');
  f.button = (root, text) => under(root).find(item => item.tagName === 'BUTTON' && words(item).join(' ') === text);
  return f;
}
const made = (f, id, name, pipeline, mediaType, more = {}) => ({
  ...structuredClone(f.template),
  id,
  name,
  pipeline,
  mediaType,
  builtin: true,
  enabled: true,
  ready: true,
  ...more,
});

test('the table: a row a usage, its model by default and the others, each a chip that opens its page (0.6.680)', async t => {
  const base = await setup(t);
  const table = {
    usages: [
      usage('image', 'Créer une image', 'krea', ['moss']),
      usage('image_edit', 'Retoucher une image', 'qwen', ['krea']),
      usage('upscale', 'Agrandir', 'esr-image', ['esr-video'], { verb: 'upscale' }),
      usage('camera', 'Changer d’angle', 'refilm', [], { verb: 'refilm_video', hand: true }),
      usage('object', 'Objet 3D', null, [], { verb: 'create_object', hand: true, off: 'Aucun modèle ne le fait ici.' }),
    ],
    models: [
      entry('krea', 'Krea 2', ['image', 'image_edit']),
      entry('moss', 'MOSS Image', ['image'], { offered: false }),
      entry('qwen', 'Qwen-Image-Edit', ['image_edit']),
      entry('esr-image', 'Upscale rapide', ['upscale']),
      entry('esr-video', 'Upscale vidéo', ['upscale'], { media: 'video' }),
      entry('refilm', 'Changer d’angle (LTX 2.5)', ['camera'], { media: 'video' }),
    ],
    cloud: { on: false },
  };
  const lines = [
    { name: 'Krea 2', workflows: [{ id: 'krea', version: 'Turbo' }] },
    { name: 'MOSS Image', workflows: [{ id: 'moss', version: 'SFT' }] },
    { name: 'Qwen-Image-Edit', workflows: [{ id: 'qwen' }] },
    { name: 'Real-ESRGAN', workflows: [{ id: 'esr-image', version: '×4 Plus' }, { id: 'esr-video', version: '×2 Plus' }] },
    { name: 'Changer d’angle (LTX 2.5)', workflows: [{ id: 'refilm' }] },
  ];
  const workflows = [
    made(base, 'krea', 'Krea 2', 'krea2', 'image'),
    made(base, 'moss', 'MOSS Image', 'moss', 'image', { enabled: false }),
    made(base, 'qwen', 'Qwen-Image-Edit', 'qwen_image_edit', 'image'),
    made(base, 'esr-image', 'Upscale rapide', 'realesrgan_image', 'image'),
    made(base, 'esr-video', 'Upscale vidéo', 'realesrgan_video', 'video'),
    made(base, 'refilm', 'Changer d’angle (LTX 2.5)', 'ltx25_refilm', 'video'),
  ];
  const f = await modelsPage(t, { workflows, lines, table });
  const rows = find(f.$('workflow-list'), 'mx-row');
  assert.deepEqual(
    rows.map(row => [row.dataset.usage, ...row.children.filter(cell => cell.className !== 'mx-choices').map(cell => words(cell).join(' '))]),
    [
      ['image', 'Créer', 'Krea 2'],
      ['image_edit', 'Modifier', 'Qwen-Image-Edit'],
      // (22/12) Un usage de deux genres a une ligne dans chacun, avec le modèle de ce genre.
      ['upscale', 'Upscale', 'Real-ESRGAN · Images'],
      ['upscale', 'Upscale', 'Real-ESRGAN · Vidéos'],
      ['camera', 'Changer d’angle', 'LTX 2.5'],
      ['object', 'Objet 3D', '—'],
    ],
  );
  // Two blocks, the « ? » of the first saying how the default changes; no word of the cloud without an account.
  assert.deepEqual(find(f.$('workflow-list'), 'mx-group-title').map(item => words(item)[0]), ['Qui fait quoi', 'Vos modèles']);
  assert.match(find(f.$('workflow-list'), 'mx-help')[0].title, /le chevron à côté de son nom, ou sa page/);
  // The four kinds: « Image » first, the others hidden; « 3D » shows its row.
  const shown = () => rows.filter(row => !row.hidden).map(row => row.dataset.usage);
  assert.deepEqual(shown(), ['image', 'image_edit', 'upscale']);
  const upscalers = () => rows.filter(row => !row.hidden && row.dataset.usage === 'upscale').map(row => words(find(row, 'mx-default')[0]).join(' ')),
    listed = () => find(f.$('workflow-list'), 'mx-model').filter(item => !item.hidden).map(item => item.dataset.model);
  assert.deepEqual([upscalers(), listed()], [['Real-ESRGAN · Images'], ['krea', 'moss', 'qwen', 'esr-image']]);
  find(f.$('workflow-list'), 'mx-kind')[1].onclick();
  // Sous « Vidéo », celui qui sait les vidéos, sans liste : le défaut de l'usage est celui des images.
  assert.deepEqual([upscalers(), listed()], [['Real-ESRGAN · Vidéos'], ['esr-video', 'refilm']]);
  assert.equal(find(rows.filter(row => row.dataset.usage === 'upscale')[1], 'mx-choose').length, 0);
  find(f.$('workflow-list'), 'mx-kind')[3].onclick();
  assert.deepEqual(shown(), ['object']);
  find(f.$('workflow-list'), 'mx-kind')[0].onclick();
  // « Vos modèles »: one line a model, with what it does.
  assert.deepEqual(
    find(f.$('workflow-list'), 'mx-model').map(item => [item.dataset.model, words(find(item, 'mx-does')[0]).join(' ')]).slice(0, 3),
    [['krea', 'Créer, modifier'], ['moss', 'Créer'], ['qwen', 'Modifier']],
  );
  assert.doesNotMatch(words(f.$('workflow-list')).join(' '), /[Cc]loud|en ligne/);
  // The default is full, said Moodix's; a model not offered to Moodix AI is greyed, and says why.
  assert.deepEqual([f.chip('image', 'Krea 2').dataset.default, f.chip('image', 'Krea 2').title], ['moodix', 'Par défaut · choix de Moodix']);
  assert.deepEqual(
    [f.chip('image', 'MOSS Image').dataset.held, f.chip('image', 'MOSS Image').title],
    ['true', 'Pas proposé à Moodix AI : il reste dans le Studio.'],
  );
  // « LTX 2.5 » in the row « Changer d’angle »: its whole name under the pointer; the usages of the Studio alone say it.
  assert.match(f.chip('camera', 'LTX 2.5').title, /^Changer d’angle \(LTX 2\.5\)/);
  assert.equal(find(f.row('camera'), 'mx-usage')[0].title, 'Dans le Studio seulement : Moodix AI ne le fait pas.');
  assert.deepEqual([f.row('object').dataset.off, find(f.row('object'), 'mx-usage')[0].title], ['true', 'Aucun modèle ne le fait ici.']);
  // A chip is a button: it opens the page of its model, « ‹ Modèles » before its name.
  const chip = f.chip('image_edit', 'Krea 2');
  assert.equal(chip.tagName, 'BUTTON');
  chip.onclick();
  assert.deepEqual(f.pages, ['modele']);
  assert.deepEqual(
    [f.$('model-page-title').textContent, f.$('model-page-badge').textContent, f.$('model-page-does').textContent],
    ['Krea 2', 'LOCAL', 'Créer · Modifier'],
  );
  assert.equal(f.$('model-page-back').focused, true);
  assert.deepEqual(words(f.$('model-page-back')), ['Création']);
  // Back: the table, the focus on the chip that had opened it.
  f.$('model-page-back').onclick();
  assert.deepEqual(f.pages, ['modele', '']);
  assert.equal(f.chip('image_edit', 'Krea 2').focused, true);
});

test('the chevron of a row lists the models that do it; one chosen is the default, « Choix de Moodix » gives it back', async t => {
  const base = await setup(t);
  const table = {
    usages: [usage('image', 'Créer une image', 'krea', ['moss']), usage('image_edit', 'Retoucher une image', 'qwen', ['krea'])],
    models: [entry('krea', 'Krea 2', ['image', 'image_edit']), entry('moss', 'MOSS Image', ['image']), entry('qwen', 'Qwen-Image-Edit', ['image_edit'])],
  };
  const f = await modelsPage(t, {
    table,
    workflows: [made(base, 'krea', 'Krea 2', 'krea2', 'image'), made(base, 'moss', 'MOSS Image', 'moss', 'image'), made(base, 'qwen', 'Qwen-Image-Edit', 'qwen_image_edit', 'image')],
    lines: [{ name: 'Krea 2', workflows: [{ id: 'krea' }] }, { name: 'MOSS Image', workflows: [{ id: 'moss' }] }, { name: 'Qwen-Image-Edit', workflows: [{ id: 'qwen' }] }],
  });
  const choices = usageId => {
    find(f.row(usageId), 'mx-choose')[0].onclick();
    return find(f.row(usageId), 'mx-choice');
  };
  const listed = choices('image');
  assert.deepEqual(listed.map(item => [words(item)[0], item.getAttribute('aria-checked')]), [['Krea 2', 'true'], ['MOSS Image', 'false']]);
  await listed[1].onclick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.calls.filter(call => call.route === 'capabilities/default').map(call => call.body), [{ usage: 'image', model: 'moss' }]);
  assert.deepEqual([words(find(f.row('image'), 'mx-default')[0]).join(' '), f.chip('image', 'MOSS Image').dataset.default], ['MOSS Image', 'chosen']);
  assert.match(f.chip('image', 'MOSS Image').title, /choisi par vous/);
  const again = choices('image'),
    back = again.at(-1);
  assert.equal(words(back)[0], 'Choix de Moodix');
  await back.onclick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.calls.filter(call => call.route === 'capabilities/default').at(-1).body, { usage: 'image', model: null });
});

test('the page of a model: « Proposé à Moodix AI » first, its words, what it is for, « Prendre par défaut » (0.6.682)', async t => {
  const base = await setup(t);
  const table = {
    usages: [usage('image', 'Créer une image', 'krea', ['moss']), usage('image_edit', 'Retoucher une image', 'qwen', ['krea'])],
    models: [entry('krea', 'Krea 2', ['image', 'image_edit']), entry('moss', 'MOSS Image', ['image']), entry('qwen', 'Qwen-Image-Edit', ['image_edit'])],
  };
  const krea = made(base, 'krea', 'Krea 2', 'krea2', 'image');
  const f = await modelsPage(t, {
    table,
    workflows: [krea, made(base, 'moss', 'MOSS Image', 'moss', 'image'), made(base, 'qwen', 'Qwen-Image-Edit', 'qwen_image_edit', 'image')],
    lines: [{ name: 'Krea 2', workflows: [{ id: 'krea', version: 'Turbo' }] }, { name: 'MOSS Image', workflows: [{ id: 'moss' }] }, { name: 'Qwen-Image-Edit', workflows: [{ id: 'qwen' }] }],
    licenses: {
      krea: [
        { name: 'Krea 2 Community License Agreement v.1', url: 'https://krea.ai/license', limits: 'Sous 1 million de dollars.', restricted: true },
        { name: 'Apache-2.0', url: 'https://spdx.org/licenses/Apache-2.0.html', limits: '', restricted: false },
      ],
    },
  });
  f.chip('image', 'Krea 2').onclick();
  const body = f.body();
  // Its blocks, in the order of the maquette: what it is used for, Moodix AI, its starting settings, its files.
  assert.deepEqual(body.children.map(item => item.className), ['mx-group', 'mx-group mx-offer', 'mx-group mx-starting', 'mx-group']);
  assert.deepEqual(find(body, 'mx-group-title').map(item => item.textContent), ['Il sert à', 'Moodix AI', 'Ses réglages de départ', 'Ses fichiers']);
  // « Proposé à Moodix AI »: on, a switch the keys reach, saved at once (each workflow of the model, as before).
  const box = () => f.$('model-offered');
  assert.deepEqual([box().type, box().checked, box().attributes.role, box().attributes['aria-label']], ['checkbox', true, 'switch', 'Proposer Krea 2 à Moodix AI']);
  box().checked = false;
  await box().onchange();
  assert.deepEqual(
    f.calls.filter(call => call.route === 'generation/workflows' && call.body).map(call => [call.body.id, call.body.enabled]),
    [['krea', false]],
  );
  // What the server refuses is said in the page, and the switch goes back.
  f.failSave = true;
  box().checked = true;
  await box().onchange();
  assert.equal(box().checked, false);
  assert.match(f.$('model-page-status').textContent, /Composant incompatible/);
  f.failSave = false;
  // « Quand il le choisit »: the text Moodix AI reads, saved as it is left; « Rétablir » gives its words of origin.
  const area = () => f.$('model-when');
  assert.equal(area().value, 'Krea 2 : ce que Moodix AI lit.');
  assert.equal(find(body, 'mx-reset-words')[0].hidden, true);
  area().value = 'Photos, illustrations.';
  await area().onblur();
  assert.deepEqual(f.calls.filter(call => call.route === 'capabilities/words').map(call => call.body), [{ model: 'krea', text: 'Photos, illustrations.' }]);
  const reset = find(f.body(), 'mx-reset-words')[0];
  assert.equal(reset.hidden, false);
  assert.match(reset.title, /^Reprendre le texte d’origine : Krea 2/);
  await reset.onclick();
  assert.deepEqual(f.calls.filter(call => call.route === 'capabilities/words').at(-1).body, { model: 'krea', text: null });
  assert.deepEqual([area().value, reset.hidden], ['Krea 2 : ce que Moodix AI lit.', true]);
  // « Il sert à » : default of one usage (Moodix's choice), today Qwen-Image-Edit for the other, which it can take.
  const purposes = () => find(f.body(), 'mx-purpose-line');
  assert.deepEqual(purposes().map(row => words(row).join(' | ')), [
    'Créer | Choix de Moodix | Utilisé',
    'Modifier | Qwen-Image-Edit | L’utiliser',
  ]);
  // What it takes there, under the pointer.
  assert.equal(find(purposes()[1], 'mx-name')[0].title, 'Prend une image à modifier. Ne prend pas des sujets.');
  await f.button(purposes()[1], 'L’utiliser').onclick();
  assert.deepEqual(f.calls.filter(call => call.route === 'capabilities/default').map(call => call.body), [{ usage: 'image_edit', model: 'krea' }]);
  assert.deepEqual(purposes().map(row => words(row).join(' | ')), [
    'Créer | Choix de Moodix | Utilisé',
    'Modifier | Choisi par vous | Utilisé | Rendre à Moodix',
  ]);
  // Given back to Moodix.
  f.table.usages[1].moodix = 'qwen';
  await f.button(purposes()[1], 'Rendre à Moodix').onclick();
  assert.deepEqual(f.calls.filter(call => call.route === 'capabilities/default').at(-1).body, { usage: 'image_edit', model: null });
  // Its starting settings, set in the page itself: a change is saved as it is made, the window never opens.
  const regs = find(f.body(), 'mx-regs')[0];
  assert.ok(under(regs).includes(f.$('native-settings-section')) && under(regs).includes(f.$('native-lora-section')));
  const saves = () => f.calls.filter(call => call.route === 'generation/workflows' && call.body);
  const before = saves().length;
  typed(f.$('native-value-steps'), 12);
  for (const listener of regs.listeners.change) listener({ type: 'change', target: f.$('native-value-steps') });
  await new Promise(done => setTimeout(done, 30));
  assert.equal(saves().length, before + 1);
  assert.equal(saves().at(-1).body.parameters.steps.value, 12);
  assert.equal(f.ui.isEditing(), false, 'the settings in the page are no window to leave');
  // Its files: the version, how many are found, its licence (the limits under the pointer, « Lire » its text).
  const files = find(f.body(), 'mx-group').at(-1),
    rows = find(files, 'mx-line');
  assert.deepEqual(rows.map(row => words(find(row, 'mx-name')[0])[0]), ['Version', '4 fichiers trouvés', 'Licence']);
  assert.equal(find(rows[0], 'mx-sub')[0].textContent, 'Turbo');
  const licence = rows[2];
  assert.deepEqual(
    [find(licence, 'mx-sub')[0].textContent, find(licence, 'mx-sub')[0].title],
    ['Krea 2 Community License Agreement v.1 et 1 autre', 'Krea 2 Community License Agreement v.1 : Sous 1 million de dollars.'],
  );
  const read = under(licence).find(item => item.tagName === 'A');
  assert.deepEqual([read.href, read.target, words(read).join('')], ['https://krea.ai/license', '_blank', 'Lire']);
});

test('greyed, with why: a model to download first, one this computer cannot run, one Moodix AI never makes', async t => {
  const base = await setup(t);
  const table = {
    usages: [
      usage('replace', 'Remplacer un personnage', 'scail', [], { verb: 'replace_character' }),
      usage('object', 'Objet 3D', 'trellis', [], { verb: 'create_object', hand: true }),
      usage('image', 'Créer une image', 'krea', ['moss']),
    ],
    models: [
      entry('scail', 'Wan 2.1 SCAIL-2', ['replace'], { ready: false, reason: 'Demande une carte NVIDIA.' }),
      entry('trellis', 'TRELLIS', ['object'], { media: 'object' }),
      entry('krea', 'Krea 2', ['image']),
      entry('moss', 'MOSS Image', ['image']),
    ],
  };
  const f = await modelsPage(t, {
    table,
    workflows: [
      made(base, 'scail', 'Wan 2.1 SCAIL-2', 'wan_scail2', 'video', { ready: false, unavailableReason: 'Demande une carte NVIDIA.', unavailableKind: 'hardware' }),
      made(base, 'trellis', 'TRELLIS', 'trellis', 'image'),
      made(base, 'krea', 'Krea 2', 'krea2', 'image'),
      made(base, 'moss', 'MOSS Image', 'moss', 'image'),
    ],
    lines: ['scail', 'trellis', 'krea', 'moss'].map(id => ({ name: table.models.find(item => item.id === id).name, workflows: [{ id }] })),
  });
  // On the table: the chip of a model this computer cannot run is greyed, its reason under the pointer.
  assert.deepEqual([f.chip('replace', 'SCAIL').dataset.held, f.chip('replace', 'SCAIL').dataset.state], ['true', 'unavailable']);
  assert.match(f.chip('replace', 'SCAIL').title, /Demande une carte NVIDIA\./);
  for (const [chip, why] of [
    [f.chip('replace', 'SCAIL'), 'Demande une carte NVIDIA.'],
    [f.chip('object', 'TRELLIS'), 'Moodix AI ne fait pas d’objet 3D : il se fait dans le Studio.'],
  ]) {
    chip.onclick();
    const box = f.$('model-offered'),
      label = box.parent;
    assert.deepEqual([box.checked, box.disabled, box.dataset.unavailable, label.dataset.held, label.title], [false, true, 'true', 'true', why]);
    f.ui.setBusy(false);
    assert.equal(box.disabled, true, 'stays greyed after a busy spell');
    f.$('model-page-back').onclick();
  }
  // « Prendre par défaut » for a usage it cannot be the default of: greyed, and why.
  f.table.models.find(item => item.id === 'moss').offered = false;
  await f.ui.refresh();
  f.chip('image', 'MOSS Image').onclick();
  const take = f.button(f.body(), 'L’utiliser');
  assert.deepEqual([take.disabled, take.dataset.unavailable, take.title], [true, 'true', 'MOSS Image n’est pas proposé à Moodix AI : allumez-le dans sa page d’abord.']);
});

test('« Proposé à Moodix AI » turned twice, or right after a setting of the page: each is kept, none puts the other back', async t => {
  const base = await setup(t);
  const f = await modelsPage(t, {
    table: { usages: [usage('image', 'Créer une image', 'krea')], models: [entry('krea', 'Krea 2', ['image'], { offered: false })] },
    workflows: [made(base, 'krea', 'Krea 2', 'krea2', 'image', { enabled: false })],
    lines: [{ name: 'Krea 2', workflows: [{ id: 'krea' }] }],
  });
  const held = f.api;
  let release;
  f.api = (route, body) => {
    if (route !== 'generation/workflows' || !body) return held(route, body);
    return new Promise(done => {
      release = () => {
        // (The table says it of the model, as the server does.)
        f.table.models[0].offered = body.enabled;
        done(held(route, body));
      };
    });
  };
  f.chip('image', 'Krea 2').onclick();
  const kept = () => f.calls.filter(call => call.route === 'generation/workflows' && call.body).map(({ body }) => [body.enabled, body.parameters.steps.value]),
    box = () => f.$('model-offered'),
    turn = on => {
      box().checked = on;
      return box().onchange();
    },
    // (Each save answered once it is asked.)
    all = async work => {
      const pending = Promise.all([work].flat());
      for (let turns = 0; turns < 40; turns++) {
        await new Promise(done => setTimeout(done, 0));
        const answer = release;
        release = null;
        answer?.();
      }
      await pending;
    },
    steps = f.$('native-value-steps');
  const start = Number(steps.value);
  // A second click before the first is saved: that one kept, the page drawn again, the switch stays where it was put.
  const first = turn(true);
  await new Promise(done => setTimeout(done, 5));
  const second = turn(false);
  release();
  await new Promise(done => setTimeout(done, 20));
  assert.equal(box().checked, false);
  await all([first, second]);
  assert.deepEqual([kept(), box().checked], [[[true, start], [false, start]], false]);
  // A setting typed, then the switch at once; the switch, then a setting.
  const change = value => {
    typed(f.$('native-value-steps'), value);
    for (const listener of find(f.body(), 'mx-regs')[0].listeners.change) listener({ type: 'change', target: f.$('native-value-steps') });
  };
  change(start + 1);
  await all(turn(true));
  assert.deepEqual([kept().at(-1), box().checked], [[true, start + 1], true]);
  const last = turn(false);
  change(start + 2);
  await all(last);
  assert.deepEqual([kept().at(-1), box().checked], [[false, start + 2], false]);
});

test('« Quand il le choisit » typed, then the page drawn again before it is saved: what was typed is still there', async t => {
  const base = await setup(t);
  const f = await modelsPage(t, {
    table: { usages: [usage('image', 'Créer une image', 'krea')], models: [entry('krea', 'Krea 2', ['image'])] },
    workflows: [made(base, 'krea', 'Krea 2', 'krea2', 'image')],
    lines: [{ name: 'Krea 2', workflows: [{ id: 'krea' }] }],
  });
  const held = f.api;
  let answer;
  f.api = (route, body) => (route === 'capabilities/words' ? new Promise(done => (answer = () => done(held(route, body)))) : held(route, body));
  f.chip('image', 'Krea 2').onclick();
  f.$('model-when').value = 'Pour les portraits.';
  const saved = f.$('model-when').onblur();
  typed(f.$('native-value-steps'), 12);
  for (const listener of find(f.body(), 'mx-regs')[0].listeners.change) listener({ type: 'change', target: f.$('native-value-steps') });
  await new Promise(done => setTimeout(done, 30));
  assert.equal(f.$('model-when').value, 'Pour les portraits.');
  answer();
  await saved;
});

test('its versions in the place of its page: « Utiliser », its own « Proposé à Moodix AI », what it cannot read, and back', async t => {
  const base = await setup(t);
  const version = (name, file, more = {}) => ({ path: 'D:\\models\\' + file, file, name, format: 'INT8', how: 'direct', bytes: 1, source: 'found', used: false, offered: true, ...more });
  let used = 'ltx-distilled.safetensors';
  const versions = () =>
    [
      version('Distillé', 'ltx-distilled.safetensors', { source: 'provided' }),
      version('Essai v1.1', 'ltx25_essai.safetensors', { parameters: { steps: 8 } }),
      version('Cinema', 'cinema-Q8_0.gguf', { format: 'GGUF Q8', how: 'convert' }),
      version('Essai', 'essai-w4a8.safetensors', { format: 'W4A8', how: 'refused', reason: 'W4A8' }),
    ].map(item => ({ ...item, used: item.file === used }));
  const f = await modelsPage(t, {
    table: { usages: [usage('video', 'Créer une vidéo', 'ltx', [], { verb: 'create_video' })], models: [entry('ltx', 'LTX 2.5', ['video'], { media: 'video' })] },
    workflows: [made(base, 'ltx', 'LTX 2.5', 'ltx25', 'video', { customized: true })],
    lines: [],
  });
  f.lines = [{ name: 'LTX 2.5', workflows: [{ id: 'ltx', provided: 'ltx-distilled.safetensors', versions: versions() }] }];
  const answer = f.api;
  let job = { state: 'idle' };
  f.api = async (route, body) => {
    if (route === 'generation/models/version') used = body.path.split('\\').at(-1);
    if (route.startsWith('generation/conversion')) {
      if (route.endsWith('/cancel')) job = { ...job, state: 'cancelled' };
      else if (body) job = { state: 'running', workflowId: body.workflowId, path: body.path, written: 1, total: 4 };
      f.calls.push({ route, body });
      return new Response(JSON.stringify(job));
    }
    if (route === 'generation' || route === 'generation/models/version')
      f.lines = [{ name: 'LTX 2.5', workflows: [{ id: 'ltx', provided: 'ltx-distilled.safetensors', versions: versions() }] }];
    return answer(route, body);
  };
  await f.ui.refresh();
  f.chip('video', 'LTX 2.5').onclick();
  const files = find(f.body(), 'mx-group').at(-1),
    [versionLine] = find(files, 'mx-line');
  assert.deepEqual(words(versionLine), ['Version', 'Distillé · INT8', 'Utilisée', 'Changer']);
  // « Rétablir les réglages de Moodix » where its settings were changed, on the line of its settings.
  const reset = find(f.body(), 'model-reset')[0];
  assert.deepEqual([reset.textContent, reset.title], ['Rétablir les réglages de Moodix', 'Rétablir les réglages de Moodix pour LTX 2.5']);
  await reset.onclick();
  assert.deepEqual(f.calls.filter(call => call.route === 'generation/reset').map(call => call.body), [{ id: 'ltx' }]);
  // « Changer »: its versions in the place of the page, « ‹ LTX 2.5 » before their title.
  f.$('model-versions-open').onclick();
  assert.deepEqual([f.$('model-page-title').textContent, words(f.$('model-page-back')).join('')], ['Versions de LTX 2.5', 'LTX 2.5']);
  const rows = () => find(f.body(), 'mx-line');
  assert.deepEqual(
    rows().map(row => [row.dataset.kind, ...words(row).filter(text => text !== '' )]),
    [
      ['used', 'Distillé', 'INT8', 'Utilisée'],
      ['other', 'Essai v1.1', 'INT8 · 8 étapes', 'Utiliser'],
      ['convert', 'Cinema', 'GGUF Q8', 'Convertir'],
      ['refused', 'Essai', 'W4A8', 'Non lu'],
    ],
  );
  // What it cannot read is greyed, and why is under the pointer.
  assert.deepEqual(rows().slice(2).map(row => [row.dataset.held, find(row, 'mx-sub')[0].title]), [
    ['true', 'cinema-Q8_0.gguf : un GGUF se convertit avant de servir.'],
    ['true', 'essai-w4a8.safetensors : format W4A8, que ce modèle ne lit pas.'],
  ]);
  // « Convertir » asks first (the room written, the original kept), then posts the file of this version.
  const cine = () => rows()[2];
  f.button(cine(), 'Convertir').onclick();
  assert.match(words(cine()).join(' '), /à côté de l’original, qui reste/);
  assert.deepEqual(f.calls.filter(call => call.route === 'generation/conversion' && call.body), [], 'nothing before the yes');
  f.button(cine(), 'Annuler').onclick();
  assert.deepEqual(words(cine()).filter(word => word === 'Annuler'), []);
  f.button(cine(), 'Convertir').onclick();
  await f.button(cine(), 'Convertir').onclick();
  const sent = f.calls.filter(call => call.route === 'generation/conversion' && call.body);
  assert.equal(sent.length, 1);
  assert.match(sent[0].body.path, /cinema-Q8_0\.gguf$/);
  // Under way: how far it is, and « Arrêter », which stops it.
  assert.deepEqual(words(cine()).slice(-2), ['Conversion · 25 %', 'Arrêter']);
  await f.button(cine(), 'Arrêter').onclick();
  assert.deepEqual(words(cine()).slice(-1), ['Convertir']);
  // (0.6.782, retour du 05/12) A version it could make with has « Utiliser » alone: no switch « Proposé à Moodix AI »
  // on its row (0.6.508), no checkbox at all in the list of the versions, and nothing sent for it.
  assert.deepEqual(find(rows()[1], 'history-toggle'), []);
  assert.deepEqual(find(f.body(), 'mx-actions').flatMap(side => side.children).filter(item => item.tagName === 'LABEL' || item.type === 'checkbox'), []);
  assert.deepEqual(find(rows()[1], 'mx-actions')[0].children.map(item => item.textContent), ['Utiliser']);
  assert.equal(
    find(rows()[1], 'model-use')[0].title,
    'Prendre Essai v1.1 : LTX 2.5 n’utilise qu’une version à la fois.',
  );
  assert.deepEqual(f.calls.filter(call => call.route === 'generation/models/offered'), []);
  // « Utiliser » keeps that version.
  await find(rows()[1], 'model-use')[0].onclick();
  assert.deepEqual(f.calls.filter(call => call.route === 'generation/models/version').map(call => call.body), [
    { workflowId: 'ltx', path: 'D:\\models\\ltx25_essai.safetensors' },
  ]);
  assert.deepEqual(rows().slice(0, 2).map(row => [words(row)[0], row.dataset.kind]), [
    ['Distillé', 'other'],
    ['Essai v1.1', 'used'],
  ]);
  // Back: the page of the model; back again: the table.
  f.$('model-page-back').onclick();
  assert.equal(f.$('model-page-title').textContent, 'LTX 2.5');
  assert.deepEqual(words(find(find(f.body(), 'mx-group').at(-1), 'mx-line')[0]).slice(0, 2), ['Version', 'Essai v1.1 · INT8 · 8 étapes']);
  f.$('model-page-back').onclick();
  assert.equal(f.pages.at(-1), '');
});

test('a model to download: its page downloads it; a licence with conditions is read first, to accept or to refuse', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const base = await setup(t);
  const krea = { name: 'Krea 2 Community License Agreement v.1', url: 'https://krea.ai/license', limits: 'Sous 1 million de dollars.', restricted: true },
    apache = { name: 'Apache-2.0', url: 'https://spdx.org/licenses/Apache-2.0.html', limits: '', restricted: false };
  const offer = (files, more = {}) => ({ files, bytes: files.reduce((sum, file) => sum + file.size, 0), left: files.reduce((sum, file) => sum + file.size, 0), complete: true, needsToken: false, page: '', ...more });
  let job = { state: 'idle' };
  const starts = [];
  const f = await modelsPage(t, {
    table: {
      usages: [usage('image', 'Créer une image', 'krea', ['whole'])],
      models: [entry('krea', 'Krea 2', ['image'], { ready: false }), entry('whole', 'Real-ESRGAN', ['image'], { ready: false })],
    },
    workflows: [made(base, 'krea', 'Krea 2', 'krea2', 'image', { ready: false }), made(base, 'whole', 'Real-ESRGAN', 'realesrgan_image', 'image', { ready: false })],
    lines: [{ name: 'Krea 2', workflows: [{ id: 'krea' }] }, { name: 'Real-ESRGAN', workflows: [{ id: 'whole' }] }],
    downloads: {
      offers: {
        krea: offer([
          { role: 'textEncoder', file: 'qwen3vl_4b.safetensors', size: GIGA, license: apache },
          { role: 'model', file: 'krea2_turbo.safetensors', size: 3 * GIGA, license: krea },
        ]),
        whole: offer([], { engine: { bytes: ENGINE } }),
      },
      versions: {},
      job,
      hasToken: false,
    },
  });
  const answer = f.api;
  f.api = async (route, body) => {
    if (route === 'downloads/start') {
      starts.push(body);
      f.downloads = { ...f.downloads, job: (job = { state: 'running', workflowId: body.id, name: body.id, received: GIGA / 4, total: GIGA }) };
      return Response.json(job);
    }
    if (route === 'downloads/cancel') {
      f.calls.push({ route, body });
      f.downloads = { ...f.downloads, job: (job = { state: 'idle' }) };
      return Response.json(job);
    }
    if (route === 'downloads') return Response.json({ job });
    return answer(route, body);
  };
  // On the table: the chip of a model to download is dashed, its size under the pointer.
  assert.deepEqual([f.chip('image', 'Krea 2').dataset.state, f.chip('image', 'Krea 2').title], ['download', 'Par défaut · choix de Moodix · À télécharger · 4,0 Go']);
  f.chip('image', 'Krea 2').onclick();
  // Its page: what it lacks first, in the place of « Proposé à Moodix AI ».
  const get = () => find(f.body(), 'model-download')[0];
  assert.equal(f.body().children[0].className, 'mx-ai mx-get');
  assert.deepEqual(words(find(f.body(), 'mx-ai-head')[0]).slice(0, 2), ['Krea 2 n’est pas encore sur cet ordinateur', '4,0 Go']);
  assert.deepEqual(get().children.map(item => item.textContent).filter(Boolean), ['Télécharger · 4,0 Go']);
  assert.equal(get().title, 'Licences : Krea 2 Community License Agreement v.1 (à conditions) et Apache-2.0. En téléchargeant, vous les acceptez.');
  // The licence with conditions: the click downloads nothing and shows it, to accept or to refuse.
  await get().onclick();
  assert.deepEqual(starts, []);
  const confirm = () => find(f.body(), 'mx-confirm')[0];
  assert.deepEqual(find(confirm(), 'license-name').map(item => item.textContent), ['Krea 2 Community License Agreement v.1']);
  const [refuse, accept] = confirm().children.at(-1).children;
  assert.deepEqual([refuse.textContent, accept.textContent, accept.focused], ['Refuser', 'Accepter et télécharger', true]);
  await refuse.onclick();
  assert.deepEqual([starts, confirm()], [[], undefined]);
  await get().onclick();
  await confirm().children.at(-1).children[1].onclick();
  assert.deepEqual(starts, [{ id: 'krea', accepted: true }]);
  // Under way: its advance and « Arrêter » in the place of « Télécharger ».
  assert.equal(f.$('model-page').dataset.state, 'downloading');
  assert.deepEqual([find(f.body(), 'mx-progress-text')[0].textContent, find(f.body(), 'model-stop').length], ['0,3 / 1,0 Go', 1]);
  await find(f.body(), 'model-stop')[0].onclick();
  assert.deepEqual(f.calls.filter(call => call.route === 'downloads/cancel').length, 1);
  // (0.6.479) Its files all here: the engine alone, said on its button.
  f.$('model-page-back').onclick();
  f.chip('image', 'Real-ESRGAN').onclick();
  assert.deepEqual(get().children.map(item => item.textContent).filter(Boolean), ['Télécharger · 2,1 Go']);
  assert.match(get().title, /il manque le moteur de génération de Moodix, environ 2,1 Go/);
});

test('(0.6.506) « Arrêter » takes away what the start of the download said of the engine', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const base = await setup(t);
  let job = { state: 'idle' };
  const f = await modelsPage(t, {
    table: { usages: [usage('upscale', 'Agrandir', 'whole', [], { verb: 'upscale' })], models: [entry('whole', 'Real-ESRGAN', ['upscale'], { ready: false })] },
    workflows: [made(base, 'whole', 'Real-ESRGAN', 'realesrgan_image', 'image', { ready: false })],
    lines: [{ name: 'Real-ESRGAN', workflows: [{ id: 'whole' }] }],
    downloads: { offers: { whole: { files: [], bytes: 0, left: 0, complete: true, needsToken: false, page: '', engine: { bytes: ENGINE } } }, versions: {}, job, hasToken: false },
  });
  const answer = f.api;
  f.api = async (route, body) => {
    const started = { state: 'running', name: 'Real-ESRGAN', received: 0, total: ENGINE, engine: 'preparing' };
    if (route === 'downloads/start') job = { ...started, workflowId: body.id };
    if (route === 'downloads/start' || route === 'downloads/cancel') {
      f.downloads = { ...f.downloads, job };
      return Response.json(job);
    }
    if (route === 'downloads') return Response.json({ job });
    return answer(route, body);
  };
  f.chip('upscale', 'Real-ESRGAN').onclick();
  const status = () => [f.$('model-page-status').hidden, f.$('model-page-status').textContent],
    said = 'Le moteur de génération de Moodix s’installe maintenant : environ 2,1 Go, une seule fois pour tous les modèles.',
    poll = async () => {
      t.mock.timers.tick(1000);
      for (let turn = 0; turn < 10; turn++) await new Promise(resolve => setImmediate(resolve));
    };
  await find(f.body(), 'model-download')[0].onclick();
  assert.deepEqual(status(), [false, said]);
  await find(f.body(), 'model-stop')[0].onclick();
  await poll();
  assert.deepEqual(status(), [false, said]);
  job = { ...job, state: 'cancelled' };
  f.downloads = { ...f.downloads, job: { state: 'idle' } };
  await poll();
  assert.deepEqual(status(), [true, '']);
  assert.equal(f.$('model-page').dataset.state, 'download');
});

test('un téléchargement qui finit, les Paramètres fermés : le Studio relit ses modèles', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const base = await setup(t);
  let job = { state: 'idle' };
  const f = await modelsPage(t, {
    table: { usages: [usage('upscale', 'Agrandir', 'whole', [], { verb: 'upscale' })], models: [entry('whole', 'Real-ESRGAN', ['upscale'], { ready: false })] },
    workflows: [made(base, 'whole', 'Real-ESRGAN', 'realesrgan_image', 'image', { ready: false })],
    lines: [{ name: 'Real-ESRGAN', workflows: [{ id: 'whole' }] }],
    downloads: { offers: { whole: { files: [], bytes: GIGA, left: GIGA, complete: true, needsToken: false, page: '' } }, versions: {}, job, hasToken: false },
  });
  const answer = f.api;
  f.api = async (route, body) => {
    if (route === 'downloads/start') return Response.json((job = { state: 'running', name: 'Real-ESRGAN', workflowId: body.id, received: 0, total: GIGA }));
    return route === 'downloads' ? Response.json({ job }) : answer(route, body);
  };
  const poll = async () => {
    t.mock.timers.tick(1000);
    for (let turn = 0; turn < 10; turn++) await new Promise(resolve => setImmediate(resolve));
  };
  f.chip('upscale', 'Real-ESRGAN').onclick();
  await find(f.body(), 'model-download')[0].onclick();
  f.$('settings').open = false;
  await poll();
  assert.equal(f.downloaded, undefined);
  job = { ...job, state: 'done', received: GIGA };
  await poll();
  assert.equal(f.downloaded, 1);
});

test('a model behind a Hugging Face account: three steps, the token at the first, then its download (0.6.683)', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const base = await setup(t);
  const f = await modelsPage(t, {
    table: { usages: [usage('video', 'Créer une vidéo', 'ltx', [], { verb: 'create_video' })], models: [entry('ltx', 'LTX 2.5', ['video'], { media: 'video', ready: false })] },
    workflows: [made(base, 'ltx', 'LTX 2.5', 'ltx25', 'video', { ready: false })],
    lines: [{ name: 'LTX 2.5', workflows: [{ id: 'ltx' }] }],
    downloads: {
      offers: { ltx: { files: [{ role: 'model', file: 'ltx.safetensors', size: 27.3 * GIGA, license: null }], bytes: 27.3 * GIGA, left: 27.3 * GIGA, complete: true, gated: true, needsToken: true, page: 'https://huggingface.co/Lightricks/LTX-2.5' } },
      versions: {},
      job: { state: 'idle' },
      hasToken: false,
    },
  });
  const starts = [],
    answer = f.api;
  f.api = async (route, body) => {
    if (route === 'downloads/start') {
      starts.push(body);
      return Response.json({ state: 'running', workflowId: body.id, received: 0, total: 1 });
    }
    return answer(route, body);
  };
  f.chip('video', 'LTX 2.5').onclick();
  const steps = () => find(f.body(), 'mx-step');
  assert.deepEqual(words(find(f.body(), 'mx-ai-head')[0]).slice(0, 3), [
    'LTX 2.5 n’est pas encore sur cet ordinateur',
    '27,3 Go',
    ' · Son fabricant demande un compte Hugging Face (gratuit) pour le télécharger.',
  ]);
  assert.deepEqual(steps().map(step => [find(step, 'mx-number')[0].textContent, find(step, 'mx-name')[0].textContent, step.dataset.state]), [
    ['1', 'Votre compte Hugging Face', ''],
    ['2', 'Accepter les conditions de LTX 2.5', 'waiting'],
    ['3', 'Télécharger', ''],
  ]);
  // Step 1: no connection in one click (it asks for an application of its own): a link to make a token, and
  // (0.6.730) « Coller un jeton », which leads to its one field, in Paramètres › Cloud › Hugging Face.
  const make = under(steps()[0]).find(item => item.tagName === 'A');
  assert.deepEqual([make.href, make.target, words(make).join('')], ['https://huggingface.co/settings/tokens', '_blank', 'Créer un jeton']);
  const paste = f.button(steps()[0], 'Coller un jeton');
  assert.ok(paste && !under(steps()[0]).some(item => item.tagName === 'INPUT'), 'no field of the token here');
  // (0.6.784, retour du 05/12 : le jeton n'est demandé que là où il sert) Its download is not greyed: without a
  // token its click starts nothing and leads to Paramètres › Cloud, Hugging Face lit, with why.
  const get = find(f.body(), 'model-download')[0],
    why = 'LTX 2.5 se télécharge avec votre jeton Hugging Face.';
  assert.deepEqual([get.disabled, get.title], [false, 'Demande votre jeton Hugging Face : il se colle dans l’onglet Cloud.']);
  assert.match(words(get).join(' '), /^Télécharger · 27,3 Go$/);
  await get.onclick();
  assert.deepEqual([f.tokens, starts], [[why], []]);
  // Step 2: the page of the model, to accept its conditions.
  assert.equal(under(steps()[1]).find(item => item.tagName === 'A').href, 'https://huggingface.co/Lightricks/LTX-2.5');
  paste.onclick();
  assert.deepEqual(f.tokens, [why, why]);
  f.tokens.length = 0;
  // Saved there (cloud-settings.mjs): the page of the model, read again, says it done.
  await f.api('downloads/token', { token: 'hf_abcdefghij' });
  await f.ui.refresh({ settings: false });
  assert.deepEqual(steps().map(step => step.dataset.state), ['done', '', '']);
  assert.deepEqual(words(find(steps()[0], 'mx-done')[0]), ['Fait']);
  await find(f.body(), 'model-download')[0].onclick();
  assert.deepEqual(starts, [{ id: 'ltx' }]);
  // Its files already here? « Localiser », on the line of its files, opens them: its files alone (0.6.784).
  await f.$('model-files-locate').onclick();
  assert.equal(f.$('workflow-editor').hidden, false);
  assert.equal(f.$('native-workflow-title').textContent, 'Fichiers de LTX 2.5');
  assert.equal(f.$('workflow-editor').dataset.part, 'files');
});

test('« Modèles cloud » without an account that creates: greyed with why, leads to Cloud, nothing asked of a service; « Réafficher les modèles retirés » (0.6.784)', async t => {
  const base = await setup(t);
  const f = await modelsPage(t, {
    table: {
      usages: [usage('image', 'Créer une image', 'krea', ['moss'])],
      models: [entry('krea', 'Krea 2', ['image']), entry('moss', 'MOSS Image', ['image'], { ready: false })],
    },
    workflows: [made(base, 'krea', 'Krea 2', 'krea2', 'image'), made(base, 'moss', 'MOSS Image', 'moss', 'image', { ready: false })],
    lines: [{ name: 'Krea 2', workflows: [{ id: 'krea' }] }, { name: 'MOSS Image', workflows: [{ id: 'moss' }] }],
    downloads: { offers: { moss: { files: [], bytes: 5 * GIGA, left: 5 * GIGA, complete: true } }, versions: {}, job: { state: 'idle' }, hasToken: false },
    hidden: 2,
  });
  // (0.6.784, retour du 05/12 : « Ajouter un modèle » ressemblait à un formulaire) The button of the head is the entry
  // to the models of an account. None that creates: greyed, in sight, why under the pointer; it opens no sub-page
  // (nothing for the frame of the settings to open) and its click leads to the list of Paramètres › Cloud.
  const open = f.$('models-cloud-open'),
    why = 'Les modèles cloud demandent un compte qui crée : OpenRouter ou Runware.';
  assert.deepEqual([open.dataset.off, open.dataset.settingsOpen, open.title], ['true', undefined, 'Aucun compte qui crée n’est connecté : ajoutez-en un dans l’onglet Cloud.']);
  open.onclick();
  assert.deepEqual([f.accounts, f.whys, f.pages], [1, [why], []]);
  // Nothing was asked of a service, nor of the accounts: no request leaves without an account that creates.
  assert.deepEqual(f.calls.filter(call => /^cloud/.test(call.route)), []);
  // Its page, were it reached (its account cut while it was open): the same reason, the same way out, and none of
  // the ways of before (a file of this computer, a model to download, a LoRA, the token).
  const add = f.$('model-add-list');
  assert.deepEqual(find(add, 'mx-group-title').map(item => item.textContent), ['Vos comptes']);
  assert.deepEqual(find(add, 'mx-name').map(item => item.textContent), ['Aucun compte qui crée']);
  assert.deepEqual(find(add, 'mx-chip'), []);
  assert.doesNotMatch(words(add).join(' '), /en ligne|ComfyUI|LoRA|jeton|Localiser|télécharger/i);
  f.button(add, 'Ouvrir Cloud').onclick();
  assert.deepEqual([f.accounts, f.whys], [2, [why, why]]);
  // A model to download is a chip of the table, set apart, its size on it (0.6.784): MOSS Image, 5 Go.
  const moss = f.chip('image', 'MOSS Image');
  assert.deepEqual([moss.dataset.state, find(moss, 'mx-state').map(item => item.textContent)], ['download', ['À télécharger · 5,0 Go']]);
  assert.deepEqual(find(f.chip('image', 'Krea 2'), 'mx-chip-size'), []);
  moss.onclick();
  assert.equal(f.$('model-page-title').textContent, 'MOSS Image');
  // Shipped models the user removed: shown again from the foot of the table.
  const restore = find(f.$('workflow-list'), 'native-unhide')[0];
  assert.equal(restore.textContent, 'Réafficher les modèles retirés (2)');
  await restore.onclick();
  assert.deepEqual(f.calls.filter(call => call.route === 'generation/unhide').length, 1);
  assert.equal(find(f.$('workflow-list'), 'native-unhide').length, 0);
});

test('a model of an account: its chip with its cloud and its price, its page with its account, its price, « À savoir » (0.6.683)', async t => {
  const base = await setup(t);
  const seedance = entry('cloud:seedance', 'Seedance 2.0 Mini', ['video'], {
    where: 'cloud',
    media: 'video',
    maker: 'ByteDance',
    priceFrom: 0.378,
    priceLabel: '≈ 0,38 $ les 5 s',
    limits: ['Une vidéo lancée ne peut plus être arrêtée : elle sera payée.', 'B.', 'C.', 'D.', 'E.'],
    routes: [
      { account: 'openrouter', label: '≈ 0,38 $ les 5 s' },
      { account: 'runware', label: '≈ 0,41 $ les 5 s' },
    ],
  });
  const f = await modelsPage(t, {
    table: {
      usages: [usage('video', 'Créer une vidéo', 'ltx', ['cloud:seedance'], { verb: 'create_video' })],
      models: [entry('ltx', 'LTX 2.5', ['video'], { media: 'video' }), seedance],
      cloud: { on: true },
    },
    workflows: [made(base, 'ltx', 'LTX 2.5', 'ltx25', 'video')],
    lines: [{ name: 'LTX 2.5', workflows: [{ id: 'ltx' }] }],
  });
  // The catalogues of the accounts that create, read at each opening.
  const catalogue = [
    { id: 'cloud:seedance', name: 'Seedance 2.0 Mini', usages: ['video'], priceFrom: 0.378, priceLabel: '≈ 0,38 $ les 5 s' },
    { id: 'cloud:veo', name: 'Veo 3.1 Lite', usages: ['video'], priceFrom: 0.2, priceLabel: '≈ 0,20 $ les 4 s' },
  ];
  const answer = f.api;
  f.api = async (route, body) => {
    if (route === 'cloud')
      return Response.json({ accounts: [{ id: 'openrouter', name: 'OpenRouter', creations: true, connected: true }, { id: 'runware', name: 'Runware', creations: false, connected: true }] });
    if (route.startsWith('cloud/catalog')) return Response.json({ models: catalogue });
    if (route === 'cloud/models' || route === 'cloud/via') {
      f.calls.push({ route, body: structuredClone(body) });
      if (route === 'cloud/via') return Response.json({ ok: true });
      const model = f.table.models.find(item => item.id === body.model);
      if (body.offered !== undefined) model.offered = body.offered;
      if (body.added === true && !model) f.table.models.push(entry(body.model, 'Veo 3.1 Lite', ['video'], { where: 'cloud', priceFrom: 0.2, priceLabel: '≈ 0,20 $ les 4 s', routes: [{ account: 'openrouter' }] }));
      if (body.added === true) f.table.usages[0].also.push(body.model);
      return Response.json(f.table);
    }
    if (route === 'capabilities') reads++;
    return answer(route, body);
  };
  // (0.6.774, relecture de l'interface, E) A catalogue still read by the server: the table is asked again a moment
  // later, until it is read (the models CLOUD of that account stayed out until the settings opened again).
  let reads = 0;
  f.table.cloud.reading = true;
  await f.ui.refresh();
  const first = reads;
  f.table.cloud.reading = false;
  await new Promise(resolve => setTimeout(resolve, 1700));
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(reads > first, `la table redemandée (${first} puis ${reads})`);
  // On the table: its cloud, its name and its price; the legend says what the cloud is.
  const chip = f.chip('video', 'Seedance 2.0 Mini');
  assert.deepEqual([chip.dataset.where, words(chip)], ['cloud', ['Seedance 2.0 Mini', 'Créer', '≈ 0,38 $ les 5 s']]);
  assert.match(chip.title, /^Cloud · ≈ 0,38 \$ les 5 s · OpenRouter ou Runware$/);
  assert.match(words(find(f.$('workflow-list'), 'mx-legend')[0]).join(' '), /Cloud · payant, avec votre compte et votre accord à chaque création/);
  chip.onclick();
  assert.deepEqual([f.$('model-page-badge').textContent, f.$('model-page-title').textContent], ['CLOUD', 'Seedance 2.0 Mini']);
  // Its page: Moodix AI first, then its account and its price, then what to know. No settings, no files.
  assert.deepEqual(find(f.body(), 'mx-group-title').map(item => words(item)[0]), ['Il sert à', 'Moodix AI', 'Son compte et son prix', 'À savoir']);
  const box = f.$('model-offered');
  box.checked = false;
  await box.onchange();
  assert.deepEqual(f.calls.filter(call => call.route === 'cloud/models').map(call => call.body), [{ model: 'cloud:seedance', offered: false }]);
  // Two accounts give it: a choice, the one taken first.
  const accounts = find(f.body(), 'mx-line').filter(row => row.dataset.account);
  assert.deepEqual(accounts.map(row => [row.dataset.account, row.children[0].checked, words(row).join(' | ')]), [
    ['openrouter', true, 'OpenRouter | Par ce compte | ≈ 0,38 $ les 5 s'],
    ['runware', false, 'Runware | Votre compte | ≈ 0,41 $ les 5 s'],
  ]);
  accounts[1].children[0].checked = true;
  await accounts[1].children[0].onchange();
  assert.deepEqual(f.calls.filter(call => call.route === 'cloud/via').map(call => call.body), [{ model: 'cloud:seedance', account: 'runware' }]);
  // « À savoir »: three in sight, the others under the pointer.
  const know = find(f.body(), 'mx-know')[0];
  assert.deepEqual(know.children.map(item => item.textContent), ['Une vidéo lancée ne peut plus être arrêtée : elle sera payée.', 'B.', 'C.', 'Et 2 de plus']);
  assert.equal(know.children[3].title, 'D. E.');
  // (0.6.784) « Modèles cloud », an account that creates connected: the button of the head opens its sub-page, which
  // holds the catalogue of that account and nothing else (the account that does not create has no group).
  const open = f.$('models-cloud-open');
  assert.deepEqual([open.dataset.off, open.dataset.settingsOpen, open.onclick], ['false', 'ajouter', null]);
  assert.match(open.title, /^Les modèles de vos comptes : un clic en ajoute un/);
  const add = f.$('model-add-list');
  assert.deepEqual(find(add, 'mx-group-title').map(item => item.textContent), ['Cloud · par votre compte OpenRouter']);
  assert.deepEqual(find(add, 'mx-chip').map(item => [item.dataset.model, item.dataset.where, words(item).join(' | ')]), [
    ['cloud:seedance', 'cloud', 'Seedance 2.0 Mini | ≈ 0,38 $ les 5 s'],
    ['cloud:veo', 'cloud', 'Veo 3.1 Lite | ≈ 0,20 $ les 4 s'],
  ]);
  // One click adds a model: one request, and it is in the table, marked CLOUD with its price.
  const veo = find(add, 'mx-chip').find(item => item.dataset.model === 'cloud:veo');
  assert.match(veo.title, /Ajouter à vos modèles/);
  await veo.onclick();
  assert.deepEqual(f.calls.filter(call => call.route === 'cloud/models').at(-1).body, { model: 'cloud:veo', added: true });
  // (0.6.774, relecture de l'interface, K) Its chip drawn again (« Ouvrir » now) has the focus, which was lost.
  const again = find(f.$('model-add-list'), 'mx-chip').find(item => item.dataset.model === 'cloud:veo');
  assert.equal(again?.focused, true);
  const added = f.chip('video', 'Veo 3.1 Lite');
  assert.deepEqual([added?.dataset.where, words(added)], ['cloud', ['Veo 3.1 Lite', 'Créer', '≈ 0,20 $ les 4 s']]);
  // (0.6.784, la règle des sous-pages) Its page opened from « Modèles cloud » comes back there, to its chip, and
  // says so: never to the table, where one did not go through.
  again.focused = false;
  await again.onclick();
  assert.deepEqual([f.pages.at(-1), f.$('model-page-title').textContent, words(f.$('model-page-back')).join('')], ['modele', 'Veo 3.1 Lite', 'Modèles cloud']);
  f.$('model-page-back').onclick();
  assert.equal(f.pages.at(-1), 'ajouter');
  assert.equal(find(f.$('model-add-list'), 'mx-chip').find(item => item.dataset.model === 'cloud:veo').focused, true);
  // « Retirer de vos modèles »: out of the list, back to the table.
  f.chip('video', 'Seedance 2.0 Mini').onclick();
  await f.button(f.body(), 'Retirer de vos modèles').onclick();
  assert.deepEqual(f.calls.filter(call => call.route === 'cloud/models').at(-1).body, { model: 'cloud:seedance', added: false });
  assert.equal(f.pages.at(-1), '');
});

test('an existing tokenizer is never replaced by a suggestion, and families without one show no tokenizer', async t => {
  const f = await setup(t);
  await f.ui.edit(f.template);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(f.tokenizerRequests, []);
  const video = structuredClone(f.template);
  video.pipeline = 'ltx25';
  video.mediaType = 'video';
  delete video.components.tokenizer;
  f.ui.cancelSettings();
  await f.ui.edit(video);
  await new Promise(resolve => setImmediate(resolve));
  const ids = element => [element.id, ...element.children.flatMap(ids)].filter(Boolean);
  assert.ok(ids(f.$('native-workflow-components')).includes('native-component-audioVae'));
  assert.ok(!ids(f.$('native-workflow-components')).includes('native-component-tokenizer'));
  assert.deepEqual(f.tokenizerRequests, []);
});

test('every shipped workflow comes out of the editor unchanged when saved untouched', async t => {
  const { readdir, readFile } = await import('node:fs/promises');
  const folder = new URL('../runner/workflows/', import.meta.url);
  for (const name of (await readdir(folder)).filter(name => name.endsWith('.json'))) {
    const stored = JSON.parse(await readFile(new URL(name, folder), 'utf8'));
    const f = await setup(t);
    await f.ui.edit(structuredClone(stored));
    assert.equal(f.ui.editorDirty(), false, name + ' is dirty right after opening');
    assert.equal(await f.ui.saveEditor(), true, name + ': ' + f.$('native-workflow-error').textContent);
    const saved = f.calls.findLast(call => call.route === 'generation/workflows').body;
    // The file name is added on save; an empty reference description is the same as none.
    const strip = value =>
      JSON.parse(
        JSON.stringify(value, (key, item) =>
          key === 'file' || (key === 'description' && item === '') ? undefined : item,
        ),
      );
    const diff = (a, b, path = '') => {
      if (JSON.stringify(a) === JSON.stringify(b)) return [];
      if (a && b && typeof a === 'object' && typeof b === 'object')
        return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap(k => diff(a[k], b[k], path + '.' + k));
      return [path + ': ' + JSON.stringify(b) + ' -> ' + JSON.stringify(a)];
    };
    assert.deepEqual(diff(strip(saved), strip(stored)), [], name);
  }
});

// ------------------------------------------------------------------ The page of a model (0.6.128)
// Maquette v2 du 19/11 : « Proposé à Moodix AI » en tête, une ligne par fichier, une ligne par réglage.
// A setting is the user's alone, never Moodix AI's: no « Fixe / Assistant », no bounds to type. What is
// part of a request (the prompt, the size, the length, the denoise of an image to modify) has no line.
const shippedWorkflow = async pipeline => {
  const { readdir, readFile } = await import('node:fs/promises');
  const folder = new URL('../runner/workflows/', import.meta.url);
  for (const name of (await readdir(folder)).filter(name => name.endsWith('.json'))) {
    const workflow = JSON.parse(await readFile(new URL(name, folder), 'utf8'));
    if (workflow.pipeline === pipeline) return workflow;
  }
};
const under = node => [node, ...(node.children ?? []).flatMap(under)];
/** The lines of a block of the page, by the name each begins with. */
const linesOf = (f, id) => f.$(id).children.filter(child => String(child.className).startsWith('set-line'));
const namesOf = (f, id) => linesOf(f, id).map(line => line.children[0].textContent);
/** What the user types in a field, or picks in a list: the page hears it. */
const typed = (control, value) => {
  control.value = value;
  for (const listener of control.listeners.input ?? []) listener();
};
const ticked = (control, value) => {
  control.checked = value;
  control.onchange?.();
  for (const listener of control.listeners.change ?? []) listener();
};
const lastSave = f => f.calls.findLast(call => call.route === 'generation/workflows').body;

test('the page of a model opens on « Proposé à Moodix AI »: what it is offered for, what Moodix AI then chooses, what it is told', async t => {
  const f = await setup(t);
  assert.equal(await f.ui.edit({ ...structuredClone(f.template), enabled: true }, { name: 'Krea 2' }), true);
  assert.equal(f.$('settings-form').hidden, true);
  assert.equal(f.$('workflow-editor').hidden, false);
  assert.equal(f.$('native-workflow-title').textContent, 'Réglages de Krea 2');
  assert.equal(f.$('native-workflow-offer').textContent, 'Moodix AI peut choisir Krea 2 quand vous lui demandez une image.');
  // This one fixes its size: Moodix AI only writes its prompt.
  assert.equal(f.$('native-workflow-chosen').textContent, 'Il écrit le prompt ; les réglages plus bas restent les vôtres.');
  assert.equal(f.$('native-workflow-chosen').hidden, false);
  // On: its frame is lit; off, it goes out, and the model is no longer offered.
  assert.equal(f.$('native-workflow-enabled').checked, true);
  assert.equal(f.$('native-workflow-hero').dataset.off, 'false');
  ticked(f.$('native-workflow-enabled'), false);
  assert.equal(f.$('native-workflow-hero').dataset.off, 'true');
  // « Il le choisit pour » : what Moodix AI knows of the model, written in place.
  f.$('native-workflow-description').value = 'Portraits en lumière douce';
  assert.equal(await f.ui.saveEditor(), true);
  // (0.6.784) Saved, the window stays open on what the user sees: nothing is left by a save.
  assert.equal(f.$('settings-form').hidden, true);
  assert.deepEqual([lastSave(f).enabled, lastSave(f).description, lastSave(f).name], [false, 'Portraits en lumière douce', 'Portrait']);
  await f.ui.edit(f.workflows[0]);
  assert.equal(f.$('native-workflow-description').value, 'Portraits en lumière douce');
  // Without a word of what it is for, nothing is saved: Moodix AI would choose it blind.
  f.$('native-workflow-description').value = '  ';
  assert.equal(await f.ui.saveEditor(), false);
  assert.match(f.$('native-workflow-error').textContent, /pour quoi Moodix AI choisit ce modèle/);
});

test('what Moodix AI chooses of a request is said model by model, as its workflow leaves it: the size, the length, the denoise', async t => {
  // (19/11: « le débruitage, la résolution, le temps doivent encore être choisis par Moodix ».)
  const said = async (pipeline, name) => {
    const f = await setup(t);
    assert.equal(await f.ui.edit(await shippedWorkflow(pipeline), { name }), true);
    return [f.$('native-workflow-title').textContent, f.$('native-workflow-offer').textContent, f.$('native-workflow-chosen').textContent];
  };
  const kept = ' ; les réglages plus bas restent les vôtres.';
  assert.deepEqual(await said('krea2', 'Krea 2'), [
    'Réglages de Krea 2',
    'Moodix AI peut choisir Krea 2 quand vous lui demandez une image.',
    'Il écrit le prompt et choisit la taille et le débruitage' + kept,
  ]);
  assert.deepEqual(await said('moss', 'MOSS Image'), [
    'Réglages de MOSS Image',
    'Moodix AI peut choisir MOSS Image quand vous lui demandez une image.',
    'Il écrit le prompt et choisit la taille' + kept,
  ]);
  assert.deepEqual(await said('ltx25', 'LTX 2.5'), [
    'Réglages de LTX 2.5',
    'Moodix AI peut choisir LTX 2.5 quand vous lui demandez une vidéo.',
    'Il écrit le prompt et choisit le format, la durée et la version (brouillon ou finale)' + kept,
  ]);
  // (« d’ » before a vowel.)
  assert.deepEqual(await said('acestep15', 'ACE-Step 1.5'), [
    'Réglages d’ACE-Step 1.5',
    'Moodix AI peut choisir ACE-Step 1.5 quand vous lui demandez un son.',
    'Il écrit le prompt et choisit la durée et les paroles' + kept,
  ]);
  assert.deepEqual(await said('rife', 'RIFE'), [
    'Réglages de RIFE',
    'Moodix AI peut choisir RIFE quand vous lui demandez de rendre une vidéo plus fluide.',
    'Il choisit la fluidité' + kept,
  ]);
  assert.deepEqual(await said('realesrgan_video', 'Real-ESRGAN · Vidéos'), [
    'Réglages de Real-ESRGAN · Vidéos',
    'Moodix AI peut choisir Real-ESRGAN · Vidéos quand vous lui demandez d’agrandir une vidéo.',
    'Il choisit l’agrandissement' + kept,
  ]);
  assert.deepEqual((await said('wan_scail2', 'Wan 2.1 SCAIL-2')).slice(1), [
    'Moodix AI peut choisir Wan 2.1 SCAIL-2 quand vous lui demandez de remplacer un personnage dans une vidéo.',
    'Il écrit le prompt et choisit qui remplacer' + kept,
  ]);
});

test('a setting is one line: its name, its value, its « ? »; neither « Fixe » nor « Assistant », no bounds; what is part of a request has no line and stays as written', async t => {
  const f = await setup(t),
    record = structuredClone(f.template),
    size = { policy: 'model', type: 'integer', default: 512, min: 256, max: 1024 };
  record.parameters.width = size;
  record.parameters.height = size;
  await f.ui.edit(record);
  assert.deepEqual(namesOf(f, 'native-workflow-parameters'), ['Étapes', 'Enrichir le prompt avant chaque image']);
  assert.equal(f.$('native-workflow-empty').hidden, true);
  for (const id of [
    'native-policy-steps',
    'native-min-steps',
    'native-max-steps',
    'native-use-default-steps',
    'native-description-steps',
    'native-policy-width',
    'native-value-width',
    'native-value-seed',
    'native-policy-seed',
    'native-value-prompt',
    'native-workflow-name',
    'native-workflow-pipeline',
  ])
    assert.equal(f.$(id), null, id);
  const steps = f.$('native-value-steps'),
    line = steps.parent.parent;
  assert.deepEqual([steps.tagName, steps.type, steps.value, steps.attributes['aria-label']], ['INPUT', 'number', 8, 'Étapes']);
  assert.deepEqual(
    line.children.map(child => [child.tagName, child.className]),
    [['LABEL', 'set-name'], ['DIV', 'set-side'], ['SPAN', 'help-tip set-help']],
  );
  assert.equal(line.children[0].attributes.for, 'native-value-steps');
  // Its « ? »: what it does, under the pointer and on the focus (help-tips.mjs).
  const help = line.children[2];
  assert.equal(help.dataset.help, 'Nombre de passes de calcul. Plus il y en a, plus la création est longue.');
  assert.equal(help.attributes['aria-label'], 'Aide : ' + help.dataset.help);
  // What is no value is refused in the user's words, and nothing is sent.
  typed(steps, '');
  assert.equal(await f.ui.saveEditor(), false);
  assert.equal(f.$('native-workflow-error').textContent, 'Étapes : ajoutez une valeur.');
  typed(steps, '8.5');
  assert.equal(await f.ui.saveEditor(), false);
  assert.equal(f.$('native-workflow-error').textContent, 'Étapes : un nombre entier.');
  assert.equal(
    f.calls.some(call => call.route === 'generation/workflows'),
    false,
  );
  // Changed: kept « Fixe » at the user's value (which holds Moodix AI, never the user).
  typed(steps, '12');
  assert.equal(f.ui.editorDirty(), true);
  assert.equal(await f.ui.saveEditor(), true, f.$('native-workflow-error').textContent);
  const saved = lastSave(f);
  assert.deepEqual(saved.parameters.steps, { policy: 'fixed', value: 12 });
  // The size, the seed, the prompt: the request's, as the workflow wrote them.
  assert.deepEqual(
    [saved.parameters.width, saved.parameters.height, saved.parameters.seed, saved.parameters.prompt],
    [size, size, f.template.parameters.seed, f.template.parameters.prompt],
  );
  assert.doesNotThrow(() => validateNativeWorkflow(saved));
});

test('a setting a workflow of before left to the assistant is shown at its default and saved « Fixe », within the bounds it had', async t => {
  const f = await setup(t),
    record = structuredClone(f.template);
  record.parameters.steps = { policy: 'model', type: 'integer', default: 10, min: 4, max: 12, description: 'More steps.' };
  await f.ui.edit(record);
  assert.equal(f.$('native-value-steps').value, 10);
  assert.equal(f.ui.editorDirty(), false);
  assert.equal(await f.ui.saveEditor(), true);
  // Its bounds are those of the Studio for one creation: they stay with a value within them…
  assert.deepEqual(lastSave(f).parameters.steps, { policy: 'fixed', value: 10, min: 4, max: 12 });
  await f.ui.edit(structuredClone(lastSave(f)));
  typed(f.$('native-value-steps'), '6');
  assert.equal(await f.ui.saveEditor(), true);
  assert.deepEqual(lastSave(f).parameters.steps, { policy: 'fixed', value: 6, min: 4, max: 12 });
  // …and go with a value beyond, which is then the user's whole choice.
  await f.ui.edit(structuredClone(lastSave(f)));
  typed(f.$('native-value-steps'), '20');
  assert.equal(await f.ui.saveEditor(), true);
  assert.deepEqual(lastSave(f).parameters.steps, { policy: 'fixed', value: 20 });
  // A value left as it was is written as it was stored, to the letter: what it holds beside its value too.
  const other = await setup(t),
    kept = structuredClone(other.template);
  kept.parameters.steps = { policy: 'fixed', value: 8, type: 'integer', description: 'Eight for this model.' };
  await other.ui.edit(kept);
  other.$('native-workflow-description').value = 'Autres portraits';
  assert.equal(await other.ui.saveEditor(), true);
  assert.deepEqual(lastSave(other).parameters.steps, kept.parameters.steps);
});

test('« Valeur de base »: what the user changed says the value of Moodix before it, takes it again at a click, and « Remettre les valeurs de base » takes them all', async t => {
  const f = await setup(t),
    record = {
      ...structuredClone(f.template),
      builtin: true,
      customized: true,
      ready: false,
      unavailableReason: 'Aucune carte NVIDIA.',
      unavailableKind: 'hardware',
      // What Moodix ships of it, as the list says it (NativeWorkflowCatalog.list).
      base: { description: 'Portraits in studio', parameters: structuredClone(f.template.parameters) },
    };
  record.parameters.steps = { policy: 'fixed', value: 12 };
  await f.ui.edit(record);
  const steps = f.$('native-value-steps'),
    side = steps.parent,
    back = side.children.find(child => child.className === 'set-base'),
    help = side.parent.children.at(-1),
    reset = f.$('native-workflow-reset');
  assert.equal(steps.value, 12);
  assert.deepEqual([back.hidden, back.children[1].textContent, side.dataset.changed], [false, 'Valeur de base : 8', 'true']);
  assert.match(help.dataset.help, / Valeur de base : 8\.$/);
  assert.deepEqual([reset.hidden, reset.disabled, reset.dataset.unavailable], [false, false, 'false']);
  // What is in its way is said under the sentence of the model.
  assert.deepEqual([f.$('native-workflow-capability').textContent, f.$('native-workflow-capability').hidden], ['Aucune carte NVIDIA.', false]);
  // At a click, the value of Moodix again: nothing left to take back.
  back.onclick();
  assert.deepEqual([steps.value, back.hidden, side.dataset.changed], [8, true, 'false']);
  assert.deepEqual([reset.disabled, reset.dataset.unavailable], [true, 'true']);
  // Changed again, then all at once from the foot.
  typed(steps, '20');
  assert.deepEqual([back.hidden, reset.disabled], [false, false]);
  reset.onclick();
  assert.deepEqual([steps.value, back.hidden, reset.disabled], [8, true, true]);
  // Nothing is saved before « Enregistrer »; what the list said of the workflow is never sent back.
  assert.equal(
    f.calls.some(call => call.route === 'generation/workflows'),
    false,
  );
  assert.equal(await f.ui.saveEditor(), true, f.$('native-workflow-error').textContent);
  const saved = lastSave(f);
  assert.deepEqual(saved.parameters.steps, { policy: 'fixed', value: 8 });
  for (const key of ['base', 'builtin', 'customized', 'ready', 'unavailableReason', 'unavailableKind', 'automatic', 'digest'])
    assert.equal(Object.hasOwn(saved, key), false, key);
  assert.doesNotThrow(() => validateNativeWorkflow(saved));

  // A model as Moodix ships it: its own values are the base. Nothing is said until one changes.
  const shipped = await setup(t);
  await shipped.ui.edit({ ...structuredClone(shipped.template), builtin: true });
  const own = shipped.$('native-value-steps'),
    again = own.parent.children.find(child => child.className === 'set-base');
  assert.deepEqual([again.hidden, shipped.$('native-workflow-reset').disabled], [true, true]);
  typed(own, '9');
  assert.deepEqual([again.hidden, again.children[1].textContent, shipped.$('native-workflow-reset').disabled], [false, 'Valeur de base : 8', false]);

  // A workflow Moodix does not ship has no value of Moodix to take again.
  const user = await setup(t);
  await user.ui.edit(structuredClone(user.template));
  assert.equal(user.$('native-workflow-reset').hidden, true);
  assert.equal(
    user.$('native-value-steps').parent.children.some(child => child.className === 'set-base'),
    false,
  );
});

test('a video model: the size of its draft and of its final on a line each, what both make the same on one line, a single value greyed and said why; the length has no line', async t => {
  const f = await setup(t),
    ltx = await shippedWorkflow('ltx25');
  await f.ui.edit({ ...structuredClone(ltx), builtin: true }, { name: 'LTX 2.5' });
  // (0.6.198) « Son », as the Studio says it; the settings of the subjects say « sujets » (« … des références MSR »
  // before); the compression is that of the images, start and end, as its help says (« Compression des références
  // (CRF) » before; « … des images de début et de fin (CRF) » went to two lines in the Studio and on a card).
  assert.deepEqual(namesOf(f, 'native-workflow-parameters'), [
    'Taille du brouillon',
    'Taille de la vidéo finale',
    'Étapes',
    'Images par seconde',
    'Son',
    'Influence de l’image de début',
    'Influence de l’image de fin',
    'Compression des images (CRF)',
    'Influence des sujets',
    'Durée latente des sujets',
    'Images de chevauchement',
    // (0.6.721) Read with a reply only (runner/video/dialogue.py).
    'Suivre le son',
  ]);
  const size = stage => ['width', 'height'].map(key => f.$(`native-profile-${stage}-${key}`).value);
  assert.deepEqual([size('draft'), size('final')], [[512, 288], [1600, 896]]);
  // Eight steps, the only value a distilled model takes: greyed, with why in the place of its base.
  const steps = f.$('native-value-steps');
  assert.deepEqual([steps.value, steps.disabled, steps.dataset.unavailable], [8, true, 'true']);
  // (22/12) Dans la bulle de la valeur grisée, et pour qui n'y voit pas : plus dans la ligne.
  assert.equal(steps.parent.children.find(child => child.className === 'set-reason sr-only').textContent, 'Seule valeur que ce modèle accepte');
  assert.equal(steps.parent.title, 'Seule valeur que ce modèle accepte');
  assert.equal(steps.parent.parent.dataset.held, 'true');
  // A list of values is a list: the frames a continuation takes up.
  const overlap = f.$('native-value-overlap_frames');
  assert.deepEqual([overlap.tagName, overlap.children.map(option => option.value)], ['SELECT', ['1', '9', '17', '25', '33']]);
  // The sound: a switch.
  assert.deepEqual([f.$('native-value-audio').type, f.$('native-value-audio').checked], ['checkbox', true]);
  // The length, the version, the size and the seed of a request: no line.
  const shown = under(f.$('native-workflow-parameters')).map(node => node.id).filter(Boolean);
  for (const id of ['native-value-frames', 'native-value-stage', 'native-value-width', 'native-value-seed', 'native-profile-draft-frames', 'native-profile-final-steps', 'native-value-attention'])
    assert.equal(shown.includes(id), false, id);
  assert.equal(f.ui.editorDirty(), false);
  // The frames a second, the same in the draft and the final: one line, written into both.
  typed(f.$('native-value-fps'), '30');
  typed(f.$('native-profile-final-width'), '1024');
  const sizeBack = f.$('native-profile-final-width').parent.children.find(child => child.className === 'set-base');
  assert.deepEqual([sizeBack.hidden, sizeBack.children[1].textContent], [false, 'Valeur de base : 1600 × 896']);
  assert.equal(await f.ui.saveEditor(), true, f.$('native-workflow-error').textContent);
  const saved = lastSave(f);
  assert.deepEqual(saved.profiles, {
    draft: { parameters: { ...ltx.profiles.draft.parameters, fps: 30 } },
    final: { parameters: { ...ltx.profiles.final.parameters, fps: 30, width: 1024 } },
  });
  // What the versions replace stays as written; so does everything of a request.
  for (const name of ['fps', 'width', 'height', 'steps', 'frames', 'stage', 'seed', 'prompt'])
    assert.deepEqual(saved.parameters[name], ltx.parameters[name], name);
  assert.doesNotThrow(() => validateNativeWorkflow(saved));
  // The LoRA of the subject references: on by itself with them, a file of the model among its files.
  // (0.6.198) « LoRA des sujets » (« LoRA des sujets de référence » before).
  const subjects = linesOf(f, 'native-workflow-components').at(-1);
  assert.deepEqual(
    [namesOf(f, 'native-workflow-components').at(-1), subjects.children[0].title, subjects.children[1].attributes['aria-label']],
    ['LoRA des sujets', 'LoRA des sujets', 'Fichier · LoRA des sujets'],
  );
  assert.match(subjects.children.at(-3).dataset.help, /^Activé seul quand un sujet est donné, jamais autrement\./);
  assert.deepEqual(saved.loras, ltx.loras);
  // (22/12) Sans LoRA, « Ajouter un LoRA » suffit : rien ne le redit.
  assert.equal(f.$('native-lora-note').textContent, '');

  // The draft and the final differ on it: a line each.
  const two = await setup(t),
    own = structuredClone(ltx);
  own.profiles.draft.parameters.fps = 12;
  await two.ui.edit(own);
  const names = namesOf(two, 'native-workflow-parameters');
  assert.deepEqual(
    names.filter(name => name.startsWith('Images par seconde')),
    ['Images par seconde · brouillon', 'Images par seconde · vidéo finale'],
  );
  assert.deepEqual([two.$('native-profile-draft-fps').value, two.$('native-profile-final-fps').value], [12, 24]);
  typed(two.$('native-profile-final-fps'), '25');
  assert.equal(await two.ui.saveEditor(), true);
  assert.deepEqual([lastSave(two).profiles.draft.parameters.fps, lastSave(two).profiles.final.parameters.fps], [12, 25]);
});

test('a text to write comes after the figures; a model without a setting says so', async t => {
  const f = await setup(t);
  await f.ui.edit(await shippedWorkflow('moss'), { name: 'MOSS Image' });
  // (0.6.129) Its shift is a setting like the others: it was a constant of the engine.
  assert.deepEqual(namesOf(f, 'native-workflow-parameters'), ['Étapes', 'Guidage', 'Décalage (shift)', 'Prompt négatif']);
  assert.deepEqual([f.$('native-value-steps').value, f.$('native-value-cfg').value, f.$('native-value-shift').value], [50, 3, 5]);
  assert.match(f.$('native-value-shift').parent.parent.children.at(-1).dataset.help, /^Répartit les étapes entre la composition/);
  const negative = f.$('native-value-negative_prompt');
  assert.deepEqual([negative.type, negative.value, negative.placeholder], ['text', '', 'aucun']);
  const none = await setup(t);
  await none.ui.edit(await shippedWorkflow('rife'), { name: 'RIFE' });
  assert.deepEqual(namesOf(none, 'native-workflow-parameters'), []);
  assert.equal(none.$('native-workflow-empty').hidden, false);
});

test('a file is one line: its name, the file, « Localiser », « Détecter », « ? »; found by itself or standing in for one that is gone, it is named', async t => {
  const f = await setup(t),
    record = {
      ...structuredClone(f.template),
      // What the server found in the folders of the settings (NativeWorkflowCatalog.list).
      automatic: { textEncoder: 'qwen3vl_4b_int8_convrot.safetensors', vae: 'vae-du-dossier.safetensors' },
    };
  delete record.components.textEncoder;
  record.components.vae = { policy: 'fixed', asset: 'vae-gone' };
  await f.ui.edit(record);
  const field = role => f.$('native-component-' + role + '-file'),
    part = (role, at) => field(role).parent.children[at];
  assert.deepEqual(
    field('model').parent.children.slice(0, 5).map(child => [child.tagName, child.textContent || child.className]),
    [['LABEL', 'Modèle'], ['INPUT', ''], ['BUTTON', 'Localiser'], ['BUTTON', 'Détecter'], ['SPAN', '?']],
  );
  assert.equal(field('model').parent.className, 'set-line set-file');
  // A file chosen: its name on the line, where it is in its « ? ».
  assert.equal(field('model').value, 'model.safetensors');
  assert.equal(part('model', 4).dataset.help, 'model.safetensors');
  assert.deepEqual([part('model', 3).disabled, part('model', 3).title], [false, 'Ne plus fixer ce fichier : prendre celui du dossier des modèles.']);
  // Chosen by nobody: the folder answers, and its file is named where a chosen one's would be.
  assert.deepEqual([field('textEncoder').value, field('textEncoder').placeholder, field('textEncoder').dataset.automatic], ['', 'qwen3vl_4b_int8_convrot.safetensors', 'true']);
  assert.equal(part('textEncoder', 4).dataset.help, 'Trouvé seul dans le dossier des modèles : qwen3vl_4b_int8_convrot.safetensors.');
  assert.deepEqual([part('textEncoder', 3).disabled, part('textEncoder', 3).title], [true, 'Déjà pris seul dans le dossier des modèles.']);
  // The one the workflow names is gone: the one found stands in for it, and is the one named
  // (until 0.6.127: « Ce fichier n’est plus à sa place : X le remplace », under the field).
  assert.equal(field('vae').value, 'vae-du-dossier.safetensors');
  assert.equal(part('vae', 4).dataset.help, 'Pris dans le dossier des modèles : vae-du-dossier.safetensors.');
  // Its tokenizer says what it is, then where.
  assert.match(part('tokenizer', 4).dataset.help, /^Dossier qui découpe le prompt en tokens.* C:\/comfy\/text_encoders\/qwen25_tokenizer$/);
  assert.equal(f.ui.editorDirty(), false);
  // « Détecter »: the file of the folder again, for a component that had one chosen here.
  part('model', 3).onclick();
  assert.deepEqual([f.$('native-component-model').value, field('model').dataset.automatic, part('model', 3).disabled], ['', 'true', true]);
  assert.equal(await f.ui.saveEditor(), true, f.$('native-workflow-error').textContent);
  const saved = lastSave(f);
  // Only what is chosen is fixed in the workflow; the rest is left to the folders.
  assert.deepEqual(saved.components, { tokenizer: f.template.components.tokenizer, vae: { policy: 'fixed', asset: 'vae-gone' } });
  assert.equal(saved.automatic, undefined, 'what the server found is not part of the workflow');
});

test('a file that is nowhere on this computer says so in the place of its name, and is kept as written (0.6.133)', async t => {
  // (A model not downloaded yet. It read « Fichier à retrouver », as if that were a file's name.)
  const gone = await setup(t),
    lacking = structuredClone(gone.template);
  lacking.components.vae = { policy: 'fixed', asset: 'vae-gone' };
  await gone.ui.edit(lacking);
  const vae = gone.$('native-component-vae-file');
  assert.deepEqual([vae.value, vae.dataset.missing, gone.$('native-component-model-file').dataset.missing], ['Introuvable', 'true', 'false']);
  assert.equal(
    vae.parent.children[4].dataset.help,
    'Ce fichier n’est pas sur cet ordinateur : téléchargez le modèle, ou choisissez-le avec « Localiser ».',
  );
  assert.equal(gone.ui.editorDirty(), false);
  gone.$('native-workflow-description').value = 'Autres portraits';
  assert.equal(await gone.ui.saveEditor(), true, gone.$('native-workflow-error').textContent);
  assert.deepEqual(lastSave(gone).components.vae, { policy: 'fixed', asset: 'vae-gone' });
  // Focused, the field empties for the suggestions; left as it was, it says « Introuvable » again.
  await gone.ui.edit(structuredClone(lacking));
  const again = gone.$('native-component-vae-file');
  again.onfocus();
  assert.equal(again.value, '');
  again.onblur();
  assert.deepEqual([again.value, again.dataset.missing], ['Introuvable', 'true']);
});

test('a model folder cannot be told from another: « Détecter » is greyed and says why; without it nothing is saved', async t => {
  const { families, familyTemplate } = await import('./fixtures/contrats.mjs');
  const f = await setup(t);
  await f.ui.edit({ ...familyTemplate(families().acestep15), name: 'Musique', description: 'Chansons', components: {} });
  const field = f.$('native-component-musicModel-file'),
    detect = field.parent.children[3];
  assert.match(field.placeholder, /^Choisir un dossier/);
  assert.deepEqual([detect.disabled, detect.dataset.unavailable], [true, 'true']);
  assert.equal(detect.title, 'Ce fichier ne se reconnaît pas seul : choisissez-le avec « Localiser ».');
  assert.equal(await f.ui.saveEditor(), false);
  assert.match(f.$('native-workflow-error').textContent, /Choisissez un fichier pour « Modèle de musique/);
});

test('a file field takes a listed file or a pasted path, and never saves text it does not recognise', async t => {
  const f = await setup(t);
  await f.ui.edit(f.template);
  const field = f.$('native-component-model-file');
  assert.equal(field.value, 'model.safetensors');
  assert.equal(field.attributes.list, 'native-component-model-files');
  assert.deepEqual(
    f.$('native-component-model-files').children.map(option => [option.value, option.label]),
    [['model.safetensors', 'model.safetensors']],
  );
  // Focused, it empties so every file is suggested; left untouched, it shows the choice again.
  field.onfocus();
  assert.equal(field.value, '');
  field.onblur();
  assert.equal(field.value, 'model.safetensors');
  // A name that is not a file and not a path: reported, kept dirty, not saved.
  field.value = 'new-model';
  field.onchange();
  assert.match(f.$('native-workflow-error').textContent, /Aucun fichier « new-model »/);
  assert.equal(f.ui.editorDirty(), true);
  assert.equal(await f.ui.saveEditor(), false);
  assert.match(f.$('native-workflow-error').textContent, /Fichier non reconnu pour « Modèle »/);
  assert.equal(f.ui.isEditing(), true);
  // A pasted path is registered, and Save waits for it.
  field.value = 'C:/models/pasted.safetensors';
  field.onchange();
  assert.equal(await f.ui.saveEditor(), true);
  const registered = f.calls.find(call => call.route === 'generation/assets');
  assert.deepEqual(registered.body, { path: 'C:/models/pasted.safetensors', kind: 'model', family: 'krea2' });
  assert.equal(lastSave(f).components.model.asset, 'model-new');
  // The name of a listed file, typed: taken at once, without a path.
  const other = await setup(t),
    record = structuredClone(other.template);
  delete record.components.model;
  await other.ui.edit(record);
  const empty = other.$('native-component-model-file');
  assert.deepEqual([empty.value, empty.placeholder], ['', 'Choisir un fichier…']);
  empty.value = 'model.safetensors';
  empty.oninput();
  assert.equal(other.$('native-component-model').value, 'model-one');
  assert.equal(
    other.calls.some(call => call.route === 'generation/assets'),
    false,
  );
});

test('« Localiser » opens where the file is, else in the folder of its kind, the one typed in the settings before « Enregistrer » included', async t => {
  const f = await setup(t);
  // The folder shown is the default one; only one the user types is kept.
  assert.equal(f.$('native-convert-root').value, 'C:/atelier/models/checkpoints');
  assert.equal(f.ui.values().modelRoot, '');
  await f.ui.edit(f.template);
  await f.$('native-component-model-file').parent.children[2].onclick();
  assert.deepEqual(f.calls.find(call => call.route === 'files/choose').body, { kind: 'generation', initialPath: 'model.safetensors' });
  // The file just registered is the one the model is made with at once.
  assert.equal(f.$('native-component-model').value, 'model-new');
  assert.equal(await f.ui.saveEditor(), true);
  assert.deepEqual(lastSave(f).components.model, { policy: 'fixed', asset: 'model-new' });
  assert.equal(f.calls.find(call => call.route === 'generation/assets').body.family, 'krea2');
  // No file yet: the folders of the settings, as they stand on the page.
  f.$('native-convert-root').value = 'D:/other checkpoints';
  f.$('generation-vae-root').value = 'D:/my VAE';
  f.$('generation-lora-root').value = 'D:/my LoRA';
  await f.ui.refresh({ settings: false });
  assert.deepEqual([f.ui.values().modelRoot, f.ui.values().vaeRoot, f.ui.values().loraRoot], ['D:/other checkpoints', 'D:/my VAE', 'D:/my LoRA']);
  const record = structuredClone(f.template);
  delete record.components.model;
  delete record.components.vae;
  await f.ui.edit(record);
  const asked = () => f.calls.filter(call => call.route === 'files/choose').at(-1).body.initialPath;
  await f.$('native-component-model-file').parent.children[2].onclick();
  assert.equal(asked(), 'D:/other checkpoints');
  await f.$('native-component-vae-file').parent.children[2].onclick();
  assert.equal(asked(), 'D:/my VAE');
  f.$('native-workflow-add-lora').onclick();
  await linesOf(f, 'native-workflow-loras')[0].children[1].onclick();
  assert.equal(asked(), 'D:/my LoRA');
  // The folders themselves are browsed from the settings.
  f.ui.cancelSettings();
  await f.$('generation-vae-root-browse').onclick();
  assert.deepEqual(f.calls.filter(call => call.route === 'files/choose').at(-1).body, { kind: 'directory', initialPath: 'D:/my VAE' });
  assert.equal(f.$('generation-vae-root').value, 'C:/models/new.safetensors');
});

test('a file the family can do without has its switch: off, it is not part of the model', async t => {
  const f = await setup(t),
    ltx = await shippedWorkflow('ltx25');
  await f.ui.edit(structuredClone(ltx));
  const active = f.$('native-component-upscaler-enabled'),
    line = f.$('native-component-upscaler-file').parent;
  assert.deepEqual([line.className, active.checked, active.attributes['aria-label']], ['set-line set-file is-optional', true, 'Utiliser Agrandisseur de latents ×2']);
  assert.equal(line.dataset.off, 'false');
  ticked(active, false);
  assert.deepEqual([line.dataset.off, f.$('native-component-upscaler-file').disabled], ['true', true]);
  assert.equal(await f.ui.saveEditor(), true, f.$('native-workflow-error').textContent);
  assert.equal(Object.hasOwn(lastSave(f).components, 'upscaler'), false);
  assert.deepEqual(Object.keys(lastSave(f).components), Object.keys(ltx.components).filter(role => role !== 'upscaler'));
});

test('a LoRA is one line: its file, its strength, when it is on; « Au choix de Moodix AI » asks what it brings, and its strength is never Moodix AI’s', async t => {
  const f = await setup(t),
    record = structuredClone(f.template),
    lora = {
      id: 'style',
      asset: 'lora-one',
      description: 'Soft light',
      enabled: { policy: 'model', default: true },
      strength: { policy: 'fixed', value: 0.55 },
    };
  record.loras = [lora];
  await f.ui.edit(record);
  const choice = f.$('native-lora-enabled-style'),
    strength = f.$('native-lora-strength-value-style'),
    told = f.$('native-lora-description-style').parent;
  assert.deepEqual(
    choice.children.map(option => [option.value, option.textContent]),
    [['fixed', 'Toujours actif'], ['model', 'Au choix de Moodix AI'], ['off', 'Désactivé']],
  );
  assert.deepEqual([choice.value, strength.value, told.hidden, f.$('native-lora-description-style').value], ['model', 0.55, false, 'Soft light']);
  assert.equal(f.$('native-lora-asset-style-file').value, 'lora.safetensors');
  for (const id of ['native-lora-strength-policy-style', 'native-lora-strength-min-style', 'native-lora-strength-max-style', 'native-lora-default-style'])
    assert.equal(f.$(id), null, id);
  // Saved untouched: as it was written.
  assert.equal(f.ui.editorDirty(), false);
  assert.equal(await f.ui.saveEditor(), true);
  assert.deepEqual(lastSave(f).loras, [lora]);
  // Off: what it brings is asked of nobody, its strength is greyed; a strength typed is the user's.
  await f.ui.edit(structuredClone(record));
  const off = f.$('native-lora-enabled-style');
  off.value = 'off';
  off.onchange();
  assert.deepEqual([f.$('native-lora-description-style').parent.hidden, f.$('native-lora-strength-value-style').disabled], [true, true]);
  typed(f.$('native-lora-strength-value-style'), '0.8');
  assert.equal(await f.ui.saveEditor(), true);
  assert.deepEqual([lastSave(f).loras[0].enabled, lastSave(f).loras[0].strength], [{ policy: 'off' }, { policy: 'fixed', value: 0.8 }]);
  // Always on; then given to Moodix AI again: off until it turns it on for a request it fits.
  await f.ui.edit(structuredClone(lastSave(f)));
  const always = f.$('native-lora-enabled-style');
  assert.equal(always.value, 'off');
  always.value = 'fixed';
  always.onchange();
  assert.equal(await f.ui.saveEditor(), true);
  assert.deepEqual(lastSave(f).loras[0].enabled, { policy: 'fixed', value: true });
  await f.ui.edit(structuredClone(lastSave(f)));
  f.$('native-lora-enabled-style').value = 'model';
  f.$('native-lora-enabled-style').onchange();
  assert.equal(await f.ui.saveEditor(), true);
  assert.deepEqual(lastSave(f).loras[0].enabled, { policy: 'model', default: false });
  assert.doesNotThrow(() => validateNativeWorkflow(lastSave(f)));
  // A strength a workflow of before left to the assistant: shown at its default, kept « Fixe ».
  const before = await setup(t),
    old = structuredClone(before.template);
  old.loras = [{ ...lora, enabled: { policy: 'fixed', value: true }, strength: { policy: 'model', type: 'number', min: 0, max: 1, default: 0.4 } }];
  await before.ui.edit(old);
  assert.equal(before.$('native-lora-strength-value-style').value, 0.4);
  assert.equal(await before.ui.saveEditor(), true);
  assert.deepEqual(lastSave(before).loras[0].strength, { policy: 'fixed', value: 0.4 });
});

test('a LoRA is added on and removed by its cross; a model that takes none says so, greyed', async t => {
  const f = await setup(t);
  await f.ui.edit(f.template, { name: 'Krea 2' });
  assert.deepEqual([f.$('native-lora-note').textContent, f.$('native-lora-note').hidden], ['', true]);
  assert.equal(f.$('native-lora-section').dataset.off, 'false');
  f.$('native-workflow-add-lora').onclick();
  f.$('native-workflow-add-lora').onclick();
  assert.equal(linesOf(f, 'native-workflow-loras').filter(line => line.className.includes('set-lora')).length, 2);
  assert.equal(f.$('native-lora-note').hidden, true);
  const [first] = linesOf(f, 'native-workflow-loras');
  // Added to be used: on.
  assert.equal(first.children[3].value, 'fixed');
  assert.deepEqual([first.children[4].className, first.children[4].attributes['aria-label']], ['icon-button set-remove', 'Retirer ce LoRA']);
  // (0.6.784) Without its file, a line is no LoRA yet: left out of what is saved, and nothing is refused for it (each
  // change is saved as it is made, and a line just added has no file).
  assert.equal(await f.ui.saveEditor(), true);
  assert.deepEqual(lastSave(f).loras, []);
  assert.equal(f.$('native-workflow-error').hidden, true);
  first.children[4].onclick();
  linesOf(f, 'native-workflow-loras')[0].children[4].onclick();
  assert.deepEqual([f.$('native-workflow-loras').children.length, f.$('native-lora-note').hidden], [0, true]);
  assert.equal(await f.ui.saveEditor(), true, f.$('native-workflow-error').textContent);
  assert.deepEqual(lastSave(f).loras, []);
  // Real-ESRGAN takes none: greyed, and said.
  await f.ui.edit(await shippedWorkflow('realesrgan_image'), { name: 'Real-ESRGAN · Images' });
  assert.equal(f.$('native-workflow-add-lora').dataset.unavailable, 'true');
  assert.deepEqual([f.$('native-lora-note').textContent, f.$('native-lora-note').hidden], ['Real-ESRGAN · Images ne prend pas de LoRA.', false]);
  assert.equal(f.$('native-lora-section').dataset.off, 'true');
  f.$('native-workflow-add-lora').onclick();
  assert.equal(f.$('native-workflow-loras').children.length, 0, 'nothing added');
  f.ui.setBusy(false);
  assert.equal(f.$('native-workflow-add-lora').disabled, true, 'stays greyed after a busy spell');
});

test('(0.6.198) MiniMax H3: the file it reads for subjects says « sujets », as its case « SUJET 1 » does', async t => {
  // (Vérification du 21/11, D1) « Modèle pour les références », read « quand la demande a des images de référence ».
  const f = await setup(t),
    minimax = structuredClone(await shippedWorkflow('minimax_h3'));
  // (Its line shows once the model has that file: FastH3 Omni, shipped, needs none.)
  minimax.components.referenceModel = { policy: 'fixed', asset: '' };
  await f.ui.edit(minimax, { name: 'MiniMax H3' });
  const names = namesOf(f, 'native-workflow-components');
  assert.ok(names.includes('Modèle pour les sujets'), names.join(' | '));
  assert.ok(!names.some(name => /référence/.test(name)), names.join(' | '));
  // Its note, which the server says when a file is not the one expected (lib/generation-assets.mjs), and the note
  // of the model: « sujets » too (« images de référence », « FastH3 Omni (références) » before).
  const { components } = familyCatalog().find(item => item.family === 'minimax_h3');
  assert.match(components.referenceModel.note, /celui-ci \(Ref2VA\) est lu quand la demande a des sujets\./);
  // (0.6.430) Its two versions by the names the list gives them, « Omni » and « De base »: « FastH3 » is said nowhere.
  assert.match(components.model.note, /Omni \(distillé, 8 étapes\) : texte, image de début\/fin, sujets\./);
  assert.match(components.model.note, /De base \(20 étapes, le plus fidèle\)/);
  assert.doesNotMatch(JSON.stringify(familyCatalog().filter(item => /minimax_h3|pi_h3/.test(item.family))), /FastH3/);
  assert.doesNotMatch(components.referenceModel.note + components.model.note, /référence/);
});

test('« Enrichir le prompt » is one line with its switch, whose instruction is saved with the model (« Améliorer » before 0.6.198)', async t => {
  const f = await setup(t);
  await f.ui.edit(f.template);
  const toggle = f.$('native-enhance-switch'),
    instruction = f.$('native-enhance-template');
  assert.deepEqual([toggle.type, toggle.checked], ['checkbox', false]);
  // (0.6.198) In the words of the wand of the Studio, « Enrichir », and of the page of a take, « Prompt enrichi ».
  assert.deepEqual(
    [toggle.attributes['aria-label'], instruction.attributes['aria-label'], instruction.parent.children[0].textContent],
    ['Enrichir le prompt avant chaque image', 'Consigne d’enrichissement du prompt', 'Consigne d’enrichissement'],
  );
  assert.match(instruction.value, /\{\{prompt\}\}/, 'the family default instruction is proposed');
  assert.deepEqual([instruction.parent.className, instruction.parent.hidden], ['set-more', true], 'the instruction only shows when it is on');
  // Off in a workflow that never had the setting: nothing is added to it.
  assert.equal(f.ui.editorDirty(), false);
  ticked(toggle, true);
  assert.equal(instruction.parent.hidden, false);
  instruction.value = 'Describe {{prompt}} in rich detail.';
  assert.equal(await f.ui.saveEditor(), true);
  let saved = lastSave(f);
  assert.deepEqual(saved.parameters.expandPrompt, { policy: 'fixed', value: true });
  assert.equal(saved.promptExpansion.template, 'Describe {{prompt}} in rich detail.');
  assert.equal(
    saved.promptExpansion.maxTokens,
    familyCatalog().find(item => item.family === 'krea2').promptExpansionDefault.maxTokens,
  );
  assert.ok(validateNativeWorkflow(saved), 'what the page saves is a valid workflow');

  await f.ui.edit(saved);
  assert.equal(f.$('native-enhance-switch').checked, true);
  assert.equal(f.ui.editorDirty(), false);
  f.$('native-enhance-template').value = 'No placeholder';
  assert.equal(await f.ui.saveEditor(), false);
  assert.equal(f.$('native-workflow-error').textContent, 'La consigne d’enrichissement doit contenir {{prompt}} exactement une fois.');
  ticked(f.$('native-enhance-switch'), false);
  assert.equal(await f.ui.saveEditor(), true);
  saved = lastSave(f);
  assert.deepEqual(saved.parameters.expandPrompt, { policy: 'fixed', value: false });
  assert.equal(saved.promptExpansion.template, 'Describe {{prompt}} in rich detail.', 'turning it off keeps the saved instruction');
  // A family that has none: no such line.
  await f.ui.edit(await shippedWorkflow('ltx25'));
  assert.equal(
    under(f.$('native-workflow-parameters')).some(node => node.id === 'native-enhance-switch'),
    false,
  );
});

test('the prompt, the seed and the size are no lines: what a workflow holds of them is kept to the letter; a fixed prompt of before leaves with a change', async t => {
  const { workflowFingerprint } = await import('./fixtures/contrats.mjs');
  const f = await setup(t),
    record = structuredClone(f.template);
  record.parameters.prompt = { policy: 'model', type: 'string', maxLength: 4000, default: 'Un chat roux', description: 'Décris la scène en anglais.' };
  record.parameters.seed = { policy: 'model', type: 'integer', default: 3 };
  record.parameters.width = { policy: 'model', type: 'integer', default: 512, min: 256, max: 1024, description: 'Wider for a landscape.' };
  await f.ui.edit(record);
  f.$('native-workflow-description').value = 'Chats';
  assert.equal(await f.ui.saveEditor(), true, f.$('native-workflow-error').textContent);
  for (const name of ['prompt', 'seed', 'width', 'height']) assert.deepEqual(lastSave(f).parameters[name], record.parameters[name], name);
  // A prompt fixed in a workflow of before was refused at each creation (a locked setting cannot
  // be written). Saved untouched, the workflow is the one that was stored…
  const fixed = structuredClone(f.template);
  fixed.parameters.prompt = { policy: 'fixed', value: 'Un portrait' };
  await f.ui.edit(fixed);
  assert.equal(f.ui.editorDirty(), false);
  assert.equal(await f.ui.saveEditor(), true, f.$('native-workflow-error').textContent);
  const untouched = lastSave(f);
  assert.deepEqual(untouched.parameters.prompt, { policy: 'fixed', value: 'Un portrait' });
  // (nor is a setting it never had added to it: « Enrichir le prompt », off)
  assert.equal(untouched.parameters.expandPrompt, undefined);
  assert.equal(workflowFingerprint(untouched), workflowFingerprint(fixed));
  // …and with a change of the user's, the prompt is written at each creation from then on.
  await f.ui.edit(structuredClone(untouched));
  f.$('native-workflow-description').value = 'Portraits serrés';
  assert.equal(f.ui.editorDirty(), true);
  assert.equal(await f.ui.saveEditor(), true, f.$('native-workflow-error').textContent);
  assert.deepEqual(lastSave(f).parameters.prompt, { policy: 'model', type: 'string' });
});

test('Krea 2: its denoise is Moodix AI’s, no line; one a copy of before fixed at 1 with an image to modify is said to ignore it', async t => {
  const f = await setup(t),
    krea = await shippedWorkflow('krea2');
  await f.ui.edit(structuredClone(krea), { name: 'Krea 2' });
  assert.deepEqual(namesOf(f, 'native-workflow-parameters'), ['Étapes', 'Guidage', 'Enrichir le prompt avant chaque image']);
  assert.equal(
    under(f.$('native-workflow-parameters')).some(node => node.id === 'native-value-denoise'),
    false,
  );
  assert.equal(f.$('native-workflow-warning').hidden, true);
  // The only guidance a distilled model takes: greyed, and said.
  assert.equal(f.$('native-value-cfg').disabled, true);
  assert.equal(await f.ui.saveEditor(), true, f.$('native-workflow-error').textContent);
  assert.deepEqual(lastSave(f).parameters.denoise, krea.parameters.denoise);
  // A copy the user fixed at 1 (« Fixe », until 0.6.127): the image to modify would be ignored.
  const own = structuredClone(krea);
  own.parameters.denoise = { policy: 'fixed', value: 1 };
  await f.ui.edit(own, { name: 'Krea 2' });
  assert.equal(f.$('native-workflow-warning').hidden, false);
  assert.match(f.$('native-workflow-warning').textContent, /image à modifier est ignorée/);
  assert.equal(f.$('native-workflow-chosen').textContent, 'Il écrit le prompt et choisit la taille ; les réglages plus bas restent les vôtres.');
  assert.equal(await f.ui.saveEditor(), true);
  assert.deepEqual(lastSave(f).parameters.denoise, { policy: 'fixed', value: 1 }, 'theirs, kept as it is');
});

/** (0.6.784) What the window hears of its controls: a `change`, a click (on one of its buttons or not). */
const heard = (f, type, target = {}) =>
  f
    .$('native-workflow-fields')
    .listeners[type].forEach(listen => listen({ target: { closest: () => null, ...target } }));
const settled = async () => {
  for (let turn = 0; turn < 8; turn++) await new Promise(resolve => setTimeout(resolve, 2));
};
const saves = f => f.calls.filter(call => call.route === 'generation/workflows' && call.body);

test('(0.6.784) each change is saved as it is made: no « Enregistrer », nothing asked when leaving', async t => {
  const f = await setup(t);
  await f.ui.edit(f.template);
  // Nothing changed: nothing is sent, whatever is heard.
  heard(f, 'change');
  await settled();
  assert.equal(saves(f).length, 0);
  // A field left (its `change`): saved, the window still open, the cursor where it was.
  f.$('native-workflow-description').value = 'Portraits de nuit';
  heard(f, 'change');
  await settled();
  assert.deepEqual(saves(f).map(call => call.body.description), ['Portraits de nuit']);
  assert.equal(f.ui.isEditing(), true);
  assert.equal(f.ui.editorDirty(), false);
  assert.equal(f.workflows[0].description, 'Portraits de nuit');
  assert.notEqual(f.$('native-workflow-error').focused, true);
  // A click in a field saves nothing; on a button of the window (a LoRA removed, « Valeur de base »), what it changed.
  f.$('native-workflow-description').value = 'Portraits de jour';
  heard(f, 'click');
  await settled();
  assert.equal(saves(f).length, 1);
  heard(f, 'click', { closest: selector => (selector === 'button' ? {} : null) });
  await settled();
  assert.deepEqual(saves(f).map(call => call.body.description), ['Portraits de nuit', 'Portraits de jour']);
  // Back: nothing is asked, and what was typed and not left yet is saved first; the focus back where it was.
  f.$('native-workflow-description').value = 'Portraits de studio';
  await f.ui.requestBack();
  assert.equal(f.ui.isEditing(), false);
  assert.equal(f.$('workflow-editor').hidden, true);
  assert.equal(f.document.activeElement.focused, true);
  assert.equal(f.workflows[0].description, 'Portraits de studio');
});

test('(0.6.784) what cannot be saved is said without taking the cursor; leaving says it once, then gives it up', async t => {
  const f = await setup(t);
  await f.ui.edit(f.template);
  f.$('native-workflow-description').value = '  ';
  heard(f, 'change');
  await settled();
  assert.equal(saves(f).length, 0);
  assert.match(f.$('native-workflow-error').textContent, /pour quoi Moodix AI choisit ce modèle/);
  assert.notEqual(f.$('native-workflow-error').focused, true, 'the cursor stays in the field');
  // Leaving: said once, in sight (the window stays); again, the model stays as it was saved last.
  await f.ui.requestBack();
  assert.equal(f.ui.isEditing(), true);
  assert.equal(f.$('native-workflow-error').focused, true);
  let after = 0;
  await f.ui.requestBack(() => after++);
  assert.equal(f.ui.isEditing(), false);
  assert.equal(after, 1);
  assert.equal(f.workflows[0].description, 'Portraits in studio');
  // Refused by the server: said the same way, and the next change it takes is saved.
  await f.ui.edit(f.workflows[0]);
  f.$('native-workflow-description').value = 'Incompatible';
  f.failSave = true;
  heard(f, 'change');
  await settled();
  assert.match(f.$('native-workflow-error').textContent, /incompatible/);
  assert.equal(f.ui.editorDirty(), true);
  f.failSave = false;
  f.$('native-workflow-description').value = 'Portraits de nuit';
  heard(f, 'change');
  await settled();
  assert.equal(f.$('native-workflow-error').hidden, true);
  assert.equal(f.workflows[0].description, 'Portraits de nuit');
});

test('(0.6.784) two windows for a model: « Localiser », its files alone; « Modifier », its settings and its LoRA', async t => {
  const f = await setup(t);
  await f.ui.edit(f.template, { name: 'Krea 2', part: 'files' });
  assert.deepEqual(
    [f.$('workflow-editor').dataset.part, f.$('native-workflow-title').textContent],
    ['files', 'Fichiers de Krea 2'],
  );
  await f.ui.requestBack();
  await f.ui.edit(f.template, { name: 'Krea 2' });
  assert.deepEqual(
    [f.$('workflow-editor').dataset.part, f.$('native-workflow-title').textContent],
    ['settings', 'Réglages de Krea 2'],
  );
});

test('Échap in the window of a model is answered at the key: back to its page, what was typed saved, never the settings closed', async t => {
  const f = await setup(t);
  f.$('settings').open = true;
  await f.ui.edit(f.template);
  f.$('native-workflow-description').value = 'Portraits de nuit';
  const press = (extra = {}) => {
    const event = {
      key: 'Escape',
      defaultPrevented: false,
      stopped: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {
        this.stopped = true;
      },
      ...extra,
    };
    f.document.press(event);
    return event;
  };
  // A page may refuse a close request only once per user activation, and Échap is not one: prevented at the key,
  // none is made. (0.6.784) Nothing is asked: what was typed is saved, and the window leaves for the page of the model.
  let event = press({ target: { closest: () => f.$('settings') } });
  assert.equal(event.defaultPrevented, true);
  assert.equal(event.stopped, true, 'the guard of the settings does not hear it');
  await settled();
  assert.equal(f.ui.isEditing(), false);
  assert.equal(f.$('workflow-editor').hidden, true);
  assert.equal(f.$('settings').open, true);
  assert.equal(f.workflows[0].description, 'Portraits de nuit');
  // Answered already (a list of glass closes on Échap), another key, another window over the
  // settings: not this window's.
  await f.ui.edit(f.workflows[0]);
  for (const extra of [{ defaultPrevented: true }, { key: 'Enter' }, { isComposing: true }, { target: { closest: () => ({}) } }]) {
    event = press(extra);
    assert.equal(event.stopped, false);
    await settled();
    assert.equal(f.ui.isEditing(), true);
  }
  await f.ui.requestBack();
  // No model open: the key is the settings' (their guard answers it).
  event = press();
  assert.equal(event.defaultPrevented, false);
  assert.equal(event.stopped, false);
});

test('« Dossiers à part »: a folder a line (its name, the folder, « Localiser », « Détecter », « ? »); « Détecter » gives back the one of the models folder, kept as no folder apart (0.6.131)', async t => {
  const f = await setup(t);
  // The folder of the models folder: nothing to detect, and its « ? » says what it holds, and where.
  const vae = f.$('generation-vae-root'),
    detect = f.$('generation-vae-root-detect'),
    help = f.$('generation-vae-root-help'),
    heard = () => vae.listeners.input.forEach(listener => listener());
  assert.equal(vae.value, 'C:/atelier/models/VAE');
  assert.deepEqual([detect.disabled, detect.dataset.unavailable, detect.title], [true, 'true', 'C’est déjà le dossier du dossier des modèles.']);
  assert.equal(help.dataset.help, 'Les fichiers qui transforment le calcul d’un modèle en image, en vidéo ou en son. Dans le dossier des modèles : C:/atelier/models/VAE.');
  assert.equal(help.attributes['aria-label'], 'Aide : ' + help.dataset.help);
  assert.equal(f.ui.values().vaeRoot, '');
  // A folder apart, typed: « Détecter » lights up and says which folder it gives back.
  vae.value = 'D:/my VAE';
  heard();
  assert.deepEqual([detect.disabled, detect.dataset.unavailable, detect.title], [false, 'false', 'Reprendre le dossier du dossier des modèles : C:/atelier/models/VAE']);
  assert.match(help.dataset.help, / Dossier à part, choisi par vous : D:\/my VAE\.$/);
  assert.equal(f.ui.values().vaeRoot, 'D:/my VAE');
  detect.onclick();
  assert.deepEqual([vae.value, detect.disabled, f.ui.values().vaeRoot], ['C:/atelier/models/VAE', true, '']);
  // Browsed: the same.
  await f.$('generation-vae-root-browse').onclick();
  assert.deepEqual([vae.value, detect.disabled, f.ui.values().vaeRoot], ['C:/models/new.safetensors', false, 'C:/models/new.safetensors']);
  // (The folders nobody touched keep theirs greyed.)
  assert.equal(f.$('generation-lora-root-detect').disabled, true);

  // A folder that was kept apart: detected, nothing is kept of it (not the default one spelled out,
  // which would stay behind when the models folder is changed).
  const kept = await setup(t),
    api = kept.api;
  kept.api = async (route, body) => {
    if (route !== 'generation') return api(route, body);
    const answer = await (await api('generation')).json();
    return Response.json({ ...answer, config: { ...answer.config, vaeRoot: 'E:/vae' }, folders: { ...answer.folders, vae: 'E:/vae' } });
  };
  const state = {};
  kept.ui = setupNativeWorkflows({ api: (...args) => kept.api(...args), state, node: kept.node, notice() {} });
  await kept.ui.refresh();
  assert.deepEqual([kept.$('generation-vae-root').value, kept.ui.values().vaeRoot, kept.$('generation-vae-root-detect').disabled], ['E:/vae', 'E:/vae', false]);
  kept.$('generation-vae-root-detect').onclick();
  assert.deepEqual([kept.$('generation-vae-root').value, kept.ui.values().vaeRoot], ['C:/atelier/models/VAE', '']);
});

test('(0.6.785) the model of the voice of a character: its row, its chip with its size, its page, its download, its folder', async t => {
  // (Retour du 05/12 : le modèle de clonage de voix n'était pas dans « Modèles ».) ZONOS3 Mini, read from GET
  // /api/voice: a row « Voix d'un personnage » after what makes the sounds, its chip in dashes with its size while it
  // is to download, and a page of its own (no « Proposé à Moodix AI », no default, no settings).
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const settled = () => new Promise(resolve => setImmediate(resolve));
  const base = await setup(t);
  const f = await modelsPage(t, {
    table: {
      usages: [usage('image', 'Créer une image', 'krea'), usage('sound', 'Bruitages', 'sfx'), usage('upscale', 'Agrandir', 'esr')],
      models: [entry('krea', 'Krea 2', ['image']), entry('sfx', 'MOSS-SoundEffect v2', ['sound']), entry('esr', 'Real-ESRGAN', ['upscale'])],
    },
    workflows: [made(base, 'krea', 'Krea 2', 'krea2', 'image'), made(base, 'sfx', 'MOSS-SoundEffect v2', 'krea2', 'audio'), made(base, 'esr', 'Real-ESRGAN', 'krea2', 'image')],
    lines: [{ name: 'Krea 2', workflows: [{ id: 'krea' }] }, { name: 'MOSS-SoundEffect v2', workflows: [{ id: 'sfx' }] }, { name: 'Real-ESRGAN', workflows: [{ id: 'esr' }] }],
  });
  const left = 854726208 + 1142502880,
    files = present => [
      { file: 'ZONOS3-Mini-Q8_0.gguf', size: 854726208, present },
      { file: 'mmproj-ZONOS3-Mini-F32.gguf', size: 1142502880, present },
    ],
    model = more => ({ id: 'zonos3-mini', name: 'ZONOS3 Mini', author: 'Zyphra', bytes: left, left, files: files(false), license: { name: 'Apache-2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0' }, ...more });
  let voice = { installed: false, reason: 'Voix indisponible : son modèle n’est pas installé.', model: model(), folder: 'C:/atelier/models/voice', job: { state: 'idle', error: '' } };
  const asked = [],
    answer = f.api;
  f.api = async (route, body) => {
    if (route === 'voice') return Response.json(voice);
    if (route === 'files/choose') {
      asked.push([route, body]);
      return Response.json({ path: 'D:/voix' });
    }
    if (route.startsWith('voice/')) {
      asked.push([route, body]);
      if (route === 'voice/download') voice = { ...voice, job: { state: 'running', received: 0, total: left, current: 'ZONOS3-Mini-Q8_0.gguf' } };
      if (route === 'voice/cancel') voice = { ...voice, job: { state: 'idle', error: '' } };
      if (route === 'voice/settings') voice = { ...voice, folder: body.folder };
      return Response.json(voice);
    }
    return answer(route, body);
  };
  await f.ui.refresh();
  // Its row, after « Bruitages »; what it is for under the pointer of its name.
  const rows = () => find(f.$('workflow-list'), 'mx-row');
  assert.deepEqual(rows().map(row => row.dataset.usage), ['image', 'sound', 'voice', 'upscale', 'upscale']);
  const name = find(f.row('voice'), 'mx-usage')[0];
  assert.deepEqual([words(name), name.title], [['Voix d’un personnage'], 'Donne sa voix à un personnage de la Distribution, d’après un enregistrement, et dit ses répliques.']);
  // Its chip: to download, its size on it, in the cell PAR DÉFAUT (nothing is dropped there); the legend says it.
  let chip = f.chip('voice', 'ZONOS3 Mini');
  assert.deepEqual([chip.dataset.state, chip.dataset.model, find(chip, 'mx-chip-size').map(item => item.textContent), chip.title, chip.draggable], ['download', 'voice:zonos3-mini', ['1,9 Go'], 'À télécharger · 1,9 Go', undefined]);
  assert.deepEqual(find(f.row('voice'), 'mx-choose'), [], 'one model gives the voice: nothing to choose');
  // Its page: its download at the head, what it does, its files, their folder, its licence. Nothing of a creation.
  chip.onclick();
  assert.deepEqual([f.pages.at(-1), f.$('model-page-title').textContent, f.$('model-page-badge').textContent, f.$('model-page-does').textContent], ['modele', 'ZONOS3 Mini', 'LOCAL', 'Voix d’un personnage']);
  assert.deepEqual(words(find(f.body(), 'mx-ai-head')[0]), ['ZONOS3 Mini n’est pas encore sur cet ordinateur', '1,9 Go', ' · Moodix le télécharge dans le dossier de la voix.']);
  assert.deepEqual(find(f.body(), 'mx-group-title').map(item => item.textContent), ['Ce qu’il fait', 'Fichiers']);
  const lineOf = kind => find(f.body(), 'mx-line').find(row => row.dataset.voice === kind);
  assert.deepEqual(find(f.body(), 'mx-name').map(item => item.textContent), ['Voix d’un personnage', '2 fichiers', 'Dossier', 'Licence']);
  assert.deepEqual(words(lineOf('role')), ['Voix d’un personnage', 'Donne sa voix à un personnage de la Distribution, d’après un enregistrement, et dit ses répliques.', 'À télécharger']);
  assert.deepEqual([words(lineOf('files'))[1], lineOf('files').sub.title], ['ZONOS3-Mini-Q8_0.gguf · mmproj-ZONOS3-Mini-F32.gguf', 'Manque : ZONOS3-Mini-Q8_0.gguf, mmproj-ZONOS3-Mini-F32.gguf']);
  assert.equal(words(lineOf('folder'))[1], 'C:/atelier/models/voice');
  const licence = find(f.body(), 'mx-license')[0];
  assert.deepEqual([words(licence).slice(0, 2), under(licence).find(item => item.tagName === 'A').href], [['Licence', 'Apache-2.0'], 'https://www.apache.org/licenses/LICENSE-2.0']);
  assert.deepEqual(['model-offered', 'model-settings-edit', 'model-when'].map(id => under(f.body()).some(item => item.id === id)), [false, false, false]);
  // « Télécharger · 1,9 Go »: one request, its advance and « Arrêter » in its place, its chip says it.
  const get = under(f.body()).find(item => item.id === 'voice-download');
  assert.equal(words(get).join(' '), 'Télécharger · 1,9 Go');
  await get.onclick();
  assert.deepEqual(asked, [['voice/download', {}]]);
  assert.equal(f.chip('voice', 'ZONOS3 Mini').dataset.state, 'downloading');
  assert.equal(find(f.body(), 'mx-progress').length, 1);
  assert.equal(under(f.body()).some(item => item.id === 'voice-download'), false);
  // « Arrêter »: asked of the server, « Télécharger » again.
  await f.button(f.body(), 'Arrêter').onclick();
  assert.deepEqual(asked.at(-1), ['voice/cancel', {}]);
  assert.equal(f.chip('voice', 'ZONOS3 Mini').dataset.state, 'download');
  t.mock.timers.tick(1000);
  await settled();
  // Started again, followed each second: at its end its chip is one of this computer, its page says « Prêt ».
  await under(f.body()).find(item => item.id === 'voice-download').onclick();
  voice = { ...voice, installed: true, reason: '', model: model({ left: 0, files: files(true) }), job: { state: 'done', error: '' } };
  t.mock.timers.tick(1000);
  await settled();
  await settled();
  chip = f.chip('voice', 'ZONOS3 Mini');
  assert.deepEqual([chip.dataset.state, find(chip, 'mx-chip-size'), chip.title], ['ready', [], 'ZONOS3 Mini']);
  assert.deepEqual([find(f.body(), 'mx-get'), words(lineOf('role')).at(-1), lineOf('files').sub.title], [[], 'Prêt', undefined]);
  assert.doesNotMatch(words(f.$('workflow-list')).join(' '), /À télécharger · 1,9/);
  // « Localiser »: the folder its files are in, chosen in the window of the system, kept at once (no « Enregistrer »).
  await under(f.body()).find(item => item.id === 'voice-folder-locate').onclick();
  assert.deepEqual(asked.slice(-2), [
    ['files/choose', { kind: 'directory', initialPath: 'C:/atelier/models/voice' }],
    ['voice/settings', { folder: 'D:/voix' }],
  ]);
  assert.equal(words(lineOf('folder'))[1], 'D:/voix');
  // Its files here and nothing to say them with (llama.cpp missing): greyed, with why; nothing is hidden.
  voice = { ...voice, installed: false, reason: 'Voix indisponible : installez llama.cpp dans Paramètres › Application › Ce qui fait tourner Moodix.' };
  await f.ui.refresh();
  chip = f.chip('voice', 'ZONOS3 Mini');
  assert.deepEqual([chip.dataset.state, chip.dataset.held, chip.title], ['unavailable', 'true', voice.reason]);
  assert.deepEqual([lineOf('role').dataset.off, words(lineOf('role')).slice(1)], ['true', [voice.reason, 'Indisponible']]);
  // « ‹ Modèles »: back to the table, the focus on its chip.
  f.$('model-page-back').onclick();
  assert.deepEqual([f.pages.at(-1), f.chip('voice', 'ZONOS3 Mini').focused], ['', true]);
  // A server that does not answer for the voice: no row, the table as before.
  f.api = async (route, body) => (route === 'voice' ? Response.json({ error: 'x' }, { status: 500 }) : answer(route, body));
  await f.ui.refresh();
  assert.deepEqual(rows().map(row => row.dataset.usage), ['image', 'sound', 'upscale', 'upscale']);
});

test('un GGUF Q5 ou moins d’un modèle livré en INT8 : l’officiel proposé d’abord, la conversion en second', async t => {
  const base = await setup(t);
  const version = (name, file, more = {}) => ({ path: 'D:\\models\\' + file, file, name, format: 'INT8', how: 'direct', bytes: 1, source: 'found', used: false, offered: true, ...more });
  const gguf = (more = {}) => version('Cinema', 'krea2_turbo-Q4_K_M.gguf', { format: 'GGUF Q4', how: 'convert', ...more });
  const offer = { complete: true, left: 12.6 * 1024 ** 3, bytes: 12.6 * 1024 ** 3, files: [] };
  async function page({ versions, absent = [] }) {
    const f = await modelsPage(t, {
      table: { usages: [usage('image', 'Créer une image', 'krea')], models: [entry('krea', 'Krea 2', ['image'])] },
      workflows: [made(base, 'krea', 'Krea 2', 'krea2', 'image')],
      lines: [{ name: 'Krea 2', workflows: [{ id: 'krea', provided: 'officiel.safetensors', versions, absent }] }],
      downloads: { offers: {}, versions: { krea_v1: offer }, job: { state: 'idle' }, hasToken: false },
    });
    const answer = f.api;
    f.api = async (route, body) => {
      if (route === 'downloads' || route === 'downloads/start' || route === 'generation/conversion') {
        if (body) f.calls.push({ route, body });
        // (Parti puis arrêté : le suivi du téléchargement s’arrête avec l’essai.)
        if (route === 'downloads/start') return Response.json({ state: 'running', workflowId: body.id });
        return Response.json(route === 'downloads' ? { job: { state: 'idle' } } : { state: 'idle' });
      }
      return answer(route, body);
    };
    await f.ui.refresh();
    f.chip('image', 'Krea 2').onclick();
    f.$('model-versions-open').onclick();
    const row = () => find(f.body(), 'mx-line').find(line => line.dataset.kind === 'convert');
    const why = () => find(f.body(), 'mx-convert-why').map(line => line.textContent);
    const sent = () => f.calls.filter(call => ['downloads/start', 'generation/conversion'].includes(call.route) && call.body);
    return { f, row, why, sent, buttons: () => words(row()).join(' | ') };
  }
  const absent = [{ file: 'officiel.safetensors', name: 'Officiel', download: 'krea_v1' }];
  const official = { official: 'officiel.safetensors' };
  // Pas sur l’ordinateur : le télécharger, avec sa taille, puis « Convertir quand même ».
  const missing = await page({ versions: [gguf(official)], absent });
  assert.match(missing.buttons(), /Télécharger l’INT8 officiel · 12,6 Go \| Convertir quand même/);
  assert.deepEqual(missing.why(), ['L’INT8 officiel donne la même taille à l’arrivée et une meilleure image.']);
  assert.deepEqual(missing.sent(), [], 'rien sans un clic');
  await missing.f.button(missing.row(), 'Télécharger l’INT8 officiel · 12,6 Go').onclick();
  assert.deepEqual(missing.sent().map(call => [call.route, call.body.id]), [['downloads/start', 'krea_v1']]);
  // Le suivi voit la fin au pas suivant, avant que la page de l’essai ne soit rendue.
  await new Promise(done => setTimeout(done, 1300));
  // Déjà là : le dire, et s’en servir.
  const here = await page({ versions: [version('Officiel', 'officiel.safetensors'), gguf(official)] });
  assert.match(here.buttons(), /Utiliser l’INT8 officiel \| Convertir quand même/);
  assert.deepEqual(here.why(), ['Son INT8 officiel est déjà sur votre ordinateur : même taille, meilleure image.']);
  // « Convertir quand même » demande comme avant.
  here.f.button(here.row(), 'Convertir quand même').onclick();
  assert.match(here.buttons(), /à côté de l’original, qui reste\. \| Convertir \| Annuler/);
  // Rien de dit par le serveur (Q6, autre modèle, doute), ou officiel qu’on ne sait pas avoir : comme avant.
  for (const before of [{ versions: [gguf()], absent }, { versions: [version('Essai', 'essai.safetensors'), gguf(official)] }]) {
    const same = await page(before);
    assert.match(same.buttons(), /GGUF Q4 \| Convertir$/);
    assert.deepEqual(same.why(), []);
    // La page lit où en est la conversion : sa réponse arrive avant la fin de l’essai.
    await new Promise(done => setTimeout(done, 30));
  }
});

test('le dossier des modèles changé : les « Dossiers à part » montrés sont ceux du nouveau dossier', async t => {
  const f = fixture(),
    previous = globalThis.document;
  globalThis.document = f.document;
  t.after(() => {
    globalThis.document = previous;
  });
  let dossier = 'C:/atelier/models';
  const api = async (route, body) => {
    const response = await f.api(route, body);
    if (route !== 'generation') return response;
    const read = await response.json(),
      sous = Object.fromEntries(Object.entries(read.folders).map(([role, path]) => [role, path.replace('C:/atelier/models', dossier)]));
    return Response.json({ ...read, config: { ...read.config, modelsDir: dossier }, folders: sous, defaultFolders: sous });
  };
  const state = {},
    ui = setupNativeWorkflows({ api, state, node: f.node, notice() {} });
  await ui.refresh();
  assert.equal(f.$('generation-vae-root').value, 'C:/atelier/models/VAE');
  // Enregistré : le serveur rend le réglage, sans redire les dossiers.
  dossier = 'D:/autres';
  // Comme app.js : l'état porte déjà le réglage gardé quand la page le reçoit.
  state.generation = { enabled: true, pythonPath: '', modelsDir: dossier };
  ui.saved({ generation: state.generation });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.$('generation-vae-root').value, 'D:/autres/VAE');
});
