import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { setupSettingsGuard } from '../public/settings-guard.mjs';

// How the settings close (settings-guard.mjs, 0.6.800): at once, nothing asked. They save themselves.
function element(page) {
  return {
    open: false,
    ownerDocument: page,
    listeners: {},
    addEventListener(name, fn) {
      (this.listeners[name] ??= []).push(fn);
    },
    emit(name, event = {}) {
      for (const fn of this.listeners[name] || []) fn(event);
    },
    showModal() {
      this.open = true;
    },
    close() {
      this.open = false;
      this.emit('close');
    },
  };
}
/** The settings open in a page: its window hears the keys, `others` are the windows open over them. */
function settings({ withPage = true } = {}) {
  const others = [],
    view = element(),
    page = withPage
      ? { defaultView: view, querySelectorAll: () => [dialog, ...others].filter(item => item.open) }
      : undefined,
    dialog = element(page),
    closes = [];
  const guard = setupSettingsGuard({
    dialog,
    close: () => {
      closes.push('kept');
      dialog.close();
    },
  });
  dialog.showModal();
  /** Échap pressed with the focus in `where` (null: lost, the key goes to the page). */
  const press = (where, extra = {}) => {
    const event = {
      key: 'Escape',
      target: { closest: () => where },
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      ...extra,
    };
    (withPage ? view : dialog).emit('keydown', event);
    return event.defaultPrevented;
  };
  return { guard, dialog, others, press, closes };
}

test('(0.6.800) Échap closes the settings at once, by the page: nothing asked, what is in hand kept first', () => {
  const ui = settings();
  // Answered at the key itself (16/11): never a close request left to the browser.
  assert.equal(ui.press(ui.dialog), true);
  assert.equal(ui.dialog.open, false);
  // `close` is the page's: it saves the field in hand before closing (app.js, keepFieldInHand).
  assert.deepEqual(ui.closes, ['kept']);
  // With the focus lost (its control hidden meanwhile) the key goes to the page: answered too.
  ui.dialog.showModal();
  assert.equal(ui.press(null), true);
  assert.equal(ui.dialog.open, false);
  // Closed: nothing more to answer.
  assert.equal(ui.press(null), false);
  assert.deepEqual(ui.closes, ['kept', 'kept']);
});

test('Échap answered inside the settings, or meant for another window, is not the guard’s', () => {
  const ui = settings();
  // A list of glass, the search: they answered it (and stop it; were it to arrive, it is left).
  assert.equal(ui.press(ui.dialog, { defaultPrevented: true, preventDefault() {} }), true);
  assert.equal(ui.dialog.open, true);
  // A word being composed: Échap ends it.
  assert.equal(ui.press(ui.dialog, { isComposing: true }), false);
  // Another key.
  assert.equal(ui.press(ui.dialog, { key: 'Enter' }), false);
  // Another window open over the settings (the history to delete): its own key, with the focus in it or lost.
  const other = element();
  other.open = true;
  ui.others.push(other);
  assert.equal(ui.press(other), false);
  assert.equal(ui.press(null), false);
  assert.equal(ui.dialog.open, true);
  assert.deepEqual(ui.closes, []);
});

test('a close asked by the page: closed at once, then what waited for it; the close request a second line', () => {
  const ui = settings({ withPage: false });
  let after = 0;
  ui.guard.requestClose(() => after++);
  assert.deepEqual([ui.dialog.open, after, ui.closes.length], [false, 1, 1]);
  // Already closed: what waits goes on, nothing closed twice.
  ui.guard.requestClose(() => after++);
  assert.deepEqual([after, ui.closes.length], [2, 1]);
  // A page without a window hears Échap on the settings; the browser's own close request is answered the same.
  ui.dialog.showModal();
  assert.equal(ui.press(ui.dialog), true);
  assert.equal(ui.dialog.open, false);
  ui.dialog.showModal();
  let prevented = false;
  ui.dialog.emit('cancel', { preventDefault: () => (prevented = true) });
  assert.deepEqual([prevented, ui.dialog.open], [true, false]);
});

test('(0.6.800) the page has no « Enregistrer », no « Annuler » and no question of the settings any more', () => {
  const read = name => readFileSync(new URL('../public/' + name, import.meta.url), 'utf8'),
    html = read('index.html'),
    app = read('app.js');
  for (const id of ['save-config', 'settings-cancel', 'settings-unsaved', 'settings-keep', 'settings-discard'])
    assert.equal(html.includes(`id="${id}"`), false, id);
  for (const id of ['save-llm', 'cancel-llm']) assert.equal(html.includes(`id="${id}"`), false, id);
  // (0.6.826) No question left anywhere: the editor of a model saves itself too (0.6.784), its own question and its
  // « Enregistrer » are gone with the others.
  assert.doesNotMatch(html, /Modifications non enregistrées|Enregistrer les modifications/);
  for (const name of ['unsaved', 'save', 'keep', 'discard'])
    assert.equal(html.includes(`id="native-workflow-${name}"`), false, name);
  // The form of the settings has no foot of its own: the one left is the editor's, « Rétablir » alone in it.
  const foot = /<footer[^>]*class="settings-footer[^"]*"[^>]*>(.*?)<\/footer>/g,
    feet = [...html.matchAll(foot)].map(match => match[1]);
  assert.equal(feet.length, 1);
  assert.deepEqual(
    [...feet[0].matchAll(/<button id="([a-z-]+)"/g)].map(match => match[1]),
    ['native-workflow-reset'],
  );
  assert.match(feet[0], />Rétablir<\/button>$/);
  assert.doesNotMatch(app, /settingsGuard\.(isDirty|markSaved)|saveConfiguration|settings-unsaved/);
  assert.doesNotMatch(read('moodix.css'), /#settings-unsaved|#save-config|\.settings-cancel/);
});
