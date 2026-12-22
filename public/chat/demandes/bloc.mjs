/**
 * Ce que Moodix demande, au bout du fil : son signe, ce qu'il veut faire et sur quoi, une phrase courte, ses boutons. Le
 * même dessin pour une autorisation, des remarques à relire, un choix entre deux prises, un message qui n'a pas pu partir.
 */
import { bouton } from '../../composants/bouton.mjs';
import { icone, noeud } from '../../composants/noeud.mjs';
import { signe } from '../../composants/signe.mjs';

/** Au-delà, les lignes suivantes se découvrent d'un clic. Ce qui n'est pas montré est toujours dit. */
const LIGNES = 3;

/**
 * `nom` : toute la demande en une phrase, lue à voix haute. `verbe` et `lignes` : ce qu'il veut faire, sur quoi (`mono` :
 * tel quel, en police fixe) ; ou `titre`, une phrase seule. `phrase` : en gris, dessous. `corps` : ce qu'elle montre
 * encore. `boutons` : ceux de composants/bouton.mjs, dans l'ordre. `marque` : une icône à la place du signe `etat`.
 * `seule` : rien de Moodix au-dessus d'elle.
 */
export function blocDeDemande({ nom, verbe = '', lignes = [], mono = false, titre = '', phrase = '', corps = null, boutons = [], etat = 'a-vous', marque = '', seule = false }) {
  const compte = noeud('span', { classe: 'demande-compte', hidden: true }),
    objet = noeud('div', { classe: mono ? 'demande-objet mono' : 'demande-objet', tabindex: '-1' }),
    gestes = boutons.map(un => bouton(un)),
    // Une seule ligne cachée prendrait la place de la dire.
    coupee = lignes.length > LIGNES + 1;
  const montrer = dites => objet.replaceChildren(...dites.map(texte => noeud('div', { texte })));
  montrer(coupee ? lignes.slice(0, LIGNES) : lignes);
  const suite =
    coupee &&
    noeud('button', {
      classe: 'demande-encore',
      type: 'button',
      texte: `Encore ${lignes.length - LIGNES} lignes`,
      onclick: () => {
        montrer(lignes);
        suite.remove();
        objet.focus({ preventScroll: true });
      },
    });
  const element = noeud(
    'section',
    { classe: seule ? 'demande seule' : 'demande', role: 'group', tabindex: '-1', 'aria-label': nom },
    noeud('span', { classe: 'demande-signe' }, marque ? icone(marque) : signe(etat)),
    noeud(
      'div',
      { classe: titre ? 'demande-dit seul' : 'demande-dit' },
      titre ? noeud('strong', { classe: 'demande-titre', texte: titre }) : noeud('span', { classe: 'demande-verbe', texte: verbe }),
      !titre && objet,
      compte,
      noeud(
        'div',
        { classe: 'demande-suite' },
        suite,
        phrase && noeud('p', { classe: 'demande-phrase', texte: phrase }),
        corps,
        gestes.length > 0 && noeud('div', { classe: 'demande-gestes' }, ...gestes),
      ),
    ),
  );
  return {
    element,
    nom,
    /** « 1 sur 2 » : d'autres attendent après elle. */
    compter(rang, total) {
      compte.hidden = total < 2;
      compte.textContent = total < 2 ? '' : `${rang} sur ${total}`;
    },
    /** Comme par son premier bouton. */
    accepter: () => gestes[0]?.click(),
    /** Sa réponse est partie : elle ne se donne pas deux fois. */
    occuper(oui) {
      element.setAttribute('aria-busy', String(oui));
      for (const un of gestes) un.disabled = oui;
    },
  };
}
