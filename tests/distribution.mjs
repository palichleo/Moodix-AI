import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Distribution, validateMember } from '../lib/distribution.mjs';
import {
  CAST_LIMITS,
  castOf,
  castSentence,
  castWith,
  castWithout,
  folded,
  keptCast,
  mentions,
  named,
  withCast,
} from '../public/distribution-model.mjs';

// (0.6.690) La Distribution : les personnages et les lieux d'un projet (maquette du 05/12, D1 à D5).
const C = '11111111-1111-4111-8111-111111111111',
  P = '22222222-2222-4222-8222-222222222222',
  id = n => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
const take = n => ({ conversationId: C, runId: id(n), output: 0 });
const mia = { id: id(1), kind: 'character', name: 'Mia', aliases: ['the keeper'], always: 'young lighthouse keeper, red raincoat', pictures: [take(7)] },
  leon = { id: id(2), kind: 'character', name: 'Léon', aliases: [], always: '', pictures: [] },
  phare = { id: id(3), kind: 'place', name: 'Phare', aliases: ['lighthouse'], always: 'white tower on black rocks', pictures: [take(9)] };
const cast = [mia, leon, phare];
const folder = async () => mkdtemp(join(tmpdir(), 'distribution-'));

test('a word is compared without accents, case or doubled spaces', () => {
  assert.equal(folded('  Léon   LE  Pêcheur '), 'leon le pecheur');
  assert.equal(folded('L’Île'), "l'ile");
});

test('a text names a member by its name or another word, in whole words only', () => {
  assert.deepEqual(named('Mia climbs the LIGHTHOUSE stairs, leon waits', cast), [mia.id, phare.id, leon.id]);
  assert.deepEqual(named('Miami at dawn, a lighthouses row', cast), []);
  assert.deepEqual(named('The keeper looks at the sea', cast), [mia.id]);
  // Les positions sont celles du texte tel qu'il est écrit, accents compris.
  const text = 'Près du Phare, Léon attend.',
    found = mentions(text, cast);
  assert.deepEqual(found.map(item => text.slice(item.start, item.end)), ['Phare', 'Léon']);
});

test('the longest word wins when two overlap', () => {
  const keeper = { id: id(4), kind: 'character', name: 'Keeper', aliases: [] },
    found = mentions('the keeper sleeps', [keeper, mia]);
  assert.deepEqual(found.map(item => item.id), [mia.id]);
});

test('the cast of a take: named, plus added by hand, minus taken off by hand, people before places', () => {
  assert.deepEqual(castOf('The lighthouse at night, Mia inside', null, cast).map(m => m.name), ['Mia', 'Phare']);
  assert.deepEqual(castOf('The lighthouse at night', { hand: [leon.id] }, cast).map(m => m.name), ['Léon', 'Phare']);
  assert.deepEqual(castOf('Mia and Léon', { off: [mia.id] }, cast).map(m => m.name), ['Léon']);
  // Un membre retiré de la distribution n'est plus dans aucune prise.
  assert.deepEqual(castOf('Mia', { hand: [id(99)] }, cast).map(m => m.name), ['Mia']);
});

test('adding then removing by hand keeps only what differs from the text', () => {
  let kept = castWith(null, leon.id);
  assert.deepEqual(kept, { hand: [leon.id] });
  kept = castWithout(kept, leon.id);
  assert.deepEqual(kept, { off: [leon.id] });
  kept = castWith(kept, leon.id);
  assert.deepEqual(kept, { hand: [leon.id] });
  assert.equal(keptCast({ hand: [], off: [] }), null);
});

test('« Toujours » becomes one sentence after the prompt, never twice', () => {
  const sentence = castSentence([mia, leon, phare]);
  assert.equal(sentence, 'Mia: young lighthouse keeper, red raincoat. Phare: white tower on black rocks.');
  const prompt = withCast('Mia climbs the lighthouse.', sentence);
  assert.equal(prompt, `Mia climbs the lighthouse.\n\n${sentence}`);
  assert.equal(withCast(prompt, sentence), prompt);
  assert.equal(withCast('Nothing', ''), 'Nothing');
});

test('a member is checked: name, kind, other words, pictures, voice', () => {
  const now = '2026-12-05T22:00:00.000Z',
    member = validateMember({ name: '  Mia ', aliases: ['mia', 'the keeper', 'The  Keeper', ''], pictures: [take(7), take(7)] }, { now, id: id(5) });
  assert.deepEqual(
    [member.kind, member.name, member.aliases, member.pictures.length, member.voice, member.createdAt],
    ['character', 'Mia', ['the keeper'], 1, null, now],
  );
  assert.throws(() => validateMember({ name: '' }, { id: id(5) }), /Nom/);
  assert.throws(() => validateMember({ name: 'X', kind: 'prop' }, { id: id(5) }), /Ni personnage ni lieu/);
  assert.throws(() => validateMember({ name: 'x'.repeat(CAST_LIMITS.name + 1) }, { id: id(5) }), /40 caractères/);
  assert.throws(() => validateMember({ name: 'X', pictures: [{ conversationId: C, runId: 'nope' }] }, { id: id(5) }), /prise invalide/);
  assert.throws(
    () => validateMember({ name: 'X', pictures: Array.from({ length: 7 }, (_, n) => take(n + 1)) }, { id: id(5) }),
    /6 images au plus/,
  );
  // La voix : réservée, gardée telle qu'elle est donnée.
  assert.deepEqual(validateMember({ name: 'X', voice: { sample: take(3) } }, { id: id(5) }).voice, { sample: take(3) });
  assert.throws(() => validateMember({ name: 'X', voice: 'grave' }, { id: id(5) }), /Voix invalide/);
});

test('a project keeps its members in its own file; a name names one member only', async () => {
  const dir = await folder();
  try {
    const store = new Distribution({ dir });
    assert.deepEqual(await store.read(P), { members: [] });
    const saved = await store.save(P, { name: 'Mia', aliases: ['the keeper'], always: 'red raincoat', pictures: [take(7)] });
    await store.save(P, { kind: 'place', name: 'Phare', aliases: ['lighthouse'] });
    assert.deepEqual((await store.read(P)).members.map(m => [m.kind, m.name]), [['character', 'Mia'], ['place', 'Phare']]);
    await assert.rejects(store.save(P, { name: 'MIA' }), /nomme déjà/);
    await assert.rejects(store.save(P, { name: 'Lea', aliases: ['Lighthouse'] }), /« Phare »/);
    // Changé : même identifiant, même date de création.
    const changed = await store.save(P, { ...saved, always: 'yellow raincoat' });
    assert.deepEqual([changed.id, changed.createdAt, changed.always], [saved.id, saved.createdAt, 'yellow raincoat']);
    await assert.rejects(store.save(P, { ...saved, id: id(77) }), /plus dans la distribution/);
    const file = JSON.parse(await readFile(join(dir, `${P}.json`), 'utf8'));
    assert.equal(file.schemaVersion, 1);
    assert.equal(file.members.length, 2);
    await store.remove(P, saved.id);
    assert.deepEqual((await store.read(P)).members.map(m => m.name), ['Phare']);
    await assert.rejects(store.remove(P, saved.id), /plus dans la distribution/);
    await assert.rejects(store.read('../x'), /Projet invalide/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('saves made at once are all kept', async () => {
  const dir = await folder();
  try {
    const store = new Distribution({ dir });
    await Promise.all(['A', 'B', 'C', 'D'].map(name => store.save(P, { name })));
    assert.deepEqual((await store.read(P)).members.map(m => m.name).sort(), ['A', 'B', 'C', 'D']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a member that no longer reads leaves the others', async () => {
  const dir = await folder();
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${P}.json`), JSON.stringify({ schemaVersion: 1, members: [{ id: id(1), name: 'Mia' }, { id: 'x', name: '' }] }));
    assert.deepEqual((await new Distribution({ dir }).read(P)).members.map(m => m.name), ['Mia']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a deleted project gives its Distribution to « Sans projet », names kept apart', async () => {
  const dir = await folder();
  try {
    const store = new Distribution({ dir });
    await store.save('inbox', { name: 'Mia', aliases: ['keeper'] });
    await store.save(P, { name: 'Mia', aliases: ['keeper', 'girl'] });
    await store.save(P, { kind: 'place', name: 'Phare' });
    await store.moveProject(P, 'inbox');
    assert.deepEqual(
      (await store.read('inbox')).members.map(m => [m.name, m.aliases]),
      [['Mia', ['keeper']], ['Mia (2)', ['girl']], ['Phare', []]],
    );
    assert.deepEqual(await store.read(P), { members: [] });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the routes of the Distribution: read, save, remove, in a project that exists', async t => {
  const data = await folder(),
    output = await folder();
  t.after(() => Promise.all([rm(data, { recursive: true, force: true }), rm(output, { recursive: true, force: true })]));
  const { createApplication } = await import('../server.mjs');
  const app = await createApplication({
    port: 0,
    dataDir: data,
    outputDir: output,
    openUrl: () => {},
    spawnProcess: () => {
      throw Error('llama.cpp started');
    },
  });
  t.after(() => app.close());
  const boot = await (await fetch(app.url + '/api/bootstrap')).json(),
    headers = { Authorization: 'Bearer ' + boot.token, 'Content-Type': 'application/json' },
    post = async (path, body) => {
      const answer = await fetch(app.url + path, { method: 'POST', headers, body: JSON.stringify(body) });
      return { status: answer.status, body: await answer.json() };
    },
    read = async project => (await fetch(`${app.url}/api/distribution/${project}`, { headers })).json();
  assert.deepEqual(await read('inbox'), { members: [] });
  const saved = await post('/api/distribution/save', { project: 'inbox', member: { name: 'Mia', always: 'red raincoat' } });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.name, 'Mia');
  assert.deepEqual((await read('inbox')).members.map(m => m.name), ['Mia']);
  assert.equal((await post('/api/distribution/save', { project: 'inbox', member: { name: 'mia' } })).status, 400);
  assert.equal((await post('/api/distribution/save', { project: P, member: { name: 'Léon' } })).status, 404);
  assert.equal((await post('/api/distribution/remove', { project: 'inbox', id: saved.body.id })).status, 200);
  assert.deepEqual(await read('inbox'), { members: [] });
  assert.equal((await fetch(`${app.url}/api/distribution/..%2Fx`, { headers })).status, 400);
  assert.equal((await fetch(`${app.url}/distribution-model.mjs`)).status, 200);
});
