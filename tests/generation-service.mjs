import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, writeFile, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { GenerationService, generationConfig } from '../lib/generation-service.mjs';
import { createApplication } from '../server.mjs';
import { preparationRoom } from '../lib/python-environment.mjs';

test('checkpoint directory defaults to this installation, custom paths persist and old settings still load', async t => {
  const root = await mkdtemp(join(tmpdir(), 'native-folders-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const options = {
      root,
      dataDir: join(root, 'data'),
      workflowDir: join(root, 'workflow'),
      outputDir: join(root, 'output'),
    },
    service = await new GenerationService(options).init();
  assert.equal((await service.snapshot()).folders.model, join(root, 'models', 'diffusion_models'));
  assert.equal(service.folders().lora, join(root, 'models', 'loras'));
  const custom = join(root, 'custom checkpoints');
  await service.save({ ...service.config, modelRoot: custom });
  await service.close();
  const reopened = await new GenerationService(options).init();
  assert.equal(reopened.config.modelRoot, custom);
  assert.equal(reopened.folders().model, custom);
  await reopened.close();
  const { modelRoot, ...legacy } = service.config;
  assert.equal(generationConfig(legacy).modelRoot, '');
  assert.throws(() => generationConfig({ ...legacy, modelRoot: 'relative/path' }), /absolu/);
});

test('VAE and LoRA folder overrides persist, cover audio VAEs and reject invalid paths without losing saved settings', async t => {
  const root = await mkdtemp(join(tmpdir(), 'native-component-folders-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const options = {
    root,
    dataDir: join(root, 'data'),
    workflowDir: join(root, 'workflow'),
    outputDir: join(root, 'output'),
  };
  const service = await new GenerationService(options).init();
  const vaeRoot = join(root, 'external VAE'),
    loraRoot = join(root, 'external LoRA');
  await service.save({ ...service.config, vaeRoot, loraRoot });
  await service.close();
  const reopened = await new GenerationService(options).init();
  t.after(() => reopened.close());
  assert.equal(reopened.folders().vae, vaeRoot);
  assert.equal(reopened.folders().audioVae, vaeRoot);
  assert.equal(reopened.folders().lora, loraRoot);
  assert.equal(reopened.folders().textEncoder, join(root, 'models', 'text_encoders'));
  await assert.rejects(reopened.save({ ...reopened.config, vaeRoot: '../relative' }), /absolu/);
  await assert.rejects(reopened.save({ ...reopened.config, loraRoot: '\0bad' }), /invalide/);
  assert.equal(reopened.folders().vae, vaeRoot);
  await reopened.save({ ...reopened.config, vaeRoot: '', loraRoot: '' });
  assert.equal(reopened.folders().vae, join(root, 'models', 'vae'));
  assert.equal(reopened.folders().lora, join(root, 'models', 'loras'));
});

test('browse defaults follow the registered folders', async t => {
  const root = await mkdtemp(join(tmpdir(), 'native-folder-http-')),
    models = join(root, 'models'),
    calls = [];
  const app = await createApplication({
    port: 0,
    dataDir: root,
    modelsDir: models,
    filePicker: async (kind, { initialPath }) => {
      calls.push({ kind, initialPath });
      return null;
    },
  });
  t.after(async () => {
    await app.close();
    await rm(root, { recursive: true, force: true });
  });
  const boot = await (await fetch(app.url + '/api/bootstrap')).json(),
    api = (route, body) =>
      fetch(app.url + '/api/' + route, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Authorization: 'Bearer ' + boot.token, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
  const generation = await (await api('generation')).json();
  assert.deepEqual(generation.workflows, []);
  assert.match(generation.folders.model, /[\\/]models[\\/]diffusion_models$/);
  const custom = join(root, 'another checkpoint folder');
  assert.equal((await api('settings', { generation: { ...generation.config, modelRoot: custom } })).status, 200);
  for (const kind of ['directory', 'model', 'projector'])
    assert.equal((await api('files/choose', { kind })).status, 200);
  assert.equal(calls[0].initialPath, custom);
  // (0.6.790) A LLM is looked for in the folder Ajouter un LLM shows, when it is on this computer (both cases apart
  // in tests/llm-add-ways.mjs).
  const { folders } = await (await api('models')).json();
  assert.equal(calls[1].initialPath, folders.there ? folders.home : join(models, 'LLMs'));
  assert.equal(calls[2].initialPath, join(models, 'vision'));
});

test('closing during asynchronous worker setup cannot spawn an orphan after shutdown', async t => {
  const root = await mkdtemp(join(tmpdir(), 'native-start-close-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let starts = 0;
  const worker = {
    status: () => ({ state: 'stopped', capabilities: {} }),
    close: async () => {},
    start: async () => {
      starts++;
    },
  };
  const service = new GenerationService({
    root,
    dataDir: root,
    workflowDir: join(root, 'workflow'),
    outputDir: join(root, 'output'),
    worker,
  });
  const starting = service.start(),
    rejected = assert.rejects(starting, /fermé/);
  await service.close();
  await rejected;
  assert.equal(starts, 0);
  await assert.rejects(service.start(), /fermé/);
});

test('private setup remains visible and cancelling a generation wait does not leave shutdown blocked', async t => {
  const root = await mkdtemp(join(tmpdir(), 'native-setup-close-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let begin,
    reject,
    started = 0;
  const entered = new Promise(resolve => {
      begin = resolve;
    }),
    worker = {
      status: () => ({ state: 'stopped', capabilities: {} }),
      close: async () => {},
      start: async () => {
        started++;
      },
    };
  const environment = {
    state: 'idle',
    status() {
      return { state: this.state, progress: 'Installation…', error: '' };
    },
    ensure() {
      this.state = 'installing';
      begin();
      return new Promise((_, no) => {
        reject = no;
      });
    },
    async cancel() {
      reject?.(Error('Setup cancelled'));
      this.state = 'idle';
    },
    async close() {
      await this.cancel();
    },
  };
  const service = new GenerationService({
      root,
      dataDir: root,
      workflowDir: join(root, 'workflow'),
      outputDir: join(root, 'output'),
      worker,
      environment,
    }),
    controller = new AbortController();
  const pending = service.client().status({ signal: controller.signal }),
    cancelled = assert.rejects(pending, /abort/i);
  await entered;
  assert.equal((await service.snapshot()).runner.state, 'installing');
  controller.abort();
  await cancelled;
  await service.close();
  assert.equal(started, 0);
  await assert.rejects(service.start(), /fermé/);
});

test('an explicit Python override bypasses private installation and receives app-only caches', async t => {
  const root = await mkdtemp(join(tmpdir(), 'native-custom-python-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let chosen;
  const worker = {
      status: () => ({ state: 'ready', capabilities: {} }),
      close: async () => {},
      start: async config => {
        chosen = config;
      },
    },
    environment = {
      status: () => ({ state: 'idle' }),
      ensure: async () => {
        throw Error('Must not install into custom Python');
      },
      close: async () => {},
    };
  const service = new GenerationService({
    root,
    dataDir: root,
    workflowDir: join(root, 'workflow'),
    outputDir: join(root, 'output'),
    worker,
    environment,
  });
  service.config.pythonPath = process.execPath;
  await service.start();
  assert.equal(chosen.pythonPath, process.execPath);
  assert.equal(chosen.env.UV_PROJECT_ENVIRONMENT, join(root, 'runtime', 'venv'));
  await service.close();
});

// (0.6.664) « Activer la génération locale » left the settings (decision of 05/12): a save asking it off keeps it
// on, and the preparation under way goes on, neither cancelled nor started twice.
test('local generation cannot be switched off any more: a save during the preparation leaves it going', async t => {
  const root = await mkdtemp(join(tmpdir(), 'native-setup-disable-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let begin,
    reject,
    starts = 0;
  const entered = new Promise(resolve => {
    begin = resolve;
  });
  const environment = {
      status: () => ({ state: 'installing' }),
      ensure() {
        begin();
        return new Promise((_, no) => {
          reject = no;
        });
      },
      async cancel() {
        cancelled++;
        reject?.(Error('Setup cancelled'));
      },
      exists: async () => false,
      close: async () => {},
    },
    worker = {
      status: () => ({ state: 'stopped', capabilities: {} }),
      close: async () => {},
      start: async () => {
        starts++;
      },
    };
  let cancelled = 0;
  const service = new GenerationService({
    root,
    dataDir: root,
    workflowDir: join(root, 'workflow'),
    outputDir: join(root, 'output'),
    environment,
    worker,
  });
  service.config.enabled = true;
  const starting = service.start();
  starting.catch(() => {});
  await entered;
  await service.save({ ...service.config, enabled: false });
  assert.equal(service.config.enabled, true);
  assert.equal(cancelled, 0, 'the preparation is not cancelled');
  assert.equal(service.start(), starting, 'nor started a second time');
  assert.equal(starts, 0);
  // The preparation ends (here, on its own failure) before the service closes.
  reject(Error('Setup stopped'));
  await service.close();
});

test(
  'environment verification acknowledges startup without holding the settings request open',
  { timeout: 5000 },
  async t => {
    const root = await mkdtemp(join(tmpdir(), 'native-setup-http-'));
    let release, entered;
    const starting = new Promise(resolve => {
        entered = resolve;
      }),
      gate = new Promise(resolve => {
        release = resolve;
      });
    let state = 'stopped';
    const worker = {
      status: () => ({ state, capabilities: {} }),
      start: async () => {
        state = 'starting';
        entered();
        await gate;
        state = 'ready';
      },
      close: async () => {
        if (state === 'starting') release();
        state = 'stopped';
      },
    };
    const app = await createApplication({ port: 0, dataDir: root, generationWorker: worker });
    t.after(async () => {
      release();
      await app.close();
      await rm(root, { recursive: true, force: true });
    });
    const boot = await (await fetch(app.url + '/api/bootstrap')).json();
    const response = await fetch(app.url + '/api/generation/test', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + boot.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        enabled: false,
        autoAllow: false,
        maxIterations: 5,
        pythonPath: process.execPath,
        tokenizerPath: '',
      }),
      signal: AbortSignal.timeout(1000),
    });
    assert.equal(response.status, 200);
    await starting;
    const status = await (
      await fetch(app.url + '/api/status', { headers: { Authorization: 'Bearer ' + boot.token } })
    ).json();
    assert.equal(status.runner.state, 'starting');
    release();
  },
);

test('launch reconciles an existing private environment even with generation disabled, but skips fresh and external setups', async t => {
  const root = await mkdtemp(join(tmpdir(), 'native-reconcile-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let present = false,
    checks = 0,
    starts = 0,
    probes = 0;
  const environment = {
      status: () => ({ state: 'idle' }),
      exists: async () => {
        probes++;
        return present;
      },
      ensure: async () => {
        checks++;
      },
      close: async () => {},
    },
    worker = {
      status: () => ({ state: 'stopped', capabilities: {} }),
      start: async () => {
        starts++;
      },
      close: async () => {},
    };
  const service = new GenerationService({
    root,
    dataDir: root,
    workflowDir: join(root, 'workflow'),
    outputDir: join(root, 'output'),
    worker,
    environment,
  });
  // Generation switched off: an environment already there is brought up to date, nothing more.
  service.config.enabled = false;
  await service.prepareOnLaunch();
  assert.equal(checks, 0);
  present = true;
  await service.prepareOnLaunch();
  assert.equal(checks, 1);
  assert.equal(starts, 0);
  service.config.pythonPath = process.execPath;
  await service.prepareOnLaunch();
  assert.equal(checks, 1);
  assert.equal(probes, 2);
  // On, as by default: the engine starts with the application only once its environment is
  // there; a new installation downloads nothing at launch.
  service.config.pythonPath = '';
  service.config.enabled = true;
  present = false;
  await service.prepareOnLaunch();
  assert.equal(checks, 1);
  assert.equal(starts, 0);
  present = true;
  await service.prepareOnLaunch();
  assert.equal(checks, 2);
  assert.equal(starts, 1);
  assert.equal(probes, 4);
  await service.close();
  await service.prepareOnLaunch();
  assert.equal(probes, 4);
});

test('(0.6.479) a model waiting for its engine: switched off, being installed, never installed, stopped', async t => {
  // (27/11, a new installation) Qwen-Image-Edit downloaded, every model said « Moteur de génération arrêté. », and
  // nothing said what to do.
  const root = await mkdtemp(join(tmpdir(), 'native-waiting-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let setup = 'idle',
    prepared = false;
  const service = new GenerationService({
    root,
    dataDir: root,
    workflowDir: join(root, 'workflow'),
    outputDir: join(root, 'output'),
    worker: { status: () => ({ state: 'stopped', capabilities: {} }), start: async () => {}, close: async () => {} },
    environment: {
      status: () => ({ state: setup }),
      exists: async () => prepared,
      prepared: async () => prepared,
      ensure: async () => process.execPath,
      cancel: async () => {},
      close: async () => {},
    },
  });
  t.after(() => service.close());
  const reason = async () => {
    await service.downloads.engine.needed();
    service.syncCapabilities();
    return service.catalog.capabilities.ltx25.reason;
  };
  // (0.6.664) No longer a setting (always on once read, generationConfig); said all the same if it were off.
  service.config.enabled = false;
  assert.equal(await reason(), 'La génération locale est coupée.');
  service.config.enabled = true;
  assert.equal(
    await reason(),
    'Le moteur de génération n’est pas encore installé : « Télécharger », dans Paramètres › Modèles, ' +
      'l’installe avec un modèle.',
  );
  setup = 'installing';
  assert.equal(await reason(), 'Le moteur de génération s’installe : quelques minutes, la première fois seulement…');
  setup = 'idle';
  prepared = true;
  assert.equal(await reason(), 'Moteur de génération arrêté.');
});

test('(0.6.479) the engine a download prepares: on a new installation only, stopped, then started', async t => {
  // The user's choice of 27/11 (« Oui, d'un seul clic »): « Télécharger » of a model prepares the engine too.
  const root = await mkdtemp(join(tmpdir(), 'native-engine-download-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let state = 'stopped',
    setup = 'idle',
    prepared = false,
    hold = null;
  const calls = [],
    worker = {
      status: () => ({ state, capabilities: {} }),
      start: async () => {
        calls.push('start');
        state = 'ready';
      },
      close: async () => {
        state = 'stopped';
      },
    },
    environment = {
      status: () => ({ state: setup }),
      exists: async () => prepared,
      prepared: async () => prepared,
      ensure: async () => {
        calls.push('ensure');
        setup = 'installing';
        try {
          await hold?.promise;
        } finally {
          setup = 'idle';
        }
        prepared = true;
        return process.execPath;
      },
      cancel: async () => {
        calls.push('cancel');
        hold?.stop(Object.assign(new Error('arrêté'), { name: 'AbortError' }));
      },
      close: async () => {},
    };
  const service = new GenerationService({
    root,
    dataDir: root,
    workflowDir: join(root, 'workflow'),
    outputDir: join(root, 'output'),
    worker,
    environment,
  });
  t.after(() => service.close());
  const engine = service.downloads.engine;
  // About what it downloads, from what the code knows (runner/uv.lock, and an estimate of PyTorch).
  assert.ok(engine.bytes > 2 * 1024 ** 3 && engine.bytes < 5 * 1024 ** 3, String(engine.bytes));
  // (0.6.506) And what it takes on the disk once prepared, in its folder: read before a download begins.
  assert.deepEqual([engine.room, engine.folder], [preparationRoom(), join(root, 'runtime')]);
  assert.ok(engine.room >= engine.bytes, String(engine.room));
  // A new installation: to prepare; with a Python of the user's, never.
  assert.equal(await engine.needed(), true);
  service.config.pythonPath = process.execPath;
  assert.equal(await engine.needed(), false);
  service.config.pythonPath = '';
  // At launch, nothing downloaded without a click.
  await service.prepareOnLaunch();
  assert.deepEqual(calls, []);
  // « Arrêter » while it is installed: its preparation is told to stop, nothing started.
  hold = {};
  hold.promise = new Promise((_, stop) => (hold.stop = stop));
  const controller = new AbortController(),
    stopping = engine.prepare(controller.signal);
  for (let tries = 0; tries < 400 && setup !== 'installing'; tries++) await new Promise(next => setTimeout(next, 5));
  assert.equal(engine.progress(), 'Préparation du moteur');
  assert.equal(await engine.needed(), false, 'being prepared: never twice');
  controller.abort();
  await assert.rejects(stopping, /arrêté/);
  assert.deepEqual([calls, state], [['ensure', 'cancel'], 'stopped']);
  // The next click: installed, then started.
  hold = null;
  await engine.prepare(new AbortController().signal);
  assert.deepEqual([calls, state], [['ensure', 'cancel', 'ensure', 'start'], 'ready']);
  assert.equal(await engine.needed(), false);
});

test('(0.6.479) its files here on a new installation: the « Télécharger » of a model prepares the engine', async t => {
  // The friend's computer once updated: Qwen-Image-Edit downloaded before this version, its engine never prepared.
  const { fileURLToPath } = await import('node:url');
  const root = await mkdtemp(join(tmpdir(), 'native-engine-alone-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let state = 'stopped',
    prepared = false;
  const worker = {
      status: () => ({ state, capabilities: {} }),
      start: async () => {
        state = 'ready';
      },
      close: async () => {
        state = 'stopped';
      },
    },
    environment = {
      status: () => ({ state: 'idle' }),
      exists: async () => prepared,
      prepared: async () => prepared,
      ensure: async () => {
        prepared = true;
        return process.execPath;
      },
      cancel: async () => {},
      close: async () => {},
    };
  const service = await new GenerationService({
    root,
    dataDir: join(root, 'data'),
    workflowDir: join(root, 'workflow'),
    builtinWorkflowDir: fileURLToPath(new URL('../runner/workflows', import.meta.url)),
    outputDir: join(root, 'output'),
    worker,
    environment,
  }).init();
  t.after(() => service.close());
  // Real-ESRGAN for the images has its one file: the engine is all it lacks.
  await writeFile(join(service.folderOf('realesrgan_image', 'upscaler'), 'RealESRGAN_x4plus.pth'), Buffer.alloc(64));
  // Said so in the list (`engine`, as `files` for LTX 2.5): the chat offers it as what « Télécharger » brings.
  const kinds = async () => {
    await service.downloads.engine.needed();
    service.syncCapabilities();
    const listed = await service.catalog.list(),
      kind = pipeline => listed.find(item => item.pipeline === pipeline).unavailableKind;
    return [kind('realesrgan_image'), kind('ltx25')];
  };
  assert.deepEqual(await kinds(), ['engine', 'files']);
  const workflows = await service.catalog.list(),
    upscale = workflows.find(item => item.pipeline === 'realesrgan_image'),
    ltx = workflows.find(item => item.pipeline === 'ltx25'),
    offers = await service.downloads.offers(workflows);
  assert.deepEqual(
    [offers[upscale.id].files, offers[upscale.id].left, offers[upscale.id].engine],
    [[], 0, { bytes: service.downloads.engine.bytes }],
  );
  // LTX 2.5 lacks its files: they and the engine, in the same click, each said apart.
  assert.equal(offers[ltx.id].left, 41018712772);
  assert.deepEqual(offers[ltx.id].engine, { bytes: service.downloads.engine.bytes });
  await service.downloads.start(upscale);
  await service.downloads.task;
  const job = service.downloads.status();
  assert.deepEqual(
    [job.state, job.engine, job.total, state],
    ['done', 'ready', service.downloads.engine.bytes, 'ready'],
  );
  // Prepared: the files of LTX 2.5 alone are left, and nothing of the engine.
  const after = await service.downloads.offers(await service.catalog.list());
  assert.deepEqual([upscale.id in after, after[ltx.id].left, 'engine' in after[ltx.id]], [false, 41018712772, false]);
  assert.deepEqual(await kinds(), [undefined, 'files']);
});

test('(0.6.503) the engine being prepared by a download: its models still lack it, read again', async t => {
  // It installs, then it starts. A reload meanwhile (snapshot), or a message of the chat, said the families
  // « s’installe » alone: every model whose files are here left the Studio and the chat, LTX 2.5 with them.
  const { fileURLToPath } = await import('node:url');
  const root = await mkdtemp(join(tmpdir(), 'native-engine-coming-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let state = 'stopped',
    setup = 'idle',
    prepared = false;
  const holds = {},
    hold = name => new Promise(go => (holds[name] = go)),
    worker = {
      status: () => ({ state, capabilities: {} }),
      start: async () => {
        state = 'starting';
        await hold('start');
        state = 'ready';
      },
      close: async () => {
        state = 'stopped';
      },
    },
    environment = {
      status: () => ({ state: setup }),
      exists: async () => prepared,
      prepared: async () => prepared,
      ensure: async () => {
        setup = 'installing';
        await hold('ensure');
        setup = 'idle';
        prepared = true;
        return process.execPath;
      },
      cancel: async () => {},
      close: async () => {},
    };
  const service = await new GenerationService({
    root,
    dataDir: join(root, 'data'),
    workflowDir: join(root, 'workflow'),
    builtinWorkflowDir: fileURLToPath(new URL('../runner/workflows', import.meta.url)),
    outputDir: join(root, 'output'),
    worker,
    environment,
  }).init();
  // (Its waits ended first, should an assertion fail meanwhile: the service closes then.)
  t.after(() => {
    holds.ensure?.();
    holds.start?.();
    return service.close();
  });
  await writeFile(join(service.folderOf('realesrgan_image', 'upscaler'), 'RealESRGAN_x4plus.pth'), Buffer.alloc(64));
  // As a reload reads it: what Real-ESRGAN lacks, and what its « Télécharger » brings.
  const listed = async () => {
      const shot = await service.snapshot(),
        upscale = shot.workflows.find(item => item.pipeline === 'realesrgan_image');
      return [upscale.unavailableKind, shot.downloads.offers[upscale.id]?.engine ?? null];
    },
    engine = { bytes: service.downloads.engine.bytes },
    until = async name => {
      for (let tries = 0; tries < 400 && !holds[name]; tries++) await new Promise(next => setTimeout(next, 5));
    };
  assert.deepEqual(await listed(), ['engine', engine]);
  await service.downloads.start((await service.catalog.list()).find(item => item.pipeline === 'realesrgan_image'));
  await until('ensure');
  assert.equal(service.downloads.status().current, 'Préparation du moteur');
  assert.deepEqual(await listed(), ['engine', engine]);
  holds.ensure();
  await until('start');
  assert.equal(service.downloads.status().current, 'Démarrage du moteur');
  assert.deepEqual(await listed(), ['engine', engine]);
  // Started: nothing more to download for it.
  holds.start();
  await service.downloads.task;
  assert.deepEqual([service.downloads.status().state, state], ['done', 'ready']);
  assert.deepEqual(await listed(), [undefined, null]);
});

test('(0.6.506) a tokenizer put one level too deep by an older download is mended at start', async t => {
  // MOSS Image: its tokenizer in qwen35_tokenizer/tokenizer/, refused by the registry, never offered again.
  const root = await mkdtemp(join(tmpdir(), 'native-nested-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  // Its workflow as Moodix ships it, beside a catalog whose tokenizer has files of a few bytes.
  const shipped = join(root, 'runner', 'workflows'),
    id = '3d6f1a8c-2b7e-4f59-9c41-8e0a5d2b7c36',
    catalog = JSON.parse(await readFile(new URL('../runner/downloads.json', import.meta.url), 'utf8')),
    bodies = { 'tokenizer.json': '{"model":{"vocab":{"a":0}}}', 'tokenizer_config.json': '{}' },
    files = catalog.qwen35_tokenizer.files.map(file => ({ ...file, size: Buffer.byteLength(bodies[file.path]) })),
    target = join(root, 'models', 'text_encoders', 'qwen35_tokenizer');
  await mkdir(shipped, { recursive: true });
  const workflow = await readFile(new URL(`../runner/workflows/${id}.json`, import.meta.url));
  await writeFile(join(shipped, id + '.json'), workflow);
  await writeFile(
    join(root, 'runner', 'downloads.json'),
    JSON.stringify({ qwen35_tokenizer: { ...catalog.qwen35_tokenizer, files } }),
  );
  await mkdir(join(target, 'tokenizer'), { recursive: true });
  for (const [name, body] of Object.entries(bodies)) await writeFile(join(target, 'tokenizer', name), body);
  const said = [];
  t.mock.method(console, 'log', (...words) => said.push(words.join(' ')));
  const service = await new GenerationService({
    root,
    dataDir: join(root, 'data'),
    workflowDir: join(root, 'workflow'),
    builtinWorkflowDir: shipped,
    outputDir: join(root, 'output'),
    worker: { status: () => ({ state: 'stopped', capabilities: {} }), start: async () => {}, close: async () => {} },
    environment: {
      status: () => ({ state: 'idle' }),
      exists: async () => false,
      cancel: async () => {},
      close: async () => {},
    },
  }).init();
  t.after(() => service.close());
  assert.deepEqual((await readdir(target)).sort(), ['tokenizer.json', 'tokenizer_config.json']);
  assert.deepEqual(
    said.filter(line => line.startsWith('Dossier')),
    ['Dossier réparé, ses fichiers remontés d’un niveau : ' + target],
  );
});

test('the engine is told to import its libraries as it starts, unless the user turned that off (0.6.105)', async t => {
  // Its first creation of a session paid them: six seconds, eighteen just after the computer started.
  const root = await mkdtemp(join(tmpdir(), 'native-warm-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const started = [],
    worker = {
      status: () => ({ state: 'ready', busy: false, capabilities: {} }),
      // What the worker is given to read: its configuration file, as it is when it starts.
      start: async config => void started.push(JSON.parse(await readFile(config.configPath, 'utf8'))),
      close: async () => {},
    },
    service = await new GenerationService({
      root,
      dataDir: join(root, 'data'),
      workflowDir: join(root, 'workflow'),
      outputDir: join(root, 'output'),
      worker,
      environment: {
        close: async () => {},
        status: () => ({ state: 'ready' }),
        exists: async () => true,
        ensure: async () => process.execPath,
      },
    }).init();
  t.after(() => service.close());
  await service.start();
  assert.equal(started.at(-1).warm, true, 'on from the start');
  await service.save({ ...service.config, warmEngine: false });
  await service.start();
  assert.equal(started.at(-1).warm, false, 'turned off: the next start imports nothing ahead');
  // Settings saved before it existed: on. Anything but yes or no is refused.
  const { warmEngine, ...before } = service.config;
  assert.equal(warmEngine, false);
  assert.equal(generationConfig(before).warmEngine, true);
  assert.throws(() => generationConfig({ ...before, warmEngine: 'yes' }), /invalides/);
});

test('an engine that imports its libraries as it starts is their check; one it cannot import brings the check back (0.6.110)', async t => {
  const root = await mkdtemp(join(tmpdir(), 'native-trust-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const asked = [],
    events = [];
  let trusted = true,
    early = false;
  const worker = {
      state: 'stopped',
      status() {
        return { state: this.state, busy: false, capabilities: {} };
      },
      async start() {
        events.push('start');
        this.state = 'ready';
        if (!early) return;
        // Said by the worker before the application's own start has ended.
        early = false;
        this.onLibrariesFailed('torch: DLL load failed');
        await new Promise(done => setTimeout(done, 30));
      },
      async close() {
        events.push('close');
        this.state = 'stopped';
      },
    },
    service = await new GenerationService({
      root,
      dataDir: join(root, 'data'),
      workflowDir: join(root, 'workflow'),
      outputDir: join(root, 'output'),
      worker,
      environment: {
        close: async () => {},
        status: () => ({ state: 'ready' }),
        exists: async () => true,
        ensure: async options => {
          asked.push(options);
          events.push('ensure');
          return process.execPath;
        },
        // Whether this start had skipped the check, as lib/python-environment.mjs says it.
        distrust: async () => {
          events.push('distrust');
          const was = trusted;
          trusted = false;
          return was;
        },
      },
    }).init();
  t.after(() => service.close());
  await service.start();
  assert.deepEqual(asked.at(-1), { engineReads: true }, 'it reads them as it starts: the check may be skipped');
  // The worker says it could not import a library, in an environment taken as checked at this start:
  // it is stopped and started again, and that start checks (what it then says is said as before).
  events.length = 0;
  worker.onLibrariesFailed('torch: DLL load failed');
  for (let turn = 0; turn < 400 && events.at(-1) !== 'start'; turn++) await new Promise(done => setTimeout(done, 5));
  assert.deepEqual(events, ['distrust', 'close', 'ensure', 'start']);
  // Checked at this start: the failure is the creation's own, the engine is left as it is.
  events.length = 0;
  worker.onLibrariesFailed('diffusers: gone');
  await new Promise(done => setTimeout(done, 30));
  assert.deepEqual(events, ['distrust']);
  // An engine told to import nothing ahead: the check stays what reads the libraries.
  await service.save({ ...service.config, warmEngine: false });
  await service.start();
  assert.deepEqual(asked.at(-1), { engineReads: false });
  // Said while the start that skipped the check is still on its way: that start ends first, and a
  // new one is made, which checks (asked for at once, it would have been the one on its way).
  await service.save({ ...service.config, warmEngine: true });
  trusted = early = true;
  events.length = 0;
  await service.start();
  for (let turn = 0; turn < 400 && events.length < 6; turn++) await new Promise(done => setTimeout(done, 5));
  assert.deepEqual(events, ['ensure', 'start', 'distrust', 'close', 'ensure', 'start']);
});

test('no NVIDIA card: a family says so with its reason, and again when a creation is asked for', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'no-card-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const none = 'Krea2 demande une carte graphique NVIDIA : son pilote n’en voit aucune sur cet ordinateur.';
  const lacking = { ready: false, mediaType: 'image', reason: none, hardware: true };
  const calls = [];
  const worker = {
    // What the Python worker says on a computer without an NVIDIA card (runner/hardware.py).
    status: () => ({
      state: 'ready',
      busy: false,
      capabilities: { krea2: lacking, rife: { ready: true, mediaType: 'video', reason: '' } },
    }),
    request: async method => {
      calls.push(method);
      // As runner.engine.preflight does for a family that is not ready.
      throw Object.assign(new Error(none), { status: 409 });
    },
    unload: async () => {},
    release: async options => {
      calls.push(['release', options]);
      return { released: true };
    },
    close: async () => {},
  };
  const service = new GenerationService({
    root: dataDir,
    dataDir,
    workflowDir: join(dataDir, 'workflows'),
    outputDir: join(dataDir, 'output'),
    worker,
    environment: { close: async () => {}, status: () => ({ state: 'ready' }) },
  });
  // The family cannot run, and says that the computer is why (shown greyed); the others are as they were.
  service.syncCapabilities();
  assert.deepEqual(service.catalog.capabilities.krea2, lacking);
  assert.equal(service.catalog.capabilities.rife.ready, true);
  // The reason again when a creation is asked for, before anything is unloaded (preflight).
  const job = {
    schemaVersion: 1,
    id: '5b1f6f0e-6f0c-4b65-9d3b-0c3f3a8f7a11',
    pipeline: 'krea2',
    mediaType: 'image',
    parameters: { prompt: 'un renard', seed: 42, width: 1024, height: 768, steps: 8, cfg: 1, denoise: 1 },
    components: {},
    loras: [],
    references: [],
  };
  const client = service.client();
  assert.deepEqual(await client.status(), { idle: true });
  await assert.rejects(client.preflight(job), /carte graphique NVIDIA/);
  assert.deepEqual(calls, ['preflight']);
  // What a generation leaves: kept while the Studio goes on creating, given back with the room the
  // chat model asks for when it returns (the engine decides what leaves).
  assert.deepEqual(await client.free({ keep: true }), { kept: true });
  assert.deepEqual(calls, ['preflight']);
  assert.deepEqual(await client.free({ reserve: 1024 ** 3 }), { released: true });
  assert.deepEqual(await client.free(), { released: true });
  assert.equal(calls[1][0], 'release');
  assert.equal(calls[1][1].keepAbove > 1024 ** 3, true);
  assert.deepEqual(calls[2], ['release', {}]);
  // (0.6.429) The delay of the release reaches the worker (90 s in tool-runtime), which counts it from the
  // moment it writes the request: nobody read the signal passed before, and the worker applied its own 60 s.
  await client.free({ timeoutMs: 90000 });
  await client.free({ timeoutMs: 90000, reserve: 1024 ** 3 });
  assert.deepEqual(calls[3], ['release', { timeoutMs: 90000 }]);
  assert.deepEqual([calls[4][1].timeoutMs, calls[4][1].keepAbove > 1024 ** 3], [90000, true]);
  assert.equal((await readFile(new URL('../lib/tool-runtime.mjs', import.meta.url), 'utf8')).split('timeoutMs: RELEASE_TIMEOUT_MS').length, 6);
  // A film stopped before its end (the engine closed, its 30 minutes over) leaves nothing half-written.
  await mkdir(join(dataDir, 'output'), { recursive: true });
  await writeFile(join(dataDir, 'output', '2026-11-26_10-00-00_bobine_a1b2.tmp.mp4'), 'moitié');
  await assert.rejects(service.assembleFilm({ id: 'f', outputName: '2026-11-26_10-00-00_bobine_a1b2' }), /carte graphique NVIDIA/);
  assert.deepEqual(await readdir(join(dataDir, 'output')), []);
  // The style LoRAs of the Studio are the files of the loras folders, and nothing else is asked.
  assert.deepEqual(await service.styles(), []);
});
test('the folder of each kind of file when none is set apart for it: what « Détecter » gives back (0.6.131)', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'folders-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const service = new GenerationService({
    root: dataDir,
    dataDir,
    workflowDir: join(dataDir, 'workflows'),
    outputDir: join(dataDir, 'output'),
    worker: { status: () => ({ state: 'ready', busy: false, capabilities: {} }), close: async () => {}, release: async () => ({}) },
    environment: { close: async () => {}, status: () => ({ state: 'ready' }) },
  });
  const models = join(dataDir, 'models'),
    apart = {
      modelsDir: '',
      modelRoot: 'E:\\diffusion',
      vaeRoot: 'E:\\vae',
      loraRoot: 'E:\\loras',
      textEncoderRoot: 'E:\\encoders',
      tokenizerRoot: 'E:\\tokenizers',
      upscaleRoot: 'E:\\upscale',
      latentUpscaleRoot: 'E:\\latent',
    };
  // Every folder set apart: the ones in use are those…
  const used = service.folders(apart);
  assert.deepEqual(
    [used.model, used.vae, used.lora, used.textEncoder, used.tokenizer, used.upscaler, used.latentUpscaler],
    ['E:\\diffusion', 'E:\\vae', 'E:\\loras', 'E:\\encoders', 'E:\\tokenizers', 'E:\\upscale', 'E:\\latent'],
  );
  // …and each has the one of the models folder to go back to. The tokenizers go with the text
  // encoders, wherever those are.
  assert.deepEqual(service.defaultFolders(apart), {
    model: join(models, 'diffusion_models'),
    vae: join(models, 'vae'),
    lora: join(models, 'loras'),
    textEncoder: join(models, 'text_encoders'),
    tokenizer: 'E:\\encoders',
    upscaler: join(models, 'upscale_models'),
    latentUpscaler: join(models, 'latent_upscale_models'),
  });
  // Another models folder: its own sub-folders. Nothing apart: the defaults are the folders in use.
  const elsewhere = service.defaultFolders({ modelsDir: 'D:\\ComfyUI\\models' });
  assert.deepEqual([elsewhere.vae, elsewhere.tokenizer], ['D:\\ComfyUI\\models\\vae', 'D:\\ComfyUI\\models\\text_encoders']);
  const plain = service.folders({});
  for (const [role, folder] of Object.entries(service.defaultFolders({}))) assert.equal(folder, plain[role], role);
  // The page is told them with the rest.
  assert.deepEqual((await service.snapshot()).defaultFolders, service.defaultFolders());
});

test('a downloaded file the engine does not read is converted by the engine’s own Python, on the processor (0.6.223)', async t => {
  // The two files of Wan 2.2 Fun Camera are published as 8-bit floats: lib/model-downloads.mjs has them
  // written again as INT8 by runner/convert.py. In a command of its own: neither the worker nor the
  // card is asked (86 s a file of 14 GiB on the processor, measured on 22/11).
  const root = await mkdtemp(join(tmpdir(), 'moodix-convert-command-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const calls = [],
    options = { root, dataDir: join(root, 'data'), workflowDir: join(root, 'workflow'), outputDir: join(root, 'output'), worker: {} },
    environment = { exists: async () => true, interpreter: () => 'C:/moodix/python.exe', run: async (...given) => void calls.push(given) },
    service = new GenerationService({ ...options, environment });
  const signal = new AbortController().signal;
  await service.convertModel('D:/models/camera_fp8.safetensors', 'D:/models/camera_int8.safetensors', { signal });
  assert.equal(calls.length, 1);
  const [python, args, context] = calls[0];
  assert.equal(python, 'C:/moodix/python.exe');
  assert.deepEqual(args, ['-s', '-m', 'runner.convert', 'D:/models/camera_fp8.safetensors', 'D:/models/camera_int8.safetensors', '--device', 'cpu']);
  // From the folder of the application (where `runner` is), with the environment of the engine,
  // and stopped with the download.
  assert.equal(context.cwd, root);
  assert.equal(context.signal, signal);
  assert.equal(context.env.PYTHONNOUSERSITE, '1');
  // The downloads of the service convert with it.
  assert.equal(typeof service.downloads.convert, 'function');
  await service.downloads.convert('a', 'b', {});
  assert.deepEqual(calls[1][1].slice(3, 5), ['a', 'b']);
  // Without the engine's Python, the file cannot be converted here: said, nothing is run.
  const bare = new GenerationService({ ...options, environment: { exists: async () => false } });
  await assert.rejects(bare.convertModel('a', 'b'), /moteur de génération, qui n’est pas encore installé/);
  assert.equal(calls.length, 2);
});

test('a rejected legacy configuration is retained as is, even with a tokenizer to migrate', async t => {
  const root = await mkdtemp(join(tmpdir(), 'moodix-generation-invalid-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dataDir = join(root, 'data');
  await mkdir(dataDir);
  const path = join(dataDir, 'generation.json');
  const bytes = JSON.stringify({ tokenizerPath: '', autoAllow: 'yes', modelsDir: join(root, 'other') });
  await writeFile(path, bytes);
  const service = await new GenerationService({
    root, dataDir, workflowDir: join(root, 'workflows'), outputDir: join(root, 'output'),
  }).init();
  t.after(() => service.close());
  assert.match(service.warning, /Configuration de génération illisible/);
  assert.equal(await readFile(path, 'utf8'), bytes);
});
