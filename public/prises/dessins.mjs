/**
 * Les icônes de la maquette (« k-… », index.html) pour les pièces qui nomment encore leurs dessins à l'ancienne
 * (la tuile d'une prise, la bande du choix).
 */
import { icone } from '../composants/noeud.mjs';

export const DESSINS = {
  image: 'cree', video: 'anime', wave: 'son', cube: 'objet', reel: 'film',
  person: 'perso', place: 'lieu',
  star: 'etoile', like: 'pouce', dislike: 'pouceb',
  grid: 'grille', search: 'cherche', bubble: 'bulle', pile: 'copie', plus: 'plus',
  case: 'coche', 'case-on': 'coche',
  'pl-image': 'cree', 'pl-video': 'play', 'pl-3d': 'objet', 'pl-son': 'son', 'pl-bob': 'film',
  'pl-perso': 'perso', 'pl-lieu': 'lieu',
  download: 'tele', remove: 'corb', trash: 'corb', close: 'x', x: 'x', check: 'coche',
};

export const dessin = nom => icone(DESSINS[nom] ?? nom);
