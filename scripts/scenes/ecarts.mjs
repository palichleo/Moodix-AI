/**
 * Ce qu'un changement de style a bougé ailleurs, en moins de vingt secondes :
 *   node scripts/cote-a-cote.mjs ecarts
 * `moodix.css` et `distribution.css` du dernier enregistrement (ou du dossier MOODIX_AVANT) contre ceux d'ici : chaque
 * élément des écrans principaux, des Paramètres et des fenêtres est lu sous les deux (la sonde de check-ui.mjs,
 * MOODIX_CHECK_STYLES, qui passe par tous les états, mais en dix minutes).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('../..', import.meta.url)),
  FEUILLES = ['moodix.css', 'distribution.css'],
  ici = nom => readFileSync(join(RACINE, 'public', nom), 'utf8'),
  avant = nom =>
    process.env.MOODIX_AVANT
      ? readFileSync(join(process.env.MOODIX_AVANT, nom), 'utf8')
      : execFileSync('git', ['show', 'HEAD:public/' + nom], { cwd: RACINE, encoding: 'utf8', maxBuffer: 1e8 });

function sonde() {
  const code = readFileSync(join(RACINE, 'scripts', 'check-ui.mjs'), 'utf8').replace(/\r\n/g, '\n'),
    [, texte] = code.match(/const STYLE_PROBE = (`[\s\S]*?\n\}\)\(\)`);/) ?? [];
  if (!texte) throw new Error('la sonde de check-ui.mjs a changé de forme');
  const jeu = lire => JSON.stringify(FEUILLES.map(nom => [nom, lire(nom)]));
  return (0, eval)(texte)
    .replace('%%SHEETS%%', () => JSON.stringify(FEUILLES))
    .replace('%%BEFORE%%', () => jeu(avant))
    .replace('%%AFTER%%', () => jeu(ici));
}

async function ecarts(a) {
  const vus = new Set();
  await a.js(sonde());
  const lire = async ou => {
    await a.pause(500);
    const { elements, found } = await a.js('window.__styleProbe()'),
      neufs = found.map(([quoi, nom, de, vers]) => [`${quoi} | ${nom}`, `${de} → ${vers}`]).filter(([cle]) => !vus.has(cle) && vus.add(cle));
    console.log(`${ou} : ${elements} éléments, ${found.length} écart(s)`);
    for (const [cle, dit] of neufs.slice(0, 40)) console.log(`   ${cle} : ${dit}`.slice(0, 260));
    if (neufs.length > 40) console.log(`   … et ${neufs.length - 40} autres`);
  };
  await lire('Accueil');
  for (const onglet of ['ai', 'generation', 'workflows', 'cloud', 'interface', 'application']) {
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
