// (0.6.547) Relecture du mode vocal (1/12): the mode on a page made here (a few elements, a clock moved by hand, Web
// Audio and a microphone that do nothing, the dictation and the voice simulated), after the bench of the review.
// Each test is one of its faults turned round: it fails without its correction.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import {
  MUTED_PLACEHOLDER,
  OTHER_TAB,
  PLACEHOLDER,
  SPEAKING_PLACEHOLDER,
  setupVoiceMode,
} from '../public/voice-mode.mjs';
import { setupVoiceOut, wavHeader } from '../public/voice-out.mjs';

function el(tag = 'div') {
  const classes = new Set(),
    attrs = {};
  const e = {
    tag,
    children: [],
    parentNode: null,
    dataset: {},
    style: {},
    title: '',
    textContent: '',
    placeholder: '',
    value: '',
    visible: true,
    get className() {
      return [...classes].join(' ');
    },
    set className(v) {
      classes.clear();
      for (const c of String(v).split(/\s+/).filter(Boolean)) classes.add(c);
    },
    classList: {
      toggle: (c, on) => ((on ?? !classes.has(c)) ? classes.add(c) : classes.delete(c)),
      add: c => classes.add(c),
      remove: c => classes.delete(c),
      contains: c => classes.has(c),
    },
    setAttribute: (k, v) => (attrs[k] = String(v)),
    getAttribute: k => attrs[k] ?? null,
    removeAttribute: k => delete attrs[k],
    attrs,
    append: (...kids) => {
      for (const k of kids) {
        if (k.parentNode?.children) k.parentNode.children = k.parentNode.children.filter(x => x !== k);
        k.parentNode = e;
        e.children.push(k);
      }
    },
    replaceChildren: (...kids) => {
      e.children = [];
      e.append(...kids);
    },
    remove: () => {
      if (e.parentNode) e.parentNode.children = e.parentNode.children.filter(x => x !== e);
      e.parentNode = null;
    },
    after: () => {},
    // (0.6.556) Where the pill of the mode goes out of the Chat: before « Moodix AI », at the head of a row.
    prepend: kid => {
      e.append(kid);
      e.children = [kid, ...e.children.filter(x => x !== kid)];
    },
    insertBefore: (kid, ref) => {
      e.append(kid);
      const rest = e.children.filter(x => x !== kid),
        at = ref ? rest.indexOf(ref) : -1;
      e.children = at < 0 ? [...rest, kid] : [...rest.slice(0, at), kid, ...rest.slice(at)];
    },
    before: kid => e.parentNode?.insertBefore(kid, e),
    closest: () => null,
    querySelector: () => null,
    getClientRects: () => (e.visible && e.isConnected ? [{}] : []),
    isConnected: true,
    get nextElementSibling() {
      const list = e.parentNode?.children ?? [];
      return list[list.indexOf(e) + 1] ?? null;
    },
    get nextSibling() {
      return e.nextElementSibling;
    },
    previousElementSibling: null,
  };
  return e;
}
function clock() {
  let now = 0,
    id = 0;
  const timers = new Map();
  const set = (fn, ms, every) => {
    const t = ++id;
    timers.set(t, { fn, at: now + Math.max(0, ms || 0), every: every ? Math.max(1, ms) : 0 });
    return t;
  };
  return {
    now: () => now,
    setTimeout: (fn, ms) => set(fn, ms, false),
    setInterval: (fn, ms) => set(fn, ms, true),
    clearTimeout: t => timers.delete(t),
    clearInterval: t => timers.delete(t),
    async advance(ms, step = 10) {
      const end = now + ms;
      while (now < end) {
        now = Math.min(end, now + step);
        for (const [t, timer] of [...timers]) {
          if (!timers.has(t) || timer.at > now) continue;
          if (timer.every) timer.at += timer.every;
          else timers.delete(t);
          timer.fn();
        }
        await flush();
      }
    },
  };
}
const flush = async (n = 6) => {
  for (let i = 0; i < n; i++) await new Promise(resolve => setImmediate(resolve));
};
/** A node of Web Audio: every method does nothing, connect gives its target back. */
function node() {
  return new Proxy(
    {},
    {
      get(t, p) {
        if (p in t) return t[p];
        if (p === 'then') return undefined;
        if (p === 'connect') return x => x;
        if (['gain', 'delayTime', 'frequency', 'Q', 'threshold', 'knee', 'ratio', 'attack', 'release'].includes(p))
          return (t[p] = { value: 0 });
        return (t[p] = () => {});
      },
      set(t, p, v) {
        t[p] = v;
        return true;
      },
    },
  );
}
/** Tabs of one browser: what one says on the channel, the others hear. */
function channels() {
  const open = new Set();
  return class {
    constructor() {
      this.onmessage = null;
      open.add(this);
    }
    postMessage(data) {
      for (const other of open) if (other !== this) queueMicrotask(() => other.onmessage?.({ data }));
    }
    close() {
      open.delete(this);
    }
  };
}

function makePage({ engine = 'silent', transcripts = [], speakApi = null, system = false, broadcast = null } = {}) {
  const c = clock(),
    calls = [],
    sounds = [],
    listeners = {};
  let dialogOpen = false;
  // (0.6.556) The places of the other pages, by their selectors (`places`): the Studio, the Bobine, the Archives.
  const places = {};
  const document = {
    body: el('body'),
    createElement: tag => el(tag),
    querySelectorAll: selector => (Array.isArray(places[selector]) ? places[selector] : []),
    querySelector: selector =>
      selector === 'dialog[open]' ? (dialogOpen ? el('dialog') : null) : (places[selector] ?? null),
    getElementById: id => places['#' + id] ?? null,
  };
  class FakeContext {
    constructor() {
      this.sampleRate = 16000;
      this.state = 'running';
      this.currentTime = 0;
      this.destination = node();
      this.audioWorklet = { addModule: async () => {} };
      return new Proxy(this, {
        get(t, p) {
          if (p in t) return t[p];
          if (p === 'createBuffer')
            return (ch, length, rate) => ({ getChannelData: () => new Float32Array(length), duration: length / rate });
          if (typeof p === 'string' && p.startsWith('create')) return () => node();
          return undefined;
        },
      });
    }
    async close() {
      this.state = 'closed';
    }
    async resume() {
      this.state = 'running';
    }
  }
  class FakeWorklet {
    constructor() {
      this.port = { onmessage: null };
      sounds.push(this);
    }
    connect(x) {
      return x;
    }
    disconnect() {}
  }
  const spoken = [];
  const page = {
    document,
    performance: { now: c.now },
    setTimeout: c.setTimeout,
    clearTimeout: c.clearTimeout,
    setInterval: c.setInterval,
    clearInterval: c.clearInterval,
    isSecureContext: true,
    AudioContext: FakeContext,
    AudioWorkletNode: FakeWorklet,
    OfflineAudioContext: class {},
    localStorage: { getItem: () => '' },
    moodixVoiceTune: { engine, silentMs: 5 },
    navigator: {
      mediaDevices: {
        getUserMedia: async () => {
          const track = { enabled: true, stop() {}, addEventListener() {} };
          return { getTracks: () => [track], getAudioTracks: () => [track] };
        },
      },
    },
    addEventListener: (type, fn) => (listeners[type] ??= []).push(fn),
    ...(broadcast ? { BroadcastChannel: broadcast } : {}),
    // The voice of the system: each phrase « said » in 50 ms.
    ...(system
      ? {
          SpeechSynthesisUtterance: class {
            constructor(text) {
              this.text = text;
            }
          },
          speechSynthesis: {
            getVoices: () => [],
            cancel() {},
            speak(utterance) {
              spoken.push(utterance.text);
              c.setTimeout(() => utterance.onstart?.(), 1);
              c.setTimeout(() => utterance.onend?.(), 50);
            },
          },
        }
      : {}),
  };
  let heardCount = 0;
  const api = async (route, body, options = {}) => {
    calls.push({ route, body, at: c.now() });
    if (route === 'voice') return { json: async () => ({ installed: engine === 'pocket' }) };
    if (route.startsWith('dictation/transcribe')) {
      const text = transcripts[heardCount++] ?? '';
      return { json: async () => ({ text }) };
    }
    if (route === 'voice/speak' && speakApi) return speakApi(body, options, c);
    return { json: async () => ({}) };
  };
  const field = el('textarea'),
    host = el('div'),
    form = el('form'),
    button = el('button');
  form.querySelector = selector => (selector === '.composer-options' ? host : null);
  field.closest = selector => (selector === '#chat-form' ? form : null);
  button.closest = () => form;
  const state = { phase: '', sent: [], written: [], stopped: 0, interrupted: 0, accept: true, view: 'chat' };
  const hooks = {
    field: () => field,
    phase: () => state.phase,
    view: () => state.view,
    // As app.js: the box emptied when it holds the phrase before, the phrase at its end, sent if « Envoyer » may.
    send: (text, before) => {
      if (before && field.value.trim() === before.trim()) field.value = '';
      field.value = field.value ? `${field.value} ${text}` : text;
      if (!state.accept) return false;
      state.sent.push(field.value);
      field.value = '';
      return true;
    },
    write: text => {
      state.written.push(text);
      field.value = field.value ? `${field.value} ${text}` : text;
    },
    interrupt: () => state.interrupted++,
    stopWork: () => {
      state.stopped++;
      return true;
    },
    warmChat: () => (state.warmed = (state.warmed ?? 0) + 1),
    go: page => state.go?.(page) ?? false,
    waits: () => Boolean(state.waits),
  };
  const notices = [];
  const dictation = { busy: () => false, status: () => ({ installed: true }), refresh: async () => {}, watch() {} };
  const voice = setupVoiceMode({
    api,
    notice: text => text && notices.push(text),
    icon: name => Object.assign(el('svg'), { icon: name }),
    page,
    dictation,
    hooks,
    button,
  });
  async function hear(level, ms) {
    for (let at = 0; at < ms; at += 40) {
      sounds.at(-1)?.port.onmessage?.({ data: { samples: new Float32Array(640).fill(level), level } });
      await c.advance(40, 40);
    }
  }
  /** A phrase said: `ms` of voice, then 800 ms of silence. */
  async function say(ms = 1200) {
    await hear(0.2, ms);
    await hear(0.001, 800);
  }
  const strip = () => host.children.at(-1);
  const status = () => strip()?.children.find(child => child.className === 'sr-only')?.textContent;
  const said = () => page.__voiceSaid ?? [];
  const transcribed = () => calls.filter(call => call.route.startsWith('dictation/transcribe')).length;
  return {
    page, c, calls, voice, state, field, host, button, notices, hear, say, listeners, strip, status, said, spoken,
    transcribed, setDialog: open => (dialogOpen = open), places,
  };
}
async function started(options) {
  const t = makePage(options);
  t.button.onclick({ preventDefault() {} });
  await flush(20);
  await t.c.advance(1000);
  await t.hear(0.001, 1000);
  return t;
}

test('D1 · after « stop » during a creation, the phrase noted does not leave by itself', async () => {
  const t = await started({ transcripts: ['Ajoute un chapeau au chat.', 'Stop.'] });
  t.state.phase = 'making';
  await t.say(1500);
  await t.c.advance(1500);
  assert.deepEqual(t.state.written, ['Ajoute un chapeau au chat.']);
  assert.ok(t.said().includes('Noté.'));
  await t.c.advance(1500);
  await t.say(200);
  await t.c.advance(300);
  assert.equal(t.state.stopped, 1);
  t.state.phase = '';
  await t.c.advance(4000);
  assert.deepEqual(t.state.sent, []);
  assert.equal(t.field.value, 'Ajoute un chapeau au chat.', 'it stays in the box, the user’s');
});

test('D2 · the box says what is true (microphone cut, Moodix speaking); « stop » for nothing: no square', async () => {
  const t = await started({ transcripts: ['Stop.'] });
  assert.equal(t.field.placeholder, PLACEHOLDER);
  const mute = t.strip().children.find(child => child.className === 'live-mute');
  mute.onclick({ preventDefault() {} });
  await t.c.advance(600);
  assert.equal(t.field.placeholder, MUTED_PLACEHOLDER);
  mute.onclick({ preventDefault() {} });
  await t.c.advance(300);
  assert.equal(t.field.placeholder, PLACEHOLDER);
  // « stop » while nothing is under way: no « arrêtée ».
  await t.say(200);
  await t.c.advance(200);
  assert.notEqual(t.status(), 'Conversation vocale : arrêtée');
  // Moodix speaks: the box says so.
  const turn = t.voice.turn();
  turn.next();
  turn.feed('VOIX : Une réponse assez longue pour durer un moment.\n\nTexte.');
  await t.c.advance(30);
  assert.equal(t.field.placeholder, SPEAKING_PLACEHOLDER);
  turn.close();
});

test('D3 · refused by the page, a phrase stays and the next one does not erase it; never « envoyée »', async () => {
  const t = await started({ transcripts: ['Une vidéo d’un chat qui saute.', 'Et en noir et blanc.'] });
  t.state.accept = false;
  await t.say(1500);
  await t.c.advance(1500);
  assert.equal(t.field.value, 'Une vidéo d’un chat qui saute.');
  assert.equal(t.status(), 'Conversation vocale : écoute');
  await t.c.advance(3000);
  await t.say(1500);
  await t.c.advance(1500);
  assert.equal(t.field.value, 'Une vidéo d’un chat qui saute. Et en noir et blanc.');
  // « Envoyer » free again: what is in the box leaves.
  t.state.accept = true;
  await t.c.advance(2500);
  assert.deepEqual(t.state.sent, ['Une vidéo d’un chat qui saute. Et en noir et blanc.']);
});

test('D4 · while Pocket starts (no sound yet), what the user says is no echo: written, and sent after', async () => {
  const cold = (body, options, c) =>
    new Promise(resolve => c.setTimeout(() => resolve({ body: { getReader: () => ended } }), 8000));
  const ended = { read: async () => ({ done: true }), cancel: async () => {} };
  const transcripts = ['Fais-moi une image d’un chat qui saute.'],
    t = await started({ engine: 'pocket', transcripts, speakApi: cold });
  // (0.6.560) Nothing is said as the mode starts: a phrase of its own, as a reply would be.
  assert.equal(t.voice.voice.speaking(), false);
  void t.voice.voice.say('Je prépare l’image.');
  assert.equal(t.voice.voice.speaking(), true);
  assert.equal(t.voice.voice.sounding(), false, 'nothing heard yet');
  await t.say(2000);
  await t.c.advance(1500);
  assert.equal(t.transcribed(), 1, 'written');
  await t.c.advance(9000);
  assert.deepEqual(t.state.sent, ['Fais-moi une image d’un chat qui saute.']);
});

test('D5 · Échap taken by what is open first (a menu, a bubble) leaves the mode on; a free one leaves it', async () => {
  const t = await started();
  const press = (taken = false) => {
    const event = { key: 'Escape', isComposing: false, defaultPrevented: taken, preventDefault() {} };
    for (const listener of t.listeners.keydown) listener(event);
  };
  press(true);
  assert.equal(t.voice.on(), true);
  press();
  assert.equal(t.voice.on(), false);
});

test('D7 · Pocket removed while the mode is on: the voice of the system says it again, the mode goes on', async () => {
  const NOT_INSTALLED = 'La voix de Moodix n’est pas installée : la conversation vocale parle avec la voix du système.';
  let refuse = false;
  const t = await started({
    engine: 'pocket',
    system: true,
    speakApi: async () => {
      if (refuse) throw Object.assign(new Error(NOT_INSTALLED), { status: 409 });
      return { body: { getReader: () => ({ read: async () => ({ done: true }), cancel: async () => {} }) } };
    },
  });
  refuse = true;
  const turn = t.voice.turn();
  turn.next();
  turn.feed('VOIX : Je peux créer des images.\n\nTexte.');
  turn.ended(null);
  await t.c.advance(500);
  assert.equal(t.voice.on(), true);
  assert.deepEqual(t.spoken, ['Je peux créer des images.']);
  assert.equal(t.notices.at(-1), NOT_INSTALLED);
});

/** (0.6.556) The Studio of the page made here: its bar, « Moodix AI » in it; the Chat folded. */
function studioOf(t) {
  const view = el('section'),
    bar = el('div'),
    agent = el('button');
  bar.append(agent);
  view.append(bar);
  Object.assign(t.places, { '#studio-view': view, '#agent-open': agent });
  t.field.visible = false;
  return { view, bar, agent };
}
test('lot 7 · the Chat left, by a gesture or by Moodix AI, the mode goes on: its pill for « Moodix AI »', async () => {
  const t = await started();
  for (const listener of t.listeners.pointerdown ?? []) listener({});
  const { bar, agent } = studioOf(t);
  await t.c.advance(3000);
  assert.equal(t.voice.on(), true, 'it ended there (0.6.547, L2: on a gesture of the user)');
  const pill = bar.children[0];
  assert.equal(pill.className, 'live-pill');
  assert.equal(bar.children[1], agent, 'right before it (moodix.css hides it)');
  assert.ok(pill.children[0].className.includes('live-strip'), 'the strip of the Chat moved into it');
  assert.equal(t.host.children.length, 0, 'out of the bar of the Chat');
  assert.equal(t.field.placeholder, '', 'the words of the box given back');
  // The bar drawn again (a step of the Studio): put back at once in the new one.
  const again = el('div');
  t.places['#studio-view'].append(again);
  again.append(agent);
  await t.c.advance(300);
  assert.equal(again.children[0], pill);
  // Its ×: the mode ends.
  pill.children.find(child => child.className === 'live-quit').onclick({ preventDefault() {} });
  assert.equal(t.voice.on(), false);
  assert.equal(pill.parentNode, null);
});
test('lot 7 · in the pill, « Micro coupé » and « « Stop » » in its words; in the bar of the Chat never', async () => {
  const t = await started({ transcripts: ['Stop.'] });
  const word = () => t.strip()?.children.find(child => child.className === 'live-word')?.textContent;
  const { bar } = studioOf(t);
  await t.c.advance(300);
  const strip = bar.children[0].children[0];
  strip.children.find(child => child.className === 'live-mute').onclick({ preventDefault() {} });
  await t.c.advance(300);
  assert.equal(strip.children.find(child => child.className === 'live-word').textContent, 'Micro coupé');
  strip.children.find(child => child.className === 'live-mute').onclick({ preventDefault() {} });
  await t.hear(0.001, 1000);
  t.state.phase = 'making';
  await t.say(200);
  await t.c.advance(300);
  assert.equal(t.state.stopped, 1, '« stop » in the Studio stops its creation');
  assert.equal(strip.children.find(child => child.className === 'live-word').textContent, '« Stop »');
  assert.equal(word(), undefined, '(the bar of the Chat holds nothing)');
});
test('lot 7 · in the Bobine over its field, beside « ‹ Chat »; in the summary of a film, at its end', async () => {
  const t = await started();
  const stack = el('div'),
    field = el('div');
  stack.append(field);
  stack.querySelector = selector => (selector === '.bobine-ask-field' ? field : null);
  t.places['#bobine-view .bobine-ask-stack'] = stack;
  t.field.visible = false;
  await t.c.advance(300);
  const row = stack.children[0];
  assert.equal(row.className, 'live-row');
  assert.equal(stack.children[1], field);
  assert.deepEqual(row.children.map(child => child.className), ['studio-explain-back live-back', 'live-pill']);
  const asked = [];
  t.state.go = page => (asked.push(page), true);
  row.children[0].onclick();
  assert.deepEqual(asked, ['chat']);
  // The summary of a film there: the pill goes in it, after its « ‹ Chat ».
  const said = el('div');
  stack.querySelector = selector =>
    selector === '.bobine-said' ? said : selector === '.bobine-ask-field' ? field : null;
  stack.prepend(said);
  await t.c.advance(300);
  assert.equal(said.children.at(-1)?.className, 'live-pill');
  assert.equal(row.parentNode, null);
});
test('lot 7 · h1: the summary shown underlined while the voice says it, and only then', async () => {
  const t = await started();
  const summary = el('span'),
    other = el('span');
  // (As the Studio writes it, and as the voice says it: « six », « neuf seize ».)
  summary.textContent = 'Un phare de pierre, 6 secondes en 9:16.';
  other.textContent = 'Un autre résumé.';
  t.places['#studio-view .studio-explain-said, #bobine-view .bobine-said-words'] = [summary, other];
  const turn = t.voice.turn();
  turn.next();
  turn.feed('VOIX : Un phare de pierre, 6 secondes en 9:16.\n\nTexte.');
  await t.c.advance(30);
  assert.equal(summary.classList.contains('is-said'), true);
  assert.equal(other.classList.contains('is-said'), false);
  await t.c.advance(2000);
  assert.equal(summary.classList.contains('is-said'), false, 'said: no line under it any more');
});
test('lot 7 · back in the Chat, the strip in its bar again, the pill gone', async () => {
  const t = await started();
  const { bar } = studioOf(t);
  await t.c.advance(300);
  assert.equal(bar.children[0].className, 'live-pill');
  t.field.visible = true;
  await t.c.advance(300);
  assert.equal(bar.children.length, 1);
  assert.ok(t.strip().className.includes('live-strip'));
  assert.equal(t.field.placeholder, PLACEHOLDER);
});
test('lot 7 · « ouvre la bobine » alone: the page shown, « Voici la Bobine. » said, nothing sent', async () => {
  const t = await started({ transcripts: ['Ouvre la bobine.', 'Ouvre la bobine et fais un film de trois plans.'] });
  const asked = [];
  t.state.go = page => (asked.push(page), true);
  await t.say(1200);
  await t.c.advance(2000);
  assert.deepEqual(asked, ['bobine']);
  assert.ok(t.said().includes('Voici la Bobine.'));
  assert.deepEqual(t.state.sent, []);
  await t.say(2500);
  await t.c.advance(2000);
  assert.deepEqual(asked, ['bobine'], 'a request that names a page is a request');
  assert.deepEqual(t.state.sent, ['Ouvre la bobine et fais un film de trois plans.']);
});
test('D8 · « Oui. » as short as a cough answers what waits; a word under 0.4 s goes when nothing waits', async () => {
  const t = await started({ transcripts: ['Oui.', 'Oui.', 'Hmm.'] });
  t.state.waits = false;
  await t.say(280);
  await t.c.advance(2000);
  assert.deepEqual(t.state.sent, [], 'nothing waited for it');
  t.state.waits = true;
  await t.say(280);
  await t.c.advance(2000);
  assert.deepEqual(t.state.sent, ['Oui.']);
  await t.say(280);
  await t.c.advance(2000);
  assert.deepEqual(t.state.sent, ['Oui.'], 'what is no answer, still nothing');
});

test('L5 · a window over the page: nothing heard nor sent behind it, then it listens again', async () => {
  const t = await started({ transcripts: ['Ceci est dit à quelqu’un d’autre.', 'Une image d’un phare.'] });
  t.setDialog(true);
  await t.say(1500);
  await t.c.advance(2000);
  assert.equal(t.transcribed(), 0);
  t.setDialog(false);
  await t.hear(0.001, 1000);
  await t.say(1500);
  await t.c.advance(2000);
  // (The first transcript is the first phrase written: the one behind the window was not.)
  assert.deepEqual(t.state.sent, ['Ceci est dit à quelqu’un d’autre.']);
});

test('L6 · one tab at a time: the button of the other is greyed with its reason', async () => {
  const broadcast = channels();
  const a = await started({ broadcast }),
    b = makePage({ broadcast });
  await flush(10);
  assert.equal(a.voice.on(), true);
  assert.equal(b.button.getAttribute('aria-disabled'), 'true');
  assert.equal(b.button.title, OTHER_TAB);
  a.voice.leave();
  await flush(10);
  assert.equal(b.button.getAttribute('aria-disabled'), null);
});

test('the model of the chat reads ahead when the mode turns on (point 2 of the night)', async () => {
  const t = await started();
  assert.equal(t.state.warmed, 1);
});

// ------------------------------------------------------------------ the voice itself (public/voice-out.mjs)
test('L7 · a first piece shorter than a header is waited for', () => {
  assert.equal(wavHeader(new Uint8Array([82, 73, 70, 70])), null);
});

test('L4 · after « stop », the next phrase is asked once the stop of the voice has been', async () => {
  const order = [];
  let stopped;
  const c = clock(),
    page = { setTimeout: c.setTimeout, clearTimeout: c.clearTimeout };
  const api = async (route, body, { signal } = {}) => {
    order.push(route);
    if (route === 'voice/stop') await new Promise(resolve => (stopped = resolve));
    // (Let go when its phrase is cut, as fetch is.)
    if (route === 'voice/speak')
      return new Promise((resolve, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    return { json: async () => ({}) };
  };
  const voice = setupVoiceOut({ api, page: { ...page, AudioContext: FakeAudio } });
  voice.prepare('pocket');
  void voice.say('Une phrase.');
  await flush();
  voice.stop();
  void voice.say('Arrêté.');
  await flush();
  assert.deepEqual(order, ['voice/speak', 'voice/stop'], 'not asked before the stop');
  stopped();
  await flush(20);
  assert.deepEqual(order, ['voice/speak', 'voice/stop', 'voice/speak']);
});
class FakeAudio {
  constructor() {
    this.currentTime = 0;
    this.sampleRate = 24000;
    this.state = 'running';
    this.destination = node();
    this.createBuffer = (channels, length, rate) => ({
      getChannelData: () => new Float32Array(length),
      duration: length / rate,
    });
    return new Proxy(this, {
      get: (t, p) => (p in t ? t[p] : typeof p === 'string' && p.startsWith('create') ? () => node() : undefined),
    });
  }
  async close() {}
  async resume() {}
}

test('L3 · the sound of a phrase cut off: what the voice said of it (its memory), not « network error »', async () => {
  const c = clock();
  const api = async route => {
    const phrase = 'Plus assez de mémoire pour la voix.';
    if (route === 'voice') return { json: async () => ({ engine: { state: 'ready', error: '', phrase } }) };
    // (Its sound cut off on the way.)
    const broken = { read: () => Promise.reject(new TypeError('network error')), cancel() {} };
    if (route === 'voice/speak') return { body: { getReader: () => broken } };
    return { json: async () => ({}) };
  };
  const page = { setTimeout: c.setTimeout, clearTimeout: c.clearTimeout, AudioContext: FakeAudio },
    voice = setupVoiceOut({ api, page });
  voice.prepare('pocket');
  const said = voice.say('Une phrase.').catch(error => error.message);
  await c.advance(400);
  assert.equal(await said, 'Plus assez de mémoire pour la voix.');
});

// ------------------------------------------------------------------ what app.js gives the mode
const source = (await readFile(new URL('../public/app.js', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
function appHooks(state, sendDisabled = false) {
  const start = source.indexOf('state.voice = setupVoiceMode({'),
    from = source.indexOf('  hooks: {', start),
    end = source.indexOf('\n});', from);
  const form = { requestSubmit: () => (state.submitted = true) },
    elements = { prompt: { value: '' }, send: { disabled: sendDisabled }, 'chat-form': form };
  const sandbox = {
    state,
    $: id => elements[id],
    appended: (box, text) => (box.value = box.value ? `${box.value} ${text}` : text),
    updateControls() {},
    warmChat() {},
    document: { body: { dataset: {} } },
  };
  return { hooks: runInNewContext('({' + source.slice(from, end) + '})', sandbox).hooks, elements };
}

test('L1 · a card that waits runs nothing: a phrase leaves as a message typed, which answers it', () => {
  // (0.6.551) A proposal that waits in the Studio, its card of the Chat before.
  const { hooks } = appHooks({ generating: true, studio: { proposing: () => true }, status: {} });
  assert.equal(hooks.phase(), '');
  assert.equal(appHooks({ generating: true, status: { toolJob: {} } }).hooks.phase(), 'making');
  assert.equal(appHooks({ generating: true, status: {} }).hooks.phase(), 'reply');
});

test('D3 · the page says whether the phrase left', () => {
  const refused = {},
    { hooks, elements } = appHooks(refused, true);
  assert.equal(hooks.send('Une vidéo.'), false);
  assert.equal(elements.prompt.value, 'Une vidéo.');
  assert.equal(refused.submitted, undefined);
  const sent = {};
  assert.equal(appHooks(sent).hooks.send('Une vidéo.'), true);
  assert.equal(sent.submitted, true);
});

test('(0.6.551) « vas-y » alone to a proposal that waits is its « Générer »; other words answer it', async () => {
  const { saysGo } = await import('../public/studio-explain.mjs');
  const go = ['vas-y', 'Vas-y.', 'Oui, vas-y !', 'Lance-la', 'go', 'C’est parti', 'génère', 'Ok vas-y maintenant'];
  for (const said of go) assert.equal(saysGo(said), true, said);
  // (0.6.560) What he said on 1/12, taken for messages: the proposal was declined and written all again.
  for (const said of ['vas-y génère pour voir', 'ouais vas-y vas-y génère', 'vas-y génère, génère', 'Tu peux générer la vidéo.'])
    assert.equal(saysGo(said), true, said);
  const others = ['ouais vas-y génère ouais attends non non la résolution', 'génère une vidéo de chien', 'oui', 'la vidéo'];
  for (const said of others) assert.equal(saysGo(said), false, said);
  for (const said of ['Plutôt la nuit.', 'vas-y mais de nuit', 'lance une autre vidéo', 'Gogo', '', null])
    assert.equal(saysGo(said), false, String(said));
  // Typed or said (the conversation vocale sends a phrase as typed): the Studio generates, nothing is declined.
  const app = (await readFile(new URL('../public/app.js', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  assert.match(
    app,
    new RegExp(
      // (0.6.558, relecture A3 and B3) An accord alone too, without a question; pressed once it is set, never past
      // « Générer » greyed (its reason said, the words kept): never taken for a refusal.
      String.raw`go = bare && \(saysGo\(words\) \|\| \(saysYes\(words\) && !state\.studio\?\.asking\?\.\(\)\)\);` +
        String.raw`\s+if \(go && state\.studio\?\.proposing\?\.\(\)\) \{` +
        String.raw`\s+const pressed = \(await state\.studio\.go\?\.\(\)\) \?\? \{ gone: true \};[\s\S]{0,300}` +
        String.raw`if \(!pressed\.gone\) return notice\([\s\S]{0,80}\s+\}` +
        String.raw`\s+if \(!state\.studio\?\.decline\?\.\(\)\) return;`,
    ),
  );
  const studio = (await readFile(new URL('../public/studio.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  assert.match(studio, /go: \(\) => goWhenSet\(\),/);
  assert.match(studio, /const why = greyedWhy\(\);\n\s+if \(why\) return \{ why: why\.text \};\n\s+void approve\(\);/);
});
