#!/usr/bin/env node
/**
 * (0.6.876, his word of 12/12: « si tu as testé une fois, tu es censé pouvoir commit instantanément ») The check of
 * the interface takes minutes, and the commit ran it again on the very code it had just gone through. When it passes,
 * scripts/check-ui.mjs notes the fingerprint of the sources it went through (notePassed), in the folder of git of the
 * checkout; before a commit, .githooks/pre-commit asks here whether what is committed is that very code (passed):
 * then the check is not run a second time. One file of the app changed since, one left out of the commit, one unknown
 * to git: it is run, as before.
 *
 * `node scripts/check-ui-passed.mjs`: leaves with 0 when the check has nothing more to say, with 1 when it must run.
 */
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'),
  PATHS = ['rust/Cargo.toml', 'rust/Cargo.lock', 'rust/crates', 'public', 'scripts', 'runner', 'package.json'];
const git = (root, ...args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trimEnd();
const noteOf = root => join(git(root, 'rev-parse', '--absolute-git-dir'), 'axolithe-check-ui');

/** The fingerprint of the sources of the app in `root`, as they are on the disk. */
export async function fingerprint(root = ROOT) {
  // Le contenu sur disque, y compris les nouveaux fichiers. Les produits de compilation ne comptent pas.
  const paths = git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...PATHS);
  const hash = createHash('sha256');
  for (const path of paths.split('\0').filter(Boolean).sort()) {
    const bytes = await readFile(join(root, path));
    hash.update(path + '\0' + bytes.length + '\0').update(bytes);
  }
  return hash.digest('hex');
}

/**
 * Notes that the check passed on the sources of `print` (read before it began: what changes while it runs is not what
 * it went through). Whether it was written; without git, nothing is, and the check runs at each commit as before.
 */
export async function notePassed(print, root = ROOT) {
  try {
    await writeFile(noteOf(root), String(print));
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether the check already passed on what a commit of `root` takes: the sources on the disk are those it went
 * through, none of them is changed and left out of the commit, none is unknown to git.
 */
export async function passed(root = ROOT) {
  try {
    if (git(root, 'diff', '--name-only', '--', ...PATHS)) return false;
    if (git(root, 'ls-files', '--others', '--exclude-standard', '--', ...PATHS)) return false;
    return (await readFile(noteOf(root), 'utf8')).trim() === (await fingerprint(root));
  } catch {
    return false;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const done = await passed();
  if (done) console.log('Vérification de l’interface : déjà passée sur ce code, elle n’est pas rejouée.');
  process.exit(done ? 0 : 1);
}
