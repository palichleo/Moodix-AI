/**
 * La saisie quand une question prend sa place (question.mjs) : son cadre s'ouvre vers le haut, son bas ne bouge jamais. Ce que vous
 * écriviez y reste, dans la même case : cachée le temps de répondre, ou au bout des réponses quand on peut aussi écrire.
 */

/** `--d-moyen` et `--arrive` (style/valeurs.css). */
const DUREE = 420,
  ARRIVE = 'cubic-bezier(0.16, 1, 0.3, 1)';

/**
 * `cadre` : la saisie ; `texte` : sa case ; `chat` : le Chat, dont la taille compte ; `libre()` : faux tant qu'une dictée y écrit,
 * une question attend alors qu'elle ait fini.
 */
export function saisieDesQuestions({ cadre, texte, chat = cadre, libre = () => true }) {
  let bloc = null,
    mouvement = null,
    tenue = 0;

  /** D'une hauteur à l'autre ; ce que tient le cadre est déjà à sa taille finale, posé sur son bas. */
  function glisser(avant, apres) {
    if (!avant || !apres || Math.abs(apres - avant) < 2 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const pistes = getComputedStyle(cadre).gridTemplateRows,
      a = hauteur => ({ height: hauteur + 'px', gridTemplateRows: pistes });
    mouvement = cadre.animate([a(avant), a(apres)], { duration: DUREE, easing: ARRIVE });
  }
  /** `faire()` change ce que tient le cadre. */
  function bouger(faire) {
    const avant = cadre.offsetHeight;
    mouvement?.cancel();
    faire();
    glisser(avant, cadre.offsetHeight);
  }
  if (typeof ResizeObserver === 'function') {
    // Une question grandit aussi d'elle-même : un texte va à la ligne, une dictée ajoute sa bande.
    new ResizeObserver(() => {
      if (bloc && mouvement?.playState !== 'running') glisser(tenue, cadre.offsetHeight);
      tenue = cadre.offsetHeight;
    }).observe(cadre);
    new ResizeObserver(() => bloc?.mesurer()).observe(chat);
  }
  const ecrire = () => {
    texte.focus({ preventScroll: true });
    texte.setSelectionRange(texte.value.length, texte.value.length);
  };

  cadre.addEventListener('keydown', evenement => bloc?.touche(evenement, ecrire));
  texte.addEventListener('input', () => bloc?.ecrit());

  return {
    libre,
    /** La question `neuve` prend la place de la saisie ; null : la saisie revient, telle qu'elle était. */
    montrer(neuve) {
      if (neuve === bloc) return;
      const ecrivait = document.activeElement === texte;
      bouger(() => {
        bloc?.element.remove();
        bloc = neuve;
        for (const un of [cadre, chat])
          if (bloc) un.dataset.question = bloc.saisie.mots ? 'mots' : 'seule';
          else delete un.dataset.question;
        if (!bloc) return;
        cadre.prepend(bloc.element);
        bloc.arrive(bouger);
      });
      // Le clavier va à elle quand elle vient de votre geste, ou qu'elle cache la case où vous écriviez.
      if (bloc?.saisie.duClic || (bloc && ecrivait && !bloc.saisie.mots)) bloc.element.focus({ preventScroll: true });
    },
  };
}
