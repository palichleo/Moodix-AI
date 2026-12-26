/**
 * La maquette et l'application côte à côte, dans la même situation, à la même taille.
 *
 *   node scripts/cote-a-cote.mjs <étape> [situation…] [--taille 1440x900] [--mouvement] [--sans-maquette]
 *
 * Images : rust/target/captures-refonte/<étape>/<situation>.png, la maquette à gauche, l'application à droite.
 * Les situations sont dans scripts/scenes/*.mjs : chaque fichier rend { nom: async a => … }, où `nom` est celui de la
 * maquette (situations.md) et la fonction amène l'application au même endroit. Sans nom : toutes celles de l'étape,
 * c'est-à-dire de scripts/scenes/<étape>.mjs.
 *
 * Ce que reçoit une situation (`a`) :
 *   js(code)               évalue dans la page, attend une promesse, rend sa valeur
 *   clic(sélecteur)        presse un élément visible (`clicDroit`, `clicMilieu`) ; `survol(sélecteur)` y mène la souris ;
 *                          `tirer(sélecteur, vers)` le prend et le lâche sur un autre ; `touche('Escape')`
 *   souris(x, y)           mène la souris à ce point de la fenêtre
 *   attendre(code, ms)     attend que `code` soit vrai
 *   poster(chemin, corps)  une demande au serveur d'essai, avec la clé de la page ('/api/…')
 *   dire(tour, conversation, evenement)   un événement de la boucle, sur le fil (`/api/essai/fil`)
 *   remplacer(motif, reponse)   la page reçoit `reponse` pour toute adresse qui contient `motif` ; null : la vraie
 *   pause(ms)
 * Une situation que la maquette n'a pas porte `seule: true` (Object.assign) : l'image ne montre que l'application.
 *
 * Un serveur d'essai neuf (données jetées à la fin), un navigateur sans fenêtre, rien sur la carte graphique.
 *   --sans-webgl       comme sur une machine sans carte utilisable : les images fixes
 *   --sans-carte       le processeur dessine tout (lent, et il occupe toute la machine)
 *   AXOLITHE_PROGRAMME   le programme compilé (sinon CARGO_TARGET_DIR/debug/axolithe.exe)
 *   AXOLITHE_MAQUETTE    le dossier de la maquette
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RACINE = fileURLToPath(new URL('..', import.meta.url)),
  MAQUETTE =
    process.env.AXOLITHE_MAQUETTE ||
    'F:/Programmation/local-UI/claude_design/maquette-toute-l-interface/maquette-toute-l-interface/page/index.html',
  PROGRAMME =
    process.env.AXOLITHE_PROGRAMME || join(process.env.CARGO_TARGET_DIR || join(RACINE, 'rust', 'target'), 'debug', 'axolithe.exe'),
  NAVIGATEUR = [
    process.env.AXOLITHE_BROWSER,
    'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ].find(chemin => chemin && existsSync(chemin));
const pause = ms => new Promise(fini => setTimeout(fini, ms));
/** Le fond et le métal se dessinent sur la carte, comme chez l'utilisateur ; par le processeur, ils prennent six cœurs. */
const CARTE = ['--use-angle=d3d11', '--ignore-gpu-blocklist'];

const options = process.argv.slice(2),
  valeur = nom => (options.includes(nom) ? options.splice(options.indexOf(nom), 2)[1] : ''),
  drapeau = nom => options.includes(nom) && Boolean(options.splice(options.indexOf(nom), 1)),
  [LARGE, HAUT] = (valeur('--taille') || '1440x900').split('x').map(Number),
  mouvement = drapeau('--mouvement'),
  sansMaquette = drapeau('--sans-maquette'),
  sansWebgl = drapeau('--sans-webgl'),
  DESSIN = sansWebgl ? ['--disable-gpu', '--disable-3d-apis'] : drapeau('--sans-carte') ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : CARTE,
  [etape, ...voulues] = options;
if (!etape) {
  console.error('Usage : node scripts/cote-a-cote.mjs <étape> [situation…]');
  process.exit(2);
}
if (!NAVIGATEUR || !existsSync(PROGRAMME)) {
  console.error(NAVIGATEUR ? `Programme introuvable : ${PROGRAMME}` : 'Aucun navigateur trouvé.');
  process.exit(2);
}

const scenes = {},
  dossierScenes = new URL('./scenes/', import.meta.url),
  duFichier = {};
for (const nom of (await readdir(dossierScenes)).filter(nom => nom.endsWith('.mjs'))) {
  const lues = (await import(new URL(nom, dossierScenes).href)).default;
  duFichier[nom.slice(0, -4)] = lues;
  Object.assign(scenes, lues);
}
// Une situation que deux fichiers portent (« accueil », « p-interface ») : celle de l'étape demandée.
Object.assign(scenes, duFichier[etape]);
const situations = voulues.length ? voulues : Object.keys(duFichier[etape] ?? {}),
  inconnues = situations.filter(nom => !scenes[nom]);
if (!situations.length || inconnues.length) {
  console.error(inconnues.length ? `Situation sans scène : ${inconnues.join(', ')}` : `Aucune scène pour « ${etape} ».`);
  process.exit(2);
}

const travail = await mkdtemp(join(tmpdir(), 'axolithe-cote-')),
  sortie = join(RACINE, 'rust', 'target', 'captures-refonte', etape),
  enfants = [];
await mkdir(sortie, { recursive: true });
let echecs = 0;
try {
  // ---------- le serveur d'essai
  const donnees = join(travail, 'donnees'),
    serveur = spawn(
      PROGRAMME,
      ['serve', '--port', '0', '--data-dir', donnees, '--models-dir', join(donnees, 'models'), '--public-dir', join(RACINE, 'public')],
      { env: { ...process.env, AXOLITHE_COFFRE: 'memoire' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    );
  enfants.push(serveur);
  let journal = '';
  for (const flux of [serveur.stdout, serveur.stderr]) flux.on('data', morceau => (journal += morceau));
  const adresse = await jusque(() => journal.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0], 20_000, () => 'Le serveur ne répond pas :\n' + journal);

  // ---------- le navigateur
  const profil = join(travail, 'profil');
  enfants.push(
    spawn(
      NAVIGATEUR,
      [
        '--headless=new', ...DESSIN, '--mute-audio', '--hide-scrollbars',
        '--remote-debugging-port=0', `--user-data-dir=${profil}`, '--no-first-run', '--no-default-browser-check',
        '--allow-file-access-from-files', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', 'about:blank',
      ],
      { stdio: 'ignore', windowsHide: true },
    ),
  );
  const port = await jusque(async () => (await readFile(join(profil, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0].trim(), 20_000, () => 'Le navigateur ne répond pas.');
  const onglet = async () => ouvrirOnglet(await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json());

  const maquette = sansMaquette ? null : await onglet(),
    planche = await onglet();
  for (const nom of situations) {
    // Une page neuve par situation : aucune ne dépend de celle d'avant.
    const application = await onglet();
    try {
      await application.aller(adresse);
      await application.attendre(`document.body.dataset.view && document.documentElement.dataset.fond`, 15_000);
      await pause(800);
      await scenes[nom]({ ...application.outils(adresse), donnees });
      await pause(900);
      const droite = await application.image();
      let image = droite;
      if (maquette && !scenes[nom].seule) {
        await maquette.aller(`${pathToFileURL(MAQUETTE).href}?ecran=${nom}&seul=1${mouvement ? '' : '&fige=1'}`);
        await pause(1500);
        image = await planche.coller(await maquette.image(), droite);
      }
      const fichier = join(sortie, nom + (sansWebgl ? '-sans-webgl' : '') + '.png');
      await writeFile(fichier, Buffer.from(image, 'base64'));
      const erreurs = application.erreurs.length ? `\n    console : ${[...new Set(application.erreurs)].join('\n    console : ')}` : '';
      console.log(`${nom} : ${fichier}${erreurs}`);
    } catch (erreur) {
      echecs++;
      console.error(`${nom} : ÉCHEC, ${erreur.message}`);
    }
    await application.fermer();
  }
} finally {
  for (const enfant of enfants) enfant.kill();
  await pause(600);
  await rm(travail, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 }).catch(() => {});
}
process.exit(echecs ? 1 : 0);

async function jusque(lire, delai, dire) {
  for (const fin = Date.now() + delai; Date.now() < fin; await pause(120)) {
    const lu = await lire();
    if (lu) return lu;
  }
  throw new Error(dire());
}

/** Un onglet du navigateur, conduit par son protocole. */
async function ouvrirOnglet(cible) {
  const prise = new WebSocket(cible.webSocketDebuggerUrl),
    attendus = new Map(),
    remplacees = new Map(),
    erreurs = [];
  let numero = 0,
    chargee = () => {};
  await new Promise((oui, non) => ((prise.onopen = oui), (prise.onerror = non)));
  const envoyer = (method, params = {}) =>
    new Promise((oui, non) => {
      // Rien n'attend sans fin : une demande restée sans réponse le dit.
      const garde = setTimeout(() => non(new Error(`${method} : aucune réponse en 60 s`)), 60_000);
      attendus.set(++numero, reponse => (clearTimeout(garde), reponse.error ? non(new Error(`${method} : ${reponse.error.message}`)) : oui(reponse.result)));
      prise.send(JSON.stringify({ id: numero, method, params }));
    });
  prise.onmessage = ({ data }) => {
    const { id, method, params, ...reste } = JSON.parse(data);
    if (id) {
      attendus.get(id)?.(reste);
      attendus.delete(id);
    } else if (method === 'Page.loadEventFired') chargee();
    // « Quitter la page ? » (une réponse en cours, rechargée) : sans réponse, l'onglet ne répond plus à rien.
    else if (method === 'Page.javascriptDialogOpening') void envoyer('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
    else if (method === 'Runtime.exceptionThrown') erreurs.push((params.exceptionDetails.exception?.description ?? params.exceptionDetails.text).split('\n')[0]);
    else if (method === 'Runtime.consoleAPICalled' && params.type === 'error') erreurs.push(params.args.map(un => un.value ?? un.description).join(' ').slice(0, 200));
    else if (method === 'Log.entryAdded' && params.entry.level === 'error') erreurs.push(`${params.entry.text} ${params.entry.url ?? ''}`);
    else if (method === 'Fetch.requestPaused') {
      const [, corps] = [...remplacees].find(([motif]) => params.request.url.includes(motif)) ?? [];
      void (corps === undefined
        ? envoyer('Fetch.continueRequest', { requestId: params.requestId })
        : envoyer('Fetch.fulfillRequest', {
            requestId: params.requestId,
            responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
            body: Buffer.from(JSON.stringify(corps)).toString('base64'),
          })
      ).catch(() => {});
    }
  };
  for (const domaine of ['Page', 'Runtime', 'Log']) await envoyer(domaine + '.enable');
  // Ici, pas de carte graphique : le dessin au processeur, que la page refuse d'ordinaire (vivant/gl.mjs), est permis.
  await envoyer('Page.addScriptToEvaluateOnNewDocument', {
    source: `{ const vrai = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (sorte, options) { return vrai.call(this, sorte, options && { ...options, failIfMajorPerformanceCaveat: false }); }; }`,
  });
  await envoyer('Emulation.setDeviceMetricsOverride', { width: LARGE, height: HAUT, deviceScaleFactor: 1, mobile: false });
  if (!mouvement) await envoyer('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });

  const js = async expression => {
    const { result, exceptionDetails } = await envoyer('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (exceptionDetails) throw new Error((exceptionDetails.exception?.description ?? exceptionDetails.text).split('\n').slice(0, 2).join(' '));
    return result.value;
  };
  const attendre = (code, delai = 6000) => jusque(() => js(`Boolean(${code})`), delai, () => `jamais vrai : ${code}`);
  const milieu = selecteur =>
    js(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(selecteur)})].find(e => e.checkVisibility()); if (!e) return null;
      e.scrollIntoView({ block: 'nearest' }); const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`).then(ou => {
      if (!ou) throw new Error(`rien à l'écran pour ${selecteur}`);
      return ou;
    });
  const souris = (type, ou, plus = {}) => envoyer('Input.dispatchMouseEvent', { type, ...ou, button: 'none', ...plus });
  return {
    erreurs,
    attendre,
    aller: async url => {
      const prete = new Promise(fini => (chargee = fini));
      await envoyer('Page.navigate', { url });
      await Promise.race([prete, pause(15_000)]);
    },
    // Un onglet derrière un autre ne se dessine pas : il passe devant d'abord.
    image: async () => {
      await envoyer('Page.bringToFront');
      return (await envoyer('Page.captureScreenshot', { format: 'png' })).data;
    },
    /** Deux images en une, un filet entre elles. */
    coller: (gauche, droite) =>
      js(`(async () => { const lire = async d => { const i = new Image(); i.src = 'data:image/png;base64,' + d; await i.decode(); return i; };
        const [g, d] = await Promise.all([lire(${JSON.stringify(gauche)}), lire(${JSON.stringify(droite)})]), t = document.createElement('canvas');
        t.width = g.width + d.width + 12; t.height = Math.max(g.height, d.height); const c = t.getContext('2d');
        c.fillStyle = '#fff'; c.fillRect(0, 0, t.width, t.height); c.drawImage(g, 0, 0); c.drawImage(d, g.width + 12, 0);
        return t.toDataURL('image/png').split(',')[1]; })()`),
    fermer: () => fetch(`http://127.0.0.1:${port(cible)}/json/close/${cible.id}`).then(() => prise.close()).catch(() => {}),
    outils: adresse => {
      const poster = (chemin, corps) =>
        js(`(async () => { const { token } = await (await fetch('/api/bootstrap?brief=1')).json().catch(() => ({}));
          const r = await fetch(${JSON.stringify(chemin)}, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: ${JSON.stringify(JSON.stringify(corps ?? {}))} });
          if (!r.ok) throw new Error(${JSON.stringify(chemin)} + ' : ' + r.status + ' ' + (await r.text()).slice(0, 200)); return r.json().catch(() => null); })()`);
      const presser = async (selecteur, button) => {
        const ou = await milieu(selecteur);
        await souris('mouseMoved', ou);
        await souris('mousePressed', ou, { button, clickCount: 1 });
        await souris('mouseReleased', ou, { button, clickCount: 1 });
        await pause(350);
      };
      return {
        adresse, js, attendre, pause, poster,
        dire: (tour, conversationId, evenement) => poster('/api/essai/fil', { tour, conversationId, evenement }),
        survol: async selecteur => souris('mouseMoved', await milieu(selecteur)),
        souris: (x, y) => souris('mouseMoved', { x, y }),
        clic: selecteur => presser(selecteur, 'left'),
        clicDroit: selecteur => presser(selecteur, 'right'),
        clicMilieu: selecteur => presser(selecteur, 'middle'),
        /** Prend un élément à la souris et le lâche sur un autre. */
        tirer: async (selecteur, vers) => {
          const de = await milieu(selecteur),
            la = await milieu(vers);
          await envoyer('Page.bringToFront');
          await souris('mouseMoved', de);
          await souris('mousePressed', de, { button: 'left', buttons: 1, clickCount: 1 });
          for (let i = 1; i <= 12; i++) await souris('mouseMoved', { x: de.x + ((la.x - de.x) * i) / 12, y: de.y }, { button: 'left', buttons: 1 });
          await souris('mouseReleased', la, { button: 'left', clickCount: 1 });
          await pause(200);
        },
        touche: async touche => {
          const code = { Backspace: 8, Tab: 9, Enter: 13, Escape: 27, ' ': 32, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }[touche] ?? 0,
            texte = touche === 'Enter' ? '\r' : touche.length === 1 ? touche : undefined;
          for (const type of ['keyDown', 'keyUp'])
            await envoyer('Input.dispatchKeyEvent', { type: type === 'keyDown' && !texte ? 'rawKeyDown' : type, key: touche, code: touche, windowsVirtualKeyCode: code, ...(type === 'keyDown' && texte ? { text: texte } : {}) });
          await pause(60);
        },
        remplacer: async (motif, reponse) => {
          if (reponse === null) remplacees.delete(motif);
          else remplacees.set(motif, reponse);
          await envoyer('Fetch.enable', { patterns: [{ urlPattern: '*/api/*' }] });
        },
      };
    },
  };
}
function port(cible) {
  return new URL(cible.webSocketDebuggerUrl).port;
}
