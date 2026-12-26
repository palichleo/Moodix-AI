// L'installeur fini, essayé comme chez quelqu'un avant d'être publié (Windows) :
//
//   node rust/outils/verifier-installeur.mjs <Installer-Axolithe-….exe> <version>
//
// Sans fenêtre, sans rien télécharger, sous une racine d'essai : il installe, l'Axolithe posé s'ouvre, dit sa version et
// sert sa page, puis la désinstallation ne laisse rien. Une seule chose de travers : il échoue, rien ne se publie.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const [installeur, version] = process.argv.slice(2);
if (!installeur || !version) throw new Error('verifier-installeur.mjs <installeur> <version>');
const bac = mkdtempSync(join(tmpdir(), 'verifier-installeur-')),
  racine = join(bac, 'Chez quelqu’un é'),
  maison = join(racine, 'Programmes', 'Axolithe'),
  donnees = join(racine, 'Donnees'),
  env = { ...process.env, AXOLITHE_COFFRE: 'memoire' },
  attendre = ms => new Promise(suite => setTimeout(suite, ms));
function lancer(...args) {
  const fait = spawnSync(resolve(installeur), ['--sans-fenetre', '--sans-moteurs', '--racine-essai', racine, ...args], { env, encoding: 'utf8', windowsHide: true, timeout: 300_000 });
  assert.equal(fait.status, 0, `${args.join(' ') || 'installer'} : ${fait.stderr}`);
}
let serveur = null;
try {
  mkdirSync(racine);
  lancer();
  assert.equal(JSON.parse(readFileSync(join(maison, 'actuelle.json'), 'utf8')).version, version);
  // La licence d'Axolithe, la liste de ses bibliothèques et leurs mentions partent avec lui.
  for (const nom of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'BIBLIOTHEQUES.txt']) assert.ok(existsSync(join(maison, 'versions', version, nom)), `pas installé : ${nom}`);
  serveur = spawn(join(maison, 'versions', version, 'axolithe.exe'), ['serve', '--port', '0', '--data-dir', donnees], { env: { ...env, AXOLITHE_CONFIGURATION: join(racine, 'Configuration') }, stdio: 'ignore', windowsHide: true });
  for (let i = 0; !existsSync(join(donnees, 'axolithe.instance')); i++) {
    assert.ok(i < 600 && serveur.exitCode === null, 'Axolithe ne s’ouvre pas');
    await attendre(100);
  }
  const { port } = JSON.parse(readFileSync(join(donnees, 'axolithe.instance'), 'utf8')),
    adresse = `http://127.0.0.1:${port}`,
    bref = await (await fetch(`${adresse}/api/bootstrap?brief=1`)).json(),
    page = await (await fetch(adresse)).text();
  assert.equal(bref.version, version);
  assert.match(page, /<title>Axolithe/i);
  for (const [, piece] of page.matchAll(/(?:src|href)="(\/[^"#]+\.(?:js|mjs|css))"/g)) assert.equal((await fetch(adresse + piece)).status, 200, piece);
  await fetch(`${adresse}/api/shutdown`, { method: 'POST', headers: { authorization: `Bearer ${bref.token}`, 'content-type': 'application/json' }, body: '{}' });
  for (let i = 0; serveur.exitCode === null; i++) {
    assert.ok(i < 300, 'Axolithe ne se ferme pas');
    await attendre(100);
  }
  lancer('--desinstaller', '--avec-donnees', '--avec-modeles');
  assert.ok(!existsSync(maison) && !existsSync(donnees), `reste : ${readdirSync(racine).join(', ')}`);
  console.log(`✓ Axolithe ${version} : installé, ouvert, désinstallé`);
} finally {
  if (serveur?.exitCode === null) serveur.kill();
  await attendre(300);
  rmSync(bac, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
