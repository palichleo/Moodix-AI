/**
 * La découpe : la barre du haut est une feuille noire posée sur le bloc de la page. L'endroit ouvert, un onglet ou une
 * icône, y remonte depuis le bloc, d'un seul trait. Quand on change d'endroit, la forme rentre dans le bloc et ressort
 * ailleurs, comme un liquide ; sous la souris, le bord du bloc se soulève un peu.
 *
 * Qui est ouvert se lit de ce que la page dit déjà (`ouQuoi`) : aucun état de plus. Le noir de la barre, les deux coins
 * du haut du bloc et leur trait sont dessinés ici, dans un seul SVG, sous les boutons. L'endroit relié porte
 * « data-relie » (fenetre.css : sa couleur, le trait fin entre deux onglets fermés).
 *
 * Au repos, rien ne tourne : une image est demandée quand quelque chose a bougé, et jusqu'à ce que le ressort soit posé.
 *
 * D'abord la géométrie et le ressort, sans la page (tests/decoupe.mjs) ; ensuite le branchement (`poserDecoupe`).
 */

/** En pixels de la page : la barre, la forme ouverte, la vague sous la souris, le pied, l'épaule, le coin du bloc. */
export const FORME = { barre: 40, haut: 34, survol: 5, pied: 14, epaule: 15, coin: 14 };
/** Le ressort : environ 0,3 s. */
const RAIDEUR = 400,
  FREIN = 28;
/** Sous cette hauteur, plus rien ne dépasse du bloc. */
const RIEN = 0.15;

const borne = (valeur, bas, haut) => Math.max(bas, Math.min(haut, valeur)),
  court = valeur => +valeur.toFixed(3);

/**
 * Les mesures sur les pixels entiers de l'écran, à l'échelle de Windows `echelle` : le bas de la barre, l'épaisseur du
 * trait, la hauteur du coin ; et `monte` : la vague et la forme ouverte ont leur haut sur un pixel entier, sans saut entre elles.
 */
export function mesures(echelle = 1) {
  const juste = valeur => Math.round(valeur * echelle) / echelle,
    bas = juste(FORME.barre),
    vague = bas - juste(FORME.barre - FORME.survol),
    ouverte = bas - juste(FORME.barre - FORME.haut);
  return {
    bas,
    trait: Math.max(1, Math.floor(echelle)) / echelle,
    coin: juste(FORME.barre + FORME.coin) - bas,
    monte: h =>
      h < FORME.survol
        ? (h * vague) / FORME.survol
        : vague + ((h - FORME.survol) * (ouverte - vague)) / (FORME.haut - FORME.survol),
  };
}

/**
 * Un pas du ressort, `dt` en secondes. `forme` : { h, v, vers } sa hauteur, sa vitesse, où elle va ; { a, versA } ce qui
 * se voit du fond à travers elle (1 dans le Chat, 0 au-dessus d'un panneau noir). Rend faux quand elle est posée.
 */
export function avancer(forme, dt) {
  for (let i = 0; i < 4; i++) {
    forme.v += (((forme.vers - forme.h) * RAIDEUR - forme.v * FREIN) * dt) / 4;
    forme.h += (forme.v * dt) / 4;
  }
  forme.a += (forme.versA - forme.a) * Math.min(1, dt * 12);
  if (Math.abs(forme.vers - forme.h) >= 0.05 || Math.abs(forme.v) >= 1 || Math.abs(forme.versA - forme.a) >= 0.01)
    return true;
  poser(forme);
  return false;
}
/** Arrivée, sans mouvement. */
export function poser(forme) {
  forme.h = forme.vers;
  forme.v = 0;
  forme.a = forme.versA;
}

/** Ce qui s'en voit entre `de` et `a` ; presque cachée, elle s'enfonce au lieu de se couper net. */
function couper({ de, a, h, ...reste }, bord) {
  const debut = Math.max(de, bord.de),
    fin = Math.min(a, bord.a);
  return { ...reste, de: debut, a: fin, h: h * borne((fin - debut) / (2 * FORME.epaule), 0, 1) };
}
/**
 * Les formes qui dépassent, de gauche à droite, avec leurs pieds. `places` : [{ de, a, h, bord }], `bord` ({ de, a }) la
 * rangée qui les coupe quand elle défile. Deux ne se chevauchent jamais (un onglet qu'on tire) : la plus haute reste
 * entière, l'autre s'arrête contre elle.
 */
export function formes(places, large) {
  const gardees = [];
  for (const place of [...places].sort((un, autre) => autre.h - un.h)) {
    let forme = couper(place, place.bord ?? { de: 0, a: large });
    for (const haute of gardees)
      if (forme.de < haute.a && forme.a > haute.de)
        forme = couper(
          forme,
          forme.de + forme.a < haute.de + haute.a ? { de: 0, a: haute.de } : { de: haute.a, a: large },
        );
    if (forme.h > RIEN) gardees.push(forme);
  }
  const rangees = gardees
    .map(forme => {
      // `m` : de la vague sous la souris (0) à la forme ouverte (1). Une vague est plus étroite que son endroit.
      const m = borne((forme.h - FORME.survol) / 14, 0, 1),
        retrait = (1 - m) * Math.min(24, (forme.a - forme.de) * 0.3);
      return { ...forme, m, de: forme.de + retrait, a: forme.a - retrait, h: Math.min(forme.h, FORME.barre - 2) };
    })
    .sort((une, autre) => une.de - autre.de);
  rangees.forEach((forme, i) => {
    const moitie = (forme.a - forme.de) / 2,
      pied = FORME.pied + (1 - forme.m) * Math.min(22, moitie),
      // Entre deux formes, la place se partage selon leur hauteur ; au bord, le pied s'arrête au coin du bloc.
      place = (ecart, voisine) => Math.max(1, voisine ? (ecart * (8 + forme.h)) / (16 + forme.h + voisine.h) : ecart),
      avant = rangees[i - 1],
      apres = rangees[i + 1],
      gauche = Math.min(pied, place(forme.de - (avant?.a ?? FORME.coin), avant)),
      droite = Math.min(pied, place((apres?.de ?? large - FORME.coin) - forme.a, apres)),
      egal = Math.min(gauche, droite);
    // (Une vague est la même des deux côtés.)
    forme.gauche = egal + (gauche - egal) * forme.m;
    forme.droite = egal + (droite - egal) * forme.m;
    forme.epaule = Math.min(FORME.epaule + (1 - forme.m) * 40, moitie);
  });
  return rangees;
}

/**
 * Une forme, du pied gauche au pied droit, posée sur la ligne `y` : le pied et l'épaule sont deux courbes qui se suivent,
 * sans angle ni droite entre elles.
 */
function bosse(forme, y, { bas, trait }) {
  const { m, epaule } = forme,
    haut = bas - forme.h + trait / 2,
    milieu = (y + haut) / 2,
    u = (y - haut) * 0.5,
    k = 0.3,
    mele = (vague, ouverte) => vague + (ouverte - vague) * m;
  // `sens` : 1 à gauche, -1 à droite.
  const cote = (x, sens, pied) => {
    const bout = x - sens * pied,
      largeur = pied + epaule,
      en = part => bout + sens * largeur * part;
    return {
      bout,
      sommet: x + sens * epaule,
      x: mele(en(0.5), x),
      a1: mele(en(0.27), x - sens * pied * k),
      a2: mele(en(0.4), x),
      b1: mele(en(0.6), x),
      b2: mele(en(0.73), x + sens * epaule * k),
      y1: mele(milieu + u * 0.3, y - u * k),
      y2: mele(milieu - u * 0.3, haut + u * k),
    };
  };
  const g = cote(forme.de, 1, forme.gauche),
    d = cote(forme.a, -1, forme.droite),
    ligne = (...ou) => 'L' + ou.map(court).join(' '),
    courbe = (...ou) => 'C' + ou.map(court).join(' ');
  return (
    ligne(g.bout, y) +
    courbe(g.a1, y, g.a2, g.y1, g.x, milieu) +
    courbe(g.b1, g.y2, g.b2, haut, g.sommet, haut) +
    ligne(d.sommet, haut) +
    courbe(d.b2, haut, d.b1, d.y2, d.x, milieu) +
    courbe(d.a2, d.y1, d.a1, y, d.bout, y)
  );
}
/** Le bord du haut du bloc : son coin gauche, les formes, son coin droit. `x` : à quelle distance des bords de la page. */
function bord(rangees, large, x, y, m) {
  const R = FORME.coin,
    fin = m.bas + m.coin,
    creux = y + (fin - y) * 0.4;
  return (
    `M${court(x)} ${court(fin)}C${court(x)} ${court(creux)} ${court(R * 0.4)} ${court(y)} ${R} ${court(y)}` +
    rangees.map(forme => bosse(forme, y, m)).join('') +
    `L${court(large - R)} ${court(y)}C${court(large - R * 0.4)} ${court(y)} ${court(large - x)} ${court(creux)} ${court(large - x)} ${court(fin)}`
  );
}
/** Les tracés, pour une barre de `large` pixels : le noir, le trait, et chaque forme refermée sur le bloc. */
export function traces(places, large, m = mesures()) {
  const rangees = formes(places, large);
  return {
    noir: bord(rangees, large, 0, m.bas, m) + `L${court(large)} 0L0 0Z`,
    trait: bord(rangees, large, m.trait / 2, m.bas - m.trait / 2, m),
    formes: rangees.map(forme => ({ ...forme, d: bosse(forme, m.bas, m).replace('L', 'M') + 'Z' })),
  };
}

/**
 * L'endroit ouvert et la matière de sa forme : 'fond' (le noir s'ouvre), 'noir' (au-dessus d'un panneau noir),
 * 'panneau' (celui des Projets). null : la barre arrive encore (le lancement).
 */
export function ouQuoi({ projets, reglages, archives, studio, prise, arrive = () => true }) {
  if (projets) return { lieu: 'projets', matiere: 'panneau' };
  const lieu = reglages ? 'reglages' : archives ? 'archives' : 'onglet';
  if (!arrive(lieu === 'onglet' ? 'fil' : 'barre')) return null;
  // Une prise ouverte est posée sur le fond, d'où qu'elle vienne.
  return { lieu, matiere: reglages || (!prise && (archives || studio)) ? 'noir' : 'fond' };
}

// ---------------------------------------------------------------------------------------------- dans la page
const SVG = 'http://www.w3.org/2000/svg';

/** Dessine la barre `barre` (#window-bar), et la suit. Avant sa première image, la barre garde son fond (fenetre.css). */
export function poserDecoupe({ barre, page = document, vue = globalThis }) {
  if (typeof vue.ResizeObserver !== 'function' || typeof vue.MutationObserver !== 'function') return null;
  const trouver = id => page.getElementById(id),
    roue = trouver('settings-open'),
    dossier = trouver('thread-pill'),
    grille = trouver('library-open'),
    studio = trouver('studio-open'),
    onglets = trouver('bar-tabs'),
    corps = page.body.dataset,
    racine = page.documentElement.dataset;

  // ------------------------------------------------------------------------------------ le dessin
  const fait = (nom, traits = {}, ...enfants) => {
      const element = page.createElementNS(SVG, nom);
      for (const [trait, valeur] of Object.entries(traits)) element.setAttribute(trait, valeur);
      element.append(...enfants);
      return element;
    },
    // Un dégradé d'ivoire, du haut de la forme au bas de la barre.
    degrade = (id, ...marches) =>
      fait(
        'linearGradient',
        { id, gradientUnits: 'userSpaceOnUse', x1: 0, x2: 0, y1: FORME.barre - FORME.haut, y2: FORME.barre },
        ...marches.map(([offset, force]) => fait('stop', { offset, 'stop-opacity': force })),
      ),
    noir = fait('path', { class: 'decoupe-noir' }),
    trait = fait('path', { class: 'decoupe-trait', stroke: 'url(#decoupe-ligne)' }),
    toutes = fait('g'),
    dessin = fait(
      'svg',
      { class: 'decoupe', 'aria-hidden': 'true' },
      fait(
        'defs',
        {},
        degrade('decoupe-voile', [0, 0.1], [0.55, 0.055], [1, 0]),
        degrade('decoupe-ligne', [0, 0.3], [0.6, 0.15], [1, 0.1]),
      ),
      noir,
      toutes,
      trait,
    );
  /** Un attribut n'est touché que s'il change : rien n'est redessiné pour rien. */
  const mettre = (element, nom, valeur) =>
    element.getAttribute(nom) === String(valeur) || element.setAttribute(nom, valeur);

  /** Élément → sa forme : { h, v, vers, a, versA, matiere, de, fin, dessin }. */
  const vues = new Map();
  function tracer() {
    const cadre = barre.getBoundingClientRect();
    if (!cadre.width) return;
    const m = mesures(vue.devicePixelRatio || 1),
      rangee = onglets.querySelector('.onglets-rangee')?.getBoundingClientRect(),
      places = [];
    for (const [element, forme] of vues) {
      if (forme.h > RIEN && element.isConnected) {
        const boite = element.getBoundingClientRect();
        Object.assign(forme, {
          de: boite.left - cadre.left,
          fin: boite.right - cadre.left,
          dansRangee: onglets.contains(element),
        });
      }
      if (forme.h > RIEN && forme.fin > forme.de)
        places.push({
          forme,
          de: forme.de,
          a: forme.fin,
          h: m.monte(forme.h),
          bord:
            forme.dansRangee && element.isConnected && rangee
              ? { de: rangee.left - cadre.left, a: rangee.right - cadre.left }
              : undefined,
        });
      else mettre(forme.dessin, 'display', 'none');
    }
    const fini = traces(places, cadre.width, m);
    mettre(noir, 'd', fini.noir);
    mettre(trait, 'd', fini.trait);
    mettre(trait, 'stroke-width', m.trait);
    const dessinees = new Set();
    for (const { forme, d } of fini.formes) {
      dessinees.add(forme);
      const [fond, panneau] = forme.dessin.children;
      mettre(forme.dessin, 'display', 'inline');
      for (const une of forme.dessin.children) mettre(une, 'd', d);
      mettre(fond, 'opacity', forme.matiere === 'panneau' ? 0 : court(1 - forme.a));
      mettre(panneau, 'opacity', forme.matiere === 'panneau' ? 1 : 0);
    }
    for (const { forme } of places) if (!dessinees.has(forme)) mettre(forme.dessin, 'display', 'none');
    if (!barre.classList.contains('decoupee')) barre.classList.add('decoupee');
  }

  // ------------------------------------------------------------------------------------ où va chaque forme
  let vise = null;
  function suivre() {
    const montre = (racine.montre ?? '').split(' '),
      pret = (racine.pret ?? '').split(' '),
      ou = ouQuoi({
        projets: dossier.getAttribute('aria-expanded') === 'true',
        reglages: corps.reglages !== undefined,
        archives: grille.getAttribute('aria-current') === 'page',
        studio: studio.getAttribute('aria-current') === 'page',
        prise: corps.take !== undefined,
        arrive: morceau => racine.scene === undefined || (pret.includes(morceau) && montre.includes(morceau)),
      }),
      ouvert = ou && { projets: dossier, reglages: roue, archives: grille }[ou.lieu],
      relie = ouvert ?? (ou ? onglets.querySelector('.onglet.ouvert') : null),
      endroits = [roue, dossier, grille, ...onglets.querySelectorAll('.onglet')];
    for (const element of endroits) {
      if (element.hasAttribute('data-relie') !== (element === relie))
        element.toggleAttribute('data-relie', element === relie);
      let forme = vues.get(element);
      if (!forme) {
        const dessinee = fait(
          'g',
          { display: 'none' },
          fait('path', { class: 'decoupe-noir' }),
          fait('path', { class: 'decoupe-panneau' }),
          fait('path', { fill: 'url(#decoupe-voile)' }),
        );
        toutes.append(dessinee);
        vues.set(
          element,
          (forme = { h: 0, v: 0, vers: 0, a: 1, versA: 1, matiere: 'fond', on: false, dessin: dessinee }),
        );
      }
      forme.on = element === relie;
      forme.vers = forme.on ? FORME.haut : element === vise && !element.disabled ? FORME.survol : 0;
      if (forme.on) {
        forme.matiere = ou.matiere;
        forme.versA = ou.matiere === 'fond' ? 1 : 0;
        if (forme.h < 1) forme.a = forme.versA;
      } else if (forme.h < 1) Object.assign(forme, { a: 1, versA: 1, matiere: 'fond' });
    }
    for (const [element, forme] of vues) if (!endroits.includes(element)) partir(element, forme);
  }
  /**
   * Un onglet fermé n'est plus dans la page. Celui qui a pris sa place prend sa forme, où elle en est ; sinon, elle rentre
   * dans le bloc là où elle était.
   */
  function partir(element, forme) {
    const cadre = barre.getBoundingClientRect(),
      milieu = (forme.de + forme.fin) / 2 + cadre.left;
    forme.on = false;
    forme.vers = 0;
    for (const [autre, sienne] of vues) {
      if (autre === element || !autre.isConnected) continue;
      const boite = autre.getBoundingClientRect();
      if (!(milieu > boite.left && milieu < boite.right)) continue;
      if (sienne.h < forme.h)
        Object.assign(sienne, { h: forme.h, v: forme.v, a: forme.a, versA: sienne.on ? sienne.versA : forme.versA });
      forme.h = 0;
    }
    if (forme.h > RIEN) return;
    forme.dessin.remove();
    vues.delete(element);
  }

  // ------------------------------------------------------------------------------------ une image, quand il en faut une
  let prochaine = 0,
    avant = 0,
    change = true;
  const calme = () => vue.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  function image(heure) {
    const dt = Math.min(0.032, avant ? (heure - avant) / 1000 : 0.016);
    prochaine = 0;
    // (Tant que la page s'ouvre, ses onglets se posent : la forme va à sa place sans mouvement.)
    const net = calme() || !(racine.pret ?? '').split(' ').includes('fil');
    if (change) suivre();
    change = false;
    let vivante = false;
    for (const [element, forme] of vues) {
      if (net) poser(forme);
      else if (avancer(forme, dt)) vivante = true;
      if (!element.isConnected && forme.h <= RIEN) partir(element, forme);
    }
    tracer();
    avant = vivante ? heure : 0;
    if (vivante) demander();
  }
  const demander = () => (prochaine ||= vue.requestAnimationFrame(image)),
    dire = () => {
      change = true;
      demander();
    },
    viser = element => {
      if (element === vise) return;
      vise = element;
      dire();
    };

  // ------------------------------------------------------------------------------------ ce qu'elle suit
  const regard = new vue.MutationObserver(dire);
  regard.observe(page.body, { attributes: true, attributeFilter: ['data-reglages', 'data-take'] });
  regard.observe(page.documentElement, {
    attributes: true,
    attributeFilter: ['data-scene', 'data-pret', 'data-montre'],
  });
  regard.observe(dossier, { attributes: true, attributeFilter: ['aria-expanded'] });
  for (const lieu of [grille, studio]) regard.observe(lieu, { attributes: true, attributeFilter: ['aria-current'] });
  // La rangée : un onglet ajouté, fermé, ouvert, tiré.
  let rangee = null;
  const taille = new vue.ResizeObserver(() => (barre.classList.contains('decoupee') ? tracer() : image(0)));
  function regarderRangee() {
    const ici = onglets.querySelector('.onglets-rangee');
    if (ici === rangee) return;
    if (rangee) taille.unobserve(rangee);
    if ((rangee = ici)) taille.observe(rangee);
  }
  new vue.MutationObserver(() => {
    regarderRangee();
    dire();
  }).observe(onglets, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
  onglets.addEventListener('scroll', demander, { capture: true, passive: true });
  barre.addEventListener('pointerover', evenement =>
    viser(evenement.target.closest?.('.barre-lieux > button, .onglet') ?? null),
  );
  barre.addEventListener('pointerleave', () => viser(null));
  // L'échelle de Windows change sans que la fenêtre change de taille : un autre écran.
  (function echelle() {
    vue
      .matchMedia?.(`(resolution: ${vue.devicePixelRatio || 1}dppx)`)
      .addEventListener?.('change', () => (demander(), echelle()), { once: true });
  })();

  barre.prepend(dessin);
  taille.observe(barre);
  regarderRangee();
  return { demander };
}
