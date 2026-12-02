/**
 * (0.6.571) Makes the program of Moodix that is distributed: « Moodix.exe » at the root of the folder, the window of
 * desktop/ compiled for release. Run by who develops Moodix, on Windows, when desktop/ changed:
 *
 *   node desktop/release.mjs
 *
 * It needs Rust (cargo in the PATH, or its path in the variable CARGO). What it guarantees, and refuses to write
 * otherwise:
 * - nothing of the computer that compiled it stays in the program: the folders of cargo, of rustup and of this
 *   repository are renamed in what the compiler writes (--remap-path-prefix), and the result is read for the name
 *   of the user, of their folder and of this repository;
 * - its size stays under what an update accepts. A copy of Moodix already installed refuses a whole update as soon
 *   as one file of it passes 8 MiB (lib/update-archive.mjs, and the check of every version before): the program is
 *   refused here from 7.5 MiB, long before it could stop the updates of everyone;
 * - the libraries compiled into it are listed with their licences in desktop/CRATES.txt, written again each time,
 *   and none is under a GPL licence alone (DISTRIBUTION.md: no such code in Moodix).
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROGRAM = 'Moodix.exe';
export const LIMIT = 7.5 * 1024 * 1024;

/** What `bytes` keeps of `words` (paths, names), read as UTF-8 and as UTF-16, whatever their case. */
export function traces(bytes, words) {
  const found = [];
  for (const word of new Set(words.filter(word => word && word.length > 2)))
    for (const variant of new Set([word, word.replaceAll('\\', '/'), word.replaceAll('/', '\\')]))
      for (const encoding of ['utf8', 'utf16le'])
        for (const text of new Set([variant, variant.toLowerCase(), variant.toUpperCase()]))
          if (bytes.includes(Buffer.from(text, encoding)) && !found.includes(word)) found.push(word);
  return found;
}

/**
 * The libraries linked into the program, as « cargo tree --format "{p}|{l}" » names them, each once and sorted:
 * « name version — licence ». Left out: this program itself (named with its folder) and the macros, which only write code
 * while it compiles.
 */
export function crates(tree) {
  const lines = new Set();
  for (const line of tree.split(/\r?\n/)) {
    const [crate = '', licence = ''] = line.replace(/ \(\*\)/g, '').trim().split('|');
    if (!crate || /\(proc-macro\)|[\\/]/.test(crate)) continue;
    lines.add(`${crate.trim()} — ${licence.trim() || 'licence non déclarée'}`);
  }
  return [...lines].sort((a, b) => a.localeCompare(b, 'en'));
}
/** Those of `list` under a GPL licence with no other to choose (GPL, AGPL, LGPL). */
export const copyleft = list =>
  list.filter(line => {
    const licence = line.split(' — ')[1];
    return /GPL/i.test(licence) && !/\bOR\b|\//.test(licence);
  });

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const desktop = dirname(fileURLToPath(import.meta.url)),
    root = dirname(desktop),
    cargo = process.env.CARGO || 'cargo',
    cargoHome = process.env.CARGO_HOME || join(homedir(), '.cargo'),
    rustupHome = process.env.RUSTUP_HOME || join(homedir(), '.rustup'),
    target = process.env.CARGO_TARGET_DIR || join(desktop, 'target');
  if (process.platform !== 'win32') throw new Error('Moodix.exe se compile sous Windows.');
  // Renamed in everything the compiler writes: the folders of this computer the program would name.
  const remap = [
    [cargoHome, 'cargo'],
    [rustupHome, 'rustup'],
    [target, 'target'],
    [root, 'moodix'],
  ].map(([from, to]) => `--remap-path-prefix=${from}=${to}`);
  // « custom-protocol »: the build for distribution, as « tauri build » makes it (desktop/Cargo.toml).
  const built = spawnSync(cargo, ['build', '--release', '--features', 'custom-protocol'], {
    cwd: desktop,
    stdio: 'inherit',
    // Separated by this character, not by spaces: a folder may hold one.
    env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: remap.join('\x1f') },
  });
  if (built.error) throw new Error(`cargo n’a pas pu être lancé (${built.error.message}).`);
  if (built.status !== 0) process.exit(built.status ?? 1);
  const made = join(target, 'release', 'moodix-desktop.exe'),
    bytes = readFileSync(made),
    megabytes = (bytes.length / 1048576).toFixed(2);
  if (bytes.length > LIMIT)
    throw new Error(`Le programme pèse ${megabytes} Mio : au-delà de 7,5 Mio, trop près de ce qu’une mise à jour refuse.`);
  const user = userInfo().username,
    kept = traces(bytes, [homedir(), cargoHome, rustupHome, root, target, user.length > 2 ? `\\${user}\\` : '']);
  if (kept.length) throw new Error('Le programme garde des chemins de cet ordinateur : ' + kept.join(', '));
  const tree = spawnSync(
    cargo,
    ['tree', '--locked', '--features', 'custom-protocol', '--target', 'x86_64-pc-windows-msvc', '-e', 'normal'].concat(
      ['--prefix', 'none', '--format', '{p}|{l}'],
    ),
    { cwd: desktop, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  );
  if (tree.status !== 0) throw new Error('Liste des bibliothèques illisible : ' + String(tree.stderr).trim());
  const list = crates(tree.stdout),
    refused = copyleft(list);
  if (refused.length) throw new Error('Bibliothèques sous licence GPL, à retirer : ' + refused.join(' ; '));
  writeFileSync(
    join(desktop, 'CRATES.txt'),
    'Libraries compiled into Moodix.exe (Windows, x64), with the licence each declares.\n' +
      'Written by desktop/release.mjs each time the program is made; their sources are on https://crates.io.\n\n' +
      list.join('\n') +
      '\n',
  );
  copyFileSync(made, join(root, PROGRAM));
  console.log(
    `${PROGRAM} : ${megabytes} Mio (${statSync(join(root, PROGRAM)).size} octets), aucun chemin de cet ordinateur, ` +
      `${list.length} bibliothèques listées dans desktop/CRATES.txt.`,
  );
}
