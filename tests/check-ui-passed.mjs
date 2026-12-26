import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fingerprint, notePassed, passed } from '../scripts/check-ui-passed.mjs';

const read = async name => (await readFile(new URL('../' + name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');

test('the check of the interface is not run twice on the same code (0.6.876)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'axolithe-passed-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    for (const folder of ['public', 'scripts', 'rust', 'rust/crates', 'runner']) await mkdir(join(root, folder));
    await writeFile(join(root, 'package.json'), '{"version":"0.0.1"}\n');
    await writeFile(join(root, 'public', 'page.css'), 'a { color: red; }\n');
    await writeFile(join(root, 'rust', 'crates', 'modele.rs'), 'export const a = 1;\n');
    await writeFile(join(root, 'scripts', 'b.mjs'), 'export const b = 2;\n');
    await writeFile(join(root, 'rust', 'crates', 'serveur.rs'), 'fn main() {}\n');
    git('init', '-q');
    git('config', 'user.email', 'essai@example.invalid');
    git('config', 'user.name', 'Essai');
    git('config', 'core.autocrlf', 'false');
    git('add', '.');
    git('commit', '-q', '-m', 'un');
    // Never gone through: it must run.
    assert.equal(await passed(root), false);
    // Gone through on these very sources: not a second time.
    const print = await fingerprint(root);
    assert.equal(await notePassed(print, root), true);
    assert.equal(await passed(root), true);
    for (const file of ['rust/crates/serveur.rs', 'rust/Cargo.lock', 'runner/moteur.py', 'scripts/b.mjs']) {
      const prior = await fingerprint(root);
      await writeFile(join(root, file), 'changé\n');
      git('add', file);
      assert.notEqual(await fingerprint(root), prior, file);
      assert.equal(await passed(root), false, file);
      await notePassed(await fingerprint(root), root);
      assert.equal(await passed(root), true, file);
    }
    // A source changed and staged since: the fingerprint is another one.
    await writeFile(join(root, 'public', 'page.css'), 'a { color: blue; }\n');
    git('add', '.');
    assert.equal(await passed(root), false);
    // Gone through again on it, then a change left out of the commit: what is committed is not what was gone through.
    assert.equal(await notePassed(await fingerprint(root), root), true);
    assert.equal(await passed(root), true);
    await writeFile(join(root, 'rust', 'crates', 'modele.rs'), 'export const a = 3;\n');
    assert.equal(await notePassed(await fingerprint(root), root), true);
    assert.equal(await passed(root), false);
    git('add', '.');
    assert.equal(await passed(root), true);
    // A file of the app unknown to git: the page it was checked with is not the one committed.
    await writeFile(join(root, 'public', 'new.css'), 'b { color: red; }\n');
    assert.equal(await notePassed(await fingerprint(root), root), true);
    assert.equal(await passed(root), false);
    // What was read before the check began is what is noted: a change made while it ran is not covered.
    git('add', '.');
    const before = await fingerprint(root);
    await writeFile(join(root, 'rust', 'crates', 'serveur.rs'), '// server, changed while the check ran\n');
    git('add', '.');
    assert.equal(await notePassed(before, root), true);
    assert.equal(await passed(root), false);
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('the check notes what it went through, and the commit asks before running it again (0.6.876)', async () => {
  const [check, hook] = await Promise.all(['scripts/check-ui.mjs', '.githooks/pre-commit'].map(read));
  assert.ok(check.includes("import { fingerprint, notePassed } from './check-ui-passed.mjs';"));
  // Read before the browser is started; noted only when every step passed, never by a measure of fluidity.
  assert.match(check, /const CHECKED = process\.env\.AXOLITHE_CHECK_SERVEUR \? null : await fingerprint\(\)\.catch\(\(\) => null\);/);
  // (0.6.877) Nor after a measure of the styles or of the rules: neither is the check a commit asks for.
  // (23/12) Nor by one part alone (`others`), nor when a source changed while the parts went on.
  assert.match(check, /if \(!FLUIDITY && !STYLES && !RULES && others && CHECKED && \(await fingerprint\(\)\.catch\(\(\) => null\)\) === CHECKED\) await notePassed\(CHECKED\);\n {2}await finish\(0\);\n\} catch/);
  assert.match(check, /const others = SEULE \? null : lancer\(/);
  assert.match(hook, /node scripts\/check-ui-passed\.mjs \|\| node scripts\/check-ui\.mjs \|\| exit 1/);
  // Le contrôle du paquet est celui de l'installeur qui l'ouvrira.
  assert.match(hook, /cargo test .* -p axolithe-setup --lib \|\| exit 1/);
});

test('le contrôle utilise le programme Rust même sans le serveur historique', async () => {
  const [check, stamp, hook] = await Promise.all(['scripts/check-ui.mjs', 'scripts/check-ui-passed.mjs', '.githooks/pre-commit'].map(read));
  for (const source of [check, stamp]) assert.doesNotMatch(source, /(?:from |import\()['"]\.\.\/lib\//);
  assert.doesNotMatch(check, /createApplication|\.\.\/server\.mjs/);
  assert.match(check, /AXOLITHE_COFFRE: 'memoire'/);
  assert.match(check, /AXOLITHE_CONFIGURATION: join\(data, 'configuration'\)/);
  assert.match(check, /'--models-dir', join\(data, 'models'\)/);
  assert.match(check, /essai\/studio/);
  assert.match(hook, /rust\/crates\//);
});
