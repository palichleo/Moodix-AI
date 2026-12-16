import test from 'node:test';
import assert from 'node:assert/strict';
import { DELETED, setupGenerationUI } from '../public/generation-ui.mjs';

class Element {
  constructor(tag = '', cls = '', text = '') {
    const classes = new Set(cls.split(' '));
    Object.assign(this, {
      tag,
      textContent: text,
      children: [],
      style: { setProperty() {}, removeProperty() {} },
      attributes: {},
      classList: {
        add: (...names) => names.forEach(name => classes.add(name)),
        remove: (...names) => names.forEach(name => classes.delete(name)),
        toggle: (name, value) => (value ? classes.add(name) : classes.delete(name)),
        contains: name => classes.has(name),
      },
    });
  }
  append(...items) {
    this.children.push(...items);
  }
  prepend(...items) {
    this.children.unshift(...items);
  }
  replaceChildren(...items) {
    this.children = items;
  }
  remove() {}
  setAttribute(key, value) {
    this.attributes[key] = value;
  }
  removeAttribute(key) {
    delete this.attributes[key];
  }
}
const texts = item => [
  item.textContent,
  ...(item.children ?? []).flatMap(child => (child instanceof Element ? texts(child) : [])),
];

test('(0.6.583) in a message of the Chat, a take whose file was deleted says so: no broken picture', async () => {
  const container = new Element(),
    requests = [];
  const ui = setupGenerationUI({
    node: (...args) => new Element(...args),
    openOutput() {},
    api: async route => {
      requests.push(route);
      return Response.json({
        id: 'run',
        conversationId: 'conversation',
        provider: 'native',
        mediaType: 'object',
        workflowName: 'TRELLIS.2',
        prompt: 'Une table',
        parameters: {},
        gone: true,
        outputs: [{ source: { filename: 'table.glb', subfolder: 'objet' }, originalUrl: '/media/generated/x' }],
      });
    },
  });
  ui.restore(container, 'conversation', 'run');
  await new Promise(setImmediate);
  assert.deepEqual(requests, ['gallery/conversation/run'], 'its file is never asked for');
  assert.ok(texts(container).includes(DELETED));
  ui.clear();
});

test('a restored Chat batch shows only the outputs still present, with their original indices', async () => {
  const container = new Element();
  const ui = setupGenerationUI({
    node: (...args) => new Element(...args),
    openOutput() {},
    api: async () => Response.json({
      id: 'run', conversationId: 'conversation', provider: 'native', workflowName: 'Batch', parameters: {},
      outputs: [
        { gone: true },
        { take: 123, originalUrl: '/media/generated/kept' },
        { removed: true },
      ],
    }),
  });
  const card = ui.restore(container, 'conversation', 'run');
  await card.load('conversation', 'run');
  assert.equal(card.finished, true);
  assert.equal(container.children.length, 1);
  assert.ok(texts(container).some(text => /123/.test(text)));
  ui.clear();
});
