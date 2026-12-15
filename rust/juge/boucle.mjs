// Le juge de la boucle de l'agent : les mêmes conversations, écrites dans la vraie page par un navigateur sans
// fenêtre, l'une conduite par l'ancienne page (serveur Node, /api/chat), l'autre par le serveur Rust (/api/tours).
// Comparés : le texte reçu par le faux llama-server, demande par demande, au caractère près (les identifiants tirés
// au hasard mis de côté), et la conversation enregistrée.
//
//   node rust/juge/boucle.mjs [--nouveau <moodix>] [--garder] [--cas chat,refus]
// MOODIX_JUGE_TEMP : où mettre les dossiers de travail.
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
];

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
    .replace(/"reasoning_seconds":[0-9.]+/g, '"reasoning_seconds":<s>');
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

async function tirage(sorte, cas, racine, image) {
  const dossier = await mkdtemp(join(racine, sorte + '-' + cas.nom + '-'));
  const dossiers = await preparer(dossier, 'moteurs', { relais, faux: join(ici, 'faux') });
  if (cas.vision) {
    // Un modèle qui voit : un projecteur (factice) à côté de lui.
    const config = join(dossiers.donnees, 'config.json'),
      lu = JSON.parse(await readFile(config, 'utf8')),
      projecteur = join(dossiers.modeles, 'LLMs', 'Juge', 'mmproj-juge.gguf');
    await writeFile(projecteur, Buffer.from('GGUF\x03\0\0\0'));
    await writeFile(config, JSON.stringify({ ...lu, projectorPath: projecteur }));
  }
  process.env.MOODIX_FAUX_JOURNAL = dossiers.journal;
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
