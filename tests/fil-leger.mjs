/** Une longue conversation légère (public/chat/fil-leger.mjs) : chaque message mesuré une fois, puis de nouveau léger. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { GROUPE, filLeger } from '../public/chat/fil-leger.mjs';

/** Une page de rien : ses délais et ses images avancent quand l'essai le dit. */
function monter(nombre, { cachee = false } = {}) {
  const message = () => {
      const classes = new Set(['message']);
      return { vus: 0, classList: { contains: nom => classes.has(nom), add(nom) { classes.add(nom); this.owner.vus++; }, remove: nom => classes.delete(nom) }, mesure: () => classes.has('se-mesure') };
    },
    neuf = () => { const un = message(); un.classList.owner = un; return un; },
    messages = { clientWidth: 760, children: [{ classList: { contains: () => false } }, ...Array.from({ length: nombre }, neuf)] },
    delais = [], images = [], veilles = {},
    view = {
      document: { hidden: cachee, addEventListener: (nom, geste) => (veilles[nom] = geste) },
      setTimeout: geste => delais.push(geste),
      clearTimeout: numero => numero && (delais[numero - 1] = null),
      requestAnimationFrame: geste => images.push(geste),
      MutationObserver: class { constructor(geste) { veilles.liste = geste; } observe() {} },
      ResizeObserver: class { constructor(geste) { veilles.taille = geste; } observe() {} },
    },
    fil = filLeger({ messages, view }),
    avancer = () => { for (const geste of delais.splice(0)) geste?.(); },
    image = () => { for (const geste of images.splice(0)) geste(); };
  return { fil, messages, siens: () => messages.children.slice(1), veilles, view, neuf, avancer, image, finir() { this.avancer(); for (let i = 0; i < 400 && images.length; i++) image(); } };
}

test('chaque message est mesuré une fois, par petits groupes, les derniers d’abord', () => {
  const page = monter(20);
  assert.ok(page.siens().every(un => !un.mesure()), 'rien avant que la page soit au repos');
  page.avancer();
  assert.deepEqual(page.siens().map(un => un.mesure()), Array.from({ length: 20 }, (_, i) => i >= 20 - GROUPE));
  // Il reste dessiné le temps que le navigateur retienne sa hauteur : deux images, puis au groupe suivant.
  page.image();
  assert.equal(page.siens().filter(un => un.mesure()).length, GROUPE);
  page.finir();
  assert.ok(page.siens().every(un => un.vus === 1 && !un.mesure()));
  assert.equal(page.fil.reste(), 0);
  // Un message de plus : lui seul.
  page.messages.children.push(page.neuf());
  page.veilles.liste();
  page.finir();
  assert.ok(page.siens().every(un => un.vus === 1));
});

test('un message dont le dedans a changé de taille se mesure de nouveau, lui seul', () => {
  const page = monter(10);
  page.finir();
  page.fil.remesurer(page.siens()[3]);
  page.fil.remesurer(null);
  page.finir();
  assert.deepEqual(page.siens().map(un => un.vus), Array.from({ length: 10 }, (_, i) => (i === 3 ? 2 : 1)));
});

test('une autre largeur les fait mesurer de nouveau ; page cachée ou autre vue, rien ne bouge', () => {
  const page = monter(10);
  page.veilles.taille();
  page.finir();
  page.messages.clientWidth = 600;
  page.veilles.taille();
  page.finir();
  assert.ok(page.siens().every(un => un.vus === 2));
  const cachee = monter(10, { cachee: true });
  cachee.finir();
  assert.ok(cachee.siens().every(un => un.vus === 0));
  cachee.view.document.hidden = false;
  cachee.veilles.visibilitychange();
  cachee.finir();
  assert.ok(cachee.siens().every(un => un.vus === 1));
  const ailleurs = monter(10);
  ailleurs.messages.clientWidth = 0;
  ailleurs.finir();
  assert.ok(ailleurs.siens().every(un => un.vus === 0));
});

test('la hauteur est retenue aussi pendant la mesure : sans elle, le navigateur l’oublierait', async () => {
  const css = await readFile(new URL('../public/chat/fil.css', import.meta.url), 'utf8'),
    regle = css.match(/\.messages > \.message \{([^}]*)\}/)[1];
  assert.match(regle, /content-visibility: auto;/);
  assert.match(regle, /contain-intrinsic-size: auto \d+px;/);
  assert.match(css, /\.messages > \.message\.se-mesure \{\s*content-visibility: visible;\s*contain: layout style paint;\s*\}/);
});
