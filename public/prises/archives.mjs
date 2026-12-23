/**
 * Les Archives : toutes les créations de tous les projets, la plus récente en haut à gauche. Ici, l'état commun et ce que
 * le reste de la page leur demande ; chaque partie a son module et lit cet état par « a ».
 */
import { setupFiltres } from './filtres.mjs';
import { setupTuiles } from './tuile.mjs';
import { setupFiche } from './fiche.mjs';
import { setupGrille } from './grille.mjs';
import { setupVignettes } from './vignettes.mjs';
import { setupChoix } from './choix.mjs';
import { setupModele } from './modele.mjs';
import { missingThumbnail } from '../thumbnails.mjs';
import { castKind } from '../take-tile.mjs';
import { SECTION_IDS, ZOOM_KEY, rowOf, byTake, takeId, pilesOf } from './rangees.mjs';
import { dessin } from './dessins.mjs';

export function setupLibrary({
  $,
  state,
  node,
  api,
  viewOutput,
  newConversation,
  onFilter = () => {},
  // (0.6.147) `remove(record)`: the take leaves its conversation (the Studio's deletion); whether it
  // went. `busy()`: why nothing can be deleted now ('' when it can), said by `notice`. (0.6.623) `removeAll(records)`:
  // several at once, those that went.
  remove = null,
  removeAll = null,
  busy = () => '',
  notice = () => {},
  // (0.6.154) `openBobine({ project, id })`: a bobine of the Archives opened again in the Bobine.
  openBobine = null,
  // (0.6.623) `toBobine(records)`: takes chosen, at the end of the bobine of their project (« Mettre dans une
  // bobine »).
  toBobine = null,
  // (0.6.928, Léo le 14/12 : « il faut que ce soit homogène ») The menu of a take, as in the Prises of the Studio, at a
  // right click on its tile: `takeMenu(record, tile, pick, { gone })`, `gone(record)` once « Supprimer » took it away.
  takeMenu = null,
  // (0.6.907) What an image is in the Distribution of its project: `castOf(record)` gives « character », « place »,
  // « sheet » or ''. Its tile wears it as in the Prises of the Studio; `castChanged()` paints the tiles again.
  castOf = null,
  // (0.6.598) `thumbnail(api, record, index)`: the thumbnail of a take that has none, made from its file (its address,
  // or null).
  thumbnail = missingThumbnail,
  // (0.6.830) Where the browser keeps what is chosen once for all: the lines of AVIS lit, the height of the rows.
  storage = globalThis.localStorage,
}) {
  const a = { $, state, node, icon: dessin, api, viewOutput, newConversation, onFilter, remove, removeAll, busy, notice, openBobine, toBobine, takeMenu, castOf, thumbnail, storage };
  /** What the browser kept under `key` ('' without it, or when it refuses). */
  const recall = key => {
    try {
      return a.storage?.getItem?.(key) ?? '';
    } catch {
      return '';
    }
  };
  const remember = (key, value) => {
    try {
      if (value) a.storage?.setItem?.(key, value);
      else a.storage?.removeItem?.(key);
    } catch {
      // A browser that keeps nothing: the choice lasts as long as the page.
    }
  };
  // (0.6.625) The filters of the panel: each section « Tout » (null) or what is chosen in it (a Set). (0.6.896) AVIS
  // as the others: nothing chosen at first, nothing kept from one opening to the next.
  const filter = Object.fromEntries(SECTION_IDS.map(id => [id, null]));
  // (0.6.870) The conversations chosen (null: none), each in a project chosen too; the projects they narrow.
  filter.conversations = null;
  /** (0.6.920) What an image is in the Distribution of its project, as DISTRIBUTION reads it (a planche: its character). */
  const roleOf = record => {
    const word = a.castOf?.(record) ?? '';
    return word === 'sheet' ? 'character' : word;
  };
  a.narrowed = new Set();
    // (0.6.937) The numbers of the panel, as last drawn: what the panel of the bar says of the projects and conversations.
    a.seenCounts = null;
  // (0.6.830) The height of the rows of the sheet, as the cursor left it.
  a.row = rowOf(recall(ZOOM_KEY));
    // (Léo le 20/12) The fold of the column of the filters (setupFiltersFold), once `active` is known.
    a.filtersFold = null;
  const search = a.$('library-search');
  search.oninput = () => {
    a.choice.unask();
    // Comme un autre filtre : la feuille reprise de son haut. Descendue, une recherche laissait sous les yeux les plus
    // anciennes de ce qu'elle trouve.
    const box = a.scroller();
    if (box) box.scrollTop = 0;
    a.paintGrid();
    a.filtersFold?.paint();
  };
  search.onkeydown = event => {
    if (event.key !== 'Escape' || !search.value) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    search.value = '';
    search.oninput();
  };
  const takesById = new Map();
  a.runs = [];
    // (0.6.154) The bobines put in the Archives, of every project: { id, name, format, project, archived }.
    a.bobines = [];
    a.version = 0;
    a.failed = '';
    // (0.6.598) The creations read once: until then, the sheet waits (« Aucune création » was said meanwhile).
    a.loaded = false;
    // (0.6.624) The pile of each take that has one (pilesOf), from all the takes read; the piles unfolded, by pile.
    a.piles = new Map();
    // (0.6.870) The conversations that have takes: of each, its newest take and its project; by project, the newest first.
    a.talks = new Map();
    a.talksIn = new Map();
  // (0.6.624) The piles unfolded: (0.6.625) each with the try it shows first, kept while it is unfolded (a star given
  // there moves none of its tries under the pointer).
  const opened = new Map();
  // The tiles drawn, kept from one drawing to the next (another filter, a project renamed):
  // their pictures are not loaded again. (0.6.598) The last seen at the end: those out of the page beyond KEPT go.
  const cards = new Map();
  const projects = () => (a.state.projects?.length ? a.state.projects : [{ id: 'inbox', name: 'Conversations' }]);
  // Outside any project: « Default project » (0.6.0), whatever the stored name of the group.
  const projectName = id =>
    (id || 'inbox') === 'inbox' ? 'Default project' : (projects().find(project => project.id === id)?.name ?? 'Default project');
  const titleOf = id =>
    (a.state.historyItems || []).find(item => item.id === id)?.title ?? (id === a.state.conversationId ? 'Nouvelle conversation' : 'Conversation');

  Object.assign(a, { recall, remember, filter, roleOf, search, takesById, opened, cards, projects, projectName, titleOf });
  for (const poser of [setupFiltres, setupTuiles, setupFiche, setupGrille, setupVignettes, setupChoix, setupModele]) poser(a);
  // (Déclarée plus bas : les modules la rappellent après une suppression.)
  a.refresh = () => refresh();
  async function refresh() {
    const asked = ++a.version,
      open = a.state.conversationId
        ? `&conversation=${encodeURIComponent(a.state.conversationId)}&project=${encodeURIComponent(a.state.projectId || 'inbox')}`
        : '';
    try {
      const result = await (await a.api('library?images=0' + open)).json();
      if (asked !== a.version) return;
      a.runs = byTake(result.runs ?? []);
      takesById.clear();
      for (const run of a.runs) takesById.set(takeId(run), run);
      a.bobines = (result.bobines ?? []).filter(bobine => bobine?.archived);
      a.failed = '';
    } catch (error) {
      if (asked !== a.version) return;
      a.runs = [];
      a.bobines = [];
      a.failed = error.message;
    }
    a.loaded = true;
    // (0.6.870) The conversations of the takes read (the newest take first: so are they).
    a.talks = new Map();
    a.talksIn = new Map();
    for (const record of a.runs) {
      const id = record.conversationId,
        project = record.projectId || 'inbox';
      if (!id || a.talks.has(id)) continue;
      a.talks.set(id, { project, record });
      if (a.talksIn.has(project)) a.talksIn.get(project).push(id);
      else a.talksIn.set(project, [id]);
    }
    // (0.6.624) The piles of all the takes read; those unfolded that are no more forgotten.
    a.piles = pilesOf(a.runs);
    const still = new Set(a.piles.values());
    for (const id of [...opened.keys()]) if (!still.has(id)) opened.delete(id);
    // Only the tiles of these creations are kept.
    const keys = new Set([...a.runs.map(a.keyOf), ...a.bobines.map(a.reelKey)]);
    for (const [key, kept] of [...cards])
      if (!keys.has(key)) {
        cards.delete(key);
        a.leave(kept);
      }
    a.render();
  }
  return {
    /**
     * Reopen the current selection, or (Léo, 22/12) with `project`, a fresh view: every filter and the words searched
     * gone, that one project chosen ('all': none). `signal`: the column of the filters unfolded for this visit, the line
     * of the project lit once.
     */
    async show({ project, signal = false } = {}) {
      a.choice.unask();
      // The column as the user left it (a visit from the Studio had unfolded it).
      a.filtersFold?.restore();
      if (project !== undefined) {
        for (const id of SECTION_IDS) filter[id] = null;
        a.dropTalks();
        search.value = '';
        if (project !== 'all') filter.projects = new Set([project]);
      }
      if (signal) a.filtersFold?.unfold();
      a.render({ keep: false });
      // The page knows at once the project shown (the logo opens a chat in it).
      a.onFilter(a.summary());
      await refresh();
      if (signal) a.signalProject(project);
    },
    refresh,
    render: () => a.render(),
    /** (0.6.625) The filters as they are: each section null (« Tout ») or what is chosen in it; the words searched. */
    filter: () => ({
      ...Object.fromEntries(SECTION_IDS.map(id => [id, filter[id] ? [...filter[id]] : null])),
      // (0.6.870) The conversations chosen, when there are.
      ...(filter.conversations ? { conversations: [...filter.conversations] } : {}),
      words: search.value.trim(),
    }),
    /** (0.6.625) Sections set at once, as the panel would (`{ kinds: ['video'], projects: null }`). */
    choose(change) {
      for (const id of SECTION_IDS) if (id in change) filter[id] = change[id]?.length ? new Set(change[id]) : null;
      a.changed();
    },
    /** (0.6.830) The height of the rows of the sheet, in px; `zoom(px)` sets it as the cursor would. */
    row: () => a.row,
    zoom: next => a.zoomTo(next),
    /** Leaving the Pellicule: the sound that plays stops. */
    /**
     * (0.6.907) The Distribution of a project changed, or is read: the tiles in the page say whose image they are.
     * (0.6.920) The sheet too, as DISTRIBUTION counts and filters them.
     */
    castChanged() {
      if (a.castOf) for (const kept of a.inPage.values()) if (kept.record) castKind(kept, a.castOf(kept.record), { icon: a.icon });
      a.render();
    },
  };
}
