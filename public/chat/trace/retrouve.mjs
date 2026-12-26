/**
 * Vos anciennes conversations retrouvées, dans le puits : une pastille chacune, et le passage de celle qu'on a choisie.
 * La pastille déjà choisie, cliquée, ouvre sa conversation.
 */
import { icone, noeud } from '../../composants/noeud.mjs';
import { jourDit } from '../../memoire/mots.mjs';

export const conversationsRetrouvees = {
  faire({ conversations }, { ouvrirConversation }) {
    const texte = noeud('div', { classe: 'prose defile' }),
      rangee = noeud('div', { classe: 'sites conversations', role: 'group', 'aria-label': 'Conversations retrouvées' });
    let ici = -1;
    const choisir = rang => {
      ici = rang;
      for (const [autre, bouton] of [...rangee.children].entries()) {
        bouton.setAttribute('aria-pressed', String(autre === rang));
        if (autre === rang) bouton.dataset.tip = 'Ouvrir la conversation';
        else delete bouton.dataset.tip;
      }
      const { le, extrait } = conversations[rang],
        jour = jourDit(le);
      texte.replaceChildren(...[jour && noeud('p', { classe: 'titre', texte: jour }), extrait && noeud('p', { texte: extrait })].filter(Boolean));
      texte.scrollTop = 0;
    };
    rangee.append(
      ...conversations.map(({ id, titre }, rang) => {
        const nom = noeud('span', { classe: 'coupe', texte: titre }),
          bouton = noeud('button', { type: 'button', onclick: () => (rang === ici ? ouvrirConversation?.(id) : choisir(rang)) }, icone('bulle', 'petite'), nom);
        // Un nom coupé se lit en entier au survol.
        bouton.addEventListener('pointerover', () => {
          if (rang !== ici && nom.scrollWidth > nom.clientWidth + 1) bouton.dataset.tip = titre;
        });
        return bouton;
      }),
    );
    choisir(0);
    return noeud('div', {}, rangee, texte);
  },
};
