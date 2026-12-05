// (0.6.603, l'atelier, étape 3) The block « Compris » of the conversation (public/compris.mjs).
import assert from 'node:assert/strict';
import test from 'node:test';
import { doneLine, footOf, foldedWords, marked, setupCompris } from '../public/compris.mjs';

test('the settings are underlined where the words of Moodix AI say them, the others after them', () => {
  const settings = [
    { key: 'length', text: '1:30' },
    { key: 'format', text: '1:1' },
    { key: 'model', text: 'LTX 2.5' },
  ];
  assert.deepEqual(
    marked('Un film de 1:30 en 1:1 : une navette décolle.', settings).map(part => part.setting?.key ?? part.text),
    ['Un film de ', 'length', ' en ', 'format', ' : une navette décolle.', ' ', 'model'],
  );
  // None said: all after the words, separated.
  assert.deepEqual(
    marked('Une navette', settings).map(part => part.setting?.key ?? part.text),
    ['Une navette', ' · ', 'length', ' · ', 'format', ' · ', 'model'],
  );
  // Never one inside another already underlined.
  assert.deepEqual(
    marked('Durée 1:10', [{ key: 'length', text: '1:10' }, { key: 'format', text: '1:1' }]).map(part => part.setting?.key ?? part.text),
    ['Durée ', 'length', ' · ', 'format'],
  );
  assert.deepEqual(marked('', []), []);
});

test('its foot in each state: the switch, « Annuler », « Valider », « Arrêter »', () => {
  assert.deepEqual(footOf('waiting'), { auto: true, cancel: true, validate: true, stop: false });
  assert.deepEqual(footOf('question'), { auto: true, cancel: true, validate: false, stop: false });
  assert.deepEqual(footOf('running'), { auto: true, cancel: false, validate: false, stop: true });
  assert.deepEqual(footOf('done'), { auto: false, cancel: false, validate: false, stop: false });
  assert.equal(foldedWords('a'.repeat(100)).length, 80);
  assert.equal(foldedWords(' Un  film\n de 1:30 '), 'Un film de 1:30');
});

/** A small DOM: buttons and spans with children, classes, attributes, `hidden`. */
function node(tag, className = '', text = '') {
  const element = {
    tagName: tag.toUpperCase(),
    className,
    dataset: {},
    attributes: {},
    children: [],
    hidden: false,
    style: { setProperty() {} },
    classList: {
      toggle(name, on) {
        const names = new Set(element.className.split(' ').filter(Boolean));
        if (on ?? !names.has(name)) names.add(name);
        else names.delete(name);
        element.className = [...names].join(' ');
      },
      contains: name => element.className.split(' ').includes(name),
    },
    append(...items) {
      element.children.push(...items.map(item => (typeof item === 'string' ? { text: item } : item)));
    },
    replaceChildren(...items) {
      element.children = [];
      element.append(...items);
    },
    get textContent() {
      return element.children.map(child => child.textContent ?? child.text ?? '').join('');
    },
    set textContent(value) {
      element.children = value ? [{ text: String(value) }] : [];
    },
    setAttribute(name, value) {
      element.attributes[name] = String(value);
    },
    removeAttribute(name) {
      delete element.attributes[name];
    },
    getAttribute: name => element.attributes[name] ?? null,
    find(name) {
      const found = [];
      const walk = item => {
        if (item.className?.split?.(' ').includes(name)) found.push(item);
        for (const child of item.children ?? []) walk(child);
      };
      walk(element);
      return found;
    },
  };
  if (text) element.append(text);
  return element;
}
const icon = name => node('svg', 'icon-' + name);

test('a block that waits: its words, its settings to click, « Lancer directement », « Annuler », « Valider »', () => {
  const said = [];
  const block = setupCompris({
    node,
    icon,
    page: null,
    words: 'Une image 16:9 avec Krea 2.',
    settings: [
      { key: 'format', name: 'Format', text: '16:9', choices: [{ value: '1:1', text: '1:1' }, { value: '16:9', text: '16:9' }] },
      { key: 'model', name: 'Modèle', text: 'Krea 2', choices: [] },
    ],
    auto: { on: false, tip: 'Pour toutes vos créations' },
    onAuto: on => said.push(['auto', on]),
    onCancel: () => said.push(['cancel']),
    onValidate: () => said.push(['validate']),
    onStop: () => said.push(['stop']),
  });
  const { element } = block,
    [foot] = element.find('compris-foot'),
    shown = name => !element.find(name)[0].hidden;
  assert.equal(element.dataset.state, 'waiting');
  assert.deepEqual(
    element.find('compris-setting').map(item => [item.tagName, item.textContent]),
    [['BUTTON', '16:9'], ['SPAN', 'Krea 2']],
  );
  assert.equal(foot.hidden, false);
  assert.deepEqual(['compris-auto', 'compris-cancel', 'compris-validate', 'compris-stop'].map(shown), [true, true, true, false]);
  const [toggle] = element.find('compris-auto');
  assert.equal(toggle.attributes['aria-checked'], 'false');
  assert.equal(toggle.title, 'Pour toutes vos créations');
  toggle.onclick();
  element.find('compris-cancel')[0].onclick();
  element.find('compris-validate')[0].onclick();
  assert.deepEqual(said, [['auto', true], ['cancel'], ['validate']]);
  // Switched (the page saved it): said so.
  block.update({ auto: { on: true } });
  assert.equal(element.find('compris-auto')[0].attributes['aria-checked'], 'true');
  // Made: its ring and « Arrêter », then its tick, folded into its line.
  block.update({ state: 'running', fraction: 0.3, step: 'Génération · 30 %' });
  assert.deepEqual(['compris-auto', 'compris-cancel', 'compris-validate', 'compris-stop'].map(shown), [true, false, false, true]);
  assert.equal(element.find('compris-ring').length, 1);
  assert.equal(element.find('compris-corner')[0].title, 'Génération · 30 %');
  element.find('compris-stop')[0].onclick();
  assert.deepEqual(said.at(-1), ['stop']);
  block.update({ state: 'done' });
  assert.equal(element.classList.contains('is-folded'), true);
  const [line] = element.find('compris-folded');
  assert.equal(line.hidden, false);
  assert.equal(line.textContent, 'ComprisUne image 16:9 avec Krea 2.✓');
  // A click opens it again; its head folds it again.
  line.onclick();
  assert.equal(element.classList.contains('is-folded'), false);
  element.find('compris-head')[0].onclick();
  assert.equal(element.classList.contains('is-folded'), true);
});

test('a question asked first: its words, « Annuler » alone (the answer is written in the input)', () => {
  const block = setupCompris({ node, icon, page: null, words: 'Un portrait.', question: 'Quel âge a-t-il ?' });
  block.update({ state: 'question' });
  const { element } = block;
  assert.equal(element.find('compris-question')[0].textContent, 'Quel âge a-t-il ?');
  assert.equal(element.find('compris-question')[0].hidden, false);
  assert.deepEqual(
    ['compris-cancel', 'compris-validate'].map(name => element.find(name)[0].hidden),
    [false, true],
  );
  // A sound: its switch greyed with why.
  const sound = setupCompris({ node, icon, page: null, words: 'Un bruit.', auto: { on: false, off: 'Un son demande toujours votre accord.' } });
  const [toggle] = sound.element.find('compris-auto');
  assert.deepEqual([toggle.attributes['aria-disabled'], toggle.title], ['true', 'Un son demande toujours votre accord.']);
});

test('(0.6.710) a film laid in the bobine: no « Lancer directement », « Arrêter » while it writes, its own words once laid', () => {
  const said = [];
  const block = setupCompris({
    node,
    icon,
    page: null,
    words: 'Un film de 1:30 en 1:1 : une navette qui décolle.',
    auto: { hidden: true },
    onStop: () => said.push('stop'),
  });
  const { element } = block,
    shown = name => !element.find(name)[0].hidden;
  block.update({ state: 'running', fraction: null, step: 'Écrit les prises' });
  assert.deepEqual(['compris-auto', 'compris-cancel', 'compris-validate', 'compris-stop'].map(shown), [false, false, false, true]);
  assert.equal(element.find('compris-corner')[0].title, 'Écrit les prises');
  element.find('compris-stop')[0].onclick();
  assert.deepEqual(said, ['stop']);
  // Laid: what Moodix AI said of it, folded with its tick; empty words leave the request.
  block.update({ state: 'done', words: 'Neuf plans de 10 s.' });
  assert.equal(element.find('compris-folded')[0].textContent, 'ComprisNeuf plans de 10 s.✓');
  block.update({ words: '  ' });
  assert.equal(element.find('compris-folded')[0].textContent, 'ComprisNeuf plans de 10 s.✓');
});

test('(0.6.710, planche ConvPastille) the line under a block done: a tick and what was made; in amber, what could not be', () => {
  const line = doneLine({ node, icon, text: '9 prises créées' });
  assert.deepEqual([line.tagName, line.className, line.attributes.role, line.children[0].className, line.textContent], [
    'P',
    'compris-done',
    'status',
    'icon-check',
    '9 prises créées',
  ]);
  const failed = doneLine({ node, icon: null, text: 'Moodix AI n’a rien répondu.', failed: true });
  assert.deepEqual([failed.className, failed.children.length, failed.textContent], ['compris-done is-failed', 1, 'Moodix AI n’a rien répondu.']);
});
