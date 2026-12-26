/**
 * Ce que l’utilisateur prépare, par sorte de création et par conversation : gardé en partant, rendu en revenant.
 */
import { MODES } from './mots.mjs';

export function brouillons(studio) {
  const { etat, holds, render, draftKey, conversation } = studio;
  // The Studio as each conversation was left (its mode, its drafts) with the newest take it had
  // then: it comes back so, unless a take was made in it since (16/11).
  const leftDrafts = new Map();
  // Per conversation, the newest take the Studio was set from, or made itself (settle).
  const lastSeen = new Map();
  // What is shown on the screen for each mode: the last creation, or one opened from the chat.
  const kept = {};
  const blank = () => ({
    workflow: null,
    parModele: {}, // ce qu'on a réglé sur chaque modèle quitté, retrouvé en y revenant (regler/par-modele.mjs)
    arrivee: null, // ce que le modèle en main montrait en arrivant
    prompt: '',
    before: null, // what was typed before « Enrichir le prompt », to come back to
    ecrit: null, // le dernier texte qu'Axolithe a mis dans le prompt : tel quel, il n'est pas de l'utilisateur
    styles: [],
    shelved: {}, // the LoRAs of the other families of models, for the way back
    workflowLoras: {}, // per workflow, its own LoRAs: { id: { on, strength } }
    format: null,
    size: null,
    // (0.6.518) The named resolution chosen (« 720p », « 1K »), kept when the format or the model changes: its size for
    // them is taken (sizing). Null when the size is one of « ··· », of a take, of a proposal: the size itself is kept.
    resolution: null,
    // (0.6.518) The size of « ··· » chosen by hand while it is the one in hand: another format keeps its points. Any
    // other size (the model's own, a take's, a proposal's) gives in another format the one nearest the model's own.
    sized: null,
    formatChosen: false, // le format choisi à la main : l'image de début ne le change plus
    seed: '',
    length: null,
    extension: null,
    orbit: null, // (0.6.240) the camera of a clip to film again (public/camera-orbit.mjs)
    inputs: {},
    settings: {},
    lyrics: false, // the lyrics are shown (« + Paroles »)
    camera: null, // (0.6.211) the camera of a video, once added: { move, speed } (public/camera.mjs)
    // (0.6.257) The last movement chosen in the block « Caméra », kept while its switch is off: it comes back on.
    cameraLast: null,
    // (0.6.477) The boxes placed for MOSS Image, as fractions of the picture (public/layout-boxes.mjs), and whether
    // their piece is on the plateau: taken back, they are kept for when it comes again (N8 of 21/11).
    boxes: [],
    layout: false,
  });
  const drafts = Object.fromEntries(MODES.map(item => [item.id, blank()]));
  /** Axolithe écrit le prompt : celui de l'utilisateur, et non un texte qu'elle y avait mis, reste à un clic (enrichRow). */
  const parAxolithe = (draft, texte, avant = draft.prompt) => {
    if (draft.before === null || avant !== draft.ecrit) draft.before = avant;
    draft.prompt = draft.ecrit = texte;
  };
  const ecritDans = ({ prompt, inputs, layout, boxes: laid }) =>
      JSON.stringify([
        prompt.trim(),
        Object.entries(inputs).flatMap(([role, items]) => (items ?? []).flatMap((item, at) => (item?.source ? [[role, at, item.source]] : []))),
        layout ? laid : [],
      ]),
    RIEN = ecritDans(blank()),
    /** Les modes où l'utilisateur a écrit depuis. */
    ecrits = () => MODES.map(item => item.id).filter(id => ![RIEN, etat.poses[id] ?? RIEN].includes(ecritDans(drafts[id])));
  /** Ce que le panneau tient : la conversation, le mode, la prise de la bobine réglée, celle qu'on y regarde. */
  const tenu = () => [etat.draftsEpoch, etat.mode, etat.bound?.id ?? '', etat.looked ? etat.pinned : ''].join(':');
  /** Pourquoi ce qui était demandé pour `avant` (tenu) n'y a plus sa place. */
  const partie = avant =>
    avant.startsWith(`${etat.draftsEpoch}:${etat.mode}:`) ? 'une autre prise est dans le panneau.' : 'la conversation ou le mode a changé entre-temps.';
  /**
   * (0.6.102) Whether a part of a workflow (a setting by its key, `lora:<id>`, `profiles`: changedParts
   * in axolithe-models/workflows/mod.rs) was changed in Paramètres › Workflows after `time` (of a take, of a
   * saving « Enregistrer »): the Studio then takes it as the workflow has it now, the rest as it was
   * (« le plus récent des deux »).
   */
  const changedSince = (workflow, time) => {
    const since = typeof time === 'number' ? time : Date.parse(time ?? '');
    return part => Number.isFinite(since) && Number(workflow?.changed?.[part] ?? 0) > since;
  };
  function forget() {
    // A creation was being looked at: the Studio is first as it was before (leaveLook), not left
    // with the settings of that creation and no way back.
    studio.leaveLook();
    for (const key of Object.keys(kept)) delete kept[key];
    // (0.6.874) Another conversation: its own screen, nothing given back empty; the screen left for the bobine was the
    // other one's (leaveBobine: undefined, the screen of this one as it shows itself).
    etat.bare = null;
    etat.leftFor = undefined;
    etat.pinned = null;
    etat.extending = null;
    etat.finishing = etat.animated = null;
    etat.failure = '';
  }
  /** Le Studio d'une conversation qu'on quitte (`regarde` : celui d'avant la prise qu'on y regardait). */
  const laissee = (siens, regarde = { mode: etat.mode, drafts: siens, poses: etat.poses }) => ({
    mode: regarde.mode,
    drafts: regarde.drafts,
    poses: { ...regarde.poses },
    newest: lastSeen.get(etat.draftsKey) ?? null,
  });
  /** … et rendu à son retour, tel qu'il était ; vrai s'il y en avait un. */
  function rendre(cle) {
    const laisse = leftDrafts.get(cle);
    if (!laisse) return false;
    leftDrafts.delete(cle);
    for (const item of MODES) Object.assign(drafts[item.id], laisse.drafts?.[item.id]);
    etat.mode = laisse.mode ?? etat.mode;
    etat.poses = { ...laisse.poses };
    lastSeen.set(cle, laisse.newest ?? null);
    return true;
  }
  /**
   * Another conversation is open (or the project of one not begun changed): the Studio shows its
   * creations, and its own prompt and inputs; those of the one left are kept for its return. A new
   * conversation has none: the Studio empty (etats-maquette.md, 55).
   */
  function conversationChanged({ moved = false } = {}) {
    // (0.6.600) The take clicked in the Prises stays on the screen: the Prises are those of the project. A take of the
    // bobine set in the panel is let go: the drafts kept for the conversation left are its own.
    studio.dropElement();
    // (0.6.602) Nothing is the context of the conversation now on screen until a take is clicked there.
    studio.lookAt(null);
    // A work held here goes on in its conversation (0.6.81): the Studio stays that one's, said held in
    // the one shown (render), and comes back to it as it was; it goes to the one shown at its end (letGo).
    if (etat.heldIn && holds()) {
      render();
      return;
    }
    etat.heldIn = null;
    // A take of the Chat followed here (watch, 0.6.96) is the conversation left's: the Studio as it
    // was before it, kept as such for its return (where it follows it again, below).
    if (etat.working?.chat) studio.unfollow();
    // A creation was being looked at: the look ends as « Revenir » ends it, before anything is kept
    // of the conversation left. Kept as they were, its drafts were those of the take looked at (its
    // very seed with them, which followed into the conversation opened) and the user's own were lost.
    studio.leaveLook();
    // (0.6.256) The page Agrandir (Interpoler) is the take's of the conversation left, as the picture to
    // animate is: both go with what `forget` forgets, below.
    const next = draftKey();
    // A conversation not begun that gets its identifier while its first take is made: the same one.
    const begun = etat.draftsKey?.startsWith('new|') && conversation() && Boolean(etat.working);
    // (0.6.474) One not begun put in another project in the fil (`moved`: app.js, projectUI): the same one too, its
    // prompt and its inputs with it. Emptied as for another conversation, what was written was lost, there and back.
    const same = moved && Boolean(etat.draftsKey?.startsWith('new|')) && next.startsWith('new|');
    // (La page vient de se charger : ce qu'elle gardait de cette conversation avant.)
    if (etat.draftsKey === null) rendre(next);
    else if (next !== etat.draftsKey && !begun && !same) {
      // (Une nouvelle conversation où rien n'est écrit n'a rien à garder ; écrite, elle est rendue à la suivante de son projet,
      // comme le brouillon du Chat.)
      if (!etat.draftsKey.startsWith('new|') || ecrits().length) {
        leftDrafts.set(etat.draftsKey, laissee(structuredClone(drafts)));
        if (leftDrafts.size > 40) leftDrafts.delete(leftDrafts.keys().next().value);
      }
      // The prompt and the inputs are a conversation's own: (0.6.477) its boxes too.
      for (const item of MODES) Object.assign(drafts[item.id], { prompt: '', before: null, inputs: {}, boxes: [], layout: false });
      etat.poses = {};
      lastSeen.delete(next);
      rendre(next);
      etat.draftsEpoch++;
    }
    etat.draftsKey = next;
    forget();
    // Back in a conversation whose take of the Chat is being made: the Studio follows it again (settle
    // waits for its end).
    studio.watch();
    if (etat.info)
      void studio.refresh()
        .then(studio.settle, () => {})
        .then(render);
    else render();
  }
  return {
    leftDrafts, lastSeen, kept, blank, drafts, parAxolithe, ecritDans, ecrits, tenu, partie, changedSince, forget,
    laissee, rendre, conversationChanged,
  };
}
