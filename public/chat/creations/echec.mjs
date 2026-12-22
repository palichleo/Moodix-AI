/** Une création ratée, dans son cadre : une croix, pourquoi en une phrase, et ce qu'on peut faire. */
import { bouton } from '../../composants/bouton.mjs';
import { noeud } from '../../composants/noeud.mjs';
import { signe } from '../../composants/signe.mjs';

/**
 * `boutons` : ceux de composants/bouton.mjs ; `marque` : son signe (composants/signe.mjs). Rend `{ occuper(oui), redire(phrase) }` :
 * ses boutons grisés le temps d'un essai, et une autre raison à la place.
 */
export function poserLEchec(cadre, phrase, boutons = [], marque = 'rate') {
  const faits = boutons.map(un => bouton(un)),
    dite = noeud('p', { texte: phrase });
  cadre.etat('ratee');
  cadre.gestes.hidden = true;
  cadre.cadre.append(
    noeud(
      'div',
      { classe: 'creation-echec', role: 'status' },
      signe(marque),
      noeud('div', {}, dite, faits.length > 0 && noeud('div', { classe: 'creation-echec-gestes' }, ...faits)),
    ),
  );
  cadre.element.setAttribute('aria-label', `Création ratée. ${phrase}`);
  return {
    occuper(oui) {
      for (const un of faits) un.disabled = oui;
    },
    redire: autre => (dite.textContent = autre),
  };
}
