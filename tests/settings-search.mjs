import test from 'node:test';
import assert from 'node:assert/strict';
import { NEIGHBOURS, neighbourOf, setupSettingsSearch } from '../public/settings-search.mjs';

/** A small page of elements, enough for the selectors the search asks. */
function el(tag, { cls = '', data = {}, text = '', hidden = false, value = '' } = {}, children = []) {
  const classes = cls.split(' ').filter(Boolean);
  const node = {
    tagName: tag.toUpperCase(),
    nodeType: 1,
    dataset: data,
    hidden,
    value,
    title: '',
    children,
    parentElement: null,
    classList: { contains: name => classes.includes(name), toggle() {} },
  };
  for (const child of children) child.parentElement = node;
  node.childNodes = text ? [{ nodeType: 3, nodeValue: text }, ...children] : children;
  Object.defineProperty(node, 'textContent', { get: () => [text, ...children.map(child => child.textContent)].join(' ') });
  node.contains = other => other === node || children.some(child => child.contains(other));
  node.all = () => children.flatMap(child => [child, ...child.all()]);
  const one = (n, part) =>
    part.startsWith('.')
      ? n.classList.contains(part.slice(1))
      : part.startsWith('[data-')
        ? part.slice(6, -1).replace(/-(.)/g, (_, c) => c.toUpperCase()) in n.dataset
        : n.tagName === part.replace(/:.*$/, '').toUpperCase();
  const matches = (n, selector) =>
    selector.split(',').some(alternative => {
      const parts = alternative.trim().split(/\s+/);
      if (!one(n, parts.at(-1))) return false;
      if (parts.length === 1) return true;
      for (let up = n.parentElement; up; up = up.parentElement) if (one(up, parts[0])) return true;
      return false;
    });
  node.matches = selector => matches(node, selector);
  node.querySelectorAll = selector => node.all().filter(n => matches(n, selector));
  node.querySelector = selector => node.querySelectorAll(selector)[0] ?? null;
  node.closest = selector => {
    for (let n = node; n; n = n.parentElement) if (matches(n, selector)) return n;
    return null;
  };
  return node;
}

/** Two tabs: Génération (a block of switches) and Modèles (its page, and the sub-page « Localiser mes modèles »). */
function page() {
  const toggle = name => el('label', { cls: 'history-toggle', text: name }, [el('input')]);
  const generation = el('div', { data: { settingsPanel: 'generation' } }, [
    el('div', { data: { settingsPage: '' } }, [
      el('section', { data: { settingsSection: 'Génération' } }, [
        el('div', { data: { settingsItem: '', settingsKeywords: 'génération images vidéo' } }, [
          toggle('Enrichissement intelligent'),
          toggle('Faire regarder chaque vidéo par Moodix AI'),
          el('div', { cls: 'settings-row', hidden: true }, [el('span', { cls: 'settings-row-name', text: 'Caché par la page' })]),
        ]),
      ]),
      el('section', { data: { settingsSection: 'Dictée' } }, [
        el('div', { data: { settingsItem: '', settingsKeywords: 'dictée micro' } }, [
          el('div', { cls: 'settings-row' }, [
            el('span', { cls: 'settings-row-name', text: 'Où' }, [el('small', { text: 'La carte va plus vite' })]),
          ]),
        ]),
      ]),
    ]),
  ]);
  const models = el('div', { data: { settingsPanel: 'workflows' } }, [
    el('div', { data: { settingsPage: '' } }, [
      el('section', { data: { settingsSection: 'Fichiers' } }, [
        el('div', {
          data: {
            settingsItem: '',
            settingsOnlySearch: '',
            settingsName: 'Localiser les fichiers d’un modèle',
            settingsPath: 'Modèles › Un modèle › Fichiers',
            settingsKeywords: 'localiser fichier',
          },
          hidden: true,
        }),
      ]),
    ]),
    el('div', { data: { settingsPage: 'localiser' }, hidden: true }, [
      el('h2', { cls: 'settings-panel-title', text: 'Localiser mes modèles' }),
      el('section', { data: { settingsSection: 'Dossier des modèles' } }, [
        el('div', {
          data: {
            settingsItem: '',
            settingsName: 'Localiser mes modèles',
            settingsSub: 'Le dossier des modèles, les dossiers à part',
            settingsPath: 'Modèles',
            settingsKeywords: 'localiser dossier modèles',
          },
        }),
      ]),
      el('section', { data: { settingsSection: 'Dossiers à part' } }, [
        el('div', { data: { settingsItem: '', settingsKeywords: 'dossier vae lora' } }, [
          el('div', { cls: 'set-line' }, [el('label', { cls: 'set-name', text: 'VAE' }), el('input', { value: 'D:/models/vae' })]),
          el('div', { cls: 'set-line' }, [el('label', { cls: 'set-name', text: 'LoRA' }), el('input', { value: 'D:/models/loras' })]),
        ]),
      ]),
    ]),
  ]);
  const classes = new Set();
  const dialog = el('dialog', {}, [generation, models]);
  dialog.classList.toggle = (name, on) => (on ? classes.add(name) : classes.delete(name));
  return { dialog, generation, models, classes };
}

function search(dialog) {
  const input = { value: '', listeners: {}, addEventListener(name, fn) { this.listeners[name] = fn; } },
    empty = { hidden: true },
    title = { hidden: true, textContent: '' },
    results = { hidden: true },
    note = { hidden: true, textContent: '' },
    opened = [],
    told = [];
  const ui = setupSettingsSearch({
    dialog,
    input,
    empty,
    title,
    results,
    note,
    tabName: panel => ({ generation: 'Génération', workflows: 'Modèles' })[panel.dataset.settingsPanel],
    onOpen: entry => opened.push(entry.name),
    onRefresh: searching => told.push(searching),
  });
  const typed = value => {
    input.value = value;
    ui.refresh();
    return ui.found().map(entry => entry.path + ' | ' + entry.name);
  };
  return { ui, input, empty, title, results, note, opened, told, typed };
}

test('the words of a neighbour group are compared with their accents and as whole words: « où » is not « ou »', () => {
  assert.equal(neighbourOf('Localiser'), 'localiser');
  for (const word of ['emplacement', 'dossier', 'chemin', 'fichier', 'où']) assert.equal(neighbourOf(word), 'localiser', word);
  assert.equal(neighbourOf('ou'), '');
  assert.equal(neighbourOf('dossi'), '');
  assert.ok(NEIGHBOURS.localiser.includes('localiser'));
});

test('« localiser » finds the places marked for it, in sub-pages and hidden lines of the search alone; nothing else', () => {
  const { dialog, generation, models, classes } = page(),
    s = search(dialog);
  assert.deepEqual(s.typed('localiser'), [
    'Modèles › Un modèle › Fichiers | Localiser les fichiers d’un modèle',
    'Modèles | Localiser mes modèles',
  ]);
  assert.equal(s.title.textContent, '2 réglages pour « localiser »');
  assert.deepEqual([s.title.hidden, s.results.hidden, s.empty.hidden], [false, false, true]);
  assert.equal(s.note.hidden, false, 'the neighbour words are said under the results');
  assert.match(s.note.textContent, /emplacement, dossier, chemin, fichier, où/);
  assert.deepEqual([generation.dataset.settingsHits, models.dataset.settingsHits], ['0', '2']);
  assert.ok(classes.has('is-searching'));
  // A neighbour word finds the same places; « où » also the line named « Où », and no line that only holds « ou ».
  assert.deepEqual(s.typed('dossier'), s.typed('localiser'));
  assert.deepEqual(s.typed('où'), [
    'Génération › Dictée | Où',
    'Modèles › Un modèle › Fichiers | Localiser les fichiers d’un modèle',
    'Modèles | Localiser mes modèles',
  ]);
});

test('a word of no group finds each line on its own, with its path, by its name, its sentence or its value', () => {
  const { dialog } = page(),
    s = search(dialog);
  assert.deepEqual(s.typed('VAE'), ['Modèles › Localiser mes modèles › Dossiers à part | VAE']);
  assert.deepEqual(s.typed('loras'), ['Modèles › Localiser mes modèles › Dossiers à part | LoRA'], 'found by its folder');
  assert.deepEqual(s.typed('ENRICHISSEMENT intelligent'), ['Génération › Génération | Enrichissement intelligent']);
  assert.deepEqual(s.typed('carte va plus'), ['Génération › Dictée | Où']);
  // A line the page hides itself is never found.
  assert.deepEqual(s.typed('caché'), []);
  assert.deepEqual([s.empty.hidden, s.title.hidden, s.note.hidden], [false, true, true]);
  // Found by the key words of its block alone: the block, as one setting.
  assert.deepEqual(s.typed('micro'), ['Génération › Dictée | Dictée']);
});

test('Entrée leads to the first place found, never to « Enregistrer »; Échap clears the search', () => {
  const { dialog, classes } = page(),
    s = search(dialog);
  s.typed('vae');
  let prevented = 0;
  s.input.listeners.keydown({ key: 'Enter', preventDefault: () => prevented++, stopPropagation() {} });
  assert.deepEqual(s.opened, ['VAE']);
  assert.equal(prevented, 1);
  s.input.listeners.keydown({ key: 'Escape', preventDefault: () => prevented++, stopPropagation() {} });
  assert.equal(s.input.value, '');
  assert.ok(!classes.has('is-searching'));
  assert.equal(s.results.hidden, true);
  assert.deepEqual(s.told.slice(-2), [true, false]);
});
