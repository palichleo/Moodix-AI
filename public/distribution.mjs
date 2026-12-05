/**
 * (0.6.690) Le panneau « Distribution » de la colonne de droite du Studio, à côté de « Prises » (maquette du 05/12,
 * D1, D2, D4, D5) : les personnages et les lieux du projet, en cartes ; la fiche d'une carte ; le choix d'une image
 * parmi les prises du projet. Les données sont celles du serveur (lib/distribution.mjs), leur forme et ce qu'une prise
 * contient sont dans public/distribution-model.mjs.
 *
 * Ce que le reste de la page en lit : `members()` (null tant qu'ils ne sont pas lus), `count()`, `carried()` (la carte
 * qu'on glisse), `body()` (le panneau), `fromTake(record, kind)` (« En faire un personnage », « En faire un lieu »).
 */
import { CAST_LIMITS, KIND_WORDS, describePrompt, folded, isSheet, mentions, pictureOf as referenceOf, sameTake, sheetArgs } from './distribution-model.mjs';
import { closePopup, openPopup } from './glass-menu.mjs';
import { voiceLine } from './cast-voice.mjs';

/** Une prise que la Distribution prend pour image : une image (pas une vidéo, un son ni un objet 3D). */
const isPicture = record => Boolean(record) && (record.mediaType ?? 'image') === 'image' && !record.bobineTodo;
const SAVE_DELAY = 600;
// (0.6.741) Le temps d'un double clic : « Retirer ? » n'est confirmé qu'au-delà.
const CONFIRM_DELAY = 400;
const SECTIONS = [
  ['character', 'Personnages', 'Ajouter un personnage'],
  ['place', 'Lieux', 'Ajouter un lieu'],
];

export function setupDistribution({
  api,
  node,
  icon,
  notice = () => {},
  // Le projet montré, et ses prises (celles du Studio : leurs images servent de références).
  project,
  runs,
  // Une prise du projet glissée en ce moment depuis les Prises (le Studio la suit), ou null.
  carriedTake = () => null,
  // Combien de prises de la bobine contiennent chaque membre (Map id → nombre), s'il y a une bobine.
  uses = () => new Map(),
  // La Distribution a changé : la bobine suit, la colonne se redessine (`redraw` : seulement elle).
  changed = () => {},
  // (0.6.723) La conversation où une réplique dite par un personnage est gardée (public/cast-voice.mjs).
  conversation = async () => null,
  // (0.6.766) Une réplique dite gardée comme prise : les Prises la montrent (lues à nouveau).
  taken = async () => {},
  page = globalThis.window,
  timers = { set: (work, delay) => setTimeout(work, delay), clear: id => clearTimeout(id) },
  // (0.6.695, « Amener la bobine ») Ce que la fiche fait faire au Studio :
  // - une image créée par le chemin normal d'une création (`create(wanted)` : la prise faite, rangée aux Archives) ;
  // - le modèle qui modifie une image (Qwen-Image-Edit : { id, name, unavailable }, ou null), pour la planche ;
  // - une image de l'ordinateur gardée comme prise du projet (`importFile(file)` : la prise) ;
  // - une prise du projet comme entrée d'une création ; pourquoi rien ne peut être créé maintenant ('' sinon).
  create = null,
  composer = () => null,
  importFile = null,
  inputOf = record => ({ output: record.id }),
  busyWith = () => '',
  // Les plans de la bobine où un membre figure ([{ id, label, todo }]) et montrer l'un d'eux ; la prise à créer réglée
  // dans le panneau de création (son id, ou null) et y poser un membre.
  plans = () => [],
  showPlan = () => {},
  bound = () => null,
  castInto = () => {},
}) {
  let members = null,
    readFor = null,
    reading = null,
    carried = null,
    // La fiche ouverte : { id, anchor, window, focus } ; le choix d'une image : { menu, anchor, done }.
    sheet = null,
    chooser = null,
    // Les changements d'une fiche, gardés un moment après le dernier ; les erreurs du serveur, par membre.
    // (`local` : le membre tel que la fiche l'a changé en dernier, tant que le serveur ne l'a pas gardé ; `saving` : le
    // moment où il le sera. Deux enregistrements qui se croisent ne perdent rien : le plus récent part toujours.)
    local = new Map(),
    saving = new Map(),
    errors = new Map(),
    // Le panneau tel que dessiné la dernière fois : redessiné en place quand la Distribution change.
    shown = null;
  // (0.6.695) Les membres dont une image est en train d'être faite (id → ce qui se fait) ; ceux créés vides par
  // « Personnage » ou « Lieu » (id → leur premier nom), retirés si la fiche se ferme sans qu'on y ait rien mis ; la
  // fiche où l'on décrit le membre.
  const making = new Map(),
    fresh = new Map(),
    // (0.6.741) Les noms demandés au serveur et pas encore gardés ; un membre sans image en train d'être ajouté.
    claimed = new Set();
  let describing = null,
    adding = false;

  const button = (className, text, onclick, glyph, tip = '') => {
    const control = node('button', className);
    control.type = 'button';
    if (glyph) control.append(icon(glyph));
    if (text) control.append(node('span', '', text));
    control.onclick = onclick;
    if (tip) {
      control.title = tip;
      control.setAttribute('aria-label', tip);
    }
    return control;
  };
  const recordOf = source => (source ? ((runs() ?? []).find(record => record.id === source.runId) ?? null) : null);
  const sourceOf = record => ({ conversationId: record.conversationId, runId: record.id, output: record.outputIndex ?? 0 });
  /** L'adresse de l'image d'une prise du projet, '' quand elle n'y est plus. */
  function urlOf(source) {
    const record = recordOf(source),
      output = record?.outputs?.[source?.output ?? 0] ?? record?.outputs?.[0];
    return output?.thumbUrl || output?.originalUrl || '';
  }
  const pictureEl = (source, className = '') => {
    const url = urlOf(source);
    if (url) return Object.assign(node('img', className), { src: url, alt: '', draggable: false, loading: 'lazy' });
    const blank = node('span', 'cast-blank ' + className);
    blank.append(icon('image'));
    return blank;
  };

  // Lire et garder --------------------------------------------------------------------------------------------------
  /** Les membres du projet montré, lus du serveur ; la page est redessinée une fois qu'ils sont là. */
  async function load() {
    const place = project();
    if (readFor === place && reading) return reading;
    readFor = place;
    if (members && readFor !== place) members = null;
    reading = (async () => {
      try {
        const answer = await (await api(`distribution/${encodeURIComponent(place)}`)).json();
        if (project() !== place) return;
        members = Array.isArray(answer?.members) ? answer.members : [];
      } catch (error) {
        if (project() !== place) return;
        members = members ?? [];
        notice('La distribution de ce projet n’a pas pu être lue : ' + error.message);
      } finally {
        reading = null;
      }
      redraw();
      changed();
    })();
    return reading;
  }
  /** Un autre projet sur la page : sa Distribution est lue, celle d'avant n'est plus montrée. */
  function projectChanged() {
    if (readFor === project()) return;
    closeSheet();
    closeChooser();
    for (const timer of saving.values()) timers.clear(timer);
    saving.clear();
    local.clear();
    errors.clear();
    members = null;
    readFor = null;
    void load();
  }
  /** Ajoute (`id` absent) ou change un membre ; le membre gardé, ou null (l'erreur est dite dans sa fiche). */
  async function save(member) {
    const place = project();
    try {
      const kept = await (await api('distribution/save', { project: place, member })).json();
      if (project() !== place) return null;
      errors.delete(kept.id);
      const known = (members ?? []).some(item => item.id === kept.id);
      members = known ? members.map(item => (item.id === kept.id ? kept : item)) : [...(members ?? []), kept];
      return kept;
    } catch (error) {
      if (member.id) errors.set(member.id, error.message);
      else notice(error.message);
      return null;
    }
  }
  /** Les changements d'une fiche, gardés un moment après le dernier (un nom tapé lettre par lettre : une fois). */
  function saveSoon(id) {
    if (saving.has(id)) timers.clear(saving.get(id));
    saving.set(id, timers.set(() => void flush(id), SAVE_DELAY));
  }
  /** Le dernier changement d'un membre gardé maintenant ; le membre gardé, ou null. */
  async function flush(id) {
    if (saving.has(id)) timers.clear(saving.get(id));
    saving.delete(id);
    const sent = local.get(id);
    if (!sent) return null;
    const kept = await save(sent);
    if (local.get(id) === sent) {
      if (kept) local.delete(id);
      // (Un changement plus récent attend : c'est lui que la fiche et les cartes montrent, jusqu'à ce qu'il soit gardé.)
    } else if (kept && members && local.has(id)) members = members.map(item => (item.id === id ? local.get(id) : item));
    if (kept) changed();
    if (kept && sheet?.id === id) refreshSheet();
    sayError(id);
    return kept;
  }
  async function remove(member) {
    const place = project();
    try {
      await api('distribution/remove', { project: place, id: member.id });
      if (project() !== place) return;
      members = (members ?? []).filter(item => item.id !== member.id);
      closeSheet();
      redraw();
      changed();
    } catch (error) {
      notice(error.message);
    }
  }
  /** Le premier nom libre : « Personnage 1 », « Lieu 2 ». */
  function freeName(kind) {
    const taken = new Set([...(members ?? []).flatMap(item => [item.name, ...item.aliases].map(folded)), ...claimed]);
    for (let n = 1; ; n++) {
      const name = `${KIND_WORDS[kind]} ${n}`;
      if (!taken.has(folded(name))) return name;
    }
  }
  /**
   * Un personnage ou un lieu fait d'une prise du projet (le menu d'une prise, une prise glissée, le « + » d'une
   * section) ; sans prise, sans image. Sa fiche s'ouvre, son nom choisi pour être tapé.
   */
  async function fromTake(record, kind = 'character') {
    // (0.6.741, relecture) Un double clic sur « + » : un seul membre (le second clic demandait le même
    // « Personnage 1 », refusé par le serveur, et le disait).
    if (!record && adding) return;
    if (!record) adding = true;
    try {
      await made(record, kind);
    } finally {
      if (!record) adding = false;
    }
  }
  async function made(record, kind) {
    if (members === null) await load();
    if ((members ?? []).length >= CAST_LIMITS.members)
      return void notice(`La distribution d’un projet prend ${CAST_LIMITS.members} personnages et lieux au plus.`);
    if (record && !isPicture(record)) return void notice('Seule une image peut faire un personnage ou un lieu.');
    // (0.6.741) Deux images glissées coup sur coup : deux noms libres, pas deux fois le même.
    const name = freeName(kind);
    claimed.add(folded(name));
    const kept = await save({ kind, name, ...(record ? { pictures: [sourceOf(record)] } : {}) }).finally(() =>
      claimed.delete(folded(name)),
    );
    if (!kept) return;
    if (!record) fresh.set(kept.id, kept.name);
    redraw();
    changed();
    page?.requestAnimationFrame?.(() => openSheet(kept.id, { focus: 'name' })) ?? openSheet(kept.id, { focus: 'name' });
  }
  /** Une image ajoutée aux images d'un membre (une prise glissée sur sa carte, sur sa fiche, ou choisie). */
  async function withPicture(given, record) {
    const member = draftOf(given?.id);
    if (!member) return;
    if (!isPicture(record)) return void notice('Seule une image peut être l’image d’un personnage ou d’un lieu.');
    const picture = sourceOf(record);
    if (member.pictures.some(item => sameTake(item, picture))) return void notice('Cette image y est déjà.');
    if (member.pictures.length >= CAST_LIMITS.pictures)
      return void notice(`${CAST_LIMITS.pictures} images au plus : retirez-en une d’abord.`);
    await pictured(member.id, [...member.pictures, picture]);
  }
  /** Ses images changées (une de plus, une de moins, une autre en référence), gardées tout de suite. */
  async function pictured(id, pictures) {
    if (!edit(id, { pictures })) return null;
    const kept = await flush(id);
    redraw();
    if (sheet?.id === id) drawSheet(draftOf(id));
    return kept;
  }

  // Le panneau -------------------------------------------------------------------------------------------------------
  /** Le panneau de la colonne : Personnages puis Lieux, ou la phrase d'une Distribution vide. Redessiné en place. */
  function body() {
    if (members === null && !reading) void load();
    const box = node('div', 'cast-body');
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', 'Personnages et lieux du projet');
    fill(box);
    shown = box;
    return box;
  }
  function redraw() {
    if (sheet) refreshSheet();
    if (!shown?.isConnected) return;
    fill(shown);
    if (sheet) placeSheet();
  }
  /**
   * (0.6.695) « Ses prises » et les actions de la fiche ouverte refaites d'après le membre et la bobine d'aujourd'hui (un
   * nom tapé, un plan écrit) : le reste de la fiche, et ce qu'on y tape, ne bougent pas.
   */
  function refreshSheet() {
    const member = sheet ? draftOf(sheet.id) : null;
    if (!member) return;
    const pane = sheet.pane,
      before = pane.querySelector('.cast-sheet-uses'),
      had = pane.querySelector('.cast-sheet-actions'),
      actions = actionsOf(member);
    if (before) before.replaceWith(usesOf(member, uses().get(member.id) ?? 0));
    if (had && actions) had.replaceWith(actions);
    else if (had) had.remove();
    else if (actions) pane.querySelector('.cast-sheet-uses')?.before?.(actions);
  }
  function fill(box) {
    box.replaceChildren();
    if (members === null) return void box.append(node('p', 'cast-none', 'Lecture de la distribution…'));
    if (!members.length) return void box.append(emptyBox());
    const counts = uses();
    for (const [kind, title, add] of SECTIONS) {
      const section = node('section', 'cast-section'),
        head = node('div', 'cast-section-head'),
        grid = node('div', 'cast-grid' + (kind === 'place' ? ' is-places' : '')),
        own = members.filter(member => member.kind === kind);
      section.dataset.kind = kind;
      head.append(node('h3', 'cast-section-name', title), button('cast-add', '', () => void fromTake(null, kind), 'plus', add + ' : sa fiche s’ouvre'));
      for (const member of own) grid.append(cardOf(member, counts.get(member.id) ?? 0));
      if (!own.length) grid.append(node('p', 'cast-none', kind === 'place' ? 'Aucun lieu.' : 'Aucun personnage.'));
      section.append(head, grid);
      takesDrops(section, record => fromTake(record, kind));
      box.append(section);
    }
  }
  /** (D5) Une Distribution vide : une phrase dans un cadre en pointillés, où une image se glisse. */
  function emptyBox() {
    const box = node('div', 'cast-empty'),
      said = node('p', 'cast-empty-words'),
      row = node('div', 'cast-empty-actions');
    said.append(
      node('b', '', 'Glissez une image ici'),
      node('span', '', ' pour en faire un personnage ou un lieu, ou faites un clic droit sur une prise. Son nom, écrit dans le texte d’une prise à créer, y joint son image.'),
    );
    row.append(
      button('cast-empty-add', 'Personnage', () => void fromTake(null, 'character'), 'plus', 'Un personnage : sa fiche s’ouvre, son image vient d’une prise, de l’ordinateur ou d’une description'),
      button('cast-empty-add', 'Lieu', () => void fromTake(null, 'place'), 'plus', 'Un lieu : sa fiche s’ouvre, son image vient d’une prise, de l’ordinateur ou d’une description'),
    );
    box.append(icon('person'), said, row);
    takesDrops(box, record => fromTake(record, 'character'));
    return box;
  }
  /** Une prise des Prises glissée sur `target` : `take(record)`, une image seulement. */
  function takesDrops(target, take) {
    target.ondragover = event => {
      const record = carriedTake();
      if (!record) return;
      event.preventDefault?.();
      if (event.dataTransfer) event.dataTransfer.dropEffect = isPicture(record) ? 'copy' : 'none';
      target.classList?.add?.('is-target');
    };
    target.ondragleave = event => {
      if (event?.relatedTarget && target.contains?.(event.relatedTarget)) return;
      target.classList?.remove?.('is-target');
    };
    target.ondrop = event => {
      const record = carriedTake();
      target.classList?.remove?.('is-target');
      if (!record) return;
      event.preventDefault?.();
      event.stopPropagation?.();
      void take(record);
    };
  }
  /** (D1) La carte d'un membre : son image, son nom, en coin le nombre de prises de la bobine où il figure. */
  function cardOf(member, count) {
    const cell = node('span', 'cast-cell'),
      card = node('button', 'cast-card' + (sheet?.id === member.id ? ' is-open' : '')),
      kind = KIND_WORDS[member.kind].toLowerCase();
    card.type = 'button';
    card.dataset.id = member.id;
    card.append(pictureEl(referenceOf(member), 'cast-card-picture'), node('span', 'cast-card-name', member.name));
    if (count) card.append(node('span', 'cast-card-count', String(count)));
    const said = `${member.name}, ${kind}` + (count ? `, dans ${count} prise${count > 1 ? 's' : ''} de la bobine` : '');
    card.setAttribute('aria-label', said);
    card.title = `${member.name} : cliquez pour ouvrir sa fiche, glissez-le sur une prise à créer`;
    card.setAttribute('aria-haspopup', 'dialog');
    card.setAttribute('aria-expanded', String(sheet?.id === member.id));
    card.onclick = () => (sheet?.id === member.id ? closeSheet({ refocus: true }) : openSheet(member.id));
    card.draggable = true;
    card.ondragstart = event => {
      carried = member;
      event.dataTransfer?.setData?.('text/plain', member.name);
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy';
      card.classList?.add?.('is-carried');
      page?.document?.documentElement?.classList?.add?.('is-carrying-cast');
    };
    card.ondragend = () => {
      carried = null;
      card.classList?.remove?.('is-carried');
      page?.document?.documentElement?.classList?.remove?.('is-carrying-cast');
    };
    // Une prise glissée sur la carte : une image de plus pour lui.
    takesDrops(card, record => withPicture(member, record));
    cell.append(card);
    // (0.6.843, « Pas assez mis en valeur ») Un personnage sans planche : « Planche » sur sa carte, le geste de sa
    // fiche ; grisé avec sa raison quand elle ne peut pas être faite.
    if (member.kind !== 'place' && !hasSheet(member)) {
      const plate = sheetOf(member),
        make = button('cast-card-sheet' + (plate.why ? ' is-off' : ''), 'Planche', plate.run, 'grid');
      make.title = plate.tip;
      if (plate.why) make.setAttribute('aria-disabled', 'true');
      cell.append(make);
    }
    return cell;
  }

  // La fiche ---------------------------------------------------------------------------------------------------------
  const cardEl = id => shown?.querySelector?.(`.cast-card[data-id="${id}"]`) ?? null;
  /**
   * (D2) La fiche d'un membre : une fenêtre de verre à gauche de sa carte. Son image de référence, Nom, Toujours,
   * Autres mots, ses autres images (celle cerclée est la référence), le nombre de prises où il est ; Retirer et Fermer.
   */
  function openSheet(id, { focus = '' } = {}) {
    const member = (members ?? []).find(item => item.id === id);
    if (!member) return;
    closeSheet();
    closeChooser();
    const pane = node('div', 'cast-sheet');
    pane.setAttribute('role', 'dialog');
    pane.setAttribute('aria-label', `Fiche : ${member.name}`);
    sheet = { id, pane };
    // (Dans la page d'abord : un champ hors de la page ne prend pas la main.)
    (shown?.ownerDocument?.body ?? page?.document?.body)?.append(pane);
    drawSheet(member, focus);
    placeSheet();
    page?.addEventListener?.('pointerdown', outside, true);
    page?.addEventListener?.('keydown', keys, true);
    // (0.6.695) La fenêtre redimensionnée : la fiche reste contre sa carte.
    page?.addEventListener?.('resize', placeSheet);
    // (0.6.741, relecture) Et quand elle grandit après avoir été placée (sa ligne « Voix » lue un moment plus tard,
    // « La décrire », une erreur) : en 675 px de haut, son bas sortait de la fenêtre.
    if (typeof page?.ResizeObserver === 'function') {
      sheet.watch = new page.ResizeObserver(() => placeSheet());
      sheet.watch.observe(pane);
    }
    redrawCards();
  }
  function placeSheet() {
    if (!sheet) return;
    const anchor = cardEl(sheet.id) ?? shown;
    if (anchor?.isConnected) openPopup(sheet.pane, anchor, { beside: anchor, view: page });
  }
  function closeSheet({ refocus = false } = {}) {
    if (!sheet) return;
    const { id, pane } = sheet;
    sheet.watch?.disconnect?.();
    // (0.6.695) Un membre créé vide, laissé tel quel (ni image, ni ligne, ni autre nom, pas d'image en train d'être faite) :
    // il n'est pas gardé.
    const left = draftOf(id),
      unused = fresh.has(id) && left && !making.has(id) && !left.pictures.length && !left.always && !left.aliases.length && left.name === fresh.get(id);
    if (describing === id) describing = null;
    if (unused) {
      fresh.delete(id);
      local.delete(id);
      if (saving.has(id)) timers.clear(saving.get(id));
      saving.delete(id);
    } else if (saving.has(id)) void flush(id);
    // (Un nom refusé, déjà pris : la Distribution est relue telle que le serveur la garde.)
    else if (errors.delete(id)) {
      local.delete(id);
      readFor = null;
      void load();
    }
    sheet = null;
    closeChooser();
    closePopup(pane);
    pane.remove?.();
    page?.removeEventListener?.('pointerdown', outside, true);
    page?.removeEventListener?.('keydown', keys, true);
    page?.removeEventListener?.('resize', placeSheet);
    redrawCards();
    // (0.6.741, relecture) Sa carte n'existe plus : le focus revient au « + » de sa section (il restait sur la page).
    if (unused) return void remove(left).then(() => refocus && focusAdd(left.kind));
    if (refocus) cardEl(id)?.focus?.();
  }
  /** Le « + » d'où vient un membre de ce genre : celui de sa section, ou celui de la Distribution vide. */
  function focusAdd(kind) {
    const add =
      shown?.querySelector?.(`.cast-section[data-kind="${kind}"] .cast-add`) ??
      shown?.querySelectorAll?.('.cast-empty-add')?.[kind === 'place' ? 1 : 0];
    add?.focus?.();
  }
  const outside = event => {
    if (!sheet) return;
    const target = event.target;
    if (sheet.pane.contains?.(target) || chooser?.menu?.contains?.(target) || cardEl(sheet.id)?.contains?.(target)) return;
    closeSheet();
  };
  const keys = event => {
    if (event.key !== 'Escape' || !sheet) return;
    if (chooser) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    closeSheet({ refocus: true });
  };
  /** Les cartes disent laquelle a sa fiche ouverte, sans être redessinées. */
  function redrawCards() {
    for (const card of shown?.querySelectorAll?.('.cast-card') ?? []) {
      const open = card.dataset.id === sheet?.id;
      card.classList.toggle('is-open', open);
      card.setAttribute('aria-expanded', String(open));
    }
  }
  /** Le membre tel que la fiche le montre : celui qui attend d'être gardé, sinon celui du serveur. */
  const draftOf = id => local.get(id) ?? (members ?? []).find(item => item.id === id);
  function edit(id, change) {
    const member = draftOf(id);
    if (!member) return null;
    const next = { ...member, ...change };
    // Montré tout de suite (sa carte, son nom), gardé un moment plus tard.
    local.set(id, next);
    members = members.map(item => (item.id === id ? next : item));
    saveSoon(id);
    return next;
  }
  function sayError(id) {
    const line = sheet?.id === id ? sheet.pane.querySelector('.cast-sheet-error') : null;
    if (!line) return;
    line.textContent = errors.get(id) ?? '';
    line.hidden = !errors.has(id);
  }
  function drawSheet(member, focus = '') {
    const pane = sheet.pane,
      count = uses().get(member.id) ?? 0,
      top = node('div', 'cast-sheet-top'),
      kinds = node('div', 'cast-sheet-kinds');
    kinds.setAttribute('role', 'radiogroup');
    kinds.setAttribute('aria-label', 'Personnage ou lieu');
    for (const kind of ['character', 'place']) {
      const choice = button('cast-sheet-kind' + (member.kind === kind ? ' is-on' : ''), KIND_WORDS[kind], () => {
        if (draftOf(member.id)?.kind === kind) return;
        const next = edit(member.id, { kind });
        if (!next) return;
        void flush(member.id).then(() => {
          redraw();
          if (sheet?.id === member.id) drawSheet(draftOf(member.id));
        });
      });
      choice.setAttribute('role', 'radio');
      choice.setAttribute('aria-checked', String(member.kind === kind));
      kinds.append(choice);
    }
    let asking = false;
    const trash = button('cast-sheet-tool cast-sheet-remove', '', () => {
      // Deux fois : « Retirer ? », puis retiré. Ses prises gardent leur texte.
      // (0.6.741, relecture) Le second clic compte un moment après le premier : un double clic retirait le membre, sans
      // retour possible.
      if (asking === 'soon') return;
      if (!asking) {
        asking = 'soon';
        timers.set(() => {
          if (asking === 'soon') asking = true;
        }, CONFIRM_DELAY);
        trash.classList.add('is-asking');
        trash.replaceChildren(node('span', '', 'Retirer ?'));
        trash.title = `Retirer ${member.name} de la distribution : ses prises gardent leur texte`;
        return;
      }
      void remove(member);
    }, 'trash', 'Retirer de la distribution');
    const close = button('cast-sheet-tool', '', () => closeSheet({ refocus: true }), 'close', 'Fermer');
    top.append(kinds, trash, close);

    const main = node('div', 'cast-sheet-main'),
      fields = node('div', 'cast-sheet-fields'),
      field = (label, control, hint = '') => {
        const box = node('label', 'cast-field');
        box.append(node('span', 'cast-field-name', label), control);
        if (hint) control.title = hint;
        return box;
      };
    const name = Object.assign(node('input', 'cast-field-input'), { value: member.name, maxLength: CAST_LIMITS.name, spellcheck: false, autocomplete: 'off' });
    name.oninput = () => {
      const next = edit(member.id, { name: name.value });
      if (!next) return;
      const card = cardEl(member.id)?.querySelector?.('.cast-card-name');
      if (card) card.textContent = name.value;
    };
    name.onblur = () => void flush(member.id).then(() => redraw());
    const always = Object.assign(node('textarea', 'cast-field-input cast-field-always'), { value: member.always, maxLength: CAST_LIMITS.always, rows: 3 });
    always.placeholder = member.kind === 'place' ? 'white lighthouse on black rocks, stormy sea' : 'young woman, long brown hair, red raincoat';
    always.oninput = () => edit(member.id, { always: always.value });
    always.onblur = () => void flush(member.id);
    const others = Object.assign(node('input', 'cast-field-input'), { value: member.aliases.join(', '), spellcheck: false, autocomplete: 'off' });
    others.placeholder = member.kind === 'place' ? 'lighthouse, the tower' : 'the keeper, she';
    others.oninput = () =>
      edit(member.id, {
        aliases: others.value
          .split(',')
          .map(word => word.trim())
          .filter(Boolean)
          .slice(0, CAST_LIMITS.aliases),
      });
    others.onblur = () => void flush(member.id).then(() => redraw());
    fields.append(
      field('Nom', name, 'Le nom écrit dans le texte des prises : son image y est jointe'),
      field('Toujours', always, 'Ce qui ne change pas d’une prise à l’autre : ajouté au prompt de chaque prise où il figure'),
      field('Autres mots', others, 'D’autres mots qui le nomment dans un texte, séparés par des virgules (les prompts sont souvent en anglais)'),
    );
    // (0.6.723) Sa voix (public/cast-voice.mjs) : un enregistrement ou une voix intégrée, « Écouter », « Dire ». Un
    // lieu n’en a pas.
    if (member.kind === 'character') {
      const choose = voice => edit(member.id, { voice }) && void flush(member.id);
      fields.append(voiceLine({ api, node, notice, member, choose, conversation, project, taken }));
    }
    // (0.6.695) Sans image : à sa place, les trois chemins qui lui en donnent une.
    const big = referenceOf(member) ? pictureEl(referenceOf(member), 'cast-sheet-picture') : waysOf(member);
    main.append(big, fields);

    const strip = node('div', 'cast-sheet-strip');
    strip.setAttribute('aria-label', 'Ses images');
    member.pictures.forEach((picture, at) => {
      const item = node('span', 'cast-sheet-thumb' + (at === 0 ? ' is-reference' : '')),
        pick = button('cast-sheet-thumb-pick', '', async () => {
          if (at === 0) return;
          await pictured(member.id, [picture, ...member.pictures.filter((_, index) => index !== at)]);
        }, '', at === 0 ? 'Image de référence : celle que reçoivent les prises' : 'En faire l’image de référence');
      pick.append(pictureEl(picture));
      const drop = button('cast-sheet-thumb-remove', '', async () => {
        await pictured(member.id, member.pictures.filter((_, index) => index !== at));
      }, 'close', 'Retirer cette image');
      item.append(pick, drop);
      strip.append(item);
    });
    if (member.pictures.length < CAST_LIMITS.pictures)
      strip.append(
        button('cast-sheet-more', '', event => openChooser(event.currentTarget, record => withPicture(member, record), { more: member }), 'plus', 'Ajouter une image : de vos prises, de l’ordinateur ou d’une description'),
      );
    takesDrops(strip, record => withPicture(member, record));

    const foot = usesOf(member, count),
      actions = actionsOf(member),
      error = node('p', 'cast-sheet-error', errors.get(member.id) ?? '');
    error.setAttribute('role', 'alert');
    error.hidden = !errors.has(member.id);
    pane.replaceChildren(top, main, ...(describing === member.id ? [describeBox(member)] : []), strip, ...(actions ? [actions] : []), foot, error);
    if (describing === member.id && focus === 'describe') pane.querySelector('.cast-describe-words')?.focus?.();
    pane.setAttribute('aria-label', `Fiche : ${member.name}`);
    if (focus === 'name') {
      name.focus?.();
      name.select?.();
    }
  }

  // (0.6.695) Amener la bobine : les chemins d'une image, ses prises, sa planche ----------------------------------------
  /** Sans image : une de vos prises, une image de l'ordinateur, ou la décrire. Ce qui se fait se dit à leur place. */
  function waysOf(member) {
    const box = node('div', 'cast-sheet-picture cast-ways');
    if (making.has(member.id)) {
      box.classList.add('is-making');
      box.append(node('span', 'cast-ways-making', making.get(member.id)));
      return box;
    }
    box.append(
      button('cast-way', 'Une de vos prises', event => openChooser(event.currentTarget, record => withPicture(member, record)), 'image', 'Son image : une image de vos prises'),
      button('cast-way', 'De l’ordinateur', () => pickFile(member), 'folder', 'Son image : un fichier PNG ou JPEG de l’ordinateur, gardé comme une prise du projet'),
      button('cast-way', 'La décrire', () => describe(member), 'wand', 'Son image : Moodix la crée d’après ce que vous en dites'),
    );
    return box;
  }
  /** Le champ de la description et « Créer l'image », sous la fiche, le temps d'écrire. */
  function describeBox(member) {
    const box = node('div', 'cast-describe'),
      words = Object.assign(node('textarea', 'cast-field-input cast-describe-words'), { rows: 2, maxLength: 1200 }),
      why = () => busyWith() || (create ? '' : 'La création d’images n’est pas disponible ici.'),
      go = button('cast-describe-go', 'Créer l’image', () => {
        const text = words.value.trim();
        if (!text) return words.focus();
        const held = why();
        if (held) return notice(held);
        describing = null;
        void makePicture(member.id, {
          verb: 'create_image',
          args: { prompt: describePrompt(member.kind, text, draftOf(member.id)?.always), intention: `Image de ${member.name}, décrit dans sa fiche de la distribution.` },
          size: member.kind === 'place' ? { width: 1344, height: 768 } : { width: 896, height: 1152 },
        }, 'Création de son image…');
      }),
      cancel = button('cast-describe-cancel', 'Annuler', () => {
        describing = null;
        if (sheet?.id === member.id) drawSheet(draftOf(member.id));
      });
    words.placeholder = member.kind === 'place' ? 'An old red and white lighthouse on a cliff, at dusk' : 'A young woman, long dark hair, red raincoat';
    words.title = 'Ce que l’image montre, de préférence en anglais : la ligne « Toujours » est ajoutée';
    words.onkeydown = event => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) go.click();
    };
    if (why()) {
      go.setAttribute('aria-disabled', 'true');
      go.title = why();
    }
    const row = node('div', 'cast-describe-row');
    row.append(cancel, go);
    box.append(node('span', 'cast-field-name', 'Le décrire'), words, row);
    return box;
  }
  function describe(member) {
    describing = member.id;
    closeChooser();
    if (sheet?.id === member.id) drawSheet(draftOf(member.id), 'describe');
  }
  /** Un fichier de l'ordinateur, gardé comme une prise du projet, devient une de ses images. */
  function pickFile(member) {
    if (!importFile) return notice('Une image de l’ordinateur ne peut pas être prise ici.');
    closeChooser();
    const input = Object.assign(node('input'), { type: 'file', accept: 'image/png,image/jpeg' });
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      making.set(member.id, `Import de « ${file.name} »…`);
      if (sheet?.id === member.id) drawSheet(draftOf(member.id));
      let record = null;
      try {
        record = await importFile(file);
      } catch (error) {
        notice(error.message);
      }
      making.delete(member.id);
      if (record) await withPicture(member, record);
      else if (sheet?.id === member.id) drawSheet(draftOf(member.id));
    };
    input.click();
  }
  /** Une image faite par le Studio (décrite, ou sa planche) : ajoutée à ses images, sans remplacer sa référence. */
  async function makePicture(id, wanted, word) {
    if (!create) return void notice('La création d’images n’est pas disponible ici.');
    const held = busyWith();
    if (held) return void notice(held);
    making.set(id, word);
    if (sheet?.id === id) drawSheet(draftOf(id));
    redraw();
    let record = null;
    try {
      record = await create(wanted);
    } catch (error) {
      if (error?.message) notice(error.message);
    }
    making.delete(id);
    fresh.delete(id);
    if (record && draftOf(id)) await withPicture({ id }, record);
    else if (sheet?.id === id) drawSheet(draftOf(id));
    redraw();
  }
  /**
   * Sous ses images : « Planche » pour un personnage (quatre vues en pied par Qwen-Image-Edit, grisé avec sa raison),
   * « Dans la prise réglée » quand une prise à créer est réglée à gauche (l'équivalent au clic de glisser sa carte).
   */
  /** (0.6.843) Un personnage a sa planche : une de ses images est une prise du projet faite par « Planche ». */
  const hasSheet = member => member.pictures.some(picture => isSheet(recordOf(picture)));
  /**
   * (0.6.843) La planche d'un personnage, pour sa fiche et pour sa carte : pourquoi elle ne peut pas être faite
   * maintenant (`why`, '' sinon), ce que dit sa bulle (`tip`) et son geste (`run`).
   */
  function sheetOf(member) {
    const reference = referenceOf(member),
      tool = composer(),
      why =
        making.get(member.id) ||
        (!reference ? 'Donnez-lui d’abord une image.' : !recordOf(reference) ? 'Son image n’est plus dans le projet.' : '') ||
        (!tool ? 'Il faut Qwen-Image-Edit pour faire sa planche.' : tool.unavailable ? `${tool.name} : ${tool.unavailable}` : '') ||
        busyWith() ||
        (create ? '' : 'La création d’images n’est pas disponible ici.');
    return {
      why,
      tip: why || `Sa planche : face, profils et dos en pied, par ${tool.name}, ajoutée à ses images`,
      run: () => {
        if (why) return notice(why);
        // (0.6.760) Au format de son image de départ, sans largeur ni hauteur (sheetArgs : la mesure du 05/12 y est dite).
        void makePicture(member.id, {
          verb: 'create_image',
          args: sheetArgs({
            name: member.name,
            always: draftOf(member.id)?.always,
            tool: tool.id,
            source: inputOf(recordOf(reference)),
          }),
        }, 'Création de sa planche…');
      },
    };
  }
  function actionsOf(member) {
    const row = node('div', 'cast-sheet-actions'),
      here = bound();
    if (member.kind !== 'place') {
      // (0.6.843, « Pas assez mis en valeur ») Sans planche encore : « Faire sa planche », le bouton principal de sa
      // fiche.
      const plate = sheetOf(member),
        first = !hasSheet(member),
        named = 'cast-sheet-action' + (first ? ' is-main' : '') + (plate.why ? ' is-off' : ''),
        sheetButton = button(named, first ? 'Faire sa planche' : 'Planche', plate.run, 'grid');
      sheetButton.title = plate.tip;
      if (plate.why) sheetButton.setAttribute('aria-disabled', 'true');
      row.append(sheetButton);
    }
    if (here) {
      const inside = plans(member.id).some(plan => plan.id === here),
        put = button('cast-sheet-action' + (inside ? ' is-off' : ''), inside ? 'Dans la prise réglée' : 'Mettre dans la prise réglée', () => {
          if (inside) return notice(`${member.name} est déjà dans la prise réglée à gauche.`);
          castInto(here, member.id);
          if (sheet?.id === member.id) drawSheet(draftOf(member.id));
        }, 'plus');
      put.title = inside ? `${member.name} est déjà dans la prise réglée à gauche` : `Le mettre dans la prise réglée à gauche (comme glisser sa carte sur elle)`;
      if (inside) put.setAttribute('aria-disabled', 'true');
      row.append(put);
    }
    return row.children.length ? row : null;
  }
  /** « Ses prises » : les plans de la bobine où il figure ; un clic montre le plan (et règle une prise à créer). */
  function usesOf(member, count) {
    const box = node('div', 'cast-sheet-uses'),
      list = plans(member.id);
    box.append(node('span', 'cast-field-name', 'Ses prises'));
    if (!list.length) {
      box.append(node('span', 'cast-sheet-none', count ? `${count} dans la bobine` : 'Aucune dans la bobine : écrivez son nom dans le texte d’une prise à créer.'));
      return box;
    }
    const chips = node('div', 'cast-sheet-plans');
    for (const plan of list.slice(0, 12))
      chips.append(button('cast-sheet-plan' + (plan.todo ? ' is-todo' : ''), plan.label, () => showPlan(plan.id), '', `Montrer ${plan.label.toLowerCase()} dans la bobine`));
    if (list.length > 12) chips.append(node('span', 'cast-sheet-none', `et ${list.length - 12} autres`));
    box.append(chips);
    return box;
  }

  // Le choix d'une image ---------------------------------------------------------------------------------------------
  /**
   * Les images du projet, en petit, contre `anchor` : un clic en prend une (`done(record)`). `blank` : une première
   * ligne « Sans image » (done(null)). Une prise se glisse aussi, sans passer par lui.
   */
  function openChooser(anchor, done, { blank = false, kind = 'character', more = null } = {}) {
    if (chooser?.anchor === anchor) return closeChooser();
    closeChooser();
    const menu = node('div', 'cast-chooser'),
      grid = node('div', 'cast-chooser-grid'),
      pictures = (runs() ?? []).filter(isPicture).slice(0, 48);
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-label', 'Choisir une image de vos prises');
    menu.append(node('p', 'cast-chooser-title', pictures.length ? 'Une image de vos prises' : 'Aucune image dans ce projet'));
    for (const record of pictures) {
      const take = record.outputs?.[record.outputIndex ?? 0]?.take,
        choice = button('cast-chooser-take', '', () => {
          closeChooser();
          // (0.6.773, relecture de l'interface, K) The sheet drawn again with its picture: the focus on its « + »,
          // where it was lost (the button that opened the list is gone).
          void Promise.resolve(done(record)).then(() => focusSheet());
        }, '', Number.isInteger(take) ? `Prise ${take}` : 'Image');
      choice.append(pictureEl(sourceOf(record)));
      grid.append(choice);
    }
    if (pictures.length) menu.append(grid);
    if (blank)
      menu.append(
        button('cast-chooser-blank', kind === 'place' ? 'Un lieu sans image' : 'Un personnage sans image', () => {
          closeChooser();
          done(null);
        }),
      );
    // (0.6.695) Les deux autres chemins d'une image : l'ordinateur, une description.
    if (more)
      menu.append(
        button('cast-chooser-blank', 'Une image de l’ordinateur…', () => pickFile(more), 'folder'),
        button('cast-chooser-blank', 'La décrire…', () => describe(more), 'wand'),
      );
    (page?.document?.body ?? shown?.ownerDocument?.body)?.append(menu);
    chooser = { menu, anchor };
    openPopup(menu, anchor, { view: page, align: 'end' });
    page?.addEventListener?.('pointerdown', chooserOutside, true);
    page?.addEventListener?.('keydown', chooserKeys, true);
    menu.querySelector('button')?.focus?.();
  }
  /** (0.6.773) The focus back in the sheet when it was lost by a redrawing: its « + », else its first button. */
  function focusSheet() {
    const pane = sheet?.pane,
      active = pane?.ownerDocument?.activeElement;
    if (!pane || (active && active !== pane.ownerDocument.body && active.isConnected)) return;
    (pane.querySelector?.('.cast-sheet-more') ?? pane.querySelector?.('button'))?.focus?.();
  }
  function closeChooser() {
    if (!chooser) return;
    const { menu } = chooser;
    chooser = null;
    closePopup(menu);
    menu.remove?.();
    page?.removeEventListener?.('pointerdown', chooserOutside, true);
    page?.removeEventListener?.('keydown', chooserKeys, true);
  }
  const chooserOutside = event => {
    if (!chooser || chooser.menu.contains?.(event.target) || chooser.anchor?.contains?.(event.target)) return;
    closeChooser();
  };
  const chooserKeys = event => {
    if (event.key !== 'Escape' || !chooser) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    const anchor = chooser.anchor;
    closeChooser();
    anchor?.focus?.();
  };

  // Les noms soulignés -----------------------------------------------------------------------------------------------
  /**
   * (D1) Les noms de ceux de la Distribution qu'une prise contient, soulignés dans son texte : un calque posé sur le
   * champ, à ses mesures, dont le texte est transparent et les noms soulignés ; le champ reste le seul à recevoir la
   * main. `members` : ceux de la prise (les autres ne sont pas soulignés).
   */
  function underline(field, cast) {
    const box = field?.parentElement;
    if (!box) return;
    let mirror = [...box.children].find(child => child.classList?.contains('cast-mirror'));
    if (!cast?.length) return void mirror?.remove?.();
    if (!mirror) {
      mirror = node('div', 'cast-mirror');
      mirror.setAttribute('aria-hidden', 'true');
      box.append(mirror);
    }
    const paint = () => {
      if (!field.isConnected) return;
      const text = field.value,
        found = mentions(text, cast);
      mirror.hidden = !found.length;
      if (!found.length) return;
      const style = page.getComputedStyle(field);
      for (const key of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'wordSpacing', 'textIndent', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'tabSize'])
        mirror.style[key] = style[key];
      Object.assign(mirror.style, {
        left: field.offsetLeft + field.clientLeft + 'px',
        top: field.offsetTop + field.clientTop + 'px',
        width: field.clientWidth + 'px',
        height: field.clientHeight + 'px',
      });
      const parts = [];
      let at = 0;
      for (const { start, end } of found) {
        parts.push(node('span', '', text.slice(at, start)), node('span', 'cast-said', text.slice(start, end)));
        at = end;
      }
      parts.push(node('span', '', text.slice(at) + '\n'));
      mirror.replaceChildren(...parts);
      mirror.scrollTop = field.scrollTop;
    };
    field.addEventListener?.('input', paint);
    field.addEventListener?.('scroll', () => (mirror.scrollTop = field.scrollTop));
    if (typeof page?.ResizeObserver === 'function') new page.ResizeObserver(paint).observe(field);
    page?.requestAnimationFrame?.(paint);
  }

  return {
    underline,
    load,
    projectChanged,
    members: () => members,
    count: () => members?.length ?? 0,
    carried: () => carried,
    body,
    tools: () => [],
    redraw,
    fromTake,
    openSheet,
    closeSheet,
    /** Ce qui reste à garder l'est maintenant (la page quittée, un autre projet). */
    flush: () => Promise.all([...local.keys()].map(flush)),
  };
}
