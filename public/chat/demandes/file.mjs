/**
 * Ce qui vous attend, au bout du fil : une demande à la fois, la plus ancienne de la conversation à l'écran d'abord, avec
 * son compte (« 1 sur 2 ») quand d'autres suivent. Celles des autres conversations attendent leur retour à l'écran.
 *
 * Elle ne prend jamais le clavier : la saisie et « Arrêter » restent utilisables. Chaque demande garde son dessin tant
 * qu'elle attend : ce qui y est écrit ne se perd pas quand on change de conversation.
 */

/**
 * `racine` : l'élément au bout du fil ; `montree(talkId, demande)` : la conversation est à l'écran ;
 * `quandChange(attente, tenait)` : ce qui se montre a changé (null : plus rien) ; `tenait` : le clavier était dans la
 * demande qui s'en va.
 */
export function fileDesDemandes({ racine, montree = () => true, quandChange = () => {} }) {
  /** Celles qui attendent, dans l'ordre de leur arrivée : `cle → {cle, talkId, demande, bloc}`. */
  const attentes = new Map();
  let dessinee = null;
  racine.hidden = true;

  function suivre() {
    const ici = [...attentes.values()].filter(attente => montree(attente.talkId, attente.demande)),
      premiere = ici[0] ?? null;
    premiere?.bloc.compter(1, ici.length);
    // (Celle d'une autre conversation qui arrive ne referme pas les lignes ouvertes de celle à l'écran.)
    if (premiere === dessinee) return;
    const tenait = racine.contains(document.activeElement);
    dessinee = premiere;
    racine.hidden = !premiere;
    racine.replaceChildren(...(premiere ? [premiere.bloc.element] : []));
    quandChange(premiere, tenait);
  }

  return {
    /**
     * `cle` : le tour qui attend, ou ce qui n'attend qu'une fois. Une nouvelle demande de la même clé passe à la fin ;
     * `devant` : vous venez de l'ouvrir vous-même, elle se montre tout de suite.
     */
    poser(cle, { talkId, demande, bloc, devant = false }) {
      attentes.delete(cle);
      const autres = devant ? [...attentes] : [];
      if (devant) attentes.clear();
      attentes.set(cle, { cle, talkId, demande, bloc });
      for (const [sienne, attente] of autres) attentes.set(sienne, attente);
      suivre();
    },
    /** La même demande, redessinée à sa place (un de ses réglages a changé). */
    changer(cle, bloc) {
      const attente = attentes.get(cle);
      if (!attente) return;
      attente.bloc = bloc;
      if (attente !== dessinee) return;
      racine.replaceChildren(bloc.element);
      suivre();
    },
    /** Répondue, arrêtée, finie. Sans clé : toutes. */
    retirer(cle) {
      if (cle === undefined) attentes.clear();
      else attentes.delete(cle);
      suivre();
    },
    /** La conversation à l'écran a changé. */
    suivre,
    /** Celle à l'écran, sinon null. */
    enCours: () => dessinee,
    /** Toutes, de la plus ancienne à la dernière. */
    attentes: () => [...attentes.values()],
    /** Celle de `cle`, si elle attend. */
    de: cle => attentes.get(cle) ?? null,
  };
}
