/**
 * Le plateau : une caméra posée devant l'image de début, qu'on tire là où elle doit finir, et ce qu'elle filme. Il se
 * met à la place de la prise, dans un bloc qui a une taille.
 *
 *   const p = plateau({ cas: 'video', boule, camera, guide, modele: 'LTX 2.5', duree: 5, images: 81, format,
 *                       relief, change(boule), termine() });
 *   bloc.append(p);  p.mettre({ relief });  p.fermer();
 *
 * `cas` : 'video' (le mouvement d'une vidéo), 'image' (l'angle d'une image), 'prise' (« Changer d'angle » ; `titre`,
 * `refilm`, `annule` ; `mouvement` : c'est une vidéo, son angle peut changer du début à la fin). `boule`, `camera` : voir geste.mjs. `images` : combien le modèle en dessine, `duree` en secondes.
 * `relief` : `{ adresse, info, depths, cle }` (l'image et son relief, /api/studio/scene), `{ adresse }` (l'image seule,
 * debout), ou null : un buste. `empeche` : pourquoi une prise ne peut pas partir maintenant. `attente` : ce qu'Axolithe prépare. `avis` : ce qu'il faut savoir de ce trajet. `garde` : le résultat a la forme de l'image. `change` à chaque geste lâché, avec la boule telle qu'elle partira.
 */
import { angleMove } from '../camera.mjs';
import { bouton, boutonIcone } from '../composants/bouton.mjs';
import { choix } from '../composants/choix.mjs';
import { glissiere } from '../composants/glissiere.mjs';
import { eteindre, eteint, icone, noeud } from '../composants/noeud.mjs';
import { creerDecor } from './decor.mjs';
import * as geste from './geste.mjs';
import { cadrage, ecart, oeil, pinceau, point, projeter } from './trait.mjs';

const FACONS = [
  { id: 'pied', mot: 'Sur pied', icone: 'pied', pres: 'Zoom', dit: 'Elle pivote sans se déplacer' },
  { id: 'rails', mot: 'Sur rails', icone: 'rails', pres: 'Avancer', dit: 'Elle avance, recule, glisse, monte' },
  { id: 'tour', mot: 'Autour', icone: 'tour', pres: 'Approcher', dit: 'Elle tourne autour du sujet' },
];
const EFFETS = [
  { id: 'handheld', mot: 'À l’épaule', icone: 'main' },
  { id: 'follow', mot: 'Suit le sujet', icone: 'suit' },
];
const HAUTEURS = [
  { id: '-30', mot: 'Contre-plongée' },
  { id: '0', mot: 'À hauteur' },
  { id: '30', mot: 'Plongée' },
  { id: '60', mot: 'De haut' },
];
const PLANS = [
  { id: '0.6', mot: 'Gros plan' },
  { id: '1', mot: 'Moyen' },
  { id: '1.6', mot: 'Large' },
];
const COTES = ['front', 'front_right', 'right', 'back_right', 'back', 'back_left', 'left', 'front_left'].map(vue => {
  const { azimuth, name } = angleMove(`angle:${vue}:level:medium`);
  return { azimuth, nom: name };
});
const SENS = { gauche: [-1, 0], droite: [1, 0], haut: [0, -1], bas: [0, 1] };
const TOUCHES = { ArrowLeft: 'gauche', ArrowRight: 'droite', ArrowUp: 'haut', ArrowDown: 'bas' };
// Après la fin, elle reste un instant avant de rejouer ; un plan très long ne se joue pas plus de huit secondes.
const REPOS = 1.5;
const LONGUEUR = 8;
const borne = (v, a, b) => Math.min(b, Math.max(a, v));
const dureeDite = s => s.toFixed(2).padStart(5, '0') + ' S';

export function plateau(depart) {
  const calme = matchMedia('(prefers-reduced-motion: reduce)'),
    etat = { cas: 'video', boule: null, duree: 5, images: 81, format: { width: 1280, height: 720 }, relief: null, attente: '', ...depart };
  let peut = geste.capacites(etat),
    boule = null,
    facon = 'rails',
    instant = calme.matches ? 1 : 0,
    horloge = -0.4,
    pause = calme.matches,
    survol = false,
    prise = null, // ce que la main tient : { x, y, boule, sens, axe, file }
    vise = null,
    sale = true,
    serre = 0,
    tour = 0,
    dernier = 0,
    vignettes = '',
    cibles = { fleches: [], marques: [] },
    decor = null,
    pertes = 0,
    essaye = false,
    mesure = true,
    ferme = false,
    recu = '',
    lisant = false;
  const video = etat.cas === 'video',
    // Une prise filmée a un début et une fin : la main règle l'un ou l'autre. Une vidéo à faire part de son image.
    deuxBouts = etat.cas === 'prise' && Boolean(etat.mouvement),
    temps = video || deuxBouts;
  let bout = 'start';
  const arrivee = () => (deuxBouts && bout === 'start' ? 0 : 1),
    tenue = () => boule[video ? 'end' : bout],
    vit = () => (deuxBouts ? geste.bouge(boule) : !geste.auRepos(boule));
  const metal = new Image();
  metal.onload = () => salir();
  metal.src = '/assets/matiere/metal.webp';

  // ---------- la page
  const toile = noeud('canvas', {
      classe: 'plateau-toile',
      tabindex: 0,
      role: 'application',
      'aria-label': 'Le plateau : tirez la caméra, ou servez-vous des flèches du clavier',
    }),
    voit = noeud('canvas', { classe: 'plateau-voit', role: 'img', 'aria-label': 'Ce que la caméra voit' }),
    nom = noeud('b'),
    suite = noeud('span'),
    dit = noeud('p', { classe: 'plateau-nom', 'aria-live': 'polite' }, nom, suite),
    note = noeud('p', { classe: 'plateau-note' }),
    retour = noeud('div', { classe: 'plateau-retour' }, voit, dit, note),
    attente = noeud('span', { classe: 'plateau-attente', role: 'status' }),
    titre = etat.titre ? noeud('span', { classe: 'plateau-titre' }, icone('angle', 'petite'), noeud('span', { texte: etat.titre })) : null,
    scene = noeud('div', { classe: 'plateau-scene' }, toile, titre, attente, retour),
    commandes = noeud('div', { classe: 'plateau-commandes' }),
    racine = noeud('section', { classe: 'neuf plateau', 'aria-label': video ? 'La caméra' : 'L’angle', data: { cas: etat.cas } }, scene, commandes);

  const zero = bouton({ mot: video ? 'Plan fixe' : 'De face', sorte: 'doux', action: () => finir(null) }),
    fini = bouton({ mot: etat.cas === 'prise' ? 'Créer' : 'Terminé', sorte: etat.cas === 'prise' ? 'clair' : 'creux', action: () => etat.termine?.(boule) });
  let facons, pres, presMot, effets, lire, debut, fin, file, tete, duree, hauteurs, plans;
  if (video) {
    facons = choix({ nom: 'La caméra', choix: FACONS, choisi: facon, change: id => ((facon = id), dire()) });
    // (Sa classe, et non « svg + span » : cette règle ferait recalculer la page à chaque élément ajouté.)
    facons.classList.add('plateau-facons');
    for (const element of facons.children) element.dataset.tip = FACONS.find(({ id }) => id === element.dataset.id).dit;
    presMot = noeud('span', { 'aria-hidden': 'true' });
    pres = glissiere({ nom: 'Avancer', min: -1, max: 1, pas: 0.01, valeur: 0, dit: null, large: true, bouge: v => presser(v, false), garde: v => presser(v, true) });
    effets = EFFETS.map(({ id, mot, icone: signe }) => {
      const element = noeud('button', { type: 'button', classe: 'plateau-effet', 'aria-label': mot, data: { id, nom: mot, tip: mot } }, icone(signe), noeud('span', { texte: mot }));
      element.onclick = () => !eteint(element) && finir(geste.basculerEffet(boule, id, peut));
      return element;
    });
  }
  if (temps) {
    lire = boutonIcone({ icone: 'pause', nom: 'Arrêter', action: jouer });
    const vignette = (mot, t) => {
      const image = noeud('canvas');
      const element = noeud('button', { type: 'button', classe: 'plateau-vignette', 'aria-label': (deuxBouts ? 'Régler : ' : 'Voir : ') + mot.toLowerCase() }, image, noeud('span', { texte: mot }));
      element.onclick = () => (deuxBouts ? choisirBout(t ? 'end' : 'start') : aller(t));
      element.image = image;
      return element;
    };
    debut = vignette('Début', 0);
    fin = vignette('Fin', 1);
    tete = noeud('b');
    file = noeud('span', { classe: 'plateau-file', tabindex: 0, role: 'slider', 'aria-label': 'L’instant du plan', 'aria-valuemin': 0, 'aria-valuemax': 100 }, noeud('i'), tete);
    duree = noeud('span', { classe: 'mono plateau-duree' });
    commandes.append(
      ...(video
        ? [noeud('div', { classe: 'plateau-rang' }, facons, noeud('label', { classe: 'plateau-pres' }, presMot, pres), noeud('div', { classe: 'plateau-effets' }, ...effets))]
        : []),
      noeud('div', { classe: 'plateau-rang temps' }, lire, debut, file, fin, duree, ...(video ? [zero, fini] : [])),
    );
    file.onpointerdown = evenement => {
      if (evenement.button) return;
      file.setPointerCapture(evenement.pointerId);
      prise = { file: true };
      parcourir(evenement);
    };
    file.onpointermove = evenement => prise?.file && parcourir(evenement);
    file.onpointerup = file.onpointercancel = () => prise?.file && (prise = null);
    file.onkeydown = evenement => {
      const pas = { ArrowLeft: -0.05, ArrowRight: 0.05, Home: -1, End: 1 }[evenement.key];
      if (!pas) return;
      evenement.preventDefault();
      aller(borne(instant + pas, 0, 1));
    };
  }
  if (!video) {
    const l = peut.bornes;
    hauteurs = choix({
      nom: 'La hauteur',
      choix: HAUTEURS.filter(({ id }) => !l || (id >= l.elevation.min && id <= l.elevation.max)),
      change: id => finir(geste.deplacer(boule, { elevation: Number(id) }, bout)),
    });
    plans = choix({
      nom: 'La distance',
      choix: PLANS.map(plan => ({ ...plan, eteint: plan.id === '1' ? '' : peut.raisons.distance })),
      change: id => finir(geste.deplacer(boule, { distance: Number(id) }, bout)),
    });
    commandes.append(
      noeud('div', { classe: 'plateau-rang' }, hauteurs, noeud('span', { classe: 'plateau-barre' }), plans, noeud('span', { classe: 'plateau-vide' }),
        etat.annule ? bouton({ mot: 'Annuler', sorte: 'doux', action: () => etat.annule() }) : zero, fini),
    );
  }

  // ---------- ce qui est dit
  function dire() {
    const quoi = geste.nommer(boule, peut),
      allure = geste.allure(boule, peut, etat.images);
    nom.textContent = quoi.nom;
    suite.textContent = quoi.suite;
    dit.dataset.tip = quoi.tout;
    if (quoi.tout === quoi.nom + quoi.suite) delete dit.dataset.tip;
    note.textContent = video ? geste.noteDe(peut, allure) || etat.avis || '' : geste.refus(boule, peut) || geste.doute(boule, peut) || etat.avis || '';
    note.hidden = !note.textContent;
    retour.dataset.eteint = String(!video && Boolean(geste.refus(boule, peut)));
    attente.textContent = etat.attente;
    attente.hidden = !etat.attente;
    const refus = geste.refus(boule, peut);
    eteindre(fini, etat.cas === 'prise' ? refus || etat.empeche : '');
    eteindre(zero, geste.auRepos(boule) ? (video ? 'Rien ne bouge déjà.' : 'Déjà de face.') : '');
    if (video) {
      const ici = FACONS.find(({ id }) => id === facon);
      facons.mettre(facon);
      const autour = [...facons.children].find(({ dataset }) => dataset.id === 'tour');
      eteindre(autour, peut.raisons.tour);
      if (!peut.raisons.tour) autour.dataset.tip = FACONS[2].dit;
      presMot.textContent = ici.pres;
      pres.saisie.setAttribute('aria-label', ici.pres);
      if (!prise?.presse) pres.mettre(geste.combienPres(boule));
      pres.eteindre(facon === 'pied' ? peut.raisons.zoom : '');
      for (const element of effets) {
        element.setAttribute('aria-pressed', String(boule.effect === element.dataset.id));
        eteindre(element, peut.raisons[element.dataset.id]);
      }
    } else {
      hauteurs.mettre(String(tenue().elevation));
      plans.mettre(String(tenue().distance));
    }
    if (temps) {
      duree.textContent = dureeDite(etat.duree);
      const [signe, mot] = pause ? ['play', 'Lire'] : ['pause', 'Arrêter'];
      lire.querySelector('use').setAttribute('href', '#k-' + signe);
      lire.setAttribute('aria-label', mot);
      lire.dataset.tip = lire.dataset.nom = mot;
      if (deuxBouts) {
        debut.setAttribute('aria-pressed', String(bout === 'start'));
        fin.setAttribute('aria-pressed', String(bout === 'end'));
        eteindre(lire, vit() ? '' : 'Le même angle du début à la fin : réglez la fin pour qu’elle bouge.');
      }
    }
    salir();
  }

  // ---------- les gestes
  /** Pendant qu'on tire : la boule telle quelle, rien ne s'aimante. */
  function bouger(neuve) {
    boule = neuve;
    dire();
  }
  /** Lâchée : un petit mouvement revient à zéro, une image prend l'angle le plus proche. */
  function finir(neuve) {
    boule = geste.poser(neuve, peut);
    if (video && facon === 'tour' && !peut.tour) facon = 'rails';
    dire();
    etat.change?.(boule);
  }
  function presser(v, lachee) {
    survol = !lachee || survol;
    prise = lachee ? null : { presse: true };
    const neuve = geste.approcher(boule, v, facon, peut);
    if (lachee) finir(neuve);
    else bouger(neuve);
  }
  /** Une prise filmée : le bout que la main règle, montré tout de suite. */
  function choisirBout(lequel) {
    bout = lequel;
    survol = true;
    if (calme.matches || pause) instant = arrivee();
    dire();
  }
  function jouer() {
    if (eteint(lire)) return;
    if (deuxBouts) survol = false;
    pause = !pause;
    if (!pause) horloge = instant >= 0.999 ? -0.3 : instant * Math.min(LONGUEUR, etat.duree);
    dire();
  }
  function aller(t) {
    pause = true;
    instant = t;
    dire();
  }
  function parcourir(evenement) {
    const { left, width } = file.getBoundingClientRect();
    if (width) aller(borne((evenement.clientX - left) / width, 0, 1));
  }
  /** Ce qu'il y a sous la souris : une flèche, une marque au sol, ou rien. */
  function dessous(evenement) {
    const { left, top } = toile.getBoundingClientRect(),
      pres = (liste, loin) =>
        liste
          .map(cible => ({ cible, d: Math.hypot(cible.x - evenement.clientX + left, cible.y - evenement.clientY + top) }))
          .filter(({ d }) => d < loin)
          .sort((a, b) => a.d - b.d)[0]?.cible ?? null;
    const fleche = pres(cibles.fleches, 16);
    return fleche ?? pres(cibles.marques, 20);
  }
  /** Une flèche, ou une touche : un pas franc à la souris, un petit au clavier. */
  function pousser(sens, pas) {
    const [x, y] = SENS[sens];
    finir(geste.tirer(boule, video ? facon : 'tour', x * pas[0], y * pas[1], peut, { pas: 1, axe: x ? 'x' : 'y', bout }));
  }
  function prendre(evenement, sens) {
    if (evenement.button) return;
    evenement.preventDefault();
    toile.focus({ preventScroll: true });
    const cible = sens > 0 ? dessous(evenement) : null;
    if (cible?.sens) return pousser(cible.sens, video ? [30, 20] : [45, 30]);
    if (cible) return finir(geste.deplacer(boule, { azimuth: cible.azimuth }, bout));
    evenement.currentTarget.setPointerCapture(evenement.pointerId);
    prise = { x: evenement.clientX, y: evenement.clientY, boule, sens, axe: '', bouge: false };
    racine.classList.add('tire');
    salir();
  }
  function tirer(evenement) {
    if (prise?.boule) {
      const dx = (evenement.clientX - prise.x) * prise.sens,
        dy = (evenement.clientY - prise.y) * prise.sens;
      prise.bouge ||= Math.hypot(dx, dy) > 2;
      if (!prise.bouge) return;
      prise.axe ||= geste.axeDe(dx, dy, peut);
      return bouger(geste.tirer(prise.boule, video ? facon : 'tour', dx, dy, peut, { axe: prise.axe, bout }));
    }
    if (evenement.currentTarget !== toile) return;
    survol = true;
    const cible = dessous(evenement),
      sur = cible ? (cible.sens ?? cible.azimuth) : null;
    if (sur !== vise) {
      vise = sur;
      toile.style.cursor = cible ? 'pointer' : '';
    }
    salir();
  }
  function lacher() {
    if (!prise?.boule) return;
    const { bouge } = prise;
    prise = null;
    racine.classList.remove('tire');
    if (bouge) finir(boule);
    else salir();
  }
  toile.onpointerdown = evenement => prendre(evenement, 1);
  // Dans le retour, c'est l'image qu'on attrape : elle suit la main, la caméra va dans l'autre sens.
  voit.onpointerdown = evenement => prendre(evenement, -1.3);
  for (const element of [toile, voit]) {
    element.onpointermove = tirer;
    element.onpointerup = element.onpointercancel = element.onlostpointercapture = lacher;
  }
  toile.onpointerleave = () => {
    if (prise) return;
    survol = false;
    vise = null;
    horloge = -0.5;
    salir();
  };
  toile.onkeydown = evenement => {
    const sens = TOUCHES[evenement.key];
    if (!sens || evenement.altKey || evenement.ctrlKey || evenement.metaKey) return;
    evenement.preventDefault();
    evenement.stopPropagation();
    survol = true;
    // (Un pas plus petit qu'un cinquième reviendrait à zéro : le premier le franchit d'un coup.)
    pousser(sens, video ? [6, 5] : [45, 30]);
  };
  toile.onblur = () => {
    survol = toile.matches(':hover');
    salir();
  };
  let roue = 0;
  toile.addEventListener(
    'wheel',
    evenement => {
      evenement.preventDefault();
      const neuve = geste.approcher(boule, geste.combienPres(boule, video ? 'end' : bout) - evenement.deltaY * (video ? 0.0017 : 0.0068), video ? facon : 'tour', peut, bout);
      survol = true;
      bouger(neuve);
      clearTimeout(roue);
      roue = setTimeout(() => finir(boule), 260);
    },
    { passive: false },
  );

  // ---------- le dessin
  const visible = () => !ferme && racine.isConnected && !document.hidden && toile.clientWidth > 1 && toile.clientHeight > 1;
  function salir() {
    sale = true;
    if (!tour && visible()) {
      dernier = 0;
      tour = requestAnimationFrame(battre);
    }
  }
  /** En lecture, elle joue le plan en boucle à sa vraie durée ; sous la souris, elle va au bout que la main règle. */
  function battre(heure) {
    tour = 0;
    if (!visible()) return;
    if (mesure) mesurer();
    const dt = Math.min(0.1, dernier ? (heure - dernier) / 1000 : 0);
    dernier = heure;
    const avant = instant,
      tient = prise && !prise.file,
      la = arrivee();
    if (!temps || tient || (deuxBouts && !vit() && !prise?.file)) instant = la;
    else if (survol && !prise?.file && !pause) instant += (la - instant) * Math.min(1, dt * 9);
    else if (!pause) {
      const d = Math.min(LONGUEUR, etat.duree);
      horloge += dt;
      if (horloge > d + REPOS) horloge = -0.5;
      instant = borne(horloge / d, 0, 1);
    }
    if (Math.abs(instant - la) < 0.002) instant = la;
    const joue = temps && !pause && !prise && !(survol && instant === la) && vit();
    if (sale || instant !== avant) sale = peindre();
    if (sale || joue) tour = requestAnimationFrame(battre);
  }
  const px = () => Math.min(2, devicePixelRatio || 1);
  function tailler(element) {
    const l = Math.round(element.clientWidth * px()),
      h = Math.round(element.clientHeight * px());
    if (l < 2 || h < 2) return null;
    if (element.width !== l || element.height !== h) Object.assign(element, { width: l, height: h });
    return { c: element.getContext('2d'), l, h };
  }
  const champ = () => etat.relief?.info?.fov ?? geste.champDe(etat.format);
  function filmer(element, P) {
    const t = tailler(element);
    if (!t) return;
    const f = 1 / Math.tan((P.fov * Math.PI) / 360);
    t.c.clearRect(0, 0, t.l, t.h);
    if (decor?.dessiner(P, [(f * t.h) / t.l, f], t.l, t.h, true)) return decor.verser(t.c, t.l, t.h);
    // Sans 3D : l'image telle quelle.
    if (etat.relief?.image) t.c.drawImage(etat.relief.image, 0, 0, t.l, t.h);
  }
  /** Une image du plateau. Rend vrai s'il faut encore bouger (le cadrage qui se resserre). */
  function peindre() {
    const t = tailler(toile);
    if (!t || lisant) return false;
    const { c, l, h } = t,
      p = px(),
      allure = geste.allure(boule, peut, etat.images),
      ou = (instantVoulu, b = boule) => geste.poseA(b, instantVoulu, { fov: champ(), duree: etat.duree, allure }),
      A = ou(0),
      Z = ou(1),
      N = temps ? ou(instant) : Z,
      ici = arrivee(),
      nu = !etat.relief?.image,
      vue = oeil(nu),
      sol = decor ? decor.sol : geste.SOL,
      { f, k } = cadrage(vue, temps ? [A.o, Z.o] : [Z.o], sol, l, h, p);
    serre = !serre || calme.matches ? k : serre + (k - serre) * 0.14;
    const encore = Math.abs(serre - k) > 0.0008;
    if (!encore) serre = k;
    const K = [(f * serre * h) / l, f * serre],
      pj = projeter(vue, K, l, h);
    c.clearRect(0, 0, l, h);
    if (decor?.dessiner(vue, K, l, h, false)) decor.verser(c, l, h);
    c.lineCap = 'round';
    const trait = pinceau({ c, vue, pj, px: p, sol, metal }),
      ratio = etat.format.width / etat.format.height,
      deplace = ecart(Z.o, A.o) > 0.012,
      change = deplace || point(Z.d, A.d) < 0.9995 || Math.abs(Z.fov - A.fov) > 0.05;
    cibles = { fleches: [], marques: [] };
    if (!video) {
      const bornes = peut.bornes?.azimuth ?? { min: -180, max: 180 };
      cibles.marques = trait.marques(COTES.filter(({ azimuth }) => azimuth >= bornes.min && azimuth <= bornes.max).map(cote => ({ ...cote, eteint: Boolean(geste.refus(geste.deplacer(boule, { azimuth: cote.azimuth }, bout), peut)) })), Math.round(tenue().azimuth / 45) * 45 || 0, tenue().distance, typeof vise === 'number' ? vise : null);
    }
    if (temps) {
      if (deplace && boule.effect !== 'handheld') trait.trajet(Array.from({ length: 41 }, (_, i) => geste.poseA(boule, i / 40, { fov: champ(), allure: { part: allure.part, doux: false } }).o));
      if (change) {
        if (!deplace) trait.cadre(A, ratio, 0.34, 0.62);
        const cote = pj(Z.o)[0] - pj(A.o)[0];
        for (const { P, mot } of [{ P: A, mot: 'Début' }, { P: Z, mot: 'Fin' }].filter(({ P }) => ecart(P.o, N.o) > 0.05).sort((a, b) => trait.profondeur(b.P) - trait.profondeur(a.P))) {
          trait.pied(P, 0.3);
          const [x0, y0, x1, y1] = trait.camera(P, false, 0.8),
            droite = Math.abs(cote) > 30 * p && cote >= 0 === (mot === 'Fin');
          trait.mot(mot, droite ? x1 + 9 * p : x0 - 9 * p, (y0 + y1) / 2 + 5 * p, 0.8, droite ? 'left' : 'right');
        }
      }
    }
    trait.cadre(N, ratio, video ? 0.9 : 0.85, (video ? 1 : tenue().distance) * 0.62);
    trait.pied(N, 0.6);
    const boite = trait.camera(N, true, 1);
    if ((survol || !video) && Math.abs(instant - ici) < 0.02 && !prise) cibles.fleches = trait.fleches(ici ? Z : A, sens(), vise);
    // Le retour passe de l'autre côté quand la caméra vient dessous.
    const { offsetWidth: large, offsetHeight: haut } = retour,
      dessous = boite[1] / p < haut + 30 && boite[2] / p > toile.clientWidth - large - 40,
      loin = boite[0] / p > large + 60;
    if (dessous && loin) retour.dataset.cote = 'gauche';
    else if (!(boite[2] / p > toile.clientWidth - large - 80)) delete retour.dataset.cote;
    filmer(voit, N);
    if (temps) {
      tete.style.left = (instant * 100).toFixed(2) + '%';
      file.setAttribute('aria-valuenow', Math.round(instant * 100));
      const cle = JSON.stringify([boule, allure, champ(), debut.image.clientWidth, Boolean(decor)]) + (etat.relief?.cle ?? nu);
      if (cle !== vignettes && !prise?.boule) {
        vignettes = cle;
        filmer(debut.image, A);
        filmer(fin.image, Z);
      }
    }
    return encore;
  }
  /** Les flèches qui servent, dans la façon choisie. */
  function sens() {
    if (!video) {
      const l = peut.bornes;
      return ['gauche', 'droite', 'haut', 'bas'].filter(
        s =>
          !l ||
          (s === 'gauche' ? tenue().azimuth > l.azimuth.min : s === 'droite' ? tenue().azimuth < l.azimuth.max : s === 'haut' ? tenue().elevation < Math.min(l.elevation.max, 60) : tenue().elevation > Math.max(l.elevation.min, -30)),
      );
    }
    const droit = facon === 'pied' || (facon === 'rails' ? peut.monte : !peut.seul);
    return droit ? ['gauche', 'droite', 'haut', 'bas'] : ['gauche', 'droite'];
  }

  // ---------- sa vie
  function ouvrir() {
    essaye = true;
    decor = creerDecor({
      perdu: () => {
        decor = null;
        if (++pertes < 3) setTimeout(() => !ferme && (ouvrir(), salir()), 400);
      },
    });
    planter();
  }
  /** Le décor de l'image en main, ou le buste. */
  function planter() {
    decor?.poser(etat.relief?.image ? { format: etat.format, champ: geste.champDe(etat.format), ...etat.relief } : null);
    vignettes = '';
    serre = 0;
    salir();
  }
  /** `garde` : le résultat aura la forme de l'image en main, pas celle du réglage. */
  function ajuster() {
    const { naturalWidth: large, naturalHeight: haut } = etat.relief?.image ?? {};
    if (!etat.garde || !(large > 0 && haut > 0)) return;
    etat.format = { width: Math.round((768 * large) / haut), height: 768 };
    mesure = true;
  }
  /** Le relief reçu : son image se lit d'abord, et le plateau garde ce qu'il montrait jusque-là. */
  function recevoir(relief) {
    const cle = relief ? [relief.adresse, relief.cle, Boolean(relief.depths), etat.format.width / etat.format.height].join('|') : '';
    if (cle === recu) return;
    recu = cle;
    const mettre = image => {
      if (ferme || cle !== recu) return;
      lisant = false;
      etat.relief = image ? { ...relief, image } : null;
      ajuster();
      planter();
    };
    if (!relief?.adresse) return mettre(relief?.image ?? null);
    if (etat.relief?.adresse === relief.adresse && etat.relief.image) return mettre(etat.relief.image);
    const image = new Image();
    lisant = !etat.relief;
    image.onload = () => mettre(image);
    // (Illisible : le buste, le plateau sert quand même.)
    image.onerror = () => mettre(null);
    image.src = relief.adresse;
  }
  /** Les tailles du retour et des deux vignettes, d'après la place et le format. */
  function mesurer() {
    mesure = false;
    const ratio = etat.format.width / etat.format.height,
      haut = Math.min(ratio < 1 ? 230 : 172, scene.clientHeight * 0.4),
      large = Math.min(300, haut * ratio, scene.clientWidth * 0.36);
    voit.style.width = Math.round(large) + 'px';
    voit.style.height = Math.round(large / ratio) + 'px';
    for (const vignette of temps ? [debut, fin] : []) vignette.image.style.width = Math.round(borne(36 * ratio, 16, 64)) + 'px';
    if (!decor && !pertes && !essaye) ouvrir();
  }
  // (La mesure attend l'image suivante : la refaire ici relancerait l'observateur.)
  const taille = new ResizeObserver(() => {
    mesure = true;
    salir();
  });
  taille.observe(scene);
  const reveil = () => salir();
  document.addEventListener('visibilitychange', reveil);
  calme.addEventListener?.('change', reveil);

  /** Ce qui change autour de lui : le modèle, le relief qui arrive, la durée… */
  racine.mettre = neuf => {
    const { relief, ...reste } = neuf;
    Object.assign(etat, reste);
    ajuster();
    peut = geste.capacites(etat);
    if ('relief' in neuf) recevoir(relief);
    mesure = true;
    // (Pendant qu'on tire, c'est la main qui décide.)
    if ('boule' in neuf && !prise?.boule) {
      const avant = JSON.stringify(boule);
      boule = geste.poser(etat.cas === 'image' ? geste.placer(neuf.boule) : neuf.boule, peut);
      // Un autre mouvement venu d'ailleurs : la façon qui l'a fait. Le sien qui revient ne change rien.
      if (video && JSON.stringify(boule) !== avant) facon = geste.faconDe(boule, peut);
    } else boule = geste.poser(boule, peut);
    if (video && facon === 'tour' && !peut.tour) facon = 'rails';
    dire();
  };
  racine.boule = () => boule;
  racine.viser = () => toile.focus({ preventScroll: true });
  racine.fermer = () => {
    ferme = true;
    cancelAnimationFrame(tour);
    clearTimeout(roue);
    taille.disconnect();
    document.removeEventListener('visibilitychange', reveil);
    calme.removeEventListener?.('change', reveil);
    decor?.fermer();
    decor = null;
    racine.remove();
  };
  boule = geste.poser(etat.cas === 'image' ? geste.placer(etat.boule) : etat.boule, peut);
  if (video) facon = geste.faconDe(boule, peut);
  {
    const { relief } = etat;
    etat.relief = null;
    recevoir(relief);
  }
  dire();
  return racine;
}
