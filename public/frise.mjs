/**
 * La frise d'un tour de Moodix (maquette « Moodix 2 », écrans MdCreation, MdModele et MdFin) : un trait par étape du
 * tour (il pense, lit, attend, génère), large comme ce qu'elle a duré.
 * - Pendant le tour : sous la ligne de « MOODIX » ; l'étape en cours bat et s'allonge, un trait pâle dit qu'il reste à
 *   venir. Sous la frise, la carte de l'étape en cours : son signe, son verbe, ce qu'elle vise, son temps à droite.
 *   Une pensée n'a pas de carte (son texte s'écrit sous la frise), et la carte ne redit pas ce qu'une carte de
 *   création montre déjà plus bas. L'étape finie, sa carte reste jusqu'à la suivante : rien ne saute pendant le tour.
 * - À la fin, et dans une conversation rouverte : repliée sur la ligne de « MOODIX », après un chevron. Un clic déplie
 *   la liste des étapes (son signe, son nom, ce qu'elle fait, son temps) ; un autre la replie. Une pensée plus longue
 *   que sa ligne s'y estompe à droite ; un clic l'ouvre sur place, en entier, sans rien redire de ce qui était lu.
 *
 * Les étapes viennent du serveur : la vue du tour pendant qu'il se fait (`etapes`, `etape`), puis `etapes` des messages
 * gardés quand la conversation est rouverte. Entre deux états du tour, la page ouvre elle-même une pensée quand la
 * réflexion du modèle commence, et la ferme quand ses mots commencent ; l'état suivant dit ce qu'il en est vraiment.
 * Sans étape (une conversation d'avant), il n'y a pas de frise.
 */
import { paragraphs } from './reflection.mjs';
import { wholeWhenCut } from './help-tips.mjs';

const NOMS = {
  pense: 'Pense',
  lit: 'Lit',
  attend: 'Attend',
  genere: 'Génère',
  // Les étapes de l'agent (20/12) : chercher des fichiers, en écrire, lancer une commande.
  cherche: 'Cherche',
  ecrit: 'Écrit',
  commande: 'Lance',
};
/** Le signe de chaque étape dans la liste (les symboles de index.html). */
const SIGNES = { pense: 'idea', lit: 'doc', attend: 'clock', genere: 'image', cherche: 'search', ecrit: 'edit', commande: 'terminal' };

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
    .map(etape => ({
      genre: etape.genre,
      ms: etape.ms,
      resume: typeof etape.resume === 'string' ? etape.resume : '',
      ...(typeof etape.texte === 'string' ? { texte: etape.texte } : {}),
    }));

/** Le résumé qu'une réflexion a au serveur : sa première ligne, tenue sur une ligne, 160 caractères au plus. */
const resumeDePensee = texte =>
  (paragraphs(texte)[0] ?? '').replace(/\s+/g, ' ').slice(0, 160);

/**
 * Chaque pensée avec son texte entier, quand il est connu : celui, parmi `textes` (dans l'ordre du tour), qui commence
 * par son résumé. Une pensée dont le texte n'a pas été gardé (un passage sans suite) n'a que son résumé.
 */
export function avecLeursTextes(etapes, textes) {
  const restants = (Array.isArray(textes) ? textes : []).filter(texte => typeof texte === 'string' && texte.trim());
  return lues(etapes).map(etape => {
    if (etape.genre !== 'pense' || !etape.resume) return etape;
    const rang = restants.findIndex(texte => resumeDePensee(texte).startsWith(etape.resume));
    return rang < 0 ? etape : { ...etape, texte: restants.splice(rang, 1)[0] };
  });
}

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

/**
 * Ce que vise l'étape montrée sur sa carte : une attente dit d'abord qui est attendu, « votre réponse · Krea 2 » ;
 * l'attente d'un accord de l'agent (`accord`), « votre accord · npm test ».
 */
export const cibleDite = etape =>
  etape.genre === 'attend' ? [etape.accord ? 'votre accord' : 'votre réponse', etape.resume].filter(Boolean).join(' · ') : resumeDit(etape);

/** La bulle d'un trait : « Génère · Krea 2 · 48 s ». Une pensée ne dit que son temps : son texte est sous la frise. */
export const bulle = etape =>
  [nomDeLEtape(etape.genre), etape.genre === 'pense' ? '' : resumeDit(etape), dureeDite(etape.ms)].filter(Boolean).join(' · ');

/** Les messages de Moodix du tour dont `depuis` est le premier, jusqu'au message suivant de l'utilisateur. */
function messagesDuTour(messages, depuis) {
  const siens = [];
  for (let rang = depuis; rang < messages.length; rang++) {
    const message = messages[rang];
    if (rang > depuis && message?.role === 'user' && !message.internal) break;
    if (message?.role === 'assistant') siens.push(message);
  }
  return siens;
}

/**
 * Les étapes du tour dont `depuis` est le premier message de Moodix, relues dans la conversation gardée : celles de
 * chacun de ses messages jusqu'au message suivant de l'utilisateur, dans l'ordre.
 */
export const etapesDuTour = (messages, depuis) =>
  messagesDuTour(messages, depuis).flatMap(message => (Array.isArray(message.etapes) ? message.etapes : []));

/** Les réflexions gardées de ce tour, dans l'ordre : le texte entier de ses pensées. */
export const penseesDuTour = (messages, depuis) =>
  messagesDuTour(messages, depuis)
    .map(message => message.reasoning_content)
    .filter(texte => typeof texte === 'string' && texte.trim());

/**
 * La frise d'un tour. `element` va sous la ligne de « MOODIX » (pendant le tour) et `carte` sous lui, `pli` sur cette
 * ligne (à la fin), `liste` sous elle. `icon` dessine un signe par son nom ; `now` et `every` sont l'horloge (les essais donnent la
 * leur) ; `onChange` : la liste s'est dépliée ou repliée.
 */
export function frise({
  node,
  icon = () => node('span'),
  now = () => globalThis.performance?.now?.() ?? Date.now(),
  every = (run, ms) => {
    const timer = globalThis.setInterval?.(run, ms);
    timer?.unref?.();
    return () => globalThis.clearInterval?.(timer);
  },
  onChange = () => {},
}) {
  const ligneDeTraits = () => {
    const ligne = node('div', 'turn-steps');
    ligne.setAttribute('role', 'img');
    ligne.setAttribute('aria-label', 'Déroulé de la réflexion');
    return ligne;
  };
  const element = ligneDeTraits(),
    repliee = ligneDeTraits(),
    pli = node('button', 'turn-fold'),
    chevron = node('span', 'turn-fold-chevron'),
    liste = node('ol', 'turn-list'),
    carte = node('div', 'turn-card'),
    carteSigne = node('span', 'turn-card-icon'),
    carteVerbe = node('span', 'turn-card-verb'),
    carteCible = node('span', 'turn-card-target'),
    carteTemps = node('span', 'turn-card-time');
  pli.type = 'button';
  pli.setAttribute('aria-label', 'Réflexion');
  chevron.append(icon('chevron'));
  pli.append(chevron, repliee);
  carte.setAttribute('role', 'group');
  carte.setAttribute('aria-label', 'Étape en cours');
  carte.append(carteSigne, carteVerbe, carteCible, carteTemps);
  // Une cible coupée par la largeur se lit en entier dans sa bulle.
  wholeWhenCut(carteCible);
  element.hidden = pli.hidden = liste.hidden = carte.hidden = true;

  let finies = [], // ce que le serveur a dit fini
    locales = [], // les pensées que la page a fermées depuis
    textes = [], // le texte entier des pensées du tour, quand il est connu
    enCours = null, // { genre, resume, depuis }
    suivi = false, // le serveur dit les étapes de ce tour
    vivant = false,
    ouverte = false, // la liste est dépliée
    arreter = null,
    signeDeLaCarte = '';

  const montrees = () => regroupees(avecLeursTextes([...finies, ...locales], textes));

  function trait(etape, courant) {
    const element = node('span', 'turn-step');
    element.setAttribute('data-kind', etape.genre);
    if (courant) element.setAttribute('data-current', '');
    element.setAttribute('data-tip', bulle(etape));
    // Large comme son temps, en millisecondes : la plus brève garde de quoi se voir, et seule, elle tient la ligne.
    element.style.flexGrow = String(Math.max(Math.round(etape.ms), 50));
    return element;
  }
  /** Une étape dans la liste : son signe, son nom, ce qu'elle fait, son temps. */
  function rang(etape) {
    const ligne = node('li', 'turn-row'),
      signe = node('span', 'turn-row-icon'),
      // Une pensée dont le texte dit plus que son résumé (une suite, ou une première ligne que le résumé a dû couper).
      parties = paragraphs(etape.texte),
      plus = parties.length > 1 || (parties.length === 1 && parties[0].replace(/\s+/g, ' ') !== etape.resume),
      mots = plus ? node('button', 'turn-row-words is-more') : node('span', 'turn-row-words', etape.genre === 'pense' ? etape.resume : resumeDit(etape));
    ligne.setAttribute('data-kind', etape.genre);
    signe.append(icon(SIGNES[etape.genre]));
    ligne.append(signe, node('span', 'turn-row-name', nomDeLEtape(etape.genre)), mots, node('span', 'turn-row-time', dureeDite(etape.ms)));
    if (plus) {
      // Tout son texte, sur une ligne qui s'estompe à droite ; un clic l'ouvre sur place, paragraphe par paragraphe :
      // ce qui était lu reste où il était, la suite se découvre dessous.
      let ouverte = false;
      const dire = () => {
        mots.setAttribute('aria-expanded', String(ouverte));
        mots.setAttribute('data-tip', ouverte ? 'Replier la réflexion' : 'Lire toute la réflexion');
      };
      mots.type = 'button';
      mots.append(...parties.map(part => node('p', '', part)));
      dire();
      mots.onclick = () => {
        ouverte = !ouverte;
        dire();
        onChange();
      };
    }
    return ligne;
  }
  /**
   * La carte de l'étape en cours ; entre deux étapes, celle qui vient de finir y reste, immobile, jusqu'à la suivante
   * ou jusqu'à la fin du tour. Une pensée n'en a pas.
   */
  function montrerLaCarte() {
    const courante = vivant && enCours && enCours.genre !== 'pense' ? { ...enCours, ms: Math.max(0, now() - enCours.depuis), nombre: 1 } : null,
      etape = courante ?? (vivant ? montrees().findLast(faite => faite.genre !== 'pense') : null) ?? null;
    carte.hidden = !etape;
    if (!etape) return;
    carte.setAttribute('data-kind', etape.genre);
    if (courante) carte.setAttribute('data-current', '');
    else carte.removeAttribute('data-current');
    if (signeDeLaCarte !== etape.genre) {
      signeDeLaCarte = etape.genre;
      carteSigne.replaceChildren(icon(SIGNES[etape.genre]));
    }
    carteVerbe.textContent = nomDeLEtape(etape.genre);
    carteCible.textContent = cibleDite(etape);
    carteTemps.textContent = dureeDite(etape.ms);
  }
  function plier() {
    const fini = !vivant && !pli.hidden;
    liste.hidden = !(fini && ouverte);
    pli.setAttribute('aria-expanded', String(!liste.hidden));
    pli.setAttribute('data-tip', liste.hidden ? 'Voir les étapes' : 'Replier les étapes');
  }
  function dessiner() {
    const etapes = montrees(),
      traits = etapes.map(etape => trait(etape, false));
    let total = etapes.reduce((somme, etape) => somme + etape.ms, 0);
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
    // Pendant le tour, sous la ligne de « MOODIX » ; fini, repliée sur cette ligne, sa liste prête à se déplier.
    element.replaceChildren(...(vivant ? traits : []));
    repliee.replaceChildren(...(vivant ? [] : traits));
    element.hidden = !vivant || !traits.length;
    pli.hidden = vivant || !traits.length;
    liste.replaceChildren(...(vivant ? [] : etapes.map(rang)));
    montrerLaCarte();
    plier();
  }
  /** L'étape en cours s'allonge chaque seconde ; sans étape en cours, rien ne bouge. */
  function battre() {
    if (enCours && !arreter) arreter = every(dessiner, 1000);
    if (!enCours && arreter) {
      arreter();
      arreter = null;
    }
  }
  pli.onclick = () => {
    ouverte = !ouverte;
    plier();
    onChange();
  };

  return {
    element,
    carte,
    pli,
    liste,
    /** Ce que le serveur dit du tour : ses étapes finies, et celle en cours (`{genre, ms, resume}`) ou rien. */
    montrer(etapes, etape) {
      if (!Array.isArray(etapes)) return;
      suivi = vivant = true;
      finies = lues(etapes);
      locales = [];
      enCours =
        etape && NOMS[etape.genre]
          ? { genre: etape.genre, resume: etape.resume ?? '', accord: etape.accord === true, depuis: now() - (Number(etape.ms) || 0) }
          : null;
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
    /**
     * Le tour est fini, ou relu dans sa conversation : `etapes`, celles qu'il a gardées ; `pensees`, le texte entier
     * de ses réflexions, dans l'ordre (chacun rejoint la pensée dont il est le début).
     */
    finir(etapes, pensees) {
      if (Array.isArray(etapes)) {
        finies = lues(etapes);
        locales = [];
      }
      if (Array.isArray(pensees)) textes = pensees;
      vivant = false;
      // Arrêté pendant une pensée que le serveur n'a pas encore dite : elle reste, avec le temps qu'elle a pris.
      if (enCours?.genre === 'pense' && !Array.isArray(etapes)) locales.push({ genre: 'pense', ms: Math.max(0, now() - enCours.depuis), resume: '' });
      enCours = null;
      battre();
      dessiner();
    },
    /** Les étapes montrées, regroupées (pour les essais). */
    etapes: montrees,
  };
}
