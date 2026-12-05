import test from 'node:test';
import assert from 'node:assert/strict';
import { addressBadge, computeNames, gigabytes, linesThatHold, listPage, localLine } from '../public/llm-lines.mjs';
import { nearbyHost } from '../lib/remote-models.mjs';

/** (0.6.656) What the lines of « Vos LLM » say, and the pages of a list longer than its room. */

test('under a local LLM: its size, its quantification and its bytes, its file when its header says nothing', () => {
  assert.equal(
    localLine({ modelPath: 'x' }, { size: '35 B (3 B actifs)', quant: 'Q4_K_M', bytes: 20.1 * 1024 ** 3 }),
    '35 B (3 B actifs) · Q4_K_M · 20,1 Go',
  );
  assert.equal(localLine({ modelPath: 'D:\\LLM\\q6k\\model.gguf' }, null), 'model.gguf');
  assert.equal(gigabytes(500 * 1024 ** 2), '500 Mo');
});

test('a server at an address is LOCAL on this computer or the network of the house, as the server says it', () => {
  const urls = [
    'http://localhost:11434/v1',
    'http://127.0.0.1:1234/v1',
    'http://192.168.1.20:8080/v1',
    'http://172.20.0.3/v1',
    'http://100.70.1.1/v1',
    'http://nas:8080/v1',
    'http://box.local/v1',
    'http://[::1]:8080/v1',
    'https://api.mistral.ai/v1',
    'https://openrouter.ai/api/v1',
    'http://172.40.0.3/v1',
    'https://8.8.8.8/v1',
  ];
  for (const url of urls) assert.equal(addressBadge(url), nearbyHost(new URL(url).hostname) ? 'LOCAL' : 'CLOUD', url);
  assert.equal(addressBadge('http://localhost:11434/v1'), 'LOCAL');
  assert.equal(addressBadge('https://api.mistral.ai/v1'), 'CLOUD');
  assert.equal(addressBadge('pas une adresse'), 'CLOUD');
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
