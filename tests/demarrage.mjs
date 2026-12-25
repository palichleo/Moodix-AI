/** Le démarrage de la page (public/app.js) : il dessine le fil, qui ne peut se servir que de ce qui existe déjà. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { demarrage } from '../public/page/demarrage.mjs';

test('(23/12) rien ne se déclare après le démarrage : le fil relu au rechargement trouve tout ce qu’il appelle', async () => {
  const page = (await readFile(new URL('../public/app.js', import.meta.url), 'utf8')).split(/\r?\n/);
  const demarrage = page.indexOf('try {');
  assert.ok(demarrage > 0 && page.lastIndexOf('try {') === demarrage, 'un seul démarrage, au premier niveau');
  // Une fonction existe avant d'être lue ; un « const », un « let » ou une classe, seulement après sa ligne.
  assert.deepEqual(page.slice(demarrage).filter(line => /^(const|let|var|class)\b/.test(line)), []);
});

test('la page se dit prête une fois ses polices et les images du Studio là, chacune lue une fois', async t => {
  // (Son délai le plus long ne passe pas ici.)
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const souffle = () => new Promise(suite => setImmediate(suite)),
    racine = { dataset: {} },
    images = ['/a.webp', '/b.webp', '/a.webp'].map(src => ({ src })),
    lues = [],
    avant = { document: globalThis.document, Image: globalThis.Image };
  let police, dessine = 0;
  globalThis.document = {
    documentElement: racine,
    body: { dataset: { view: 'chat' } },
    fonts: [{ load: () => new Promise(suite => (police = suite)) }],
  };
  globalThis.Image = class {
    set src(adresse) {
      lues.push([adresse, this]);
    }
  };
  t.after(() => Object.assign(globalThis, avant));
  const { firstScreens, screensDone } = demarrage({
    $: () => ({ querySelectorAll: () => images }),
    state: {},
    studioUI: { prefetch: async () => {}, render: () => dessine++ },
  });
  let finie = false;
  void screensDone.then(() => (finie = true));
  const faite = firstScreens();
  await souffle();
  assert.deepEqual([dessine, lues.map(([adresse]) => adresse), racine.dataset.ready, finie], [1, ['/a.webp', '/b.webp'], undefined, false]);
  police();
  lues[0][1].onload();
  await souffle();
  assert.deepEqual([racine.dataset.ready, finie], [undefined, false]);
  // Une image qui ne se lit pas ne retient rien.
  lues[1][1].onerror();
  await faite;
  assert.deepEqual([racine.dataset.ready, finie], ['true', true]);
});
