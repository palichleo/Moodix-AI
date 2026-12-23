/**
 * Le panneau : ce qui s'ouvre par-dessus, contre le bouton qui l'ouvre (panneau.css). Jamais coupé : il est au-dessus de
 * tout, du côté qui a la place, dans la fenêtre.
 *
 *   const p = panneau({ nom: 'Réglages du modèle', titre: 'LTX 2.5', parties: [bloc, autreBloc] });
 *   bouton.onclick = () => basculer(p, bouton);
 *
 * Échap ou un clic à côté le ferme, et le clavier revient au bouton. Un seul ouvert à la fois ; un panneau ou un menu
 * ouvert depuis l'intérieur garde le premier ouvert.
 */
import { boutonIcone } from './bouton.mjs';
import { noeud } from './noeud.mjs';
import { closePopup, openPopup } from '../glass-menu.mjs';

export function panneau({ nom, titre = '', parties = [], classe = '', role = 'dialog' }) {
  if (!nom && !titre) throw new Error('Un panneau a toujours un nom.');
  const element = noeud('div', { classe: ['neuf panneau', classe].filter(Boolean).join(' '), popover: 'auto', role, 'aria-label': nom || titre });
  if (titre)
    element.append(
      noeud('div', { classe: 'panneau-tete' }, noeud('span', { classe: 'coupe', texte: titre }), boutonIcone({ icone: 'x', nom: 'Fermer', action: () => fermer(element) })),
    );
  // Échap est pris ici : lui seul se ferme, pas la fenêtre ni le lieu autour.
  element.addEventListener('keydown', evenement => {
    if (evenement.key !== 'Escape' || evenement.defaultPrevented) return;
    evenement.preventDefault();
    evenement.stopPropagation();
    fermer(element);
  });
  element.append(...parties.map(partie => noeud('div', { classe: 'panneau-partie' }, partie)));
  return element;
}

// Un clic sur le bouton d'un panneau ouvert le ferme (un clic à côté du panneau), puis arrive au bouton : sans cela, il
// se rouvrait aussitôt. Fermé par la page (`fermer`), il peut se rouvrir tout de suite.
const fermes = new WeakMap(),
  parLaPage = new WeakSet();
export const vientDeFermer = ancre => performance.now() - (fermes.get(ancre) ?? -Infinity) < 150;
export const ouvertIci = element => element.isConnected && element.matches(':popover-open');

/**
 * Ouvre `element` contre `ancre`. `aligne` : 'start', 'center' ou 'end', `decale` de tant de pixels vers la droite.
 * `ferme` : appelé quand il se ferme.
 */
export function ouvrir(element, ancre, { aligne = 'start', ecart = 6, decale = 0, prefere = 'below', ferme = null } = {}) {
  if (ouvertIci(element)) return;
  // Posé à côté de son bouton : dans la même fenêtre, et avec les arrondis de l'endroit (la conversation).
  if (!element.isConnected) ancre.after(element);
  element.addEventListener('beforetoggle', function suivi(evenement) {
    if (evenement.newState !== 'closed') return;
    element.removeEventListener('beforetoggle', suivi);
    if (!parLaPage.delete(element)) fermes.set(ancre, performance.now());
    ancre.setAttribute('aria-expanded', 'false');
    // Une fois vraiment fermé : le clavier est alors revenu d'où il venait.
    if (ferme) queueMicrotask(ferme);
  });
  ancre.setAttribute('aria-expanded', 'true');
  // Le navigateur rend le clavier à qui l'avait : au bouton, même ouvert sans la souris.
  ancre.focus?.({ preventScroll: true });
  element.pose = { align: aligne, gap: ecart, shift: decale, prefer: prefere };
  openPopup(element, ancre, element.pose);
}
/** Ce qu'il contient a changé de taille : de nouveau contre son bouton. */
export const replacer = (element, ancre) => ouvertIci(element) && openPopup(element, ancre, element.pose);
export function fermer(element) {
  if (!ouvertIci(element)) return;
  parLaPage.add(element);
  closePopup(element);
}
export function basculer(element, ancre, options) {
  if (ouvertIci(element)) fermer(element);
  else if (!vientDeFermer(ancre)) ouvrir(element, ancre, options);
}
