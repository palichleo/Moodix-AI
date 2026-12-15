// Compare la disponibilité de chaque workflow livré sur un vrai dossier de modèles : l'ancien catalogue
// (lib/native-workflows.mjs, lib/generation-assets.mjs, les dossiers de lib/generation-service.mjs par défaut) contre
// moodix-models. En-têtes seulement ; le registre de l'ancien code est écrit dans le dossier de travail, jamais à côté
// des modèles. La machine est dite prête pour chaque famille : seule la présence des bons fichiers décide.
//
//   node rust/outils/comparer-disponibilite.mjs <programme disponibilite> <dossier des modèles> <dossier de travail>

import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [programme, modeles, travail] = process.argv.slice(2);
const racine = resolve(import.meta.dirname, '..', '..');
const lib = name => pathToFileURL(join(racine, 'lib', name)).href;
const { GenerationAssets, shippedFiles } = await import(lib('generation-assets.mjs'));
const { NativeWorkflowCatalog } = await import(lib('native-workflows.mjs'));
const { families } = await import(lib('families.mjs'));
const { namesFor } = await import(lib('model-tree.mjs'));

const utilisateur = join(travail, 'workflow');
rmSync(travail, { recursive: true, force: true });
mkdirSync(utilisateur, { recursive: true });

// Les dossiers de generation-service.mjs, réglages par défaut, le dossier des modèles étant celui de Moodix.
const nommes = name => [...new Set(namesFor(name).map(other => join(modeles, other)))];
const foldersOf = (family, role) => {
  if (role === 'lora') return nommes('loras');
  const spec = families()[family]?.components[role];
  return spec ? nommes(spec.folder) : [];
};
const searchFolders = () => {
  const folders = foldersOf('', 'lora');
  for (const manifest of Object.values(families()))
    for (const role of Object.keys(manifest.components)) folders.push(...foldersOf(manifest.family, role));
  return [...new Set(folders)];
};
const builtin = join(racine, 'runner', 'workflows');
let shipped;
const assets = new GenerationAssets(join(travail, 'generation-assets.json'), {
  roots: () => [...searchFolders(), modeles, modeles],
  folder: foldersOf,
  shipped: () => (shipped ??= shippedFiles(builtin, join(racine, 'runner', 'downloads.json')).catch(() => null)),
});
const capabilities = Object.fromEntries(Object.keys(families()).map(name => [name, true]));
const ancienne = await new NativeWorkflowCatalog(utilisateur, { assets, builtin, capabilities }).list();
const nouvelle = JSON.parse(execFileSync(programme, [modeles, join(travail, 'workflow-rust')], { encoding: 'utf8', maxBuffer: 1 << 28 }));

const dit = workflow => ({
  ready: workflow.ready,
  kind: workflow.unavailableKind ?? '',
  reason: workflow.unavailableReason ?? '',
  automatic: workflow.automatic ?? null,
});
let pareils = 0;
const compte = liste => ({
  prets: liste.filter(w => w.ready).length,
  fichiers: liste.filter(w => w.unavailableKind === 'files').length,
  autres: liste.filter(w => !w.ready && w.unavailableKind !== 'files').length,
});
for (const ancien of ancienne) {
  const nouveau = nouvelle.find(w => w.id === ancien.id);
  const pareil = nouveau && JSON.stringify(dit(ancien)) === JSON.stringify(dit(nouveau));
  if (pareil) pareils++;
  console.log(
    `${pareil ? 'pareil ' : 'ÉCART  '} ${ancien.name.padEnd(36)} ${ancien.ready ? 'prêt' : 'indisponible : ' + ancien.unavailableReason}` +
      (pareil ? '' : `\n         nouveau : ${nouveau ? (nouveau.ready ? 'prêt' : nouveau.unavailableReason) : 'absent'}`),
  );
}
console.log(`\n${pareils} / ${ancienne.length} workflows : même disponibilité, même raison, mêmes fichiers pris d'office.`);
console.log('ancien  :', JSON.stringify(compte(ancienne)));
console.log('nouveau :', JSON.stringify(compte(nouvelle)));
process.exitCode = pareils === ancienne.length && nouvelle.length === ancienne.length ? 0 : 1;
