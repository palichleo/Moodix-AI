/** Ce que la grille montre : les prises qui passent les filtres, leurs piles, les compteurs, la page vide. */
import { stripRatio } from '../reel-pictures.mjs';
import { reelNameFound, takeFound } from '../montage-model.mjs';
import { SECTION_IDS, SOUND, PILE_FOOT, mediaOf, facetsOf, reelFacets, passes, outputOf, takeId, ratioOf } from './rangees.mjs';

export function setupModele(a) {
  /**
   * The contact sheet: (0.6.621) one sheet by date, the newest at the top left, the bobines among the takes at the date
   * they were put there; no title of a day, of a project nor of a conversation. (0.6.624) The tries of a pile at the
   * place of the newest: folded, one tile (its favorite, else its newest); unfolded, that one then the others, newest
   * first. `anchor`: the take that stays where it is on the screen (relayout).
   */
  function paintGrid({ keep = false, anchor: held = null } = {}) {
    a.drawn++;
    const empty = a.$('library-empty');
    if (!a.loaded) {
      // (0.6.598) Nothing is said until the creations are there: they may be many.
      a.$('library-total').textContent = '';
      empty.hidden = true;
      empty.replaceChildren();
      return a.paintWaiting();
    }
    a.grid.setAttribute('aria-busy', 'false');
    const words = a.search.value.trim(),
      titles = words ? new Map((a.state.historyItems || []).map(item => [item.id, String(item.title ?? '')])) : null,
      // (0.6.625) The search finds a take by the name of its conversation too.
      found = record =>
        !words ||
        takeFound(
          titles.has(record.conversationId)
            ? { ...record, workflowName: `${record.workflowName ?? ''} ${titles.get(record.conversationId)}` }
            : record,
          words,
        ),
      onlyReels = a.filter.kinds?.size === 1 && a.filter.kinds.has('bobine'),
      counts = Object.fromEntries([...SECTION_IDS, 'conversations'].map(id => [id, new Map()])),
      // (0.6.625) Shown: what passes every section. It adds to the number of a line when it passes all the other
      // sections (a project: its takes; its bobines when only they are asked).
      // (0.6.870) `talk`: the conversation of a take (none for a bobine). A project narrowed to some of its
      // conversations passes with theirs alone; each of them counts as its project does.
      tally = (facets, take, talk = null) => {
        let missed = null;
        for (const id of SECTION_IDS)
          if (
            !passes(id, a.filter[id], facets[id]) ||
            (id === 'projects' && [facets.projects].flat().some(project => a.narrowed.has(project)) && !a.filter.conversations.has(talk))
          ) {
            if (missed) return false;
            missed = id;
          }
        for (const id of SECTION_IDS) {
          if ((missed && missed !== id) || (id === 'projects' && take === onlyReels)) continue;
          // (0.6.830) A take counts in each line of AVIS it has the mark of.
          for (const value of [facets[id]].flat())
            if (value) counts[id].set(value, (counts[id].get(value) ?? 0) + 1);
          if (id === 'projects' && talk) counts.conversations.set(talk, (counts.conversations.get(talk) ?? 0) + 1);
        }
        return !missed;
      };
    a.shown = a.runs.filter(record => found(record) && tally({ ...facetsOf(record), roles: a.roleOf(record) }, true, record.conversationId));
    // (0.6.154) The bobines among the takes, at the date they were put in the Archives.
    const reels = a.bobines.filter(
        bobine => (!words || reelNameFound(bobine.name, words)) && tally(reelFacets(bobine, [...new Set(a.reelPictures(bobine).map(record => record.projectId || 'inbox'))]), false),
      ),
      dated = [
        ...a.shown.map(record => ({ at: record.createdAt ?? '', record })),
        ...reels.map(bobine => ({ at: bobine.archived.at, bobine })),
      ];
    if (reels.length) dated.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    // (0.6.624) The tries shown of each pile, in the order of the sheet.
    const tries = new Map();
    for (const record of a.shown) {
      const pile = a.piles.get(takeId(record));
      if (!pile) continue;
      const list = tries.get(pile);
      if (list) list.push(record);
      else tries.set(pile, [record]);
    }
    const itemOf = (record, at) => {
      const media = mediaOf(record);
      return { key: a.keyOf(record), record, date: at, ratio: media === 'audio' ? SOUND : ratioOf(record, media) };
    };
    a.model = [];
    for (const { at, record, bobine } of dated) {
      if (bobine) {
        const pictures = a.reelPictures(bobine).length;
        a.model.push({ key: a.reelKey(bobine), bobine, date: at, pictures, ratio: stripRatio(a.row, pictures) });
        continue;
      }
      const id = a.piles.get(takeId(record)),
        list = id ? tries.get(id) : null;
      if (!list || list.length < 2) {
        a.model.push(itemOf(record, at));
        continue;
      }
      // Laid with the newest of its tries; the others are in it.
      if (list[0] !== record) continue;
      // Its favorite, else its newest; (0.6.625) unfolded, the one it showed first, as long as it is there.
      const first = a.opened.has(id) ? list.find(take => a.keyOf(take) === a.opened.get(id)) : null,
        head = first ?? list.find(take => outputOf(take).favorite === true) ?? list[0],
        members = [head, ...list.filter(take => take !== head)],
        pile = { id, count: members.length, open: a.opened.has(id), head: a.keyOf(head) };
      if (!pile.open) a.model.push({ ...itemOf(head, at), pile, members });
      else
        members.forEach((take, n) =>
          a.model.push({
            ...itemOf(take, at),
            pile,
            foot: PILE_FOOT,
            ...(n === members.length - 1 ? { last: true } : {}),
          }),
        );
    }
    // The lines of the piles folded since go.
    for (const [key, kept] of a.folds) if (!a.opened.has(kept.pile)) a.folds.delete(key);
    a.relayout(keep, held);
    const order = a.projectOrder();
    a.paintTotal(a.shown.length, reels.length, order);
    a.paintPanel(counts, order);
    // (0.6.623) The takes chosen that are no longer shown let go.
    a.keepShown();
    empty.hidden = dated.length > 0;
    if (dated.length) return empty.replaceChildren();
    if (!a.failed && words) {
      empty.replaceChildren(a.node('p', 'library-note', `Aucune création ne correspond à « ${words} ».`));
      return;
    }
    // A project with nothing in it (capture 39): its sentence, and one way to begin. (0.6.625) One project chosen,
    // nothing else.
    const one = a.filter.projects?.size === 1 ? [...a.filter.projects][0] : null;
    if (!a.failed && one && SECTION_IDS.every(id => id === 'projects' || !a.filter[id])) {
      empty.replaceChildren(
        a.node('p', 'library-empty-title', 'Rien dans ce projet pour l’instant.'),
        a.node('p', 'library-empty-text', 'Les images, les vidéos et les sons faits dans ce projet arrivent ici, la dernière en haut à gauche.'),
      );
      const begin = a.node('button', 'library-door');
      begin.type = 'button';
      begin.append(a.icon('plus'), a.node('span', '', 'Nouvelle conversation'));
      begin.setAttribute('aria-label', 'Nouvelle conversation dans ' + a.projectName(one));
      begin.onclick = () => a.newConversation(one);
      empty.append(begin);
      return;
    }
    empty.replaceChildren(
      a.node(
        'p',
        'library-note',
        a.failed
          ? 'Archives illisibles : ' + a.failed
          : onlyReels
            ? 'Aucune bobine ici.'
            : a.runs.length || a.bobines.length
              ? 'Aucune prise avec ces filtres.'
              : 'Aucune création pour l’instant. Les images, vidéos et sons faits dans le Studio ou dans un chat ' +
                'arrivent ici.',
      ),
    );
  }
  /** The sheet and the panel drawn again; a project deleted leaves the filter (none left: every project again). */
  function render({ keep = true } = {}) {
    let gone = false;
    if (a.filter.projects) {
      const known = new Set(['inbox', ...a.projects().map(project => project.id)]);
      for (const id of [...a.filter.projects])
        if (!known.has(id)) {
          a.filter.projects.delete(id);
          gone = true;
        }
      if (!a.filter.projects.size) a.filter.projects = null;
    }
    a.dropTalks();
    paintGrid({ keep });
    if (gone) a.onFilter(a.summary());
  }
  /**
   * (0.6.625) Another filter: the sheet from its top again (the newest first), a question left open not found later
   * on takes that come back.
   */
  function changed() {
    a.choice.unask();
    const box = a.scroller();
    if (box) box.scrollTop = 0;
    render({ keep: false });
    a.onFilter(a.summary());
  }
  /** The creations again, from the server (every conversation, and the one open if not saved yet). */
  Object.assign(a, { paintGrid, render, changed });
}
