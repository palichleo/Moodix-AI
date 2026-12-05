import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { setupSettingsPages } from '../public/settings-pages.mjs';

// (0.6.802) The sub-pages of the settings (settings-pages.mjs): « ‹ » comes back where one came from, and says so.

/** A small page: elements with attributes, classes and children, found by the selectors the sub-pages use. */
class Element {
  constructor(tag, attributes = {}, children = []) {
    Object.assign(this, { tag, attributes: { ...attributes }, childNodes: [], parent: null, listeners: {} });
    this.hidden = 'hidden' in attributes;
    this.nodeType = 1;
    for (const child of children) this.append(child);
    const element = this,
      named = key => 'data-' + String(key).replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
    this.dataset = new Proxy(
      {},
      {
        get: (_, key) => element.attributes[named(key)],
        set: (_, key, value) => {
          element.attributes[named(key)] = String(value);
          return true;
        },
      },
    );
  }
  get children() {
    return this.childNodes.filter(node => node.nodeType === 1);
  }
  get tagName() {
    return this.tag.toUpperCase();
  }
  set textContent(value) {
    this.childNodes = [];
    this.append(value);
  }
  get textContent() {
    return this.childNodes.map(node => node.textContent).join('');
  }
  append(...nodes) {
    for (const node of nodes) {
      const text = { nodeType: 3, textContent: node, remove: () => this.drop(text) },
        child = typeof node === 'string' ? text : node;
      child.parent = this;
      this.childNodes.push(child);
    }
  }
  drop(child) {
    this.childNodes = this.childNodes.filter(node => node !== child);
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  set title(value) {
    this.attributes.title = value;
  }
  get title() {
    return this.attributes.title ?? '';
  }
  get isConnected() {
    return true;
  }
  get ownerDocument() {
    return page;
  }
  matches(selector) {
    const parts = [...selector.matchAll(/\[([a-z-]+)(?:="([^"]*)")?\]|\.([a-z-]+)|^([a-z]+)/g)];
    return parts.every(([, name, value, mark, tag]) =>
      name
        ? name in this.attributes && (value === undefined || this.attributes[name] === value)
        : mark
          ? (this.attributes.class || '').split(' ').includes(mark)
          : this.tag === tag,
    );
  }
  closest(selector) {
    for (let at = this; at; at = at.parent) if (selector.split(', ').some(one => at.matches?.(one))) return at;
    return null;
  }
  contains(other) {
    for (let at = other; at; at = at.parent) if (at === this) return true;
    return false;
  }
  querySelectorAll(selector) {
    const parts = selector.split(' '),
      found = [];
    const walk = (element, at) => {
      for (const child of element.children) {
        if (child.matches(parts[at])) {
          if (at === parts.length - 1) found.push(child);
          else walk(child, at + 1);
        }
        walk(child, at);
      }
    };
    walk(this, 0);
    return [...new Set(found)];
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  addEventListener(name, fn) {
    (this.listeners[name] ??= []).push(fn);
  }
  focus() {
    page.activeElement = this;
  }
  click() {
    root.listeners.click[0]({ target: this });
  }
}
const page = { activeElement: null, listeners: {}, addEventListener() {}, querySelectorAll: () => [] };
let root;
const el = (tag, attributes, ...children) => new Element(tag, attributes, children);
const back = tab =>
  el('button', { class: 'settings-back', 'data-settings-back': '', 'aria-label': 'Revenir à ' + tab }, tab);
const sub = (name, title, tab, ...more) =>
  el(
    'div',
    { 'data-settings-page': name, hidden: '' },
    back(tab),
    el('h2', { class: 'settings-panel-title' }, title),
    ...more,
  );
const opens = name => el('button', { 'data-settings-open': name }, 'Ouvrir');

/** Application (Corbeille, Ordinateur et moteurs, Journaux) and Moodix AI (Ajouter un LLM, Vos comptes, un LLM). */
function settings() {
  const told = [];
  root = el(
    'form',
    {},
    el(
      'div',
      { 'data-settings-panel': 'application' },
      el('div', { 'data-settings-page': '' }, opens('corbeille'), opens('journaux'), opens('systeme')),
      sub('corbeille', 'Corbeille', 'Application'),
      sub('systeme', 'Ordinateur et moteurs', 'Application'),
      sub('journaux', 'Journaux', 'Application'),
    ),
    el(
      'div',
      { 'data-settings-panel': 'ai' },
      el('div', { 'data-settings-page': '' }, opens('ajout')),
      sub('ajout', 'Ajouter un LLM', 'Moodix AI', opens('compte')),
      sub('compte', 'Vos comptes', 'Moodix AI'),
      sub('llm', 'Qwen4', 'Moodix AI'),
      // Its words in a span of their own, as the pages of Modèles write them.
      el(
        'div',
        { 'data-settings-page': 'adresse', hidden: '' },
        el('button', { class: 'settings-back', 'data-settings-back': '' }, el('span', {}, 'Moodix AI')),
        el('h2', { class: 'settings-panel-title' }, 'Un serveur à une adresse'),
      ),
    ),
  );
  const pages = setupSettingsPages({ root, onChange: (panel, name) => told.push(panel + ':' + name) });
  const panel = name => root.querySelector(`[data-settings-panel="${name}"]`),
    shown = name => panel(name).dataset.page,
    backOf = (tab, name) => panel(tab).querySelector(`[data-settings-page="${name}"] .settings-back`),
    said = (tab, name) => {
      const back = backOf(tab, name);
      return [back.textContent, back.getAttribute('aria-label'), back.title];
    };
  const open = (tab, from, name) =>
    panel(tab).querySelector(`[data-settings-page="${from}"] [data-settings-open="${name}"]`).click();
  return { pages, told, shown, backOf, said, open };
}

test('a sub-page opened from its tab comes back to the tab, and says so', () => {
  const { pages, shown, backOf, said, open, told } = settings();
  open('application', '', 'journaux');
  assert.equal(shown('application'), 'journaux');
  assert.deepEqual(said('application', 'journaux'), ['Application', 'Revenir à Application', 'Revenir à Application']);
  assert.equal(pages.back('application'), '');
  // The focus on « ‹ » in the sub-page; back, on the button that had opened it.
  assert.equal(page.activeElement, backOf('application', 'journaux'));
  backOf('application', 'journaux').click();
  assert.equal(shown('application'), '');
  assert.equal(page.activeElement.dataset.settingsOpen, 'journaux');
  assert.deepEqual(told, ['application:journaux', 'application:']);
});

test('(0.6.802) a sub-page opened from another one comes back to it, by its name; never to one that was not visited', () => {
  const { pages, shown, backOf, said, open } = settings();
  // « Vos comptes » from « Ajouter un LLM »: « ‹ Ajouter un LLM » (it said « ‹ Moodix AI »).
  open('ai', '', 'ajout');
  open('ai', 'ajout', 'compte');
  assert.deepEqual(said('ai', 'compte'), ['Ajouter un LLM', 'Revenir à Ajouter un LLM', 'Revenir à Ajouter un LLM']);
  assert.equal(pages.back('ai'), 'ajout');
  backOf('ai', 'compte').click();
  assert.equal(shown('ai'), 'ajout');
  assert.equal(page.activeElement.dataset.settingsOpen, 'compte');
  assert.deepEqual(said('ai', 'ajout'), ['Moodix AI', 'Revenir à Moodix AI', 'Revenir à Moodix AI']);
  backOf('ai', 'ajout').click();
  assert.equal(shown('ai'), '');
  // The same page opened by the page itself (app.js): from the tab, back to the tab; from a sub-page, back to it.
  pages.open('ai', 'llm');
  assert.deepEqual([said('ai', 'llm')[0], pages.back('ai')], ['Moodix AI', '']);
  pages.open('ai', '');
  pages.open('ai', 'ajout');
  pages.open('ai', 'llm');
  assert.deepEqual([said('ai', 'llm')[0], pages.back('ai')], ['Ajouter un LLM', 'ajout']);
  // Sent back by the page to the one it came from (an account removed): that is a return, not a new way.
  pages.open('ai', 'ajout');
  assert.deepEqual([shown('ai'), pages.back('ai'), said('ai', 'ajout')[0]], ['ajout', '', 'Moodix AI']);
  // The tab chosen again, or the settings opened again: every way is forgotten.
  pages.open('ai', 'llm');
  pages.reset();
  pages.open('ai', 'llm');
  assert.deepEqual([said('ai', 'llm')[0], pages.back('ai')], ['Moodix AI', '']);
});

test('(0.6.802) words in a span are renamed in it; a tab whose pages lead their own way keeps « ‹ » on the tab', () => {
  const { pages, shown, backOf, said } = settings();
  pages.open('ai', 'ajout');
  pages.open('ai', 'adresse');
  const back = backOf('ai', 'adresse');
  assert.deepEqual(
    [back.children.length, back.children[0].textContent, back.textContent],
    [1, 'Ajouter un LLM', 'Ajouter un LLM'],
  );
  back.click();
  assert.equal(shown('ai'), 'ajout');
  // Modèles and Cloud open their pages themselves (`way: false`): from a sub-page too, « ‹ » stays on the tab.
  pages.open('ai', 'llm', { way: false });
  assert.deepEqual([said('ai', 'llm')[0], pages.back('ai')], ['Moodix AI', '']);
  backOf('ai', 'llm').click();
  assert.equal(shown('ai'), '');
});

test('(0.6.802) « Journaux » is a sub-page of Application: nothing in the page files a sub-page under another', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  // No « ‹ » names a sub-page any more: where it leads is where one came from.
  assert.deepEqual([...html.matchAll(/data-settings-back="([^"]+)"/g)].map(match => match[1]), []);
  const application = html.slice(html.indexOf('id="settings-panel-application"'), html.indexOf('id="workflow-editor"'));
  const page = name => {
    const start = application.indexOf(`data-settings-page="${name}"`),
      end = application.indexOf('data-settings-page="', start + 1);
    return application.slice(start, end < 0 ? undefined : end);
  };
  const back = /aria-label="Revenir à Application"[^>]*>(<svg[^>]*><use[^>]*\/><\/svg>)?Application<\/button>/;
  assert.match(page('journaux'), back);
  // « Journaux » is opened from Application alone: its button left « Ordinateur et moteurs ».
  assert.match(page(''), /data-settings-open="journaux"/);
  assert.doesNotMatch(page('systeme'), /data-settings-open="journaux"|Journaux/);
});
