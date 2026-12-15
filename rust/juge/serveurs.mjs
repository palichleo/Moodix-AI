// Les dossiers préparés et les serveurs du juge : l'ancien (server.mjs, par createApplication, comme check-ui) ou le
// nouveau (`moodix serve`), chacun sur un port libre et un dossier de données à lui.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import http from 'node:http';

const EXE = process.platform === 'win32' ? '.exe' : '';

/**
 * Un dossier de travail : `donnees` (le dossier des données), `modeles`, `bin` (les relais, nommés comme les vrais
 * moteurs), `journal` (ce que les faux moteurs reçoivent). `preparation` :
 * - 'vide' : rien, comme un premier lancement ;
 * - 'moteurs' : les modèles livrés (runner/workflows) et l'ancien format d'un dossier où le chat local et le moteur des créations sont réglés sur les faux
 *   (config.json, generation.json), un modèle GGUF factice ;
 * - une fonction : ce qu'un scénario écrit lui-même dans l'ancien dossier (conversations, prises, réglages), comme
 *   les essais de tests/ le préparaient pour createApplication.
 * L'ancien serveur lit `donnees` ; le nouveau part d'une base neuve, `nouvelles`, faite par sa reprise
 * (`moodix reprendre`) de ce même dossier, qui n'est jamais modifié.
 */
export async function preparer(dossier, preparation, { relais, faux }) {
  const dossiers = {
    racine: dossier,
    donnees: join(dossier, 'donnees'),
    modeles: join(dossier, 'modeles'),
    bin: join(dossier, 'bin'),
    journal: join(dossier, 'journal'),
    nouvelles: join(dossier, 'nouvelles'),
    preparation,
  };
  for (const chemin of [dossiers.donnees, dossiers.modeles, dossiers.bin, dossiers.journal]) await mkdir(chemin, { recursive: true });
  if (preparation === 'vide') return dossiers;
  if (typeof preparation === 'function') {
    await preparation(dossiers);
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

/** La bibliothèque de Claude de l'ancien serveur (MOODIX_JUGE_SDK) : la racine que ClaudeAccess lit, son point d'entrée. */
function bibliothequeClaude() {
  const sdk = process.env.MOODIX_JUGE_SDK;
  if (!sdk) return null;
  return { racine: dirname(dirname(dirname(resolve(sdk)))), adresse: pathToFileURL(join(resolve(sdk), 'index.mjs')).href };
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
 * `fournisseurs` : l'adresse du faux fournisseur, la même pour tous les services distants (Claude, ChatGPT, OpenRouter
 * pour le chat ; OpenRouter et Runware pour les créations cloud, chacun sous son chemin) : donnée à l'ancien par les
 * options de `createApplication` (`claude`, `openrouter`, `chatgpt`, `cloud`), au nouveau par `MOODIX_FOURNISSEURS`
 * (une compilation de mise au point seulement). La bibliothèque de Claude de l'ancien serveur n'est pas dans le dépôt :
 * MOODIX_JUGE_SDK donne le dossier d'une copie installée (lue seulement), sinon elle manque. Aucun navigateur ne
 * s'ouvre. { sorte, url, jeton, fermer }.
 */
export async function demarrer(sorte, dossiers, { depot, moodix, fournisseurs }) {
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
         const { ChatGPTAccount } = await import(${JSON.stringify(pathToFileURL(join(depot, 'lib', 'chatgpt.mjs')).href)});
         const base = ${JSON.stringify(fournisseurs)}, sdk = ${JSON.stringify(bibliothequeClaude())};
         const claude = { baseURL: base + '/anthropic', ...(sdk ? { root: sdk.racine, load: () => import(sdk.adresse) } : {}) };
         const cloud = { bases: { openrouter: base + '/openrouter/api/v1', runware: base + '/runware/v1' }, catalogBases: { runware: base + '/runware/docs/models' } };
         const app = await createApplication({ port: 0, dataDir: ${JSON.stringify(dossiers.donnees)}, modelsDir: ${JSON.stringify(dossiers.modeles)}, builtinWorkflowDir: ${JSON.stringify(integres)},
           openUrl: () => {}, claude, cloud, openrouter: { site: base + '/openrouter', api: base + '/openrouter/api/v1' },
           chatgpt: new ChatGPTAccount({ dataDir: ${JSON.stringify(dossiers.donnees)}, issuer: base + '/chatgpt', api: base + '/chatgpt/v1', openUrl: () => {} }) });
         console.log('Adresse ' + app.url);`,
      ],
      { cwd: depot, stdio: ['ignore', 'pipe', 'pipe'] },
    );
  } else {
    // Un dossier préparé : le nouveau serveur part de sa reprise, comme au premier lancement chez l'utilisateur.
    let donnees = dossiers.donnees;
    if (dossiers.preparation !== 'vide') {
      // Les clés de l'ancien dossier vont dans le coffre de ce dossier de travail (cles.json), jamais celui du système.
      const repris = spawnSync(moodix, ['reprendre', dossiers.donnees, '--data-dir', dossiers.nouvelles], {
        encoding: 'utf8',
        env: { ...process.env, MOODIX_COFFRE: 'fichier' },
      });
      if (repris.status !== 0) throw new Error(`la reprise a échoué :\n${repris.stderr}`);
      donnees = dossiers.nouvelles;
    }
    processus = spawn(
      moodix,
      ['serve', '--port', '0', '--data-dir', donnees, '--models-dir', dossiers.modeles, '--public-dir', join(depot, 'public')],
      // Le coffre des clés du dossier de travail (celui que la reprise a rempli) : jamais celui de l'utilisateur. Le
      // faux fournisseur à la place des vrais services distants.
      {
        cwd: depot,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, RUST_LOG: 'warn', MOODIX_COFFRE: 'fichier', MOODIX_FOURNISSEURS: fournisseurs },
      },
    );
  }
  const url = await adresseDans(processus, [processus.stdout, processus.stderr]);
  const bref = JSON.parse((await demander(url, { chemin: '/api/bootstrap?brief=1' })).corps.toString('utf8'));
  const fini = new Promise(ok => processus.once('exit', ok));
  return {
    sorte,
    url,
    jeton: bref.token,
    // Coupé net, sans arrêt propre (les essais de coupure de la boucle de l’agent).
    async tuer() {
      processus.kill('SIGKILL');
      await fini;
    },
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

const NAVIGATEURS = [
  process.env.MOODIX_BROWSER,
  'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);
const pause = ms => new Promise(ok => setTimeout(ok, ms));

/** Un navigateur sans fenêtre est-il là ? (sans lui, les essais de la page sont passés). */
export const navigateurPresent = () => NAVIGATEURS.some(existsSync);

/** Le navigateur sans fenêtre et sa page, pilotés par CDP. */
export async function navigateur(profil) {
  const chemin = NAVIGATEURS.find(existsSync);
  if (!chemin) throw new Error('aucun navigateur trouvé');
  const processus = spawn(
    chemin,
    ['--headless=new', '--disable-gpu', '--mute-audio', '--remote-debugging-port=0', `--user-data-dir=${profil}`, '--no-first-run', 'about:blank'],
    { stdio: 'ignore' },
  );
  let port;
  for (let essai = 0; essai < 80 && !port; essai++) {
    await pause(150);
    port = (await readFile(join(profil, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0].trim();
  }
  let cible;
  for (let essai = 0; essai < 40 && !cible; essai++) {
    cible = (await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json()).catch(() => [])).find(t => t.type === 'page');
    if (!cible) await pause(150);
  }
  const prise = new WebSocket(cible.webSocketDebuggerUrl);
  await new Promise((ok, non) => {
    prise.onopen = ok;
    prise.onerror = non;
  });
  let id = 0;
  const attendus = new Map();
  prise.onmessage = evenement => {
    const message = JSON.parse(evenement.data);
    if (message.id && attendus.has(message.id)) {
      attendus.get(message.id)(message);
      attendus.delete(message.id);
    }
  };
  const envoyer = (method, params = {}) =>
    new Promise(ok => {
      const numero = ++id;
      attendus.set(numero, ok);
      prise.send(JSON.stringify({ id: numero, method, params }));
    });
  const evaluer = async expression => (await envoyer('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
  await envoyer('Page.enable');
  // Une fenêtre de bureau : le Studio montre « Générer » sans défiler.
  await envoyer('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await envoyer('DOM.enable');
  return {
    envoyer,
    evaluer,
    async fermer() {
      prise.close();
      processus.kill();
      await pause(500);
    },
  };
}

