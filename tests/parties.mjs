/**
 * Les parties de la page (app.js, `moodix`) : ce que chacune demande aux autres existe, une seule fois. Un nom qui manque ne se voyait
 * qu'au moment où un bouton s'en servait, et deux parties qui rendent le même nom se remplaceraient sans un mot.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const lire = async nom => (await readFile(new URL('../public/' + nom, import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
const sansCommentaires = texte => texte.replace(/\/\*[^]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
/** Les noms d'une liste écrite « { a, b, c: d } », sans ses commentaires. */
const noms = liste =>
  sansCommentaires(liste)
    .split(',')
    .map(un => un.trim().split(':')[0])
    .filter(Boolean);

const app = await lire('app.js'),
  ordre = noms(app.match(/for \(const partie of \[([^\]]+)\]\)/)[1]),
  modules = new Map();
for (const [, importes, module] of app.matchAll(/^import \{ ([^}]+) \} from '\.\/([^']+)';/gm)) {
  const source = await lire(module),
    nom = source.match(/^export function (\w+)\(moodix\) \{$/m)?.[1];
  if (nom && noms(importes).includes(nom))
    modules.set(nom, {
      module,
      source,
      recoit: noms(source.match(/^ {2}const \{([^}]*)\} = moodix;$/m)?.[1] ?? ''),
      rend: noms(source.match(/^ {2}return \{([^}]*)\};\n\}\n$/m)?.[1] ?? ''),
    });
}
/** Ce que la page a d'elle-même, puis ce qu'elle pose une fois les parties prêtes. */
const outils = noms(app.match(/^const moodix = \{\n([^}]*)\};$/m)[1]),
  poses = [...app.matchAll(/moodix\.(\w+) = /g)].map(([, nom]) => nom);

test('chaque partie de la page est posée, et rend quelque chose', () => {
  assert.ok(ordre.length > 30, 'les parties sont bien lues');
  assert.deepEqual([...modules.keys()].sort(), [...ordre].sort());
  for (const { module, rend } of modules.values()) assert.ok(rend.length, module);
});

test('ce qu’une partie reçoit en tête existe déjà quand elle est posée', () => {
  const connus = new Set(outils);
  for (const nom of ordre) {
    const { module, recoit, rend } = modules.get(nom);
    assert.deepEqual(recoit.filter(un => !connus.has(un)), [], module);
    for (const un of rend) connus.add(un);
  }
});

test('ce qu’une partie demande plus tard, ou que la page prend, est rendu par une autre', () => {
  const connus = new Set([...outils, ...poses, ...[...modules.values()].flatMap(({ rend }) => rend)]);
  for (const { module, source } of [...modules.values(), { module: 'app.js', source: app }])
    assert.deepEqual([...sansCommentaires(source).matchAll(/(?<!')\bmoodix\.(\w+)/g)].map(([, nom]) => nom).filter(un => !connus.has(un)), [], module);
  assert.deepEqual(noms(app.match(/^const \{\n([^}]*)\} = moodix;$/m)[1]).filter(un => !connus.has(un)), []);
});

test('un nom n’est rendu que par une partie', () => {
  const tous = [...outils, ...new Set(poses), ...[...modules.values()].flatMap(({ rend }) => rend)];
  assert.deepEqual(tous.filter((un, rang) => tous.indexOf(un) !== rang), []);
});
