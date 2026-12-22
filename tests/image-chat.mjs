import { planWords, studioResult } from './fixtures/contrats.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import * as sessionCopies from '../public/session-copies.mjs';
import * as chatVideos from '../public/chat-videos.mjs';
import * as transcript from '../public/transcript.mjs';
import { reflection, thoughtTime } from '../public/reflection.mjs';
import { etapesDuTour, frise, penseesDuTour } from '../public/frise.mjs';
import { bilanDuTour, cote } from '../public/bilan.mjs';
import { blocDeCommande, commandesRelues } from '../public/commandes.mjs';
import { estUnSousAgent } from '../public/sous-agents.mjs';
const call = {
  id: 'call_1',
  type: 'function',
  function: { name: 'create_image', arguments: '{"prompt":"cat"}' },
};

test('restoring repeated model call IDs associates each generation with its following result', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    restored = [];
  const element = () => ({ textContent: '', hidden: false, replaceChildren() {} }),
    context = {
      ...sessionCopies,
      ...chatVideos,
      ...transcript,
      etapesDuTour,
      penseesDuTour,
      bilanDuTour,
      blocDeCommande,
      commandesRelues,
      estUnSousAgent,
      turnActions() {},
      state: { conversationId: 'selected' },
      generationUI: { restore: (_body, _conversation, run) => restored.push(run) },
      assistantMessage: () => ({ body: element(), reasoning: element(), thoughts: element(), note: element(), steps: { finir() {} }, side: { montrer() {} } }),
      renderText() {},
      // A call without its result is told in a line of its own.
      node: () => element(),
    };
  const messages = [
    { role: 'assistant', content: '', tool_calls: [call] },
    { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ run_id: 'first' }) },
    { role: 'assistant', content: '', tool_calls: [call] },
    { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ run_id: 'second' }) },
  ];
  runInNewContext(
    source.slice(source.indexOf('function renderTranscript('), source.indexOf('async function restoreUpdate(')) +
      ';this.draw=renderTranscript;',
    context,
  );
  context.draw(messages);
  assert.deepEqual(restored, ['first', 'second']);
  restored.length = 0;
  context.draw([messages[0], messages[2], messages[3]]);
  assert.deepEqual(restored, ['second']);
});

test('restored generations share a response until the next real user message', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    roots = [],
    restored = [];
  const node = (tag = '', className = '', textContent = '') => ({
    tag,
    className,
    textContent,
    children: [],
    append(...items) {
      this.children.push(...items);
    },
    replaceChildren(...items) {
      this.children = items;
      this.textContent = '';
    },
    setAttribute() {},
  });
  const context = {
    ...sessionCopies,
    ...chatVideos,
    ...transcript,
    reflection,
    thoughtTime,
    etapesDuTour,
    penseesDuTour,
    frise,
    bilanDuTour,
    cote,
    blocDeCommande,
    commandesRelues,
    estUnSousAgent,
    scrollToBottom() {},
    turnActions() {},
    state: { conversationId: 'saved' },
    node,
    icon: () => node('svg'),
    moodixMark: () => [],
    $: () => ({ append: root => roots.push(root) }),
    savedUser: message => ({ text: message.content, images: [] }),
    userMessage() {},
    renderText(container, text) {
      container.textContent = text;
    },
    citedTakes: { show() {} },
    generationUI: { restore: (container, _, run) => restored.push({ container, run }) },
  };
  const messages = [
    { role: 'user', content: 'Two pictures' },
    ...[1, 2].flatMap(index => [
      { role: 'assistant', content: index === 1 ? 'Plan before generation' : '', tool_calls: [call] },
      { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ run_id: 'run' + index }) },
      { role: 'user', internal: true, content: 'Compressed analysis' },
    ]),
    { role: 'assistant', content: 'Done' },
    { role: 'user', content: 'Another image' },
    { role: 'assistant', content: '', tool_calls: [call] },
    { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ run_id: 'run3' }) },
    // Several images made in one call (its `series`), the last of which failed: those made come back.
    { role: 'user', content: 'Three more' },
    { role: 'assistant', content: '', tool_calls: [call] },
    {
      role: 'tool',
      tool_call_id: call.id,
      content: JSON.stringify({
        status: 'partial',
        images: [{ status: 'success', run_id: 'run4' }, { status: 'success', run_id: 'run5' }, { status: 'error' }],
      }),
    },
  ];
  const assistant = source.slice(source.indexOf('function assistantMessage('), source.indexOf('function userContent(')),
    render = source.slice(
      source.indexOf('function renderTranscript('),
      source.indexOf('async function restoreUpdate('),
    );
  runInNewContext(assistant + render + ';this.draw=renderTranscript;', context);
  context.draw(messages);
  assert.equal(roots.length, 3);
  assert.equal(restored[0].container, restored[1].container);
  assert.notEqual(restored[1].container, restored[2].container);
  assert.deepEqual(
    restored.map(item => item.run),
    ['run1', 'run2', 'run3', 'run4', 'run5'],
  );
  assert.equal(roots[0].children.find(item => item.className === 'message-body').textContent, 'Plan before generation');
});

// (0.6.551) Brought on screen only where it steals nothing.
test('(0.6.551) in the Chat a proposal is set in the Studio', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    text = source.replace(/\r\n/g, '\n'),
    helpers = text.slice(text.indexOf('const setInStudio = '), text.indexOf('async function proposeInStudio('));
  const settings = { open: false },
    document = { activeElement: null },
    state = { view: 'chat', conversationId: 'c', studio: { accepts: name => name !== 'make_film' } },
    context = {
      state,
      document,
      $: id => (id === 'settings' ? settings : null),
      shownHere: id => state.conversationId === id,
      spokenText: words => words,
    };
  const named = ['mayLead', 'setInStudio']
    .map(name => `this.${name} = ${name};`)
    .join(' ');
  runInNewContext(helpers + '\n' + named, context);
  // Every creation the Studio takes is set there, an image as a video (whatever the settings allow).
  assert.equal(context.setInStudio({ tool: 'create_image' }), true);
  assert.equal(context.setInStudio({ call: { function: { name: 'create_video' } } }), true);
  assert.equal(context.setInStudio({ tool: 'make_film' }), false);
  // From the Chat or the Studio of its conversation it comes on screen; never elsewhere.
  assert.equal(context.mayLead('c'), true);
  state.view = 'studio';
  assert.equal(context.mayLead('c'), true);
  assert.equal(context.mayLead('other'), false, 'another conversation shown');
  for (const view of ['bobine', 'archives', 'models']) {
    state.view = view;
    assert.equal(context.mayLead('c'), false, view);
  }
  state.view = 'chat';
  settings.open = true;
  assert.equal(context.mayLead('c'), false, 'the settings open');
  settings.open = false;
  // Something being typed in a field: it waits there (an empty field steals nothing).
  document.activeElement = { matches: () => true, value: 'Non, plutôt' };
  assert.equal(context.mayLead('c'), false);
  document.activeElement = { matches: () => true, value: ' ' };
  assert.equal(context.mayLead('c'), true);
  // Its result read again shows its receipt.
  assert.equal(JSON.parse(studioResult('{"status":"success","run_id":"r"}')).studio, true);
  assert.equal(studioResult('{"status":"denied"}'), '{"status":"denied"}');
  // Its words: a real plan stays; « here is the video » and nothing do not.
  const plan = 'Voici la vidéo que je propose : l’éléphant marche vers la caméra pendant cinq secondes, puis lève sa trompe, et la lumière baisse doucement sur la savane. Cela vous convient ?';
  assert.equal(planWords(plan), plan);
  for (const wrong of ['', '  ', 'Voici la vidéo de l’éléphant dansant.', 'Here is your video!', 'La vidéo est prête, regardez-la.'])
    assert.match(planWords(wrong, true), /^Voici ce que je propose : le Studio montre/);
});

test('(21/12) a picture sent says its number in the project, never its place in the message', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    node = (tag, className = '', textContent = '') => ({
      tag,
      className,
      textContent,
      children: [],
      append(...items) {
        this.children.push(...items);
      },
      setAttribute() {},
    }),
    context = { node, state: {}, $: () => node('div'), markReferences: body => body };
  const from = source.indexOf('function userMessage(');
  runInNewContext(source.slice(from, source.indexOf('/**', from)) + '\nthis.userMessage = userMessage;', context);
  const article = context.userMessage('Mélange #ref5 et #ref2.', [{ url: 'a', ref: '#ref5' }, { url: 'b', ref: '#ref2' }, { url: 'c' }]);
  assert.deepEqual(
    article.children[0].children.map(figure => figure.children.map(child => child.textContent || child.tag)),
    [['img', '#ref5'], ['img', '#ref2'], ['img']],
  );
});

test('(21/12) a conversation read back keeps the block of each command its agent ran, under the words that ran it', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    roots = [],
    echecs = [];
  const node = (tag = '', className = '', textContent = '') => ({
    tag,
    className,
    textContent,
    children: [],
    attributes: {},
    style: {},
    append(...items) {
      for (const item of items) {
        const at = this.children.indexOf(item);
        if (at >= 0) this.children.splice(at, 1);
        this.children.push(item);
        if (typeof item === 'object') item.parent = this;
      }
    },
    remove() {
      this.parent?.children.splice(this.parent.children.indexOf(this), 1);
    },
    replaceChildren(...items) {
      this.children = items;
      this.textContent = '';
    },
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    removeAttribute(name) {
      delete this.attributes[name];
    },
  });
  const context = {
    ...sessionCopies,
    ...chatVideos,
    ...transcript,
    reflection,
    thoughtTime,
    etapesDuTour,
    penseesDuTour,
    frise,
    bilanDuTour,
    cote,
    blocDeCommande,
    commandesRelues,
    estUnSousAgent,
    scrollToBottom() {},
    turnActions() {},
    state: { conversationId: 'saved' },
    node,
    icon: name => node('svg', 'i-' + name),
    moodixMark: () => [],
    $: () => ({ append: root => roots.push(root) }),
    savedUser: message => ({ text: message.content, images: [] }),
    userMessage() {},
    renderText(container, text) {
      container.textContent = text;
    },
    citedTakes: { show() {} },
    generationUI: { restore() {}, failure: (container, request, message) => (echecs.push([request, message]), {}) },
  };
  const shell = (id, command) => ({ id, type: 'function', function: { name: 'shell', arguments: JSON.stringify({ command }) } });
  const messages = [
    { role: 'user', content: 'Où sont mes images ?' },
    { role: 'assistant', content: 'Je cherche.', tool_calls: [shell('a', 'find . -name "*.png"')] },
    { role: 'tool', tool_call_id: 'a', content: './a.png' },
    { role: 'assistant', content: 'Encore une.', tool_calls: [shell('b', 'rm a.png'), shell('c', 'ls')] },
    { role: 'tool', tool_call_id: 'b', content: 'Error: the user did not allow this shell call (execute). Do not retry it unchanged.' },
    { role: 'tool', tool_call_id: 'c', content: 'a.png' },
    {
      role: 'assistant',
      content: 'Fini.',
      // (Une création ratée dans la même réponse, avec des mots : sa carte d'échec quand même.)
      tool_calls: [{ id: 'd', type: 'function', function: { name: 'create_video', arguments: '{}' } }],
      etapes: [
        { genre: 'commande', ms: 3200, resume: 'find . -name "*.png"' },
        { genre: 'commande', ms: 400, resume: 'ls' },
      ],
    },
    { role: 'tool', tool_call_id: 'd', content: JSON.stringify({ status: 'error', message: 'La mémoire a manqué.' }) },
  ];
  const assistant = source.slice(source.indexOf('function assistantMessage('), source.indexOf('function userContent(')),
    render = source.slice(source.indexOf('function renderTranscript('), source.indexOf('async function restoreUpdate('));
  runInNewContext(assistant + render + ';this.draw=renderTranscript;', context);
  context.draw(messages);
  assert.equal(roots.length, 1);
  const shown = roots[0].children.map(child =>
    child.className === 'command-block' ? `bloc ${child.children[1].textContent} ${child.children[0].children[2].textContent}` : child.className === 'message-body' ? `mots ${child.textContent}` : null,
  );
  // In order: its words, the block of the command they ran, the next words… The command refused has no block.
  assert.deepEqual(shown.filter(Boolean), ['mots Je cherche.', 'bloc find . -name "*.png" 3 s', 'mots Encore une.', 'bloc ls < 1 s', 'mots Fini.']);
  // Sa création ratée : sa carte, ce qui a raté, et l'appel que « Relancer » redemandera.
  assert.deepEqual(JSON.parse(JSON.stringify(echecs)), [[{ callId: 'd', mediaType: 'video' }, 'La mémoire a manqué.']]);
  // Read back while its turn goes on (the page reloaded): the turn goes on in that very answer, one block a command.
  roots.length = 0;
  const views = context.draw([...messages.slice(0, 2), { role: 'assistant', content: 'Encore.', tool_calls: [shell('b', 'npm test'), shell('c', 'ls')] }]),
    steps = [...views.values()].at(-1).steps,
    blocks = () =>
      roots[0].children
        .filter(child => child.className === 'command-block')
        .map(child => [child.children[0].children[1].textContent, child.children[1].textContent, 'data-current' in child.attributes]);
  const found = { genre: 'commande', ms: 3200, resume: 'find . -name "*.png"' };
  steps.montrer([found], { genre: 'commande', ms: 500, resume: 'npm test' });
  assert.equal(roots.length, 1);
  assert.deepEqual(blocks(), [['Lance', 'find . -name "*.png"', false], ['Lance', 'npm test', true]], 'the next command has not started');
  steps.montrer([found, { genre: 'commande', ms: 900, resume: 'npm test' }], { genre: 'commande', ms: 0, resume: 'ls' });
  assert.deepEqual(blocks().map(block => block[1]), ['find . -name "*.png"', 'npm test', 'ls']);
});

test('« Relancer » a failed creation: at once, or asked in the window of confirmation when Moodix started again since; only « Modifier la proposition » opens the Studio', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    from = source.indexOf('async function againTake('),
    body = source.slice(from, source.indexOf('\n}', from) + 2);
  for (const [edit, reproposed, expected] of [
    [false, false, 'at once'],
    [false, true, 'window'],
    [true, false, 'studio'],
    [true, true, 'studio'],
  ]) {
    const sent = [],
      asked = [],
      nothing = () => {},
      proposeInStudio = () => {};
    const context = {
      state: { status: {}, messages: [], conversationId: 'c1', studio: { follow: nothing, settled: nothing } },
      api: async (route, content) => {
        if (route === 'tools/again') sent.push({ ...content });
        return { json: async () => ({ call: { id: 'n' }, autoAllow: false, ...(reproposed ? { reproposed } : {}) }) };
      },
      workflowsUI: { requestTool: async (...args) => (asked.push(args.at(-1)), { content: '{}' }) },
      generationUI: { mount: () => ({ progress: nothing, image: nothing, finish: nothing, withdraw: nothing, failed: nothing }) },
      proposeInStudio,
      setInStudio: () => true,
      mayBeginBeside: () => true,
      beginWork: () => ({}),
      holderOf: () => context.state,
      archiveMessages: messages => messages,
      persistConversation: async () => {},
      generationOver: async () => {},
      AbortController,
    };
    for (const name of ['notice', 'workHeld', 'turnActions', 'updateControls', 'scrollToBottom', 'syncGenerating', 'endWork']) context[name] = nothing;
    await runInNewContext(`${body}; againTake`, context)({ callId: 'a' }, { edit, container: {} });
    assert.deepEqual(sent, [{ conversationId: 'c1', callId: 'a', ...(edit ? { edit } : {}) }]);
    const way = asked[0].approve === proposeInStudio ? 'studio' : asked[0].confirmed === true ? 'at once' : 'window';
    assert.equal(way, expected, JSON.stringify({ edit, reproposed }));
  }
});
