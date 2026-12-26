/**
 * Les étapes d'un tour d'Axolithe (il pense, lit, cherche, écrit, lance, crée, attend) : ce que le serveur en garde, et
 * comment chacune se dit sur une ligne. Rien ici ne touche la page : `trace.mjs` dessine.
 *
 * Elles viennent du serveur : la vue du tour pendant qu'il se fait (`etapes`, `etape`), puis `etapes` des messages
 * gardés quand la conversation est rouverte.
 */
import { compte, jourDit, lieuxDits, OU_DIT, perdue, remplacee } from '../../memoire/mots.mjs';
import { ouvreUnTour } from '../../transcript.mjs';
import { tailles } from './jauge.mjs';
import { rangementDe, rangementDit } from './rangement.mjs';
import { estUnePage, estUneRecherche, raisonDite } from './web.mjs';

/** Chaque genre : son icône (`k-…`), et son verbe pendant, après, et quand il n'a pas eu lieu. */
const GENRES = {
  pense: ['pense', 'Pense', 'Pensé', 'Penser'],
  lit: ['lit', 'Lit', 'Lu', 'Lire'],
  cherche: ['cherche', 'Cherche', 'Cherché', 'Chercher'],
  ecrit: ['ecrit', 'Écrit', 'Écrit', 'Écrire'],
  commande: ['lance', 'Lance', 'Lancé', 'Lancer'],
  // Un programme laissé en marche, arrêté par le modèle : son résumé est la commande.
  arrete: ['carre', 'Arrête', 'Arrêté', 'Arrêter'],
  allege: ['allege', 'Allège', 'Allégé', 'Alléger'],
  genere: ['cree', 'Crée', 'Créé', 'Créer'],
  attend: ['', 'Attend', 'Attendu', 'Attendre'],
  montre: ['plein', 'Montre', 'Montré', 'Montrer'],
  // Des sous-agents travaillent pour lui : ils ont leurs lignes, elle n'en a pas.
  delegue: ['agents', 'Confie', 'Confié', 'Confier'],
  // Un outil qui n'existe pas : le modèle l'a appelé, rien n'a été fait.
  inconnu: ['lance', 'Appelle', 'Appelé', 'Appeler'],
  // La mémoire : ce qui était su en commençant, et ce que la réponse en a retenu.
  rappelle: ['signet', 'Rappelle', 'Rappelé', 'Rappeler'],
  retient: ['signet', 'Retient', 'Retenu', 'Retenir'],
};
const REGARDE = ['Regarde', 'Regardé', 'Regarder'],
  RANGE = ['Range', 'Rangé', 'Ranger'];
const IMAGE = /\.(?:png|jpe?g|webp|gif|bmp|avif)$/i;
/** Le signe d'une étape qui n'a pas fait ce qu'elle devait, par son `issue` au serveur. */
const SIGNES = { refuse: 'refuse', echec: 'rate', delai: 'rate', arrete: 'arrete' };
/** Ce qu'Axolithe attend quand ce n'est pas vous : seules ces attentes ont leur ligne, une fois finies. */
const PAS_VOUS = ['son tour', 'la fin de la création'];

export const estConnu = genre => Object.hasOwn(GENRES, genre ?? '');
/** Un fichier image que le modèle regarde. */
export const estUneImage = etape => etape?.genre === 'lit' && !etape.web && !etape.conversation && IMAGE.test(etape.resume ?? '');
/** Des références (« #ref1 ») ou des prises (« PRISE 3 », « Prise · son modèle ») qu'il regarde. */
const REGARDEES = /^(?:#(?:ref|img|vid)\d+|PRISE \d+|Prise(?: ·|$))/;
const estRegardee = etape => etape.genre === 'lit' && !etape.web && !etape.conversation && REGARDEES.test(etape.resume ?? '');

/** Une durée : « < 1 s », « 4 s », « 1 min 12 ». */
export function dureeDite(ms) {
  const secondes = Math.round((Number(ms) || 0) / 1000);
  return secondes < 1 ? '< 1 s' : tempsDit(ms);
}
/** Le temps d'une réponse, qui part de zéro : « 0 s », « 27 s », « 1 min 48 ». */
export function tempsDit(ms) {
  const secondes = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  return secondes < 60 ? `${secondes} s` : `${Math.floor(secondes / 60)} min ${String(secondes % 60).padStart(2, '0')}`;
}

const objet = valeur => (valeur && typeof valeur === 'object' && !Array.isArray(valeur) ? valeur : null);
const nombre = valeur => (Number.isInteger(valeur) && valeur >= 0 ? valeur : null);

/** Une étape venue du serveur, avec ce qui a la bonne forme ; rien si elle n'en a pas. */
export function etapeLue(etape) {
  if (!estConnu(etape?.genre)) return null;
  const lue = { genre: etape.genre, ms: Number.isFinite(etape.ms) && etape.ms >= 0 ? etape.ms : null, resume: typeof etape.resume === 'string' ? etape.resume : '' };
  for (const nom of ['texte', 'appel']) if (typeof etape[nom] === 'string' && etape[nom]) lue[nom] = etape[nom];
  for (const nom of ['compact', 'web', 'recherche', 'apercu', 'contenu']) if (objet(etape[nom])) lue[nom] = etape[nom];
  if (SIGNES[etape.issue]) Object.assign(lue, { issue: etape.issue, code: etape.code });
  // Une page ou une recherche ratée sans issue (une conversation d'avant) : son erreur le dit.
  const erreur = etape.web?.erreur ?? etape.recherche?.erreur;
  if (!lue.issue && typeof erreur === 'string' && erreur) lue.issue = /^the user did not allow/.test(erreur) ? 'refuse' : 'echec';
  if (nombre(etape.plus) !== null && nombre(etape.moins) !== null) Object.assign(lue, { plus: etape.plus, moins: etape.moins });
  if (Array.isArray(etape.appels)) lue.appels = etape.appels.filter(appel => typeof appel === 'string');
  return avecSaMemoire(lue, etape);
}
const avecTexte = valeur => typeof objet(valeur)?.id === 'string' && typeof valeur.texte === 'string';
/** Ce qu'une étape tient de la mémoire ; rien pour un rappel ou un souvenir qui n'a rien à montrer. */
function avecSaMemoire(lue, etape) {
  if (etape.genre === 'rappelle') {
    const souvenirs = Array.isArray(etape.souvenirs) ? etape.souvenirs.filter(avecTexte) : [];
    return souvenirs.length ? { ...lue, souvenirs } : null;
  }
  if (etape.genre === 'retient') {
    if (!avecTexte(etape.souvenir)) return null;
    for (const nom of ['fait', 'avant']) if (typeof etape[nom] === 'string' && etape[nom]) lue[nom] = etape[nom];
    return { ...lue, souvenir: etape.souvenir };
  }
  // Une recherche dans vos conversations, ou la lecture de l'une d'elles : elles à la place des sites.
  if (etape.genre === 'cherche' && Array.isArray(etape.conversations)) lue.conversations = etape.conversations.filter(objet);
  if (etape.genre === 'lit' && objet(etape.conversation)) lue.conversation = etape.conversation;
  return lue;
}

/** Les paragraphes d'une réflexion : un par ligne du modèle, aucun de vide. */
export const paragraphes = texte =>
  String(texte ?? '')
    .split(/\n+/)
    .map(part => part.trim())
    .filter(Boolean);
/** Le résumé qu'une réflexion a au serveur : sa première ligne, tenue sur une ligne, 160 caractères au plus. */
const resumeDePensee = texte => (paragraphes(texte)[0] ?? '').replace(/\s+/g, ' ').slice(0, 160);

/**
 * Les étapes d'une liste du serveur, chaque pensée avec son texte entier quand il est connu : celui, parmi `textes`
 * (dans l'ordre du tour), qui commence par son résumé.
 */
export function avecLeursTextes(etapes, textes = []) {
  const restants = textes.filter(texte => typeof texte === 'string' && texte.trim());
  return (Array.isArray(etapes) ? etapes : [])
    .map(etapeLue)
    .filter(etape => etape && (etape.ms !== null || etape.genre === 'delegue'))
    .map(etape => {
      if (etape.genre !== 'pense' || !etape.resume) return etape;
      const rang = restants.findIndex(texte => resumeDePensee(texte).startsWith(etape.resume));
      return rang < 0 ? etape : { ...etape, texte: restants.splice(rang, 1)[0] };
    });
}

/** Une page demandée, pas encore lue ; une recherche pas encore faite. */
const pasFaite = etape =>
  (estUnePage(etape) && !etape.web.titre && !etape.web.extrait && !etape.issue) || (estUneRecherche(etape) && etape.recherche.finie === false);
const meme = (a, b) =>
  a.genre === b.genre && (a.web ? a.web.adresse === b.web?.adresse : a.recherche?.requete === b.recherche?.requete);

/**
 * Les étapes telles que la frise les montre : des créations à la suite avec le même modèle n'en font qu'une, avec leur
 * nombre ; une page demandée puis lue après votre accord n'est là qu'une fois.
 */
export function regroupees(etapes) {
  const groupes = [];
  for (const [rang, etape] of etapes.entries()) {
    if (pasFaite(etape) && etapes.slice(rang + 1).some(suivante => meme(etape, suivante))) continue;
    const avant = groupes.at(-1);
    if (etape.genre === 'genere' && avant?.genre === 'genere' && avant.resume === etape.resume && !avant.issue && !etape.issue)
      groupes[groupes.length - 1] = { ...avant, ms: avant.ms + etape.ms, nombre: avant.nombre + 1, ...(etape.vivante ? { vivante: true } : {}) };
    else groupes.push({ ...etape, nombre: 1 });
  }
  return groupes;
}
/** Axolithe attend-il votre accord, ou votre réponse ? */
export const vousAttend = etape => etape?.genre === 'attend' && Boolean(etape.accord || etape.reponse);
/** Une ligne dans la trace ? Votre accord et votre réponse n'en laissent pas : la frise dit le temps qu'ils ont pris. */
/**
 * Le cadre d'une création qui attend derrière une autre dit « Après … » : pas de ligne seule sous lui, elle reste dans
 * la trace. (Sans appel : toutes les réponses en pause, rien d'autre ne le dit.)
 */
export const ditParSonCadre = etape => etape.genre === 'attend' && Boolean(etape.appel) && etape.resume === 'la fin de la création';
export const aSaLigne = etape => etape.genre !== 'delegue' && (etape.genre !== 'attend' || PAS_VOUS.includes(etape.resume));

const droit = chemin => chemin.replaceAll('\\', '/').replace(/\/+$/, '');
/** Un chemin entier : `D:\…`, `\\serveur\…`, `/…`. */
const ENTIER = /^(?:[a-z]:[\\/]|\\\\|\/)\S/i;
/** Au-delà, un chemin d'ailleurs perd son milieu : on lit son disque et sa fin. */
const CHEMIN_MAX = 44;
/**
 * Un fichier tel qu'il se lit : depuis le dossier où Axolithe travaille quand il est dedans (`css/style.css`) ; ailleurs, son
 * chemin, sans son milieu s'il est long (`C:\…\clients\tarifs.txt`). Son nom se voit toujours.
 */
export function cheminDit(chemin, dossier = '') {
  if (!ENTIER.test(chemin)) return chemin;
  const entier = droit(chemin),
    racine = droit(dossier),
    parts = entier.split('/');
  if (racine && `${entier}/`.toLowerCase().startsWith(`${racine}/`.toLowerCase())) return entier.slice(racine.length + 1) || parts.at(-1);
  // Un partage du réseau se nomme par sa machine et son dossier.
  const tete = entier.startsWith('//') ? 4 : 1;
  if (chemin.length <= CHEMIN_MAX || parts.length < tete + 3) return chemin;
  return [...parts.slice(0, tete), '…', ...parts.slice(-2)].join(chemin.includes('\\') ? '\\' : '/');
}
/** Une étape sur un fichier, avec ce que sa ligne en montre (`vise`) quand ce n'est pas son chemin entier. */
export function avecSonChemin(etape, dossier) {
  if (!etape || !['lit', 'cherche', 'ecrit', 'montre'].includes(etape.genre) || etape.web || etape.recherche) return etape;
  if (etape.conversations || etape.conversation) return etape;
  const range = rangementDe(etape);
  if (range) {
    const entier = rangementDit(range),
      vise = rangementDit({ ...range, de: cheminDit(range.de, dossier), vers: cheminDit(range.vers, dossier) });
    return vise === entier ? etape : { ...etape, vise };
  }
  const vise = cheminDit(etape.resume, dossier);
  return vise === etape.resume ? etape : { ...etape, vise };
}

/** Une commande sur plusieurs lignes tient sur une : la première, suivie de « … ». */
const surUneLigne = texte => {
  const [premiere, ...reste] = String(texte).trim().split('\n');
  return reste.length ? `${premiere.trimEnd()} …` : premiere;
};

/** Une ancienne conversation supprimée définitivement depuis : son étape garde sa place, sans rien d'elle. */
export const EFFACEE = 'conversation effacée';
export const effacee = etape => Boolean(etape.conversation?.effacee);

/** Ce que l'étape vise, sur une ligne. */
export function objetDit(etape) {
  if (etape.genre === 'retient') return etape.souvenir.texte;
  if (etape.genre === 'rappelle') return compte(etape.souvenirs.length);
  if (etape.conversations) return ['vos conversations', etape.resume.split(/\s+/).filter(Boolean).join(', ')].filter(Boolean).join(' : ');
  if (etape.conversation) return effacee(etape) ? EFFACEE : etape.conversation.titre || etape.resume;
  if (etape.genre === 'attend') return [etape.accord ? 'votre accord' : etape.reponse ? 'votre réponse' : '', surUneLigne(etape.resume)].filter(Boolean).join(' · ');
  if (etape.genre === 'allege') return 'la conversation';
  if (etape.genre === 'inconnu') return 'un outil qui n’existe pas';
  // La pensée qui s'écrit montre son dernier paragraphe : on suit où il en est.
  if (etape.genre === 'pense') return (etape.vivante ? paragraphes(etape.texte).at(-1) : '') || etape.resume || paragraphes(etape.texte)[0] || '';
  if (estUnePage(etape)) return [etape.web.titre, etape.web.site].filter(Boolean).join(' · ');
  if (estUneRecherche(etape)) return etape.recherche.requete;
  if (etape.nombre > 1) return `${etape.nombre} × ${etape.resume}`.trim();
  const range = rangementDe(etape);
  return surUneLigne(etape.vise ?? (range ? rangementDit(range) : etape.resume));
}

/** Combien de sites une recherche a trouvés : « 3 sites », « Aucun résultat ». */
function trouves(recherche) {
  const sites = new Set((recherche.resultats ?? []).map(trouve => trouve?.site).filter(Boolean)).size;
  return sites ? `${sites} ${sites > 1 ? 'sites' : 'site'}` : recherche.finie === false ? '' : 'Aucun résultat';
}
/** Ce qu'il en est d'une maquette montrée : « 3 défauts », « Aucun défaut », « Arrêtée », « Pas vérifiée ». */
function montree({ etat, defauts }) {
  if (etat === 'arretee') return 'Arrêtée';
  if (!Number.isInteger(defauts)) return 'Pas vérifiée';
  return defauts ? `${defauts} ${defauts > 1 ? 'défauts' : 'défaut'}` : 'Aucun défaut';
}
/** Ce qui est écrit au bout de la ligne : son temps, et ce qu'il faut savoir avant. */
function boutDit(etape) {
  const temps = etape.ms === null ? '' : dureeDite(etape.ms),
    avec = mot => [mot, temps].filter(Boolean).join(' · ');
  if (etape.vivante) return temps;
  if (etape.issue === 'refuse') return 'Refusé';
  if (etape.issue === 'delai') return avec('Délai dépassé');
  if (etape.issue === 'arrete') return avec('Arrêté');
  if (etape.issue) return etape.genre === 'inconnu' ? 'Échec' : avec('Échec');
  if (etape.genre === 'allege' && etape.compact) return tailles(etape.compact);
  // La mémoire dit où cela sert, et les conversations combien, ou de quand : pas un temps.
  if (etape.genre === 'retient') return etape.lieu ?? OU_DIT[etape.souvenir.ou] ?? '';
  if (etape.genre === 'rappelle') return lieuxDits(etape.souvenirs);
  if (etape.conversations) {
    const nombre = etape.conversations.length;
    return nombre ? `${nombre} ${nombre > 1 ? 'conversations' : 'conversation'}` : 'Aucune conversation';
  }
  if (etape.conversation) return effacee(etape) ? '' : jourDit(etape.conversation.le);
  if (estUneRecherche(etape)) return avec(trouves(etape.recherche));
  if (etape.genre === 'montre' && etape.apercu) return avec(montree(etape.apercu));
  if (etape.genre === 'ecrit' && etape.plus + etape.moins > 0) return [etape.plus && `+${etape.plus}`, etape.moins && `−${etape.moins}`].filter(Boolean).join(' ');
  return temps;
}

/**
 * Une étape sur sa ligne : `icone` ou `signe` (comment elle a fini, qui est attendu), `verbe`, `objet`, `entier` (son
 * chemin, quand `objet` ne le dit pas en entier), `bout`, `fort` (son bout se lit d'abord), `barre` (ce qui n'a pas eu
 * lieu) et `parti` (ce qu'elle visait n'existe plus).
 */
export function ligneDite(etape) {
  const [icone, fais, fait, faire] = GENRES[etape.genre],
    range = rangementDe(etape),
    [present, passe, infinitif] = range ? RANGE : estUneImage(etape) || estRegardee(etape) ? REGARDE : [fais, fait, faire],
    signe = etape.genre === 'attend' ? (vousAttend(etape) ? 'a-vous' : 'a-venir') : (SIGNES[etape.issue] ?? ''),
    perdu = etape.genre === 'retient' && perdue(etape);
  return {
    icone: signe ? '' : etape.web || etape.recherche ? 'web' : etape.conversation ? 'bulle' : icone,
    signe,
    verbe: perdu ? (remplacee(etape) ? 'Remplacé' : 'Oublié') : etape.avant ? 'Changé' : etape.vivante ? present : etape.issue === 'refuse' ? infinitif : passe,
    objet: objetDit(etape),
    entier: !etape.vise ? '' : range ? rangementDit(range) : etape.resume,
    bout: boutDit(etape),
    fort: Boolean(signe) && signe !== 'a-venir',
    barre: etape.issue === 'refuse' || perdu,
    parti: effacee(etape),
  };
}

/** Pourquoi elle n'a pas fait ce qu'elle devait, en peu de mots : « code 1 », « Page introuvable (404) », ou rien. */
export const motifDit = etape =>
  etape.issue === 'echec' && Number.isInteger(etape.code)
    ? `code ${etape.code}`
    : etape.issue && etape.issue !== 'refuse'
      ? raisonDite(etape.web?.erreur ?? etape.recherche?.erreur)
      : '';

/** Un trait de la frise : `pense` gris, `agit` blanc, `cree` ivoire, `attend` pointillé, `rate` coupé au milieu. */
export const traitDe = etape =>
  etape.issue ? 'rate' : etape.genre === 'pense' ? 'pense' : etape.genre === 'attend' ? 'attend' : etape.genre === 'genere' ? 'cree' : 'agit';
/** La bulle d'un trait : « Lancé · npm test · Échec · 2 s · code 1 ». Une pensée ne dit que son temps : son texte est dans la trace. */
export function bulle(etape) {
  const { verbe, objet: vise, bout } = ligneDite(etape);
  // (Un souvenir retenu n'a pas de temps : « Retenu · le site vouvoie ».)
  return [verbe, etape.genre === 'pense' ? '' : vise, etape.genre === 'retient' ? '' : bout, motifDit(etape)].filter(Boolean).join(' · ');
}

/** Les messages d'Axolithe du tour dont `depuis` est le premier, jusqu'au message suivant de l'utilisateur. */
export function messagesDuTour(messages, depuis) {
  const siens = [];
  for (let rang = depuis; rang < messages.length; rang++) {
    const message = messages[rang];
    if (rang > depuis && ouvreUnTour(message, rang, messages)) break;
    if (message?.role === 'assistant') siens.push(message);
  }
  return siens;
}
/**
 * Où en est un tour en cours dans la conversation relue : `debut` et `avant`, les étapes et le temps de ses blocs d'avant
 * (le bilan de chacun dit que la réponse continue, `suite`) ; `posees`, les étapes gardées en tout.
 */
export function departDuBloc(messages) {
  const dernier = messages.findLastIndex(ouvreUnTour);
  let debut = 0,
    avant = 0,
    change = false;
  for (let rang = dernier; rang >= 0; rang--) {
    const message = messages[rang];
    if (ouvreUnTour(message, rang, messages)) change = true;
    if (message?.role !== 'assistant') continue;
    if (change && !message.bilan?.suite) break;
    if (change) avant += message.bilan.ms ?? NaN;
    debut += message.etapes?.length ?? 0;
    change = false;
  }
  return { debut, avant, posees: debut + etapesDuTour(messages, dernier + 1).length };
}
/** Les étapes gardées de ce tour, dans l'ordre. */
export const etapesDuTour = (messages, depuis) =>
  messagesDuTour(messages, depuis).flatMap(message => (Array.isArray(message.etapes) ? message.etapes : []));
/** Ses sous-agents, dans l'ordre : `{appel, apres}`, l'appel qui a lancé chacun et combien d'étapes étaient faites. */
export function delegationsDuTour(messages, depuis) {
  let apres = 0;
  return messagesDuTour(messages, depuis).flatMap(message => {
    apres += Array.isArray(message.etapes) ? message.etapes.length : 0;
    return (message.tool_calls ?? []).filter(appel => appel?.function?.name === 'task' && appel.id).map(appel => ({ appel: appel.id, apres }));
  });
}
/** Les étapes avec celle des sous-agents, là où ils ont été lancés, quand le serveur ne l'a pas dite. */
export function avecDelegations(etapes, delegations) {
  if (!delegations.length || etapes.some(etape => etape?.genre === 'delegue')) return etapes;
  const suite = [...etapes];
  for (const { appel, apres } of [...delegations].reverse()) suite.splice(apres, 0, { genre: 'delegue', ms: null, resume: '', appels: [appel] });
  return suite;
}
/** Ses réflexions gardées, dans l'ordre : le texte entier de ses pensées. */
export const penseesDuTour = (messages, depuis) =>
  messagesDuTour(messages, depuis)
    .map(message => message.reasoning_content)
    .filter(texte => typeof texte === 'string' && texte.trim());
/** Son bilan (`{ms, lus, ecrits}`) : celui de son dernier message qui en a un. */
export const bilanDuTour = (messages, depuis) => messagesDuTour(messages, depuis).findLast(message => message.bilan)?.bilan ?? null;
