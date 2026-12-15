// Les dossiers préparés et les serveurs du juge : l'ancien (server.mjs, par createApplication, comme check-ui) ou le
// nouveau (`moodix serve`), chacun sur un port libre et un dossier de données à lui.
import { spawn } from 'node:child_process';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import http from 'node:http';

const EXE = process.platform === 'win32' ? '.exe' : '';

/**
 * Un dossier de travail : `donnees` (le dossier des données), `modeles`, `bin` (les relais, nommés comme les vrais
 * moteurs), `journal` (ce que les faux moteurs reçoivent). `preparation` :
 * - 'vide' : rien, comme un premier lancement ;
 * - 'moteurs' : les modèles livrés (runner/workflows) et l'ancien format d'un dossier où le chat local et le moteur des créations sont réglés sur les faux
 *   (config.json, generation.json), un modèle GGUF factice. Le nouveau serveur le lira par sa reprise (étape 2).
 * - 'modeles' : des LLM factices dans le dossier des modèles (un seul, un avec son projecteur, un dossier ambigu),
 *   et, pour l'ancien serveur seul, le dossier des modèles de la génération (generation.json) : il cherche sinon les
 *   LLM dans `<dépôt>/models`, là où le nouveau prend `--models-dir`.
 */
export async function preparer(dossier, preparation, { relais, faux }) {
  const dossiers = {
    racine: dossier,
    donnees: join(dossier, 'donnees'),
    modeles: join(dossier, 'modeles'),
    bin: join(dossier, 'bin'),
    journal: join(dossier, 'journal'),
    preparation,
  };
  for (const chemin of [dossiers.donnees, dossiers.modeles, dossiers.bin, dossiers.journal]) await mkdir(chemin, { recursive: true });
  if (preparation === 'vide') return dossiers;
  if (preparation === 'modeles') {
    const gguf = async (dossier, nom) => {
      await mkdir(join(dossiers.modeles, ...dossier), { recursive: true });
      await writeFile(join(dossiers.modeles, ...dossier, nom), Buffer.from('GGUF\x03\0\0\0'));
    };
    await gguf(['LLMs', 'Juge'], 'juge-Q4_K_M.gguf');
    await gguf(['LLMs', 'Vision'], 'vision-Q8_0.gguf');
    await gguf(['LLMs', 'Vision'], 'mmproj-vision-F16.gguf');
    await gguf(['Ambigu'], 'a.gguf');
    await gguf(['Ambigu'], 'b.gguf');
    await gguf(['Ailleurs'], 'montre-Q6_K.gguf');
    await writeFile(
      join(dossiers.donnees, 'generation.json'),
      JSON.stringify({ enabled: true, autoAllow: false, pythonPath: '', modelsDir: dossiers.modeles }),
    );
    return dossiers;
  }
  const moteur = async (nom, script) => {
    const chemin = join(dossiers.bin, nom + EXE);
    await copyFile(relais, chemin);
    await writeFile(
      join(dossiers.bin, nom + '.relais.json'),
      JSON.stringify({ node: process.execPath, script: join(faux, script), journal: dossiers.journal }),
    );
    return chemin;
  };
  const llama = await moteur('llama-server', 'llama.mjs'),
    python = await moteur('python', 'python.mjs'),
    modele = join(dossiers.modeles, 'LLMs', 'Juge', 'juge-Q4_K_M.gguf');
  await mkdir(join(dossiers.modeles, 'LLMs', 'Juge'), { recursive: true });
  await writeFile(modele, Buffer.from('GGUF\x03\0\0\0'));
  await writeFile(
    join(dossiers.donnees, 'config.json'),
    JSON.stringify({ enginePath: llama, modelPath: modele, projectorPath: '', contextSize: 8192, maxOutputTokens: 4096, gpuLayers: 0 }),
  );
  await writeFile(
    join(dossiers.donnees, 'generation.json'),
    JSON.stringify({ enabled: true, autoAllow: false, pythonPath: python, modelsDir: dossiers.modeles }),
  );
  return dossiers;
}

/** Attend dans `flux` une adresse http://127.0.0.1:<port>. */
function adresseDans(processus, flux) {
  return new Promise((ok, non) => {
    let dit = '';
    const lire = morceau => {
      dit += morceau;
      const trouvee = dit.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (trouvee) ok(trouvee[0]);
    };
    for (const sortie of flux) sortie.on('data', lire);
    processus.once('exit', code => non(new Error(`le serveur s’est arrêté (${code}) :\n${dit.slice(-2000)}`)));
    setTimeout(() => non(new Error('le serveur ne dit pas son adresse :\n' + dit.slice(-2000))), 60000).unref();
  });
}

/** Une demande HTTP brute (en-têtes libres, `Host` compris) : { statut, entetes, corps (Buffer) }. */
export function demander(url, { methode = 'GET', chemin = '/', entetes = {}, corps = null, delai = 60000 } = {}) {
  return new Promise((ok, non) => {
    const adresse = new URL(chemin, url);
    const requete = http.request(
      adresse,
      { method: methode, headers: { ...(corps !== null ? { 'Content-Length': Buffer.byteLength(corps) } : {}), ...entetes } },
      reponse => {
        const morceaux = [];
        reponse.on('data', morceau => morceaux.push(morceau));
        reponse.on('end', () => ok({ statut: reponse.statusCode, entetes: reponse.headers, corps: Buffer.concat(morceaux) }));
        reponse.on('error', non);
      },
    );
    requete.setTimeout(delai, () => requete.destroy(new Error(`pas de réponse en ${delai} ms : ${methode} ${chemin}`)));
    requete.on('error', non);
    requete.end(corps ?? undefined);
  });
}

/**
 * Démarre un serveur : `sorte` 'ancien' (server.mjs du dépôt `depot`) ou 'nouveau' (le programme `moodix`).
 * { sorte, url, jeton, fermer }.
 */
export async function demarrer(sorte, dossiers, { depot, moodix }) {
  let processus;
  if (sorte === 'ancien') {
    const serveur = pathToFileURL(join(depot, 'server.mjs')).href;
    // Les modèles livrés (runner/workflows), comme le contrôle d’interface les donne : sans eux, aucun outil n’est
    // proposé au modèle de chat.
    const integres = dossiers.preparation === 'vide' ? null : join(depot, 'runner', 'workflows');
    processus = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const { createApplication } = await import(${JSON.stringify(serveur)});
         const app = await createApplication({ port: 0, dataDir: ${JSON.stringify(dossiers.donnees)}, modelsDir: ${JSON.stringify(dossiers.modeles)}, builtinWorkflowDir: ${JSON.stringify(integres)} });
         console.log('Adresse ' + app.url);`,
      ],
      { cwd: depot, stdio: ['ignore', 'pipe', 'pipe'] },
    );
  } else {
    processus = spawn(
      moodix,
      ['serve', '--port', '0', '--data-dir', dossiers.donnees, '--models-dir', dossiers.modeles, '--public-dir', join(depot, 'public')],
      // Le coffre des clés en mémoire : jamais celui de l'utilisateur.
      { cwd: depot, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, RUST_LOG: 'warn', MOODIX_COFFRE: 'memoire' } },
    );
  }
  const url = await adresseDans(processus, [processus.stdout, processus.stderr]);
  const bref = JSON.parse((await demander(url, { chemin: '/api/bootstrap?brief=1' })).corps.toString('utf8'));
  const fini = new Promise(ok => processus.once('exit', ok));
  return {
    sorte,
    url,
    jeton: bref.token,
    async fermer() {
      // Comme la fenêtre le fait : un arrêt propre demandé, puis le processus tué s'il traîne.
      await demander(url, {
        methode: 'POST',
        chemin: '/api/shutdown',
        entetes: { Authorization: 'Bearer ' + bref.token, 'Content-Type': 'application/json' },
        corps: '{}',
        delai: 5000,
      }).catch(() => {});
      const tard = setTimeout(() => processus.kill(), 15000);
      // L'ancien serveur lancé par -e ne s'arrête pas de lui-même après l'arrêt : il garde son processus vivant.
      if (sorte === 'ancien') setTimeout(() => processus.kill(), 3000).unref();
      await fini;
      clearTimeout(tard);
    },
  };
}
