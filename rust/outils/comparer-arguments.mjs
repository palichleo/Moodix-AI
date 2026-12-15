// Compare les arguments et l'environnement que l'ancien moteur (lib/engine.mjs) et le nouveau
// (moodix-engines::llama) donnent à llama-server, sur une grille de modèles, de réglages et de machines.
// Aucun modèle n'est chargé : les deux lancent un faux llama-server qui note ce qu'il reçoit, dit que la mémoire
// manque et s'arrête (les relances avec plus de modèle sur le processeur se comparent aussi).
//
//   node rust/outils/comparer-arguments.mjs <programme grille> <dossier des modèles> <dossier de travail>
//
// <programme grille> : rust/target/…/examples/grille(.exe) (cargo build -p moodix-engines --example grille).

import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [programme, modeles, travail] = process.argv.slice(2).map(chemin => resolve(chemin));
const racine = resolve(import.meta.dirname, '..', '..');
const { Engine } = await import(pathToFileURL(join(racine, 'lib', 'engine.mjs')).href);
rmSync(travail, { recursive: true, force: true });
mkdirSync(travail, { recursive: true });

// Des modèles écrits ici : un Qwen3.5 dont le bloc MTP est déclaré sans poids, un Inkling 2, un fichier inconnu.
const mots = texte => {
  const octets = Buffer.from(texte, 'utf8');
  const longueur = Buffer.alloc(8);
  longueur.writeBigUInt64LE(BigInt(octets.length));
  return Buffer.concat([longueur, octets]);
};
const u32 = n => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const u64 = n => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};
function gguf(textes, nombres, tenseurs) {
  const morceaux = [Buffer.from('GGUF'), u32(3), u64(tenseurs.length), u64(textes.length + nombres.length)];
  for (const [cle, valeur] of textes) morceaux.push(mots(cle), u32(8), mots(valeur));
  for (const [cle, valeur] of nombres) morceaux.push(mots(cle), u32(4), u32(valeur));
  let position = 0;
  for (const [nom, taille] of tenseurs) {
    morceaux.push(mots(nom), u32(1), u64(4), u32(0), u64(position));
    position += taille;
  }
  morceaux.push(Buffer.alloc(64));
  return Buffer.concat(morceaux);
}
const ecrits = join(travail, 'modeles');
mkdirSync(ecrits, { recursive: true });
const qwen35 = join(ecrits, 'Qwen3.5-Essai-Q4_K_M.gguf');
writeFileSync(
  qwen35,
  gguf([['general.architecture', 'qwen35'], ['general.name', 'Essai']], [['qwen35.block_count', 4], ['qwen35.nextn_predict_layers', 1]], [0, 1, 2].map(r => [`blk.${r}.attn_norm.weight`, 32])),
);
const inkling = join(ecrits, 'Inkling-2-Mini-Q4_K_M.gguf');
writeFileSync(
  inkling,
  gguf(
    [['general.architecture', 'inkling2_loop'], ['general.name', 'Essai']],
    [['inkling2_loop.block_count', 24], ['inkling2_loop.loop.count', 3], ['inkling2_loop.loop.start', 6], ['inkling2_loop.loop.end', 18], ['inkling2_loop.expert_count', 128]],
    [],
  ),
);
const inconnu = join(ecrits, 'inconnu.gguf');
writeFileSync(inconnu, Buffer.from('GGUF\x03\0\0\0'));

const LLMS = join(modeles, 'LLMs');
const MODELES = [
  inconnu,
  qwen35,
  inkling,
  join(LLMS, 'MiMo-V2.6-Distill-Qwen-9B-Q6_K.gguf'),
  join(LLMS, 'Swift-1.5-Qwen3.8-27B-GSQ-RCO-IQ3_XXS.gguf'),
  join(LLMS, 'Qwen4-35B-A3B-Abliterated-Q4_K_M.gguf'),
  // Le second morceau donné : llama.cpp reçoit le premier.
  join(LLMS, 'Qwen4-35B-A3B-abliterated-UD-IQ4_XS-00002-of-00002.gguf'),
  join(LLMS, 'qwen4-strata', 'Qwen4-35B-A3B-PLE-Q4.gguf'),
].filter(chemin => existsSync(chemin));
const PROJECTEURS = ['', join(LLMS, 'qwen3.8-strata', 'models', 'mmproj-Qwen3.8-Flash-Next-BF16.gguf')];
const MIO = 1024 * 1024,
  GIO = 1024 * MIO;
const CARTES = [null, { total: 12282 * MIO, free: 11000 * MIO, used: 1282 * MIO }, { total: 8192 * MIO, free: 7000 * MIO, used: 1192 * MIO }];
const RAMS = [{ total: 32 * GIO, free: 24 * GIO }, { total: 16 * GIO, free: 6 * GIO }];
const APPAREILS = [
  null,
  { cpu: true, cards: [], env: {}, card: null, several: false },
  { cpu: false, cards: ['GPU-a', 'GPU-b'], env: {}, card: null, several: true },
  { cpu: false, cards: ['GPU-b'], env: { CUDA_VISIBLE_DEVICES: 'GPU-b' }, card: 'GPU-b', several: false },
];
const grille = [];
for (const modelPath of MODELES)
  for (const projectorPath of PROJECTEURS)
    for (const contextSize of [4096, 65536])
      for (const gpuLayers of [0, 999])
        for (const card of CARTES)
          for (const ram of RAMS)
            for (const devices of APPAREILS)
              grille.push({ id: grille.length, modelPath, projectorPath, contextSize, gpuLayers, card, ram, devices });
writeFileSync(join(travail, 'grille.json'), JSON.stringify(grille));

// Le nouveau.
const nouveau = spawnSync(programme, [join(travail, 'grille.json'), join(travail, 'nouveau')], {
  encoding: 'utf8',
  maxBuffer: 1 << 30,
});
if (nouveau.status !== 0) throw new Error('grille : ' + nouveau.stderr);
const nouveaux = new Map(
  nouveau.stdout
    .split('\n')
    .filter(Boolean)
    .map(ligne => JSON.parse(ligne))
    .map(resultat => [resultat.cas, resultat]),
);

// L'ancien, avec un faux enfant qui note ce qu'il reçoit.
const VARIABLES = ['LLAMA_ARG_FIT', 'LLAMA_ARG_CACHE_RAM', 'GGML_BACKEND_PATH', 'CUDA_VISIBLE_DEVICES', 'CUDA_DEVICE_ORDER'];
async function ancien(cas) {
  const lancements = [];
  const spawnProcess = (_commande, args, options) => {
    const enfant = new EventEmitter();
    enfant.stdout = new EventEmitter();
    enfant.stderr = new EventEmitter();
    enfant.kill = () => {};
    setImmediate(() => {
      if (args[0] === '--version') {
        enfant.stderr.emit('data', 'version: 13010 (grille)\n');
        enfant.emit('close', 0);
        return;
      }
      const env = Object.fromEntries(VARIABLES.map(nom => [nom, options.env[nom] ?? null]));
      env.PATH = options.env[Object.keys(options.env).find(cle => cle.toLowerCase() === 'path')] ?? null;
      lancements.push({ args, env });
      enfant.stderr.emit(
        'data',
        'ggml_backend_cuda_buffer_type_alloc_buffer: allocating 9000.00 MiB on device 0: cudaMalloc failed: out of memory\n',
      );
      enfant.emit('exit', 1, null);
    });
    return enfant;
  };
  const engine = new Engine({
    spawnProcess,
    cacheDir: join(travail, 'cache-ancien'),
    readCard: async () => cas.card,
    readMemory: () => cas.ram,
    devices: async () => cas.devices,
  });
  let refus = null;
  try {
    await engine.start({
      enginePath: programme,
      modelPath: cas.modelPath,
      projectorPath: cas.projectorPath,
      contextSize: cas.contextSize,
      maxOutputTokens: 1024,
      gpuLayers: cas.gpuLayers,
    });
  } catch (error) {
    refus = error.message;
  }
  for (let fois = 0; fois < 600 && engine.state === 'loading'; fois++) await new Promise(ok => setTimeout(ok, 10));
  const resultat = { cas: cas.id, refus, lancements, journal: [...engine.logs], erreur: engine.error };
  await engine.stop();
  return resultat;
}

// Ce qui change d'un lancement à l'autre : le port, la clé, le dossier du programme.
function normaliser(resultat, moteur) {
  return {
    refus: resultat.refus,
    erreur: resultat.erreur,
    journal: resultat.journal,
    lancements: resultat.lancements.map(({ args, env }) => ({
      args: args.map((arg, rang) => (args[rang - 1] === '--port' ? '<port>' : args[rang - 1] === '--api-key' ? '<cle>' : arg)),
      env: {
        ...env,
        // Les deux premiers dossiers du chemin : celui du moteur, et celui de CUDA d'Ollama s'il y en a un.
        PATH: String(env.PATH ?? '')
          .split(process.platform === 'win32' ? ';' : ':')
          .slice(0, 2)
          .map(dossier => (dossier === moteur ? '<moteur>' : dossier)),
      },
    })),
  };
}

let egaux = 0,
  lances = 0,
  relances = 0,
  refuses = 0;
const differences = [];
for (let debut = 0; debut < grille.length; debut += 32) {
  const lot = grille.slice(debut, debut + 32);
  const anciens = await Promise.all(lot.map(ancien));
  for (const vieux of anciens) {
    const neuf = nouveaux.get(vieux.cas);
    const cas = grille[vieux.cas];
    const a = JSON.stringify(normaliser(vieux, dirname(programme)));
    const b = neuf ? JSON.stringify(normaliser(neuf, join(travail, 'nouveau', `cas-${String(vieux.cas).padStart(5, '0')}`))) : 'absent';
    if (a === b) egaux++;
    else differences.push({ cas, ancien: JSON.parse(a), nouveau: b === 'absent' ? b : JSON.parse(b) });
    lances += vieux.lancements.length;
    relances += Math.max(0, vieux.lancements.length - 1);
    if (vieux.refus) refuses++;
  }
}
writeFileSync(join(travail, 'differences.json'), JSON.stringify(differences, null, 2));
console.log(
  `${grille.length} cas (${MODELES.length} modèles) : ${egaux} identiques, ${differences.length} différents ; ` +
    `${lances} lancements comparés dont ${relances} relances, ${refuses} refus avant lancement.`,
);
if (differences.length) {
  console.log('Premier écart :', JSON.stringify(differences[0], null, 1).slice(0, 3000));
  process.exitCode = 1;
}
