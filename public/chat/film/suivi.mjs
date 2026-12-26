/**
 * Un film au serveur : sa vue (`GET /api/film`), et ce qu'un clic y change. Une seule lecture à la fois ; une réponse plus
 * vieille que ce qu'on sait déjà n'est jamais montrée.
 */
import { avanceeDe, pause } from '../creations/suivi.mjs';

/** Entre deux regards sur le plan qui se crée, en millisecondes. */
const PAS = 600;
/** Une heure du serveur qui recule ne fait pas relire sans fin. */
const VIEILLES = 3;
const FINIS = ['done', 'error', 'cancelled'];
export const travailEnCours = travail => Boolean(travail?.id) && !FINIS.includes(travail.state);

/** `projet()` : celui de la conversation ; `recue(vue)` : à chaque vue ; `perdue(erreur)` : illisible, ou plus là (`status` 404). */
export function suiviDuFilm({ api, projet, id, recue, perdue }) {
  let vue = null,
    connue = '',
    vieilles = 0,
    encore = false,
    lecture = null;
  function prendre(neuve) {
    if (neuve.revision < connue && vieilles++ < VIEILLES) return void (encore = true);
    vieilles = 0;
    connue = neuve.revision;
    recue((vue = neuve));
  }
  async function lireTout() {
    do {
      encore = false;
      prendre(await (await api(`film?projet=${encodeURIComponent(projet())}&id=${encodeURIComponent(id)}`)).json());
    } while (encore);
  }
  /** Relue ; demandée pendant une lecture, une autre la suit. */
  function lire() {
    encore = true;
    lecture ??= lireTout()
      .catch(perdue)
      .finally(() => (lecture = null));
    return lecture;
  }
  return {
    lire,
    /** Un `change` proposé par la vue, ou `{ plan, secondes }`. La bobine a changé depuis : relue, puis redemandé une fois. */
    async changer(change) {
      for (let essai = 0; ; essai++) {
        try {
          return prendre(await (await api('film', { projet: projet(), id, revision: vue?.revision ?? '', change })).json());
        } catch (erreur) {
          if (erreur.status !== 409 || essai) throw erreur;
          await lire();
        }
      }
    },
    /** La bobine vient d'être écrite (événement `bobine`). Faux : c'est ce que cette page montre déjà. */
    apprendre(revision = '') {
      if (revision <= connue) return false;
      connue = revision;
      return true;
    },
  };
}

/** Regarde le travail `travail` tant que `signal` le permet : `dire(ou)` à chaque pas ; `fini()` quand il ne tourne plus. */
export async function regarder(api, travail, { signal, dire, fini }) {
  while (!signal.aborted) {
    try {
      const vu = await (await api('tools/job', undefined, { signal })).json();
      if (signal.aborted) return;
      if (vu?.id === travail && travailEnCours(vu)) dire(avanceeDe(vu));
      else fini();
    } catch {
      // Le serveur ne répond pas : au prochain regard.
    }
    await pause(PAS, signal).catch(() => {});
  }
}
