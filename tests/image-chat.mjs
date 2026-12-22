import { planWords, studioResult } from './fixtures/contrats.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import * as sessionCopies from '../public/session-copies.mjs';
import * as chatVideos from '../public/chat-videos.mjs';
import * as transcript from '../public/transcript.mjs';
import { noeud } from '../public/composants/noeud.mjs';
import { estUnSousAgent } from '../public/chat/sous-agents.mjs';
import { tourGarde } from '../public/chat/trace/appels.mjs';
import { traceDeReponse } from '../public/chat/trace/trace.mjs';
import { attendre, poserPage } from './fixtures/page.mjs';
const call = {
  id: 'call_1',
  type: 'function',
  function: { name: 'create_image', arguments: '{"prompt":"cat"}' },
};
const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');

/**
 * A conversation read back as the page draws it (app.js, renderTranscript), its replies made by the page itself.
 * `runs` : each take put back, with where; `failures` : each card of a creation that failed.
 */
function readBack(t, messages, options = {}, outils = {}) {
  const { $ } = poserPage(t),
    runs = [],
    failures = [],
    context = {
      ...sessionCopies,
      ...chatVideos,
      ...transcript,
      $,
      noeud,
      traceDeReponse,
      tourGarde,
      estUnSousAgent,
      outilsDeTrace: () => ({ dire() {}, ...outils }),
      node: (tag, className, text) => Object.assign(document.createElement(tag), { className: className ?? '', textContent: text ?? '' }),
      state: { conversationId: 'saved' },
      savedUser: message => ({ text: message.content, images: [], videos: [] }),
      userMessage() {},
      renderText: (element, text) => (element.textContent = text),
      lostCloud() {},
      mediaOfCall: made => made.function.name.replace('create_', ''),
      showFilm() {},
      citedTakes: { show() {} },
      generationUI: {
        restore: (container, _conversation, run) => runs.push({ container, run }),
        failure: (container, request, message) => failures.push([request, message]),
      },
    },
    piece = (from, to) => source.slice(source.indexOf(from), source.indexOf(to));
  runInNewContext(
    piece('function assistantMessage(', '/** The creations of the project of the conversation open') +
      piece('function renderTranscript(', '/**\n * (0.6.746, relecture 2, D-2)'.replaceAll('\n', source.includes('\r\n') ? '\r\n' : '\n')) +
      ';this.draw=renderTranscript;',
    context,
  );
  const views = context.draw(messages, false, options);
  return { views, runs, failures, replies: $('messages').children };
}
/** What a reply shows, in its order: its words, and the line of what it does. */
const shown = reply =>
  reply.children
    .filter(child => !child.hidden && child.textContent && (child.classList.contains('message-body') || child.classList.contains('etape')))
    .map(child => child.textContent);
/** The lines of its trace, opened. */
function lines(reply) {
  const [head, trace] = reply.children;
  if (trace.hidden) head.click();
  return trace.children.map(line => ['verbe', 'objet', 'bout'].map(part => line.querySelector('.ligne-' + part).textContent).join(' · '));
}

test('restoring repeated model call IDs associates each generation with its following result', t => {
  const messages = [
    { role: 'assistant', content: '', tool_calls: [call] },
    { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ run_id: 'first' }) },
    { role: 'assistant', content: '', tool_calls: [call] },
    { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ run_id: 'second' }) },
  ];
  assert.deepEqual(readBack(t, messages).runs.map(made => made.run), ['first', 'second']);
  assert.deepEqual(readBack(t, [messages[0], messages[2], messages[3]]).runs.map(made => made.run), ['second']);
});

test('restored generations share a response until the next real user message', t => {
  const { replies, runs } = readBack(t, [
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
  ]);
  assert.equal(replies.length, 3);
  assert.equal(runs[0].container, runs[1].container);
  assert.notEqual(runs[1].container, runs[2].container);
  assert.deepEqual(runs.map(made => made.run), ['run1', 'run2', 'run3', 'run4', 'run5']);
  assert.deepEqual(shown(replies[0]), ['Plan before generation', 'Done']);
});

// (0.6.551) Brought on screen only where it steals nothing.
test('(0.6.551) in the Chat a proposal is set in the Studio', async () => {
  const text = source.replace(/\r\n/g, '\n'),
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
  const node = (tag, className = '', textContent = '') => ({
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

const shell = (id, command) => ({ id, type: 'function', function: { name: 'shell', arguments: JSON.stringify({ command }) } });

test('(21/12) a conversation read back keeps in its trace each step its agent ran, with what it did; its words stay alone in the thread', t => {
  const { replies, failures } = readBack(t, [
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
        { genre: 'commande', ms: 0, resume: 'rm a.png', issue: 'refuse' },
        { genre: 'commande', ms: 400, resume: 'ls' },
      ],
      bilan: { ms: 9000 },
    },
    { role: 'tool', tool_call_id: 'd', content: JSON.stringify({ status: 'error', message: 'La mémoire a manqué.' }) },
  ]);
  assert.equal(replies.length, 1);
  const [reply] = replies;
  assert.deepEqual(shown(reply), ['Je cherche.', 'Encore une.', 'Fini.'], 'folded: its words');
  assert.equal(reply.querySelector('.tete-duree').textContent, '9 s');
  assert.deepEqual(lines(reply), ['Lancé · find . -name "*.png" · 3 s', 'Lancer · rm a.png · Refusé', 'Lancé · ls · < 1 s']);
  // Each opens on what it did; the one refused does not.
  const [found, refused, listed] = reply.children[1].children;
  found.querySelector('button').click();
  listed.querySelector('button').click();
  assert.deepEqual([found, listed].map(line => line.querySelector('.puits').textContent), ['$ find . -name "*.png"./a.png', '$ lsa.png']);
  assert.equal(refused.querySelector('button').disabled, true);
  // Sa création ratée : sa carte, ce qui a raté, et l'appel que « Relancer » redemandera.
  assert.deepEqual(JSON.parse(JSON.stringify(failures)), [[{ callId: 'd', mediaType: 'video' }, 'La mémoire a manqué.']]);
});

test('(21/12) read back while its turn goes on (the page reloaded), the turn goes on in that very answer', async t => {
  const { views, replies } = readBack(
      t,
      [
        { role: 'user', content: 'Où sont mes images ?' },
        { role: 'assistant', content: 'Encore.', tool_calls: [shell('b', 'npm test'), shell('c', 'ls')] },
        { role: 'tool', tool_call_id: 'b', content: 'ok 1' },
      ],
      { live: true },
      { lire: async id => ({ id, genre: 'commande', nom: 'shell', arguments: JSON.stringify({ command: 'ls' }), resultat: 'a.png' }) },
    ),
    { trace } = [...views.values()].at(-1),
    test = { genre: 'commande', ms: 900, resume: 'npm test', appel: 'b' },
    list = { genre: 'commande', ms: 0, resume: 'ls', appel: 'c' };
  trace.montrer([test], list, 900);
  assert.deepEqual(shown(replies[0]), ['Encore.', 'Lancels< 1 s'], 'what it does now, in the thread, once');
  // Its call has no result yet: it is under way, not stopped.
  assert.deepEqual(lines(replies[0]), ['Lancé · npm test · 1 s', 'Lance · ls · < 1 s']);
  assert.deepEqual(shown(replies[0]), ['Encore.'], 'its trace open: said there only');
  // Over: what it gave is read at the server, not from the conversation read on the way.
  trace.montrer([test, { ...list, ms: 400 }], null, 1300);
  await attendre();
  assert.deepEqual(lines(replies[0]), ['Lancé · npm test · 1 s', 'Lancé · ls · < 1 s']);
  assert.equal(replies[0].children[1].children[1].querySelector('.puits').textContent, '$ lsa.png');
  assert.equal(replies.length, 1);
});

test('« Relancer » a failed creation: at once, or asked in the window of confirmation when Moodix started again since; only « Modifier la proposition » opens the Studio', async () => {
  const from = source.indexOf('async function againTake('),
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
