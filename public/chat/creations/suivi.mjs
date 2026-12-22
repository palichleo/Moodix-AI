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

/** Ce que cette adresse répond ; `null` quand le serveur ne répond pas : au prochain regard. */
const lu = async (api, adresse, signal) => {
  try {
    return await (await api(adresse, undefined, { signal })).json();
  } catch (erreur) {
    if (signal?.aborted) throw signal.reason;
    return null;
  }
};
const travailEnCours = (api, signal) => lu(api, 'tools/job', signal);
/** Ce travail est-il celui de cette demande ? Les images d'une série ont le même appel, chacune son rang. */
const est = (travail, { call, series }) =>
  Boolean(travail?.id) && travail.callId === call?.id && (travail.proposal?.series?.index ?? 1) === (series?.index ?? 1);

/** La place de cet appel dans la file : `{ id, etat, jobId, erreur }`, ou `null`. */
export async function placeDe(api, appel, signal) {
  const { elements = [] } = (await lu(api, 'file', signal)) ?? {};
  return elements.find(element => element.callId === appel) ?? null;
}
/** Les prises d'un appel, gardées par sa conversation, dans l'ordre où elles ont été faites. */
export async function prisesDe(api, conversation, appel, signal) {
  const { runs = [] } = (await lu(api, `gallery/${encodeURIComponent(conversation)}?images=0`, signal)) ?? {};
  return runs.filter(prise => prise.callId === appel).sort((une, autre) => String(une.createdAt).localeCompare(String(autre.createdAt)));
}
const saPrise = async (api, talkId, { call, series }, signal) =>
  (await prisesDe(api, talkId, call?.id, signal))[(series?.index ?? 1) - 1] ?? null;

/**
 * Le travail de `request` dans la conversation `talkId`, une fois parti. Dans la file, elle attend aussi longtemps qu'il
 * le faut. `redemandee()` : le serveur la redemande au lieu de la lancer. `null` : elle n'est jamais partie.
 */
export async function travailDe(api, request, talkId, signal, { redemandee = async () => false } = {}) {
  let seule = 0,
    enFile = false;
  while (seule < DEPART_MAX) {
    const travail = await travailEnCours(api, signal);
    if (est(travail, request)) return travail;
    const place = await placeDe(api, request.call?.id, signal);
    if (place?.etat === 'echec') throw new Error(place.erreur || PAS_PARTIE);
    if (!place) {
      // Partie et finie entre deux regards : sa prise le dit.
      const record = enFile ? await saPrise(api, talkId, request, signal) : null;
      if (record) return { id: '', state: 'done', record };
      if (await redemandee()) throw Object.assign(new Error(PAS_PARTIE), { held: true });
      seule += DEPART;
    }
    enFile ||= Boolean(place);
    await pause(place ? ATTENTE : DEPART, signal);
  }
  return null;
}

/**
 * Suit `travail` ; `dire({ fraction, mot, apercu, texte, temps })` à chaque pas. Rend `{ record, erreur, refaire,
 * arretee }` : sa prise, pourquoi elle a échoué, ce que le serveur propose à la place, arrêtée par vous.
 */
export async function jusquALaFin(api, travail, { request, talkId, signal, dire }) {
  const { id } = travail;
  while (!FINIS.includes(travail.state)) {
    dire(avanceeDe(travail));
    await pause(PAS, signal);
    const vu = await travailEnCours(api, signal);
    if (!vu) continue;
    // Finie entre deux regards, une autre a pris sa place : sa prise le dit.
    if (vu.id !== id) {
      const record = await saPrise(api, talkId, request, signal);
      return { record, erreur: record ? '' : 'La création suivie n’est plus là.' };
    }
    travail = vu;
  }
  return {
    record: travail.record ?? null,
    erreur: travail.error ?? '',
    refaire: travail.refaire ?? null,
    arretee: travail.state === 'cancelled',
  };
}
/** Où elle en est, pour son cadre (vivant/avancee.mjs) : tant qu'elle se charge, elle ne compte pas. */
export function avanceeDe({ fraction = null, phase, previewUrl = '', progress = '', elapsed = null }) {
  const compte = Number.isFinite(fraction) && phase !== 'chargement';
  return {
    fraction: compte ? fraction : null,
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
