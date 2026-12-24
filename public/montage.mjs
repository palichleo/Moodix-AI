/**
 * La Bobine (ex-Montage), 0.6.148: a page of its own, at the level of the project, beside the Studio
 * (maquette « La Bobine », claude_design/maquettes/bobine-maquette.md, captures 70 à 92). Before it,
 * the fourth mode of the Studio (0.6.137 to 0.6.146, montage-fonctionnement.md): what is kept, what
 * is asked of the models and the gestures of the timeline are those; the page is new.
 *
 * Three fixed columns, then the timeline over the whole width: at the left the takes of the project
 * (« Prises »), in the middle the preview, at the right « À créer », always there. The middle never
 * moves. No panel of settings: a small bar opens above the take or the sound chosen, on its track.
 * The fil at the top: « projet / bobine », then (0.6.154) Annuler, Rétablir, « Enregistrer » (the
 * bobine put in the Archives, a point while it changed since) and « Exporter » (« Un seul fichier », « Un
 * fichier par prise »). The words of the page are those of the
 * maquette: prises, prises à créer, suites; the tracks are Images (Photos before 0.6.198), Prises, Audio (0.6.516; Piste
 * audio 1 and 2 before, a second row now while sounds are laid over one another). The
 * code keeps its own names (montage, plans, sounds).
 *
 * What is kept (moodix-store/bobines/modele.rs) is unchanged: every change is kept a moment after it is made. A take
 * to create is made by the Studio as one of its takes (`create`), « Créer n prises » making them one
 * after the other at once, in the order of the bobine (no agreement apart any more: « À créer » is
 * the list). The Éclipse has Moodix AI write what happens in those that have no text (`write`).
 */
import { FORMATS } from './formats.mjs';
import { sizeLabel, sizeRefusal, sizeTag } from './formats.mjs';
import { montageShapeOf, montageSizeChoices, montageSizeIn, sizeHeld } from './montage-model.mjs';
import { missingThumbnail, surVignette, thumbnailOf, vignetteFaite } from './thumbnails.mjs';
import { creationEnCours, imageDeDepart } from './studio/encours.mjs';
import { completeStrip, filmStrip, posterOf } from './reel-pictures.mjs';
import { SMALL, keepMark, marked, opinionsOf, paintMarks, paintWave, sameTake } from './take-tile.mjs';
import { castKind, put, sizeTile, soundOf, takeTile, tileParts, watchMarks, waveLevels } from './take-tile.mjs';
import { choiceBar, choiceChange, choicePressed, downloadTakes } from './take-choice.mjs';
import { deleteQuestion } from './take-delete.mjs';
import { layoutCaption } from './layout-boxes.mjs';
import { engineOnly } from './missing-file.mjs';
import { withArrangement } from './montage-arrange.mjs';
import { closePopup } from './glass-menu.mjs';
import { icone } from './composants/noeud.mjs';
import { dessin } from './prises/dessins.mjs';
import { menuChoix, ouvrirMenu } from './composants/menu.mjs';
import { fermer } from './composants/panneau.mjs';
import { cadreDuFormat } from './studio/format.mjs';
import { aLEcran, formatDeTuile, poserLesPrises } from './studio/planche.mjs';
import { memeBobine, reunir } from './studio/reunir.mjs';
import { LIGHT_SIDE, channelsOf, lightPixels, paintLight } from './media-light.mjs';
import { OBJECT_REFUSED, objectPicture } from './objects.mjs';
import { playerLine, playerRoom, screenProgress, watchIdle } from './take-player.mjs';
import { castOf, castSentence, castWith, castWord, composePrompt, pictureOf as castPictureOf, recastMontage } from './distribution-model.mjs';
import {
  MONTAGE_LIMITS,
  MONTAGE_RATES,
  TODO_LIMITS,
  creationOf,
  framesAlong,
  holeAt,
  isTodo,
  linkOf,
  mono,
  montageSeconds,
  orList,
  partsOf,
  placed,
  planAt,
  planStarts,
  rulerMarks,
  rulerWord,
  seriesOf,
  snapped,
  soundRows,
  subjectsTaken,
  takeFound,
  takeSeconds,
  takesPhoto,
  todoPlans,
  trackOf,
  usualSize,
  waveMask,
  withEndPulled,
  withItemChanged,
  withPhoto,
  withPhotoIn,
  withPlanMoved,
  withPlanPlaced,
  isSoundTodo,
  withSoundMade,
  withSoundTodo,
  withTake,
  withTakeInstead,
  withTodoDrawn,
  withTodoMade,
  withoutItem,
  withoutPhoto,
} from './montage-model.mjs';

// (0.6.461, Bobine Pro, B04) The model of a take to create that has none of its own (« Oui, LTX 2.5 », 20/11), and where
// this browser keeps the one last chosen in a card.
const DEFAULT_MODEL = 'ltx25',
  MODEL_KEY = 'moodix.bobine.model';

// (0.6.194, audit of 21/11, B9) In the order of the Archives (KINDS of library.mjs): images before videos.
// (0.6.600, Studio et Bobine réunis) And the objects in 3D: the Prises are those of the whole page, at its right.
const FILTERS = [
  ['all', 'Tout'],
  ['image', 'Images'],
  ['video', 'Vidéos'],
  ['audio', 'Sons'],
  ['object', '3D'],
];
// (0.6.148) The tracks under their names of the maquette; a sound went on the one it was dropped on. (0.6.516) One track
// « Audio » under « Prises » (« Piste audio 1 » and « 2 » before), and a second row while sounds are laid over one
// another (soundRows): « Audio 1 » and « Audio 2 » then.
// (0.6.600, his choice 5 of 04/12) « Vidéo », the column at the right of the page being « Prises ».
const TRACKS = [['plans', 'Vidéo']],
  AUDIO = [['audio', 'Audio']],
  AUDIO_ROWS = [
    ['audio', 'Audio 1'],
    ['audio-2', 'Audio 2'],
  ];
// The timeline shows ten seconds at least: a first take does not fill it from side to side.
const SHORTEST_SPAN = 10;
// (0.6.149) « La bobine ne va jamais jusqu'au bout » : after its end, a quarter of it and five seconds
// at least are left empty, to draw in; the timeline is zoomed up to sixteen times (Ctrl + molette).
const ROOM_AFTER = 5;
const ZOOM_MAX = 16;
const ZOOM_STEP = 1.5;
// How near a cut of the film a sound dragged stops on it, in pixels of the timeline.
const NEAR_PIXELS = 8;
// (0.6.939) How long the takes of another bobine take to come in, in ms.
const ENTER_MS = 380;
// (0.6.459, Bobine Pro, B01) Two pixels between two takes of the timeline (four before); a picture of a take every 62,
// as high (studio/bobine.css); how wide the timeline is guessed before it was ever measured on the screen (paintFilms).
const GAP = 2,
  FRAME = 44,
  WIDE_GUESS = 1000;
// « 06.04 », « 1:02.50 »: the instants and lengths of the page. (0.6.345) Written with the bobine
// (public/montage-model.mjs), where the server reads it too.
export { mono };
const plural = (count, one, many = one + 's') => `${count} ${count > 1 ? many : one}`;
// (0.6.162) The earlier requests of a bobine said again to Moodix AI with a new one: the last ones.
const ASKS = 3;
// (0.6.457) How near a cut the head may be and still be at it, in seconds: « Prise précédente » pressed at a cut goes
// to the one before, not to the one it is at.
const CUT_SLACK = 0.05;
// (0.6.154) How many steps « Annuler » goes back at most, and how long a pause between two keys typed
// in a text makes another step, in milliseconds.
const STEPS = 100,
  TYPED = 1500;
// (0.6.155) How long the end of an export is said in the fil, and how often a download is asked about, in ms.
// (0.6.160) How long after a save refused the page tries again on its own, once.
const SAVE_AGAIN = 5000;
// (0.6.160) Said in the line of the take Moodix AI was writing when the page was left: its series ended there.
const LEFT_WRITING = 'Série arrêtée : vous avez quitté la Bobine pendant que Moodix AI écrivait cette prise.';
// (0.6.475) What the wand and the Éclipse beside « Créer » do, in their bubble while lit; greyed, why (partWhy).
const WAND_TIP = 'Enrichir : Moodix AI détaille le texte d’une prise (cadre, lumière, mouvement) ; Échap pour finir',
  AGENT_TIP = 'Moodix AI écrit ce qui se passe dans les prises sans texte';
const SAID = 4000;
// (0.6.157) How long the suite shown under the end of a video is, in seconds (capture 72).
const HINT = 2;
// (0.6.169) How long a click on a take of « Prises » waits before it opens it: the time of a double click,
// which lays it on the bobine instead, in milliseconds.
const DOUBLE_CLICK = 240;
// (0.6.169) The identifier of the take being carried over the timeline, laid there to show where it goes.
const CARRIED = 'carried';
// (0.6.169) How long the takes of the timeline slide to their new place, in milliseconds.
const SLIDE = 180;
// (0.6.173, « ça saute ») At its fastest at once, then slower and slower: a sixth of the way at the first
// image of the screen. (The curve of 0.6.169 went more than a third of the way at the first, two thirds
// at the second: a jump, then a crawl.)
const SLIDING = 'cubic-bezier(0.25, 0.46, 0.45, 0.94)';
// (0.6.169) How far the take in the hand must jump, in pixels, to slide there rather than follow it
// (0.6.173: further than the hand itself went, which may go fast).
const JUMP = 24;
// (0.6.200, check of 21/11, overload, problem 4) Above « Créer », in the 262 px of « À créer » at 1280 × 720: the
// steps of the engine whose words took two lines there with their time (« 12 min 34 s »), and the waits, said short
// on one line (measured in Brave, claude_design/construction/alleger); whole in their bubble.
const SHORT_STEPS = new Map([
  ['Chargement de l’encodeur de texte…', 'Chargement de l’encodeur…'],
  ['Préparation du son de la vidéo source…', 'Préparation du son…'],
  ['Repérage des personnages dans la vidéo…', 'Repérage des personnages…'],
  ['Mémoire vidéo insuffisante : nouvel essai, plus lent…', 'Nouvel essai, plus lent…'],
  ['Décodage de la vidéo, avec toute la carte…', 'Décodage de la vidéo…'],
  ['Agrandissement de la première passe…', 'Agrandissement…'],
  // (What the server says itself of a work, moodix-create: at its start, at its end, after it.)
  ['Vérification du moteur de génération…', 'Vérification du moteur…'],
  ['Libération du moteur de génération…', 'Libération du moteur…'],
  ['Rechargement du modèle et de la vision…', 'Rechargement du modèle…'],
]);
const SHORT_WAITS = [
  [/^Moodix attend votre accord/, 'Répondez d’abord à Moodix.'],
  [/^Moodix répond/, 'Attendez la fin de la réponse de Moodix.'],
  [/^(Génération|Une création est) en cours/, 'Attendez la fin de la génération en cours.'],
  // (0.6.466) The queue of the Studio goes on (studio.mjs, whyNot).
  [/^Le Studio a encore/, 'Attendez la fin de la file du Studio.'],
];
/** (0.6.200) What is said of a wait above « Créer », short (SHORT_WAITS); any other words as they are. */
const briefly = whole => SHORT_WAITS.find(([pattern]) => pattern.test(whole))?.[1] ?? whole;
/** (0.6.154) Every key in its order, at every depth: two bobines alike say the same. */
const sorted = value =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])]))
      : value;
/** (0.6.173) Two bobines with the same takes and the same sounds at the same places: nothing to draw again from one to the other. */
const alike = (one, other) => JSON.stringify(sorted([one.plans, one.sounds])) === JSON.stringify(sorted([other.plans, other.sounds]));

export function setupMontage({
  api,
  node,
  icon,
  notice = () => {},
  // The project the Bobine works in, and its creations (those the Studio reads for it).
  project,
  runs,
  partialRuns = () => [],
  // Reads the creations of the project again: a film exported is one of them.
  refresh = async () => {},
  // The conversation a film is kept in, made when it has none yet.
  ensureConversation,
  // Opens a take with its details, as a click in the Sortie of the Studio does. (0.6.600) On the screen of the page.
  showTake = () => {},
  // (0.6.600) « Ouvrir »: the take whole, with its details (the window of the Studio), from its menu.
  openTake = () => {},
  // (Léo, 22/12) The Archives on one project alone (app.js, showLibrary).
  openArchives = () => {},
  // (0.6.600) The menu of a take of the Prises, against its tile: `takeMenu(record, tile, pick)` (the actions of the
  // Studio).
  takeMenu = null,
  // Le bloc de la file, en tête des prises (studio/file.mjs) ; rouvrir la bobine repliée (studio/bords.mjs).
  queueBlock = null,
  // Le film laissé à la file du serveur : `partir(projet, id)` y met tous les plans à créer, `attend(plan)` dit si celui-ci y
  // attend, `rate(plan)` pourquoi il n'a pas pu se faire.
  film = null,
  // Ce qui dessine une prise qui se fait (studio/encours.mjs).
  enCours = creationEnCours,
  unfold = () => {},
  // (0.6.920) The menu of a character or of a place without an image, against its tile: `castMenu(member, tile)`.
  castMenu = null,
  // (0.6.928) « Supprimer » of the takes chosen: `removeAll(records)` (the Studio's deletion, which resolves with those
  // that went); `deleteHeld()`: why nothing can be deleted now ('' when it can).
  removeAll = null,
  deleteHeld = () => '',
  // (0.6.868, maquette « lecteur V7 ») The actions of the take under the head, at the right of the media as under a take
  // looked at: `takeActs(record, planId)` gives their column (an element), or null when it has none.
  takeActs = null,
  // (0.6.820, his feedback of 05/12) The time of the bobine aimed at by the hand (its ruler pressed, its marker pulled,
  // a press in the void of a track, Origine, Fin, the space bar): `aimed()` puts the bobine back on the screen of the
  // page, where a take was looked at. `playsTake()`: the space bar when a take that plays is on that screen, which
  // reads it or pauses it there (true), the bobine left as it is.
  aimed = () => {},
  // Un avis (`notice`) qui n'est plus vrai : `oublier(texte)` le retire s'il est encore affiché.
  oublier = () => {},
  playsTake = () => false,
  // (0.6.600) The take being made by the page, first in the Prises: `coming()` gives { take, preview, kind }, or null.
  coming: comingTake = () => null,
  // (0.6.600, lot 4) The take to create chosen on the timeline, for the panel of creation of the page: `onElement(id)`,
  // again when it changed, `onElement(null)` once it is gone.
  onElement = () => {},
  // (0.6.600) A take of the Prises carried (or let go: null), for the cases of the panel of creation (the Studio's).
  carryInto = null,
  // (0.6.169) What the hand carries from « Prises », as in the Studio: `dragImage(tile, dataTransfer,
  // media, take, { width, height })` draws the take small, tilted, under the pointer.
  dragImage = null,
  newId = () => globalThis.crypto.randomUUID(),
  // How long a change waits before it is kept (several made in a row are kept once).
  saveDelay = 500,
  timers = { set: (work, delay) => setTimeout(work, delay), clear: id => clearTimeout(id) },
  now = () => performance.now(),
  // Makes the small picture of a clip that has none yet, from its first picture (as the Sortie does).
  thumbnail = thumbnailOf,
  // What hears the pointer while something of the timeline is dragged (0.6.138): the window.
  page = globalThis.window,
  // (0.6.142) What makes a take to create: the Studio's own creation, asked as one of its takes is
  // (`create({ verb, args, size }, { onProgress })` gives the record made, or throws why not), what
  // stops it, and how the Studio names a take as an input of a creation.
  create = null,
  halt = () => {},
  // (0.6.175) Why nothing can be created nor asked to Moodix AI now, a work going on outside the Bobine
  // (a creation of the Studio or of the Chat, Moodix answering, another conversation), in the user's
  // words; '' when it can. Its controls are greyed by it and say it, as « Générer » does; `busyChanged`
  // tells it changed. `create` refused all the same (the work began meanwhile) rejects with an error
  // marked `refused`, its message that reason ('': nothing to say, the user said no himself).
  busyWith = () => '',
  // (0.6.181) A take to create of a bobine being made though this page did not ask for it (asked before a
  // reload, the Studio follows it again): `followed()` gives { id, plan, fraction, label, time, preview }, its bobine,
  // its take to create, how far it is, the step the engine is at and how long it has been (0.6.182), or null.
  // `busyChanged` tells it changed.
  followed = () => null,
  inputOf = record => ({ output: record.id }),
  // (0.6.144) The model a creation would be made with, nothing being made nor kept: `estimate({ verb,
  // args, size })` gives { workflowName, missing }. (0.6.148) No time is said any more.
  estimate = null,
  // (0.6.151) The model a take of the Bobine is asked to, by its name (`workflow`), when it is on this
  // computer: `modelFor(verb)` gives its id, or null (the server chooses, as for any creation). His
  // answer of 20/11 « Oui, LTX 2.5 »: a take drawn of 1,90 s had gone to MiniMax H3 Omni, which
  // made 5,17 s of it in 201 s.
  // (0.6.461, Bobine Pro, B04) Each take to create with its own model: `modelFor(verb, family)`, the family chosen in
  // its card (LTX 2.5 unless another one was).
  modelFor = () => null,
  // (0.6.152) The longest that model makes at once, by verb (seconds), or null: a take to create
  // longer than it is made in equal parts (montage-model.mjs `partsOf`). (0.6.461) `longestFor(verb, family)`.
  longestFor = () => null,
  // (0.6.519) The workflow `id` of a verb as the Studio has it (/api/studio): its `name` and its `limits`, the sizes it
  // makes; null when it is not listed. What a take to create says of a size its model does not make (sizeNote).
  workflowOf = () => null,
  // (0.6.461, Bobine Pro, B04) The models a take to create may be made with (moodix-agent/catalogue.rs):
  // `[{ family, name, sound, create_video, extend_video }]`, each verb's workflow with what it takes (`roles`, how many
  // of each), the longest it makes, `unavailable` (the reason this computer cannot run it) or `missing` (its files to
  // download); null for a verb it does not make. Empty: the server chooses, and the card names what it answered.
  videoModels = () => [],
  // (0.6.464, relecture des lots 5 et 6, n° 9) Reads those models again (the tools of the Studio, /api/studio): once a
  // download made here ends, or the settings closed (toolsChanged), a model there now is no longer said missing in their list.
  relist = async () => {},
  // (0.6.153, captures 84 et 85) The text of a take to create detailed by the chat model (framing,
  // light, movement) without changing what happens in it, as the wand of the Studio does:
  // `enrich({ prompt, verb, inputs }, { signal })` gives { prompt }, or throws why not. (0.6.589) `inputs`: its images
  // ({ role, source }), shown to the chat model unless « Enrichissement intelligent » is off.
  enrich = null,
  // (0.6.146) What happens in a take to create, written by the chat model from its pictures:
  // `write({ verb, seconds, start, end, previous }, { signal })` gives { prompt }, or throws why not.
  write = null,
  // (0.6.162) The plan of a request (« invente la suite », « un film de 20 secondes sur… »), asked to the chat model in
  // a request of its own (moodix-agent/passages/arrangeur/mod.rs): `arrange({ montage, request, previous }, { signal })` gives { arrangement,
  // problems }, or throws why not. It is laid here (public/montage-arrange.mjs): nothing is created. (0.6.710) Asked
  // from the conversation (`ui.arrange`), no field of the fil any more.
  arrange = null,
  // (0.6.456, Bobine Pro, B01) The light of the room in the Bobine: the colour of the image under the head, a CSS
  // colour or 'transparent' (vivant/fond.css, .room-reel draws it behind the screen). (0.6.902) Said to the layer that
  // draws it: said to the root of the page, every element of the page inherited it, and the style of all of them was
  // computed again at each take that came under the head.
  light = color => page?.document?.querySelector?.('.room-reel')?.style?.setProperty?.('--bobine-light', color),
  // (0.6.459, Bobine Pro, B01) The film of a take, at the address its output gives (`filmUrl`): the
  // loudness of its sound, twelve values a second, and the strip of its pictures. `takeFilm(url)` gives { rate, sound,
  // levels, frames, stripUrl }, or throws why not.
  takeFilm = async url => {
    const answer = await fetch(url);
    if (!answer.ok) throw Error('Le film de cette prise n’a pas pu être lu (' + answer.status + ').');
    return answer.json();
  },
  // (0.6.690) La Distribution du projet (public/distribution.mjs) : ses membres, null tant qu'ils ne sont pas lus, et son
  // panneau, dessiné dans l'onglet « Distribution » à côté de « Prises » ({ body, count, tools, carried }).
  cast: castMembers = () => null,
  castPanel = null,
  // (0.6.690) Le modèle d'images qui compose l'image de début d'une prise à partir de son lieu et de ses personnages
  // (Qwen-Image-Edit : une image à modifier, deux autres images) : { id, name, unavailable }, ou null.
  composer = () => null,
  // (0.6.695, « Amener la bobine ») Le curseur dans le texte de la prise à créer qu'un clic vient de poser (le Studio).
  focusText = () => {},
}) {
  let root = null,
    readFor = null,
    list = [],
    montage = null,
    stored = false,
    chosen = null,
    filter = 'all',
    // (0.6.458, Bobine Pro, B01) What is looked for in « Prises » (null: the field is closed). Kept while the page lives,
    // as the filter is.
    sought = null,
    // (0.6.600, lot 5) The model of sound last chosen for a sound to create: the next one is made with it.
    lastSound = null,
    // (0.6.461, Bobine Pro, B04) The model last chosen in a card (its family): a new take to create is made with it.
    // (0.6.464) Null while none was: a new take has the model of a take by default (defaultFamily).
    lastModel = rememberedModel(),
    head = 0,
    playing = null,
    // (0.6.457, Bobine Pro) The film read again from its start when it ends; its sound cut while it is read. Kept
    // while the page lives, never in the bobine: they are ways of looking at it, not of making it.
    looping = false,
    quiet = false,
    status = '',
    // (0.6.939) What the notice of the page was told of the bobine last (say).
    saidStatus = '',
    saving = null,
    pending = false,
    retried = false, // (0.6.160) a save refused was already tried again on its own
    // La bobine telle que la page et le serveur l'ont eue ensemble en dernier : il la change aussi (un plan fait, le Chat, une
    // autre fenêtre). Sa révision est celle qu'un enregistrement donne ; les états d'« Annuler » n'en ont pas.
    commune = null,
    envoi = Promise.resolve(), // les enregistrements, l'un après l'autre
    envois = 0,
    // Pourquoi le dernier enregistrement a été refusé (null : il ne l'a pas été) ; ce que la page a dit pour rester sur la bobine.
    refus = null,
    resteDit = '',
    // Les bobines quittées avec leur projet sans avoir pu être gardées, par leur identifiant : { place, sent, base, connue, held }.
    laissees = new Map(),
    entendue = '', // la dernière révision que le serveur a dite de cette bobine
    retiree = '', // celle que cette page est en train de supprimer
    exporting = false,
    carried = null,
    media = null,
    // (0.6.439) The audio of the page, made when a player of the preview first goes beyond 100 % (null: there is
    // none, or it was refused), and what ties each player to it (loud).
    hearing,
    ties = new WeakMap(),
    // The four blocks as last drawn: a change draws two of them again, not the preview nor the takes.
    parts = null,
    // While something is dragged on the timeline: its scale held as it was (it would change under
    // the pointer with the length of the film), where the takes were (a start that is cut follows
    // the pointer, the others wait), and the click that ends a drag, which chooses nothing.
    held = null,
    // (0.6.904) What is being done meanwhile (« move », « trim », « draw »), said to the parts of the desk (hold).
    gesture = null,
    ghost = null,
    slid = false,
    // (0.6.143) While the end of a video is pulled beyond its take: its continuation, { id, at, seconds }.
    pulling = null,
    // (0.6.142) The take to create being made: { id, label, fraction, preview }.
    making = null,
    // (0.6.148) The takes to create being made one after the other: { stage: 'running' | 'paused',
    // ids (in their order), done (how many are made), pausing, stopping }.
    filling = null,
    // (0.6.146) Moodix AI is writing the takes: { id (the one it writes), at, of, controller }.
    writing = null,
    // (0.6.149) How much the timeline is zoomed (1: the whole bobine), and how far it is scrolled.
    zoom = 1,
    scrolled = 0,
    // (0.6.149) The take to create being drawn in a hole: { from, to } in seconds of the bobine.
    drawing = null,
    // (0.6.153) Enrichir: the wand is in the hand (« Le mode reste ouvert »), the take being enriched,
    // the one just enriched (it lights up a moment), what Ctrl+Z gives back ({ id, prompt, after }).
    wand = false,
    enrichingId = null,
    // (0.6.162) The request Moodix AI is arranging ({ request, controller, bobine, loading }), and the earlier requests
    // of this bobine ([{ request, say }]). (0.6.710) What it laid is said in the conversation (app.js), not here.
    arranging = null,
    asks = [],
    // (0.6.510, maquette « du Chat à la Bobine ») The film the Chat handed over (chat/film/film.mjs): { id (its
    // bobine, kept already), request, place (its project) }, which waits until its bobine can be opened and Moodix AI
    // asked (startFilm); the bobine whose arrangement comes from it.
    filmAsked = null,
    chatFilm = null,
    // (0.6.553, the mock-up of 1/12, f1) The takes that film laid, lit ({ bobine, plans: id → the plan as laid }): a
    // take changed since (its text, its length, made) is another object, and its light is gone.
    chatLit = null,
    lit = null,
    // (0.6.153, capture 78) The take whose line or piece is under the pointer: lit on both sides, drawn again so.
    hovered = null,
    // (0.6.153) What lets the enrichment being asked go.
    enriched = null,
    // (0.6.155) The model being downloaded from « À créer »: { name, offer, stage: 'confirm' | 'running',
    // received, total }; why it could not be (said above the button).
    downloading = null,
    fetchError = '',
    // (0.6.154) A drag of the timeline being made: all its moves are one step of « Annuler ».
    dragging = null,
    // (0.6.350) What lets go of the timeline pressed now (follow), for leave.
    letGo = null,
    // (0.6.154) « Enregistrer » being done.
    archiving = false,
    // (0.6.210) The small list open on a piece of a line of « À créer », or on its « + »:
    // { id, kind: 'add' | 'start' | 'end', menu, anchor, beside }, or null.
    pieceMenu = null,
    wantedId = null,
    // (0.6.623) The takes chosen in the Archives for the bobine of their project (« Mettre dans une bobine »).
    brought = null,
    reading = null,
    // (0.6.169) The click on a take of « Prises » that waits to open it (a second one lays it instead); the
    // take dragged along its track; where the take carried from « Prises » would go, as last shown.
    opening = null,
    moving = null,
    landing = '',
    // (0.6.173) How far the hand that drags a take went at its last move, in pixels.
    strode = 0,
    // (0.6.516) The rows of the track « Audio » as last drawn at rest (soundRows): held as they are while a hand drags
    // on the timeline, a second row coming or going only once it is let go (the timeline grew or shrank under it).
    audioRows = null;
  // (0.6.173) The slides going on: for a take or a photo of the timeline (`id|rank`), where it left from
  // and where it goes on the screen, and since when. The timeline is drawn again at each change (a take
  // that follows the hand: at each move): a slide goes on from where it was, it does not begin again.
  const flights = new Map();
  // (0.6.154) Annuler, Rétablir (Ctrl+Z, Ctrl+Maj+Z): the bobine as it was before each change, and as it
  // was after each one undone. A text typed in a row, a drag, a volume slid, the texts Moodix AI writes
  // at once: one step each. A take created is one too: undone, it is a take to create again (the take
  // made stays in « Prises »), and « Rétablir » puts it back.
  const past = [],
    future = [];
  let step = null;
  // (0.6.148) Why a take to create could not be made, by its id: said in its line, in amber.
  const failed = new Map();
  // (0.6.181) The takes made that this page laid in a bobine, by their id: never laid twice (layMissed).
  const laidHere = new Set();
  // (0.6.195) The bobine this page opened, and when it had last been kept then (layMissed).
  let openedAs = { id: '', at: '' };
  // The take followed from outside (goingOn) the page last drew as « En cours »: drawn again when it changes.
  let shownGoing = null;
  // (0.6.148) The model of each kind of take to create, as the server would choose it: { name, missing }.
  const models = new Map();
  // (0.6.155) The models whose download under way elsewhere (Paramètres › Modèles) was looked for.
  const watched = new Set();
  // (0.6.346) The models said missing, asked again the next time they are looked at (doubt).
  const doubted = new Set();
  // (0.6.459, Bobine Pro, B01) The films of the takes the timeline shows (filmFor), by their address without its key:
  // { film } once read, { asking } while it is, { failed } when it could not be (asked again when the page is opened
  // again); two asked at once. The waves drawn of them, by take and what of it is shown (waveOf).
  const films = new Map(),
    filmsWanted = [],
    masks = new Map();
  // (0.6.517) The sounds brought from the computer for the bobines of the project, by their file, read as takes of
  // sound (importedRecord): what the server said of them, from its list (soundsOf) or the answer of an import. And the
  // file being brought, { name }, while it is sent and read.
  const imported = new Map();
  let importing = null;
  let filmsAsked = 0,
    // How wide the track of the takes is on the screen, in pixels, as last measured (paintFilms): what the marks of the
    // ruler and the pictures of the takes are laid by. 0 before it was measured.
    laneWidth = 0,
    // La hauteur de leurs images à l'écran ; 0 tant que la bobine est repliée.
    laneSide = 0,
    // (A window resized: measured again a moment after.)
    resized = null;
  const inSeries = () => filling?.stage === 'running' || filling?.stage === 'paused';
  // (0.6.152) What the model of the takes makes at once: what a take to create is cut by.
  // (0.6.461, Bobine Pro, B04) Its own model's: `extend_video` false for one that makes no suite (pi H3, Wan 2.2).
  const limits = plan => {
    const family = familyOf(plan),
      model = videoOf(family);
    return { create_video: longestFor('create_video', family), extend_video: model && !model.extend_video ? false : longestFor('extend_video', family) };
  };
  /**
   * (0.6.461, Bobine Pro, B04) The family of the model a take to create is made with: its own, else the one a take has by
   * default (defaultFamily). (0.6.464, relecture des lots 5 et 6, n° 8) Its own only when the server lists it: one this
   * version does not know (a file written by hand or by a newer version, a family whose workflows are gone) left the card
   * without its list, and the take went to the model the server chose. It stays in the file.
   */
  const familyOf = (plan, within = montage) => {
    const own = isTodo(plan) && plan.todo.model;
    return own && (!(videoModels() ?? []).length || videoOf(own)) ? own : defaultFamily(plan, within);
  };
  // (0.6.464) The model each take to create has by default, by take, as last read (defaultFamily).
  const defaults = new WeakMap();
  /** That model as the server lists it (videoModels); null when it is not listed. */
  const videoOf = family => (videoModels() ?? []).find(model => model.family === family) ?? null;
  /** (0.6.461) The models that make suites, by their names (« LTX 2.5 », « MiniMax H3 »): those a suite is offered. */
  const extenders = () => (videoModels() ?? []).filter(model => model.extend_video && !model.extend_video.unavailable).map(model => model.name);
  /**
   * (0.6.461) What the model of a take to create can do (montage-model.mjs creationOf): its name, the reason this computer
   * cannot run it, what it takes for a new clip and for a suite (how many of each role; null: it does not make it), and
   * the models that make suites. Null when the server does not list it: nothing is refused nor left out then.
   */
  const abilities = plan => {
    const model = videoOf(familyOf(plan));
    return model
      ? {
          name: model.name,
          unavailable: model.create_video?.unavailable ?? '',
          takes: { create_video: model.create_video?.roles ?? null, extend_video: model.extend_video?.roles ?? null },
          extenders: extenders(),
        }
      : null;
  };
  /** (0.6.461) The name of the model of a take to create, as its card says it: its family's (« MiniMax H3 »), else the server's answer. */
  const modelName = plan => videoOf(familyOf(plan))?.name ?? modelOf(plan.id)?.name ?? '';
  /**
   * (0.6.464, relecture des lots 5 et 6, n° 1) The model of a take to create that has none of its own: LTX 2.5 when it
   * is ready here (« Oui, LTX 2.5 », 20/11); else the first model ready that makes it as it is (fits); else LTX 2.5,
   * its download offered (the only one that would). LTX 2.5 lacking its files, a take nobody had chosen a model for
   * offered its download while MiniMax H3, ready, made it: never a download while a model ready makes the same thing
   * without being named. Kept by take and by bobine (familyOf is asked at every turn).
   */
  function defaultFamily(plan, within = montage) {
    const listed = videoModels() ?? [];
    if (!isTodo(plan) || !listed.length) return DEFAULT_MODEL;
    const verb = verbOf(plan),
      ready = model => Boolean(model[verb]) && !model[verb].missing && !model[verb].unavailable;
    if (listed.some(model => model.family === DEFAULT_MODEL && ready(model))) return DEFAULT_MODEL;
    const known = defaults.get(plan);
    if (known?.within === within && known.listed === listed) return known.family;
    const family = listed.find(model => model.family !== DEFAULT_MODEL && ready(model) && fits(plan, model.family, within))?.family ?? DEFAULT_MODEL;
    defaults.set(plan, { within, listed, family });
    return family;
  }
  /**
   * (0.6.464, relecture des lots 5 et 6, n° 1 et 2) Whether the model `family` makes the take to create `plan` (of
   * `within`) as it is: it makes its verb (a suite, a suite), takes its images and its subjects, and refuses it for none
   * of its own reasons (creationOf, with a text to try when it has none, as modelOf does; a reason of the bobine, a suite
   * waiting for the take before it, is not the model's).
   */
  function fits(plan, family, within = montage) {
    if (!videoOf(family)?.[verbOf(plan)]) return false;
    const tried = { ...plan, todo: { ...plan.todo, model: family, ...((plan.todo.prompt ?? '').trim() ? {} : { prompt: 'Prise.' }) } },
      probe = { ...within, plans: within.plans.map(item => (item.id === plan.id ? tried : item)) };
    if (['start', 'end'].some(side => plan.photos?.[side] && notTaken(tried, side))) return false;
    if ((plan.todo.subjects?.length ?? 0) > subjectsTaken(abilities(tried), verbOf(tried))) return false;
    const own = creationOf(probe, plan.id, lengthOf, { limits, abilities }).reason;
    return !own || own === creationOf(probe, plan.id, lengthOf).reason;
  }
  /**
   * (0.6.461) The model last chosen in a card, as this browser keeps it. (0.6.464) Null when none was: LTX 2.5 named
   * for every take laid, though it was not here.
   */
  function rememberedModel() {
    try {
      const family = page?.localStorage?.getItem?.(MODEL_KEY);
      return typeof family === 'string' && /^[a-z0-9_]{1,40}$/.test(family) ? family : null;
    } catch {
      return null;
    }
  }
  /**
   * (0.6.461, Bobine Pro, B04) `next` with its new takes to create (laid by a gesture, by Moodix AI, absent from `from`)
   * made with the model last chosen; not LTX 2.5 while a take has it by default (it has no model of its own then).
   * (0.6.464, relecture des lots 5 et 6, n° 2) Only to a take it makes as it is (fits): MiniMax H3 was given an image laid
   * as « une nouvelle prise, qui part de cette image », and left that image out; Wan 2.2 a take laid with a click, without
   * an image, and refused it. That take has the model it has by default.
   */
  function stamped(next, from = montage) {
    if (!lastModel || !videoOf(lastModel) || !next?.plans) return next;
    const known = new Set((from?.plans ?? []).map(plan => plan.id));
    let touched = false;
    const plans = next.plans.map(plan => {
      if (!isTodo(plan) || plan.todo.model || known.has(plan.id)) return plan;
      if ((lastModel === DEFAULT_MODEL && defaultFamily(plan, next) === DEFAULT_MODEL) || !fits(plan, lastModel, next)) return plan;
      touched = true;
      return { ...plan, todo: { ...plan.todo, model: lastModel } };
    });
    return touched ? { ...next, plans } : next;
  }
  const busy = () => Boolean(making || writing || inSeries() || arranging);
  // (0.6.519) The bobines whose format or resolution was chosen here by hand: they no longer take those of their
  // first video (firstShape). Kept while the page lives; the file has no place for it (moodix-store/bobines/modele.rs keeps its
  // own fields).
  const handSized = new Set();
  // (0.6.867, maquette « Polar V2 ») The format and the resolution of the bobine under its screen, in one button and its
  // quarter of a circle (public/studio/format.mjs), as in the Studio: made once, put again in each bar drawn.
  let reelPicker = null;
  const pickerOf = () =>
    (reelPicker ??= cadreDuFormat({
      onPick: (format, size, { live }) => {
        // (0.6.868) While the point is held, the frame of the screen follows it; let go, the
        // bobine takes the size.
        if (live) frameTo(size);
        else shapeTo(format, `${size.width}x${size.height}`);
      },
      onFormat: format => formatTo(format),
    }));
  /** (0.6.867) What the button of the format of the bobine shows: its eight formats, the sizes of each (sizeLines), its own. */
  function reelModel() {
    if (!montage) return null;
    return {
      tip: 'Dimensions de la bobine',
      label: 'Format et résolution de la bobine',
      formats: FORMATS.map(format => ({ id: format.id, ratio: format.ratio, off: '' })),
      format: montage.format,
      size: { width: montage.width, height: montage.height },
      sizes: format => (format === montage.format ? sizeLines() : montageSizeChoices(format, sizeRefused)),
      held: heldWhy() || (busy() ? 'La bobine est en cours de création.' : ''),
    };
  }
  /** (0.6.868) The frame of the screen at the shape of `size` (the bobine's own when none is given). */
  function frameTo(size = montage) {
    const frame = media?.frame;
    if (!frame || !(size?.width > 0 && size?.height > 0)) return;
    frame.style.aspectRatio = `${size.width} / ${size.height}`;
    frame.style.setProperty?.('--ratio', String(size.width / size.height));
    fitStage(size);
  }
  /** (0.6.868) Room kept at the top of the stage, or not, for a frame of the shape of `size` (playerRoom). */
  function fitStage(size = montage) {
    const stage = media?.stage,
      width = stage?.clientWidth ?? 0,
      height = stage?.clientHeight ?? 0;
    if (!stage?.dataset || !(width > 40 && height > 40) || !(size?.width > 0 && size?.height > 0)) return;
    const top = String(playerRoom({ width, height }, size.width / size.height).top);
    if (stage.dataset.top !== top) stage.dataset.top = top;
  }
  /**
   * (0.6.868, maquette « lecteur V7 ») The actions of the take under the head, at the right of the media: those of the
   * Studio for that take (takeActs), drawn again when another take comes under the head (`again`: or when what they
   * may do changed).
   */
  function sayActs(at, again = false) {
    if (!media?.acts || !takeActs) return;
    const plan = at && !isTodo(at.plan) ? at.plan : null,
      record = plan ? recordOf(plan.source) : null,
      key = record ? plan.id + '|' + record.id : '';
    if (!again && media.acted === key) return;
    media.acted = key;
    const column = record && !record.imported ? takeActs(record, plan.id) : null;
    media.acts.replaceChildren(...(column ? [column] : []));
  }
  /** (0.6.867) The format of the bobine chosen, its resolution kept (montageSizeIn). */
  function formatTo(format) {
    if (!montage || heldWhy() || format === montage.format) return;
    handSized.add(montage.id);
    change({ ...montage, format, ...montageSizeIn(montage, format, sizeRefused) });
  }
  /** (0.6.867) A format and one of its sizes (« 1344x768 ») chosen at once. */
  function shapeTo(format, value) {
    if (!montage || heldWhy()) return;
    if (format === montage.format) return void (chooseSize(value) || sayFormat(live.format));
    const line = montageSizeChoices(format, sizeRefused).find(item => `${item.width}x${item.height}` === value);
    if (!line || line.off) return;
    handSized.add(montage.id);
    change({ ...montage, format, width: line.width, height: line.height });
  }
  /**
   * (0.6.175) Why the Bobine cannot begin anything now, a work going on outside it (`busyWith`); '' while
   * it is at a work of its own, which it says itself. « Créer » stayed lit during a creation of the Chat
   * or of the Studio: its click was refused there without a word, and the take was noted « Échec · La
   * création n'a pas pu commencer. »
   */
  const outside = () => (making || writing || arranging || enrichingId || filling?.stage === 'running' ? '' : busyWith() || '');
  /** Whether such a work holds what was just asked: said then, in the place of beginning it. */
  function heldOutside() {
    const why = outside();
    if (why) notice(why);
    return Boolean(why);
  }
  /**
   * (0.6.155) A take to create without its text that Moodix AI can write at its turn in the series, as
   * the Éclipse does: it has something to look at (a photo, the video it goes on from, the take to
   * create it goes on from).
   */
  const writable = plan =>
    Boolean(write) && Boolean(plan.photos?.start || plan.photos?.end || ['suite', 'last', 'wait'].includes(linkOf(montage, plan.id, lengthOf).kind));

  const fresh = (format = '16:9') => ({
    schemaVersion: 1,
    id: newId(),
    name: 'Sans titre',
    format,
    ...usualSize(format),
    fps: MONTAGE_RATES[0],
    plans: [],
    sounds: [],
  });
  // (A take to create has no take yet: nothing is found for it.) (0.6.517) A sound brought from the computer is found
  // among those the server said of this project (`imported`), read as a take of sound without a number.
  const recordOf = source => {
    if (source?.file !== undefined) return imported.get(source.file) ?? null;
    const same = run => run.id === source.runId && run.conversationId === source.conversationId;
    if (!source) return null;
    const record = (runs() ?? []).find(same) ?? partialRuns().find(same);
    const index = source.output ?? 0, output = record?.outputs?.[index];
    if (!record || output?.gone || output?.removed) return null;
    return index ? { ...record, outputIndex: index } : record;
  };
  const outputOf = source => recordOf(source)?.outputs?.[source.output ?? 0] ?? null;
  const lengthOf = source => {
    const record = recordOf(source);
    return record ? takeSeconds(record) : null;
  };
  const itemOf = id => montage.plans.find(plan => plan.id === id) ?? montage.sounds.find(sound => sound.id === id) ?? null;
  /**
   * (0.6.181, audit of 21/11, A5) The take to create `id` of this bobine is being made though this page did
   * not ask for it: asked before a reload, the Studio follows it again (`followed`). Its line and its take
   * say « En cours »; made, it is laid at its place (layMissed). It stayed « à créer », nothing saying that
   * its take was on its way.
   */
  const goingOn = id => {
    const going = followed();
    return going && going.id === montage.id && going.plan === id && isTodo(itemOf(id)) ? going : null;
  };
  /** What makes the take to create `id` now, { fraction, label, time }: this page (making), or a work followed (goingOn). */
  const beingMade = id => (making?.id === id ? making : goingOn(id));
  /**
   * (0.6.181) The takes made for a take to create of this bobine that no page laid: reloaded or closed while
   * it was made, the page left the take « à créer » and its take in « Prises ». Its record says its place
   * (`bobine`: this bobine, that take to create, from which second it is shown), and it is laid there as
   * makePlan lays it, one step of « Annuler ». Only a take made since the bobine was last kept: one laid
   * then put back to create (Ctrl+Z) left a bobine kept after it, and stays where the user put it.
   * (0.6.195) Last kept when this page opened it, not since: what is typed in the bobine is kept a moment
   * after each change, and a bobine kept between the end of its take and the moment the page learns of it
   * held that take for one laid then put back. It stayed in « Prises », its take « à créer ».
   */
  function layMissed() {
    if (making || !stored || !montage?.updatedAt) return false;
    const since = Date.parse(openedAs.id === montage.id && openedAs.at ? openedAs.at : montage.updatedAt),
      made = record => Date.parse(record.createdAt),
      missed = (runs() ?? [])
        .filter(record => record.bobine?.id === montage.id && !laidHere.has(record.id) && made(record) > since)
        .sort((one, other) => made(one) - made(other));
    let laid = false;
    for (const record of missed) {
      const { plan, from } = record.bobine;
      if (!isTodo(itemOf(plan))) continue;
      if (!laid) remember(montage);
      montage = withTodoMade(montage, plan, record, { from, limits, partId: newId() });
      laidHere.add(record.id);
      laid = true;
    }
    if (laid) {
      pending = true;
      void keep();
    }
    return laid;
  }
  const total = () => montageSeconds(montage);
  // (0.6.149) Room after the end, then to the ten seconds above: the scale changes seldom as the bobine is made.
  const span = () =>
    held ??
    Math.max(
      SHORTEST_SPAN,
      Math.ceil(Math.max(total() + Math.max(ROOM_AFTER, total() / 4), ...montage.sounds.map(sound => sound.at + (sound.to - sound.from))) / 10 - 1e-9) * 10,
    );
  const percent = seconds => (100 * seconds) / span() + '%';
  const takeLabel = (source, before = '') => {
    const take = outputOf(source)?.take;
    return Number.isInteger(take) ? before + 'Prise ' + take : '';
  };
  const pictureOf = record => {
    const output = record?.outputs?.[record.outputIndex ?? 0] ?? {};
    // (0.6.528) An object in 3D: its picture, never its GLB.
    if (record?.mediaType === 'object') return objectPicture(output);
    vignetteFaite(record, record?.outputIndex ?? 0);
    return output.thumbUrl || (record?.mediaType === 'video' || record?.mediaType === 'audio' ? '' : output.originalUrl) || '';
  };
  const button = (className, text, onclick, glyph, tip = '') => {
    const control = node('button', className);
    control.type = 'button';
    if (glyph) control.append(icon(glyph));
    if (text) control.append(node('span', '', text));
    control.onclick = onclick;
    if (tip) {
      control.title = tip;
      control.setAttribute('aria-label', tip);
    }
    return control;
  };
  const block = (kind, name) => {
    const section = node('section', `studio-block ${kind} ${name}`),
      body = node('div', 'studio-block-body');
    section.append(body);
    return { section, body };
  };
  /**
   * (0.6.456, Bobine Pro, B01) The light of the room in the Bobine: the colour of the image under the head of the
   * timeline, read once from its small picture (16 × 16, the lit parts counting more), saturated a little and made
   * as bright as a light is; vivant/fond.css lays it at 13 % at most. Nothing under the head: no light.
   */
  const tints = new Map();
  let tinted;
  function colourOf(image) {
    const side = 16,
      canvas = node('canvas');
    canvas.width = canvas.height = side;
    const context = canvas.getContext?.('2d', { willReadFrequently: true });
    if (!context) return null;
    try {
      context.drawImage(image, 0, 0, side, side);
      const { data } = context.getImageData(0, 0, side, side),
        sum = [0, 0, 0];
      let weights = 0;
      for (let at = 0; at < data.length; at += 4) {
        const weight = 0.2 + (0.2126 * data[at] + 0.7152 * data[at + 1] + 0.0722 * data[at + 2]) / 255;
        for (let channel = 0; channel < 3; channel++) sum[channel] += data[at + channel] * weight;
        weights += weight;
      }
      const mean = sum.map(value => value / weights),
        luma = 0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2],
        tint = mean.map(value => Math.max(0, luma + (value - luma) * 1.35)),
        top = Math.max(1, ...tint);
      return `rgb(${tint.map(value => Math.round(Math.min(255, (value * 228) / top))).join(' ')})`;
    } catch {
      return null;
    }
  }
  /**
   * (0.6.875) The frame of the bobine lit by the plan under the head, as the frame of the Studio and the scene of the
   * window of a take are (media-light.mjs): a plan narrower or lower than the film is set in its own colours, never in
   * black. Made once per take and kept; said again only when another take comes under the head (show is called sixty
   * times a second while the film is read). No take there (an empty bobine, a hole, a take to create without a
   * picture): no light.
   */
  const screenLights = new Map();
  function lightScreen(record) {
    const canvas = media?.light;
    if (!canvas) return;
    const url = record ? pictureOf(record) : '',
      key = record ? [record.id ?? '', url || ''].join('|') : '';
    if (media.lit === key) return;
    media.lit = key;
    if (!key) return void paintLight(canvas, null);
    if (screenLights.has(key)) return void paintLight(canvas, screenLights.get(key));
    const lit = picture => {
      const channels = channelsOf({ picture, colors: record.outputs?.[0]?.colors }),
        pixels = channels ? lightPixels(channels, { side: LIGHT_SIDE }) : null;
      screenLights.set(key, pixels);
      if (screenLights.size > 24) screenLights.delete(screenLights.keys().next().value);
      // (Another take under the head meanwhile: its own light is on the way, this one is kept.)
      if (media?.light === canvas && media.lit === key) paintLight(canvas, pixels);
    };
    if (!url || typeof Image !== 'function') return void lit(null);
    const picture = Object.assign(new Image(), { decoding: 'async', src: url });
    picture.decode().then(
      () => lit(picture),
      () => lit(null),
    );
  }
  function lightFrom(url) {
    if (url === tinted) return;
    tinted = url;
    if (!url) return void light('transparent');
    if (tints.has(url)) return void light(tints.get(url) ?? 'transparent');
    tints.set(url, null);
    const image = node('img');
    image.decoding = 'async';
    image.onload = () => {
      const colour = colourOf(image);
      tints.set(url, colour);
      if (tinted === url) light(colour ?? 'transparent');
    };
    image.src = url;
  }

  // What is kept ---------------------------------------------------------------------------------
  /** `attendre` : l'enregistrement en route d'abord ; faux quand c'est lui qui relit (quitter). */
  async function read(attendre = true) {
    const place = project();
    readFor = place;
    // (0.6.154) Read now: the bobine asked from the Archives waits for it (opened).
    const mine = (reading = {});
    list = [];
    montage = fresh();
    commune = null;
    stored = false;
    chosen = null;
    head = 0;
    status = '';
    failed.clear();
    // (0.6.517) Those of another project are said there by other addresses.
    imported.clear();
    forget();
    unkept();
    try {
      // Un enregistrement en route finit d'abord : refusé, la bobine qu'on a laissée ici est à reprendre.
      if (attendre && envois) await envoi;
      const found = (await (await api('montages/' + encodeURIComponent(place))).json()).montages ?? [];
      if (project() !== place) return void (reading === mine && (reading = null));
      list = found;
      // (0.6.154) The one opened from the Archives, else the last changed.
      // (0.6.352) Never one whose file cannot be read (listed as such by the server): it is in the menu alone.
      const openable = found.filter(item => !item.unreadable),
        // Celle qui n'a pas pu être gardée revient d'abord ; celle qu'on demande s'ouvre ensuite, si elle peut l'être (opened).
        laissee = aReprendre(place, found),
        wanted = laissee?.sent.id ?? (openable.some(item => item.id === wantedId) ? wantedId : openable[0]?.id);
      if (!laissee) wantedId = null;
      if (laissee && !openable.some(item => item.id === wanted)) await reprendreNeuve(laissee);
      else if (wanted) await open(wanted, laissee);
    } catch (error) {
      status = 'Bobines illisibles : ' + error.message;
    }
    if (reading === mine) reading = null;
    draw();
    layBrought();
    opened();
  }
  /** La bobine laissée dans ce projet sans avoir pu être gardée. Supprimée depuis, elle ne revient pas : c'est dit. */
  function aReprendre(place, found) {
    for (const laissee of [...laissees.values()]) {
      const { id, name } = laissee.sent,
        la = found.find(item => item.id === id);
      // (Un projet supprimé donne ses bobines à un autre : elle est celle du projet où elle se trouve.)
      if (!la && laissee.place !== place) continue;
      if (la?.unreadable) continue;
      if (la || !laissee.connue) return laissee;
      laissees.delete(id);
      notice(`« ${name} » a été supprimée dans une autre fenêtre.`);
    }
    return null;
  }
  /** Une bobine que le serveur n'a jamais eue, remise telle qu'on l'a laissée. */
  async function reprendreNeuve({ sent, place }) {
    laissees.delete(sent.id);
    montage = recast(placed(sent));
    pending = true;
    saving = timers.set(() => void keep(), saveDelay);
    await soundsOf(place);
  }
  /** D'où part une bobine laissée. Jamais gardée ici, mais là quand même : tout ce que le serveur a vient en plus. */
  const depart = ({ sent, base }) => base ?? { ...sent, plans: [], sounds: [] };
  /**
   * (0.6.623) The takes chosen in the Archives for a bobine (« Mettre dans une bobine »): laid at the end of the bobine
   * of their project once it is read, as a double click on a take of « Prises » lays one, all in one step of
   * « Annuler »; an object in 3D never goes. A bobine that is full keeps those it can take. The project without a
   * bobine: this new one, kept with its first takes.
   */
  function layBrought() {
    if (!brought || reading || !montage || readFor !== project()) return;
    const records = brought;
    brought = null;
    let next = montage,
      last = null;
    for (const record of records) {
      const id = newId(),
        placed = withTake(next, record, { id });
      if (placed === next) continue;
      next = placed;
      last = id;
    }
    if (last) change(next, { select: last });
    // (Objects alone: nothing to lay; the Archives grey their button.)
    else if (records.some(record => record.mediaType !== 'object')) refused('Cette bobine est pleine.');
  }
  /** (0.6.154) The bobine asked from the Archives, opened once those of its project are read. */
  function opened() {
    if (!wantedId || reading || readFor !== project()) return;
    const id = wantedId;
    wantedId = null;
    if (montage?.id === id) return;
    // (0.6.295) Not while this bobine is at work, as its menu of the fil (greyed then) and « Supprimer »: opened
    // in its place from the Archives, the other bobine received the end of the take — nothing laid, an
    // « Annuler » that did nothing, the series stopped without a word — and the take stayed out of its own
    // bobine until the page was loaded again.
    if (making || inSeries())
      return void notice('Une prise est en cours de création : attendez sa fin pour ouvrir une autre bobine.');
    if (writing || arranging)
      return void notice('Moodix AI écrit dans cette bobine : attendez la fin pour en ouvrir une autre.');
    void choose(id);
  }
  /** `laissee` : ce qu'on y avait changé sans pouvoir le garder, réuni à ce que le serveur a maintenant. */
  async function open(id, laissee = null) {
    const place = project();
    const found = await (await api(`montages/${encodeURIComponent(place)}/${id}`)).json();
    if (!reading && pending && !(await gardee())) return resterIci();
    if (project() !== place) return;
    stop();
    // (0.6.149) Each take at its instant (the server says them; a bobine of before, end to end).
    // (0.6.154) Its version in the Archives is never sent back.
    montage = commune = telleQuelle(found);
    entendue = retiree = '';
    openedAs = { id: montage.id, at: montage.updatedAt };
    stored = true;
    forget();
    unkept();
    chosen = null;
    head = 0;
    status = '';
    failed.clear();
    // (0.6.181) A take made for it while no page was there: at its place.
    layMissed();
    // (0.6.690) Ses prises à créer suivent la Distribution du projet telle qu'elle est maintenant.
    const lue = montage;
    if (laissee) {
      laissees.delete(id);
      montage = reunir(depart(laissee), laissee.sent, lue);
    }
    montage = recast(montage);
    if (laissee ? !memeBobine(montage, lue) : montage !== lue) {
      pending = true;
      saving = timers.set(() => void keep(), saveDelay);
    }
    // (0.6.517) Its sounds brought from the computer, when one is not known here yet.
    await soundsOf(place);
  }
  /** Une bobine telle que le serveur la rend, chaque plan à son instant ; sa copie des Archives ne lui revient jamais. */
  const telleQuelle = ({ archived: _archives, ...lue }) => placed(lue);
  /** Keeps the bobine now; resolves once it is kept (or could not be: said in the fil), those asked before it too. */
  function keep() {
    if (saving) timers.clear(saving);
    saving = null;
    if (!pending) return envoi;
    pending = false;
    // (0.6.296) Where it was read from, not the project shown when this is sent: another project chosen on
    // the page is said at once, its bobines read a moment later (refreshed), and a bobine kept in between
    // was written in the other project, under its own identifier, its change missing where it belongs.
    const [sent, base, place, connue] = [montage, commune, readFor ?? project(), stored],
      // (0.6.517) With the sounds brought from the computer that « Annuler » could lay again: kept on the disk for them.
      held = heldSounds();
    envois++;
    envoi = envoi.then(() => garder({ sent, base, place, connue, held })).finally(() => envois--);
    return envoi;
  }
  /**
   * Un enregistrement, à son tour. La bobine encore à l'écran part telle qu'elle y est ; quittée, telle qu'on l'a laissée. Le
   * serveur l'a changée depuis (un plan fait, le Chat, une autre fenêtre) : les deux sont réunies, puis gardées.
   */
  async function garder({ sent, base, place, connue, held }) {
    const id = sent.id,
      ici = () => readFor === place && montage.id === id;
    try {
      for (let essais = 1; ; essais++) {
        if (ici()) [sent, base, connue] = [montage, commune, stored];
        // (0.6.604, l'atelier, étape 4) Put in the Archives at once, as « Enregistrer » did: always the same
        // bobine there, never a new one; an empty bobine is kept, not put there.
        const shown = sent.plans.length > 0 || sent.sounds.length > 0,
          revision = connue && base?.updatedAt;
        try {
          const kept = await (
            await api('montages/save', {
              project: place,
              montage: sent,
              ...(revision ? { revision } : {}),
              ...(held.length ? { held } : {}),
              ...(shown ? { archive: true } : {}),
            })
          ).json();
          // (0.6.604) Its files made again by the server, in the background: each video or sound alone, and the whole
          // bobine from two takes on (moodix-media/bobine/export.rs). Never waited for; never said unless it fails there.
          void api('montages/autoexport', { project: place, id }).catch(() => {});
          if (!ici()) laissees.delete(id);
          // Another project on the page since: kept where it belongs, and nothing here is its own any more.
          if (readFor !== place) return;
          listed(kept);
          if (!ici()) return;
          stored = true;
          retried = false;
          refus = null;
          if (resteDit) oublier(resteDit);
          resteDit = '';
          commune = telleQuelle(kept);
          montage = { ...montage, createdAt: kept.createdAt, updatedAt: kept.updatedAt };
          break;
        } catch (error) {
          if (error.code !== 'bobine-changee-depuis' || essais > 4) throw error;
          const la = telleQuelle(await (await api(`montages/${encodeURIComponent(place)}/${id}`)).json());
          if (!ici()) [sent, base] = [reunir(base, sent, la), la];
          else {
            const change = unir(la);
            if (change && root) draw();
            if (memeBobine(montage, la)) break;
          }
        }
      }
      // (0.6.154) Kept on its own, as before, but said only when it could not be: « Enregistrer » puts
      // the bobine in the Archives now, its point says what changed since.
      if (status.startsWith('Non gardée')) status = '';
    } catch (error) {
      if (error.code === 'bobine-n-existe-plus' && ici()) return quitter();
      // (0.6.296) Son projet quitté entre-temps : c'est dit, et la bobine attend de côté qu'on y revienne (read), ou un
      // dernier essai (garder). Supprimée depuis, elle ne se refait pas.
      if (!ici()) {
        if (error.code === 'bobine-n-existe-plus') laissees.delete(id);
        else laissees.set(id, { place: error.code === 'projet-introuvable' ? 'inbox' : place, sent, base, connue, held });
        return void notice(`« ${sent.name} » n’a pas pu être gardée dans son projet : ${error.message}`);
      }
      refus = error.message;
      status = 'Non gardée : ' + error.message;
      // (0.6.160) What could not be kept is still to keep. It was held for kept: leaving the page, which
      // « keeps what is not kept yet », found nothing to keep, and the bobine stayed as the disk had it.
      // Tried again on its own too, once, a moment later: a refusal that passes (the server starting
      // again); after it, the next change, an export or leaving the page try.
      pending = true;
      if (!saving && !retried) {
        retried = true;
        saving = timers.set(() => void keep(), SAVE_AGAIN);
      }
    }
    say();
    // Une autre l'a écrite pendant ce temps : la page ne l'a pas encore.
    if (ici() && !pending && entendue > (commune?.updatedAt ?? '')) await relire();
  }
  /**
   * Ce que le serveur a de la bobine ouverte (`la`) entre dans la page, et dans les états d'« Annuler » et de « Rétablir » ; ce que
   * la page a changé reste. Vrai quand elle montre autre chose.
   */
  function unir(la) {
    const avant = montage,
      unie = etat => reunir(commune, etat, la);
    montage = recast(unie(montage));
    for (const pile of [past, future]) pile.splice(0, pile.length, ...pile.map(unie));
    commune = la;
    list = list.map(item => (item.id === la.id ? { ...item, name: montage.name } : item));
    if (chosen && !itemOf(chosen)) chosen = null;
    head = Math.min(head, total());
    return !memeBobine(avant, montage);
  }
  /** La bobine ouverte, relue au serveur : ce qui y a changé ailleurs (le Chat, une prise faite, une autre fenêtre). */
  async function relire() {
    const [place, id] = [readFor, montage?.id];
    if (!commune || commune.id !== id) return;
    let la;
    try {
      la = telleQuelle(await (await api(`montages/${encodeURIComponent(place)}/${id}`)).json());
    } catch (error) {
      if (error.code === 'bobine-n-existe-plus' && readFor === place && montage?.id === id) await quitter();
      return;
    }
    if (readFor !== place || montage?.id !== id || !(la.updatedAt > commune.updatedAt)) return;
    const change = unir(la);
    // (Ce que la page change en ce moment se garde à son tour.)
    if (!pending && !memeBobine(montage, la)) {
      pending = true;
      saving = timers.set(() => void keep(), saveDelay);
    }
    if (change && root) draw();
  }
  /** La bobine ouverte a été supprimée ailleurs : la page la quitte, elle ne la refait pas. */
  async function quitter() {
    notice(`« ${montage.name} » a été supprimée dans une autre fenêtre.`);
    lacher();
    stop();
    await read(false);
  }
  /** La bobine quitte la page : ce que Moodix AI y écrivait s'arrête, une prise en route va à son bout. */
  function lacher() {
    writing?.controller.abort();
    writing = null;
    arranging?.controller.abort();
    arranging = null;
    // (0.6.710) Nor a request of the conversation waiting: it was asked for the bobine of the project before.
    waitingAsk?.resolve({ stopped: true });
    waitingAsk = null;
    if (filling && !making) {
      filling.controller?.abort();
      filling = null;
    }
  }
  /** (0.6.160) Another bobine comes on the page: what the one before could not keep is not kept in its name. */
  function unkept() {
    if (saving) timers.clear(saving);
    saving = null;
    pending = retried = false;
  }
  /** (0.6.155) The end of an export, said a few seconds in the fil, then nothing: only errors stay there. */
  function fades() {
    const said = status;
    timers.set(() => {
      if (status !== said) return;
      status = '';
      say();
    }, SAID);
  }
  /** Tout ce que la bobine ouverte a de changé gardé, un geste fait pendant l'enregistrement compris ; faux : refusé. */
  async function gardee() {
    do {
      refus = null;
      await keep();
    } while (pending && refus === null);
    return !pending;
  }
  /** Une bobine qui n'a pas pu être gardée ne laisse sa place à aucune autre : dit à chaque fois qu'on le demande. */
  function resterIci() {
    notice((resteDit = `Moodix reste sur cette bobine : elle n’est pas enregistrée. ${refus}`));
  }
  /** Une bobine laissée, essayée encore ; gardée, elle n'est plus de côté (garder). */
  async function renvoyer(laissee) {
    const { place, sent } = laissee;
    let { base, connue } = laissee;
    if (!connue) {
      // (Peut-être gardée sans que la réponse soit arrivée : ce que le serveur en a compte.)
      const la = await api(`montages/${encodeURIComponent(place)}/${sent.id}`).then(reponse => reponse.json()).catch(() => null);
      if (la) [base, connue] = [{ ...depart(laissee), updatedAt: '0' }, true];
    }
    envois++;
    envoi = envoi.then(() => garder({ ...laissee, base, connue })).finally(() => envois--);
    return envoi;
  }
  /** The bobine kept is the first of the menu of the bobines; a new one, or a new name, is said there. */
  function listed(kept) {
    const known = list.some(item => item.id === kept.id && item.name === kept.name),
      { id, name, updatedAt } = kept;
    list = [{ id, name, updatedAt, seconds: montageSeconds(kept), pictures: kept.plans.map(plan => plan.source).filter(Boolean) }, ...list.filter(item => item.id !== id)];
    if (!known) side();
  }
  /**
   * (0.6.154, capture 90) « Enregistrer »: the bobine put in the Archives as it is now, « comme une bobine
   * qu'on rouvre, pas comme un film »; its card there opens it again. What changes after it is kept as
   * before, and its point says so.
   */
  async function archive() {
    if (archiving || exporting || (!montage.plans.length && !montage.sounds.length)) return;
    archiving = true;
    if (saving) timers.clear(saving);
    saving = null;
    const sent = montage,
      place = readFor ?? project();
    pending = false;
    sayUndo();
    try {
      const kept = await (await api('montages/save', { project: place, montage: sent, archive: true })).json();
      stored = true;
      commune = telleQuelle(kept);
      montage = { ...montage, createdAt: kept.createdAt, updatedAt: kept.updatedAt };
      listed(kept);
      // (0.6.155) Nothing said: its point is gone.
      status = '';
    } catch (error) {
      // (Not kept either: kept on its own a moment later.)
      pending = true;
      saving = timers.set(() => void keep(), saveDelay);
      status = 'Non enregistrée : ' + error.message;
    }
    archiving = false;
    say();
  }
  /**
   * A change made by hand: shown at once, kept a moment later. `still`: a bar being slid on the timeline, nothing is
   * drawn again (what it shows is said by the bar itself), until it is let go.
   */
  function change(next, { select, still = false, group = dragging } = {}) {
    if (next === montage) return;
    const why = refusal();
    if (why) return void notice(why);
    // (0.6.519) An empty bobine nobody sized takes the format and the size of the first video laid on it.
    next = firstShape(next);
    remember(montage, group);
    // (0.6.461) A take to create laid by this change is made with the model last chosen.
    settle(stamped(next), { select, still });
  }
  /** Why the bobine cannot be changed now ('' when it can). */
  function refusal() {
    // (0.6.146) Not while Moodix AI writes the takes: its texts are written back in this bobine.
    if (writing) return 'Moodix AI écrit les prises : attendez la fin, ou arrêtez l’écriture.';
    // (0.6.162) Nor while it arranges the bobine: its plan is laid on the bobine it was asked for.
    if (arranging) return 'Moodix AI arrange la bobine : attendez la fin, ou arrêtez.';
    // (0.6.144) Nor while takes are created, even between two of them or in pause.
    if (inSeries())
      return filling.stage === 'paused'
        ? 'La création est en pause : reprenez-la ou arrêtez-la avant de modifier la bobine.'
        : 'Des prises sont en cours de création : attendez la fin, ou arrêtez.';
    if (making) return 'Une prise est en cours de création : attendez sa fin, ou arrêtez-la.';
    return '';
  }
  /**
   * (0.6.519, question 4 of the maquette « format et résolution ») `next` with the format and the size of its first
   * video (montageShapeOf), when it lays it on this bobine while it is empty, at the size a new bobine has (16:9 ·
   * 720p), and nothing was chosen here by hand: a film of portrait clips becomes a portrait film by itself. Else
   * `next` as it is. (The usual size stands for « chosen by nobody » once the page is reloaded: the file does not
   * say who chose it.)
   */
  function firstShape(next) {
    const usual = usualSize('16:9');
    if (montage.plans.length || next.id !== montage.id || handSized.has(montage.id) || !sizeHeld(next)) return next;
    if (montage.format !== '16:9' || montage.width !== usual.width || montage.height !== usual.height) return next;
    const video = next.plans.find(plan => plan.kind === 'video' && !isTodo(plan)),
      record = recordOf(video?.source),
      output = outputOf(video?.source) ?? {},
      shape = montageShapeOf(output.width ?? record?.parameters?.width, output.height ?? record?.parameters?.height);
    return shape ? { ...next, ...shape } : next;
  }
  /**
   * (0.6.154) The bobine as it was, kept for « Annuler »; what was undone cannot come back any more.
   * `group`: the changes of one gesture make one step (a text typed in a row: a moment at most between
   * two keys; a drag, the texts of Moodix AI: as long as it lasts).
   */
  function remember(previous, group = null) {
    const at = now(),
      same = group && step?.group === group && (typeof group !== 'string' || at - step.at < TYPED);
    if (!same) {
      past.push(previous);
      if (past.length > STEPS) past.shift();
    }
    future.length = 0;
    step = { group, at };
  }
  /** (0.6.154) No step to undo nor to do again: another bobine is open. */
  function forget() {
    past.length = future.length = 0;
    step = null;
    // (0.6.162) Nor anything asked to Moodix AI in the bobine before.
    asks = [];
  }
  /** (0.6.154) « Annuler » (`back`) or « Rétablir »: the bobine as it was before the last change, or after it again. */
  function travel(back) {
    const from = back ? past : future,
      to = back ? future : past;
    if (!from.length) return false;
    const why = refusal();
    if (why) return void notice(why), false;
    to.push(montage);
    step = null;
    settle(from.pop());
    return true;
  }
  /** A change shown at once, kept a moment later. */
  function settle(next, { select, still = false } = {}) {
    // (0.6.690) Chaque prise à créer suit sa Distribution : les images de ceux que son texte nomme dans ses sujets.
    next = recast(next);
    // Another shape of film: the preview takes it. Anything else leaves the preview and the takes as they are.
    const reshaped = next.format !== montage.format || next.width !== montage.width || next.height !== montage.height,
      // (0.6.154) Another name (« Annuler » after « Renommer »): the fil says it.
      renamed = next.name !== montage.name;
    montage = next;
    if (select !== undefined) chosen = select;
    if (chosen && !itemOf(chosen)) chosen = null;
    head = Math.min(head, total());
    pending = true;
    if (saving) timers.clear(saving);
    saving = timers.set(() => void keep(), saveDelay);
    status = '';
    if (renamed && !reshaped) side();
    // (0.6.868) Its screen stays in the page (draw, `reshaped`): the frame eases to its new shape, and the polar
    // picker open in its bar stays open (a screen made again had neither: a new frame, a panel taken off the page).
    if (reshaped) draw({ reshaped: true });
    else if (still) sayGo();
    else update();
  }
  function lay(record, where = {}) {
    const id = newId(),
      next = withTake(montage, record, { id, ...where });
    if (next === montage) return refused('Cette bobine est pleine.');
    change(next, { select: id });
  }
  /**
   * (0.6.517) A sound brought from the computer as the timeline reads a take of sound: its length, its file, its wave
   * (`filmUrl`), its name on the computer for its text. No number, no workflow: « Prises », the Studio, the Archives
   * and Moodix AI never see it (it is not in the gallery), and nothing of a take is done with it here (popOf).
   */
  const importedRecord = sound => ({
    id: sound.file,
    imported: true,
    mediaType: 'audio',
    workflowName: 'Fichier importé',
    prompt: sound.name,
    parameters: { seconds: sound.seconds },
    outputs: [{ originalUrl: sound.originalUrl, filmUrl: sound.filmUrl }],
  });
  const knowSound = sound => imported.set(sound.file, importedRecord(sound));
  /** (0.6.517) The sounds brought from the computer the bobine open names, read once when one is not known here. */
  async function soundsOf(place) {
    const named = montage.sounds.map(sound => sound.source?.file).filter(Boolean);
    if (!named.some(file => !imported.has(file))) return;
    try {
      const { sounds = [] } = await (await api('montage-sounds/' + encodeURIComponent(place))).json();
      if ((readFor ?? project()) === place) sounds.forEach(knowSound);
    } catch {
      // Unread: its pieces say their sound is not there (`missing`), the rest of the bobine as it is.
    }
  }
  // (0.6.517) What may be dropped on the track « Audio »: a sound, or a video whose sound is kept
  // (moodix-media/sons.rs).
  const SOUND_FILE_NAME = /\.(wav|mp3|flac|ogg|oga|opus|m4a|aac|mp4|webm|mov|mkv)$/i;
  /**
   * (0.6.517) A file of the computer dropped on the track « Audio » at `at` seconds (« Règle le souci mais intègre-le
   * quand même, c'est obligatoire », 30/11): its sound copied beside the bobines of the project by the server, then
   * laid there, one step of « Annuler ». While it is sent and read, a line of the fil says it; a refusal, a sentence.
   */
  async function importSound(files, at) {
    const why = importing ? `« ${importing.name} » est en cours d’import : attendez sa fin.` : refusal();
    if (why) return void notice(why);
    if (files.length !== 1) return void notice('Déposez un seul fichier à la fois sur la piste Audio.');
    const file = files[0],
      place = readFor ?? project(),
      into = montage.id;
    if (!SOUND_FILE_NAME.test(file.name ?? ''))
      return void notice('Déposez un son (MP3, WAV, FLAC, OGG, M4A…) ou une vidéo dont le son sera gardé.');
    if (montage.sounds.length >= MONTAGE_LIMITS.sounds) return void notice('Cette bobine est pleine.');
    importing = { name: file.name };
    const said = (status = `Import de « ${file.name} »…`);
    say();
    try {
      const sound = await (
        await api('montages/import-sound', file, {
          raw: true,
          headers: {
            'Content-Type': file.type || 'application/octet-stream',
            'X-Sound-Name': encodeURIComponent(file.name),
            'X-Sound-Project': encodeURIComponent(place),
          },
        })
      ).json();
      knowSound(sound);
      if (status === said) status = '';
      // (Another bobine opened meanwhile: laid in none, said.)
      if ((readFor ?? project()) !== place || montage.id !== into)
        return void notice(`« ${sound.name} » n’est posé dans aucune bobine : une autre a été ouverte entre-temps.`);
      lay(imported.get(sound.file), { at: Math.round(at * 10) / 10 });
    } catch (error) {
      if (status === said) status = '';
      notice(`« ${file.name} » n’a pas pu être importé : ${error.message}`);
    } finally {
      importing = null;
      say();
    }
  }
  /** (0.6.517) The sounds brought from the computer that « Annuler » or « Rétablir » could lay again here. */
  const heldSounds = () => [
    ...new Set([...past, ...future].flatMap(kept => kept.sounds.map(sound => sound.source?.file)).filter(Boolean)),
  ];
  /**
   * (0.6.466, relecture du lot 7, n° 1) What is dropped refused: said, and the timeline drawn again at rest, as after a drop
   * taken or a drag let go elsewhere. The image dropped was no longer carried, and the end of its drag (ondragend) drew
   * nothing then: the track Images stayed lit (its places in dashes, « Une nouvelle prise, qui part de cette image » at its
   * end) until the next drawing. The lot 7 refuses more (a subject too many, a suite of LTX 2.5, the same image twice).
   */
  function refused(reason) {
    notice(reason);
    update();
  }
  async function exportFilm() {
    if (exporting || !montage.plans.length || todoPlans(montage).length || busy()) return;
    exporting = true;
    stop();
    side();
    try {
      pending = pending || !stored;
      await keep();
      if (status.startsWith('Non gardée')) throw new Error(status);
      const conversation = await ensureConversation();
      const film = await (await api('montages/export', { project: project(), id: montage.id, conversation })).json();
      const take = film.outputs?.[0]?.take;
      status = Number.isInteger(take) ? `Film exporté · Prise ${take}` : 'Film exporté';
      fades();
      await refresh();
    } catch (error) {
      status = 'Export impossible : ' + error.message.replace(/^Non gardée : /, '');
    }
    exporting = false;
    draw();
  }
  /**
   * (0.6.154) « Un fichier par prise »: the takes already made, cut as the bobine shows them, numbered in
   * its order, in a folder of their own under BOBINES (« BOBINES / LE RENARD EN HIVER / 01 À 05 »), beside
   * VIDEO; without the audio tracks. They are not takes of the project.
   */
  async function exportTakes() {
    if (exporting || busy() || !montage.plans.some(plan => !isTodo(plan))) return;
    exporting = true;
    stop();
    side();
    try {
      pending = pending || !stored;
      await keep();
      if (status.startsWith('Non gardée')) throw new Error(status);
      const done = await (await api('montages/export-takes', { project: project(), id: montage.id })).json();
      status = `${plural(done.files.length, 'prise exportée', 'prises exportées')} · ${done.folder.replace('/', ' / ')}`;
      fades();
    } catch (error) {
      status = 'Export impossible : ' + error.message.replace(/^Non gardée : /, '');
    }
    exporting = false;
    draw();
  }
  async function remove() {
    // (0.6.144) Not under a take being created: it would have no bobine to go to.
    if (writing) return void notice('Moodix AI écrit les prises : attendez la fin, ou arrêtez l’écriture.');
    if (making || inSeries()) return void notice('Une prise est en cours de création : attendez sa fin, ou arrêtez-la.');
    stop();
    const { id } = montage,
      attendait = pending;
    // (Le serveur le dit à toutes les pages, celle-ci comprise.)
    retiree = id;
    // Un enregistrement en route finit d'abord : arrivé après elle, il refaisait une bobine neuve qu'on vient de supprimer.
    unkept();
    await envoi;
    try {
      if (stored) await api('montages/remove', { project: project(), id });
      notice('Bobine mise à la corbeille.');
    } catch (error) {
      retiree = '';
      if (attendait) {
        pending = true;
        saving = timers.set(() => void keep(), saveDelay);
      }
      status = 'Suppression impossible : ' + error.message;
      return draw();
    }
    await read();
  }
  /**
   * (0.6.352) A bobine whose file cannot be read, put in the corbeille as the user asks it from the menu: it opens
   * nothing, so « Supprimer la bobine » could not reach it. Its file alone goes; the bobine open stays as it is,
   * nothing read again. Out of the menu at once (a second press finds nothing), back in it if it could not go.
   */
  async function discard(id) {
    const known = list.find(item => item.id === id),
      place = readFor ?? project();
    list = list.filter(item => item !== known);
    side();
    if (!known) return;
    try {
      await api('montages/remove', { project: place, id });
      if (status.startsWith('Bobine illisible')) status = '';
      notice('Bobine mise à la corbeille.');
    } catch (error) {
      if (readFor === place && !list.some(item => item.id === id)) list = [...list, known];
      status = 'Suppression impossible : ' + error.message;
    }
    side();
  }
  async function choose(wanted) {
    if (!(await gardee())) return resterIci();
    stop();
    if (wanted === 'new') {
      montage = fresh();
      commune = null;
      forget();
      unkept();
      stored = false;
      chosen = null;
      head = 0;
      status = '';
      failed.clear();
    } else
      try {
        await open(wanted);
      } catch (error) {
        status = 'Bobine illisible : ' + error.message;
      }
    draw();
  }

  // Reading the film in the preview --------------------------------------------------------------
  function stop() {
    if (playing) playing.frame ? page.cancelAnimationFrame?.(playing.frame) : timers.clear(playing.timer);
    playing = null;
    for (const player of media?.players ?? []) player.pause?.();
    for (const sound of media?.sounds.values() ?? []) sound.pause?.();
    // (0.6.439) The audio of the page rests while the film does not play; the gesture that reads it wakes it.
    if (hearing?.state === 'running') void hearing.suspend?.()?.catch?.(() => {});
  }
  /**
   * (0.6.439) The volume of a player of the preview, as the film will have it. The slider of a sound goes to 200 %
   * and the film is made so (runner/video/montage.py), but a player stops at 100 %: between the two, nothing of the
   * difference was heard here. Above it, the player is tied to a gain of the audio of the page (Web Audio), once,
   * while the film is read (the browser lets that audio start at the gesture that reads it), and stays so. Without
   * that audio, or refused, it stops at 100 % as before.
   */
  function loud(player, volume) {
    let tie = ties.get(player);
    if (tie === undefined && volume > 1 && playing) {
      tie = null;
      try {
        if (hearing === undefined) {
          hearing = null;
          const Context = page?.AudioContext ?? page?.webkitAudioContext;
          if (Context) hearing = new Context();
        }
        if (hearing) {
          const gain = hearing.createGain(),
            source = hearing.createMediaElementSource(player);
          source.connect(gain);
          gain.connect(hearing.destination);
          tie = { source, gain };
        }
      } catch {
        tie = null;
      }
      ties.set(player, tie);
    }
    if (!tie) return void (player.volume = Math.min(1, volume));
    player.volume = 1;
    if (tie.gain.gain.value !== volume) tie.gain.gain.value = volume;
  }
  /** (0.6.439) A player no longer drawn is let go of the audio of the page: tied to it, it stayed held there. */
  function untie(player) {
    const tie = ties.get(player);
    tie?.source.disconnect?.();
    tie?.gain.disconnect?.();
  }
  /**
   * (0.6.169) The player of the preview that holds the clip at `url`: two take turns, the one shown and
   * the one that loads the next clip of the bobine meanwhile (`ahead`). Changed under the eyes, the
   * address of a single player showed black between two takes, the time the next clip was loaded.
   */
  function playerOf(url) {
    const { video, spare } = media;
    if (video.dataset.url === url || spare.dataset.url !== url) return video;
    // The next clip is ready in the other one: it is shown, the one before waits for the clip after.
    video.pause?.();
    video.hidden = true;
    media.video = spare;
    media.spare = video;
    return spare;
  }
  /** (0.6.169) The clip after the take shown, loaded in the player not shown, at the instant it starts. */
  function ahead(index) {
    const next = montage.plans[index + 1],
      url = next && !isTodo(next) && next.kind === 'video' ? outputOf(next.source)?.originalUrl : null;
    if (next && !isTodo(next) && next.kind === 'image') {
      // (A picture after it: asked to the browser now, there when its turn comes.)
      const picture = outputOf(next.source)?.originalUrl;
      if (picture && media.warm.dataset.url !== picture) Object.assign(media.warm, { src: picture }).dataset.url = picture;
    }
    if (!url || url === media.video.dataset.url) return;
    const { spare } = media;
    if (spare.dataset.url !== url) {
      Object.assign(spare, { src: url, preload: 'auto' }).dataset.url = url;
      spare.currentTime = next.from;
    } else if (spare.paused !== false && Math.abs((spare.currentTime ?? 0) - next.from) > 0.05) spare.currentTime = next.from;
    spare.muted = true;
    spare.pause?.();
    spare.hidden = true;
  }
  /** Une prise de la bobine qui se fait, sur la scène : le métal, de l'image dont elle part à celle qui vient. */
  function fluxOf(frame, fait = null, id = '', from = '') {
    if (!fait) {
      media?.flux?.arreter();
      if (media) media.flux = null;
      return;
    }
    if (media.flux?.of !== id) {
      media.flux?.arreter();
      media.flux = Object.assign(enCours({ depart: from ?? '' }), { of: id });
    }
    media.flux.poser(frame);
    media.flux.dire({ fraction: fait.fraction ?? null, mot: fait.label, apercu: fait.preview });
  }
  /**
   * Puts in the preview what the film shows at `head`, the clip and the sounds at their place. `tick`: a
   * moment of the film being read, sixty a second: only the time is said again, nothing else changed.
   */
  function show({ sync = true, tick = false } = {}) {
    if (!media) return;
    const { picture, blank, frame } = media,
      at = montage.plans.length ? planAt(montage, Math.min(head, Math.max(0, total() - 0.001))) : null,
      // (0.6.149) A hole of the bobine: black, as in the film; the empty bobine shows its Éclipse.
      hole = Boolean(montage.plans.length) && !at,
      todo = Boolean(at) && isTodo(at.plan),
      link = todo ? linkOf(montage, at.plan.id, lengthOf) : null,
      before = todo ? montage.plans[at.index - 1] : null,
      // (Demandé d'ici, ou suivi dans la file du serveur.)
      fait = todo ? beingMade(at.plan.id) : null,
      busy = Boolean(fait),
      // (0.6.148, capture 83) A take to create shows where it starts from, veiled: its start photo, or
      // the last picture of the video it continues; being made, what the engine shows of it, blurred.
      seen = !at
        ? null
        : !todo
          ? at.plan
          : fait?.preview
            ? { kind: 'image', url: fait.preview }
            : at.plan.photos?.start
              ? { source: at.plan.photos.start, kind: 'image' }
              : (link.kind === 'suite' || link.kind === 'last') && before?.source
                ? { source: before.source, kind: 'video', last: true }
                : null,
      url = seen ? (seen.url ?? outputOf(seen.source)?.originalUrl) : null;
    // (0.6.169) Said again only when it changes: sixty times a second while the film is read.
    const put = (where, key, value) => {
      if (where[key] !== value) where[key] = value;
    };
    put(frame.dataset, 'todo', String(todo));
    put(frame.dataset, 'busy', String(busy));
    // (0.6.874) Nothing laid: the empty screen of the Studio, its format and its size in the middle. (0.6.893, his
    // word of 13/12: « il faut que ça soit tout le temps le même ») And whenever there is no picture under the head: a
    // hole (it was a black square), a take to create that starts from nothing (it was a dark square with the Éclipse);
    // « À créer » is said at the top of the frame. (0.6.910, Léo le 14/12 : « ce texte, il devrait être au milieu… sans
    // fond… en plus gros, et en dessous, tu mets format résolution ») On that empty screen it is said in the middle,
    // above the format, in its letters; at the top left only over a picture (a take to create that starts from one).
    const empty = !url;
    put(frame.dataset, 'empty', String(empty));
    // (0.6.456) The room lit by what is under the head, read from its small picture; kept while a take is made.
    if (!busy) lightFrom((seen?.source && pictureOf(recordOf(seen.source))) || null);
    // (0.6.875) And its own frame, by the same take; nothing under a take being made (its own picture comes).
    lightScreen(!busy && seen?.source ? recordOf(seen.source) : null);
    blank.hidden = busy || !(empty || todo);
    // (0.6.200) « En cours » without its figure: the button of « Créer » says how far it is. (0.6.457, B02-B03) A take
    // laid shows its picture alone, its number is on the timeline; one that is not in the project any more says so.
    const said = !at
      ? ''
      : busy
        ? 'En cours'
        : todo
          ? 'À créer'
          : outputOf(at.plan.source)
            ? ''
            : 'Prise introuvable';
    // (0.6.600) The bobine and the take under the head, its number; the bobine alone over a take to create or a hole.
    // (0.6.926, maquette « les boutons d'une prise ») As the number of a take on the screen of the Studio: the pictogram
    // of the bobine, the number, no word (« Bobine · Prise 65 » before).
    const number = at && !todo ? outputOf(at.plan.source)?.take : null,
      tagged = Number.isInteger(number) ? String(number) : '';
    if (media.tag && media.tag.dataset.said !== tagged) {
      media.tag.dataset.said = tagged;
      media.tag.replaceChildren(icone('film', 'petite'), node('span', '', tagged ? 'Prise ' + tagged : montage.name));
    }
    sayActs(at);
    live.line?.cuts(cutsOf(), total());
    // (Une bobine vide dit « À créer », comme le Studio vide ; un trou entre deux prises ne dit rien.)
    // (Un plan à créer le dit au milieu, sur son image de départ, floue.)
    const word = said || (montage.plans.length ? '' : 'À créer'),
      inBlank = (empty || todo) && !busy,
      over = inBlank ? '' : said;
    if (media.blankWord && media.blankWord.textContent !== (inBlank ? word : '')) media.blankWord.textContent = inBlank ? word : '';
    if (media.caption.textContent !== over) media.caption.textContent = over;
    // (L'image où il arrive, pour le métal quand rien d'autre ne le commence.)
    const end = busy && at.plan.photos?.end ? recordOf(at.plan.photos.end) : null;
    if (url && seen.kind === 'image') {
      if (picture.dataset.url !== url) Object.assign(picture, { src: url }).dataset.url = url;
      media.video.pause?.();
    } else if (url) {
      const video = playerOf(url),
        wanted = seen.last ? Math.max(0, before.to - 0.05) : at.plan.from + (head - at.start);
      if (video.dataset.url !== url) Object.assign(video, { src: url }).dataset.url = url;
      // (0.6.457) « Couper le son »: the film is read silent, its settings untouched.
      const volume = todo || quiet ? 0 : (at.plan.volume ?? 1);
      loud(video, volume);
      video.muted = !(volume > 0);
      // Put back where the film is when it drifted, or when the head was moved by hand.
      if (sync || seen.last || Math.abs((video.currentTime ?? 0) - wanted) > 0.35) video.currentTime = wanted;
      if (playing && !todo) void video.play?.()?.catch?.(() => {});
      else video.pause?.();
    } else media.video.pause?.();
    picture.hidden = !(url && seen.kind === 'image');
    media.video.hidden = !(url && seen.kind === 'video');
    media.spare.hidden = true;
    // (0.6.169) The clip after it waits in the other player; a take being made shows the Flux of the Studio.
    // (0.6.170) In a hole, the clip after the hole: black is the hole, not the time it loads.
    if (at) ahead(at.index);
    else if (hole) {
      const after = planStarts(montage).findIndex(start => start > head);
      if (after >= 0) ahead(after - 1);
    }
    // (Its colours until the engine shows something: its start photo; or else the clip it goes on from, or
    // the photo it arrives on, rather than grey.)
    fluxOf(
      frame,
      fait,
      at?.plan.id,
      busy
        ? fait.preview ||
            // (0.6.179) By the rule of every screen (fluxStart): where it starts from, else where it arrives.
            imageDeDepart([
              { role: 'start_image', preview: seen?.kind === 'image' ? url : seen?.last ? pictureOf(recordOf(before.source)) : null },
              { role: 'end_image', preview: end ? pictureOf(end) : null },
            ])
        : '',
    );
    for (const sound of montage.sounds) {
      const url = outputOf(sound.source)?.originalUrl,
        inside = head >= sound.at && head < sound.at + (sound.to - sound.from);
      let player = media.sounds.get(sound.id);
      if (!url || !inside || !playing) {
        player?.pause?.();
        continue;
      }
      if (!player) media.sounds.set(sound.id, (player = Object.assign(node('audio'), { src: url, preload: 'auto' })));
      const wanted = sound.from + (head - sound.at);
      loud(player, quiet ? 0 : sound.volume);
      if (player.paused !== false || Math.abs((player.currentTime ?? 0) - wanted) > 0.35) player.currentTime = wanted;
      void player.play?.()?.catch?.(() => {});
    }
    for (const [id, player] of media.sounds) if (!montage.sounds.some(sound => sound.id === id)) player.pause?.();
    if (tick) sayTime();
    else say();
  }
  function play() {
    if (playing) return stop(), show();
    if (!montage.plans.length) return;
    if (head >= total() - 0.05) head = 0;
    // (0.6.169) At each image of the screen when the page has them: the head glides, and a take ends
    // where it ends (twenty times a second, a clip went on 50 ms past its cut).
    const smooth = typeof page?.requestAnimationFrame === 'function',
      next = () => (smooth ? (playing.frame = page.requestAnimationFrame(tick)) : (playing.timer = timers.set(tick, 50)));
    const tick = () => {
      // Another page of the application is shown: the film does not go on playing behind it. (0.6.600) The bobine is
      // under the Studio now.
      const view = globalThis.document?.body?.dataset?.view;
      if (view && view !== 'studio') return stop();
      const moment = now();
      head = Math.min(total(), head + (moment - playing.at) / 1000);
      playing.at = moment;
      // (0.6.457) With the loop, the film goes on from its start.
      if (head >= total() && looping && total() > 0) {
        head = 0;
        next();
        return show();
      }
      if (head >= total()) {
        stop();
        return show();
      }
      next();
      show({ sync: false, tick: true });
    };
    playing = { at: now() };
    next();
    show();
    // (0.6.439) The audio of the page, made before a gesture or resting since the film stopped, waits for one.
    if (hearing?.state === 'suspended') void hearing.resume?.()?.catch?.(() => {});
  }
  function seek(seconds) {
    head = Math.min(total(), Math.max(0, seconds));
    show();
  }
  /** (0.6.457) The cuts of the bobine: where each take begins and ends, its start and its end. */
  function cutsOf() {
    const starts = planStarts(montage),
      cuts = new Set([0, total()]);
    montage.plans.forEach((plan, index) => {
      cuts.add(starts[index]);
      cuts.add(starts[index] + (plan.to - plan.from));
    });
    return [...cuts].sort((a, b) => a - b);
  }
  /** « Prise précédente » (-1), « Prise suivante » (1): the head at the cut before it, after it. */
  function toCut(way) {
    const cuts = cutsOf();
    seek(way < 0 ? (cuts.filter(at => at < head - CUT_SLACK).at(-1) ?? 0) : (cuts.find(at => at > head + CUT_SLACK) ?? total()));
  }
  function toggleLoop() {
    looping = !looping;
    sayTools();
  }
  function toggleQuiet() {
    quiet = !quiet;
    sayTools();
    show({ sync: false });
  }
  const fullOf = () => page?.document?.fullscreenElement ?? null;
  /** The preview and its row on the whole screen, or back in the page; Échap leaves it too. */
  function toggleFull(section) {
    const shown = page?.document;
    if (!shown) return;
    const asked = fullOf() === section ? shown.exitFullscreen?.() : section.requestFullscreen?.();
    void asked?.catch?.(() => {});
  }
  /** What the loop, the sound and the full screen say: pressed or not, the words of their tip. */
  function sayTools() {
    const { loop, mute, full, section } = live.tools ?? {};
    if (!loop) return;
    const tip = (control, words) => {
      if (control.title !== words) control.title = words;
      control.setAttribute('aria-label', words);
    };
    loop.setAttribute('aria-pressed', String(looping));
    tip(loop, looping ? 'Boucle : la bobine reprend au début' : 'Boucle');
    mute.setAttribute('aria-pressed', String(quiet));
    if (mute.dataset.quiet !== String(quiet)) mute.replaceChildren(icon(quiet ? 'volume-off' : 'volume'));
    mute.dataset.quiet = String(quiet);
    tip(mute, quiet ? 'Remettre le son' : 'Couper le son');
    const whole = fullOf() === section;
    if (full.dataset.full !== String(whole)) full.replaceChildren(icon(whole ? 'fullscreen-exit' : 'fullscreen'));
    full.dataset.full = String(whole);
    tip(full, whole ? 'Quitter le plein écran (Échap)' : 'Plein écran');
  }

  // What is said without drawing everything again: the clock, the head, the state, the button.
  const live = {};
  /** (0.6.169) The time alone: what a moment of the film being read changes. */
  function sayTime() {
    const time = mono(head),
      whole = ' / ' + mono(total()),
      left = percent(head);
    if (live.clock && live.clock.textContent !== time) live.clock.textContent = time;
    if (live.whole && live.whole.textContent !== whole) live.whole.textContent = whole;
    if (live.head && live.head.style.left !== left) live.head.style.left = left;
    // (0.6.821) Shown whole: the line of progress over the foot of its picture.
    if (live.progress && fullOf() === live.tools?.section) live.progress.say(head, total());
    live.line?.say(head, total());
    // (0.6.459, Bobine Pro, B01) The take to create under the head says so.
    lightUnder(live.under);
    lightUnder(live.underCards);
  }
  function lightUnder(list = []) {
    for (const { piece, from, to } of list) {
      const under = String(head >= from - 1e-6 && head < to - 1e-6);
      if (piece.dataset.under !== under) piece.dataset.under = under;
    }
  }
  function say() {
    sayTime();
    if (live.play) {
      live.play.disabled = !montage.plans.length;
      live.play.setAttribute('aria-label', playing ? 'Mettre en pause' : 'Lire la bobine');
      // (0.6.457, B02) The pause while it is read, no longer the square of « Arrêter »; its word on hover.
      live.play.title = playing ? 'Pause (Espace)' : 'Lecture (Espace)';
      if (live.play.dataset.playing !== String(Boolean(playing))) live.play.replaceChildren(icone(playing ? 'pause' : 'play'));
      live.play.dataset.playing = String(Boolean(playing));
      for (const step of live.steps ?? []) step.disabled = !montage.plans.length;
    }
    // (0.6.939) What the bobine has to say (a film exported, a change not kept, a sound being imported) is said by the
    // notice of the page: its line went with the fil of the bar of the top.
    if (status && status !== saidStatus) notice(status);
    saidStatus = status;
    sayUndo();
    sayGo();
  }

  // The band and its menu ----------------------------------------------------------------------------
  /** Le début d'une piste : son icône, son nom dans sa bulle. */
  function trackName(name, glyph) {
    const said = node('span', 'montage-track-name');
    said.append(icone(glyph));
    said.title = name;
    said.setAttribute('role', 'img');
    said.setAttribute('aria-label', name);
    return said;
  }
  /**
   * La ligne de titre de la bobine : son nom, qui ouvre le menu des bobines, sa durée ; à droite, ce qui reste à créer,
   * annuler et rétablir, le zoom, l'export. Repliée, elle montre ses plans en petit.
   */
  function titleBar(zooms) {
    const bar = node('div', 'bobine-barre'),
      band = node('button', 'bobine-titre'),
      name = node('span', 'bobine-nom'),
      time = node('span', 'bobine-duree mono', mono(total()) + ' S'),
      mini = node('button', 'bobine-mini'),
      // (Ceux qui attendent dans la file ou qui se créent sont déjà demandés.)
      left = todoPlans(montage).filter(({ id }) => !beingMade(id) && !film?.attend(id)).length,
      making = busy() || exporting,
      out = (exporter ??= exportButton());
    band.type = mini.type = 'button';
    band.title = 'Les bobines du projet';
    band.setAttribute('aria-haspopup', 'dialog');
    band.append(icone('film'), name, icone('chev', 'petite'));
    band.onclick = () => (sideMenu ? closeMenu({ refocus: true }) : openMenu(band));
    mini.title = 'Ouvrir la bobine';
    mini.setAttribute('aria-label', 'Ouvrir la bobine');
    mini.onclick = () => unfold();
    for (const plan of montage.plans) {
      const piece = node('span', isTodo(plan) ? 'is-todo' : ''),
        picture = pictureOf(recordOf(plan.source ?? plan.photos?.start));
      piece.style.flex = String(plan.to - plan.from);
      if (picture) piece.style.backgroundImage = 'url("' + picture + '")';
      mini.append(piece);
    }
    live.side = { band, name };
    bar.append(band, time, mini, node('span', 'bobine-vide'));
    if (left && !making) {
      const all = button('bouton doux bobine-creer', left > 1 ? 'Créer les ' + left + ' plans' : 'Créer le plan', () => void createAll());
      bar.append(all);
    }
    bar.append(zooms, out);
    side();
    return bar;
  }
  /** « Exporter » : le même bouton d'un dessin à l'autre, son menu hors de la bobine. Dessinée de nouveau, elle le fermait. */
  let exporter = null;
  function exportButton() {
    const out = button('bouton-icone bobine-export', '', () =>
      ouvrirMenu(out, [
        { mot: 'Exporter le film', icone: 'film', action: () => void exportFilm(), eteint: exportHeld(true) },
        { mot: 'Un fichier par prise', icone: 'dossier', action: () => void exportTakes(), eteint: exportHeld(false) },
      ], { dans: page?.document?.body }), null, 'Exporter');
    out.append(icone('tele'));
    return out;
  }
  /** Pourquoi la bobine ne s'exporte pas maintenant ; '' quand elle le peut. */
  function exportHeld(whole) {
    if (exporting) return 'Un export est en cours.';
    if (busy()) return 'La bobine est en cours de création.';
    if (!montage.plans.length) return 'La bobine est vide.';
    if (whole && todoPlans(montage).length) return 'Il reste des plans à créer.';
    return montage.plans.some(plan => !isTodo(plan)) ? '' : 'Aucune prise à exporter.';
  }
  /** What the title says of the bobine open, and its menu open with it. */
  function side() {
    const kept = live.side;
    if (kept && montage) {
      if (kept.name.textContent !== montage.name) kept.name.textContent = montage.name;
      kept.band.setAttribute('aria-label', 'Changer de bobine : ' + montage.name);
      kept.band.setAttribute('aria-expanded', String(Boolean(sideMenu)));
      kept.band.disabled = busy() || exporting;
    }
    paintMenu();
  }
  /** « 00:27 »: the length of a bobine in its menu. */
  const lengthWords = seconds => {
    const whole = Math.max(0, Math.round(Number(seconds) || 0));
    return `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`;
  };
  /**
   * The menu of the bobines of the project: over the bobine, at its left, never over its timeline; 372 px, a line of 44 px
   * for each (a strip of four of its pictures, its name, its length), the one open lit; under the pointer or the
   * keyboard a pencil and a bin in the place of its length. The pencil puts its name in a field, in its line; the bin
   * asks in its line, « Garder · Supprimer ». « Nouvelle bobine » is held at its foot; a long list scrolls over it.
   */
  let sideMenu = null;
  function openMenu(anchor) {
    const box = node('div', 'neuf panneau bobine-menu'),
      rows = node('div', 'bobine-menu-list'),
      foot = node('div', 'bobine-menu-foot'),
      add = node('button', 'bobine-menu-new'),
      mark = node('span', 'bobine-menu-new-box');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Bobines du projet');
    add.type = 'button';
    mark.setAttribute('aria-hidden', 'true');
    mark.append(icon('plus'));
    add.append(mark, node('span', '', 'Nouvelle bobine'));
    add.onclick = () => {
      closeMenu();
      void switchTo('new');
    };
    foot.append(add);
    box.append(rows, foot);
    sideMenu = { box, rows, anchor, editing: null, asking: null };
    box.onkeydown = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (!sideMenu.editing && !sideMenu.asking) return closeMenu({ refocus: true });
      sideMenu.editing = sideMenu.asking = null;
      paintMenu();
    };
    const document = page?.document;
    document?.body?.append(box);
    try {
      box.setAttribute('popover', 'manual');
      box.showPopover?.();
    } catch {
      // (Without « popover »: over the page by its z-index, studio/bobine.css.)
    }
    side();
    placeMenu();
    void relister();
    document?.addEventListener?.('pointerdown', besideMenu, true);
    page?.addEventListener?.('resize', placeMenu);
    (rows.querySelector?.('.is-open > .bobine-menu-pick') ?? rows.querySelector?.('.bobine-menu-pick'))?.focus?.();
  }
  /**
   * Over the bobine, its foot 7 px above it, 8 px from its left edge; never over it, nor over the bar of the top: shorter
   * then, its list scrolling. Held by its foot: a line more or less (a bobine deleted, the list read) moves its top only.
   */
  function placeMenu() {
    if (!sideMenu) return;
    const block = live.timeline?.getBoundingClientRect?.();
    if (!block) return;
    const { box } = sideMenu,
      document = page?.document,
      above = block.top - 7,
      floor = (document?.getElementById?.('top')?.getBoundingClientRect?.()?.bottom ?? 0) + 8,
      high = document?.documentElement?.clientHeight || page?.innerHeight || 0;
    box.style.left = Math.round(block.left + 8) + 'px';
    box.style.maxHeight = Math.max(120, Math.round(above - floor)) + 'px';
    box.style.bottom = Math.round(high - above) + 'px';
  }
  function besideMenu(event) {
    if (!sideMenu) return;
    const target = event.target;
    if (sideMenu.box.contains(target) || sideMenu.anchor.contains?.(target) || live.side?.band.contains?.(target)) return;
    if (target?.closest?.('.help-bubble')) return;
    closeMenu();
  }
  function closeMenu({ refocus = false } = {}) {
    if (!sideMenu) return;
    const { box } = sideMenu;
    sideMenu = null;
    try {
      if (box.matches?.(':popover-open')) box.hidePopover();
    } catch {
      // (Out of the top layer already.)
    }
    box.remove();
    page?.document?.removeEventListener?.('pointerdown', besideMenu, true);
    page?.removeEventListener?.('resize', placeMenu);
    side();
    if (refocus) live.side?.band.focus?.();
  }
  /** Les bobines du projet, relues quand leur menu s'ouvre : un film du Chat, une autre fenêtre en ont fait depuis. */
  async function relister() {
    const place = readFor;
    try {
      const { montages = [] } = await (await api('montages/' + encodeURIComponent(place))).json();
      if (readFor !== place) return;
      list = montages;
      if (!sideMenu?.editing) paintMenu();
    } catch {
      // Pas relues : le menu garde celles qu'il a.
    }
  }
  /** The bobines of the menu: the one open first (as it is now), then those of the project as they were read. */
  function menuItems() {
    return [
      {
        id: montage.id,
        name: montage.name,
        seconds: total(),
        pictures: montage.plans.map(plan => plan.source).filter(Boolean),
        open: true,
      },
      ...list.filter(item => item.id !== montage.id),
    ];
  }
  function paintMenu() {
    if (!sideMenu || !montage) return;
    const { rows } = sideMenu,
      focused = page?.document?.activeElement?.closest?.('.bobine-menu-row')?.dataset.id ?? null;
    sideMenu.field = null;
    rows.replaceChildren(...menuItems().map(menuRow));
    if (sideMenu.field) return void sideMenu.field.focus?.();
    if (!focused) return;
    const row = [...(rows.querySelectorAll?.('.bobine-menu-row') ?? [])].find(item => item.dataset.id === focused);
    (row?.querySelector('.bobine-ask-no') ?? row?.querySelector('.bobine-menu-pick'))?.focus?.();
  }
  /** A line of the menu: its strip, its name, its length; its pencil and its bin; or its question, or its field. */
  function menuRow(item) {
    const row = node('div', 'bobine-menu-row' + (item.open ? ' is-open' : ''));
    row.dataset.id = item.id;
    const records = (item.pictures ?? []).map(recordOf).filter(record => record?.outputs?.[record.outputIndex ?? 0]);
    const pictures = records.map(posterOf).filter(Boolean);
    const strip = filmStrip(node, 'bobine-menu-strip', pictures);
    if (pictures.length < records.length) {
      void completeStrip(records, (record, index) => missingThumbnail(api, record, index))
        .then(urls => strip.replaceWith(filmStrip(node, 'bobine-menu-strip', urls)))
        .catch(() => {});
    }
    if (sideMenu.asking === item.id) {
      row.classList.add('is-asking');
      const keep = button('bobine-ask-no', 'Garder', () => {
          sideMenu.asking = null;
          paintMenu();
        }),
        go = button('bobine-ask-go', 'Supprimer', () => {
          if (item.open) {
            closeMenu();
            entering = true;
            void remove().finally(() => (entering = false));
          } else {
            // (Asked once: refused, it is back in the menu as it was, its question gone.)
            sideMenu.asking = null;
            void discard(item.id);
          }
        });
      row.append(node('span', 'bobine-ask', `Supprimer « ${item.name} » ?`), keep, go);
      return row;
    }
    if (sideMenu.editing === item.id) {
      const field = node('input', 'bobine-name');
      Object.assign(field, { type: 'text', value: item.name, maxLength: MONTAGE_LIMITS.name });
      field.setAttribute('aria-label', 'Nom de la bobine');
      let done = false;
      const finish = keepIt => {
        if (done) return;
        done = true;
        sideMenu && (sideMenu.editing = sideMenu.field = null);
        const wanted = field.value.trim();
        if (keepIt && wanted && wanted !== item.name) void rename(item, wanted);
        else paintMenu();
      };
      field.onkeydown = event => {
        if (event.key === 'Enter') finish(true);
        if (event.key === 'Escape') {
          event.preventDefault?.();
          event.stopPropagation?.();
          finish(false);
        }
      };
      field.onblur = () => finish(true);
      row.classList.add('is-editing');
      row.append(strip, field);
      sideMenu.field = field;
      return row;
    }
    // (0.6.352) One the server lists as unreadable opens nothing: pressed, it is asked whether it goes.
    const pick = button('bobine-menu-pick', '', () => {
      if (item.unreadable) {
        sideMenu.asking = item.id;
        return paintMenu();
      }
      closeMenu();
      if (!item.open) void switchTo(item.id);
    });
    pick.append(strip, node('span', 'bobine-menu-name', item.name), node('span', 'bobine-menu-length', item.unreadable ? '' : lengthWords(item.seconds)));
    if (item.open) pick.setAttribute('aria-current', 'true');
    const tools = node('span', 'bobine-menu-tools');
    if (!item.unreadable)
      tools.append(
        button('bobine-menu-tool', '', () => {
          sideMenu.editing = item.id;
          paintMenu();
        }, 'edit', 'Renommer'),
      );
    tools.append(
      button('bobine-menu-tool', '', () => {
        sideMenu.asking = item.id;
        paintMenu();
      }, 'trash', 'Supprimer'),
    );
    row.append(pick, tools);
    return row;
  }
  /** A bobine renamed in its line: the one open as any change of it (kept, its files following), another by the server. */
  async function rename(item, name) {
    if (item.open) {
      change({ ...montage, name });
      return paintMenu();
    }
    const place = readFor ?? project();
    try {
      await api('montages/rename', { project: place, id: item.id, name });
      if (readFor === place) list = list.map(known => (known.id === item.id ? { ...known, name } : known));
    } catch (error) {
      notice('Renommage impossible : ' + error.message);
    }
    side();
  }
  /**
   * Another bobine, or a new one (or the next one, the one open deleted): the takes of the timeline come in from the
   * right (28 px) as they appear, in 0,38 s; its corner, its band and its ruler do not move. From its first drawing
   * (`entering`): the timeline drawn again meanwhile goes on with it where it was (glide).
   */
  let entering = false,
    enteredAt = -Infinity;
  async function switchTo(id) {
    entering = true;
    try {
      await choose(id);
    } finally {
      entering = false;
    }
  }
  function glide(lanes) {
    if (entering) {
      entering = false;
      enteredAt = performance.now();
    }
    if (performance.now() - enteredAt >= ENTER_MS || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    queueMicrotask(() => {
      if (!lanes.isConnected) return;
      const moving = lanes.animate?.([{ transform: 'translateX(28px)', opacity: 0 }, { transform: 'none', opacity: 1 }], {
        duration: ENTER_MS,
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
      });
      if (moving) moving.currentTime = Math.max(0, performance.now() - enteredAt);
    });
  }
  /**
   * What the corner of the bobine says of Annuler and Rétablir as the bobine is now: they follow every change without
   * the bobine being drawn again.
   */
  function sayUndo() {
    if (!montage) return;
    const { undo, redo } = live;
    if (undo) undo.disabled = !past.length || busy();
    if (redo) redo.disabled = !future.length || busy();
  }

  // The blocks -------------------------------------------------------------------------------------
  function takes() {
    const { section, body } = block('is-settings', 'montage-takes'),
      all = runs() ?? [],
      // La loupe et son champ, puis les Archives de ce projet seul, toutes ses conversations.
      seek = seekField(),
      archives = button('bouton-icone montage-archives', '', () => openArchives(project())),
      kinds = menuChoix({
        nom: 'Type de prise',
        choix: FILTERS.map(([id, mot]) => ({ id, mot })),
        choisi: filter,
        aligne: 'start',
        change: id => {
          filter = id;
          draw();
        },
      }),
      head = node('div', 'prises-tete'),
      // La file du serveur, en tête (studio/file.mjs).
      queue = queueBlock?.() ?? null,
      grid = node('div', 'montage-grid planche');
    section.classList.add('neuf', 'prises-studio');
    archives.append(icone('grille'));
    archives.title = 'Archives du projet';
    archives.setAttribute('aria-label', 'Archives du projet');
    kinds.classList.add('prises-sorte');
    head.append(kinds, seek, archives);
    // (0.6.906) Only its rows on the screen are in the page (pageTakes): the others are drawn as it scrolls to them.
    // A new grid is not measured yet.
    live.room = null;
    grid.addEventListener?.('scroll', pageTakes, { passive: true });
    section.setAttribute('aria-label', 'Prises du projet');
    Object.assign(live, { grid, panel: section });
    // (0.6.928) Échap while the Prises have the focus lets go of the takes chosen, as in the Archives.
    grid.addEventListener?.('keydown', event => {
      if (event.key !== 'Escape' || !choosing()) return;
      event.preventDefault?.();
      event.stopPropagation?.();
      letGoTakes();
    });
    fillTakes(all);
    // Une fois dans la page, et à chaque changement de sa largeur.
    takesSized?.disconnect();
    takesSized?.observe(grid);
    body.append(...[head, queue, grid].filter(Boolean));
    // (0.6.928) The bar of the takes chosen, at the foot of the window (studio/choix.css, `.library-bar.is-studio`, shown in the
    // Studio only): in the body of the page, never in this panel, whose layers are its own (isolation: the timeline went
    // over it), nor in the desk, which keeps only its own blocks, nor under an ancestor that holds what is fixed.
    const host = page?.document?.body ?? section;
    if (choice.bar.parentNode !== host) host.append(choice.bar);
    paintChoice();
    return section;
  }
  // La Distribution -------------------------------------------------------------------------------------------------
  /** (0.6.897) L'image d'un personnage ou d'un lieu, parmi les prises : (0.6.923) son pictogramme devant son numéro (take-tile.mjs). */
  function castMark(kept, record) {
    castKind(kept, castWord(castPanel?.memberOfTake?.(record) ?? null), { icon: dessin });
  }
  function paintCast() {
    for (const kept of live.tiles?.values?.() ?? []) if (kept.record) castMark(kept, kept.record);
  }
  /** Ceux que le panneau montre sans prise à eux (sans image, ou la leur partie), en un mot : pour savoir s'il a changé. */
  const orphanKey = () => (castPanel?.orphans?.() ?? []).map(member => member.id + member.kind + member.name).join('|');
  /** Un personnage ou un lieu qu'aucune prise ne montre : une tuile à lui, sa fiche posée contre elle. */
  function orphanTile(member) {
    const place = member.kind === 'place',
      tile = button('montage-cast-orphan', member.name, () =>
        castPanel.sheetOf() === member.id ? castPanel.closeSheet() : castPanel.openSheet(member.id, { anchor: tile }),
      place ? 'place' : 'person');
    tile.dataset.cast = member.kind;
    tile.title = `${member.name} : ${place ? 'un lieu' : 'un personnage'} sans image dans ce projet. Sa fiche lui en donne une.`;
    tile.setAttribute('aria-haspopup', 'dialog');
    // (0.6.920) A right click, the menu key: its menu (its sheet, « Supprimer »).
    tile.oncontextmenu = event => {
      if (!castMenu) return;
      event.preventDefault?.();
      castMenu(member, tile);
    };
    return tile;
  }
  /** (0.6.690) La bobine dont les prises à créer suivent la Distribution (rien tant qu'elle n'est pas lue). */
  const recast = next => recastMontage(next, castMembers());
  /** (0.6.690) Ceux de la Distribution qu'une prise à créer contient, comme le panneau de création les montre. */
  function castView(plan) {
    return castOf(plan.todo.prompt, plan.todo.cast, castMembers() ?? []).map(member => ({
      id: member.id,
      kind: member.kind,
      name: member.name,
      picture: castPictureOf(member),
      always: member.always,
    }));
  }
  /** (0.6.690) Ce qu'une prise à créer envoie de sa Distribution : [{ name, always }] de ceux qui ont une ligne « Toujours ». */
  function castArgs(plan) {
    if (!plan || !isTodo(plan)) return null;
    const said = castOf(plan.todo.prompt, plan.todo.cast, castMembers() ?? [])
      .filter(member => member.always)
      .map(member => ({ name: member.name, always: member.always }));
    return said.length ? said : null;
  }
  /** (0.6.690) Combien de prises de la bobine contiennent chaque membre : les prises à créer par leur distribution, les prises faites par leur texte. */
  function castUses() {
    const members = castMembers() ?? [],
      counts = new Map();
    if (!montage || !members.length) return counts;
    for (const plan of montage.plans) {
      const found = isTodo(plan) ? castOf(plan.todo.prompt, plan.todo.cast, members) : castOf(recordOf(plan.source)?.prompt ?? '', null, members);
      for (const member of found) counts.set(member.id, (counts.get(member.id) ?? 0) + 1);
    }
    return counts;
  }
  /** (0.6.690) Posé à la main sur une prise à créer (une carte glissée sur elle, le « + » du panneau) : une étape d'« Annuler ». */
  function castInto(id, member) {
    const plan = itemOf(id);
    if (!plan || !isTodo(plan) || !montage.plans.includes(plan)) return false;
    const given = plan.todo.cast?.given;
    change(withItemTodo(id, { ...castWith(plan.todo.cast, member), ...(given ? { given } : {}) }), { select: id });
    return true;
  }
  /**
   * (0.6.690, « Comment le lieu tient avec LTX 2.5 ») Ce que « Composer l'image de début » ferait pour une prise à créer :
   * le lieu de sa distribution en image à modifier, deux de ses personnages en autres images, par le modèle `composer`
   * (Qwen-Image-Edit). { place, people, tool }, ou { reason } quand il ne le peut pas.
   */
  function composition(id) {
    const plan = itemOf(id);
    if (!plan || !isTodo(plan) || !montage.plans.includes(plan)) return { reason: 'Ce n’est pas une prise à créer de la bobine.' };
    if (plan.todo.suite) return { reason: 'Une suite part de la fin de sa vidéo : elle n’a pas d’image de début.' };
    const cast = castOf(plan.todo.prompt, plan.todo.cast, castMembers() ?? []).filter(member => recordOf(castPictureOf(member))),
      place = cast.find(member => member.kind === 'place'),
      people = cast.filter(member => member.kind !== 'place').slice(0, 2);
    if (!place) return { reason: 'Aucun lieu de la distribution, avec son image, dans cette prise.' };
    const tool = composer();
    if (!tool) return { reason: 'Il faut Qwen-Image-Edit pour composer l’image de début.' };
    if (tool.unavailable) return { reason: `${tool.name} : ${tool.unavailable}` };
    return { place, people, tool };
  }
  /**
   * (0.6.690) L'image de début composée, puis posée au début de la prise à créer : le lieu y est, ses personnages aussi,
   * et le modèle vidéo garde leurs visages par ses cases « Sujet ». Une étape d'« Annuler » ; rien n'est posé sans image.
   */
  async function composeStart(id) {
    if (busy() || !create || heldOutside()) return null;
    const wanted = composition(id);
    if (wanted.reason) return void notice(wanted.reason), null;
    const plan = itemOf(id),
      input = member => inputOf(recordOf(castPictureOf(member))),
      args = {
        prompt: composePrompt(plan.todo.prompt, wanted.place, wanted.people),
        intention: 'Image de début d’une prise de la bobine, composée de sa distribution.',
        workflow: wanted.tool.id,
        source: input(wanted.place),
        ...(wanted.people.length ? { reference: wanted.people.map(input) } : {}),
        format: montage.format,
      };
    stop();
    await keep();
    failed.delete(id);
    making = { id, label: 'Composition de l’image de début…', fraction: null, preview: null, time: '' };
    chosen = id;
    draw();
    let record = null,
      problem = '',
      refused = null,
      halted = false;
    try {
      record = await create(
        { verb: 'create_image', args, size: filmSize() },
        {
          onProgress: (label, fraction, preview, time) => {
            if (!making) return;
            Object.assign(making, {
              label: label || making.label,
              time: time || making.time,
              fraction: Number.isFinite(fraction) ? fraction : making.fraction,
            });
            sayMaking(id);
          },
        },
      );
      if (!record) problem = 'la composition n’a pas pu commencer.';
    } catch (error) {
      if (error?.refused) refused = String(error.message ?? '');
      else if (error?.stopped) halted = true;
      else problem = error.message;
    }
    making = null;
    if (record) {
      const laid = withPhotoIn(montage, record, id, 'start');
      if (laid.montage !== montage) {
        remember(montage);
        montage = recast(laid.montage);
        pending = true;
        await keep();
      } else if (laid.reason) notice(laid.reason);
    } else if (refused !== null) {
      if (refused) notice(refused);
    } else if (!halted) failed.set(id, problem.charAt(0).toUpperCase() + problem.slice(1));
    draw();
    return record;
  }
  /** (0.6.690) La bobine où la prise à créer `id` garde `cast` comme sa distribution. */
  function withItemTodo(id, cast) {
    return {
      ...montage,
      plans: montage.plans.map(plan => {
        if (plan.id !== id) return plan;
        const { cast: _cast, ...todo } = plan.todo;
        return { ...plan, todo: Object.keys(cast).length ? { ...todo, cast } : todo };
      }),
    };
  }
  /** (0.6.458) What « Prises » shows: the takes of its filter that the search finds, in a grid or in a list. */
  function fillTakes(all) {
    const shown = all.filter(record => (filter === 'all' || (record.mediaType || 'image') === filter) && takeFound(record, sought ?? '')),
      words = (sought ?? '').trim(),
      shownIds = new Set(shown.map(record => record.id));
    // (0.6.928) The takes chosen no longer shown (another kind, a search, a take gone) are let go: never acted on unseen.
    live.shown = shown;
    for (const id of [...chosenIds]) if (!shownIds.has(id)) chosenIds.delete(id);
    const
      // (0.6.600) The take being made, first, with its name already (« PRISE 184 ») and the picture of the Flux.
      coming = !words && comingTake();
    stopComing();
    // (0.6.841) The tiles in the page, by their take: a mark given elsewhere is drawn on its tile (watchMarks).
    live.tiles = new Map();
    // (0.6.897) Before them, the characters and the places no take shows (left without an image): a tile each.
    live.orphans = orphanKey();
    const lone = filter === 'all' && !words ? (castPanel?.orphans?.() ?? []) : [];
    // (0.6.906) What the grid shows, in its order, each with what draws its tile; `drawn`: those in the page, by their
    // place in that order (pageTakes).
    live.sheet = {
      coming,
      items: [
        ...(coming ? [{ ratio: comingRatio(coming), draw: () => comingTile(comingTake() ?? coming) }] : []),
        ...lone.map(member => ({ ratio: 2.2, draw: () => orphanTile(member) })),
        ...shown.map(record => ({ id: record.id, ratio: formatDeTuile(record), draw: () => tileOf(record) })),
      ],
      drawn: new Map(),
      none:
        shown.length || coming
          ? null
          : node('p', 'montage-none', !all.length ? 'Aucune prise dans ce projet.' : words ? `Aucune prise ne correspond à « ${words} ».` : 'Aucune prise de ce type.'),
      // La feuille : aussi haute que toutes les prises, celles de l'écran posées dessus.
      feuille: node('div', 'library-sheet'),
    };
    pageTakes();
    // (0.6.929) The bar of the choice says what is left of it (a search or a kind left some takes out).
    paintChoice();
  }
  // (0.6.906) How many tiles are drawn while the grid is not measured (it is not in the page yet).
  const FIRST_TAKES = 24;
  /**
   * La planche : chaque prise à son format, dans une ou deux colonnes (studio/planche.mjs). (0.6.906, Léo le 13/12 :
   * « vas-y, virtualise ») Celles de l'écran, et d'un écran au-dessus et au-dessous, sont dans la page. Appelée quand la
   * grille défile, se remplit, change de largeur. Celle qui a le clavier et celle qu'on porte n'en sont jamais ôtées.
   */
  function pageTakes() {
    const { grid, sheet } = live;
    if (!grid || !sheet) return;
    const { items, drawn, feuille } = sheet,
      room = roomOf(),
      ranks = room ? aLEcran(room, grid.scrollTop || 0, grid.clientHeight || 0) : items.slice(0, FIRST_TAKES).map((_, at) => at),
      seen = new Set(ranks),
      active = page?.document?.activeElement;
    for (const [at, tile] of [...drawn]) {
      if (seen.has(at) || (active && tile.contains?.(active)) || tile.classList?.contains?.('is-carried')) continue;
      if (at === 0 && sheet.coming) stopComing();
      drawn.delete(at);
      if (items[at].id) live.tiles.delete(items[at].id);
    }
    for (const at of ranks) if (!drawn.has(at)) drawn.set(at, items[at].draw());
    if (room) {
      feuille.style.setProperty?.('--sheet-height', room.haut + 'px');
      for (const [at, tile] of drawn) {
        const { x, y, large, haut } = room.places[at];
        for (const [name, value] of [['x', x], ['y', y], ['w', large], ['h', haut]]) tile.style.setProperty?.('--tile-' + name, value + 'px');
        const kept = items[at].id ? live.tiles.get(items[at].id) : null;
        if (!kept) continue;
        sizeTile(kept, large, haut);
        if (kept.media === 'audio') kept.card.classList.toggle('is-small', large < SMALL);
      }
    }
    // (In their order, those kept out of the screen too: a tile that stays is never moved, it would lose the keys.)
    put(feuille, [...drawn].sort(([one], [other]) => one - other).map(([, tile]) => tile));
    put(grid, [...(items.length ? [feuille] : []), ...(sheet.none ? [sheet.none] : [])]);
  }
  /** Où va chaque prise, dans la largeur que la grille a ; null tant qu'elle n'est pas dans la page. */
  function roomOf() {
    const { grid, sheet } = live,
      style = grid.isConnected ? page?.getComputedStyle?.(grid) : null,
      wide = (grid.clientWidth || 0) - (Number.parseFloat(style?.paddingLeft) || 0) - (Number.parseFloat(style?.paddingRight) || 0);
    if (!(wide > 0)) return null;
    if (live.room?.wide !== wide || live.room.sheet !== sheet)
      live.room = { ...poserLesPrises(sheet.items.map(item => item.ratio), wide), wide, sheet };
    return live.room;
  }
  /** Le format de la prise qui se crée. */
  const comingRatio = coming => (coming.kind === 'audio' ? 2.2 : coming.kind === 'object' ? 1 : Math.min(2.6, Math.max(0.5, coming.ratio || 16 / 9)));
  function stopComing(always = false) {
    // (Redessinée, la même continue dans sa nouvelle vignette.)
    if (!always && live.player && comingTake()?.of === live.player.of) return;
    live.player?.arreter();
    live.player = null;
  }
  /**
   * (0.6.600) The take being made in the Prises: its number and the Flux the screen shows (its picture so far when it
   * has one). It is no button: nothing is done with it before it exists.
   */
  function comingTile(coming) {
    const { take, kind, start } = coming;
    // (0.6.841) The tile of a take (take-tile.mjs), without what is pressed: its picture so far and its number, (0.6.923)
    // the pictogram of its kind before it.
    const track = kind ?? 'video',
      kept = takeTile({ node, icon: dessin, media: track, still: true, named: 'montage-take is-coming' }),
      { card: tile, pick } = kept;
    tile.dataset.kind = track;
    tile.setAttribute('role', 'img');
    tile.setAttribute('aria-label', (Number.isInteger(take) ? 'Prise ' + take : 'Prise') + ', en cours de création');
    if (live.player?.of !== coming.of) {
      live.player?.arreter();
      live.player = Object.assign(enCours({ depart: start ?? '', petit: true }), { of: coming.of });
    }
    live.player.poser(pick);
    live.player.dire(coming);
    kept.numberText.textContent = Number.isInteger(take) ? String(take) : '';
    kept.number.hidden = !Number.isInteger(take);
    tile.append(pick, kept.shade, kept.number);
    return tile;
  }
  const Observer = page?.ResizeObserver ?? null,
    takesSized = Observer ? new Observer(() => pageTakes()) : null;
  /** La prise montrée sur la scène : sa vignette entourée, sans redessiner la planche. */
  let shownThere = null;
  function sceneShows(id = null) {
    if (id === shownThere) return;
    live.tiles?.get(shownThere)?.card.classList.remove('sur-la-scene');
    live.tiles?.get(id)?.card.classList.add('sur-la-scene');
    shownThere = id;
  }
  /**
   * (0.6.458, Bobine Pro, B01) « Chercher une prise »: the takes shown follow each letter, the rest of the page
   * untouched. Échap empties it, then closes it. (0.6.896, Léo le 13/12) In the head itself: its loupe, and its field
   * that opens towards the left, between the loupe and « Archives du projet » (studio/prises.css grows it); it was a row of
   * its own under the head, which pushed the takes down at once. (0.6.910, Léo le 14/12 : « il faut que la loupe, elle
   * soit à droite pour qu'elle bouge pas ») The loupe after its field: it stays where it is, the field opens at its left.
   */
  function seekField() {
    const box = node('span', 'montage-search'),
      open = sought !== null,
      loupe = button('bouton-icone montage-seek', '', toggleSeek, null, open ? 'Fermer la recherche' : 'Chercher une prise'),
      field = node('input', 'montage-search-words'),
      // (Reprises de leur haut : descendue, la recherche laissait voir les plus anciennes de ce qu'elle trouve.)
      again = () => live.grid && ((live.grid.scrollTop = 0), fillTakes(runs() ?? []));
    box.dataset.open = String(open);
    loupe.setAttribute('aria-expanded', String(open));
    field.type = 'search';
    field.value = sought ?? '';
    field.placeholder = 'Numéro ou mots du texte';
    field.autocomplete = 'off';
    field.spellcheck = false;
    field.tabIndex = open ? 0 : -1;
    field.setAttribute('aria-label', 'Chercher une prise');
    field.oninput = () => {
      sought = field.value;
      again();
    };
    field.onkeydown = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault?.();
      event.stopPropagation?.();
      if (!field.value) return toggleSeek();
      field.value = sought = '';
      again();
    };
    loupe.append(icone('cherche'));
    box.append(field, loupe);
    Object.assign(live, { seek: field, seekTool: loupe, seekBox: box });
    return box;
  }
  /** The search opened or closed in place (nothing drawn again: it slides); closed, every take is shown again. */
  function toggleSeek() {
    const open = sought === null,
      { seekBox: box, seekTool: loupe, seek: field } = live;
    sought = open ? '' : null;
    if (!box) return redrawTakes();
    const said = open ? 'Fermer la recherche' : 'Chercher une prise';
    box.dataset.open = String(open);
    loupe.title = said;
    loupe.setAttribute('aria-label', said);
    loupe.setAttribute('aria-expanded', String(open));
    field.tabIndex = open ? 0 : -1;
    if (!open && field.value) {
      field.value = '';
      if (live.grid) fillTakes(runs() ?? []);
    }
    (open ? field : loupe).focus?.({ preventScroll: true });
  }
  /** (0.6.458) « Prises » alone drawn again (its search, its grid or its list): the screen goes on as it was. */
  function redrawTakes() {
    if (!root || !montage) return;
    if (!parts || !root.replaceChild) return draw();
    const focused = page?.document?.activeElement,
      old = parts.takes,
      next = takes();
    root.replaceChild(next, old);
    parts.takes = next;
    if (focused && old.contains?.(focused)) refocus(focused, next);
  }
  /**
   * A take of « Prises »: (0.6.841, his words of 05/12: « il faut vraiment qu'on garde le même format partout ») the
   * tile of the Archives (take-tile.mjs), in a grid as in a list: its picture (a sound, its wave), its number at its
   * top left with the pictogram of its kind before it, the star at its top right, « J'aime » and « Je n'aime pas » at
   * its bottom right. (« on s'attend à ce qu'il s'ouvre en grand ») A click opens it in the
   * window of a take, as in the Archives; it goes to the Studio (its screen, a case of the panel, the bobine) by being
   * carried there. A double click lays it at the end of the bobine, a right click opens its menu.
   */
  function tileOf(record) {
    const index = record.outputIndex ?? 0,
      output = record.outputs?.[0] ?? {},
      marks = () => record.outputs?.[index] ?? {},
      track = trackOf(record),
      sounds = track === 'music' || track === 'effects',
      name = Number.isInteger(output.take) ? 'Prise ' + output.take : 'Création',
      // (0.6.528) An object in 3D: there, greyed for the bobine with its reason (« griser, pas cacher »); it is
      // opened, it is never laid.
      refused = track === 'object' ? OBJECT_REFUSED.bobine : '',
      kept = takeTile({
        node,
        icon: dessin,
        media: sounds ? 'audio' : track,
        sound: sounds ? soundOf(record) : null,
        // (0.6.928, Léo le 14/12) Chosen by its number, as in the Archives (its case, the bar at the foot of the page).
        chooses: true,
        named: 'montage-take' + (refused ? ' is-refused' : ''),
      }),
      { card: tile, pick } = kept;
    tile.dataset.kind = track;
    tile.dataset.id = record.id;
    kept.record = record;
    if (record.id === shownThere) tile.classList.add('sur-la-scene');
    live.tiles?.set(record.id, kept);
    castMark(kept, record);
    if (sounds) {
      kept.kind.hidden = false;
      kept.kind.replaceChildren(dessin('pl-son'), dessin('pl-son'));
    }
    // (Its click does what is expected of it, « on s'attend à ce qu'il s'ouvre en grand »: only the rest is said.) The
    // name of a sound, cut on its tile, whole here.
    const whole = sounds ? `${name} · ${soundOf(record).name}` : name;
    pick.title = whole + ' : double-cliquez pour la poser à la fin de la bobine, ou glissez-la';
    const kindName = { video: 'vidéo', image: 'image', object: 'objet 3D' }[track] ?? 'son';
    pick.setAttribute('aria-label', name + ', ' + kindName);
    // Comme dans les Archives, le numéro tronqué sur une vignette étroite reste lisible dans sa bulle.
    kept.numberText.textContent = Number.isInteger(output.take) ? String(output.take) : '';
    kept.number.hidden = !Number.isInteger(output.take);
    kept.number.dataset.tip = 'Choisir la ' + name.toLowerCase();
    kept.number.setAttribute('aria-label', kept.number.dataset.tip);
    if (refused) pick.title = `${name}. ${refused}`;
    const small = pictureOf(record);
    if (sounds) {
      // Its wave, read by the server from its file, the same for every tile of it (waveLevels).
      if (output.waveUrl) void waveLevels(output.waveUrl).then(levels => paintWave(kept, levels));
    } else if (small)
      pick.append(Object.assign(node('img'), { src: small, alt: '', loading: 'lazy', draggable: false }));
    else if (track === 'video' && output.originalUrl) {
      // Its first picture, of which a small one is made for the next time (and for the timeline).
      const first = Object.assign(node('video'), { muted: true, preload: 'metadata', playsInline: true, draggable: false });
      first.src = output.originalUrl + '#t=0.1';
      // (0.6.142) Once made it is shown on the timeline too.
      first.onloadeddata = () =>
        void Promise.resolve(thumbnail(api, record, 0, first))
          .then(() => {
            if (pictureOf(record) && montage?.plans.some(plan => plan.source?.runId === record.id)) update();
          })
          .catch(() => {});
      pick.append(first);
    } else pick.append(node('span', 'montage-take-blank'));
    // The star, « J'aime » and « Je n'aime pas »: kept with the take as the Archives keep them (keepMark), drawn again
    // by what hears them (watchMarks, below). A press on one is not a press on the take.
    const press = (event, change) => {
      event?.stopPropagation?.();
      void keepMark(api, record, index, change, notice);
    };
    kept.star.onclick = event => press(event, { favorite: marks().favorite !== true });
    opinionsOf(kept, {
      node,
      icon: dessin,
      given: marks().opinion,
      press: (opinion, event) => press(event, { opinion: marks().opinion === opinion ? null : opinion }),
    });
    for (const button of [kept.star, kept.like, kept.dislike, kept.number])
      button.ondblclick = event => event?.stopPropagation?.();
    paintMarks(kept, marks());
    paintChosen(kept);
    tile.append(...tileParts(kept));
    // (0.6.169, his words of 21/11) « Le double click doit le mettre dans la timeline. » The click waits the time of a
    // double click: the second one lays it, the take not opened. (0.6.841) The click opens it in the window of a take.
    // (0.6.928, Léo le 14/12 : « quand on clique sur un numéro de prise, ça agisse exactement comme dans Archive ») Its
    // number chooses it or lets it go (Maj + clic: every take from the last chosen); Ctrl + clic on its picture too, and a
    // simple click while takes are chosen.
    kept.number.onclick = event => {
      event?.stopPropagation?.();
      if (event?.shiftKey) stretchTake(record);
      else toggleTake(record);
    };
    pick.onclick = event => {
      if (event?.shiftKey) return void stretchTake(record);
      if (event?.ctrlKey || event?.metaKey || choosing()) return void toggleTake(record);
      if ((event?.detail ?? 1) > 1) return;
      if (opening) timers.clear(opening);
      // (Entrée, or the space bar: at once.)
      if (!event?.detail) return void openTake(record);
      opening = timers.set(() => {
        opening = null;
        openTake(record);
      }, DOUBLE_CLICK);
    };
    tile.ondblclick = () => {
      if (opening) timers.clear(opening);
      opening = null;
      if (refused) return;
      lay(record);
    };
    tile.onkeydown = event => {
      // (0.6.600) Maj + Entrée on its picture lays it at the end of the bobine (Entrée alone opens it, as the click).
      if (event.key !== 'Enter' || !event.shiftKey || (event.target && event.target !== pick)) return;
      event.preventDefault?.();
      if (!refused) lay(record);
    };
    // A right click, the menu key, or a long press: its menu (the actions of the Studio, Ouvrir, Supprimer).
    tile.oncontextmenu = event => {
      if (!takeMenu) return;
      event.preventDefault?.();
      if (opening) timers.clear(opening);
      opening = null;
      takeMenu(record, tile, pick);
    };
    let holding = null;
    tile.onpointerdown = event => {
      if (event.pointerType !== 'touch' || !takeMenu) return;
      holding = timers.set(() => takeMenu(record, tile, pick), 550);
    };
    tile.onpointerup = tile.onpointercancel = tile.onpointerleave = () => holding && timers.clear(holding);
    // (Its picture is what is carried: a button of its own in the tile, which is carried whole.)
    // (Un objet 3D ne va pas dans la bobine : seule la scène le prend.)
    tile.draggable = pick.draggable = true;
    tile.ondragstart = event => {
      if (opening) timers.clear(opening);
      opening = null;
      carried = refused ? null : record;
      event.dataTransfer?.setData?.('text/plain', name);
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy';
      // (0.6.169) « Aussi intuitif que dans Studio »: carried small, at the size of a take of the track,
      // tilted, as the Studio carries its takes; the tile stays where it was, dimmed (studio/prises.css), and the
      // timeline shows where it would go (carry). (0.6.600) The cases of the
      // panel of creation take it too (carryInto: the Studio).
      dragImage?.(tile, event.dataTransfer, sounds ? 'audio' : track, output.take, carriedSize(record));
      carryInto?.(record);
      tile.classList.add('is-carried');
      if (root) root.dataset.carrying = sounds ? 'sound' : track;
      // (0.6.152) A photo carried lights up the places where it can go: the timeline is drawn with them.
      if (track === 'image') update();
    };
    tile.ondragend = () => {
      const was = carried;
      carried = null;
      carryInto?.(null);
      tile.classList.remove('is-carried');
      if (root) delete root.dataset.carrying;
      uncarry();
      if (was && track === 'image') update();
    };
    return tile;
  }
  // (0.6.928, Léo le 14/12) ------------------------------------------------------- the choice of several takes
  // As in the Archives (library.mjs): a take chosen by its number, by Ctrl + clic on its picture, by Maj + clic (every
  // take between the last chosen and this one, in the order of the Prises); as soon as one is, every number shows its
  // case and a simple click on a take chooses it or lets it go instead of opening it; the bar at the foot of the page
  // (take-choice.mjs, the same as the Archives) acts on those chosen; Échap in the Prises lets go of all.
  const chosenIds = new Set();
  let anchorTake = null;
  const choosing = () => chosenIds.size > 0;
  /** The takes chosen, in the order of the Prises. */
  const chosenTakes = () => (live.shown ?? []).filter(record => chosenIds.has(record.id));
  const takeOutput = record => record.outputs?.[record.outputIndex ?? 0] ?? record.outputs?.[0] ?? {};
  function setChosen(ids, on) {
    for (const id of ids) {
      if (on) chosenIds.add(id);
      else chosenIds.delete(id);
    }
    if (!chosenIds.size) anchorTake = null;
    paintChoice();
  }
  function toggleTake(record) {
    const on = !chosenIds.has(record.id);
    if (on) anchorTake = record.id;
    setChosen([record.id], on);
  }
  function stretchTake(record) {
    const ids = (live.shown ?? []).map(item => item.id),
      from = ids.indexOf(anchorTake),
      to = ids.indexOf(record.id);
    if (from < 0 || to < 0) return toggleTake(record);
    anchorTake = record.id;
    setChosen(ids.slice(Math.min(from, to), Math.max(from, to) + 1), true);
  }
  const letGoTakes = () => setChosen([...chosenIds], false);
  function paintChosen(kept) {
    const on = chosenIds.has(kept.record?.id);
    kept.card.classList.toggle('is-chosen', on);
    kept.number.setAttribute('aria-pressed', String(on));
  }
  const choice = choiceBar({
    node,
    icon,
    notice,
    letGo: () => letGoTakes(),
    run: id => {
      const records = chosenTakes();
      if (id === 'download') return void downloadTakes(records, { api, node, notice, outputOf: takeOutput });
      if (id === 'bobine') {
        // At the end of the bobine of the page, as takes chosen in the Archives are (bring).
        brought = records.filter(record => record.mediaType !== 'object');
        return layBrought();
      }
      if (id === 'remove') return askRemoveTakes();
      const change = choiceChange(records.map(takeOutput), id);
      for (const record of records) void keepMark(api, record, record.outputIndex ?? 0, change, notice);
      paintChoice();
    },
  });
  choice.bar.classList.add('is-studio');
  /** What the page shows of the choice: the cases, the tiles chosen, the bar at the foot of the page. */
  function paintChoice() {
    live.grid?.classList?.toggle('is-choosing', choosing());
    for (const kept of live.tiles?.values?.() ?? []) if (kept.record) paintChosen(kept);
    const records = chosenTakes();
    if (!records.length) return choice.paint(0);
    choice.paint(records.length, {
      why: {
        download: records.some(record => takeOutput(record).originalUrl) ? '' : 'Ces prises n’ont pas leur fichier ici.',
        bobine: !montage
          ? 'Aucune bobine n’est ouverte.'
          : records.every(record => record.mediaType === 'object')
            ? 'Un objet 3D ne va pas sur une bobine.'
            : '',
        remove: !removeAll ? 'Supprimer n’est pas disponible ici.' : deleteHeld() || '',
      },
      pressed: choicePressed(records.map(takeOutput)),
    });
  }
  /** « Supprimer »: asked above the bar first, how many takes go, the bobines that use them; ✕ or Échap keep them. */
  function askRemoveTakes() {
    const records = chosenTakes(),
      why = deleteHeld();
    if (!records.length || !removeAll) return;
    if (why) return void notice(why);
    const montages = [...new Set(records.flatMap(record => takeOutput(record).montages ?? []))];
    choice.ask(
      deleteQuestion({
        node,
        icon,
        record: { outputs: records.map(takeOutput), montages },
        media: records[0].mediaType || 'image',
        many: records.length > 1,
        onKeep: () => {
          choice.unask();
          choice.acts.remove.focus?.();
        },
        onDelete: async () => {
          choice.unask();
          const gone = await removeAll(records);
          setChosen(gone.map(record => record.id), false);
        },
      }),
    );
  }
  /**
   * (0.6.841) A mark given or taken back, here or elsewhere (the Archives, the window of a take): the take of the
   * project that is the same one says it, its tile drawn again at once.
   */
  watchMarks(told => {
    for (const record of runs() ?? []) {
      if (!sameTake(record, told)) continue;
      const output = record.outputs?.[told.index];
      if (output && output !== told.output) marked(output, told.change);
      const kept = live.tiles?.get(record.id);
      if (kept && output) paintMarks(kept, output);
    }
    // (0.6.928) What the bar of the choice says pressed follows (a refusal put back, a mark given elsewhere).
    if (choosing()) paintChoice();
  });
  /**
   * (0.6.169) The size a take carried from « Prises » is drawn at under the pointer: that of a take on
   * the track of the takes, at its own format; a sound, a strip of a sound.
   */
  function carriedSize(record) {
    const lane = live.lane?.getBoundingClientRect?.(),
      tall = Math.round(Math.min(64, Math.max(36, (lane?.height || 56) - 8))),
      track = trackOf(record);
    if (track === 'music' || track === 'effects') return { width: Math.round(tall * 2.2), height: Math.round(tall * 0.6) };
    const { width, height } = record.outputs?.[0] ?? {},
      ratio = width > 0 && height > 0 ? width / height : 16 / 9;
    return { width: Math.round(tall * Math.min(2, Math.max(0.6, ratio))), height: tall };
  }

  function screen() {
    const { section, body } = block('is-preview', 'montage-screen'),
      stage = node('div', 'montage-stage'),
      frame = node('div', 'montage-frame'),
      blank = node('div', 'montage-blank'),
      // (0.6.875) The light of the plan shown, under everything the frame holds (lightScreen).
      glow = node('canvas', 'montage-frame-light'),
      video = node('video'),
      // (0.6.169) The player that loads the next clip while the one shown is read; the picture after it.
      spare = node('video'),
      warm = node('img'),
      picture = node('img'),
      caption = node('span', 'montage-caption'),
      // (0.6.457, Bobine Pro, B01-B02) Its own row under the screen: the time at the left; in the middle « Au début »,
      // « Prise précédente », the reading, « Prise suivante », « À la fin »; at the right the loop, the sound, the format
      // and the full screen. Icons alone, their words on hover.
      transport = node('div', 'montage-transport'),
      times = node('span', 'montage-times'),
      controls = node('span', 'montage-controls'),
      tools = node('span', 'montage-tools'),
      playButton = button('montage-play', '', play, 'play'),
      steps = [
        button('montage-step', '', () => seek(0), 'first', 'Au début (Origine)'),
        button('montage-step', '', () => toCut(-1), 'previous', 'Prise précédente'),
        button('montage-step', '', () => toCut(1), 'forward', 'Prise suivante'),
        button('montage-step', '', () => seek(total()), 'end', 'À la fin (Fin)'),
      ],
      loop = button('montage-tool montage-loop', '', toggleLoop, 'loop'),
      mute = button('montage-tool montage-mute', '', toggleQuiet, 'volume'),
      full = button('montage-tool montage-full', '', () => toggleFull(section), 'fullscreen'),
      time = node('span', 'montage-clock'),
      whole = node('span', 'montage-clock-total', ' / ' + mono(total())),
      format = node('select', 'montage-format');
    section.classList.add('neuf', 'scene');
    section.setAttribute('aria-label', 'Aperçu de la bobine');
    // (0.6.463) It takes the keys when it is pressed, as the timeline: on the whole screen, the desk (outside it) no
    // longer has them, and a click on the picture left them to the page (the space bar, Origine and Fin did nothing).
    section.tabIndex = -1;
    // (Its buttons said again when the full screen is left by Échap.)
    // (0.6.821, his feedback of 05/12) Shown whole, the line of progress of the bobine over the foot of its picture:
    // the time gone by, the line to click or to pull, its length (take-player.mjs). It goes when the pointer rests,
    // comes back when it moves, and moves nothing; let go by the mouse, the keys are the screen's again.
    const progress = screenProgress({
      node,
      what: 'la bobine',
      seek: time => seek(time),
      home: () => section,
      toggle: () => play(),
    });
    watchIdle(page?.document);
    section.onfullscreenchange = () => {
      sayTools();
      sayTime();
    };
    // The frame has the shape of the film, as large as its block lets it be (studio/scene.css).
    frame.style.aspectRatio = `${montage.width} / ${montage.height}`;
    frame.style.setProperty?.('--ratio', String(montage.width / montage.height));
    // (0.6.874, his word of 12/12: « au début, c'est un carré noir, et après, c'est un carré avec le logo Moodix au
    // milieu ») The empty screen of the Studio: the format and the size of the film in the middle, « 2:3 · 896 × 1344 »
    // (show). (0.6.893) No Éclipse any more, under a take to create either.
    const blankWord = node('p', 'montage-blank-word');
    blank.append(blankWord);
    for (const player of [video, spare]) Object.assign(player, { playsInline: true, preload: 'auto', hidden: true });
    Object.assign(picture, { alt: '', hidden: true });
    Object.assign(warm, { alt: '', hidden: true });
    // (The player of the next clip after what is said over the frame: the page puts it under, studio/scene.css.)
    glow.setAttribute?.('aria-hidden', 'true');
    // (The light last in the frame, drawn under the rest by the sheet: what the frame holds keeps its place.)
    frame.append(blank, picture, video, caption, spare, progress.element, glow);
    // (0.6.600, PlanVideo) The bobine and the number of the take under the head at its top left (0.6.926: its
    // pictogram, the number). (0.6.895) Nothing at its top right any more (« Voir l’image 183 »): a type clicked at the
    // left gives the screen of the page back (studio.mjs, leaveBobine).
    const tag = node('span', 'montage-frame-tag');
    tag.setAttribute('aria-hidden', 'true');
    // (0.6.868, maquette « lecteur V7 ») The same player as under a take looked at: the actions of the take under the
    // head at the right of the media (sayActs), and the fine line of progress at the joint of the screen and its bar,
    // a small mark where two plans meet.
    const acts = node('div', 'studio-bar-acts player-acts'),
      line = playerLine({ node, what: 'la bobine', seek: time => seek(time), home: () => section });
    stage.classList?.add?.('player-stage');
    frame.append(tag, acts);
    // (0.6.841) A take of the Prises carried to the screen and dropped there: shown on it (showTake, what a click on
    // its tile did before: the click opens it in the window of a take now).
    stage.ondragover = event => {
      if (!carried) return;
      event.preventDefault?.();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      stage.classList.add('is-target');
    };
    stage.ondragleave = () => stage.classList.remove('is-target');
    stage.ondrop = event => {
      if (!carried) return;
      event.preventDefault?.();
      stage.classList.remove('is-target');
      showTake(carried);
    };
    // (0.6.148, capture 82) The format of the bobine, under the preview at the right of the time: it
    // decides the size of all that will be created; the takes laid follow their own frame setting.
    format.setAttribute('aria-label', 'Format de la bobine');
    for (const item of FORMATS) format.append(Object.assign(node('option', '', item.label), { value: item.id, selected: item.id === montage.format }));
    // (0.6.519, maquette « format et résolution », variant A) Its resolution beside it, a list of glass of its own:
    // « 16:9 ⌄ » and « 720p ⌄ », each line with its exact size. A format chosen keeps the resolution (montageSizeIn).
    const resolution = node('select', 'montage-resolution');
    resolution.setAttribute('aria-label', 'Résolution de la bobine');
    live.resolution = resolution;
    sayFormat(format);
    format.onchange = () => {
      if (heldWhy()) return void sayFormat(format);
      handSized.add(montage.id);
      change({ ...montage, format: format.value, ...montageSizeIn(montage, format.value, sizeRefused) });
    };
    resolution.onchange = () => {
      if (!chooseSize(resolution.value)) sayFormat(format);
    };
    // (0.6.162) What is asked to Moodix AI was between the time and the format. (0.6.456, Bobine Pro, B01) It is above
    // « Créer » now (createPanel): with panels of 316 px, the preview is 576 px wide at 1280 × 720, and its field went
    // on two lines there.
    // (0.6.893) The loop and the sound after the time, at the left: the right keeps the format and the full screen.
    times.append(time, whole, loop, mute);
    // (0.6.463) A button of the row pressed with the mouse gives the keys back to the preview: a button keeps the space
    // bar, Origine and Fin (root.onkeydown), and the space bar pressed it again (« Prise suivante » went on, « Boucle »
    // was let go, « Plein écran » left it) while Origine and Fin did nothing, at 1280 × 720 the only way to the start
    // and the end. With the keyboard (Tab, then the space bar or Entrée), the focus stays on the button.
    for (const control of [...steps, playButton, loop, mute, full]) {
      const act = control.onclick;
      control.onclick = event => {
        act(event);
        if (event?.detail > 0) section.focus?.({ preventScroll: true });
      };
    }
    controls.append(steps[0], steps[1], playButton, steps[2], steps[3]);
    // (0.6.867) The two lists stay, unseen (their value and their `change` are still the truth); the picker shows them.
    format.hidden = resolution.hidden = true;
    tools.append(format, resolution, pickerOf().element, full);
    reelPicker.update(reelModel());
    transport.append(times, controls, tools);
    stage.append(frame);
    body.append(stage, line.element, transport);
    // (Room at the top of the stage only when the frame would go under what its corners say: playerRoom.)
    if (typeof page?.ResizeObserver === 'function') {
      live.watching?.disconnect?.();
      live.watching = new page.ResizeObserver(() => fitStage());
      live.watching.observe(stage);
    }
    stop();
    media?.flux?.arreter();
    for (const player of [...(media?.players ?? []), ...(media?.sounds.values() ?? [])]) untie(player);
    media = { light: glow, lit: null, video, spare, players: [video, spare], warm, picture, blank, blankWord, caption, frame, sounds: new Map(), flux: null, tag, stage, acts, acted: null };
    Object.assign(live, {
      clock: time,
      whole,
      play: playButton,
      steps,
      format,
      tools: { loop, mute, full, section },
      progress,
      line,
    });
    sayTools();
    return section;
  }
  /**
   * The format of the bobine in its list: the one chosen, what the list shows of it (« 16:9 », glass-menu.mjs), and
   * whether it can be changed.
   */
  function sayFormat(format) {
    // (0.6.519) Its face says the format alone (« 16:9 »), the resolution has its own list; each line of the list says
    // the size the bobine would take in it, its resolution kept (montageSizeIn). A fixed size greys them (heldWhy).
    const held = heldWhy();
    for (const option of format.options ?? format.children ?? []) {
      const size = option.value === montage.format ? montage : montageSizeIn(montage, option.value, sizeRefused);
      if (size) Object.assign(option.dataset, { face: option.value, note: `${size.width} × ${size.height}` });
      delete option.dataset.faceMore;
      shut(option, held && option.value !== montage.format ? held : '');
    }
    holdList(format, held, 'Format de la bobine');
    // (Set even when it is the same: the list of glass says its face again, its size perhaps another.)
    format.value = montage.format;
    format.disabled = busy();
    if (live.resolution) sayResolution(live.resolution);
    reelPicker?.update(reelModel());
  }
  /**
   * (0.6.865, his word of 10/12) The list of the resolution: every size of its format (montageSizeChoices), each line
   * its pixels (« 1344 × 768 ») and the usual name of the size in its note (« 720p »), as the bar of the Studio says
   * them; one a model of its takes to create does not make greyed with why (sizeRefused: « Wan 2.2 fait au plus 1280 px
   * de côté. »). The size of a bobine of before that is none of them, a line of its own among them.
   */
  function sizeLines() {
    const lines = montageSizeChoices(montage.format, sizeRefused),
      own = lines.some(line => line.width === montage.width && line.height === montage.height);
    // (0.6.931) Out of the lists: the button of the format leaves it out of its scale, which does not move with it.
    if (!own) lines.push({ width: montage.width, height: montage.height, off: sizeRefused(montage), outside: true });
    return lines
      .sort((a, b) => a.width * a.height - b.width * b.height)
      .map(line => ({ ...line, value: `${line.width}x${line.height}`, label: sizeLabel(line), tag: sizeTag(line) }));
  }
  /**
   * (0.6.865) Why no take to create of this bobine can be made at `size` by its model: the first model of a new take
   * that does not make it (its `limits`, as the Studio greys it: sizeRefusal), '' when they all do. A suite keeps the
   * size of its video; a model this computer cannot run says its own reason on its card.
   */
  function sizeRefused(size) {
    for (const plan of montage?.plans ?? []) {
      if (!isTodo(plan) || verbOf(plan) !== 'create_video') continue;
      const id = modelFor('create_video', familyOf(plan)),
        tool = id ? workflowOf('create_video', id) : null,
        why = tool?.limits ? sizeRefusal(size, tool.limits, tool.name) : '';
      if (why) return why;
    }
    return '';
  }
  /** (0.6.865) The size `value` (« 1344x768 ») chosen for the bobine, if it may be: true when it is now its size. */
  function chooseSize(value) {
    const line = sizeLines().find(item => item.value === value);
    if (!montage || !line || line.off || heldWhy()) return false;
    // (Chosen by hand, even the size it has: its first video no longer gives it its own, handSized.)
    handSized.add(montage.id);
    if (line.width !== montage.width || line.height !== montage.height)
      change({ ...montage, width: line.width, height: line.height });
    return true;
  }
  function sayResolution(select) {
    const held = heldWhy(),
      lines = sizeLines(),
      chosen = `${montage.width}x${montage.height}`;
    const key = lines.map(line => line.value).join('|');
    if (select.dataset.lines !== key) {
      select.dataset.lines = key;
      select.replaceChildren(
        ...lines.map(line => {
          const option = Object.assign(node('option', '', line.label), { value: line.value });
          Object.assign(option.dataset, { face: line.label, note: line.tag });
          return option;
        }),
      );
    }
    for (const option of select.options ?? select.children ?? []) {
      const line = lines.find(item => item.value === option.value);
      option.selected = option.value === chosen;
      // (The size it has stays choosable even when refused: greyed, it would read as no size at all.)
      shut(option, option.value === chosen ? '' : line?.off || (held ? held : ''));
    }
    holdList(select, held, 'Résolution de la bobine');
    // (Its own size refused by a model of its takes: said in the bubble of the list, as on the card of the take.)
    const refused = lines.find(line => line.value === chosen)?.off;
    if (refused && !held) select.title = `${sizeLabel(montage)} : ${refused}`;
    select.value = chosen;
    select.disabled = busy();
  }
  /** (0.6.519) An option that cannot be chosen, with why in its bubble (glass-menu.mjs); `why` '' lets it be chosen. */
  function shut(option, why) {
    option.disabled = Boolean(why);
    if (why) option.title = why;
    else option.removeAttribute?.('title');
  }
  /**
   * (0.6.519, question 3 of the maquette) A list of the size greyed while the size is fixed, why in its bubble
   * (« Taille fixée : … Retirez-les pour la changer. »): it still opens, its other lines greyed with the same why.
   * Not disabled: a button disabled says nothing under the pointer. Its own words in its bubble else (the bubble
   * keeps the last one set).
   */
  function holdList(select, held, words) {
    // (Its other classes kept: the one the list of glass gives it once it is shown as a button hides it.)
    const named = (select.className.replace(/(^|\s)is-held(?=\s|$)/g, '') + (held ? ' is-held' : '')).trim();
    if (select.className !== named) select.className = named;
    const tip = held || words;
    if (select.getAttribute?.('title') !== tip && select.dataset?.tip !== tip) select.title = tip;
    if (held) select.setAttribute?.('aria-description', held);
    else select.removeAttribute?.('aria-description');
  }
  /**
   * (0.6.519) Why the format and the resolution of the bobine cannot be changed: a video is laid on it (sizeHeld).
   * « Taille fixée : la bobine a déjà des vidéos, en 16:9 · 720p · 1344 × 768. Retirez-les pour la changer. » ''
   * when they can.
   */
  function heldWhy() {
    if (!sizeHeld(montage)) return '';
    const said = [montage.format, sizeLabel(montage)].filter(Boolean);
    return `Taille fixée : la bobine a déjà des vidéos, en ${said.join(' · ')}. Retirez-les pour la changer.`;
  }
  /**
   * (0.6.463) The preview kept on the whole screen while the rest of the bobine is drawn again (draw): the frame takes
   * the shape of the film, its list the format chosen.
   */
  function reshape() {
    frameTo();
    if (live.format) sayFormat(live.format);
  }

  // « À créer » -------------------------------------------------------------------------------------
  /** (0.6.144) The arguments a take to create is asked with (creationOf): thrown, in the user's words, when a take it needs is gone. */
  function argsOf(wanted, family = DEFAULT_MODEL) {
    const named = (item, what) => {
      const record = recordOf(item.source);
      if (!record) throw new Error(`${what} n’est plus dans le projet.`);
      return { ...inputOf(record), ...(item.frame ? { frame: item.frame } : {}) };
    };
    const args = { prompt: wanted.prompt, intention: 'Prise d’une bobine, demandée dans la Bobine.', duration: wanted.duration },
      model = modelFor(wanted.verb, family);
    if (model) args.workflow = model;
    if (wanted.format) args.format = wanted.format;
    // (0.6.190) « L’image de début », no longer « La photo de début »: « image » in every word of the Bobine
    // (capture 104); (0.6.198) the track too (IMAGES), the data keep their keys (photos).
    if (wanted.start) args.start_image = named(wanted.start, wanted.start.frame ? 'La vidéo d’avant' : 'L’image de début');
    if (wanted.end) args.end_image = named(wanted.end, 'L’image de fin');
    if (wanted.continues) args.source = named({ source: wanted.continues }, 'La vidéo continuée');
    // (0.6.462, Bobine Pro, B05) Its subjects, under their role (`reference`): the server gives them to the slots of its model.
    if (wanted.subjects?.length) args.reference = wanted.subjects.map((item, at) => named(item, `Le sujet ${at + 1}`));
    // (0.6.600, his choice 11 of 04/12) What the panel of creation set for it besides (its seed, its camera, the
    // settings of its model, its LoRAs): never over what the bobine says itself (its text, its length, its images, its
    // model).
    for (const [key, value] of Object.entries(wanted.extra?.args ?? {})) if (!(key in args)) args[key] = value;
    return args;
  }
  /** (0.6.144) The size a take is made at: the one of its film (a continuation keeps the size of its video, the server sees to it). */
  const filmSize = () => ({ width: montage.width, height: montage.height });
  /**
   * (0.6.148) The model a take to create would be made with: asked to the server once for each kind of
   * take (its verb and its inputs, never its text), kept, and said in its line. Null while it is asked.
   */
  function modelOf(id) {
    const plan = itemOf(id);
    // (0.6.347) Not for a take made meanwhile (its line still drawn, sayModels): read as one to create, it
    // threw, and the answer of the server just come for its kind was thrown away with it, asked again later.
    if (!plan || !isTodo(plan) || !estimate) return null;
    const probe = plan.todo.prompt.trim() ? montage : withItemChanged(montage, id, { prompt: 'Prise.' }),
      wanted = creationOf(probe, id, lengthOf, { limits, abilities });
    if (wanted.reason) return null;
    let args;
    try {
      args = argsOf(wanted, familyOf(plan));
    } catch {
      return null;
    }
    const { prompt: _prompt, intention: _intention, duration: _duration, ...inputs } = args,
      key = JSON.stringify([wanted.verb, inputs, filmSize()]),
      known = models.get(key),
      // (0.6.346) Said missing before (doubt): asked again, and said as it was until the server answers.
      again = doubted.delete(key);
    if (known && !again) return known === 'asking' ? null : known;
    if (!known) models.set(key, 'asking');
    void Promise.resolve(estimate({ verb: wanted.verb, args: { ...args, prompt: 'Prise.' }, size: filmSize() }))
      .then(seen => {
        // (0.6.153) A model this computer lacks: what its download is (files, size), from the server.
        models.set(key, { name: seen?.workflowName ?? '', missing: Boolean(seen?.missing), offer: seen?.missing && typeof seen.missing === 'object' ? seen.missing : null });
        // (0.6.600) No « À créer » any more: the names on the bobine, and the panel told of its take (its family).
        sayModels();
        tellElement();
      })
      // (Not known now, the chat model answering say: asked again the next time.)
      .catch(() => models.delete(key));
    return known && known !== 'asking' ? known : null;
  }
  const inPanel = () => Boolean(page?.document?.activeElement && parts?.create?.contains?.(page.document.activeElement));
  function sayModels() {
    for (const [id, said] of live.models ?? []) {
      const plan = itemOf(id),
        model = plan ? modelOf(id) : null;
      if (!model) continue;
      // (0.6.461, Bobine Pro, B04) A model listed keeps the name of its family (« MiniMax H3 »); one this computer lacks
      // is in amber.
      if (!videoOf(familyOf(plan)) && said.textContent !== model.name) said.textContent = model.name;
      if (model.missing) said.dataset.missing = 'true';
      else delete said.dataset.missing;
    }
    // (0.6.459, Bobine Pro, B01) And on its piece of the timeline.
    for (const [id, span] of live.pieceModels ?? []) {
      const plan = itemOf(id),
        name = plan && isTodo(plan) ? modelName(plan) : '';
      if (name && span.textContent !== name) span.textContent = name;
    }
  }
  /** (0.6.210) A take to create that goes on from the video before it: it has no start of its own. */
  const isSuite = plan => Boolean(plan.todo.suite) && !plan.photos?.start;
  function closePieces({ refocus = false } = {}) {
    if (!pieceMenu) return;
    const { menu, beside, anchor } = pieceMenu;
    pieceMenu = null;
    page?.removeEventListener?.('pointerdown', beside, true);
    closePopup(menu);
    menu.remove?.();
    anchor.setAttribute?.('aria-expanded', 'false');
    if (refocus && anchor.isConnected !== false) anchor.focus?.();
  }
  /**
   * (0.6.461, Bobine Pro, B04) Why the model of a take to create does not take its image of `side` ('start', 'end'): it
   * stays in its card, greyed with this reason, and is not sent ('' when it takes it, or when its model is not known).
   */
  function notTaken(plan, side) {
    const able = abilities(plan);
    if (!able || takesPhoto(plan, side, able, partsOf(plan, limits(plan)).count)) return '';
    return `${able.name} ne prend pas d’${side === 'start' ? 'image de début' : 'image de fin'} : elle reste là, mais n’est pas envoyée.`;
  }
  /**
   * (0.6.461, Bobine Pro, B04) Why an image of `side` ('start', 'end') is not laid in a take to create, its model not
   * taking it, with the models that do: « MiniMax H3 ne prend pas d’image de début : choisissez LTX 2.5, pi H3 ou
   * Wan 2.2. » ('' when it takes it, or when its model is not known). What « + » of its card says; (0.6.475) its place
   * on the track Images too, greyed with these words, and an image dropped there is refused with them.
   */
  function untaken(plan, side) {
    const able = abilities(plan),
      count = partsOf(plan, limits(plan)).count;
    if (!able || takesPhoto(plan, side, able, count)) return '';
    const role = side + '_image',
      verb = side === 'start' || !(isSuite(plan) || count > 1) ? 'create_video' : 'extend_video',
      takers = (videoModels() ?? []).filter(item => (item[verb]?.roles?.[role]?.count ?? 0) > 0),
      others = orList(takers.map(item => item.name)),
      what = side === 'start' ? 'image de début' : 'image de fin';
    return `${able.name} ne prend pas d’${what}${others ? ' : choisissez ' + others : ''}.`;
  }
  /**
   * (0.6.475) Why the image `laid` puts in a take to create already in the bobine (withPhoto: `{ montage, chosen }`)
   * would not be sent: the model that take has now does not take it there (untaken). '' otherwise, and for a take laid
   * with it, whose model is one that takes it (stamped). Dropped on the track beside its places, it went there anyway.
   */
  function unsentPhoto(laid) {
    const before = itemOf(laid.chosen),
      after = laid.montage.plans.find(plan => plan.id === laid.chosen);
    if (!isTodo(before) || !isTodo(after)) return '';
    const key = source => JSON.stringify(source ?? null),
      changed = which => Boolean(after.photos?.[which]) && key(after.photos[which]) !== key(before.photos?.[which]),
      side = ['start', 'end'].find(changed);
    return side ? untaken({ ...after, todo: { ...after.todo, model: familyOf(before) } }, side) : '';
  }
  /** (0.6.462, Bobine Pro, B05) The verb the first part of a take to create is asked with: a suite continues its video. */
  const verbOf = plan => (isSuite(plan) ? 'extend_video' : 'create_video');
  /** (0.6.462) How many subjects a model of the list takes with `verb` (subjectsTaken); none for one this computer cannot run. */
  const subjectsOf = (model, verb) => (model?.[verb] && !model[verb].unavailable ? subjectsTaken({ takes: { [verb]: model[verb].roles } }, verb) : 0);
  /**
   * (0.6.462, Bobine Pro, B05) Why the model of a take to create takes no subject ('' when it takes some, or when it is not
   * known): without their LoRA (a workflow of LTX 2.5 that lacks it), in a suite beside the video it continues (LTX 2.5:
   * its engine does not put them together), or never (pi H3, Wan 2.2). The models that take some are named.
   */
  function noSubject(plan) {
    const able = abilities(plan),
      verb = verbOf(plan);
    if (!able || subjectsTaken(able, verb) > 0) return '';
    const others = orList((videoModels() ?? []).filter(item => item.family !== familyOf(plan) && subjectsOf(item, verb) > 0).map(item => item.name));
    if (able.takes?.[verb]?.reference?.lora === false) return `${able.name} : un sujet demande son LoRA, que son workflow n’a pas.${others ? ' Pour des sujets : ' + others + '.' : ''}`;
    if (verb === 'extend_video' && subjectsTaken(able, 'create_video') > 0)
      return `${able.name} ne prend pas de sujet dans une suite.${others ? ' Pour une suite avec des sujets : ' + others + '.' : ''}`;
    return `${able.name} ne prend pas de sujet${others ? ' : choisissez ' + others : ''}.`;
  }
  /**
   * (0.6.462, Bobine Pro, B05) Why the subject `at` of a take to create is not sent ('' when it is): its model takes none, or
   * fewer. It stays in its card, greyed with this reason, as an image its model does not take (notTaken).
   */
  function subjectLeft(plan, at) {
    const none = noSubject(plan);
    if (none) return none + ' Il reste là, mais n’est pas envoyé.';
    const able = abilities(plan),
      taken = subjectsTaken(able, verbOf(plan));
    return at < taken ? '' : `${able.name} prend ${taken} sujet${taken > 1 ? 's' : ''} au plus : celui-ci reste là, mais n’est pas envoyé.`;
  }
  /**
   * What a take to create is at, on its take of the timeline and in its line. (0.6.200) « En cours » without its
   * figure, which the button of « Créer » says (« 1 sur 1 · 40 % »): « 40 % » was said four times (check of 21/11,
   * overload, problem 2). Only a take followed here after a reload, which no button of the Bobine makes, says how
   * far it is, in its line (`line`) alone.
   */
  const stateOf = (id, { line = false } = {}) =>
    beingMade(id)
      ? 'En cours' + (line && making?.id !== id && Number.isFinite(beingMade(id).fraction) ? ` · ${Math.round(beingMade(id).fraction * 100)} %` : '')
      : writing?.id === id
        ? 'Moodix AI écrit'
        : (inSeries() && filling.ids.slice(filling.done).includes(id)) || film?.attend(id)
          ? 'En attente'
          : failed.has(id) || film?.rate(id)
            ? 'Échec'
            : '';
  /** (0.6.155) Whether there is more of « À créer » under its bottom. */
  function fade(lines = live.list) {
    if (!lines || !(lines.clientHeight > 0)) return;
    lines.dataset.more = String(lines.scrollTop + lines.clientHeight < lines.scrollHeight - 2);
  }
  /** What the button says: how many takes « Créer » makes, or where the creation is. */
  function sayGo() {
    if (!montage) return;
    // (0.6.175) A work going on outside the Bobine: said above the button, which waits for its end (sayWait).
    const held = outside();
    sayWait();
    if (!live.goMain) return;
    const ready = creatable().reduce((sum, item) => sum + item.parts, 0),
      running = inSeries(),
      count = running ? filling.ids.length : ready;
    // (0.6.194) Nor while Moodix AI arranges the bobine: lit, its click was refused without a word (createAll).
    live.goMain.disabled =
      writing || arranging || enrichingId || held ? true : running ? filling.stage === 'running' : !create || !ready || Boolean(making);
    // (0.6.194, audit of 21/11, A4) Greyed, it says why under the pointer; lit, nothing.
    const why = live.goMain.disabled ? whyGreyed(held) : '';
    if (why) live.goMain.dataset.tip = why;
    else delete live.goMain.dataset.tip;
    live.goMain.dataset.state = running ? filling.stage : '';
    live.goLabel.textContent = running
      ? filling.stage === 'paused'
        ? `Reprendre · ${filling.done} sur ${count}`
        : `${Math.min(filling.done + 1, count)} sur ${count}` + (Number.isFinite(making?.fraction) ? ` · ${Math.round(making.fraction * 100)} %` : '') + (filling.pausing ? ' · pause demandée' : '')
      : ready
        ? `Créer ${plural(ready, 'prise')}`
        : 'Créer';
    // (Being made, the button fills from the left as the take is made.)
    live.goFill.style.width = running && filling.stage === 'running' ? Math.round((((filling.done + (making?.fraction ?? 0)) / Math.max(1, count)) * 100)) + '%' : '0%';
    if (live.pause) {
      live.pause.hidden = !running || filling.stage !== 'running';
      live.pause.disabled = Boolean(filling?.pausing);
    }
    // (0.6.153) The wand and the Éclipse follow the texts as they are written, the panel not drawn again.
    const texts = seriesOf(montage, lengthOf).map(item => Boolean(item.prompt));
    if (live.wand) live.wand.disabled = !wand && (busy() || Boolean(enrichingId) || Boolean(held) || !texts.some(Boolean));
    if (live.agent) live.agent.disabled = busy() || wand || Boolean(held) || !texts.some(has => !has);
    // (0.6.475) Greyed, each says why under the pointer, as « Créer » does; lit, what it does (their names stay that).
    if (live.wand) live.wand.title = (live.wand.disabled && partWhy('wand', held, texts)) || WAND_TIP;
    if (live.agent) live.agent.title = (live.agent.disabled && partWhy('agent', held, texts)) || AGENT_TIP;
  }
  /**
   * (0.6.475) Why the wand (`part` 'wand') or the Éclipse ('agent') is greyed (sayGo), in the words the page says it
   * elsewhere: the work going on (`held`, outside the Bobine; refusal, in it), the wand in the hand, or the texts of
   * the takes to create (`texts`: whether each has one). Greyed, they kept their usual bubble: « Moodix AI écrit ce
   * qui se passe dans les prises sans texte » over a bobine whose takes all have one.
   */
  function partWhy(part, held, texts) {
    if (held) return held;
    if (busy()) return refusal();
    if (part === 'wand' && enrichingId) return 'Moodix AI enrichit le texte d’une prise : attendez la fin.';
    if (part === 'agent' && wand) return 'Le mode Enrichir est ouvert : Échap, ou la baguette, pour le fermer.';
    if (!texts.length) return 'Aucune prise à créer dans cette bobine.';
    return part === 'wand'
      ? 'Un texte vide ne s’enrichit pas : écrivez d’abord ce qui se passe dans une prise.'
      : 'Toutes les prises à créer ont déjà un texte : rien à écrire.';
  }
  /**
   * (0.6.194, audit of 21/11, A4) Why « Créer » is greyed (sayGo), in the words the page says it elsewhere:
   * the work going on (`held`: outside the Bobine, said above the button too), or what the first take to
   * create that cannot be made lacks (its text, its model, the video it goes on from). Greyed, it was left
   * unexplained: « Raccords », nothing to create, said nothing of where to begin.
   */
  function whyGreyed(held) {
    if (held) return held;
    if (writing || arranging || inSeries() || making) return refusal();
    if (enrichingId) return 'Moodix AI enrichit le texte d’une prise : attendez la fin.';
    if (!create) return '';
    const series = seriesOf(montage, lengthOf, { limits, abilities, writable }),
      can = new Set(creatable().map(item => item.id)),
      first = series.find(item => !can.has(item.id));
    if (!series.length) return 'Aucune prise à créer dans cette bobine.';
    if (!first) return '';
    // (0.6.479) Its files all here, the engine of a new installation alone to fetch: what it lacks.
    if (first.ready && modelMissing(first.id) && engineOnly(modelOf(first.id).offer))
      return 'Il manque le moteur de génération.';
    if (first.ready && modelMissing(first.id)) return `${modelName(itemOf(first.id)) || modelOf(first.id).name} n’est pas sur cet ordinateur.`;
    if (!first.ready && !first.prompt && !first.blocked)
      return series.filter(item => !item.ready && !item.prompt && !item.blocked).length > 1
        ? 'Écrivez ce qui se passe dans les prises à créer.'
        : 'Écrivez ce qui se passe dans la prise à créer.';
    return first.reason || 'Elle continue la prise d’avant, qui ne peut pas être créée.';
  }
  const modelMissing = id => Boolean(modelOf(id)?.missing);
  /**
   * The takes « Créer » makes, in the order of the bobine: those ready whose model is on this computer,
   * and those that go on from one of them (a take whose model is missing leaves its suite aside too).
   */
  function creatable() {
    const ready = [];
    for (const item of seriesOf(montage, lengthOf, { limits, abilities, writable }))
      if (item.ready && !modelMissing(item.id) && (!item.after || ready.some(other => other.id === item.after))) ready.push({ id: item.id, parts: item.parts });
    return ready;
  }

  // Creating ----------------------------------------------------------------------------------------
  /**
   * (0.6.142) Creates a take to create: what is asked is read on the bobine (creationOf), made by the
   * Studio as one of its takes (`create`), and the take to create becomes the take made. One at a time;
   * the bobine is not changed meanwhile. Its failure is said in its line.
   */
  async function makePlan(id) {
    if (making || writing || !create) return null;
    const wanted = creationOf(montage, id, lengthOf, { limits, abilities });
    if (wanted.reason) {
      failed.set(id, wanted.reason);
      return null;
    }
    let args;
    // (0.6.600) What the panel of creation keeps for it (lot 4): sent with it.
    const extra = itemOf(id)?.todo?.studio?.extra ?? {};
    try {
      args = argsOf({ ...wanted, extra }, familyOf(itemOf(id)));
      // (0.6.690) La ligne « Toujours » de ceux qu'elle contient, ajoutée à son prompt par le serveur.
      const said = castArgs(itemOf(id));
      if (said) args.cast = said;
    } catch (error) {
      failed.set(id, error.message);
      return null;
    }
    // (22/12) Its camera, as the Studio sends it: along the relief of its image of start, no word of the camera then. Not
    // for a take made in parts (the movement is the whole take's), nor once its image or its model is another.
    const guide =
      extra.guide?.ball && extra.guide.family === familyOf(itemOf(id)) && args.start_image && !args.reference && !wanted.parts
        ? extra.guide.ball
        : null;
    if (guide) {
      delete args.camera;
      delete args.camera_speed;
      args.maquette = true;
    }
    stop();
    await keep();
    failed.delete(id);
    making = { id, label: 'Préparation…', fraction: null, preview: null, time: '' };
    chosen = id;
    head = planStarts(montage)[montage.plans.findIndex(plan => plan.id === id)] ?? head;
    status = '';
    draw();
    let record = null,
      problem = '',
      // (0.6.175) Refused by a work begun outside the Bobine meanwhile: its reason, no failure of the take.
      refused = null,
      // (0.6.176) Stopped from outside the Bobine (« Arrêter » of the Studio, « Interrompre la réponse » of
      // the Chat): a stop as its own is, nothing failed. It was noted « Échec · Génération arrêtée. »
      halted = false;
    try {
      record = await create(
        // (0.6.181) `place`: where its take goes here, kept by the server with it (layMissed).
        {
          verb: wanted.verb,
          args,
          size: filmSize(),
          place: { id: montage.id, plan: id, from: wanted.from },
          ...(guide ? { maquette: { source: args.start_image, ball: guide } } : {}),
          ...(Array.isArray(extra.styles) ? { styles: extra.styles } : {}),
          ...(extra.edits && typeof extra.edits === 'object' ? { edits: extra.edits } : {}),
        },
        {
          // (0.6.182) `time`: how long it has been in the making, as the Studio counts and says it (« 1 min 12 s »).
          onProgress: (label, fraction, preview, time) => {
            if (!making) return;
            Object.assign(making, {
              label: label || making.label,
              time: time || making.time,
              fraction: Number.isFinite(fraction) ? fraction : making.fraction,
              preview: preview ?? making.preview,
            });
            sayMaking(id);
            show({ sync: false });
          },
        },
      );
      if (!record) problem = 'la création n’a pas pu commencer.';
    } catch (error) {
      if (error?.refused) refused = String(error.message ?? '');
      else if (error?.stopped) halted = true;
      else problem = error.message;
    }
    const stopped = Boolean(filling?.stopping) || halted;
    making = null;
    if (record) {
      // (0.6.152) A take made in parts: its first part made, what is left of it stays to create.
      const laid = withTodoMade(montage, id, record, { from: wanted.from, limits, partId: newId() });
      // (0.6.295) Laid, and said so, only where its take to create still is: said laid in a bobine that had
      // it no more, it was never laid again (layMissed), and an « Annuler » that changed nothing was kept.
      if (laid !== montage) {
        remember(montage);
        montage = laid;
        laidHere.add(record.id);
        pending = true;
        // Kept at once: the take exists, the bobine must say so.
        await keep();
      }
    } else if (refused !== null) {
      if (refused) notice(refused);
    } else if (!stopped) failed.set(id, problem.charAt(0).toUpperCase() + problem.slice(1));
    draw();
    return record;
  }
  /** Le métal d'un plan qui se fait : où il en est. */
  function sayPlan(id) {
    const made = beingMade(id);
    if (made && live.planOf === id) live.plan.dire({ fraction: made.fraction ?? null, mot: made.label, apercu: made.preview });
  }
  /** How far the take being made is, where it is said without drawing again: the bar and the words of its take, its line. */
  function sayMaking(id) {
    sayPlan(id);
    if (live.making) live.making.textContent = stateOf(id);
    const line = live.states?.get(id);
    if (line) {
      line.textContent = stateOf(id, { line: true });
      line.hidden = !line.textContent;
    }
    sayStep();
  }
  /**
   * (0.6.182, audit of 21/11, B1) Above the button, the step the engine is at for the take being made and
   * how long it has been, as the Studio says them under « Générer »: the Bobine said « En cours · 40 % » and
   * nothing else, minutes long. In amber when the engine lacks video memory and tries again more slowly,
   * as the card of the Chat turns amber: said nowhere here, the take seemed to hang. Above the button and
   * not in the line of the take: at 1280 × 720 the end of a line is under the fade of the list.
   */
  function sayStep() {
    if (!live.step) return;
    const { label = '', time = '' } = montage?.plans.map(plan => beingMade(plan.id)).find(Boolean) ?? {},
      words = said => [said, time].filter(Boolean).join(' · ');
    // (0.6.200) On one line at 1280 × 720: short there when its words would take two (SHORT_STEPS), whole in its bubble.
    live.step.hidden = !words(label);
    sayShort(live.step, words(SHORT_STEPS.get(label) ?? label), words(label));
  }
  /**
   * (0.6.200, check of 21/11, overload, problem 4) Why « Créer » waits for a work going on outside the Bobine,
   * above it: short on one line (SHORT_WAITS), whole in its bubble and in that of « Créer » (sayGo). Never with
   * the step of a take followed here, which the button waits for: the two lines, two lines high each, made
   * « À créer » scroll for a single take at 1280 × 720.
   */
  function sayWait() {
    if (!live.waiting) return;
    const held = outside();
    live.waiting.hidden = !held || Boolean(live.step && !live.step.hidden);
    sayShort(live.waiting, briefly(held), held);
  }
  /**
   * (0.6.200) Words said short on their line, whole in its bubble when they are not the same, or when the line cuts
   * them all the same (words this page has none shorter for, cut with « … »): measured shown.
   */
  function sayShort(line, short, whole) {
    if (line.textContent !== short) line.textContent = short;
    const bubble = short !== whole || line.scrollWidth > line.clientWidth ? whole : '';
    line.title = bubble;
    if (!bubble) delete line.dataset.tip;
  }
  /**
   * Le serveur peut-il faire ce film seul, page fermée ou non ? Tous les plans à créer sont prêts, écrits, chacun d'un
   * tenant. Sinon la page les demande un à un : un texte à écrire d'abord, une prise en plusieurs parts, un guide de caméra
   * à dessiner.
   */
  function filmReady(ready) {
    const todos = montage.plans.filter(isTodo);
    return (
      ready.length === todos.length &&
      ready.every(({ id, parts }) => {
        const { todo } = itemOf(id);
        return parts === 1 && Boolean(todo.prompt.trim()) && !todo.studio?.extra?.guide;
      })
    );
  }
  /** Le film laissé à la file : la bobine gardée d'abord, le serveur la lit. */
  async function sendFilm() {
    pending = true;
    await keep();
    if (pending) return;
    try {
      await film.partir(readFor, montage.id);
    } catch (error) {
      notice(error.message);
    }
    draw();
  }
  /** (0.6.148) « Créer n prises »: at once, in the order of the bobine, one after the other. */
  async function createAll() {
    if (busy() || !create) return;
    // (0.6.152) A take made in parts is in the series once by part: « Créer 3 prises ».
    const ready = creatable(),
      ids = ready.flatMap(item => Array.from({ length: item.parts }, () => item.id));
    if (!ids.length) return;
    for (const id of ids) failed.delete(id);
    if (film && filmReady(ready)) return sendFilm();
    // (`most`: how long the series may become, its parts counted again as they are made, recount.)
    filling = { stage: 'running', ids, done: 0, pausing: false, stopping: false, most: ids.length * 2 };
    return run(filling);
  }
  /**
   * (0.6.160) A part of a take was just made: the parts left to make are counted again on what is left of
   * it. They were counted once, at « Créer »; but a model makes a part a little shorter or longer than it
   * is asked. Shorter, what is left no longer fits in the parts foreseen: the series ended with a piece
   * of the take still to create. Much longer, a part was asked of a take already whole, refused, and the
   * series stopped before the takes after it.
   */
  function recount(series, id) {
    const left = itemOf(id),
      need = isTodo(left) ? partsOf(left, limits(left)).count : 0;
    let have = 0;
    while (series.ids[series.done + have] === id) have++;
    // (Never without end: a model that made next to nothing each time would be asked again and again.)
    const count = Math.min(need, have + Math.max(0, series.most - series.ids.length));
    if (count !== have) series.ids.splice(series.done, have, ...Array.from({ length: count }, () => id));
  }
  /** The takes of the series not made yet, each in its turn; a pause waits for the end of the one being made. */
  async function run(series) {
    if (filling !== series || making) return;
    Object.assign(series, { stage: 'running', pausing: false });
    draw();
    while (series.done < series.ids.length) {
      if (filling !== series) return;
      if (series.stopping) break;
      if (series.pausing) {
        Object.assign(series, { stage: 'paused', pausing: false });
        return draw();
      }
      // (0.6.155) Without its text: Moodix AI writes it first, then it is made.
      const id = series.ids[series.done];
      if (isTodo(itemOf(id)) && !itemOf(id).todo.prompt.trim() && !(await writeFor(id, series))) break;
      if (filling !== series) return;
      if (series.stopping) break;
      const record = await makePlan(id);
      if (filling !== series) return;
      // (Refused or stopped: the series ends there, what is made stays.)
      if (!record) break;
      series.done++;
      recount(series, id);
    }
    if (filling === series) filling = null;
    draw();
  }
  function stopSeries() {
    if (!filling) return;
    // (0.6.155) Moodix AI writing a take of the series: let go, at once.
    filling.controller?.abort();
    if (writing?.series) writing = null;
    if (filling.stage === 'paused' || !making) {
      filling = null;
      return draw();
    }
    filling.stopping = true;
    halt();
  }

  /**
   * (0.6.155) A take of the series without its text: Moodix AI writes it from its pictures, as the Éclipse
   * does, « MOODIX AI ÉCRIT » in its line; then it is made. What it could not write is said in its line,
   * and the series ends there. Whether it was written.
   */
  async function writeFor(id, series) {
    const plan = itemOf(id),
      asked = plan ? picturesFor(plan) : null;
    if (!write || !asked) {
      failed.set(id, 'Moodix AI n’a rien à regarder : posez une image de début ou de fin, ou écrivez ce qui se passe.');
      return false;
    }
    const controller = (series.controller = new AbortController());
    writing = { id, at: 1, of: 1, controller, series: true };
    chosen = id;
    draw();
    try {
      const written = String((await write(asked, { signal: controller.signal }))?.prompt ?? '').trim();
      if (controller.signal.aborted || filling !== series) return false;
      if (!written) throw new Error('Moodix AI n’a rien écrit.');
      writing = null;
      remember(montage);
      montage = recast(withItemChanged(montage, id, { prompt: written }));
      pending = true;
      await keep();
      return true;
    } catch (error) {
      if (!controller.signal.aborted) failed.set(id, 'Texte non écrit : ' + error.message);
      return false;
    } finally {
      if (writing?.controller === controller) writing = null;
      if (series.controller === controller) series.controller = null;
    }
  }

  // Enrichir (0.6.153) -------------------------------------------------------------------------------
  /** The wand taken or put down (« jusqu'à Échap ou un nouveau clic sur la baguette »). */
  function toggleWand(on = !wand) {
    if (on && (busy() || !enrich || heldOutside())) return;
    wand = on;
    update();
  }
  /**
   * The keys heard by the page itself, wherever the focus is (a click with the wand takes none): Échap
   * puts the wand down; (0.6.154) Ctrl+Z « Annuler », Ctrl+Maj+Z and Ctrl+Y « Rétablir », but in a field
   * being typed in (its own text comes back there).
   */
  function pageKeys(event) {
    if (!root) return;
    onKey(event);
    // (0.6.160) A window open over the page (Paramètres, a confirmation) has the keys: Ctrl+Z pressed in
    // it undid a gesture of the bobine behind it, unseen.
    if (page?.document?.querySelector?.('dialog[open]')) return;
    if (wand && event.key === 'Escape') return toggleWand(false);
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const { tagName, isContentEditable } = event.target ?? {};
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tagName) || isContentEditable) return;
    // (0.6.600) The bobine is under the Studio now: its keys there.
    const view = globalThis.document?.body?.dataset?.view;
    if (view && view !== 'studio') return;
    const key = String(event.key).toLowerCase(),
      back = key === 'z' && !event.shiftKey;
    if (!back && !(key === 'z' && event.shiftKey) && key !== 'y') return;
    event.preventDefault?.();
    travel(back);
  }
  /**
   * A take to create enriched by Moodix AI: its text detailed, nothing changed of what happens in it.
   * An empty text is not enriched. Written meanwhile by the user, theirs stays. « Annuler » (Ctrl+Z)
   * gives back the text of before.
   */
  async function enrichOne(id) {
    if (!enrich || enrichingId || busy() || heldOutside()) return;
    const plan = itemOf(id);
    if (!isTodo(plan)) return;
    const before = plan.todo.prompt,
      asked = before.trim();
    if (!asked) return void notice('Un texte vide ne s’enrichit pas : écrivez d’abord ce qui se passe.');
    enrichingId = id;
    update();
    let written = '';
    // (Let go with the page: its answer, late, writes nothing.)
    const controller = (enriched = new AbortController());
    try {
      // (0.6.589, « Enrichissement intelligent ») Its start and end images go with it: the text agrees with them.
      const seen = picturesFor(plan),
        verb = plan.todo.suite ? 'extend_video' : 'create_video',
        inputs = [
          ...(seen?.start
            ? [{ role: seen.verb === 'extend_video' ? 'source' : 'start_image', source: seen.start }]
            : []),
          ...(seen?.end ? [{ role: 'end_image', source: seen.end }] : []),
        ];
      const answer = await enrich(
        { prompt: asked, verb, ...(inputs.length ? { inputs } : {}) },
        { signal: controller.signal },
      );
      written = String(answer?.prompt ?? '').trim();
      if (controller.signal.aborted) return;
      if (!written) throw new Error('Moodix AI n’a rien écrit.');
      // (The images not looked at, said once it is written: the text came from its words alone. (0.6.590) Not for
      // an enrichment let go meanwhile.)
      if (answer?.unseen === 'blind') notice('Enrichi d’après le texte seul : ce modèle de chat ne voit pas les images.');
    } catch (error) {
      if (controller.signal.aborted) return;
      enrichingId = null;
      notice('Texte non enrichi : ' + error.message);
      return update();
    }
    enrichingId = null;
    const now = itemOf(id);
    if (!isTodo(now) || now.todo.prompt !== before) return update();
    change(withItemChanged(montage, id, { prompt: written }));
    lit = id;
    update();
    timers.set(() => {
      if (lit !== id) return;
      lit = null;
      update();
    }, 1200);
  }

  // The list and the track (0.6.153, capture 78) -------------------------------------------------------
  /** The line of a take to create and the take on the track, with its photos: lit together under the pointer. */
  function linked(id, on) {
    hovered = on ? id : hovered === id ? null : hovered;
    for (const element of [live.lines?.get(id), ...(live.pieces?.get(id) ?? [])]) if (element?.dataset) element.dataset.linked = String(on);
  }
  /** The take chosen from its line, brought into the timeline when it is zoomed; its line brought into the list. */
  function reveal(id, { line = false } = {}) {
    const target = line ? live.lines?.get(id) : live.pieces?.get(id)?.[0];
    target?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  /**
   * (0.6.346) A model said missing may be there now, downloaded in Paramètres › Modèles or from a card of the
   * chat: what the server said of it was kept until the page was loaded again (« LTX 2.5 n’est pas sur cet
   * ordinateur », « Télécharger · 20,0 Go »). Asked again the next time it is looked at (modelOf), and a
   * download of it under way looked for again (watch). A model said there is not asked again.
   */
  function doubt() {
    for (const [key, known] of models) if (known?.missing) doubted.add(key);
    watched.clear();
  }
  /**
   * (0.6.464, relecture des lots 5 et 6, n° 9) The models that make videos read again (relist), then shown as they are
   * now: « À créer » drawn again, or its models only under a text being written (as modelOf does).
   */
  function relisted() {
    void Promise.resolve()
      .then(() => relist())
      .then(() => {
        if (!root || !montage) return;
        if (parts?.create && !inPanel()) update();
        else sayModels();
      })
      .catch(() => {});
  }

  // Moodix AI writes ------------------------------------------------------------------------------
  /**
   * (0.6.146) What Moodix AI is shown of a take to create to write what happens in it: the picture it
   * starts on (its start photo, else the end of the video it goes on from, else the photo the take
   * before it arrives on), the picture it ends on (its end photo), its length, and what happens in the
   * take before it. Null when it has nothing to look at.
   */
  function picturesFor(plan) {
    const before = montage.plans[montage.plans.indexOf(plan) - 1],
      link = linkOf(montage, plan.id, lengthOf),
      named = (source, more = {}) => {
        const record = recordOf(source);
        return record ? { ...inputOf(record), ...more } : null;
      },
      start = plan.photos?.start
        ? named(plan.photos.start)
        : link.kind === 'suite' || link.kind === 'last'
          ? named(before.source, { frame: 'last' })
          : link.kind === 'wait' && before.photos?.end
            ? named(before.photos.end)
            : null,
      end = plan.photos?.end ? named(plan.photos.end) : null,
      // (0.6.477, N11) A take made with boxes (MOSS Image) by its caption, never by their JSON.
      told = before && !isTodo(before) ? layoutCaption(recordOf(before.source)?.prompt) : '',
      previous = String((before ? (isTodo(before) ? before.todo.prompt : told) : '') ?? '').trim();
    if (!start && !end) return null;
    return {
      // (0.6.159) A suite towards its photo too: it is made as a continuation since 0.6.152 (creationOf),
      // and was still written as a clip of its own, the whole scene said again.
      verb: link.kind === 'suite' || link.kind === 'last' ? 'extend_video' : 'create_video',
      seconds: Math.round((plan.to - plan.from) * 10) / 10,
      ...(start ? { start } : {}),
      ...(end ? { end } : {}),
      ...(previous ? { previous: previous.slice(0, 1200) } : {}),
    };
  }
  /**
   * (0.6.146) The Éclipse: Moodix AI writes what happens in each take to create that has no text yet,
   * from its pictures, one at a time and in the order of the bobine; what the user wrote is left as it
   * is. Nothing is made: « Créer » does.
   */
  async function askAgent() {
    if (busy() || !write || heldOutside()) return;
    const blank = montage.plans.filter(plan => isTodo(plan) && !plan.todo.prompt.trim()).map(plan => plan.id);
    if (!blank.length) return;
    stop();
    const controller = new AbortController(),
      mine = (writing = { id: null, at: 0, of: blank.length, controller });
    let problem = '',
      done = 0,
      unseen = 0;
    status = '';
    draw();
    await keep();
    for (const id of blank) {
      if (writing !== mine) return;
      if (controller.signal.aborted) break;
      const plan = itemOf(id),
        start = planStarts(montage)[montage.plans.indexOf(plan)],
        asked = plan ? picturesFor(plan) : null;
      mine.at++;
      // (Nothing to look at: left to the user.)
      if (!asked) {
        unseen++;
        continue;
      }
      mine.id = id;
      update();
      try {
        const written = String((await write(asked, { signal: controller.signal }))?.prompt ?? '').trim();
        if (writing !== mine) return;
        if (!written) throw new Error('Moodix AI n’a rien écrit.');
        remember(montage, mine);
        montage = recast(withItemChanged(montage, id, { prompt: written }));
        pending = true;
        done++;
      } catch (error) {
        if (writing !== mine) return;
        // (Named by its instants: « Prise 24 » is the name of a take made.)
        if (!controller.signal.aborted) problem = `Prise de ${mono(start)} à ${mono(start + plan.to - plan.from)} non écrite : ${error.message}`;
        break;
      }
    }
    if (writing !== mine) return;
    const stopped = controller.signal.aborted;
    writing = null;
    await keep();
    // (0.6.155) Stopped by the user: nothing to say.
    status = stopped ? '' : problem || (unseen && !done ? 'Moodix AI n’a rien à regarder : posez une image de début ou de fin, ou écrivez vous-même.' : '');
    draw();
  }

  // Asking Moodix AI (0.6.162) -----------------------------------------------------------------------
  /**
   * (0.6.710, Léo 05/12) A film or a suite asked to Moodix AI, from the conversation (the small window of the Studio,
   * app.js) or for a film of the Chat (startFilm): the same passage of the server as the field of the fil had until
   * 0.6.643 (/api/montages/arrange, `arrange`). Its plan is laid on the bobine open in takes to create, after its end
   * (and the texts of those that had none written), in one step of « Annuler ». Nothing is created: « Créer » waits.
   * Gives what was laid, { count, filled, say, notes, bobine: { id, name } }, or { problem } (nothing laid: why), or
   * { stopped } (« Arrêter », the page left, another bobine). `onStatus('loading' | 'arranging')` follows the chat
   * model starting first.
   */
  async function ask(request, { onStatus = () => {} } = {}) {
    const asked = String(request ?? '')
      .trim()
      .slice(0, 2000);
    if (!asked) return { problem: 'Rien à demander.' };
    if (!arrange || !root || !montage) return { problem: 'La bobine n’est pas ouverte : revenez dans le Studio.' };
    if (busy()) return { problem: 'La bobine travaille : attendez sa fin.' };
    const held = outside();
    if (held) return { problem: held };
    stop();
    // (0.6.510) Asked for a film the Chat handed over to this bobine (startFilm): its takes lit once laid.
    const fromChat = chatFilm === montage.id;
    chatFilm = null;
    // (0.6.553) Another request: what the film of the Chat had lit goes out.
    chatLit = null;
    const controller = new AbortController(),
      mine = (arranging = { request: asked, controller, bobine: montage.id, loading: false });
    status = '';
    draw();
    await keep();
    let answer = null,
      problem = '';
    try {
      // (0.6.710) « Arrêter » answers who asked at once, whatever the request does with its signal.
      const stopped = new Promise((resolve, reject) =>
        controller.signal.addEventListener('abort', () => reject(new Error('Arrêté.')), { once: true }),
      );
      stopped.catch(() => {});
      answer = await Promise.race([
        arrange(
          { montage, request: asked, previous: asks.slice(-ASKS) },
          {
            signal: controller.signal,
            // (0.6.510) The chat model starting first: said, then « Moodix AI arrange ».
            onStatus: state => {
              const loading = state === 'loading';
              if (arranging !== mine || mine.loading === loading) return;
              mine.loading = loading;
              onStatus(loading ? 'loading' : 'arranging');
            },
          },
        ),
        stopped,
      ]);
    } catch (error) {
      problem = error.message;
    }
    // (0.6.510) A film of the Chat laid before the Studio has read its models (the Bobine opened from the Chat on a
    // page that never showed it): read first, so that its takes are named LTX 2.5 (chatStamped).
    if (fromChat && arranging === mine && !(videoModels() ?? []).length) await relist().catch(() => {});
    // (Let go meanwhile: stopped, the page left, another bobine come in its place.)
    if (arranging !== mine) return { stopped: true };
    arranging = null;
    if (controller.signal.aborted || montage.id !== mine.bobine) {
      draw();
      return { stopped: true };
    }
    const plan = answer?.arrangement;
    if (!plan) {
      draw();
      return { problem: problem || 'Moodix AI n’a rien répondu.' };
    }
    const before = montage,
      result = withArrangement(before, plan, { takes: runs(), newId, lengthOf });
    asks = [...asks, { request: asked, say: plan.say ?? '' }].slice(-ASKS);
    if (result.montage !== before) {
      remember(before);
      // (0.6.461) The takes it lays are made with the model last chosen. (0.6.510) Those of a film of the Chat with
      // the model the Chat proposes its videos with, LTX 2.5 (his answer of 28/11): each card keeps its list.
      montage = recast(fromChat ? chatStamped(result.montage, before) : stamped(result.montage, before));
      pending = true;
      await keep();
    }
    // (0.6.553, mock-up of 1/12, f1) Laid for a film of the Chat: its takes lit. « Créer » still waits for the user.
    if (fromChat && result.montage !== before) {
      const added = new Set(result.added),
        ours = montage.plans.filter(item => added.has(item.id));
      chatLit = { bobine: montage.id, plans: new Map(ours.map(item => [item.id, item])) };
    }
    draw();
    return {
      count: result.added.length,
      filled: result.filled.length,
      say: plan.say ?? '',
      // (What could not be read of its plan, then what was adjusted as it was laid.)
      notes: [...(answer.problems ?? []), ...result.notes.map(note => note.text)],
      bobine: { id: montage.id, name: montage.name },
    };
  }
  /** (0.6.553) Whether the take `id` of the bobine shown wears the light of Moodix AI: laid by the film, untouched. */
  function aiLit(id) {
    if (!chatLit || chatLit.bobine !== montage?.id) return false;
    const laidPlan = chatLit.plans.get(id);
    return Boolean(laidPlan) && montage.plans.some(item => item === laidPlan);
  }
  /**
   * (0.6.510) The new takes to create of a film of the Chat (absent from `from`) made with LTX 2.5 by name, when the
   * server lists it and it makes them as they are: named, a take keeps it whatever is ready here (its download is
   * offered when its files are not there), where one left to its default went to the first model ready.
   */
  function chatStamped(next, from = montage) {
    if (!videoOf(DEFAULT_MODEL) || !next?.plans) return next;
    const known = new Set((from?.plans ?? []).map(plan => plan.id));
    let touched = false;
    const plans = next.plans.map(plan => {
      if (!isTodo(plan) || plan.todo.model || known.has(plan.id) || !fits(plan, DEFAULT_MODEL, next)) return plan;
      touched = true;
      return { ...plan, todo: { ...plan.todo, model: DEFAULT_MODEL } };
    });
    return touched ? { ...next, plans } : next;
  }
  /**
   * (0.6.510) Why a film of the Chat would wait before it is laid, for its block (chat/film/film.mjs): `kind`
   * « bobine », the Bobine is at a work of its own and cannot open another bobine (said with its name and how far
   * its series is); « outside », a creation goes on elsewhere (the new bobine opens, Moodix AI is asked after it);
   * '' when nothing holds it.
   */
  function filmWait() {
    if (making || inSeries()) {
      const count = filling?.ids.length ?? 0,
        at = inSeries() ? ` : prise ${Math.min(filling.done + 1, count)} sur ${count}` : '';
      return { kind: 'bobine', said: `La Bobine crée « ${montage.name} »${at}.` };
    }
    if (writing || arranging) return { kind: 'bobine', said: `Moodix AI écrit dans « ${montage.name} ».` };
    const why = busyWith() || '';
    return /^(Génération|Une création est) en cours|^Le Studio a encore/.test(why)
      ? { kind: 'outside', said: 'Une création est en cours.' }
      : { kind: '', said: '' };
  }
  /**
   * (0.6.510) The film the Chat handed over, begun as soon as it can be: its bobine opened (never while this one is
   * at work: its series would lose its bobine, 0.6.295), then its request asked to Moodix AI. Tried again when the page
   * is drawn (a series ended, the bobines read) and when a work ends outside (busyChanged). (0.6.710) No field to leave
   * it in any more: what could not be laid is said in a notice, and « Ouvrir la bobine » of its receipt asks it again.
   */
  function startFilm() {
    const asked = filmAsked;
    if (!asked || asked.opening || !root || !montage || reading || readFor !== project()) return;
    if (asked.place !== project()) return void (filmAsked = null);
    if (making || inSeries() || writing || arranging) return;
    if (montage.id !== asked.id) {
      asked.opening = true;
      return void choose(asked.id).then(() => {
        asked.opening = false;
        if (filmAsked !== asked) return;
        if (montage?.id === asked.id) startFilm();
        else filmAsked = null;
      });
    }
    // (Its bobine has takes already: laid before, or by the user's hand.)
    if (montage.plans.length || montage.sounds.length || !asked.request || !arrange) return void (filmAsked = null);
    // (A work outside: asked when it ends.)
    if (outside()) return;
    filmAsked = null;
    chatFilm = montage.id;
    void ask(asked.request).then(outcome => {
      if (outcome.problem) notice('Le film n’a pas été posé : ' + outcome.problem);
    });
  }
  /**
   * (0.6.710) A request of the conversation that waits for the bobine to be free (the answer of Moodix AI that asks it
   * is still under way, a creation goes on): { request, options, resolve }, asked once nothing holds it (askWhenFree:
   * when the page is drawn, when a work ends).
   */
  let waitingAsk = null;
  function askWhenFree() {
    const next = waitingAsk;
    if (!next || !root || !montage || reading || busy() || outside()) return;
    waitingAsk = null;
    void ask(next.request, next.options).then(next.resolve);
  }
  /** « Arrêter »: its request is let go at once; nothing is laid. */
  function stopAsking() {
    if (waitingAsk) {
      waitingAsk.resolve({ stopped: true });
      waitingAsk = null;
    }
    if (!arranging) return;
    arranging.controller.abort();
    arranging = null;
    draw();
  }

  // The timeline ----------------------------------------------------------------------------------
  /** (0.6.148, captures 80 et 81) The small bar above the take or the sound chosen: icons, their words on hover. */
  /** Une vignette faite ailleurs dans la page (le Chat, les Archives) : son plan la montre aussitôt. */
  let sourd = null;
  const surUneVignette = ({ conversationId, runId, index }) => {
    const celle_ci = source => source?.runId === runId && source.conversationId === conversationId && (source.output ?? 0) === index;
    if (montage?.plans.some(plan => [plan.source, plan.photos?.start, plan.photos?.end].some(celle_ci))) update();
  };
  // The film of the takes on the timeline (0.6.459, Bobine Pro, B01) ----------------------------------------------------
  /** The address of the film of the output of a take, without its key: what its film is kept by; '' without one. */
  const filmKey = output => (typeof output?.filmUrl === 'string' ? output.filmUrl.split('?')[0] : '');
  /**
   * The film of the output of a take once read, { rate, sound, levels, frames, stripUrl }, else null. Asked to the
   * server the first time (two at once): its pieces are painted when it comes (paintPiece), nothing else is drawn again.
   */
  function filmFor(output) {
    const key = filmKey(output);
    if (!key || typeof takeFilm !== 'function') return null;
    const known = films.get(key);
    if (known) return known.film ?? null;
    films.set(key, { asking: true });
    filmsWanted.push({ key, url: output.filmUrl });
    askFilms();
    return null;
  }
  function askFilms() {
    while (filmsAsked < 2 && filmsWanted.length) {
      const { key, url } = filmsWanted.shift();
      filmsAsked++;
      void Promise.resolve()
        .then(() => takeFilm(url))
        .then(read => {
          const levels = Array.isArray(read?.levels) ? read.levels.map(Number) : [],
            frames = Number.isInteger(read?.frames) && read.frames > 0 && typeof read?.stripUrl === 'string' ? read.frames : 0;
          films.set(key, { film: { rate: Number(read?.rate) || 12, sound: read?.sound === true && levels.length > 0, levels, frames, stripUrl: frames ? read.stripUrl : '' } });
        })
        // (Not read: its piece keeps its thumbnail, without a wave.)
        .catch(() => films.set(key, { failed: true }))
        .finally(() => {
          filmsAsked--;
          for (const entry of live.films?.get(key) ?? []) paintPiece(entry);
          askFilms();
        });
    }
  }
  /** The wave of `film` for what the piece of `item` shows of it, `width` pixels wide (waveMask), kept: a take dragged does not draw it again. */
  function waveOf(film, item, width) {
    const most = width > 0 ? Math.min(600, Math.max(24, Math.ceil(width / 2))) : 160,
      key = [filmKey(outputOf(item.source)), item.from, item.to, most].join('|');
    let mask = masks.get(key);
    if (mask === undefined) {
      if (masks.size >= 400) masks.clear();
      mask = waveMask(film.levels, { rate: film.rate, from: item.from, to: item.to, most });
      masks.set(key, mask);
    }
    return mask;
  }
  /**
   * What a take shows on its piece of the timeline (`entry`: { item, record, frames, wave }, as the timeline laid them):
   * its pictures along it, one every 62 px (those of its strip once read; its thumbnail until then, and for an image),
   * and the wave of its sound under them (a sound: on all of it), flat when it has none.
   */
  function paintPiece({ item, record, frames, wave }) {
    const film = filmFor(outputOf(item.source)),
      width = laneWidth > 0 ? (laneWidth * (item.to - item.from)) / span() - GAP : 0;
    if (wave) {
      const still = item.kind === 'image',
        mask = !still && film?.sound ? waveOf(film, item, width) : '';
      wave.dataset.state = mask ? 'sound' : still || (film && !film.sound) ? 'flat' : '';
      wave.style.setProperty?.('--wave', mask || 'none');
    }
    if (!frames || !(width > 0)) return;
    const picture = pictureOf(record),
      strip = film?.frames ? film : null,
      side = Math.round(frames.getBoundingClientRect?.()?.height || FRAME),
      along = framesAlong({ width, side, from: item.from, to: item.to, seconds: record ? takeSeconds(record) : 0, frames: strip?.frames ?? 0 });
    frames.replaceChildren(
      ...along.map(index => {
        const cell = node('span', 'montage-piece-frame');
        cell.style.width = side + 'px';
        if (index >= 0) {
          cell.style.backgroundImage = `url("${strip.stripUrl}")`;
          cell.style.backgroundSize = `${strip.frames * side}px ${side}px`;
          cell.style.backgroundPosition = `${-index * side}px 0`;
        } else if (picture) cell.style.backgroundImage = `url("${picture}")`;
        return cell;
      }),
    );
  }
  /** The marks of the ruler, for the width the timeline has on the screen (laneWidth; guessed before it was measured). */
  function sayRuler(ruler = live.ruler) {
    if (!ruler) return;
    const whole = span();
    ruler.replaceChildren(
      ...rulerMarks(whole, laneWidth || WIDE_GUESS * zoom).map(({ at, tier }) => {
        // (0.6.939, maquette « la barre du haut ») The time over the middle of its mark, but « 0:00 », at its right: the
        // column of the tracks would cut it.
        const tick = node('span', 'montage-tick is-' + tier + (at === 0 ? ' is-start' : ''), tier === 'label' ? rulerWord(at) : '');
        tick.style.left = percent(at);
        return tick;
      }),
    );
  }
  /**
   * Once the timeline is on the page: how wide its track of the takes is, how high their pictures, and when that changed
   * (its first time, the window resized, the timeline zoomed, la bobine ouverte ou tirée), its ruler and the pictures of
   * its takes laid again for it.
   */
  function paintFilms() {
    const width = live.lane?.isConnected === false ? 0 : (live.lane?.getBoundingClientRect?.()?.width ?? 0);
    if (!(width > 0)) return;
    const side = Math.round(live.paints?.find(({ frames }) => frames)?.frames.getBoundingClientRect?.()?.height || laneSide),
      meme = Math.abs(width - laneWidth) < 0.5;
    if (meme && side === laneSide) return;
    [laneWidth, laneSide] = [width, side];
    if (!meme) sayRuler();
    for (const entry of live.paints ?? []) paintPiece(entry);
  }
  /** The window resized: the timeline measured again a moment after. */
  function onResize() {
    if (resized !== null) timers.clear(resized);
    resized = timers.set(() => {
      resized = null;
      paintFilms();
      fitBar();
    }, 150);
  }

  function popOf(item, record) {
    const bar = node('div', 'montage-pop'),
      set = changes => change(withItemChanged(montage, item.id, changes, { longest: record ? takeSeconds(record) : null }), { select: item.id }),
      out = () => change(withoutItem(montage, item.id));
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', item.track ? 'Réglages du son' : 'Réglages de la prise');
    // (0.6.155) Half its width, what keeps it inside the track once centred: a sound has its volume, a
    // take its buttons (thirty-two pixels each, and the rules between them).
    const half = () => {
      const kids = [...bar.children],
        buttons = kids.filter(child => String(child.className).includes('montage-pop-button')).length,
        rules = kids.filter(child => String(child.className).includes('montage-pop-rule')).length;
      return item.track ? 96 : Math.ceil((10 + buttons * 32 + rules * 9) / 2);
    };
    const part = () => node('span', 'montage-pop-rule');
    if (item.track) {
      // A sound: its volume, a bar and its figure; open it; take it out.
      const volume = node('input', 'studio-bar montage-range montage-pop-volume'),
        figure = node('span', 'montage-pop-figure', Math.round((item.volume ?? 1) * 100) + ' %');
      Object.assign(volume, { type: 'range', min: '0', max: '200', step: '5', value: String(Math.round((item.volume ?? 1) * 100)) });
      volume.setAttribute('aria-label', 'Volume');
      volume.style.setProperty?.('--fill', String((item.volume ?? 1) / 2));
      // (The bar stays in the hand while it is slid: nothing is drawn again, it says the volume itself,
      // and the sound on its track with it; let go, the timeline is drawn as it now is.)
      volume.oninput = () => {
        volume.style.setProperty?.('--fill', String(Number(volume.value) / 200));
        figure.textContent = volume.value + ' %';
        change(withItemChanged(montage, item.id, { volume: Number(volume.value) / 100 }), { still: true, group: 'volume:' + item.id });
      };
      volume.onchange = () => update();
      bar.append(volume, figure, part());
    } else if (isTodo(item)) {
      // (0.6.190) « Retirer l’image de début », no longer « la photo »: « image » in every word of the Bobine.
      if (item.photos?.start) bar.append(button('montage-pop-button', '', () => change(withoutPhoto(montage, item.id, 'start')), 'start', 'Retirer l’image de début'));
      if (item.photos?.end) bar.append(button('montage-pop-button', '', () => change(withoutPhoto(montage, item.id, 'end')), 'end', 'Retirer l’image de fin'));
      if (item.photos?.start || item.photos?.end) bar.append(part());
    } else {
      // (0.6.459, Bobine Pro, B03) Son, Cadre, Ouvrir, Retirer: four buttons, nothing between them. Its sound by the
      // speaker of the screen, cut or not; its frame in one button, that goes from one to the other.
      // (Their names stay the same, pressed or not: drawn again, the same button keeps the focus, refocus. What they
      // are, in their titles; to the eye, in their icons, as on B03.)
      if (item.kind === 'video') {
        const heard = item.volume > 0,
          sound = button('montage-pop-button', '', () => set({ volume: heard ? 0 : 1 }), heard ? 'volume' : 'volume-off', 'Son de la prise');
        sound.setAttribute('aria-pressed', String(heard));
        sound.title = heard ? 'Son : entendu dans la lecture (cliquez pour le couper)' : 'Son : coupé (cliquez pour le remettre)';
        bar.append(sound);
      }
      const filled = item.frame === 'fill',
        frame = button('montage-pop-button', '', () => set({ frame: filled ? 'fit' : 'fill' }), filled ? 'fill' : 'fit', 'Remplir le cadre');
      frame.setAttribute('aria-pressed', String(filled));
      frame.title = filled ? 'Cadre : plein cadre, ce qui dépasse est coupé (cliquez pour ajuster)' : 'Cadre : la prise entière, avec des bandes si son format diffère (cliquez pour remplir)';
      bar.append(frame);
    }
    // (0.6.517) A sound brought from the computer is no take: nothing to open, greyed with why.
    if (record?.imported) {
      const why = 'Son venu de l’ordinateur : ce n’est pas une prise, il n’y a rien à ouvrir.',
        open = button('montage-pop-button', '', () => notice(why), 'open', why);
      open.setAttribute('aria-disabled', 'true');
      bar.append(open);
    } else if (record && !isTodo(item))
      bar.append(button('montage-pop-button', '', () => showTake(record), 'open', 'Ouvrir la prise'));
    bar.append(button('montage-pop-button', '', out, 'trash', item.replaces ? 'Retirer, et rendre sa fin à la vidéo' : 'Retirer de la bobine (Suppr)'));
    bar.style.setProperty?.('--half', half() + 'px');
    bar.onpointerdown = event => event.stopPropagation?.();
    return bar;
  }

  function timeline() {
    const { section, body } = block('is-output', 'montage-timeline'),
      ruler = node('div', 'montage-ruler'),
      lanes = node('div', 'montage-lanes'),
      headLine = node('span', 'montage-playhead'),
      starts = planStarts(montage),
      whole = span();
    section.setAttribute('aria-label', 'Timeline de la bobine');
    live.timeline = section;
    live.lanes = lanes;
    // (It takes the keys when it is pressed: the space bar reads the film.)
    section.tabIndex = -1;
    // (0.6.904) Drawn again under a gesture: it keeps its cursor (hold).
    if (gesture) section.dataset.held = gesture;
    live.making = live.pop = live.drop = null;
    if (live.plan && !beingMade(live.planOf)) {
      live.plan.arreter();
      live.plan = live.planOf = null;
    }
    // (0.6.169) Drawn again under a take carried: where it goes is shown again at the next move.
    landing = '';
    live.pieces = new Map();
    // (0.6.459, Bobine Pro, B01) What paints the pictures and the wave of each take (paintPiece: all of them, and by the
    // address of their film), the takes to create the head lights (sayTime), their models (sayModels).
    live.paints = [];
    live.films = new Map();
    live.under = [];
    live.pieceModels = new Map();
    const paintable = entry => {
      live.paints.push(entry);
      const key = filmKey(outputOf(entry.item.source));
      if (key) live.films.set(key, [...(live.films.get(key) ?? []), entry]);
      paintPiece(entry);
    };
    // (0.6.459, B01) A mark a second, a longer one every 5 s, « 0:10 » every 10 s; fewer, zoomed out (rulerMarks).
    live.ruler = ruler;
    sayRuler(ruler);
    const timeAt = (event, lane) => {
      const box = lane.getBoundingClientRect?.();
      return box?.width ? Math.max(0, ((event.clientX - box.left) / box.width) * whole) : 0;
    };
    // The head goes where the ruler is pressed, and follows the pointer while it is held.
    // (0.6.820, his feedback of 05/12: « ça devrait nous ramener sur la bobine ») And the bobine comes back on the
    // screen, at that instant, when a take was looked at there.
    ruler.onpointerdown = event => {
      aimed();
      seek(timeAt(event, ruler));
      follow(event, ruler, { slack: 0, kind: '', move: (far, time) => seek(time) });
    };
    // (0.6.142) The photos the takes go by, above them. A start photo sits against the left edge of its
    // take and an end photo against its right edge, never beyond. A photo of the project is laid here
    // by dragging it: where it lands says what it becomes (withPhoto). Cette piste n'est là que pendant qu'on porte une
    // image, par-dessus la règle : au repos, l'image d'un plan est dans le plan.
    if (carried && trackOf(carried) === 'image') {
      const track = node('div', 'montage-track'),
        lane = node('div', 'montage-lane montage-photos');
      track.dataset.track = 'photos';
      // (0.6.152, captures 77 et 79) A photo being carried: every place where it can go lights up, the
      // photos already laid are framed (it can replace them), and the end of the bobine offers to begin
      // a new take on it. It goes in the place it is dropped on; none serves two takes.
      const carrying = Boolean(carried) && trackOf(carried) === 'image';
      lane.dataset.carrying = String(carrying);
      const into = (target, laid) => {
        target.ondragover = event => {
          if (!carried || trackOf(carried) !== 'image') return;
          event.preventDefault();
          // (0.6.475) A place its model does not take is not lit: the image dropped there is refused, with why.
          if (target.dataset.left !== 'true') target.dataset.over = 'true';
        };
        target.ondragleave = () => delete target.dataset.over;
        target.ondrop = event => {
          if (!carried) return;
          event.preventDefault();
          event.stopPropagation?.();
          const dropped = carried;
          carried = null;
          const done = laid(dropped);
          if (done.reason) return refused(done.reason);
          change(done.montage, { select: done.chosen });
        };
      };
      montage.plans.forEach((plan, index) => {
        const todo = isTodo(plan),
          span = `prise de ${mono(starts[index])} à ${mono(starts[index] + plan.to - plan.from)}`;
        for (const side of ['start', 'end']) {
          const photo = plan.photos?.[side],
            // (A take to create shows its empty places: start and end, the end only for a suite.)
            empty = !photo && todo && !(side === 'start' && plan.todo.suite);
          if (!photo && !empty) continue;
          const record = photo ? recordOf(photo) : null,
            picture = pictureOf(record),
            pin = button('montage-photo is-' + side + (empty ? ' is-slot' : ''), '', () => {
              chosen = plan.id;
              update();
            }),
            // (0.6.475) Its model does not take it (MiniMax H3: neither, Wan 2.2: no end): its place stays, greyed,
            // why in its bubble in the words of its card (its « + » for an empty place; its piece for an image laid
            // there, kept and not sent); an image dropped there is refused with them. Drawn as the others, it took one
            // that was never sent.
            off = todo ? untaken(plan, side) : '',
            why = off && photo ? notTaken(plan, side) || off : off;
          pin.dataset.plan = plan.id;
          pin.dataset.missing = String(Boolean(photo) && !record);
          if (off) Object.assign(pin.dataset, { left: 'true', tip: why });
          // (0.6.190) « Image de début », no longer « Photo de début »; (0.6.198) its track is IMAGES too.
          const named = `${side === 'start' ? 'Image de début' : 'Image de fin'}, ${span}`;
          pin.setAttribute('aria-label', named + (off ? '. ' + why : empty ? ' : glissez une image ici' : ''));
          // (0.6.820) An icon or a picture alone on the track: what it is in its bubble (why it is greyed, above).
          if (!off) pin.title = named + (empty ? ' : glissez une image ici' : '');
          pin.setAttribute('aria-pressed', String(chosen === plan.id));
          if (picture) pin.style.backgroundImage = `url("${picture}")`;
          if (side === 'start') pin.style.left = percent(starts[index]);
          else pin.style.right = `calc(${100 - (100 * (starts[index] + plan.to - plan.from)) / whole}% + ${GAP}px)`;
          if (empty) pin.append(icon('image'));
          pin.append(node('span', 'montage-photo-side', side === 'start' ? 'Début' : 'Fin'));
          if (todo) into(pin, dropped => (off ? { reason: off } : withPhotoIn(montage, dropped, plan.id, side)));
          // (Lit with its take and its line.)
          if (hovered === plan.id) pin.dataset.linked = 'true';
          if (!live.pieces.has(plan.id)) live.pieces.set(plan.id, []);
          live.pieces.get(plan.id).push(pin);
          lane.append(pin);
        }
      });
      // (0.6.157, capture 71) An empty bobine: its ghost of 5 s has its two empty places of photo, there at
      // rest; a photo dropped there makes it a take to create that starts, or arrives, on it.
      if (!montage.plans.length)
        for (const side of ['start', 'end']) {
          const slot = button(`montage-photo is-${side} is-slot is-ghost`, '', null);
          const words = `${side === 'start' ? 'Image de début' : 'Image de fin'} d’une nouvelle prise : glissez une image ici`;
          slot.setAttribute('aria-label', words);
          // (0.6.820) An icon alone: its words in its bubble too.
          slot.title = words;
          if (side === 'start') slot.style.left = percent(0);
          else slot.style.right = `calc(${100 - (100 * TODO_LIMITS.usual) / whole}% + ${GAP}px)`;
          slot.append(icon('image'), node('span', 'montage-photo-side', side === 'start' ? 'Début' : 'Fin'));
          into(slot, dropped => {
            const laid = withTodoDrawn(montage, { id: newId(), at: 0, seconds: TODO_LIMITS.usual });
            return laid.reason ? laid : withPhotoIn(laid.montage, dropped, laid.chosen, side);
          });
          lane.append(slot);
        }
      else if (carrying) {
        const fresh = button('montage-photo is-start is-slot is-new', '', null);
        fresh.setAttribute('aria-label', 'Une nouvelle prise, qui part de cette image, à la fin de la bobine');
        fresh.style.left = `calc(${percent(total())} + ${GAP}px)`;
        fresh.append(icon('image'), node('span', 'montage-photo-side', 'Début'));
        into(fresh, dropped => {
          const laid = withTodoDrawn(montage, { id: newId(), at: total(), seconds: TODO_LIMITS.usual });
          return laid.reason ? laid : withPhotoIn(laid.montage, dropped, laid.chosen, 'start');
        });
        lane.append(fresh);
      }
      lane.ondragover = event => {
        if (carried && trackOf(carried) === 'image') event.preventDefault();
      };
      lane.ondrop = event => {
        if (!carried) return;
        event.preventDefault();
        const dropped = carried;
        carried = null;
        const laid = withPhoto(montage, dropped, timeAt(event, lane), { id: newId() });
        if (laid.reason) return refused(laid.reason);
        // (0.6.475) Nor beside its places, in one its model does not take (unsentPhoto): refused, with why.
        const off = unsentPhoto(laid);
        if (off) return refused(off);
        change(laid.montage, { select: laid.chosen });
      };
      // (0.6.820) A press in its void, as in the void of the other tracks: the head goes there, the bobine back on the
      // screen (nothing happened there before).
      lane.onclick = event => {
        if (event.target !== lane) return;
        // (The click that ends a drag chooses nothing.)
        if (slid) return void (slid = false);
        if (chosen) {
          chosen = null;
          update();
        }
        aimed();
        seek(timeAt(event, lane));
      };
      track.append(trackName('Images', 'cree'), lane);
      lanes.append(track);
    }
    // (0.6.516) One track « Audio », two rows while sounds are laid over one another; the desk says how many, the
    // timeline is as high as they need. Held while a hand drags.
    if (!held || !audioRows) audioRows = soundRows(montage);
    const rows = audioRows;
    if (root?.dataset) root.dataset.audio = rows.two ? '2' : '1';
    for (const [id, name] of [...TRACKS, ...(rows.two ? AUDIO_ROWS : AUDIO)]) {
      const track = node('div', 'montage-track'),
        lane = node('div', 'montage-lane'),
        // (The small bar of what is chosen, at the scale of the lane but above it: the lane cuts what overflows.)
        layer = node('div', 'montage-pop-layer');
      track.dataset.track = id;
      const row = id === 'audio-2' ? 1 : 0,
        items = id === 'plans' ? montage.plans : montage.sounds.filter(sound => (rows.rows.get(sound.id) ?? 0) === row);
      items.forEach(item => {
        // (While the start of a take is cut, the takes stay where they were: only that edge moves.)
        const at = id !== 'plans' ? item.at : ghost?.starts.has(item.id) ? ghost.starts.get(item.id) + (ghost.id === item.id ? ghost.shift : 0) : starts[montage.plans.indexOf(item)],
          todo = isTodo(item),
          made = todo && Boolean(beingMade(item.id)),
          // (A take to create that takes the place of the end of a video shows it, greyed, until it is made.)
          record = recordOf(todo ? item.replaces?.source : item.source),
          picture = id === 'plans' ? pictureOf(record) : '',
          // (0.6.143) A take to create that goes on from the video before it: its continuation, drawn joined
          // to it. (0.6.149) Only a suite does; one no longer joined to its video is drawn apart.
          link = todo && id === 'plans' ? linkOf(montage, item.id, lengthOf) : null,
          suite = todo && id === 'plans' && Boolean(item.todo.suite),
          joined = suite && ['suite', 'last', 'wait'].includes(link?.kind),
          state = todo ? stateOf(item.id) : '',
          // (0.6.600, lot 5) A sound to create: « SON À CRÉER », its text, its length, in dashes.
          soundTodo = id !== 'plans' && isSoundTodo(item),
          // (0.6.459, Bobine Pro, B01) A sound: « PRISE 97 », its text in its title.
          label =
            soundTodo
              ? state || 'Son à créer'
              : id !== 'plans'
              ? // (0.6.517) A sound brought from the computer: its name there (« pluie.mp3 »).
                takeLabel(item.source) || (item.source?.file ? record?.prompt || 'Son importé introuvable' : 'Son')
              : todo
                ? state || (item.replaces ? 'Sera remplacé' : suite ? '↳ Suite' : '')
                : takeLabel(item.source) || 'Prise introuvable',
          look = soundTodo
            ? ' is-sound is-todo is-sound-todo' + (made ? ' is-making' : '') + (state === 'Échec' ? ' is-failed' : state === 'En attente' ? ' is-waiting' : '')
            : id !== 'plans' ? ' is-sound' : todo ? ' is-todo' + (item.replaces ? ' is-replacing' : '') + (suite ? ' is-suite' : '') + (writing?.id === item.id ? ' is-writing' : '') + (made ? ' is-making' : '') + (state === 'Échec' ? ' is-failed' : state === 'En attente' ? ' is-waiting' : '') : '',
          piece = button('montage-piece' + look, '', event => {
            // (The click that ends a drag chooses nothing.)
            if (slid) return void (slid = false);
            // (0.6.169) Nor the second of a double click: the first laid it in the void, chosen.
            if ((event?.detail ?? 1) > 1) return;
            // (0.6.153) With the wand, a take to create with a text is enriched.
            if (wand && todo) return void enrichOne(item.id);
            // (0.6.907) The take the panel let go, clicked again: set in the panel again (it stayed chosen).
            if (released === item.id) released = null;
            else chosen = chosen === item.id ? null : item.id;
            update();
            if (todo && chosen) reveal(item.id, { line: true });
            // (0.6.600, his rule of 04/12) « Un clic sur une prise (dans les Prises ou sur la bobine) l’ouvre à l’écran
            // »: a take made, or a sound, on the screen of the page, at every click (one that stayed chosen once made
            // was let
            // go by the first, not shown); a second click closes its small bar alone.
            if (!todo && record) showTake(record);
            // Une prise qui n'est plus là : rien à ouvrir, la tête va sur elle et l'écran le dit (il restait sur « À créer »).
            else if (!todo && id === 'plans' && chosen) {
              aimed();
              seek(at);
            }
          });
        piece.dataset.id = item.id;
        piece.dataset.missing = String(!record && !todo && !soundTodo);
        if (id !== 'plans' && record?.prompt) piece.title = String(record.prompt).split('\n')[0].slice(0, 160);
        // (0.6.820) A take of the film: its name and its length in its bubble, which a narrow piece cuts (« PRIS… »).
        // Under the piece, as the bubble of a sound: above it stands the small bar of the one chosen.
        if (id === 'plans' && !todo) piece.title = `${label} · ${mono(item.to - item.from)} s`;
        piece.dataset.tipSide = 'under';
        if (id === 'plans') {
          // (0.6.153) Lit with its line and its photos.
          // (Its photos are drawn before it, on the track above: the take first, then them.)
          live.pieces.set(item.id, [piece, ...(live.pieces.get(item.id) ?? [])]);
          piece.onpointerenter = () => linked(item.id, true);
          piece.onpointerleave = () => linked(item.id, false);
          if (hovered === item.id) piece.dataset.linked = 'true';
          if (lit === item.id) piece.dataset.lit = 'true';
          // (0.6.553, f1) Laid by a film of the Chat and untouched: the light of Moodix AI, as in the Studio.
          if (aiLit(item.id)) piece.dataset.aiLit = 'take';
        }
        piece.setAttribute('aria-pressed', String(chosen === item.id));
        // (0.6.459, Bobine Pro, B01) Two pixels between two neighbours, the surface showing between them; a suite too,
        // which took those of the video it continues: « ↳ SUITE » says it goes on from it.
        piece.style.left = percent(at);
        piece.dataset.joined = String(joined);
        piece.style.width = `calc(${percent(item.to - item.from)} - ${GAP}px)`;
        if (picture) piece.style.backgroundImage = `url("${picture}")`;
        piece.append(node('span', 'montage-piece-name', label));
        if (id === 'plans') {
          // What a take to create says: its text, on two lines. (0.6.459) Its length without « + », a suite too.
          const words = node('span', 'montage-piece-kind', todo ? item.todo.prompt.trim().split('\n')[0].slice(0, 160) : '');
          piece.append(words, node('span', 'montage-piece-length', mono(item.to - item.from) + ' s'));
          if (!todo) {
            // (0.6.459, Bobine Pro, B01) A take: its pictures along it, and the wave of its sound under them (paintPiece).
            const frames = node('span', 'montage-piece-frames'),
              wave = node('span', 'montage-piece-wave');
            wave.dataset.muted = String(item.kind === 'video' && !(item.volume > 0));
            piece.append(frames, wave);
            paintable({ item, record, frames, wave });
          }
          if (todo) {
            // L'image d'où il part, à gauche, celle où il arrive, à droite. Une image qu'on y lâche prend le côté le plus proche.
            for (const side of ['start', 'end']) {
              const photo = item.photos?.[side] ? pictureOf(recordOf(item.photos[side])) : null;
              if (!item.photos?.[side]) continue;
              const picture = node('span', 'montage-piece-photo is-' + side);
              if (photo) picture.style.backgroundImage = 'url("' + photo + '")';
              if (untaken(item, side)) picture.dataset.left = 'true';
              piece.append(picture);
              piece.dataset[side] = 'true';
            }
            const sideOf = event => {
              const box = piece.getBoundingClientRect?.();
              return box?.width && event.clientX > box.left + box.width / 2 ? 'end' : 'start';
            };
            piece.ondragover = event => {
              if (!carried || trackOf(carried) !== 'image') return;
              event.preventDefault();
              event.stopPropagation?.();
              uncarry();
              piece.dataset.over = sideOf(event);
            };
            piece.ondragleave = () => delete piece.dataset.over;
            piece.ondrop = event => {
              if (!carried || trackOf(carried) !== 'image') return;
              event.preventDefault();
              event.stopPropagation?.();
              const dropped = carried,
                side = sideOf(event),
                off = untaken(item, side) || (side === 'start' && item.todo.suite ? 'Une suite part de la prise d’avant.' : '');
              carried = null;
              delete piece.dataset.over;
              if (off) return refused(off);
              const laid = withPhotoIn(montage, dropped, item.id, side);
              if (laid.reason) return refused(laid.reason);
              change(laid.montage, { select: laid.chosen });
            };
            // (0.6.459, B01) Its model at the bottom right, in mono (modelOf; sayModels says it once the server answered);
            // its dashes lit while the head is on it (sayTime).
            // (0.6.461, Bobine Pro, B04) Its own model, as its card names it.
            const model = node('span', 'montage-piece-model', modelName(item));
            live.pieceModels.set(item.id, model);
            live.under.push({ piece, from: at, to: at + (item.to - item.from) });
            piece.append(model);
            // (0.6.462, Bobine Pro, B05) Its subjects, small, at its bottom left: they do not go on the track Images. One its
            // model does not take is dimmed, as in its card.
            if (item.todo.subjects?.length) {
              const faces = node('span', 'montage-piece-subjects');
              // (0.6.466, relecture du lot 7, n° 2) How many: its model's name leaves them their place.
              piece.dataset.subjects = String(item.todo.subjects.length);
              item.todo.subjects.forEach((subject, place) => {
                const face = node('span', 'montage-piece-subject'),
                  seen = pictureOf(recordOf(subject));
                if (seen) face.style.backgroundImage = `url("${seen}")`;
                face.dataset.left = String(Boolean(subjectLeft(item, place)));
                faces.append(face);
              });
              piece.append(faces);
            }
            // (0.6.152, capture 74) Made in parts: where each part after the first begins, a suite.
            const { count, seconds: each } = partsOf(item, limits(item));
            for (let part = 1; part < count; part++) {
              const cut = node('span', 'bobine-part', '↳ Suite');
              cut.style.left = (100 * part) / count + '%';
              piece.append(cut);
            }
            // (0.6.465, check 5 of PROMPT.md) And each part its length at its top right, as a take to create says its own,
            // when the part is wide enough (studio/bobine.css, .bobine-part-time). The length of the whole take went there, against
            // the « ↳ SUITE » of its last part (« ↳ SUITE24.50 S »), and read as that of the last part; its card says the
            // whole (« 3 × 08.17 s »).
            if (count > 1) {
              piece.dataset.parts = String(count);
              for (let part = 0; part < count; part++) {
                const time = node('span', 'bobine-part-time');
                time.style.left = (100 * part) / count + '%';
                time.style.width = 100 / count + '%';
                time.append(node('span', 'bobine-part-length', mono(each) + ' s'));
                piece.append(time);
              }
            }
          }
          if (made) {
            // Elle se fait : le métal et son pourcentage sur le plan, le même d'un dessin à l'autre.
            if (live.planOf !== item.id) {
              live.plan?.arreter();
              live.plan = enCours({ petit: true });
              live.planOf = item.id;
            }
            live.plan.poser(piece);
            live.making = piece.children[0];
            sayPlan(item.id);
          }
        } else if (soundTodo) {
          // (0.6.600, lot 5) A sound to create: its text, its length; how far it is made.
          piece.append(
            node('span', 'montage-piece-kind', item.todo.prompt.trim().split('\n')[0].slice(0, 160)),
            node('span', 'montage-piece-length', mono(item.to - item.from) + ' s'),
          );
          if (made) {
            // Elle se fait : le métal et son pourcentage sur le plan, le même d'un dessin à l'autre.
            if (live.planOf !== item.id) {
              live.plan?.arreter();
              live.plan = enCours({ petit: true });
              live.planOf = item.id;
            }
            live.plan.poser(piece);
            live.making = piece.children[0];
            sayPlan(item.id);
          }
        } else {
          // (0.6.459, Bobine Pro, B01) A sound: its wave on all of it, in lilac, « PRISE 97 » and its length; its volume
          // in its small bar.
          const wave = node('span', 'montage-piece-wave');
          wave.dataset.muted = String(!((item.volume ?? 1) > 0));
          piece.append(wave, node('span', 'montage-piece-length', mono(item.to - item.from) + ' s'));
          paintable({ item, record, frames: null, wave });
        }
        piece.onkeydown = event => {
          if (event.key === 'Delete' || event.key === 'Backspace') change(withoutItem(montage, item.id));
          if (event.key === 'Escape' && chosen === item.id) {
            chosen = null;
            update();
          }
          // Alt and an arrow: the take one place earlier or later.
          const step = event.altKey && id === 'plans' ? { ArrowLeft: -1, ArrowRight: 1 }[event.key] : 0;
          if (step) change(withPlanMoved(montage, item.id, step), { select: item.id });
        };
        // Dragged along its track: a take goes where it is dropped (0.6.149: before or after the take it
        // is dropped on, by its middle; in a hole, where it is, against a neighbour a few pixels away),
        // with the suites to create that go on from it; a sound to its moment.
        piece.onpointerdown = event => {
          const geste = gesteSur(),
            first = at,
            // (What is dragged is chosen, even when it ends where it was.)
            put = next => {
              // (0.6.173, « ça zozote ») The bobine as it is already, read again from the one pressed:
              // nothing is drawn again. (It was at every move of the pointer, and every slide began
              // again with it: the takes waited where they were while the hand moved, then jumped.)
              if (next !== montage && alike(next, montage)) next = montage;
              if (next === montage && chosen === item.id) return;
              chosen = item.id;
              if (next === montage) update();
              else change(next);
            };
          let reach = 0;
          follow(event, lane, {
            // A sound stops on a cut of the film when it is within a few pixels of one.
            move: (far, time, perPixel) => {
              // (0.6.169) It follows the hand; the others slide out of its way (slide).
              moving = item.id;
              // (0.6.173) How far the hand went since its last move: what goes as far follows it.
              const hand = perPixel ? far / perPixel : 0;
              strode = hand - reach;
              reach = hand;
              put(
                id === 'plans'
                  ? withPlanPlaced(geste.depart(), item.id, first + far, { near: NEAR_PIXELS * perPixel })
                  : withItemChanged(montage, item.id, { at: snapped(montage, first + far, Math.max(0.1, NEAR_PIXELS * perPixel)) }),
              );
              geste.fait();
              // (Counted once: what is drawn again for another reason finds a hand that did not move.)
              strode = 0;
            },
            done: () => (moving = null),
          });
        };
        // Its two edges: what is kept of the take, from its start (a clip) and to its end.
        if (id === 'plans')
          for (const edge of item.kind === 'image' || todo ? ['end'] : ['start', 'end']) {
            const grip = node('span', 'montage-grip is-' + edge);
            // (0.6.157, capture 72) The end of a video under the pointer: in light dots, the suite pulling it
            // would give. Nothing is drawn again: the grip stays under the hand.
            if (edge === 'end' && !todo && item.kind === 'video') {
              grip.onpointerenter = () => hint(at + (item.to - item.from));
              grip.onpointerleave = () => hint(null);
            }
            grip.onpointerdown = event => {
              hint(null);
              event.stopPropagation?.();
              const first = { from: item.from, to: item.to },
                longest = record ? takeSeconds(record) : null,
                before = new Map(montage.plans.map((plan, index) => [plan.id, starts[index]])),
                // (0.6.143) The end of a video pulled beyond its take: what exceeds is its continuation
                // to create, right after it. Read on the bobine as it was pressed: pulled back, it is gone.
                geste = gesteSur(),
                beyond = edge === 'end' && !todo && item.kind === 'video' ? newId() : null;
              follow(event, lane, {
                slack: 2,
                kind: 'trim',
                move: far => {
                  const edit = edge === 'start' ? { from: first.from + far } : { to: first.to + far },
                    // Lu sur la bobine telle qu'on l'a prise, ses sons compris : lu sur le mouvement d'avant, un bord tiré
                    // jusqu'à la prise voisine s'y collait, et l'entraînait en revenant.
                    next = beyond
                      ? withEndPulled(withoutItem(geste.depart(), beyond), item.id, first.to + far, { longest, suiteId: beyond })
                      : withItemChanged(geste.depart(), item.id, edit, { longest });
                  if (edge === 'start') ghost = { starts: before, id: item.id, shift: next.plans.find(plan => plan.id === item.id).from - first.from };
                  chosen = item.id;
                  const added = beyond ? next.plans.find(plan => plan.id === beyond) : null,
                    kept = next.plans.find(plan => plan.id === item.id);
                  // (Where the continuation ends, at the scale of the timeline: what is said of it is said there.)
                  pulling = added ? { id: beyond, at: before.get(item.id) + (kept.to - kept.from) + (added.to - added.from), seconds: added.to - added.from } : null;
                  if (JSON.stringify(next.plans) === JSON.stringify(montage.plans)) update();
                  else change(next);
                  geste.fait();
                },
                // Let go with its continuation: that one is chosen, what happens next is written in its line.
                done: () => {
                  if (pulling && itemOf(pulling.id)) chosen = pulling.id;
                  pulling = null;
                },
              });
            };
            piece.append(grip);
          }
        lane.append(piece);
        // (Not over a take being made: nothing can be changed in it.)
        if (chosen === item.id && !held && making?.id !== item.id) {
          const bar = popOf(item, recordOf(item.source));
          // (0.6.155) Centred above it, kept inside the track; over its photos, it goes into the take (fitBar).
          bar.style.left = `clamp(var(--half), ${percent(at + (item.to - item.from) / 2)}, calc(100% - var(--half)))`;
          // (0.6.158) Where it goes in a take too narrow for it between its places of photo: at its start.
          bar.style.setProperty?.('--take', percent(at));
          live.pop = { bar, id: item.id };
          layer.append(bar);
        }
      });
      // (0.6.149) In the void of the takes, after the bobine or in a hole (captures 71, 75, 76): a take to
      // create of 5 s, a ghost, follows the pointer with a « + »; (0.6.169, his words of 21/11) a simple
      // click lays it there, no longer a double one; pressed and pulled, a take to create is drawn there,
      // as long as it is pulled, within its hole.
      let tap = null;
      if (id === 'plans') {
        tap = drawable(lane, timeAt);
        // (0.6.695) « Premier plan », puis « + » après la dernière prise : poser un plan se voit, et se fait au clavier.
        addPlan(lane);
        live.hint = node('span', 'bobine-edge-hint');
        live.hint.hidden = true;
        lane.append(live.hint);
      }
      // A press on the lane itself, beside what it holds: the head goes there, what was chosen is let go.
      // (0.6.169) On the track of the takes, where its ghost is, it lays a take to create.
      lane.onclick = event => {
        if (event.target !== lane && !live.shade?.contains?.(event.target)) return;
        // (The click that ends a drawing chooses nothing.)
        if (slid) return void (slid = false);
        if (tap?.(event)) return;
        if (chosen) {
          chosen = null;
          update();
        }
        // (0.6.820) The bobine back on the screen, at the instant pressed.
        aimed();
        seek(timeAt(event, lane));
      };
      const fits = () => {
        const kind = carried ? trackOf(carried) : '';
        return id === 'plans' ? kind === 'video' || kind === 'image' : kind === 'music' || kind === 'effects';
      };
      // (0.6.517) A file of the computer brought over the track « Audio »: taken there (importSound), nowhere else; let
      // go while the bobine works, it is refused by a sentence that says why.
      const fromComputer = event =>
        !carried && id !== 'plans' && [...(event.dataTransfer?.types ?? [])].includes('Files');
      lane.ondragover = event => {
        if (fromComputer(event)) {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
          return;
        }
        if (!carried || !fits()) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
        // (0.6.169) « On ne voit pas où on le drop »: it is drawn where it would go, the others making room.
        carry(id, lane, timeAt(event, lane));
      };
      lane.ondragleave = event => {
        if (event?.relatedTarget && lane.contains?.(event.relatedTarget)) return;
        uncarry();
      };
      // (0.6.600, lot 5, his choice 12 of 04/12) A double click where the track « Audio » is empty: a sound to create
      // of 5 s there, set in the panel of creation (« ↳ Après la 97 »).
      if (id !== 'plans') {
        lane.title = 'Double-cliquez pour poser un son à créer';
        lane.ondblclick = event => {
          if (event.target !== lane || held || !create) return;
          const made = newId(),
            next = withSoundTodo(montage, {
              id: made,
              at: snapped(montage, timeAt(event, lane), 0.2),
              seconds: 5,
              workflow: lastSound,
            });
          if (next === montage) return void notice('Cette bobine est pleine.');
          change(next, { select: made });
        };
      }
      lane.ondrop = event => {
        if (!carried) {
          if (id === 'plans' || !event.dataTransfer?.files?.length) return;
          event.preventDefault();
          return void importSound([...event.dataTransfer.files], timeAt(event, lane));
        }
        event.preventDefault();
        // (Laid where it was shown: the others are already where they go.)
        landing = '';
        live.drop?.remove?.();
        live.drop = null;
        const dropped = carried,
          time = timeAt(event, lane),
          box = lane.getBoundingClientRect?.();
        carried = null;
        // (0.6.148) A sound goes on the track it is dropped on (0.6.516: the track « Audio », either row). (0.6.149) A
        // take where it is dropped: on a take, before or after it by its middle; in a hole, there, against a neighbour.
        if (id !== 'plans') lay(dropped, { at: Math.round(time * 10) / 10 });
        else lay(dropped, { at: Math.round(time * 100) / 100, near: box?.width ? (NEAR_PIXELS * whole) / box.width : 0 });
      };
      track.append(trackName(id === 'plans' ? 'Le film' : name, id === 'plans' ? 'anime' : id === 'audio-2' ? 'note' : 'son'), lane, layer);
      lanes.append(track);
    }
    // The head is laid over the lanes, at their scale. (0.6.459, Bobine Pro, B01) Over the ruler too: its point there, its
    // line of 1 px across all the tracks.
    const over = node('div', 'montage-over');
    over.append(headLine);
    // (0.6.155) While the end of a video is pulled, nothing is said over the ruler: « +12.10 S » on the take says it.
    // (0.6.149) Zoomed, the bobine scrolls under the names of its tracks: −, + and « Voir toute la
    // bobine » at the top left, and Ctrl + molette, around the pointer.
    const reel = node('div', 'bobine-reel'),
      inner = node('div', 'bobine-reel-inner'),
      rule = node('div', 'bobine-rule-row'),
      zooms = node('div', 'bobine-zoom');
    // (0.6.939, maquette « la barre du haut ») Annuler and Rétablir in the corner too, before the zoom, a line between
    // them (the arrow of « Annuler » turned round); Ctrl+Z and Ctrl+Maj+Z as before.
    const undo = button('bouton-icone bobine-undo', '', () => travel(true), null, 'Annuler (Ctrl+Z)'),
      redo = button('bouton-icone bobine-undo', '', () => travel(false), null, 'Rétablir (Ctrl+Maj+Z)'),
      line = node('span', 'bobine-zoom-rule');
    line.setAttribute('aria-hidden', 'true');
    zooms.append(undo, redo, line);
    Object.assign(live, { undo, redo });
    undo.append(icone('annule'));
    redo.append(icone('retabl'));
    // Le zoom : − et +, et une glissière entre les deux ; tout à gauche, toute la bobine.
    const less = button('bouton-icone bobine-zoom-button', '', () => zoomTo(zoom / ZOOM_STEP), null, zoom <= 1 ? 'Toute la bobine est là' : 'Voir plus large'),
      more = button('bouton-icone bobine-zoom-button', '', () => zoomTo(zoom * ZOOM_STEP), null, 'Voir de plus près (Ctrl + molette)'),
      range = node('input', 'bobine-zoom-range');
    less.append(icone('moins', 'petite'));
    more.append(icone('plus', 'petite'));
    less.disabled = zoom <= 1;
    more.disabled = zoom >= ZOOM_MAX;
    Object.assign(range, { type: 'range', min: '0', max: '100', step: '1', value: String(Math.round((100 * Math.log(zoom)) / Math.log(ZOOM_MAX))) });
    range.setAttribute('aria-label', 'Zoom de la bobine');
    range.oninput = () => zoomTo(ZOOM_MAX ** (Number(range.value) / 100));
    zooms.append(less, range, more, node('span', 'bobine-zoom-rule'));
    inner.style.setProperty?.('--zoom', String(zoom));
    reel.dataset.zoomed = String(zoom > 1);
    // (How far it is scrolled is given back once it is on the page: draw, update.)
    reel.onscroll = () => (scrolled = reel.scrollLeft);
    reel.onwheel = event => {
      if (event.ctrlKey) {
        event.preventDefault?.();
        return zoomTo(zoom * (event.deltaY < 0 ? 1.25 : 0.8), event.clientX);
      }
      // (Zoomed, the wheel scrolls it from side to side.)
      if (zoom > 1 && Math.abs(event.deltaY) > Math.abs(event.deltaX ?? 0)) {
        event.preventDefault?.();
        reel.scrollLeft = scrolled = Math.max(0, (reel.scrollLeft ?? 0) + event.deltaY);
      }
    };
    rule.append(ruler);
    inner.append(rule, lanes, over);
    reel.append(inner);
    section.classList.add('neuf', 'bobine');
    body.append(titleBar(zooms), reel);
    glide(lanes);
    Object.assign(live, { head: headLine, reel });
    return section;
  }

  /**
   * (0.6.149) The void of the takes (`lane`): a ghost of a take of 5 s follows the pointer in a hole,
   * a click lays it there (0.6.169: a simple one, his words of 21/11), a press pulled draws a take to
   * create, as long as it is pulled (within its hole and within what a clip can be: longer ones are cut
   * in parts at the next step). Drawn takes stay where they are drawn and never go on from what is
   * around them (withTodoDrawn). Gives what a click there does: whether it laid one.
   */
  function drawable(lane, timeAt) {
    // The side of its mark under the pointer: the height of a take of the track.
    const GHOST_SIDE = 'var(--bobine-take-height, 60px)',
      usual = TODO_LIMITS.usual,
      shade = node('span', 'bobine-ghost'),
      length = node('span', 'bobine-ghost-length', ''),
      empty = !montage.plans.length;
    // (0.6.910) Its « + » is the one of the button that adds a take after the last one (addPlan): the same sign.
    const plus = node('span', 'bobine-ghost-plus');
    plus.append(icon('plus'));
    shade.append(plus, length);
    shade.title = 'Cliquez pour poser une prise à créer de 5 s ; tirez pour la dessiner plus longue ou plus courte';
    // Pulled: the take drawn, as long as it is.
    const show = (from, seconds) => {
      shade.hidden = false;
      shade.dataset.drawn = 'true';
      shade.style.left = percent(from);
      shade.style.width = `calc(${percent(seconds)} - ${GAP}px)`;
      length.textContent = mono(seconds) + ' s';
    };
    /**
     * (0.6.893) Under the pointer, a square mark (it was as wide as the take of 5 s a click lays: « beaucoup trop
     * long »). (0.6.909, Léo le 13/12 : « là où on met la souris, ça affiche pas le carré… tout le temps à droite,
     * tout le temps à la même distance ») Its middle is the pointer, kept whole inside its hole: it stood at the middle
     * of that take of 5 s, so two and a half seconds from the edge of the hole wherever the pointer was near it, and
     * over the next take in a hole shorter than that.
     */
    const mark = (time, hole) => {
      shade.hidden = false;
      shade.dataset.drawn = 'false';
      // (0.6.910) After the last take, the button that adds one (addPlan) stands first: the mark starts after it (near
      // it, it was drawn over it).
      const closed = Number.isFinite(hole.to),
        least = closed ? percent(hole.from) : empty ? percent(usual) : `calc(${percent(hole.from)} + ${GHOST_SIDE} + ${GAP * 2}px)`,
        under = `calc(${percent(time)} - ${GHOST_SIDE} / 2)`;
      shade.style.left = closed ? `clamp(${least}, ${under}, calc(${percent(hole.to)} - ${GHOST_SIDE} - ${GAP}px))` : `max(${least}, ${under})`;
      shade.style.width = closed ? `min(${GHOST_SIDE}, calc(${percent(hole.to - hole.from)} - ${GAP}px))` : GHOST_SIDE;
      length.textContent = '';
    };
    // (0.6.695) Plus de fantôme au repos sur une bobine vide : le bouton « Premier plan » (addPlan) est à sa place.
    const hide = () => (shade.hidden = true);
    // Where the ghost goes for the pointer at `time`: in its hole, centred on it; null on a take.
    const ghostAt = time => {
      const hole = holeAt(montage, time);
      if (!hole) return null;
      let from = Math.max(hole.from, time - usual / 2);
      from = hole.to - hole.from >= usual ? Math.min(from, hole.to - usual) : hole.from;
      return Math.round(from * 10) / 10;
    };
    const inVoid = target => target === lane || shade.contains?.(target);
    if (drawing) show(drawing.from, drawing.to - drawing.from);
    else hide();
    lane.append(shade);
    Object.assign(live, { shade, lane });
    lane.onpointermove = event => {
      if (held || drawing || busy()) return;
      const time = timeAt(event, lane),
        hole = inVoid(event.target) ? holeAt(montage, time) : null;
      if (hole) mark(time, hole);
      else hide();
    };
    lane.onpointerleave = () => {
      if (!drawing) hide();
    };
    lane.onpointerdown = event => {
      if (!inVoid(event.target) || busy()) return;
      const start = timeAt(event, lane),
        hole = holeAt(montage, start);
      if (!hole) return;
      follow(event, lane, {
        slack: 4,
        kind: 'draw',
        move: (far, time, perPixel) => {
          const near = NEAR_PIXELS * perPixel;
          let from = Math.max(hole.from, Math.min(start, time)),
            to = Math.min(hole.to, Math.max(start, time));
          // Against a neighbour a few pixels away; within what a clip can be.
          if (from - hole.from <= near) from = hole.from;
          if (to < hole.to && hole.to - to <= near) to = hole.to;
          if (to - from > TODO_LIMITS.longest) {
            if (time >= start) to = from + TODO_LIMITS.longest;
            else from = to - TODO_LIMITS.longest;
          }
          drawing = { from: Math.round(from * 100) / 100, to: Math.round(to * 100) / 100 };
          show(drawing.from, drawing.to - drawing.from);
        },
        done: () => {
          const wanted = drawing;
          drawing = null;
          if (wanted) drawn(wanted.from, wanted.to - wanted.from);
        },
      });
    };
    return event => {
      if (!inVoid(event.target) || busy() || held || drawing) return false;
      const from = ghostAt(timeAt(event, lane));
      if (from === null) return false;
      drawn(from, usual);
      return true;
    };
  }
  /**
   * (0.6.169) The take carried from « Prises » over the track `track` (`lane`), the pointer at `time`
   * seconds: drawn where it would be laid (withTake, as the drop lays it), and on the track of the takes
   * those it would push later slide there already. Nothing is changed in the bobine.
   */
  function carry(track, lane, time) {
    // (0.6.170) Not while the bobine cannot change (a take being made, Moodix AI writing or arranging):
    // the drop says why, nothing is shown that it would refuse. (What begins such a state draws the
    // timeline again: what was shown before is gone with it.)
    if (!carried || refusal()) return uncarry();
    const sound = track !== 'plans',
      box = lane.getBoundingClientRect?.(),
      near = box?.width ? (NEAR_PIXELS * span()) / box.width : 0,
      next = sound
        ? withTake(montage, carried, { id: CARRIED, at: Math.round(time * 10) / 10 })
        : withTake(montage, carried, { id: CARRIED, at: Math.round(time * 100) / 100, near }),
      laid = (sound ? next.sounds : next.plans).find(item => item.id === CARRIED);
    // (A bobine that is full takes nothing more.)
    if (!laid) return uncarry();
    const key = `${track}|${laid.at}|${laid.to - laid.from}`;
    if (key === landing) return;
    landing = key;
    let shadow = live.drop;
    if (!shadow || shadow.dataset.track !== track) {
      shadow?.remove?.();
      const picture = pictureOf(carried),
        take = carried.outputs?.[0]?.take;
      shadow = live.drop = node('span', 'bobine-drop' + (sound ? ' is-sound' : ''));
      shadow.dataset.track = track;
      shadow.setAttribute('aria-hidden', 'true');
      if (picture && !sound) shadow.style.backgroundImage = `url("${picture}")`;
      shadow.append(node('span', 'montage-piece-name', Number.isInteger(take) ? 'Prise ' + take : ''));
      lane.append(shadow);
    }
    shadow.style.left = percent(laid.at);
    shadow.style.width = `calc(${percent(laid.to - laid.from)} - ${GAP}px)`;
    slideTo(sound ? montage : next);
  }
  /** (0.6.169) Nothing carried over the timeline any more: the takes go back to their place. */
  function uncarry() {
    live.drop?.remove?.();
    live.drop = null;
    if (!landing) return;
    landing = '';
    slideTo(montage);
  }
  /** (0.6.169) The takes of the track, and their photos, put where `next` has them. */
  function slideTo(next) {
    const starts = new Map(placed(next).plans.map(plan => [plan.id, plan]));
    for (const [id, [piece, ...pins]] of live.pieces ?? []) {
      const plan = starts.get(id);
      if (!plan || !piece) continue;
      piece.style.left = percent(plan.at);
      for (const pin of pins)
        if (String(pin.className).includes('is-start')) pin.style.left = percent(plan.at);
        else pin.style.right = `calc(${100 - (100 * (plan.at + plan.to - plan.from)) / span()}% + ${GAP}px)`;
    }
  }
  /**
   * (0.6.695, « Amener la bobine ») Ce qui pose un plan, visible sans rien connaître : « Premier plan » sur une bobine
   * vide, « + » après la dernière prise. Un clic (ou Entrée) pose une prise à créer de 5 s, réglée à gauche, le curseur
   * dans son texte.
   */
  function addPlan(lane) {
    const empty = !montage.plans.length,
      control = button(
        'bobine-add-plan' + (empty ? ' is-first' : ''),
        empty ? 'Premier plan' : '',
        () => {
          const why = refusal();
          if (why) return void notice(why);
          const laid = withTodoDrawn(montage, { id: newId(), at: total(), seconds: TODO_LIMITS.usual });
          if (laid.reason) return void notice(laid.reason);
          change(laid.montage, { select: laid.chosen });
          focusText();
        },
        'plus',
        empty ? 'Premier plan : une prise à créer de 5 s, décrite à gauche' : 'Ajouter un plan à la fin : une prise à créer de 5 s, décrite à gauche',
      );
    control.style.left = `calc(${percent(total())} + ${empty ? 0 : GAP}px)`;
    if (empty) control.style.width = `calc(${percent(TODO_LIMITS.usual)} - ${GAP}px)`;
    lane.append(control);
  }
  /** A take to create laid at `from` seconds, `seconds` long, chosen: its line of « À créer » waits for its text. */
  function drawn(from, seconds) {
    const laid = withTodoDrawn(montage, { id: newId(), at: from, seconds });
    if (laid.reason) return notice(laid.reason);
    change(laid.montage, { select: laid.chosen });
  }

  /**
   * (0.6.149) The timeline zoomed to `wanted` (1: the whole bobine, up to ZOOM_MAX), the instant under
   * `clientX` (the pointer; by default the middle of what is shown) staying where it is on the screen.
   */
  function zoomTo(wanted, clientX = null) {
    const next = Math.min(ZOOM_MAX, Math.max(1, Math.round(wanted * 100) / 100));
    if (next === zoom || !parts) return;
    const reelBox = live.reel?.getBoundingClientRect?.(),
      x = clientX ?? (reelBox ? reelBox.left + reelBox.width / 2 : 0),
      box = live.lane?.getBoundingClientRect?.(),
      time = box?.width ? ((x - box.left) / box.width) * span() : head;
    zoom = next;
    if (zoom === 1) scrolled = 0;
    update();
    const after = live.lane?.getBoundingClientRect?.();
    if (zoom > 1 && after?.width && live.reel) live.reel.scrollLeft = scrolled = Math.max(0, (live.reel.scrollLeft ?? 0) + after.left + (time / span()) * after.width - x);
  }

  /**
   * La bobine telle qu'un geste l'a prise : `depart()`, d'où il se calcule à chaque mouvement ; `fait()` une fois posé.
   * Changée d'ailleurs pendant qu'il dure (une prise créée, une autre fenêtre), il repart d'elle : il l'effaçait.
   */
  function gesteSur() {
    let prise = montage,
      posee = montage;
    return {
      depart: () => (montage === posee || alike(montage, posee) ? prise : (prise = montage)),
      fait: () => (posee = montage),
    };
  }
  /**
   * Follows the pointer pressed on `lane` (0.6.138): `move(far, time, perPixel)` as it goes, `far` how
   * far it went and `time` where it is, both in seconds of the film at the scale the timeline had when
   * it was pressed (`perPixel` seconds a pixel); `done()` once it is let go. `kind`: what is being done
   * (« move », « trim »), said to the parts of the desk while it lasts (hold). A press that does not move (`slack` pixels) is a click:
   * nothing is called.
   */
  function follow(event, lane, { move, done = () => {}, slack = 4, kind = 'move' }) {
    if (event.button > 0 || !page?.addEventListener) return;
    const box = lane.getBoundingClientRect?.() ?? { left: 0, width: 0 },
      scale = box.width ? span() / box.width : 0,
      from = event.clientX;
    let moved = false;
    const onMove = now => {
      const far = now.clientX - from;
      if (!moved && Math.abs(far) < slack) return;
      if (!moved) {
        held = span();
        // (0.6.154) Its moves: one step of « Annuler ».
        dragging = {};
        if (kind) hold(kind);
      }
      moved = true;
      // (0.6.904) The Prises are told once the pointer is over them (hold).
      if (kind && parts?.takes?.dataset && parts.takes.dataset.held !== kind && parts.takes.contains?.(now.target)) parts.takes.dataset.held = kind;
      move(far * scale, Math.max(0, (now.clientX - box.left) * scale), scale);
    };
    const heard = [
      ['pointermove', onMove],
      ['pointerup', onUp],
      ['pointercancel', onUp],
    ];
    function onUp() {
      if (letGo === onUp) letGo = null;
      for (const [type, listener] of heard) page.removeEventListener(type, listener);
      if (!moved) return;
      held = ghost = dragging = null;
      hold(null);
      // The click the browser sends after a drag chooses nothing; without one (let go elsewhere), forgotten at once.
      slid = true;
      timers.set(() => (slid = false), 0);
      done();
      update();
    }
    for (const [type, listener] of heard) page.addEventListener(type, listener);
    letGo = onUp;
  }
  /**
   * (0.6.904) The gesture under way (« move », « trim », « draw »; null once it is over), said for the one cursor
   * everywhere while it lasts to the screen and to the timeline of the desk (drawn again meanwhile, the
   * timeline says it of itself), and to the Prises only once the pointer is over them (follow). It was said to the
   * desk for all it holds: the style of every take of the project was computed again as each gesture began and ended
   * (15 700 elements and 82 ms with 400 takes: the take one draws started late). Not said to the desk at all any
   * more: an attribute a rule reads with `*` has everything under whatever carries it styled again.
   */
  function hold(kind) {
    gesture = kind;
    for (const part of [parts?.screen, parts?.timeline, ...(kind ? [] : [parts?.takes])]) {
      if (!part?.dataset) continue;
      if (kind) part.dataset.held = kind;
      else delete part.dataset.held;
    }
  }

  function draw({ reshaped = false } = {}) {
    if (!root || !montage) return;
    const focused = page?.document?.activeElement,
      inside = focused && focused !== root && root.contains?.(focused),
      // (0.6.463) The preview on the whole screen stays where it is, and the film goes on: taken off the page, it left
      // the full screen and stopped (a format chosen in its row, Ctrl + Z on it, a take that began or ended).
      // (0.6.868) The same when the film only takes another shape (settle).
      // Ni quand le film se lit : une prise finie ailleurs, ou l'export fini, l'arrêtait net.
      kept = Boolean(parts?.screen) && (reshaped || Boolean(playing) || fullOf() === parts.screen) && Boolean(root.replaceChild) && Boolean(parts.screen.isConnected ?? true);
    if (kept) {
      for (const [name, make] of [
        ['takes', takes],
        ['timeline', timeline],
      ]) {
        const old = parts[name],
          next = make();
        root.replaceChild(next, old);
        parts[name] = next;
      }
      reshape();
    } else {
      // (0.6.600, Studio et Bobine réunis) No « À créer » any more: a take to create is set in the panel of creation of
      // the page, at its left (the Studio). The Prises at the right, the screen in the middle, the bobine under them.
      parts = { takes: takes(), screen: screen(), timeline: timeline() };
      root.replaceChildren(parts.takes, parts.screen, parts.timeline);
    }
    // (0.6.149) The timeline zoomed stays where it was scrolled: set once it is on the page.
    if (live.reel) live.reel.scrollLeft = scrolled;
    side();
    placeMenu();
    // (0.6.459) Its ruler and the pictures of its takes, for the width it has there.
    paintFilms();
    fitBar();
    // (What has the keys in the preview kept has them still: its list of formats, its own name changed meanwhile.)
    if (inside && !(kept && parts.screen.contains?.(focused))) refocus(focused, root);
    show(kept ? { sync: false } : {});
    // (0.6.510) A film of the Chat that waited for this (a series ended, the bobines read): begun now. (0.6.710) The
    // same for a request of the conversation.
    startFilm();
    askWhenFree();
    tellElement();
  }
  /**
   * What a change of the bobine alters (0.6.138): its timeline, « À créer » and what is chosen. The
   * preview goes on with the clip it shows and the grid of the takes keeps its place. `panel: false`:
   * a text being written in « À créer », a bar being slid: they are not drawn again under the hand.
   */
  /** (0.6.157, capture 72) The suite pulling the end of a video at `end` seconds would give, in light dots: two seconds of it. */
  function hint(end) {
    const shown = live.hint;
    if (!shown) return;
    shown.hidden = end === null || Boolean(held);
    if (shown.hidden) return;
    shown.style.left = percent(end);
    shown.style.width = `calc(${percent(Math.min(HINT, Math.max(0, span() - end)))} - ${GAP}px)`;
  }
  /**
   * (0.6.155) The bar of the take chosen never lies over its photos nor their empty places (capture 78:
   * its trash covered the place of the start): centred, it does when the take is narrow; it then goes
   * into the take, at its top. Measured once on the page; the list of « À créer » says if it goes on.
   */
  function fitBar() {
    fade();
    const { bar, id } = live.pop ?? {};
    if (!bar?.isConnected || !bar.getBoundingClientRect) return;
    const box = bar.getBoundingClientRect();
    if (!box.width) return;
    const over = (live.pieces?.get(id) ?? []).slice(1).some(pin => {
      const at = pin.getBoundingClientRect();
      return at.width > 0 && at.left < box.right - 1 && at.right > box.left + 1;
    });
    bar.dataset.inside = String(over);
  }
  /**
   * (0.6.169) Where each take of the timeline and its photos are on the screen now, and at what scale; null
   * when nothing will slide (an edge pulled or a take drawn: what touches it follows the hand; the motion
   * reduced), the page not measured for nothing.
   */
  function placesNow() {
    if (['trim', 'draw'].includes(gesture)) return null;
    if (page?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches || page?.document?.documentElement?.dataset?.motion === 'fige') return null;
    const places = new Map();
    for (const [id, elements] of live.pieces ?? [])
      elements.forEach((element, at) => {
        const box = element?.getBoundingClientRect?.();
        if (box?.width > 0) places.set(id + '|' + at, box.left);
      });
    return { places, span: span(), zoom };
  }
  /**
   * (0.6.169) « C'est fluide et ça colle tout seul » : the takes a change moves slide from where they were
   * to their place (a take laid before them, one taken away, one dragged among them), the one in the hand
   * too when it jumps past a neighbour; a take that comes appears softly. Not when the scale changed, nor
   * when placesNow measured nothing.
   * (0.6.173, « ça zozote, ça saute quand on drag des prises ») The timeline is drawn again at each change,
   * so at each move of a hand that drags a take: a slide going on then goes on (`flights`), from where it
   * left and at the time it has reached. It began again each time, and never went further than its first
   * image while the hand moved: the takes waited where they were, then jumped once the hand stopped.
   */
  function slide(before) {
    if (!before?.places.size || before.span !== span() || before.zoom !== zoom) return void flights.clear();
    const at = now();
    for (const [key, flight] of flights) if (at - flight.since >= SLIDE) flights.delete(key);
    for (const [id, elements] of live.pieces ?? []) {
      elements.forEach((element, rank) => {
        if (typeof element?.animate !== 'function') return;
        const key = id + '|' + rank,
          box = element.getBoundingClientRect(),
          was = before.places.get(key);
        if (!(box.width > 0)) return;
        if (was === undefined) {
          flights.delete(key);
          if (!held) element.animate([{ opacity: 0, transform: 'scale(0.97)' }, { opacity: 1, transform: 'none' }], { duration: SLIDE, easing: SLIDING });
          return;
        }
        // (The take in the hand follows it as it goes; it slides only when it jumps, past a neighbour:
        // when it goes further than the hand itself did.)
        const to = box.left,
          slack = id === moving ? Math.abs(strode) + JUMP : 0.5,
          going = flights.get(key);
        let flight = null;
        // Going where it went already (the take in the hand: as the hand goes): the same slide, further on.
        if (going && Math.abs(to - going.to) <= slack) flight = { from: going.from + (to - going.to), to, since: going.since };
        // Going elsewhere: a slide from where it is now.
        else if (Math.abs(to - was) > slack) flight = { from: was, to, since: at };
        if (!flight) return void flights.delete(key);
        flights.set(key, flight);
        const motion = element.animate([{ transform: `translateX(${flight.from - to}px)` }, { transform: 'none' }], { duration: SLIDE, easing: SLIDING });
        if (motion && at > flight.since) motion.currentTime = at - flight.since;
      });
    }
  }
  function update() {
    if (!root || !montage) return;
    if (!parts || !root.replaceChild) return draw();
    const focused = page?.document?.activeElement,
      before = placesNow();
    for (const [name, make] of [['timeline', timeline]]) {
      const old = parts[name],
        next = make();
      root.replaceChild(next, old);
      parts[name] = next;
      // (0.6.463) Or in the new one: the box of the demand to Moodix AI goes from one « À créer » to the next, and the
      // field taken off the page a moment lost the keys (the letters typed next went nowhere).
      if (focused && (old.contains?.(focused) || next.contains?.(focused))) refocus(focused, next);
    }
    if (live.reel) live.reel.scrollLeft = scrolled;
    paintFilms();
    slide(before);
    sayGo();
    // (0.6.519) Its size fixed by the first video laid, free again once the last is taken away: said in its lists.
    if (live.format) sayFormat(live.format);
    show({ sync: false });
    fitBar();
    tellElement();
    // (0.6.690) « Ses prises », dans la fiche ouverte d'un personnage ou d'un lieu, suit la bobine.
    castPanel?.redraw?.();
  }
  /**
   * The focus put back on what replaces `was` in `part` (the same take, the same control), else on the
   * desk: what had it has just left the page, and the keys of the bobine would no longer be heard.
   */
  function refocus(was, part) {
    const key = item => item.dataset?.id || item.getAttribute?.('aria-label') || item.className + '|' + item.textContent,
      again = [...(part.querySelectorAll?.(was.tagName) ?? [])].find(item => key(item) === key(was) && !item.disabled);
    if (again && handed) (unringed = again).dataset.handed = 'true';
    (again ?? root).focus?.({ preventScroll: true });
  }
  // (0.6.910, Léo le 14/12, the « + » of the zoom framed in white once clicked) A control of the desk pressed with the
  // pointer (desk) and drawn again keeps the focus, without the ring of the keyboard (studio/bobine.css, [data-handed]): the browser rings what
  // a script gives the focus to. The first key pressed gives it its ring back; not Ctrl, Maj or Alt alone (Ctrl held
  // for Ctrl + molette is what ringed the « + »: the browser takes it for the keyboard).
  let handed = false,
    unringed = null;
  const onHand = () => (handed = true),
    onKey = event => {
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(event?.key)) return;
      handed = false;
      if (unringed?.dataset) delete unringed.dataset.handed;
      unringed = null;
    };

  // (0.6.600, Studio et Bobine réunis, lot 4) A take to create set in the panel of creation of the page
  // -------------------
  // Chosen on the timeline (a click, a take drawn, a suite pulled), it is told to the Studio (onElement), which sets it
  // at the left with its link (« ↳ Suite de la 86 »); what is changed there comes back here (editElement), « Créer »
  // there creates it here (createElement). Its draft (the settings of the panel) is kept with it in the bobine
  // (`todo.studio`).
  let told = null,
    toldSaid = '',
    // (0.6.907, Léo le 13/12 : « ça me remet automatiquement dans vidéo… après la prise à créer ») The take the panel
    // let go (its ×, another type chosen there): it stays chosen on the track, and is not told again for that. It was,
    // at the next drawing of the bobine (« Créer » pressed in Image): the panel went back to Vidéo, on that take.
    released = null;
  /** What the panel is told: the take to create chosen, again when it changed; null once it is gone (made, removed). */
  function tellElement() {
    if (!montage) return;
    const plan = chosen ? itemOf(chosen) : null;
    const ours = plan && (montage.plans.includes(plan) || montage.sounds.includes(plan));
    // (Another one chosen, or none: the one let go is one like the others again.)
    if (chosen !== released) released = null;
    if (ours && isTodo(plan) && chosen !== told && chosen !== released) told = chosen;
    if (!told) return;
    const element = elementOf(told);
    if (!element) {
      told = null;
      toldSaid = '';
      return void onElement(null);
    }
    // (How far it is being made changes at every moment: not a change of the take.)
    const { state: _state, ...kept } = element,
      said = JSON.stringify(kept);
    if (said === toldSaid) return;
    toldSaid = said;
    onElement(told);
  }
  /**
   * (0.6.600) The ✕ of the link in the panel, or another take of its own set there: the panel lets the take `id` go.
   * (Another one set in its place, of another type, is the one told now: it stays told.)
   */
  function releaseElement(id) {
    released = id;
    if (told !== id) return;
    told = null;
    toldSaid = '';
  }
  /**
   * (0.6.600) What the panel of creation shows of a take to create: its text, its length, its images, its subjects, its
   * model (by family) and its verb, the clip it continues, the words of its link, what the panel set for it, why it
   * failed. Null when it is no take to create of this bobine.
   */
  function elementOf(id) {
    const plan = id ? itemOf(id) : null;
    // (0.6.600, lot 5) A sound to create of the track « Audio »: « ↳ Après la 97 », the sound before it there.
    if (plan && isSoundTodo(plan) && montage.sounds.includes(plan)) {
      const before = montage.sounds
          .filter(item => item !== plan && item.at + (item.to - item.from) <= plan.at + 0.05)
          .sort((a, b) => b.at + (b.to - b.from) - (a.at + (a.to - a.from)))[0],
        named = before
          ? isSoundTodo(before)
            ? 'le son à créer'
            : takeLabel(before.source, '').replace(/^Prise /, 'la ')
          : '';
      return {
        id,
        sound: true,
        prompt: plan.todo.prompt ?? '',
        to: Math.round((plan.to - plan.from) * 100) / 100,
        verb: 'create_audio',
        workflow: plan.todo.workflow ?? null,
        words: named ? '↳ Après ' + named : '↳ À ' + mono(plan.at),
        studio: plan.todo.studio ?? null,
        failed: failed.get(id) ?? '',
        state: stateOf(id, { line: true }),
      };
    }
    if (!plan || !isTodo(plan) || !montage.plans.includes(plan)) return null;
    const { plans } = placed(montage),
      index = plans.findIndex(item => item.id === id),
      before = index > 0 ? plans[index - 1] : null,
      suite = Boolean(plan.todo.suite) && !plan.photos?.start,
      named = before
        ? isTodo(before)
          ? 'la prise à créer'
          : takeLabel(before.source, '').replace(/^Prise /, 'la ')
        : '',
      words = suite
        ? '↳ Suite de ' + (named || 'sa vidéo')
        : before
          ? '↳ Après ' + (named || 'la prise d’avant')
          : '↳ Début de la bobine',
      continued = suite && before && !isTodo(before) && before.kind === 'video' ? recordOf(before.source) : null;
    return {
      id,
      prompt: plan.todo.prompt ?? '',
      to: Math.round((plan.to - (plan.from ?? 0)) * 100) / 100,
      suite,
      verb: suite ? 'extend_video' : 'create_video',
      family: familyOf(plan),
      words,
      continued: continued ? continued.id : null,
      waits: Boolean(suite && before && isTodo(before)),
      photos: { start: plan.photos?.start ?? null, end: plan.photos?.end ?? null },
      subjects: plan.todo.subjects ?? [],
      studio: plan.todo.studio ?? null,
      // (0.6.690) Ceux de la Distribution qu'elle contient, et la phrase ajoutée à son prompt pour eux.
      cast: castView(plan),
      castSentence: castSentence(castOf(plan.todo.prompt, plan.todo.cast, castMembers() ?? [])),
      failed: failed.get(id) ?? '',
      format: montage.format,
      size: { width: montage.width, height: montage.height },
      parts: partsOf(plan, limits(plan)).count,
      state: stateOf(id, { line: true }),
    };
  }
  /**
   * (0.6.600) A change of the panel of creation to its take to create: its text, its length, its model (a family), its
   * images (`photos: { start, end }`, sources of takes of the project, null to take one away), its subjects, what the
   * panel keeps for it (`studio`). One step of « Annuler » for the changes of a moment. Whether it changed anything.
   */
  function editElement(id, patch = {}) {
    const plan = itemOf(id);
    if (!plan || !isTodo(plan)) return false;
    let next = montage;
    const simple = {};
    if (typeof patch.prompt === 'string' && patch.prompt !== plan.todo.prompt) simple.prompt = patch.prompt;
    if (Number.isFinite(patch.to) && Math.abs(patch.to - (plan.to - (plan.from ?? 0))) > 0.004)
      simple.to = (plan.from ?? 0) + patch.to;
    if (typeof patch.model === 'string' && patch.model !== plan.todo.model) {
      simple.model = patch.model;
      // (0.6.461, B04) The model chosen for it is the one the next takes are laid with, as its card chose it.
      lastModel = patch.model;
      try {
        page?.localStorage?.setItem?.(MODEL_KEY, patch.model);
      } catch {
        // (Not kept in this browser: the page keeps it while it lives.)
      }
    }
    // (0.6.600, lot 5) A sound to create: its model is a workflow, kept for the next one.
    if (typeof patch.workflow === 'string' && patch.workflow !== plan.todo.workflow) {
      simple.workflow = patch.workflow;
      lastSound = patch.workflow;
    }
    if (Object.keys(simple).length) next = withItemChanged(next, id, simple);
    const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    const photos = patch.photos ?? null,
      subjects = Array.isArray(patch.subjects) ? patch.subjects.slice(0, TODO_LIMITS.subjects) : null,
      studio = patch.studio === undefined ? undefined : patch.studio;
    const pictures =
        (photos && (!same(photos.start, plan.photos?.start) || !same(photos.end, plan.photos?.end))) ||
        (subjects && !same(subjects, plan.todo.subjects ?? [])),
      changes = pictures || (studio !== undefined && !same(studio, plan.todo.studio));
    if (changes)
      next = {
        ...next,
        plans: next.plans.map(item => {
          if (item.id !== id) return item;
          let out = item;
          if (photos) {
            const kept = {};
            for (const side of ['start', 'end']) if (photos[side]) kept[side] = photos[side];
            // (A suite has no start of its own: it goes on from its video.)
            if (out.todo.suite) delete kept.start;
            const { photos: _photos, ...rest } = out;
            out = Object.keys(kept).length ? { ...rest, photos: kept } : rest;
          }
          if (subjects) {
            const { subjects: _subjects, ...todo } = out.todo;
            out = { ...out, todo: subjects.length ? { ...todo, subjects } : todo };
          }
          if (studio !== undefined) {
            const { studio: _studio, ...todo } = out.todo;
            out = { ...out, todo: studio ? { ...todo, studio } : todo };
          }
          return out;
        }),
      };
    if (next === montage) return false;
    // (0.6.600) The settings of the panel alone (its LoRAs, its seed, its camera) are no step of « Annuler »: they are
    // kept with the take, as the panel is written in; its text, its length, its model and its images are.
    if (!Object.keys(simple).length && !pictures) {
      if (refusal()) return false;
      settle(next);
      return true;
    }
    change(next, { group: 'panel:' + id });
    return true;
  }
  /**
   * (0.6.600, his choice 8 of 04/12) « Créer » of the panel for a take to create: this one alone (its parts in a row),
   * or every take to create of the bobine (« Créer n prises » of before), Moodix AI writing first those without a text.
   */
  async function createElement(id, { all = false } = {}) {
    if (busy() || !create || heldOutside()) return;
    if (isSoundTodo(itemOf(id))) return makeSound(id);
    if (all) return createAll();
    const item = creatable().find(entry => entry.id === id);
    if (!item) {
      // (Why, as its card of « À créer » said it: its own reason, its model not here, the take before it.)
      const said = seriesOf(montage, lengthOf, { limits, abilities, writable }).find(entry => entry.id === id),
        why =
          said?.reason && (said.prompt || said.blocked)
            ? said.reason
            : modelMissing(id)
              ? `${modelName(itemOf(id)) || modelOf(id)?.name || 'Son modèle'} n’est pas sur cet ordinateur.`
              : said?.ready
                ? 'Elle continue la prise d’avant, qui ne peut pas être créée.'
                : said && !said.prompt && !said.blocked
                  ? 'Écrivez ce qui se passe dans la prise à créer.'
                  : said?.reason || 'Cette prise ne peut pas être créée maintenant.';
      failed.set(id, why);
      return draw();
    }
    failed.delete(id);
    filling = {
      stage: 'running',
      ids: Array.from({ length: item.parts }, () => id),
      done: 0,
      pausing: false,
      stopping: false,
      most: item.parts * 2,
    };
    return run(filling);
  }
  /**
   * (0.6.600, lot 5) A sound to create made: the Studio makes it as a take of its own (its text, its model, its length,
   * what the panel set for it), and it becomes the sound of that take at its instant, one step of « Annuler ».
   */
  async function makeSound(id) {
    if (making || writing || !create) return null;
    const sound = itemOf(id);
    if (!isSoundTodo(sound)) return null;
    const prompt = (sound.todo.prompt ?? '').trim();
    if (!prompt) {
      failed.set(id, 'Écrivez ce qu’on entend dans ce son.');
      return void draw();
    }
    const extra = sound.todo.studio?.extra ?? {},
      args = {
        prompt,
        intention: 'Son d’une bobine, demandé dans le Studio.',
        ...(sound.todo.workflow ? { workflow: sound.todo.workflow } : {}),
      };
    for (const [key, value] of Object.entries(extra.args ?? {})) if (!(key in args)) args[key] = value;
    // Its length, as it is drawn on the track.
    args.seconds = Math.round((sound.to - sound.from) * 10) / 10;
    stop();
    await keep();
    failed.delete(id);
    making = { id, label: 'Préparation…', fraction: null, preview: null, time: '' };
    chosen = id;
    draw();
    let record = null,
      problem = '',
      refused = null,
      halted = false;
    try {
      record = await create(
        {
          verb: 'create_audio',
          args,
          ...(Array.isArray(extra.styles) ? { styles: extra.styles } : {}),
          ...(extra.edits && typeof extra.edits === 'object' ? { edits: extra.edits } : {}),
        },
        {
          onProgress: (label, fraction, preview, time) => {
            if (!making) return;
            Object.assign(making, {
              label: label || making.label,
              time: time || making.time,
              fraction: Number.isFinite(fraction) ? fraction : making.fraction,
            });
            sayMaking(id);
          },
        },
      );
      if (!record) problem = 'la création n’a pas pu commencer.';
    } catch (error) {
      if (error?.refused) refused = String(error.message ?? '');
      else if (error?.stopped) halted = true;
      else problem = error.message;
    }
    making = null;
    if (record) {
      const laid = withSoundMade(montage, id, record);
      if (laid !== montage) {
        remember(montage);
        montage = laid;
        laidHere.add(record.id);
        pending = true;
        await keep();
      }
    } else if (refused !== null) {
      if (refused) notice(refused);
    } else if (!halted) failed.set(id, problem.charAt(0).toUpperCase() + problem.slice(1));
    draw();
    return record;
  }
  /** (0.6.600) How many takes « Créer » makes for every take to create of the bobine (their parts counted). */
  const toCreate = () => creatable().reduce((sum, item) => sum + item.parts, 0);
  return {
    /** La bobine ouverte, repliée ou tirée (studio/bords.mjs) : ses images refaites à sa taille. */
    mesurer: paintFilms,
    /** The page of the bobine, drawn for the project. */
    desk() {
      root = node('div', 'studio-desk bobine-desk');
      page?.removeEventListener?.('keydown', pageKeys);
      page?.addEventListener?.('keydown', pageKeys);
      root.addEventListener?.('pointerdown', onHand, true);
      // (0.6.459) The window resized, the timeline is measured again; the films not read last time are asked again.
      page?.removeEventListener?.('resize', onResize);
      page?.addEventListener?.('resize', onResize);
      sourd?.();
      sourd = surVignette(surUneVignette);
      for (const [key, known] of films) if (known.failed) films.delete(key);
      // (A press anywhere on the desk gives it the keys.)
      root.tabIndex = -1;
      parts = null;
      // The space bar reads the film or pauses it, wherever nothing is being typed or pressed.
      root.onkeydown = event => {
        // (A take, a sound or a tile is a button too: Enter chooses it, the space bar reads the film.)
        const { tagName, className } = event.target ?? {},
          typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(tagName) || (tagName === 'BUTTON' && !/\bmontage-(piece|take)\b/.test(className));
        // (0.6.153) Échap puts the wand down (heard by the page too, pageKeys).
        if (event.key === 'Escape' && wand) return toggleWand(false);
        // (0.6.820) With a take on the screen of the page: the space bar reads that take when it plays (a clip, a
        // sound) — it read the bobine behind it, unseen, its sound heard —; else the bobine comes back on the screen,
        // as for Origine and Fin.
        if (event.key === ' ' && !typing) {
          event.preventDefault?.();
          if (playsTake()) return;
          aimed();
          play();
        } else if (event.key === 'Home' && !typing) {
          aimed();
          seek(0);
        } else if (event.key === 'End' && !typing) {
          aimed();
          seek(total());
        }
        // Échap lets go of what is chosen, and closes its bar.
        else if (event.key === 'Escape' && chosen && !typing) {
          chosen = null;
          update();
        }
      };
      if (readFor !== project() || !montage) {
        // (Le projet a changé pendant qu'une autre vue était là : ce qui n'a pas pu être gardé l'est dans le sien.)
        void keep();
        montage = fresh();
        commune = null;
        stored = false;
        void read();
      } else {
        opened();
        // (0.6.181) A take made for it while another page was shown: at its place.
        layMissed();
        // (0.6.623) Takes chosen in the Archives for it.
        layBrought();
      }
      // (0.6.346) A model said missing may have been downloaded while another page was shown.
      doubt();
      draw();
      return root;
    },
    /**
     * (0.6.346) The settings were closed, the engine got ready, or (0.6.475) a download of a card of the Chat ended
     * (studio.mjs `invalidate`): see doubt.
     */
    toolsChanged() {
      doubt();
      if (root && montage) sayModels();
      // (0.6.464) A model downloaded in Paramètres › Modèles: said there in their list too. (0.6.475) Read again before
      // the Bobine is ever drawn too: drawn after, it showed the list the Studio had read before the download.
      relisted();
    },
    /**
     * (0.6.154) The bobine a card of the Archives opens: at once when those of its project are read,
     * else once they are (it is the project of the page then).
     */
    wanted(id) {
      wantedId = id;
      if (root && montage && readFor === project()) opened();
    },
    /**
     * (0.6.623) Takes chosen in the Archives, laid at the end of the bobine of the page: at once when it is read, else
     * once it is (the page is in their project then: app.js, bobineFromArchives).
     */
    bring(records) {
      brought = records;
      if (root && montage && readFor === project()) layBrought();
    },
    /**
     * (0.6.510) A film handed over by the Chat (chat/film/film.mjs): a new bobine of the project, named `name`
     * (« name 2 » when a bobine has that name), kept at once, empty; then opened and asked to Moodix AI as soon as
     * the Bobine can (startFilm). Gives { project, id, name } for the receipt of the Chat; throws why it could not
     * be kept.
     */
    async film({ request, name }) {
      const place = project(),
        known = (await (await api('montages/' + encodeURIComponent(place))).json()).montages ?? [],
        taken = new Set(known.map(item => item.name)),
        base = (String(name ?? '').replace(/\s+/g, ' ').trim() || 'Film').slice(0, MONTAGE_LIMITS.name - 4).trim();
      let named = base;
      for (let n = 2; taken.has(named); n++) named = `${base} ${n}`;
      const made = { ...fresh(), name: named },
        kept = await (await api('montages/save', { project: place, montage: made })).json();
      // (In the menu of the bobines, when the bobines of that project are those the page has read.)
      if (readFor === place)
        list = [{ id: made.id, name: named, updatedAt: kept.updatedAt }, ...list.filter(item => item.id !== made.id)];
      filmAsked = { id: made.id, request: String(request ?? '').trim().slice(0, 2000), place };
      if (root && montage) side();
      startFilm();
      return { project: place, id: made.id, name: named };
    },
    /**
     * (0.6.510) The bobine of a film of the Chat opened again from its receipt, with its request: still empty (the
     * page reloaded before Moodix AI laid it, or stopped), (0.6.710) its request is asked again (no field to leave it
     * in any more; its receipt said « À ouvrir pour poser les plans »).
     */
    filmAgain({ id, request }) {
      // (Not while this bobine is at work: said, and nothing waits to take its place at the end.)
      if (root && montage && montage.id !== id && (making || inSeries() || writing || arranging))
        return void notice('La Bobine travaille : attendez la fin pour ouvrir une autre bobine.');
      if (filmAsked?.id !== id)
        filmAsked = {
          id,
          request: typeof request === 'string' ? request.trim().slice(0, 2000) : '',
          place: project(),
        };
      if (root && montage && readFor === project()) startFilm();
    },
    filmWait,
    /**
     * (0.6.588) Whether the Bobine makes something that goes on by itself: a take, a series « Créer n prises » not
     * paused (Moodix AI writing the text of its next take too), a film being exported. Asked by the window of Moodix
     * when it is closed (public/app.js, moodixCreations): it stays open until the end.
     */
    creating: () => Boolean(making || exporting || filling?.stage === 'running'),
    /** (0.6.510) Whether the film of the bobine `id` still waits to be asked to Moodix AI (the receipt says it). */
    filmQueued: id => filmAsked?.id === id,
    /** The creations of the project were read again (one made, one removed): shown as they are now. Another project: its bobines. */
    /** (0.6.175) What `busyWith` says may have changed (a work began or ended outside the Bobine): its controls follow. */
    busyChanged() {
      if (!root || !montage) return;
      // (0.6.181) Its take followed from outside (goingOn): drawn « En cours » when it begins and as it was
      // when it ends; meanwhile its words alone follow it, nothing drawn again under the hands.
      const going = montage.plans.find(plan => goingOn(plan.id))?.id ?? null;
      if (going !== shownGoing) {
        shownGoing = going;
        draw();
      } else if (going) {
        sayMaking(going);
        show({ sync: false });
      }
      sayGo();
      // (0.6.510) A film of the Chat that waited for the end of a work outside; (0.6.710) a request of the conversation
      startFilm();
      askWhenFree();
    },
    refreshed() {
      if (root && readFor !== project()) {
        // (0.6.160) Another project chosen on the page while Moodix AI writes a take of a series, or
        // between two of its takes: nothing keeps the bobine in its project then (a take being made
        // does, 0.6.81). The series ends with it: its text was written in the bobine of the other
        // project, kept there, and its take asked there.
        lacher();
        // (0.6.296) What is not kept yet is kept first, in the project it was read from: a change made less
        // than half a second before another project was chosen went with it, without a word.
        void keep();
        montage = fresh();
        commune = null;
        stored = false;
        void read();
        // (0.6.181) A take made for this bobine that this page did not lay (followed after a reload): at its place.
      } else if (root && montage) layMissed();
      draw();
    },
    /** Leaving the page: nothing goes on playing, what is not kept yet is. */
    /** (0.6.600, lot 4) The take to create set in the panel of creation, and what the panel does with it. */
    element: id => elementOf(id),
    /** (0.6.690) La Distribution du projet a changé (lue, un membre ajouté, changé, retiré) : les prises à créer la suivent. */
    castChanged() {
      if (!root || !montage) return;
      const next = recast(montage);
      if (next !== montage && !refusal()) settle(next);
      // (0.6.750) Les Prises ne sont pas refaites entières à la lecture de la Distribution (1 350 prises : 11 300 nœuds
      // remplacés à l'identique ; mesuré le 05/12, le Studio ouvert après les Paramètres : 2,99 s → 2,37 s). (0.6.897)
      // Leurs marques seules sont repeintes ; elles ne sont redessinées que si ceux qui n'ont pas de prise ont changé.
      if (!parts?.takes) return;
      if (live.orphans !== orphanKey()) redrawTakes();
      else paintCast();
    },
    /** (0.6.690) Combien de prises de la bobine contiennent chaque membre : Map id → nombre. */
    castUses: () => castUses(),
    /** (0.6.690) Un membre posé à la main sur une prise à créer, ou retiré d'elle. */
    castInto: (id, member) => castInto(id, member),
    /** (0.6.690) « Composer l'image de début » d'une prise à créer : ce qu'il ferait ({ place, people, tool }) ou pourquoi pas ({ reason }). */
    composition: id => composition(id),
    composeStart: id => composeStart(id),
    /** (0.6.695) Les plans de la bobine où un membre figure, dans l'ordre du film : [{ id, label, todo }] (« Ses prises »). */
    castPlans(member) {
      if (!montage) return [];
      const members = castMembers() ?? [];
      return placed(montage).plans.flatMap((plan, index) => {
        const found = isTodo(plan) ? castOf(plan.todo.prompt, plan.todo.cast, members) : castOf(recordOf(plan.source)?.prompt ?? '', null, members);
        if (!found.some(item => item.id === member)) return [];
        return [{ id: plan.id, todo: isTodo(plan), label: isTodo(plan) ? `Plan ${index + 1}, à créer` : takeLabel(plan.source, '') || `Plan ${index + 1}` }];
      });
    },
    editElement: (id, patch) => editElement(id, patch),
    createElement: (id, options) => createElement(id, options),
    releaseElement: id => releaseElement(id),
    /**
     * (0.6.909) The empty place `side` (« start », « end ») of the take to create `id`: its words for the link of the
     * panel (« Image de début · après la 64 »), null when it is no such place any more (filled, its take made or gone,
     * a suite for its start, a model that does not take it).
     */
    photoSlot(id, side) {
      const plan = id ? itemOf(id) : null;
      if (!plan || !isTodo(plan) || !montage.plans.includes(plan) || plan.photos?.[side]) return null;
      if ((side === 'start' && plan.todo.suite) || untaken(plan, side)) return null;
      const where = String(elementOf(id)?.words ?? '').replace(/^↳\s*/, '');
      return (side === 'start' ? 'Image de début' : 'Image de fin') + (where ? ' · ' + where.charAt(0).toLowerCase() + where.slice(1) : '');
    },
    /** (0.6.909) The image made for that place, laid there (one step of « Annuler »): '' or why it could not be. */
    layPhoto(id, side, record) {
      const laid = withPhotoIn(montage, record, id, side);
      if (laid.reason) return laid.reason;
      change(laid.montage, { select: id });
      return '';
    },
    /** (0.6.600) The head of the bobine on a take (set in the panel): the screen shows where it starts from. */
    seekElement(id) {
      const index = montage?.plans.findIndex(plan => plan.id === id) ?? -1;
      if (index < 0) return;
      stop();
      head = planStarts(montage)[index] ?? head;
      sayTime();
      show();
    },
    toCreate: () => toCreate(),
    /** (0.6.600) The series of takes being made: { stage, done, total }, or null. */
    series: () => (filling ? { stage: filling.stage, done: filling.done, total: filling.ids.length } : null),
    pauseSeries() {
      if (filling?.stage === 'running') {
        filling.pausing = true;
        draw();
      }
    },
    resumeSeries() {
      // (Held by a work outside: said, the series stays in pause.)
      if (filling?.stage === 'paused' && !heldOutside()) void run(filling);
    },
    stopSeries: () => stopSeries(),
    /**
     * (0.6.600, his choice 7 of 04/12) The format and the resolution of the bobine, for the bar of the screen of a take
     * while one of its takes to create is set in the panel: { format, width, height, resolution, resolutions, held }.
     */
    reelShape: () =>
      montage
        ? {
            format: montage.format,
            width: montage.width,
            height: montage.height,
            // (0.6.865) The size it has (« 1344x768 »: it was read as an object, `.id`, and lost), and every size it may
            // have, those the models of its takes to create do not make greyed with why (sizeLines).
            resolution: `${montage.width}x${montage.height}`,
            resolutions: sizeLines(),
            held: heldWhy(),
          }
        : null,
    setReelFormat(format) {
      formatTo(format);
    },
    setReelResolution(value) {
      if (montage) chooseSize(value);
    },
    /**
     * (0.6.867, the button of the format) Every size the bobine may have in `format`, as its list of the resolution says them in
     * its own format (sizeLines): those the models of its takes to create do not make greyed with why.
     */
    reelSizes: format =>
      !montage ? [] : format === montage.format ? sizeLines() : montageSizeChoices(format, sizeRefused),
    /** (0.6.868) What the actions of the take under the head may do changed (a creation began or ended): drawn again. */
    actsChanged() {
      if (!media || !montage) return;
      sayActs(montage.plans.length ? planAt(montage, Math.min(head, Math.max(0, total() - 0.001))) : null, true);
    },
    /**
     * (0.6.868, maquette « lecteur V7 ») What an action of the screen made of the take of the plan `id`: `record` laid in
     * its place (« Changer de caméra », « Interpoler », « Upscale »), or after it (`after`: « Prolonger », a new plan;
     * its file holds the take it continues first, the plan shows what follows). False when the bobine cannot take it.
     */
    putFromAction(id, record, { after = false } = {}) {
      const old = montage?.plans.find(plan => plan.id === id);
      if (!old || isTodo(old) || refusal()) return false;
      const laid = newId(),
        before = recordOf(old.source),
        next = withTakeInstead(montage, id, record, { laid, after, whole: before ? takeSeconds(before) : null });
      if (!next.plans.some(plan => plan.id === laid)) return false;
      change(next, { select: laid });
      return true;
    },
    /** (0.6.867) A format and one of its sizes (« 1344x768 ») chosen at once in the button of the format. */
    setReelShape(format, value) {
      shapeTo(format, value);
    },
    /** (0.6.600) A take comes on the screen of the page in its place: the film stops where it is. */
    hush() {
      stop();
    },
    /**
     * (22/12) Moodix va redémarrer ou se fermer : ce qui n'est pas encore gardé l'est, sans rien quitter, les bobines laissées
     * dans un autre projet comprises. Faux : quelque chose n'a pas pu l'être.
     */
    refusee: () => refus !== null || laissees.size > 0,
    async garder() {
      const ouverte = await gardee();
      for (const laissee of [...laissees.values()]) await renvoyer(laissee);
      return ouverte && !laissees.size;
    },
    /** (0.6.600) The take being made by the page began, went on (its picture), or ended: the Prises say it. */
    comingChanged() {
      if (!root || !live.grid?.isConnected || !live.sheet || (sought ?? '').trim()) return;
      const previous = live.sheet.coming, next = comingTake();
      if (Boolean(previous) !== Boolean(next) || previous?.take !== next?.take ||
          previous?.kind !== next?.kind || previous?.start !== next?.start)
        return fillTakes(runs() ?? []);
      if (next) live.player?.dire(next);
    },
    /** Une bobine a été écrite, renommée ou supprimée (`retiree`), d'où que ce soit : celle qui est ouverte la suit. */
    async changedThere({ projet, id, revision = '', name = '', retiree: supprimee = false }) {
      if (supprimee && laissees.delete(id) && readFor !== projet) notice(`« ${name || 'La bobine'} » a été supprimée dans une autre fenêtre.`);
      if (readFor !== projet) return;
      if (supprimee) list = list.filter(item => item.id !== id);
      if (montage?.id !== id) return;
      if (supprimee) return void (retiree !== id && quitter());
      if (!commune || revision < commune.updatedAt) return;
      if (revision > entendue) entendue = revision;
      if (revision === commune.updatedAt) {
        // (Un nouveau nom ne change pas la révision.)
        if (name && name !== commune.name && unir({ ...commune, name }) && root) side();
        // (Un enregistrement en route est le sien, ou apprendra qu'elle a changé.)
      } else if (!envois && !pending) await relire();
    },
    /** Des événements perdus : la bobine ouverte est relue. */
    relire: () => relire(),
    /** La file a changé : un plan y attend, y est, ou n'a pas pu se faire. */
    fileChanged() {
      if (root && montage) update();
    },
    leave() {
      // (0.6.350) The timeline pressed is let go with the page (left by a key, or a view the application
      // changed): its first move read the page gone, and the two gestures after it made one step of « Annuler ».
      letGo?.();
      stop();
      stopComing(true);
      // (0.6.169) Nothing goes on moving behind another page: the Flux of a take being made, a take opened late.
      media?.flux?.arreter();
      if (media) media.flux = null;
      if (opening) timers.clear(opening);
      opening = null;
      // (A creation in pause ends with the page; one running goes on, its take kept when made.)
      if (filling?.stage === 'paused') filling = null;
      // (0.6.146) What Moodix AI is writing is let go. (0.6.160) The text of a take of a series too, and
      // the series ends there: the Studio keeps the bobine in its conversation while a take is made
      // (0.6.81), not while one is written. But it ended without a word, while a series left a moment
      // later, a take being made, went on: the line of that take says why now.
      // (Ended now: not when the chat model, let go, answers at last.)
      if (writing?.series) {
        failed.set(writing.id, LEFT_WRITING);
        filling = null;
      }
      writing?.controller.abort();
      writing = null;
      // (0.6.162) What it is arranging too (0.6.710: the conversation says it stopped).
      arranging?.controller.abort();
      arranging = null;
      // (0.6.153) The wand is put down, the enrichment asked let go.
      wand = false;
      page?.removeEventListener?.('keydown', pageKeys);
      page?.removeEventListener?.('resize', onResize);
      sourd?.();
      sourd = null;
      if (resized !== null) timers.clear(resized);
      resized = null;
      closePieces();
      enriched?.abort();
      enrichingId = null;
      closeMenu();
      if (exporter?.menuOuvert) fermer(exporter.menuOuvert);
      exporter = null;
      root = parts = null;
      held = ghost = null;
      return keep();
    },
    // For the tests and the pointer of a later step: what is on the page, and the hands that change it.
    state: () => ({ arranging, asks, montage, stored, chosen, head, status, playing: Boolean(playing), list, making, filling, writing, failed: new Map(failed), zoom, scrolled, drawing, wand, enrichingId, lit, downloading, fetchError, past: past.length, future: future.length }),
    undo: () => travel(true),
    redo: () => travel(false),
    lay,
    sceneShows,
    zoomTo,
    createAll,
    askAgent,
    /**
     * (0.6.710, Léo le 05/12) A film or a suite asked in the conversation (app.js): laid on the bobine open, as the
     * field of the fil did (ask). Gives { count, filled, say, notes, bobine } or { problem } or { stopped }.
     */
    arrange: (request, options = {}) =>
      new Promise(resolve => {
        if (!arrange) return resolve({ problem: 'Moodix AI ne peut pas poser de film ici.' });
        waitingAsk?.resolve({ stopped: true });
        waitingAsk = { request, options, resolve };
        options.onStatus?.(busy() || outside() ? 'waiting' : 'arranging');
        askWhenFree();
      }),
    /** (0.6.710) « Arrêter » of its block « Compris »: nothing is laid. */
    stopArranging: () => stopAsking(),
    select: id => {
      chosen = id;
      draw();
    },
    play,
    seek,
    keep,
    exportFilm,
    archive,
    fitBar,
  };
}
