/**
 * Un geste d'une prise, d'où qu'il vienne (sa fenêtre, les Archives, le Chat) : dans le Studio de sa conversation, ou dans la
 * Distribution.
 */
import { castWord, memberOfTake } from '../distribution-model.mjs';

/** (0.6.843) What « Personnage » and « Lieu » of an image make of it in the Distribution of its project. */
const CAST_KINDS = { person: 'character', place: 'place' };
/** A take as its output `index` (the second image of a creation is a take of its own). */
export const indexed = (record, index) => (index > 0 && record.outputIndex !== index ? { ...record, outputIndex: index } : record);

export function gestesDuStudio(axolithe) {
  const {
    state, mediaDialog, api, notice, windowMakeHeld, makeFromWindow, gesteDuFil, closeChat, revealStudio, shownHere,
    showChat, requestSettingsClose, loadConversation,
  } = axolithe;
  /**
   * (0.6.907, Léo le 13/12 : « dans archives, t'as oublié de mettre le fait que ça soit un personnage ») What an image is
   * in the Distribution of its project, for its tile of the Archives, which show every project: the Distribution of each
   * is read once from the server (the Studio holds only that of the project in hand), again once it changed there
   * (onCast) and each time the Archives open. '' until it is read; the tiles are painted again then. Kept in
   * `state.castRead`, by project.
   */
  function castOfTake(record) {
    // (0.6.920) Its project as the Archives read it, without a search through the conversations: DISTRIBUTION of the
    // Archives asks it of every take.
    const project = record.projectId || (state.historyItems || []).find(item => item.id === record.conversationId)?.projectId || 'inbox',
      castRead = (state.castRead ??= new Map());
    let read = castRead.get(project);
    if (!read) {
      castRead.set(project, (read = { members: null }));
      void api(`distribution/${encodeURIComponent(project)}`)
        .then(answer => answer.json())
        .then(
          answer => (read.members = Array.isArray(answer?.members) ? answer.members : []),
          () => (read.members = []),
        )
        .then(() => castRead.get(project) === read && axolithe.libraryUI.castChanged());
    }
    return castWord(memberOfTake(read.members, record));
  }
  /** « Ouvrir dans le Studio » : la prise sur son écran, avec ce qui l'a faite. */
  const prendreAuStudio = (record, index) => inStudioOf(record, () => axolithe.studioUI.show(indexed(record, index)));
  function animateTake(record, index = record.outputIndex ?? 0) {
    if (!record.conversationId || record.resource || windowMakeHeld('animate')) return false;
    // (19/12) A failure the Studio already says under its screen (makeFromWindow, `shown`) has no banner besides: it
    // was said three times at once, with the pill of the bar.
    void makeFromWindow('animate', record, index).catch(error => error.shown || notice(error.message));
    return true;
  }
  /**
   * (0.6.256, lot 4 of the Studio) A button of a take: Agrandir and Interpoler prepare their page in the Studio, as
   * « Changer la caméra » does (the take in hand, its button waits there); the others as in the thread (gesteDuFil).
   */
  function actOnOutput(record, index, action) {
    if (CAST_KINDS[action]) return castInWindow(record, index, CAST_KINDS[action]);
    if (action !== 'upscale' && action !== 'interpolate') return gesteDuFil(record, index, action);
    // (0.6.260) The Studio making a take: said where the button was pressed, and the page stays (it went to the
    // Studio, where nothing happened and nothing said why).
    const busy = axolithe.studioUI.finishBlocked?.();
    if (busy) return void notice(busy);
    return closeChat()
      .then(() => revealStudio())
      .then(() => axolithe.studioUI.finish(record, action));
  }
  /** An action on a take of the Pellicule: in its conversation, opened first (as from the chat). */
  function actOnTake(record, index, action) {
    // (22/12) Au-dessus du Chat, comme sous la prise dans le fil.
    if (state.view === 'chat' && shownHere(record.conversationId) && !CAST_KINDS[action]) {
      if (mediaDialog.open) mediaDialog.close();
      return void gesteDuFil(record, index, action);
    }
    // (0.6.474) Animer and Prolonger pressed in the Studio (the viewer of its Sortie) or in the Archives: the gesture
    // of the Studio, as the buttons of its screen make it (actInStudio). From the Studio in the conversation shown, as
    // its screen (its Sortie shows the takes of the whole project); from the Archives in the take's, opened first, as
    // for Agrandir. Through the Chat, a line was written in its box, out of sight from the Studio, once more at each
    // press, and the Studio went to the newest take of the conversation. Pressed over the Chat, that line, as before.
    const chat = state.view === 'chat' || document.body.dataset.chat === 'open',
      studio = !chat && (action === 'animate' || action === 'extend');
    // (0.6.596) The take shown in the viewer, not the first of its run: the second picture of a batch was animated
    // as its first. The Studio reads it as `outputIndex` (tenue.mjs, outputSource).
    record = indexed(record, index);
    if (studio && state.view === 'studio') return void actInStudio(record, action);
    // (0.6.260) Agrandir and Interpoler go to the Studio: not through the Chat (shown for a moment between the
    // Archives and the Studio), and not at all while the Studio makes a take (said here).
    const finish = action === 'upscale' || action === 'interpolate',
      busy = finish || studio ? axolithe.studioUI.finishBlocked?.() : '';
    if (busy) return void notice(busy);
    const act = () => (studio ? actInStudio(record, action) : actOnOutput(record, index, action));
    if (!record.conversationId || record.conversationId === state.conversationId) {
      if (!finish && !studio) showChat();
      return void act();
    }
    requestSettingsClose(async () => {
      await loadConversation(record.conversationId);
      if (state.conversationId === record.conversationId) await act();
    });
  }
  /**
   * (0.6.474) Animer or Prolonger of a take, made by the Studio as its screen makes it (studioUI.act): held, said
   * where the button was pressed, and the page stays, as for Agrandir (0.6.260).
   */
  function actInStudio(record, action) {
    // Animer of an image: the Studio on screen, the prompt written by Axolithe from the image, made at once in Vidéo. With
    // a chat model that does not see images, the page Vidéo with the image as its start, to write by hand.
    if (action === 'animate' && animateTake(record)) return;
    const busy = axolithe.studioUI.finishBlocked?.();
    if (busy) return void notice(busy);
    return closeChat()
      .then(() => revealStudio())
      .then(() => axolithe.studioUI.act(record, action));
  }
  /**
   * (0.6.612) « Changer la caméra » of an image, from the window of a take: in the Studio of its conversation (opened
   * first, as for Prolonger), the model that shows it from another angle in hand, its ball open (studioUI.turn).
   */
  function turnInStudio(record, index) {
    record = indexed(record, index);
    inStudioOf(record, () => axolithe.studioUI.turn(record));
  }
  /**
   * `run` in the Studio of the conversation of `record`, on screen: its conversation opened first when it is another
   * one, refused with why while the Studio makes a take. (0.6.928) Also the actions of the menu of a take asked from the
   * Archives (a right click there).
   */
  function inStudioOf(record, run) {
    const busy = axolithe.studioUI.finishBlocked?.();
    if (busy) return void notice(busy);
    const go = () =>
      closeChat()
        .then(() => revealStudio())
        .then(() => run());
    if (!record.conversationId || record.conversationId === state.conversationId) return void go();
    requestSettingsClose(async () => {
      await loadConversation(record.conversationId);
      if (state.conversationId === record.conversationId) await go();
    });
  }
  /**
   * (0.6.843, « Pas assez mis en valeur ») « En faire un personnage », « En faire un lieu » of an image, asked from its
   * menu in the Studio or its card of the Chat (0.6.924: no more from its tile). (0.6.897, Léo le 13/12) Its window opens, the sheet
   * of the character or of the place in its panel at the right; it was the Studio, the Distribution beside the Prises.
   */
  function castInWindow(record, index, kind) {
    void Promise.resolve(axolithe.assetsUI.viewOutput(record, index)).then(() => axolithe.assetsUI.castShown(kind));
  }
  /**
   * (0.6.897) The sheet of the character or of the place an image is, for the window of that image. The Distribution is
   * that of the project in hand: the conversation of a take of another project is opened first, behind the window.
   */
  async function castSheet(record, kind, hooks) {
    const item = (state.historyItems || []).find(entry => entry.id === record.conversationId),
      elsewhere = item && record.conversationId !== state.conversationId && (item.projectId || 'inbox') !== (state.projectId || 'inbox');
    if (elsewhere) {
      await loadConversation(record.conversationId, { behind: true });
      if (state.conversationId !== record.conversationId) return null;
    }
    return axolithe.studioUI.castSheet(record, kind, hooks);
  }
  return { castOfTake, prendreAuStudio, animateTake, actOnTake, turnInStudio, inStudioOf, castInWindow, castSheet };
}
