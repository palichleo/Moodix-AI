// Les prix des créations cloud, l'ancien serveur contre le nouveau, sur une grille de modèles, de durées, de formats,
// de résolutions et d'entrées, avec les catalogues de tests/fixtures/cloud-*.json : le prix (au bit près), le
// détail, le libellé de la carte, le montant affiché, la durée, la résolution et le format qui partent, les notes.
//
//   node rust/outils/comparer-prix-cloud.mjs            (compile et lance l'exemple `prix_cloud` de moodix-create)
//
// Aucun appel réseau : les catalogues sont lus des fichiers, les modèles faits par les mêmes fonctions qu'en direct.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import openrouter, { imageModel, speechModel, videoModel } from '../../lib/cloud/providers/openrouter.mjs';
import runware, { indexModel, schemaModel } from '../../lib/cloud/providers/runware.mjs';
import { CloudCreations, priceLabel } from '../../lib/cloud/creations.mjs';
import { dollars } from '../../lib/cloud/ledger.mjs';

const ici = dirname(fileURLToPath(import.meta.url)),
  depot = join(ici, '..', '..'),
  lire = nom => JSON.parse(readFileSync(join(depot, 'tests', 'fixtures', nom), 'utf8'));

const lu = lire('cloud-openrouter-catalog.json');
const modelesOpenRouter = [
  ...lu.videos.data.map(videoModel).filter(Boolean),
  ...lu.images.data.map(model => imageModel(model, lu.endpoints[model.id]?.endpoints ?? null)),
  ...lu.models.data.map(speechModel).filter(Boolean),
];
const rw = lire('cloud-runware-catalog.json');
const modelesRunware = rw.index
  .map(item => (rw.schemas[item.id] ? schemaModel(item, rw.schemas[item.id]) : null) ?? indexModel(item))
  .filter(Boolean);

// La grille : chaque modèle, chaque verbe qu'il fait, avec et sans durée, format, résolution, entrées.
const DUREES = [undefined, 1, 2, 3, 4, 4.5, 5, 6, 7, 8, 9.95, 10, 12, 15, 20, '6', 0, -3];
const FORMATS = [undefined, '16:9', '9:16', '1:1', '21:9', '4:3', '5:2', ''];
const ENTREES = {
  create_video: [{}, { start_image: { image: 0 } }, { start_image: { image: 0 }, end_image: { image: 1 } }, { reference: [{ image: 0 }, { image: 1 }] }],
  create_image: [{}, { source: { image: 0 } }, { source: { image: 0 }, reference: [{ image: 1 }, { image: 2 }] }],
  create_audio: [{}],
};
const grille = [];
for (const [catalogue, modeles] of [['openrouter', modelesOpenRouter], ['runware', modelesRunware]])
  for (const modele of modeles)
    for (const verbe of Object.keys(modele.uses))
      for (const duree of DUREES)
        for (const format of FORMATS)
          for (const entrees of ENTREES[verbe] ?? [{}])
            grille.push({
              id: grille.length,
              catalogue,
              modele: modele.providerModel,
              verbe,
              arguments: {
                prompt: 'Moodix',
                ...(duree !== undefined ? { duration: duree } : {}),
                ...(format !== undefined ? { format } : {}),
                ...entrees,
              },
            });

// L'ancien serveur.
const cloud = new CloudCreations({ dataDir: mkdtempSync(join(tmpdir(), 'moodix-prix-')) });
const anciens = grille.map(cas => {
  const modeles = cas.catalogue === 'openrouter' ? modelesOpenRouter : modelesRunware,
    fournisseur = cas.catalogue === 'openrouter' ? openrouter : runware,
    modele = modeles.find(item => item.providerModel === cas.modele),
    demande = cloud.requestOf(cas.verbe, cas.arguments, modele),
    estimation = fournisseur.estimate(modele, demande);
  const bits = value => {
    const vue = new DataView(new ArrayBuffer(8));
    vue.setFloat64(0, value);
    return [...new Uint8Array(vue.buffer)].map(octet => octet.toString(16).padStart(2, '0')).join('');
  };
  return {
    cas: cas.id,
    secondes: demande.seconds,
    resolution: demande.resolution ?? null,
    format: demande.format ?? null,
    notes: demande.notes,
    usd: estimation ? bits(estimation.usd) : null,
    max: estimation ? estimation.max : null,
    detail: estimation ? estimation.detail : null,
    libelle: estimation ? priceLabel(estimation, modele, demande) : null,
    dollars: estimation ? dollars(estimation.usd) : null,
  };
});

// Le nouveau.
const dossier = mkdtempSync(join(tmpdir(), 'moodix-prix-grille-'));
writeFileSync(join(dossier, 'grille.json'), JSON.stringify(grille));
const lance = spawnSync(
  'cargo',
  ['run', '-q', '-p', 'moodix-create', '--example', 'prix_cloud', '--', join(dossier, 'grille.json')],
  { cwd: join(depot, 'rust'), encoding: 'utf8', maxBuffer: 1 << 28 },
);
rmSync(dossier, { recursive: true, force: true });
if (lance.status !== 0) throw new Error(lance.stderr);
const nouveaux = lance.stdout.trim().split('\n').map(ligne => JSON.parse(ligne));

const compte = { cas: grille.length, prix: 0, prixIdentiques: 0, sansPrix: 0, ecarts: [] };
for (const [rang, ancien] of anciens.entries()) {
  const nouveau = nouveaux[rang];
  if (ancien.usd === null) compte.sansPrix++;
  else compte.prix++;
  if (ancien.usd !== null && ancien.usd === nouveau.usd) compte.prixIdentiques++;
  for (const cle of Object.keys(ancien)) {
    const [a, b] = [ancien[cle], nouveau[cle]];
    const pareil = typeof a === 'number' || typeof b === 'number' ? Number(a) === Number(b) : JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    if (!pareil) compte.ecarts.push({ cas: grille[rang], cle, ancien: a, nouveau: b });
  }
}
console.log(
  `${compte.cas} demandes (${modelesOpenRouter.length} modèles OpenRouter, ${modelesRunware.length} Runware) : ` +
    `${compte.prix} avec un prix, dont ${compte.prixIdentiques} identiques au bit près ; ${compte.sansPrix} sans prix ; ` +
    `${compte.ecarts.length} écarts (prix, détail, libellé, montant, durée, résolution, format, notes).`,
);
for (const ecart of compte.ecarts.slice(0, 20)) console.log(JSON.stringify(ecart));
process.exitCode = compte.ecarts.length ? 1 : 0;
