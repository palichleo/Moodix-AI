/**
 * Ce qui vous attend : une demande à la fois, la plus ancienne de la conversation à l'écran d'abord, avec son compte (« 1 sur
 * 2 ») quand d'autres suivent. Celles des autres conversations attendent leur retour à l'écran. Axolithe veut agir : elle est au bout
 * du fil (bloc.mjs) ; il vous pose une question : elle prend la place de la saisie (question.mjs).
 *
 * Elle ne prend jamais le clavier, sauf à la case qu'elle cache ou venue de votre geste (saisie.mjs) ; « Arrêter » reste
 * utilisable. Chaque demande garde son dessin tant qu'elle attend : ce qui y est écrit ne se perd pas quand on change de
 * conversation.
 */

/**
 * `racine` : l'élément au bout du fil ; `saisie` : la saisie, qui s'ouvre pour une question ; `montree(talkId, demande)` : la
 * conversation est à l'écran ; `quandChange(attente, tenait)` : ce qui se montre a changé (null : plus rien) ; `tenait` : le
 * clavier était dans la demande qui s'en va.
 */
export function fileDesDemandes({ racine, saisie = null, montree = () => true, quandChange = () => {} }) {
  /** Celles qui attendent, dans l'ordre de leur arrivée : `cle → {cle, talkId, demande, bloc}`. */
  const attentes = new Map();
  let dessinee = null;
  racine.hidden = true;

  function suivre() {
    const ici = [...attentes.values()].filter(attente => montree(attente.talkId, attente.demande));
    let premiere = ici[0] ?? null;
    // Une dictée écrit dans la saisie : elle finit avant qu'une question en prenne la place.
    if (premiere?.bloc.saisie && premiere !== dessinee && !saisie.libre()) premiere = null;
    premiere?.bloc.compter(1, ici.length);
    // (Celle d'une autre conversation qui arrive ne referme pas les lignes ouvertes de celle à l'écran.)
    if (premiere === dessinee) return;
    const tenait = Boolean(dessinee?.bloc.element.contains(document.activeElement)),
      auFil = premiere && !premiere.bloc.saisie;
    dessinee = premiere;
    racine.hidden = !auFil;
    racine.replaceChildren(...(auFil ? [premiere.bloc.element] : []));
    saisie?.montrer(premiere && !auFil ? premiere.bloc : null);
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
