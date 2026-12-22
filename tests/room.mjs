import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULTS,
  GRAINS,
  LIGHTINGS,
  grainImage,
  refreshLight,
  roomSettings,
  roomStyle,
  showTakeLight,
  showTakeReady,
} from '../public/room.mjs';

const drawn = image => decodeURIComponent(image.slice('url("data:image/svg+xml,'.length, -2));

test('a saved setting is completed, and kept within its choices', () => {
  assert.deepEqual(roomSettings(), {
    room: 'salle',
    lighting: 'essence',
    light: 'plusieurs',
    grain: 'poudre',
    dose: 70,
    motion: '24',
    filters: ['diffusion', 'lumiere'],
    fond: 2,
  });
  assert.deepEqual(
    roomSettings({ room: 'velours', light: 'une', grain: 'film', dose: 73, motion: 'fige', filters: ['centre', 'x', 'lumiere'] }),
    { room: 'velours', lighting: 'essence', light: 'une', grain: 'poudre', dose: 75, motion: 'fige', filters: ['lumiere', 'centre'], fond: 2 },
  );
  // (0.6.591) Poudre is the only grain kept: Oui, then Non. Fin, Film and Gros saved before become Oui (Poudre).
  assert.deepEqual(GRAINS, ['poudre', 'aucun']);
  for (const old of ['fin', 'film', 'gros', 'poudre']) assert.equal(roomSettings({ grain: old }).grain, 'poudre', old);
  assert.equal(roomSettings({ grain: 'aucun' }).grain, 'aucun');
  assert.equal(roomSettings({ grain: 'sable' }).grain, 'poudre');
  assert.equal(roomSettings({ room: 'cinema' }).room, 'salle');
  assert.equal(roomSettings({ dose: 'beaucoup' }).dose, 70);
  assert.equal(roomSettings({ dose: 140 }).dose, 100);
  assert.equal(roomSettings({ motion: 'vite' }).motion, '24');
});

test('what the sheet reads: the grain is its base times the dose; the light and the vignette follow the lighting', () => {
  const plain = roomStyle({ lighting: 'prise', dose: 40, fond: 2 });
  assert.deepEqual(plain.data, {
    room: 'salle',
    lighting: 'prise',
    light: 'plusieurs',
    grain: 'poudre',
    motion: '24',
    filters: 'diffusion lumiere',
  });
  // Grey noise in overlay with « Lumière »: 0.5 × 40 %.
  assert.equal(plain.variables['--grain-opacity'], '0.2');
  assert.equal(plain.variables['--grain-blend'], 'overlay');
  assert.deepEqual([plain.variables['--light-strength'], plain.variables['--vignette']], ['1', '0.55']);
  // Bright points without it: 0.15 × 60 %.
  const points = roomStyle({ lighting: 'prise', filters: ['diffusion'], dose: 60, light: 'discret', fond: 2 });
  assert.equal(Number(points.variables['--grain-opacity']).toFixed(3), '0.090');
  assert.equal(points.variables['--grain-blend'], 'normal');
  assert.deepEqual([points.variables['--light-strength'], points.variables['--vignette']], ['0.4', '0.18']);
  assert.deepEqual(
    ['--light-strength', '--vignette'].map(name => roomStyle({ lighting: 'prise', light: 'une', fond: 2 }).variables[name]),
    ['0.7', '0.32'],
  );
  assert.equal(roomStyle({ grain: 'aucun' }).variables['--grain-image'], 'none');
});

test('the light is the essence unless the user chooses another: nothing else sets it by itself', async () => {
  assert.equal(DEFAULTS.lighting, 'essence');
  assert.deepEqual(LIGHTINGS, ['essence', 'anodisee', 'irisee', 'prise']);
  assert.equal(roomSettings().lighting, 'essence');
  assert.equal(roomSettings({ room: 'lavande', light: 'discret', grain: 'aucun' }).lighting, 'essence', 'a room, a grain: not it');
  for (const odd of [undefined, null, '', 'Irisée', 'arc-en-ciel', 1, true, ['irisee'], { irisee: true }])
    assert.equal(roomSettings({ lighting: odd }).lighting, 'essence', String(odd));
  // Chosen: kept as it is.
  for (const fond of [undefined, 2])
    for (const lighting of ['anodisee', 'irisee']) assert.equal(roomSettings({ lighting, fond }).lighting, lighting);
  // Saved before the essence, « Dernière prise » and 40 % were those of the start: the new ones. Chosen since: kept.
  assert.deepEqual([roomSettings({ lighting: 'prise', dose: 40 }).lighting, roomSettings({ lighting: 'prise', dose: 40 }).dose], ['essence', 70]);
  const chosen = roomSettings({ lighting: 'prise', dose: 40, fond: 2 });
  assert.deepEqual([chosen.lighting, chosen.dose], ['prise', 40]);
  assert.deepEqual(roomSettings(chosen), chosen);
  assert.equal(roomSettings({ lighting: 'prise', dose: 55 }).dose, 55, 'another dose was a choice');
  // With it, the sources no longer count: the vignette of several sources, whatever they are.
  const iridescent = roomStyle({ lighting: 'irisee', light: 'discret' });
  assert.equal(iridescent.data.lighting, 'irisee');
  assert.equal(iridescent.variables['--vignette'], '0.55');
});

test('the grain its noise (Poudre, the only one); the diffusion is baked into the tile, never a live blur', () => {
  // (0.6.591) Whatever is asked, the noise of Poudre.
  for (const grain of ['poudre', 'film', undefined]) {
    const svg = drawn(grainImage(grain, ['diffusion']));
    assert.match(svg, /baseFrequency='1\.25' numOctaves='1' stitchTiles='stitch'/);
    assert.match(svg, /<feGaussianBlur stdDeviation='0\.6'\/>/);
  }
  assert.doesNotMatch(drawn(grainImage('poudre', [])), /feGaussianBlur/);
  // « Lumière »: a grey noise, all opaque; without it, bright points only.
  assert.match(drawn(grainImage('poudre', ['lumiere'])), /type='saturate' values='0'.*tableValues='1 1'/);
  assert.match(drawn(grainImage('poudre', [])), /values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 2\.4 0 0 0 -1\.45'/);
});

/** The room of the page: its two pairs of images of the light (the second one, off). */
function fakeRoom() {
  const element = off => {
    const marks = new Set(off ? ['is-off'] : []);
    return {
      src: '',
      hidden: true,
      marks,
      classList: { toggle: (name, on) => (on ? marks.add(name) : marks.delete(name)) },
      // As in a page: the attribute taken away, the address read back empty. An address SET empty would be a load
      // that fails (`emptied` tells the two apart).
      removeAttribute(name) {
        this[name] = '';
        (this.emptied ??= []).push(name);
      },
      decode: async () => {},
    };
  };
  const pairs = { '.room-veil': [element(), element(true)], '.room-glow': [element(), element(true)] };
  const parts = { '.room-veil': pairs['.room-veil'][0], '.room-glow': pairs['.room-glow'][0] };
  return { parts, pairs, root: { querySelectorAll: selector => pairs[selector] ?? [] } };
}

test('the light of the room: the newest take with a picture, made once and kept; the newest take of all said', async () => {
  const runs = [
    { id: 'son', mediaType: 'audio', outputs: [{}] },
    { id: 'image', mediaType: 'image', outputs: [{ thumbUrl: '/media/thumbs/a' }] },
  ];
  const asked = [];
  const api = async path => {
    asked.push(path);
    return { json: async () => ({ runs }) };
  };
  // Already made for this take: read back, nothing drawn again.
  const storage = { getItem: () => JSON.stringify({ id: 'image', veil: 'voile', glow: 'lueur' }), setItem() {} };
  const { parts, root } = fakeRoom();
  assert.equal(await refreshLight(api, { root, storage }), 'son');
  assert.deepEqual(asked, ['library?images=0']);
  assert.deepEqual(
    [parts['.room-veil'].src, parts['.room-glow'].src, parts['.room-veil'].hidden, parts['.room-glow'].hidden],
    ['voile', 'lueur', false, false],
  );
  // No take yet: no light; the Pellicule out of reach: nothing said.
  runs.length = 0;
  assert.equal(await refreshLight(api, { root, storage }), null);
  assert.equal(parts['.room-veil'].hidden, true);
  // Its two images have no address then, taken away and not set empty.
  assert.deepEqual([parts['.room-veil'].emptied, parts['.room-glow'].emptied], [['src'], ['src']]);
  assert.equal(await refreshLight(async () => Promise.reject(new Error('hors ligne')), { root, storage }), undefined);
});

test('(0.6.912) the light of the take the window shows comes in a fade, the newest take back once it closes', async () => {
  const runs = [{ id: 'image', mediaType: 'image', outputs: [{ thumbUrl: '/media/thumbs/a' }] }];
  const api = async () => ({ json: async () => ({ runs }) });
  const storage = { getItem: () => JSON.stringify({ id: 'image', veil: 'voile', glow: 'lueur' }), setItem() {} };
  const { pairs, root } = fakeRoom();
  await refreshLight(api, { root, storage });
  const seen = () => pairs['.room-glow'].map(image => (image.marks.has('is-off') ? '' : image.src));
  assert.deepEqual(seen(), ['lueur', '']);
  // A take without a picture (a sound): its light, none, comes by the second pair, the first one goes.
  showTakeLight('son', null, { root });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual([seen(), pairs['.room-glow'][1].hidden], [['', ''], true]);
  // While the window is open, the newest take does not take the room back.
  await refreshLight(api, { root, storage });
  assert.deepEqual(seen(), ['', '']);
  // Closed: the newest take, in a fade, by the first pair again.
  showTakeLight(null, null, { root });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(seen(), ['lueur', '']);
});

test('la vidéo éclaire la pièce même après une vignette absente ou illisible', async () => {
  const { root, pairs } = fakeRoom();
  const key = 'video-tardive';
  showTakeLight(key, null, { root });
  root.createElement = () => { throw Error('vignette indisponible'); };
  showTakeLight(key, {}, { root });
  const image = (w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(160) });
  const draws = [];
  root.createElement = () => ({
    getContext: () => ({
      drawImage: picture => draws.push(picture),
      getImageData: (x, y, w, h) => image(w, h),
      createImageData: image, putImageData() {},
    }),
    toDataURL: () => 'lumière vidéo',
  });
  const video = { videoWidth: 720, videoHeight: 1280 };
  showTakeLight(key, video, { root });
  showTakeLight(key, video, { root });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(draws, [video]);
  assert.ok(pairs['.room-glow'].some(image => !image.marks.has('is-off') && image.src === 'lumière vidéo'));
  showTakeLight(null, null, { root });
});

test('the room reads the surviving picture when the first file of its batch disappears', async t => {
  const requested = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Image');
  t.after(() => original ? Object.defineProperty(globalThis, 'Image', original) : delete globalThis.Image);
  globalThis.Image = class {
    async decode() { requested.push(this.src); throw new Error('test image'); }
  };
  const api = async () => Response.json({ runs: [{ id: 'batch', outputs: [
    { gone: true, originalUrl: '/gone.png' }, { originalUrl: '/kept.png' },
  ] }] });
  const storage = { getItem: () => JSON.stringify({ id: 'batch', veil: 'old', glow: 'old' }) };
  await refreshLight(api, { root: fakeRoom().root, storage });
  assert.deepEqual(requested, ['/kept.png']);
});

test('a take ready out of sight: a dot of the accent on the icon of the tab, until the page is seen again', () => {
  const removed = [],
    listeners = new Map();
  const links = ['/favicon.ico?v=4', '/favicon.svg?v=4'].map(href => {
    const link = { href };
    link.remove = () => {
      removed.push(href);
      head.children = head.children.filter(child => child !== link);
    };
    return link;
  });
  const head = {
    children: [...links],
    querySelectorAll: () => head.children.filter(child => links.includes(child)),
    querySelector: () => head.children.find(child => child.dataset && 'takeReady' in child.dataset) ?? null,
    append: (...items) => head.children.push(...items),
  };
  const doc = {
    hidden: true,
    head,
    documentElement: {},
    defaultView: { getComputedStyle: () => ({ getPropertyValue: name => (name === '--accent' ? ' #e7c1d2' : '') }) },
    createElement: () => {
      const link = { dataset: {} };
      link.remove = () => (head.children = head.children.filter(child => child !== link));
      return link;
    },
    addEventListener: (name, listener) => listeners.set(name, listener),
    removeEventListener: name => listeners.delete(name),
  };
  showTakeReady(doc);
  const ready = head.children.at(-1);
  assert.deepEqual(removed, ['/favicon.ico?v=4', '/favicon.svg?v=4']);
  assert.equal(ready.type, 'image/svg+xml');
  const svg = decodeURIComponent(ready.href.slice('data:image/svg+xml,'.length));
  assert.match(svg, /<rect width='16' height='16' rx='3\.5' fill='#141318'\/>/);
  assert.match(svg, /<circle [^>]*fill='#e7c1d2'/);
  // Twice: one dot.
  showTakeReady(doc);
  assert.equal(head.children.filter(child => child.dataset && 'takeReady' in child.dataset).length, 1);
  doc.hidden = false;
  listeners.get('visibilitychange')();
  assert.ok(!head.children.includes(ready));
  assert.deepEqual(head.children.slice(-2), links);
  assert.equal(listeners.size, 0);
});
