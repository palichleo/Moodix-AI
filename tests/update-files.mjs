import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir, symlink, rename, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import * as module from '../lib/update-files.mjs';
import { PROGRAM as module_program } from '../lib/update-archive.mjs';
import { held as heldRenames, twice } from './fixtures/held-renames.mjs';
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'atelier-installer-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, 'data', 'updates', 'test-transaction');
  await mkdir(join(workspace, 'stage', 'public'), { recursive: true });
  await mkdir(join(root, 'public'));
  await mkdir(join(root, 'history'));
  await mkdir(join(root, '.git'));
  await writeFile(join(root, 'package.json'), '{"name":"atelier-local","version":"0.2.0"}');
  await writeFile(join(root, 'server.mjs'), 'old server');
  await writeFile(join(root, 'public', 'index.html'), 'old page');
  await writeFile(join(root, 'data', 'config.json'), 'private paths');
  await writeFile(join(root, 'history', 'keep.json'), 'private conversation');
  await writeFile(join(root, 'weights.gguf'), 'large original');
  await writeFile(join(root, '.git', 'config'), 'git config');
  await writeFile(join(workspace, 'stage', 'package.json'), '{"name":"atelier-local","version":"0.3.0"}');
  await writeFile(join(workspace, 'stage', 'server.mjs'), 'new server');
  await writeFile(join(workspace, 'stage', 'public', 'index.html'), 'new page');
  return { root, workspace };
}

test('installation replaces managed sources and retains private folders, originals and a recoverable backup', async t => {
  assert.equal(typeof module.replaceSources, 'function');
  const { root, workspace } = await fixture(t);
  await module.replaceSources({ root, workspace });
  assert.equal(await readFile(join(root, 'server.mjs'), 'utf8'), 'new server');
  assert.equal(await readFile(join(root, 'public', 'index.html'), 'utf8'), 'new page');
  assert.equal(await readFile(join(workspace, 'backup', 'server.mjs'), 'utf8'), 'old server');
  for (const [path, content] of [
    ['data/config.json', 'private paths'],
    ['history/keep.json', 'private conversation'],
    ['weights.gguf', 'large original'],
    ['.git/config', 'git config'],
  ])
    assert.equal(await readFile(join(root, path), 'utf8'), content);
  await module.restoreSources({ root, workspace });
  assert.equal(await readFile(join(root, 'server.mjs'), 'utf8'), 'old server');
  assert.equal(await readFile(join(root, 'public', 'index.html'), 'utf8'), 'old page');
});

test('pre-existing backup content is never mistaken for the sources being replaced', async t => {
  assert.equal(typeof module.replaceSources, 'function');
  const { root, workspace } = await fixture(t);
  // A stale or conflicting backup must not be used to restore unrelated files.
  await mkdir(join(workspace, 'backup', 'server.mjs'), { recursive: true });
  await writeFile(join(workspace, 'backup', 'server.mjs', 'obstacle'), 'keep');
  await assert.rejects(module.replaceSources({ root, workspace }));
  assert.equal(await readFile(join(root, 'server.mjs'), 'utf8'), 'old server');
  assert.equal(await readFile(join(root, 'public', 'index.html'), 'utf8'), 'old page');
  assert.equal(await readFile(join(root, 'data', 'config.json'), 'utf8'), 'private paths');
});

test('installer refuses symlinks and a workspace outside its own update folder before replacing sources', async t => {
  assert.equal(typeof module.replaceSources, 'function');
  const { root, workspace } = await fixture(t);
  const outside = await mkdtemp(join(tmpdir(), 'atelier-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await assert.rejects(module.replaceSources({ root, workspace: outside }));
  await rm(join(root, 'public'), { recursive: true });
  await writeFile(join(outside, 'keep.txt'), 'intact');
  await symlink(outside, join(root, 'public'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(module.replaceSources({ root, workspace }));
  assert.equal(await readFile(join(root, 'server.mjs'), 'utf8'), 'old server');
  assert.equal(await readFile(join(outside, 'keep.txt'), 'utf8'), 'intact');
});

test('atomic status writes retry transient Windows locks without removing the previous status', async t => {
  const { root } = await fixture(t),
    target = join(root, 'data', 'status.json');
  await module.atomicJson(target, { state: 'old' });
  let attempts = 0;
  await module.atomicJson(target, { state: 'done' }, async (from, to) => {
    attempts++;
    assert.deepEqual(JSON.parse(await readFile(to, 'utf8')), { state: 'old' });
    if (attempts <= 2) throw Object.assign(Error('Reader lock'), { code: attempts === 1 ? 'EPERM' : 'EBUSY' });
    return rename(from, to);
  });
  assert.equal(attempts, 3);
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), { state: 'done' });
  assert.equal((await readdir(join(root, 'data'))).includes('status.json.tmp'), false);
});
test('permanent status write errors are bounded and preserve the last valid JSON', async t => {
  const { root } = await fixture(t),
    target = join(root, 'data', 'status.json');
  await module.atomicJson(target, { state: 'old' });
  for (const code of ['EINVAL', 'EPERM']) {
    let attempts = 0;
    await assert.rejects(
      module.atomicJson(target, { state: 'done' }, async () => {
        attempts++;
        throw Object.assign(Error('Blocked'), { code });
      }),
      { code },
    );
    assert.equal(attempts, code === 'EINVAL' ? 1 : 13);
    assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), { state: 'old' });
    assert.equal((await readdir(join(root, 'data'))).includes('status.json.tmp'), false);
  }
});
test('a status reader can keep polling while atomic updates complete', async t => {
  const { root } = await fixture(t),
    target = join(root, 'data', 'status.json');
  await module.atomicJson(target, { step: 0 });
  let reading = true;
  const reader = (async () => {
    while (reading) {
      await readFile(target).catch(() => {});
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  })();
  try {
    for (let step = 1; step <= 20; step++) await module.atomicJson(target, { step });
  } finally {
    reading = false;
    await reader;
  }
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), { step: 20 });
});

test('a temporary file left behind by a write that never ended does not block the next ones', async t => {
  const { root } = await fixture(t),
    target = join(root, 'data', 'projects.json');
  await module.atomicJson(target, [{ id: 'a' }]);
  // As a process killed between the write and the rename left it (before 0.6.32: « projects.json.tmp »).
  await writeFile(target + '.tmp', '[{"id":"half');
  await module.atomicJson(target, [{ id: 'a' }, { id: 'b' }]);
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), [{ id: 'a' }, { id: 'b' }]);
  // Nothing of its own is left; a write that fails leaves nothing either.
  const left = () => readdir(join(root, 'data')).then(names => names.filter(name => name.endsWith('.tmp') && name !== 'projects.json.tmp'));
  assert.deepEqual(await left(), []);
  await assert.rejects(module.atomicJson(target, [], async () => { throw Object.assign(Error('no'), { code: 'EINVAL' }); }));
  assert.deepEqual(await left(), []);
});

test('every file of the data is replaced as given, text or bytes, and EACCES is tried again as EPERM and EBUSY are', async t => {
  const { root } = await fixture(t),
    preferences = join(root, 'data', 'preferences.json'),
    thumbnail = join(root, 'data', 'thumbnail.jpg'),
    jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46]);
  // The text as written by its module (indented, a last line ended): not made into JSON again.
  await module.atomicFile(preferences, '{\n  "theme": "dark"\n}\n');
  assert.equal(await readFile(preferences, 'utf8'), '{\n  "theme": "dark"\n}\n');
  await module.atomicFile(thumbnail, Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
  let attempts = 0;
  await module.atomicFile(thumbnail, jpeg, async (from, to) => {
    attempts++;
    assert.deepEqual(await readFile(to), Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'the previous one stays whole meanwhile');
    if (attempts <= 3) throw Object.assign(Error('Reader lock'), { code: ['EPERM', 'EBUSY', 'EACCES'][attempts - 1] });
    return rename(from, to);
  });
  assert.equal(attempts, 4);
  assert.deepEqual(await readFile(thumbnail), jpeg);
  assert.deepEqual((await readdir(join(root, 'data'))).filter(name => name.endsWith('.tmp')), []);
});

test('what was just downloaded waits longer than a file of the data, and no longer once its work is stopped', async t => {
  const { root } = await fixture(t),
    from = join(root, 'data', 'model.safetensors.part'),
    to = join(root, 'data', 'model.safetensors');
  await writeFile(from, 'weights');
  let attempts = 0;
  // Held by an antivirus for 14 attempts: more than the second a file of the data waits.
  const held = async (source, target) => {
    if (++attempts <= 14) throw Object.assign(Error('Held by an antivirus'), { code: 'EPERM' });
    return rename(source, target);
  };
  await assert.rejects(module.renameWithRetry(from, to, { renameFile: held }), { code: 'EPERM' });
  assert.equal(attempts, 13);
  attempts = 0;
  await module.renameWithRetry(from, to, { renameFile: held, retries: module.LONG_RETRIES });
  assert.equal(attempts, 15);
  assert.equal(await readFile(to, 'utf8'), 'weights');
  // The download cancelled while it waits: the wait ends there.
  const controller = new AbortController();
  attempts = 0;
  await assert.rejects(
    module.renameWithRetry(from, to, {
      renameFile: async () => {
        if (++attempts === 2) controller.abort();
        throw Object.assign(Error('Held by an antivirus'), { code: 'EBUSY' });
      },
      retries: module.LONG_RETRIES,
      signal: controller.signal,
    }),
    { name: 'AbortError' },
  );
  assert.equal(attempts, 2);
});

test('a rename that waits says it once, at its first refusal, and nothing when it is not held (0.6.87)', async t => {
  // A download stayed « 100 % » for the minute it waited, without a word.
  const { root } = await fixture(t),
    from = join(root, 'data', 'model.safetensors.part'),
    to = join(root, 'data', 'model.safetensors');
  await writeFile(from, 'weights');
  let attempts = 0,
    waits = 0;
  await module.renameWithRetry(from, to, {
    renameFile: async (source, target) => {
      if (++attempts <= 3) throw Object.assign(Error('Held by an antivirus'), { code: 'EBUSY' });
      return rename(source, target);
    },
    onWait: () => waits++,
  });
  assert.deepEqual([attempts, waits], [4, 1]);
  await writeFile(from, 'again');
  await module.renameWithRetry(from, to, { onWait: () => waits++ });
  assert.equal(waits, 1);
});

test('a source that Windows holds for an instant is waited for, on the way in and on the way back (0.6.384)', async t => {
  // Given up at the first refusal, an update by the button started the version of before again; refused on
  // the way back too, it left the sources mixed.
  const { root, workspace } = await fixture(t),
    backup = join(workspace, 'backup'),
    into = [join(root, 'server.mjs'), join(root, 'public'), join(backup, 'public'), join(backup, 'package.json')];
  assert.deepEqual(await heldRenames(into, () => module.replaceSources({ root, workspace })), twice(into));
  assert.equal(await readFile(join(root, 'server.mjs'), 'utf8'), 'new server');
  assert.equal(await readFile(join(root, 'public', 'index.html'), 'utf8'), 'new page');
  assert.match(await readFile(join(root, 'package.json'), 'utf8'), /0\.3\.0/);
  assert.equal(await readFile(join(backup, 'public', 'index.html'), 'utf8'), 'old page');
  assert.deepEqual(await readdir(join(workspace, 'stage')), []);
  const back = [join(root, 'server.mjs'), join(root, 'public')];
  assert.deepEqual(await heldRenames(back, () => module.restoreSources({ root, workspace })), twice(back));
  assert.equal(await readFile(join(root, 'server.mjs'), 'utf8'), 'old server');
  assert.equal(await readFile(join(root, 'public', 'index.html'), 'utf8'), 'old page');
  assert.match(await readFile(join(root, 'package.json'), 'utf8'), /0\.2\.0/);
  assert.deepEqual(await readdir(backup), []);
});

test('a source of an update is waited for longer than a file of the data (0.6.384)', async t => {
  // Read by an antivirus for longer, as what was just downloaded: fourteen refusals, where a file of the
  // data is given up at the thirteenth.
  const { root, workspace } = await fixture(t),
    into = [join(root, 'public'), join(workspace, 'backup', 'server.mjs')],
    back = [join(root, 'public')],
    counts = async (paths, work) => Object.values(await heldRenames(paths, work, { times: 14 }));
  assert.deepEqual(await counts(into, () => module.replaceSources({ root, workspace })), [14, 14]);
  assert.equal(await readFile(join(root, 'public', 'index.html'), 'utf8'), 'new page');
  assert.equal(await readFile(join(root, 'server.mjs'), 'utf8'), 'new server');
  assert.deepEqual(await counts(back, () => module.restoreSources({ root, workspace })), [14]);
  assert.equal(await readFile(join(root, 'public', 'index.html'), 'utf8'), 'old page');
  assert.equal(await readFile(join(root, 'server.mjs'), 'utf8'), 'old server');
});

test(
  'the way back waits for a folder of the new version that a program has not left yet (0.6.384)',
  { skip: process.platform !== 'win32' && 'Only Windows refuses to remove the folder a program is in.' },
  async t => {
    const { root, workspace } = await fixture(t);
    await module.replaceSources({ root, workspace });
    // A program whose current folder is `public`: Windows refuses to remove that folder until it ends.
    const child = spawn(process.execPath, ['-e', 'console.log(1); setTimeout(() => {}, 500)'], {
      cwd: join(root, 'public'),
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    t.after(() => child.kill());
    await once(child.stdout, 'data');
    await module.restoreSources({ root, workspace });
    assert.equal(await readFile(join(root, 'public', 'index.html'), 'utf8'), 'old page');
    assert.equal(await readFile(join(root, 'server.mjs'), 'utf8'), 'old server');
    assert.deepEqual(await readdir(join(workspace, 'backup')), []);
  },
);

test('(0.6.571) the program of Moodix: the same bytes stay where they are, a new one takes its place', async t => {
  const program = module_program;
  // The same program as the one installed (it may be running, its window open): not touched, nothing in the backup.
  const same = await fixture(t);
  await writeFile(join(same.root, program), 'MZ program');
  await writeFile(join(same.workspace, 'stage', program), 'MZ program');
  await module.replaceSources(same);
  assert.equal(await readFile(join(same.root, program), 'utf8'), 'MZ program');
  assert.ok(!(await readdir(join(same.workspace, 'backup'))).includes(program));
  assert.ok(!JSON.parse(await readFile(join(same.workspace, 'journal.json'), 'utf8')).some(entry => entry.name === program));
  assert.equal(await readFile(join(same.root, 'server.mjs'), 'utf8'), 'new server');
  // Going back leaves it too.
  await module.restoreSources(same);
  assert.equal(await readFile(join(same.root, program), 'utf8'), 'MZ program');
  assert.equal(await readFile(join(same.root, 'server.mjs'), 'utf8'), 'old server');
  // A new one: in its place, the one of before in the backup, and back at its place when the update is undone.
  const changed = await fixture(t);
  await writeFile(join(changed.root, program), 'MZ program');
  await writeFile(join(changed.workspace, 'stage', program), 'MZ another');
  await module.replaceSources(changed);
  assert.equal(await readFile(join(changed.root, program), 'utf8'), 'MZ another');
  assert.equal(await readFile(join(changed.workspace, 'backup', program), 'utf8'), 'MZ program');
  await module.restoreSources(changed);
  assert.equal(await readFile(join(changed.root, program), 'utf8'), 'MZ program');
  // A folder that had none receives it, and loses it when the update is undone.
  const first = await fixture(t);
  await writeFile(join(first.workspace, 'stage', program), 'MZ program');
  await module.replaceSources(first);
  assert.equal(await readFile(join(first.root, program), 'utf8'), 'MZ program');
  await module.restoreSources(first);
  assert.ok(!(await readdir(first.root)).includes(program));
});

test(
  '(0.6.571) a program that runs is moved aside by an update, and its copy of before waits to be removed',
  { skip: process.platform !== 'win32' && 'Windows only: what it does with a program that runs' },
  async t => {
    const { root, workspace } = await fixture(t);
    const program = join(root, module_program);
    await copyFile(process.execPath, program);
    await writeFile(join(workspace, 'stage', module_program), 'MZ another');
    const child = spawn(program, ['-e', 'console.log(1); setTimeout(() => {}, 30000)'], { stdio: ['ignore', 'pipe', 'ignore'] });
    t.after(() => child.kill());
    await once(child.stdout, 'data');
    await module.replaceSources({ root, workspace });
    assert.equal(await readFile(program, 'utf8'), 'MZ another');
    assert.equal(child.exitCode, null, 'the program of before still runs');
    // And back, the window still open: the one of before returns to its place.
    await module.restoreSources({ root, workspace });
    assert.equal((await readFile(program)).subarray(0, 2).toString(), 'MZ');
    assert.notEqual(await readFile(program, 'utf8'), 'MZ another');
    child.kill();
    await once(child, 'exit');
  },
);
