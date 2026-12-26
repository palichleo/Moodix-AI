/** Les tailles d'écran d'une maquette dans la vue des prises, et sa place dans la carte. */
import { BOX, INSET } from '../take-scene.mjs';

/** Celles que l'outil connaît par leur nom (`axolithe_outils::apercu::Ecran`). */
export const ECRANS = [
  { id: 'telephone', mot: 'Téléphone', largeur: 390, hauteur: 844 },
  { id: 'tablette', mot: 'Tablette', largeur: 820, hauteur: 1180 },
  { id: 'ordinateur', mot: 'Ordinateur', largeur: 1280, hauteur: 800 },
];
const meme = (a, b) => a.largeur === b.largeur && a.hauteur === b.hauteur;
/** Les tailles à proposer à une maquette faite pour `sien` : la sienne d'abord, quand ce n'est pas déjà l'une des trois. */
export const ecransDe = sien => (ECRANS.some(ecran => meme(ecran, sien)) ? ECRANS : [{ id: 'sienne', mot: 'Sa taille', ...sien }, ...ECRANS]);
export const celuiDe = (ecrans, sien) => ecrans.find(ecran => meme(ecran, sien)) ?? ecrans[0];
export const tailleDite = ({ largeur, hauteur }) => `${largeur}\u00a0×\u00a0${hauteur}`;

/** Le haut de la carte, en pixels de l'écran : son nom et Infos y sont, la maquette commence dessous. */
const TETE = 46;
/**
 * Sa place dans la carte, dans la mesure de la scène (`echelle` : take-scene.mjs) : à sa vraie taille quand elle y tient, réduite
 * sinon, jamais agrandie ; sous le nom de la maquette, qu'elle ne couvre donc jamais. `part` : ce qu'il en reste à l'écran.
 */
export function boiteDeMaquette({ largeur, hauteur }, echelle = 1) {
  const haut = Math.max(INSET, TETE / echelle),
    salle = { width: BOX.width - 2 * INSET, height: BOX.height - haut - INSET },
    part = Math.min(1, (salle.width * echelle) / largeur, (salle.height * echelle) / hauteur),
    width = (largeur * part) / echelle,
    height = (hauteur * part) / echelle;
  return { x: (BOX.width - width) / 2, y: haut + (salle.height - height) / 2, width, height, part };
}
