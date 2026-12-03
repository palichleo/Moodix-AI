import test from 'node:test';
import assert from 'node:assert/strict';
import { mono, setupMontage } from '../public/montage.mjs';
import { KINDS } from '../public/library.mjs';
import { preparationBytes } from '../lib/python-environment.mjs';

// (0.6.148) La Bobine (ex-Montage, the fourth mode of the Studio from 0.6.137 to 0.6.146): a page of its
// own, three fixed columns (« Prises », the preview, « À créer ») over a timeline of four tracks, a small
// bar above what is chosen, the fil at the top (maquette « La Bobine », captures 70 à 92).
class Fake {
  constructor(tag, className = '', text = '') {
    Object.assign(this, { tagName: tag.toUpperCase(), className, own: text, children: [], dataset: {}, attributes: {}, hidden: false, paused: true, currentTime: 0 });
    this.style = { setProperty: (name, value) => (this.style[name] = value) };
  }
  append(...items) {
    for (const item of items)
      if (item) {
        this.children.push(item);
        // (0.6.154) Taken out of the page as the page does it: from where it is.
        if (item instanceof Fake) item.parent = this;
      }
  }
  replaceChildren(...items) {
    this.children = [];
    this.append(...items);
  }
  replaceChild(next, old) {
    const at = this.children.indexOf(old);
    assert.notEqual(at, -1, 'only a child is replaced');
    this.children[at] = next;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  set textContent(value) {
    this.own = value;
    this.children = [];
  }
  get textContent() {
    return this.own + this.children.map(child => child.textContent).join('');
  }
  getBoundingClientRect() {
    return { left: 0, width: WIDTH };
  }
  contains(other) {
    return under(this).includes(other);
  }
  querySelectorAll(tag) {
    return under(this).slice(1).filter(item => item.tagName === tag);
  }
  focus() {
    shown.activeElement = this;
  }
  remove() {
    this.removed = true;
    if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this);
  }
  pause() {
    this.paused = true;
  }
  play() {
    this.paused = false;
    return Promise.resolve();
  }
  // (0.6.169) Its classes as the page changes them (a take carried, the Flux on the preview).
  get classList() {
    const names = () => String(this.className).split(' ').filter(Boolean);
    return {
      add: (...more) => (this.className = [...new Set([...names(), ...more])].join(' ')),
      remove: (...less) => (this.className = names().filter(name => !less.includes(name)).join(' ')),
      contains: name => names().includes(name),
    };
  }
}
// The document of the page: what has the keys. How wide a lane of the timeline is, in pixels.
const shown = { activeElement: null };
let WIDTH = 1000;
/** Where a time is on a timeline of `whole` seconds, as the page says it (`percent` of montage.mjs). */
const pc = (seconds, whole) => (100 * seconds) / whole + '%';
const under = root => [root, ...root.children.flatMap(child => under(child))];
const find = (root, name) => under(root).filter(item => String(item.className).split(' ').includes(name));
const settle = () => new Promise(done => setImmediate(done));
const C = '11111111-1111-4111-8111-111111111111',
  id = n => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
const take = (n, mediaType, more = {}) => ({
  id: id(n),
  conversationId: C,
  mediaType,
  workflowName: 'Wan 2.2',
  prompt: 'Prise ' + n,
  parameters: {},
  outputs: [{ take: n, originalUrl: `/media/${n}`, ...(mediaType === 'audio' ? {} : { thumbUrl: `/thumb/${n}` }) }],
  ...more,
});
// (0.6.517) A sound brought from the computer, as the server says it (server.mjs importedView).
const dropped = (n, name, seconds) => ({
  file: id(n) + '.wav',
  name,
  seconds,
  originalUrl: `/media/montage-sounds/inbox/${id(n)}.wav?key=k`,
  filmUrl: `/media/montage-waves/inbox/${id(n)}.wav?key=k`,
});
const INTENTION = 'Prise d’une bobine, demandée dans la Bobine.',
  FILM = { width: 1344, height: 768 };
// (0.6.519) `of(verb, id)`: the workflow of the Studio the Bobine is given (its `name`, its `limits`), set by a test.
const WORKFLOWS = { of: null };
// (0.6.181) Where the take made goes, said with what is asked: the bobine, its take to create (the
// `at`-th), and from which second of its file it is shown (a suite holds the video it goes on from).
const placeOf = (f, at, from = 0) => ({ id: f.ui.state().montage.id, plan: f.ui.state().montage.plans[at].id, from });

function setup({ stored = [], fail = {}, extra = [], busyWith = null, followed = null, create = null, estimate = null, write = null, thumbnail = () => {}, width = 1000, modelFor = null, longestFor = null, videoModels = null, enrich = null, downloads = null, arrange = null, dragImage = null, win = null, canvas = false, base = true, light = null, paint = null, takeFilm = null, relist = null, dictation = null, imports = null, importedSounds = [] } = {}) {
  WIDTH = width;
  const calls = [],
    queue = [],
    // (0.6.456) Every element the page made, in or out of the page (the small picture the light is read from).
    created = [],
    // (0.6.456) `paint`: a canvas whose every pixel is that colour [r, g, b], as the light of the room reads it.
    painted = () => ({
      drawImage() {},
      getImageData: (x, y, width, height) => ({ data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, at) => (at % 4 === 3 ? 255 : paint[at % 4])) }),
    }),
    kept = new Map(stored.map(montage => [montage.id, montage])),
    // (0.6.210) `base: false`: a project with the takes of `extra` alone (none of its own images).
    runs = [
      ...(base
        ? [
            take(1, 'video', { parameters: { frames: 80, fps: 16 } }),
            take(2, 'video', { parameters: { frames: 48, fps: 16 } }),
            take(3, 'image'),
            take(4, 'audio', { workflowName: 'Musique (ACE-Step 1.5 XL)', parameters: { seconds: 30 } }),
          ]
        : []),
      ...extra,
    ];
  let project = 'inbox',
    made = 100,
    clock = 0,
    refreshed = 0,
    halted = 0;
  const api = async (route, body, options) => {
    const sent = options ? { options: structuredClone(options) } : {};
    calls.push({ route, body: body && structuredClone(body), ...sent });
    if (fail[route]) throw new Error(fail[route]);
    // (0.6.517) A file of the computer dropped on the track « Audio », as the server answers it
    // (lib/montage-sounds.mjs); the sounds of the project brought so, as it lists them.
    if (route === 'montages/import-sound')
      return { json: async () => (imports ? imports(body) : dropped(700, body.name, 24.5)) };
    if (route === 'montage-sounds/' + project) return { json: async () => ({ sounds: importedSounds }) };
    // (0.6.155) The downloads of the server (lib/model-downloads.mjs), as the test says them.
    if (downloads && /^downloads(\/|$)/.test(route)) {
      const answer = downloads(route, body);
      return { json: async () => answer };
    }
    if (route === 'montages/' + project) {
      // (0.6.352) One whose file cannot be read is listed as such, as the server says it.
      const said = ({ id, name, unreadable }) => ({
        id,
        name,
        updatedAt: '2026-11-20T03:00:00.000Z',
        ...(unreadable && { unreadable }),
      });
      return { json: async () => ({ montages: [...kept.values()].map(said) }) };
    }
    if (route === 'montages/save') {
      const saved = { ...body.montage, createdAt: '2026-11-20T03:00:00.000Z', updatedAt: '2026-11-20T03:00:01.000Z' };
      kept.set(saved.id, saved);
      return { json: async () => saved };
    }
    if (route === 'montages/export') return { json: async () => ({ id: id(500), outputs: [{ take: 18 }] }) };
    // (0.6.154) « Un fichier par prise »: the takes made, in their folder of BOBINES.
    if (route === 'montages/export-takes') {
      const made = kept.get(body.id).plans.filter(plan => plan.source);
      return { json: async () => ({ folder: 'bobines/' + kept.get(body.id).name, files: made.map((_, at) => String(at + 1).padStart(2, '0') + '.mp4') }) };
    }
    if (route === 'montages/remove') {
      kept.delete(body.id);
      return { json: async () => ({ removed: body.id }) };
    }
    const found = kept.get(route.split('/').pop());
    if (found) return { json: async () => found };
    throw new Error('Cette bobine n’existe plus.');
  };
  const notices = [],
    heard = new Map(),
    // (0.6.169) `win`: what a page has besides (its images of the screen, what the Flux draws with).
    page = { document: shown, addEventListener: (type, listener) => heard.set(type, listener), removeEventListener: type => heard.delete(type), ...win };
  shown.activeElement = null;
  const ui = setupMontage({
    page,
    ...(create ? { create } : {}),
    ...(busyWith ? { busyWith } : {}),
    ...(followed ? { followed } : {}),
    ...(estimate ? { estimate } : {}),
    ...(write ? { write } : {}),
    ...(modelFor ? { modelFor } : {}),
    ...(longestFor ? { longestFor } : {}),
    ...(videoModels ? { videoModels } : {}),
    ...(enrich ? { enrich } : {}),
    ...(arrange ? { arrange } : {}),
    ...(dragImage ? { dragImage } : {}),
    ...(light ? { light } : {}),
    // (0.6.459) What reads the film of a take: none by default (the takes of the tests have no address of a film).
    ...(takeFilm ? { takeFilm } : {}),
    // (0.6.464) What reads the models that make videos again (the tools of the Studio).
    ...(relist ? { relist } : {}),
    // (0.6.514) The dictation of its field (public/dictation.mjs), as the test makes it.
    ...(dictation ? { dictation } : {}),
    // (0.6.553) « ‹ Chat » of the summary of a film of the Chat.
    ...(arguments[0]?.openConversation ? { openConversation: arguments[0].openConversation } : {}),
    // (0.6.519) The workflows of the Studio, their names and their sizes, when a test gives them (WORKFLOWS).
    ...(WORKFLOWS.of ? { workflowOf: WORKFLOWS.of } : {}),
    halt: () => void halted++,
    api,
    // (`canvas`: a canvas that draws, for the Flux.)
    node: (tag, className, text) => {
      const made = Object.assign(new Fake(tag, className, text), tag === 'canvas' && paint ? { getContext: painted } : canvas && tag === 'canvas' ? { getContext: () => null } : {});
      created.push(made);
      return made;
    },
    icon: name => new Fake('svg', 'icon-' + name),
    notice: text => notices.push(text),
    project: () => project,
    runs: () => runs,
    refresh: async () => void refreshed++,
    ensureConversation: async () => C,
    showTake: record => calls.push({ route: 'open', body: record.id }),
    newId: () => id(made++),
    thumbnail,
    timers: { set: work => queue.push(work), clear: at => (queue[at - 1] = null) },
    now: () => clock,
  });
  const f = {
    ui,
    calls,
    runs,
    notices,
    kept,
    made: () => created,
    saves: () => calls.filter(call => call.route === 'montages/save'),
    // (0.6.160) Another project chosen on the page.
    move: name => void (project = name),
    refreshed: () => refreshed,
    halted: () => halted,
    // The lanes of the takes and of the track « Audio » (0.6.516: its two rows while sounds cover one another, two
    // tracks before), in their order; the one of the photos, above them.
    lanes: () => find(f.root, 'montage-lane').filter(lane => !String(lane.className).includes('montage-photos')),
    photos: () => find(f.root, 'montage-photos')[0],
    track: name => find(f.root, 'montage-track').find(track => track.dataset.track === name),
    // The pointer once pressed on the timeline: moved to `clientX`, let go; how many listeners are left.
    pointer: {
      move: clientX => heard.get('pointermove')?.({ clientX }),
      up: () => heard.get('pointerup')?.({}),
      held: () => ['pointermove', 'pointerup', 'pointercancel'].filter(type => heard.has(type)).length,
    },
    press: (target, clientX) => target.onpointerdown({ clientX, button: 0, stopPropagation() {} }),
    // (0.6.149) A press in the void of the takes, beside what they hold.
    pressVoid: clientX => f.lanes()[0].onpointerdown({ clientX, button: 0, target: f.lanes()[0], stopPropagation() {} }),
    focused: () => shown.activeElement,
    // (0.6.153) A key heard by the page itself, wherever the focus is.
    // (0.6.154) With what is pressed with it (Ctrl, Maj) and where the focus is.
    pageKey: (key, more = {}) => heard.get('keydown')?.({ key, target: { tagName: 'DIV' }, preventDefault() {}, ...more }),
    // (0.6.154) Whether the page hears something else (a menu open waits for a click beside it).
    heard: type => heard.has(type),
    // (0.6.210) A press somewhere on the page, as a menu open hears it.
    pagePress: target => heard.get('pointerdown')?.({ target }),
    /** Runs what waits (a save a moment after a change, the next tick of the film) and lets it finish. */
    async later({ ms = 0 } = {}) {
      clock += ms;
      for (const work of queue.splice(0)) await work?.();
      await settle();
    },
    /** (0.6.173) Time goes by, nothing else: a slide going on. */
    tick: ms => void (clock += ms),
    root: null,
    get: name => find(f.root, name),
    said: name => find(f.root, name).map(item => item.textContent),
    plans: () => find(f.root, 'montage-piece').filter(piece => !piece.className.includes('is-sound')),
    // What each take of the timeline says: its name (or its state), its length.
    names: () => f.plans().map(piece => piece.children[0].textContent),
    lengths: () => f.plans().map(piece => find(piece, 'montage-piece-length')[0].textContent),
    slider: label => find(f.root, 'montage-range').find(input => input.attributes['aria-label'] === label),
    // A button by its words, or by the words of its icon (« Remplir » for « Remplir : plein cadre… »).
    button: label =>
      under(f.root).find(item => {
        const tip = item.attributes?.['aria-label'] ?? '';
        return item.tagName === 'BUTTON' && (tip === label || tip.startsWith(label + ' :') || item.textContent === label);
      }),
    // The small bar of what is chosen: the words of its controls.
    pop: () => f.get('montage-pop')[0],
    popLabels: () => under(f.pop()).slice(1).map(item => item.attributes['aria-label']).filter(Boolean),
    // « À créer »: each line, [its instants, its model or state, what it is, why it cannot be created].
    // (0.6.210) What it is: the name of the row of its pieces (written in the line before).
    // (0.6.461) Its state beside its instants, its model at the right: the state when there is one.
    lines: () =>
      f.get('bobine-line').map(line => [
        find(line, 'bobine-line-when')[0].textContent,
        find(line, 'bobine-line-state')[0]?.textContent || find(line, 'bobine-line-right')[0].textContent,
        find(line, 'bobine-line-middle')[0].attributes['aria-label'],
        find(line, 'bobine-line-reason').map(reason => reason.textContent).join(''),
      ]),
    // (0.6.210) The pieces of each line: the word of each, then « + ».
    pieces: () =>
      f.get('bobine-line').map(line => [
        ...find(line, 'bobine-piece').map(piece => find(piece, 'bobine-piece-word')[0].textContent),
        ...find(line, 'bobine-piece-add').map(() => '+'),
      ]),
    // (0.6.462, Bobine Pro, B05) The places of each line drawn empty, in dashes: their words.
    holes: () =>
      f.get('bobine-line').map(line =>
        find(line, 'bobine-piece')
          .filter(piece => String(piece.className).split(' ').includes('is-empty'))
          .map(piece => find(piece, 'bobine-piece-word')[0].textContent),
      ),
    piece: (at, word) => find(f.get('bobine-line')[at], 'bobine-piece').find(piece => find(piece, 'bobine-piece-word')[0].textContent === word),
    adder: at => find(f.get('bobine-line')[at], 'bobine-piece-add')[0],
    // The list open on a piece or on « + »: each choice [its name, what is said of it, why it is greyed], '—' for a rule.
    menu: () => f.get('bobine-piece-menu')[0],
    choices: () =>
      (f.menu()?.children ?? []).map(item =>
        String(item.className).includes('glass-menu-rule')
          ? '—'
          : [find(item, 'bobine-piece-choice')[0]?.textContent, find(item, 'glass-menu-note')[0]?.textContent ?? '', item.dataset.tip ?? ''],
      ),
    choose: name => f.menu().children.find(item => find(item, 'bobine-piece-choice')[0]?.textContent === name).onclick(),
    write: (at, words) => Object.assign(f.get('bobine-line-words')[at], { value: words }).oninput(),
    go: () => f.said('bobine-go-label')[0],
    goMain: () => f.get('bobine-go-main')[0],
    pick: value => Object.assign(f.get('montage-pick')[0], { value }).onchange(),
  };
  f.open = async () => {
    f.root = ui.desk();
    await settle();
    await settle();
    // (Drawn again once its bobines are read: the same root.)
    return f;
  };
  return f;
}

test('the instants of the page are said in mono: seconds and hundredths, then minutes (0.6.148)', () => {
  assert.deepEqual([0, 5, 6.04, 5.0417, 59.999, 62.5, 125].map(mono), ['00.00', '05.00', '06.04', '05.04', '1:00.00', '1:02.50', '2:05.00']);
});

test('a new bobine shows the takes of the project, its three tracks and « À créer »; nothing is kept yet (0.6.137, 0.6.148, 0.6.516)', async () => {
  const f = await setup().open();
  // Its fil at the top of the page when the page gives none.
  assert.deepEqual([f.root.className, f.root.children[0].className], ['studio-desk bobine-desk', 'bobine-fil']);
  assert.deepEqual(f.root.children.slice(1).map(part => part.className), [
    'studio-block is-settings montage-takes',
    'studio-block is-preview montage-screen',
    'studio-block is-settings bobine-create',
    'studio-block is-output montage-timeline',
  ]);
  assert.deepEqual(f.said('montage-take-number'), ['Prise 1', 'Prise 2', 'Prise 3', 'Prise 4']);
  // (0.6.458, Bobine Pro, B01) An image says what it is by its sign, not by « Image » on black.
  assert.deepEqual(f.said('montage-take-length'), ['05.00 s', '03.00 s', '', '30.00 s']);
  assert.deepEqual(f.get('montage-take-length')[2].children.map(child => child.className), ['icon-image']);
  // (0.6.198) The track of the images says « Images », as the Bobine says « image de début » (« Photos » before).
  // (0.6.516) One track « Audio » (« Piste audio 1 » and « 2 » before): the desk says one row, the timeline is lower.
  assert.deepEqual([f.said('montage-track-name'), f.root.dataset.audio], [['Images', 'Prises', 'Audio'], '1']);
  // The preview of an empty bobine: its frame and the Éclipse, no words.
  const [blank] = f.get('montage-blank');
  assert.deepEqual([blank.hidden, blank.children.map(child => child.className), blank.textContent], [false, ['icon-eclipse'], '']);
  // The format under the preview, said with its size. (0.6.463) Its size apart, that a narrow row leaves out.
  // (0.6.519) Its face the format alone, its size in its line; the resolution in a list of its own beside it.
  const [format] = f.get('montage-format'),
    [resolution] = f.get('montage-resolution');
  const chosen = format.children.find(option => option.selected);
  assert.deepEqual({ ...chosen.dataset }, { face: '16:9', note: '1344 × 768' });
  assert.deepEqual(
    resolution.children.map(option => [option.value, option.dataset.note, Boolean(option.selected)]),
    [
      ['480p', '768 × 448', false],
      ['720p', '1344 × 768', true],
      ['1080p', '1920 × 1088', false],
    ],
  );
  // The fil: the bobine, what it can do (no « Supprimer » for one not kept), « Exporter ».
  assert.deepEqual(f.get('montage-pick')[0].children.map(option => [option.textContent, option.value, Boolean(option.selected)]), [
    ['Sans titre', f.ui.state().montage.id, true],
    ['+ Nouvelle bobine', 'new', false],
    ['Renommer la bobine', 'rename', false],
  ]);
  const [go] = f.get('montage-export');
  assert.deepEqual([go.disabled, go.textContent, go.title, go.children[0].className], [true, 'Exporter', 'Posez au moins une prise pour exporter', 'icon-download']);
  assert.equal(f.get('montage-play')[0].disabled, true);
  // « À créer », always there: nothing in it, its button says « Créer » and waits.
  assert.deepEqual([f.said('bobine-create-title'), f.get('bobine-line').length, f.go(), f.goMain().disabled], [['À créer'], 0, 'Créer', true]);
  assert.deepEqual(f.calls.map(call => call.route), ['montages/inbox']);
  // A kind alone: the others leave the grid, the count stays that of the project.
  f.get('montage-filter')[3].onclick();
  assert.deepEqual([f.said('montage-take-number'), f.said('montage-count')], [['Prise 4'], ['4']]);
  // (0.6.194) « Images » second, as in the Archives.
  f.get('montage-filter')[1].onclick();
  assert.deepEqual(f.said('montage-take-number'), ['Prise 3']);
});

test('takes laid by a double click or Enter go on their tracks, kept a moment later, once (0.6.137, 0.6.148)', async () => {
  const f = await setup().open();
  f.get('montage-take')[0].ondblclick();
  f.get('montage-take')[2].onkeydown({ key: 'Enter' });
  f.get('montage-take')[3].ondblclick();
  f.get('montage-take')[1].onkeydown({ key: 'Tab' });
  assert.deepEqual([f.names(), f.lengths()], [['Prise 1', 'Prise 3'], ['05.00 s', '03.00 s']]);
  // The music on « Audio » (0.6.516; « Piste audio 1 » before), at 60 % (its small bar says it). (0.6.459, Bobine Pro,
  // B01) « PRISE 4 », its wave, its length; its text in its title.
  const sounds = find(f.root, 'is-sound');
  assert.deepEqual(sounds.map(piece => [piece.children.map(part => part.textContent), piece.title]), [[['Prise 4', '', '30.00 s'], 'Prise 4']]);
  assert.deepEqual([f.lanes().length, f.lanes()[1].children], [2, sounds]);
  // Placed at the scale of the timeline: ten seconds at least, here the thirty of the music.
  assert.deepEqual(f.plans().map(piece => [piece.style.left, piece.style.width]), [['0%', 'calc(16.666666666666668% - 2px)'], ['16.666666666666668%', 'calc(10% - 2px)']]);
  // The last laid is the one chosen: its small bar above it, on its track.
  assert.equal(f.ui.state().chosen, f.ui.state().montage.sounds[0].id);
  assert.deepEqual([find(f.track('audio'), 'montage-pop').length, f.pop().attributes['aria-label'], f.popLabels(), f.said('montage-pop-figure')], [1, 'Réglages du son', ['Volume', 'Ouvrir la prise', 'Retirer de la bobine (Suppr)'], ['60 %']]);
  // (0.6.155) Centred above it, kept inside the track by half its width.
  assert.deepEqual([f.pop().style.left, f.pop().style['--half']], ['clamp(var(--half), 50%, calc(100% - var(--half)))', '96px']);
  assert.equal(f.saves().length, 0, 'not kept at every change');
  await f.later();
  assert.equal(f.saves().length, 1);
  const { project, montage } = f.saves()[0].body;
  assert.deepEqual([project, montage.plans.length, montage.sounds.length, montage.name, montage.width, montage.fps], ['inbox', 2, 1, 'Sans titre', 1344, 24]);
  // (0.6.154) Kept on its own, it says nothing: « Enregistrer » is the Archives now.
  assert.deepEqual(f.said('montage-status'), ['']);
  // Kept: the fil can take it out now, and « Exporter » makes its film.
  assert.deepEqual(f.get('montage-pick')[0].children.map(option => option.textContent), ['Sans titre', '+ Nouvelle bobine', 'Renommer la bobine', 'Supprimer la bobine']);
  assert.deepEqual([f.get('montage-export')[0].disabled, f.get('montage-export')[0].title], [false, 'Exporter la bobine']);
  // It follows the bobine at once, the fil not drawn again: no take, no film.
  const fil = f.get('montage-pick')[0];
  for (const piece of f.plans()) piece.onkeydown({ key: 'Delete' });
  assert.deepEqual([f.get('montage-export')[0].disabled, f.get('montage-export')[0].title, f.get('montage-pick')[0]], [true, 'Posez au moins une prise pour exporter', fil]);
});

test('the small bar of a take chosen: its sound, its frame, opened, taken out; a second click or Échap closes it (0.6.148)', async () => {
  // (Captures 80 et 81: no panel of settings any more, a small bar above the take, icons, their words on hover.)
  const f = await setup().open();
  for (const at of [0, 1, 2]) f.get('montage-take')[at].ondblclick();
  const plan = at => f.ui.state().montage.plans[at];
  f.plans()[0].onclick();
  assert.deepEqual(f.plans().map(piece => piece.attributes['aria-pressed']), ['true', 'false', 'false']);
  assert.deepEqual([find(f.track('plans'), 'montage-pop').length, f.pop().attributes['aria-label']], [1, 'Réglages de la prise']);
  // (0.6.459, Bobine Pro, B03) Son, Cadre, Ouvrir, Retirer: four buttons, nothing between them.
  assert.deepEqual(f.popLabels(), ['Son de la prise', 'Remplir le cadre', 'Ouvrir la prise', 'Retirer de la bobine (Suppr)']);
  assert.deepEqual([f.get('montage-pop-rule').length, f.pop().children.map(button => button.children[0].className)], [0, ['icon-volume', 'icon-fit', 'icon-open', 'icon-trash']]);
  // Its frame in one button, from one to the other: pressed, it fills the frame; its title says what it is.
  const frame = () => f.button('Remplir le cadre');
  assert.deepEqual([frame().attributes['aria-pressed'], frame().title], ['false', 'Cadre : la prise entière, avec des bandes si son format diffère (cliquez pour remplir)']);
  frame().onclick();
  assert.deepEqual([plan(0).frame, frame().attributes['aria-pressed'], frame().title, frame().children[0].className], [
    'fill',
    'true',
    'Cadre : plein cadre, ce qui dépasse est coupé (cliquez pour ajuster)',
    'icon-fill',
  ]);
  frame().onclick();
  assert.deepEqual([plan(0).frame, frame().attributes['aria-pressed']], ['fit', 'false']);
  frame().onclick();
  // Its sound: the speaker of the screen, crossed out once it is cut; its wave said muted. Its name stays, pressed
  // while it is heard; its title says what it is.
  const sound = () => f.button('Son de la prise');
  assert.deepEqual([sound().attributes['aria-pressed'], sound().title], ['true', 'Son : entendu dans la lecture (cliquez pour le couper)']);
  sound().onclick();
  assert.deepEqual([plan(0).volume, sound().attributes['aria-pressed'], sound().title, sound().children[0].className], [0, 'false', 'Son : coupé (cliquez pour le remettre)', 'icon-volume-off']);
  assert.equal(find(f.plans()[0], 'montage-piece-wave')[0].dataset.muted, 'true');
  sound().onclick();
  assert.deepEqual([plan(0).volume, find(f.plans()[0], 'montage-piece-wave')[0].dataset.muted], [1, 'false']);
  f.button('Ouvrir la prise').onclick();
  assert.deepEqual(f.calls.at(-1), { route: 'open', body: id(1) });
  // Alt and an arrow move it, it stays the one chosen; its bar follows it.
  f.plans()[0].onkeydown({ key: 'ArrowRight', altKey: true });
  assert.deepEqual([f.names(), f.ui.state().chosen, f.pop().style.left], [['Prise 2', 'Prise 1', 'Prise 3'], plan(1).id, 'clamp(var(--half), 27.5%, calc(100% - var(--half)))']);
  // An image has a frame, no sound.
  f.plans()[2].onclick();
  assert.deepEqual(f.popLabels(), ['Remplir le cadre', 'Ouvrir la prise', 'Retirer de la bobine (Suppr)']);
  // Clicked again, or Échap: let go, no bar.
  f.plans()[2].onclick();
  assert.deepEqual([f.ui.state().chosen, f.get('montage-pop').length], [null, 0]);
  f.plans()[2].onclick();
  f.root.onkeydown({ key: 'Escape', target: { tagName: 'DIV' } });
  assert.deepEqual([f.ui.state().chosen, f.get('montage-pop').length], [null, 0]);
  // Taken out by its bar, or by the key on the take itself: the others close the gap, nothing is chosen.
  f.plans()[2].onclick();
  f.button('Retirer de la bobine (Suppr)').onclick();
  assert.deepEqual([f.names(), f.ui.state().chosen, f.get('montage-pop').length], [['Prise 2', 'Prise 1'], null, 0]);
  f.plans()[0].onkeydown({ key: 'Delete' });
  assert.deepEqual(f.names(), ['Prise 1']);
  // All of it kept once, a moment after the last change.
  await f.later();
  assert.equal(f.saves().length, 1);
  assert.deepEqual(f.saves()[0].body.montage.plans.map(item => [item.from, item.to, item.frame, item.volume]), [[0, 5, 'fill', 1]]);
});

test('a take is stretched by its edges and moved by dragging it; a change leaves the preview as it is (0.6.138, 0.6.149)', async () => {
  // (His request of 20/11, « studio montage : améliore »: the length was set at the right only, the
  // order by two buttons, and every change drew the screen and the takes again.)
  // (0.6.149) Eight seconds of takes: the timeline shows twenty, on a lane of 2000 pixels (a second is 100).
  const f = await setup({ width: 2000 }).open();
  for (const at of [0, 1]) f.get('montage-take')[at].ondblclick();
  const grips = () => find(f.root, 'montage-grip'),
    plan = at => f.ui.state().montage.plans[at],
    places = () => f.plans().map(piece => [piece.style.left, piece.style.width]),
    at = seconds => pc(seconds, 20),
    wide = seconds => `calc(${pc(seconds, 20)} - 2px)`,
    [screen] = f.get('montage-screen'),
    [takes] = f.get('montage-takes');
  assert.deepEqual(grips().map(grip => grip.className), ['montage-grip is-start', 'montage-grip is-end', 'montage-grip is-start', 'montage-grip is-end']);
  // The end of the first take: a pixel is no drag; a hundred to the left take a second off, and the
  // take after it, which touches it, follows. (The other buttons of the mouse pull nothing.)
  grips()[1].onpointerdown({ clientX: 500, button: 2, stopPropagation() {} });
  assert.equal(f.pointer.held(), 0);
  f.press(grips()[1], 500);
  f.pointer.move(499);
  assert.equal(plan(0).to, 5);
  assert.equal(f.root.dataset.held, undefined);
  f.pointer.move(400);
  assert.deepEqual([plan(0).to, places()], [4, [[at(0), wide(4)], [at(4), wide(3)]]]);
  assert.equal(f.root.dataset.held, 'trim', 'said to the desk while it lasts: one cursor everywhere');
  // The take in hand is the one chosen; its bar waits for the hand to let go.
  assert.deepEqual([f.ui.state().chosen, f.get('montage-pop').length], [plan(0).id, 0]);
  // Never beyond the take itself, whatever the pointer does; let go, nothing listens any more.
  f.pointer.move(900);
  assert.equal(plan(0).to, 5);
  f.pointer.move(380);
  f.pointer.up();
  assert.deepEqual([plan(0).to, f.pointer.held(), f.root.dataset.held, f.get('montage-pop').length], [3.8, 0, undefined, 1]);
  // The start of the second take: its edge follows the pointer while it is cut, the take before it
  // stays; let go, it touches the take before it again (it touched it).
  f.press(grips()[2], 380);
  f.pointer.move(480);
  assert.deepEqual([plan(1).from, plan(1).to, places()], [1, 3, [[at(0), wide(3.8)], [at(4.8), wide(2)]]]);
  f.pointer.up();
  assert.deepEqual(places(), [[at(0), wide(3.8)], [at(3.8), wide(2)]]);
  // The click the browser sends after a drag chooses nothing: the take cut is still the one chosen.
  f.plans()[1].onclick();
  assert.equal(f.ui.state().chosen, plan(1).id);
  await f.later();
  assert.equal(f.saves().length, 1, 'kept once, a moment after the last of them');
  // Dragged past the middle of the other, a take takes its place; a few pixels are a click, not a move.
  const [first, second] = [plan(0).id, plan(1).id];
  f.press(f.plans()[0], 100);
  f.pointer.move(103);
  f.pointer.up();
  assert.deepEqual([plan(0).id, plan(1).id, f.ui.state().chosen], [first, second, second]);
  // Pressed near its end and moved a little, it stays where it is, and is the one chosen: its place
  // is read on the bobine as it was when it was pressed (lifted, the other is at 0 to 2 s: its middle is 1 s).
  f.press(f.plans()[0], 370);
  f.pointer.move(378);
  assert.deepEqual([plan(0).id, plan(1).id, f.ui.state().chosen, f.plans()[0].attributes['aria-pressed']], [first, second, first, 'true']);
  f.pointer.move(470);
  assert.deepEqual([plan(0).id, plan(1).id], [first, second]);
  f.pointer.move(490);
  assert.deepEqual([plan(0).id, plan(1).id], [second, first]);
  f.pointer.move(470);
  f.pointer.up();
  assert.deepEqual([plan(0).id, plan(1).id], [first, second]);
  // (0.6.149) Dragged into the void after the other: there, a hole before it; back over the other, before it.
  f.press(f.plans()[0], 100);
  f.pointer.move(520);
  assert.deepEqual([plan(0).id, plan(1).id, plan(1).at, f.ui.state().chosen, f.root.dataset.held], [second, first, 4.2, first, 'move']);
  f.pointer.move(60);
  assert.deepEqual([plan(0).id, plan(1).id, plan(1).at], [first, second, 3.8]);
  f.pointer.up();
  // Alt and an arrow move it too, from the keyboard.
  f.plans()[0].onkeydown({ key: 'ArrowRight', altKey: true });
  assert.deepEqual([plan(0).id, plan(1).id], [second, first]);
  f.plans()[1].onkeydown({ key: 'ArrowRight', altKey: false });
  assert.deepEqual([plan(0).id, plan(1).id], [second, first]);
  // Through all of it the preview and the grid of the takes are the ones first drawn: the clip in the
  // preview did not start over, the grid did not go back to its top. Another format draws them again.
  assert.equal(f.get('montage-screen')[0], screen);
  assert.equal(f.get('montage-takes')[0], takes);
  // (0.6.519) Its videos fix its size: another format is not taken while they are there, nothing is drawn again.
  Object.assign(f.get('montage-format')[0], { value: '1:1' }).onchange();
  assert.deepEqual([f.get('montage-screen')[0], f.ui.state().montage.format], [screen, '16:9']);
  // Taken away, another format draws them again.
  for (let left = 4; left-- && f.plans().length; ) f.plans()[0].onkeydown({ key: 'Delete' });
  assert.equal(f.plans().length, 0);
  Object.assign(f.get('montage-format')[0], { value: '1:1' }).onchange();
  assert.notEqual(f.get('montage-screen')[0], screen);
  // (Its resolution kept: 720p in 1:1 is 768 × 768.)
  assert.deepEqual([f.get('montage-frame')[0].style.aspectRatio, f.ui.state().montage.width], ['768 / 768', 768]);
});

test('the volume of a sound stays in the hand while it is slid; let go, the timeline says it (0.6.138, 0.6.148)', async () => {
  // (Found on 20/11 while reading 0.6.137 again: a bar drawn again at each step was taken out of the hand
  // sliding it. In the Bobine the bar is above the sound, on the timeline: nothing is drawn while it slides.)
  const f = await setup().open();
  f.get('montage-take')[0].ondblclick();
  f.get('montage-take')[3].ondblclick();
  const [timeline] = f.get('montage-timeline'),
    bar = f.pop(),
    volume = f.slider('Volume'),
    sound = () => f.ui.state().montage.sounds[0];
  assert.deepEqual([volume.value, volume.min, volume.max], ['60', '0', '200']);
  Object.assign(volume, { value: '80' }).oninput();
  Object.assign(volume, { value: '40' }).oninput();
  assert.deepEqual([f.get('montage-timeline')[0], f.pop(), f.slider('Volume')], [timeline, bar, volume]);
  // What it says follows: its figure. (0.6.459, Bobine Pro, B01) The sound on its track says its length, no longer its
  // volume.
  assert.deepEqual([sound().volume, f.said('montage-pop-figure'), find(find(f.root, 'is-sound')[0], 'montage-piece-length')[0].textContent, volume.style['--fill']], [0.4, ['40 %'], '30.00 s', '0.2']);
  // Let go: drawn as it now is, the same bar keeps the keys.
  volume.focus();
  volume.onchange();
  assert.notEqual(f.get('montage-timeline')[0], timeline);
  assert.deepEqual([f.slider('Volume').value, f.focused()], ['40', f.slider('Volume')]);
  await f.later();
  assert.deepEqual([f.saves().length, f.saves()[0].body.montage.sounds[0].volume], [1, 0.4]);
});

test('the keys stay with the bobine: what is drawn again under the focus gets it back (0.6.138)', async () => {
  // (A take clicked was drawn again and left the page with the focus: the next key went nowhere.)
  const f = await setup().open();
  for (const at of [0, 1, 2]) f.get('montage-take')[at].ondblclick();
  const plan = at => f.ui.state().montage.plans[at],
    first = plan(0).id,
    pressed = f.plans()[0];
  pressed.focus();
  pressed.onclick();
  assert.notEqual(f.plans()[0], pressed);
  assert.equal(f.focused(), f.plans()[0]);
  // Alt and an arrow, twice: the take goes on with the focus as it moves.
  for (const place of [1, 2]) {
    f.focused().onkeydown({ key: 'ArrowRight', altKey: true });
    assert.deepEqual([plan(place).id, f.focused()], [first, f.plans()[place]]);
  }
  // A button of its bar is drawn again with it: the same button has the focus; one that is no longer
  // there leaves it to the desk, which hears the keys of the bobine.
  const fill = f.button('Remplir le cadre');
  fill.focus();
  fill.onclick();
  assert.notEqual(f.button('Remplir le cadre'), fill);
  assert.deepEqual([plan(2).frame, f.focused()], ['fill', f.button('Remplir le cadre')]);
  f.button('Retirer de la bobine (Suppr)').focus();
  f.focused().onclick();
  assert.deepEqual([f.plans().length, f.focused()], [2, f.root]);
  // Taken out with its key, a take leaves the focus to the desk too.
  f.plans()[0].focus();
  f.plans()[0].onkeydown({ key: 'Delete' });
  assert.deepEqual([f.plans().length, f.focused()], [1, f.root]);
  // What is not drawn again keeps it: a take of the grid, while the timeline changes.
  const [tile] = f.get('montage-take');
  tile.focus();
  f.plans()[0].onclick();
  assert.equal(f.focused(), tile);
  // Everything drawn again (another kind of takes shown): the same filter has it.
  const filter = f.get('montage-filter')[1];
  filter.focus();
  filter.onclick();
  assert.notEqual(f.get('montage-filter')[1], filter);
  assert.equal(f.focused(), f.get('montage-filter')[1]);
});

test('a sound slides along its track, and stops on a cut of the bobine when it is near one (0.6.138)', async () => {
  const f = await setup().open();
  f.get('montage-take')[0].ondblclick();
  f.get('montage-take')[3].ondblclick();
  const sound = () => f.ui.state().montage.sounds[0],
    piece = () => find(f.root, 'is-sound')[0];
  // Thirty seconds of music on a lane of 1000: a hundred pixels are three seconds.
  f.press(piece(), 10);
  f.pointer.move(110);
  assert.deepEqual([sound().at, piece().style.left], [3, '10%']);
  // Near the end of the only take (5 s): on it. Near is eight pixels of the timeline, here a quarter
  // of a second; further, it is where the pointer is.
  f.pointer.move(175);
  assert.equal(sound().at, 5);
  f.pointer.move(169);
  assert.equal(sound().at, 5);
  f.pointer.move(160);
  assert.equal(sound().at, 4.5);
  f.pointer.move(-400);
  assert.equal(sound().at, 0);
  f.pointer.up();
  assert.deepEqual([f.ui.state().chosen, f.pop().style.left], [sound().id, 'clamp(var(--half), 50%, calc(100% - var(--half)))']);
  // An image has one edge to pull: its length.
  f.get('montage-take')[2].ondblclick();
  assert.deepEqual(find(f.plans()[1], 'montage-grip').map(grip => grip.className), ['montage-grip is-end']);
});

test('the bobine is read in the preview: the head moves, each take is shown in its turn, it stops at the end (0.6.137)', async () => {
  // (Six seconds of takes: the timeline shows twenty, on 2000 pixels.)
  const f = await setup({ width: 2000 }).open();
  for (const at of [1, 2]) f.get('montage-take')[at].ondblclick();
  const [frame] = f.get('montage-frame'),
    [blank, picture, video, caption] = frame.children;
  // (0.6.457, B02-B03) A take laid shows its picture alone: its number is on the timeline.
  assert.deepEqual([video.src, video.hidden, picture.hidden, blank.hidden, caption.textContent], ['/media/2', false, true, true, '']);
  assert.deepEqual(f.said('montage-clock').concat(f.said('montage-clock-total')), ['00.00', ' / 06.00']);
  f.get('montage-play')[0].onclick();
  assert.deepEqual([f.ui.state().playing, video.paused, f.get('montage-play')[0].attributes['aria-label']], [true, false, 'Mettre en pause']);
  await f.later({ ms: 1500 });
  assert.equal(f.ui.state().head, 1.5);
  assert.deepEqual([f.said('montage-clock'), find(f.root, 'montage-playhead')[0].style.left], [['01.50'], '7.5%']);
  // Past the clip of three seconds: the image, the clip paused.
  await f.later({ ms: 2000 });
  assert.deepEqual([picture.src, picture.hidden, video.hidden, video.paused, caption.textContent], ['/media/3', false, true, true, '']);
  // At the end of the bobine it stops there; played again, it starts over.
  await f.later({ ms: 5000 });
  assert.deepEqual([f.ui.state().playing, f.ui.state().head, f.get('montage-play')[0].attributes['aria-label']], [false, 6, 'Lire la bobine']);
  f.ui.play();
  assert.deepEqual([f.ui.state().playing, f.ui.state().head], [true, 0]);
  f.ui.play();
  assert.equal(f.ui.state().playing, false);
  // A press on the ruler puts the head there; held, the head follows the pointer, until it is let go.
  f.press(f.get('montage-ruler')[0], 100);
  assert.equal(f.ui.state().head, 1);
  assert.deepEqual([video.hidden, video.currentTime], [false, 1]);
  f.pointer.move(250);
  assert.deepEqual([f.ui.state().head, video.currentTime, find(f.root, 'montage-playhead')[0].style.left], [2.5, 2.5, '12.5%']);
  f.pointer.move(450);
  assert.deepEqual([f.ui.state().head, picture.hidden], [4.5, false]);
  f.pointer.up();
  assert.equal(f.pointer.held(), 0);
  await f.later();
  // A press on a lane beside what it holds puts the head there too, and lets go of what was chosen (on
  // an audio track: in the void of the takes, a click lays a take, 0.6.169); the space bar reads the
  // bobine from anywhere, except where a key is typed or a button pressed.
  const lane = f.lanes()[1];
  assert.notEqual(f.ui.state().chosen, null);
  lane.onclick({ clientX: 800, target: lane });
  assert.deepEqual([f.ui.state().head, f.ui.state().chosen], [6, null]);
  lane.onclick({ clientX: 100, target: f.plans()[0] });
  assert.equal(f.ui.state().head, 6);
  const key = (name, tagName, className) => f.root.onkeydown({ key: name, target: { tagName, className }, preventDefault() {} });
  key('Home', 'DIV');
  assert.equal(f.ui.state().head, 0);
  key(' ', 'INPUT');
  key(' ', 'TEXTAREA');
  key(' ', 'BUTTON');
  key(' ', 'BUTTON', 'montage-pop-button');
  assert.equal(f.ui.state().playing, false);
  key(' ', 'SECTION');
  assert.equal(f.ui.state().playing, true);
  key(' ', 'DIV');
  assert.equal(f.ui.state().playing, false);
  // A take, a sound, a tile: buttons too, but the space bar reads the bobine there (Enter chooses).
  key(' ', 'BUTTON', 'montage-piece');
  assert.equal(f.ui.state().playing, true);
  key(' ', 'BUTTON', 'montage-piece is-sound');
  assert.equal(f.ui.state().playing, false);
  key(' ', 'BUTTON', 'montage-take');
  assert.equal(f.ui.state().playing, true);
  key(' ', 'BUTTON', 'montage-take');
  assert.equal(f.ui.state().playing, false);
  assert.equal(f.root.tabIndex, -1, 'a press anywhere on the desk gives it the keys');
  key('End', 'DIV');
  assert.equal(f.ui.state().head, 6);
  // (0.6.148) The Bobine is a page of its own: another page of the application shown, it does not go
  // on playing behind it; on its page it does.
  for (const [view, playing] of [['bobine', true], ['studio', false]]) {
    globalThis.document = { body: { dataset: { view } } };
    try {
      f.ui.seek(0);
      if (f.ui.state().playing) f.ui.play();
      f.ui.play();
      await f.later({ ms: 100 });
      assert.equal(f.ui.state().playing, playing, view);
    } finally {
      delete globalThis.document;
    }
  }
});

test('« Exporter » keeps the bobine, asks for its film and says the take it became (0.6.137, 0.6.148)', async () => {
  const f = await setup().open();
  f.get('montage-take')[0].ondblclick();
  await f.ui.exportFilm();
  assert.deepEqual(f.calls.slice(-2).map(call => call.route), ['montages/save', 'montages/export']);
  assert.deepEqual(f.calls.at(-1).body, { project: 'inbox', id: f.ui.state().montage.id, conversation: C });
  assert.deepEqual([f.said('montage-status'), f.refreshed(), f.get('montage-status')[0].dataset.problem], [['Film exporté · Prise 18'], 1, 'false']);
  // Refused by the server (a take that is gone): said in the fil, in its words, as a problem.
  const failing = await setup({ fail: { 'montages/export': 'Prise 1 : cette prise n’existe plus.' } }).open();
  failing.get('montage-take')[0].ondblclick();
  await failing.ui.exportFilm();
  assert.deepEqual([failing.said('montage-status'), failing.get('montage-status')[0].dataset.problem, failing.refreshed()], [['Export impossible : Prise 1 : cette prise n’existe plus.'], 'true', 0]);
  assert.equal(failing.get('montage-export')[0].disabled, false, 'it can be tried again');
  // Not kept: no film is asked for.
  const unsaved = await setup({ fail: { 'montages/save': 'Disque plein.' } }).open();
  unsaved.get('montage-take')[0].ondblclick();
  await unsaved.ui.exportFilm();
  assert.deepEqual(unsaved.said('montage-status'), ['Export impossible : Disque plein.']);
  assert.equal(unsaved.calls.some(call => call.route === 'montages/export'), false);
});

test('the bobine of the project is found again; renamed and taken out from the fil, another one, its format (0.6.137, 0.6.148)', async () => {
  const kept = {
    schemaVersion: 1, id: id(900), name: 'Le pêcheur à l’aube', format: '16:9', width: 1344, height: 768, fps: 24,
    plans: [
      { id: id(11), source: { conversationId: C, runId: id(1), output: 0 }, kind: 'video', from: 0, to: 5, frame: 'fit', volume: 1 },
      { id: id(12), source: { conversationId: C, runId: id(77), output: 0 }, kind: 'video', from: 0, to: 2, frame: 'fit', volume: 1 },
    ],
    sounds: [],
  };
  const f = await setup({ stored: [kept] }).open();
  assert.deepEqual(f.calls.map(call => call.route), ['montages/inbox', 'montages/inbox/' + id(900)]);
  // A take that is no longer in the project says so, on the timeline and in the preview.
  assert.deepEqual(f.plans().map(piece => [piece.dataset.missing, piece.children[0].textContent]), [['false', 'Prise 1'], ['true', 'Prise introuvable']]);
  f.ui.seek(6);
  const [frame] = f.get('montage-frame');
  assert.deepEqual([f.get('montage-blank')[0].hidden, frame.children[3].textContent], [false, 'Prise introuvable']);
  assert.deepEqual(f.get('montage-pick')[0].children.map(option => [option.textContent, option.value, Boolean(option.selected)]), [
    ['Le pêcheur à l’aube', id(900), true],
    ['+ Nouvelle bobine', 'new', false],
    ['Renommer la bobine', 'rename', false],
    ['Supprimer la bobine', 'remove', false],
  ]);
  // « Renommer la bobine »: its name in place of the list; Échap leaves it as it was, Entrée keeps it.
  f.pick('rename');
  assert.deepEqual([f.get('bobine-name')[0].value, f.get('bobine-name')[0].attributes['aria-label'], f.get('montage-pick').length], ['Le pêcheur à l’aube', 'Nom de la bobine', 0]);
  Object.assign(f.get('bobine-name')[0], { value: 'Autre' }).onkeydown({ key: 'Escape' });
  assert.deepEqual([f.ui.state().montage.name, f.get('bobine-name').length, f.get('montage-pick').length], ['Le pêcheur à l’aube', 0, 1]);
  f.pick('rename');
  Object.assign(f.get('bobine-name')[0], { value: '  Aube  ' }).onkeydown({ key: 'Enter' });
  assert.deepEqual([f.ui.state().montage.name, f.get('montage-pick')[0].children[0].textContent], ['Aube', 'Aube']);
  // Its format, under the preview: every take to create will be made at its size. (0.6.519) Fixed by its videos: not
  // changed while they are there, its two lists greyed with why, their other lines too.
  Object.assign(f.get('montage-format')[0], { value: '9:16' }).onchange();
  assert.deepEqual([f.ui.state().montage.width, f.ui.state().montage.height], [1344, 768]);
  const held = 'Taille fixée : la bobine a déjà des vidéos, en 16:9 · 720p · 1344 × 768. Retirez-les pour la changer.';
  for (const list of [f.get('montage-format')[0], f.get('montage-resolution')[0]]) {
    assert.deepEqual([list.className.includes('is-held'), list.title, list.disabled], [true, held, false]);
    const others = list.children.filter(option => !option.selected);
    assert.ok(others.every(option => option.disabled && option.title === held));
  }
  await f.later();
  assert.equal(f.saves().length, 1);
  // Another bobine: what is not kept yet is first, then an empty one, not kept until something is laid.
  f.pick('new');
  await settle();
  assert.deepEqual([f.ui.state().stored, f.ui.state().montage.plans.length], [false, 0]);
  assert.deepEqual(f.get('montage-pick')[0].children.map(option => option.textContent), ['Sans titre', 'Aube', '+ Nouvelle bobine', 'Renommer la bobine']);
  // Back to the first, then taken out: asked in the fil, « Garder » leaves it, « Supprimer » does it.
  f.pick(id(900));
  await settle();
  assert.equal(f.ui.state().montage.name, 'Aube');
  f.pick('remove');
  assert.deepEqual(f.said('bobine-ask'), ['Supprimer « Aube » ?']);
  f.button('Garder').onclick();
  assert.deepEqual([f.get('bobine-ask').length, f.get('montage-pick').length, f.calls.some(call => call.route === 'montages/remove')], [0, 1, false]);
  f.pick('remove');
  f.button('Supprimer').onclick();
  await settle();
  await settle();
  assert.deepEqual(f.calls.find(call => call.route === 'montages/remove').body, { project: 'inbox', id: id(900) });
  assert.deepEqual([f.notices, f.ui.state().stored, f.ui.state().montage.plans.length], [['Bobine mise de côté.'], false, 0]);
});

test('leaving the page stops the film and keeps what was not kept yet (0.6.137)', async () => {
  const f = await setup().open();
  f.get('montage-take')[0].ondblclick();
  f.ui.play();
  await f.ui.leave();
  assert.deepEqual([f.ui.state().playing, f.saves().length], [false, 1]);
  // Back on the page: the same bobine, as it was left.
  f.root = f.ui.desk();
  assert.equal(f.plans().length, 1);
  assert.equal(f.calls.filter(call => call.route === 'montages/inbox').length, 1, 'not read again for the same project');
});

// ------------------------------------------------------------------ takes to create (0.6.142)
// Photos laid on their track above the takes, takes to create, and « À créer ».
const event = clientX => ({ clientX, prevented: false, preventDefault() { this.prevented = true; } });
const photos = () => [take(5, 'image'), take(6, 'image')];
// (0.6.152) The photos laid on the track of the photos, not its empty places.
const laid = f => find(f.root, 'montage-photo').filter(pin => !pin.className.includes('is-slot'));
const made = (n, frames, more = {}) => take(n, 'video', { parameters: { frames, fps: 24, ...more } });
// His three photos at 0, 5 and 7 seconds (ten seconds on a lane of 1000): two takes to create, the
// first from a photo to a photo, the second from where the first arrives to its own photo.
const lay = f => {
  for (const [at, x] of [[2, 0], [4, 500], [5, 700]]) {
    f.get('montage-take')[at].ondragstart({ dataTransfer: { setData() {} } });
    f.photos().ondrop(event(x));
  }
};

test('a take dragged to the timeline is laid where it is dropped; a sound on the track it is dropped on (0.6.137, 0.6.149)', async () => {
  // (Eight seconds of takes: twenty on 2000 pixels, a second is 100.)
  const f = await setup({ width: 2000 }).open();
  for (const at of [0, 1]) f.get('montage-take')[at].ondblclick();
  const carry = at => f.get('montage-take')[at].ondragstart({ dataTransfer: { setData() {} } }),
    starts = () => f.ui.state().montage.plans.map(plan => plan.at);
  // A clip over the takes: accepted there, not over a track of sounds.
  carry(2);
  const over = event(100),
    refused = event(100);
  f.lanes()[0].ondragover(over);
  f.lanes()[1].ondragover(refused);
  assert.deepEqual([over.prevented, refused.prevented], [true, false]);
  // Dropped at one second: on the first half of the first take, before it; what touches it goes later.
  f.lanes()[0].ondrop(event(100));
  assert.deepEqual([f.names(), starts()], [['Prise 3', 'Prise 1', 'Prise 2'], [0, 3, 8]]);
  // (0.6.149) Dropped in the void after the bobine: where it is dropped, a hole before it.
  carry(1);
  f.lanes()[0].ondrop(event(1990));
  assert.deepEqual([f.names(), starts()], [['Prise 3', 'Prise 1', 'Prise 2', 'Prise 2'], [0, 3, 8, 19.9]]);
  // In that hole the ghost of 5 s goes where the pointer is, never over the take after it (thirty
  // seconds shown now: 19 s is at 1267 pixels; the hole goes from 11 to 19,9 s).
  f.lanes()[0].onpointermove({ clientX: 1270, target: f.lanes()[0] });
  assert.equal(f.get('bobine-ghost')[0].style.left, pc(14.9, 30));
  // A few pixels from the end of a take, against it.
  // (Thirty seconds shown now: 11 s is at 733 pixels.)
  carry(2);
  f.lanes()[0].ondrop(event(736));
  assert.deepEqual(starts(), [0, 3, 8, 11, 19.9]);
  // (0.6.516) One track « Audio »: a music dropped there goes where it is dropped (100 pixels are 1,5 s), a music still.
  assert.deepEqual([f.lanes().length, f.said('montage-track-name').slice(2), f.root.dataset.audio], [2, ['Audio'], '1']);
  carry(3);
  const sound = event(100);
  f.lanes()[1].ondragover(sound);
  f.lanes()[1].ondrop(event(100));
  const laid = f.ui.state().montage.sounds.map(item => [item.track, item.at]),
    pieces = f.lanes()[1].children.filter(child => child.className.includes('montage-piece'));
  assert.deepEqual([sound.prevented, laid, f.lanes().length, pieces.length], [true, [['music', 1.5]], 2, 1]);
  // Nothing carried: a drop of anything else (a file of the computer) changes nothing.
  f.lanes()[0].ondrop(event(10));
  assert.equal(f.plans().length, 5);
});

// (0.6.517) A file of the computer dropped on the track « Audio » (« Règle le souci mais intègre-le quand même, c'est
// obligatoire », 30/11): a sound of this bobine, no take.
const fromComputer = (clientX, ...files) => ({
  ...event(clientX),
  dataTransfer: { types: ['Files'], files, dropEffect: '' },
});
const soundPieces = f => find(f.root, 'montage-piece').filter(piece => piece.className.includes('is-sound'));

test('a file of the computer dropped on the track « Audio » is sent, said while read, laid (0.6.517)', async () => {
  let answer;
  const imports = file => new Promise(done => (answer = () => done(dropped(700, file.name, 24.5))));
  const f = await setup({ width: 2000, imports }).open();
  f.get('montage-take')[0].ondblclick();
  const sounds = () => f.ui.state().montage.sounds;
  // Taken over the track « Audio » only: over the takes, nothing new.
  const over = fromComputer(0),
    elsewhere = fromComputer(0);
  f.lanes()[1].ondragover(over);
  f.lanes()[0].ondragover(elsewhere);
  assert.deepEqual([over.prevented, over.dataTransfer.dropEffect, elsewhere.prevented], [true, 'copy', false]);
  const onTakes = fromComputer(0, { name: 'pluie.mp3', type: 'audio/mpeg' });
  f.lanes()[0].ondrop(onTakes);
  assert.deepEqual([onTakes.prevented, f.calls.some(call => call.route === 'montages/import-sound')], [false, false]);
  // Let go on the track: sent as it is, its name and its project said; a line of the fil says it meanwhile.
  f.lanes()[1].ondrop(fromComputer(0, { name: 'pluie d’été.mp3', type: 'audio/mpeg' }));
  await settle();
  const sent = f.calls.at(-1);
  assert.deepEqual([sent.route, sent.body.name, sent.options.raw], ['montages/import-sound', 'pluie d’été.mp3', true]);
  assert.deepEqual(sent.options.headers, {
    'Content-Type': 'audio/mpeg',
    'X-Sound-Name': encodeURIComponent('pluie d’été.mp3'),
    'X-Sound-Project': 'inbox',
  });
  assert.deepEqual([f.said('montage-status'), sounds().length], [['Import de « pluie d’été.mp3 »…'], 0]);
  // One at a time.
  f.lanes()[1].ondrop(fromComputer(0, { name: 'vent.wav', type: 'audio/wav' }));
  assert.equal(f.notices.at(-1), '« pluie d’été.mp3 » est en cours d’import : attendez sa fin.');
  answer();
  await settle();
  await settle();
  // Laid where it was let go, for its length; a music by its length, as a take of 24 s would be. No number.
  const laid = ({ source, track, at, from, to, volume }) => ({ source, track, at, from, to, volume });
  assert.deepEqual(sounds().map(laid), [
    { source: { file: id(700) + '.wav' }, track: 'music', at: 0, from: 0, to: 24.5, volume: 0.6 },
  ]);
  assert.deepEqual(f.said('montage-status'), ['']);
  const [piece] = soundPieces(f);
  assert.deepEqual(
    [piece.title, piece.dataset.missing, piece.textContent.includes('pluie d’été.mp3')],
    ['pluie d’été.mp3', 'false', true],
  );
  // « Prises » as before: it is not a take of the project.
  assert.deepEqual(f.said('montage-take-number'), ['Prise 1', 'Prise 2', 'Prise 3', 'Prise 4']);
  // Chosen: its volume and « Retirer »; « Ouvrir » greyed, with why.
  assert.equal(f.ui.state().chosen, sounds()[0].id);
  const why = 'Son venu de l’ordinateur : ce n’est pas une prise, il n’y a rien à ouvrir.',
    open = f.button(why);
  assert.equal(open.attributes['aria-disabled'], 'true');
  open.onclick();
  assert.deepEqual([f.notices.at(-1), f.calls.some(call => call.route === 'open')], [why, false]);
  // Kept with the bobine; taken out, « Annuler » can bring it back: the page says it is held.
  await f.later();
  assert.deepEqual(f.saves().at(-1).body.montage.sounds[0].source, { file: id(700) + '.wav' });
  assert.equal('held' in f.saves().at(-1).body, false);
  f.button('Retirer de la bobine (Suppr)').onclick();
  await f.later();
  assert.deepEqual([sounds().length, f.saves().at(-1).body.held], [0, [id(700) + '.wav']]);
  f.button('Annuler (Ctrl+Z)').onclick();
  assert.deepEqual(sounds().map(item => item.source), [{ file: id(700) + '.wav' }]);
  f.button('Rétablir (Ctrl+Maj+Z)').onclick();
  assert.equal(sounds().length, 0);
});

test('a file dropped is refused by a sentence: no sound, several, the server, the bobine busy (0.6.517)', async () => {
  const f = await setup({ fail: { 'montages/import-sound': 'Ce fichier ne contient aucun son.' } }).open();
  const drop = (...files) => f.lanes()[1].ondrop(fromComputer(0, ...files));
  drop({ name: 'photo.png', type: 'image/png' });
  assert.equal(f.notices.at(-1), 'Déposez un son (MP3, WAV, FLAC, OGG, M4A…) ou une vidéo dont le son sera gardé.');
  drop({ name: 'a.wav' }, { name: 'b.wav' });
  assert.equal(f.notices.at(-1), 'Déposez un seul fichier à la fois sur la piste Audio.');
  assert.equal(f.calls.some(call => call.route === 'montages/import-sound'), false);
  drop({ name: 'clip.mp4', type: 'video/mp4' });
  await settle();
  await settle();
  assert.deepEqual([f.notices.at(-1), f.said('montage-status'), f.ui.state().montage.sounds], [
    '« clip.mp4 » n’a pas pu être importé : Ce fichier ne contient aucun son.',
    [''],
    [],
  ]);
  // While Moodix AI writes the takes: what the bobine says of any change, nothing sent.
  const { pens, write } = pen();
  const { f: busy } = await series({ texts: ['', ''], write });
  busy.get('bobine-go-agent')[0].onclick();
  await settle();
  busy.lanes()[1].ondrop(fromComputer(0, { name: 'pluie.mp3' }));
  assert.deepEqual([busy.notices.at(-1), busy.calls.some(call => call.route === 'montages/import-sound')], [
    'Moodix AI écrit les prises : attendez la fin, ou arrêtez l’écriture.',
    false,
  ]);
  assert.equal(pens.length, 1);
});

test('a bobine read again finds its sounds from the computer, asked once; one gone says it (0.6.517)', async () => {
  const kept = {
    schemaVersion: 1, id: id(980), name: 'Pluie', format: '16:9', width: 1344, height: 768, fps: 24, plans: [],
    sounds: [
      { id: id(981), source: { file: id(700) + '.wav' }, track: 'music', at: 1, from: 0, to: 24.5, volume: 0.6 },
      { id: id(982), source: { file: id(701) + '.wav' }, track: 'effects', at: 30, from: 0, to: 2, volume: 1 },
    ],
  };
  const f = await setup({ stored: [kept], importedSounds: [dropped(700, 'pluie.mp3', 24.5)] }).open();
  assert.deepEqual(
    f.calls.map(call => call.route),
    ['montages/inbox', 'montages/inbox/' + id(980), 'montage-sounds/inbox'],
  );
  const [found, gone] = soundPieces(f);
  assert.deepEqual([found.title, found.dataset.missing, gone.dataset.missing], ['pluie.mp3', 'false', 'true']);
  assert.ok(gone.textContent.includes('Son importé introuvable'));
  // A bobine whose sounds are all takes asks nothing more.
  const plain = await setup().open();
  assert.equal(plain.calls.some(call => call.route.startsWith('montage-sounds/')), false);
});

test('in the void, a ghost of 5 s follows the pointer; a click lays it (0.6.169), a press pulled draws a take to create (0.6.149)', async () => {
  // (Captures 71, 75 et 76. A video of five seconds: the timeline shows ten, on 1000 pixels.)
  const empty = await setup().open();
  // An empty bobine: the ghost at its start, breathing.
  const [still] = empty.get('bobine-ghost');
  assert.deepEqual([still.hidden, still.dataset.breathing, still.style.left, still.style.width, still.textContent], [false, 'true', '0%', 'calc(50% - 2px)', '+']);
  const f = await setup({ create: async () => null }).open();
  f.get('montage-take')[0].ondblclick();
  const [lane] = f.lanes(),
    shade = () => f.get('bobine-ghost')[0],
    plans = () => f.ui.state().montage.plans.map(plan => [plan.at, plan.to - plan.from, Boolean(plan.todo)]);
  assert.equal(shade().hidden, true);
  // Over the video, no ghost; in the void after it, centred on the pointer, never over the video.
  lane.onpointermove({ clientX: 300, target: f.plans()[0] });
  assert.equal(shade().hidden, true);
  lane.onpointermove({ clientX: 800, target: lane });
  assert.deepEqual([shade().hidden, shade().style.left, shade().style.width], [false, '55%', 'calc(50% - 2px)']);
  lane.onpointermove({ clientX: 600, target: lane });
  assert.equal(shade().style.left, '50%');
  lane.onpointerleave();
  assert.equal(shade().hidden, true);
  // A click lays it there (0.6.169, his words of 21/11: « Je ne veux plus de double click pour ajouter une
  // prise vide, mais un simple click. »): a take to create of five seconds, chosen; its line waits for its text.
  lane.onclick({ clientX: 900, target: lane });
  assert.deepEqual(plans(), [[0, 5, false], [6.5, 5, true]]);
  assert.deepEqual([f.ui.state().chosen, f.lines()], [f.ui.state().montage.plans[1].id, [['06.50 → 11.50', '', 'Nouvelle prise', '']]]);
  // Pressed in the hole between them and pulled: drawn there, as long as it is pulled, within the hole;
  // a few pixels from the end of the video, against it. (Twenty seconds shown now: 50 pixels a second.)
  const draw = (from, to) => {
    f.pressVoid(from);
    f.pointer.move(to);
  };
  draw(255, 265);
  assert.deepEqual([f.ui.state().drawing, f.root.dataset.held], [{ from: 5, to: 5.3 }, 'draw']);
  assert.deepEqual([shade().hidden, shade().dataset.drawn, find(shade(), 'bobine-ghost-length')[0].textContent], [false, 'true', '00.30 s']);
  // (Pulled beyond the take after the hole, it stops at it.)
  f.pointer.move(900);
  assert.deepEqual(f.ui.state().drawing, { from: 5, to: 6.5 });
  // Let go short: a clip has a second at least.
  f.pointer.move(265);
  f.pointer.up();
  assert.deepEqual(plans(), [[0, 5, false], [5, 1, true], [6.5, 5, true]]);
  assert.deepEqual([f.ui.state().drawing, f.root.dataset.held], [null, undefined]);
  // (The click the browser sends after drawing chooses nothing more: the take drawn is chosen.)
  f.lanes()[0].onclick({ clientX: 900, target: f.lanes()[0] });
  assert.equal(f.ui.state().chosen, f.ui.state().montage.plans[1].id);
  // Drawn from right to left in the void after the bobine: from where the pointer goes to where it was pressed.
  draw(950, 760);
  assert.deepEqual(f.ui.state().drawing, { from: 15.2, to: 19 });
  f.pointer.move(0);
  assert.deepEqual(f.ui.state().drawing, { from: 11.5, to: 19 });
  f.pointer.up();
  assert.deepEqual(plans().at(-1), [11.5, 7.5, true]);
  // A press let go without moving draws nothing: the click after it lays a take of five seconds there.
  await f.later();
  f.pressVoid(990);
  f.pointer.up();
  assert.equal(f.ui.state().montage.plans.length, 4);
  f.lanes()[0].onclick({ clientX: 990, target: f.lanes()[0] });
  assert.deepEqual(plans().at(-1), [27.2, 5, true]);
  assert.equal(f.ui.state().chosen, f.ui.state().montage.plans.at(-1).id);
  // (The second click of a double click, on the take just laid, keeps it chosen: one take, not two.)
  f.plans().at(-1).onclick({ detail: 2 });
  assert.deepEqual([f.ui.state().montage.plans.length, f.ui.state().chosen], [5, f.ui.state().montage.plans.at(-1).id]);
  f.ui.undo();
  // A drawn take never goes on from what is before it: a clip of its own, from its text.
  assert.deepEqual(f.lines().map(line => line[2]), ['Nouvelle prise', 'Nouvelle prise', 'Nouvelle prise']);
  await f.later();
  assert.deepEqual(f.saves().at(-1).body.montage.plans.map(plan => [plan.at, plan.todo?.suite ?? null]), [[0, null], [5, null], [6.5, null], [11.5, null]]);
  // (0.6.152) Longer than its model makes at once, it is made in equal parts: a minute at most.
  // (Here nobody knows the model: parts of twenty seconds at most.)
  const g = await setup().open();
  g.pressVoid(0);
  g.pointer.move(3000);
  assert.deepEqual(g.ui.state().drawing, { from: 0, to: 30 });
  g.pointer.move(9000);
  assert.deepEqual(g.ui.state().drawing, { from: 0, to: 60 });
  g.pointer.move(3000);
  g.pointer.up();
  assert.deepEqual(g.ui.state().montage.plans.map(plan => [plan.at, plan.to]), [[0, 30]]);
  assert.deepEqual([g.lines()[0][0], g.said('bobine-line-parts')], ['00.00 → 30.00', ['2 × 15.00 s']]);
  // (0.6.460, Bobine Pro, B01) Beside its instants, under what it is. (0.6.461, B04) Its state after them, unsaid at rest.
  assert.deepEqual(
    g.get('bobine-line-sub')[0].children.map(part => [part.className, Boolean(part.hidden)]),
    [['bobine-line-when', false], ['bobine-line-parts', false], ['bobine-line-state', true]],
  );
  assert.deepEqual(find(g.plans()[0], 'bobine-part').map(cut => [cut.textContent, cut.style.left]), [['↳ Suite', '50%']]);
  // (0.6.465, check 5 of PROMPT.md) Each part says its length at its top right; the length of the whole take is hidden
  // (moodix.css), which went against the « ↳ SUITE » of its last part. Each part's only when it is 150 px wide or more.
  assert.deepEqual(
    [g.plans()[0].dataset.parts, find(g.plans()[0], 'bobine-part-time').map(time => [time.style.left, time.style.width, time.textContent])],
    ['2', [['0%', '50%', '15.00 s'], ['50%', '50%', '15.00 s']]],
  );
  const { readFile } = await import('node:fs/promises');
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  assert.match(css, /#bobine-view \.montage-piece\[data-parts\] > \.montage-piece-length \{\n  display: none;\n\}/);
  assert.match(css, /#bobine-view \.bobine-part-time \{[^}]*container-type: inline-size;/);
  assert.match(css, /@container \(max-width: 147\.98px\) \{\n  #bobine-view \.bobine-part-length \{\n    display: none;/);
});

test('the timeline is zoomed by its buttons and Ctrl + the wheel, around the pointer; « Voir toute la bobine » shows it whole (0.6.149)', async () => {
  const f = await setup().open();
  f.get('montage-take')[0].ondblclick();
  const zooms = () => f.get('bobine-zoom-button'),
    reel = () => f.get('bobine-reel')[0];
  assert.deepEqual(zooms().map(control => [control.attributes['aria-label'], control.disabled]), [['Zoom arrière', true], ['Zoom avant (Ctrl + molette)', false], ['Voir toute la bobine', true]]);
  assert.deepEqual([f.get('bobine-reel-inner')[0].style['--zoom'], reel().dataset.zoomed], ['1', 'false']);
  zooms()[1].onclick();
  assert.deepEqual([f.ui.state().zoom, f.get('bobine-reel-inner')[0].style['--zoom'], reel().dataset.zoomed], [1.5, '1.5', 'true']);
  assert.deepEqual(zooms().map(control => control.disabled), [false, false, false]);
  // Ctrl + the wheel: in or out by a quarter; without Ctrl, zoomed, it scrolls from side to side.
  const wheel = (deltaY, ctrlKey) => {
    const seen = { deltaY, ctrlKey, clientX: 500, prevented: false, preventDefault() { this.prevented = true; } };
    reel().onwheel(seen);
    return seen.prevented;
  };
  assert.equal(wheel(-100, true), true);
  assert.equal(f.ui.state().zoom, 1.88);
  wheel(100, true);
  assert.equal(f.ui.state().zoom, 1.5);
  const before = f.ui.state().scrolled;
  assert.equal(wheel(120, false), true);
  assert.equal(f.ui.state().scrolled, before + 120);
  // Never beyond sixteen times; whole again, it is not scrolled.
  for (let turn = 0; turn < 12; turn++) zooms()[1].onclick();
  assert.deepEqual([f.ui.state().zoom, zooms()[1].disabled], [16, true]);
  zooms()[2].onclick();
  assert.deepEqual([f.ui.state().zoom, f.ui.state().scrolled, reel().dataset.zoomed], [1, 0, 'false']);
  // Not zoomed, the wheel is the page's.
  assert.equal(wheel(120, false), false);
  // Its scroll is kept when the timeline is drawn again.
  zooms()[1].onclick();
  reel().scrollLeft = 300;
  reel().onscroll();
  f.plans()[0].onclick();
  assert.deepEqual([reel().scrollLeft, f.ui.state().scrolled], [300, 300]);
  // (And when the whole page is drawn again: another kind of takes shown.)
  f.get('montage-filter')[1].onclick();
  assert.equal(reel().scrollLeft, 300);
});

test('a hole of the bobine is black in the preview; the empty bobine shows its Éclipse (0.6.149)', async () => {
  const f = await setup().open();
  const [frame] = f.get('montage-frame'),
    [blank, picture, video] = frame.children;
  assert.deepEqual([frame.dataset.hole, blank.hidden], ['false', false]);
  f.get('montage-take')[1].ondblclick();
  // The clip of three seconds dragged to two seconds in: a hole before it.
  f.press(f.plans()[0], 100);
  f.pointer.move(300);
  f.pointer.up();
  assert.deepEqual([f.ui.state().montage.plans[0].at, f.said('montage-clock-total')], [2, [' / 05.00']]);
  f.ui.seek(1);
  assert.deepEqual([frame.dataset.hole, blank.hidden, picture.hidden, video.hidden, frame.children[3].textContent], ['true', true, true, true, '']);
  f.ui.seek(2.5);
  assert.deepEqual([frame.dataset.hole, video.hidden, video.currentTime], ['false', false, 0.5]);
});

test('photos dragged to their track become takes to create, each against the edge of its take, listed in « À créer » (0.6.142, 0.6.149)', async () => {
  const f = await setup({ extra: photos(), create: async () => null }).open();
  const carry = at => f.get('montage-take')[at].ondragstart({ dataTransfer: { setData() {} } }),
    pins = () => laid(f).map(pin => [pin.className, pin.style.left ?? null, pin.style.right ?? null, pin.attributes['aria-label']]);
  // An image is taken there; a clip or a sound is not.
  carry(2);
  const over = event(0);
  f.photos().ondragover(over);
  carry(0);
  const refused = event(0);
  f.photos().ondragover(refused);
  assert.deepEqual([over.prevented, refused.prevented], [true, false]);
  lay(f);
  assert.deepEqual(f.plans().map(piece => [piece.className, piece.children[0].textContent]), [['montage-piece is-todo', ''], ['montage-piece is-todo', '']]);
  assert.deepEqual(f.lengths(), ['05.00 s', '02.00 s']);
  // The start photo against the left edge of its take, an end photo against the right edge of its own
  // (seven seconds: the timeline shows twenty).
  assert.deepEqual(pins(), [
    ['montage-photo is-start', '0%', null, 'Image de début, prise de 00.00 à 05.00'],
    ['montage-photo is-end', null, 'calc(75% + 2px)', 'Image de fin, prise de 00.00 à 05.00'],
    ['montage-photo is-end', null, 'calc(65% + 2px)', 'Image de fin, prise de 05.00 à 07.00'],
  ]);
  assert.deepEqual(laid(f).map(pin => [pin.style.backgroundImage, pin.textContent]), [['url("/thumb/3")', 'Début'], ['url("/thumb/5")', 'Fin'], ['url("/thumb/6")', 'Fin']]);
  // (0.6.152) Its empty place beside them: the start of the second.
  assert.deepEqual(find(f.root, 'is-slot').map(slot => slot.attributes['aria-label']), ['Image de début, prise de 05.00 à 07.00 : glissez une image ici']);
  // No film while a take is to create: said in the menu of « Exporter » (0.6.154, capture 91).
  const [go] = f.get('montage-export');
  assert.equal(go.disabled, false);
  go.onclick();
  assert.deepEqual(f.get('bobine-export-item').map(item => [item.attributes['aria-disabled'] ?? null, item.dataset.tip ?? null]), [
    ['true', '2 prises sont encore à créer'],
    ['true', 'Aucune prise n’est encore créée'],
  ]);
  go.onclick();
  // « À créer »: a line for each, in the order of the bobine. (0.6.149) The second does not go on from
  // the first: a clip of its own, towards its photo.
  assert.deepEqual(f.lines(), [
    ['00.00 → 05.00', '', 'Nouvelle prise · images de début et de fin', ''],
    ['05.00 → 07.00', '', 'Nouvelle prise · image de fin', ''],
  ]);
  // The last laid is the one chosen: its line says it, its bar is above it.
  assert.deepEqual([f.get('bobine-line').map(line => line.attributes['aria-pressed']), f.popLabels()], [['false', 'true'], ['Retirer l’image de fin', 'Retirer de la bobine (Suppr)']]);
  assert.deepEqual([f.go(), f.goMain().disabled], ['Créer', true]);
  // Written in its line: « À créer » stays under the hand, the take shows its text, the button counts.
  const [panel] = f.get('bobine-create'),
    field = f.get('bobine-line-words')[1];
  f.write(1, 'Il regarde la mer.');
  assert.deepEqual([f.get('bobine-create')[0], f.get('bobine-line-words')[1], f.ui.state().montage.plans[1].todo.prompt], [panel, field, 'Il regarde la mer.']);
  assert.deepEqual([find(f.plans()[1], 'montage-piece-kind')[0].textContent, f.go()], ['Il regarde la mer.', 'Créer 1 prise']);
  // A line chosen chooses its take and brings the head to it.
  f.get('bobine-line')[0].onclick({ target: f.get('bobine-line')[0] });
  assert.deepEqual([f.ui.state().chosen, f.ui.state().head], [f.ui.state().montage.plans[0].id, 0]);
  f.write(0, 'Il lève les yeux.');
  assert.deepEqual([f.go(), f.goMain().disabled], ['Créer 2 prises', false]);
  // Its length by its right edge, within what a clip can be; it has no left edge to pull. (Fifty
  // pixels a second: its end, at 7 s, is at 350.)
  assert.deepEqual(find(f.plans()[1], 'montage-grip').map(grip => grip.className), ['montage-grip is-end']);
  f.press(find(f.plans()[1], 'montage-grip')[0], 350);
  f.pointer.move(425);
  f.pointer.up();
  assert.deepEqual([f.ui.state().montage.plans[1].to, f.lines()[1][0]], [3.5, '05.00 → 08.50']);
  // A photo clicked chooses its take; one taken off from its bar leaves the other.
  laid(f)[0].onclick();
  assert.deepEqual([f.ui.state().chosen, f.popLabels()], [f.ui.state().montage.plans[0].id, ['Retirer l’image de début', 'Retirer l’image de fin', 'Retirer de la bobine (Suppr)']]);
  f.button('Retirer l’image de fin').onclick();
  assert.deepEqual(pins().map(pin => pin[3]), ['Image de début, prise de 00.00 à 05.00', 'Image de fin, prise de 05.00 à 08.50']);
  // A clip dropped there is no photo: said, nothing changed. All of it is kept, as any change.
  carry(0);
  f.photos().ondrop(event(100));
  assert.equal(f.notices.at(-1), 'Seule une image se pose en début ou en fin de prise.');
  assert.equal(f.plans().length, 2);
  await f.later();
  assert.equal(f.saves().at(-1).body.montage.plans[1].todo.prompt, 'Il regarde la mer.');
});

test('« Créer 1 prise » asks the Studio for the clip, shows it being made, and the take to create becomes its take (0.6.142, 0.6.149)', async () => {
  const asked = [];
  let answer = null;
  const f = await setup({
    extra: photos(),
    create: (wanted, hooks) => {
      asked.push({ wanted: structuredClone(wanted), hooks });
      return new Promise((resolve, reject) => (answer = { resolve, reject }));
    },
  }).open();
  lay(f);
  f.write(0, 'Il lève les yeux.');
  assert.deepEqual([f.go(), f.goMain().disabled], ['Créer 1 prise', false]);
  f.goMain().onclick();
  await settle();
  // Kept first, then asked as the Studio asks a clip: its text, its length, the format of the bobine, its two photos, at its size.
  assert.equal(f.saves().length, 1);
  assert.deepEqual(asked[0].wanted, {
    verb: 'create_video',
    args: { prompt: 'Il lève les yeux.', intention: INTENTION, duration: 5, format: '16:9', start_image: { output: id(3) }, end_image: { output: id(5) } },
    size: FILM,
    // (0.6.181) And where its take goes: the server keeps it with the take (a page reloaded meanwhile).
    place: placeOf(f, 0),
  });
  // Being made: said on the take, in its line, in the button that fills, in the preview (what the engine shows, blurred).
  // (0.6.200) How far it is, in the button alone (check of 21/11, overload, problem 2: « 40 % » four times).
  asked[0].hooks.onProgress('Étape 3 sur 8', 0.4, '/preview/a.jpg');
  const [frame] = f.get('montage-frame'),
    [, picture, , caption] = frame.children;
  assert.deepEqual([f.plans()[0].className, f.names()[0], find(f.root, 'montage-piece-bar-done')[0].style.width], ['montage-piece is-todo is-making', 'En cours', '40%']);
  assert.deepEqual([f.lines()[0][1], f.get('bobine-line')[0].dataset.state], ['En cours', 'making']);
  assert.deepEqual([f.go(), f.goMain().disabled, f.get('bobine-go-fill')[0].style.width], ['1 sur 1 · 40 %', true, '40%']);
  assert.deepEqual([picture.src, picture.hidden, caption.textContent, frame.dataset.busy], ['/preview/a.jpg', false, 'En cours', 'true']);
  // (0.6.159, capture 87) No text over what is being made: it covered the frame, under « EN COURS ».
  const [words] = find(frame, 'montage-frame-words');
  assert.deepEqual([words.hidden, words.textContent], [true, '']);
  // Nothing else is changed meanwhile: not exported, not another bobine, not another format, no text.
  assert.deepEqual([f.get('montage-export')[0].disabled, f.get('montage-pick')[0].disabled, f.get('montage-format')[0].disabled, f.get('bobine-line-words')[0].disabled], [true, true, true, true]);
  f.plans()[1].onkeydown({ key: 'Delete' });
  assert.deepEqual([f.plans().length, f.notices.at(-1)], [2, 'Des prises sont en cours de création : attendez la fin, ou arrêtez.']);
  // Made (the Studio has read the takes of the project again): the take to create is the take made;
  // what touches it follows its length (0.6.149).
  f.runs.push(made(50, 121));
  answer.resolve(f.runs.at(-1));
  await settle();
  assert.deepEqual([f.plans()[0].className, f.names()[0], f.lengths()[0]], ['montage-piece', 'Prise 50', '05.04 s']);
  assert.deepEqual([f.ui.state().making, f.ui.state().filling, f.get('bobine-line').length], [null, null, 1]);
  // (0.6.159, capture 88) Made, it has no photo any more: none is left above it on the track of the photos.
  assert.deepEqual(f.ui.state().montage.plans[0], { id: f.ui.state().montage.plans[0].id, at: 0, kind: 'video', from: 0, to: 5.042, frame: 'fit', volume: 1, source: { conversationId: C, runId: id(50), output: 0 } });
  assert.deepEqual(laid(f).map(pin => pin.dataset.plan), [f.ui.state().montage.plans[1].id]);
  assert.deepEqual([f.saves().at(-1).body.montage.plans[0].source.runId, f.ui.state().montage.plans[1].at], [id(50), 5.042]);
  // (0.6.149) The second is a clip of its own, towards its photo: nothing of the first is asked for it.
  assert.deepEqual([f.plans()[1].className, f.names()[1], f.lines()[0][2]], ['montage-piece is-todo', '', 'Nouvelle prise · image de fin']);
  f.write(0, 'Il regarde la mer.');
  f.goMain().onclick();
  await settle();
  assert.deepEqual(asked[1].wanted.args, { prompt: 'Il regarde la mer.', intention: INTENTION, duration: 2, format: '16:9', end_image: { output: id(6) } });
  // Refused by the engine: said in its line, in amber; the take is still to create and can be tried again.
  answer.reject(new Error('Mémoire vidéo insuffisante.'));
  await settle();
  assert.deepEqual([f.lines(), f.get('bobine-line')[0].dataset.state], [[['05.04 → 07.04', 'Échec', 'Nouvelle prise · image de fin', 'Mémoire vidéo insuffisante.']], 'failed']);
  assert.deepEqual([f.plans()[1].className, f.names()[1], f.ui.state().making, f.go(), f.goMain().disabled], ['montage-piece is-todo is-failed', 'Échec', null, 'Créer 1 prise', false]);
  // Its suite pulled from the end of the take made (fifty pixels a second: 5,04 s is at 252): the
  // continuation itself, whose file holds the take first; the take after it goes later.
  f.press(find(f.plans()[0], 'montage-grip')[1], 252);
  f.pointer.move(352);
  f.pointer.up();
  assert.deepEqual([f.names(), f.lines().map(line => line.slice(0, 3))], [['Prise 50', '↳ Suite', 'Échec'], [['05.04 → 07.04', '', 'Suite de la prise 50'], ['07.04 → 09.04', 'Échec', 'Nouvelle prise · image de fin']]]);
  f.write(0, 'Il se retourne.');
  // Both are made, one after the other: the suite first, as the Studio prolongs a clip.
  assert.equal(f.go(), 'Créer 2 prises');
  f.goMain().onclick();
  await settle();
  // (0.6.181) A suite: its take holds the video it goes on from, and is shown from the end of that one.
  assert.deepEqual(asked[2].wanted, { verb: 'extend_video', args: { prompt: 'Il se retourne.', intention: INTENTION, duration: 2, source: { output: id(50) } }, size: FILM, place: placeOf(f, 1, 5.042) });
  f.runs.push(made(51, 49, { continuation: { overlapFrames: 9, sourceFrames: 121, newFrames: 40 } }));
  answer.resolve(f.runs.at(-1));
  await settle();
  await settle();
  assert.deepEqual([f.ui.state().montage.plans[1].from, f.ui.state().montage.plans[1].to, f.names()[1], f.lengths()[1], f.ui.state().montage.plans[2].at], [5.042, 6.708, 'Prise 51', '01.67 s', 6.708]);
  // The other could not begin, nothing coming back from `create` (the Studio now refuses with its reason,
  // 0.6.175: see below): said in its line.
  assert.deepEqual(asked[3].wanted.args.end_image, { output: id(6) });
  answer.resolve(null);
  await settle();
  assert.deepEqual(f.lines()[0].slice(1), ['Échec', 'Nouvelle prise · image de fin', 'La création n’a pas pu commencer.']);
  // Taken out, every take is made: the film can be exported.
  f.plans()[2].onkeydown({ key: 'Delete' });
  assert.equal(f.get('montage-export')[0].disabled, false);
});

test('a take to create whose images are gone says which, in the words of the Bobine: « image de début », « image de fin » (0.6.190)', async () => {
  // (0.6.190, capture 104) « Image » in the Bobine, no longer « Photo ». (0.6.198) Its track too (IMAGES); the
  // data keep their keys (`photos`).
  const photo = n => ({ conversationId: C, runId: id(n), output: 0 }),
    asked = [],
    create = async wanted => (asked.push(wanted), null),
    stored = (prompt, photos) => ({
      schemaVersion: 1, id: id(960), name: 'Le phare', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
      plans: [{ id: id(961), kind: 'video', todo: { prompt }, from: 0, to: 5, frame: 'fit', volume: 1, photos }],
    }),
    reasons = f => f.lines().map(line => line[3]);
  // Its two images taken out of the project since (the takes 42 and 43): « Créer » says which; nothing is asked.
  let f = await setup({ stored: [stored('Le phare s’allume.', { start: photo(42), end: photo(43) })], create }).open();
  await settle();
  assert.deepEqual([f.go(), f.goMain().disabled], ['Créer 1 prise', false]);
  f.goMain().onclick();
  await settle();
  assert.deepEqual(reasons(f), ['L’image de début n’est plus dans le projet.']);
  f.get('bobine-line')[0].onclick({ target: f.get('bobine-line')[0] });
  if (f.ui.state().chosen !== id(961)) f.get('bobine-line')[0].onclick({ target: f.get('bobine-line')[0] });
  assert.deepEqual(f.popLabels().slice(0, 2), ['Retirer l’image de début', 'Retirer l’image de fin']);
  f.button('Retirer l’image de début').onclick();
  f.goMain().onclick();
  await settle();
  assert.deepEqual(reasons(f), ['L’image de fin n’est plus dans le projet.']);
  // Without its text, Moodix AI would write it from its image, gone too: said in the same words.
  f = await setup({ stored: [stored('', { start: photo(42) })], create, write: async () => ({ prompt: 'Le phare s’allume.' }) }).open();
  await settle();
  assert.deepEqual([f.go(), f.goMain().disabled], ['Créer 1 prise', false]);
  f.goMain().onclick();
  await settle();
  assert.deepEqual(reasons(f), ['Moodix AI n’a rien à regarder : posez une image de début ou de fin, ou écrivez ce qui se passe.']);
  assert.equal(asked.length, 0);
});

test('a photo laid above a video cuts it there: its end is greyed until the new clip is made (0.6.142, 0.6.148)', async () => {
  const f = await setup({ extra: photos() }).open();
  const carry = at => f.get('montage-take')[at].ondragstart({ dataTransfer: { setData() {} } });
  f.get('montage-take')[0].ondblclick();
  // Three seconds into a clip of five: kept up to there, the two that follow will be replaced.
  carry(2);
  f.photos().ondrop(event(300));
  assert.deepEqual(f.plans().map(piece => [piece.className, piece.children[0].textContent, piece.style.backgroundImage]), [
    ['montage-piece', 'Prise 1', 'url("/thumb/1")'],
    ['montage-piece is-todo is-replacing', 'Sera remplacé', 'url("/thumb/1")'],
  ]);
  assert.deepEqual([f.lengths(), laid(f).map(pin => [pin.className, pin.style.left])], [['03.00 s', '02.00 s'], [['montage-photo is-start', '30%']]]);
  assert.deepEqual(f.lines(), [['03.00 → 05.00', '', 'Nouvelle prise · image de début', '']]);
  // In the preview, a take to create is the photo it starts on, veiled; without one, the empty frame.
  const [frame] = f.get('montage-frame'),
    [blank, picture, video, caption] = frame.children;
  f.ui.seek(4);
  assert.deepEqual([picture.src, picture.hidden, video.hidden, caption.textContent, frame.dataset.todo], ['/media/3', false, true, 'À créer', 'true']);
  assert.deepEqual(f.popLabels(), ['Retirer l’image de début', 'Retirer, et rendre sa fin à la vidéo']);
  f.button('Retirer l’image de début').onclick();
  f.ui.seek(4);
  assert.deepEqual([blank.hidden, picture.hidden, caption.textContent], [false, true, 'À créer']);
  // (0.6.149) Without its photo it is a clip of its own, from its text: it does not go on from the video.
  f.write(0, 'Il plonge.');
  f.get('bobine-line')[0].onclick({ target: f.get('bobine-line')[0] });
  assert.deepEqual(f.lines(), [['03.00 → 05.00', '', 'Nouvelle prise', '']]);
  // Without a creation here, nothing can be created; taken out, the video has its end back.
  assert.deepEqual([f.go(), f.goMain().disabled], ['Créer 1 prise', true]);
  f.button('Retirer, et rendre sa fin à la vidéo').onclick();
  assert.deepEqual([f.names(), f.lengths(), f.get('bobine-line').length], [['Prise 1'], ['05.00 s'], 0]);
  // Too near the end of the video, nothing would be replaced: said, nothing changed.
  carry(2);
  f.photos().ondrop(event(450));
  assert.match(f.notices.at(-1), /^Posez l’image plus tôt/);
  assert.equal(f.plans().length, 1);
  // (0.6.466, relecture du lot 7, n° 1) And the track Images at rest again, as after a drop taken: no longer lit as while
  // the image was carried, its new take at the end gone.
  assert.deepEqual([f.photos().dataset.carrying, f.get('is-new').length], ['false', 0]);
});

test('a take whose small picture has just been made shows it on the timeline at once (0.6.142)', async () => {
  // (Seen on the card, 20/11: the take just created was black on the timeline until the next change,
  // its tile showing its picture beside. The picture is made from the tile of the take, once its clip is read.)
  const fresh = take(9, 'video', { parameters: { frames: 48, fps: 24 }, outputs: [{ take: 9, originalUrl: '/media/9' }] });
  const f = await setup({ extra: [fresh], thumbnail: async (api, record) => void (record.outputs[0].thumbUrl = '/thumb/9') }).open();
  const tile = () => f.get('montage-take').find(item => item.dataset.id === id(9));
  tile().ondblclick();
  assert.deepEqual([f.plans().length, f.plans()[0].style.backgroundImage], [1, undefined]);
  const [panel] = f.get('bobine-create');
  tile().querySelectorAll('VIDEO')[0].onloadeddata();
  await settle();
  assert.equal(f.plans()[0].style.backgroundImage, 'url("/thumb/9")');
  // (Only the timeline is drawn again: what is being written in « À créer » stays under the hand.)
  assert.equal(f.get('bobine-create')[0], panel);
  // A take that is on no take of the bobine draws nothing again.
  const other = take(10, 'video', { parameters: { frames: 48, fps: 24 }, outputs: [{ take: 10, originalUrl: '/media/10' }] });
  const g = await setup({ extra: [other], thumbnail: async (api, record) => void (record.outputs[0].thumbUrl = '/thumb/10') }).open();
  const lane = g.lanes()[0];
  g.get('montage-take').find(item => item.dataset.id === id(10)).querySelectorAll('VIDEO')[0].onloadeddata();
  await settle();
  assert.equal(g.lanes()[0], lane);
});

test('the end of a video pulled beyond its take shows its suite to create, joined to it (0.6.143, 0.6.149)', async () => {
  // (Maquette M6, his words of 20/11: « s'il déroule la vidéo plus loin que sa durée d'origine, on lui
  // montre implicitement que ça va continuer sa vidéo (et ça déplace les images ou vidéos vers la droite) ».)
  // (Eight seconds of takes: twenty on 2000 pixels, a second is 100.)
  const f = await setup({ extra: photos(), create: async () => null, width: 2000 }).open();
  for (const at of [0, 2]) f.get('montage-take')[at].ondblclick();
  const grips = () => find(f.root, 'montage-grip'),
    plans = () => f.ui.state().montage.plans,
    look = () => f.plans().map(piece => [piece.className, piece.children[0].textContent, find(piece, 'montage-piece-length')[0].textContent, piece.style.left, piece.style.width]);
  assert.deepEqual(grips().map(grip => grip.className), ['montage-grip is-start', 'montage-grip is-end', 'montage-grip is-end']);
  // The end of the video, at 500 pixels. A little beyond the end of its
  // take: the whole take, nothing more, the hand can stop there.
  f.press(grips()[1], 500);
  f.pointer.move(540);
  assert.deepEqual([plans().length, plans()[0].to, f.get('montage-tip').length], [2, 5, 0]);
  // Four seconds beyond: its suite to create, right after it; the image comes later in the bobine. (0.6.459, Bobine
  // Pro, B01) Two pixels between them, as between two takes; its length without « + »: « ↳ SUITE » says it goes on.
  f.pointer.move(900);
  assert.deepEqual(look(), [
    ['montage-piece', 'Prise 1', '05.00 s', '0%', 'calc(25% - 2px)'],
    ['montage-piece is-todo is-suite', '↳ Suite', '04.00 s', '25%', 'calc(20% - 2px)'],
    ['montage-piece', 'Prise 3', '03.00 s', '45%', 'calc(15% - 2px)'],
  ]);
  assert.equal(f.plans()[1].dataset.joined, 'true');
  // (0.6.155) Nothing said over the ruler: « 04.00 s » on the take says it. The video stays the one in hand.
  assert.equal(f.get('montage-tip').length, 0);
  assert.equal(f.ui.state().chosen, plans()[0].id);
  // Pulled back within the take: gone, as if nothing had been asked.
  f.pointer.move(450);
  assert.deepEqual([plans().length, plans()[0].to, f.get('montage-tip').length], [2, 4.5, 0]);
  // Beyond again, and let go: the suite is chosen, what happens next is written in its line.
  f.pointer.move(700);
  f.pointer.up();
  assert.deepEqual([plans().length, plans()[0].to, plans()[1].to, f.ui.state().chosen === plans()[1].id, f.get('montage-tip').length], [3, 5, 2, true, 0]);
  assert.deepEqual([f.lines(), f.popLabels()], [[['05.00 → 07.00', '', 'Suite de la prise 1', '']], ['Retirer de la bobine (Suppr)']]);
  await f.later();
  assert.deepEqual(f.saves().at(-1).body.montage.plans.map(plan => [Boolean(plan.todo), plan.to]), [[false, 5], [true, 2], [false, 3]]);
  // It has its suite: the edge of the video stops at the end of its take, the suite has its own edge.
  f.press(grips()[1], 500);
  f.pointer.move(800);
  f.pointer.up();
  assert.deepEqual(plans().map(plan => plan.to), [5, 2, 3]);
  f.press(grips()[2], 700);
  f.pointer.move(850);
  f.pointer.up();
  assert.deepEqual([plans().map(plan => plan.to), f.lengths()[1]], [[5, 3.5, 3], '03.50 s']);
  // Towards an end photo it is a new clip, from the last image of the video: said as it is.
  f.get('montage-take')[4].ondragstart({ dataTransfer: { setData() {} } });
  // (The bobine is 11,5 s long now, still twenty shown: 7,5 s, on the second half of the suite.)
  f.photos().ondrop(event(750));
  assert.deepEqual([f.plans()[1].className, f.lines()[0][2]], ['montage-piece is-todo is-suite', 'Suite de la prise 1 · image de fin']);
  // Taken out: the bobine as it was.
  f.button('Retirer de la bobine (Suppr)').onclick();
  assert.deepEqual(look(), [
    ['montage-piece', 'Prise 1', '05.00 s', '0%', 'calc(25% - 2px)'],
    ['montage-piece', 'Prise 3', '03.00 s', '25%', 'calc(15% - 2px)'],
  ]);
  // Neither an image nor a take to create is continued by its edge: the edge of an image is its length.
  f.press(grips()[2], 800);
  f.pointer.move(1000);
  f.pointer.up();
  assert.deepEqual(plans().map(plan => [plan.kind, plan.to]), [['video', 5], ['image', 5]]);
  // (Nothing after the video: its suite, and still nothing said over the ruler.)
  const alone = await setup().open();
  alone.get('montage-take')[0].ondblclick();
  alone.press(find(alone.root, 'montage-grip')[1], 500);
  alone.pointer.move(900);
  assert.deepEqual([alone.said('montage-tip'), alone.ui.state().montage.plans.length], [[], 2]);
  alone.pointer.up();
  assert.equal(alone.ui.state().chosen, alone.ui.state().montage.plans[1].id);
});

test('when LTX 2.5 is here, every take of the bobine is asked to it by its name, its model said in its line (0.6.151)', async () => {
  // (His answer of 20/11, « Oui, LTX 2.5 »: on the card, a take drawn of 1,90 s had gone to MiniMax
  // H3 Omni, the model the server prefers, which made 5,17 s of it in 201 s.)
  const asked = [],
    foreseen = [];
  const f = await setup({
    modelFor: verb => (['create_video', 'extend_video'].includes(verb) ? 'ltx-25' : null),
    create: wanted => (asked.push(structuredClone(wanted)), new Promise(() => {})),
    estimate: async wanted => (foreseen.push(structuredClone(wanted)), { workflowName: 'LTX 2.5' }),
  }).open();
  f.get('montage-take')[0].ondblclick();
  // A suite pulled from the video (ten seconds shown on 1000 pixels), then a take laid in the void
  // after it by a click (twenty seconds shown now).
  f.press(find(f.root, 'montage-grip')[1], 500);
  f.pointer.move(700);
  f.pointer.up();
  await f.later();
  f.lanes()[0].onclick({ clientX: 600, target: f.lanes()[0] });
  f.write(0, 'Il se retourne.');
  f.write(1, 'La brume se lève.');
  await settle();
  // Both asked by its name, the suite and the new take, to know their model as to make them.
  assert.deepEqual(foreseen.map(wanted => [wanted.verb, wanted.args.workflow]), [['extend_video', 'ltx-25'], ['create_video', 'ltx-25']]);
  assert.deepEqual(f.lines().map(line => [line[1], line[2]]), [['LTX 2.5', 'Suite de la prise 1'], ['LTX 2.5', 'Nouvelle prise']]);
  f.goMain().onclick();
  await settle();
  assert.deepEqual(asked[0], { verb: 'extend_video', args: { prompt: 'Il se retourne.', intention: INTENTION, duration: 2, workflow: 'ltx-25', source: { output: id(1) } }, size: FILM, place: placeOf(f, 1, 5) });
  // Without it, nothing is named: the server chooses, as for any creation.
  const g = await setup({ create: wanted => (asked.push(structuredClone(wanted)), new Promise(() => {})) }).open();
  g.lanes()[0].onclick({ clientX: 300, target: g.lanes()[0] });
  g.write(0, 'La brume se lève.');
  g.goMain().onclick();
  await settle();
  assert.equal('workflow' in asked.at(-1).args, false);
});

test('a take longer than its model makes is cut live in equal parts; « Créer » counts each and makes them one after the other (0.6.152)', async () => {
  // (Capture 74. LTX 2.5 makes 10,04 s of a clip, 9,67 s of a continuation.)
  const asked = [],
    answers = [];
  const f = await setup({
    extra: [made(7, 120)],
    modelFor: () => 'ltx-25',
    longestFor: verb => ({ create_video: 10.04, extend_video: 9.67 })[verb],
    create: wanted => (asked.push(structuredClone(wanted)), new Promise((resolve, reject) => answers.push({ resolve, reject }))),
  }).open();
  f.get('montage-take')[4].ondblclick();
  // The end of the video of five seconds pulled beyond it (ten seconds shown on 1000 pixels): within
  // what a continuation makes at once, one suite; further, cut live in two equal parts.
  f.press(find(f.root, 'montage-grip')[1], 500);
  f.pointer.move(1400);
  assert.deepEqual([f.ui.state().montage.plans[1].to, find(f.plans()[1], 'bobine-part').length], [9, 0]);
  // (0.6.465) Made at once, it says its own length, not that of parts.
  assert.deepEqual([f.plans()[1].dataset.parts, find(f.plans()[1], 'bobine-part-time').length], [undefined, 0]);
  f.pointer.move(1600);
  assert.deepEqual(find(f.plans()[1], 'bobine-part').map(cut => [cut.textContent, cut.style.left]), [['↳ Suite', '50%']]);
  assert.deepEqual(
    [f.plans()[1].dataset.parts, find(f.plans()[1], 'bobine-part-time').map(time => time.textContent)],
    ['2', ['05.50 s', '05.50 s']],
  );
  f.pointer.up();
  // One line for it, one text: « 2 × 05.50 s »; the button counts each part.
  assert.deepEqual([f.lines(), f.said('bobine-line-parts')], [[['05.00 → 16.00', '', 'Suite de la prise 7', '']], ['2 × 05.50 s']]);
  f.write(0, 'Il marche vers la mer.');
  assert.equal(f.go(), 'Créer 2 prises');
  f.goMain().onclick();
  await settle();
  // The first part: a continuation of the video, half of it, asked to LTX 2.5.
  assert.deepEqual(asked[0], { verb: 'extend_video', args: { prompt: 'Il marche vers la mer.', intention: INTENTION, duration: 5.5, workflow: 'ltx-25', source: { output: id(7) } }, size: FILM, place: placeOf(f, 1, 5) });
  assert.deepEqual([f.go(), f.names()], ['1 sur 2', ['Prise 7', 'En cours']]);
  // Made: the part is its take, what is left a suite of it, still to the same end; asked in its turn.
  // (0.6.181) Its record says its place, as the server keeps it. The page that asked lays it itself, once:
  // the takes read again before it is handed back, or after, lay nothing more (what is left of the take
  // keeps its id: laid twice, its first part was its second too).
  f.runs.push({ ...made(60, 252, { continuation: { overlapFrames: 9, sourceFrames: 120, newFrames: 132 } }), createdAt: '2026-11-20T03:05:00.000Z', bobine: asked[0].place });
  f.ui.refreshed();
  assert.deepEqual([f.names(), f.ui.state().montage.plans.length], [['Prise 7', 'En cours'], 2]);
  answers[0].resolve(f.runs.at(-1));
  await settle();
  await settle();
  f.ui.refreshed();
  assert.deepEqual(f.ui.state().montage.plans.map(plan => [plan.at, plan.from, plan.to, Boolean(plan.todo)]), [[0, 0, 5, false], [5, 5, 10.5, false], [10.5, 0, 5.5, true]]);
  assert.deepEqual([f.lines().map(line => line.slice(0, 3)), f.said('bobine-line-parts'), f.go()], [[['10.50 → 16.00', 'En cours', 'Suite de la prise 60']], [], '2 sur 2']);
  assert.deepEqual(asked[1].args, { prompt: 'Il marche vers la mer.', intention: INTENTION, duration: 5.5, workflow: 'ltx-25', source: { output: id(60) } });
  assert.deepEqual(asked[1].place, placeOf(f, 2, 10.5));
  f.runs.push(made(61, 384, { continuation: { overlapFrames: 9, sourceFrames: 252, newFrames: 132 } }));
  answers[1].resolve(f.runs.at(-1));
  await settle();
  await settle();
  assert.deepEqual([f.names(), f.get('bobine-line').length, f.ui.state().filling, f.ui.state().montage.plans.map(plan => [plan.from, plan.to])], [['Prise 7', 'Prise 60', 'Prise 61'], 0, null, [[0, 5], [5, 10.5], [10.5, 16]]]);
});

test('a photo carried lights up the places where it can go; it goes in the one it is dropped on, never shared (0.6.152)', async () => {
  // (Captures 77 et 79: « tous les emplacements où elle peut aller s'allument […] ; les photos déjà
  // posées s'entourent, on peut les remplacer », « jamais partagées ».)
  const f = await setup({ extra: photos() }).open();
  f.get('montage-take')[0].ondblclick();
  // A suite pulled from the video (5 to 7 s), then a take drawn right after it, touching it (7 to 11 s;
  // twenty seconds shown on 1000 pixels).
  f.press(find(f.root, 'montage-grip')[1], 500);
  f.pointer.move(700);
  f.pointer.up();
  await f.later();
  f.pressVoid(352);
  f.pointer.move(550);
  f.pointer.up();
  await f.later();
  const [, suite, drawn] = f.ui.state().montage.plans.map(plan => plan.id),
    carry = at => f.get('montage-take')[at].ondragstart({ dataTransfer: { setData() {} } }),
    put = (target, plan) => {
      const over = { ...event(0), stopPropagation() {} };
      target.ondragover(over);
      assert.deepEqual([over.prevented, target.dataset.over], [true, 'true'], plan);
      target.ondrop({ ...event(0), stopPropagation() {} });
    },
    slot = (plan, side) => find(f.root, 'is-slot').find(item => item.dataset.plan === plan && item.className.includes('is-' + side));
  assert.deepEqual(f.ui.state().montage.plans.map(plan => plan.at), [0, 5, 7]);
  // Its empty places, always shown: the end of the suite (a suite has no start photo), the start and the end of the other.
  assert.deepEqual(find(f.root, 'is-slot').map(item => [item.className, item.dataset.plan]), [
    ['montage-photo is-end is-slot', suite],
    ['montage-photo is-start is-slot', drawn],
    ['montage-photo is-end is-slot', drawn],
  ]);
  assert.deepEqual([f.photos().dataset.carrying, f.get('is-new').length], ['false', 0]);
  // A photo carried lights them up, with a place at the end of the bobine to begin a new take; a clip does not.
  carry(2);
  assert.deepEqual([f.photos().dataset.carrying, f.get('is-new').map(item => item.style.left)], ['true', ['calc(55% + 2px)']]);
  assert.equal(f.get('is-new')[0].attributes['aria-label'], 'Une nouvelle prise, qui part de cette image, à la fin de la bobine');
  f.get('montage-take')[2].ondragend();
  carry(0);
  assert.deepEqual([f.photos().dataset.carrying, f.get('is-new').length], ['false', 0]);
  f.get('montage-take')[0].ondragend();
  // Dropped in the end of the suite, then in the start of the other: side by side at 7 s, each its own
  // take's, the end at the left of the instant, the start at its right.
  carry(2);
  put(slot(suite, 'end'), 'suite');
  carry(4);
  put(slot(drawn, 'start'), 'drawn');
  const photosOf = () => f.ui.state().montage.plans.map(plan => [plan.photos?.start?.runId ?? null, plan.photos?.end?.runId ?? null]);
  assert.deepEqual(photosOf(), [[null, null], [null, id(3)], [id(5), null]]);
  assert.deepEqual(laid(f).map(pin => [pin.dataset.plan, pin.style.left ?? null, pin.style.right ?? null]), [[suite, null, 'calc(65% + 2px)'], [drawn, '35%', null]]);
  assert.equal(f.ui.state().chosen, drawn);
  // Dropped on a photo laid: it replaces it.
  carry(5);
  put(laid(f).find(pin => pin.dataset.plan === drawn), 'replaced');
  assert.deepEqual(photosOf()[2], [id(6), null]);
  // On the place at the end of the bobine: a new take, which starts on it.
  carry(2);
  put(f.get('is-new')[0], 'new');
  assert.deepEqual(f.ui.state().montage.plans.at(-1), { id: f.ui.state().chosen, kind: 'video', todo: { prompt: '' }, from: 0, to: 5, frame: 'fit', volume: 1, at: 11, photos: { start: { conversationId: C, runId: id(3), output: 0 } } });
  // Nothing carried, nothing laid.
  slot(drawn, 'end').ondrop({ ...event(0), stopPropagation() {} });
  assert.deepEqual(photosOf()[2], [id(6), null]);
});

// (0.6.144, 0.6.149) « Créer n prises »: his three photos, laid in 0.6.146 and kept without instants: a take
// to create between two photos, then one that goes on from it towards a third. Read again in 0.6.149, it is
// a suite (public/montage-model.mjs `placed`): it still waits for the first, and starts on its last image.
async function series({ times = { workflowName: 'LTX 2.5' }, texts = ['Il lève les yeux.', 'Il regarde la mer.'], estimate = null, write = null, downloads = null, more = {} } = {}) {
  const asked = [],
    foreseen = [],
    answers = [],
    photo = n => ({ conversationId: C, runId: id(n), output: 0 }),
    old = {
      schemaVersion: 1, id: id(950), name: 'Le pêcheur', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
      plans: [
        { id: id(951), kind: 'video', todo: { prompt: texts[0] }, from: 0, to: 5, frame: 'fit', volume: 1, photos: { start: photo(3), end: photo(5) } },
        { id: id(952), kind: 'video', todo: { prompt: texts[1] }, from: 0, to: 2, frame: 'fit', volume: 1, photos: { end: photo(6) } },
      ],
    };
  const f = await setup({
    stored: [old],
    extra: photos(),
    ...more,
    ...(write ? { write } : {}),
    ...(downloads ? { downloads } : {}),
    create: (wanted, hooks) => {
      asked.push({ wanted: structuredClone(wanted), hooks });
      return new Promise((resolve, reject) => answers.push({ resolve, reject }));
    },
    estimate: async wanted => {
      foreseen.push(structuredClone(wanted));
      if (estimate) return estimate(wanted);
      if (times instanceof Error) throw times;
      return structuredClone(times);
    },
  }).open();
  // (What the server says of the models: « À créer » is drawn again with it.)
  await settle();
  await settle();
  return { f, asked, foreseen, answers };
}

test('« Créer 2 prises » makes them at once, one after the other, in the order of the bobine; the model of each is said in its line (0.6.144, 0.6.148)', async () => {
  // (On the card, 20/11, a suite went to a model nobody had named. The model is said in its line before
  // anything is made; no agreement apart any more, no time: « À créer » is the list, the button does it.)
  const { f, asked, foreseen, answers } = await series();
  // Its model asked to the server once for each kind of take, never for its text: here the first, from a
  // photo to a photo (the second goes on from it: asked once the first is made).
  const shape = { prompt: 'Prise.', intention: INTENTION, duration: 5, format: '16:9', start_image: { output: id(3) }, end_image: { output: id(5) } };
  assert.deepEqual(foreseen, [{ verb: 'create_video', args: shape, size: FILM }]);
  assert.deepEqual(f.lines().map(line => line[1]), ['LTX 2.5', '']);
  assert.deepEqual([f.go(), f.goMain().disabled, asked.length], ['Créer 2 prises', false, 0]);
  f.goMain().onclick();
  await settle();
  // The first is asked as a hand asks it; the second waits its turn.
  assert.deepEqual(asked.map(item => item.wanted), [{ ...foreseen[0], args: { ...foreseen[0].args, prompt: 'Il lève les yeux.' }, place: placeOf(f, 0) }]);
  assert.deepEqual([f.names(), f.lines().map(line => line[1]), f.go(), f.get('bobine-go-fill')[0].style.width], [['En cours', 'En attente'], ['En cours', 'En attente'], '1 sur 2', '0%']);
  // Pause and stop beside it (capture 87: two bars, a square); nothing else is offered meanwhile, not
  // even the small bar of the take being made.
  assert.deepEqual([f.button('Mettre en pause après cette prise').hidden, Boolean(f.button('Arrêter'))], [false, true]);
  assert.deepEqual([f.button('Mettre en pause après cette prise').children[0].className, f.button('Arrêter').children[0].className], ['icon-pause', 'icon-stop']);
  assert.deepEqual([f.ui.state().chosen, f.get('montage-pop').length], [f.ui.state().montage.plans[0].id, 0]);
  assert.deepEqual([f.get('montage-export')[0].disabled, f.get('montage-pick')[0].disabled, f.get('montage-format')[0].disabled], [true, true, true]);
  // Its progress: in the button, which fills (half of the first of two: a quarter). (0.6.200) « En cours » alone on
  // the take and in its line: the figure once.
  asked[0].hooks.onProgress('Étape 4 sur 8', 0.5);
  assert.deepEqual([f.names()[0], f.lines()[0][1], f.go(), f.get('bobine-go-fill')[0].style.width], ['En cours', 'En cours', '1 sur 2 · 50 %', '25%']);
  f.plans()[1].onkeydown({ key: 'Delete' });
  assert.deepEqual([f.plans().length, f.notices.at(-1)], [2, 'Des prises sont en cours de création : attendez la fin, ou arrêtez.']);
  // The first made: the second is asked in its turn, from the last image of the first.
  f.runs.push(made(50, 121));
  answers[0].resolve(f.runs.at(-1));
  await settle();
  await settle();
  // (0.6.152) As a continuation of it that arrives on its photo.
  assert.deepEqual([asked[1].wanted.verb, asked[1].wanted.args], ['extend_video', { prompt: 'Il regarde la mer.', intention: INTENTION, duration: 2, end_image: { output: id(6) }, source: { output: id(50) } }]);
  assert.deepEqual([f.names(), f.lines().map(line => line[1]), f.go(), f.get('bobine-go-fill')[0].style.width], [['Prise 50', 'En cours'], ['En cours'], '2 sur 2', '50%']);
  // The second made: all of it is made; « Exporter » and the fil are back.
  f.runs.push(made(51, 49));
  answers[1].resolve(f.runs.at(-1));
  await settle();
  await settle();
  assert.deepEqual([f.ui.state().filling, f.get('bobine-line').length, f.go(), f.goMain().disabled], [null, 0, 'Créer', true]);
  assert.deepEqual([f.get('montage-export')[0].disabled, f.get('montage-pick')[0].disabled, f.names()], [false, false, ['Prise 50', 'Prise 51']]);
});

test('the creation is paused after the take being made, stopped at once, and ends on a refusal (0.6.144, 0.6.148)', async () => {
  let { f, asked, answers } = await series();
  f.goMain().onclick();
  await settle();
  // Pause asked: the take being made goes to its end.
  f.button('Mettre en pause après cette prise').onclick();
  assert.deepEqual([f.go(), f.button('Mettre en pause après cette prise').disabled], ['1 sur 2 · pause demandée', true]);
  f.runs.push(made(50, 121));
  answers[0].resolve(f.runs.at(-1));
  await settle();
  await settle();
  assert.deepEqual([asked.length, f.ui.state().filling.stage, f.go(), f.goMain().disabled, f.button('Mettre en pause après cette prise').hidden], [1, 'paused', 'Reprendre · 1 sur 2', false, true]);
  assert.deepEqual(f.lines().map(line => line[1]), ['En attente']);
  // In pause the bobine is still the one being created.
  f.plans()[1].onkeydown({ key: 'Delete' });
  assert.equal(f.notices.at(-1), 'La création est en pause : reprenez-la ou arrêtez-la avant de modifier la bobine.');
  // « Reprendre »: the second, in its turn. Stopped: the creation is stopped on the card, nothing is said to have failed.
  f.goMain().onclick();
  await settle();
  assert.deepEqual([asked.length, f.go()], [2, '2 sur 2']);
  f.button('Arrêter').onclick();
  assert.equal(f.halted(), 1);
  answers[1].reject(new Error('Génération arrêtée.'));
  await settle();
  await settle();
  assert.deepEqual([f.ui.state().filling, f.ui.state().failed.size, f.names(), f.lines().map(line => line[3]), f.go()], [null, 0, ['Prise 50', '↳ Suite'], [''], 'Créer 1 prise']);
  // Stopped while in pause: nothing to stop on the card, the creation ends there.
  ({ f, asked, answers } = await series());
  f.goMain().onclick();
  await settle();
  f.button('Mettre en pause après cette prise').onclick();
  f.runs.push(made(50, 121));
  answers[0].resolve(f.runs.at(-1));
  await settle();
  await settle();
  f.button('Arrêter').onclick();
  assert.deepEqual([f.halted(), asked.length, f.ui.state().filling, f.go()], [0, 1, null, 'Créer 1 prise']);
  // Refused by the engine: said in its line, and the take after it is not asked.
  ({ f, asked, answers } = await series());
  f.goMain().onclick();
  await settle();
  answers[0].reject(new Error('Mémoire vidéo insuffisante.'));
  await settle();
  await settle();
  assert.deepEqual([asked.length, f.ui.state().filling, f.names(), f.go()], [1, null, ['Échec', '↳ Suite'], 'Créer 2 prises']);
  assert.deepEqual(f.lines().map(line => [line[1], line[3]]), [['Échec', 'Mémoire vidéo insuffisante.'], ['', '']]);
  // A bobine is not taken out under a take being created: its take would have no bobine to go to.
  f.goMain().onclick();
  await settle();
  f.pick('remove');
  f.button('Supprimer').onclick();
  await settle();
  assert.deepEqual([f.notices.at(-1), f.calls.some(call => call.route === 'montages/remove')], ['Une prise est en cours de création : attendez sa fin, ou arrêtez-la.', false]);
  // Leaving the page ends a creation in pause.
  ({ f, answers } = await series());
  f.goMain().onclick();
  await settle();
  f.button('Mettre en pause après cette prise').onclick();
  f.runs.push(made(50, 121));
  answers[0].resolve(f.runs.at(-1));
  await settle();
  await settle();
  await f.ui.leave();
  assert.equal(f.ui.state().filling, null);
});

test('what cannot be created is said in its line and left aside, and what goes on from it with it (0.6.144, 0.6.148)', async () => {
  // The first without its text, the second going on from it: nothing to create.
  let { f } = await series({ texts: ['', 'Il regarde la mer.'] });
  assert.deepEqual([f.go(), f.goMain().disabled], ['Créer', true]);
  assert.deepEqual(f.lines().map(line => line[3]), ['', 'Elle continue la prise d’avant, qui ne peut pas être créée.']);
  // The model of the first is not on this computer: its name in amber in its line, said once above the
  // button (capture 89); the second, which goes on from it, is left aside with it.
  ({ f } = await series({ times: { workflowName: 'LTX 2.5', missing: true } }));
  assert.deepEqual(f.lines().map(line => [line[1], line[3]]), [['LTX 2.5', ''], ['', 'Elle continue la prise d’avant, qui ne peut pas être créée.']]);
  assert.deepEqual(f.said('bobine-missing'), ['LTX 2.5 n’est pas sur cet ordinateur.']);
  assert.equal(f.get('bobine-line-right')[0].dataset.missing, 'true');
  assert.deepEqual([f.go(), f.goMain().disabled], ['Créer', true]);
  await f.ui.createAll();
  assert.equal(f.ui.state().filling, null);
  // The server cannot say (its engine busy): no model said, the takes can be created all the same.
  ({ f } = await series({ times: new Error('Le serveur ne répond pas.') }));
  assert.deepEqual([f.lines().map(line => line[1]), f.go()], [['', ''], 'Créer 2 prises']);
  // One take ready, one left aside without its text.
  ({ f } = await series({ texts: ['Il lève les yeux.', ''] }));
  assert.deepEqual([f.go(), f.lines().map(line => line[3])], ['Créer 1 prise', ['', '']]);
});

// (0.6.146) What Moodix AI is asked to write, each request answered by hand: [{ wanted, signal, resolve, reject }].
function pen() {
  const pens = [];
  return {
    pens,
    write: (wanted, { signal }) => new Promise((resolve, reject) => pens.push({ wanted: structuredClone(wanted), signal, resolve, reject })),
  };
}

test('the Éclipse has Moodix AI write the takes to create that have no text, from their photos; nothing is made (0.6.146, 0.6.148)', async () => {
  // (His words of 20/11: he lays photos, « et le modèle s'occupe de combler les trous ». In the Bobine
  // the Éclipse is the third part of the button of « À créer ».)
  let { pens, write } = pen();
  let { f, asked } = await series({ texts: ['', ''], write });
  const agent = () => f.get('bobine-go-agent')[0];
  assert.deepEqual([agent().disabled, agent().attributes['aria-label'], agent().children[0].className], [false, 'Moodix AI écrit ce qui se passe dans les prises sans texte', 'icon-eclipse']);
  agent().onclick();
  await settle();
  // The first: from its photo to its photo, for its length.
  assert.deepEqual(pens[0].wanted, { verb: 'create_video', seconds: 5, start: { output: id(3) }, end: { output: id(5) } });
  // (0.6.153, capture 86: in its field, its model still at the right of its line.)
  assert.deepEqual([f.names(), f.plans()[0].className, f.lines()[0][1], f.said('bobine-line-writing')], [['Moodix AI écrit', '↳ Suite'], 'montage-piece is-todo is-writing', 'LTX 2.5', ['Moodix AI écrit']]);
  // At work: it says so; it can be stopped; nothing else is offered meanwhile.
  assert.deepEqual([agent().className, agent().disabled, f.said('bobine-halt'), f.goMain().disabled, f.get('montage-pick')[0].disabled], ['bobine-go-part bobine-go-agent is-thinking', true, ['Arrêter'], true, true]);
  f.plans()[1].onkeydown({ key: 'Delete' });
  assert.deepEqual([f.plans().length, f.notices.at(-1)], [2, 'Moodix AI écrit les prises : attendez la fin, ou arrêtez l’écriture.']);
  // Written: the second goes on from the photo the first arrives on, with what happens before it.
  pens[0].resolve({ prompt: '  An old fisherman lifts his eyes.  ' });
  await settle();
  assert.deepEqual(pens[1].wanted, { verb: 'create_video', seconds: 2, start: { output: id(5) }, end: { output: id(6) }, previous: 'An old fisherman lifts his eyes.' });
  assert.deepEqual(f.names(), ['', 'Moodix AI écrit']);
  pens[1].resolve({ prompt: 'He looks at the sea.' });
  for (let turn = 0; turn < 4; turn++) await settle();
  // Both written in their lines and kept; nothing is made: « Créer 2 prises » does it.
  assert.deepEqual([f.get('bobine-line-words').map(field => field.value), f.saves().at(-1).body.montage.plans[1].todo.prompt], [['An old fisherman lifts his eyes.', 'He looks at the sea.'], 'He looks at the sea.']);
  assert.deepEqual([f.ui.state().writing, asked.length, f.go(), f.goMain().disabled, agent().className, agent().disabled], [null, 0, 'Créer 2 prises', false, 'bobine-go-part bobine-go-agent', true]);
  // While they are created, the pause and the stop take the place of the Éclipse (capture 87).
  f.goMain().onclick();
  await settle();
  assert.deepEqual([f.get('bobine-go-agent').length, f.get('bobine-go-part').map(part => part.attributes['aria-label'])], [0, ['Mettre en pause après cette prise', 'Arrêter']]);
  // What the user wrote is left as it is: only the take without text is written, the other is its story before.
  ({ pens, write } = pen());
  ({ f } = await series({ texts: ['Il lève les yeux.', ''], write }));
  agent().onclick();
  await settle();
  assert.deepEqual([pens.length, pens[0].wanted.previous], [1, 'Il lève les yeux.']);
  pens[0].resolve({ prompt: 'He looks at the sea.' });
  for (let turn = 0; turn < 4; turn++) await settle();
  assert.deepEqual(f.ui.state().montage.plans.map(plan => plan.todo.prompt), ['Il lève les yeux.', 'He looks at the sea.']);
  // Every take written already: nothing for it to do.
  ({ pens, write } = pen());
  ({ f } = await series({ write }));
  assert.equal(agent().disabled, true);
  await f.ui.askAgent();
  assert.equal(pens.length, 0);
  // Without Moodix AI at hand (no `write`): no Éclipse.
  ({ f } = await series());
  assert.equal(f.get('bobine-go-agent').length, 0);
});

test('what Moodix AI cannot write is said; its writing is stopped at once, and ends with the page (0.6.146, 0.6.148)', async () => {
  // Refused (a chat model that does not see images): said with the take, which is left to the user.
  let { pens, write } = pen();
  let { f } = await series({ texts: ['', ''], write });
  const agent = () => f.get('bobine-go-agent')[0];
  agent().onclick();
  await settle();
  pens[0].reject(new Error('Ce modèle de chat ne voit pas les images : écrivez vous-même ce qui se passe dans cette prise.'));
  for (let turn = 0; turn < 3; turn++) await settle();
  assert.deepEqual([f.said('montage-status'), pens.length, f.ui.state().writing], [['Prise de 00.00 à 05.00 non écrite : Ce modèle de chat ne voit pas les images : écrivez vous-même ce qui se passe dans cette prise.'], 1, null]);
  assert.deepEqual([f.ui.state().montage.plans.map(plan => plan.todo.prompt), agent().disabled], [['', ''], false]);
  // An answer with nothing in it is no text.
  agent().onclick();
  await settle();
  pens[1].resolve({ prompt: '   ' });
  for (let turn = 0; turn < 3; turn++) await settle();
  assert.deepEqual(f.said('montage-status'), ['Prise de 00.00 à 05.00 non écrite : Moodix AI n’a rien écrit.']);
  // « Arrêter » while the second is written: its request is let go; what is written stays.
  ({ pens, write } = pen());
  ({ f } = await series({ texts: ['', ''], write }));
  agent().onclick();
  await settle();
  pens[0].resolve({ prompt: 'An old fisherman lifts his eyes.' });
  await settle();
  f.button('Arrêter').onclick();
  assert.deepEqual([pens[1].signal.aborted, f.halted()], [true, 0]);
  pens[1].reject(Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' }));
  for (let turn = 0; turn < 3; turn++) await settle();
  // (0.6.155) Stopped by the hand: nothing said in the fil.
  assert.deepEqual([f.said('montage-status'), f.ui.state().montage.plans.map(plan => plan.todo.prompt)], [[''], ['An old fisherman lifts his eyes.', '']]);
  // Leaving the page lets its request go; its answer, late, writes nothing.
  ({ pens, write } = pen());
  ({ f } = await series({ texts: ['', ''], write }));
  agent().onclick();
  await settle();
  await f.ui.leave();
  assert.deepEqual([pens[0].signal.aborted, f.ui.state().writing], [true, null]);
  pens[0].resolve({ prompt: 'Too late.' });
  await settle();
  assert.deepEqual(f.ui.state().montage.plans.map(plan => plan.todo.prompt), ['', '']);
  // The suite of a video: the end of that video, the words of a suite, what its take shows before.
  ({ pens, write } = pen());
  const g = await setup({ create: async () => null, write }).open();
  g.get('montage-take')[0].ondblclick();
  g.press(find(g.root, 'montage-grip')[1], 500);
  g.pointer.move(700);
  g.pointer.up();
  g.get('bobine-go-agent')[0].onclick();
  await settle();
  assert.deepEqual(pens[0].wanted, { verb: 'extend_video', seconds: 2, start: { output: id(1), frame: 'last' }, previous: 'Prise 1' });
  pens[0].reject(new Error('non'));
  await settle();
  // A take with nothing to look at (no photo, nothing before it) is left to the user, and that is said.
  ({ pens, write } = pen());
  ({ f } = await series({ texts: ['', ''], write }));
  f.plans()[1].onkeydown({ key: 'Delete' });
  f.plans()[0].onclick();
  if (f.ui.state().chosen !== f.ui.state().montage.plans[0].id) f.plans()[0].onclick();
  f.button('Retirer l’image de début').onclick();
  f.button('Retirer l’image de fin').onclick();
  assert.equal(f.ui.state().montage.plans[0].photos, undefined);
  agent().onclick();
  for (let turn = 0; turn < 4; turn++) await settle();
  assert.deepEqual([pens.length, f.said('montage-status'), f.ui.state().writing], [0, ['Moodix AI n’a rien à regarder : posez une image de début ou de fin, ou écrivez vous-même.'], null]);
});

test('the wand: what has a text is enriched by Moodix AI, one take after another, until Échap; Ctrl+Z gives the text back (0.6.153)', async () => {
  // (Captures 84 et 85: « tout ce qui peut être enrichi s'entoure […] ; ce qui est sous la baguette se
  // remplit, des deux côtés à la fois. Un clic l'enrichit […]. Le mode reste ouvert […] jusqu'à Échap ou
  // un nouveau clic sur la baguette. Ctrl+Z revient au texte d'avant. Un texte vide n'est pas enrichissable. »)
  const asked = [],
    signals = [];
  let answer = null;
  const f = await setup({
    extra: photos(),
    create: async () => null,
    write: () => new Promise(() => {}),
    enrich: (wanted, { signal }) => (asked.push(structuredClone(wanted)), signals.push(signal), new Promise((resolve, reject) => (answer = { resolve, reject }))),
  }).open();
  lay(f);
  const wand = () => f.get('bobine-go-wand')[0],
    agent = () => f.get('bobine-go-agent')[0],
    lines = () => f.get('bobine-line'),
    key = (name, more = {}) => f.root.onkeydown({ key: name, target: { tagName: 'DIV' }, preventDefault() {}, ...more });
  // Between « Créer » and the Éclipse; nothing to enrich without a text: greyed, until a text is written.
  assert.deepEqual(f.get('bobine-go')[0].children.map(part => part.className), ['bobine-go-main', 'bobine-go-part bobine-go-wand', 'bobine-go-part bobine-go-agent']);
  assert.deepEqual([wand().attributes['aria-label'].split(' :')[0], wand().attributes['aria-pressed'], wand().disabled], ['Enrichir', 'false', true]);
  f.write(0, 'Il lève les yeux.');
  assert.equal(wand().disabled, false);
  wand().onclick();
  assert.deepEqual([f.ui.state().wand, f.root.dataset.wand, wand().attributes['aria-pressed'], agent().disabled], [true, 'true', 'true', true]);
  // What can be enriched is said so, in « À créer » and on the track; under the pointer, both together.
  assert.deepEqual([lines().map(line => line.dataset.enrichable), f.plans().map(piece => piece.dataset.enrichable)], [['true', 'false'], ['true', 'false']]);
  lines()[0].onpointerenter();
  assert.deepEqual([lines()[0].dataset.linked, f.plans()[0].dataset.linked, f.plans()[1].dataset.linked], ['true', 'true', undefined]);
  lines()[0].onpointerleave();
  assert.equal(f.plans()[0].dataset.linked, 'false');
  // A click: Moodix AI details it, as the wand of the Studio does (its verb: a new take); meanwhile it
  // says so, and nothing else is enriched or created.
  lines()[0].onclick({ target: lines()[0] });
  // (0.6.589, « Enrichissement intelligent ») With its start and end images: the text agrees with them.
  assert.deepEqual(asked, [
    {
      prompt: 'Il lève les yeux.',
      verb: 'create_video',
      inputs: [
        { role: 'start_image', source: { output: '00000003-0000-4000-8000-000000000000' } },
        { role: 'end_image', source: { output: '00000005-0000-4000-8000-000000000000' } },
      ],
    },
  ]);
  assert.deepEqual([lines()[0].dataset.state, f.said('bobine-line-writing'), f.get('bobine-line-words')[0].disabled, f.goMain().disabled, f.plans()[0].dataset.enriching], ['enriching', ['Moodix AI enrichit'], true, true, 'true']);
  f.plans()[0].onclick();
  assert.equal(asked.length, 1);
  answer.resolve({ prompt: '  Gros plan : il lève lentement les yeux vers la mer, lumière d’aube.  ' });
  await settle();
  assert.equal(f.ui.state().montage.plans[0].todo.prompt, 'Gros plan : il lève lentement les yeux vers la mer, lumière d’aube.');
  // It lights up a moment, on both sides; the wand is still in the hand.
  assert.deepEqual([lines()[0].dataset.lit, f.plans()[0].dataset.lit, f.ui.state().wand], ['true', 'true', true]);
  await f.later();
  assert.deepEqual([lines()[0].dataset.lit, f.plans()[0].dataset.lit], [undefined, undefined]);
  // An empty text is not enriched: said; a take on the track is enriched by a click too.
  lines()[1].onclick({ target: lines()[1] });
  assert.deepEqual([asked.length, f.notices.at(-1)], [1, 'Un texte vide ne s’enrichit pas : écrivez d’abord ce qui se passe.']);
  f.plans()[0].onclick();
  assert.equal(asked.length, 2);
  answer.reject(new Error('Le moteur n’est pas prêt.'));
  await settle();
  assert.deepEqual([f.notices.at(-1), f.ui.state().montage.plans[0].todo.prompt, f.ui.state().enrichingId], ['Texte non enrichi : Le moteur n’est pas prêt.', 'Gros plan : il lève lentement les yeux vers la mer, lumière d’aube.', null]);
  // Échap puts the wand down, heard by the page wherever the keys are (a click with the wand takes
  // no focus): a click on a line chooses it again.
  f.pageKey('Escape');
  assert.deepEqual([f.ui.state().wand, f.root.dataset.wand], [false, 'false']);
  f.pageKey('Escape');
  assert.equal(f.ui.state().wand, false);
  lines()[1].onclick({ target: lines()[1] });
  assert.deepEqual([asked.length, f.ui.state().chosen], [2, f.ui.state().montage.plans[1].id]);
  // (0.6.154) Ctrl+Z, « Annuler »: the text of before; Ctrl+Maj+Z, « Rétablir »: the enriched one again.
  // Not in a field being typed in: its own text comes back there.
  const prompt = () => f.ui.state().montage.plans[0].todo.prompt,
    enriched = 'Gros plan : il lève lentement les yeux vers la mer, lumière d’aube.';
  f.pageKey('z', { ctrlKey: true });
  assert.equal(prompt(), 'Il lève les yeux.');
  f.pageKey('z', { ctrlKey: true, shiftKey: true });
  assert.equal(prompt(), enriched);
  f.pageKey('z', { ctrlKey: true, target: { tagName: 'TEXTAREA' } });
  assert.equal(prompt(), enriched);
  wand().onclick();
  lines()[0].onclick({ target: lines()[0] });
  answer.resolve({ prompt: 'Plan large : il lève les yeux.' });
  await settle();
  f.write(0, 'Plan large : il lève les yeux, puis sourit.');
  // Written since: « Annuler » takes back what was written, then the enrichment.
  f.pageKey('z', { ctrlKey: true });
  assert.equal(prompt(), 'Plan large : il lève les yeux.');
  f.pageKey('y', { ctrlKey: true });
  assert.equal(prompt(), 'Plan large : il lève les yeux, puis sourit.');
  // Written meanwhile (its field is greyed, the text changed all the same): the user's text stays.
  assert.equal(f.ui.state().wand, true);
  lines()[0].onclick({ target: lines()[0] });
  assert.equal(f.ui.state().enrichingId, f.ui.state().montage.plans[0].id);
  f.write(0, 'Il sourit.');
  answer.resolve({ prompt: 'Gros plan : il sourit.' });
  await settle();
  assert.equal(f.ui.state().montage.plans[0].todo.prompt, 'Il sourit.');
  f.write(0, 'Plan large : il lève les yeux, puis sourit.');
  // A click on the wand puts it down too. Leaving the page puts it down and lets go of the enrichment asked.
  wand().onclick();
  assert.equal(f.ui.state().wand, false);
  wand().onclick();
  lines()[0].onclick({ target: lines()[0] });
  await f.ui.leave();
  assert.deepEqual([f.ui.state().wand, f.ui.state().enrichingId, signals.at(-1).aborted], [false, null, true]);
  answer.resolve({ prompt: 'Trop tard.' });
  await settle();
  assert.equal(f.ui.state().montage.plans[0].todo.prompt, 'Plan large : il lève les yeux, puis sourit.');
  // Without Moodix AI at hand: no wand.
  const bare = await setup({ create: async () => null }).open();
  assert.equal(bare.get('bobine-go-wand').length, 0);
});

test('while Moodix AI writes, its field says it and « Arrêter » is at the left of the button (0.6.153)', async () => {
  // (Capture 86.)
  const { write } = pen();
  const { f } = await series({ texts: ['', ''], write });
  f.get('bobine-go-agent')[0].onclick();
  await settle();
  assert.deepEqual(f.get('bobine-foot')[0].children.map(part => part.className), ['bobine-halt', 'bobine-go']);
  assert.deepEqual([f.said('bobine-line-writing'), f.lines()[0][1]], [['Moodix AI écrit'], 'LTX 2.5']);
});

test('a model missing is downloaded from « À créer » at once, as in Paramètres › Modèles: its line, its figures, « Arrêter »; « À créer » keeps its lines (0.6.155)', async () => {
  // (Capture 89 and his relecture of 20/11: « Le clic doit lancer le téléchargement tout de suite, sans
  // ouvrir la carte du chat. […] le bouton garde sa place : un trait d'avancée, « 3,4 / 20,0 GO » en mono
  // et « Arrêter ». Les licences sont au survol du bouton. »)
  const GB = 1024 ** 3,
    free = [{ file: 'ltx-2.5-int8.safetensors', size: 20 * GB, license: { name: 'Apache 2.0' } }],
    offer = { workflowId: 'ltx', files: free, bytes: 20 * GB, left: 20 * GB, needsToken: false, page: '' };
  let answer = { workflowName: 'LTX 2.5', missing: offer };
  const job = { state: 'idle' },
    asked = [],
    downloads = (route, body) => {
      asked.push(body === undefined ? [route] : [route, body]);
      if (route === 'downloads/start') Object.assign(job, { state: 'running', workflowId: 'ltx', name: 'LTX 2.5', received: 0, total: 20 * GB });
      if (route === 'downloads/cancel') job.state = 'cancelled';
      return structuredClone(route === 'downloads' ? { job } : job);
    };
  const { f } = await series({ estimate: () => structuredClone(answer), downloads });
  // Said once above the button; « Télécharger · 20,0 Go » in the place of « Créer », its licences under the pointer.
  assert.deepEqual([f.said('bobine-missing'), f.get('bobine-line-right')[0].dataset.missing], [['LTX 2.5 n’est pas sur cet ordinateur.'], 'true']);
  const fetch = () => f.get('bobine-go-download')[0];
  assert.deepEqual([fetch().textContent, fetch().title, f.get('bobine-go')[0].children.length, f.get('bobine-go-wand').length], ['Télécharger · 20,0 Go', 'Licence : Apache 2.0. En téléchargeant, vous l’acceptez.', 1, 0]);
  // (A download of it under way elsewhere was looked for, once.)
  assert.deepEqual(asked, [['downloads']]);
  // The click: downloaded at once, nothing opened; the lines stay, the button keeps its place.
  fetch().onclick();
  await settle();
  assert.deepEqual(asked.at(-1), ['downloads/start', { id: 'ltx' }]);
  assert.deepEqual([f.get('missing-card').length, f.get('bobine-line').length, fetch().disabled, fetch().dataset.state, fetch().textContent], [0, 2, true, 'running', '0 / 20,0 Go']);
  assert.deepEqual([f.said('bobine-halt'), f.said('bobine-missing')], [['Arrêter'], ['LTX 2.5 n’est pas sur cet ordinateur.']]);
  // As it comes: its line and its figures, the panel not drawn again (a text being written stays in the hand).
  const field = f.get('bobine-line-words')[0];
  job.received = 3.4 * GB;
  await f.later({ ms: 1000 });
  assert.deepEqual([fetch().textContent, find(fetch(), 'bobine-go-fill')[0].style.width, f.get('bobine-line-words')[0]], ['3,4 / 20,0 Go', '17%', field]);
  // « Arrêter »: stopped, what is left of it asked again with the models.
  f.get('bobine-halt')[0].onclick();
  await settle();
  assert.deepEqual(asked.at(-1), ['downloads/cancel', {}]);
  offer.left = 16.6 * GB;
  await f.later({ ms: 1000 });
  await settle();
  await settle();
  assert.deepEqual([f.ui.state().downloading, fetch().textContent, f.said('bobine-halt')], [null, 'Télécharger · 16,6 Go', []]);
  // Downloaded to its end: the models asked again, « Créer » is back.
  fetch().onclick();
  await settle();
  job.state = 'done';
  answer = { workflowName: 'LTX 2.5' };
  await f.later({ ms: 1000 });
  await settle();
  await settle();
  assert.deepEqual([f.ui.state().downloading, f.get('bobine-go-download').length, f.go(), f.said('bobine-missing')], [null, 0, 'Créer 2 prises', []]);
});

test('a licence with conditions is read in « À créer » before the download, accepted or refused; refusals and other downloads are said (0.6.155)', async () => {
  const GB = 1024 ** 3,
    files = [{ file: 'ltx-2.5-int8.safetensors', size: 20 * GB, license: { name: 'LTX-2 Community License', url: 'https://example.test/ltx', limits: 'Pas pour un concurrent.', restricted: true } }],
    offer = { workflowId: 'ltx', files, bytes: 20 * GB, left: 20 * GB, needsToken: false, page: '' };
  const job = { state: 'idle' },
    asked = [];
  let refuse = '';
  const downloads = (route, body) => {
    asked.push([route, body]);
    if (route === 'downloads/start') {
      if (refuse) throw new Error(refuse);
      Object.assign(job, { state: 'running', workflowId: 'ltx', name: 'LTX 2.5', received: 0, total: 20 * GB });
    }
    return structuredClone(route === 'downloads' ? { job } : job);
  };
  const { f } = await series({ times: { workflowName: 'LTX 2.5', missing: offer }, downloads });
  const fetch = () => f.get('bobine-go-download')[0];
  assert.equal(fetch().title, 'Licence : LTX-2 Community License (à conditions). En téléchargeant, vous l’acceptez.');
  // The click shows it, in the place of the sentence; the lines stay; nothing is asked yet.
  fetch().onclick();
  await settle();
  assert.deepEqual([asked.filter(([route]) => route === 'downloads/start').length, f.get('license-block').length, f.said('license-head'), f.said('bobine-missing'), f.get('bobine-line').length], [0, 1, ['À lire avant de télécharger'], [], 2]);
  assert.deepEqual([fetch().textContent, f.said('bobine-halt')], ['J’ai lu, télécharger · 20,0 Go', ['Refuser']]);
  // « Refuser »: as it was, nothing downloaded.
  f.get('bobine-halt')[0].onclick();
  assert.deepEqual([f.ui.state().downloading, f.get('license-block').length, fetch().textContent], [null, 0, 'Télécharger · 20,0 Go']);
  // Accepted: the download, with the word that it was read.
  fetch().onclick();
  fetch().onclick();
  await settle();
  assert.deepEqual([asked.at(-1), f.ui.state().downloading.stage], [['downloads/start', { id: 'ltx', accepted: true }], 'running']);
  // Another download under way: said, the button back.
  Object.assign(job, { workflowId: 'wan', name: 'Wan 2.2' });
  await f.later({ ms: 1000 });
  assert.deepEqual([f.ui.state().downloading, f.said('bobine-missing'), fetch().textContent], [null, ['Un autre téléchargement est en cours (Wan 2.2) : attendez sa fin.'], 'Télécharger · 20,0 Go']);
  // Refused by the server: said.
  refuse = 'Disque plein.';
  fetch().onclick();
  fetch().onclick();
  await settle();
  assert.deepEqual(f.said('bobine-missing'), ['Téléchargement impossible : Disque plein.']);
  // A model behind a Hugging Face account: said, the button greyed.
  const { f: g } = await series({ times: { workflowName: 'LTX 2.5', missing: { ...offer, needsToken: true, page: 'huggingface.co/Lightricks' } }, downloads });
  // (0.6.461) In a low window, in a line (moodix.css): the whole in its bubble, and for a screen reader.
  // (0.6.479) Where the token is made, said with the rest.
  const account =
      'LTX 2.5 demande un compte Hugging Face : acceptez sa licence sur huggingface.co/Lightricks avec ce compte, ' +
      'créez un jeton de lecture sur huggingface.co/settings/tokens, ' +
      'puis enregistrez votre jeton dans Paramètres › Modèles › Fichiers.',
    brief = g.get('bobine-missing-brief')[0];
  assert.deepEqual(
    [g.get('bobine-go-download')[0].disabled, g.said('bobine-missing-whole'), brief.textContent, brief.dataset.tip, brief.attributes['aria-hidden']],
    [true, [account], 'LTX 2.5 demande un compte Hugging Face.', account, 'true'],
  );
  // (0.6.479) Greyed, its bubble says why, not its licences (« En téléchargeant, vous les acceptez »).
  assert.equal(g.get('bobine-go-download')[0].title, account);
  // Its download already under way (from Paramètres › Modèles): followed here.
  Object.assign(job, { state: 'running', workflowId: 'ltx', name: 'LTX 2.5', received: 10 * GB, total: 20 * GB });
  const { f: h } = await series({ times: { workflowName: 'LTX 2.5', missing: offer }, downloads });
  await settle();
  assert.deepEqual([h.ui.state().downloading?.stage, h.get('bobine-go-download')[0].textContent], ['running', '10,0 / 20,0 Go']);
  // A model whose download nobody can say (no offer): the sentence, « Créer » greyed.
  const { f: k } = await series({ times: { workflowName: 'LTX 2.5', missing: true } });
  assert.deepEqual([k.said('bobine-missing'), k.get('bobine-go-download').length, k.go(), k.goMain().disabled], [['LTX 2.5 n’est pas sur cet ordinateur.'], 0, 'Créer', true]);
});

test('(0.6.479) a new installation: « Télécharger » of « À créer » brings the engine, said as prepared', async () => {
  // The user's choice of 27/11 (« Oui, d'un seul clic »): the engine of generation comes with the first model.
  const GB = 1024 ** 3,
    // (0.6.506) The engine as the server says it on Windows, measured on 27/11: « 2,1 Go ».
    ENGINE = preparationBytes('win32'),
    free = [{ file: 'ltx-2.5-int8.safetensors', size: 20 * GB, license: { name: 'Apache 2.0' } }],
    offer = { workflowId: 'ltx', files: free, bytes: 20 * GB, left: 20 * GB, needsToken: false, page: '' };
  offer.engine = { bytes: ENGINE };
  const job = { state: 'idle' },
    downloads = route => {
      if (route === 'downloads/start') {
        const total = 20 * GB + ENGINE;
        Object.assign(job, { state: 'running', workflowId: 'ltx', name: 'LTX 2.5', received: 0, total });
      }
      return structuredClone(route === 'downloads' ? { job } : job);
    },
    idle = route => (route === 'downloads' ? { job: { state: 'idle' } } : {});
  const { f } = await series({ times: { workflowName: 'LTX 2.5', missing: offer }, downloads });
  const fetch = () => f.get('bobine-go-download')[0],
    engine =
      'Le moteur de génération de Moodix se télécharge avec : environ 2,1 Go, une seule fois pour tous les modèles.';
  // (In a low window, what it lacks alone in a line, the whole in its bubble: two sentences took the room of
  // « À créer ».)
  assert.deepEqual(
    [fetch().textContent, f.said('bobine-missing-whole'), f.said('bobine-missing-brief')],
    [
      'Télécharger · 22,1 Go',
      ['LTX 2.5 n’est pas sur cet ordinateur. ' + engine],
      ['LTX 2.5 n’est pas sur cet ordinateur.'],
    ],
  );
  fetch().onclick();
  await settle();
  assert.equal(fetch().textContent, '0 / 22,1 Go');
  // Its files there, the engine prepared: what it does, in the place of the figures (uv does not tell its bytes).
  Object.assign(job, { received: 20 * GB, engine: 'preparing', current: 'Préparation du moteur' });
  await f.later({ ms: 1000 });
  assert.equal(fetch().textContent, 'Préparation du moteur…');
  // Behind a Hugging Face account: the engine its button counts, said once the token is there (with it, the line took
  // seven lines at 1440 × 900, and the card of « À créer » was cut).
  const gated = { ...offer, needsToken: true, page: 'huggingface.co/Lightricks' },
    { f: g } = await series({ times: { workflowName: 'LTX 2.5', missing: gated }, downloads: idle });
  assert.deepEqual(
    [g.get('bobine-go-download')[0].textContent, g.said('bobine-missing-whole')[0].endsWith(' Fichiers.')],
    ['Télécharger · 22,1 Go', true],
  );
  // Its files all here (decision of 27/11): offered as a file to download, what it lacks said, never « n’est pas sur
  // cet ordinateur ».
  const alone =
      'Les fichiers sont là : il manque le moteur de génération de Moodix, environ 2,1 Go, ' +
      'installé une seule fois pour tous les modèles.',
    whole = { workflowId: 'ltx', files: [], bytes: 0, left: 0, needsToken: false, page: '', engine: { bytes: ENGINE } },
    { f: e } = await series({ times: { workflowName: 'LTX 2.5', missing: whole }, downloads: idle });
  assert.deepEqual(
    [
      e.get('bobine-go-download')[0].textContent,
      e.get('bobine-go-download')[0].title,
      e.said('bobine-missing-whole'),
      e.said('bobine-missing-brief'),
    ],
    ['Télécharger · 2,1 Go', alone, [alone], ['Il manque le moteur de génération.']],
  );
});

test('a line of « À créer » and its take on the track light up together; a click on one brings the other in view (0.6.153)', async () => {
  // (Capture 78.)
  const f = await setup({ extra: photos(), create: async () => null }).open();
  lay(f);
  const lines = () => f.get('bobine-line'),
    seen = [];
  // Its line under the pointer: the take and its photos lit.
  lines()[0].onpointerenter();
  assert.deepEqual([f.plans()[0].dataset.linked, laid(f).filter(pin => pin.dataset.plan === f.ui.state().montage.plans[0].id).map(pin => pin.dataset.linked)], ['true', ['true', 'true']]);
  lines()[0].onpointerleave();
  // Lit still when the timeline is drawn again under the pointer (a change of the bobine).
  lines()[0].onpointerenter();
  f.root.onkeydown({ key: 'Home', target: { tagName: 'DIV' }, preventDefault() {} });
  f.get('montage-filter')[1].onclick();
  assert.deepEqual([lines()[0].dataset.linked, f.plans()[0].dataset.linked], ['true', 'true']);
  lines()[0].onpointerleave();
  // The take under the pointer: its line lit.
  f.plans()[1].onpointerenter();
  assert.deepEqual(lines().map(line => line.dataset.linked), ['false', 'true']);
  f.plans()[1].onpointerleave();
  // A click on a line chooses its take and brings it into the timeline; one on a take brings its line into the list.
  // (What is brought into view is the element drawn again after the choice.)
  Fake.prototype.scrollIntoView = function (options) {
    seen.push([String(this.className).split(' ')[0], this.dataset.id, options]);
  };
  try {
    lines()[0].onclick({ target: lines()[0] });
    assert.deepEqual([f.ui.state().chosen, seen], [f.ui.state().montage.plans[0].id, [['montage-piece', f.ui.state().montage.plans[0].id, { block: 'nearest', inline: 'nearest' }]]]);
    f.plans()[1].onclick();
    assert.deepEqual([f.ui.state().chosen, seen.at(-1)], [f.ui.state().montage.plans[1].id, ['bobine-line', f.ui.state().montage.plans[1].id, { block: 'nearest', inline: 'nearest' }]]);
  } finally {
    delete Fake.prototype.scrollIntoView;
  }
});

// ---- 0.6.154, lot 5 de la Bobine : Annuler, Rétablir, Enregistrer, Exporter à deux choix ----------------

test('« Annuler » and « Rétablir » in the fil, Ctrl+Z and Ctrl+Maj+Z: each gesture is one step (0.6.154)', async () => {
  // (Maquette : « à droite Annuler, Rétablir (Ctrl+Z, Ctrl+Maj+Z) ».)
  const f = await setup({ width: 2000 }).open();
  const [undo, redo] = f.get('bobine-step'),
    names = () => f.names(),
    step = () => [f.ui.state().past, f.ui.state().future];
  assert.deepEqual([undo.attributes['aria-label'], redo.attributes['aria-label'], redo.className, undo.disabled, redo.disabled], ['Annuler (Ctrl+Z)', 'Rétablir (Ctrl+Maj+Z)', 'bobine-step is-again', true, true]);
  // Two takes laid: two steps.
  for (const at of [0, 1]) f.get('montage-take')[at].ondblclick();
  assert.deepEqual([names(), step(), f.get('bobine-step')[0].disabled], [['Prise 1', 'Prise 2'], [2, 0], false]);
  // A drag, however many moves it makes: one step.
  f.press(f.plans()[0], 100);
  for (const x of [200, 400, 700]) f.pointer.move(x);
  f.pointer.up();
  assert.deepEqual([names(), step()], [['Prise 2', 'Prise 1'], [3, 0]]);
  f.get('bobine-step')[0].onclick();
  assert.deepEqual([names(), step(), f.get('bobine-step')[1].disabled], [['Prise 1', 'Prise 2'], [2, 1], false]);
  // The keys, heard by the page; Ctrl+Y does again too.
  f.pageKey('z', { ctrlKey: true });
  assert.deepEqual([names(), step()], [['Prise 1'], [1, 2]]);
  f.pageKey('Z', { ctrlKey: true, shiftKey: true });
  assert.deepEqual([names(), step()], [['Prise 1', 'Prise 2'], [2, 1]]);
  f.pageKey('y', { ctrlKey: true });
  assert.deepEqual([names(), step(), f.get('bobine-step')[1].disabled], [['Prise 2', 'Prise 1'], [3, 0], true]);
  // Kept a moment later, as any change.
  await f.later();
  assert.deepEqual(f.saves().at(-1).body.montage.plans.map(plan => plan.source.runId), [id(2), id(1)]);
  // Not in a field being typed in, nor with Alt, nor on another page.
  f.pageKey('z', { ctrlKey: true, target: { tagName: 'INPUT' } });
  f.pageKey('z', { ctrlKey: true, altKey: true });
  f.pageKey('z', {});
  globalThis.document = { body: { dataset: { view: 'chat' } } };
  try {
    f.pageKey('z', { ctrlKey: true });
  } finally {
    delete globalThis.document;
  }
  assert.deepEqual(step(), [3, 0]);
  // Something new after a step undone: what was undone cannot come back.
  f.get('bobine-step')[0].onclick();
  f.get('montage-take')[2].ondblclick();
  assert.deepEqual([step(), f.get('bobine-step')[1].disabled], [[3, 0], true]);
  // Another bobine: nothing to undo there.
  f.pick('new');
  await settle();
  assert.deepEqual([step(), f.get('bobine-step')[0].disabled], [[0, 0], true]);
});

test('a text typed in a row is one step, a pause makes another; the volume slid is one (0.6.154)', async () => {
  const f = await setup().open();
  f.get('montage-take')[0].ondblclick();
  f.lanes()[0].onclick({ clientX: 800, target: f.lanes()[0] });
  const before = f.ui.state().past;
  assert.equal(f.get('bobine-line-words').length, 1, 'a take to create, laid by a click');
  const prompt = () => f.ui.state().montage.plans.find(plan => plan.todo).todo.prompt;
  for (const words of ['Il', 'Il lève', 'Il lève les yeux.']) f.write(0, words);
  assert.equal(f.ui.state().past, before + 1);
  await f.later({ ms: 2000 });
  f.write(0, 'Il lève les yeux vers la mer.');
  assert.equal(f.ui.state().past, before + 2);
  f.ui.undo();
  assert.equal(prompt(), 'Il lève les yeux.');
  f.ui.undo();
  assert.equal(prompt(), '');
  // The volume of a sound, slid: one step.
  f.ui.redo();
  f.ui.redo();
  f.get('montage-take')[3].ondblclick();
  const volume = f.slider('Volume');
  for (const value of [80, 50, 40]) Object.assign(volume, { value }).oninput();
  assert.deepEqual([f.ui.state().past, f.ui.state().montage.sounds[0].volume], [before + 4, 0.4]);
  f.ui.undo();
  assert.equal(f.ui.state().montage.sounds[0].volume, 0.6);
});

test('a take created is a step: undone it is to create again, the take made stays in « Prises »; nothing is undone meanwhile (0.6.154)', async () => {
  const { f, answers } = await series();
  f.write(1, 'Il regarde la mer, au loin.');
  f.goMain().onclick();
  await settle();
  // While takes are made: greyed, and refused by the keys with the reason.
  assert.deepEqual(f.get('bobine-step').map(control => control.disabled), [true, true]);
  f.pageKey('z', { ctrlKey: true });
  assert.equal(f.notices.at(-1), 'Des prises sont en cours de création : attendez la fin, ou arrêtez.');
  for (const [at, n, frames] of [[0, 50, 121], [1, 51, 49]]) {
    f.runs.push(made(n, frames));
    answers[at].resolve(f.runs.at(-1));
    await settle();
    await settle();
  }
  assert.deepEqual([f.names(), f.get('bobine-step')[0].disabled], [['Prise 50', 'Prise 51'], false]);
  // Each take made, one step: the last one is to create again, then the first.
  f.ui.undo();
  assert.deepEqual([f.names()[0], f.ui.state().montage.plans[1].todo?.prompt], ['Prise 50', 'Il regarde la mer, au loin.']);
  f.ui.undo();
  assert.equal(f.ui.state().montage.plans[0].todo?.prompt, 'Il lève les yeux.');
  assert.ok(f.said('montage-take-number').includes('Prise 50'), 'the take made stays in « Prises »');
  f.ui.redo();
  f.ui.redo();
  assert.deepEqual(f.names(), ['Prise 50', 'Prise 51']);
});

test('« Enregistrer » puts the bobine in the Archives; its point says it changed since (0.6.154)', async () => {
  // (Capture 90: « Enregistrer range la bobine dans les Archives, comme une bobine qu'on rouvre, pas comme
  // un film. Un point d'accent sur le bouton dit qu'il y a des changements pas enregistrés. »)
  const f = await setup().open();
  const save = () => f.get('bobine-save')[0];
  assert.deepEqual([save().textContent, save().children[0].className, save().disabled, save().dataset.unsaved, save().title], ['Enregistrer', 'icon-save', true, 'false', 'Posez au moins une prise pour enregistrer la bobine']);
  f.get('montage-take')[0].ondblclick();
  // (0.6.475) Never put in the Archives: no point, nothing there changed; its bubble says what it does.
  assert.deepEqual([save().disabled, save().dataset.unsaved, save().title], [false, 'false', 'Enregistrer la bobine dans les Archives']);
  await f.ui.archive();
  assert.deepEqual([f.saves().length, f.saves().at(-1).body.archive, f.saves().at(-1).body.montage.plans.length], [1, true, 1]);
  // (0.6.155) Nothing said in the fil: the point is gone.
  assert.deepEqual([save().dataset.unsaved, save().title, f.said('montage-status')], ['false', 'Enregistrer la bobine dans les Archives', ['']]);
  // Nothing waits to be kept on its own any more.
  await f.later();
  assert.equal(f.saves().length, 1);
  // A change: the point; undone, the bobine is the one in the Archives again.
  f.get('montage-take')[1].ondblclick();
  assert.equal(save().dataset.unsaved, 'true');
  await f.later();
  assert.deepEqual([f.saves().length, f.saves().at(-1).body.archive], [2, undefined]);
  f.ui.undo();
  assert.equal(save().dataset.unsaved, 'false');
  // Refused: said, and kept on its own all the same. (0.6.475) Not in the Archives: the fil says it, not the point.
  const failing = await setup({ fail: { 'montages/save': 'Disque plein.' } }).open();
  failing.get('montage-take')[0].ondblclick();
  await failing.ui.archive();
  assert.deepEqual([failing.said('montage-status'), failing.get('montage-status')[0].dataset.problem, failing.get('bobine-save')[0].dataset.unsaved], [['Non enregistrée : Disque plein.'], 'true', 'false']);
  await failing.later();
  assert.deepEqual(failing.saves().map(call => call.body.archive), [true, undefined]);
});

test('a bobine opened says whether it is the one in the Archives; what is there is never sent back (0.6.154)', async () => {
  const plan = { id: id(901), at: 0, kind: 'video', source: { conversationId: C, runId: id(1), output: 0 }, from: 0, to: 5, frame: 'fit', volume: 1 },
    body = { name: 'Le renard', format: '16:9', width: 1344, height: 768, fps: 24, plans: [plan], sounds: [] },
    stored = { schemaVersion: 1, id: id(900), ...body, archived: { at: '2026-11-20T03:00:00.000Z', ...body } },
    other = { ...stored, id: id(910), name: 'Le phare', archived: { ...stored.archived, plans: [] } };
  const f = await setup({ stored: [stored, other] }).open();
  assert.deepEqual([f.ui.state().montage.id, f.get('bobine-save')[0].dataset.unsaved, 'archived' in f.ui.state().montage], [id(900), 'false', false]);
  f.get('montage-take')[1].ondblclick();
  await f.later();
  assert.equal('archived' in f.saves().at(-1).body.montage, false);
  // Another one, changed since it was put there: its point; nothing of the one before to undo.
  f.pick(id(910));
  await settle();
  await settle();
  assert.deepEqual([f.ui.state().montage.id, f.get('bobine-save')[0].dataset.unsaved, f.ui.state().past], [id(910), 'true', 0]);
});

test('a bobine of the Archives is opened in the Bobine: at once, or once those of its project are read (0.6.154)', async () => {
  const one = { schemaVersion: 1, id: id(900), name: 'Le renard', format: '16:9', width: 1344, height: 768, fps: 24, plans: [], sounds: [] },
    two = { ...one, id: id(910), name: 'Le phare' };
  // Asked before the page is drawn: read with the others, opened in place of the last changed.
  const f = setup({ stored: [one, two] });
  f.ui.wanted(id(910));
  await f.open();
  assert.equal(f.ui.state().montage.id, id(910));
  // The page drawn: opened at once (what was open kept first).
  f.ui.wanted(id(900));
  await settle();
  await settle();
  assert.equal(f.ui.state().montage.id, id(900));
  // The page left then drawn again: opened as it is drawn.
  await f.ui.leave();
  f.ui.wanted(id(910));
  await f.open();
  await settle();
  assert.equal(f.ui.state().montage.id, id(910));
});

test('« Exporter » opens its menu: « Un seul fichier » or « Un fichier par prise », each saying where it goes (0.6.154)', async () => {
  // (Captures 90 et 91.)
  const f = await setup().open();
  for (const at of [0, 1]) f.get('montage-take')[at].ondblclick();
  const go = f.get('montage-export')[0];
  assert.deepEqual([go.attributes['aria-haspopup'], go.attributes['aria-expanded'], go.children.map(part => part.className)], ['menu', 'false', ['icon-download', '', 'icon-chevron']]);
  go.onclick();
  const [menu] = f.get('bobine-export-menu');
  assert.deepEqual([menu.attributes.role, go.attributes['aria-expanded'], f.heard('pointerdown')], ['menu', 'true', true]);
  assert.deepEqual(f.get('bobine-export-item').map(item => [find(item, 'bobine-export-name')[0].textContent, find(item, 'bobine-export-where')[0].textContent, item.attributes['aria-disabled'] ?? null]), [
    ['Un seul fichier', 'video / Sans titre.mp4', null],
    ['Un fichier par prise', 'bobines / Sans titre / 01 à 02', null],
  ]);
  assert.equal(f.focused(), f.get('bobine-export-item')[0], 'its first choice in hand');
  // Échap closes it, the focus back on « Exporter »; a click beside it too.
  menu.onkeydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert.deepEqual([f.get('bobine-export-menu').length, menu.removed, go.attributes['aria-expanded'], f.heard('pointerdown'), f.focused()], [0, true, 'false', false, go]);
  // « Un fichier par prise »: the takes made, in their folder of BOBINES.
  go.onclick();
  f.get('bobine-export-item')[1].onclick();
  await settle();
  await settle();
  // (Kept first: the server exports what is kept.)
  assert.deepEqual(f.calls.slice(-2).map(call => call.route), ['montages/save', 'montages/export-takes']);
  assert.deepEqual(f.calls.at(-1).body, { project: 'inbox', id: f.ui.state().montage.id });
  assert.deepEqual([f.said('montage-status'), f.get('bobine-export-menu').length], [['2 prises exportées · bobines / Sans titre'], 0]);
  // (0.6.155) Said a few seconds, then nothing.
  await f.later({ ms: 4000 });
  assert.deepEqual(f.said('montage-status'), ['']);
  // « Un seul fichier »: the film, as before.
  f.get('montage-export')[0].onclick();
  f.get('bobine-export-item')[0].onclick();
  await settle();
  await settle();
  assert.deepEqual([f.calls.at(-1).route, f.said('montage-status')], ['montages/export', ['Film exporté · Prise 18']]);
  // Refused: said.
  const failing = await setup({ fail: { 'montages/export-takes': 'Prise 2 : cette prise n’existe plus.' } }).open();
  failing.get('montage-take')[0].ondblclick();
  await failing.ui.exportTakes();
  assert.deepEqual([failing.said('montage-status'), failing.get('montage-status')[0].dataset.problem], [['Export impossible : Prise 2 : cette prise n’existe plus.'], 'true']);
});

test('while takes are to create, « Un seul fichier » is greyed with its reason; « Un fichier par prise » exports those made (0.6.154)', async () => {
  // (Capture 91 : « 2 prises sont encore à créer » ; « BOBINES / LE RENARD EN HIVER / 01 À 03 ».)
  const f = await setup({ extra: photos() }).open();
  f.get('montage-take')[0].ondblclick();
  lay(f);
  const go = f.get('montage-export')[0];
  assert.equal(go.disabled, false, 'never greyed but for an empty bobine');
  go.onclick();
  const [single, each] = f.get('bobine-export-item');
  assert.deepEqual([single.className, single.attributes['aria-disabled'], single.dataset.tip, each.attributes['aria-disabled'] ?? null], ['glass-menu-item bobine-export-item is-off', 'true', '2 prises sont encore à créer', null]);
  // (0.6.155) Its reason at the left of the menu: above it, it hid « Enregistrer ».
  assert.equal(single.dataset.tipSide, 'left');
  assert.equal(find(each, 'bobine-export-where')[0].textContent, 'bobines / Sans titre / 01');
  single.onclick();
  assert.equal(f.get('bobine-export-menu').length, 1, 'a choice greyed does nothing');
  assert.equal(f.focused(), each, 'the first choice that can be made in hand');
  await f.ui.exportFilm();
  assert.equal(f.calls.some(call => call.route === 'montages/export'), false);
});

test('the texts Moodix AI writes at once are one step of « Annuler » (0.6.154)', async () => {
  const { pens, write } = pen();
  const { f } = await series({ texts: ['', ''], write });
  f.get('bobine-go-agent')[0].onclick();
  await settle();
  pens[0].resolve({ prompt: 'An old fisherman lifts his eyes.' });
  await settle();
  pens[1].resolve({ prompt: 'He looks at the sea.' });
  for (let turn = 0; turn < 4; turn++) await settle();
  assert.equal(f.ui.state().past, 1);
  f.ui.undo();
  assert.deepEqual(f.ui.state().montage.plans.map(plan => plan.todo.prompt), ['', '']);
  f.ui.redo();
  assert.deepEqual(f.ui.state().montage.plans.map(plan => plan.todo.prompt), ['An old fisherman lifts his eyes.', 'He looks at the sea.']);
});

test('« Annuler » after « Renommer »: the fil says the name of before (0.6.154)', async () => {
  // (Seen in the real page, 20/11: Ctrl+Z gave the name back, the fil still said the new one.)
  const f = await setup().open();
  f.get('montage-take')[0].ondblclick();
  f.pick('rename');
  Object.assign(f.get('bobine-name')[0], { value: 'Le renard en hiver' }).onkeydown({ key: 'Enter' });
  const named = () => f.get('montage-pick')[0].children.find(option => option.selected).textContent;
  assert.equal(named(), 'Le renard en hiver');
  f.pageKey('z', { ctrlKey: true });
  assert.deepEqual([f.ui.state().montage.name, named()], ['Sans titre', 'Sans titre']);
  f.pageKey('z', { ctrlKey: true, shiftKey: true });
  assert.equal(named(), 'Le renard en hiver');
});

test('« Créer » counts every take to create: Moodix AI writes those without text first, then makes them in the series (0.6.155)', async () => {
  // (Captures 70, 73, 74: « Créer 3 prises » with a suite still without its text. His words of 20/11:
  // « Une prise sans texte n'empêche rien : Moodix AI l'écrit d'abord, comme l'Éclipse, puis la crée dans
  // la série. « Créer » n'est grisé que s'il n'y a rien à créer. »)
  const { pens, write } = pen();
  const { f, asked, answers } = await series({ texts: ['Il lève les yeux.', ''], write });
  assert.deepEqual([f.go(), f.goMain().disabled, f.lines().map(line => line[3])], ['Créer 2 prises', false, ['', '']]);
  f.goMain().onclick();
  await settle();
  assert.equal(asked.length, 1);
  f.runs.push(made(50, 121));
  answers[0].resolve(f.runs.at(-1));
  await settle();
  await settle();
  // Its turn: Moodix AI writes it from what it starts and arrives on, « MOODIX AI ÉCRIT » in its line; nothing is made meanwhile.
  assert.deepEqual([pens.length, pens[0].wanted, f.said('bobine-line-writing'), asked.length, f.go()], [1, { verb: 'extend_video', seconds: 2, start: { output: id(50), frame: 'last' }, end: { output: id(6) }, previous: 'Prise 50' }, ['Moodix AI écrit'], 1, '2 sur 2']);
  assert.deepEqual([f.get('bobine-halt').length, Boolean(f.button('Arrêter'))], [0, true], 'the stop of the series stops it');
  pens[0].resolve({ prompt: 'He looks at the sea.' });
  await settle();
  await settle();
  assert.deepEqual([asked.length, asked[1].wanted.args.prompt, f.ui.state().montage.plans[1].todo.prompt], [2, 'He looks at the sea.', 'He looks at the sea.']);
  f.runs.push(made(51, 49));
  answers[1].resolve(f.runs.at(-1));
  await settle();
  await settle();
  assert.deepEqual([f.ui.state().filling, f.names()], [null, ['Prise 50', 'Prise 51']]);
  // What Moodix AI could not write: in its line, in amber; the series ends there.
  const { pens: tips, write: writes } = pen();
  const { f: g } = await series({ texts: ['', ''], write: writes });
  assert.equal(g.go(), 'Créer 2 prises');
  g.goMain().onclick();
  await settle();
  tips[0].reject(new Error('Le modèle de chat ne répond pas.'));
  await settle();
  await settle();
  assert.deepEqual([g.ui.state().filling, g.lines()[0][3], g.get('bobine-line')[0].dataset.state, g.ui.state().writing], [null, 'Texte non écrit : Le modèle de chat ne répond pas.', 'failed', null]);
  // Stopped while it writes: let go at once, nothing made.
  const { pens: held, write: holds } = pen();
  const { f: h, asked: made2 } = await series({ texts: ['', ''], write: holds });
  h.goMain().onclick();
  await settle();
  h.button('Arrêter').onclick();
  await settle();
  await settle();
  assert.deepEqual([held[0].signal.aborted, h.ui.state().filling, h.ui.state().writing, made2.length, h.lines()[0][3]], [true, null, null, 0, '']);
  // Nothing to look at (a take drawn, without photo): not counted; without Moodix AI at hand, those without text neither.
  const { pens: none, write: blind } = pen();
  const k = await setup({ write: blind, create: async () => null }).open();
  k.lanes()[0].onclick({ clientX: 300, target: k.lanes()[0] });
  assert.deepEqual([k.go(), k.goMain().disabled, none.length], ['Créer', true, 0]);
  const { f: m } = await series({ texts: ['Il lève les yeux.', ''] });
  assert.equal(m.go(), 'Créer 1 prise');
});

test('the bar of a take to create never lies over its photos nor their places: centred, or in the take when it is narrow (0.6.155)', async () => {
  // (Captures 78, 84, 89, 91: the trash lay on the place of the start photo.) Measured on the page.
  const f = await setup({ extra: photos(), create: async () => null }).open();
  lay(f);
  const box = (left, width) => ({ left, right: left + width, width, top: 0, bottom: 30, height: 30 }),
    place = (pins, bar) => {
      const pop = f.pop();
      Object.assign(pop, { isConnected: true, getBoundingClientRect: () => bar });
      laid(f)
        .concat(find(f.root, 'is-slot'))
        .filter(pin => pin.dataset.plan === f.ui.state().chosen)
        .forEach((pin, at) => (pin.getBoundingClientRect = () => pins[at]));
    };
  // The second take chosen (5 s to 7 s): its bar centred over it, half its width kept inside the track.
  f.ui.select(f.ui.state().montage.plans[1].id);
  // (6 s of a timeline of 20; its trash and « Retirer l’image de fin », a rule between them.)
  assert.deepEqual([f.pop().style.left, f.pop().style['--half']], ['clamp(var(--half), 30%, calc(100% - var(--half)))', '42px']);
  // (0.6.158) Where it goes in the take when it is narrow: at its start, under its text, far from its length.
  assert.equal(f.pop().style['--take'], '25%');
  // Wide: between its photos, as it is. Narrow: over a place of photo, it goes into the take.
  place([box(500, 64), box(636, 64)], box(580, 40));
  f.ui.fitBar();
  assert.equal(f.pop().dataset.inside, 'false');
  place([box(500, 64), box(560, 64)], box(580, 40));
  f.ui.fitBar();
  assert.equal(f.pop().dataset.inside, 'true');
});

test('an empty bobine: its ghost has its two places of photo, at rest; a photo there makes it a take to create (0.6.157)', async () => {
  // (Capture 71: « sur la piste Prises, une prise fantôme de 5 s en pointillés, avec un « + » qui respire,
  // et ses deux emplacements de photo vides ».)
  const f = await setup().open();
  const slots = () => find(f.photos(), 'is-ghost');
  assert.deepEqual(slots().map(slot => [slot.className, slot.attributes['aria-label'], slot.style.left ?? null, slot.style.right ?? null]), [
    ['montage-photo is-start is-slot is-ghost', 'Image de début d’une nouvelle prise : glissez une image ici', '0%', null],
    ['montage-photo is-end is-slot is-ghost', 'Image de fin d’une nouvelle prise : glissez une image ici', null, 'calc(50% + 2px)'],
  ]);
  // A photo dropped on the end: a take to create of 5 s at 0 that arrives on it, chosen; the ghost's places are gone.
  f.get('montage-take')[2].ondragstart({ dataTransfer: { setData() {} } });
  slots()[1].ondrop(event(0));
  const [plan] = f.ui.state().montage.plans;
  assert.deepEqual([plan.at, plan.to, plan.todo.prompt, plan.photos, f.ui.state().chosen, slots().length], [0, 5, '', { end: { conversationId: C, runId: id(3), output: 0 } }, plan.id, 0]);
  // On the start, from an empty bobine again: it starts on it.
  const g = await setup().open();
  g.get('montage-take')[2].ondragstart({ dataTransfer: { setData() {} } });
  find(g.photos(), 'is-ghost')[0].ondrop(event(0));
  assert.deepEqual(g.ui.state().montage.plans[0].photos, { start: { conversationId: C, runId: id(3), output: 0 } });
});

test('the end of a video under the pointer shows, in light dots, the suite pulling it would give (0.6.157)', async () => {
  // (Capture 72: « une poignée, le curseur ↔, et en pointillés légers la suite qu'on obtiendrait en tirant ».)
  const f = await setup().open();
  f.get('montage-take')[0].ondblclick();
  f.get('montage-take')[2].ondblclick();
  const hint = () => find(f.root, 'bobine-edge-hint')[0],
    grips = () => find(f.root, 'montage-grip');
  assert.equal(hint().hidden, true);
  // The end of the video (5 s, then the image: a timeline of 20 s): two seconds after it.
  const [, end, image] = grips();
  end.onpointerenter();
  assert.deepEqual([hint().hidden, hint().style.left, hint().style.width], [false, '25%', 'calc(10% - 2px)']);
  end.onpointerleave();
  assert.equal(hint().hidden, true);
  // Pressed: gone, the real suite comes under the hand.
  end.onpointerenter();
  f.press(end, 500);
  assert.equal(hint().hidden, true);
  f.pointer.up();
  // Not the start of a video, nor an image, nor a take to create.
  assert.deepEqual([grips()[0].onpointerenter, image.onpointerenter], [undefined, undefined]);
});

test('the preview says what happens in a take to create at rest, and leaves the place of its end photo only when it has one (0.6.159)', async () => {
  // (His photo of 20/11: an upright film, the whole text in a column of a few words, over « EN COURS ».)
  const f = await setup({ extra: photos(), create: async () => null }).open();
  lay(f);
  f.write(0, 'Il lève les yeux.');
  f.write(1, 'Il regarde la mer.');
  const frame = () => f.get('montage-frame')[0],
    words = () => find(frame(), 'montage-frame-words')[0];
  // The head on the first (its end photo): its text, the place of the photo left.
  f.ui.seek(1);
  assert.deepEqual([words().hidden, words().textContent, frame().dataset.end, frame().dataset.tall], [false, 'Il lève les yeux.', 'true', 'false']);
  // Without an end photo: the whole width is its text's.
  f.ui.select(f.ui.state().montage.plans[1].id);
  f.pop().children.find(control => control.attributes['aria-label'] === 'Retirer l’image de fin').onclick();
  f.ui.seek(6);
  assert.deepEqual([words().textContent, frame().dataset.end], ['Il regarde la mer.', 'false']);
  // An upright film: said to the frame, its text goes above the photo.
  Object.assign(f.get('montage-format')[0], { value: '9:16' }).onchange();
  assert.equal(frame().dataset.tall, 'true');
});

test('a suite without its text that its video stops says so in its line (0.6.159)', async () => {
  // (Met while taking the captures of 0.6.155: the second clip shown 4 s of its 6,71 s; its suite, without
  // a text, was left out of « Créer » and its line said nothing.)
  const old = {
    schemaVersion: 1, id: id(950), name: 'Le pêcheur', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
    plans: [
      { id: id(951), at: 0, kind: 'video', source: { conversationId: C, runId: id(1), output: 0 }, from: 0, to: 3, frame: 'fit', volume: 1 },
      { id: id(952), at: 3, kind: 'video', todo: { prompt: '', suite: true }, from: 0, to: 4, frame: 'fit', volume: 1 },
    ],
  };
  const f = await setup({ stored: [old], create: async () => null, write: async () => ({ prompt: 'x' }) }).open();
  assert.deepEqual([f.lines().map(line => line[3]), f.go(), f.goMain().disabled], [['La vidéo d’avant est coupée avant sa fin : rendez-lui sa fin, ou posez une image de début.'], 'Créer', true]);
});

test('(0.6.459) the wand in hand: no drawn pointer and no dashes, what can be enriched is lit, more under the pointer', async () => {
  // (27/11: « enlève le pointeur dans bobine (le fake pointeur). À la place je veux juste que les zones d'intérêt
  // s'illuminent, sans abuser, en restant pro ». What is drawn cannot be read here: the rules that draw it are.)
  const { readFile } = await import('node:fs/promises');
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const wand = css
    .split('}')
    .map(rule => rule.replace(/\/\*[\s\S]*?\*\//g, '').trim())
    .filter(rule => rule.startsWith(".bobine-desk[data-wand='true']"));
  // The pointer, what can be enriched, what is under the pointer (and the foot of its field, let through).
  assert.equal(wand.length, 4);
  const [pointer, zones, under] = wand;
  // The pointer of the page: the hand of what is pressed, never a picture in its place.
  assert.match(pointer, /\{\s*cursor: pointer;\s*$/);
  assert.equal(wand.some(rule => /url\(|crosshair|dashed|animation|blink/.test(rule)), false);
  // A fine light on every zone, a clearer one under the pointer; they change softly, nothing moves.
  const light = rule => Number(/outline(?:-color)?: [^;]*rgba\(208, 202, 221, ([\d.]+)\)/.exec(rule)?.[1]);
  assert.ok(light(zones) > 0 && light(zones) <= 0.4, 'a fine light: ' + light(zones));
  assert.ok(light(under) >= 2 * light(zones), 'clearer under the pointer: ' + light(under));
  assert.match(zones, /outline: 1px solid/);
  assert.match(zones, /transition: outline-color [\d.]+s ease-out, background-color [\d.]+s ease-out;/);
  assert.equal(/width|height|margin|padding|border|transform/.test(zones + under), false, 'nothing of the layout moves');
});

test('the styles of the Bobine: a take being made fills from the left, no moving ground; the text of the preview is three lines at most (0.6.159)', async () => {
  // (His photos of 20/11: the take being made kept the moving ground of the Montage of 0.6.142, and the
  // text covered the preview. What is drawn cannot be read here: the rules that draw it are.)
  const { readFile } = await import('node:fs/promises');
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const rule = selector => {
    const at = css.lastIndexOf(selector + ' {');
    assert.notEqual(at, -1, selector);
    return css.slice(at, css.indexOf('}', at));
  };
  assert.match(rule('#bobine-view .montage-piece.is-todo.is-making::before,\n#bobine-view .montage-piece.is-todo.is-making::after'), /content: none;/);
  assert.match(rule('#bobine-view .montage-piece.is-todo.is-making'), /border: 1px dashed/);
  assert.match(rule('#bobine-view .montage-piece.is-making > .montage-piece-bar'), /inset: 0;[\s\S]*z-index: -1;/);
  assert.match(rule('#bobine-view .montage-piece.is-making > .montage-piece-length'), /display: block;/);
  // (0.6.169) Cut inside its plate, not by it: no fourth line half shown in its margin.
  assert.doesNotMatch(rule('#bobine-view .montage-frame-words'), /line-clamp|overflow/);
  assert.match(rule('#bobine-view .montage-frame-text'), /-webkit-line-clamp: 3;[\s\S]*overflow: hidden;/);
  // (0.6.281) Hidden, never drawn: by the rule of the whole page, which wins over any display of its own.
  assert.match(css, /\n\[hidden\] \{\n  display: none !important;\n\}/);
  // (0.6.462, Bobine Pro, B05) Above its end photo in an upright film: 96 px high there.
  assert.match(rule("#bobine-view .montage-frame[data-end='true'][data-tall='true'] > .montage-frame-words"), /bottom: 145px;/);
  // Its end photo: 96 px wide at the shape of the film (28 % of a small picture at most), at the bottom right; « FIN ·
  // 1:04.72 » under it, 12 px from the bottom of the picture, against its right edge.
  assert.match(rule('#bobine-view .montage-frame-end'), /right: 12px;\s+bottom: 37px;\s+width: min\(96px, 28%, calc\(96px \* var\(--ratio, 1\.7778\)\)\);\s+height: auto;\s+aspect-ratio: var\(--ratio, 1\.7778\);/);
  assert.match(rule('#bobine-view .montage-frame-end-label'), /left: auto;\s+right: -1px;\s+top: calc\(100% \+ 8px\);[\s\S]*height: 18px;[\s\S]*white-space: nowrap;/);
});

// ------------------------------------------------------------------ what was left of the review (0.6.160)
/** A bobine kept: a video of 5 s (take 7), its suite of `seconds` to create, then `more`. */
const suiteOf = (seconds, more = []) => ({
  schemaVersion: 1, id: id(950), name: 'Le pêcheur', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
  plans: [
    { id: id(951), at: 0, kind: 'video', source: { conversationId: C, runId: id(7), output: 0 }, from: 0, to: 5, frame: 'fit', volume: 1 },
    { id: id(952), at: 5, kind: 'video', todo: { prompt: 'Il marche vers la mer.', suite: true }, from: 0, to: seconds, frame: 'fit', volume: 1 },
    ...more,
  ],
});
/** That bobine on the page, with LTX 2.5 (10,04 s of a clip, 9,67 s of a continuation); `answer(n, frames)`: the clip made, `frames` long with what it continues. */
async function parted(montage) {
  const asked = [],
    answers = [];
  const f = await setup({
    stored: [montage],
    extra: [made(7, 120)],
    modelFor: () => 'ltx-25',
    longestFor: verb => ({ create_video: 10.04, extend_video: 9.67 })[verb],
    create: wanted => (asked.push(structuredClone(wanted)), new Promise(resolve => answers.push(resolve))),
  }).open();
  await settle();
  await settle();
  const answer = async (n, frames) => {
    f.runs.push(made(n, frames));
    answers.shift()(f.runs.at(-1));
    await settle();
    await settle();
  };
  return { f, asked, answer };
}

test('the parts of a take are counted again as each is made: one made shorter than asked leaves nothing behind (0.6.160)', async () => {
  // (Counted once, at « Créer »: 19 s in two parts of 9,5 s. The first made 9 s long, 10 s were left, more
  // than a continuation makes at once: the second part made half of them, and the series ended with 5 s
  // of the take still to create.)
  const { f, asked, answer } = await parted(suiteOf(19));
  assert.deepEqual([f.said('bobine-line-parts'), f.go()], [['2 × 09.50 s'], 'Créer 2 prises']);
  f.goMain().onclick();
  await settle();
  assert.deepEqual([asked[0].args.duration, f.go()], [9.5, '1 sur 2']);
  // 9 s made (its file: 14 s with the video): 10 s are left, two parts of 5 s. The series has three.
  await answer(60, 336);
  assert.deepEqual([f.go(), asked[1].args.duration, asked[1].args.source], ['2 sur 3', 5, { output: id(60) }]);
  assert.deepEqual(f.ui.state().montage.plans.map(plan => [plan.at, plan.from, plan.to, Boolean(plan.todo)]), [[0, 0, 5, false], [5, 5, 14, false], [14, 0, 10, true]]);
  await answer(61, 456);
  assert.deepEqual([f.go(), asked[2].args.duration, asked[2].args.source], ['3 sur 3', 5, { output: id(61) }]);
  await answer(62, 576);
  assert.deepEqual([f.ui.state().filling, f.get('bobine-line').length, f.go(), asked.length], [null, 0, 'Créer', 3]);
  assert.deepEqual(f.ui.state().montage.plans.map(plan => [plan.from, plan.to, Boolean(plan.todo)]), [[0, 5, false], [5, 14, false], [14, 19, false], [19, 24, false]]);
});

test('a part made much longer than asked: the take is whole sooner, and the series goes on to the takes after it (0.6.160)', async () => {
  // (25 s in three parts, then a take of its own. The first part made 16 s long, the second ended the
  // take: the third, still counted, was asked of a take already whole, refused, and the take after it
  // never made.)
  const own = { id: id(953), at: 30, kind: 'video', todo: { prompt: 'La mer, au matin.' }, from: 0, to: 3, frame: 'fit', volume: 1 };
  const { f, asked, answer } = await parted(suiteOf(25, [own]));
  assert.equal(f.go(), 'Créer 4 prises');
  f.goMain().onclick();
  await settle();
  await answer(60, 504);
  assert.deepEqual([f.go(), asked[1].args.duration], ['2 sur 3', 9]);
  await answer(61, 720);
  assert.deepEqual([f.go(), asked.length, asked[2].verb, asked[2].args.prompt], ['3 sur 3', 3, 'create_video', 'La mer, au matin.']);
  await answer(62, 72);
  assert.deepEqual([f.ui.state().filling, f.get('bobine-line').length, [...f.ui.state().failed]], [null, 0, []]);
});

test('a model that makes next to nothing each time is not asked without end: the series stops at twice its length (0.6.160)', async () => {
  const { f, asked, answer } = await parted(suiteOf(19));
  f.goMain().onclick();
  await settle();
  // Half a second each time, of 9,5 s asked: two parts foreseen, four made at most; what is left stays to create.
  for (let part = 0; part < 4; part++) await answer(60 + part, 120 + 12 * (part + 1));
  assert.deepEqual([asked.length, f.ui.state().filling, f.get('bobine-line').length, f.go()], [4, null, 1, 'Créer 2 prises']);
});

test('leaving the page while Moodix AI writes a take of the series ends the series there, and its line says why (0.6.160)', async () => {
  // (Left while a take was made, the series goes on, the Studio keeping its conversation; left while
  // Moodix AI wrote one, it ended there without a word.)
  const { pens, write } = pen();
  const { f, asked } = await series({ texts: ['', 'Il regarde la mer.'], write });
  f.goMain().onclick();
  await settle();
  assert.deepEqual([pens.length, f.ui.state().writing.series], [1, true]);
  await f.ui.leave();
  for (let turn = 0; turn < 3; turn++) await settle();
  assert.deepEqual([pens[0].signal.aborted, f.ui.state().filling, f.ui.state().writing], [true, null, null]);
  pens[0].resolve({ prompt: 'Too late.' });
  for (let turn = 0; turn < 3; turn++) await settle();
  assert.deepEqual([asked.length, f.ui.state().montage.plans.map(plan => plan.todo.prompt)], [0, ['', 'Il regarde la mer.']]);
  // Back on the page: said in its line, as what stops a take is. « Créer » takes it up again.
  f.root = f.ui.desk();
  assert.deepEqual([f.lines()[0][3], f.get('bobine-line')[0].dataset.state, f.go()], ['Série arrêtée : vous avez quitté la Bobine pendant que Moodix AI écrivait cette prise.', 'failed', 'Créer 2 prises']);
  f.goMain().onclick();
  await settle();
  assert.deepEqual([pens.length, f.lines()[0][3], f.said('bobine-line-writing')], [2, '', ['Moodix AI écrit']]);
  // The texts the Éclipse asks for, let go with the page too, are no series: nothing is said of them.
  const { pens: others, write: eclipse } = pen();
  const { f: g } = await series({ texts: ['', ''], write: eclipse });
  g.get('bobine-go-agent')[0].onclick();
  await settle();
  await g.ui.leave();
  assert.deepEqual([others[0].signal.aborted, [...g.ui.state().failed]], [true, []]);
});

test('another project chosen on the page while Moodix AI writes a take of a series: the series ends with its bobine (0.6.160)', async () => {
  // (A take being made keeps the Studio, and the bobine, in its project. While Moodix AI wrote one,
  // nothing did: its text was written in the bobine of the other project, kept there, its take asked there.)
  const { pens, write } = pen();
  const { f, asked } = await series({ texts: ['', 'Il regarde la mer.'], write });
  f.goMain().onclick();
  await settle();
  f.move('p2');
  f.ui.refreshed();
  for (let turn = 0; turn < 4; turn++) await settle();
  assert.deepEqual([pens[0].signal.aborted, f.ui.state().filling, f.ui.state().writing], [true, null, null]);
  pens[0].resolve({ prompt: 'Too late.' });
  for (let turn = 0; turn < 4; turn++) await settle();
  assert.deepEqual([asked.length, f.saves().length, f.ui.state().montage.plans.map(plan => plan.todo.prompt)], [0, 0, ['', 'Il regarde la mer.']]);
});

test('a save refused is still to keep: tried again once on its own, and when the page is left (0.6.160)', async () => {
  // (It was held for kept: leaving the page found nothing to keep, and the bobine stayed as the disk had it.)
  const fail = { 'montages/save': 'Disque plein.' };
  const f = await setup({ fail }).open();
  f.get('montage-take')[0].ondblclick();
  await f.later();
  assert.deepEqual([f.saves().length, f.said('montage-status')], [1, ['Non gardée : Disque plein.']]);
  // Once on its own, a moment later; not without end.
  await f.later();
  assert.equal(f.saves().length, 2);
  await f.later();
  await f.later();
  assert.equal(f.saves().length, 2);
  // The page left: kept then.
  delete fail['montages/save'];
  await f.ui.leave();
  assert.deepEqual([f.saves().length, f.kept.size, f.saves().at(-1).body.montage.plans.length], [3, 1, 1]);
  // A refusal that passes: kept on its own, and nothing said any more; a later refusal is tried again too.
  const passing = { 'montages/save': 'Le serveur redémarre.' };
  const g = await setup({ fail: passing }).open();
  g.get('montage-take')[0].ondblclick();
  await g.later();
  delete passing['montages/save'];
  await g.later();
  assert.deepEqual([g.saves().length, g.kept.size, g.said('montage-status')], [2, 1, ['']]);
  passing['montages/save'] = 'Disque plein.';
  g.get('montage-take')[1].ondblclick();
  await g.later();
  await g.later();
  assert.equal(g.saves().length, 4);
});

test('what a bobine could not keep is not kept in the name of the one that takes its place (0.6.160)', async () => {
  const one = { schemaVersion: 1, id: id(900), name: 'Le renard', format: '16:9', width: 1344, height: 768, fps: 24, plans: [], sounds: [] },
    two = { ...one, id: id(910), name: 'Le phare' };
  // Another one opened: it is as the disk has it, nothing of it is to keep.
  const fail = { 'montages/save': 'Disque plein.' };
  const f = await setup({ stored: [one, two], fail }).open();
  f.get('montage-take')[0].ondblclick();
  await f.later();
  f.pick(id(910));
  for (let turn = 0; turn < 4; turn++) await settle();
  assert.deepEqual([f.ui.state().montage.id, f.saves().length], [id(910), 2]);
  delete fail['montages/save'];
  await f.later();
  await f.ui.leave();
  assert.deepEqual(f.saves().map(call => call.body.montage.id), [id(900), id(900)]);
  // A new one, never kept, taken out: no empty bobine is kept in its place.
  const refused = { 'montages/save': 'Disque plein.' };
  const g = await setup({ fail: refused }).open();
  g.get('montage-take')[0].ondblclick();
  await g.later();
  g.pick('remove');
  g.button('Supprimer').onclick();
  for (let turn = 0; turn < 4; turn++) await settle();
  assert.deepEqual([g.notices, g.ui.state().montage.plans.length], [['Bobine mise de côté.'], 0]);
  delete refused['montages/save'];
  await g.later();
  await g.ui.leave();
  assert.deepEqual([g.saves().length, g.kept.size], [1, 0]);
  // « + Nouvelle bobine » after a refusal: the same.
  const again = { 'montages/save': 'Disque plein.' };
  const h = await setup({ fail: again }).open();
  h.get('montage-take')[0].ondblclick();
  await h.later();
  h.pick('new');
  for (let turn = 0; turn < 4; turn++) await settle();
  delete again['montages/save'];
  await h.later();
  await h.ui.leave();
  assert.equal(h.kept.size, 0);
  // And the refusals of the one before are forgotten with it: the new one is tried again on its own too.
  const k = await setup({ fail: { 'montages/save': 'Disque plein.' } }).open();
  k.get('montage-take')[0].ondblclick();
  await k.later();
  k.pick('new');
  for (let turn = 0; turn < 4; turn++) await settle();
  assert.equal(k.saves().length, 2);
  k.get('montage-take')[0].ondblclick();
  await k.later();
  await k.later();
  assert.equal(k.saves().length, 4);
});

test('under a window open over the page, Ctrl+Z is the window’s: nothing of the bobine is undone (0.6.160)', async () => {
  const f = await setup().open();
  f.get('montage-take')[0].ondblclick();
  // (Paramètres, a confirmation: a `dialog` open on the page.)
  shown.querySelector = asked => (asked === 'dialog[open]' ? {} : null);
  try {
    f.pageKey('z', { ctrlKey: true });
    assert.equal(f.ui.state().montage.plans.length, 1);
    shown.querySelector = () => null;
    f.pageKey('z', { ctrlKey: true });
    assert.equal(f.ui.state().montage.plans.length, 0);
  } finally {
    delete shown.querySelector;
  }
});

test('a bobine of the Archives is not opened in a project the Studio does not hold: said, nothing read (0.6.160)', async () => {
  // (0.6.81: a work keeps the Studio, and the Bobine with it, in its project while the page shows
  // another. The card of a bobine of that other project asked it there: « Bobine illisible : Cette
  // bobine n’existe plus. », of a bobine that exists.)
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const source = await readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
    begin = source.indexOf('async function openBobine('),
    end = source.indexOf('// The line under the tab of the view', begin);
  assert.ok(begin > 0 && end > begin);
  const done = [],
    state = { projectId: 'p2' };
  let held = 'p1';
  const sandbox = {
    state,
    studioUI: { heldProject: () => held, bobine: () => ({ wanted: id => done.push(['wanted', id]) }) },
    notice: text => done.push(['notice', text]),
    newConversation: async project => {
      done.push(['new', project]);
      state.projectId = project;
    },
    showBobine: () => done.push(['shown']),
  };
  runInNewContext(source.slice(begin, end) + '\nthis.open = openBobine;', sandbox);
  await sandbox.open('p2', 'b1');
  assert.deepEqual(done.splice(0), [['notice', 'Une création est en cours dans un autre projet : cette bobine s’ouvrira après elle, d’un nouveau clic.']]);
  // Of the project the work is in: opened, as before.
  await sandbox.open('p1', 'b2');
  assert.deepEqual(done.splice(0), [['new', 'p1'], ['wanted', 'b2'], ['shown']]);
  // Nothing held: in its project, a new conversation there first when the page is in another.
  held = null;
  await sandbox.open('p2', 'b1');
  assert.deepEqual(done.splice(0), [['new', 'p2'], ['wanted', 'b1'], ['shown']]);
  await sandbox.open('p2', 'b1');
  assert.deepEqual(done.splice(0), [['wanted', 'b1'], ['shown']]);
});

test('what the download of 0.6.153 left behind is gone: the card of the chat is not the Bobine’s any more (0.6.160)', async () => {
  const { readFile } = await import('node:fs/promises');
  const read = name => readFile(new URL('../public/' + name, import.meta.url), 'utf8');
  assert.doesNotMatch(await read('moodix.css'), /\.bobine-download/);
  assert.doesNotMatch(await read('missing-file.mjs'), /onCancel/);
});

// ------------------------------------------------------------------ asking Moodix AI (0.6.162)
// (Maquette A1 à A10, claude_design/arrangeur/maquette : le champ sous l'aperçu, son choix du 20/11.)
/** What Moodix AI is asked, held until the test answers; the page with a video laid and two photos at hand. */
async function asking(more = {}) {
  const asked = [];
  const f = await setup({
    extra: photos(),
    create: async () => null,
    arrange: (wanted, { signal }) =>
      new Promise((resolve, reject) => asked.push({ request: wanted.request, previous: structuredClone(wanted.previous), plans: wanted.montage.plans.length, signal, resolve, reject })),
    ...more,
  }).open();
  f.get('montage-take')[0].ondblclick();
  await f.later();
  const box = () => f.get('bobine-ask')[0],
    field = () => find(box(), 'bobine-ask-words')[0],
    send = () => find(box(), 'bobine-ask-send')[0],
    state = () => find(box(), 'bobine-ask-field')[0].dataset.state,
    type = words => Object.assign(field(), { value: words }).oninput(),
    enter = (more = {}) => field().onkeydown({ key: 'Enter', preventDefault() {}, ...more }),
    links = () => find(box(), 'bobine-ask-link'),
    link = words => links().find(control => control.textContent === words),
    answer = async (plan, problems = []) => {
      asked.at(-1).resolve({ arrangement: plan, problems });
      for (let turn = 0; turn < 4; turn++) await settle();
    };
  return { f, asked, box, field, send, state, type, enter, links, link, answer };
}
const SUITE = { say: 'Deux prises : il se lève, puis la mer.', fill: [], add: [{ text: 'Il se lève lentement.', seconds: 4, link: 'suite', start: null, end: 5 }, { text: 'La mer, au matin.', seconds: 5, link: 'cut', start: 6, end: null }] };

test('above « Créer » (under the preview until 0.6.456), a request is asked to Moodix AI; its plan is laid in takes to create, one step of « Annuler » (0.6.162)', async () => {
  const { f, asked, box, field, send, state, type, enter, link, answer } = await asking();
  // At rest: its words of invitation, nothing to send. (0.6.456, Bobine Pro, B01) Above « Créer » and what is said of
  // it, no longer between the time and the format.
  const transport = f.get('montage-transport')[0],
    column = find(f.get('bobine-create')[0], 'studio-block-body')[0];
  assert.deepEqual(transport.children.map(child => child.className.split(' ')[0]), ['montage-times', 'montage-controls', 'montage-tools']);
  assert.deepEqual(column.children.map(child => child.className.split(' ')[0]), ['bobine-panel-head', 'bobine-lines', 'bobine-ask', 'bobine-waits', 'bobine-stage', 'bobine-foot']);
  // (No Éclipse at the left of its field any more: the field, the dictation, the arrow.)
  assert.deepEqual(find(box(), 'bobine-ask-field')[0].children.map(child => child.className.split(' ')[0]), ['bobine-ask-words', 'bobine-ask-send']);
  assert.deepEqual([field().placeholder, field().value, send().disabled, state(), box().attributes['aria-label']], ['Demandez un film, une suite…', '', true, 'rest', 'Moodix AI']);
  // Written: the arrow lights up; spaces alone are no request. Maj+Entrée is a line, not a request.
  type('   ');
  assert.deepEqual([send().disabled, state()], [true, 'rest']);
  enter();
  await settle();
  assert.deepEqual([asked.length, f.ui.state().arranging], [0, null]);
  type('Invente la suite.');
  assert.deepEqual([send().disabled, state()], [false, 'typed']);
  enter({ shiftKey: true });
  assert.equal(asked.length, 0);
  const saves = f.saves().length;
  enter();
  await settle();
  // Asked with the bobine as it is: « MOODIX AI ARRANGE », its request under it, « Arrêter »; the bobine is not changed meanwhile.
  assert.deepEqual([asked.length, asked[0].request, asked[0].previous, asked[0].plans], [1, 'Invente la suite.', [], 1]);
  assert.deepEqual([state(), find(box(), 'bobine-ask-label')[0].textContent, find(box(), 'bobine-ask-asked')[0].textContent, find(box(), 'bobine-halt')[0].textContent], ['working', 'Moodix AI arrange', 'Invente la suite.', 'Arrêter']);
  assert.deepEqual([find(box(), 'bobine-ask-words').length, f.get('montage-format')[0].disabled, f.get('montage-pick')[0].disabled], [0, true, true]);
  f.plans()[0].onkeydown({ key: 'Delete' });
  assert.deepEqual([f.plans().length, f.notices.at(-1)], [1, 'Moodix AI arrange la bobine : attendez la fin, ou arrêtez.']);
  // Its plan laid by the application: a suite that arrives on a photo, then a cut that starts on another.
  await answer(SUITE);
  const plans = f.ui.state().montage.plans;
  assert.deepEqual(
    plans.map(plan => [plan.at, plan.to - plan.from, plan.todo?.prompt ?? null, Boolean(plan.todo?.suite), plan.photos ?? null]),
    [
      [0, 5, null, false, null],
      [5, 4, 'Il se lève lentement.', true, { end: { conversationId: C, runId: id(5), output: 0 } }],
      [9, 5, 'La mer, au matin.', false, { start: { conversationId: C, runId: id(6), output: 0 } }],
    ],
  );
  // Said in one line, the facts counted here; the field is empty for the next request; kept at once.
  assert.deepEqual([find(box(), 'bobine-ask-facts')[0].textContent, find(box(), 'bobine-ask-done').length, find(box(), 'bobine-ask-said').length], ['2 prises ajoutées', 1, 0]);
  assert.deepEqual([field().value, state(), send().disabled, f.go(), f.saves().length > saves, f.get('montage-frame')[0].dataset.asked], ['', 'rest', true, 'Créer 2 prises', true, undefined]);
  // (0.6.456) Drawn again since, « À créer » keeps the same box: its field is the one that was written in.
  assert.equal(find(f.get('bobine-create')[0], 'bobine-ask')[0], box());
  assert.deepEqual(f.saves().at(-1).body.montage.plans.length, 3);
  // « Annuler » takes all of it out at once; « Rétablir » puts it back, and nothing is said of it any more.
  link('Annuler').onclick();
  assert.deepEqual([f.ui.state().montage.plans.length, f.ui.state().laid, find(box(), 'bobine-ask-done').length], [1, null, 0]);
  f.ui.redo();
  assert.deepEqual([f.ui.state().montage.plans.length, find(box(), 'bobine-ask-done').length], [3, 0]);
  f.pageKey('z', { ctrlKey: true });
  assert.equal(f.ui.state().montage.plans.length, 1);
  // The next request says the one before, and what was answered.
  type('Autre chose.');
  send().onclick();
  await settle();
  assert.deepEqual(asked[1].previous, [{ request: 'Invente la suite.', say: 'Deux prises : il se lève, puis la mer.' }]);
});

/**
 * (0.6.514) The dictation of the field as public/dictation.mjs is to the Bobine: `listen()` begins it, `done(words)`
 * ends it as it does (its end said to who follows it, then its words in the field, then what the arrow armed).
 */
function fakeDictation(field) {
  const watchers = [],
    d = { phase: '', armed: null, presses: [] },
    changed = () => watchers.forEach(run => run());
  return Object.assign(d, {
    mic: () => new Fake('button', 'dictation-mic in-bobine'),
    busy: where => Boolean(d.phase) && (!where || where === 'bobine'),
    watch: run => watchers.push(run),
    repaint() {},
    sendTip: () => (d.armed ? 'Envoi prévu à la fin de la transcription' : d.phase ? 'Transcrire et envoyer' : ''),
    sendAfter: (where, then) => {
      d.presses.push(where + (then ? ' armed' : ' held'));
      d.armed = then;
      d.phase = 'writing';
      changed();
      return true;
    },
    listen: () => ((d.phase = 'listening'), changed()),
    done: words => {
      const then = d.armed;
      Object.assign(d, { phase: '', armed: null });
      changed();
      Object.assign(field(), { value: field().value + words }).oninput();
      then?.();
    },
  });
}

test('(0.6.514) the arrow of the field while the dictation listens: one press, it asks after it', async () => {
  const dictation = Object.assign(fakeDictation(() => dictation.field()), { field: null }),
    { f, asked, send, state } = await asking({ dictation });
  dictation.field = () => find(f.get('bobine-ask')[0], 'bobine-ask-words')[0];
  const arrow = () => [send().disabled, send().title, send().getAttribute('aria-label')];
  // At rest, the field empty: greyed, as before.
  assert.deepEqual(arrow(), [true, 'Demander à Moodix AI', 'Demander à Moodix AI']);
  // Listening, the field still empty (its words to come): lit, and it says what it does.
  dictation.listen();
  assert.deepEqual([...arrow(), state()], [false, 'Transcrire et envoyer', 'Transcrire et envoyer', 'rest']);
  send().onclick();
  await settle();
  assert.deepEqual([dictation.presses, asked.length], [['bobine armed'], 0]);
  assert.equal(send().title, 'Envoi prévu à la fin de la transcription');
  // Its words written: asked with them, once.
  dictation.done('Invente la suite.');
  await settle();
  assert.deepEqual([asked.length, asked[0].request], [1, 'Invente la suite.']);
  assert.equal(f.ui.state().arranging.request, 'Invente la suite.');
});

test('(0.6.514) the arrow pressed while a work holds the Bobine: the dictation ends, nothing asked', async () => {
  let why = 'Une création du Studio est en cours.',
    dictation;
  dictation = Object.assign(fakeDictation(() => dictation.field()), { field: null });
  const { f, asked, send, enter } = await asking({ dictation, busyWith: () => why });
  dictation.field = () => find(f.get('bobine-ask')[0], 'bobine-ask-words')[0];
  dictation.listen();
  // Greyed by that work: it says the dictation's words, not « Transcrire et envoyer ».
  assert.deepEqual(
    [send().disabled, send().title, send().getAttribute('aria-label')],
    [true, 'La dictée n’a pas encore écrit son texte.', 'Demander à Moodix AI'],
  );
  // Entrée in the field: the listening ends, its words come, nothing is asked.
  enter();
  assert.deepEqual(dictation.presses, ['bobine held']);
  dictation.done('Invente la suite.');
  await settle();
  assert.deepEqual([asked.length, dictation.field().value], [0, 'Invente la suite.']);
  // That work over: asked by hand, as before.
  why = null;
  enter();
  await settle();
  assert.deepEqual([asked.length, asked[0].request], [1, 'Invente la suite.']);
});

test('what Moodix AI laid is said while it is the last step: a change by hand, and its line is gone (0.6.162)', async () => {
  // (Its « Annuler » undoes the last step: after another change, it would undo that one.)
  const { f, box, type, enter, answer } = await asking();
  type('Invente la suite.');
  enter();
  await settle();
  await answer(SUITE);
  assert.equal(find(box(), 'bobine-ask-done').length, 1);
  f.write(0, 'Il se lève, lentement, face à la mer.');
  assert.deepEqual([f.ui.state().laid, find(box(), 'bobine-ask-done').length, f.ui.state().montage.plans.length], [null, 0, 3]);
});

test('the detail of what was laid: what Moodix AI said, and each adjustment with the instants of its take (0.6.162)', async () => {
  // (Maquette A5. The application repairs its plan: a suite that started on a photo is a new shot, a
  // take that is not of the project is no photo; what could not be read of the plan is said first.)
  const { f, box, type, enter, link, answer } = await asking();
  type('Invente la suite.');
  enter();
  await settle();
  await answer(
    { say: 'Deux prises.', fill: [], add: [{ text: 'Il se lève.', seconds: 4, link: 'suite', start: 5, end: null }, { text: 'La mer.', seconds: 5, link: 'cut', start: null, end: 42 }] },
    ['Le 3e ajout du plan n’a ni texte ni prise : il est laissé de côté.'],
  );
  // Folded: « 3 ajustements », in place of « Détail ».
  assert.deepEqual([find(box(), 'bobine-ask-facts')[0].textContent, link('Détail'), link('3 ajustements').attributes['aria-expanded'], find(box(), 'bobine-ask-said').length], ['2 prises ajoutées', undefined, 'false', 0]);
  link('3 ajustements').onclick();
  assert.deepEqual([link('3 ajustements').attributes['aria-expanded'], find(box(), 'bobine-ask-say')[0].textContent], ['true', 'Deux prises.']);
  // (0.6.163) Unfolded, its plate lay across the text the preview shows of a take, which was not shown meanwhile.
  // (0.6.456) Above « Créer », it lies over nothing: the preview keeps that text.
  assert.equal(f.get('montage-frame')[0].dataset.asked, undefined);
  assert.deepEqual(
    find(box(), 'bobine-ask-notes')[0].children.map(item => item.children.map(part => part.textContent)),
    [
      ['Le 3e ajout du plan n’a ni texte ni prise : il est laissé de côté.'],
      ['05.00 → 09.00', 'Elle commence sur la prise 5 : une suite ne commence pas sur une image, c’est une nouvelle prise.'],
      ['09.00 → 14.00', 'La prise 42 n’est pas dans ce projet : pas d’image de fin.'],
    ],
  );
  // « Annuler » is still there, unfolded; folded again by the same link.
  assert.ok(link('Annuler'));
  link('3 ajustements').onclick();
  assert.equal(find(box(), 'bobine-ask-said').length, 0);
  // Without adjustment: « Détail » shows what it said.
  link('Annuler').onclick();
  f.ask = null;
  const again = await asking();
  again.type('Invente la suite.');
  again.enter();
  await settle();
  await again.answer(SUITE);
  again.link('Détail').onclick();
  assert.deepEqual([find(again.box(), 'bobine-ask-say')[0].textContent, find(again.box(), 'bobine-ask-notes').length], ['Deux prises : il se lève, puis la mer.', 0]);
});

test('nothing laid: what Moodix AI said, a cross, and the request still in its field; a refusal is said the same way (0.6.162)', async () => {
  // (Maquette A6.)
  const { f, asked, box, field, state, type, enter, links, link, answer } = await asking();
  type('Termine sur la prise 42.');
  enter();
  await settle();
  const saves = f.saves().length,
    before = f.ui.state().montage;
  await answer({ say: 'Je ne trouve pas la prise 42 dans ce projet.', fill: [], add: [] });
  assert.deepEqual([f.ui.state().montage === before, f.saves().length, f.ui.state().past], [true, saves, 1], 'the bobine is the same, nothing kept, no step to undo');
  assert.deepEqual([find(box(), 'bobine-ask-facts')[0].textContent, find(box(), 'bobine-ask-say')[0].textContent, link('Annuler'), field().value, state()], ['Moodix AI', 'Je ne trouve pas la prise 42 dans ce projet.', undefined, 'Termine sur la prise 42.', 'typed']);
  // The cross closes it.
  links().find(control => control.attributes['aria-label'] === 'Fermer').onclick();
  assert.deepEqual([f.ui.state().laid, find(box(), 'bobine-ask-said').length], [null, 0]);
  // Refused (the chat model is not started, its answer could not be read): said in amber, the request stays.
  enter();
  await settle();
  asked.at(-1).reject(new Error('Le moteur n’est pas prêt. Configure-le puis démarre-le.'));
  for (let turn = 0; turn < 4; turn++) await settle();
  const said = find(box(), 'bobine-ask-say')[0];
  assert.deepEqual([said.className, said.textContent, field().value, f.ui.state().arranging, f.ui.state().montage.plans.length], ['bobine-ask-say is-problem', 'Le moteur n’est pas prêt. Configure-le puis démarre-le.', 'Termine sur la prise 42.', null, 1]);
});

test('« Arrêter » lets the request go at once, and so does leaving the page; its words stay in the field (0.6.162)', async () => {
  const { f, asked, box, field, type, enter, answer } = await asking();
  type('Invente la suite.');
  enter();
  await settle();
  find(box(), 'bobine-halt')[0].onclick();
  assert.deepEqual([asked[0].signal.aborted, f.ui.state().arranging, field().value, f.get('montage-format')[0].disabled], [true, null, 'Invente la suite.', false]);
  // Its answer, late, lays nothing.
  await answer(SUITE);
  assert.deepEqual([f.ui.state().montage.plans.length, f.ui.state().laid], [1, null]);
  // The page left while it arranges: let go; back on the page, the words are still there.
  enter();
  await settle();
  await f.ui.leave();
  assert.deepEqual([asked[1].signal.aborted, f.ui.state().arranging], [true, null]);
  await answer(SUITE);
  f.root = f.ui.desk();
  assert.deepEqual([f.ui.state().montage.plans.length, find(f.get('bobine-ask')[0], 'bobine-ask-words')[0].value], [1, 'Invente la suite.']);
});

test('nothing is asked while the bobine is at work, nor without Moodix AI at hand (0.6.162)', async () => {
  // A take being created: the field is greyed, Entrée asks nothing.
  const makes = [];
  const { f, asked, field, send, type, enter, answer } = await asking({ create: () => new Promise(resolve => makes.push(resolve)) });
  type('Invente la suite.');
  enter();
  await settle();
  await answer(SUITE);
  type('Encore une.');
  f.goMain().onclick();
  await settle();
  assert.deepEqual([makes.length, field().disabled, send().disabled, field().value], [1, true, true, 'Encore une.']);
  enter();
  await settle();
  assert.equal(asked.length, 1);
  // Without it (a page that gives none): the row is as it was, with its empty middle.
  const bare = await setup().open();
  assert.deepEqual([bare.get('bobine-ask').length, bare.get('montage-transport')[0].children.map(child => child.className.split(' ')[0])], [0, ['montage-times', 'montage-controls', 'montage-tools']]);
});

test('the styles of the request: above « Créer », what is laid is said above it, nothing over the preview (0.6.162, 0.6.456)', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const rule = selector => {
    const at = css.lastIndexOf(selector + ' {');
    assert.notEqual(at, -1, selector);
    return css.slice(at, css.indexOf('}', at));
  };
  // (0.6.456, Bobine Pro, B01) In the flow of « À créer », 10 px above the button; its field 44 px high, growing
  // upwards over the list, which narrows. (0.6.460, B06) The 10 px are the button's: they were 22 (both margins).
  assert.match(rule('.bobine-ask'), /flex: none;[\s\S]*margin: 10px 0 0;/);
  assert.match(css, /\n#bobine-view \.bobine-create \.bobine-foot \{\n  margin-top: 10px;\n\}/);
  // (0.6.460) 8 px in a low window (1280 × 720), where a card holds whole above them, its text on one line at first
  // (the model missing, what is said above the button leaves 140 px to the list: two lines made it 156).
  assert.match(css, /@media \(max-height: 800px\) \{\n  #bobine-view \.bobine-panel-head \{\n    height: 40px;\n  \}[\s\S]*?#bobine-view \.bobine-create \.bobine-ask,\n  #bobine-view \.bobine-create \.bobine-foot \{\n    margin-top: 8px;/);
  assert.match(css, /@media \(max-height: 800px\) \{[\s\S]*?#bobine-view \.bobine-desk textarea\.bobine-line-words \{\n    min-height: calc\(1lh \+ 18px\);\n  \}/);
  assert.doesNotMatch(rule('.bobine-ask'), /position|height: 40px/);
  assert.match(rule('.bobine-ask-stack'), /display: flex;\n  flex-direction: column;\n  align-items: stretch;\n  gap: 8px;/);
  assert.doesNotMatch(rule('.bobine-ask-stack'), /position: absolute/);
  assert.match(rule('.bobine-ask-field'), /box-sizing: border-box;\n  min-height: 44px;\n  padding: 6px 7px 6px 12px;/);
  assert.match(rule('.bobine-ask-send'), /width: 30px;\n  height: 30px;/);
  // (0.6.460, B06) What was laid, on the panel itself, 4 px in from the edges of the field: its plate only once unfolded.
  const done = css.match(/\n\.bobine-ask-done \{[^}]*\}/)?.[0] ?? '';
  assert.match(done, /padding: 0 4px;/);
  assert.doesNotMatch(done, /background|border:/);
  // (Seen in the real page: what is said above the field went out of its plate; at 1280 wide, the invitation of the
  // field took two lines.)
  assert.match(rule('.bobine-ask-stack'), /white-space: normal;/);
  assert.match(rule('#bobine-view .bobine-desk textarea.bobine-ask-words::placeholder'), /white-space: nowrap;\n  text-overflow: ellipsis;/);
  assert.match(css, /#bobine-view \.bobine-desk textarea\.bobine-ask-words \{\n  flex: 1 1 auto;\n  field-sizing: content;[\s\S]*?max-height: calc\(5lh \+ 10px\);/);
  assert.doesNotMatch(rule('.bobine-ask-answer'), /max-content/);
  assert.match(rule('.bobine-ask-said'), /max-height: 260px;\n  overflow-y: auto;/);
  assert.match(css, /\n\[hidden\] \{\n  display: none !important;\n\}/);
  // (The text of a take to create no longer goes up, nor hides, under what is said: nothing is said over the preview.)
  assert.doesNotMatch(css, /\[data-asked=|\.bobine-ask-mark/);
});

test('asked from its field, the keys are the field’s again once Moodix AI has answered (0.6.162)', async () => {
  const { f, asked, field, type, enter, answer } = await asking();
  type('Invente la suite.');
  field().focus();
  enter();
  await settle();
  assert.notEqual(f.focused(), field, 'its field is gone while Moodix AI arranges');
  await answer(SUITE);
  assert.equal(f.focused(), field());
  // Refused: the same, its words are there to be said otherwise.
  type('Termine sur la prise 42.');
  enter();
  await settle();
  asked.at(-1).reject(new Error('Non.'));
  for (let turn = 0; turn < 4; turn++) await settle();
  assert.deepEqual([f.focused() === field(), field().value], [true, 'Termine sur la prise 42.']);
  // Sent by its arrow from elsewhere, or the keys taken elsewhere meanwhile: they stay where they are.
  const take = f.plans()[0];
  take.focus();
  find(f.get('bobine-ask')[0], 'bobine-ask-send')[0].onclick();
  await settle();
  await answer({ say: 'Rien.', fill: [], add: [] });
  assert.notEqual(f.focused(), field());
});

test('another bobine: what was asked in the one before is not said again to Moodix AI (0.6.162)', async () => {
  const { f, asked, type, enter, answer } = await asking();
  type('Invente la suite.');
  enter();
  await settle();
  await answer(SUITE);
  f.pick('new');
  for (let turn = 0; turn < 4; turn++) await settle();
  assert.deepEqual([f.ui.state().laid, f.ui.state().asks], [null, []]);
  type('Un film sur la mer.');
  enter();
  await settle();
  assert.deepEqual([asked[1].request, asked[1].previous, asked[1].plans], ['Un film sur la mer.', [], 0]);
});

// ------------------------------------------------------------------ his returns of 21/11 (0.6.169)
test('a click on a take of « Prises » opens it once the time of a double click is past; a double click lays it, unopened (0.6.169)', async () => {
  // (His words of 21/11: « un click simple dans un média à gauche dans bobine doit l'ouvrir en grand. Le
  // double click doit le mettre dans la timeline. »)
  const f = await setup().open();
  const tile = () => f.get('montage-take')[0],
    opened = () => f.calls.filter(call => call.route === 'open').map(call => call.body);
  tile().onclick({ detail: 1 });
  assert.deepEqual([opened(), f.plans().length], [[], 0]);
  await f.later();
  assert.deepEqual([opened(), f.plans().length], [[id(1)], 0]);
  // The two clicks of a double click, then the double click: laid at the end, not opened.
  tile().onclick({ detail: 1 });
  tile().onclick({ detail: 2 });
  tile().ondblclick();
  await f.later();
  assert.deepEqual([opened(), f.plans().length], [[id(1)], 1]);
  // Entrée lays it (the click a button gets from that key is not let through: it would open it too).
  let taken = false;
  tile().onkeydown({ key: 'Enter', preventDefault: () => (taken = true) });
  await f.later();
  assert.deepEqual([opened(), f.plans().length, taken], [[id(1)], 2, true]);
  // A drag begun meanwhile opens nothing.
  tile().onclick({ detail: 1 });
  tile().ondragstart({ dataTransfer: { setData() {} } });
  tile().ondragend();
  await f.later();
  assert.deepEqual(opened(), [id(1)]);
});

test('a take carried over the timeline is drawn where it would go, the takes it pushes making room; nothing changes until it is dropped (0.6.169)', async () => {
  // (« On ne voit pas où on le drop. » Eight seconds of takes: twenty on 2000 pixels, a second is 100.)
  const ghosts = [];
  const f = await setup({ width: 2000, dragImage: (...given) => ghosts.push(given) }).open();
  for (const at of [0, 1]) f.get('montage-take')[at].ondblclick();
  const tile = f.get('montage-take')[2],
    transfer = { setData() {} },
    lefts = () => f.plans().map(piece => piece.style.left),
    shadows = () => f.get('bobine-drop'),
    starts = () => f.ui.state().montage.plans.map(plan => plan.at);
  // Small under the hand, at the size of a take of the track (the Studio draws it, studio.mjs); dimmed at
  // its place; the desk says what is carried, for the tracks that take it to light up.
  tile.ondragstart({ dataTransfer: transfer });
  assert.deepEqual(ghosts.map(given => given.slice(1)), [[transfer, 'image', 3, { width: 85, height: 48 }]]);
  assert.deepEqual([ghosts[0][0], tile.className, f.root.dataset.carrying], [tile, 'montage-take is-carried', 'image']);
  // Over the first half of the first take: its shadow before it, the two others pushed later; the bobine as it was.
  f.lanes()[0].ondragover(event(100));
  assert.deepEqual(shadows().map(shadow => [shadow.className, shadow.style.left, shadow.style.width, shadow.textContent]), [['bobine-drop', '0%', 'calc(15% - 2px)', 'Prise 3']]);
  assert.deepEqual([lefts(), starts()], [['15%', '40%'], [0, 5]]);
  // In the void after the bobine: there, and nothing pushed; out of the timeline, gone, everything in its place.
  f.lanes()[0].ondragover(event(1500));
  assert.deepEqual([shadows().map(shadow => shadow.style.left), lefts()], [['75%'], ['0%', '25%']]);
  f.lanes()[0].ondragleave({ relatedTarget: null });
  assert.deepEqual([shadows().length, lefts()], [0, ['0%', '25%']]);
  // Dropped where it was shown: laid there, its shadow gone.
  f.lanes()[0].ondragover(event(100));
  f.lanes()[0].ondrop(event(100));
  assert.deepEqual([f.names(), starts(), shadows().length], [['Prise 3', 'Prise 1', 'Prise 2'], [0, 3, 8], 0]);
  tile.ondragend();
  assert.deepEqual([tile.className, f.root.dataset.carrying], ['montage-take', undefined]);
  // A sound over a track of sounds: a strip there; the takes do not move.
  const sound = f.get('montage-take')[3];
  sound.ondragstart({ dataTransfer: transfer });
  assert.deepEqual([ghosts.at(-1).slice(2), f.root.dataset.carrying], [['audio', 4, { width: 106, height: 29 }], 'sound']);
  f.lanes()[1].ondragover(event(200));
  assert.deepEqual([shadows().map(shadow => [shadow.className, shadow.style.left]), lefts()], [[['bobine-drop is-sound', '10%']], ['0%', '15%', '40%']]);
  sound.ondragend();
  assert.equal(shadows().length, 0);
});

test('the clip after the one shown is loaded beforehand in a second player: no black between two takes (0.6.169)', async () => {
  // (« Entre 2 prises il y a un petit temps mort dans lequel c'est noir. » Two clips of 5 and 3 s.)
  const f = await setup({ width: 2000 }).open();
  for (const at of [0, 1]) f.get('montage-take')[at].ondblclick();
  const [frame] = f.get('montage-frame'),
    players = frame.children.filter(child => child.tagName === 'VIDEO');
  assert.equal(players.length, 2);
  const [first, second] = players;
  // The first shows take 1; the second holds take 2 already, at its start, hidden, silent, paused.
  assert.deepEqual([first.src, first.hidden, second.src, second.hidden, second.muted, second.paused, second.currentTime, second.preload], ['/media/1', false, '/media/2', true, true, true, 0, 'auto']);
  let given = 0,
    held = second.src;
  Object.defineProperty(second, 'src', { get: () => held, set: next => (given++, (held = next)) });
  f.get('montage-play')[0].onclick();
  await f.later({ ms: 4000 });
  assert.deepEqual([first.paused, first.hidden, second.hidden], [false, false, true]);
  // Past the cut: the second is shown as it was loaded, its address not given again; the first waits, hidden.
  await f.later({ ms: 1500 });
  assert.deepEqual([f.said('montage-caption'), given, second.hidden, second.paused, second.muted, second.currentTime], [[''], 0, false, false, false, 0.5]);
  assert.deepEqual([first.hidden, first.paused], [true, true]);
});

test('read with the images of the screen when the page has them: the head moves at each one, a pause lets go of the next (0.6.169)', async () => {
  let made = 0;
  const frames = new Map(),
    f = await setup({ width: 2000, win: { requestAnimationFrame: work => (frames.set(++made, work), made), cancelAnimationFrame: at => frames.delete(at) } }).open(),
    run = () => {
      const now = [...frames.values()];
      frames.clear();
      for (const work of now) work();
    };
  f.get('montage-take')[0].ondblclick();
  f.get('montage-play')[0].onclick();
  assert.equal(frames.size, 1);
  await f.later({ ms: 1000 });
  run();
  assert.deepEqual([f.ui.state().head, f.said('montage-clock'), frames.size], [1, ['01.00'], 1]);
  f.get('montage-play')[0].onclick();
  assert.deepEqual([f.ui.state().playing, frames.size], [false, 0]);
});

test('a take being made shows the Flux of the Studio in the preview, from its start photo, with its end photo (0.6.169)', async () => {
  // (« Quand une scène est en cours de création, on n'a pas l'animation du Studio […] Ça serait bien de
  // l'avoir en plus de l'image de fin en bas à droite si y'en a une. ») What it draws is take-flux.mjs's.
  const pictures = [],
    asked = [];
  let answer = null;
  class Picture {
    constructor() {
      pictures.push(this);
    }
  }
  shown.documentElement = { dataset: {} };
  const f = await setup({
    extra: photos(),
    canvas: true,
    win: { performance: { now: () => 0 }, requestAnimationFrame: () => 1, cancelAnimationFrame() {}, setTimeout: () => 1, clearTimeout() {}, Image: Picture },
    create: (wanted, hooks) => {
      asked.push(hooks);
      return new Promise(resolve => (answer = resolve));
    },
  }).open();
  lay(f);
  f.write(0, 'Il lève les yeux.');
  f.goMain().onclick();
  await settle();
  const [frame] = f.get('montage-frame');
  // From its start photo, once it is there.
  assert.deepEqual([pictures.map(picture => picture.src), frame.className], [['/media/3'], 'montage-frame']);
  Object.assign(pictures[0], { naturalWidth: 1344, naturalHeight: 768 }).onload();
  const [end] = find(frame, 'montage-frame-end');
  assert.deepEqual([frame.className, find(frame, 'take-flux').length, end.hidden, f.said('montage-caption')], ['montage-frame has-flux', 1, false, ['En cours']]);
  // Then from what the engine shows of it.
  asked[0].onProgress('Étape 3 sur 8', 0.4, '/preview/a.jpg');
  assert.deepEqual(pictures.map(picture => picture.src), ['/media/3', '/preview/a.jpg']);
  // Made: the Flux is gone with it.
  f.runs.push(made(50, 121));
  answer(f.runs.at(-1));
  await settle();
  await settle();
  assert.deepEqual([frame.className, find(frame, 'take-flux').length, find(f.get('montage-frame')[0], 'take-flux').length], ['montage-frame', 0, 0]);
  // Without a start photo, the colours of the photo it arrives on until the engine shows something, not grey.
  const g = await setup({
    extra: photos(),
    canvas: true,
    win: { performance: { now: () => 0 }, requestAnimationFrame: () => 1, cancelAnimationFrame() {}, setTimeout: () => 1, clearTimeout() {}, Image: Picture },
    create: () => new Promise(() => {}),
  }).open();
  g.lanes()[0].onclick({ clientX: 250, target: g.lanes()[0] });
  g.get('montage-take')[5].ondragstart({ dataTransfer: { setData() {} } });
  g.photos().ondrop(event(500));
  assert.deepEqual(g.ui.state().montage.plans.map(plan => [plan.at, plan.to, Object.keys(plan.photos ?? {})]), [[0, 5, ['end']]]);
  g.write(0, 'Il arrive au ponton.');
  g.goMain().onclick();
  await settle();
  assert.equal(pictures.at(-1).src, '/thumb/6');
  delete shown.documentElement;
});

test('the text of a take to create in the preview: cut, the end of its last line fades out (0.6.169)', async () => {
  // (His photo 2 of 21/11: cut at three lines, it ended on « j... » and showed half of a fourth.)
  const f = await setup({ extra: photos() }).open();
  lay(f);
  // (The first take without its end photo: its text has the whole width of the frame.)
  laid(f)[0].onclick();
  f.button('Retirer l’image de fin').onclick();
  const [frame] = f.get('montage-frame'),
    [words] = find(frame, 'montage-frame-words'),
    [text] = find(words, 'montage-frame-text'),
    // (Ten seconds on 1000 pixels: the first take from 0 to 5, the second from 5 to 7.)
    look = x => {
      f.press(f.get('montage-ruler')[0], x);
      f.pointer.up();
    };
  // Three lines of 21 px shown; a long text takes three of them on the whole width, five beside an end photo.
  Object.defineProperty(text, 'clientHeight', { value: 63 });
  Object.defineProperty(text, 'scrollHeight', { get: () => (text.textContent.length < 40 ? 42 : frame.dataset.end === 'true' ? 105 : 63) });
  f.write(0, 'From a low position behind a fractured basalt slab, an old fisherman crosses the wet planks.');
  f.write(1, 'Ease the camera sideways just enough to reveal the boat drifting from the pier, the mist lifting.');
  look(100);
  assert.deepEqual([words.hidden, text.textContent.slice(0, 6), frame.dataset.end, words.dataset.more], [false, 'From a', 'false', 'false']);
  // Beside its end photo, it goes on: it says so (moodix.css fades its end), measured once that place is kept.
  look(600);
  assert.deepEqual([text.textContent.slice(0, 6), frame.dataset.end, words.dataset.more], ['Ease t', 'true', 'true']);
  // Shorter, measured again: it does not.
  f.write(1, 'Il lève les yeux.');
  look(600);
  assert.deepEqual([text.textContent, words.dataset.more], ['Il lève les yeux.', 'false']);
});

test('the styles of his returns of 21/11: the row under the preview as high as what it holds, the Flux under the words, a take carried (0.6.169)', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const rule = selector => {
    const at = css.lastIndexOf(selector + ' {');
    assert.notEqual(at, -1, selector);
    return css.slice(at, css.indexOf('}', at));
  };
  // (Measured at 1440 × 900: at 24 px, the field of Moodix AI went 16 px under the block of the preview. 0.6.457: its
  // own row of 48 px, the field above « Créer ».)
  assert.match(rule('#bobine-view .montage-transport'), /height: 48px;/);
  assert.match(rule('#bobine-view .montage-frame > .take-flux'), /z-index: 1;/);
  assert.match(rule('#bobine-view .montage-frame > :is(.montage-caption, .montage-frame-words, .montage-frame-end)'), /z-index: 2;/);
  assert.match(rule('#bobine-view .montage-frame.has-flux > :is(img, video)'), /visibility: hidden;/);
  assert.match(rule("#bobine-view .montage-frame-words[data-more='true'] > .montage-frame-text"), /\bmask-image: linear-gradient\(#000, #000\), linear-gradient\(to left, transparent, #000 96px\);/);
  // (Its own rule, not the one of the motion reduced that names it too.)
  assert.match(css, /\n\.bobine-drop \{\n  position: absolute;[^}]*pointer-events: none;/);
  // (0.6.458) The picture of a tile is in its frame.
  assert.match(rule('#bobine-view .montage-take.is-carried .montage-take-picture > :is(img, video)'), /opacity: 0.35;/);
  // (The bar of the take chosen stayed at its place while the takes slid, and took the drop for itself.)
  assert.match(rule('.bobine-desk[data-carrying] :is(.montage-pop, .bobine-edge-hint)'), /opacity: 0;\n  pointer-events: none;/);
});

test('the takes a change moves slide from where they were to their place; a take that comes appears softly (0.6.169)', async () => {
  // (« Globalement essaie d'améliorer la fluidité, l'impression de “c'est fluide et ça colle tout seul”. »)
  // The page here has no layout: a take is where its left says, on a lane of 1000 pixels.
  const played = [],
    { getBoundingClientRect } = Fake.prototype;
  Fake.prototype.animate = function (frames, options) {
    played.push([String(this.className), frames, options.duration]);
  };
  Fake.prototype.getBoundingClientRect = function () {
    const at = /^([\d.]+)%$/.exec(String(this.style.left ?? ''));
    return { left: at ? (Number(at[1]) * WIDTH) / 100 : 0, width: WIDTH };
  };
  try {
    const f = await setup().open();
    for (const at of [0, 1]) f.get('montage-take')[at].ondblclick();
    // (The second, laid after the first: it came, softly.)
    assert.deepEqual(played.at(-1), ['montage-piece', [{ opacity: 0, transform: 'scale(0.97)' }, { opacity: 1, transform: 'none' }], 180]);
    played.length = 0;
    // The first taken away: the second slides from five seconds (250 pixels, twenty seconds shown) to the start.
    f.plans()[0].onkeydown({ key: 'Delete' });
    assert.deepEqual([f.plans().map(piece => piece.style.left), played], [['0%'], [['montage-piece', [{ transform: 'translateX(250px)' }, { transform: 'none' }], 180]]]);
  } finally {
    delete Fake.prototype.animate;
    Fake.prototype.getBoundingClientRect = getBoundingClientRect;
  }
});

test('a take dragged: a slide going on goes on when the timeline is drawn again, nothing is drawn again for nothing, the take in the hand follows it however fast (0.6.173)', async () => {
  // (« Maintenant la timeline a un bug, ça zozote. Ça saute quand on drag des prises. » Measured in the
  // page: the timeline was drawn again at each move of the pointer, and each slide began again with it;
  // the takes waited where they were as long as the hand moved, then jumped once it stopped.)
  const played = [],
    { getBoundingClientRect } = Fake.prototype;
  Fake.prototype.animate = function (frames, options) {
    const motion = { currentTime: 0 };
    played.push([this.dataset.id, frames[0].transform, options.duration, motion]);
    return motion;
  };
  Fake.prototype.getBoundingClientRect = function () {
    const at = /^([\d.]+)%$/.exec(String(this.style.left ?? ''));
    return { left: at ? (Number(at[1]) * WIDTH) / 100 : 0, width: WIDTH };
  };
  // Each slide played since the last look: [where it leaves from, the time it has reached already].
  const slides = () => Object.fromEntries(played.splice(0).map(([id, from, , motion]) => [id, [from, motion.currentTime]]));
  try {
    const f = await setup().open();
    for (const at of [0, 1]) f.get('montage-take')[at].ondblclick();
    const [first, second] = f.plans().map(piece => piece.dataset.id);
    played.length = 0;
    // The first (5 s: 250 pixels, twenty seconds shown) pulled to the right over the second (3 s).
    f.press(f.plans()[0], 100);
    // Its start before the middle of the second, come back to the start: it stays before it. (Chosen: drawn again.)
    f.pointer.move(150);
    assert.deepEqual([f.plans().map(piece => piece.style.left), slides()], [['0%', pc(5, 20)], {}]);
    // Past that middle: it jumps after the second, further than the hand went; the second slides to the start.
    f.pointer.move(180);
    assert.deepEqual(f.plans().map(piece => [piece.dataset.id, piece.style.left]), [
      [second, '0%'],
      [first, pc(3, 20)],
    ]);
    assert.deepEqual(slides(), { [first]: ['translateX(-150px)', 0], [second]: ['translateX(250px)', 0] });
    // The hand goes on, the bobine stays as it is: nothing is drawn again, the slides go on by themselves.
    const drawn = f.plans();
    f.tick(60);
    f.pointer.move(183);
    assert.deepEqual([f.plans().map((piece, at) => piece === drawn[at]), slides(), f.saves().length], [[true, true], {}, 0]);
    // Beyond the second, in the void: it follows the hand, so the timeline is drawn again. Both slides go
    // on from where they left, at the time they have reached; the one of the take in the hand ends where
    // the hand has taken it.
    f.pointer.move(260);
    assert.deepEqual(f.plans().map(piece => piece.style.left), ['0%', pc(3.2, 20)]);
    assert.deepEqual(slides(), { [first]: ['translateX(-150px)', 60], [second]: ['translateX(250px)', 60] });
    // The slides over: the take follows the hand, however fast it goes (80 pixels at once), without sliding.
    f.tick(200);
    f.pointer.move(340);
    assert.deepEqual([f.plans().map(piece => piece.style.left), slides()], [['0%', pc(4.8, 20)], {}]);
    // Back over the second in one move, further than the hand went: a jump again, from where it is.
    f.pointer.move(150);
    assert.deepEqual(slides(), { [first]: ['translateX(240px)', 0], [second]: ['translateX(-250px)', 0] });
    f.pointer.up();
  } finally {
    delete Fake.prototype.animate;
    Fake.prototype.getBoundingClientRect = getBoundingClientRect;
  }
});

test('while the bobine cannot change, a take carried over it shows nowhere to go, nothing pushed (0.6.170)', async () => {
  // (Found in the review of 0.6.169: shown and pushed all the same, then refused, the takes stayed pushed.)
  const f = await setup({ create: () => new Promise(() => {}) }).open();
  for (const at of [0, 1]) f.get('montage-take')[at].ondblclick();
  f.lanes()[0].onclick({ clientX: 900, target: f.lanes()[0] });
  f.write(0, 'Il regarde la mer.');
  const lefts = () => f.plans().map(piece => piece.style.left),
    still = lefts(),
    tile = f.get('montage-take')[2];
  // Shown where it would go, the takes after it pushed; then a creation begins before it is dropped.
  tile.ondragstart({ dataTransfer: { setData() {} } });
  f.lanes()[0].ondragover(event(100));
  assert.equal(f.get('bobine-drop').length, 1);
  assert.notDeepEqual(lefts(), still);
  f.goMain().onclick();
  await settle();
  // (Drawn again for the creation: what was shown is gone with it.)
  assert.deepEqual([f.get('bobine-drop').length, lefts()], [0, still]);
  // Carried again meanwhile: nothing shown, nothing pushed; dropped, refused, said.
  f.lanes()[0].ondragover(event(100));
  assert.deepEqual([f.get('bobine-drop').length, lefts()], [0, still]);
  f.lanes()[0].ondrop(event(100));
  assert.deepEqual([f.plans().length, lefts(), f.notices.at(-1)], [3, still, 'Des prises sont en cours de création : attendez la fin, ou arrêtez.']);
  tile.ondragend();
});

test('in a hole of the bobine, the clip after it is loaded beforehand too (0.6.170)', async () => {
  // (A from 0 to 5, a hole, then B from 8, C and D after it: the hole is black, not the time B loads.)
  const f = await setup({ extra: [made(7, 48), made(8, 48)] }).open();
  f.get('montage-take')[0].ondblclick();
  f.get('montage-take')[1].ondragstart({ dataTransfer: { setData() {} } });
  f.lanes()[0].ondrop(event(800));
  for (const at of [4, 5]) f.get('montage-take')[at].ondblclick();
  assert.deepEqual(f.ui.state().montage.plans.map(plan => plan.at), [0, 8, 11, 13]);
  const whole = 800 / parseFloat(f.plans()[1].style.left),
    [frame] = f.get('montage-frame'),
    players = frame.children.filter(child => child.tagName === 'VIDEO'),
    look = seconds => {
      f.press(f.get('montage-ruler')[0], (seconds / whole) * 1000);
      f.pointer.up();
    },
    held = () => players.map(player => [player.src, player.hidden]).sort();
  // On D, then on C: the two players hold C and D, neither B.
  look(14);
  look(12);
  assert.deepEqual(held(), [['/media/7', false], ['/media/8', true]]);
  // In the hole before B: B waits in the player not shown, at its start.
  look(6);
  assert.deepEqual([frame.dataset.hole, held()], ['true', [['/media/2', true], ['/media/7', true]]]);
  assert.equal(players.find(player => player.src === '/media/2').currentTime, 0);
});

// ------------------------------------------------------------------ one creation at a time, said (0.6.175)
// (0.6.181) A bobine kept with one take to create, and a take made for it: its record says its place (the
// bobine, the take to create, from which second it is shown), and when it was made (after the bobine was
// last kept, unless said).
const KEPT_AT = '2026-11-20T03:00:00.000Z',
  MADE_AT = '2026-11-20T03:05:00.000Z';
const waiting = () => ({
  schemaVersion: 1, id: id(700), name: 'Le phare', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
  plans: [{ id: id(701), at: 0, kind: 'video', todo: { prompt: 'Il lève les yeux.' }, from: 0, to: 5, frame: 'fit', volume: 1 }],
  createdAt: KEPT_AT,
  updatedAt: KEPT_AT,
});
const madeFor = (n, { bobine = id(700), plan = id(701), from = 0, at = MADE_AT } = {}) =>
  take(n, 'video', { parameters: { frames: 121, fps: 24 }, createdAt: at, bobine: { id: bobine, plan, from } });

test('a take made for a take to create while no page was there is laid at its place when its bobine opens (0.6.181)', async () => {
  // (Audit of 21/11, A5. The page reloaded or closed while a take of the Bobine is made: the server ends
  // it, but the page that would have laid it is gone. The take stayed « à créer », its take in « Prises ».)
  const f = await setup({ stored: [waiting()], extra: [madeFor(50)] }).open();
  // Laid as the page that asked would have: the take made, as long as it is, nothing left to create; kept.
  assert.deepEqual([f.names(), f.lengths(), f.lines()], [['Prise 50'], ['05.04 s'], []]);
  assert.deepEqual(f.ui.state().montage.plans[0], { id: id(701), at: 0, kind: 'video', from: 0, to: 5.042, frame: 'fit', volume: 1, source: { conversationId: C, runId: id(50), output: 0 } });
  await settle();
  assert.deepEqual(f.saves().map(save => save.body.montage.plans[0].source?.runId), [id(50)]);
  // One step of « Annuler »: to create again. And it stays so, the takes read again or the page shown again.
  f.ui.undo();
  f.ui.refreshed();
  f.ui.leave();
  f.root = f.ui.desk();
  await f.later();
  assert.deepEqual([f.names(), f.ui.state().montage.plans[0].todo?.prompt, f.lines().length], [[''], 'Il lève les yeux.', 1]);
  // A suite holds the video it goes on from: shown from where its record says.
  const suite = await setup({ stored: [waiting()], extra: [madeFor(50, { from: 2 })] }).open();
  assert.deepEqual([suite.ui.state().montage.plans[0].from, suite.ui.state().montage.plans[0].to, suite.lengths()], [2, 5.042, ['03.04 s']]);
});

test('only what is its own, and still wanted: a take made before the bobine was last kept, for another bobine, for a take no longer to create stays in « Prises » (0.6.181)', async () => {
  const before = madeFor(50, { at: '2026-11-20T02:59:00.000Z' }),
    elsewhere = madeFor(51, { bobine: id(799) }),
    gone = madeFor(52, { plan: id(702) });
  // (Before the bobine was last kept: the page was there and laid it, and the user put the take back to
  // create since — « Annuler », kept. Laid again at each opening, it could never be undone.)
  const f = await setup({ stored: [waiting()], extra: [before, elsewhere, gone] }).open();
  await f.later();
  assert.deepEqual([f.names(), f.lines().length, f.saves().length, f.ui.state().past], [[''], 1, 0, 0]);
  for (const n of [50, 51, 52]) assert.ok(f.said('montage-take-number').includes('Prise ' + n));
});

test('its take found being made after a reload says « En cours » on its take and in its line, then is laid at its place (0.6.181)', async () => {
  // (The Studio follows the work again, take-recovery.mjs, and says which take of which bobine it is for.)
  let going = null;
  const f = await setup({ stored: [waiting()], followed: () => going }).open();
  const line = () => f.get('bobine-line')[0],
    bar = () => find(f.root, 'montage-piece-bar-done').map(done => done.style.width),
    shown = () => [f.plans()[0].className, f.names(), f.lines()[0][1], line().dataset.state, bar()],
    REST = ['montage-piece is-todo', [''], '', '', []];
  assert.deepEqual(shown(), REST);
  going = { id: id(700), plan: id(701), fraction: 0.4 };
  f.ui.busyChanged();
  // (0.6.200) How far it is, once: in its line (no button of the Bobine makes it); « En cours » on its take.
  assert.deepEqual(shown(), ['montage-piece is-todo is-making', ['En cours'], 'En cours · 40 %', 'making', ['40%']]);
  // As it goes on its words follow it, nothing drawn again: a text being typed keeps its field.
  const [piece] = f.plans(),
    row = line();
  going = { ...going, fraction: 0.6 };
  f.ui.busyChanged();
  assert.deepEqual([f.plans()[0] === piece, line() === row, ...shown().slice(1)], [true, true, ['En cours'], 'En cours · 60 %', 'making', ['60%']]);
  // A work for another bobine, for a take that is not here, or over without a take: as it was.
  for (const other of [{ id: id(799), plan: id(701), fraction: 0.6 }, { id: id(700), plan: id(702), fraction: 0.6 }, null]) {
    going = other;
    f.ui.busyChanged();
    assert.deepEqual(shown(), REST);
    going = { id: id(700), plan: id(701), fraction: null };
    f.ui.busyChanged();
    assert.deepEqual(shown().slice(1, 4), [['En cours'], 'En cours', 'making']);
  }
  // Made: the Studio reads the takes of the project again, and the take is laid where it was asked. Kept.
  going = null;
  f.runs.push(madeFor(50));
  f.ui.refreshed();
  await settle();
  assert.deepEqual([f.names(), f.lines(), f.saves().at(-1).body.montage.plans[0].source.runId, f.ui.state().past], [['Prise 50'], [], id(50), 1]);
});

test('the take being made says the step the engine is at and how long it has been, in amber when it lacks video memory (0.6.182)', async () => {
  // (Audit of 21/11, B1. The Studio says « Étape 3 sur 8 · 1 min 12 s » under « Générer », the card of the
  // Chat turns amber when the engine tries again for lack of video memory; the Bobine said « En cours · 40 % ».)
  const { f, asked, answers } = await series();
  // (Above the button, not in the line of the take: at 1280 × 720 the end of a line is under the fade of the list.)
  const step = () => f.get('bobine-stage').map(line => [line.textContent, line.hidden, line.dataset.warned]),
    // (What is drawn just before the row of the button.)
    before = () => {
      const all = under(f.root);
      return all[all.indexOf(f.get('bobine-foot')[0]) - 1].className;
    };
  // Nothing is being made: nothing said.
  assert.deepEqual(step(), [['', true, 'false']]);
  f.goMain().onclick();
  await settle();
  // From its first instant, just above the row of the button.
  assert.deepEqual([step(), before()], [[['Préparation…', false, 'false']], 'bobine-stage']);
  // The step and the count of the Studio, as it says them; a step said without a time keeps the last one.
  const [row] = f.get('bobine-stage');
  asked[0].hooks.onProgress('Étape 3 sur 8', 0.4, null, '1 min 12 s');
  assert.deepEqual(step(), [['Étape 3 sur 8 · 1 min 12 s', false, 'false']]);
  asked[0].hooks.onProgress('Étape 4 sur 8', 0.5);
  assert.deepEqual(step(), [['Étape 4 sur 8 · 1 min 12 s', false, 'false']]);
  // The second goes by, the step unchanged; nothing is drawn again under the hands.
  asked[0].hooks.onProgress('', 0.5, null, '1 min 13 s');
  assert.deepEqual([step(), f.get('bobine-stage')[0] === row], [[['Étape 4 sur 8 · 1 min 13 s', false, 'false']], true]);
  // The engine lacks video memory and tries again, more slowly: in amber; back to ink after. (0.6.200) On one
  // line at 1280 × 720, its whole words in its bubble.
  asked[0].hooks.onProgress('Mémoire vidéo insuffisante : nouvel essai, plus lent…', 0.5, null, '1 min 20 s');
  assert.deepEqual(step(), [['Nouvel essai, plus lent… · 1 min 20 s', false, 'true']]);
  assert.equal(f.get('bobine-stage')[0].title, 'Mémoire vidéo insuffisante : nouvel essai, plus lent… · 1 min 20 s');
  asked[0].hooks.onProgress('Étape 5 sur 8', 0.6, null, '2 min 04 s');
  assert.deepEqual([step(), f.get('bobine-stage')[0].title], [[['Étape 5 sur 8 · 2 min 04 s', false, 'false']], '']);
  // Made: the next one counts from nothing. The last one made: nothing said any more.
  f.runs.push(made(50, 121));
  answers[0].resolve(f.runs.at(-1));
  await settle();
  await settle();
  assert.deepEqual([step(), f.lines().length], [[['Préparation…', false, 'false']], 1]);
  f.runs.push(made(51, 49));
  answers[1].resolve(f.runs.at(-1));
  await settle();
  await settle();
  assert.deepEqual([step(), f.ui.state().making], [[['', true, 'false']], null]);
  // (What is drawn cannot be read here: the rules that draw it are. Never under 12 px; amber as a reason is.)
  const { readFile } = await import('node:fs/promises');
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const rule = selector => css.slice(css.lastIndexOf(selector + ' {'), css.indexOf('}', css.lastIndexOf(selector + ' {')));
  assert.match(rule('#bobine-view .bobine-create .bobine-stage'), /font: 400 12\.5px\/1\.4 var\(--font-ui\);[\s\S]*color: var\(--muted\);/);
  assert.match(rule("#bobine-view .bobine-create .bobine-stage[data-warned='true']"), /color: var\(--warning\);/);
});

test('a take found being made after a reload says its step and its time too (0.6.182)', async () => {
  let going = { id: id(700), plan: id(701), fraction: 0.4, label: 'Étape 3 sur 8', time: '48 s' };
  const f = await setup({ stored: [waiting()], followed: () => going }).open();
  const step = () => f.get('bobine-stage').map(line => [line.textContent, line.hidden, line.dataset.warned]);
  f.ui.busyChanged();
  assert.deepEqual(step(), [['Étape 3 sur 8 · 48 s', false, 'false']]);
  going = { ...going, label: 'Mémoire vidéo insuffisante : nouvel essai, plus lent…', time: '52 s' };
  f.ui.busyChanged();
  assert.deepEqual(step(), [['Nouvel essai, plus lent… · 52 s', false, 'true']]);
  going = null;
  f.ui.busyChanged();
  assert.deepEqual(step(), [['', true, 'false']]);
});

// (0.6.200, check of 21/11, overload, problem 4) At 1280 × 720 « À créer » is 262 px wide: the wait and the step
// of a take followed after a reload were said at once above « Créer », each on two lines, and the list scrolled
// for a single take; why a take failed was under the fade of the list. One line at a time, each said short there
// when its words would take two (measured in Brave, claude_design/construction/alleger), whole in its bubble.
test('(0.6.200) above « Créer », never the wait and the step at once: a take followed here says its step, « Créer » the wait in its bubble', async () => {
  const HELD = 'Génération en cours dans cette conversation : attendez sa fin.';
  let going = null,
    why = '';
  const f = await setup({ stored: [waiting()], followed: () => going, busyWith: () => why }).open();
  const said = () =>
    [...f.get('bobine-waits'), ...f.get('bobine-stage')].filter(line => !line.hidden).map(line => [line.className, line.textContent, line.title || '']);
  // Found before its step is known: the wait alone, short.
  going = { id: id(700), plan: id(701), fraction: 0.4 };
  why = HELD;
  f.ui.busyChanged();
  assert.deepEqual(said(), [['bobine-waits', 'Attendez la fin de la génération en cours.', HELD]]);
  // Its step, in place: words it has none shorter for, too long for the line all the same (as the browser lays them
  // out, nothing while hidden), cut with « … » there and whole in its bubble; the wait goes.
  const [stage] = f.get('bobine-stage'),
    untold = 'Une étape que la page ne connaît pas encore, aux mots bien trop longs…';
  let width = 300;
  Object.defineProperties(stage, { scrollWidth: { get: () => (stage.hidden ? 0 : width) }, clientWidth: { get: () => (stage.hidden ? 0 : 262) } });
  going = { ...going, label: untold, time: '1 min 20 s' };
  f.ui.busyChanged();
  assert.deepEqual([said(), f.get('bobine-stage')[0] === stage], [[['bobine-stage', untold + ' · 1 min 20 s', untold + ' · 1 min 20 s']], true]);
  width = 200;
  going = { ...going, label: 'Repérage des personnages dans la vidéo…', time: '1 min 24 s' };
  f.ui.busyChanged();
  assert.deepEqual(said(), [['bobine-stage', 'Repérage des personnages… · 1 min 24 s', 'Repérage des personnages dans la vidéo… · 1 min 24 s']]);
  assert.deepEqual([f.goMain().disabled, f.goMain().dataset.tip], [true, HELD]);
  // Over: nothing above the button any more.
  going = null;
  why = '';
  f.ui.busyChanged();
  assert.deepEqual(said(), []);
  // Words it has none shorter for, too long for the line all the same (as the browser lays them out, nothing while
  // hidden): cut with « … » there, whole in its bubble.
  const [waits] = f.get('bobine-waits'),
    unknown = 'Un travail que la page ne connaît pas encore est en cours ailleurs : attendez sa fin.';
  let wide = 400;
  Object.defineProperties(waits, { scrollWidth: { get: () => (waits.hidden ? 0 : wide) }, clientWidth: { get: () => (waits.hidden ? 0 : 262) } });
  why = unknown;
  f.ui.busyChanged();
  assert.deepEqual(said(), [['bobine-waits', unknown, unknown]]);
  wide = 200;
  // Each wait alone, short on its line; whole in its bubble and in that of « Créer ». Short enough: as it is.
  for (const [whole, short] of [
    ['Moodix attend votre accord dans « Renard dans la neige » : répondez-lui d’abord.', 'Répondez d’abord à Moodix.'],
    ['Moodix attend votre accord dans le Chat : répondez-lui d’abord.', 'Répondez d’abord à Moodix.'],
    ['Moodix répond dans « Renard dans la neige » : attendez la fin de sa réponse.', 'Attendez la fin de la réponse de Moodix.'],
    ['Moodix répond : attendez la fin de sa réponse.', 'Attendez la fin de la réponse de Moodix.'],
    ['Génération en cours dans « Renard dans la neige » : attendez sa fin.', 'Attendez la fin de la génération en cours.'],
    ['Génération en cours : attendez sa fin.', 'Attendez la fin de la génération en cours.'],
    [HELD, 'Attendez la fin de la génération en cours.'],
    ['Une création est en cours dans une autre conversation : attendez sa fin.', 'Attendez la fin de la génération en cours.'],
    ['Attendez la fin de la réponse en cours.', 'Attendez la fin de la réponse en cours.'],
    ['Attendez la fin de l’opération en cours.', 'Attendez la fin de l’opération en cours.'],
  ]) {
    why = whole;
    f.ui.busyChanged();
    assert.deepEqual([said(), f.goMain().dataset.tip], [[['bobine-waits', short, short === whole ? '' : whole]], whole]);
  }
});

test('(0.6.200) the step of the take being made, short above « Créer » when its words would take two lines, whole in its bubble', async () => {
  const { f, asked } = await series();
  f.goMain().onclick();
  await settle();
  const step = () => f.get('bobine-stage').map(line => [line.textContent, line.title || '']);
  // (How wide its words are on one line, as the browser lays them out: nothing while it is hidden.)
  const [line] = f.get('bobine-stage');
  let wide = 0;
  Object.defineProperties(line, { scrollWidth: { get: () => (line.hidden ? 0 : wide) }, clientWidth: { get: () => (line.hidden ? 0 : 262) } });
  // Words this page has no short ones for, too long for the line all the same, the first it says: cut with « … »
  // there, whole in its bubble.
  const unknown = 'Une étape que la page ne connaît pas encore, aux mots bien trop longs…';
  wide = 300;
  asked[0].hooks.onProgress(unknown, 0.1, null, '5 s');
  assert.deepEqual(step(), [[unknown + ' · 5 s', unknown + ' · 5 s']]);
  // (The page makes its title the words of its bubble, help-tips.mjs.) Fitting, no bubble saying the same words.
  line.dataset.tip = line.title;
  wide = 200;
  for (const [whole, short] of [
    ['Chargement de l’encodeur de texte…', 'Chargement de l’encodeur…'],
    // (0.6.199: the server says « Préparation des images… » itself, short as it is.)
    ['Préparation des images…', 'Préparation des images…'],
    ['Préparation du son de la vidéo source…', 'Préparation du son…'],
    ['Repérage des personnages dans la vidéo…', 'Repérage des personnages…'],
    ['Mémoire vidéo insuffisante : nouvel essai, plus lent…', 'Nouvel essai, plus lent…'],
    ['Décodage de la vidéo, avec toute la carte…', 'Décodage de la vidéo…'],
    ['Agrandissement de la première passe…', 'Agrandissement…'],
    // (What the server says itself of a work, lib/tool-runtime.mjs: at its start, at its end, after it.)
    ['Vérification du moteur de génération…', 'Vérification du moteur…'],
    ['Libération du moteur de génération…', 'Libération du moteur…'],
    ['Rechargement du modèle et de la vision…', 'Rechargement du modèle…'],
    ['Chargement du modèle vidéo…', 'Chargement du modèle vidéo…'],
    ['Génération · 5/8', 'Génération · 5/8'],
  ]) {
    asked[0].hooks.onProgress(whole, 0.5, null, '12 min 34 s');
    assert.deepEqual(step(), [[short + ' · 12 min 34 s', short === whole ? '' : whole + ' · 12 min 34 s']]);
  }
  assert.equal(line.dataset.tip, undefined);
  // (Never under 12 px; on one line whatever is said: cut with « … » rather than on two.)
  const { readFile } = await import('node:fs/promises');
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const rule = selector => css.slice(css.lastIndexOf(selector + ' {'), css.indexOf('}', css.lastIndexOf(selector + ' {')));
  assert.match(rule('#bobine-view .bobine-create :is(.bobine-waits, .bobine-stage)'), /white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;/);
});

test('(0.6.200) why a take to create failed is said before its field, two lines high then: read at 1280 × 720 without scrolling', async () => {
  const { f, answers } = await series();
  f.goMain().onclick();
  await settle();
  answers[0].reject(new Error('Mémoire vidéo insuffisante : fermez les programmes qui utilisent la carte graphique, puis réessayez.'));
  await settle();
  await settle();
  const [failed, next] = f.get('bobine-line');
  assert.deepEqual(failed.children.map(part => part.className), ['bobine-line-top', 'bobine-line-reason', 'bobine-line-field', 'bobine-line-middle']);
  assert.deepEqual(next.children.map(part => part.className), ['bobine-line-top', 'bobine-line-field', 'bobine-line-middle']);
  const { readFile } = await import('node:fs/promises');
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const rule = selector => css.slice(css.lastIndexOf(selector + ' {'), css.indexOf('}', css.lastIndexOf(selector + ' {')));
  // (0.6.210) Two whole lines: its margins and its frame beside them. (0.6.460, Bobine Pro) 16 px and 2 px; two lines, no
  // more and no less (the card's field is 66 px at least otherwise).
  assert.match(rule('#bobine-view .bobine-desk .bobine-line:has(.bobine-line-reason) textarea.bobine-line-words'), /min-height: calc\(2lh \+ 18px\);\s+max-height: calc\(2lh \+ 18px\);/);
});

test('a part laid by the page that asked for it is never laid again on what is left of its take (0.6.181)', async () => {
  // (What is left of a take made in parts keeps its id: the record of its first part names it too. In
  // pause after that part, nothing being made, the takes of the project are read again.)
  const answers = [],
    asked = [];
  const f = await setup({
    extra: [made(7, 120)],
    modelFor: () => 'ltx-25',
    longestFor: verb => ({ create_video: 10.04, extend_video: 9.67 })[verb],
    create: wanted => (asked.push(structuredClone(wanted)), new Promise(resolve => answers.push({ resolve }))),
  }).open();
  f.get('montage-take')[4].ondblclick();
  f.press(find(f.root, 'montage-grip')[1], 500);
  f.pointer.move(1600);
  f.pointer.up();
  f.write(0, 'Il marche vers la mer.');
  f.goMain().onclick();
  await settle();
  f.button('Mettre en pause après cette prise').onclick();
  f.runs.push({ ...made(60, 252, { continuation: { overlapFrames: 9, sourceFrames: 120, newFrames: 132 } }), createdAt: MADE_AT, bobine: asked[0].place });
  answers[0].resolve(f.runs.at(-1));
  await settle();
  await settle();
  const laid = () => f.ui.state().montage.plans.map(plan => [plan.at, plan.from, plan.to, Boolean(plan.todo)]);
  assert.deepEqual([f.ui.state().filling.stage, f.ui.state().making, laid()], ['paused', null, [[0, 0, 5, false], [5, 5, 10.5, false], [10.5, 0, 5.5, true]]]);
  f.ui.refreshed();
  assert.deepEqual(laid(), [[0, 0, 5, false], [5, 5, 10.5, false], [10.5, 0, 5.5, true]]);
});

test('a take made for it while another page was shown is laid when the Bobine is shown again (0.6.181)', async () => {
  const f = await setup({ stored: [waiting()] }).open();
  f.ui.leave();
  f.runs.push(madeFor(50));
  f.root = f.ui.desk();
  await settle();
  assert.deepEqual([f.names(), f.lines(), f.saves().at(-1).body.montage.plans[0].source.runId], [['Prise 50'], [], id(50)]);
});

test('a take made for it is laid though the bobine was kept between its end and the moment the page learns of it (0.6.195)', async () => {
  // (A page reloaded follows its take. What is typed in the bobine is kept a moment after each change: kept
  // just after the take was made, the bobine held that take for one already laid then put back to create,
  // and it stayed in « Prises », its take « à créer ».)
  let going = { id: id(700), plan: id(701), fraction: 0.9 };
  const f = await setup({ stored: [waiting()], followed: () => going }).open();
  f.ui.busyChanged();
  f.write(0, 'Il lève les yeux vers le phare.');
  await f.later();
  assert.deepEqual([f.saves().length, f.ui.state().montage.updatedAt], [1, '2026-11-20T03:00:01.000Z']);
  // Made half a second before that: after the bobine was opened, before it was kept.
  going = null;
  f.runs.push(madeFor(50, { at: '2026-11-20T03:00:00.500Z' }));
  f.ui.refreshed();
  await settle();
  assert.deepEqual([f.names(), f.lines(), f.saves().at(-1).body.montage.plans[0].source?.runId], [['Prise 50'], [], id(50)]);
  // Put back to create (« Annuler »): it stays so, the takes read again, as any take this page laid.
  f.ui.undo();
  f.ui.refreshed();
  await f.later();
  assert.deepEqual([f.names(), f.lines().length], [[''], 1]);
});

test('a work going on outside the Bobine greys « Créer », the wand, the Éclipse and the request, and says why (0.6.175)', async () => {
  // (Audit of 21/11, A4 and B6. During a creation of the Chat or of the Studio, or while Moodix answered,
  // « Créer » stayed lit: its click was refused there without a word, and the take was noted « Échec · La
  // création n'a pas pu commencer. »; the wand and the Éclipse said « La génération utilise le GPU. »)
  const HELD = 'Génération en cours dans cette conversation : attendez sa fin.';
  let why = '';
  const { f, asked } = await series({
    texts: ['Il lève les yeux.', ''],
    write: () => new Promise(() => {}),
    more: { busyWith: () => why, enrich: () => new Promise(() => {}), arrange: () => new Promise(() => {}) },
  });
  const wand = () => f.get('bobine-go-wand')[0],
    agent = () => f.get('bobine-go-agent')[0],
    send = () => f.get('bobine-ask-send')[0],
    field = () => f.get('bobine-ask-words')[0],
    waits = () => f.get('bobine-waits').map(line => [line.textContent, line.hidden]),
    greyed = () => [f.goMain().disabled, wand().disabled, agent().disabled, send().disabled];
  Object.assign(field(), { value: 'Un film sur la mer' }).oninput();
  assert.deepEqual([greyed(), waits(), field().disabled], [[false, false, false, false], [['', true]], false]);
  // A work begins outside (the Studio says which): everything that would ask the card or Moodix AI waits,
  // and the sentence above « Créer » says why. The words of a request can still be written. (0.6.200) Short, on
  // one line at 1280 × 720; whole in its bubble, and in that of « Créer ».
  why = HELD;
  f.ui.busyChanged();
  assert.deepEqual([greyed(), waits(), field().disabled], [[true, true, true, true], [['Attendez la fin de la génération en cours.', false]], false]);
  assert.deepEqual([f.get('bobine-waits')[0].title, f.goMain().dataset.tip], [HELD, HELD]);
  // Asked all the same (a key, a click sent before the grey): said, and nothing begins.
  const said = f.notices.length;
  f.goMain().onclick();
  agent().onclick();
  wand().onclick();
  field().onkeydown({ key: 'Enter', preventDefault() {} });
  await settle();
  const state = f.ui.state();
  assert.deepEqual([f.notices.slice(said), asked.length, state.writing, state.wand, state.arranging, state.filling], [[HELD, HELD, HELD, HELD], 0, null, false, null, null]);
  // The work over: lit again, nothing said.
  why = '';
  f.ui.busyChanged();
  assert.deepEqual([greyed(), waits()], [[false, false, false, false], [['', true]]]);
  // At a work of its own the Bobine says it itself, whatever goes on outside (the Studio never names
  // the take the Bobine is making; if it did, nothing of it is shown here).
  f.goMain().onclick();
  await settle();
  why = HELD;
  f.ui.busyChanged();
  assert.deepEqual([asked.length, f.ui.state().filling.stage, waits()], [1, 'running', [['', true]]]);
});

test('a take the Studio refuses to begin is no failure: its reason is said, the series ends, the take is still to create (0.6.175)', async () => {
  // (A work begun outside between two takes of a series, or between the click and the request.)
  const { f, asked, answers } = await series();
  f.goMain().onclick();
  await settle();
  const said = f.notices.length;
  answers[0].reject(Object.assign(new Error('Attendez la fin de la réponse en cours.'), { refused: true }));
  await settle();
  await settle();
  let state = f.ui.state();
  assert.deepEqual([asked.length, state.filling, state.failed.size, f.notices.slice(said)], [1, null, 0, ['Attendez la fin de la réponse en cours.']]);
  assert.deepEqual([f.lines().some(line => line[1] === 'Échec' || line[3]), f.get('bobine-line').length, f.go(), f.goMain().disabled], [false, 2, 'Créer 2 prises', false]);
  // The user said no himself (what the creation would cost him): nothing to say again.
  f.goMain().onclick();
  await settle();
  answers[1].reject(Object.assign(new Error(''), { refused: true }));
  await settle();
  await settle();
  state = f.ui.state();
  assert.deepEqual([asked.length, state.filling, state.failed.size, f.notices.length, f.go()], [2, null, 0, said + 1, 'Créer 2 prises']);
});

test('a take stopped from outside the Bobine is a stop, not a failure: nothing is noted, the series ends (0.6.176)', async () => {
  // (Audit of 21/11, A5. « Arrêter » of the Studio or « Interrompre la réponse » of the Chat during a take of
  // the Bobine: it was noted « Échec · Génération arrêtée. » or « Génération annulée. »; only its own
  // « Arrêter » counted as a stop.)
  const { f, asked, answers } = await series();
  f.goMain().onclick();
  await settle();
  const said = f.notices.length;
  answers[0].reject(Object.assign(new Error('Génération arrêtée.'), { stopped: true }));
  await settle();
  await settle();
  const state = f.ui.state();
  assert.deepEqual([asked.length, state.filling, state.making, state.failed.size, f.notices.length], [1, null, null, 0, said]);
  assert.deepEqual([f.lines().some(line => line[1] === 'Échec' || line[3]), f.get('bobine-line').length, f.go(), f.goMain().disabled], [false, 2, 'Créer 2 prises', false]);
  // (A fault of the engine is still one.)
  f.goMain().onclick();
  await settle();
  answers[1].reject(new Error('Mémoire vidéo insuffisante.'));
  await settle();
  await settle();
  assert.deepEqual([f.ui.state().failed.size, f.lines()[0].slice(1, 2), f.lines()[0][3]], [1, ['Échec'], 'Mémoire vidéo insuffisante.']);
});

test('a creation in pause is not taken up again while a work goes on outside the Bobine (0.6.175)', async () => {
  let why = '';
  const { f, asked, answers } = await series({ more: { busyWith: () => why } });
  f.goMain().onclick();
  await settle();
  f.button('Mettre en pause après cette prise').onclick();
  f.runs.push(made(50, 121));
  answers[0].resolve(f.runs.at(-1));
  await settle();
  await settle();
  assert.deepEqual([f.go(), f.goMain().disabled, f.get('bobine-waits')[0].hidden], ['Reprendre · 1 sur 2', false, true]);
  // A creation begins in the Chat meanwhile: « Reprendre » waits for it, and says so.
  why = 'Génération en cours dans cette conversation : attendez sa fin.';
  f.ui.busyChanged();
  assert.deepEqual([f.go(), f.goMain().disabled, f.get('bobine-waits')[0].textContent], ['Reprendre · 1 sur 2', true, 'Attendez la fin de la génération en cours.']);
  // (Its click sent all the same: said, the second take is not asked.)
  f.goMain().onclick();
  await settle();
  assert.deepEqual([asked.length, f.ui.state().filling.stage, f.notices.at(-1)], [1, 'paused', why]);
  why = '';
  f.ui.busyChanged();
  f.goMain().onclick();
  await settle();
  assert.deepEqual([asked.length, f.ui.state().filling.stage, f.goMain().disabled], [2, 'running', true]);
});

// ------------------------------------------------------------------ gestures and greyed buttons (0.6.194, audit of 21/11)
// (Audit of 21/11, A4 and point 6 of the overload check: « Raccords » has nothing to create, and « Créer »
// was greyed with nothing to say why, nor where to begin. The rule of the page: greyed, its reason said.)
const NOTHING = 'Aucune prise à créer dans cette bobine.',
  BEGIN = 'Cliquez dans la piste Prises, là où elle est vide, pour poser une prise à créer.',
  INVITE = 'Ce qui se passe dans cette prise';
/** What « Créer » says under the pointer (help-tips.mjs shows it): null when it says nothing. */
const tipOf = f => f.goMain().dataset.tip ?? null;

test('an empty « À créer » says where to begin; « Créer » greyed says why: nothing to create, a text to write (0.6.194)', async () => {
  const f = await setup({ create: async () => null }).open();
  // A new bobine: nothing to create, said on the button; the panel says where to begin.
  assert.deepEqual([f.goMain().disabled, tipOf(f), f.said('bobine-none')], [true, NOTHING, [BEGIN]]);
  // Its takes all made (« Raccords »): the same.
  f.get('montage-take')[0].ondblclick();
  assert.deepEqual([f.plans().length, f.goMain().disabled, tipOf(f), f.said('bobine-none')], [1, true, NOTHING, [BEGIN]]);
  // The gesture it says is the one that lays a take to create: a click in the void of the track « Prises ».
  f.lanes()[0].onclick({ clientX: 900, target: f.lanes()[0] });
  assert.deepEqual(f.ui.state().montage.plans.map(plan => Boolean(plan.todo)), [false, true]);
  // Its line takes the place of the sentence; its empty field says what it is for; « Créer » says what is missing.
  assert.deepEqual([f.said('bobine-none'), f.get('bobine-line-words').map(field => field.placeholder)], [[], [INVITE]]);
  assert.deepEqual([f.goMain().disabled, tipOf(f)], [true, 'Écrivez ce qui se passe dans la prise à créer.']);
  // Two without their text: said of both.
  f.lanes()[0].onclick({ clientX: 990, target: f.lanes()[0] });
  assert.deepEqual([f.get('bobine-line').length, tipOf(f)], [2, 'Écrivez ce qui se passe dans les prises à créer.']);
  // A text written: it can be pressed, and says nothing more under the pointer.
  f.write(0, 'Il lève les yeux.');
  assert.deepEqual([f.go(), f.goMain().disabled, tipOf(f)], ['Créer 1 prise', false, null]);
  // (Never under 12 px, in the quiet colour of what is said above the button.)
  const { readFile } = await import('node:fs/promises');
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n'),
    at = css.lastIndexOf('.bobine-none {');
  assert.notEqual(at, -1);
  assert.match(css.slice(at, css.indexOf('}', at)), /font: 400 12\.5px\/1\.4 var\(--font-ui\);\n  color: var\(--muted\);/);
});

test('« Créer » greyed says why whatever holds it: its model, the video before it, Moodix AI at work, a work elsewhere (0.6.194)', async () => {
  // Its model not on this computer (nothing to download): the sentence above the button, under the pointer too.
  let { f } = await series({ times: { workflowName: 'LTX 2.5', missing: true } });
  assert.deepEqual([f.goMain().disabled, tipOf(f)], [true, 'LTX 2.5 n’est pas sur cet ordinateur.']);
  // A suite whose video stops before its end: what its line says.
  const cut = {
    schemaVersion: 1, id: id(960), name: 'Coupée', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
    plans: [
      { id: id(961), at: 0, kind: 'video', source: { conversationId: C, runId: id(1), output: 0 }, from: 0, to: 3, frame: 'fit', volume: 1 },
      { id: id(962), at: 3, kind: 'video', todo: { prompt: 'Il se retourne.', suite: true }, from: 0, to: 4, frame: 'fit', volume: 1 },
    ],
  };
  f = await setup({ stored: [cut], create: async () => null }).open();
  assert.deepEqual([f.goMain().disabled, tipOf(f)], [true, 'La vidéo d’avant est coupée avant sa fin : rendez-lui sa fin, ou posez une image de début.']);
  // Moodix AI writes the takes: the sentence of the Bobine; the field it writes in has no invitation (its words go there).
  ({ f } = await series({ texts: ['', ''], write: pen().write }));
  f.get('bobine-go-agent')[0].onclick();
  await settle();
  assert.deepEqual([f.goMain().disabled, tipOf(f)], [true, 'Moodix AI écrit les prises : attendez la fin, ou arrêtez l’écriture.']);
  assert.deepEqual(f.get('bobine-line-words').map(field => field.placeholder ?? ''), ['', INVITE]);
  // Takes being created.
  ({ f } = await series());
  f.goMain().onclick();
  await settle();
  assert.deepEqual([f.goMain().disabled, tipOf(f)], [true, 'Des prises sont en cours de création : attendez la fin, ou arrêtez.']);
  // A text being enriched.
  f = await setup({ create: async () => null, enrich: () => new Promise(() => {}) }).open();
  f.lanes()[0].onclick({ clientX: 300, target: f.lanes()[0] });
  f.write(0, 'Il lève les yeux.');
  f.get('bobine-go-wand')[0].onclick();
  f.get('bobine-line')[0].onclick({ target: f.get('bobine-line')[0] });
  assert.deepEqual([f.ui.state().enrichingId, f.goMain().disabled, tipOf(f)], [f.ui.state().montage.plans[0].id, true, 'Moodix AI enrichit le texte d’une prise : attendez la fin.']);
  // Moodix AI arranges the bobine: greyed too, its sentence said (lit, its click was refused without a
  // word); the takes it lays will fill « À créer »: no sentence of where to begin meanwhile.
  let { f: g, type, enter } = await asking();
  assert.deepEqual(g.said('bobine-none'), [BEGIN]);
  g.lanes()[0].onclick({ clientX: 900, target: g.lanes()[0] });
  g.write(0, 'Il lève les yeux.');
  assert.deepEqual([g.go(), g.goMain().disabled], ['Créer 1 prise', false]);
  type('Invente la suite.');
  enter();
  await settle();
  assert.deepEqual([Boolean(g.ui.state().arranging), g.goMain().disabled, tipOf(g)], [true, true, 'Moodix AI arrange la bobine : attendez la fin, ou arrêtez.']);
  ({ f: g, type, enter } = await asking());
  type('Invente un film.');
  enter();
  await settle();
  assert.deepEqual([Boolean(g.ui.state().arranging), g.said('bobine-none'), tipOf(g)], [true, [], 'Moodix AI arrange la bobine : attendez la fin, ou arrêtez.']);
  // A work going on elsewhere: the sentence above the button, under the pointer too; gone with it.
  let why = '';
  ({ f } = await series({ more: { busyWith: () => why } }));
  assert.deepEqual([f.go(), f.goMain().disabled, tipOf(f)], ['Créer 2 prises', false, null]);
  why = 'Génération en cours dans cette conversation : attendez sa fin.';
  f.ui.busyChanged();
  assert.deepEqual([f.goMain().disabled, tipOf(f), f.get('bobine-waits')[0].textContent], [true, why, 'Attendez la fin de la génération en cours.']);
  why = '';
  f.ui.busyChanged();
  assert.deepEqual([f.goMain().disabled, tipOf(f)], [false, null]);
});

test('the kinds of takes of the Bobine are in the order of the Archives: Tout, Images, Vidéos, Sons (0.6.194)', async () => {
  // (Audit of 21/11, B9: « Tout, Vidéos, Images, Sons » here, « Tout, Images, Vidéos, Sons » there.)
  const f = await setup().open();
  assert.deepEqual(f.said('montage-filter'), ['Tout', 'Images', 'Vidéos', 'Sons']);
  assert.deepEqual(f.said('montage-filter'), KINDS.filter(kind => !['bobine', 'object'].includes(kind.id)).map(kind => kind.label));
  // Each shows what it says.
  const shown = at => (f.get('montage-filter')[at].onclick(), f.said('montage-take-number'));
  assert.deepEqual([shown(1), shown(2), shown(3), shown(0)], [['Prise 3'], ['Prise 1', 'Prise 2'], ['Prise 4'], ['Prise 1', 'Prise 2', 'Prise 3', 'Prise 4']]);
});

test('(0.6.210) the pieces of a take to create, in its line: Début, Fin, « + » and its list; changed or taken away there, the track Images follows', async () => {
  // (LOTS.md, lot 13; captures 103 and 104) Where « Nouvelle prise · images de début et de fin » was written. The
  // words are those of the plateau of the Studio and of a card of the Chat (public/pieces.mjs).
  const { PIECE_WORDS, PIECES } = await import('../public/pieces.mjs');
  const f = await setup({ extra: photos(), create: async () => null, estimate: async () => ({ workflowName: 'LTX 2.5' }) }).open();
  lay(f);
  await f.later();
  // (A press on a piece or on « + » is not one on its line, which would be drawn again under its list.)
  const press = target => {
      let stopped = 0;
      target.onclick({ stopPropagation: () => stopped++ });
      assert.equal(stopped, 1, 'the press stays on the piece');
    },
    photosOf = at => f.ui.state().montage.plans[at].photos ?? {},
    pins = () => laid(f).map(pin => [pin.style.backgroundImage, pin.textContent]);
  // The first from an image to an image, the second towards its own: their pieces, then « + ». (0.6.462, Bobine Pro, B05)
  // The place of its start drawn empty, in dashes, while its model takes it.
  assert.deepEqual(f.pieces(), [[PIECE_WORDS.start_image, PIECE_WORDS.end_image, '+'], [PIECE_WORDS.start_image, PIECE_WORDS.end_image, '+']]);
  assert.deepEqual([f.pieces(), f.holes()], [[['Début', 'Fin', '+'], ['Début', 'Fin', '+']], [[], ['Début']]]);
  // Empty: the sign Image in its box; pressed, the images of the project (below).
  const hole = f.piece(1, 'Début');
  assert.deepEqual(
    [hole.tagName, hole.className, hole.children[0].className, find(hole.children[0], 'icon-image').length, hole.attributes['aria-label'], hole.attributes['aria-haspopup'], hole.dataset.tip, hole.dataset.side],
    ['BUTTON', 'bobine-piece is-empty', 'bobine-piece-box', 1, 'Image de début : choisir une image', 'dialog', 'Image de début : choisissez-la, ou glissez une image ici', 'start'],
  );
  // What it is stays the name of that row, for a screen reader; nothing else is written in the line.
  assert.deepEqual(f.get('bobine-line-middle').map(row => [row.attributes.role, row.attributes['aria-label']]), [
    ['group', 'Nouvelle prise · images de début et de fin'],
    ['group', 'Nouvelle prise · image de fin'],
  ]);
  assert.equal(f.get('bobine-line-what').length, 0);
  // A piece: the picture of its image in its box, its word under it, what it is under the pointer.
  const start = f.piece(0, 'Début');
  assert.deepEqual([start.tagName, start.children[0].className, start.children[0].children[0].tagName, start.children[0].children[0].src, start.children[1].className, start.attributes['aria-label'], start.dataset.tip, start.dataset.side, start.dataset.missing, start.disabled], [
    'BUTTON', 'bobine-piece-box', 'IMG', '/thumb/3', 'bobine-piece-word', 'Image de début · Prise 3', 'Image de début · Prise 3', 'start', 'false', false,
  ]);
  assert.equal(f.piece(1, 'Fin').attributes['aria-label'], 'Image de fin · Prise 6');

  // « + »: what the take can still be given, then what the Bobine does not make, greyed with its reason.
  const chosen = f.ui.state().chosen,
    add = f.adder(1);
  assert.deepEqual([add.attributes['aria-label'], add.attributes['aria-haspopup'], add.attributes['aria-expanded'], add.disabled, add.dataset.tip], ['Ajouter une pièce', 'menu', 'false', false, 'Ajouter une pièce : une image de début, de fin, un sujet…']);
  press(add);
  const outside = 'Pas dans la Bobine : toutes ses prises sont faites par LTX 2.5.';
  // (0.6.462, B05) A subject: its model not known here, nothing is refused.
  assert.deepEqual(f.choices(), [
    ['Image de début', '', ''],
    ['Image de fin', 'déjà donnée', 'Image de fin : déjà donnée. Cliquez sur sa pièce pour en changer.'],
    ['Sujet', '', ''],
    '—',
    ['Vidéo à suivre', 'avec SCAIL-2', outside],
    ['Personnage', 'avec SCAIL-2', outside],
  ]);
  assert.deepEqual([PIECES.follow.name, PIECES.character.name, PIECES.end_image.given], ['Vidéo à suivre', 'Personnage', 'déjà donnée']);
  const list = f.menu();
  assert.deepEqual([list.attributes.role, list.attributes['aria-label'], add.attributes['aria-expanded'], f.heard('pointerdown')], ['menu', 'Ajouter une pièce', 'true', true]);
  // One of our lists of glass, in « À créer » and not in its line; the reasons at its left (it is against the edge
  // of the page); its first choice in hand; the line was not pressed (its take is not chosen for it).
  assert.ok(list.className.split(' ').includes('glass-menu'));
  assert.equal(list.parent, f.get('bobine-create')[0]);
  assert.deepEqual(list.children.filter(item => item.dataset.tip).map(item => [item.dataset.tipSide, item.attributes['aria-disabled'], item.attributes['aria-label'] ?? null]), [
    ['left', 'true', 'Image de fin, déjà donnée'],
    ['left', 'true', 'Vidéo à suivre, avec SCAIL-2'],
    ['left', 'true', 'Personnage, avec SCAIL-2'],
  ]);
  assert.equal(f.focused(), list.children[0]);
  assert.equal(f.ui.state().chosen, chosen);
  // A greyed choice does nothing; the arrows go through every choice, the greyed ones too.
  list.children[1].onclick();
  assert.equal(f.menu(), list);
  list.onkeydown({ key: 'ArrowDown', preventDefault() {}, stopPropagation() {} });
  assert.equal(f.focused(), list.children[1]);
  list.onkeydown({ key: 'End', preventDefault() {}, stopPropagation() {} });
  assert.equal(f.focused(), list.children[5]);
  list.onkeydown({ key: 'ArrowDown', preventDefault() {}, stopPropagation() {} });
  assert.equal(f.focused(), list.children[0], 'from the last to the first');
  // Échap closes it, the focus back on « + »; pressed again, « + » closes it too.
  let stopped = 0;
  list.onkeydown({ key: 'Escape', preventDefault() {}, stopPropagation: () => stopped++ });
  assert.deepEqual([f.menu(), list.removed, add.attributes['aria-expanded'], f.heard('pointerdown'), f.focused(), stopped], [undefined, true, 'false', false, add, 1]);
  press(add);
  press(add);
  assert.equal(f.menu(), undefined);
  // Tab leaves it: closed.
  press(add);
  f.menu().onkeydown({ key: 'Tab', preventDefault() {}, stopPropagation() {} });
  assert.equal(f.menu(), undefined);
  // « Image de début »: « Créations du projet », the images of the project, in the order of « Prises ».
  // (The other take chosen meanwhile: the image taken chooses the take it goes to.)
  f.get('bobine-line')[0].onclick({ target: f.get('bobine-line')[0] });
  assert.equal(f.ui.state().chosen, f.ui.state().montage.plans[0].id);
  press(f.adder(1));
  f.choose('Image de début');
  const picker = f.menu();
  assert.deepEqual([picker.className, picker.attributes.role, picker.attributes['aria-label'], find(picker, 'bobine-pick-title')[0].textContent], [
    'glass-menu bobine-piece-menu bobine-pick', 'dialog', 'Image de début : créations du projet', 'Créations du projet',
  ]);
  const picks = () => f.get('bobine-pick-item');
  assert.deepEqual(picks().map(pick => [pick.attributes['aria-label'], pick.children[0].src, pick.attributes['aria-pressed']]), [
    ['Prendre : Prise 3', '/thumb/3', 'false'],
    ['Prendre : Prise 5', '/thumb/5', 'false'],
    ['Prendre : Prise 6', '/thumb/6', 'false'],
  ]);
  assert.deepEqual([f.adder(1).attributes['aria-expanded'], f.focused()], ['true', picks()[0]]);
  // The one taken is its start: its piece, and its image on the track Images, as one dropped there.
  picks()[1].onclick();
  assert.deepEqual([f.menu(), f.heard('pointerdown')], [undefined, false]);
  assert.deepEqual(photosOf(1).start, { conversationId: C, runId: id(5), output: 0 });
  assert.deepEqual(f.pieces(), [['Début', 'Fin', '+'], ['Début', 'Fin', '+']]);
  assert.deepEqual(pins(), [['url("/thumb/3")', 'Début'], ['url("/thumb/5")', 'Fin'], ['url("/thumb/5")', 'Début'], ['url("/thumb/6")', 'Fin']]);
  assert.equal(f.lines()[1][2], 'Nouvelle prise · images de début et de fin');
  assert.equal(f.ui.state().chosen, f.ui.state().montage.plans[1].id);
  // Both given: « + » still says so.
  press(f.adder(1));
  assert.deepEqual(f.choices().slice(0, 2).map(choice => choice.slice(0, 2)), [['Image de début', 'déjà donnée'], ['Image de fin', 'déjà donnée']]);
  // A piece pressed: « Changer… » and « Retirer l’image de fin », the words of the small bar of its take. The list
  // of « + » closes for it: one at a time.
  const end = f.piece(1, 'Fin');
  assert.deepEqual([end.attributes['aria-haspopup'], end.attributes['aria-expanded']], ['menu', 'false']);
  press(end);
  assert.deepEqual([f.get('bobine-piece-menu').length, f.menu().attributes['aria-label'], end.attributes['aria-expanded'], f.adder(1).attributes['aria-expanded']], [1, 'Image de fin', 'true', 'false']);
  assert.deepEqual(f.choices(), [['Changer…', '', ''], ['Retirer l’image de fin', '', '']]);
  assert.ok(f.popLabels().includes('Retirer l’image de fin'));
  // Pressed again, it closes its list.
  press(end);
  assert.deepEqual([f.menu(), end.attributes['aria-expanded'], f.focused()], [undefined, 'false', end]);
  // « Changer… »: the one it has is marked; another taken replaces it.
  press(end);
  f.choose('Changer…');
  assert.deepEqual(picks().map(pick => pick.attributes['aria-pressed']), ['false', 'false', 'true']);
  assert.equal(f.menu().attributes['aria-label'], 'Image de fin : créations du projet');
  picks()[0].onclick();
  assert.deepEqual([photosOf(1).end, f.piece(1, 'Fin').attributes['aria-label']], [{ conversationId: C, runId: id(3), output: 0 }, 'Image de fin · Prise 3']);
  // « Retirer l’image de début »: gone from the line and from the track; one step of « Annuler » gives it back.
  press(f.piece(1, 'Début'));
  assert.deepEqual(f.choices().map(choice => choice[0]), ['Changer…', 'Retirer l’image de début']);
  f.choose('Retirer l’image de début');
  assert.deepEqual([photosOf(1), f.pieces()[1], f.holes()[1], f.menu(), f.lines()[1][2]], [{ end: { conversationId: C, runId: id(3), output: 0 } }, ['Début', 'Fin', '+'], ['Début'], undefined, 'Nouvelle prise · image de fin']);
  assert.deepEqual(pins(), [['url("/thumb/3")', 'Début'], ['url("/thumb/5")', 'Fin'], ['url("/thumb/3")', 'Fin']]);
  f.pageKey('z', { ctrlKey: true });
  assert.deepEqual([f.pieces()[1], f.holes()[1]], [['Début', 'Fin', '+'], []]);
  // The menu of « Exporter » and a list of a line: never both.
  press(f.adder(0));
  f.get('montage-export')[0].onclick();
  assert.deepEqual([f.get('bobine-piece-menu').length, f.get('bobine-export-menu').length], [0, 1]);
  press(f.adder(0));
  assert.deepEqual([f.get('bobine-piece-menu').length, f.get('bobine-export-menu').length], [1, 0]);
  // A press beside it closes it; in it, or on what opened it, does not.
  const open = f.menu();
  f.pagePress(open.children[0]);
  f.pagePress(f.adder(0));
  assert.equal(f.menu(), open);
  f.pagePress(f.get('bobine-line')[0]);
  assert.equal(f.menu(), undefined);
  // A line drawn again (its take chosen) takes its list with it: the list never points at a piece that is gone.
  press(f.adder(0));
  f.get('bobine-line')[1].onclick({ target: f.get('bobine-line')[1] });
  assert.deepEqual([f.get('bobine-piece-menu').length, f.heard('pointerdown')], [0, false]);
  // The page left with a list open: closed, nothing of it heard any more.
  press(f.adder(0));
  const left = f.menu();
  await f.ui.leave();
  assert.deepEqual([left.removed, f.heard('pointerdown')], [true, false]);
  // The model of the takes is said as its line says it (another one than LTX 2.5 on a computer without it).
  const other = await setup({ extra: photos(), create: async () => null, estimate: async () => ({ workflowName: 'MiniMax H3 Omni' }) }).open();
  lay(other);
  await other.later();
  press(other.adder(0));
  assert.equal(other.choices()[4][2], 'Pas dans la Bobine : toutes ses prises sont faites par MiniMax H3 Omni.');
});

test('(0.6.210) a suite has « À prolonger » for its first piece, the video it goes on from; a take whose image is gone says so on its piece', async () => {
  // (LOTS.md, point 7: not drawn; as in the Studio since 0.6.207.) Eight seconds of takes on 2000 pixels.
  const f = await setup({ extra: photos(), create: async () => null, width: 2000 }).open();
  for (const at of [0, 2]) f.get('montage-take')[at].ondblclick();
  const grips = () => find(f.root, 'montage-grip'),
    press = target => target.onclick({ stopPropagation() {} });
  f.press(grips()[1], 500);
  f.pointer.move(700);
  f.pointer.up();
  // (0.6.462, Bobine Pro, B05) The place of its end empty, in dashes.
  assert.deepEqual([f.lines().map(line => line[2]), f.pieces(), f.holes()], [['Suite de la prise 1'], [['À prolonger', 'Fin', '+']], [['Fin']]]);
  // The clip it goes on from: its picture, what it is under the pointer; nothing opens from it, it is the take before.
  const clip = f.piece(0, 'À prolonger');
  assert.deepEqual([clip.tagName, clip.className, clip.children[0].children[0].src, clip.dataset.tip, clip.onclick ?? null, clip.attributes['aria-haspopup'] ?? null], [
    'SPAN', 'bobine-piece is-fixed', '/thumb/1', 'Suite de la prise 1', null, null,
  ]);
  // No start of its own: « Image de début » greyed, in the words of the track Images when an image is dropped there.
  press(f.adder(0));
  assert.deepEqual(f.choices().slice(0, 2), [
    ['Image de début', '', 'Une suite part de la fin de sa vidéo : elle n’a que son image de fin.'],
    ['Image de fin', '', ''],
  ]);
  // Its end given from the list: « À prolonger », « Fin ».
  f.choose('Image de fin');
  f.get('bobine-pick-item')[0].onclick();
  assert.deepEqual([f.pieces(), f.holes(), f.lines()[0][2]], [[['À prolonger', 'Fin', '+']], [[]], 'Suite de la prise 1 · image de fin']);

  // Images taken out of the project since: their pieces say so, in amber; they can still be changed or taken away.
  const photo = n => ({ conversationId: C, runId: id(n), output: 0 }),
    stored = photos => ({
      schemaVersion: 1, id: id(960), name: 'Le phare', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
      plans: [{ id: id(961), kind: 'video', todo: { prompt: 'Le phare s’allume.' }, from: 0, to: 5, frame: 'fit', volume: 1, ...(photos ? { photos } : {}) }],
    });
  const gone = await setup({ stored: [stored({ start: photo(42), end: photo(3) })], create: async () => null }).open();
  await settle();
  const [lost, kept] = [gone.piece(0, 'Début'), gone.piece(0, 'Fin')];
  assert.deepEqual([lost.dataset.missing, lost.attributes['aria-label'], lost.children[0].children[0].tagName === 'IMG', kept.dataset.missing, kept.attributes['aria-label']], [
    'true', 'Image de début : sa prise n’est plus dans le projet', false, 'false', 'Image de fin · Prise 3',
  ]);
  press(lost);
  assert.deepEqual(gone.choices().map(choice => choice[0]), ['Changer…', 'Retirer l’image de début']);
  // A take to create without any image: its two places empty, then « + ». (0.6.462) Its empty end pressed: « Créations du
  // projet », which says there is no image in the project.
  const bare = await setup({ stored: [stored(null)], create: async () => null, base: false, extra: [take(7, 'video', { parameters: { frames: 80, fps: 16 } })] }).open();
  await settle();
  assert.deepEqual([bare.pieces(), bare.holes()], [[['Début', 'Fin', '+']], [['Début', 'Fin']]]);
  press(bare.piece(0, 'Fin'));
  assert.deepEqual([bare.menu().attributes['aria-label'], bare.piece(0, 'Fin').attributes['aria-expanded']], ['Image de fin : créations du projet', 'true']);
  // Pressed again, it closes it.
  press(bare.piece(0, 'Fin'));
  assert.equal(bare.menu(), undefined);
  press(bare.adder(0));
  bare.choose('Image de fin');
  assert.deepEqual([bare.get('bobine-pick-item').length, bare.said('bobine-pick-none'), bare.get('bobine-pick-grid').length], [0, ['Aucune image dans ce projet pour l’instant.'], 0]);
  // (Échap closes it with nothing in hand.)
  bare.menu().onkeydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  assert.equal(bare.menu(), undefined);
});

test('(0.6.210) while a take is made, the pieces of every line and their « + » are greyed, with why; a list open closes', async () => {
  const f = await setup({ extra: photos(), create: () => new Promise(() => {}), estimate: async () => ({ workflowName: 'LTX 2.5' }) }).open();
  lay(f);
  f.write(0, 'Il lève les yeux.');
  await f.later();
  f.adder(1).onclick({ stopPropagation() {} });
  assert.equal(f.get('bobine-piece-menu').length, 1);
  f.goMain().onclick();
  await settle();
  // (The words of what is refused then, whatever is tried on the bobine: `refusal`.)
  const why = 'Des prises sont en cours de création : attendez la fin, ou arrêtez.';
  assert.equal(f.get('bobine-piece-menu').length, 0);
  // (0.6.462) The empty place of the start of the second too.
  assert.deepEqual([...f.get('bobine-piece'), ...f.get('bobine-piece-add')].map(control => [control.disabled, control.dataset.tip]), Array(6).fill([true, why]));
  // (Their words stay: what the take is made from is still read.)
  assert.deepEqual(f.pieces(), [['Début', 'Fin', '+'], ['Début', 'Fin', '+']]);
  // An image dropped on the track Images then is refused in the same words.
  f.get('montage-take')[2].ondragstart({ dataTransfer: { setData() {} } });
  f.photos().ondrop(event(900));
  assert.equal(f.notices.at(-1), why);
});

test('(0.6.210) the styles of the pieces of a line: 26 px high, 12 px words; (0.6.460) each line a card; three lines of text while a take is made', async () => {
  const { readFile } = await import('node:fs/promises');
  // (`nth`: the rule of that name written again further down the sheet, where it is.)
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n'),
    rule = (selector, nth = 0) => {
      let at = -1;
      for (let seen = 0; seen <= nth; seen++) at = css.indexOf('\n' + selector + ' {', at + 1);
      assert.ok(at >= 0, selector);
      return css.slice(at, css.indexOf('}', at));
    };
  // (0.6.462, Bobine Pro, B05) 54 × 44, 6 px apart, the word under its box, 10 px under it, in 12 px TX3 (11 on the mockup:
  // 12 px at least); an empty one in dashes; « + » 28 × 44. In a low window: 40 × 30 without their words.
  assert.match(rule('.bobine-pieces'), /flex-wrap: wrap;\s+align-items: flex-start;\s+gap: 10px 6px;/);
  assert.match(rule('#bobine-view .bobine-piece'), /flex-direction: column;\s+align-items: center;\s+gap: 10px;[\s\S]*width: 54px;/);
  assert.match(rule('#bobine-view .bobine-piece'), /color: var\(--text-3\);\s+font: 400 12px\/1 var\(--font-ui\);/);
  assert.match(rule('#bobine-view .bobine-piece-box'), /width: 54px;\s+height: 44px;\s+overflow: hidden;\s+border: 1px solid rgba\(238, 232, 222, 0\.12\);\s+border-radius: 6px;/);
  assert.match(rule('#bobine-view .bobine-piece-box > img'), /width: 100%;\s+height: 100%;\s+object-fit: cover;/);
  assert.match(rule('#bobine-view .bobine-piece.is-empty > .bobine-piece-box'), /border-style: dashed;/);
  assert.match(rule('#bobine-view .bobine-piece-add'), /width: 28px;\s+height: 44px;[\s\S]*border: 1px solid rgba\(238, 232, 222, 0\.12\);\s+border-radius: 6px;/);
  assert.match(rule("#bobine-view .bobine-piece:disabled,\n#bobine-view .bobine-piece-add:disabled,\n#bobine-view .bobine-piece-add[aria-disabled='true']"), /opacity: 0\.45;/);
  assert.match(rule("#bobine-view .bobine-piece[data-missing='true'] > .bobine-piece-box"), /border-color: rgba\(214, 160, 90, 0\.55\);/);
  assert.match(css, /@media \(max-height: 800px\) \{\n  #bobine-view \.bobine-piece \{\n    width: 40px;\n    gap: 0;\n  \}\n  #bobine-view \.bobine-piece-box \{\n    width: 40px;\n    height: 30px;\n  \}\n  #bobine-view \.bobine-piece-word \{\n    display: none;\n  \}\n  #bobine-view \.bobine-piece-add \{\n    height: 30px;\n  \}\n\}/);
  // Its subjects on the track: 18 px at its bottom left.
  assert.match(rule('#bobine-view .montage-piece-subjects'), /left: 8px;\s+bottom: 8px;\s+display: flex;\s+gap: 3px;/);
  // (0.6.516) Square, as everything laid on the timeline.
  assert.match(rule('#bobine-view .montage-piece-subject'), /width: 18px;\s+height: 18px;[\s\S]*border-radius: 0;/);
  // (Captures 103 and 103b) To hold at 1280 × 720. (0.6.460, Bobine Pro, B01) Each line a card: no margins to take
  // off above the first and under the last any more.
  assert.doesNotMatch(css, /\.bobine-lines > \.bobine-line:(first|last)-child/);
  assert.match(rule('.bobine-line'), /gap: 11px;\n  padding: 11px;\n  border: 1px solid rgba\(238, 232, 222, 0\.07\);\n  border-radius: 10px;\n  background: rgba\(238, 232, 222, 0\.035\);/);
  assert.match(rule("#bobine-view .bobine-desk .bobine-line[data-state='making'] textarea.bobine-line-words"), /max-height: calc\(3lh \+ 18px\);/);
  // Never a line cut in two at the foot of the field (it showed in capture 103): a whole number of lines (its
  // margins, 16 px, and its frame, 2 px, beside them: the frame was taken from the last one), and its bottom
  // margin, where the top of the next line showed, covered by the ground of the field; a block, which left 6 px
  // empty under it. (0.6.460, B01) 66 px at least: two lines and 8 px more, as on the mockup.
  const field = rule('#bobine-view .bobine-desk textarea.bobine-line-words', 1);
  assert.match(field, /display: block;/);
  assert.match(field, /min-height: calc\(2lh \+ 26px\);\s+max-height: calc\(4lh \+ 18px\);/);
  assert.match(rule('#bobine-view .bobine-desk textarea.bobine-line-words'), /padding: 8px 10px;[\s\S]*line-height: 20px;/);
  const cover = rule('#bobine-view .bobine-line-field::after');
  assert.match(cover, /bottom: 1px;\s+left: 1px;\s+height: 8px;/);
  assert.match(cover, /background: var\(--field\);/);
  assert.match(cover, /right: 12px;/);
  assert.match(cover, /pointer-events: none;/);
  // Its lists: the name at the left, what is said of it at the right, as « Ajouter » of the Studio.
  assert.match(rule('.glass-menu.bobine-piece-menu .glass-menu-item'), /justify-content: space-between;/);
  assert.match(rule('.bobine-pick-grid'), /grid-template-columns: repeat\(4, 1fr\);/);
  assert.doesNotMatch(css, /\.bobine-line-what\b/);
  // The Bobine reads the table of the pieces, and writes none of its words itself in its lines.
  const source = await readFile(new URL('../public/montage.mjs', import.meta.url), 'utf8');
  assert.match(source, /from '\.\/pieces\.mjs'/);
});

test('a bobine asked from the Archives is not opened in the place of one whose take is being created (0.6.295)', async () => {
  // (Its menu of the fil is greyed meanwhile, « Supprimer » refuses; the card of the Archives opened it all the same.)
  const film = more => ({
      ...{ schemaVersion: 1, format: '16:9', width: 1344, height: 768, fps: 24, sounds: [] },
      ...{ createdAt: KEPT_AT, updatedAt: KEPT_AT },
      ...more,
    }),
    todo = (n, at, prompt) => ({ id: id(n), at, kind: 'video', todo: { prompt }, from: 0, to: 5, frame: 'fit', volume: 1 }),
    two = () => [
      film({ id: id(900), name: 'A', plans: [todo(901, 0, 'Il court.'), todo(902, 5, 'Il saute.')] }),
      film({ id: id(910), name: 'B', plans: [] }),
    ],
    turns = async () => {
      for (let i = 0; i < 6; i++) await settle();
    },
    laid = f => f.ui.state().montage.plans.map(plan => (plan.todo ? 'à créer' : plan.source.runId)),
    // (Made after the bobine was last kept, as any take made for it: `madeFor`.)
    madeForA = n => madeFor(n, { bobine: id(900), plan: id(901) }),
    creating = async () => {
      const answers = [],
        f = setup({ stored: two(), create: () => new Promise(resolve => answers.push({ resolve })) });
      await f.open();
      f.goMain().onclick();
      await turns();
      assert.deepEqual([f.ui.state().montage.name, f.ui.state().making?.id], ['A', id(901)]);
      return { f, answers };
    };
  const { f, answers } = await creating();
  // The Archives meanwhile, the card of B clicked there: back on the Bobine, A stays open, and why is said.
  await f.ui.leave();
  f.ui.wanted(id(910));
  f.root = f.ui.desk();
  await turns();
  assert.deepEqual(
    [f.ui.state().montage.name, f.notices.at(-1)],
    ['A', 'Une prise est en cours de création : attendez sa fin pour ouvrir une autre bobine.'],
  );
  // Its take arrives: laid at its place in A, kept there, and the series goes on with the next one.
  f.runs.push(madeForA(50));
  answers[0].resolve(f.runs.at(-1));
  await turns();
  assert.deepEqual([laid(f), f.kept.get(id(900)).plans[0].source?.runId, answers.length], [[id(50), 'à créer'], id(50), 2]);
  // The series over, nothing made any more: the card opens its bobine.
  f.button('Arrêter').onclick();
  answers[1].resolve(null);
  await turns();
  assert.deepEqual([f.ui.state().making, f.ui.state().filling], [null, null]);
  f.ui.wanted(id(910));
  await turns();
  assert.equal(f.ui.state().montage.name, 'B');

  // Whatever opened another bobine during a take: the take is said laid only where it was laid. Said laid in
  // B, which has no such take to create, it left there an « Annuler » that changed nothing, and A opened again
  // in the same page never received it.
  const { f: g, answers: later } = await creating();
  g.pick(id(910));
  await turns();
  assert.equal(g.ui.state().montage.name, 'B');
  g.runs.push(madeForA(51));
  later[0].resolve(g.runs.at(-1));
  await turns();
  assert.deepEqual([g.ui.state().montage.name, g.ui.state().past, laid(g)], ['B', 0, []]);
  g.pick(id(900));
  await turns();
  assert.deepEqual(laid(g), [id(51), 'à créer']);

  // While Moodix AI writes the takes of a bobine, the same: it stays open, and why is said.
  const { f: written } = await series({ texts: ['', ''], write: pen().write });
  written.get('bobine-go-agent')[0].onclick();
  await settle();
  const open = written.ui.state().montage.id;
  written.kept.set(id(910), two()[1]);
  written.ui.wanted(id(910));
  await turns();
  assert.deepEqual(
    [Boolean(written.ui.state().writing), written.ui.state().montage.id, written.notices.at(-1)],
    [true, open, 'Moodix AI écrit dans cette bobine : attendez la fin pour en ouvrir une autre.'],
  );
});

test('a bobine is kept in the project it was read from, whatever project the page shows meanwhile (0.6.296)', async () => {
  const sent = f => f.saves().map(call => [call.body.project, call.body.montage.plans.length, call.body.archive === true]),
    turns = async () => {
      for (let i = 0; i < 6; i++) await settle();
    },
    changed = async (options = {}) => {
      const f = await setup(options).open();
      f.get('montage-take')[0].ondblclick();
      return f;
    };
  // Another project chosen in the fil just after a change. The page says it at once, and reads its bobines a
  // moment later: kept in between, the bobine was written in the other project, its change missing in its own.
  const f = await changed();
  f.move('p2');
  await f.later();
  assert.deepEqual(sent(f), [['inbox', 1, false]]);
  // « Enregistrer » the same.
  const archived = await changed();
  archived.move('p2');
  await archived.ui.archive();
  assert.deepEqual(sent(archived), [['inbox', 1, true]]);

  // The bobines of the other project read before the timer of the change: it was let go with the bobine, never kept.
  const g = await changed();
  g.move('p2');
  g.ui.refreshed();
  await turns();
  assert.deepEqual(sent(g), [['inbox', 1, false]]);
  await g.later();
  assert.equal(g.saves().length, 1, 'kept once: nothing of it is kept again from the other project');

  // Its answer comes once the other project is on the page: nothing of it is taken for a bobine of that one
  // (whose own cannot be read here: the page is as it says).
  const fail = {},
    k = await changed({ fail });
  fail['montages/p2'] = 'Projet illisible.';
  k.move('p2');
  k.ui.refreshed();
  await turns();
  assert.deepEqual(
    [sent(k), k.ui.state().stored, k.ui.state().list, k.ui.state().status],
    [[['inbox', 1, false]], false, [], 'Bobines illisibles : Projet illisible.'],
  );
  // Refused then: said, since this page will not try again for it; the other project is not said « Non gardée ».
  const refusing = {},
    r = await changed({ fail: refusing });
  refusing['montages/save'] = 'Disque plein.';
  r.move('p2');
  r.ui.refreshed();
  await turns();
  assert.equal(r.notices.at(-1), '« Sans titre » n’a pas pu être gardée dans son projet : Disque plein.');
  assert.doesNotMatch(r.ui.state().status, /Non gardée/);
  await r.later();
  assert.equal(r.saves().length, 1, 'no try again in the name of the other project');
});

test('a model said missing is asked again when the settings close or the page is drawn again (0.6.346)', async () => {
  // Downloaded in Paramètres › Modèles, it was said missing until the page was loaded again.
  const GB = 1024 ** 3,
    files = [{ file: 'ltx-2.5-int8.safetensors', size: 20 * GB, license: { name: 'Apache 2.0' } }],
    offer = { workflowId: 'ltx', files, bytes: 20 * GB, left: 20 * GB, needsToken: false, page: '' },
    job = { state: 'idle' },
    downloads = route => structuredClone(route === 'downloads' ? { job } : job),
    waiting = [];
  let installed = false,
    slow = false;
  const answer = () => ({ workflowName: 'LTX 2.5', ...(installed ? {} : { missing: structuredClone(offer) }) }),
    estimate = () => (slow ? new Promise(done => waiting.push(() => done(answer()))) : answer());
  // Downloaded while the page was left (from a card of the chat, which says nothing to the Studio): drawn again.
  const { f: g } = await series({ estimate, downloads });
  assert.deepEqual(g.said('bobine-missing'), ['LTX 2.5 n’est pas sur cet ordinateur.']);
  installed = true;
  await g.ui.leave();
  g.root = g.ui.desk();
  await settle();
  await settle();
  assert.deepEqual([g.get('bobine-go-download').length, g.go(), g.said('bobine-missing')], [0, 'Créer 2 prises', []]);
  // Downloaded in Paramètres over the page, the settings closed (studio.mjs `invalidate`): asked again, said as
  // it was until the server answers, even drawn again meanwhile.
  installed = false;
  const { f, foreseen } = await series({ estimate, downloads });
  const fetch = () => f.get('bobine-go-download')[0],
    missing = ['LTX 2.5 n’est pas sur cet ordinateur.'],
    offered = 'Télécharger · 20,0 Go';
  assert.deepEqual([f.said('bobine-missing'), fetch().textContent], [missing, offered]);
  const before = foreseen.length;
  installed = slow = true;
  f.ui.toolsChanged();
  f.get('bobine-line')[0].onclick({});
  assert.deepEqual([foreseen.length, waiting.length], [before + 1, 1]);
  assert.deepEqual([fetch()?.textContent, f.said('bobine-missing')], [offered, missing]);
  waiting.shift()();
  await settle();
  await settle();
  assert.deepEqual([f.get('bobine-go-download').length, f.go(), f.said('bobine-missing')], [0, 'Créer 2 prises', []]);
  // A model there is not asked again.
  f.ui.toolsChanged();
  assert.equal(foreseen.length, before + 1);
  // Its download begun there once the page had looked for one: looked for again, followed.
  slow = false;
  installed = false;
  const { f: h } = await series({ estimate, downloads });
  Object.assign(job, { state: 'running', workflowId: 'ltx', name: 'LTX 2.5', received: 5 * GB, total: 20 * GB });
  h.ui.toolsChanged();
  await settle();
  await settle();
  const shown = h.get('bobine-go-download')[0];
  assert.deepEqual([h.ui.state().downloading?.stage, shown.textContent], ['running', '5,0 / 20,0 Go']);
});

test('the model of a take is not looked for once it is made: the answer of the server is kept (0.6.347)', async () => {
  // The answer comes while the take made is kept, the cursor in « À créer »: its line, a take made now, was
  // read as one to create (`plan.todo.prompt`), and the answer just come was thrown away, asked again later.
  const todo = { id: id(901), at: 0, kind: 'video', todo: { prompt: 'Il court.' }, from: 0, to: 5, frame: 'fit' },
    film = { schemaVersion: 1, id: id(900), name: 'A', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [] },
    turns = async (count = 4) => {
      for (let turn = 0; turn < count; turn++) await settle();
    };
  let asked = 0,
    told = null,
    done = null;
  const f = await setup({
    stored: [{ ...film, plans: [todo], updatedAt: '2026-11-20T03:00:00.000Z' }],
    create: () => new Promise(resolve => (done = resolve)),
    estimate: () => (asked++, new Promise(resolve => (told = resolve))),
  }).open();
  await turns();
  f.goMain().onclick();
  await turns();
  f.goMain().focus();
  const record = { ...made(50, 121), createdAt: '2026-11-20T04:00:00.000Z' };
  f.runs.push(record);
  done(record);
  told({ workflowName: 'LTX 2.5' });
  await turns(8);
  // Another take to create of the same kind, drawn in the void: its model is known, not asked again.
  f.pressVoid(800);
  f.pointer.move(900);
  f.pointer.up();
  await turns();
  assert.deepEqual([f.ui.state().montage.plans.map(plan => Boolean(plan.todo)), asked], [[false, true], 1]);
});

test('« Créations du projet » offers every image of the project, not the first 40 alone (0.6.349)', async () => {
  // Its grid scrolls (moodix.css, .bobine-pick-grid); beyond 40 images, the others were left out without a word.
  const images = Array.from({ length: 45 }, (_, at) => take(100 + at, 'image')),
    plan = { id: id(961), kind: 'video', todo: { prompt: 'Le phare s’allume.' }, from: 0, to: 5, frame: 'fit' },
    stored = { schemaVersion: 1, id: id(960), name: 'Le phare', format: '16:9', width: 1344, height: 768, fps: 24 },
    bobine = { ...stored, sounds: [], plans: [plan] },
    f = await setup({ stored: [bobine], create: async () => null, base: false, extra: images }).open();
  await settle();
  f.adder(0).onclick({ stopPropagation() {} });
  f.choose('Image de fin');
  const picks = f.get('bobine-pick-item');
  assert.deepEqual([picks.length, picks.at(-1).attributes['aria-label']], [45, 'Prendre : Prise 144']);
});

test('the page left while a take is pressed lets it go: the hand moves nothing after (0.6.350)', async () => {
  // Left with the button of the mouse down (a key, a view changed by the application): its first move read the
  // page gone (« Cannot read properties of null »), and the two gestures after it made one step of « Annuler ».
  for (const moved of [false, true]) {
    const f = await setup().open();
    f.get('montage-take')[0].ondblclick();
    await f.later();
    f.press(f.plans()[0], 100);
    if (moved) f.pointer.move(300);
    await f.ui.leave();
    const left = f.ui.state().montage;
    assert.equal(f.pointer.held(), 0, 'let go with the page');
    f.pointer.move(400);
    f.pointer.up();
    assert.equal(f.ui.state().montage, left, 'the hand moves nothing behind another page');
    f.root = f.ui.desk();
    await settle();
    const before = f.ui.state().past;
    f.get('montage-take')[1].ondblclick();
    f.get('montage-take')[2].ondblclick();
    await f.later();
    assert.equal(f.ui.state().past - before, 2, moved ? 'moved, then left' : 'left before it moved');
  }
});

test('an unreadable bobine is in the menu, never opened on its own, set aside if asked (0.6.352)', async () => {
  const kept = { schemaVersion: 1, id: id(900), name: 'Le pêcheur à l’aube', format: '16:9', plans: [], sounds: [] },
    broken = { id: id(901), name: 'Le phare (illisible)', unreadable: true },
    why = 'Son fichier est abîmé ; il est gardé tel quel.',
    names = f => f.get('montage-pick')[0].children.map(option => option.textContent);
  // The last changed, it comes first in the list of the project: the one opened is the other.
  const f = await setup({ stored: [broken, kept], fail: { ['montages/inbox/' + id(901)]: why } }).open();
  assert.deepEqual(f.calls.map(call => call.route), ['montages/inbox', 'montages/inbox/' + id(900)]);
  assert.deepEqual([f.ui.state().montage.id, f.ui.state().status], [id(900), '']);
  assert.deepEqual(names(f).slice(0, 2), ['Le pêcheur à l’aube', 'Le phare (illisible)']);
  // Chosen: why it does not open, then what can be done with it; « Garder » leaves it.
  f.pick(id(901));
  await settle();
  assert.deepEqual(
    [f.ui.state().montage.id, f.ui.state().status, f.said('bobine-ask')],
    [id(900), 'Bobine illisible : ' + why, ['Supprimer « Le phare (illisible) » ?']],
  );
  f.button('Garder').onclick();
  assert.deepEqual([f.get('bobine-ask').length, f.calls.some(call => call.route === 'montages/remove')], [0, false]);
  // « Supprimer »: its file alone goes; the bobine open stays, the list is not read again. Pressed twice, it
  // never takes out the bobine open.
  f.pick(id(901));
  await settle();
  const go = f.button('Supprimer');
  go.onclick();
  go.onclick();
  await settle();
  assert.deepEqual(
    f.calls.filter(call => call.route === 'montages/remove').map(call => call.body),
    [{ project: 'inbox', id: id(901) }],
  );
  assert.deepEqual(
    [f.notices, f.ui.state().montage.id, f.ui.state().stored],
    [['Bobine mise de côté.'], id(900), true],
  );
  assert.deepEqual(names(f), [
    'Le pêcheur à l’aube',
    '+ Nouvelle bobine',
    'Renommer la bobine',
    'Supprimer la bobine',
  ]);
  assert.deepEqual([f.calls.filter(call => call.route === 'montages/inbox').length, f.ui.state().status], [1, '']);
  // The one open is taken out as before, by its own question.
  f.pick('remove');
  assert.deepEqual(f.said('bobine-ask'), ['Supprimer « Le pêcheur à l’aube » ?']);
  // Refused: said, and back in the menu.
  const g = await setup({
    stored: [broken, kept],
    fail: { ['montages/inbox/' + id(901)]: why, 'montages/remove': 'Fichier tenu par un autre programme.' },
  }).open();
  g.pick(id(901));
  await settle();
  g.button('Supprimer').onclick();
  await settle();
  assert.deepEqual(
    [g.ui.state().status, names(g).slice(0, 2)],
    ['Suppression impossible : Fichier tenu par un autre programme.', ['Le pêcheur à l’aube', 'Le phare (illisible)']],
  );
});

test('a sound stays with its take while an edge is pulled to and fro (0.6.438)', async () => {
  // (Z6-14) An edge pulls the takes a little at each move of the pointer. Read each time on the move before, a
  // sound on the end of an image cut away went to the take under it then, and followed it back.
  const source = n => ({ conversationId: C, runId: id(n), output: 0 }),
    sound = (n, at) => ({ id: id(n), source: source(4), track: 'effects', at, from: 0, to: 1, volume: 1 }),
    bobine = { schemaVersion: 1, id: id(900), name: 'Le phare', format: '16:9', width: 1344, height: 768, fps: 24 };
  // An image of 3 s, a clip of 5 s; a sound 2.5 s into the image, one on their cut. On 2000 pixels a second is 100.
  bobine.plans = [
    { id: id(11), source: source(3), kind: 'image', from: 0, to: 3, frame: 'fit' },
    { id: id(12), source: source(1), kind: 'video', from: 0, to: 5, frame: 'fit', volume: 1 },
  ];
  bobine.sounds = [sound(13, 2.5), sound(14, 3)];
  const f = await setup({ stored: [bobine], width: 2000 }).open(),
    heard = () => [f.ui.state().montage.plans[1].at, f.ui.state().montage.sounds.map(item => item.at)];
  assert.deepEqual(heard(), [3, [2.5, 3]]);
  // The end of the image from 3 s to 1 s: the sound on the cut goes with the clip; then back to 3 s.
  f.press(find(f.root, 'montage-grip')[0], 300);
  f.pointer.move(100);
  assert.deepEqual(heard(), [1, [2.5, 1]]);
  f.pointer.move(300);
  f.pointer.up();
  assert.deepEqual(heard(), [3, [2.5, 3]]);
  assert.deepEqual(find(f.root, 'is-sound').map(piece => piece.style.left), [pc(2.5, 20), pc(3, 20)]);
  await f.later();
  assert.deepEqual(f.saves()[0].body.montage.sounds.map(item => item.at), [2.5, 3]);
});

test('(0.6.516) a second row of « Audio » while sounds cover one another, held under the hand', async () => {
  // « On peut vraiment simplifier en laissant une seule piste audio » (30/11). A bobine kept with « Piste audio 1 » and
  // « 2 »: a music of 4 s, an effect under it at 2 s, another after it at 4.5 s. On 1000 pixels a second is 100.
  const source = n => ({ conversationId: C, runId: id(n), output: 0 }),
    bobine = { schemaVersion: 1, id: id(900), name: 'Le phare', format: '16:9', width: 1344, height: 768, fps: 24 };
  bobine.plans = [{ id: id(11), source: source(1), kind: 'video', from: 0, to: 5, frame: 'fit', volume: 1 }];
  bobine.sounds = [
    { id: id(13), source: source(4), track: 'music', at: 0, from: 0, to: 4, volume: 0.6 },
    { id: id(14), source: source(4), track: 'effects', at: 2, from: 0, to: 1, volume: 1 },
    { id: id(15), source: source(4), track: 'effects', at: 4.5, from: 0, to: 0.5, volume: 1 },
  ];
  const f = await setup({ stored: [bobine] }).open(),
    rows = () => f.lanes().slice(1).map(lane => find(lane, 'is-sound').map(piece => piece.dataset.id)),
    shown = () => [f.said('montage-track-name').slice(2), f.root.dataset.audio];
  assert.deepEqual([shown(), rows()], [[['Audio 1', 'Audio 2'], '2'], [[id(13), id(15)], [id(14)]]]);
  // The effect dragged to 6 s: its row held while the hand drags it (the timeline does not shrink under it), then one.
  f.press(find(f.root, 'is-sound').find(piece => piece.dataset.id === id(14)), 200);
  f.pointer.move(600);
  assert.deepEqual([shown(), rows()], [[['Audio 1', 'Audio 2'], '2'], [[id(13), id(15)], [id(14)]]]);
  f.pointer.up();
  assert.deepEqual([shown(), rows()], [[['Audio'], '1'], [[id(13), id(14), id(15)]]]);
  // A music laid at the start, over the one there: on the second row, below it; taken out, one row again.
  f.get('montage-take')[3].ondblclick();
  const laid = f.ui.state().montage.sounds.at(-1).id;
  assert.deepEqual([shown(), rows()], [[['Audio 1', 'Audio 2'], '2'], [[id(13), id(14), id(15)], [laid]]]);
  find(f.root, 'is-sound').find(piece => piece.dataset.id === laid).onkeydown({ key: 'Delete' });
  assert.deepEqual([shown(), rows()], [[['Audio'], '1'], [[id(13), id(14), id(15)]]]);
  // Nothing of its file changed but where the hand put the effect: its tracks as they were kept.
  await f.later();
  const kept = f.saves().at(-1).body.montage.sounds.map(item => [item.track, item.at]);
  assert.deepEqual(kept, [['music', 0], ['effects', 6], ['effects', 4.5]]);
});

/** (0.6.439) The audio of a page as a test sees it: what is tied to it, its gains, whether it waits for a gesture. */
class Hearing {
  static made = [];
  constructor() {
    Object.assign(this, { state: 'suspended', destination: { name: 'speakers' }, tied: [], asked: 0, resumed: 0 });
    Hearing.made.push(this);
  }
  createGain() {
    const gain = { gain: { value: 1 }, to: null, connect: to => (gain.to = to), disconnect: () => (gain.to = null) };
    return gain;
  }
  createMediaElementSource(player) {
    this.asked++;
    if (player.refused) throw new Error('InvalidStateError');
    const source = { player, to: null, connect: to => (source.to = to), disconnect: () => (source.to = null) };
    this.tied.push(source);
    return source;
  }
  resume() {
    this.resumed++;
    this.state = 'running';
    return Promise.resolve();
  }
  suspend() {
    this.state = 'suspended';
    return Promise.resolve();
  }
}

test('above 100 %, a sound or the sound of a take is heard so in the preview (0.6.439)', async () => {
  // (Z6-7) The slider of a sound goes to 200 % and the film is made so, but a player of the page stops at 100 %:
  // between the two, the Bobine let hear nothing of the difference.
  const source = n => ({ conversationId: C, runId: id(n), output: 0 }),
    sound = (n, volume) => ({ id: id(n), source: source(4), track: 'effects', at: 0, from: 0, to: 2, volume }),
    bobine = { schemaVersion: 1, id: id(900), name: 'Le phare', format: '16:9', width: 1344, height: 768, fps: 24 };
  bobine.plans = [{ id: id(11), source: source(1), kind: 'video', from: 0, to: 5, frame: 'fit', volume: 1.5 }];
  bobine.sounds = [sound(13, 1.5), sound(14, 0.8)];
  Hearing.made.length = 0;
  const f = await setup({ stored: [bobine], win: { AudioContext: Hearing } }).open(),
    video = f.get('montage-frame')[0].children[2],
    ties = hearing => hearing.tied.map(tie => [tie.player.tagName, tie.player.volume, tie.to.gain.value]);
  // Nothing is made before the film is read; read, the clip and the sound at 150 % are tied once, the other not.
  assert.deepEqual([Hearing.made.length, video.volume], [0, 1]);
  f.ui.play();
  const [hearing] = Hearing.made;
  assert.deepEqual(ties(hearing), [['VIDEO', 1, 1.5], ['AUDIO', 1, 1.5]]);
  assert.ok(hearing.tied.every(tie => tie.to.to === hearing.destination));
  // It waited for a gesture: the one that reads the film lets it go.
  assert.deepEqual([hearing.state, hearing.resumed], ['running', 1]);
  // The sound slid to 180 %, then to 50 %: its gain follows, nothing is tied again.
  find(f.root, 'is-sound')[0].onclick();
  Object.assign(f.slider('Volume'), { value: '180' }).oninput();
  await f.later({ ms: 50 });
  assert.deepEqual(ties(hearing)[1], ['AUDIO', 1, 1.8]);
  Object.assign(f.slider('Volume'), { value: '50' }).oninput();
  await f.later({ ms: 50 });
  assert.deepEqual([ties(hearing)[1], hearing.asked, Hearing.made.length], [['AUDIO', 1, 0.5], 2, 1]);
  // It rests while the film does not play; read again, it wakes.
  f.ui.play();
  assert.deepEqual([f.ui.state().playing, hearing.state], [false, 'suspended']);
  f.ui.play();
  assert.deepEqual([hearing.state, hearing.resumed, hearing.asked], ['running', 2, 2]);
  // The preview drawn again (another bobine; 0.6.519: no other format while a video fixes the size): its players
  // drawn before are let go of the audio.
  f.pick('new');
  await settle();
  assert.ok(hearing.tied.every(tie => tie.to === null));
});

test('without the audio of the page, or refused, a player of the preview stops at 100 % (0.6.439)', async () => {
  const bobine = { schemaVersion: 1, id: id(900), name: 'Le phare', format: '16:9', width: 1344, height: 768, fps: 24 },
    source = { conversationId: C, runId: id(1), output: 0 };
  bobine.plans = [{ id: id(11), source, kind: 'video', from: 0, to: 5, frame: 'fit', volume: 1.5 }];
  bobine.sounds = [];
  // None: as before 0.6.439.
  const f = await setup({ stored: [bobine] }).open(),
    video = f.get('montage-frame')[0].children[2];
  f.ui.play();
  await f.later({ ms: 50 });
  assert.deepEqual([f.ui.state().playing, video.volume, video.muted], [true, 1, false]);
  // Refused for this player: not asked again at each moment of the film.
  Hearing.made.length = 0;
  const g = await setup({ stored: [bobine], win: { AudioContext: Hearing } }).open(),
    refused = Object.assign(g.get('montage-frame')[0].children[2], { refused: true });
  g.ui.play();
  await g.later({ ms: 50 });
  await g.later({ ms: 50 });
  const [hearing] = Hearing.made;
  assert.deepEqual([g.ui.state().playing, refused.volume, hearing.asked, hearing.tied.length], [true, 1, 1, 0]);
});

// ------------------------------------------------------------------ La Bobine, plus belle et plus pro (0.6.456)
// (His mockup « BobinePro » of 27/11, captures B00 to B07; claude_design/maquette-bobine/PROMPT.md.)
/** moodix.css as one text, and the last rule of a selector (the one that wins), from its brace to its end. */
async function proCss() {
  const { readFile } = await import('node:fs/promises');
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const rule = selector => {
    const at = css.lastIndexOf('\n' + selector + ' {');
    assert.notEqual(at, -1, selector);
    return css.slice(at, css.indexOf('\n}', at));
  };
  return { css, rule };
}

test('(0.6.456, Bobine Pro, B01) « Prises » and « À créer » have the same head: their name, their count beside it; no title in Gloock', async () => {
  const f = await setup().open();
  const heads = f.get('bobine-panel-head');
  assert.deepEqual(
    heads.map(head => [find(head, 'bobine-panel-name')[0].textContent, find(head, 'bobine-panel-count')[0].textContent]),
    [
      ['Prises', '4'],
      ['À créer', '0'],
    ],
  );
  assert.equal(under(f.root).some(item => item.tagName === 'H2'), false);
  // A bobine with a suite to create: counted in its head.
  const g = await setup({ stored: [suiteOf(6)], extra: [made(7, 120)] }).open();
  await settle();
  await settle();
  assert.deepEqual(g.said('bobine-panel-count'), ['5', '1']);
});

test('(0.6.456, Bobine Pro, B01) the room is lit by the colour of the image under the head, read once from its small picture; nothing under it, no light', async () => {
  const lights = [];
  const f = await setup({ light: colour => lights.push(colour), paint: [200, 100, 50] }).open();
  assert.deepEqual(lights, ['transparent']);
  f.get('montage-take')[0].ondblclick();
  await f.later();
  const read = () => f.made().filter(item => item.tagName === 'IMG' && item.src === '/thumb/1' && typeof item.onload === 'function');
  assert.deepEqual([read().length, lights.length], [1, 1]);
  read()[0].onload();
  // (200, 100, 50) saturated a little, then as bright as a light: its strongest channel at 228.
  assert.equal(lights.at(-1), 'rgb(228 93 26)');
  // Undone, the bobine is empty: the room is not lit; done again, the colour is known, nothing is read again.
  f.ui.undo();
  await f.later();
  assert.equal(lights.at(-1), 'transparent');
  f.ui.redo();
  await f.later();
  assert.deepEqual([lights.at(-1), read().length], ['rgb(228 93 26)', 1]);
});

test('(0.6.456, Bobine Pro, B01) the styles of the page: 316 px on each side, the panels alike, heads of 46 px, a light at 13 % at most, never the iridescent one', async () => {
  const { css, rule } = await proCss();
  assert.match(rule('#bobine-view .bobine-desk'), /--line-h: 260px;[\s\S]*gap: 12px;[\s\S]*grid-template-columns: 316px minmax\(0, 1fr\) 316px;/);
  assert.match(
    rule('#bobine-view .studio-block'),
    /border: 1px solid rgba\(238, 232, 222, 0\.07\);[\s\S]*border-radius: 12px;[\s\S]*background: rgba\(18, 17, 22, 0\.66\);[\s\S]*backdrop-filter: blur\(18px\);[\s\S]*box-shadow: 0 18px 44px rgba\(0, 0, 0, 0\.28\);/,
  );
  assert.match(rule('#bobine-view .bobine-panel-head'), /height: 46px;/);
  assert.match(rule('#bobine-view .bobine-panel-name'), /font: 500 10\.5px\/1 var\(--font-ui\);[\s\S]*letter-spacing: 0\.2em;[\s\S]*text-transform: uppercase;[\s\S]*color: var\(--text-2\);/);
  assert.match(rule('#bobine-view .bobine-panel-count'), /var\(--font-mono\)[\s\S]*color: var\(--text-4\);/);
  // The light of the image: 13 % at its heart, never more; in the place of the light of the last take, and of the
  // iridescent light, which stays out of the Bobine even chosen.
  const stops = [...rule('.room-reel').matchAll(/var\(--bobine-light\) ([\d.]+)%/g)].map(match => Number(match[1]));
  assert.deepEqual([stops[0], Math.max(...stops)], [13, 13]);
  assert.match(css, /\n:root body\[data-view='bobine'\] \.room-reel \{\n {2}display: block;\n\}/);
  assert.match(css, /\n:root body\[data-view='bobine'\] :is\(\.room-veil, \.room-glow, \.room-iris\) \{\n {2}display: none;\n\}/);
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.ok(html.indexOf('class="room-halos"') < html.indexOf('class="room-reel"') && html.indexOf('class="room-reel"') < html.indexOf('class="room-iris"'));
});

// (0.6.457, Bobine Pro, lot 2, B01-B02) The screen, and the row of its reading under it.
test('(0.6.457, Bobine Pro, B01) the row under the screen: the time, five buttons in the middle, the loop, the sound, the format, the full screen', async () => {
  const empty = await setup().open();
  // Nothing on the bobine: nothing to go to.
  assert.deepEqual(find(empty.get('montage-transport')[0], 'montage-step').map(step => step.disabled), [true, true, true, true]);
  const f = await setup().open();
  for (const at of [0, 1]) f.get('montage-take')[at].ondblclick();
  const transport = f.get('montage-transport')[0],
    words = group => find(transport, group)[0].children.map(child => child.attributes['aria-label'] ?? child.className.split(' ')[0]);
  assert.deepEqual(find(transport, 'montage-times')[0].children.map(child => child.className), ['montage-clock', 'montage-clock-total']);
  assert.deepEqual(words('montage-controls'), ['Au début (Origine)', 'Prise précédente', 'Lire la bobine', 'Prise suivante', 'À la fin (Fin)']);
  // (0.6.519) Its resolution beside its format.
  assert.deepEqual(words('montage-tools'), [
    'Boucle',
    'Couper le son',
    'Format de la bobine',
    'Résolution de la bobine',
    'Plein écran',
  ]);
  // Icons alone, their words on hover.
  assert.deepEqual(
    find(transport, 'montage-step').map(step => [step.title, step.disabled, step.children.map(child => child.className)]),
    [
      ['Au début (Origine)', false, ['icon-first']],
      ['Prise précédente', false, ['icon-previous']],
      ['Prise suivante', false, ['icon-forward']],
      ['À la fin (Fin)', false, ['icon-end']],
    ],
  );
  assert.deepEqual([f.get('montage-play')[0].title, f.get('montage-play')[0].children[0].className], ['Lecture (Espace)', 'icon-play']);
  // Two takes of 5 and 3 s: its cuts at 0, 5 and 8. From 6.5 s, the take before begins at 5, then the start.
  const step = label => f.button(label).onclick(),
    head = () => f.ui.state().head;
  f.press(f.get('montage-ruler')[0], 325);
  f.pointer.up();
  assert.equal(head(), 6.5);
  const went = [];
  for (const label of ['Prise précédente', 'Prise précédente', 'Prise précédente', 'Prise suivante', 'Prise suivante', 'Prise suivante', 'Au début (Origine)', 'À la fin (Fin)']) {
    step(label);
    went.push(head());
  }
  assert.deepEqual(went, [5, 0, 0, 5, 8, 8, 0, 8]);
  assert.deepEqual(f.said('montage-clock'), ['08.00']);
  // A hole between two takes: its two edges are cuts too.
  f.ui.state().montage.plans[1].at = 7;
  step('Au début (Origine)');
  const edges = [];
  for (let turn = 0; turn < 4; turn++) {
    step('Prise suivante');
    edges.push(head());
  }
  assert.deepEqual(edges, [5, 7, 10, 10]);
});

test('(0.6.457, Bobine Pro, B02) read, the button is a pause; the loop reads the film again from its start; the sound cut reads it silent, the bobine untouched', async () => {
  const f = await setup({ width: 2000 }).open();
  for (const at of [0, 1]) f.get('montage-take')[at].ondblclick();
  const [frame] = f.get('montage-frame'),
    video = frame.children[2],
    play = f.get('montage-play')[0],
    loop = f.button('Boucle'),
    mute = f.button('Couper le son');
  loop.onclick();
  assert.deepEqual([loop.attributes['aria-pressed'], loop.attributes['aria-label'], loop.title], ['true', 'Boucle : la bobine reprend au début', 'Boucle : la bobine reprend au début']);
  play.onclick();
  assert.deepEqual([play.title, play.attributes['aria-label'], play.children[0].className], ['Pause (Espace)', 'Mettre en pause', 'icon-pause']);
  await f.later({ ms: 7000 });
  // Past its end (8 s): read again from its start, without stopping.
  await f.later({ ms: 1500 });
  assert.deepEqual([f.ui.state().playing, f.ui.state().head, video.src, video.currentTime], [true, 0, '/media/1', 0]);
  await f.later({ ms: 1000 });
  assert.deepEqual([f.ui.state().playing, f.ui.state().head], [true, 1]);
  // The sound cut: the clip is silent at once; nothing of the bobine changed, nothing kept.
  const saves = f.saves().length;
  mute.onclick();
  assert.deepEqual([mute.attributes['aria-pressed'], mute.attributes['aria-label'], mute.children[0].className, video.muted, video.volume], ['true', 'Remettre le son', 'icon-volume-off', true, 0]);
  await f.later({ ms: 500 });
  assert.deepEqual([video.muted, video.volume, f.ui.state().montage.plans[0].volume, f.saves().length], [true, 0, 1, saves]);
  mute.onclick();
  assert.deepEqual([mute.attributes['aria-pressed'], mute.attributes['aria-label'], mute.children[0].className, video.muted, video.volume], ['false', 'Couper le son', 'icon-volume', false, 1]);
  // The loop let go: the film stops at its end.
  loop.onclick();
  assert.equal(loop.attributes['aria-pressed'], 'false');
  await f.later({ ms: 9000 });
  assert.deepEqual([f.ui.state().playing, f.ui.state().head, play.title, play.children[0].className], [false, 8, 'Lecture (Espace)', 'icon-play']);
});

test('(0.6.457, Bobine Pro, B01) « Plein écran » puts the screen and its row on the whole screen; the same button, or Échap, takes them back', async () => {
  const f = await setup().open();
  const asked = [],
    section = f.get('montage-screen')[0],
    full = f.button('Plein écran');
  section.requestFullscreen = () => (asked.push('in'), Promise.resolve());
  shown.exitFullscreen = () => (asked.push('out'), Promise.resolve());
  try {
    full.onclick();
    shown.fullscreenElement = section;
    section.onfullscreenchange();
    assert.deepEqual([asked, full.attributes['aria-label'], full.children[0].className], [['in'], 'Quitter le plein écran (Échap)', 'icon-fullscreen-exit']);
    full.onclick();
    assert.deepEqual(asked, ['in', 'out']);
    // (Échap: the browser leaves it, the button says so.)
    shown.fullscreenElement = null;
    section.onfullscreenchange();
    assert.deepEqual([full.attributes['aria-label'], full.children[0].className], ['Plein écran', 'icon-fullscreen']);
  } finally {
    delete shown.fullscreenElement;
    delete shown.exitFullscreen;
  }
});

test('(0.6.463) a button of the row pressed with the mouse gives the keys back to the preview, « En liste » to the desk; pressed with the keyboard, each keeps them', async () => {
  const f = await setup().open();
  for (const at of [0, 1]) f.get('montage-take')[at].ondblclick();
  const section = f.get('montage-screen')[0],
    key = (name, target) => f.root.onkeydown({ key: name, target, preventDefault() {} });
  // (As the timeline: on the whole screen, a click on the picture gives it the keys, the desk outside it cannot have them.)
  assert.equal(section.tabIndex, -1);
  for (const label of ['Au début (Origine)', 'Prise précédente', 'Prise suivante', 'À la fin (Fin)', 'Boucle', 'Couper le son', 'Plein écran']) {
    const control = () => f.button(label) ?? f.button({ Boucle: 'Boucle : la bobine reprend au début', 'Couper le son': 'Remettre le son' }[label]);
    shown.activeElement = control();
    control().onclick({ detail: 0 });
    assert.equal(shown.activeElement, control(), `${label}: pressed with the keyboard, it keeps the keys`);
    control().onclick({ detail: 1 });
    assert.equal(shown.activeElement, section, `${label}: pressed with the mouse, the preview has them`);
  }
  const play = f.get('montage-play')[0];
  shown.activeElement = play;
  play.onclick({ detail: 1 });
  assert.deepEqual([f.ui.state().playing, shown.activeElement], [true, section]);
  play.onclick({ detail: 1 });
  // The space bar, Origine and Fin heard from the preview: the film read, at its end, at its start.
  key('End', section);
  assert.equal(f.ui.state().head, 8);
  key('Home', section);
  assert.equal(f.ui.state().head, 0);
  key(' ', section);
  assert.equal(f.ui.state().playing, true);
  key(' ', section);
  assert.equal(f.ui.state().playing, false);
  // A button that has them (the keyboard) keeps them as before: the space bar presses it.
  key('End', f.button('Prise suivante'));
  assert.equal(f.ui.state().head, 0);
  // « En liste »: pressed with the mouse, the desk has the keys; with the keyboard, the button again (its words changed).
  shown.activeElement = f.button('En liste');
  f.button('En liste').onclick({ detail: 1 });
  assert.equal(shown.activeElement, f.root);
  shown.activeElement = f.button('En grille');
  f.button('En grille').onclick({ detail: 0 });
  assert.equal(shown.activeElement, f.button('En liste'));
});

test('(0.6.463) on the whole screen, the preview stays as the bobine is drawn again (its format changed, Ctrl + Z, its takes read again): the film goes on, the frame takes its shape', async () => {
  const f = await setup().open();
  // (0.6.519) Its image twice: a video laid fixes the size, which no format then changes.
  for (const at of [2, 2]) f.get('montage-take')[at].ondblclick();
  const section = f.get('montage-screen')[0],
    [frame] = f.get('montage-frame'),
    [format] = f.get('montage-format'),
    timeline = f.get('montage-timeline')[0];
  shown.fullscreenElement = section;
  try {
    f.get('montage-play')[0].onclick();
    format.value = '9:16';
    format.onchange();
    assert.equal(f.get('montage-screen')[0], section, 'the same preview, on the whole screen still');
    assert.notEqual(f.get('montage-timeline')[0], timeline, 'the rest drawn again');
    const { width, height } = f.ui.state().montage;
    assert.deepEqual([frame.style.aspectRatio, frame.style['--ratio'], frame.dataset.tall, f.ui.state().playing], [`${width} / ${height}`, String(width / height), 'true', true]);
    assert.deepEqual(
      [format.value, { ...format.children.find(option => option.value === '9:16').dataset }],
      ['9:16', { face: '9:16', note: `${width} × ${height}` }],
    );
    // Ctrl + Z: its format back, the same preview.
    f.pageKey('z', { ctrlKey: true });
    assert.deepEqual([f.ui.state().montage.format, f.get('montage-screen')[0], frame.dataset.tall, format.value], ['16:9', section, 'false', '16:9']);
    // The creations of the project read again (a take made meanwhile): the same preview, the film read still.
    f.ui.refreshed();
    await settle();
    assert.deepEqual([f.get('montage-screen')[0], f.ui.state().playing], [section, true]);
    // Out of the whole screen, a format chosen draws the preview again, as before.
    shown.fullscreenElement = null;
    f.get('montage-format')[0].value = '1:1';
    f.get('montage-format')[0].onchange();
    assert.notEqual(f.get('montage-screen')[0], section);
  } finally {
    delete shown.fullscreenElement;
  }
});

test('(0.6.463) the field of the demand keeps the keys when « À créer » is drawn again under it', async () => {
  const f = await setup({ create: async () => null, arrange: () => new Promise(() => {}) }).open();
  for (const at of [0, 1]) f.get('montage-take')[at].ondblclick();
  await f.later();
  const field = f.get('bobine-ask-words')[0];
  field.focus();
  // As the page does it: what is appended elsewhere leaves where it was, and the keys with it.
  const append = Fake.prototype.append;
  Fake.prototype.append = function (...items) {
    for (const item of items)
      if (item instanceof Fake && item.parent && item.parent !== this) {
        item.parent.children = item.parent.children.filter(child => child !== item);
        if (under(item).includes(shown.activeElement)) shown.activeElement = null;
      }
    return append.apply(this, items);
  };
  try {
    // A take chosen by a script, on the timeline: « À créer » is drawn again (update), the box of the demand in it.
    f.plans()[0].onclick();
    assert.equal(f.get('bobine-ask-words')[0], field, 'the same field');
    assert.equal(shown.activeElement, field, 'it has the keys still');
  } finally {
    Fake.prototype.append = append;
  }
});

test('(0.6.463) the screen says « À créer » on one line: what follows it apart, that a narrow picture leaves out; the size of the format apart too, for a narrow row', async () => {
  const f = await setup({ stored: [suiteOf(6)], extra: [made(7, 120)] }).open();
  await settle();
  await settle();
  f.button('Prise suivante').onclick();
  const [caption] = f.get('montage-caption');
  assert.deepEqual([caption.textContent, caption.own, find(caption, 'montage-caption-more').map(more => more.textContent)], ['À créer · suite de la prise 7', 'À créer', [' · suite de la prise 7']]);
  const { css, rule } = await proCss();
  assert.match(rule('#bobine-view .montage-frame'), /container: bobine-frame \/ inline-size;/);
  assert.match(rule('#bobine-view .montage-caption'), /max-width: calc\(100% - 24px\);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;/);
  assert.match(css, /@container bobine-frame \(width < \d+px\) \{\n  #bobine-view \.montage-caption-more \{\n    display: none;/);
  assert.match(css, /@container bobine-transport \(width < \d+px\) \{\n  #bobine-view \.montage-transport \.glass-select-more \{\n    display: none;/);
  assert.match(rule('#bobine-view .bobine-desk:focus,\n#bobine-view .montage-timeline:focus,\n#bobine-view .montage-screen:focus'), /outline: none;/);
});

test('(0.6.457, Bobine Pro, B01-B03) the screen names only a take to create, or one not in the project any more; a take laid shows its picture alone', async () => {
  const f = await setup({ stored: [suiteOf(6)], extra: [made(7, 120)] }).open();
  await settle();
  await settle();
  const caption = () => f.said('montage-caption')[0];
  assert.deepEqual([f.ui.state().head, caption()], [0, '']);
  // Its suite, under the head: « À CRÉER · SUITE DE LA PRISE 7 » (moodix.css writes it in capitals).
  f.button('Prise suivante').onclick();
  assert.deepEqual([f.ui.state().head, caption()], [5, 'À créer · suite de la prise 7']);
});

test('(0.6.457, Bobine Pro, B01) the styles of the screen: black, the picture 14 px from its edges with square corners, a veil without dots, the row of 48 px', async () => {
  const { css, rule } = await proCss();
  assert.match(rule('#bobine-view .studio-block.montage-screen'), /--block-pad: 0;/);
  assert.match(rule('#bobine-view .montage-stage'), /padding: 14px;\n  border-radius: 11px 11px 0 0;\n  background: linear-gradient\(180deg, #09080b, #040305\);/);
  assert.match(rule('#bobine-view .montage-frame'), /border-radius: 0;/);
  assert.match(
    rule('#bobine-view .montage-transport'),
    /grid-template-columns: minmax\(max-content, 1fr\) auto minmax\(max-content, 1fr\);[\s\S]*height: 48px;\n  padding: 0 16px;\n  border-top: 1px solid rgba\(238, 232, 222, 0.06\);/,
  );
  assert.match(rule('#bobine-view .montage-play'), /width: 38px;\n  height: 38px;[\s\S]*border-radius: 50%;\n  background: rgba\(238, 232, 222, 0.1\);/);
  assert.match(rule('#bobine-view .montage-clock'), /font: 400 14px\/1 var\(--font-mono\);[\s\S]*color: var\(--ink\);/);
  assert.match(rule('#bobine-view .montage-clock-total'), /font: 400 12px\/1 var\(--font-mono\);[\s\S]*color: var\(--text-3\);/);
  // A take to create: a veil of 52 % of black, its colours kept, no dots around.
  assert.match(rule(".montage-frame[data-todo='true'] > :is(img, video)"), /opacity: 0.48;/);
  assert.doesNotMatch(rule(".montage-frame[data-todo='true'] > :is(img, video)"), /saturate/);
  assert.doesNotMatch(css, /\.montage-frame\[data-todo='true'\] \{/);
  // (10,5 px, the size of the labels: nothing of the page is smaller, ux.mjs.)
  assert.match(rule('#bobine-view .montage-caption'), /background: rgba\(8, 7, 10, 0.72\);\n  font: 500 10.5px\/1 var\(--font-mono\);/);
  // At 1280 × 720, « Au début » and « À la fin » give their place (Origine and Fin do the same).
  assert.match(css, /@container bobine-transport \(width < 600px\) \{\n  #bobine-view \.montage-controls > \.montage-step:is\(:first-child, :last-child\) \{\n    display: none;/);
  assert.match(rule('#bobine-view .montage-screen:fullscreen'), /border: 0;\n  border-radius: 0;/);
});

// (0.6.458, Bobine Pro, lot 3, B01) The takes of the project.
test('(0.6.458, Bobine Pro, B01) « Prises »: its loupe and « En grille ou en liste » in its head; a tile, its picture in a frame and at its foot « Prise n » with its length or the sign of an image', async () => {
  const f = await setup().open();
  const [head] = find(f.get('montage-takes')[0], 'bobine-panel-head');
  assert.deepEqual(
    find(head, 'bobine-panel-tools')[0].children.map(tool => [tool.attributes['aria-label'], tool.title, tool.children[0].className]),
    [
      ['Chercher une prise', 'Chercher une prise', 'icon-search'],
      ['En liste', 'En liste', 'icon-grid'],
    ],
  );
  assert.equal(f.button('Chercher une prise').attributes['aria-expanded'], 'false');
  // (The kinds stay in the order of the Archives, 0.6.194: the maquette drew « Tout · Vidéos · Images · Sons ».)
  assert.deepEqual(f.said('montage-filter'), ['Tout', 'Images', 'Vidéos', 'Sons']);
  const tiles = f.get('montage-take');
  assert.deepEqual(
    tiles.map(tile => [tile.children.map(child => child.className), tile.children[0].children.map(child => child.tagName + '.' + child.className)]),
    [
      [['montage-take-picture', 'montage-take-foot'], ['IMG.']],
      [['montage-take-picture', 'montage-take-foot'], ['IMG.']],
      [['montage-take-picture', 'montage-take-foot'], ['IMG.']],
      [['montage-take-picture', 'montage-take-foot'], ['SPAN.montage-wave']],
    ],
  );
  assert.deepEqual(
    tiles.map(tile => tile.children[1].children.map(child => [child.className, child.textContent])),
    [
      [['montage-take-number', 'Prise 1'], ['montage-take-length', '05.00 s']],
      [['montage-take-number', 'Prise 2'], ['montage-take-length', '03.00 s']],
      [['montage-take-number', 'Prise 3'], ['montage-take-length', '']],
      [['montage-take-number', 'Prise 4'], ['montage-take-length', '30.00 s']],
    ],
  );
  assert.deepEqual(find(tiles[2], 'montage-take-length')[0].children.map(child => child.className), ['icon-image']);
  // Its text is for the list alone.
  assert.deepEqual([f.get('montage-grid')[0].dataset.layout, f.get('montage-take-text').length], ['grid', 0]);
});

test('(0.6.458) the search of « Prises » finds every word: a number by its start, the words of its text or of its model without accents nor capitals', async () => {
  const { takeFound } = await import('../public/montage-model.mjs');
  const record = { prompt: 'Une fusée décolle', workflowName: 'LTX 2.5', outputs: [{ take: 86 }] };
  assert.deepEqual(
    ['', '  ', '8', '86', '860', '6', 'FUSEE', 'fusée ltx', 'prise 86', 'Prise', 'fusée lune'].map(words => takeFound(record, words)),
    [true, true, true, true, false, false, true, true, true, true, false],
  );
  // A creation without a number: no word of digits finds it, nor « prise ».
  assert.deepEqual(['1', 'prise', 'fusee'].map(words => takeFound({ prompt: 'fusée' }, words)), [false, false, true]);
});

test('(0.6.458, Bobine Pro, B01) « Chercher une prise »: its field under the head, the takes found at each letter, the rest of the page untouched; Échap empties it, then closes it', async () => {
  const extra = [
    take(12, 'video', { prompt: 'Une fusée décolle à l’aube', workflowName: 'LTX 2.5', parameters: { frames: 48, fps: 24 } }),
    take(120, 'image', { prompt: 'Astronaut on the Moon' }),
  ];
  const f = await setup({ extra }).open();
  const screen = f.get('montage-screen')[0],
    create = f.get('bobine-create')[0];
  f.button('Chercher une prise').onclick();
  const [field] = f.get('montage-search-words');
  assert.deepEqual(
    [field.type, field.value, field.placeholder, field.attributes['aria-label'], f.focused(), f.button('Fermer la recherche').attributes['aria-expanded']],
    ['search', '', 'Numéro ou mots du texte', 'Chercher une prise', field, 'true'],
  );
  // Under the head, over the kinds.
  assert.deepEqual(f.get('montage-takes')[0].children[0].children.map(part => part.className), ['bobine-panel-head', 'montage-search', 'montage-filters', 'montage-grid']);
  const type = words => {
    field.value = words;
    field.oninput();
    return f.said('montage-take-number').filter(Boolean);
  };
  const all = f.said('montage-take-number');
  assert.deepEqual(all.slice().sort(), ['Prise 1', 'Prise 12', 'Prise 120', 'Prise 2', 'Prise 3', 'Prise 4']);
  const order = words => all.filter(name => words.includes(name));
  assert.deepEqual(type('1'), order(['Prise 1', 'Prise 12', 'Prise 120']));
  assert.deepEqual(type('12'), order(['Prise 12', 'Prise 120']));
  assert.deepEqual(type('FUSEE'), ['Prise 12']);
  assert.deepEqual(type('fusée aube'), ['Prise 12']);
  assert.deepEqual(type('ltx'), ['Prise 12']);
  assert.deepEqual(type('moon'), ['Prise 120']);
  assert.deepEqual(type('prise 2'), ['Prise 2']);
  assert.deepEqual([type('lune'), f.said('montage-none')], [[], ['Aucune prise ne correspond à « lune ».']]);
  // Only the takes shown were drawn again: the field keeps the hand, the screen and « À créer » are those they were.
  assert.deepEqual([f.get('montage-search-words')[0], f.focused(), f.get('montage-screen')[0], f.get('bobine-create')[0]], [field, field, screen, create]);
  // A kind chosen: the search stays, with it.
  type('1');
  f.get('montage-filter')[1].onclick();
  const [again] = f.get('montage-search-words');
  assert.deepEqual([again.value, f.said('montage-take-number')], ['1', ['Prise 120']]);
  // Échap: emptied (the takes of the kind back), then closed (the loupe has the hand).
  const escape = () => again.onkeydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  escape();
  assert.deepEqual([again.value, f.said('montage-take-number').sort()], ['', ['Prise 120', 'Prise 3']]);
  escape();
  assert.deepEqual(
    [f.get('montage-search').length, f.focused(), f.button('Chercher une prise').attributes['aria-expanded']],
    [0, f.button('Chercher une prise'), 'false'],
  );
  // The loupe again: an empty field (nothing looked for is kept once it is closed).
  f.button('Chercher une prise').onclick();
  assert.equal(f.get('montage-search-words')[0].value, '');
  f.button('Fermer la recherche').onclick();
  assert.deepEqual([f.get('montage-search').length, f.focused()], [0, f.button('Chercher une prise')]);
});

test('(0.6.458, Bobine Pro, B01) « En liste »: a line per take, its picture, « Prise n », its length and the start of its text; « En grille » brings the grid back, the screen untouched', async () => {
  const extra = [take(7, 'video', { prompt: '  ' + 'a'.repeat(300), parameters: { frames: 48, fps: 24 } }), take(8, 'image', { prompt: '' })];
  const f = await setup({ extra }).open();
  const screen = f.get('montage-screen')[0];
  f.button('En liste').focus();
  f.button('En liste').onclick();
  assert.deepEqual([f.get('montage-grid')[0].dataset.layout, f.focused(), f.button('En grille').children[0].className], ['list', f.button('En grille'), 'icon-list']);
  const text = n => find(f.get('montage-take').find(tile => tile.dataset.id === id(n)), 'montage-take-text')[0].textContent;
  // Its text, cut to 240 letters (the line ends it with « … »); without one, its model.
  assert.deepEqual([text(1), text(7), text(8)], ['Prise 1', 'a'.repeat(240), 'Wan 2.2']);
  assert.deepEqual(
    f.get('montage-take').find(tile => tile.dataset.id === id(7)).children.map(child => child.className),
    ['montage-take-picture', 'montage-take-foot', 'montage-take-text'],
  );
  assert.equal(f.get('montage-screen')[0], screen);
  f.button('En grille').onclick();
  assert.deepEqual([f.get('montage-grid')[0].dataset.layout, f.get('montage-take-text').length, f.focused(), f.get('montage-screen')[0]], ['grid', 0, f.button('En liste'), screen]);
  // Kept while the page lives: drawn again (another kind), the list stays a list.
  f.button('En liste').onclick();
  f.get('montage-filter')[2].onclick();
  assert.equal(f.get('montage-grid')[0].dataset.layout, 'list');
});

test('(0.6.458, Bobine Pro, B01) the styles of « Prises »: tiles at 5:3 in rows as high as them, corners of 6, a gradient at their foot, the picture growing 4 % under the pointer, the edge at 42 %', async () => {
  const { rule } = await proCss();
  assert.match(rule('#bobine-view .montage-grid'), /grid-auto-rows: min-content;/);
  assert.match(rule('#bobine-view .montage-take'), /border: 1px solid rgba\(238, 232, 222, 0.1\);\n  border-radius: 6px;/);
  assert.match(rule('#bobine-view .montage-take:is(:hover, :focus-visible)'), /border-color: rgba\(238, 232, 222, 0.42\);/);
  assert.match(rule('#bobine-view .montage-take-picture'), /position: relative;[\s\S]*aspect-ratio: 5 \/ 3;\n  overflow: hidden;/);
  assert.match(rule('#bobine-view .montage-take:hover .montage-take-picture > :is(img, video)'), /transform: scale\(1.04\);/);
  assert.match(rule("#bobine-view .montage-take:is([data-kind='video'], [data-kind='image'])::after"), /background: linear-gradient\(0deg, rgba\(6, 5, 8, 0.82\), rgba\(6, 5, 8, 0\)\);/);
  assert.match(
    rule('#bobine-view .montage-take-foot'),
    /bottom: 8px;[\s\S]*font: 300 10.5px\/1 var\(--font-mono\);\n  letter-spacing: 0.08em;\n  text-transform: uppercase;[\s\S]*color: rgba\(238, 232, 222, 0.92\);/,
  );
  // No more labels on black.
  assert.doesNotMatch(rule('#bobine-view :is(.montage-take-number, .montage-take-length)'), /background/);
  assert.match(rule("#bobine-view .montage-filter[aria-pressed='true']"), /border-color: rgba\(238, 232, 222, 0.1\);\n  background: rgba\(238, 232, 222, 0.06\);/);
  assert.match(rule("#bobine-view .montage-grid[data-layout='list']"), /grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(rule("#bobine-view .montage-grid[data-layout='list'] .montage-take-picture"), /width: 80px;\n  height: 48px;/);
  assert.match(rule('#bobine-view .montage-take-text'), /white-space: nowrap;\n  text-overflow: ellipsis;/);
});

test('(0.6.459, Bobine Pro, B01) the takes show their pictures along them and the wave of their sound, each film read once, two at once', async () => {
  // The film of a take is asked at the address its output gives the first time the timeline shows it; until it comes,
  // its thumbnail every 62 px. A video: its pictures above, its wave under them; an image: its picture, a flat wave; a
  // sound: its wave on all of it.
  const asked = [],
    waiting = new Map(),
    takeFilm = url =>
      new Promise((done, fail) => {
        asked.push(url);
        waiting.set(url.split('?')[0], { done, fail });
      }),
    answer = (n, film) => waiting.get('/media/films/' + n).done(film),
    filmed = (n, mediaType, more) =>
      take(n, mediaType, {
        ...more,
        outputs: [{ take: n, originalUrl: `/media/${n}`, ...(mediaType === 'audio' ? {} : { thumbUrl: `/thumb/${n}` }), ...(mediaType === 'image' ? {} : { filmUrl: `/media/films/${n}?key=k${n}` }) }],
      }),
    extra = [
      filmed(31, 'video', { parameters: { frames: 160, fps: 16 } }),
      filmed(32, 'video', { parameters: { frames: 80, fps: 16 } }),
      filmed(33, 'audio', { parameters: { seconds: 6 } }),
      filmed(34, 'image'),
    ];
  const f = await setup({ base: false, extra, takeFilm }).open();
  const tile = n => f.get('montage-take').find(item => item.dataset.id === id(n));
  for (const n of [31, 32, 34, 33]) tile(n).ondblclick();
  await settle();
  // (18 s of takes, thirty shown on 1000 px.) Two asked at once; the third waits for one of them.
  assert.deepEqual(asked, ['/media/films/31?key=k31', '/media/films/32?key=k32']);
  const piece = n => [...f.plans(), ...find(f.root, 'is-sound')].find(item => item.dataset.id === f.ui.state().montage[n === 33 ? 'sounds' : 'plans'].find(laid => laid.source.runId === id(n)).id),
    cells = n => find(piece(n), 'montage-piece-frame').map(cell => [cell.style.backgroundImage, cell.style.backgroundPosition ?? null]),
    wave = n => {
      const [shown] = find(piece(n), 'montage-piece-wave');
      return [shown.dataset.state, String(shown.style['--wave']).slice(0, 24)];
    };
  // Their names first; until their films come, their thumbnails every 62 px, no wave; an image: flat.
  assert.deepEqual([31, 32, 34].map(n => piece(n).children[0].textContent), ['Prise 31', 'Prise 32', 'Prise 34']);
  assert.deepEqual([cells(31).length, cells(32).length, cells(34).length], [6, 3, 2]);
  assert.deepEqual(cells(31)[0], ['url("/thumb/31")', null]);
  assert.deepEqual([wave(31), wave(34), wave(33)], [['', 'none'], ['flat', 'none'], ['', 'none']]);
  // Its film come: the pictures of its strip, each the one at the middle of what shows of it; its wave.
  answer(31, { rate: 12, sound: true, levels: Array.from({ length: 120 }, (_, at) => at % 100), frames: 20, stripUrl: '/media/strips/31?key=s31' });
  await settle();
  assert.deepEqual(
    cells(31).map(([picture, place]) => [picture, place]),
    [1, 5, 9, 13, 16, 19].map(index => ['url("/media/strips/31?key=s31")', `${-index * 62}px 0`]),
  );
  assert.equal(find(piece(31), 'montage-piece-frame')[0].style.backgroundSize, '1240px 62px');
  assert.deepEqual(wave(31), ['sound', 'url("data:image/svg+xml,']);
  // The sound asked now that a place is free; a video without a sound: flat, its thumbnail where it has no strip.
  assert.deepEqual(asked.at(-1), '/media/films/33?key=k33');
  answer(32, { rate: 12, sound: false, levels: [], frames: 0 });
  await settle();
  assert.deepEqual([wave(32), cells(32)[0]], [['flat', 'none'], ['url("/thumb/32")', null]]);
  waiting.get('/media/films/33').fail(new Error('le Python du moteur de génération est introuvable'));
  await settle();
  assert.deepEqual(wave(33), ['', 'none']);
  // Drawn again (a take chosen): nothing asked again, what was read painted at once.
  piece(31).onclick();
  assert.deepEqual([asked.length, wave(31)[0], cells(31)[2][0]], [3, 'sound', 'url("/media/strips/31?key=s31")']);
  // The page opened again: what could not be read is asked again.
  f.root = f.ui.desk();
  await settle();
  assert.deepEqual(asked.slice(3), ['/media/films/33?key=k33']);
  answer(33, { rate: 12, sound: true, levels: Array(72).fill(40), frames: 0 });
  await settle();
  assert.deepEqual(wave(33), ['sound', 'url("data:image/svg+xml,']);
  assert.deepEqual(find(piece(33), 'montage-piece-frame'), []);
  // (0.6.459, B01) The ruler: a mark a second, « 0:10 » every 10 s, in its words.
  assert.deepEqual(
    f.get('is-label').map(mark => [mark.textContent, mark.style.left]),
    [0, 10, 20, 30].map(at => [['0:00', '0:10', '0:20', '0:30'][at / 10], pc(at, 30)]),
  );
  assert.deepEqual([f.get('montage-tick').length, f.get('is-long').length], [31, 3]);
});

test('(0.6.459, Bobine Pro, B01) a take to create says its model at its bottom right; the head on it lights its dashes', async () => {
  const stored = {
    schemaVersion: 1,
    id: id(960),
    name: 'La mer',
    format: '16:9',
    width: 1344,
    height: 768,
    fps: 24,
    sounds: [],
    plans: [
      { id: id(961), at: 0, kind: 'video', source: { conversationId: C, runId: id(1), output: 0 }, from: 0, to: 5, frame: 'fit', volume: 1 },
      { id: id(962), at: 5, kind: 'video', todo: { prompt: 'Il marche vers la mer.', suite: true }, from: 0, to: 4, frame: 'fit', volume: 1 },
    ],
  };
  const f = await setup({ stored: [stored], estimate: async () => ({ workflowName: 'LTX 2.5' }) }).open();
  await settle();
  const [todo] = f.plans().filter(piece => piece.className.includes('is-todo'));
  assert.deepEqual(
    todo.children.slice(0, 4).map(child => [child.className, child.textContent]),
    [
      ['montage-piece-name', '↳ Suite'],
      ['montage-piece-kind', 'Il marche vers la mer.'],
      ['montage-piece-length', '04.00 s'],
      ['montage-piece-model', 'LTX 2.5'],
    ],
  );
  // (A take to create has no pictures nor wave yet.)
  assert.deepEqual([find(todo, 'montage-piece-frames').length, find(todo, 'montage-piece-wave').length], [0, 0]);
  // (Twenty seconds shown on 1000 px.) The head at its start, then on it, then past it.
  assert.equal(f.plans()[1].dataset.under, 'false');
  f.press(f.get('montage-ruler')[0], 300);
  assert.deepEqual([f.ui.state().head, f.plans()[1].dataset.under, f.plans()[0].dataset.under], [6, 'true', undefined]);
  f.press(f.get('montage-ruler')[0], 450);
  assert.equal(f.plans()[1].dataset.under, 'false');
});

test('(0.6.460, Bobine Pro, B01) « À créer »: a card by take to create, what it is above its instants, its model at the right, its text, then its pieces; the head on its take lights its edge', async () => {
  const stored = {
    schemaVersion: 1,
    id: id(970),
    name: 'La mer',
    format: '16:9',
    width: 1344,
    height: 768,
    fps: 24,
    sounds: [],
    plans: [
      { id: id(971), at: 0, kind: 'video', source: { conversationId: C, runId: id(1), output: 0 }, from: 0, to: 5, frame: 'fit', volume: 1 },
      { id: id(972), at: 5, kind: 'video', todo: { prompt: '', suite: true }, from: 0, to: 4, frame: 'fit', volume: 1 },
    ],
  };
  const f = await setup({ stored: [stored], estimate: async () => ({ workflowName: 'LTX 2.5' }) }).open();
  await settle();
  const card = () => f.get('bobine-line')[0],
    [top, field, pieces] = card().children;
  assert.deepEqual(card().children.map(part => part.className), ['bobine-line-top', 'bobine-line-field', 'bobine-line-middle']);
  // What it is in words, its images being its pieces: the name of the row of its pieces says it whole.
  const [heading, right] = top.children,
    [title, times] = heading.children;
  assert.deepEqual(
    [heading.className, title.className, title.textContent, times.className, find(times, 'bobine-line-when')[0].textContent, right.className, right.textContent],
    ['bobine-line-head', 'bobine-line-title', pieces.attributes['aria-label'], 'bobine-line-sub', '05.00 → 09.00', 'bobine-line-right', 'LTX 2.5'],
  );
  assert.match(title.textContent, /^Suite de la prise \d+$/);
  assert.deepEqual([find(field, 'bobine-line-words')[0].placeholder, f.pieces(), f.holes()], ['Ce qui se passe dans cette prise', [['À prolonger', 'Fin', '+']], [['Fin']]]);
  // The head at the start of the bobine, then on its take (said without drawing « À créer » again), then past it.
  assert.equal(card().dataset.under, 'false');
  const drawn = card();
  f.press(f.get('montage-ruler')[0], 300);
  assert.deepEqual([f.ui.state().head, card().dataset.under], [6, 'true']);
  assert.equal(card(), drawn);
  f.press(f.get('montage-ruler')[0], 450);
  assert.equal(card().dataset.under, 'false');
  // Its edge, the accent at 34 %; lighter under the pointer; amber once failed (moodix.css).
  const { readFile } = await import('node:fs/promises');
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n'),
    rule = selector => css.slice(css.lastIndexOf('\n' + selector + ' {'), css.indexOf('}', css.lastIndexOf('\n' + selector + ' {')));
  assert.match(rule(".bobine-line[data-under='true']"), /border-color: color-mix\(in srgb, var\(--accent\) 34%, transparent\);/);
  assert.match(rule(".bobine-line[data-linked='true']"), /border-color: rgba\(238, 232, 222, 0\.22\);/);
  assert.match(css, /\n\.bobine-line\[data-state='failed'\],\n\.bobine-line\[data-state='failed'\]\[data-linked='true'\] \{\n  border-color: rgba\(214, 160, 90, 0\.42\);/);
  assert.match(rule('.bobine-line-title'), /font: 500 13\.5px\/1\.3 var\(--font-ui\);/);
  // (The edge of its field without the id of the page: the amber of a failure, and the tint under the wand, go over it.)
  assert.match(rule('.bobine-line textarea.bobine-line-words'), /border-color: rgba\(238, 232, 222, 0\.06\);/);
  assert.doesNotMatch(css.match(/\n#bobine-view \.bobine-desk textarea\.bobine-line-words \{[^}]*\}/)[0], /border-color|background/);
});

test('(0.6.461, Bobine Pro, B04) the model of each take to create: chosen in its card, kept in it, the next takes made with it; what it does not take greyed, never thrown away', async () => {
  const roles = (start, end, subjects, required = false) => ({ start_image: { count: start, ...(required ? { required } : {}) }, end_image: { count: end }, reference: { count: subjects } }),
    suiteRoles = (end, subjects) => ({ source: { count: 1, required: true }, reference: { count: subjects }, end_image: { count: end } }),
    models = [
      { family: 'ltx25', name: 'LTX 2.5', sound: true, create_video: { id: 'ltx-25', name: 'LTX 2.5', roles: roles(1, 1, 2), longest: 10.04 }, extend_video: { id: 'ltx-25', name: 'LTX 2.5', roles: suiteRoles(1, 0), longest: 9.67 } },
      { family: 'minimax_h3', name: 'MiniMax H3', sound: true, create_video: { id: 'minimax-h3', name: 'MiniMax H3 Omni', roles: roles(0, 0, 3), longest: 14.375 }, extend_video: { id: 'minimax-h3', name: 'MiniMax H3 Omni', roles: suiteRoles(0, 3), longest: 13.46 } },
      { family: 'pi_h3', name: 'pi H3', sound: true, create_video: { id: 'pi-h3', name: 'pi H3', roles: roles(1, 1, 0), longest: 14.375 }, extend_video: null },
      { family: 'wan22', name: 'Wan 2.2', sound: false, create_video: { id: 'wan-22', name: 'Wan 2.2', roles: roles(1, 0, 0, true), longest: 5.06 }, extend_video: null },
    ],
    byFamily = Object.fromEntries(models.map(model => [model.family, model])),
    estimated = [],
    asked = [],
    image = n => ({ conversationId: C, runId: id(n), output: 0 }),
    stored = {
      schemaVersion: 1,
      id: id(980),
      name: 'La lune',
      format: '16:9',
      width: 1344,
      height: 768,
      fps: 24,
      sounds: [],
      plans: [
        { id: id(981), at: 0, kind: 'video', source: { conversationId: C, runId: id(1), output: 0 }, from: 0, to: 5, frame: 'fit', volume: 1 },
        { id: id(982), at: 5, kind: 'video', todo: { prompt: 'Il marche.', suite: true }, from: 0, to: 4, frame: 'fit', volume: 1 },
        { id: id(983), at: 12, kind: 'video', todo: { prompt: 'Il se lève.' }, from: 0, to: 25, frame: 'fit', volume: 1, photos: { start: image(3), end: image(5) } },
      ],
    };
  const f = await setup({
    stored: [stored],
    extra: [take(5, 'image')],
    videoModels: () => models,
    modelFor: (verb, family) => byFamily[family]?.[verb]?.id ?? null,
    longestFor: (verb, family) => byFamily[family]?.[verb]?.longest ?? null,
    estimate: async wanted => (estimated.push(structuredClone(wanted)), { workflowName: models.find(model => model.create_video.id === wanted.args.workflow)?.create_video.name ?? '' }),
    create: wanted => (asked.push(structuredClone(wanted)), new Promise(() => {})),
  }).open();
  await settle();
  const card = at => f.get('bobine-line')[at],
    button = at => find(card(at), 'bobine-line-model')[0],
    named = () => [0, 1].map(at => find(button(at), 'bobine-line-model-name')[0].textContent),
    todo = at => f.ui.state().montage.plans[at].todo,
    open = at => (button(at).onclick({ stopPropagation() {} }), f.get('bobine-model-menu')[0]),
    items = menu =>
      menu.children.map(item => [find(item, 'bobine-model-name')[0].textContent, find(item, 'bobine-model-takes')[0].textContent, item.attributes['aria-checked'], item.dataset.tip ?? '', find(item, 'icon-check').length]),
    pick = (at, name) =>
      open(at)
        .children.find(item => find(item, 'bobine-model-name')[0].textContent === name)
        .onclick();
  // LTX 2.5 for both at first, in a button with its « ⌄ »; the take of 25 s in three parts of what LTX 2.5 makes at once.
  assert.deepEqual([named(), find(button(0), 'icon-chevron').length, f.said('bobine-line-parts'), f.go()], [['LTX 2.5', 'LTX 2.5'], 1, ['3 × 08.33 s'], 'Créer 4 prises']);
  // The list of the suite: what each takes, LTX 2.5 checked; those that make no suite greyed, their reason at the left.
  const menu = open(0);
  assert.deepEqual([button(0).attributes['aria-expanded'], menu.attributes.role], ['true', 'menu']);
  assert.deepEqual(items(menu), [
    ['LTX 2.5', 'Début, fin, 2 sujets, son', 'true', '', 1],
    ['MiniMax H3', '3 sujets, son', 'false', '', 0],
    ['pi H3', 'Début, fin, son', 'false', 'pi H3 ne prolonge pas une vidéo. Pour une suite : LTX 2.5 ou MiniMax H3.', 0],
    ['Wan 2.2', 'Début seulement, sans son', 'false', 'Wan 2.2 ne prolonge pas une vidéo. Pour une suite : LTX 2.5 ou MiniMax H3.', 0],
  ]);
  assert.deepEqual(
    menu.children.map(item => [item.attributes['aria-disabled'], item.dataset.tipSide]),
    [[undefined, undefined], [undefined, undefined], ['true', 'left'], ['true', 'left']],
  );
  // A greyed one is not chosen.
  menu.children[2].onclick();
  assert.deepEqual([todo(1).model, f.get('bobine-model-menu').length], [undefined, 1]);
  // MiniMax H3 for the suite: kept in the take, said in its card and on its take of the timeline; asked to it.
  menu.children[1].onclick();
  assert.deepEqual([todo(1), named(), f.get('bobine-model-menu').length], [{ prompt: 'Il marche.', suite: true, model: 'minimax_h3' }, ['MiniMax H3', 'LTX 2.5'], 0]);
  assert.deepEqual(f.said('montage-piece-model').slice(0, 2), ['MiniMax H3', 'LTX 2.5']);
  await settle();
  assert.ok(estimated.some(wanted => wanted.verb === 'extend_video' && wanted.args.workflow === 'minimax-h3' && !wanted.args.end_image));
  // Its « + »: no image of end with MiniMax H3 for a suite, which LTX 2.5 takes; the models of the Bobine named.
  f.adder(0).onclick({ stopPropagation() {} });
  const outside = 'Pas dans la Bobine : ses prises se font avec LTX 2.5, MiniMax H3, pi H3 ou Wan 2.2.';
  // (0.6.462, Bobine Pro, B05) Its subjects: three with MiniMax H3, in a suite too. Its end it does not take is not drawn
  // empty in its card: « + » says why.
  assert.deepEqual(f.choices(), [
    ['Image de début', '', 'Une suite part de la fin de sa vidéo : elle n’a que son image de fin.'],
    ['Image de fin', '', 'MiniMax H3 ne prend pas d’image de fin : choisissez LTX 2.5.'],
    ['Sujet', 'jusqu’à 3', ''],
    '—',
    ['Vidéo à suivre', 'avec SCAIL-2', outside],
    ['Personnage', 'avec SCAIL-2', outside],
  ]);
  assert.deepEqual([f.pieces()[0], f.holes()[0]], [['À prolonger', '+'], []]);
  f.adder(0).onclick({ stopPropagation() {} });
  // A take laid now is made with MiniMax H3, the model last chosen.
  const before = new Set(f.ui.state().montage.plans.map(plan => plan.id));
  f.lanes()[0].onclick({ clientX: 990, target: f.lanes()[0] });
  assert.deepEqual(f.ui.state().montage.plans.find(plan => !before.has(plan.id))?.todo, { prompt: '', model: 'minimax_h3' });
  // The new take to MiniMax H3: two parts of 12,5 s, the button counts again; its images kept, greyed, not sent.
  pick(1, 'MiniMax H3');
  assert.deepEqual([todo(2).model, f.said('bobine-line-parts'), f.go()], ['minimax_h3', ['2 × 12.50 s'], 'Créer 3 prises']);
  assert.deepEqual(f.ui.state().montage.plans[2].photos, { start: image(3), end: image(5) });
  assert.deepEqual(
    ['Début', 'Fin'].map(word => [f.piece(1, word).dataset.left, f.piece(1, word).dataset.tip]),
    [
      ['true', 'MiniMax H3 ne prend pas d’image de début : elle reste là, mais n’est pas envoyée.'],
      ['true', 'MiniMax H3 ne prend pas d’image de fin : elle reste là, mais n’est pas envoyée.'],
    ],
  );
  await settle();
  // (Asked once for each kind of take, its length aside: the one laid before was asked for it.)
  assert.ok(estimated.some(wanted => wanted.verb === 'create_video' && wanted.args.workflow === 'minimax-h3' && !wanted.args.start_image));
  // pi H3: it makes 14,375 s at once and no suite: the take of 25 s is not made, said in its card (0.6.464: « 14,3 s »,
  // a length the take may have).
  pick(1, 'pi H3');
  assert.deepEqual(
    [f.said('bobine-line-reason'), f.go()],
    [['pi H3 fait 14,3 s au plus d’un coup et ne prolonge pas une vidéo : raccourcissez la prise, ou choisissez LTX 2.5 ou MiniMax H3.'], 'Créer 1 prise'],
  );
  // Back to LTX 2.5: nothing was thrown away, three parts again.
  pick(1, 'LTX 2.5');
  assert.deepEqual(
    [todo(2).model, f.said('bobine-line-parts'), f.go(), ['Début', 'Fin'].map(word => f.piece(1, word).dataset.left)],
    ['ltx25', ['3 × 08.33 s'], 'Créer 4 prises', [undefined, undefined]],
  );
  // Created: the suite first, asked to MiniMax H3 by its name, without an image of end; then the take, to LTX 2.5.
  f.goMain().onclick();
  await settle();
  assert.deepEqual(asked[0], { verb: 'extend_video', args: { prompt: 'Il marche.', intention: INTENTION, duration: 4, workflow: 'minimax-h3', source: { output: id(1) } }, size: FILM, place: placeOf(f, 1, 5) });
});

// (0.6.464, relecture des lots 5 et 6) The models of the Bobine as the server lists them, LTX 2.5 here or not: what each
// takes, the longest and the shortest it makes at once (lib/tool-catalog.mjs videoModels).
const bobineModels = ({ ltx = true } = {}) => {
  const roles = (start, end, subjects, required = false) => ({ start_image: { count: start, ...(required ? { required } : {}) }, end_image: { count: end }, reference: { count: subjects } }),
    suiteRoles = (end, subjects) => ({ source: { count: 1, required: true }, reference: { count: subjects }, end_image: { count: end } }),
    absent = ltx ? {} : { missing: true };
  return [
    { family: 'ltx25', name: 'LTX 2.5', sound: true, create_video: { id: 'ltx-25', name: 'LTX 2.5', roles: roles(1, 1, 2), longest: 10.042, shortest: 0.375, ...absent }, extend_video: { id: 'ltx-25', name: 'LTX 2.5', roles: suiteRoles(1, 0), longest: 9.667, shortest: 0.333, ...absent } },
    { family: 'minimax_h3', name: 'MiniMax H3', sound: true, create_video: { id: 'minimax-h3', name: 'MiniMax H3 Omni', roles: roles(0, 0, 3), longest: 14.375, shortest: 5.167 }, extend_video: { id: 'minimax-h3', name: 'MiniMax H3 Omni', roles: suiteRoles(0, 3), longest: 13.458, shortest: 4.25 } },
    { family: 'pi_h3', name: 'pi H3', sound: true, create_video: { id: 'pi-h3', name: 'pi H3', roles: roles(1, 1, 0), longest: 14.375, shortest: 5.167 }, extend_video: null },
    { family: 'wan22', name: 'Wan 2.2', sound: false, create_video: { id: 'wan-22', name: 'Wan 2.2', roles: roles(1, 0, 0, true), longest: 5.063, shortest: 2.063 }, extend_video: null },
  ];
};

test('(0.6.464, relecture des lots 5 et 6, n° 1, 2, 3 et 8) a take without a model of its own has one ready here that makes it as it is (LTX 2.5 when it is); the model last chosen only goes to a take it makes as it is; one this version does not know goes back to that one; a take shorter than its model makes is said so', async () => {
  const GB = 1024 ** 3,
    models = bobineModels({ ltx: false }),
    byFamily = Object.fromEntries(models.map(model => [model.family, model])),
    offer = { workflowId: 'ltx-25', files: [{ file: 'ltx-2.5.safetensors', size: 20 * GB, license: { name: 'Apache 2.0' } }], bytes: 20 * GB, left: 20 * GB, needsToken: false, page: '' },
    estimated = [],
    image = n => ({ conversationId: C, runId: id(n), output: 0 }),
    stored = {
      schemaVersion: 1,
      id: id(1000),
      name: 'Le pêcheur à l’aube',
      format: '16:9',
      width: 1344,
      height: 768,
      fps: 24,
      sounds: [],
      plans: [
        { id: id(1001), at: 0, kind: 'video', source: { conversationId: C, runId: id(1), output: 0 }, from: 0, to: 5, frame: 'fit', volume: 1 },
        { id: id(1002), at: 5, kind: 'video', todo: { prompt: 'Il marche.', suite: true }, from: 0, to: 4, frame: 'fit', volume: 1 },
        { id: id(1003), at: 12, kind: 'video', todo: { prompt: 'Il se lève.' }, from: 0, to: 6, frame: 'fit', volume: 1, photos: { start: image(3) } },
        // (Written by a newer version, whose family this one does not know.)
        { id: id(1004), at: 20, kind: 'video', todo: { prompt: 'Il court.', model: 'inconnu' }, from: 0, to: 6, frame: 'fit', volume: 1 },
        { id: id(1005), at: 30, kind: 'video', todo: { prompt: 'Il saute.' }, from: 0, to: 25, frame: 'fit', volume: 1, photos: { end: image(5) } },
      ],
    };
  const f = await setup({
    stored: [stored],
    extra: [take(5, 'image')],
    videoModels: () => models,
    modelFor: (verb, family) => byFamily[family]?.[verb]?.id ?? null,
    longestFor: (verb, family) => byFamily[family]?.[verb]?.longest ?? null,
    estimate: async wanted => {
      estimated.push([wanted.verb, wanted.args.workflow]);
      return { workflowName: models.find(model => model.create_video.id === wanted.args.workflow)?.create_video.name ?? '', ...(wanted.args.workflow === 'ltx-25' ? { missing: offer } : {}) };
    },
  }).open();
  await settle();
  await settle();
  const cardOf = plan => f.get('bobine-line').find(line => line.dataset.id === plan),
    nameOf = plan => find(cardOf(plan), 'bobine-line-model-name')[0]?.textContent ?? null,
    // (What is said above its field: a note whole, in its span, beside its first sentence for a low window.)
    toldOf = plan => find(cardOf(plan), 'bobine-line-reason').map(line => (find(line, 'bobine-line-whole')[0] ?? line).textContent),
    named = () => f.get('bobine-line').map(line => find(line, 'bobine-line-model-name')[0]?.textContent ?? null),
    planOf = plan => f.ui.state().montage.plans.find(item => item.id === plan),
    open = plan => (find(cardOf(plan), 'bobine-line-model')[0].onclick({ stopPropagation() {} }), f.get('bobine-model-menu')[0]),
    pick = (plan, name) =>
      open(plan)
        .children.find(item => find(item, 'bobine-model-name')[0].textContent === name)
        .onclick({ detail: 1 }),
    laid = gesture => {
      const before = new Set(f.ui.state().montage.plans.map(item => item.id));
      gesture();
      const added = f.ui.state().montage.plans.filter(item => !before.has(item.id));
      assert.equal(added.length, 1, 'one take laid');
      return added[0];
    },
    click = () => laid(() => f.lanes()[0].onclick({ clientX: 990, target: f.lanes()[0] }));
  // LTX 2.5 lacks its files. The suite: MiniMax H3, the first here that makes one, which makes 4,25 s at least (said, not
  // refused, the others that make 4 s named). From an image of start, which MiniMax H3 does not take: pi H3. Of a family
  // this version does not know: MiniMax H3, in a button with its list, its family kept in the file. Towards an image of end
  // for 25 s, which none here makes as it is: LTX 2.5, its download offered (the only one that would).
  assert.deepEqual(named(), ['MiniMax H3', 'pi H3', 'MiniMax H3', 'LTX 2.5']);
  assert.deepEqual(toldOf(id(1002)), ['MiniMax H3 fait 4,3 s au moins : la prise fera 4,3 s. Pour 4 s : LTX 2.5.']);
  // In a low window, its first sentence alone on a line (moodix.css), the whole in its bubble; a screen reader reads the whole.
  // (0.6.505) There, that line is the bubble of its instants (`is-when`).
  const note = find(cardOf(id(1002)), 'bobine-line-reason')[0],
    brief = find(note, 'bobine-line-brief')[0];
  assert.deepEqual(
    [note.className, brief.textContent, brief.dataset.tip, brief.attributes['aria-hidden']],
    [
      'bobine-line-reason is-note is-when',
      'MiniMax H3 fait 4,3 s au moins : la prise fera 4,3 s.',
      'MiniMax H3 fait 4,3 s au moins : la prise fera 4,3 s. Pour 4 s : LTX 2.5.',
      'true',
    ],
  );
  assert.deepEqual([toldOf(id(1003)), toldOf(id(1004)), toldOf(id(1005))], [[], [], []]);
  assert.deepEqual([planOf(id(1004)).todo.model, find(cardOf(id(1004)), 'bobine-line-model')[0].tagName], ['inconnu', 'BUTTON']);
  assert.deepEqual(
    open(id(1004)).children.map(item => [find(item, 'bobine-model-name')[0].textContent, item.attributes['aria-checked']]),
    [['LTX 2.5', 'false'], ['MiniMax H3', 'true'], ['pi H3', 'false'], ['Wan 2.2', 'false']],
  );
  f.pagePress({});
  for (const asked of [['extend_video', 'minimax-h3'], ['create_video', 'pi-h3'], ['create_video', 'minimax-h3'], ['create_video', 'ltx-25']])
    assert.ok(estimated.some(item => item.join() === asked.join()), asked.join());
  assert.equal(f.get('bobine-missing').length, 1);
  // Wan 2.2 chosen for the take of 6 s: refused in its card, in a length it may have (it makes 5,063 s at most).
  pick(id(1004), 'Wan 2.2');
  assert.deepEqual([planOf(id(1004)).todo.model, toldOf(id(1004))], ['wan22', ['Wan 2.2 fait 5 s au plus d’un coup et ne prolonge pas une vidéo : raccourcissez la prise, ou choisissez LTX 2.5 ou MiniMax H3.']]);
  // A take laid with a click has no image: Wan 2.2, which animates one, is not given it; it has MiniMax H3, by default.
  const bare = click();
  assert.deepEqual([bare.todo, nameOf(bare.id)], [{ prompt: '' }, 'MiniMax H3']);
  // MiniMax H3 chosen last; an image laid as « une nouvelle prise, qui part de cette image »: MiniMax H3 would leave the
  // image out, so the take has pi H3, which makes 5,17 s at least: said in its card, with those that make 5 s from it.
  pick(id(1003), 'MiniMax H3');
  assert.equal(planOf(id(1003)).todo.model, 'minimax_h3');
  const started = laid(() => {
    f.get('montage-take').find(tile => tile.dataset.id === id(3)).ondragstart({ dataTransfer: { setData() {} } });
    const target = f.get('is-new')[0],
      over = { ...event(0), stopPropagation() {} };
    target.ondragover(over);
    target.ondrop({ ...event(0), stopPropagation() {} });
  });
  assert.deepEqual([started.todo, started.photos, nameOf(started.id)], [{ prompt: '' }, { start: image(3) }, 'pi H3']);
  assert.deepEqual(toldOf(started.id), ['pi H3 fait 5,2 s au moins : la prise fera 5,2 s. Pour 5 s : LTX 2.5 ou Wan 2.2.']);
  // A take laid with a click now: MiniMax H3 makes it as it is.
  const after = click();
  assert.deepEqual([after.todo, nameOf(after.id), toldOf(after.id)], [{ prompt: '', model: 'minimax_h3' }, 'MiniMax H3', ['MiniMax H3 fait 5,2 s au moins : la prise fera 5,2 s. Pour 5 s : LTX 2.5.']]);
});

test('(0.6.464, relecture des lots 5 et 6, n° 5 et 7) a model chosen with the keyboard gives the keys back to the model of its card, with the mouse to the desk; the instants of a card go to a second line rather than under its model', async () => {
  const models = bobineModels(),
    byFamily = Object.fromEntries(models.map(model => [model.family, model])),
    stored = {
      schemaVersion: 1,
      id: id(1010),
      name: 'La nuit',
      format: '16:9',
      width: 1344,
      height: 768,
      fps: 24,
      sounds: [],
      plans: [
        { id: id(1011), at: 0, kind: 'video', source: { conversationId: C, runId: id(1), output: 0 }, from: 0, to: 5, frame: 'fit', volume: 1 },
        { id: id(1012), at: 6, kind: 'video', todo: { prompt: 'Il se lève.' }, from: 0, to: 6, frame: 'fit', volume: 1 },
      ],
    };
  const f = await setup({
    stored: [stored],
    videoModels: () => models,
    modelFor: (verb, family) => byFamily[family]?.[verb]?.id ?? null,
    longestFor: (verb, family) => byFamily[family]?.[verb]?.longest ?? null,
    estimate: async () => ({ workflowName: 'LTX 2.5' }),
  }).open();
  await settle();
  const model = () => find(f.get('bobine-line')[0], 'bobine-line-model')[0],
    choose = (name, detail) => {
      model().onclick({ stopPropagation() {} });
      f.get('bobine-model-menu')[0]
        .children.find(item => find(item, 'bobine-model-name')[0].textContent === name)
        .onclick({ detail });
    },
    family = () => f.ui.state().montage.plans[1].todo.model;
  // With the keyboard (Entrée: a click of no detail): MiniMax H3, the keys on the model of the card, drawn again with it.
  const was = model();
  choose('MiniMax H3', 0);
  assert.deepEqual([family(), find(model(), 'bobine-line-model-name')[0].textContent, model() !== was, f.focused() === model()], ['minimax_h3', 'MiniMax H3', true, true]);
  // The one it has chosen again: as Échap, the keys back to it.
  choose('MiniMax H3', 0);
  assert.deepEqual([family(), f.focused() === model()], ['minimax_h3', true]);
  // With the mouse: to the desk, where the space bar reads the film.
  choose('LTX 2.5', 1);
  assert.deepEqual([family(), f.focused() === f.root], ['ltx25', true]);
  // Its instants, its parts and its state: on a second line when they do not hold beside its model (moodix.css).
  const { readFile } = await import('node:fs/promises');
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n'),
    rule = css.match(/\n\.bobine-line-sub \{[^}]*\}/)[0];
  assert.match(rule, /flex-wrap: wrap;/);
  assert.match(rule, /gap: 3px 8px;/);
  // (n° 3) The note of a take its model makes longer, in a low window: its first sentence on a line, its field one line high
  // first, as without it (a card of 164 px in a list of 167 at 1280 × 720, where it was 201 px).
  const low = css.slice(css.indexOf('#bobine-view .bobine-line-reason.is-note {'), css.indexOf('}', css.indexOf('.bobine-line:has(.bobine-line-reason.is-note) textarea')) + 1);
  assert.match(css.slice(css.lastIndexOf('@media (max-height: 800px)', css.indexOf('#bobine-view .bobine-line-reason.is-note {'))), /^@media \(max-height: 800px\) \{/);
  assert.match(low, /white-space: nowrap;\n    overflow: hidden;\n    text-overflow: ellipsis;/);
  assert.match(low, /textarea\.bobine-line-words \{\n    min-height: calc\(1lh \+ 18px\);/);
  assert.match(css, /\n\.bobine-missing-brief,\n\.bobine-line-brief \{\n  display: none;/);
});

test('(0.6.464, relecture des lots 5 et 6, n° 9) the models are read again once a download made in the Bobine ends, or the settings closed: the model there is no longer in amber in their list, and a take without a model of its own has it again', async () => {
  const GB = 1024 ** 3,
    offer = { workflowId: 'ltx-25', files: [{ file: 'ltx-2.5.safetensors', size: 20 * GB, license: { name: 'Apache 2.0' } }], bytes: 20 * GB, left: 20 * GB, needsToken: false, page: '' },
    job = { state: 'idle' },
    relists = [],
    downloads = route => {
      if (route === 'downloads/start') Object.assign(job, { state: 'running', workflowId: 'ltx-25', name: 'LTX 2.5', received: 0, total: 20 * GB });
      return structuredClone(route === 'downloads' ? { job } : job);
    },
    stored = {
      schemaVersion: 1,
      id: id(1020),
      name: 'Le phare',
      format: '16:9',
      width: 1344,
      height: 768,
      fps: 24,
      sounds: [],
      plans: [
        { id: id(1021), at: 0, kind: 'video', todo: { prompt: 'Le phare.' }, from: 0, to: 25, frame: 'fit', volume: 1, photos: { end: { conversationId: C, runId: id(3), output: 0 } } },
        // (Its suite, which waits for it: nothing can be created before LTX 2.5 is here, « Télécharger » in the place of « Créer ».)
        { id: id(1022), at: 25, kind: 'video', todo: { prompt: 'La mer.', suite: true }, from: 0, to: 6, frame: 'fit', volume: 1 },
      ],
    };
  let here = false,
    models = bobineModels({ ltx: here });
  const byFamily = family => models.find(model => model.family === family),
    f = await setup({
      stored: [stored],
      downloads,
      videoModels: () => models,
      modelFor: (verb, family) => byFamily(family)?.[verb]?.id ?? null,
      longestFor: (verb, family) => byFamily(family)?.[verb]?.longest ?? null,
      estimate: async wanted => ({ workflowName: models.find(model => model.create_video.id === wanted.args.workflow)?.create_video.name ?? '', ...(wanted.args.workflow === 'ltx-25' && !here ? { missing: offer } : {}) }),
      relist: async () => {
        relists.push(here);
        models = bobineModels({ ltx: here });
      },
    }).open();
  await settle();
  await settle();
  const named = () => f.get('bobine-line').map(line => find(line, 'bobine-line-model-name')[0].textContent),
    amber = () => {
      find(f.get('bobine-line')[0], 'bobine-line-model')[0].onclick({ stopPropagation() {} });
      const said = f.get('bobine-model-menu')[0].children.filter(item => item.dataset.missing === 'true').map(item => find(item, 'bobine-model-name')[0].textContent);
      f.pagePress({});
      return said;
    };
  // LTX 2.5 lacking: LTX 2.5 for the take of 25 s towards an image of end, which none here makes as it is; MiniMax H3 for
  // its suite, the first here that makes one.
  assert.deepEqual([named(), amber(), f.get('bobine-go-download').length], [['LTX 2.5', 'MiniMax H3'], ['LTX 2.5'], 1]);
  // Downloaded from « À créer » to its end: their list read again; LTX 2.5 for both, as before it lacked.
  f.get('bobine-go-download')[0].onclick();
  await settle();
  here = true;
  job.state = 'done';
  await f.later({ ms: 1000 });
  await settle();
  await settle();
  assert.deepEqual([relists, named(), amber(), f.get('bobine-go-download').length, f.go()], [[true], ['LTX 2.5', 'LTX 2.5'], [], 0, 'Créer 4 prises']);
  // The settings closed (a model downloaded in Paramètres › Modèles): read again too.
  f.ui.toolsChanged();
  await settle();
  assert.equal(relists.length, 2);
});

test('(0.6.462, Bobine Pro, B05) the subjects of a take to create: after its start and its end, chosen in « Créations du projet » or dropped on its card, sent under their role, small on its take; those its model does not take greyed, never thrown away', async () => {
  const roles = (start, end, subjects) => ({ start_image: { count: start }, end_image: { count: end }, reference: { count: subjects } }),
    suiteRoles = (end, subjects) => ({ source: { count: 1, required: true }, reference: { count: subjects }, end_image: { count: end } }),
    models = [
      { family: 'ltx25', name: 'LTX 2.5', sound: true, create_video: { id: 'ltx-25', name: 'LTX 2.5', roles: roles(1, 1, 2), longest: 10.04 }, extend_video: { id: 'ltx-25', name: 'LTX 2.5', roles: suiteRoles(1, 0), longest: 9.67 } },
      { family: 'minimax_h3', name: 'MiniMax H3', sound: true, create_video: { id: 'minimax-h3', name: 'MiniMax H3 Omni', roles: roles(0, 0, 3), longest: 14.375 }, extend_video: { id: 'minimax-h3', name: 'MiniMax H3 Omni', roles: suiteRoles(0, 3), longest: 13.46 } },
      { family: 'pi_h3', name: 'pi H3', sound: true, create_video: { id: 'pi-h3', name: 'pi H3', roles: roles(1, 1, 0), longest: 14.375 }, extend_video: null },
    ],
    byFamily = Object.fromEntries(models.map(model => [model.family, model])),
    asked = [],
    image = n => ({ conversationId: C, runId: id(n), output: 0 }),
    stored = {
      schemaVersion: 1,
      id: id(990),
      name: 'Mars',
      format: '16:9',
      width: 1344,
      height: 768,
      fps: 24,
      sounds: [],
      plans: [
        { id: id(991), at: 0, kind: 'video', source: { conversationId: C, runId: id(1), output: 0 }, from: 0, to: 5, frame: 'fit', volume: 1 },
        // (Its suite without its text: only the new take is made below.)
        { id: id(992), at: 5, kind: 'video', todo: { prompt: '', suite: true }, from: 0, to: 4, frame: 'fit', volume: 1 },
        { id: id(993), at: 12, kind: 'video', todo: { prompt: 'Il se lève.' }, from: 0, to: 5, frame: 'fit', volume: 1, photos: { end: image(5) } },
      ],
    };
  const f = await setup({
    stored: [stored],
    extra: [...photos(), take(7, 'image'), take(8, 'image')],
    videoModels: () => models,
    modelFor: (verb, family) => byFamily[family]?.[verb]?.id ?? null,
    longestFor: (verb, family) => byFamily[family]?.[verb]?.longest ?? null,
    estimate: async () => ({ workflowName: 'LTX 2.5' }),
    create: wanted => (asked.push(structuredClone(wanted)), new Promise(() => {})),
  }).open();
  await settle();
  const press = target => target.onclick({ stopPropagation() {} }),
    todo = () => f.ui.state().montage.plans[2].todo,
    carry = n => f.get('montage-take').find(tile => tile.dataset.id === id(n)).ondragstart({ dataTransfer: { setData() {} } }),
    drop = target => target.ondrop({ preventDefault() {}, stopPropagation() {} }),
    faces = () => find(f.get('montage-piece').find(piece => String(piece.className).includes('is-todo') && find(piece, 'montage-piece-subjects').length) ?? f.root, 'montage-piece-subject').map(face => [face.style.backgroundImage, face.dataset.left]);
  // The suite: « À prolonger », its end empty; the new take: its start empty, its end. No subject yet.
  assert.deepEqual([f.pieces(), f.holes()], [[['À prolonger', 'Fin', '+'], ['Début', 'Fin', '+']], [['Fin'], ['Début']]]);
  // A suite to LTX 2.5 takes no subject beside the video it continues: « Sujet » greyed, why, and who does.
  press(f.adder(0));
  assert.deepEqual(f.choices()[2], ['Sujet', '', 'LTX 2.5 ne prend pas de sujet dans une suite. Pour une suite avec des sujets : MiniMax H3.']);
  press(f.adder(0));
  // Dropped on its card: refused in those words.
  carry(7);
  drop(f.get('bobine-line')[0]);
  assert.deepEqual([f.notices.at(-1), f.ui.state().montage.plans[1].todo.subjects], ['LTX 2.5 ne prend pas de sujet dans une suite. Pour une suite avec des sujets : MiniMax H3.', undefined]);
  // The new take: « Sujet », up to two with LTX 2.5; « Créations du projet », the one taken is its first subject.
  press(f.adder(1));
  assert.deepEqual(f.choices()[2], ['Sujet', 'jusqu’à 2', '']);
  f.choose('Sujet');
  assert.equal(f.menu().attributes['aria-label'], 'Sujet : créations du projet');
  f.get('bobine-pick-item').find(pick => pick.attributes['aria-label'] === 'Prendre : Prise 6').onclick();
  assert.deepEqual([todo().subjects, f.pieces()[1]], [[image(6)], ['Début', 'Fin', 'Sujet 1', '+']]);
  const first = f.piece(1, 'Sujet 1');
  assert.deepEqual([first.children[0].children[0].src, first.attributes['aria-label'], first.dataset.tip, first.dataset.subject, first.dataset.left], ['/thumb/6', 'Sujet 1 · Prise 6', 'Sujet 1 · Prise 6', '0', undefined]);
  // Dropped on its card: one more; on its empty start, its start (as on the track Images).
  carry(7);
  drop(f.get('bobine-line')[1]);
  carry(3);
  drop(f.piece(1, 'Début'));
  assert.deepEqual([todo().subjects, f.ui.state().montage.plans[2].photos, f.pieces()[1], f.holes()[1]], [[image(6), image(7)], { start: image(3), end: image(5) }, ['Début', 'Fin', 'Sujet 1', 'Sujet 2', '+'], []]);
  // Small on its take of the timeline, not on the track Images.
  assert.deepEqual(faces(), [['url("/thumb/6")', 'false'], ['url("/thumb/7")', 'false']]);
  assert.deepEqual(laid(f).map(pin => pin.style.backgroundImage), ['url("/thumb/3")', 'url("/thumb/5")']);
  // Nothing left to add with LTX 2.5: « + » greyed, why in its bubble, who takes more; pressed, nothing opens.
  const full = f.adder(1);
  assert.deepEqual([full.attributes['aria-disabled'], full.disabled, full.dataset.tip], ['true', false, 'Rien d’autre à ajouter avec LTX 2.5 : MiniMax H3 prend jusqu’à 3 sujets.']);
  press(full);
  assert.equal(f.menu(), undefined);
  // To MiniMax H3: its images kept, greyed; one more subject, its third.
  const pick = name => {
    find(f.get('bobine-line')[1], 'bobine-line-model')[0].onclick({ stopPropagation() {} });
    f.get('bobine-model-menu')[0].children.find(item => find(item, 'bobine-model-name')[0].textContent === name).onclick();
  };
  pick('MiniMax H3');
  assert.deepEqual([f.piece(1, 'Début').dataset.left, f.piece(1, 'Fin').dataset.left, f.adder(1).attributes['aria-disabled']], ['true', 'true', undefined]);
  press(f.adder(1));
  assert.deepEqual(f.choices()[2], ['Sujet', 'jusqu’à 3', '']);
  f.choose('Sujet');
  // (Its subjects marked among the images of the project.)
  assert.deepEqual(f.get('bobine-pick-item').map(item => item.attributes['aria-pressed']), ['false', 'false', 'true', 'true', 'false']);
  f.get('bobine-pick-item').find(item => item.attributes['aria-label'] === 'Prendre : Prise 8').onclick();
  assert.deepEqual(todo(), { prompt: 'Il se lève.', model: 'minimax_h3', subjects: [image(6), image(7), image(8)] });
  // Back to LTX 2.5: the third greyed, why in its bubble, kept; dimmed on its take too.
  pick('LTX 2.5');
  const third = f.piece(1, 'Sujet 3');
  assert.deepEqual([todo().subjects.length, third.dataset.left, third.dataset.tip], [3, 'true', 'LTX 2.5 prend 2 sujets au plus : celui-ci reste là, mais n’est pas envoyé.']);
  assert.deepEqual(faces().map(face => face[1]), ['false', 'false', 'true']);
  // A subject pressed: « Changer… » and « Retirer le sujet ». The first taken away, the third is the second, sent.
  press(f.piece(1, 'Sujet 1'));
  assert.deepEqual([f.menu().attributes['aria-label'], f.choices().map(choice => choice[0])], ['Sujet 1', ['Changer…', 'Retirer le sujet']]);
  f.choose('Retirer le sujet');
  assert.deepEqual([todo().subjects, f.piece(1, 'Sujet 2').dataset.left], [[image(7), image(8)], undefined]);
  // « Changer… »: the one it has marked; another takes its place.
  press(f.piece(1, 'Sujet 2'));
  f.choose('Changer…');
  assert.equal(f.menu().attributes['aria-label'], 'Sujet 2 : créations du projet');
  assert.deepEqual(f.get('bobine-pick-item').map(item => item.attributes['aria-pressed']), ['false', 'false', 'false', 'false', 'true']);
  f.get('bobine-pick-item').find(item => item.attributes['aria-label'] === 'Prendre : Prise 6').onclick();
  assert.deepEqual(todo().subjects, [image(7), image(6)]);
  // Dropped on a subject: it takes its place.
  carry(8);
  drop(f.piece(1, 'Sujet 1'));
  assert.deepEqual(todo().subjects, [image(8), image(6)]);
  // Created: its subjects under their role, with its images, to LTX 2.5.
  f.goMain().onclick();
  await settle();
  assert.deepEqual([asked[0].verb, asked[0].args.workflow, asked[0].args.start_image, asked[0].args.end_image, asked[0].args.reference], ['create_video', 'ltx-25', { output: id(3) }, { output: id(5) }, [{ output: id(8) }, { output: id(6) }]]);
});

test('(0.6.466, relecture du lot 7) an image refused where it is dropped leaves the track Images at rest; once a list of a piece has chosen, the keys go to the desk (mouse) or back to that piece (keyboard); a take made in parts says its subjects go to its first part alone; its model leaves its subjects their place on its take; the list of the models counts no subject without their LoRA', async () => {
  const image = n => ({ conversationId: C, runId: id(n), output: 0 }),
    stored = {
      schemaVersion: 1,
      id: id(1030),
      name: 'Les dunes',
      format: '16:9',
      width: 1344,
      height: 768,
      fps: 24,
      sounds: [],
      plans: [
        { id: id(1031), at: 0, kind: 'video', source: { conversationId: C, runId: id(1), output: 0 }, from: 0, to: 5, frame: 'fit', volume: 1 },
        { id: id(1032), at: 5, kind: 'video', todo: { prompt: 'Il marche.', suite: true }, from: 0, to: 4, frame: 'fit', volume: 1 },
        // (25 s: three parts of 8,33 s with LTX 2.5, two of 12,5 s with MiniMax H3.)
        { id: id(1033), at: 12, kind: 'video', todo: { prompt: 'Il saute.', subjects: [image(6), image(7)] }, from: 0, to: 25, frame: 'fit', volume: 1 },
        { id: id(1034), at: 40, kind: 'video', todo: { prompt: 'Il tombe.', subjects: [image(6)] }, from: 0, to: 5, frame: 'fit', volume: 1, photos: { end: image(5) } },
      ],
    };
  let models = bobineModels();
  const byFamily = family => models.find(model => model.family === family),
    f = await setup({
      stored: [stored],
      extra: [take(5, 'image'), take(6, 'image'), take(7, 'image'), take(8, 'image')],
      videoModels: () => models,
      modelFor: (verb, family) => byFamily(family)?.[verb]?.id ?? null,
      longestFor: (verb, family) => byFamily(family)?.[verb]?.longest ?? null,
      estimate: async () => ({ workflowName: 'LTX 2.5' }),
    }).open();
  await settle();
  const press = target => target.onclick({ stopPropagation() {} }),
    tile = n => f.get('montage-take').find(item => item.dataset.id === id(n)),
    carry = n => tile(n).ondragstart({ dataTransfer: { setData() {} } }),
    drop = target => target.ondrop({ preventDefault() {}, stopPropagation() {} }),
    atRest = () => [f.photos().dataset.carrying, f.get('is-new').length],
    toldOf = at => find(f.get('bobine-line')[at], 'bobine-line-reason').map(line => (find(line, 'bobine-line-whole')[0] ?? line).textContent),
    todo = () => f.ui.state().montage.plans[3].todo,
    pick = (name, more) => f.get('bobine-pick-item').find(item => item.attributes['aria-label'] === 'Prendre : ' + name).onclick(more),
    // (A choice of a list: with the mouse, a click of one; with the keyboard, Entrée, a click of none.)
    choose = (name, detail) => f.menu().children.find(item => find(item, 'bobine-piece-choice')[0]?.textContent === name).onclick({ detail });
  // (n° 1) Carried, the image lights the track Images; dropped on a suite to LTX 2.5, which takes no subject: refused in
  // those words, and the track at rest again. Dropped on a subject it is already beside: the same.
  carry(8);
  assert.deepEqual(atRest(), ['true', 1]);
  drop(f.get('bobine-line')[0]);
  assert.deepEqual([f.notices.at(-1), atRest()], ['LTX 2.5 ne prend pas de sujet dans une suite. Pour une suite avec des sujets : MiniMax H3.', ['false', 0]]);
  tile(8).ondragend();
  assert.deepEqual(atRest(), ['false', 0]);
  carry(7);
  drop(f.piece(1, 'Sujet 1'));
  assert.deepEqual([f.notices.at(-1), atRest(), f.ui.state().montage.plans[2].todo.subjects], ['Cette image est déjà le sujet 2 de cette prise.', ['false', 0], [image(6), image(7)]]);
  tile(7).ondragend();
  // (n° 3) Made in three parts by LTX 2.5, whose suites take no subject: said in its card before it is asked, the model that
  // takes them in all its parts named; in a low window, its first sentence. With MiniMax H3, each part has them: nothing.
  assert.deepEqual([toldOf(0), toldOf(1), toldOf(2)], [[], ['LTX 2.5 : les sujets ne vont qu’à la première partie (8,3 s). Pour toutes les parties : MiniMax H3.'], []]);
  const brief = find(f.get('bobine-line')[1], 'bobine-line-brief')[0];
  assert.deepEqual([brief.textContent, brief.dataset.tip], ['LTX 2.5 : les sujets ne vont qu’à la première partie (8,3 s).', 'LTX 2.5 : les sujets ne vont qu’à la première partie (8,3 s). Pour toutes les parties : MiniMax H3.']);
  find(f.get('bobine-line')[1], 'bobine-line-model')[0].onclick({ stopPropagation() {} });
  f.get('bobine-model-menu')[0].children.find(item => find(item, 'bobine-model-name')[0].textContent === 'MiniMax H3').onclick({ detail: 1 });
  assert.deepEqual([f.ui.state().montage.plans[2].todo.model, toldOf(1), find(f.get('bobine-line')[1], 'bobine-line-parts')[0].textContent], ['minimax_h3', [], '2 × 12.50 s']);
  // (n° 2) On the timeline, how many subjects each take to create has: its model's name leaves them their place
  // (moodix.css, measured in the page), or goes when less than 30 px would be left to it.
  assert.deepEqual(f.plans().map(piece => piece.dataset.subjects), [undefined, undefined, '2', '1']);
  const { readFile } = await import('node:fs/promises');
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  for (let n = 1; n <= 9; n++)
    assert.match(css, new RegExp(`\\n#bobine-view \\.montage-piece\\[data-subjects='${n}'\\] > \\.montage-piece-model \\{\\n  max-width: calc\\(100% - ${21 * n + 19}px\\);\\n\\}`));
  for (let n = 2; n <= 9; n++)
    assert.match(css, new RegExp(`\\n@container \\(max-width: ${21 * n + 48}\\.98px\\) \\{\\n  #bobine-view \\.montage-piece\\[data-subjects='${n}'\\] > \\.montage-piece-model \\{\\n    display: none;`));
  // (n° 5, and n° 7 of the lots 5 and 6) The keys once a list of a piece has chosen. With the keyboard: « Changer… », then an
  // image of the project: back to its subject, drawn again.
  press(f.piece(2, 'Sujet 1'));
  choose('Changer…', 0);
  pick('Prise 8');
  assert.deepEqual([todo().subjects, f.focused() === f.piece(2, 'Sujet 1')], [[image(8)], true]);
  // With the mouse, « Retirer le sujet »: to the desk, where the space bar reads the film.
  press(f.piece(2, 'Sujet 1'));
  choose('Retirer le sujet', 1);
  assert.deepEqual([todo().subjects, f.focused() === f.root], [undefined, true]);
  // With the keyboard, « Retirer l’image de fin »: to its place, drawn empty.
  press(f.piece(2, 'Fin'));
  choose('Retirer l’image de fin', 0);
  assert.deepEqual([f.ui.state().montage.plans[3].photos, f.focused() === f.piece(2, 'Fin'), f.focused().className], [undefined, true, 'bobine-piece is-empty']);
  // With the mouse, an image in that empty place: to the desk.
  press(f.piece(2, 'Fin'));
  pick('Prise 5', { detail: 1 });
  assert.deepEqual([f.ui.state().montage.plans[3].photos, f.focused() === f.root], [{ end: image(5) }, true]);
  // With the keyboard, « + », « Sujet », an image: back to « + ». The same image again, refused: back to « + » all the same.
  press(f.adder(2));
  f.choose('Sujet');
  pick('Prise 7');
  assert.deepEqual([todo().subjects, f.focused() === f.adder(2)], [[image(7)], true]);
  press(f.adder(2));
  f.choose('Sujet');
  pick('Prise 7');
  assert.deepEqual([f.notices.at(-1), todo().subjects, f.focused() === f.adder(2)], ['Cette image est déjà le sujet 1 de cette prise.', [image(7)], true]);
  // With the keyboard, « Retirer le sujet » of its only subject: no piece left at its place, to « + ».
  press(f.piece(2, 'Sujet 1'));
  choose('Retirer le sujet', 0);
  assert.deepEqual([todo().subjects, f.focused() === f.adder(2)], [undefined, true]);
  // (n° 4) A workflow of LTX 2.5 without the LoRA of its subjects: its list no longer says « 2 sujets ».
  const takes = () => {
    find(f.get('bobine-line')[2], 'bobine-line-model')[0].onclick({ stopPropagation() {} });
    const said = f.get('bobine-model-menu')[0].children.map(item => find(item, 'bobine-model-takes')[0].textContent);
    f.pagePress({});
    return said;
  };
  assert.deepEqual(takes(), ['Début, fin, 2 sujets, son', '3 sujets, son', 'Début, fin, son', 'Début seulement, sans son']);
  models = models.map(model => (model.family === 'ltx25' ? { ...model, create_video: { ...model.create_video, roles: { ...model.create_video.roles, reference: { count: 2, lora: false } } } } : model));
  assert.deepEqual(takes()[0], 'Début, fin, son');
});

// ------------------------------------------------------------------ (0.6.475) Défauts de la Bobine du 27/11
test('(0.6.475, défauts de la Bobine, n° 1) the wand and the Éclipse beside « Créer », greyed, say why in their bubble, as « Créer » does; lit, what they do; their names stay what they do', async () => {
  const wandTip = 'Enrichir : Moodix AI détaille le texte d’une prise (cadre, lumière, mouvement) ; Échap pour finir',
    agentTip = 'Moodix AI écrit ce qui se passe dans les prises sans texte',
    enrich = () => new Promise(() => {}),
    { write } = pen();
  // Every take to create has its text: the Éclipse has nothing to write (it said « Moodix AI écrit ce qui se passe dans
  // les prises sans texte »); the wand is lit.
  let { f } = await series({ write, more: { enrich } });
  const wand = () => f.get('bobine-go-wand')[0],
    agent = () => f.get('bobine-go-agent')[0],
    tipOf = part => [part.disabled, part.title];
  assert.deepEqual([tipOf(agent()), agent().attributes['aria-label']], [[true, 'Toutes les prises à créer ont déjà un texte : rien à écrire.'], agentTip]);
  assert.deepEqual(tipOf(wand()), [false, wandTip]);
  // The wand in the hand: the Éclipse waits for it to be put down.
  wand().onclick();
  assert.deepEqual(tipOf(agent()), [true, 'Le mode Enrichir est ouvert : Échap, ou la baguette, pour le fermer.']);
  f.pageKey('Escape');
  assert.equal(agent().title, 'Toutes les prises à créer ont déjà un texte : rien à écrire.');
  // No text yet: the wand has nothing to enrich, near the words it says when an empty text is clicked; the Éclipse is
  // lit.
  ({ f } = await series({ texts: ['', ''], write, more: { enrich } }));
  assert.deepEqual([tipOf(wand()), wand().attributes['aria-label']], [[true, 'Un texte vide ne s’enrichit pas : écrivez d’abord ce qui se passe dans une prise.'], wandTip]);
  assert.deepEqual(tipOf(agent()), [false, agentTip]);
  // A text written, the panel not drawn again: the wand lit, its bubble what it does.
  f.write(0, 'Il lève les yeux.');
  assert.deepEqual(tipOf(wand()), [false, wandTip]);
  // While Moodix AI writes: why, in the words the bobine says it.
  agent().onclick();
  await settle();
  const writing = 'Moodix AI écrit les prises : attendez la fin, ou arrêtez l’écriture.';
  assert.deepEqual([tipOf(agent()), tipOf(wand())], [[true, writing], [true, writing]]);
  // A work outside the Bobine: its words, as « Créer » says them.
  const outside = 'Une vidéo du Chat est en cours : attendez sa fin.';
  ({ f } = await series({ texts: ['', 'Il regarde la mer.'], write, more: { enrich, busyWith: () => outside } }));
  assert.deepEqual([tipOf(agent()), tipOf(wand()), f.goMain().dataset.tip], [[true, outside], [true, outside], outside]);
  // Nothing to create: both say it, as « Créer ».
  f = await setup({ write, enrich, create: () => new Promise(() => {}) }).open();
  assert.deepEqual([tipOf(agent()), tipOf(wand()), f.goMain().dataset.tip], [[true, 'Aucune prise à créer dans cette bobine.'], [true, 'Aucune prise à créer dans cette bobine.'], 'Aucune prise à créer dans cette bobine.']);
});

test('(0.6.475, défauts de la Bobine, n° 2) a bobine never put in the Archives has no point on « Enregistrer », opened or changed: its bubble says what the button does; put there, then changed, its point', async () => {
  const plan = { id: id(1051), at: 0, kind: 'video', source: { conversationId: C, runId: id(1), output: 0 }, from: 0, to: 5, frame: 'fit', volume: 1 },
    stored = { schemaVersion: 1, id: id(1050), name: 'Le phare', format: '16:9', width: 1344, height: 768, fps: 24, plans: [plan], sounds: [] },
    f = await setup({ stored: [stored] }).open(),
    save = () => f.get('bobine-save')[0],
    said = () => [save().textContent, save().disabled, save().dataset.unsaved, save().title];
  // Opened (it said « Enregistrer la bobine dans les Archives : elle a changé depuis », its point lit).
  assert.deepEqual(said(), ['Enregistrer', false, 'false', 'Enregistrer la bobine dans les Archives']);
  f.get('montage-take')[1].ondblclick();
  await f.later();
  assert.deepEqual(said(), ['Enregistrer', false, 'false', 'Enregistrer la bobine dans les Archives']);
  await f.ui.archive();
  assert.deepEqual([f.saves().at(-1).body.archive, save().dataset.unsaved], [true, 'false']);
  f.get('montage-take')[0].ondblclick();
  assert.deepEqual(said(), ['Enregistrer', false, 'true', 'Enregistrer la bobine dans les Archives : elle a changé depuis']);
});

test('(0.6.475, défauts de la Bobine, n° 3) made in parts, the note of its subjects is the bubble of its parts in a low window, its line kept for a screen reader; the other notes stay on their line', async () => {
  const image = n => ({ conversationId: C, runId: id(n), output: 0 }),
    stored = {
      schemaVersion: 1,
      id: id(1070),
      name: 'Parties',
      format: '16:9',
      width: 1344,
      height: 768,
      fps: 24,
      sounds: [],
      plans: [
        { id: id(1071), at: 0, kind: 'video', source: { conversationId: C, runId: id(1), output: 0 }, from: 0, to: 5, frame: 'fit', volume: 1 },
        // (25 s: three parts of 8,33 s with LTX 2.5, whose suites take no subject.)
        { id: id(1072), at: 5, kind: 'video', todo: { prompt: 'La barque s’éloigne.', subjects: [image(5), image(6)] }, from: 0, to: 25, frame: 'fit', volume: 1 },
        // (2 s with MiniMax H3, which makes 5,17 s at least: its note stays on its line, it has no parts.)
        { id: id(1073), at: 30, kind: 'video', todo: { prompt: 'Un regard.', model: 'minimax_h3' }, from: 0, to: 2, frame: 'fit', volume: 1 },
      ],
    },
    models = bobineModels(),
    byFamily = family => models.find(model => model.family === family),
    f = await setup({
      stored: [stored],
      extra: photos(),
      videoModels: () => models,
      modelFor: (verb, family) => byFamily(family)?.[verb]?.id ?? null,
      longestFor: (verb, family) => byFamily(family)?.[verb]?.longest ?? null,
      estimate: async () => ({ workflowName: 'LTX 2.5' }),
    }).open();
  await settle();
  const [parted, short] = f.get('bobine-line'),
    note = 'LTX 2.5 : les sujets ne vont qu’à la première partie (8,3 s). Pour toutes les parties : MiniMax H3.';
  // Its parts, « 3 × 08.33 s », carry the whole note in their bubble; its line is the one only a low window hides.
  const parts = find(parted, 'bobine-line-parts')[0];
  assert.deepEqual([parts.textContent, parts.dataset.tip], ['3 × 08.33 s', note]);
  assert.deepEqual(find(parted, 'bobine-line-reason').map(line => [line.className, find(line, 'bobine-line-whole')[0].textContent]), [['bobine-line-reason is-note is-parts', note]]);
  // A take made at once: no parts, its note on its line as before. (0.6.505) In a low window, the bubble of its
  // instants.
  assert.deepEqual(
    [find(short, 'bobine-line-parts').length, find(short, 'bobine-line-reason').map(line => line.className)],
    [0, ['bobine-line-reason is-note is-when']],
  );
  const { readFile } = await import('node:fs/promises');
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n'),
    at = css.indexOf('  #bobine-view .bobine-line-reason.is-note.is-parts {'),
    rule = css.slice(at, css.indexOf('}', css.indexOf('#bobine-view .bobine-line-parts[data-tip] {', at)) + 1);
  assert.ok(at > 0, 'its rule');
  // (In the block of a low window, not after it.)
  const media = css.lastIndexOf('@media (max-height: 800px) {', at);
  assert.equal([...css.slice(media, at)].reduce((depth, char) => depth + (char === '{') - (char === '}'), 0), 1, 'in a low window');
  assert.match(rule, /\{\n    position: absolute;\n    width: 1px;\n    height: 1px;\n    margin: -1px;\n    overflow: hidden;\n    clip: rect\(0, 0, 0, 0\);/);
  assert.match(rule, /#bobine-view \.bobine-line-parts\[data-tip\] \{\n    color: var\(--warning\);\n  \}$/);
});

test('(0.6.475, défauts de la Bobine, n° 4) the models read again before the Bobine is ever drawn (a download of a card of the Chat ended): the list drawn after says the model there', async () => {
  const GB = 1024 ** 3,
    offer = { workflowId: 'ltx-25', files: [{ file: 'ltx-2.5.safetensors', size: 20 * GB, license: { name: 'Apache 2.0' } }], bytes: 20 * GB, left: 20 * GB, needsToken: false, page: '' },
    relists = [],
    stored = {
      schemaVersion: 1,
      id: id(1080),
      name: 'Le phare',
      format: '16:9',
      width: 1344,
      height: 768,
      fps: 24,
      sounds: [],
      plans: [{ id: id(1081), at: 0, kind: 'video', todo: { prompt: 'Le phare.' }, from: 0, to: 5, frame: 'fit', volume: 1, photos: { end: { conversationId: C, runId: id(3), output: 0 } } }],
    };
  let here = false,
    models = bobineModels({ ltx: here });
  const byFamily = family => models.find(model => model.family === family),
    f = setup({
      stored: [stored],
      videoModels: () => models,
      modelFor: (verb, family) => byFamily(family)?.[verb]?.id ?? null,
      longestFor: (verb, family) => byFamily(family)?.[verb]?.longest ?? null,
      estimate: async wanted => ({ workflowName: 'LTX 2.5', ...(wanted.args.workflow === 'ltx-25' && !here ? { missing: offer } : {}) }),
      relist: async () => {
        relists.push(here);
        models = bobineModels({ ltx: here });
      },
    });
  // The file there (app.js: the card of the Chat, then studio.mjs `invalidate`), the Bobine not drawn yet: read at
  // once.
  here = true;
  f.ui.toolsChanged();
  await settle();
  assert.deepEqual(relists, [true]);
  await f.open();
  await settle();
  find(f.get('bobine-line')[0], 'bobine-line-model')[0].onclick({ stopPropagation() {} });
  const amber = f.get('bobine-model-menu')[0].children.filter(item => item.dataset.missing === 'true').map(item => find(item, 'bobine-model-name')[0].textContent);
  assert.deepEqual([amber, f.get('bobine-go-download').length, f.go()], [[], 0, 'Créer 1 prise']);
});

test('(0.6.475, défauts de la Bobine, n° 5) on the track Images, a place its model does not take stays, greyed, why in its bubble in the words of its card; an image dropped there, or beside it on the track, is refused with them', async () => {
  const image = n => ({ conversationId: C, runId: id(n), output: 0 }),
    stored = {
      schemaVersion: 1,
      id: id(1060),
      name: 'Places',
      format: '16:9',
      width: 1344,
      height: 768,
      fps: 24,
      sounds: [],
      plans: [
        { id: id(1061), at: 0, kind: 'video', todo: { prompt: 'La barque part.', model: 'minimax_h3' }, from: 0, to: 5.5, frame: 'fit', volume: 1 },
        { id: id(1062), at: 5.5, kind: 'video', todo: { prompt: 'Une mouette se pose.', model: 'wan22' }, from: 0, to: 4, frame: 'fit', volume: 1, photos: { start: image(3) } },
        { id: id(1063), at: 9.5, kind: 'video', todo: { prompt: 'La brume se lève.', model: 'minimax_h3' }, from: 0, to: 5.5, frame: 'fit', volume: 1, photos: { end: image(5) } },
        { id: id(1064), at: 15, kind: 'video', todo: { prompt: 'Il fait signe.' }, from: 0, to: 5, frame: 'fit', volume: 1 },
      ],
    },
    models = bobineModels(),
    byFamily = family => models.find(model => model.family === family),
    f = await setup({
      stored: [stored],
      extra: photos(),
      videoModels: () => models,
      modelFor: (verb, family) => byFamily(family)?.[verb]?.id ?? null,
      longestFor: (verb, family) => byFamily(family)?.[verb]?.longest ?? null,
      estimate: async () => ({ workflowName: 'LTX 2.5' }),
    }).open();
  await settle();
  const pins = () => find(f.photos(), 'montage-photo'),
    pin = (plan, side) => pins().find(item => item.dataset.plan === id(plan) && item.className.includes('is-' + side)),
    toldOf = item => [item.className, item.dataset.left ?? '', item.dataset.tip ?? '', item.attributes['aria-label']],
    start = 'MiniMax H3 ne prend pas d’image de début : choisissez LTX 2.5, pi H3 ou Wan 2.2.',
    end = 'MiniMax H3 ne prend pas d’image de fin : choisissez LTX 2.5 ou pi H3.',
    noEnd = 'Wan 2.2 ne prend pas d’image de fin : choisissez LTX 2.5 ou pi H3.',
    kept = 'MiniMax H3 ne prend pas d’image de fin : elle reste là, mais n’est pas envoyée.';
  // MiniMax H3 takes neither: both places greyed (they were drawn as the others, « glissez une image ici »); Wan 2.2
  // takes no end; an image laid where it is not sent says it as its piece does; LTX 2.5 takes both.
  assert.deepEqual(pins().map(toldOf), [
    ['montage-photo is-start is-slot', 'true', start, 'Image de début, prise de 00.00 à 05.50. ' + start],
    ['montage-photo is-end is-slot', 'true', end, 'Image de fin, prise de 00.00 à 05.50. ' + end],
    ['montage-photo is-start', '', '', 'Image de début, prise de 05.50 à 09.50'],
    ['montage-photo is-end is-slot', 'true', noEnd, 'Image de fin, prise de 05.50 à 09.50. ' + noEnd],
    ['montage-photo is-start is-slot', 'true', start, 'Image de début, prise de 09.50 à 15.00. ' + start],
    ['montage-photo is-end', 'true', kept, 'Image de fin, prise de 09.50 à 15.00. ' + kept],
    ['montage-photo is-start is-slot', '', '', 'Image de début, prise de 15.00 à 20.00 : glissez une image ici'],
    ['montage-photo is-end is-slot', '', '', 'Image de fin, prise de 15.00 à 20.00 : glissez une image ici'],
  ]);
  // The words of its card: what its « + » says of the same place.
  f.adder(0).onclick({ stopPropagation() {} });
  assert.deepEqual(f.choices().slice(0, 2).map(choice => choice[2]), [start, end]);
  f.pagePress({});
  // Carried, an image does not light a greyed place; dropped there, it is refused with why, nothing laid.
  const tile = n => f.get('montage-take').find(item => item.dataset.id === id(n)),
    carry = n => tile(n).ondragstart({ dataTransfer: { setData() {} } }),
    photosOf = () => f.ui.state().montage.plans.map(plan => [plan.photos?.start?.runId ?? null, plan.photos?.end?.runId ?? null]),
    before = photosOf();
  for (const [plan, side, why] of [[1061, 'start', start], [1062, 'end', noEnd], [1063, 'end', end]]) {
    carry(6);
    const target = pin(plan, side),
      over = { ...event(0), stopPropagation() {} };
    target.ondragover(over);
    assert.deepEqual([over.prevented, target.dataset.over], [true, undefined], `${plan} ${side}`);
    target.ondrop({ ...event(0), stopPropagation() {} });
    assert.deepEqual([f.notices.at(-1), photosOf()], [why, before], `${plan} ${side}`);
  }
  // On the track beside them (thirty seconds on 1000 pixels): the second half of the take to Wan 2.2 is its end,
  // refused.
  carry(6);
  f.photos().ondrop(event(267));
  assert.deepEqual([f.notices.at(-1), photosOf()], [noEnd, before]);
  // The first half of the take to LTX 2.5 is its start: laid.
  carry(6);
  f.photos().ondrop(event(534));
  assert.deepEqual(photosOf()[3], [id(6), null]);
  // A place its model takes is lit as before.
  carry(5);
  const lit = pin(1064, 'end'),
    over = { ...event(0), stopPropagation() {} };
  lit.ondragover(over);
  assert.deepEqual([over.prevented, lit.dataset.over], [true, 'true']);
  const { readFile } = await import('node:fs/promises');
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  assert.match(css, /\n#bobine-view \.montage-photo\[data-left='true'\] \{\n  opacity: 0\.45;\n\}/);
  assert.match(css, /\n#bobine-view \.montage-photos\[data-carrying='true'\] \.montage-photo\.is-slot\[data-left='true'\] \{\n  border-color: rgba\(238, 232, 222, 0\.3\);/);
  assert.match(css, /\n\.montage-photos\[data-carrying='true'\] \.montage-photo\[data-left='true'\]:not\(\.is-slot\) \{\n  outline: none;\n\}/);
  // A take without a model of its own: the model it has now, as its « + » says (LTX 2.5 not here, MiniMax H3 makes it
  // as it is). Dropped, the image went there, and its model became pi H3 without a word.
  const alone = { ...stored, id: id(1065), name: 'Seule', plans: [{ id: id(1066), at: 0, kind: 'video', todo: { prompt: 'Il attend.' }, from: 0, to: 5, frame: 'fit', volume: 1 }] },
    without = bobineModels({ ltx: false }),
    other = family => without.find(model => model.family === family),
    g = await setup({
      stored: [alone],
      extra: photos(),
      videoModels: () => without,
      modelFor: (verb, family) => other(family)?.[verb]?.id ?? null,
      longestFor: (verb, family) => other(family)?.[verb]?.longest ?? null,
      estimate: async () => ({ workflowName: 'MiniMax H3 Omni' }),
    }).open();
  await settle();
  assert.deepEqual(find(g.photos(), 'montage-photo').map(item => item.dataset.tip), [start, end]);
  // (Ten seconds on 1000 pixels: the first half of the take is its start.)
  g.get('montage-take').find(item => item.dataset.id === id(6)).ondragstart({ dataTransfer: { setData() {} } });
  g.photos().ondrop(event(50));
  assert.deepEqual([g.notices.at(-1), g.ui.state().montage.plans[0].photos ?? null], [start, null]);
});

// ------------------------------------------------------------------ (0.6.505) Petits défauts du 27/11
/** (0.6.505) The rules of moodix.css from `head` (its first line, as written) to the end of the rule of `last`. */
async function cssRules(head, last) {
  const { readFile } = await import('node:fs/promises');
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n'),
    at = css.indexOf(head),
    media = css.lastIndexOf('@media (max-height: 800px) {', at),
    // (How deep it is in the block of a low window: 1 when it is right in it.)
    depth = [...css.slice(media, at)].reduce((sum, char) => sum + (char === '{') - (char === '}'), 0);
  return { css, at, depth, rule: at < 0 ? '' : css.slice(at, css.indexOf('}', css.indexOf(last, at)) + 1) };
}

test(
  '(0.6.505, petits défauts, n° 2) made longer by its model, the note of a take is the bubble of its instants in a ' +
    'low window, in amber, its line kept for a screen reader; one made in parts keeps that of its parts',
  async () => {
    const image = n => ({ conversationId: C, runId: id(n), output: 0 }),
      two = 'Un vieux pêcheur en manteau de laine traverse les planches mouillées du ponton, la brume se lève.',
      todo = (n, at, to, more) => ({ id: id(n), at, kind: 'video', todo: more, from: 0, to, frame: 'fit', volume: 1 }),
      stored = {
        schemaVersion: 1,
        id: id(1090),
        name: 'Courte longue',
        format: '16:9',
        width: 1344,
        height: 768,
        fps: 24,
        sounds: [],
        plans: [
          { id: id(1091), at: 0, kind: 'video', source: image(1), from: 0, to: 5.04, frame: 'fit', volume: 1 },
          // (2 s with MiniMax H3, which makes 5,17 s at least, its text of two lines: « 05.04 → 07.04 ».)
          todo(1092, 5.04, 2, { prompt: two, model: 'minimax_h3' }),
          // (25 s: three parts of 8,33 s with LTX 2.5, whose suites take no subject.)
          todo(1093, 7.04, 25, { prompt: 'La barque s’éloigne.', subjects: [image(5), image(6)] }),
          // (5 s with LTX 2.5: nothing to say.)
          todo(1094, 32.04, 5, { prompt: 'Un regard.' }),
        ],
      },
      models = bobineModels(),
      byFamily = family => models.find(model => model.family === family),
      f = await setup({
        stored: [stored],
        extra: photos(),
        videoModels: () => models,
        modelFor: (verb, family) => byFamily(family)?.[verb]?.id ?? null,
        longestFor: (verb, family) => byFamily(family)?.[verb]?.longest ?? null,
        estimate: async () => ({ workflowName: 'LTX 2.5' }),
      }).open();
    await settle();
    const [short, parted, plain] = f.get('bobine-line'),
      when = card => find(card, 'bobine-line-when')[0],
      said = 'MiniMax H3 fait 5,2 s au moins : la prise fera 5,2 s. Pour 2 s : LTX 2.5.',
      subjects = 'LTX 2.5 : les sujets ne vont qu’à la première partie (8,3 s). Pour toutes les parties : MiniMax H3.';
    // Its instants carry the whole note in their bubble; its line, which only a low window hides, says it whole.
    assert.deepEqual([when(short).textContent, when(short).dataset.tip], ['05.04 → 07.04', said]);
    assert.deepEqual(
      find(short, 'bobine-line-reason').map(line => [line.className, find(line, 'bobine-line-whole')[0].textContent]),
      [['bobine-line-reason is-note is-when', said]],
    );
    // Made in parts: the bubble of its parts (0.6.475), none on its instants. With nothing to say: no bubble, no line.
    assert.deepEqual(
      [
        when(parted).dataset.tip,
        find(parted, 'bobine-line-parts')[0].dataset.tip,
        find(parted, 'bobine-line-reason').map(line => line.className),
      ],
      [undefined, subjects, ['bobine-line-reason is-note is-parts']],
    );
    assert.deepEqual([when(plain).dataset.tip, find(plain, 'bobine-line-reason').length], [undefined, 0]);
    // In the block of a low window: its line out of sight (1 px, clipped), its instants in amber.
    const { at, depth, rule } = await cssRules(
      '  #bobine-view .bobine-line-reason.is-note.is-when {',
      '#bobine-view .bobine-line-when[data-tip] {',
    );
    assert.deepEqual([at > 0, depth], [true, 1], 'in a low window');
    assert.match(
      rule,
      new RegExp(
        String.raw`\{\n {4}position: absolute;\n {4}width: 1px;\n {4}height: 1px;\n {4}margin: -1px;\n` +
          String.raw` {4}overflow: hidden;\n {4}clip: rect\(0, 0, 0, 0\);`,
      ),
    );
    assert.match(rule, /#bobine-view \.bobine-line-when\[data-tip\] \{\n {4}color: var\(--warning\);\n {2}\}$/);
  },
);

test(
  '(0.6.505, petits défauts, n° 2) in a low window, what is said above « Créer » is 8 px under what comes before ' +
    'it, as the rest of « À créer »',
  async () => {
    // At 1280 × 720 with a model to download, 10 px left the list 139,5 px for a card of 140,2 (border, 9 px of
    // padding, its head of 36,2, its field of one line, 38, its pieces of 30, 8 px between them): 1,7 px beyond it.
    const { css, at, depth, rule } = await cssRules(
        '  #bobine-view .bobine-create .bobine-missing {\n    margin-top: 8px;',
        '#bobine-view .bobine-create .bobine-missing {',
      ),
      anywhere = css.indexOf('#bobine-view .bobine-create .bobine-missing {\n  margin: 10px 0 0;\n}');
    assert.deepEqual([at > 0, depth, anywhere > 0 && anywhere < at], [true, 1, true], 'after the rule of any window');
    assert.equal(rule, '  #bobine-view .bobine-create .bobine-missing {\n    margin-top: 8px;\n  }');
  },
);

// ------------------------------------------------------------------ a film handed over by the Chat (0.6.510)
// (Maquette « du Chat à la Bobine » du 28/11 : une bobine neuve au nom de la conversation, la demande dans le champ,
// « n prises du Chat », la file pendant une création.)
const ASTRONAUT = 'Fais un film de 30 secondes en trois plans sur un astronaute.';
const THREE = {
  say: 'Trois plans de 10 s, avec des coupes franches.',
  fill: [],
  add: ['Plan large : la fusée.', 'Plan moyen : le hublot.', 'Gros plan : le visage.'].map(text => ({
    text,
    seconds: 10,
    link: 'cut',
    start: null,
    end: null,
  })),
};
const turns = async (count = 6) => {
  for (let turn = 0; turn < count; turn++) await settle();
};
const reel = (n, name, plans = []) => ({
  schemaVersion: 1,
  id: id(n),
  name,
  format: '16:9',
  width: 1344,
  height: 768,
  fps: 24,
  plans,
  sounds: [],
});

test('(0.6.510) a film of the Chat: a new bobine named after the conversation, its request asked, « 3 prises du Chat »', async () => {
  const video = (family, name, more = {}) => ({
      family,
      name,
      sound: true,
      create_video: { id: family, name, roles: {}, longest: 15, ...more },
      extend_video: null,
    }),
    // LTX 2.5 lacks its files here; MiniMax H3 alone is ready.
    models = [video('ltx25', 'LTX 2.5', { missing: { files: [] } }), video('minimax_h3', 'MiniMax H3')],
    backs = [],
    { f, asked, box, field, link, answer } = await asking({
      videoModels: () => models,
      stored: [reel(700, 'Un film d’astronaute')],
      openConversation: () => backs.push(1),
    });
  const before = f.ui.state().montage.id;
  // Nothing holds it: said so to its card.
  assert.deepEqual(f.ui.filmWait(), { kind: '', said: '' });
  // (0.6.553) With the words of Moodix AI in the Chat, for its summary over the field.
  const said = 'Un astronaute marche sur la Lune, puis regarde la Terre.\n\nJe le pose dans la Bobine.';
  const made = await f.ui.film({ request: '  ' + ASTRONAUT + '  ', name: 'Un film  d’astronaute', said });
  // Its name is taken in the project: « … 2 ». Kept at once, empty.
  assert.deepEqual([made.project, made.name, made.id === before], ['inbox', 'Un film d’astronaute 2', false]);
  assert.deepEqual([f.kept.get(made.id).name, f.kept.get(made.id).plans], ['Un film d’astronaute 2', []]);
  await turns();
  // Opened in place of the bobine shown, and asked as if it had been typed there.
  const now = f.ui.state();
  assert.deepEqual([now.montage.id, now.montage.name], [made.id, 'Un film d’astronaute 2']);
  assert.deepEqual([asked.length, asked[0].request, asked[0].plans], [1, ASTRONAUT, 0]);
  assert.deepEqual(
    [find(box(), 'bobine-ask-label')[0].textContent, find(box(), 'bobine-ask-asked')[0].textContent],
    ['Moodix AI arrange', ASTRONAUT],
  );
  assert.equal(f.ui.filmQueued(made.id), false);
  await answer(THREE);
  // Laid in takes to create, each with LTX 2.5 by name though MiniMax H3 alone is ready here (his answer of 28/11).
  assert.deepEqual(
    f.ui.state().montage.plans.map(plan => [plan.todo.prompt, plan.to - plan.from, plan.todo.model]),
    THREE.add.map(item => [item.text, 10, 'ltx25']),
  );
  // (0.6.553, the mock-up of 1/12, f1) Its summary over the field, in the place of « 3 prises du Chat »: « MOODIX AI »,
  // the first sentence of the Chat, « ‹ Chat » back to the conversation. Its three takes lit; « Créer » waits.
  assert.equal(find(box(), 'bobine-ask-facts').length, 0);
  const [summary] = find(box(), 'bobine-said');
  assert.deepEqual(
    [find(summary, 'studio-explain-who')[0].textContent, find(summary, 'bobine-said-words')[0].textContent],
    ['Moodix AI', 'Un astronaute marche sur la Lune, puis regarde la Terre.'],
  );
  find(summary, 'bobine-said-back')[0].onclick();
  assert.equal(backs.length, 1);
  const litTakes = () => f.get('montage-piece').filter(piece => piece.dataset.aiLit === 'take');
  assert.equal(litTakes().length, 3);
  assert.deepEqual([field().value, f.ui.state().laid.chat, f.ui.state().making], ['', true, null]);
  // One of them changed by the user (its text in « À créer »): its light goes, the others keep theirs.
  const first = f.ui.state().montage.plans[0].id,
    words = f.get('bobine-line-words').find(item => item.dataset.id === first);
  Object.assign(words, { value: 'Un autre texte.' }).oninput();
  await settle();
  assert.deepEqual([litTakes().length, litTakes().some(piece => piece.dataset.id === first)], [2, false]);
  // The next request typed in that bobine is the user's own: « prise ajoutée » again, « Détail » closed.
  Object.assign(field(), { value: 'Encore un plan.' }).oninput();
  field().onkeydown({ key: 'Enter', preventDefault() {} });
  await settle();
  await answer({ say: 'Un plan de plus.', fill: [], add: [THREE.add[0]] });
  const laid = f.ui.state().laid;
  assert.deepEqual([find(box(), 'bobine-ask-facts')[0].textContent, laid.chat, laid.open], ['1 prise ajoutée', false, false]);
});

test('(0.6.510) a film of the Chat while the Bobine creates a take: kept, then opened and asked when the series ends', async () => {
  let release;
  const todo = { id: id(711), at: 0, kind: 'video', todo: { prompt: 'Il marche.' }, from: 0, to: 4, frame: 'fit', volume: 1 },
    asked = [],
    f = await setup({
      stored: [reel(710, 'Raccords', [todo])],
      create: () => new Promise(resolve => (release = resolve)),
      arrange: wanted => new Promise(resolve => asked.push({ request: wanted.request, resolve })),
    }).open();
  void f.ui.createAll();
  await turns();
  assert.ok(f.ui.state().making, 'a take is being made');
  assert.deepEqual(f.ui.filmWait(), { kind: 'bobine', said: 'La Bobine crée « Raccords » : prise 1 sur 1.' });
  const made = await f.ui.film({ request: ASTRONAUT, name: 'Un film d’astronaute' });
  await turns();
  // Kept, in the menu of the fil; the bobine at work stays on the page, nothing is asked.
  assert.deepEqual([f.kept.has(made.id), f.ui.state().list.map(item => item.name)], [true, ['Un film d’astronaute', 'Raccords']]);
  assert.deepEqual([f.ui.state().montage.id, asked.length, f.ui.filmQueued(made.id)], [id(710), 0, true]);
  // Its series over (here, a take that could not begin): the new bobine comes, and its request is asked.
  release(null);
  await turns(12);
  assert.deepEqual(
    [f.ui.state().montage.id, asked.map(item => item.request), f.ui.filmQueued(made.id)],
    [made.id, [ASTRONAUT], false],
  );
});

test('(0.6.510) a work outside holds the request in the field of the new bobine; the model starting is said; a receipt opens its bobine again', async () => {
  let why = 'Génération en cours dans cette conversation : attendez sa fin.',
    status = null;
  const asked = [],
    f = await setup({
      busyWith: () => why,
      create: async () => null,
      arrange: (wanted, { onStatus }) =>
        new Promise(resolve => {
          status = onStatus;
          asked.push({ request: wanted.request, resolve });
        }),
    }).open(),
    box = () => f.get('bobine-ask')[0],
    field = () => find(box(), 'bobine-ask-words')[0],
    label = () => find(box(), 'bobine-ask-label')[0].textContent;
  assert.deepEqual(f.ui.filmWait(), { kind: 'outside', said: 'Une création est en cours.' });
  const made = await f.ui.film({ request: ASTRONAUT, name: '' });
  await turns();
  // Without a name: « Film ». Its bobine is open, its words wait in the field; asked once the work is over.
  assert.deepEqual([made.name, f.ui.state().montage.id, field().value], ['Film', made.id, ASTRONAUT]);
  assert.deepEqual([asked.length, f.ui.filmQueued(made.id)], [0, true]);
  // (Moodix answering is no creation: the card of a film says nothing of it.)
  why = 'Moodix répond dans cette conversation : attendez la fin de sa réponse.';
  assert.deepEqual(f.ui.filmWait(), { kind: '', said: '' });
  why = '';
  f.ui.busyChanged();
  await turns();
  assert.deepEqual([asked.length, asked[0].request, label()], [1, ASTRONAUT, 'Moodix AI arrange']);
  // The chat model had left the card: « Chargement du modèle » while it starts, then « Moodix AI arrange ».
  status('loading');
  assert.equal(label(), 'Chargement du modèle');
  status('ready');
  assert.equal(label(), 'Moodix AI arrange');
  // Stopped: nothing laid. Its receipt opens the bobine again with its request, left in the field for the user.
  find(box(), 'bobine-halt')[0].onclick();
  Object.assign(field(), { value: '' }).oninput();
  f.pick('new');
  await turns();
  assert.notEqual(f.ui.state().montage.id, made.id);
  f.ui.filmAgain({ id: made.id, request: ASTRONAUT });
  await turns();
  assert.deepEqual([f.ui.state().montage.id, field().value], [made.id, ASTRONAUT]);
  assert.deepEqual([asked.length, f.ui.filmQueued(made.id)], [1, false]);
});

test('(0.6.511) « Détail » of a film of the Chat names the button as it is: plans made in parts count as the button counts them', async () => {
  // Its model makes 6 s at once: each plan of 10 s is made in two parts (his real trial of 28/11: « Créer 5 prises »
  // on the button for three plans, « Créer 3 prises » in the sentence).
  const { f, box, answer } = await asking({ longestFor: () => 6 });
  const made = await f.ui.film({ request: ASTRONAUT, name: 'Astronaute' });
  await turns();
  assert.equal(f.ui.state().montage.id, made.id);
  await answer(THREE);
  assert.equal(f.go(), 'Créer 6 prises');
  // (0.6.553, the mock-up of 1/12, f1) No sentence over it any more: the summary of the film, here what the Bobine's
  // Moodix AI said as it laid it (no words of the Chat), and the button as it is.
  assert.equal(find(box(), 'bobine-ask-say').length, 0);
  assert.equal(find(box(), 'bobine-said-words')[0].textContent, THREE.say);
});

test('(0.6.516) the styles of the timeline: square corners on what is laid there; lower', async () => {
  // « Ça ferait beaucoup plus pro si les bords des prises c'était pas arrondi, mais bien carré » (30/11).
  const { readFile } = await import('node:fs/promises');
  const css = (await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const rule = selector => {
    const at = css.lastIndexOf(selector + ' {');
    assert.notEqual(at, -1, selector);
    return css.slice(at, css.indexOf('}', at));
  };
  for (const selector of [
    '#bobine-view .montage-piece',
    '#bobine-view .montage-piece.is-sound,\n#bobine-view .montage-track:not([data-track=\'plans\']) .bobine-drop',
    "#bobine-view .montage-piece.is-sound[aria-pressed='true']::after",
    '#bobine-view .montage-piece.is-sound > :is(.montage-piece-name, .montage-piece-length)',
    "#bobine-view .montage-track[data-track='plans'] :is(.bobine-ghost, .bobine-drop)",
    "#bobine-view .montage-track[data-track='plans'] .bobine-edge-hint",
    '#bobine-view .montage-photo,\n#bobine-view .montage-photo:is(.is-start, .is-end)',
    '#bobine-view .montage-piece-subject',
    '.bobine-ghost-length',
  ])
    assert.match(rule(selector), /border-radius: 0;/, selector);
  // What they hold follows them (inherit), the bar of a take being made too; the panels and the bar keep their corners.
  assert.match(rule('#bobine-view .montage-piece:not(.is-sound, .is-todo)::after'), /border-radius: inherit;/);
  assert.match(rule('#bobine-view .montage-piece.is-making > .montage-piece-bar'), /border-radius: 0;/);
  assert.match(rule('#bobine-view .studio-block'), /border-radius: 12px;/);
  assert.match(rule('#bobine-view .montage-pop'), /border-radius: 12px;/);
  // One row of sounds: the timeline 44 px lower (38 in a low window); two, as high as it was.
  assert.match(css, /\n#bobine-view \.bobine-desk\[data-audio='1'\] \{\n  --line-h: 216px;/);
  const low = /@media \(max-height: 800px\) \{\n  #bobine-view \.bobine-desk\[data-audio='1'\] \{\n    --line-h: 202px;/;
  assert.match(css, low);
  assert.match(css, /#bobine-view \.bobine-desk \{\n[^}]*--line-h: 260px;/);
});

// (0.6.519, maquette « format et résolution » of 30/11, variant A) The resolution of the bobine beside its format:
// its own list, kept across a format, fixed once a video is laid.
test('(0.6.519) the resolution of the bobine', async () => {
  const f = await setup().open(),
    list = name => f.get(name)[0],
    pick = (name, value) => Object.assign(list(name), { value }).onchange(),
    size = () => [f.ui.state().montage.format, f.ui.state().montage.width, f.ui.state().montage.height],
    lines = () =>
      list('montage-resolution').children.map(option => [option.value, option.dataset.note, option.disabled]);
  // A new bobine: 16:9 · 720p; 1080p chosen, then a format: 1080p still, in its size there.
  pick('montage-resolution', '1080p');
  assert.deepEqual(size(), ['16:9', 1920, 1088]);
  pick('montage-format', '9:16');
  assert.deepEqual(size(), ['9:16', 1088, 1920]);
  // 21:9 has no 1080p a bobine may have: its nearest by points, 720p; the two it has not greyed with why.
  pick('montage-format', '21:9');
  assert.deepEqual(size(), ['21:9', 1792, 768]);
  assert.deepEqual(lines(), [
    ['480p', '', true],
    ['720p', '1792 × 768', false],
    ['1080p', '', true],
  ]);
  assert.equal(list('montage-resolution').children[0].title, 'Pas de 480p en 21:9 dans une bobine.');
  // A line greyed changes nothing.
  pick('montage-resolution', '1080p');
  assert.deepEqual(size(), ['21:9', 1792, 768]);
  // Each line of the formats says the size the bobine would take there, its resolution kept.
  const notes = Object.fromEntries(list('montage-format').children.map(option => [option.value, option.dataset.note]));
  assert.deepEqual([notes['16:9'], notes['1:1'], notes['21:9']], ['1344 × 768', '768 × 768', '1792 × 768']);
  // An image laid leaves the size free; a video fixes it: both lists greyed, why in their bubble, still open.
  pick('montage-format', '16:9');
  f.get('montage-take')[2].ondblclick();
  pick('montage-format', '1:1');
  assert.deepEqual(size(), ['1:1', 768, 768]);
  assert.equal(list('montage-format').className.includes('is-held'), false);
  f.get('montage-take')[0].ondblclick();
  const held = 'Taille fixée : la bobine a déjà des vidéos, en 1:1 · 720p · 768 × 768. Retirez-les pour la changer.';
  for (const name of ['montage-format', 'montage-resolution']) {
    const { className, title, disabled } = list(name);
    assert.deepEqual([className.includes('is-held'), title, disabled], [true, held, false]);
  }
  pick('montage-format', '16:9');
  pick('montage-resolution', '1080p');
  assert.deepEqual(size(), ['1:1', 768, 768]);
  // The video taken away, the size is free again.
  f.plans()[1].onkeydown({ key: 'Delete' });
  assert.equal(list('montage-format').className.includes('is-held'), false);
  pick('montage-resolution', '480p');
  assert.deepEqual(size(), ['1:1', 512, 512]);
});

// Not one whose size was chosen by hand.
test('(0.6.519) an empty bobine nobody sized takes the format and the size of its first video', async () => {
  const upright = take(20, 'video', {
      parameters: { frames: 48, fps: 24 },
      outputs: [{ take: 20, originalUrl: '/media/20', thumbUrl: '/thumb/20', width: 288, height: 512 }],
    }),
    f = await setup({ extra: [upright] }).open(),
    numbered = (item, n) => find(item, 'montage-take-number')[0]?.textContent === 'Prise ' + n,
    tileOf = n => f.get('montage-take').find(item => numbered(item, n)),
    tile = () => tileOf(20),
    size = () => [f.ui.state().montage.format, f.ui.state().montage.width, f.ui.state().montage.height];
  // An image first: nothing taken from it. Then the video, on a bobine that has an image: nothing either.
  tileOf(3).ondblclick();
  tile().ondblclick();
  assert.deepEqual(size(), ['16:9', 1344, 768]);
  f.pageKey('z', { ctrlKey: true });
  f.pageKey('z', { ctrlKey: true });
  assert.equal(f.ui.state().montage.plans.length, 0);
  // On the empty bobine: a portrait film, at the size of the video; Ctrl + Z, both back.
  tile().ondblclick();
  assert.deepEqual(size(), ['9:16', 288, 512]);
  f.pageKey('z', { ctrlKey: true });
  assert.deepEqual([...size(), f.ui.state().montage.plans.length], ['16:9', 1344, 768, 0]);
  // Its size chosen by hand (the same 720p): kept, the video goes into it.
  Object.assign(f.get('montage-resolution')[0], { value: '720p' }).onchange();
  tile().ondblclick();
  assert.deepEqual(size(), ['16:9', 1344, 768]);
});

// (0.6.519) The size a bobine starts from, as before the two lists: 16:9, 1344 × 768 (720p), a new one too.
test('(0.6.519) a new bobine starts at 16:9, 1344 × 768, whatever the one before was given', async () => {
  const f = await setup().open(),
    size = () => [f.ui.state().montage.format, f.ui.state().montage.width, f.ui.state().montage.height],
    chosen = name => f.get(name)[0].children.find(option => option.selected)?.value;
  assert.deepEqual([...size(), chosen('montage-resolution')], ['16:9', 1344, 768, '720p']);
  // Another format and resolution chosen by hand, then « + Nouvelle bobine »: none of them taken into it.
  Object.assign(f.get('montage-format')[0], { value: '9:16' }).onchange();
  Object.assign(f.get('montage-resolution')[0], { value: '1080p' }).onchange();
  assert.deepEqual(size(), ['9:16', 1088, 1920]);
  f.get('montage-take')[0].ondblclick();
  await f.later();
  f.pick('new');
  await settle();
  const plans = f.ui.state().montage.plans.length;
  assert.deepEqual([...size(), plans, chosen('montage-resolution')], ['16:9', 1344, 768, 0, '720p']);
});

test('(0.6.519) a take to create whose model does not make the size of the bobine says it on its card', async () => {
  const side = { min: 256, max: 1280, multipleOf: 16 },
    wan = { name: 'Wan 2.2', limits: { width: side, height: side } },
    bobine = size => ({
      schemaVersion: 1, id: id(990), name: 'Le phare', format: '16:9', ...size, fps: 24, sounds: [],
      plans: [{ id: id(991), at: 0, kind: 'video', todo: { prompt: 'Le phare.' }, from: 0, to: 5, frame: 'fit' }],
    }),
    after = 'La prise sera faite à une taille qu’il fait, puis mise à la taille de la bobine.';
  WORKFLOWS.of = (verb, asked) => (verb === 'create_video' && asked === 'wan' ? wan : null);
  try {
    const big = await setup({ stored: [bobine({ width: 1920, height: 1088 })], modelFor: () => 'wan' }).open();
    assert.deepEqual(big.said('bobine-line-whole'), ['Wan 2.2 fait au plus 1280 px de côté. ' + after]);
    assert.deepEqual(big.said('bobine-line-brief'), ['Wan 2.2 fait au plus 1280 px de côté.']);
    // At a size it makes, nothing is said; nor with a model whose sizes are not known.
    const fits = await setup({ stored: [bobine({ width: 1024, height: 576 })], modelFor: () => 'wan' }).open();
    assert.deepEqual(fits.said('bobine-line-whole'), []);
    const other = await setup({ stored: [bobine({ width: 1920, height: 1088 })], modelFor: () => 'ltx' }).open();
    assert.deepEqual(other.said('bobine-line-whole'), []);
  } finally {
    WORKFLOWS.of = null;
  }
});

test('(0.6.528) an object in 3D among « Prises »: its picture and « 3D », greyed with its reason', async () => {
  const object = take(9, 'object', {
      workflowName: 'TRELLIS',
      outputs: [{ take: 9, originalUrl: '/media/9.glb', pictureUrl: '/picture/9', thumbUrl: '/picture/9' }],
    }),
    f = await setup({ extra: [object] }).open(),
    tile = f.get('montage-take').find(item => item.dataset.kind === 'object');
  assert.ok(tile, 'there, not hidden');
  assert.deepEqual(
    [tile.title, tile.attributes['aria-disabled'], tile.draggable],
    ['Prise 9 : Un objet 3D ne va pas sur la bobine.', 'true', false],
  );
  // Its picture, never its GLB; « 3D » where an image has its sign and a clip its length.
  const [picture] = find(tile, 'montage-take-picture');
  assert.deepEqual(
    picture.children.map(item => item.src),
    ['/picture/9'],
  );
  assert.deepEqual(
    find(tile, 'montage-take-length').map(item => item.textContent),
    ['3D'],
  );
  // A double click, Entrée, a drag: nothing laid; Entrée opens it as a click does.
  tile.ondblclick();
  tile.onkeydown({ key: 'Enter', preventDefault() {} });
  let prevented = false;
  tile.ondragstart({ preventDefault: () => (prevented = true) });
  const { plans, sounds } = f.ui.state().montage;
  assert.deepEqual([f.plans().length, plans.length, sounds.length, prevented], [0, 0, 0, true]);
  assert.deepEqual(
    f.calls.filter(call => call.route === 'open').map(call => call.body),
    [object.id],
  );
});
