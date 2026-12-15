import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LISTED, listedSources } from '../lib/listed-takes.mjs';
import { ToolCatalog } from '../lib/tool-catalog.mjs';
import { outputToolFor } from '../lib/output-tools.mjs';

/**
 * (0.6.100) What the tools of the local model list of the earlier creations: the latest of each kind,
 * those the last exchange and the user's message name, what they were made from; never every creation
 * made since the conversation began (41 000 characters of tools after 40 of them, 18/11).
 */
const uid = n => `${String(n).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** `count` creations, a video every fourth, numbered 1 to `count`; the newest first, as the gallery lists them. */
function session(count, { first = 1 } = {}) {
  const runs = Array.from({ length: count }, (_, i) => ({
    id: uid(first + i),
    mediaType: i % 4 === 3 ? 'video' : 'image',
    outputs: [{ take: first + i }],
    parameters: {},
  })).reverse();
  const takes = [...runs].reverse().map(run => ({ take: run.outputs[0].take, id: run.id, index: 0, mediaType: run.mediaType }));
  return { runs, takes };
}
const user = content => ({ role: 'user', content });
const numbers = list => list.map(item => item.take ?? item.outputs[0].take);

test('the latest creations of each kind are listed, in the order they had; a short conversation keeps them all', () => {
  const { runs, takes } = session(200),
    listed = listedSources({ runs, takes, messages: [user('Une autre image, plus sombre.')] });
  const latest = (list, size) => [
    ...list.filter(item => item.mediaType === 'image').slice(-size),
    ...list.filter(item => item.mediaType === 'video').slice(-size),
  ];
  // By their run_id: the eight latest images and videos, the newest first.
  const shown = new Set(latest([...runs].reverse(), LISTED));
  assert.deepEqual(listed.runs, runs.filter(run => shown.has(run)));
  assert.equal(listed.runs.length, 2 * LISTED);
  // As many as there are, or fewer: the same lists, the same order (what the local model was given).
  const few = session(LISTED);
  assert.deepEqual(listedSources({ ...few, messages: [user('Encore une.')] }), { runs: few.runs });
  assert.deepEqual(listedSources({ ...few }), { runs: few.runs });
});

test('an older creation named by its number, on the screen of the Studio, or written in the last exchange is listed', () => {
  const { runs, takes } = session(200);
  // « la prise 3 », « prises 10 à 12 »: as the replies of Moodix are read (public/cited-takes.mjs).
  let listed = listedSources({ runs, takes, messages: [user('Anime la prise 3, puis agrandis les prises 10 à 12.')] });
  for (const number of [3, 10, 11, 12]) {
    assert.ok(numbers(listed.runs).includes(number), `run of take ${number}`);
  }
  // A number that only counts (« 4 secondes ») names no take.
  listed = listedSources({ runs, takes, messages: [user('Une vidéo de 4 secondes.')] });
  assert.equal(numbers(listed.runs).includes(4), false);
  // The take on the screen of the Studio.
  listed = listedSources({ runs, takes, messages: [user('Anime celle-ci.')], screen: { take: 7, media: 'image' } });
  assert.ok(numbers(listed.runs).includes(7));
  // (0.6.811) The one looked at before, no longer on screen: listed too (it was sent as `screen` until then).
  listed = listedSources({ runs, takes, messages: [user('Anime celle-ci.')], screen: { take: 7, media: 'image' }, before: { take: 9, media: 'image' } });
  assert.ok([7, 9].every(number => numbers(listed.runs).includes(number)));
  listed = listedSources({ runs, takes, messages: [user('Anime celle-ci.')], before: { take: 9, media: 'image' } });
  assert.ok(numbers(listed.runs).includes(9) && !numbers(listed.runs).includes(7));
  // What the last exchange wrote: a series made then (its result), a source in a call of this turn.
  const series = [20, 21, 22].map(uid);
  const messages = [
    user('Fais trois images de chats.'),
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'create_image', arguments: '{"prompt":"A cat."}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: JSON.stringify({ status: 'success', images: series.map(run_id => ({ run_id })) }) },
    user('Agrandis la deuxième.'),
    { role: 'assistant', content: '', tool_calls: [{ id: 'c2', type: 'function', function: { name: 'upscale', arguments: JSON.stringify({ source: { output: uid(30) } }) } }] },
  ];
  listed = listedSources({ runs, takes, messages });
  for (const number of [20, 21, 22, 30]) assert.ok(numbers(listed.runs).includes(number), `run of take ${number}`);
  // Not what an exchange before the last one wrote.
  listed = listedSources({ runs, takes, messages: [...messages, { role: 'tool', tool_call_id: 'c2', content: '{}' }, user('Merci, une autre ?')] });
  assert.equal(numbers(listed.runs).includes(20), false);
  // Internal messages of the application (the copies of an output, a creation of the Studio) are not the user's.
  listed = listedSources({ runs, takes, messages: [user('Une autre.'), { role: 'user', internal: true, content: 'Copie de la prise 5.' }] });
  assert.equal(numbers(listed.runs).includes(5), false);
});

test('what a creation listed was made from is listed with it', () => {
  const { runs, takes } = session(100);
  // The latest video started on take 2 of this conversation.
  runs.find(run => run.mediaType === 'video').parameters = { references: [{ role: 'start_image', output_id: uid(2) }] };
  const listed = listedSources({ runs, takes, messages: [user('Refais la vidéo.')] });
  assert.ok(numbers(listed.runs).includes(2));
});

test('the tools of the local model keep about the same length however long the conversation (10, 50, 200 creations)', async () => {
  const folder = fileURLToPath(new URL('../runner/workflows/', import.meta.url)),
    workflows = [];
  for (const file of (await readdir(folder)).filter(name => name.endsWith('.json')).sort())
    workflows.push({ ...JSON.parse(await readFile(join(folder, file), 'utf8')), ready: true, builtin: true });
  const catalog = new ToolCatalog({ list: async () => workflows });
  // As server.mjs (includeTools) describes them, with what local_read_output lists.
  const length = async ({ runs, takes }) =>
    JSON.stringify(
      await catalog.definitions({
        images: 0,
        resources: [],
        takes: takes.map(({ take, mediaType }) => ({ take, mediaType })),
        outputs: runs.map(run => ({ id: run.id, mediaType: run.mediaType, count: 1, workflowId: 'x', draft: false, numbered: true })),
      }),
    ).length + JSON.stringify(outputToolFor(runs)).length;
  // (0.6.946) The takes of the project by their number, without a list: the same length whatever comes, the digits of
  // the numbers and the list of local_read_output aside.
  const sizes = {};
  for (const count of [10, 50, 200, 400]) {
    const all = session(count),
      { runs } = listedSources({ ...all, messages: [user('Une autre image, plus lumineuse.')] });
    sizes[count] = await length({ runs, takes: all.takes });
  }
  assert.ok(Math.abs(sizes[50] - sizes[10]) < 100 && Math.abs(sizes[400] - sizes[50]) < 100, JSON.stringify(sizes));
});
