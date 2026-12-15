// Compare la lecture des modèles de l'ancien serveur (lib/) et de moodix-models, sur de vrais fichiers, en-têtes
// seulement : rien n'est chargé ni écrit à côté des modèles.
//
//   node rust/outils/comparer-modeles.mjs <programme comparer> <dossier des modèles> <dossier de travail>
//
// <programme comparer> : rust/target/…/examples/comparer_modeles(.exe) (cargo build -p moodix-models --example comparer_modeles).
// Dit, champ par champ, combien de fichiers donnent la même chose ; puis le placement de chaque modèle qwen4exp
// sur une grille de cartes, de mémoires vives, de contextes, de projecteurs et d'essais.

import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [programme, dossier, travail] = process.argv.slice(2);
const racine = resolve(import.meta.dirname, '..', '..');
const lib = name => pathToFileURL(join(racine, 'lib', name)).href;

// `inspect` de lib/gguf.mjs n'est pas exporté : une copie qui l'exporte, dans le dossier de travail.
const copie = join(travail, 'gguf-inspect.mjs');
writeFileSync(copie, readFileSync(join(racine, 'lib', 'gguf.mjs'), 'utf8') + '\nexport { inspect };\n');
const { inspect } = await import(pathToFileURL(copie).href);
const { modelLayout } = await import(lib('gguf-layout.mjs'));
const { modelHeader } = await import(lib('llm-profiles.mjs'));
const { describeModelFile } = await import(lib('model-files.mjs'));
const { llmFacts } = await import(lib('llm-facts.mjs'));
const { moePlacement } = await import(lib('moe-placement.mjs'));
const { createHash } = await import('node:crypto');

function fichiers(ici) {
  const trouves = [];
  for (const entree of readdirSync(ici, { withFileTypes: true })) {
    const chemin = join(ici, entree.name);
    if (entree.isDirectory()) trouves.push(...fichiers(chemin));
    else if (/\.(gguf|safetensors)$/i.test(entree.name)) trouves.push(chemin);
  }
  return trouves.sort();
}

const erreur = error => ({ error: error.message });
async function ancien(chemin) {
  const layout = await modelLayout(chemin);
  const header = await modelHeader(chemin);
  let mtp;
  try {
    const lu = await inspect(chemin);
    mtp = !lu ? '' : lu.header ? { header: createHash('sha256').update(lu.header).digest('hex'), override: '' } : { override: lu.override };
  } catch (error) {
    mtp = erreur(error);
  }
  let describe;
  try {
    describe = await describeModelFile(chemin, { shapes: true });
  } catch (error) {
    describe = erreur(error);
  }
  return {
    path: chemin,
    layout: layout && { ...layout, tensors: Object.fromEntries(layout.tensors) },
    header: header && { architecture: header.architecture, metadata: header.metadata, size: header.size },
    mtp,
    describe,
    facts: await llmFacts(chemin),
  };
}

/** Les mêmes valeurs, objets comparés sans tenir compte de l'ordre des clés (sauf `kinds`, une liste). */
function egal(a, b) {
  if (Array.isArray(a) || Array.isArray(b))
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => egal(x, b[i]));
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const cles = Object.keys(a);
    return cles.length === Object.keys(b).length && cles.every(cle => Object.hasOwn(b, cle) && egal(a[cle], b[cle]));
  }
  return a === b;
}

const tous = fichiers(dossier);
const nouveaux = execFileSync(programme, ['fichiers', ...tous], { maxBuffer: 1 << 30, encoding: 'utf8' })
  .trim()
  .split('\n')
  .map(ligne => JSON.parse(ligne));
const champs = ['layout', 'header', 'mtp', 'describe', 'facts'];
const pareils = Object.fromEntries(champs.map(champ => [champ, 0]));
const ecarts = [];
let octets = 0;
for (const [rang, chemin] of tous.entries()) {
  const vieux = await ancien(chemin),
    neuf = nouveaux[rang];
  octets += statSync(chemin).size;
  for (const champ of champs) {
    if (egal(vieux[champ], neuf[champ])) pareils[champ]++;
    else ecarts.push({ chemin, champ, ancien: JSON.stringify(vieux[champ])?.slice(0, 400), nouveau: JSON.stringify(neuf[champ])?.slice(0, 400) });
  }
}
console.log(`${tous.length} fichiers (${(octets / 1e9).toFixed(1)} Go) :`);
for (const champ of champs) console.log(`  ${champ} : ${pareils[champ]} pareils sur ${tous.length}`);
const genres = {};
for (const neuf of nouveaux) {
  const genre = neuf.describe?.container ?? 'refusé';
  genres[genre] = (genres[genre] ?? 0) + 1;
}
console.log('  lus comme :', JSON.stringify(genres));
console.log('  MTP :', JSON.stringify(nouveaux.map(neuf => (typeof neuf.mtp === 'string' ? 'rien' : Object.keys(neuf.mtp).join('+'))).reduce((compte, cle) => ({ ...compte, [cle]: (compte[cle] ?? 0) + 1 }), {})));
for (const ecart of ecarts.slice(0, 10)) console.log('ÉCART', JSON.stringify(ecart));

// Le placement de chaque modèle qwen4exp (un modèle coupé : par son premier morceau).
const MIB = 1024 ** 2,
  GIB = 1024 ** 3;
const cartes = [null];
for (const total of [4096, 6144, 8192, 12282, 16384, 24576, 32768, 49152])
  for (const part of [0.6, 0.9]) cartes.push({ total: total * MIB, free: Math.round(total * part) * MIB });
const memoires = [null];
for (const total of [8, 16, 32, 64, 128]) for (const part of [0.4, 0.7]) memoires.push({ total: total * GIB, free: total * part * GIB });
const grille = [];
for (const card of cartes)
  for (const ram of memoires)
    for (const contextSize of [4096, 8192, 32768, 65536, 131072, 262144])
      for (const projectorSize of [0, 899283200])
        for (const gpuLayers of [0, 999])
          for (const attempt of [0, 1, 2]) grille.push({ card, ram, contextSize, projectorSize, gpuLayers, attempt });
const fichierGrille = join(travail, 'grille.json');
writeFileSync(fichierGrille, JSON.stringify(grille));
const modeles = nouveaux.filter(neuf => neuf.layout?.architecture === 'qwen4exp' && !/-0000[2-9]-of-/.test(neuf.path));
let cas = 0,
  memes = 0;
const sortes = {};
for (const modele of modeles) {
  const layout = await modelLayout(modele.path);
  const lignes = execFileSync(programme, ['placement', modele.path, fichierGrille], { maxBuffer: 1 << 30, encoding: 'utf8' })
    .trim()
    .split('\n');
  grille.forEach((un, rang) => {
    const vieux = JSON.stringify(moePlacement(layout, un)),
      neuf = JSON.stringify(JSON.parse(lignes[rang]));
    cas++;
    if (vieux === neuf) memes++;
    else if (Object.keys(sortes).length < 5) sortes[`${modele.path} ${JSON.stringify(un)}`] = { ancien: vieux, nouveau: neuf };
    const sorte = /tout le modèle/.test(vieux) ? 'carte' : /gardés/.test(vieux) ? 'cache' : /processeur seul/.test(vieux) ? 'processeur' : /llama\.cpp/.test(vieux) ? 'llama.cpp' : 'couches';
    sortes[sorte] = (sortes[sorte] ?? 0) + 1;
  });
}
console.log(`placement : ${modeles.length} modèles qwen4exp × ${grille.length} cas = ${cas} ; identiques au caractère près : ${memes}`);
console.log('  répartition :', JSON.stringify(Object.fromEntries(Object.entries(sortes).filter(([, v]) => typeof v === 'number'))));
for (const [cle, valeur] of Object.entries(sortes)) if (typeof valeur !== 'number') console.log('ÉCART', cle, JSON.stringify(valeur));
