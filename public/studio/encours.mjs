/**
 * Une création qui se fait, dans le Studio : le métal et son pourcentage (vivant/avancee.mjs) dans une couche à elle, qui
 * change de cadre sans repartir de zéro quand la page se redessine. La même sur la scène, dans les Prises et sur un plan.
 *
 *   const vue = creationEnCours({ depart: '/debut.png', petit: true });
 *   vue.poser(cadre);                                       // `cadre` : un élément positionné
 *   vue.dire({ fraction: 0.43, mot: 'Chargement', apercu });
 *   vue.arreter();
 */
import { noeud } from '../composants/noeud.mjs';
import { avancee } from '../vivant/avancee.mjs';

export function creationEnCours({ depart = '', petit = false } = {}) {
  // Sans page qui dessine : rien à montrer.
  if (typeof globalThis.matchMedia !== 'function') return { poser() {}, dire() {}, arreter() {} };
  const image = noeud('img', { alt: '', draggable: 'false', src: depart || null }),
    couche = noeud('div', { classe: 'neuf studio-en-cours', 'aria-live': 'off' }, image),
    suite = avancee(couche, { image, petit });
  image.hidden = !depart;
  return {
    poser(cadre) {
      if (couche.parentNode !== cadre) cadre.append(couche);
    },
    dire: ({ fraction = null, mot = '', apercu = '' }) => suite.dire({ fraction, mot, apercu: apercu ?? '' }),
    arreter() {
      suite.arreter();
      couche.remove();
    },
  };
}

/**
 * L'image dont une création part, montrée tant que le moteur n'en a pas : son image de début, sinon la première qu'on lui
 * donne ; null quand elle ne part que des mots. `donnees` : [{ role, preview }].
 */
export function imageDeDepart(donnees) {
  const vues = (Array.isArray(donnees) ? donnees : []).filter(une => une?.preview);
  return (vues.find(une => une.role === 'start_image') ?? vues[0])?.preview ?? null;
}
