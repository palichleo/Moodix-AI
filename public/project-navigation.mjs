import { setupThreadPanel } from './thread-panel.mjs';

/**
 * The name a project is shown with. The conversations outside any project are « Sans projet »
 * (0.6.0), whatever the stored name of their group (« Conversations » before): nothing is renamed
 * in the data.
 */
export const projectLabel = project => (!project || project.id === 'inbox' ? 'Sans projet' : project.name);

export function projectGroups(projects, conversations) {
  const groups = projects.map(project => ({ ...project, conversations: [] })),
    byId = new Map(groups.map(project => [project.id, project]));
  for (const conversation of conversations)
    (byId.get(conversation.projectId) || byId.get('inbox'))?.conversations.push(conversation);
  for (const group of groups)
    group.conversations.sort(
      (a, b) =>
        Number(b.temporary === true) - Number(a.temporary === true) ||
        (b.createdAt || b.updatedAt || '').localeCompare(a.createdAt || a.updatedAt || '') ||
        (a.id || '').localeCompare(b.id || ''),
    );
  return groups;
}

/** « il y a 2 h », « hier », « 12 nov. » : when a conversation began, in the panel of the bar. */
export function shortDate(iso, now = new Date()) {
  const date = new Date(iso);
  if (!iso || Number.isNaN(date.getTime())) return '';
  const minutes = Math.floor((now - date) / 60000);
  if (minutes < 1) return 'à l’instant';
  if (minutes < 60) return `il y a ${minutes} min`;
  const midnight = value => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(date)) / 86400000);
  if (days <= 0) return `il y a ${Math.floor(minutes / 60)} h`;
  if (days === 1) return 'hier';
  return date
    .toLocaleDateString('fr-FR', {
      day: 'numeric',
      month: 'short',
      ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
    })
    .replace(/\s+/g, ' ');
}

/** (0.6.937) What the takes of a project give its line, from those of its conversations (`/api/takes/conversations`). */
export function projectTakes(conversations, takes) {
  let count = 0,
    newest = '',
    cover = '';
  for (const item of conversations) {
    const own = takes.get(item.id);
    if (!own) continue;
    count += own.count;
    if (own.thumbs[0] && own.last > newest) {
      newest = own.last;
      cover = own.thumbs[0];
    }
  }
  return { count, newest, cover };
}

/**
 * The pastille « projet › conversation » of the bar and its panel (0.6.937, maquette « la barre du haut », 14/12):
 * one button at the left of the bar, in the Chat, the Studio and the Archives, that opens the panel of the projects and
 * the conversations (thread-panel.mjs). The picture of the project (its newest take; hatched for « Sans projet »), its
 * name in grey, ›, the conversation in ivory, ⌄; in the Archives, what their filters show (« Toutes les
 * conversations »). The panel lists the projects and their conversations with their takes; a conversation chosen opens
 * (in the Archives: is shown alone); it renames and moves a conversation (the numbers its takes would take said first,
 * 16/11), renames a project in place, deletes either after its question, makes a project or a conversation.
 */
export function setupProjectNavigation({
  $,
  state,
  node,
  icon,
  api,
  openConversation,
  newConversation,
  removeConversation,
  setTitle = () => {},
  onChange = () => {},
  onBusy = () => {},
  // Why a move or a deletion is refused now, said where it is refused (0.6.81).
  notice = () => {},
}) {
  let working = false;
  /**
   * Going from page to page, from a conversation or a project to another (0.6.81): never held by a
   * work of Moodix or of the Studio (its conversation keeps it, the miniature shows it); only by what
   * changes the page itself, and by the few seconds Moodix AI sets the Studio on screen.
   */
  const moving = () =>
    working ||
    state.preparing ||
    state.loadingHistory ||
    state.updating ||
    state.closingApp ||
    Boolean(state.studio?.settingUp?.());
  // Moving a conversation to another project, deleting one or a project: not while a work goes on
  // (its take would be written in a conversation gone, or numbered in the project it left; the
  // server refuses while a generation runs or Moodix answers).
  const busy = () => moving() || state.savingHistory || state.generating || !!state.status.toolJob || Boolean(state.work);
  const HELD = 'Pendant une génération, une conversation ou un projet ne peut être ni déplacé ni supprimé : attendez sa fin.';
  const projects = () => (state.projects?.length ? state.projects : [{ id: 'inbox', name: 'Conversations' }]);
  const currentProject = () => projects().find(project => project.id === (state.projectId || 'inbox')) ?? projects()[0];
  /** What changes the projects or a conversation, one at a time; the page greyed meanwhile. */
  async function work(run) {
    if (working) return;
    working = true;
    state.projectWorking = true;
    onBusy();
    try {
      return await run();
    } finally {
      working = false;
      state.projectWorking = false;
      onBusy();
      sync();
    }
  }

  function entries() {
    const result = state.saveHistory ? [...state.historyItems] : [];
    const currentOpen =
      state.view === 'chat' ||
      state.view === 'studio' ||
      state.conversationId ||
      state.messages?.length ||
      state.images?.length ||
      $('prompt').value?.trim();
    if (currentOpen && !result.some(item => item.id === state.conversationId))
      result.unshift({
        id: state.conversationId,
        title: $('conversation-title').textContent,
        projectId: state.projectId,
        temporary: true,
      });
    // Without the history, the one set aside too (0.6.103): only its miniature led back to it, none
    // after an update or « Redémarrer ».
    const aside = state.aside;
    if (aside?.conversationId && !result.some(item => item.id === aside.conversationId))
      result.push({ id: aside.conversationId, title: aside.title || 'Conversation mise de côté', projectId: aside.projectId || 'inbox', temporary: true });
    return result;
  }

  // ------------------------------------------------------------------------------------- the takes of each one
  /**
   * (0.6.937) The takes of each conversation (/api/takes/conversations): their number, the pictures of the three newest, when
   * the newest was made. Read when the panel opens, and a few seconds after the list of the conversations changed
   * (the picture of the project in the pastille).
   */
  let takes = new Map(),
    takesRead = '',
    takesAt = 0,
    takesAsked = null;
  async function readTakes({ now = false } = {}) {
    if (takesAsked) return takesAsked;
    if (!now && Date.now() - takesAt < 4000) return;
    let changed = false;
    takesAsked = (async () => {
      try {
        const read = await (await api('takes/conversations')).text();
        takesAt = Date.now();
        // The same as before (the panel opened again, nothing made meanwhile): nothing drawn again.
        if (read === takesRead) return;
        const { conversations = [] } = JSON.parse(read);
        takes = new Map(conversations.map(item => [item.id, item]));
        takesRead = read;
        changed = true;
      } catch {
        // Without them, the panel shows no picture nor number; the pastille the cover of the conversation.
      } finally {
        takesAsked = null;
      }
    })();
    await takesAsked;
    if (!changed) return;
    paintPill();
    panel.repaint();
  }

  // ------------------------------------------------------------------------------------- the Archives
  /**
   * (0.6.937) In the Archives, the panel chooses what their sheet shows (library.mjs gives `archives`): a project
   * pressed is shown, its conversations at the right; a conversation pressed is shown alone; Ctrl or ⌘ with the click
   * adds it to those shown, or takes it away. `chosen()`: { projects, conversations }, each a Set or null (all); `count()`:
   * what one would show with the other filters as they are; `talks()`: the conversations they know.
   */
  let archives = null;
  const inArchives = () => state.view === 'library' && Boolean(archives);

  // ------------------------------------------------------------------------------------- the panel
  /** The projects of the panel: « Tous les projets », « Sans projet », then the one with the newest take first. */
  function panelProjects() {
    const groups = projectGroups(projects(), entries()),
      byId = new Map(groups.map(group => [group.id, { ...group, ...projectTakes(group.conversations, takes) }])),
      known = takes.size > 0,
      others = [...byId.values()].filter(group => group.id !== 'inbox'),
      dated = others.filter(group => group.newest),
      empty = others.filter(group => !group.newest).reverse();
    dated.sort((a, b) => b.newest.localeCompare(a.newest));
    const inbox = byId.get('inbox');
    // In the Archives, the numbers of their sheet: what each would show with their other filters as they are.
    const count = (id, own) => (inArchives() ? archives.count('projects', id) : known ? own : null);
    const line = (group, kind) => ({
      id: group.id,
      kind,
      name: group.name,
      label: projectLabel(group),
      count: count(group.id, group.count),
      // « Sans projet » is hatched, never a picture.
      cover: kind === 'none' ? '' : group.cover || coverOf(group.conversations),
    });
    return [
      {
        id: 'all',
        kind: 'all',
        name: '',
        label: 'Tous les projets',
        count: count('all', [...byId.values()].reduce((sum, group) => sum + group.count, 0)),
        cover: '',
      },
      ...(inbox ? [line(inbox, 'none')] : []),
      ...[...dated, ...empty].map(group => line(group, 'project')),
    ];
  }
  /** Without the takes read: the cover of its conversation changed last (the picture of its newest take). */
  const coverOf = conversations =>
    [...conversations].filter(item => item.previewUrl).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))[0]?.previewUrl ?? '';
  /** The conversations of a project (`all`: of every one, with the name of theirs), the newest first. */
  function panelTalks(project) {
    if (inArchives()) return archivesTalks(project);
    const groups = projectGroups(projects(), entries()),
      list =
        project === 'all'
          ? groups
              .flatMap(group => group.conversations.map(item => ({ ...item, projectId: group.id, group })))
              .sort((a, b) => (b.createdAt || b.updatedAt || '').localeCompare(a.createdAt || a.updatedAt || ''))
          : (groups.find(group => group.id === project)?.conversations ?? []).map(item => ({ ...item, projectId: project, group: groups.find(group => group.id === project) }));
    return list
      .filter(item => !item.temporary || (item.title && item.title !== 'Nouvelle conversation' && item.title !== 'Nouveau chat'))
      .map(item => {
        const own = takes.get(item.id);
        return {
          id: item.id,
          title: item.title,
          projectId: item.projectId || 'inbox',
          projectLabel: projectLabel(item.group),
          date: item.temporary ? '' : shortDate(item.createdAt || item.updatedAt),
          count: own ? own.count : takes.size ? 0 : null,
          thumbs: own?.thumbs ?? (item.previewUrl ? [item.previewUrl] : []),
          editable: !item.temporary && Boolean(state.saveHistory),
          item,
        };
      });
  }
  /**
   * In the Archives, the conversations they know (those never saved and those of before too, as their panel listed
   * them): those their other filters leave a take to, and those chosen, each with what it would show. Only a saved one
   * has its tools.
   */
  function archivesTalks(project) {
    const chosen = archives.chosen().conversations,
      saved = new Map((state.saveHistory ? state.historyItems : []).map(item => [item.id, item]));
    return archives
      .talks(project)
      .filter(talk => archives.count('conversations', talk.id) > 0 || chosen?.has(talk.id))
      .map(talk => {
        const item = saved.get(talk.id);
        return {
          id: talk.id,
          title: talk.title,
          projectId: talk.projectId,
          projectLabel: projectLabel(projects().find(entry => entry.id === talk.projectId)),
          date: shortDate(talk.createdAt),
          count: archives.count('conversations', talk.id),
          thumbs: talk.thumbs,
          editable: Boolean(item),
          item: item ?? { id: talk.id, title: talk.title, projectId: talk.projectId },
        };
      });
  }
  /** A project chosen in the Chat or the Studio: a new conversation in it, or the one not begun yet moved there. */
  function startIn(project) {
    if (moving()) return;
    const begun = state.conversationId || state.messages?.length;
    if (!begun) {
      state.projectId = project;
      render();
      onChange();
      return;
    }
    newConversation(project);
  }
  const panel = setupThreadPanel({
    node,
    icon,
    host: {
      locked: () => Boolean(moving()),
      held: () => (busy() ? HELD : ''),
      say: text => notice(text),
      opened: () => void readTakes({ now: true }),
      projects: panelProjects,
      conversations: panelTalks,
      /** The project shown at first: the one of the conversation (in the Archives: the one shown, else all). */
      browsedAtFirst: () => {
        if (!inArchives()) return state.projectId || 'inbox';
        const chosen = archives.chosen().projects;
        return chosen?.size === 1 ? [...chosen][0] : 'all';
      },
      projectOn: id => inArchives() && (id === 'all' ? !archives.chosen().projects : Boolean(archives.chosen().projects?.has(id))),
      pickProject: (id, { add }) => {
        if (!inArchives()) return id;
        archives.chooseProject(id, add);
        const chosen = archives.chosen().projects;
        return add ? (chosen?.size === 1 ? [...chosen][0] : 'all') : id;
      },
      talkOn: id => (inArchives() ? Boolean(archives.chosen().conversations?.has(id)) : ['chat', 'studio'].includes(state.view) && id === state.conversationId),
      pickTalk: (talk, { add }) => {
        if (inArchives()) {
          archives.chooseConversation(talk.id, talk.projectId, add);
          return !add;
        }
        if (moving()) return false;
        openConversation(talk.id);
        return true;
      },
      newTalk: project => {
        const where = project === 'all' ? state.projectId || 'inbox' : project;
        if (state.view === 'library') return newConversation(where);
        startIn(where);
      },
      // A project made in the Chat or the Studio is the one of the page, as the fil made it: the conversation not begun
      // goes into it, else a new one begins there.
      createProject: async name => {
        const project = await saveProject({ name });
        if (project && state.view !== 'library') startIn(project.id);
        return project;
      },
      renameProject: (id, name) => saveProject({ id, name }),
      removeProject: id => deleteProject(id),
      removeTalk: talk => {
        if (busy()) throw new Error(HELD);
        return removeConversation(talk.item);
      },
      saveTalk: (talk, change) => saveConversation(talk.item, change),
      previewMove: (talk, project) => previewTakes(talk.item, project),
    },
  });

  /** A project made or renamed (projects/save). Renamed, it keeps its place, as on the server. */
  function saveProject({ id = null, name }) {
    return work(async () => {
      const { project } = await (await api('projects/save', { ...(id ? { id } : {}), name })).json();
      state.projects = state.projects.some(item => item.id === project.id)
        ? state.projects.map(item => (item.id === project.id ? project : item))
        : state.projects.concat(project);
      render();
      onChange();
      return project;
    });
  }
  /** Deleting a project keeps its conversations: they go to « Sans projet », and its bobines with them (0.6.289). */
  function deleteProject(id) {
    if (id === 'inbox') return;
    if (busy()) throw new Error(HELD);
    return work(async () => {
      const { moved = [] } = await (await api('projects/delete', { id, confirm: true })).json();
      const updated = new Map(moved.map(item => [item.id, item]));
      state.projects = state.projects.filter(item => item.id !== id);
      state.historyItems = state.historyItems.map(item => updated.get(item.id) || item);
      if (state.projectId === id) state.projectId = 'inbox';
      // The conversation set aside too (0.6.87): taken back, its next save put it in a project gone.
      if (state.aside?.projectId === id) state.aside.projectId = updated.get(state.aside.conversationId)?.projectId || 'inbox';
      render();
      onChange();
    });
  }
  /**
   * Before a move: the numbers its takes would take in the project chosen (they follow its counter), so that a change
   * of numbers does not surprise. '' when it has none, or they cannot be read (the move stays possible).
   */
  async function previewTakes(item, project) {
    try {
      const { count, first, last } = await (
        await api(`takes/preview?conversation=${encodeURIComponent(item.id)}&project=${encodeURIComponent(project)}`)
      ).json();
      if (!count) return '';
      const name = `« ${projectLabel(projects().find(entry => entry.id === project))} »`;
      return count === 1 ? `Sa prise prendra le numéro ${first} dans ${name}.` : `Ses ${count} prises prendront les numéros ${first} à ${last} dans ${name}.`;
    } catch {
      return '';
    }
  }
  /** Its name and its project, as the small window of the panel leaves them. */
  function saveConversation(item, { title, projectId }) {
    // A work began since the window opened (0.6.81): the name is kept, not the move.
    if (projectId !== (item.projectId || 'inbox') && busy()) throw new Error(HELD);
    return work(async () => {
      let saved = item;
      if (title && title !== item.title) saved = (await (await api('history/rename', { id: item.id, title })).json()).conversation;
      if (projectId !== (item.projectId || 'inbox'))
        saved = (await (await api('projects/move', { id: item.id, projectId })).json()).conversation;
      state.historyItems = state.historyItems.map(entry => (entry.id === item.id ? saved : entry));
      if (item.id === state.conversationId) {
        state.projectId = saved.projectId || 'inbox';
        setTitle(saved.title);
      }
      // The conversation set aside, moved while another is shown (0.6.87): taken back, its next save put it back in
      // the project it had left.
      if (item.id === state.aside?.conversationId) {
        state.aside.projectId = saved.projectId || 'inbox';
        state.aside.title = saved.title;
      }
      render();
      onChange();
    });
  }

  // ------------------------------------------------------------------------------------- the pastille
  $('thread-pill').onclick = () => {
    if (moving() && !panel.isOpen()) return;
    panel.open($('thread-pill'));
  };
  /** The picture of a project in the pastille: its newest take, the hatching of « Sans projet », the grid of all. */
  function paintPicture(box, kind, url) {
    const key = kind + '|' + url;
    if (box.dataset.shows === key) return;
    box.dataset.shows = key;
    box.className = 'thread-picture' + (kind === 'none' ? ' is-none' : kind === 'all' ? ' is-all' : '');
    if (kind === 'all') return box.replaceChildren(icon('grid'));
    if (!url) return box.replaceChildren();
    const image = node('img');
    image.alt = '';
    image.decoding = 'async';
    image.onerror = () => image.remove();
    image.src = url;
    box.replaceChildren(image);
  }
  function paintPill() {
    const lines = panelProjects(),
      of = id => lines.find(line => line.id === id),
      own = of(currentProject()?.id || 'inbox');
    paintPicture($('thread-picture'), own?.kind ?? 'none', own?.cover ?? '');
    const library = state.view === 'library';
    if (library && archives) {
      const chosen = archives.chosen().projects,
        one = chosen?.size === 1 ? of([...chosen][0]) : null;
      paintPicture($('library-picture'), one ? one.kind : 'all', one?.cover ?? '');
    }
    const words = library
      ? `${$('library-project-name').textContent} › ${$('library-talk-name').textContent}`
      : `${$('thread-project-name').textContent} › ${$('conversation-title').textContent}`;
    $('thread-pill').setAttribute('aria-label', 'Projet et conversation : ' + words);
  }

  /**
   * The recent conversations, at the foot of the welcome (direction-artistique.md): up to three of the project.
   * (0.6.595, maquette « Accueil · grande icône ») Three cards of a width, as wide together as the message box:
   * the picture of the conversation's last take (a box with a bubble when it has only words), its title on one
   * line cut by « … », and under it when it changed (« Il y a 2 h », « Hier »). No word « Reprendre » any more.
   * Everything opens in the Chat.
   */
  function renderResume() {
    const project = currentProject()?.id || 'inbox',
      // The one shown is left out, unless the welcome is what shows of it (0.6.103).
      recent = (state.saveHistory ? state.historyItems || [] : [])
        .filter(item => (item.projectId || 'inbox') === project && (item.id !== state.conversationId || !$('welcome').hidden))
        .sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''))
        .slice(0, 3);
    $('resume-list').replaceChildren(
      ...recent.map(item => {
        const open = node('button', 'resume-item'),
          said = shortDate(item.updatedAt || item.createdAt),
          date = said.charAt(0).toUpperCase() + said.slice(1),
          title = node('span', 'resume-title', item.title),
          words = node('span', 'resume-words');
        open.type = 'button';
        words.append(title, node('span', 'resume-date', date));
        open.append(resumePicture(item), words);
        open.setAttribute('aria-label', `${item.title}, ${date}`);
        // (0.6.582) A title cut by « … » (moodix.css) says itself whole in the bubble; one shown whole, none.
        // Read as the pointer or the focus comes, before the bubble of the page (help-tips.mjs) looks.
        const tip = () => {
          if (title.scrollWidth > title.clientWidth) open.dataset.tip = item.title;
          else delete open.dataset.tip;
        };
        open.addEventListener('pointerover', tip);
        open.addEventListener('focusin', tip);
        open.onclick = () => openConversation(item.id);
        open.disabled = !!moving();
        return open;
      }),
    );
    $('resume').hidden = !recent.length;
  }
  /** The picture of a card: the cover of the conversation, or a bubble when it has none (only words, or lost). */
  function resumePicture(item) {
    const bubble = () => {
      const box = node('span', 'resume-thumb is-words');
      box.append(icon('bubble'));
      return box;
    };
    if (!item.previewUrl) return bubble();
    const picture = node('img', 'resume-thumb');
    picture.alt = '';
    picture.loading = 'lazy';
    picture.decoding = 'async';
    // Nothing to show after all (a video without its thumbnail yet: an empty answer): the bubble in its place.
    picture.onerror = () => picture.replaceWith?.(bubble());
    picture.src = item.previewUrl;
    return picture;
  }
  /**
   * What the bar says, as the page is now. The panel open stays open and says it too (a save during a work, while the
   * user goes about, 0.6.81; a name changed in it); it closes when the page or the conversation open changes.
   */
  let seen = '';
  function render() {
    const now = (state.view || 'chat') + '|' + (state.conversationId || '');
    if (now !== seen) {
      seen = now;
      panel.close();
    }
    renderResume();
    const name = projectLabel(currentProject());
    $('thread-project-name').textContent = name;
    // (0.6.600) The Studio and the Bobine are one page, « Studio » (#atelier): the creation at the left, the screen,
    // the takes at the right, the bobine under them.
    $('atelier').hidden = state.view !== 'studio';
    // (0.6.937) One pastille: the conversation open in the Chat and the Studio, what the filters show in the Archives.
    const library = state.view === 'library';
    $('thread').hidden = library;
    $('library-thread').hidden = !library;
    document.body.dataset.view = state.view || 'chat';
    paintPill();
    panel.repaint();
    void readTakes();
    sync();
  }
  /**
   * The bar greyed: never by a work (0.6.81); for the 2 to 3 s Moodix AI sets the Studio, the reason said; as the page
   * ends (an update, « Fermer »). (0.6.942) Never by what holds the page for an instant (the conversation kept as the
   * Archives open or as another one does, a message leaving, a project being saved): its tabs and its pastille went
   * out to 46 % and came back, at each of them. What is pressed in it meanwhile waits for its end (app.js, goTo).
   */
  function sync() {
    const setting = Boolean(state.studio?.settingUp?.()),
      held = setting || Boolean(state.updating || state.closingApp);
    for (const control of document.querySelectorAll('#thread-pill,#chat-open,#studio-open,#library-open')) {
      control.disabled = held;
      if (!control.dataset) continue;
      if (setting) control.dataset.heldTip ??= control.dataset.tip ?? '';
      if (setting) control.dataset.tip = 'Moodix AI règle le Studio…';
      else if (control.dataset.heldTip !== undefined) {
        if (control.dataset.heldTip) control.dataset.tip = control.dataset.heldTip;
        else delete control.dataset.tip;
        delete control.dataset.heldTip;
      }
    }
  }
  async function refresh() {
    const result = await (await api('projects')).json();
    state.projects = result.projects;
    render();
  }
  return {
    render,
    refresh,
    sync,
    /** (0.6.942) Whether something holds the page now, be it for an instant (app.js, goTo). */
    held: () => Boolean(moving()),
    renderResume,
    /** (0.6.937) The Archives choose with the panel (library.mjs, threadChoice). */
    useArchives: choice => {
      archives = choice;
    },
    /** (0.6.937) The takes changed (one made, one deleted): read again for the pastille and the panel. */
    takesChanged: () => void readTakes({ now: true }),
    closePanel: () => panel.close(),
  };
}
