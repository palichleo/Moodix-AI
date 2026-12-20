import { closePopup, openPopup } from './glass-menu.mjs';

/**
 * The model and its reflection, chosen in the bar of the chat. (0.6.595, maquette « Accueil · menu du modèle »)
 * One pill beside « Joindre », « GPT-6.1 Terra Medium ⌄ »: the name, then the level. A click opens one menu of
 * glass over the pill, with two lines, « Modèle · GPT-6.1 Terra › » and « Réflexion · Medium › »; the pointer on
 * a line, or a click, opens its list beside it, never both lists at once.
 * - « Modèle »: with a remote model, its models (a filter when they are many), kept as the last choice by the
 *   server (POST /api/remote/choice); with the local model, its name. At the foot, « Changer de service… » or
 *   « Changer de modèle… » opens Paramètres › Moodix AI: nothing is started or stopped from the bar.
 * - « Réflexion »: the levels the remote model takes, in English (None, Low, Medium…: the one exception to the
 *   French of Moodix), or with the local model, Instant, Low, Medium or High. Its list says why there is none to choose, or why the
 *   service refuses the one chosen; the line of the menu is greyed then.
 * The pill says what goes with the next message as soon as the page opens; a choice closes the menu.
 * (0.6.842, Léo le 05/12) The same pill in the small window of the conversation, reduced to the name of the model
 * (moodix.css); and a model that can no longer serve (`options.unusable`: an account of ChatGPT whose plan ended, a
 * session expired, a key refused) is greyed with that reason: the pill (its bubble), the two lines, each model and
 * each level (their bubble), and once in words in the list. Greyed, never hidden: the menu still opens, « Changer de
 * service… » still leads to the settings.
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
// The local model reflects at one of four levels, named in English like those of a remote model. Their values are
// what goes with a message (`thinking`): false and true are the « Off » and « On » of before, « low » and « medium »
// give the reflection a budget of tokens (rust/crates/moodix-agent/src/reflexion.rs).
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
const FILTER_FROM = 12;
// The models shown at once in the menu; the filter finds the others.
export const SHOWN = 200;
const GAP = 6,
  MARGIN = 8;

/**
 * (0.6.842) Why the remote model in use can no longer serve, '' when it can: the words of its service, read by the
 * server with its models (`options.unusable`), the ones the list of the settings says on its line.
 */
export const unusableOf = (status, options) => (status?.remote && options?.unusable) || '';
/** What the pill says of the model: the remote model by its name in the listing, or the local one. */
export function modelLabel(status, options, localName = '') {
  if (!status?.remote) return localName || 'Aucun LLM';
  return options?.models?.find(item => item.id === status.remote.model)?.name ?? status.remote.model ?? '';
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
  if (effort && EFFORT_NAMES[effort]) return { label: EFFORT_NAMES[effort], off: effort === 'none', why: '' };
  // None kept, and the model lists none: it reflects as it does, nothing to choose.
  if (options && !options.error && !(options.efforts ?? []).length)
    return { label: '', off: true, why: 'Ce modèle ne propose pas de réglage de la réflexion.' };
  // None chosen yet: none is sent, the service reflects as it does by default.
  return { label: '', off: false, why: 'Aucune force choisie : le service décide.' };
}

export function setupModelChoice({
  $,
  api,
  node,
  getStatus,
  getThinking,
  setThinking,
  getLocalName = () => '',
  openModels = null,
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
    filter = '',
    working = false,
    // The list open beside the menu: « model » or « effort ».
    shownList = null;
  const rows = {},
    // What each line says, after its label.
    values = {};
  // Focusable themselves: a key pressed while nothing in them can be (the models being read) reaches them.
  root.tabIndex = -1;

  /** One list beside the menu: drawn, placed against it, gone through by the keyboard. */
  function list(key, menuId, drawItems) {
    const menu = $(menuId);
    menu.tabIndex = -1;
    // The list never narrower than it was since it opened (a filter would make it jump).
    let widest = 0;
    const self = { key, menu, draw, open, close, place };
    function place() {
      if (menu.hidden) return;
      const height = view.innerHeight ?? 800,
        width = view.innerWidth ?? 1280;
      menu.style.maxHeight = Math.round(Math.max(160, Math.min(560, height - 2 * MARGIN))) + 'px';
      menu.style.minWidth = '';
      widest = Math.max(widest, Math.round(menu.getBoundingClientRect?.().width ?? 0), 220);
      menu.style.minWidth = widest + 'px';
      if (typeof menu.showPopover !== 'function' || !root.getBoundingClientRect) return;
      try {
        if (!menu.hasAttribute('popover')) menu.setAttribute('popover', 'manual');
        if (!menu.matches(':popover-open')) menu.showPopover();
      } catch {
        return;
      }
      // Beside the menu, at its right (at its left when the window has no room there), their feet level.
      Object.assign(menu.style, { position: 'fixed', inset: 'auto', margin: '0' });
      const edge = root.getBoundingClientRect(),
        size = menu.getBoundingClientRect(),
        right = edge.right + GAP + size.width <= width - MARGIN,
        left = right ? edge.right + GAP : edge.left - GAP - size.width;
      menu.style.left = Math.round(Math.max(MARGIN, Math.min(left, width - size.width - MARGIN))) + 'px';
      const top = Math.min(edge.bottom - size.height, height - size.height - MARGIN);
      menu.style.top = Math.round(Math.max(MARGIN, top)) + 'px';
      menu.dataset.side = right ? 'right' : 'left';
    }
    function draw() {
      menu.replaceChildren(...drawItems(self));
      // Placed again after each drawing: a list read, a filter typed change its size.
      place();
    }
    function open({ focus = false } = {}) {
      if (shownList === self && !menu.hidden) {
        if (focus) first(menu).focus?.();
        return;
      }
      for (const other of lists) if (other !== self) other.close();
      shownList = self;
      filter = '';
      widest = 0;
      menu.hidden = false;
      rows[key]?.setAttribute('aria-expanded', 'true');
      rows[key]?.classList.add('is-open');
      draw();
      if (focus) first(menu).focus?.();
    }
    function close() {
      if (menu.hidden) return;
      closePopup(menu);
      menu.replaceChildren();
      rows[key]?.setAttribute('aria-expanded', 'false');
      rows[key]?.classList.remove('is-open');
      if (shownList === self) shownList = null;
      widest = 0;
    }
    menu.addEventListener('keydown', event => {
      if (event.key === 'ArrowLeft' && event.target?.classList?.contains('glass-menu-filter')) return;
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        close();
        rows[key]?.focus();
        return;
      }
      walk(event, menu);
    });
    return self;
  }
  const first = menu =>
    menu.querySelector('.glass-menu-filter') ??
    menu.querySelector('.is-chosen') ??
    menu.querySelector('button') ??
    menu;
  /** ↓ and ↑ from one line to the next, around; Tab leaves and closes all. */
  function walk(event, menu) {
    const lines = [...menu.querySelectorAll('button:not(:disabled)')],
      at = lines.indexOf(page.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!lines.length) return;
      // From the filter (or the menu itself), ↓ goes to the first, ↑ to the last.
      if (at < 0) return void (event.key === 'ArrowDown' ? lines[0] : lines.at(-1)).focus();
      lines[(at + (event.key === 'ArrowDown' ? 1 : lines.length - 1)) % lines.length].focus();
    } else if (event.key === 'Tab') close();
  }

  const beside = event => {
    const inside = [root, button, ...lists.map(item => item.menu)].some(part => part.contains(event.target));
    if (!inside) close();
  };
  // Échap closes the list open beside, then the menu, wherever the focus is.
  const keys = event => {
    if (event.key !== 'Escape' || root.hidden) return;
    event.preventDefault();
    event.stopPropagation();
    if (shownList) {
      const key = shownList.key;
      shownList.close();
      rows[key]?.focus();
    } else close({ refocus: true });
  };
  function close({ refocus = false } = {}) {
    for (const item of lists) item.close();
    if (root.hidden) return;
    closePopup(root);
    root.replaceChildren();
    for (const key of Object.keys(rows)) delete rows[key];
    button.setAttribute('aria-expanded', 'false');
    page.removeEventListener('pointerdown', beside, true);
    page.removeEventListener('keydown', keys, true);
    render();
    if (refocus) button.focus();
  }
  /** The two lines of the menu: « Modèle · its name › », « Réflexion · its level › ». */
  function row(key, label) {
    const line = node('button', 'glass-menu-item model-choice-row');
    line.type = 'button';
    line.setAttribute('role', 'menuitem');
    line.setAttribute('aria-haspopup', 'menu');
    line.setAttribute('aria-expanded', 'false');
    line.dataset.key = 'row:' + key;
    values[key] = node('span', 'model-choice-row-value');
    line.append(node('span', 'model-choice-row-label', label), values[key], node('span', 'model-choice-row-chevron'));
    line.addEventListener('pointerenter', () => !line.disabled && listOf[key].open());
    line.onclick = () => listOf[key].open({ focus: true });
    line.addEventListener('keydown', event => {
      if (event.key !== 'ArrowRight') return;
      event.preventDefault();
      listOf[key].open({ focus: true });
    });
    rows[key] = line;
    return line;
  }
  /** What the two lines say, as the model and its level are now. */
  function fillRows() {
    if (!rows.model) return;
    const status = getStatus(),
      reflection = effortState(status, options, getThinking()),
      gone = Boolean(unusableOf(status, options));
    values.model.textContent = modelLabel(status, options, getLocalName());
    // No level to choose: the line greyed, its list says why.
    values.effort.textContent = reflection.label || (reflection.why && reflection.off ? '—' : 'Auto');
    rows.effort.classList.toggle('is-off', gone || (reflection.off && !reflection.label));
    // (0.6.842) A model that can no longer serve: its line greyed as well, its list says why.
    rows.model.classList.toggle('is-off', gone);
    for (const line of [rows.model, rows.effort]) line.disabled = working;
  }
  async function open() {
    if (!root.hidden || button.disabled) return;
    filter = '';
    root.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    delete button.dataset.tip;
    page.addEventListener('pointerdown', beside, true);
    page.addEventListener('keydown', keys, true);
    root.replaceChildren(row('model', 'Modèle'), row('effort', 'Réflexion'));
    fillRows();
    openPopup(root, button, { view, align: 'start', prefer: 'above' });
    rows.model.focus?.();
    if (getStatus()?.remote) await refresh();
  }
  button.onclick = () => (root.hidden ? void open() : close());
  root.addEventListener('keydown', event => walk(event, root));

  function item(label, chosen, onclick, { note = '', key = '', off = '' } = {}) {
    const element = node('button', 'glass-menu-item' + (chosen ? ' is-chosen' : ''), label);
    element.type = 'button';
    element.setAttribute('role', 'menuitemradio');
    element.setAttribute('aria-checked', String(chosen));
    element.dataset.key = key;
    if (note) element.append(node('span', 'glass-menu-note', note));
    element.disabled = working;
    // (0.6.842) `off`: why it cannot be chosen. Greyed, its reason in its bubble, still reached by the keys.
    if (off) {
      element.setAttribute('aria-disabled', 'true');
      element.dataset.tip = off;
    }
    element.onclick = off ? () => {} : onclick;
    return element;
  }
  /** « Changer de service… », « Changer de modèle… »: Paramètres › Moodix AI. */
  function elsewhere(label) {
    const element = node('button', 'glass-menu-item glass-menu-action', label);
    element.type = 'button';
    element.setAttribute('role', 'menuitem');
    element.dataset.key = 'settings';
    element.onclick = () => {
      close();
      openModels();
    };
    return element;
  }
  /** A remote choice: kept by the server, then the menu closed and the pill says it. */
  async function choose(change, self) {
    if (working) return;
    working = true;
    self.draw();
    fillRows();
    let done = false;
    try {
      const result = await (await api('remote/choice', change)).json();
      options = result.options;
      onStatus(result.status);
      done = true;
    } catch (error) {
      notice(error.message);
    } finally {
      working = false;
      render();
      if (!self.menu.hidden) {
        // Kept: the menu closes. Refused: the list stays, said, the focus on the one chosen.
        if (done) close({ refocus: true });
        else {
          self.draw();
          (self.menu.querySelector('.is-chosen') ?? self.menu)?.focus?.();
        }
      }
    }
  }

  const models = list('model', 'model-list-menu', () => {
    const status = getStatus(),
      parts = [];
    if (!status?.remote) {
      // The local model: its name; another one is chosen in the settings (the engine starts again).
      const back = () => close({ refocus: true });
      parts.push(item(modelLabel(status, null, getLocalName()), true, back, { key: 'local' }));
      if (openModels) parts.push(node('hr', 'glass-menu-rule'), elsewhere('Changer de modèle…'));
      return parts;
    }
    const all = options?.models ?? [],
      gone = unusableOf(status, options);
    if (all.length > FILTER_FROM) {
      const field = node('input', 'glass-menu-filter');
      field.type = 'search';
      field.placeholder = 'Chercher un modèle…';
      field.value = filter;
      field.setAttribute('aria-label', 'Chercher un modèle');
      field.addEventListener('input', () => {
        filter = field.value;
        models.draw();
        const again = models.menu.querySelector('.glass-menu-filter');
        again?.focus();
        again?.setSelectionRange?.(filter.length, filter.length);
      });
      parts.push(field);
    }
    const words = filter.trim().toLowerCase();
    const shown = words ? all.filter(model => `${model.name} ${model.id}`.toLowerCase().includes(words)) : all;
    const lines = node('div', 'glass-menu-list');
    lines.append(
      ...shown.slice(0, SHOWN).map(model =>
        item(
          model.name,
          model.id === options?.model,
          () => (model.id === options?.model ? close({ refocus: true }) : void choose({ model: model.id }, models)),
          { note: model.id.endsWith(':free') ? 'gratuit' : '', key: `model:${model.id}`, off: gone },
        ),
      ),
    );
    if (shown.length > SHOWN)
      lines.append(
        node('p', 'glass-menu-empty', `${SHOWN} modèles montrés sur ${shown.length} : cherchez-en un par son nom.`),
      );
    // Nothing listed: being read, or nothing matches (what stopped a listing is said below).
    if (!shown.length && !options?.error)
      lines.append(node('p', 'glass-menu-empty', options ? 'Aucun modèle trouvé.' : 'Lecture des modèles…'));
    parts.push(lines);
    // (What stopped the listing; an account that can no longer serve says so in its words, once.)
    if (gone || options?.error) parts.push(node('p', 'glass-menu-error', gone || options.error));
    if (openModels) parts.push(node('hr', 'glass-menu-rule'), elsewhere('Changer de service…'));
    return parts;
  });

  const efforts = list('effort', 'effort-choice-menu', () => {
    const status = getStatus(),
      parts = [];
    if (!status?.remote) {
      for (const [on, label] of THINKING_LEVELS)
        parts.push(
          item(
            label,
            thinkingLevel(getThinking()) === on,
            () => {
              setThinking(on);
              close({ refocus: true });
            },
            { key: `thinking:${on}` },
          ),
        );
      return parts;
    }
    const levels = options?.efforts ?? [],
      gone = unusableOf(status, options);
    parts.push(
      ...levels.map(level =>
        item(
          EFFORT_NAMES[level] ?? level,
          level === options.effort,
          () => (level === options.effort ? close({ refocus: true }) : void choose({ effort: level }, efforts)),
          { key: `effort:${level}`, off: gone },
        ),
      ),
    );
    if (!options) parts.push(node('p', 'glass-menu-empty', 'Lecture des modèles…'));
    else if (!levels.length && !options.error)
      parts.push(node('p', 'glass-menu-empty', 'Ce modèle ne propose pas de réglage de la réflexion.'));
    if (options?.ignored) parts.push(node('p', 'glass-menu-empty', REFUSED));
    // The models not read: no level to offer, and why; a model that can no longer serve, why.
    if (gone || (options?.error && !levels.length)) parts.push(node('p', 'glass-menu-error', gone || options.error));
    return parts;
  });
  const lists = [models, efforts],
    listOf = { model: models, effort: efforts };

  function render() {
    const status = getStatus();
    if ((status?.remote?.id ?? null) !== of) {
      options = null;
      of = status?.remote?.id ?? null;
    }
    // A remote model whose models are not read yet (the page just opened): read now, for the name
    // of its model and its levels.
    if (status?.remote && options === null && !loading) void refresh();
    const name = modelLabel(status, options, getLocalName()),
      reflection = effortState(status, options, getThinking()),
      modelTip = status?.remote
        ? `Modèle : ${name}${status.remote.name ? ' · ' + status.remote.name : ''}`
        : `Modèle local : ${name}`,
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
    if (root.hidden) button.dataset.tip = `${modelTip} · ${after}`;
    else delete button.dataset.tip;
    fillRows();
  }
  function refresh({ again = false } = {}) {
    const status = getStatus();
    if (!status?.remote) {
      options = null;
      render();
      return Promise.resolve();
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
      shownList?.draw();
    })();
    return loading;
  }
  render();
  return { render, refresh, close };
}
