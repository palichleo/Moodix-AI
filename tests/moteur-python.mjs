import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Le moteur de création est en Python, et aucun essai d'ici ne le lance : ils ont de faux moteurs. Une apostrophe de
// trop dans une phrase suffit pourtant à l'empêcher de démarrer (26/12, 0.7.351 : quatre fichiers coupés par un
// changement de nom, plus une création possible, et tous les essais au vert). Ses textes et ses parenthèses se ferment :
// relu ici, sans Python.
const depot = fileURLToPath(new URL('..', import.meta.url)),
  fichiers = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z', '*.py'], {
    cwd: depot,
    encoding: 'utf8',
  })
    .split('\0')
    .filter(nom => nom && existsSync(join(depot, nom)));

/** Le premier texte, ou la première parenthèse, qui ne se ferme pas dans `code` ; vide quand tout se ferme. */
function ouvert(code) {
  const attendues = [];
  let ligne = 1;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if (c === '\n') ligne++;
    else if (c === '#') while (i + 1 < code.length && code[i + 1] !== '\n') i++;
    else if (c === '"' || c === "'") {
      const longue = code.startsWith(c.repeat(3), i),
        fin = longue ? c.repeat(3) : c,
        debut = ligne;
      for (i += fin.length; !code.startsWith(fin, i); i++) {
        if (i >= code.length || (code[i] === '\n' && !longue)) return `ligne ${debut} : un texte`;
        if (code[i] === '\\') i++;
        if (code[i] === '\n') ligne++;
      }
      i += fin.length - 1;
    } else if ('([{'.includes(c)) attendues.push([')]}'['([{'.indexOf(c)], ligne]);
    else if (')]}'.includes(c) && attendues.pop()?.[0] !== c) return `ligne ${ligne} : « ${c} »`;
  }
  return attendues.length ? `ligne ${attendues.at(-1)[1]} : une parenthèse` : '';
}

test('chaque fichier Python du moteur se lit', () => {
  assert.ok(fichiers.length > 100, `${fichiers.length} fichiers`);
  const lire = nom => ouvert(readFileSync(join(depot, nom), 'utf8').replaceAll('\r\n', '\n'));
  assert.deepEqual(
    fichiers.map(nom => `${nom}, ${lire(nom)}`).filter(dit => !dit.endsWith(', ')),
    [],
  );
});

test('une apostrophe de trop se voit, un texte bien fermé passe', () => {
  assert.equal(ouvert("dit(\n    'Le moteur d'Axolithe a besoin de ce fichier.'\n)\n"), 'ligne 2 : un texte');
  assert.equal(ouvert('dit("un, deux)\n'), 'ligne 1 : un texte');
  assert.equal(ouvert('"""Un texte\nd\'ici, jamais fermé.\n'), 'ligne 1 : un texte');
  assert.equal(ouvert('dit([1, 2)\n'), 'ligne 1 : « ) »');
  assert.equal(ouvert('dit(\n  1,\n'), 'ligne 1 : une parenthèse');
  const ferme = [
    '# d\'ici (sans fin',
    '"""L\'aide : \\""" encore.',
    '"""',
    'a = \'l\\\'eau\' + "l\'eau" + f\'{b["c"]}\' + r\'\\d\'',
    "d = 'une \\\nsuite'",
  ];
  assert.equal(ouvert(ferme.join('\n')), '');
});
