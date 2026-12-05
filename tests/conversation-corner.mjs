// (0.6.602, l'atelier, étape 2) The pill of the conversation, the words of its input, the dictation sent, the chips
// of a message and the small window (public/conversation-corner.mjs).
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DONE_MS,
  WINDOW_KEY,
  clock,
  dictatedText,
  firstWindow,
  fitWindow,
  lookedWords,
  markTakes,
  pillView,
  resized,
  setupConvWindow,
  setupPill,
  takeMark,
} from '../public/conversation-corner.mjs';

test('the pill says what Moodix AI does, composed from the page: rest, working, waiting, question, failed, done', () => {
  const now = 10_000;
  assert.deepEqual(pillView({ title: 'space tiktok1', now }), { state: 'rest', text: 'space tiktok1', fraction: null });
  assert.equal(pillView({ now }).text, 'Nouvelle conversation');
  assert.deepEqual(pillView({ title: 'x', now, activity: { working: { label: 'Génération', fraction: 0.4 } } }), {
    state: 'working',
    text: 'Génération',
    fraction: 0.4,
  });
  assert.deepEqual(pillView({ title: 'x', now, answering: true, step: 'Moodix AI répond' }), {
    state: 'working',
    text: 'Moodix AI répond',
    fraction: null,
  });
  assert.equal(pillView({ now, activity: { proposing: { words: 'un film de 1:30' } } }).text, 'À valider : un film de 1:30');
  assert.equal(pillView({ now, activity: { proposing: { question: 'Quel ciel ?', take: 184 } } }).text, 'Une question sur la 184');
  assert.equal(pillView({ now, activity: { proposing: { question: 'Quel ciel ?' } } }).state, 'question');
  const failed = { failure: { text: 'Le modèle n’a pas pu être chargé.', take: 71 } };
  assert.deepEqual(pillView({ now, activity: failed }), {
    state: 'failed',
    text: 'La 71 n’a pas pu être créée',
    fraction: null,
    why: 'Le modèle n’a pas pu être chargé.',
  });
  // Seen once the window opened: back to rest.
  assert.equal(pillView({ now, activity: failed, seenFailure: 'Le modèle n’a pas pu être chargé.' }).state, 'rest');
  // Done for a second, over what goes on; then as before.
  const done = { text: 'Prise 184 créée', at: now - 200 };
  assert.deepEqual(pillView({ now, done, activity: { working: { label: 'Génération' } } }), {
    state: 'done',
    text: 'Prise 184 créée',
    fraction: 1,
  });
  assert.equal(pillView({ now: now + DONE_MS, done, activity: { working: { label: 'Génération' } } }).state, 'working');
  // A fraction kept between 0 and 1.
  assert.equal(pillView({ now, activity: { working: { label: 'x', fraction: 3 } } }).fraction, 1);
});

test('the words of the input follow what is looked at (planche Invites)', () => {
  assert.equal(lookedWords(null, 'library'), 'Que voulez-vous faire ?');
  assert.equal(lookedWords(null, 'studio'), 'Que créer ?');
  assert.equal(lookedWords({ media: 'image', take: 183 }), 'Et l’image 183 ?');
  assert.equal(lookedWords({ media: 'video', take: 65 }), 'Et la vidéo 65 ?');
  assert.equal(lookedWords({ media: 'audio', take: 97 }), 'Et le son 97 ?');
  assert.equal(lookedWords({ media: 'object', take: 181 }), 'Et l’objet 181 ?');
  assert.equal(lookedWords({ todo: true, media: 'video', suite: 86 }), 'Et la suite de la 86 ?');
  assert.equal(lookedWords({ todo: true, media: 'audio', after: 97 }), 'Et le son après la 97 ?');
  assert.equal(lookedWords({ todo: true, media: 'video', after: 97 }), 'Et la prise après la 97 ?');
  assert.equal(lookedWords({ todo: true, media: 'video' }), 'Et la prise à créer ?');
});

test('a dictation of the atelier is sent as one message: its length, each piece after the take it is about', () => {
  assert.equal(clock(42), '0:42');
  assert.equal(clock(125.4), '2:05');
  assert.equal(takeMark(183), '[Prise 183]');
  assert.equal(takeMark(null), '');
  assert.equal(
    dictatedText({
      seconds: 42,
      parts: [
        { context: { take: 183 }, text: 'Celle-là, j’aime bien.' },
        { context: { take: 97 }, text: ' Trop forte sur la fin. ' },
        { context: null, text: '' },
        { context: null, text: 'Merci.' },
      ],
    }),
    '[Dictée 0:42] [Prise 183] Celle-là, j’aime bien. [Prise 97] Trop forte sur la fin. Merci.',
  );
  assert.equal(dictatedText({ seconds: 3, parts: [{ context: null, text: '  ' }] }), '');
  assert.equal(dictatedText(null), '');
});

/** A small DOM: elements with children, text nodes, classes, attributes. */
function fakeNode(tag, className = '', text = '') {
  const element = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    className,
    dataset: {},
    attributes: {},
    childNodes: [],
    style: { setProperty() {} },
    append(...items) {
      for (const item of items) {
        const child = typeof item === 'string' ? fakeText(item) : item;
        child.parentNode = element;
        element.childNodes.push(child);
      }
    },
    insertBefore(child, before) {
      const at = before ? element.childNodes.indexOf(before) : element.childNodes.length;
      child.parentNode = element;
      element.childNodes.splice(at < 0 ? element.childNodes.length : at, 0, child);
    },
    replaceChildren(...items) {
      element.childNodes = [];
      element.append(...items);
    },
    get firstChild() {
      return element.childNodes[0] ?? null;
    },
    get textContent() {
      return element.childNodes.map(child => child.textContent ?? child.data).join('');
    },
    set textContent(value) {
      element.childNodes = [fakeText(String(value))];
    },
    setAttribute(name, value) {
      element.attributes[name] = String(value);
    },
  };
  if (text) element.append(text);
  return element;
}
function fakeText(data) {
  const node = {
    nodeType: 3,
    data,
    get textContent() {
      return node.data;
    },
    replaceWith(...items) {
      const parent = node.parentNode,
        at = parent.childNodes.indexOf(node);
      const made = items.map(item => (typeof item === 'string' ? fakeText(item) : item));
      for (const child of made) child.parentNode = parent;
      parent.childNodes.splice(at, 1, ...made);
    },
  };
  return node;
}

test('in a message, « [Prise 183] » is its chip, and a dictation is said by its head', () => {
  const body = fakeNode('div', 'message-body', '[Dictée 0:42] [Prise 183] Celle-là. [Prise 97] Trop forte.');
  markTakes(body, fakeNode, name => fakeNode('svg', 'icon-' + name));
  const [head, ...rest] = body.childNodes;
  assert.equal(head.className, 'message-dictated');
  assert.equal(head.textContent, 'Dictée · 0:42');
  assert.deepEqual(
    rest.map(child => (child.nodeType === 3 ? child.data : `<${child.className}:${child.textContent}>`)),
    ['<take-chip:Prise 183>', ' Celle-là. ', '<take-chip:Prise 97>', ' Trop forte.'],
  );
  assert.equal(rest[0].dataset.take, '183');
  // Nothing marked elsewhere: an ordinary message stays as it is.
  const plain = fakeNode('div', 'message-body', 'Bonjour, la prise 12.');
  markTakes(plain, fakeNode);
  assert.deepEqual(plain.childNodes.map(child => child.data), ['Bonjour, la prise 12.']);
});

test('the pill: its words, its ring, its « ? », its name for screen readers', () => {
  let opened = 0;
  const pill = setupPill({ node: fakeNode, icon: name => fakeNode('svg', 'icon-' + name), onOpen: () => opened++ });
  const [mark, words, ring, ask] = pill.element.childNodes;
  pill.show({ state: 'rest', text: 'space tiktok1', fraction: null });
  assert.equal(pill.element.id, 'agent-open');
  assert.equal(pill.element.dataset.state, 'rest');
  assert.equal(words.textContent, 'space tiktok1');
  assert.deepEqual([ring.hidden, ask.hidden], [true, true]);
  assert.equal(pill.element.attributes['aria-label'], 'Conversation : space tiktok1 · ouvrir la conversation');
  pill.show({ state: 'working', text: 'Génération', fraction: 0.5 });
  assert.deepEqual([ring.hidden, ask.hidden], [false, true]);
  pill.show({ state: 'question', text: 'Une question', fraction: null });
  assert.deepEqual([ring.hidden, ask.hidden], [true, false]);
  pill.show({ state: 'done', text: 'Prise 184 créée', fraction: 1 });
  assert.equal(mark.childNodes[0].className, 'icon-check');
  pill.element.onclick();
  assert.equal(opened, 1);
});

test('the small window keeps its place and its size, inside the page, never smaller than its input', () => {
  const room = { width: 1280, height: 720 };
  assert.deepEqual(firstWindow(room, 120), { x: 24, y: 120, width: 420, height: 576 });
  assert.deepEqual(fitWindow({ x: 2000, y: -50, width: 5000, height: 100 }, room), { x: 8, y: 8, width: 1264, height: 300 });
  assert.deepEqual(fitWindow({ x: 900, y: 500, width: 420, height: 560 }, room), { x: 852, y: 152, width: 420, height: 560 });
  // Its edges: the left one moves its left side, the corner its size.
  const box = { x: 100, y: 100, width: 420, height: 500 };
  assert.deepEqual(resized(box, 'w', -40, 0), { x: 60, y: 100, width: 460, height: 500 });
  assert.deepEqual(resized(box, 'se', 30, 20), { x: 100, y: 100, width: 450, height: 520 });
  assert.deepEqual(resized(box, 'n', 0, 400), { x: 100, y: 300, width: 420, height: 300 });
  // Kept in the browser, placed again where it was.
  const store = new Map([[WINDOW_KEY, JSON.stringify({ x: 300, y: 200, width: 500, height: 400 })]]);
  const panel = { style: { values: {}, setProperty(name, value) { this.values[name] = value; } }, classList: { add() {}, remove() {} } };
  const page = { innerWidth: 1280, innerHeight: 720, addEventListener() {}, removeEventListener() {} };
  const win = setupConvWindow({ panel, storage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) }, page });
  win.place(120);
  assert.deepEqual(panel.style.values, { '--conv-x': '300px', '--conv-y': '200px', '--conv-w': '500px', '--conv-h': '400px' });
  // (0.6.711) Kept under the pill at 1440 × 900, opened at 1295 × 733: under it still, shorter, never over it.
  store.set(WINDOW_KEY, JSON.stringify({ x: 24, y: 62, width: 420, height: 814 }));
  Object.assign(page, { innerWidth: 1295, innerHeight: 733 });
  win.place(62);
  assert.deepEqual(panel.style.values, { '--conv-x': '24px', '--conv-y': '62px', '--conv-w': '420px', '--conv-h': '647px' });
  // (0.6.712) The same when the page is made lower while it is open.
  const heard = {},
    resizing = { innerWidth: 1440, innerHeight: 900, addEventListener: (name, run) => (heard[name] = run), removeEventListener() {} };
  store.set(WINDOW_KEY, JSON.stringify({ x: 24, y: 62, width: 420, height: 814 }));
  const open = setupConvWindow({ panel, storage: { getItem: key => store.get(key) ?? null, setItem() {} }, page: resizing });
  open.place(62);
  Object.assign(resizing, { innerWidth: 1295, innerHeight: 733 });
  heard.resize();
  assert.deepEqual(open.box(), { x: 24, y: 62, width: 420, height: 647 });
});

test('(0.6.711, planche ConvPastille) the pill and the dictation at the top left of the Studio, in the row of the places', async () => {
  const { readFile } = await import('node:fs/promises');
  const read = async name => (await readFile(new URL('../public/' + name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const [html, app, css] = await Promise.all([read('index.html'), read('app.js'), read('moodix.css')]);
  // Its slot in the top bar, between the logo and Chat · Studio · Archives. (0.6.810, Léo le 05/12) The Archives use it
  // too: the same place, the same size, the same look as in the Studio (it was lower there, 34 px, in their head).
  assert.match(html, /<\/a><div id="top-agent" class="top-agent"><\/div><nav class="top-places"/);
  assert.match(app, /function placeCorner\(\) \{\n  const slot = \$\('top-agent'\);\n/);
  assert.doesNotMatch(app, /\$\([^)]*'library-agent'/);
  // Shown in the Studio and in the Archives, never in the Chat; in the window of Moodix (the logo of the page hidden),
  // at the edge of the blocks. The head of the Archives, which holds nothing any more, takes no room.
  assert.match(
    css,
    /body:not\(\[data-view='studio'\], \[data-view='library'\]\) \.top-bar > \.top-agent,\n\.top-bar > \.top-agent:empty \{\n  display: none;/,
  );
  assert.match(
    css,
    /html\[data-fenetre\] body:is\(\[data-view='studio'\], \[data-view='library'\]\) \.top-bar > \.top-brand \{\n  display: none;/,
  );
  assert.match(css, /#library-view > \.library-head:has\(> #library-agent:empty\) \{\n  display: none;/);
  assert.match(css, /html\[data-fenetre\] \.top-bar > \.top-agent \{\n  max-width: calc\(100% \+ 12px\);\n  margin-left: -12px;/);
  // (0.6.810) No rule gives the pill another size out of the bar: one look, wherever the page is.
  assert.doesNotMatch(css, /\.library-head[^{]*\.conv-(pill|dictate)/);
  // (0.6.810) The microphone alone in the middle of its button (it sat 2 px to the right: 11 px at its left, 7 at its
  // right, the room of a picture that was not there); with its picture, as before. Centred by the layout.
  assert.match(
    css,
    /\.top-agent \.conv-dictate \{\n  justify-content: center;\n  gap: 9px;\n  min-width: 36px;\n  padding: 0;\n\}\n\.top-agent \.conv-dictate:has\(> :nth-child\(2\)\) \{\n  padding: 0 7px 0 11px;\n\}/,
  );
  assert.doesNotMatch(css, /\.conv-(dictate|pill)[^{]*svg[^{]*\{[^}]*(translate|transform)/);
  // 36 px high as the capsule at the right, the words in 14 px (the planche).
  assert.match(css, /\.top-agent :is\(\.conv-pill, \.conv-dictate, \.conv-dictate-cancel\) \{\n  height: 36px;/);
  assert.match(css, /\.top-agent \.conv-pill \{\n  gap: 10px;\n  min-width: 0;\n  padding: 0 14px 0 11px;\n  font-size: 14px;/);
  // The small window 8 px under the pill; its head says the name the pill says; the Chat has its own words again.
  assert.match(app, /convWindow\.place\(Math\.round\(\(\$\('agent-open'\)\?\.getBoundingClientRect\?\.\(\)\.bottom \?\? 54\) \+ 8\)\);/);
  assert.match(app, /\$\('conv-title-text'\)\.textContent = \$\('conversation-title'\)\?\.textContent \|\| 'Nouvelle conversation';\n  pill\.show\(/);
  assert.match(app, /if \(document\.body\?\.dataset\?\.chat !== 'open' && windowWords && \$\('prompt'\)\?\.placeholder === windowWords\) sayInput\(\);/);
});

test('(0.6.712, planches ConvPastille, ConvEtapes) the small window: its head, its input, a dictation said above its bubble', async () => {
  const { readFile } = await import('node:fs/promises');
  const read = async name => (await readFile(new URL('../public/' + name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const [html, app, css] = await Promise.all([read('index.html'), read('app.js'), read('moodix.css')]);
  // « Ouvrir dans Chat »: two arrows that leave the corners, as on the planche (not the corners of the full screen).
  assert.match(html, /<symbol id="i-expand" viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"\/><\/symbol>/);
  assert.match(html, /id="conv-to-chat"[^>]*><svg aria-hidden="true"><use href="#i-expand"\/>/);
  // Its « + » named « Joindre un média » there.
  assert.match(app, /\$\('attach'\)\.setAttribute\('aria-label', windowed \? 'Joindre un média' : 'Joindre une image ou une vidéo'\);/);
  // « DICTÉE · 0:42 » above the bubble, at its right.
  assert.match(app, /said = marked\.querySelector\?\.\(':scope > \.message-dictated'\);\n\s+if \(said\) article\.append\(said\);\n\s+article\.append\(marked\);/);
  // The input in 14 px, one line of 22 px at rest, its buttons of 30 px, under a rule; the bubble in 14 px.
  const window = selector =>
    `html body:is([data-view='studio'], [data-view='library'])[data-chat='open'] #chat-panel#chat-panel ${selector} {`;
  for (const [selector, rule] of [
    ['.composer-region', 'padding: 10px 12px 12px;\n  border-top: 1px solid rgba(238, 232, 222, 0.07);'],
    ['#chat-form.composer', 'padding: 10px 8px 8px 12px;'],
    ['#prompt', 'min-height: 22px;\n  padding: 0;\n  font-size: 14px;\n  line-height: 22px;'],
  ])
    assert.ok(css.includes(window(selector) + '\n  ' + rule), selector);
  assert.match(css, /#chat-panel#chat-panel\n  :is\(#attach, #send\) \{\n  width: 30px;/);
  assert.match(css, /#chat-panel#chat-panel #messages\n  \.message\.user \.message-body \{\n  max-width: 86%;\n  padding: 9px 12px;\n  border-radius: 12px 12px 4px 12px;/);
  // The name of a conversation begun in it: its words, not the marks of the page.
  const { conversationTitle } = await import('../public/transcript.mjs');
  assert.equal(conversationTitle('[Dictée 0:42] [Prise 183] Celle-là, j’aime bien.'), 'Prise 183 Celle-là, j’aime bien.');
});
