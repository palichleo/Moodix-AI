import test from 'node:test';
import assert from 'node:assert/strict';
import { FILM_TOOL, asksForReel, filmRequest, filmToolFor, lastAsked } from '../lib/film-tool.mjs';
import { nativeFields } from '../lib/native-messages.mjs';
import { CAPABLE } from '../lib/model-wording.mjs';
import { FILM_NOTE, ToolCatalog } from '../lib/tool-catalog.mjs';
import { validateNativeWorkflow } from '../lib/native-workflows.mjs';
import {
  FILM_SAID,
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

test('the tool of a film: one argument, the request of the user; said longer than a clip of the model in use', () => {
  const clips = { name: 'LTX 2.5', longest: 10.04, others: [] },
    rails = filmToolFor({ clips }).function,
    capable = filmToolFor({ capable: true, clips }).function;
  assert.equal(rails.name, FILM_TOOL);
  assert.deepEqual([rails.parameters.required, Object.keys(rails.parameters.properties)], [['request'], ['request']]);
  // (0.6.943) Two seconds more than the model makes at once are still a clip, as the router has it (FILM_BEYOND).
  assert.match(rails.description, /^A film longer than one clip \(more than 12 seconds in all\), a scenario, or takes to lay on the Bobine .*: call this, never create_video\./);
  assert.match(capable.description, /in place of create_video.*longer than one clip \(more than 12 seconds in all\)/);
  // A model the user may name makes longer ones: said; one that makes shorter ones changes nothing here.
  const others = [{ name: 'pi H3', longest: 14.38 }, { name: 'Wan 2.2', longest: 5.06 }, { name: 'MiniMax H3', longest: 14.38 }];
  for (const words of [false, true])
    assert.match(
      filmToolFor({ capable: words, clips: { ...clips, others } }).function.description,
      /\(more than 12 seconds in all; 16 with pi H3 or MiniMax H3 when the user names it\)/,
    );
  // Without a length known: no number is invented.
  assert.doesNotMatch(filmToolFor().function.description, /seconds in all/);
  // A conversation that keeps its call is read again (lib/native-messages.mjs).
  const kept = nativeFields({ role: 'assistant', tool_calls: [call(FILM_TOOL, { request: ASKED })] });
  assert.equal(kept.tool_calls[0].function.name, 'make_film');
});

test('(0.6.945) takes of the bobine asked for in words, told from a clip, an image, a sound or a question', () => {
  const asks = text => asksForReel([{ role: 'user', content: text }]);
  for (const text of [
    'Prépare-moi quatre prises dans la bobine sur un astronaute',
    'Fais la suite de ma bobine',
    'Complète ma timeline avec deux plans de nuit',
    'Invente un scénario en cinq plans avec un renard',
    'Crée les prises d’une pub pour un parfum, sans les générer',
    'Pose trois prises vides : un phare, une tempête, le calme',
  ])
    assert.equal(asks(text), true, text);
  for (const text of [
    'Une vidéo de 8 secondes en trois plans',
    'Fais trois plans larges de la ville',
    'Fais une image pour la bobine',
    'Ajoute une musique sur la bobine',
    'Enlève la dernière prise de la bobine',
    'C’est quoi la bobine ?',
    'Écris-moi un scénario, juste le texte',
  ])
    assert.equal(asks(text), false, text);
  // Once answered (a call of the turn made), or written by the application: nothing is asked.
  assert.equal(asksForReel([{ role: 'user', content: 'Fais la suite de ma bobine' }, { role: 'assistant', content: 'Oui.' }]), false);
  assert.equal(asksForReel([{ role: 'user', internal: true, content: 'Fais la suite de ma bobine' }]), false);
  // The bobine of the user, or a new one.
  const here = text => filmRequest(call(FILM_TOOL, {}), [{ role: 'user', content: text }]).here;
  assert.deepEqual(['Fais la suite de ma bobine', 'Pose trois prises sur la timeline', 'Invente un scénario en cinq plans'].map(here), [true, true, undefined]);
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

test('the catalog says how long a clip is, and names the tool of the film to a capable model', async () => {
  const catalog = new ToolCatalog({ list: async () => [{ ...minimax(), ready: true }] }),
    tools = await catalog.definitions(undefined, { wording: CAPABLE }),
    { duration } = tools.find(tool => tool.function.name === 'create_video').function.parameters.properties;
  assert.deepEqual(tools.clips, { name: 'MiniMax H3', longest: 14.38, others: [] }, 'the clips of a new video, in seconds');
  // Not a property a request to a model would carry.
  assert.deepEqual(Object.keys(tools).includes('clips'), false);
  assert.match(duration.description, /call make_film for it, never this tool\.$/);
  // The note the net reads on a proposal (server.mjs) is the one the catalog writes.
  assert.match(FILM_NOTE, /se monte dans la Bobine/);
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
