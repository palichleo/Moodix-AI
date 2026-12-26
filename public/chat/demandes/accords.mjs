/**
 * Les autorisations : Axolithe veut lancer une commande, écrire ou lire un fichier, lire une page ou chercher sur le web.
 * Ce qu'il veut faire est montré tel quel ; dessous, pourquoi il le demande. Trois réponses : Autoriser, Refuser, ou
 * toujours, pour ce projet. « Continuer ? » suit le même chemin quand la réponse s'allonge, mais c'est une question : elle prend
 * la place de la saisie (question.mjs).
 *
 * La demande vient du serveur (`kind: 'accord'` ou `'continuer'` dans l'attente du tour), la réponse y repart
 * (`{accord: {id, choix}}`) : lui seul retient un « toujours ».
 */
import { blocDeDemande } from './bloc.mjs';
import { compte, visible } from './mots.mjs';
import { blocDeQuestion } from './question.mjs';
import { estUnRangement, phraseDuRangement, rangementDit } from './rangement.mjs';

const RETENU = 'retenu pour ce projet, dans toutes ses conversations';
/** Ce que « toujours » retient, en entier : le site, le dossier. */
const retenuDit = (sur = '') => (sur ? `${visible(sur)} : ${RETENU}` : RETENU[0].toUpperCase() + RETENU.slice(1));

/** Qui demande : le nom du sous-agent, sinon '' (Axolithe lui-même). */
export const quiDemande = demande => (typeof demande?.qui === 'string' ? demande.qui.trim() : '');

/** Toute la demande en une question, lue à voix haute. */
export function titreDe(demande) {
  if (demande.kind === 'continuer') return 'Continuer ?';
  if (estUnRangement(demande)) return 'Autoriser ce rangement ?';
  switch (demande.genre) {
    case 'commande':
      return 'Autoriser cette commande ?';
    case 'web':
      return 'Autoriser la lecture de cette page ?';
    case 'recherche':
      return 'Autoriser cette recherche ?';
    // Chercher dans vos conversations, ou en ouvrir une : le serveur dit ses phrases (titre, pourquoi, toujoursDit).
    case 'conversations':
      return String(demande.titre ?? '');
    case 'envoi':
      return 'Autoriser l’envoi de ces fichiers ?';
    case 'lecture':
      return demande.lieu === 'partout' ? 'Autoriser la lecture sur tout l’ordinateur ?' : 'Autoriser la lecture de ce fichier ?';
    default:
      return demande.lieu === 'partout' ? 'Autoriser l’écriture sur tout l’ordinateur ?' : 'Autoriser l’écriture de ce fichier ?';
  }
}

const VERBES = { commande: 'Lancer', web: 'Lire', lecture: 'Lire', recherche: 'Chercher' };
/** Les icônes de la trace (trace/etapes.mjs), pour un sous-agent : sa ligne porte déjà le signe « À vous ». */
const ICONES = { commande: 'lance', web: 'web', lecture: 'lit', recherche: 'web' };

/** Des fichiers à lire un par un par le modèle en ligne : combien partent, et d'où (la bulle : tout le chemin). */
function envoiDit({ fichiers, detail = '' }) {
  const dossier = String(detail).split(/[\\/]/).filter(Boolean).at(-1) ?? '',
    nomme = dossier && dossier !== '.';
  return {
    verbe: 'Envoyer',
    lignes: [`${compte(fichiers, 'fichier')}${nomme ? ` de « ${visible(dossier)} »` : ''} au modèle en ligne`],
    mono: false,
    ...(nomme && dossier !== detail ? { bulle: visible(detail) } : {}),
  };
}
/** Ce qu'il veut faire, et sur quoi : `{verbe, lignes, mono}`. Rien n'y est résumé ; un rangement se compte, ses lignes suivent. */
export function objetDe(demande) {
  if (estUnRangement(demande)) return rangementDit(demande);
  if (demande.genre === 'envoi') return envoiDit(demande);
  // D'une page, l'adresse entière : le site seul ne dit pas ce qui est lu.
  const objet = String((demande.genre === 'web' && demande.adresse) || demande.detail || '').replace(/\s+$/, '');
  const conversations = demande.genre === 'conversations',
    verbe = conversations ? (demande.ouvre ? 'Lire' : 'Chercher') : (VERBES[demande.genre] ?? 'Écrire');
  return { verbe, lignes: objet.split(/\r\n|\r|\n/).map(visible), mono: !conversations && demande.genre !== 'recherche' };
}

/**
 * Ce qui sera écrit, d'après le serveur (`write` : le contenu ; `edit` : « - » ôtées, « + » ajoutées ; `move` : un déplacement
 * par ligne) ; rien sinon, ni pour un seul déplacement, déjà dit.
 */
export function ecritDe({ ecrit, outil, rangement }) {
  if (!ecrit || (outil === 'move' && (rangement?.total ?? 1) === 1)) return null;
  const vide = outil === 'edit' ? '(aucune ligne visible ne change)' : '(rien : le fichier sera vide)';
  return { lignes: ecrit.texte ? ecrit.texte.split('\n').map(visible) : [vide], reste: Number(ecrit.reste) || 0 };
}

/** Pourquoi il le demande. */
function raisonDite(demande) {
  // (Une commande lancée pour durer : ce qu'elle a de plus, après le reste.)
  if (demande.continue === true) return [raisonDite({ ...demande, continue: false }), 'Continuera après la réponse, jusqu’à ce que vous l’arrêtiez.'].filter(Boolean).join(' ');
  if (demande.kind === 'continuer') return `Axolithe a déjà répondu ${Number(demande.reponses) || 0} fois dans ce message.`;
  if (demande.genre === 'recherche') return 'Ces mots partent chez Exa.';
  if (demande.genre === 'conversations') return String(demande.pourquoi ?? '');
  switch (demande.raison) {
    case 'commande':
      // (Quand le serveur ne voit pas d'effacement, il peut y en avoir un : rien ne dit le contraire.)
      return `${objetDe(demande).lignes.length > 1 ? 'Peuvent' : 'Peut'} ${demande.supprime ? 'effacer' : 'modifier'} des fichiers.`;
    case 'dehors':
      return 'Il est hors du Workspace.';
    case 'sans-workspace':
      return 'Ce projet n’a pas de Workspace.' + (demande.unique ? ' L’accord vaut pour tout le projet.' : '');
    case 'adresse':
      return 'L’adresse a été écrite par le modèle.';
    case 'niveau':
      return 'Vous avez choisi « Toujours demander ».';
    case 'se-lance':
      // `.git`, `.vscode`, `.bashrc`… : git, l'éditeur ou le terminal s'en sert de lui-même.
      return 'Ce qui est écrit là peut se lancer tout seul, plus tard.';
    default:
      return '';
  }
}
/** La phrase sous la demande : qui la fait, quand c'est un sous-agent, et pourquoi. */
export function phraseDe(demande) {
  const qui = visible(quiDemande(demande));
  // Coupé avec Axolithe, il n'attend plus : c'est toute la réponse qui reprend, ou s'arrête là. (En fond, il demande lui-même, et dit
  // combien de réponses il a faites.)
  if (qui && demande.kind === 'continuer' && !demande.reponses) return `Le sous-agent « ${qui} » attendait votre accord quand Axolithe s’est fermé.`;
  // (D'un rangement, seulement ce qui compte pour répondre : ce qui se lance tout seul, un accord qui vaut plus que lui.)
  const range = estUnRangement(demande);
  return [qui && `Demandé par « ${qui} ».`, (!range || demande.raison === 'se-lance' || demande.unique) && raisonDite(demande), range && phraseDuRangement(demande)]
    .filter(Boolean)
    .join(' ');
}

/** Ce que « Toujours autoriser » retiendrait, d'après le serveur ; '' : il n'y en a pas. */
export function toujoursDit(demande) {
  if (demande.genre === 'conversations') return String(demande.toujoursDit ?? '');
  switch (demande.toujours) {
    case 'commande': {
      const { lignes } = objetDe(demande);
      // Plusieurs lignes ne reviennent jamais telles quelles.
      if (lignes.length > 1) return '';
      return lignes[0].length <= 32 ? `Toujours autoriser « ${lignes[0]} »` : 'Toujours autoriser cette commande';
    }
    case 'site':
      return 'Toujours autoriser ce site';
    case 'recherche':
      return 'Toujours autoriser les recherches';
    case 'ecriture-dedans':
      return 'Toujours autoriser dans le Workspace';
    case 'ecriture-dossier':
    case 'lecture-dossier':
      if (demande.raison === 'se-lance') return 'Toujours autoriser ce fichier';
      // (Son nom seul : le chemin est au-dessus, et entier dans la bulle.)
      return demande.dossier ? `Toujours autoriser dans « ${visible(demande.dossier.split(/[\\/]/).filter(Boolean).at(-1))} »` : '';
    default:
      return demande.toujours ? 'Toujours autoriser hors du Workspace' : '';
  }
}

const nomDe = demande => [visible(quiDemande(demande)), titreDe(demande)].filter(Boolean).join(' : ');
/** Une autorisation ; `choisir(choix, avant)` fait le geste d'un bouton. */
function blocDeLAccord(demande, { choisir, choisirUnDossier }) {
  const toujours = toujoursDit(demande);
  return blocDeDemande({
    nom: nomDe(demande),
    ...objetDe(demande),
    ecrit: ecritDe(demande),
    phrase: phraseDe(demande),
    marque: quiDemande(demande) ? (ICONES[demande.genre] ?? 'ecrit') : '',
    boutons: [
      { mot: 'Autoriser', sorte: 'oui', action: choisir('allow'), bulle: demande.unique ? retenuDit() : '' },
      { mot: 'Refuser', sorte: 'creux', action: choisir('deny') },
      ...(toujours ? [{ mot: toujours, sorte: 'doux', action: choisir('always'), bulle: retenuDit(demande.toujours === 'site' ? demande.detail : demande.dossier) }] : []),
      ...(demande.raison === 'sans-workspace' && choisirUnDossier ? [{ mot: 'Choisir un dossier à la place', sorte: 'doux', action: choisir('revoir', choisirUnDossier) }] : []),
    ],
  });
}
/** « Continuer ? » : vos mots y répondent aussi. Ils attendent déjà au serveur, qui les donne au modèle en continuant. */
const blocDeLaSuite = (demande, { choisir }) =>
  blocDeQuestion({
    nom: nomDe(demande),
    phrase: [`${phraseDe(demande)} ${titreDe(demande)}`],
    reponses: [
      { mot: 'Continuer', action: choisir('allow') },
      { mot: 'Arrêter', suite: 'Ce qui est fait le reste', sortie: true, action: choisir('deny') },
    ],
    enMots: choisir('allow'),
    arret: false,
  });

/**
 * `file` : ce qui vous attend (file.mjs) ; `repondre(tourId, id, choix)` envoie la réponse (`allow`,
 * `deny`, `always`, `revoir` : la juger de nouveau) ; `choisirUnDossier()` : vrai, le projet a maintenant un Workspace ;
 * `notice` dit une erreur.
 */
export function demandesDAccord({ file, repondre, choisirUnDossier = null, notice = () => {} }) {
  /** Chaque tour a au plus une demande : `tourId → l'identifiant de la sienne`. */
  const posees = new Map();

  function blocDe(tourId, demande) {
    let parti = false;
    /** `avant()` : ce qui se fait d'abord ; faux, rien ne part. */
    const choisir = (choix, avant = null) => async () => {
      if (parti) return;
      parti = true;
      bloc.occuper(true);
      try {
        if (!avant || (await avant())) return void (await repondre(tourId, demande.id, choix));
      } catch (erreur) {
        notice(erreur?.message ?? String(erreur));
      }
      parti = false;
      bloc.occuper(false);
    };
    const bloc = (demande.kind === 'continuer' ? blocDeLaSuite : blocDeLAccord)(demande, { choisir, choisirUnDossier });
    return bloc;
  }

  return {
    /** Le tour `tourId` attend l'accord `demande` ; redite, elle ne change rien. */
    montrer({ tourId, talkId, demande }) {
      if (demande?.kind !== 'accord' && demande?.kind !== 'continuer') return;
      if (posees.get(tourId) === demande.id && file.de(tourId)) return;
      posees.set(tourId, demande.id);
      file.poser(tourId, { talkId, demande, bloc: blocDe(tourId, demande) });
    },
    /** Le tour n'attend plus d'accord : répondu ici ou ailleurs, arrêté, fini. */
    retirer(tourId) {
      if (!posees.delete(tourId)) return;
      file.retirer(tourId);
    },
  };
}
