/**
 * Axolithe ailleurs que dans le Chat : la place de la boule et celle de son petit chat. Rien que des nombres, la page
 * les pose (petit.mjs). On tire l'une ou l'autre ; l'autre suit et se range où il y a la place. Rien ne sort de la page.
 * Une place se garde en distance aux bords droit et bas : elle y reste quand la fenêtre change de taille.
 *
 * `page` : { largeur, hauteur, haut } (le bas de la barre de la fenêtre) ; une place : son coin haut gauche, { x, y }.
 */
export const BOULE = 58;
/** Au départ : des bords de la page, et de plus en bas quand une bande tient son pied. */
export const COIN = 20;
export const BANDE = 56;
/** Jamais plus près d'un bord. */
export const BORD = 8;
/** Entre la boule et son petit chat. */
export const ESPACE = 16;
export const PETIT = { largeur: 404, hauteur: 560 };
/** Poussé par une bande dans une page basse, il se serre jusque-là plutôt que de sauter à côté de la boule. */
export const SERRE = 440;
/** Un glisser ne compte qu'au-delà ; en deçà, c'est un clic. */
export const SEUIL = 4;
/** Une flèche du clavier. */
export const PAS = 10;
export const CLE = 'axolithe.boule';

const borne = (valeur, bas, haut) => Math.max(bas, Math.min(Math.max(bas, haut), valeur)),
  LA_BOULE = { largeur: BOULE, hauteur: BOULE };

/** Une place tenue dans la page, à 8 px de ses bords. */
export const tenir = (place, taille, page) => ({
  x: borne(place.x, BORD, page.largeur - taille.largeur - BORD),
  y: borne(place.y, (page.haut ?? 0) + BORD, page.hauteur - taille.hauteur - BORD),
});
/** Ce qui se garde d'une place, et la place qu'elle redonne. */
export const gardeDe = (place, taille, page) => ({
  droite: Math.round(page.largeur - taille.largeur - place.x),
  bas: Math.round(page.hauteur - taille.hauteur - place.y),
});
export const placeGardee = (garde, taille, page) =>
  tenir({ x: page.largeur - taille.largeur - garde.droite, y: page.hauteur - taille.hauteur - garde.bas }, taille, page);

/** La boule : où on l'a posée, sinon au coin, en bas à droite, au-dessus de la bande du bas (`bande`). */
export const placeDeLaBoule = (page, garde = null, bande = false) =>
  placeGardee(Number.isFinite(garde?.droite) && Number.isFinite(garde?.bas) ? garde : { droite: COIN, bas: COIN + (bande ? BANDE : 0) }, LA_BOULE, page);
export const gardeDeLaBoule = (place, page) => gardeDe(place, LA_BOULE, page);

/** Le petit chat, plus petit quand la page n'a pas sa place. */
export const tailleDuPetit = page => ({
  largeur: Math.min(PETIT.largeur, page.largeur - 2 * BORD),
  hauteur: Math.min(PETIT.hauteur, page.hauteur - (page.haut ?? 0) - 2 * BORD),
});

/** Sa taille au-dessus d'une boule qu'une bande a fait monter. */
export function serre(boule, taille, page) {
  const place = boule.y - ESPACE - (page.haut ?? 0) - BORD;
  return place < taille.hauteur && place >= SERRE ? { ...taille, hauteur: place } : taille;
}

/** Le petit chat d'après la boule : au-dessus d'elle, sinon dessous, sinon à côté ; aligné sur son bord. */
export function petitDepuis(boule, taille, page) {
  const aDroite = boule.x + BOULE / 2 >= page.largeur / 2,
    x = aDroite ? boule.x + BOULE - taille.largeur : boule.x,
    dessus = boule.y - ESPACE - taille.hauteur,
    dessous = boule.y + BOULE + ESPACE;
  if (dessus >= (page.haut ?? 0) + BORD) return tenir({ x, y: dessus }, taille, page);
  if (dessous + taille.hauteur <= page.hauteur - BORD) return tenir({ x, y: dessous }, taille, page);
  return tenir({ x: aDroite ? boule.x - ESPACE - taille.largeur : boule.x + BOULE + ESPACE, y: boule.y + BOULE - taille.hauteur }, taille, page);
}
/** La boule d'après le petit chat : sous lui, sinon à côté, sinon au-dessus. */
export function bouleDepuis(petit, taille, page) {
  const aDroite = petit.x + taille.largeur / 2 >= page.largeur / 2,
    x = aDroite ? petit.x + taille.largeur - BOULE : petit.x,
    bas = petit.y + taille.hauteur;
  if (bas + ESPACE + BOULE <= page.hauteur - BORD) return { x, y: bas + ESPACE };
  const gauche = petit.x - ESPACE - BOULE,
    droite = petit.x + taille.largeur + ESPACE,
    cotes = [gauche, droite].filter(cote => cote >= BORD && cote + BOULE <= page.largeur - BORD),
    cote = aDroite ? cotes.at(-1) : cotes[0];
  return tenir(cote === undefined ? { x, y: petit.y - ESPACE - BOULE } : { x: cote, y: bas - BOULE }, LA_BOULE, page);
}

/** Une flèche du clavier sur la boule : 10 px dans son sens ; null pour une autre touche. */
export function auClavier(boule, touche, page) {
  const pas = { ArrowLeft: [-PAS, 0], ArrowRight: [PAS, 0], ArrowUp: [0, -PAS], ArrowDown: [0, PAS] }[touche];
  return pas ? tenir({ x: boule.x + pas[0], y: boule.y + pas[1] }, LA_BOULE, page) : null;
}
export const tenirLaBoule = (place, page) => tenir(place, LA_BOULE, page);
