import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { problem } from './engine.mjs';

/**
 * (0.6.570, his word of 2/12: « lors de l'installation, je veux qu'on propose à l'utilisateur de mettre un raccourci
 * sur le bureau ») The shortcut « Moodix » on the Desktop, to the program of Moodix at the root of its folder
 * (Moodix.exe, the window of desktop/). Windows only, and only where that program is: elsewhere it is not offered.
 * Made by the shell of Windows itself (WScript.Shell), which knows where the Desktop is (moved to OneDrive, renamed):
 * nothing is installed for it. The paths go by the environment of the command, never written in it.
 */
export const PROGRAM = 'Moodix.exe';
const NAME = 'Moodix.lnk';
// What the command says: the path of the shortcut, then whether it is there (« oui », « non »).
const COMMANDS = {
  state:
    "$place = Join-Path ([Environment]::GetFolderPath('Desktop')) $env:MOODIX_SHORTCUT; " +
    "Write-Output $place; if (Test-Path -LiteralPath $place) { Write-Output 'oui' } else { Write-Output 'non' }",
  make:
    "$place = Join-Path ([Environment]::GetFolderPath('Desktop')) $env:MOODIX_SHORTCUT; " +
    '$link = (New-Object -ComObject WScript.Shell).CreateShortcut($place); ' +
    '$link.TargetPath = $env:MOODIX_PROGRAM; $link.WorkingDirectory = $env:MOODIX_FOLDER; ' +
    "$link.IconLocation = $env:MOODIX_PROGRAM + ',0'; $link.Description = 'Moodix'; $link.Save(); " +
    "Write-Output $place; if (Test-Path -LiteralPath $place) { Write-Output 'oui' } else { Write-Output 'non' }",
};

export class DesktopShortcut {
  constructor({ root, platform = process.platform, spawnProcess = spawn, exists = path => access(path).then(() => true, () => false) }) {
    Object.assign(this, { root, platform, spawnProcess, exists, program: join(root, PROGRAM) });
  }

  /** Runs one of the two commands; its two lines. */
  #run(command) {
    return new Promise((resolve, reject) => {
      const child = this.spawnProcess(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', COMMANDS[command]],
        {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, MOODIX_SHORTCUT: NAME, MOODIX_PROGRAM: this.program, MOODIX_FOLDER: this.root },
        },
      );
      let said = '',
        failed = '';
      const late = setTimeout(() => child.kill?.(), 15000);
      child.stdout?.on('data', chunk => (said += chunk));
      child.stderr?.on('data', chunk => (failed += chunk));
      child.once('error', error => (clearTimeout(late), reject(error)));
      child.once('close', code => {
        clearTimeout(late);
        const [place = '', there = ''] = said.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        if (code !== 0 || !place) return reject(new Error(failed.trim().split(/\r?\n/)[0] || 'la commande a échoué'));
        resolve({ place, there: there === 'oui' });
      });
    });
  }

  /** Whether the shortcut can be offered here (`available`), and whether it is on the Desktop already (`exists`). */
  async status() {
    if (this.platform !== 'win32' || !(await this.exists(this.program))) return { available: false, exists: false };
    try {
      return { available: true, exists: (await this.#run('state')).there };
    } catch {
      // The Desktop could not be read: still offered, its making will say what fails.
      return { available: true, exists: false };
    }
  }

  /** Makes it (again: it points to this folder then); where it is. */
  async make() {
    if (this.platform !== 'win32' || !(await this.exists(this.program)))
      throw problem('Le raccourci demande le programme de Moodix (Moodix.exe) dans son dossier, sous Windows.', 409);
    let made;
    try {
      made = await this.#run('make');
    } catch (error) {
      throw problem(`Le raccourci n’a pas pu être créé sur le Bureau (${error.message}).`, 502);
    }
    if (!made.there) throw problem('Le raccourci n’a pas pu être créé sur le Bureau.', 502);
    return { available: true, exists: true, place: made.place };
  }
}
