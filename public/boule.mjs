/**
 * (21/12, les onglets en haut, étape 4) Moodix AI, la boule : sa place sur la page et celle de sa fenêtre. Rien que des
 * nombres : la page (app.js, conversation-corner.mjs) les pose.
 *
 * La boule (54 px) est en bas à droite au départ, à 20 px des bords ; on la prend et on la pose où l'on veut : un
 * glisser ne compte qu'au-delà de 4 px (en deçà, c'est un clic). Elle ne sort jamais de la page : 8 px des bords au
 * moins, même quand la fenêtre rétrécit. Sa place est gardée au redémarrage (décision 7), en distance aux bords
 * droit et bas, pour rester en bas à droite quand la fenêtre change de taille.
 *
 * Sa fenêtre (384 × 470) s'ouvre au-dessus d'elle, alignée sur son bord droit, à 10 px ; si elle ne tient pas
 * au-dessus, en dessous ; si elle ne tient pas à gauche, alignée sur le bord gauche de la boule ; toujours à 8 px des
 * bords au moins.
 */
export const BOULE = 54;
export const ECART = 20;
export const BORD = 8;
export const SEUIL = 4;
export const PAS = 10;
export const FENETRE = { largeur: 384, hauteur: 470 };
export const ESPACE = 10;
export const CLE_BOULE = 'moodix.boule';

const borne = (valeur, bas, haut) => Math.max(bas, Math.min(haut, valeur));

/** La place de la boule (son coin haut gauche) dans `page` ({ largeur, hauteur, haut }), `garde` : ses distances aux bords. */
export function placeDeLaBoule(page, garde = null) {
  const droite = Number.isFinite(garde?.droite) ? garde.droite : ECART,
    bas = Number.isFinite(garde?.bas) ? garde.bas : ECART,
    haut = page.haut ?? 0;
  return {
    x: borne(page.largeur - BOULE - droite, BORD, Math.max(BORD, page.largeur - BOULE - BORD)),
    y: borne(page.hauteur - BOULE - bas, haut + BORD, Math.max(haut + BORD, page.hauteur - BOULE - BORD)),
  };
}

/** Ce qui est gardé d'une place : ses distances aux bords droit et bas. */
export function gardeDe(place, page) {
  return { droite: Math.round(page.largeur - BOULE - place.x), bas: Math.round(page.hauteur - BOULE - place.y) };
}

/** Un glisser de (dx, dy) depuis `depart` : la nouvelle place, gardée dans la page ; null tant qu'il ne dépasse pas 4 px. */
export function glisser(depart, dx, dy, page, compte = false) {
  if (!compte && Math.hypot(dx, dy) <= SEUIL) return null;
  return contenir({ x: depart.x + dx, y: depart.y + dy }, page);
}

/** Une place tenue dans la page, à 8 px de ses bords. */
export function contenir(place, page) {
  const haut = page.haut ?? 0;
  return {
    x: borne(place.x, BORD, Math.max(BORD, page.largeur - BOULE - BORD)),
    y: borne(place.y, haut + BORD, Math.max(haut + BORD, page.hauteur - BOULE - BORD)),
  };
}

/** Une flèche du clavier : 10 px dans son sens. */
export function auClavier(place, touche, page) {
  const pas = { ArrowLeft: [-PAS, 0], ArrowRight: [PAS, 0], ArrowUp: [0, -PAS], ArrowDown: [0, PAS] }[touche];
  return pas ? contenir({ x: place.x + pas[0], y: place.y + pas[1] }, page) : null;
}

/** La place de la fenêtre de la boule (son coin haut gauche, sa taille), d'après la boule en `place`. */
export function placeDeLaFenetre(place, page, taille = FENETRE) {
  const haut = page.haut ?? 0,
    largeur = Math.min(taille.largeur, page.largeur - 2 * BORD),
    hauteur = Math.min(taille.hauteur, page.hauteur - haut - 2 * BORD),
    dessus = place.y - ESPACE - hauteur,
    dessous = place.y + BOULE + ESPACE,
    y = dessus >= haut + BORD ? dessus : dessous + hauteur <= page.hauteur - BORD ? dessous : Math.max(haut + BORD, dessus),
    aDroite = place.x + BOULE - largeur,
    x = aDroite >= BORD ? aDroite : place.x;
  return {
    x: borne(x, BORD, Math.max(BORD, page.largeur - largeur - BORD)),
    y: borne(y, haut + BORD, Math.max(haut + BORD, page.hauteur - hauteur - BORD)),
    largeur,
    hauteur,
    cote: y === dessus ? 'dessus' : 'dessous',
  };
}
