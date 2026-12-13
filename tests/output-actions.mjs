import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { outputActions } from '../public/output-actions.mjs';
import { ToolCatalog } from '../lib/tool-catalog.mjs';

class Element {
  constructor(tag, className = '', text) {
    this.tag = tag;
    this.className = className;
    this.textContent = text ?? '';
    this.children = [];
    this.attributes = {};
  }
  append(...children) {
    this.children.push(...children);
  }
  setAttribute(name, value) {
    this.attributes[name] = value;
  }
  addEventListener(type, listener) {
    (this.listeners ??= {})[type] = listener;
  }
}
const node = (tag, className, text) => new Element(tag, className, text);
globalThis.document ??= { createElementNS: (_ns, tag) => new Element(tag) };
const label = button => button.children.find(child => child.tag === 'span').textContent;

test('the same actions on a take everywhere: icons only, their name and help under the pointer (reference-maquettes.md)', async () => {
  const calls = [];
  const actions = outputActions({
    api: async route => {
      assert.equal(route, 'tools/actions');
      return Response.json({ upscale: ['video'], interpolate: ['video'], extend_video: [], refilm_video: ['video'], animate: ['image'] });
    },
    node,
    onDetails: (...args) => calls.push(['details', ...args]),
    onAction: (...args) => calls.push(args.slice(1)),
    onShow: (...args) => calls.push(['studio', ...args]),
  });
  const video = { id: 'run', mediaType: 'video' },
    image = { id: 'still' },
    sound = { id: 'sound', mediaType: 'audio' };
  const videoRow = actions(video, 0),
    imageRow = actions(image, 0);
  // Video: Ouvrir · Prolonger · Changer la caméra (0.6.240) · Interpoler · Upscale (0.6.612) · Afficher dans le Studio.
  assert.deepEqual(videoRow.children.map(label), [
    'Ouvrir',
    'Prolonger',
    'Changer la caméra',
    'Interpoler',
    'Upscale',
    'Afficher dans le Studio',
  ]);
  // Image: Ouvrir · Upscale · Animer · (0.6.843, « Pas assez mis en valeur ») En faire un personnage · En faire un lieu
  // · Afficher dans le Studio; a sound: Ouvrir and the Studio.
  assert.deepEqual(imageRow.children.map(label), [
    'Ouvrir',
    'Upscale',
    'Animer',
    'En faire un personnage',
    'En faire un lieu',
    'Afficher dans le Studio',
  ]);
  assert.deepEqual(
    imageRow.children.slice(3, 5).map(button => [button.className, button.title, button.disabled]),
    [
      [
        'output-action output-action-person',
        'En faire un personnage : son nom, écrit dans le texte d’une prise à créer, y joint cette image',
        undefined,
      ],
      [
        'output-action output-action-place',
        'En faire un lieu : son nom, écrit dans le texte d’une prise à créer, y joint cette image',
        undefined,
      ],
    ],
  );
  assert.deepEqual(actions(sound, 0).children.map(label), ['Ouvrir', 'Afficher dans le Studio']);
  // Icons only (claude_design/icones-actions): their words under the pointer are their name too.
  assert.deepEqual(videoRow.children.map(button => button.attributes['aria-label']), [
    'Ouvrir : l’original, ses paramètres, Télécharger',
    'Prolonger : créer la suite de cette vidéo',
    'Changer la caméra : la même scène, vue d’un autre angle',
    'Interpoler : un mouvement plus fluide, avec deux fois plus d’images',
    'Upscale : agrandir et affiner les détails',
    'Afficher dans le Studio : votre prompt et vos réglages ne changent pas',
  ]);
  assert.equal(imageRow.children[5].title, 'Afficher dans le Studio : votre prompt et vos réglages ne changent pas');
  assert.ok(
    videoRow.children.slice(1, 5).every(button => button.disabled),
    'disabled until the server answers',
  );
  await new Promise(setImmediate);
  const [details, extend, refilm, interpolate, upscale, studio] = videoRow.children;
  // (0.6.240) « Changer la caméra »: lit when a model can film a video again, and it tells its own name.
  assert.deepEqual([refilm.disabled, refilm.title], [false, 'Changer la caméra : la même scène, vue d’un autre angle']);
  assert.equal(upscale.disabled, false);
  assert.equal(interpolate.disabled, false);
  assert.equal(extend.disabled, true);
  assert.match(extend.title, /^Prolonger : créer la suite de cette vidéo\nAucun modèle ne sait prolonger une vidéo\.$/);
  assert.equal(imageRow.children[1].disabled, true, 'no image upscaler is active');
  assert.match(imageRow.children[1].title, /agrandir une image/);
  assert.equal(imageRow.children[2].disabled, false, 'a video workflow starts from an image');
  details.onclick();
  interpolate.onclick();
  studio.onclick();
  refilm.onclick();
  imageRow.children[2].onclick();
  imageRow.children[3].onclick();
  imageRow.children[4].onclick();
  assert.deepEqual(calls, [
    ['details', video, 0],
    [0, 'interpolate'],
    ['studio', video, 0],
    [0, 'refilm'],
    [0, 'animate'],
    [0, 'person'],
    [0, 'place'],
  ]);
  // Without a way to show it in the Studio (in the Studio itself), that action is not offered.
  const plain = outputActions({ api: async () => Response.json({}), node, onDetails() {}, onAction() {} });
  assert.deepEqual(plain(image, 0).children.map(label), [
    'Ouvrir',
    'Upscale',
    'Animer',
    'En faire un personnage',
    'En faire un lieu',
  ]);
  // (0.6.843) Never under the screen of the Studio (`rail`): the tile of the image and its menu have them there.
  const rail = outputActions({ api: async () => Response.json({}), node, onDetails: null, onAction() {}, rail: true });
  assert.ok(!rail(image, 0).children.some(button => /person|place/.test(button.className)));
});

test('(0.6.198) a greyed action says why in the words of the application: « modèle », « agrandir », never « workflow » nor « upscale »', async () => {
  // The application says « modèle » everywhere else (Paramètres › Modèles). (0.6.612) The button: « Upscale ».
  const actions = outputActions({ api: async () => Response.json({}), node, onDetails() {}, onAction() {} });
  const video = actions({ id: 'run', mediaType: 'video' }, 0),
    image = actions({ id: 'still' }, 0);
  await new Promise(setImmediate);
  const reasons = row => row.children.filter(button => button.disabled).map(button => [label(button), button.title.split('\n')[1]]);
  assert.deepEqual(reasons(video), [
    ['Prolonger', 'Aucun modèle ne sait prolonger une vidéo.'],
    ['Changer la caméra', 'Aucun modèle ne sait changer la caméra d’une vidéo.'],
    ['Interpoler', 'Aucun modèle d’interpolation actif.'],
    ['Upscale', 'Aucun modèle ne sait agrandir une vidéo.'],
  ]);
  assert.deepEqual(reasons(image), [
    ['Upscale', 'Aucun modèle ne sait agrandir une image.'],
    ['Animer', 'Aucun modèle vidéo ne part d’une image.'],
  ]);
});

test('a row drawn before a workflow became ready enables its button when the pointer comes back', async () => {
  mock.timers.enable({ apis: ['Date'], now: 0 });
  try {
    let image = [];
    const actions = outputActions({
      api: async () => Response.json({ upscale: image }),
      node,
      onDetails() {},
      onAction() {},
    });
    const row = actions({ id: 'still' }, 0);
    await new Promise(setImmediate);
    assert.equal(row.children[1].disabled, true);
    image = ['image'];
    mock.timers.tick(6000);
    await row.listeners.pointerenter();
    assert.equal(row.children[1].disabled, false);
    assert.doesNotMatch(row.children[1].title, /Aucun/);
  } finally {
    mock.timers.reset();
  }
});

test('(0.6.255) under the screen of the Studio (rail): the short name of each icon, its bubble as everywhere (0.6.820), the reason of one greyed under its words, gone when it is lit again', async () => {
  mock.timers.enable({ apis: ['Date'], now: 0 });
  try {
    let image = [];
    const actions = outputActions({ api: async () => Response.json({ upscale: image, animate: ['image'] }), node, onDetails: null, onAction() {}, rail: true });
    const row = actions({ id: 'still' }, 0);
    // No « Ouvrir » in the Studio; « Agrandir », the word of its page there; their words said all the same.
    // (0.6.555) « Objet 3D » after them, in the column of the Studio only (capture 1f of objets-3d-30-11). (0.6.600)
    // « Changer la caméra » of an image first, under the screen of the Studio only too.
    assert.deepEqual(row.children.map(label), ['Changer la caméra', 'Upscale', 'Animer', 'Objet 3D']);
    assert.deepEqual(row.children.map(button => button.attributes['aria-label']), [
      'Changer la caméra : la même image, vue d’un autre angle',
      'Upscale : agrandir et affiner les détails',
      'Animer : une vidéo qui part de cette prise',
      'En objet 3D : un objet à tourner, fait de cette image',
    ]);
    // Nowhere else: the row of a take in the Chat, the window, the Archives.
    const elsewhere = outputActions({ api: async () => Response.json({}), node, onDetails() {}, onAction() {} });
    assert.ok(!elsewhere({ id: 'still' }, 0).children.some(button => /object|reangle/.test(button.className)));
    await new Promise(setImmediate);
    const [reangle, upscale, animate] = row.children;
    // (0.6.600) No verb of the server for it: lit unless the Studio refuses it (`refuse`), its reason then.
    // (0.6.820, Léo on 05/12: « on n'a aucune indication sur ce qu'ils font ») Icons alone under the screen: each
    // says what it does in its bubble, as in the Chat; greyed, why under those words.
    const tips = {
      reangle: 'Changer la caméra : la même image, vue d’un autre angle',
      upscale: 'Upscale : agrandir et affiner les détails',
      animate: 'Animer : une vidéo qui part de cette prise',
    };
    assert.deepEqual([Boolean(reangle.disabled), reangle.title], [false, tips.reangle]);
    assert.ok(row.children.every(button => button.title));
    const why = 'Aucun modèle ne change l’angle d’une image ici.',
      refused = outputActions({
        api: async () => Response.json({}),
        node,
        onAction() {},
        rail: true,
        refuse: () => why,
      });
    const [greyed] = refused({ id: 'still' }, 0).children;
    assert.deepEqual([label(greyed), greyed.disabled, greyed.title], ['Changer la caméra', true, tips.reangle + '\n' + why]);
    const none = 'Aucun modèle ne sait agrandir une image.';
    assert.deepEqual([upscale.disabled, upscale.title], [true, tips.upscale + '\n' + none]);
    assert.deepEqual([animate.disabled, animate.title], [false, tips.animate]);
    // A model of upscale became ready: lit, and its reason goes (help-tips.mjs makes its bubble of the new title).
    image = ['image'];
    mock.timers.tick(6000);
    await row.listeners.pointerenter();
    assert.deepEqual([upscale.disabled, upscale.title], [false, tips.upscale]);
  } finally {
    mock.timers.reset();
  }
});

test('the server lists which media each output button can act on', async () => {
  const workflow = (id, pipeline, mediaType, role) => ({
    id,
    name: id,
    description: id,
    enabled: true,
    ready: true,
    pipeline,
    mediaType,
    parameters: {},
    components: {},
    loras: [],
    references: [{ id: 'source', role, required: true }],
  });
  const tools = new ToolCatalog({
    list: async () => [
      workflow('esrgan-video', 'realesrgan_video', 'video', 'source_video'),
      workflow('rife', 'rife', 'video', 'source_video'),
    ],
  });
  // « Animer »: none here, no video workflow starts from an image. (0.6.244) « Changer la caméra »: none either
  // without a model that films a video again.
  // (0.6.506) None waiting for its engine alone (`engine`).
  // (0.6.555) « En objet 3D » of an image: none without TRELLIS.
  assert.deepEqual(await tools.actions(), {
    upscale: ['video'],
    interpolate: ['video'],
    extend_video: [],
    refilm_video: [],
    create_object: [],
    animate: [],
    turn: [],
    engine: {},
  });
  // With the model of « Changer la caméra » ready: its button is lit on a video.
  const filming = new ToolCatalog({ list: async () => [workflow('refilm', 'ltx25_refilm', 'video', 'refilm_source')] });
  assert.deepEqual(await filming.actions(), {
    upscale: [],
    interpolate: [],
    extend_video: [],
    refilm_video: ['video'],
    create_object: [],
    animate: [],
    turn: [],
    engine: {},
  });
});

test('(0.6.506) a model of Agrandir there, waiting only for the engine: its button lit, which says it', async () => {
  // 27/11: « Agrandir » greyed, « Aucun modèle ne sait agrandir une image. », while SeedVR2 had its files and waited
  // for the engine of a new installation alone, before its « Télécharger » and while it was prepared.
  const workflow = (id, name, pipeline, more = {}) => ({
    id,
    name,
    description: id,
    enabled: true,
    ready: true,
    builtin: true,
    pipeline,
    mediaType: 'image',
    parameters: {},
    components: {},
    loras: [],
    references: [{ id: 'source', role: 'source_image', required: true }],
    ...more,
  });
  const engine = { ready: false, unavailableKind: 'engine', unavailableReason: 'Moteur pas encore installé.' },
    actionsOf = async list => new ToolCatalog({ list: async () => list }).actions(),
    waiting = await actionsOf([
      workflow('esrgan', 'Real-ESRGAN', 'realesrgan_image', engine),
      workflow('seedvr2', 'Upscale SeedVR2', 'seedvr2', engine),
    ]);
  // The one its page puts in hand: the one the router prefers, as the Studio lists them.
  assert.deepEqual([waiting.upscale, waiting.engine], [[], { upscale: { image: 'Upscale SeedVR2' } }]);
  // Nothing of it beside a ready one of the same kind; nor for a model of the user's, nor one lacking its files.
  const others = await actionsOf([
    workflow('esrgan', 'Real-ESRGAN', 'realesrgan_image'),
    workflow('seedvr2', 'Upscale SeedVR2', 'seedvr2', engine),
  ]);
  assert.deepEqual([others.upscale, others.engine], [['image'], {}]);
  const mine = await actionsOf([workflow('mine', 'Le mien', 'seedvr2', { ...engine, builtin: false })]),
    lacking = { ...engine, unavailableKind: 'files' },
    files = await actionsOf([workflow('seedvr2', 'Upscale SeedVR2', 'seedvr2', lacking)]);
  assert.deepEqual([mine.engine, files.engine], [{}, {}]);
  // The button of a take: lit, its click goes to its page; in the chat, its bubble says what it waits for.
  const calls = [],
    lacks = 'Les fichiers de Upscale SeedVR2 sont là : il manque le moteur de génération.',
    said = { upscale: [], interpolate: [], animate: [], engine: { upscale: { image: 'Upscale SeedVR2' } } },
    answer = async () => Response.json(said),
    chat = outputActions({ api: answer, node, onDetails() {}, onAction: (...args) => calls.push(args) }),
    row = chat({ id: 'still' }, 0);
  await new Promise(setImmediate);
  const upscale = row.children.find(button => label(button) === 'Upscale');
  assert.deepEqual([upscale.disabled, upscale.title], [false, 'Upscale : agrandir et affiner les détails\n' + lacks]);
  upscale.onclick();
  assert.deepEqual(calls, [[{ id: 'still' }, 0, 'upscale']]);
  // Drawn again from what the server said last: lit at once, the same words.
  const again = chat({ id: 'other' }, 1).children.find(button => label(button) === 'Upscale');
  assert.deepEqual([again.disabled, again.title], [false, 'Upscale : agrandir et affiner les détails\n' + lacks]);
  // Under the screen of the Studio: lit, the same words (0.6.820: its bubble there as everywhere); a video, still
  // greyed with its reason.
  const rail = outputActions({ api: answer, node, onDetails: null, onAction() {}, rail: true }),
    column = rail({ id: 'still' }, 0);
  await new Promise(setImmediate);
  // (0.6.600) « Changer la caméra » of an image first in the column: « Agrandir » after it.
  const stillUpscale = column.children.find(button => label(button) === 'Upscale'),
    words = 'Upscale : agrandir et affiner les détails\n';
  assert.deepEqual([stillUpscale.disabled, stillUpscale.title], [false, words + lacks]);
  const film = rail({ id: 'run', mediaType: 'video' }, 0);
  await new Promise(setImmediate);
  const filmUpscale = film.children.find(button => label(button) === 'Upscale');
  assert.deepEqual([filmUpscale.disabled, filmUpscale.title], [true, words + 'Aucun modèle ne sait agrandir une vidéo.']);
});

test('an image upscale goes to SeedVR2 before Real-ESRGAN unless the model names a workflow', async () => {
  const workflow = (id, pipeline) => ({
    id,
    name: id,
    description: id,
    enabled: true,
    ready: true,
    pipeline,
    mediaType: 'image',
    parameters: {},
    components: {},
    loras: [],
    references: [{ id: 'source', role: 'source_image', required: true }],
  });
  const tools = new ToolCatalog({
    list: async () => [workflow('esrgan', 'realesrgan_image'), workflow('seedvr2', 'seedvr2')],
  });
  const media = { mediaOf: async () => 'image' };
  const route = args => tools.route('upscale', { source: { image: 0 }, ...args }, media);
  assert.equal((await route({})).workflow.id, 'seedvr2');
  assert.equal((await route({ workflow: 'esrgan' })).workflow.id, 'esrgan');
});

test('an image upscale proposal drops the intention a video would show', async () => {
  const tools = new ToolCatalog({
    list: async () => [
      {
        id: 'seedvr2',
        name: 'seedvr2',
        description: 'seedvr2',
        enabled: true,
        ready: true,
        pipeline: 'seedvr2',
        mediaType: 'image',
        parameters: {},
        components: {},
        loras: [],
        references: [{ id: 'source', role: 'source_image', required: true }],
      },
    ],
  });
  const routed = await tools.route(
    'upscale',
    { source: { image: 0 }, intention: 'Agrandir l’image.' },
    { mediaOf: async () => 'image' },
  );
  assert.equal(routed.args.intention, undefined);
});

test('(0.6.843) a character, a place: on an image opened, on its receipt of the Chat, by one gesture of the page', async () => {
  // (His words of 05/12: « Pas assez mis en valeur ».) In the bar of the window of an image, after its actions and
  // before « Refaire »: neither a verb of the server (never greyed for a model) nor made from the window. (0.6.897,
  // Léo le 13/12) Pressed, the sheet of the character or of the place is the panel at the right of the window.
  const { readFile } = await import('node:fs/promises');
  const read = async name => (await readFile(new URL('../public/' + name, import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const { TAKE_ACTIONS, ACTION_ROWS } = await import('../public/media-window.mjs');
  assert.deepEqual(ACTION_ROWS, {
    image: ['turn', 'upscale', 'animate', 'person', 'place'],
    video: ['extend', 'refilm', 'interpolate', 'upscale'],
    audio: [],
    object: [],
  });
  assert.deepEqual(
    ['person', 'place'].map(id => [TAKE_ACTIONS[id].name, TAKE_ACTIONS[id].tip, TAKE_ACTIONS[id].glyph, TAKE_ACTIONS[id].verb, TAKE_ACTIONS[id].made, TAKE_ACTIONS[id].cast]),
    [
      ['Personnage', 'Personnage : en faire un personnage, dont le nom, écrit dans le texte d’une prise à créer, y joint cette image', 'person', undefined, undefined, 'character'],
      ['Lieu', 'Lieu : en faire un lieu, dont le nom, écrit dans le texte d’une prise à créer, y joint cette image', 'place', undefined, undefined, 'place'],
    ],
  );
  const [app, studio, media, css] = await Promise.all(['app.js', 'studio.mjs', 'media-window.mjs', 'moodix.css'].map(read));
  // Their drawings, those of the Distribution.
  assert.match(media, /    person: \[\n      \['circle', \{ cx: 12, cy: 8, r: 3\.6 \}\],/);
  assert.match(media, /    place: \[\n      \['path', \{ d: 'M3 18\.5 9 10l4 5\.2 2\.6-3\.2L21 18\.5z' \}\],/);
  // (0.6.897) One gesture of the page for the tile of the Archives and the receipt of the Chat: the window of the image
  // opens, then its sheet in the panel of that window; the window itself asks the page for that sheet (`cast`).
  assert.ok(app.includes("const CAST_KINDS = { person: 'character', place: 'place' };"));
  assert.ok(app.includes('  if (CAST_KINDS[action]) return castInWindow(record, index, CAST_KINDS[action]);'));
  assert.ok(app.includes('  cast: (record, kind) => castInWindow(record, record.outputIndex ?? 0, kind),'));
  assert.ok(app.includes('  void Promise.resolve(assetsUI.viewOutput(record, index)).then(() => assetsUI.castShown(kind));'));
  assert.ok(app.includes('    open: (record, index, kind, hooks) => castSheet(indexed(record, index), kind, hooks),'));
  assert.doesNotMatch(app + studio, /castInStudio|castFromAfar|showSide|Nouveau personnage/);
  // In the window: pressed, the panel is the sheet; pressed again, the details of the take; the image of a character
  // opens on its sheet.
  assert.ok(media.includes('    if (action.cast && cast) return void toggleCast(action.cast, record, index);'));
  assert.ok(media.includes("    if (mark) return void openCast(mark.kind, record, index);\n    if (castOn) cast.close();"));
  // In the Studio, the tile of the Prises and its menu: the same gesture of the page.
  assert.ok(app.includes('  castInWindow: (record, index, kind) => castInWindow(record, index, kind),'));
  assert.ok(studio.includes('    castTake: (record, kind) => castInWindow(record, record.outputIndex ?? 0, kind),'));
  assert.ok(studio.includes('            closeTakeMenu();\n            castInWindow(record, record.outputIndex ?? 0, kind);'));
  // The receipt of an image, in the Chat: the two alone of its actions, in the room of its state, « Ouvrir » where it
  // was; not in the small window (the tile of the image has them there).
  const receipt = "body[data-view='chat'] #messages .generation-grid > .generation-card.is-compact.is-receipt >\n  .output-actions";
  assert.ok(css.includes(receipt + ':has(> .output-action-person) {\n  grid-area: status;\n  position: static;\n  display: flex;'));
  assert.ok(css.includes(receipt + ' > .output-action:not(.output-action-person, .output-action-place) {\n  display: none;\n}'));
});
