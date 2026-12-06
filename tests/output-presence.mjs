import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { outputPresence } from '../lib/output-presence.mjs';
import { createApplication } from '../server.mjs';
import { Gallery } from '../lib/gallery.mjs';
import { DELETED, setupGenerationUI } from '../public/generation-ui.mjs';

const take = (filename, subfolder = '', more = {}) => ({
  provider: 'native',
  outputs: [{ source: { filename, subfolder, type: 'output' } }],
  ...more,
});

test('(0.6.583) a take whose file was deleted by hand is gone; in doubt it is not', async () => {
  const root = await mkdtemp(join(tmpdir(), 'moodix-presence-'));
  try {
    const output = join(root, 'output');
    // The folder of the outputs not there (moved, a disk unplugged): nothing is gone.
    assert.equal((await outputPresence(output)).gone(take('a.png')), false);
    await mkdir(join(output, 'objet'), { recursive: true });
    await writeFile(join(output, 'a.png'), 'x');
    await writeFile(join(output, 'objet', 'chaise.glb'), 'x');
    const read = await outputPresence(output);
    assert.equal(read.gone(take('a.png')), false, 'there');
    assert.equal(read.gone(take('b.png')), true, 'deleted from the folder of the outputs');
    assert.equal(read.gone(take('chaise.glb', 'objet')), false);
    assert.equal(read.gone(take('table.glb', 'objet')), true, 'an object deleted by hand');
    // The folder of a kind deleted itself, in a folder of the outputs that is there: its takes are gone.
    assert.equal(read.gone(take('clip.mp4', 'video')), true);
    if (process.platform !== 'linux') assert.equal(read.gone(take('A.PNG')), false, 'its name in another case');
    const batch = { provider: 'native', outputs: [take('a.png').outputs[0], take('b.png').outputs[0]] };
    assert.equal(read.gone(batch), false);
    assert.equal(read.gone(batch, 1), true);
    assert.equal(read.gone({ ...take('b.png'), provider: undefined, comfyUrl: 'http://127.0.0.1:8188' }), false);
    assert.equal(read.gone({ provider: 'native', outputs: [] }), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('(0.6.583) deleted by hand: out of the Sortie, the Bibliothèque, the Archives; said in the Chat', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'moodix-presence-app-')),
    historyDir = join(folder, 'history'),
    output = join(folder, 'output');
  let app;
  try {
    app = await createApplication({ port: 0, dataDir: folder, historyDir });
    const token = (await (await fetch(`${app.url}/api/bootstrap`)).json()).token;
    const call = (route, body) =>
      fetch(`${app.url}/api/${route}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    assert.equal((await call('preferences', { saveHistory: true })).status, 200);
    const talk = randomUUID();
    assert.equal(
      (await call('history/save', { id: talk, messages: [{ role: 'user', content: 'Des objets' }] })).status,
      200,
    );
    const gallery = new Gallery({ historyDir }),
      made = {};
    for (const [name, mediaType, filename, subfolder, at] of [
      ['image', 'image', 'photo.png', 'image', '2026-12-01T10:00:00.000Z'],
      ['kept', 'object', 'chaise.glb', 'objet', '2026-12-01T11:00:00.000Z'],
      ['deleted', 'object', 'table.glb', 'objet', '2026-12-01T12:00:00.000Z'],
    ]) {
      made[name] = randomUUID();
      await gallery.put(
        {
          id: made[name],
          conversationId: talk,
          provider: 'native',
          mediaType,
          workflowId: 'basic',
          workflowName: 'Basic',
          prompt: 'Prompt ' + name,
          parameters: {},
          createdAt: at,
          outputs: [{ source: { filename, subfolder, type: 'output' } }],
        },
        { persist: true },
      );
    }
    await mkdir(join(output, 'image'), { recursive: true });
    await mkdir(join(output, 'objet'), { recursive: true });
    await writeFile(join(output, 'image', 'photo.png'), 'x');
    await writeFile(join(output, 'objet', 'chaise.glb'), 'x');
    await writeFile(join(output, 'objet', 'chaise.png'), 'x');
    const ids = runs => runs.map(run => run.id);
    const sortie = async () => (await (await call('project-gallery/inbox?images=0')).json()).runs;
    const library = async () => (await (await call('library?images=0')).json()).runs;
    assert.deepEqual(ids(await sortie()), [made.kept, made.image], 'the Sortie of the Studio (and the Bobine)');
    assert.deepEqual(ids(await library()), [made.kept, made.image], 'the Bibliothèque and the Archives');
    // The Chat reads them all, the one deleted said `gone`: a conversation is never deleted with its takes.
    const listed = (await (await call(`gallery/${talk}?images=0`)).json()).runs;
    assert.deepEqual(
      listed.map(run => [run.id, run.gone === true]),
      [
        [made.deleted, true],
        [made.kept, false],
        [made.image, false],
      ],
    );
    assert.equal((await (await call(`gallery/${talk}/${made.deleted}`)).json()).gone, true);
    assert.equal((await (await call(`gallery/${talk}/${made.kept}`)).json()).gone, undefined);
    // Its record is untouched: its file back, the take is back.
    await writeFile(join(output, 'objet', 'table.glb'), 'x');
    assert.deepEqual(ids(await sortie()), [made.deleted, made.kept, made.image]);
    // The folder of the outputs moved away (or its disk unplugged): nothing is hidden.
    await rename(output, join(folder, 'ailleurs'));
    await rm(join(folder, 'ailleurs', 'objet', 'table.glb'));
    assert.deepEqual(ids(await sortie()), [made.deleted, made.kept, made.image]);
    assert.deepEqual(ids(await library()), [made.deleted, made.kept, made.image]);
    await rename(join(folder, 'ailleurs'), output);
    const batch = {
      ...(await gallery.get(talk, made.image)),
      id: randomUUID(),
      outputs: ['first.png', 'photo.png', 'third.png'].map((name, index) => ({
        ...take(name, 'image').outputs[0], take: index + 10,
      })),
    };
    await gallery.put(batch, { persist: true });
    const archivedBatch = async () => (await library()).find(run => run.id === batch.id);
    const remaining = await archivedBatch();
    assert.ok(remaining, 'when the first file is absent the batch still contains the second take');
    assert.deepEqual(remaining.outputs.map(item => [item.take, !!item.gone]), [[10, true], [11, false], [12, true]]);
    assert.match(remaining.outputs[1].originalUrl, /\/1\?key=/);
    const chatBatch = async () => (await (await call(`gallery/${talk}/${batch.id}`)).json());
    assert.equal((await chatBatch()).gone, undefined);
    assert.deepEqual((await chatBatch()).outputs.map(item => !!item.gone), [true, false, true]);
    await writeFile(join(output, 'image', 'first.png'), 'x');
    assert.deepEqual((await archivedBatch()).outputs.map(item => !!item.gone), [false, false, true]);
    await rm(join(output, 'image', 'photo.png'));
    assert.deepEqual((await archivedBatch()).outputs.map(item => !!item.gone), [false, true, true]);
    await rm(join(output, 'image', 'first.png'));
    assert.equal(await archivedBatch(), undefined);
    assert.equal((await chatBatch()).gone, true);
  } finally {
    await app?.close();
    await rm(folder, { recursive: true, force: true });
  }
});

class Element {
  constructor(tag = '', cls = '', text = '') {
    const classes = new Set(cls.split(' '));
    Object.assign(this, {
      tag,
      textContent: text,
      children: [],
      style: { setProperty() {}, removeProperty() {} },
      attributes: {},
      classList: {
        add: (...names) => names.forEach(name => classes.add(name)),
        remove: (...names) => names.forEach(name => classes.delete(name)),
        toggle: (name, value) => (value ? classes.add(name) : classes.delete(name)),
        contains: name => classes.has(name),
      },
    });
  }
  append(...items) {
    this.children.push(...items);
  }
  prepend(...items) {
    this.children.unshift(...items);
  }
  replaceChildren(...items) {
    this.children = items;
  }
  remove() {}
  setAttribute(key, value) {
    this.attributes[key] = value;
  }
  removeAttribute(key) {
    delete this.attributes[key];
  }
}
const texts = item => [
  item.textContent,
  ...(item.children ?? []).flatMap(child => (child instanceof Element ? texts(child) : [])),
];

test('(0.6.583) in a message of the Chat, a take whose file was deleted says so: no broken picture', async () => {
  const container = new Element(),
    requests = [];
  const ui = setupGenerationUI({
    node: (...args) => new Element(...args),
    openOutput() {},
    api: async route => {
      requests.push(route);
      return Response.json({
        id: 'run',
        conversationId: 'conversation',
        provider: 'native',
        mediaType: 'object',
        workflowName: 'TRELLIS.2',
        prompt: 'Une table',
        parameters: {},
        gone: true,
        outputs: [{ source: { filename: 'table.glb', subfolder: 'objet' }, originalUrl: '/media/generated/x' }],
      });
    },
  });
  ui.restore(container, 'conversation', 'run');
  await new Promise(setImmediate);
  assert.deepEqual(requests, ['gallery/conversation/run'], 'its file is never asked for');
  assert.ok(texts(container).includes(DELETED));
  ui.clear();
});

test('a restored Chat batch shows only the outputs still present, with their original indices', async () => {
  const container = new Element();
  const ui = setupGenerationUI({
    node: (...args) => new Element(...args),
    openOutput() {},
    api: async () => Response.json({
      id: 'run', conversationId: 'conversation', provider: 'native', workflowName: 'Batch', parameters: {},
      outputs: [
        { gone: true },
        { take: 123, originalUrl: '/media/generated/kept' },
        { removed: true },
      ],
    }),
  });
  const card = ui.restore(container, 'conversation', 'run');
  await card.load('conversation', 'run');
  assert.equal(card.finished, true);
  assert.equal(container.children.length, 1);
  assert.ok(texts(container).some(text => /123/.test(text)));
  ui.clear();
});
