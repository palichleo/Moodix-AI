// Compare les passages dédiés du modèle de chat, l'ancien code (lib/, public/) contre moodix-agent, au caractère
// près, sur une large grille de cas : les demandes (texte et format exigé) et la lecture des réponses.
//
//   node rust/outils/comparer-passages.mjs <programme passages> <dossier de travail>
//
// <programme passages> : rust/target/debug/examples/passages(.exe) (cargo build -p moodix-agent --example passages).
// Dit, fonction par fonction, le nombre de cas et de différences, puis les premières différences en entier.
// Un texte coupé au milieu d'un émoji garde chez JavaScript une moitié seule, que JSON.stringify écrit `\ud83c` et
// que le modèle lit comme un caractère inconnu : Rust écrit « � » ; les deux sont comparés ainsi (toWellFormed).

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [programme, travail] = process.argv.slice(2);
if (!programme || !travail) {
  console.error('node rust/outils/comparer-passages.mjs <programme passages> <dossier de travail>');
  process.exit(2);
}
const racine = resolve(import.meta.dirname, '..', '..');
const module = async chemin => import(pathToFileURL(join(racine, chemin)).href);
const { grille } = await import(pathToFileURL(join(import.meta.dirname, 'passages-grille.mjs')).href);

const cas = await grille(module);
mkdirSync(travail, { recursive: true });
const fichierCas = join(travail, 'cas.json'),
  fichierSorties = join(travail, 'sorties.json');
writeFileSync(fichierCas, JSON.stringify(cas.map(({ f, a }) => ({ f, a }))));
execFileSync(programme, [fichierCas, fichierSorties], { stdio: 'inherit', maxBuffer: 1 << 30 });
const sorties = JSON.parse(readFileSync(fichierSorties, 'utf8'));
if (sorties.length !== cas.length) throw new Error(`${sorties.length} sorties pour ${cas.length} cas`);

/** Une valeur comme la lit un JSON bien formé : clés dans leur ordre, demi-caractères devenus « � ». */
const forme = value => JSON.stringify(value === undefined ? null : value, (_key, item) => (typeof item === 'string' ? item.toWellFormed() : item));

const parFonction = new Map(),
  differences = [];
cas.forEach(({ f, attendu }, rang) => {
  const compte = parFonction.get(f) ?? { cas: 0, differences: 0 };
  compte.cas++;
  const ancien = forme(attendu),
    nouveau = forme(sorties[rang]);
  if (ancien !== nouveau) {
    compte.differences++;
    differences.push({ f, a: cas[rang].a, ancien, nouveau });
  }
  parFonction.set(f, compte);
});
let total = 0,
  ecarts = 0;
for (const [f, { cas: n, differences: d }] of parFonction) {
  console.log(`${f.padEnd(26)} ${String(n).padStart(6)} cas, ${d} différence${d > 1 ? 's' : ''}`);
  total += n;
  ecarts += d;
}
console.log(`\nEn tout : ${total} cas, ${ecarts} différence${ecarts > 1 ? 's' : ''}.`);
for (const { f, a, ancien, nouveau } of differences.slice(0, 8)) {
  console.log(`\n--- ${f} ${JSON.stringify(a).slice(0, 400)}`);
  // Le premier caractère qui diffère, et ce qui l'entoure.
  let at = 0;
  while (at < ancien.length && ancien[at] === nouveau[at]) at++;
  console.log(`ancien  : …${ancien.slice(Math.max(0, at - 120), at + 200)}`);
  console.log(`nouveau : …${nouveau.slice(Math.max(0, at - 120), at + 200)}`);
}
process.exit(ecarts ? 1 : 0);
