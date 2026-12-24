/**
 * Les trois lieux de la page (Chat, Studio, Archives) : on passe de l'un à l'autre, un seul mouvement à la fois.
 */
// (21/12, les onglets en haut) The place of the page, said at the press on the bar of the window: the Archives lit as
// the tab open, the button Chat · Studio showing the face where one can go (fenetre.css, .barre-ou).
// (21/12, Léo : « on doit pouvoir recliquer sur l'icône pour revenir là où on était avant ») In the Archives, the button
// keeps the word it had, the other face than the one left (`data-left`), and the icon of the Archives, which says so,
// goes back to that one.
const TABS = { chat: 'chat-open', studio: 'studio-open', library: 'library-open' };
// The view that leaves fades (120 ms), then the one that comes appears (200 ms).
const VIEW_OUT = 120,
  VIEW_IN = 200;

export function vues(moodix) {
  const {
    $, state, notice, requestSettingsClose, updateControls, dejaGardee, workIn, persistConversation, sayInput, mayLead,
    newConversation, loadConversation, screensDone, scrollToBottom,
  } = moodix;
  /** Moodix se met à jour, s'arrête, ou lit une conversation : on ne change pas de lieu. */
  const occupee = () => state.updating || state.closingApp || state.loadingHistory;
  /**
   * The library (the Pellicule since 0.6.0), a page of its own outside a conversation: every creation,
   * those of one project (`project`) or of every one, with no other filter; without `project`, as they were left.
   * `signal`: its line in the filters shows why takes are missing. The conversation is kept first.
   */
  function showLibrary({ project, signal = false } = {}) {
    state.studioAsked = null;
    // Not held by a work of Moodix or of the Studio (0.6.81): it goes on, the miniature shows it.
    const blocked = () =>
      state.projectWorking ||
      state.preparing ||
      state.loadingHistory ||
      state.savingPreferences ||
      state.operation ||
      state.updating ||
      state.closingApp;
    if (blocked()) return;
    requestSettingsClose(async () => {
      if (blocked()) return;
      state.loadingHistory = true;
      // (0.6.942) Its tab at once, the conversation being kept: back under the view when it could not be.
      tabLine('library');
      updateControls();
      try {
        // Saved first, unless a generation runs and nothing new waits in it (saveBeforeLeaving, 0.6.82):
        // the server keeps saves for its end, and the Pellicule did not open during one.
        const held = dejaGardee() || (state.status?.toolJob && (!state.historyDirty || workIn(state.conversationId)));
        if (!(await moodix.assetsUI.flush()) || !(held || (await persistConversation()))) return;
        await switchView('library', () => {
          // (0.6.841, Léo le 05/12) The small window open over the Studio stays open over the Archives, where it was
          // (hostChat): it was folded on the way. From the Chat, there is none.
          if (!['studio', 'library'].includes(state.view)) delete document.body.dataset.chat;
          // (21/12) The face left: the word of the button Chat · Studio and the way back follow from it (faceLeft).
          if (state.view !== 'library') state.face = state.view;
          state.view = 'library';
          // (0.6.907) Whose image each take is: read again as its tiles are drawn (castOfTake).
          state.castRead?.clear();
          state.libraryProject = project ?? state.libraryProject ?? 'all';
          moodix.projectUI.render();
          // (0.6.620) Nothing is clicked in the Archives as one arrives (the take looked at in the Studio is no longer on
          // screen). (0.6.811, Léo le 05/12) Its picture follows all the same, under a grey veil: it was the microphone
          // alone, the take forgotten (chat/ailleurs.mjs, sayLook). A take opened here becomes the one looked at, as before.
          state.corner?.screen();
          // (The words of the small window, kept open, are those of this page.)
          sayInput();
          void moodix.libraryUI.show({ project, signal });
        });
      } catch (error) {
        notice(error.message);
      } finally {
        state.loadingHistory = false;
        if (state.view !== 'library') tabLine();
        updateControls();
      }
    });
  }
  /**
   * (0.6.945) The bobine open brought on screen for takes asked for it, when nothing is taken from the user (mayLead), or by
   * his click (`clic`): true once it is there, read; at once when the Studio shows it already.
   */
  async function toBobine(talkId, { clic = false } = {}) {
    if (state.view === 'studio' && state.studio.bobine().state().montage) return true;
    if (!clic && !mayLead(talkId)) return false;
    showBobine();
    for (let waited = 0; waited < 6000; waited += 50) {
      if (state.view === 'studio' && state.studio.bobine().state().montage) return true;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    return false;
  }
  /**
   * (0.6.148) The Bobine (ex-Montage), at the level of the project (public/montage.mjs, held by the Studio, which creates
   * its takes). (0.6.600) No page of its own any more: under the Studio, its bobine on the screen of the Studio.
   */
  function showBobine() {
    if (occupee()) return;
    state.studioAsked = null;
    moodix.studioUI.lookAtBobine();
    showStudio();
  }
  /**
   * La page dans le projet `project`, par une nouvelle conversation si elle est dans un autre. Faux quand le Studio travaille dans
   * un autre projet (dit, avec ce qu'il faut faire : `suite`), ou quand elle n'a pas pu y aller.
   */
  async function allerAuProjet(project, suite) {
    const held = moodix.studioUI.heldProject();
    if (held && held !== project) return void notice('Une création est en cours dans un autre projet : ' + suite);
    if ((state.projectId || 'inbox') !== project) await newConversation(project);
    return (state.projectId || 'inbox') === project;
  }
  /**
   * (0.6.154) A bobine of the Archives opened again in the Bobine (the Studio since 0.6.600), in its project: a new
   * conversation there first when the page is in another one, as the fil does when another project is chosen.
   */
  async function openBobine(project, id) {
    if (occupee()) return;
    // (0.6.160) A work holds the Studio in another project (0.6.81), and the Bobine with it: this bobine
    // was asked there, and « Bobine illisible : Cette bobine n’existe plus. » was said of one that exists.
    if (!(await allerAuProjet(project, 'cette bobine s’ouvrira après elle, d’un nouveau clic.'))) return;
    moodix.studioUI.bobine().wanted(id);
    showBobine();
  }
  /**
   * (0.6.623) « Mettre dans une bobine », in the bar of the choice of the Archives: the takes chosen (of one project) at
   * the end of the bobine of the Studio in their project, the Studio shown on it; a new conversation there first when the
   * page is in another project, as a bobine of the Archives opens (openBobine).
   */
  async function bobineFromArchives(records) {
    const project = records[0]?.projectId || 'inbox';
    if (!records.length || occupee()) return;
    if (!(await allerAuProjet(project, 'attendez sa fin.'))) return;
    moodix.studioUI.bobine().bring(records);
    showBobine();
  }
  function tabLine(kind = state.view || 'chat') {
    const left = kind === 'library' ? faceLeft() : null;
    for (const [view, id] of Object.entries(TABS)) {
      $(id)?.setAttribute('aria-current', view === kind ? 'page' : 'false');
      if (view !== 'library') $(id)?.setAttribute('data-left', String(view === left));
    }
    $('library-open')?.setAttribute('title', !left ? 'Archives' : left === 'studio' ? 'Revenir au Studio' : 'Revenir au Chat');
  }
  /** The face of the conversation: the one on screen; in the Archives, the one left for them (`state.face`, showLibrary). */
  function faceLeft() {
    return (state.view === 'library' ? state.face : state.view) === 'studio' ? 'studio' : 'chat';
  }
  /** From the Archives, back to the face left for them, on the open tab. */
  function backFromLibrary() {
    if (state.view !== 'library') return;
    if (faceLeft() === 'studio') goTo('studio', showStudio);
    else goTo('chat', showChat);
  }
  /**
   * A tab pressed in the Archives opens in the face left for them. The Studio: straight from the Archives, never through
   * the Chat (`behind`: the conversation changes, the page stays in the Archives until the Studio comes).
   */
  async function openInFace(id, project) {
    if (state.view !== 'library' || faceLeft() !== 'studio')
      return id ? loadConversation(id) : state.view === 'library' ? goHome(project) : newConversation(project);
    await (id ? loadConversation(id, { behind: true }) : newConversation(project, { behind: true }));
    if (state.view === 'library' && (state.conversationId ?? null) === (id ?? null)) await revealStudio();
  }
  /**
   * From one view to another (Chat, Studio, Pellicule), one transition, the same in both directions
   * (16/11): the view that leaves fades (opacity 1 → 0, 120 ms), then the one that comes appears
   * (opacity 0 → 1 and 6 px upwards, 200 ms): never two views together, no zoom, nothing opaque on
   * them; the light, the grain and the top bar do not move, the line under the tab glides to the new
   * one. With reduced motion, or a page out of sight, the view changes at once. Resolves once the page shows
   * the change.
   */
  function switchView(kind, apply) {
    // (0.6.148) Leaving the Bobine (the Studio since 0.6.600): nothing goes on playing there, what is not kept yet is.
    if (kind !== 'studio' && state.view === 'studio') void state.studio?.bobine?.().leave();
    // Asked while another moves: that one is shown at once.
    state.viewSwitch?.();
    const root = document.documentElement,
      moves =
        state.view !== kind &&
        document.visibilityState === 'visible' &&
        !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    tabLine(kind);
    if (!moves) {
      apply();
      tabLine();
      return Promise.resolve();
    }
    let stage = 'out',
      timer = 0,
      shown,
      ended;
    const visible = new Promise(resolve => (shown = resolve)),
      moving = new Promise(resolve => (ended = resolve));
    const finish = () => {
      if (stage === 'done') return;
      clearTimeout(timer);
      if (stage === 'out') {
        apply();
        tabLine();
        shown();
      }
      stage = 'done';
      delete root.dataset.viewMove;
      if (state.viewSwitch === finish) state.viewSwitch = null;
      ended();
    };
    root.dataset.viewMove = 'out';
    timer = setTimeout(() => {
      stage = 'in';
      apply();
      tabLine();
      root.dataset.viewMove = 'in';
      shown();
      timer = setTimeout(finish, VIEW_IN);
    }, VIEW_OUT);
    state.viewSwitch = finish;
    // What can wait (the gallery, the Studio drawn again) waits for the end of the move.
    state.moving = moving;
    void moving.then(() => {
      if (state.moving === moving) state.moving = null;
    });
    return visible;
  }
  /** Once the page has stopped moving (see switchView), at once when it does not move. */
  function afterMove() {
    return state.moving ?? Promise.resolve();
  }
  /**
   * The Studio of the open conversation: its creation tools, beside its chat. Switching between
   * the two changes nothing of the conversation, so it is allowed even while an answer is written.
   * Resolves once it is on screen.
   */
  function revealStudio() {
    const coming = state.view !== 'studio';
    return switchView('studio', () => {
      state.view = 'studio';
      moodix.projectUI.render();
      updateControls();
      // (0.6.841) The words of the small window, kept open from the Archives, are those of the Studio.
      if (coming) sayInput();
      if (!coming) return;
      // (0.6.600) The bobine under the Studio, its desk drawn in the page.
      $('bobine-body').replaceChildren(moodix.studioUI.bobine().desk());
      void moodix.studioUI.open().catch(error => notice(error.message));
    });
  }
  function showStudio() {
    if (occupee()) return;
    state.studioAsked = null;
    requestSettingsClose(() => revealStudio());
  }
  /**
   * (0.6.601) « Studio » clicked before the Studio is read ahead (the home is usable before it, desktop/dist/scene.js):
   * it opens whole once read (six seconds at most, firstScreens), unless another place was chosen meanwhile.
   */
  function clickStudio() {
    if (state.screensRead) return showStudio();
    const asked = (state.studioAsked = {});
    void screensDone.then(() => state.studioAsked === asked && showStudio());
  }
  /** The chat of the open conversation (or of a new one). */
  function showChat() {
    if (occupee()) return;
    state.studioAsked = null;
    requestSettingsClose(() => {
      void switchView('chat', () => {
        state.view = 'chat';
        delete document.body.dataset.chat;
        moodix.projectUI.render();
        updateControls();
        // Back on its last lines at once: the chat grows back from the last answer, not from its top.
        state.stickToBottom = true;
        scrollToBottom();
        $('prompt').focus();
      });
    });
  }
  /**
   * (0.6.942) A place of the bar pressed: opened at once, or at the end of what holds the page for an instant (the
   * conversation kept as the Archives open, a message leaving, a project being saved), the last one pressed. The light
   * background goes under its tab at once. « Archives » then « Chat » within a tenth of a second stayed in the Archives.
   */
  function goTo(kind, open) {
    state.placeAsked = null;
    if (!moodix.projectUI.held()) return open();
    state.placeAsked = { kind, open };
    tabLine(kind);
  }
  /** The place pressed meanwhile, once nothing holds the page (updateControls) and what held it is done. */
  function goAsked() {
    const asked = state.placeAsked;
    if (moodix.projectUI.held()) return;
    state.placeAsked = null;
    queueMicrotask(() => {
      tabLine();
      goTo(asked.kind, asked.open);
    });
  }
  $('studio-open').onclick = () => goTo('studio', clickStudio);
  // (Léo, 22/12) L'onglet « Archives » ouvre tout, sans aucun filtre, à chaque fois.
  $('library-open').onclick = () => (state.view === 'library' ? backFromLibrary() : goTo('library', () => showLibrary({ project: 'all' })));
  /**
   * The logo, from any view (16/11): the accueil, a new conversation in the project in hand (the one
   * the Pellicule shows, when it shows one), or in `chosen` (« + Nouvelle conversation » of the
   * Pellicule).
   */
  function goHome(chosen = null) {
    // (Not while Moodix AI sets the Studio on screen, 2 to 3 s: its places wait for it, 0.6.81.)
    if (occupee() || state.studio?.settingUp?.()) return;
    requestSettingsClose(async () => {
      const project =
        typeof chosen === 'string'
          ? chosen
          : state.view === 'library' && state.libraryProject && state.libraryProject !== 'all'
            ? state.libraryProject
            : state.projectId || 'inbox';
      await switchView('chat', () => {
        state.view = 'chat';
        delete document.body.dataset.chat;
        moodix.projectUI.render();
        updateControls();
      });
      await newConversation(project);
    });
  }
  $('chat-open').onclick = () => goTo('chat', showChat);
  return {
    showLibrary, toBobine, showBobine, openBobine, bobineFromArchives, tabLine, backFromLibrary, openInFace, afterMove,
    revealStudio, showStudio, showChat, goTo, goAsked, goHome,
  };
}
