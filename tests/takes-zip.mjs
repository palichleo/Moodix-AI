import test from 'node:test';
import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { createApplication } from '../server.mjs';
import { Gallery } from '../lib/gallery.mjs';
import { sendZip, writeZip, zipLength, zipNames } from '../lib/takes-zip.mjs';

/** The files of a ZIP as its central directory says them, each read at its local header and checked by its CRC. */
function unzip(bytes) {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0, 'its end');
  const count = bytes.readUInt16LE(end + 10),
    start = bytes.readUInt32LE(end + 16),
    files = [];
  for (let at = start, n = 0; n < count; n++) {
    assert.equal(bytes.readUInt32LE(at), 0x02014b50);
    const flags = bytes.readUInt16LE(at + 8),
      crc = bytes.readUInt32LE(at + 16),
      size = bytes.readUInt32LE(at + 24),
      length = bytes.readUInt16LE(at + 28),
      local = bytes.readUInt32LE(at + 42),
      name = bytes.toString('utf8', at + 46, at + 46 + length);
    assert.equal(bytes.readUInt32LE(local), 0x04034b50);
    const data = bytes.subarray(local + 30 + bytes.readUInt16LE(local + 26), local + 30 + bytes.readUInt16LE(local + 26) + size);
    assert.equal(crc32(data), crc, name);
    files.push({ name, utf8: Boolean(flags & 0x800), data: data.toString('utf8') });
    at += 46 + length;
  }
  return files;
}

test('(0.6.623) the ZIP of several takes: their files as they are, their names each its own, its length known first', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'moodix-zip-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(join(folder, 'a.png'), 'une image');
  await writeFile(join(folder, 'b.wav'), 'un son, un peu plus long');
  assert.deepEqual(zipNames(['nuit.png', 'Nuit.png', 'son.wav', 'nuit.png']), ['nuit.png', 'Nuit (2).png', 'son.wav', 'nuit (3).png']);
  const files = [
    { name: 'nuit.png', path: join(folder, 'a.png'), size: 9, date: new Date(2026, 10, 30, 22, 41) },
    { name: 'éclipse · son.wav', path: join(folder, 'b.wav'), size: 24, date: new Date() },
  ];
  const parts = [];
  await writeZip(files, async part => void parts.push(part));
  const bytes = Buffer.concat(parts);
  assert.equal(bytes.length, zipLength(files));
  assert.deepEqual(unzip(bytes), [
    { name: 'nuit.png', utf8: true, data: 'une image' },
    { name: 'éclipse · son.wav', utf8: true, data: 'un son, un peu plus long' },
  ]);
  // A file changed since it was measured: stopped, never an archive that lies.
  await assert.rejects(writeZip([{ ...files[0], size: 3 }], async () => {}), /a changé/);
});

test('(0.6.623) POST /api/takes/zip: one archive of the takes chosen, at an address of its own; a take without a file left out', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'moodix-zip-app-')),
    historyDir = join(folder, 'history'),
    app = await createApplication({ port: 0, dataDir: folder, historyDir });
  t.after(async () => {
    await app.close();
    await rm(folder, { recursive: true, force: true });
  });
  const token = (await (await fetch(`${app.url}/api/bootstrap`)).json()).token,
    call = (route, body) =>
      fetch(`${app.url}/api/${route}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
  const talk = randomUUID(),
    gallery = new Gallery({ historyDir }),
    made = [randomUUID(), randomUUID()];
  await mkdir(join(folder, 'output'), { recursive: true });
  await writeFile(join(folder, 'output', 'nuit.png'), 'une nuit');
  await writeFile(join(folder, 'output', 'mer.png'), 'la mer');
  for (const [at, name] of ['nuit', 'mer'].entries())
    await gallery.put(
      {
        id: made[at],
        conversationId: talk,
        provider: 'native',
        mediaType: 'image',
        workflowId: 'basic',
        workflowName: 'Basic',
        prompt: name,
        parameters: {},
        createdAt: '2026-11-30T21:41:00.000Z',
        outputs: [{ source: { filename: name + '.png', subfolder: '', type: 'output' }, take: at + 1 }],
      },
      { persist: true },
    );
  const asked = await call('takes/zip', {
    takes: [
      { conversationId: talk, id: made[0], index: 0 },
      { conversationId: talk, id: made[1], index: 0 },
      // Gone: left out.
      { conversationId: talk, id: randomUUID(), index: 0 },
    ],
  });
  assert.equal(asked.status, 200);
  const { url, name } = await asked.json();
  assert.match(url, /^\/media\/zips\/[0-9a-f-]{36}\?key=[0-9a-f]{64}$/);
  assert.equal(name, 'Moodix · 2 prises.zip');
  const answer = await fetch(app.url + url);
  assert.equal(answer.status, 200);
  assert.equal(answer.headers.get('content-type'), 'application/zip');
  assert.match(answer.headers.get('content-disposition'), /^attachment; filename="Moodix - 2 prises\.zip"; filename\*=UTF-8''Moodix%20%C2%B7%202%20prises\.zip$/);
  const bytes = Buffer.from(await answer.arrayBuffer());
  assert.equal(Number(answer.headers.get('content-length')), bytes.length);
  assert.deepEqual(
    unzip(bytes).map(file => [file.name, file.data]),
    [
      ['nuit.png', 'une nuit'],
      ['mer.png', 'la mer'],
    ],
  );
  // Without its key, or for nothing: refused.
  assert.equal((await fetch(app.url + url.replace(/key=.*/, 'key=' + '0'.repeat(64)))).status, 401);
  const none = await call('takes/zip', { takes: [{ conversationId: talk, id: randomUUID(), index: 0 }] });
  assert.deepEqual([none.status, (await none.json()).error], [404, 'Aucun fichier à télécharger.']);
});

test('a disconnected ZIP response releases its backpressure wait', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'moodix-zip-close-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const path = join(folder, 'image.png');
  await writeFile(path, 'image');
  const response = new EventEmitter();
  response.write = () => {
    queueMicrotask(() => response.emit('close'));
    return false;
  };
  await assert.rejects(sendZip(response, [{ name: 'image.png', path, size: 5 }]), { name: 'AbortError' });
  assert.equal(response.listenerCount('drain'), 0);
  assert.equal(response.listenerCount('close'), 0);
});
