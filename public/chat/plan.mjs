/**
 * Le plan de travail qu'Axolithe s'est donné (l'outil `todowrite`) : à droite du fil, ses étapes, celle en cours allumée.
 * Long, les étapes déjà faites tiennent en une ligne.
 *
 * Il ne se montre que pendant la réponse dont il est le plan, pour la conversation à l'écran ; une page rechargée le
 * retrouve dans la réponse qu'elle reprend. Plusieurs conversations peuvent répondre à la fois : chacune garde le sien.
 * Il se retire quand la fenêtre ne lui laisse pas la place à droite du fil.
 *
 * Il vient du serveur (`taches` de la vue du tour : `{texte, etat}`, `etat` valant `a-faire`, `en-cours` ou `faite`).
 */
import { noeud } from '../composants/noeud.mjs';
import { signe } from '../composants/signe.mjs';

const ETATS = { 'a-faire': 'À faire', 'en-cours': 'En cours', faite: 'Faite' };
/** La largeur du plan, et la plus petite qui se lit encore. */
const LARGEUR = 238;
const LARGEUR_MIN = 160;
/** Au-delà, les étapes faites se résument. */
const LONG = 6;

/** Les étapes d'un plan venu du serveur qui ont leur forme. */
export function tachesLues(taches) {
  return (Array.isArray(taches) ? taches : [])
    .filter(tache => tache && typeof tache.texte === 'string' && tache.texte.trim() && ETATS[tache.etat])
    .map(tache => ({ texte: tache.texte.trim(), etat: tache.etat }));
}
/** Ce que le plan montre : ses étapes ; long, une seule ligne pour celles déjà faites en tête. */
export function lignesDuPlan(taches) {
  const reste = taches.findIndex(tache => tache.etat !== 'faite'),
    faites = reste < 0 ? taches.length : reste;
  return taches.length <= LONG || faites < 2 ? taches : [{ texte: `${faites} étapes faites`, etat: 'faite' }, ...taches.slice(faites)];
}

/**
 * Où il va, d'après la zone de lecture et la conversation dedans (leurs rectangles) : à 28 px de la droite et 30 px du
 * haut de la zone, à 16 px au moins de la conversation. Rien quand la place manque.
 */
export function placeDuPlan(zone, conversation) {
  const largeur = Math.min(LARGEUR, zone.right - 28 - conversation.right - 16);
  if (!(zone.width > 0) || largeur < LARGEUR_MIN) return null;
  return { left: Math.round(zone.right - 28 - largeur), top: Math.round(zone.top + 30), width: Math.round(largeur) };
}

/**
 * `zone` : la zone de lecture qui défile ; `messages` : la conversation dedans ; `montree(talkId)` dit si la conversation
 * `talkId` est à l'écran ; `attend(talkId)` : Axolithe y attend votre réponse.
 */
export function panneauDuPlan({ zone, messages, montree = () => true, attend = () => false, view = globalThis }) {
  const element = noeud('ol', { classe: 'plan defile', 'aria-label': 'Plan', hidden: true });
  /** Le plan de chaque réponse, `tourId → {tourId, talkId, taches}`, dans l'ordre de leur arrivée. */
  const plans = new Map();
  /** Celui qui est dessiné, sinon null ; Axolithe y attend-il votre réponse, son signe le dit. */
  let dessine = null,
    attendu = false;

  const boite = element => element.getBoundingClientRect?.() ?? { top: 0, right: 0, width: 0, height: 0 };
  /** Celui d'une réponse de la conversation à l'écran. */
  const aMontrer = () => [...plans.values()].find(plan => montree(plan.talkId)) ?? null;

  function placer() {
    if (!dessine) return;
    const place = placeDuPlan(boite(zone), boite(messages));
    element.hidden = !place;
    if (!place) return;
    for (const cote of ['left', 'top', 'width']) element.style[cote] = `${place[cote]}px`;
    element.style.maxHeight = `${Math.max(0, (zone.clientHeight ?? 0) - 60)}px`;
  }
  function ligne({ texte, etat }) {
    const ici = etat === 'en-cours',
      element = noeud(
        'li',
        { data: { etat }, 'aria-current': ici && 'step', 'aria-label': `${ETATS[etat]} : ${texte}` },
        ici && !attendu ? noeud('span', { classe: 'plan-ici' }) : signe(ici ? 'a-vous' : etat === 'faite' ? 'fait' : 'a-venir'),
        noeud('span', { texte }),
      );
    return element;
  }
  function dessiner() {
    dessine = aMontrer();
    attendu = Boolean(dessine && attend(dessine.talkId));
    element.hidden = !dessine;
    element.replaceChildren(...(dessine ? lignesDuPlan(dessine.taches).map(ligne) : []));
    placer();
  }
  /** Redessiné quand le plan à montrer change, quand c'est lui qui a changé (`tourId`), ou quand Axolithe vous attend. */
  function suivre(tourId = null) {
    const voulu = aMontrer();
    if (voulu !== dessine || (voulu && (voulu.tourId === tourId || Boolean(attend(voulu.talkId)) !== attendu))) dessiner();
  }

  /** Le plan de la réponse `tourId` ; une liste vide le retire. */
  function montrer({ tourId, talkId, taches }) {
    const lues = tachesLues(taches);
    // (Un plan qui change garde sa place parmi les autres.)
    if (lues.length) plans.set(tourId, { tourId, talkId, taches: lues });
    else plans.delete(tourId);
    suivre(tourId);
  }
  /** La réponse `tourId` est finie : son plan s'en va. Sans tour : tous. */
  function retirer(tourId) {
    if (tourId) plans.delete(tourId);
    else plans.clear();
    suivre();
  }

  const tailles = view.ResizeObserver ? new view.ResizeObserver(() => placer()) : null;
  tailles?.observe(zone);
  view.addEventListener?.('resize', placer);
  return {
    element,
    montrer,
    retirer,
    /** La conversation à l'écran a changé. */
    suivre() {
      suivre();
      placer();
    },
    placer,
    /** Tous (les essais). */
    plans: () => [...plans.values()],
  };
}
