/**
 * (0.6.650) The sub-pages of the settings (parametres-refonte-maquette.md, « Les sous-pages s'ouvrent dans la
 * fenêtre, avec « ‹ Modèles » devant le titre »): in a panel, its pages (`data-settings-page`, '' the tab itself),
 * one shown at a time. A button `data-settings-open="name"` opens one of its panel; `data-settings-back` comes back,
 * the focus on the button that had opened it. `data-settings-go="tab"` leads to another tab (onGo).
 * onChange(panel, page): told after each change.
 *
 * (0.6.802) « ‹ » comes back where one came from, and says so (Léo, 05/12: « jamais une sous-page rangée sous une
 * autre qu'on n'a pas visitée »): a sub-page opened from the tab comes back to the tab (« ‹ Application »), one opened
 * from another sub-page comes back to that one (« ‹ Ajouter un LLM »). Its « ‹ » names the page it leads to. Before,
 * « Journaux » said « ‹ Ordinateur et moteurs » when opened from Application, and « Vos comptes » said « ‹ Moodix AI »
 * when opened from « Ajouter un LLM ».
 */
export function setupSettingsPages({ root, onChange = () => {}, onGo = () => {} }) {
  const pagesOf = panel => [...(panel?.querySelectorAll?.('[data-settings-page]') ?? [])];
  const panelNamed = name => root.querySelector?.(`[data-settings-panel="${name}"]`);
  const pageNamed = (panel, name) => pagesOf(panel).find(page => page.dataset.settingsPage === name);

  // (0.6.732) What had the focus when a sub-page opened from its tab (an icon Réglages of a line, a chip): the focus
  // goes back to it, or to the control of the same name when its list was drawn anew meanwhile.
  const openers = new WeakMap();
  function opener(panel, name) {
    const kept = openers.get(panel);
    if (!kept) return null;
    if (kept.element?.isConnected && !kept.element.closest?.('[hidden]')) return kept.element;
    const page = panel.querySelector(`[data-settings-page="${name}"]`),
      named = [...(page?.querySelectorAll?.('[aria-label]') ?? [])];
    return kept.label ? (named.find(item => item.getAttribute('aria-label') === kept.label) ?? null) : null;
  }
  // (0.6.802) Where each sub-page shown was opened from, when that is another sub-page: panel → Map(page → page).
  const origins = new WeakMap();
  const originsOf = panel => {
    if (!origins.has(panel)) origins.set(panel, new Map());
    return origins.get(panel);
  };
  /** Where « ‹ » of the page `name` leads: the sub-page it was opened from, else the tab (''). */
  const backOf = (panel, name) => {
    const from = originsOf(panel).get(name) || '';
    return from && pageNamed(panel, from) ? from : '';
  };
  /** « ‹ » of the page `name` says the page it leads to: its words, its name for screen readers, its bubble. */
  function nameBack(panel, name) {
    const back = pageNamed(panel, name)?.querySelector?.('.settings-back[data-settings-back]');
    if (!back) return;
    // The name of the tab is the one written in the page (index.html), kept the first time.
    back.dataset.settingsTab ??= back.textContent.trim();
    const to = backOf(panel, name),
      title = to && pageNamed(panel, to)?.querySelector?.('.settings-panel-title')?.textContent.trim(),
      said = title || back.dataset.settingsTab;
    // (A « ‹ » without words is named by its own page: left as it is.)
    if (!said) return;
    if (back.textContent.trim() !== said) {
      // Its words: a span of their own (the pages of Modèles), or a text beside its chevron.
      const words = [...(back.children ?? [])].find(child => child.tagName === 'SPAN');
      if (words) words.textContent = said;
      else {
        for (const piece of [...back.childNodes]) if (piece.nodeType === 3) piece.remove();
        back.append(said);
      }
    }
    back.setAttribute('aria-label', 'Revenir à ' + said);
    // (help-tips.mjs takes a title into its bubble; one already taken is its `data-tip`.)
    if (back.dataset.tip !== undefined) back.dataset.tip = 'Revenir à ' + said;
    else back.title = 'Revenir à ' + said;
  }
  /**
   * `way: false`: the page shown keeps no way back but its tab (a tab whose pages lead their own way: Modèles, Cloud,
   * whose « ‹ » have their own code).
   */
  function show(panel, name, { focus = false, way = true } = {}) {
    if (!panel) return;
    const from = panel.dataset.page || '';
    if (!pageNamed(panel, name)) name = '';
    const kept = originsOf(panel);
    if (!name) kept.clear();
    else if (from !== name) {
      // Back to the page this one was opened from: nothing new to remember, and the way there is forgotten.
      if (kept.get(from) === name) kept.delete(from);
      // Opened from another sub-page: « ‹ » leads back to it. From the tab: to the tab.
      else if (from && way) kept.set(name, from);
      else kept.delete(name);
    }
    if (!from && name) {
      const active = root.ownerDocument?.activeElement;
      const label = active?.getAttribute?.('aria-label');
      openers.set(panel, panel.contains?.(active) ? { element: active, label } : null);
    }
    for (const page of pagesOf(panel)) page.hidden = page.dataset.settingsPage !== name;
    panel.dataset.page = name;
    if (name) nameBack(panel, name);
    onChange(panel.dataset.settingsPanel, name);
    if (!focus) return;
    // In a sub-page, the focus on « ‹ »; back, on the button that had opened the page left.
    const target =
      panel.querySelector(`[data-settings-page="${name}"] [data-settings-open="${from}"]`) ||
      (name ? panel.querySelector(`[data-settings-page="${name}"] [data-settings-back]`) : opener(panel, name));
    // (Ce qui l'avait ouverte n'est plus là, un LLM retiré : son onglet, jamais nulle part.)
    (target ?? (name ? null : root.querySelector?.('[role="tab"][aria-selected="true"]')))?.focus?.();
  }

  root.addEventListener('click', event => {
    const control = event.target?.closest?.('[data-settings-open], [data-settings-back], [data-settings-go]');
    if (!control || control.disabled) return;
    if (control.dataset.settingsGo) return void onGo(control.dataset.settingsGo);
    const panel = control.closest('[data-settings-panel]');
    // « ‹ »: where one came from. (What its attribute names is no longer read: a page is filed under none.)
    if (control.dataset.settingsOpen === undefined)
      return void show(panel, backOf(panel, panel.dataset.page || ''), { focus: true });
    show(panel, control.dataset.settingsOpen, { focus: true });
  });

  // (0.6.731) Échap in a sub-page: back, as its « ‹ » (the focus on the button that had opened it). The bubble first
  // (help-tips.mjs takes that Échap), then the sub-page, then the settings themselves (settings-guard.mjs). The editor
  // of a model (« Modifier ») answers Échap itself.
  // Heard on the page (the focus may be nowhere in the settings, a control hidden meanwhile), before the settings.
  const dialog = root.closest?.('dialog');
  (root.ownerDocument ?? root).addEventListener?.('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
    // (Nor from the small chat open over them: the key is its own, app.js.)
    if ((dialog && !dialog.open) || event.target?.closest?.('#chat-panel')) return;
    // Another window over the settings (a question, the history to delete): the key is its own.
    const over = [...(root.ownerDocument?.querySelectorAll?.('dialog:modal') ?? [])].some(other => other !== dialog);
    // (0.6.771) The editor of a model is beside the form, not in it (index.html): looked for in the whole dialog.
    // Looked for in the form, it was never found, and Échap took the page under the editor back to its tab.
    if (over || (dialog ?? root).querySelector?.('#workflow-editor:not([hidden])')) return;
    const panel = [...(root.querySelectorAll?.('[data-settings-panel]') ?? [])].find(item => !item.hidden),
      name = panel?.dataset.page;
    if (!name) return;
    const back = panel.querySelector(`[data-settings-page="${name}"] .settings-back`);
    if (!back || back.disabled) return;
    event.preventDefault();
    back.click();
  });

  return {
    /** A page of a tab shown ('' : the tab itself). */
    open: (panelName, page = '', options = {}) => show(panelNamed(panelName), page, options),
    /** Every tab back on its own page (the settings opened again). */
    reset() {
      for (const panel of root.querySelectorAll?.('[data-settings-panel]') ?? [])
        if (panel.dataset.page) show(panel, '');
    },
    page: panelName => panelNamed(panelName)?.dataset.page || '',
    /** (0.6.802) Where « ‹ » of the page shown in a tab leads ('' : the tab). */
    back: panelName => backOf(panelNamed(panelName), panelNamed(panelName)?.dataset.page || ''),
  };
}
