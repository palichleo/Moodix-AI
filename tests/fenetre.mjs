/** La barre de la fenêtre, dessinée par la page (public/fenetre/fenetre.mjs ; les onglets en haut, 21/12, étape 1). */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { FORME } from '../public/fenetre/decoupe-forme.mjs';
import { dragFor, setupWindowBar } from '../public/fenetre/fenetre.mjs';

const read = name => readFile(new URL(name, import.meta.url), 'utf8');

test('les icônes de la fenêtre sont celles de la barre du démarrage : au relais, rien ne change', async () => {
  const [page, barre] = await Promise.all([read('../public/index.html'), read('../rust/crates/axolithe-app/dist/bar.html')]);
  for (const nom of ['min', 'max', 'rest', 'x']) {
    const dessin = page.match(new RegExp(`<symbol id="k-${nom}" viewBox="0 0 24 24">(.*?)</symbol>`))?.[1];
    assert.ok(dessin && barre.includes(`viewBox="0 0 24 24" aria-hidden="true">${dessin}</svg>`), nom);
  }
  const [base, valeurs] = await Promise.all([read('../public/style/base.css'), read('../public/style/valeurs.css')]);
  assert.match(base, /\.icone\.petite \{\s+width: 14px;/);
  assert.match(barre, /\.barre-bouton svg \{ width: 14px; height: 14px;/);
  assert.match(valeurs, /--gris-1: #c2beb6;/);
  assert.match(barre, /\.barre-bouton \{[^}]*width: 46px; height: 40px;[^}]*color: #c2beb6; \}/);
});

test('un appui dans la barre déplace la fenêtre, un double-clic l’agrandit, jamais sur un bouton', () => {
  const sur = cible => ({ closest: selecteur => (selecteur.split(', ').includes(cible) ? {} : null) });
  assert.equal(dragFor({ button: 0, detail: 1, target: sur('vide') }), 'deplacer');
  assert.equal(dragFor({ button: 0, detail: 2, target: sur('vide') }), 'agrandir');
  assert.equal(dragFor({ button: 0, detail: 1, target: sur('button') }), null);
  // Ni sur la rangée des onglets (on les tire), ni dans un menu ouvert.
  for (const cible of ['[data-no-drag]', '[popover]', 'input']) assert.equal(dragFor({ button: 0, detail: 1, target: sur(cible) }), null, cible);
  assert.equal(dragFor({ button: 2, detail: 1, target: sur('vide') }), null);
});

test('une prise ouverte : un clic dans le vide de la barre la ferme ; tirée, la barre déplace la fenêtre', () => {
  const emetteur = () => {
      const gestes = {};
      return {
        addEventListener: (nom, geste) => (gestes[nom] ??= new Set()).add(geste),
        removeEventListener: (nom, geste) => gestes[nom]?.delete(geste),
        dire: (nom, traits) => [...(gestes[nom] ?? [])].forEach(geste => geste({ button: 0, detail: 1, clientX: 100, clientY: 20, target: vide, ...traits })),
      };
    },
    vide = { closest: () => null },
    bouton = { closest: () => ({}) },
    barre = Object.assign(emetteur(), { dataset: {} }),
    autres = { dataset: {}, setAttribute() {} },
    faits = [],
    win = Object.assign(emetteur(), {
      MutationObserver: class { observe() {} },
      __TAURI__: { window: { getCurrentWindow: () => ({ startDragging: () => faits.push('part'), toggleMaximize: () => faits.push('agrandie') }) } },
    });
  let ouverte = false;
  setupWindowBar({
    doc: { documentElement: { dataset: { fenetre: 'cadre' } }, getElementById: id => (id === 'window-bar' ? barre : autres), hasFocus: () => true },
    win,
    clic: { attendu: () => ouverte, faire: () => (faits.push('fermée'), (ouverte = false)) },
  });
  // Rien d'ouvert : la fenêtre part au premier appui.
  barre.dire('mousedown');
  barre.dire('click');
  assert.deepEqual(faits.splice(0), ['part']);
  // Une prise ouverte : appuyée puis relâchée sur place.
  ouverte = true;
  barre.dire('mousedown');
  win.dire('mousemove', { clientX: 102 });
  win.dire('mouseup');
  barre.dire('click', { target: bouton });
  assert.deepEqual(faits.splice(0), []);
  barre.dire('click');
  assert.deepEqual(faits.splice(0), ['fermée']);
  // Tirée : elle part, une fois, et la prise reste.
  ouverte = true;
  barre.dire('mousedown');
  win.dire('mousemove', { clientX: 110 });
  win.dire('mousemove', { clientX: 130 });
  assert.deepEqual(faits, ['part']);
});

test('« Fermer » de la barre : la fenêtre ne se ferme pas tant que la page dit non', async () => {
  const boutons = {},
    faits = [];
  let permis = false;
  const doc = {
      documentElement: { dataset: { fenetre: 'cadre' } },
      getElementById: id => (boutons[id] ??= { dataset: {}, setAttribute() {}, addEventListener() {} }),
      hasFocus: () => true,
    },
    win = { addEventListener() {}, MutationObserver: class { observe() {} }, __TAURI__: { window: { getCurrentWindow: () => ({ close: () => faits.push('fermée') }) } } };
  setupWindowBar({ doc, win, avantDeFermer: async () => permis });
  await boutons['window-close'].onclick();
  assert.deepEqual(faits, []);
  permis = true;
  await boutons['window-close'].onclick();
  assert.deepEqual(faits, ['fermée']);
  // La demande elle-même en échec : la croix ferme toujours.
  setupWindowBar({ doc, win, avantDeFermer: () => Promise.reject(new Error('non')) });
  await boutons['window-close'].onclick();
  assert.equal(faits.length, 2);
});

test('Alt+F4, la barre des tâches : la même question que la croix, jamais deux fois ; en échec ou muette, rien ne retient la fenêtre', async () => {
  const boutons = {},
    faits = [],
    questions = [];
  let heure = 10_000;
  const doc = {
      documentElement: { dataset: { fenetre: 'cadre' } },
      getElementById: id => (boutons[id] ??= { dataset: {}, setAttribute() {}, addEventListener() {} }),
      hasFocus: () => true,
    },
    win = { addEventListener() {}, MutationObserver: class { observe() {} }, __TAURI__: { window: { getCurrentWindow: () => ({ close: () => faits.push(win.axolitheFermeture()) }) } } };
  setupWindowBar({
    doc,
    win,
    maintenant: () => heure,
    questionOuverte: () => questions.length > 0,
    avantDeFermer: () => new Promise((oui, non) => questions.push({ repondre: dit => (questions.pop(), oui(dit)), rater: () => (questions.pop(), non(new Error('non'))) })),
  });
  const attendre = () => new Promise(setImmediate),
    demander = async () => {
      const dit = win.axolitheFermeture();
      await attendre();
      return dit;
    };
  // Un mot, tout de suite ; la question y est, elle n'est pas reposée.
  assert.deepEqual([await demander(), questions.length, await demander(), questions.length], ['posee', 1, 'ouverte', 1]);
  questions[0].repondre(false);
  await attendre();
  assert.deepEqual([faits, await demander()], [[], 'posee']);
  // Oui : la fenêtre se ferme, et redemande à la page en le faisant.
  questions[0].repondre(true);
  await attendre();
  assert.deepEqual([faits, win.axolitheFermeture()], [['acceptee'], 'acceptee']);
  // Restée ouverte (une création) puis rouverte : un oui d'avant ne vaut plus.
  heure += 5000;
  assert.equal(await demander(), 'posee');
  questions[0].rater();
  await attendre();
  assert.deepEqual(faits, ['acceptee', 'acceptee'], 'la question en échec : fermée');
  // La croix d'abord, Alt+F4 ensuite : une seule question.
  heure += 5000;
  void boutons['window-close'].onclick();
  await attendre();
  assert.deepEqual([win.axolitheFermeture(), questions.length], ['ouverte', 1]);
});

test('dans un navigateur, ou sans fenêtre d’Axolithe, la barre ne commande rien', () => {
  const doc = { documentElement: { dataset: {} }, getElementById: () => ({}) };
  assert.equal(setupWindowBar({ doc, win: {} }), null);
  assert.equal(setupWindowBar({ doc, win: { __TAURI__: { window: { getCurrentWindow: () => ({}) } } } }), null);
});

test('la page y dessine la barre en haut : 40 px, ses trois boutons, et son cadre commence dessous', async () => {
  const [page, feuille] = await Promise.all([read('../public/index.html'), read('../public/fenetre/fenetre.css')]);
  const barre = page.slice(page.indexOf('<div id="window-bar"'), page.indexOf('<div id="top"'));
  for (const [id, nom] of [
    ['window-minimize', 'Réduire'],
    ['window-maximize', 'Agrandir'],
    ['window-close', 'Fermer'],
  ])
    assert.ok(barre.includes(`id="${id}" type="button" aria-label="${nom}" title="${nom}"`), id);
  const regle = selecteur => feuille.slice(feuille.indexOf(selecteur + ' {'), feuille.indexOf('}', feuille.indexOf(selecteur + ' {')));
  // Son fond noir, jusqu'à la première image de la découpe, qui le peint ensuite (decoupe.mjs) ; aucun filet à elle.
  assert.match(regle('.barre'), /height: var\(--barre\);[\s\S]*background: var\(--noir\);/);
  assert.doesNotMatch(regle('.barre'), /box-shadow/);
  assert.match(regle('.barre.decoupee'), /background: none;/);
  assert.match(regle('.decoupe-noir'), /fill: var\(--noir\);/);
  assert.match(await read('../public/style/valeurs.css'), /--barre: 40px;/);
  assert.match(regle('.barre-fenetre > button'), /width: 46px;\s+height: 40px;[\s\S]*color: var\(--gris-1\);/);
  // Les boutons de la fenêtre : dans la fenêtre d'Axolithe seulement, 10 px après Chat · Studio.
  assert.match(regle('.barre-fenetre'), /display: none;/);
  assert.match(regle('html[data-fenetre] .barre-fenetre'), /display: flex;/);
  assert.match(regle('.barre-ou'), /margin: 0 10px 0 12px;/);
  // La fenêtre pas agrandie : le cadre de la page, ses côtés et son bas, commence là où finissent les deux coins de la
  // découpe (40 + 14 px), sans trait en haut, et du même ivoire.
  assert.match(
    await read('../public/axolithe.css'),
    /html\[data-fenetre='cadre'\]::after \{[^}]*inset: 54px 0 0;[^}]*border: solid rgba\(238, 232, 222, 0\.1\);\s*border-width: 0 1px 1px;/,
  );
  assert.equal(FORME.barre + FORME.coin, 54);
});
