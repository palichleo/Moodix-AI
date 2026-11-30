import {
  BLOCKED,
  MIC_KEY,
  NO_MIC,
  UNAVAILABLE,
  WORKLET,
  barHeight,
  insertion,
  resampled,
  wavOf,
} from './dictation.mjs';
import { NO_MEMORY, outOfMemory, setupVoiceOut } from './voice-out.mjs';
import { sentences, trimmed } from './voice-words.mjs';

/**
 * (0.6.523) La conversation vocale, expérimentale (claude_design/vocal-continu-30-11, V1 to V9, PLAN.md; his « on
 * part sur ça » of 30/11): a second button in the bar of the Chat, the wave, at the left of the microphone of the
 * dictation, with an amber dot (« expérimental », no word). A click and it listens without end: each phrase, cut on
 * a silence, is written by the dictation (Qwen3-ASR, lib/dictation.mjs) and leaves as if it had been typed. The model
 * answers in writing, with one short line to say first (« VOIX : », measured 13 times out of 13 by the coordinator
 * on the local 9B), which the page takes out of what is shown and kept, and a voice says it (public/voice-out.mjs).
 * - « stop », « arrête », « chut »… (the application hears them, never the chat model) cut the voice at once, and the
 *   reply under way as « Annuler » does; never a generation, never a card that waits.
 * - While Moodix speaks, and 300 ms after, only those words act (the echo).
 * - For a creation, the phrase is the application's (« Je lance l'image. »): the model spoke of it as made.
 * - No reflection in this mode (its first phrase came 2.2 to 5.3 s later with it).
 * - It ends at a click, at Échap, after three minutes without a word, or when the Chat leaves the screen.
 * Nothing changes for whoever does not press it: the dictation, its one-press send (0.6.514) and the Chat are the same.
 */
export const START_PHRASE = 'Que voulez-vous créer ?';
export const PLACEHOLDER = 'Parlez : Moodix écoute.';
export const TIP = 'Conversation vocale · expérimental';
export const LIVE_TIP = 'Quitter la conversation vocale (Échap)';
export const NO_VOICE =
  'Conversation vocale indisponible : la voix de Moodix n’est pas installée. ' +
  'Installez-la dans Paramètres › Moodix AI › Voix.';
const UNSUPPORTED = 'Ce navigateur ne donne pas le micro à cette page.';
const ELSEWHERE = 'Une dictée est déjà en cours.';
const TAKEN = 'Le micro est pris par un autre programme. Fermez-le, puis réessayez.';
/**
 * What the model is asked, at the end of the last message of the user (the consigne of the Chat stays the same, so
 * that llama.cpp reads the start of the conversation again from its cache). The words the coordinator measured, with
 * « sans te nommer » (his decision of 30/11: the voice does not name itself).
 */
export const VOICE_NOTE =
  '\n\n(Mode vocal : commence toujours ta réponse par une seule phrase courte, à dire à voix haute, sur sa ' +
  'propre ligne, précédée de « VOIX : ». Elle dit l’essentiel de ta réponse en langage parlé, sans liste ni ' +
  'symbole, sans te nommer. Puis saute une ligne et réponds normalement.)';

/** The messages of a request with the consigne of the mode at the end of the last message of the user. */
export function withVoiceNote(messages) {
  const list = [...(messages ?? [])],
    at = list.findLastIndex(message => message?.role === 'user');
  if (at < 0) return list;
  const message = list[at],
    content = message.content;
  list[at] = {
    ...message,
    content: Array.isArray(content)
      ? [...content, { type: 'text', text: VOICE_NOTE.trim() }]
      : String(content ?? '') + VOICE_NOTE,
  };
  return list;
}

// ------------------------------------------------------------------ the words of stop
const STOPS = new Set(['stop', 'stoppe', 'arrête', 'arrete', 'arrêtez', 'attends', 'attendez', 'chut']);
/** The words of a phrase heard, in lower case, without its punctuation (« Arrête-toi ! » → arrête, toi). */
const wordsOf = text =>
  String(text ?? '')
    .toLowerCase()
    .replace(/[’']/g, ' ')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/-/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
/**
 * Whether a phrase heard is a word of stop: one of them, nearly alone (three words at most, under 1.5 s), so that
 * « Fais-moi un panneau stop sous la pluie » leaves as a request (PLAN.md, part 3).
 */
export function isStop(text, seconds = 0) {
  const words = wordsOf(text);
  if (!words.length || words.length > 3 || seconds >= 1.5) return false;
  if (words.some(word => STOPS.has(word))) return true;
  return words.join(' ').includes('tais toi') || words.join(' ').includes('taisez vous');
}

// ------------------------------------------------------------------ the phrases of the application
/**
 * What the voice says of a call of the model, in place of its line: the creation is to come or waits, never made
 * (« Voici une image… comme demandé », measured). Null for what is not a creation (a reading, a call sent back).
 * Never « Moodix » in them (his decision of 30/11).
 */
export function creationPhrase(request) {
  if (!request) return null;
  if (request.missing) return 'Il manque un fichier pour cette création.';
  const kind = request.kind ?? '';
  if (kind === 'film') return 'Le film attend votre accord.';
  if (['retry', 'invalid', 'resource', 'output', 'outputs'].includes(kind)) return null;
  const verb = request.tool || request.call?.function?.name || '',
    media = request.mediaType || (verb === 'create_video' ? 'video' : verb === 'create_audio' ? 'audio' : '');
  if (kind === 'character' || media === 'video')
    return request.autoAllow === true ? 'Je lance la vidéo.' : 'La vidéo attend votre accord.';
  if (media === 'audio') return request.autoAllow === true ? 'Je lance le son.' : 'Le son attend votre accord.';
  const total = Number(request.series?.total) || 0;
  return total > 1 ? `Je lance les ${total} images.` : 'Je lance l’image.';
}

/**
 * The first sentence of an answer that had no line to say, when it is a true sentence (PLAN.md: not one that ends
 * on « : », nor a list, a code, a title); '' otherwise.
 */
export function firstSentence(text) {
  const start = String(text ?? '').trimStart();
  if (!start || /^(?:[-*+•#>|`]|\d+[.)]\s)/.test(start)) return '';
  const line = start.split('\n')[0],
    first = sentences(line)[0] ?? '';
  if (!first || /:\s*$/.test(first) || first.split(/\s+/).length < 3) return '';
  return trimmed(first, { most: 1 });
}

// ------------------------------------------------------------------ the line « VOIX : »
const HEAD = /^\s*(?:[*_]{1,2})?\s*voix\s*(?:[*_]{1,2})?\s*[:：]\s*(?:[*_]{1,2})?\s*/i;
/** Whether what came so far may still become « VOIX : » (held until it is known). */
const mayBeHead = text => {
  const bare = text.replace(/[\s*_]/g, '').toLowerCase().replace('：', ':');
  return text.length < 16 && 'voix:'.startsWith(bare);
};
/**
 * The line to say read in the stream of one turn, which takes it out of what is shown (`feed` returns what goes on
 * screen). `next()` at each answer of the model in the turn (`quiet`: an answer whose text is withheld, or the words
 * over a card); `ended(request)` after it, which says the line, the phrase of the creation, or the first sentence.
 * `say(text)` speaks; nothing is said while it says no (the mode left).
 */
export function voiceTurn({ say = () => {} } = {}) {
  let phase = 'head',
    held = '',
    line = null,
    body = '',
    quiet = false,
    // Something said in this answer already (its line, or the first sentence).
    said = false;
  const turn = { made: false, spoke: false, over: false };
  const speak = text => {
    const words = trimmed(text);
    if (!words || quiet || turn.over) return;
    turn.spoke = true;
    say(words);
  };
  /** The first text after the line: the line was not for a call, it is said. */
  function textCame() {
    if (line !== null && !said) {
      said = true;
      speak(line);
    }
  }
  function feed(piece) {
    if (phase === 'body') {
      body += piece;
      if (piece.trim()) textCame();
      return piece;
    }
    held += piece;
    for (;;) {
      if (phase === 'head') {
        const found = HEAD.exec(held);
        // (Its marks may go on in the next piece: « **VOIX :** » cut after its first star.)
        if (found && found[0].length === held.length) return '';
        if (found) {
          phase = 'line';
          held = held.slice(found[0].length);
          continue;
        }
        if (mayBeHead(held)) return '';
        phase = 'body';
        const out = held;
        held = '';
        body += out;
        return out;
      }
      if (phase === 'line') {
        const end = held.indexOf('\n');
        if (end < 0) {
          // A line that never ends (no newline after 400 characters): what follows is the answer.
          if (held.length < 400) return '';
          line = held;
          held = '';
          phase = 'gap';
          return '';
        }
        line = held.slice(0, end).replace(/[*_]+$/, '').trim();
        held = held.slice(end + 1);
        phase = 'gap';
        continue;
      }
      // 'gap': the blank line after the line to say.
      held = held.replace(/^\s+/, '');
      if (!held) return '';
      phase = 'body';
      const out = held;
      held = '';
      body += out;
      textCame();
      return out;
    }
  }
  /** What the stream held back at its end (a short answer that might have begun with « VOIX »), for the screen. */
  function ended(request = null) {
    let out = '';
    if (phase === 'head') out = HEAD.test(held) ? '' : held;
    else if (phase === 'line' && held.trim()) line = held.trim();
    body += out;
    held = '';
    phase = 'body';
    const creation = creationPhrase(request);
    if (creation) {
      if (!request.missing) turn.made = true;
      speak(creation);
    } else if (!request && !said) {
      said = true;
      if (line !== null) speak(line);
      // No line in this answer: its first sentence, if it is one (PLAN.md, « le filet »).
      else speak(firstSentence(body));
    }
    return out;
  }
  function next({ quiet: still = false } = {}) {
    phase = 'head';
    held = '';
    line = null;
    body = '';
    said = false;
    quiet = Boolean(still);
  }
  function close() {
    turn.over = true;
  }
  return Object.assign(turn, { feed, ended, next, close });
}

// ------------------------------------------------------------------ the phrases heard
/**
 * The phrases cut in what the microphone hears (PLAN.md, part 1), on the level the worklet of the dictation gives of
 * each piece of 40 ms (RMS): a phrase begins after `startMs` above the threshold, ends after `silenceMs` under it,
 * lasts `longest` seconds at most; under `shortest` seconds of speech it is a noise. The threshold follows the
 * noise of the room (4 times its level, never under −40 dB), or is `threshold`. The 300 ms before its start are
 * kept, so that its first word is whole. `feed` returns { type: 'start' }, { type: 'phrase', samples, seconds },
 * { type: 'noise' } or null.
 */
export function cutter({
  rate = 16000,
  startMs = 150,
  silenceMs = 700,
  longest = 30,
  shortest = 0.4,
  threshold = 0,
  beforeMs = 300,
} = {}) {
  let speaking = false,
    above = 0,
    below = 0,
    total = 0,
    floor = null,
    pieces = [],
    before = [];
  const lengthOf = list => list.reduce((sum, piece) => sum + piece.length, 0);
  function limit() {
    return threshold || Math.max(0.01, (floor ?? 0) * 4);
  }
  function feed(samples, level) {
    const ms = (samples.length / rate) * 1000,
      value = Number(level) || 0;
    if (!speaking) {
      // The noise of the room, followed slowly up and quickly down.
      floor = floor === null ? value : value < floor ? floor * 0.7 + value * 0.3 : floor * 0.99 + value * 0.01;
      before.push(samples);
      while (lengthOf(before) - before[0].length > (rate * beforeMs) / 1000) before.shift();
      above = value >= limit() ? above + ms : 0;
      if (above < startMs) return null;
      speaking = true;
      pieces = before;
      before = [];
      total = above;
      below = 0;
      return { type: 'start' };
    }
    pieces.push(samples);
    total += ms;
    // Under 60 % of the threshold, a silence (a voice that trails off is not cut in the middle of a word).
    below = value >= limit() * 0.6 ? 0 : below + ms;
    const tooLong = total >= longest * 1000 && below >= 150;
    if (below < silenceMs && !tooLong && total < (longest + 5) * 1000) return null;
    speaking = false;
    above = 0;
    const seconds = (total - below) / 1000,
      // The silence that ended it, but 200 ms of it.
      drop = Math.max(0, Math.round(((below - 200) / 1000) * rate)),
      all = new Float32Array(Math.max(0, lengthOf(pieces) - drop));
    let at = 0;
    for (const piece of pieces) {
      if (at >= all.length) break;
      all.set(piece.subarray(0, Math.min(piece.length, all.length - at)), at);
      at += piece.length;
    }
    pieces = [];
    if (seconds < shortest) return { type: 'noise', seconds };
    return { type: 'phrase', samples: all, seconds };
  }
  return { feed, speaking: () => speaking };
}

// ------------------------------------------------------------------ the mode
const RATE = 16000;
const HUSH_MS = 300;
const STOP_MS = 1200;
const IDLE_MS = 3 * 60000;
// A phrase that may be « stop » is shorter than this; longer, it is not even written while Moodix speaks.
const STOP_SECONDS = 1.5;

function refusal(error) {
  const name = error?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return BLOCKED;
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return NO_MIC;
  if (name === 'NotReadableError' || name === 'AbortError') return TAKEN;
  return `Le micro n’a pas pu s’ouvrir (${error?.message || error}).`;
}

/**
 * The mode, on its button (`button`, #live) in the bar of the Chat. `hooks`, from app.js:
 * - `phase()`: '' when nothing is under way, 'reply' while Moodix writes, 'making' while a creation is made or a card
 *   waits (then a phrase heard is written in the box, not sent: lot 4 will send it at the end);
 * - `send(text)`: the phrase leaves as a message typed; `write(text)`: it goes in the box;
 * - `interrupt()`: the reply under way stops, as « Annuler »;
 * - `field()`: the box of the Chat. `icon(name)`: an icon of the page. `dictation`: its setup (busy, status).
 */
export function setupVoiceMode({ api, notice = () => {}, icon, page = globalThis.window, dictation, hooks, button }) {
  const document = page?.document;
  const out = setupVoiceOut({ api, page, onchange: speaking => spoke(speaking) });
  let session = null,
    // Why the button is greyed after a failure (the microphone refused, the memory), until a start works.
    failed = '',
    voiceStatus = null,
    turn = null;
  const element = (tag, className = '', text = '') => {
    const made = document.createElement(tag);
    if (className) made.className = className;
    if (text) made.textContent = text;
    return made;
  };
  const now = () => page.performance?.now?.() ?? Date.now();
  /** What is under way: '', 'reply', or 'making' (a creation of this turn too, before the server says it). */
  const phase = () => {
    const said = hooks.phase?.() ?? '';
    return said === 'reply' && turn?.made ? 'making' : said;
  };
  const supported = () =>
    Boolean(
      page?.isSecureContext &&
        page.navigator?.mediaDevices?.getUserMedia &&
        page.AudioWorkletNode &&
        (page.AudioContext || page.webkitAudioContext),
    );
  const tune = () => {
    try {
      return { ...(page.moodixVoiceTune ?? {}) };
    } catch {
      return {};
    }
  };
  /** The voice that speaks: Pocket once installed (0.6.524), the system's before; 'silent' for the checks. */
  function engineNow(options = tune()) {
    if (options.engine) return options.engine;
    if (voiceStatus?.installed) return 'pocket';
    return out.available('system') ? 'system' : '';
  }
  async function readVoice() {
    try {
      voiceStatus = await (await api('voice')).json();
    } catch {
      // No voice of its own here (a server before 0.6.524): the system's.
      voiceStatus = null;
    }
    paint();
    return voiceStatus;
  }

  function why() {
    if (session) return '';
    if (!supported()) return UNSUPPORTED;
    if (dictation?.status?.() && !dictation.status().installed) return UNAVAILABLE;
    if (!engineNow()) return NO_VOICE;
    return failed;
  }
  function paint() {
    if (!button) return;
    const live = Boolean(session),
      reason = why(),
      form = button.closest?.('#chat-form');
    button.classList.toggle('is-live', live);
    button.setAttribute('aria-pressed', String(live));
    if (reason) button.setAttribute('aria-disabled', 'true');
    else button.removeAttribute('aria-disabled');
    const tip = live ? LIVE_TIP : reason || TIP;
    button.setAttribute('aria-label', live ? LIVE_TIP : TIP);
    if (button.dataset.tip !== tip) button.title = tip;
    form?.classList.toggle('is-live-mode', live);
    paintStrip();
  }

  // ------------------------------------------------------------------ the strip
  function strip(mine) {
    const made = element('span', 'dictation-strip in-chat live-strip'),
      mark = element('span', 'live-mark-place'),
      bars = element('span', 'dictation-bars');
    made.setAttribute('role', 'status');
    mark.setAttribute('aria-hidden', 'true');
    bars.setAttribute('aria-hidden', 'true');
    for (let index = 0; index < 34; index++) bars.append(element('i', index >= 30 ? 'is-now' : ''));
    mine.said = element('span', 'sr-only', 'Conversation vocale : écoute');
    made.append(mine.said, mark, bars);
    mine.mark = mark;
    mine.bars = [...bars.children];
    return made;
  }
  /** What the strip shows: the square a moment after « stop », Moodix speaking (hushed), a phrase gone, listening. */
  function look(mine) {
    if (now() < mine.stopUntil) return 'stop';
    if (out.speaking() || now() < mine.hushUntil) return 'hushed';
    const waiting = mine.sending || (mine.sentAt && now() - mine.sentAt < 2500) || (turn && !turn.over && !turn.spoke);
    return waiting && phase() !== 'making' ? 'writing' : 'listen';
  }
  function paintStrip() {
    const mine = session;
    if (!mine?.strip) return;
    const kind = look(mine);
    if (mine.kind !== kind) {
      mine.kind = kind;
      const mark =
        kind === 'stop' ? icon('stop') : element('span', kind === 'writing' ? 'dictation-ring' : 'dictation-dot');
      if (kind === 'stop') mark.classList.add('live-stop');
      mine.mark.replaceChildren(mark);
      mine.strip.classList.toggle('is-hushed', kind === 'hushed');
      mine.said.textContent =
        kind === 'stop'
          ? 'Conversation vocale : arrêtée'
          : kind === 'hushed'
            ? 'Conversation vocale : Moodix parle'
            : kind === 'writing'
              ? 'Conversation vocale : phrase envoyée'
              : 'Conversation vocale : écoute';
    }
    place(mine);
    paintVoice();
  }
  function drawLevels(mine) {
    const bars = mine.bars ?? [],
      levels = mine.levels;
    for (let index = 0; index < bars.length; index++)
      bars[index].style.height = `${barHeight(levels[levels.length - bars.length + index] ?? 0, 20)}px`;
  }
  function place(mine) {
    const field = hooks.field?.(),
      host = field?.closest?.('#chat-form')?.querySelector?.('.composer-options');
    if (!host || !mine.strip) return;
    if (mine.strip.parentNode !== host) host.append(mine.strip);
    host.classList.add('is-dictating');
    if (field.placeholder !== PLACEHOLDER) {
      field.dataset.livePlaceholder = field.placeholder;
      field.placeholder = PLACEHOLDER;
    }
    mine.host = host;
    mine.field = field;
  }
  function unplace(mine) {
    mine.strip?.remove();
    // The strip of the dictation is never there in the mode (its microphone is hidden), its own class stays its own.
    if (!mine.host?.querySelector('.dictation-strip')) mine.host?.classList.remove('is-dictating');
    const field = mine.field;
    if (field && field.placeholder === PLACEHOLDER && field.dataset.livePlaceholder !== undefined)
      field.placeholder = field.dataset.livePlaceholder;
    if (field) delete field.dataset.livePlaceholder;
  }
  /** The five bars beside « MOODIX » of the last answer, while the voice speaks (V4); nothing else on the text. */
  function paintVoice() {
    const speaking = Boolean(session) && out.speaking(),
      shown = document.querySelectorAll('#messages .live-voice');
    const last = [...document.querySelectorAll('#messages article.message.assistant')].at(-1),
      name = last?.querySelector('.message-name');
    for (const voice of shown) if (!speaking || voice.previousElementSibling !== name) voice.remove();
    if (!speaking || !name || name.nextElementSibling?.classList.contains('live-voice')) return;
    const voice = element('span', 'live-voice');
    voice.setAttribute('role', 'img');
    voice.setAttribute('aria-label', 'Moodix parle');
    for (const height of [5, 10, 14, 8, 4]) {
      const bar = element('i');
      bar.style.height = height + 'px';
      voice.append(bar);
    }
    name.after(voice);
  }
  function spoke(speaking) {
    const mine = session;
    if (!mine) return paintVoice();
    if (!speaking) mine.hushUntil = now() + HUSH_MS;
    mine.active = now();
    paintStrip();
  }

  // ------------------------------------------------------------------ on and off
  async function toggle() {
    if (session) return leave();
    if (dictation?.busy?.()) return notice(ELSEWHERE);
    // Read again when unknown or not installed: it may have been installed since (Paramètres, another tab).
    if (!dictation?.status?.()?.installed) await dictation?.refresh?.();
    if (!voiceStatus) await readVoice();
    const reason = why();
    // Greyed after a failure, a click tries again (the memory may be back, the microphone allowed).
    if (reason && reason !== failed) return notice(reason);
    return start();
  }
  function constraints() {
    let chosen = '';
    try {
      chosen = page.localStorage?.getItem(MIC_KEY) ?? '';
    } catch {
      // Storage refused (a private window): the microphone of the system.
    }
    return {
      ...(chosen ? { deviceId: { ideal: chosen } } : {}),
      channelCount: { ideal: 1 },
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    };
  }
  async function start() {
    const options = tune(),
      Made = page.AudioContext || page.webkitAudioContext;
    let context;
    try {
      // Made at the click: its sound is allowed by it, and so is the voice's (prepare).
      try {
        context = new Made({ sampleRate: RATE });
      } catch {
        context = new Made();
      }
      out.prepare(engineNow(options), options);
    } catch (error) {
      return notice(refusal(error));
    }
    // (The checks set these through window.moodixVoiceTune: the microphone of the browser beeps twice a second.)
    const cutOptions = {
      ...(options.silenceMs ? { silenceMs: options.silenceMs } : {}),
      ...(options.startMs ? { startMs: options.startMs } : {}),
      ...(options.minSpeech !== undefined ? { shortest: options.minSpeech } : {}),
      ...(options.threshold ? { threshold: options.threshold } : {}),
    };
    const mine = (session = {
      context,
      stream: null,
      sound: null,
      rate: context.sampleRate,
      cutOptions,
      cut: cutter({ rate: context.sampleRate, ...cutOptions }),
      levels: [],
      strip: null,
      kind: '',
      heard: [],
      writing: false,
      sending: false,
      sentAt: 0,
      stopUntil: 0,
      hushUntil: 0,
      active: now(),
      idleMs: Number(options.idleMs) || IDLE_MS,
      timer: null,
    });
    failed = '';
    mine.strip = strip(mine);
    paint();
    void api('dictation/warm', {}).catch(() => {});
    // (0.6.524) Pocket starts while the microphone opens (3.3 s measured, cold).
    if (out.engine() === 'pocket') void api('voice/warm', {}).catch(() => {});
    try {
      mine.stream = await page.navigator.mediaDevices.getUserMedia({ audio: constraints() });
      if (session !== mine) return void mine.stream.getTracks().forEach(track => track.stop());
      for (const track of mine.stream.getAudioTracks?.() ?? [])
        track.addEventListener?.('ended', () => session === mine && fail(new Error('le micro s’est arrêté')));
      let source;
      try {
        source = context.createMediaStreamSource(mine.stream);
      } catch (error) {
        // A browser that does not bring the microphone to 16 kHz (Firefox): at its own rate, resampled per phrase.
        if (error?.name !== 'NotSupportedError') throw error;
        void context.close().catch(() => {});
        context = mine.context = new Made();
        mine.rate = context.sampleRate;
        mine.cut = cutter({ ...mine.cutOptions, rate: mine.rate });
        source = context.createMediaStreamSource(mine.stream);
      }
      await context.audioWorklet.addModule(WORKLET);
      if (session !== mine) return;
      const sound = new page.AudioWorkletNode(context, 'moodix-dictation', {
          numberOfOutputs: 1,
          outputChannelCount: [1],
        }),
        quiet = context.createGain();
      // Pulled to the speakers to be heard, at no volume: nothing comes out of them.
      quiet.gain.value = 0;
      source.connect(sound).connect(quiet).connect(context.destination);
      sound.port.onmessage = ({ data }) => heard(mine, data);
      mine.sound = sound;
      if (context.state === 'suspended')
        await Promise.race([context.resume(), new Promise(resolve => page.setTimeout(resolve, 1500))]);
      if (context.state !== 'running') throw new Error('le navigateur n’a pas laissé la page écouter');
    } catch (error) {
      if (session !== mine) return;
      const said = error?.name ? refusal(error) : `Le micro n’a pas pu s’ouvrir (${error?.message || error}).`;
      if (said === BLOCKED || said === NO_MIC) failed = said;
      leave();
      return notice(said);
    }
    mine.timer = page.setInterval(() => follow(mine), 250);
    paint();
    speak(START_PHRASE);
  }
  /** Leaves the mode: the microphone let go, the voice cut, the strip gone; what is under way goes on. */
  function leave() {
    const mine = session;
    if (!mine) return;
    session = null;
    page.clearInterval(mine.timer);
    for (const track of mine.stream?.getTracks?.() ?? []) track.stop();
    try {
      if (mine.sound) mine.sound.port.onmessage = null;
      mine.sound?.disconnect?.();
    } catch {
      // Already let go.
    }
    for (const asked of mine.heard) asked.controller?.abort();
    if (mine.context && mine.context.state !== 'closed') void mine.context.close().catch(() => {});
    out.close();
    unplace(mine);
    paint();
    paintVoice();
  }
  /** Something did not keep up (the dictation, the voice, the memory): said clearly, and the mode stops. */
  function fail(error) {
    if (!session) return;
    const memory = outOfMemory(error),
      said = memory ? NO_MEMORY : `La conversation vocale s’est arrêtée : ${error?.message || error}`;
    if (memory) failed = NO_MEMORY;
    leave();
    notice(said);
  }
  function follow(mine) {
    if (session !== mine) return;
    // The Chat gone from the screen (another page, the chat of the Studio folded): the mode ends there.
    if (!button?.getClientRects?.().length) return leave();
    if (phase() || out.speaking() || mine.writing) mine.active = now();
    if (now() - mine.active > mine.idleMs) return leave();
    paintStrip();
  }

  // ------------------------------------------------------------------ what is heard
  function heard(mine, data) {
    if (session !== mine || !data?.samples?.length) return;
    mine.levels.push(Number(data.level) || 0);
    if (mine.levels.length > 64) mine.levels.splice(0, mine.levels.length - 64);
    drawLevels(mine);
    const event = mine.cut.feed(data.samples, data.level);
    if (!event) return;
    mine.active = now();
    if (event.type === 'phrase') phrase(mine, event);
  }
  /** A phrase cut: written by the dictation when it may act now, in turn, one after the other. */
  function phrase(mine, { samples, seconds }) {
    const hushed = out.speaking() || now() < mine.hushUntil,
      phaseNow = phase(),
      // While Moodix speaks or writes, only « stop » acts: a longer phrase is not even written.
      onlyStop = hushed || phaseNow === 'reply';
    if (onlyStop && seconds >= STOP_SECONDS) return;
    const asked = { samples, seconds, onlyStop, controller: null };
    mine.heard.push(asked);
    if (!mine.writing) void writeNext(mine);
  }
  async function writeNext(mine) {
    mine.writing = true;
    while (session === mine && mine.heard.length) {
      const asked = mine.heard[0];
      if (!asked.onlyStop && !phase()) {
        mine.sending = true;
        paintStrip();
      }
      let text = '';
      try {
        const sound = await resampled(asked.samples, mine.rate, page.OfflineAudioContext);
        asked.controller = new AbortController();
        const response = await api('dictation/transcribe', wavOf(sound), {
          raw: true,
          headers: { 'Content-Type': 'audio/wav' },
          signal: asked.controller.signal,
        });
        text = String((await response.json())?.text ?? '').trim();
      } catch (error) {
        if (session !== mine || error?.name === 'AbortError') break;
        mine.writing = mine.sending = false;
        return fail(error);
      }
      mine.heard.shift();
      if (session !== mine) break;
      mine.sending = false;
      act(mine, asked, text);
    }
    mine.writing = false;
    if (session === mine) paintStrip();
  }
  function act(mine, asked, text) {
    if (!text) return paintStrip();
    if (isStop(text, asked.seconds)) return stopNow(mine);
    if (asked.onlyStop) return;
    const phaseNow = phase();
    // Said while Moodix began to speak or write meanwhile: not sent over it.
    if (phaseNow === 'reply' || out.speaking()) return;
    if (phaseNow === 'making') return void hooks.write?.(text);
    mine.sentAt = now();
    hooks.send?.(text, mine.lastSent);
    mine.lastSent = text;
    paintStrip();
  }
  /** « stop »: the voice cut at once, the reply under way stopped, never a creation nor a card. */
  function stopNow(mine) {
    out.stop();
    mine.hushUntil = 0;
    mine.sentAt = 0;
    if (phase() === 'reply') hooks.interrupt?.();
    mine.stopUntil = now() + STOP_MS;
    paintStrip();
    page.setTimeout(() => session === mine && paintStrip(), STOP_MS + 20);
  }
  function speak(text) {
    if (!session) return;
    session.active = now();
    out.say(text).catch(error => fail(error));
    paintStrip();
  }

  // ------------------------------------------------------------------ the keys
  page?.addEventListener?.(
    'keydown',
    event => {
      if (!session || event.key !== 'Escape' || event.isComposing) return;
      if (document.querySelector('dialog[open]') || !session.strip?.getClientRects?.().length) return;
      event.preventDefault();
      event.stopPropagation();
      leave();
    },
    true,
  );
  page?.addEventListener?.('pagehide', () => leave());

  if (button) {
    button.onclick = event => {
      event?.preventDefault?.();
      void toggle();
    };
    paint();
  }
  dictation?.watch?.(() => paint());

  return {
    toggle,
    leave,
    paint,
    refresh: readVoice,
    /** Whether the mode is on. */
    on: () => Boolean(session),
    /** The line to say of a turn of the Chat that begins (null when the mode is off). */
    turn() {
      if (!session) return null;
      session.sentAt = 0;
      const made = voiceTurn({ say: text => speak(text) });
      const close = made.close;
      turn = made;
      made.close = () => {
        close();
        if (turn === made) turn = null;
        paintStrip();
      };
      paintStrip();
      return made;
    },
    /** For the checks: the voice of the mode, and where a phrase heard would go. */
    voice: out,
  };
}

/** The box of the Chat with a phrase heard at its end (insertion of the dictation), and the text it holds then. */
export function appended(field, text) {
  const made = insertion(field.value, field.value.length, field.value.length, text);
  if (!made) return field.value;
  field.setRangeText(made.piece, made.from, made.to, 'end');
  field.dispatchEvent(new Event('input', { bubbles: true }));
  return field.value;
}
