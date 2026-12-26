/** Les petites pièces des écrans de l'installateur, faites avec les composants de la page d'Axolithe. */
import { bouton } from '/composants/bouton.mjs';
import { icone, noeud } from '/composants/noeud.mjs';

export const oui = (texte, action, options = {}) => bouton({ mot: texte, sorte: 'oui', action, ...options });
export const noir = (texte, action, options = {}) => bouton({ mot: texte, action, ...options });
export const doux = (texte, action, options = {}) => bouton({ mot: texte, sorte: 'doux', action, ...options });
/** « Localiser », « Modifier » : le même mot plusieurs fois à l'écran ; `quoi` le dit en entier à voix haute. */
export function nomme(element, quoi) {
  element.setAttribute('aria-label', `${element.textContent} : ${quoi}`);
  return element;
}

/** Une phrase qui s'explique : un fin pointillé dessous, et sa bulle, à la souris comme au clavier. */
export const explique = (texte, bulle) => noeud('span', { classe: 'explique', texte, tabindex: 0, data: { tip: bulle } });
/** Un texte coupé par « … », entier dans sa bulle (bulles.mjs). */
export const coupe = (texte, classe = '') => noeud('span', { classe: `coupe ${classe}`.trim(), texte });
export const chemin = texte => coupe(texte, 'mono');

/** Un bloc de rangs. */
export const rangs = (...enfants) => noeud('div', { classe: 'rangs' }, ...enfants);
/** Un rang : son nom, ce qu'il dit dessous (un texte ou un élément), et ce qui le change. */
export function rang({ nom, dessous = '', classe = '' }, ...bouts) {
  return noeud('div', { classe: `rang ${classe}`.trim() }, mots(nom, dessous), ...bouts);
}
export const mots = (nom, dessous = '', traits = {}) =>
  noeud(traits.onclick ? 'button' : 'div', { classe: 'mots', ...traits }, noeud('b', { classe: 'coupe', texte: nom }), typeof dessous === 'string' ? dessous && coupe(dessous) : dessous);

/** Une ligne centrée, en petit. */
export const ligne = (...enfants) => noeud('p', { classe: 'ligne' }, ...enfants);
export const note = (texte, vive = false) => noeud('p', { classe: vive ? 'note vive' : 'note', texte });
/** Ce qui se fait ailleurs, le temps d'une réponse. */
export const attente = () => noeud('i', { classe: 'attente', 'aria-hidden': 'true' });
/** Un petit carré : choisi, ou pas encore. */
export const carre = (plein = false) => noeud('i', { classe: plein ? 'carre plein' : 'carre', 'aria-hidden': 'true' });
export { icone, noeud };
