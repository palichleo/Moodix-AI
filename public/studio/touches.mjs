/**
 * Les touches du Studio, et ce qui ferme une fenêtre ouverte : un appui à côté, Échap.
 */
import { closePopup, openPopup } from '../glass-menu.mjs';
import { promptless, REGLAGES, SCROLLED } from './mots.mjs';

export function touches(studio) {
  const {
    etat, $, locked, away, pressGo, enrich, unlight, release, scrollAgain, refilming, leaveRefilm, closeCamera,
  } = studio;
  // Ctrl + Entrée (⌘ on a Mac) generates from anywhere in the Studio, not only from the prompt.
  // (0.6.466) A take of the Studio being made: its keys too (« Générer ensuite », the wand said paused).
  const shortcut = event => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || locked() || etat.enriching || etat.aiWorking) return;
    // Held by a work of another conversation (« Studio occupé », 0.6.87): nothing of that one is on
    // screen, its keys answer nothing (Ctrl + Entrée started the video waiting there, or said « OK »).
    if (away()) return;
    // The message box of the chat has its own keys: these are the Studio's.
    if (event.target?.id === 'prompt') return;
    if (event.key === 'Enter') {
      event.preventDefault();
      // (0.6.253) « Générer » greyed: its keys say why and light what lacks, as a press on it does.
      void pressGo();
    } else if (String(event.key).toLowerCase() === 'e' && !event.shiftKey && !promptless(etat.mode) && etat.info?.enabled) {
      // « Enrichir le prompt » (axolithe-design.md 17): Ctrl+E, ⌘+E on a Mac.
      event.preventDefault();
      void enrich();
    }
  };
  const view = $('studio-view');
  if (view) {
    view.onkeydown = shortcut;
    // While Axolithe sets the Studio it is locked (inert, lockStudio): nothing of the user reaches it (16/11).
    // (0.6.539) Then a field the user changes loses its light at once, the others keep theirs (what is changed
    // otherwise, as it is drawn again: lightUp); the proposal stays, theirs.
    const touched = event => {
      if (etat.aiWorking) return;
      if (event.isTrusted !== false) unlight(event);
      if (event.type === 'input' && !etat.proposal) release();
    };
    for (const type of ['input', 'change', 'drop']) view.addEventListener?.(type, touched, true);
  }
  // With the focus on no field (after a click beside them) the key goes to the page itself: it
  // is taken there too, while the Studio is the view on screen and no window is open over it.
  document.addEventListener?.('keydown', event => {
    if (event.target !== document.body || $('studio-view')?.offsetParent == null) return;
    if (!document.querySelector('dialog[open]')) shortcut(event);
  });
  /**
   * The window of the settings of the model.
   */
  function showMore(pane, more) {
    // Contre son icône, par-dessus l'écran ; au-delà de la place qu'il y a dessous, ses lignes défilent.
    const bottom = more?.getBoundingClientRect?.().bottom,
      tall = globalThis.innerHeight;
    if (bottom > 0 && tall > 0) pane.style.maxHeight = Math.max(200, Math.round(tall - bottom - 20)) + 'px';
    openPopup(pane, more, { align: 'start' });
    // À droite de la colonne : jamais sur « Créer ».
    const edge = more?.closest?.('.studio-block')?.getBoundingClientRect?.().right;
    if (edge > 0) pane.style.left = Math.max(edge + 6, parseFloat(pane.style.left) || 0) + 'px';
    // (Montrée seulement maintenant : cachée, elle ne gardait pas sa place.)
    scrollAgain(REGLAGES, SCROLLED.indexOf(REGLAGES));
    // Opened by its pill, the focus goes into it (its first field): the pill drawn again had lost it.
    if (etat.moreFocus) pane.querySelector?.('input, select, textarea, button')?.focus?.();
    etat.moreFocus = false;
  }
  // It closes at a press outside the Réglages (their own controls leave it open: a format changed, it stays,
  // as its lines did under the pill), at Échap (the focus back on its pill), without drawing the Studio again.
  function closeMore({ refocus = false } = {}) {
    etat.advanced = false;
    const more = document.querySelector?.('#studio-view .studio-more-pill'),
      pane = document.querySelector?.('#studio-view .studio-more-window');
    if (pane) closePopup(pane);
    more?.classList?.remove?.('is-open');
    more?.setAttribute?.('aria-expanded', 'false');
    if (refocus) more?.focus?.();
  }
  document.addEventListener?.(
    'pointerdown',
    event => {
      if (etat.advanced && !event.target?.closest?.('.studio-settings-window, .studio-settings-pick')) closeMore();
    },
    true,
  );
  document.addEventListener?.(
    'keydown',
    event => {
      // (One Échap closes one thing: a list open in the window takes it first.)
      if (event.key !== 'Escape' || event.defaultPrevented || !etat.advanced || document.querySelector?.('dialog[open]')) return;
      if (event.target?.closest?.('[role="listbox"]')) return;
      event.preventDefault();
      closeMore({ refocus: true });
    },
    true,
  );
  // (0.6.204) The window of a piece closes the same way: a press beside it and its piece, Échap (the focus back on
  // its case) before anything else hears it. Without drawing the Studio again: a press on another control is
  // also its click, which a control replaced meanwhile would lose.
  function closeWindow({ refocus = false } = {}) {
    etat.pieceOpen = null;
    const piece = document.querySelector?.('#studio-view .studio-piece.is-open'),
      pick = piece?.querySelector?.('.studio-slot-pick'),
      pane = piece?.querySelector?.('.studio-piece-window');
    if (pane) closePopup(pane);
    piece?.classList?.remove?.('is-open');
    pick?.setAttribute?.('aria-expanded', 'false');
    if (refocus) pick?.focus?.();
  }
  document.addEventListener?.(
    'pointerdown',
    event => {
      if (etat.pieceOpen && !event.target?.closest?.('.studio-piece.is-open')) closeWindow();
    },
    true,
  );
  document.addEventListener?.(
    'keydown',
    event => {
      if (event.key !== 'Escape' || event.defaultPrevented || !etat.pieceOpen || document.querySelector?.('dialog[open]')) return;
      event.preventDefault();
      closeWindow({ refocus: true });
    },
    true,
  );
  // (22/12) Échap ferme le plateau : la caméra reste comme elle est réglée ; une prise à refaire est laissée.
  document.addEventListener?.(
    'keydown',
    event => {
      if (event.key !== 'Escape' || event.defaultPrevented || !etat.table || etat.pieceOpen || etat.advanced || document.querySelector?.('dialog[open]')) return;
      if (etat.table.element.contains?.(event.target) || event.target === document.body) {
        event.preventDefault();
        if (refilming()) leaveRefilm();
        else closeCamera();
      }
    },
    true,
  );
  return { showMore, closeMore, closeWindow };
}
