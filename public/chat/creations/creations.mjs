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
import { ajouter, cadresDe, deplacer, laPlace, placer, vider } from './cadres.mjs';
import { demandeDuPersonnage, nombreDe, verbeDe } from './demande.mjs';
import { quiDemande, sousLeCadre } from './demander.mjs';
import { mener } from './mener.mjs';
import { finDite, serieDite } from './mots.mjs';
import { creationGardee } from './relecture.mjs';
import { relecture } from './relire.mjs';
import { motsDeLaSerie } from './serie.mjs';
import { suitesDesCreations } from './suites.mjs';
import { CONFIEE, arreter, placeDe, prisesDe, travailDe } from './suivi.mjs';

const MEDIAS = { create_video: 'video', replace_character: 'video', extend_video: 'video', refilm_video: 'video', interpolate: 'video', create_audio: 'audio', create_object: 'object' };
/** Une réponse que rien ne finit : une création suivie hors d'elle. */
const SANS_FIN = new AbortController().signal,
  /** Le temps qu'un tour met à finir après sa création, en millisecondes. */
  FIN = 1500;

/** Le cadre d'une demande : ce que le serveur en dit, sinon ce que l'appel en montre. */
export function formeDeLaDemande(request) {
  const { cadre, resolution = {} } = request;
  return cadre ?? { media: request.mediaType ?? MEDIAS[verbeDe(request)] ?? 'image', largeur: resolution.width, hauteur: resolution.height };
}
const appelDe = request => request.call?.id ?? request.requestId;
/** Comment ce tour a fini ; il finit à l'instant, ou ne le dira pas. */
const saFin = quitter =>
  new Promise(suite => {
    const dire = () => suite(quitter.reason);
    if (quitter.aborted) return dire();
    quitter.addEventListener('abort', dire, { once: true });
    setTimeout(dire, FIN);
  });
const lire = texte => {
  try {
    return JSON.parse(texte) ?? {};
  } catch {
    return {};
  }
};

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
  /**
   * Les appels que cette page suit : leur résultat, écrit ensuite, est déjà à l'écran. `appel → { oubli, total, finie, lacher,
   * place }` : de quoi ne plus la suivre, celles de sa série, si elle est allée au bout ici, ce qui la retire du fil sur-le-champ,
   * et sa place, quand elle se suit sans sa réponse.
   */
  const suivis = new Map(),
    /** Celles qu'une réponse a laissées sans leur fin : `appel → { place, dite }`, `dite` : la page les a dites arrêtées. */
    aRevoir = new Map(),
    commun = { api, poserLaPrise, titreDe },
    demander = quiDemande({ api, studio, ouvrirLeStudio, lancerSeul, notice }),
    { noter, rater } = suitesDesCreations({ api, notice, aLaMain }),
    relire = relecture({ api, poserLaPrise, noter, rater, attendre, rejoindre, perdues });

  function preparer(place, cle, request) {
    return placer(place, cle, { forme: formeDeLaDemande(request), nombre: nombreDe(request), mots: motsDeLaSerie(request) });
  }
  /** Suivie à partir de maintenant ; `oubli` : de quoi l'arrêter. (Relue avec sa conversation, son cadre d'avant n'est plus là.) */
  function suivreIci(cle, oubli = null) {
    suivis.get(cle)?.oubli?.abort();
    const sien = { oubli, total: 1, finie: false };
    suivis.set(cle, sien);
    return sien;
  }
  /** Son cadre s'en va sans avoir dit sa fin : ce que le serveur en écrit se dessinera (`recu`, `aRedessiner`). */
  function lacher(place, cle, sien) {
    if (suivis.get(cle) === sien) suivis.delete(cle);
    aRevoir.set(cle, { place, dite: false });
    vider(place, cle);
  }
  /** La réponse qui la conduit est-elle finie ? `fin` : le signal qui le dit. */
  const finiePar = fin => () => fin.aborted;
  /** La prise dont c'est le tour : la première, ou la suivante d'une série. */
  const celleDe = (cadres, { series }) => cadres[Math.min(cadres.length, series?.index ?? 1) - 1];

  /** La fin d'une création, dite là où elle s'est faite. Rend `{ record, stopped, failed, error }`. */
  function conclure({ view = {}, place: sienne, cle, cadre, request, talkId, fin }) {
    const place = laPlace(sienne),
      { media } = formeDeLaDemande(request),
      { series: { index = 1, total = 1 } = {}, deja = 0 } = request,
      faites = deja + index - 1,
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
      aRevoir.set(cle, { place, dite: true });
      noter(place, [faites ? serieDite(media, faites, deja + total) : finDite(media, 'arrêté', { part: fin.part }), fin.depense].filter(Boolean).join(' '), sur);
      return { stopped: true, ...(fin.depense ? { depense: fin.depense } : {}) };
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
    // Reprise, elle garde sa place dans la conversation, après les prises qu'elle y a déjà ; lancée d'une prise, elle s'y ajoute.
    if (remplace) request.deja = (await prisesDe(api, talkId, appelDe(request), signal))?.length ?? 0;
    if (cloud) return (await api('tools/execute', { ...sienne, permission: 'once', cloudAgreement: cloud.agreement, trace: remplace ? 'chat' : 'studio' })).json();
    await api('file', { ...sienne, ...(remplace ? {} : { trace: 'studio' }), conversationId: talkId, project: projetDe(talkId) });
    return travailDe(api, request, talkId, signal, { enFile: true });
  }
  /** Dans `place`, sa demande dessous (`montrer`), puis elle. Elle continue quoi que fasse la conversation. */
  async function aLaMain({ place, request, talkId, montrer = true }) {
    const cle = appelDe(request),
      retrait = new AbortController(),
      { signal } = retrait;
    if (request.missing) {
      manque(place, request);
      return {};
    }
    const sien = suivreIci(cle);
    sien.lacher = () => retrait.abort();
    sien.place = place;
    let cadres = preparer(place, cle, request),
      une = request,
      fin;
    quandBouge();
    try {
      if (montrer || request.cloud) {
        const reponse = await demander({ ou: sousLeCadre(place), request, signal, redessiner: () => (cadres = preparer(place, cle, request)) });
        if (reponse === 'refuser') {
          vider(place, cle);
          sien.finie = true;
          void api('tools/cancel', { requestId: request.requestId }).catch(() => {});
          return { refusee: true };
        }
      }
      const depuis = request.series?.index ?? 1;
      for (let index = depuis; index < depuis + cadres.length; index++) {
        if (index > depuis) une = { ...request, series: { ...request.series, index } };
        fin = await mener({
          ...commun,
          place,
          cadre: celleDe(cadres, une),
          request: une,
          talkId,
          signal,
          // Celles d'une série, la file les fait l'une après l'autre.
          partir: () => (une === request ? lancer(request, talkId, signal) : travailDe(api, une, talkId, signal, { enFile: true })),
          arreter: travail => arreter(api, { travail, appel: cle }).catch(erreur => notice(erreur.message)),
        });
        if (!fin.record) break;
      }
    } catch (erreur) {
      fin = { erreur: erreur.message };
    }
    sien.finie = true;
    // Retirée de la file avant de se faire : le serveur n'en garde rien, le fil non plus.
    if (fin.retiree || signal.aborted) {
      lacher(place, cle, sien);
      quandBouge();
      return { refusee: true };
    }
    const dite = conclure({ place, cle, cadre: celleDe(cadres, une), request: une, talkId, fin });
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
      fini({ record, stopped, error, depense }) {
        const dit = stopped ? depense || 'Génération arrêtée.' : error;
        if (auStudio) void studio()?.settled?.(record ? { record } : { error: dit });
        else dire(record ? { type: 'done', record } : { type: stopped ? 'stopped' : 'failed', message: dit });
        if (record) studio()?.invalidate?.();
      },
    };
  }
  /**
   * Celle que le serveur fait déjà, ou qui attend dans la file, suivie jusqu'à sa fin dans `view`. `signal` : la page ne la
   * montre plus ; `quitter` : la réponse qui la conduit est finie. `seule` : hors d'une réponse, la croix de son cadre l'arrête ;
   * `enFile` : elle y est entrée. `auStudio` : faite là-bas, il la montre aussi.
   */
  async function suivre({ view, request, talkId, signal = SANS_FIN, quitter = SANS_FIN, seule = false, enFile = false, auStudio = false }) {
    view.generation = true;
    const place = view.generations,
      cle = appelDe(request),
      cadre = celleDe(preparer(place, cle, request), request),
      relais = relaisDe(request, talkId, auStudio),
      sien = suivis.get(cle)?.finie === false ? suivis.get(cle) : suivreIci(cle);
    let fin;
    try {
      fin = await mener({
        ...commun,
        place,
        cadre,
        request,
        talkId,
        signal,
        finie: finiePar(quitter),
        dire: relais.avance,
        partir: () => travailDe(api, request, talkId, signal, { enFile, finie: finiePar(quitter) }),
        arreter: seule ? travail => arreter(api, { travail, appel: cle }).catch(erreur => notice(erreur.message)) : null,
      });
    } catch (erreur) {
      if (erreur === CONFIEE) {
        void attendre({ view, appel: request.call, forme: formeDeLaDemande(request), nombre: nombreDe(request), talkId, depuis: request.series?.index });
        return {};
      }
      fin = { erreur: erreur.message };
    }
    // Quittée des yeux, la réponse finie sans elle, ou retirée de la file : c'est la conversation qui le dit.
    if (signal.aborted) {
      vider(place, cle);
      return { stopped: true };
    }
    if (fin.retiree || (quitter.aborted && !fin.record)) {
      lacher(place, cle, sien);
      return { stopped: true };
    }
    // (Celles que la file fait l'une après l'autre : `attendre` le dit après la dernière.)
    if (!sien.oubli) sien.finie = true;
    const dite = conclure({ view, place, cle, cadre, request, talkId, fin });
    relais.fini(dite);
    quandBouge();
    return { ...dite, serie: fin.serie };
  }
  /**
   * Laissée à la file, ou lancée à la main : une prise après l'autre, à partir de `depuis`. Combien il y en aura se sait parfois en
   * route seulement (« × 4 » choisi sur sa demande) : son travail le dit, et le résultat que le serveur écrit après chacune.
   */
  async function attendre({ view, appel, forme, nombre, talkId, depuis = 1 }) {
    const sien = suivreIci(appel.id, new AbortController());
    sien.total = nombre;
    sien.place = view.generations;
    for (let index = depuis; index <= sien.total; index++) {
      const request = { call: appel, cadre: forme, ...(sien.total > 1 ? { series: { index, total: sien.total } } : {}) },
        { record, serie } = await suivre({ view, request, talkId, signal: sien.oubli.signal, seule: true, enFile: true });
      if (!record) break;
      sien.total = Math.max(sien.total, serie?.total ?? 1);
    }
    sien.finie = true;
  }
  /**
   * Sa conversation redessinée pendant qu'elle se fait ici : ses mêmes cadres vont dans `view`, et rien ne recommence. Faux :
   * cette page ne la suit pas d'elle-même, elle est à suivre.
   */
  function rejoindre({ view, appel, nombre }) {
    const sien = suivis.get(appel.id);
    if (!sien?.place || sien.finie || !deplacer(sien.place, view.generations, appel.id)) return false;
    view.generation = true;
    sien.total = Math.max(sien.total, nombre);
    return true;
  }

  return {
    /** Cette page montre déjà la création de cet appel. */
    suit: appel => suivis.has(appel),
    /** Une création relue dans sa conversation : `{ view, talkId, appel, resultat }`. */
    relire,
    suivre,

    /**
     * La création que le tour `tourId` propose : sa demande si le serveur l'attend, puis elle, jusqu'à sa fin. `signal` :
     * arrêtée avec la réponse ; `quitter` : le tour est fini, et n'attend plus rien (sa raison : comment) ; `prise(request)` : `{
     * acceptee, rangee }`, dès que le tour dit que le serveur la fait, ou qu'elle attend derrière une autre, d'où qu'on l'ait
     * acceptée. Rend `{ record, denied, stopped, failed, error }`.
     */
    async duTour({ view, request, tourId, talkId, signal, quitter = SANS_FIN, prise = () => ({ acceptee: SANS_FIN, rangee: SANS_FIN }), fromStudio = false, words = '', purpose = '' }) {
      view.generation = true;
      const place = view.generations,
        cle = appelDe(request),
        auStudio = fromStudio && Boolean(studio()?.accepts?.(verbeDe(request))),
        finie = finiePar(quitter),
        repondre = (corps, options) => api(`tours/${tourId}/reponse`, { requestId: request.requestId, ...corps }, options);
      const sien = suivreIci(cle);
      let cadres = preparer(place, cle, request),
        relais = null;
      quandBouge();
      /** Le tour l'attend encore, ou de nouveau : un réglage a changé entre-temps, ou elle n'a pas pu partir. */
      async function redemandee() {
        const { attente } = await (await api(`tours/${tourId}`)).json();
        return attente?.requestId === request.requestId && attente.autoAllow !== true;
      }
      async function accepter(permission, rangee) {
        const { approvalToken, cloud } = request,
          envoi = new AbortController(),
          laisser = () => envoi.abort();
        rangee.addEventListener('abort', laisser, { once: true });
        try {
          return await (
            await repondre({ decision: 'execute', permission, approvalToken, ...(cloud ? { cloudAgreement: cloud.agreement } : {}) }, { signal: envoi.signal })
          ).json();
        } catch (erreur) {
          // Derrière une autre, le serveur ne répondrait qu'à son départ : elle se suit par la file, sans tenir cette demande
          // ouverte. (Le navigateur n'en tient que six : la page ne pourrait plus rien dire au serveur.)
          if (envoi.signal.aborted) return travailDe(api, request, talkId, signal, { enFile: true, redemandee, finie });
          if (await placeDe(api, cle, signal)) throw CONFIEE;
          throw erreur;
        } finally {
          rangee.removeEventListener('abort', laisser);
        }
      }
      async function uneFois() {
        const { acceptee, rangee } = prise(request),
          arret = AbortSignal.any([signal, quitter]);
        let permission = request.autoAllow === true ? '' : 'once';
        // Le remplacement d'un personnage : le Studio écrit d'abord son prompt.
        if (!permission && auStudio && request.scene) {
          await revenir(talkId, arret);
          await studio().propose(request, arret, { said: words, purpose });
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
            signal: arret,
            acceptee,
            redessiner: () => (cadres = preparer(place, cle, request)),
            dansLeStudio: auStudio ? retrait => revenir(talkId, retrait) : null,
            dit: words,
          });
          if (reponse === 'refuser') return { refusee: true };
          // Acceptée d'une autre fenêtre : on la suit, sans répondre une seconde fois.
          if (reponse === 'ailleurs') permission = '';
        }
        relais = relaisDe(request, talkId, auStudio);
        return mener({
          ...commun,
          place,
          cadre: celleDe(cadres, request),
          request,
          talkId,
          signal,
          finie,
          dire: relais.avance,
          // Partie seule : le serveur la lance de lui-même, la page ne lui répond rien.
          partir: () => (permission ? accepter(permission, rangee) : travailDe(api, request, talkId, signal, { redemandee, finie })),
        });
      }
      for (;;) {
        let fin;
        try {
          fin = await uneFois();
        } catch (erreur) {
          if (erreur === CONFIEE) {
            void attendre({ view, appel: request.call, forme: formeDeLaDemande(request), nombre: nombreDe(request), talkId, depuis: request.series?.index });
            return {};
          }
          // Vous avez écrit autre chose : refusée sans un mot, comme le serveur l'a fait.
          if (quitter.aborted && !signal.aborted && !relais) {
            sien.finie = true;
            vider(place, cle);
            return {};
          }
          // Elle attend toujours votre réponse : rien n'est parti, sa demande revient, et dit pourquoi.
          if (!signal.aborted && (erreur?.held || (relais && (await redemandee().catch(() => false))))) {
            relais = null;
            Object.assign(request, { autoAllow: false, askedAgain: Boolean(erreur.held), refus: erreur.held ? '' : erreur.message });
            celleDe(cadres, request).etat('vide');
            cadres = preparer(place, cle, request);
            continue;
          }
          fin = signal.aborted ? { arretee: true } : { erreur: erreur.message };
        }
        sien.finie = true;
        // Sortie de la file, ou perdue de vue : la fin du tour dit pourquoi ; sans raison, elle s'en va sans un mot.
        if (fin.retiree || (fin.perdue && quitter.aborted)) {
          fin = { erreur: (await saFin(quitter))?.erreur ?? '' };
          if (!fin.erreur) {
            lacher(place, cle, sien);
            relais?.fini({ stopped: true });
            return {};
          }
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
      const sien = suivreIci(cle);
      let fin;
      quandBouge();
      try {
        fin = await mener({ ...commun, place, cadre, request, talkId, signal, partir, dire });
      } catch (erreur) {
        fin = { erreur: erreur.message };
      }
      sien.finie = true;
      // Arrêtée là-bas : rien à en garder ici, sauf une dépense.
      return fin.arretee && !fin.record && !fin.depense ? { stopped: true } : conclure({ place, cle, cadre, request, talkId, fin });
    },

    /** L'image d'un personnage qu'Axolithe vient de faire, avant de le mettre dans la vidéo : `ok`, `again` ou `cancel`. */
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
     * Le serveur a écrit le résultat de l'appel `appel` ; sans résultat, il l'a retiré de la conversation. Vrai : l'écran le montre
     * déjà, ou va le montrer. Faux : cette page ne la suit pas (ou plus : retirée de la file ; refaite d'une autre fenêtre), la
     * conversation est à redessiner.
     */
    recu(appel, resultat = null) {
      aRevoir.delete(appel);
      const sien = suivis.get(appel);
      if (!sien) return false;
      if (!resultat && sien.lacher && !sien.finie) {
        sien.lacher();
        return true;
      }
      const { status, asked } = lire(resultat?.content);
      if (Number.isInteger(asked)) sien.total = Math.max(sien.total, asked);
      const plusIci = !resultat || (sien.oubli ? ['denied', 'cancelled'].includes(status) : sien.finie && status === 'queued');
      if (!plusIci) return true;
      suivis.delete(appel);
      sien.oubli?.abort();
      return false;
    },
    /** La réponse est finie : les prises d'une série qui ne viendront pas laissent leur place ; ce qui attend dans la file, non. */
    finir: view => vider(view.generations, undefined, appel => Boolean(suivis.get(appel)?.oubli) && !suivis.get(appel).finie),
    /**
     * La réponse finie, sa conversation (`messages`) dit-elle d'une création autre chose que la page ? Arrêtée trop tard, elle est
     * quand même faite ; perdue de vue (Axolithe arrêté net), elle garde de quoi se refaire. Vrai : elle est à redessiner.
     */
    aRedessiner: messages =>
      messages
        .filter(message => message?.role === 'tool' && aRevoir.has(message.tool_call_id))
        .map(message => {
          const appel = message.tool_call_id,
            { place, dite } = aRevoir.get(appel),
            { etat, prises } = creationGardee({ id: appel }, message),
            montrees = cadresDe(place, appel).filter(cadre => cadre.element.dataset.etat === 'faite').length;
          aRevoir.delete(appel);
          return prises.length > montrees || (!dite && Boolean(etat));
        })
        .includes(true),
  };
}
