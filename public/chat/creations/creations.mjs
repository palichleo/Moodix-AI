/**
 * Les créations du Chat. Une création lancée du Chat se fait dans le Chat, sans ouvrir le Studio ; elle existe dans les
 * deux : une seule prise, deux vues. Son cadre est à sa place dès qu'elle est proposée, sa demande dessous ; acceptée, le
 * métal couvre le cadre et s'ouvre sur l'image ; faite, son nom et ses gestes arrivent.
 *
 * C'est le serveur qui crée, écrit la conversation et décide si une création part sans demander : la page montre, et
 * lui porte vos réponses. Une création payante se demande toujours.
 */
import { noeud } from '../../composants/noeud.mjs';
import { madeHeld, overOf } from '../../creation-mots.mjs';
import { ajouter, placeVide, placer, vider } from './cadres.mjs';
import { demandeDuPersonnage, nombreDe, verbeDe } from './demande.mjs';
import { quiDemande, sousLeCadre } from './demander.mjs';
import { mener } from './mener.mjs';
import { finDite, serieDite } from './mots.mjs';
import { relecture } from './relire.mjs';
import { motsDeLaSerie } from './serie.mjs';
import { suitesDesCreations } from './suites.mjs';
import { arreter, placeDe, travailDe } from './suivi.mjs';

const MEDIAS = { create_video: 'video', replace_character: 'video', extend_video: 'video', refilm_video: 'video', interpolate: 'video', create_audio: 'audio', create_object: 'object' };
/** Laissée à la file en écrivant autre chose : le tour finit, elle se fait quand même. */
const CONFIEE = Symbol('confiee');

/** Le cadre d'une demande : ce que le serveur en dit, sinon ce que l'appel en montre. */
export function formeDeLaDemande(request) {
  const { cadre, resolution = {} } = request;
  return cadre ?? { media: request.mediaType ?? MEDIAS[verbeDe(request)] ?? 'image', largeur: resolution.width, hauteur: resolution.height };
}
const appelDe = request => request.call?.id ?? request.requestId;

/**
 * `api` ; `demandes` : ce qui vous attend, au bout du fil (chat/demandes/) ; `poserLaPrise(cadre, record, index, options)`
 * (prise.mjs) ; `studio()` : le Studio, où la même demande et la même prise se voient aussi ; `ouvrirLeStudio()` ;
 * `revenir(talkId, signal)` : quand cette conversation est à l'écran ; `titreDe(id)`, `projetDe(id)` : d'une conversation ;
 * `lancerSeul()` : les prochaines partent sans demander ; `manque(place, request)` : il manque un fichier à son modèle ;
 * `perdues()` (relire.mjs) ; `quandAvance(evenement)` : où en est celle d'une réponse, pour le Studio ; `quandBouge()` : le
 * fil a grandi ; `notice(texte)`.
 */
export function creationsDuChat({
  api,
  demandes,
  poserLaPrise,
  studio = () => null,
  ouvrirLeStudio = async () => {},
  revenir = async () => {},
  titreDe = () => '',
  projetDe = () => 'inbox',
  lancerSeul = async () => {},
  manque = () => {},
  perdues,
  quandAvance = () => {},
  quandBouge = () => {},
  notice = () => {},
}) {
  /** Les appels que cette page suit : leur résultat, écrit ensuite, est déjà à l'écran. `appel → de quoi ne plus la suivre`. */
  const suivis = new Map(),
    commun = { api, poserLaPrise, titreDe },
    demander = quiDemande({ api, studio, ouvrirLeStudio, lancerSeul, notice }),
    { noter, rater } = suitesDesCreations({ api, notice, aLaMain }),
    relire = relecture({ api, poserLaPrise, noter, rater, attendre, perdues });

  function preparer(place, cle, request) {
    return placer(place, cle, { forme: formeDeLaDemande(request), nombre: nombreDe(request), mots: motsDeLaSerie(request) });
  }
  /** La prise dont c'est le tour : la première, ou la suivante d'une série. */
  const celleDe = (cadres, { series }) => cadres[Math.min(cadres.length, series?.index ?? 1) - 1];

  /** La fin d'une création, dite là où elle s'est faite. Rend `{ record, stopped, failed, error }`. */
  function conclure({ view = {}, place, cle, cadre, request, talkId, fin }) {
    const { media } = formeDeLaDemande(request),
      { index = 1, total = 1 } = request.series ?? {},
      sur = { appel: appelDe(request), talkId },
      { record = null, erreur = '' } = fin;
    if (record) {
      // Une création payante peut coûter plus que prévu ; une prise faite, ce qui la suit peut manquer.
      const phrase = [erreur && !madeHeld(erreur) && erreur, overOf(record)?.title].filter(Boolean).join(' ');
      if (phrase) place.after(noeud('p', { classe: 'message-note', texte: phrase }));
      return { record };
    }
    if (fin.arretee) {
      vider(place, cle);
      view.arretDit = true;
      noter(place, index > 1 ? serieDite(media, index - 1, total) : finDite(media, 'arrêté', { part: fin.part }), sur);
      return { stopped: true };
    }
    rater(place, cadre ?? ajouter(place, formeDeLaDemande(request)), erreur, { ...sur, plus: fin.refaire });
    vider(place, cle);
    return { failed: true, error: erreur };
  }

  // ---------- celles que vous lancez vous-même
  /** Dans la file du serveur, qui la fait quand la carte est libre ; payante, elle part tout de suite. */
  async function lancer(request, talkId, signal) {
    const { requestId, approvalToken, cloud, remplace } = request,
      sienne = { requestId, approvalToken };
    // Reprise, elle garde sa place dans la conversation ; lancée d'une prise, elle s'y ajoute.
    if (cloud) return (await api('tools/execute', { ...sienne, permission: 'once', cloudAgreement: cloud.agreement, trace: remplace ? 'chat' : 'studio' })).json();
    await api('file', { ...sienne, ...(remplace ? {} : { trace: 'studio' }), conversationId: talkId, project: projetDe(talkId) });
    return travailDe(api, request, talkId, signal);
  }
  /** Dans `place`, sa demande dessous (`montrer`), puis elle. Elle continue quoi que fasse la conversation. */
  async function aLaMain({ place, request, talkId, montrer = true }) {
    const cle = appelDe(request),
      { signal } = new AbortController();
    if (request.missing) {
      manque(place, request);
      return {};
    }
    suivis.set(cle, null);
    let cadres = preparer(place, cle, request),
      fin;
    quandBouge();
    try {
      if (montrer || request.cloud) {
        const reponse = await demander({ ou: sousLeCadre(place), request, signal, redessiner: () => (cadres = preparer(place, cle, request)) });
        if (reponse === 'refuser') {
          vider(place, cle);
          void api('tools/cancel', { requestId: request.requestId }).catch(() => {});
          return { refusee: true };
        }
      }
      fin = await mener({
        ...commun,
        place,
        cadre: cadres[0],
        request,
        talkId,
        signal,
        partir: () => lancer(request, talkId, signal),
        arreter: travail => arreter(api, { travail, appel: cle }).catch(erreur => notice(erreur.message)),
      });
    } catch (erreur) {
      fin = { erreur: erreur.message };
    }
    const dite = conclure({ place, cle, cadre: cadres[0], request, talkId, fin });
    studio()?.invalidate?.();
    quandBouge();
    return dite;
  }

  /** Celle d'une réponse, vue aussi dans le Studio : il la tient (`auStudio`), ou regarde celle du Chat. */
  function relaisDe(request, talkId, auStudio) {
    const dire = evenement => quandAvance({ ...evenement, request, conversationId: talkId });
    if (auStudio) studio().followAgain?.(request);
    else dire({ type: 'start' });
    return {
      avance({ fraction, texte, apercu, temps }) {
        if (auStudio) studio()?.follow?.(texte, fraction, apercu, temps);
        else dire({ type: 'progress', text: texte, fraction, preview: apercu, time: temps });
      },
      fini({ record, stopped, error }) {
        const dit = stopped ? 'Génération arrêtée.' : error;
        if (auStudio) void studio()?.settled?.(record ? { record } : { error: dit });
        else dire(record ? { type: 'done', record } : { type: stopped ? 'stopped' : 'failed', message: dit });
        if (record) studio()?.invalidate?.();
      },
    };
  }
  /**
   * Celle que le serveur fait déjà, ou qui attend dans la file, suivie jusqu'à sa fin dans `view`. `signal` : la page ne la
   * montre plus. `seule` : hors d'une réponse, la croix de son cadre l'arrête. `auStudio` : faite là-bas, il la montre aussi.
   */
  async function suivre({ view, request, talkId, signal = new AbortController().signal, seule = false, auStudio = false }) {
    view.generation = true;
    const place = view.generations,
      cle = appelDe(request),
      cadre = celleDe(preparer(place, cle, request), request),
      relais = relaisDe(request, talkId, auStudio);
    if (!suivis.has(cle)) suivis.set(cle, null);
    let fin;
    try {
      fin = await mener({
        ...commun,
        place,
        cadre,
        request,
        talkId,
        signal,
        dire: relais.avance,
        partir: () => travailDe(api, request, talkId, signal),
        arreter: seule ? travail => arreter(api, { travail, appel: cle }).catch(erreur => notice(erreur.message)) : null,
      });
    } catch (erreur) {
      fin = { erreur: erreur.message };
    }
    if (signal.aborted) {
      vider(place, cle);
      return { stopped: true };
    }
    const dite = conclure({ view, place, cle, cadre, request, talkId, fin });
    relais.fini(dite);
    quandBouge();
    return dite;
  }
  /** Laissée à la file : une prise après l'autre. */
  async function attendre({ view, appel, forme, nombre, talkId }) {
    const oubli = new AbortController();
    suivis.set(appel.id, oubli);
    for (let index = 1; index <= nombre; index++) {
      const request = { call: appel, cadre: forme, ...(nombre > 1 ? { series: { index, total: nombre } } : {}) };
      if (!(await suivre({ view, request, talkId, signal: oubli.signal, seule: true })).record) return;
    }
  }

  return {
    /** Cette page montre déjà la création de cet appel. */
    suit: appel => suivis.has(appel),
    /** Une création relue dans sa conversation : `{ view, talkId, appel, resultat }`. */
    relire,
    suivre,

    /**
     * La création que le tour `tourId` propose : sa demande si le serveur l'attend, puis elle, jusqu'à sa fin. `signal` :
     * arrêtée avec la réponse ; `quitter` : le tour est fini, et n'attend plus rien. Rend `{ record, denied, stopped, failed,
     * error }`.
     */
    async duTour({ view, request, tourId, talkId, signal, quitter = new AbortController().signal, fromStudio = false, words = '', purpose = '' }) {
      view.generation = true;
      const place = view.generations,
        cle = appelDe(request),
        auStudio = fromStudio && Boolean(studio()?.accepts?.(verbeDe(request))),
        repondre = corps => api(`tours/${tourId}/reponse`, { requestId: request.requestId, ...corps });
      let cadres = preparer(place, cle, request),
        relais = null;
      suivis.set(cle, null);
      quandBouge();
      /** Un réglage a changé entre-temps : le tour l'attend de nouveau au lieu de la lancer. */
      async function redemandee() {
        const { attente } = await (await api(`tours/${tourId}`)).json();
        return attente?.requestId === request.requestId && attente.autoAllow !== true;
      }
      async function accepter(permission) {
        const { approvalToken, cloud } = request;
        try {
          return await (await repondre({ decision: 'execute', permission, approvalToken, ...(cloud ? { cloudAgreement: cloud.agreement } : {}) })).json();
        } catch (erreur) {
          if (await placeDe(api, cle, signal)) throw CONFIEE;
          throw erreur;
        }
      }
      async function uneFois() {
        let permission = request.autoAllow === true ? '' : 'once';
        // Le remplacement d'un personnage : le Studio écrit d'abord son prompt.
        if (!permission && auStudio && request.scene) {
          await revenir(talkId, signal);
          await studio().propose(request, signal, { said: words, purpose });
          permission = 'auto';
        } else if (permission) {
          const reponse = await demander({
            ou: {
              poser: bloc =>
                demandes.poser(`creation-${tourId}`, {
                  talkId,
                  demande: { kind: 'creation', requestId: request.requestId, question: request.question, payante: Boolean(request.cloud) },
                  bloc,
                }),
              changer: bloc => demandes.changer(`creation-${tourId}`, bloc),
              retirer: () => demandes.retirer(`creation-${tourId}`),
            },
            request,
            signal: AbortSignal.any([signal, quitter]),
            redessiner: () => (cadres = preparer(place, cle, request)),
            dansLeStudio: auStudio ? retrait => revenir(talkId, retrait) : null,
            dit: words,
          });
          if (reponse === 'refuser') return { refusee: true };
        }
        relais = relaisDe(request, talkId, auStudio);
        return mener({
          ...commun,
          place,
          cadre: celleDe(cadres, request),
          request,
          talkId,
          signal,
          dire: relais.avance,
          // Partie seule : le serveur la lance de lui-même, la page ne lui répond rien.
          partir: () => (permission ? accepter(permission) : travailDe(api, request, talkId, signal, { redemandee })),
        });
      }
      for (;;) {
        let fin;
        try {
          fin = await uneFois();
        } catch (erreur) {
          if (erreur === CONFIEE) {
            void attendre({ view, appel: request.call, forme: formeDeLaDemande(request), nombre: nombreDe(request), talkId });
            return {};
          }
          // Vous avez écrit autre chose : refusée sans un mot, comme le serveur l'a fait.
          if (quitter.aborted && !signal.aborted && !relais) {
            vider(place, cle);
            return {};
          }
          if (erreur?.held && !signal.aborted) {
            relais = null;
            Object.assign(request, { autoAllow: false, askedAgain: true });
            celleDe(cadres, request).etat('vide');
            cadres = preparer(place, cle, request);
            continue;
          }
          fin = signal.aborted ? { arretee: true } : { erreur: erreur.message };
        }
        if (fin.refusee) {
          vider(place, cle);
          await repondre({ decision: 'cancel' }).catch(() => {});
          noter(place, finDite(formeDeLaDemande(request).media, 'refusé', { nombre: nombreDe(request) }), { refusee: true, appel: cle, talkId });
          return { denied: true };
        }
        const dite = conclure({ view, place, cle, cadre: celleDe(cadres, request), request, talkId, fin });
        relais?.fini(dite);
        quandBouge();
        return dite;
      }
    },

    /**
     * Lancée d'une prise du Chat : « Animer », « Upscale », « Interpoler ». Son cadre vient d'abord, `mot` au milieu pendant
     * que `proposer(signal)` la prépare ; puis sa demande, dessous.
     */
    async dUnePrise({ view, talkId, forme, mot = '', proposer }) {
      view.generation = true;
      const place = view.generations,
        arret = new AbortController(),
        [cadre] = placer(place, 'avant', { forme });
      let request = null;
      if (mot) cadre.dire(mot);
      cadre.arreter(() => arret.abort());
      quandBouge();
      try {
        request = await proposer(arret.signal);
      } catch (erreur) {
        if (!arret.signal.aborted) notice(erreur.message);
      }
      // (Le cadre de la demande prend sa place, à sa forme.)
      vider(place, 'avant');
      return request && !arret.signal.aborted ? aLaMain({ place, request, talkId }) : { refusee: true };
    },

    /** Lancée du Studio ou d'une bobine (`partir()`), montrée aussi dans sa conversation. */
    async duStudio({ view, request, talkId, signal, partir, dire }) {
      view.generation = true;
      const place = view.generations,
        cle = appelDe(request),
        [cadre] = preparer(place, cle, request);
      let fin;
      suivis.set(cle, null);
      quandBouge();
      try {
        fin = await mener({ ...commun, place, cadre, request, talkId, signal, partir, dire });
      } catch (erreur) {
        fin = { erreur: erreur.message };
      }
      // Arrêtée là-bas : rien à en garder ici.
      return fin.arretee && !fin.record ? { stopped: true } : conclure({ place, cle, cadre, request, talkId, fin });
    },

    /** L'image d'un personnage que Moodix vient de faire, avant de le mettre dans la vidéo : `ok`, `again` ou `cancel`. */
    verifierPersonnage: ({ talkId, signal }) =>
      new Promise((suite, arret) => {
        const cle = `personnage-${talkId}`,
          repondre = decision => {
            demandes.retirer(cle);
            suite({ decision });
          };
        demandes.poser(cle, { talkId, demande: { kind: 'personnage' }, bloc: demandeDuPersonnage(repondre) });
        signal.addEventListener(
          'abort',
          () => {
            demandes.retirer(cle);
            arret(signal.reason);
          },
          { once: true },
        );
      }),

    /**
     * Le serveur a écrit le résultat de l'appel `appel`. Vrai : l'écran le montre déjà, ou va le montrer. Faux : cette page
     * ne la suit pas (ou plus : retirée de la file), la conversation est à redessiner.
     */
    recu(appel, resultat) {
      if (!suivis.has(appel)) return false;
      const oubli = suivis.get(appel);
      if (!oubli || !/"status":\s*"(?:denied|cancelled)"/.test(resultat?.content ?? '')) return true;
      suivis.delete(appel);
      oubli.abort();
      return false;
    },
    /** La réponse est finie : les prises d'une série qui ne viendront pas laissent leur place. */
    finir: view => vider(view.generations),
  };
}
