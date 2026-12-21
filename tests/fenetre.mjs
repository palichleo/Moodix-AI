/** La barre de la fenêtre, dessinée par la page (public/fenetre.mjs ; les onglets en haut, 21/12, étape 1). */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { dragFor, setupWindowBar, windowIcons } from '../public/fenetre.mjs';

const read = name => readFile(new URL(name, import.meta.url), 'utf8');

test('les icônes sont celles de la barre de la fenêtre, nettes à 100, 125, 150 et 200 %', async () => {
  const barre = await read('../rust/crates/moodix-app/dist/bar.html');
  for (const [e, pixels, trait] of [
    [1, 10, 1],
    [1.25, 13, 1],
    [1.5, 15, 1],
    [2, 20, 2],
  ]) {
    const icones = windowIcons(e);
    assert.deepEqual([icones.pixels, icones.trait], [pixels, trait], `à ${e * 100} %`);
    assert.equal(icones.taille, pixels / e);
    // Le même dessin que dist/bar.html (fonction icones) : les mêmes formules.
    assert.ok(barre.includes('reduire: `<path d="M0 ${Math.floor(n / 2) + h}h${n}"/>`'));
  }
  assert.equal(windowIcons(1).formes.reduire, '<path d="M0 5.5h10"/>');
  assert.equal(windowIcons(1).formes.fermer, '<path d="M0.5 0.5L9.5 9.5M9.5 0.5L0.5 9.5"/>');
});

test('un appui dans la barre déplace la fenêtre, un double-clic l’agrandit, jamais sur un bouton', () => {
  const sur = cible => ({ closest: selecteur => (cible === 'bouton' && selecteur.includes('button') ? {} : null) });
  assert.equal(dragFor({ button: 0, detail: 1, target: sur('vide') }), 'deplacer');
  assert.equal(dragFor({ button: 0, detail: 2, target: sur('vide') }), 'agrandir');
  assert.equal(dragFor({ button: 0, detail: 1, target: sur('bouton') }), null);
  assert.equal(dragFor({ button: 2, detail: 1, target: sur('vide') }), null);
});

test('dans un navigateur, ou sans fenêtre de Moodix, la barre ne commande rien', () => {
  const doc = { documentElement: { dataset: {} }, getElementById: () => ({}) };
  assert.equal(setupWindowBar({ doc, win: {} }), null);
  assert.equal(setupWindowBar({ doc, win: { __TAURI__: { window: { getCurrentWindow: () => ({}) } } } }), null);
});

test('la page y dessine la barre en haut : 40 px, ses trois boutons, et son cadre commence dessous', async () => {
  const [page, feuille] = await Promise.all([read('../public/index.html'), read('../public/moodix.css')]);
  const barre = page.slice(page.indexOf('<div id="window-bar"'), page.indexOf('<div id="top"'));
  for (const [id, nom] of [
    ['window-minimize', 'Réduire'],
    ['window-maximize', 'Agrandir'],
    ['window-close', 'Fermer'],
  ])
    assert.ok(barre.includes(`id="${id}" type="button" class="window-button" aria-label="${nom}" title="${nom}"`), id);
  const regle = selecteur => feuille.slice(feuille.indexOf(selecteur + ' {'), feuille.indexOf('}', feuille.indexOf(selecteur + ' {')));
  assert.match(regle('.window-bar'), /height: 40px;[\s\S]*background: #0b0b0a;[\s\S]*rgba\(238, 232, 222, 0\.05\)/);
  assert.match(regle('.window-button'), /width: 46px;\s+height: 40px;[\s\S]*color: #8a8781;/);
  // Les boutons de la fenêtre : dans la fenêtre de Moodix seulement, 10 px après Chat · Studio.
  assert.match(regle('.window-controls'), /display: none;[\s\S]*margin-left: 10px;/);
  assert.match(regle('html[data-fenetre] .window-controls'), /display: flex;/);
  assert.match(regle("html[data-fenetre='cadre']::after"), /inset: 40px 0 0;/);
});
