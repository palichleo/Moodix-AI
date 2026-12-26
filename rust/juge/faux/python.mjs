// Faux moteur Python du juge (d'après tests/fixtures/fake-generation-worker.mjs) : lancé par le relais
// `python(.exe)` avec les arguments que le serveur donne au vrai (`-s -u -c <amorce> <racine> --config <fichier>`),
// il parle le protocole de runner/protocol.py : `ready` (protocole 1, les familles de runner/families prêtes), puis
// une demande par ligne, une réponse par ligne, dans l'ordre. `generate` écrit une vraie petite image PNG dans le
// dossier des sorties et répond comme runner/media.py `save_image`. Chaque demande reçue est gardée
// (`AXOLITHE_FAUX_JOURNAL/python/NNNN.json`).
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { surveillerParent } from './commun.mjs';

const args = process.argv.slice(2);
if (args.includes('--version') || args.includes('-V')) {
  console.log('Python 3.12.10');
  process.exit(0);
}
surveillerParent();
const racine = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const configuration = args.includes('--config') ? JSON.parse(readFileSync(args[args.indexOf('--config') + 1], 'utf8')) : {};
const journal = process.env.AXOLITHE_FAUX_JOURNAL ? join(process.env.AXOLITHE_FAUX_JOURNAL, 'python') : null;
if (journal) mkdirSync(journal, { recursive: true });
// Relancé sur le même journal (un serveur tué puis relancé) : la suite des numéros, jamais un fichier écrasé.
let recues = journal ? readdirSync(journal).length : 0;

// Les familles que le vrai moteur dirait prêtes sur une machine qui a tout : celles de runner/families.
const capacites = {};
for (const nom of readdirSync(join(racine, 'runner', 'families')).filter(nom => nom.endsWith('.json')).sort()) {
  const manifeste = JSON.parse(readFileSync(join(racine, 'runner', 'families', nom), 'utf8'));
  capacites[manifeste.family ?? nom.slice(0, -5)] = { ready: true, mediaType: manifeste.mediaType, reason: '' };
}
const dire = valeur => process.stdout.write(JSON.stringify(valeur) + '\n');
dire({ event: 'ready', protocol: 1, capabilities: capacites });

// Une vraie image PNG de 2 × 2 pixels gris.
const bloc = (genre, donnees) => {
  const tete = Buffer.alloc(8);
  tete.writeUInt32BE(donnees.length, 0);
  tete.write(genre, 4, 'ascii');
  const somme = Buffer.alloc(4);
  somme.writeUInt32BE(crc32(Buffer.concat([Buffer.from(genre, 'ascii'), donnees])) >>> 0, 0);
  return Buffer.concat([tete, donnees, somme]);
};
const entete = Buffer.from([0, 0, 0, 2, 0, 0, 0, 2, 8, 0, 0, 0, 0]);
const PNG = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  bloc('IHDR', entete),
  bloc('IDAT', deflateSync(Buffer.from([0, 128, 128, 0, 128, 128]))),
  bloc('IEND', Buffer.alloc(0)),
]);

/**
 * Une création : son image écrite. Les mots du prompt jouent la création (rust/juge/boucle.mjs) : « ÉCHEC-JUGE »
 * la fait échouer, « LENT-JUGE » la fait durer huit secondes (de quoi l'arrêter ou couper le serveur),
 * « MÉMOIRE-JUGE » manque de mémoire au-delà d'un demi-million de points,
 * « APRES-FICHIER-JUGE » tarde dix secondes une fois son fichier écrit.
 */
async function generer(id, travail) {
  const prompt = String(travail.parameters?.prompt ?? '');
  if (prompt.includes('ÉCHEC-JUGE')) throw new Error('Le faux moteur du juge a échoué exprès.');
  if (prompt.includes('MÉMOIRE-JUGE') && travail.parameters.width * travail.parameters.height > 500_000)
    throw new Error('CUDA out of memory. Tried to allocate 2.00 GiB. GPU 0 has a total capacity of 16.00 GiB');
  if (prompt.includes('LENT-JUGE'))
    for (let pas = 1; pas <= 8; pas++) {
      dire({ event: 'progress', id, data: { step: pas, total: 8 } });
      await new Promise(ok => setTimeout(ok, 1000));
    }
  // Une vidéo : une vraie petite vidéo MP4 (une seconde grise), que la page sait lire, faite par le FFmpeg du système.
  if (travail.mediaType === 'video') {
    const nom = (travail.outputName || 'juge') + '.mp4',
      dossier = join(configuration.outputRoot ?? '.', 'video');
    mkdirSync(dossier, { recursive: true });
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=gray:s=64x64:d=1:r=24', '-pix_fmt', 'yuv420p', join(dossier, nom)]);
    if (existsSync(join(dossier, nom))) {
      dire({ event: 'progress', id, data: { step: 1, total: 1 } });
      return manifeste(travail, {
        jobId: travail.id ?? id,
        outputs: [{ filename: nom, subfolder: 'video', type: 'output', width: 64, height: 64 }],
        metadata: { parameters: travail.parameters ?? {} },
      });
    }
  }
  const nom = (travail.outputName || 'juge') + '.png',
    dossier = join(configuration.outputRoot ?? '.', 'image');
  mkdirSync(dossier, { recursive: true });
  writeFileSync(join(dossier, nom), PNG);
  const resultat = manifeste(travail, {
    jobId: travail.id ?? id,
    outputs: [{ filename: nom, subfolder: 'image', type: 'output', width: 2, height: 2 }],
    metadata: { parameters: travail.parameters ?? {} },
  });
  // « APRES-FICHIER-JUGE » : le fichier écrit, la réponse tarde (de quoi couper le serveur juste après lui).
  if (prompt.includes('APRES-FICHIER-JUGE')) await new Promise(ok => setTimeout(ok, 10000));
  dire({ event: 'progress', id, data: { step: 1, total: 1 } });
  return resultat;
}

/** La fiche d'une création écrite à côté de son fichier, comme runner/media.py : le serveur relancé la range. */
function manifeste(travail, resultat) {
  const dossier = configuration.manifestRoot ?? configuration.outputRoot ?? '.';
  mkdirSync(dossier, { recursive: true });
  writeFileSync(join(dossier, (travail.outputName || 'juge') + '.json'), JSON.stringify(resultat, null, 2));
  return resultat;
}

for await (const ligne of readline.createInterface({ input: process.stdin })) {
  if (!ligne.trim()) continue;
  const { id, method, params } = JSON.parse(ligne);
  if (journal) {
    recues += 1;
    writeFileSync(join(journal, String(recues).padStart(4, '0') + '.json'), ligne);
  }
  let resultat;
  switch (method) {
    case 'shutdown':
      dire({ id, result: { stopped: true } });
      process.exit(0);
      break;
    case 'release':
    case 'unload':
      resultat = { released: true, allocatedGiB: 0, freedRamGiB: 0 };
      break;
    case 'preflight':
      // « VÉRIFIE-LENT-JUGE » : la vérification dure, comme un moteur qui démarre (arrêter ou fermer avant la carte).
      if (String(params?.parameters?.prompt ?? '').includes('VÉRIFIE-LENT-JUGE')) await new Promise(ok => setTimeout(ok, 5000));
      resultat = { ok: true };
      break;
    case 'generate':
      try {
        resultat = await generer(id, params ?? {});
      } catch (erreur) {
        dire({ id, error: { message: erreur.message, code: 'GENERATION_FAILED' } });
        continue;
      }
      break;
    case 'frames':
      resultat = { frames: [] };
      break;
    case 'diagnostics':
      resultat = { juge: true };
      break;
    default:
      dire({ id, error: { message: 'Unsupported worker method', code: 'INVALID_REQUEST' } });
      continue;
  }
  dire({ id, result: resultat });
}
