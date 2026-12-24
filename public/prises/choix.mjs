/** Le choix de plusieurs prises et la bande qui agit sur elles. */
import { deleteQuestion } from '../take-delete.mjs';
import { choiceBar, choiceChange, choicePressed, downloadTakes } from '../take-choice.mjs';
import { marked, saidMark } from '../take-tile.mjs';
import { mediaOf, outputOf } from './rangees.mjs';

export function setupChoix(a) {
  // (0.6.623) ------------------------------------------------------------- the choice of several takes
  // A take is chosen by a click on its number (« Choisir la prise 147 »), by Ctrl + clic on it, by Maj + clic (every
  // take between the last chosen and this one, in the order of the sheet), or by the box above the sheet (every take
  // shown). As soon as one is, the number of every take becomes a box, a simple click on a take chooses it or lets it
  // go instead of opening it, no fiche comes, and the bar at the foot of the page acts on those chosen; when none is
  // any more, the choice ends. Échap lets go of all and Ctrl + A chooses all, only while the sheet has the focus. A
  // bobine is not a take: it is never chosen. Those no longer shown (another filter) are let go. (0.6.624) A pile
  // folded stands for all its tries: chosen, they all are (« 3 prises choisies »).
  const chosen = new Set();
  // The takes of the tile chosen last (a pile folded: all its tries), where Maj + clic starts from.
  let anchor = null;
  const choosing = () => chosen.size > 0;
  // Les prises de la question ouverte (« Supprimer ces 3 prises ? ») : le choix changé, elle s'en va.
  let asked = [];
  /** The takes of a tile of the sheet: the tries of a pile folded, else its own. */
  const takesOf = item => item.members ?? [item.record];
  /** The keys of the takes shown, in the order of the sheet. */
  const shownKeys = () => a.model.flatMap(item => (item.record ? takesOf(item).map(a.keyOf) : []));
  /** The takes chosen, in the order of the sheet. */
  const chosenRecords = () =>
    a.model.flatMap(item => (item.record ? takesOf(item) : [])).filter(record => chosen.has(a.keyOf(record)));
  function setChosen(keys, on) {
    for (const key of keys) {
      if (on) chosen.add(key);
      else chosen.delete(key);
    }
    if (!chosen.size) anchor = null;
    sayChoice();
  }
  function toggle(kept) {
    const keys = kept.members ?? [kept.key],
      on = !keys.every(key => chosen.has(key));
    if (on) anchor = keys;
    setChosen(keys, on);
  }
  /** Maj + clic: every take from the last chosen to this one, in the order of the sheet (it alone without one). */
  function stretch(kept) {
    const keys = shownKeys(),
      mine = kept.members ?? [kept.key],
      ends = [...(anchor ?? []), ...mine].map(key => keys.indexOf(key)).filter(at => at >= 0);
    if (!anchor?.some(key => keys.includes(key)) || !mine.some(key => keys.includes(key))) return toggle(kept);
    anchor = mine;
    setChosen(keys.slice(Math.min(...ends), Math.max(...ends) + 1), true);
  }
  const chooseAll = () => setChosen(shownKeys(), true);
  const letGo = () => setChosen([...chosen], false);
  /** A tile chosen or not: its label in lilac, its tick, its lilac filet (prises/tuile.css, `.is-chosen`). */
  function paintChosen(kept) {
    if (!kept.number) return;
    const on = (kept.members ?? [kept.key]).every(key => chosen.has(key));
    if (kept.on === on) return;
    kept.on = on;
    kept.card.classList.toggle('is-chosen', on);
    kept.number.setAttribute('aria-pressed', String(on));
  }
  /** What the page shows of the choice: the boxes, the tiles chosen, the box above the sheet, the bar at the foot. */
  function sayChoice() {
    // Une prise laissée après la question partait quand même à la corbeille.
    if (asked.length && (asked.length !== chosen.size || !asked.every(key => chosen.has(key)))) {
      asked = [];
      choice.unask();
    }
    a.grid.classList.toggle('is-choosing', choosing());
    for (const kept of a.inPage.values()) paintChosen(kept);
    if (choosing()) a.hideFiche();
    const keys = shownKeys(),
      some = keys.reduce((count, key) => count + (chosen.has(key) ? 1 : 0), 0);
    allBox.setAttribute('aria-checked', some === 0 ? 'false' : some === keys.length ? 'true' : 'mixed');
    allBox.setAttribute('aria-disabled', String(!keys.length));
    paintBar();
  }
  /** Those no longer shown let go (another filter, a take gone): never acted on unseen. */
  function keepShown() {
    const shownNow = new Set(shownKeys());
    for (const key of [...chosen]) if (!shownNow.has(key)) chosen.delete(key);
    if (anchor && !anchor.some(key => shownNow.has(key))) anchor = null;
    sayChoice();
  }
  // The box above the sheet: every take shown chosen, or none if one is.
  const allBox = a.$('library-all');
  allBox.onclick = () => {
    if (allBox.getAttribute('aria-disabled') === 'true') return;
    if (choosing()) letGo();
    else chooseAll();
  };
  // Échap and Ctrl + A while the sheet has the focus (a take, or the sheet itself): never anywhere else.
  a.scroller()?.addEventListener?.('keydown', event => {
    if (event.key === 'Escape' && choosing()) {
      event.preventDefault?.();
      event.stopPropagation?.();
      letGo();
    } else if ((event.ctrlKey || event.metaKey) && !event.altKey && /^a$/i.test(event.key ?? '')) {
      event.preventDefault?.();
      chooseAll();
    }
  });

  // Échap depuis la bande (son × le dit : « Tout désélectionner (Échap) ») ou la case au-dessus de la feuille.
  for (const place of [a.$('library-bar'), allBox])
    place.addEventListener?.('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented || !choosing()) return;
      event.preventDefault?.();
      event.stopPropagation?.();
      letGo();
      allBox.focus?.();
    });

  // (0.6.623) ---------------------------------------------------------------- the bar of the choice
  // At the foot of the page, in its middle: « 4 prises choisies », its acts, a × that lets go of all; what cannot be
  // done is greyed, why under the pointer. (0.6.928) One piece with the Prises of the Studio (take-choice.mjs).
  const choice = choiceBar({
    node: a.node,
    icon: a.icon,
    notice: a.notice,
    element: a.$('library-bar'),
    letGo: () => letGo(),
    run: id => {
      const records = chosenRecords();
      if (id === 'download') return void downloadTakes(records, { api: a.api, node: a.node, notice: a.notice, outputOf });
      if (id === 'bobine') return void a.toBobine?.(records);
      if (id === 'remove') return askRemove();
      void markAll(id);
    },
  });
  // La boule de Moodix AI monte au-dessus de la bande tant qu'elle est là : la page le dit sur son corps, et la boule le
  // lit (chat/petit.mjs). Les Archives quittées, la bande n'est plus à l'écran : la boule redescend.
  let banded = false;
  function sayBand() {
    const body = globalThis.document?.body;
    if (!body?.dataset) return;
    if (banded && body.dataset.view === 'library') body.dataset.bande = 'open';
    else delete body.dataset.bande;
  }
  if (globalThis.MutationObserver && globalThis.document?.body)
    new MutationObserver(sayBand).observe(globalThis.document.body, { attributes: true, attributeFilter: ['data-view'] });
  function paintBar() {
    const records = chosenRecords();
    banded = records.length > 0;
    sayBand();
    if (!records.length) return choice.paint(0);
    const places = new Set(records.map(record => record.projectId || 'inbox'));
    choice.paint(records.length, {
      why: {
        download: records.some(record => outputOf(record).originalUrl) ? '' : 'Ces prises n’ont pas leur fichier ici.',
        bobine: !a.toBobine
          ? 'Les bobines ne sont pas disponibles ici.'
          : places.size > 1
            ? 'Choisissez des prises d’un seul projet.'
            : records.every(record => mediaOf(record) === 'object')
              ? 'Un objet 3D ne va pas sur une bobine.'
              : '',
        remove: a.busy() || '',
      },
      pressed: choicePressed(records.map(outputOf)),
    });
  }
  /**
   * « Favoris », (0.6.928) « J'aime » and « Je n'aime pas » on the takes chosen: set on all of them, or taken from all
   * of them when they all have it already (choiceChange); kept with each take as the marks of a tile are. A refusal
   * is said, the sheet read again.
   */
  async function markAll(kind) {
    const records = chosenRecords(),
      change = choiceChange(records.map(outputOf), kind);
    // (0.6.841) Said to the other places that show these takes (the Prises of the Studio); drawn here once for all.
    a.own = true;
    for (const record of records) {
      marked(outputOf(record), change);
      saidMark(record, record.outputIndex ?? 0, change);
    }
    a.own = false;
    for (const kept of a.inPage.values()) a.paintMarks(kept);
    // (0.6.624) A pile shows its favorite, else its newest; (0.6.625) the numbers of AVIS, the takes « Je n'aime pas »
    // out of « Tout »: the sheet drawn again.
    a.paintGrid({ keep: true });
    paintBar();
    try {
      for (const record of records)
        await a.api('gallery/mark', {
          conversationId: record.conversationId,
          id: record.id,
          index: record.outputIndex ?? 0,
          ...change,
        });
    } catch (error) {
      a.notice(error.message);
      await a.refresh();
    }
  }
  /** « Supprimer »: asked above the bar first, how many takes go, the bobines that use them; ✕ or Échap keep them. */
  function askRemove() {
    const records = chosenRecords(),
      why = a.busy();
    if (!records.length) return;
    if (why) return void a.notice(why);
    asked = records.map(a.keyOf);
    const montages = [...new Set(records.flatMap(record => outputOf(record).montages ?? []))];
    choice.ask(
      deleteQuestion({
        node: a.node,
        icon: a.icon,
        record: { outputs: records.map(record => outputOf(record)), montages },
        media: mediaOf(records[0]),
        many: records.length > 1,
        onKeep: () => {
          choice.unask();
          choice.acts.remove.focus?.();
        },
        onDelete: () => void eraseAll(records),
      }),
    );
  }
  /** The takes chosen leave their conversations (the Studio's own deletion); the take after them has the focus. */
  async function eraseAll(records) {
    choice.unask();
    const keys = shownKeys(),
      at = Math.min(...records.map(record => keys.indexOf(a.keyOf(record))).filter(index => index >= 0));
    const gone = a.removeAll ? await a.removeAll(records) : await removeEach(records);
    for (const record of gone) chosen.delete(a.keyOf(record));
    await a.refresh();
    // La main prise ailleurs pendant la suppression (la recherche, un filtre) y reste.
    const held = globalThis.document?.activeElement;
    if (held && held !== globalThis.document.body && !a.grid.contains?.(held)) return;
    // (0.6.624) A tile of the sheet (a pile folded: the one in sight).
    const tiles = a.model.filter(item => item.record),
      next = tiles.find(item => keys.indexOf(item.key) >= at) ?? tiles.at(-1);
    if (next) a.focusKey(next.key);
  }
  /** Without the Studio's deletion of several takes: one after the other. */
  async function removeEach(records) {
    const gone = [];
    for (const record of records) if (await a.remove?.(record)) gone.push(record);
    return gone;
  }
  Object.assign(a, { choosing, toggle, stretch, paintChosen, sayChoice, keepShown, choice, chosen, letGo });
}
