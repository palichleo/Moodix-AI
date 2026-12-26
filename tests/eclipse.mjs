/** La couronne : son état (public/vivant/eclipse.mjs) et ce que l'installateur en demande à la machine (couronne.mjs). */
import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { ATTEND, avancer, bouge, eclairer, eclipse, finir, morte, pas, placer, poser } from '../public/vivant/eclipse.mjs';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';

// Les adresses de la page de l'installateur (« /vivant/… ») sont celles de public/.
const PUBLIC = new URL('../public/', import.meta.url);
registerHooks?.({ resolve: (nom, contexte, suite) => suite(nom.startsWith('/') && !nom.startsWith('//') ? new URL(nom.slice(1), PUBLIC).href : nom, contexte) });
const { ALLURES, finesse, juger, poserCouronne } = await import('../rust/crates/axolithe-setup/interface/couronne.mjs');

const vivre = (e, secondes, dt = 1 / 60) => {
  for (let t = 0; t < secondes; t += dt) pas(e, dt);
  return e;
};

test('elle va d’un endroit à l’autre d’un seul mouvement, puis ne fait plus que vivre', () => {
  const e = eclipse({ x: 430, y: 166, r: 76 });
  vivre(e, 2);
  assert.equal(bouge(e), false);
  placer(e, 430, 72, 25);
  assert.equal(bouge(e), true);
  let avant = e.ici.y;
  for (let i = 0; i < 80; i++) {
    pas(e, 1 / 60);
    assert.ok(e.ici.y <= avant, 'elle ne revient pas en arrière');
    avant = e.ici.y;
  }
  assert.deepEqual({ ...e.ici }, { x: 430, y: 72, r: 25 });
  assert.equal(bouge(e), false);
});

test('l’avancée : 0, 1, 50, 99, 100 %, rejoints sans jamais dépasser ; finie, elle redevient entière', () => {
  const e = eclipse();
  vivre(e, 1);
  for (const but of [0, 0.01, 0.5, 0.99, 1]) {
    avancer(e, but);
    for (let i = 0; i < 120; i++) {
      pas(e, 1 / 60);
      assert.ok(e.p <= but + 1e-9, `${e.p} pour ${but}`);
    }
    assert.equal(e.p, but);
  }
  finir(e);
  vivre(e, 3);
  assert.deepEqual([e.but, e.a, e.f], [null, 0, 0]);
});

test('la lumière : elle couve et respire quand on attend, s’éteint après un échec, et plus rien ne tourne', () => {
  const e = eclipse();
  eclairer(e, ATTEND);
  vivre(e, 3);
  const vues = new Set();
  for (let i = 0; i < 90; i++) {
    pas(e, 1 / 30);
    vues.add(e.b.toFixed(3));
    assert.ok(e.b > 0.03 && e.b < 0.3);
  }
  assert.ok(vues.size > 20, 'elle respire');
  avancer(e, 0.4);
  vivre(e, 2);
  eclairer(e, 0);
  vivre(e, 6);
  assert.equal(morte(e), true);
  assert.equal(e.p, 0.4, 'elle s’éteint où elle en était');
  // Sans animations : tout de suite à sa place.
  avancer(e, 0.7);
  eclairer(e, 1);
  poser(e);
  assert.deepEqual([e.p, e.b, e.a, bouge(e)], [0.7, 1, 1, false]);
});

test('une machine qui ne suit pas : moins fine, puis moins souvent, puis l’image fixe', () => {
  const j = { retard: 0, allure: 0 };
  // À l'heure, avec une image perdue de temps en temps : rien ne change.
  for (let i = 0; i < 2000; i++) juger(j, i % 12 ? 16.7 : 40, 1000 / 60);
  assert.equal(j.allure, 0);
  const allures = [];
  let temps = 0;
  while (ALLURES[j.allure]) {
    const vise = 1000 / ALLURES[j.allure].repos;
    if (juger(j, vise * 1.8, vise)) allures.push(j.allure);
    assert.ok((temps += vise * 1.8) < 15_000);
  }
  assert.deepEqual(allures, [1, 2, 3, 4]);
  // Très loin du compte (rendu logiciel) : l'image fixe sans passer par le reste, en moins de deux secondes.
  const k = { retard: 0, allure: 0 };
  let attendu = 0;
  while (ALLURES[k.allure]) {
    juger(k, 400, 1000 / 60);
    attendu += 400;
  }
  assert.ok(attendu < 2000, `${attendu} ms`);
  // Jamais moins d'un pixel dessiné pour un affiché, jamais plus de trois.
  assert.deepEqual([finesse(1), finesse(1.25), finesse(1.5, 0.5), finesse(4), finesse(1, 0.5)], [2, 2, 1, 3, 1]);
});

/** Une page de rien, dont l'horloge avance à la main : les images et les minuteries demandées, comptées. */
function page({ calme = false } = {}) {
  const suivantes = new Map(),
    ecoutes = {};
  let heure = 0,
    numero = 0;
  const demander = (geste, dans) => (suivantes.set(++numero, { geste, a: heure + dans }), numero),
    toile = () => ({
      hidden: false,
      width: 0,
      height: 0,
      parentElement: {},
      cloneNode: toile,
      after() {},
      removeAttribute() {},
      addEventListener() {},
      getContext: genre => (genre === '2d' ? new Proxy({}, { get: (_, nom) => (nom === 'createImageData' || nom === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : () => ({ addColorStop() {} })), set: () => true }) : null),
    });
  const vue = {
    document: { hidden: false, createElement: toile, addEventListener: (nom, geste) => (ecoutes[nom] = geste) },
    matchMedia: () => ({ matches: calme, addEventListener() {} }),
    performance: { now: () => heure },
    devicePixelRatio: 1,
    Image: class {},
    ResizeObserver: class {
      constructor(geste) {
        this.geste = geste;
      }
      observe() {
        this.geste([{ contentRect: { width: 860, height: 560 } }]);
      }
    },
    requestAnimationFrame: geste => demander(geste, 16),
    cancelAnimationFrame: lequel => suivantes.delete(lequel),
    setTimeout: (geste, dans = 0) => demander(geste, dans),
    clearTimeout: lequel => suivantes.delete(lequel),
  };
  return {
    vue,
    toile: toile(),
    attendues: () => suivantes.size,
    cacher(oui) {
      vue.document.hidden = oui;
      ecoutes.visibilitychange();
    },
    passer(ms) {
      const fin = heure + ms;
      for (;;) {
        const [lequel, une] = [...suivantes].sort((a, b) => a[1].a - b[1].a)[0] ?? [];
        if (!une || une.a > fin) break;
        heure = une.a;
        suivantes.delete(lequel);
        une.geste(heure);
      }
      heure = fin;
    },
  };
}

test('cachée, sans carte graphique ou sans animations : plus une image, plus une minuterie', () => {
  mock.method(console, 'warn', () => {});
  const p = page(),
    couronne = poserCouronne(p.toile, { vue: p.vue });
  p.passer(500);
  // Sans WebGL (cette page n'en a pas) : l'image fixe, refaite seulement quand quelque chose change.
  assert.equal(couronne.etat().dessin, 'image');
  p.passer(3000);
  assert.equal(p.attendues(), 0);
  const avant = couronne.etat().images;
  couronne.avancer(0.4);
  p.passer(100);
  assert.deepEqual([couronne.etat().images - avant, couronne.etat().p, p.attendues()], [1, 0.4, 0]);
  p.cacher(true);
  couronne.avancer(0.6);
  p.passer(5000);
  assert.deepEqual([couronne.etat().images - avant, p.attendues()], [1, 0], 'cachée : rien');
  p.cacher(false);
  p.passer(100);
  assert.equal(couronne.etat().p, 0.6);
});
