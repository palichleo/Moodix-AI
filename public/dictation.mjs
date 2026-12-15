/**
 * (0.6.452) The dictation (claude_design/maquettes-dictee, his answer of 26/11 « D'accord pour tout »): a microphone
 * in the bar of the chat, at the left of the arrow; in the corner of the Studio's prompt, at the left of the wand,
 * which it never replaces (his words, the same day: « dictée ne remplace pas la baguette magique »), alone there only
 * in Son, which has no wand; in the field of the Arrangeur of the Bobine. A click listens, another ends, Échap
 * cancels, Ctrl+M is the click of the place where one writes. The words arrive in the box at its cursor, to be read
 * before they are sent: nothing leaves by itself, and nothing is sent while the dictation listens or writes.
 * The sound is taken here as it is heard (public/dictation-worklet.mjs), at 16 kHz where the browser brings the
 * microphone to it (Chromium), else at its own rate and brought there at the end; mono, 16 bits, it is posted to the
 * server (lib/dictation.mjs), which hands it to Qwen3-ASR on this computer and keeps none of it.
 * (0.6.514) The arrow of the chat and of the Bobine (Entrée too) is no longer greyed while it listens or writes: one
 * press there ends the listening as a second click on the microphone does, and the message leaves once its words are
 * written (sendAfter), where the user had to click the microphone, then the arrow (his words: « Il appuierait une seule
 * fois au lieu de 2 »). Nothing else leaves by itself.
 * (0.6.602, l'atelier, étape 2) The dictation of the atelier (atelier): the button beside the pill of the conversation,
 * at the top left of the Studio and of the Archives (app.js), which writes in no box. It listens while the user goes
 * from page to page and from take to take, and the page tells it each take looked at: what was said of the one before
 * is written at once, behind the others, so that only the last piece is left to write when the button is clicked
 * again. Its words come back then, each said of its take; nothing leaves by itself, the bin beside it lets all go.
 */
export const LISTEN_PLACEHOLDER = 'Parlez : le texte arrivera ici.';
export const SHORTCUT = 'Ctrl+M';
/** The microphone chosen in Paramètres › Moodix AI › Dictée (its deviceId), kept by this browser. */
export const MIC_KEY = 'moodix.dictation.mic';
// As lib/dictation.mjs says it (tests/dictation.mjs checks they are the same).
export const UNAVAILABLE =
  'Dictée indisponible : son modèle n’est pas installé. Installez-le dans Paramètres › Moodix AI › Dictée.';
export const BLOCKED =
  'Le micro est bloqué pour cette page. Autorisez-le dans le navigateur (le cadenas à gauche de l’adresse), puis réessayez.';
export const NO_MIC = 'Aucun micro trouvé sur cet ordinateur.';
/** What « Générer » says while the dictation listens or writes; « Envoyer » and the arrow of the Bobine when held. */
export const DICTATING = 'La dictée n’a pas encore écrit son texte.';
/** (0.6.514) What the arrow of the chat and of the Bobine says while the dictation listens, writes, or will send. */
export const SEND_NOW = 'Transcrire et envoyer';
export const SEND_LATER = 'Envoyer à la fin de la transcription';
export const SEND_ARMED = 'Envoi prévu à la fin de la transcription';
// (0.6.514) The microphone during « Transcription… » once the arrow was pressed: a click there lets that send go.
const UNARM = 'Transcription… Un clic ici annule l’envoi.';
const UNSUPPORTED = 'Ce navigateur ne donne pas le micro à cette page.';
const TAKEN = 'Le micro est pris par un autre programme. Fermez-le, puis réessayez.';
const ELSEWHERE = 'Une dictée est déjà en cours.';
const SILENT = 'Le micro n’a rien entendu. Vérifiez qu’il n’est pas coupé (Paramètres › Moodix AI › Dictée › Essayer).';
const NOTHING = 'La dictée n’a reconnu aucun mot.';
const CLOSED = 'La case de la dictée n’est plus ouverte. Ce qui a été dit : « ';
const FULL = 'La case est pleine : la fin de la dictée n’y tient pas.';
// (0.6.455) A box closed for a moment (the chat while its history is read, the Studio while Moodix AI sets it).
const SHUT = 'Cette case est fermée pour le moment : la dictée ne peut pas y écrire.';
const ENDED = 'Le micro s’est arrêté : ce qui a été dit jusque-là est écrit.';
// (0.6.602) The microphone of the dictation of the atelier stopped by itself: what was said waits for its sending.
const STOPPED = 'Le micro s’est arrêté : envoyez la dictée pour garder ce qui a été dit.';
// (0.6.602) None of its pieces could be written (the reason of each failure said once, as it came).
const LOST = 'La dictée n’a rien pu transcrire.';
const RATE = 16000;
// Shorter than this, nothing was said (a click and its second click): nothing is asked.
const SHORTEST = 0.3;
// Quieter than this all along (RMS), the microphone is cut: nothing is asked, and it is said.
const QUIET = 0.002;
/** What hears the microphone, for the dictation and for « Essayer » (public/dictation-settings.mjs). */
export const WORKLET = '/dictation-worklet.mjs';

/**
 * Its three places: the box it writes in, the element its strip goes in (the strip shows the time and the level
 * while it listens, then « Transcription… »), the words of its button, and the strip of the maquette there (D2, D9,
 * D11): its bars, the highest of them, and « Échap annule » in the chat only (the room lacks elsewhere).
 */
const PLACES = {
  chat: {
    field: '#prompt',
    host: field => field.closest?.('#chat-form')?.querySelector?.('.composer-options') ?? null,
    tip: 'Dicter',
    bars: 34,
    high: 20,
    hint: true,
    // (0.6.514) Its box stays shown while it listens: a click of the mouse gives it the focus back (focusBack).
    refocus: true,
  },
  studio: {
    field: '#studio-prompt',
    host: field => field.closest?.('.studio-prompt-field') ?? null,
    tip: 'Dicter le prompt',
    bars: 16,
    high: 16,
  },
  bobine: {
    field: '.bobine-ask-field .bobine-ask-words',
    host: field => field.closest?.('.bobine-ask-field') ?? null,
    tip: 'Dicter la demande',
    bars: 22,
    high: 16,
  },
  // (0.6.552) The answer to the question of Moodix AI, over « Générer » in the Studio (studio.mjs, askBox).
  ask: {
    field: '#studio-ask-words',
    host: field => field.closest?.('.studio-ask-field') ?? null,
    tip: 'Répondre à voix haute',
    bars: 16,
    high: 16,
  },
};
// Ctrl+M out of a box: the place on screen, the Studio and the Bobine before the chat they open over. (0.6.552) The
// answer to a question first: it is what the Studio waits for.
const ORDER = ['ask', 'studio', 'bobine', 'chat'];
// (0.6.602) The dictation of the atelier: no place of PLACES (no box, no strip), its words handed back (atelier).
const ATELIER = 'atelier';
// Its last levels heard, for the wave of its button (atelier.levels).
const WAVE = 24;

/**
 * The words said, put in the text at its cursor (`start` to `end`, what is selected replaced): a space between them
 * and the words before, and after, unless a punctuation follows. Null when nothing was said.
 */
export function insertion(value, start, end, words) {
  let piece = String(words ?? '').trim();
  if (!piece) return null;
  const text = String(value ?? ''),
    from = Math.max(0, Math.min(text.length, Number.isFinite(start) ? start : text.length)),
    to = Math.max(from, Math.min(text.length, Number.isFinite(end) ? end : from)),
    before = text.slice(0, from),
    after = text.slice(to);
  if (before && !/\s$/.test(before)) piece = ' ' + piece;
  if (after && !/^[\s,.;:!?…)\]]/.test(after)) piece += ' ';
  return { piece, from, to };
}

/**
 * How loud a level heard is (RMS of 40 ms), for the bars of the strip and the segments of « Essayer »: 0 at −55 dB
 * (silence) to 1 at 0 dB, the loud levels drawn apart (power 1.5). Measured on 26/11 in Chromium, its gain control
 * on: a voice speaks at −17 dB in the median, at −8 dB in its loudest tenth, its peaks near −4 dB. The scale stopped
 * at −15 dB first: the bars stood all at their top while one spoke, a block where the voice should be seen.
 */
export function loudness(level) {
  const loud = 20 * Math.log10(Math.max(Number(level) || 0, 1e-6));
  return Math.min(1, Math.max(0, (loud + 55) / 55)) ** 1.5;
}

/** The height of a bar, from the level heard: silence at 3 px, a voice that shouts at `high`. */
export function barHeight(level, high) {
  return Math.round(3 + loudness(level) * (high - 3));
}

/** The time of the strip: 0:06, 1:59. */
export const clock = seconds => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

/** The sound posted to the server, as lib/dictation.mjs reads it: WAV, PCM 16 bits, mono, 16 kHz. */
export function wavOf(samples, rate = RATE) {
  const bytes = new ArrayBuffer(44 + samples.length * 2),
    view = new DataView(bytes),
    word = (at, text) => {
      for (let index = 0; index < text.length; index++) view.setUint8(at + index, text.charCodeAt(index));
    };
  word(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  word(8, 'WAVE');
  word(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  word(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let index = 0; index < samples.length; index++) {
    const value = Math.max(-1, Math.min(1, samples[index] || 0));
    view.setInt16(44 + index * 2, value < 0 ? value * 0x8000 : value * 0x7fff, true);
  }
  return new Blob([bytes], { type: 'audio/wav' });
}

/** The pieces heard, end to end. */
function joined(chunks, total) {
  const all = new Float32Array(total);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk.subarray(0, Math.min(chunk.length, total - at)), at);
    at += chunk.length;
    if (at >= total) break;
  }
  return all;
}

/**
 * The sound brought to 16 kHz by the browser itself (its filter keeps what is above from folding back), for a browser
 * that does not bring the microphone to a context at 16 kHz (Firefox): Chromium hears it at 16 kHz from the start, and
 * nothing is read back from an AudioBuffer there (Brave, in its strict protection, gives noise back from one).
 */
export async function resampled(samples, rate, Offline) {
  if (rate === RATE) return samples;
  const length = Math.max(1, Math.round((samples.length * RATE) / rate)),
    offline = new Offline(1, length, RATE),
    buffer = offline.createBuffer(1, samples.length, rate),
    source = offline.createBufferSource();
  buffer.copyToChannel(samples, 0);
  source.buffer = buffer;
  source.connect(offline.destination);
  source.start();
  return (await offline.startRendering()).getChannelData(0);
}

/** What the browser said when the microphone did not open, in the user's words. */
function refusal(error) {
  const name = error?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return BLOCKED;
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return NO_MIC;
  if (name === 'NotReadableError' || name === 'AbortError') return TAKEN;
  return `Le micro n’a pas pu s’ouvrir (${error?.message || error}).`;
}

export function setupDictation({ api, icon, notice = () => {}, page = globalThis.window }) {
  const document = page?.document;
  let status = null,
    loading = null,
    // The microphones the browser lists (enumerateDevices), null while unknown.
    microphones = null,
    // The dictation under way: { where, phase: 'starting' | 'listening' | 'writing', … }, or null.
    session = null;
  // The button of each place (the last drawn), and who follows the dictation (to grey what would send).
  const mics = new Map(),
    watchers = new Set();
  const supported = () =>
    Boolean(
      page?.isSecureContext &&
        page.navigator?.mediaDevices?.getUserMedia &&
        page.AudioWorkletNode &&
        page.OfflineAudioContext &&
        (page.AudioContext || page.webkitAudioContext),
    );
  // (0.6.602) None for the dictation of the atelier, which writes in no box.
  const fieldOf = where => (PLACES[where] ? (document?.querySelector?.(PLACES[where].field) ?? null) : null);
  const element = (tag, className = '', text = '') => {
    const made = document.createElement(tag);
    if (className) made.className = className;
    if (text) made.textContent = text;
    return made;
  };
  const longest = () => Number(status?.maxSeconds) || 120;
  /** A context of Web Audio at `rate` (16 kHz: what is posted), or at the browser's own rate (none, or one refused). */
  function contextAt(rate) {
    const Made = page.AudioContext || page.webkitAudioContext;
    if (rate) {
      try {
        return new Made({ sampleRate: rate });
      } catch {
        // This rate refused here: the browser's own.
      }
    }
    return new Made();
  }

  /** What the server says of the dictation (installed, its engine, its settings). */
  function refresh() {
    loading ??= (async () => {
      try {
        status = await (await api('dictation')).json();
      } catch {
        // Unknown for now: the button stays as it is, a click asks again.
      } finally {
        loading = null;
      }
      // (0.6.710) Who follows it too (the dictation of the conversation, app.js): greyed with why once it is known, as
      // its microphones are (« Indisponible : griser, pas cacher »).
      changed();
      return status;
    })();
    return loading;
  }
  /** (Planned in the maquette) A computer without a microphone: its buttons greyed, and why. */
  async function countMicrophones() {
    try {
      const devices = await page.navigator.mediaDevices.enumerateDevices();
      microphones = devices.filter(device => device.kind === 'audioinput');
    } catch {
      microphones = null;
    }
    paintAll();
  }

  /** Why the button of a place is greyed now, in the user's words; '' when it listens at a click. */
  function why(record) {
    if (!supported()) return UNSUPPORTED;
    if (status && !status.installed) return UNAVAILABLE;
    if (microphones && !microphones.length && !session) return NO_MIC;
    if (session && session.where !== record.where) return ELSEWHERE;
    if (session) return '';
    return record.held?.() || '';
  }
  function paint(record) {
    const { button, where } = record,
      place = PLACES[where],
      mine = session?.where === where ? session : null,
      reason = mine ? '' : why(record),
      writing = mine?.phase === 'writing',
      words = writing ? 'Transcription…' : mine ? 'Terminer la dictée' : place.tip;
    button.classList.toggle('is-listening', Boolean(mine) && !writing);
    button.classList.toggle('is-busy', writing);
    if (reason) button.setAttribute('aria-disabled', 'true');
    else button.removeAttribute('aria-disabled');
    button.setAttribute('aria-label', words);
    button.setAttribute('aria-pressed', String(Boolean(mine) && !writing));
    const tip = reason || (writing ? (mine.armed ? UNARM : words) : `${words} (${SHORTCUT})`);
    // Its bubble (public/help-tips.mjs takes the title, and shows a new one at once).
    if (button.dataset.tip !== tip) button.title = tip;
  }
  function paintAll() {
    for (const record of mics.values()) paint(record);
  }
  function changed() {
    paintAll();
    for (const watcher of watchers) {
      try {
        watcher();
      } catch {
        // One that fails does not keep the others from following.
      }
    }
  }

  /**
   * The button of a place: made (`mic`), or one of the page (`adopt`, the chat's). `held()` says why it is greyed
   * for a reason of its place (its box closed for a moment), '' otherwise. A place drawn again during a dictation
   * gets its strip back (`place`). (0.6.455) `scope()` says whose text its box holds (the conversation, the mode of
   * the Studio): another one there when the words come, they are not written in it.
   */
  function adopt(button, where, { held = null, scope = null } = {}) {
    const record = { button, where, held, scope };
    mics.set(where, record);
    button.setAttribute('aria-keyshortcuts', 'Control+M');
    button.onclick = event => {
      event?.preventDefault?.();
      // (0.6.514) Clicked with a mouse: not the keys (Tab, then Entrée or Espace), whose focus stays on the button, nor
      // a finger, whose keyboard on screen the focus given back to the box would open.
      void toggle(where, { mouse: event?.pointerType === 'mouse' });
    };
    paint(record);
    if (session?.where === where) queueMicrotask(place);
    if (!status && !loading) void refresh();
    return button;
  }
  function mic(where, options = {}) {
    const button = element('button', `dictation-mic in-${where}`);
    button.type = 'button';
    button.append(icon('mic'));
    return adopt(button, where, options);
  }

  /** A click on the button of a place, or Ctrl+M there. `mouse`: a click of the mouse (focusBack). */
  async function toggle(where, { mouse = false } = {}) {
    if (session) {
      if (session.where !== where) return notice(ELSEWHERE);
      if (session.phase === 'listening') return finish();
      if (session.phase === 'starting') return cancel();
      // Writing: its words are on their way. (0.6.514) The arrow pressed before: the user changed their mind, the
      // words are written and nothing leaves.
      if (session.armed) {
        session.armed = null;
        changed();
      }
      return;
    }
    // Read again when unknown or not installed: it may have been installed since (Paramètres, another tab).
    if (!status?.installed) await refresh();
    if (session) return;
    const record = mics.get(where) ?? { where },
      reason = why(record);
    // Greyed for no microphone, it still asks the browser: its list can be empty when it is not (a browser that
    // hides it before it is allowed). Not found then, it says so (refusal).
    if (reason && reason !== NO_MIC) return notice(reason);
    return start(where, mouse);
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
  async function start(where, mouse = false) {
    const field = fieldOf(where);
    // (0.6.455) Said: a click there did nothing, without a word.
    if (!field || field.disabled || field.readOnly || field.closest?.('[inert]')) return notice(SHUT);
    let context;
    try {
      // Made at the click itself: its sound is allowed by it. At 16 kHz: what the worklet hears is what is posted.
      context = contextAt(RATE);
    } catch (error) {
      return notice(refusal(error));
    }
    const mine = (session = {
      where,
      phase: 'starting',
      field,
      host: null,
      context,
      stream: null,
      sound: null,
      chunks: [],
      samples: 0,
      rate: context.sampleRate,
      levels: [],
      loudest: 0,
      strip: null,
      bars: null,
      time: null,
      controller: null,
      timer: null,
      flushed: null,
      // Where the words go: the cursor of the box at the click (its end if the box changes meanwhile).
      saved: {
        value: field.value,
        start: field.selectionStart ?? field.value.length,
        end: field.selectionEnd ?? field.value.length,
      },
      // Whose text the box holds at the click (adopt).
      scope: mics.get(where)?.scope?.() ?? null,
      // (0.6.514) The arrow pressed meanwhile (sendAfter): { then, value }, what sends and the text of the box then.
      armed: null,
    });
    changed();
    // The engine of the dictation starts while one speaks (lib/dictation.mjs, warm).
    void api('dictation/warm', {}).catch(() => {});
    if (!(await hearing(mine)) || session !== mine) return;
    mine.phase = 'listening';
    mine.strip = listening(where, mine);
    place();
    mine.timer = page.setInterval(() => follow(mine), 300);
    if (mouse) focusBack(mine);
    changed();
    // One is open: the list is true now (a button greyed for none is lit again).
    if (microphones && !microphones.length) void countMicrophones();
  }
  /**
   * (0.6.602) The microphone opened for `mine`, the dictation of a box or the atelier's, its sound handed by the
   * worklet (heard): true once it listens. Refused, or let go meanwhile: false, what was opened let go and why said.
   */
  async function hearing(mine) {
    let { context } = mine,
      stream;
    try {
      stream = await page.navigator.mediaDevices.getUserMedia({ audio: constraints() });
    } catch (error) {
      if (session !== mine) return false;
      stopSound(mine);
      end(mine);
      notice(refusal(error));
      return false;
    }
    if (session !== mine) {
      for (const track of stream.getTracks()) track.stop();
      return false;
    }
    mine.stream = stream;
    // (0.6.455) A microphone that stops while it listens (unplugged): what was said until then is written. The strip
    // stood there before, its time stopped, until a click. (0.6.602) The atelier's: it waits for its sending.
    for (const track of stream.getAudioTracks?.() ?? [])
      track.addEventListener?.('ended', () => {
        if (session !== mine || mine.phase !== 'listening') return;
        if (mine.where === ATELIER) return unplugged(mine);
        notice(ENDED);
        void finish();
      });
    try {
      let source;
      try {
        source = context.createMediaStreamSource(stream);
      } catch (error) {
        // A browser that does not bring the microphone to a context at another rate than its own (Firefox): at its
        // own rate, the sound brought to 16 kHz at the end (resampled).
        if (error?.name !== 'NotSupportedError' || context.sampleRate !== RATE) throw error;
        void context.close().catch(() => {});
        context = mine.context = contextAt(0);
        mine.rate = context.sampleRate;
        source = context.createMediaStreamSource(stream);
      }
      await context.audioWorklet.addModule(WORKLET);
      if (session !== mine) return false;
      const sound = new page.AudioWorkletNode(context, 'moodix-dictation', { numberOfOutputs: 1, outputChannelCount: [1] }),
        quiet = context.createGain();
      // Pulled to the speakers to be heard by the browser, at no volume: nothing comes out of them.
      quiet.gain.value = 0;
      source.connect(sound).connect(quiet).connect(context.destination);
      sound.port.onmessage = ({ data }) => heard(mine, data);
      mine.sound = sound;
      // Held by the browser (no click of the user before it): asked once, never waited for without end.
      if (context.state === 'suspended')
        await Promise.race([context.resume(), new Promise(resolve => page.setTimeout(resolve, 1500))]);
      if (context.state !== 'running') throw new Error('le navigateur n’a pas laissé la page écouter');
    } catch (error) {
      if (session !== mine) return false;
      stopSound(mine);
      end(mine);
      notice(`Le micro n’a pas pu s’ouvrir (${error?.message || error}).`);
      return false;
    }
    return session === mine;
  }
  /**
   * (0.6.514) Listening after a click of the mouse on its microphone: the focus back in the box (the chat's), its
   * cursor where it was, the page not scrolled. Entrée there is the box's then, which ends the dictation and sends
   * (app.js); it was the microphone's, which only ended it. Not taken from another box clicked while the microphone
   * opened; the words typed as by the keys there all the same (write).
   */
  function focusBack(mine) {
    const field = fieldOf(mine.where),
      active = document.activeElement;
    if (!PLACES[mine.where].refocus || !field || field.disabled || field.readOnly || field.closest?.('[inert]')) return;
    if (!field.getClientRects?.().length) return;
    if (active && active !== document.body && active !== mics.get(mine.where)?.button) return;
    field.focus?.({ preventScroll: true });
    const { value, start, end } = mine.saved;
    if (field.value === value) field.setSelectionRange?.(start, end);
  }
  function heard(mine, data) {
    if (session !== mine || !data) return;
    if (data.done) return mine.flushed?.();
    if (!data.samples?.length) return;
    // (0.6.602) The dictation of the atelier: in the piece of the take looked at.
    if (mine.where === ATELIER) return overheard(mine, data);
    mine.chunks.push(data.samples);
    mine.samples += data.samples.length;
    mine.loudest = Math.max(mine.loudest, Number(data.level) || 0);
    mine.levels.push(Number(data.level) || 0);
    if (mine.levels.length > 64) mine.levels.splice(0, mine.levels.length - 64);
    if (mine.phase !== 'listening') return;
    drawLevels(mine);
    // Two minutes at most (choice 12): it ends by itself there, and writes what was said.
    if (mine.samples / mine.rate >= longest()) void finish();
  }

  /** Ends the listening: what was said is written in the box. (0.6.602) Not the atelier's dictation (its send). */
  async function finish() {
    const mine = session;
    if (!mine || mine.where === ATELIER || mine.phase !== 'listening') return;
    mine.phase = 'writing';
    mine.strip?.remove();
    mine.strip = writing(mine.where);
    place();
    changed();
    // What the worklet still holds, then the microphone is let go.
    await drained(mine);
    stopSound(mine);
    if (session !== mine) return;
    const seconds = mine.samples / mine.rate;
    // (0.6.514) Nothing said, the arrow pressed at once: what the box holds leaves, as without the microphone.
    if (seconds < SHORTEST) {
      end(mine);
      return armedNow(mine) && sendNow(mine);
    }
    if (mine.loudest < QUIET) {
      end(mine);
      return notice(SILENT);
    }
    let words = '';
    try {
      const sound = await resampled(joined(mine.chunks, mine.samples), mine.rate, page.OfflineAudioContext);
      mine.chunks = [];
      if (session !== mine) return;
      mine.controller = new AbortController();
      const response = await api('dictation/transcribe', wavOf(sound), {
        raw: true,
        headers: { 'Content-Type': 'audio/wav' },
        signal: mine.controller.signal,
      });
      words = String((await response.json())?.text ?? '').trim();
    } catch (error) {
      if (session !== mine) return;
      end(mine);
      if (error?.name !== 'AbortError') notice(error?.message || String(error));
      return;
    }
    if (session !== mine) return;
    end(mine);
    if (!words) return notice(NOTHING);
    // (0.6.514) The arrow pressed meanwhile: the message leaves with all its words, once. Not when they are said in
    // the notice instead (another conversation), nor cut (the box full): what failed is said, and nothing leaves.
    if (write(mine, words) && mine.armed) sendNow(mine);
  }
  /**
   * (0.6.514) « Envoyer » pressed while the dictation listens or writes in `where` (its arrow, Entrée): the listening
   * ends as at a second click on the microphone, and `then` (what sends) runs once its words are in the box. Null
   * `then`: something else holds the message (a reply under way), the press only ends the listening. While the
   * microphone opens, nothing said yet: let go, as a second click does, and what the box holds is sent.
   */
  function sendAfter(where, then = null) {
    const mine = session;
    if (!mine || mine.where !== where) return false;
    if (mine.phase === 'starting') {
      cancel();
      then?.();
      return true;
    }
    if (then && !mine.armed) mine.armed = { then, value: fieldOf(where)?.value ?? '' };
    if (mine.phase === 'listening') void finish();
    else changed();
    return true;
  }
  /**
   * (0.6.514) Whether the send armed is still wanted: the box of its place on screen (not another page), its text as
   * it was at the press (nothing typed since), the same conversation or mode in it (scope). Not wanted: let go.
   */
  function armedNow(mine) {
    const field = fieldOf(mine.where),
      host = field ? PLACES[mine.where].host(field) : null,
      scope = mics.get(mine.where)?.scope;
    if (
      mine.armed &&
      field?.value === mine.armed.value &&
      (!scope || scope() === mine.scope) &&
      host?.getClientRects?.().length
    )
      return true;
    mine.armed = null;
    return false;
  }
  function sendNow(mine) {
    const { then } = mine.armed ?? {};
    mine.armed = null;
    try {
      then?.();
    } catch (error) {
      notice(error?.message || String(error));
    }
  }
  /**
   * Échap: nothing is written, the microphone is let go, the transcription asked is let go too. (0.6.602) The
   * dictation of a box only: the atelier's is let go by its bin (atelier.cancel).
   */
  function cancel() {
    const mine = session;
    if (!mine || mine.where === ATELIER) return;
    mine.controller?.abort();
    stopSound(mine);
    end(mine);
  }
  /** What the worklet still holds, handed before the microphone is let go: 400 ms at most. */
  function drained(mine) {
    return new Promise(resolve => {
      mine.flushed = resolve;
      try {
        mine.sound.port.postMessage('flush');
      } catch {
        resolve();
      }
      page.setTimeout(resolve, 400);
    });
  }
  function stopSound(mine) {
    for (const track of mine.stream?.getTracks?.() ?? []) track.stop();
    mine.stream = null;
    try {
      if (mine.sound) mine.sound.port.onmessage = null;
      mine.sound?.disconnect?.();
    } catch {
      // Already let go.
    }
    mine.sound = null;
    if (mine.context && mine.context.state !== 'closed') void mine.context.close().catch(() => {});
    mine.context = null;
  }
  function end(mine) {
    if (session !== mine) return;
    session = null;
    if (mine.timer) page.clearInterval(mine.timer);
    mine.timer = null;
    unplace(mine);
    changed();
  }

  /**
   * The words in the box, at its cursor; typed as by the keys when it can have the focus (Ctrl+Z takes them away).
   * (0.6.514) True when all of them are written (the send armed may follow); the send armed let go before, when the
   * user changed their mind (armedNow).
   */
  function write(mine, words) {
    if (mine.armed) armedNow(mine);
    const field = fieldOf(mine.where) ?? (mine.field?.isConnected ? mine.field : null),
      scope = mics.get(mine.where)?.scope;
    // (0.6.455) Nor in the text of another conversation or of another mode, shown since in the same box: they went at
    // its end (« Vidéo » clicked during « Transcription… »). Said instead, as when the box has gone.
    if (!field || field.disabled || field.readOnly || (scope && scope() !== mine.scope))
      return notice(CLOSED + words + ' »');
    const { value, start, end: stop } = mine.saved,
      at = field.value === value ? [start, stop] : [field.value.length, field.value.length],
      made = insertion(field.value, at[0], at[1], words);
    if (!made) return;
    let { piece } = made;
    const room = field.maxLength > 0 ? field.maxLength - (field.value.length - (made.to - made.from)) : Infinity,
      whole = piece.length <= room;
    if (!whole) {
      piece = piece.slice(0, Math.max(0, room));
      notice(FULL);
    }
    if (!piece) return false;
    // (0.6.455) Typed as by the keys only where the focus still is (the box, a microphone, nothing): taken back from
    // another box clicked during « Transcription… », the next keys went into this one.
    const active = document.activeElement,
      free =
        !active ||
        active === document.body ||
        active === field ||
        Boolean(active.classList?.contains?.('dictation-mic'));
    if (free) {
      field.focus?.({ preventScroll: true });
      field.setSelectionRange?.(made.from, made.to);
    }
    const typed = free && document.activeElement === field && document.execCommand?.('insertText', false, piece);
    if (!typed) {
      field.setRangeText(piece, made.from, made.to, 'end');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return whole;
  }

  // ------------------------------------------------------------------ (0.6.602) the dictation of the atelier
  /** What a piece of it is said about: a take ({ key, label, … }, kept as the page gives it), or null for none. */
  const taken = about => (about && typeof about === 'object' && about.key ? { ...about } : null),
    keyOf = about => about?.key ?? null;
  function refused(reason) {
    notice(reason);
    return false;
  }
  /**
   * Its button clicked: the microphone opened as for a box (the one chosen, its worklet, the engine warmed while one
   * speaks), `about` the take looked at. True once it listens; false when it cannot (said: refused, no model, another
   * dictation under way) or was let go meanwhile. Clicked again while it opens: the same answer, one microphone.
   */
  async function startAtelier(about) {
    // Read again when unknown or not installed: it may have been installed since (Paramètres, another tab).
    if (!status?.installed) await refresh();
    if (session?.where === ATELIER)
      return session.phase === 'starting' ? (session.started ?? false) : session.phase === 'listening';
    const reason = why({ where: ATELIER });
    // Greyed for no microphone, it still asks the browser, as the dictation of a box does (toggle).
    if (reason && reason !== NO_MIC) return refused(reason);
    let context;
    try {
      // Made at the click itself: its sound is allowed by it. At 16 kHz: what the worklet hears is what is posted.
      context = contextAt(RATE);
    } catch (error) {
      return refused(refusal(error));
    }
    const told = taken(about),
      mine = (session = {
        where: ATELIER,
        phase: 'starting',
        context,
        stream: null,
        sound: null,
        rate: context.sampleRate,
        timer: null,
        flushed: null,
        // The levels heard (atelier.levels); how long and how loud, all its pieces together (send).
        levels: [],
        heard: 0,
        loudest: 0,
        // The take the page said last (context), and the piece being heard: its take, its sound, how loud.
        told,
        piece: { about: told, chunks: [], samples: 0, loudest: 0 },
        // Its pieces being written, in order ({ about, words }), what lets them go, the failures already said.
        parts: [],
        controllers: new Set(),
        failures: new Set(),
        started: null,
        sending: null,
      });
    changed();
    // The engine of the dictation starts while one speaks (lib/dictation.mjs, warm).
    void api('dictation/warm', {}).catch(() => {});
    mine.started = hearing(mine).then(open => {
      if (!open || session !== mine) return false;
      mine.phase = 'listening';
      changed();
      // One is open: the list is true now (a button greyed for none is lit again).
      if (microphones && !microphones.length) void countMicrophones();
      return true;
    });
    return mine.started;
  }
  /**
   * Another take looked at while it listens (`about`, null for none): the piece said so far is cut (cut), the next
   * one is said of that take. The same take told again: its words as they are now (its label), nothing cut.
   */
  function contextAtelier(about) {
    const mine = session?.where === ATELIER ? session : null;
    if (!mine || mine.phase === 'writing') return;
    const next = taken(about),
      same = keyOf(next) === keyOf(mine.told);
    mine.told = next;
    if (same) {
      if (next) mine.piece.about = next;
      return;
    }
    cut(mine, next);
    changed();
  }
  /** A piece of sound heard: in the piece of the take looked at, cut at the length the server takes. */
  function overheard(mine, data) {
    const level = Number(data.level) || 0,
      piece = mine.piece;
    piece.chunks.push(data.samples);
    piece.samples += data.samples.length;
    piece.loudest = Math.max(piece.loudest, level);
    mine.heard += data.samples.length;
    mine.loudest = Math.max(mine.loudest, level);
    mine.levels.push(level);
    if (mine.levels.length > WAVE) mine.levels.splice(0, mine.levels.length - WAVE);
    // As long as the server takes (two minutes): written now, and it goes on, said of the same take.
    if (piece.samples / mine.rate >= longest()) cut(mine, piece.about);
  }
  /**
   * A piece ends (another take looked at, the length the server takes, the sending): long and loud enough, it is
   * written at once, behind those before it. Too short or silent, it is let go, and its take goes to the next piece
   * when that one has none (a take clicked, then nothing looked at: what follows is said of it). `next`: the take of
   * the next piece.
   */
  function cut(mine, next) {
    const piece = mine.piece;
    mine.piece = { about: next, chunks: [], samples: 0, loudest: 0 };
    if (piece.samples / mine.rate >= SHORTEST && piece.loudest >= QUIET) mine.parts.push(written(mine, piece));
    else if (!next) mine.piece.about = piece.about;
  }
  /** The words of a piece, asked of the server at once: '' for none, null when they failed (said) or were let go. */
  function written(mine, piece) {
    const controller = new AbortController();
    let sound = joined(piece.chunks, piece.samples);
    mine.controllers.add(controller);
    const words = (async () => {
      try {
        const posted = wavOf(await resampled(sound, mine.rate, page.OfflineAudioContext));
        sound = null;
        controller.signal.throwIfAborted();
        const response = await api('dictation/transcribe', posted, {
          raw: true,
          headers: { 'Content-Type': 'audio/wav' },
          signal: controller.signal,
        });
        return String((await response.json())?.text ?? '').trim();
      } catch (error) {
        if (session === mine && !controller.signal.aborted) failed(mine, error);
        return null;
      } finally {
        mine.controllers.delete(controller);
      }
    })();
    return { about: piece.about, words };
  }
  /** A piece that could not be written: said at once, each reason once (a server that fails fails each piece). */
  function failed(mine, error) {
    const reason = error?.message || String(error);
    if (mine.failures.has(reason)) return;
    mine.failures.add(reason);
    notice(reason);
  }
  /**
   * Its microphone stopped by itself while it listens (unplugged): what was said is written at once, and it waits for
   * its sending (or its bin), hearing nothing more.
   */
  function unplugged(mine) {
    notice(STOPPED);
    cut(mine, mine.piece.about);
    stopSound(mine);
    mine.levels = [];
    changed();
  }
  /**
   * Its button clicked again: the listening ends, its last piece is written, all its words are waited for and handed
   * back, { seconds, parts: [{ context, text }] }: how long it listened, and what was said of each take in the order
   * it was said (no part empty, those of one take said in a row put together). Null when it hands back nothing (said,
   * unless nothing was said at all) or was let go meanwhile; while its microphone opens, it is let go.
   */
  function sendAtelier() {
    const mine = session?.where === ATELIER ? session : null;
    if (!mine) return Promise.resolve(null);
    if (mine.phase === 'starting') {
      cancelAtelier();
      return Promise.resolve(null);
    }
    mine.sending ??= gathered(mine);
    return mine.sending;
  }
  async function gathered(mine) {
    mine.phase = 'writing';
    changed();
    // What the worklet still holds, then the microphone is let go.
    await drained(mine);
    stopSound(mine);
    if (session !== mine) return null;
    cut(mine, null);
    const texts = await Promise.all(mine.parts.map(part => part.words));
    if (session !== mine) return null;
    end(mine);
    const parts = [];
    mine.parts.forEach(({ about }, index) => {
      const text = texts[index],
        last = parts.at(-1);
      if (!text) return;
      // Said of the same take in a row (cut at the server's length, another take passed over in silence): one part.
      if (last && keyOf(last.context) === keyOf(about)) last.text += ' ' + text;
      else parts.push({ context: about, text });
    });
    if (parts.length) return { seconds: Math.round((mine.heard / mine.rate) * 10) / 10, parts };
    if (!mine.parts.length) {
      // Nothing said (a click and its second click): nothing to say either.
      if (mine.heard / mine.rate >= SHORTEST) notice(mine.loudest < QUIET ? SILENT : NOTHING);
    } else notice(texts.every(text => text === null) ? LOST : NOTHING);
    return null;
  }
  /** Its bin: the listening ends, every word asked is let go, nothing is handed back. */
  function cancelAtelier() {
    const mine = session?.where === ATELIER ? session : null;
    if (!mine) return;
    for (const controller of mine.controllers) controller.abort();
    stopSound(mine);
    end(mine);
  }

  // ------------------------------------------------------------------ the strip
  function listening(where, mine) {
    const { bars, hint } = PLACES[where],
      strip = element('span', `dictation-strip in-${where}`),
      dot = element('span', 'dictation-dot'),
      time = element('span', 'dictation-time', '0:00'),
      levels = element('span', 'dictation-bars');
    strip.setAttribute('role', 'status');
    for (const part of [dot, time, levels]) part.setAttribute('aria-hidden', 'true');
    for (let index = 0; index < bars; index++) levels.append(element('i', index >= bars - 4 ? 'is-now' : ''));
    strip.append(element('span', 'sr-only', 'Dictée : écoute en cours'), dot, time, levels);
    if (hint) {
      const help = element('span', 'dictation-hint');
      help.append(element('kbd', '', 'Échap'), ' annule');
      strip.append(help);
    }
    mine.bars = [...levels.children];
    mine.time = time;
    drawLevels(mine);
    return strip;
  }
  function writing(where) {
    const strip = element('span', `dictation-strip is-writing in-${where}`),
      ring = element('span', 'dictation-ring');
    strip.setAttribute('role', 'status');
    ring.setAttribute('aria-hidden', 'true');
    strip.append(ring, element('span', '', 'Transcription…'));
    return strip;
  }
  function drawLevels(mine) {
    const { high } = PLACES[mine.where],
      bars = mine.bars ?? [],
      levels = mine.levels;
    for (let index = 0; index < bars.length; index++)
      bars[index].style.height = `${barHeight(levels[levels.length - bars.length + index] ?? 0, high)}px`;
    if (mine.time) mine.time.textContent = clock(mine.samples / mine.rate);
  }
  /** The strip where the dictation is: the bar of the chat (in the place of its choices), the corner of the
   * prompt of the Studio, the field of the Bobine (in the place of its words). Drawn again, it is put back. */
  function place() {
    const mine = session;
    if (!mine?.strip) return;
    const field = fieldOf(mine.where),
      host = field ? PLACES[mine.where].host(field) : null;
    if (!host) return;
    if (field.placeholder !== LISTEN_PLACEHOLDER) {
      field.dataset.dictationPlaceholder = field.placeholder;
      field.placeholder = LISTEN_PLACEHOLDER;
    }
    host.classList.add('is-dictating');
    // (0.6.552) The answer to a question as the Bobine: in the place of its words, at the left of its microphone.
    if (mine.where === 'bobine' || mine.where === 'ask') {
      const button = host.querySelector('.dictation-mic');
      if (mine.strip.parentNode !== host || mine.strip.nextSibling !== button) host.insertBefore(mine.strip, button);
    } else if (mine.strip.parentNode !== host) host.append(mine.strip);
    if (mine.host && mine.host !== host) mine.host.classList.remove('is-dictating');
    Object.assign(mine, { host, field });
  }
  function unplace(mine) {
    mine.strip?.remove();
    mine.host?.classList.remove('is-dictating');
    for (const box of new Set([fieldOf(mine.where), mine.field].filter(Boolean))) {
      if (box.placeholder === LISTEN_PLACEHOLDER && box.dataset.dictationPlaceholder !== undefined)
        box.placeholder = box.dataset.dictationPlaceholder;
      delete box.dataset.dictationPlaceholder;
    }
  }
  /**
   * Every 300 ms: the strip back where it goes if its place was drawn again; its place gone from the screen
   * (another page opened), the listening ends there, and what was said is written in that place's box.
   */
  function follow(mine) {
    if (session !== mine) return;
    if (!mine.strip?.isConnected || mine.strip.parentNode !== mine.host) place();
    if (mine.phase === 'listening' && !(mine.strip?.isConnected && mine.strip.getClientRects().length)) void finish();
    // (0.6.514) During « Transcription… », the send armed let go as soon as the user changes their mind (a key typed in
    // the box, another page, another conversation): the arrow says so again, before the words come.
    if (mine.phase === 'writing' && mine.armed && !(mine.strip?.getClientRects().length && armedNow(mine))) {
      mine.armed = null;
      changed();
    }
  }

  // ------------------------------------------------------------------ the keys
  /** The place Ctrl+M dictates in: the box that has the focus, else the one on screen (not under a dialog). */
  function placeOfKeys(target) {
    // (0.6.455) The chat open over the Studio, which is only blurred behind it: the chat first. The prompt of the
    // Studio took the words.
    const order =
      document?.body?.dataset?.chat === 'open' ? ['chat', ...ORDER.filter(where => where !== 'chat')] : ORDER;
    for (const where of order) if (target && fieldOf(where) === target) return where;
    // (0.6.911) A modal one: the window of a take is not, the page under it is inert (app.js, takeOpened).
    const open = document?.querySelector?.('dialog:modal');
    for (const where of order) {
      const field = fieldOf(where);
      // (0.6.455) Nor a box made inert (the Studio while Moodix AI sets it).
      if (!field || field.disabled || field.closest?.('[inert]') || !field.getClientRects?.().length) continue;
      if (open && !open.contains(field)) continue;
      return where;
    }
    return null;
  }
  /**
   * (0.6.455) Whether Échap is the dictation's: its strip on screen (or its microphone being opened), no dialog over
   * it. Its place gone during « Transcription… », Échap took the words away, and the menu it was pressed for stayed.
   */
  function escapable(mine) {
    // (0.6.602) Never the atelier's dictation: Échap closes what one looks at while it listens; its bin lets it go.
    if (mine.where === ATELIER) return false;
    const open = document?.querySelector?.('dialog:modal');
    if (open && !open.contains(mine.strip ?? mine.field)) return false;
    return mine.phase === 'starting' || Boolean(mine.strip?.isConnected && mine.strip.getClientRects?.().length);
  }
  page?.addEventListener?.(
    'keydown',
    event => {
      if (session && event.key === 'Escape' && !event.isComposing && escapable(session)) {
        event.preventDefault();
        event.stopPropagation();
        return cancel();
      }
      if (!event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.repeat) return;
      if (String(event.key).toLowerCase() !== 'm') return;
      // (0.6.602) The atelier's dictation ends by its own button: Ctrl+M in a box says that a dictation is under way.
      const where = (session?.where === ATELIER ? null : session?.where) ?? placeOfKeys(event.target);
      if (!where) return;
      event.preventDefault();
      event.stopPropagation();
      void toggle(where);
    },
    true,
  );
  page?.navigator?.mediaDevices?.addEventListener?.('devicechange', () => void countMicrophones());
  if (supported()) void countMicrophones();

  return {
    refresh,
    mic,
    adopt,
    toggle,
    finish,
    cancel,
    repaint: paintAll,
    /** Whether a dictation listens or writes (in `where`, or anywhere). (0.6.602) 'atelier': the atelier's. */
    busy: where => Boolean(session && (!where || session.where === where)),
    sendAfter,
    /** (0.6.514) What the arrow of `where` does now, in its bubble: '' when no dictation is there. */
    sendTip: where => {
      const mine = session?.where === where ? session : null;
      if (!mine) return '';
      return mine.armed ? SEND_ARMED : mine.phase === 'writing' ? SEND_LATER : SEND_NOW;
    },
    /**
     * Follows the dictation: called when it begins, writes, ends. (0.6.602) The atelier's too, and when a take looked
     * at cuts its piece; not at each level heard (atelier.levels, read as often as its wave is drawn).
     */
    watch: watcher => {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    status: () => status,
    /**
     * (0.6.602) The dictation of the atelier (app.js: its button beside the pill of the conversation), written in no
     * box: `start(context)`, then `context(context)` at each take looked at ({ key, label, … }, null for none);
     * `send()` → { seconds, parts: [{ context, text }] } or null; `cancel()`, its bin. `state()`: 'idle', 'starting',
     * 'listening' or 'writing' (sent, its words on their way); `levels()`: how loud its last 24 pieces were (0 to 1,
     * the last at the end), for its wave; (0.6.937) `seconds()`: how long it has heard, for its time in the bar;
     * `why()`: why it cannot start now, '' when it can.
     */
    atelier: {
      start: startAtelier,
      context: contextAtelier,
      send: sendAtelier,
      cancel: cancelAtelier,
      state: () => (session?.where === ATELIER ? session.phase : 'idle'),
      levels: () => {
        const heard = session?.where === ATELIER ? session.levels : [];
        return Array.from({ length: WAVE }, (_, index) => loudness(heard[heard.length - WAVE + index] ?? 0));
      },
      seconds: () => (session?.where === ATELIER && session.rate ? session.heard / session.rate : 0),
      why: () => why({ where: ATELIER }),
    },
  };
}
