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
 * Des lignes telles quelles, repliées au-delà de `LIGNES` : `{objet, suite}`, la zone et son « Encore N lignes » (faux :
 * rien à déplier). `reste` : les lignes que le serveur n'a pas envoyées, dites après les autres. `bulle` : ce que les
 * lignes abrègent.
 */
function repliable(classe, lignes, { reste = 0, bulle = '' } = {}) {
  const objet = noeud('div', { classe, tabindex: '-1' }),
    // Une seule ligne cachée prendrait la place de la dire.
    coupee = lignes.length > LIGNES + 1,
    enPlus = reste ? [`(${reste} ligne${reste > 1 ? 's' : ''} de plus, non montrée${reste > 1 ? 's' : ''} ici)`] : [];
  const montrer = dites => objet.replaceChildren(...dites.map(texte => (bulle ? noeud('div', {}, noeud('span', { texte, data: { tip: bulle } })) : noeud('div', { texte }))));
  montrer(coupee ? lignes.slice(0, LIGNES) : [...lignes, ...enPlus]);
  const suite =
    coupee &&
    noeud('button', {
      classe: 'demande-encore',
      type: 'button',
      texte: `Encore ${lignes.length - LIGNES + reste} lignes`,
      onclick: () => {
        montrer([...lignes, ...enPlus]);
        suite.remove();
        objet.focus({ preventScroll: true });
      },
    });
  return { objet, suite };
}

/**
 * `nom` : toute la demande en une phrase, lue à voix haute. `verbe` et `lignes` : ce qu'il veut faire, sur quoi (`mono` :
 * tel quel, en police fixe ; `bulle` : ce qu'elles abrègent) ; ou `titre`, une phrase seule. `ecrit` : `{lignes, reste}`, ce qui sera écrit, sous le
 * chemin. `phrase` : en gris, dessous. `corps` : ce qu'elle montre
 * encore. `boutons` : ceux de composants/bouton.mjs, dans l'ordre. `marque` : une icône à la place du signe `etat`.
 * `seule` : rien de Moodix au-dessus d'elle.
 */
export function blocDeDemande({ nom, verbe = '', lignes = [], mono = false, bulle = '', titre = '', ecrit = null, phrase = '', corps = null, boutons = [], etat = 'a-vous', marque = '', seule = false }) {
  const compte = noeud('span', { classe: 'demande-compte', hidden: true }),
    { objet, suite } = repliable(mono ? 'demande-objet mono' : 'demande-objet', lignes, { bulle }),
    contenu = ecrit && repliable('demande-objet mono demande-ecrit', ecrit.lignes, { reste: ecrit.reste }),
    gestes = boutons.map(un => bouton(un));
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
        contenu && contenu.objet,
        contenu && contenu.suite,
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
