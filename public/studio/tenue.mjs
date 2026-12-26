/**
 * À qui est le Studio : la conversation montrée, ou celle dont il tient un travail ; et pourquoi rien ne peut se créer maintenant.
 */
import { dossierIntrouvable } from '../dossier-modeles.mjs';
import { engineOnly } from '../missing-file.mjs';
import { BUSY_HERE } from './mots.mjs';

export function tenue(studio) {
  const { etat, blocked, shownConversation, shownProject, elsewhere, paying, missingFolder } = studio;
  // Les créations du Studio en route : laissées à la file du serveur, elles se font l'une après l'autre. `working` est celle
  // qui se fait, ou se prépare ; les autres attendent (la file les montre, en tête des Prises).
  const flights = new Set();
  /** Whether the Studio holds a work: a take being made, a proposal waiting, a character checked. */
  // (`settling`: a creation just over, until its take is on the screen of its own conversation, 0.6.87.)
  // (Pas une création du Chat qu'il suit, ni les siennes : elles sont à la file, la page reste libre.)
  const holds = () => Boolean((etat.working && !ownWork()) || etat.proposal || etat.checking || etat.ai || etat.settling);
  // Une création de la file (la sienne, ou celle du Chat montrée ici) : le panneau reste à l'utilisateur, qui prépare la
  // suivante. Pas une prise de la bobine, ni une proposition acceptée ici.
  const ownWork = () => Boolean(etat.working && (etat.working.flight || etat.working.chat));
  /** (0.6.466) Whether the form is held by what is being made: what the Chat or the Bobine makes is shown in it. */
  const locked = () => Boolean(etat.working) && !ownWork();
  /**
   * (0.6.175) Why a take of the Bobine cannot be created now, in the user's words; '' when it can. What
   * `generate` refuses: a creation under way here (the Studio's own, a take of the Chat it follows) or
   * just over, a work it holds in another conversation, what the page says (`blocked`: Axolithe
   * answering, an operation), and what greys « Générer » (`elsewhere`). Never the Bobine's own take
   * being made: it says that one itself.
   */
  function whyNot() {
    if (etat.working?.montage) return '';
    if (away()) return elsewhere() || 'Une création est en cours dans une autre conversation : attendez sa fin.';
    if (etat.working || etat.settling) return BUSY_HERE;
    return blocked() || elsewhere() || '';
  }
  /** The conversation the Studio works in, and its project: the page's, unless it holds a work of another. */
  const conversation = () => (etat.heldIn ? etat.heldIn.conversation : shownConversation());
  const project = () => (etat.heldIn ? etat.heldIn.project : shownProject());
  /** The page shows another conversation than the one whose work the Studio holds. */
  const away = () => Boolean(etat.heldIn) && etat.heldIn.conversation !== shownConversation();
  /** A work begins here, in the conversation shown (`id` once it has one): always on screen then. */
  // (0.6.466) A request of the queue, in its own: the conversation and the project it was asked in (D9).
  function holdAt(id = shownConversation(), where = shownProject()) {
    etat.heldIn = { conversation: id, project: where };
  }
  /** The work held here is over: left meanwhile, the Studio goes to the conversation shown. */
  function letGo() {
    if (!etat.heldIn || holds()) return;
    const left = away();
    etat.heldIn = null;
    if (left) studio.conversationChanged();
  }
  // A proposal of Axolithe is answered from its own mode: the others still work by hand.
  const answering = () => Boolean(etat.proposal && etat.proposal.mode === etat.mode && !etat.working);
  /** (Merged with 0.6.480) Why a request is not made, its model not on this computer (any more): its tile says it. */
  // (0.6.503) Its files all here, the engine of a new installation alone to fetch (engineOnly): what it lacks, as
  // the line of its « Télécharger » says it (absentGo). « Pas sur cet ordinateur » said a model that was. Its model
  // and what it lacks first: the tile of the window cuts its words at two lines.
  const notHere = (name, missing) =>
    folderGone(missing) ||
    (engineOnly(missing)
      ? `${name} : il manque le moteur de génération, téléchargez-le d’abord.`
      : `${name} n’est pas sur cet ordinateur : téléchargez-le d’abord.`);
  /**
   * The folder of the models not found (its disk unplugged), said in place of « n’est pas sur cet ordinateur »: the
   * model may well be the user’s, and nothing downloads until the folder is back. '' when it is there, or when the
   * engine alone lacks.
   */
  function folderGone(missing) {
    const path = missingFolder();
    return path && !engineOnly(missing) ? dossierIntrouvable(path) : '';
  }
  /** (0.6.466) The take of the Studio being made, as it was asked (lookNow); null otherwise. */
  function underWay() {
    return etat.working?.look ?? null;
  }
  // Hors de la file (une prise de la bobine en main, un modèle payant) : la carte, le Chat et les autres conversations
  // passent avant.
  const alone = () => Boolean(etat.bound || studio.current()?.cloud);
  /** Ce qui retient toute la page un instant (une conversation qui s'ouvre) ; le reste, la file l'attend. */
  const pageHeld = () => blocked(!alone());
  const elseHeld = () => (alone() ? elsewhere() || (etat.working ? '' : paying()) : '');
  /**
   * A creation as an input: its run, with its conversation when it is another of the project. (0.6.596) And the
   * take of a batch it stands for (`outputIndex`: one take of the Archives, Animer or Agrandir pressed on it): the
   * first picture of the run was taken in its place.
   */
  const outputSource = record => {
    // A file put on the screen, kept as a reference of the project (inspectFile).
    if (record.resource) return { resource: record.resource };
    const index = record.outputIndex > 0 ? { index: record.outputIndex } : {};
    return record.conversationId && record.conversationId !== conversation()
      ? { output: record.id, conversation: record.conversationId, ...index }
      : { output: record.id, ...index };
  };
  /**
   * The takes of the open conversation: the screen is that conversation's (16/11), with the settings
   * of its last take (adopt). The Sortie is the project's: every take of all its conversations, a new
   * conversation included.
   */
  const ownRuns = () => etat.runs.filter(record => !record.conversationId || record.conversationId === conversation());
  /** Where the creations shown come from: the conversation and its project. */
  const where = () => `${conversation()}|${project()}`;
  /** What names the conversation of the drafts: its identifier; a new one, by its project. */
  const draftKey = () => conversation() ?? 'new|' + project();
  return {
    flights, holds, ownWork, locked, whyNot, conversation, project, away, holdAt, letGo, answering, notHere, folderGone,
    underWay, pageHeld, elseHeld, outputSource, ownRuns, where, draftKey,
  };
}
