/**
 * Une référence envoyée, ou jointe, s'agrandit d'un clic : l'image entière par-dessus la page, sa ligne dessous. Un clic
 * n'importe où, ✕ ou Échap la ferme ; le clavier revient sur la vignette. Son dessin : fil.css, « .agrandie ».
 */
import { boutonIcone } from '../composants/bouton.mjs';
import { noeud } from '../composants/noeud.mjs';

/** La vignette, en bouton : `image` à montrer, `ref` (« #ref1 ») et `nom` à dire ; `original` : son adresse entière. */
export function vignette(image, { ref = '', nom = '', original = image.src } = {}) {
  const dite = [ref, nom].filter(Boolean).join(' · ');
  const element = noeud(
    'button',
    { classe: 'voir', type: 'button', 'aria-label': `Agrandir ${dite || 'l’image'}` },
    image,
  );
  element.onclick = () => agrandir(original, dite, element);
  return element;
}

export function agrandir(source, dite, retour) {
  const image = noeud('img', { src: source, alt: dite }),
    ligne = noeud('p', { texte: dite }),
    fermer = boutonIcone({ icone: 'x', nom: 'Fermer' }),
    fenetre = noeud('dialog', { classe: 'neuf agrandie', 'aria-label': dite || 'Image' }, fermer, image, ligne);
  // Ses pixels : sa taille à l'écran (trois fois au plus, fil.css) et le bout de sa ligne.
  image.onload = () => {
    image.style.setProperty('--l', image.naturalWidth);
    image.style.setProperty('--h', image.naturalHeight);
    ligne.textContent = [dite, `${image.naturalWidth} × ${image.naturalHeight}`].filter(Boolean).join(' · ');
  };
  image.onerror = () => {
    image.remove();
    ligne.textContent = [dite, 'Image introuvable'].filter(Boolean).join(' · ');
  };
  // Partout, ✕ compris.
  fenetre.onclick = () => fenetre.close();
  fenetre.addEventListener('close', () => {
    fenetre.remove();
    retour?.focus?.();
  });
  // Le clavier va à la fenêtre, pas à ✕ : ouverte par Entrée, la bulle de ✕ prenait le premier Échap.
  fenetre.tabIndex = -1;
  document.body.append(fenetre);
  fenetre.showModal();
  fenetre.focus();
}
