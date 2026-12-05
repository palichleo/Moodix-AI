import test from 'node:test';
import assert from 'node:assert/strict';
import { setupSettingsTabs } from '../public/settings-tabs.mjs';

function fakeTabs(names, counts = {}) {
  const elements = new Map();
  const listeners = {};
  const tabs = names.map((name, index) => {
    const attributes = { 'aria-selected': String(index === 0), 'aria-controls': 'panel-' + name };
    const badge = { hidden: true, textContent: '' };
    const classes = new Set();
    const tab = {
      dataset: { settingsTab: name },
      tabIndex: index === 0 ? 0 : -1,
      focused: false,
      clicks: [],
      getAttribute: key => attributes[key],
      setAttribute: (key, value) => (attributes[key] = value),
      addEventListener: (event, fn) => tab.clicks.push(fn),
      querySelector: () => badge,
      focus: () => (tab.focused = true),
      classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) },
      classes,
      badge,
    };
    elements.set('panel-' + name, {
      hidden: index !== 0,
      querySelectorAll: () => Array.from({ length: counts[name] ?? 1 }, () => ({ hidden: false })),
    });
    return tab;
  });
  const list = {
    ownerDocument: { getElementById: id => elements.get(id) },
    querySelectorAll: () => tabs,
    addEventListener: (event, fn) => (listeners[event] = fn),
  };
  return { list, tabs, panel: name => elements.get('panel-' + name), keydown: event => listeners.keydown(event) };
}

test('one panel at a time; the tab shown is told, and again when the settings open', () => {
  const ui = fakeTabs(['update', 'llm', 'application']);
  const shown = [];
  const tabs = setupSettingsTabs({ list: ui.list, onShow: name => shown.push(name) });
  assert.equal(tabs.current(), 'update');
  ui.tabs[1].clicks[0]();
  assert.equal(tabs.current(), 'llm');
  assert.equal(ui.panel('update').hidden, true);
  assert.equal(ui.panel('llm').hidden, false);
  assert.equal(ui.tabs[1].getAttribute('aria-selected'), 'true');
  assert.equal(ui.tabs[1].tabIndex, 0);
  assert.equal(ui.tabs[0].tabIndex, -1);
  tabs.opened();
  assert.deepEqual(shown, ['llm', 'llm']);
});

test('arrow keys, Home and End move between tabs and take the focus', () => {
  const ui = fakeTabs(['update', 'llm', 'application']);
  const tabs = setupSettingsTabs({ list: ui.list });
  let prevented = 0;
  const key = (target, name) => ui.keydown({ target, key: name, preventDefault: () => prevented++ });
  key(ui.tabs[0], 'ArrowDown');
  assert.equal(tabs.current(), 'llm');
  assert.equal(ui.tabs[1].focused, true);
  key(ui.tabs[1], 'End');
  assert.equal(tabs.current(), 'application');
  key(ui.tabs[2], 'ArrowRight');
  assert.equal(tabs.current(), 'update', 'the last tab wraps to the first');
  key(ui.tabs[0], 'ArrowUp');
  assert.equal(tabs.current(), 'application');
  key(ui.tabs[2], 'Home');
  assert.equal(tabs.current(), 'update');
  key(ui.tabs[0], 'Enter');
  assert.equal(prevented, 5);
});

test('while searching, tabs count the places found, the others faded; the panels stay as they were', () => {
  const ui = fakeTabs(['update', 'llm', 'application']);
  for (const [name, count] of [['update', '0'], ['llm', '2'], ['application', '1']])
    ui.panel(name).dataset = { settingsHits: count };
  const tabs = setupSettingsTabs({ list: ui.list });
  tabs.matches(true);
  // (0.6.652) The places found are one list (settings-search.mjs): no panel is taken for the user.
  assert.equal(tabs.current(), 'update');
  assert.equal(ui.tabs[0].badge.hidden, true);
  assert.ok(ui.tabs[0].classes.has('is-empty'));
  assert.equal(ui.tabs[1].badge.hidden, false);
  assert.equal(ui.tabs[1].badge.textContent, '2');
  assert.deepEqual(['update', 'llm', 'application'].map(name => ui.panel(name).hidden), [false, true, true]);
  tabs.matches(false);
  assert.equal(ui.tabs[1].badge.hidden, true);
  assert.ok(!ui.tabs[0].classes.has('is-empty'));
  tabs.mark('application', true);
  assert.ok(ui.tabs[2].classes.has('has-news'));
});

test('a tab chosen while searching leaves the search for that tab, at the click as on the keyboard', () => {
  const ui = fakeTabs(['update', 'llm', 'application']);
  const done = [];
  const tabs = setupSettingsTabs({
    list: ui.list,
    onShow: name => done.push('show ' + name),
    // The page clears the search, which tells the tabs it is over.
    onLeaveSearch: () => {
      done.push('leave');
      tabs.matches(false);
    },
  });
  tabs.matches(true);
  ui.tabs[2].clicks[0]();
  assert.deepEqual(done, ['leave', 'show application']);
  assert.equal(ui.panel('application').hidden, false);
  done.length = 0;
  ui.keydown({ target: ui.tabs[2], key: 'ArrowUp', preventDefault() {} });
  assert.deepEqual(done, ['show llm'], 'not searching any more: nothing to leave');
  tabs.matches(true);
  done.length = 0;
  ui.keydown({ target: ui.tabs[1], key: 'Home', preventDefault() {} });
  assert.deepEqual(done, ['leave', 'show update']);
});
