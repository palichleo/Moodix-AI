import { closePopup, openPopup } from './glass-menu.mjs';

/**
 * The model and its reflection, chosen in the bar of the chat. One pill beside « Joindre », « DeepSeek… Medium ⌄ »: the
 * name of the model cut early, then its level (the whole name in its bubble). Its window: setupModelChoice below.
 * (0.6.842, Léo le 05/12) The same pill in the small window of the conversation, reduced to the name of the model
 * (chat/menus.css); and a model that can no longer serve (`options.unusable`: an account of ChatGPT whose plan ended, a
 * session expired, a key refused) is greyed with that reason: the pill (its bubble), its models and its levels.
 */
export const EFFORT_NAMES = Object.freeze({
  none: 'None',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
});
/** Un niveau comme le menu le dit : celui que la table ne connaît pas (« ultra ») prend sa majuscule comme les autres. */
export const effortName = value => EFFORT_NAMES[value] ?? String(value).charAt(0).toUpperCase() + String(value).slice(1);
// The local model reflects at one of four levels, named in English like those of a remote model. Their values are
// what goes with a message (`thinking`): false and true are the « Off » and « On » of before, « low » and « medium »
// give the reflection a budget of tokens (rust/crates/axolithe-agent/src/reflexion.rs).
export const THINKING_LEVELS = Object.freeze([
  [false, 'Instant'],
  ['low', 'Low'],
  ['medium', 'Medium'],
  [true, 'High'],
]);
/** The level a value kept says: what is none of them (nothing, a word unknown) is the whole reflection. */
export const thinkingLevel = value => (value === false || value === 'low' || value === 'medium' ? value : true);
const thinkingName = value => THINKING_LEVELS.find(([level]) => level === thinkingLevel(value))[1];
const REFUSED = 'Ce service refuse la force choisie : elle n’est pas envoyée avec ce modèle.';
// The models of a service shown at once in the menu; the filter finds the others.
export const SHOWN = 200;

/**
 * (0.6.842) Why the remote model in use can no longer serve, '' when it can: the words of its service, read by the
 * server with its models (`options.unusable`), the ones the list of the settings says on its line.
 */
export const unusableOf = (status, options) => (status?.remote && options?.unusable) || '';
/**
 * What the pill says of the model: the remote model by its name in the listing, else as last known (`known`: the
 * recent ones, the list of its service), never its bare id when a name is known; or the local one.
 */
export function modelLabel(status, options, localName = '', known = '') {
  if (!status?.remote) return localName || 'Aucun LLM';
  return options?.models?.find(item => item.id === status.remote.model)?.name ?? (known || status.remote.model || '');
}
/**
 * The reflection that goes with the next message, `{ label, off, why }`: the level kept for the connection (the
 * one sent), or one of its four levels for the local model. `label`: what the pill says after the name, empty when no level
 * goes or none is chosen. `off`: none goes (the local model without, « None », a model with nothing to choose, a
 * service that refuses it); `why`, then.
 */
export function effortState(status, options, thinking) {
  if (!status?.remote) return { label: thinkingName(thinking), off: thinking === false, why: '' };
  if (options?.ignored) return { label: '', off: true, why: REFUSED };
  // The level kept goes with the message (the server sends it whatever the listing says): said.
  const effort = status.remote.effort;
  if (effort) return { label: effortName(effort), off: effort === 'none', why: '' };
  // None kept, and the model lists none: it reflects as it does, nothing to choose.
  if (options && !options.error && !(options.efforts ?? []).length)
    return { label: '', off: true, why: 'Ce modèle ne propose pas de réglage de la réflexion.' };
  // None chosen yet: none is sent, the service reflects as it does by default.
  return { label: '', off: false, why: 'Aucune force choisie : le service décide.' };
}

/** The quantization a GGUF file says in its name (« Q6_K », « IQ3_XXS », « BF16 »), '' when it says none. */
export function quantOf(path) {
  const file = String(path || '')
    .split(/[\\/]/)
    .pop()
    .replace(/\.gguf$/i, '')
    // (20/12) A model in several files: « …-Q3_K_XL-00001-of-00003.gguf ».
    .replace(/-\d{5}-of-\d{5}$/i, '');
  const found = /(?:^|[-_.])((?:I?Q\d(?:_[A-Z0-9]+)*)|BF16|F16|F32)$/i.exec(file);
  return found ? found[1].toUpperCase() : '';
}
/**
 * (Léo le 20/12 : « le nom des modèles est un peu trop long […] avant, c'était plus clair ») The name of a local LLM as
 * the menu and the pill say it: without the quantization at its end, which its file says and the menu shows at its
 * right (« Qwen4-35B-A3B-Q4_K_M », Q4_K_M › « Qwen4-35B-A3B »). Its whole name stays in its bubble.
 */
export function shortName(name, quant = '') {
  const whole = String(name || '').trim(),
    end = whole.length - quant.length;
  if (!quant || end < 2 || whole.slice(end).toUpperCase() !== quant.toUpperCase() || !/[-_. ]/.test(whole[end - 1]))
    return whole;
  return whole.slice(0, end - 1).replace(/[-_. ]+$/, '') || whole;
}
/**
 * Les LLM de cet ordinateur, les mêmes que « Vos LLM » (Paramètres › Axolithe) : ceux déjà choisis une fois, puis ceux
 * trouvés dans leurs dossiers (`trouve`). (23/12, Léo : un modèle neuf était dans les Paramètres, pas ici.)
 */
const surCetOrdinateur = ({ models, detected = [], facts = {} }) =>
  [
    ...models,
    ...detected.filter(item => !models.some(saved => saved.id === item.id)).map(item => ({ ...item, trouve: true })),
    // (Le serveur n'a rien trouvé à son chemin : déplacé, effacé, ou son disque débranché.)
  ].map(item => (facts?.[item.id] === null ? { ...item, absent: true } : item));
/** The same model: a local one by its profile, a remote one by its connection and its model. */
const same = (a, b) => a?.kind === b?.kind && a?.id === b?.id && (a.kind === 'local' || a.model === b.model);

/**
 * (20/12, maquette « Axolithe 2 », MdModelMenu, corrigée par Léo) The pill opens one window of glass over itself: a list
 * that scrolls in its block, then a fixed block of the levels of reflection of the model in use.
 * - RÉCENTS: the five models used last, wherever they are from (the one in use first); LOCAL: the LLMs of this
 *   computer, each with its quantization; GRATUIT: the free models of OpenRouter, when it is connected; CLOUD: one
 *   line per service connected. A service opens its models in the same window (its recent ones first), an arrow back.
 * - A local LLM is chosen here as in Paramètres › Axolithe (POST /api/models/select): another one that ran leaves
 *   the card, the one chosen starts with the next message. A remote model: its service and itself in one request
 *   (POST /api/remote/choice, the local model leaving the card): refused, the chat keeps the model it had.
 * - The levels at the foot, centred, without a word before them: those the model in use takes, and only those.
 * - The list fades into the foot only while models remain below.
 * - (Léo le 20/12 : « quand on clique sur un fournisseur […] il charge. Alors qu'avant, ça ne chargeait pas ») The
 *   models of each service are read once, as the window first opens (those of the service in use are its options,
 *   read with the page), and kept as long as the page: a service opened shows them at once. A list that failed is
 *   read again at the next opening. What is still read waits behind a fine line where a light slides.
 * - (Léo le 20/12 : « ça devrait se fermer uniquement si l'utilisateur clique à côté ») A model or a level chosen
 *   leaves the window open, the choice shown on its line; it closes at a click beside it, Échap, Tab or the pill. The
 *   lines stay where they were until it closes (RÉCENTS takes the new one at the next opening): nothing jumps.
 * Greyed with its reason, never hidden: a service that can no longer serve, a choice while a reply is written.
 */
export function setupModelChoice({
  $,
  api,
  node,
  icon = () => node('span'),
  getStatus,
  getThinking,
  setThinking,
  getLocalName = () => '',
  getLocals = () => [],
  getLocalPath = () => '',
  getRecents = () => [],
  setRecents = async () => {},
  onLocal = () => {},
  onStatus = () => {},
  notice = () => {},
  view = globalThis,
}) {
  const button = $('model-choice'),
    nameText = $('model-choice-text'),
    levelText = $('effort-choice-text'),
    root = $('model-choice-menu'),
    page = button.ownerDocument;
  let options = null,
    // The connection the options are of: asked again when another is chosen.
    of = null,
    loading = null,
    // The services connected (GET /api/remote), and the models of each one, read as the window first opens and kept.
    services = null,
    // The LLMs of this computer (GET /api/models), read as the window opens.
    locals = null,
    listed = new Map(),
    // The page shown: the main list, or a service (its connection id).
    shown = 'main',
    filter = '',
    working = false,
    // (20/12) Since a choice in this opening: RÉCENTS as shown then, and the recent ones kept then; null before.
    held = null,
    // The keys moved the focus since the window opened: what is read meanwhile leaves it where it is.
    moved = false,
    list = null,
    foot = null;
  root.tabIndex = -1;
  // Ce qui se redessine, sous la recherche : elle garde son texte et son curseur.
  const body = node('div', 'model-menu-body'),
    search = node('label', 'panneau-tete model-menu-search'),
    field = node('input', 'model-menu-filter');
  field.type = 'text';
  field.placeholder = 'Chercher un modèle';
  field.setAttribute('aria-label', 'Chercher un modèle');
  field.setAttribute('autocomplete', 'off');
  field.setAttribute('spellcheck', 'false');
  field.addEventListener('input', () => search_(field.value));
  search.append(icon('cherche'), field);
  /** Les mots cherchés ; `null` : le champ se vide (une autre page). */
  function search_(words) {
    filter = words ?? '';
    if (words === null) field.value = '';
    if (list) list.scrollTop = 0;
    draw();
  }

  const localList = () => locals ?? getLocals();
  /**
   * (20/12) A remote model by its name: in the list of its service read here, in the options of the one in use, as kept
   * with the recent ones; its id only when none says a name (a recent one kept by its id: « ~recursive/flint… »).
   */
  function remoteName(id, model, stored = '') {
    const named = models => models?.find(item => item.id === model)?.name,
      kept = entry => (entry?.kind === 'remote' && entry.id === id && entry.model === model && entry.name !== model ? entry.name : '');
    return (
      named(listed.get(id)?.models) ||
      (getStatus()?.remote?.id === id ? named(options?.models) : '') ||
      (stored !== model ? stored : '') ||
      (getRecents() ?? []).map(kept).find(Boolean) ||
      model
    );
  }
  const localNow = () => (getStatus()?.remote ? null : localList().find(item => item.modelPath === getLocalPath()) ?? null);
  /** The model in use, as a recent one. */
  function current() {
    const status = getStatus();
    if (status?.remote) {
      const model = status.remote.model;
      if (!model) return null;
      return {
        kind: 'remote',
        id: status.remote.id,
        model,
        name: remoteName(status.remote.id, model),
        note: status.remote.name ?? '',
      };
    }
    const local = localNow();
    return local ? { kind: 'local', id: local.id, name: local.name, note: quantOf(local.modelPath) } : null;
  }
  /** The recent ones that can still be chosen, the one in use first, five at most. */
  function recents() {
    if (held) return held.main;
    const now = current(),
      connections = services?.connections ?? [],
      known = entry =>
        entry.kind === 'local' ? localList().some(item => item.id === entry.id) : connections.some(item => item.id === entry.id);
    const kept = (getRecents() ?? []).filter(entry => entry && known(entry) && !same(entry, now));
    return [...(now ? [now] : []), ...kept].slice(0, 5);
  }
  /** `entry` is now in use; `left`, the one in use before it, was used too (chosen in the settings, say). */
  async function remember(entry, left = null) {
    const next = [entry, left, ...(getRecents() ?? [])]
      .filter(Boolean)
      .filter((one, at, all) => all.findIndex(other => same(other, one)) === at)
      .slice(0, 5);
    try {
      await setRecents(next);
    } catch {
      // Not kept: the menu still works, the list of the recent ones is what it was.
    }
  }

  /** One line of the list: a model (radio), or a service (opens its models). */
  function line(label, { note = '', whole = label, chosen = false, opens = false, off = '', key = '', onclick }) {
    const element = node('button', 'model-menu-item' + (chosen ? ' is-chosen' : ''));
    element.type = 'button';
    element.setAttribute('role', opens ? 'menuitem' : 'menuitemradio');
    if (!opens) element.setAttribute('aria-checked', String(chosen));
    else element.setAttribute('aria-haspopup', 'menu');
    element.dataset.key = key;
    const name = node('span', 'model-menu-name', label);
    element.append(name);
    if (note) element.append(node('span', 'model-menu-note', note));
    if (opens) {
      element.append(icon('droite', 'petite'));
    }
    // Its whole name in its bubble (a local one with its quantization).
    element.dataset.tip = off || (note && !opens ? `${whole} · ${note}` : whole);
    // Greyed with its reason (in its bubble), still reached by the keys; nothing while a choice is under way.
    if (off || working) element.setAttribute('aria-disabled', 'true');
    element.onclick = () => {
      if (off || working) return;
      onclick();
    };
    return element;
  }
  const heading = text => node('div', 'model-menu-heading intitule', text);
  const said = (text, className = 'model-menu-empty') => node('p', className, text);
  /** (20/12) What is being read: its words, small, over a fine line where a light slides (chat/menus.css). */
  function waiting(text) {
    const box = node('div', 'model-menu-loading'),
      track = node('span', 'model-menu-loading-track');
    box.setAttribute('role', 'progressbar');
    box.setAttribute('aria-label', text);
    track.setAttribute('aria-hidden', 'true');
    box.append(node('span', 'model-menu-loading-words', text), track);
    return box;
  }

  /** Why nothing can be chosen now, '' when something can. */
  const busy = () => (getStatus()?.busy ? 'Attendez la fin de la réponse ou de la génération en cours.' : '');

  function recentLine(entry) {
    const now = current(),
      local = entry.kind === 'local';
    return line(local ? shortName(entry.name, entry.note) : remoteName(entry.id, entry.model, entry.name), {
      whole: local ? entry.name : remoteName(entry.id, entry.model, entry.name),
      note: entry.note,
      chosen: same(entry, now),
      off: busy(),
      // (Its own key: the same model is also in its section, and a key says one line.)
      key: entry.kind === 'local' ? `recent:local:${entry.id}` : `recent:remote:${entry.id}:${entry.model}`,
      onclick: () => {
        if (same(entry, current())) return;
        if (entry.kind === 'local') void chooseLocal(localList().find(item => item.id === entry.id));
        else void chooseRemote(services.connections.find(item => item.id === entry.id), entry.model, entry.name);
      },
    });
  }
  /** Un LLM de cet ordinateur. */
  function localLine(local) {
    const entry = { kind: 'local', id: local.id },
      quant = quantOf(local.modelPath);
    return line(shortName(local.name, quant), {
      whole: local.name,
      note: quant,
      chosen: same(entry, current()),
      off: busy() || (local.absent ? 'Fichier introuvable : ' + local.modelPath : ''),
      key: `local:${local.id}`,
      onclick: () => !same(entry, current()) && void chooseLocal(local),
    });
  }
  /** Un modèle d'un service. */
  function remoteLine(connection, model, note = '') {
    const entry = { kind: 'remote', id: connection.id, model: model.id },
      gone = getStatus()?.remote?.id === connection.id ? unusableOf(getStatus(), options) : '';
    return line(model.name || model.id, {
      note,
      chosen: same(entry, current()),
      off: gone || busy(),
      key: `remote:${connection.id}:${model.id}`,
      onclick: () => !same(entry, current()) && void chooseRemote(connection, model.id, model.name || model.id),
    });
  }
  const cherche = () => {
    const words = filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? text => words.every(word => text.toLowerCase().includes(word)) : null;
  };
  /** Ce qui est cherché, où que ce soit : cet ordinateur, puis chaque service. */
  function foundItems(matches) {
    const parts = [],
      locals = localList().filter(local => matches(local.name));
    if (locals.length) parts.push(heading('Sur cet ordinateur'), ...locals.map(localLine));
    for (const connection of services?.connections ?? []) {
      const read = listed.get(connection.id),
        name = connection.name || connection.preset,
        found = (read?.models ?? []).filter(model => matches(`${model.name ?? ''} ${model.id}`));
      if (read?.loading) parts.push(heading(name), waiting('Lecture des modèles'));
      else if (found.length) parts.push(heading(name), ...found.slice(0, SHOWN).map(model => remoteLine(connection, model)));
    }
    return parts.length ? parts : [said('Aucun modèle à ce nom.')];
  }
  /** The main page: RÉCENTS, LOCAL, GRATUIT, CLOUD. */
  function mainItems() {
    const matches = cherche();
    if (matches) return foundItems(matches);
    const parts = [],
      connections = services?.connections ?? [],
      router = connections.find(item => item.preset === 'openrouter');
    const recent = recents();
    if (recent.length) parts.push(heading('Récents'), ...recent.map(recentLine));
    const locals = localList();
    parts.push(heading('Sur cet ordinateur'));
    if (!locals.length) parts.push(said('Aucun LLM sur cet ordinateur : ajoutez-en un dans Paramètres › Axolithe.'));
    parts.push(...locals.map(localLine));
    if (router) {
      const read = listed.get(router.id),
        free = (read?.models ?? []).filter(model => String(model.id).endsWith(':free'));
      parts.push(heading('Gratuit'));
      if (!read || read.loading) parts.push(waiting('Lecture des modèles'));
      else if (read.error) parts.push(said(read.error, 'model-menu-error'));
      else if (!free.length) parts.push(said('OpenRouter ne propose aucun modèle gratuit en ce moment.'));
      parts.push(...free.map(model => remoteLine(router, model, router.name || 'OpenRouter')));
    }
    if (connections.length) {
      parts.push(heading('Cloud'));
      for (const connection of connections)
        parts.push(
          line(connection.name || connection.preset, {
            opens: true,
            key: `service:${connection.id}`,
            onclick: () => openService(connection),
          }),
        );
    } else if (services) parts.push(heading('Cloud'), said('Aucun service connecté : Paramètres › Axolithe.'));
    else parts.push(heading('Cloud'), waiting('Lecture des services'));
    return parts;
  }
  /** A service: its recent models first, then the others. */
  function serviceItems(connection) {
    const parts = [],
      read = listed.get(connection.id),
      matches = cherche(),
      back = node('button', 'model-menu-back');
    back.type = 'button';
    back.dataset.key = 'back';
    back.setAttribute('aria-label', 'Revenir à la liste des modèles');
    back.dataset.tip = 'Revenir à la liste des modèles';
    back.append(icon('droite', 'petite'), node('span', 'model-menu-name', connection.name || connection.preset));
    back.onclick = () => showMain();
    parts.push(back);
    const all = read?.models ?? [],
      gone = getStatus()?.remote?.id === connection.id ? unusableOf(getStatus(), options) : '',
      mine = (held?.stored ?? getRecents() ?? []).filter(entry => entry.kind === 'remote' && entry.id === connection.id),
      first = matches ? [] : mine.filter(entry => all.some(model => model.id === entry.model) || !read),
      rest = all.filter(
        model => (!matches || matches(`${model.name ?? ''} ${model.id}`)) && !first.some(entry => entry.model === model.id),
      );
    if (first.length) {
      parts.push(...first.map(entry => remoteLine(connection, { id: entry.model, name: remoteName(connection.id, entry.model, entry.name) })));
      if (rest.length) parts.push(node('hr', 'model-menu-rule'));
    }
    parts.push(...rest.slice(0, SHOWN).map(model => remoteLine(connection, model)));
    if (rest.length > SHOWN) parts.push(said(`${SHOWN} modèles montrés sur ${rest.length} : cherchez-en un par son nom.`));
    if (!read || read.loading) parts.push(waiting('Lecture des modèles'));
    else if (read.error) parts.push(said(read.error, 'model-menu-error'));
    else if (!rest.length && !first.length) parts.push(said(matches ? 'Aucun modèle à ce nom.' : 'Aucun modèle trouvé.'));
    if (gone) parts.push(said(gone, 'model-menu-error'));
    return parts;
  }
  /** The fixed foot: the levels of the model in use, centred. */
  function footItems() {
    const status = getStatus(),
      group = node('div', 'model-menu-levels');
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', 'Niveau de réflexion');
    const level = (label, chosen, key, onclick, off = '') => {
      const element = node('button', 'model-menu-level' + (chosen ? ' is-chosen' : ''), label);
      element.type = 'button';
      element.setAttribute('role', 'radio');
      element.setAttribute('aria-checked', String(chosen));
      element.dataset.key = key;
      element.dataset.tip = off || `Réflexion : ${label}`;
      if (off || working) element.setAttribute('aria-disabled', 'true');
      element.onclick = () => !(off || working) && onclick();
      return element;
    };
    if (!status?.remote) {
      for (const [on, label] of THINKING_LEVELS)
        group.append(
          level(label, thinkingLevel(getThinking()) === on, `thinking:${on}`, () => {
            setThinking(on);
            render();
          }),
        );
      return [group];
    }
    const levels = options?.efforts ?? [],
      gone = unusableOf(status, options);
    for (const value of levels)
      group.append(
        level(
          effortName(value),
          value === options.effort,
          `effort:${value}`,
          () => value !== options.effort && void chooseEffort(value),
          gone || busy(),
        ),
      );
    if (levels.length) return [group, ...(options?.ignored ? [said(REFUSED)] : [])];
    if (!options) return [said('Lecture des niveaux…', 'model-menu-levels-none')];
    return [said(gone || options.error || 'Ce modèle ne propose pas de réglage de la réflexion.', 'model-menu-levels-none')];
  }
  /** Une rangée de niveaux tant qu'ils y tiennent ; dans une fenêtre trop étroite, deux. */
  function rows() {
    const group = foot?.querySelector('.model-menu-levels');
    if (!group || !(group.scrollWidth > group.clientWidth + 1)) return false;
    group.style.gridAutoFlow = 'row';
    group.style.gridTemplateColumns = `repeat(${Math.ceil(group.children.length / 2)}, auto)`;
    return true;
  }
  /** The list fades into the foot only while models remain below. */
  function fade() {
    if (!list) return;
    const more = list.scrollHeight - list.scrollTop - list.clientHeight > 1;
    if (more) list.setAttribute('data-more', '');
    else list.removeAttribute('data-more');
  }
  function draw() {
    if (root.hidden) return;
    const connection = shown === 'main' ? null : services?.connections?.find(item => item.id === shown);
    if (shown !== 'main' && !connection) shown = 'main';
    const top = list?.scrollTop ?? 0,
      // The line that has the focus keeps it, drawn again (the services read meanwhile, a choice greyed then lit).
      focused = root.contains(page.activeElement) ? page.activeElement?.dataset?.key : null;
    list = node('div', 'model-menu-list');
    list.setAttribute('role', 'menu');
    list.setAttribute('aria-label', connection ? `Modèles de ${connection.name || connection.preset}` : 'Modèles');
    list.append(...(connection ? serviceItems(connection) : mainItems()));
    list.addEventListener('scroll', fade);
    foot = node('div', 'model-menu-foot');
    foot.append(...footItems());
    body.replaceChildren(list, foot);
    if (body.parentNode !== root) root.replaceChildren(search, body);
    list.scrollTop = top;
    // Placed again over the pill: what is read meanwhile changes its height, and it must never cover the pill.
    const place = () => openPopup(root, button, { view, align: 'start', prefer: 'above', gap: 12 });
    place();
    if (rows()) place();
    if (focused) root.querySelector(`[data-key="${focused}"]`)?.focus?.();
    fade();
  }
  /**
   * The models of a service, read once and kept (a list that failed, read again); those of the service in use are
   * its options, already read with the page.
   */
  async function readService(connection, { again = false } = {}) {
    const known = listed.get(connection.id),
      // Son adresse changée dans les Paramètres : la liste lue était celle de l'autre serveur.
      from = connection.baseUrl;
    if (known && !known.error && !again && known.from === from) return;
    const active = getStatus()?.remote?.id === connection.id;
    if (active && !again && options?.models?.length && of === connection.id) {
      listed.set(connection.id, { from, models: options.models });
      return draw();
    }
    listed.set(connection.id, { from, loading: true, models: [] });
    try {
      // The service in use: its options (its models, its levels) ; another: its models alone.
      const models = active
        ? ((await refresh()) ?? options)?.models
        : (await (await api('remote/models', connection)).json()).models;
      listed.set(connection.id, { from, models: Array.isArray(models) ? models : [] });
    } catch (error) {
      listed.set(connection.id, { from, models: [], error: error.message });
    }
    draw();
  }
  function openService(connection) {
    shown = connection.id;
    search_(null);
    void readService(connection);
    root.querySelector('.model-menu-item:not([aria-disabled])')?.focus?.() ?? root.querySelector('.model-menu-back')?.focus?.();
  }
  function showMain() {
    const from = shown;
    shown = 'main';
    search_(null);
    root.querySelector(`[data-key="service:${from}"]`)?.focus?.();
  }

  /** A choice under way: everything greyed, then the menu shows it, open (or what refused it, said). */
  async function working_(task) {
    if (working) return;
    held ??= { main: recents(), stored: [...(getRecents() ?? [])] };
    working = true;
    draw();
    try {
      await task();
    } catch (error) {
      notice(error.message);
    } finally {
      working = false;
      render();
    }
  }
  /** A local LLM, as Paramètres › Axolithe chooses it: another one that ran leaves the card. */
  const chooseLocal = local =>
    local &&
    working_(async () => {
      const left = current();
      // Trouvé dans un dossier : gardé d'abord, comme par « Vos LLM ».
      if (local.trouve) {
        await api('models/add', { name: local.name, modelPath: local.modelPath, projectorPath: local.projectorPath });
        local.trouve = false;
      }
      // Un modèle distant répondait : le chat lui est repris dans la même demande ; refusée, il garde le sien.
      const selected = await (await api('models/select', { id: local.id, ...(getStatus()?.remote ? { chat: true } : {}) })).json();
      onLocal(selected);
      onStatus(selected.status);
      await remember({ kind: 'local', id: local.id, name: local.name, note: quantOf(local.modelPath) }, left);
    });
  /** A remote model, and its service when the chat answers with another one: both are taken, or neither. */
  const chooseRemote = (connection, model, name) =>
    connection &&
    working_(async () => {
      const left = current();
      const service = getStatus()?.remote?.id === connection.id ? {} : { id: connection.id },
        result = await (await api('remote/choice', { ...service, model })).json();
      options = result.options;
      of = getStatus()?.remote?.id ?? null;
      onStatus(result.status);
      await remember({ kind: 'remote', id: connection.id, model, name, note: connection.name || connection.preset }, left);
    });
  const chooseEffort = effort =>
    working_(async () => {
      const result = await (await api('remote/choice', { effort })).json();
      options = result.options;
      onStatus(result.status);
    });

  const beside = event => {
    if (![root, button].some(part => part.contains(event.target))) close();
  };
  /** ↓ ↑ from one line to the next, around ; → opens a service, ← or Échap comes back from it ; ← → from one level
   * to the next ; Tab leaves. */
  const keys = event => {
    if (root.hidden) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (filter) search_(null);
      else if (shown !== 'main') showMain();
      else close({ refocus: true });
      return;
    }
    if (!root.contains(page.activeElement) && page.activeElement !== root) return;
    moved = true;
    const inField = page.activeElement === field;
    // Une lettre tapée n'importe où cherche ; Entrée prend le premier trouvé.
    if (!inField && event.key?.length === 1 && event.key !== ' ' && !(event.ctrlKey || event.altKey || event.metaKey)) return void field.focus();
    if (inField && event.key === 'Enter') {
      event.preventDefault();
      if (filter.trim()) list?.querySelector('.model-menu-item:not([aria-disabled])')?.click();
      return;
    }
    const lines = [...root.querySelectorAll('button:not([aria-disabled])')],
      at = lines.indexOf(page.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!lines.length) return;
      if (at < 0) return void (event.key === 'ArrowDown' ? lines[0] : lines.at(-1)).focus();
      lines[(at + (event.key === 'ArrowDown' ? 1 : lines.length - 1)) % lines.length].focus();
    } else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && page.activeElement?.classList?.contains('model-menu-level')) {
      event.preventDefault();
      const levels = [...root.querySelectorAll('.model-menu-level:not([aria-disabled])')],
        here = levels.indexOf(page.activeElement);
      levels[(here + (event.key === 'ArrowRight' ? 1 : levels.length - 1)) % levels.length]?.focus();
    } else if (event.key === 'ArrowRight' && page.activeElement?.getAttribute?.('aria-haspopup') === 'menu') {
      event.preventDefault();
      page.activeElement.click();
    } else if (event.key === 'ArrowLeft' && shown !== 'main' && !inField) {
      event.preventDefault();
      showMain();
    } else if (event.key === 'Tab') close();
  };
  function close({ refocus = false } = {}) {
    if (root.hidden) return;
    closePopup(root);
    root.replaceChildren();
    list = foot = null;
    shown = 'main';
    filter = field.value = '';
    held = null;
    button.setAttribute('aria-expanded', 'false');
    page.removeEventListener('pointerdown', beside, true);
    page.removeEventListener('keydown', keys, true);
    render();
    if (refocus) button.focus();
  }
  async function open() {
    if (!root.hidden || button.disabled) return;
    shown = 'main';
    filter = field.value = '';
    moved = false;
    held = null;
    root.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    delete button.dataset.tip;
    page.addEventListener('pointerdown', beside, true);
    page.addEventListener('keydown', keys, true);
    draw();
    const focusChosen = () =>
      (root.querySelector('.model-menu-item.is-chosen') ?? root.querySelector('.model-menu-item') ?? root).focus?.();
    focusChosen();
    // What the window shows of this computer and of the services: read as it opens (the chosen one's levels as well).
    const reading = [];
    if (getStatus()?.remote) reading.push(refresh());
    reading.push(
      api('models')
        .then(response => response.json())
        .then(library => {
          if (Array.isArray(library?.models)) locals = surCetOrdinateur(library);
          draw();
        })
        .catch(() => {}),
    );
    try {
      services = await (await api('remote')).json();
    } catch {
      services = { connections: [] };
    }
    draw();
    // Each service's models, read now if they are not yet: a service opened shows them at once.
    for (const connection of services.connections ?? []) reading.push(readService(connection));
    await Promise.all(reading);
    draw();
    // Read now: the model in use has the focus, unless the keys took it elsewhere meanwhile.
    if (!root.hidden && !moved) focusChosen();
  }
  button.onclick = () => (root.hidden ? void open() : close());

  function render() {
    const status = getStatus();
    if ((status?.remote?.id ?? null) !== of) {
      options = null;
      of = status?.remote?.id ?? null;
    }
    // A remote model whose models are not read yet (the page just opened): read now, for the name of its model and
    // its levels.
    if (status?.remote && options === null && !loading) void refresh();
    const localWhole = getLocalName(),
      known = status?.remote?.model ? remoteName(status.remote.id, status.remote.model) : '',
      name = modelLabel(status, options, shortName(localWhole, quantOf(getLocalPath())), known),
      reflection = effortState(status, options, getThinking()),
      // Its whole name in its bubble and for whoever hears it.
      modelTip = status?.remote
        ? `Modèle : ${name}${status.remote.name ? ' · ' + status.remote.name : ''}`
        : `Modèle local : ${localWhole || name}`,
      effortTip = reflection.why || `Réflexion : ${reflection.label}`,
      // (0.6.842) It can no longer serve: the pill greyed, why in its bubble, in the place of its level.
      gone = unusableOf(status, options),
      after = gone || effortTip;
    nameText.textContent = name;
    levelText.textContent = reflection.label;
    levelText.hidden = !reflection.label;
    button.classList.toggle('is-off', Boolean(gone));
    // The name and the level for whoever hears it, the reason when no level goes.
    button.setAttribute('aria-label', `${modelTip}. ${after}`);
    // No tip over the menu open over the pill.
    // Grisé pendant qu'Axolithe répond : il dit pourquoi.
    if (root.hidden) button.dataset.tip = button.disabled ? `${modelTip}\nIl se change quand Axolithe a fini.` : `${modelTip} · ${after}`;
    else delete button.dataset.tip;
    if (!root.hidden && !working) draw();
  }
  function refresh({ again = false } = {}) {
    const status = getStatus();
    if (!status?.remote) {
      options = null;
      render();
      return Promise.resolve(null);
    }
    loading ??= (async () => {
      try {
        options = (await (await api('remote/options' + (again ? '?again=1' : ''))).json()).options;
      } catch (error) {
        const { model, effort } = status.remote;
        options = { models: [], efforts: [], error: error.message, model, effort };
      } finally {
        of = status.remote.id;
        loading = null;
      }
      render();
      return options;
    })();
    return loading;
  }
  render();
  /** Le modèle qui répond maintenant, tel que la saisie le nomme. */
  const nom = () => current()?.name ?? '';
  return { render, refresh, open, close, nom };
}
