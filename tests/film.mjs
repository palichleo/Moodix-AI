import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { FILM_TOOL, filmRequest, filmToolFor, lastAsked } from '../lib/film-tool.mjs';
import { nativeFields } from '../lib/native-messages.mjs';
import { CAPABLE } from '../lib/model-wording.mjs';
import { FILM_NOTE, ToolCatalog } from '../lib/tool-catalog.mjs';
import { validateNativeWorkflow } from '../lib/native-workflows.mjs';
import {
  FILM_SAID,
  filmCard,
  filmDeclined,
  filmOf,
  filmProposed,
  filmReceipt,
  filmSent,
  receiptWords,
} from '../public/film-card.mjs';
import { callNote } from '../public/transcript.mjs';

// (0.6.510, maquette « du Chat à la Bobine » du 28/11) A film asked in the Chat is handed over to the Bobine: the tool
// of the chat model, the net of the application, the card « Proposition · Film » and its receipt.

const call = (name, args) => ({ id: 'call_1', type: 'function', function: { name, arguments: JSON.stringify(args) } });
const ASKED = 'Fais un film de 30 secondes en trois plans sur un astronaute.';

test('the tool of a film: one argument, the request of the user; said longer than the longest clip here', () => {
  const rails = filmToolFor({ longest: 15.04 }).function,
    capable = filmToolFor({ capable: true, longest: 15.04 }).function;
  assert.equal(rails.name, FILM_TOOL);
  assert.deepEqual([rails.parameters.required, Object.keys(rails.parameters.properties)], [['request'], ['request']]);
  assert.match(rails.description, /^A film longer than one clip \(more than 15 seconds in all\): call this, never create_video\./);
  assert.match(capable.description, /in place of create_video.*longer than one clip \(more than 15 seconds in all\)/);
  // Without a length known: no number is invented.
  assert.doesNotMatch(filmToolFor().function.description, /seconds in all/);
  // A conversation that keeps its call is read again (lib/native-messages.mjs).
  const kept = nativeFields({ role: 'assistant', tool_calls: [call(FILM_TOOL, { request: ASKED })] });
  assert.equal(kept.tool_calls[0].function.name, 'make_film');
});

test('the request of a film: the argument of the model, else the last words of the user; never an internal message', () => {
  const messages = [
    { role: 'user', content: 'Bonjour' },
    { role: 'assistant', content: 'Bonjour !' },
    { role: 'user', content: [{ type: 'text', text: ASKED }, { type: 'image_url', image_url: { url: 'data:x' } }] },
    { role: 'user', internal: true, content: 'Référence visuelle…' },
  ];
  assert.equal(lastAsked(messages), ASKED);
  const made = filmRequest(call(FILM_TOOL, { request: '  Un film de 40 s sur la mer.  ' }), messages);
  assert.deepEqual([made.kind, made.request, made.call.id], ['film', 'Un film de 40 s sur la mer.', 'call_1']);
  // No request in the call (or one too short): the words of the user.
  assert.equal(filmRequest(call(FILM_TOOL, {}), messages).request, ASKED);
  assert.equal(filmRequest(call(FILM_TOOL, { request: 'ok' }), messages).request, ASKED);
  // The net: `create_video` asked much longer than one clip; its prompt is one shot in English, never the request.
  const net = filmRequest(call('create_video', { prompt: 'Wide shot of an astronaut.', duration: 30 }), messages, { own: true });
  assert.equal(net.request, ASKED);
  // (0.6.511) Said to the page (`own`), which says the film in place of the words the model wrote for its clip.
  assert.deepEqual([net.own, made.own], [true, undefined]);
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /if \(request\.own \|\| !spokenText\(typeof calling\.content === 'string' \? calling\.content : ''\)\.trim\(\)\) \{\s+calling\.content = FILM_SAID;/);
  // Nothing to hand over: said to the model, which can answer.
  assert.throws(() => filmRequest(call(FILM_TOOL, {}), []), { status: 400 });
  // Never longer than the field of the Bobine takes.
  assert.equal(filmRequest(call(FILM_TOOL, { request: 'a'.repeat(5000) }), []).request.length, 2000);
});

// A video model whose clips are 124 to 345 frames at 24 a second: 14,375 s at most (as tests/duration.mjs).
const minimax = () =>
  validateNativeWorkflow({
    schemaVersion: 1,
    id: 'minimax',
    enabled: true,
    pipeline: 'minimax_h3',
    mediaType: 'video',
    name: 'MiniMax H3',
    description: 'Video',
    components: Object.fromEntries(
      ['model', 'textEncoder', 'tokenizer', 'vae', 'audioVae'].map(role => [role, { policy: 'fixed', asset: role }]),
    ),
    parameters: {
      prompt: { policy: 'model', type: 'string', maxLength: 8000 },
      seed: { policy: 'random', type: 'integer' },
      width: { policy: 'fixed', value: 768 },
      height: { policy: 'fixed', value: 448 },
      steps: { policy: 'fixed', value: 8 },
      stage: { policy: 'model', type: 'string', choices: ['draft', 'final'], default: 'draft' },
      frames: { policy: 'model', type: 'integer', choices: [124, 243, 345], default: 124 },
      fps: { policy: 'fixed', value: 24 },
      audio: { policy: 'fixed', value: true },
      overlap_frames: { policy: 'fixed', value: 22 },
    },
    profiles: {
      draft: { parameters: { width: 768, height: 448, frames: 124, fps: 24, steps: 8 } },
      final: { parameters: { width: 1344, height: 768, frames: 124, fps: 24, steps: 8 } },
    },
    loras: [],
    references: [{ id: 'source', role: 'source_video', required: false, name: 'Vidéo à prolonger' }],
  });

test('the catalog says the longest clip, and names the tool of the film to a capable model in the Chat only', async () => {
  const catalog = new ToolCatalog({ list: async () => [{ ...minimax(), ready: true }] }),
    plain = await catalog.definitions(undefined, { wording: CAPABLE }),
    chat = await catalog.definitions(undefined, { wording: CAPABLE, film: true }),
    duration = list => list.find(tool => tool.function.name === 'create_video').function.parameters.properties.duration;
  assert.equal(plain.longest, 14.38, 'the longest clip of a new video, in seconds');
  assert.equal(chat.longest, plain.longest);
  // Not a property a request to a model would carry.
  assert.deepEqual(Object.keys(plain).includes('longest'), false);
  assert.match(duration(chat).description, /call make_film for it, never this tool\.$/);
  assert.match(duration(plain).description, /propose its first shot only.*Bobine page/);
  // The note the net reads on a proposal (server.mjs) is the one the catalog writes.
  assert.match(FILM_NOTE, /se monte dans la Bobine/);
});

test('the server offers the film with the videos of the Chat, and hands a clip asked too long over to the Bobine', async () => {
  const server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.match(server, /inChat = body\.inStudio !== true;/);
  assert.match(server, /if \(inChat && made\.some\(item => item\.function\.name === 'create_video'\)\)\s+definitions\.push\(filmToolFor\(/);
  assert.match(server, /calls\[0\]\.function\.name === FILM_TOOL\) \{[\s\S]{0,400}filmRequest\(call, body\.messages\)/);
  assert.match(
    server,
    /body\.inStudio !== true &&\s+call\.function\.name === 'create_video' &&\s+request\.notes\?\.includes\(FILM_NOTE\)\s+\) \{\s+runtime\.cancel\(\{ requestId: request\.requestId \}\);\s+request = filmRequest\(call, body\.messages, \{ own: true \}\);/,
  );
  assert.match(server, /\['\/film-card\.mjs', \['film-card\.mjs', 'text\/javascript; charset=utf-8'\]\]/);
});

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
const under = root => [root, ...root.children.flatMap(child => under(child))];
const find = (root, name) => under(root).filter(item => String(item.className).split(' ').includes(name));
const settle = () => new Promise(done => setImmediate(done));

test('what the conversation keeps of a film draws its card again; any other result draws none', () => {
  const proposed = filmProposed(ASKED),
    sent = filmSent(ASKED, { project: 'p1', id: 'b1', name: 'Un film d’astronaute' });
  assert.deepEqual([filmOf(JSON.stringify(proposed)).status, filmOf(JSON.stringify(sent)).bobine.id], ['film_proposed', 'b1']);
  for (const other of [undefined, '', 'pas du JSON', JSON.stringify({ status: 'denied' }), JSON.stringify({ run_id: 'x' })])
    assert.equal(filmOf(other), null);
  // What the model reads of them: nothing was made, and where the film went.
  assert.match(proposed.message, /rien n’est créé ici/);
  assert.match(sent.message, /dans la bobine « Un film d’astronaute »/);
  // « Annuler »: declined as any card (« Proposition annulée. » when the conversation is read again).
  assert.deepEqual([filmDeclined().status, filmDeclined().cancelled], ['denied', 'card']);
  // No line of a call « interrompu » beside the card or the receipt.
  const made = call(FILM_TOOL, { request: ASKED });
  for (const data of [proposed, sent])
    assert.equal(callNote(made, { role: 'tool', tool_call_id: made.id, content: JSON.stringify(data) }), '');
  assert.equal(callNote(made, null), 'Film : génération interrompue.');
  assert.match(FILM_SAID, /se monte dans la Bobine/);
});

test('the card « Proposition · Film »: the request, the new bobine, « Annuler » and « Monter dans la Bobine » (maquette 1A)', async () => {
  const host = node('div'),
    sent = [],
    cancelled = [];
  let held = { kind: '', said: '' },
    name = 'Un film d’astronaute',
    fail = null;
  const { card, tune } = filmCard({
    host,
    node,
    data: filmProposed(ASKED),
    place: () => ({ project: 'Space', name }),
    wait: () => held,
    send: async () => {
      sent.push(1);
      if (fail) throw new Error(fail);
    },
    cancel: () => cancelled.push(1),
  });
  const said = cls => find(card, cls).map(item => item.textContent),
    go = () => find(card, 'film-go')[0];
  assert.equal(host.children[0], card);
  assert.deepEqual([card.className, card.dataset.phase], ['proposal-card film-card', 'waiting']);
  assert.deepEqual([said('proposal-title'), said('proposal-status')], [['Proposition · Film'], ['En attente de votre accord']]);
  assert.deepEqual(said('film-card-ask'), [ASKED]);
  assert.deepEqual(said('film-card-value'), ['Space › Un film d’astronaute · neuve']);
  assert.deepEqual(
    [said('proposal-note')[0], said('proposal-cancel'), said('proposal-go-word'), go().attributes['aria-label'], under(card).filter(item => item.attributes.class === 'film-go-icon').length],
    ['Moodix AI y posera les plans en prises à créer. Rien ne se crée avant « Créer » dans la Bobine.', ['Annuler'], ['Monter dans la Bobine'], 'Monter dans la Bobine', 1],
  );
  // The conversation named meanwhile: its bobine will have that name.
  name = 'Astronaute sur la Lune';
  tune();
  assert.deepEqual(said('film-card-value'), ['Space › Astronaute sur la Lune · neuve']);
  // The Bobine creates a take: the film waits, the button and the note say so (maquette 5b, la file).
  held = { kind: 'bobine', said: 'La Bobine crée « Raccords » : prise 2 sur 3.' };
  tune();
  assert.deepEqual(
    [said('proposal-go-word'), said('proposal-note')[0]],
    [['Monter après la création'], 'La Bobine crée « Raccords » : prise 2 sur 3. La bobine neuve s’ouvrira à la fin, et Moodix AI y posera les plans.'],
  );
  held = { kind: 'outside', said: 'Une création est en cours.' };
  tune();
  assert.match(said('proposal-note')[0], /^Une création est en cours\. La bobine neuve s’ouvre tout de suite ; Moodix AI y posera/);
  held = { kind: '', said: '' };
  tune();
  // The click: sent once, the buttons held meanwhile; what could not be done is said in the card, which stays.
  fail = 'Une création est en cours dans un autre projet : montez ce film après elle.';
  const clicked = go().onclick();
  assert.deepEqual([go().disabled, find(card, 'proposal-cancel')[0].disabled], [true, true]);
  go().onclick();
  await clicked;
  assert.deepEqual([sent.length, go().disabled], [1, false]);
  const problem = find(card, 'film-card-problem')[0];
  assert.deepEqual([problem.hidden, problem.textContent, problem.attributes.role], [false, fail, 'alert']);
  fail = null;
  await go().onclick();
  assert.deepEqual([sent.length, problem.hidden], [2, true]);
  find(card, 'proposal-cancel')[0].onclick();
  assert.equal(cancelled.length, 1);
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
    projectName: id => (id === 'p1' ? 'Space' : 'Sans projet'),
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

test('the page shows the card of a film without holding the turn, and draws it again from the conversation', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  // In the turn: its result kept, its card shown, the turn over.
  assert.match(
    app,
    /if \(request\.kind === 'film'\) \{[\s\S]{0,900}content: JSON\.stringify\(filmProposed\(request\.request\)\),[\s\S]{0,120}showFilm\(view, kept, talkId\);\s+scrollToBottom\(\);\s+complete = true;\s+break;/,
  );
  // Read again: the same card, or its receipt.
  assert.match(app, /showFilm\(view, result\);/);
  // Sent: a new bobine named after the conversation; the page goes to the Bobine unless the Bobine is at work.
  assert.match(app, /bobine = await reel\.film\(\{ request: data\.request, name: filmName\(talkId\) \}\);/);
  assert.match(app, /waits = reel\.filmWait\(\)\.kind === 'bobine',/);
  assert.match(app, /if \(!waits\) showBobine\(\);/);
  // Never in another project than the one a work holds the Studio in.
  assert.match(app, /if \(held && held !== project\)\s+throw new Error\('Une création est en cours dans un autre projet/);
  const css = await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8');
  for (const rule of ['.film-card-ask {', '.film-card-value {', '.film-receipt-row {', '.film-receipt-where {'])
    assert.ok(css.includes(rule), rule);
});
