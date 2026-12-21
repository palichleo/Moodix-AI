/**
 * Le message entre Moodix AI et un sous-agent (maquette MdSousAgentMsg, 21/12) : un trait gris de 2 px à gauche, puis
 * « EXPÉDITEUR → DESTINATAIRE » en petites capitales (le signe de chacun devant son nom : l'anneau de Moodix, le logo
 * d'un sous-agent), et le texte dessous. Une seule pièce pour les deux sens : un sous-agent qui écrit en route à la
 * conversation principale (« NOM → MOODIX »), et la consigne que Moodix AI lui a donnée, en tête de sa vue
 * (« MOODIX → NOM »). Un nom trop long est coupé, entier dans sa bulle ; un texte long défile dans son cadre.
 */
import { wholeWhenCut } from './help-tips.mjs';

/** Moodix AI, tel que le message le nomme. */
export const MOODIX = { nom: 'Moodix', moodix: true };

/** Ce que le lecteur d'écran dit du message : « PERFORMANCES DE LA GRILLE à MOODIX ». */
export const messageDit = (de, vers) =>
  `${String(de?.nom ?? '').toUpperCase()} à ${String(vers?.nom ?? '').toUpperCase()}`;

/**
 * Le message. `de` et `vers` : `{nom, moodix}` (MOODIX, ou un sous-agent par son nom) ; `icon(nom)` : un symbole de
 * index.html ; `rendre(cible, texte)` : le texte mis en forme comme une réponse (Markdown), sinon tel quel.
 */
export function messageDAgent({ node, icon = () => node('span'), de, vers, texte, rendre = null }) {
  const element = node('div', 'message-agent');
  element.setAttribute('role', 'note');
  element.setAttribute('aria-label', messageDit(de, vers));
  const qui = participant => {
    const bloc = node('span', 'message-agent-qui');
    let signe;
    if (participant?.moodix) signe = node('span', 'message-agent-moodix');
    else {
      signe = node('span', 'message-agent-logo');
      signe.append(icon('sous-agent'));
    }
    signe.setAttribute('aria-hidden', 'true');
    const nom = node('span', 'message-agent-nom', String(participant?.nom ?? ''));
    // Coupé : entier dans sa bulle (help-tips.mjs), seulement alors.
    wholeWhenCut(nom);
    bloc.append(signe, nom);
    return bloc;
  };
  const fleche = node('span', 'message-agent-fleche');
  fleche.setAttribute('aria-hidden', 'true');
  fleche.append(icon('vers'));
  const tete = node('div', 'message-agent-tete');
  tete.append(qui(de), fleche, qui(vers));
  const corps = node('div', 'message-agent-texte');
  if (rendre) rendre(corps, String(texte ?? ''));
  else corps.textContent = String(texte ?? '');
  element.append(tete, corps);
  return element;
}
