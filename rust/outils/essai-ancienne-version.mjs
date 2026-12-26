// Quelqu'un qui a l'ancienne version (`main` avant Rust), le jour où `main` devient le nouveau (Windows, mise au point) :
//
//   node rust/outils/essai-ancienne-version.mjs <dossier des .exe de mise au point> [--captures <dossier>]
//
// Un dépôt d'essai joue GitHub. L'ancien, avec de vraies conversations écrites par son propre code, ne voit aucune mise à
// jour et marche toujours ; `git pull` retire son programme mais aucune donnée, son lanceur dit quoi faire, et un `git
// checkout` le rend. L'installeur trouve son dossier par son raccourci, même mort, et reprend tout sans rien y modifier.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lancer, PRETE } from './essai-installeur.mjs';

const ANCIEN = 'v0.6.947',
  PONTS = ['Lancer-Windows.cmd', 'Mettre-a-jour-Windows.cmd', 'lancer-linux.sh', 'mettre-a-jour-linux.sh', 'package.json'];
const depot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'),
  outils = resolve(process.argv[2]),
  captures = process.argv.includes('--captures') ? process.argv[process.argv.indexOf('--captures') + 1] : '',
  bac = mkdtempSync(join(tmpdir(), 'ancienne-version-')),
  github = join(bac, 'github.git'),
  chezLui = join(bac, 'Mon Axolithe é'),
  racine = join(bac, 'racine'),
  attendre = ms => new Promise(suite => setTimeout(suite, ms)),
  git = (ou, ...args) => execFileSync('git', args, { cwd: ou, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim(),
  dit = quoi => console.log('✓', quoi);
/** L'empreinte de chaque fichier à lui (ce que git ne suit pas). */
const siens = () => {
  const vus = {};
  const lire = dossier => {
    for (const e of readdirSync(dossier, { withFileTypes: true })) {
      const chemin = join(dossier, e.name);
      if (e.isDirectory()) lire(chemin);
      else vus[chemin] = createHash('sha256').update(readFileSync(chemin)).digest('hex');
    }
  };
  for (const nom of ['history', 'data', 'output', 'models']) lire(join(chezLui, nom));
  for (const suivi of git(chezLui, 'ls-files', '-z', 'models').split('\0')) delete vus[join(chezLui, suivi)];
  return vus;
};
let serveur = null,
  vue = null;
try {
  // ---------- hier : l'ancien, cloné, qui a servi
  const avant = git(depot, 'rev-parse', process.env.AXOLITHE_ANCIEN || 'origin/main');
  git(bac, 'clone', '--quiet', '--bare', depot, github);
  git(github, 'update-ref', 'refs/heads/main', avant);
  git(github, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  git(github, 'tag', '--force', ANCIEN, avant);
  git(bac, 'clone', '--quiet', github, chezLui);
  const { History } = await import(pathToFileURL(join(chezLui, 'lib', 'history.mjs')).href),
    historique = new History(join(chezLui, 'history')),
    phrase = 'Un phare dans la brume, été 2026';
  for (const texte of [phrase, 'Une deuxième conversation'])
    await historique.save({ id: crypto.randomUUID(), messages: [{ role: 'user', content: texte }, { role: 'assistant', content: 'D’accord.' }] });
  for (const [nom, contenu] of [['data/config.json', '{}'], ['output/a-moi.png', 'image'], ['models/LLMs/mien.gguf', 'poids']]) {
    mkdirSync(dirname(join(chezLui, nom)), { recursive: true });
    writeFileSync(join(chezLui, nom), contenu);
  }
  const aLui = siens();

  // ---------- main avance : ces sources, et leurs ponts tels qu'ils sont dans ce dossier
  const pousseur = join(bac, 'pousseur');
  git(bac, 'clone', '--quiet', github, pousseur);
  for (const [nom, valeur] of [['user.name', 'essai'], ['user.email', 'essai@exemple.invalid']]) git(pousseur, 'config', nom, valeur);
  git(depot, 'push', '--quiet', github, 'HEAD:refs/heads/neuf');
  git(pousseur, 'fetch', '--quiet', 'origin');
  git(pousseur, 'merge', '--quiet', '--ff-only', 'origin/neuf');
  for (const nom of PONTS) copyFileSync(join(depot, nom), join(pousseur, nom));
  git(pousseur, 'add', '-A');
  git(pousseur, 'commit', '--quiet', '--allow-empty', '-m', 'essai');
  git(pousseur, 'push', '--quiet', 'origin', 'HEAD:main');

  // ---------- son bouton et son secours : rien ne s'installe, rien ne casse
  const neuf = readFileSync(join(pousseur, 'package.json')),
    faux = async adresse => new Response(String(adresse).includes('/commits/main') ? 'a'.repeat(40) : neuf);
  const { checkForUpdates } = await import(pathToFileURL(join(chezLui, 'lib', 'updates.mjs')).href),
    { latestVersion } = await import(pathToFileURL(join(chezLui, 'scripts', 'rescue-update.mjs')).href);
  assert.deepEqual(await checkForUpdates({ currentVersion: '0.6.947', fetchVersion: faux }), { available: false });
  await assert.rejects(latestVersion({ fetchUpdate: faux }));
  dit('sans git : l’ancien ne voit rien, ne télécharge rien, marche toujours');

  // ---------- `git pull`
  git(chezLui, 'pull', '--quiet', '--ff-only');
  assert.ok(!existsSync(join(chezLui, 'server.mjs')) && !existsSync(join(chezLui, 'Axolithe.exe')));
  assert.deepEqual(siens(), aLui);
  const parole = execFileSync('cmd.exe', ['/d', '/c', join(chezLui, 'Mettre-a-jour-Windows.cmd')], { env: { ...process.env, AXOLITHE_ESSAI: '1' }, encoding: 'utf8', windowsHide: true });
  assert.match(parole, /installeur[\s\S]*Mon Axolithe é[\s\S]*releases\/latest/);
  git(chezLui, 'fetch', '--quiet', '--tags');
  git(chezLui, 'checkout', '--quiet', ANCIEN);
  assert.ok(existsSync(join(chezLui, 'server.mjs')) && existsSync(join(chezLui, 'Axolithe.exe')));
  git(chezLui, 'checkout', '--quiet', 'main');
  assert.deepEqual(siens(), aLui);
  dit('git pull : aucune donnée ne part, le lanceur dit où aller, et l’ancien se remet d’une commande');

  // ---------- l'installeur le trouve par son raccourci, dont la cible n'existe plus
  mkdirSync(join(racine, 'Bureau'), { recursive: true });
  execFileSync('powershell.exe', ['-NoProfile', '-Command', '$l = (New-Object -ComObject WScript.Shell).CreateShortcut($env:LNK); $l.TargetPath = $env:CIBLE; $l.Save()'], { env: { ...process.env, LNK: join(racine, 'Bureau', 'Axolithe.lnk'), CIBLE: join(chezLui, 'Axolithe.exe') }, windowsHide: true });
  const etage = join(bac, 'etage'),
    paquet = join(bac, 'axolithe-0.7.0-dev-windows-x86_64.zip');
  mkdirSync(join(etage, 'outils'), { recursive: true });
  copyFileSync(join(outils, 'axolithe.exe'), join(etage, 'axolithe.exe'));
  for (const nom of ['axolithe-lanceur.exe', 'installer-axolithe.exe']) copyFileSync(join(outils, nom), join(etage, 'outils', nom));
  mkdirSync(join(etage, 'public'));
  copyFileSync(join(depot, 'public', 'index.html'), join(etage, 'public', 'index.html'));
  execFileSync(join(outils, 'axolithe-publier.exe'), ['paquet', '--dossier', etage, '--version', '0.7.0-dev', '--vers', paquet], { stdio: 'ignore', windowsHide: true });
  vue = await lancer(join(outils, 'installer-axolithe.exe'), { racine, arguments: ['--sans-moteurs', '--paquet', paquet] });
  await vue.jusqu_a(PRETE);
  await vue.jusqu_a('Boolean(installeur.etat.ancien?.conversations)', 30_000);
  assert.equal(await vue.evaluer('installeur.etat.ancien.dossier'), chezLui);
  assert.equal(await vue.evaluer('installeur.etat.ancien.conversations'), 2);
  await attendre(900);
  if (captures) await vue.capturer(join(captures, 'vrai-13-ancienne-version.png'));
  await vue.presser('Installer');
  await vue.jusqu_a(`installeur.etat.ecran === 'fin'`, 90_000);
  assert.deepEqual(await vue.evaluer(`installeur.etat.parcours.elements.filter(l => l.etat === 'echec')`), []);
  await vue.fermer();
  assert.deepEqual(siens(), aLui, 'son dossier n’a pas bougé');

  // ---------- et tout est là
  const donnees = join(racine, 'Donnees');
  serveur = spawn(join(racine, 'Programmes', 'Axolithe', 'versions', '0.7.0-dev', 'axolithe.exe'), ['serve', '--port', '0', '--data-dir', donnees], { env: { ...process.env, AXOLITHE_COFFRE: 'memoire', AXOLITHE_CONFIGURATION: join(racine, 'Configuration') }, stdio: 'ignore', windowsHide: true });
  for (let i = 0; !existsSync(join(donnees, 'axolithe.instance')); i++) {
    assert.ok(i < 300 && serveur.exitCode === null, 'le nouveau s’ouvre');
    await attendre(100);
  }
  const adresse = `http://127.0.0.1:${JSON.parse(readFileSync(join(donnees, 'axolithe.instance'), 'utf8')).port}/api`,
    { token } = await (await fetch(`${adresse}/bootstrap?brief=1`)).json(),
    entetes = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const liste = await (await fetch(`${adresse}/history`, { headers: entetes })).text();
  assert.ok(liste.includes(phrase) || liste.includes('phare'), liste.slice(0, 300));
  await fetch(`${adresse}/shutdown`, { method: 'POST', headers: entetes, body: '{}' });
  dit('l’installeur : dossier trouvé seul, conversations reprises, ancien dossier intact');
} catch (erreur) {
  console.error('✗', erreur.message);
  process.exitCode = 1;
} finally {
  await vue?.fermer();
  await attendre(1500);
  if (serveur?.exitCode === null) serveur.kill();
  try {
    execFileSync(join(outils, 'installer-axolithe.exe'), ['--sans-fenetre', '--racine-essai', racine, '--desinstaller', '--avec-donnees', '--avec-modeles'], { stdio: 'ignore', windowsHide: true });
  } catch {}
  rmSync(bac, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
