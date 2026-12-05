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
  filmDeclined,
  filmOf,
  filmProposed,
  filmReceipt,
  filmSent,
  filmUnplaced,
  receiptWords,
} from '../public/film-card.mjs';
import { callNote } from '../public/transcript.mjs';

// (0.6.510, maquette « du Chat à la Bobine » du 28/11) A film asked in the Chat is handed over to the Bobine: the tool
// of the chat model, the net of the application, and its receipt. (0.6.553) Laid at once in the Bobine: no card any
// more, a receipt « Film · non posé » for one that could not be.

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

test('the server offers the film with the videos, in the Chat and (0.6.710) in the Studio, and hands a clip asked too long over to the Bobine', async () => {
  const server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(server, /inChat = body\.inStudio !== true;/);
  assert.match(server, /\}, \{ wording, film: true \}\), \{ available, capable: wording === CAPABLE \}\)\),/);
  assert.match(server, /if \(made\.some\(item => item\.function\.name === 'create_video'\)\)\s+definitions\.push\(filmToolFor\(/);
  assert.match(server, /calls\[0\]\.function\.name === FILM_TOOL\) \{[\s\S]{0,400}filmRequest\(call, body\.messages\)/);
  assert.match(
    server,
    /!request\.missing &&\s+call\.function\.name === 'create_video' &&\s+request\.notes\?\.includes\(FILM_NOTE\)\s+\) \{\s+runtime\.cancel\(\{ requestId: request\.requestId \}\);\s+request = filmRequest\(call, body\.messages, \{ own: true \}\);/,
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
  // No card: nothing to cancel, nothing in its words but the request.
  assert.equal(find(card, 'proposal-cancel').length, 0);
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

test('(0.6.553) the page lays a film at once in the Bobine, without holding the turn; its receipt read again',
  async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  // In the turn: its result kept, laid at once (the Bobine on screen only when nothing is taken from the user), its
  // receipt shown, the turn over.
  assert.match(
    app,
    new RegExp(
      String.raw`if \(request\.kind === 'film'\) \{[\s\S]{0,900}` +
        String.raw`content: JSON\.stringify\(filmProposed\(request\.request\)\),` +
        String.raw`[\s\S]{0,1400}await sendFilm\(kept, talkId, ` +
        String.raw`\{ show: mayLead\(talkId\) \}\);` +
        String.raw`[\s\S]{0,120}showFilm\(view, kept, talkId\);\s+scrollToBottom\(\);\s+complete = true;\s+break;`,
    ),
  );
  // Read again: its receipt, laid or not.
  assert.match(app, /showFilm\(view, result\);/);
  assert.match(app, /Not laid: its receipt « Film · non posé »[\s\S]{0,120}filmUnplaced\(\{/);
  assert.doesNotMatch(app, /filmCard/);
  // Laid: a new bobine named after the conversation; the page goes to the Bobine unless the Bobine is at work, or
  // the user elsewhere.
  assert.match(app, /bobine = await reel\.film\(\{ request: data\.request, name: filmName\(talkId\) \}\);/);
  assert.match(app, /waits = reel\.filmWait\(\)\.kind === 'bobine',/);
  assert.match(app, /if \(!waits && show\) showBobine\(\);/);
  // Never in another project than the one a work holds the Studio in.
  assert.match(app, /if \(held && held !== project\)\s+throw new Error\('Une création est en cours dans un autre projet/);
  const css = await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8');
  for (const rule of ['.film-receipt-row {', '.film-receipt-where {']) assert.ok(css.includes(rule), rule);
  // (0.6.710) No summary over the field of the Bobine: the field is gone, the conversation says it.
  for (const gone of ['.film-card-ask {', '.film-card-value {', '.film-card-problem {', '.bobine-said {', '.bobine-said-text {'])
    assert.ok(!css.includes(gone), gone);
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

test('(0.6.710, Léo le 05/12) a film asked in the small window of the Studio is laid on the bobine open, in a block « Compris »', async () => {
  const read = name => readFile(new URL('../public/' + name, import.meta.url), 'utf8');
  const app = (await read('app.js')).replace(/\r\n/g, '\n');
  // In the turn: its result kept for the model, then laid by the passage of the field of the fil; the turn over.
  assert.match(
    app,
    /history\.push\(kept\);\n[\s\S]{0,300}if \(fromStudio && state\.view === 'studio' && state\.corner\?\.film\) \{\n\s+try \{\n\s+state\.corner\.film\(\{ view, request: request\.request, kept, talkId \}\);[\s\S]{0,160}complete = true;\n\s+break;/,
  );
  // The block: the request, « Arrêter » while it writes, no « Lancer directement »; then what was laid.
  assert.match(app, /words: request,\n\s+auto: \{ hidden: true \},\n\s+onStop: \(\) => reel\.stopArranging\(\),/);
  assert.match(app, /filmSent\(request, \{ project: state\.projectId \|\| 'inbox', id: bobine\.id, name: bobine\.name \}\)/);
  assert.match(app, /void reel\n\s+\.arrange\(request, \{/);
  // Its receipt for the page Chat once its bobine is kept (read before, a new bobine was not there yet: 404).
  assert.match(app, /if \(outcome\.bobine\) showFilm\(view, kept, talkId\);/);
  assert.match(app, /outcome\.count > 1 \? 'prises créées' : 'prise créée'/);
  assert.match(app, /block\.update\(\{ state: 'done', words: filmSummary\(\{ say: outcome\.say, count: outcome\.count \}\) \}\);/);
  assert.match(app, /state\.corner = \{\n\s+askTakes,\n\s+compris: comprisFor,\n\s+film: filmHere,/);
  // The pill says it while Moodix AI writes the takes (planche PastilleEtats).
  assert.match((await read('studio.mjs')).replace(/\r\n/g, '\n'), /arranges\n\s+\? \{ label: arranges\.loading \? 'Le modèle se charge…' : 'Écrit les prises', fraction: null \}/);
  // In the small window, its receipt gives its place to the block; the page Chat keeps the receipt.
  const css = (await read('moodix.css')).replace(/\r\n/g, '\n');
  assert.match(css, /\[data-chat='open'\] #chat-panel#chat-panel\n  \.generation-grid:has\(> \.compris\) > \.film-receipt \{\n  display: none;/);
  assert.match(css, /\n\.compris-done \{\n  display: none;\n\}/);
});
