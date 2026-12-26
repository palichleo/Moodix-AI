/**
 * (0.6.690) La Distribution d'un projet : ses personnages et ses lieux, la fiche de chacun, le choix d'une image parmi
 * les prises du projet. Les données sont celles du serveur (axolithe-store/distribution.rs), leur forme et ce qu'une prise
 * contient sont dans public/distribution-model.mjs.
 *
 * (0.6.897, Léo le 13/12) Plus d'onglet ni de cartes : un membre se voit sur la tuile de son image, parmi les prises
 * (un voile et un pictogramme, montage.mjs), et sa fiche est le panneau de droite de la fenêtre de cette image
 * (media-window.mjs), ouverte par « Personnage » ou « Lieu ».
 *
 * Ce que le reste de la page en lit : `members()` (null tant qu'ils ne sont pas lus), `memberOfTake(record)` (le
 * membre dont une prise est l'image), `orphans()` (ceux qu'aucune prise ne montre), `fromTake(record, kind)` (« En
 * faire un personnage », « En faire un lieu »), `openSheet(id, …)` et `closeSheet()`.
 */
import { CAST_LIMITS, KIND_WORDS, castSentence, describePrompt, folded, isSheet, memberOfTake as memberOf, mentions, pictureOf as referenceOf, sameTake, sheetArgs } from './distribution-model.mjs';
import { closePopup, openPopup } from './glass-menu.mjs';
import { voiceLine } from './cast-voice.mjs';

/** Une prise que la Distribution prend pour image : une image (pas une vidéo, un son ni un objet 3D). */
const isPicture = record => Boolean(record) && (record.mediaType ?? 'image') === 'image' && !record.bobineTodo;
const SAVE_DELAY = 600;
// (0.6.741) Le temps d'un double clic : « Retirer ? » n'est confirmé qu'au-delà.
const CONFIRM_DELAY = 400;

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
    // La fiche ouverte : { id, pane, host, anchor, show, shown, closed, leave, changed } (openSheet) ; le choix d'une image :
    // { menu, anchor, done }.
    sheet = null,
    chooser = null,
    // Les changements d'une fiche, gardés un moment après le dernier ; les erreurs du serveur, par membre.
    // (`local` : le membre tel que la fiche l'a changé en dernier, tant que le serveur ne l'a pas gardé ; `saving` : le
    // moment où il le sera. Deux enregistrements qui se croisent ne perdent rien : le plus récent part toujours.)
    local = new Map(),
    saving = new Map(),
    errors = new Map();
  // (0.6.695) Les membres dont une image est en train d'être faite (id → ce qui se fait) ; (0.6.741) les noms demandés
  // au serveur et pas encore gardés ; la fiche où l'on décrit le membre.
  const making = new Map(),
    claimed = new Set(),
    // (0.6.907) Ceux qu'on a défaits en pressant de nouveau « Personnage » ou « Lieu » dans la fenêtre de leur image :
    // gardés tant que la page vit, par image, pour revenir tels quels si l'on presse encore (leaveTake, fromTake).
    shelved = new Map();
  const shelfKey = picture => [picture.conversationId, picture.runId, picture.output ?? 0].join('|');
  let describing = null;
  // Ce qu'on a écrit pour décrire chacun, tant que son image n'est pas faite (id → texte) : la fiche refaite, ou la création
  // ratée, ne l'effacent pas.
  const descriptions = new Map();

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
    // (Le projet dont il vient : un autre choisi sur la page, la fiche se ferme et garde encore ce qu'on y a écrit.)
    const place = readFor ?? project();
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
    // (Refusé une fois sa fiche fermée : plus personne ne le verrait.)
    if (!kept && errors.has(id) && sheet?.id !== id) {
      notice(errors.get(id));
      void revenir(id);
    }
    return kept;
  }
  /** Un nom refusé, la fiche fermée : celui que le serveur garde revient ; ce qu'on a changé d'autre est gardé. */
  async function revenir(id) {
    const voulu = local.get(id);
    errors.delete(id);
    local.delete(id);
    readFor = null;
    await load();
    const garde = (members ?? []).find(item => item.id === id);
    if (!voulu || !garde) return;
    for (const noms of [{ name: garde.name }, { name: garde.name, aliases: garde.aliases }]) {
      const membre = { ...voulu, ...noms };
      if (['kind', 'aliases', 'always', 'pictures', 'voice'].every(cle => JSON.stringify(membre[cle]) === JSON.stringify(garde[cle]))) return;
      if (await save(membre)) {
        redraw();
        changed();
        return;
      }
      errors.delete(id);
    }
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
   * Un personnage ou un lieu fait d'une image du projet (« En faire un personnage » sur sa tuile, « Personnage » ou
   * « Lieu » dans sa fenêtre) : gardé tout de suite et rendu, sa fiche est le panneau de la fenêtre de l'image. Une image
   * qui est déjà celle d'un membre rend ce membre. (0.6.897) Toujours d'une image : plus de membre créé vide.
   */
  async function fromTake(record, kind = 'character') {
    if (members === null) await load();
    const known = memberOfTake(record);
    if (known) return known.member;
    if ((members ?? []).length >= CAST_LIMITS.members)
      return void notice(`La distribution d’un projet prend ${CAST_LIMITS.members} personnages et lieux au plus.`);
    if (!isPicture(record)) return void notice('Seule une image peut faire un personnage ou un lieu.');
    // (0.6.907) Défait un moment plus tôt : le même revient, avec ce qu'on y avait écrit et ses images. Un nom ou un
    // autre mot pris depuis par un autre membre lui est laissé ; « Personnage 1 », jamais écrit de sa main, ne nomme
    // pas un lieu.
    const back = shelved.get(shelfKey(sourceOf(record))),
      taken = new Set((members ?? []).flatMap(item => [item.name, ...item.aliases].map(folded))),
      own = back && !taken.has(folded(back.name)) && (back.kind === kind || !new RegExp(`^${KIND_WORDS[back.kind]} \\d+$`).test(back.name)),
      // (0.6.741) Deux images coup sur coup : deux noms libres, pas deux fois le même.
      name = own ? back.name : freeName(kind);
    claimed.add(folded(name));
    const kept = await save(
      back ? { ...back, kind, name, aliases: back.aliases.filter(word => !taken.has(folded(word))) } : { kind, name, pictures: [sourceOf(record)] },
    ).finally(() => claimed.delete(folded(name)));
    if (!kept) return null;
    for (const picture of back?.pictures ?? []) shelved.delete(shelfKey(picture));
    redraw();
    changed();
    return kept;
  }
  /**
   * (0.6.907) Défaite dans la fenêtre d'une image : elle n'est plus celle de personne. Son membre quitte la Distribution
   * (ses prises gardent leur texte), gardé de côté pour revenir tel quel (fromTake). Vrai une fois défait. (0.6.916,
   * « voir une prise », étape 6, la maquette) Par « Ne plus en faire un personnage » au pied de sa fiche, seulement :
   * « Personnage » pressé de nouveau l'y ramène, l'autre bouton est grisé.
   */
  async function leaveTake(record) {
    const found = memberOfTake(record);
    return found ? leaveMember(found.member) : false;
  }
  /**
   * Un membre défait : il quitte la Distribution, gardé de côté pour chacune de ses images (`pictures`, toutes par
   * défaut), pour revenir tel quel si l'on y presse encore « Personnage » ou « Lieu » (fromTake). Vrai une fois défait.
   */
  async function leaveMember(member, pictures = null) {
    const { id } = member;
    await flush(id);
    const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...kept } = draftOf(id) ?? member;
    if (pictures) kept.pictures = pictures;
    await remove(member);
    if ((members ?? []).some(item => item.id === id)) return false;
    for (const picture of kept.pictures) shelved.set(shelfKey(picture), kept);
    return true;
  }
  /** (0.6.897) Le membre dont `record` est une image, et ce qu'elle est pour lui : sa référence, sa planche, une autre. */
  const memberOfTake = record => memberOf(members, record);
  /**
   * (0.6.917, « voir une prise », étape 7) L'autre image d'un personnage, montrée en petit sur la carte de celle-ci dans
   * la fenêtre : sa planche sur sa photo de référence, sa photo sur sa planche. { record, index } d'une prise du projet,
   * ou null (un lieu, une autre de ses images, une planche pas encore faite).
   */
  function pairOf(record) {
    const found = memberOfTake(record);
    if (!found || found.member.kind !== 'character') return null;
    const { pictures } = found.member,
      other =
        found.role === 'reference'
          ? pictures.find(picture => isSheet(recordOf(picture)))
          : found.role === 'sheet'
            ? pictures.find(picture => !isSheet(recordOf(picture)))
            : null,
      made = other ? recordOf(other) : null;
    return made ? { record: made, index: other.output ?? 0 } : null;
  }
  /** (0.6.897) Les membres qu'aucune prise du projet ne montre (sans image, ou la leur partie) : une tuile à eux. */
  const orphans = () => (members ?? []).filter(member => !member.pictures.some(picture => recordOf(picture)));
  /** Une image ajoutée aux images d'un membre (une prise glissée sur sa fiche, ou choisie). */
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
  /**
   * Ses images changées (une de plus, une de moins, une autre en référence), gardées tout de suite. (0.6.920, son retour
   * du 14/12) Dans la fenêtre d'une image, celle-ci retirée de ses images : elle n'est plus ce membre, sa fiche se ferme
   * (la fenêtre revient sur Infos, son onglet part). Sa dernière : le membre est défait comme par « Ne plus en faire un
   * personnage », gardé de côté pour cette image (pressée de nouveau, « Personnage » le ramène tel quel) ; il restait
   * vide, et chaque nouvel essai en faisait un autre (« Personnage 12 », puis 13).
   */
  async function pictured(id, pictures) {
    const seen = sheet?.id === id && sheet.host ? sheet.shown?.() : null,
      gone = seen && isPicture(seen) && !pictures.some(picture => sameTake(picture, sourceOf(seen)));
    if (gone && !pictures.length) {
      const member = draftOf(id);
      if (member) await leaveMember(member, [sourceOf(seen)]);
      return null;
    }
    if (!edit(id, { pictures })) return null;
    const kept = await flush(id);
    redraw();
    if (gone && sheet?.id === id) closeSheet();
    else if (sheet?.id === id) {
      drawSheet(draftOf(id));
      // (0.6.917) Its planche made or taken away: the window shows it small on its photo, or no more.
      sheet.changed?.();
    }
    return kept;
  }

  // (0.6.897) Plus de panneau : la Distribution se lit sur les prises (un voile et un pictogramme sur l'image d'un
  // membre, montage.mjs) et se règle dans la fenêtre de cette image.
  /** La Distribution a changé : la fiche ouverte suit (les Prises sont redessinées par `changed`). */
  function redraw() {
    if (sheet) refreshSheet();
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

  // La fiche ---------------------------------------------------------------------------------------------------------
  /**
   * (D2) La fiche d'un membre : Nom, Toujours, Autres mots, sa voix, ses images (celle cerclée est la référence), sa
   * planche, les prises où il figure ; Retirer et Fermer. (0.6.897, Léo le 13/12) Elle est le panneau de droite de la
   * fenêtre de son image (`host`, media-window.mjs) : à gauche l'image en grand, à droite ses réglages. `show(record)`
   * y montre une autre de ses images, `shown()` dit celle qui y est, `closed()` rend le panneau à la prise. Sans
   * `host` (un membre resté sans image) : une fenêtre posée contre `anchor`.
   */
  function openSheet(id, { focus = '', host = null, anchor = null, show = null, shown = null, closed = null, leave = null, changed = null } = {}) {
    const member = (members ?? []).find(item => item.id === id);
    if (!member) return false;
    closeSheet();
    closeChooser();
    const pane = node('div', 'cast-sheet' + (host ? ' is-hosted' : ''));
    pane.setAttribute('role', host ? 'group' : 'dialog');
    pane.setAttribute('aria-label', `Fiche : ${member.name}`);
    sheet = { id, pane, host, anchor, show, shown, closed, leave, changed };
    // (Dans la page et montrée d'abord : un champ hors de la page, ou caché, ne prend pas la main.)
    if (host) {
      host.hidden = false;
      host.replaceChildren(pane);
    } else (anchor?.ownerDocument?.body ?? page?.document?.body)?.append(pane);
    drawSheet(member, focus);
    if (host) return true;
    placeSheet();
    page?.addEventListener?.('pointerdown', outside, true);
    page?.addEventListener?.('keydown', keys, true);
    // (0.6.695) La fenêtre redimensionnée : la fiche reste contre ce qui l'a ouverte.
    page?.addEventListener?.('resize', placeSheet);
    // (0.6.741, relecture) Et quand elle grandit après avoir été placée (sa ligne « Voix » lue un moment plus tard,
    // « La décrire », une erreur) : en 675 px de haut, son bas sortait de la fenêtre.
    if (typeof page?.ResizeObserver === 'function') {
      sheet.watch = new page.ResizeObserver(() => placeSheet());
      sheet.watch.observe(pane);
    }
    return true;
  }
  function placeSheet() {
    if (!sheet || sheet.host) return;
    if (sheet.anchor?.isConnected) openPopup(sheet.pane, sheet.anchor, { beside: sheet.anchor, view: page });
  }
  function closeSheet({ refocus = false } = {}) {
    if (!sheet) return;
    const { id, pane, host, anchor, closed } = sheet;
    sheet.watch?.disconnect?.();
    if (describing === id) describing = null;
    if (saving.has(id)) void flush(id);
    // (Un nom refusé, déjà pris : la Distribution est relue telle que le serveur la garde.)
    else if (errors.has(id)) void revenir(id);
    sheet = null;
    closeChooser();
    if (!host) closePopup(pane);
    pane.remove?.();
    page?.removeEventListener?.('pointerdown', outside, true);
    page?.removeEventListener?.('keydown', keys, true);
    page?.removeEventListener?.('resize', placeSheet);
    closed?.();
    if (refocus) anchor?.focus?.();
  }
  // (Posée contre une tuile seulement : dans la fenêtre d'une image, c'est la fenêtre qui se ferme.)
  const outside = event => {
    if (!sheet || sheet.host) return;
    const target = event.target;
    if (sheet.pane.contains?.(target) || chooser?.menu?.contains?.(target) || sheet.anchor?.contains?.(target)) return;
    closeSheet();
  };
  const keys = event => {
    if (event.key !== 'Escape' || !sheet || sheet.host) return;
    if (chooser) return;
    event.preventDefault?.();
    event.stopPropagation?.();
    closeSheet({ refocus: true });
  };
  /** Le membre tel que la fiche le montre : celui qui attend d'être gardé, sinon celui du serveur. */
  const draftOf = id => local.get(id) ?? (members ?? []).find(item => item.id === id);
  function edit(id, change) {
    const member = draftOf(id);
    if (!member) return null;
    const next = { ...member, ...change };
    // Montré tout de suite, gardé un moment plus tard.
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
  /**
   * (0.6.916, « voir une prise », étape 6) La fiche comme la maquette la dessine, dans la fenêtre de son image comme
   * contre une tuile : sa tête (son image de référence, « PERSONNAGE », son nom en grand et un crayon), « On l'appelle »
   * en puces carrées, « Et Axolithe ajoute toujours » et ce que devient une phrase qui le nomme, ses images, sa voix ;
   * dans la fenêtre, « Ne plus en faire un personnage » à son pied. Contre une tuile (un membre sans image, dans la
   * bobine), sa tête de toujours (genre, « Retirer », ×) au-dessus et « Ses prises » au-dessous.
   */
  function drawSheet(member, focus = '') {
    const pane = sheet.pane,
      hosted = Boolean(sheet.host),
      character = member.kind === 'character',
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
    const title = (words, sign = '') => {
      const element = node('div', 'cast-sheet-title');
      if (sign) element.append(icon(sign));
      element.append(node('span', '', words), node('span', 'cast-sheet-rule'));
      return element;
    };

    // Sa tête : son image de référence, son genre, son nom en grand (un champ : le crayon y met la main).
    const head = node('div', 'cast-sheet-head'),
      who = node('div', 'cast-sheet-who'),
      nameRow = node('div', 'cast-sheet-name-row'),
      name = Object.assign(node('input', 'cast-field-input cast-sheet-name'), { value: member.name, maxLength: CAST_LIMITS.name, spellcheck: false, autocomplete: 'off' });
    name.setAttribute('aria-label', 'Son nom');
    name.title = 'Le nom écrit dans le texte des prises : son image y est jointe';
    const pencil = button('cast-sheet-pencil', '', () => {
      name.focus?.();
      name.select?.();
    }, 'edit', 'Changer son nom');
    nameRow.append(name, pencil);
    who.append(title(KIND_WORDS[member.kind], character ? 'person' : 'place'), nameRow);
    head.append(pictureEl(referenceOf(member), 'cast-sheet-portrait'), who);

    // « On l'appelle » : son nom, puis ses autres noms (× pour en retirer un), « + Un autre nom ».
    const names = node('div', 'cast-sheet-block'),
      chips = node('div', 'cast-names'),
      first = node('span', 'cast-name is-first', member.name);
    let typing = false;
    const setAliases = aliases => {
      edit(member.id, { aliases });
      void flush(member.id).then(() => redraw());
      drawNames();
    };
    const aliasField = () => {
      const field = Object.assign(node('input', 'cast-field-input cast-name-field'), { maxLength: CAST_LIMITS.alias, spellcheck: false, autocomplete: 'off' });
      field.setAttribute('aria-label', 'Un autre nom');
      field.placeholder = character ? 'the keeper' : 'the tower';
      let done = false;
      const end = keep => {
        if (done) return;
        done = true;
        typing = false;
        const now = draftOf(member.id) ?? member,
          word = field.value.trim(),
          known = [now.name, ...now.aliases].some(item => folded(item) === folded(word));
        if (keep && word && !known) setAliases([...now.aliases, word].slice(0, CAST_LIMITS.aliases));
        else drawNames();
      };
      field.onkeydown = event => {
        if (event.key === 'Enter') {
          event.preventDefault?.();
          end(true);
        } else if (event.key === 'Escape') {
          // (La fenêtre de l'image ne se ferme pas : seul ce nom-ci est laissé.)
          event.preventDefault?.();
          event.stopPropagation?.();
          end(false);
        }
      };
      field.onblur = () => end(true);
      return field;
    };
    function drawNames() {
      const aliases = (draftOf(member.id) ?? member).aliases,
        items = aliases.map((word, at) => {
          const chip = node('span', 'cast-name', word);
          chip.append(button('cast-name-remove', '', () => setAliases(aliases.filter((_, index) => index !== at)), 'close', `Retirer « ${word} »`));
          return chip;
        }),
        tail = typing ? [aliasField()] : aliases.length < CAST_LIMITS.aliases ? [button('cast-name-add', 'Un autre nom', () => {
          typing = true;
          drawNames();
        }, 'plus', 'D’autres mots qui le nomment dans un texte (les prompts sont souvent en anglais)')] : [];
      chips.replaceChildren(first, ...items, ...tail);
      if (typing) tail[0].focus?.();
    }
    drawNames();
    names.append(title('On l’appelle'), chips);
    name.oninput = () => {
      edit(member.id, { name: name.value });
      first.textContent = name.value;
      paintExample();
      sheet?.changed?.();
    };
    name.onblur = () => void flush(member.id).then(() => redraw());

    // « Et Axolithe ajoute toujours », et ce que devient une phrase qui le nomme : ce qui part vraiment (castSentence,
    // ajoutée après le prompt), la part ajoutée surlignée.
    const arrow = node('span', 'cast-sheet-arrow', '↓'),
      added = node('div', 'cast-sheet-block'),
      always = Object.assign(node('textarea', 'cast-field-input cast-field-always'), { value: member.always, maxLength: CAST_LIMITS.always, rows: 2 });
    arrow.setAttribute('aria-hidden', 'true');
    always.setAttribute('aria-label', 'Ce qu’Axolithe ajoute toujours');
    always.placeholder = member.kind === 'place' ? 'white lighthouse on black rocks, stormy sea' : 'young woman, long brown hair, red raincoat';
    always.title = 'Ce qui ne change pas d’une prise à l’autre : ajouté au prompt de chaque prise où il figure';
    always.onblur = () => void flush(member.id);
    const example = node('p', 'cast-example');
    function paintExample() {
      const now = draftOf(member.id) ?? member,
        written = `${String(now.name).trim()} ${character ? 'marche vers le bord' : 'au crépuscule'}`,
        sentence = castSentence([now]);
      example.hidden = !sentence;
      if (!sentence) return;
      example.replaceChildren(
        node('span', '', 'Vous écrivez '),
        node('b', '', `« ${written} »`),
        node('span', '', ', le modèle lit '),
        node('b', '', `« ${written} `),
        node('mark', '', sentence),
        node('b', '', ' »'),
      );
    }
    always.oninput = () => {
      edit(member.id, { always: always.value });
      paintExample();
    };
    paintExample();
    added.append(title('Et Axolithe ajoute toujours'), always, example);

    // Ses images : un clic sur l'une la montre en grand (dans la fenêtre) ou en fait la référence (contre une tuile) ;
    // « + » en ajoute une ; pour un personnage, « Faire sa planche ».
    const images = node('div', 'cast-sheet-block'),
      strip = node('div', 'cast-sheet-strip');
    strip.setAttribute('aria-label', 'Ses images');
    // (0.6.897) Dans la fenêtre d'une image : un clic montre cette image en grand (sa photo de départ, sa planche : l'une
    // à côté de l'autre ici, l'une ou l'autre à gauche) ; celle qui y est se voit, « Prendre pour référence » est dans
    // ses actions. Posée contre une tuile : un clic en fait la référence, comme avant.
    const seen = hosted ? sheet.shown?.() : null,
      seenAt = seen ? member.pictures.findIndex(picture => sameTake(picture, sourceOf(seen))) : -1;
    member.pictures.forEach((picture, at) => {
      const record = recordOf(picture),
        plate = isSheet(record),
        what = plate ? 'Sa planche' : at === 0 ? 'Image de référence : celle que reçoivent les prises' : 'Une autre de ses images',
        item = node('span', 'cast-sheet-thumb' + (at === 0 ? ' is-reference' : '') + (at === seenAt ? ' is-shown' : '') + (plate ? ' is-sheet' : '')),
        pick = button('cast-sheet-thumb-pick', '', async () => {
          if (sheet?.host) return void (at !== seenAt && record && sheet.show?.(record));
          if (at === 0) return;
          await pictured(member.id, [picture, ...member.pictures.filter((_, index) => index !== at)]);
        }, '', hosted ? (at === seenAt ? what : what + ' : la voir en grand') : at === 0 ? what : 'En faire l’image de référence');
      pick.append(pictureEl(picture));
      if (plate) pick.append(node('span', 'cast-sheet-thumb-mark', 'Planche'));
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
    if (character) strip.append(plateButton(member));
    takesDrops(strip, record => withPicture(member, record));
    const actions = actionsOf(member);
    images.append(title('Ses images'), strip, ...(actions ? [actions] : []));

    // Sa voix (public/cast-voice.mjs) : un enregistrement ou une voix intégrée, « Écouter », « Dire ». Un lieu n'en a pas.
    const voice = character
      ? voiceLine({ api, node, icon, notice, member, choose: chosen => edit(member.id, { voice: chosen }) && void flush(member.id), conversation, project, taken })
      : null;

    const error = node('p', 'cast-sheet-error', errors.get(member.id) ?? '');
    error.setAttribute('role', 'alert');
    error.hidden = !errors.has(member.id);
    // Dans la fenêtre : défaite à son pied, et seulement là.
    const leave = hosted
      ? button('cast-sheet-leave', character ? 'Ne plus en faire un personnage' : 'Ne plus en faire un lieu', () => sheet?.leave?.(), 'leave')
      : null;
    // (0.6.695) Sans image : à sa place, sous sa tête, les trois chemins qui lui en donnent une.
    pane.replaceChildren(
      ...(hosted ? [] : [top]),
      head,
      ...(referenceOf(member) ? [] : [waysOf(member)]),
      names,
      arrow,
      added,
      ...(describing === member.id ? [describeBox(member)] : []),
      images,
      ...(voice ? [voice] : []),
      ...(hosted ? [] : [usesOf(member, count)]),
      error,
      ...(leave ? [leave] : []),
    );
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
    const box = node('div', 'cast-ways');
    if (making.has(member.id)) {
      box.classList.add('is-making');
      box.append(node('span', 'cast-ways-making', making.get(member.id)));
      return box;
    }
    box.append(
      button('cast-way', 'Une de vos prises', event => openChooser(event.currentTarget, record => withPicture(member, record)), 'image', 'Son image : une image de vos prises'),
      button('cast-way', 'De l’ordinateur', () => pickFile(member), 'folder', 'Son image : un fichier PNG ou JPEG de l’ordinateur, gardé comme une prise du projet'),
      button('cast-way', 'La décrire', () => describe(member), 'wand', 'Son image : Axolithe la crée d’après ce que vous en dites'),
    );
    return box;
  }
  /** Le champ de la description et « Créer l'image », sous la fiche, le temps d'écrire. */
  function describeBox(member) {
    const box = node('div', 'cast-describe'),
      words = Object.assign(node('textarea', 'cast-field-input cast-describe-words'), { rows: 2, maxLength: 1200, value: descriptions.get(member.id) ?? '' }),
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
        }, 'Création de son image…').then(faite => faite && descriptions.delete(member.id));
      }),
      cancel = button('cast-describe-cancel', 'Annuler', () => {
        describing = null;
        descriptions.delete(member.id);
        if (sheet?.id === member.id) drawSheet(draftOf(member.id));
      });
    words.placeholder = member.kind === 'place' ? 'An old red and white lighthouse on a cliff, at dusk' : 'A young woman, long dark hair, red raincoat';
    words.title = 'Ce que l’image montre, de préférence en anglais : la ligne « Toujours » est ajoutée';
    words.oninput = () => void descriptions.set(member.id, words.value);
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
  /** Une image faite par le Studio (décrite, ou sa planche) : ajoutée à ses images, sans remplacer sa référence. Vrai une fois faite. */
  async function makePicture(id, wanted, word, again = false) {
    const held = create ? busyWith() : 'La création d’images n’est pas disponible ici.';
    if (held) {
      notice(held);
      return false;
    }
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
    // (0.6.897) « Refaire sa planche » : la nouvelle prend la place de l'ancienne parmi ses images (l'ancienne reste une
    // prise du projet).
    const member = record ? draftOf(id) : null;
    if (member && again) await pictured(id, [...member.pictures.filter(picture => !isSheet(recordOf(picture))), sourceOf(record)]);
    else if (member) await withPicture({ id }, record);
    else if (sheet?.id === id) drawSheet(draftOf(id));
    redraw();
    return Boolean(record);
  }
  /** (0.6.843) Un personnage a sa planche : une de ses images est une prise du projet faite par « Planche ». */
  const hasSheet = member => member.pictures.some(picture => isSheet(recordOf(picture)));
  /**
   * (0.6.843) La planche d'un personnage, pour sa fiche : pourquoi elle ne peut pas être faite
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
        }, hasSheet(member) ? 'Nouvelle planche…' : 'Création de sa planche…', hasSheet(member));
      },
    };
  }
  /**
   * (0.6.843, « Pas assez mis en valeur ») « Faire sa planche » (« Refaire sa planche » quand il en a une) : (0.6.916) une
   * carte à côté de ses images, ce qu'elle fait dessous (la maquette) ; grisée avec sa raison.
   */
  function plateButton(member) {
    const plate = sheetOf(member),
      card = node('button', 'cast-sheet-plate' + (plate.why ? ' is-off' : '')),
      words = node('span', 'cast-sheet-plate-words');
    card.type = 'button';
    words.append(
      node('span', 'cast-sheet-plate-title', hasSheet(member) ? 'Refaire sa planche' : 'Faire sa planche'),
      node('span', 'cast-sheet-plate-said', 'Face, profil, dos : il reste le même partout'),
    );
    card.append(icon('grid'), words);
    card.title = plate.tip;
    card.onclick = plate.run;
    if (plate.why) card.setAttribute('aria-disabled', 'true');
    return card;
  }
  /** Sous ses images, ce que la maquette n'a pas et qui reste : « Prendre pour référence », « Mettre dans la prise réglée ». */
  function actionsOf(member) {
    const row = node('div', 'cast-sheet-actions'),
      here = bound();
    // (0.6.897) L'image montrée en grand dans la fenêtre, quand elle n'est pas sa référence : « Prendre pour référence ».
    const shownNow = sheet?.host ? sheet.shown?.() : null,
      shownAt = shownNow ? member.pictures.findIndex(picture => sameTake(picture, sourceOf(shownNow))) : -1;
    if (shownAt > 0 && !isSheet(shownNow)) {
      const lead = button('cast-sheet-action', 'Prendre pour référence', () =>
        void pictured(member.id, [member.pictures[shownAt], ...member.pictures.filter((_, index) => index !== shownAt)]),
      );
      lead.title = 'En faire son image de référence : celle que reçoivent les prises où il figure';
      row.append(lead);
    }
    if (here) {
      const inside = plans(member.id).some(plan => plan.id === here),
        put = button('cast-sheet-action' + (inside ? ' is-off' : ''), inside ? 'Dans la prise réglée' : 'Mettre dans la prise réglée', () => {
          if (inside) return notice(`${member.name} est déjà dans la prise réglée à gauche.`);
          castInto(here, member.id);
          if (sheet?.id === member.id) drawSheet(draftOf(member.id));
        }, 'plus');
      put.title = inside ? `${member.name} est déjà dans la prise réglée à gauche` : `Le mettre dans la prise réglée à gauche`;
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
   * Les images du projet, en petit, contre `anchor` : un clic en prend une (`done(record)`). Une prise se glisse aussi, sans
   * passer par lui. `more` : le membre à qui les deux autres chemins d'une image sont offerts dessous.
   */
  function openChooser(anchor, done, { more = null } = {}) {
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
    // (0.6.695) Les deux autres chemins d'une image : l'ordinateur, une description.
    if (more)
      menu.append(
        button('cast-chooser-blank', 'Une image de l’ordinateur…', () => pickFile(more), 'folder'),
        button('cast-chooser-blank', 'La décrire…', () => describe(more), 'wand'),
      );
    // (0.6.897) Dans la fenêtre d'une image (une fenêtre modale : ce qui est hors d'elle ne répond pas) : dans celle-ci.
    (anchor?.closest?.('dialog') ?? page?.document?.body)?.append(menu);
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
    memberOfTake,
    pairOf,
    orphans,
    redraw,
    fromTake,
    leaveTake,
    /** (0.6.920) Un membre retiré de la Distribution (le menu de sa tuile, sans image). */
    remove,
    openSheet,
    closeSheet,
    /** Le membre dont la fiche est ouverte (son id), ou null. */
    sheetOf: () => sheet?.id ?? null,
    /** Ce qui reste à garder l'est maintenant (la page quittée, un autre projet). */
    flush: () => Promise.all([...local.keys()].map(flush)),
  };
}
