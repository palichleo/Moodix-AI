/**
 * La découpe, sans la page : la géométrie de ses formes et leur ressort (tests/decoupe.mjs). Le même trait relie au bloc
 * l'endroit ouvert de la barre d'Axolithe (decoupe.mjs) et l'onglet ouvert d'une rangée (decoupe-onglets.mjs).
 */

/** En pixels de la page : la barre, la forme ouverte, la vague sous la souris, le pied, l'épaule, le coin du bloc. */
export const FORME = { barre: 40, haut: 34, survol: 5, pied: 14, epaule: 15, coin: 14 };
/** Le ressort : environ 0,3 s. */
const RAIDEUR = 400,
  FREIN = 28;
/** Sous cette hauteur, plus rien ne dépasse du bloc. */
export const RIEN = 0.15;

const borne = (valeur, bas, haut) => Math.max(bas, Math.min(haut, valeur));
export const court = valeur => +valeur.toFixed(3);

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
