import { poserProjets } from './fenetre/projets.mjs';
import { memoireDuServeur } from './memoire/serveur.mjs';

/**
 * The name a project is shown with. The conversations outside any project are « Default project »
 * (0.6.0), whatever the stored name of their group (« Conversations » before): nothing is renamed
 * in the data.
 */
export const projectLabel = project => (!project || project.id === 'inbox' ? 'Default project' : project.name);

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

/** (0.6.937) The newest take of a project, among those of its conversations (`/api/takes/conversations`). */
export const newestTake = (conversations, takes) => conversations.map(item => takes.get(item.id)?.last ?? '').reduce((a, b) => (b > a ? b : a), '');

/**
 * What the page knows and does of its projects and its conversations, for the panel under the folder of the bar
 * (fenetre/projets.mjs): their lists, rename, move (the numbers its takes would take said first, 16/11), delete, make.
 * And the three recent conversations of the welcome.
 */
export function setupProjectNavigation({
  $,
  state,
  node,
  icon,
  api,
  openConversation,
  removeConversation,
  setTitle = () => {},
  onChange = () => {},
  onBusy = () => {},
  // (21/12) The bar drawn again: its tabs follow the conversation of the page (fenetre/barre.mjs).
  onRender = () => {},
  // (21/12) A new conversation in a project, in a new tab (fenetre/barre.mjs); what a conversation says, as in its tab.
  newTab = () => {},
  says = () => ({ signe: '', vignette: '' }),
  // (21/12) A conversation moved, a project deleted: the tabs follow (fenetre/barre.mjs).
  onMoved = () => {},
  onProjectGone = () => {},
  // Why a move or a deletion is refused now, said where it is refused (0.6.81).
  notice = () => {},
}) {
  let working = false;
  /**
   * Going from page to page, from a conversation or a project to another (0.6.81): never held by a
   * work of Axolithe or of the Studio (its conversation keeps it, the miniature shows it); only by what
   * changes the page itself, and by the few seconds Axolithe sets the Studio on screen.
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
  // server refuses while a generation runs or Axolithe answers).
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
    // (21/12) Toutes celles mises de côté (state.asides, plusieurs à la fois).
    for (const aside of state.asides?.values() ?? [])
      if (aside?.conversationId && !result.some(item => item.id === aside.conversationId))
        result.push({
          id: aside.conversationId,
          title: aside.title || 'Conversation mise de côté',
          projectId: aside.projectId || 'inbox',
          temporary: true,
        });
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
    panel.redessiner();
    // (21/12) The pictures of the tabs too.
    onRender();
  }

  // ------------------------------------------------------------------------------------- the panel
  /** The projects of the panel: « Default project », then the one with the newest take first. */
  function panelProjects() {
    const groups = projectGroups(projects(), entries()).map(group => ({ ...group, newest: newestTake(group.conversations, takes) })),
      others = groups.filter(group => group.id !== 'inbox');
    const own = groups.filter(group => group.id === 'inbox'),
      // Empty, it goes last: its « + » stays, not a bare name on top.
      full = own[0]?.conversations.length || works.travaux.length;
    return [
      ...(full ? own : []),
      ...others.filter(group => group.newest).sort((a, b) => b.newest.localeCompare(a.newest)),
      ...others.filter(group => !group.newest).reverse(),
      ...(full ? [] : own),
    ].map(group => ({ id: group.id, nom: projectLabel(group), defaut: group.id === 'inbox', dossier: group.id === 'inbox' ? (works.travaux.length ? works.path : '') : group.workspace || '' }));
  }
  /** The conversations of a project. */
  function panelTalks(project) {
    return (projectGroups(projects(), entries()).find(group => group.id === project)?.conversations ?? [])
      .filter(item => !item.temporary || (item.title && item.title !== 'Nouvelle conversation' && item.title !== 'Nouveau chat'))
      .map(item => ({
        id: item.id,
        nom: item.title,
        projet: project,
        // (21/12, décision 18) Its last activity. (The one of the page, not saved yet: active now.)
        quand: item.updatedAt || item.createdAt || (item.temporary ? new Date().toISOString() : ''),
        tenue: Boolean(item.temporary) || !state.saveHistory,
      }));
  }
  const listed = id => state.historyItems.find(item => item.id === id);
  /** The folders where the agent worked in no project (/api/agent/travaux), those not made a project yet. */
  let works = { path: '', travaux: [] };
  async function readWorks() {
    try {
      const { path = '', travaux = [] } = await (await api('agent/travaux')).json();
      works = { path, travaux: travaux.filter(item => !item.project) };
      panel.redessiner();
    } catch {
      // Without them, the panel shows no folder there.
    }
  }
  /** The folder of each project, as it is now: it is chosen in the Chat, not here. */
  async function readFolders() {
    const known = state.projects;
    try {
      const { projects: now } = await (await api('projects')).json();
      // (Changed meanwhile: this answer is older than what is shown.)
      if (!Array.isArray(now) || state.projects !== known || JSON.stringify(now) === JSON.stringify(known)) return;
      state.projects = now;
      panel.redessiner();
    } catch {
      // Those known until then.
    }
  }
  const memoire = memoireDuServeur(api);
  const panel = poserProjets({
    tenu: () => Boolean(moving()),
    refus: () => (busy() ? HELD : ''),
    dire: text => notice(text),
    // Sans historique, rien n'est gardé où chercher.
    chercher: mots => (state.saveHistory ? memoire.chercher(mots) : Promise.resolve([])),
    montre: () => (void readTakes({ now: true }), void readWorks(), void readFolders()),
    projets: panelProjects,
    conversations: panelTalks,
    travaux: () => works.travaux.map(item => ({ dossier: item.folder, dit: item.about || '', chemin: item.path })),
    dit: id => {
      const said = says(id);
      return { ...said, vignette: said.vignette || listed(id)?.previewUrl || '' };
    },
    // The conversation of the open tab, lit; a click opens one in its tab (or goes to it), from the Archives too.
    ouverte: id => id === state.conversationId,
    ouvrir: id => openConversation(id),
    commencer: project => newTab(project),
    creer: name => saveProject({ name }),
    nommerProjet: (id, name) => saveProject({ id, name }),
    supprimerProjet: id => deleteProject(id),
    enProjet: async folder => {
      const { project } = await work(async () => (await api('agent/travaux/projet', { folder })).json());
      await Promise.all([refresh(), readWorks()]);
      return project;
    },
    supprimer: id => {
      if (busy()) throw new Error(HELD);
      return removeConversation(listed(id));
    },
    nommer: rename,
    deplacer: (id, project) => saveConversation(listed(id), { projectId: project }),
    numeros: (id, project) => previewTakes(listed(id), project),
  });
  function rename(id, title) {
    const item = listed(id);
    return item ? saveConversation(item, { title }) : Promise.resolve();
  }

  /** A project made or renamed (projects/save). Renamed, it keeps its place, as on the server. */
  function saveProject({ id = null, name }) {
    return work(async () => {
      const { project } = await (await api('projects/save', { ...(id ? { id } : {}), name })).json();
      state.projects = state.projects.some(item => item.id === project.id)
        ? state.projects.map(item => (item.id === project.id ? { ...item, ...project } : item))
        : state.projects.concat(project);
      render();
      onChange();
      return project;
    });
  }
  /** Deleting a project keeps its conversations: they go to « Default project », and its bobines with them (0.6.289). */
  function deleteProject(id) {
    if (id === 'inbox') return;
    if (busy()) throw new Error(HELD);
    return work(async () => {
      const { moved = [] } = await (await api('projects/delete', { id, confirm: true })).json();
      const updated = new Map(moved.map(item => [item.id, item]));
      state.projects = state.projects.filter(item => item.id !== id);
      projetParti(id, updated);
      render();
      onChange();
    });
  }
  /** Un projet n'est plus là : ce que la page tient de lui (onglets, brouillon, conversations de côté) va dans « Default project ». */
  function projetParti(id, updated = new Map()) {
    onProjectGone(id);
    state.historyItems = (state.historyItems ?? []).map(item => updated.get(item.id) || (item.projectId === id ? { ...item, projectId: 'inbox' } : item));
    if (state.projectId === id) state.projectId = 'inbox';
    // The conversation set aside too (0.6.87): taken back, its next save put it in a project gone.
    // (21/12) Chacune de celles mises de côté.
    for (const aside of state.asides?.values() ?? [])
      if (aside.projectId === id) aside.projectId = updated.get(aside.conversationId)?.projectId || 'inbox';
  }
  /** Les projets tels que le serveur vient de les dire : une autre fenêtre en a créé, renommé ou supprimé un. */
  function recevoir(liste) {
    const partis = (state.projects ?? []).filter(projet => projet.id !== 'inbox' && !liste.some(un => un.id === projet.id));
    state.projects = liste;
    for (const { id } of partis) projetParti(id);
    render();
    onChange();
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
  /** Its new name, its new project. */
  function saveConversation(item, { title = item.title, projectId = item.projectId || 'inbox' }) {
    // A work began since the menu opened (0.6.81): the name is kept, not the move.
    if (projectId !== (item.projectId || 'inbox') && busy()) throw new Error(HELD);
    return work(async () => {
      let saved = item;
      if (title && title !== item.title) saved = (await (await api('history/rename', { id: item.id, title })).json()).conversation;
      if (projectId !== (item.projectId || 'inbox'))
        saved = (await (await api('projects/move', { id: item.id, projectId })).json()).conversation;
      devenue(saved);
    });
  }
  /** Son nom et son projet, tels que le serveur les garde maintenant, changés d'ici ou d'une autre fenêtre. */
  function devenue({ id, title, projectId }) {
    const avant = listed(id),
      projet = projectId || 'inbox';
    if (!avant || (avant.title === title && (avant.projectId || 'inbox') === projet)) return;
    state.historyItems = state.historyItems.map(entry => (entry === avant ? { ...avant, title, projectId: projet } : entry));
    onMoved(id, projet);
    if (id === state.conversationId) {
      state.projectId = projet;
      setTitle(title);
    }
    // The conversation set aside, moved while another is shown (0.6.87): taken back, its next save put it back in
    // the project it had left.
    // (21/12) Celle-ci parmi celles mises de côté.
    const aside = state.asides?.get(id);
    if (aside) Object.assign(aside, { title, projectId: projet });
    render();
    onChange();
  }

  $('thread-pill').onclick = () => panel.ouvrir($('thread-pill'));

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
        // (0.6.582) A title cut by « … » (chat/accueil.css) says itself whole in the bubble; one shown whole, none.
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
      panel.fermer();
    }
    renderResume();
    const name = projectLabel(currentProject());
    $('thread-project-name').textContent = name;
    // (0.6.600) The Studio and the Bobine are one page, « Studio » (#atelier): the creation at the left, the screen,
    // the takes at the right, the bobine under them.
    $('atelier').hidden = state.view !== 'studio';
    document.body.dataset.view = state.view || 'chat';
    onRender();
    panel.redessiner();
    void readTakes();
    sync();
  }
  /**
   * The bar greyed: never by a work (0.6.81); for the 2 to 3 s Axolithe sets the Studio, the reason said; as the page
   * ends (an update, « Fermer »). (0.6.942) Never by what holds the page for an instant (the conversation kept as the
   * Archives open or as another one does, a message leaving, a project being saved): its tabs and its pastille went
   * out to 46 % and came back, at each of them. What is pressed in it meanwhile waits for its end (fenetre/vues.mjs, goTo).
   */
  function sync() {
    const setting = Boolean(state.studio?.settingUp?.()),
      held = setting || Boolean(state.updating || state.closingApp);
    for (const control of document.querySelectorAll('#thread-pill,#chat-open,#studio-open,#library-open,#bar-tabs button')) {
      control.disabled = held;
      if (!control.dataset) continue;
      if (setting) control.dataset.heldTip ??= control.dataset.tip ?? '';
      if (setting) control.dataset.tip = 'Axolithe règle le Studio…';
      else if (control.dataset.heldTip !== undefined) {
        if (control.dataset.heldTip) control.dataset.tip = control.dataset.heldTip;
        else delete control.dataset.tip;
        delete control.dataset.heldTip;
      }
    }
    // Les cartes de l'accueil, dessinées pendant que la page changeait (« + » depuis l'accueil), restaient grisées.
    if (!moving()) for (const card of $('resume-list').children ?? []) card.disabled = false;
  }
  async function refresh() {
    const result = await (await api('projects')).json();
    state.projects = result.projects;
    render();
  }
  return {
    render,
    refresh,
    recevoir,
    devenue,
    sync,
    /** (0.6.942) Whether something holds the page now, be it for an instant (fenetre/vues.mjs, goTo). */
    held: () => Boolean(moving()),
    renderResume,
    /** (0.6.937) The takes changed (one made, one deleted): read again for the pastille and the panel. */
    takesChanged: () => void readTakes({ now: true }),
    /** (21/12) The picture of the newest take of a conversation (its tab shows it), '' without one. */
    lastPicture: id => takes.get(id)?.thumbs?.[0] ?? '',
    rename,
  };
}
