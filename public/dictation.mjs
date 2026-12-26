/**
 * (0.6.452) The dictation (claude_design/maquettes-dictee, his answer of 26/11 « D'accord pour tout »): a microphone
 * in the bar of the chat, at the left of the arrow; in the corner of the Studio's prompt, at the left of the wand,
 * which it never replaces (his words, the same day: « dictée ne remplace pas la baguette magique »), alone there only
 * in Son, which has no wand; in the answer to a question of the Studio. A click listens, another ends, Échap
 * cancels, Ctrl+M is the click of the place where one writes. The words arrive in the box at its cursor, to be read
 * before they are sent: nothing leaves by itself, and nothing is sent while the dictation listens or writes.
 * The sound is taken here as it is heard (public/dictation-worklet.mjs), at 16 kHz where the browser brings the
 * microphone to it (Chromium), else at its own rate and brought there at the end; mono, 16 bits, it is posted to the
 * server (axolithe-engines/dictee.rs), which hands it to Qwen3-ASR on this computer and keeps none of it.
 * (0.6.514) The arrow of the chat (Entrée too) is no longer greyed while it listens or writes: one
 * press there ends the listening as a second click on the microphone does, and the message leaves once its words are
 * written (sendAfter), where the user had to click the microphone, then the arrow (his words: « Il appuierait une seule
 * fois au lieu de 2 »). Nothing else leaves by itself.
 * (23/12, Léo : « qu'on voit nos mots apparaître pendant qu'on les dicte ») Its words come in grey in the box while one
 * speaks (dictee/apercu.mjs asks for them, dictee/mots.mjs shows them): a preview only. What is written in the box at the
 * end is the text of the whole sound, as before; Échap takes the preview away.
 * (21/12, les onglets en haut, décision 4) The dictation of the atelier (the microphone of the capsule of Axolithe,
 * 0.6.602) is gone with the capsule: one dictates to Axolithe by the microphone of the input of its window.
 */
import { creerApercu } from './dictee/apercu.mjs';
import { creerMots } from './dictee/mots.mjs';

export const LISTEN_PLACEHOLDER = 'Je vous écoute…';
export const WRITE_PLACEHOLDER = 'J’écris ce que vous avez dit…';
export const SHORTCUT = 'Ctrl+M';
/** The microphone chosen in Paramètres › Axolithe › Dictée (its deviceId), kept by this browser. */
export const MIC_KEY = 'axolithe.dictation.mic';
// As axolithe-engines/dictee.rs says it (tests/dictation.mjs checks they are the same).
export const UNAVAILABLE =
  'Dictée indisponible : son modèle n’est pas installé. Installez-le dans Paramètres › Axolithe › La dictée.';
export const BLOCKED =
  'Le micro est bloqué pour cette page. Autorisez-le dans le navigateur (le cadenas à gauche de l’adresse), puis réessayez.';
export const NO_MIC = 'Aucun micro trouvé sur cet ordinateur.';
/** What « Générer » says while the dictation listens or writes; « Envoyer » when held. */
export const DICTATING = 'La dictée n’a pas encore écrit son texte.';
/** (0.6.514) What the arrow of the chat says while the dictation listens, writes, or will send. */
export const SEND_NOW = 'Transcrire et envoyer';
export const SEND_LATER = 'Envoyer à la fin de la transcription';
export const SEND_ARMED = 'Envoi prévu à la fin de la transcription';
// Son micro pendant qu'elle écrit ; la flèche déjà pressée, un clic ici retient l'envoi.
const WRITING = 'La dictée écrit ce que vous avez dit.',
  UNARM = WRITING + ' Un clic ici annule l’envoi.';
const UNSUPPORTED = 'Ce navigateur ne donne pas le micro à cette page.';
const TAKEN = 'Le micro est pris par un autre programme. Fermez-le, puis réessayez.';
const ELSEWHERE = 'Une dictée est déjà en cours.';
const SILENT = 'Le micro n’a rien entendu. Vérifiez qu’il n’est pas coupé (Paramètres › Axolithe › La dictée › Essayer).';
const NOTHING = 'La dictée n’a reconnu aucun mot.';
const CLOSED = 'La case de la dictée n’est plus ouverte. Ce qui a été dit : « ';
const FULL = 'La case est pleine : la fin de la dictée n’y tient pas.';
const GARDEE = 'Ce que vous avez dicté vous attend dans la saisie de sa conversation.';
const DEJA_COMPRIS = ' Les mots déjà compris sont écrits.';
// (0.6.455) A box closed for a moment (the chat while its history is read, the Studio while Axolithe sets it).
const SHUT = 'Cette case est fermée pour le moment : la dictée ne peut pas y écrire.';
const ENDED = 'Le micro s’est arrêté : ce qui a été dit jusque-là est écrit.';
const RATE = 16000;
// Shorter than this, nothing was said (a click and its second click): nothing is asked.
const SHORTEST = 0.3;
// Quieter than this all along (RMS), the microphone is cut: nothing is asked, and it is said.
const QUIET = 0.002;
/** What hears the microphone, for the dictation and for « Essayer » (public/dictation-settings.mjs). */
export const WORKLET = '/dictation-worklet.mjs';

/**
 * Ses trois endroits : la case où elle écrit, l'élément où va sa bande (composants/dictee.css : ne pas garder, la voix,
 * le temps dans le Chat seulement), les mots de son bouton.
 */
const PLACES = {
  chat: {
    field: '#prompt',
    host: field => field.closest?.('#chat-form')?.querySelector?.('.composer-options') ?? null,
    tip: 'Dicter',
    clock: true,
    // (0.6.514) Its box stays shown while it listens: a click of the mouse gives it the focus back (focusBack).
    refocus: true,
  },
  studio: {
    field: '#studio-prompt',
    host: field => field.closest?.('.studio-prompt-field') ?? null,
    tip: 'Dicter le prompt',
  },
  // (0.6.552) The answer to the question of Axolithe, over « Générer » in the Studio (studio/axolithe/repondre.mjs, askBox).
  ask: {
    field: '#studio-ask-words',
    host: field => field.closest?.('.studio-ask-field') ?? null,
    tip: 'Répondre à voix haute',
  },
};
// Ctrl+M out of a box: the place on screen, the Studio before the chat it opens over. (0.6.552) The
// answer to a question first: it is what the Studio waits for.
const ORDER = ['ask', 'studio', 'chat'];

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
 * How loud a level heard is (RMS of 40 ms), for the wave of the strip and the segments of « Essayer »: 0 at −55 dB
 * (silence) to 1 at 0 dB, the loud levels drawn apart (power 1.5). Measured on 26/11 in Chromium, its gain control
 * on: a voice speaks at −17 dB in the median, at −8 dB in its loudest tenth, its peaks near −4 dB. The scale stopped
 * at −15 dB first: the bars stood all at their top while one spoke, a block where the voice should be seen.
 */
export function loudness(level) {
  const loud = 20 * Math.log10(Math.max(Number(level) || 0, 1e-6));
  return Math.min(1, Math.max(0, (loud + 55) / 55)) ** 1.5;
}

/** The time of the strip: 0:06, 1:59. */
export const clock = seconds => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

/** The sound posted to the server, as axolithe-engines/dictee.rs reads it: WAV, PCM 16 bits, mono, 16 kHz. */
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

/** `icon` : les icônes de la page ; `icone`, `vif` et `avancer` : celles de sa bande, et ce qui vit (vivant/vif.mjs). */
export function setupDictation({ api, icon, icone, vif, avancer, notice = () => {}, page = globalThis.window }) {
  const document = page?.document;
  let status = null,
    loading = null,
    // The microphones the browser lists (enumerateDevices), null while unknown.
    microphones = null,
    // The dictation under way: { where, phase: 'starting' | 'listening' | 'writing', … }, or null.
    session = null;
  const mots = creerMots(document);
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
      words = writing ? WRITING : mine ? 'Garder ce texte' : place.tip;
    button.classList.toggle('is-listening', Boolean(mine) && !writing);
    button.classList.toggle('is-busy', writing);
    // Pendant qu'elle écoute, le même bouton garde le texte.
    const drawn = button.querySelector?.('use');
    if (drawn) {
      record.drawn ??= drawn.getAttribute('href');
      drawn.setAttribute('href', mine ? '#k-coche' : record.drawn);
    }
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
   * the Studio): another one there when the words come, they are not written in it. (21/12) `away(scope, words)`: the
   * message sent (its arrow pressed), then another one there when its words come: they leave in its own (true), or
   * cannot (false: said, as for a box gone). `away` gets too what puts them in the text typed at the press, at its cursor.
   * `garder(scope, words)` : les mots d'une conversation quittée sans les envoyer, gardés dans sa saisie ; true s'ils le sont.
   */
  function adopt(button, where, { held = null, scope = null, away = null, garder = null } = {}) {
    const record = { button, where, held, scope, away, garder };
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
      loudest: 0,
      strip: null,
      wave: null,
      time: null,
      controller: null,
      timer: null,
      // The words said so far (their preview), and what asks for them.
      dits: '',
      apercu: null,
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
    // The engine of the dictation starts while one speaks (axolithe-engines/dictee.rs).
    void api('dictation/warm', {}).catch(() => {});
    if (!(await hearing(mine)) || session !== mine) return;
    mine.phase = 'listening';
    mine.strip = listening(where, mine);
    place();
    mine.timer = page.setInterval(() => follow(mine), 100);
    // At another rate (Firefox), the sound is brought to 16 kHz at the end only: no preview.
    if (mine.rate === RATE)
      mine.apercu = creerApercu({
        api,
        page,
        montrer: dits => {
          if (session !== mine) return;
          mine.dits = dits;
          showWords(mine);
        },
      });
    if (mouse) focusBack(mine);
    changed();
    // One is open: the list is true now (a button greyed for none is lit again).
    if (microphones && !microphones.length) void countMicrophones();
  }
  /**
   * (0.6.602) The microphone opened for `mine`, the dictation of a box, its sound handed by the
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
    // stood there before, its time stopped, until a click.
    for (const track of stream.getAudioTracks?.() ?? [])
      track.addEventListener?.('ended', () => {
        if (session !== mine || mine.phase !== 'listening') return;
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
      const sound = new page.AudioWorkletNode(context, 'axolithe-dictation', { numberOfOutputs: 1, outputChannelCount: [1] }),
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
    mine.chunks.push(data.samples);
    mine.samples += data.samples.length;
    mine.apercu?.entendre(data.samples);
    mine.loudest = Math.max(mine.loudest, Number(data.level) || 0);
    if (mine.phase !== 'listening') return;
    drawLevel(mine, data.level);
    // Two minutes at most (choice 12): it ends by itself there, and writes what was said.
    if (mine.samples / mine.rate >= longest()) void finish();
  }

  /** Ends the listening: what was said is written in the box. */
  async function finish() {
    const mine = session;
    if (!mine || mine.phase !== 'listening') return;
    mine.phase = 'writing';
    // The preview under way is let go: the engine is for the whole sound now. Its words stay until the text comes.
    mine.apercu?.arreter();
    mine.strip?.remove();
    mine.strip = writing(mine);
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
      if (error?.name === 'AbortError') return;
      // Les mots déjà montrés en gris restent : tout ce qui avait été dit était perdu. Rien ne part.
      mine.armed = null;
      if (mine.dits && !write(mine, mine.dits)) return; // (Où ils sont est dit.)
      return notice((error?.message || String(error)) + (mine.dits ? DEJA_COMPRIS : ''));
    }
    if (session !== mine) return;
    end(mine);
    if (!words) return notice(NOTHING);
    // (21/12, Léo : « ce serait bien que le message s'envoie même quand on change d'onglet ») Sent, then another
    // conversation shown: its words leave in its own, never in the one shown.
    if (sentAway(mine, words)) return;
    // (0.6.514) The arrow pressed meanwhile: the message leaves with all its words, once. Not when they are said in
    // the notice instead (another conversation gone), nor cut (the box full): what failed is said, and nothing leaves.
    if (write(mine, words) && mine.armed) sendNow(mine);
  }
  /** Whether another conversation (or mode) is shown in the place of `mine`, which can send its words to its own. */
  function away(mine) {
    const { scope, away: send } = mics.get(mine.where) ?? {};
    return Boolean(scope && send && scope() !== mine.scope);
  }
  /** The send armed, another conversation (or mode) shown now: its words handed to its own (`away`); true if taken. */
  function sentAway(mine, words) {
    if (!mine.armed || !away(mine)) return false;
    mine.armed = null;
    try {
      const placer = text => {
        const made = landing(mine, text, words);
        return made ? text.slice(0, made.from) + made.piece + text.slice(made.to) : text;
      };
      return mics.get(mine.where).away(mine.scope, words, placer) === true;
    } catch (error) {
      notice(error?.message || String(error));
      return false;
    }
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
   * Échap: nothing is written, the microphone is let go, the transcription asked is let go too.
   */
  function cancel() {
    const mine = session;
    if (!mine) return;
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
    mine.apercu?.arreter();
    mots.retirer();
    unplace(mine);
    changed();
  }

  /** Where the words go in `text`, the box as it is now: at the cursor of the click, or at its end if it changed since. */
  function landing(mine, text, words) {
    const { value, start, end: stop } = mine.saved,
      at = text === value ? [start, stop] : [text.length, text.length];
    return insertion(text, at[0], at[1], words);
  }
  /** The preview in grey where its words will go; not over the text of another conversation or mode. */
  function showWords(mine) {
    const field = fieldOf(mine.where),
      scope = mics.get(mine.where)?.scope,
      made = mine.dits && field && !(scope && scope() !== mine.scope) ? landing(mine, field.value, mine.dits) : null;
    if (!made) return mots.retirer();
    mine.montre = field.value;
    mots.montrer(field, { avant: field.value.slice(0, made.from), dits: made.piece, apres: field.value.slice(made.to) });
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
    // Une conversation quittée les garde pour son retour (`garder`) : le bandeau, l'avis suivant l'effaçait.
    const ailleurs = Boolean(scope && scope() !== mine.scope);
    if (ailleurs && mics.get(mine.where).garder?.(mine.scope, words)) return notice(GARDEE);
    if (!field || field.disabled || field.readOnly || ailleurs) return notice(CLOSED + words + ' »');
    const made = landing(mine, field.value, words);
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

  // ------------------------------------------------------------------ the strip
  /** Ne pas la garder, puis `parts` ; `said` est lu à voix haute. */
  function strip(where, said, ...parts) {
    const made = element('span', `neuf dictee dans-${where}`),
      leave = element('button', 'bouton-icone');
    leave.type = 'button';
    leave.setAttribute('aria-label', 'Ne pas garder la dictée');
    leave.title = 'Ne pas garder (Échap)';
    leave.append(icone('x'));
    leave.onclick = () => cancel();
    const words = element('span', 'dictee-dit', said);
    words.setAttribute('role', 'status');
    made.append(leave, ...parts, words);
    return made;
  }
  function listening(where, mine) {
    mine.wave = vif('voix');
    mine.time = PLACES[where].clock ? element('span', 'dictee-temps', '0:00') : null;
    mine.time?.setAttribute('aria-hidden', 'true');
    drawLevel(mine, 0);
    return strip(where, 'Dictée : écoute en cours', mine.wave, ...(mine.time ? [mine.time] : []));
  }
  /** Le temps dit reste à côté du filet : la bande ne change pas de forme. */
  const writing = mine => strip(mine.where, 'La dictée écrit ce que vous avez dit', vif('filet'), ...(mine.time ? [mine.time] : []));
  function drawLevel(mine, level) {
    // Le silence reste une ligne qui frémit ; une voix ordinaire remplit la bande.
    avancer(mine.wave, 0.08 + 1.1 * loudness(level));
    if (mine.time) mine.time.textContent = clock(mine.samples / mine.rate);
  }
  /** The strip where the dictation is: the bar of the chat (in the place of its choices), the corner of the
   * prompt of the Studio, the answer to a question (in the place of its words). Drawn again, it is put back. */
  function place() {
    const mine = session;
    if (!mine?.strip) return;
    const field = fieldOf(mine.where),
      host = field ? PLACES[mine.where].host(field) : null;
    if (!host) return;
    field.dataset.dictationPlaceholder ??= field.placeholder;
    field.placeholder = mine.phase === 'writing' ? WRITE_PLACEHOLDER : LISTEN_PLACEHOLDER;
    host.classList.add('is-dictating');
    // (0.6.552) The answer to a question: in the place of its words, at the left of its microphone.
    if (mine.where === 'ask') {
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
      if ([LISTEN_PLACEHOLDER, WRITE_PLACEHOLDER].includes(box.placeholder) && box.dataset.dictationPlaceholder !== undefined)
        box.placeholder = box.dataset.dictationPlaceholder;
      delete box.dataset.dictationPlaceholder;
    }
  }
  /** Its box drawn again, written in, or holding another text now: the words follow. */
  function followWords(mine) {
    const field = fieldOf(mine.where),
      scope = mics.get(mine.where)?.scope;
    if (field !== mine.field || field?.value !== mine.montre || mots.la() === Boolean(scope && scope() !== mine.scope)) showWords(mine);
    else mots.replacer();
  }
  /**
   * Every 100 ms: the strip (and the words in grey) back where it goes if its place was drawn again; its place gone from the screen
   * (another page opened), the listening ends there, and what was said is written in that place's box.
   */
  function follow(mine) {
    if (session !== mine) return;
    if (!mine.strip?.isConnected || mine.strip.parentNode !== mine.host) place();
    if (mine.dits) followWords(mine);
    if (mine.phase === 'listening' && !(mine.strip?.isConnected && mine.strip.getClientRects().length)) void finish();
    // (0.6.514) During « Transcription… », the send armed let go as soon as the user changes their mind (a key typed in
    // the box, another page): the arrow says so again, before the words come. (21/12) Not for another conversation
    // shown: sent, its words leave in their own (sentAway).
    if (mine.phase === 'writing' && mine.armed && !away(mine) && !(mine.strip?.getClientRects().length && armedNow(mine))) {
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
    // (0.6.911) A modal one: the window of a take is not, the page under it is inert (chat/ailleurs.mjs, takeOpened).
    const open = document?.querySelector?.('dialog:modal');
    for (const where of order) {
      const field = fieldOf(where);
      // (0.6.455) Nor a box made inert (the Studio while Axolithe sets it).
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
      const where = session?.where ?? placeOfKeys(event.target);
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
    /** Whether a dictation listens or writes (in `where`, or anywhere). */
    busy: where => Boolean(session && (!where || session.where === where)),
    sendAfter,
    /** (0.6.514) What the arrow of `where` does now, in its bubble: '' when no dictation is there. */
    sendTip: where => {
      const mine = session?.where === where ? session : null;
      if (!mine) return '';
      return mine.armed ? SEND_ARMED : mine.phase === 'writing' ? SEND_LATER : SEND_NOW;
    },
    /**
     * Follows the dictation: called when it begins, writes, ends; not at each level heard.
     */
    watch: watcher => {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    status: () => status,
  };
}
