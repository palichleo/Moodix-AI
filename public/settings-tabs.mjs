/**
 * The tabs of the settings, in a column on the left. One panel shows at a time; the one last shown is shown again
 * when the settings open. (0.6.652, planche « La recherche » du 05/12) While a search is typed, the places found are
 * one list (settings-search.mjs) and each tab says how many it holds, the others faded; a tab chosen then leaves the
 * search (`onLeaveSearch`) for that tab.
 */
export function setupSettingsTabs({ list, onShow = () => {}, onLeaveSearch = () => {} }) {
  const tabs = [...list.querySelectorAll('[role="tab"]')];
  const panelOf = tab => list.ownerDocument.getElementById(tab.getAttribute('aria-controls'));
  let current = tabs.find(tab => tab.getAttribute('aria-selected') === 'true') || tabs[0],
    searching = false;

  function select(name, { focus = false } = {}) {
    const next = tabs.find(tab => tab.dataset.settingsTab === name);
    if (!next) return;
    // Chosen while searching: the search is left first (it tells `matches(false)` back).
    if (searching) onLeaveSearch();
    current = next;
    for (const tab of tabs) {
      const selected = tab === next;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      panelOf(tab).hidden = !selected;
    }
    if (focus) next.focus();
    onShow(name);
  }

  /** Counts on the tabs while searching (the places found, settings-search.mjs); none otherwise. */
  function matches(active) {
    searching = active;
    for (const tab of tabs) {
      const count = Number(panelOf(tab).dataset?.settingsHits || 0),
        badge = tab.querySelector('.settings-tab-count');
      badge.hidden = !searching || !count;
      badge.textContent = String(count);
      tab.classList.toggle('is-empty', searching && !count);
    }
  }

  /** A dot on a tab that asks to be looked at (a llama.cpp more recent than the one installed). */
  function mark(name, flag) {
    tabs.find(tab => tab.dataset.settingsTab === name)?.classList.toggle('has-news', !!flag);
  }

  for (const tab of tabs) tab.addEventListener('click', () => select(tab.dataset.settingsTab));
  list.addEventListener('keydown', event => {
    const index = tabs.indexOf(event.target);
    if (index < 0) return;
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    const target =
      event.key === 'Home'
        ? tabs[0]
        : event.key === 'End'
          ? tabs.at(-1)
          : step
            ? tabs[(index + step + tabs.length) % tabs.length]
            : null;
    if (!target) return;
    event.preventDefault();
    select(target.dataset.settingsTab, { focus: true });
  });

  return {
    select,
    matches,
    mark,
    current: () => current?.dataset.settingsTab || '',
    /** The settings were opened: the tab shown is reported as shown again. */
    opened: () => onShow(current?.dataset.settingsTab || ''),
  };
}
