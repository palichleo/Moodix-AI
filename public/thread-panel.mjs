/**
 * (0.6.937, maquette « la barre du haut », 14/12) Le panneau du projet et de la conversation : sous la pastille de la
 * barre, à 6 px, aligné sur son bord gauche ; 820 × 452, de hauteur fixe (il ne saute jamais quand on change de
 * projet). En haut la recherche, qui filtre les deux colonnes ; à gauche les projets (« Tous les projets », « Sans
 * projet », puis chacun, du plus récent), à droite les conversations du projet montré ; en bas, fixés sur une bande à
 * peine plus claire, « Nouveau projet » et « Nouvelle conversation ». Seules les listes défilent, et s'effacent en
 * fondu. Derrière, sous la barre, un voile : un clic dessus ferme, Échap aussi.
 *
 * Au survol ou au clavier, des outils remplacent la date et le nombre d'une rangée : une conversation se renomme ou se
 * déplace (la roue, une petite fenêtre à droite du panneau : son nom, « DÉPLACER VERS », la ligne des nouveaux numéros,
 * Annuler · Enregistrer — la règle du 16/11) et se supprime ; un projet se renomme sur place (le crayon) et se
 * supprime. La corbeille remplace la rangée par sa question : Garder · Supprimer.
 *
 * Ce qu'il montre et ce que fait un clic viennent de `host` (project-navigation.mjs) : la même pièce dans le Chat, le
 * Studio et les Archives.
 */
const WIDTH = 820,
  HEIGHT = 452,
  POP = 300,
  MARGIN = 8,
  GAP = 6;

export function setupThreadPanel({ node, icon, host, view = globalThis }) {
  /** Ce qui est ouvert : { box, veil, anchor, browsed, query, lists, pop, editing, asking }. */
  let shown = null;
  const page = () => view.document;

  function button(cls, label, run, symbol = '') {
    const element = node('button', cls);
    element.type = 'button';
    if (symbol) element.append(icon(symbol));
    if (label) element.append(node('span', 'thread-row-name', label));
    element.onclick = run;
    return element;
  }
  /** Un outil de rangée : 28 × 28, son nom dans la bulle. */
  function tool(label, symbol, run, why = '') {
    const element = node('button', 'thread-tool');
    element.type = 'button';
    element.append(icon(symbol));
    element.setAttribute('aria-label', label);
    element.dataset.tip = why || label;
    element.disabled = Boolean(why) || host.locked();
    element.onclick = event => {
      event?.stopPropagation();
      run();
    };
    return element;
  }
  /** La petite image d'une rangée : une prise, les hachures de « Projet par défaut », la grille de « Tous les projets ». */
  function picture(kind, url, cls = 'thread-picture') {
    const box = node('span', cls + (kind === 'none' ? ' is-none' : kind === 'all' ? ' is-all' : ''));
    box.setAttribute('aria-hidden', 'true');
    if (kind === 'all') box.append(icon('grid'));
    else if (url && !broken.has(url)) box.append(imageOf(url));
    return box;
  }
  /**
   * Les images des listes, gardées tant que le panneau est ouvert et reprises à chaque dessin (une lettre de la
   * recherche, un projet choisi) : ni rechargées ni décodées de nouveau, aucune ne clignote. `taken` : combien de
   * chacune le dessin en cours a déjà prises (une même prise peut être deux fois à l'écran). Hors d'un dessin des listes
   * (la petite fenêtre), une neuve. Une image illisible n'est plus remise, jusqu'à la fermeture.
   */
  let images = new Map(),
    taken = null,
    broken = new Set();
  function imageOf(url) {
    const at = taken?.get(url) ?? 0,
      kept = taken ? images.get(url)?.[at] : null;
    if (taken) taken.set(url, at + 1);
    if (kept) return kept;
    const image = node('img');
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.onerror = () => {
      broken.add(url);
      image.remove();
    };
    image.src = url;
    if (taken) {
      if (!images.has(url)) images.set(url, []);
      images.get(url).push(image);
    }
    return image;
  }
  const said = text => String(text ?? '');
  const plain = text =>
    said(text)
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase();
  const found = (text, query) => !query || plain(text).includes(plain(query).trim());

  // ------------------------------------------------------------------------------------------------ les rangées
  /** Une rangée de projet : son image, son nom, son nombre ; le crayon et la corbeille, sauf « Tous » et « Projet par défaut ». */
  function projectRow(project) {
    const key = 'p:' + project.id,
      row = node('div', 'thread-row is-project');
    row.dataset.key = key;
    if (shown.asking?.key === key) return askRow(row, project.label, () => host.removeProject(project.id));
    const on = project.id === shown.browsed || host.projectOn?.(project.id);
    if (shown.editing?.key === key) {
      row.append(fieldRow(project, on));
      row.classList.add('is-active');
      return row;
    }
    const pick = node('button', 'thread-row-pick' + (on ? ' is-on' : ''));
    pick.type = 'button';
    pick.append(
      picture(project.kind, project.cover),
      node('span', 'thread-row-name' + (project.kind === 'none' ? ' is-none' : ''), project.label),
      node('span', 'thread-row-meta', project.count == null ? '' : String(project.count)),
    );
    pick.setAttribute('aria-pressed', String(Boolean(on)));
    pick.disabled = host.locked();
    pick.onclick = event => {
      const browsed = host.pickProject(project.id, { add: Boolean(event?.ctrlKey || event?.metaKey) });
      shown.browsed = browsed ?? project.id;
      paint({ focus: key });
    };
    row.append(pick);
    if (project.kind === 'project') {
      const tools = node('span', 'thread-row-tools');
      tools.append(
        tool('Renommer', 'edit', () => {
          shown.editing = { key, id: project.id, name: project.name };
          paint({ focus: key });
        }),
        tool('Supprimer', 'trash', () => ask(key), host.held()),
      );
      row.append(tools);
    }
    return row;
  }
  /** Le nom d'un projet dans un champ, sur place (le crayon), ou celui d'un projet nouveau : Entrée enregistre, Échap annule. */
  function fieldRow(project, on = true) {
    const box = node('div', 'thread-row-pick is-editing' + (on ? ' is-on' : '')),
      field = node('input', 'thread-field');
    field.type = 'text';
    field.maxLength = 80;
    field.autocomplete = 'off';
    field.value = project?.name ?? '';
    field.setAttribute('aria-label', project ? 'Nom du projet' : 'Nom du nouveau projet');
    let done = false;
    const finish = async keep => {
      if (done) return;
      done = true;
      const name = field.value.trim().replace(/\s+/g, ' '),
        editing = shown?.editing;
      if (!editing) return;
      shown.editing = null;
      if (keep && name && name !== (project?.name ?? '')) {
        try {
          const made = await (project ? host.renameProject(project.id, name) : host.createProject(name));
          if (!shown) return;
          if (!project && made?.id) shown.browsed = made.id;
          paint({ focus: 'p:' + (project?.id ?? made?.id) });
          return;
        } catch (error) {
          host.say?.(error.message);
        }
      }
      if (shown) paint({ focus: project ? 'p:' + project.id : 'new-project' });
    };
    field.onkeydown = event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void finish(true);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        void finish(false);
      }
    };
    field.onblur = () => void finish(true);
    box.append(picture(project ? project.kind : 'project', project?.cover ?? ''), field);
    shown.field = field;
    return box;
  }
  /** Une rangée de conversation : ses trois dernières prises, son nom, (« Tous les projets ») son projet, sa date, son nombre. */
  function talkRow(talk, all) {
    const key = 'c:' + talk.id,
      row = node('div', 'thread-row is-talk');
    row.dataset.key = key;
    if (shown.asking?.key === key) return askRow(row, talk.title, () => host.removeTalk(talk));
    const on = host.talkOn(talk.id),
      pick = node('button', 'thread-row-pick' + (on ? ' is-on' : '')),
      trio = node('span', 'thread-trio'),
      meta = node('span', 'thread-row-meta');
    pick.type = 'button';
    trio.setAttribute('aria-hidden', 'true');
    for (const url of talk.thumbs.slice(0, 3)) trio.append(picture('take', url, 'thread-trio-picture'));
    if (all) meta.append(node('span', 'thread-row-place', talk.projectLabel));
    meta.append(node('span', 'thread-row-date', talk.date), node('span', 'thread-row-count', talk.count == null ? '' : String(talk.count)));
    const name = node('span', 'thread-row-name', talk.title);
    pick.append(trio, name, meta);
    if (on) pick.setAttribute('aria-current', 'true');
    pick.disabled = host.locked();
    pick.addEventListener('pointerover', () => {
      if (name.scrollWidth > name.clientWidth + 1) pick.dataset.tip = talk.title;
      else delete pick.dataset.tip;
    });
    pick.onclick = event => {
      if (host.pickTalk(talk, { add: Boolean(event?.ctrlKey || event?.metaKey) })) close();
      else paint({ focus: key });
    };
    row.append(pick);
    if (talk.editable) {
      const tools = node('span', 'thread-row-tools');
      tools.append(
        tool('Renommer ou déplacer', 'settings', () => openPop(talk)),
        tool('Supprimer', 'trash', () => ask(key), host.held()),
      );
      row.append(tools);
    }
    if (shown.pop?.talk.id === talk.id) row.classList.add('is-active');
    return row;
  }
  /** La rangée remplacée par sa question : « Supprimer « … » ? », Garder · Supprimer. */
  function askRow(row, name, run) {
    row.classList.add('is-asking');
    const garder = node('button', 'thread-ask-keep', 'Garder'),
      go = node('button', 'thread-ask-go', 'Supprimer');
    garder.type = go.type = 'button';
    garder.onclick = () => {
      shown.asking = null;
      paint({ focus: row.dataset.key });
    };
    go.onclick = async () => {
      if (go.disabled) return;
      go.disabled = garder.disabled = true;
      try {
        await run();
        if (!shown) return;
        shown.asking = null;
        paint();
      } catch (error) {
        host.say?.(error.message);
        if (!shown) return;
        shown.asking = null;
        paint({ focus: row.dataset.key });
      }
    };
    row.append(node('span', 'thread-ask-words', `Supprimer « ${name} » ?`), garder, go);
    row.onkeydown = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      garder.onclick();
    };
    return row;
  }
  function ask(key) {
    closePop();
    shown.asking = { key };
    paint({ focus: key, ask: true });
  }

  // ------------------------------------------------------------------------------------------------ le dessin
  /** Les deux listes, d'après la recherche et le projet montré ; le focus remis sur ce qui l'avait. */
  function paint({ focus = null, ask: asking = false } = {}) {
    if (!shown) return;
    const { lists, title, query } = shown,
      held = focus ?? page()?.activeElement?.closest?.('.thread-row')?.dataset.key ?? null,
      tops = [lists.projects.scrollTop, lists.talks.scrollTop];
    shown.field = null;
    taken = new Map();
    const projects = host.projects();
    if (!projects.some(project => project.id === shown.browsed)) shown.browsed = host.browsedAtFirst();
    const rows = projects.filter(project => project.kind === 'all' || found(project.label, query)).map(projectRow);
    if (shown.editing?.key === 'new-project') {
      const row = node('div', 'thread-row is-project is-active');
      row.dataset.key = 'new-project';
      row.append(fieldRow(null));
      // Sous « Projet par défaut », où viennent les projets du plus récent au plus ancien.
      rows.splice(Math.min(2, rows.length), 0, row);
    }
    lists.projects.replaceChildren(...rows);
    const all = shown.browsed === 'all',
      talks = host.conversations(shown.browsed).filter(talk => found(talk.title, query));
    title.textContent = all ? 'Toutes les conversations' : 'Conversations de ' + (projects.find(project => project.id === shown.browsed)?.label ?? '');
    lists.talks.replaceChildren(...talks.map(talk => talkRow(talk, all)));
    taken = null;
    shown.empty.hidden = talks.length > 0;
    [lists.projects.scrollTop, lists.talks.scrollTop] = tops;
    shown.foot.newProject.disabled = host.locked();
    shown.foot.newTalk.disabled = host.locked();
    if (shown.field) return void shown.field.focus({ preventScroll: false });
    if (!held) return;
    const row = [...(shown.box.querySelectorAll?.('.thread-row') ?? [])].find(item => item.dataset.key === held);
    const target = asking ? row?.querySelector('.thread-ask-keep') : row?.querySelector('.thread-row-pick');
    if (held === 'new-project') shown.foot.newProject.focus();
    else (target ?? null)?.focus({ preventScroll: false });
  }

  // ------------------------------------------------------------------------------------------------ la petite fenêtre
  /**
   * « Renommer ou déplacer » (la roue d'une conversation) : à droite du panneau, à sa hauteur ; sous 1 144 px de large,
   * où elle ne tient plus à côté, sur la colonne des conversations, contre le bord droit du panneau. Son nom dans un
   * champ, prêt à être changé ; « DÉPLACER VERS » et les projets, l'actuel coché. Choisir un autre projet ne déplace pas
   * encore : la ligne des nouveaux numéros vient sous la liste (règle du 16/11), puis Annuler · Enregistrer.
   */
  function openPop(talk) {
    closePop();
    shown.asking = null;
    const box = node('div', 'thread-pop'),
      field = node('input', 'thread-field is-large'),
      list = node('div', 'thread-pop-list'),
      line = node('p', 'thread-pop-line'),
      foot = node('div', 'thread-pop-foot'),
      cancel = node('button', 'thread-pop-cancel', 'Annuler'),
      save = node('button', 'thread-pop-save', 'Enregistrer');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Renommer ou déplacer « ' + talk.title + ' »');
    field.type = 'text';
    field.maxLength = 120;
    field.autocomplete = 'off';
    field.value = talk.title;
    field.setAttribute('aria-label', 'Nom de la conversation');
    cancel.type = save.type = 'button';
    line.hidden = true;
    line.setAttribute('role', 'status');
    foot.append(cancel, save);
    const pop = { box, talk, project: talk.projectId, field, list, line, foot, save };
    shown.pop = pop;
    const held = host.held();
    const paintList = () => {
      list.replaceChildren(
        ...host
          .projects()
          .filter(project => project.kind !== 'all')
          .map(project => {
            const on = project.id === pop.project,
              choice = node('button', 'thread-row-pick' + (on ? ' is-on' : ''));
            choice.type = 'button';
            choice.setAttribute('role', 'radio');
            choice.setAttribute('aria-checked', String(on));
            const tick = icon('check');
            tick.classList.add('thread-pop-tick');
            choice.append(picture(project.kind, project.cover), node('span', 'thread-row-name' + (project.kind === 'none' ? ' is-none' : ''), project.label), tick);
            choice.disabled = Boolean(held);
            if (held) choice.dataset.tip = held;
            choice.onclick = () => {
              pop.project = project.id;
              paintList();
              void sayNumbers();
              sayFoot();
              choice.isConnected ? choice.focus() : list.querySelector('[aria-checked="true"]')?.focus();
            };
            return choice;
          }),
      );
    };
    /** La ligne des numéros que ses prises prendraient dans le projet choisi (lib/takes.mjs, takes/preview). */
    async function sayNumbers() {
      line.hidden = true;
      const project = pop.project;
      if (project === talk.projectId) return;
      const words = await host.previewMove(talk, project);
      if (shown?.pop !== pop || pop.project !== project || !words) return;
      line.textContent = words;
      line.hidden = false;
    }
    const changed = () => field.value.trim() !== talk.title || pop.project !== talk.projectId;
    const sayFoot = () => {
      foot.hidden = !changed();
      save.disabled = !field.value.trim();
    };
    field.oninput = sayFoot;
    field.onkeydown = event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (changed()) save.click();
        else closePop({ refocus: true });
      }
    };
    cancel.onclick = () => closePop({ refocus: true });
    save.onclick = async () => {
      if (save.disabled) return;
      save.disabled = cancel.disabled = true;
      try {
        await host.saveTalk(talk, { title: field.value.trim().replace(/\s+/g, ' '), projectId: pop.project });
        if (!shown) return;
        closePop();
        paint({ focus: 'c:' + talk.id });
      } catch (error) {
        line.textContent = error.message;
        line.hidden = false;
        save.disabled = cancel.disabled = false;
      }
    };
    box.onkeydown = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closePop({ refocus: true });
    };
    if (held) {
      line.textContent = held;
      line.hidden = false;
    }
    paintList();
    sayFoot();
    box.append(field, node('span', 'thread-title', 'Déplacer vers'), list, line, foot);
    show(box);
    placePop();
    paint();
    field.focus();
    field.select();
  }
  function placePop() {
    const pop = shown?.pop;
    if (!pop) return;
    const panel = shown.box.getBoundingClientRect(),
      width = view.innerWidth ?? 1280,
      height = view.innerHeight ?? 800,
      size = pop.box.getBoundingClientRect(),
      beside = panel.right + MARGIN + POP <= width - MARGIN,
      left = beside ? panel.right + MARGIN : panel.right - POP - MARGIN,
      top = beside ? panel.top : panel.top + MARGIN;
    pop.box.dataset.side = beside ? 'right' : 'over';
    Object.assign(pop.box.style, {
      left: Math.round(Math.max(MARGIN, left)) + 'px',
      top: Math.round(Math.max(MARGIN, Math.min(top, height - size.height - MARGIN))) + 'px',
    });
  }
  function closePop({ refocus = false } = {}) {
    const pop = shown?.pop;
    if (!pop) return;
    shown.pop = null;
    hide(pop.box);
    pop.box.remove();
    paint({ focus: refocus ? 'c:' + pop.talk.id : null });
  }

  // ------------------------------------------------------------------------------------------------ ouvrir, fermer
  function show(element) {
    page().body.append(element);
    try {
      element.setAttribute('popover', 'manual');
      element.showPopover?.();
    } catch {
      // Sans « popover » : posé au-dessus de la page par son z-index (moodix.css).
    }
  }
  function hide(element) {
    try {
      if (element.matches?.(':popover-open')) element.hidePopover();
    } catch {
      // Déjà hors de la couche du dessus.
    }
  }
  /** Sous la pastille, à 6 px, sur son bord gauche ; 820 × 452, ou ce que la fenêtre laisse. */
  function place() {
    const { box, veil, anchor } = shown,
      at = anchor.getBoundingClientRect(),
      bar = page().getElementById?.('top')?.getBoundingClientRect?.() ?? at,
      width = view.innerWidth ?? 1280,
      height = view.innerHeight ?? 800,
      wide = Math.min(WIDTH, width - 2 * MARGIN),
      top = at.bottom + GAP,
      high = Math.max(260, Math.min(HEIGHT, height - top - MARGIN));
    Object.assign(box.style, {
      left: Math.round(Math.max(MARGIN, Math.min(at.left, width - wide - MARGIN))) + 'px',
      top: Math.round(top) + 'px',
      width: Math.round(wide) + 'px',
      height: Math.round(high) + 'px',
    });
    veil.style.top = Math.round(bar.bottom) + 'px';
    placePop();
  }
  function open(anchor) {
    if (shown) return close({ refocus: true });
    if (host.locked()) return;
    const box = node('div', 'thread-panel'),
      veil = node('div', 'thread-veil'),
      search = node('label', 'thread-search'),
      field = node('input', 'thread-search-words'),
      columns = node('div', 'thread-columns'),
      left = node('div', 'thread-column is-projects'),
      right = node('div', 'thread-column is-talks'),
      title = node('span', 'thread-title'),
      lists = { projects: node('div', 'thread-list'), talks: node('div', 'thread-list') },
      empty = node('p', 'thread-empty', 'Aucune conversation'),
      band = node('div', 'thread-foot'),
      newProject = button('thread-new', 'Nouveau projet', () => {
        closePop();
        shown.asking = null;
        shown.editing = { key: 'new-project' };
        paint();
      }),
      newTalk = button('thread-new', 'Nouvelle conversation', () => {
        const project = shown.browsed;
        close();
        host.newTalk(project);
      });
    for (const add of [newProject, newTalk]) {
      const mark = node('span', 'thread-new-box');
      mark.setAttribute('aria-hidden', 'true');
      mark.append(icon('plus'));
      add.prepend(mark);
    }
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Projets et conversations');
    field.type = 'search';
    field.autocomplete = 'off';
    field.placeholder = 'Chercher un projet ou une conversation';
    field.setAttribute('aria-label', 'Chercher un projet ou une conversation');
    search.append(icon('search'), field);
    left.append(node('span', 'thread-title', 'Projets'), lists.projects);
    right.append(title, lists.talks, empty);
    columns.append(left, right);
    band.append(newProject, newTalk);
    box.append(search, columns, band);
    veil.setAttribute('aria-hidden', 'true');
    veil.onclick = () => close();
    shown = {
      box,
      veil,
      anchor,
      title,
      lists,
      empty,
      foot: { newProject, newTalk },
      browsed: host.browsedAtFirst(),
      query: '',
      pop: null,
      editing: null,
      asking: null,
      field: null,
    };
    field.oninput = () => {
      shown.query = field.value;
      paint({ focus: null });
      field.focus();
    };
    box.addEventListener('keydown', keys);
    show(veil);
    show(box);
    anchor.setAttribute('aria-expanded', 'true');
    place();
    paint();
    field.focus();
    page().addEventListener('pointerdown', beside, true);
    view.addEventListener?.('resize', place);
    host.opened?.();
  }
  /** Un appui hors du panneau et de sa petite fenêtre (la barre comprise) ferme tout ; sur la pastille, elle s'en charge. */
  function beside(event) {
    if (!shown) return;
    const target = event.target;
    if (shown.box.contains(target) || shown.pop?.box.contains(target) || shown.anchor.contains(target)) return;
    if (target?.closest?.('.help-bubble')) return;
    close();
  }
  /** Échap ferme ce qui est le plus haut ; les flèches vont d'une rangée à l'autre dans une colonne. */
  function keys(event) {
    if (!shown) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (shown.asking) {
        const key = shown.asking.key;
        shown.asking = null;
        return paint({ focus: key });
      }
      return close({ refocus: true });
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const list = event.target?.closest?.('.thread-list');
    if (!list || event.target.matches?.('input')) return;
    const picks = [...list.querySelectorAll('.thread-row-pick:not(:disabled):not(.is-editing)')];
    if (!picks.length) return;
    event.preventDefault();
    const at = picks.indexOf(event.target),
      step = event.key === 'ArrowDown' ? 1 : -1;
    picks[at === -1 ? 0 : Math.max(0, Math.min(picks.length - 1, at + step))].focus();
  }
  function close({ refocus = false } = {}) {
    if (!shown) return;
    const { box, veil, anchor, pop } = shown;
    shown = null;
    images = new Map();
    broken = new Set();
    for (const element of [pop?.box, box, veil]) {
      if (!element) continue;
      hide(element);
      element.remove();
    }
    anchor.setAttribute('aria-expanded', 'false');
    page().removeEventListener('pointerdown', beside, true);
    view.removeEventListener?.('resize', place);
    if (refocus) anchor.focus?.();
  }
  return {
    open,
    close,
    isOpen: () => Boolean(shown),
    /** Ce qu'il montre a changé (une prise faite, un nom changé ailleurs) : redessiné, rien de ce qu'on y fait n'est perdu. */
    repaint: () => {
      if (shown && !shown.editing && !shown.pop) paint();
    },
  };
}
