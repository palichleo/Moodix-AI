/**
 * Ce qu'un changement de style a bougé, en moins de vingt secondes :
 *   node scripts/cote-a-cote.mjs ecarts
 * Toutes les feuilles du dernier enregistrement (ou d'un `public/` d'avant, AXOLITHE_AVANT) contre celles d'ici : chaque
 * élément des écrans principaux, des Paramètres et des fenêtres est lu sous les deux (la sonde de check-ui.mjs,
 * AXOLITHE_CHECK_STYLES, qui passe par tous les états, mais en dix minutes).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reunies } from '../feuilles.mjs';

const RACINE = fileURLToPath(new URL('../..', import.meta.url)),
  ici = nom => readFileSync(join(RACINE, 'public', nom), 'utf8'),
  avant = nom =>
    process.env.AXOLITHE_AVANT
      ? readFileSync(join(process.env.AXOLITHE_AVANT, nom), 'utf8')
      : execFileSync('git', ['show', 'HEAD:public/' + nom], { cwd: RACINE, encoding: 'utf8', maxBuffer: 1e8 });

async function sonde() {
  const code = readFileSync(join(RACINE, 'scripts', 'check-ui.mjs'), 'utf8').replace(/\r\n/g, '\n'),
    [, texte] = code.match(/const STYLE_PROBE = (`[\s\S]*?\n\}\)\(\)`);/) ?? [];
  if (!texte) throw new Error('la sonde de check-ui.mjs a changé de forme');
  const jeu = async lire => JSON.stringify([['feuilles.css', await reunies(lire)]]),
    [vieux, neuf] = await Promise.all([jeu(avant), jeu(ici)]);
  return (0, eval)(texte).replace('%%BEFORE%%', () => vieux).replace('%%AFTER%%', () => neuf);
}

async function ecarts(a) {
  const vus = new Set();
  await a.js(await sonde());
  const lire = async ou => {
    await a.pause(500);
    const { elements, found } = await a.js('window.__styleProbe()'),
      neufs = found.map(([quoi, nom, de, vers]) => [`${quoi} | ${nom}`, `${de} → ${vers}`]).filter(([cle]) => !vus.has(cle) && vus.add(cle));
    console.log(`${ou} : ${elements} éléments, ${found.length} écart(s)`);
    for (const [cle, dit] of neufs.slice(0, 40)) console.log(`   ${cle} : ${dit}`.slice(0, 260));
    if (neufs.length > 40) console.log(`   … et ${neufs.length - 40} autres`);
  };
  await lire('Accueil');
  for (const onglet of ['ai', 'workflows', 'cloud', 'interface', 'application']) {
    await a.js(`(() => { const s = document.getElementById('settings'); if (!s.open) document.getElementById('settings-open').click();
      document.querySelector('[data-settings-tab="${onglet}"]').click(); })()`);
    await lire('Paramètres, ' + onglet);
  }
  await a.js(`document.getElementById('settings').close()`);
  for (const [nom, vue] of [['Studio', 'studio-open'], ['Archives', 'library-open']]) {
    await a.js(`document.getElementById('${vue}').click()`);
    await a.pause(700);
    await lire(nom);
  }
  await a.js(`for (const fenetre of document.querySelectorAll('dialog:not([open])')) fenetre.show();
    for (const cache of document.querySelectorAll('[hidden]')) cache.hidden = false;`);
  await lire('Tout ce qui est caché, montré');
}

export default { ecarts: Object.assign(ecarts, { seule: true }) };
