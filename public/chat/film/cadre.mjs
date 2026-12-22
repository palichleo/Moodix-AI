/**
 * Le cadre d'un plan : vide tant qu'il est à créer, sous le métal pendant qu'il se crée, son image ensuite ; un clic ouvre
 * alors sa prise. Du début à la fin, le même élément.
 */
import { noeud } from '../../composants/noeud.mjs';
import { signe } from '../../composants/signe.mjs';
import { avancee } from '../../vivant/avancee.mjs';

/** Le flou de l'image au départ, à la taille de ce petit cadre, en pixels. */
const FLOU = 8;

/** `ouvrir()` : sa prise, en grand. */
export function cadreDePlan({ ouvrir }) {
  const image = noeud('img', { alt: '', decoding: 'async', hidden: true }),
    voir = noeud('button', { classe: 'film-voir', type: 'button', disabled: true, 'aria-label': 'Voir en grand', onclick: () => ouvrir() }, image),
    element = noeud('span', { classe: 'film-cadre' }, voir);
  let metal = null,
    rate = null;

  function montrer(adresse) {
    image.hidden = !adresse;
    if (!adresse) image.removeAttribute('src');
    else if (image.getAttribute('src') !== adresse) image.src = adresse;
  }
  /** Rien à ouvrir pour l'instant ; `echec` : il porte son signe. */
  function fermer(echec = false) {
    voir.disabled = true;
    voir.setAttribute('aria-label', 'Voir en grand');
    if (echec === Boolean(rate)) return;
    rate?.remove();
    rate = echec ? signe('rate') : null;
    if (rate) element.append(rate);
  }
  return {
    element,
    /** À créer ; `avant` : l'image de la prise qu'il remplacera, voilée ; `echec` : il a raté. */
    vide({ avant = '', echec = false } = {}) {
      metal?.arreter();
      metal = null;
      fermer(echec);
      montrer(avant);
    },
    /** Il se crée : le métal le couvre, et `dire(ou)` dit où il en est (vivant/avancee.mjs). */
    creer() {
      if (metal) return;
      fermer();
      montrer('');
      metal = avancee(element, { image, petit: true, flou: FLOU });
    },
    dire: ou => metal?.dire(ou),
    /** Sa prise est là : `adresse`, son image. Sous le métal, elle passe dessous, et il s'ouvre ; rend la main ensuite. */
    async faire(adresse, nom) {
      const ouvert = metal;
      if (ouvert) {
        await ouvert.finir(adresse);
        if (metal !== ouvert) return;
        metal = null;
      }
      fermer();
      if (adresse || !ouvert) montrer(adresse);
      voir.disabled = false;
      voir.setAttribute('aria-label', `Voir en grand : ${nom}`);
    },
  };
}
