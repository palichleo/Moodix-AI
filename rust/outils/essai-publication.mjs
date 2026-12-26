// Toute la chaîne d'une mise à jour, avec une clé jetable et rien dehors (Windows, compilation de mise au point) :
//
//   node rust/outils/essai-publication.mjs <dossier de installer-axolithe.exe, axolithe-lanceur.exe, axolithe-publier.exe et axolithe.exe>
//
// La clé, deux versions fabriquées, « publiées » par un petit serveur de cet ordinateur, signées par publier.mjs sur la
// branche `canal` d'un dépôt d'essai (`main` avance jusqu'à la balise de la version) ;
// une copie installée, ouverte, voit la nouvelle, la télécharge (coupée une fois), la pose, redémarre seule, garde ses
// données. Puis une version qui ne démarre pas : celle d'avant revient.
// La « nouvelle » version est le même programme, son numéro réécrit sur place.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { copyFileSync, cpSync, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const ici = dirname(fileURLToPath(import.meta.url)),
  depot = resolve(ici, '..', '..'),
  outils = resolve(process.argv[2] ?? '.'),
  exe = nom => join(outils, `${nom}.exe`),
  attendre = ms => new Promise(suite => setTimeout(suite, ms)),
  debut = performance.now(),
  dit = quoi => console.log('✓', quoi, `(${Math.round((performance.now() - debut) / 1000)} s)`);
const DE = '0.7.0-dev',
  // Même longueur : le numéro se remplace dans le programme sans rien décaler.
  VERS = '0.7.10001',
  CASSEE = '0.7.10002';
const bac = mkdtempSync(join(tmpdir(), 'publication-')),
  publiees = join(bac, 'publiees'),
  origine = join(bac, 'origine.git'),
  racine = join(bac, 'Chez lui é');
const commande = (programme, args, options = {}) => execFileSync(programme, args, { encoding: 'utf8', windowsHide: true, ...options });
const env = { ...process.env, AXOLITHE_COFFRE: 'memoire', AXOLITHE_PUBLIER: exe('axolithe-publier'), AXOLITHE_MAJ_DELAI: '20' };

/** Une version telle qu'elle s'installe, son paquet. */
function fabriquer(version, casser = false) {
  const etage = join(bac, `etage-${version}`);
  mkdirSync(join(etage, 'outils'), { recursive: true });
  const programme = readFileSync(exe('axolithe')),
    ancien = Buffer.from(DE),
    neuf = Buffer.from(version.padEnd(DE.length));
  for (let i = programme.indexOf(ancien); version !== DE && i >= 0; i = programme.indexOf(ancien, i + 1)) neuf.copy(programme, i);
  writeFileSync(join(etage, 'axolithe.exe'), casser ? 'pas un programme' : programme);
  copyFileSync(exe('axolithe-lanceur'), join(etage, 'outils', 'axolithe-lanceur.exe'));
  copyFileSync(exe('installer-axolithe'), join(etage, 'outils', 'installer-axolithe.exe'));
  cpSync(join(depot, 'public'), join(etage, 'public'), { recursive: true });
  mkdirSync(join(etage, 'runner'));
  copyFileSync(join(depot, 'runner', 'downloads.json'), join(etage, 'runner', 'downloads.json'));
  const dossier = join(publiees, `v${version}`);
  mkdirSync(dossier, { recursive: true });
  const paquet = join(dossier, `axolithe-${version}-windows-x86_64.zip`);
  commande(exe('axolithe-publier'), ['paquet', '--dossier', etage, '--version', version, '--vers', paquet], { stdio: 'ignore' });
  commande(exe('axolithe-publier'), ['complet', '--installeur', exe('installer-axolithe'), '--paquet', paquet, '--vers', join(dossier, `Installer-Axolithe-${version}-windows-x86_64.exe`)], { stdio: 'ignore' });
  rmSync(etage, { recursive: true, force: true });
  return paquet;
}

// Ce que GitHub servirait : les fichiers publiés, et la branche `canal`. `couper` : le prochain paquet s'arrête au milieu.
let couper = false;
const site = createServer((demande, reponse) => {
  if (demande.url.startsWith('/canal/')) {
    try {
      const nom = demande.url.slice('/canal/'.length);
      return reponse.end(execFileSync('git', ['--git-dir', origine, 'show', `canal:${nom}`], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }));
    } catch {
      return reponse.writeHead(404).end();
    }
  }
  const fichier = join(publiees, demande.url);
  if (!existsSync(fichier)) return reponse.writeHead(404).end();
  const taille = statSync(fichier).size,
    de = Number(demande.headers.range?.match(/^bytes=(\d+)-/)?.[1] ?? 0);
  reponse.writeHead(de ? 206 : 200, { 'content-length': taille - de, 'accept-ranges': 'bytes', etag: '"essai"', ...(de && { 'content-range': `bytes ${de}-${taille - 1}/${taille}` }) });
  const flux = createReadStream(fichier, { start: de });
  if (couper && !demande.url.includes('Installer')) {
    couper = false;
    let parti = 0;
    flux.on('data', morceau => (parti += morceau.length) > taille / 2 && (flux.destroy(), reponse.destroy()));
  }
  flux.pipe(reponse);
});
await new Promise(suite => site.listen(0, '127.0.0.1', suite));
const adresse = `http://127.0.0.1:${site.address().port}`;

let port = 0,
  jeton = '';
const demander = async (chemin, corps) => {
  const reponse = await fetch(`http://127.0.0.1:${port}/api/${chemin}`, {
    method: corps ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${jeton}`, 'content-type': 'application/json' },
    body: corps && JSON.stringify(corps),
    signal: AbortSignal.timeout(5000),
  });
  return { statut: reponse.status, ...(await reponse.json()) };
};
const bref = () => fetch(`http://127.0.0.1:${port}/api/bootstrap?brief=1`, { signal: AbortSignal.timeout(3000) }).then(r => r.json()).catch(() => null);
const jusqu_a = async (quoi, condition, delai = 60_000) => {
  const fin = performance.now() + delai;
  for (;;) {
    const vu = await condition();
    if (vu) return vu;
    if (performance.now() > fin) throw new Error(`Attendu en vain : ${quoi}`);
    await attendre(100);
  }
};
/** Suit une mise à jour jusqu'au serveur suivant ; rend les états vus, dans l'ordre. */
async function mettreAJour(prompt) {
  const session = texte => ({ messages: [], images: [], conversationId: null, title: '', prompt: texte });
  const vus = [],
    avant = jeton;
  const partie = await demander('updates/install', { session: session('au début') });
  assert.equal(partie.statut, 202, partie.error);
  const suivant = await jusqu_a('le serveur suivant', async () => {
    const etat = await demander('updates/install').catch(() => null);
    if (etat) {
      const nom = etat.step ? `${etat.state}:${etat.step}` : etat.state;
      if (vus.at(-1)?.nom !== nom) vus.push({ nom, ...etat });
      else Object.assign(vus.at(-1), etat);
      if (etat.state === 'error') throw Object.assign(new Error(etat.error), { vus });
      if (etat.state === 'ready') await demander('updates/restart', { session: session(prompt) });
    }
    const b = await bref();
    return b && b.token !== avant && !b.updating && b;
  });
  jeton = suivant.token;
  return { vus, version: suivant.version };
}

try {
  // ---------- le geste de Léo, une fois : la clé
  const publique = join(bac, 'cle-publique.txt'),
    cle = join(bac, 'cle', 'axolithe-signature.cle');
  writeFileSync(publique, '# essai\n');
  // (Sans bloquer : c'est ce programme qui lui sert les fichiers publiés.)
  const publier = (...args) => promisify(execFile)(process.execPath, [join(ici, 'publier.mjs'), ...args, '--cle', cle], { env, windowsHide: true });
  await publier('cle', '--publique', publique);
  env.AXOLITHE_CLE_PUBLIQUE_ESSAI = readFileSync(publique, 'utf8').trim().split('\n').at(-1);
  await assert.rejects(publier('cle', '--publique', publique), 'une clé ne se refait pas');
  dit('la clé, et sa moitié publique');

  // ---------- une version publiée, signée, sur la branche `canal`
  commande('git', ['init', '--bare', '--quiet', origine]);
  const premier = fabriquer(DE);
  fabriquer(VERS);
  // Un dépôt de travail à part, avec un fichier préparé : signer n'y touche pas.
  const travail = join(bac, 'travail');
  commande('git', ['init', '--quiet', travail]);
  for (const [nom, valeur] of [['user.name', 'essai'], ['user.email', 'essai@exemple.invalid']]) commande('git', ['config', nom, valeur], { cwd: travail });
  // `main` un enregistrement derrière la balise de la nouvelle version.
  const git = (...args) => commande('git', args, { cwd: travail }).trim();
  git('commit', '--quiet', '--allow-empty', '-m', 'avant');
  git('push', '--quiet', origine, 'HEAD:refs/heads/main');
  git('commit', '--quiet', '--allow-empty', '-m', 'la version');
  git('tag', `v${VERS}`);
  git('push', '--quiet', origine, `v${VERS}`);
  writeFileSync(join(travail, 'en-cours.txt'), 'x');
  commande('git', ['add', 'en-cours.txt'], { cwd: travail });
  const signer = version => publier('signer', version, '--adresse', adresse, '--distant', origine, '--depot', travail);
  await signer(VERS);
  assert.equal(commande('git', ['status', '--porcelain'], { cwd: travail }).trim(), 'A  en-cours.txt', 'les fichiers de travail ne bougent pas');
  assert.deepEqual(commande('git', ['--git-dir', origine, 'branch', '--format=%(refname:short)']).trim().split('\n'), ['canal', 'main']);
  assert.equal(commande('git', ['--git-dir', origine, 'rev-parse', 'main']).trim(), git('rev-parse', `v${VERS}`), 'main suit la version signée');
  await assert.rejects(signer(VERS), 'la même version ne se signe pas deux fois');
  dit('publiée et signée');

  // ---------- une copie installée la voit, la prend, redémarre seule
  mkdirSync(racine);
  commande(exe('installer-axolithe'), ['--sans-fenetre', '--sans-moteurs', '--racine-essai', racine, '--paquet', premier], { env, stdio: 'ignore' });
  const donnees = join(racine, 'Donnees'),
    maison = join(racine, 'Programmes', 'Axolithe');
  writeFileSync(join(donnees, 'a-moi.txt'), 'à moi');
  spawn(join(maison, 'versions', DE, 'axolithe.exe'), ['serve', '--port', '0', '--data-dir', donnees], { env: { ...env, AXOLITHE_CANAL_ADRESSE: `${adresse}/canal/stable/canal.json`, AXOLITHE_CONFIGURATION: join(racine, 'Configuration') }, stdio: 'ignore', windowsHide: true, detached: true }).unref();
  port = (await jusqu_a('Axolithe ouvert', () => existsSync(join(donnees, 'axolithe.instance')) && JSON.parse(readFileSync(join(donnees, 'axolithe.instance'), 'utf8')))).port;
  jeton = (await jusqu_a('Axolithe répond', bref)).token;
  const offre = await jusqu_a('la nouvelle version', async () => {
    const vue = await demander('updates?refresh=1');
    return vue.available && vue;
  });
  assert.equal(offre.version, VERS);
  assert.equal(offre.size, statSync(join(publiees, `v${VERS}`, `axolithe-${VERS}-windows-x86_64.zip`)).size);
  assert.equal(offre.date, new Date().toISOString().slice(0, 10));
  dit(`proposée : ${offre.version}, ${offre.date}, ${(offre.size / 2 ** 20).toFixed(0)} Mo`);

  couper = true;
  const { vus, version } = await mettreAJour('mon brouillon de la fin');
  assert.equal(version, VERS);
  const noms = vus.map(v => v.nom);
  for (const nom of ['preparing:download', 'preparing:install', 'ready']) assert.ok(noms.includes(nom), noms.join(' > '));
  assert.ok(!couper, 'le téléchargement a bien été coupé une fois');
  assert.equal((await demander('updates/session')).prompt, 'mon brouillon de la fin');
  assert.equal((await jusqu_a('fini', async () => { const e = await demander('updates/install'); return ['done', 'error', 'rolled-back'].includes(e.state) && e; })).state, 'done');
  assert.equal(readFileSync(join(donnees, 'a-moi.txt'), 'utf8'), 'à moi');
  dit(`mise à jour : ${noms.join(' > ')}, puis ${version} ; le brouillon est revenu`);

  // ---------- une version qui ne démarre pas : celle d'avant revient, avec tout
  fabriquer(CASSEE, true);
  await signer(CASSEE);
  await jusqu_a('la version cassée', async () => (await demander('updates?refresh=1')).available);
  const retour = await mettreAJour('toujours là');
  assert.equal(retour.version, VERS);
  const fin = await jusqu_a('le retour', async () => { const e = await demander('updates/install'); return e.state === 'rolled-back' && e; });
  assert.match(fin.error, /version précédente/);
  assert.equal((await demander('updates?refresh=1')).available, false, 'elle n’est plus proposée');
  dit('une version qui ne démarre pas : celle d’avant est revenue, et ne la propose plus');
} catch (erreur) {
  console.error('✗', erreur.message, erreur.vus?.map(v => v.nom).join(' > ') ?? '');
  for (const nom of ['mises-a-jour/relance.log', 'update-status.json']) {
    const fichier = join(racine, 'Donnees', nom);
    if (existsSync(fichier)) console.error(`${nom} : ${readFileSync(fichier, 'utf8').slice(-600)}`);
  }
  process.exitCode = 1;
} finally {
  if (port) await demander('shutdown', {}).catch(() => {});
  site.closeAllConnections();
  site.close();
  await attendre(2500);
  // La clé de registre d'essai et les raccourcis partent avec une vraie désinstallation.
  try {
    commande(exe('installer-axolithe'), ['--sans-fenetre', '--racine-essai', racine, '--desinstaller', '--avec-donnees', '--avec-modeles'], { env, stdio: 'ignore' });
  } catch {}
  rmSync(bac, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
