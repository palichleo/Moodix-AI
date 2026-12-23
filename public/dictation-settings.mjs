/**
 * (0.6.452) Paramètres › Moodix AI › Dictée (claude_design/maquettes-dictee, D12 and D13, approved on 26/11): its
 * model, downloaded or taken away at once (« Télécharger » with its licence, « Retirer » asked first); the microphone
 * of this browser and its trial (its level only: nothing is played back, nothing is kept); the language; where it runs
 * (« Carte graphique » greyed with its reason when no build of llama.cpp for a card is installed); the words to write
 * well. (0.6.800) Those four are kept as they change (`onChange`: the settings save themselves): a choice at once,
 * the words once their field is left.
 */
import { demander as poser } from './composants/question.mjs';
import { MIC_KEY, WORKLET, loudness } from './dictation.mjs';
import { sizeText } from './missing-file.mjs';

const LANGUAGES = [
  ['fr', 'Français'],
  ['en', 'Anglais'],
  ['auto', 'Automatique'],
];
const PLACES = [
  ['auto', 'Automatique'],
  ['cpu', 'Processeur'],
  ['gpu', 'Carte graphique'],
];
/** Under « Où »: why the words do not show while one speaks, and what would show them. */
export function whereLine(place, card) {
  if (place === 'gpu') return 'Vos mots apparaissent pendant que vous parlez';
  if (place === 'auto' && card?.available)
    return 'Sur la carte graphique quand elle a la place : vos mots apparaissent alors pendant que vous parlez';
  const late = 'Au processeur, vos mots arrivent à la fin.';
  return card?.available
    ? `${late} Sur la carte graphique, pendant que vous parlez.`
    : `${late} ${card?.reason ?? ''}`.trim();
}
// The card measured by the study, the processor alone by Moodix (26/11, 0.6.453: 2.1 s for a sentence of 8 to 10 s).
export const CARD_TIP =
  'Une phrase en 0,3 s au lieu de 2 s, mais 3,6 Go de la carte en moins pour le chat et les générations.';
const FIRST_INSTALL = 'Installez d’abord le modèle.';
const REMOVE_WORDS = (size, own) =>
  own
    ? `Son modèle (${size}) et sa version de llama.cpp sont effacés : il faudra les télécharger à nouveau pour dicter.`
    : `Son modèle (${size}) est effacé : il faudra le télécharger à nouveau pour dicter. Le llama.cpp du Chat reste.`;
const licenseName = license => String(license?.name || 'Apache-2.0').replace(/^Apache-2\.0$/, 'Apache 2.0');
const licenseTip = license =>
  licenseName(license) === 'Apache 2.0'
    ? 'Licence Apache 2.0 : usage personnel et commercial permis.'
    : `Licence ${licenseName(license)}.`;

/** The lit segments of the level of the trial (ten), from its RMS, on the scale of the bars of the strip. */
export function meterSegments(level) {
  return Math.round(loudness(level) * 10);
}

/**
 * (0.6.658) The line of the dictation in Paramètres › Moodix AI: its model, then in a few words what its settings say
 * (« Français · Processeur · Micro par défaut de Windows »); before its model is there, what the line « Modèle » says.
 */
export function dictationLine(status, current, micName) {
  const name = status?.model?.name || 'Qwen3-ASR 1.7B';
  // Its name is the line's: not said twice.
  if (!status?.installed || status?.job?.state === 'running') {
    const said = modelLine(status);
    return { name, said: said.startsWith(name) ? said.slice(name.length).replace(/^[,·]?\s*(·\s*)?/, '') : said };
  }
  const language = Object.fromEntries(LANGUAGES)[current?.language ?? 'fr'] ?? 'Français',
    // « Automatique » alone would be read as the language.
    place = (current?.place ?? 'auto') === 'auto' ? 'Place automatique' : (Object.fromEntries(PLACES)[current.place] ?? 'Processeur');
  return { name, said: [language, place, micName].filter(Boolean).join(' · ') };
}

/** What the line « Modèle » says: to download (its size), downloading (how far), installed. */
export function modelLine(status) {
  const model = status?.model ?? {},
    job = status?.job ?? {},
    name = model.name || 'Qwen3-ASR 1.7B';
  if (job.state === 'running') {
    const total = Number(job.total) || 0,
      received = Math.min(total, Number(job.received) || 0),
      share = total ? Math.floor((received / total) * 100) : 0;
    return `Téléchargement : ${share} % · ${sizeText(received)} sur ${sizeText(total)}`;
  }
  if (status?.installed) return `${name} · installé · ${sizeText(model.bytes)}`;
  // Its size unknown (the server not read): never « 1 Mo à télécharger ».
  // Its model there, only a llama.cpp is missing: its size is not known before GitHub is asked.
  if (model.bytes && model.left === 0) return `${name}, d’Alibaba · llama.cpp à télécharger · ${licenseName(model.license)}`;
  const left = Number(model.left || model.bytes) || 0;
  return `${name}, d’Alibaba · ${left ? `${sizeText(left)} à télécharger · ` : ''}${licenseName(model.license)}`;
}

export function setupDictationSettings({
  $,
  node,
  api,
  dictation = null,
  demander = poser,
  // (0.6.800) Told when one of its settings changed (the words: once their field is left): kept at once.
  onChange = () => {},
  page = globalThis.window,
}) {
  let status = null,
    saved = null,
    current = null,
    savedMic = '',
    mic = '',
    following = false,
    acting = false,
    trial = null,
    said = '';
  const section = $('dictation-settings');
  if (!section)
    return { load: async () => {}, draft: () => null, where: () => null, dirty: () => false, save: async () => {}, revert() {}, close() {} };

  const readMic = () => {
    try {
      return page?.localStorage?.getItem(MIC_KEY) ?? '';
    } catch {
      return '';
    }
  };
  const keepMic = value => {
    try {
      if (value) page?.localStorage?.setItem(MIC_KEY, value);
      else page?.localStorage?.removeItem(MIC_KEY);
    } catch {
      // Storage refused (a private window): the microphone of the system, as before.
    }
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  /**
   * (0.6.455) A tip said, or none: a title emptied left the bubble of before (public/help-tips.mjs keeps the tip of a
   * title it took). « Essayer », lit once the model came, still said « Installez d’abord le modèle. ».
   */
  const tip = (element, text) => {
    element.title = text;
    if (!text && element.dataset) delete element.dataset.tip;
  };

  /** A row of choices made once; `paint` says which is pressed, and which cannot be. */
  function segments(box, list, pick) {
    box.replaceChildren(
      ...list.map(([id, name]) => {
        const choice = node('button', 'settings-segment', name);
        choice.type = 'button';
        choice.dataset.value = id;
        choice.setAttribute('role', 'radio');
        choice.onclick = () => {
          if (choice.getAttribute('aria-disabled') === 'true') return;
          pick(id);
        };
        return choice;
      }),
    );
  }
  segments($('dictation-language'), LANGUAGES, language => change({ language }));
  segments($('dictation-place'), PLACES, place => change({ place }));
  $('dictation-words').oninput = () => {
    if (current) current.words = $('dictation-words').value;
  };
  $('dictation-words').onchange = () => onChange();
  $('dictation-mic').onchange = () => {
    mic = $('dictation-mic').value;
    paint();
    if (trial) void startTrial();
    onChange();
  };
  $('dictation-get').onclick = () => void act();
  // (0.6.658) « Télécharger » on the line of the dictation too, while its model is not there.
  if ($('dictation-get-line')) $('dictation-get-line').onclick = () => void act();
  $('dictation-try').onclick = () => void (trial ? stopTrial() : startTrial());
  // (0.6.455) A microphone plugged in or out while the settings are open: in the list at once, not at their next
  // opening.
  page?.navigator?.mediaDevices?.addEventListener?.('devicechange', () => {
    if ($('settings')?.open) void listMicrophones();
  });

  function change(patch) {
    if (!current) return;
    current = { ...current, ...patch };
    paint();
    onChange();
  }
  function say(text) {
    said = text || '';
    paint();
  }
  function paint() {
    const installed = Boolean(status?.installed),
      running = status?.job?.state === 'running',
      get = $('dictation-get'),
      tryIt = $('dictation-try');
    $('dictation-model').textContent = modelLine(status);
    get.textContent = running ? 'Annuler' : installed ? 'Retirer' : 'Télécharger';
    tip(get, running || installed ? '' : licenseTip(status?.model?.license));
    get.disabled = acting || !status;
    tryIt.textContent = trial ? 'Arrêter' : 'Essayer';
    tryIt.disabled = !installed && !trial;
    tip(tryIt, installed || trial ? '' : FIRST_INSTALL);
    for (const choice of $('dictation-language').children)
      choice.setAttribute('aria-checked', String(choice.dataset.value === (current?.language ?? 'fr')));
    const card = status?.card ?? { available: false, reason: '' };
    for (const choice of $('dictation-place').children) {
      choice.setAttribute('aria-checked', String(choice.dataset.value === (current?.place ?? 'auto')));
      if (choice.dataset.value !== 'gpu') continue;
      // Greyed, not hidden: why it cannot run there, under the pointer.
      const off = !card.available && current?.place !== 'gpu';
      if (off) choice.setAttribute('aria-disabled', 'true');
      else choice.removeAttribute('aria-disabled');
      choice.title = card.available ? CARD_TIP : card.reason || CARD_TIP;
    }
    if ($('dictation-where') && current) $('dictation-where').textContent = whereLine(current.place, card);
    if (current && $('dictation-words').value !== current.words) $('dictation-words').value = current.words;
    // (0.6.658) The line of Moodix AI: what the sub-page holds, in a few words.
    if ($('dictation-line-name')) {
      const select = $('dictation-mic'),
        micName = [...(select.options ?? [])].find(option => option.value === (mic || ''))?.textContent || '',
        line = dictationLine(status, current, micName);
      $('dictation-line-name').textContent = line.name;
      $('dictation-line-sub').textContent = line.said;
      const lineGet = $('dictation-get-line');
      if (lineGet) {
        lineGet.hidden = installed && !running;
        lineGet.textContent = running ? 'Annuler' : 'Télécharger';
        lineGet.disabled = get.disabled;
        tip(lineGet, running ? '' : licenseTip(status?.model?.license));
      }
      tryIt.hidden = !installed && !trial && !lineGet?.hidden;
      // The level of the microphone, only while it is tried.
      $('dictation-meter').hidden = !trial;
    }
    // What the engine of the dictation says of itself (a card refused, a generation holds it), or what failed here.
    const engine = status?.engine ?? {},
      line = said || (status?.job?.state === 'error' ? status.job.error : '') || engine.error || engine.note || '';
    $('dictation-state').textContent = line;
    $('dictation-state').hidden = !line;
  }

  /** The microphones of this browser in the list (their names once one was allowed), the one chosen kept. */
  async function listMicrophones() {
    const select = $('dictation-mic'),
      system = /Windows/i.test(page?.navigator?.userAgent || '') ? 'Micro par défaut de Windows' : 'Micro par défaut du système';
    let found = [],
      named = true;
    try {
      const inputs = (await page.navigator.mediaDevices.enumerateDevices()).filter(
        device => device.kind === 'audioinput',
      );
      found = inputs.filter(device => device.deviceId && !['default', 'communications'].includes(device.deviceId));
      // Before a microphone is allowed, some browsers list them without their identifiers.
      named = !inputs.some(device => !device.deviceId);
    } catch {
      // The browser lists none: the system's alone.
    }
    const options = [new Option(system, '')];
    found.forEach((device, index) => options.push(new Option(device.label || `Micro ${index + 1}`, device.deviceId)));
    // The one chosen before, gone (unplugged): still named, so that it stays chosen until another is. (0.6.455)
    // « débranché » only where the browser says which are there: plugged in, it was said unplugged.
    if (mic && !found.some(device => device.deviceId === mic))
      options.push(new Option(named ? 'Micro choisi (débranché)' : 'Micro choisi', mic));
    select.replaceChildren(...options);
    select.value = mic;
    paint();
  }

  async function read() {
    status = await (await api('dictation')).json();
    return status;
  }
  /** Opened: what the server keeps, the microphone this browser keeps; a download under way is followed again. */
  async function load() {
    said = '';
    try {
      await read();
    } catch (error) {
      status = null;
      said = error.message;
      paint();
      return;
    }
    saved = { language: status.settings.language, place: status.settings.place, words: status.settings.words };
    current = { ...saved };
    savedMic = mic = readMic();
    paint();
    void listMicrophones();
    if (status.job?.state === 'running') void follow();
  }
  /** « Télécharger », « Annuler », « Retirer »: at once, not at « Enregistrer ». */
  async function act() {
    if (!status || acting) return;
    const running = status.job?.state === 'running';
    acting = true;
    if (status.installed && !running && !(await demander('Retirer la dictée de cet ordinateur ?', { mots: REMOVE_WORDS(sizeText(status.model?.bytes), status.engine?.own !== false), oui: 'Retirer' })))
      return void (acting = false);
    said = '';
    paint();
    try {
      const route = running ? 'dictation/cancel' : status.installed ? 'dictation/remove' : 'dictation/download';
      if (route === 'dictation/remove') stopTrial();
      status = await (await api(route, {})).json();
    } catch (error) {
      said = error.message;
    } finally {
      acting = false;
    }
    paint();
    void dictation?.refresh();
    if (status?.job?.state === 'running') void follow();
  }
  /** The download as it goes, while the settings are open: its line says how far it is. */
  async function follow() {
    if (following) return;
    following = true;
    try {
      while ($('settings')?.open !== false) {
        await new Promise(resolve => setTimeout(resolve, 700));
        await read();
        paint();
        if (status.job?.state !== 'running') break;
      }
    } catch (error) {
      say(error.message);
    } finally {
      following = false;
    }
    void dictation?.refresh();
  }

  /**
   * « Essayer »: the level of the microphone chosen, in the ten segments, as the dictation hears it (its worklet: an
   * AnalyserNode would be read back, and Brave, in its strict protection, gives noise back from one); nothing is
   * heard back, nothing is kept.
   */
  async function startTrial() {
    stopTrial();
    const mine = (trial = { stream: null, context: null, sound: null });
    paint();
    try {
      const stream = await page.navigator.mediaDevices.getUserMedia({
        audio: { ...(mic ? { deviceId: { exact: mic } } : {}), echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (trial !== mine) return stream.getTracks().forEach(track => track.stop());
      mine.stream = stream;
      const context = (mine.context = new (page.AudioContext || page.webkitAudioContext)());
      await context.audioWorklet.addModule(WORKLET);
      if (trial !== mine) return;
      const sound = (mine.sound = new page.AudioWorkletNode(context, 'moodix-dictation', {
          numberOfOutputs: 1,
          outputChannelCount: [1],
          processorOptions: { levels: true },
        })),
        quiet = context.createGain(),
        segments = [...$('dictation-meter').children];
      // Pulled to the speakers to be heard by the browser, at no volume: nothing comes out of them.
      quiet.gain.value = 0;
      context.createMediaStreamSource(stream).connect(sound).connect(quiet).connect(context.destination);
      sound.port.onmessage = ({ data }) => {
        if (trial !== mine || !Number.isFinite(data?.level)) return;
        // (0.6.455) Its section out of sight (another tab of the settings, of the browser): the microphone is let
        // go. It stayed open, without end, until the settings closed.
        if (page?.document?.visibilityState === 'hidden' || !section.getClientRects?.().length) return stopTrial();
        const lit = meterSegments(data.level);
        segments.forEach((segment, index) => segment.classList.toggle('is-on', index < lit));
      };
      if (context.state === 'suspended')
        await Promise.race([context.resume(), new Promise(resolve => page.setTimeout(resolve, 1500))]);
      if (trial !== mine) return;
      if (context.state !== 'running') throw new Error('le navigateur n’a pas laissé la page écouter');
      // Allowed now: the microphones have their names.
      void listMicrophones();
    } catch (error) {
      if (trial !== mine) return;
      stopTrial();
      say(
        error?.name === 'NotAllowedError' || error?.name === 'SecurityError'
          ? 'Le micro est bloqué pour cette page. Autorisez-le dans le navigateur (le cadenas à gauche de l’adresse), puis réessayez.'
          : error?.name === 'NotFoundError' || error?.name === 'OverconstrainedError'
            ? 'Ce micro n’est pas branché.'
            : error?.name === 'NotReadableError'
              ? 'Le micro est pris par un autre programme. Fermez-le, puis réessayez.'
              : `Le micro n’a pas pu s’ouvrir (${error?.message || error}).`,
      );
    }
  }
  function stopTrial() {
    const mine = trial;
    if (!mine) return;
    trial = null;
    if (mine.sound) mine.sound.port.onmessage = null;
    for (const track of mine.stream?.getTracks?.() ?? []) track.stop();
    if (mine.context && mine.context.state !== 'closed') void mine.context.close().catch(() => {});
    for (const segment of $('dictation-meter').children) segment.classList.remove('is-on');
    paint();
  }

  return {
    load,
    /** What it holds in hand (the tests read it); null before it is read. */
    draft: () => (current ? { ...current, mic } : null),
    /**
     * (Cartes graphiques) Where the dictation runs, as its page sets it, and whether a card can take it (a llama.cpp
     * made for one): null before it is read. Read by Application › Cartes graphiques, which changes nothing of it.
     */
    // `now`: the card it is on (true: the only one), read by the block of the cards when its place is « Automatique ».
    where: () =>
      current && status
        ? { place: current.place, card: status.card ?? null, now: status.engine?.place === 'gpu' && (status.engine.card || true) }
        : null,
    dirty: () => Boolean(current && saved && (!same(current, saved) || mic !== savedMic)),
    async save() {
      if (!current || !saved) return;
      if (mic !== savedMic) {
        keepMic(mic);
        savedMic = mic;
      }
      if (same(current, saved)) return;
      const sent = { ...current };
      status = await (await api('dictation/settings', sent)).json();
      saved = { language: status.settings.language, place: status.settings.place, words: status.settings.words };
      // What changed while it was being kept (another choice, a word more) stays in hand, and is kept after it.
      if (same(current, sent)) current = { ...saved };
      paint();
      void dictation?.refresh();
    },
    /** What is kept, shown again (a save refused). */
    revert() {
      if (saved) current = { ...saved };
      mic = savedMic;
      $('dictation-mic').value = mic;
      paint();
    },
    /** The settings closed: the trial of the microphone stops. */
    close() {
      stopTrial();
    },
  };
}
