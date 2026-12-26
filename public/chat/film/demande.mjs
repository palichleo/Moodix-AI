/**
 * La demande de créer les plans d'un film, comme celle d'une création : au bout du fil quand Axolithe les a écrits, sous le film
 * quand on la rappelle. Le film change, elle se redessine à sa place ; le clavier reste sur le réglage qu'on vient de changer.
 */
import { bouton } from '../../composants/bouton.mjs';
import { noeud } from '../../composants/noeud.mjs';
import { ligneDesReglages } from '../creations/reglages.mjs';
import { blocDeDemande } from '../demandes/bloc.mjs';
import { creerLesPlans } from './mots.mjs';

/**
 * `demandes` : ce qui vous attend, au bout du fil (chat/demandes/) ; `cle`, `talkId` : la sienne ; `film` : l'élément du sien,
 * elle ne se montre pas sans lui ; `gestes` : `{ creer, refuser, changer(change), versStudio }`.
 */
export function demandeDesPlans({ demandes, cle, talkId, film, gestes }) {
  const { creer, refuser, changer, versStudio } = gestes;
  let bloc = null,
    dite = '',
    dessous = false;
  function dessiner({ nombre, choix, phrase, auStudio }) {
    const titre = creerLesPlans(nombre);
    return blocDeDemande({
      nom: titre,
      titre,
      phrase,
      corps: choix.length ? ligneDesReglages(choix, changer) : null,
      boutons: [
        { mot: 'Créer', sorte: 'oui', action: creer },
        { mot: 'Refuser', action: refuser },
        !auStudio && { mot: 'Ouvrir dans le Studio', sorte: 'doux', classe: 'film-studio', action: versStudio },
      ].filter(Boolean),
    });
  }
  return {
    /** Son élément, quand elle est sous le film et pas au bout du fil. */
    get element() {
      return dessous ? bloc.element : null;
    },
    posee: () => Boolean(bloc),
    /** `nombre` : les plans à créer ; `choix` : ses réglages ; `phrase` : pourquoi elle n'a pas pu partir ; `auStudio` : on y est. */
    poser(dit, { sousLeFilm = false } = {}) {
      bloc = dessiner(dit);
      dite = JSON.stringify(dit);
      dessous = sousLeFilm;
      if (!dessous) demandes.poser(cle, { talkId, demande: { kind: 'creation', film }, bloc });
    },
    /** Le film a changé : la même, si elle est posée. */
    redire(dit) {
      if (!bloc) return;
      bloc.occuper(false);
      if (dite === JSON.stringify(dit)) return;
      const avant = bloc.element,
        ici = avant.contains(document.activeElement) ? document.activeElement : null,
        regle = ici?.dataset.cle;
      dite = JSON.stringify(dit);
      bloc = dessiner(dit);
      if (dessous) avant.replaceWith(bloc.element);
      else demandes.changer(cle, bloc);
      if (ici) (regle ? bloc.element.querySelector(`[data-cle="${regle}"]`) : bloc.element)?.focus({ preventScroll: true });
    },
    occuper: oui => bloc?.occuper(oui),
    retirer() {
      if (!bloc) return;
      bloc = null;
      if (!dessous) demandes.retirer(cle);
      dessous = false;
    },
  };
}

/** Sous le film, en gris : ce qu'il en est, et ce qu'on peut faire. Rend `{ element, occuper(oui) }`. */
export function ligneDuFilm(phrase, gestes = []) {
  const boutons = gestes.map(un => bouton({ ...un, sorte: 'doux' }));
  return {
    element: noeud('div', { classe: 'message-note creation-dite', role: 'status' }, noeud('span', { texte: phrase }), ...boutons),
    occuper: oui => boutons.forEach(un => (un.disabled = oui)),
  };
}
