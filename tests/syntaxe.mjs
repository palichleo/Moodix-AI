/**
 * (21/12) Chaque fichier de la page se lit : une déclaration en double (deux `function keepFilm`) passait les essais,
 * qui n'en prennent que des morceaux, et la page entière ne se chargeait plus. `node --check` le voit.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const page = new URL('../public/', import.meta.url);

test('chaque fichier de la page se lit sans erreur de syntaxe', () => {
  const fichiers = readdirSync(page).filter(nom => /\.(m?js)$/.test(nom));
  assert.ok(fichiers.includes('app.js'));
  for (const nom of fichiers) {
    try {
      execFileSync(process.execPath, ['--check', join(page.pathname.replace(/^\/([A-Za-z]:)/, '$1'), nom)], { stdio: 'pipe' });
    } catch (erreur) {
      assert.fail(`${nom} : ${String(erreur.stderr).split('\n').slice(0, 4).join(' ')}`);
    }
  }
});
