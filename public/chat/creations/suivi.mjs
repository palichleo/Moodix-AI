/**
 * Une création que le serveur fait, suivie jusqu'à sa fin. La page ne fait que regarder : fermée, la création continue.
 */
/** Entre deux regards, en millisecondes : pendant qu'elle se fait, avant qu'elle ne parte, derrière une autre. */
const PAS = 600,
  DEPART = 400,
  ATTENTE = 1000;
/** Acceptée, et dans aucune file, elle a ce temps pour partir : le moteur démarre. */
const DEPART_MAX = 120_000;
const FINIS = ['done', 'error', 'cancelled'];
export const PAS_PARTIE = 'La création n’a pas pu partir.';
/** Sortie de la file sans s'être faite, et sans échec : quelqu'un l'a retirée. */
export const RETIREE = Symbol('retirée');
/** Laissée à la file en écrivant autre chose : le tour finit, elle se fait quand même. */
export const CONFIEE = Symbol('confiée');

/** Un moment, sauf si `signal` arrête tout. */
export const pause = (ms, signal) =>
  new Promise((suite, arret) => {
    if (signal?.aborted) return arret(signal.reason);
    const heure = setTimeout(() => {
      signal?.removeEventListener('abort', couper);
      suite();
    }, ms);
    function couper() {
      clearTimeout(heure);
      arret(signal.reason);
    }
    signal?.addEventListener('abort', couper, { once: true });
  });

/** Ce que cette adresse répond ; `undefined` quand le serveur ne répond pas : au prochain regard. */
const lu = async (api, adresse, signal) => {
  try {
    return await (await api(adresse, undefined, { signal })).json();
  } catch (erreur) {
    if (signal?.aborted) throw signal.reason;
    return undefined;
  }
};
const travailEnCours = (api, signal) => lu(api, 'tools/job', signal);
/** Ce travail est-il de l'appel de cette demande ? Les images d'une série ont le même, chacune son rang (`auRang`). */
const est = (travail, { call }) => Boolean(travail?.id) && travail.callId === call?.id;
const auRang = (travail, { series }) => (travail.proposal?.series?.index ?? 1) === (series?.index ?? 1);

/** La place de cet appel dans la file : `{ id, etat, jobId, erreur }`, `null` s'il n'y est pas, `undefined` : pas su. */
export async function placeDe(api, appel, signal) {
  const file = await lu(api, 'file', signal);
  return file && ((file.elements ?? []).find(element => element.callId === appel) ?? null);
}
/** Les prises d'un appel, gardées par sa conversation, dans l'ordre où elles ont été faites ; `undefined` : pas su. */
export async function prisesDe(api, talkId, appel, signal) {
  const gardees = await lu(api, `gallery/${encodeURIComponent(talkId)}?images=0`, signal);
  return gardees && (gardees.runs ?? []).filter(prise => prise.callId === appel).sort((une, autre) => String(une.createdAt).localeCompare(String(autre.createdAt)));
}
/** Celle de cette demande ; refaite, elle vient après celles que son appel avait `deja`. */
async function saPrise(api, talkId, { call, series, deja = 0 }, signal) {
  const prises = await prisesDe(api, talkId, call?.id, signal);
  return prises && (prises[deja + (series?.index ?? 1) - 1] ?? null);
}

/**
 * Le travail de `request` dans la conversation `talkId`, une fois parti. Dans la file (`enFile` : elle y est déjà), elle
 * attend aussi longtemps qu'il le faut ; `RETIREE` : elle en est sortie sans se faire. `redemandee()` : le serveur la redemande
 * au lieu de la lancer. `finie()` : la réponse qui la conduit est finie ; `CONFIEE` : elle l'a laissée à la file. `null` : elle
 * n'est jamais partie.
 */
export async function travailDe(api, request, talkId, signal, { redemandee = async () => false, enFile = false, finie = () => false } = {}) {
  let seule = 0,
    absente = 0;
  while (seule < DEPART_MAX) {
    const travail = await travailEnCours(api, signal);
    if (est(travail, request) && !FINIS.includes(travail.state)) return travail;
    const finit = finie(),
      place = await placeDe(api, request.call?.id, signal);
    if (place?.etat === 'echec') throw new Error(place.erreur || PAS_PARTIE);
    // Un travail fini est le sien quand rien n'attend plus dans la file ; sinon, c'est celui d'avant, qu'elle refait.
    if (place === null && est(travail, request) && auRang(travail, request)) return travail;
    if (place && finit) return CONFIEE;
    // Partie et finie entre deux regards : sa prise le dit. (La suivante de sa série se fait peut-être déjà.)
    const ailleurs = place === null || est(travail, request),
      record = ailleurs && (enFile || finit) ? await saPrise(api, talkId, request, signal) : null;
    if (record) return { id: '', state: 'done', record };
    if (place === null) {
      if (await redemandee()) throw Object.assign(new Error(PAS_PARTIE), { held: true });
      // (Deux regards : du tour à la file, elle change de main.)
      if (record === null && ++absente > 1) {
        if (enFile) return RETIREE;
        if (finit) return null;
      }
      seule += DEPART;
    } else absente = 0;
    enFile ||= Boolean(place);
    await pause(place ? ATTENTE : DEPART, signal);
  }
  return null;
}

/**
 * Suit `travail` ; `dire({ fraction, mot, apercu, texte, temps })` à chaque pas. Rend `{ record, erreur, refaire,
 * arretee, part }` : sa prise, pourquoi elle a échoué, ce que le serveur propose à la place, arrêtée par vous, et où elle en
 * était alors, d'après le serveur. `finie()` : la réponse qui la conduit est finie ; `CONFIEE` : elle l'a laissée à la file en
 * chemin, pour répondre à un message.
 */
export async function jusquALaFin(api, travail, { request, talkId, signal, dire, finie = () => false }) {
  while (!FINIS.includes(travail.state)) {
    dire(avanceeDe(travail));
    await pause(PAS, signal);
    const vu = await travailEnCours(api, signal);
    if (vu === undefined) continue;
    if (vu?.id === travail.id) {
      travail = vu;
      if (finie() && !FINIS.includes(travail.state) && (await placeDe(api, request.call?.id, signal))) return CONFIEE;
      continue;
    }
    // Une autre a pris sa place, ou Axolithe a redémarré : sa prise dit si elle est faite ; sinon, la file la refait.
    const record = await saPrise(api, talkId, request, signal);
    if (record) return { record, erreur: '' };
    const suite = await travailDe(api, request, talkId, signal, { enFile: true, finie });
    if (!suite || typeof suite === 'symbol') return { record: null, erreur: 'La création suivie n’est plus là.', perdue: true };
    travail = suite;
  }
  return {
    record: travail.record ?? null,
    erreur: travail.error ?? '',
    refaire: travail.refaire ?? null,
    arretee: travail.state === 'cancelled',
    part: travail.part,
  };
}
/**
 * Une création payante arrêtée par vous : ce que le serveur dit de sa dépense quand elle était déjà partie (elle est payée
 * quand même) ; '' sinon. Il finit de l'arrêter pendant ce temps.
 */
export async function depenseArretee(api, { cloud, call }) {
  for (let regard = 0; cloud && regard < 12; regard++) {
    const travail = await travailEnCours(api);
    if (travail && !est(travail, { call })) return '';
    if (FINIS.includes(travail?.state)) return travail.cloud?.sent ? (travail.error ?? '') : '';
    await pause(DEPART / 2);
  }
  return '';
}
/** Où elle en est, pour son cadre (vivant/avancee.mjs) : tant qu'elle se charge, elle ne compte pas. */
export function avanceeDe({ fraction = null, phase, state = '', previewUrl = '', progress = '', elapsed = null }) {
  const compte = Number.isFinite(fraction) && phase !== 'chargement';
  return {
    fraction: compte ? fraction : null,
    // Ce qu'un arrêt garde : la création elle-même, pas la carte rendue ni le modèle de chat relancé.
    part: compte && state !== 'releasing' && state !== 'restarting' ? fraction : null,
    mot: compte ? '' : phase === 'creation' || phase === 'fin' ? 'En cours' : 'Chargement',
    apercu: previewUrl ?? '',
    texte: progress,
    temps: elapsed,
  };
}
const QUOI = { image: 'l’image', video: 'la vidéo', audio: 'le son', object: 'l’objet 3D' };
/** Ce que cette création attend : celle qui se fait, et sa conversation quand ce n'est pas `ici`. */
export async function apresQuoi(api, ici, titreDe) {
  const travail = await travailEnCours(api).catch(() => null),
    titre = travail?.conversationId && travail.conversationId !== ici ? titreDe(travail.conversationId) : '';
  return titre ? `Après ${QUOI[travail.media] ?? 'la création'} de « ${titre} »` : 'Après la création en cours';
}
/** L'arrête : en route, son travail ; dans la file, sa place. */
export async function arreter(api, { travail, appel }) {
  if (travail?.id) return void (await api('tools/cancel', { jobId: travail.id }));
  const place = await placeDe(api, appel);
  if (place?.jobId) await api('tools/cancel', { jobId: place.jobId });
  else if (place) await api('file/retirer', { id: place.id });
}
