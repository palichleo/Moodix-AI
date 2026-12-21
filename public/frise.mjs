/**
 * La frise d'un tour de Moodix (maquette « Moodix 2 », écrans MdCreation, MdModele et MdFin) : un trait par étape du
 * tour (il pense, lit, attend, génère), large comme ce qu'elle a duré.
 * - Toujours sur la ligne de « MOODIX », après un chevron (corrigé par Léo le 21/12 : rien en dessous, même pendant la
 *   réflexion) : pendant le tour, l'étape en cours bat et s'allonge, un trait pâle dit qu'il reste à venir. Un clic
 *   déplie la liste des étapes (son signe, son nom, ce qu'elle fait, son temps), pendant le tour comme après ; un autre
 *   la replie. Toute la réflexion y est : une pensée par ligne, qui s'estompe à droite quand elle est plus longue ; un
 *   clic l'ouvre sur place, en entier, sans rien redire de ce qui était lu.
 * - La carte de l'étape en cours (son signe, son verbe, ce qu'elle vise, son temps), au bas de la réponse (maquette
 *   MdAgent). Une pensée n'en a pas, ni une commande : elle a son bloc à elle dans le corps (commandes.mjs), posé par
 *   `placer` là où la réponse en est, qui reste. La carte ne redit pas ce qu'une carte de création montre déjà ; finie,
 *   elle reste jusqu'à l'étape suivante : rien ne saute pendant le tour.
 *
 * Les étapes viennent du serveur : la vue du tour pendant qu'il se fait (`etapes`, `etape`), puis `etapes` des messages
 * gardés quand la conversation est rouverte. Entre deux états du tour, la page ouvre elle-même une pensée quand la
 * réflexion du modèle commence, et la ferme quand ses mots commencent ; l'état suivant dit ce qu'il en est vraiment.
 * Sans étape (une conversation d'avant), il n'y a pas de frise.
 */
import { paragraphs } from './reflection.mjs';
import { wholeWhenCut } from './help-tips.mjs';
import { blocDeCommande } from './commandes.mjs';
import { blocDeCompaction } from './compaction.mjs';
import { motDeLIssue, motifDeLIssue } from './issue.mjs';
import { blocDePages, estUnePage, estUneRecherche, groupesDePages, raisonDite } from './web.mjs';

const NOMS = {
  pense: 'Pense',
  lit: 'Lit',
  attend: 'Attend',
  genere: 'Génère',
  // Les étapes de l'agent (20/12) : chercher des fichiers, en écrire, lancer une commande.
  cherche: 'Cherche',
  ecrit: 'Écrit',
  commande: 'Lance',
  // Moodix allège le contexte du modèle (21/12) : son bloc « Compact » dans le corps de la réponse (compaction.mjs).
  allege: 'Compact',
};
/** Le signe de chaque étape dans la liste (les symboles de index.html). */
const SIGNES = {
  pense: 'idea',
  lit: 'doc',
  attend: 'clock',
  genere: 'image',
  cherche: 'search',
  ecrit: 'edit',
  commande: 'terminal',
  allege: 'compact',
};

/** Le nom d'une étape, comme la frise et la liste le disent. */
export const nomDeLEtape = genre => NOMS[genre] ?? '';

/** Le même pour une étape, ou le mot qui dit comment elle a fini : « Refusé », « Échec », « Arrêté » (issue.mjs). */
const nomDit = etape => motDeLIssue(etape) || nomDeLEtape(etape.genre);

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
      ...(etape.compact && typeof etape.compact === 'object' ? { compact: etape.compact } : {}),
      ...(etape.web && typeof etape.web === 'object' ? { web: etape.web } : {}),
      ...(etape.recherche && typeof etape.recherche === 'object' ? { recherche: etape.recherche } : {}),
      ...(motDeLIssue(etape) ? { issue: etape.issue, code: etape.code } : {}),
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

/** Pourquoi elle n'a pas fait ce qu'elle devait : « code 1 », « délai dépassé », « Page introuvable (404) », ou rien. */
const motifDit = etape =>
  motifDeLIssue(etape) || (etape.issue === 'refuse' ? '' : raisonDite(etape.web?.erreur ?? etape.recherche?.erreur));

/** Ce que l'étape fait, en peu de mots : « Krea 2 », « 4 × Krea 2 », « PRISE 1, PRISE 2 » ; son motif d'abord. */
export const resumeDit = etape => [motifDit(etape), objetDit(etape)].filter(Boolean).join(' · ');
const objetDit = etape =>
  // (21/12) Une page du web lue : son titre et son site plutôt que son adresse.
  estUnePage(etape)
    ? [etape.web.titre, etape.web.site].filter(Boolean).join(' · ')
    : // (étape 2) Une recherche : ses sites et sa requête, « 6 sites · webview2 avif ».
      estUneRecherche(etape) && etape.recherche.resultats?.length
      ? (sites => `${sites} ${sites > 1 ? 'sites' : 'site'} · ${etape.recherche.requete}`)(
          new Set(etape.recherche.resultats.map(trouve => trouve.site)).size,
        )
      : etape.nombre > 1
      ? `${etape.nombre} × ${etape.resume}`.trim()
      : etape.resume;

/**
 * Ce que vise l'étape montrée sur sa carte. Une attente dit d'abord qui est attendu quand c'est vous (tours.mjs,
 * `etapeDite`) : « votre réponse · Krea 2 », l'accord d'un outil de l'agent, « votre accord · npm test ». Sinon
 * seulement ce qui est attendu : « son tour ».
 */
export const cibleDite = etape =>
  etape.genre === 'attend'
    ? [etape.accord ? 'votre accord' : etape.reponse ? 'votre réponse' : '', etape.resume].filter(Boolean).join(' · ')
    : resumeDit(etape);

/** Une commande sur plusieurs lignes tient sur une : la première, suivie de « … ». */
const surUneLigne = texte => {
  const [premiere, ...reste] = String(texte).trim().split('\n');
  return reste.length ? `${premiere.trimEnd()} …` : premiere;
};

/** La bulle d'un trait : « Génère · Krea 2 · 48 s ». Une pensée ne dit que son temps : son texte est sous la frise. */
export const bulle = etape =>
  [nomDit(etape), etape.genre === 'pense' ? '' : surUneLigne(resumeDit(etape)), dureeDite(etape.ms)].filter(Boolean).join(' · ');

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
 * La frise d'un tour. `pli` va sur la ligne de « MOODIX », `liste` sous elle, `carte` au bas de la réponse ; `element`
 * reste vide (gardé pour qui le place encore). `icon` dessine un signe par son nom ; `now` et `every` sont l'horloge
 * (les essais donnent la leur) ; `onChange` : la liste s'est dépliée ou repliée ; `placer(bloc)` met le bloc d'une
 * commande là où la réponse en est.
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
  placer = () => {},
  icone = () => Promise.resolve(null),
  // (21/12) Paramètres › Cloud, sur la clé d'Exa : le lien du bloc d'une recherche arrêtée par la limite gratuite.
  ouvrirExa = () => {},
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
    attendu = null, // la dernière attente de l'utilisateur : finie, la carte garde ses mots
    suivi = false, // le serveur dit les étapes de ce tour
    vivant = false,
    ouverte = false, // la liste est dépliée
    arreter = null,
    signeDeLaCarte = '';
  // Les blocs des commandes de ce tour, dans l'ordre où elles ont été lancées (pendant le tour seulement).
  const blocs = [];
  // Celles qui ont été refusées : elles n'ont pas de bloc.
  let refusees = 0;
  const lancees = () => finies.filter(etape => etape.genre === 'commande' && etape.issue !== 'refuse');
  // Les blocs « Compact » de ce tour, un par allègement du contexte, dans l'ordre (pendant le tour seulement).
  const compactions = [];
  // (21/12) Les blocs des pages du web de ce tour, un par suite de pages lues (pendant le tour seulement).
  const pages = [];
  // Des blocs relus lui ont été confiés (`tenir`) : au prochain état, ceux qui n'ont pas commencé s'en vont.
  let confies = false;
  // Les lignes de la liste déjà faites, par place : refaites chaque seconde, elles se replieraient sous le pointeur.
  const lignes = new Map();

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
  /**
   * Une étape dans la liste : son signe, son nom, ce qu'elle fait, son temps. `courante` : elle se fait encore, sa ligne
   * est refaite chaque seconde, elle n'a rien à ouvrir.
   */
  function rang(etape, courante = false) {
    const ligne = node('li', 'turn-row'),
      signe = node('span', 'turn-row-icon'),
      // Une pensée dont le texte dit plus que son résumé (une suite, ou une première ligne que le résumé a dû couper).
      // Une commande longue, ou sur plusieurs lignes, s'ouvre de même, telle qu'elle a été écrite.
      commande = etape.genre === 'commande',
      parties = commande ? [resumeDit(etape)] : paragraphs(etape.texte),
      plus = commande
        ? !courante && (etape.resume.includes('\n') || etape.resume.length > 160)
        : parties.length > 1 || (parties.length === 1 && parties[0].replace(/\s+/g, ' ') !== etape.resume),
      court = etape.genre === 'pense' ? etape.resume : surUneLigne(resumeDit(etape)),
      mots = plus ? node('button', 'turn-row-words is-more') : node('span', 'turn-row-words', court);
    ligne.setAttribute('data-kind', etape.genre);
    signe.append(icon(SIGNES[etape.genre]));
    ligne.append(signe, node('span', 'turn-row-name', nomDit(etape)), mots, node('span', 'turn-row-time', dureeDite(etape.ms)));
    if (plus) {
      // Tout son texte, sur une ligne qui s'estompe à droite ; un clic l'ouvre sur place, paragraphe par paragraphe :
      // ce qui était lu reste où il était, la suite se découvre dessous.
      let ouverte = false;
      const dire = () => {
        mots.setAttribute('aria-expanded', String(ouverte));
        const quoi = commande ? 'la commande' : 'la réflexion';
        mots.setAttribute('data-tip', ouverte ? `Replier ${quoi}` : `Lire toute ${quoi}`);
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
    // (21/12) Une page du web a son bloc dans le corps, comme une commande : pas de carte.
    const sansCarte = etape => ['pense', 'commande', 'allege'].includes(etape.genre) || estUnePage(etape) || estUneRecherche(etape),
      courante = vivant && enCours && !sansCarte(enCours) ? { ...enCours, ms: Math.max(0, now() - enCours.depuis), nombre: 1 } : null,
      // Une commande en cours a son bloc dans le corps : pas de carte en plus.
      faite =
        vivant && !courante && !(['commande', 'allege'].includes(enCours?.genre) || estUnePage(enCours) || estUneRecherche(enCours))
          ? montrees().findLast(faite => faite.genre !== 'pense')
          : null,
      derniere = faite?.genre === 'attend' && faite.resume === attendu?.resume ? { ...attendu, ...faite } : faite,
      etape = courante ?? (derniere && !sansCarte(derniere) ? derniere : null);
    carte.hidden = !etape;
    if (!etape) return;
    carte.setAttribute('data-kind', etape.genre);
    if (courante) carte.setAttribute('data-current', '');
    else carte.removeAttribute('data-current');
    if (signeDeLaCarte !== etape.genre) {
      signeDeLaCarte = etape.genre;
      carteSigne.replaceChildren(icon(SIGNES[etape.genre]));
    }
    carteVerbe.textContent = nomDit(etape);
    carteCible.textContent = cibleDite(etape);
    carteTemps.textContent = dureeDite(etape.ms);
  }
  /** Les commandes du tour pendant qu'il se fait : un bloc chacune, posé à sa place quand elle commence. */
  function suivreLesCommandes() {
    if (!vivant) return;
    const toutes = enCours?.genre === 'commande' ? [...lancees(), { ...enCours, ms: Math.max(0, now() - enCours.depuis), enCours: true }] : lancees();
    // Une commande qui attend encore votre accord n'a pas été lancée : son bloc s'en va (il revient, à la même place,
    // une fois l'accord donné), et une commande refusée n'en laisse pas.
    // Seulement pendant cette attente, ou quand un refus vient d'être dit : arrêté, le tour garde le bloc de la
    // commande qui tournait.
    const refus = finies.filter(etape => etape.genre === 'commande' && etape.issue === 'refuse').length;
    if (confies || (enCours?.genre === 'attend' && enCours.accord) || refus > refusees) for (const bloc of blocs.splice(toutes.length)) bloc.element.remove?.();
    refusees = refus;
    confies = false;
    toutes.forEach((etape, rang) => {
      if (!blocs[rang]) {
        blocs[rang] = blocDeCommande({ node, icon });
        placer(blocs[rang].element);
      }
      blocs[rang].dire({ commande: etape.resume, ms: etape.ms, enCours: Boolean(etape.enCours), issue: etape.issue, code: etape.code });
    });
  }
  /**
   * Les allègements du contexte du tour pendant qu'il se fait : un bloc « Compact » chacun, posé à sa place quand il
   * commence (un résumé) ou quand il est dit fini (Moodix seul, en un instant).
   */
  function suivreLesCompactions() {
    if (!vivant) return;
    const faites = finies.filter(etape => etape.genre === 'allege' && etape.compact);
    const toutes = enCours?.genre === 'allege' && enCours.compact ? [...faites, { ...enCours, enCours: true }] : faites;
    toutes.forEach((etape, rang) => {
      if (!compactions[rang]) {
        compactions[rang] = blocDeCompaction({ node, icon });
        placer(compactions[rang].element);
      }
      compactions[rang].dire(etape.compact, { enCours: Boolean(etape.enCours) });
    });
  }
  /**
   * (21/12) Les pages du web du tour pendant qu'il se fait : un bloc par suite de pages lues, posé à sa place quand la
   * première commence. Il travaille tant que la dernière suite n'est pas suivie d'autre chose qu'une réflexion ou
   * l'attente de votre accord.
   */
  function suivreLesPages() {
    if (!vivant) return;
    const groupes = groupesDePages([...finies, ...(enCours ? [{ ...enCours, enCours: true }] : [])]);
    const toujours =
      enCours && (estUnePage(enCours) || estUneRecherche(enCours) || enCours.genre === 'pense' || enCours.genre === 'attend');
    groupes.forEach((groupe, rang) => {
      if (!pages[rang]) {
        pages[rang] = blocDePages({ node, icon, icone, ouvrirExa });
        placer(pages[rang].element);
      }
      pages[rang].dire({
        pages: groupe.pages,
        enCours: Boolean(toujours) && rang === groupes.length - 1,
        requete: groupe.requete,
        recherche: groupe.recherche,
      });
    });
  }
  /** Une ligne de la liste, refaite seulement quand ce qu'elle dit change. */
  function ligneDe(etape, place) {
    const cle = [etape.genre, etape.ms, etape.resume, etape.nombre, etape.texte ?? '', etape.issue ?? '', etape.code ?? ''].join('\u0000'),
      faite = lignes.get(place);
    if (faite?.cle === cle) return faite.ligne;
    const ligne = rang(etape);
    lignes.set(place, { cle, ligne });
    return ligne;
  }
  function plier() {
    liste.hidden = !(ouverte && !pli.hidden);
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
    // Sur la ligne de « MOODIX », pendant le tour comme après ; la liste prête à se déplier.
    repliee.replaceChildren(...traits);
    element.hidden = true;
    pli.hidden = !traits.length;
    // L'étape en cours a sa ligne aussi, au temps qui passe (refaite chaque seconde : elle n'a rien à ouvrir).
    const enListe = enCours ? [...etapes, { ...enCours, ms: Math.max(0, now() - enCours.depuis), nombre: 1 }] : etapes;
    liste.replaceChildren(...enListe.map((etape, place) => (enCours && place === enListe.length - 1 ? rang(etape, true) : ligneDe(etape, place))));
    suivreLesCommandes();
    suivreLesCompactions();
    suivreLesPages();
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
    dessiner();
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
          ? {
              genre: etape.genre,
              resume: etape.resume ?? '',
              accord: etape.accord === true,
              reponse: etape.reponse === true,
              ...(etape.compact && typeof etape.compact === 'object' ? { compact: etape.compact } : {}),
              ...(etape.web && typeof etape.web === 'object' ? { web: etape.web } : {}),
              ...(etape.recherche && typeof etape.recherche === 'object' ? { recherche: etape.recherche } : {}),
              depuis: now() - (Number(etape.ms) || 0),
            }
          : null;
      if (enCours?.genre === 'attend') attendu = { resume: enCours.resume, accord: enCours.accord, reponse: enCours.reponse };
      battre();
      dessiner();
    },
    /**
     * Le bloc d'une commande (`commande`) ou d'un allègement (`allege`) que la page a dessiné en relisant la
     * conversation d'un tour qui se fait encore, dans l'ordre : la frise le tient comme si elle l'avait posé, au lieu
     * d'en faire un second quand le tour est repris.
     */
    tenir(genre, bloc) {
      (genre === 'allege' ? compactions : blocs).push(bloc);
      confies = true;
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
      // Les blocs de ses commandes gardent leur temps et leur issue ; une commande que le serveur n'a pas dite finie
      // tournait encore quand le tour s'est arrêté.
      const faites = lancees();
      blocs.forEach((bloc, rang) => {
        const faite = faites[rang];
        if (faite) bloc.dire({ commande: faite.resume, ms: faite.ms, issue: faite.issue, code: faite.code });
        else bloc.dire({ ms: enCours?.genre === 'commande' ? Math.max(0, now() - enCours.depuis) : null, issue: 'arrete' });
      });
      // Les blocs « Compact » prennent ce que dit l'étape finie : un résumé arrêté garde ce qu'il avait.
      finies
        .filter(etape => etape.genre === 'allege' && etape.compact)
        .forEach((etape, rang) => compactions[rang]?.dire(etape.compact));
      // Les blocs des pages se replient sur ce qui a été lu ; arrêté sans ses étapes, chacun s'arrête où il en était.
      const groupes = groupesDePages(finies);
      pages.forEach((bloc, rang) =>
        groupes[rang]
          ? bloc.dire({ pages: groupes[rang].pages, requete: groupes[rang].requete, recherche: groupes[rang].recherche })
          : bloc.arreter(),
      );
      vivant = false;
      // Arrêté pendant une pensée que le serveur n'a pas encore dite : elle reste, avec le temps qu'elle a pris.
      if (enCours?.genre === 'pense' && !Array.isArray(etapes)) locales.push({ genre: 'pense', ms: Math.max(0, now() - enCours.depuis), resume: '' });
      enCours = null;
      battre();
      dessiner();
    },
    /** Le texte des réflexions du tour jusqu'ici, dans l'ordre : la liste les donne en entier pendant le tour. */
    pensees(suite) {
      if (!Array.isArray(suite) || suite.join('\u0000') === textes.join('\u0000')) return;
      textes = suite;
      if (!liste.hidden) dessiner();
    },
    /** Les étapes montrées, regroupées (pour les essais). */
    etapes: montrees,
    /** Les blocs des commandes de ce tour (pour les essais). */
    blocs: () => blocs.map(bloc => bloc.element),
    /** Les blocs « Compact » de ce tour (pour les essais). */
    compactions: () => compactions,
    /** Les blocs des pages du web de ce tour (pour les essais). */
    pages: () => pages,
  };
}
