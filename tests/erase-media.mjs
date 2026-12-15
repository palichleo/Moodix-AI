import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { link, lstat, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { createApplication } from '../server.mjs';
import { ERASED_SAID, Gallery, TAKE_TRASH } from '../lib/gallery.mjs';
import { MediaEraser } from '../lib/erase-media.mjs';
import { History } from '../lib/history.mjs';
import { HistoryJournal } from '../lib/history-journal.mjs';
import { Resources } from '../lib/resources.mjs';
import { readOutput, takesToRead } from '../lib/output-tools.mjs';
import { takesToOutputs } from '../lib/takes.mjs';

/**
 * (0.6.871) Erased for good, a conversation or a take leaves nothing (Léo, 12/12: « Il faut pas une seule trace de ce
 * qui a été supprimé »): its media in the folder of the outputs, what the engine kept of them, the lines of the journals,
 * the references drawn from it. And never a file that is not its own: another take names it, a link, a take of ComfyUI.
 */
const PNG = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(40, 1)]);
async function folder(t) {
  const root = await mkdtemp(join(tmpdir(), 'moodix-erase-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
const gone = path => lstat(path).then(() => false, error => error.code === 'ENOENT');
const conversation = (id, words = 'Un renard secret') => ({
  id,
  messages: [
    { role: 'user', content: words },
    { role: 'assistant', content: 'Voilà.' },
  ],
});
/** A take of the engine in the folder of the outputs, with its manifest of the engine and its lines in the journal. */
async function made(dataDir, conversationId, { kind = 'image', folder: sub = 'image', ext = '.png', take, job = randomUUID() } = {}) {
  const name = `2026-12-12_10-00-00_test_${randomUUID().slice(0, 4)}`,
    filename = name + ext,
    output = join(dataDir, 'output');
  await mkdir(join(output, sub), { recursive: true });
  await writeFile(join(output, sub, filename), PNG);
  if (ext === '.glb') await writeFile(join(output, sub, name + '.png'), PNG);
  await mkdir(join(dataDir, 'output-manifests'), { recursive: true });
  await writeFile(join(dataDir, 'output-manifests', name + '.json'), JSON.stringify({ jobId: job, outputs: [], metadata: { job: { prompt: 'Un renard secret' } } }));
  await writeFile(
    join(dataDir, 'generation-journal.jsonl'),
    [
      JSON.stringify({ event: 'start', job, parameters: { prompt: 'Un renard secret' } }),
      JSON.stringify({ stage: 'decoded' }),
      JSON.stringify({ event: 'done' }),
      '',
    ].join('\n'),
    { flag: 'a' },
  );
  return {
    record: {
      id: randomUUID(),
      conversationId,
      provider: 'native',
      mediaType: kind,
      workflowId: 'test',
      workflowName: 'Test',
      prompt: 'Un renard secret',
      parameters: {},
      createdAt: new Date().toISOString(),
      outputs: [{ source: { filename, subfolder: sub, type: 'output' }, ...(take ? { take } : {}) }],
    },
    path: join(output, sub, filename),
    picture: ext === '.glb' ? join(output, sub, name + '.png') : null,
    manifest: join(dataDir, 'output-manifests', name + '.json'),
    job,
  };
}
async function server(t, dataDir) {
  const app = await createApplication({ port: 0, dataDir });
  t.after(() => app.close());
  const { token } = await (await fetch(app.url + '/api/bootstrap')).json();
  const call = async (route, body) => {
    const answer = await fetch(app.url + '/api/' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-Moodix-Tab': 'onglet-1' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: answer.status, body: await answer.json().catch(() => null) };
  };
  return { app, call, historyDir: join(dataDir, 'history') };
}

test('erased for good, a conversation takes its image, video, sound and object in 3D with it, and all the engine kept of them', async t => {
  const dataDir = await folder(t),
    { call, historyDir } = await server(t, dataDir),
    id = randomUUID(),
    gallery = new Gallery({ historyDir });
  assert.equal((await call('history/save', conversation(id))).status, 200);
  const takes = [
    await made(dataDir, id, { kind: 'image', folder: 'image', ext: '.png', take: 1 }),
    await made(dataDir, id, { kind: 'video', folder: 'video', ext: '.mp4', take: 2 }),
    await made(dataDir, id, { kind: 'audio', folder: 'son', ext: '.wav', take: 3 }),
    await made(dataDir, id, { kind: 'object', folder: 'objet', ext: '.glb', take: 4 }),
  ];
  for (const { record } of takes) await gallery.put(record, { persist: true });
  // Another take of another conversation, that stays whole.
  const other = randomUUID(),
    kept = await made(dataDir, other, { take: 5 });
  await call('history/save', conversation(other, 'Un phare'));
  await gallery.put(kept.record, { persist: true });
  // A reference of the project drawn from the video (« Première image · PRISE 2 »), and one that is not.
  const resources = new Resources(join(dataDir, 'resources')),
    drawn = await resources.add(Readable.from([PNG]), {
      name: 'Première image · PRISE 2',
      mime: 'image/png',
      length: PNG.length,
      origin: `take/${id}/${takes[1].record.id}/0/first`,
    }),
    mine = await resources.add(Readable.from([Buffer.concat([PNG, Buffer.from('autre')])]), { name: 'Photo', mime: 'image/png', length: PNG.length + 5 });
  await mkdir(join(dataDir, 'generation-cache', 'conditioning'), { recursive: true });
  await writeFile(join(dataDir, 'generation-cache', 'conditioning', 'entry'), 'x');
  assert.equal((await call('history/delete', { id, confirm: true })).status, 200);
  // In the bin, its files are all there.
  for (const { path } of takes) assert.equal(await gone(path), false);
  assert.deepEqual((await call('history/erase', { id, confirm: true })).body, { erased: true });
  for (const { path, picture, manifest } of takes) {
    assert.equal(await gone(path), true, path);
    assert.equal(await gone(manifest), true, manifest);
    if (picture) assert.equal(await gone(picture), true, picture);
  }
  // The journal of the generations keeps the lines of the other take only.
  const journal = await readFile(join(dataDir, 'generation-journal.jsonl'), 'utf8');
  for (const { job } of takes) assert.equal(journal.includes(job), false);
  assert.equal(journal.includes(kept.job), true);
  // That of the history says it was erased, never its name.
  assert.equal((await readFile(join(dataDir, 'history-journal.jsonl'), 'utf8')).includes('Un renard secret'), false);
  // The reference drawn from it goes, the other stays; the caches made from the prompts are emptied.
  const left = (await new Resources(join(dataDir, 'resources')).list()).map(item => item.id);
  assert.deepEqual(left, [mine.id]);
  assert.equal(left.includes(drawn.id), false);
  assert.equal(await gone(join(dataDir, 'generation-cache', 'conditioning')), true);
  // The other conversation and its file are untouched; nothing waits to be erased.
  assert.equal(await gone(kept.path), false);
  assert.equal(await gone(kept.manifest), false);
  assert.equal(await gone(join(dataDir, 'effacements.json')), true);
  // Its numbers are said erased for good to the model.
  assert.deepEqual(JSON.parse(await readFile(join(dataDir, 'takes.json'), 'utf8')).erased, { inbox: [1, 2, 3, 4] });
  assert.equal((await readdir(historyDir)).includes(id), false);
  // Not a trace, wherever it is: no file of the data names the conversation, its takes, their files or their jobs any
  // more, in its name or in what it holds. One line alone says a conversation was erased, by its identifier.
  const needles = [id, ...takes.flatMap(({ record, job }) => [record.id, job, record.outputs[0].source.filename.replace(/\.[^.]+$/, '')])],
    traces = [];
  for (const entry of await readdir(dataDir, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    for (const needle of needles) if (path.includes(needle)) traces.push(`${needle} in the name of ${path}`);
    if (!entry.isFile() || (await stat(path)).size > 4e6) continue;
    const text = await readFile(path, 'latin1');
    for (const needle of needles) if (text.includes(needle)) traces.push(`${needle} in ${path}`);
  }
  const said = join(dataDir, 'history-journal.jsonl');
  assert.deepEqual(
    traces.filter(trace => trace !== `${id} in ${said}`),
    [],
  );
  assert.equal((await readFile(said, 'utf8')).split('\n').filter(line => line.includes(id)).length, 1);
});

test('a file another take names, a file with two names, one behind a link and a take of ComfyUI are never erased', async t => {
  const dataDir = await folder(t),
    { call, historyDir } = await server(t, dataDir),
    id = randomUUID(),
    other = randomUUID(),
    gallery = new Gallery({ historyDir });
  await call('history/save', conversation(id));
  await call('history/save', conversation(other));
  const shared = await made(dataDir, id),
    twice = await made(dataDir, id),
    comfy = await made(dataDir, id);
  await gallery.put(shared.record, { persist: true });
  // The same file named by a take of another conversation (an earlier version, a copy by hand).
  await gallery.put({ ...shared.record, id: randomUUID(), conversationId: other }, { persist: true });
  await gallery.put(twice.record, { persist: true });
  await link(twice.path, twice.path + '.copie.png');
  const { provider, ...rest } = comfy.record;
  await gallery.put({ ...rest, comfyUrl: 'http://127.0.0.1:8188' }, { persist: true });
  // A folder of a kind that is a link to elsewhere (a junction on Windows).
  const outside = join(dataDir, 'ailleurs');
  await mkdir(outside);
  await writeFile(join(outside, 'loin.mp4'), PNG);
  let linked = true;
  try {
    await symlink(outside, join(dataDir, 'output', 'video'), 'junction');
  } catch {
    linked = false;
  }
  if (linked)
    await gallery.put(
      { ...rest, id: randomUUID(), provider: 'native', outputs: [{ source: { filename: 'loin.mp4', subfolder: 'video', type: 'output' } }] },
      { persist: true },
    );
  await call('history/delete', { id, confirm: true });
  assert.deepEqual((await call('history/erase', { id, confirm: true })).body, { erased: true });
  assert.equal(await gone(shared.path), false, 'named by another take');
  assert.equal(await gone(twice.path), false, 'two names');
  assert.equal(await gone(comfy.path), false, 'ComfyUI');
  if (linked) assert.equal(await gone(join(outside, 'loin.mp4')), false, 'behind a link');
  // Nothing of them is tried again: they are never to be erased.
  assert.equal(await gone(join(dataDir, 'effacements.json')), true);
});

test('a file Windows holds is erased at the next pass, checked again then', async t => {
  const root = await folder(t),
    outputDir = join(root, 'output'),
    dataDir = join(root, 'data');
  await mkdir(join(outputDir, 'video'), { recursive: true });
  await mkdir(dataDir, { recursive: true });
  const path = join(outputDir, 'video', 'tenu.mp4');
  await writeFile(path, PNG);
  let held = true;
  const eraser = new MediaEraser({
    outputDir,
    dataDir,
    retries: 2,
    log: () => {},
    cited: async () => ({ keys: new Set(), texts: [], doubt: false }),
    unlinkFile: async target => {
      if (held) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
      const { unlink } = await import('node:fs/promises');
      return unlink(target);
    },
  });
  await eraser.forget([{ filename: 'tenu.mp4', subfolder: 'video' }]);
  assert.deepEqual((await eraser.drain()).waiting, [{ subfolder: 'video', filename: 'tenu.mp4' }]);
  assert.equal(await gone(path), false);
  assert.deepEqual(JSON.parse(await readFile(join(dataDir, 'effacements.json'), 'utf8')).files, [{ subfolder: 'video', filename: 'tenu.mp4' }]);
  held = false;
  assert.equal((await eraser.drain()).erased.length, 1);
  assert.equal(await gone(path), true);
  assert.equal(await gone(join(dataDir, 'effacements.json')), true);
  // In doubt (a folder of the history that cannot be read), nothing goes.
  await writeFile(path, PNG);
  const doubting = new MediaEraser({ outputDir, dataDir, log: () => {}, cited: async () => ({ keys: new Set(), texts: [], doubt: true }) });
  await doubting.forget([{ filename: 'tenu.mp4', subfolder: 'video' }]);
  assert.equal((await doubting.drain()).waiting.length, 1);
  assert.equal(await gone(path), false);
});

test('what waited 30 days in the bin goes at the launch with its media', async t => {
  const dataDir = await folder(t),
    historyDir = join(dataDir, 'history'),
    history = new History(historyDir, { journal: new HistoryJournal(join(dataDir, 'history-journal.jsonl')) }),
    gallery = new Gallery({ historyDir }),
    old = randomUUID(),
    recent = randomUUID(),
    oldTake = await made(dataDir, old),
    recentTake = await made(dataDir, recent);
  for (const [id, take] of [[old, oldTake], [recent, recentTake]]) {
    await history.save(conversation(id));
    await gallery.put(take.record, { persist: true });
    await history.remove(id);
  }
  const note = join(historyDir, '.corbeille', old, 'corbeille.json');
  const about = JSON.parse(await readFile(note, 'utf8'));
  await writeFile(note, JSON.stringify({ ...about, deletedAt: new Date(Date.now() - 31 * 24 * 3600 * 1000).toISOString() }));
  const app = await createApplication({ port: 0, dataDir, historyDir });
  t.after(() => app.close());
  assert.deepEqual(await readdir(join(historyDir, '.corbeille')), [recent]);
  assert.equal(await gone(oldTake.path), true);
  assert.equal(await gone(oldTake.manifest), true);
  assert.equal(await gone(recentTake.path), false);
});

test('a take deleted alone goes to the bin under its number, comes back where it was, or goes for good with its file', async t => {
  const dataDir = await folder(t),
    { call, historyDir } = await server(t, dataDir),
    id = randomUUID(),
    gallery = new Gallery({ historyDir });
  await call('history/save', conversation(id, 'Un phare'));
  const first = await made(dataDir, id, { take: 7 }),
    second = await made(dataDir, id, { take: 8 });
  await gallery.put(first.record, { persist: true });
  await gallery.put(second.record, { persist: true });
  assert.deepEqual((await call('studio/delete', { conversationId: id, id: first.record.id })).body, { removed: first.record.id, binned: true });
  // Out of the takes of its conversation, in the bin, its file still there.
  assert.deepEqual((await call(`gallery/${id}?images=0`)).body.runs.map(run => run.id), [second.record.id]);
  let [binned] = (await call('history/trash')).body.takes;
  assert.deepEqual(
    { conversationId: binned.conversationId, from: binned.from, takes: binned.takes, mediaType: binned.mediaType },
    { conversationId: id, from: 'Un phare', takes: [7], mediaType: 'image' },
  );
  assert.equal(await gone(first.path), false);
  // « Restaurer »: back in its run, with its number.
  assert.equal((await call('takes/restore', { conversationId: id, id: binned.id })).status, 200);
  const runs = (await call(`gallery/${id}?images=0`)).body.runs;
  assert.deepEqual(runs.map(run => run.outputs[0].take).sort(), [7, 8]);
  assert.deepEqual((await call('history/trash')).body.takes, []);
  // Deleted again, then erased for good: its file and its manifest go, the other take stays.
  await call('studio/delete', { conversationId: id, id: first.record.id });
  [binned] = (await call('history/trash')).body.takes;
  assert.equal((await call('takes/erase', { conversationId: id, id: binned.id })).status, 400);
  assert.deepEqual((await call('takes/erase', { conversationId: id, id: binned.id, confirm: true })).body, { erased: true });
  assert.equal(await gone(first.path), true);
  assert.equal(await gone(first.manifest), true);
  assert.equal(await gone(second.path), false);
  assert.deepEqual((await call('history/trash')).body.takes, []);
  // Its card in the Chat says it in words.
  const card = await call(`gallery/${id}/${first.record.id}`);
  assert.equal(card.status, 404);
  assert.equal(card.body.error, ERASED_SAID);
});

test('a conversation takes its takes of the bin with it, gives them back still in the bin, and erases them with it', async t => {
  const dataDir = await folder(t),
    { call, historyDir } = await server(t, dataDir),
    id = randomUUID(),
    gallery = new Gallery({ historyDir });
  await call('history/save', conversation(id));
  const take = await made(dataDir, id, { take: 3 });
  await gallery.put(take.record, { persist: true });
  await call('studio/delete', { conversationId: id, id: take.record.id });
  assert.equal((await call('history/trash')).body.takes.length, 1);
  // To the bin: its take of the bin goes in it, no longer listed apart.
  await call('history/delete', { id, confirm: true });
  assert.equal((await call('history/trash')).body.takes.length, 0);
  assert.equal((await readdir(join(historyDir, '.corbeille', id, TAKE_TRASH))).length, 1);
  // Given back: its take stays in the bin of the takes.
  await call('history/restore', { id });
  assert.equal((await call('history/trash')).body.takes.length, 1);
  assert.equal((await call(`gallery/${id}?images=0`)).body.runs.length, 0);
  // Erased for good: the file of its take of the bin goes with it.
  await call('history/delete', { id, confirm: true });
  await call('history/erase', { id, confirm: true });
  assert.equal(await gone(take.path), true);
  assert.equal(await gone(take.manifest), true);
});

test('the model still reads and makes from a take of the bin; erased for good, it is told so in words', async t => {
  const dataDir = await folder(t),
    historyDir = join(dataDir, 'history'),
    gallery = new Gallery({ historyDir }),
    id = randomUUID(),
    take = await made(dataDir, id, { take: 12 });
  await gallery.put(take.record, { persist: true });
  const entry = await gallery.trashTake(id, take.record.id, undefined, { project: 'inbox' });
  // Out of its conversation…
  assert.equal((await gallery.list(id, { includeImages: false })).runs.length, 0);
  // …but what the model names of it is still found, and said in the bin.
  const found = await gallery.get(id, take.record.id, { includeImages: false, trashed: true });
  assert.equal(found.outputs[0].trashed, true);
  assert.equal(found.outputs[0].source.filename, take.record.outputs[0].source.filename);
  assert.equal((await readOutput(gallery, id, { run_id: take.record.id }, { includeImages: false })).metadata.in_bin, true);
  const runs = (await gallery.list(id, { includeImages: false, trashed: true })).runs;
  assert.deepEqual(takesToRead({ takes: [12] }, runs).map(item => item.runId), [take.record.id]);
  // Erased for good: the same requests say so.
  await gallery.dropTake(id, entry.id);
  await assert.rejects(gallery.get(id, take.record.id, { includeImages: false, trashed: true }), { message: ERASED_SAID });
  await assert.rejects(readOutput(gallery, id, { run_id: take.record.id }), { message: ERASED_SAID });
  assert.throws(() => takesToRead({ takes: [12] }, [], { erased: new Set([12]) }), { message: 'La prise 12 a été supprimée définitivement.' });
  await assert.rejects(
    takesToOutputs(JSON.stringify({ start_image: { take: 12 } }), async () => [], id, async () => new Set([12])),
    { message: 'La prise 12 a été supprimée définitivement.' },
  );
  await assert.rejects(takesToOutputs(JSON.stringify({ start_image: { take: 13 } }), async () => [], id), {
    message: 'La prise 13 n’existe pas dans ce projet.',
  });
  // And its file stays until then: nothing here erases it.
  assert.ok((await stat(take.path)).isFile());
});

test('two lines of the bin erased one click after the other: the second waits its turn, neither is refused', async t => {
  const dataDir = await folder(t),
    { call, historyDir } = await server(t, dataDir),
    gallery = new Gallery({ historyDir }),
    ids = [randomUUID(), randomUUID(), randomUUID()],
    takes = [];
  for (const [index, id] of ids.entries()) {
    assert.equal((await call('history/save', conversation(id, 'Conversation ' + index))).status, 200);
    takes.push(await made(dataDir, id, { take: index + 1 }));
    await gallery.put(takes.at(-1).record, { persist: true });
    assert.equal((await call('history/delete', { id, confirm: true })).status, 200);
  }
  // Asked together, as two clicks in a row are: each answered in its turn.
  // The bin listed meanwhile (the page lists it again after each click) never fails on a folder that goes.
  const lists = Promise.all(Array.from({ length: 30 }, () => call('history/trash')));
  const answers = await Promise.all(ids.map(id => call('history/erase', { id, confirm: true })));
  assert.deepEqual([...new Set((await lists).map(list => list.status))], [200]);
  assert.deepEqual(
    answers.map(answer => [answer.status, answer.body]),
    ids.map(() => [200, { erased: true }]),
  );
  for (const { path } of takes) assert.equal(await gone(path), true, path);
  assert.deepEqual((await call('history/trash')).body.conversations, []);
});
