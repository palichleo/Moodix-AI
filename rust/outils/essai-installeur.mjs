// Conduit le vrai installeur sans le montrer (compilation de mise au point, Windows) :
//
//   node rust/outils/essai-installeur.mjs etats --programme <installer-axolithe.exe> --captures <dossier> [nom…]
//   node rust/outils/essai-installeur.mjs ouverture --programme <…> [--fois 7]
//   node rust/outils/essai-installeur.mjs gestes --programme <…>
//   node rust/outils/essai-installeur.mjs parcours --programme <…> --paquet <axolithe-….zip> [--captures <dossier>]
//
// « etats » : chaque écran, mis dans son état par les messages que la fenêtre enverrait (rien ne s'installe), et son
// image. « ouverture » : le temps entre le lancement et la page dessinée. « gestes » : la souris, le clavier, les bulles et
// ce qu'une avancée touche (essai-installeur-gestes.mjs). « parcours » : installer, couper, reprendre,
// réparer, mettre à jour par-dessus un vrai Axolithe ouvert, désinstaller, réinstaller, pour de vrai (sans les
// téléchargements), bouton par bouton (essai-installeur-parcours.mjs). La fenêtre est voilée, à sa vraie place ; tout
// s'écrit sous une racine d'essai, effacée ensuite.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ETATS } from '../crates/axolithe-setup/interface/etats-essai.mjs';

const attendre = ms => new Promise(suite => setTimeout(suite, ms));
const portLibre = () =>
  new Promise((suite, refus) => {
    const ecoute = createServer();
    ecoute.on('error', refus);
    ecoute.listen(0, '127.0.0.1', () => {
      const { port } = ecoute.address();
      ecoute.close(() => suite(port));
    });
  });

/** Lance l'installeur voilé et s'attache à sa page. `evaluer(code)`, `capturer(fichier)`, `jusqu_a(code)`, `fermer()`. */
export async function lancer(programme, { racine, arguments: plus = [], env = {}, navigateur = '' } = {}) {
  const port = await portLibre(),
    debut = performance.now();
  const processus = spawn(programme, ['--racine-essai', racine, ...plus], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      AXOLITHE_INSTALLEUR_VOILE: '1',
      AXOLITHE_COFFRE: 'memoire',
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} ${navigateur}`.trim(),
      ...env,
    },
  });
  let dit = '';
  for (const flux of [processus.stdout, processus.stderr]) flux.on('data', morceau => (dit += morceau));
  let page = null;
  while (!page) {
    if (processus.exitCode !== null) throw new Error(`L'installeur s'est arrêté (${processus.exitCode}) : ${dit}`);
    if (performance.now() - debut > 30_000) throw new Error(`La page ne répond pas : ${dit}`);
    page = await fetch(`http://127.0.0.1:${port}/json/list`)
      .then(reponse => reponse.json())
      .then(pages => pages.find(une => une.type === 'page' && une.url.includes('localhost')))
      .catch(() => null);
    if (!page) await attendre(20);
  }
  const prise = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((suite, refus) => ((prise.onopen = suite), (prise.onerror = refus)));
  let compte = 0;
  const attendues = new Map(),
    erreurs = [];
  prise.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.method === 'Runtime.exceptionThrown') erreurs.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') erreurs.push(`${m.params.entry.text} ${m.params.entry.url ?? ''}`);
    attendues.get(m.id)?.(m);
    attendues.delete(m.id);
  };
  // La fenêtre partie, plus rien ne répondra.
  prise.onclose = () => {
    for (const rendre of attendues.values()) rendre({ error: { message: 'la fenêtre est partie' } });
    attendues.clear();
  };
  const demander = (method, params = {}) =>
    new Promise((suite, refus) => {
      if (prise.readyState !== WebSocket.OPEN) return refus(new Error('la fenêtre est partie'));
      attendues.set(++compte, m => (m.error ? refus(new Error(`${method} : ${m.error.message}`)) : suite(m.result)));
      prise.send(JSON.stringify({ id: compte, method, params }));
    });
  await demander('Runtime.enable');
  await demander('Log.enable');
  const evaluer = async expression => {
    const { result, exceptionDetails } = await demander('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const jusqu_a = async (condition, delai = 20_000) => {
    const fin = performance.now() + delai;
    while (performance.now() < fin) {
      const vu = await evaluer(condition);
      if (vu) return vu;
      await attendre(30);
    }
    throw new Error(`Attendu en vain : ${condition}`);
  };
  return {
    processus,
    debut,
    erreurs,
    evaluer,
    jusqu_a,
    demander,
    dit: () => dit,
    // (Ce qui s'en va, « part », ne se presse plus.)
    presser: mot => evaluer(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(mot)} && b.getAttribute('aria-disabled') !== 'true' && !b.disabled && !b.closest('.part')); if (!b) throw new Error('Pas de bouton : ' + ${JSON.stringify(mot)}); b.click(); return true; })()`),
    async capturer(fichier) {
      const { data } = await demander('Page.captureScreenshot', { format: 'png' });
      writeFileSync(fichier, Buffer.from(data, 'base64'));
    },
    async fermer() {
      prise.close();
      if (processus.exitCode === null) {
        const fini = new Promise(suite => processus.once('exit', suite));
        processus.kill();
        await Promise.race([fini, attendre(5000)]);
      }
    },
  };
}

/** La page est là, ses lettres chargées, son premier écran dessiné. */
export const PRETE = `Boolean(globalThis.installeur?.etat.depart || (globalThis.installeur && document.querySelector('h1'))) && document.fonts.status === 'loaded'`;

async function etats(programme, dossier, voulus) {
  mkdirSync(dossier, { recursive: true });
  const racine = mkdtempSync(join(tmpdir(), 'installeur-etats-'));
  const vue = await lancer(programme, { racine });
  let mal = 0;
  try {
    await vue.jusqu_a(PRETE);
    // La machine lue, plus rien n'arrive de la fenêtre : chaque état est le nôtre seul.
    await vue.jusqu_a('installeur.etat.creation !== null').catch(() => {});
    const neuf = await vue.evaluer(`(globalThis.neuf = structuredClone({ ...installeur.etat }), true)`);
    if (!neuf) throw new Error('état de départ');
    for (const [nom, poser] of Object.entries(ETATS)) {
      if (voulus.length && !voulus.some(v => nom.startsWith(v))) continue;
      vue.erreurs.length = 0;
      await vue.evaluer(`(async () => { localStorage.removeItem('avancee');
        Object.assign(installeur.etat, structuredClone(globalThis.neuf)); const r = m => installeur.recevoir(m), etat = installeur.etat, aller = installeur.aller;
        await (${poser})({ r, etat, aller }); return true; })()`);
      await attendre(900);
      // Rien ne sort de la fenêtre.
      const dehors = await vue.evaluer(`[...document.querySelectorAll('#fenetre *')].filter(e => { if (!e.getClientRects().length || e.closest('svg, #bulle, #nombre:disabled, .part, .journal')) return false; const b = e.getBoundingClientRect(); return b.width && (b.bottom > innerHeight + 1 || b.right > innerWidth + 1 || b.left < -1 || b.top < -1); }).map(e => e.tagName + '.' + e.className + ' « ' + e.textContent.slice(0, 40) + ' »')`);
      await vue.capturer(join(dossier, `${nom}.png`));
      // Deux choses écrites ne se touchent pas : la colonne, le bloc, et ce qui est en bas.
      const dessus = await vue.evaluer(`(() => { const zones = ['colonne', 'bloc', 'bas', 'pied', 'coin'].map(id => { const dedans = [...document.getElementById(id).querySelectorAll('*')].filter(e => e.getClientRects().length && !e.closest('svg') && (e.matches('button, input, .rang') || !e.childElementCount && e.matches('span, p:not(.intitule), h1'))).map(e => e.getBoundingClientRect()); return dedans.length ? [id, Math.min(...dedans.map(b => b.top)), Math.max(...dedans.map(b => b.bottom)), Math.min(...dedans.map(b => b.left)), Math.max(...dedans.map(b => b.right))] : null; }).filter(Boolean); return zones.flatMap((a, i) => zones.slice(i + 1).filter(b => a[1] < b[2] - 1 && b[1] < a[2] - 1 && a[3] < b[4] - 1 && b[3] < a[4] - 1).map(b => a[0] + ' et ' + b[0])); })()`);
      const mauvais = [...vue.erreurs, ...dehors.map(d => 'dehors : ' + d), ...dessus.map(d => 'se touchent : ' + d)];
      if (mauvais.length) mal++;
      console.log(mauvais.length ? '✗' : '✓', nom, mauvais.join(' | '));
    }
  } finally {
    await vue.fermer();
    await attendre(400);
    rmSync(racine, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  return mal;
}

async function ouverture(programme, fois) {
  const temps = [];
  for (let i = 0; i < fois; i++) {
    const racine = mkdtempSync(join(tmpdir(), 'installeur-ouverture-'));
    const vue = await lancer(programme, { racine });
    try {
      // L'heure où la page a peint son premier contenu, sur l'horloge du système.
      await vue.jusqu_a(PRETE);
      const peinte = await vue.jusqu_a(`(() => { const p = performance.getEntriesByName('first-contentful-paint')[0]; return p ? performance.timeOrigin + p.startTime : 0; })()`);
      temps.push(peinte - (performance.timeOrigin + vue.debut));
    } finally {
      await vue.fermer();
      await attendre(300);
      rmSync(racine, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }
  temps.sort((a, b) => a - b);
  console.log(JSON.stringify({ programme, fois, mediane: Math.round(temps[temps.length >> 1]), min: Math.round(temps[0]), max: Math.round(temps.at(-1)) }));
}

async function commander() {
  const [quoi, ...suite] = process.argv.slice(2);
  const option = nom => (suite.includes(nom) ? suite.splice(suite.indexOf(nom), 2)[1] : undefined);
  const programme = option('--programme'),
    captures = option('--captures'),
    fois = Number(option('--fois') ?? 7);
  if (!programme) throw new Error('--programme <installer-axolithe.exe> (compilation de mise au point)');
  if (quoi === 'etats') process.exitCode = (await etats(programme, captures ?? 'captures', suite)) ? 1 : 0;
  else if (quoi === 'ouverture') await ouverture(programme, fois);
  else if (quoi === 'gestes') await (await import('./essai-installeur-gestes.mjs')).gestes(programme);
  else if (quoi === 'parcours') {
    const { parcours } = await import('./essai-installeur-parcours.mjs');
    await parcours(programme, option('--paquet'), captures);
  } else throw new Error('etats, ouverture, gestes ou parcours');
}
// (Sans l'attendre ici : `parcours` relit ce module, qui doit avoir fini de se lire.)
if (process.argv[1]?.endsWith('essai-installeur.mjs'))
  commander().catch(erreur => {
    console.error(erreur);
    process.exitCode = 1;
  });
