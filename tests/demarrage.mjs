import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

// (0.6.601) The scene of the start of Moodix (desktop/dist/scene.js): what it shows at each moment is a function of
// its clock, of what this computer took at its last launches, and of the signals that came. The same in the screen of
// launch and in the page: that is the relay. What is drawn is only seen in the real window; here, what it computes.
const read = async name => (await readFile(new URL('../' + name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
async function scene() {
  const context = { performance: { timeOrigin: 0, now: () => 0 } };
  runInNewContext(await read('desktop/dist/scene.js'), context);
  return context.moodixScene;
}
const launch = (sorte, serveur, page, utilisable, extra = {}) => ({ sorte, serveur, page, utilisable, ...extra });

test('(0.6.601) each computer learns its own times: medians of its last launches, each kind apart', async () => {
  const { estimer, PRUDENT, DERNIERS } = await scene();
  // The first launch here: careful values, for each kind.
  assert.deepEqual({ ...estimer([], 'froid') }, { ...PRUDENT.froid });
  assert.deepEqual({ ...estimer(undefined, 'ouvert') }, { ...PRUDENT.ouvert });
  assert.deepEqual({ ...estimer('illisible', 'maj') }, { ...PRUDENT.maj });
  // An unknown kind is a cold one.
  assert.deepEqual({ ...estimer([], 'autre') }, { ...PRUDENT.froid });
  // The median of the last five of the same kind: the server already open and the first after an update apart.
  const history = [
    launch('froid', 9000, 9500, 12000),
    launch('froid', 1600, 1800, 2400),
    launch('ouvert', 30, 900, 1500),
    launch('froid', 1700, 1900, 2600),
    launch('maj', 5200, 5600, 7400),
    launch('froid', 1500, 1750, 2300),
    launch('froid', 1650, 1850, 2500),
    launch('froid', 1550, 1820, 2450),
  ];
  assert.equal(DERNIERS, 5);
  // The oldest cold launch (9 s) is no longer among the last five.
  assert.deepEqual({ ...estimer(history, 'froid') }, { serveur: 1600, page: 1820, utilisable: 2450 });
  assert.deepEqual({ ...estimer(history, 'ouvert') }, { serveur: 30, page: 900, utilisable: 1500 });
  assert.deepEqual({ ...estimer(history, 'maj') }, { serveur: 5200, page: 5600, utilisable: 7400 });
  // A launch of before 0.6.601 (an old page: neither drawn nor usable said): its server alone counts.
  const old = [launch('froid', 1200, undefined, undefined, { pret: 6000 })];
  assert.deepEqual(
    { ...estimer(old, 'froid') },
    { serveur: 1200, page: PRUDENT.froid.page, utilisable: PRUDENT.froid.utilisable },
  );
  // Never out of order, never absurd: the page after the server, the home after the page.
  const odd = [launch('froid', 4000, 1000, 1200), launch('froid', -5, 'x', 1e9)];
  const odd2 = estimer(odd, 'froid');
  assert.ok(odd2.serveur < odd2.page && odd2.page < odd2.utilisable, JSON.stringify(odd2));
  // A page loaded again (F5, « Redémarrer », after an update): what the page takes here from its drawing to the home,
  // at its last five launches whatever their kind (700, 1800, 550, 650, 630 ms).
  assert.deepEqual({ ...estimer(history, 'recharge') }, { serveur: 0, page: 300, utilisable: 300 + 650 });
  assert.equal(estimer([], 'recharge').utilisable, PRUDENT.recharge.utilisable);
});

test('(0.6.601) the shadow comes down on the time expected; usable, it ends at once: never a wait', async () => {
  const { descente, finDescente, envolDe, DEBUT, DEBUT_COURT, ATTENTE, FIN, FIN_COURTE, PAUSE } = await scene();
  assert.equal(FIN, 550, 'the end of a fast start, at most (the real try of 5/12)');
  const prevu = { serveur: 1600, page: 1800, utilisable: 2600 };
  // From the first frame: never ahead of its start, and never back.
  assert.equal(descente(0, prevu, null, false), DEBUT);
  let before = 0;
  for (let t = 0; t <= 8000; t += 50) {
    const d = descente(t, prevu, null, false);
    assert.ok(d >= before - 1e-12, `jamais en arrière (${t} ms)`);
    before = d;
  }
  // On the time expected, almost the crescent; longer, it waits there for the page (and breathes).
  const near = (value, mark) => assert.ok(Math.abs(value - mark) < 1e-9, value + ' pour ' + mark);
  near(descente(prevu.utilisable, prevu, null, false), ATTENTE);
  near(descente(30000, prevu, null, false), ATTENTE);
  // Usable late: from there, the rest at once (FIN_COURTE), then the Éclipse leaves.
  near(descente(5000, prevu, 5000, false), ATTENTE);
  assert.equal(descente(5000 + finDescente(ATTENTE), prevu, 5000, false), 1);
  assert.ok(finDescente(ATTENTE) <= FIN_COURTE + 70, String(finDescente(ATTENTE)));
  // Usable early (a fast start): the rest, from where the shadow is, in FIN at most, the pause comprised.
  for (const usable of [300, 900, 1500]) {
    const at = descente(usable, prevu, usable, false),
      leaves = envolDe(usable, prevu, false);
    assert.ok(at < ATTENTE);
    assert.ok(leaves - usable <= FIN && leaves - usable >= FIN_COURTE + PAUSE, `${usable} : ${leaves - usable} ms`);
    assert.equal(descente(leaves - PAUSE, prevu, usable, false), 1);
    for (let t = usable; t <= leaves; t += 10) assert.ok(descente(t, prevu, usable, false) >= at - 1e-12);
  }
  // A key pressed, a click, fewer animations asked: the Éclipse leaves as soon as the page is usable.
  assert.equal(envolDe(1500, prevu, false, { presse: true }), 1500);
  assert.equal(envolDe(1500, prevu, false, { reduit: true }), 1500);
  // The short scene (a page loaded again) starts lower, and ends as fast.
  const again = { serveur: 0, page: 300, utilisable: 900 };
  assert.equal(descente(0, again, null, true), DEBUT_COURT);
  assert.ok(envolDe(400, again, true) - 400 <= FIN);
  assert.equal(descente(2000, again, 700, true), 1);
});

test('(0.6.601) what of the home may show: at 1.3 s expected left, the box 0.22 s after the Éclipse leaves', async () => {
  const { montres, SEUIL, SAISIE, RECENTES, EXEMPLE, MONTRES } = await scene();
  assert.deepEqual([SEUIL, SAISIE, EXEMPLE], [1300, 220, 500]);
  assert.deepEqual([...MONTRES], ['barre', 'capsule', 'fil', 'saisie', 'recentes', 'exemple']);
  const prevu = { serveur: 1600, page: 1800, utilisable: 4000 },
    at = (t, usable = null, leaves = null, pressed = false) => [...montres(t, prevu, usable, leaves, pressed)];
  // Nothing before 1.3 s of the time expected is left; then the bar, the capsule and the fil (ready or not: the page
  // shows each once it is ready too).
  assert.deepEqual(at(0), []);
  assert.deepEqual(at(4000 - SEUIL - 1), []);
  assert.deepEqual(at(4000 - SEUIL), ['barre', 'capsule', 'fil']);
  // Usable before: at once (the animation shortens, it never waits).
  assert.deepEqual(at(1500, 1500), ['barre', 'capsule', 'fil']);
  // The box under the Éclipse: 0.22 s after it leaves; the recent ones after; the example 0.5 s after the box.
  assert.deepEqual(at(1900 + SAISIE - 1, 1500, 1900), ['barre', 'capsule', 'fil']);
  assert.deepEqual(at(1900 + SAISIE, 1500, 1900), ['barre', 'capsule', 'fil', 'saisie']);
  assert.deepEqual(at(1900 + RECENTES, 1500, 1900), ['barre', 'capsule', 'fil', 'saisie', 'recentes']);
  assert.deepEqual(at(1900 + SAISIE + EXEMPLE - 1, 1500, 1900).includes('exemple'), false);
  assert.deepEqual(at(1900 + SAISIE + EXEMPLE, 1500, 1900), [...MONTRES]);
  // Pressed (a key, a click): everything as soon as the Éclipse leaves, and the bar at once.
  assert.deepEqual(at(500, null, null, true), ['barre', 'capsule', 'fil']);
  assert.deepEqual(at(1500, 1500, 1500, true), [...MONTRES]);
});

test('(0.6.601) a step late by 0.8 s says itself in a line; it fades once done, the next one after it', async () => {
  const { ligne, LIGNES, RETARD } = await scene();
  assert.equal(RETARD, 800);
  const prevu = { serveur: 1500, page: 1800, utilisable: 2600 };
  // On time: nothing is ever said.
  for (let t = 0; t < 4000; t += 100)
    assert.equal(ligne(t, prevu, { serveur: 1400, page: 1700, utilisable: 2500 }).etape, null);
  // The server late: said from 2.3 s, in 0.3 s.
  assert.equal(ligne(2299, prevu, {}).etape, null);
  assert.deepEqual({ ...ligne(2450, prevu, {}) }, { etape: 'serveur', opacite: 0.5 });
  assert.deepEqual({ ...ligne(5000, prevu, {}) }, { etape: 'serveur', opacite: 1 });
  // It answers at 5 s: the line fades in 0.3 s; the page, late too, said only after.
  assert.equal(ligne(5150, prevu, { serveur: 5000 }).etape, 'serveur');
  assert.ok(ligne(5150, prevu, { serveur: 5000 }).opacite < 1);
  assert.deepEqual({ ...ligne(5300, prevu, { serveur: 5000 }) }, { etape: 'page', opacite: 0 });
  assert.equal(ligne(5450, prevu, { serveur: 5000 }).etape, 'page');
  // The order of arrival: a later step said first (the page usable before its drawing was said) holds for those before.
  assert.equal(ligne(4000, prevu, { serveur: 1000, utilisable: 2000 }).etape, null);
  // Each line in words.
  assert.deepEqual(Object.keys(LIGNES), ['serveur', 'page', 'utilisable']);
  for (const words of Object.values(LIGNES)) assert.match(words, /^[A-ZÉ][^.]*[a-zé]$/);
});

test('(0.6.601) the scene breathes only when it is longer than expected, until the page is usable', async () => {
  const { respiration } = await scene();
  const prevu = { serveur: 1500, page: 1800, utilisable: 2600 };
  const on = { serveur: 1400, page: 1700, utilisable: 2500 };
  for (let t = 0; t < 6000; t += 100) assert.equal(respiration(t, prevu, on), 0);
  // Late: it rises over a second, from the step that is behind.
  const late = { serveur: 1400, page: 1700 };
  assert.equal(respiration(2600, prevu, late), 0);
  let most = 0;
  for (let t = 2600; t < 8000; t += 50) most = Math.max(most, respiration(t, prevu, late));
  assert.ok(most > 0.9 && most <= 1, String(most));
  // Usable at 8 s: gone 0.6 s after.
  for (let t = 8600; t < 12000; t += 100) assert.equal(respiration(t, prevu, { ...late, utilisable: 8000 }), 0);
});

test('(0.6.601) the Éclipse of the logo at the end of the descent; whole when the shadow only touches it', async () => {
  const { croissant } = await scene();
  const html = await read('public/index.html');
  // The crescent of the mark, as the page and the bar draw it.
  assert.match(html, /<path d="M2\.01 10\.06A15\.2 15\.2 0 1 0 29\.99 10\.06A14 14 0 0 1 2\.01 10\.06Z"/);
  const end = croissant(1).chemin.match(/^M([\d.]+) ([\d.]+)A15\.2 15\.2 0 1 0 ([\d.]+) ([\d.]+)A14 14 0 0 1 ([\d.]+) ([\d.]+)Z$/);
  assert.ok(end, croissant(1).chemin);
  const [x1, y1, x2, y2] = end.slice(1, 5).map(Number);
  for (const [value, mark] of [
    [x1, 2.01],
    [y1, 10.06],
    [x2, 29.99],
    [y2, 10.06],
  ])
    assert.ok(Math.abs(value - mark) < 0.01, `${value} pour ${mark}`);
  assert.match(croissant(0).chemin, /^M0\.8 16A15\.2 15\.2 0 1 0 31\.2 16A15\.2 15\.2 0 1 0 0\.8 16Z$/);
  // Its shadow comes down: its centre goes from above the sphere to that of the logo.
  assert.ok(croissant(0).yc < croissant(0.5).yc && croissant(0.5).yc < croissant(1).yc);
});

test('(0.6.601) the flight: it only shrinks, ends on the icon, leaves the page far from its corner', async () => {
  const { trajet, VOL, TAILLE, HAUTEUR } = await scene();
  const main = await read('desktop/src/main.rs');
  const [, x1, y1, s1] = main.match(/const ECLIPSE: \(f64, f64, f64\) = \(([\d.]+), ([\d.]+), ([\d.]+)\);/).map(Number);
  // The smallest window (1168 × 720), a common one and a large one, framed (EDGE 5) under the bar (40).
  for (const [width, height] of [
    [1168, 720],
    [1280, 720],
    [2560, 1400],
  ]) {
    const view = [width - 10, height - 45],
      p = { depart: 1000, x0: 5 + view[0] / 2, y0: 40 + Math.round(view[1] * HAUTEUR), s0: TAILLE, x1, y1, s1 };
    let size = Infinity,
      crossed = null;
    for (let t = 1000; t <= 1000 + VOL; t += 4) {
      const at = trajet(p, t);
      assert.ok(at.taille <= size + 1e-9, 'elle ne fait que rapetisser');
      size = at.taille;
      // Where it goes out of the page, by its top edge (y 40 in the window): its left edge clear of the rounded
      // corner of the page (10 px, at x 5).
      if (crossed === null && at.y - at.taille / 2 < 40) crossed = at;
    }
    assert.ok(crossed, 'elle sort de la page par le haut');
    assert.ok(crossed.x - crossed.taille / 2 > 5 + 10, `${width} × ${height} : à ${crossed.x} px`);
    const start = trajet(p, 1000),
      end = trajet(p, 1000 + VOL);
    assert.deepEqual([start.x, start.y, start.taille], [p.x0, p.y0, TAILLE]);
    assert.deepEqual([end.x, end.y, end.taille, end.fini], [x1, y1, s1, true]);
    assert.equal(trajet(p, 999).fini, false);
  }
});

test('(0.6.601) usable once the bar, the capsule, the fil and the message box are there, in any order', async () => {
  const { estUtilisable, PIECES, UTILES, motsDuVol } = await scene();
  assert.deepEqual([...PIECES], ['barre', 'capsule', 'fil', 'saisie', 'recentes']);
  assert.deepEqual([...UTILES], ['barre', 'capsule', 'fil', 'saisie']);
  assert.equal(estUtilisable('', undefined), false);
  assert.equal(estUtilisable('barre capsule', undefined), false);
  assert.equal(estUtilisable('saisie fil capsule barre', undefined), true);
  // Without the recent conversations, the Studio or the model.
  assert.equal(estUtilisable('barre capsule fil saisie', undefined), true);
  // The page said ready (a failure of its start too): usable, whatever it said of its pieces.
  assert.equal(estUtilisable(undefined, 'true'), true);
  // The words of the flight in the title, read by the window (main.rs, fly): seven numbers, or « vol place ».
  assert.equal(motsDuVol(null), 'vol place');
  assert.equal(
    motsDuVol({ depart: 1764972000123.4567, x0: 640, y0: 351, s0: 104, x1: 23, y1: 20, s1: 18 }),
    'vol 1764972000123.457 640 351 104 23 20 18',
  );
  // The page, in the same order (app.js): each piece said once, whatever the order of the calls.
  const app = await read('public/app.js');
  assert.match(app, /\nconst PIECES = \['barre', 'capsule', 'fil', 'saisie', 'recentes'\];\n/);
});

test('(0.6.601) the pieces of the home as they are ready, usable before the Studio read ahead', async () => {
  const app = await read('public/app.js'),
    css = await read('public/moodix.css'),
    html = await read('public/index.html');
  // The mark that tells the window this page takes the scene; an older page has none, and keeps today's ways.
  assert.match(html, /<meta name="moodix-scene" content="1">/);
  // The bar and the capsule after the server's answer; the fil and the message box at the end of the start; then the
  // Studio read ahead, which no longer holds the home.
  const boot = app.slice(
    app.indexOf("  const response = await fetch('/api/bootstrap');"),
    app.indexOf('function screensReady()'),
  );
  const order = [
    "interfaceUI.load(initial.preferences?.room, initial.preferences?.watermark);",
    "piecesReady(...(state.setupOpen ? PIECES : ['barre', 'capsule']));",
    'await projectUI.refresh()',
    // (0.6.680) Without the table of the page « Modèles », read when the settings open.
    'await workflowsUI.refresh({ table: false });',
    "piecesReady('fil', 'saisie');",
    'void recentReady();',
    'void firstScreens();',
  ].map(line => boot.indexOf(line));
  assert.ok(order.every((at, index) => at > 0 && (index === 0 || at > order[index - 1])), JSON.stringify(order));
  // Ready (a failure too): every piece shown.
  assert.match(app, /function screensReady\(\) \{\n {2}document\.documentElement\.dataset\.ready = 'true';[^}]*piecesReady\(\.\.\.PIECES\);/);
  // Each comes in 0.5 s and 8 px, ready and shown by the scene, only in the window (data-scene): nothing waits in a
  // browser. The page of the first launch comes as the message box.
  assert.match(
    css,
    /html\[data-scene\] :is\(\.top-places, \.top-capsule, #thread, \.composer-region, #resume, #first-launch\) \{\n {2}transition:\n {4}opacity 0\.5s cubic-bezier\(0\.2, 0\.8, 0\.2, 1\),\n {4}translate 0\.5s cubic-bezier\(0\.2, 0\.8, 0\.2, 1\);/,
  );
  for (const [piece, selector] of [
    ['barre', '.top-places'],
    ['capsule', '.top-capsule'],
    ['fil', '#thread'],
    ['saisie', '.composer-region'],
    ['recentes', '#resume'],
  ]) {
    assert.ok(css.includes(`html[data-scene]:not([data-pret~='${piece}']) ${selector}`), piece);
    assert.ok(css.includes(`html[data-scene]:not([data-montre~='${piece}']) ${selector}`), piece);
  }
  assert.ok(css.includes("html[data-scene]:not([data-montre~='saisie']) #first-launch"));
  assert.match(css, /\n {2}opacity: 0;\n {2}translate: 0 8px;\n {2}pointer-events: none;\n\}/);
  assert.doesNotMatch(css, /html:not\(\[data-scene\]\)/);
  // The example of the box held by the scene until « exemple » (0.5 s after the box), at once in a browser; the heavy
  // drawing of the Studio out of sight once the Éclipse no longer moves.
  assert.match(app, /held: \(\) => \{\n {4}const root = document\.documentElement;\n {4}return Boolean\(root\.dataset\.scene\) && !\(root\.dataset\.montre \?\? ''\)\.split\(' '\)\.includes\('exemple'\);/);
  assert.match(app, /attributeFilter: \['data-montre', 'data-scene'\],/);
  assert.match(app, /const read = studioUI\.prefetch\(\);\n[^\n]*\n[^\n]*\n {8}await sceneStill\(\);\n {8}await read;/);
  assert.match(app, /still = \(\) => !root\.dataset\.scene \|\| root\.dataset\.scene === 'fin';/);
  // « Studio » clicked early opens whole once read; another place chosen meanwhile wins.
  assert.match(app, /\$\('studio-open'\)\.onclick = \(\) => clickStudio\(\);/);
  assert.match(app, /function clickStudio\(\) \{\n {2}if \(state\.screensRead\) return showStudio\(\);/);
  for (const opener of ['function showChat() {', 'function showBobine() {', 'function showLibrary({ project } = {}) {'])
    assert.match(app.slice(app.indexOf(opener), app.indexOf(opener) + 200), /state\.studioAsked = null;/, opener);
});

test('(0.6.601) the bootstrap no longer waits for the catalog of the models of creation', async () => {
  const server = await read('server.mjs');
  const route = server.slice(server.indexOf("if (path === '/api/bootstrap' && req.method === 'GET') {"));
  const answer = route.slice(0, route.indexOf("if (!path.startsWith('/api/')) throw problem"));
  assert.doesNotMatch(answer, /snapshot\(\)/);
  assert.match(answer, /generation: generation\.config,\n {10}runner: generation\.status\(\),/);
  assert.doesNotMatch(answer, /workflows:/);
});

/**
 * (0.6.601) A page of Moodix as the window makes it, without a browser: what the scene (scene.js, dansLaPage) does
 * as the page is read, its pieces come and its clock goes on. `meta`: the page says it takes the scene; `kept`: the
 * storage of the tab (sessionStorage), kept from one loading to the next; `created`: when this document was made, in
 * the clock of the window (ms since 1970, its launch at 0).
 */
async function page({ meta = true, kept = new Map(), created = 1600, reduced = false, options = {} } = {}) {
  const source = await read('desktop/dist/scene.js');
  const clock = { now: created },
    frames = [],
    timers = [],
    observers = [],
    listeners = [],
    played = [],
    said = [];
  const element = tag => {
    const made = {
      localName: tag,
      style: {
        setProperty(name, value) {
          this[name] = value;
        },
      },
      attributes: {},
      children: [],
      dataset: {},
      classList: { add() {} },
      setAttribute(name, value) {
        this.attributes[name] = String(value);
      },
      append(...nodes) {
        for (const node of nodes) (node.parent = this), this.children.push(node);
      },
      remove() {
        if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this);
        this.parent = null;
      },
      attachShadow() {
        return (this.shadow = { adoptedStyleSheets: [], children: [], append: (...nodes) => this.shadow.children.push(...nodes) });
      },
      // Web Animations: what is played by the graphics card, and from when.
      animate(images, timing) {
        const animation = { element: made, images, timing, startTime: null };
        played.push(animation);
        return animation;
      },
    };
    if (tag === 'canvas')
      made.getContext = () => ({
        createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }),
        putImageData() {},
      });
    return made;
  };
  const document = {
    documentElement: null,
    body: null,
    createElement: element,
    createElementNS: (namespace, tag) => element(tag),
    querySelector: selector => (selector === 'meta[name="moodix-scene"]' && meta ? {} : null),
    fonts: { add() {} },
  };
  const context = {
    location: { hostname: '127.0.0.1' },
    performance: { timeOrigin: created, now: () => clock.now - created, mark() {} },
    sessionStorage: { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, String(value)) },
    document,
    innerWidth: 1270,
    innerHeight: 675,
    devicePixelRatio: 1.5,
    matchMedia: () => ({ matches: reduced }),
    addEventListener: (type, listener) => listeners.push([type, listener]),
    removeEventListener: (type, listener) => {
      const at = listeners.findIndex(([kind, heard]) => kind === type && heard === listener);
      if (at >= 0) listeners.splice(at, 1);
    },
    CSSStyleSheet: class {
      replaceSync(text) {
        this.text = text;
      }
    },
    FontFace: class {
      load() {
        return Promise.resolve(this);
      }
    },
    Image: class {
      decode() {
        return Promise.resolve();
      }
    },
    setTimeout: (done, ms) => timers.push({ done, at: clock.now + ms }),
    // The time of the frame, as the browser gives it (the same in every view of the window).
    requestAnimationFrame: next => frames.push(next),
    getComputedStyle: () => ({ getPropertyValue: name => (name === '--room-bg' ? ' #110F18' : '') }),
    MutationObserver: class {
      constructor(look) {
        this.look = look;
        this.on = false;
        observers.push(this);
      }
      observe() {
        this.on = true;
      }
      disconnect() {
        this.on = false;
      }
    },
    moodixDire: (key, words) => said.push([key, words]),
  };
  runInNewContext(source, context);
  const scene = context.moodixScene;
  scene.dansLaPage({
    depart: 0,
    sorte: 'froid',
    historique: [],
    fond: '#110f18',
    salle: 'lavande',
    bord: 5,
    barre: 40,
    cible: [23, 20, 18],
    ...options,
  });
  const changed = () => observers.filter(observer => observer.on).forEach(observer => observer.look());
  const settle = () => new Promise(done => setImmediate(done));
  return {
    scene,
    document,
    said,
    kept,
    clock,
    played,
    listeners,
    // The page read: <html>, then <body>.
    read() {
      document.documentElement = element('html');
      changed();
      document.body = element('body');
      document.documentElement.append(document.body);
      changed();
    },
    // Its clock goes on, to `at`: what was due by then (timers, those they set too), then one frame.
    async go(at) {
      await settle();
      clock.now = at;
      for (;;) {
        const due = timers.filter(timer => timer.at <= at).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers.splice(timers.indexOf(due), 1);
        due.done();
      }
      for (const frame of frames.splice(0)) frame(at - created);
      await settle();
    },
    pieces(words, ready) {
      document.documentElement.dataset.pret = words;
      if (ready) document.documentElement.dataset.ready = 'true';
      changed();
    },
    shown: () => document.documentElement.dataset.montre,
    layers: () => document.documentElement.children.filter(child => child.localName === 'moodix-scene'),
  };
}

test('(0.6.601) in the page: the scene from its first frame, the pieces in any order, the flight said to the window', async () => {
  const one = await page();
  one.read();
  const root = one.document.documentElement,
    { SAISIE, RECENTES, EXEMPLE, VOL, FIN, LUMIERES_FIN, IMAGES } = { ...one.scene, IMAGES: 36 };
  // Before anything is drawn: marked, in the room saved, nothing of the home shown yet; two layers after <body>,
  // without the mouse.
  assert.equal(root.dataset.scene, 'lancement');
  assert.equal(root.dataset.room, 'lavande');
  assert.equal(one.shown(), '');
  assert.deepEqual(
    root.children.map(child => child.localName),
    ['body', 'moodix-scene', 'moodix-scene'],
  );
  assert.deepEqual(
    one.layers().map(layer => [layer.attributes['data-calque'], layer.attributes['aria-hidden'] ?? null]),
    [
      ['fond', 'true'],
      ['avant', null],
    ],
  );
  // Drawn (its tile and its font there, two frames): said to the window, kept for a page loaded again.
  await one.go(1700);
  await one.go(1720);
  await one.go(1740);
  assert.deepEqual(one.said, [['scene', 'scène']]);
  assert.equal(one.kept.get('moodix-scene'), '0');
  assert.deepEqual(JSON.parse(one.kept.get('moodix-scene-salle')), { salle: 'lavande', fond: '#110f18' });
  // The pieces come in any order: usable once the bar, the capsule, the fil and the box are there, once. Usable
  // before 1.3 s of the time expected is left: the bar, the capsule and the fil may show at once.
  one.pieces('fil saisie');
  assert.equal(one.said.length, 1);
  assert.equal(one.shown(), '');
  one.pieces('barre capsule fil saisie');
  one.pieces('barre capsule fil saisie');
  assert.deepEqual(one.said.at(-1), ['utilisable', 'utilisable']);
  assert.equal(one.said.filter(([key]) => key === 'utilisable').length, 1);
  assert.equal(one.shown(), 'barre capsule fil');
  // The rest of the shadow, then the Éclipse leaves: FIN at most after the page is usable, never more.
  const leaves = one.scene.envolDe(1740, one.scene.estimer([], 'froid'), false);
  assert.ok(leaves - 1740 <= FIN, String(leaves - 1740));
  await one.go(leaves - 1);
  assert.equal(one.said.length, 2);
  await one.go(leaves);
  const flight = one.said.at(-1);
  assert.equal(flight[0], 'vol');
  // Seven numbers in the window: its start, from the centre of the page (framed: 5 px, under the bar of 40), to the
  // Éclipse of the bar.
  const numbers = flight[1].split(' ').slice(1).map(Number);
  assert.deepEqual(numbers, [leaves, 5 + 1270 / 2, 40 + Math.round(675 * one.scene.HAUTEUR), 104, 23, 20, 18]);
  // Played by the graphics card, from that start on the common clock: the flight of the Éclipse, the lights giving way.
  const [flown, faded] = one.played;
  assert.equal(flown.images.length, IMAGES + 1);
  assert.deepEqual([flown.startTime, flown.timing.duration], [leaves - 1600, VOL]);
  assert.match(flown.images[0].transform, /^translate\(583px, 259px\) scale\(1\)$/);
  assert.deepEqual([faded.element, faded.startTime, faded.timing.duration], [one.layers()[0], leaves - 1600, LUMIERES_FIN]);
  // The box under the Éclipse 0.22 s after it leaves, the recent ones after, the example 0.5 s after the box.
  await one.go(leaves + SAISIE - 1);
  assert.equal(one.shown(), 'barre capsule fil');
  await one.go(leaves + SAISIE);
  assert.equal(one.shown(), 'barre capsule fil saisie');
  await one.go(leaves + RECENTES);
  assert.equal(one.shown(), 'barre capsule fil saisie recentes');
  await one.go(leaves + SAISIE + EXEMPLE);
  assert.equal(one.shown(), 'barre capsule fil saisie recentes exemple');
  // Arrived: nothing moves any more (the page draws the Studio then, public/app.js).
  await one.go(leaves + VOL);
  assert.equal(root.dataset.scene, 'fin');
  // The lights given way: the layers go; the page is that of every day once all its pieces are there.
  await one.go(leaves + 2000);
  assert.equal(one.layers().length, 0);
  assert.equal(root.dataset.scene, 'fin', 'les récentes manquent encore');
  one.pieces('barre capsule fil saisie recentes');
  assert.equal(root.dataset.scene, undefined);
  assert.equal(root.dataset.montre, undefined);
  assert.deepEqual(one.listeners, [], 'plus rien écouté');
});

test('(0.6.601) in the page: a key or a click before the end, nothing waits any more', async () => {
  const quick = await page();
  quick.read();
  await quick.go(1700);
  await quick.go(1720);
  // Pressed before the page is usable: the bar at once, then everything as soon as it is.
  assert.deepEqual(
    quick.listeners.map(([type]) => type).filter(type => type !== 'resize'),
    ['keydown', 'pointerdown'],
  );
  quick.listeners[0][1]();
  assert.equal(quick.shown(), 'barre capsule fil');
  await quick.go(1800);
  quick.pieces('barre capsule fil saisie');
  assert.equal(quick.shown(), 'barre capsule fil saisie recentes exemple');
  await quick.go(1810);
  assert.equal(quick.said.at(-1)[0], 'vol');
  assert.equal(Number(quick.said.at(-1)[1].split(' ')[1]), 1800);
});

test('(0.6.601) in the page: loaded again, the short scene at its own clock, fading in place; an older page as before', async () => {
  const kept = new Map([
    ['moodix-scene', '0'],
    ['moodix-scene-salle', JSON.stringify({ salle: 'nuit', fond: '#0a0d14' })],
  ]);
  // F5 an hour later: its own clock, the room it had since (not the one of the launch).
  const again = await page({ kept, created: 3600000 });
  again.read();
  const root = again.document.documentElement;
  assert.equal(root.dataset.scene, 'court');
  assert.equal(root.dataset.room, 'nuit');
  assert.equal(again.layers()[0].style['--fond'], '#0a0d14');
  await again.go(3600100);
  await again.go(3600120);
  await again.go(3600140);
  assert.deepEqual(again.said, [['scene', 'scène']]);
  // Ready at once (a failure of its start too): usable, then gone in place, never a flight.
  again.pieces('', true);
  assert.deepEqual(again.said.at(-1), ['utilisable', 'utilisable']);
  const leaves = again.scene.envolDe(140, again.scene.estimer([], 'recharge'), true);
  assert.ok(leaves - 140 <= again.scene.FIN);
  await again.go(3600000 + leaves);
  assert.deepEqual(again.said.at(-1), ['vol', 'vol place']);
  // In place: it only shrinks, and fades, played by the graphics card.
  const [faded] = again.played;
  assert.deepEqual(
    [[...faded.images].map(image => image.opacity), faded.timing.duration, faded.startTime],
    [[1, 0], again.scene.EFFACE, leaves],
  );
  await again.go(3600000 + leaves + 5000);
  assert.equal(again.layers().length, 0);
  assert.equal(root.dataset.scene, undefined);
  // Fewer animations asked: no flight either, and nothing to wait for.
  const still = await page({ reduced: true });
  still.read();
  still.pieces('barre capsule fil saisie');
  await still.go(1600);
  assert.deepEqual(still.said.at(-1), ['vol', 'vol place']);
  // A page of before 0.6.601 (no mark): nothing set, nothing said; the window keeps its screen until it is ready.
  const old = await page({ meta: false });
  old.read();
  assert.equal(old.document.documentElement.dataset.scene, undefined);
  assert.equal(old.shown(), undefined);
  assert.equal(old.layers().length, 0);
  await old.go(5000);
  assert.deepEqual(old.said, []);
  // Never a page that is not Moodix's.
  const context = { location: { hostname: 'tauri.localhost' }, document: {} };
  runInNewContext(await read('desktop/dist/scene.js'), context);
  assert.equal(context.moodixScene.dansLaPage({ depart: 0 }), undefined);
});

test('(0.6.601) the cases that can go wrong: a failure, a window made larger, fewer animations', async () => {
  // A failure of the start, in the screen of launch: still from then on, its reason in amber under the Éclipse.
  const screen = await page({ meta: false });
  screen.read();
  const shown = screen.scene.poser({ depart: 0, sorte: 'froid', historique: [], calques: 'ecran' });
  await screen.go(1700);
  shown.echec('Moodix a besoin de Node.js 22 ou plus récent.');
  const front = screen.layers()[1].shadow.children;
  assert.equal(front.find(child => child.className === 'echec').textContent, 'Moodix a besoin de Node.js 22 ou plus récent.');
  assert.equal(front.find(child => child.className === 'ligne').style.opacity, '0');
  await screen.go(1720);
  await screen.go(1740);
  await screen.go(30000);
  assert.equal(screen.layers().length, 2, 'immobile, jamais parti');
  // The window made larger before the flight: the page goes to its edges, the flight leaves from its very centre.
  const large = await page();
  large.read();
  large.document.documentElement.dataset.fenetre = 'plein';
  await large.go(1700);
  large.pieces('barre capsule fil saisie');
  await large.go(3000);
  const flight = large.said.find(([key]) => key === 'vol')[1];
  assert.deepEqual(flight.split(' ').slice(2, 4).map(Number), [1270 / 2, 40 + Math.round(675 * 0.46)]);
  // Fewer animations asked: the crescent of the logo from the first frame, still, its lights there at once.
  const still = await page({ reduced: true });
  still.read();
  const svg = still.layers()[1].shadow.children.find(child => child.className === 'eclipse').children[0];
  assert.equal(svg.children[2].attributes.d, still.scene.croissant(1).chemin);
  const lights = still.layers()[0].shadow.children.filter(child => child.className === 'lumiere');
  assert.deepEqual(
    lights.map(light => light.style.opacity),
    ['1', '1', '1', '1'],
  );
  const placed = lights.map(light => light.style.transform);
  await still.go(9000);
  assert.deepEqual(
    lights.map(light => light.style.transform),
    placed,
    'aucune dérive',
  );
});
