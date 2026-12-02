/**
 * Before the first message: with no model of chat, the message box gives way to a card of the same glass.
 * (0.6.562, his word of 1/12: « au premier lancement, il choisit uniquement son modèle (cloud ou interne) », « on lui
 * propose uniquement de choisir son modèle. C'est tout. ») One choice, and nothing else:
 * - « Sur cet ordinateur »: a GGUF file of this computer, registered and chosen. The engine it needs (llama.cpp, the
 *   official build for this computer) is then installed by itself, never asked nor offered: the card shows the log of
 *   that installation, a line a step, and its bar.
 * - « En ligne »: Paramètres › Moodix AI, where a service and its account are chosen (`openOnline`); a remote model
 *   needs no engine, and the card goes once one is chosen.
 * The engine could not be installed (no network, no build for this computer): said in the log, with « Réessayer » and,
 * then only, « Choisir un llama-server… ».
 * (0.6.570, his word of 2/12: « lors de l'installation, je veux qu'on propose à l'utilisateur de mettre un raccourci
 * sur le bureau ») Under the two choices, « Raccourci sur le Bureau », its switch on: made once the model is chosen,
 * where the program of Moodix is (Windows, Moodix.exe in its folder) and no shortcut is there yet; not shown else.
 * `config()` is the configuration as the page has it; `onConfig(config, models)` takes the new one.
 */
const WORKING = ['checking', 'downloading', 'unpacking', 'trying', 'switching'];
// What the server says while Windows holds a file it just wrote (lib/llama-builds.mjs).
const WAITING = /en attente que Windows libère/;
const megabytes = bytes => Math.max(1, Math.round((bytes || 0) / 1048576)).toLocaleString('fr-FR') + ' Mo';
// The steps of the installation as the log says them, in their order (the states of GET /api/llama).
const STEPS = [
  ['checking', 'Recherche du moteur'],
  ['downloading', 'Téléchargement'],
  ['unpacking', 'Décompression'],
  ['trying', 'Essai'],
  ['switching', 'Mise en service'],
];
export const NO_BUILD = 'Aucun moteur trouvé pour cet ordinateur.';

export const SHORTCUT = 'Raccourci sur le Bureau';
export function setupFirstLaunch({
  api,
  node,
  icon,
  host,
  config,
  onConfig,
  onDone = () => {},
  openOnline = () => {},
  notice = () => {},
}) {
  let shown = false,
    // The shortcut on the Desktop: whether it is offered here (read once per showing), and wanted (its switch).
    shortcut = { offered: false, wanted: true },
    // The official build, read once per showing: « b12359 · CUDA 13.5 · 578 Mo ».
    offer = null,
    asked = null,
    // The engine being installed: { state, percent, note } (percent only while it downloads).
    installing = null,
    picking = '',
    errors = { engine: '', llm: '' },
    following = false;

  const done = () => ({ engine: Boolean(config().enginePath), llm: Boolean(config().modelPath) });
  const modelName = () =>
    String(config().modelPath || '')
      .split(/[\\/]/)
      .pop()
      .replace(/\.gguf$/i, '');

  function button(className, text, onclick, disabled = false) {
    const element = node('button', className, text);
    element.type = 'button';
    element.disabled = disabled;
    element.onclick = onclick;
    return element;
  }
  /** One of the two choices: its icon, its name, what it is in two or three words. */
  function choice(className, glyph, title, text, onclick, disabled) {
    const element = button('setup-choice ' + className, '', onclick, disabled),
      words = node('span', 'setup-choice-words');
    words.append(node('span', 'setup-choice-title', title), node('span', 'setup-choice-text', text));
    element.append(icon(glyph), words);
    return element;
  }
  /** A line of the log: done (a tick), under way (in the accent), or failed (in the amber). */
  function line(text, state = 'done', value = '') {
    const row = node('p', 'setup-log-line is-' + state),
      mark = node('span', 'setup-log-mark');
    mark.setAttribute('aria-hidden', 'true');
    if (state === 'done') mark.append(icon('check'));
    row.append(mark, node('span', 'setup-log-text', text));
    if (value) row.append(node('span', 'setup-log-value', value));
    return row;
  }
  /** The log of the installation, and its bar: the model chosen, the build found, then each step as it comes. */
  function log() {
    const box = node('div', 'setup-log'),
      best = offer?.candidates?.[0],
      at = STEPS.findIndex(([state]) => state === installing?.state);
    box.setAttribute('role', 'log');
    box.setAttribute('aria-live', 'polite');
    box.append(line(modelName()));
    STEPS.forEach(([state, text], index) => {
      if (at < 0 || index > at) return;
      const percent = state === 'downloading' && index === at && Number.isFinite(installing.percent);
      box.append(line(text, index < at ? 'done' : 'current', percent ? installing.percent + ' %' : ''));
      // What the search found, once it is over: « llama.cpp b12774 · CUDA 13.5 · 623 Mo ».
      if (index === 0 && at > 0 && best)
        box.append(line('llama.cpp ' + offer.tag, 'done', `${best.label} · ${megabytes(best.size)}`));
    });
    if (installing?.note) box.append(node('p', 'setup-log-note', installing.note));
    if (errors.engine) {
      const failed = line(errors.engine, 'error');
      failed.setAttribute('role', 'alert');
      box.append(failed);
    }
    if (installing) {
      const bar = node('span', 'setup-progress-line'),
        fill = node('span', 'setup-progress-fill'),
        known = installing.state === 'downloading' && Number.isFinite(installing.percent);
      fill.style.width = (known ? installing.percent : 100) + '%';
      if (!known) bar.classList.add('is-indeterminate');
      bar.append(fill);
      box.append(bar);
    }
    return box;
  }
  function render() {
    if (!shown) return;
    const state = done(),
      head = node('div', 'setup-head');
    head.append(node('span', 'setup-kicker', 'Votre modèle'));
    // Its file chosen: the engine comes by itself, and the card is its log.
    if (state.llm && !state.engine) {
      const actions = node('div', 'setup-actions');
      if (errors.engine && !installing)
        actions.append(
          button('secondary setup-retry', 'Réessayer', () => void install(), Boolean(picking)),
          button('text-button setup-own', 'Choisir un llama-server…', () => void chooseEngine(), Boolean(picking)),
        );
      host.replaceChildren(head, log(), actions);
      return;
    }
    const choices = node('div', 'setup-choices'),
      busy = Boolean(picking);
    choices.append(
      choice('setup-local', 'chip', 'Sur cet ordinateur', 'Un fichier GGUF', () => void chooseModel(), busy),
      choice('setup-online', 'globe', 'En ligne', 'ChatGPT, Claude, OpenRouter', () => openOnline(), busy),
    );
    const parts = [head, choices];
    if (shortcut.offered) {
      const row = node('div', 'setup-shortcut'),
        toggle = button('setup-switch', '', () => {
          shortcut.wanted = !shortcut.wanted;
          render();
        }),
        knob = node('span', 'setup-switch-knob');
      toggle.setAttribute('role', 'switch');
      toggle.setAttribute('aria-checked', String(shortcut.wanted));
      toggle.setAttribute('aria-label', SHORTCUT);
      knob.setAttribute('aria-hidden', 'true');
      toggle.append(knob);
      row.append(node('span', 'setup-shortcut-name', SHORTCUT), toggle);
      parts.push(row);
    }
    if (errors.llm) {
      const alert = node('p', 'setup-error', errors.llm);
      alert.setAttribute('role', 'alert');
      parts.push(alert);
    }
    host.replaceChildren(...parts);
  }
  /** Whether a shortcut on the Desktop can be offered here: read once per showing. */
  async function readShortcut() {
    try {
      const state = await (await api('shortcut')).json();
      shortcut.offered = state.available === true && state.exists !== true;
    } catch {
      shortcut.offered = false;
    }
    render();
  }
  /** Its model chosen: the shortcut, when it was offered and kept on. Said when it could not be made. */
  async function makeShortcut() {
    if (!shortcut.offered || !shortcut.wanted) return;
    shortcut.offered = false;
    try {
      await (await api('shortcut', {})).json();
    } catch (error) {
      notice(error.message);
    }
  }
  /** The official build for this computer, read once; an installation already under way is followed. */
  function readOffer() {
    asked ??= (async () => {
      try {
        const job = await (await api('llama')).json();
        if (WORKING.includes(job.state)) void follow();
        offer = await (await api('llama/check', {})).json();
      } catch {
        // No official build to offer (offline): said when the engine is wanted.
      }
      render();
    })();
    return asked;
  }
  /** The engine, by itself: once a file is chosen and none is there. */
  async function install() {
    if (installing || following) return;
    errors.engine = '';
    installing = { state: 'checking', percent: null };
    render();
    await readOffer();
    if (following) return;
    if (!offer?.candidates?.[0]) {
      installing = null;
      errors.engine = NO_BUILD;
      return render();
    }
    try {
      await api('llama/install', {});
    } catch (error) {
      installing = null;
      errors.engine = error.message;
      return render();
    }
    await follow();
  }
  /** The installation as it goes (GET /api/llama), until the engine is in the configuration. */
  async function follow() {
    if (following) return;
    following = true;
    try {
      for (;;) {
        const job = await (await api('llama')).json();
        if (job.state === 'done') {
          installing = null;
          onConfig({ ...config(), enginePath: job.result.enginePath });
          return;
        }
        if (job.state === 'error') {
          installing = null;
          errors.engine = job.error;
          return;
        }
        installing = {
          state: STEPS.some(([state]) => state === job.state) ? job.state : 'checking',
          percent: job.state === 'downloading' && job.total ? Math.floor((job.received / job.total) * 100) : null,
          // Said while Windows holds a file it just wrote (0.6.90: « 100 % » for a minute, without a word).
          note: WAITING.test(job.step ?? '') ? job.step : '',
        };
        render();
        await new Promise(resolve => setTimeout(resolve, 800));
      }
    } catch (error) {
      installing = null;
      errors.engine = error.message;
    } finally {
      following = false;
      render();
    }
  }
  async function choose(kind) {
    const result = await (await api('files/choose', { kind, initialPath: '' })).json();
    return result.path || '';
  }
  async function chooseEngine() {
    picking = 'engine';
    render();
    try {
      const path = await choose('engine');
      if (path) {
        errors.engine = '';
        onConfig((await (await api('config', { ...config(), enginePath: path })).json()).config);
      }
    } catch (error) {
      errors.engine = error.message;
    } finally {
      picking = '';
      render();
    }
  }
  async function chooseModel() {
    errors.llm = '';
    picking = 'model';
    render();
    try {
      const path = await choose('model');
      if (path) {
        const name = path.split(/[\\/]/).pop().replace(/\.gguf$/i, '');
        const added = await (await api('models/add', { name, modelPath: path, projectorPath: '' })).json();
        const selected = await (await api('models/select', { id: added.profile.id })).json();
        onConfig(selected.config, added.models);
      }
    } catch (error) {
      errors.llm = error.message;
    } finally {
      picking = '';
      render();
    }
    // Its engine, without a word asked: the log takes the place of the two choices.
    const state = done();
    if (shown && state.llm && !state.engine) await install();
  }
  return {
    /** Shown while a model of chat is left to choose or its engine to come (`needed`); then the model loads. */
    sync(needed) {
      if (needed) {
        const first = !shown;
        shown = true;
        host.hidden = false;
        render();
        if (first) {
          void readShortcut();
          void readOffer();
          // A file chosen at an earlier launch, its engine never come (the page closed meanwhile): it comes now.
          const state = done();
          if (state.llm && !state.engine) void install();
        }
        return;
      }
      if (!shown) return;
      shown = false;
      host.hidden = true;
      host.replaceChildren();
      void makeShortcut();
      onDone();
    },
  };
}
