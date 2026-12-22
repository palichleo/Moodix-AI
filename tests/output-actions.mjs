import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { outputActions } from '../public/output-actions.mjs';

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
  // Video: Ouvrir · Prolonger · Changer d’angle (0.6.240) · Upscale (0.6.612) · Interpoler · Afficher dans le Studio.
  assert.deepEqual(videoRow.children.map(label), [
    'Ouvrir',
    'Prolonger',
    'Changer d’angle',
    'Upscale',
    'Interpoler',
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
    'Changer d’angle : la même scène, vue d’un autre angle',
    'Upscale : agrandir et affiner les détails',
    'Interpoler : un mouvement plus fluide, avec deux fois plus d’images',
    'Afficher dans le Studio : votre prompt et vos réglages ne changent pas',
  ]);
  assert.equal(imageRow.children[5].title, 'Afficher dans le Studio : votre prompt et vos réglages ne changent pas');
  assert.ok(
    videoRow.children.slice(1, 5).every(button => button.disabled),
    'disabled until the server answers',
  );
  await new Promise(setImmediate);
  const [details, extend, refilm, upscale, interpolate, studio] = videoRow.children;
  // (0.6.240) « Changer d’angle »: lit when a model can film a video again, and it tells its own name.
  assert.deepEqual([refilm.disabled, refilm.title], [false, 'Changer d’angle : la même scène, vue d’un autre angle']);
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
    ['Changer d’angle', 'Aucun modèle ne sait changer l’angle d’une vidéo.'],
    ['Upscale', 'Aucun modèle ne sait agrandir une vidéo.'],
    ['Interpoler', 'Aucun modèle d’interpolation actif.'],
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
    // « Changer d’angle » of an image first, under the screen of the Studio only too.
    assert.deepEqual(row.children.map(label), ['Modifier', 'Changer d’angle', 'Upscale', 'Animer', 'Objet 3D']);
    assert.deepEqual(row.children.map(button => button.attributes['aria-label']), [
      'Modifier : repartir de cette image',
      'Changer d’angle : la même image, vue d’un autre angle',
      'Upscale : agrandir et affiner les détails',
      'Animer : une vidéo qui part de cette prise',
      'En objet 3D : un objet à tourner, fait de cette image',
    ]);
    // Nowhere else: the row of a take in the Chat, the window, the Archives.
    const elsewhere = outputActions({ api: async () => Response.json({}), node, onDetails() {}, onAction() {} });
    assert.ok(!elsewhere({ id: 'still' }, 0).children.some(button => /object|reangle|edit/.test(button.className)));
    await new Promise(setImmediate);
    const [, reangle, upscale, animate] = row.children;
    // (0.6.600) No verb of the server for it: lit unless the Studio refuses it (`refuse`), its reason then.
    // (0.6.820, Léo on 05/12: « on n'a aucune indication sur ce qu'ils font ») Icons alone under the screen: each
    // says what it does in its bubble, as in the Chat; greyed, why under those words.
    const tips = {
      reangle: 'Changer d’angle : la même image, vue d’un autre angle',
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
    const [, greyed] = refused({ id: 'still' }, 0).children;
    assert.deepEqual([label(greyed), greyed.disabled, greyed.title], ['Changer d’angle', true, tips.reangle + '\n' + why]);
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

test('(0.6.843) a character, a place: on an image opened, on its receipt of the Chat, by one gesture of the page', async () => {
  // (His words of 05/12: « Pas assez mis en valeur ».) In the bar of the window of an image, after its actions and
  // before « Refaire »: neither a verb of the server (never greyed for a model) nor made from the window. (0.6.897,
  // Léo le 13/12) Pressed, the sheet of the character or of the place is the panel at the right of the window.
  const { TAKE_ACTIONS, ACTION_ROWS } = await import('../public/media-window.mjs');
  assert.deepEqual(ACTION_ROWS, {
    image: ['turn', 'upscale', 'animate', 'person', 'place'],
    video: ['extend', 'refilm', 'upscale', 'interpolate'],
    audio: [],
    object: ['recentre', 'spin'],
  });
  assert.deepEqual(
    ['person', 'place'].map(id => [TAKE_ACTIONS[id].name, TAKE_ACTIONS[id].glyph, TAKE_ACTIONS[id].verb, TAKE_ACTIONS[id].made, TAKE_ACTIONS[id].cast]),
    [
      ['Personnage', 'person', undefined, undefined, 'character'],
      ['Lieu', 'place', undefined, undefined, 'place'],
    ],
  );
});
