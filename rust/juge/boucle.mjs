// Le juge de la boucle de l'agent : les mêmes conversations, écrites dans la vraie page par un navigateur sans
// fenêtre, l'une conduite par l'ancienne page (serveur Node, /api/chat), l'autre par le serveur Rust (/api/tours).
// Comparés : le texte reçu par le faux llama-server, demande par demande, au caractère près (les identifiants tirés
// au hasard mis de côté), et la conversation enregistrée.
//
//   node rust/juge/boucle.mjs [--nouveau <moodix>] [--garder] [--cas chat,refus]
// MOODIX_JUGE_TEMP : où mettre les dossiers de travail. MOODIX_JUGE_MODELES : un dossier de modèles où les workflows
// livrés trouvent leurs fichiers (lu, jamais écrit) ; sans lui, les cas de création sont passés. Le faux moteur Python
// fait chaque création (une image de 2 × 2 pixels) : la carte graphique n'est jamais touchée.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { demarrer, demander, preparer } from './serveurs.mjs';
import { lancerDistant } from './faux/distant.mjs';

const ici = dirname(fileURLToPath(import.meta.url)),
  rust = join(ici, '..'),
  depot = join(rust, '..'),
  EXE = process.platform === 'win32' ? '.exe' : '';
const args = process.argv.slice(2),
  valeur = nom => (args.includes(nom) ? args[args.indexOf(nom) + 1] : null);
const nouveau = valeur('--nouveau') ?? join(rust, 'target', 'debug', 'moodix' + EXE),
  relais = join(rust, 'target', 'debug', 'moodix-juge-relais' + EXE),
  garder = args.includes('--garder');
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


/** « Générer » et « Refuser » du Studio, et son prompt. */
const GENERER = '#studio-view .studio-go:not([disabled])',
  REFUSER = '#studio-view .studio-decline',
  PROMPT_DU_STUDIO = '#studio-view .studio-prompt-field > textarea';

/** Les conversations jouées : chacune, ce que l'utilisateur fait dans la page. */
const CAS = [
  { nom: 'chat', etapes: [{ ecrire: 'Bonjour, qui es-tu ?' }] },
  { nom: 'deux-messages', etapes: [{ ecrire: 'Premier message.' }, { ecrire: 'Second message, après la réponse.' }] },
  { nom: 'image-jointe', vision: true, etapes: [{ joindre: true, ecrire: 'Que vois-tu sur cette image ?' }] },
  {
    nom: 'appel-mal-forme',
    etapes: [{ ecrire: 'Mets la prise 42 dans mes favoris. {{appelx3:mark_takes:{"takes":[42],"mark":"favorite"}}}' }],
  },
  {
    nom: 'remarques',
    etapes: [
      {
        ecrire:
          'Sur [Prise 1] et [Prise 2], voici mes remarques. {{appel:confirm_remarks:{"items":[{"take":1,"understood":"plus de lumière"},{"take":2,"understood":"un ciel plus bleu"}]}}}',
        valider: true,
      },
    ],
  },
  { nom: 'bobine', etapes: [{ ecrire: 'Pose trois prises dans la bobine : un matin, un midi, un soir.' }] },
  { nom: 'regenerer', etapes: [{ ecrire: 'Une réponse, puis la même encore.' }, { regenerer: true }] },
  { nom: 'modele-distant', distant: true, etapes: [{ ecrire: 'Bonjour le modèle distant.' }, { ecrire: 'Et une seconde question.' }] },
  // Les créations : une prise faite d'avance par l'ancien serveur (`prises`), reprise par le nouveau.
  {
    nom: 'lecture-prise',
    creation: true,
    prises: 1,
    etapes: [
      { ecrire: 'Crée une image d’un étang. {{appel:create_image:{"prompt":"A quiet pond with water lilies at dawn, shot on a full-frame camera with a 35 mm lens, natural colours, fine film grain, balanced exposure, gentle contrast, the subject sharp and centred, the background softly out of focus, quiet atmosphere, realistic textures, every detail described for a generator that knows nothing of this conversation, the camera moves slowly and smoothly, ambient sound of wind and distant birds, steady pace, no cuts"}}}', actions: [{ attendre: REFUSER }, { cliquer: GENERER }] },
      { ecrire: 'Regarde la prise 1. {{appel:local_read_output:{"takes":[1]}}}' },
    ],
  },
  { nom: 'favori-vraie-prise', prises: 1, etapes: [{ ecrire: 'Mets la prise 1 dans mes favoris. {{appel:mark_takes:{"takes":[1],"mark":"favorite"}}}' }] },
  {
    nom: 'creation-acceptee',
    creation: true,
    etapes: [{ ecrire: 'Crée une image d’un renard roux. {{appel:create_image:{"prompt":"A red fox sitting in a snowy pine forest at dawn, soft golden light, photorealistic, shot on a full-frame camera with a 35 mm lens, natural colours, fine film grain, balanced exposure, gentle contrast, the subject sharp and centred, the background softly out of focus, quiet atmosphere, realistic textures, every detail described for a generator that knows nothing of this conversation, the camera moves slowly and smoothly, ambient sound of wind and distant birds, steady pace, no cuts"}}}', actions: [{ attendre: REFUSER }, { cliquer: GENERER }] }],
  },
  {
    nom: 'creation-refusee',
    creation: true,
    etapes: [{ ecrire: 'Crée une image d’un chat noir. {{appel:create_image:{"prompt":"A black cat on a windowsill at night, city lights behind, cinematic, shot on a full-frame camera with a 35 mm lens, natural colours, fine film grain, balanced exposure, gentle contrast, the subject sharp and centred, the background softly out of focus, quiet atmosphere, realistic textures, every detail described for a generator that knows nothing of this conversation, the camera moves slowly and smoothly, ambient sound of wind and distant birds, steady pace, no cuts"}}}', actions: [{ attendre: REFUSER }, { cliquer: REFUSER }] }],
  },
  {
    nom: 'creation-revisee',
    creation: true,
    etapes: [
      {
        ecrire: 'Crée une image d’une maison. {{appel:create_image:{"prompt":"A small wooden house by a lake, autumn trees, morning mist, shot on a full-frame camera with a 35 mm lens, natural colours, fine film grain, balanced exposure, gentle contrast, the subject sharp and centred, the background softly out of focus, quiet atmosphere, realistic textures, every detail described for a generator that knows nothing of this conversation, the camera moves slowly and smoothly, ambient sound of wind and distant birds, steady pace, no cuts"}}}',
        actions: [{ attendre: REFUSER }, { remplir: [PROMPT_DU_STUDIO, 'A small stone house by a lake, autumn trees, morning mist'] }, { cliquer: GENERER }],
      },
    ],
  },
  {
    nom: 'creation-echouee',
    creation: true,
    etapes: [{ ecrire: 'Crée une image qui échoue. {{appel:create_image:{"prompt":"ÉCHEC-JUGE a lighthouse on a cliff in a storm, dramatic sky, shot on a full-frame camera with a 35 mm lens, natural colours, fine film grain, balanced exposure, gentle contrast, the subject sharp and centred, the background softly out of focus, quiet atmosphere, realistic textures, every detail described for a generator that knows nothing of this conversation, the camera moves slowly and smoothly, ambient sound of wind and distant birds, steady pace, no cuts"}}}', actions: [{ attendre: REFUSER }, { cliquer: GENERER }] }],
  },
  {
    nom: 'creation-arretee',
    creation: true,
    etapes: [
      {
        ecrire: 'Crée une image lente. {{appel:create_image:{"prompt":"LENT-JUGE a field of sunflowers under a summer storm, wide shot, shot on a full-frame camera with a 35 mm lens, natural colours, fine film grain, balanced exposure, gentle contrast, the subject sharp and centred, the background softly out of focus, quiet atmosphere, realistic textures, every detail described for a generator that knows nothing of this conversation, the camera moves slowly and smoothly, ambient sound of wind and distant birds, steady pace, no cuts"}}}',
        actions: [{ attendre: REFUSER }, { cliquer: GENERER }, { pause: 2500 }, { cliquer: '#cancel' }],
      },
    ],
  },
  {
    nom: 'creation-lancee-seule',
    creation: true,
    reglages: { autoAllow: true },
    etapes: [{ ecrire: 'Crée une image d’une montagne. {{appel:create_image:{"prompt":"A snowy mountain peak above the clouds at sunrise, wide landscape, shot on a full-frame camera with a 35 mm lens, natural colours, fine film grain, balanced exposure, gentle contrast, the subject sharp and centred, the background softly out of focus, quiet atmosphere, realistic textures, every detail described for a generator that knows nothing of this conversation, the camera moves slowly and smoothly, ambient sound of wind and distant birds, steady pace, no cuts"}}}' }],
  },
  {
    nom: 'serie-de-trois',
    creation: true,
    etapes: [
      {
        ecrire:
          'Fais trois variantes d’un phare. {{appel:create_image:{"prompt":"A lighthouse at dusk, calm sea, warm light from the lamp, shot on a full-frame camera with a 35 mm lens, natural colours, fine film grain, balanced exposure, gentle contrast, the subject sharp and centred, the background softly out of focus, quiet atmosphere, realistic textures, every detail described for a generator that knows nothing of this conversation, the camera moves slowly and smoothly, ambient sound of wind and distant birds, steady pace, no cuts","series":["A lighthouse at noon, bright blue sky, seagulls","A lighthouse at night under a full moon, silver reflections"]}}}',
        actions: [{ attendre: REFUSER }, { cliquer: GENERER }],
      },
    ],
  },
  {
    nom: 'video-depuis-image',
    creation: true,
    prises: 1,
    etapes: [
      {
        ecrire:
          'Anime la prise 1. {{appel:create_video:{"prompt":"The fox slowly turns its head toward the camera, snow falls gently, soft wind in the fur, slow push-in, shot on a full-frame camera with a 35 mm lens, natural colours, fine film grain, balanced exposure, gentle contrast, the subject sharp and centred, the background softly out of focus, quiet atmosphere, realistic textures, every detail described for a generator that knows nothing of this conversation, the camera moves slowly and smoothly, ambient sound of wind and distant birds, steady pace, no cuts","start_image":{"take":1}}}}',
        actions: [{ attendre: REFUSER }, { cliquer: GENERER }],
      },
    ],
  },
  {
    nom: 'regard-sur-l-image',
    creation: true,
    vision: true,
    reglages: { reviewImages: true },
    etapes: [{ ecrire: 'Crée une image d’une rivière. {{appel:create_image:{"prompt":"A clear river winding through a green valley, summer afternoon, wide shot, shot on a full-frame camera with a 35 mm lens, natural colours, fine film grain, balanced exposure, gentle contrast, the subject sharp and centred, the background softly out of focus, quiet atmosphere, realistic textures, every detail described for a generator that knows nothing of this conversation, the camera moves slowly and smoothly, ambient sound of wind and distant birds, steady pace, no cuts"}}}', actions: [{ attendre: REFUSER }, { cliquer: GENERER }] }],
  },
  {
    nom: 'distant-cree-en-local',
    creation: true,
    distant: true,
    etapes: [{ ecrire: 'Crée une image d’un jardin. {{appel:create_image:{"prompt":"A Japanese garden with a red bridge over a koi pond, spring, soft light, shot on a full-frame camera with a 35 mm lens, natural colours, fine film grain, balanced exposure, gentle contrast, the subject sharp and centred, the background softly out of focus, quiet atmosphere, realistic textures, every detail described for a generator that knows nothing of this conversation, the camera moves slowly and smoothly, ambient sound of wind and distant birds, steady pace, no cuts"}}}', actions: [{ attendre: REFUSER }, { cliquer: GENERER }] }],
  },
];
const MODELES = process.env.MOODIX_JUGE_MODELES ?? '';

/** Le navigateur sans fenêtre et sa page, pilotés par CDP. */
async function navigateur(profil) {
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

/** Attend que `condition` (une expression de la page) soit vraie. */
async function attendre(page, condition, delai = 60000, quoi = condition) {
  const fin = Date.now() + delai;
  while (Date.now() < fin) {
    if (await page.evaluer(`Boolean(${condition})`)) return;
    await pause(150);
  }
  throw new Error('jamais vu : ' + quoi);
}

const libre = `(document.querySelector('#cancel')?.hidden !== false && !document.querySelector('.message-avatar.is-thinking') && document.querySelector('.message-actions'))`;

/** Joue un cas dans la page : une conversation neuve, chaque étape jusqu'à la fin de son tour. */
async function jouer(page, url, cas, image) {
  await page.evaluer('localStorage.clear(); sessionStorage.clear(); true');
  await page.envoyer('Page.navigate', { url });
  await pause(500);
  await attendre(page, `document.querySelector('#prompt') && document.readyState === 'complete' && !document.querySelector('#welcome')?.hidden`, 30000, 'la page prête');
  await pause(800);
  for (const etape of cas.etapes) {
    if (etape.joindre) {
      const { root } = (await page.envoyer('DOM.getDocument')).result;
      const { nodeId } = (await page.envoyer('DOM.querySelector', { nodeId: root.nodeId, selector: '#image-input' })).result;
      await page.envoyer('DOM.setFileInputFiles', { nodeId, files: [image] });
      await attendre(page, `document.querySelectorAll('#attachments > *').length > 0`, 15000, 'l’image jointe');
    }
    if (etape.regenerer) {
      await page.evaluer(`[...document.querySelectorAll('.message-action')].find(b => b.textContent.includes('Régénérer'))?.click(); true`);
      await pause(300);
    } else {
      await page.evaluer(`(() => { const p = document.querySelector('#prompt'); p.value = ${JSON.stringify(etape.ecrire)}; p.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
      await attendre(page, `!document.querySelector('#send').disabled`, 15000, 'Envoyer');
      await page.evaluer(`document.querySelector('#chat-form').requestSubmit(); true`);
    }
    for (const action of etape.actions ?? []) {
      if (action.pause) await pause(action.pause);
      // Le Studio tient la proposition : « Refuser » est là.
      if (action.attendre) await attendre(page, `document.querySelector(${JSON.stringify(action.attendre)})`, 90000, action.attendre);
      if (action.cliquer) {
        await attendre(page, `document.querySelector(${JSON.stringify(action.cliquer)})`, 60000, action.cliquer);
        await pause(700);
        await page.evaluer(`document.querySelector(${JSON.stringify(action.cliquer)}).click(); true`);
      }
      if (action.remplir) {
        const [champ, mots] = action.remplir;
        await attendre(page, `document.querySelector(${JSON.stringify(champ)})`, 60000, champ);
        await pause(700);
        await page.evaluer(`(() => { const c = document.querySelector(${JSON.stringify(champ)}); c.value = ${JSON.stringify(mots)}; c.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
      }
    }
    if (etape.valider) {
      await attendre(page, `document.querySelector('.compris-validate:not([hidden])')`, 60000, 'le bloc Compris');
      await pause(300);
      await page.evaluer(`document.querySelector('.compris-validate').click(); true`);
    }
    await pause(400);
    await attendre(page, libre, 120000, 'la fin du tour');
    await pause(600);
  }
}

/** Ce qu'un tirage au hasard change d'un serveur à l'autre : mis de côté pour comparer. */
function normaliser(texte) {
  return texte
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>')
    .replace(/call_[0-9a-zA-Z]+/g, '<appel>')
    .replace(/"(createdAt|updatedAt)":"[^"]*"/g, '"$1":"<date>"')
    .replace(/\?key=[0-9a-f]+/g, "?key=<cle>")
    // La copie réduite d’une image, faite par le canevas du navigateur : ses octets changent d’un navigateur lancé à
    // l’autre (l’ancien contre lui-même aussi, `--stabilite`).
    .replace(/data:image\/(png|jpeg);base64,[A-Za-z0-9+\/=]+/g, "data:image/$1;base64,<copie>")
    .replace(/"reasoning_seconds":[0-9.]+/g, '"reasoning_seconds":<s>')
    // Une création : sa graine tirée au hasard, et le nom de son fichier (sa date).
    .replace(/(\\*"seed\\*":)[0-9]+/g, '$1<graine>')
    .replace(/[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{2}-[0-9]{2}-[0-9]{2}_[a-z0-9-]+?_[0-9a-f]{4}\.(png|mp4|wav|glb)/g, '<fichier>.$1');
}

/** Ce que le faux modèle a reçu (`llama`, ou le faux fournisseur, `distant`), demande par demande. */
async function journalDe(dossier, quel) {
  const recus = join(dossier, 'journal', quel);
  const noms = existsSync(recus) ? (await readdir(recus)).sort() : [];
  const lus = [];
  for (const nom of noms) {
    const { adresse, corps } = JSON.parse(await readFile(join(recus, nom), 'utf8'));
    // Les comptes du contexte (la jauge) dépendent du moment où la page les demande : seules les réponses comptent.
    if (adresse.endsWith('/chat/completions')) lus.push(normaliser(corps));
  }
  return lus;
}

async function conversationsDe(serveur) {
  const entetes = { Authorization: 'Bearer ' + serveur.jeton };
  const liste = JSON.parse((await demander(serveur.url, { chemin: '/api/history', entetes })).corps.toString('utf8'));
  const lues = [];
  for (const resume of [...(liste.conversations ?? [])].reverse()) {
    const lue = JSON.parse((await demander(serveur.url, { chemin: `/api/history/${resume.id}`, entetes })).corps.toString('utf8'));
    lues.push(normaliser(JSON.stringify({ title: lue.title, incomplete: lue.incomplete, messages: lue.messages })));
  }
  return lues;
}

/** `nombre` images faites par l'ancien serveur, comme le Studio les fait, dans une conversation du projet. */
async function fairePrises(dossiers, nombre) {
  const serveur = await demarrer('ancien', dossiers, { depot, moodix: nouveau, fournisseurs: 'http://127.0.0.1:9' });
  const entetes = { Authorization: 'Bearer ' + serveur.jeton, 'Content-Type': 'application/json' };
  const poster = async (chemin, corps) =>
    JSON.parse((await demander(serveur.url, { methode: 'POST', chemin, entetes, corps: JSON.stringify(corps) })).corps.toString('utf8') || 'null');
  const lire = async chemin => JSON.parse((await demander(serveur.url, { chemin, entetes })).corps.toString('utf8') || 'null');
  const conversation = '0aaaaaaa-1bbb-4ccc-8ddd-eeeeeeeeeeee';
  await poster('/api/history/save', { id: conversation, messages: [{ role: 'user', content: 'Les prises du juge.' }], incomplete: false, instructions: '', projectId: 'inbox' });
  for (let rang = 0; rang < nombre; rang++) {
    for (let essai = 0; essai < 100 && (await lire('/api/status'))?.runner?.state !== 'ready'; essai++) await pause(200);
    const proposee = await poster('/api/tools/action', {
      name: 'create_image',
      conversationId: conversation,
      studio: true,
      project: 'inbox',
      arguments: { prompt: 'A red fox in the snow, the juge take ' + (rang + 1), seed: 11 + rang },
    });
    if (!proposee?.requestId) throw new Error('prise non proposée : ' + JSON.stringify(proposee).slice(0, 300));
    await poster('/api/tools/execute', { requestId: proposee.requestId, permission: 'once', approvalToken: proposee.approvalToken, studio: true });
    for (let essai = 0; essai < 300; essai++) {
      const job = await lire('/api/tools/job');
      if (['done', 'error', 'cancelled'].includes(job?.state) && !job.blocked) break;
      await pause(200);
    }
  }
  await serveur.fermer();
}

async function tirage(sorte, cas, racine, image) {
  const dossier = await mkdtemp(join(racine, sorte + '-' + cas.nom + '-'));
  const dossiers = await preparer(dossier, 'moteurs', { relais, faux: join(ici, 'faux') });
  if (cas.creation || cas.prises) {
    // Les workflows livrés trouvent leurs fichiers dans les modèles de MOODIX_JUGE_MODELES (lus seulement).
    const reglages = join(dossiers.donnees, 'generation.json'),
      lus = JSON.parse(await readFile(reglages, 'utf8'));
    await writeFile(reglages, JSON.stringify({ ...lus, modelsDir: MODELES, ...(cas.reglages ?? {}) }));
  }
  process.env.MOODIX_FAUX_JOURNAL = dossiers.journal;
  // Des prises d'avance, faites par l'ancien serveur ; le nouveau les reprend (`moodix reprendre`).
  if (cas.prises) await fairePrises(dossiers, cas.prises);
  if (cas.vision) {
    // Un modèle qui voit : un projecteur (factice) à côté de lui.
    const config = join(dossiers.donnees, 'config.json'),
      lu = JSON.parse(await readFile(config, 'utf8')),
      projecteur = join(dossiers.modeles, 'LLMs', 'Juge', 'mmproj-juge.gguf');
    await writeFile(projecteur, Buffer.from('GGUF\x03\0\0\0'));
    await writeFile(config, JSON.stringify({ ...lu, projectorPath: projecteur }));
  }
  const distant = cas.distant ? await lancerDistant(dossiers.journal) : null;
  const serveur = await demarrer(sorte, dossiers, { depot, moodix: nouveau, fournisseurs: distant?.base ?? 'http://127.0.0.1:9' });
  if (distant) {
    // Une connexion « Autre service » vers le faux fournisseur, choisie pour le chat (comme Paramètres › Moodix AI).
    const entetes = { Authorization: 'Bearer ' + serveur.jeton, 'Content-Type': 'application/json' };
    const garde = JSON.parse((await demander(serveur.url, { methode: 'POST', chemin: '/api/remote/save', entetes,
      corps: JSON.stringify({ preset: 'custom', name: 'Juge', baseUrl: distant.adresse, model: 'juge-1', key: 'cle-du-juge' }) })).corps.toString('utf8'));
    await demander(serveur.url, { methode: 'POST', chemin: '/api/remote/select', entetes, corps: JSON.stringify({ id: garde.saved.id }) });
  }
  const page = await navigateur(join(dossier, 'profil'));
  let erreur = null;
  try {
    await jouer(page, serveur.url, cas, image);
  } catch (probleme) {
    erreur = probleme.message;
    // Ce que la page montrait quand elle s'est arrêtée : gardé avec le dossier (`--garder`).
    const capture = await page.envoyer('Page.captureScreenshot', { format: 'png' });
    if (capture.result?.data) await writeFile(join(dossier, 'page.png'), Buffer.from(capture.result.data, 'base64'));
  }
  const recus = await journalDe(dossier, cas.distant ? 'distant' : 'llama');
  const conversations = await conversationsDe(serveur).catch(() => []);
  await page.fermer();
  await serveur.fermer();
  await distant?.fermer?.();
  if (!garder) await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  return { recus, conversations, erreur };
}

const choisis = valeur('--cas')?.split(',');
if (!existsSync(relais) || !existsSync(nouveau)) {
  const fait = spawnSync('cargo', ['build', '-p', 'moodix', '-p', 'moodix-juge-relais'], { cwd: rust, stdio: 'inherit' });
  if (fait.status !== 0) process.exit(1);
}
const racine = await mkdtemp(join(process.env.MOODIX_JUGE_TEMP || tmpdir(), 'boucle-'));
const image = join(racine, 'image.png');
// Une vraie image PNG de la page (de quoi faire sa copie réduite).
await copyFile(join(depot, 'public', 'apple-touch-icon.png'), image);
const bilan = [];
for (const cas of CAS.filter(cas => !choisis || choisis.includes(cas.nom))) {
  if ((cas.creation || cas.prises) && !MODELES) {
    console.log(JSON.stringify({ cas: cas.nom, passe: 'MOODIX_JUGE_MODELES manque' }));
    continue;
  }
  const ancien = await tirage('ancien', cas, racine, image);
  // `--stabilite` : l'ancien contre lui-même, pour savoir ce que la normalisation laisse varier.
  const nouveauTirage = await tirage(args.includes('--stabilite') ? 'ancien' : 'nouveau', cas, racine, image);
  const memesDemandes = ancien.recus.length === nouveauTirage.recus.length && ancien.recus.every((texte, rang) => texte === nouveauTirage.recus[rang]);
  const memesConversations = JSON.stringify(ancien.conversations) === JSON.stringify(nouveauTirage.conversations);
  const ligne = {
    cas: cas.nom,
    demandes: `${ancien.recus.length} / ${nouveauTirage.recus.length}`,
    texte: memesDemandes ? 'identique' : 'différent',
    conversation: memesConversations ? 'identique' : 'différente',
    erreurs: [ancien.erreur && 'ancien : ' + ancien.erreur, nouveauTirage.erreur && 'nouveau : ' + nouveauTirage.erreur].filter(Boolean),
  };
  bilan.push(ligne);
  console.log(JSON.stringify(ligne));
  // `--montrer` : la conversation gardée par le nouveau serveur, pour la lire.
  if (args.includes('--montrer')) console.log(nouveauTirage.conversations.join('\n').slice(0, 6000));
  if (!memesDemandes || !memesConversations) {
    const ecart = join(racine, cas.nom + '.ecart.json');
    await writeFile(ecart, JSON.stringify({ ancien, nouveau: nouveauTirage }, null, 1));
    console.log('  écart gardé : ' + ecart);
  }
}
const textes = bilan.filter(l => l.texte === 'identique').length,
  convs = bilan.filter(l => l.conversation === 'identique').length;
console.log(`\n${bilan.length} cas : texte reçu par le modèle identique ${textes}/${bilan.length}, conversation enregistrée identique ${convs}/${bilan.length}`);
if (!garder) await rm(racine, { recursive: true, force: true }).catch(() => {});
