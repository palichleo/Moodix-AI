/** Un mot dit dans la vue des prises : elle couvre la page, donc son avis aussi (fenetre/annonce.css). Il s'en va seul. */
import { noeud } from '../composants/noeud.mjs';

const DUREE = 6000;

/** `hote` : la fenêtre de la vue. Rend `{ dire(texte), fermer() }`. */
export function avisDansLaVue({ hote, plusTard = globalThis.setTimeout, annuler = globalThis.clearTimeout }) {
  const element = noeud('div', { classe: 'neuf avis prise-avis', role: 'status', hidden: true });
  let fin = 0;
  hote.append(element);
  function fermer() {
    annuler(fin);
    element.hidden = true;
    element.replaceChildren();
  }
  return {
    fermer,
    dire(texte) {
      fermer();
      element.append(noeud('span', { texte }));
      element.hidden = false;
      fin = plusTard(fermer, DUREE);
    },
  };
}
