/**
 * Les signes (signe.css) : ce qu'une ligne, un onglet, un plan ou un projet dit de son état. « En cours » est vivant.
 *   signe('en-cours') · 'a-vous' · 'a-venir' · 'fait' · 'non-vu' · 'rate' · 'arrete' · 'refuse'
 */
import { noeud } from './noeud.mjs';
import { vif } from '../vivant/vif.mjs';

const NOMS = {
  'en-cours': 'En cours',
  'a-vous': 'À vous',
  'a-venir': 'À venir',
  fait: 'Fait',
  'non-vu': 'Fini, pas vu',
  rate: 'Raté',
  arrete: 'Arrêté',
  refuse: 'Refusé',
};
export function signe(etat) {
  if (!NOMS[etat]) throw new Error(`Signe inconnu : ${etat}`);
  if (etat === 'en-cours') {
    const toile = vif('goutte');
    toile.removeAttribute('aria-hidden');
    toile.setAttribute('role', 'img');
    toile.setAttribute('aria-label', NOMS[etat]);
    return toile;
  }
  return noeud('span', { classe: 'neuf signe ' + etat, role: 'img', 'aria-label': NOMS[etat] });
}
