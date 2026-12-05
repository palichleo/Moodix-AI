// (0.6.602, l'atelier, étape 2) The dictation of the atelier (public/dictation.mjs, `atelier`): the button beside the
// pill of the conversation, which writes in no box. It listens while the user goes from take to take; the page tells
// it each take looked at, and what was said of the one before is written at once. On a page made here, as
// tests/dictation-page.mjs makes one: the microphone and Web Audio of a browser, and a server whose words wait until
// each test gives them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BLOCKED, NO_MIC, UNAVAILABLE, WORKLET, setupDictation } from '../public/dictation.mjs';

const ELSEWHERE = 'Une dictée est déjà en cours.';
const SILENCE = new Array(24).fill(0);

// ------------------------------------------------------------------ a page made here
/** An element as the dictation makes its buttons: its classes, its attributes, its children. */
class Element {
  constructor(tag) {
    Object.assign(this, { localName: tag, className: '', title: '', textContent: '' });
    Object.assign(this, { attributes: {}, dataset: {}, style: {}, children: [] });
  }
  get classList() {
    const names = () => this.className.split(/\s+/).filter(Boolean),
      set = list => (this.className = [...new Set(list)].join(' '));
    return {
      contains: name => names().includes(name),
      add: (...added) => set([...names(), ...added]),
      remove: (...gone) => set(names().filter(name => !gone.includes(name))),
      toggle: (name, on = !names().includes(name)) => {
        set(on ? [...names(), name] : names().filter(other => other !== name));
        return on;
      },
    };
  }
  append(...nodes) {
    this.children.push(...nodes);
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return this.attributes[name] ?? null;
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
}

/**
 * A browser: its microphones (`devices`), one that refuses (`refuse`: the name of its error), Firefox, which does not
 * bring the microphone to a context at 16 kHz (`brings16k`). `hold()`: the microphone opens once what it returns is
 * called. The boxes of the page are in `document.fields`, by their selector.
 */
function fakePage({
  devices = [{ kind: 'audioinput', deviceId: 'micro-1', label: '' }],
  refuse = '',
  brings16k = true,
} = {}) {
  const document = { activeElement: null, body: { dataset: {} }, fields: {}, execCommand: () => false },
    contexts = [],
    nodes = [],
    renders = [],
    tracks = [],
    keys = [];
  document.createElement = tag => new Element(tag);
  document.querySelector = selector => document.fields[selector] ?? null;
  let held = null;
  class AudioContext {
    constructor(options = {}) {
      Object.assign(this, { sampleRate: options.sampleRate ?? 48000, state: 'running', destination: {} });
      this.audioWorklet = { addModule: async url => (this.module = url) };
      contexts.push(this);
    }
    createMediaStreamSource() {
      if (!brings16k && this.sampleRate === 16000) {
        const error = new Error('different sample-rate is currently not supported');
        throw Object.assign(error, { name: 'NotSupportedError' });
      }
      return { connect: node => node };
    }
    createGain() {
      return { gain: { value: 1 }, connect: node => node };
    }
    async resume() {
      this.state = 'running';
    }
    async close() {
      this.state = 'closed';
    }
  }
  class AudioWorkletNode {
    constructor(context, name) {
      Object.assign(this, { context, name });
      // « flush »: the worklet says at once that all of it went.
      const done = () => this.port.onmessage?.({ data: { done: true } });
      this.port = { onmessage: null, postMessage: message => message === 'flush' && queueMicrotask(done) };
      nodes.push(this);
    }
    connect(node) {
      return node;
    }
    disconnect() {}
  }
  class OfflineAudioContext {
    constructor(channels, length, rate) {
      Object.assign(this, { channels, length, rate, destination: {} });
      renders.push(this);
    }
    createBuffer(channels, length, rate) {
      return { channels, length, rate, copyToChannel: () => {} };
    }
    createBufferSource() {
      return { connect() {}, start() {} };
    }
    async startRendering() {
      return { getChannelData: () => new Float32Array(this.length).fill(0.25) };
    }
  }
  const page = {
    document,
    isSecureContext: true,
    AudioContext,
    AudioWorkletNode,
    OfflineAudioContext,
    navigator: {
      mediaDevices: {
        async getUserMedia(constraints) {
          await held;
          if (refuse) throw Object.assign(new Error(refuse), { name: refuse });
          // `end()`: the microphone stops by itself (unplugged), as the browser says it.
          const track = {
            stopped: false,
            ended: [],
            stop: () => (track.stopped = true),
            addEventListener: (type, run) => type === 'ended' && track.ended.push(run),
            end: () => track.ended.forEach(run => run()),
          };
          tracks.push(track);
          return { constraints, getTracks: () => [track], getAudioTracks: () => [track] };
        },
        enumerateDevices: async () => devices,
        addEventListener() {},
      },
    },
    localStorage: { getItem: () => null },
    setTimeout: (run, ms) => setTimeout(run, ms).unref(),
    setInterval: (run, ms) => setInterval(run, ms).unref(),
    clearInterval: timer => clearInterval(timer),
    addEventListener: (type, listener) => type === 'keydown' && keys.push(listener),
  };
  const hold = () => {
    let release;
    held = new Promise(resolve => (release = resolve));
    return () => {
      held = null;
      release();
    };
  };
  return { page, document, contexts, nodes, renders, tracks, keys, hold };
}

/**
 * The server: what it says of the dictation (`status`), and each sound asked to be written (`asked`), its length read
 * from the WAV posted, waiting until the test gives its words (`answer`) or fails it (`fail`); `aborted` once the page
 * let it go.
 */
function serverOf(status = { installed: true, maxSeconds: 120 }) {
  const asked = [],
    routes = [];
  async function api(route, body, options = {}) {
    routes.push(route);
    if (route === 'dictation') return { json: async () => status };
    if (route !== 'dictation/transcribe') return { json: async () => ({}) };
    return new Promise((resolve, reject) => {
      const call = {
        // A WAV of the page (wavOf): 16 bits, mono, 16 kHz, after its 44 bytes of header.
        seconds: Math.round(((body.size - 44) / 32000) * 100) / 100,
        options,
        aborted: false,
        answer: text => resolve({ json: async () => ({ text }) }),
        fail: message => reject(new Error(message)),
      };
      const abort = () => {
        call.aborted = true;
        reject(new DOMException('This operation was aborted', 'AbortError'));
      };
      if (options.signal?.aborted) abort();
      else options.signal?.addEventListener('abort', abort, { once: true });
      asked.push(call);
    });
  }
  return { api, asked, routes };
}

/** The dictation on that page; `seen`: the state of the atelier's at each call of its watchers. */
function atelierOn({ status, ...browser } = {}) {
  const fake = fakePage(browser),
    server = serverOf(status),
    notices = [],
    seen = [];
  const dictation = setupDictation({
    api: server.api,
    icon: () => new Element('svg'),
    notice: message => notices.push(message),
    page: fake.page,
  });
  dictation.watch(() => seen.push(dictation.atelier.state()));
  return { ...fake, ...server, dictation, atelier: dictation.atelier, notices, seen };
}
/** What the microphone hears for `seconds`, in pieces of 40 ms, as the worklet hands it. */
function hear(fake, seconds, level = 0.05) {
  const node = fake.nodes.at(-1),
    rate = node.context.sampleRate,
    piece = Math.round(rate * 0.04);
  for (let heard = 0; heard < seconds * rate; heard += piece)
    node.port.onmessage?.({ data: { samples: new Float32Array(piece).fill(level), level } });
}
const settled = async condition => {
  for (let tries = 0; tries < 200 && !condition(); tries++) await new Promise(resolve => setTimeout(resolve, 5));
};
const press = (fake, key, target, more = {}) => {
  let prevented = false;
  const none = { ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, repeat: false, isComposing: false },
    event = { key, target, ...none };
  for (const listener of fake.keys)
    listener({ ...event, ...more, preventDefault: () => (prevented = true), stopPropagation() {} });
  return prevented;
};
const TAKE_183 = { key: 'take:run-183:0', label: 'Prise 183', take: 183 },
  TAKE_184 = { key: 'take:run-184:0', label: 'Prise 184', take: 184 };

// ------------------------------------------------------------------ the tests
test('another take looked at: the piece said before is written at once; sent, only the last one is left', async () => {
  const fake = atelierOn();
  await fake.dictation.refresh();
  assert.deepEqual([fake.atelier.state(), fake.atelier.why()], ['idle', '']);
  assert.equal(await fake.atelier.start(TAKE_183), true);
  assert.equal(fake.atelier.state(), 'listening');
  assert.deepEqual(
    [fake.dictation.busy('atelier'), fake.dictation.busy(), fake.dictation.busy('chat')],
    [true, true, false],
  );
  // The microphone of a box's dictation: at 16 kHz, its worklet, the engine started while one speaks.
  assert.deepEqual(
    fake.contexts.map(context => [context.sampleRate, context.module]),
    [[16000, WORKLET]],
  );
  assert.equal(fake.routes.filter(route => route === 'dictation/warm').length, 1);
  assert.deepEqual(fake.atelier.levels(), SILENCE);
  hear(fake, 1.2);
  // Its wave: the last 24 levels heard, on the scale of the bars of a box's strip (−26 dB: 0,38).
  const levels = fake.atelier.levels();
  assert.equal(levels.length, 24);
  assert.ok(levels.every(level => level > 0.37 && level < 0.39), String(levels));
  // Another take: what was said of the first is asked at once, while it still listens.
  fake.atelier.context(TAKE_184);
  await settled(() => fake.asked.length === 1);
  assert.equal(fake.asked[0].seconds, 1.2);
  assert.equal(fake.asked[0].options.raw, true);
  assert.equal(fake.asked[0].options.headers['Content-Type'], 'audio/wav');
  assert.equal(fake.atelier.state(), 'listening');
  fake.asked[0].answer('Celle-là, j’aime bien.');
  hear(fake, 0.8);
  // Sent: only the last piece is asked then, and the words come back once it is written.
  const sending = fake.atelier.send();
  assert.equal(fake.atelier.state(), 'writing');
  await settled(() => fake.asked.length === 2);
  assert.equal(fake.asked[1].seconds, 0.8);
  let handed = 'not yet';
  void sending.then(result => (handed = result));
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(handed, 'not yet');
  fake.asked[1].answer(' Plus sombre. ');
  assert.deepEqual(await sending, {
    seconds: 2,
    parts: [
      { context: TAKE_183, text: 'Celle-là, j’aime bien.' },
      { context: TAKE_184, text: 'Plus sombre.' },
    ],
  });
  assert.equal(fake.asked.length, 2);
  assert.deepEqual([fake.atelier.state(), fake.dictation.busy()], ['idle', false]);
  assert.ok(fake.tracks.every(track => track.stopped) && fake.contexts[0].state === 'closed');
  assert.deepEqual(fake.notices, []);
  // Followed by the watchers from its first instant to its end (0.6.710: and when the server said what it is, idle).
  assert.deepEqual(
    fake.seen.filter((state, index) => state !== fake.seen[index - 1]),
    ['idle', 'starting', 'listening', 'writing', 'idle'],
  );

  // Sent while a piece before is still being written: it is waited for too, and the words come back in their order.
  await fake.atelier.start(TAKE_183);
  hear(fake, 1);
  fake.atelier.context(TAKE_184);
  await settled(() => fake.asked.length === 3);
  hear(fake, 1);
  const later = fake.atelier.send();
  await settled(() => fake.asked.length === 4);
  fake.asked[3].answer('Plus sombre.');
  await new Promise(resolve => setTimeout(resolve, 30));
  fake.asked[2].answer('Celle-là.');
  assert.deepEqual(await later, {
    seconds: 2,
    parts: [
      { context: TAKE_183, text: 'Celle-là.' },
      { context: TAKE_184, text: 'Plus sombre.' },
    ],
  });
});

test('a piece as long as the server takes is cut and goes on said of its take; nothing ends by itself', async () => {
  const fake = atelierOn({ status: { installed: true, maxSeconds: 1 } });
  await fake.dictation.refresh();
  await fake.atelier.start(TAKE_183);
  hear(fake, 2.5);
  await settled(() => fake.asked.length === 2);
  assert.deepEqual(
    fake.asked.map(call => call.seconds),
    [1, 1],
  );
  // A box's dictation would have ended at its first minute; this one listens until it is sent.
  assert.equal(fake.atelier.state(), 'listening');
  fake.asked[0].answer('Un vieux pêcheur');
  fake.asked[1].answer('répare son filet');
  const sending = fake.atelier.send();
  await settled(() => fake.asked.length === 3);
  assert.equal(fake.asked[2].seconds, 0.52);
  fake.asked[2].answer('au port.');
  assert.deepEqual(await sending, {
    seconds: 2.5,
    parts: [{ context: TAKE_183, text: 'Un vieux pêcheur répare son filet au port.' }],
  });
});

test('the words of one take said in a row are one part; a take left at once or in silence is let go', async () => {
  const fake = atelierOn();
  await fake.dictation.refresh();
  await fake.atelier.start(TAKE_183);
  // The 183 clicked by mistake, the 184 at once: what was heard of the 183 (0,12 s) is let go, its take with it.
  hear(fake, 0.1);
  fake.atelier.context(TAKE_184);
  hear(fake, 1);
  // Nothing looked at, and nothing said meanwhile (a microphone that hears nothing): let go.
  fake.atelier.context(null);
  hear(fake, 1, 0.0005);
  fake.atelier.context(TAKE_183);
  hear(fake, 1);
  fake.atelier.context(TAKE_184);
  hear(fake, 1);
  // The same take told again (its label changed): nothing cut.
  fake.atelier.context({ ...TAKE_184, label: 'Prise 184 (bis)' });
  fake.atelier.context(TAKE_183);
  hear(fake, 1);
  const sending = fake.atelier.send();
  await settled(() => fake.asked.length === 4);
  // Asked: the 184, the 183, the 184, the 183 at the end; never the 0,12 s, nor the silence.
  assert.deepEqual(
    fake.asked.map(call => call.seconds),
    [1, 1, 1, 1],
  );
  ['Plus sombre.', 'Un chat', '', 'roux.'].forEach((text, index) => fake.asked[index].answer(text));
  // No word of the second 184: the two pieces of the 183 around it are one.
  assert.deepEqual(await sending, {
    seconds: 5.1,
    parts: [
      { context: TAKE_184, text: 'Plus sombre.' },
      { context: TAKE_183, text: 'Un chat roux.' },
    ],
  });

  // A take looked at, then nothing before a word was said of it: what follows is said of that take.
  await fake.atelier.start(TAKE_183);
  hear(fake, 0.1);
  fake.atelier.context(null);
  hear(fake, 1);
  // Nothing told again: the same, nothing cut.
  fake.atelier.context(null);
  hear(fake, 1);
  const again = fake.atelier.send();
  await settled(() => fake.asked.length === 5);
  assert.equal(fake.asked[4].seconds, 2);
  fake.asked[4].answer('Plus de lumière.');
  assert.deepEqual(await again, { seconds: 2.1, parts: [{ context: TAKE_183, text: 'Plus de lumière.' }] });
  // Nothing looked at from end to end: the words, said of nothing.
  await fake.atelier.start(null);
  hear(fake, 1);
  const plain = fake.atelier.send();
  await settled(() => fake.asked.length === 6);
  fake.asked[5].answer('Une image de phare.');
  assert.deepEqual(await plain, { seconds: 1, parts: [{ context: null, text: 'Une image de phare.' }] });
});

test('its bin lets everything go: the microphone, the words being written; nothing is handed back', async () => {
  const fake = atelierOn();
  await fake.dictation.refresh();
  await fake.atelier.start(TAKE_183);
  hear(fake, 1);
  fake.atelier.context(null);
  await settled(() => fake.asked.length === 1);
  hear(fake, 1);
  const sending = fake.atelier.send();
  await settled(() => fake.asked.length === 2);
  assert.equal(fake.atelier.state(), 'writing');
  fake.atelier.cancel();
  assert.equal(await sending, null);
  assert.deepEqual(
    fake.asked.map(call => call.aborted),
    [true, true],
  );
  assert.deepEqual([fake.atelier.state(), fake.dictation.busy()], ['idle', false]);
  assert.ok(fake.tracks.every(track => track.stopped) && fake.contexts.every(context => context.state === 'closed'));
  // Their words coming all the same: nothing more.
  fake.asked[1].answer('trop tard');
  // While it listens, a piece being written: let go too; sent after it, nothing.
  await fake.atelier.start(TAKE_183);
  hear(fake, 1);
  fake.atelier.context(TAKE_184);
  await settled(() => fake.asked.length === 3);
  fake.atelier.cancel();
  assert.equal(fake.asked[2].aborted, true);
  assert.equal(await fake.atelier.send(), null);
  assert.deepEqual(fake.notices, [], 'what was let go is not said to have failed');
});

test('a microphone refused or absent, no model: said, and nothing listens', async () => {
  for (const [refuse, said] of [
    ['NotAllowedError', BLOCKED],
    ['NotFoundError', NO_MIC],
    ['NotReadableError', 'Le micro est pris par un autre programme. Fermez-le, puis réessayez.'],
  ]) {
    // No microphone in the list: it still asks the browser, whose list can be empty before it is allowed.
    const fake = atelierOn({ refuse, devices: refuse === 'NotFoundError' ? [] : undefined });
    await fake.dictation.refresh();
    assert.equal(await fake.atelier.start(TAKE_183), false);
    assert.deepEqual(fake.notices, [said]);
    assert.deepEqual([fake.atelier.state(), fake.dictation.busy()], ['idle', false]);
    assert.equal(fake.contexts[0].state, 'closed');
    assert.deepEqual(fake.atelier.levels(), SILENCE);
    assert.equal(await fake.atelier.send(), null);
  }
  // No model: said, and the microphone is not asked.
  const fake = atelierOn({ status: { installed: false } });
  await fake.dictation.refresh();
  assert.equal(fake.atelier.why(), UNAVAILABLE);
  assert.equal(await fake.atelier.start(null), false);
  assert.deepEqual(fake.notices, [UNAVAILABLE]);
  assert.deepEqual([fake.contexts.length, fake.tracks.length], [0, 0]);
});

test('one dictation at a time: the boxes’ microphones greyed while it runs; Échap, Ctrl+M not its own', async () => {
  const fake = atelierOn(),
    chatMic = fake.dictation.mic('chat'),
    prompt = { value: '', selectionStart: 0, selectionEnd: 0, disabled: false, readOnly: false, dataset: {} };
  fake.document.fields['#prompt'] = prompt;
  await fake.dictation.refresh();
  await settled(() => chatMic.title === 'Dicter (Ctrl+M)');
  assert.equal(chatMic.getAttribute('aria-disabled'), null);
  // While its microphone opens: the microphone of the chat greyed, with why.
  const release = fake.hold();
  const starting = fake.atelier.start(null);
  assert.equal(fake.atelier.state(), 'starting');
  assert.equal(chatMic.getAttribute('aria-disabled'), 'true');
  assert.equal(chatMic.title, ELSEWHERE);
  // Échap while it opens: not its own (a box's dictation is let go there).
  assert.equal(press(fake, 'Escape', fake.document.body), false);
  assert.equal(fake.atelier.state(), 'starting');
  // Clicked again while it opens: the same answer, one microphone.
  const twice = fake.atelier.start(null);
  release();
  assert.deepEqual(await Promise.all([starting, twice]), [true, true]);
  assert.equal(fake.tracks.length, 1);
  // While it listens: the same; a click there says it, and opens nothing.
  assert.deepEqual([chatMic.getAttribute('aria-disabled'), chatMic.title], ['true', ELSEWHERE]);
  await fake.dictation.toggle('chat');
  assert.deepEqual(fake.notices, [ELSEWHERE]);
  assert.equal(fake.tracks.length, 1);
  // Échap is for what one looks at meanwhile (a menu, a take shown): not taken. Ctrl+M in a box: said, as a click.
  assert.equal(press(fake, 'Escape', fake.document.body), false);
  assert.equal(press(fake, 'm', prompt, { ctrlKey: true }), true);
  assert.deepEqual(fake.notices, [ELSEWHERE, ELSEWHERE]);
  // Nor are the ends of a box's dictation its own (Échap, a second click there).
  hear(fake, 1);
  fake.dictation.cancel();
  await fake.dictation.finish();
  assert.equal(fake.atelier.state(), 'listening');
  assert.equal(fake.asked.length, 0);
  // Sent: nothing written in the box, its microphone lit again.
  const sending = fake.atelier.send();
  await settled(() => fake.asked.length === 1);
  fake.asked[0].answer('Un chat.');
  assert.deepEqual(await sending, { seconds: 1, parts: [{ context: null, text: 'Un chat.' }] });
  assert.equal(prompt.value, '');
  assert.deepEqual([chatMic.getAttribute('aria-disabled'), chatMic.title], [null, 'Dicter (Ctrl+M)']);
  // The dictation of a box under way: the atelier's does not start, and says why.
  const opened = fake.hold();
  const boxing = fake.dictation.toggle('chat');
  assert.equal(fake.dictation.busy('chat'), true);
  assert.equal(fake.atelier.why(), ELSEWHERE);
  assert.equal(await fake.atelier.start(TAKE_183), false);
  assert.equal(fake.notices.at(-1), ELSEWHERE);
  assert.equal(fake.atelier.state(), 'idle');
  // Nor is that one let go by the atelier's bin.
  fake.atelier.cancel();
  assert.equal(fake.dictation.busy('chat'), true);
  fake.dictation.cancel();
  opened();
  await boxing;
  assert.equal(fake.dictation.busy(), false);
  assert.ok(fake.tracks.every(track => track.stopped));
});

test('a piece not written is said, the others still count; none written: said, nothing handed back', async () => {
  const fake = atelierOn();
  await fake.dictation.refresh();
  const engine = 'Le moteur de la dictée ne répond pas.';
  await fake.atelier.start(TAKE_183);
  hear(fake, 1);
  fake.atelier.context(TAKE_184);
  await settled(() => fake.asked.length === 1);
  fake.asked[0].fail(engine);
  // Said at once, while it still listens.
  await settled(() => fake.notices.length === 1);
  assert.deepEqual([fake.notices, fake.atelier.state()], [[engine], 'listening']);
  hear(fake, 1);
  fake.atelier.context(TAKE_183);
  await settled(() => fake.asked.length === 2);
  fake.asked[1].fail(engine);
  hear(fake, 1);
  const sending = fake.atelier.send();
  await settled(() => fake.asked.length === 3);
  fake.asked[2].answer('Plus sombre.');
  assert.deepEqual(await sending, { seconds: 3, parts: [{ context: TAKE_183, text: 'Plus sombre.' }] });
  // The same reason, once.
  assert.deepEqual(fake.notices, [engine]);
  // None written: each reason said, then that nothing comes back.
  fake.notices.length = 0;
  await fake.atelier.start(null);
  hear(fake, 1);
  fake.atelier.context(TAKE_183);
  await settled(() => fake.asked.length === 4);
  hear(fake, 1);
  const lost = fake.atelier.send();
  await settled(() => fake.asked.length === 5);
  fake.asked[3].fail(UNAVAILABLE);
  fake.asked[4].fail('Le moteur de la dictée n’a pas pu écrire ce son (500).');
  assert.equal(await lost, null);
  assert.deepEqual(fake.notices, [
    UNAVAILABLE,
    'Le moteur de la dictée n’a pas pu écrire ce son (500).',
    'La dictée n’a rien pu transcrire.',
  ]);
});

test('nothing said, a microphone cut, no word: nothing back; unplugged, what was said waits', async () => {
  const fake = atelierOn();
  await fake.dictation.refresh();
  // A click and its second click: nothing, and nothing said.
  await fake.atelier.start(TAKE_183);
  assert.equal(await fake.atelier.send(), null);
  assert.deepEqual(fake.notices, []);
  // Clicked again while its microphone opens: let go, never « Transcription… ».
  fake.seen.length = 0;
  const release = fake.hold();
  const starting = fake.atelier.start(TAKE_183);
  assert.equal(await fake.atelier.send(), null);
  assert.equal(fake.atelier.state(), 'idle');
  release();
  assert.equal(await starting, false);
  assert.ok(fake.tracks.every(track => track.stopped));
  assert.deepEqual(fake.seen, ['starting', 'idle']);
  // Nothing heard all along: nothing asked, and it says where to look.
  await fake.atelier.start(TAKE_183);
  hear(fake, 1, 0.0005);
  assert.equal(await fake.atelier.send(), null);
  assert.equal(fake.asked.length, 0);
  assert.match(fake.notices.at(-1), /^Le micro n’a rien entendu/);
  // No word recognised.
  await fake.atelier.start(TAKE_183);
  hear(fake, 1);
  const sending = fake.atelier.send();
  await settled(() => fake.asked.length === 1);
  fake.asked[0].answer('  ');
  assert.equal(await sending, null);
  assert.equal(fake.notices.at(-1), 'La dictée n’a reconnu aucun mot.');
  // Its microphone unplugged while it listens: what was said is asked at once, and waits for the sending.
  fake.notices.length = 0;
  await fake.atelier.start(TAKE_183);
  hear(fake, 1);
  fake.tracks.at(-1).end();
  assert.deepEqual(fake.notices, ['Le micro s’est arrêté : envoyez la dictée pour garder ce qui a été dit.']);
  await settled(() => fake.asked.length === 2);
  assert.equal(fake.atelier.state(), 'listening');
  assert.ok(fake.tracks.at(-1).stopped);
  assert.deepEqual(fake.atelier.levels(), SILENCE);
  fake.asked[1].answer('Un chat roux.');
  assert.deepEqual(await fake.atelier.send(), { seconds: 1, parts: [{ context: TAKE_183, text: 'Un chat roux.' }] });
});

test('a browser that does not bring the microphone to 16 kHz: each piece brought there, then written', async () => {
  const fake = atelierOn({ brings16k: false });
  await fake.dictation.refresh();
  assert.equal(await fake.atelier.start(null), true);
  assert.deepEqual(
    fake.contexts.map(context => [context.sampleRate, context.state]),
    [
      [16000, 'closed'],
      [48000, 'running'],
    ],
  );
  hear(fake, 1);
  fake.atelier.context(TAKE_183);
  await settled(() => fake.asked.length === 1);
  assert.deepEqual(
    fake.renders.map(render => [render.length, render.rate]),
    [[16000, 16000]],
  );
  assert.equal(fake.asked[0].seconds, 1);
  fake.asked[0].answer('Un phare dans la nuit.');
  assert.deepEqual(await fake.atelier.send(), {
    seconds: 1,
    parts: [{ context: null, text: 'Un phare dans la nuit.' }],
  });
});

test('(0.6.710) the dictation of the conversation is told when the server says the dictation is not here: greyed, why', async () => {
  const { dictation, atelier, seen } = atelierOn({ status: { installed: false } });
  assert.equal(atelier.why(), '');
  await dictation.refresh();
  assert.deepEqual([seen.length > 0, atelier.why()], [true, UNAVAILABLE]);
});
