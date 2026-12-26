/** La colonne des filtres des Archives : la recherche, les sortes, la distribution, les avis, les formats, les projets et leurs conversations. */
import { FORMATS } from '../formats.mjs';
import { closePopup, openPopup } from '../glass-menu.mjs';
import { put } from '../take-tile.mjs';
import { KINDS, ROLES, OPINIONS, SECTION_IDS, TALKS, UNFOLD_MS, PANEL, mediaOf, shortDate } from './rangees.mjs';

/**
 * (Léo le 20/12 : « qu'on puisse replier la petite barre des filtres […] Et que par défaut, elle soit repliée. Avec un
 * petit bouton à droite de filtre ») The column of the filters of the Archives folds and unfolds by the small button
 * at the right of « FILTRES » (`button`): folded at first, then as it was left, kept by the browser (FOLD_KEY) as the
 * height of the rows is. (21/12, Léo : « on devrait pas marquer filtre, on devrait juste mettre un icône filtre qui fait
 * office de bouton ») Folded, only this button stays (prises/archives.css, `data-folded` on `panel`), and a dot on it says that a
 * filter is on (`active()`). `paint()`: what it says, again, after a filter changed.
 */
export const FOLD_KEY = 'axolithe.archives.filtres';
export function setupFiltersFold({ panel, button, storage = globalThis.localStorage, active = () => false }) {
  const left = () => {
    try {
      return storage?.getItem?.(FOLD_KEY) === 'ouverts';
    } catch {
      // A browser that keeps nothing: folded, as at first.
      return false;
    }
  };
  let open = left(),
    // Unfolded for one visit (from the Studio): nothing kept, unless the button is pressed.
    lent = false;
  function paint() {
    const on = active(),
      said = open ? 'Replier les filtres' : on ? 'Déplier les filtres : un filtre est actif' : 'Déplier les filtres';
    if (open) delete panel.dataset.folded;
    else panel.dataset.folded = '';
    if (on) button.dataset.active = '';
    else delete button.dataset.active;
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-label', said);
    button.dataset.tip = said;
  }
  button.onclick = () => {
    open = !open;
    lent = false;
    try {
      if (open) storage?.setItem?.(FOLD_KEY, 'ouverts');
      else storage?.removeItem?.(FOLD_KEY);
    } catch {
      // Not kept: the choice lasts as long as the page.
    }
    paint();
  };
  paint();
  return {
    paint,
    open: () => open,
    unfold() {
      if (open) return;
      open = lent = true;
      paint();
    },
    restore() {
      if (!lent) return;
      lent = false;
      open = left();
      paint();
    },
  };
}

/** Les conversations des prises lues, la plus récente d'abord (elles le sont) : de chacune, sa dernière prise et son projet ; par projet. */
export function conversationsDe(runs) {
  const talks = new Map(),
    talksIn = new Map();
  for (const record of runs) {
    const id = record.conversationId,
      project = record.projectId || 'inbox';
    if (!id || talks.has(id)) continue;
    talks.set(id, { project, record });
    if (talksIn.has(project)) talksIn.get(project).push(id);
    else talksIn.set(project, [id]);
  }
  return { talks, talksIn };
}

/** `a.sections` : celles à dessiner seules (les Prises du Studio n'ont que PROJETS), sans ce qui est au-dessus d'elles. */
export function setupFiltres(a) {
  // (0.6.625) ------------------------------------------------------------- the panel of filters
  // At the left of the Archives, always there (maquette « Deux projets choisis »): « FILTRES », « Tout remettre » once
  // a filter is on, the search, then TYPE, AVIS, FORMAT and PROJETS. « Tout » heads each section and is chosen at
  // first; a click on a line leaves « Tout » for that line alone, other clicks add lines or take them, none left is
  // « Tout » again, « Tout » puts its section back. Each line its number, never « Tout »: what it would show with the
  // other sections as they are. (0.6.830, « on retire Tout ») AVIS has no « Tout »: Favoris, J'aime and Je n'aime
  // pas, lit or not, the three lit the first time and as they were left afterwards (opinionShown says what they show);
  // the last one lit stays lit (a sheet is never emptied by them).
  const lists = {},
    choices = new Map(),
    reset = a.sections ? null : a.$('library-reset');
  for (const { id, title } of a.sections ?? PANEL) {
    const box = a.node('div', 'library-section'),
      head = a.node('h3', 'library-section-title', title),
      list = a.node('div', id === 'formats' ? 'library-chips' : 'library-choices');
    head.id = (a.sections ? 'prises-section-' : 'library-section-') + id;
    box.dataset.section = id;
    box.setAttribute('role', 'group');
    box.setAttribute('aria-labelledby', head.id);
    box.append(head, list);
    lists[id] = list;
    a.$('library-sections').append(box);
  }
  /** (0.6.870) The name of a conversation in the panel: as everywhere, or why it has none. */
  const talkName = id => {
    const { record } = a.talks.get(id) ?? {};
    return record?.legacy ? 'Sans conversation' : record?.unsaved ? 'Non enregistrée' : a.titleOf(id);
  };
  /** (0.6.870) A name that may be cut by « … »: whole under the pointer. */
  const tipped = (element, name) => {
    if (name.length > 20) element.dataset.tip = name;
    else delete element.dataset.tip;
  };
  /** (0.6.870) A conversation chosen or let go, in its line of the panel or in the window of them all. */
  function pickTalk(id) {
    const chosen = new Set(a.filter.conversations ?? []);
    if (!chosen.delete(id)) {
      chosen.add(id);
      a.filter.projects = new Set(a.filter.projects ?? []).add(a.talks.get(id).project);
    }
    a.filter.conversations = chosen;
    a.changed();
  }
  /** (0.6.870) The projects the conversations chosen narrow, read again after each change of them. */
  function narrow() {
    if (!a.filter.conversations?.size) a.filter.conversations = null;
    a.narrowed = new Set([...(a.filter.conversations ?? [])].map(id => a.talks.get(id)?.project));
  }
  /**
   * A line of a section (a chip of FORMAT), made once: its icon, or the picture of a project, its name, its number. A
   * checkbox: chosen or not.
   */
  function choiceOf(section, value, { glyph = 'grid', label = 'Tout', cover = false } = {}) {
    const key = section + ' ' + value;
    let kept = choices.get(key);
    if (kept) return kept;
    const chip = section === 'formats',
      none = value === 'inbox',
      button = a.node('button', chip ? 'library-chip' : 'library-choice' + (none ? ' is-none' : ''));
    button.type = 'button';
    button.dataset.value = value;
    button.setAttribute('role', 'checkbox');
    kept = { button, section, value };
    if (chip) {
      button.textContent = label;
      // (0.6.870) Its shape drawn before its name (prises/archives.css): 12 px on its longest side.
      const { ratio } = FORMATS.find(format => format.id === value) ?? {};
      if (ratio) {
        a.setVar(button, '--chip-w', Math.round(Math.min(1, ratio) * 12) + 'px');
        a.setVar(button, '--chip-h', Math.round(Math.min(1, 1 / ratio) * 12) + 'px');
      }
    } else {
      const mark = a.node('span', cover ? 'library-cover' + (none ? ' is-none' : '') : 'library-choice-icon');
      mark.setAttribute('aria-hidden', 'true');
      if (!cover) mark.append(a.icon(glyph));
      kept.cover = cover ? mark : null;
      kept.name = a.node('span', 'library-choice-name', label);
      kept.count = a.node('span', 'library-choice-count');
      button.append(mark, kept.name, kept.count);
    }
    button.onclick = () => pickChoice(section, value);
    choices.set(key, kept);
    return kept;
  }
  /** A line chosen or not, and its number (none for « Tout »). */
  function markChoice(kept, on, count = null) {
    kept.button.setAttribute('aria-checked', String(on));
    if (!kept.count) return;
    const said = count === null ? '' : String(count);
    if (kept.count.textContent !== said) kept.count.textContent = said;
  }
  /** A line clicked: « Tout » puts its section back; another is added or taken (none left: « Tout »). */
  function pickChoice(section, value) {
    if (value === 'all') a.filter[section] = null;
    else {
      const chosen = new Set(a.filter[section] ?? []);
      if (chosen.has(value)) chosen.delete(value);
      else chosen.add(value);
      a.filter[section] = chosen.size ? chosen : null;
    }
    if (section === 'projects') dropTalks();
    a.changed();
    // (0.6.870) What unfolds under a project low in the panel: in sight.
    if (section === 'projects' && a.filter.projects?.has(value)) {
      const box = branches.get(value)?.box;
      if (box?.scrollIntoView)
        setTimeout(() => {
          if (a.filter.projects?.has(value)) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }, UNFOLD_MS);
    }
  }
  /** (0.6.870) The conversations chosen of a project that is not chosen any more, or that have no take left, let go. */
  function dropTalks() {
    if (!a.filter.conversations) return;
    a.filter.conversations = new Set(
      [...a.filter.conversations].filter(id => a.talks.has(id) && a.filter.projects?.has(a.talks.get(id).project)),
    );
    narrow();
  }
  /** Whether a filter is on: a section not at « Tout », or words searched. */
  const active = () => SECTION_IDS.some(id => a.filter[id]) || Boolean(a.search.value.trim());
  // (Léo le 20/12) The column folds by the button at the right of « FILTRES »: folded at first.
  a.filtersFold = reset ? setupFiltersFold({ panel: a.$('library-filters'), button: a.$('library-filters-fold'), storage: a.storage, active }) : null;
  // « Tout remettre »: every section « Tout », (0.6.830) the three lines of AVIS lit, no search; the focus on the
  // search (the button goes).
  if (reset) reset.onclick = () => {
    for (const id of SECTION_IDS) a.filter[id] = null;
    dropTalks();
    a.search.value = '';
    a.changed();
    a.search.focus?.();
  };
  /**
   * The projects in the order of the line above the sheet: « Default project » first, then the one with the newest take,
   * down to those without any (the newest made first).
   */
  function projectOrder() {
    const newest = new Map(),
      covers = new Map();
    for (const record of a.runs) {
      const id = record.projectId || 'inbox';
      if (!newest.has(id)) newest.set(id, String(record.createdAt ?? ''));
      if (!covers.has(id)) {
        const url = a.pictureOf(record, mediaOf(record));
        if (url) covers.set(id, url);
      }
    }
    const others = a.projects().filter(project => project.id !== 'inbox'),
      dated = others.filter(project => newest.has(project.id)),
      empty = others.filter(project => !newest.has(project.id)).reverse();
    dated.sort((a, b) => newest.get(b.id).localeCompare(newest.get(a.id)));
    return ['inbox', ...dated.map(project => project.id), ...empty.map(project => project.id)].map(id => ({
      id,
      cover: covers.get(id) ?? '',
    }));
  }

  // (0.6.870) ------------------------------------------------------------- the conversations of a project
  /** The conversations of a project the other filters leave a take to, and those chosen; the newest first. */
  const talksShown = (project, counts) =>
    (a.talksIn.get(project) ?? []).filter(id => counts.conversations.get(id) || a.filter.conversations?.has(id));
  /** The line of a conversation, under its project or in their window (`date`): its name, its number. */
  function talkLine(lines, id, counts, date = false) {
    let kept = lines.get(id);
    if (!kept) {
      const button = a.node('button', 'library-choice is-talk');
      button.type = 'button';
      button.dataset.value = id;
      button.setAttribute('role', 'checkbox');
      kept = { button, name: a.node('span', 'library-choice-name'), count: a.node('span', 'library-choice-count') };
      button.append(
        kept.name,
        ...(date ? [a.node('span', 'library-choice-date', shortDate(a.talks.get(id)?.record.createdAt))] : []),
        kept.count,
      );
      button.onclick = () => pickTalk(id);
      lines.set(id, kept);
    }
    const name = talkName(id);
    if (kept.name.textContent !== name) {
      kept.name.textContent = name;
      tipped(kept.button, name);
    }
    markChoice(kept, a.filter.conversations?.has(id) ?? false, counts.conversations.get(id) ?? 0);
    return kept.button;
  }
  const branches = new Map();
  /**
   * What unfolds under a project chosen: its conversations with the newest takes and those chosen, then three dots for
   * the others. Nothing for a project with a single one: it would show the same takes. (0.6.871) Once made, it stays
   * under its project, folded: it folds as it unfolded.
   */
  function branchOf(project, counts) {
    const all =
      a.filter.projects?.has(project) && a.talksIn.get(project)?.length > 1 ? talksShown(project, counts) : [];
    let kept = branches.get(project);
    if (kept) {
      kept.box.classList.toggle('is-open', all.length > 0);
      kept.box.inert = !all.length;
    }
    if (!all.length) {
      // (0.6.873) Folded, its lines are no longer drawn again: none of them keeps saying « chosen » a conversation the
      // filters let go (« Tout remettre », its project put out).
      for (const [id, line] of kept?.lines ?? [])
        if (!a.filter.conversations?.has(id)) line.button.setAttribute('aria-checked', 'false');
      return kept ? [kept.box] : [];
    }
    if (!kept) {
      kept = {
        box: a.node('div', 'library-talks'),
        list: a.node('div', 'library-talks-lines'),
        lines: new Map(),
        more: a.node('button', 'library-talks-more'),
      };
      kept.box.classList.toggle('is-open', true);
      kept.box.setAttribute('role', 'group');
      kept.box.append(kept.list);
      kept.more.type = 'button';
      kept.more.append(a.node('i'), a.node('i'), a.node('i'));
      kept.more.setAttribute('aria-haspopup', 'dialog');
      kept.more.onclick = () => (talksOpen?.project === project ? closeTalks() : openTalks(project, kept.more));
      branches.set(project, kept);
    }
    kept.box.setAttribute('aria-label', 'Conversations de ' + a.projectName(project));
    const few = all.filter((id, at) => at < TALKS || a.filter.conversations?.has(id)),
      left = all.length - few.length,
      said = left > 1 ? `Voir les ${left} autres` : 'Voir l’autre';
    kept.more.setAttribute('aria-label', said);
    kept.more.dataset.tip = said;
    kept.more.setAttribute('aria-expanded', String(talksOpen?.project === project));
    put(kept.list, [...few.map(id => talkLine(kept.lines, id, counts)), ...(left ? [kept.more] : [])]);
    return [kept.box];
  }
  /**
   * The window of all the conversations of a project, at the right of the panel: a search, then each with the date of
   * its newest take and its number. A click chooses or lets go, the window stays; Échap or a click elsewhere closes it.
   */
  let talksOpen = null;
  function openTalks(project, opener) {
    closeTalks();
    const box = a.node('div', 'library-talks-window'),
      field = a.node('label', 'library-find'),
      words = a.node('input', 'library-find-words'),
      list = a.node('div', 'library-talks-list'),
      none = a.node('p', 'library-talks-none', 'Aucune conversation à ce nom.');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Conversations de ' + a.projectName(project));
    Object.assign(words, { type: 'search', placeholder: 'Chercher une conversation…', autocomplete: 'off' });
    words.setAttribute('aria-label', 'Chercher une conversation de ' + a.projectName(project));
    field.append(a.icon('search'), words);
    box.append(field, list, none);
    talksOpen = { project, opener, box, words, list, none, lines: new Map() };
    words.oninput = () => paintTalks();
    box.addEventListener?.('keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeTalks({ refocus: true });
    });
    a.$('library-view').append(box);
    opener.setAttribute('aria-expanded', 'true');
    paintTalks();
    openPopup(box, opener, { beside: opener });
    // Its height stays while its search leaves fewer lines.
    if (box.offsetHeight) box.style.height = box.offsetHeight + 'px';
    words.focus?.();
    globalThis.document?.addEventListener?.('pointerdown', besideTalks, true);
  }
  function besideTalks(event) {
    if (talksOpen && !talksOpen.box.contains(event.target) && !talksOpen.opener.contains(event.target)) closeTalks();
  }
  function closeTalks({ refocus = false } = {}) {
    if (!talksOpen) return;
    const { box, opener } = talksOpen;
    talksOpen = null;
    globalThis.document?.removeEventListener?.('pointerdown', besideTalks, true);
    closePopup(box);
    box.remove();
    opener.setAttribute('aria-expanded', 'false');
    if (refocus) opener.focus?.();
  }
  /** Its lines, as the filters and its own search leave them; it closes with its project. */
  function paintTalks() {
    if (!talksOpen) return;
    const { project, words, list, none, lines } = talksOpen;
    if (!a.filter.projects?.has(project) || !a.talksIn.has(project)) return closeTalks();
    const asked = plain(words.value.trim()),
      found = talksShown(project, a.seenCounts).filter(id => !asked || plain(talkName(id)).includes(asked));
    put(
      list,
      found.map(id => talkLine(lines, id, a.seenCounts, true)),
    );
    none.hidden = found.length > 0;
  }
  /** Words without their accents nor their capitals: « foret » finds « Forêt brumeuse ». */
  const plain = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const all = section => {
    const kept = choiceOf(section, 'all');
    markChoice(kept, !a.filter[section]);
    return kept.button;
  };
  const line = (section, value, options, count) => {
    const kept = choiceOf(section, value, options);
    markChoice(kept, a.filter[section]?.has(value) ?? false, count);
    return kept;
  };
  /** The panel as the filters and the takes are now: what is chosen, the numbers. */
  function paintPanel(counts, order) {
    const named = list => list.map(item => line(item.section, item.id, item, item.count).button);
    put(lists.kinds, [
      all('kinds'),
      ...named(
        KINDS.map(kind => ({ section: 'kinds', ...kind, glyph: kind.icon, count: counts.kinds.get(kind.id) ?? 0 })),
      ),
    ]);
    // (0.6.830) AVIS: its three lines; (0.6.896) none chosen at first, one chosen shows its takes alone.
    put(
      lists.roles,
      ROLES.map(item => {
        const kept = choiceOf('roles', item.id, { glyph: item.icon, label: item.label });
        markChoice(kept, a.filter.roles?.has(item.id) ?? false, counts.roles.get(item.id) ?? 0);
        return kept.button;
      }),
    );
    put(
      lists.opinions,
      OPINIONS.map(item => {
        const kept = choiceOf('opinions', item.id, { glyph: item.icon, label: item.label });
        markChoice(kept, a.filter.opinions?.has(item.id) ?? false, counts.opinions.get(item.id) ?? 0);
        // (0.6.870) Its drawing and its number alone in the panel: its name under the pointer.
        kept.button.dataset.tip = item.label;
        return kept.button;
      }),
    );
    put(lists.formats, [
      all('formats'),
      ...FORMATS.map(format => {
        const kept = line('formats', format.id, { label: format.id }, null);
        // A format without a take here: paler.
        kept.button.classList.toggle('is-empty', !counts.formats.get(format.id));
        return kept.button;
      }),
    ]);
    paintProjects(counts, order);
    reset.hidden = !active();
    a.filtersFold?.paint();
  }
  /**
   * (21/12) PROJETS: « Tout », then each project in the order of the line above the sheet, its picture and its number;
   * under a project chosen, the start of its conversations, then « … » for the others (0.6.870).
   */
  function paintProjects(counts, order) {
    a.seenCounts = counts;
    put(lists.projects, [
      all('projects'),
      ...order.flatMap(({ id, cover }) => {
        const name = a.projectName(id),
          kept = line('projects', id, { cover: true, label: name }, counts.projects.get(id) ?? 0),
          url = id === 'inbox' || !cover ? 'none' : `url(${JSON.stringify(cover)})`;
        // Its name as it was typed (renamed since), its newest picture.
        if (kept.name.textContent !== name) kept.name.textContent = name;
        tipped(kept.button, name);
        // (0.6.870) Some of its conversations chosen: not the whole of it.
        if (a.narrowed.has(id)) kept.button.setAttribute('aria-checked', 'mixed');
        if (kept.url !== url) {
          kept.url = url;
          a.setVar(kept.cover, '--cover', url);
        }
        return [kept.button, ...branchOf(id, counts)];
      }),
    ]);
    paintTalks();
  }
  /** (0.6.625) What the page is told: the project shown when only one is (the logo opens a chat in it). */
  const summary = () => ({ project: a.filter.projects?.size === 1 ? [...a.filter.projects][0] : 'all' });
  /**
   * (0.6.621) The line above the sheet: the number of takes shown (« 157 prises »);
   * the bobines only when none is a take, or when only they are asked. The same in a project as in all of them: what
   * was chosen is said by the bar (Léo, 16/12).
   */
  function paintTotal(takes, reels) {
    const onlyReels = a.filter.kinds?.size === 1 && a.filter.kinds.has('bobine'),
      seules = onlyReels || (!takes && reels > 0);
    a.$('library-total').textContent = seules
      ? reels + (reels > 1 ? ' bobines' : ' bobine')
      : takes + (takes > 1 ? ' prises' : ' prise');
  }
  /**
   * (Léo, 22/12) Ouvertes depuis le Studio, les Archives ne montrent qu'un projet : sa ligne le dit d'une lumière qui
   * passe (archives.css), pour qu'on comprenne pourquoi des prises manquent.
   */
  let unlit = 0;
  function signalProject(project) {
    const line = choices.get('projects ' + project)?.button;
    if (!line) return;
    line.scrollIntoView?.({ block: 'nearest' });
    line.classList.add('is-signale');
    clearTimeout(unlit);
    unlit = setTimeout(() => line.classList.remove('is-signale'), 1800);
  }
  Object.assign(a, { paintPanel, paintProjects, paintTotal, summary, projectOrder, dropTalks, signalProject });
}
