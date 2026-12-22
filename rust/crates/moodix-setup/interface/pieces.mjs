/** Les petites pièces des écrans de l'installeur, faites avec les composants de la page de Moodix. */
import { bouton } from '/composants/bouton.mjs';
import { noeud } from '/composants/noeud.mjs';
import { wholeWhenCut } from '/help-tips.mjs';

/** Le titre d'un écran : il prend le clavier en arrivant, pour qu'un lecteur d'écran le dise. */
export const titre = (texte, grand = false) => noeud('h1', { classe: grand ? 'titre grand' : 'titre', texte, tabindex: -1 });
export const phrase = (texte, classe = '') => noeud('p', { classe: ['phrase', classe].filter(Boolean).join(' '), texte });

/** Un texte coupé par « … », entier dans sa bulle. */
export function coupe(texte, classe = '') {
  const element = noeud('span', { classe: `coupe ${classe}`.trim(), texte });
  wholeWhenCut(element);
  return element;
}

/** Une ligne : son nom, ce qu'elle dit dessous (`chemin` : en mono), et ce qui la change. */
export function ligne({ nom, dessous = '', chemin = '', avant = null, eteinte = false }, ...bouts) {
  return noeud(
    'div',
    { classe: eteinte ? 'ligne eteinte' : 'ligne' },
    avant,
    noeud('span', { classe: 'mots' }, noeud('span', { texte: nom }), chemin && coupe(chemin, 'mono'), dessous && coupe(dessous, 'dessous')),
    ...bouts,
  );
}

export const mot = (texte, action, options = {}) => bouton({ mot: texte, sorte: 'doux', action, ...options });
export const signe = nom => noeud('span', { classe: `signe ${nom}`, 'aria-hidden': 'true' });

/** Par-dessus tout, jusqu'à ce qu'on réponde. Rend de quoi le fermer. */
export function carton({ nom, classe = '', echap }, ...enfants) {
  const boite = noeud('div', { classe: `carton ${classe}`.trim(), role: 'dialog', 'aria-modal': 'true', 'aria-label': nom }, ...enfants),
    voile = noeud('div', { classe: 'neuf voile' }, boite),
    avant = document.activeElement,
    dessous = document.getElementById('lieu');
  const fermer = () => {
    voile.remove();
    dessous.inert = false;
    avant?.focus?.({ preventScroll: true });
  };
  voile.onkeydown = evenement => {
    if (evenement.key !== 'Escape') return;
    evenement.preventDefault();
    (echap ?? fermer)();
  };
  dessous.inert = true;
  document.body.append(voile);
  boite.querySelector('button')?.focus({ preventScroll: true });
  return { voile, fermer };
}

export function fermerLesCartons() {
  for (const voile of document.querySelectorAll('.voile')) voile.remove();
  document.getElementById('lieu').inert = false;
}
