import { plateau } from './camera/plateau.mjs';
import { nearestFormat } from './formats.mjs';
import { bordsDuStudio } from './studio/bords.mjs';
import { creationEnCours } from './studio/encours.mjs';
import { BUSY_HERE, MODE_OF_VERB, PROPOSE } from './studio/mots.mjs';
import { mediaOf } from './studio/valeurs.mjs';
import { tenue } from './studio/tenue.mjs';
import { lumiere } from './studio/moodix/lumiere.mjs';
import { champs } from './studio/regler/champs.mjs';
import { dessiner } from './studio/ecran/dessiner.mjs';
import { brouillons } from './studio/brouillons.mjs';
import { priseDeLaBobine } from './studio/bobine/prise.mjs';
import { modeleEnMain } from './studio/regler/modele.mjs';
import { forme } from './studio/ecran/forme.mjs';
import { ligneDeCamera } from './studio/camera/ligne.mjs';
import { taille } from './studio/regler/taille.mjs';
import { loras } from './studio/regler/loras.mjs';
import { garder } from './studio/regler/garder.mjs';
import { formatEtTaille } from './studio/regler/format.mjs';
import { lignes } from './studio/regler/lignes.mjs';
import { ligneDuModele } from './studio/regler/ligne-du-modele.mjs';
import { cases } from './studio/saisie/cases.mjs';
import { retirees } from './studio/saisie/retirees.mjs';
import { pieces } from './studio/saisie/pieces.mjs';
import { lire } from './studio/lire.mjs';
import { reprendreUnePrise } from './studio/prises/reprendre.mjs';
import { regarder } from './studio/prises/regarder.mjs';
import { refilmer } from './studio/camera/refilmer.mjs';
import { prolonger } from './studio/suite/prolonger.mjs';
import { versions } from './studio/creation/versions.mjs';
import { agrandir } from './studio/suite/agrandir.mjs';
import { rangees } from './studio/saisie/rangees.mjs';
import { corriger } from './studio/moodix/corriger.mjs';
import { actionsDesPrises } from './studio/prises/actions.mjs';
import { retirer } from './studio/prises/retirer.mjs';
import { laBobine } from './studio/bobine/bobine.mjs';
import { avancement } from './studio/ecran/avancement.mjs';
import { mediaDeLEcran } from './studio/ecran/media.mjs';
import { enrichir } from './studio/saisie/enrichir.mjs';
import { menuDesPrises } from './studio/prises/menu.mjs';
import { moteur } from './studio/moteur.mjs';
import { boutonCreer } from './studio/ecran/bouton.mjs';
import { demande } from './studio/creation/demande.mjs';
import { repondre } from './studio/moodix/repondre.mjs';
import { barreDeLEcran } from './studio/ecran/barre.mjs';
import { scene } from './studio/ecran/scene.mjs';
import { panneauDeLaBobine } from './studio/bobine/panneau.mjs';
import { piedDuPrompt } from './studio/ecran/pied.mjs';
import { longueur } from './studio/regler/longueur.mjs';
import { formulaire } from './studio/ecran/formulaire.mjs';
import { touches } from './studio/touches.mjs';
import { proposer } from './studio/moodix/proposer.mjs';
import { suivreLeChat } from './studio/moodix/suivre.mjs';
import { suivreLaFile } from './studio/creation/suivre.mjs';
import { creer } from './studio/creation/creer.mjs';

/**
 * The Studio: the creation tools of the conversation, beside the chat. Four blocks that never
 * move, each in the colour of its function: Entrée (blue), the preview and « Générer » (red),
 * Réglages (green), Sortie (yellow). Image, Vidéo or Son is chosen at the top left.
 *
 * The user sets everything and « Générer » is the confirmation. Moodix AI may set the Studio
 * too: a creation it proposes in the chat comes here, its pointer sets what its workflow leaves
 * to the assistant, and it stops on « Générer »: the user's click is the answer.
 */
export function setupStudio({
  api,
  node,
  icon,
  notice,
  oublierAvis = () => {},
  assets,
  viewOutput,
  // (Léo, 22/12) « Archives du projet », at the head of the Prises.
  showArchives = () => {},
  // (0.6.897) « En faire un personnage », « En faire un lieu » of an image: its window opens on the sheet of the new one.
  castInWindow,
  // (0.6.907) The Distribution of the project in hand changed: the Archives paint the tiles of its images again.
  onCast = () => {},
  waitForModel,
  blocked,
  onChange,
  // The conversation the page shows: its id, or null before its first message or creation. The
  // Studio works in it, unless it holds a work of another one (`conversation()` below, 0.6.81).
  conversation: shownConversation = () => null,
  // The project of that conversation: its Sortie shows the creations of all its conversations.
  project: shownProject = () => 'inbox',
  // Tous les projets : la bobine montre des prises de n'importe lequel.
  projects = () => [],
  // An id for the conversation, created when it has none yet: a creation belongs to it.
  ensureConversation = async () => shownConversation(),
  // (0.6.81) A creation made here begins (its conversation) or ends (null): the page follows it,
  // whatever page the user opens meanwhile.
  onWork = () => {},
  // Whether a creation of its own may begin (0.6.90): false when the user said no to what it costs.
  mayBegin = () => true,
  // Why nothing can be made now, in the user's words: a work goes on in another conversation; ''.
  elsewhere = () => '',
  // Une création payante que le serveur fait et que cette page ne suit peut-être pas ; '' sans elle.
  paying = () => '',
  // The name of a conversation, said where the Studio is held by it.
  nameOf = () => '',
  // The moment Moodix AI sets the Studio begins (true) or ends (false).
  onLock = () => {},
  // Runs an approved proposal in the conversation and writes it there; the result of the
  // generation. Without it, the Studio follows the job itself and nothing is written.
  run = null,
  // Brings the Studio on screen: a proposal of Moodix AI arrives.
  reveal = () => {},
  // Stops the turn of the chat that a generation approved here belongs to.
  stopTurn = () => {},
  // Resolves once the page has stopped moving (a change of view): drawing the Studio again then
  // made the movement stutter.
  afterMove = () => Promise.resolve(),
  // The plateau of the camera (public/camera/plateau.mjs); a test gives its own.
  makePlateau = plateau,
  // The pace of what moves: 1 as it is seen, 0 at once (the tests).
  pace = 1,
  // The last generation left the card held (its engine did not say it let it go): « Libérer le GPU ».
  gpuBlocked = () => false,
  // Le dossier des modèles s'il manque (son disque débranché), '' sinon.
  missingFolder = () => '',
  // (0.6.456) What the generation that left it held said (its error): why it failed, under its screen.
  gpuError = () => '',
  // (0.6.463) Whether that generation made its take all the same (kept): the card alone is to free.
  gpuMade = () => false,
  recoverGPU = async () => {},
  // The mark of Moodix AI drawn with a mask of its own (app.js, moodixMark): it breathes.
  mark = null,
  // Faux pour un fichier déposé ou un modèle sans vision. Le mouvement reste alors à écrire.
  onAnimate = () => false,
  // (0.6.602) A take made here (its record): the pill of the conversation says it for a second.
  onMade = () => {},
  // (0.6.602) What the user looks at changed (a take clicked, a take of the bobine set in the panel): the context of
  // what is said to Moodix AI (looking()).
  onLooked = () => {},
  // (0.6.811) What its screen shows may have changed (a take, the bobine, a creation being made): what was looked at is
  // on it or no longer (showsLook()).
  onScreen = () => {},
  // (0.6.841) A take deleted (its record): what looked at it lets it go (its picture beside the dictation).
  onRemoved = () => {},
  // (0.6.540) « ‹ Chat » of the summary of a proposal: the Chat of the conversation (as « Chat » of the top bar).
  // Brings the Studio on screen (as « Studio » of the top bar does): a mode chosen from elsewhere.
  openStudio = () => {},
  // (0.6.552) The answer to the question of a proposal (askBox), sent as a message of its conversation.
  answer = () => {},
  // The take of the Chat being made in the conversation shown (0.6.96): { request, running, label,
  // fraction, preview, ended }, or null. Its other view, the Studio follows it (watch).
  making = () => null,
  // (0.6.253) Shows at once the bubble of a control (public/help-tips.mjs): « Générer » greyed and pressed says why.
  sayTip = () => {},
  // (0.6.452) The dictation (public/dictation.mjs): its microphone in the corner of the prompt, at the left of the
  // wand, which it never replaces; alone there in Son, which has no wand.
  dictation = null,
  // La file des créations du serveur (studio/file.mjs) ; sans elle, chaque création attend la fin de celle d'avant, ici.
  // `unknown()` : la création en cours que personne ne suit ici (Relancer, une page rechargée).
  file = null,
  unknown = () => null,
  // Son bloc, en tête des Prises (blocDeLaFile).
  queueBlock = null,
  // Ce qui dessine une création qui se fait : le métal et son pourcentage.
  enCours = creationEnCours,
}) {
  const $ = id => document.getElementById(id);
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms * pace));
  /** Ce que les parties du Studio changent et lisent ensemble. */
  const etat = {
    info: null,
    mode: 'image',
    runs: [],
    partialRuns: [], // Batches whose first output is gone can still be used by existing montage plans.
    nextTake: null, // the number the next take of the project will have (the server's counter)
    working: null, // { label, fraction, preview, controller | external, chat } while a generation runs
    busyDrawn: '', // why a work of the page greys « Générer », as last drawn (busyChanged)
    // A creation just over, its takes read again: the Studio still holds its conversation (holds),
    // or a status read meanwhile let it go (letGo) and its take went on the screen of the one shown.
    settling: false,
    releasing: null, // the chat model leaving the GPU, asked once the user sets the Studio
    enriching: false,
    extending: null, // the clip being continued
    // (0.6.256, lot 4) The take made larger or smoother on its own page (Agrandir, Interpoler): { verb, record,
    // workflow (the model chosen there), factor (the one chosen) }; its page is the one of its kind.
    finishing: null,
    // (0.6.256) The image « Animer » put as the start of a video: shown on the screen of Vidéo while it is its Début.
    animated: null,
    refilmId: null, // (0.6.240) the id of that clip when its camera is changed in place of being continued
    refilmGate: null, // (0.6.240) « Changer la caméra » lit or greyed in place, set with its button
    failure: '',
    billed: '', // (0.6.747) a CLOUD take billed more than agreed, said under the screen (studio-cloud.mjs, cloudBilled)
    advanced: false, // « Plus de réglages » is open
    pieceOpen: null, // (0.6.204) { role, index }: the piece given whose small window is open
    pieceFocus: false, // (0.6.204) that window was just opened by a click: the focus goes into it
    cameraOpen: false, // (22/12) the plateau of the camera stands in the place of the take (public/camera/)
    moreFocus: false, // (0.6.206) the same for the window of « Plus de réglages », opened by its pill
    drawn: null, // the size the frame was last drawn at, to ease from
    watching: null, // follows the size of the stage
    // Les bords qui se tirent (studio/bords.mjs), une fois la page montée.
    edges: null,
    // La création qui se fait, sur la scène (studio/encours.mjs), et celle qu'elle montre.
    flux: null,
    blankLines: null, // (0.6.253) { size }: the format and the size in the middle of the empty screen (sayBlank)
    proposal: null, // a proposal of Moodix AI waiting for « Générer »
    // La dernière acceptée, que le serveur peut rendre sans l'avoir faite, ou celle que le Chat vient de changer : si la même
    // demande revient, elle repart de là (setUp).
    reprise: null,
    checking: null, // { record, resolve }: the character Moodix AI made, waiting for the user
    ai: null, // { stopped } while Moodix AI sets the Studio (its prompt written from a video, writeScene)
    // (0.6.539) What Moodix AI set, lit until the user changes it or its creation is made:
    // { conversation, mode, keys, values } (litFor).
    lit: null,
    aimed: [], // [element, key] of the drawing under way: the fields that may wear the light (lightUp)
    runsFor: undefined, // where they were read from: the conversation and its project (where)
    runsStale: false, // something was made elsewhere since
    loading: null, // the tools being read
    unreadable: '', // why the tools could not be read, while they are not
    toolsStale: false,
    shownMedia: null, // { key, element }: what the screen shows, kept from one drawing to the next
    draftsKey: null, // the conversation whose settings are in the Studio (draftKey)
    // 0.6.81: a work held here (a take made, a proposal of Moodix AI, a character checked) keeps the
    // Studio in the conversation it began in, { conversation, project }, while the page shows
    // another one, where it is said held; it is that conversation's again when the work ends (letGo).
    heldIn: null,
    // Counts the conversations the drafts were handed to (conversationChanged): the drafts are the
    // same objects from one conversation to the next, so what was asked for one and comes back later
    // (a prompt being improved, a file being imported) is told apart by this count, and not written.
    draftsEpoch: 0,
    // The count when « Enrichir le prompt » was asked: it holds settle for its own conversation only.
    enrichEpoch: -1,
    // The take opened from the chat on the screen (« Afficher dans le Studio »): it stays there.
    pinned: null,
    // A creation put on the screen to see what made it (inspect): the Studio as it was before, to
    // come back to with the button at the right of « Image · Vidéo · Son ».
    looked: null,
    // (0.6.600, Studio et Bobine réunis) The take clicked in the Prises or on the bobine, on the screen: the page in hand
    // untouched (its type, its prompt, its settings). Let go by a creation begun, an action on a take, a look (inspect),
    // another conversation (watchedShown).
    leftFor: null,
    // (0.6.874, his word of 12/12: « ça doit rester sans image si je n'ai pas choisi d'image avant ») The mode whose
    // empty screen the bobine gave back: no last take of the conversation comes there by itself (onStage) until a take
    // is chosen, looked at or made.
    bare: null,
    watched: null,
    // (0.6.600) What the screen of the page shows: a take ('media') or the bobine ('reel'), in the same place, the
    // other hidden (#atelier[data-screen], studio/studio.css).
    screenOn: 'media',
    // Ce que le panneau tenait quand une prise l'a réglé, ou quand une création en est partie, par mode. Écrit depuis, il est
    // à l'utilisateur : aucune prise n'en prend la place (settle).
    poses: {},
    /**
     * La page vient de s'ouvrir, et le modèle en ligne par défaut n'est pas encore lu : ni « Créer », ni « Télécharger » avec un
     * autre à sa place, sauf s'il est choisi à la main. `attendait` : le bouton est grisé pour cela, à redessiner ensuite.
     */
    attendait: false,
    // While Moodix AI sets the Studio, the whole Studio is locked (16/11): no click, no key, no drop
    // reaches it (inert). (0.6.539) It is set at once: locked only while its prompt is written from a video
    // (writeScene); then the user's again (settings, « Refuser », « Générer »), or when the proposal goes.
    aiWorking: false,
    // The last picture of a take in progress: veiled on the screen when the card stays held (54).
    seenPreview: '',
    // « GPU libéré. Le modèle peut redémarrer. » in place of the step, until then (54).
    freedUntil: 0,
    // The slot an image is being dragged from: dropped on another, the image changes role.
    dragged: null,
    // A creation of the Sortie dragged to a slot: it becomes that input.
    carried: null,
    flashUntil: 0,
    // The line from the start to the end: its figure follows the duration bar.
    span: null,
    // Le plateau ouvert, `{ element, key, seen }` : le même d'un dessin du Studio à l'autre.
    table: null,
    tableFocus: false,
    // Le format sous la souris, dans le panneau du format.
    aimedRatio: null,
    /**
     * (0.6.555) The image of Objet 3D the engine refused for its background (generate), and why: while it is the one in
     * its case, « Générer » is greyed with that reason in its bubble (capture 1e). Another image lights it again.
     */
    objectHeld: null,
    goButton: null, // (0.6.253) « Générer » as form() last drew it: its keys press it
    // (0.6.253) How many takes « Générer » makes at once, 1 to 4 (generer-maquette.md). (0.6.254) One after the other,
    // the same settings, a new seed for each (generate). Back to 1 when another page of the Studio is chosen (Image,
    // Vidéo, Son: setMode) and once a take is made in the Chat (unwatch) or the Bobine (generate): those make one.
    // (0.6.260) `triesIn`: the page it was chosen in. Back to 1 whatever changes the page (render): « Afficher dans le
    // Studio », a conversation opened whose last take is of another kind, a take of the Chat shown, not only the tabs.
    tries: 1,
    /**
     * How long the take under way has been in the making (0.6.93), beside its step: the count of the
     * server (`time`, the fourth value of a progress), going on by itself between two of its answers;
     * for the work it was given for only (`timed`): the next one counts from its own go.
     */
    elapsedNode: null,
    // Cette ligne telle qu'elle est dessinée, et où elle en était : redessinée, elle repart de là.
    advance: null,
    advanceAt: '0%',
    // (0.6.95) The line of Moodix AI last drawn, let go once its proposal is.
    explaining: null,
    // (0.6.600, Studio et Bobine réunis, « proposé, à valider » of the note, his choice 11 of 04/12) A take to create of
    // the bobine, chosen on the timeline, is set in the panel of creation: its draft is the draft of Vidéo while it is
    // (the free
    // one waits, freeDraft), its link at the left of the line of the model (« ↳ Suite de la 86 »), its × makes it a take
    // of its own. What is changed here goes back to the bobine (syncElement), its settings kept with it; « Créer »
    // creates it
    // there (createElement). Its length is its length on the track.
    bound: null,
    // (0.6.909, Léo le 13/12) The empty place of an image of a take to create, clicked on the track: { id, side }. The
    // panel is in Image, its link at the left of the line of the model (« ↳ Image de début · après la 64 »), and the
    // image made there is laid in that place (laySlot). Its × makes it an image of its own.
    slotFor: null,
    freeDraft: null,
    // « 1 / n »: every take to create of the bobine, or this one alone (his choice 8).
    boundAll: false,
    // (0.6.602) The number of the take that failed last, for the pill (activity).
    failedTake: null,
    /**
     * (0.6.260) What had the focus of the keys, to give it back once the Studio is drawn again (render replaces it all,
     * the focus fell on the page): a button of the column of the actions, « × n », the line of the camera, its switch,
     * « Générer », « Arrêter ». A focus of the keys only (`:focus-visible`): one of the pointer would keep the column
     * unfolded under no pointer. Never a field (its caret would be lost). `refocusTo`: where it goes when that control
     * is no longer drawn (the camera taken away with its ×) : le dernier qui répond, se voit et sert.
     */
    refocusTo: null,
    /** Où en était chaque bloc de SCROLLED au dernier dessin. */
    tops: [],
  };
  /**
   * Ce que les parties du Studio se donnent, comme celles de la page (app.js, `moodix`) : en tête de son module, ce qu'une partie
   * reçoit de celles posées avant elle ; `studio.nom`, dans son code, ce qui n'existe qu'après elle.
   */
  const studio = {
    etat, $, wait, api, node, icon, notice, oublierAvis, assets, viewOutput, showArchives, castInWindow, onCast,
    waitForModel, blocked, onChange, shownConversation, shownProject, ensureConversation, onWork, mayBegin, elsewhere,
    paying, nameOf, projects, onLock, run, reveal, stopTurn, afterMove, makePlateau, pace, gpuBlocked, missingFolder, gpuError,
    gpuMade, recoverGPU, mark, onAnimate, onMade, onLooked, onScreen, onRemoved, openStudio, answer, making, sayTip,
    dictation, file, unknown, queueBlock, enCours,
  };
  for (const partie of [
    tenue, lumiere, champs, dessiner, brouillons, priseDeLaBobine, modeleEnMain, forme, ligneDeCamera, taille, loras,
    garder, formatEtTaille, lignes, ligneDuModele, cases, retirees, pieces, lire, reprendreUnePrise, regarder, refilmer,
    prolonger, versions, agrandir, rangees, corriger, actionsDesPrises, retirer, laBobine, avancement, mediaDeLEcran,
    enrichir, menuDesPrises, moteur, boutonCreer, demande, repondre, barreDeLEcran, scene, panneauDeLaBobine,
    piedDuPrompt, longueur, formulaire, touches, proposer, suivreLeChat, suivreLaFile, creer,
  ])
    Object.assign(studio, partie(studio));
  const {
    montage, kinds, open, prefetch, render, lookAtBobine, watchTake, propose, decline, goWhenSet, accepter, followAgain,
    showLate, busyChanged, reprendre, empecheReprise, follow, settled, watch, show, takeAction, actFromAfar, castMark,
    distribution, castSheet, offered, resolutionSizeFor, stageOf, whyNot, conversationChanged, invalidate,
    modelsFolderChanged, workflowsSaved, checkCharacter, holds, letGo, fileChanged, flights, away, refresh, settle,
    leftDrafts, drafts, laissee, rendre, draftKey, onStage, answering, proposedWords, remove, removeAll, takeMenu,
  } = studio;

  // Les prises et la bobine se tirent par leur bord ; une petite fenêtre les serre (studio/bords.mjs).
  const page = $('atelier');
  etat.edges = page?.clientWidth === undefined ? null : bordsDuStudio({ racine: page, prises: page, bobine: page, change: () => montage.mesurer() });
  page?.classList?.add?.('atelier-neuf');
  // The modes of the Studio are there from the start.
  kinds();
  return {
    open,
    prefetch,
    render,
    // (0.6.600) The bobine on the screen of the page (app.js, showBobine: a bobine of the Archives, a film of the
    // Chat).
    lookAtBobine: () => lookAtBobine(),
    // (0.6.600) A take on the screen, the page in hand untouched.
    watchTake: record => watchTake(record),
    busy: () => Boolean(etat.working) || etat.enriching,
    propose,
    decline,
    // (0.6.551) « vas-y » to the proposal that waits (app.js, sendMessage): its « Générer ». (0.6.558) Once it is set,
    // and only as « Générer » would go (goWhenSet).
    go: () => goWhenSet(),
    accepter,
    // (0.6.558, relecture A3) Whether the proposal asks a question: a « oui » answers it then, it starts nothing.
    asking: () => Boolean(etat.proposal?.question),
    followAgain,
    // Pour Animer, le Studio suit déjà la lecture de l’image quand les réglages vidéo arrivent.
    followRequest(request) {
      if (!etat.working?.external || etat.working.chat || etat.working.shown) return;
      etat.working.asked = request;
      showLate();
      render();
    },
    busyChanged,
    // « Modifier » une création ratée de la file (studio/file.mjs).
    reprise: { faire: reprendre, empeche: empecheReprise },
    follow,
    settled,
    watch,
    show,
    // (0.6.240) « Changer la caméra » of a take, asked from the Chat or the Archives.
    refilm: record => takeAction(record, 'refilm'),
    // (0.6.612) « Changer la caméra » of an image, asked from the window of a take: as under the screen (reangleImage,
    // 0.6.600), its tools and the takes of the conversation read first (actFromAfar).
    turn: record => actFromAfar(record, 'reangle'),
    // (0.6.897) The Distribution in the window of an image: whose image a take is, the sheet of that character or
    // place drawn in the panel of the window, and that sheet let go.
    castMark: record => castMark(record),
    // (0.6.917) The other image of a character: its planche on its photo, its photo on its planche.
    castPair: record => distribution.pairOf(record),
    castSheet: (record, kind, hooks) => castSheet(record, kind, hooks),
    castClose: () => distribution.closeSheet(),
    // (0.6.907) The image is nobody's any more: (0.6.916) « Ne plus en faire un personnage » at the foot of its sheet.
    castLeave: record => distribution.leaveTake(record),
    // (0.6.256) The page Agrandir or Interpoler of a take, asked from the Chat or the Archives.
    finish: (record, verb) => takeAction(record, verb),
    // (0.6.474) Animer or Prolonger of a take, asked from the viewer of the Sortie or the Archives: as on the screen.
    act: (record, id) => actFromAfar(record, id),
    // (0.6.260) Why that page cannot open now ('' when it can): asked there before the Chat is left.
    /**
     * What makes the video of `request` (a proposal of Animer) at the resolution `id` (« 720p »), in its format: the
     * edits of its revision, null when it is already so or its model does not make it.
     */
    async resolutionEdits(request, id) {
      await open().catch(() => {});
      const { width, height } = request.plan?.parameters ?? {},
        workflow = offered('create_video').find(item => item.id === (request.workflowId ?? request.plan?.workflowId)) ??
          offered('create_video').find(item => item.name === request.workflowName),
        format = nearestFormat(width, height)?.id,
        // (A video, whatever the page in hand.)
        size = workflow && format ? resolutionSizeFor({ ...workflow, media: 'video' }, format, id) : null,
        [wide, high] = typeof size === 'string' ? size.split('x').map(Number) : [size?.width, size?.height];
      if (!(wide > 0 && high > 0) || (wide === width && high === height)) return null;
      const stage = stageOf(workflow, `${wide}x${high}`),
        edits = { width: wide, height: high };
      if (stage && stage !== request.plan?.stage && request.plan?.editable?.stages?.includes(stage)) edits.stage = stage;
      return edits;
    },
    finishBlocked: () => (etat.working ? whyNot() || BUSY_HERE : etat.proposal ? PROPOSE : ''),
    conversationChanged,
    invalidate,
    modelsFolderChanged,
    workflowsSaved,
    checkCharacter,
    /** Whether a proposal of Moodix AI waits for « Générer », or a character for its check. */
    proposing: () => Boolean(etat.proposal || etat.checking),
    /**
     * Whether the Studio holds a work (0.6.81): a take being made, a proposal of Moodix AI waiting,
     * a character checked; it stays that conversation's while the page shows another.
     */
    holds,
    /** The conversation whose work the Studio holds, or null. */
    heldFor: () => (etat.heldIn && holds() ? etat.heldIn.conversation : null),
    /** (0.6.160) The project of that work, or null: the Studio and the Bobine are that project's meanwhile. */
    heldProject: () => (etat.heldIn && holds() ? etat.heldIn.project : null),
    /** While Moodix AI sets the Studio (it is locked, the page holds its places). */
    settingUp: () => etat.aiWorking,
    /** A work held here may be over (the page asks again): left meanwhile, the Studio follows the page. */
    letGo,
    // La file du serveur a changé : « Créer » devient « Créer ensuite », une création que personne ne suit est suivie ici.
    fileChanged,
    /**
     * Des prises viennent d'arriver, d'où que ce soit : une création payante lancée avant que la page ne soit rechargée, une
     * autre conversation du projet. (Celles qu'il suit se lisent à leur fin.)
     */
    arrivees() {
      etat.runsStale = true;
      if (!etat.info || etat.working || flights.size || etat.settling || away() || globalThis.document?.body?.dataset?.view !== 'studio') return;
      void refresh().then(settle).then(render, () => {});
    },
    /**
     * (22/12) Ce qu'une mise à jour doit laisser finir : une création qui se fait ou se prépare. Celle qui attend dans la
     * file du serveur n'en est pas : il la garde, et la fait à son retour.
     */
    finit: () => [etat.working, ...[...flights].map(un => un.work)].some(un => un && !(un.queued && !un.started)),
    /** (22/12) Ce que Moodix redémarré remettra (`reprendre`) : le Studio de chaque conversation, tel qu'il est. */
    garder() {
      // Une prise regardée pour ce qui l'a faite : le Studio d'avant, pas celui de cette prise.
      const laisses = [...leftDrafts];
      // (Une prise de la bobine dans le panneau est à la bobine : ce qui y était avant elle.)
      const libre = etat.freeDraft && { mode: etat.freeDraft.mode, drafts: { ...drafts, [etat.freeDraft.kind]: etat.freeDraft.draft }, poses: etat.poses };
      if (etat.draftsKey !== null) laisses.push([etat.draftsKey, laissee(drafts, etat.looked ?? libre ?? undefined)]);
      // L'adresse d'un fichier de cette page ne mène nulle part dans la suivante.
      return { laisses: JSON.parse(JSON.stringify(laisses, (_, valeur) => (typeof valeur === 'string' && valeur.startsWith('blob:') ? '' : valeur))) };
    },
    reprendre(garde) {
      for (const [cle, laisse] of garde?.laisses ?? []) leftDrafts.set(cle, laisse);
      if (!rendre(draftKey())) return;
      etat.draftsKey = draftKey();
      if (etat.info) render();
    },
    /**
     * The take on the screen (« PRISE n » at its top left), for what Moodix AI is told of it:
     * { take, media }, or null when the screen shows none (nothing made, a file of the disk, a
     * creation being made; (0.6.811) the bobine on the screen: its take was still said there).
     */
    screenTake: () => {
      const record = etat.screenOn === 'media' ? onStage() : null,
        take = record?.outputs?.[0]?.take;
      // (Celle d'un autre projet n'a pas de numéro ici.)
      return Number.isInteger(take) && !studio.montage.projetDe(record) ? { take, media: mediaOf(record) } : null;
    },
    /**
     * (0.6.811) Is what was looked at here (`look`, as onLooked gave it) on the screen now: its take there (neither the
     * bobine, nor a creation being made, nor another take), or the take of the bobine still set in the panel.
     */
    showsLook: look =>
      Boolean(look) && (look.todo ? etat.bound?.id === look.id : etat.screenOn === 'media' && onStage()?.id === look.id),
    /**
     * (0.6.602) What the Studio does, for the pill of the conversation (conversation-corner.mjs, pillView): a creation
     * under way (its step, how far), Moodix AI writing the takes of the bobine, a proposal or a question waiting, a
     * failure (the number of its take).
     */
    activity: () => {
      const writes = montage.state?.().writing,
        // (0.6.710) Moodix AI laying a film or a suite asked in the conversation (planche PastilleEtats).
        arranges = montage.state?.().arranging,
        steps = etat.working
          ? {
              label: etat.working.label || 'Génération',
              fraction: Number.isFinite(etat.working.fraction) ? etat.working.fraction : null,
            }
          : writes
            ? { label: 'Écrit les prises', fraction: writes.of ? (writes.at - 1) / writes.of : null }
            : arranges
              ? { label: arranges.loading ? 'Le modèle se charge…' : 'Écrit les prises', fraction: null }
              : null;
      return {
        working: steps,
        proposing: answering() ? { question: etat.proposal?.question || '', words: proposedWords(), take: null } : null,
        failure: etat.failure && etat.failure !== 'Génération arrêtée.' ? { text: etat.failure, take: etat.failedTake } : null,
      };
    },
    /** The verbs the Studio answers for Moodix AI. */
    accepts: name => name in MODE_OF_VERB,
    /**
     * (0.6.147) A take of any conversation leaves it, as from the Sortie (the Pellicule asks it): the
     * Studio forgets it too, its Sortie and its montage read again. Whether it went.
     */
    remove,
    /** (0.6.623) Several takes at once (the choice of the Archives): those that went. */
    removeAll,
    /** (0.6.928) The menu of a take of the Prises, against `anchor`: a right click on a take of the Archives opens it. */
    takeMenu: (record, anchor, focus, hooks) => takeMenu(record, anchor, focus, hooks),
    /** (0.6.148) The Bobine, a page of its own (public/montage.mjs): its takes are made by the Studio. */
    bobine: () => montage,
  };
}
