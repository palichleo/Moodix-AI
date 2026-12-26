/**
 * Les films du Chat. Un film demandé au Chat s'y écrit, s'y crée et s'y lit, plan par plan ; dans le Studio, c'est la bobine du
 * projet : la même chose dans les deux vues. Ici, celui de chaque appel, et ce que la page leur dit (film.mjs les dessine).
 */
import { missingThumbnail } from '../../thumbnails.mjs';
import { apresQuoi, pause } from '../creations/suivi.mjs';
import { ecritureAuStudio } from './ecriture.mjs';
import { filmDuChat } from './film.mjs';
import { filmGarde } from './garde.mjs';
import { travailEnCours } from './suivi.mjs';

/** Faire l'image d'une prise qui n'en a pas encore ne retient pas la suite plus longtemps, en millisecondes. */
const IMAGE = 2000;
/** La ligne interne d'un plan créé, que le serveur ajoute à sa conversation (`axolithe-store`, traces.rs). */
const PLAN_CREE = /^Bobine · Vidéo : /;

/**
 * `api` ; `demandes` : ce qui vous attend, au bout du fil (chat/demandes/) ; `voir(record, index)` : une prise, en grand ;
 * `studio` : ce qu'il faut de lui (ecriture.mjs), et `ouvrir(bobine)`, `montre(bobine)` : elle y est à l'écran ;
 * `garder(talkId, appel, contenu)` : le résultat d'un appel changé par la page ; `titreDe(talkId)` ; `projetDe(talkId)` ; `misDeCote(talkId)` : sa
 * page est gardée hors de l'écran ; `quandAttend(talkId, oui)` : il attend votre réponse ; `quandBouge()` ; `notice(texte)`.
 */
export function filmsDuChat({
  api,
  demandes,
  voir,
  studio,
  garder = async () => {},
  titreDe = () => '',
  projetDe = () => 'inbox',
  misDeCote = () => false,
  quandAttend = () => {},
  quandBouge = () => {},
  notice = () => {},
}) {
  /** `conversation appel → film` : le même élément, même quand la conversation se redessine. */
  const films = new Map(),
    images = new Map();
  const lu = async adresse => (await api(adresse)).json();

  async function ouvrir({ conversation, id, index = 0 }) {
    try {
      voir(await lu(`gallery/${encodeURIComponent(conversation)}/${encodeURIComponent(id)}`), index);
    } catch (erreur) {
      notice(erreur.message);
    }
  }
  /** L'image d'une prise : celle que le serveur garde, sinon la première de sa vidéo, faite une fois pour toutes. '' : aucune. */
  async function vignette({ conversation, id, index = 0, apercu, adresse } = {}) {
    if (apercu || !adresse) return apercu ?? '';
    const cle = `${conversation}/${id}/${index}`;
    if (!images.get(cle)) {
      const record = { id, conversationId: conversation, provider: 'native', mediaType: 'video', outputs: [] };
      record.outputs[index] = { originalUrl: adresse };
      images.set(cle, missingThumbnail(api, record, index).catch(() => null));
    }
    return (await Promise.race([images.get(cle), pause(IMAGE)])) ?? '';
  }
  /** Ce qu'une création de la file attend ; '' : elle part à l'instant. */
  async function pourquoiAttendre(talkId) {
    const [file, travail] = await Promise.all(['file', 'tools/job'].map(adresse => lu(adresse).catch(() => null)));
    if (file?.pause) return 'La file des créations est en pause.';
    return travailEnCours(travail) ? apresQuoi(api, talkId, titreDe) : '';
  }
  const page = {
    api,
    demandes,
    ouvrir,
    vignette,
    pourquoiAttendre,
    ecriture: ecritureAuStudio({ ...studio, titreDe }),
    versStudio: studio.ouvrir,
    auStudio: studio.montre,
    projet: projetDe,
    garder,
    quandAttend,
    quandBouge,
    notice,
  };

  /** Le film de cet appel, dans la réponse `view`. */
  function filmDe({ view, talkId, appel, tourId = '' }) {
    const cle = `${talkId} ${appel}`;
    if (!films.has(cle)) films.set(cle, { film: filmDuChat({ cle: `film ${cle}`, talkId, appel, page }), tour: '' });
    const un = films.get(cle);
    if (tourId) un.tour = tourId;
    if (!view.article.contains(un.film.element)) view.placer(un.film.element);
    return un.film;
  }
  /** Ceux que la page montre, ou qui vous attendent ; les autres sont oubliés, et se reliront avec leur conversation. */
  function chacun(geste) {
    for (const [cle, { film }] of films)
      if (film.element.isConnected || film.attend() || misDeCote(film.talkId)) geste(film);
      else films.delete(cle);
  }
  /** Le film que cette conversation montre, sur la bobine `id` s'il est donné. */
  const montre = (talkId, id) =>
    [...films.values()].find(({ film }) => film.talkId === talkId && film.element.isConnected && film.bobine() && (!id || film.bobine() === id));

  return {
    /** Un plan que le serveur vient d'écrire (`film-plan`). */
    plan: ({ view, talkId, tourId, evenement }) => filmDe({ view, talkId, tourId, appel: evenement.appel }).plan(evenement),
    /** Le film est écrit (`film-ecrit`) ; `arrete` : arrêté par vous. */
    ecrit: ({ view, talkId, tourId, evenement, arrete }) => filmDe({ view, talkId, tourId, appel: evenement.appel }).ecrit(evenement, { arrete }),
    /** La réponse `view` est finie : plus rien ne s'y écrit. */
    finir(view) {
      for (const { film } of films.values()) if (view.article.contains(film.element)) void film.finir();
    },
    /** Un film à poser sur la bobine ouverte du Studio (événement `film`) ; `garde` : le message que la conversation en garde. */
    poser: ({ view, talkId, tourId, demande, garde }) => filmDe({ view, talkId, tourId, appel: garde.tool_call_id }).poser(demande.request),
    /** Relu dans sa conversation ; faux : cet appel n'est pas celui d'un film. `vivante` : la réponse se fait encore. */
    relire({ view, talkId, appel, resultat, vivante = false }) {
      const garde = filmGarde(resultat?.content);
      // (Demandé à l'instant : son premier plan n'est pas encore écrit.)
      if (!garde) return vivante && appel.function?.name === 'make_film';
      filmDe({ view, talkId, appel: appel.id }).relu(garde, { vivante });
      return true;
    },
    /** La création dont `ligne` est la trace est un plan d'un film que cette conversation montre : elle ne s'y ajoute pas. */
    aSaPrise: (talkId, ligne) => PLAN_CREE.test(ligne?.content ?? '') && Boolean(montre(talkId)),
    /** Cette conversation montre le film de la bobine `id`. */
    tient: (talkId, id) => Boolean(id && montre(talkId, id)),
    /** Le fil du serveur : la bobine écrite, la file changée, un autre message parti. */
    suivre(fil) {
      fil.ecouter('bobine', ecrite => chacun(film => film.bobineEcrite(ecrite)));
      fil.ecouter('creations', ({ elements = [] }) => chacun(film => film.fileChangee(elements)));
      fil.ecouter('trou', () => chacun(film => film.relire()));
      fil.ecouter('tour', ({ id, conversationId }) => {
        for (const { film, tour } of films.values()) if (film.talkId === conversationId && tour !== id) film.laisser();
      });
    },
  };
}
