/**
 * Une création refusée, arrêtée ou ratée garde ses réglages : on la refait telle quelle, ou on la modifie d'abord, de là,
 * sans le modèle de chat.
 */
import { bouton } from '../../composants/bouton.mjs';
import { noeud } from '../../composants/noeud.mjs';
import { heldCause } from '../../creation-mots.mjs';
import { oter, oublier, placeVide, remettre } from './cadres.mjs';
import { poserLEchec } from './echec.mjs';

/** `aLaMain({ place, request, talkId, montrer })` : la conduit (creations.mjs) ; rend `{ refusee }` quand on la refuse. */
export function suitesDesCreations({ api, notice, aLaMain }) {
  /**
   * La même, à la place d'`ancien` : `{ occuper(oui), partir() → place, revenir(place) }`, sa ligne ou son cadre. `montrer` :
   * sa demande d'abord ; `change` : ce qui y change. Refusée, `ancien` revient comme il était.
   */
  async function reprendre(ancien, { appel, talkId, change = null, montrer = false }) {
    let request;
    ancien.occuper(true);
    try {
      request = await (await api('tools/again', { conversationId: talkId, callId: appel, remplace: true, ...(change ? { edit: change } : {}) })).json();
    } catch (erreur) {
      return notice(erreur.message);
    } finally {
      ancien.occuper(false);
    }
    const place = ancien.partir(),
      fin = await aLaMain({ place, request, talkId, montrer: montrer || request.reproposed === true });
    if (fin.refusee) ancien.revenir(place);
  }
  const gestes = (ancien, sur, plus) => ({
    refaire: { mot: plus ? `Refaire en ${plus.mot}` : 'Refaire', action: () => void reprendre(ancien, { ...sur, change: plus?.change }) },
    modifier: { mot: 'Modifier', action: () => void reprendre(ancien, { ...sur, montrer: true }) },
  });

  return {
    /** Sous sa place, en gris, ce qui s'est passé. `refusee` : jamais faite, elle ne se refait pas. `sur` : `{ appel, talkId }`. */
    noter(place, phrase, { refusee = false, ...sur }) {
      const ligne = noeud('div', { classe: 'message-note creation-dite' }, noeud('span', { texte: phrase })),
        ancien = {
          occuper: oui => boutons.forEach(un => (un.disabled = oui)),
          partir() {
            const neuve = placeVide();
            ligne.replaceWith(neuve);
            return neuve;
          },
          revenir: neuve => neuve.replaceWith(ligne),
        },
        { refaire, modifier } = gestes(ancien, sur),
        boutons = (refusee ? [modifier] : [refaire, modifier]).map(un => bouton({ ...un, sorte: 'doux' }));
      ligne.append(...boutons);
      place.after(ligne);
      return { redire: autre => (ligne.firstChild.textContent = autre) };
    },
    /** Dans son cadre, pourquoi elle a échoué, et ce qu'on peut faire ; `plus` : la taille plus petite à proposer. */
    rater(place, cadre, erreur, { plus = null, ...sur }) {
      const ancien = {
          occuper: oui => dite.occuper(oui),
          partir() {
            oter(place, cadre);
            oublier(place, sur.appel);
            return place;
          },
          revenir: () => remettre(place, cadre),
        },
        { refaire, modifier } = gestes(ancien, sur, plus),
        dite = poserLEchec(cadre, heldCause(erreur) || 'La création a échoué.', [refaire, { ...modifier, sorte: 'doux' }]);
      return dite;
    },
  };
}
