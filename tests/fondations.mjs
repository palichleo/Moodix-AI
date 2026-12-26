import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { creerMoteur } from '../public/vivant/vif.mjs';
import { allure, cadence, poserEssence } from '../public/vivant/essence.mjs';
import { lieuDeLaPage } from '../public/vivant/fond.mjs';

const lire = nom => readFile(new URL('../public/' + nom, import.meta.url), 'utf8');

/**
 * Une fausse fenêtre : ses images avancent quand l'essai le dit ; `webgl` : elle a une carte graphique ou non ;
 * `lente` : la carte dit quand un dessin est prêt, et ne l'est qu'une fois `vue.prete` vrai.
 */
function fausseFenetre({ webgl = true, calme = false, lente = false } = {}) {
  const demandes = [],
    attentes = [],
    observes = new Map(),
    ecoutes = {},
    vue = { contextes: 0, traces: 0, dessins: 0, prete: false, attendues: 0 };
  const FINI = 7,
    // Demander autre chose que « est-ce fini ? » avant la fin fait attendre toute la page.
    demander = (_, quoi) => (quoi === FINI ? vue.prete : (vue.prete || vue.attendues++, true));
  // Tout ce qu'on demande au contexte existe : une fonction qui ne fait rien.
  const contexte = () =>
    new Proxy({}, {
      get: (_, nom) =>
        lente && nom === 'getExtension' ? () => ({ COMPLETION_STATUS_KHR: FINI }) : lente && nom === 'getProgramParameter' ? demander : nom === 'drawArrays' ? () => void vue.traces++ : nom === 'drawImage' ? () => void vue.dessins++ : /^[A-Z_\d]+$/.test(nom) ? 1 : nom === 'isContextLost' ? () => false : () => ({ addColorStop() {} }),
      set: () => true,
    });
  const toile = () => {
    const gestes = {};
    return {
      clientWidth: 40, clientHeight: 40, width: 0, height: 0, hidden: false, style: {}, traits: {}, gestes,
      setAttribute(nom, valeur) { this.traits[nom] = valeur; },
      addEventListener: (nom, geste) => (gestes[nom] = geste),
      getContext: sorte => (sorte === '2d' ? contexte() : webgl ? (vue.contextes++, contexte()) : null),
    };
  };
  Object.assign(vue, {
    document: { hidden: false, createElement: toile, addEventListener: (nom, geste) => (ecoutes[nom] = [...(ecoutes[nom] ?? []), geste]) },
    matchMedia: () => ({ matches: calme }),
    requestAnimationFrame: geste => (vue.reveils = (vue.reveils ?? 0) + 1, demandes.push(geste)),
    setTimeout: (geste, delai) => attentes.push({ geste, a: vue.heure + delai }),
    devicePixelRatio: 1,
    Image: class { width = 640; height = 400; set src(_) { queueMicrotask(() => this.onload()); } },
    IntersectionObserver: class {
      constructor(geste) { this.geste = geste; }
      observe(cible) { observes.set(cible, this.geste); }
    },
    toile,
    voir: (cible, oui) => observes.get(cible)([{ target: cible, isIntersecting: oui }]),
    cacher(oui) { vue.document.hidden = oui; for (const geste of ecoutes.visibilitychange ?? []) geste(); },
    heure: 1000,
    /** `combien` images de l'écran, à 60 par seconde. */
    passer(combien) { for (let i = 0; i < combien; i++) { vue.heure += 1000 / 60; for (const une of attentes.splice(0)) if (une.a <= vue.heure) une.geste(); else attentes.push(une); for (const geste of demandes.splice(0)) geste(vue.heure); } },
    enAttente: () => demandes.length,
  });
  return vue;
}

test('ce qui vit : un seul contexte WebGL pour tous les signes, arrêté quand plus rien ne se voit', () => {
  const vue = fausseFenetre(),
    moteur = creerMoteur(vue),
    toiles = ['goutte', 'boule', 'eclipse', 'metal', 'filet'].map(forme => moteur.vif(forme, { p: 0.3 }));
  assert.equal(vue.contextes, 0, 'rien à l’écran : rien ne démarre');
  assert.equal(vue.enAttente(), 0);
  for (const toile of toiles) vue.voir(toile, true);
  vue.passer(60);
  assert.equal(vue.contextes, 1);
  assert.ok(vue.dessins > 0);
  // Trois passes par image (la commune, la prise en cours, l'éclipse), 30 images par seconde au plus.
  assert.ok(vue.traces >= 60 && vue.traces <= 93, String(vue.traces));
  // Hors de l'écran ou retirés de la page : tout s'arrête, et repart avec le premier qui revient.
  for (const toile of toiles) vue.voir(toile, false);
  vue.passer(2);
  assert.equal(moteur.etat().tourne, false);
  vue.voir(toiles[0], true);
  assert.equal(moteur.etat().tourne, true);
  // La fenêtre cachée : pareil.
  vue.cacher(true);
  vue.passer(2);
  assert.equal(moteur.etat().tourne, false);
  vue.cacher(false);
  assert.equal(moteur.etat().tourne, true);
  assert.throws(() => moteur.vif('étoile'), /inconnue/);
});

test('ce qui vit : la carte prépare son dessin sans que la page l’attende, une image fixe est là, puis tout s’anime', async () => {
  const vue = fausseFenetre({ lente: true }),
    moteur = creerMoteur(vue);
  moteur.preparer();
  assert.deepEqual([vue.contextes, vue.dessins], [1, 0], 'préparée avant le premier signe');
  const toile = moteur.vif('goutte');
  vue.voir(toile, true);
  vue.passer(3);
  await Promise.resolve();
  vue.passer(60);
  assert.ok(vue.dessins > 0, 'l’image fixe');
  assert.deepEqual([moteur.etat().webgl, moteur.etat().tourne, vue.traces, vue.attendues], [false, false, 0, 0]);
  vue.prete = true;
  vue.passer(120);
  assert.deepEqual([moteur.etat().webgl, moteur.etat().tourne, vue.contextes], [true, true, 1]);
  assert.ok(vue.traces > 0, 'elle s’anime');
});

test('l’essence : rien à l’écran pendant qu’elle se prépare, pas même l’image peinte, puis elle monte', () => {
  const vue = fausseFenetre({ lente: true }),
    toile = vue.toile(), peinte = vue.toile(),
    essence = poserEssence(toile, peinte, vue);
  essence.mettre(true);
  essence.suivre({ vide: true });
  vue.passer(60);
  assert.deepEqual([toile.hidden, peinte.hidden, essence.etat().images, vue.attendues], [true, true, 0, 0]);
  // Éteinte puis rallumée pendant ce temps : une seule préparation.
  essence.mettre(false);
  essence.mettre(true);
  assert.equal(vue.contextes, 1);
  vue.prete = true;
  vue.passer(180);
  assert.ok(!toile.hidden && peinte.hidden && essence.etat().images > 0);
});

for (const [cas, options] of [['sans WebGL', { webgl: false }], ['avec « moins d’animations »', { calme: true }]])
  test(`ce qui vit, ${cas} : une image fixe, refaite seulement quand une prise avance`, async () => {
    const vue = fausseFenetre(options),
      moteur = creerMoteur(vue),
      toile = moteur.vif('boule', { p: 0.2 });
    vue.voir(toile, true);
    vue.passer(3);
    await Promise.resolve();
    vue.passer(3);
    const dessins = vue.dessins;
    assert.ok(dessins > 0, 'dessinée');
    vue.passer(30);
    assert.equal(vue.dessins, dessins, 'puis immobile');
    assert.equal(moteur.etat().tourne, false);
    moteur.avancer(toile, 0.6);
    vue.passer(3);
    assert.ok(vue.dessins > dessins, 'l’avancée se voit');
  });

test('le contexte perdu (la carte reprise), les signes gardent leur image, puis revivent', async () => {
  const vue = fausseFenetre(),
    faites = [],
    creer = vue.document.createElement;
  vue.document.createElement = nom => (faites.push(creer(nom)), faites.at(-1));
  const moteur = creerMoteur(vue),
    toile = moteur.vif('goutte');
  vue.voir(toile, true);
  vue.passer(3);
  const nappe = faites.find(une => une.gestes.webglcontextlost);
  nappe.gestes.webglcontextlost({ preventDefault() {} });
  await Promise.resolve();
  vue.passer(3);
  assert.deepEqual([moteur.etat().webgl, moteur.etat().tourne], [false, false]);
  nappe.gestes.webglcontextrestored();
  vue.passer(3);
  assert.deepEqual([moteur.etat().webgl, moteur.etat().tourne], [true, true]);
});

test('le fond : il coule quand Axolithe travaille, ralentit quand il attend, s’éteint dans le Studio et devant une prise', () => {
  const travail = allure({ etat: 'travail' }), demande = allure({ etat: 'demande' }), repos = allure(), accueil = allure({ vide: true });
  assert.ok(travail.vitesse > demande.vitesse && demande.vitesse > repos.vitesse);
  assert.ok(travail.lumiere > demande.lumiere && demande.lumiere > repos.lumiere && accueil.lumiere > repos.lumiere);
  for (const lieu of ['studio', 'prise']) assert.equal(allure({ lieu, etat: 'travail' }).lumiere, 0);
  assert.ok(cadence(travail.vitesse) > cadence(accueil.vitesse) && cadence(accueil.vitesse) > cadence(repos.vitesse));
  const lieu = (corps, reglages) => lieuDeLaPage({ dataset: corps }, reglages);
  assert.equal(lieu({ view: 'studio' }), 'studio');
  assert.equal(lieu({ view: 'library', take: 'open' }), 'prise');
  assert.equal(lieu({ view: 'chat' }, { open: true, dataset: { tab: 'interface' } }), 'interface');
  assert.equal(lieu({}), 'chat');
});

test('l’essence ne calcule que ce qui se voit : rien quand elle n’est pas choisie, figée, éteinte, ou la fenêtre cachée', () => {
  const vue = fausseFenetre(),
    toile = vue.toile(), peinte = vue.toile(),
    essence = poserEssence(toile, peinte, vue),
    enUneSeconde = () => { const avant = essence.etat().images; vue.passer(60); return essence.etat().images - avant; };
  essence.suivre({ etat: 'travail' });
  assert.deepEqual([vue.contextes, enUneSeconde()], [0, 0], 'pas choisie');
  essence.mettre(true);
  vue.passer(600);
  const coule = enUneSeconde();
  assert.ok(coule >= 18 && coule <= 25, `en travail : ${coule}`);
  essence.suivre({ etat: 'repos' });
  vue.passer(900);
  vue.reveils = 0;
  assert.ok(enUneSeconde() <= 9 && vue.reveils <= 18, 'au repos, elle dort entre deux images : ' + vue.reveils);
  essence.figer(true);
  vue.passer(5);
  assert.deepEqual([enUneSeconde(), toile.hidden], [0, false], 'une création locale : sa dernière image');
  essence.figer(false);
  assert.ok(enUneSeconde() > 0);
  vue.cacher(true);
  vue.passer(2);
  assert.equal(enUneSeconde(), 0, 'cachée');
  vue.cacher(false);
  essence.suivre({ lieu: 'studio' });
  vue.passer(900);
  assert.deepEqual([enUneSeconde(), toile.hidden], [0, true], 'dans le Studio');
  // Sans WebGL : la même, peinte.
  const pauvre = fausseFenetre({ webgl: false }), image = pauvre.toile(), sans = poserEssence(pauvre.toile(), image, pauvre);
  sans.mettre(true);
  assert.deepEqual([image.hidden, sans.etat().tourne], [false, false]);
});

test('le style : l’ancien tient tout entier dans sa couche, les nouvelles feuilles sont toutes appelées', async () => {
  const nue = async nom => (await lire(nom)).replace(/\/\*[\s\S]*?\*\//g, '').trim(),
    feuille = await nue('axolithe.css');
  let ouverts = 0, fin = -1;
  for (let i = 0; i < feuille.length && fin < 0; i++)
    if (feuille[i] === '{') ouverts++;
    else if (feuille[i] === '}' && --ouverts === 0) fin = i;
  assert.ok(feuille.startsWith('@layer ancien {') && fin === feuille.length - 1, 'axolithe.css : une règle est hors de la couche « ancien »');
  // La page n'appelle qu'elle et style.css, qui appelle toutes les autres, chacune dans sa couche et ses accolades refermées.
  const style = await lire('style/style.css'), page = await lire('index.html');
  assert.deepEqual([...page.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(trouve => trouve[1]), ['/style/style.css', '/axolithe.css']);
  assert.match(style, /@layer ancien, valeurs, base, composants, lieux, calme;/);
  const appelees = new Map([...style.matchAll(/@import url\('([^']+)'\)(?: layer\(([\w.]+)\))?;/g)].map(([, adresse, couche]) => [new URL(adresse, 'https://m/style/').pathname.slice(1), couche ?? '']));
  for (const nom of (await readdir(new URL('../public/', import.meta.url), { recursive: true })).map(nom => nom.replaceAll('\\', '/')).filter(nom => nom.endsWith('.css') && !nom.startsWith('vendor/') && !['axolithe.css', 'style/style.css'].includes(nom))) {
    assert.ok(appelees.has(nom), `${nom} n'est appelée nulle part`);
    const texte = await nue(nom);
    assert.equal(texte.split('{').length, texte.split('}').length, `${nom} : une accolade manque`);
    // Le nouveau style gagne par sa couche, jamais par un « !important ».
    assert.doesNotMatch(texte, /!\s*important/, nom);
  }
  assert.deepEqual([...new Set(appelees.values())].sort(), ['', 'base', 'calme', 'composants', 'lieux', 'lieux.dessous', 'valeurs']);
  for (const nom of appelees.keys()) await lire(nom);
});

test('après un « :has() », une pièce dit son nom : sinon toute la conversation est relue au moindre changement', async () => {
  // Le navigateur garde une seule liste pour toutes ces règles : une seule sans nom (« > * », « > :not(…) », « > span »)
  // et tout ce qui est autour d'un changement est recalculé (30 ms par changement dans une longue conversation).
  const fautes = [];
  for (const nom of (await readdir(new URL('../public/', import.meta.url), { recursive: true })).map(nom => nom.replaceAll('\\', '/')).filter(nom => nom.endsWith('.css') && !nom.startsWith('vendor/')))
    for (const [, regle] of (await lire(nom)).replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{};]*:has\([^{};]*)\{/g)) {
      let dedans = 0;
      const tout = [...regle.trim()].map(lettre => ((dedans += lettre === '(' ? 1 : lettre === ')' ? -1 : 0), dedans && /[\s>+~,]/.test(lettre) ? '_' : lettre)).join('');
      for (const une of tout.split(',')) {
        const pieces = une.trim().split(/[\s>+~]+/), debut = pieces.findIndex(piece => piece.includes(':has('));
        for (const piece of debut < 0 ? [] : pieces.slice(debut + 1))
          if (/^(?:\*|div|span)?(?::(?!is|where)|$)/.test(piece)) fautes.push(nom + ' : ' + une.trim());
      }
    }
  assert.deepEqual(fautes, []);
});

test('chaque icône demandée existe dans la page', async () => {
  const page = await lire('index.html'),
    connues = new Set([...page.matchAll(/id="k-([\w-]+)"/g)].map(trouve => trouve[1])),
    demandees = new Map();
  const dossiers = (await readdir(new URL('../public/', import.meta.url), { recursive: true })).map(nom => nom.replaceAll('\\', '/'));
  // Les fichiers qui se servent des composants : eux seuls prennent les icônes « k- ».
  for (const nom of dossiers.filter(nom => nom.endsWith('.mjs') && !nom.startsWith('vendor/'))) {
    const code = (await lire(nom)).replace(/\/\*[\s\S]*?\*\//g, '');
    if (!nom.startsWith('composants/') && !code.includes('composants/')) continue;
    for (const [, icone] of code.matchAll(/(?:\bicone\(|\bicone: )'([\w-]+)'/g)) demandees.set(icone, nom);
  }
  assert.deepEqual([...demandees].filter(([icone]) => !connues.has(icone)), []);
  assert.equal(connues.size >= 70, true);
});
