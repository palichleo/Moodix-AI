// Le vrai parcours, bouton par bouton (`essai-installeur.mjs parcours`) : ce que quelqu'un vit, sur de vrais fichiers,
// dans une racine dont le nom a des accents, des espaces et des signes. Rien ne se télécharge (`--sans-moteurs`), aucune
// fenêtre ne se voit : la version « plus récente » porte un faux Moodix, que « Ouvrir » lance et qui s'arrête aussitôt.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PRETE, lancer } from './essai-installeur.mjs';

const attendre = ms => new Promise(suite => setTimeout(suite, ms));
const lire = fichier => JSON.parse(readFileSync(fichier, 'utf8'));

/** Où est vraiment la fenêtre de ce processus, et ce que son écran laisse libre (la barre des tâches retirée). */
function place(pid) {
  const code = `Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public struct R { public int g, h, d, b; }
public static class F { public delegate bool E(IntPtr w, IntPtr l);
[DllImport("user32.dll")] public static extern bool EnumWindows(E e, IntPtr l);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr w, out uint p);
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr w, out R r);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr w);
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr w, StringBuilder t, int n); }
'@
[void][F]::SetProcessDPIAware()
$vues = New-Object Collections.ArrayList
[void][F]::EnumWindows({ param($w, $l) $p = 0; [void][F]::GetWindowThreadProcessId($w, [ref]$p); $t = New-Object Text.StringBuilder 99; [void][F]::GetWindowText($w, $t, 99)
if ($p -eq ${pid} -and [F]::IsWindowVisible($w) -and "$t" -eq 'Installer Moodix') { $r = New-Object R; [void][F]::GetWindowRect($w, [ref]$r); [void]$vues.Add($r) }; $true }, [IntPtr]::Zero)
$r = $vues[0]; $z = [Windows.Forms.Screen]::FromPoint((New-Object Drawing.Point (($r.g + $r.d) / 2), (($r.h + $r.b) / 2))).WorkingArea
"$($r.g) $($r.h) $($r.d) $($r.b) $($z.Left) $($z.Top) $($z.Right) $($z.Bottom)"`;
  const dit = execFileSync('powershell.exe', ['-NoProfile', '-Command', code], { encoding: 'utf8', windowsHide: true });
  const [g, h, d, b, zg, zh, zd, zb] = dit.trim().split(' ').map(Number);
  return { ecart: [(g + d) / 2 - (zg + zd) / 2, (h + b) / 2 - (zh + zb) / 2], ecran: [zg, zh, zd, zb], taille: [d - g, b - h] };
}

export async function parcours(programme, paquet, captures) {
  if (!paquet) throw new Error('--paquet <moodix-<version>-windows-x86_64.zip>');
  if (captures) mkdirSync(captures, { recursive: true });
  const bac = mkdtempSync(join(tmpdir(), 'installeur-parcours-')),
    racine = join(bac, 'Essai d’été & 100 %'),
    maison = join(bac, 'Un autre disque é', 'Moodix'),
    choix = join(bac, 'choix.txt');
  mkdirSync(racine);
  mkdirSync(dirname(maison));
  const env = { MOODIX_INSTALLEUR_CHOIX: choix };
  let ici = null;
  const ouvrir = async (plus = [], source = paquet) => {
    const vue = (ici = await lancer(programme, { racine, env, arguments: ['--sans-moteurs', '--paquet', source, ...plus] }));
    await vue.jusqu_a(PRETE);
    await vue.jusqu_a('Boolean(installeur.etat.depart && installeur.etat.lieux)');
    return vue;
  };
  const ecran = (vue, nom, delai) => vue.jusqu_a(`installeur.etat.ecran === '${nom}'`, delai);
  const photo = async (vue, nom) => {
    if (!captures) return;
    await attendre(700);
    await vue.capturer(join(captures, `vrai-${nom}.png`));
  };
  const debut = performance.now(),
    dit = quoi => console.log('✓', quoi, `(${Math.round((performance.now() - debut) / 1000)} s)`);
  const titre = vue => vue.evaluer(`document.querySelector('.titre').textContent`);
  let serveur = null;
  try {
    // ---------- au milieu, sur chaque écran
    const ecrans = execFileSync('powershell.exe', ['-NoProfile', '-Command', "Add-Type -A System.Windows.Forms; [Windows.Forms.Screen]::AllScreens | % { \"$($_.Bounds.X + $_.Bounds.Width / 2),$($_.Bounds.Y + 9)\" }"], { encoding: 'utf8', windowsHide: true }).trim().split(/\s+/);
    for (const souris of ecrans) {
      const vue = await lancer(programme, { racine, env: { ...env, MOODIX_INSTALLEUR_SOURIS: souris }, arguments: ['--paquet', paquet, '--sans-moteurs'] });
      await vue.jusqu_a(PRETE);
      await attendre(150);
      const { ecart, ecran: zone, taille } = place(vue.processus.pid);
      assert.ok(Math.abs(ecart[0]) <= 1 && Math.abs(ecart[1]) <= 1, `écart ${ecart} sur ${zone}`);
      dit(`au milieu de l'écran ${zone.join(' ')} (${taille.join(' × ')})`);
      await vue.fermer();
    }

    // ---------- une première installation, dans un dossier choisi, coupée net
    let vue = await ouvrir();
    await ecran(vue, 'accueil');
    await vue.presser('Changer');
    writeFileSync(choix, dirname(maison));
    await vue.evaluer(`[...document.querySelectorAll('.ligne button')].find(b => b.textContent === 'Changer').click()`);
    await vue.jusqu_a(`installeur.etat.lieux.programme.endsWith('disque é\\\\Moodix')`);
    await photo(vue, '1-dossiers');
    await vue.presser('Installer');
    await vue.jusqu_a('(installeur.etat.parcours?.pourcent ?? 0) > 2');
    await photo(vue, '2-installation');
    vue.processus.kill();
    await attendre(500);
    assert.ok(existsSync(join(maison, 'installation-en-cours.json')));
    dit('coupée net au milieu');

    // ---------- rouverte : elle se retrouve seule ; fermée par sa croix, elle demande, puis attend
    vue = await ouvrir();
    await ecran(vue, 'accueil');
    assert.equal(await titre(vue), 'L’installation n’est pas finie');
    assert.equal(await vue.evaluer('installeur.etat.lieux.programme'), maison);
    await photo(vue, '3-reprendre');
    // Un second installeur ne s'ouvre pas.
    const second = spawnSync(programme, ['--racine-essai', racine, '--paquet', paquet], { env: { ...process.env, MOODIX_INSTALLEUR_VOILE: '1' }, timeout: 15_000 });
    assert.equal(second.status, 0);
    dit('retrouvée dans son dossier ; un second installeur ne s’ouvre pas');
    await vue.presser('Reprendre');
    await vue.jusqu_a('installeur.etat.parcours?.elements.length > 0');
    await vue.evaluer(`document.querySelector('[aria-label="Fermer"]').click()`);
    const demande = await vue.jusqu_a(`Boolean(document.querySelector('.carton')) || installeur.etat.ecran === 'fin'`).then(() => vue.evaluer(`Boolean(document.querySelector('.carton'))`));
    if (demande) {
      await photo(vue, '4-quitter');
      await vue.presser('Reprendre plus tard');
      for (let i = 0; vue.processus.exitCode === null; i++) {
        assert.ok(i < 200, 'la fenêtre se ferme');
        await attendre(100);
      }
      dit('fermée par sa croix, gardée pour plus tard');
      vue = await ouvrir();
      if (await vue.evaluer(`installeur.etat.ecran === 'accueil'`)) await vue.presser('Reprendre');
    }
    await vue.jusqu_a(`['fin', 'deja'].includes(installeur.etat.ecran)`, 60_000);
    await photo(vue, '5-fin');
    const version = lire(join(maison, 'actuelle.json')).version;
    assert.ok(existsSync(join(maison, 'versions', version, 'moodix.exe')) && existsSync(join(maison, 'Moodix.exe')));
    assert.ok(existsSync(join(racine, 'Menu', 'Moodix.lnk')) && existsSync(join(racine, 'Bureau', 'Moodix.lnk')));
    assert.ok(!existsSync(join(maison, 'installation-en-cours.json')));
    await vue.fermer();
    dit(`installée : ${version}, ses raccourcis posés`);

    // ---------- abîmée, puis réparée
    const page = join(maison, 'versions', version, 'public', 'index.html');
    writeFileSync(page, 'abîmé');
    vue = await ouvrir();
    await ecran(vue, 'deja');
    await photo(vue, '6-deja-installe');
    await vue.presser('Réparer');
    await ecran(vue, 'resultat', 60_000);
    assert.match(await vue.evaluer(`document.querySelector('.phrase').textContent`), /1 fichier/);
    assert.match(readFileSync(page, 'utf8'), /<!doctype html>/i);
    await photo(vue, '7-repare');
    await vue.fermer();
    dit('réparée : un fichier remis');

    // ---------- mise à jour par-dessus un vrai Moodix ouvert, puis « Ouvrir » tout seul
    const donnees = join(maison, 'Conversations'),
      neuve = version.replace(/\d+$/, n => Number(n) + 1),
      etage = join(bac, 'neuve');
    execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Copy-Item -LiteralPath $env:DE -Destination $env:VERS -Recurse'], { env: { ...process.env, DE: join(maison, 'versions', version), VERS: etage }, windowsHide: true });
    rmSync(join(etage, 'manifeste.json'));
    const outil = nom => join(dirname(programme), nom);
    copyFileSync(outil('moodix-publier.exe'), join(etage, 'moodix.exe'));
    copyFileSync(outil('moodix-lanceur.exe'), join(etage, 'outils', 'moodix-lanceur.exe'));
    const paquetNeuf = join(bac, `moodix-${neuve}-windows-x86_64.zip`);
    execFileSync(outil('moodix-publier.exe'), ['paquet', '--dossier', etage, '--version', neuve, '--vers', paquetNeuf], { windowsHide: true, stdio: 'ignore' });
    serveur = spawn(join(maison, 'versions', version, 'moodix.exe'), ['serve', '--port', '0', '--data-dir', donnees], { env: { ...process.env, MOODIX_COFFRE: 'memoire', MOODIX_CONFIGURATION: join(racine, 'Configuration') }, stdio: 'ignore', windowsHide: true });
    for (let i = 0; !existsSync(join(donnees, 'moodix.instance')); i++) {
      assert.ok(i < 200 && serveur.exitCode === null, 'le vrai Moodix s’est lancé');
      await attendre(100);
    }
    await attendre(1500);
    vue = await ouvrir([], paquetNeuf);
    await ecran(vue, 'deja');
    assert.equal(await titre(vue), `Moodix ${neuve}`);
    await photo(vue, '8-mettre-a-jour');
    await vue.presser('Mettre à jour');
    await ecran(vue, 'resultat', 90_000);
    await photo(vue, '9-a-jour');
    assert.notEqual(serveur.exitCode, null, 'Moodix a été fermé');
    assert.equal(serveur.exitCode, 0, 'fermé proprement');
    assert.deepEqual(lire(join(maison, 'actuelle.json')), { version: neuve, precedente: version });
    assert.ok(existsSync(join(donnees, 'sauvegardes', `avant-${neuve}`, 'moodix.sqlite')));
    for (let i = 0; vue.processus.exitCode === null; i++) {
      assert.ok(i < 100, 'Moodix rouvert, l’installeur s’en va');
      await attendre(100);
    }
    dit(`mise à jour : ${version} → ${neuve}, Moodix fermé puis rouvert tout seul, sa base copiée`);

    // ---------- un installeur plus ancien ne change rien
    vue = await ouvrir();
    await ecran(vue, 'deja');
    assert.match(await vue.evaluer(`document.querySelector('.phrase').textContent`), /plus ancien/);
    // ---------- désinstallée en gardant tout, puis réinstallée : tout se retrouve
    await vue.presser('Désinstaller');
    await vue.jusqu_a('Boolean(installeur.etat.depart.desinstaller.tailleDonnees)');
    await photo(vue, '10-desinstaller');
    await vue.presser('Désinstaller');
    await ecran(vue, 'resultat', 60_000);
    await photo(vue, '11-desinstalle');
    await vue.fermer();
    assert.deepEqual(readdirSync(maison).sort(), ['Conversations', 'Modeles']);
    assert.ok(!existsSync(join(racine, 'Menu', 'Moodix.lnk')));
    vue = await ouvrir();
    await ecran(vue, 'accueil');
    assert.equal(await vue.evaluer(`document.querySelector('.phrase').textContent`), 'Vos conversations et vos créations sont toujours là.');
    assert.equal(await vue.evaluer('installeur.etat.lieux.donnees'), donnees);
    await photo(vue, '12-toujours-la');
    await vue.presser('Installer');
    await ecran(vue, 'fin', 60_000);
    await vue.fermer();
    dit('désinstallée en gardant tout, réinstallée : ses créations retrouvées');

    // ---------- tout retirer
    vue = await ouvrir(['--desinstaller']);
    await ecran(vue, 'desinstaller');
    await vue.evaluer(`document.querySelectorAll('.interrupteur').forEach(b => b.click())`);
    await vue.presser('Désinstaller');
    await ecran(vue, 'resultat', 60_000);
    await vue.fermer();
    assert.ok(!existsSync(maison));
    dit('tout retiré : rien ne reste');
  } catch (erreur) {
    if (captures && ici) await ici.capturer(join(captures, 'rate.png')).catch(() => {});
    throw erreur;
  } finally {
    if (serveur?.exitCode === null) serveur.kill();
    await ici?.fermer();
    await attendre(800);
    try {
      rmSync(bac, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch (erreur) {
      console.error(`Resté : ${bac} (${erreur.code})`);
    }
  }
}
