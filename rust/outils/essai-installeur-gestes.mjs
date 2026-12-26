// La page du vrai installateur à la souris et au clavier (`essai-installeur.mjs gestes`) : rien ne s'installe, les nouvelles
// que la fenêtre enverrait sont les nôtres.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ETATS } from '../crates/axolithe-setup/interface/etats-essai.mjs';
import { PRETE, lancer } from './essai-installeur.mjs';

const attendre = ms => new Promise(suite => setTimeout(suite, ms)),
  CODES = { Tab: 9, Enter: 13, Escape: 27, ArrowRight: 39 };

export async function gestes(programme) {
  const racine = mkdtempSync(join(tmpdir(), 'installeur-gestes-')),
    vue = await lancer(programme, { racine });
  const poser = nom => vue.evaluer(`(async () => { await (${ETATS[nom]})({ r: installeur.recevoir, etat: installeur.etat, aller: installeur.aller }); return true; })()`),
    ecran = () => vue.evaluer('installeur.etat.ecran'),
    bulle = () => vue.evaluer(`document.querySelector('#bulle.la')?.textContent ?? ''`),
    souris = (type, [x, y]) => vue.demander('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 }),
    ou = (quoi, texte = '') =>
      vue.evaluer(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(quoi)})].find(e => !e.closest('.part') && e.textContent.includes(${JSON.stringify(texte)})), b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`),
    presser = async (...quoi) => {
      const la = await ou(...quoi);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await souris(type, la);
      await attendre(350);
    },
    touche = async key => {
      const champs = { key, code: key, windowsVirtualKeyCode: CODES[key], ...(key === 'Enter' ? { text: '\r' } : {}) };
      await vue.demander('Input.dispatchKeyEvent', { type: key === 'Enter' ? 'keyDown' : 'rawKeyDown', ...champs });
      await vue.demander('Input.dispatchKeyEvent', { type: 'keyUp', ...champs });
      await attendre(120);
    },
    dit = quoi => console.log('✓', quoi);
  try {
    await vue.demander('Emulation.setFocusEmulationEnabled', { enabled: true });
    await vue.jusqu_a(PRETE);
    await vue.jusqu_a('installeur.etat.creation !== null && installeur.etat.lieux !== null');

    await poser('01f-ouverture-sans-carte-nvidia');
    await souris('mouseMoved', [5, 300]);
    await souris('mouseMoved', await ou('.explique'));
    await attendre(450);
    assert.match(await bulle(), /il faut une carte NVIDIA/);
    await souris('mouseMoved', [5, 300]);
    await attendre(60);
    assert.equal(await bulle(), '');
    await poser('01e-ouverture-disque-plein');
    await presser('button', 'Installer');
    assert.equal(await ecran(), 'accueil', 'éteint : rien ne part');
    await souris('mouseMoved', (await ou('button', 'Installer')).map(v => v + 9));
    await attendre(450);
    assert.match(await bulle(), /Il manque 6,7 Go/);
    dit('les bulles : ce qui s’explique, et pourquoi un bouton est éteint');

    await poser('01-ouverture-premiere-ouverture');
    await vue.evaluer(`document.querySelector('#colonne > h1').focus()`);
    await touche('Tab');
    await touche('Tab');
    assert.equal(await vue.evaluer('document.activeElement.textContent'), 'Modifier');
    await touche('Enter');
    await attendre(400);
    assert.equal(await ecran(), 'dossiers');
    assert.equal(await vue.evaluer('document.activeElement.textContent'), 'Où installer Axolithe', 'le titre se lit à l’arrivée');
    await vue.evaluer(`globalThis.elle = document.querySelector('[role="switch"]')`);
    await presser('[role="switch"]');
    assert.equal(await vue.evaluer(`elle.isConnected && elle.getAttribute('aria-checked')`), 'false', 'la même, qui glisse');
    await presser('[role="switch"]');
    await touche('Escape');
    await attendre(400);
    assert.equal(await ecran(), 'accueil');
    dit('au clavier : Tab, Entrée, Échap');

    await poser('05-modele-en-ligne-chatgpt');
    await presser('[role="tab"]', 'ChatGPT');
    await touche('ArrowRight');
    assert.equal(await vue.evaluer('document.activeElement.textContent + installeur.etat.service'), 'Claudeclaude');
    await vue.evaluer(`document.querySelector('.service input').focus()`);
    await vue.demander('Input.insertText', { text: 'essai' });
    await poser('03-installation-en-cours');
    await presser('button', 'En ligne');
    assert.equal(await vue.evaluer(`document.querySelector('.service input').value`), 'essai', 'ce qui est écrit reste');
    await presser('#nombre');
    assert.equal(await ecran(), 'installation', 'le nombre ramène à l’installation');
    dit('les services : les flèches, ce qui est écrit, le retour');

    // Une avancée : la lumière, son nombre, une phrase. Ni l'écran ni sa mise en page ne se refont.
    await attendre(900);
    const touches = await vue.evaluer(`(async () => { let n = 0; const regard = new MutationObserver(vues => (n += vues.length)); regard.observe(document.getElementById('fenetre'), { childList: true, subtree: true, attributes: true, characterData: true });
      const vue = structuredClone(installeur.etat.parcours), avant = document.getElementById('nombre').textContent; vue.pourcent += 2; vue.elements.find(l => l.etat === 'en-cours').fait += 9e6; installeur.recevoir({ type: 'parcours', vue }); await new Promise(f => setTimeout(f, 700)); regard.disconnect(); return [n, avant, document.getElementById('nombre').textContent]; })()`);
    assert.ok(touches[0] <= 8 && touches[1] !== touches[2], String(touches));
    // D'un écran à l'autre, sans attendre : un seul reste.
    await vue.evaluer(`(async () => { for (let i = 0; i < 30; i++) { installeur.aller(i % 2 ? 'accueil' : 'dossiers'); await new Promise(f => setTimeout(f, 17)); } })()`);
    await attendre(1300);
    assert.deepEqual(await vue.evaluer(`[document.querySelectorAll('.part').length, document.querySelectorAll('#fenetre h1').length, installeur.couronne().ici.y]`), [0, 1, 166]);
    dit('une avancée ne touche que ce qui avance ; trente écrans d’affilée, un seul reste');
    assert.deepEqual(vue.erreurs, []);
  } finally {
    await vue.fermer();
    await attendre(800);
    rmSync(racine, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
