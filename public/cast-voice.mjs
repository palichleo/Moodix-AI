/**
 * (0.6.723) La ligne « Voix » de la fiche d'un personnage (public/distribution.mjs) : un enregistrement gardé ou une
 * voix intégrée au modèle de voix (axolithe-engines/voix.rs), « Écouter » une phrase d'essai dite avec elle, et « Dire » une
 * réplique avec sa voix, gardée comme prise de son du projet, à glisser dans la case « Réplique » de LTX 2.5.
 *
 * - Un enregistrement n'est copié qu'avec « C'est ma voix, ou j'ai l'accord de la personne » coché : la case est là
 *   quand on en choisit un, le serveur garde l'accord avec lui (data/voices) et refuse sans lui.
 * - Ce qui manque (le modèle pas téléchargé, aucune version de llama.cpp) grise la ligne, la raison dans sa bulle ; une
 *   création en cours est dite par le serveur au clic.
 * - La réplique « Dire » est dite par le personnage : le serveur prend la voix gardée dans sa fiche (`member`).
 */
let known = null;
let reading = null;

/** L'état de la voix (GET /api/voice), lu puis gardé une fois qu'elle est prête ; `fresh` le relit. */
export function voiceState(api, fresh = false) {
  if (fresh) known = null;
  if (known?.installed) return Promise.resolve(known);
  reading ??= (async () => {
    try {
      known = await (await api('voice')).json();
    } catch (error) {
      known = { installed: false, reason: 'La voix ne répond pas : ' + error.message, voices: [], samples: [] };
    } finally {
      reading = null;
    }
    return known;
  })();
  return reading;
}

/** La valeur de la liste pour une voix gardée dans la fiche, et l'inverse. */
export const voiceValue = voice =>
  voice?.sample ? 'sample:' + voice.sample : voice?.builtin ? 'builtin:' + voice.builtin : '';
export function voiceOfValue(value, samples = []) {
  const [kind, id] = String(value).split(/:(.*)/s);
  if (kind === 'builtin' && id) return { builtin: id };
  if (kind === 'sample' && id) return { sample: id, name: samples.find(item => item.id === id)?.name ?? '' };
  return null;
}

/** Fait entendre un son (un WAV reçu) ; son adresse est rendue à la fin. */
export function playBlob(blob) {
  const address = URL.createObjectURL(blob),
    sound = new Audio(address);
  sound.onended = sound.onerror = () => URL.revokeObjectURL(address);
  return sound.play();
}

/**
 * Une phrase d'essai, dite avec la voix choisie : son nom. (0.6.766) Dans la langue de la voix intégrée, qu'elle parle
 * maintenant (axolithe-server/routes/moteurs.rs) : une phrase française dite « en anglais » par Imogen sonnait faux.
 */
const TRIALS = {
  fr: name => `Bonjour, je m’appelle ${name}.`,
  en: name => `Hello, my name is ${name}.`,
  de: name => `Hallo, ich heiße ${name}.`,
  es: name => `Hola, me llamo ${name}.`,
  it: name => `Ciao, mi chiamo ${name}.`,
  pt: name => `Olá, o meu nome é ${name}.`,
  hi: name => `नमस्ते, मेरा नाम ${name} है।`,
  te: name => `నమస్తే, నా పేరు ${name}.`,
  zh: name => `你好，我叫${name}。`,
  ko: name => `안녕하세요, 저는 ${name}입니다.`,
};
export const trialLine = (name, language = 'fr') =>
  (TRIALS[language] ?? TRIALS.fr)(String(name ?? '').trim() || 'Personne');

/**
 * La ligne « Voix » de `member` : `choose(voice)` garde la voix choisie dans sa fiche ; `conversation()` donne la
 * conversation où la réplique dite est gardée ; `project()`, son projet ; `play(blob)`, ce qui fait entendre un son ;
 * (0.6.766) `taken(record)`, la réplique gardée : les Prises la montrent sans attendre un rechargement de la page.
 * (0.6.916, « voir une prise », étape 6) Comme la maquette la dessine : « SA VOIX », la voix · Écouter · le petit bouton
 * de son téléchargement (tant que ses fichiers manquent : quoi et combien dans sa bulle), puis la réplique · Dire.
 * `icon(name)` : un pictogramme de la page.
 */
export function voiceLine({
  api,
  node,
  icon = () => node('span'),
  notice = () => {},
  member,
  choose,
  conversation,
  project,
  play = playBlob,
  taken = async () => {},
}) {
  const box = node('div', 'cast-sheet-block cast-voice'),
    heading = node('div', 'cast-sheet-title'),
    row = node('div', 'cast-voice-row'),
    pick = node('select', 'cast-field-input cast-voice-pick'),
    listen = node('button', 'cast-voice-button', 'Écouter'),
    consent = node('label', 'cast-voice-consent'),
    agreed = node('input'),
    record = node('button', 'cast-voice-button', 'Choisir…'),
    adding = node('div', 'cast-voice-adding'),
    file = node('input'),
    say = node('div', 'cast-voice-row'),
    line = node('input', 'cast-field-input cast-voice-line'),
    tell = node('button', 'cast-voice-button', 'Dire');
  heading.append(node('span', '', 'Sa voix'), node('span', 'cast-sheet-rule'));
  box.append(heading);
  // (Its sign before its word: prises/fiche.css puts it there.)
  listen.append(icon('volume'));
  pick.setAttribute('aria-label', 'Voix de ' + member.name);
  for (const control of [listen, record, tell]) control.type = 'button';
  agreed.type = 'checkbox';
  file.type = 'file';
  file.accept = 'audio/wav,audio/x-wav,audio/mpeg,.wav,.mp3';
  file.hidden = true;
  consent.append(agreed, node('span', '', ''));
  // Asked only when a recording is chosen: the box of the consent, then the file.
  adding.append(consent, record);
  adding.hidden = true;
  // (0.6.766) Un mot qui va à un personnage féminin comme masculin.
  line.placeholder = 'Une réplique à dire';
  line.maxLength = 600;
  row.append(pick, listen);
  say.append(line, tell);
  box.append(row, adding, file, say);
  let state = null,
    busy = false;
  const current = () => voiceOfValue(pick.value, state?.samples);
  /** Tout ce qui ne se fait pas maintenant : grisé, la raison dans sa bulle. */
  function settle() {
    const off = !state ? 'Lecture de la voix…' : state.installed ? '' : state.reason,
      none = !current() && !off ? 'Choisissez d’abord une voix.' : '';
    pick.disabled = Boolean(off) || busy;
    pick.title = off;
    for (const control of [listen, tell]) {
      control.disabled = Boolean(off || none) || busy;
      control.title = off || none;
    }
    record.disabled = !agreed.checked || busy;
    record.title = agreed.checked ? 'Un WAV ou un MP3 de 5 à 60 secondes' : 'Cochez d’abord la case.';
  }
  function fill() {
    const chosen = voiceValue(member.voice),
      option = (value, text) => Object.assign(node('option', '', text), { value });
    pick.replaceChildren(option('', 'Aucune'));
    const samples = state?.samples ?? [],
      voices = state?.voices ?? [];
    if (samples.length) {
      const group = Object.assign(node('optgroup'), { label: 'Enregistrements' });
      for (const sample of samples)
        group.append(option('sample:' + sample.id, `${sample.name} · ${String(sample.seconds).replace('.', ',')} s`));
      pick.append(group);
    }
    if (voices.length) {
      const group = Object.assign(node('optgroup'), { label: 'Voix intégrées' });
      for (const voice of voices) group.append(option('builtin:' + voice.id, voice.said));
      pick.append(group);
    }
    pick.append(option('add', 'Un enregistrement…'));
    // A voice kept that is no more (a recording taken away): said, not chosen.
    if (chosen && ![...pick.querySelectorAll?.('option') ?? []].some(item => item.value === chosen))
      pick.append(option(chosen, 'Voix introuvable'));
    pick.value = chosen;
    consent.lastChild.textContent = state?.consent ?? 'C’est ma voix, ou j’ai l’accord de la personne';
    settle();
  }
  pick.onchange = () => {
    if (pick.value === 'add') {
      adding.hidden = false;
      settle();
      return;
    }
    adding.hidden = true;
    choose(current());
    settle();
  };
  agreed.onchange = settle;
  record.onclick = () => file.click();
  file.onchange = async () => {
    const [chosen] = file.files ?? [];
    file.value = '';
    if (!chosen || !agreed.checked) return;
    busy = true;
    settle();
    try {
      const query = new URLSearchParams({ name: member.name, consent: '1' });
      const sample = await (await api('voice/samples?' + query, chosen, { raw: true })).json();
      state = await voiceState(api, true);
      member = { ...member, voice: { sample: sample.id, name: sample.name } };
      choose(member.voice);
      adding.hidden = true;
      agreed.checked = false;
      fill();
    } catch (error) {
      notice('Enregistrement refusé : ' + error.message);
    } finally {
      busy = false;
      settle();
    }
  };
  /** Le son d'une réplique, sans prise : pour l'entendre. */
  async function hear(text) {
    const answer = await api('voice/speak', { text, voice: current(), keep: false });
    await play(await answer.blob());
  }
  listen.onclick = async () => {
    busy = true;
    settle();
    try {
      const builtin = current()?.builtin,
        language = state?.voices?.find(voice => voice.id === builtin)?.language;
      await hear(line.value.trim() || trialLine(member.name, language));
    } catch (error) {
      notice('Voix : ' + error.message);
    } finally {
      busy = false;
      settle();
    }
  };
  tell.onclick = async () => {
    const text = line.value.trim();
    if (!text) return notice('Écrivez la réplique à dire.');
    busy = true;
    settle();
    try {
      const conversationId = await conversation();
      const { record } = await (
        await api('voice/speak', { member: member.id, project: project(), text, conversationId })
      ).json();
      // (0.6.766) Dans les Prises avant que le message le dise (elle n'y était qu'après un rechargement, le 05/12).
      await Promise.resolve(taken(record)).catch(() => {});
      notice(`Réplique de ${member.name} gardée dans les Prises : glissez-la dans la case « Réplique ».`);
    } catch (error) {
      notice('Voix : ' + error.message);
    } finally {
      busy = false;
      settle();
    }
  };
  // Its model not here: its small button beside « Écouter » (0.6.916: no more « Télécharger · 2,0 Go » in words), the
  // download followed until it is there (runner/downloads.json).
  const download = node('button', 'cast-voice-download');
  download.type = 'button';
  download.append(icon('download'));
  function offer() {
    const left = state?.model?.left ?? 0;
    if (state?.installed || !left || state?.job?.state === 'running') return download.remove?.();
    const size = `${(left / 1e9).toFixed(1).replace('.', ',')} Go`;
    download.title = `Télécharger les voix · ${size}\n${state.model.name}, de ${state.model.author} · ${state.model.license?.name ?? ''}`;
    download.setAttribute('aria-label', `Télécharger les voix (${size})`);
    row.append(download);
  }
  /** Le téléchargement, demandé d'ici ou déjà en cours, jusqu'à sa fin. */
  async function follow() {
    for (let tries = 0; tries < 1200; tries++) {
      await new Promise(resolve => setTimeout(resolve, 3000));
      state = await voiceState(api, true);
      if (state.installed || state.job?.state !== 'running') break;
    }
    fill();
    offer();
  }
  download.onclick = async () => {
    download.disabled = true;
    try {
      await api('voice/download', {});
      notice(`Téléchargement de ${state.model.name}…`);
      await follow();
      if (state.job?.state === 'error') notice('Téléchargement arrêté : ' + state.job.error);
    } catch (error) {
      notice('Téléchargement refusé : ' + error.message);
    } finally {
      download.disabled = false;
    }
  };
  settle();
  void voiceState(api).then(read => {
    state = read;
    fill();
    offer();
    if (!state.installed && state.job?.state === 'running') void follow();
  });
  return box;
}
