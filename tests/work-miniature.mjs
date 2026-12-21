import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { FOLDED_KEY, setupMiniature } from '../public/work-miniature.mjs';

/**
 * The window of the queue of the Studio (0.6.478, public/work-miniature.mjs): what waits, in its order, from any page,
 * folded into a pill the browser keeps. (21/12, décision 14) Once the miniature of the chat too (0.6.81): that half is
 * gone, the tab of a conversation says its work. A page of elements enough for it: their classes, their words, their
 * parent.
 */
class Element {
  constructor(tag = '', className = '', text = '') {
    const names = new Set(String(className).split(' ').filter(Boolean));
    Object.assign(this, { tag, className, textContent: text ?? '', children: [], parentNode: null, hidden: false, dataset: {}, attributes: {} });
    this.style = {
      values: {},
      setProperty(name, value) {
        this.values[name] = value;
      },
    };
    this.classList = {
      add: (...added) => added.forEach(name => names.add(name)),
      remove: (...removed) => removed.forEach(name => names.delete(name)),
      toggle: (name, on = !names.has(name)) => (on ? names.add(name) : names.delete(name), on),
      contains: name => names.has(name),
    };
  }
  append(...items) {
    for (const item of items) {
      if (item?.parentNode) item.parentNode.children = item.parentNode.children.filter(child => child !== item);
      if (item && typeof item === 'object') item.parentNode = this;
      this.children.push(item);
    }
  }
  prepend(item) {
    if (item.parentNode) item.parentNode.children = item.parentNode.children.filter(child => child !== item);
    item.parentNode = this;
    this.children.unshift(item);
  }
  replaceChildren(...items) {
    for (const child of this.children) if (child && typeof child === 'object') child.parentNode = null;
    this.children = [];
    this.append(...items);
  }
  /** (0.6.478) Every element under it of that class. */
  findAll(name) {
    return this.children
      .filter(child => child instanceof Element)
      .flatMap(child => [...(child.classList.contains(name) ? [child] : []), ...child.findAll(name)]);
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  /** The first element under it of that class. */
  find(name) {
    for (const child of this.children) {
      if (!(child instanceof Element)) continue;
      if (child.classList.contains(name)) return child;
      const found = child.find(name);
      if (found) return found;
    }
    return null;
  }
}
const node = (tag, className, text) => new Element(tag, className, text);

/** A window on a page, with what the gestures of its list asked the page. */
function miniature({ storage = null } = {}) {
  // (0.6.478) What the gestures of its list of the queue asked the page.
  const asked = [];
  const page = node('body');
  const mini = setupMiniature({
    node,
    icon: name => node('svg', 'icon-' + name),
    mark: () => node('svg', 'mark'),
    ...Object.fromEntries(
      ['onRemove', 'onResume', 'onClear', 'onTakeBack', 'onOpenQueue', 'onRecover'].map(name => [
        name,
        (...args) => asked.push([name, ...args]),
      ]),
    ),
    storage,
  });
  page.append(mini.element);
  const part = name => mini.element.find(name);
  return { mini, page, asked, part };
}
const WORK = { conversationId: 'a1111111-1111-4111-8111-111111111111', title: 'Renard dans la neige', kind: 'turn' };

/**
 * The page's side (app.js): where it puts the miniature (syncMiniature), and what it keeps of the take
 * of the Chat for the Studio of its conversation (chatTake), cut out of app.js and run on a page of
 * its own.
 */
const appSource = (await readFile(new URL('../public/app.js', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
function appPart(from, to) {
  const start = appSource.indexOf(from),
    end = appSource.indexOf(to, start + 1);
  assert.ok(start >= 0 && end > start, `slice not found: ${from} … ${to}`);
  return appSource.slice(start, end);
}
// (0.6.478) `studio`: more of the Studio (its queue); `elements`: more of the page, by their id; `page`: its document.
function shownPage({ studio = {}, elements = {}, page = { body: { dataset: {} } } } = {}) {
  const { mini, part } = miniature(),
    foot = node('div', 'settings-work'),
    settings = { open: false, querySelector: selector => (selector === '.settings-work' ? foot : null) },
    watched = [],
    // A proposal of Moodix AI waiting in the Studio of the work's conversation.
    held = { waiting: false };
  const state = {
    view: 'chat',
    conversationId: WORK.conversationId,
    miniature: mini,
    work: null,
    waitingForModel: false,
    studio: {
      proposing: () => held.waiting,
      heldFor: () => (held.waiting ? WORK.conversationId : null),
      holds: () => held.waiting,
      watch: () => watched.push(structuredClone(state.work?.take ?? null)),
      ...studio,
    },
  };
  const context = {
    state,
    $: id => (id === 'settings' ? settings : (elements[id] ?? null)),
    shownHere: id => !id || state.conversationId === id,
    // (21/12) The registry of turns (app.js, turnOf): the answer of Moodix AI in each conversation, by its id.
    turnOf: id => (id && state.turns?.get(id)) || null,
    document: page,
  };
  runInNewContext(
    appPart('function syncMiniature(', 'function newerThanInstalled(') +
      appPart('function chatTake(', '/** The name a work gives') +
      '\nthis.syncMiniature = syncMiniature;\nthis.chatTake = chatTake;',
    context,
  );
  return { mini, part, foot, settings, state, held, watched, sync: context.syncMiniature, chatTake: context.chatTake };
}

test('(21/12, décision 14) a work of a conversation, without a queue, never shows the window: its tab says it', () => {
  const { mini, settings, state, sync } = shownPage();
  state.work = { ...WORK };
  for (const [conversation, view] of [
    [WORK.conversationId, 'chat'],
    [WORK.conversationId, 'studio'],
    [WORK.conversationId, 'library'],
    ['b2222222-2222-4222-8222-222222222222', 'chat'],
    ['b2222222-2222-4222-8222-222222222222', 'studio'],
  ]) {
    state.conversationId = conversation;
    state.view = view;
    sync();
    assert.equal(mini.element.hidden, true, view + ' of ' + conversation);
  }
  settings.open = true;
  sync();
  assert.equal(mini.element.hidden, true, 'the Paramètres');
  // (21/12) The window has no take to show any more, nor a way back to a work: its list and its chevron alone.
  assert.deepEqual(
    mini.element.children.map(child => child.className),
    ['work-mini-file', 'work-mini-fold'],
  );
});

test('the page keeps the take of the Chat being made for the Studio of its conversation, not one of the Studio (0.6.96)', () => {
  const { state, watched, chatTake } = shownPage();
  const asked = { requestId: 'r1', workflowName: 'Krea 2', plan: { prompt: 'un phare' } };
  // No work: nothing to keep.
  chatTake({ type: 'start', request: asked });
  assert.deepEqual(watched, []);
  // (21/12) A creation of the page (a take made again): its work keeps it. An answer is no work of the page any more.
  state.work = { ...WORK, kind: 'again' };
  chatTake({ type: 'start', request: asked });
  assert.equal(state.work.take.request, asked);
  assert.equal(state.work.take.running, false, 'not begun: a card may wait for the user');
  chatTake({ type: 'progress', request: asked, text: 'Génération · 2/8', fraction: 0.25, preview: '/p/2', time: { ms: 3000, running: true } });
  chatTake({ type: 'progress', request: asked, text: '', fraction: null, preview: null, time: null });
  assert.deepEqual(
    [state.work.take.running, state.work.take.label, state.work.take.fraction, state.work.take.preview, state.work.take.time?.ms],
    [true, 'Génération · 2/8', 0.25, '/p/2', 3000],
    'what is not said again stays as it was (its time from its go too, 0.6.93)',
  );
  // Its picture, its card's count each second, and the progress of another card, change nothing.
  chatTake({ type: 'image', request: asked, record: { id: 'x' }, index: 0 });
  chatTake({ type: 'time', request: asked, text: '4 s' });
  chatTake({ type: 'progress', request: { requestId: 'other' }, text: 'Génération · 7/8', fraction: 0.9 });
  assert.equal(state.work.take.label, 'Génération · 2/8');
  const record = { id: 'run', outputs: [{ take: 4 }] };
  chatTake({ type: 'done', request: asked, record, failed: false, error: '' });
  // (Made in the page's realm: read field by field.)
  const ended = () => [state.work.take.running, state.work.take.ended?.type, state.work.take.ended?.record, state.work.take.ended?.message];
  assert.deepEqual(ended(), [false, 'done', record, '']);
  chatTake({ type: 'start', request: { requestId: 'r2' } });
  chatTake({ type: 'failed', request: state.work.take.request, message: 'La mémoire a manqué.' });
  assert.deepEqual(ended(), [false, 'failed', null, 'La mémoire a manqué.']);
  // The Studio heard each step (it follows the take from it).
  assert.deepEqual(
    watched.map(take => [take.running, take.label, take.ended?.type ?? null]),
    [
      [false, '', null],
      [true, 'Génération · 2/8', null],
      [true, 'Génération · 2/8', null],
      [false, 'Génération · 2/8', 'done'],
      [false, '', null],
      [false, '', 'failed'],
    ],
  );
  // A creation of the Studio (its card compact) is followed by the Studio itself: nothing kept.
  const before = state.work.take;
  chatTake({ type: 'start', compact: true, request: { requestId: 'studio' } });
  chatTake({ type: 'progress', compact: true, request: { requestId: 'studio' }, text: 'Génération · 1/8', fraction: 0.1 });
  assert.equal(state.work.take, before);
  assert.equal(watched.length, 6);
});

test('(21/12) the take of an answer is kept in the turn of its conversation (the registry of turns), not in another one', () => {
  const { state, watched, chatTake } = shownPage();
  const other = 'b2222222-2222-4222-8222-222222222222',
    here = { waitingForModel: false },
    there = { waitingForModel: false };
  state.turns = new Map([
    [WORK.conversationId, here],
    [other, there],
  ]);
  const asked = { requestId: 'r1', workflowName: 'Krea 2' };
  // Its card says its conversation (generation-ui.mjs, mount): its turn keeps it, the other turn nothing.
  chatTake({ type: 'start', request: asked, conversationId: other });
  chatTake({ type: 'progress', request: asked, conversationId: other, text: 'Génération · 3/8', fraction: 0.375 });
  assert.deepEqual([there.take?.running, there.take?.label, here.take], [true, 'Génération · 3/8', undefined]);
  // A card that says no conversation, or one where nothing answers: nothing kept.
  chatTake({ type: 'start', request: { requestId: 'r2' } });
  chatTake({ type: 'start', request: { requestId: 'r3' }, conversationId: 'c-sans-tour' });
  assert.deepEqual([here.take, there.take.request], [undefined, asked]);
  assert.equal(watched.length, 2);
});

// (0.6.478) The queue of the Studio, as studio.mjs (queueView) gives it: a part per conversation.
const row = (id, prompt, extra = {}) => ({
  id,
  kind: 'image',
  icon: 'image',
  prompt,
  what: 'Krea 2 · 16:9',
  tries: 1,
  reason: '',
  tip: `Image · Krea 2 · 16:9\n${prompt}`,
  ...extra,
});
const RESUME = {
  label: 'Reprendre · 2',
  icon: 'go',
  held: false,
  tip: 'Reprendre la file : les 2 demandes en attente, dans l’ordre',
  clear: 'Vider la file : retirer les 2 demandes en attente',
};
function queuePart(extra = {}) {
  return {
    conversation: WORK.conversationId,
    title: 'Renard dans la neige',
    groups: [
      { word: 'En attente', state: 'waiting', rows: [row('q1', 'un bateau', { tries: 3 }), row('q2', 'une île')] },
    ],
    why: '',
    card: false,
    stopped: false,
    note: '',
    held: '',
    foot: null,
    ...extra,
  };
}
/** All the words under an element, in their order. */
const textOf = element =>
  [element.textContent, ...element.children.filter(child => child instanceof Element).map(textOf)]
    .filter(Boolean)
    .join('');

test('(0.6.478) what waits in its order: a line each, its cross; drawn again only when what it says changes', () => {
  const { mini, asked, part } = miniature(),
    lines = () => mini.element.findAll('work-mini-row');
  // Nothing waits: nothing to show.
  mini.queue([]);
  mini.place('corner');
  assert.equal(mini.element.hidden, true);
  mini.queue([queuePart()]);
  mini.place('corner', { home: WORK.conversationId });
  assert.deepEqual(
    [mini.element.hidden, part('work-mini-file').hidden, mini.element.classList.contains('has-queue')],
    [false, false, true],
  );
  // Its Chat or its Studio on screen: its name is not said twice. Its title, then a line per request, the next first.
  assert.equal(part('work-mini-queue-back'), null);
  assert.equal(textOf(part('work-mini-queue-title')), 'En attente · 2');
  assert.deepEqual(
    lines().map(line => [
      line.find('work-mini-row-text').textContent,
      line.find('work-mini-row-model').textContent,
      line.find('work-mini-row-tries')?.textContent ?? '',
      line.find('work-mini-row-words').title,
      line.find('work-mini-row-words').dataset.tipSide,
      line.find('work-mini-row-del').title,
    ]),
    [
      ['un bateau', 'Krea 2 · 16:9', '× 3', 'Image · Krea 2 · 16:9\nun bateau', 'left', 'Retirer de la file'],
      ['une île', 'Krea 2 · 16:9', '', 'Image · Krea 2 · 16:9\nune île', 'left', 'Retirer de la file'],
    ],
  );
  lines()[1].find('work-mini-row-del').onclick();
  assert.deepEqual(asked, [['onRemove', 'q2', WORK.conversationId]]);
  // Put again with the same queue (the page follows each change of its own): the list is not drawn again.
  const drawnLine = lines()[0];
  mini.queue([queuePart()]);
  mini.place('corner', { home: WORK.conversationId });
  assert.equal(lines()[0], drawnLine);
  // Elsewhere: the name of its conversation above it, drawn anew.
  mini.place('corner');
  assert.equal(part('work-mini-queue-name').textContent, 'Renard dans la neige');
  assert.notEqual(lines()[0], drawnLine);
});

test('the window folds into a pill the browser keeps; in the Paramètres it is that pill, then back in its corner', () => {
  const kept = new Map(),
    storage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
  const { mini, page, part } = miniature({ storage });
  mini.queue([queuePart()]);
  mini.place('corner');
  assert.equal(mini.folded, false);
  assert.equal(part('work-mini-fold').getAttribute('aria-label'), 'Réduire la miniature');
  part('work-mini-fold').onclick();
  assert.equal(mini.element.classList.contains('is-folded'), true);
  assert.equal(kept.get(FOLDED_KEY), 'pill');
  assert.equal(part('work-mini-fold').getAttribute('aria-label'), 'Agrandir la miniature');
  assert.equal(part('work-mini-fold').getAttribute('aria-pressed'), 'true');
  // The next page opens it folded, as it was left.
  assert.equal(miniature({ storage }).mini.folded, true);
  // In the Paramètres (a window above the page; since 0.6.800 at the bottom of their left column, their foot gone
  // with « Enregistrer »), then back in the page.
  const foot = node('div', 'settings-work');
  mini.place(foot);
  assert.equal(mini.element.parentNode, foot);
  assert.equal(foot.children[0], mini.element, 'the first thing of its place');
  assert.equal(mini.element.classList.contains('is-foot'), true);
  mini.place('corner');
  assert.equal(mini.element.parentNode, page);
  assert.equal(mini.element.classList.contains('is-foot'), false);
  // Out of sight: hidden.
  mini.place(null);
  assert.equal(mini.element.hidden, true);
});

test('(0.6.200) on the page of the Bobine it comes as its pill, opened there by its chevron; the choice kept for the other pages is left as it was', () => {
  // (Check of 21/11, overload, problem 7: open in its corner, 232 × 224, it covered the end of the timeline.)
  const kept = new Map(),
    storage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
  const { mini, part } = miniature({ storage }),
    folded = () => mini.element.classList.contains('is-folded');
  mini.queue([queuePart()]);
  mini.place('corner', { pill: true });
  assert.deepEqual([folded(), part('work-mini-fold').getAttribute('aria-label')], [true, 'Agrandir la miniature']);
  // Opened there as anywhere; put again there (the page follows its queue), it stays open.
  part('work-mini-fold').onclick();
  mini.place('corner', { pill: true });
  assert.deepEqual([folded(), part('work-mini-fold').getAttribute('aria-label'), kept.get(FOLDED_KEY)], [false, 'Réduire la miniature', undefined]);
  // Another page, left open: as the user keeps it (open). Back on the Bobine: its pill again.
  mini.place('corner');
  assert.equal(folded(), false);
  mini.place('corner', { pill: true });
  assert.equal(folded(), true);
  // Opened and folded again there by its chevron: nothing kept.
  part('work-mini-fold').onclick();
  part('work-mini-fold').onclick();
  assert.deepEqual([folded(), kept.get(FOLDED_KEY)], [true, undefined]);
  // Folded by the user on another page: kept, and folded on the Bobine too.
  mini.place('corner');
  part('work-mini-fold').onclick();
  mini.place('corner', { pill: true });
  assert.deepEqual([kept.get(FOLDED_KEY), folded(), mini.folded], ['pill', true, true]);
});

test('(0.6.478) a queue paused stays, no ×: why, « Reprendre · 2 », « Vider la file »; a failure given back', () => {
  const { mini, asked, part } = miniature();
  const paused = queuePart({
    groups: [
      { word: 'En pause', state: 'paused', rows: [row('q1', 'un bateau'), row('q2', 'une île')] },
      { word: '', state: 'failed', rows: [row('q3', 'le phare', { reason: 'Mémoire vidéo insuffisante.' })] },
    ],
    why: 'Génération arrêtée.',
    stopped: true,
    foot: RESUME,
  });
  // The list alone, under the name of its conversation (a click on it opens its Studio); no × (a queue stays).
  mini.queue([paused]);
  mini.place('corner');
  assert.deepEqual([mini.element.hidden, part('work-mini-back'), part('work-mini-close')], [false, null, null]);
  assert.equal(part('work-mini-queue-name').textContent, 'Renard dans la neige');
  part('work-mini-queue-back').onclick();
  assert.equal(part('work-mini-queue-why').textContent, 'Génération arrêtée.');
  assert.equal(textOf(part('work-mini-queue-head')), 'En pause · 2');
  assert.equal(mini.element.findAll('work-mini-queue-head').length, 1);
  // The failure: in red, why in place of its model; a click gives its settings back to the Studio.
  const failed = mini.element.findAll('work-mini-row').find(line => line.classList.contains('is-failed'));
  assert.deepEqual(
    [failed.tag, failed.find('work-mini-row-why').textContent, failed.find('work-mini-row-del').title],
    ['li', 'Échec · Mémoire vidéo insuffisante.', 'Retirer cette demande'],
  );
  failed.find('work-mini-row-words').onclick();
  const go = part('work-mini-resume');
  assert.deepEqual([textOf(go), go.title, part('work-mini-clear').title], ['Reprendre · 2', RESUME.tip, RESUME.clear]);
  go.onclick();
  part('work-mini-clear').onclick();
  assert.deepEqual(asked, [
    ['onOpenQueue', WORK.conversationId],
    ['onTakeBack', 'q3', WORK.conversationId],
    ['onResume', WORK.conversationId],
    ['onClear', WORK.conversationId],
  ]);
  // Greyed (a take of the Bobine): why above it, and it does nothing. The card held: « Libérer le GPU ».
  const held = 'Attendez la fin de la prise de la Bobine.';
  mini.queue([{ ...paused, held, foot: { ...RESUME, held: true, tip: held } }]);
  mini.place('corner');
  assert.deepEqual(
    [part('work-mini-held').textContent, part('work-mini-resume').getAttribute('aria-disabled')],
    [held, 'true'],
  );
  part('work-mini-resume').onclick();
  mini.queue([{ ...paused, foot: { ...RESUME, label: 'Libérer le GPU', icon: 'chip', recover: true } }]);
  mini.place('corner');
  assert.ok(part('work-mini-resume').find('icon-chip'));
  part('work-mini-resume').onclick();
  assert.deepEqual(asked.slice(4), [['onRecover', WORK.conversationId]]);
  // In the Chat or the Studio of its conversation, its name is not said; (21/12) « Génération arrêtée. » is said in its
  // list, no take above it saying it any more.
  mini.place('corner', { home: WORK.conversationId });
  assert.deepEqual([part('work-mini-queue-back'), part('work-mini-queue-why').textContent], [null, 'Génération arrêtée.']);
  // Folded, the pill is its title alone (moodix.css).
  part('work-mini-fold').onclick();
  mini.place('corner');
  assert.deepEqual([mini.element.hidden, mini.folded, mini.element.classList.contains('is-folded')], [false, true, true]);
  // Nothing waits any more: the window goes with the queue.
  mini.queue([]);
  mini.place('corner');
  assert.equal(mini.element.hidden, true);
});

test('(0.6.478, 0.6.600) the page puts the queue as its pill in its Studio, over the input of a narrow Chat', () => {
  // (0.6.600) The settings it lay under are gone (the Studio and the Bobine are one page): its pill there, in its
  // corner.
  const form = { getBoundingClientRect: () => ({ width: 760, right: 964, top: 575 }) },
    screen = { clientWidth: 1168, clientHeight: 788 },
    told = [];
  let parts = [queuePart()];
  const { mini, part, state, sync } = shownPage({
    studio: { queueView: options => (told.push(options.inStudio), parts) },
    elements: { 'chat-form': form },
    page: { body: { dataset: {} }, documentElement: screen },
  });
  const where = () => [
    mini.element.hidden,
    ...['has-now', 'is-raised', 'is-folded'].filter(name => mini.element.classList.contains(name)),
  ];
  // Its Studio: the list alone, as its pill (and told so: « Reprendre » is its button's there).
  state.view = 'studio';
  sync();
  assert.deepEqual([where(), told.at(-1), part('work-mini-queue-back')], [[false, 'is-folded'], true, null]);
  // Its Chat at 1168 px: its pill over the input (open, it covered its end); at 1440 px, in its corner.
  state.view = 'chat';
  sync();
  assert.deepEqual([where(), told.at(-1)], [[false, 'is-raised', 'is-folded'], false]);
  assert.equal(mini.element.style.values['--work-mini-raise'], '225px');
  Object.assign(screen, { clientWidth: 1440, clientHeight: 900 });
  form.getBoundingClientRect = () => ({ width: 760, right: 1100, top: 799 });
  sync();
  assert.deepEqual(where(), [false]);
  // Elsewhere, the name of its conversation above it.
  state.view = 'library';
  sync();
  assert.deepEqual([where(), part('work-mini-queue-name').textContent], [[false], 'Renard dans la neige']);
  // Nothing waits: nothing, wherever the page is.
  parts = [];
  for (const view of ['studio', 'chat', 'library']) {
    state.view = view;
    sync();
    assert.equal(mini.element.hidden, true, view);
  }
});

// ---- (0.6.505) Petits défauts du 27/11
// In the Chat of a new conversation at 1168 × 788, the pill rose 12 px over the input, at the end of « Racontez-moi
// votre idée. »: opened by its chevron, it covered the end of that title (16 × 79 px). It rises over the welcome too;
// opened, never above the foot of the top bar, its foot in sight.
test('(0.6.505) a new conversation: its pill rises over the welcome, opened on neither title nor input', async () => {
  const form = { getBoundingClientRect: () => ({ width: 760, right: 964, top: 404.1, bottom: 536.1, height: 132 }) },
    welcome = { hidden: false, getBoundingClientRect: () => ({ top: 284.8, bottom: 404.1, height: 119.3 }) },
    screen = { clientWidth: 1168, clientHeight: 788 };
  const { mini, state, sync } = shownPage({
    studio: { queueView: () => [queuePart({ why: 'Génération arrêtée.', foot: RESUME })] },
    elements: { 'chat-form': form, welcome },
    page: { body: { dataset: {} }, documentElement: screen },
  });
  const raised = () => [
    mini.element.classList.contains('is-raised'),
    mini.folded,
    mini.element.style.values['--work-mini-raise'],
  ];
  state.view = 'chat';
  state.conversationId = 'b2222222-2222-4222-8222-222222222222';
  sync();
  // 12 px over the welcome (788 - 284,8 + 12): its foot 272 px from the top of the page, above the title.
  assert.deepEqual(raised(), [true, true, '516px']);
  // A conversation with its messages (no welcome, the input at the foot of the page): over the input, as before.
  Object.assign(welcome, { hidden: true });
  form.getBoundingClientRect = () => ({ width: 760, right: 964, top: 644, bottom: 766, height: 122 });
  sync();
  assert.deepEqual(raised(), [true, true, '156px']);
});