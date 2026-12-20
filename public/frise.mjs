/**
 * La frise d'un tour de Moodix (maquette « Moodix 2 », écrans MdCreation et MdFin) : un trait par étape du tour (il
 * pense, lit, attend, génère), large comme ce qu'elle a duré. Pendant le tour, l'étape en cours bat et s'allonge, et un
 * trait pâle dit qu'il reste à venir ; à la fin, la frise reste telle quelle.
 *
 * Les étapes viennent du serveur : la vue du tour pendant qu'il se fait (`etapes`, `etape`), puis `etapes` des messages
 * gardés quand la conversation est rouverte. Entre deux états du tour, la page ouvre elle-même une pensée quand la
 * réflexion du modèle commence, et la ferme quand ses mots commencent ; l'état suivant dit ce qu'il en est vraiment.
 * Sans étape (une conversation d'avant), il n'y a pas de frise.
 */
const NOMS = { pense: 'Pense', lit: 'Lit', attend: 'Attend', genere: 'Génère' };

/** Le nom d'une étape, comme la frise et la liste le disent. */
export const nomDeLEtape = genre => NOMS[genre] ?? '';

/** Une durée comme la maquette l'écrit : « 4 s », « 48 s », « 1 min 12 » ; sous la seconde, « < 1 s ». */
export function dureeDite(ms) {
  const secondes = Math.round((Number(ms) || 0) / 1000);
  if (secondes < 1) return '< 1 s';
  if (secondes < 60) return `${secondes} s`;
  return `${Math.floor(secondes / 60)} min ${String(secondes % 60).padStart(2, '0')}`;
}

/** Les étapes d'une liste venue du serveur qui ont leur forme. */
const lues = etapes =>
  (Array.isArray(etapes) ? etapes : [])
    .filter(etape => etape && NOMS[etape.genre] && Number.isFinite(etape.ms) && etape.ms >= 0)
    .map(etape => ({ genre: etape.genre, ms: etape.ms, resume: typeof etape.resume === 'string' ? etape.resume : '' }));

/**
 * Les étapes telles qu'on les montre : des créations qui se suivent avec le même modèle n'en font qu'une, avec leur
 * nombre. Une série de quatre images est une étape (« 4 × Krea 2 »), pas quatre.
 */
export function regroupees(etapes) {
  const groupes = [];
  for (const etape of lues(etapes)) {
    const avant = groupes.at(-1);
    if (etape.genre === 'genere' && avant?.genre === 'genere' && avant.resume === etape.resume) {
      avant.ms += etape.ms;
      avant.nombre += 1;
    } else groupes.push({ ...etape, nombre: 1 });
  }
  return groupes;
}

/** Ce que l'étape fait, en peu de mots : « Krea 2 », « 4 × Krea 2 », « PRISE 1, PRISE 2 ». */
export const resumeDit = etape => (etape.nombre > 1 ? `${etape.nombre} × ${etape.resume}`.trim() : etape.resume);

/** La bulle d'un trait : « Génère · Krea 2 · 48 s ». Une pensée ne dit que son temps : son texte est sous la frise. */
export const bulle = etape =>
  [nomDeLEtape(etape.genre), etape.genre === 'pense' ? '' : resumeDit(etape), dureeDite(etape.ms)].filter(Boolean).join(' · ');

/**
 * Les étapes du tour dont `depuis` est le premier message de Moodix, relues dans la conversation gardée : celles de
 * chacun de ses messages jusqu'au message suivant de l'utilisateur, dans l'ordre.
 */
export function etapesDuTour(messages, depuis) {
  const etapes = [];
  for (let rang = depuis; rang < messages.length; rang++) {
    const message = messages[rang];
    if (rang > depuis && message?.role === 'user' && !message.internal) break;
    if (message?.role === 'assistant' && Array.isArray(message.etapes)) etapes.push(...message.etapes);
  }
  return etapes;
}

/**
 * La frise d'un tour. `element` va sous la ligne de « MOODIX ». `now` et `every` sont l'horloge (les essais donnent
 * la leur).
 */
export function frise({
  node,
  now = () => globalThis.performance?.now?.() ?? Date.now(),
  every = (run, ms) => {
    const timer = globalThis.setInterval?.(run, ms);
    timer?.unref?.();
    return () => globalThis.clearInterval?.(timer);
  },
}) {
  const element = node('div', 'turn-steps');
  element.setAttribute('role', 'img');
  element.setAttribute('aria-label', 'Déroulé de la réflexion');
  element.hidden = true;

  let finies = [], // ce que le serveur a dit fini
    locales = [], // les pensées que la page a fermées depuis
    enCours = null, // { genre, resume, depuis }
    suivi = false, // le serveur dit les étapes de ce tour
    vivant = false,
    arreter = null;

  function trait(etape, courant) {
    const element = node('span', 'turn-step');
    element.setAttribute('data-kind', etape.genre);
    if (courant) element.setAttribute('data-current', '');
    element.setAttribute('data-tip', bulle(etape));
    // Large comme son temps, en millisecondes : la plus brève garde de quoi se voir, et seule, elle tient la ligne.
    element.style.flexGrow = String(Math.max(Math.round(etape.ms), 50));
    return element;
  }
  function dessiner() {
    const montrees = regroupees([...finies, ...locales]),
      traits = montrees.map(etape => trait(etape, false));
    let total = montrees.reduce((somme, etape) => somme + etape.ms, 0);
    if (enCours) {
      const ms = Math.max(0, now() - enCours.depuis);
      total += ms;
      traits.push(trait({ ...enCours, ms, nombre: 1 }, true));
    }
    // Ce qui reste à venir, tant que le tour se fait : un quart de ce qui est fait, deux secondes au moins.
    if (vivant && traits.length) {
      const reste = node('span', 'turn-step-ahead');
      reste.style.flexGrow = String(Math.max(2000, Math.round(total / 4)));
      traits.push(reste);
    }
    element.replaceChildren(...traits);
    element.hidden = !traits.length;
  }
  /** L'étape en cours s'allonge chaque seconde ; sans étape en cours, rien ne bouge. */
  function battre() {
    if (enCours && !arreter) arreter = every(dessiner, 1000);
    if (!enCours && arreter) {
      arreter();
      arreter = null;
    }
  }

  return {
    element,
    /** Ce que le serveur dit du tour : ses étapes finies, et celle en cours (`{genre, ms, resume}`) ou rien. */
    montrer(etapes, etape) {
      if (!Array.isArray(etapes)) return;
      suivi = vivant = true;
      finies = lues(etapes);
      locales = [];
      enCours = etape && NOMS[etape.genre] ? { genre: etape.genre, resume: etape.resume ?? '', depuis: now() - (Number(etape.ms) || 0) } : null;
      battre();
      dessiner();
    },
    /** La réflexion du modèle commence : une pensée est en cours, jusqu'à ses mots ou jusqu'à l'état suivant. */
    pense() {
      if (!suivi || !vivant || enCours) return;
      enCours = { genre: 'pense', resume: '', depuis: now() };
      battre();
      dessiner();
    },
    /** Ses mots commencent : la pensée en cours est finie. */
    reponse() {
      if (enCours?.genre !== 'pense') return;
      locales.push({ genre: 'pense', ms: Math.max(0, now() - enCours.depuis), resume: '' });
      enCours = null;
      battre();
      dessiner();
    },
    /** Le tour est fini, ou relu dans sa conversation : `etapes`, celles qu'il a gardées. */
    finir(etapes) {
      if (Array.isArray(etapes)) {
        finies = lues(etapes);
        locales = [];
      }
      vivant = false;
      // Arrêté pendant une pensée que le serveur n'a pas encore dite : elle reste, avec le temps qu'elle a pris.
      if (enCours?.genre === 'pense' && !Array.isArray(etapes)) locales.push({ genre: 'pense', ms: Math.max(0, now() - enCours.depuis), resume: '' });
      enCours = null;
      battre();
      dessiner();
    },
    /** Les étapes montrées, regroupées (pour la liste, et pour les essais). */
    etapes: () => regroupees([...finies, ...locales]),
  };
}
