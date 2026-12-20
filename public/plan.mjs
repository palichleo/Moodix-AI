/**
 * Le plan de travail de Moodix AI (maquette « Moodix 2 », MdAgent et MdCreation ; 20/12) : en haut à droite de la zone
 * de lecture, à 28 px de ses bords, un petit cadre de 220 px qui liste les étapes que le modèle s'est données
 * (l'outil `todowrite`). Une étape faite est grise et barrée, son point plein ; celle en cours est plus appuyée, un
 * reflet y passe, son point blanc ; une étape à faire a un point vide. Le texte d'une étape va à la ligne, jamais
 * coupé ; trop long, le plan défile dans son cadre.
 *
 * Il ne se montre que pendant la réponse dont il est le plan, et seulement pour la conversation à l'écran : à la fin
 * de la réponse il s'en va, comme dans la maquette (MdFin n'en a pas). Une page rechargée pendant la réponse le
 * retrouve dans le tour qu'elle reprend. Comme les chapitres, il n'est que dans le Chat, et laissé de côté quand la
 * conversation ne lui laisse pas la place à sa droite.
 *
 * Le plan vient du serveur (`taches` de la vue du tour : `{texte, etat}`, `etat` valant `a-faire`, `en-cours` ou
 * `faite`). Rien ici ne regarde la capacité qui a offert l'outil.
 */

/** Ce qu'une étape est, dit au lecteur d'écran avant son texte. */
const ETATS = { 'a-faire': 'À faire', 'en-cours': 'En cours', faite: 'Faite' };

/** La largeur du cadre (la maquette), et la plus petite qui se lit encore. */
const LARGEUR = 220;
const LARGEUR_MIN = 160;

/** Les étapes d'un plan venu du serveur qui ont leur forme. */
export function tachesLues(taches) {
  return (Array.isArray(taches) ? taches : [])
    .filter(tache => tache && typeof tache.texte === 'string' && tache.texte.trim() && ETATS[tache.etat])
    .map(tache => ({ texte: tache.texte.trim(), etat: tache.etat }));
}

/**
 * Où va le cadre, d'après la zone de lecture et la conversation dedans (leurs rectangles) : à 28 px du haut et de la
 * droite de la zone, sans passer sur la conversation (16 px d'écart au moins). Rien quand la place manque.
 */
export function placeDuPlan(zone, conversation) {
  const largeur = Math.min(LARGEUR, zone.right - 28 - conversation.right - 16);
  if (!(zone.width > 0) || largeur < LARGEUR_MIN) return null;
  return { left: Math.round(zone.right - 28 - largeur), top: Math.round(zone.top + 28), width: Math.round(largeur) };
}

/**
 * Le cadre. `zone` : la zone de lecture qui défile ; `messages` : la conversation dedans ; `montree(talkId)` dit si la
 * conversation `talkId` est à l'écran.
 */
export function panneauDuPlan({ node, zone, messages, montree = () => true, view = globalThis }) {
  const element = node('ol', 'chat-plan');
  element.setAttribute('aria-label', 'Plan');
  element.hidden = true;
  /** Le plan montré : `{tourId, talkId, taches}` ; rien quand aucune réponse n'en a. */
  let enCours = null;

  const boite = element => element?.getBoundingClientRect?.() ?? { top: 0, right: 0, width: 0, height: 0 };

  function placer() {
    if (!enCours) return;
    const place = placeDuPlan(boite(zone), boite(messages));
    element.classList.toggle('is-cramped', !place);
    if (!place) return;
    element.style.left = `${place.left}px`;
    element.style.top = `${place.top}px`;
    element.style.width = `${place.width}px`;
    element.style.maxHeight = `${Math.max(0, (zone.clientHeight ?? 0) - 56)}px`;
  }

  function etape({ texte, etat }) {
    const ligne = node('li', 'chat-plan-item');
    ligne.dataset.etat = etat;
    if (etat === 'en-cours') ligne.setAttribute('aria-current', 'step');
    ligne.append(node('span', 'chat-plan-dot'), node('span', 'sr-only', `${ETATS[etat]} : `), node('span', 'chat-plan-text', texte));
    return ligne;
  }

  function dessiner() {
    const voir = Boolean(enCours) && montree(enCours.talkId);
    element.hidden = !voir;
    if (!voir) {
      element.replaceChildren();
      return;
    }
    element.replaceChildren(...enCours.taches.map(etape));
    placer();
  }

  /** Le plan de la réponse `tourId` ; une liste vide le retire. */
  function montrer({ tourId, talkId, taches }) {
    const lues = tachesLues(taches);
    enCours = lues.length ? { tourId, talkId, taches: lues } : null;
    dessiner();
  }

  /** La réponse `tourId` est finie : son plan s'en va. */
  function retirer(tourId) {
    if (!enCours || (tourId && enCours.tourId !== tourId)) return;
    enCours = null;
    dessiner();
  }

  const tailles = view.ResizeObserver ? new view.ResizeObserver(() => placer()) : null;
  tailles?.observe(zone);
  view.addEventListener?.('resize', placer);
  // La conversation montrée a changé : le plan suit celle à l'écran.
  return { element, montrer, retirer, suivre: dessiner, placer };
}
