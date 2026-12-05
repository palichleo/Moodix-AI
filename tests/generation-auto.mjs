// (0.6.603, l'atelier, étape 3) « Lancer directement » of a block « Compris »: the setting « lancer seules » of
// Paramètres (images, videos), saved alone through POST /api/auto-launch, and read again at the next start.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApplication } from '../server.mjs';

test('« Lancer directement » saves the setting of its kind alone, refuses anything else, and is kept', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'moodix-auto-'));
  let app = await createApplication({ port: 0, dataDir: directory });
  t.after(async () => {
    await app.close().catch(() => {});
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  let boot = await (await fetch(app.url + '/api/bootstrap')).json();
  const post = body =>
    fetch(app.url + '/api/auto-launch', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + boot.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const before = boot.generation;
  let answer = await post({ media: 'image', on: !before.autoAllow });
  assert.equal(answer.status, 200);
  assert.equal((await answer.json()).generation.autoAllow, !before.autoAllow);
  answer = await post({ media: 'video', on: false });
  assert.equal((await answer.json()).generation.autoAllowVideos, false);
  // A sound has none; a value that is not a boolean is refused.
  assert.equal((await post({ media: 'audio', on: true })).status, 400);
  assert.equal((await post({ media: 'image', on: 'yes' })).status, 400);
  await app.close();
  app = await createApplication({ port: 0, dataDir: directory });
  boot = await (await fetch(app.url + '/api/bootstrap')).json();
  assert.equal(boot.generation.autoAllow, !before.autoAllow);
  assert.equal(boot.generation.autoAllowVideos, false);
  // The rest of the settings as they were.
  assert.equal(boot.generation.enabled, before.enabled);
});
