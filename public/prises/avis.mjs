/** Un mot dit dans la vue des prises : elle couvre la page, donc son avis aussi (fenetre/annonce.css). Il s'en va seul. */
const DUREE = 6000;

/** `element` : `#media-dit` ; un lecteur d'écran l'annonce. Rend `{ dire(texte), fermer() }`. */
export function avisDansLaVue({ element, plusTard = globalThis.setTimeout, annuler = globalThis.clearTimeout }) {
  let fin = 0;
  function fermer() {
    annuler(fin);
    element.hidden = true;
    element.textContent = '';
  }
  return {
    fermer,
    dire(texte) {
      fermer();
      element.textContent = texte;
      element.hidden = false;
      fin = plusTard(fermer, DUREE);
      // (Dans un essai, elle ne retient pas le programme.)
      fin?.unref?.();
    },
  };
}
