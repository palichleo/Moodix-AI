/**
 * Un nom qui s'écrit à sa place : un onglet, une conversation, un projet. Entrée ou un clic ailleurs le garde, Échap le
 * laisse comme il était. `garde(nom)` n'est appelé que pour un nom neuf ; `fini(clavier)` toujours, une fois
 * (`clavier` : terminé d'une touche, le focus doit revenir).
 */
import { champ } from '../composants/champ.mjs';

export function surPlace({ nom, valeur = '', invite = '', max = 80, garde, fini }) {
  const bloc = champ({ valeur, petit: true, traits: { 'aria-label': nom, placeholder: invite || null, maxlength: max } }),
    { saisie } = bloc;
  let clos = false;
  const finir = async (garder, clavier) => {
    if (clos) return;
    clos = true;
    const texte = saisie.value.trim().replace(/\s+/g, ' ');
    if (garder && texte && texte !== valeur) await garde(texte);
    fini?.(clavier);
  };
  saisie.onblur = () => void finir(true, false);
  saisie.onkeydown = evenement => {
    if (evenement.isComposing || !['Enter', 'Escape'].includes(evenement.key)) return;
    evenement.preventDefault();
    evenement.stopPropagation();
    void finir(evenement.key === 'Enter', true);
  };
  /** À appeler une fois posé dans la page. */
  bloc.commencer = () => {
    saisie.focus();
    saisie.select();
  };
  bloc.finir = () => finir(true, true);
  return bloc;
}
