/**
 * The window of the queue of the Studio (0.6.478, variante A of claude_design/maquette-file-bas-droite): what waits,
 * in its order (`queue`, from studio.mjs: per conversation, a line per request and its cross; paused, why, and at its
 * foot « Reprendre · 3 » and « Vider la file »; those that failed, in red). A small window of glass at the left of the
 * ball of Moodix AI. The dash folds it into a pill, which the browser keeps; in the Paramètres it is that pill, in the
 * foot of their window (`place`); in its Studio, as its pill (0.6.600); in a Chat of 1168 px, where it covered the end
 * of the input, its pill rises over it (`raise`). A queue paused keeps the window until « Reprendre » or « Vider la
 * file ».
 *
 * (21/12, décision 14) It was the miniature of the chat too (0.6.81): the take of a work of another conversation above
 * the list. That half is gone: what Moodix AI does in another conversation, its tab says (its ring, its square).
 */
export const FOLDED_KEY = 'moodix.miniature';

export function setupMiniature({
  node,
  icon = () => null,
  mark = () => null,
  // (0.6.478) The gestures of the list of the queue (each told the id it is about, then its conversation): a line
  // taken out, « Reprendre », « Vider la file », a request that failed given back to the Studio, the name of a
  // conversation (back to its Studio), « Libérer le GPU ».
  onRemove = () => {},
  onResume = () => {},
  onClear = () => {},
  onTakeBack = () => {},
  onOpenQueue = () => {},
  onRecover = () => {},
  storage = globalThis.localStorage,
} = {}) {
  const root = node('aside', 'work-mini'),
    fold = node('button', 'work-mini-fold'),
    // (0.6.478) What waits in the queue of the Studio.
    list = node('div', 'work-mini-file');
  root.hidden = true;
  list.hidden = true;
  root.setAttribute('aria-label', 'File du Studio');
  fold.type = 'button';
  // The chevron folds it (turned over once folded: it opens it again).
  const chevron = icon('chevron');
  if (chevron) fold.append(chevron);
  root.append(list, fold);

  // Somewhere to be put back when the Paramètres close (`place`).
  let corner = null;
  let folded = false;
  try {
    folded = storage?.getItem?.(FOLDED_KEY) === 'pill';
  } catch {
    // Without the browser's storage: the window.
  }
  // (0.6.200) Put as its pill whatever the user keeps (`place`: on the page of the Bobine, open in its corner, it
  // covered the end of the timeline), and whether its chevron opened it there: for that page only, the choice
  // kept for the other pages left as it was.
  let pillHere = false,
    openedHere = false;
  // (0.6.478) The queue (`queue`): its parts, and the key of the list last drawn (drawn again only when it changes:
  // its scroll, the line under the pointer and the focus stay). `home`: the conversation whose Chat or Studio is on
  // screen (its name is not said there); `raised`: how high over the input of the chat its pill goes. Opened there
  // alone (`localMode`), nothing kept.
  let parts = [],
    listKey = '',
    home = null,
    raised = 0,
    localMode = '';
  const foldedNow = () => (pillHere ? !openedHere : folded);

  function paint() {
    root.classList.toggle('is-folded', foldedNow());
    list.hidden = !parts.length;
    root.classList.toggle('has-queue', parts.length > 0);
    root.classList.toggle('is-raised', raised > 0);
    if (raised) root.style?.setProperty?.('--work-mini-raise', `${raised}px`);
    drawList();
    const folding = foldedNow() ? 'Agrandir la miniature' : 'Réduire la miniature';
    fold.setAttribute('aria-label', folding);
    fold.setAttribute('aria-pressed', String(foldedNow()));
    fold.title = foldedNow() ? 'Agrandir' : 'Réduire';
  }
  /**
   * (0.6.478) The list of the queue, drawn again only when what it says changes: its scroll and the line under the
   * pointer stay; the focus stays on its control, or goes to the next one when its line went (its cross pressed from
   * the keyboard).
   */
  function drawList() {
    const key = JSON.stringify([parts, home]);
    if (key === listKey) return;
    listKey = key;
    const spots = () => [...(list.querySelectorAll?.('[data-spot]') ?? [])],
      focused = root.ownerDocument?.activeElement,
      at = list.contains?.(focused) ? spots().indexOf(focused) : -1,
      was = at >= 0 ? focused.dataset.spot : '',
      lists = () => [...(list.querySelectorAll?.('[data-rows]') ?? [])],
      scrolled = new Map(lists().map(rows => [rows.dataset.rows, rows.scrollTop])),
      // (Where the window has no more room, the list scrolls as one: moodix.css.)
      top = list.scrollTop;
    list.replaceChildren?.(...parts.map(drawPart));
    for (const rows of lists()) rows.scrollTop = scrolled.get(rows.dataset.rows) ?? 0;
    if (top) list.scrollTop = top;
    if (at < 0) return;
    const again = spots();
    (again.find(spot => spot.dataset.spot === was) ?? again[Math.min(at, again.length - 1)] ?? fold).focus?.();
  }
  /** The queue of one conversation: its name, why it is paused, its lines, the queue full, its foot. */
  function drawPart(part) {
    const box = node('section', 'work-mini-queue'),
      // The page shows its Chat or its Studio: its name is said there already.
      named = part.conversation !== home;
    box.setAttribute('aria-label', `File du Studio : « ${part.title} »`);
    if (named) {
      const name = node('button', 'work-mini-queue-back'),
        sign = node('span', 'work-mini-mark'),
        drawn = mark?.();
      name.type = 'button';
      if (drawn) sign.append(drawn);
      sign.setAttribute('aria-hidden', 'true');
      name.append(sign, node('span', 'work-mini-queue-name', part.title));
      name.setAttribute('aria-label', `Revenir au Studio de « ${part.title} »`);
      name.dataset.spot = `back:${part.conversation}`;
      name.onclick = () => onOpenQueue(part.conversation);
      box.append(name);
    }
    if (part.why) box.append(node('p', 'work-mini-queue-why' + (part.card ? ' is-card' : ''), part.why));
    for (const group of part.groups) {
      if (group.word) {
        const head = node('div', `work-mini-queue-head is-${group.state}`),
          title = node('span', 'work-mini-queue-title');
        title.append(node('b', '', group.word), node('span', 'work-mini-queue-count', ` · ${group.rows.length}`));
        head.append(title);
        box.append(head);
      }
      const rows = node('ol', `work-mini-rows is-${group.state}`);
      rows.dataset.rows = `${part.conversation}|${group.state}`;
      rows.append(...group.rows.map(item => drawRow(item, group.state === 'failed', part.conversation)));
      box.append(rows);
    }
    if (part.note) box.append(node('p', 'work-mini-queue-note', part.note));
    if (part.held) box.append(node('p', 'work-mini-held', part.held));
    if (part.foot) box.append(drawFoot(part));
    return box;
  }
  /** A line: its kind, the start of its prompt, its model and its format, its tries; one that failed, why. */
  function drawRow(item, failed, conversation) {
    const line = node('li', 'work-mini-row' + (failed ? ' is-failed' : '')),
      words = node(failed ? 'button' : 'span', 'work-mini-row-words'),
      what = node('span', 'work-mini-row-what'),
      cross = node('button', 'work-mini-row-del'),
      gone = failed ? 'Retirer cette demande' : 'Retirer de la file',
      [drawn, shut] = [icon(item.icon), icon('close')];
    line.dataset.media = item.kind;
    if (drawn) line.append(drawn);
    if (failed) what.append(node('span', 'work-mini-row-why', `Échec · ${item.reason}`));
    else what.append(node('span', 'work-mini-row-model', item.what));
    if (!failed && item.tries > 1) what.append(node('span', 'work-mini-row-tries', `× ${item.tries}`));
    words.append(node('span', 'work-mini-row-text', item.prompt), what);
    // Its kind and its whole prompt in its bubble, at the left of the window (help-tips.mjs): above it, it hid the
    // line before. Not the bubble of its cross: at its left, it would hide its own line.
    words.title = item.tip;
    words.dataset.tipSide = 'left';
    if (failed) {
      words.type = 'button';
      words.setAttribute(
        'aria-label',
        `Échec · ${item.reason} · ${item.prompt} · un clic remet ses réglages dans le Studio`,
      );
      words.dataset.spot = `pick:${item.id}`;
      words.onclick = () => onTakeBack(item.id, conversation);
    }
    cross.type = 'button';
    if (shut) cross.append(shut);
    cross.title = gone;
    cross.setAttribute('aria-label', gone);
    cross.dataset.spot = `del:${item.id}`;
    cross.onclick = () => onRemove(item.id, conversation);
    line.append(words, cross);
    return line;
  }
  /**
   * Its foot, paused: « Reprendre · 3 » (greyed with why, which it says above it and in its bubble; « Libérer le
   * GPU » while the card is held), and « Vider la file ».
   */
  function drawFoot(part) {
    const { foot } = part,
      box = node('div', 'work-mini-foot'),
      go = node('button', 'work-mini-resume'),
      clear = node('button', 'work-mini-clear', 'Vider la file'),
      drawn = icon(foot.icon);
    go.type = clear.type = 'button';
    if (drawn) go.append(drawn);
    go.append(node('span', '', foot.label));
    go.title = foot.tip;
    go.dataset.tipSide = 'left';
    go.dataset.spot = `go:${part.conversation}`;
    if (foot.held) go.setAttribute('aria-disabled', 'true');
    go.onclick = () => {
      if (foot.held) return;
      if (foot.recover) onRecover(part.conversation);
      else onResume(part.conversation);
    };
    clear.title = foot.clear;
    clear.dataset.spot = `clear:${part.conversation}`;
    clear.onclick = () => onClear(part.conversation);
    box.append(go, clear);
    return box;
  }
  fold.onclick = () => {
    // (0.6.200) Where it comes as its pill: opened, or folded again, there alone; nothing kept.
    if (pillHere) {
      openedHere = !openedHere;
      return paint();
    }
    folded = !folded;
    try {
      storage?.setItem?.(FOLDED_KEY, folded ? 'pill' : 'card');
    } catch {
      // Kept for this page only.
    }
    paint();
  };
  // (0.6.600) Its pill opened by its chevron in the Studio or over the input of the Chat: a click beside it, or Échap,
  // folds it.
  const page = root.ownerDocument;
  const foldBack = () => {
    if (!pillHere || !openedHere) return;
    openedHere = false;
    paint();
  };
  page?.addEventListener?.('pointerdown', event => root.contains(event.target) || foldBack(), true);
  page?.addEventListener?.('keydown', event => event.key === 'Escape' && foldBack());
  // (0.6.478) Its height, for a page that scrolls under it: the last row of the Archives comes out from under it,
  // however long its list (moodix.css).
  if (typeof ResizeObserver === 'function')
    new ResizeObserver(() =>
      page?.documentElement?.style?.setProperty?.('--work-mini-height', `${root.offsetHeight || 0}px`),
    ).observe(root);

  /**
   * Where it shows: `null` hidden, 'corner' at the left of the ball, or an element (the foot of the Paramètres) where
   * it goes as the pill. (0.6.200) `pill`: as its pill whatever the user keeps (the page of the Bobine), until its
   * chevron opens it there. (0.6.478) `home`: the conversation whose Chat or Studio is on screen; `raise`: its pill
   * over the input of the chat, so high from the foot of the page. It shows while it has a queue.
   */
  function place(where, { pill = false, home: shownHome = null, raise = 0 } = {}) {
    // (0.6.600) The pill over the input of the Chat is not that of the Studio: opened in one, folded in the other.
    const raisedPill = where === 'corner' && raise > 0,
      local = pill ? (raisedPill ? 'pill-raised' : 'pill') : '';
    if (local !== localMode) {
      localMode = local;
      openedHere = false;
    }
    pillHere = pill;
    home = shownHome;
    raised = where === 'corner' && raise > 0 ? raise : 0;
    const visible = Boolean(where) && parts.length > 0;
    root.hidden = !visible;
    if (!visible) return sayPlace();
    const inFoot = where !== 'corner';
    root.classList.toggle('is-foot', inFoot);
    if (inFoot && root.parentNode !== where) {
      corner ??= root.parentNode;
      where.prepend?.(root);
    } else if (!inFoot && corner && root.parentNode !== corner) corner.append(root);
    paint();
    sayPlace();
  }
  /**
   * (0.6.900) Where it stands, said on the body of the page for what scrolls under it (moodix.css): « corner » at the
   * bottom right, « raised » as its pill over the input of the chat; nothing while it is hidden or in the foot of the
   * Paramètres. The sheets read it there by `body:has(> .work-mini…)`: whatever was shown or hidden beside it (a
   * bubble of help) then had the style of the whole page computed again.
   */
  function sayPlace() {
    const body = page?.body;
    if (!body?.dataset) return;
    const here = !root.hidden && root.parentNode === body,
      said = [here && !root.classList.contains('is-foot') ? 'corner' : '', here && root.classList.contains('is-raised') ? 'raised' : ''].filter(Boolean).join(' ');
    if (said) body.dataset.workMini = said;
    else delete body.dataset.workMini;
  }
  /**
   * (0.6.478) What waits in the queue of the Studio (studio.mjs, queueView): per conversation, { conversation, title,
   * groups: [{ word, state, rows }], why, card, stopped, note, held, foot }; [] when nothing waits. Drawn at the next
   * `place`, which says where.
   */
  function queue(given = []) {
    parts = Array.isArray(given) ? given : [];
  }
  return {
    element: root,
    place,
    queue,
    /** Whether it shows as its pill (0.6.200: on the page that puts it so, whatever the user keeps). */
    get folded() {
      return foldedNow();
    },
  };
}
