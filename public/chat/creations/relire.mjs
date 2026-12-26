/** Les créations d'une conversation rouverte, telles qu'elles étaient : leurs prises, ou ce qui leur est arrivé. */
import { DELETED } from '../../creation-mots.mjs';
import { ajouter, placer } from './cadres.mjs';
import { poserLEchec } from './echec.mjs';
import { finDite, serieDite } from './mots.mjs';
import { creationGardee } from './relecture.mjs';
import { placeDe } from './suivi.mjs';
import { suivreLaVue } from './vue.mjs';

/** Ce qui se dit d'une prise que la conversation nomme et qui n'est plus là. */
const absente = erreur => (/^Cette prise /.test(erreur) ? erreur : `Original indisponible : ${erreur}`);

/**
 * `api` ; `poserLaPrise` (prise.mjs) ; `noter(place, phrase, sur)`, `rater(place, cadre, erreur, sur)` (creations.mjs) ;
 * `attendre({ view, appel, forme, nombre, talkId, depuis })` : elle attend dans la file, on l'y suit ; `rejoindre({ view, appel,
 * nombre })` : cette page l'y suivait déjà, ses cadres viennent dans `view` ; `perdues()` : `Map(appel → phrase)`, les créations
 * payantes qu'Axolithe n'a pas suivies jusqu'à leur fin.
 */
export function relecture({ api, poserLaPrise, noter, rater, attendre, rejoindre, perdues = async () => new Map() }) {
  /** Les prises de chaque conversation qui se dessine : lues une fois pour toutes ses créations. */
  const lectures = new Map();
  function prisesDe(talkId) {
    if (!lectures.has(talkId)) {
      const lecture = api(`gallery/${encodeURIComponent(talkId)}?images=0`)
        .then(reponse => reponse.json())
        .then(({ runs = [] }) => runs)
        .catch(() => []);
      lectures.set(talkId, lecture);
      void lecture.then(() => lectures.delete(talkId));
    }
    return lectures.get(talkId);
  }
  /** Les sorties d'une prise encore là ; une prise effacée le dit. */
  function poser(place, cadre, record) {
    const sorties = (record.outputs ?? []).map((sortie, rang) => ({ ...sortie, rang })).filter(sortie => !sortie.gone && !sortie.removed);
    if (record.gone || !sorties.length) return poserLEchec(cadre, DELETED, [], 'arrete');
    sorties.forEach(({ rang }, numero) => poserLaPrise(numero ? ajouter(place) : cadre, record, rang, { relue: true }));
  }
  /** Rien n'est lu ni dessiné pour un cadre qu'on ne voit pas encore. */
  function quandVu(cadre, faire) {
    let fait = false;
    suivreLaVue(cadre.element, vu => {
      if (!vu || fait) return;
      fait = true;
      void faire();
    });
  }
  const montrer = (place, cadre, talkId, id, prises) => {
    // Dite avant d’être lue : la réponse qui la nomme ne la redit pas en vignette.
    cadre.element.dataset.prise = id;
    // La rangée de ses boutons a déjà sa place : posée à sa vue, elle poussait le fil de 44 px pendant qu'on le remonte.
    cadre.gestes.hidden = false;
    quandVu(cadre, async () => {
      const connue = (await prises).find(prise => prise.id === id);
      if (connue) return poser(place, cadre, connue);
      try {
        poser(place, cadre, await (await api(`gallery/${encodeURIComponent(talkId)}/${encodeURIComponent(id)}`)).json());
      } catch (erreur) {
        poserLEchec(cadre, absente(erreur.message), [], 'arrete');
      }
    });
  };

  /**
   * Dessine sous les mots de `view` ce que `appel` a donné ; faux : il n'y avait rien à montrer. `vivante` : sa réponse la fait
   * encore, et montrera la suite : seulement les prises déjà faites.
   */
  return function relire({ view, talkId, appel, resultat, vivante = false }) {
    const place = view.generations,
      { etat, forme, prises, personnage, nombre, enRoute, erreur, refaire, part } = creationGardee(appel, resultat),
      sur = { appel: appel.id, talkId };
    // L'image du personnage, faite d'abord ; elle se montre aussi quand il a été refusé.
    if (personnage) montrer(place, ajouter(place), talkId, personnage, prisesDe(talkId));
    if (prises.length) {
      const lues = prisesDe(talkId);
      placer(place, appel.id, { forme, nombre: prises.length }).forEach((cadre, rang) => montrer(place, cadre, talkId, prises[rang], lues));
    }
    if (vivante) return Boolean(prises.length || personnage);
    if (etat === 'partie') {
      const arretee = () => noter(place, serieDite(forme.media, prises.length, nombre), sur);
      if (erreur) rater(place, ajouter(place, forme), erreur, { ...sur, plus: refaire });
      // La suivante est peut-être dans la file : alors elle n'est pas arrêtée, on l'y suit.
      else if (enRoute && rejoindre({ view, appel, nombre })) return true;
      else if (enRoute) void placeDe(api, appel.id).then(la => (la ? attendre({ view, appel, forme, nombre, talkId, depuis: prises.length + 1 }) : arretee()));
      else arretee();
    } else if (etat === 'ratee') {
      const dite = rater(place, ajouter(place, forme), erreur, { ...sur, plus: refaire });
      void perdues().then(dites => dites.has(appel.id) && dite.redire(dites.get(appel.id)));
    } else if (etat === 'refusee') noter(place, finDite(forme.media, 'refusé', { nombre }), { ...sur, refusee: true });
    else if (etat === 'arretee') {
      view.arretDit = true;
      const dite = finDite(forme.media, 'arrêté', { part }),
        note = noter(place, dite, sur);
      void perdues().then(dites => dites.has(appel.id) && note?.redire(`${dite} ${dites.get(appel.id)}`));
    } else if (etat === 'attend') void (rejoindre({ view, appel, nombre }) || attendre({ view, appel, forme, nombre, talkId }));
    else if (etat === 'sans-reponse') {
      // D'une version d'avant, elle a pu se faire sans que sa conversation le sache.
      void prisesDe(talkId).then(async lues => {
        const siennes = lues.filter(prise => prise.callId === appel.id);
        for (const record of siennes) poser(place, ajouter(place, forme), record);
        if (siennes.length) return;
        const perdue = (await perdues()).get(appel.id);
        noter(place, perdue ?? 'Proposition restée sans réponse.', { ...sur, refusee: true });
      });
    }
    return Boolean(etat || personnage);
  };
}
