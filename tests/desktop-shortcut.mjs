import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { DesktopShortcut, PROGRAM } from '../lib/desktop-shortcut.mjs';

/** The shell of Windows, played: what it was asked, and its two lines (or its failure). */
function shell(answers) {
  const asked = [];
  const spawnProcess = (command, args, options) => {
    asked.push({ command, args, env: options.env, hidden: options.windowsHide });
    const child = new EventEmitter(),
      answer = answers.shift() ?? { lines: [] };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => {
      if (answer.error) return child.emit('error', new Error(answer.error));
      if (answer.lines?.length) child.stdout.emit('data', answer.lines.join('\r\n') + '\r\n');
      if (answer.failed) child.stderr.emit('data', answer.failed);
      child.emit('close', answer.code ?? 0);
    });
    return child;
  };
  return { asked, spawnProcess };
}
const ROOT = 'F:\\Dossier d’essai\\Moodix';
const PLACE = 'C:\\Users\\moi\\OneDrive\\Bureau\\Moodix.lnk';

test('(0.6.570) the shortcut on the Desktop: offered where the program of Moodix is, on Windows only', async () => {
  // No program in the folder, or another system: not offered, and nothing is asked of the shell.
  for (const [platform, there] of [['win32', false], ['linux', true], ['darwin', true]]) {
    const { asked, spawnProcess } = shell([]);
    const shortcut = new DesktopShortcut({ root: ROOT, platform, spawnProcess, exists: async () => there });
    assert.deepEqual(await shortcut.status(), { available: false, exists: false });
    await assert.rejects(shortcut.make(), error => error.status === 409 && /Moodix\.exe/.test(error.message));
    assert.equal(asked.length, 0);
  }
  // The program is there: whether a shortcut is on the Desktop already, as the shell says it.
  const { asked, spawnProcess } = shell([{ lines: [PLACE, 'non'] }, { lines: [PLACE, 'oui'] }]);
  const shortcut = new DesktopShortcut({ root: ROOT, platform: 'win32', spawnProcess, exists: async path => path === join(ROOT, PROGRAM) });
  assert.deepEqual(await shortcut.status(), { available: true, exists: false });
  assert.deepEqual(await shortcut.status(), { available: true, exists: true });
  // Asked without a window, its paths in the environment of the command, never written in it (an apostrophe in a
  // folder would end its words).
  const [first] = asked;
  assert.equal(first.command, 'powershell.exe');
  assert.equal(first.hidden, true);
  assert.deepEqual(first.args.slice(0, 5), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command']);
  assert.doesNotMatch(first.args.at(-1), /Dossier|Moodix\.exe/);
  assert.deepEqual(
    [first.env.MOODIX_SHORTCUT, first.env.MOODIX_PROGRAM, first.env.MOODIX_FOLDER],
    ['Moodix.lnk', join(ROOT, PROGRAM), ROOT],
  );
});

test('(0.6.570) the shortcut made: to the program, in its folder, with its icon; a failure is said', async () => {
  const there = async () => true;
  const made = shell([{ lines: [PLACE, 'oui'] }]);
  const shortcut = new DesktopShortcut({ root: ROOT, platform: 'win32', spawnProcess: made.spawnProcess, exists: there });
  assert.deepEqual(await shortcut.make(), { available: true, exists: true, place: PLACE });
  const command = made.asked[0].args.at(-1);
  assert.match(command, /GetFolderPath\('Desktop'\)/);
  assert.match(command, /\$link\.TargetPath = \$env:MOODIX_PROGRAM; \$link\.WorkingDirectory = \$env:MOODIX_FOLDER;/);
  assert.match(command, /\$link\.IconLocation = \$env:MOODIX_PROGRAM \+ ',0';/);
  // The shell refuses, says nothing, or cannot be started: said in the words of the application.
  for (const answer of [{ code: 1, failed: 'Accès refusé.\r\n   à la ligne 1' }, { lines: [PLACE, 'non'] }, { error: 'spawn powershell.exe ENOENT' }, { lines: [] }]) {
    const failing = shell([answer]);
    const refused = new DesktopShortcut({ root: ROOT, platform: 'win32', spawnProcess: failing.spawnProcess, exists: there });
    await assert.rejects(refused.make(), error => error.status === 502 && /^Le raccourci n’a pas pu être créé sur le Bureau/.test(error.message));
  }
  // The Desktop that cannot be read does not hide the offer: its making will say what fails.
  const blind = shell([{ code: 1, failed: 'non' }]);
  const offered = new DesktopShortcut({ root: ROOT, platform: 'win32', spawnProcess: blind.spawnProcess, exists: there });
  assert.deepEqual(await offered.status(), { available: true, exists: false });
});
