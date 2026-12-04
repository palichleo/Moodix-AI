// (0.6.598) The index of the takes and the summaries of the history kept in memory (lib/gallery.mjs, lib/history.mjs):
// the Archives, the Sortie of the Studio and the takes named by the model give what a reading of the whole disk gives,
// after every kind of write. The originals kept for good by the browser, the colours of the thumbnails.
import test from 'node:test';
import assert from 'node:assert/strict';
import { link, mkdir, mkdtemp, readFile, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { createApplication } from '../server.mjs';
import { Gallery } from '../lib/gallery.mjs';
import { History } from '../lib/history.mjs';
import { Thumbnails, thumbnailColors } from '../lib/thumbnails.mjs';
import { STUDIO_ID } from '../lib/studio.mjs';
import { outputPresence } from '../lib/output-presence.mjs';

const png = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
    '1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082',
  'hex',
);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
let minute = 0;

/** A folder of data for one test: the applications started in it closed first (they write), then it goes. */
async function scratch(t, prefix) {
  const dataDir = await mkdtemp(join(tmpdir(), prefix)),
    apps = [];
  t.after(async () => {
    for (const app of apps) await app.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  return { dataDir, historyDir: join(dataDir, 'history'), apps };
}
/** The application on `dataDir`, its key, and `call`: a request whose answer must be a success. */
async function started(dataDir, apps) {
  const app = await createApplication({ port: 0, dataDir });
  apps.push(app);
  const { token } = await (await fetch(app.url + '/api/bootstrap?brief=1')).json(),
    headers = { Authorization: 'Bearer ' + token };
  const call = async (route, body) => {
    const response = await fetch(app.url + '/api/' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const said = await response.json();
    assert.ok(response.ok, `${route} : ${response.status} ${JSON.stringify(said)}`);
    return said;
  };
  return { app, call, headers };
}
/** A take of the engine with `files` outputs, their files written in the folder of the outputs of `dataDir`. */
async function made(dataDir, conversationId, { files = 1, take = 1 } = {}) {
  const id = randomUUID();
  await mkdir(join(dataDir, 'output', 'image'), { recursive: true });
  const outputs = [];
  for (let at = 0; at < files; at++) {
    const filename = `${id}-${at}.png`;
    await writeFile(join(dataDir, 'output', 'image', filename), png);
    outputs.push({ source: { filename, subfolder: 'image', type: 'output' }, take: take + at, width: 8, height: 8 });
  }
  return {
    id,
    conversationId,
    provider: 'native',
    mediaType: 'image',
    workflowId: 'essai',
    workflowName: 'Essai',
    prompt: 'Une prise ' + id.slice(0, 8),
    parameters: { seed: minute, steps: 4 },
    createdAt: new Date(Date.UTC(2026, 10, 20, 8) + ++minute * 60000).toISOString(),
    outputs,
  };
}
/** What the page is given, without what galleryView adds (signed addresses, colours) nor the bobines that use it. */
const stripped = runs =>
  runs.map(({ montages, ...run }) => ({
    ...run,
    outputs: run.outputs.map(({ originalUrl, thumbUrl, pictureUrl, filmUrl, colors, montages, ...output }) => output),
  }));
/**
 * The Archives and the Sortie of each project as their routes made them before the index (0.6.597): every
 * conversation.json and every manifest read again from the disk, by objects of their own; `memory`, the takes the
 * server keeps for this session only.
 */
async function reread(historyDir, { saveHistory = true, memory = [] } = {}) {
  const history = new History(historyDir),
    gallery = new Gallery({ historyDir });
  for (const record of memory) await gallery.put(record, { persist: false });
  const conversations = saveHistory ? (await history.list()).conversations : [],
    places = new Map(),
    unsaved = new Set();
  for (const item of conversations) places.set(item.id, item.projectId || 'inbox');
  if (saveHistory)
    for (const id of await gallery.conversations())
      if (!places.has(id) && id !== STUDIO_ID) {
        places.set(id, 'inbox');
        unsaved.add(id);
      }
  places.set(STUDIO_ID, 'inbox');
  const runs = [];
  for (const [id, project] of places)
    try {
      for (const run of (await gallery.list(id, { includeImages: false })).runs)
        runs.push({
          ...run,
          projectId: project,
          ...(id === STUDIO_ID ? { legacy: true } : {}),
          ...(unsaved.has(id) ? { unsaved: true } : {}),
        });
    } catch {}
  runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  // Without the takes whose file is gone, their removed outputs said `gone` (server.mjs, shown).
  const read = await outputPresence(join(historyDir, '..', 'output')),
    shown = list =>
      list
        .map(run => ({
          ...run,
          outputs: run.outputs.map((output, at) => (read.gone(run, at) ? { ...output, gone: true } : output)),
        }))
        .filter(run => run.outputs.some(output => !output.gone));
  const projects = new Map();
  for (const project of new Set(['inbox', ...places.values()])) {
    const listed = [];
    for (const item of conversations)
      if ((item.projectId || 'inbox') === project)
        listed.push(...(await gallery.list(item.id, { includeImages: false })).runs);
    listed.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    // Those whose first output is gone apart (`partialRuns`).
    projects.set(project, {
      runs: shown(listed).filter(run => !run.outputs[0].gone),
      partialRuns: shown(listed).filter(run => run.outputs[0].gone),
    });
  }
  return { runs: shown(runs), projects };
}

test('(0.6.598) the Archives and the Sortie from the index: a reading of the whole disk, after each write', async t => {
  const { dataDir, historyDir, apps } = await scratch(t, 'moodix-index-');
  const said = text => [{ role: 'user', content: text }];
  // Before the launch: two saved conversations, one never saved (takes only), a take of the Studio of before, and a
  // take kept for this session only (the copy an update keeps, put back at the launch).
  const [saved, orphan, moved, open] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const before = new History(historyDir),
    seeded = new Gallery({ historyDir });
  await before.save({ id: saved, messages: said('Une plage') });
  await before.save({ id: moved, messages: said('Un phare') });
  const series = await made(dataDir, saved, { files: 3, take: 1 }),
    lone = await made(dataDir, orphan, { take: 5 });
  for (const record of [series, await made(dataDir, saved, { take: 4 }), lone])
    await seeded.put(record, { persist: true });
  await seeded.put(await made(dataDir, moved, { take: 6 }), { persist: true });
  await seeded.put(await made(dataDir, STUDIO_ID, { take: 7 }), { persist: true });
  const session = await made(dataDir, open, { take: 8 });
  await writeFile(
    join(dataDir, 'update-session.json'),
    JSON.stringify({ conversationId: null, prompt: '', title: '', messages: [], images: [], gallery: [session] }),
  );
  let memory = [session];

  const { call } = await started(dataDir, apps);
  const same = async (step, { saveHistory = true } = {}) => {
    const expected = await reread(historyDir, { saveHistory, memory });
    assert.deepEqual(stripped((await call('library?images=0')).runs), expected.runs, step);
    for (const [project, { runs, partialRuns }] of expected.projects) {
      const given = await call(`project-gallery/${project}?images=0`);
      assert.deepEqual(stripped(given.runs), runs, `${step} (${project})`);
      assert.deepEqual(stripped(given.partialRuns ?? []), partialRuns, `${step} (${project}, partialRuns)`);
    }
    return expected.runs;
  };
  const first = await same('au lancement');
  assert.equal(first.length, 6);
  assert.deepEqual(
    [lone, session].map(take => first.find(run => run.id === take.id).unsaved),
    [true, true],
    'a conversation never saved and a take of this session are in the Archives',
  );
  const voyage = (await call('projects/save', { name: 'Voyage' })).project;

  // A take written by another Gallery of the same folder (a test, the export of a bobine): the bus of the index.
  await new Gallery({ historyDir }).put(await made(dataDir, saved, { take: 9 }), { persist: true });
  await same('une prise écrite par un autre objet');
  // A take written by another process (the verification of the interface): its folder found by the next listing.
  const foreign = await made(dataDir, moved, { take: 10 }),
    folder = join(historyDir, moved, 'generated', foreign.id);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'manifest.json'), JSON.stringify({ version: 1, ...foreign }));
  await same('une prise écrite par un autre processus');
  // A take written again by the server (its analysis), an output of a series removed, then a whole take.
  await call('gallery/review', { conversationId: saved, id: series.id, text: 'Belle série', status: 'reviewed' });
  assert.equal((await same('une prise réécrite')).find(run => run.id === series.id).analysis.text, 'Belle série');
  await call('studio/delete', { conversationId: saved, id: series.id, outputIndex: 1 });
  const partial = (await same('une sortie retirée')).find(run => run.id === series.id);
  assert.deepEqual(partial.outputs[1], { removed: true, gone: true });
  await call('studio/delete', { conversationId: orphan, id: lone.id });
  await same('une prise retirée');
  // The take of this session written on the disk: its conversation is still never saved.
  await call('gallery/persist', { conversationId: open });
  memory = [];
  await same('une prise de la session enregistrée');
  // A conversation saved for the first time, renamed, moved to another project (its takes numbered again there).
  await call('history/save', { id: open, messages: said('Une forêt') });
  await same('une conversation enregistrée');
  await call('history/rename', { id: saved, title: 'La plage' });
  await same('une conversation renommée');
  await call('projects/move', { id: saved, projectId: voyage.id });
  const away = await same('une conversation déplacée');
  assert.ok(away.filter(run => run.conversationId === saved).every(run => run.projectId === voyage.id));
  // A conversation saved by another History of the same folder, in another project: its file says it.
  const other = new History(historyDir);
  await other.save({ ...(await other.read(moved)), projectId: voyage.id }, { keepRevision: true });
  await same('une conversation écrite par un autre objet');
  // To the bin and back, then its project deleted (its conversations back in « Sans projet », numbered again).
  await call('history/delete', { id: moved, confirm: true });
  assert.equal((await same('une conversation à la corbeille')).some(run => run.conversationId === moved), false);
  await call('history/restore', { id: moved });
  await same('une conversation rendue');
  await call('projects/delete', { id: voyage.id, confirm: true });
  await same('un projet supprimé');
  // A folder moved out of the history by hand, then put back.
  await rename(join(historyDir, open), join(dataDir, 'de-cote'));
  assert.equal((await same('un dossier sorti à la main')).some(run => run.conversationId === open), false);
  await rename(join(dataDir, 'de-cote'), join(historyDir, open));
  await same('un dossier remis à la main');
  // Without the history: the takes of before alone (no conversation is open).
  await call('preferences', { saveHistory: false });
  await same('sans l’historique', { saveHistory: false });
  await call('preferences', { saveHistory: true });
  // Every conversation to the bin, then one erased for good.
  await call('history/clear', { confirm: true });
  assert.equal((await same('l’historique supprimé')).some(run => run.conversationId === saved), false);
  await call('history/erase', { id: saved, confirm: true });
  await same('une conversation effacée de la corbeille');
});

test('(0.6.598) lists(): what list() gives, from the index, with what another object of the folder writes', async t => {
  const { dataDir, historyDir } = await scratch(t, 'moodix-lists-');
  const [first, second, absent] = [randomUUID(), randomUUID(), randomUUID()],
    writer = new Gallery({ historyDir }),
    indexed = new Gallery({ historyDir });
  const one = await made(dataDir, first, { files: 2 });
  await writer.put(one, { persist: true });
  await writer.put(await made(dataDir, second), { persist: true });
  await indexed.index();
  const both = async () => {
    const { lists, conversations } = await indexed.lists([first, absent, 'pas-un-identifiant'], { all: true });
    assert.deepEqual(conversations, [first, second].sort());
    for (const id of [first, second])
      assert.deepEqual(lists.get(id), (await new Gallery({ historyDir }).list(id)).runs);
    assert.deepEqual(lists.get(absent), []);
    assert.equal(lists.has('pas-un-identifiant'), false);
    return lists;
  };
  // Its records are shared, frozen: a listing that changed one would change the next ones.
  const [listed] = (await both()).get(first);
  assert.throws(() => {
    listed.outputs[0].source.filename = 'autre.png';
  }, TypeError);
  assert.throws(() => {
    listed.parameters.seed = 99;
  }, TypeError);
  // Written by another object: numbers given again, an output removed, a take removed.
  await writer.setTakes(first, one.id, [40, 41]);
  assert.deepEqual((await both()).get(first)[0].outputs.map(output => output.take), [40, 41]);
  await writer.remove(first, one.id, 0);
  await both();
  await writer.remove(second, (await writer.list(second)).runs[0].id);
  await both();
  // A take of this session only, as list() gives it.
  const kept = await made(dataDir, second);
  await indexed.put(kept, { persist: false });
  assert.deepEqual((await indexed.lists([second])).lists.get(second).map(run => run.id), [kept.id]);
  // A folder of takes that is no folder: that conversation is listed nowhere, as list() refuses it.
  const broken = randomUUID();
  await mkdir(join(historyDir, broken), { recursive: true });
  await writeFile(join(historyDir, broken, 'generated'), 'pas un dossier');
  await assert.rejects(new Gallery({ historyDir }).list(broken));
  const { lists, conversations } = await indexed.lists([broken], { all: true });
  assert.deepEqual([lists.has(broken), conversations.includes(broken)], [false, false]);
});

test('(0.6.598) a listing checks each take as get() does: no link for a folder, one name for a manifest', async t => {
  const { dataDir, historyDir } = await scratch(t, 'moodix-listing-');
  const [conversationId, elsewhere] = [randomUUID(), randomUUID()],
    writer = new Gallery({ historyDir });
  const [good, linked, twice, away] = [
    await made(dataDir, conversationId),
    await made(dataDir, conversationId),
    await made(dataDir, conversationId),
    await made(dataDir, elsewhere),
  ];
  for (const record of [good, linked, twice, away]) await writer.put(record, { persist: true });
  const generated = id => join(historyDir, id, 'generated');
  // The folder of a take, a link to a folder outside the history; a manifest with a second name outside it.
  await rename(join(generated(conversationId), linked.id), join(dataDir, 'prise-ailleurs'));
  await symlink(join(dataDir, 'prise-ailleurs'), join(generated(conversationId), linked.id), 'junction');
  await link(join(generated(conversationId), twice.id, 'manifest.json'), join(dataDir, 'manifest-bis.json'));
  const plain = await new Gallery({ historyDir }).list(conversationId);
  assert.deepEqual([plain.runs.map(run => run.id), plain.skipped], [[good.id], 2]);
  const indexed = new Gallery({ historyDir });
  const first = await indexed.lists([conversationId, elsewhere], { all: true });
  assert.deepEqual(first.lists.get(conversationId).map(run => run.id), [good.id]);
  assert.deepEqual(first.lists.get(elsewhere).map(run => run.id), [away.id]);
  // The folder of the takes of a conversation read already, now a link holding a take not read yet: refused whole,
  // as list() refuses it.
  await rename(generated(elsewhere), join(dataDir, 'prises-ailleurs'));
  await mkdir(join(dataDir, 'prises-ailleurs', randomUUID()));
  await symlink(join(dataDir, 'prises-ailleurs'), generated(elsewhere), 'junction');
  await assert.rejects(new Gallery({ historyDir }).list(elsewhere), { status: 400 });
  const { lists, conversations } = await indexed.lists([elsewhere], { all: true });
  assert.deepEqual([lists.has(elsewhere), conversations.includes(elsewhere)], [false, false]);
});

test('(0.6.598) summaries(): what list() gives; a file written by another object read again by its stamp', async t => {
  const { historyDir: directory } = await scratch(t, 'moodix-summaries-');
  const kept = new History(directory),
    other = new History(directory),
    ids = [randomUUID(), randomUUID(), randomUUID()];
  for (const [at, id] of ids.entries())
    await other.save({ id, messages: [{ role: 'user', content: 'Conversation ' + at }] });
  const same = async () => {
    const summaries = await kept.summaries();
    assert.deepEqual(summaries, await new History(directory).list());
    return summaries;
  };
  assert.equal((await same()).conversations.length, 3);
  assert.ok(Object.isFrozen((await kept.summaries()).conversations[0]));
  await other.rename(ids[0], 'Renommée ailleurs');
  assert.equal((await same()).conversations.find(item => item.id === ids[0]).title, 'Renommée ailleurs');
  const elsewhere = 'b0000000-0000-4000-8000-000000000000';
  await other.save({ ...(await other.read(ids[1])), projectId: elsewhere }, { keepRevision: true });
  assert.equal((await same()).conversations.find(item => item.id === ids[1]).projectId, elsewhere);
  await other.remove(ids[2]);
  assert.equal((await same()).conversations.length, 2);
  await kept.restore(ids[2]);
  assert.equal((await same()).conversations.length, 3);
  // A folder of attachments alone: no conversation, as list() says.
  await mkdir(join(directory, randomUUID()));
  await same();
  // A damaged file: listed as list() lists it (by its version before), without being repaired here.
  await writeFile(join(directory, ids[1], 'conversation.json'), '{ abîmé');
  const damaged = await kept.summaries();
  assert.match(await readFile(join(directory, ids[1], 'conversation.json'), 'utf8'), /abîmé/);
  assert.deepEqual(damaged, await new History(directory).list());
  await kept.clear();
  assert.deepEqual(await kept.summaries(), { conversations: [], skipped: 0 });
});

test('(0.6.598) the original of a take is kept for good by the browser; a refusal and an error are not', async t => {
  const { dataDir, historyDir, apps } = await scratch(t, 'moodix-original-');
  const conversationId = randomUUID(),
    take = await made(dataDir, conversationId);
  await new Gallery({ historyDir }).put(take, { persist: true });
  const { app, call, headers } = await started(dataDir, apps);
  const [run] = (await call(`gallery/${conversationId}?images=0`)).runs,
    original = run.outputs[0].originalUrl,
    forever = 'private, max-age=31536000, immutable';
  const asked = async (path, extra = {}) => {
    const response = await fetch(app.url + path, { headers: { ...headers, ...extra } });
    await response.arrayBuffer();
    return [response.status, response.headers.get('cache-control')];
  };
  // Its file by its signed address (the grid, the players), and to the window of a take.
  const window = `/api/gallery/${conversationId}/${take.id}/0`;
  // Written less than a minute ago: not kept yet (its sheet goes into it right after its record).
  assert.deepEqual(await asked(original), [200, 'no-store']);
  assert.deepEqual(await asked(window), [200, 'no-store']);
  const file = join(dataDir, 'output', 'image', take.outputs[0].source.filename),
    before = new Date(Date.now() - 120_000);
  await utimes(file, before, before);
  assert.deepEqual(await asked(original), [200, forever]);
  assert.deepEqual(await asked(original, { Range: 'bytes=0-7' }), [206, forever]);
  assert.deepEqual(await asked(window), [200, forever]);
  assert.deepEqual(await asked(original, { Range: 'bytes=900-' }), [416, 'no-store']);
  assert.deepEqual(await asked(`/api/gallery/${conversationId}/${take.id}`), [200, 'no-store']);
  assert.deepEqual(await asked(`/api/gallery/${conversationId}/${take.id}/1`), [404, 'no-store']);
  assert.deepEqual(await asked(original.replace(/key=[0-9a-f]{64}/, 'key=' + '0'.repeat(64))), [401, 'no-store']);
  // Its file gone from the folder of the outputs: an error, never kept.
  await rm(join(dataDir, 'output', 'image', take.outputs[0].source.filename));
  assert.equal((await asked(window))[1], 'no-store');
});

test('(0.6.598) the colours of a thumbnail: sent with it or after it, given with the take, in one file', async t => {
  const { dataDir, historyDir, apps } = await scratch(t, 'moodix-colors-');
  assert.deepEqual(thumbnailColors('#a1b2c3,#000000'), ['#a1b2c3', '#000000']);
  const five = '#a1b2c3,#000000,#111111,#222222,#333333';
  for (const wrong of ['#a1b2c3', '#A1B2C3,#000000', '#a1b2c3, #000000', five, 'rouge,bleu', '', undefined])
    assert.equal(thumbnailColors(wrong), null, wrong);
  const conversationId = randomUUID(),
    series = await made(dataDir, conversationId, { files: 2 });
  await new Gallery({ historyDir }).put(series, { persist: true });
  let { app, call, headers } = await started(dataDir, apps);
  const colors = async () =>
    (await call(`gallery/${conversationId}/${series.id}`)).outputs.map(output => output.colors ?? null);
  const thumbnail = (index, extra = {}) =>
    fetch(app.url + '/api/gallery/thumbnail', {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'image/jpeg',
        'X-Conversation-Id': conversationId,
        'X-Run-Id': series.id,
        'X-Output-Index': String(index),
        ...extra,
      },
      body: jpeg,
    });
  // With its thumbnail; a value that is none is left aside, the thumbnail kept all the same.
  assert.equal((await thumbnail(0, { 'X-Colors': '#102030,#405060,#708090' })).status, 201);
  assert.equal((await thumbnail(1, { 'X-Colors': 'rouge,bleu' })).status, 201);
  assert.deepEqual(await colors(), [['#102030', '#405060', '#708090'], null]);
  // After it, for a take that has its thumbnail and none yet; checked as the thumbnail is.
  const white = { conversationId, runId: series.id, index: 1, colors: ['#ffffff', '#000000'] };
  assert.deepEqual(await call('gallery/thumbnail-colors', white), {});
  assert.deepEqual(await colors(), [['#102030', '#405060', '#708090'], ['#ffffff', '#000000']]);
  const refused = async body => {
    const response = await fetch(app.url + '/api/gallery/thumbnail-colors', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...white, ...body }),
    });
    return response.status;
  };
  assert.equal(await refused({ colors: ['#FFFFFF', '#000000'] }), 400);
  assert.equal(await refused({ index: '0' }), 400);
  assert.equal(await refused({ index: 2 }), 404);
  assert.equal(await refused({ runId: randomUUID() }), 404);
  // In the Archives too, beside its thumbnail.
  const [listed] = (await call('library?images=0')).runs;
  assert.deepEqual(listed.outputs.map(output => [Boolean(output.thumbUrl), output.colors]), [
    [true, ['#102030', '#405060', '#708090']],
    [true, ['#ffffff', '#000000']],
  ]);
  // Made again (the one kept was black): the colours of before go with it.
  assert.equal((await thumbnail(0, { 'X-Replace': '1' })).status, 201);
  assert.deepEqual(await colors(), [null, ['#ffffff', '#000000']]);
  assert.equal((await thumbnail(0, { 'X-Replace': '1', 'X-Colors': '#010203,#040506' })).status, 201);
  // One file for all, written by the closing at the latest, read by the next launch.
  await app.close();
  const keys = [0, 1].map(index => Thumbnails.key(conversationId, series.id, index));
  assert.deepEqual(JSON.parse(await readFile(join(dataDir, 'thumbnails', 'colors.json'), 'utf8')), {
    version: 1,
    colors: { [keys[0]]: ['#010203', '#040506'], [keys[1]]: ['#ffffff', '#000000'] },
  });
  ({ app, call, headers } = await started(dataDir, apps));
  assert.deepEqual(await colors(), [['#010203', '#040506'], ['#ffffff', '#000000']]);
  // An output removed: its colours go with its thumbnail.
  await call('studio/delete', { conversationId, id: series.id, outputIndex: 0 });
  assert.deepEqual(await colors(), [null, ['#ffffff', '#000000']]);
  await app.close();
  const kept = JSON.parse(await readFile(join(dataDir, 'thumbnails', 'colors.json'), 'utf8'));
  assert.deepEqual(Object.keys(kept.colors), [keys[1]]);
});

test('(0.6.598) the colours kept by Thumbnails: written a moment later, all at once, gone with their take', async t => {
  const { dataDir } = await scratch(t, 'moodix-palette-'),
    directory = join(dataDir, 'thumbnails');
  const [conversation, run] = [randomUUID(), randomUUID()],
    thumbs = await new Thumbnails(directory).load(),
    keys = [0, 1, 2].map(index => Thumbnails.key(conversation, run, index));
  assert.throws(() => thumbs.paint(keys[0], ['#ffffff']), /Couleurs/);
  assert.throws(() => thumbs.paint('autre', ['#ffffff', '#000000']), /Vignette/);
  for (const key of keys) thumbs.paint(key, ['#ffffff', '#000000']);
  // Nothing written yet: one write for the three.
  await assert.rejects(readFile(join(directory, 'colors.json')), { code: 'ENOENT' });
  await thumbs.flush();
  assert.equal(Object.keys(JSON.parse(await readFile(join(directory, 'colors.json'), 'utf8')).colors).length, 3);
  await thumbs.forget(conversation, run, 1);
  await thumbs.flush();
  const again = await new Thumbnails(directory).load();
  assert.deepEqual(keys.map(key => again.colors(key) ?? null), [['#ffffff', '#000000'], null, ['#ffffff', '#000000']]);
  // A file that cannot be read gives no colours; the thumbnails are read all the same.
  await writeFile(join(directory, 'colors.json'), '{ abîmé');
  assert.equal((await new Thumbnails(directory).load()).colors(keys[0]), undefined);
});
