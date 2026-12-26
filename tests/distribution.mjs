import test from 'node:test';
import assert from 'node:assert/strict';
import {
  castDe,
  castOf,
  castSentence,
  castWith,
  castWithout,
  folded,
  keptCast,
  mentions,
  named,
  recastTodo,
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

test('« Toujours » becomes one sentence', () => {
  assert.equal(castSentence([mia, leon, phare]), 'Mia: young lighthouse keeper, red raincoat. Phare: white tower on black rocks.');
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

test('the start image composed by Qwen-Image-Edit: the place first, the characters after, in English', async () => {
  const { composePrompt } = await import('../public/distribution-model.mjs');
  assert.equal(
    composePrompt('Mia climbs the lighthouse stairs.', phare, [mia, leon]),
    'Keep the place of the first image, Phare (white tower on black rocks). Put Mia from image 2 and Léon from image 3 in it, exactly as they look in their images. The scene: Mia climbs the lighthouse stairs. Mia: young lighthouse keeper, red raincoat. One still picture, the first frame of the shot.',
  );
  assert.equal(composePrompt('', { name: 'Cuisine', always: '' }), 'Keep the place of the first image, Cuisine. One still picture, the first frame of the shot.');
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
  // Apart from its parameters (the Studio, the tools of Moodix AI, the page Modèles read those): tests/tool-proposals.mjs.
  assert.deepEqual(['width', 'height'].filter(key => key in shipped.parameters), []);
  assert.deepEqual(Object.keys(shipped.optional), ['width', 'height']);
});

test('(0.6.843) « Faire sa planche », the main button of the sheet of a character without one; (0.6.897) « Refaire sa planche » once it has one', async () => {
  // (His words of 05/12: « Pas assez mis en valeur ».) A character has its planche once one of its images is a take
  // made by « Planche » (its text starts as a planche does).
  const { isSheet, sheetPrompt, SHEET_PROMPT } = await import('../public/distribution-model.mjs');
  assert.equal(isSheet({ prompt: sheetPrompt('red raincoat') }), true);
  assert.equal(isSheet({ prompt: SHEET_PROMPT }), true);
  assert.equal(isSheet({ prompt: 'A young woman, red raincoat.' }), false);
  assert.equal(isSheet(null), false);
});

test('une prise à créer choisie dans un autre projet garde ses sujets : les noms de son texte sont ceux de là-bas', () => {
  // Une bobine n'est à aucun projet : ouverte dans celui-ci, dont la Distribution a aussi une « Mia ».
  const LA_BAS = '33333333-3333-4333-8333-333333333333',
    d_ailleurs = { conversationId: LA_BAS, runId: id(7), output: 0 },
    dAilleurs = source => source.conversationId === LA_BAS,
    todo = { prompt: 'Mia monte.', subjects: [d_ailleurs, take(4)], cast: { given: [d_ailleurs] } };
  assert.equal(recastTodo(todo, cast, dAilleurs), todo);
  assert.deepEqual(castDe(todo, cast, dAilleurs), []);
  // Posé à la main ici : il y est, à côté de ce qui était là.
  const pose = recastTodo({ ...todo, cast: { ...castWith(null, phare.id), given: [d_ailleurs] } }, cast, dAilleurs);
  assert.deepEqual(pose.subjects, [take(9), d_ailleurs, take(4)]);
  assert.deepEqual(recastTodo(pose, cast, dAilleurs), pose);
  // Sans prise d'ailleurs, rien ne change : le texte nomme.
  assert.deepEqual(recastTodo({ prompt: 'Mia monte.' }, cast, dAilleurs).subjects, [take(7)]);
});
