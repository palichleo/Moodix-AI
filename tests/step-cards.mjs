import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// Where the cards of a turn go when it has several steps (17/11: Moodix read a reference, then
// wrote what it proposed and proposed the video; the card stood above the text that proposed it).
const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');

class El {
  constructor(tag, className = '', text = '') {
    Object.assign(this, { tag, className, textContent: text, children: [], parent: null, attributes: {}, classes: new Set() });
  }
  append(...items) {
    for (const item of items) {
      item.remove();
      item.parent = this;
      this.children.push(item);
    }
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this);
    this.parent = null;
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
  get classList() {
    return { add: name => this.classes.add(name) };
  }
  get all() {
    return this.children.flatMap(child => [child, ...child.all]);
  }
  // The one selector the page asks for here.
  querySelectorAll(selector) {
    assert.equal(selector, '.generation-grid[data-takes]');
    return this.all.filter(item => item.className === 'generation-grid' && 'data-takes' in item.attributes);
  }
}

function page() {
  const messages = new El('div'),
    node = (tag, className, text) => new El(tag, className, text),
    reflection = () => ({ element: node('div', 'reasoning'), label: node('span', 'reasoning-label'), content: node('div') }),
    // The frise of the turn (frise.mjs): one line under the signature, for all its steps.
    frise = () => ({ element: node('div', 'turn-steps'), carte: node('div', 'turn-card'), pli: node('button', 'turn-fold'), liste: node('ol', 'turn-list') }),
    // The end of the line of « MOODIX » (bilan.mjs): the speeds of the model, then the time of the turn.
    cote = () => ({ element: node('span', 'turn-side') });
  const made = new Function(
    'node',
    'reflection',
    'frise',
    'cote',
    'icon',
    'moodixMark',
    'scrollToBottom',
    '$',
    source.slice(source.indexOf('function assistantMessage('), source.indexOf('function userContent(')) +
      '\nreturn { assistantMessage };',
  )(node, reflection, frise, cote, () => node('svg'), () => [], () => {}, () => messages);
  return { ...made, messages, node };
}
const names = article => article.children.map(child => child.className);

test('the cards of a turn with one step are under its words', () => {
  const { assistantMessage, messages } = page(),
    view = assistantMessage();
  // (21/12) Nothing under the line of « MOODIX » but the list of the steps; the card of the step under way at the end.
  assert.deepEqual(names(view.article), ['message-header', 'turn-list', 'message-body', 'message-note', 'generation-grid', 'turn-card']);
  // The line of « MOODIX »: the frise after it, then its end; no label of the reflection any more.
  assert.deepEqual(names(view.article.children[0]), ['message-avatar', 'message-name', 'turn-fold', 'turn-side']);
  assert.equal(messages.children[0], view.article);
});

test('a later step that proposes has its card under its own words', () => {
  const { assistantMessage, node } = page(),
    first = assistantMessage(),
    second = assistantMessage(first);
  // Nothing was made by the first step (it read a reference): its grid goes under the second's words.
  assert.equal(second.generations, first.generations);
  assert.equal(second.article, first.article);
  assert.deepEqual(names(first.article), [
    'message-header',
    'turn-list',
    'message-body',
    'message-note',
    'message-body',
    'message-note',
    'generation-grid',
    'turn-card',
  ]);
  // The second step makes an image; the third writes about it and proposes a video: a grid of its
  // own under its words, the image staying where it is.
  second.generations.append(node('div', 'generation-card'));
  const third = assistantMessage(second);
  assert.notEqual(third.generations, second.generations);
  const order = first.article.children;
  assert.equal(order.at(-2), third.generations);
  assert.equal(order.at(-1).className, 'turn-card', 'the card of the step under way stays at the bottom');
  assert.equal(order.indexOf(second.generations), 6);
  assert.equal(order.filter(child => child.className === 'generation-grid').length, 2);
  assert.ok(order.indexOf(third.body) > order.indexOf(second.generations), 'the words that follow a card are under it');
});

