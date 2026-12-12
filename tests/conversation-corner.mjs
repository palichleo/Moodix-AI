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
  lookedBubble,
  lookedOnScreen,
  lookedSent,
  lookedWords,
  markTakes,
  pillView,
  resized,
  sameLook,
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

test('(0.6.811) what was looked at last: on the screen now or no longer, its bubble, what a message says of it', () => {
  const studio = { media: 'image', take: 186, id: 'r186', from: 'studio', thumb: '/t/186' },
    archives = { media: 'video', take: 65, id: 'r65', from: 'library', thumb: '/t/65' },
    shows = look => look.id === 'r186';
  // A take of the Studio: while the Studio is the page and its screen shows it. Never in the Archives nor in the Chat.
  assert.equal(lookedOnScreen(studio, 'studio', shows), true);
  assert.equal(lookedOnScreen(studio, 'studio', () => false), false, 'the bobine, a creation being made, another take');
  assert.equal(lookedOnScreen(studio, 'library', shows), false);
  assert.equal(lookedOnScreen(studio, 'chat', shows), false);
  assert.equal(lookedOnScreen(studio, 'studio'), false);
  // A take opened in the Archives: while the Archives are the page.
  assert.equal(lookedOnScreen(archives, 'library', shows), true);
  assert.equal(lookedOnScreen(archives, 'studio', shows), false);
  assert.equal(lookedOnScreen(archives, 'chat'), false);
  assert.equal(lookedOnScreen(null, 'studio', () => true), false);
  // (0.6.841) Opened in the window of a media, from the Studio or from the Chat: on the screen while that window
  // shows it, wherever the page is; the window closed, a take of the Chat is never on the screen, one of the Studio
  // is when the screen of the Studio shows it.
  const chat = { media: 'image', take: 12, id: 'r12', from: 'chat', thumb: '/t/12' },
    inWindow = id => look => look.id === id;
  assert.equal(lookedOnScreen(chat, 'chat', () => false, inWindow('r12')), true);
  assert.equal(lookedOnScreen(chat, 'chat', () => true, inWindow('r13')), false, 'another take in the window');
  assert.equal(lookedOnScreen(chat, 'chat', () => true), false, 'the window closed');
  assert.equal(lookedOnScreen(chat, 'studio', () => true), false, 'opened over the Chat: never the screen of the Studio');
  assert.equal(lookedOnScreen(studio, 'studio', () => false, inWindow('r186')), true);
  assert.equal(lookedOnScreen(studio, 'studio', () => false, inWindow('r1')), false);
  assert.equal(lookedOnScreen(archives, 'studio', () => false, inWindow('r65')), true);
  assert.equal(lookedOnScreen(null, 'studio', () => true, () => true), false);
  // Its bubble: few words, both states.
  assert.equal(lookedBubble(studio, true), 'Vous regardez l’image 186');
  assert.equal(lookedBubble(studio, false), 'Vous regardiez l’image 186');
  assert.equal(lookedBubble(archives, false), 'Vous regardiez la vidéo 65');
  assert.equal(lookedBubble({ media: 'audio', take: 97 }, true), 'Vous regardez le son 97');
  assert.equal(lookedBubble({ media: 'object' }, true), 'Vous regardez l’objet');
  assert.equal(lookedBubble({ todo: true, media: 'audio', after: 97 }, true), 'Vous regardez le son à créer');
  assert.equal(lookedBubble({ todo: true, media: 'video', suite: 86 }, false), 'Vous regardiez la prise à créer');
  assert.equal(lookedBubble(null, true), '');
  // The same one clicked again is the same (its picture may have come since); from another place, another.
  assert.equal(sameLook(studio, { ...studio, thumb: '' }), true);
  assert.equal(sameLook(studio, { ...studio, from: 'library' }), false);
  assert.equal(sameLook(studio, { ...studio, take: 185, id: 'r185' }), false);
  assert.equal(sameLook(null, null), true);
  assert.equal(sameLook(studio, null), false);
  // What a message says of it: on the screen now, it is `screen`; no longer, `before`, and the screen is the Studio's.
  assert.deepEqual(lookedSent(studio, true, { take: 186, media: 'image' }), { screen: { take: 186, media: 'image' }, before: null });
  assert.deepEqual(lookedSent(studio, false, { take: 187, media: 'image' }), {
    screen: { take: 187, media: 'image' },
    before: { take: 186, media: 'image' },
  });
  assert.deepEqual(lookedSent(studio, false, null), { screen: null, before: { take: 186, media: 'image' } });
  assert.deepEqual(lookedSent(archives, true, null), { screen: { take: 65, media: 'video' }, before: null });
  // The Studio shows it all the same (another one was clicked in the Archives meanwhile, then this one came back): once.
  assert.deepEqual(lookedSent(studio, false, { take: 186, media: 'image' }), { screen: { take: 186, media: 'image' }, before: null });
  // Nothing looked at, or a take to create (no number): the screen of the Studio alone, as before.
  assert.deepEqual(lookedSent(null, false, { take: 4, media: 'video' }), { screen: { take: 4, media: 'video' }, before: null });
  assert.deepEqual(lookedSent({ todo: true, media: 'video', take: null }, true, null), { screen: null, before: null });
  assert.deepEqual(lookedSent(null, false), { screen: null, before: null });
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
  // (0.6.812, Léo le 05/12 : « un peu trop grande ») A tenth less than the plate: 378 for 420, 518 for 576.
  assert.deepEqual(firstWindow(room, 120), { x: 24, y: 120, width: 378, height: 518 });
  assert.deepEqual(firstWindow({ width: 1270, height: 675 }, 62), { x: 24, y: 62, width: 378, height: 530 });
  // (Never smaller than what it holds, in a page too low for it.)
  assert.deepEqual(firstWindow({ width: 1270, height: 380 }, 62), { x: 24, y: 62, width: 378, height: 300 });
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
  assert.match(html, /<\/a><div id="top-fil" class="top-fil">[^]*?<\/div><\/div><div id="top-agent" class="top-agent"><\/div><nav class="top-places"/);
  assert.match(app, /function placeCorner\(\) \{\n  const slot = \$\('top-agent'\);\n/);
  // (0.6.841) The head of the Archives, which held it until 0.6.810, is gone from the page and from its styles.
  assert.doesNotMatch(app + html + css, /library-agent|library-head\b/);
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
  assert.match(css, /html\[data-fenetre\] \.top-bar > \.top-agent \{\n  max-width: calc\(100% \+ 12px\);\n  margin-left: -12px;/);
  // (0.6.810) No rule gives the pill another size out of the bar: one look, wherever the page is.
  assert.doesNotMatch(css, /\.library-[a-z-]+[^{]*\.conv-(pill|dictate)/);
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
  assert.match(app, /  sayConvTitle\(\);\n  pill\.show\(/);
  // (0.6.812) That name whole in the bubble of the head: a narrow window cuts it by « … ».
  assert.match(
    app,
    /function sayConvTitle\(\) \{\n  const name = \$\('conversation-title'\)\?\.textContent \|\| 'Nouvelle conversation';\n  \$\('conv-title-text'\)\.textContent = name;\n/,
  );
  assert.match(app, /\$\('conv-title'\)\.title = 'Changer de conversation · ' \+ name;/);
  assert.match(app, /if \(document\.body\?\.dataset\?\.chat !== 'open' && windowWords && \$\('prompt'\)\?\.placeholder === windowWords\) sayInput\(\);/);
});

test('(0.6.811) the picture of what was looked at follows in every page: in colours on the screen, under a grey veil after', async () => {
  const { readFile } = await import('node:fs/promises');
  const read = async name => (await readFile(new URL('../public/' + name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const [app, css, studio, media] = await Promise.all([read('app.js'), read('moodix.css'), read('studio.mjs'), read('media-window.mjs')]);
  // Arriving in the Archives no longer forgets it: said again (under its veil), never set to nothing.
  assert.doesNotMatch(app, /if \(arriving\) state\.corner\?\.looked\(null\)/);
  assert.match(
    app,
    /        projectUI\.render\(\);\n(?:        \/\/[^\n]*\n)+        state\.corner\?\.screen\(\);\n(?:        \/\/[^\n]*\n)+        sayInput\(\);\n        void libraryUI\.show/,
  );
  // Where it was clicked: the Studio says so; a take shown by the window of a media in the Archives (opened, ‹ ›).
  assert.match(app, /onLooked: looked => state\.corner\?\.looked\(looked && \{ \.\.\.looked, from: 'studio' \}\),/);
  assert.match(app, /onScreen: \(\) => state\.corner\?\.screen\(\),/);
  // (0.6.841) And from the Studio or the Chat: `from` says the page it was opened over.
  assert.match(app, /onShown: \(record, index\) => \{\n    const output = record\?\.outputs\?\.\[index \?\? 0\] \?\? \{\},/);
  assert.match(app, /from: \['library', 'studio'\]\.includes\(state\.view\) \? state\.view : 'chat',\n    \}\);\n  \},/);
  assert.match(media, /shown = \{ record, index, key: entry\.key, media \};\n    onShown\(record, index\);/);
  // The Studio: each click said (the page tells the same one from another), what its screen shows asked each time it
  // changes, and no take said on the screen while the bobine is there.
  assert.match(studio, /function lookAt\(next\) \{\n    regarded = next \? JSON\.parse\(JSON\.stringify\(next\)\) : null;\n    onLooked\(regarded\);\n  \}/);
  assert.match(studio, /montage\.backChanged\?\.\(\);\n    onScreen\(\);\n  \}/);
  assert.match(
    studio,
    /showsLook: look =>\n      Boolean\(look\) && \(look\.todo \? bound\?\.id === look\.id : screenOn === 'media' && onStage\(\)\?\.id === look\.id\),/,
  );
  assert.match(studio, /const record = screenOn === 'media' \? onStage\(\) : null,/);
  // An image without a thumbnail kept yet: the image itself beside the microphone.
  assert.match(studio, /thumb: output\.thumbUrl \|\| output\.previewUrl \|\| \(mediaOf\(record\) === 'image' \? output\.originalUrl : ''\) \|\| '',/);
  // The same one clicked again writes no second chip; the context of a dictation and the words of the input are those
  // of what is on the screen now.
  assert.match(app, /const again = sameLook\(next \?\? null, looked\);\n  looked = next \?\? null;\n  lookedShown = lookedOn\(\);/);
  assert.match(app, /if \(!again && document\.body\.dataset\.chat === 'open' && Number\.isInteger\(looked\?\.take\) && prompt\.value\.trim\(\)\) \{/);
  assert.match(app, /const dictationContext = \(\) =>\n  lookedShown && Number\.isInteger\(looked\?\.take\)/);
  assert.match(app, /windowWords = windowed \? lookedWords\(lookedShown \? looked : null, state\.view\) : null;/);
  // One node in each microphone (the pill's, the input's, in the Chat too), its veil and its bubble with its state.
  assert.match(app, /frame\.className = 'conv-look' \+ \(looked\.thumb \? '' : ' conv-dictate-sound'\) \+ \(lookedShown \? '' : ' is-before'\);/);
  assert.match(app, /frame\.title = lookedBubble\(looked, lookedShown\);/);
  assert.match(app, /picture = lookPicture\(inputLook\);\n  mic\.classList\.toggle\('has-look', Boolean\(picture\)\);/);
  assert.match(app, /const picture = lookPicture\(pillLook\);\n  if \(picture\) parts\.push\(picture\);\n  atelierMic\.replaceChildren\(\.\.\.parts\);/);
  assert.doesNotMatch(app, /--looked/);
  assert.doesNotMatch(css, /--looked|#dictate\.has-look::after/);
  assert.match(css, /\.conv-look \{\n  flex: none;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  width: 22px;\n  height: 22px;\n  overflow: hidden;/);
  assert.match(css, /\.conv-look\.is-before:not\(\.conv-dictate-sound\) \{\n  background: #6f6d75;\n\}/);
  assert.match(css, /\.conv-look\.is-before > \.conv-dictate-picture \{\n  filter: grayscale\(1\);\n  opacity: 0\.42;\n\}/);
  assert.match(css, /\n#chat-form #dictate\.has-look,\nhtml body:is\(\[data-view='studio'\], \[data-view='library'\]\)\[data-chat='open'\] #chat-panel#chat-panel #dictate\.has-look \{\n  display: inline-flex;/);
  // What a message says of it: the screen now, and the one looked at before apart; said again when the page changes.
  assert.match(app, /\{ screen, before: lookedBefore \} = state\.corner\?\.sent\(studioScreen\) \?\? \{ screen: studioScreen, before: null \},/);
  assert.match(app, /\.\.\.\(screen \? \{ screen \} : \{\}\),\n            \.\.\.\(lookedBefore \? \{ lookedBefore \} : \{\}\),/);
  assert.match(app, /sent: studioScreen => lookedSent\(looked, lookedOn\(\), studioScreen\),\n  screen: sayLook,/);
  assert.match(app, /function sayPill\(\) \{\n  sayCompris\(\);\n(?:  \/\/[^\n]*\n)+  sayLook\(\);/);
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
  assert.match(css, /#chat-panel#chat-panel #messages\n  \.message\.user \.message-body \{\n  max-width: 86%;\n  padding: 9px 12px;/);
  // The name of a conversation begun in it: its words, not the marks of the page.
  const { conversationTitle } = await import('../public/transcript.mjs');
  assert.equal(conversationTitle('[Dictée 0:42] [Prise 183] Celle-là, j’aime bien.'), 'Prise 183 Celle-là, j’aime bien.');
});

test('(0.6.812, Léo le 05/12) the small window opens a tenth smaller and holds from 320 × 300 to the whole page', async () => {
  const { readFile } = await import('node:fs/promises');
  const read = async name => (await readFile(new URL('../public/' + name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const [css, corner] = await Promise.all([read('moodix.css'), read('conversation-corner.mjs')]);
  const { FIRST } = await import('../public/conversation-corner.mjs');
  // Opened a tenth smaller than the plate; a size the user gave it is read first and kept (setupConvWindow, above).
  assert.deepEqual(FIRST, { width: 378, share: 0.9 });
  assert.match(corner, /box = kept \? fitted\(kept\) : firstWindow\(room\(\), under\);/);
  // The smallest it takes is unchanged: 320 × 300, by its edges as by a size kept.
  assert.match(corner, /const LEAST = \{ width: 320, height: 300 \};/);
  assert.deepEqual(resized({ x: 24, y: 62, width: 378, height: 530 }, 'se', -900, -900), { x: 24, y: 62, width: 320, height: 300 });
  assert.deepEqual(fitWindow({ x: 24, y: 62, width: 10, height: 10 }, { width: 1270, height: 675 }), { x: 24, y: 62, width: 320, height: 300 });
  assert.deepEqual(fitWindow({ x: 0, y: 0, width: 9000, height: 9000 }, { width: 1270, height: 675 }), { x: 8, y: 8, width: 1254, height: 659 });
  const window = "html body:is([data-view='studio'], [data-view='library'])[data-chat='open'] #chat-panel#chat-panel";
  // It is its own measure: what it holds gives way by its width and its height, not by those of the page.
  assert.ok(css.includes(window + ' {\n  container: conv / size;\n}'));
  // Under 420 px its margins tighten little by little, on whole pixels, without a jump; its input in its middle.
  assert.ok(css.includes(window + ' #messages {\n  padding-inline: round(down, clamp(4px, (100cqw - 318px) * 0.2 + 4px, 24px), 1px);\n}'));
  assert.ok(
    css.includes(
      window +
        ' .composer-region {\n  width: min(760px, calc(100% - 2 * round(down, clamp(0px, (100cqw - 318px) * 0.2, 20px), 1px)));\n  transform: none;\n}',
    ),
  );
  // The foot of the input: « + » alone at the left, so the dictation, the picture looked at and Envoyer stay in.
  assert.ok(css.includes(window + ' #chat-form\n  .composer-tools {\n  --bar-left: 40px;\n}'));
  // A long text leaves the conversation in sight: a quarter of the height at most, in whole lines.
  assert.ok(css.includes(window + ' #prompt {\n  max-height: round(down, min(180px, 25cqh), 22px);\n}'));
  // « MOODIX · RÉFLEXION · 2:12 » goes to the line rather than under the time of the turn, which keeps its room.
  assert.ok(
    css.includes(
      window +
        ' #messages\n  .message.assistant .message-header {\n  flex-wrap: wrap;\n  gap: 0 10px;\n  height: auto;\n  min-height: 24px;\n  padding-left: 32px;\n}',
    ),
  );
  assert.match(css, /:has\(> \.message-note\.is-time\):not\(:has\(> \.generation-grid\[data-takes\]\[data-time\]\)\)\n  \.message-header \{\n  padding-right: 52px;/);
  // Narrower than it opens: the reflection always on a line of its own, under « MOODIX », without its dot (at its
  // opening width the longest times hold on the line: nothing changes when the time of the turn comes).
  assert.match(
    css,
    /@container conv \(width < 376px\) \{\n  #messages \.message-header > \.reasoning-label \{\n    flex-basis: 100%;\n  \}\n  #messages \.message-header > \.reasoning-label > \.reasoning-dot \{\n    display: none;/,
  );
  // The foot of a « Compris »: « Lancer directement » on a line of its own in a narrow window, never folded in two.
  assert.ok(css.includes(window + ' .compris-foot {\n  flex-wrap: wrap;\n  justify-content: flex-end;\n  gap: 8px 10px;\n}'));
  assert.ok(css.includes(window + ' .compris-auto {\n  white-space: nowrap;\n}'));
  assert.match(css, /@container conv \(width < 440px\) \{\n  \.compris-foot > \.compris-auto:not\(\[hidden\]\) \{\n    flex: 1 0 100%;/);
  // The words of a receipt go to the line rather than being cut without a bubble.
  assert.ok(
    css.includes(window + ' #messages\n  .generation-card.is-receipt :is(.card-title, .card-meta) {\n  white-space: normal;\n  overflow-wrap: anywhere;\n}'),
  );
  // Narrower: the cards as wide as the conversation, then « Ouvrir » and « Libérer le GPU » as their icon alone,
  // their word kept for a screen reader and in their bubble.
  assert.match(css, /@container conv \(width < 418px\) \{\n  #messages#messages \.message\.assistant > \.generation-grid \{\n    margin-left: 0;/);
  // The strip of a dictation keeps its time and its levels there, without « Échap annule » (it was cut).
  assert.match(
    css,
    /@container conv \(width < 372px\) \{\n  #chat-form \.dictation-strip > \.dictation-hint \{\n    display: none;\n  \}\n  #messages/,
  );
  // (0.6.842) « Libérer le GPU » as its icon alone under 500 px: the choice of the model, at its left, keeps its name.
  assert.match(
    css,
    /@container conv \(width < 500px\) \{\n  #chat-form \.composer-recover \{\n    justify-content: center;\n    width: 32px;/,
  );
  assert.match(css, /\.card-open > \.card-open-word \{\n    position: absolute;\n    width: 1px;\n    height: 1px;\n    overflow: hidden;\n    clip-path: inset\(50%\);/);
  // (Nothing of it moves an icon to centre it.)
  const added = css.slice(css.indexOf('/* (0.6.812, Léo le 05/12) La petite fenêtre tient'), css.indexOf('/* (0.6.685) Paramètres › Cloud'));
  assert.ok(added.length > 1000);
  assert.doesNotMatch(added, /translate/);
});

test('(0.6.841, Léo le 05/12) the small window follows: to the Archives, over the window of a media; a take opened there is looked at', async () => {
  const { readFile } = await import('node:fs/promises');
  const read = async name => (await readFile(new URL('../public/' + name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const [app, css, media, assets, studio] = await Promise.all(
    ['app.js', 'moodix.css', 'media-window.mjs', 'assets-ui.mjs', 'studio.mjs'].map(read),
  );
  // Open, the same node is held beside the page, and by the window of a media while that one is open: moved, never
  // made again (its lines, what is being written, its place and its size are its own).
  assert.match(app, /host = !open \? chatHome : mediaDialog\.open \? mediaDialog : document\.body;/);
  assert.match(app, /host\.moveBefore\(panel, before\);/);
  assert.match(app, /if \(!moved\) host\.insertBefore\(panel, before\);/);
  // Heard as the dialog opens or closes and as the window opens or folds, in the same turn (no picture without it).
  assert.match(app, /\}\)\.observe\(mediaDialog, \{ attributes: true, attributeFilter: \['open'\] \}\);/);
  assert.match(app, /new MutationObserver\(hostChat\)\.observe\(document\.body, \{ attributes: true, attributeFilter: \['data-chat'\] \}\);/);
  // From the Studio to the Archives the window is no longer folded; from the Chat there is none.
  assert.match(app, /if \(!\['studio', 'library'\]\.includes\(state\.view\)\) delete document\.body\.dataset\.chat;\n        state\.view = 'library';/);
  // « Ouvrir dans Chat » over a media: that window closes first.
  assert.match(app, /\$\('conv-to-chat'\)\.onclick = \(\) => \{\n  assetsUI\.closeWindow\(\);\n  void closeChat\(\)\.then\(\(\) => showChat\(\)\);/);
  assert.match(assets, /closeWindow: \(\) => mediaWindow\.close\(\),/);
  // Its rules are those of the small window wherever it is held; the outline the window of a media gives to what it
  // holds is not given to it, and its keys (the arrows, from one take to the next) are not taken from it.
  assert.ok(
    css.includes(
      "html body:is([data-view='studio'], [data-view='library'])[data-chat='open'] > #chat-panel#chat-panel,\n" +
        "html body:is([data-view='studio'], [data-view='library'])[data-chat='open']\n" +
        '  :is(.workspace, #original-dialog) > #chat-panel#chat-panel {\n  position: fixed;\n  z-index: 66;',
    ),
  );
  assert.match(css, /#original-dialog :focus-visible:where\(:not\(#chat-panel \*\)\) \{/);
  assert.match(media, /own = event\.target\?\.closest\?\.\('\.media-wave, \.object-viewer, #chat-panel'\);/);
  // Behind another window (the settings), it steps back with the page, as before.
  assert.match(css, /body\[data-chat='open'\]:has\(dialog:modal:not\(#original-dialog\)\) #chat-panel#chat-panel \{\n  filter: blur\(8px\);/);
  // A take shown in the window of a media is looked at from any page (it was in the Archives alone), on the screen
  // while that window shows it.
  assert.doesNotMatch(app, /onShown: \(record, index\) => \{\n    if \(state\.view !== 'library'\) return;/);
  assert.match(app, /from: \['library', 'studio'\]\.includes\(state\.view\) \? state\.view : 'chat',/);
  assert.match(app, /lookedOnScreen\(looked, state\.view, look => state\.studio\?\.showsLook\?\.\(look\), windowShows\);/);
  // A take deleted is no longer the one looked at (its picture stayed, broken once drawn again); a picture that cannot
  // be read is taken away.
  assert.match(studio, /await api\('studio\/delete', [^\n]+\n    onRemoved\(record\);/);
  assert.match(app, /onRemoved: record => state\.corner\?\.removed\(record\),/);
  assert.match(app, /function lookedGone\(record\) \{\n  if \(!looked \|\| looked\.todo \|\| looked\.id !== record\?\.id\) return;/);
  assert.match(app, /picture\.onerror = \(\) => \{\n      if \(looked !== of\) return;\n      looked = \{ \.\.\.of, thumb: '' \};/);
});
