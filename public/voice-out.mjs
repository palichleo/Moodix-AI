import { voiceChain } from './voice-chain.mjs';
import { sentences, speakable } from './voice-words.mjs';

/**
 * (0.6.523) The voice of the conversation vocale (claude_design/vocal-continu-30-11, PLAN.md, part 6), behind one
 * small interface whatever says it: `say(text)` puts a phrase after those being said and resolves once it is said
 * (or cut), `stop()` cuts all of it at once, `speaking()` says whether something is said or waits to be, `onchange`
 * follows it. Three engines:
 * - 'system': the voice of the browser (speechSynthesis), French, a little fast; nothing to download. On Windows,
 *   Microsoft Hortense or Julie (the three French voices Brave gives a page there are offline: outil/voix-systeme.mjs).
 * - 'pocket' (0.6.524): Pocket TTS « estelle », on this computer (lib/voice.mjs). Each sentence is asked of the
 *   server as soon as the one before has come, its sound streamed in pieces (WAV, PCM 16 bits, mono) and laid end to
 *   end by Web Audio, without a gap; « stop » cuts the pieces playing and lets the request go. Its sound goes
 *   through his chain (public/voice-chain.mjs) on its way to the speakers; the voice of the system cannot.
 * - 'silent': for the checks (scripts/check-ui.mjs, tests): nothing is played, what would have been said is counted
 *   in `window.__voiceSaid`, and it lasts as long as it would (`silentMs` a character).
 */
export const ENGINES = ['system', 'pocket', 'silent'];
/** What the voice says when it stopped for want of memory (his request: a clear message, the rest goes on). */
export const NO_MEMORY =
  'Plus assez de mémoire pour la voix : la conversation vocale s’est arrêtée. Le reste continue.';
const MEMORY = /m[ée]moire|memory|MemoryError|alloc|ENOMEM|3221225477|0xC0000005/i;
/** Whether a failure is one of memory (said NO_MEMORY), from its words. */
export const outOfMemory = error => MEMORY.test(String(error?.message ?? error ?? ''));

/** The voice of the system the browser gives in French: Hortense, then Julie, then any French one. */
export function frenchVoice(voices) {
  const french = (voices ?? []).filter(voice => /^fr(?:[-_]|$)/i.test(voice.lang ?? ''));
  return (
    french.find(voice => /Hortense/i.test(voice.name)) ??
    french.find(voice => /Julie/i.test(voice.name)) ??
    french.find(voice => /^fr[-_]FR$/i.test(voice.lang)) ??
    french[0] ??
    null
  );
}

/** The header of a WAV streamed by lib/voice.mjs: its rate, and where its samples begin (PCM 16 bits, mono). */
export function wavHeader(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    text = (at, length) => String.fromCharCode(...bytes.subarray(at, at + length));
  // (0.6.547, L7) Its first piece shorter than the start of a header: the rest is waited for.
  if (bytes.length < 12) return null;
  if (text(0, 4) !== 'RIFF' || text(8, 4) !== 'WAVE') throw new Error('son de la voix illisible');
  let at = 12,
    rate = 0;
  while (at + 8 <= bytes.length) {
    const id = text(at, 4),
      size = view.getUint32(at + 4, true);
    if (id === 'fmt ') {
      if (at + 24 > bytes.length) return null;
      const pcm = view.getUint16(at + 8, true) === 1,
        mono = view.getUint16(at + 10, true) === 1,
        bits16 = view.getUint16(at + 22, true) === 16;
      if (!pcm || !mono || !bits16) throw new Error('son de la voix illisible');
      rate = view.getUint32(at + 12, true);
    } else if (id === 'data') return rate ? { rate, start: at + 8 } : null;
    at += 8 + size + (size % 2);
  }
  return null;
}

/**
 * `onfallback(error)` (0.6.547, D7): Pocket failed for another reason than memory (removed, stopped by « Arrêter le
 * modèle »): the voice of the system says the phrase again and those after it, and the page is told.
 */
export function setupVoiceOut({ api, page = globalThis.window, onchange = () => {}, onfallback = null } = {}) {
  const synth = page?.speechSynthesis;
  let engine = 'system',
    // The phrases waiting, the one being said ({ text, done, cut }), and the time the last one ended.
    queue = [],
    current = null,
    // Web Audio for Pocket: made at the first phrase (the click of the button allowed its sound).
    context = null,
    // His chain on the voice, between the pieces and the speakers (public/voice-chain.mjs).
    chain = null,
    playing = new Set(),
    tune = {},
    // (0.6.547, L4) The stop of the voice asked of the server: the next phrase is asked after it, never cut by it.
    hushed = null;
  let systemVoice = null;
  const pickVoice = () => {
    systemVoice = frenchVoice(synth?.getVoices?.() ?? []);
  };
  pickVoice();
  synth?.addEventListener?.('voiceschanged', pickVoice);

  function changed() {
    try {
      onchange(speaking());
    } catch {
      // The page follows it as it can.
    }
  }
  const speaking = () => Boolean(current || queue.length);
  /**
   * (0.6.547, D4) Whether a sound is really heard: a phrase waiting for Pocket to start (3 to 10 s, cold) is none,
   * and what the user says meanwhile is no echo of it.
   */
  const sounding = () => Boolean(current?.sounding);
  function heard(phrase) {
    if (phrase.sounding || phrase !== current) return;
    phrase.sounding = true;
    changed();
  }

  /** Whether this engine can speak here (the system voice: a browser that has one). */
  function available(name = engine) {
    if (name === 'system') return Boolean(synth && page.SpeechSynthesisUtterance);
    if (name === 'pocket') return Boolean(page?.AudioContext || page?.webkitAudioContext);
    return name === 'silent';
  }

  /** Made at the click on the button: a context of Web Audio allowed to sound (Pocket's). */
  function prepare(name, options = {}) {
    engine = ENGINES.includes(name) ? name : 'system';
    tune = options;
    if (engine === 'pocket' && !context) {
      const Made = page.AudioContext || page.webkitAudioContext;
      context = new Made({ latencyHint: 'interactive' });
      chain = voiceChain(context);
      chain.output.connect(context.destination);
    }
    if (context?.state === 'suspended') void context.resume().catch(() => {});
  }

  /** A phrase said after those before it; resolves once said or cut, rejects when the voice failed. */
  function say(text) {
    const words = speakable(text);
    if (!words) return Promise.resolve(false);
    return new Promise((resolve, reject) => {
      queue.push({ text: words, resolve, reject, cut: false, controller: null });
      changed();
      if (!current) void next();
    });
  }
  async function next() {
    current = queue.shift() ?? null;
    changed();
    if (!current) return;
    const phrase = current;
    try {
      if (engine === 'silent') await saySilent(phrase);
      else if (engine === 'pocket') await sayPocket(phrase);
      else await saySystem(phrase);
      phrase.resolve(!phrase.cut);
    } catch (error) {
      if (phrase.cut) phrase.resolve(false);
      else if (engine === 'pocket' && onfallback && available('system') && !outOfMemory(error)) {
        // (0.6.547, D7) Said again by the voice of the system, with those after it.
        engine = 'system';
        phrase.sounding = false;
        queue.unshift(phrase);
        current = null;
        try {
          onfallback(error);
        } catch {
          // The page is told as it can.
        }
        return void next();
      } else {
        // The voice failed: nothing after it is said either.
        for (const waiting of queue.splice(0)) waiting.resolve(false);
        phrase.reject(error);
      }
    }
    if (current === phrase) {
      current = null;
      void next();
    }
  }

  function saySilent(phrase) {
    const said = (page.__voiceSaid ??= []);
    said.push(phrase.text);
    heard(phrase);
    return new Promise(resolve => {
      // (Read at each phrase: a check makes one long, to hear « stop » over it.)
      const each = Number(page.moodixVoiceTune?.silentMs ?? tune.silentMs) || 40;
      phrase.timer = page.setTimeout(resolve, Math.min(8000, phrase.text.length * each));
      phrase.stop = resolve;
    });
  }

  function saySystem(phrase) {
    if (!available('system')) return Promise.reject(new Error('ce navigateur n’a pas de voix'));
    return new Promise((resolve, reject) => {
      const utterance = new page.SpeechSynthesisUtterance(phrase.text);
      utterance.lang = systemVoice?.lang || 'fr-FR';
      if (systemVoice) utterance.voice = systemVoice;
      // A little fast (« une voix lit rapidement un petit résumé »).
      utterance.rate = 1.15;
      utterance.onstart = () => heard(phrase);
      utterance.onend = () => resolve();
      utterance.onerror = event =>
        ['interrupted', 'canceled'].includes(event.error) ? resolve() : reject(new Error(event.error || 'voix'));
      phrase.stop = () => {
        synth.cancel();
        resolve();
      };
      synth.speak(utterance);
    });
  }

  /**
   * (0.6.524) Pocket: each sentence asked in turn, its pieces scheduled end to end on the clock of Web Audio. The
   * next sentence is asked as soon as this one has come whole (it comes 5 to 7 times faster than it is said), so that
   * its first piece is there before the last of this one has been played.
   */
  async function sayPocket(phrase) {
    if (!context) prepare('pocket', tune);
    if (hushed) await hushed;
    let at = context.currentTime + 0.05;
    for (const sentence of sentences(phrase.text)) {
      if (phrase.cut) return;
      phrase.controller = new AbortController();
      const response = await api('voice/speak', { text: sentence }, { signal: phrase.controller.signal });
      const reader = response.body.getReader(),
        read = () => reader.read().catch(error => (phrase.cut ? { done: true } : explained(error)));
      let header = null,
        held = new Uint8Array(0);
      for (;;) {
        const { value, done } = await read();
        if (phrase.cut) return void reader.cancel().catch(() => {});
        if (done) break;
        const bytes = new Uint8Array(held.length + value.length);
        bytes.set(held);
        bytes.set(value, held.length);
        held = bytes;
        if (!header) {
          header = wavHeader(held);
          if (!header) continue;
          held = held.subarray(header.start);
        }
        const whole = held.length - (held.length % 2);
        if (!whole) continue;
        at = schedule(held.subarray(0, whole), header.rate, at);
        heard(phrase);
        held = held.subarray(whole);
      }
    }
    // Resolved once its last piece has been played.
    const left = Math.max(0, at - context.currentTime);
    await new Promise(resolve => {
      phrase.timer = page.setTimeout(resolve, left * 1000 + 30);
      phrase.stop = resolve;
    });
  }
  /**
   * (0.6.547, L3) The sound of a phrase cut off (« network error »): what the voice said of it, when it said
   * something (lib/voice.mjs, engine.phrase: its memory, read by outOfMemory), else the error itself.
   */
  async function explained(error) {
    await new Promise(resolve => page.setTimeout(resolve, 200));
    const said = await api('voice').then(answer => answer.json(), () => null).catch(() => null);
    throw said?.engine?.phrase ? new Error(said.engine.phrase) : error;
  }
  function schedule(pcm, rate, at) {
    const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength),
      count = pcm.length / 2,
      buffer = context.createBuffer(1, count, rate),
      channel = buffer.getChannelData(0);
    for (let index = 0; index < count; index++) channel[index] = view.getInt16(index * 2, true) / 32768;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(chain.input);
    // Late (the page was busy): from now on, never in the past, where Web Audio would cut its start.
    const start = Math.max(at, context.currentTime + 0.01);
    source.start(start);
    playing.add(source);
    source.onended = () => playing.delete(source);
    return start + buffer.duration;
  }

  /** Cuts everything at once: the phrase being said, those waiting, the sound already scheduled. */
  function stop() {
    for (const waiting of queue.splice(0)) waiting.resolve(false);
    const phrase = current;
    if (phrase) {
      phrase.cut = true;
      phrase.controller?.abort();
      page.clearTimeout(phrase.timer);
      phrase.stop?.();
    }
    for (const source of playing) {
      try {
        source.stop();
      } catch {
        // Already ended.
      }
    }
    playing.clear();
    if (engine === 'system') synth?.cancel?.();
    if (engine === 'pocket' && phrase) {
      const asked = (hushed = api('voice/stop', {})
        .catch(() => {})
        .finally(() => {
          if (hushed === asked) hushed = null;
        }));
    }
    changed();
  }

  /** The mode left: nothing more is said, and the sound of the page is let go. */
  function close() {
    stop();
    chain?.close();
    if (context && context.state !== 'closed') void context.close().catch(() => {});
    context = null;
    chain = null;
  }

  // (0.6.556, h1) The words heard now, for what the page underlines of them ('' when none sounds).
  const saying = () => (current?.sounding ? current.text : '');
  return { prepare, say, stop, close, speaking, sounding, saying, available, engine: () => engine };
}
