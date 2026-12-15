import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { readSSE } from '../public/stream.mjs';
import * as sessionCopies from '../public/session-copies.mjs';
import * as chatVideos from '../public/chat-videos.mjs';
import * as transcript from '../public/transcript.mjs';
import { reflection, thoughtTime } from '../public/reflection.mjs';
import { UNRELEASED, madeHeld } from '../public/generation-ui.mjs';
const png = 'data:image/png;base64,iVBORw0KGgo=';
const call = {
  id: 'call_1',
  type: 'function',
  function: { name: 'create_image', arguments: '{"prompt":"cat"}' },
};
async function exchange({
  vision = true,
  ready = true,
  images = [png],
  failed = false,
  denied = false,
  hasRecord = true,
  readOutputAfterGeneration = false,
  readOutputAgain = false,
  readResourceDuringReview = false,
  // (0.6.112) Two takes asked to be looked at in one call, after the generation.
  readTakes = false,
  readTakesAgain = false,
  // (0.6.944) The conversation of a take asked to be looked at, when it is another of the project.
  elsewhere = '',
  sheetFails = false,
  mediaType = 'image',
  finalText = 'Result explained',
  finalReason = 'stop',
  generationCalls = 1,
  reviewVideos = false,
  reviewImages = false,
  // A video not talked over yet: the proposal comes with what Moodix is to say of it.
  brief = false,
  // The turn is the agent's of the Studio.
  inStudio = false,
  // (0.6.551) Asked in the Chat, with a Studio to set it in.
  chatStudio = false,
  // What the take says went wrong, when something did (`failed`).
  error = 'Model restart failed',
  // Written by the model with its call.
  callText = '',
} = {}) {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const element = (tag = '', className = '', textContent = '') => ({
    tag,
    className,
    value: '',
    disabled: false,
    hidden: false,
    textContent,
    children: [],
    classList: { add() {} },
    append(...items) {
      this.children.push(...items);
    },
    replaceChildren(...items) {
      this.children = items;
    },
    setAttribute() {},
    remove() {},
    focus() {},
  });
  const nodes = new Map(),
    $ = id => {
      if (!nodes.has(id)) nodes.set(id, element());
      return nodes.get(id);
    };
  $('prompt').value = 'Generate a cat';
  const status = { state: ready ? 'ready' : 'error', busy: false };
  const state = {
    config: { enginePath: 'engine', modelPath: 'model', projectorPath: vision ? 'projector' : '' },
    messages: [],
    images: [],
    videos: [],
    status: { state: 'ready', busy: false },
    thinking: true,
    generation: { maxIterations: Math.max(5, generationCalls), reviewVideos, reviewImages },
    ...(inStudio || chatStudio
      ? {
          view: inStudio ? 'studio' : 'chat',
          studio: { accepts: () => true, propose: async () => 'once', follow() {}, settled() {} },
        }
      : {}),
  };
  const requests = [],
    toolOptions = [],
    // Each proposal put to the user, as it was then.
    proposals = [],
    reviews = [],
    sheets = [],
    readings = [],
    views = [],
    generationContainers = [];
  const context = {
    ...sessionCopies,
    ...chatVideos,
    ...transcript,
    reflection,
    thoughtTime,
    madeHeld,
    turnActions() {},
    views,
    generationUI: {
      mount: container => {
        generationContainers.push(container);
        return { progress() {}, image() {}, finish() {}, fail() {} };
      },
    },
    assetsUI: { flush: async () => true },
    // The picture of several takes (contact-sheet.mjs): drawn by the browser, said here.
    contactSheet: async items => {
      sheets.push(items);
      if (sheetFails) throw new Error('No canvas here');
      return 'data:image/jpeg;base64,U0hFRVQ=';
    },
    // The takes a reply names, under it (cited-takes.mjs).
    citedTakes: { show() {}, forget() {} },
    state,
    $,
    AbortController,
    performance,
    crypto: { randomUUID: () => 'a1111111-1111-4111-8111-111111111111' },
    readSSE,
    node: element,
    icon: () => element('svg'),
    // The mark of Moodix AI beside its name, and its moving while the model thinks.
    moodixMark: () => [],
    markThinking() {},
    // The line of a message sent while the model loads (51).
    modelLoading: () => ({ show() {}, stop() {}, fail() {} }),
    thoughtFor() {},
    userMessage: () => element(),
    contextMeter: { pause() {}, observe() {}, schedule() {} },
    renderAttachments() {},
    resizePrompt() {},
    notice() {},
    scrollToBottom() {},
    renderText() {},
    updateControls() {},
    openSettings() {},
    persistConversation: async () => true,
    // The end of the generation of the server before the last save (0.6.84): none here.
    generationOver: async () => {},
    waitForModel: async () => {},
    historyWrite: Promise.resolve(),
    refreshStatus: async () => {},
    setConversationTitle() {},
    nameConversation() {},
    workflowsUI: {
      requestTool: async (...args) => ({
        ...(toolOptions.push(args[4]) && proposals.push({ ...args[0] }) && {}),
        content: JSON.stringify({ status: denied ? 'denied' : failed ? 'generated' : 'success' }),
        images,
        failed,
        denied,
        error: failed ? error : '',
        // (0.6.943) As the server keeps it: the record of an image has no `mediaType` (lib/tool-runtime.mjs). Said here to be
        // one, the look at an image passed its tests from the 0.5.22 on, and no image was ever looked at.
        ...(denied || !hasRecord
          ? {}
          : { record: { id: 'run', conversationId: state.conversationId, ...(mediaType !== 'image' ? { mediaType } : {}), outputs: [{ take: 12 }] } }),
      }),
      saveReview: async (...args) => reviews.push(args),
    },
    api: async (route, body) => {
      if (route === 'status') return Response.json(status);
      if (route === 'gallery/read')
        return readings.push(body.conversationId) && Response.json({
          metadata: {
            status: images.length ? 'loaded' : 'unavailable',
            run_id: body.runId,
            output_index: body.outputIndex,
            media_type: mediaType,
            ...(readTakes ? { workflow: 'Photo', prompt: 'Prompt of ' + body.runId, note: 'Compressed output copy.' } : {}),
          },
          images,
        });
      if (route === 'resources/read')
        return Response.json({
          id: 'library',
          name: 'Reference',
          description: 'Visual reference',
          mime: 'image/png',
          width: 1,
          height: 1,
          frames: [{ url: png, time: null }],
        });
      assert.equal(route, 'chat');
      requests.push(body);
      const events =
        requests.length <= generationCalls
          ? [
              { choices: [{ delta: { ...(callText ? { content: callText } : {}) }, finish_reason: 'tool_calls' }] },
              {
                local_tool_request: {
                  call: { ...call, id: requests.length === 1 ? call.id : 'call_' + requests.length },
                  workflowName: 'Photo',
                  // (As the server says it: nothing for an image.)
                  ...(mediaType !== 'image' ? { mediaType } : {}),
                  ...(brief
                    ? { requestId: 'r1', approvalToken: 't1', mediaType: 'video', autoAllow: true, brief: true, cardBrief: 'WORDS OVER THE CARD', studioBrief: 'WORDS BEFORE THE STUDIO' }
                    : {}),
                },
              },
            ]
          : readOutputAfterGeneration &&
              requests.length > generationCalls &&
              requests.length <= generationCalls + (readOutputAgain ? 2 : 1)
            ? [
                { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
                {
                  local_tool_request: {
                    kind: 'output',
                    runId: 'run',
                    outputIndex: 0,
                    ...(elsewhere ? { conversationId: elsewhere } : {}),
                    workflowName: 'Photo',
                    call: {
                      id: 'read_output',
                      type: 'function',
                      function: { name: 'local_read_output', arguments: '{"run_id":"run"}' },
                    },
                  },
                },
              ]
            : readTakes && requests.length > generationCalls && requests.length <= generationCalls + (readTakesAgain ? 2 : 1)
              ? [
                  { choices: [{ delta: { content: 'Je regarde ces prises.' }, finish_reason: 'tool_calls' }] },
                  {
                    local_tool_request: {
                      kind: 'outputs',
                      takes: [
                        { take: 47, runId: 'run', outputIndex: 0 },
                        { take: 49, runId: 'other', outputIndex: 1, ...(elsewhere ? { conversationId: elsewhere } : {}) },
                      ],
                      workflowName: 'PRISE 47, PRISE 49',
                      call: {
                        id: 'read_takes_' + requests.length,
                        type: 'function',
                        function: { name: 'local_read_output', arguments: '{"takes":[47,49]}' },
                      },
                    },
                  },
                ]
            : readResourceDuringReview && requests.length === generationCalls + (readOutputAfterGeneration ? 2 : 1)
              ? [
                  { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
                  {
                    local_tool_request: {
                      kind: 'resource',
                      resourceId: 'library',
                      workflowName: 'Reference',
                      call: {
                        id: 'read_reference',
                        type: 'function',
                        function: { name: 'local_read_resource', arguments: '{"resource_id":"library"}' },
                      },
                    },
                  },
                ]
              : [{ choices: [{ delta: { content: finalText }, finish_reason: finalReason }] }];
      return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]\n\n');
    },
  };
  const fn = source.slice(
    source.indexOf('async function sendMessage('),
    source.indexOf('\nalignConversation();') + '\nalignConversation();'.length,
  );
  const helpers = source.slice(source.indexOf('function userContent('), source.indexOf('async function sendMessage('));
  const assistant = source.slice(source.indexOf('function assistantMessage('), source.indexOf('function userContent('));
  const sees = source.indexOf('const seesImages = () =>');
  runInNewContext(
    source.slice(sees, source.indexOf('/**', sees)) +
      assistant +
      '\nconst createAssistantMessage=assistantMessage;assistantMessage=parent=>{const view=createAssistantMessage(parent);views.push(view);return view;};\n' +
      helpers +
      fn +
      '\nthis.sendMessage=sendMessage;',
    context,
  );
  await context.sendMessage({ preventDefault() {} });
  return { state, requests, toolOptions, proposals, reviews, sheets, readings, views, generationContainers, messages: $('messages') };
}

test('without vision, generated outputs are explained without marking them visually reviewed', async () => {
  const result = await exchange({ vision: false });
  assert.equal(result.reviews.length, 0);
  assert.equal(result.requests.length, 2);
});
test('missing image copies do not trigger an automatic review or an injected analysis request', async () => {
  const result = await exchange({ images: [], failed: true });
  assert.equal(result.requests[1].messages.at(-1).role, 'tool');
  assert.equal(
    result.requests[1].messages.some(message => message.internal),
    false,
  );
  assert.equal(result.reviews.length, 0);
});
test('(0.6.464) a take made, the card alone held after it: no line of the engine under the message', async () => {
  // (The note of the last message is the time the answer took.)
  const notes = result => result.views.map(view => view.note.textContent).filter(text => text && !/^[\d,.]+ s$/.test(text));
  // (A distant chat model: nothing to load again, the turn goes on.) What else failed is still said.
  assert.deepEqual(notes(await exchange({ images: [], failed: true })), ['Model restart failed']);
  const held = await exchange({ images: [], failed: true, error: `${UNRELEASED} : GPU cleanup incomplete: 0.008 GiB still allocated` });
  assert.deepEqual(notes(held), []);
  assert.equal(held.requests[1].messages.at(-1).role, 'tool', 'the model is told as before');
});
test('a failed reload keeps the produced tool result and does not request a completion from a stopped engine', async () => {
  const result = await exchange({ ready: false, failed: true });
  assert.equal(result.requests.length, 1);
  assert.ok(result.state.messages.some(m => m.role === 'tool' && m.content.includes('generated')));
  // Nothing in red under the take it made (0.6.99: « Model restart failed » was the note of the turn,
  // and « Régénérer » under it made the take again): the turn ends, and one line says when Moodix answers.
  const last = result.views.at(-1);
  assert.doesNotMatch(last.note.textContent, /restart failed/);
  assert.deepEqual(
    last.body.children.map(child => child.textContent),
    ['Moodix répondra à votre prochain message.'],
  );
});
test('image generation finishes without automatic pixels or review, while denial retains native protocol', async () => {
  const result = await exchange();
  assert.equal(result.reviews.length, 0);
  assert.equal(result.requests[1].messages.at(-1).role, 'tool');
  assert.doesNotMatch(JSON.stringify(result.requests), /base64/);
  const denied = await exchange({ denied: true, images: [] });
  // A refusal ends the turn: the model is not asked to comment on it.
  assert.equal(denied.requests.length, 1);
  assert.equal(denied.reviews.length, 0);
  assert.ok(
    denied.state.messages.some(m => m.role === 'tool' && m.tool_call_id === call.id && m.content.includes('denied')),
  );
});

test('a failed generation without output checks engine readiness before continuing the chat', async () => {
  const result = await exchange({ ready: false, failed: true, images: [], hasRecord: false });
  assert.equal(result.requests.length, 1);
  // The take says what failed (etats-maquette.md, 52 and 54): not the same words again under the message.
  assert.equal(result.views.at(-1).note.textContent, '');
});

test('an optional output read supplies temporary pixels and can be followed by a reference comparison', async () => {
  const result = await exchange({ readOutputAfterGeneration: true, readResourceDuringReview: true });
  assert.equal(result.requests.length, 4);
  assert.equal(result.reviews.length, 1);
  assert.equal(result.reviews[0][1], 'Result explained');
  assert.equal(result.reviews[0][2], 'reviewed');
  assert.doesNotMatch(JSON.stringify(result.requests[1]), /base64/);
  assert.ok(
    result.requests[2].messages.some(
      message => message.outputId === 'run/0' && message.content.some(part => part.type === 'image_url'),
    ),
  );
  assert.doesNotMatch(JSON.stringify(result.state.messages), /base64|outputId/);
});

test('an output already read in the turn is not read again: the model answers from what it has', async () => {
  const result = await exchange({ readOutputAfterGeneration: true, readOutputAgain: true });
  assert.equal(result.requests.length, 4);
  const last = result.requests[3];
  assert.equal(last.messages.filter(message => message.outputId === 'run/0').length, 1);
  assert.match(last.messages.at(-1).content, /already_loaded/);
  assert.equal(last.resources, false, 'no further read is offered');
  assert.equal(result.reviews.length, 1);
});

test('an output inspection with no copy cannot mark the output visually reviewed', async () => {
  const result = await exchange({ readOutputAfterGeneration: true, images: [] });
  assert.equal(result.requests.length, 3);
  assert.equal(result.reviews.length, 0);
  assert.doesNotMatch(JSON.stringify(result.requests), /base64/);
});

test('a video is analysed after its generation only when the user chose it in the settings', async () => {
  const result = await exchange({ mediaType: 'video', reviewVideos: true });
  assert.equal(result.requests.length, 3);
  assert.equal(result.reviews.length, 1);
  assert.match(JSON.stringify(result.requests[2]), /base64/);
  assert.equal(result.toolOptions[0].review, true);
});

test('(0.6.943) looked at once nothing more is asked of it, with no tool left: an image no longer leads to another', async () => {
  for (const options of [{ reviewImages: true }, { mediaType: 'video', reviewVideos: true }]) {
    const { requests, state, views, reviews } = await exchange(options),
      [, next, look] = requests;
    // First as without the setting: what else the request asks, its tools at hand, nothing shown, its words withheld.
    assert.deepEqual([next.tools, next.thinking, /base64/.test(JSON.stringify(next))], [true, false, false]);
    assert.equal(next.messages.at(-1).role, 'tool');
    // Then its copy, and not a tool: what it writes is shown, once.
    assert.deepEqual([look.tools, look.resources, requests.length], [false, false, 3]);
    const { content, internal } = look.messages.at(-1);
    assert.deepEqual([internal, content.length, content[1].image_url.url], [true, 2, png]);
    assert.match(content[0].text, /^Voici les copies réduites de ce que tu viens de créer \(PRISE 12\)\. /);
    assert.match(content[0].text, /Tu ne peux rien créer dans cette réponse : une correction utile, propose-la, il décidera\.$/);
    assert.equal(/planche d’images/.test(content[0].text), options.mediaType === 'video');
    // (« Si une correction est utile et possible […], adapte ton prompt » made another one, looked at in its turn.)
    assert.doesNotMatch(JSON.stringify(look.messages), /adapte ton prompt|Les images jointes/);
    assert.equal(state.messages.filter(message => message.content === 'Result explained').length, 1);
    assert.deepEqual(Array.from(reviews, ([record, words, status]) => [record.id, words, status]), [['run', 'Result explained', 'reviewed']]);
    assert.notEqual(views.at(-1).silent, true);
  }
});

test('(0.6.943) several creations of one message are looked at together, at its end', async () => {
  const { requests, reviews } = await exchange({ reviewImages: true, generationCalls: 2 });
  assert.equal(requests.length, 4, 'two creations, nothing more to make, the look');
  for (const before of requests.slice(0, 3)) assert.doesNotMatch(JSON.stringify(before), /base64/);
  assert.equal(requests[3].messages.at(-1).content.filter(part => part.type === 'image_url').length, 2);
  assert.equal(reviews.length, 2, 'what it says of them is kept with each');
  // More of them than a local model holds: the last four.
  const many = await exchange({ reviewImages: true, generationCalls: 6 });
  assert.equal(many.requests.at(-1).messages.at(-1).content.filter(part => part.type === 'image_url').length, 4);
});

test('(0.6.943) nothing to say of what it was shown, or a call written in its place: the creation ends the turn', async () => {
  for (const finalText of ['', '<tool_call>\n<function=create_image>\n<parameter=prompt>\nA cat\n</parameter>\n</function>\n</tool_call>']) {
    const { requests, state, views, reviews } = await exchange({ reviewImages: true, finalText });
    assert.deepEqual([requests.length, reviews.length, views.at(-1).silent], [3, 0, true]);
    assert.notEqual(state.messages.at(-1).role, 'assistant');
    assert.doesNotMatch(JSON.stringify(views.map(view => view.body.children)), /Aucune réponse|Renvoyez votre demande/);
  }
});

test('(0.6.943) a chat model that sees no image: said in a line by the application, nothing asked of it', async () => {
  const blind = await exchange({ vision: false, reviewImages: true });
  assert.equal(blind.requests.length, 2);
  const said = 'Pas regardée : ce modèle de chat ne voit pas les images.';
  assert.ok(blind.views.some(view => view.note.textContent === said));
  // In the Studio the chat model is not even brought back for it.
  const studio = await exchange({ inStudio: true, vision: false, reviewImages: true });
  assert.deepEqual([studio.requests.length, studio.toolOptions[0].studio, studio.views.at(-1).note.textContent], [1, true, said]);
  const seeing = await exchange({ inStudio: true, reviewImages: true });
  assert.deepEqual([seeing.requests.length, seeing.toolOptions[0].studio], [3, false]);
  const plain = await exchange({ vision: false });
  assert.ok(!plain.views.some(view => /Pas regardée/.test(view.note.textContent)));
});

test('an image is analysed after its generation only when the user chose it in the settings', async () => {
  const result = await exchange({ reviewImages: true });
  assert.equal(result.toolOptions[0].reviewImages, true);
  assert.equal(result.reviews.length, 1);
  assert.match(JSON.stringify(result.requests[2]), /base64/);
  // The choice for videos says nothing of images, and the other way round.
  const video = await exchange({ mediaType: 'video', reviewImages: true });
  assert.equal(video.toolOptions[0].review, false);
  assert.equal(video.reviews.length, 0);
  assert.doesNotMatch(JSON.stringify(video.requests), /base64/);
});

test('by default a video ends the turn like an image: no frames sent, no thinking, no text', async () => {
  const result = await exchange({ mediaType: 'video' });
  assert.equal(result.toolOptions[0].review, false);
  assert.equal(result.requests.length, 2);
  assert.equal(result.requests[1].thinking, false);
  assert.equal(result.requests[1].messages.at(-1).role, 'tool');
  assert.doesNotMatch(JSON.stringify(result.requests), /base64/);
  assert.equal(result.reviews.length, 0);
  assert.ok(!result.state.messages.some(message => message.content === 'Result explained'));
  // The model can still look at it when asked: the read tool hands it the frames.
  const read = await exchange({ mediaType: 'video', readOutputAfterGeneration: true });
  assert.equal(read.reviews.length, 1);
  assert.match(JSON.stringify(read.requests[2]), /base64/);
});

test('a tool call written as text once tools are withdrawn is never shown or stored', async () => {
  const leak =
    '<tool_call>\n<function=create_video>\n<parameter=prompt>\nA boat\n</parameter>\n</function>\n</tool_call>';
  const only = await exchange({ failed: true, images: [], finalText: leak });
  assert.equal(only.requests[1].tools, false);
  assert.doesNotMatch(JSON.stringify(only.state.messages.at(-1)), /tool_call|function=/);
  assert.match(only.state.messages.at(-1).content, /Renvoyez votre demande/);
  const after = await exchange({ failed: true, images: [], finalText: 'La génération a échoué. ' + leak });
  assert.equal(after.state.messages.at(-1).content, 'La génération a échoué.');
});

test('blank or token-truncated model responses never mark an image as reviewed', async () => {
  for (const options of [{ finalText: '' }, { finalText: 'Partial analysis', finalReason: 'length' }]) {
    const result = await exchange({ ...options, readOutputAfterGeneration: true });
    assert.equal(result.reviews.length, 0);
    assert.equal(result.requests.length, 3);
  }
});

test('restoring repeated model call IDs associates each generation with its following result', async () => {
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    restored = [];
  const element = () => ({ textContent: '', hidden: false, replaceChildren() {} }),
    context = {
      ...sessionCopies,
      ...chatVideos,
      ...transcript,
      turnActions() {},
      state: { conversationId: 'selected' },
      generationUI: { restore: (_body, _conversation, run) => restored.push(run) },
      assistantMessage: () => ({ body: element(), reasoning: element(), thoughts: element(), note: element() }),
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

test('six sequential generations share one Atelier response and one image grid', async () => {
  const result = await exchange({ generationCalls: 6 });
  assert.equal(result.generationContainers.length, 6);
  assert.equal(new Set(result.generationContainers).size, 1);
  assert.equal(result.messages.children.length, 1);
  assert.equal(new Set(result.views.map(view => view.article)).size, 1);
  assert.equal(result.state.messages.filter(message => message.role === 'tool').length, 6);
  // Each request after an unseen image only decides whether to chain: no thinking, and its text is withheld.
  assert.equal(result.requests.length, 7);
  assert.ok(result.requests.slice(1).every(request => request.thinking === false));
  assert.equal(result.requests[0].thinking, true);
  assert.equal(result.state.messages.at(-1).role, 'tool');
  assert.ok(!result.state.messages.some(message => message.content === 'Result explained'));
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

// (0.6.551) Then set in the Studio, where it waits.
test('in the Chat a video not talked over yet comes with the words of Moodix: one call, one result', async () => {
  const plan = 'L’éléphant lève sa trompe au coucher du soleil, cinq secondes. Cela vous convient ?';
  const result = await exchange({ mediaType: 'video', brief: true, chatStudio: true, finalText: plan });
  // 1: the call. 2: its words, without tools nor thinking, after the note for them. 3: after the take (asked in the
  // Chat, the model comes back).
  assert.equal(result.requests.length, 3);
  const [, wording, after] = result.requests;
  assert.equal(wording.tools, false);
  assert.equal(wording.thinking, false);
  // (0.6.551) The note of the Studio: no card under its words any more.
  const studioNote = { status: 'waiting_for_user', message: 'WORDS BEFORE THE STUDIO' };
  assert.deepEqual(JSON.parse(wording.messages.at(-1).content), studioNote);
  // The proposal was then put to the user in the Studio, once, and waits there.
  assert.equal(result.toolOptions.length, 1);
  assert.equal(typeof result.toolOptions[0].approve, 'function');
  assert.equal(result.proposals[0].autoAllow, false);
  // What the model is sent afterwards, and what is kept: its words on the call they are about, then
  // the one result of that call; the note for the words is gone.
  for (const messages of [after.messages, result.state.messages]) {
    const calling = messages.find(message => message.tool_calls);
    assert.equal(calling.content, plan);
    assert.equal(calling.planned, true);
    const results = messages.filter(message => message.role === 'tool' && message.tool_call_id === call.id);
    assert.equal(results.length, 1);
    assert.match(results[0].content, /success/);
    assert.doesNotMatch(JSON.stringify(messages), /waiting_for_user|WORDS BEFORE THE STUDIO/);
  }
  // Its words are on the page, above the grid where its receipt comes: written in the first block.
  assert.equal(result.views.length >= 1, true);

  // The model answers « here is the video » (it did): never shown nor kept as such.
  const lied = await exchange({
    mediaType: 'video',
    brief: true,
    chatStudio: true,
    finalText: 'Voici la vidéo de l’éléphant dansant.',
  });
  const said = lied.state.messages.find(message => message.tool_calls).content;
  assert.match(said, /^Voici ce que je propose : le Studio montre/);
  assert.doesNotMatch(said, /éléphant dansant/);
  // What it wrote with its call stays before its words.
  const led = await exchange({
    mediaType: 'video',
    brief: true,
    chatStudio: true,
    callText: 'Je confirme : qu’il danse.',
    finalText: plan,
  });
  assert.equal(led.state.messages.find(message => message.tool_calls).content, 'Je confirme : qu’il danse.\n\n' + plan);
  // Without a Studio to set it in (none read yet), the note of before and the window of the go.
  const alone = await exchange({ mediaType: 'video', brief: true, finalText: plan });
  assert.deepEqual(JSON.parse(alone.requests[1].messages.at(-1).content), {
    status: 'waiting_for_user',
    message: 'WORDS OVER THE CARD',
  });
  assert.equal(alone.toolOptions[0].approve, undefined);
  // A video already talked over (no note with the proposal): set at once, as before.
  const agreed = await exchange({ mediaType: 'video', chatStudio: true });
  assert.equal(agreed.requests.length, 2);
  assert.equal(agreed.state.messages.find(message => message.tool_calls).planned, undefined);
});

test('in the Studio a video not seen yet comes with the words of Moodix too, then is set there and waits: one call, one result', async () => {
  const plan = 'L’éléphant lève sa trompe au coucher du soleil, cinq secondes. Cela vous convient ?';
  const result = await exchange({ mediaType: 'video', brief: true, inStudio: true, finalText: plan });
  // 1: the call. 2: its words, without tools nor thinking, after the note of the Studio (not the
  // long plan of before, nor the note of a card). No request after the take: made from the Studio,
  // the chat model stays away.
  assert.equal(result.requests.length, 2);
  const wording = result.requests[1];
  assert.equal(wording.tools, false);
  assert.equal(wording.thinking, false);
  assert.deepEqual(JSON.parse(wording.messages.at(-1).content), { status: 'waiting_for_user', message: 'WORDS BEFORE THE STUDIO' });
  // The proposal is then put to the user in the Studio, once, and the pointer is not to start it:
  // the server allowed it (the settings), the page takes that back for a proposal with its words.
  assert.equal(result.toolOptions.length, 1);
  assert.equal(typeof result.toolOptions[0].approve, 'function');
  assert.equal(result.toolOptions[0].studio, true);
  assert.equal(result.proposals[0].autoAllow, false);
  // What is kept: its words on the call they are about, then the one result of that call.
  const calling = result.state.messages.find(message => message.tool_calls);
  assert.equal(calling.content, plan);
  assert.equal(calling.planned, true);
  const results = result.state.messages.filter(message => message.role === 'tool' && message.tool_call_id === call.id);
  assert.equal(results.length, 1);
  assert.match(results[0].content, /success/);
  assert.doesNotMatch(JSON.stringify(result.state.messages), /waiting_for_user|WORDS BEFORE THE STUDIO/);
  // « Here is the video », or nothing: its own words, which name the Studio and no card.
  const lied = await exchange({ mediaType: 'video', brief: true, inStudio: true, finalText: 'Voici la vidéo de l’éléphant dansant.' });
  assert.match(lied.state.messages.find(message => message.tool_calls).content, /^Voici ce que je propose : le Studio montre la durée/);
  // The same proposal come back after the user's answer (no note with it): set at once, and started
  // by the pointer if the settings allow it, as the server says.
  const again = await exchange({ mediaType: 'video', inStudio: true });
  assert.equal(again.requests.length, 1);
  assert.equal(again.state.messages.find(message => message.tool_calls).planned, undefined);
  // An image is never held back by this.
  const image = await exchange({ inStudio: true });
  assert.equal(image.requests.length, 1);
  assert.equal(image.proposals[0].autoAllow, undefined);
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
  const named = ['mayLead', 'planWords', 'setInStudio', 'studioResult']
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
  assert.equal(JSON.parse(context.studioResult('{"status":"success","run_id":"r"}')).studio, true);
  assert.equal(context.studioResult('{"status":"denied"}'), '{"status":"denied"}');
  // Its words: a real plan stays; « here is the video » and nothing do not.
  const plan = 'Voici la vidéo que je propose : l’éléphant marche vers la caméra pendant cinq secondes, puis lève sa trompe, et la lumière baisse doucement sur la savane. Cela vous convient ?';
  assert.equal(context.planWords(plan), plan);
  for (const wrong of ['', '  ', 'Voici la vidéo de l’éléphant dansant.', 'Here is your video!', 'La vidéo est prête, regardez-la.'])
    assert.match(context.planWords(wrong, true), /^Voici ce que je propose : le Studio montre/);
});

test('(0.6.944) a take of another conversation is read where it is, and its analysis kept there', async () => {
  const one = await exchange({ readOutputAfterGeneration: true, elsewhere: 'there' });
  assert.deepEqual(one.readings, ['there']);
  assert.deepEqual({ ...one.reviews.at(-1)[0] }, { id: 'run', conversationId: 'there' });
  const several = await exchange({ readTakes: true, elsewhere: 'there' });
  assert.deepEqual(several.readings, [several.state.conversationId, 'there']);
  // One of this conversation, as before.
  const own = await exchange({ readOutputAfterGeneration: true });
  assert.deepEqual([own.readings, own.reviews.at(-1)[0].conversationId], [[own.state.conversationId], own.state.conversationId]);
});

test('several takes looked at in one call come back as what each is and one picture of them all (0.6.112)', async () => {
  const result = await exchange({ readTakes: true });
  assert.equal(result.requests.length, 3, 'one request for the two takes, where each took its own');
  // One sheet, each take under its number.
  assert.deepEqual(JSON.parse(JSON.stringify(result.sheets)), [
    [
      { label: 'PRISE 47', url: 'data:image/png;base64,iVBORw0KGgo=' },
      { label: 'PRISE 49', url: 'data:image/png;base64,iVBORw0KGgo=' },
    ],
  ]);
  const messages = result.requests[2].messages,
    answer = JSON.parse(messages.find(message => message.tool_call_id === 'read_takes_2').content),
    shown = messages.find(message => message.outputId === 'takes/47,49');
  assert.equal(answer.status, 'loaded');
  assert.deepEqual(answer.takes, [
    { take: 47, media_type: 'image', workflow: 'Photo', prompt: 'Prompt of run' },
    { take: 49, media_type: 'image', workflow: 'Photo', prompt: 'Prompt of other' },
  ]);
  assert.match(answer.note, /One picture follows/);
  // (Made in the sandbox: another realm, its arrays are not ours.)
  assert.deepEqual(
    Array.from(shown.content, part => part.type),
    ['text', 'image_url'],
    'one picture, whatever the number of takes',
  );
  assert.equal(shown.content[1].image_url.url, 'data:image/jpeg;base64,U0hFRVQ=');
  assert.match(shown.content[0].text, /Planche des prises 47, 49/);
  // Nothing of it is kept in the conversation, and the answer is not the review of one take.
  assert.doesNotMatch(JSON.stringify(result.state.messages), /base64|outputId/);
  assert.equal(result.reviews.length, 0);
  // Each image looked at after its creation (a setting): it looked at takes of its own, its answer is what it has to
  // say of them, and no analysis of the image just made is kept from it.
  const reviewed = await exchange({ readTakes: true, reviewImages: true });
  assert.deepEqual([reviewed.requests.length, reviewed.reviews.length], [3, 0]);
  // Asked again in the same turn: the model answers from what it has.
  const again = await exchange({ readTakes: true, readTakesAgain: true });
  assert.equal(again.requests.length, 4);
  assert.equal(again.sheets.length, 1);
  assert.match(again.requests[3].messages.at(-1).content, /already_loaded/);
  assert.equal(again.requests[3].resources, false, 'no further read is offered');
  // No sheet could be drawn: their pictures follow one by one.
  const plain = await exchange({ readTakes: true, sheetFails: true });
  assert.deepEqual(
    Array.from(plain.requests[2].messages.find(message => message.outputId === 'takes/47,49').content, part => part.type),
    ['text', 'image_url', 'image_url'],
  );
  // No copy of any: said, and nothing shown.
  const none = await exchange({ readTakes: true, images: [] });
  assert.equal(JSON.parse(none.requests[2].messages.find(message => message.tool_call_id === 'read_takes_2').content).status, 'unavailable');
  assert.equal(none.sheets.length, 0);
  assert.ok(!none.requests[2].messages.some(message => message.outputId));
});
