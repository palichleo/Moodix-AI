/**
 * (21/12, les onglets en haut, étape 3) Le panneau des projets, en une colonne (maquette des onglets, captures 02 à 08) :
 * sous le dossier de la barre de la fenêtre, aligné sur sa case, 4 px sous la barre ; 420 × 440. En haut la recherche,
 * qui ne cherche que les conversations ; la liste, qui défile seule : chaque projet est une tête (chevron, nom, « + »),
 * le projet par défaut en tête ; sous un projet ouvert, ses conversations « Projet / Conversation », rangées sous des
 * intertitres (AUJOURD'HUI, CETTE SEMAINE…), ce qui sort à droite comme dans leur onglet ; les trois dernières, puis
 * « Tout voir » (21/12, Léo : « on ne devrait pas afficher toutes les conversations »). En bas, fixé : « + Nouveau
 * projet ». Plus de date ni de nombre. Derrière, sous la barre, un voile : un clic dessus ferme, Échap aussi.
 *
 * Au survol ou au clavier, des outils : un projet se renomme sur place (le crayon) et se supprime ; une conversation se
 * renomme ou se déplace (la roue, une petite fenêtre à droite du panneau : son nom, « DÉPLACER VERS », la ligne des
 * nouveaux numéros, Annuler · Enregistrer — la règle du 16/11) et se supprime. La corbeille remplace la rangée par sa
 * question : Garder · Supprimer.
 *
 * Ce qu'il montre et ce que fait un clic viennent de `host` (project-navigation.mjs) : la même pièce dans le Chat, le
 * Studio et les Archives.
 */
import { parIntertitres } from './intertitres.mjs';

const WIDTH = 420,
  HEIGHT = 440,
  POP = 260,
  MARGIN = 8,
  GAP = 4,
  /** Les conversations montrées sous un projet ouvert, avant « Tout voir ». */
  FIRST = 3;

export function setupThreadPanel({ node, icon, host, view = globalThis }) {
  /** Ce qui est ouvert : { box, veil, anchor, list, foot, open (les projets ouverts), query, pop, editing, asking, creating }. */
  let shown = null;
  const page = () => view.document;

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
  /** La petite image d'une rangée : une prise, les hachures de « Default project », la grille de « Tous les projets ». */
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
  /** Le chevron d'un projet (il tourne d'un quart quand le projet est ouvert, moodix.css). */
  const CHEVRON = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5l3 3-3 3"/></svg>';
  /**
   * La tête d'un projet, 32 px : le chevron, son nom ; à droite son « + », toujours là ; au survol, le crayon et la
   * corbeille à sa gauche (pas pour le projet par défaut : on ne le renomme ni ne le supprime). Un clic l'ouvre ou le
   * ferme ; plusieurs peuvent être ouverts.
   */
  function projectHead(project, open) {
    const key = 'p:' + project.id,
      row = node('div', 'thread-row is-project' + (open ? ' is-open' : ''));
    row.dataset.key = key;
    if (shown.asking?.key === key) return askRow(row, project.label, () => host.removeProject(project.id));
    if (shown.editing?.key === key) {
      row.append(fieldRow(project));
      row.classList.add('is-active');
      return row;
    }
    const pick = node('button', 'thread-row-pick thread-head'),
      chevron = node('span', 'thread-chevron');
    pick.type = 'button';
    chevron.innerHTML = CHEVRON;
    chevron.setAttribute('aria-hidden', 'true');
    pick.append(chevron, node('span', 'thread-row-name', project.label));
    pick.setAttribute('aria-expanded', String(open));
    pick.onclick = () => {
      if (shown.open.has(project.id)) shown.open.delete(project.id);
      else shown.open.add(project.id);
      paint({ focus: key });
    };
    const add = tool('Nouvelle conversation dans ' + project.label, 'bar-plus', () => {
      close();
      host.newTalk(project.id);
    });
    add.classList.add('thread-add');
    row.append(pick);
    if (project.kind === 'project') {
      const tools = node('span', 'thread-row-tools');
      tools.append(
        tool('Renommer', 'bar-crayon', () => {
          shown.editing = { key, id: project.id, name: project.name };
          paint({ focus: key });
        }),
        tool('Supprimer', 'bar-corbeille', () => ask(key), host.held()),
      );
      row.append(tools);
    }
    row.append(add);
    return row;
  }
  /** Le nom d'un projet dans un champ, sur place (le crayon) : Entrée enregistre, Échap annule. */
  function fieldRow(project) {
    const box = node('div', 'thread-row-pick is-editing'),
      field = node('input', 'thread-field');
    field.type = 'text';
    field.maxLength = 80;
    field.autocomplete = 'off';
    field.value = project.name ?? '';
    field.setAttribute('aria-label', 'Nom du projet');
    let done = false;
    const finish = async keep => {
      if (done) return;
      done = true;
      const name = field.value.trim().replace(/\s+/g, ' ');
      if (!shown?.editing) return;
      shown.editing = null;
      if (keep && name && name !== (project.name ?? '')) {
        try {
          await host.renameProject(project.id, name);
        } catch (error) {
          host.say?.(error.message);
        }
      }
      if (shown) paint({ focus: 'p:' + project.id });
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
    box.append(field);
    shown.field = field;
    return box;
  }
  /**
   * Une conversation, 32 px : « Projet / Conversation » (toujours, même sous la tête de son projet ; trop long, c'est la
   * conversation qui se coupe), puis ce qui sort, comme dans son onglet. Au survol, la petite roue « Renommer ou
   * déplacer » et la corbeille prennent la place de ce qui sort. Un clic l'ouvre dans un onglet (ou va au sien).
   */
  function talkRow(talk) {
    const key = 'c:' + talk.id,
      row = node('div', 'thread-row is-talk');
    row.dataset.key = key;
    if (shown.asking?.key === key) return askRow(row, talk.title, () => host.removeTalk(talk));
    const on = host.talkOn(talk.id),
      pick = node('button', 'thread-row-pick' + (on ? ' is-on' : '')),
      name = node('span', 'thread-row-name'),
      own = node('span', 'thread-row-talk', talk.title);
    pick.type = 'button';
    name.append(node('span', 'thread-row-project', talk.projectLabel), node('span', 'thread-row-slash', '/'), own);
    pick.append(name);
    const out = host.out?.(talk.id);
    if (out) pick.append(out);
    if (on) pick.setAttribute('aria-current', 'true');
    pick.disabled = host.locked();
    pick.addEventListener('pointerover', () => {
      if (own.scrollWidth > own.clientWidth + 1) pick.dataset.tip = `${talk.projectLabel} / ${talk.title}`;
      else delete pick.dataset.tip;
    });
    pick.onclick = () => {
      if (host.pickTalk(talk)) close();
    };
    row.append(pick);
    if (talk.editable) {
      const tools = node('span', 'thread-row-tools');
      tools.append(
        tool('Renommer ou déplacer', 'bar-roue', () => openPop(talk)),
        tool('Supprimer', 'bar-corbeille', () => ask(key), host.held()),
      );
      row.append(tools);
    }
    if (shown.pop?.talk.id === talk.id) row.classList.add('is-active');
    return row;
  }
  /**
   * Ce qui se montre des conversations d'un projet ouvert : les trois dernières, et celle de l'onglet ouvert ; toutes
   * après « Tout voir », ou quand la recherche les a trouvées. `more` : la rangée qui montre ou replie le reste, s'il y en a.
   */
  function talksOf(project, talks) {
    const sorted = parIntertitres(talks, talk => talk.when).flatMap(group => group.conversations),
      first = sorted.filter((talk, at) => at < FIRST || host.talkOn(talk.id));
    if (shown.query.trim() || first.length === sorted.length) return { talks: sorted };
    const all = shown.all.has(project.id);
    return { talks: all ? sorted : first, more: moreRow(project, all, sorted.find(talk => !first.includes(talk))) };
  }
  /** « Tout voir », ou « Voir moins » ; `next` : la première que « Tout voir » découvre, où va le focus. */
  function moreRow(project, all, next) {
    const key = 'm:' + project.id,
      row = node('div', 'thread-row is-more'),
      pick = node('button', 'thread-row-pick', all ? 'Voir moins' : 'Tout voir');
    row.dataset.key = key;
    pick.type = 'button';
    pick.setAttribute('aria-expanded', String(all));
    pick.setAttribute('aria-label', (all ? 'Voir moins de conversations de ' : 'Voir toutes les conversations de ') + project.label);
    pick.onclick = () => {
      if (all) shown.all.delete(project.id);
      else shown.all.add(project.id);
      paint({ focus: all ? key : 'c:' + next.id });
    };
    row.append(pick);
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
  /**
   * La liste : chaque projet (le projet par défaut en tête), et sous chaque projet ouvert ses conversations rangées sous
   * leurs intertitres (intertitres.mjs), les trois dernières d'abord (talksOf). La recherche ne cherche que les conversations : elle montre les projets qui en
   * ont une trouvée, ouverts, avec seulement celles-là. Le focus remis sur ce qui l'avait.
   */
  function paint({ focus = null, ask: asking = false } = {}) {
    if (!shown) return;
    const { list, query } = shown,
      held = focus ?? page()?.activeElement?.closest?.('.thread-row')?.dataset.key ?? null,
      top = list.scrollTop,
      rows = [];
    shown.field = null;
    taken = new Map();
    for (const project of host.projects()) {
      const talks = host.conversations(project.id).filter(talk => found(talk.title, query));
      if (query.trim() && !talks.length) continue;
      const open = Boolean(query.trim()) || shown.open.has(project.id);
      rows.push(projectHead(project, open));
      if (!open) continue;
      const some = talksOf(project, talks);
      for (const group of parIntertitres(some.talks, talk => talk.when)) {
        const title = node('div', 'thread-group', group.titre);
        title.setAttribute('aria-hidden', 'true');
        rows.push(title, ...group.conversations.map(talkRow));
      }
      if (some.more) rows.push(some.more);
    }
    list.replaceChildren(...rows);
    taken = null;
    shown.empty.hidden = rows.length > 0;
    list.scrollTop = top;
    paintFoot();
    if (shown.field) return void shown.field.focus({ preventScroll: false });
    if (!held) return;
    if (held === 'new-project') return void shown.focusFoot();
    const row = [...(list.querySelectorAll?.('.thread-row') ?? [])].find(item => item.dataset.key === held);
    const target = asking ? row?.querySelector('.thread-ask-keep') : row?.querySelector('.thread-row-pick');
    (target ?? null)?.focus({ preventScroll: false });
  }
  /**
   * En bas, fixé hors de la liste qui défile : « + Nouveau projet » ; un clic le remplace, sur place, par le champ « Nom
   * du projet » et « Créer ». Entrée crée, Échap annule ; le nouveau projet vient dans la liste, ouvert, vide.
   */
  function paintFoot() {
    const { foot } = shown;
    if (!shown.creating) {
      const add = node('button', 'thread-new');
      add.type = 'button';
      const mark = node('span', 'thread-new-mark');
      mark.append(icon('bar-plus'));
      add.append(mark, node('span', 'thread-new-name', 'Nouveau projet'));
      add.disabled = host.locked();
      add.onclick = () => {
        closePop();
        shown.asking = null;
        shown.creating = true;
        paintFoot();
      };
      foot.replaceChildren(add);
      shown.focusFoot = () => add.focus();
      return;
    }
    const field = node('input', 'thread-field'),
      make = node('button', 'thread-make', 'Créer');
    field.type = 'text';
    field.maxLength = 80;
    field.autocomplete = 'off';
    field.placeholder = 'Nom du projet';
    field.setAttribute('aria-label', 'Nom du projet');
    make.type = 'button';
    const done = () => {
      if (!shown) return;
      shown.creating = false;
      paintFoot();
      shown.focusFoot();
    };
    make.onclick = async () => {
      const name = field.value.trim().replace(/\s+/g, ' ');
      if (!name || make.disabled) return void field.focus();
      make.disabled = true;
      try {
        const made = await host.createProject(name);
        if (!shown) return;
        if (made?.id) shown.open.add(made.id);
        shown.creating = false;
        paint({ focus: made?.id ? 'p:' + made.id : null });
      } catch (error) {
        host.say?.(error.message);
        make.disabled = false;
      }
    };
    field.onkeydown = event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void make.onclick();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        done();
      }
    };
    foot.replaceChildren(field, make);
    field.focus();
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
  /**
   * Sous le dossier, aligné sur le bord gauche de sa case, 4 px sous la barre ; 420 × 440, ou ce que la fenêtre laisse
   * (la liste défile seule, « Nouveau projet » reste en bas).
   */
  function place() {
    const { box, veil, anchor } = shown,
      at = anchor.getBoundingClientRect(),
      bar = page().getElementById?.('window-bar')?.getBoundingClientRect?.() ?? at,
      width = view.innerWidth ?? 1280,
      height = view.innerHeight ?? 800,
      wide = Math.min(WIDTH, width - 2 * MARGIN),
      top = bar.bottom + GAP,
      high = Math.max(240, Math.min(HEIGHT, height - top - MARGIN));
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
      list = node('div', 'thread-list'),
      empty = node('p', 'thread-empty', 'Aucune conversation'),
      foot = node('div', 'thread-foot');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Projets et conversations');
    field.type = 'search';
    field.autocomplete = 'off';
    field.placeholder = 'Chercher une conversation';
    field.setAttribute('aria-label', 'Chercher une conversation');
    search.append(icon('bar-loupe'), field);
    box.append(search, list, empty, foot);
    veil.setAttribute('aria-hidden', 'true');
    veil.onclick = () => close();
    shown = {
      box,
      veil,
      anchor,
      list,
      empty,
      foot,
      focusFoot: () => {},
      // Le projet de l'onglet ouvert est ouvert au départ.
      open: new Set([host.openAtFirst()]),
      // Ceux dont « Tout voir » montre toutes les conversations, jusqu'à la fermeture.
      all: new Set(),
      query: '',
      pop: null,
      editing: null,
      asking: null,
      creating: false,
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
  /** Un appui hors du panneau et de sa petite fenêtre (la barre comprise) ferme tout ; sur le dossier, il s'en charge. */
  function beside(event) {
    if (!shown) return;
    const target = event.target;
    if (shown.box.contains(target) || shown.pop?.box.contains(target) || shown.anchor.contains(target)) return;
    if (target?.closest?.('.help-bubble')) return;
    close();
  }
  /** Échap ferme ce qui est le plus haut ; les flèches vont d'une rangée à l'autre. */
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
      if (shown && !shown.editing && !shown.pop && !shown.creating) paint();
    },
  };
}
