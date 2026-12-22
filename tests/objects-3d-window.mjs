// (0.6.528) Objets 3D, lot 3: what every place that decides by the kind of a take does with an object in 3D, and the
// viewer of the window of a take (public/object-viewer.mjs). An object never goes on the Bobine, is never an image
// of a take, is never enlarged nor animated, never joined to a message as an image; greyed with its reason where
// it is not allowed, absent from a list of images only. The GLB of each test is written by the test itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DAMAGED, START, mountViewer, readGlb, turned, wheeled } from '../public/object-viewer.mjs';
import { OBJECT_REFUSED, detailWord, objectPicture } from '../public/objects.mjs';
import { outputActions } from '../public/output-actions.mjs';
import {
  trackOf,
  withPhoto,
  withPhotoIn,
  withTake,
  withTodoDrawn,
} from '../public/montage-model.mjs';
import { newMontage } from './fixtures/contrats.mjs';
import { leavingQuestion, takesIn } from '../public/detached-takes.mjs';
import { cadreDeCreation } from '../public/chat/creations/cadre.mjs';
import { objetATourner } from '../public/chat/creations/objet.mjs';
import { formeDe, prisesDuFil } from '../public/chat/creations/prise.mjs';
import { gestesDesPrises } from '../public/chat/creations/gestes.mjs';
import { poserPage } from './fixtures/page.mjs';

const C = '33333333-3333-4333-8333-333333333333',
  id = n => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
/** A take of the project; an object in 3D has its GLB, and its picture beside it. */
const take = (n, mediaType, more = {}) => ({
  id: id(n),
  conversationId: C,
  mediaType,
  workflowName: mediaType === 'object' ? 'TRELLIS' : 'Krea 2',
  prompt: 'Prise ' + n,
  parameters: {},
  outputs: [
    mediaType === 'object'
      ? {
          take: n,
          source: { filename: `objet-${n}.glb`, subfolder: 'objet' },
          originalUrl: `/media/${n}.glb`,
          pictureUrl: `/picture/${n}`,
          thumbUrl: `/picture/${n}`,
        }
      : { take: n, source: { filename: `${n}.png` }, originalUrl: `/media/${n}`, thumbUrl: `/thumb/${n}` },
  ],
  ...more,
});
const OBJECT = take(9, 'object'),
  PHOTO = take(3, 'image');

/** A small GLB (a tetrahedron), as runner/objects/glb.py writes one: POSITION, NORMAL, COLOR_0, indices. */
function glb() {
  const arrays = [
      new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
      new Float32Array([0, 0, -1, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
      new Uint8Array([200, 30, 30, 255, 30, 200, 30, 255, 30, 30, 200, 255, 230, 230, 230, 255]),
      new Uint32Array([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]),
    ],
    pieces = arrays.map(array => Buffer.from(array.buffer));
  let at = 0;
  const views = pieces.map(piece => {
    at += piece.length;
    return { buffer: 0, byteOffset: at - piece.length, byteLength: piece.length };
  });
  const gltf = {
    asset: { version: '2.0' },
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3 }] }],
    buffers: [{ byteLength: at }],
    bufferViews: views,
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 1] },
      { bufferView: 1, componentType: 5126, count: 4, type: 'VEC3' },
      { bufferView: 2, componentType: 5121, normalized: true, count: 4, type: 'VEC4' },
      { bufferView: 3, componentType: 5125, count: 12, type: 'SCALAR' },
    ],
  };
  let text = Buffer.from(JSON.stringify(gltf));
  text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const binary = Buffer.concat(pieces),
    chunk = (length, type) => Buffer.from(new Uint32Array([length, type]).buffer),
    head = Buffer.from(new Uint32Array([0x46546c67, 2, 28 + text.length + binary.length]).buffer),
    bytes = Buffer.concat([head, chunk(text.length, 0x4e4f534a), text, chunk(binary.length, 0x004e4942), binary]);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
}

test('the viewer reads the mesh of a GLB, and refuses what is not one', () => {
  const mesh = readGlb(glb());
  assert.deepEqual(
    [mesh.positions.length, mesh.normals.length, mesh.colours.length, mesh.indices.length],
    [12, 12, 16, 12],
  );
  assert.ok(mesh.indices instanceof Uint32Array);
  assert.deepEqual([mesh.min, mesh.max, [...mesh.colours.slice(0, 4)]], [[0, 0, 0], [1, 1, 1], [200, 30, 30, 255]]);
  assert.throws(() => readGlb(new Uint8Array(40).buffer), /pas un GLB/);
  assert.throws(() => readGlb(Buffer.from('PNG').buffer), /pas un GLB/);
});

test('(0.6.555) a damaged GLB said in a few French words; the WebGL context let go when nothing is shown', async () => {
  // Cut short (a download interrupted), or a part that goes beyond its bytes: never « Invalid typed array length ».
  const whole = new Uint8Array(glb());
  assert.throws(() => readGlb(whole.slice(0, whole.length - 30).buffer), { message: DAMAGED });
  const over = Buffer.from(whole),
    text = over.toString('latin1'),
    at = text.indexOf('"count":12,"type":"SCALAR"');
  over.write('"count":99', at, 'latin1');
  assert.throws(() => readGlb(over.buffer.slice(over.byteOffset, over.byteOffset + over.length)), { message: DAMAGED });
  // Shown in a window: its context lost once it cannot be shown (each take passed by kept one before).
  let lost = 0;
  const gl = { getExtension: name => (name === 'WEBGL_lose_context' ? { loseContext: () => lost++ } : null) },
    before = globalThis.document;
  globalThis.document = {
    ...before,
    createElement: () => ({ className: '', setAttribute() {}, getContext: () => gl }),
  };
  try {
    const cut = whole.slice(0, whole.length - 30).buffer,
      fetcher = async () => ({ ok: true, arrayBuffer: async () => cut });
    await assert.rejects(mountViewer({ append() {} }, '/objet.glb', { fetcher }), { message: DAMAGED });
    assert.equal(lost, 1);
    await assert.rejects(mountViewer({}, '/objet.glb', { fetcher: async () => ({ ok: false }) }), /indisponible/);
    assert.equal(lost, 2);
  } finally {
    globalThis.document = before;
  }
});

test('a drag turns it, the wheel brings it nearer or further, within limits', () => {
  assert.deepEqual(START, { yaw: 35, pitch: 18 });
  const view = { yaw: 0, pitch: 0, distance: 1 },
    right = turned(view, 100, 0);
  assert.ok(right.yaw > 0 && right.pitch === 0);
  // It never turns over the top: the pitch stops short of a quarter turn.
  assert.ok(turned(view, 0, 10000).pitch < Math.PI / 2);
  assert.ok(turned(view, 0, -10000).pitch > -Math.PI / 2);
  // The wheel down takes it further, up nearer; never inside it nor out of sight.
  assert.ok(wheeled(view, 100).distance > 1 && wheeled(view, -100).distance < 1);
  assert.equal(wheeled(view, 1e6).distance, 2.5);
  assert.equal(wheeled(view, -1e6).distance, 0.45);
  assert.deepEqual(view, { yaw: 0, pitch: 0, distance: 1 }, 'the view handed over is never changed');
});

test('its words: its kind, its fineness, its picture (never its GLB), why it is greyed', () => {
  assert.deepEqual(['light', 'normal', 'fine', 'max', 'other'].map(detailWord), ['Légère', 'Normale', 'Fine', 'Maximale', '']);
  assert.equal(objectPicture(OBJECT.outputs[0]), '/picture/9');
  assert.equal(objectPicture({ originalUrl: '/media/9.glb' }), '');
  for (const reason of Object.values(OBJECT_REFUSED)) assert.ok(reason.length < 60, reason);
});

class Element {
  constructor(tag = 'div', className = '', text = '') {
    const classes = new Set(String(className).split(' ').filter(Boolean));
    Object.assign(this, { tag, className, textContent: text ?? '', children: [], attributes: {}, dataset: {} });
    this.style = {
      setProperty: (name, value) => (this.style[name] = value),
      removeProperty: name => delete this.style[name],
    };
    this.classList = {
      add: (...names) => names.forEach(name => classes.add(name)),
      remove: (...names) => names.forEach(name => classes.delete(name)),
      toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
      contains: name => classes.has(name),
    };
  }
  append(...items) {
    this.children.push(...items.filter(Boolean));
  }
  prepend(...items) {
    this.children.unshift(...items);
  }
  replaceChildren(...items) {
    this.children = items;
  }
  remove() {
    this.removed = true;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
  addEventListener(name, listener) {
    (this.listeners ??= {})[name] = listener;
  }
}
const node = (tag, className, text) => new Element(tag, className, text);
const under = root => [root, ...root.children.flatMap(child => (child instanceof Element ? under(child) : []))];
globalThis.document ??= { createElementNS: (_ns, tag) => new Element(tag) };

// (0.6.555) « Afficher dans le Studio » lit: its page Objet 3D shows it (it was greyed with its reason before).
test('its actions: Ouvrir, and « Afficher dans le Studio »; never Agrandir', async () => {
  const opened = [],
    actions = outputActions({
      api: async () => Response.json({ upscale: ['image', 'video'], animate: ['image'], interpolate: ['video'] }),
      node,
      onDetails: (record, index) => opened.push(['details', record.id, index]),
      onAction: (...args) => opened.push(args),
      onShow: (...args) => opened.push(['studio', ...args]),
    }),
    row = actions(OBJECT, 0),
    label = button => button.children.find(child => child.tag === 'span').textContent;
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(row.children.map(label), ['Ouvrir', 'Afficher dans le Studio']);
  const [open, studio] = row.children;
  assert.deepEqual([open.disabled, studio.disabled], [undefined, undefined]);
  assert.equal(studio.title, 'Afficher dans le Studio : votre prompt et vos réglages ne changent pas');
  studio.onclick();
  open.onclick();
  assert.deepEqual(opened, [['studio', OBJECT, 0], ['details', OBJECT.id, 0]]);
  // In the column of the Studio, nothing for it: neither « Objet 3D » nor a reason.
  const rail = outputActions({ api: async () => Response.json({}), node, onDetails() {}, onShow() {}, rail: true });
  assert.deepEqual(rail(OBJECT, 0).children.map(label), ['Ouvrir', 'Afficher dans le Studio']);
});

test('the Bobine: an object goes on no track, is never an image of a take nor a subject', () => {
  assert.equal(trackOf(OBJECT), 'object');
  assert.deepEqual([trackOf(PHOTO), trackOf(take(4, 'video')), trackOf({})], ['image', 'video', 'image']);
  const montage = newMontage({ id: id(900), now: '2026-11-30T10:00:00.000Z' });
  assert.equal(withTake(montage, OBJECT, { id: id(901) }), montage, 'handed back as it is');
  assert.equal(withTake(montage, OBJECT, { id: id(901), at: 4 }), montage);
  const { montage: drawn } = withTodoDrawn(montage, { id: id(902), at: 0, seconds: 5 });
  const refused = [
    withPhoto(drawn, OBJECT, 1, { id: id(903) }),
    withPhotoIn(drawn, OBJECT, id(902), 'start'),
    withPhotoIn(drawn, OBJECT, id(902), 'end'),
  ];
  for (const result of refused) assert.ok(result.reason, 'refused with its reason');
  assert.deepEqual(
    refused.map(result => result.montage.plans.length),
    [1, 1, 1],
  );
  // An image still goes where an object does not.
  assert.equal(withPhotoIn(drawn, PHOTO, id(902), 'start').reason, undefined);
});

test('a reply that leaves with an object: « un objet 3D », masculine', () => {
  const result = (run, media_type) => ({ role: 'tool', content: JSON.stringify({ run_id: run, media_type }) });
  assert.deepEqual(takesIn([result('a', 'object')]), ['object']);
  assert.equal(
    leavingQuestion([result('a', 'object')]),
    'Cette réponse a 1 objet 3D : il quittera la conversation et restera dans les Archives. Continuer ?',
  );
  assert.match(leavingQuestion([result('a', 'object'), result('b', 'object')]), /^Cette réponse a 2 objets 3D : ils /);
  assert.match(leavingQuestion([result('a', 'object'), result('b', 'image')]), /^Cette réponse a 2 prises : elles /);
});

test('dans le fil : son image, jamais son GLB ; son nom et son modèle ; un clic l’ouvre en grand', t => {
  poserPage(t);
  const opened = [],
    routes = [],
    api = async route => {
      routes.push(route);
      throw Error('rien ne se lit');
    },
    poser = prisesDuFil({
      api,
      ouvrir: (...args) => opened.push(args),
      poserLesGestes: gestesDesPrises({ api, agir: () => assert.fail('aucun geste'), versStudio() {} }),
    }),
    cadre = cadreDeCreation(formeDe(OBJECT));
  poser(cadre, OBJECT, 0);
  const images = cadre.element.querySelectorAll('img');
  assert.deepEqual(
    images.map(image => image.src),
    ['/picture/9'],
  );
  assert.equal(cadre.element.getAttribute('aria-label'), 'Prise 9 · Objet 3D');
  assert.equal(cadre.element.querySelector('.creation-nom').textContent, 'Prise 9TRELLIS');
  const bouton = cadre.element.querySelector('.creation-image');
  assert.equal(bouton.getAttribute('aria-label'), 'Voir en grand : Prise 9');
  bouton.click();
  assert.deepEqual(opened, [[OBJECT, 0]]);
  // Aucun des gestes d'une image ou d'une vidéo : seulement « Ouvrir dans le Studio ».
  assert.deepEqual(
    cadre.element.querySelector('.creation-gestes').querySelectorAll('button').map(un => un.getAttribute('aria-label')),
    ['Ouvrir dans le Studio'],
  );
  assert.deepEqual(routes, []);
});

test('dans son cadre il se tourne à la main : son fichier n’est lu qu’à ce moment, et le tour n’ouvre rien', async t => {
  poserPage(t);
  const lus = [],
    tours = [],
    opened = [],
    cadre = cadreDeCreation(formeDe(OBJECT));
  cadre.ouvrir.disabled = false;
  cadre.ouvrir.onclick = () => opened.push('en grand');
  objetATourner(cadre, OBJECT.outputs[0].originalUrl, {
    monter: async (_, adresse) => {
      lus.push(adresse);
      return { canvas: document.createElement('canvas'), turn: (...pas) => tours.push(pas), close() {} };
    },
  });
  // Un clic sans bouger : rien n'est lu, il s'ouvre en grand.
  cadre.ouvrir.dire('pointerdown', { clientX: 10, clientY: 10 });
  cadre.ouvrir.dire('pointermove', { clientX: 11, clientY: 11 });
  cadre.ouvrir.dire('pointerup');
  cadre.ouvrir.click();
  assert.deepEqual([lus, opened], [[], ['en grand']]);
  cadre.ouvrir.dire('pointerdown', { clientX: 10, clientY: 10 });
  cadre.ouvrir.dire('pointermove', { clientX: 40, clientY: 10 });
  await Promise.resolve();
  cadre.ouvrir.dire('pointermove', { clientX: 50, clientY: 15 });
  cadre.ouvrir.dire('pointerup');
  cadre.ouvrir.click();
  assert.deepEqual(lus, ['/media/9.glb']);
  assert.deepEqual(tours, [[10, 5]]);
  assert.deepEqual(opened, ['en grand'], 'le tour n’a rien ouvert');
});
