/**
 * Le Studio redessiné sans rien perdre : le clavier où il était, les listes où elles défilaient.
 */
import { INPUTS, PROMPT_TEXT, SCROLLED } from '../mots.mjs';

export function dessiner(studio) {
  const {
    etat, $, node, nameOf, gpuBlocked, mark, away, answering, elseHeld, pageHeld, conversation, draftKey, message,
    lightUp, scrollAgain, moreBelow,
  } = studio;
  let sketched = false; // the blocks were drawn empty while the tools were read: what comes fades in
  /**
   * A work of the page began or ended (0.6.86): the Studio is drawn again when what greys « Générer »
   * changes. Drawn last while its own creation, or a turn of Moodix, still counted as a work of this
   * conversation, it said « Moodix répond » and kept « Générer » greyed until it was drawn again.
   */
  function busyChanged() {
    // (0.6.175) The Bobine greys « Créer » by the same works: it is told too, wherever the Studio is.
    studio.montage.busyChanged();
    if (away() || !etat.info || !$('studio-body')) return;
    // (22/12) Il n'est pas à l'écran : il se dessine à son ouverture (open), pas deux fois par conversation ouverte.
    if ($('atelier')?.hidden) return;
    const free = !etat.working && !(gpuBlocked() && !etat.working) && !answering() && !etat.checking,
      elsewhereNow = free ? elseHeld() : '',
      now = elsewhereNow + '|' + (free && !etat.ai && !elsewhereNow ? pageHeld() : '');
    if (now !== etat.busyDrawn) render();
  }
  /**
   * The Studio drawn again while the prompt may be in the hand (a download begins or ends): its caret and its
   * selection stay. render gives the focus back to the controls of the keys alone, never to a field.
   */
  function redraw() {
    const field = document.querySelector?.('#studio-prompt'),
      held = field && field === document.activeElement ? [field.selectionStart, field.selectionEnd] : null;
    render();
    if (!held) return;
    const again = document.querySelector?.('#studio-prompt');
    again?.focus?.({ preventScroll: true });
    again?.setSelectionRange?.(...held);
  }
  const REFOCUSED = [
    'studio-tries',
    'camera-block-open',
    'camera-block-switch',
    'studio-duration',
    'studio-go',
    'studio-stop',
  ];
  function focusKey(element) {
    if (!element?.matches?.(':focus-visible') || ['TEXTAREA', 'INPUT', 'SELECT'].includes(element.tagName)) return null;
    const names = String(element.className ?? '').split(' '),
      action = names.find(name => name.startsWith('output-action-'));
    // (0.6.600) In the bar under the screen.
    if (action) return '.studio-bar-acts .' + action;
    const known = REFOCUSED.find(name => names.includes(name));
    return known ? '.' + known : null;
  }
  /**
   * (0.6.466) A field of the Studio being written in, found again once drawn again: by its id, else by what Moodix AI
   * names it (`data-ai`), with its caret and how far it was scrolled.
   */
  function fieldOf(element) {
    if (!['TEXTAREA', 'INPUT'].includes(element?.tagName)) return null;
    const key = element.id ? '#' + element.id : element.dataset?.ai ? `[data-ai="${element.dataset.ai}"]` : '';
    if (!key) return null;
    let start = null,
      end = null;
    try {
      [start, end] = [element.selectionStart, element.selectionEnd];
    } catch {
      // A field of numbers has no caret to give back.
    }
    return { key, start, end, top: element.scrollTop ?? 0 };
  }
  function writeAgain(desk, { key, start, end, top }) {
    const field = desk.querySelector?.(key);
    if (!field || field.disabled) return;
    field.focus?.({ preventScroll: true });
    try {
      if (start !== null && end !== null) field.setSelectionRange?.(start, end);
    } catch {
      // (Idem.)
    }
    if (top) field.scrollTop = top;
  }
  function render() {
    etat.aimed = [];
    studio.kinds();
    // (La bobine a sa hauteur pour une vidéo, ou un de ses plans, et une autre pour le reste.)
    etat.edges?.pour(etat.mode === 'video' || Boolean(etat.bound));
    const body = $('studio-body');
    if (!body) return;
    // The drafts are named after their conversation: at the first drawing, and when a new one gets
    // its identifier (its first take) while they are on the page.
    if (etat.draftsKey === null || (etat.draftsKey.startsWith('new|') && conversation())) etat.draftsKey = draftKey();
    body.dataset.mode = etat.mode;
    studio.triesFollowPage();
    const focused = globalThis.document?.activeElement,
      focusAgain = (body.contains?.(focused) && focusKey(focused)) || null,
      focusElse = etat.refocusTo,
      // (0.6.466) The field being written in (the prompt of the next request while a take of the Studio is made, its
      // seed, a setting): the same one drawn again keeps the focus and the caret. A request of the queue that went or
      // ended took them away, and the next keys went nowhere.
      writing = body.contains?.(focused) ? fieldOf(focused) : null,
      onTable = etat.table?.element.contains?.(focused) ? focused : null;
    etat.refocusTo = null;
    // The stage leaves with the form it is in, and nothing follows its size any longer: still
    // watched, it was reported once more as it went, with no mode left to read a format from.
    etat.watching?.disconnect();
    etat.watching = null;
    // Held by a work of another conversation than the one shown (0.6.81): said so, nothing of that
    // conversation drawn here (its take in progress is in the miniature).
    if (away()) {
      if (etat.flux) {
        etat.flux.arreter();
        etat.flux = null;
      }
      body.replaceChildren(awayPanel());
      return;
    }
    if (!etat.info) {
      if (etat.unreadable) body.replaceChildren(message('Studio indisponible : ' + etat.unreadable));
      else {
        sketched = true;
        body.replaceChildren(studio.skeleton());
      }
      return studio.keepKinds(body);
    }
    // (0.6.102) Where the blocks that scroll in themselves were: drawn again, they stay there (a LoRA switched, a case
    // filled sent them back to their top).
    etat.tops = SCROLLED.map(selector => document.querySelector?.(selector)?.scrollTop ?? 0);
    const desk = studio.form();
    studio.noterLeModele();
    if (sketched) desk.classList.add('is-arriving');
    sketched = false;
    body.replaceChildren(desk);
    studio.keepKinds(body);
    lightUp();
    // (0.6.600) A field of the window of the Réglages set by Moodix AI: its icon wears the light while the window is
    // shut.
    const settingsPick = desk.querySelector?.('.studio-settings-pick'),
      settingsPane = desk.querySelector?.('.studio-settings-window');
    settingsPick?.classList?.toggle?.('is-lit', Boolean(settingsPane?.querySelector?.('[data-ai-lit]')));
    studio.sayScreen();
    studio.montage.comingChanged?.();
    if (etat.bound) studio.syncSoon();
    // (0.6.260) The focus back on the same control drawn again (focusKey), else where it was said to go.
    const regained =
      (focusAgain && desk.querySelector?.(focusAgain)) ||
      (focusElse && [...(desk.querySelectorAll?.(focusElse) ?? [])].filter(element => !element.disabled && element.checkVisibility?.() !== false).at(-1));
    regained?.focus?.({ preventScroll: true });
    if (!regained && writing) writeAgain(desk, writing);
    // (The plateau is the same one, moved with the drawing: what had the focus on it takes it back.)
    if (etat.table && etat.tableFocus) etat.table.element.viser?.();
    else if (etat.table && onTable?.isConnected) onTable.focus({ preventScroll: true });
    etat.tableFocus = false;
    // (0.6.540) What Moodix AI understood, its words whole in its bubble when they are cut, as long as it is shown.
    if (etat.explaining && etat.explaining.element.isConnected !== false) etat.explaining.measure();
    SCROLLED.forEach(scrollAgain);
    moreBelow(document.querySelector?.(INPUTS));
    moreBelow(document.querySelector?.(PROMPT_TEXT), 'prompt');
    if (etat.working) studio.progress();
    // Nothing made any more: the Flux leaves with its frame.
    else if (etat.flux) {
      etat.flux.arreter();
      etat.flux = null;
    }
  }
  /**
   * The Studio held by a work of another conversation (0.6.81), in place of its blocks: what holds it,
   * and the way back ((21/12) its tab). It is this conversation's again at the end of that work.
   */
  function awayPanel() {
    const panel = node('div', 'studio-away'),
      sign = mark?.(),
      // (Non-breaking spaces inside the guillemets: a line never begins with « » ».)
      name = `« ${nameOf(etat.heldIn?.conversation) || 'une autre conversation'} »`;
    panel.setAttribute('role', 'status');
    if (sign) {
      sign.classList?.add('studio-away-mark');
      panel.append(sign);
    }
    panel.append(
      node('p', 'studio-away-kicker', 'Studio occupé'),
      node(
        'p',
        'studio-away-text',
        etat.working
          ? `La génération de ${name} occupe le Studio jusqu’à sa fin.`
          : etat.checking
            ? `L’image d’un personnage attend votre avis dans le Studio de ${name}.`
            : `Une proposition de Moodix AI attend votre accord dans le Studio de ${name}.`,
      ),
      // (21/12) Plus de miniature : l'onglet de la conversation y ramène.
      node('p', 'studio-away-hint', `L’onglet de ${name} vous y ramène.`),
    );
    return panel;
  }
  return { busyChanged, redraw, render };
}
