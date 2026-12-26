import test from 'node:test';
import assert from 'node:assert/strict';
import { mono, setupMontage } from '../public/montage.mjs';
import { ranger } from '../public/bobine/bande.mjs';
import { KINDS } from '../public/prises/rangees.mjs';
import { vues } from '../public/fenetre/vues.mjs';
import { FORMATS } from '../public/formats.mjs';
import { poserLesPoints } from '../public/studio/format.mjs';

// (0.6.148) La Bobine (ex-Montage, the fourth mode of the Studio from 0.6.137 to 0.6.146): a page of its
// own, three fixed columns (« Prises », the preview, « À créer ») over a timeline of four tracks, a small
// bar above what is chosen, the fil at the top (maquette « La Bobine », captures 70 à 92). (0.6.600) Under the
// Studio, one page: « Prises » at its right, the screen in the middle, the bobine under them; no « À créer », a take
// to create set in the panel of creation of the Studio (element, editElement, createElement).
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
  prepend(...items) {
    const after = this.children;
    this.children = [];
    this.append(...items);
    this.children.push(...after);
  }
  replaceChild(next, old) {
    const at = this.children.indexOf(old);
    assert.notEqual(at, -1, 'only a child is replaced');
    this.children[at] = next;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
    // Une icône se dit par son dessin (« k-video »), comme les anciennes par leur classe.
    if (this.tagName.toLowerCase() === 'use' && name === 'href') this.className = String(value).slice(1);
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
  // Un menu posé à côté de son bouton (composants/panneau.mjs).
  after(...items) {
    const at = this.parent.children.indexOf(this) + 1;
    this.parent.children.splice(at, 0, ...items);
    for (const item of items) item.parent = this.parent;
  }
  matches() {
    return false;
  }
  addEventListener() {}
  removeEventListener() {}
  querySelector() {
    return null;
  }
  showPopover() {}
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
      // (0.6.841) As the tile of a take sets its looks (take-tile.mjs).
      toggle: (name, on = !names().includes(name)) =>
        void (this.className = (on ? [...new Set([...names(), name])] : names().filter(one => one !== name)).join(' ')),
    };
  }
}
// The document of the page: what has the keys. How wide a lane of the timeline is, in pixels.
const shown = { activeElement: null };
// Les composants de la nouvelle page font leurs éléments eux-mêmes (composants/noeud.mjs).
globalThis.document = Object.assign(shown, { createElement: tag => new Fake(tag), createElementNS: (_space, tag) => new Fake(tag), addEventListener() {} });
let WIDTH = 1000;
/** Une création qui se fait, telle que l'essai la voit : sa couche dans son cadre, et ce qu'on lui a dit (`vu`). */
const enCoursVu = node => ({ depart = '', petit = false } = {}) => {
  const couche = Object.assign(node('div', 'studio-en-cours'), { vu: { depart, petit } });
  return {
    poser: cadre => cadre.children.includes(couche) || cadre.append(couche),
    dire: dit => void Object.assign(couche.vu, dit),
    arreter: () => couche.remove(),
  };
};
/** Where a time is on a timeline of `whole` seconds, as the page says it (`percent` of montage.mjs). */
const pc = (seconds, whole) => (100 * seconds) / whole + '%';
const under = root => [root, ...root.children.flatMap(child => under(child))];
const find = (root, name) => under(root).filter(item => String(item.className).split(' ').includes(name));
// Le dessin d'une icône : « k-video ».
const signe = item => (String(item.tagName).toLowerCase() === 'svg' && item.children[0]?.className) || item.className;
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

function setup({ film = null, changed = false, removeAll = null, deleteHeld = null, stored = [], fail = {}, extra = [], busyWith = null, followed = null, create = null, estimate = null, write = null, thumbnail = () => {}, width = 1000, modelFor = null, longestFor = null, videoModels = null, enrich = null, downloads = null, arrange = null, dragImage = null, win = null, canvas = false, base = true, light = null, paint = null, takeFilm = null, relist = null, dictation = null, imports = null, importedSounds = [], elsewhere = [] } = {}) {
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
    if (fail[route]) throw fail[route] instanceof Error ? fail[route] : new Error(fail[route]);
    // (0.6.517) A file of the computer dropped on the track « Audio », as the server answers it
    // (lib/montage-sounds.mjs); the sounds of the project brought so, as it lists them.
    if (route === 'montages/import-sound')
      return { json: async () => (imports ? imports(body) : dropped(700, body.name, 24.5)) };
    // Les prises d'autres projets que la bobine montre, et toutes celles des Archives (`elsewhere`, avec leur projet).
    if (route === 'montages/prises')
      return { json: async () => ({ runs: [...runs.map(run => ({ ...run, projectId: 'inbox' })), ...elsewhere].filter(run => body.sources.some(source => source.runId === run.id && source.conversationId === run.conversationId)) }) };
    if (route === 'library?images=0') return { json: async () => ({ runs: [...runs.map(run => ({ ...run, projectId: 'inbox' })), ...elsewhere] }) };
    if (route === 'montage-sounds') return { json: async () => ({ sounds: importedSounds }) };
    // (0.6.155) The downloads of the server (lib/model-downloads.mjs), as the test says them.
    if (downloads && /^downloads(\/|$)/.test(route)) {
      const answer = downloads(route, body);
      return { json: async () => answer };
    }
    if (route === 'montages') {
      // (0.6.352) One whose file cannot be read is listed as such, as the server says it.
      const said = ({ id, name, unreadable, pictures }) => ({
        ...(pictures && { pictures }),
        id,
        name,
        updatedAt: '2026-11-20T03:00:00.000Z',
        ...(unreadable && { unreadable }),
      });
      return { json: async () => ({ montages: [...kept.values()].map(said) }) };
    }
    if (route === 'montages/save') {
      if (changed && kept.has(body.montage.id) && body.revision !== kept.get(body.montage.id).updatedAt)
        throw Object.assign(new Error('Cette bobine a changé depuis.'), { code: 'bobine-changee-depuis' });
      // (Sa révision avance à chaque écriture, comme celle du serveur, quand l'essai la regarde.)
      const last = changed && kept.get(body.montage.id)?.updatedAt,
        saved = { ...body.montage, createdAt: '2026-11-20T03:00:00.000Z', updatedAt: last ? new Date(Date.parse(last) + 1000).toISOString() : '2026-11-20T03:00:01.000Z' };
      kept.set(saved.id, saved);
      return { json: async () => saved };
    }
    // (0.6.604, l'atelier, étape 4) The files of a bobine made again by the server after each change kept, in the
    // background (lib/reel-export.mjs): asked, never waited for.
    if (route === 'montages/autoexport') return { json: async () => ({ state: 'waiting' }) };
    // (0.6.841) A mark of a take kept by the server (POST /api/gallery/mark), as for the Archives.
    if (route === 'gallery/mark') return { json: async () => ({}) };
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
    throw Object.assign(new Error('Cette bobine n’existe plus.'), { code: 'bobine-n-existe-plus' });
  };
  const notices = [],
    heard = new Map(),
    // (0.6.600) The takes to create the panel of creation of the Studio was told of, in turn (null once it is gone).
    told = [],
    // (0.6.169) `win`: what a page has besides (its images of the screen, what the Flux draws with).
    page = { document: shown, addEventListener: (type, listener) => heard.set(type, listener), removeEventListener: type => heard.delete(type), ...win };
  shown.activeElement = null;
  const ui = setupMontage({
    page,
    ...(film ? { film } : {}),
    enCours: enCoursVu((tag, className) => new Fake(tag, className)),
    onElement: element => told.push(element),
    // (0.6.909) The empty places of an image clicked on the track, in turn.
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
    // (0.6.928) The Studio's deletion of the takes chosen, and why it cannot be done now.
    ...(removeAll ? { removeAll } : {}),
    ...(deleteHeld ? { deleteHeld } : {}),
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
    // (0.6.750) The Distribution of the project (public/distribution.mjs), as a test gives it: its members, its panel.
    ...(arguments[0]?.castPanel ? { castPanel: arguments[0].castPanel, cast: arguments[0].cast, castMenu: arguments[0].castMenu } : {}),
    // (0.6.820) What the Studio gives for its screen: told when the time of the bobine is aimed at, asked to read the
    // take its screen shows.
    ...(arguments[0]?.aimed ? { aimed: arguments[0].aimed } : {}),
    ...(arguments[0]?.playsTake ? { playsTake: arguments[0].playsTake } : {}),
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
    oublier: text => notices.push('(retiré) ' + text),
    project: () => project,
    projects: () => [{ id: 'inbox', name: 'Conversations' }, { id: 'p2', name: 'Le renard' }],
    titleOf: () => 'Conversation',
    runs: () => (project === 'inbox' ? runs : elsewhere.filter(run => run.projectId === project)),
    refresh: async () => void refreshed++,
    ensureConversation: arguments[0]?.ensureConversation ?? (async () => C),
    showTake: record => calls.push({ route: 'open', body: record.id }),
    // (0.6.841) A take opened in the window of a take (a click on its tile of the Prises).
    openTake: record => calls.push({ route: 'window', body: record.id }),
    openArchives: project => calls.push({ route: 'archives', body: project }),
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
    // La piste des images : là tant qu'une image est à la main.
    photos: () => find(f.root, 'montage-photos')[0] ?? (f.carryImage(), find(f.root, 'montage-photos')[0]),
    carryImage: () => f.get('montage-take').find(tile => tile.dataset.media === 'image').ondragstart({ dataTransfer: { setData() {} } }),
    // Les sortes de prises, dans leur menu ; une sorte choisie par son mot.
    kinds: () => {
      f.get('prises-sorte')[0].onclick();
      return f.get('menu-lignes').at(-1).children;
    },
    kind: word => f.kinds().find(line => line.children[0].textContent === word).onclick(),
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
    // (0.6.939) What the page shows of the bobine: its desk, and the menu of its band when it is open.
    get: name => [...find(f.root, name), ...(f.menu() ? find(f.menu(), name) : [])],
    said: name => f.get(name).map(item => item.textContent),
    /** (0.6.939) The menu of the bobines, open from the band at the left of the bobine, or null. */
    menu: () => created.filter(item => item.className === 'neuf panneau bobine-menu' && !item.removed).at(-1) ?? null,
    /** Its lines, the menu opened for them: [name, id, open, its tools]. */
    bobines: () => {
      if (!f.menu()) f.get('bobine-titre')[0].onclick();
      return find(f.menu(), 'bobine-menu-row').map(row => [
        find(row, 'bobine-menu-name')[0]?.textContent,
        row.dataset.id,
        row.className.includes('is-open'),
        find(row, 'bobine-menu-tool').map(tool => tool.attributes['aria-label']),
      ]);
    },
    /** The menu closed by its band, as a second press does. */
    closeMenu: () => void (f.menu() && f.get('bobine-titre')[0].onclick()),
    plans: () => find(f.root, 'montage-piece').filter(piece => !piece.className.includes('is-sound')),
    // What each take of the timeline says: its name (or its state), its length.
    names: () => f.plans().map(piece => piece.children[0].textContent),
    lengths: () => f.plans().map(piece => find(piece, 'montage-piece-length')[0].textContent),
    slider: label => find(f.root, 'montage-range').find(input => input.attributes['aria-label'] === label),
    // A button by its words, or by the words of its icon (« Remplir » for « Remplir : plein cadre… »).
    button: label =>
      [...under(f.root), ...(f.menu() ? under(f.menu()) : [])].find(item => {
        const tip = item.attributes?.['aria-label'] ?? '';
        return item.tagName === 'BUTTON' && (tip === label || tip.startsWith(label + ' :') || item.textContent === label);
      }),
    // The small bar of what is chosen: the words of its controls.
    pop: () => f.get('montage-pop')[0],
    popLabels: () => under(f.pop()).slice(1).map(item => item.attributes['aria-label']).filter(Boolean),
    // (0.6.600) No « À créer » any more (its cards, their pieces, « Créer n prises »): a take to create is set in the
    // panel of creation of the Studio, at the left of the page, through what the Bobine gives it. The takes to create
    // of
    // the bobine, in its order; what the panel is told of the `at`-th one; its text written there; « Créer » pressed
    // there for it alone (its parts in a row), or for every take to create (`{ all: true }`).
    todos: () => f.ui.state().montage.plans.filter(plan => plan.todo),
    element: (at = 0) => f.ui.element(f.todos()[at]?.id),
    write: (at, words) => f.ui.editElement(f.todos()[at].id, { prompt: words }),
    make: (at = 0, options = {}) => f.ui.createElement(f.todos()[at].id, options),
    // Each take to create as the panel says it: [where it goes (« ↳ Suite de la 50 »), its state, why it failed].
    states: () => f.todos().map(plan => (said => [said.words, said.state, said.failed])(f.ui.element(plan.id))),
    // The model each take to create is made with, on its take of the timeline.
    models: () => f.said('montage-piece-model'),
    // The takes to create the panel was told of (onElement), in turn.
    told,
    /**
     * (0.6.939) The menu of the bobines (its band opens it): a bobine pressed by its id, « Nouvelle bobine » (`new`), or
     * the pencil (`rename`) or the bin (`remove`) of the one open, or of the one `of`.
     */
    pick: (value, of = null) => {
      if (!f.menu()) f.get('bobine-titre')[0].onclick();
      const menu = f.menu(),
        rows = find(menu, 'bobine-menu-row');
      if (value === 'new') return find(menu, 'bobine-menu-new')[0].onclick();
      if (value === 'rename' || value === 'remove') {
        const row = of ? rows.find(item => item.dataset.id === of) : rows[0],
          tools = find(row, 'bobine-menu-tool');
        return tools.find(tool => tool.attributes['aria-label'] === (value === 'rename' ? 'Renommer' : 'Supprimer')).onclick();
      }
      return find(rows.find(item => item.dataset.id === value), 'bobine-menu-pick')[0].onclick();
    },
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
  // (0.6.939) No fil any more: its name is on its band, at the left of its timeline.
  assert.deepEqual([f.root.className, f.root.children[0].className, f.get('bobine-titre').length], ['studio-desk bobine-desk', 'studio-block is-settings montage-takes neuf prises-studio', 1]);
  // (0.6.600) No « À créer » any more: a take to create is set in the panel of creation of the Studio, at the left of
  // the page; the Prises at the right, the screen in the middle, the bobine under them.
  assert.deepEqual(f.root.children.map(part => part.className), [
    'studio-block is-settings montage-takes neuf prises-studio',
    'studio-block is-preview montage-screen neuf scene',
    'studio-block is-output montage-timeline neuf bobine',
  ]);
  assert.deepEqual(f.said('library-number-text'), ['1', '2', '3', '4']);
  // (0.6.458, Bobine Pro, B01) An image says what it is by its sign, not by « Image » on black. (0.6.600) Every take by
  // the icon of its kind, without its length; its kind said to a screen reader. (0.6.841) The tile of the Archives:
  // (0.6.923) the full pictogram of a clip before its number, nothing for an image, the wave of a sound.
  assert.deepEqual(
    f.get('montage-take').map(tile => [
      tile.dataset.media,
      find(tile, 'library-kind').flatMap(kind => kind.children.map(signe)),
      find(tile, 'library-sound').length,
    ]),
    [
      ['video', ['k-play', 'k-play'], 0],
      ['video', ['k-play', 'k-play'], 0],
      ['image', ['k-cree', 'k-cree'], 0],
      ['audio', ['k-son', 'k-son'], 1],
    ],
  );
  assert.deepEqual(f.get('montage-take').map(tile => find(tile, 'library-pick')[0].attributes['aria-label']), [
    'Prise 1, vidéo',
    'Prise 2, vidéo',
    'Prise 3, image',
    'Prise 4, son',
  ]);
  // (0.6.198) The track of the images says « Images », as the Bobine says « image de début » (« Photos » before).
  // (0.6.516) One track « Audio » (« Piste audio 1 » and « 2 » before): the desk says one row, the timeline is lower.
  // (0.6.600) « Vidéo » for the takes (« Prises » before), the column at the right of the page being « Prises ».
  assert.deepEqual([f.get('montage-track-name').map(name => name.title), f.root.dataset.audio], [['Le film', 'Audio'], '1']);
  // (22/12/2026, maquette) Une icône par piste, son nom dans sa bulle ; celle des images n'est là que tant qu'une image
  // est à la main.
  // The preview of an empty bobine. (0.6.874, his word of 12/12) The empty screen of the Studio: the format and the size
  // of the film in the middle; (0.6.893) no Éclipse any more.
  const [blank] = f.get('montage-blank');
  assert.deepEqual(
    [blank.hidden, blank.children.map(child => child.className), blank.textContent, f.get('montage-frame')[0].dataset.empty],
    [false, ['montage-blank-word'], 'À créer', 'true'],
  );
  // The format under the preview, said with its size. (0.6.463) Its size apart, that a narrow row leaves out.
  // (0.6.519) Its face the format alone, its size in its line; the resolution in a list of its own beside it.
  const [format] = f.get('montage-format'),
    [resolution] = f.get('montage-resolution');
  const chosen = format.children.find(option => option.selected);
  assert.deepEqual({ ...chosen.dataset }, { face: '16:9', note: '1344 × 768' });
  assert.deepEqual(
    resolution.children.map(option => [option.value, option.dataset.note, Boolean(option.selected)]),
    // (0.6.865) Every size of its format, its pixels on its face, the usual name in its note.
    [
      ['512x288', '', false],
      ['768x448', '480p', false],
      ['1024x576', '576p', false],
      ['1344x768', '720p', true],
      ['1600x896', '', false],
      ['1920x1088', '1080p', false],
    ],
  );
  assert.deepEqual(
    resolution.children.map(option => option.dataset.face),
    ['512 × 288', '768 × 448', '1024 × 576', '1344 × 768', '1600 × 896', '1920 × 1088'],
  );
  // The fil: the bobine, what it can do (no « Supprimer » for one not kept), « Exporter ».
  // (0.6.604, l'atelier, étape 4) No « Exporter » nor « Enregistrer » any more: the bobine is put in the Archives as it
  // is kept, its files made again by the server.
  // (0.6.939, maquette « la barre du haut ») Its name on its band, its menu there: the bobines of the project, the one
  // open first, each with its pencil and its bin, « Nouvelle bobine » at its foot; Annuler and Rétablir in its corner.
  assert.deepEqual([f.said('bobine-nom'), f.get('bobine-undo').length], [['Sans titre'], 2]);
  {
    const g = await setup().open();
    g.get('montage-take')[0].ondblclick();
    assert.deepEqual(g.bobines(), [['Sans titre', g.ui.state().montage.id, true, ['Renommer', 'Supprimer']]]);
    assert.deepEqual(g.said('bobine-menu-new'), ['Nouvelle bobine']);
  }
  assert.deepEqual([f.get('montage-export').length, f.get('bobine-save').length], [0, 0]);
  assert.equal(f.get('montage-play')[0].disabled, true);
  // « À créer », always there: nothing in it, its button says « Créer » and waits. (0.6.600) Nothing to create, and no
  // « À créer » on the page: « Créer » is the Studio's.
  assert.deepEqual([f.get('bobine-create').length, f.get('bobine-line').length, f.ui.toCreate()], [0, 0, 0]);
  assert.deepEqual(f.calls.map(call => call.route), ['montages']);
  // A kind alone: the others leave the grid, the count stays that of the project. (0.6.600) The kinds folded under
  // « Tout ⌄ », which unfolds them.
  const [sort] = f.get('prises-sorte');
  assert.deepEqual([sort.textContent, sort.attributes['aria-expanded']], ['Tout', 'false']);
  assert.deepEqual(f.kinds().map(line => line.textContent), ['Tout', 'Images', 'Vidéos', 'Sons', '3D']);
  assert.equal(sort.attributes['aria-expanded'], 'true');
  f.kind('Sons');
  // (0.6.897) No title nor number in its head any more: its tools alone.
  assert.deepEqual([f.said('library-number-text'), f.get('prises-tete')[0].children.map(part => part.className)], [['4'], ['neuf menu-choix prises-sorte', 'bouton-icone montage-projets', 'montage-search', 'bouton-icone montage-archives']]);
  // (0.6.194) « Images » second, as in the Archives.
  f.kind('Images');
  assert.deepEqual(f.said('library-number-text'), ['3']);
});

test('takes laid by a double click or Enter go on their tracks, kept a moment later, once (0.6.137, 0.6.148)', async () => {
  const f = await setup().open();
  f.get('montage-take')[0].ondblclick();
  // (0.6.600) Entrée alone shows the take on the screen, as its click: Maj+Entrée lays it.
  f.get('montage-take')[2].onkeydown({ key: 'Enter' });
  assert.deepEqual(f.names(), ['Prise 1']);
  f.get('montage-take')[2].onkeydown({ key: 'Enter', shiftKey: true });
  f.get('montage-take')[3].ondblclick();
  f.get('montage-take')[1].onkeydown({ key: 'Tab' });
  assert.deepEqual([f.names(), f.lengths()], [['Prise 1', 'Prise 3'], ['05.00 s', '03.00 s']]);
  // The music on « Audio » (0.6.516; « Piste audio 1 » before), at 60 % (its small bar says it). (0.6.459, Bobine Pro,
  // B01) « PRISE 4 », its wave, its length; its text in its title.
  const sounds = soundPieces(f);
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
  // Une bobine n'est à aucun projet : rien n'en dit un.
  const { montage, ...reste } = f.saves()[0].body;
  assert.deepEqual([reste, montage.plans.length, montage.sounds.length, montage.name, montage.width, montage.fps], [{ archive: true }, 2, 1, 'Sans titre', 1344, 24]);
  // (0.6.154) Kept on its own, it says nothing: « Enregistrer » is the Archives now. (0.6.604, l'atelier, étape 4) No
  // « Enregistrer » any more: kept, it is put in the Archives, and its files are asked of the server once, for this
  // bobine; nothing said all the same.
  assert.deepEqual([f.ui.state().status], ['']);
  assert.deepEqual(
    [f.saves()[0].body.archive, f.calls.filter(call => call.route === 'montages/autoexport').map(call => call.body)],
    [true, [{ id: montage.id }]],
  );
  // Kept: in the menu of its band.
  assert.deepEqual(f.bobines().map(([name]) => name), ['Sans titre']);
  f.closeMenu();
  for (const piece of f.plans()) piece.onkeydown({ key: 'Delete' });
  assert.deepEqual([f.plans().length, f.said('bobine-nom')], [0, ['Sans titre']]);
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
  assert.equal(f.get('montage-timeline')[0].dataset.held, undefined);
  f.pointer.move(400);
  assert.deepEqual([plan(0).to, places()], [4, [[at(0), wide(4)], [at(4), wide(3)]]]);
  // (0.6.904) Said while it lasts, for one cursor everywhere, to the timeline (drawn again meanwhile) and to the screen;
  // not to the desk nor to the Prises (the style of every take of the project was computed again as each gesture began
  // and ended).
  assert.deepEqual(
    [f.root, ...['montage-timeline', 'montage-screen', 'montage-takes'].map(name => f.get(name)[0])].map(part => part.dataset.held),
    [undefined, 'trim', 'trim', undefined],
  );
  // The take in hand is the one chosen; its bar waits for the hand to let go.
  assert.deepEqual([f.ui.state().chosen, f.get('montage-pop').length], [plan(0).id, 0]);
  // Never beyond the take itself, whatever the pointer does; let go, nothing listens any more.
  f.pointer.move(900);
  assert.equal(plan(0).to, 5);
  f.pointer.move(380);
  f.pointer.up();
  assert.deepEqual([plan(0).to, f.pointer.held(), f.get('montage-pop').length], [3.8, 0, 1]);
  assert.deepEqual(['montage-timeline', 'montage-screen'].map(name => f.get(name)[0].dataset.held), [undefined, undefined]);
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
  assert.deepEqual([plan(0).id, plan(1).id, plan(1).at, f.ui.state().chosen, f.get('montage-timeline')[0].dataset.held], [second, first, 4.2, first, 'move']);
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
  // Taken away, another format is taken. (0.6.868) The preview stays in the page: its frame eases to the new shape,
  // and the polar picker open under it stays open (a screen drawn again had neither).
  for (let left = 4; left-- && f.plans().length; ) f.plans()[0].onkeydown({ key: 'Delete' });
  assert.equal(f.plans().length, 0);
  Object.assign(f.get('montage-format')[0], { value: '1:1' }).onchange();
  assert.equal(f.get('montage-screen')[0], screen);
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
  assert.deepEqual([sound().volume, f.said('montage-pop-figure'), find(soundPieces(f)[0], 'montage-piece-length')[0].textContent, volume.style['--fill']], [0.4, ['40 %'], '30.00 s', '0.2']);
  // Let go: said as it now is, on the same timeline; the same bar keeps the keys.
  volume.focus();
  volume.onchange();
  assert.equal(f.get('montage-timeline')[0], timeline);
  assert.deepEqual([f.slider('Volume').value, f.focused()], ['40', f.slider('Volume')]);
  await f.later();
  assert.deepEqual([f.saves().length, f.saves()[0].body.montage.sounds[0].volume], [1, 0.4]);
});

test('the keys stay with the bobine: what is drawn again under the focus gets it back (0.6.138)', async () => {
  // (A take clicked was drawn again and left the page with the focus: the next key went nowhere. It stays there now.)
  const f = await setup().open();
  for (const at of [0, 1, 2]) f.get('montage-take')[at].ondblclick();
  const plan = at => f.ui.state().montage.plans[at],
    first = plan(0).id,
    pressed = f.plans()[0];
  pressed.focus();
  pressed.onclick();
  assert.equal(f.plans()[0], pressed);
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
  // Everything drawn again (another kind of takes shown): the list of the kinds has it.
  const kinds = f.get('prises-sorte')[0];
  kinds.focus();
  f.kind('Images');
  assert.notEqual(f.get('prises-sorte')[0], kinds);
  assert.equal(f.focused(), f.get('prises-sorte')[0]);
});

test('a sound slides along its track, and stops on a cut of the bobine when it is near one (0.6.138)', async () => {
  const f = await setup().open();
  f.get('montage-take')[0].ondblclick();
  f.get('montage-take')[3].ondblclick();
  const sound = () => f.ui.state().montage.sounds[0],
    piece = () => soundPieces(f)[0];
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

test('seul ce qui bouge change : un plan tiré ou raccourci ne refait aucun autre élément de la bande', async () => {
  const f = await setup().open();
  for (const at of [0, 1, 2, 3]) f.get('montage-take')[at].ondblclick();
  const parts = () => [f.get('montage-timeline')[0], ...f.lanes(), ...f.get('bobine-barre'), ...f.get('montage-ruler')],
    named = () => new Map([...f.plans(), ...soundPieces(f)].map(piece => [piece.dataset.id, piece])),
    before = [parts(), named(), f.get('montage-tick')],
    same = () => {
      assert.ok(parts().every((part, at) => part === before[0][at]));
      assert.ok(f.get('montage-tick').every((tick, at) => tick === before[2][at]));
      for (const [id, piece] of named()) assert.equal(piece, before[1].get(id), id);
    },
    [first, second] = f.ui.state().montage.plans.map(plan => plan.id);
  // Tiré par-dessus le suivant : les deux changent de place, dans la bande aussi.
  f.press(f.plans()[0], 10);
  f.pointer.move(120);
  same();
  assert.deepEqual(f.plans().slice(0, 2).map(piece => piece.dataset.id), [second, first]);
  assert.deepEqual(f.plans().map(piece => piece.style.left), f.ui.state().montage.plans.map(plan => pc(plan.at, 30)));
  f.pointer.up();
  // (Le son a suivi son plan : la bande montre 40 s, sa règle est redite.)
  before[2] = f.get('montage-tick');
  // Raccourci par son bord : sa largeur, sa longueur et sa bulle le disent, ce sont les mêmes éléments.
  f.press(find(f.plans()[1], 'is-end')[0], 0);
  f.pointer.move(-50);
  same();
  const kept = f.ui.state().montage.plans[1];
  assert.deepEqual([kept.id, kept.to], [first, 3]);
  assert.deepEqual([f.plans()[1].style.width, f.lengths()[1], f.plans()[1].title], [`calc(${pc(3, 40)} - 2px)`, '03.00 s', 'Prise 1 · 03.00 s']);
  f.pointer.up();
  // Repris : ses gestes partent d'où il est maintenant, pas d'où il a été fait.
  f.press(find(f.plans()[1], 'is-end')[0], 0);
  f.pointer.move(-50);
  assert.equal(f.ui.state().montage.plans[1].to, 1);
  f.pointer.up();
  // Ce qu'il montre change (rempli, sans bandes) : lui seul est refait.
  f.ui.select(first);
  const again = named();
  f.button('Remplir le cadre').onclick();
  assert.deepEqual([...named()].filter(([id, piece]) => piece !== again.get(id)).map(([id]) => id), [first]);
});

test('les éléments d’une piste se rangent sans en sortir ce qui y est déjà, et jamais celui qui a les touches', () => {
  /** Une piste qui note ce qu'on en sort ou y pose. */
  const piste = noms => {
    const lane = {
      children: noms.map(nom => ({ nom })),
      touches: [],
      get firstElementChild() {
        return this.children[0] ?? null;
      },
      insertBefore(enfant, avant) {
        if (this.children.includes(enfant)) enfant.remove();
        this.children.splice(avant ? this.children.indexOf(avant) : this.children.length, 0, adopter(enfant));
        this.touches.push(enfant.nom);
      },
    };
    const adopter = enfant =>
      Object.defineProperties(enfant, {
        remove: { configurable: true, value: () => (lane.touches.push(enfant.nom), lane.children.splice(lane.children.indexOf(enfant), 1)) },
        nextElementSibling: { configurable: true, get: () => lane.children[lane.children.indexOf(enfant) + 1] ?? null },
      });
    lane.children.forEach(adopter);
    return lane;
  };
  const range = (avant, apres, tenu) => {
    const lane = piste([...avant]),
      connus = new Map(lane.children.map(enfant => [enfant.nom, enfant]));
    ranger(lane, [...apres].map(nom => connus.get(nom) ?? { nom }), connus.get(tenu));
    assert.equal(lane.children.map(enfant => enfant.nom).join(''), apres);
    return [...new Set(lane.touches)].join('');
  };
  assert.equal(range('abcdef', 'abcdef'), '');
  // Un plan tiré par-dessus son voisin, dans un sens et dans l'autre : le voisin bouge, le plan tenu reste.
  assert.equal(range('abcdef', 'acbdef', 'b'), 'c');
  assert.equal(range('abcdef', 'acbdef', 'c'), 'b');
  // Un plan emmené au bout : lui seul bouge. Un plan retiré, un autre posé au milieu : eux seuls.
  assert.equal(range('abcdef', 'acdefb'), 'b');
  assert.equal(range('abcdef', 'abdxef'), 'cx');
  for (const apres of ['fedcba', 'bdface', 'xabyc', 'f', '']) range('abcdef', apres, 'd');
});

test('(0.6.820) the time of the bobine aimed at tells the Studio, a take chosen or flown over does not', async () => {
  // (His feedback of 05/12: a take on the screen, « cliquer dans la règle ou dans la piste » brings the bobine back.)
  let aimed = 0,
    takes = false,
    asked = 0;
  const f = await setup({ width: 2000, aimed: () => void aimed++, playsTake: () => (asked++, takes) }).open();
  for (const at of [1, 2]) f.get('montage-take')[at].ondblclick();
  await f.later();
  const lane = f.lanes()[1],
    key = (name, tagName, className) => f.root.onkeydown({ key: name, target: { tagName, className }, preventDefault() {} });
  // Laying takes, choosing one, flying over it: the screen of the Studio stays where it is.
  f.plans()[0].onpointerenter();
  f.plans()[0].onclick();
  f.plans()[0].onpointerleave();
  assert.equal(aimed, 0);
  // The ruler pressed, its marker pulled: told once, at the press.
  f.press(f.get('montage-ruler')[0], 100);
  assert.deepEqual([aimed, f.ui.state().head], [1, 1]);
  f.pointer.move(250);
  f.pointer.up();
  await f.later();
  assert.deepEqual([aimed, f.ui.state().head], [1, 2.5]);
  // The void of a track; a click that lands on a take of it tells nothing.
  lane.onclick({ clientX: 800, target: lane });
  assert.equal(aimed, 2);
  lane.onclick({ clientX: 100, target: f.plans()[0] });
  assert.equal(aimed, 2);
  // The void of the track of the images, as the others.
  f.photos().onclick({ clientX: 300, target: f.photos() });
  assert.deepEqual([aimed, f.ui.state().head], [3, 3]);
  // Origine and Fin; the space bar reads the bobine, which the screen then shows.
  key('Home', 'DIV');
  key('End', 'DIV');
  assert.equal(aimed, 5);
  key(' ', 'DIV');
  assert.deepEqual([aimed, asked, f.ui.state().playing], [6, 1, true]);
  key(' ', 'DIV');
  // A take that reads on the screen of the Studio: the space bar is its own, the bobine behind it stays still.
  takes = true;
  key(' ', 'BUTTON', 'montage-take');
  assert.deepEqual([aimed, asked, f.ui.state().playing], [7, 3, false]);
  // Where a key is typed, nothing is asked.
  key(' ', 'INPUT');
  assert.equal(asked, 3);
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
  // on playing behind it; on its page it does. (0.6.600) Its page is the Studio's, the bobine under it.
  for (const [view, playing] of [['studio', true], ['chat', false]]) {
    shown.body = { dataset: { view } };
    try {
      f.ui.seek(0);
      if (f.ui.state().playing) f.ui.play();
      f.ui.play();
      await f.later({ ms: 100 });
      assert.equal(f.ui.state().playing, playing, view);
    } finally {
      delete shown.body;
    }
  }
});

test('le film se lit encore quand les prises sont relues (une prise finie ailleurs, l’export fini)', async () => {
  const f = await setup({ width: 2000 }).open();
  f.get('montage-take')[1].ondblclick();
  const [frame] = f.get('montage-frame'),
    video = frame.children[2];
  f.ui.play();
  await f.later({ ms: 500 });
  f.ui.refreshed();
  assert.deepEqual([f.ui.state().playing, video.paused, f.get('montage-frame')[0] === frame], [true, false, true]);
  await f.later({ ms: 500 });
  assert.equal(f.ui.state().head, 1);
});

test('« Exporter » keeps the bobine, asks for its film and says the take it became (0.6.137, 0.6.148)', async () => {
  const f = await setup().open();
  f.get('montage-take')[0].ondblclick();
  await f.ui.exportFilm();
  // (0.6.604, l'atelier, étape 4) Kept, its files asked of the server as after any change kept, then its film.
  assert.deepEqual(
    f.calls.slice(-3).map(call => call.route),
    ['montages/save', 'montages/autoexport', 'montages/export'],
  );
  assert.deepEqual(f.calls.at(-1).body, { project: 'inbox', id: f.ui.state().montage.id, conversation: C });
  // (0.6.939) Said by the notice of the page (the fil of the bar is gone).
  assert.deepEqual([f.ui.state().status, f.refreshed(), f.notices.at(-1)], ['Film exporté · Prise 18', 1, 'Film exporté · Prise 18']);
  // Refused by the server (a take that is gone): said, in its words.
  const failing = await setup({ fail: { 'montages/export': 'Prise 1 : cette prise n’existe plus.' } }).open();
  failing.get('montage-take')[0].ondblclick();
  await failing.ui.exportFilm();
  assert.deepEqual([failing.notices.at(-1), failing.refreshed()], ['Export impossible : Prise 1 : cette prise n’existe plus.', 0]);
  // (0.6.604) No « Exporter » any more: asked again, the film is asked again.
  await failing.ui.exportFilm();
  assert.equal(failing.calls.filter(call => call.route === 'montages/export').length, 2, 'it can be tried again');
  // Not kept: no film is asked for.
  const unsaved = await setup({ fail: { 'montages/save': 'Disque plein.' } }).open();
  unsaved.get('montage-take')[0].ondblclick();
  await unsaved.ui.exportFilm();
  assert.deepEqual([unsaved.ui.state().status], ['Export impossible : Disque plein.']);
  assert.equal(unsaved.calls.some(call => call.route === 'montages/export'), false);
});

test('the bobine of the project is found again; renamed and taken out from the menu of its band, another one, its format (0.6.137, 0.6.148)', async () => {
  const kept = {
    schemaVersion: 1, id: id(900), name: 'Le pêcheur à l’aube', format: '16:9', width: 1344, height: 768, fps: 24,
    plans: [
      { id: id(11), source: { conversationId: C, runId: id(1), output: 0 }, kind: 'video', from: 0, to: 5, frame: 'fit', volume: 1 },
      { id: id(12), source: { conversationId: C, runId: id(77), output: 0 }, kind: 'video', from: 0, to: 2, frame: 'fit', volume: 1 },
    ],
    sounds: [],
  };
  const f = await setup({ stored: [kept] }).open();
  // (La prise que ce projet n'a pas est demandée ailleurs : elle n'y est pas non plus.)
  assert.deepEqual(f.calls.map(call => call.route), ['montages', 'montages/' + id(900), 'montages/prises']);
  assert.deepEqual(f.calls.at(-1).body, { sources: [kept.plans[1].source] });
  // A take that is no longer anywhere says so, on the timeline and in the preview.
  assert.deepEqual(f.plans().map(piece => [piece.dataset.missing, piece.children[0].textContent]), [['false', 'Prise 1'], ['true', 'Prise introuvable']]);
  // Ce mot se voit : le nom d’un plan est caché partout ailleurs, sa case restait noire et muette.
  const { readFile } = await import('node:fs/promises'),
    css = await readFile(new URL('../public/studio/bobine.css', import.meta.url), 'utf8');
  assert.match(css, /\.montage-piece\[data-missing='true'\] > \.montage-piece-name \{[^}]*display: block;/);
  f.ui.seek(6);
  const [frame] = f.get('montage-frame');
  // (0.6.910) Said in the middle of the empty screen; nothing at its top left.
  assert.deepEqual(
    [f.get('montage-blank')[0].hidden, f.get('montage-blank')[0].children.map(line => line.textContent), frame.children[3].textContent],
    [false, ['Prise introuvable'], ''],
  );
  assert.deepEqual(f.bobines(), [['Le pêcheur à l’aube', id(900), true, ['Renommer', 'Supprimer']]]);
  // Its pencil: its name in a field, in its line; Échap leaves it as it was, Entrée keeps it, its band says it.
  f.pick('rename');
  assert.deepEqual([f.get('bobine-name')[0].value, f.get('bobine-name')[0].attributes['aria-label']], ['Le pêcheur à l’aube', 'Nom de la bobine']);
  Object.assign(f.get('bobine-name')[0], { value: 'Autre' }).onkeydown({ key: 'Escape' });
  assert.deepEqual([f.ui.state().montage.name, f.get('bobine-name').length], ['Le pêcheur à l’aube', 0]);
  f.pick('rename');
  Object.assign(f.get('bobine-name')[0], { value: '  Aube  ' }).onkeydown({ key: 'Enter' });
  assert.deepEqual([f.ui.state().montage.name, f.bobines()[0][0], f.said('bobine-nom')], ['Aube', 'Aube', ['Aube']]);
  f.closeMenu();
  // Its format, under the preview: every take to create will be made at its size. (0.6.519) Fixed by its videos: not
  // changed while they are there, its two lists greyed with why, their other lines too.
  Object.assign(f.get('montage-format')[0], { value: '9:16' }).onchange();
  assert.deepEqual([f.ui.state().montage.width, f.ui.state().montage.height], [1344, 768]);
  const held = 'Taille fixée : la bobine a déjà des vidéos, en 16:9 · 1344 × 768. Retirez-les pour la changer.';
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
  assert.deepEqual(f.bobines().map(([name, , open]) => [name, open]), [['Sans titre', true], ['Aube', false]]);
  // Back to the first, then taken out: asked in its line, « Garder » leaves it, « Supprimer » does it.
  f.pick(id(900));
  await settle();
  assert.equal(f.ui.state().montage.name, 'Aube');
  const question = () => f.get('bobine-ask').filter(item => item.tagName === 'SPAN').map(item => item.textContent);
  f.pick('remove');
  assert.deepEqual(question(), ['Supprimer « Aube » ?']);
  f.get('bobine-ask-no')[0].onclick();
  assert.deepEqual([question().length, f.calls.some(call => call.route === 'montages/remove')], [0, false]);
  f.pick('remove');
  f.get('bobine-ask-go')[0].onclick();
  await settle();
  await settle();
  assert.deepEqual(f.calls.find(call => call.route === 'montages/remove').body, { id: id(900) });
  assert.deepEqual([f.notices, f.ui.state().stored, f.ui.state().montage.plans.length], [['Bobine mise à la corbeille.'], false, 0]);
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
  assert.equal(f.calls.filter(call => call.route === 'montages').length, 1, 'not read again for the same project');
});

// ------------------------------------------------------------------ takes to create (0.6.142)
// Photos laid on their track above the takes, takes to create, and « À créer ».
const event = clientX => ({ clientX, prevented: false, preventDefault() { this.prevented = true; } });
const photos = () => [take(5, 'image'), take(6, 'image')];
// (0.6.152) The photos laid on the track of the photos, not its empty places.
// (Une image prise dans les Prises le temps de les lire : leur piste n'est là qu'alors.)
const laid = f => {
  const held = find(f.root, 'montage-photos')[0],
    pins = find(f.photos(), 'montage-photo').filter(pin => !pin.className.includes('is-slot'));
  if (!held) f.get('montage-take').find(tile => tile.dataset.media === 'image').ondragend?.({});
  return pins;
};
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
  // In that hole (thirty seconds shown now: 19 s is at 1267 pixels; it goes from 11 to 19,9 s) the mark is a square
  // (0.6.893), (0.6.909) under the pointer and whole inside the hole: never over the take after it.
  f.lanes()[0].onpointermove({ clientX: 1270, target: f.lanes()[0] });
  assert.equal(
    f.get('bobine-ghost')[0].style.left,
    `clamp(${pc(11, 30)}, calc(${pc(19.05, 30)} - 60px / 2), calc(${pc(19.9, 30)} - 60px - 2px))`,
  );
  assert.equal(f.get('bobine-ghost')[0].style.width, `min(60px, calc(${pc(19.9 - 11, 30)} - 2px))`);
  // A few pixels from the end of a take, against it.
  // (Thirty seconds shown now: 11 s is at 733 pixels.)
  carry(2);
  f.lanes()[0].ondrop(event(736));
  assert.deepEqual(starts(), [0, 3, 8, 11, 19.9]);
  // (0.6.516) One track « Audio »: a music dropped there goes where it is dropped (100 pixels are 1,5 s), a music still.
  assert.deepEqual([f.lanes().length, f.get('montage-track-name').slice(1).map(name => name.title), f.root.dataset.audio], [2, ['Audio'], '1']);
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
// The sounds laid on the track « Audio » ((0.6.841) the tile of a sound of the Prises is « is-sound » too).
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
  // Let go on the track: sent as it is, its name said; a line of the fil says it meanwhile.
  f.lanes()[1].ondrop(fromComputer(0, { name: 'pluie d’été.mp3', type: 'audio/mpeg' }));
  await settle();
  const sent = f.calls.at(-1);
  assert.deepEqual([sent.route, sent.body.name, sent.options.raw], ['montages/import-sound', 'pluie d’été.mp3', true]);
  assert.deepEqual(sent.options.headers, {
    'Content-Type': 'audio/mpeg',
    'X-Sound-Name': encodeURIComponent('pluie d’été.mp3'),
  });
  assert.deepEqual([[f.ui.state().status], sounds().length], [['Import de « pluie d’été.mp3 »…'], 0]);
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
  assert.deepEqual([f.ui.state().status], ['']);
  const [piece] = soundPieces(f);
  assert.deepEqual(
    [piece.title, piece.dataset.missing, piece.textContent.includes('pluie d’été.mp3')],
    ['pluie d’été.mp3', 'false', true],
  );
  // « Prises » as before: it is not a take of the project.
  assert.deepEqual(f.said('library-number-text'), ['1', '2', '3', '4']);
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
  assert.deepEqual([f.notices.at(-1), [f.ui.state().status], f.ui.state().montage.sounds], [
    '« clip.mp4 » n’a pas pu être importé : Ce fichier ne contient aucun son.',
    [''],
    [],
  ]);
  // While Moodix AI writes the takes: what the bobine says of any change, nothing sent. (0.6.600) Its Éclipse in the
  // fil.
  const { pens, write } = pen();
  const { f: busy } = await series({ texts: ['', ''], write });
  void busy.ui.askAgent();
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
    ['montages', 'montages/' + id(980), 'montage-sounds'],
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
  // An empty bobine: (0.6.695, « Amener la bobine ») no ghost at rest any more, but the button « Premier plan » at its
  // start, 5 s wide; a click lays a take to create there, chosen, and puts the cursor in its text.
  const [still] = empty.get('bobine-ghost');
  assert.equal(still.hidden, true);
  const [first] = empty.get('bobine-add-plan');
  assert.deepEqual([first.className.includes('is-first'), first.style.left, first.style.width, first.textContent], [true, 'calc(0% + 0px)', 'calc(50% - 2px)', 'Premier plan']);
  first.onclick();
  assert.deepEqual(empty.ui.state().montage.plans.map(plan => [plan.at, plan.to - plan.from, Boolean(plan.todo)]), [[0, 5, true]]);
  // After the last take, a « + » that does the same at the end.
  const [after] = empty.get('bobine-add-plan');
  assert.deepEqual([after.className.includes('is-first'), after.getAttribute('aria-label')], [false, 'Ajouter un plan à la fin : une prise à créer de 5 s, décrite à gauche']);
  after.onclick();
  assert.deepEqual(empty.ui.state().montage.plans.map(plan => [plan.at, plan.to - plan.from]), [[0, 5], [5, 5]]);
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
  // (0.6.893) A square mark, no longer as wide as the 5 s a click lays there; (0.6.909) its middle is the pointer
  // (80 %), never before the end of the video (50 %): it stood at the middle of those 5 s, 75 % for a pointer at 60 %.
  assert.deepEqual(
    [shade().hidden, shade().style.left, shade().style.width],
    [false, 'max(calc(50% + 60px + 4px), calc(80% - 60px / 2))', '60px'],
  );
  // (0.6.910) After the last take the button that adds one stands first (a square of that side): the mark starts after
  // it, it was drawn over it for a pointer near it.
  lane.onpointermove({ clientX: 600, target: lane });
  assert.equal(shade().style.left, 'max(calc(50% + 60px + 4px), calc(60% - 60px / 2))');
  lane.onpointerleave();
  assert.equal(shade().hidden, true);
  // A click lays it there (0.6.169, his words of 21/11: « Je ne veux plus de double click pour ajouter une
  // prise vide, mais un simple click. »): a take to create of five seconds, chosen; its line waits for its text.
  // (0.6.600) Chosen, it is told to the panel of creation of the Studio, where its text waits.
  lane.onclick({ clientX: 900, target: lane });
  assert.deepEqual(plans(), [[0, 5, false], [6.5, 5, true]]);
  assert.deepEqual([f.ui.state().chosen, f.told.at(-1), f.states()], [
    f.ui.state().montage.plans[1].id,
    f.ui.state().montage.plans[1].id,
    [['↳ Après la 1', '', '']],
  ]);
  assert.deepEqual([f.element(0).prompt, f.element(0).to, f.element(0).suite], ['', 5, false]);
  // Pressed in the hole between them and pulled: drawn there, as long as it is pulled, within the hole;
  // a few pixels from the end of the video, against it. (Twenty seconds shown now: 50 pixels a second.)
  const draw = (from, to) => {
    f.pressVoid(from);
    f.pointer.move(to);
  };
  draw(255, 265);
  assert.deepEqual([f.ui.state().drawing, f.get('montage-timeline')[0].dataset.held], [{ from: 5, to: 5.3 }, 'draw']);
  assert.deepEqual([shade().hidden, shade().dataset.drawn, find(shade(), 'bobine-ghost-length')[0].textContent], [false, 'true', '00.30 s']);
  // (Pulled beyond the take after the hole, it stops at it.)
  f.pointer.move(900);
  assert.deepEqual(f.ui.state().drawing, { from: 5, to: 6.5 });
  // Let go short: a clip has a second at least.
  f.pointer.move(265);
  f.pointer.up();
  assert.deepEqual(plans(), [[0, 5, false], [5, 1, true], [6.5, 5, true]]);
  assert.deepEqual([f.ui.state().drawing, f.get('montage-timeline')[0].dataset.held], [null, undefined]);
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
  assert.deepEqual(f.todos().map((_, at) => [f.element(at).suite, f.element(at).verb]), [
    [false, 'create_video'],
    [false, 'create_video'],
    [false, 'create_video'],
  ]);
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
  // (0.6.600) Its two parts, as the panel of creation is told them (its card said « 2 × 15.00 s »).
  assert.deepEqual([g.element(0).to, g.element(0).parts, g.ui.toCreate()], [30, 2, 0]);
  assert.deepEqual(find(g.plans()[0], 'bobine-part').map(cut => [cut.textContent, cut.style.left]), [['↳ Suite', '50%']]);
  // (0.6.465, check 5 of PROMPT.md) Each part says its length at its top right; the length of the whole take is hidden
  // (studio/bobine.css), which went against the « ↳ SUITE » of its last part. Each part's only when it is 150 px wide or more.
  assert.deepEqual(
    [g.plans()[0].dataset.parts, find(g.plans()[0], 'bobine-part-time').map(time => [time.style.left, time.style.width, time.textContent])],
    ['2', [['0%', '50%', '15.00 s'], ['50%', '50%', '15.00 s']]],
  );
});

test('the timeline is zoomed by its buttons and Ctrl + the wheel, around the pointer; its slider at the left shows it whole (0.6.149)', async () => {
  const f = await setup().open();
  f.get('montage-take')[0].ondblclick();
  const zooms = () => f.get('bobine-zoom-button'),
    reel = () => f.get('bobine-reel')[0];
  assert.deepEqual(zooms().map(control => [control.attributes['aria-label'], control.disabled]), [['Toute la bobine est là', true], ['Voir de plus près (Ctrl + molette)', false]]);
  assert.deepEqual([f.get('bobine-reel-inner')[0].style['--zoom'], reel().dataset.zoomed], ['1', 'false']);
  zooms()[1].onclick();
  assert.deepEqual([f.ui.state().zoom, f.get('bobine-reel-inner')[0].style['--zoom'], reel().dataset.zoomed], [1.5, '1.5', 'true']);
  assert.deepEqual(zooms().map(control => control.disabled), [false, false]);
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
  // (22/12/2026) La glissière, entre « − » et « + » : à gauche, toute la bobine.
  const range = () => f.get('bobine-zoom-range')[0];
  assert.equal(range().value, '100');
  range().value = '0';
  range().oninput();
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
  f.kind('Images');
  assert.equal(reel().scrollLeft, 300);
});

test('(0.6.893) a hole of the bobine shows the empty frame of the Studio, as the empty bobine does (it was a black square)', async () => {
  const f = await setup().open();
  const [frame] = f.get('montage-frame'),
    [blank, picture, video] = frame.children;
  assert.deepEqual([frame.dataset.empty, blank.hidden], ['true', false]);
  f.get('montage-take')[1].ondblclick();
  // The clip of three seconds dragged to two seconds in: a hole before it.
  f.press(f.plans()[0], 100);
  f.pointer.move(300);
  f.pointer.up();
  assert.deepEqual([f.ui.state().montage.plans[0].at, f.said('montage-clock-total')], [2, [' / 05.00']]);
  f.ui.seek(1);
  assert.deepEqual([frame.dataset.empty, blank.hidden, blank.textContent, picture.hidden, video.hidden, frame.children[3].textContent], ['true', false, '', true, true, '']);
  f.ui.seek(2.5);
  assert.deepEqual([frame.dataset.empty, blank.hidden, video.hidden, video.currentTime], ['false', true, false, 0.5]);
});

test('photos dragged to their track become takes to create, each against the edge of its take, listed in « À créer » (0.6.142, 0.6.149)', async () => {
  const f = await setup({ extra: photos(), create: async () => null }).open();
  const source = n => ({ conversationId: C, runId: id(n), output: 0 });
  const carry = at => f.get('montage-take')[at].ondragstart({ dataTransfer: { setData() {} } }),
    pins = () => laid(f).map(pin => [pin.className, pin.style.left ?? null, pin.style.right ?? null, pin.attributes['aria-label']]);
  // An image is taken there; a clip or a sound is not.
  carry(2);
  const over = event(0);
  f.photos().ondragover(over);
  const track = f.photos();
  f.get('montage-take')[2].ondragend();
  carry(0);
  const refused = event(0);
  track.ondragover(refused);
  f.get('montage-take')[0].ondragend();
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
  carry(2);
  assert.deepEqual(find(f.root, 'is-slot').filter(slot => slot.dataset.plan).map(slot => slot.attributes['aria-label']), ['Image de début, prise de 05.00 à 07.00 : glissez une image ici']);
  f.get('montage-take')[2].ondragend();
  // (0.6.909) An image made for that place in the panel of creation (« Créer cette image », tests/studio.mjs): the words
  // of its link there; the image made is laid in it, and it is a place no more.
  {
    const second = f.ui.state().montage.plans[1].id;
    assert.deepEqual([f.ui.photoSlot(second, 'start'), f.ui.photoSlot(second, 'end')], ['Image de début · après la prise à créer', null]);
    assert.equal(f.ui.layPhoto(second, 'start', take(1, 'video')), 'Seule une image se pose en début ou en fin de prise.');
    assert.equal(f.ui.layPhoto(second, 'start', take(3, 'image')), '');
    assert.deepEqual([f.ui.state().montage.plans[1].photos.start, f.ui.photoSlot(second, 'start')], [source(3), null]);
    f.ui.undo();
    assert.equal(f.ui.photoSlot(second, 'start'), 'Image de début · après la prise à créer');
  }
  // (0.6.604, l'atelier, étape 4) No menu of « Exporter » any more, which said there that no film is made while a take
  // is to create (0.6.154, capture 91): the files of the bobine are made by themselves.
  // « À créer »: a line for each, in the order of the bobine. (0.6.149) The second does not go on from
  // the first: a clip of its own, towards its photo. (0.6.600) What the panel of creation is told of each.
  assert.deepEqual(f.todos().map((_, at) => [f.element(at).words, f.element(at).suite, f.element(at).photos]), [
    ['↳ Début de la bobine', false, { start: source(3), end: source(5) }],
    ['↳ Après la prise à créer', false, { start: null, end: source(6) }],
  ]);
  // The last laid is the one chosen: told to the panel, its bar is above it.
  assert.deepEqual([f.ui.state().chosen, f.told.at(-1), f.popLabels()], [
    f.ui.state().montage.plans[1].id,
    f.ui.state().montage.plans[1].id,
    ['Retirer l’image de fin', 'Retirer de la bobine (Suppr)'],
  ]);
  assert.equal(f.ui.toCreate(), 0);
  // Written in the panel: the take shows its text, « Créer » counts it.
  f.write(1, 'Il regarde la mer.');
  assert.deepEqual(
    [f.ui.state().montage.plans[1].todo.prompt, f.element(1).prompt],
    ['Il regarde la mer.', 'Il regarde la mer.'],
  );
  assert.deepEqual(
    [find(f.plans()[1], 'montage-piece-kind')[0].textContent, f.ui.toCreate()],
    ['Il regarde la mer.', 1],
  );
  // A take chosen on the timeline is told to the panel; set there, the head of the bobine goes to it (seekElement).
  f.plans()[0].onclick();
  f.ui.seek(6);
  f.ui.seekElement(f.todos()[0].id);
  assert.deepEqual([f.ui.state().chosen, f.told.at(-1), f.ui.state().head], [f.todos()[0].id, f.todos()[0].id, 0]);
  // (0.6.907) The panel lets it go (its ×, another type clicked there): it stays chosen on the track, and the next
  // drawing of the bobine does not tell it again (« Créer » pressed in Image set the panel back on it, in Vidéo).
  // Clicked again on the track, it is told again, still chosen.
  const said = f.told.length;
  f.ui.releaseElement(f.todos()[0].id);
  f.kind('Tout');
  assert.deepEqual([f.told.length, f.ui.state().chosen], [said, f.todos()[0].id]);
  f.plans()[0].onclick();
  assert.deepEqual([f.told.length, f.told.at(-1), f.ui.state().chosen], [said + 1, f.todos()[0].id, f.todos()[0].id]);
  f.write(0, 'Il lève les yeux.');
  assert.equal(f.ui.toCreate(), 2);
  // Its length by its right edge, within what a clip can be; it has no left edge to pull. (Fifty
  // pixels a second: its end, at 7 s, is at 350.)
  assert.deepEqual(find(f.plans()[1], 'montage-grip').map(grip => grip.className), ['montage-grip is-end']);
  f.press(find(f.plans()[1], 'montage-grip')[0], 350);
  f.pointer.move(425);
  f.pointer.up();
  assert.deepEqual([f.ui.state().montage.plans[1].to, f.element(1).to], [3.5, 3.5]);
  // A photo clicked chooses its take; one taken off from its bar leaves the other.
  laid(f)[0].onclick();
  assert.deepEqual([f.ui.state().chosen, f.popLabels()], [f.ui.state().montage.plans[0].id, ['Retirer l’image de début', 'Retirer l’image de fin', 'Retirer de la bobine (Suppr)']]);
  f.button('Retirer l’image de fin').onclick();
  assert.deepEqual(pins().map(pin => pin[3]), ['Image de début, prise de 00.00 à 05.00', 'Image de fin, prise de 05.00 à 08.50']);
  // A clip dropped there is no photo: said, nothing changed. All of it is kept, as any change.
  const lane = f.photos();
  f.get('montage-take')[2].ondragend();
  carry(0);
  lane.ondrop(event(100));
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
  // (0.6.600) « Créer » of the panel of creation for every take to create of the bobine (« Créer 1 prise » before).
  assert.equal(f.ui.toCreate(), 1);
  void f.make(0, { all: true });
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
  // (0.6.200) How far it is, in the button alone (check of 21/11, overload, problem 2: « 40 % » four times). (0.6.600)
  // The panel of creation is told it is being made, and the series where it is.
  asked[0].hooks.onProgress('Étape 3 sur 8', 0.4, '/preview/a.jpg');
  const [frame] = f.get('montage-frame'),
    [, picture, , caption] = frame.children;
  assert.deepEqual([f.plans()[0].className, f.names()[0], find(f.plans()[0], 'studio-en-cours')[0].vu.fraction], ['montage-piece is-todo is-making', 'En cours', 0.4]);
  assert.deepEqual([f.element(0).state, f.ui.series()], ['En cours', { stage: 'running', done: 0, total: 1 }]);
  assert.deepEqual([picture.src, picture.hidden, caption.textContent, frame.dataset.busy], ['/preview/a.jpg', false, 'En cours', 'true']);
  // Nothing else is changed meanwhile: not exported, not another bobine, not another format, no text. (0.6.604,
  // l'atelier, étape 4) No « Exporter » any more.
  assert.deepEqual([f.get('bobine-titre')[0].disabled, f.get('montage-format')[0].disabled], [true, true]);
  f.write(1, 'Il nage.');
  assert.deepEqual(
    [f.todos()[1].todo.prompt, f.notices.at(-1)],
    ['', 'Des prises sont en cours de création : attendez la fin, ou arrêtez.'],
  );
  f.plans()[1].onkeydown({ key: 'Delete' });
  assert.deepEqual([f.plans().length, f.notices.at(-1)], [2, 'Des prises sont en cours de création : attendez la fin, ou arrêtez.']);
  // Made (the Studio has read the takes of the project again): the take to create is the take made;
  // what touches it follows its length (0.6.149).
  f.runs.push(made(50, 121));
  answer.resolve(f.runs.at(-1));
  await settle();
  assert.deepEqual([f.plans()[0].className, f.names()[0], f.lengths()[0]], ['montage-piece', 'Prise 50', '05.04 s']);
  assert.deepEqual([f.ui.state().making, f.ui.state().filling, f.ui.series(), f.todos().length], [null, null, null, 1]);
  // (0.6.159, capture 88) Made, it has no photo any more: none is left above it on the track of the photos.
  assert.deepEqual(f.ui.state().montage.plans[0], { id: f.ui.state().montage.plans[0].id, at: 0, kind: 'video', from: 0, to: 5.042, frame: 'fit', volume: 1, source: { conversationId: C, runId: id(50), output: 0 } });
  assert.deepEqual(laid(f).map(pin => pin.dataset.plan), [f.ui.state().montage.plans[1].id]);
  assert.deepEqual([f.saves().at(-1).body.montage.plans[0].source.runId, f.ui.state().montage.plans[1].at], [id(50), 5.042]);
  // (0.6.149) The second is a clip of its own, towards its photo: nothing of the first is asked for it.
  assert.deepEqual(
    [f.plans()[1].className, f.names()[1], f.element(0).words, f.element(0).suite],
    ['montage-piece is-todo', '', '↳ Après la 50', false],
  );
  f.write(0, 'Il regarde la mer.');
  // (0.6.600) « Créer » of the panel for this take alone.
  void f.make(0);
  await settle();
  assert.deepEqual(asked[1].wanted.args, { prompt: 'Il regarde la mer.', intention: INTENTION, duration: 2, format: '16:9', end_image: { output: id(6) } });
  // Refused by the engine: said in its line, in amber; the take is still to create and can be tried again.
  answer.reject(new Error('Mémoire vidéo insuffisante.'));
  await settle();
  assert.deepEqual(f.states(), [['↳ Après la 50', 'Échec', 'Mémoire vidéo insuffisante.']]);
  assert.deepEqual(
    [f.plans()[1].className, f.names()[1], f.ui.state().making, f.ui.toCreate()],
    ['montage-piece is-todo is-failed', 'Échec', null, 1],
  );
  // Its suite pulled from the end of the take made (fifty pixels a second: 5,04 s is at 252): the
  // continuation itself, whose file holds the take first; the take after it goes later.
  f.press(find(f.plans()[0], 'montage-grip')[1], 252);
  f.pointer.move(352);
  f.pointer.up();
  assert.deepEqual([f.names(), f.states().map(said => said.slice(0, 2))], [
    ['Prise 50', '↳ Suite', 'Échec'],
    [['↳ Suite de la 50', ''], ['↳ Après la prise à créer', 'Échec']],
  ]);
  f.write(0, 'Il se retourne.');
  // Both are made, one after the other: the suite first, as the Studio prolongs a clip.
  assert.equal(f.ui.toCreate(), 2);
  void f.make(0, { all: true });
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
  assert.deepEqual(f.states(), [['↳ Après la 51', 'Échec', 'La création n’a pas pu commencer.']]);
  // Taken out, every take is made: the film can be exported. (0.6.604) No « Exporter » any more: exportFilm asks it.
  f.plans()[2].onkeydown({ key: 'Delete' });
  await f.ui.exportFilm();
  assert.equal(f.calls.at(-1).route, 'montages/export');
});

test('(22/12) la caméra d’un plan de film suit le relief de son image de début, comme dans le Studio ; en mots quand elle ne le peut pas', async () => {
  // (Avant : le guide ne partait que du Studio, le plan de la bobine recevait les mots de la caméra.)
  const photo = n => ({ conversationId: C, runId: id(n), output: 0 }),
    ball = { start: { azimuth: 0, elevation: 0, distance: 1 }, end: { azimuth: 40, elevation: 0, distance: 1 } },
    demande = async (plus, photos = { start: photo(3) }) => {
      const demandes = [],
        todo = {
          prompt: 'Le phare s’allume.', model: 'ltx25', ...plus,
          studio: { extra: { args: { camera: 'orbit_right', camera_speed: 'normal', seed: 7 }, guide: { ball, family: 'ltx25' } } },
        },
        f = await setup({
          stored: [{
            schemaVersion: 1, id: id(970), name: 'Le phare', format: '16:9', width: 1344, height: 768, fps: 24, sounds: [],
            plans: [{ id: id(971), kind: 'video', todo, from: 0, to: 5, frame: 'fit', volume: 1, photos }],
          }],
          create: async wanted => (demandes.push(structuredClone(wanted)), null),
        }).open();
      await settle();
      void f.make(0);
      await settle();
      const { args, maquette } = demandes.at(-1);
      return { mots: [args.camera, args.camera_speed], guide: args.maquette, maquette, graine: args.seed };
    };
  assert.deepEqual(await demande({}), { mots: [undefined, undefined], guide: true, maquette: { source: { output: id(3) }, ball }, graine: 7 });
  const enMots = { mots: ['orbit_right', 'normal'], guide: undefined, maquette: undefined, graine: 7 };
  // Un autre modèle choisi depuis, plus d’image de début, des sujets : ses mots, comme avant.
  assert.deepEqual(await demande({ model: 'wan22' }), enMots);
  assert.deepEqual(await demande({}, {}), enMots);
  assert.deepEqual(await demande({ subjects: [photo(3)] }), enMots);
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
    // (0.6.600) Why it failed, as the panel of creation is told it (under its prompt, in amber).
    reasons = f => f.states().map(said => said[2]);
  // Its two images taken out of the project since (the takes 42 and 43): « Créer » says which; nothing is asked.
  let f = await setup({ stored: [stored('Le phare s’allume.', { start: photo(42), end: photo(43) })], create }).open();
  await settle();
  assert.equal(f.ui.toCreate(), 1);
  void f.make(0);
  await settle();
  assert.deepEqual(reasons(f), ['L’image de début n’est plus dans les prises.']);
  if (f.ui.state().chosen !== id(961)) f.plans()[0].onclick();
  assert.deepEqual(f.popLabels().slice(0, 2), ['Retirer l’image de début', 'Retirer l’image de fin']);
  f.button('Retirer l’image de début').onclick();
  void f.make(0);
  await settle();
  assert.deepEqual(reasons(f), ['L’image de fin n’est plus dans les prises.']);
  // Without its text, Moodix AI would write it from its image, gone too: said in the same words.
  f = await setup({ stored: [stored('', { start: photo(42) })], create, write: async () => ({ prompt: 'Le phare s’allume.' }) }).open();
  await settle();
  assert.equal(f.ui.toCreate(), 1);
  void f.make(0, { all: true });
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
  // (0.6.600) What the panel of creation is told of it: after the video, from its image, no suite of it.
  const start = { conversationId: C, runId: id(3), output: 0 };
  assert.deepEqual(
    [f.element(0).words, f.element(0).suite, f.element(0).photos],
    ['↳ Après la 1', false, { start, end: null }],
  );
  // In the preview, a take to create is the photo it starts on, veiled; without one, the empty frame.
  const [frame] = f.get('montage-frame'),
    [blank, picture, video, caption] = frame.children;
  f.ui.seek(4);
  assert.deepEqual([picture.src, picture.hidden, video.hidden, blank.hidden, blank.children[0].textContent, frame.dataset.todo], ['/media/3', false, true, false, 'À créer', 'true']);
  assert.deepEqual(f.popLabels(), ['Retirer l’image de début', 'Retirer, et rendre sa fin à la vidéo']);
  f.button('Retirer l’image de début').onclick();
  f.ui.seek(4);
  // (0.6.910, Léo le 14/12 : « ce texte, il devrait être au milieu ») (22/12, maquette) Over its picture too, blurred.
  assert.deepEqual([blank.hidden, picture.hidden, caption.textContent, blank.children[0].textContent], [false, true, '', 'À créer']);
  // (0.6.149) Without its photo it is a clip of its own, from its text: it does not go on from the video.
  f.write(0, 'Il plonge.');
  if (f.ui.state().chosen !== f.todos()[0].id) f.plans()[1].onclick();
  assert.deepEqual(
    [f.element(0).suite, f.element(0).verb, f.element(0).photos],
    [false, 'create_video', { start: null, end: null }],
  );
  // Without a creation here, nothing can be created; taken out, the video has its end back.
  assert.equal(f.ui.toCreate(), 1);
  await f.make(0, { all: true });
  assert.deepEqual([f.ui.state().filling, f.ui.state().making], [null, null]);
  f.button('Retirer, et rendre sa fin à la vidéo').onclick();
  assert.deepEqual([f.names(), f.lengths(), f.todos().length], [['Prise 1'], ['05.00 s'], 0]);
  // Too near the end of the video, nothing would be replaced: said, nothing changed.
  carry(2);
  f.photos().ondrop(event(450));
  assert.match(f.notices.at(-1), /^Posez l’image plus tôt/);
  assert.equal(f.plans().length, 1);
  // (0.6.466, relecture du lot 7, n° 1) And the track Images at rest again, as after a drop taken: no longer lit as while
  // the image was carried, its new take at the end gone.
  assert.deepEqual([find(f.root, 'montage-photos').length, f.get('is-new').length], [0, 0]);
});

test('a take whose small picture has just been made shows it on the timeline at once (0.6.142)', async () => {
  // (Seen on the card, 20/11: the take just created was black on the timeline until the next change,
  // its tile showing its picture beside. The picture is made from the tile of the take, once its clip is read.)
  const fresh = take(9, 'video', { parameters: { frames: 48, fps: 24 }, outputs: [{ take: 9, originalUrl: '/media/9' }] });
  const f = await setup({ extra: [fresh], thumbnail: async (api, record) => void (record.outputs[0].thumbUrl = '/thumb/9') }).open();
  const tile = () => f.get('montage-take').find(item => item.dataset.id === id(9));
  tile().ondblclick();
  assert.deepEqual([f.plans().length, f.plans()[0].style.backgroundImage], [1, undefined]);
  // (0.6.600) No « À créer » any more: « Prises » beside the timeline.
  const [panel] = f.get('montage-takes');
  tile().querySelectorAll('VIDEO')[0].onloadeddata();
  await settle();
  assert.equal(f.plans()[0].style.backgroundImage, 'url("/thumb/9")');
  // (Only the timeline is drawn again: what is being written in « À créer » stays under the hand.)
  assert.equal(f.get('montage-takes')[0], panel);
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
  // The video stays the one in hand.
  assert.equal(f.ui.state().chosen, plans()[0].id);
  // Pulled back within the take: gone, as if nothing had been asked.
  f.pointer.move(450);
  assert.deepEqual([plans().length, plans()[0].to, f.get('montage-tip').length], [2, 4.5, 0]);
  // Beyond again, and let go: the suite is chosen, what happens next is written in its line. (0.6.600) In the panel of
  // creation, which is told of it: a continuation of the video.
  f.pointer.move(700);
  f.pointer.up();
  assert.deepEqual([plans().length, plans()[0].to, plans()[1].to, f.ui.state().chosen === plans()[1].id, f.get('montage-tip').length], [3, 5, 2, true, 0]);
  assert.deepEqual([f.told.at(-1), f.states(), f.element(0).suite, f.element(0).verb, f.popLabels()], [
    plans()[1].id,
    [['↳ Suite de la 1', '', '']],
    true,
    'extend_video',
    ['Retirer de la bobine (Suppr)'],
  ]);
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
  assert.deepEqual(
    [f.plans()[1].className, f.element(0).words, f.element(0).photos.end?.runId],
    ['montage-piece is-todo is-suite', '↳ Suite de la 1', id(5)],
  );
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
  // (0.6.600) Its model said on its take of the timeline (its card of « À créer » said it too).
  assert.deepEqual(
    [f.models(), f.states().map(said => said[0])],
    [['LTX 2.5', 'LTX 2.5'], ['↳ Suite de la 1', '↳ Après la prise à créer']],
  );
  void f.make(0, { all: true });
  await settle();
  assert.deepEqual(asked[0], { verb: 'extend_video', args: { prompt: 'Il se retourne.', intention: INTENTION, duration: 2, workflow: 'ltx-25', source: { output: id(1) } }, size: FILM, place: placeOf(f, 1, 5) });
  // Without it, nothing is named: the server chooses, as for any creation.
  const g = await setup({ create: wanted => (asked.push(structuredClone(wanted)), new Promise(() => {})) }).open();
  g.lanes()[0].onclick({ clientX: 300, target: g.lanes()[0] });
  g.write(0, 'La brume se lève.');
  void g.make(0, { all: true });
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
  // One line for it, one text: « 2 × 05.50 s »; the button counts each part. (0.6.600) One take to create for the
  // panel of creation, its two parts; « Créer » there makes them one after the other.
  assert.deepEqual([f.states(), f.element(0).to, f.element(0).parts], [[['↳ Suite de la 7', '', '']], 11, 2]);
  f.write(0, 'Il marche vers la mer.');
  assert.equal(f.ui.toCreate(), 2);
  void f.make(0);
  await settle();
  // The first part: a continuation of the video, half of it, asked to LTX 2.5.
  assert.deepEqual(asked[0], { verb: 'extend_video', args: { prompt: 'Il marche vers la mer.', intention: INTENTION, duration: 5.5, workflow: 'ltx-25', source: { output: id(7) } }, size: FILM, place: placeOf(f, 1, 5) });
  assert.deepEqual([f.ui.series(), f.names()], [{ stage: 'running', done: 0, total: 2 }, ['Prise 7', 'En cours']]);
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
  assert.deepEqual([f.states().map(said => said.slice(0, 2)), f.element(0).parts, f.ui.series()], [
    [['↳ Suite de la 60', 'En cours']],
    1,
    { stage: 'running', done: 1, total: 2 },
  ]);
  assert.deepEqual(asked[1].args, { prompt: 'Il marche vers la mer.', intention: INTENTION, duration: 5.5, workflow: 'ltx-25', source: { output: id(60) } });
  assert.deepEqual(asked[1].place, placeOf(f, 2, 10.5));
  f.runs.push(made(61, 384, { continuation: { overlapFrames: 9, sourceFrames: 252, newFrames: 132 } }));
  answers[1].resolve(f.runs.at(-1));
  await settle();
  await settle();
  assert.deepEqual(
    [f.names(), f.todos().length, f.ui.state().filling, f.ui.state().montage.plans.map(plan => [plan.from, plan.to])],
    [['Prise 7', 'Prise 60', 'Prise 61'], 0, null, [[0, 5], [5, 10.5], [10.5, 16]]],
  );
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
  // (22/12/2026, maquette) Rien au repos : la piste des images vient avec l'image qu'on porte.
  assert.equal(find(f.root, 'montage-photos').length, 0);
  // Its empty places: the end of the suite (a suite has no start photo), the start and the end of the other, and a place
  // at the end of the bobine to begin a new take; a clip carried has none.
  carry(2);
  assert.deepEqual(find(f.root, 'is-slot').filter(item => item.dataset.plan).map(item => [item.className, item.dataset.plan]), [
    ['montage-photo is-end is-slot', suite],
    ['montage-photo is-start is-slot', drawn],
    ['montage-photo is-end is-slot', drawn],
  ]);
  assert.deepEqual([f.photos().dataset.carrying, f.get('is-new').map(item => item.style.left)], ['true', ['calc(55% + 2px)']]);
  assert.equal(f.get('is-new')[0].attributes['aria-label'], 'Une nouvelle prise, qui part de cette image, à la fin de la bobine');
  f.get('montage-take')[2].ondragend();
  carry(0);
  assert.deepEqual([find(f.root, 'montage-photos').length, f.get('is-new').length], [0, 0]);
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
  put(find(f.photos(), 'montage-photo').find(pin => pin.dataset.plan === drawn && pin.className === 'montage-photo is-start'), 'replaced');
  assert.deepEqual(photosOf()[2], [id(6), null]);
  // On the place at the end of the bobine: a new take, which starts on it.
  carry(2);
  put(f.get('is-new')[0], 'new');
  assert.deepEqual(f.ui.state().montage.plans.at(-1), { id: f.ui.state().chosen, kind: 'video', todo: { prompt: '' }, from: 0, to: 5, frame: 'fit', volume: 1, at: 11, photos: { start: { conversationId: C, runId: id(3), output: 0 } } });
  // Nothing carried, nothing laid.
  carry(2);
  const left = slot(drawn, 'end');
  f.get('montage-take')[2].ondragend();
  left.ondrop({ ...event(0), stopPropagation() {} });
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
  // (0.6.600) « Créer » of the panel of creation of the Studio for every take to create (createElement, `all`); the
  // Studio draws its « Pause » and « Arrêter » (tests/studio.mjs).
  const { f, asked, foreseen, answers } = await series();
  // Its model asked to the server once for each kind of take, never for its text: here the first, from a
  // photo to a photo (the second goes on from it: asked once the first is made).
  const shape = { prompt: 'Prise.', intention: INTENTION, duration: 5, format: '16:9', start_image: { output: id(3) }, end_image: { output: id(5) } };
  assert.deepEqual(foreseen, [{ verb: 'create_video', args: shape, size: FILM }]);
  assert.deepEqual(f.models(), ['LTX 2.5', '']);
  assert.deepEqual([f.ui.toCreate(), f.ui.series(), asked.length], [2, null, 0]);
  void f.make(0, { all: true });
  await settle();
  // The first is asked as a hand asks it; the second waits its turn.
  assert.deepEqual(asked.map(item => item.wanted), [{ ...foreseen[0], args: { ...foreseen[0].args, prompt: 'Il lève les yeux.' }, place: placeOf(f, 0) }]);
  assert.deepEqual([f.names(), f.states().map(said => said[1]), f.ui.series()], [
    ['En cours', 'En attente'],
    ['En cours', 'En attente'],
    { stage: 'running', done: 0, total: 2 },
  ]);
  // Nothing else is offered meanwhile, not even the small bar of the take being made.
  assert.deepEqual([f.ui.state().chosen, f.get('montage-pop').length], [f.ui.state().montage.plans[0].id, 0]);
  // (0.6.604, l'atelier, étape 4) No « Exporter » any more.
  assert.deepEqual([f.get('bobine-titre')[0].disabled, f.get('montage-format')[0].disabled], [true, true]);
  // Its progress: in the button, which fills (half of the first of two: a quarter). (0.6.200) « En cours » alone on
  // the take and in its line: the figure once. (0.6.600) The bar of its take fills.
  asked[0].hooks.onProgress('Étape 4 sur 8', 0.5);
  assert.deepEqual(
    [f.names()[0], f.states()[0][1], find(f.plans()[0], 'studio-en-cours')[0].vu.fraction],
    ['En cours', 'En cours', 0.5],
  );
  f.plans()[1].onkeydown({ key: 'Delete' });
  assert.deepEqual([f.plans().length, f.notices.at(-1)], [2, 'Des prises sont en cours de création : attendez la fin, ou arrêtez.']);
  // The first made: the second is asked in its turn, from the last image of the first.
  f.runs.push(made(50, 121));
  answers[0].resolve(f.runs.at(-1));
  await settle();
  await settle();
  // (0.6.152) As a continuation of it that arrives on its photo.
  assert.deepEqual([asked[1].wanted.verb, asked[1].wanted.args], ['extend_video', { prompt: 'Il regarde la mer.', intention: INTENTION, duration: 2, end_image: { output: id(6) }, source: { output: id(50) } }]);
  assert.deepEqual([f.names(), f.states().map(said => said[1]), f.ui.series()], [
    ['Prise 50', 'En cours'],
    ['En cours'],
    { stage: 'running', done: 1, total: 2 },
  ]);
  // The second made: all of it is made; « Exporter » and the fil are back. (0.6.604) The fil: no « Exporter » any more.
  f.runs.push(made(51, 49));
  answers[1].resolve(f.runs.at(-1));
  await settle();
  await settle();
  assert.deepEqual([f.ui.state().filling, f.ui.series(), f.todos().length, f.ui.toCreate()], [null, null, 0, 0]);
  assert.deepEqual([f.get('bobine-titre')[0].disabled, f.names()], [false, ['Prise 50', 'Prise 51']]);
});

test('the creation is paused after the take being made, stopped at once, and ends on a refusal (0.6.144, 0.6.148)', async () => {
  // (0.6.600) « Créer », « Pause : après cette prise », « Reprendre » and « Arrêter » are the Studio's: what they ask
  // the
  // Bobine (createElement, pauseSeries, resumeSeries, stopSeries).
  let { f, asked, answers } = await series();
  void f.make(0, { all: true });
  await settle();
  // Pause asked: the take being made goes to its end.
  f.ui.pauseSeries();
  assert.deepEqual([f.ui.series(), f.ui.state().filling.pausing], [{ stage: 'running', done: 0, total: 2 }, true]);
  f.runs.push(made(50, 121));
  answers[0].resolve(f.runs.at(-1));
  await settle();
  await settle();
  assert.deepEqual([asked.length, f.ui.series()], [1, { stage: 'paused', done: 1, total: 2 }]);
  assert.deepEqual(f.states().map(said => said[1]), ['En attente']);
  // In pause the bobine is still the one being created.
  f.plans()[1].onkeydown({ key: 'Delete' });
  assert.equal(f.notices.at(-1), 'La création est en pause : reprenez-la ou arrêtez-la avant de modifier la bobine.');
  // « Reprendre »: the second, in its turn. Stopped: the creation is stopped on the card, nothing is said to have failed.
  f.ui.resumeSeries();
  await settle();
  assert.deepEqual([asked.length, f.ui.series()], [2, { stage: 'running', done: 1, total: 2 }]);
  f.ui.stopSeries();
  assert.equal(f.halted(), 1);
  answers[1].reject(new Error('Génération arrêtée.'));
  await settle();
  await settle();
  assert.deepEqual(
    [f.ui.state().filling, f.ui.state().failed.size, f.names(), f.states().map(said => said[2]), f.ui.toCreate()],
    [null, 0, ['Prise 50', '↳ Suite'], [''], 1],
  );
  // Stopped while in pause: nothing to stop on the card, the creation ends there.
  ({ f, asked, answers } = await series());
  void f.make(0, { all: true });
  await settle();
  f.ui.pauseSeries();
  f.runs.push(made(50, 121));
  answers[0].resolve(f.runs.at(-1));
  await settle();
  await settle();
  f.ui.stopSeries();
  assert.deepEqual([f.halted(), asked.length, f.ui.state().filling, f.ui.toCreate()], [0, 1, null, 1]);
  // Refused by the engine: said in its line, and the take after it is not asked.
  ({ f, asked, answers } = await series());
  void f.make(0, { all: true });
  await settle();
  answers[0].reject(new Error('Mémoire vidéo insuffisante.'));
  await settle();
  await settle();
  assert.deepEqual(
    [asked.length, f.ui.state().filling, f.names(), f.ui.toCreate()],
    [1, null, ['Échec', '↳ Suite'], 2],
  );
  assert.deepEqual(f.states().map(said => [said[1], said[2]]), [['Échec', 'Mémoire vidéo insuffisante.'], ['', '']]);
  // A bobine is not taken out under a take being created: its take would have no bobine to go to.
  void f.make(0, { all: true });
  await settle();
  f.pick('remove');
  f.get('bobine-ask-go')[0].onclick();
  await settle();
  assert.deepEqual([f.notices.at(-1), f.calls.some(call => call.route === 'montages/remove')], ['Une prise est en cours de création : attendez sa fin, ou arrêtez-la.', false]);
  // Leaving the page ends a creation in pause.
  ({ f, answers } = await series());
  void f.make(0, { all: true });
  await settle();
  f.ui.pauseSeries();
  f.runs.push(made(50, 121));
  answers[0].resolve(f.runs.at(-1));
  await settle();
  await settle();
  await f.ui.leave();
  assert.equal(f.ui.state().filling, null);
});

test('what cannot be created is said in its line and left aside, and what goes on from it with it (0.6.144, 0.6.148)', async () => {
  // (0.6.600) Said under the prompt of the panel of creation of the Studio once « Créer » is pressed there for it
  // (element.failed); nothing is made.
  // The first without its text, the second going on from it: nothing to create.
  let { f, asked } = await series({ texts: ['', 'Il regarde la mer.'] });
  assert.equal(f.ui.toCreate(), 0);
  await f.make(1);
  assert.deepEqual([f.states().map(said => said[2]), f.ui.state().filling, asked.length], [
    ['', 'Elle continue la prise d’avant, qui ne peut pas être créée.'],
    null,
    0,
  ]);
  // The model of the first is not on this computer: its name in amber in its line, said once above the
  // button (capture 89); the second, which goes on from it, is left aside with it. (0.6.600) Its model on its take; the
  // Studio offers its download.
  ({ f, asked } = await series({ times: { workflowName: 'LTX 2.5', missing: true } }));
  assert.deepEqual([f.models(), f.ui.toCreate()], [['LTX 2.5', ''], 0]);
  await f.make(0);
  // (0.6.600) Named, as « À créer » named it above its button.
  assert.deepEqual([f.states()[0][2], asked.length], ['LTX 2.5 n’est pas sur cet ordinateur.', 0]);
  await f.ui.createAll();
  assert.equal(f.ui.state().filling, null);
  // The server cannot say (its engine busy): no model said, the takes can be created all the same.
  ({ f } = await series({ times: new Error('Le serveur ne répond pas.') }));
  assert.deepEqual([f.models(), f.ui.toCreate()], [['', ''], 2]);
  // One take ready, one left aside without its text.
  ({ f } = await series({ texts: ['Il lève les yeux.', ''] }));
  assert.deepEqual([f.ui.toCreate(), f.states().map(said => said[2])], [1, ['', '']]);
});

// (0.6.600) « Créer » pressed in the panel for a suite whose take before cannot be created says why, as « À créer » did.
test('(0.6.600) a suite of a take that cannot be created says why when « Créer » is pressed', async () => {
  const { f, asked } = await series({ times: { workflowName: 'LTX 2.5', missing: true } });
  await f.make(1);
  assert.deepEqual(
    [f.states()[1][2], asked.length],
    ['Elle continue la prise d’avant, qui ne peut pas être créée.', 0],
  );
});

// (0.6.146) What Moodix AI is asked to write, each request answered by hand: [{ wanted, signal, resolve, reject }].
function pen() {
  const pens = [];
  return {
    pens,
    write: (wanted, { signal }) => new Promise((resolve, reject) => pens.push({ wanted: structuredClone(wanted), signal, resolve, reject })),
  };
}

test('(0.6.710: no button any more, askAgent) the Éclipse has Moodix AI write the takes to create that have no text, from their photos; nothing is made (0.6.146, 0.6.148)', async () => {
  // (His words of 20/11: he lays photos, « et le modèle s'occupe de combler les trous ». In the Bobine
  // the Éclipse is the third part of the button of « À créer ».) (0.6.600) In the fil, beside the request to Moodix AI.
  let { pens, write } = pen();
  let { f, asked } = await series({ texts: ['', ''], write });
  void f.ui.askAgent();
  await settle();
  // The first: from its photo to its photo, for its length.
  assert.deepEqual(pens[0].wanted, { verb: 'create_video', seconds: 5, start: { output: id(3) }, end: { output: id(5) } });
  // (0.6.153, capture 86: in its field, its model still at the right of its line.) (0.6.600) On its take, its model
  // still on it; the panel of creation is told it.
  assert.deepEqual(
    [f.names(), f.plans()[0].className, f.models()[0], f.states()[0][1]],
    [['Moodix AI écrit', '↳ Suite'], 'montage-piece is-todo is-writing', 'LTX 2.5', 'Moodix AI écrit'],
  );
  // At work: it says so; nothing else is offered meanwhile.
  assert.equal(f.get('bobine-titre')[0].disabled, true);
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
  assert.deepEqual(
    [f.todos().map(plan => plan.todo.prompt), f.saves().at(-1).body.montage.plans[1].todo.prompt],
    [['An old fisherman lifts his eyes.', 'He looks at the sea.'], 'He looks at the sea.'],
  );
  assert.deepEqual(
    [f.ui.state().writing, asked.length, f.ui.toCreate()],
    [null, 0, 2],
  );
  // What the user wrote is left as it is: only the take without text is written, the other is its story before.
  ({ pens, write } = pen());
  ({ f } = await series({ texts: ['Il lève les yeux.', ''], write }));
  void f.ui.askAgent();
  await settle();
  assert.deepEqual([pens.length, pens[0].wanted.previous], [1, 'Il lève les yeux.']);
  pens[0].resolve({ prompt: 'He looks at the sea.' });
  for (let turn = 0; turn < 4; turn++) await settle();
  assert.deepEqual(f.ui.state().montage.plans.map(plan => plan.todo.prompt), ['Il lève les yeux.', 'He looks at the sea.']);
  // Every take written already: nothing for it to do.
  ({ pens, write } = pen());
  ({ f } = await series({ write }));
  await f.ui.askAgent();
  assert.equal(pens.length, 0);
});

test('what Moodix AI cannot write is said; its writing is stopped at once, and ends with the page (0.6.146, 0.6.148)', async () => {
  // Refused (a chat model that does not see images): said with the take, which is left to the user.
  let { pens, write } = pen();
  let { f } = await series({ texts: ['', ''], write });
  void f.ui.askAgent();
  await settle();
  pens[0].reject(new Error('Ce modèle de chat ne voit pas les images : écrivez vous-même ce qui se passe dans cette prise.'));
  for (let turn = 0; turn < 3; turn++) await settle();
  assert.deepEqual([[f.ui.state().status], pens.length, f.ui.state().writing], [['Prise de 00.00 à 05.00 non écrite : Ce modèle de chat ne voit pas les images : écrivez vous-même ce qui se passe dans cette prise.'], 1, null]);
  assert.deepEqual(f.ui.state().montage.plans.map(plan => plan.todo.prompt), ['', '']);
  // An answer with nothing in it is no text.
  void f.ui.askAgent();
  await settle();
  pens[1].resolve({ prompt: '   ' });
  for (let turn = 0; turn < 3; turn++) await settle();
  assert.deepEqual([f.ui.state().status], ['Prise de 00.00 à 05.00 non écrite : Moodix AI n’a rien écrit.']);
  // « Arrêter » while the second is written: (0.6.600) set aside below, the page has none any more.
  // Leaving the page lets its request go; its answer, late, writes nothing.
  ({ pens, write } = pen());
  ({ f } = await series({ texts: ['', ''], write }));
  void f.ui.askAgent();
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
  void g.ui.askAgent();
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
  void f.ui.askAgent();
  for (let turn = 0; turn < 4; turn++) await settle();
  assert.deepEqual([pens.length, [f.ui.state().status], f.ui.state().writing], [0, ['Moodix AI n’a rien à regarder : posez une image de début ou de fin, ou écrivez vous-même.'], null]);
});

// (0.6.600) No « À créer » any more: its wand (« Enrichir » in mode, until Échap), the line of a take Moodix AI writes
// with « Arrêter » at its left, and the download of a model missing from its button (« Télécharger · 20,0 Go », its
// licence, the engine of a new installation) are gone with it. The download is the Studio’s (tests/studio.mjs).

test('a line of « À créer » and its take on the track light up together; a click on one brings the other in view (0.6.153)', async () => {
  // (Capture 78.) (0.6.600) No line any more: the take to create, its images drawn in it, lights up under the pointer;
  // a click chooses it, told to the panel of creation of the Studio.
  const f = await setup({ extra: photos(), create: async () => null }).open();
  lay(f);
  const lit = at => [
    f.plans()[at].dataset.linked,
  ];
  // The take under the pointer: it is lit.
  f.plans()[0].onpointerenter();
  assert.deepEqual(lit(0), ['true']);
  // Lit still when the timeline is drawn again under the pointer (a change of the bobine).
  f.root.onkeydown({ key: 'Home', target: { tagName: 'DIV' }, preventDefault() {} });
  f.kind('Images');
  assert.deepEqual(lit(0), ['true']);
  f.plans()[0].onpointerleave();
  assert.deepEqual(lit(0), ['false']);
  f.plans()[0].onclick();
  assert.deepEqual(
    [f.ui.state().chosen, f.told.at(-1)],
    [f.ui.state().montage.plans[0].id, f.ui.state().montage.plans[0].id],
  );
});

test('(0.6.623) takes chosen in the Archives go at the end of the bobine, in one step; never an object', async () => {
  const f = await setup({ width: 2000 }).open();
  const [clip, , image, sound] = f.runs,
    object = take(9, 'object'),
    // The second take of a run of two (a batch, as the Archives give it): that one, not the first.
    batch = { ...take(8, 'image'), outputs: [{ take: 7 }, { take: 8, thumbUrl: '/thumb/8' }], outputIndex: 1 };
  f.ui.bring([clip, object, image, sound, batch]);
  await f.later();
  const { montage, past } = f.ui.state();
  assert.deepEqual(montage.plans.map(plan => [plan.source.runId, plan.source.output, plan.kind]), [
    [clip.id, 0, 'video'],
    [image.id, 0, 'image'],
    [batch.id, 1, 'image'],
  ]);
  assert.deepEqual(montage.sounds.map(item => item.source.runId), [sound.id]);
  assert.equal(past, 1, 'one step of « Annuler »');
  assert.equal(f.saves().length, 1, 'kept');
  // Only objects: nothing laid, nothing to say.
  const said = f.notices.length;
  f.ui.bring([object]);
  await f.later();
  assert.deepEqual([f.ui.state().montage.plans.length, f.notices.length], [3, said]);
});

// ---- 0.6.154, lot 5 de la Bobine : Annuler, Rétablir, Enregistrer, Exporter à deux choix ----------------

test('« Annuler » and « Rétablir » in the fil, Ctrl+Z and Ctrl+Maj+Z: each gesture is one step (0.6.154)', async () => {
  // (Maquette : « à droite Annuler, Rétablir (Ctrl+Z, Ctrl+Maj+Z) ».)
  const f = await setup({ width: 2000 }).open();
  const [undo, redo] = f.get('bobine-undo'),
    names = () => f.names(),
    step = () => [f.ui.state().past, f.ui.state().future];
  assert.deepEqual([undo.attributes['aria-label'], redo.attributes['aria-label'], redo.className, undo.disabled, redo.disabled], ['Annuler (Ctrl+Z)', 'Rétablir (Ctrl+Maj+Z)', 'bouton-icone bobine-undo', true, true]);
  // Two takes laid: two steps.
  for (const at of [0, 1]) f.get('montage-take')[at].ondblclick();
  assert.deepEqual([names(), step(), f.get('bobine-undo')[0].disabled], [['Prise 1', 'Prise 2'], [2, 0], false]);
  // A drag, however many moves it makes: one step.
  f.press(f.plans()[0], 100);
  for (const x of [200, 400, 700]) f.pointer.move(x);
  f.pointer.up();
  assert.deepEqual([names(), step()], [['Prise 2', 'Prise 1'], [3, 0]]);
  f.get('bobine-undo')[0].onclick();
  assert.deepEqual([names(), step(), f.get('bobine-undo')[1].disabled], [['Prise 1', 'Prise 2'], [2, 1], false]);
  // The keys, heard by the page; Ctrl+Y does again too.
  f.pageKey('z', { ctrlKey: true });
  assert.deepEqual([names(), step()], [['Prise 1'], [1, 2]]);
  f.pageKey('Z', { ctrlKey: true, shiftKey: true });
  assert.deepEqual([names(), step()], [['Prise 1', 'Prise 2'], [2, 1]]);
  f.pageKey('y', { ctrlKey: true });
  assert.deepEqual([names(), step(), f.get('bobine-undo')[1].disabled], [['Prise 2', 'Prise 1'], [3, 0], true]);
  // Kept a moment later, as any change.
  await f.later();
  assert.deepEqual(f.saves().at(-1).body.montage.plans.map(plan => plan.source.runId), [id(2), id(1)]);
  // Not in a field being typed in, nor with Alt, nor on another page.
  f.pageKey('z', { ctrlKey: true, target: { tagName: 'INPUT' } });
  f.pageKey('z', { ctrlKey: true, altKey: true });
  f.pageKey('z', {});
  shown.body = { dataset: { view: 'chat' } };
  try {
    f.pageKey('z', { ctrlKey: true });
  } finally {
    delete shown.body;
  }
  assert.deepEqual(step(), [3, 0]);
  // Something new after a step undone: what was undone cannot come back.
  f.get('bobine-undo')[0].onclick();
  f.get('montage-take')[2].ondblclick();
  assert.deepEqual([step(), f.get('bobine-undo')[1].disabled], [[3, 0], true]);
  // Another bobine: nothing to undo there.
  f.pick('new');
  await settle();
  assert.deepEqual([step(), f.get('bobine-undo')[0].disabled], [[0, 0], true]);
});

test('a text typed in a row is one step, a pause makes another; the volume slid is one (0.6.154)', async () => {
  const f = await setup().open();
  f.get('montage-take')[0].ondblclick();
  f.lanes()[0].onclick({ clientX: 800, target: f.lanes()[0] });
  const before = f.ui.state().past;
  // (0.6.600) Its text typed in the panel of creation of the Studio (editElement).
  assert.equal(f.todos().length, 1, 'a take to create, laid by a click');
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
  void f.make(0, { all: true });
  await settle();
  // While takes are made: greyed, and refused by the keys with the reason.
  assert.deepEqual(f.get('bobine-undo').map(control => control.disabled), [true, true]);
  f.pageKey('z', { ctrlKey: true });
  assert.equal(f.notices.at(-1), 'Des prises sont en cours de création : attendez la fin, ou arrêtez.');
  for (const [at, n, frames] of [[0, 50, 121], [1, 51, 49]]) {
    f.runs.push(made(n, frames));
    answers[at].resolve(f.runs.at(-1));
    await settle();
    await settle();
  }
  assert.deepEqual([f.names(), f.get('bobine-undo')[0].disabled], [['Prise 50', 'Prise 51'], false]);
  // Each take made, one step: the last one is to create again, then the first.
  f.ui.undo();
  assert.deepEqual([f.names()[0], f.ui.state().montage.plans[1].todo?.prompt], ['Prise 50', 'Il regarde la mer, au loin.']);
  f.ui.undo();
  assert.equal(f.ui.state().montage.plans[0].todo?.prompt, 'Il lève les yeux.');
  assert.ok(f.said('library-number-text').includes('50'), 'the take made stays in « Prises »');
  f.ui.redo();
  f.ui.redo();
  assert.deepEqual(f.names(), ['Prise 50', 'Prise 51']);
});

test('(0.6.154, 0.6.604) each change kept puts the same bobine in the Archives and asks for its files', async () => {
  // (Capture 90: « Enregistrer range la bobine dans les Archives, comme une bobine qu'on rouvre, pas comme
  // un film. ») (0.6.604, l'atelier, étape 4: « garde-le, mais automatique. À la fin de chaque action de l'utilisateur
  // et de Moodix AI. Toujours la même bobine dans les Archives ».) No « Enregistrer » any more, nor its point: each
  // change kept puts the bobine there, under its own id, then asks the server to make its files again, once.
  const f = await setup().open(),
    sent = () => f.saves().map(call => [call.body.montage.id, call.body.montage.plans.length, call.body.archive]),
    files = () => f.calls.filter(call => call.route === 'montages/autoexport').map(call => call.body);
  f.get('montage-take')[0].ondblclick();
  await f.later();
  const bobine = { id: f.ui.state().montage.id };
  // Its files asked once it is kept, never waited for: nothing said.
  assert.deepEqual(
    [sent(), files(), f.calls.at(-1).route, [f.ui.state().status]],
    [[[bobine.id, 1, true]], [bobine], 'montages/autoexport', ['']],
  );
  // Another change: the same bobine there again, its files asked again.
  f.get('montage-take')[1].ondblclick();
  await f.later();
  assert.deepEqual([sent(), files()], [[[bobine.id, 1, true], [bobine.id, 2, true]], [bobine, bobine]]);
  // Nothing left on it: kept, not put in the Archives; its files asked all the same.
  f.ui.undo();
  f.ui.undo();
  await f.later();
  assert.deepEqual(
    [sent().at(-1), 'archive' in f.saves().at(-1).body, files().length],
    [[bobine.id, 0, undefined], false, 3],
  );
  // Refused: said, and kept on its own again a moment later, for the Archives still; no file asked of what is not kept.
  const failing = await setup({ fail: { 'montages/save': 'Disque plein.' } }).open();
  failing.get('montage-take')[0].ondblclick();
  await failing.later();
  assert.deepEqual([failing.ui.state().status, failing.notices.at(-1)], ['Non gardée : Disque plein.', 'Non gardée : Disque plein.']);
  await failing.later();
  assert.deepEqual(
    [failing.saves().map(call => call.body.archive), failing.calls.some(call => call.route === 'montages/autoexport')],
    [[true, true], false],
  );
  // Its files refused by the server: nothing said, the bobine kept all the same.
  const refused = await setup({ fail: { 'montages/autoexport': 'Le serveur redémarre.' } }).open();
  refused.get('montage-take')[0].ondblclick();
  await refused.later();
  assert.deepEqual(
    [refused.saves().length, refused.ui.state().stored, [refused.ui.state().status], refused.notices],
    [1, true, [''], []],
  );
});

test('(0.6.154, 0.6.604) a bobine opened from the Archives: what is there is never sent back', async () => {
  // (0.6.604, l'atelier, étape 4) No point on « Enregistrer » any more to say whether it is the one in the Archives:
  // its change kept is put there in its place, under its own id.
  const plan = { id: id(901), at: 0, kind: 'video', source: { conversationId: C, runId: id(1), output: 0 }, from: 0, to: 5, frame: 'fit', volume: 1 },
    body = { name: 'Le renard', format: '16:9', width: 1344, height: 768, fps: 24, plans: [plan], sounds: [] },
    stored = { schemaVersion: 1, id: id(900), ...body, archived: { at: '2026-11-20T03:00:00.000Z', ...body } },
    other = { ...stored, id: id(910), name: 'Le phare', archived: { ...stored.archived, plans: [] } };
  const f = await setup({ stored: [stored, other] }).open();
  assert.deepEqual([f.ui.state().montage.id, 'archived' in f.ui.state().montage], [id(900), false]);
  f.get('montage-take')[1].ondblclick();
  await f.later();
  assert.equal('archived' in f.saves().at(-1).body.montage, false);
  assert.deepEqual([f.saves().at(-1).body.montage.id, f.saves().at(-1).body.archive], [id(900), true]);
  // Another one, changed since it was put there: its point; nothing of the one before to undo. (0.6.604) No point.
  f.pick(id(910));
  await settle();
  await settle();
  assert.deepEqual([f.ui.state().montage.id, f.ui.state().past], [id(910), 0]);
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

// (0.6.604, l'atelier, étape 4) « Exporter » and its menu are gone (« Un seul fichier », « Un fichier par prise »,
// where each goes, Échap, greyed with its reason, what it said a few seconds): the server makes the files of the
// bobine after each change kept (above). Nothing on the page asks for exportTakes any more.

test('(0.6.154, 0.6.604) while takes are to create, no film is asked', async () => {
  // (Capture 91 : « 2 prises sont encore à créer ».) (0.6.604) No « Un seul fichier » greyed any more: the film of the
  // API (exportFilm) still waits for them.
  const f = await setup({ extra: photos() }).open();
  f.get('montage-take')[0].ondblclick();
  lay(f);
  await f.ui.exportFilm();
  assert.equal(f.calls.some(call => call.route === 'montages/export'), false);
});

test('the texts Moodix AI writes at once are one step of « Annuler » (0.6.154)', async () => {
  const { pens, write } = pen();
  const { f } = await series({ texts: ['', ''], write });
  // (0.6.600) The Éclipse of the fil.
  void f.ui.askAgent();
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

test('« Annuler » after « Renommer »: the band says the name of before (0.6.154)', async () => {
  // (Seen in the real page, 20/11: Ctrl+Z gave the name back, the fil still said the new one.)
  const f = await setup().open();
  f.get('montage-take')[0].ondblclick();
  f.pick('rename');
  Object.assign(f.get('bobine-name')[0], { value: 'Le renard en hiver' }).onkeydown({ key: 'Enter' });
  const named = () => f.said('bobine-nom')[0];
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
  // (0.6.600) « Créer » of the panel of creation for every take to create (createElement, `all`); its stop, the
  // Studio's
  // « Arrêter » (stopSeries).
  const { pens, write } = pen();
  const { f, asked, answers } = await series({ texts: ['Il lève les yeux.', ''], write });
  assert.deepEqual([f.ui.toCreate(), f.states().map(said => said[2])], [2, ['', '']]);
  void f.make(0, { all: true });
  await settle();
  assert.equal(asked.length, 1);
  f.runs.push(made(50, 121));
  answers[0].resolve(f.runs.at(-1));
  await settle();
  await settle();
  // Its turn: Moodix AI writes it from what it starts and arrives on, « MOODIX AI ÉCRIT » in its line; nothing is made meanwhile.
  assert.deepEqual([pens.length, pens[0].wanted, f.states()[0][1], asked.length, f.ui.series()], [
    1,
    {
      verb: 'extend_video',
      seconds: 2,
      start: { output: id(50), frame: 'last' },
      end: { output: id(6) },
      previous: 'Prise 50',
    },
    'Moodix AI écrit',
    1,
    { stage: 'running', done: 1, total: 2 },
  ]);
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
  assert.equal(g.ui.toCreate(), 2);
  void g.make(0, { all: true });
  await settle();
  tips[0].reject(new Error('Le modèle de chat ne répond pas.'));
  await settle();
  await settle();
  assert.deepEqual([g.ui.state().filling, g.states()[0], g.ui.state().writing], [
    null,
    ['↳ Début de la bobine', 'Échec', 'Texte non écrit : Le modèle de chat ne répond pas.'],
    null,
  ]);
  // Stopped while it writes: let go at once, nothing made.
  const { pens: held, write: holds } = pen();
  const { f: h, asked: made2 } = await series({ texts: ['', ''], write: holds });
  void h.make(0, { all: true });
  await settle();
  h.ui.stopSeries();
  await settle();
  await settle();
  assert.deepEqual(
    [held[0].signal.aborted, h.ui.state().filling, h.ui.state().writing, made2.length, h.states()[0][2]],
    [true, null, null, 0, ''],
  );
  // Nothing to look at (a take drawn, without photo): not counted; without Moodix AI at hand, those without text neither.
  const { pens: none, write: blind } = pen();
  const k = await setup({ write: blind, create: async () => null }).open();
  k.lanes()[0].onclick({ clientX: 300, target: k.lanes()[0] });
  assert.deepEqual([k.ui.toCreate(), none.length], [0, 0]);
  const { f: m } = await series({ texts: ['Il lève les yeux.', ''] });
  assert.equal(m.ui.toCreate(), 1);
});

test('the bar of a take to create never lies over its photos nor their places: centred, or in the take when it is narrow (0.6.155)', async () => {
  // (Captures 78, 84, 89, 91: the trash lay on the place of the start photo.) Measured on the page.
  const f = await setup({ extra: photos(), create: async () => null }).open();
  lay(f);
  const box = (left, width) => ({ left, right: left + width, width, top: 0, bottom: 30, height: 30 }),
    place = (pins, bar) => {
      // (Une image portée : sa piste est là, avec les places du plan.)
      f.photos();
      const pop = f.pop();
      Object.assign(pop, { isConnected: true, getBoundingClientRect: () => bar });
      find(f.photos(), 'montage-photo')
        .filter(pin => pin.dataset.plan === f.ui.state().chosen)
        .forEach((pin, at) => (pin.getBoundingClientRect = () => pins[at]));
    };
  // The second take chosen (5 s to 7 s): its bar centred over it, half its width kept inside the track.
  f.ui.select(f.ui.state().montage.plans[1].id);
  // (6 s of a timeline of 20; its trash and « Retirer l’image de fin », a rule between them.)
  assert.deepEqual([f.pop().style.left, f.pop().style['--half']], ['clamp(var(--half), 30%, calc(100% - var(--half)))', '42px']);
  // Wide: between its photos, as it is. Narrow: over a place of photo, it goes into the take.
  place([box(500, 64), box(636, 64)], box(580, 40));
  f.ui.fitBar();
  assert.equal(f.pop().dataset.inside, 'false');
  place([box(500, 64), box(560, 64)], box(580, 40));
  f.ui.fitBar();
  assert.equal(f.pop().dataset.inside, 'true');
});

test('an empty bobine: its ghost has its two places of photo while one is carried; a photo there makes it a take to create (0.6.157)', async () => {
  // (Capture 71: « sur la piste Prises, une prise fantôme de 5 s en pointillés, avec un « + » qui respire,
  // et ses deux emplacements de photo vides ».)
  const f = await setup().open();
  const slots = () => find(f.photos(), 'is-ghost');
  assert.equal(find(f.root, 'montage-photos').length, 0, 'au repos, pas de piste des images');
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
  // (0.6.600) Said to the panel of creation once « Créer » is pressed there for it; nothing is made.
  assert.equal(f.ui.toCreate(), 0);
  await f.make(0);
  assert.deepEqual(
    [f.states().map(said => said[2]), f.ui.state().filling],
    [['La vidéo d’avant est coupée avant sa fin : rendez-lui sa fin, ou posez une image de début.'], null],
  );
});

// (0.6.600) The styles of the wand in hand (« Enrichir » in mode) are gone with it.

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
  // (0.6.600) « Créer » of the panel of creation for this take alone: its parts in a row (createElement).
  const said = (done, total) => ({ stage: 'running', done, total });
  assert.deepEqual([f.element(0).parts, f.ui.toCreate()], [2, 2]);
  void f.make(0);
  await settle();
  assert.deepEqual([asked[0].args.duration, f.ui.series()], [9.5, said(0, 2)]);
  // 9 s made (its file: 14 s with the video): 10 s are left, two parts of 5 s. The series has three.
  await answer(60, 336);
  assert.deepEqual([f.ui.series(), asked[1].args.duration, asked[1].args.source], [said(1, 3), 5, { output: id(60) }]);
  assert.deepEqual(f.ui.state().montage.plans.map(plan => [plan.at, plan.from, plan.to, Boolean(plan.todo)]), [[0, 0, 5, false], [5, 5, 14, false], [14, 0, 10, true]]);
  await answer(61, 456);
  assert.deepEqual([f.ui.series(), asked[2].args.duration, asked[2].args.source], [said(2, 3), 5, { output: id(61) }]);
  await answer(62, 576);
  assert.deepEqual([f.ui.state().filling, f.todos().length, f.ui.toCreate(), asked.length], [null, 0, 0, 3]);
  assert.deepEqual(f.ui.state().montage.plans.map(plan => [plan.from, plan.to, Boolean(plan.todo)]), [[0, 5, false], [5, 14, false], [14, 19, false], [19, 24, false]]);
});

test('a part made much longer than asked: the take is whole sooner, and the series goes on to the takes after it (0.6.160)', async () => {
  // (25 s in three parts, then a take of its own. The first part made 16 s long, the second ended the
  // take: the third, still counted, was asked of a take already whole, refused, and the take after it
  // never made.)
  const own = { id: id(953), at: 30, kind: 'video', todo: { prompt: 'La mer, au matin.' }, from: 0, to: 3, frame: 'fit', volume: 1 };
  const { f, asked, answer } = await parted(suiteOf(25, [own]));
  // (0.6.600) « Créer » of the panel for every take to create of the bobine.
  const said = (done, total) => ({ stage: 'running', done, total });
  assert.equal(f.ui.toCreate(), 4);
  void f.make(0, { all: true });
  await settle();
  await answer(60, 504);
  assert.deepEqual([f.ui.series(), asked[1].args.duration], [said(1, 3), 9]);
  await answer(61, 720);
  assert.deepEqual(
    [f.ui.series(), asked.length, asked[2].verb, asked[2].args.prompt],
    [said(2, 3), 3, 'create_video', 'La mer, au matin.'],
  );
  await answer(62, 72);
  assert.deepEqual([f.ui.state().filling, f.todos().length, [...f.ui.state().failed]], [null, 0, []]);
});

test('a model that makes next to nothing each time is not asked without end: the series stops at twice its length (0.6.160)', async () => {
  const { f, asked, answer } = await parted(suiteOf(19));
  void f.make(0);
  await settle();
  // Half a second each time, of 9,5 s asked: two parts foreseen, four made at most; what is left stays to create.
  for (let part = 0; part < 4; part++) await answer(60 + part, 120 + 12 * (part + 1));
  assert.deepEqual([asked.length, f.ui.state().filling, f.todos().length, f.ui.toCreate()], [4, null, 1, 2]);
});

test('leaving the page while Moodix AI writes a take of the series ends the series there, and its line says why (0.6.160)', async () => {
  // (Left while a take was made, the series goes on, the Studio keeping its conversation; left while
  // Moodix AI wrote one, it ended there without a word.)
  const { pens, write } = pen();
  const { f, asked } = await series({ texts: ['', 'Il regarde la mer.'], write });
  void f.make(0, { all: true });
  await settle();
  assert.deepEqual([pens.length, f.ui.state().writing.series], [1, true]);
  await f.ui.leave();
  for (let turn = 0; turn < 3; turn++) await settle();
  assert.deepEqual([pens[0].signal.aborted, f.ui.state().filling, f.ui.state().writing], [true, null, null]);
  pens[0].resolve({ prompt: 'Too late.' });
  for (let turn = 0; turn < 3; turn++) await settle();
  assert.deepEqual([asked.length, f.ui.state().montage.plans.map(plan => plan.todo.prompt)], [0, ['', 'Il regarde la mer.']]);
  // Back on the page: said in its line, as what stops a take is. « Créer » takes it up again. (0.6.600) Said to the
  // panel of creation.
  f.root = f.ui.desk();
  assert.deepEqual([f.states()[0], f.ui.toCreate()], [
    [
      '↳ Début de la bobine',
      'Échec',
      'Série arrêtée : vous avez quitté la Bobine pendant que Moodix AI écrivait cette prise.',
    ],
    2,
  ]);
  void f.make(0, { all: true });
  await settle();
  assert.deepEqual([pens.length, f.states()[0][2], f.states()[0][1]], [2, '', 'Moodix AI écrit']);
  // The texts the Éclipse asks for, let go with the page too, are no series: nothing is said of them.
  const { pens: others, write: eclipse } = pen();
  const { f: g } = await series({ texts: ['', ''], write: eclipse });
  void g.ui.askAgent();
  await settle();
  await g.ui.leave();
  assert.deepEqual([others[0].signal.aborted, [...g.ui.state().failed]], [true, []]);
});

test('another project chosen on the page while Moodix AI writes a take of a series: the series ends with its bobine (0.6.160)', async () => {
  // (A take being made keeps the Studio, and the bobine, in its project. While Moodix AI wrote one,
  // nothing did: its text was written in the bobine of the other project, kept there, its take asked there.)
  const { pens, write } = pen();
  const { f, asked } = await series({ texts: ['', 'Il regarde la mer.'], write });
  void f.make(0, { all: true });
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
  assert.deepEqual([f.saves().length, [f.ui.state().status]], [1, ['Non gardée : Disque plein.']]);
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
  assert.deepEqual([g.saves().length, g.kept.size, [g.ui.state().status]], [2, 1, ['']]);
  passing['montages/save'] = 'Disque plein.';
  g.get('montage-take')[1].ondblclick();
  await g.later();
  await g.later();
  assert.equal(g.saves().length, 4);
});

const RESTE = 'Moodix reste sur cette bobine : elle n’est pas enregistrée. Disque plein.';
test('what a bobine could not keep is not kept in the name of the one that takes its place (0.6.160)', async () => {
  const one = { schemaVersion: 1, id: id(900), name: 'Le renard', format: '16:9', width: 1344, height: 768, fps: 24, plans: [], sounds: [] },
    two = { ...one, id: id(910), name: 'Le phare' };
  // (24/12) Another one asked: the page stays on this one. Once there is room, the same click keeps it and opens the
  // other, as the disk has it: nothing of that one is to keep.
  const fail = { 'montages/save': 'Disque plein.' };
  const f = await setup({ stored: [one, two], fail }).open();
  f.get('montage-take')[0].ondblclick();
  await f.later();
  f.pick(id(910));
  for (let turn = 0; turn < 4; turn++) await settle();
  assert.deepEqual([f.ui.state().montage.id, f.saves().length, f.notices.at(-1)], [id(900), 2, RESTE]);
  // (24/12) La fenêtre qu'on ferme le demande tant qu'elle n'est pas gardée.
  assert.equal(f.ui.refusee(), true);
  delete fail['montages/save'];
  f.pick(id(910));
  for (let turn = 0; turn < 4; turn++) await settle();
  assert.deepEqual([f.ui.state().montage.id, f.ui.refusee()], [id(910), false]);
  await f.later();
  await f.ui.leave();
  assert.deepEqual(f.saves().map(call => call.body.montage.id), [id(900), id(900), id(900)]);
  assert.deepEqual([f.kept.get(id(900)).plans.length, f.kept.get(id(910)).plans.length], [1, 0]);
  // A new one, never kept, taken out: no empty bobine is kept in its place.
  const refused = { 'montages/save': 'Disque plein.' };
  const g = await setup({ fail: refused }).open();
  g.get('montage-take')[0].ondblclick();
  await g.later();
  g.pick('remove');
  g.get('bobine-ask-go')[0].onclick();
  for (let turn = 0; turn < 4; turn++) await settle();
  // (0.6.939) What it could not keep said first by the notice of the page, then its setting aside.
  assert.deepEqual([g.notices, g.ui.state().montage.plans.length], [['Non gardée : Disque plein.', 'Bobine mise à la corbeille.'], 0]);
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
  assert.deepEqual([h.ui.state().montage.plans.length, h.notices.at(-1)], [1, RESTE]);
  delete again['montages/save'];
  h.pick('new');
  for (let turn = 0; turn < 4; turn++) await settle();
  assert.equal(h.ui.state().montage.plans.length, 0);
  await h.later();
  await h.ui.leave();
  assert.deepEqual([...h.kept.values()].map(montage => montage.plans.length), [1]);
  // And the refusals of the one before are forgotten with it (set aside here): the new one is tried again on its own too.
  const k = await setup({ fail: { 'montages/save': 'Disque plein.' } }).open();
  k.get('montage-take')[0].ondblclick();
  await k.later();
  k.pick('remove');
  k.get('bobine-ask-go')[0].onclick();
  for (let turn = 0; turn < 4; turn++) await settle();
  assert.equal(k.saves().length, 1);
  k.get('montage-take')[0].ondblclick();
  await k.later();
  await k.later();
  assert.equal(k.saves().length, 3);
});

const tours = async (nombre = 8) => {
  for (let tour = 0; tour < nombre; tour++) await settle();
};
/** « Une » ouverte, une prise posée que le disque plein refuse ; « Deux » à côté. */
async function refusee(options = {}) {
  const fail = {},
    f = await setup({ stored: [{ ...VIDE, id: id(900), name: 'Une', updatedAt: '2026-11-20T03:00:00.000Z' }, { ...VIDE, id: id(910), name: 'Deux', updatedAt: '2026-11-20T03:00:00.000Z' }], fail, ...options }).open();
  fail['montages/save'] = 'Disque plein.';
  f.ui.lay(f.runs[0]);
  await f.later();
  return { f, fail, plans: () => f.ui.state().montage.plans.length };
}

test('une bobine non enregistrée garde la page, par tous les chemins ; dit à chaque clic, retiré une fois gardée', async () => {
  const { f, fail, plans } = await refusee();
  for (const demande of [() => f.pick(id(910)), () => f.pick('new'), () => f.ui.wanted(id(910)), () => f.ui.filmAgain({ id: id(910), request: 'Un film' })]) {
    const avant = f.notices.length;
    demande();
    await tours();
    assert.deepEqual([f.ui.state().montage.id, plans(), f.notices.slice(avant)], [id(900), 1, [RESTE]]);
  }
  delete fail['montages/save'];
  f.pick(id(910));
  await tours();
  assert.deepEqual([f.ui.state().montage.id, f.kept.get(id(900)).plans.length, f.notices.at(-1)], [id(910), 1, '(retiré) ' + RESTE]);
});

test('un geste refusé pendant que l’autre bobine se lit : la page reste sur la première', async () => {
  const fail = {},
    f = await setup({ stored: [{ ...VIDE, id: id(900), name: 'Une' }, { ...VIDE, id: id(910), name: 'Deux' }], fail }).open();
  f.ui.lay(f.runs[0]);
  f.pick(id(910));
  for (let tour = 0; tour < 7; tour++) await null;
  fail['montages/save'] = 'Disque plein.';
  f.ui.lay(f.runs[1]);
  await tours();
  assert.deepEqual([f.ui.state().montage.id, f.ui.state().montage.plans.length, f.notices.at(-1)], [id(900), 2, RESTE]);
});

test('une bobine non enregistrée reste à l’écran quand on change de projet, et se garde', async () => {
  // Le Studio à l'écran, ou une autre vue pendant que le projet change.
  for (const ailleurs of [false, true]) {
    const { f, fail, plans } = await refusee();
    if (ailleurs) await f.ui.leave();
    f.move('p2');
    ailleurs ? f.ui.desk() : f.ui.refreshed();
    await tours();
    assert.deepEqual([f.ui.state().montage.id, f.ui.state().montage.plans.length, await f.ui.garder()], [id(900), 1, false]);
    delete fail['montages/save'];
    assert.deepEqual([await f.ui.garder(), plans(), f.kept.get(id(900)).plans.length], [true, 1, 1]);
  }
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

test('une bobine des Archives s’ouvre où l’on est, même quand une création tient le Studio dans un autre projet', () => {
  const done = [],
    state = { projectId: 'p2' };
  const sandbox = {
    state,
    $: () => ({}),
    studioUI: { heldProject: () => 'p1', bobine: () => ({ wanted: id => done.push(['wanted', id]), bring: records => done.push(['bring', records.length]) }), lookAtBobine: () => done.push(['shown']) },
    requestSettingsClose() {},
    notice: text => done.push(['notice', text]),
    newConversation: async project => void done.push(['new', project]),
  };
  const { openBobine, bobineFromArchives } = vues(sandbox);
  openBobine('b1');
  assert.deepEqual(done.splice(0), [['wanted', 'b1'], ['shown']]);
  // Des prises de deux projets à la fois : au bout de la bobine ouverte.
  bobineFromArchives([{ projectId: 'p1' }, { projectId: 'p3' }]);
  assert.deepEqual([done, state.projectId], [[['bring', 2], ['shown']], 'p2']);
});

// ------------------------------------------------------------------ asking Moodix AI (0.6.162)
// (0.6.710, Léo le 05/12 : « ça n'a rien à faire dans le studio ») No field « Demandez un film, une suite… » nor Éclipse
// in the fil any more: a film or a suite is asked in the conversation, its small window (public/app.js, filmHere), which
// lays it on the bobine open by `ui.arrange`, the same passage of the server (/api/montages/arrange).
/** What Moodix AI is asked, held until the test answers; the page with a video laid and two photos at hand. */
async function asking(more = {}) {
  const asked = [];
  const f = await setup({
    extra: photos(),
    create: async () => null,
    arrange: (wanted, { signal, onStatus }) =>
      new Promise((resolve, reject) =>
        asked.push({ request: wanted.request, previous: structuredClone(wanted.previous), plans: wanted.montage.plans.length, signal, onStatus, resolve, reject }),
      ),
    ...more,
  }).open();
  f.get('montage-take')[0].ondblclick();
  await f.later();
  const answer = async (plan, problems = []) => {
    asked.at(-1).resolve({ arrangement: plan, problems });
    for (let turn = 0; turn < 4; turn++) await settle();
  };
  return { f, asked, answer };
}
const SUITE = { say: 'Deux prises : il se lève, puis la mer.', fill: [], add: [{ text: 'Il se lève lentement.', seconds: 4, link: 'suite', start: null, end: 5 }, { text: 'La mer, au matin.', seconds: 5, link: 'cut', start: 6, end: null }] };

test('(0.6.939) the band of the bobine and its corner: its name, Annuler, Rétablir, the zoom; no field of the arrangeur nor Éclipse', async () => {
  const { f } = await asking();
  assert.deepEqual(
    [f.get('bobine-titre')[0].children.map(signe), f.get('bobine-zoom')[0].children.map(child => child.attributes['aria-label'] ?? child.className)],
    [
      ['k-film', 'bobine-nom', 'k-chev'],
      ['Annuler (Ctrl+Z)', 'Rétablir (Ctrl+Maj+Z)', 'bobine-zoom-rule', 'Toute la bobine est là', 'Zoom de la bobine', 'Voir de plus près (Ctrl + molette)', 'bobine-zoom-rule'],
    ],
  );
  assert.deepEqual([f.get('bobine-ask-words').length, f.get('bobine-write').length, f.get('bobine-ask').length], [0, 0, 0]);
});

test('(0.6.710) a request of the conversation is laid in takes to create, one step of « Annuler »; what was laid is given back', async () => {
  const { f, asked, answer } = await asking();
  const saves = f.saves().length,
    going = f.ui.arrange('  Invente la suite.  ');
  await settle();
  // Asked with the bobine as it is; the bobine is held meanwhile.
  assert.deepEqual([asked.length, asked[0].request, asked[0].previous, asked[0].plans], [1, 'Invente la suite.', [], 1]);
  assert.deepEqual([Boolean(f.ui.state().arranging), f.get('bobine-titre')[0].disabled], [true, true]);
  f.plans()[0].onkeydown({ key: 'Delete' });
  assert.deepEqual([f.plans().length, f.notices.at(-1)], [1, 'Moodix AI arrange la bobine : attendez la fin, ou arrêtez.']);
  // The chat model starting first is told to who asked.
  const heard = [];
  await f.ui.stopArranging();
  assert.deepEqual(await going, { stopped: true });
  const again = f.ui.arrange('Invente la suite.', { onStatus: state => heard.push(state) });
  await settle();
  asked.at(-1).onStatus('loading');
  asked.at(-1).onStatus('ready');
  assert.deepEqual(heard, ['arranging', 'loading', 'arranging']);
  // Its plan laid by the application: a suite that arrives on a photo, then a cut that starts on another.
  await answer(SUITE, ['Une image introuvable.']);
  const plans = f.ui.state().montage.plans,
    outcome = await again;
  assert.deepEqual(
    plans.map(plan => [plan.at, plan.to - plan.from, plan.todo?.prompt ?? null, Boolean(plan.todo?.suite), plan.photos ?? null]),
    [
      [0, 5, null, false, null],
      [5, 4, 'Il se lève lentement.', true, { end: { conversationId: C, runId: id(5), output: 0 } }],
      [9, 5, 'La mer, au matin.', false, { start: { conversationId: C, runId: id(6), output: 0 } }],
    ],
  );
  assert.deepEqual(
    [outcome.count, outcome.filled, outcome.say, outcome.notes[0], outcome.bobine],
    [2, 0, SUITE.say, 'Une image introuvable.', { id: f.ui.state().montage.id, name: f.ui.state().montage.name }],
  );
  // Kept at once, put in the Archives, its files asked.
  assert.equal(f.saves().length > saves, true);
  assert.deepEqual(
    [f.saves().at(-1).body.montage.plans.length, f.saves().at(-1).body.archive, f.calls.filter(call => call.route === 'montages/autoexport').at(-1)?.body],
    [3, true, { id: f.ui.state().montage.id }],
  );
  // « Annuler » takes all of it out at once; « Rétablir » puts it back.
  f.ui.undo();
  assert.equal(f.ui.state().montage.plans.length, 1);
  f.ui.redo();
  assert.equal(f.ui.state().montage.plans.length, 3);
  // The next request says the one before, and what was answered.
  void f.ui.arrange('Autre chose.');
  await settle();
  assert.deepEqual(asked.at(-1).previous, [{ request: 'Invente la suite.', say: SUITE.say }]);
});

test('(0.6.710) nothing laid, a refusal, « Arrêter », the page left, no Moodix AI: said to who asked, nothing changed', async () => {
  let { f, asked, answer } = await asking();
  // Nothing laid: what Moodix AI said.
  let going = f.ui.arrange('Termine sur la prise 42.');
  await settle();
  await answer({ say: 'Je ne trouve pas la prise 42 dans ce projet.', fill: [], add: [] });
  let outcome = await going;
  assert.deepEqual([outcome.count, outcome.filled, outcome.say, f.ui.state().montage.plans.length], [0, 0, 'Je ne trouve pas la prise 42 dans ce projet.', 1]);
  // A refusal: its reason.
  going = f.ui.arrange('Termine sur la prise 42.');
  await settle();
  asked.at(-1).reject(new Error('Le moteur n’est pas prêt. Configure-le puis démarre-le.'));
  for (let turn = 0; turn < 3; turn++) await settle();
  assert.deepEqual([await going, f.ui.state().arranging], [{ problem: 'Le moteur n’est pas prêt. Configure-le puis démarre-le.' }, null]);
  // « Arrêter »: let go at once; its answer, late, lays nothing.
  going = f.ui.arrange('Invente la suite.');
  await settle();
  f.ui.stopArranging();
  assert.deepEqual([asked.at(-1).signal.aborted, f.ui.state().arranging, await going], [true, null, { stopped: true }]);
  asked.at(-1).resolve({ arrangement: SUITE, problems: [] });
  for (let turn = 0; turn < 3; turn++) await settle();
  assert.equal(f.ui.state().montage.plans.length, 1);
  // The page left: the same.
  going = f.ui.arrange('Invente la suite.');
  await settle();
  await f.ui.leave();
  assert.deepEqual([asked.at(-1).signal.aborted, await going], [true, { stopped: true }]);
  // Nothing to ask.
  ({ f } = await asking());
  assert.deepEqual(await f.ui.arrange('   '), { problem: 'Rien à demander.' });
  // Without Moodix AI at hand.
  ({ f } = await asking({ arrange: null }));
  assert.deepEqual(await f.ui.arrange('Invente la suite.'), { problem: 'Moodix AI ne peut pas poser de film ici.' });
});

test('(0.6.710) a request asked while a work holds the bobine waits, then goes; another project lets it go', async () => {
  let why = 'Attendez la fin de la réponse en cours.';
  const { f, asked, answer } = await asking({ busyWith: () => why });
  const heard = [],
    going = f.ui.arrange('Invente la suite.', { onStatus: state => heard.push(state) });
  await settle();
  // (The answer of Moodix AI that asked it is still under way.)
  assert.deepEqual([asked.length, heard, f.ui.state().arranging], [0, ['waiting'], null]);
  why = '';
  f.ui.busyChanged();
  await settle();
  assert.deepEqual([asked.length, asked[0].request], [1, 'Invente la suite.']);
  await answer(SUITE);
  assert.equal((await going).count, 2);
  // Waiting when another project is chosen on the page: let go.
  why = 'Attendez la fin de la réponse en cours.';
  const left = f.ui.arrange('Encore.');
  await settle();
  f.move('p2');
  f.ui.refreshed();
  assert.deepEqual(await left, { stopped: true });
  assert.equal(asked.length, 1);
});

test('a click on a take of « Prises » opens it once the time of a double click is past; a double click lays it, unopened (0.6.169)', async () => {
  // (His words of 21/11: « un click simple dans un média à gauche dans bobine doit l'ouvrir en grand. Le
  // double click doit le mettre dans la timeline. ») (0.6.600) Opened on the screen of the page (showTake).
  // (0.6.841, his words of 05/12: « on s'attend à ce qu'il s'ouvre en grand ») Opened in the window of a take
  // (openTake), as in the Archives; never on the screen of the page by a click any more (showTake).
  const f = await setup().open();
  const tile = () => f.get('montage-take')[0],
    picture = () => find(tile(), 'library-pick')[0],
    opened = () => f.calls.filter(call => call.route === 'window').map(call => call.body),
    onScreen = () => f.calls.filter(call => call.route === 'open').length;
  // The tile is no button any more (it holds its star and its opinions): its picture is the one pressed.
  assert.deepEqual([tile().tagName, tile().onclick, picture().tagName], ['ARTICLE', undefined, 'BUTTON']);
  picture().onclick({ detail: 1 });
  assert.deepEqual([opened(), f.plans().length], [[], 0]);
  await f.later();
  assert.deepEqual([opened(), f.plans().length], [[id(1)], 0]);
  // The two clicks of a double click, then the double click: laid at the end, not opened.
  picture().onclick({ detail: 1 });
  picture().onclick({ detail: 2 });
  tile().ondblclick();
  await f.later();
  assert.deepEqual([opened(), f.plans().length], [[id(1)], 1]);
  // Entrée lays it (the click a button gets from that key is not let through: it would open it too). (0.6.600)
  // Maj+Entrée lays it; Entrée alone opens it at once, by the click it gets (no detail: no double click to wait for).
  let taken = false;
  tile().onkeydown({ key: 'Enter', shiftKey: true, preventDefault: () => (taken = true) });
  await f.later();
  assert.deepEqual([opened(), f.plans().length, taken], [[id(1)], 2, true]);
  // (0.6.841) Maj+Entrée on its star or on an opinion is theirs: nothing is laid.
  tile().onkeydown({ key: 'Enter', shiftKey: true, target: find(tile(), 'library-star')[0], preventDefault() {} });
  assert.equal(f.plans().length, 2);
  taken = false;
  tile().onkeydown({ key: 'Enter', preventDefault: () => (taken = true) });
  picture().onclick({ detail: 0 });
  assert.deepEqual([opened(), f.plans().length, taken], [[id(1), id(1)], 2, false]);
  // A drag begun meanwhile opens nothing.
  picture().onclick({ detail: 1 });
  tile().ondragstart({ dataTransfer: { setData() {} } });
  tile().ondragend();
  await f.later();
  assert.deepEqual(opened(), [id(1), id(1)]);
  // (0.6.928, Léo le 14/12) Its number chooses it, as in the Archives: nothing opened, nothing on the screen of the
  // page; while one is chosen, a click on a picture lets it go (or chooses it) instead of opening it.
  find(tile(), 'library-number')[0].onclick({ detail: 0 });
  assert.deepEqual([opened().length, onScreen(), tile().className.includes('is-chosen')], [2, 0, true]);
  picture().onclick({ detail: 1 });
  await f.later();
  assert.deepEqual([opened().length, tile().className.includes('is-chosen')], [2, false]);
  // Its picture and the tile are both carried: the picture is a button of its own in it.
  assert.deepEqual([tile().draggable, picture().draggable], [true, true]);
});

test('(0.6.928) takes of « Prises » chosen by their number, as in the Archives: the same bar at the foot of the page', async () => {
  // (Léo le 14/12 : « quand on clique sur un numéro de prise, ça agisse exactement comme dans Archive […] Ça doit proposer,
  // télécharger, mettre dans une bobine, favoris, j'aime, je n'aime pas et supprimer ».)
  const removed = [];
  let held = '';
  const f = await setup({
    removeAll: async records => (removed.push(records.map(record => record.id)), records),
    deleteHeld: () => held,
  }).open();
  const tiles = () => f.get('montage-take'),
    number = n => find(tiles()[n], 'library-number')[0],
    bar = () => f.get('library-bar')[0],
    act = words => find(bar(), 'library-act').find(button => button.children[1]?.textContent === words),
    marks = () => f.calls.filter(call => call.route === 'gallery/mark').map(call => [call.body.id, call.body.favorite ?? call.body.opinion]);
  // Its number a button, its case before it (prises/tuile.css shows it under the pointer, the keyboard, or a choice).
  assert.deepEqual(
    [number(0).tagName, number(0).attributes['aria-label'], find(number(0), 'library-box')[0].children.map(signe)],
    ['BUTTON', 'Choisir la prise 1', ['k-coche', 'k-coche']],
  );
  assert.deepEqual([bar().className, bar().hidden], ['library-bar is-studio', true]);
  number(0).onclick({});
  assert.deepEqual(
    [bar().hidden, find(bar(), 'library-bar-count')[0].textContent, f.get('montage-grid')[0].className.includes('is-choosing')],
    [false, '1 prise choisie', true],
  );
  assert.deepEqual(
    find(bar(), 'library-act').map(button => button.children[1]?.textContent ?? button.attributes['aria-label']),
    ['Télécharger', 'Mettre dans une bobine', 'Favoris', 'J’aime', 'Je n’aime pas', 'Supprimer', 'Tout désélectionner'],
  );
  // Maj + clic: every take from the last chosen, in the order of the Prises; Ctrl + clic on a picture: one more or one less.
  number(2).onclick({ shiftKey: true });
  assert.deepEqual(tiles().map(tile => tile.className.includes('is-chosen')), [true, true, true, false]);
  find(tiles()[1], 'library-pick')[0].onclick({ ctrlKey: true, detail: 1 });
  assert.deepEqual(tiles().map(tile => tile.className.includes('is-chosen')), [true, false, true, false]);
  // Favoris, then J'aime: on all of them, kept with each take as on its tile.
  act('Favoris').onclick();
  act('J’aime').onclick();
  await settle();
  assert.deepEqual(marks(), [[id(1), true], [id(3), true], [id(1), 'like'], [id(3), 'like']]);
  assert.deepEqual([act('Favoris'), act('J’aime'), act('Je n’aime pas')].map(button => button.attributes['aria-pressed']), ['true', 'true', 'false']);
  // Supprimer: greyed while a take is made, why under the pointer; else asked above the bar first.
  held = 'Attendez la fin de la génération en cours pour supprimer.';
  number(0).onclick({});
  number(0).onclick({});
  assert.deepEqual([act('Supprimer').attributes['aria-disabled'], act('Supprimer').dataset.tip], ['true', held]);
  held = '';
  number(0).onclick({});
  number(0).onclick({});
  act('Supprimer').onclick();
  const asked = find(bar(), 'studio-item-confirm')[0];
  assert.ok(asked, 'asked above the bar');
  assert.equal(asked.children[0].className, 'choice-light');
  find(asked, 'studio-confirm-yes')[0].onclick();
  await settle();
  assert.deepEqual(removed, [[id(1), id(3)]]);
  // A kind that leaves the takes chosen out: let go, the bar says it at once.
  number(0).onclick({});
  number(1).onclick({});
  assert.equal(find(bar(), 'library-bar-count')[0].textContent, '2 prises choisies');
  f.kind('Sons');
  assert.deepEqual([bar().hidden, f.get('montage-take').filter(tile => tile.className.includes('is-chosen')).length], [true, 0]);
  f.kind('Tout');
  // ×: every take let go, the bar gone.
  number(0).onclick({});
  find(bar(), 'library-act').at(-1).onclick();
  assert.deepEqual([bar().hidden, tiles().some(tile => tile.className.includes('is-chosen'))], [true, false]);
});

test('(0.6.841) a take of « Prises » has the marks of the Archives: kept by the same route, heard from elsewhere', async () => {
  const { keepMark } = await import('../public/take-tile.mjs');
  const f = await setup().open();
  const tile = n => f.get('montage-take')[n],
    part = (n, name) => find(tile(n), 'library-' + name)[0],
    pressed = n => ['star', 'like', 'dislike'].map(name => part(n, name).attributes['aria-pressed']),
    sent = () => f.calls.filter(call => call.route === 'gallery/mark').map(call => call.body);
  // The pieces of the tile of the Archives, in its order: picture, its shadows, number, foot; (0.6.924) in its foot the
  // group of its marks, « J'aime », « Je n'aime pas », the star in the corner.
  assert.deepEqual(
    [tile(0).className, tile(0).children.map(child => child.className)],
    ['library-tile montage-take', ['library-pick', 'library-shade', 'library-number', 'library-foot']],
  );
  const group = find(tile(0), 'library-marks')[0];
  assert.deepEqual(
    [group.children.map(child => child.className), group.attributes.role, group.attributes['aria-label']],
    [['library-like', 'library-dislike', 'library-star'], 'group', 'Votre avis'],
  );
  assert.deepEqual(
    [part(0, 'star').attributes['aria-label'], part(0, 'star').dataset.tip, part(0, 'like').dataset.tip],
    ['Mettre en favori', 'Mettre en favori', 'J’aime'],
  );
  assert.deepEqual(part(0, 'dislike').attributes['aria-label'], 'Je n’aime pas');
  // The star: shown at once, sent to the route of the Archives; a press on it is not a press on the take.
  let stopped = 0;
  part(0, 'star').onclick({ stopPropagation: () => stopped++ });
  assert.deepEqual([pressed(0), tile(0).className, stopped], [['true', 'false', 'false'], 'library-tile montage-take is-marked', 1]);
  await settle();
  assert.deepEqual(sent(), [{ conversationId: C, id: id(1), index: 0, favorite: true }]);
  assert.equal(f.runs[0].outputs[0].favorite, true);
  // One opinion at most; given again, taken back.
  part(0, 'like').onclick({});
  part(0, 'dislike').onclick({});
  assert.deepEqual([pressed(0), f.runs[0].outputs[0].opinion], [['true', 'false', 'true'], 'dislike']);
  assert.ok(tile(0).className.includes('is-disliked'));
  part(0, 'dislike').onclick({});
  await settle();
  assert.deepEqual([pressed(0), f.runs[0].outputs[0].opinion], [['true', 'false', 'false'], undefined]);
  assert.deepEqual(sent().slice(1).map(body => body.opinion), ['like', 'dislike', null]);
  // A mark given elsewhere on another copy of the same take (the Archives, the window of a take): on its tile here
  // at once, nothing read again.
  const copy = structuredClone(f.runs[1]),
    asked = [];
  await keepMark(async (route, body) => void asked.push([route, body.id, body.opinion]), copy, 0, { opinion: 'like' });
  assert.deepEqual([asked, pressed(1), f.runs[1].outputs[0].opinion], [[['gallery/mark', id(2), 'like']], ['false', 'true', 'false'], 'like']);
  // Refused by the server: put back as it was, here too, the refusal said.
  const refused = [];
  await keepMark(async () => Promise.reject(new Error('Refusé.')), copy, 0, { favorite: true }, text => refused.push(text));
  assert.deepEqual([pressed(1), f.runs[1].outputs[0].favorite, refused], [['false', 'true', 'false'], undefined, ['Refusé.']]);
  // A double click on a mark lays nothing.
  let kept = 0;
  part(2, 'star').ondblclick({ stopPropagation: () => kept++ });
  assert.deepEqual([kept, f.plans().length], [1, 0]);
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
  assert.deepEqual([ghosts[0][0], tile.className, f.root.dataset.carrying], [tile, 'library-tile montage-take is-carried', 'image']);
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
  assert.deepEqual([tile.className, f.root.dataset.carrying], ['library-tile montage-take', undefined]);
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

test('« Créer les 2 plans » : le film part à la file du serveur d’un coup ; chaque plan y dit où il en est', async () => {
  const sent = [],
    waits = new Set(),
    fails = new Map();
  const f = await setup({
    extra: photos(),
    create: async () => assert.fail('la page ne le fait pas elle-même'),
    film: {
      partir: async (projet, bobine) => {
        sent.push([projet, bobine, f.saves().length]);
        for (const plan of f.ui.state().montage.plans) waits.add(plan.id);
      },
      attend: plan => waits.has(plan),
      rate: plan => fails.get(plan) ?? '',
    },
  }).open();
  lay(f);
  f.write(0, 'Il lève les yeux.');
  f.write(1, 'Il regarde la mer.');
  await f.make(0, { all: true });
  // La bobine est gardée avant : c'est elle que le serveur lit.
  // Ses prises vont où l'on est au clic : ce projet, cette conversation.
  assert.deepEqual(sent, [[{ projet: 'inbox', conversationId: C }, f.ui.state().montage.id, 1]]);
  assert.deepEqual(f.names(), ['En attente', 'En attente']);
  // Tous demandés : le bouton n'a plus rien à offrir ; sortis de la file sans être faits, il les offre de nouveau.
  const offre = () => find(f.root, 'bobine-creer').map(bouton => bouton.textContent);
  assert.deepEqual(offre(), []);
  const dits = classe => under(f.root).filter(un => /montage-piece /.test(un.className + ' ') && String(un.className).includes(classe)).length;
  assert.equal(dits('is-waiting'), 2);
  const [un, deux] = f.ui.state().montage.plans.map(plan => plan.id);
  waits.clear();
  fails.set(un, 'La mémoire a manqué.');
  f.ui.fileChanged();
  assert.deepEqual(f.names(), ['Échec', 'Il regarde la mer.'.slice(0, 0)]);
  assert.deepEqual(offre(), ['Créer les 2 plans']);
  assert.deepEqual([dits('is-waiting'), dits('is-failed')], [0, 1]);
  assert.ok(deux);
});

test('un texte à écrire d’abord : la page demande les plans un à un, comme avant', async () => {
  const asked = [];
  const f = await setup({ extra: photos(), create: async wanted => void asked.push(wanted.args.prompt), film: { partir: () => assert.fail('pas tout prêt'), attend: () => false, rate: () => '' } }).open();
  lay(f);
  f.write(0, 'Il lève les yeux.');
  await f.make(0, { all: true });
  assert.deepEqual(asked, ['Il lève les yeux.']);
});

test('une prise posée par le serveur pendant qu’on change la bobine : les deux sont gardées', async () => {
  const f = await setup({ extra: photos(), changed: true }).open();
  lay(f);
  await f.later();
  const { id: bobine, plans } = f.ui.state().montage,
    source = { conversationId: C, runId: id(5), output: 0 };
  // Le serveur a fait le premier plan, et l'a écrit.
  const there = structuredClone(f.kept.get(bobine)),
    { todo, photos: gone, ...first } = there.plans[0];
  there.plans[0] = { ...first, source };
  there.updatedAt = '2026-11-20T04:00:00.000Z';
  f.kept.set(bobine, there);
  f.write(1, 'Il regarde la mer.');
  await f.later();
  await f.later();
  const saved = f.kept.get(bobine).plans;
  assert.deepEqual([saved[0].source, saved[1].todo.prompt], [source, 'Il regarde la mer.']);
  assert.equal(plans.length, 2);
  // Écrite encore par lui, rien en main ici : la page la relit.
  const again = structuredClone(f.kept.get(bobine));
  delete again.plans[1].todo;
  Object.assign(again.plans[1], { source, photos: undefined });
  again.updatedAt = '2026-11-20T05:00:00.000Z';
  f.kept.set(bobine, again);
  await f.ui.changedThere({ projet: 'inbox', id: bobine, revision: again.updatedAt });
  assert.deepEqual([f.todos().length, f.ui.state().montage.updatedAt], [0, again.updatedAt]);
});

/** La bobine ouverte, changée au serveur par `changer` (le Chat, une prise qu'il a faite, une autre fenêtre). */
const changeLa = (f, changer) => {
  const { id: bobine } = f.ui.state().montage,
    la = structuredClone(f.kept.get(bobine));
  changer(la);
  la.updatedAt = new Date(Date.parse(la.updatedAt) + 60_000).toISOString();
  f.kept.set(bobine, la);
  return { projet: 'inbox', id: bobine, revision: la.updatedAt, name: la.name };
};
const poserLa = la => {
  const { todo, photos: gone, ...plan } = la.plans[0];
  la.plans[0] = { ...plan, source: { conversationId: C, runId: id(5), output: 0 } };
};

test('la bobine changée dans le Chat ou une autre fenêtre : le Studio le montre, et son changement suivant ne l’efface pas', async () => {
  const f = await setup({ extra: photos(), changed: true }).open();
  lay(f);
  await f.later();
  const { id: bobine } = f.ui.state().montage,
    secondes = plans => plans.map(plan => plan.to - plan.from);
  await f.ui.changedThere(
    changeLa(f, la => {
      la.plans[1].to = 7.5;
      la.plans.push({ id: id(900), at: 12.5, kind: 'video', from: 0, to: 5, frame: 'fit', volume: 1, todo: { prompt: 'Ajouté là.' } });
    }),
  );
  assert.deepEqual([secondes(f.ui.state().montage.plans), f.lengths()], [[5, 7.5, 5], ['05.00 s', '07.50 s', '05.00 s']]);
  f.write(0, 'Il lève les yeux.');
  await f.later();
  assert.deepEqual([secondes(f.kept.get(bobine).plans), f.kept.get(bobine).plans[0].todo.prompt], [[5, 7.5, 5], 'Il lève les yeux.']);
  // Des événements perdus : relue.
  changeLa(f, la => void (la.plans[2].todo.prompt = 'Changé pendant la coupure.'));
  await f.ui.relire();
  assert.equal(f.todos()[2].todo.prompt, 'Changé pendant la coupure.');
});

test('une prise ajoutée d’ailleurs pendant qu’on en déplace une, ou qu’on en tire un bord, n’est pas effacée', async () => {
  for (const bord of [false, true]) {
    const f = await setup({ stored: [{ ...VIDE, id: id(900), name: 'Tirée', updatedAt: '2026-12-20T10:00:00.000Z', plans: [plan(11, 0), plan(12, 8)] }], width: 3000, changed: true }).open(),
      noms = () => f.ui.state().montage.plans.map(un => un.id);
    f.press(bord ? find(f.plans()[0], 'montage-grip')[1] : f.plans()[0], bord ? 500 : 100);
    f.pointer.move(bord ? 450 : 150);
    await f.later();
    await f.ui.changedThere(
      changeLa(f, la => void la.plans.push({ id: id(901), at: 20, kind: 'video', from: 0, to: 5, frame: 'fit', volume: 1, todo: { prompt: 'Finie là.' } })),
    );
    assert.equal(noms().includes(id(901)), true);
    f.pointer.move(bord ? 400 : 200);
    f.pointer.up();
    await f.later();
    assert.deepEqual([noms().length, noms().includes(id(901)), f.kept.get(id(900)).plans.length], [3, true, 3], bord ? 'un bord' : 'une prise');
  }
});

test('un mot écrit pendant que la page relit la bobine est gardé', async () => {
  const f = await setup({ extra: photos(), changed: true }).open();
  lay(f);
  await f.later();
  const { id: bobine } = f.ui.state().montage,
    relue = f.ui.changedThere(changeLa(f, la => void (la.plans[1].to = 3)));
  f.write(0, 'Écrit pendant la lecture.');
  await relue;
  await f.later();
  const [un, deux] = f.kept.get(bobine).plans;
  assert.deepEqual([un.todo.prompt, deux.to], ['Écrit pendant la lecture.', 3]);
});

test('« Annuler » une prise faite : elle reste à créer ; celle que le serveur a faite reste à sa place', async () => {
  const f = await setup({ extra: photos(), changed: true, create: async () => made(50, 121) }).open(),
    faites = plans => plans.map(plan => Boolean(plan.source));
  lay(f);
  f.write(0, 'Il lève les yeux.');
  await f.later();
  f.runs.push(made(50, 121));
  await f.make(0);
  const { id: bobine } = f.ui.state().montage;
  assert.deepEqual(faites(f.kept.get(bobine).plans), [true, false]);
  f.ui.undo();
  await f.later();
  await f.later();
  assert.deepEqual([faites(f.ui.state().montage.plans), faites(f.kept.get(bobine).plans)], [[false, false], [false, false]]);
  f.ui.redo();
  await f.later();
  assert.deepEqual(faites(f.kept.get(bobine).plans), [true, false]);
  // Un texte changé, puis une prise que le serveur pose : « Annuler » rend le texte, la prise reste, à l'écran aussi.
  const g = await setup({ extra: photos(), changed: true }).open();
  lay(g);
  g.write(1, 'Il regarde la mer.');
  await g.later();
  await g.ui.changedThere(changeLa(g, poserLa));
  assert.deepEqual(g.names(), ['Prise 5', '']);
  g.ui.undo();
  assert.deepEqual([g.names(), g.todos()[0].todo.prompt], [['Prise 5', ''], '']);
});

test('la bobine ouverte est supprimée dans une autre fenêtre : la page la quitte, et ne la refait pas', async () => {
  const f = await setup({ extra: photos(), changed: true }).open();
  lay(f);
  await f.later();
  const { id: bobine } = f.ui.state().montage;
  f.kept.delete(bobine);
  await f.ui.changedThere({ projet: 'inbox', id: bobine, retiree: true });
  await f.later();
  assert.deepEqual([f.kept.has(bobine), f.ui.state().montage.id === bobine, f.notices], [false, false, ['« Sans titre » a été supprimée dans une autre fenêtre.']]);
  // Supprimée d'ici, elle ne se dit pas deux fois.
  const g = await setup({ extra: photos() }).open();
  lay(g);
  await g.later();
  const sienne = g.ui.state().montage.id;
  g.pick('remove');
  g.get('bobine-ask-go')[0].onclick();
  await g.ui.changedThere({ projet: 'inbox', id: sienne, retiree: true });
  await settle();
  assert.deepEqual(g.notices, ['Bobine mise à la corbeille.']);
});

test('le menu des bobines les relit : un film fait dans le Chat y est ; celle qu’on vient de quitter garde sa longueur', async () => {
  const f = await setup({ stored: [{ schemaVersion: 1, id: id(800), name: 'Le film', format: '16:9', plans: [], sounds: [] }], changed: true }).open();
  f.get('montage-take')[0].ondblclick();
  await f.later();
  assert.deepEqual(f.ui.state().list.map(item => [item.name, item.seconds, item.pictures.length]), [['Le film', 5, 1]]);
  f.kept.set(id(801), { schemaVersion: 1, id: id(801), name: 'Le film du Chat', format: '16:9', plans: [], sounds: [] });
  f.bobines();
  await settle();
  assert.deepEqual(f.said('bobine-menu-name'), ['Le film', 'Le film du Chat']);
});

test('le serveur renomme la bobine ouverte : son nom est pris, et gardé au prochain changement ; jamais par-dessus celui de l’utilisateur', async () => {
  const f = await setup({ extra: photos() }).open();
  lay(f);
  await f.later();
  const { id: bobine, name: avant, updatedAt } = f.ui.state().montage,
    dire = name => f.ui.changedThere({ projet: 'inbox', id: bobine, revision: updatedAt, name });
  await dire('Le gardien');
  assert.deepEqual([f.ui.state().montage.name, f.said('bobine-nom')], ['Le gardien', ['Le gardien']]);
  f.write(0, 'Il lève les yeux.');
  await f.later();
  assert.equal(f.kept.get(bobine).name, 'Le gardien');
  f.ui.undo();
  assert.equal(f.ui.state().montage.name, 'Le gardien', 'Annuler ne rend pas l’ancien nom');
  await f.later();
  // Renommée à la main, pas encore gardée : l'écho d'un enregistrement d'avant ne la défait pas.
  f.pick('rename');
  Object.assign(f.get('bobine-name')[0], { value: 'Mon film' }).onkeydown({ key: 'Enter' });
  await dire('Le gardien');
  await dire(avant);
  assert.equal(f.ui.state().montage.name, 'Mon film');
});

test('une prise de la bobine qui se fait : le métal sur la scène, de l’image dont elle part à celle qui vient', async () => {
  const asked = [];
  let answer = null;
  const f = await setup({
    extra: photos(),
    create: (wanted, hooks) => {
      asked.push(hooks);
      return new Promise(resolve => (answer = resolve));
    },
  }).open();
  lay(f);
  f.write(0, 'Il lève les yeux.');
  void f.make(0, { all: true });
  await settle();
  const [frame] = f.get('montage-frame'),
    vue = () => find(frame, 'studio-en-cours')[0]?.vu;
  assert.equal(vue().depart, '/media/3');
  assert.deepEqual(f.said('montage-caption'), ['En cours']);
  asked[0].onProgress('Étape 3 sur 8', 0.4, '/preview/a.jpg');
  assert.deepEqual([vue().fraction, vue().apercu], [0.4, '/preview/a.jpg']);
  // Faite : le métal s'en va avec elle.
  f.runs.push(made(50, 121));
  answer(f.runs.at(-1));
  await settle();
  await settle();
  assert.equal(find(f.root, 'studio-en-cours').length, 0);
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
  void f.make(0, { all: true });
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
  assert.deepEqual([frame.dataset.empty, held()], ['true', [['/media/2', true], ['/media/7', true]]]);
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
  assert.deepEqual([f.names(), f.lengths(), f.todos().length], [['Prise 50'], ['05.04 s'], 0]);
  assert.deepEqual(f.ui.state().montage.plans[0], { id: id(701), at: 0, kind: 'video', from: 0, to: 5.042, frame: 'fit', volume: 1, source: { conversationId: C, runId: id(50), output: 0 } });
  await settle();
  assert.deepEqual(f.saves().map(save => save.body.montage.plans[0].source?.runId), [id(50)]);
  // One step of « Annuler »: to create again. And it stays so, the takes read again or the page shown again.
  f.ui.undo();
  f.ui.refreshed();
  f.ui.leave();
  f.root = f.ui.desk();
  await f.later();
  assert.deepEqual(
    [f.names(), f.ui.state().montage.plans[0].todo?.prompt, f.todos().length],
    [[''], 'Il lève les yeux.', 1],
  );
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
  assert.deepEqual([f.names(), f.todos().length, f.saves().length, f.ui.state().past], [[''], 1, 0, 0]);
  for (const n of [50, 51, 52]) assert.ok(f.said('library-number-text').includes(String(n)));
});

test('its take found being made after a reload says « En cours » on its take and in its line, then is laid at its place (0.6.181)', async () => {
  // (The Studio follows the work again, and says which take of which bobine it is for.)
  // (0.6.600) What its line said is what the panel of creation is told (element.state).
  let going = null;
  const f = await setup({ stored: [waiting()], followed: () => going }).open();
  const bar = () => f.plans().flatMap(piece => find(piece, 'studio-en-cours')).map(vue => Math.round(100 * vue.vu.fraction) + '%'),
    shown = () => [f.plans()[0].className, f.names(), f.element(0).state, bar()],
    REST = ['montage-piece is-todo', [''], '', []];
  assert.deepEqual(shown(), REST);
  going = { id: id(700), plan: id(701), fraction: 0.4 };
  f.ui.busyChanged();
  // (0.6.200) How far it is, once: in its line (no button of the Bobine makes it); « En cours » on its take.
  assert.deepEqual(shown(), ['montage-piece is-todo is-making', ['En cours'], 'En cours · 40 %', ['40%']]);
  // (22/12) La scène, la tête sur lui, le montre aussi : elle disait « À créer ».
  const scene = () => find(find(f.root, 'montage-frame')[0], 'studio-en-cours').map(vue => vue.vu.fraction);
  assert.deepEqual(scene(), [0.4]);
  // As it goes on its words follow it, nothing drawn again: a text being typed keeps its field.
  const [piece] = f.plans();
  going = { ...going, fraction: 0.6 };
  f.ui.busyChanged();
  assert.deepEqual([f.plans()[0] === piece, ...shown().slice(1)], [true, ['En cours'], 'En cours · 60 %', ['60%']]);
  // A work for another bobine, for a take that is not here, or over without a take: as it was.
  for (const other of [{ id: id(799), plan: id(701), fraction: 0.6 }, { id: id(700), plan: id(702), fraction: 0.6 }, null]) {
    going = other;
    f.ui.busyChanged();
    assert.deepEqual(shown(), REST);
    going = { id: id(700), plan: id(701), fraction: null };
    f.ui.busyChanged();
    assert.deepEqual(shown().slice(1, 3), [['En cours'], 'En cours']);
  }
  // Made: the Studio reads the takes of the project again, and the take is laid where it was asked. Kept.
  going = null;
  f.runs.push(madeFor(50));
  f.ui.refreshed();
  await settle();
  assert.deepEqual(
    [f.names(), f.todos().length, f.saves().at(-1).body.montage.plans[0].source.runId, f.ui.state().past],
    [['Prise 50'], 0, id(50), 1],
  );
});

// (0.6.600) No « À créer » any more: what was said above its « Créer » is gone with it: the step of the take being made
// and its time (in amber for the video memory), the wait for a work outside, short on one line, whole in its bubble,
// and the place of why a take failed before its field. The Studio, which makes the take, says its step and its time
// under its screen and in its « Créer »; why a take of the bobine failed, under its prompt (tests/studio.mjs).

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
  void f.make(0, { all: true });
  await settle();
  f.ui.pauseSeries();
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
  assert.deepEqual(
    [f.names(), f.todos().length, f.saves().at(-1).body.montage.plans[0].source.runId],
    [['Prise 50'], 0, id(50)],
  );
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
  assert.deepEqual(
    [f.names(), f.todos().length, f.saves().at(-1).body.montage.plans[0].source?.runId],
    [['Prise 50'], 0, id(50)],
  );
  // Put back to create (« Annuler »): it stays so, the takes read again, as any take this page laid.
  f.ui.undo();
  f.ui.refreshed();
  await f.later();
  assert.deepEqual([f.names(), f.todos().length], [[''], 1]);
});

test('a work going on outside the Bobine holds what would ask the card or Moodix AI, and says why (0.6.175)', async () => {
  // (Audit of 21/11, A4 and B6. During a creation of the Chat or of the Studio, or while Moodix answered,
  // « Créer » stayed lit: its click was refused there without a word, and the take was noted « Échec · La
  // création n'a pas pu commencer. ») (0.6.600) « Créer » is the Studio's, greyed there with the same reason (whyNot).
  // (0.6.710) No Éclipse nor field in the fil any more: the writing of the takes (askAgent) is held and said; a request
  // of the conversation waits for the end of the work (tests above).
  const HELD = 'Génération en cours dans cette conversation : attendez sa fin.';
  let why = '';
  const { f, asked } = await series({
    texts: ['Il lève les yeux.', ''],
    write: () => new Promise(() => {}),
    more: { busyWith: () => why, enrich: () => new Promise(() => {}), arrange: () => new Promise(() => {}) },
  });
  why = HELD;
  f.ui.busyChanged();
  // Asked all the same: said, and nothing begins.
  const said = f.notices.length;
  await f.ui.askAgent();
  await settle();
  const state = f.ui.state();
  assert.deepEqual([f.notices.slice(said), asked.length, state.writing, state.arranging, state.filling], [[HELD], 0, null, null, null]);
  // The work over: nothing said.
  why = '';
  f.ui.busyChanged();
  assert.equal(f.notices.length, said + 1);
  // At a work of its own the Bobine says it itself, whatever goes on outside (the Studio never names
  // the take the Bobine is making; if it did, nothing of it is shown here).
  void f.make(0, { all: true });
  await settle();
  why = HELD;
  f.ui.busyChanged();
  assert.deepEqual([asked.length, f.ui.state().filling.stage], [1, 'running']);
});

test('a take the Studio refuses to begin is no failure: its reason is said, the series ends, the take is still to create (0.6.175)', async () => {
  // (A work begun outside between two takes of a series, or between the click and the request.)
  const { f, asked, answers } = await series();
  void f.make(0, { all: true });
  await settle();
  const said = f.notices.length;
  answers[0].reject(Object.assign(new Error('Attendez la fin de la réponse en cours.'), { refused: true }));
  await settle();
  await settle();
  let state = f.ui.state();
  assert.deepEqual([asked.length, state.filling, state.failed.size, f.notices.slice(said)], [1, null, 0, ['Attendez la fin de la réponse en cours.']]);
  assert.deepEqual(
    [f.states().some(said => said[1] === 'Échec' || said[2]), f.todos().length, f.ui.toCreate()],
    [false, 2, 2],
  );
  // The user said no himself (what the creation would cost him): nothing to say again.
  void f.make(0, { all: true });
  await settle();
  answers[1].reject(Object.assign(new Error(''), { refused: true }));
  await settle();
  await settle();
  state = f.ui.state();
  assert.deepEqual(
    [asked.length, state.filling, state.failed.size, f.notices.length, f.ui.toCreate()],
    [2, null, 0, said + 1, 2],
  );
});

test('a take stopped from outside the Bobine is a stop, not a failure: nothing is noted, the series ends (0.6.176)', async () => {
  // (Audit of 21/11, A5. « Arrêter » of the Studio or « Interrompre la réponse » of the Chat during a take of
  // the Bobine: it was noted « Échec · Génération arrêtée. » or « Génération annulée. »; only its own
  // « Arrêter » counted as a stop.)
  const { f, asked, answers } = await series();
  void f.make(0, { all: true });
  await settle();
  const said = f.notices.length;
  answers[0].reject(Object.assign(new Error('Génération arrêtée.'), { stopped: true }));
  await settle();
  await settle();
  const state = f.ui.state();
  assert.deepEqual([asked.length, state.filling, state.making, state.failed.size, f.notices.length], [1, null, null, 0, said]);
  assert.deepEqual(
    [f.states().some(said => said[1] === 'Échec' || said[2]), f.todos().length, f.ui.toCreate()],
    [false, 2, 2],
  );
  // (A fault of the engine is still one.)
  void f.make(0, { all: true });
  await settle();
  answers[1].reject(new Error('Mémoire vidéo insuffisante.'));
  await settle();
  await settle();
  assert.deepEqual(
    [f.ui.state().failed.size, f.states()[0][1], f.states()[0][2]],
    [1, 'Échec', 'Mémoire vidéo insuffisante.'],
  );
});

test('a creation in pause is not taken up again while a work goes on outside the Bobine (0.6.175)', async () => {
  // (0.6.600) « Reprendre » is the Studio's (resumeSeries), greyed there while a work goes on outside (whyNot).
  let why = '';
  const { f, asked, answers } = await series({ more: { busyWith: () => why } });
  void f.make(0, { all: true });
  await settle();
  f.ui.pauseSeries();
  f.runs.push(made(50, 121));
  answers[0].resolve(f.runs.at(-1));
  await settle();
  await settle();
  assert.deepEqual(f.ui.series(), { stage: 'paused', done: 1, total: 2 });
  // A creation begins in the Chat meanwhile: « Reprendre » waits for it, and says so.
  why = 'Génération en cours dans cette conversation : attendez sa fin.';
  f.ui.busyChanged();
  // (« Créer » pressed all the same: the series in pause is not begun again, the second take is not asked.)
  void f.make(0, { all: true });
  await settle();
  assert.deepEqual([asked.length, f.ui.series()], [1, { stage: 'paused', done: 1, total: 2 }]);
  why = '';
  f.ui.busyChanged();
  f.ui.resumeSeries();
  await settle();
  assert.deepEqual([asked.length, f.ui.series()], [2, { stage: 'running', done: 1, total: 2 }]);
});

// ------------------------------------------------------------------ gestures and greyed buttons (0.6.194, audit of 21/11)
// (Audit of 21/11, A4 and point 6 of the overload check: « Raccords » has nothing to create, and « Créer »
// was greyed with nothing to say why, nor where to begin. The rule of the page: greyed, its reason said.)
// (0.6.600) « À créer » and its « Créer » are gone: the sentence of an empty « À créer » (where to begin), and the
// bubble of « Créer » greyed (nothing to create, a text to write, its model, the video before it, Moodix AI at work, a
// work elsewhere). The Studio greys its own « Créer » for a take of the bobine (tests/studio.mjs).

test('the kinds of takes of the Bobine are in the order of the Archives: Tout, Images, Vidéos, Sons (0.6.194)', async () => {
  // (Audit of 21/11, B9: « Tout, Vidéos, Images, Sons » here, « Tout, Images, Vidéos, Sons » there.) (0.6.600) The
  // objects in 3D after them, as there (« 3D » here: the Prises are those of the whole page), under « Tout ⌄ ».
  const f = await setup().open();
  const words = f.kinds().map(line => line.textContent);
  assert.deepEqual(words, ['Tout', 'Images', 'Vidéos', 'Sons', '3D']);
  // (0.6.625) In the order of TYPE in the panel of the Archives: « Tout », then its kinds (but the bobines).
  assert.deepEqual(words, [
    'Tout',
    ...KINDS.filter(kind => kind.id !== 'bobine').map(kind => kind.label),
  ]);
  // Each shows what it says; the button says the kind shown.
  const shown = at => (f.kind(words[at]), f.said('library-number-text'));
  assert.deepEqual(
    [shown(1), shown(2), shown(3), shown(4), shown(0)],
    [['3'], ['1', '2'], ['4'], [], ['1', '2', '3', '4']],
  );
  shown(2);
  assert.deepEqual(
    [f.get('prises-sorte')[0].textContent, f.get('prises-sorte')[0].attributes['aria-label']],
    ['Vidéos', 'Type de prise : Vidéos'],
  );
});

// (0.6.600) No pieces in a line of « À créer » any more (Début, Fin, « + » and its lists, « À prolonger », greyed while
// a
// take is made): the cases of the panel of creation of the Studio give a take to create its images (editElement).
test('(0.6.210, 0.6.600) the images of a take given or taken away in the panel: the track Images follows', async () => {
  const f = await setup({ extra: photos(), create: () => new Promise(() => {}) }).open();
  lay(f);
  await f.later();
  const source = n => ({ conversationId: C, runId: id(n), output: 0 }),
    pins = () => laid(f).map(pin => [pin.style.backgroundImage, pin.textContent]),
    [first, second] = f.todos().map(plan => plan.id);
  // Its start given: its image on the track Images, as one dropped there; its end kept.
  assert.equal(f.ui.editElement(second, { photos: { start: source(5), end: source(6) } }), true);
  assert.deepEqual([f.element(1).photos, f.ui.state().montage.plans[1].photos], [
    { start: source(5), end: source(6) },
    { start: source(5), end: source(6) },
  ]);
  assert.deepEqual(pins(), [['url("/thumb/3")', 'Début'], ['url("/thumb/5")', 'Fin'], ['url("/thumb/5")', 'Début'], ['url("/thumb/6")', 'Fin']]);
  // The same images again: nothing changed, no step.
  const steps = f.ui.state().past;
  assert.deepEqual(
    [f.ui.editElement(second, { photos: { start: source(5), end: source(6) } }), f.ui.state().past],
    [false, steps],
  );
  // Its start taken away a moment later: gone from the track; one step of « Annuler » gives it back. (The changes of a
  // moment in the panel are one step.)
  f.tick(2000);
  f.ui.editElement(second, { photos: { start: null, end: source(6) } });
  assert.deepEqual(
    [f.ui.state().montage.plans[1].photos, pins().length, f.ui.state().past],
    [{ end: source(6) }, 3, steps + 1],
  );
  f.pageKey('z', { ctrlKey: true });
  assert.deepEqual(f.ui.state().montage.plans[1].photos, { start: source(5), end: source(6) });
  // Both taken away: no image of its own.
  f.ui.editElement(first, { photos: { start: null, end: null } });
  assert.equal(f.ui.state().montage.plans[0].photos, undefined);
  // While a take is made, nothing is changed: refused in the words of the bobine.
  f.write(1, 'Il regarde la mer.');
  void f.make(1);
  await settle();
  f.ui.editElement(second, { photos: { start: null, end: null } });
  assert.deepEqual([f.ui.state().montage.plans[1].photos, f.notices.at(-1)], [
    { start: source(5), end: source(6) },
    'Des prises sont en cours de création : attendez la fin, ou arrêtez.',
  ]);
  // A suite has no start of its own: it goes on from the end of its video.
  const g = await setup({ extra: photos(), width: 2000 }).open();
  g.get('montage-take')[0].ondblclick();
  g.press(find(g.root, 'montage-grip')[1], 500);
  g.pointer.move(700);
  g.pointer.up();
  g.ui.editElement(g.todos()[0].id, { photos: { start: source(3), end: source(5) } });
  assert.deepEqual(
    [g.element(0).suite, g.element(0).photos, laid(g).map(pin => pin.textContent)],
    [true, { start: null, end: source(5) }, ['Fin']],
  );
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
      void f.make(0, { all: true });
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
  // The series over, nothing made any more: the card opens its bobine. (0.6.600) « Arrêter » of the Studio.
  f.ui.stopSeries();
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
  void written.ui.askAgent();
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

test('la bobine changée juste avant qu’on change de projet se garde une fois, et reste ouverte', async () => {
  const sent = f => f.saves().map(call => [call.body.montage.id, call.body.montage.plans.length, call.body.archive === true]),
    changed = async (options = {}) => {
      const f = await setup(options).open();
      f.get('montage-take')[0].ondblclick();
      return f;
    };
  // Un autre projet choisi dans le fil juste après un changement.
  const f = await changed(),
    { id: ouverte } = f.ui.state().montage;
  f.move('p2');
  await f.later();
  // (0.6.604, l'atelier, étape 4) Dans les Archives dès qu'elle est gardée, ses fichiers demandés aussi.
  assert.deepEqual(sent(f), [[ouverte, 1, true]]);
  assert.deepEqual(f.calls.filter(call => call.route === 'montages/autoexport').map(call => call.body), [{ id: ouverte }]);

  // Les prises de l'autre projet lues avant que le changement ne se garde.
  const g = await changed();
  g.move('p2');
  g.ui.refreshed();
  await tours();
  await g.later();
  assert.deepEqual([sent(g).length, g.ui.state().montage.plans.length, g.ui.state().stored], [1, 1, true]);

  // Refusé : dit, et elle reste à garder.
  const refusing = {},
    r = await changed({ fail: refusing });
  refusing['montages/save'] = 'Disque plein.';
  r.move('p2');
  r.ui.refreshed();
  await tours();
  assert.equal(r.notices.at(-1), 'Non gardée : Disque plein.');
  delete refusing['montages/save'];
  assert.deepEqual([await r.ui.garder(), r.kept.size], [true, 1]);
});

test('a model said missing is asked again when the settings close or the page is drawn again (0.6.346)', async () => {
  // Downloaded in Paramètres › Modèles, it was said missing until the page was loaded again. (0.6.600) Its takes are
  // not made by « Créer » (toCreate) while it is missing; its download is the Studio's (no « Télécharger » here).
  const GB = 1024 ** 3,
    files = [{ file: 'ltx-2.5-int8.safetensors', size: 20 * GB, license: { name: 'Apache 2.0' } }],
    offer = { workflowId: 'ltx', files, bytes: 20 * GB, left: 20 * GB, needsToken: false, page: '' },
    waiting = [];
  let installed = false,
    slow = false;
  const answer = () => ({ workflowName: 'LTX 2.5', ...(installed ? {} : { missing: structuredClone(offer) }) }),
    estimate = () => (slow ? new Promise(done => waiting.push(() => done(answer()))) : answer());
  // Downloaded while the page was left (from a card of the chat, which says nothing to the Studio): drawn again.
  const { f: g } = await series({ estimate });
  assert.equal(g.ui.toCreate(), 0);
  installed = true;
  await g.ui.leave();
  g.root = g.ui.desk();
  await settle();
  await settle();
  assert.equal(g.ui.toCreate(), 2);
  // Downloaded in Paramètres over the page, the settings closed (studio.mjs `invalidate`): asked again, said as
  // it was until the server answers, even drawn again meanwhile.
  installed = false;
  const { f, foreseen } = await series({ estimate });
  assert.equal(f.ui.toCreate(), 0);
  const before = foreseen.length;
  installed = slow = true;
  f.ui.toolsChanged();
  f.ui.select(f.todos()[1].id);
  assert.deepEqual([foreseen.length, waiting.length, f.ui.toCreate()], [before + 1, 1, 0]);
  waiting.shift()();
  await settle();
  await settle();
  assert.equal(f.ui.toCreate(), 2);
  // A model there is not asked again.
  f.ui.toolsChanged();
  assert.equal(foreseen.length, before + 1);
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
  void f.make(0, { all: true });
  await turns();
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

// (0.6.600) « Créations du projet », the list of the images of a piece of « À créer », is gone with it: the cases of
// the panel of creation of the Studio take the images of the project (tests/studio.mjs).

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
    names = f => f.bobines().map(([name]) => name),
    question = f => f.get('bobine-ask').filter(item => item.tagName === 'SPAN').map(item => item.textContent);
  // The last changed, it comes first in the list of the project: the one opened is the other.
  const f = await setup({ stored: [broken, kept], fail: { ['montages/' + id(901)]: why } }).open();
  assert.deepEqual(f.calls.map(call => call.route), ['montages', 'montages/' + id(900)]);
  assert.deepEqual([f.ui.state().montage.id, f.ui.state().status], [id(900), '']);
  assert.deepEqual(names(f).slice(0, 2), ['Le pêcheur à l’aube', 'Le phare (illisible)']);
  // (0.6.939) Pressed in the menu: what can be done with it is asked at once, nothing read; « Garder » leaves it.
  f.pick(id(901));
  await settle();
  assert.deepEqual(
    [f.ui.state().montage.id, f.calls.some(call => call.route === 'montages/' + id(901)), question(f)],
    [id(900), false, ['Supprimer « Le phare (illisible) » ?']],
  );
  f.get('bobine-ask-no')[0].onclick();
  assert.deepEqual([question(f).length, f.calls.some(call => call.route === 'montages/remove')], [0, false]);
  // « Supprimer »: its file alone goes; the bobine open stays, the list is not read again. Pressed twice, it
  // never takes out the bobine open.
  f.pick(id(901));
  await settle();
  const go = f.get('bobine-ask-go')[0],
    lues = () => f.calls.filter(call => call.route === 'montages').length,
    avant = lues();
  go.onclick();
  go.onclick();
  await settle();
  assert.deepEqual(
    f.calls.filter(call => call.route === 'montages/remove').map(call => call.body),
    [{ id: id(901) }],
  );
  assert.deepEqual(
    [f.notices, f.ui.state().montage.id, f.ui.state().stored],
    [['Bobine mise à la corbeille.'], id(900), true],
  );
  assert.deepEqual(names(f), ['Le pêcheur à l’aube']);
  assert.deepEqual([lues(), f.ui.state().status], [avant, '']);
  // The one open is taken out as before, by its own question.
  f.pick('remove');
  assert.deepEqual(question(f), ['Supprimer « Le pêcheur à l’aube » ?']);
  // Refused: said, and back in the menu.
  const g = await setup({
    stored: [broken, kept],
    fail: { ['montages/' + id(901)]: why, 'montages/remove': 'Fichier tenu par un autre programme.' },
  }).open();
  g.pick(id(901));
  await settle();
  g.get('bobine-ask-go')[0].onclick();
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
  assert.deepEqual(soundPieces(f).map(piece => piece.style.left), [pc(2.5, 20), pc(3, 20)]);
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
    shown = () => [f.get('montage-track-name').slice(1).map(name => name.title), f.root.dataset.audio];
  assert.deepEqual([shown(), rows()], [[['Audio 1', 'Audio 2'], '2'], [[id(13), id(15)], [id(14)]]]);
  // The effect dragged to 6 s: its row held while the hand drags it (the timeline does not shrink under it), then one.
  f.press(soundPieces(f).find(piece => piece.dataset.id === id(14)), 200);
  f.pointer.move(600);
  assert.deepEqual([shown(), rows()], [[['Audio 1', 'Audio 2'], '2'], [[id(13), id(15)], [id(14)]]]);
  f.pointer.up();
  assert.deepEqual([shown(), rows()], [[['Audio'], '1'], [[id(13), id(14), id(15)]]]);
  // A music laid at the start, over the one there: on the second row, below it; taken out, one row again.
  f.get('montage-take')[3].ondblclick();
  const laid = f.ui.state().montage.sounds.at(-1).id;
  assert.deepEqual([shown(), rows()], [[['Audio 1', 'Audio 2'], '2'], [[id(13), id(14), id(15)], [laid]]]);
  soundPieces(f).find(piece => piece.dataset.id === laid).onkeydown({ key: 'Delete' });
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
  soundPieces(f)[0].onclick();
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

test('(0.6.897) the head of the takes is its tools alone: no title, no number, no tabs', async () => {
  // (Léo le 13/12 : « retirer totalement le titre prise et le titre distribution ».)
  const f = await setup().open();
  assert.deepEqual(
    f.get('prises-tete').map(head => head.children.map(tool => tool.className.split(' ').at(-1))),
    [['prises-sorte', 'montage-projets', 'montage-search', 'montage-archives']],
  );
  assert.equal(under(f.root).some(item => item.tagName === 'H2'), false);
  assert.deepEqual([f.get('bobine-side-tab'), f.get('bobine-panel-name'), f.get('bobine-panel-count')], [[], [], []]);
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

// (0.6.457, Bobine Pro, lot 2, B01-B02) The screen, and the row of its reading under it.
test('(0.6.457, Bobine Pro, B01) the row under the screen: the time, the loop and the sound, five buttons in the middle, the format, the full screen', async () => {
  const empty = await setup().open();
  // Nothing on the bobine: nothing to go to.
  assert.deepEqual(find(empty.get('montage-transport')[0], 'montage-step').map(step => step.disabled), [true, true, true, true]);
  const f = await setup().open();
  for (const at of [0, 1]) f.get('montage-take')[at].ondblclick();
  const transport = f.get('montage-transport')[0],
    words = group => find(transport, group)[0].children.map(child => child.attributes['aria-label'] ?? child.className.split(' ')[0]);
  // (0.6.893) The loop and the sound after the time, at the left: the right keeps the format and the full screen.
  assert.deepEqual(find(transport, 'montage-times')[0].children.map(child => child.className), ['montage-clock', 'montage-clock-total', 'montage-tool montage-loop', 'montage-tool montage-mute']);
  assert.deepEqual(words('montage-controls'), ['Au début (Origine)', 'Prise précédente', 'Lire la bobine', 'Prise suivante', 'À la fin (Fin)']);
  // (0.6.519) Its resolution beside its format. (0.6.867) Both lists unseen, le bouton du format les montre.
  assert.deepEqual(words('montage-tools'), [
    'Format de la bobine',
    'Résolution de la bobine',
    'format-choix',
    'Plein écran',
  ]);
  assert.deepEqual(
    ['montage-format', 'montage-resolution'].map(name => find(transport, name)[0]?.hidden),
    [true, true],
  );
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
  assert.deepEqual([f.get('montage-play')[0].title, signe(f.get('montage-play')[0].children[0])], ['Lecture (Espace)', 'k-play']);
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
  assert.deepEqual([play.title, play.attributes['aria-label'], signe(play.children[0])], ['Pause (Espace)', 'Mettre en pause', 'k-pause']);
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
  assert.deepEqual([f.ui.state().playing, f.ui.state().head, play.title, signe(play.children[0])], [false, 8, 'Lecture (Espace)', 'k-play']);
});

test('(0.6.821) shown whole, the bobine has its line of progress: the time gone by, the line that goes there, its length', async () => {
  // (His feedback of 05/12: « une barre de progression qu’on peut cliquer et faire glisser ».) Six seconds of takes,
  // twenty shown on 2000 pixels.
  const f = await setup({ width: 2000 }).open();
  for (const at of [1, 2]) f.get('montage-take')[at].ondblclick();
  const [section] = f.get('montage-screen'),
    [bar] = find(f.get('montage-frame')[0], 'screen-progress'),
    [gone, line, whole] = bar.children;
  // In the page it is out of sight (studio/bobine.css): nothing is said on it.
  f.press(f.get('montage-ruler')[0], 100);
  f.pointer.up();
  await f.later();
  assert.deepEqual([f.ui.state().head, gone.textContent, whole.textContent], [1, '00.00', '00.00']);
  let focused = 0;
  section.focus = () => void focused++;
  try {
    shown.fullscreenElement = section;
    section.onfullscreenchange();
    assert.deepEqual([gone.textContent, whole.textContent, line.value], ['01.00', '06.00', '167']);
    // Pulled to its middle: the bobine goes there, its clock with it; let go, the keys are the screen's again.
    line.onpointerdown();
    line.value = '500';
    line.oninput();
    assert.deepEqual([f.ui.state().head, f.said('montage-clock'), gone.textContent, focused], [3, ['03.00'], '03.00', 0]);
    line.onchange();
    assert.equal(focused, 1);
    // In the hand of the keyboard: → a second on, the space bar reads the bobine.
    line.onkeydown({ key: 'ArrowRight', preventDefault() {} });
    assert.equal(f.ui.state().head, 4);
    line.onkeydown({ key: ' ', preventDefault() {} });
    assert.equal(f.ui.state().playing, true);
    line.onkeydown({ key: ' ', preventDefault() {} });
    assert.equal(f.ui.state().playing, false);
  } finally {
    delete shown.fullscreenElement;
  }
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

test('(0.6.463) a button of the row pressed with the mouse gives the keys back to the preview, pressed with the keyboard, each keeps them', async () => {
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
    assert.deepEqual([frame.style.aspectRatio, frame.style['--ratio'], f.ui.state().playing], [`${width} / ${height}`, String(width / height), true]);
    assert.deepEqual(
      [format.value, { ...format.children.find(option => option.value === '9:16').dataset }],
      ['9:16', { face: '9:16', note: `${width} × ${height}` }],
    );
    // Ctrl + Z: its format back, the same preview.
    f.pageKey('z', { ctrlKey: true });
    assert.deepEqual([f.ui.state().montage.format, f.get('montage-screen')[0], format.value], ['16:9', section, '16:9']);
    // The creations of the project read again (a take made meanwhile): the same preview, the film read still.
    f.ui.refreshed();
    await settle();
    assert.deepEqual([f.get('montage-screen')[0], f.ui.state().playing], [section, true]);
    // (0.6.868) Out of the whole screen too, a format chosen keeps the preview: its frame takes the shape.
    shown.fullscreenElement = null;
    f.get('montage-format')[0].value = '1:1';
    f.get('montage-format')[0].onchange();
    assert.equal(f.get('montage-screen')[0], section);
  } finally {
    delete shown.fullscreenElement;
  }
});

test('(0.6.457, Bobine Pro, B01-B03) the screen names only a take to create, or one not in the project any more; a take laid shows its picture alone', async () => {
  const f = await setup({ stored: [suiteOf(6)], extra: [made(7, 120)] }).open();
  await settle();
  await settle();
  const caption = () => f.said('montage-caption')[0];
  assert.deepEqual([f.ui.state().head, caption()], [0, '']);
  // Its suite, under the head: « À créer », in the middle of the frame.
  f.button('Prise suivante').onclick();
  assert.deepEqual([f.ui.state().head, caption(), f.said('montage-blank-word')], [5, '', ['À créer']]);
});

// (0.6.458, Bobine Pro, lot 3, B01) The takes of the project.
test('(0.6.458, Bobine Pro, B01) « Prises »: its loupe and « Archives du projet » in its head; a tile, its picture in a frame and at its foot « Prise n » with its length or the sign of an image', async () => {
  // (0.6.600, his rule of 04/12) « Tout ⌄ » after them, which unfolds the kinds; a tile, three things: its picture,
  // « Prise n », the icon of its kind (no length any more).
  const f = await setup().open();
  const [head] = find(f.get('montage-takes')[0], 'prises-tete');
  // (0.6.896) The search in the head itself: its loupe, and its field that opens in place, towards the left. (0.6.910,
  // « il faut que la loupe, elle soit à droite pour qu'elle bouge pas ») The loupe after its field.
  const [sorts, projets, search, ...others] = head.children;
  assert.deepEqual([projets.attributes['aria-label'], signe(projets.children[0])], ['Prises de « Default project »', 'k-regl']);
  assert.deepEqual(
    [search.className, search.dataset.open, search.children.map(part => part.className), search.children[0].tabIndex],
    ['montage-search', 'false', ['montage-search-words', 'bouton-icone montage-seek'], -1],
  );
  assert.deepEqual(
    [search.children[1], ...others].map(tool => [tool.attributes['aria-label'], tool.title, signe(tool.children[0])]),
    [
      ['Chercher une prise', 'Chercher une prise', 'k-cherche'],
      ['Archives du projet', 'Archives du projet', 'k-grille'],
    ],
  );
  assert.equal(f.button('Chercher une prise').attributes['aria-expanded'], 'false');
  // (The kinds stay in the order of the Archives, 0.6.194: the maquette drew « Tout · Vidéos · Images · Sons ».)
  assert.deepEqual([sorts.attributes['aria-label'], sorts.className], ['Type de prise : Tout', 'neuf menu-choix prises-sorte']);
  // (0.6.841, « il faut vraiment qu'on garde le même format partout ») The tile of the Archives (take-tile.mjs): its
  // picture, its number at its top left (0.6.923: the pictogram of its kind before it), its star, its foot with
  // « J'aime » and « Je n'aime pas »; a sound, its name and its wave in place of a picture, its pictogram and its length
  // in its foot.
  const tiles = f.get('montage-take'),
    clip = ['library-pick', 'library-shade', 'library-number', 'library-foot'];
  assert.deepEqual(
    tiles.map(tile => [tile.children.map(child => child.className), tile.children[0].children.map(child => child.tagName + '.' + child.className)]),
    [
      [clip, ['IMG.']],
      [clip, ['IMG.']],
      [clip, ['IMG.']],
      [['library-pick', 'library-shade', 'library-number', 'library-sound', 'library-foot'], []],
    ],
  );
  // Its number alone, as there (« 1 », not « Prise 1 »): (0.6.928) a button that chooses the take, as in the Archives,
  // what it does in its bubble.
  assert.deepEqual(
    tiles.map(tile => [find(tile, 'library-number-text')[0].textContent, find(tile, 'library-number')[0].dataset.tip]),
    [
      ['1', 'Choisir la prise 1'],
      ['2', 'Choisir la prise 2'],
      ['3', 'Choisir la prise 3'],
      ['4', 'Choisir la prise 4'],
    ],
  );
  assert.deepEqual([find(tiles[0], 'library-number')[0].tagName, f.get('library-box').length], ['BUTTON', 4]);
  const [sound] = find(tiles[3], 'library-sound');
  assert.deepEqual(
    [sound.children.map(child => child.className), find(sound, 'library-wave')[0].children.length],
    [['library-sound-name', 'library-wave'], 40],
  );
  assert.deepEqual(
    find(tiles[3], 'library-foot')[0].children.map(child => [child.className, child.textContent]),
    [
      ['library-type', '30.00 S'],
      ['library-marks', ''],
    ],
  );
});

test('(Léo, 22/12) « Archives du projet », at the head of the Prises: the Archives on the project in hand; no list view any more', async () => {
  const f = await setup().open();
  f.button('Archives du projet').onclick();
  assert.deepEqual(f.calls.filter(call => call.route === 'archives').map(call => call.body), ['inbox']);
  assert.deepEqual([f.button('En liste'), f.button('En grille'), f.get('montage-grid')[0].dataset.layout], [undefined, undefined, undefined]);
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

test('(0.6.458, Bobine Pro, B01) « Chercher une prise »: its field in the head (0.6.896), the takes found at each letter, the rest of the page untouched; Échap empties it, then closes it', async () => {
  const extra = [
    take(12, 'video', { prompt: 'Une fusée décolle à l’aube', workflowName: 'LTX 2.5', parameters: { frames: 48, fps: 24 } }),
    take(120, 'image', { prompt: 'Astronaut on the Moon' }),
  ];
  const f = await setup({ extra }).open();
  // (0.6.600) No « À créer » any more: the timeline beside them.
  const screen = f.get('montage-screen')[0],
    create = f.get('montage-timeline')[0];
  f.button('Chercher une prise').onclick();
  const [field] = f.get('montage-search-words');
  assert.deepEqual(
    [field.type, field.value, field.placeholder, field.attributes['aria-label'], f.focused(), f.button('Fermer la recherche').attributes['aria-expanded']],
    ['search', '', 'Numéro ou mots du texte', 'Chercher une prise', field, 'true'],
  );
  // (0.6.896) In the head, opened in place: no row of its own under it; the kinds are laid over the takes (their
  // anchor takes no room).
  assert.deepEqual(f.get('montage-takes')[0].children[0].children.map(part => part.className), ['prises-tete', 'montage-grid planche']);
  assert.deepEqual([f.get('montage-search')[0].dataset.open, field.tabIndex], ['true', 0]);
  const type = words => {
    field.value = words;
    field.oninput();
    return f.said('library-number-text').filter(Boolean);
  };
  const all = f.said('library-number-text');
  assert.deepEqual(all.slice().sort(), ['1', '12', '120', '2', '3', '4']);
  const order = words => all.filter(name => words.includes(name));
  // Descendues dans les prises, une recherche les reprend de leur haut.
  const grille = f.get('montage-takes')[0].children[0].children[1];
  grille.scrollTop = 900;
  assert.deepEqual(type('1'), order(['1', '12', '120']));
  assert.equal(grille.scrollTop, 0);
  assert.deepEqual(type('12'), order(['12', '120']));
  assert.deepEqual(type('FUSEE'), ['12']);
  assert.deepEqual(type('fusée aube'), ['12']);
  assert.deepEqual(type('ltx'), ['12']);
  assert.deepEqual(type('moon'), ['120']);
  assert.deepEqual(type('prise 2'), ['2']);
  assert.deepEqual([type('lune'), f.said('montage-none')], [[], ['Aucune prise ne correspond à « lune ».']]);
  // Only the takes shown were drawn again: the field keeps the hand, the screen and « À créer » are those they were.
  assert.deepEqual(
    [f.get('montage-search-words')[0], f.focused(), f.get('montage-screen')[0], f.get('montage-timeline')[0]],
    [field, field, screen, create],
  );
  // A kind chosen: the search stays, with it.
  type('1');
  f.kind('Images');
  const [again] = f.get('montage-search-words');
  assert.deepEqual([again.value, f.said('library-number-text')], ['1', ['120']]);
  // Échap: emptied (the takes of the kind back), then closed (the loupe has the hand).
  const escape = () => again.onkeydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  escape();
  assert.deepEqual([again.value, f.said('library-number-text').sort()], ['', ['120', '3']]);
  escape();
  assert.deepEqual(
    [f.get('montage-search')[0].dataset.open, f.focused(), f.button('Chercher une prise').attributes['aria-expanded']],
    ['false', f.button('Chercher une prise'), 'false'],
  );
  // The loupe again: an empty field (nothing looked for is kept once it is closed).
  f.button('Chercher une prise').onclick();
  assert.equal(f.get('montage-search-words')[0].value, '');
  f.button('Fermer la recherche').onclick();
  assert.deepEqual([f.get('montage-search')[0].dataset.open, f.focused()], ['false', f.button('Chercher une prise')]);
});

test('(0.6.459, Bobine Pro, B01) the takes show their pictures along them and the wave of their sound, each film read once, two at once', async () => {
  // The film of a take is asked at the address its output gives the first time the timeline shows it; until it comes,
  // its thumbnail every 62 px. A video: its pictures above, its wave under them; an image: its picture, a flat wave; a
  // sound: its wave on all of it. (0.6.600) Every 44 px, the bobine being lower under the Studio (FRAME).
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
  const piece = n => [...f.plans(), ...soundPieces(f)].find(item => item.dataset.id === f.ui.state().montage[n === 33 ? 'sounds' : 'plans'].find(laid => laid.source.runId === id(n)).id),
    cells = n => find(piece(n), 'montage-piece-frame').map(cell => [cell.style.backgroundImage, cell.style.backgroundPosition ?? null]),
    wave = n => {
      const [shown] = find(piece(n), 'montage-piece-wave');
      return [shown.dataset.state, String(shown.style['--wave']).slice(0, 24)];
    };
  // Their names first; until their films come, their thumbnails every 44 px, no wave; an image: flat.
  assert.deepEqual([31, 32, 34].map(n => piece(n).children[0].textContent), ['Prise 31', 'Prise 32', 'Prise 34']);
  assert.deepEqual([cells(31).length, cells(32).length, cells(34).length], [8, 4, 3]);
  assert.deepEqual(cells(31)[0], ['url("/thumb/31")', null]);
  assert.deepEqual([wave(31), wave(34), wave(33)], [['', 'none'], ['flat', 'none'], ['', 'none']]);
  // Its film come: the pictures of its strip, each the one at the middle of what shows of it; its wave.
  answer(31, { rate: 12, sound: true, levels: Array.from({ length: 120 }, (_, at) => at % 100), frames: 20, stripUrl: '/media/strips/31?key=s31' });
  await settle();
  assert.deepEqual(
    cells(31).map(([picture, place]) => [picture, place]),
    [1, 3, 6, 9, 11, 14, 17, 19].map(index => ['url("/media/strips/31?key=s31")', `${-index * 44}px 0`]),
  );
  assert.equal(find(piece(31), 'montage-piece-frame')[0].style.backgroundSize, '880px 44px');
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

// (0.6.600) No card of « À créer » any more (what it is above its instants, its model at the right, its text, its
// pieces, its edge lit under the head): the panel of creation of the Studio says a take of the bobine
// (tests/studio.mjs).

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
  // (0.6.600) No card any more: the model of a take to create is chosen in the panel of creation of the Studio, which
  // gives it to the Bobine (editElement, by its family); said on its take of the timeline. Its list and its « + » are
  // the panel's. (The next takes made with it: set aside after the test of n° 1, 2, 3 and 8 of the 0.6.464.)
  const todo = at => f.ui.state().montage.plans[at].todo,
    choose = (plan, family) => f.ui.editElement(plan, { model: family });
  // LTX 2.5 for both at first; the take of 25 s in three parts of what LTX 2.5 makes at once.
  assert.deepEqual(
    [f.models(), f.element(0).family, f.element(1).parts, f.ui.toCreate()],
    [['LTX 2.5', 'LTX 2.5'], 'ltx25', 3, 4],
  );
  // MiniMax H3 for the suite: kept in the take, said on its take of the timeline; asked to it (as « Créer » counts its
  // takes, which the panel says).
  assert.equal(choose(id(982), 'minimax_h3'), true);
  assert.deepEqual(
    [todo(1), f.element(0).family, f.models(), f.ui.toCreate()],
    [{ prompt: 'Il marche.', suite: true, model: 'minimax_h3' }, 'minimax_h3', ['MiniMax H3', 'LTX 2.5'], 4],
  );
  await settle();
  assert.ok(estimated.some(wanted => wanted.verb === 'extend_video' && wanted.args.workflow === 'minimax-h3' && !wanted.args.end_image));
  // The new take to MiniMax H3: two parts of 12,5 s, the button counts again; its images kept, greyed, not sent.
  choose(id(983), 'minimax_h3');
  assert.deepEqual([todo(2).model, f.element(1).parts, f.ui.toCreate()], ['minimax_h3', 2, 3]);
  assert.deepEqual(f.ui.state().montage.plans[2].photos, { start: image(3), end: image(5) });
  await settle();
  // (Asked once for each kind of take, its length aside: the one laid before was asked for it.)
  assert.ok(estimated.some(wanted => wanted.verb === 'create_video' && wanted.args.workflow === 'minimax-h3' && !wanted.args.start_image));
  // pi H3: it makes 14,375 s at once and no suite: the take of 25 s is not made, said in its card (0.6.464: « 14,3 s »,
  // a length the take may have). (0.6.600) Said once « Créer » is pressed for it.
  choose(id(983), 'pi_h3');
  await f.make(1);
  assert.deepEqual(
    [f.states()[1][2], f.ui.toCreate()],
    [
      'pi H3 fait 14,3 s au plus d’un coup et ne prolonge pas une vidéo : ' +
        'raccourcissez la prise, ou choisissez LTX 2.5 ou MiniMax H3.',
      1,
    ],
  );
  // Back to LTX 2.5: nothing was thrown away, three parts again.
  choose(id(983), 'ltx25');
  assert.deepEqual(
    [todo(2).model, f.element(1).parts, f.ui.toCreate(), f.ui.state().montage.plans[2].photos],
    ['ltx25', 3, 4, { start: image(3), end: image(5) }],
  );
  // Created: the suite first, asked to MiniMax H3 by its name, without an image of end; then the take, to LTX 2.5.
  void f.make(0, { all: true });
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
    // (0.6.600) What is made, never answered here: « Créer » is pressed for what it says, not to make it.
    create: () => new Promise(() => {}),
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
  // (0.6.600) No card any more: the model of each take on its take of the timeline (its family, as the panel of
  // creation
  // of the Studio is told it), chosen there (editElement). What its card noted of a length its model makes otherwise is
  // gone with it; why a take cannot be made is said once « Créer » is pressed for it.
  const familyOf = plan => f.ui.element(plan).family,
    planOf = plan => f.ui.state().montage.plans.find(item => item.id === plan),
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
  assert.deepEqual(f.models(), ['MiniMax H3', 'pi H3', 'MiniMax H3', 'LTX 2.5']);
  assert.deepEqual(
    [id(1002), id(1003), id(1004), id(1005)].map(familyOf),
    ['minimax_h3', 'pi_h3', 'minimax_h3', 'ltx25'],
  );
  assert.equal(planOf(id(1004)).todo.model, 'inconnu');
  // (Asked as « Créer » counts its takes, which the panel says: once the server answered, all but the one of LTX 2.5.)
  f.ui.toCreate();
  await settle();
  for (const asked of [['extend_video', 'minimax-h3'], ['create_video', 'pi-h3'], ['create_video', 'minimax-h3'], ['create_video', 'ltx-25']])
    assert.ok(estimated.some(item => item.join() === asked.join()), asked.join());
  assert.equal(f.ui.toCreate(), 3);
  // Wan 2.2 chosen for the take of 6 s: refused in its card, in a length it may have (it makes 5,063 s at most).
  f.ui.editElement(id(1004), { model: 'wan22' });
  await f.make(2);
  assert.deepEqual(
    [planOf(id(1004)).todo.model, f.states()[2][2]],
    [
      'wan22',
      'Wan 2.2 fait 5 s au plus d’un coup et ne prolonge pas une vidéo : ' +
        'raccourcissez la prise, ou choisissez LTX 2.5 ou MiniMax H3.',
    ],
  );
  // A take laid with a click has no image: Wan 2.2, which animates one, is not given it; it has MiniMax H3, by default.
  const bare = click();
  assert.deepEqual([bare.todo, familyOf(bare.id)], [{ prompt: '' }, 'minimax_h3']);
  // MiniMax H3 chosen last; an image laid as « une nouvelle prise, qui part de cette image »: MiniMax H3 would leave the
  // image out, so the take has pi H3, which makes 5,17 s at least: said in its card, with those that make 5 s from it.
  f.ui.editElement(id(1003), { model: 'minimax_h3' });
  assert.equal(planOf(id(1003)).todo.model, 'minimax_h3');
  const started = laid(() => {
    f.get('montage-take').find(tile => tile.dataset.id === id(3)).ondragstart({ dataTransfer: { setData() {} } });
    const target = f.get('is-new')[0],
      over = { ...event(0), stopPropagation() {} };
    target.ondragover(over);
    target.ondrop({ ...event(0), stopPropagation() {} });
  });
  assert.deepEqual(
    [started.todo, started.photos, familyOf(started.id)],
    [{ prompt: '' }, { start: image(3) }, 'pi_h3'],
  );
  // A take laid with a click now: MiniMax H3 makes it as it is. (0.6.600) Set aside below: the model chosen in the
  // panel
  // is not the one the next takes are made with.
});

// (0.6.600, B04) The model chosen in the panel for a take of the bobine is the one of the takes laid next.
test('(0.6.600) the model chosen in the panel for a take of the bobine is the one of the next ones', async () => {
  const models = bobineModels(),
    byFamily = Object.fromEntries(models.map(model => [model.family, model])),
    f = await setup({
      videoModels: () => models,
      modelFor: (verb, family) => byFamily[family]?.[verb]?.id ?? null,
      longestFor: (verb, family) => byFamily[family]?.[verb]?.longest ?? null,
      estimate: async () => ({ workflowName: 'LTX 2.5' }),
    }).open();
  f.lanes()[0].onclick({ clientX: 300, target: f.lanes()[0] });
  f.ui.editElement(f.todos()[0].id, { model: 'minimax_h3' });
  f.lanes()[0].onclick({ clientX: 990, target: f.lanes()[0] });
  assert.deepEqual(f.todos().map(plan => plan.todo.model), ['minimax_h3', 'minimax_h3']);
});

// (0.6.600) The list of the models of a card of « À créer » (the keys after a model chosen, its instants on a second
// line, the note of a low window) is gone with it: the model of a take of the bobine is the panel’s.

test('(0.6.464, relecture des lots 5 et 6, n° 9) the models are read again once a download made in the Bobine ends, or the settings closed: the model there is no longer in amber in their list, and a take without a model of its own has it again', async () => {
  // (0.6.600) No download in the Bobine any more (it is the Studio's): its models read again once the settings close (a
  // model downloaded in Paramètres › Modèles, or by the Studio), and a take without a model of its own has it again.
  const GB = 1024 ** 3,
    offer = { workflowId: 'ltx-25', files: [{ file: 'ltx-2.5.safetensors', size: 20 * GB, license: { name: 'Apache 2.0' } }], bytes: 20 * GB, left: 20 * GB, needsToken: false, page: '' },
    relists = [],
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
  // LTX 2.5 lacking: LTX 2.5 for the take of 25 s towards an image of end, which none here makes as it is; MiniMax H3 for
  // its suite, the first here that makes one. Nothing to create meanwhile.
  f.ui.toCreate();
  await settle();
  assert.deepEqual(
    [f.models(), f.todos().map((_, at) => f.element(at).family), f.ui.toCreate()],
    [['LTX 2.5', 'MiniMax H3'], ['ltx25', 'minimax_h3'], 0],
  );
  // Downloaded meanwhile, the settings closed: their list read again; LTX 2.5 for both, as before it lacked.
  here = true;
  f.ui.toolsChanged();
  await settle();
  await settle();
  assert.deepEqual(
    [relists, f.models(), f.todos().map((_, at) => f.element(at).family)],
    [[true], ['LTX 2.5', 'LTX 2.5'], ['ltx25', 'ltx25']],
  );
  f.ui.toCreate();
  await settle();
  assert.equal(f.ui.toCreate(), 4);
  // Closed again: read again too.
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
  // (0.6.600) Given in the panel of creation of the Studio (its references: editElement), no longer chosen in a card
  // of « À créer » nor dropped on it: kept in the take, small on its take of the timeline, sent under their role; those
  // its model does not take dimmed there, never thrown away.
  const todo = () => f.ui.state().montage.plans[2].todo,
    faces = () =>
      find(f.plans()[2], 'montage-piece-subject').map(face => [face.style.backgroundImage, face.dataset.left]),
    given = subjects => f.ui.editElement(id(993), { subjects });
  // Two with LTX 2.5: kept in the take, small on its take of the timeline, not on the track Images.
  given([image(6), image(7)]);
  assert.deepEqual([todo().subjects, f.element(1).subjects], [[image(6), image(7)], [image(6), image(7)]]);
  assert.deepEqual(faces(), [['url("/thumb/6")', 'false'], ['url("/thumb/7")', 'false']]);
  assert.deepEqual(laid(f).map(pin => pin.style.backgroundImage), ['url("/thumb/5")']);
  // To MiniMax H3: one more subject, its third.
  f.ui.editElement(id(993), { model: 'minimax_h3' });
  given([image(6), image(7), image(8)]);
  assert.deepEqual(todo(), { prompt: 'Il se lève.', model: 'minimax_h3', subjects: [image(6), image(7), image(8)] });
  // Back to LTX 2.5: the third kept, dimmed on its take.
  f.ui.editElement(id(993), { model: 'ltx25' });
  assert.deepEqual([todo().subjects.length, faces().map(face => face[1])], [3, ['false', 'false', 'true']]);
  // The first taken away: the third is the second, sent.
  given([image(7), image(8)]);
  assert.deepEqual([todo().subjects, faces().map(face => face[1])], [[image(7), image(8)], ['false', 'false']]);
  // Nine at most (what MiniMax H3 takes); none: no subject kept.
  given(Array.from({ length: 12 }, () => image(6)));
  assert.equal(todo().subjects.length, 9);
  given([]);
  assert.equal(todo().subjects, undefined);
  given([image(8), image(6)]);
  // Created: its subjects under their role, with its images, to LTX 2.5.
  f.ui.editElement(id(993), { photos: { start: image(3), end: image(5) } });
  void f.make(1);
  await settle();
  assert.deepEqual([asked[0].verb, asked[0].args.workflow, asked[0].args.start_image, asked[0].args.end_image, asked[0].args.reference], ['create_video', 'ltx-25', { output: id(3) }, { output: id(5) }, [{ output: id(8) }, { output: id(6) }]]);
});

test('(0.6.466, relecture du lot 7, n° 2) its model leaves the subjects of a take their place on it', async () => {
  // (0.6.600) What else this test read was in a card of « À créer » (an image refused on a card, the keys after a list
  // of
  // a piece, the note of subjects made in parts, the list of the models): gone with it.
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
  // (n° 2) On the timeline, how many subjects each take to create has: its model's name leaves them their place
  // (studio/bobine.css, measured in the page), or goes when less than 30 px would be left to it.
  assert.deepEqual(f.plans().map(piece => piece.dataset.subjects), [undefined, undefined, '2', '1']);
});

// (0.6.604, l'atelier, étape 4) The point of « Enregistrer » and its bubble (none for a bobine never put in the
// Archives, n° 2 of the défauts of 27/11) are gone with it: each change kept puts the bobine there.

// (0.6.600) The notes of a card of « À créer » (its subjects that go to its first part alone, in the bubble of its
// parts in a low window) are gone with it.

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
  // (0.6.600) Its model on its take, and « Créer » counts the take: LTX 2.5 is there.
  f.ui.toCreate();
  await settle();
  assert.deepEqual([f.models(), f.element(0).family, f.ui.toCreate()], [['LTX 2.5'], 'ltx25', 1]);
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
  // (La place d'une nouvelle prise, à la fin, est à part.)
  const pins = () => find(f.photos(), 'montage-photo').filter(item => item.dataset.plan),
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
  // The words of its card: what its « + » says of the same place. (0.6.600) No card any more.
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
  assert.deepEqual(find(g.photos(), 'montage-photo').filter(item => item.dataset.plan).map(item => item.dataset.tip), [start, end]);
  // (Ten seconds on 1000 pixels: the first half of the take is its start.)
  g.get('montage-take').find(item => item.dataset.id === id(6)).ondragstart({ dataTransfer: { setData() {} } });
  g.photos().ondrop(event(50));
  assert.deepEqual([g.notices.at(-1), g.ui.state().montage.plans[0].photos ?? null], [start, null]);
});

// (0.6.600) The note of a card of « À créer » made longer by its model (the bubble of its instants in a low window) is
// gone with it.

// (0.6.600) What was said above « Créer » of « À créer » in a low window is gone with it.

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

test('(0.6.510) a film of the Chat: a new bobine named after the conversation, its request asked, its takes lit', async () => {
  const video = (family, name, more = {}) => ({
      family,
      name,
      sound: true,
      create_video: { id: family, name, roles: {}, longest: 15, ...more },
      extend_video: null,
    }),
    // LTX 2.5 lacks its files here; MiniMax H3 alone is ready.
    models = [video('ltx25', 'LTX 2.5', { missing: { files: [] } }), video('minimax_h3', 'MiniMax H3')],
    { f, asked, answer } = await asking({
      videoModels: () => models,
      stored: [reel(700, 'Un film d’astronaute')],
    });
  const before = f.ui.state().montage.id;
  // Nothing holds it: said so to its card.
  assert.deepEqual(f.ui.filmWait(), { kind: '', said: '' });
  const made = await f.ui.film({ request: '  ' + ASTRONAUT + '  ', name: 'Un film  d’astronaute' });
  // Its name is taken in the project: « … 2 ». Kept at once, empty.
  assert.deepEqual([made.project, made.name, made.id === before], ['inbox', 'Un film d’astronaute 2', false]);
  assert.deepEqual([f.kept.get(made.id).name, f.kept.get(made.id).plans], ['Un film d’astronaute 2', []]);
  await turns();
  // Opened in place of the bobine shown, and asked at once.
  const now = f.ui.state();
  assert.deepEqual([now.montage.id, now.montage.name], [made.id, 'Un film d’astronaute 2']);
  assert.deepEqual([asked.length, asked[0].request, asked[0].plans, Boolean(now.arranging)], [1, ASTRONAUT, 0, true]);
  assert.equal(f.ui.filmQueued(made.id), false);
  await answer(THREE);
  // Laid in takes to create, each with LTX 2.5 by name though MiniMax H3 alone is ready here (his answer of 28/11).
  assert.deepEqual(
    f.ui.state().montage.plans.map(plan => [plan.todo.prompt, plan.to - plan.from, plan.todo.model]),
    THREE.add.map(item => [item.text, 10, 'ltx25']),
  );
  // (0.6.553, the mock-up of 1/12, f1) Its three takes lit; « Créer » waits. (0.6.710) No summary over a field: the
  // conversation says it.
  const litTakes = () => f.get('montage-piece').filter(piece => piece.dataset.aiLit === 'take');
  assert.deepEqual([litTakes().length, f.ui.state().making, f.get('bobine-said').length], [3, null, 0]);
  // One of them changed by the user: its light goes, the others keep theirs. (0.6.600) In the panel of creation.
  const first = f.ui.state().montage.plans[0].id;
  f.ui.editElement(first, { prompt: 'Un autre texte.' });
  await settle();
  assert.deepEqual([litTakes().length, litTakes().some(piece => piece.dataset.id === first)], [2, false]);
  // The next request, from the conversation, is the user's own: its takes made with the model last chosen, unlit.
  const next = f.ui.arrange('Encore un plan.');
  await settle();
  await answer({ say: 'Un plan de plus.', fill: [], add: [THREE.add[0]] });
  assert.deepEqual([(await next).count, litTakes().length], [1, 0]);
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

test('(0.6.510) a work outside holds the request of the new bobine; a receipt opens its bobine again and asks it (0.6.710)', async () => {
  let why = 'Génération en cours dans cette conversation : attendez sa fin.';
  const asked = [],
    f = await setup({
      busyWith: () => why,
      create: async () => null,
      arrange: (wanted, { signal }) => new Promise(resolve => asked.push({ request: wanted.request, signal, resolve })),
    }).open();
  assert.deepEqual(f.ui.filmWait(), { kind: 'outside', said: 'Une création est en cours.' });
  const made = await f.ui.film({ request: ASTRONAUT, name: '' });
  await turns();
  // Without a name: « Film ». Its bobine is open; asked once the work is over.
  assert.deepEqual([made.name, f.ui.state().montage.id], ['Film', made.id]);
  assert.deepEqual([asked.length, f.ui.filmQueued(made.id)], [0, true]);
  // (Moodix answering is no creation: the card of a film says nothing of it.)
  why = 'Moodix répond dans cette conversation : attendez la fin de sa réponse.';
  assert.deepEqual(f.ui.filmWait(), { kind: '', said: '' });
  why = '';
  f.ui.busyChanged();
  await turns();
  assert.deepEqual([asked.length, asked[0].request, Boolean(f.ui.state().arranging)], [1, ASTRONAUT, true]);
  // Stopped: nothing laid. (0.6.710) Its receipt opens the bobine again and asks it again: no field to leave it in.
  f.ui.stopArranging();
  f.pick('new');
  await turns();
  assert.notEqual(f.ui.state().montage.id, made.id);
  f.ui.filmAgain({ id: made.id, request: ASTRONAUT });
  await turns();
  assert.deepEqual([f.ui.state().montage.id, asked.length, asked[1].request, f.ui.filmQueued(made.id)], [made.id, 2, ASTRONAUT, false]);
  // What could not be laid is said in a notice.
  asked[1].resolve({ arrangement: null });
  await turns();
  assert.equal(f.notices.at(-1), 'Le film n’a pas été posé : Moodix AI n’a rien répondu.');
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
  // A new bobine: 16:9 · 1344 × 768; 1920 × 1088 chosen, then a format: 1080p still, in its size there.
  pick('montage-resolution', '1920x1088');
  assert.deepEqual(size(), ['16:9', 1920, 1088]);
  pick('montage-format', '9:16');
  assert.deepEqual(size(), ['9:16', 1088, 1920]);
  // 21:9 has no 1080p a bobine may have: its nearest by points; (0.6.865) every size it has, none left out.
  pick('montage-format', '21:9');
  assert.deepEqual(size(), ['21:9', 1792, 768]);
  assert.deepEqual(lines(), [
    ['672x288', '', false],
    ['896x384', '', false],
    ['1344x576', '576p', false],
    ['1792x768', '720p', false],
  ]);
  // A size it may not have changes nothing.
  pick('montage-resolution', '1920x1088');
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
  const held = 'Taille fixée : la bobine a déjà des vidéos, en 1:1 · 768 × 768. Retirez-les pour la changer.';
  for (const name of ['montage-format', 'montage-resolution']) {
    const { className, title, disabled } = list(name);
    assert.deepEqual([className.includes('is-held'), title, disabled], [true, held, false]);
  }
  pick('montage-format', '16:9');
  pick('montage-resolution', '1024x1024');
  assert.deepEqual(size(), ['1:1', 768, 768]);
  // The video taken away, the size is free again.
  f.plans()[1].onkeydown({ key: 'Delete' });
  assert.equal(list('montage-format').className.includes('is-held'), false);
  pick('montage-resolution', '512x512');
  assert.deepEqual(size(), ['1:1', 512, 512]);
});

// Not one whose size was chosen by hand.
test('(0.6.519) an empty bobine nobody sized takes the format and the size of its first video', async () => {
  const upright = take(20, 'video', {
      parameters: { frames: 48, fps: 24 },
      outputs: [{ take: 20, originalUrl: '/media/20', thumbUrl: '/thumb/20', width: 288, height: 512 }],
    }),
    f = await setup({ extra: [upright] }).open(),
    numbered = (item, n) => find(item, 'library-number-text')[0]?.textContent === String(n),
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
  // Its size chosen by hand (the same 1344 × 768): kept, the video goes into it.
  Object.assign(f.get('montage-resolution')[0], { value: '1344x768' }).onchange();
  tile().ondblclick();
  assert.deepEqual(size(), ['16:9', 1344, 768]);
});

// (0.6.519) The size a bobine starts from, as before the two lists: 16:9, 1344 × 768 (720p), a new one too.
test('(0.6.519) a new bobine starts at 16:9, 1344 × 768, whatever the one before was given', async () => {
  const f = await setup().open(),
    size = () => [f.ui.state().montage.format, f.ui.state().montage.width, f.ui.state().montage.height],
    chosen = name => f.get(name)[0].children.find(option => option.selected)?.value;
  assert.deepEqual([...size(), chosen('montage-resolution')], ['16:9', 1344, 768, '1344x768']);
  // Another format and resolution chosen by hand, then « + Nouvelle bobine »: none of them taken into it.
  Object.assign(f.get('montage-format')[0], { value: '9:16' }).onchange();
  Object.assign(f.get('montage-resolution')[0], { value: '1088x1920' }).onchange();
  assert.deepEqual(size(), ['9:16', 1088, 1920]);
  f.get('montage-take')[0].ondblclick();
  await f.later();
  f.pick('new');
  await settle();
  const plans = f.ui.state().montage.plans.length;
  assert.deepEqual([...size(), plans, chosen('montage-resolution')], ['16:9', 1344, 768, 0, '1344x768']);
});

// (0.6.865, his word of 10/12: « je suis sur Wan 2.2 […] grisé dans vidéo mais pas dans la bobine ») The sizes of the
// bobine follow the models of its takes to create, as the Studio greys them: in its list, and in the bar of the Studio.
test('(0.6.865) the sizes a model of a take to create does not make are greyed in the bobine, with why', async () => {
  const models = bobineModels(),
    byFamily = Object.fromEntries(models.map(model => [model.family, model])),
    limits = max => ({ width: { min: 256, max, multipleOf: 16 }, height: { min: 256, max, multipleOf: 16 } }),
    workflows = { 'wan-22': { name: 'Wan 2.2', limits: limits(1280) }, 'ltx-25': { name: 'LTX 2.5', limits: limits(2048) } },
    wan = 'Wan 2.2 fait au plus 1280 px de côté.',
    stored = {
      schemaVersion: 1,
      id: id(1100),
      name: 'Le port',
      format: '16:9',
      width: 1024,
      height: 576,
      fps: 24,
      sounds: [],
      plans: [{ id: id(1101), at: 0, kind: 'video', todo: { prompt: 'Un bateau.' }, from: 0, to: 4, frame: 'fit', volume: 1 }],
    };
  WORKFLOWS.of = (verb, workflowId) => (verb === 'create_video' ? (workflows[workflowId] ?? null) : null);
  try {
    const f = await setup({
      stored: [stored],
      create: () => new Promise(() => {}),
      videoModels: () => models,
      modelFor: (verb, family) => byFamily[family]?.[verb]?.id ?? null,
      longestFor: (verb, family) => byFamily[family]?.[verb]?.longest ?? null,
    }).open();
    await settle();
    const list = () => f.get('montage-resolution')[0],
      off = () => list().children.filter(option => option.disabled).map(option => [option.value, option.title]),
      size = () => [f.ui.state().montage.width, f.ui.state().montage.height];
    // LTX 2.5 (its default): every size.
    assert.deepEqual(off(), []);
    // Wan 2.2 chosen for the take: those over 1280 px greyed with why, in the list and in what the Studio is given.
    f.ui.editElement(id(1101), { model: 'wan22' });
    await settle();
    const refused = [
      ['1344x768', wan],
      ['1600x896', wan],
      ['1920x1088', wan],
    ];
    assert.deepEqual(off(), refused);
    const shape = f.ui.reelShape();
    assert.deepEqual(
      [shape.resolution, shape.resolutions.filter(line => line.off).map(line => [line.value, line.off])],
      ['1024x576', refused],
    );
    // One of them chosen, in the list or from the bar of the Studio: nothing changes.
    Object.assign(list(), { value: '1920x1088' }).onchange();
    f.ui.setReelResolution('1600x896');
    assert.deepEqual(size(), [1024, 576]);
    // One it makes: taken. Another format: the largest size it makes there under the one kept, never one it refuses.
    f.ui.setReelResolution('768x448');
    assert.deepEqual(size(), [768, 448]);
    f.ui.setReelResolution('1024x576');
    f.ui.setReelFormat('9:16');
    assert.deepEqual([f.ui.state().montage.format, ...size()], ['9:16', 576, 1024]);
  } finally {
    WORKFLOWS.of = null;
  }
});

test('le bouton du format de la bobine : l’échelle vient de ses listes, sa taille hors d’elles n’y compte jamais', async () => {
  // A bobine at 1280 × 720, a size of none of its lists (they say 1344 × 768 in 16:9).
  const stored = { schemaVersion: 1, id: id(1110), name: 'Le quai', format: '16:9', width: 1280, height: 720, fps: 24, sounds: [], plans: [] },
    f = await setup({ stored: [stored] }).open();
  await settle();
  assert.deepEqual([f.ui.state().montage.width, f.ui.state().montage.height], [1280, 720]);
  // Its own size is among those of its format, marked out of the lists; no other is.
  const marked = FORMATS.flatMap(format => f.ui.reelSizes(format.id).filter(size => size.outside).map(size => [format.id, size.width, size.height]));
  assert.deepEqual(marked, [['16:9', 1280, 720]]);
  // L'échelle est celle des listes, quel que soit le format ; sa propre taille est à sa vraie place.
  const model = format => ({ formats: FORMATS.map(item => ({ id: item.id, ratio: item.ratio, off: '' })), format, sizes: id => f.ui.reelSizes(id) }),
    { echelle, points } = poserLesPoints(model('16:9')),
    mienne = points.find(point => point.taille.outside);
  assert.ok(echelle > 0);
  assert.equal(poserLesPoints(model('9:16')).echelle, echelle);
  assert.equal(poserLesPoints({ ...model('16:9'), sizes: id => f.ui.reelSizes(id).filter(size => !size.outside) }).echelle, echelle);
  assert.deepEqual([mienne.x, mienne.y], [1280 * echelle, 720 * echelle]);
});

// (0.6.600) The note of a card of « À créer » whose model does not make the size of the bobine is gone with it.

test('(0.6.528) an object in 3D among « Prises »: its picture and « 3D », greyed with its reason', async () => {
  const object = take(9, 'object', {
      workflowName: 'TRELLIS',
      outputs: [{ take: 9, originalUrl: '/media/9.glb', pictureUrl: '/picture/9', thumbUrl: '/picture/9' }],
    }),
    f = await setup({ extra: [object] }).open(),
    tile = f.get('montage-take').find(item => item.dataset.kind === 'object');
  assert.ok(tile, 'there, not hidden');
  // (0.6.600) Greyed for the bobine only: a click shows it on the screen of the page (the Studio shows objects in 3D).
  // (0.6.841) A click opens it in the window of a take, as every take of the Prises.
  const [picture] = find(tile, 'library-pick');
  assert.deepEqual(
    [picture.title, tile.attributes['aria-disabled'], picture.attributes['aria-label'], tile.className, tile.draggable],
    [
      'Prise 9. Un objet 3D ne va pas sur la bobine.',
      undefined,
      'Prise 9, objet 3D',
      'library-tile montage-take is-refused',
      // (22/12) Elle se tire : la scène du Studio la prend, la bobine non.
      true,
    ],
  );
  // Its picture, never its GLB; « 3D » where an image has its sign and a clip its length. (0.6.600) The icon of its
  // kind. (0.6.923) Its full pictogram before its number, as in the Archives.
  assert.deepEqual(
    picture.children.map(item => item.src),
    ['/picture/9'],
  );
  assert.deepEqual(find(tile, 'library-kind')[0].children.map(signe), ['k-objet', 'k-objet']);
  // A double click, Maj+Entrée, a drag: nothing laid; Entrée opens it at once as a click does (its click, no detail).
  tile.ondblclick();
  tile.onkeydown({ key: 'Enter', shiftKey: true, preventDefault() {} });
  let pris = false;
  tile.ondragstart({ preventDefault() {} });
  for (const lane of f.lanes()) lane.ondragover?.({ preventDefault: () => (pris = true), dataTransfer: { types: [] }, clientX: 10 });
  tile.ondragend();
  const { plans, sounds } = f.ui.state().montage;
  assert.deepEqual([f.plans().length, plans.length, sounds.length, pris], [0, 0, 0, false]);
  picture.onclick({ detail: 0 });
  assert.deepEqual(
    f.calls.filter(call => call.route === 'window').map(call => call.body),
    [object.id],
  );
});

// (0.6.750) Mesuré le 05/12 : la Distribution lue à l'ouverture du Studio refaisait toutes les Prises (1 350 prises,
// 11 300 nœuds remplacés à l'identique) pour changer le nombre de son onglet ; le Studio ouvert après les
// Paramètres passait de 2,37 s à 2,99 s. Elles restent ; ce nombre seul change.
test('the Distribution read leaves the Prises as they are (0.6.750): (0.6.897) their marks alone are painted again', async () => {
  // A character whose image is the first take of the project, a place no take shows.
  let members = null;
  const mara = { id: id(901), kind: 'character', name: 'Mara', aliases: [], always: '', pictures: [{ runId: null }] },
    phare = { id: id(902), kind: 'place', name: 'Le phare', aliases: [], always: '', pictures: [] },
    panel = {
      memberOfTake: record => (members?.includes(mara) && record.id === mara.pictures[0].runId ? { member: mara, role: 'reference' } : null),
      orphans: () => (members ?? []).filter(member => !member.pictures.length),
      sheetOf: () => null,
      openSheet: () => {},
      closeSheet: () => {},
      redraw: () => {},
    };
  const menus = [];
  const f = await setup({ castPanel: panel, cast: () => members, castMenu: (member, tile) => menus.push([member.name, tile.textContent]) }).open();
  const before = f.get('montage-takes')[0],
    tiles = () => f.get('montage-take'),
    first = tiles()[0];
  mara.pictures[0].runId = first.dataset.id;
  assert.ok(before, 'the Prises are shown');
  assert.deepEqual([tiles().map(tile => tile.dataset.cast ?? ''), f.get('montage-cast-orphan')], [['', '', '', ''], []]);
  // Read with a character alone: the same Prises, the same tiles, its image marked (0.6.923: the pictogram of a
  // character before its number).
  members = [mara];
  f.ui.castChanged();
  assert.deepEqual([f.get('montage-takes')[0], tiles()[0]], [before, first], 'the same Prises, not made again');
  assert.deepEqual(tiles().map(tile => tile.dataset.cast ?? ''), ['character', '', '', '']);
  assert.deepEqual(find(first, 'library-kind')[0].children.map(signe), ['k-perso', 'k-perso']);
  // A place no take shows: a tile of its own before the takes (the Prises are drawn again for it).
  members = [mara, phare];
  f.ui.castChanged();
  assert.deepEqual(
    [f.get('montage-cast-orphan').map(tile => [tile.textContent, tile.dataset.cast]), tiles().map(tile => tile.dataset.cast ?? '')],
    [[['Le phare', 'place']], ['character', '', '', '']],
  );
  // (0.6.920) A right click on it: its menu (its sheet, « Supprimer »), the page's own menu kept away.
  let prevented = 0;
  f.get('montage-cast-orphan')[0].oncontextmenu({ preventDefault: () => prevented++ });
  assert.deepEqual([menus, prevented], [[['Le phare', 'Le phare']], 1]);
  // No more a character: its mark goes.
  members = [phare];
  f.ui.castChanged();
  assert.deepEqual(tiles().map(tile => tile.dataset.cast ?? ''), ['', '', '', '']);
});

test('(23/12) la bobine repliée puis ouverte montre les images de chaque plan ; plus haute, elle les refait à sa taille', async () => {
  // (Vu sur la vraie carte : un film fait dans le Chat, la bobine ouverte ensuite, ses plans noirs.)
  const prise = take(41, 'video', { parameters: { frames: 160, fps: 16 }, outputs: [{ take: 41, originalUrl: '/media/41', thumbUrl: '/thumb/41', filmUrl: '/media/films/41?key=k' }] }),
    { getBoundingClientRect } = Fake.prototype;
  let haut = 0;
  Fake.prototype.getBoundingClientRect = function () {
    return this.className?.includes?.('montage-piece-frames') ? { width: haut ? 300 : 0, height: haut } : { ...getBoundingClientRect.call(this), ...(haut ? {} : { width: 0, height: 0 }) };
  };
  try {
    const f = await setup({ base: false, extra: [prise], takeFilm: async () => ({ rate: 12, sound: false, levels: [], frames: 20, stripUrl: '/media/strips/41?key=s' }) }).open();
    f.get('montage-take').find(item => item.dataset.id === id(41)).ondblclick();
    await settle();
    const cases = () => find(f.plans()[0], 'montage-piece-frame').map(cell => [cell.style.width, cell.style.backgroundImage]);
    assert.deepEqual(cases(), []);
    haut = 100;
    f.ui.mesurer();
    assert.deepEqual(cases()[0], ['100px', 'url("/media/strips/41?key=s")']);
    haut = 60;
    f.ui.mesurer();
    assert.deepEqual(cases()[0], ['60px', 'url("/media/strips/41?key=s")']);
  } finally {
    Fake.prototype.getBoundingClientRect = getBoundingClientRect;
  }
});

// Les gestes au hasard, à graine fixe : ce qu'un geste donne ne dépend que d'où la main finit, et « Annuler » rend tout.
const auHasard = graine => () => {
  graine = (graine + 0x6d2b79f5) | 0;
  let t = Math.imul(graine ^ (graine >>> 15), 1 | graine);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const VIDE = { schemaVersion: 1, format: '16:9', width: 1344, height: 768, fps: 24, plans: [], sounds: [] };
const plan = (n, at, to = 5, more = {}) => ({ id: id(n), at, source: { conversationId: C, runId: id(1), output: 0 }, kind: 'video', from: 0, to, frame: 'fit', volume: 1, ...more });
const imageA = (n, at, to) => {
  const { volume: _volume, ...image } = plan(n, at, to, { kind: 'image', source: { conversationId: C, runId: id(3), output: 0 } });
  return image;
};

test('un bord tiré jusqu’à la prise voisine puis ramené ne l’entraîne pas, et le trou d’avant est rendu', async () => {
  // Sur 3000 pixels, une seconde en fait 100 : une image de 3 s, un trou, une vidéo à 5 s, un trou, une autre à 12 s.
  const f = await setup({ stored: [{ ...VIDE, id: id(900), name: 'Trous', plans: [imageA(11, 0, 3), plan(12, 5), plan(13, 12)] }], width: 3000 }).open(),
    places = () => f.ui.state().montage.plans.map(un => [un.at, un.from, un.to]),
    depart = places();
  // La fin de l'image, deux secondes sur la vidéo, puis où elle était.
  f.press(find(f.root, 'montage-grip')[0], 300);
  for (const x of [700, 300]) f.pointer.move(x);
  f.pointer.up();
  assert.deepEqual(places(), depart);
  // Le début de la dernière vidéo, coupé, tiré contre celle d'avant, puis où il était.
  const debut = () => find(f.plans()[2], 'montage-grip')[0];
  f.press(debut(), 1200);
  f.pointer.move(1400);
  f.pointer.up();
  await f.later();
  assert.deepEqual(places()[2], [14, 2, 5]);
  f.press(debut(), 1400);
  for (const x of [900, 1400]) f.pointer.move(x);
  f.pointer.up();
  assert.deepEqual(places()[2], [14, 2, 5]);
});

test('des gestes au hasard : seul l’endroit où la main finit compte, tout s’annule et tout se rétablit', async () => {
  const sans = ({ createdAt: _cree, updatedAt: _change, ...montage }) => JSON.stringify(montage);
  for (let graine = 1; graine <= 12; graine++) {
    const R = auHasard(graine),
      plans = [];
    for (let n = 0, at = 0; n < 8; n++) {
      at += R() < 0.5 ? Math.round(R() * 30) / 10 : 0;
      const to = 1 + Math.round(R() * 40) / 10;
      plans.push(R() < 0.4 ? imageA(20 + n, at, to) : plan(20 + n, at, to));
      at += to;
    }
    const f = await setup({ stored: [{ ...VIDE, id: id(900), name: 'Au hasard', plans }] }).open(),
      etat = () => sans(f.ui.state().montage),
      depart = etat();
    for (let geste = 0; geste < 8; geste++) {
      const avant = etat(),
        pas = f.ui.state().past,
        rang = Math.floor(R() * 8),
        bord = Math.floor(R() * 3),
        prise = () => (bord ? find(f.plans()[rang], 'montage-grip').at(bord - 1 ? -1 : 0) : f.plans()[rang]),
        de = Math.round(R() * 1000),
        chemin = Array.from({ length: 3 }, () => Math.round(R() * 1000)),
        suivre = async points => {
          f.press(prise(), de);
          for (const x of points) f.pointer.move(x);
          f.pointer.up();
          await f.later();
          // (Une suite à créer tirée au bout d'une vidéo a chaque fois un identifiant neuf.)
          return etat().replaceAll(/"id":"000001\d\d-/g, '"id":"neuf-');
        };
      if (Math.abs(chemin[2] - de) < 4) continue;
      const tire = await suivre(chemin);
      // (Un geste qui ne change rien n’est pas une étape.)
      if (f.ui.state().past > pas) f.ui.undo();
      assert.equal(etat(), avant, `graine ${graine}, geste ${geste} : annulé`);
      assert.equal(tire, await suivre(chemin.slice(2)), `graine ${graine}, geste ${geste} : le chemin compte`);
    }
    const arrivee = etat();
    while (f.ui.undo());
    assert.equal(etat(), depart);
    while (f.ui.redo());
    assert.equal(etat(), arrivee);
  }
});

test('une bobine neuve supprimée pendant son premier enregistrement ne revient pas', async () => {
  const f = await setup().open();
  f.ui.lay(f.runs[0]);
  const enregistre = f.later();
  f.pick('remove');
  f.get('bobine-ask-go')[0].onclick();
  await enregistre;
  for (let tour = 0; tour < 4; tour++) await settle();
  assert.deepEqual([f.kept.size, f.ui.state().montage.plans.length, f.notices], [0, 0, ['Bobine mise à la corbeille.']]);
});

test('un geste fait pendant l’enregistrement qui précède un changement de bobine est gardé', async () => {
  const f = await setup({ stored: [{ ...VIDE, id: id(900), name: 'Une', plans: [plan(11, 0)] }, { ...VIDE, id: id(910), name: 'Deux' }] }).open();
  f.ui.lay(f.runs[0]);
  f.pick(id(910));
  // (L'enregistrement est parti, l'autre bobine n'est pas encore là.)
  for (let tour = 0; tour < 7; tour++) await null;
  assert.deepEqual([f.saves().length, f.ui.state().montage.id], [1, id(900)]);
  f.ui.lay(f.runs[1]);
  for (let tour = 0; tour < 4; tour++) await settle();
  assert.deepEqual([f.ui.state().montage.id, f.kept.get(id(900)).plans.length], [id(910), 3]);
});

test('« Exporter » reste le même bouton quand la bobine est redessinée : son menu ouvert ne se ferme pas', async () => {
  const f = await setup().open(),
    bouton = f.get('bobine-export')[0];
  f.ui.lay(f.runs[0]);
  f.ui.fileChanged();
  assert.equal(f.get('bobine-export')[0], bouton);
});

test('une prise remplacée ou prolongée depuis l’écran reste à son instant, entre deux trous ; cadre, son et coupe gardés', async () => {
  const son = { id: id(61), source: { conversationId: C, runId: id(4), output: 0 }, track: 'effects', at: 32, from: 0, to: 1, volume: 1 },
    bobine = { ...VIDE, id: id(900), name: 'Trous', plans: [plan(11, 0), plan(12, 10, 4, { from: 1, frame: 'fill', volume: 0 }), plan(13, 30)], sounds: [son] },
    nette = take(77, 'video', { parameters: { frames: 80, fps: 16 } }),
    longue = take(78, 'video', { parameters: { frames: 160, fps: 16 } }),
    apres = async (...action) => {
      const f = await setup({ stored: [bobine], extra: [nette, longue] }).open();
      assert.equal(f.ui.putFromAction(...action), true);
      const { plans, sounds } = f.ui.state().montage;
      return [plans.map(un => [un.at, un.from, un.to, un.frame, un.volume]), sounds[0].at];
    };
  const [un, deux, trois] = [[0, 0, 5, 'fit', 1], [10, 1, 4, 'fill', 0], [30, 0, 5, 'fit', 1]];
  assert.deepEqual(await apres(id(12), nette), [[un, deux, trois], 32]);
  // La dernière : le son posé sur elle ne bouge pas.
  assert.deepEqual(await apres(id(13), nette), [[un, deux, trois], 32]);
  // Prolongée : la suite vient juste après elle, pas au bout du trou.
  assert.deepEqual(await apres(id(12), longue, { after: true }), [[un, deux, [13, 5, 10, 'fill', 0], trois], 32]);
});

test('une prise « introuvable » cliquée après un plan à créer : l’écran la nomme, il ne reste pas sur « À créer »', async () => {
  const bobine = {
    schemaVersion: 1, id: id(901), name: 'Le phare', format: '16:9', width: 1344, height: 768, fps: 24,
    plans: [
      { id: id(11), kind: 'video', from: 0, to: 5, volume: 1, todo: { prompt: 'La lampe s’allume' } },
      { id: id(12), source: { conversationId: C, runId: id(77), output: 0 }, kind: 'video', from: 0, to: 2, frame: 'fit', volume: 1 },
    ],
    sounds: [],
  };
  const f = await setup({ stored: [bobine] }).open();
  f.ui.seek(0);
  assert.deepEqual(f.said('montage-blank-word'), ['À créer']);
  f.plans()[1].onclick({ detail: 1 });
  assert.deepEqual([f.ui.state().head, f.said('montage-blank-word')], [5, ['Prise introuvable']]);
});

test('une bobine pas encore gardée ne remplace pas ce que le serveur a de plus récent, et ne refait pas une bobine supprimée', async () => {
  const quittee = async () => {
      const tout = await refusee({ changed: true });
      tout.f.move('p2');
      tout.f.ui.refreshed();
      await tours();
      return tout;
    },
    plusRecente = f => f.kept.set(id(900), { ...f.kept.get(id(900)), plans: [plan(77, 40, 5, { source: { conversationId: C, runId: id(2), output: 0 } })], updatedAt: '2026-11-20T04:00:00.000Z' }),
    supprimee = ({ f, fail }) => {
      f.kept.delete(id(900));
      fail['montages/save'] = Object.assign(new Error('Cette bobine n’existe plus.'), { code: 'bobine-n-existe-plus' });
    };
  // De retour : les deux prises.
  const un = await quittee();
  plusRecente(un.f);
  delete un.fail['montages/save'];
  un.f.move('inbox');
  un.f.ui.refreshed();
  await tours();
  assert.equal(un.f.kept.get(id(900)).plans.length, 2);
  assert.ok(un.f.kept.get(id(900)).plans.some(({ id: qui }) => qui === id(77)));
  // Avant de fermer : les deux aussi.
  const deux = await quittee();
  plusRecente(deux.f);
  delete deux.fail['montages/save'];
  assert.equal(await deux.f.ui.garder(), true);
  assert.equal(deux.f.kept.get(id(900)).plans.length, 2);
  // Supprimée pendant ce temps : ni d'elle-même, ni avant de fermer, ni quand la page l'apprend.
  const trois = await quittee();
  supprimee(trois);
  trois.f.move('inbox');
  trois.f.ui.refreshed();
  await tours(12);
  assert.deepEqual([trois.f.ui.state().montage.id, trois.f.kept.has(id(900)), await trois.f.ui.garder()], [id(910), false, true]);
  assert.equal(trois.f.notices.at(-1), '« Une » a été supprimée dans une autre fenêtre.');
  const quatre = await quittee();
  supprimee(quatre);
  assert.deepEqual([await quatre.f.ui.garder(), await quatre.f.ui.garder(), quatre.f.kept.has(id(900))], [true, true, false]);
  const cinq = await quittee();
  await cinq.f.ui.changedThere({ id: id(900), retiree: true });
  assert.equal(await cinq.f.ui.garder(), true);
});

test('une bobine jamais enregistrée reste aussi quand on change de projet', async () => {
  const fail = { 'montages/save': 'Disque plein.' },
    f = await setup({ fail }).open();
  f.ui.lay(f.runs[0]);
  const { id: sienne } = f.ui.state().montage;
  f.move('p2');
  f.ui.refreshed();
  await tours();
  f.move('inbox');
  f.ui.refreshed();
  await tours();
  assert.deepEqual([f.ui.state().montage.id, f.ui.state().montage.plans.length, f.kept.size], [sienne, 1, 0]);
  delete fail['montages/save'];
  assert.equal(await f.ui.garder(), true);
  assert.equal(f.kept.get(sienne).plans.length, 1);
});

test('le projet où l’on était est supprimé : la bobine pas encore gardée reste, et se garde', async () => {
  const { f, fail, plans } = await refusee();
  f.move('p2');
  f.ui.refreshed();
  await tours();
  assert.deepEqual([f.ui.state().montage.id, plans()], [id(900), 1]);
  delete fail['montages/save'];
  assert.equal(await f.ui.garder(), true);
  assert.deepEqual([Object.keys(f.saves().at(-1).body).includes('project'), f.kept.get(id(900)).plans.length], [false, 1]);
});

test('la bobine demandée aux Archives s’ouvre une fois celle à l’écran gardée', async () => {
  const { f, fail } = await refusee();
  f.move('p2');
  f.ui.refreshed();
  await tours();
  delete fail['montages/save'];
  f.move('inbox');
  f.ui.wanted(id(910));
  f.ui.refreshed();
  await tours(12);
  assert.deepEqual([f.ui.state().montage.id, f.kept.get(id(900)).plans.length], [id(910), 1]);
});

test('« garder » dit si tout l’est : un geste d’à peine un instant compris, un refus non', async () => {
  const fail = {},
    f = await setup({ stored: [{ ...VIDE, id: id(900), name: 'Une' }], fail }).open();
  f.ui.lay(f.runs[0]);
  assert.deepEqual([await f.ui.garder(), f.kept.get(id(900)).plans.length], [true, 1]);
  fail['montages/save'] = 'Disque plein.';
  f.ui.lay(f.runs[1]);
  assert.equal(await f.ui.garder(), false);
  // Un refus sans un mot en est un aussi : il n’est pas redemandé sans fin.
  fail['montages/save'] = new Error('');
  assert.equal(await f.ui.garder(), false);
});

test('une bobine supprimée ailleurs pendant qu’elle s’enregistre : la page la quitte, sans attendre sans fin', async () => {
  const fail = {},
    f = await setup({ stored: [{ ...VIDE, id: id(900), name: 'Une' }, { ...VIDE, id: id(910), name: 'Deux' }], fail }).open();
  f.ui.lay(f.runs[0]);
  f.kept.delete(id(900));
  fail['montages/save'] = Object.assign(new Error('Cette bobine n’existe plus.'), { code: 'bobine-n-existe-plus' });
  assert.equal(await f.ui.garder(), true);
  assert.equal(f.ui.state().montage.id, id(910));
});

test('(24/12) dans les Prises du Studio aussi, le choix changé, la question « Supprimer » s’en va : une prise laissée ne part pas', async () => {
  const parties = [],
    f = await setup({ removeAll: async records => (parties.push(records.map(record => record.id)), records) }).open(),
    numero = n => find(f.get('montage-take')[n], 'library-number')[0],
    bande = () => f.get('library-bar')[0],
    supprimer = () => find(bande(), 'library-act').find(button => button.children[1]?.textContent === 'Supprimer').onclick(),
    question = () => find(bande(), 'studio-item-confirm')[0];
  for (const n of [0, 1, 2]) numero(n).onclick({});
  supprimer();
  assert.ok(question());
  numero(1).onclick({});
  assert.equal(question(), undefined);
  // Une prise de plus : elle non plus n'a pas été demandée.
  supprimer();
  numero(3).onclick({});
  assert.equal(question(), undefined);
  // Redemandée, elle porte sur ce qui est choisi ; une marque donnée ne la ferme pas.
  supprimer();
  find(bande(), 'library-act').find(button => button.children[1]?.textContent === 'Favoris').onclick();
  assert.ok(question());
  find(question(), 'studio-confirm-yes')[0].onclick();
  await settle();
  assert.deepEqual(parties, [[id(1), id(3), id(4)]]);
});

test('(24/12) un nom qu’on tape reste sous la main quand la bobine change pendant ce temps', async () => {
  const f = await setup({ stored: [{ ...VIDE, id: id(900), name: 'Une', plans: [plan(11, 0)], updatedAt: '2026-11-20T03:00:00.000Z' }], changed: true }).open();
  f.pick('rename');
  const champ = f.get('bobine-name')[0];
  champ.value = 'Le phare';
  // Le serveur pose un plan qu'il vient de faire.
  f.kept.set(id(900), { ...f.kept.get(id(900)), plans: [plan(11, 0), plan(12, 5)], updatedAt: '2026-11-20T04:00:00.000Z' });
  await f.ui.changedThere({ projet: 'inbox', id: id(900), revision: '2026-11-20T04:00:00.000Z', name: 'Une' });
  assert.equal(f.plans().length, 2);
  assert.deepEqual([f.get('bobine-name')[0] === champ, champ.value], [true, 'Le phare']);
  champ.onkeydown({ key: 'Enter' });
  assert.equal(f.ui.state().montage.name, 'Le phare');
});

test('(24/12) un plan retiré ailleurs pendant qu’on en tire le bord : le geste s’arrête là, sans erreur', async () => {
  const f = await setup({ stored: [{ ...VIDE, id: id(900), name: 'Une', plans: [plan(11, 0), plan(12, 5)] }], changed: true }).open();
  for (const bord of ['is-start', 'is-end']) {
    f.kept.set(id(900), { ...f.kept.get(id(900)), plans: [plan(11, 0), plan(12, 5)] });
    f.press(find(f.plans()[1], bord)[0], 500);
    f.pointer.move(bord === 'is-start' ? 520 : 480);
    await f.later();
    const revision = new Date(Date.parse(f.kept.get(id(900)).updatedAt) + 5000).toISOString();
    f.kept.set(id(900), { ...f.kept.get(id(900)), plans: [plan(11, 0)], updatedAt: revision });
    await f.ui.changedThere({ projet: 'inbox', id: id(900), revision, name: 'Une' });
    assert.equal(f.ui.state().montage.plans.length, 1);
    assert.doesNotThrow(() => f.pointer.move(bord === 'is-start' ? 540 : 460));
    f.pointer.up();
    assert.equal(f.ui.state().montage.plans.length, 1);
    f.ui.undo();
    await f.later();
  }
});

test('(24/12) une prise posée pendant que les bobines du projet se lisent va au bout de celle qui s’ouvre', async () => {
  const f = setup({ stored: [{ ...VIDE, id: id(900), name: 'Une', plans: [plan(11, 0)] }] });
  f.root = f.ui.desk();
  f.ui.lay(f.runs[1]);
  await tours();
  await f.later();
  const { montage } = f.ui.state();
  assert.deepEqual([montage.id, montage.plans.map(un => un.source.runId), f.kept.size], [id(900), [id(1), id(2)], 1]);
  assert.equal(f.kept.get(id(900)).plans.length, 2);
});

test('(24/12) un autre projet choisi pendant qu’un export se prépare ou qu’une bobine se supprime : c’est bien celle d’avant', async () => {
  let ailleurs = () => {};
  const f = await setup({ stored: [{ ...VIDE, id: id(900), name: 'Une', plans: [plan(11, 0)] }], ensureConversation: async () => (ailleurs(), C) }).open();
  ailleurs = () => (f.move('p2'), f.ui.refreshed());
  await f.ui.exportFilm();
  assert.deepEqual(f.calls.filter(call => call.route === 'montages/export').map(call => call.body), [{ project: 'inbox', id: id(900), conversation: C }]);
  const g = await setup({ stored: [{ ...VIDE, id: id(900), name: 'Une', plans: [plan(11, 0)] }] }).open();
  g.pick('remove');
  g.get('bobine-ask-go')[0].onclick();
  g.move('p2');
  g.ui.refreshed();
  await tours();
  assert.deepEqual(g.calls.filter(call => call.route === 'montages/remove').map(call => call.body), [{ id: id(900) }]);
});

test('(24/12) la glissière du zoom reste sous la main : la bobine s’élargit sans être redessinée', async () => {
  const f = await setup().open();
  f.get('montage-take')[0].ondblclick();
  const [glissiere] = f.get('bobine-zoom-range'),
    [morceau] = f.plans(),
    vue = () => [f.ui.state().zoom, f.get('bobine-reel-inner')[0].style['--zoom'], f.get('bobine-reel')[0].dataset.zoomed, f.get('bobine-zoom-button').map(un => un.disabled), glissiere.value];
  glissiere.value = '50';
  glissiere.oninput();
  assert.deepEqual([f.get('bobine-zoom-range')[0] === glissiere, f.plans()[0] === morceau], [true, true]);
  assert.deepEqual(vue(), [4, '4', 'true', [false, false], '50']);
  f.get('bobine-zoom-button')[1].onclick();
  assert.equal(f.get('bobine-zoom-range')[0], glissiere);
  assert.deepEqual(vue(), [6, '6', 'true', [false, false], '65']);
  assert.equal(f.get('bobine-zoom-button')[0].attributes['aria-label'], 'Voir plus large');
  glissiere.value = '0';
  glissiere.oninput();
  assert.deepEqual(vue(), [1, '1', 'false', [true, false], '0']);
  assert.equal(f.get('bobine-zoom-button')[0].attributes['aria-label'], 'Toute la bobine est là');
});

// ------------------------------------------------------------------ une bobine n'est à aucun projet (lot 290)
const RENARD = '22222222-2222-4222-8222-222222222222';
/** Les prises du projet « Le renard » : une vidéo et une image, dont les numéros sont aussi ceux d'ici. */
const duRenard = () => [
  { ...take(1, 'video', { parameters: { frames: 80, fps: 16 } }), id: id(601), conversationId: RENARD, projectId: 'p2', createdAt: '2026-11-21T00:00:00.000Z' },
  { ...take(3, 'image'), id: id(603), conversationId: RENARD, projectId: 'p2', createdAt: '2026-11-19T00:00:00.000Z' },
];
const source = (conversationId, runId) => ({ conversationId, runId, output: 0 });
const MELEE = () => ({
  ...VIDE, id: id(900), name: 'Mêlée', updatedAt: '2026-11-20T03:00:00.000Z',
  plans: [
    plan(11, 0),
    plan(12, 5, 5, { source: source(RENARD, id(601)) }),
    { id: id(13), kind: 'video', from: 0, to: 5, at: 10, volume: 1, todo: { prompt: 'Le renard court.', subjects: [source(RENARD, id(603))], cast: { given: [source(RENARD, id(603))] } }, photos: { start: source(RENARD, id(603)) } },
  ],
});

test('une bobine montre les prises de tous les projets ; celle d’un autre dit aussi le sien ; changer de projet ne la change pas', async () => {
  const members = { inbox: [], p2: [{ id: id(801), kind: 'character', name: 'renard', aliases: [], always: '', pictures: [source(RENARD, id(601))] }] };
  let ou = 'inbox';
  const f = await setup({ stored: [MELEE()], elsewhere: duRenard(), castPanel: { orphans: () => [] }, cast: () => members[ou] }).open();
  assert.deepEqual(f.names(), ['Prise 1', 'Prise 1 (Le renard)', 'À créer'].slice(0, 2).concat(f.names()[2]));
  // Sa scène, son panneau, ses arguments : la même prise partout.
  f.ui.seek(6);
  assert.deepEqual(f.said('bobine-prise').concat(find(f.root, 'studio-lire-tag').map(tag => tag.textContent)).filter(Boolean).every(mot => mot.includes('Le renard')), true);
  assert.equal(f.ui.element(id(13)).photos.start.runId, id(603));
  const avant = JSON.stringify(f.ui.state().montage);
  // Dans l'autre projet, dont la Distribution a un « renard » : la bobine reste, sans rien garder de neuf.
  f.move((ou = 'p2'));
  f.ui.refreshed();
  f.ui.castChanged();
  await tours();
  await f.later();
  assert.deepEqual([JSON.stringify(f.ui.state().montage), f.saves().length], [avant, 0]);
  assert.deepEqual(f.names().slice(0, 2), ['Prise 1 (Default project)', 'Prise 1']);
  assert.equal(f.ui.state().montage.plans[2].todo.subjects[0].runId, id(603));
});

test('les prises d’autres projets se choisissent dans le filtre des Archives, se posent, et se créent là où l’on est', async () => {
  const asked = [],
    f = await setup({ elsewhere: duRenard(), create: async (wanted, hooks) => (asked.push(wanted), null) }).open();
  assert.deepEqual([f.said('library-number-text'), f.calls.some(call => call.route.startsWith('library'))], [['1', '2', '3', '4'], false]);
  // Le même filtre qu'aux Archives : ses lignes, leurs nombres.
  const bouton = f.get('montage-projets')[0];
  bouton.onclick();
  await tours();
  const lignes = () => f.made().filter(element => element.className === 'library-choice' || element.className === 'library-choice is-none');
  const ligne = nom => lignes().find(une => une.textContent.includes(nom));
  assert.deepEqual(['Default project', 'Le renard'].map(nom => [ligne(nom).attributes['aria-checked'], ligne(nom).children.at(-1).textContent]), [['true', '4'], ['false', '2']]);
  // L'autre projet en plus, puis lui seul, puis tous.
  ligne('Le renard').onclick();
  assert.equal(f.said('library-number-text').length, 6);
  assert.equal(bouton.title, 'Prises de 2 projets');
  ligne('Default project').onclick();
  assert.deepEqual([f.said('library-number-text'), bouton.title], [['1 (Le renard)', '3 (Le renard)'], 'Prises de « Le renard »']);
  assert.match(f.get('library-pick')[0].title, /^Prise 1 \(Le renard\)/);
  // Posée d'un double clic : elle y est, sous son numéro et son projet.
  f.get('montage-take')[0].ondblclick();
  assert.deepEqual([f.names(), f.ui.state().montage.plans[0].source], [['Prise 1 (Le renard)'], source(RENARD, id(601))]);
  // Un autre projet s'ouvre : le filtre y revient.
  f.move('p2');
  f.ui.refreshed();
  await tours();
  assert.deepEqual([f.said('library-number-text'), f.get('montage-projets')[0].title], [['1', '3'], 'Prises de « Le renard »']);
  assert.deepEqual(f.names(), ['Prise 1']);
});

test('ce que Moodix AI pose d’un autre projet arrive par sa source ; ce qui en est dit nomme son vrai numéro et son projet', async () => {
  const { f, answer } = await asking({ elsewhere: duRenard(), stored: [MELEE()] });
  void f.ui.arrange('Encore le renard.');
  await tours();
  await answer({ say: 'Fait.', fill: [], add: [{ take: source(RENARD, id(603)), seconds: 3000 }, { text: 'Il dort.', seconds: 4, link: 'suite', start: source(RENARD, id(603)), end: null }] });
  await tours();
  const { plans } = f.ui.state().montage;
  assert.deepEqual(plans.slice(-2).map(un => un.source ?? un.photos.start), [source(RENARD, id(603)), source(RENARD, id(603))]);
});

test('le menu des bobines prend toute la place entre la barre du haut et la bobine', async () => {
  const { getBoundingClientRect } = Fake.prototype,
    boites = { 'window-bar': { bottom: 40 }, top: { bottom: 880 } };
  Fake.prototype.getBoundingClientRect = function () {
    return { ...getBoundingClientRect.call(this), top: 684 };
  };
  shown.getElementById = nom => (boites[nom] ? { getBoundingClientRect: () => boites[nom] } : null);
  try {
    const f = await setup({ stored: [MELEE()] }).open();
    f.get('bobine-titre')[0].onclick();
    // (Le bouton de Moodix AI, « top », est en bas de la page : le menu n'avait plus que 120 px, une bobine et demie.)
    assert.equal(f.menu().style.maxHeight, '629px');
  } finally {
    delete shown.getElementById;
    Fake.prototype.getBoundingClientRect = getBoundingClientRect;
  }
});

test('le menu des bobines montre les images de chacune, même faites dans un autre projet, lues une fois', async () => {
  const image = { ...take(3, 'image'), id: id(603), conversationId: RENARD, projectId: 'p2' };
  image.outputs = [{ ...image.outputs[0], thumbUrl: '/renard.png' }];
  const lue = { ...VIDE, id: id(901), name: 'La forêt', updatedAt: '2026-11-19T03:00:00.000Z', plans: [], pictures: [source(RENARD, id(603))] };
  const f = await setup({ stored: [{ ...VIDE, id: id(900), updatedAt: '2026-11-20T03:00:00.000Z' }, lue], elsewhere: [image] }).open();
  const images = () => under(f.menu()).filter(element => element.src).map(element => element.src);
  const demandes = () => f.calls.filter(call => call.route === 'montages/prises').length;
  f.get('bobine-titre')[0].onclick();
  await tours();
  assert.deepEqual([images(), demandes()], [['/renard.png'], 1]);
  f.get('bobine-titre')[0].onclick();
  f.get('bobine-titre')[0].onclick();
  await tours();
  assert.deepEqual([images(), demandes()], [['/renard.png'], 1]);
});
