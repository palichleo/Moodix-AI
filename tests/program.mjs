import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { LIMIT, PROGRAM, copyleft, crates, traces } from '../desktop/release.mjs';
import { PROGRAM as updated } from '../lib/update-archive.mjs';

test('(0.6.571) what a compiled program keeps of a computer is found, in UTF-8 and in UTF-16, whatever the case', () => {
  const bytes = Buffer.concat([
    Buffer.from('panicked at F:\\outils\\cargo\\registry\\src\\tauri\\lib.rs', 'utf8'),
    Buffer.from('c:/users/quelqu’un/projet/moodix', 'utf16le'),
  ]);
  assert.deepEqual(traces(bytes, ['F:\\outils\\cargo', 'C:\\Users\\Quelqu’un', 'D:\\ailleurs', '', 'ab']), [
    'F:\\outils\\cargo',
    'C:\\Users\\Quelqu’un',
  ]);
  assert.deepEqual(traces(Buffer.from('cargo\\registry\\src\\tauri\\lib.rs'), ['F:\\outils\\cargo']), []);
});

test('(0.6.571) the libraries of the program are listed once each, with their licence; one under GPL alone is named', () => {
  const list = crates(
    [
      'moodix-desktop v0.1.0 (F:\\ici\\desktop)|',
      'tauri v2.13.0|Apache-2.0 OR MIT',
      'serde v1.0.0|MIT OR Apache-2.0',
      'serde v1.0.0|MIT OR Apache-2.0 (*)',
      'serde_derive v1.0.0 (proc-macro)|MIT OR Apache-2.0',
      'selectors v0.41.0|MPL-2.0',
      'sans v1.0.0|',
      '',
    ].join('\r\n'),
  );
  assert.deepEqual(list, [
    'sans v1.0.0 — licence non déclarée',
    'selectors v0.41.0 — MPL-2.0',
    'serde v1.0.0 — MIT OR Apache-2.0',
    'tauri v2.13.0 — Apache-2.0 OR MIT',
  ]);
  assert.deepEqual(copyleft(list), []);
  assert.deepEqual(copyleft(['a v1 — GPL-3.0', 'b v1 — LGPL-2.1', 'c v1 — MIT OR GPL-2.0', 'd v1 — MIT/GPL-2.0', 'e v1 — MIT']), [
    'a v1 — GPL-3.0',
    'b v1 — LGPL-2.1',
  ]);
});

test('(0.6.571) the program published: the one an update brings, far under what an update refuses', async t => {
  assert.equal(PROGRAM, updated);
  // 8 MiB a file is what every copy installed accepts (lib/update-archive.mjs): the margin is kept here.
  assert.ok(LIMIT <= 7.5 * 1024 * 1024);
  let bytes;
  try {
    bytes = await readFile(fileURLToPath(new URL('../' + PROGRAM, import.meta.url)));
  } catch (error) {
    if (error.code === 'ENOENT') return t.skip('no program in this folder');
    throw error;
  }
  assert.equal(bytes.subarray(0, 2).toString('latin1'), 'MZ');
  assert.ok(bytes.length <= LIMIT, `${PROGRAM} : ${bytes.length} octets`);
});
