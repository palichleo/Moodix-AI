// (0.6.602, l'atelier, étape 2) What the ball of Axolithe says, the words of its input, the dictation sent and the
// chips of a message (public/conversation-corner.mjs). The ball and the small chat: tests/boule.mjs.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DONE_MS,
  lookedBubble,
  numeroIci,
  lookedOnScreen,
  lookedSent,
  lookedWords,
  markTakes,
  pillView,
  sameLook,
} from '../public/conversation-corner.mjs';

test('the pill says what Axolithe does, composed from the page: rest, working, waiting, question, failed, done', () => {
  const now = 10_000;
  assert.deepEqual(pillView({ title: 'space tiktok1', now }), { state: 'rest', text: 'space tiktok1', fraction: null });
  assert.equal(pillView({ now }).text, 'Nouvelle conversation');
  assert.deepEqual(pillView({ title: 'x', now, activity: { working: { label: 'Génération', fraction: 0.4 } } }), {
    state: 'working',
    text: 'Génération',
    fraction: 0.4,
  });
  assert.deepEqual(pillView({ title: 'x', now, answering: true, step: 'Axolithe répond' }), {
    state: 'working',
    text: 'Axolithe répond',
    fraction: null,
  });
  assert.equal(pillView({ now, activity: { proposing: { words: 'un film de 1:30' } } }).text, 'À valider : un film de 1:30');
  assert.equal(pillView({ now, activity: { proposing: { question: 'Quel ciel ?', take: 184 } } }).text, 'Une question sur la 184');
  assert.equal(pillView({ now, activity: { proposing: { question: 'Quel ciel ?' } } }).state, 'question');
  // Une demande dans le fil : ses mots, avant ce qu'Axolithe est en train d'écrire.
  assert.deepEqual(pillView({ now, answering: true, asks: 'Autoriser cette commande ?' }), { state: 'waiting', text: 'Autoriser cette commande ?', fraction: null });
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
  // (21/12, décision 17) Nothing looked at on the screen: the words of the maquette of the ball, in every page.
  assert.equal(lookedWords(null, 'library'), 'Écrivez à Axolithe…');
  assert.equal(lookedWords(null, 'studio'), 'Écrivez à Axolithe…');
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
  // Une prise d'un autre projet dit le sien, et n'a pas de numéro pour ce qui est dit ici : il y désignerait une autre prise.
  const la = { ...studio, projet: 'Le renard' };
  assert.equal(lookedBubble(la, true), 'Vous regardez l’image 186 (Le renard)');
  assert.equal(lookedWords(la), 'Et l’image 186 (Le renard) ?');
  assert.deepEqual([numeroIci(la), numeroIci(studio), lookedSent(la, true, null), lookedSent(la, false, null)], [null, 186, { screen: null, before: null }, { screen: null, before: null }]);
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

test('(0.6.712) the name of a conversation begun with a dictation or a take', async () => {
  // The name of a conversation begun in it: its words, not the marks of the page.
  const { conversationTitle } = await import('../public/transcript.mjs');
  assert.equal(conversationTitle('[Dictée 0:42] [Prise 183] Celle-là, j’aime bien.'), 'Prise 183 Celle-là, j’aime bien.');
});

