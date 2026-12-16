import test from 'node:test';
import assert from 'node:assert/strict';
import { addressBadge, computeNames, gigabytes, linesThatHold, listPage, localLine } from '../public/llm-lines.mjs';

/** (0.6.656) What the lines of « Vos LLM » say, and the pages of a list longer than its room. */

test('under a local LLM: its size, its quantification and its bytes, its file when its header says nothing', () => {
  assert.equal(
    localLine({ modelPath: 'x' }, { size: '35 B (3 B actifs)', quant: 'Q4_K_M', bytes: 20.1 * 1024 ** 3 }),
    '35 B (3 B actifs) · Q4_K_M · 20,1 Go',
  );
  assert.equal(localLine({ modelPath: 'D:\\LLM\\q6k\\model.gguf' }, null), 'model.gguf');
  assert.equal(gigabytes(500 * 1024 ** 2), '500 Mo');
});

test('the computing of a LLM Moodix places itself is « Carte graphique (automatique) », never « tout »', () => {
  assert.equal(computeNames(true)[999], 'Carte graphique (automatique)');
  assert.equal(computeNames(false)[999], 'Carte graphique · tout');
  assert.equal(computeNames(false)[0], 'Processeur');
});

test('a list longer than its room goes by pages, the last one shorter', () => {
  assert.deepEqual(listPage(9, 4, 0), { page: 0, pages: 3, from: 0, to: 4 });
  assert.deepEqual(listPage(9, 4, 2), { page: 2, pages: 3, from: 8, to: 9 });
  assert.deepEqual(listPage(9, 4, 7), { page: 2, pages: 3, from: 8, to: 9 });
  assert.deepEqual(listPage(0, 4, 0), { page: 0, pages: 1, from: 0, to: 0 });
  // All hold: no line of pages. Not all: the line of pages takes its room.
  assert.equal(linesThatHold(6, 6 * 47, 47, 36), 6);
  assert.equal(linesThatHold(7, 6 * 47, 47, 36), 5);
  assert.equal(linesThatHold(7, 10, 47, 36), 1);
});
