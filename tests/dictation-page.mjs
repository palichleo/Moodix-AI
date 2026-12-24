// (0.6.452) The dictation in the page (public/dictation.mjs, public/dictation-settings.mjs), on a page made here: just
// what the dictation asks of one (elements in a tree, a few selectors, the microphone and Web Audio of a browser).
// The real browser goes through it in scripts/check-ui.mjs; here, what it cannot be made to do (a microphone cut, a
// box closed or full meanwhile, two minutes, Firefox).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BLOCKED,
  DICTATING,
  LISTEN_PLACEHOLDER,
  NO_MIC,
  SEND_ARMED,
  SEND_LATER,
  SEND_NOW,
  UNAVAILABLE,
  WORKLET,
  WRITE_PLACEHOLDER,
  clock,
  insertion,
  loudness,
  setupDictation,
  wavOf,
} from '../public/dictation.mjs';
import { pcm64 } from '../public/dictee/apercu.mjs';
import { dicteeDuChat } from '../public/chat/saisie/dicter.mjs';
import { meterSegments, modelLine, setupDictationSettings, whereLine } from '../public/dictation-settings.mjs';
import { poserLeMonde } from './fixtures/moodix.mjs';

const GIB = 1024 ** 3;

// ------------------------------------------------------------------ a page made here
/** `#id`, `.class`, `tag[attribute]`, and the descendants of each other: all the dictation asks for. */
function one(element, part) {
  // (0.6.911) `:modal`: a dialog opened by showModal (the page asks for the windows over it, not the window of a take).
  const [, tag = '', id = '', classes = '', attribute = '', modal = ''] =
    part.match(/^([a-z]*)(?:#([\w-]+))?((?:\.[\w-]+)*)(?:\[([\w-]+)\])?(:modal)?$/) ?? [];
  return (
    (!tag || element.localName === tag) &&
    (!id || element.id === id) &&
    classes
      .split('.')
      .filter(Boolean)
      .every(name => element.classList.contains(name)) &&
    (!attribute || attribute in element.attributes || element[attribute] === true) &&
    (!modal || element.modal === true)
  );
}
class Element {
  constructor(document, tag, { id = '', className = '' } = {}) {
    Object.assign(this, { ownerDocument: document, localName: tag, id, className, childNodes: [], parentNode: null });
    Object.assign(this, { attributes: {}, dataset: {}, style: {}, hidden: false, title: '', textContent: '' });
  }
  get children() {
    return this.childNodes.filter(child => child instanceof Element);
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
    for (const node of nodes) this.insertBefore(node, null);
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.remove();
    this.childNodes = [];
    this.append(...nodes);
  }
  insertBefore(node, before) {
    if (typeof node !== 'string') {
      node.remove();
      node.parentNode = this;
    }
    const at = before ? this.childNodes.indexOf(before) : -1;
    if (at < 0) this.childNodes.push(node);
    else this.childNodes.splice(at, 0, node);
    return node;
  }
  remove() {
    const list = this.parentNode?.childNodes;
    if (list) list.splice(list.indexOf(this), 1);
    this.parentNode = null;
  }
  get nextSibling() {
    const list = this.parentNode?.childNodes ?? [];
    return list[list.indexOf(this) + 1] ?? null;
  }
  get isConnected() {
    let node = this;
    while (node.parentNode) node = node.parentNode;
    return node === this.ownerDocument.body;
  }
  getClientRects() {
    for (let node = this; node; node = node.parentNode) if (node.hidden) return [];
    return this.isConnected ? [{}] : [];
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
  matches(selector) {
    const parts = selector.trim().split(/\s+/);
    if (!one(this, parts.at(-1))) return false;
    let index = parts.length - 2;
    for (let node = this.parentNode; node && index >= 0; node = node.parentNode) if (one(node, parts[index])) index--;
    return index < 0;
  }
  querySelector(selector) {
    for (const child of this.children) {
      if (child.matches(selector)) return child;
      const found = child.querySelector(selector);
      if (found) return found;
    }
    return null;
  }
  closest(selector) {
    for (let node = this; node instanceof Element; node = node.parentNode) if (node.matches(selector)) return node;
    return null;
  }
  dispatchEvent(event) {
    (this.events ??= []).push(event.type);
    return true;
  }
  focus() {
    this.ownerDocument.activeElement = this;
  }
}
class Field extends Element {
  constructor(document, options) {
    super(document, 'textarea', options);
    Object.assign(this, { value: '', placeholder: '', disabled: false, readOnly: false, maxLength: -1 });
    Object.assign(this, { selectionStart: 0, selectionEnd: 0 });
  }
  setSelectionRange(start, end) {
    this.selectionStart = start;
    this.selectionEnd = end;
  }
  setRangeText(text, start, end) {
    this.value = this.value.slice(0, start) + text + this.value.slice(end);
    this.selectionStart = this.selectionEnd = start + text.length;
  }
}
function fakeDocument() {
  // execCommand refuses: the words go in as a page that cannot type them does (setRangeText and « input »).
  const document = { activeElement: null, execCommand: () => false };
  document.body = new Element(document, 'body');
  document.createElement = tag => new Element(document, tag);
  document.querySelector = selector => document.body.querySelector(selector);
  return document;
}

/**
 * A browser: its microphones (`devices`), one that refuses (`refuse`: the name of its error), a page not served safely
 * (`secure`), Firefox, which does not bring the microphone to a context at another rate (`brings16k`). `vite`: its
 * timers so many times faster.
 */
function fakePage({ devices = [{ kind: 'audioinput', deviceId: 'micro-1', label: '' }], refuse = '', secure = true, brings16k = true, vite = 1 } = {}) {
  const document = fakeDocument(),
    keys = [],
    contexts = [],
    nodes = [],
    renders = [],
    tracks = [],
    // What listens to the microphones plugged in or out (devicechange).
    plugged = [];
  class AudioContext {
    constructor(options = {}) {
      Object.assign(this, { sampleRate: options.sampleRate ?? 48000, state: 'running', destination: {} });
      this.audioWorklet = { addModule: async url => (this.module = url) };
      contexts.push(this);
    }
    createMediaStreamSource() {
      if (!brings16k && this.sampleRate === 16000)
        throw Object.assign(new Error('different sample-rate is currently not supported'), { name: 'NotSupportedError' });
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
    constructor(context, name, options) {
      Object.assign(this, { context, name, options });
      // « flush »: the worklet says at once that all of it went.
      this.port = {
        onmessage: null,
        postMessage: message => message === 'flush' && queueMicrotask(() => this.port.onmessage?.({ data: { done: true } })),
      };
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
    isSecureContext: secure,
    AudioContext,
    AudioWorkletNode,
    OfflineAudioContext,
    navigator: {
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      mediaDevices: {
        async getUserMedia(constraints) {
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
        addEventListener: (type, run) => type === 'devicechange' && plugged.push(run),
      },
    },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    setTimeout: (run, ms) => setTimeout(run, ms / vite).unref(),
    clearTimeout: timer => clearTimeout(timer),
    setInterval: (run, ms) => setInterval(run, ms / vite).unref(),
    clearInterval: timer => clearInterval(timer),
    addEventListener: (type, listener) => type === 'keydown' && keys.push(listener),
  };
  return { page, document, keys, contexts, nodes, renders, tracks, plugged, devices };
}

/** The three places, as the page draws them: the bar of the chat, the prompt of the Studio, the answer to a question. */
function places(document) {
  const make = (tag, options) => new Element(document, tag, options),
    form = make('form', { id: 'chat-form' }),
    options = make('div', { className: 'composer-options' }),
    prompt = new Field(document, { id: 'prompt' }),
    chatMic = make('button', { id: 'dictate' }),
    studioField = make('div', { className: 'studio-prompt-field' }),
    studioPrompt = new Field(document, { id: 'studio-prompt' }),
    ask = make('div', { className: 'studio-ask-field' }),
    words = new Field(document, { id: 'studio-ask-words' });
  prompt.placeholder = 'Une image, un plan, un son… quelques mots suffisent.';
  options.append(make('button', { id: 'attach' }));
  form.append(prompt, options, chatMic);
  studioField.append(studioPrompt);
  ask.append(words);
  document.body.append(form, studioField, ask);
  return { form, options, prompt, chatMic, studioField, studioPrompt, ask, words };
}

/** The dictation on that page; the server says `status`, and writes `text`. */
function dictationOn({ status = { installed: true, maxSeconds: 120 }, text = 'un chat roux', ...browser } = {}) {
  const fake = fakePage(browser),
    shown = places(fake.document),
    notices = [],
    calls = [],
    said = { status, text };
  const api = async (route, body, options = {}) => {
    calls.push({ route, body, options });
    if (route === 'dictation') return { json: async () => said.status };
    // Un passage de l'aperçu : le suivant de `said.live` ; plus aucun, il attend jusqu'à ce qu'il soit lâché.
    if (route === 'dictation/live') {
      const lu = said.live?.shift();
      if (lu) return { json: async () => ({ kept: '', text: '', taken: 0, wait: 100, next: { rang: calls.length }, ...lu }) };
      await new Promise((_, lache) => options.signal?.addEventListener('abort', () => lache(new Error('lâchée'))));
    }
    // `said.wait`: the words come once it is resolved (« Transcription… » meanwhile).
    if (route === 'dictation/transcribe') {
      await said.wait;
      return { json: async () => ({ text: said.text }) };
    }
    return { json: async () => ({}) };
  };
  // Ce qui vit dans la bande : son nom en classe, et chaque niveau qu'elle montre.
  const niveaux = [];
  const dictation = setupDictation({
    api,
    icon: () => fake.document.createElement('svg'),
    icone: () => fake.document.createElement('svg'),
    vif: nom => new Element(fake.document, 'canvas', { className: 'vif ' + nom }),
    avancer: (toile, niveau) => niveaux.push(niveau),
    notice: message => notices.push(message),
    page: fake.page,
  });
  dictation.adopt(shown.chatMic, 'chat');
  const asked = route => calls.filter(call => call.route === route);
  return { ...fake, ...shown, dictation, notices, calls, said, asked, niveaux };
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
  const event = { key, target, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, repeat: false, isComposing: false };
  for (const listener of fake.keys)
    listener({ ...event, ...more, preventDefault: () => (prevented = true), stopPropagation() {} });
  return prevented;
};

// ------------------------------------------------------------------ the tests
test('the words go at the cursor, a space between them and the text, none before a punctuation', () => {
  assert.equal(insertion('abc', 3, 3, '   '), null);
  assert.deepEqual(insertion('', 0, 0, ' un chat '), { piece: 'un chat', from: 0, to: 0 });
  assert.deepEqual(insertion('Un vieux pêcheur, ', 18, 18, 'il répare'), { piece: 'il répare', from: 18, to: 18 });
  assert.deepEqual(insertion('Un vieux pêcheur,', 17, 17, 'il répare'), { piece: ' il répare', from: 17, to: 17 });
  assert.deepEqual(insertion('Un chat, sur un toit', 7, 7, 'roux'), { piece: ' roux', from: 7, to: 7 });
  assert.deepEqual(insertion('Un toit', 3, 3, 'chat sur un'), { piece: 'chat sur un ', from: 3, to: 3 });
  // What is selected is replaced; a cursor unknown or beyond the text: its end.
  assert.deepEqual(insertion('Un chien roux', 3, 8, 'chat'), { piece: 'chat', from: 3, to: 8 });
  assert.deepEqual(insertion('Un phare', undefined, undefined, 'la nuit'), { piece: ' la nuit', from: 8, to: 8 });
  assert.deepEqual(insertion('Un phare', 99, 120, 'la nuit'), { piece: ' la nuit', from: 8, to: 8 });
});

test('la bande : sa voix d’après le niveau entendu, son temps ; les segments de « Essayer » pareil', () => {
  const vue = db => Math.round(loudness(10 ** (db / 20)) * 100);
  for (const silent of [0, -1, Number.NaN, 0.000001]) assert.equal(loudness(silent), 0);
  assert.equal(loudness(0.001), 0);
  assert.deepEqual([vue(-30), vue(-15), vue(0)], [31, 62, 100]);
  // A voice heard in Chromium, its gain control on (measured on 26/11): −17 dB in the median, −8 dB in its loudest
  // tenth, its peaks near −4 dB. Elle bouge sous son plein : une échelle qui s'arrêtait à −15 dB l'y laissait.
  assert.deepEqual([vue(-17), vue(-8)], [57, 79]);
  assert.ok(vue(-4) < 100);
  assert.deepEqual([0, 6.9, 59.99, 61, 119.5, 120, -3].map(clock), ['0:00', '0:06', '0:59', '1:01', '1:59', '2:00', '0:00']);
  assert.deepEqual([0, 0.001, 10 ** (-30 / 20), 10 ** (-15 / 20), 10 ** (-17 / 20), 1].map(meterSegments), [0, 0, 3, 6, 6, 10]);
});

test('the line « Modèle »: to download with its licence, downloading, installed', () => {
  const model = { name: 'Qwen3-ASR 1.7B', bytes: 2.614 * GIB, left: 2.614 * GIB, license: { name: 'Apache-2.0', url: '' } };
  assert.equal(modelLine({ installed: false, model, job: { state: 'idle' } }), 'Qwen3-ASR 1.7B, d’Alibaba · 2,6 Go à télécharger · Apache 2.0');
  assert.equal(
    modelLine({ installed: false, model, job: { state: 'running', received: 1.3 * GIB, total: 2.6 * GIB } }),
    'Téléchargement : 50 % · 1,3 Go sur 2,6 Go',
  );
  assert.equal(modelLine({ installed: true, model: { ...model, left: 0 }, job: { state: 'done' } }), 'Qwen3-ASR 1.7B · installé · 2,6 Go');
  // The server not read: its name and its licence all the same, no size made up.
  // Its model there, no llama.cpp to run it: never the size of the model again.
  assert.equal(modelLine({ installed: false, model: { ...model, left: 0 }, job: { state: 'idle' } }), 'Qwen3-ASR 1.7B, d’Alibaba · llama.cpp à télécharger · Apache 2.0');
  assert.equal(modelLine(null), 'Qwen3-ASR 1.7B, d’Alibaba · Apache 2.0');
});

test('greyed, never hidden, and a click says why: no model, no microphone, one blocked, a page not served safely', async () => {
  let fake = dictationOn({ status: { installed: false } });
  await fake.dictation.refresh();
  assert.equal(fake.chatMic.getAttribute('aria-disabled'), 'true');
  assert.equal(fake.chatMic.title, UNAVAILABLE);
  await fake.dictation.toggle('chat');
  assert.deepEqual(fake.notices, [UNAVAILABLE]);
  assert.equal(fake.contexts.length, 0);
  // Installed meanwhile (another tab, Paramètres): read again at the click, it listens.
  fake.said.status = { installed: true };
  await fake.dictation.toggle('chat');
  assert.equal(fake.dictation.busy('chat'), true);
  fake.dictation.cancel();

  // No microphone in the list: greyed; a click still asks the browser, whose list can be empty before it is allowed.
  fake = dictationOn({ devices: [], refuse: 'NotFoundError' });
  await fake.dictation.refresh();
  await settled(() => fake.chatMic.title === NO_MIC);
  assert.equal(fake.chatMic.getAttribute('aria-disabled'), 'true');
  await fake.dictation.toggle('chat');
  assert.deepEqual(fake.notices, [NO_MIC]);
  assert.equal(fake.contexts[0].state, 'closed');
  assert.equal(fake.dictation.busy(), false);

  fake = dictationOn({ refuse: 'NotAllowedError' });
  await fake.dictation.refresh();
  await fake.dictation.toggle('chat');
  assert.deepEqual(fake.notices, [BLOCKED]);

  fake = dictationOn({ secure: false });
  await fake.dictation.refresh();
  assert.equal(fake.chatMic.title, 'Ce navigateur ne donne pas le micro à cette page.');
  await fake.dictation.toggle('chat');
  assert.deepEqual(fake.notices, ['Ce navigateur ne donne pas le micro à cette page.']);
});

test('la bande : ne pas garder, la voix, le temps dans le Chat seulement ; le micro garde le texte', async () => {
  const fake = dictationOn(),
    dessin = fake.document.createElement('use');
  dessin.setAttribute('href', '#i-mic');
  fake.chatMic.append(dessin);
  fake.studioField.append(fake.dictation.mic('studio'));
  await fake.dictation.refresh();
  await fake.dictation.toggle('chat');
  const bande = () => fake.options.querySelector('.dictee');
  assert.deepEqual(bande().children.map(un => un.className), ['bouton-icone', 'vif voix', 'dictee-temps', 'dictee-dit']);
  assert.equal(fake.prompt.placeholder, LISTEN_PLACEHOLDER);
  // Le même bouton que le micro, à sa place : il garde le texte.
  assert.deepEqual([dessin.getAttribute('href'), fake.chatMic.getAttribute('aria-label')], ['#k-coche', 'Garder ce texte']);
  // La voix suit le niveau entendu, jamais tout à fait plate ; le temps, ce qui a été entendu.
  hear(fake, 2, 0.0001);
  const calme = fake.niveaux.at(-1);
  hear(fake, 1, 0.2);
  assert.ok(calme > 0 && calme < 0.1 && fake.niveaux.at(-1) > 0.6, String([calme, fake.niveaux.at(-1)]));
  assert.equal(bande().querySelector('.dictee-temps').textContent, '0:03');
  assert.equal(bande().querySelector('.dictee-dit').getAttribute('role'), 'status');
  // ×, comme Échap : rien n'est écrit, rien n'est demandé, tout revient.
  assert.equal(bande().children[0].getAttribute('aria-label'), 'Ne pas garder la dictée');
  bande().children[0].onclick();
  assert.deepEqual([fake.dictation.busy(), bande(), fake.asked('dictation/transcribe').length], [false, null, 0]);
  assert.deepEqual([dessin.getAttribute('href'), fake.chatMic.getAttribute('aria-label')], ['#i-mic', 'Dicter']);
  // Dans le Studio, sans le temps.
  await fake.dictation.toggle('studio');
  assert.equal(fake.studioField.querySelector('.dictee-temps'), null);
  assert.ok(fake.studioField.querySelector('.dictee .voix'));
  fake.dictation.cancel();
});

test('a microphone cut, a click and its second click, a box closed or full meanwhile', async () => {
  const fake = dictationOn();
  await fake.dictation.refresh();
  const once = async (seconds, level) => {
    await fake.dictation.toggle('chat');
    hear(fake, seconds, level);
    await fake.dictation.toggle('chat');
  };
  // Nothing heard all along: nothing asked, and it says where to look.
  await once(1, 0.0005);
  assert.equal(fake.asked('dictation/transcribe').length, 0);
  assert.match(fake.notices.at(-1), /^Le micro n’a rien entendu/);
  // Nothing said (under 0,3 s): nothing asked, nothing said either.
  fake.notices.length = 0;
  await once(0.1);
  assert.deepEqual(fake.notices, []);
  assert.equal(fake.asked('dictation/transcribe').length, 0);
  // The box closed while it wrote: what was said, in the notice.
  fake.said.text = 'un phare';
  await fake.dictation.toggle('chat');
  hear(fake, 1);
  fake.prompt.disabled = true;
  await fake.dictation.toggle('chat');
  assert.equal(fake.notices.at(-1), 'La case de la dictée n’est plus ouverte. Ce qui a été dit : « un phare »');
  fake.prompt.disabled = false;
  // The box full: what fits, and it says so.
  Object.assign(fake.prompt, { value: 'abc', maxLength: 8 });
  fake.prompt.setSelectionRange(3, 3);
  await once(1);
  assert.equal(fake.prompt.value, 'abc un p');
  assert.equal(fake.notices.at(-1), 'La case est pleine : la fin de la dictée n’y tient pas.');
  // Nothing recognised.
  fake.said.text = '  ';
  await once(1);
  assert.equal(fake.notices.at(-1), 'La dictée n’a reconnu aucun mot.');
});

test('two minutes at most: the dictation ends by itself, and writes what was said', async () => {
  const fake = dictationOn({ status: { installed: true, maxSeconds: 1 } });
  await fake.dictation.refresh();
  await fake.dictation.toggle('chat');
  hear(fake, 1.1);
  await settled(() => !fake.dictation.busy());
  assert.equal(fake.asked('dictation/transcribe').length, 1);
  assert.equal(fake.prompt.value, 'un chat roux');
});

test('Ctrl+M dictates where one writes, or in the place on screen; Échap lets it go; one place at a time', async () => {
  const fake = dictationOn(),
    studioMic = fake.dictation.mic('studio'),
    askMic = fake.dictation.mic('ask', { held: () => (fake.ask.dataset.working ? 'Le Studio travaille.' : '') });
  fake.studioField.append(studioMic);
  fake.ask.append(askMic);
  await fake.dictation.refresh();
  assert.equal(studioMic.title, 'Dicter le prompt (Ctrl+M)');
  assert.equal(askMic.title, 'Répondre à voix haute (Ctrl+M)');
  // In the box of the Studio.
  assert.equal(press(fake, 'm', fake.studioPrompt, { ctrlKey: true }), true);
  await settled(() => fake.studioField.classList.contains('is-dictating'));
  assert.equal(fake.dictation.busy('studio'), true);
  assert.ok(fake.studioField.querySelector('.dictee'));
  // The answer meanwhile: one dictation at a time.
  assert.equal(askMic.getAttribute('aria-disabled'), 'true');
  assert.equal(askMic.title, 'Une dictée est déjà en cours.');
  await fake.dictation.toggle('ask');
  assert.equal(fake.notices.at(-1), 'Une dictée est déjà en cours.');
  // Échap: nothing written, nothing asked, the box as it was.
  assert.equal(press(fake, 'Escape', fake.studioPrompt), true);
  assert.equal(fake.dictation.busy(), false);
  assert.equal(fake.asked('dictation/transcribe').length, 0);
  assert.ok(!fake.studioField.classList.contains('is-dictating') && !fake.studioField.querySelector('.dictee'));
  assert.equal(fake.studioPrompt.placeholder, '');
  assert.equal(askMic.getAttribute('aria-disabled'), null);
  // Out of any box: the place on screen, the answer to a question first. Its strip at the left of its microphone.
  fake.studioField.hidden = true;
  press(fake, 'm', fake.document.body, { ctrlKey: true });
  // (Its strip once the microphone is open.)
  await settled(() => Boolean(fake.ask.querySelector('.dictee')));
  assert.equal(fake.dictation.busy('ask'), true);
  assert.equal(fake.ask.querySelector('.dictee').nextSibling, askMic);
  press(fake, 'Escape', fake.document.body);
  // Held by its place (the Studio at work): greyed with its reason.
  fake.ask.dataset.working = 'true';
  fake.dictation.repaint();
  assert.equal(askMic.title, 'Le Studio travaille.');
  // Ctrl+Maj+M, Alt+Ctrl+M, a key held down: not the dictation's.
  for (const more of [{ shiftKey: true }, { altKey: true }, { repeat: true }])
    assert.equal(press(fake, 'm', fake.prompt, { ctrlKey: true, ...more }), false);
  assert.equal(fake.dictation.busy(), false);
});

test('a place drawn again while it listens gets its strip back; gone from the screen, what was said is written', async () => {
  const fake = dictationOn({ text: 'la mer se lève' });
  let mic = fake.dictation.mic('studio');
  fake.studioField.append(mic);
  await fake.dictation.refresh();
  await fake.dictation.toggle('studio');
  hear(fake, 0.6);
  // The Studio drawn again (render): a new field, a new microphone; the strip goes back in it.
  const field = new Element(fake.document, 'div', { className: 'studio-prompt-field' }),
    prompt = new Field(fake.document, { id: 'studio-prompt' });
  fake.studioField.remove();
  mic = fake.dictation.mic('studio');
  field.append(prompt, mic);
  fake.document.body.append(field);
  await settled(() => Boolean(field.querySelector('.dictee')));
  assert.ok(field.classList.contains('is-dictating') && mic.classList.contains('is-listening'));
  assert.equal(prompt.placeholder, LISTEN_PLACEHOLDER);
  // Another page opened (the Studio hidden): the listening ends there, its words in that box.
  field.hidden = true;
  await settled(() => !fake.dictation.busy());
  assert.equal(prompt.value, 'la mer se lève');
  assert.equal(prompt.placeholder, '');
});

test('(0.6.455) Ctrl+M with the chat open over the Studio dictates in the chat; a box made inert is passed over', async () => {
  const fake = dictationOn(),
    studioMic = fake.dictation.mic('studio');
  fake.studioField.append(studioMic);
  await fake.dictation.refresh();
  // The chat open over the Studio, which is only blurred behind it: the box of the chat, not the prompt of the Studio.
  fake.document.body.dataset.chat = 'open';
  press(fake, 'm', fake.document.body, { ctrlKey: true });
  await settled(() => Boolean(fake.options.querySelector('.dictee')));
  assert.equal(fake.dictation.busy('chat'), true);
  press(fake, 'Escape', fake.document.body);
  assert.equal(fake.dictation.busy(), false);
  // The Studio set by Moodix AI (inert): out of a box, the answer; a click on its microphone says why.
  delete fake.document.body.dataset.chat;
  fake.studioField.setAttribute('inert', '');
  press(fake, 'm', fake.document.body, { ctrlKey: true });
  await settled(() => Boolean(fake.ask.querySelector('.dictee')));
  assert.equal(fake.dictation.busy('ask'), true);
  press(fake, 'Escape', fake.document.body);
  await fake.dictation.toggle('studio');
  assert.equal(fake.notices.at(-1), 'Cette case est fermée pour le moment : la dictée ne peut pas y écrire.');
  assert.equal(fake.dictation.busy(), false);
});

test('(0.6.455) during « Transcription… »: Échap is not taken where the strip is gone, the focus stays where it went', async () => {
  const fake = dictationOn({ text: 'une vague' });
  await fake.dictation.refresh();
  let answer;
  fake.said.wait = new Promise(done => (answer = done));
  await fake.dictation.toggle('chat');
  hear(fake, 1);
  const finishing = fake.dictation.finish();
  await settled(() => fake.asked('dictation/transcribe').length === 1);
  // The bar of the chat out of sight (another page): Échap is for what is on screen, a menu, a list.
  fake.form.hidden = true;
  assert.equal(press(fake, 'Escape', fake.document.body), false);
  assert.equal(fake.dictation.busy('chat'), true);
  fake.form.hidden = false;
  // Another box clicked meanwhile: the words go in their box, the next keys in the one clicked.
  const other = new Field(fake.document, { id: 'negative' });
  fake.document.body.append(other);
  other.focus();
  answer();
  await finishing;
  assert.equal(fake.prompt.value, 'une vague');
  assert.equal(fake.document.activeElement, other);
  assert.deepEqual(fake.prompt.events, ['input']);
});

test('(0.6.455) another mode or conversation shown during « Transcription… »: the words are said, not written in it', async () => {
  const fake = dictationOn({ text: 'une vague qui se brise' });
  let scope = 'image';
  fake.studioField.append(fake.dictation.mic('studio', { scope: () => scope }));
  await fake.dictation.refresh();
  let answer;
  fake.said.wait = new Promise(done => (answer = done));
  await fake.dictation.toggle('studio');
  hear(fake, 1);
  const finishing = fake.dictation.finish();
  await settled(() => fake.asked('dictation/transcribe').length === 1);
  // « Vidéo » clicked: the same box, the prompt of Vidéo in it.
  scope = 'video';
  fake.studioPrompt.value = 'Un phare dans la nuit';
  fake.studioPrompt.setSelectionRange(21, 21);
  answer();
  await finishing;
  assert.equal(fake.studioPrompt.value, 'Un phare dans la nuit');
  assert.equal(fake.notices.at(-1), 'La case de la dictée n’est plus ouverte. Ce qui a été dit : « une vague qui se brise »');
  // In the same mode from end to end: written.
  fake.said.wait = undefined;
  await fake.dictation.toggle('studio');
  hear(fake, 1);
  await fake.dictation.toggle('studio');
  assert.equal(fake.studioPrompt.value, 'Un phare dans la nuit une vague qui se brise');
});

test('(0.6.455) a microphone that stops while it listens: what was said until then is written, and it is said', async () => {
  const fake = dictationOn({ text: 'un chat' });
  await fake.dictation.refresh();
  await fake.dictation.toggle('chat');
  hear(fake, 1);
  fake.tracks.at(-1).end();
  await settled(() => !fake.dictation.busy());
  assert.equal(fake.prompt.value, 'un chat');
  assert.equal(fake.notices.at(-1), 'Le micro s’est arrêté : ce qui a été dit jusque-là est écrit.');
});

// ------------------------------------------------------------------ (23/12) les mots pendant qu'on parle
const copie = fake => fake.document.querySelector('.dictee-mots');
const lire = element => element.childNodes.map(un => un.textContent || lire(un)).join('');
/** Une dictée du Chat qui écoute, son aperçu rendu passage après passage. */
async function enDirect(passages, options = {}) {
  const fake = dictationOn({ vite: 20, ...options });
  fake.said.live = passages;
  await fake.dictation.refresh();
  return fake;
}

test('les mots arrivent en gris dans la case, sans rien y écrire ; le texte de tout le son les remplace', async () => {
  const fake = await enDirect([{ text: 'un phare' }, { kept: 'Un phare isolé.', text: 'De', taken: 8000 }, { text: 'De nuit' }], {
    text: 'Un phare isolé, de nuit.',
  });
  // Au milieu d'un texte : à la suite du curseur, et le texte et le curseur ne bougent pas.
  fake.prompt.value = 'Voici : et la mer';
  fake.prompt.setSelectionRange(8, 8);
  await fake.dictation.toggle('chat');
  assert.equal(copie(fake), null);
  hear(fake, 1);
  await settled(() => fake.asked('dictation/live').length === 4);
  assert.equal(lire(copie(fake)), 'Voici : Un phare isolé. De nuit et la mer');
  assert.equal(lire(copie(fake).querySelector('.dictee-dits')).trim(), 'Un phare isolé. De nuit');
  assert.ok(fake.prompt.classList.contains('est-dicte'));
  assert.deepEqual([fake.prompt.value, fake.prompt.selectionStart, fake.prompt.events], ['Voici : et la mer', 8, undefined]);
  // La suite est rendue telle quelle, et le son figé n'est plus renvoyé.
  const [un, deux, trois, quatre] = fake.asked('dictation/live').map(({ body }) => ({ ...body, sound: atob(body.sound).length / 2 }));
  assert.deepEqual([un.next, deux.next !== null], [null, true]);
  assert.deepEqual([un.sound, trois.sound, quatre.sound], [16000, 8000, 8000]);
  // Fini : le passage en cours est lâché avant que le texte de tout le son ne soit demandé ; les mots gris l'attendent.
  let answer;
  fake.said.wait = new Promise(done => (answer = done));
  const finishing = fake.dictation.finish();
  assert.equal(fake.asked('dictation/live').at(-1).options.signal.aborted, true);
  await settled(() => fake.asked('dictation/transcribe').length === 1);
  assert.equal(lire(copie(fake).querySelector('.dictee-dits')).trim(), 'Un phare isolé. De nuit');
  answer();
  await finishing;
  assert.equal(fake.prompt.value, 'Voici : Un phare isolé, de nuit. et la mer');
  assert.ok(!copie(fake) && !fake.prompt.classList.contains('est-dicte'));
  assert.equal(fake.asked('dictation/live').length, 4);
});

test('où la dictée tourne, une fois chargée ; elle trouve sa place seule', () => {
  assert.equal(whereLine({ state: 'ready', place: 'gpu', card: 'RTX 4070 SUPER' }), 'sur la RTX 4070 SUPER');
  assert.equal(whereLine({ state: 'ready', place: 'gpu', card: 'AMD Radeon RX 7900 XTX' }), 'sur l’AMD Radeon RX 7900 XTX');
  assert.equal(whereLine({ state: 'ready', place: 'cpu', card: null }), 'au processeur');
  assert.equal(whereLine({ state: 'stopped', place: null }), '');
  assert.equal(whereLine(undefined), '');
});

test('le moteur échoue à la fin : les mots déjà montrés sont écrits, la raison est dite, et rien ne part', async () => {
  const fake = await enDirect([{ text: 'un phare' }], {});
  fake.prompt.value = 'Voici : ';
  fake.prompt.setSelectionRange(8, 8);
  const { sent, then } = sender(fake);
  fake.said.wait = Promise.reject(new Error('Le moteur de la dictée s’est arrêté.'));
  fake.said.wait.catch(() => {});
  await fake.dictation.toggle('chat');
  hear(fake, 1);
  await settled(() => copie(fake));
  fake.dictation.sendAfter('chat', then);
  await settled(() => !fake.dictation.busy());
  assert.equal(fake.prompt.value, 'Voici : un phare');
  assert.equal(fake.notices.at(-1), 'Le moteur de la dictée s’est arrêté. Les mots déjà compris sont écrits.');
  assert.deepEqual(sent, []);
});

test('une conversation quittée pendant la transcription garde les mots pour son retour ; partie, ils sont dits', async () => {
  const fake = dictationOn({ text: 'une vague' });
  let conversation = 'a';
  const gardes = [];
  fake.dictation.adopt(fake.chatMic, 'chat', {
    scope: () => conversation,
    away: () => false,
    garder: (id, words) => id === 'a' && gardes.push([id, words]) > 0,
  });
  await fake.dictation.refresh();
  for (const [de, vers] of [['a', 'b'], ['partie', 'b']]) {
    conversation = de;
    let answer;
    const deja = fake.asked('dictation/transcribe').length;
    fake.said.wait = new Promise(done => (answer = done));
    await fake.dictation.toggle('chat');
    hear(fake, 1);
    const finishing = fake.dictation.finish();
    await settled(() => fake.asked('dictation/transcribe').length === deja + 1);
    conversation = vers;
    answer();
    await finishing;
    assert.equal(fake.prompt.value, '');
  }
  assert.deepEqual(gardes, [['a', 'une vague']]);
  assert.deepEqual(fake.notices.slice(-2), [
    'Ce que vous avez dicté vous attend dans la saisie de sa conversation.',
    'La case de la dictée n’est plus ouverte. Ce qui a été dit : « une vague »',
  ]);
});

test('Échap retire les mots montrés ; une lettre tapée les envoie à la fin ; une autre conversation ne les voit pas', async () => {
  const fake = await enDirect([{ text: 'un phare' }]);
  let scope = 'une';
  fake.dictation.adopt(fake.chatMic, 'chat', { scope: () => scope });
  fake.prompt.value = 'Voici';
  fake.prompt.setSelectionRange(0, 0);
  await fake.dictation.toggle('chat');
  hear(fake, 1);
  await settled(() => copie(fake));
  assert.equal(lire(copie(fake)), 'un phare Voici');
  fake.prompt.value = 'Voici encore';
  await settled(() => lire(copie(fake)) === 'Voici encore un phare');
  assert.equal(lire(copie(fake)), 'Voici encore un phare');
  scope = 'autre';
  await settled(() => !copie(fake));
  assert.equal(copie(fake), null);
  scope = 'une';
  await settled(() => copie(fake));
  assert.equal(press(fake, 'Escape', fake.prompt), true);
  assert.deepEqual([copie(fake), fake.prompt.value, fake.dictation.busy()], [null, 'Voici encore', false]);
  assert.equal(fake.asked('dictation/transcribe').length, 0);
});

test('un ordinateur qui ne suit pas, un moteur qui ne sait pas : la dictée sans aperçu, sans un mot', async () => {
  const fake = await enDirect([{ text: 'un phare' }, { stop: true }]);
  await fake.dictation.toggle('chat');
  hear(fake, 1);
  await settled(() => fake.asked('dictation/live').length === 2 && !copie(fake));
  assert.equal(copie(fake), null);
  assert.equal(fake.prompt.placeholder, LISTEN_PLACEHOLDER);
  hear(fake, 1);
  await fake.dictation.toggle('chat');
  assert.equal(fake.prompt.value, 'un chat roux');
  assert.deepEqual([fake.notices, fake.asked('dictation/live').length], [[], 2]);
  // Firefox : le son n'est à 16 kHz qu'à la fin.
  const firefox = await enDirect([{ text: 'un phare' }], { brings16k: false });
  await firefox.dictation.toggle('chat');
  hear(firefox, 1);
  await new Promise(done => setTimeout(done, 100));
  assert.equal(firefox.asked('dictation/live').length, 0);
  firefox.dictation.cancel();
});

test('les trois cases montrent les mots pareil', async () => {
  for (const where of ['studio', 'ask']) {
    const fake = await enDirect([{ text: 'la nuit' }]);
    (where === 'ask' ? fake.ask : fake.studioField).append(fake.dictation.mic(where));
    await fake.dictation.toggle(where);
    hear(fake, 1);
    await settled(() => copie(fake));
    const champ = where === 'ask' ? fake.words : fake.studioPrompt;
    assert.deepEqual([lire(copie(fake)), copie(fake).parentNode === champ.parentNode, champ.value], ['la nuit', true, '']);
    fake.dictation.cancel();
  }
});

test('le son part en PCM 16 bits, borné', () => {
  const octets = Buffer.from(pcm64([new Float32Array([0, 1, -1]), new Float32Array([2, 0.5])], 4), 'base64');
  assert.deepEqual([...new Int16Array(new Uint8Array(octets).buffer)], [0, 32767, -32768, 32767]);
});

// ------------------------------------------------------------------ (0.6.514) « Envoyer » while it listens
/** What « Envoyer » sends, as the page does it: the text of the box at that moment, each time. */
function sender(fake) {
  const sent = [];
  return { sent, then: () => sent.push(fake.prompt.value) };
}

test('(0.6.514) « Envoyer » while it listens ends it as a second click, then the message leaves once', async () => {
  const fake = dictationOn({ text: 'il répare son filet' });
  await fake.dictation.refresh();
  const { sent, then } = sender(fake);
  assert.equal(fake.dictation.sendTip('chat'), '');
  fake.prompt.value = 'Un vieux pêcheur,';
  fake.prompt.setSelectionRange(17, 17);
  let answer;
  fake.said.wait = new Promise(done => (answer = done));
  await fake.dictation.toggle('chat');
  assert.equal(fake.dictation.sendTip('chat'), SEND_NOW);
  // Not the arrow of another place.
  assert.equal(fake.dictation.sendTip('ask'), '');
  assert.equal(fake.dictation.sendAfter('ask', then), false);
  hear(fake, 1);
  assert.equal(fake.dictation.sendAfter('chat', then), true);
  // « Transcription… », as after a second click on the microphone; the arrow says that the message will leave.
  await settled(() => fake.asked('dictation/transcribe').length === 1);
  assert.ok(fake.options.querySelector('.dictee .filet') && fake.chatMic.classList.contains('is-busy'));
  assert.equal(fake.dictation.sendTip('chat'), SEND_ARMED);
  assert.equal(fake.chatMic.title, 'La dictée écrit ce que vous avez dit. Un clic ici annule l’envoi.');
  assert.equal(fake.prompt.value, 'Un vieux pêcheur,');
  // Pressed again meanwhile (Entrée held down): still one message.
  fake.dictation.sendAfter('chat', then);
  assert.deepEqual(sent, []);
  answer();
  await settled(() => !fake.dictation.busy());
  // The words in the box first, then sent with them, once.
  assert.deepEqual(sent, ['Un vieux pêcheur, il répare son filet']);
  assert.equal(fake.asked('dictation/transcribe').length, 1);
  assert.equal(fake.dictation.sendTip('chat'), '');

  // Pressed during « Transcrire… » (the microphone already stopped): armed the same.
  sent.length = 0;
  fake.prompt.value = '';
  fake.said.wait = new Promise(done => (answer = done));
  await fake.dictation.toggle('chat');
  hear(fake, 1);
  const finishing = fake.dictation.finish();
  await settled(() => fake.asked('dictation/transcribe').length === 2);
  assert.equal(fake.dictation.sendTip('chat'), SEND_LATER);
  assert.equal(fake.chatMic.title, 'La dictée écrit ce que vous avez dit.');
  assert.equal(fake.prompt.placeholder, WRITE_PLACEHOLDER);
  fake.dictation.sendAfter('chat', then);
  assert.equal(fake.dictation.sendTip('chat'), SEND_ARMED);
  answer();
  await finishing;
  assert.deepEqual(sent, ['il répare son filet']);
});

test('(0.6.514) the send armed is let go when the user changes their mind, or held', async () => {
  const fake = dictationOn({ text: 'une vague' });
  await fake.dictation.refresh();
  const { sent, then } = sender(fake);
  let answer;
  const armed = async () => {
    fake.said.wait = new Promise(done => (answer = done));
    await fake.dictation.toggle('chat');
    hear(fake, 1);
    fake.dictation.sendAfter('chat', then);
    await settled(() => fake.dictation.sendTip('chat') === SEND_ARMED && fake.asked('dictation/transcribe').length > 0);
    fake.calls.length = 0;
  };
  // A key typed in the box during « Transcription… »: the words are written, nothing leaves.
  fake.prompt.value = '';
  await armed();
  fake.prompt.value = 'Un phare';
  answer();
  await settled(() => !fake.dictation.busy());
  assert.equal(fake.prompt.value, 'Un phare une vague');
  assert.deepEqual(sent, []);
  // The microphone clicked again during « Transcription… »: the same, the arrow says it at once.
  fake.prompt.value = '';
  await armed();
  await fake.dictation.toggle('chat');
  assert.equal(fake.dictation.sendTip('chat'), SEND_LATER);
  answer();
  await settled(() => !fake.dictation.busy());
  assert.equal(fake.prompt.value, 'une vague');
  assert.deepEqual(sent, []);
  // Another page meanwhile (the bar of the chat out of sight): let go there too.
  fake.prompt.value = '';
  await armed();
  fake.form.hidden = true;
  await settled(() => fake.dictation.sendTip('chat') === SEND_LATER);
  fake.form.hidden = false;
  answer();
  await settled(() => !fake.dictation.busy());
  assert.deepEqual(sent, []);
  // Échap: nothing written, nothing sent.
  fake.prompt.value = '';
  await armed();
  press(fake, 'Escape', fake.prompt);
  answer();
  await settled(() => !fake.dictation.busy());
  assert.equal(fake.prompt.value, '');
  assert.deepEqual(sent, []);
  // Something else holds the message (no `then`): the press ends the listening, its words written, nothing leaves.
  await fake.dictation.toggle('chat');
  hear(fake, 1);
  fake.said.wait = undefined;
  fake.dictation.sendAfter('chat', null);
  await settled(() => !fake.dictation.busy());
  assert.equal(fake.prompt.value, 'une vague');
  assert.deepEqual(sent, []);
});

test('(0.6.514) nothing leaves when the dictation hears no word; nothing said, the box is sent', async () => {
  const fake = dictationOn({ text: '  ' });
  await fake.dictation.refresh();
  const { sent, then } = sender(fake);
  const pressed = async (seconds, level) => {
    await fake.dictation.toggle('chat');
    hear(fake, seconds, level);
    fake.dictation.sendAfter('chat', then);
    await settled(() => !fake.dictation.busy());
  };
  // No word recognised, the box empty or not: said, nothing leaves.
  await pressed(1);
  assert.equal(fake.notices.at(-1), 'La dictée n’a reconnu aucun mot.');
  fake.prompt.value = 'Un phare';
  await pressed(1);
  assert.equal(fake.notices.at(-1), 'La dictée n’a reconnu aucun mot.');
  // The microphone cut.
  await pressed(1, 0.0005);
  assert.match(fake.notices.at(-1), /^Le micro n’a rien entendu/);
  assert.deepEqual(sent, []);
  // The box full: the end of the dictation does not fit, nothing leaves.
  fake.said.text = 'dans la nuit';
  Object.assign(fake.prompt, { value: 'Un phare', maxLength: 12 });
  fake.prompt.setSelectionRange(8, 8);
  await pressed(1);
  assert.equal(fake.prompt.value, 'Un phare dan');
  assert.deepEqual(sent, []);
  // Nothing said (the arrow pressed at once, under 0,3 s): what the box holds leaves, as without the microphone.
  await pressed(0.1);
  assert.deepEqual(sent, ['Un phare dan']);
  // While the microphone opens: let go as at a second click, and sent.
  sent.length = 0;
  const opening = fake.dictation.toggle('chat');
  assert.equal(fake.dictation.busy('chat'), true);
  fake.dictation.sendAfter('chat', then);
  assert.equal(fake.dictation.busy(), false);
  await opening;
  assert.deepEqual(sent, ['Un phare dan']);
  assert.ok(fake.tracks.every(track => track.stopped));
});

test('(0.6.514) a click of the mouse gives the focus back to the box; the keys and a finger leave it', async () => {
  const fake = dictationOn({ text: 'il répare son filet' });
  await fake.dictation.refresh();
  const click = more => {
    // (The browser gives the focus to a button clicked.)
    fake.chatMic.focus();
    fake.chatMic.onclick({ preventDefault() {}, ...more });
  };
  const listening = () => settled(() => Boolean(fake.options.querySelector('.dictee')));
  fake.prompt.value = 'Un vieux pêcheur, au port.';
  fake.prompt.setSelectionRange(18, 18);
  // The mouse: listening, the focus in the box, its cursor where it was, the page not scrolled.
  const focused = [];
  const own = fake.prompt.focus;
  fake.prompt.focus = function (options) {
    focused.push(options);
    return own.call(this, options);
  };
  click({ pointerType: 'mouse', detail: 1 });
  await listening();
  assert.equal(fake.document.activeElement, fake.prompt);
  assert.deepEqual(focused, [{ preventScroll: true }]);
  assert.deepEqual([fake.prompt.selectionStart, fake.prompt.selectionEnd], [18, 18]);
  // Nothing of it ends the dictation; the bubbles say what they did.
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.equal(fake.dictation.busy('chat'), true);
  assert.equal(fake.chatMic.title, 'Garder ce texte (Ctrl+M)');
  assert.equal(fake.dictation.sendTip('chat'), SEND_NOW);
  // Entrée in the box then (app.js: sendAfterDictation): ended, written at the cursor, sent once.
  const { sent, then } = sender(fake);
  hear(fake, 1);
  fake.dictation.sendAfter('chat', then);
  await settled(() => !fake.dictation.busy());
  assert.deepEqual(sent, ['Un vieux pêcheur, il répare son filet au port.']);

  // The keys (Tab to the microphone, then Entrée or Espace: no pointer): the focus stays on it, and Entrée there is
  // its click, which ends the dictation without sending.
  sent.length = 0;
  fake.prompt.value = '';
  click({ pointerType: '', detail: 0 });
  await listening();
  assert.equal(fake.document.activeElement, fake.chatMic);
  hear(fake, 1);
  fake.chatMic.onclick({ preventDefault() {}, pointerType: '', detail: 0 });
  await settled(() => !fake.dictation.busy());
  assert.deepEqual([fake.prompt.value, sent], ['il répare son filet', []]);
  // A finger: its keyboard on screen would open, the focus stays. Ctrl+M: where it was.
  click({ pointerType: 'touch', detail: 1 });
  await listening();
  assert.equal(fake.document.activeElement, fake.chatMic);
  press(fake, 'Escape', fake.document.body);
  fake.chatMic.focus();
  press(fake, 'm', fake.prompt, { ctrlKey: true });
  await listening();
  assert.equal(fake.document.activeElement, fake.chatMic);
  press(fake, 'Escape', fake.document.body);
  // Another box clicked while the microphone opened: the focus is not taken from it.
  const other = new Field(fake.document, { id: 'negative' });
  fake.document.body.append(other);
  fake.chatMic.onclick({ preventDefault() {}, pointerType: 'mouse', detail: 1 });
  other.focus();
  await listening();
  assert.equal(fake.document.activeElement, other);
  press(fake, 'Escape', fake.document.body);
  // Not in the answer to a question, whose strip takes the place of its words.
  const askMic = fake.dictation.mic('ask');
  fake.ask.append(askMic);
  askMic.focus();
  askMic.onclick({ preventDefault() {}, pointerType: 'mouse', detail: 1 });
  await settled(() => Boolean(fake.ask.querySelector('.dictee')));
  assert.equal(fake.document.activeElement, askMic);
  press(fake, 'Escape', fake.document.body);
  assert.equal(fake.dictation.busy(), false);
});

test('(0.6.514) armed in one conversation, its words never leave in another one shown meanwhile', async () => {
  const fake = dictationOn({ text: 'une vague' });
  let conversation = 'a';
  fake.dictation.adopt(fake.chatMic, 'chat', { scope: () => conversation });
  await fake.dictation.refresh();
  const { sent, then } = sender(fake);
  let answer;
  fake.said.wait = new Promise(done => (answer = done));
  await fake.dictation.toggle('chat');
  hear(fake, 1);
  fake.dictation.sendAfter('chat', then);
  await settled(() => fake.asked('dictation/transcribe').length === 1);
  conversation = 'b';
  answer();
  await settled(() => !fake.dictation.busy());
  assert.equal(fake.prompt.value, '');
  assert.equal(fake.notices.at(-1), 'La case de la dictée n’est plus ouverte. Ce qui a été dit : « une vague »');
  assert.deepEqual(sent, []);
});

test('(21/12) sent in one conversation, another one shown meanwhile: its words leave in its own; gone, they are said', async () => {
  const fake = dictationOn({ text: 'une vague' });
  let conversation = 'a';
  const away = [],
    gone = new Set();
  fake.dictation.adopt(fake.chatMic, 'chat', {
    scope: () => conversation,
    away: (id, words) => !gone.has(id) && away.push([id, words]) > 0,
  });
  await fake.dictation.refresh();
  const { sent, then } = sender(fake);
  const dictate = async (from, to) => {
    conversation = from;
    let answer;
    fake.said.wait = new Promise(done => (answer = done));
    await fake.dictation.toggle('chat');
    hear(fake, 1);
    fake.dictation.sendAfter('chat', then);
    await settled(() => fake.asked('dictation/transcribe').length === dictated + 1);
    dictated++;
    // Another tab opened, or a new conversation (« + »): its words come there, after a moment of « Transcription… »
    // there (the dictation looks at its place every 300 ms: a send let go then was never sent).
    conversation = to;
    await new Promise(done => setTimeout(done, 400));
    answer();
    await settled(() => !fake.dictation.busy());
  };
  let dictated = 0;
  const notices = fake.notices.length;
  await dictate('a', 'b');
  assert.deepEqual(away, [['a', 'une vague']]);
  assert.equal(fake.prompt.value, '');
  assert.equal(fake.notices.length, notices);
  assert.deepEqual(sent, []);
  await dictate('a', '');
  assert.deepEqual(away, [['a', 'une vague'], ['a', 'une vague']]);
  // Its conversation gone (its tab closed before its first message, deleted): said with its words, as before.
  gone.add('c');
  await dictate('c', 'b');
  assert.equal(away.length, 2);
  assert.equal(fake.prompt.value, '');
  assert.equal(fake.notices.at(-1), 'La case de la dictée n’est plus ouverte. Ce qui a été dit : « une vague »');
  assert.deepEqual(sent, []);
  // Not sent (its arrow not pressed): its words never leave by themselves, said as before.
  conversation = 'a';
  let answer;
  fake.said.wait = new Promise(done => (answer = done));
  await fake.dictation.toggle('chat');
  hear(fake, 1);
  const finishing = fake.dictation.finish();
  await settled(() => fake.asked('dictation/transcribe').length === dictated + 1);
  conversation = 'b';
  answer();
  await finishing;
  assert.equal(away.length, 2);
  assert.equal(fake.notices.at(-1), 'La case de la dictée n’est plus ouverte. Ce qui a été dit : « une vague »');
});

test('envoyée puis quittée, une dictée part avec ce qui était déjà écrit et joint, à sa place ; refusée, tout revient', async () => {
  const fake = dictationOn({ text: 'une vague' });
  let conversation = 'a';
  const parties = [],
    rendus = [],
    avis = [],
    aCote = new Map(),
    laisses = new Map(),
    item = { id: 'a', projectId: 'p1' };
  let refus = null;
  const { dictatedAway } = dicteeDuChat({
    state: { saveHistory: true, historyItems: [item], arrivees: { ajouter() {} } },
    api: async (route, corps) => {
      if (refus) throw refus;
      parties.push([route, corps]);
      return Response.json({});
    },
    notice: dit => avis.push(dit),
    asideOf: id => aCote.get(id) ?? null,
    draftLeft: id => {
      const laisse = laisses.get(id);
      laisses.delete(id);
      return laisse ?? null;
    },
    holderOf: id => ({ conversationId: id }),
    storeAttachments: async images => images.map(image => ({ ...image, file: 'original-1.png' })),
    remettreDansLaSaisie: (id, brouillon) => rendus.push([id, brouillon]),
  });
  fake.dictation.adopt(fake.chatMic, 'chat', { scope: () => conversation, away: dictatedAway });
  await fake.dictation.refresh();
  const { then } = sender(fake);
  const dicter = async garder => {
    conversation = 'a';
    fake.prompt.value = 'Dessine , la nuit';
    fake.prompt.setSelectionRange(8, 8);
    let answer;
    const deja = fake.asked('dictation/transcribe').length;
    fake.said.wait = new Promise(done => (answer = done));
    await fake.dictation.toggle('chat');
    hear(fake, 1);
    fake.dictation.sendAfter('chat', then);
    await settled(() => fake.asked('dictation/transcribe').length === deja + 1);
    garder({ text: fake.prompt.value, images: [{ url: 'data:image/png;base64,AA' }], videos: [] });
    conversation = 'b';
    fake.prompt.value = '';
    answer();
    await settled(() => !fake.dictation.busy());
  };
  // Quittée pendant qu'elle travaille (de côté), ou sans rien qui la retienne (son brouillon laissé).
  for (const garder of [brouillon => aCote.set('a', { draft: brouillon }), brouillon => (aCote.clear(), laisses.set('a', brouillon))]) {
    await dicter(garder);
    await settled(() => parties.length === 1);
    const [[route, corps]] = parties.splice(0);
    assert.deepEqual([route, corps.conversationId, corps.project], ['tours', 'a', 'p1']);
    assert.equal(corps.message.content[0].text, 'Dessine une vague, la nuit');
    assert.deepEqual([corps.message.content[1].file, corps.copies], ['original-1.png', { 'original-1.png': 'data:image/png;base64,AA' }]);
    // Parti, il ne revient pas dans sa saisie.
    assert.equal(aCote.get('a')?.draft.text || '', '');
    assert.equal(laisses.size, 0);
  }
  refus = new Error('Moodix ne répond pas.');
  await dicter(brouillon => laisses.set('a', brouillon));
  await settled(() => rendus.length === 1);
  assert.deepEqual([rendus[0][0], rendus[0][1].text, rendus[0][1].images.length], ['a', 'Dessine une vague, la nuit', 1]);
  assert.equal(avis.at(-1), 'Moodix ne répond pas. Votre dictée n’est pas partie : « une vague ».');
});

// ------------------------------------------------------------------ Paramètres › Moodix AI › Dictée
function settingsOn({
  status,
  oui = true,
  devices = [
    { kind: 'audioinput', deviceId: 'default' },
    { kind: 'audioinput', deviceId: 'usb', label: 'Micro USB' },
  ],
  mic = null,
} = {}) {
  const document = fakeDocument(),
    make = (tag, id) => new Element(document, tag, { id }),
    ids = ['dictation-settings', 'dictation-language', 'dictation-model', 'dictation-get'];
  ids.push('dictation-try', 'dictation-meter', 'dictation-state', 'settings');
  const elements = Object.fromEntries(ids.map(id => [id, make('div', id)]));
  elements['dictation-words'] = new Field(document, { id: 'dictation-words' });
  elements['dictation-mic'] = Object.assign(make('select', 'dictation-mic'), { value: '' });
  elements.settings.open = true;
  for (let index = 0; index < 10; index++) elements['dictation-meter'].append(make('i', ''));
  document.body.append(...Object.values(elements));
  const calls = [],
    asked = [],
    said = { status },
    api = async (route, body) => {
      calls.push({ route, body });
      if (route === 'dictation/settings') said.status = { ...said.status, settings: { ...body } };
      return { json: async () => said.status };
    },
    fake = fakePage({ devices }),
    { page } = fake,
    node = (tag, className = '', text = '') => Object.assign(new Element(document, tag, { className }), { textContent: text });
  // The microphone this browser keeps (`mic`).
  page.localStorage.getItem = () => mic;
  // (0.6.800) What the settings are told to keep, as it changes.
  const told = [];
  const ui = setupDictationSettings({
    onChange: () => told.push(JSON.stringify(ui.draft())),
    $: id => elements[id] ?? null,
    node,
    api,
    dictation: { refresh: async () => calls.push({ route: 'refresh' }) },
    demander: async (titre, { mots }) => (asked.push(`${titre} ${mots}`), oui),
    page,
  });
  return { ui, elements, calls, asked, said, fake, told };
}
const STATUS = {
  installed: false,
  model: { name: 'Qwen3-ASR 1.7B', bytes: 2.614 * GIB, left: 2.614 * GIB, license: { name: 'Apache-2.0', url: '' } },
  job: { state: 'idle', error: '' },
  engine: { state: 'stopped', place: null, card: null, error: '' },
  settings: { language: 'fr', words: '' },
  maxSeconds: 120,
};

test('Paramètres › Dictée: its model with its licence, each setting told as it changes', async t => {
  const previous = globalThis.Option;
  globalThis.Option = class extends Element {
    constructor(text, value) {
      super(null, 'option');
      Object.assign(this, { textContent: text, value });
    }
  };
  t.after(() => (globalThis.Option = previous));
  const { ui, elements, calls, told } = settingsOn({ status: STATUS });
  await ui.load();
  assert.equal(elements['dictation-model'].textContent, 'Qwen3-ASR 1.7B, d’Alibaba · 2,6 Go à télécharger · Apache 2.0');
  assert.equal(elements['dictation-get'].textContent, 'Télécharger');
  assert.equal(elements['dictation-get'].title, 'Licence Apache 2.0 : usage personnel et commercial permis.');
  assert.equal(elements['dictation-try'].disabled, true);
  assert.equal(elements['dictation-try'].title, 'Installez d’abord le modèle.');
  const [french, english] = elements['dictation-language'].children;
  assert.deepEqual([french, english].map(choice => choice.getAttribute('aria-checked')), ['true', 'false']);
  // The microphones of the browser, the system's first (its « default » and « communications » are that one).
  await settled(() => elements['dictation-mic'].children.length === 2);
  assert.deepEqual(
    elements['dictation-mic'].children.map(option => [option.textContent, option.value]),
    [
      ['Micro par défaut de Windows', ''],
      ['Micro USB', 'usb'],
    ],
  );
  // (0.6.800) No « Enregistrer »: a choice is told at once (the settings keep it then), the words once their field
  // is left, never at each key; a save refused goes back (revert).
  assert.deepEqual(told, []);
  english.onclick();
  assert.equal(told.length, 1);
  elements['dictation-words'].value = 'Moodix, Krea';
  elements['dictation-words'].oninput();
  assert.equal(told.length, 1);
  elements['dictation-words'].onchange();
  assert.deepEqual(told.map(draft => JSON.parse(draft).words), ['', 'Moodix, Krea']);
  assert.equal(ui.dirty(), true);
  assert.deepEqual(ui.draft(), { language: 'en', words: 'Moodix, Krea', mic: '' });
  ui.revert();
  assert.equal(ui.dirty(), false);
  assert.equal(french.getAttribute('aria-checked'), 'true');
  english.onclick();
  await ui.save();
  assert.deepEqual(calls.filter(call => call.route === 'dictation/settings').map(call => call.body), [{ language: 'en', words: '' }]);
  assert.equal(ui.dirty(), false);
  // Saved again unchanged: nothing asked of the server.
  await ui.save();
  assert.equal(calls.filter(call => call.route === 'dictation/settings').length, 1);
});

test('Paramètres › Dictée: « Retirer » asks first, and where it runs is said once loaded', async t => {
  const previous = globalThis.Option;
  globalThis.Option = class extends Element {
    constructor(text, value) {
      super(null, 'option');
      Object.assign(this, { textContent: text, value });
    }
  };
  t.after(() => (globalThis.Option = previous));
  const installed = { ...STATUS, installed: true, model: { ...STATUS.model, left: 0 } };
  let { ui, elements, calls, asked } = settingsOn({ status: installed, oui: false });
  await ui.load();
  assert.equal(elements['dictation-model'].textContent, 'Qwen3-ASR 1.7B · installé · 2,6 Go');
  assert.equal(elements['dictation-get'].textContent, 'Retirer');
  assert.equal(elements['dictation-try'].disabled, false);
  elements['dictation-get'].onclick();
  await settled(() => asked.length === 1);
  assert.match(asked[0], /^Retirer la dictée de cet ordinateur \? Son modèle \(2,6 Go\)/);
  assert.equal(calls.some(call => call.route === 'dictation/remove'), false);
  ({ ui, elements, calls, asked } = settingsOn({ status: installed, oui: true }));
  await ui.load();
  elements['dictation-get'].onclick();
  await settled(() => calls.some(call => call.route === 'refresh'));
  assert.equal(calls.some(call => call.route === 'dictation/remove'), true);
});

test('(0.6.455) Paramètres › Dictée: tips, microphones plugged in, « Essayer » let go out of sight', async t => {
  const previous = globalThis.Option;
  globalThis.Option = class extends Element {
    constructor(text, value) {
      super(null, 'option');
      Object.assign(this, { textContent: text, value });
    }
  };
  t.after(() => (globalThis.Option = previous));
  const { ui, elements, said, fake } = settingsOn({ status: STATUS });
  await ui.load();
  // As public/help-tips.mjs makes them: the title taken into the bubble. The model come, they go.
  for (const id of ['dictation-get', 'dictation-try']) elements[id].dataset.tip = elements[id].title;
  said.status = { ...STATUS, installed: true, model: { ...STATUS.model, left: 0 } };
  await ui.load();
  assert.equal(elements['dictation-try'].disabled, false);
  assert.deepEqual([elements['dictation-try'].dataset.tip, elements['dictation-get'].dataset.tip], [undefined, undefined]);
  // A microphone plugged in while the settings are open: in the list at once.
  await settled(() => elements['dictation-mic'].children.length === 2);
  fake.devices.push({ kind: 'audioinput', deviceId: 'casque', label: 'Casque' });
  for (const run of fake.plugged) run();
  await settled(() => elements['dictation-mic'].children.length === 3);
  assert.equal(elements['dictation-mic'].children[2].textContent, 'Casque');
  // « Essayer », then another tab of the settings: the microphone is let go.
  elements['dictation-try'].onclick();
  await settled(() => Boolean(fake.nodes[0]?.port.onmessage));
  fake.nodes[0].port.onmessage({ data: { level: 0.1 } });
  assert.ok(elements['dictation-meter'].children.some(segment => segment.classList.contains('is-on')));
  elements['dictation-settings'].hidden = true;
  fake.nodes[0].port.onmessage({ data: { level: 0.1 } });
  assert.equal(fake.tracks.at(-1).stopped, true);
  assert.equal(elements['dictation-try'].textContent, 'Essayer');
});

test('débranché pendant « Essayer », le micro est lâché et la raison dite', async t => {
  poserLeMonde({ Option: class extends Element {} }, t);
  const { ui, elements, fake } = settingsOn({ status: { ...STATUS, installed: true } });
  await ui.load();
  elements['dictation-try'].onclick();
  await settled(() => Boolean(fake.nodes[0]?.port.onmessage));
  for (const run of fake.tracks.at(-1).ended) run();
  assert.equal(fake.tracks.at(-1).stopped, true);
  assert.equal(elements['dictation-try'].textContent, 'Essayer');
  assert.equal(elements['dictation-state'].textContent, 'Ce micro n’est pas branché.');
});

test('(0.6.455) the microphone chosen is said unplugged only where the browser says which are there', async t => {
  const previous = globalThis.Option;
  globalThis.Option = class extends Element {
    constructor(text, value) {
      super(null, 'option');
      Object.assign(this, { textContent: text, value });
    }
  };
  t.after(() => (globalThis.Option = previous));
  const listed = async devices => {
    const { ui, elements } = settingsOn({ status: STATUS, devices, mic: 'usb' });
    await ui.load();
    await settled(() => elements['dictation-mic'].children.length > 1);
    return elements['dictation-mic'].children.map(option => option.textContent);
  };
  // Before a microphone is allowed, the browser lists them without their identifiers: it may be there.
  assert.deepEqual(await listed([{ kind: 'audioinput', deviceId: '', label: '' }]), ['Micro par défaut de Windows', 'Micro choisi']);
  assert.deepEqual(await listed([{ kind: 'audioinput', deviceId: 'casque', label: 'Casque' }]), [
    'Micro par défaut de Windows',
    'Casque',
    'Micro choisi (débranché)',
  ]);
});
