/**
 * L'interrupteur (interrupteur.css) : `interrupteur({ nom: 'Grain', mis: true, change: oui => … })`. `nom` est celui de sa
 * ligne, lu à voix haute. Il change tout de suite ; `change` peut rendre une promesse : refusée, il revient.
 */
import { eteindre, eteint, noeud } from './noeud.mjs';

export function interrupteur({ nom, mis = false, change, eteint: raison = '' }) {
  if (!nom) throw new Error('Un interrupteur a toujours un nom.');
  const element = noeud('button', { classe: 'neuf interrupteur', type: 'button', role: 'switch', 'aria-label': nom, 'aria-checked': String(Boolean(mis)) });
  element.mettre = oui => element.setAttribute('aria-checked', String(Boolean(oui)));
  element.onclick = async () => {
    if (eteint(element)) return;
    const oui = element.getAttribute('aria-checked') !== 'true';
    element.mettre(oui);
    try {
      await change?.(oui);
    } catch (erreur) {
      element.mettre(!oui);
      throw erreur;
    }
  };
  if (raison) eteindre(element, raison);
  return element;
}
