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
const label = button => button.children.find(child => child.tag === 'span').textContent,
  icon = name => Object.assign(new Element('svg'), { name });

test('the actions under the screen of the Studio: icons only, their name and help under the pointer (reference-maquettes.md)', async () => {
  const calls = [];
  const actions = outputActions({
    api: async route => {
      assert.equal(route, 'tools/actions');
      return Response.json({ upscale: ['video'], interpolate: ['video'], extend_video: [], refilm_video: ['video'], animate: ['image'] });
    },
    node,
    icon,
    onAction: (...args) => calls.push(args),
  });
  const video = { id: 'run', mediaType: 'video' },
    image = { id: 'still' },
    sound = { id: 'sound', mediaType: 'audio' };
  const videoRow = actions(video, 0),
    imageRow = actions(image, 0);
  // Video: Prolonger · Changer d’angle (0.6.240) · Upscale (0.6.612) · Interpoler.
  assert.deepEqual(videoRow.children.map(label), ['Prolonger', 'Changer d’angle', 'Upscale', 'Interpoler']);
  assert.deepEqual(imageRow.children.map(label), ['Modifier', 'Changer d’angle', 'Upscale', 'Animer', 'Objet 3D']);
  // (0.6.843) A character, a place: the tile of the image and its menu have them, never this row.
  assert.ok(!imageRow.children.some(button => /person|place/.test(button.className)));
  // Nothing is made of a sound here.
  assert.deepEqual(actions(sound, 0).children, []);
  // Icons only (claude_design/icones-actions): their words under the pointer are their name too.
  assert.deepEqual(videoRow.children.map(button => button.attributes['aria-label']), [
    'Prolonger : créer la suite de cette vidéo',
    'Changer d’angle : la même scène, vue d’un autre angle',
    'Upscale : agrandir et affiner les détails',
    'Interpoler : un mouvement plus fluide, avec deux fois plus d’images',
  ]);
  assert.deepEqual(videoRow.children.map(button => button.children[0].name), ['prol', 'angle', 'upsc', 'fluid']);
  assert.ok(
    videoRow.children.every(button => button.disabled),
    'disabled until the server answers',
  );
  await new Promise(setImmediate);
  const [extend, refilm, upscale, interpolate] = videoRow.children,
    [edit, reangle, enlarge, animate, object] = imageRow.children;
  // (0.6.240) « Changer d’angle »: lit when a model can film a video again, and it tells its own name.
  assert.deepEqual([refilm.disabled, refilm.title], [false, 'Changer d’angle : la même scène, vue d’un autre angle']);
  assert.equal(upscale.disabled, false);
  assert.equal(interpolate.disabled, false);
  assert.equal(extend.disabled, true);
  assert.match(extend.title, /^Prolonger : créer la suite de cette vidéo\nAucun modèle ne sait prolonger une vidéo\.$/);
  assert.equal(enlarge.disabled, true, 'no image upscaler is active');
  assert.match(enlarge.title, /agrandir une image/);
  assert.equal(animate.disabled, false, 'a video workflow starts from an image');
  assert.equal(object.disabled, true, 'no model makes an object');
  interpolate.onclick();
  refilm.onclick();
  edit.onclick();
  reangle.onclick();
  animate.onclick();
  extend.onclick();
  assert.deepEqual(calls, [
    [video, 0, 'interpolate'],
    [video, 0, 'refilm'],
    [image, 0, 'edit'],
    [image, 0, 'reangle'],
    [image, 0, 'animate'],
  ]);
});

test('(0.6.198) a greyed action says why in the words of the application: « modèle », « agrandir », never « workflow » nor « upscale »', async () => {
  // The application says « modèle » everywhere else (Paramètres › Modèles). (0.6.612) The button: « Upscale ».
  const actions = outputActions({ api: async () => Response.json({}), node, icon, onAction() {} });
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
    ['Objet 3D', 'Aucun modèle ne fait d’objet 3D ici.'],
  ]);
});

test('a row drawn before a workflow became ready enables its button when the pointer comes back', async () => {
  mock.timers.enable({ apis: ['Date'], now: 0 });
  try {
    let image = [];
    const actions = outputActions({
      api: async () => Response.json({ upscale: image }),
      node,
      icon,
      onAction() {},
    });
    const row = actions({ id: 'still' }, 0),
      upscale = row.children[2];
    await new Promise(setImmediate);
    assert.equal(upscale.disabled, true);
    image = ['image'];
    mock.timers.tick(6000);
    await row.listeners.pointerenter();
    assert.equal(upscale.disabled, false);
    assert.doesNotMatch(upscale.title, /Aucun/);
  } finally {
    mock.timers.reset();
  }
});

test('(0.6.255) under the screen of the Studio: the short name of each icon, its bubble as everywhere (0.6.820), the reason of one greyed under its words, gone when it is lit again', async () => {
  mock.timers.enable({ apis: ['Date'], now: 0 });
  try {
    let image = [];
    const actions = outputActions({ api: async () => Response.json({ upscale: image, animate: ['image'] }), node, icon, onAction() {} });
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
        icon,
        onAction() {},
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
