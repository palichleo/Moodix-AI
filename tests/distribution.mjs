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
  // (0.6.695) An image of the computer: a take of the conversation, in the folder « image » of the outputs.
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from('IHDR'), Buffer.from([0, 0, 3, 0, 0, 0, 4, 0, 8, 2, 0, 0, 0, 0, 0, 0, 0])]),
    imported = await fetch(app.url + '/api/distribution/import', {
      method: 'POST',
      headers: { Authorization: headers.Authorization, 'Content-Type': 'image/png', 'X-Cast-Name': encodeURIComponent('Mia de face.png'), 'X-Cast-Project': 'inbox', 'X-Cast-Conversation': C },
      body: png,
    }),
    record = await imported.json();
  assert.equal(imported.status, 201, JSON.stringify(record));
  assert.deepEqual([record.mediaType, record.workflowName, record.prompt, record.outputs[0].width, record.outputs[0].height, record.outputs[0].take], ['image', 'Image importée', 'Mia de face.png', 768, 1024, 1]);
  assert.match(record.outputs[0].source.filename, /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_image-importee_[a-z0-9]+\.png$/);
  const refused = await fetch(app.url + '/api/distribution/import', { method: 'POST', headers: { Authorization: headers.Authorization, 'Content-Type': 'image/png', 'X-Cast-Conversation': C }, body: Buffer.from('pas une image') });
  assert.equal(refused.status, 400);
});

test('a take to create follows its Distribution: pictures first, its own after, those removed by hand stay out', async () => {
  const { recastTodo, recastMontage } = await import('../public/distribution-model.mjs');
  const own = take(20);
  // Named: Mia's picture and the Phare's come before its own subject.
  let todo = recastTodo({ prompt: 'Mia at the lighthouse', subjects: [own] }, cast);
  assert.deepEqual(todo.subjects, [take(7), take(9), own]);
  assert.deepEqual(todo.cast, { given: [take(7), take(9)] });
  assert.equal(recastTodo(todo, cast), todo);
  // Its × in the Studio: Mia's picture gone from its subjects, Mia is taken off the take, the text unchanged.
  todo = recastTodo({ ...todo, subjects: [take(9), own] }, cast);
  assert.deepEqual([todo.subjects, todo.cast], [[take(9), own], { off: [mia.id], given: [take(9)] }]);
  // Her name taken out of the text: nothing of her left; the Phare's picture goes with its word.
  todo = recastTodo({ ...todo, prompt: 'Léon alone' }, cast);
  assert.deepEqual([todo.subjects, todo.cast], [[own], { off: [mia.id] }]);
  // Put back by hand: there again.
  todo = recastTodo({ ...todo, cast: castWith(todo.cast, mia.id) }, cast);
  assert.deepEqual([todo.subjects, todo.cast], [[take(7), own], { hand: [mia.id], given: [take(7)] }]);
  // A member gone from the Distribution: its picture goes too.
  todo = recastTodo(todo, [leon, phare]);
  assert.deepEqual([todo.subjects, todo.cast], [[own], { hand: [mia.id] }]);
  // Nothing loaded yet: nothing touched.
  assert.equal(recastTodo(todo, null), todo);
  // Never more than nine subjects.
  const nine = Array.from({ length: 9 }, (_, n) => take(30 + n));
  assert.equal(recastTodo({ prompt: 'Mia', subjects: nine }, cast).subjects.length, 9);
  // A bobine: only its takes to create.
  const montage = { plans: [{ id: id(50), kind: 'video', source: take(1), from: 0, to: 2 }, { id: id(51), kind: 'video', todo: { prompt: 'Mia' }, from: 0, to: 5 }] },
    recast = recastMontage(montage, cast);
  assert.equal(recast.plans[0], montage.plans[0]);
  assert.deepEqual(recast.plans[1].todo.subjects, [take(7)]);
  assert.equal(recastMontage(recast, cast), recast);
});

test('a bobine keeps the Distribution of its takes to create, checked', async () => {
  const { newMontage, validateMontage } = await import('../lib/montages.mjs');
  const film = todo => ({
    ...newMontage({ name: 'Le Phare', id: id(900), now: '2026-12-05T22:00:00.000Z' }),
    plans: [{ id: id(1), kind: 'video', todo, from: 0, to: 5 }],
  });
  const kept = validateMontage(film({ prompt: 'Mia', subjects: [take(7)], cast: { hand: [mia.id, mia.id], off: [leon.id], given: [take(7)] } }));
  assert.deepEqual(kept.plans[0].todo.cast, { hand: [mia.id], off: [leon.id], given: [take(7)] });
  assert.equal(validateMontage(film({ prompt: 'Mia', cast: {} })).plans[0].todo.cast, undefined);
  for (const cast of [{ hand: ['x'] }, { other: [] }, { given: [{ runId: 'x' }] }, []])
    assert.throws(() => validateMontage(film({ prompt: 'Mia', cast })), /distribution|invalide/);
});

test('the start image composed by Qwen-Image-Edit: the place first, the characters after, in English', async () => {
  const { composePrompt } = await import('../public/distribution-model.mjs');
  assert.equal(
    composePrompt('Mia climbs the lighthouse stairs.', phare, [mia, leon]),
    'Keep the place of the first image, Phare (white tower on black rocks). Put Mia from image 2 and Léon from image 3 in it, exactly as they look in their images. The scene: Mia climbs the lighthouse stairs. Mia: young lighthouse keeper, red raincoat. One still picture, the first frame of the shot.',
  );
  assert.equal(composePrompt('', { name: 'Cuisine', always: '' }), 'Keep the place of the first image, Cuisine. One still picture, the first frame of the shot.');
});

test('the arrangeur is told the names of the Distribution, to write them in the texts of the takes', async () => {
  const { arrangeMessages, castText } = await import('../lib/arrange-prompt.mjs');
  assert.equal(castText([]), '');
  const said = castText(cast);
  assert.match(said, /- Mia \(character, also called the keeper\): young lighthouse keeper, red raincoat/);
  assert.match(said, /- Léon \(character\)\n/);
  assert.match(said, /- Phare \(place, also called lighthouse\): white tower on black rocks/);
  const [, user] = arrangeMessages({ montage: { plans: [] }, request: 'un film', cast });
  assert.ok(user.content.includes(said));
  assert.ok(!arrangeMessages({ montage: { plans: [] }, request: 'un film' })[1].content.includes('characters and places'));
});

test('(0.6.695) a member described in its sheet, and the reference sheet of a character', async () => {
  const { describePrompt, sheetPrompt, SHEET_PROMPT } = await import('../public/distribution-model.mjs');
  assert.equal(
    describePrompt('character', 'a young lighthouse keeper.', 'red raincoat'),
    'a young lighthouse keeper. red raincoat. Full-body character reference, standing, facing the camera, plain light grey background, even studio light.',
  );
  assert.equal(describePrompt('place', 'an old lighthouse'), 'an old lighthouse. Wide establishing shot of this place, nobody in it, natural light, sharp details.');
  assert.equal(sheetPrompt(''), SHEET_PROMPT);
  assert.equal(sheetPrompt('red raincoat'), SHEET_PROMPT + ' red raincoat.');
  assert.ok(!/three-quarter/.test(SHEET_PROMPT));
});

test('(0.6.760) the planche is made at the format of its image: no width nor height (the optional inputs of 0.6.697 stay)', async () => {
  const { readFile } = await import('node:fs/promises');
  const model = await import('../public/distribution-model.mjs');
  const shipped = JSON.parse(await readFile(new URL('../runner/workflows/a7601a5d-e43b-4f4e-8871-2d9dc7138bd9.json', import.meta.url), 'utf8'));
  // Measured on the card on 05/12 (essai F): wide, a character framed at the knees stays so, with patterns in blocks; at
  // the format of its image, the four views are full-body. What « Planche » asks is that, and nothing of a size.
  const source = { take: { conversationId: 'c', runId: 'r', output: 0 } };
  assert.deepEqual(model.sheetArgs({ name: 'Mia', always: 'red raincoat', tool: 'qwen', source }), {
    prompt: model.SHEET_PROMPT + ' red raincoat.',
    intention: 'Planche de Mia : quatre vues en pied, pour la distribution.',
    workflow: 'qwen',
    source,
  });
  assert.equal('SHEET_SIZE' in model, false);
  const page = await readFile(new URL('../public/distribution.mjs', import.meta.url), 'utf8');
  assert.ok(page.includes('args: sheetArgs({'), 'the button « Planche » asks sheetArgs');
  assert.ok(!/SHEET_SIZE|width:\s*2048/.test(page));
  // Apart from its parameters (the Studio, the tools of Moodix AI, the page Modèles read those): tests/tool-proposals.mjs.
  assert.deepEqual(['width', 'height'].filter(key => key in shipped.parameters), []);
  assert.deepEqual(Object.keys(shipped.optional), ['width', 'height']);
});

test('(0.6.843) « Faire sa planche », the main button of the sheet of a character without one; « Planche » on its card', async () => {
  // (His words of 05/12: « Pas assez mis en valeur ».) A character has its planche once one of its images is a take
  // made by « Planche » (its text starts as a planche does).
  const { isSheet, sheetPrompt, SHEET_PROMPT } = await import('../public/distribution-model.mjs');
  assert.equal(isSheet({ prompt: sheetPrompt('red raincoat') }), true);
  assert.equal(isSheet({ prompt: SHEET_PROMPT }), true);
  assert.equal(isSheet({ prompt: 'A young woman, red raincoat.' }), false);
  assert.equal(isSheet(null), false);
  const read = async name => (await readFile(new URL('../public/' + name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const [page, css] = await Promise.all(['distribution.mjs', 'distribution.css'].map(read));
  assert.ok(page.includes('  const hasSheet = member => member.pictures.some(picture => isSheet(recordOf(picture)));'));
  // One gesture for the sheet and the card (sheetOf): why it cannot be made, its bubble, what makes it.
  assert.equal(page.split('args: sheetArgs({').length, 2, 'the planche is asked in one place');
  assert.match(page, /first = !hasSheet\(member\),\n        named = 'cast-sheet-action' \+ \(first \? ' is-main' : ''\) \+ \(plate\.why \? ' is-off' : ''\),/);
  assert.ok(page.includes("sheetButton = button(named, first ? 'Faire sa planche' : 'Planche', plate.run, 'grid');"));
  // On the card of a character without a planche, never of a place; greyed with its reason.
  assert.match(
    page,
    /if \(member\.kind !== 'place' && !hasSheet\(member\)\) \{\n      const plate = sheetOf\(member\),\n        make = button\('cast-card-sheet' \+ \(plate\.why \? ' is-off' : ''\), 'Planche', plate\.run, 'grid'\);\n      make\.title = plate\.tip;\n      if \(plate\.why\) make\.setAttribute\('aria-disabled', 'true'\);/,
  );
  // A button beside the button of the card (never one in the other), in its case.
  assert.ok(page.includes("    const cell = node('span', 'cast-cell'),"));
  assert.ok(css.includes('#bobine-view .cast-cell {\n  position: relative;\n  display: block;\n  min-width: 0;\n}'));
  assert.ok(css.includes('.cast-sheet-action.is-main {\n  background: var(--text-1);\n  color: #111;\n}'));
  const rules = css.slice(css.indexOf('#bobine-view .cast-card-sheet {'), css.indexOf('#bobine-view .cast-card-picture {'));
  assert.ok(rules.includes('max-width: calc(100% - 10px);') && !/translate/.test(rules));
});

test('a cast member that fails validation survives editing and moving the cast', async t => {
  const dir = await folder();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const distribution = new Distribution({ dir });
  const skipped = { ...mia, aliases: Array.from({ length: 9 }, (_, i) => 'Alias ' + i) };
  const source = join(dir, P + '.json');
  await writeFile(source, JSON.stringify({ schemaVersion: 1, members: [skipped] }));
  const member = await distribution.save(P, { ...leon, id: undefined });
  assert.deepEqual((await distribution.read(P)).members.map(item => item.id), [member.id]);
  await distribution.remove(P, member.id);
  await distribution.moveProject(P, 'inbox');
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'inbox.json'), 'utf8')).members, [skipped]);
  await assert.rejects(readFile(source), { code: 'ENOENT' });
});
