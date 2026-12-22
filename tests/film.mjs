import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FILM_SAID,
  filmOf,
  filmProposed,
  filmReceipt,
  filmSent,
  filmUnplaced,
  receiptWords,
} from '../public/film-card.mjs';
const ASKED = 'Fais un film de 30 secondes en trois plans sur un astronaute.';

// ------------------------------------------------------------------ the card and the receipt
class Fake {
  constructor(tag, className = '', text) {
    Object.assign(this, { tagName: tag.toUpperCase(), className, own: text ?? '', children: [], dataset: {}, attributes: {}, hidden: false });
  }
  append(...items) {
    for (const item of items) {
      this.children.push(item);
      item.parent = this;
    }
  }
  replaceChildren(...items) {
    this.children = [];
    this.append(...items);
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this);
    this.parent = null;
  }
  set textContent(value) {
    this.own = value;
    this.children = [];
  }
  get textContent() {
    return this.own + this.children.map(child => child.textContent).join('');
  }
}
const node = (tag, className, text) => new Fake(tag, className, text);
// (L’icône d’un bouton est faite par composants/noeud.mjs, qui parle à la page.)
globalThis.document ??= { createElementNS: (_, tag) => new Fake(tag) };
const under = root => [root, ...root.children.flatMap(child => under(child))];
const find = (root, name) => under(root).filter(item => String(item.className).split(' ').includes(name));
const settle = () => new Promise(done => setImmediate(done));

test('(0.6.553) a film not laid: its receipt « Film · non posé », « Poser dans la Bobine »; why it failed, on its line',
  async () => {
  const host = node('div'),
    sent = [];
  let fail = null;
  const { card } = filmUnplaced({
    host,
    node,
    data: filmProposed(ASKED),
    send: async () => {
      sent.push(1);
      if (fail) throw new Error(fail);
    },
  });
  const said = cls => find(card, cls).map(item => item.textContent),
    go = () => find(card, 'film-go')[0];
  assert.equal(host.children[0], card);
  assert.deepEqual([card.className, card.dataset.phase], ['proposal-card film-receipt is-unplaced', 'waiting']);
  assert.deepEqual(
    [said('proposal-title'), said('film-receipt-where'), said('proposal-go-word'), go().attributes['aria-label']],
    [['Film · non posé'], [ASKED], ['Poser dans la Bobine'], 'Poser dans la Bobine'],
  );
  assert.equal(find(card, 'film-receipt-where')[0].title, ASKED);
  // No card: nothing in its words but the request.
  // The click: sent once, its button held meanwhile; what could not be done is said on its line, which stays.
  fail = 'Une création est en cours dans un autre projet : montez ce film après elle.';
  const clicked = go().onclick();
  assert.equal(go().disabled, true);
  go().onclick();
  await clicked;
  assert.deepEqual([sent.length, go().disabled, said('film-receipt-where')], [1, false, [fail]]);
  fail = null;
  await go().onclick();
  assert.deepEqual([sent.length, said('film-receipt-where')], [2, [ASKED]]);
});

test('the receipt says where its bobine is at, and opens it again; gone, its button is greyed with why (maquette 4A)', async () => {
  const plan = (made, seconds = 10) => ({ id: 'x', from: 0, to: seconds, ...(made ? { source: {} } : { todo: { prompt: 'Plan.' } }) }),
    bobine = plans => ({ name: 'Un film d’astronaute', plans, sounds: [] });
  assert.deepEqual(receiptWords(bobine([])), { state: 'Aucune prise pour l’instant', facts: '' });
  assert.deepEqual(receiptWords(bobine([plan(), plan(), plan()])), { state: '3 prises à créer', facts: '3 plans · 30 s' });
  assert.deepEqual(receiptWords(bobine([plan()])), { state: '1 prise à créer', facts: '1 plan · 10 s' });
  assert.equal(receiptWords(bobine([plan(true), plan(), plan()])).state, '1 prise créée sur 3');
  assert.equal(receiptWords(bobine([plan(true), plan(), plan()]), { making: true }).state, 'Prise 2 sur 3 en cours');
  assert.equal(receiptWords(bobine([plan(true), plan(true), plan(true)]), { making: true }).state, '3 prises créées');
  assert.equal(receiptWords(bobine([plan(false, 35), plan(false, 35)])).facts, '2 plans · 1 min 10 s');

  const host = node('div'),
    data = filmSent(ASKED, { project: 'p1', id: 'b1', name: 'Un film d’astronaute' }),
    opened = [];
  let stored = bobine([plan(), plan(), plan()]),
    queued = '',
    step = '',
    reads = 0;
  const { card, refresh, tune } = filmReceipt({
    host,
    node,
    data,
    projectName: id => (id === 'p1' ? 'Space' : 'Default project'),
    making: () => step,
    read: async () => {
      reads++;
      if (!stored) throw Object.assign(new Error('Cette bobine n’existe plus.'), { status: 404 });
      return stored;
    },
    queued: () => queued,
    open: () => opened.push(1),
  });
  const said = cls => find(card, cls).map(item => item.textContent),
    go = () => find(card, 'film-go')[0];
  await settle();
  assert.deepEqual([card.className, card.dataset.phase, card.attributes['aria-label']], ['proposal-card film-receipt', 'done', 'La bobine du film']);
  assert.deepEqual(
    [said('proposal-title'), said('proposal-status'), said('film-receipt-where'), said('proposal-go-word')],
    [['Film · Dans la Bobine'], ['3 prises à créer'], ['Space › Un film d’astronaute · 3 plans · 30 s'], ['Ouvrir la bobine']],
  );
  go().onclick();
  assert.equal(opened.length, 1);
  // Its bobine still empty, its film waiting for a creation: said; renamed in the Bobine: its name of now.
  stored = { ...bobine([]), name: 'La Lune' };
  queued = 'Après la création en cours';
  await refresh();
  assert.deepEqual([said('proposal-status'), said('film-receipt-where')], [['Après la création en cours'], ['Space › La Lune']]);
  // Set aside in the Bobine: said, the button greyed with its reason; a click does nothing.
  stored = null;
  await refresh();
  assert.deepEqual(
    [said('proposal-status'), go().attributes['aria-disabled'], go().dataset.tip],
    [['Bobine supprimée'], 'true', 'Cette bobine n’existe plus.'],
  );
  go().onclick();
  assert.equal(opened.length, 1);
  // Put back: its button again.
  stored = bobine([plan(true)]);
  await refresh();
  assert.deepEqual([said('proposal-status'), go().attributes['aria-disabled'], go().dataset.tip], [['1 prise créée'], 'false', undefined]);
  // A take of it begins, then ends: read again each time, without a request in between.
  stored = bobine([plan(true), plan()]);
  step = 'prise 1';
  tune();
  await settle();
  assert.deepEqual([said('proposal-status'), reads], [['Prise 2 sur 2 en cours'], 5]);
  tune();
  await settle();
  assert.equal(reads, 5);
  stored = bobine([plan(true), plan(true)]);
  step = '';
  tune();
  await settle();
  assert.deepEqual([said('proposal-status'), reads], [['2 prises créées'], 6]);
});

test('(0.6.553) the summary of a film over the field of the Bobine: the Chat, else the Bobine, else its plans',
  async () => {
  const { filmSummary } = await import('../public/studio-explain.mjs');
  // The first sentence of the words of Moodix AI in the Chat.
  const voiced = 'Un phare au crépuscule, une femme entre.\n\nJe le pose.';
  assert.equal(
    filmSummary({ said: voiced, say: 'Trois plans.', count: 3 }),
    'Un phare au crépuscule, une femme entre.',
  );
  assert.equal(
    filmSummary({ said: 'Un phare au crépuscule, puis la mer. Je le pose.', count: 3 }),
    'Un phare au crépuscule, puis la mer.',
  );
  // No words in the Chat: the first sentence of what the Bobine's Moodix AI said as it laid it.
  assert.equal(
    filmSummary({ said: '', say: 'Trois plans de 10 s, avec des coupes franches. Relisez-les.', count: 3 }),
    'Trois plans de 10 s, avec des coupes franches.',
  );
  // Nothing said at all: how many plans it holds.
  assert.equal(filmSummary({ count: 3 }), 'Un film en 3 plans.');
  assert.equal(filmSummary({ count: 1 }), 'Un film en 1 plan.');
});
