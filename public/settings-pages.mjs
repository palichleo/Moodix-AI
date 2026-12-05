/**
 * (0.6.650) The sub-pages of the settings (parametres-refonte-maquette.md, « Les sous-pages s'ouvrent dans la
 * fenêtre, avec « ‹ Modèles » devant le titre »): in a panel, its pages (`data-settings-page`, '' the tab itself),
 * one shown at a time. A button `data-settings-open="name"` opens one of its panel; `data-settings-back` comes back
 * to the tab (or to the sub-page it names, 0.6.662: « Journaux » back to « Ordinateur et moteurs »), the focus on the
 * button that had opened it. `data-settings-go="tab"` leads to another tab (onGo).
 * onChange(panel, page): told after each change.
 */
export function setupSettingsPages({ root, onChange = () => {}, onGo = () => {} }) {
  const pagesOf = panel => [...(panel?.querySelectorAll?.('[data-settings-page]') ?? [])];
  const panelNamed = name => root.querySelector?.(`[data-settings-panel="${name}"]`);

  function show(panel, name, { focus = false } = {}) {
    if (!panel) return;
    const from = panel.dataset.page || '';
    if (!pagesOf(panel).some(page => page.dataset.settingsPage === name)) name = '';
    for (const page of pagesOf(panel)) page.hidden = page.dataset.settingsPage !== name;
    panel.dataset.page = name;
    onChange(panel.dataset.settingsPanel, name);
    if (!focus) return;
    // In a sub-page, the focus on « ‹ onglet »; back, on the button that had opened it.
    const target =
      panel.querySelector(`[data-settings-page="${name}"] [data-settings-open="${from}"]`) ||
      (name ? panel.querySelector(`[data-settings-page="${name}"] [data-settings-back]`) : null);
    target?.focus?.();
  }

  root.addEventListener('click', event => {
    const control = event.target?.closest?.('[data-settings-open], [data-settings-back], [data-settings-go]');
    if (!control || control.disabled) return;
    if (control.dataset.settingsGo) return void onGo(control.dataset.settingsGo);
    const panel = control.closest('[data-settings-panel]');
    show(panel, control.dataset.settingsOpen ?? control.dataset.settingsBack ?? '', { focus: true });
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
  };
}
