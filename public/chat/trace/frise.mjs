/**
 * La frise d'une réponse : un trait par étape, large comme son temps. Gris : il pense ; blanc : il agit ; ivoire plein : il
 * crée ; pointillé : il vous attend ; coupé : raté. Celui qui se fait est vivant et s'allonge, un trait pâle dit qu'il
 * reste à venir. La bulle d'un trait dit son étape.
 * `--etapes` dit combien de places il leur faut, un raté en prenant trois (son trou se voit toujours) : la feuille y
 * accorde l'écart et la largeur d'un trait, sans rien mesurer.
 */
import { noeud } from '../../composants/noeud.mjs';
import { vif } from '../../vivant/vif.mjs';
import { bulle, traitDe } from './etapes.mjs';

/** Un souvenir retenu ne prend pas de temps à la réponse ; son trait se voit quand même. */
const RETENU = 300;

export function frise() {
  const element = noeud('span', { classe: 'frise' });

  function poser(rang, sorte, large, dite = '') {
    let trait = element.children[rang];
    if (trait?.dataset.trait !== sorte) {
      const neuf = sorte === 'vif' ? vif('filet') : noeud('span');
      neuf.dataset.trait = sorte;
      if (trait) trait.replaceWith(neuf);
      else element.append(neuf);
      trait = neuf;
    }
    const part = String(Math.max(Math.round(large), 50));
    if (trait.style.flexGrow !== part) trait.style.flexGrow = part;
    if (dite && trait.dataset.tip !== dite) trait.dataset.tip = dite;
  }

  return {
    element,
    /**
     * `etapes` : les étapes regroupées, celle qui se fait en dernier (`vivante`) ; `vivant` : la réponse se fait encore, il
     * reste à venir (un quart de ce qui est fait, deux secondes au moins).
     */
    dire(etapes, vivant) {
      const sortes = etapes.map(etape => (etape.vivante && etape.genre !== 'attend' ? 'vif' : traitDe(etape)));
      etapes.forEach((etape, rang) => poser(rang, sortes[rang], etape.genre === 'retient' ? RETENU : (etape.ms ?? 0), bulle(etape)));
      if (vivant) poser(etapes.length, 'reste', Math.max(2000, etapes.reduce((somme, etape) => somme + (etape.ms ?? 0), 0) / 4));
      const voulus = etapes.length + (vivant ? 1 : 0),
        rates = sortes.filter(sorte => sorte === 'rate').length;
      while (element.children.length > voulus) element.lastElementChild.remove();
      element.style?.setProperty?.('--etapes', String(Math.max(1, voulus + 2 * rates)));
    },
  };
}
