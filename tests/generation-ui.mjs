import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  HELD_WORDS,
  UNRELEASED,
  cardMeta,
  clipSeconds,
  heldCause,
  madeHeld,
  setupGenerationUI,
  takeLine,
} from '../public/generation-ui.mjs';
// The parent of an element, out of what is compared (not enumerable).
const adopt = (parent, item) =>
  item instanceof Element && Object.defineProperty(item, 'parent', { value: parent, writable: true, configurable: true });
class Element {
  constructor(tag = '', cls = '', text = '') {
    const classes = new Set(cls.split(' '));
    Object.assign(this, {
      tag,
      cls,
      textContent: text,
      children: [],
      style: {
        setProperty(name, value) {
          this[name] = value;
        },
        removeProperty(name) {
          delete this[name];
        },
      },
      attributes: {},
      classList: {
        add(...names) {
          for (const name of names) classes.add(name);
        },
        remove(...names) {
          for (const name of names) classes.delete(name);
        },
        toggle(name, value) {
          if (value) classes.add(name);
          else classes.delete(name);
        },
        contains: name => classes.has(name),
      },
    });
  }
  append(...items) {
    for (const item of items) adopt(this, item);
    this.children.push(...items);
  }
  // The picture so far goes first in its frame (live-preview.mjs).
  prepend(...items) {
    for (const item of items) adopt(this, item);
    this.children.unshift(...items);
  }
  replaceChildren(...items) {
    for (const item of items) adopt(this, item);
    this.children = items;
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this);
    this.parent = null;
  }
  setAttribute(key, value) {
    this.attributes[key] = value;
  }
  removeAttribute(key) {
    delete this[key];
    delete this.attributes[key];
  }
}
test('organic frame uses the known size and is replaced by an original blob outside the model payload', async () => {
  const container = new Element(),
    original = new Blob(['full original bytes'], { type: 'image/png' }),
    api = async () => {
      throw Error('No request expected');
    };
  let opened;
  const ui = setupGenerationUI({
      api,
      node: (...args) => new Element(...args),
      openOutput: (...args) => {
        opened = args;
      },
    }),
    card = ui.mount(container, { resolution: { width: 1536, height: 1024 } }),
    frame = container.children[0].children[0];
  assert.equal(frame.style.aspectRatio, '1536 / 1024');
  assert.equal(frame.attributes['aria-busy'], 'true');
  card.progress('{"state":"running","promptId":"private"}');
  const [bar, label] = container.children[0].children[1].children;
  assert.equal(bar.attributes.role, 'progressbar');
  assert.equal(bar.attributes['aria-label'], 'Génération de l’image…');
  assert.equal(label.classList.contains('sr-only'), true);
  assert.equal(container.children[0].children[1].children.length, 2);
  const record = { id: 'run', workflowName: 'Custom', prompt: 'Prompt', parameters: { reference_count: 2 } };
  card.image({ record, index: 0, blob: original });
  const button = frame.children[0],
    img = button.children[0];
  assert.match(img.src, /^blob:/);
  assert.equal(await (await fetch(img.src)).text(), 'full original bytes');
  img.naturalWidth = 1536;
  img.naturalHeight = 1024;
  img.onload();
  button.onclick();
  assert.deepEqual(opened, [record, 0, original]);
  assert.equal(frame.attributes['aria-busy'], 'false');
  assert.equal(bar.classList.contains('is-complete'), false);
  card.finish({ record });
  assert.equal(bar.classList.contains('is-complete'), true);
  assert.equal(bar.attributes['aria-hidden'], 'true');
  assert.equal(label.classList.contains('sr-only'), false);
  assert.doesNotMatch(label.textContent, /1536|1024/);
  const completedLabel = label.textContent;
  card.progress('Late status update');
  assert.equal(label.textContent, completedLabel);
  assert.equal(bar.classList.contains('is-complete'), true);
  const url = img.src;
  ui.clear();
  await assert.rejects(fetch(url));
  assert.doesNotMatch(JSON.stringify(record), /blob:|full original/);
});
test('a reported fraction turns the bar determinate and completion hands it to the CSS finish', () => {
  const container = new Element();
  const ui = setupGenerationUI({
    api: async () => {
      throw Error('No request expected');
    },
    node: (...args) => new Element(...args),
    openOutput: () => {},
  });
  const card = ui.mount(container, { mediaType: 'video', resolution: { width: 384, height: 256 } });
  const [bar] = container.children[0].children[1].children;
  card.progress('Génération · 3/8');
  assert.equal(bar.classList.contains('is-determinate'), false);
  card.progress('Génération · 3/8', 0.384);
  assert.equal(bar.classList.contains('is-determinate'), true);
  assert.equal(bar.style['--generation-progress'], '0.384');
  assert.equal(bar.style['--generation-percent'], '38');
  assert.equal(bar.attributes['aria-valuenow'], '38');
  card.progress('Génération · 9/8', 7);
  assert.equal(bar.style['--generation-progress'], '1');
  card.fail('Interrompu');
  assert.equal(bar.classList.contains('is-complete'), true);
  assert.equal(bar.style['--generation-progress'], undefined);
});

test('the waiting frame takes the size the user chose in the confirmation window', () => {
  const container = new Element();
  const ui = setupGenerationUI({
    api: async () => {
      throw Error('No request expected');
    },
    node: (...args) => new Element(...args),
    openOutput: () => {},
  });
  // The proposal is landscape; the user picks 9:16 before confirming (the request is revised in place).
  const request = { mediaType: 'video', resolution: { width: 384, height: 256 } };
  const card = ui.mount(container, request);
  const frame = container.children[0].children[0];
  assert.equal(frame.style.aspectRatio, '384 / 256');
  Object.assign(request, { resolution: { width: 896, height: 1600 } });
  const label = container.children[0].children[1].children[1];
  assert.equal(label.classList.contains('sr-only'), true);
  card.progress('Génération · 1/11', 0.1);
  assert.equal(frame.style.aspectRatio, '896 / 1600');
  // The stage in progress is shown beside the percentage.
  assert.deepEqual([label.textContent, label.classList.contains('sr-only')], ['Génération · 1/11', false]);
  card.progress('Décodage de la vidéo…', 0.9);
  assert.equal(label.textContent, 'Décodage de la vidéo…');
  card.fail('Interrompu');
});

test('restored chat resolves the saved Comfy output and releases display blobs when conversation changes', async () => {
  const container = new Element(),
    requests = [],
    record = {
      id: 'run',
      conversationId: 'conversation',
      workflowName: 'Custom',
      prompt: 'Prompt',
      parameters: {},
      outputs: [{ source: { filename: 'original.png' } }],
    };
  const ui = setupGenerationUI({
    node: (...args) => new Element(...args),
    openOutput() {},
    api: async route => {
      requests.push(route);
      return route.endsWith('/0')
        ? new Response('original bytes', { headers: { 'content-type': 'image/png' } })
        : Response.json(record);
    },
  });
  ui.restore(container, 'conversation', 'run');
  assert.equal(container.children[0].children[1].children[0].hidden, true);
  await new Promise(setImmediate);
  assert.deepEqual(requests, ['gallery/conversation/run', 'gallery/conversation/run/0']);
  const img = container.children[0].children[0].children[0].children[0];
  assert.equal(await (await fetch(img.src)).text(), 'original bytes');
  ui.clear();
});

test('restoring a long conversation defers originals, reads them only when the small picture would be blurred, serializes transfers and revokes offscreen blobs', async t => {
  const previous = globalThis.IntersectionObserver;
  let observed;
  globalThis.IntersectionObserver = class {
    constructor(callback) {
      this.callback = callback;
      this.targets = new Set();
      observed = this;
    }
    observe(target) {
      this.targets.add(target);
    }
    unobserve(target) {
      this.targets.delete(target);
    }
  };
  t.after(() => {
    globalThis.IntersectionObserver = previous;
  });
  const record = {
    id: 'run',
    conversationId: 'conversation',
    workflowName: 'Custom',
    prompt: 'Prompt',
    parameters: {},
    outputs: [0, 1].map(i => ({
      source: { filename: i + '.png' },
      width: 1024,
      height: 1024,
      analysisDataUrl: 'compressed-preview',
    })),
  };
  const calls = [],
    gates = [],
    container = new Element();
  const ui = setupGenerationUI({
    node: (...args) => new Element(...args),
    openOutput() {},
    api: async (route, _, options) => {
      calls.push(route);
      if (route === 'gallery/conversation/run') return Response.json(record);
      return new Promise((resolve, reject) => {
        gates.push(() => resolve(new Response('original bytes', { headers: { 'content-type': 'image/png' } })));
        options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
      });
    },
  });
  ui.restore(container, 'conversation', 'run');
  await new Promise(setImmediate);
  assert.equal(calls.length, 0, 'offscreen history must not fetch originals');
  observed.callback([{ target: container.children[0], isIntersecting: true }]);
  await new Promise(setImmediate);
  assert.equal(calls.length, 1);
  const [first, second] = container.children.map(figure => figure.children[0].children[0]);
  // (0.6.566) A card of the Chat is 212 px wide and its small picture up to 512: in sight, it is enough, and its
  // original (several MB) is not read. Scrolled twice, a conversation of 48 photos read 208 originals, 341 MB.
  for (const button of [first, second]) Object.assign(button, { clientWidth: 212 }) && Object.assign(button.children[0], { complete: true, naturalWidth: 512 });
  observed.callback([
    { target: first, isIntersecting: true },
    { target: second, isIntersecting: true },
  ]);
  await new Promise(setImmediate);
  assert.equal(calls.length, 1, 'a small picture that is sharp enough: no original read');
  // Out of sight and back: its small picture is left as it is (it was given its address again, and read again).
  first.children[0].src = 'compressed-preview';
  let given = 0;
  const kept = first.children[0];
  Object.defineProperty(kept, 'src', { configurable: true, get: () => 'compressed-preview', set: () => given++ });
  observed.callback([{ target: first, isIntersecting: false }]);
  assert.equal(given, 0, 'nothing drawn again as it leaves');
  delete kept.src;
  kept.src = 'compressed-preview';
  // Drawn larger than its small picture (a card of 800 px, a screen of high density): the original, one at a time.
  for (const button of [first, second]) button.clientWidth = 800;
  observed.callback([
    { target: first, isIntersecting: true },
    { target: second, isIntersecting: true },
  ]);
  await new Promise(setImmediate);
  assert.equal(calls.length, 2, 'only one original transfers at a time');
  gates[0]();
  await new Promise(setImmediate);
  assert.equal(calls.length, 3);
  const url = first.children[0].src;
  assert.match(url, /^blob:/);
  observed.callback([{ target: first, isIntersecting: false }]);
  await assert.rejects(fetch(url));
  assert.equal(first.children[0].src, 'compressed-preview');
  ui.clear();
  await new Promise(setImmediate);
  assert.equal(observed.targets.size, 0);
  gates[1]();
  await new Promise(setImmediate);
  assert.doesNotMatch(second.children[0].src || '', /^blob:/, 'late completion cannot resurrect a disposed original');
});

test('video output uses the original streaming URL, plays from its round button, and never buffers a full clip in the chat', async () => {
  const container = new Element(),
    record = {
      id: 'run',
      conversationId: 'conversation',
      mediaType: 'video',
      workflowName: 'Motion',
      prompt: 'Slow pan',
      parameters: { stage: 'draft' },
      outputs: [{ source: { filename: 'clip.mp4' }, originalUrl: '/media/generated/signed' }],
    };
  let opened;
  const ui = setupGenerationUI({
      node: (...args) => new Element(...args),
      openOutput: (...args) => (opened = args),
      api: async () => {
        throw Error('No full-video blob transfer expected');
      },
    }),
    card = ui.mount(container, { mediaType: 'video', plan: { stage: 'draft' } });
  const [bar, label] = container.children[0].children[1].children;
  card.progress('Génération de la vidéo…');
  assert.equal(label.classList.contains('sr-only'), true);
  assert.equal(bar.attributes['aria-label'], 'Génération de la vidéo…');
  card.image({ record, index: 0 });
  record.outputs[0].analysisDataUrl = 'compressed-preview';
  card.finish({ record });
  const frame = container.children[0].children[0],
    wrapper = frame.children[0],
    video = wrapper.children.find(node => node.tag === 'video');
  assert.ok(video);
  assert.equal(video.poster, 'compressed-preview');
  // Its picture and a round play button (capture 14): the player of a take opened over it, never the
  // browser's controls, not even once it plays (0.6.97).
  const player = wrapper.children.find(node => node.cls === 'take-player'),
    play = player.children.find(node => node.cls === 'take-play take-player-play');
  assert.equal(video.controls, false);
  assert.equal(play.attributes['aria-label'], 'Lire');
  let played = 0;
  Object.assign(video, {
    paused: true,
    play: () => {
      played++;
      return Promise.resolve();
    },
  });
  play.onclick();
  assert.equal(played, 1);
  assert.equal(video.controls, false);
  // No picture of it when it came: its first one (its file read, its metadata only).
  assert.equal(video.preload, 'metadata');
  assert.equal(video.src, '/media/generated/signed');
  assert.match(label.textContent, /Brouillon/);
  assert.equal(bar.classList.contains('is-complete'), true);
  // Détails sits below the video, with the other output buttons.
  container.children[0].children.find(node => node.tag === 'button').onclick();
  assert.deepEqual(opened, [record, 0]);
  ui.clear();
  assert.equal(video.src, undefined);
});

test('a clip asked to play just as its card comes back in sight plays once it has its file again (0.6.104)', t => {
  // Out of sight, a card gives its file back; back in sight, it takes it again a moment later. A ▶
  // pressed in between was undone by that load (the browser pauses what it loads): it did nothing.
  const previous = globalThis.IntersectionObserver;
  let observed;
  globalThis.IntersectionObserver = class {
    constructor(callback) {
      this.callback = callback;
      observed = this;
    }
    observe() {}
    unobserve() {}
  };
  t.after(() => {
    globalThis.IntersectionObserver = previous;
  });
  const container = new Element(),
    record = {
      id: 'run',
      conversationId: 'conversation',
      mediaType: 'video',
      workflowName: 'Motion',
      prompt: 'Slow pan',
      parameters: {},
      outputs: [{ thumbUrl: '/thumb.jpg', originalUrl: '/clip.mp4' }],
    },
    ui = setupGenerationUI({
      node: (...args) => new Element(...args),
      openOutput() {},
      api: async () => {
        throw Error('No request expected');
      },
    }),
    card = ui.mount(container, { mediaType: 'video' });
  card.image({ record, index: 0 });
  card.finish({ record });
  const wrapper = container.children[0].children[0].children[0],
    video = wrapper.children.find(node => node.tag === 'video'),
    play = wrapper.children.find(node => node.cls === 'take-player').children.find(node => node.cls === 'take-play take-player-play');
  let played = 0;
  // As a browser does: playing un-pauses at once, a load pauses.
  Object.assign(video, {
    paused: true,
    play() {
      played++;
      this.paused = false;
      return Promise.resolve();
    },
    pause() {
      this.paused = true;
    },
    load() {
      this.paused = true;
    },
  });
  const sight = visible => observed.callback([{ target: wrapper, isIntersecting: visible }]);
  sight(true);
  assert.deepEqual([video.src, played], ['/clip.mp4', 0], 'in sight: its file, nothing played by itself');
  sight(false);
  assert.equal(video.src, undefined, 'out of sight: its file given back');
  // Scrolled back and pressed at once: the ▶ comes before the file.
  play.onclick();
  assert.equal(played, 1);
  sight(true);
  assert.equal(video.src, '/clip.mp4');
  assert.equal(played, 2, 'played again once its file is there: the press is not lost');
  // Back in sight without a press: nothing plays by itself.
  sight(false);
  sight(true);
  assert.equal(played, 2);
});

test('a clip of the chat, a take of a reply as one of the Studio, plays with the player of a take: never the browser’s controls (0.6.97)', () => {
  // Elements that listen as those of a page do, and say whether a control of the browser was given.
  const listening = new WeakMap(),
    given = [];
  class Listening extends Element {
    addEventListener(type, listener) {
      const all = listening.get(this) ?? {};
      (all[type] ??= []).push(listener);
      listening.set(this, all);
    }
    removeEventListener(type, listener) {
      const all = listening.get(this);
      if (all?.[type]) all[type] = all[type].filter(item => item !== listener);
    }
    set controls(value) {
      if (value) given.push(this.tag);
    }
    get controls() {
      return false;
    }
    setAttribute(key, value) {
      if (key === 'controls') given.push(this.tag);
      super.setAttribute(key, value);
    }
  }
  const fire = (element, type, event = {}) => {
    for (const listener of [...(listening.get(element)?.[type] ?? [])]) listener({ type, ...event });
  };
  const under = item => [item, ...(item.children ?? []).flatMap(under)];
  // (0.6.568) Not the card of a clip any more (compact): it is its picture alone, and leads to the Studio.
  for (const compact of [false]) {
    const container = new Listening(),
      opened = [],
      ui = setupGenerationUI({
        api: async () => {
          throw Error('No request expected');
        },
        node: (...args) => new Listening(...args),
        openOutput: (...args) => opened.push(args),
        onOpen: () => {},
      }),
      record = {
        id: 'r',
        conversationId: 'c',
        mediaType: 'video',
        workflowName: 'LTX 2.5',
        prompt: 'Un portail céleste',
        parameters: { width: 432, height: 768, frames: 593, fps: 24 },
        outputs: [{ take: 45, thumbUrl: '/thumb.jpg', originalUrl: '/clip.mp4' }],
      },
      card = ui.mount(container, { mediaType: 'video' }, { compact });
    card.image({ record, index: 0 });
    card.finish({ record });
    const [video, ...others] = under(container).filter(item => item.tag === 'video'),
      [host] = under(container).filter(item => item.cls === 'take-player'),
      [play, bar] = host.children,
      [, time, sound, expand] = bar.children;
    assert.deepEqual(others, [], 'one clip, in place: never another one with the controls');
    // Its player is named for a screen reader; its length is its record's until its file is read.
    assert.equal(host.attributes['aria-label'], 'Lecteur · PRISE 45');
    assert.equal(time.textContent, '00.00 / 24.70');
    // Played, paused, ended, the sound off: never a control of the browser.
    Object.assign(video, {
      paused: true,
      ended: false,
      duration: 24.7,
      currentTime: 0,
      play() {
        this.paused = false;
        fire(this, 'play');
        return Promise.resolve();
      },
      pause() {
        this.paused = true;
        fire(this, 'pause');
      },
    });
    play.onclick();
    assert.equal(video.paused, false);
    assert.equal(play.attributes['aria-label'], 'Mettre en pause');
    fire(video, 'click');
    assert.equal(video.paused, true);
    sound.onclick();
    assert.equal(video.muted, true);
    fire(video, 'ended');
    let refused = false;
    fire(video, 'contextmenu', { preventDefault: () => (refused = true) });
    assert.equal(refused, true, 'its menu, whose « Afficher les commandes » showed them, is refused');
    // « Voir en grand »: the take in its window.
    play.onclick();
    expand.onclick();
    assert.equal(video.paused, true);
    assert.deepEqual(opened, [[record, 0]]);
    assert.deepEqual(given, [], compact ? 'a card of the Studio' : 'a take of a reply');
    ui.clear();
  }
});

test('a proposal declined goes without a trace: no card, no line, nothing left to watch (16/11)', () => {
  const container = new Element();
  let resized = 0;
  const ui = setupGenerationUI({
    node: (...args) => new Element(...args),
    api: async () => {
      throw Error('No generation expected');
    },
    openOutput() {},
    onResize() {
      resized++;
    },
  });
  container.classList.add('generation-grid');
  const card = ui.mount(container, { mediaType: 'video', resolution: { width: 768, height: 448 } });
  assert.equal(container.children.length, 1);
  card.finish({ denied: true });
  assert.deepEqual(container.children, []);
  assert.equal(container.classList.contains('generation-grid'), false, 'no empty room left under the text');
  assert.equal(card.finished, true);
  assert.ok(resized > 0);
  ui.clear();
});

test('a take that fails stays veiled at its format: « ÉCHEC », what failed, « Relancer » and « Modifier la proposition » (52)', () => {
  const container = new Element(),
    again = [];
  const ui = setupGenerationUI({
    node: (...args) => new Element(...args),
    api: async () => {
      throw Error('No request expected');
    },
    openOutput() {},
    onAgain: (request, options) => again.push([request.requestId, options.edit]),
  });
  const card = ui.mount(container, { requestId: 'r1', mediaType: 'video', workflowName: 'LTX 2.5', resolution: { width: 768, height: 448 } }),
    figure = container.children[0],
    [frame, caption] = figure.children;
  card.progress('Mémoire vidéo insuffisante : nouvel essai, plus lent…');
  assert.equal(figure.classList.contains('is-warned'), true, 'its point amber while it tries again');
  card.progress('Décodage de la vidéo…');
  assert.equal(figure.classList.contains('is-warned'), false);
  card.finish({ failed: true, error: 'La mémoire de la carte graphique a manqué au décodage.' });
  assert.equal(frame.hidden, false, 'at its place and its format');
  assert.equal(figure.classList.contains('is-failed'), true);
  const [chip, veil] = frame.children.slice(-2);
  assert.equal(chip.textContent, 'Échec');
  assert.equal(veil.children[0].textContent, 'La génération a échoué');
  // One sentence a line: « Rien » never left alone at the end of one.
  assert.deepEqual(veil.children[1].children.map(item => item.textContent), [
    'La mémoire de la carte graphique a manqué au décodage.',
    ' Rien n’a été enregistré.',
  ]);
  assert.equal(caption.children[1].textContent, 'Échec pendant le décodage de la vidéo');
  // The card held (54): the same words as in the Studio, after what failed (0.6.456), then what failed once it is
  // free again.
  ui.held(true);
  assert.equal(veil.children[0].textContent, 'Arrêtée');
  assert.deepEqual(veil.children[1].children.map(item => item.textContent), [
    'La mémoire de la carte graphique a manqué au décodage.',
    'La carte graphique est restée prise par la dernière génération.',
    ' Rien n’a été enregistré.',
  ]);
  ui.held(false);
  assert.equal(veil.children[0].textContent, 'La génération a échoué');
  assert.equal(veil.children[1].children[0].textContent, 'La mémoire de la carte graphique a manqué au décodage.');
  const [relaunch, edit] = veil.children[2].children;
  relaunch.onclick();
  edit.onclick();
  assert.deepEqual(again, [
    ['r1', false],
    ['r1', true],
  ]);
  ui.clear();
});

test('(0.6.456) the card held after a take that failed: why it failed beside « Échec », without the words of the release', () => {
  const ui = setupGenerationUI({
    node: (...args) => new Element(...args),
    api: async () => {
      throw Error('No request expected');
    },
    openOutput() {},
  });
  const veilOf = error => {
    const container = new Element();
    const card = ui.mount(container, { requestId: 'r1', mediaType: 'video', resolution: { width: 768, height: 448 } });
    card.finish({ failed: true, error });
    const [frame] = container.children[0].children,
      [chip, veil] = frame.children.slice(-2);
    return { chip, veil, lines: () => veil.children[1].children.map(item => item.textContent) };
  };
  const cause = 'La carte graphique n’a pas assez de mémoire pour prolonger cette vidéo (768 × 448, 4,6 s).';
  const release = ` ${UNRELEASED} : GPU cleanup incomplete: 3.2 GiB still allocated`;
  // As the server says it (lib/tool-runtime.mjs, #handBackGpu), the card held since: « Échec » said why.
  ui.held(true);
  const { chip, veil, lines } = veilOf(cause + release);
  assert.deepEqual([chip.textContent, veil.children[0].textContent], ['Échec', 'Arrêtée']);
  assert.deepEqual(lines(), [cause, HELD_WORDS, ' Rien n’a été enregistré.']);
  // A cause that says what was kept is not followed by « Rien n’a été enregistré. »; none known, the card held alone.
  const kept = 'La vidéo est faite, mais son fichier n’a pas été enregistré.';
  assert.deepEqual(veilOf(kept + release).lines(), [kept, HELD_WORDS]);
  const unknown = veilOf(release.trim());
  assert.deepEqual(unknown.lines(), [HELD_WORDS, ' Rien n’a été enregistré.']);
  // Free again: what failed alone, as the server says it then (recover).
  ui.held(false);
  assert.equal(veil.children[0].textContent, 'La génération a échoué');
  assert.deepEqual(lines(), [cause, ' Rien n’a été enregistré.']);
  ui.clear();
});

test('(0.6.456) heldCause: why a take failed, without what the server added when the card stayed held', async () => {
  assert.equal(heldCause(`La mémoire a manqué. ${UNRELEASED} : timeout`), 'La mémoire a manqué.');
  assert.equal(heldCause(`${UNRELEASED} : timeout`), '');
  assert.equal(heldCause('  La mémoire a manqué.  '), 'La mémoire a manqué.');
  assert.deepEqual([heldCause(), heldCause(null), heldCause('')], ['', '', '']);
  // The words the server adds, as it writes them.
  const runtime = await readFile(new URL('../lib/tool-runtime.mjs', import.meta.url), 'utf8');
  assert.ok(runtime.includes(' ' + UNRELEASED + ' : ${error.message}'), 'what lib/tool-runtime.mjs adds');
});

test('cancelled generations hide the empty preview and its dimensions', async t => {
  for (const [name, settle] of [
    ['cancelled', card => card.fail('Generation cancelled')],
    ['missing original', card => card.finish({ record: { outputs: [] } })],
  ])
    await t.test(name, () => {
      const container = new Element();
      let resized = 0;
      const ui = setupGenerationUI({
          node: (...args) => new Element(...args),
          api: async () => {
            throw Error('No generation expected');
          },
          openOutput() {},
          onResize() {
            resized++;
          },
        }),
        card = ui.mount(container, { resolution: { width: 512, height: 512 } }),
        [frame, caption] = container.children[0].children;
      const before = resized;
      settle(card);
      assert.equal(frame.hidden, true);
      assert.equal(caption.children[0].classList.contains('is-complete'), true);
      assert.ok(caption.children[1].textContent);
      assert.equal(caption.children[1].classList.contains('sr-only'), false);
      assert.equal(frame.attributes['aria-busy'], 'false');
      assert.equal(card.finished, true);
      assert.ok(resized > before);
      ui.clear();
    });
});

test('an analysis or model reload failure preserves an original that was already produced', t => {
  const container = new Element(),
    ui = setupGenerationUI({
      node: (...args) => new Element(...args),
      api: async () => {
        throw Error('No request expected');
      },
      openOutput() {},
    });
  t.after(() => ui.clear());
  const card = ui.mount(container),
    record = { workflowName: 'User workflow', parameters: {}, outputs: [{}] };
  card.image({ record, index: 0, blob: new Blob(['original'], { type: 'image/png' }) });
  const frame = container.children[0].children[0],
    img = frame.children[0].children[0];
  card.finish({ record, failed: true, error: 'Analysis unavailable' });
  assert.notEqual(frame.hidden, true);
  assert.match(img.src, /^blob:/);
  card.fail('Model reload failed');
  assert.notEqual(frame.hidden, true);
  assert.match(img.src, /^blob:/);
});

test('(0.6.464) a take made, the card alone held after it: its card says so, not the words of the engine', async t => {
  const release = `${UNRELEASED} : GPU cleanup incomplete: 0.008 GiB still allocated`,
    words = HELD_WORDS + ' La prise est faite.';
  assert.equal(madeHeld(release), words);
  // What else failed is said as it is: the card held is told by the composer then (« Libérer le GPU »).
  assert.equal(madeHeld('La mémoire a manqué. ' + release), '');
  assert.deepEqual([madeHeld('Analysis unavailable'), madeHeld(), madeHeld(null)], ['', '', '']);
  const container = new Element(),
    ui = setupGenerationUI({
      node: (...args) => new Element(...args),
      api: async () => {
        throw Error('No request expected');
      },
      openOutput() {},
    });
  t.after(() => ui.clear());
  const card = ui.mount(container),
    record = { workflowName: 'Krea 2', parameters: {}, outputs: [{}] };
  card.image({ record, index: 0, blob: new Blob(['original'], { type: 'image/png' }) });
  const [frame, caption] = container.children[0].children;
  card.finish({ record, failed: true, error: release });
  assert.notEqual(frame.hidden, true, 'the picture stays');
  assert.equal(container.children[0].classList.contains('is-failed'), false, 'not a take that failed');
  assert.equal(caption.children[1].textContent, words);
  // The page writes no second line under the message for it (public/app.js, both places a take ends).
  const page = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.equal(page.split('!madeHeld(result.error) ? result.error').length, 3);
});

test('(0.6.493) an image of Moodix AI made at once, without a card: what its routing says is written under its message', async () => {
  // (relecture-chat-routage.md, M2: « chien.png n’est pas envoyée à Krea 2. » was never shown.) The page writes it
  // where a take of the chat ends (public/app.js), in the line of a failure; not for a video or a sound (their card
  // says it), nor for an image set in the Studio on screen (the Studio shows its notes while it waits for its go).
  const page = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  const [, routed] = /const routed =\s*([^;]+);/.exec(page) ?? [];
  assert.match(routed ?? '', /result\.record && !result\.failed && !request\.mediaType && \(!viaStudio \|\| away\)/);
  assert.match(routed, /\(request\.notes \?\? \[\]\)\.join\(' '\)/);
  assert.match(page, /'Analyse indisponible\.' : routed;/);
});

test('sequential runs and batch outputs append separate tiles to the same grid without replacing originals', async t => {
  const container = new Element(),
    ui = setupGenerationUI({
      node: (...args) => new Element(...args),
      api: async () => {
        throw Error('No request expected');
      },
      openOutput() {},
    });
  t.after(() => ui.clear());
  const first = ui.mount(container),
    record = { workflowName: 'Batch', parameters: {}, outputs: [{}, {}] },
    blob = new Blob(['original'], { type: 'image/png' });
  first.image({ record, index: 0, blob });
  first.image({ record, index: 1, blob });
  first.finish({ record });
  const second = ui.mount(container, { resolution: { width: 768, height: 1024 } });
  assert.equal(container.children.length, 3);
  assert.equal(container.children[2].children[0].style.aspectRatio, '768 / 1024');
  for (const figure of container.children.slice(0, 2)) {
    const frame = figure.children[0];
    assert.equal(frame.children.length, 1);
    assert.match(frame.children[0].children[0].src, /^blob:/);
  }
  second.fail('Cancelled');
  assert.equal(container.children[2].children[0].hidden, true);
  assert.notEqual(container.children[0].children[0].hidden, true);
});

test('loading animation pauses outside the viewport and observation stops on refusal', t => {
  const previous = globalThis.IntersectionObserver;
  let observed;
  globalThis.IntersectionObserver = class {
    constructor(callback) {
      this.callback = callback;
      this.targets = new Set();
      observed = this;
    }
    observe(target) {
      this.targets.add(target);
    }
    unobserve(target) {
      this.targets.delete(target);
    }
  };
  t.after(() => {
    globalThis.IntersectionObserver = previous;
  });
  const container = new Element(),
    ui = setupGenerationUI({
      node: (...args) => new Element(...args),
      api: async () => {
        throw Error('No generation expected');
      },
      openOutput() {},
    });
  t.after(() => ui.clear());
  const card = ui.mount(container),
    figure = container.children[0],
    frame = figure.children[0];
  assert.equal(frame.classList.contains('is-paused'), true);
  observed.callback([{ target: figure, isIntersecting: true }]);
  assert.equal(frame.classList.contains('is-paused'), false);
  observed.callback([{ target: figure, isIntersecting: false }]);
  assert.equal(frame.classList.contains('is-paused'), true);
  card.finish({ denied: true });
  assert.equal(observed.targets.size, 0);
  assert.deepEqual(container.children, [], 'declined: nothing left');
});

test('a creation of the Studio is a card: what it is, and « Ouvrir », which leads to the Studio before it exists too', () => {
  const container = new Element(),
    opened = [];
  const ui = setupGenerationUI({
    api: async () => {
      throw Error('No request expected');
    },
    node: (...args) => new Element(...args),
    openOutput: () => {},
    onOpen: record => opened.push(record?.id ?? null),
  });
  const card = ui.mount(
    container,
    {
      mediaType: 'video',
      resolution: { width: 1344, height: 768 },
      plan: { prompt: 'Un renard se lève', parameters: { frames: 121, fps: 24 } },
    },
    { compact: true },
  );
  const [figure] = container.children,
    find = cls => figure.children.find(child => child.cls === cls);
  // (0.6.551, g1) Its receipt on one line: what it is, where, what it waits for, « Ouvrir dans le Studio »; no
  // picture yet, nothing of its settings.
  assert.equal(figure.cls, 'generation-card is-compact');
  assert.equal(figure.classList.contains('is-receipt'), true);
  assert.equal(figure.children[0].hidden, true, 'no picture before it is under way');
  assert.equal(find('card-text').children[0].textContent, 'Vidéo');
  assert.equal(find('card-text').children[1].textContent, 'Dans le Studio');
  assert.equal(find('card-status').textContent, '');
  card.waiting();
  assert.equal(find('card-status').textContent, 'Attend « Générer »');
  card.waiting(false);
  assert.equal(find('card-status').textContent, '');
  // (0.6.558, relecture B4) Its proposal asks a question (a Studio not on screen does not show it): it waits for an
  // answer, the question where « Dans le Studio » was; answered, as before.
  card.waiting(true, 'En vertical ou en paysage ?');
  assert.equal(find('card-status').textContent, 'Attend votre réponse');
  assert.equal(find('card-text').children[1].textContent, 'En vertical ou en paysage ?');
  card.waiting(false);
  assert.deepEqual(
    [find('card-status').textContent, find('card-text').children[1].textContent],
    ['', 'Dans le Studio'],
  );
  const open = find('card-open proposal-go');
  assert.equal(open.children.at(-1).textContent, 'Ouvrir dans le Studio');
  // Waiting for « Générer » in the Studio: « Ouvrir » goes there.
  open.onclick();
  assert.deepEqual(opened, [null]);
  const record = {
    id: 'r',
    conversationId: 'c',
    mediaType: 'video',
    prompt: 'Un renard se lève',
    workflowName: 'MiniMax',
    parameters: { width: 1344, height: 768, frames: 121, fps: 24 },
    outputs: [{ thumbUrl: '/thumb.jpg', originalUrl: '/clip.mp4', take: 12 }],
  };
  card.image({ record, index: 0 });
  card.finish({ record });
  // (g2) Made: its picture, « PRISE 12 » (its prompt in its bubble), « Vidéo · MiniMax », « Ouvrir »; no caption of a
  // take under it. (0.6.568) Nothing at its right any more (« Créée dans le Studio »: every creation is such a card).
  assert.equal(figure.children[0].hidden, false);
  assert.deepEqual(
    [...find('card-text').children.map(child => child.textContent), find('card-status').textContent],
    ['Prise 12', 'Vidéo · MiniMax', ''],
  );
  // The whole card leads to the Studio, as « Ouvrir » does; not a click on what it holds to press.
  const led = [];
  const before = open.onclick;
  open.onclick = () => led.push('ouvert');
  figure.onclick({ target: { closest: () => null } });
  figure.onclick({ target: { closest: selector => (selector.includes('button') ? {} : null) } });
  assert.deepEqual(led, ['ouvert']);
  open.onclick = before;
  assert.equal(find('card-text').children[0].title, 'Un renard se lève');
  assert.equal(open.children.at(-1).textContent, 'Ouvrir');
  assert.equal(find('take-caption'), undefined);
  assert.equal(figure.classList.contains('has-take'), false);
  // (0.6.568) Made: its small picture alone (no grain over it), nothing to play in a square of 56 px: neither a
  // player nor the file of the clip; « Ouvrir » (or a click on the card) puts it on the screen of the Studio, where
  // it plays.
  const [wrapper] = figure.children[0].children;
  assert.equal(figure.children[0].children.length, 1);
  assert.equal(wrapper.cls, 'video-original');
  assert.equal(wrapper.children.length, 1);
  const [still] = wrapper.children;
  assert.deepEqual([still.tag, still.src, still.loading], ['img', '/thumb.jpg', 'lazy']);
  open.onclick();
  assert.deepEqual(opened, [null, 'r']);
});

test('a card of the Studio shows its thumbnail, or its file once, and never downloads its original again', () => {
  const container = new Element();
  const ui = setupGenerationUI({
    api: async () => {
      throw Error('No request expected');
    },
    node: (...args) => new Element(...args),
    openOutput: () => {},
    onOpen: () => {},
  });
  const record = thumb => ({
    id: 'r',
    conversationId: 'c',
    mediaType: 'image',
    prompt: 'un chien',
    workflowName: 'Krea 2',
    parameters: { width: 1024, height: 1024 },
    outputs: [{ originalUrl: '/media/r', ...(thumb ? { thumbUrl: '/thumb/r' } : {}) }],
  });
  for (const [thumb, expected] of [
    [true, '/thumb/r'],
    [false, '/media/r'],
  ]) {
    const card = ui.mount(container, { resolution: { width: 1024, height: 1024 } }, { compact: true });
    const made = record(thumb);
    card.image({ record: made, index: 0 });
    const figure = container.children.at(-1),
      [button] = figure.children[0].children,
      [picture] = button.children;
    assert.equal(picture.src, expected);
  }
});

test('a proposal declined leaves nothing; stopped, it leaves its card without « Ouvrir »', () => {
  const container = new Element();
  const ui = setupGenerationUI({
    api: async () => {
      throw Error('No request expected');
    },
    node: (...args) => new Element(...args),
    openOutput: () => {},
    onOpen: () => {},
  });
  const proposal = { mediaType: 'video', resolution: { width: 768, height: 448 } };
  const declined = ui.mount(container, proposal, { compact: true });
  declined.finish({ denied: true });
  assert.deepEqual(container.children, []);
  const card = ui.mount(container, proposal, { compact: true });
  const [figure] = container.children,
    find = cls => figure.children.find(child => child.cls === cls),
    open = find('card-open proposal-go');
  assert.equal(open.disabled, false, 'waiting: it leads to the Studio');
  card.fail('Génération interrompue.');
  assert.equal(open.disabled, true);
  // (0.6.551) Said on its line, in place of « Dans le Studio ».
  assert.equal(find('card-text').children[1].textContent, 'Génération interrompue.');
});

// (0.6.551) Failed, its receipt says it on its line, « Relancer » and « Modifier la proposition » under it.
test('(0.6.551) a receipt that failed says it on its line', () => {
  const container = new Element(),
    again = [];
  const ui = setupGenerationUI({
    api: async () => {
      throw Error('No request expected');
    },
    node: (...args) => new Element(...args),
    openOutput: () => {},
    onOpen: () => {},
    onAgain: (request, { edit }) => again.push([request.requestId, edit]),
  });
  const card = ui.mount(container, { requestId: 'q', workflowName: 'Krea 2' }, { compact: true }),
    [figure] = container.children,
    find = cls => figure.children.find(child => child.cls === cls);
  card.progress('Génération · 2/8', 0.2);
  assert.equal(figure.children[0].hidden, false, 'under way: its picture so far');
  assert.equal(find('card-status').textContent, 'En cours');
  card.failed('Mémoire vidéo épuisée.');
  assert.equal(figure.classList.contains('is-failed'), true);
  assert.equal(figure.children[0].hidden, true, 'no veil in a frame this small');
  assert.equal(figure.children[0].children.some(child => child.cls === 'generation-failure'), false);
  assert.deepEqual(
    [find('card-text').children[1].textContent, find('card-status').textContent],
    ['Mémoire vidéo épuisée.', 'Échec'],
  );
  assert.equal(find('card-open proposal-go').disabled, true);
  const [relaunch, edit] = find('generation-failure-actions').children;
  relaunch.onclick();
  edit.onclick();
  assert.deepEqual(again, [
    ['q', false],
    ['q', true],
  ]);
});

test('a creation of the Studio being made is drawn in the conversation as the other takes: the Flux, its line at the foot of its picture (0.6.96)', async () => {
  // Seen in the Chat after the Studio: the moving background of before, the picture so far dimmed
  // under it, and its line at the foot of the card, on « Ouvrir » (capture 33).
  class Canvas extends Element {
    getContext() {
      return new Proxy({ createRadialGradient: () => ({ addColorStop() {} }) }, { get: (pen, key) => pen[key] ?? (() => {}) });
    }
  }
  const page = {
    document: { createElement: () => Object.assign(new Canvas('canvas'), { width: 0, height: 0 }), documentElement: { dataset: {} } },
    devicePixelRatio: 1,
    performance: { now: () => 0 },
    matchMedia: () => ({ matches: false }),
    setTimeout: () => 0,
    clearTimeout() {},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
  };
  const before = globalThis.window,
    told = [];
  globalThis.window = page;
  try {
    const ui = setupGenerationUI({
      api: async () => {
        throw Error('No request expected');
      },
      node: (tag, cls = '', text = '') => (tag === 'canvas' ? new Canvas(tag, cls, text) : new Element(tag, cls, text)),
      openOutput() {},
      onOpen() {},
      onLive: event => told.push(event),
    });
    const request = { mediaType: 'video', workflowName: 'LTX 2.5', resolution: { width: 448, height: 768 }, plan: { prompt: 'Le petit lac' } },
      container = new Element(),
      card = ui.mount(container, request, { compact: true }),
      [figure] = container.children,
      [frame] = figure.children,
      find = cls => figure.children.find(child => child.cls === cls);
    // In its frame the Flux of the take, as on the screen of the Studio and the takes of the Chat.
    assert.equal(frame.classList.contains('has-flux'), true);
    assert.equal(frame.children.filter(child => child.cls === 'take-flux').length, 1);
    // Its line in its frame, at the foot of its picture; its words and « Ouvrir » under it, as before.
    const bar = frame.children.find(child => child.cls === 'generation-progress');
    assert.ok(bar, 'the line in the frame');
    assert.equal(find('generation-caption').children.includes(bar), false, 'not at the foot of the card');
    // (0.6.551) Its receipt: what it is and « Ouvrir dans le Studio ».
    assert.equal(find('card-text').children[0].textContent, 'Vidéo · LTX 2.5');
    assert.ok(find('card-open proposal-go'));
    // Its stage over it, its time from its go at its right (0.6.93), its line filling, as the others.
    card.progress('Génération · 3/8', 0.4, null, { ms: 5200, running: true });
    assert.equal(bar.style['--generation-progress'], '0.4');
    const [stage, time] = find('generation-caption').children;
    assert.equal(stage.textContent, 'Génération · 3/8');
    assert.deepEqual([time?.cls, time?.textContent], ['generation-elapsed', '5 s']);
    // Its count told with its step: the Studio of its conversation counts from the same go (0.6.96).
    const step = told.findLast(event => event.type === 'progress');
    assert.deepEqual([step.compact, step.time?.ms], [true, 5200]);
    // A take of the Chat keeps its line under its picture (in its caption, which comes over it).
    const chat = new Element();
    ui.mount(chat, request);
    const [take] = chat.children;
    assert.equal(take.children[1].children[0].cls, 'generation-progress');
    assert.equal(take.children[0].classList.contains('has-flux'), true);
  } finally {
    globalThis.window = before;
  }
  // Out of sight, its line rests as under a picture.
  const sheet = await readFile(new URL('../public/moodix.css', import.meta.url), 'utf8');
  assert.match(sheet, /\.generation-frame\.is-paused > \.generation-progress > span,\s*\.generation-frame\.is-paused > \.generation-progress > span::after \{\s*animation-play-state: paused;/);
});

test('(0.6.263) a take restored out of sight: its Flux rests until it is seen, then its take is asked for', async t => {
  // In a long conversation the Flux of each restored card went on out of sight: the watch of `restore` took the place
  // of the one every card has (`mount`), which rests it; 21 loops, some 470 images a second, measured on 24 takes.
  class Canvas extends Element {
    getContext() {
      return new Proxy({ createRadialGradient: () => ({ addColorStop() {} }) }, { get: (pen, key) => pen[key] ?? (() => {}) });
    }
  }
  const frames = [],
    cancelled = [];
  const page = {
    document: { createElement: () => Object.assign(new Canvas('canvas'), { width: 0, height: 0 }), documentElement: { dataset: {} } },
    devicePixelRatio: 1,
    performance: { now: () => 0 },
    matchMedia: () => ({ matches: false }),
    setTimeout: () => 0,
    clearTimeout() {},
    requestAnimationFrame: callback => frames.push(callback),
    cancelAnimationFrame: id => cancelled.push(id),
  };
  const before = { window: globalThis.window, IntersectionObserver: globalThis.IntersectionObserver };
  let observed;
  globalThis.IntersectionObserver = class {
    constructor(callback) {
      this.callback = callback;
      observed = this;
    }
    observe() {}
    unobserve() {}
  };
  globalThis.window = page;
  t.after(() => Object.assign(globalThis, before));
  const asked = [],
    ui = setupGenerationUI({
      node: (tag, cls = '', text = '') => (tag === 'canvas' ? new Canvas(tag, cls, text) : new Element(tag, cls, text)),
      openOutput() {},
      api: async route => {
        asked.push(route);
        return new Promise(() => {});
      },
    }),
    container = new Element();
  ui.restore(container, 'conversation', 'run');
  const [figure] = container.children,
    [frame] = figure.children;
  // While it waits, the Flux on the colours of the room, as any wait: one image asked for.
  assert.deepEqual([frame.classList.contains('has-flux'), frames.length], [true, 1]);
  // Out of sight: it rests, the image asked for given back; nothing is asked of the gallery.
  observed.callback([{ target: figure, isIntersecting: false }]);
  assert.deepEqual([cancelled, frame.classList.contains('is-paused'), asked], [[1], true, []]);
  // In sight: it goes on, the frame moving again, and its take is asked for, once.
  observed.callback([{ target: figure, isIntersecting: true }]);
  observed.callback([{ target: figure, isIntersecting: false }]);
  observed.callback([{ target: figure, isIntersecting: true }]);
  await new Promise(setImmediate);
  assert.deepEqual([frames.length, cancelled, frame.classList.contains('is-paused'), asked], [3, [1, 2], false, ['gallery/conversation/run']]);
  ui.clear();
});

test('under a take made with LoRAs of the user: their number beside its format, their names to read', () => {
  const record = {
    mediaType: 'image',
    parameters: {
      width: 1024,
      height: 1024,
      styles: [
        { name: 'styles\\70sSCiFiKrea2Raw.safetensors', strength: 0.8 },
        { name: 'detail.safetensors', strength: 1 },
      ],
    },
    outputs: [{ take: 12 }],
  };
  const line = takeLine(record, 0);
  assert.deepEqual([line.number, line.format, line.loras], ['PRISE 12', '1:1', '2 LoRA']);
  assert.equal(line.lorasTitle, '70sSCiFiKrea2Raw · 0,8\ndetail · 1');
  // None: nothing is added.
  const plain = takeLine({ ...record, parameters: { width: 1024, height: 1024 } }, 0);
  assert.deepEqual([plain.loras, plain.lorasTitle], ['', '']);
});

test('a clip put back in a conversation takes the shape its record says, before its file is ever read', () => {
  const container = new Element(),
    record = {
      id: 'run',
      conversationId: 'conversation',
      mediaType: 'video',
      workflowName: 'LTX 2.5',
      prompt: 'A staircase above the clouds',
      parameters: { stage: 'draft', width: 288, height: 512, frames: 121, fps: 24 },
      outputs: [{ source: { filename: 'clip.mp4' }, originalUrl: '/media/generated/signed', take: 19 }],
    };
  const ui = setupGenerationUI({ node: (...args) => new Element(...args), openOutput() {}, api: async () => ({}) });
  // As a conversation reopened mounts it: nothing known of the request that made it.
  const card = ui.mount(container, {});
  card.image({ record, index: 0 });
  const frame = container.children[0].children[0];
  // (Left to the reading of the file, which waits for « play », an upright clip was drawn 560 px wide.)
  assert.equal(frame.style.aspectRatio, '288 / 512');
  // The size its file says, when it differs from its record (an enlargement), is the one kept.
  const larger = new Element(),
    big = { ...record, outputs: [{ ...record.outputs[0], width: 1152, height: 2048 }] },
    other = ui.mount(larger, {});
  other.image({ record: big, index: 0 });
  assert.equal(larger.children[0].children[0].style.aspectRatio, '1152 / 2048');
});

test('a continuation says the length of its file under its take, and what it adds on its proposal', () => {
  // As the engine records it: 120 new frames after the 121 of its clip, 9 of them shared.
  const parameters = {
    width: 896,
    height: 1600,
    frames: 129,
    fps: 24,
    overlap_frames: 9,
    continuation: { overlapFrames: 9, sourceFrames: 121, newFrames: 120 },
  };
  // Its file plays its clip, then the suite: 241 frames (it read « 05.38 S »).
  assert.equal(clipSeconds(parameters), 241 / 24);
  assert.equal(takeLine({ mediaType: 'video', parameters, outputs: [{ take: 28 }] }, 0).seconds, '10.04 S');
  // A clip that continues nothing: its frames.
  assert.equal(clipSeconds({ frames: 121, fps: 24 }), 121 / 24);
  assert.equal(clipSeconds({ frames: 121 }), null);
  // On the card of a proposal: « Suite », and the 5 s it adds.
  assert.equal(cardMeta({ media: 'video', width: 896, height: 1600, seconds: 5, added: true }), 'Suite · 9:16 · + 05.00 S');
});

test('a take being made tells the miniature where it is; a take put back from the history tells nothing (0.6.81)', async () => {
  const told = [];
  const ui = setupGenerationUI({
    node: (...args) => new Element(...args),
    api: async () => Response.json({ id: 'old', conversationId: 'a', outputs: [{ source: {} }] }),
    openOutput() {},
    onLive: event => told.push(event),
  });
  const request = { requestId: 'r1', mediaType: 'video', workflowName: 'LTX 2.5', resolution: { width: 768, height: 448 } },
    card = ui.mount(new Element(), request);
  card.progress('Génération · 5/8', 0.42, '/media/job-preview/j/3');
  const record = { id: 'run', conversationId: 'a', mediaType: 'video', workflowName: 'LTX 2.5', parameters: {}, outputs: [{ take: 14, thumbUrl: '/thumb' }] };
  card.image({ record, index: 0 });
  card.finish({ record });
  assert.deepEqual(
    told.map(({ type, text, fraction, preview, index }) => [type, text, fraction, preview, index].filter(value => value !== undefined)),
    [['start'], ['progress', 'Génération · 5/8', 0.42, '/media/job-preview/j/3'], ['image', 0], ['done']],
  );
  assert.ok(told.every(event => event.request === request), 'each with its request');
  assert.equal(told.at(-1).record, record);
  // Failed, stopped: said too.
  const failing = ui.mount(new Element(), request);
  failing.finish({ failed: true, error: 'La mémoire a manqué.' });
  ui.mount(new Element(), request).withdraw();
  assert.deepEqual(told.slice(4).map(event => [event.type, event.message].filter(Boolean)), [['start'], ['failed', 'La mémoire a manqué.'], ['start'], ['stopped']]);
  // Put back from the history (a conversation opened): nothing to follow.
  const before = told.length,
    restored = new Element();
  ui.restore(restored, 'a', 'old');
  assert.equal(told.length, before);
  // A miniature that breaks breaks nothing of the card.
  const sturdy = setupGenerationUI({ node: (...args) => new Element(...args), api: async () => ({}), openOutput() {}, onLive: () => {
    throw Error('miniature');
  } });
  assert.doesNotThrow(() => sturdy.mount(new Element(), request).progress('Génération · 1/8', 0.1));
});

test('a take in the making says how long since its go, at the right of its stage; made, how long it took, under it (0.6.93)', () => {
  const told = [];
  const ui = setupGenerationUI({
    node: (...args) => new Element(...args),
    api: async () => ({}),
    openOutput() {},
    onLive: event => told.push(event),
  });
  const container = new Element(),
    request = { requestId: 'r1', mediaType: 'video', workflowName: 'LTX 2.5', resolution: { width: 768, height: 448 } },
    card = ui.mount(container, request),
    [figure] = container.children,
    caption = figure.children[1],
    time = () => caption.children.find(child => child.cls === 'generation-elapsed');
  // Nothing counted by the server yet (a card that waits for « Confirmer »): no time.
  card.progress('Préparation…');
  assert.equal(time(), undefined);
  // Its count, from the go, as the server says it; the miniature hears it.
  card.progress('Génération · 5/8', 0.42, null, { ms: 72000, running: true });
  assert.deepEqual([time().tag, time().textContent], ['time', '1 min 12 s']);
  assert.deepEqual(told.filter(event => event.type === 'time').map(event => event.text), ['1 min 12 s']);
  // Made: the count leaves its stage, and how long it took is written under it, after « PRISE 14 ».
  const record = {
    id: 'run',
    conversationId: 'a',
    mediaType: 'video',
    workflowName: 'LTX 2.5',
    parameters: { width: 768, height: 448, frames: 121, fps: 24, generation_time: { total_ms: 73400, prepare_ms: 2400, engine_ms: 71000 } },
    outputs: [{ take: 14, thumbUrl: '/thumb', originalUrl: '/clip.mp4' }],
  };
  card.image({ record, index: 0 });
  assert.equal(time().textContent, '');
  const line = figure.children.find(child => child.cls === 'take-caption');
  assert.deepEqual(
    line.children.map(child => [child.cls, child.textContent]),
    [
      ['take-number', 'PRISE 14'],
      ['take-format', '16:9 · 768 × 448'],
      ['take-time', 'Générée en 1 min 13 s'],
    ],
  );
  // What the server says once the take is there changes nothing of it.
  card.progress('Rechargement du modèle et de la vision…', 0.98, null, { ms: 75000, running: false });
  assert.equal(time().textContent, '');
  card.finish({ record });
  // Put back from the history: under it too. A take of before, the engine's time alone: nothing there.
  assert.equal(takeLine(record, 0).time, 'Générée en 1 min 13 s');
  assert.equal(takeLine({ ...record, parameters: { width: 768, height: 448, generation_duration_ms: 70000 } }, 0).time, '');
  // A take that fails: no time left at its stage.
  const failing = ui.mount(new Element(), request);
  failing.progress('Génération · 2/8', 0.2, null, { ms: 30000, running: true });
  failing.failed('La mémoire a manqué.');
  assert.equal(failing.container.children[0].children[1].children.find(child => child.cls === 'generation-elapsed').textContent, '');
  ui.clear();
});

test('the cards of a conversation set aside stay while another is shown; they go with it (0.6.81)', () => {
  const ui = setupGenerationUI({ node: (...args) => new Element(...args), api: async () => ({}), openOutput() {} });
  const shown = new Element(),
    setAside = new Element();
  const left = ui.mount(setAside, { requestId: 'r1', mediaType: 'video' }),
    other = ui.mount(shown, { requestId: 'r2' });
  const disposed = card => {
    // A card disposed of hears no more of its take.
    card.progress('Génération · 8/8', 1);
    return !card.container.children[0].children[1].children[0].classList.contains('is-determinate');
  };
  // Another conversation opened: the cards on the page go, those set aside stay.
  ui.clear({ contains: element => element === setAside });
  assert.equal(disposed(other), true);
  assert.equal(disposed(left), false);
  // The conversation set aside leaves the page: its cards with it.
  const later = new Element(),
    again = ui.mount(later, { requestId: 'r3' });
  ui.drop({ contains: element => element === later });
  assert.equal(disposed(again), true);
});

test('while another creation runs, « Relancer » and « Modifier la proposition » are greyed, and say why (0.6.81)', () => {
  const container = new Element();
  const ui = setupGenerationUI({
    node: (...args) => new Element(...args),
    api: async () => ({}),
    openOutput() {},
    onAgain() {},
  });
  ui.mount(container, { requestId: 'r1', mediaType: 'video', resolution: { width: 768, height: 448 } }).finish({ failed: true, error: 'Échec.' });
  const veil = container.children[0].children[0].children.at(-1),
    [relaunch, edit] = veil.children[2].children;
  ui.busy('Génération en cours dans « Renard » : attendez sa fin.');
  assert.deepEqual([relaunch.disabled, edit.disabled], [true, true]);
  assert.equal(relaunch.title, 'Génération en cours dans « Renard » : attendez sa fin.');
  // One that fails meanwhile is greyed at once.
  const next = new Element();
  ui.mount(next, { requestId: 'r2', mediaType: 'video', resolution: { width: 768, height: 448 } }).finish({ failed: true, error: 'Échec.' });
  assert.equal(next.children[0].children[0].children.at(-1).children[2].children[0].disabled, true);
  // Over: as they were, their own words back.
  ui.busy('');
  assert.deepEqual([relaunch.disabled, edit.disabled], [false, false]);
  assert.equal(relaunch.title, 'Relancer avec les mêmes réglages');
  assert.equal(edit.title, 'Rouvrir la proposition pour la modifier');
});

// (0.6.747, relecture 2, R2-10) A CLOUD take billed more than agreed: its card in the conversation says it, as the
// window of the take and the Archives do (« 0,37 $ (accordé 0,30 $) »), never in silence.
test('(0.6.747) a CLOUD take billed more than agreed says it on its card', () => {
  const cloud = { where: 'CLOUD', accountName: 'OpenRouter', price: 0.3, cost: 0.37, over: true },
    record = {
      id: 'run-cloud',
      conversationId: 'c',
      mediaType: 'image',
      workflowName: 'Seedream 5.5',
      parameters: { width: 1024, height: 1024, generation_duration_ms: 72000, cloud },
      outputs: [{ take: 7, width: 1024, height: 1024, thumbUrl: 'data:image/png;base64,AA' }],
    };
  // Under a take of the Chat: after how long it took.
  const line = takeLine(record, 0);
  assert.match(line.time, /0,37 \$ \(accordé 0,30 \$\)$/);
  assert.match(line.timeTitle, /facturée plus que le prix accordé/);
  // Billed as agreed: nothing more.
  const paid = { ...cloud, cost: 0.3, over: false },
    agreed = takeLine({ ...record, parameters: { ...record.parameters, cloud: paid } }, 0);
  assert.ok(!/accordé/.test(agreed.time) && agreed.timeTitle === undefined);
  // On its card (a receipt): beside what it is, its bubble saying why.
  const ui = setupGenerationUI({
    api: async () => {
      throw Error('No request expected');
    },
    node: (...args) => new Element(...args),
    openOutput: () => {},
    onOpen: () => {},
  });
  const container = new Element(),
    card = ui.mount(container, { requestId: 'q', workflowName: 'Seedream 5.5' }, { compact: true }),
    [figure] = container.children,
    meta = figure.children.find(child => child.cls === 'card-text').children[1];
  card.image({ record, index: 0 });
  card.finish({ record });
  assert.equal(meta.textContent, 'Image · Seedream 5.5 · 0,37 $ (accordé 0,30 $)');
  assert.match(meta.title, /facturée plus que le prix accordé/);
});
