/**
 * Les parties de la page (app.js, `axolithe`) et celles du Studio (studio.mjs, `studio`) : ce que chacune demande aux autres existe, une seule fois. Un nom qui manque ne se voyait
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

/** Les parties que `fichier` pose l'une après l'autre ; `objet` : ce qu'elles se donnent. */
async function branchement(fichier, objet) {
  const source = await lire(fichier),
    ordre = noms(source.match(/for \(const partie of \[([^\]]+)\]\)/)[1]),
    modules = new Map();
  for (const [, importes, module] of source.matchAll(/^import \{ ([^}]+) \} from '\.\/([^']+)';/gm)) {
    const texte = await lire(module),
      nom = texte.match(new RegExp(`^export function (\\w+)\\(${objet}\\) \\{$`, 'm'))?.[1];
    if (nom && noms(importes).includes(nom))
      modules.set(nom, {
        module,
        source: texte,
        recoit: noms(texte.match(new RegExp(`^ {2}const \\{([^}]*)\\} = ${objet};$`, 'm'))?.[1] ?? ''),
        rend: noms(texte.match(/^ {2}return \{([^}]*)\};\n\}\n$/m)?.[1] ?? ''),
      });
  }
  /** Ce qu'il a de lui-même, puis ce qu'il pose une fois les parties prêtes. */
  const outils = noms(source.match(new RegExp(`^ *const ${objet} = \\{\n([^}]*)\\};$`, 'm'))[1]),
    poses = [...source.matchAll(new RegExp(`(?<![\\w.])${objet}\\.(\\w+) = `, 'g'))].map(([, nom]) => nom),
    pris = noms(source.match(new RegExp(`^ *const \\{\n([^}]*)\\} = ${objet};$`, 'm'))[1]),
    demande = texte => [...sansCommentaires(texte).matchAll(new RegExp(`(?<![\\w.'])${objet}\\.(\\w+)`, 'g'))].map(([, nom]) => nom);
  return { fichier, source, ordre, modules, outils, poses, pris, demande };
}
const TOUS = [await branchement('app.js', 'axolithe'), await branchement('studio.mjs', 'studio')];

test('chaque partie est posée, et rend quelque chose', () => {
  for (const { fichier, ordre, modules } of TOUS) {
    assert.ok(ordre.length > 30, 'les parties sont bien lues : ' + fichier);
    assert.deepEqual([...modules.keys()].sort(), [...ordre].sort());
    for (const { module, rend } of modules.values()) assert.ok(rend.length, module);
  }
});

test('ce qu’une partie reçoit en tête existe déjà quand elle est posée', () => {
  for (const { ordre, modules, outils } of TOUS) {
    const connus = new Set(outils);
    for (const nom of ordre) {
      const { module, recoit, rend } = modules.get(nom);
      assert.deepEqual(recoit.filter(un => !connus.has(un)), [], module);
      for (const un of rend) connus.add(un);
    }
  }
});

test('ce qu’une partie demande plus tard, ou que la page prend, est rendu par une autre', () => {
  for (const { fichier, source, modules, outils, poses, pris, demande } of TOUS) {
    const connus = new Set([...outils, ...poses, ...[...modules.values()].flatMap(({ rend }) => rend)]);
    for (const { module, source: texte } of [...modules.values(), { module: fichier, source }])
      assert.deepEqual(demande(texte).filter(un => !connus.has(un)), [], module);
    assert.deepEqual(pris.filter(un => !connus.has(un)), []);
  }
});

test('un nom n’est rendu que par une partie', () => {
  for (const { modules, outils, poses } of TOUS) {
    const tous = [...outils, ...new Set(poses), ...[...modules.values()].flatMap(({ rend }) => rend)];
    assert.deepEqual(tous.filter((un, rang) => tous.indexOf(un) !== rang), []);
  }
});

test('ce que les parties du Studio lisent de son état y est', () => {
  const { source, modules } = TOUS[1],
    connus = new Set([...source.match(/^ {2}const etat = \{\n([^]*?)^ {2}\};$/m)[1].matchAll(/^ {4}(\w+):/gm)].map(([, nom]) => nom));
  assert.ok(connus.size > 50, 'l’état est bien lu');
  const lus = texte => [...sansCommentaires(texte).matchAll(/(?<![\w.])etat\.(\w+)/g)].map(([, nom]) => nom);
  for (const { module, source: texte } of [...modules.values(), { module: 'studio.mjs', source }])
    assert.deepEqual(lus(texte).filter(un => !connus.has(un)), [], module);
});
