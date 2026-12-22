/** Les deux gestes de base de l'interface refaite : faire un élément, faire une icône. */

/**
 * Un élément. `traits` : `classe`, `texte`, `data` (un objet), les gestes (`onclick`…), le reste en attributs
 * (`aria-label`, `title`…) ; un attribut à null, undefined ou false n'est pas posé.
 */
export function noeud(balise, traits = {}, ...enfants) {
  const element = document.createElement(balise);
  for (const [nom, valeur] of Object.entries(traits)) {
    if (valeur === null || valeur === undefined || valeur === false) continue;
    if (nom === 'classe') element.className = valeur;
    else if (nom === 'texte') element.textContent = valeur;
    else if (nom === 'data') Object.assign(element.dataset, valeur);
    // (Écrit en attribut, la page le refuse : sa règle de sécurité.)
    else if (nom === 'style') element.style.cssText = valeur;
    else if (nom.startsWith('on')) element[nom] = valeur;
    else element.setAttribute(nom, valeur === true ? '' : String(valeur));
  }
  element.append(...enfants.filter(enfant => enfant !== null && enfant !== undefined && enfant !== false));
  return element;
}

const SVG = 'http://www.w3.org/2000/svg';
/** Une icône de la maquette (index.html, `k-…`) : `icone('roue')`. `taille` : '', 'petite' (14) ou 'grande' (22). */
export function icone(nom, taille = '') {
  const svg = document.createElementNS(SVG, 'svg'),
    dessin = document.createElementNS(SVG, 'use');
  svg.setAttribute('class', taille ? 'icone ' + taille : 'icone');
  svg.setAttribute('aria-hidden', 'true');
  dessin.setAttribute('href', '#k-' + nom);
  svg.append(dessin);
  return svg;
}

/**
 * Indisponible, ou de nouveau disponible : grisé, sa raison dans sa bulle, jamais caché. Il garde le focus du clavier
 * (sa raison se lit), et ses gestes ne font rien : ils demandent `eteint(element)`.
 */
export function eteindre(element, raison = '') {
  if (raison) {
    element.setAttribute('aria-disabled', 'true');
    element.dataset.tip = raison;
  } else {
    element.removeAttribute('aria-disabled');
    if (element.dataset.nom) element.dataset.tip = element.dataset.nom;
    else delete element.dataset.tip;
  }
}
export const eteint = element => element.getAttribute('aria-disabled') === 'true';
