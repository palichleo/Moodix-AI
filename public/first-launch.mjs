/**
 * (0.6.591) The first launch, a page of its own (claude_design/premier-lancement/NOTE.md, maquettes « Premier
 * lancement »; decisions of 2/12). In place of the card of 0.6.562 over the message box: the whole window, without
 * the places (Chat, Studio, Bobine, Archives), the capsule of the model or the settings, until « Commencer ».
 * Its steps, said at the top of each screen: Modèle → Dossier → Installation → Salle → Prêt.
 * 1. « Choisissez votre modèle »: « Sur cet ordinateur » (a GGUF file, its projector of vision if wanted) or « En
 *    ligne » (ChatGPT, Claude, OpenRouter, « Autre service (adresse) »), with the flows of Paramètres › Moodix AI
 *    (remote-llm-ui.mjs) shown here. Where the model runs (GPU, CPU) is not asked: its default, changed in the
 *    settings.
 * 2. « Où ranger les modèles ? »: the folder of the models, the free room of its disk, « Localiser ».
 * 3. « Installation »: a line each (the engine of the chat for a model of this computer, the dictation, Python and its
 *    libraries where they can be prepared) and a bar for the whole. « Continuer » stays active: the installation goes
 *    on, and « Installation n % » stays at the top right of the next screens.
 * 4. « Choisissez votre salle »: the settings of Paramètres › Interface (interface-settings.mjs), the page itself and
 *    a small « Aperçu » following them.
 * 5. « Tout est prêt »: what was chosen, « Créer un raccourci sur le Bureau » (checked), « Commencer », greyed with its
 *    reason until the installation is over.
 * The page is kept open from one launch to the next (the preference `setup`, « open »), until « Commencer » (« done »).
 */
import { roomSettings } from './room.mjs';
import { LIGHTING_NAMES, ROOM_NAMES, setupInterfaceSettings } from './interface-settings.mjs';
import { OPENROUTER_NOTICE } from './remote-llm-ui.mjs';
import { sizeText } from './missing-file.mjs';

export const STEPS = ['Modèle', 'Dossier', 'Installation', 'Salle', 'Prêt'];
// The screen of each step (its number, from 1).
const STEP_OF = { model: 1, local: 1, online: 1, account: 1, folder: 2, install: 3, room: 4, ready: 5 };
export const NO_BUILD = 'Aucun moteur trouvé pour cet ordinateur.';
export const SHORTCUT = 'Créer un raccourci sur le Bureau';
export const NO_FILE = 'Choisissez d’abord un fichier GGUF';
export const PROVIDERS = Object.freeze([
  { id: 'chatgpt', name: 'ChatGPT', text: 'Votre abonnement' },
  { id: 'claude', name: 'Claude', text: 'Une clé de la Console' },
  { id: 'openrouter', name: 'OpenRouter', text: 'Votre compte' },
]);
// The states of GET /api/llama while its engine is installed, and what its line says meanwhile.
const ENGINE_STEPS = {
  checking: 'Recherche',
  downloading: 'Téléchargement',
  unpacking: 'Décompression',
  trying: 'Essai',
  switching: 'Mise en service',
};
// What the server says while Windows holds a file it just wrote (lib/llama-builds.mjs).
const WAITING = /en attente que Windows libère/;
// About what each part downloads before it says it (the measures of NOTE.md), to weigh the bar of the whole.
const WEIGHTS = { engine: 578 * 1024 ** 2, dictation: 2.8 * 1024 ** 3, python: 2.1 * 1024 ** 3 };
const NAMES = { engine: 'moteur du chat', dictation: 'dictée', python: 'Python' };
const POLL_MS = 1000;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const baseName = path =>
  String(path || '')
    .split(/[\\/]/)
    .pop()
    .replace(/\.gguf$/i, '');
/** The room of a disk: « 412 Go », « 1,8 To ». */
export function spaceText(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 ** 4) return (value / 1024 ** 4).toFixed(1).replace('.', ',') + ' To';
  if (value >= 100 * 1024 ** 3) return Math.round(value / 1024 ** 3).toLocaleString('fr-FR') + ' Go';
  return sizeText(value);
}

export function setupFirstLaunch({
  api,
  node,
  icon,
  host,
  config,
  status = () => ({}),
  onConfig = () => {},
  onStatus = () => {},
  // The room and the watermark kept, as the page has them; then, once chosen here, the preferences kept.
  room = () => ({}),
  onRoom = () => {},
  onDone = () => {},
  root = globalThis.document?.documentElement,
  wait = pause,
}) {
  let shown = false,
    step = 'model',
    // The way chosen at the first step: « local » or « online »; the service, on line.
    way = '',
    provider = '',
    // The file of the model and its projector (« Sur cet ordinateur »), chosen and not yet saved: { path, size }.
    files = { model: null, projector: null },
    remote = { connections: [], active: null, presets: {}, chatgpt: {}, openrouter: {}, claude: {} },
    setup = { python: { available: false, state: 'idle', bytes: 0 }, folder: { path: '' } },
    offer = null,
    shortcut = { available: false, exists: false, wanted: true },
    busy = '',
    manualChoice = null,
    error = '',
    polling = false,
    installing = null,
    started = false,
    roomUI = null,
    roomParts = null,
    // What changes as the installation goes, on the screens other than « Installation » (updated in place).
    live = {};
  // The parts of the installation: waiting, running (received / total when it is known), done, or failed.
  const work = {
    engine: { state: 'waiting', received: 0, total: 0, error: '', note: '' },
    dictation: { state: 'waiting', received: 0, total: 0, error: '', bytes: 0 },
    python: { state: 'waiting', error: '', note: '' },
  };
  // The fields of « Autre service » and of the key of Claude, made once: what is typed stays from one drawing to the
  // next.
  const fields = {};

  const get = async route => (await api(route)).json();
  const post = async (route, body = {}) => (await api(route, body)).json();
  const parts = () =>
    [way === 'local' ? 'engine' : '', 'dictation', setup.python.available ? 'python' : ''].filter(Boolean);
  const finished = () => parts().every(id => work[id].state === 'done');
  const failed = () => parts().some(id => work[id].state === 'error');
  /** The share of the whole that is installed, from 0 to 100: each part weighed by what it downloads. */
  function percent() {
    let all = 0,
      had = 0;
    for (const id of parts()) {
      const part = work[id],
        weight =
          id === 'engine'
            ? part.total || WEIGHTS.engine
            : id === 'dictation'
              ? part.bytes || WEIGHTS.dictation
              : setup.python.bytes || WEIGHTS.python;
      all += weight;
      if (part.state === 'done') had += weight;
      else if (part.state === 'running' && part.total > 0) had += weight * Math.min(1, part.received / part.total);
      else if (part.state === 'running' && id === 'engine' && ['unpacking', 'trying', 'switching'].includes(part.note))
        had += weight;
    }
    return all ? Math.floor((had / all) * 100) : 100;
  }

  // ------------------------------------------------------------------------------------------- drawing

  function button(className, text, onclick, { off = '', disabled = false } = {}) {
    const element = node('button', className, text);
    element.type = 'button';
    element.disabled = disabled;
    // Greyed with its reason under the pointer: still reached by the pointer, its bubble says why (help-tips.mjs).
    if (off) {
      element.setAttribute('aria-disabled', 'true');
      element.dataset.tip = off;
    }
    element.onclick = () => {
      if (!off && !disabled) onclick();
    };
    return element;
  }
  const mark = name => {
    const element = node('span', 'fl-mark');
    element.setAttribute('aria-hidden', 'true');
    element.append(icon(name));
    return element;
  };
  /** The steps at the top: the done ones ticked, the current one lit. */
  function steps() {
    const list = node('ol', 'fl-steps'),
      at = STEP_OF[step];
    list.setAttribute('aria-label', 'Étapes');
    STEPS.forEach((name, index) => {
      if (index) {
        const rule = node('li', 'fl-step-rule');
        rule.setAttribute('aria-hidden', 'true');
        list.append(rule);
      }
      const number = index + 1,
        item = node('li', 'fl-step' + (number < at ? ' is-done' : number === at ? ' is-current' : ''));
      if (number === at) item.setAttribute('aria-current', 'step');
      item.append(number < at ? mark('check') : node('span', 'fl-step-number', String(number)), name);
      list.append(item);
    });
    return list;
  }
  /** « Installation n % », at the top right of the screens after it, while it goes on; a click goes back to it. */
  function pill() {
    const slot = node('div', 'fl-pill-slot');
    live.pill = slot;
    paintPill();
    return slot;
  }
  function paintPill() {
    const slot = live.pill;
    if (!slot) return;
    if (!started || STEP_OF[step] <= 3 || finished()) return slot.replaceChildren();
    const stopped = failed() && !installing,
      element = button('fl-pill' + (stopped ? ' is-error' : ''), '', () => go('install'));
    element.append(node('span', 'fl-pill-name', stopped ? 'Installation arrêtée' : 'Installation'));
    if (!stopped) {
      const bar = node('span', 'fl-pill-bar'),
        fill = node('span', 'fl-pill-fill');
      fill.style.width = percent() + '%';
      bar.append(fill);
      element.append(bar, node('span', 'fl-pill-value', percent() + ' %'));
    }
    element.dataset.tip = 'Voir l’installation';
    slot.replaceChildren(element);
  }
  /** A line of a panel: its mark, its name and what it is in mono, then what can be done or its state. */
  function row(glyph, name, detail, end = null, className = '') {
    const line = node('div', 'fl-row' + (className ? ' ' + className : '')),
      words = node('span', 'fl-row-words');
    words.append(node('span', 'fl-row-name', name), node('span', 'fl-row-detail', detail));
    line.append(mark(glyph), words);
    if (end) line.append(end);
    return line;
  }
  /** The foot of a screen: « Retour » at the left, its buttons at the right. */
  function foot(back, ...actions) {
    const bar = node('div', 'fl-foot'),
      right = node('div', 'fl-foot-actions');
    if (back) bar.append(button('fl-back', 'Retour', back, { disabled: Boolean(busy) }));
    else bar.append(node('span', 'fl-foot-space'));
    right.append(...actions.filter(Boolean));
    bar.append(right);
    return bar;
  }
  const primary = (text, onclick, off = '') =>
    button('fl-primary', text, onclick, { off, disabled: Boolean(busy) && !off });
  function alert(text) {
    const element = node('p', 'fl-error', text);
    element.setAttribute('role', 'alert');
    return element;
  }
  /** A choice of a big card: its mark, its name, what it is in a few words. */
  function card(glyph, name, text, onclick, lit = false) {
    const element = button('fl-card' + (lit ? ' is-lit' : ''), '', onclick, { disabled: Boolean(busy) }),
      words = node('span', 'fl-card-words');
    words.append(node('span', 'fl-card-name', name), node('span', 'fl-card-text', text));
    if (glyph) element.append(mark(glyph));
    element.append(words);
    return element;
  }

  function render() {
    if (!shown) return;
    live = {};
    const main = node('main', 'fl-main'),
      screen = manualChoice ?? SCREENS[step]();
    main.append(...screen);
    host.dataset.step = step;
    const back = held();
    host.replaceChildren(steps(), pill(), main);
    back?.();
  }
  /**
   * The control that has the focus in the page, as a way to give it back once it is drawn again (the same kind, the
   * same words); null when the focus is elsewhere.
   */
  function held() {
    const active = globalThis.document?.activeElement;
    if (!active || !host.contains?.(active) || active === host) return null;
    const same = item => item.className === active.className && item.textContent === active.textContent;
    return () => [...(host.querySelectorAll?.('button, input, select') ?? [])].find(same)?.focus?.();
  }
  /** What the installation changed, on the screen in sight: drawn again on its own screen, in place elsewhere. */
  function refresh() {
    if (!shown) return;
    if (step === 'install') return render();
    paintPill();
    if (step === 'ready') paintReady();
  }
  function go(next) {
    error = '';
    step = next;
    render();
    if (next === 'room') prepareRoom();
  }

  const SCREENS = {
    model() {
      const choices = node('div', 'fl-cards');
      choices.append(
        card('monitor', 'Sur cet ordinateur', 'Un fichier GGUF', () => chooseLocal(), way === 'local'),
        card(
          'globe',
          'En ligne',
          'ChatGPT, Claude, OpenRouter',
          () => ((way = 'online'), go('online')),
          way === 'online',
        ),
      );
      return [node('h1', 'fl-title', 'Choisissez votre modèle'), choices, ...(error ? [alert(error)] : [])];
    },
    local() {
      const panel = node('div', 'fl-panel'),
        model = files.model,
        projector = files.projector,
        picking = Boolean(busy);
      panel.append(
        row(
          'file',
          model ? baseName(model.path) : 'Aucun fichier choisi',
          model ? 'GGUF' + (model.size ? ' · ' + sizeText(model.size) : '') : 'un fichier GGUF de cet ordinateur',
          // (0.6.749) « Localiser » for a file or a folder, « Changer » for a choice (the rule of 5/12).
          button('fl-act', model ? 'Localiser' : 'Parcourir…', () => void pick('model'), { disabled: picking }),
        ),
        row(
          'eye',
          projector ? baseName(projector.path) : 'Projecteur de vision',
          projector
            ? 'projecteur de vision' + (projector.size ? ' · ' + sizeText(projector.size) : '')
            : 'facultatif · pour qu’il voie les images',
          projector
            ? button('fl-act', 'Retirer', () => ((files.projector = null), render()), { disabled: picking })
            : button('fl-act', 'Parcourir…', () => void pick('projector'), { disabled: picking }),
        ),
      );
      return [
        node('h1', 'fl-title', 'Votre modèle'),
        panel,
        ...(error ? [alert(error)] : []),
        foot(
          () => go('model'),
          primary('Continuer', () => void saveLocal(), model ? '' : NO_FILE),
        ),
      ];
    },
    online() {
      const box = node('div', 'fl-services'),
        choices = node('div', 'fl-cards is-three');
      choices.append(
        ...PROVIDERS.map(item => card('', item.name, item.text, () => openAccount(item.id), provider === item.id)),
      );
      box.append(
        choices,
        button('fl-other', 'Autre service (adresse)', () => openAccount('other'), { disabled: Boolean(busy) }),
      );
      return [node('h1', 'fl-title', 'À quoi voulez-vous vous connecter ?'), box, foot(() => go('model'))];
    },
    account() {
      return ACCOUNTS[provider]();
    },
    folder() {
      const panel = node('div', 'fl-panel'),
        folder = setup.folder,
        disk = node('div', 'fl-disk'),
        bar = node('div', 'fl-disk-bar'),
        fill = node('span', 'fl-disk-fill'),
        legend = node('div', 'fl-disk-legend');
      panel.append(
        row(
          'folder',
          folder.path || '…',
          'images, vidéos, sons et dictée',
          button('fl-act', 'Localiser', () => void chooseFolder(), { disabled: Boolean(busy) }),
        ),
      );
      if (folder.total > 0) {
        fill.style.width = Math.round(((folder.total - folder.free) / folder.total) * 100) + '%';
        bar.append(fill);
        legend.append(
          node('span', '', 'Disque ' + (folder.disk || '')),
          node('span', '', `${spaceText(folder.free)} libres sur ${spaceText(folder.total)}`),
        );
        disk.append(bar, legend);
        panel.append(disk);
      }
      return [
        node('h1', 'fl-title', 'Où ranger les modèles ?'),
        panel,
        ...(error ? [alert(error)] : []),
        foot(
          () => go(way === 'local' ? 'local' : provider ? 'account' : 'online'),
          primary('Installer', () => startInstall()),
        ),
      ];
    },
    install() {
      const panel = node('div', 'fl-panel'),
        whole = node('div', 'fl-whole'),
        bar = node('div', 'fl-bar'),
        fill = node('span', 'fl-bar-fill'),
        legend = node('div', 'fl-whole-legend'),
        share = percent();
      for (const id of parts()) panel.append(partRow(id));
      fill.style.width = share + '%';
      bar.append(fill);
      legend.append(
        node(
          'span',
          '',
          finished()
            ? 'Tout est installé.'
            : failed() && !installing
              ? 'Une étape n’a pas abouti : réessayez-la.'
              : 'Vous pouvez continuer pendant l’installation.',
        ),
        node('span', 'fl-whole-value', share + ' %'),
      );
      whole.append(bar, legend);
      panel.append(whole);
      return [
        node('h1', 'fl-title', 'Installation'),
        panel,
        foot(
          () => go('folder'),
          primary('Continuer', () => go('room')),
        ),
      ];
    },
    room() {
      return [
        node('h1', 'fl-title', 'Choisissez votre salle'),
        roomPanel(),
        ...(error ? [alert(error)] : []),
        foot(
          () => go('install'),
          primary('Continuer', () => void saveRoom()),
        ),
      ];
    },
    ready() {
      const panel = node('div', 'fl-panel'),
        line = (name, value, mono = false) => {
          const item = node('div', 'fl-sum'),
            shownValue = node('span', 'fl-sum-value' + (mono ? ' is-mono' : ''), value);
          item.append(node('span', 'fl-sum-name', name), shownValue);
          return [item, shownValue];
        },
        chosen = roomSettings(room().room),
        [installedRow, installedValue] = line('Installé', ''),
        check = node('button', 'fl-check'),
        box = node('span', 'fl-check-box');
      live.installed = installedValue;
      panel.append(
        line('Modèle', modelSummary())[0],
        line('Dossier', setup.folder.path, true)[0],
        installedRow,
        line(
          'Salle',
          [
            ROOM_NAMES[chosen.room],
            LIGHTING_NAMES[chosen.lighting],
            chosen.grain === 'aucun' ? 'sans grain' : `grain ${chosen.dose} %`,
          ].join(' · '),
        )[0],
      );
      // The shortcut on the Desktop, checked by default; greyed with its reason where none can be made.
      check.type = 'button';
      check.setAttribute('role', 'checkbox');
      const offered = shortcut.available && !shortcut.exists;
      check.setAttribute('aria-checked', String(offered ? shortcut.wanted : shortcut.exists));
      box.setAttribute('aria-hidden', 'true');
      box.append(icon('check'));
      check.append(box, SHORTCUT);
      if (!offered) {
        check.setAttribute('aria-disabled', 'true');
        check.dataset.tip = shortcut.exists
          ? 'Le raccourci est déjà sur le Bureau'
          : 'Un raccourci se crée seulement avec le programme Moodix sous Windows';
      }
      check.onclick = () => {
        if (!offered) return;
        shortcut.wanted = !shortcut.wanted;
        check.setAttribute('aria-checked', String(shortcut.wanted));
      };
      // « Commencer », the only full button (the accent): it ends the first launch. Greyed by paintReady.
      const start = button('fl-start', 'Commencer', () => void begin()),
        bar = node('div', 'fl-foot'),
        actions = node('div', 'fl-foot-actions');
      live.start = start;
      actions.append(start);
      bar.append(check, actions);
      paintReady();
      return [node('h1', 'fl-title', 'Tout est prêt'), panel, ...(error ? [alert(error)] : []), bar];
    },
  };
  /** On « Tout est prêt »: what is installed, and « Commencer », greyed with its reason until it is all there. */
  function paintReady() {
    if (!live.installed || !live.start) return;
    live.installed.textContent = finished()
      ? parts()
          .map(id => NAMES[id])
          .join(' · ')
      : failed() && !installing
        ? 'une étape n’a pas abouti'
        : `en cours · ${percent()} %`;
    const reason = finished()
      ? busy
        ? 'Un instant…'
        : ''
      : failed() && !installing
        ? 'Une étape de l’installation n’a pas abouti : réessayez-la'
        : `Attendez la fin de l’installation (${percent()} %)`;
    // (begin() waits for the same: a click on it greyed does nothing.)
    if (reason) {
      live.start.setAttribute('aria-disabled', 'true');
      live.start.dataset.tip = reason;
    } else {
      live.start.removeAttribute('aria-disabled');
      delete live.start.dataset.tip;
    }
  }
  function modelSummary() {
    if (way === 'local') return `${baseName(config().modelPath || files.model?.path)} · sur cet ordinateur`;
    const chosen = remote.connections.find(item => item.id === remote.active) ?? status().remote;
    return `${chosen?.name || 'Modèle en ligne'} · en ligne`;
  }

  // ------------------------------------------------------------------------------------------- the model

  async function choose(kind, initialPath = '') {
    try {
      return await post('files/choose', { kind, initialPath });
    } catch (failure) {
      if (failure.status !== 503) throw failure;
    }
    const title = {
      model: 'Chemin du fichier GGUF',
      projector: 'Chemin du projecteur de vision',
      directory: 'Chemin du dossier des modèles',
      engine: 'Chemin de llama-server',
    }[kind];
    return new Promise(resolve => {
      const field = node('input', 'fl-input'),
        line = node('div', 'fl-form-row');
      field.type = 'text';
      field.spellcheck = false;
      field.value = initialPath;
      field.placeholder = 'Chemin complet';
      field.setAttribute('aria-label', title);
      line.append(field);
      const finish = path => {
        manualChoice = null;
        resolve({ path });
      };
      const submit = () => {
        if (field.value.trim()) finish(field.value.trim());
        else field.focus?.();
      };
      field.onkeydown = event => {
        if (event.key === 'Enter') submit();
        if (event.key === 'Escape') finish('');
      };
      manualChoice = [
        node('h1', 'fl-title', title),
        line,
        foot(null, button('fl-back', 'Annuler', () => finish('')), button('fl-primary', 'Valider', submit)),
      ];
      render();
      field.focus?.();
    });
  }
  /** « Sur cet ordinateur »: its screen, and the file asked at once when none is chosen yet. */
  function chooseLocal() {
    way = 'local';
    go('local');
    if (!files.model) void pick('model');
    void readOffer();
  }
  async function pick(kind) {
    error = '';
    busy = 'file';
    render();
    try {
      const chosen = await choose(kind, files[kind]?.path);
      if (chosen.path) files[kind] = { path: chosen.path, size: chosen.size ?? null };
    } catch (failure) {
      error = failure.message;
    } finally {
      busy = '';
      render();
    }
  }
  /** Its file and its projector saved and chosen for the chat, as Paramètres does; the remote model let go. */
  async function saveLocal() {
    if (!files.model) return;
    error = '';
    busy = 'save';
    render();
    try {
      const added = await post('models/add', {
        name: baseName(files.model.path),
        modelPath: files.model.path,
        projectorPath: files.projector?.path ?? '',
      });
      const selected = await post('models/select', { id: added.profile.id });
      onConfig(selected.config, added.models);
      if (status().remote) {
        const back = await post('remote/select', { id: null });
        if (back.status) onStatus(back.status);
      }
      busy = '';
      await readFolder();
      go('folder');
    } catch (failure) {
      error = failure.message;
      busy = '';
      render();
    }
  }

  // The accounts on line: the flows of Paramètres › Moodix AI (remote-llm-ui.mjs), on this page.
  const associated = id =>
    id === 'chatgpt'
      ? Boolean(remote.chatgpt?.connected)
      : Boolean(remote.connections.find(item => item.preset === id)?.hasKey);
  async function readRemote() {
    remote = await get('remote');
    return remote;
  }
  function openAccount(id) {
    provider = id;
    way = 'online';
    go('account');
    void readRemote()
      .then(() => {
        // Claude: Anthropic's library, installed here the first time (17 Mo), before its key.
        if (id === 'claude' && !['ready', 'installing'].includes(remote.claude?.library))
          return void act(installClaude);
        if (remote.claude?.library === 'installing' || remote.chatgpt?.pending || remote.openrouter?.pending)
          void poll();
        render();
      })
      .catch(failure => ((error = failure.message), render()));
  }
  /** One action at a time; what stops it is said on its screen. */
  async function act(task) {
    if (busy) return false;
    error = '';
    busy = 'remote';
    render();
    try {
      return (await task()) ?? true;
    } catch (failure) {
      error = failure.message;
      return false;
    } finally {
      busy = '';
      render();
    }
  }
  /** Its account associated: the service chosen for the chat, then the next step. */
  async function useProvider(id, extra = {}) {
    const result = await post('remote/provider', { provider: id, ...extra });
    remote = result;
    if (result.status) onStatus(result.status);
    await readFolder();
    busy = '';
    go('folder');
  }
  async function installClaude() {
    remote = { ...remote, ...(await post('remote/claude/install', {})) };
    void poll();
  }
  async function signIn(id) {
    await post(`remote/${id}/start`, {});
    remote = { ...remote, [id]: { ...remote[id], pending: true, error: '' } };
    void poll();
  }
  async function cancelSignIn(id) {
    remote = await post(`remote/${id}/cancel`, {});
  }
  /** A sign-in in the browser, or the library of Claude, followed until it is over; the service chosen then. */
  async function poll() {
    if (polling) return;
    polling = true;
    try {
      for (;;) {
        await wait(1500);
        if (!shown || step !== 'account') return;
        const before = JSON.stringify(remote);
        await readRemote();
        const waiting =
          remote.chatgpt?.pending || remote.openrouter?.pending || remote.claude?.library === 'installing';
        if (!waiting) {
          if (provider === 'chatgpt' && remote.chatgpt?.connected) await act(() => useProvider('chatgpt'));
          else if (provider === 'openrouter' && associated('openrouter')) await act(() => useProvider('openrouter'));
          else render();
          return;
        }
        if (JSON.stringify(remote) !== before) render();
      }
    } catch (failure) {
      error = failure.message;
      render();
    } finally {
      polling = false;
    }
  }
  function input(id, { type = 'text', placeholder = '', label = '' } = {}) {
    if (!fields[id]) {
      const element = node('input', 'fl-input');
      element.type = type;
      element.id = 'fl-' + id;
      element.spellcheck = false;
      element.autocomplete = 'off';
      element.placeholder = placeholder;
      if (label) element.setAttribute('aria-label', label);
      fields[id] = element;
    }
    fields[id].disabled = Boolean(busy);
    return fields[id];
  }
  function text(...lines) {
    const box = node('div', 'fl-words');
    box.append(...lines.filter(Boolean).map(line => node('p', 'fl-word', line)));
    return box;
  }
  /** A sign-in in the browser under way: what to do, « Ouvrir la page » again, « Annuler ». */
  function pending(id, words) {
    const panel = node('div', 'fl-panel is-words'),
      actions = node('div', 'fl-inline');
    actions.append(button('fl-act', 'Annuler', () => void act(() => cancelSignIn(id)), { disabled: Boolean(busy) }));
    panel.append(text(words), actions);
    return panel;
  }
  const ACCOUNTS = {
    chatgpt() {
      const account = remote.chatgpt ?? {},
        title = node('h1', 'fl-title', 'Votre compte ChatGPT');
      if (account.pending)
        return [
          title,
          pending('chatgpt', 'Terminez la connexion dans la page de ChatGPT ouverte dans votre navigateur.'),
          foot(() => go('online')),
        ];
      const panel = node('div', 'fl-panel is-words');
      panel.append(
        text(
          account.connected
            ? `Connecté${account.email ? ' · ' + account.email : ''}` +
              (account.plan ? '' : ' · usage de l’abonnement non autorisé')
            : 'Votre abonnement ChatGPT Plus ou Pro, sans clé d’API. La connexion s’ouvre dans votre navigateur.',
          'Vos messages, les images jointes et les références montrées au modèle partiront chez OpenAI.',
        ),
      );
      return [
        title,
        panel,
        ...(error || account.error ? [alert(error || account.error)] : []),
        foot(
          () => go('online'),
          account.connected
            ? primary('Continuer', () => void act(() => useProvider('chatgpt')))
            : primary('Continuer avec ChatGPT', () => void act(() => signIn('chatgpt'))),
        ),
      ];
    },
    claude() {
      const library = remote.claude?.library,
        kept = remote.connections.find(item => item.preset === 'claude')?.hasKey,
        title = node('h1', 'fl-title', 'Votre clé Claude'),
        box = node('div', 'fl-form'),
        label = node('label', 'fl-label-text', 'Clé d’API de la Claude Console'),
        field = node('div', 'fl-field'),
        key = input('claude-key', {
          type: 'password',
          placeholder: kept
            ? 'Clé enregistrée · collez-en une autre pour la remplacer'
            : 'sk-ant-…  (console.anthropic.com › API Keys)',
        });
      label.htmlFor = key.id;
      field.append(mark('key'), key);
      box.append(
        label,
        field,
        node(
          'p',
          'fl-note',
          library === 'installing'
            ? 'Installation de la bibliothèque officielle d’Anthropic (environ 17 Mo)…'
            : 'Vos messages partiront chez Anthropic. La clé reste sur cet ordinateur.',
        ),
      );
      key.onkeydown = event => {
        if (event.key === 'Enter') {
          event.preventDefault();
          saveClaude();
        }
      };
      const off =
        library === 'installing'
          ? 'La bibliothèque d’Anthropic s’installe'
          : library !== 'ready'
            ? 'La bibliothèque d’Anthropic n’est pas installée'
            : '';
      return [
        title,
        box,
        ...(error ? [alert(error)] : []),
        foot(
          () => go('online'),
          library && library !== 'ready' && library !== 'installing'
            ? primary('Réessayer', () => void act(installClaude))
            : primary('Enregistrer', () => saveClaude(), off),
        ),
      ];
    },
    openrouter() {
      const title = node('h1', 'fl-title', 'Votre compte OpenRouter');
      if (remote.openrouter?.pending)
        return [
          title,
          pending('openrouter', 'Terminez la connexion dans la page d’OpenRouter ouverte dans votre navigateur.'),
          foot(() => go('online')),
        ];
      const panel = node('div', 'fl-panel is-words'),
        kept = associated('openrouter');
      // What the dialog of the settings asked (OPENROUTER_NOTICE), said here: the button is the answer.
      panel.append(
        text(
          kept
            ? 'Connecté · clé de votre compte gardée sur cet ordinateur.'
            : OPENROUTER_NOTICE.replace(/ Continuer \?$/, ''),
        ),
      );
      return [
        title,
        panel,
        ...(error || remote.openrouter?.error ? [alert(error || remote.openrouter.error)] : []),
        foot(
          () => go('online'),
          kept
            ? primary('Continuer', () => void act(() => useProvider('openrouter')))
            : primary('Se connecter à OpenRouter', () => void act(() => signIn('openrouter'))),
        ),
      ];
    },
    other() {
      const box = node('div', 'fl-panel is-form'),
        presets = Object.entries(remote.presets ?? {}).filter(
          ([id]) => !PROVIDERS.some(item => item.id === id) && id !== 'chatgpt',
        ),
        service = fields.service ?? node('select', 'fl-select');
      if (!fields.service) {
        fields.service = service;
        service.id = 'fl-service';
        service.onchange = () => {
          const chosen = remote.presets?.[service.value];
          if (chosen) fields.url.value = chosen.baseUrl;
          render();
        };
      }
      if (service.children?.length !== presets.length) {
        service.replaceChildren(
          ...presets.map(([id, item]) => {
            const option = node('option', '', item.name);
            option.value = id;
            return option;
          }),
        );
        service.value = presets.some(([id]) => id === 'ollama') ? 'ollama' : (presets[0]?.[0] ?? '');
      }
      service.disabled = Boolean(busy);
      const url = input('url', { placeholder: 'https://…/v1', label: 'Adresse du service' });
      if (!url.value && remote.presets?.[service.value]) url.value = remote.presets[service.value].baseUrl;
      const key = input('key', { type: 'password', placeholder: 'Aucune clé (serveur local)', label: 'Clé d’API' }),
        model = input('model', { placeholder: 'le nom exact du modèle', label: 'Modèle' }),
        vision = fields.vision ?? node('button', 'fl-check');
      if (!fields.vision) {
        fields.vision = vision;
        vision.type = 'button';
        vision.setAttribute('role', 'checkbox');
        vision.setAttribute('aria-checked', 'false');
        const tick = node('span', 'fl-check-box');
        tick.setAttribute('aria-hidden', 'true');
        tick.append(icon('check'));
        vision.append(tick, 'Il voit les images');
        vision.onclick = () => {
          fields.sees = !fields.sees;
          vision.setAttribute('aria-checked', String(fields.sees));
        };
      }
      key.placeholder = remote.presets?.[service.value]?.key ? 'Collez votre clé' : 'Aucune clé (serveur local)';
      const line = (name, control) => {
        const item = node('div', 'fl-form-row'),
          label = node('label', 'fl-form-name', name);
        label.htmlFor = control.id;
        item.append(label, control);
        return item;
      };
      box.append(line('Service', service), line('Adresse', url), line('Clé', key), line('Modèle', model), vision);
      return [
        node('h1', 'fl-title', 'Un autre service'),
        box,
        ...(error ? [alert(error)] : []),
        foot(
          () => go('online'),
          primary('Enregistrer', () => void act(saveOther)),
        ),
      ];
    },
  };
  function saveClaude() {
    const key = fields['claude-key']?.value.trim() ?? '';
    const kept = remote.connections.find(item => item.preset === 'claude')?.hasKey;
    if (!key && !kept) {
      error = 'Collez la clé d’API de votre Claude Console.';
      return render();
    }
    void act(async () => {
      await useProvider('claude', key ? { key } : {});
      fields['claude-key'].value = '';
    });
  }
  async function saveOther() {
    const preset = fields.service.value,
      name = preset === 'custom' ? hostOf(fields.url.value) || 'Autre' : remote.presets?.[preset]?.name || 'Autre',
      saved = await post('remote/save', {
        preset,
        name,
        baseUrl: fields.url.value.trim(),
        model: fields.model.value.trim(),
        vision: Boolean(fields.sees),
        ...(fields.key.value ? { key: fields.key.value } : {}),
      });
    const chosen = await post('remote/select', { id: saved.saved.id });
    remote = chosen;
    if (chosen.status) onStatus(chosen.status);
    await readFolder();
    busy = '';
    go('folder');
  }
  const hostOf = url => {
    try {
      return new URL(url).host;
    } catch {
      return '';
    }
  };

  // ------------------------------------------------------------------------------------------- the folder

  async function readFolder() {
    try {
      setup = await get('setup');
    } catch (failure) {
      error = failure.message;
    }
  }
  async function chooseFolder() {
    error = '';
    busy = 'folder';
    render();
    try {
      const chosen = await choose('directory', setup.folder.path);
      if (chosen.path) {
        const next = await post('setup/folder', { path: chosen.path });
        if (next.folder.path !== setup.folder.path) work.dictation = { state: 'waiting' };
        setup = next;
      }
    } catch (failure) {
      error = failure.message;
    } finally {
      busy = '';
      render();
    }
  }

  // ------------------------------------------------------------------------------------------- the installation

  /** The official build of llama.cpp for this computer, read once: « b12359 · CUDA 13.5 · 578 Mo ». */
  async function readOffer() {
    if (offer) return offer;
    try {
      offer = await post('llama/check', {});
    } catch {
      offer = null;
    }
    if (step === 'install') render();
    return offer;
  }
  function partRow(id) {
    const part = work[id];
    let glyph = 'engine',
      name = 'Moteur du chat',
      detail = 'llama.cpp · version officielle',
      end;
    if (id === 'engine') {
      const best = offer?.candidates?.[0];
      if (best) detail = `llama.cpp ${offer.tag} · ${best.label} · ${sizeText(best.size)}`;
    } else if (id === 'dictation') {
      glyph = 'mic';
      name = 'Dictée';
      detail = `Qwen3-ASR 1.7B et son moteur${part.bytes ? ' · ' + sizeText(part.bytes) : ''}`;
    } else {
      glyph = 'python';
      name = 'Python et ses librairies';
      detail = setup.python.bytes ? `Python 3.13 · PyTorch CUDA · ${sizeText(setup.python.bytes)}` : 'votre Python';
    }
    if (part.state === 'done') {
      end = node('span', 'fl-state is-ready');
      end.append(icon('check'), 'Prêt');
    } else if (part.state === 'error') {
      end = node('span', 'fl-state-actions');
      end.append(button('fl-act', 'Réessayer', () => void retry(id)));
      if (id === 'engine')
        end.append(
          button('fl-act', 'Localiser un llama-server', () => void chooseEngine(), { disabled: Boolean(busy) }),
        );
      detail = part.error;
    } else if (part.state === 'running' && part.total > 0 && (id !== 'engine' || part.note === 'downloading'))
      end = node('span', 'fl-state is-amount', `${sizeText(part.received)} / ${sizeText(part.total)}`);
    else if (part.state === 'running') {
      end = node('span', 'fl-state is-running', id === 'engine' ? ENGINE_STEPS[part.note] || 'En cours' : 'En cours');
      if (part.detail) end.dataset.tip = part.detail;
    } else end = node('span', 'fl-state is-waiting', 'En attente');
    return row(glyph, name, detail, end, part.state === 'error' ? 'is-error' : '');
  }
  /** « Installer »: each part in its turn (engine, dictation, Python); the others go on when one fails. */
  async function startInstall() {
    started = true;
    go('install');
    await installing;
    await installAll();
  }
  function installAll() {
    installing ??= (async () => {
      for (const id of parts()) {
        if (work[id].state === 'done') continue;
        await RUN[id]();
        refresh();
      }
    })().finally(() => {
      installing = null;
      refresh();
    });
    return installing;
  }
  function set(id, patch, part = work[id]) {
    Object.assign(part, patch);
    refresh();
  }
  async function retry(id) {
    set(id, { state: 'waiting', error: '' });
    await installing;
    await installAll();
  }
  const RUN = {
    async engine() {
      if (config().enginePath) return set('engine', { state: 'done' });
      set('engine', { state: 'running', note: 'checking', received: 0, total: 0, error: '' });
      try {
        let job = await get('llama');
        if (!Object.hasOwn(ENGINE_STEPS, job.state)) {
          offer = null;
          if (!(await readOffer())?.candidates?.[0]) throw Error(NO_BUILD);
          await post('llama/install', {});
        }
        for (;;) {
          job = await get('llama');
          if (job.state === 'done') {
            onConfig({ ...config(), enginePath: job.result.enginePath });
            return set('engine', { state: 'done' });
          }
          if (job.state === 'error') throw Error(job.error || 'Le moteur n’a pas pu être installé.');
          set('engine', {
            note: Object.hasOwn(ENGINE_STEPS, job.state) ? job.state : 'checking',
            received: job.state === 'downloading' ? job.received || 0 : 0,
            total: job.state === 'downloading' ? job.total || 0 : 0,
            detail: WAITING.test(job.step ?? '') ? job.step : '',
          });
          await wait(POLL_MS);
        }
      } catch (failure) {
        set('engine', { state: 'error', error: failure.message });
      }
    },
    async dictation() {
      // A late answer from the previous models folder belongs to its own installation.
      const part = work.dictation,
        update = patch => set('dictation', patch, part);
      try {
        let view = await get('dictation');
        if (part !== work.dictation) return;
        part.bytes = view.model?.bytes || 0;
        if (view.installed && view.job?.state !== 'running') return update({ state: 'done' });
        update({ state: 'running', received: 0, total: view.model?.left || 0, error: '' });
        if (view.job?.state !== 'running') await post('dictation/download', {});
        for (;;) {
          view = await get('dictation');
          const job = view.job ?? {};
          if (job.state === 'running') update({ received: job.received || 0, total: job.total || 0 });
          else if (view.installed) return update({ state: 'done' });
          else if (job.state === 'error') throw Error(job.error || 'La dictée n’a pas pu être téléchargée.');
          else if (job.state === 'cancelled') throw Error('Téléchargement arrêté.');
          else if (job.state === 'done') throw Error('La dictée n’est pas complète.');
          await wait(POLL_MS);
        }
      } catch (failure) {
        update({ state: 'error', error: failure.message });
      }
    },
    async python() {
      try {
        setup.python = (await get('setup')).python;
        if (setup.python.state === 'ready') return set('python', { state: 'done' });
        set('python', { state: 'running', error: '' });
        if (setup.python.state !== 'installing') setup.python = (await post('setup/python', {})).python;
        // Still « idle » many times over: the preparation stopped without a word (stopped from the settings).
        let idle = 0;
        for (;;) {
          const python = setup.python;
          if (python.state === 'ready') return set('python', { state: 'done' });
          if (python.state === 'error') throw Error(python.error || 'Python n’a pas pu être préparé.');
          idle = python.state === 'idle' ? idle + 1 : 0;
          if (idle > 30) throw Error('La préparation de Python s’est arrêtée.');
          set('python', { detail: python.progress || '' });
          await wait(1500);
          setup.python = (await get('setup')).python;
        }
      } catch (failure) {
        set('python', { state: 'error', error: failure.message });
      }
    },
  };
  async function chooseEngine() {
    error = '';
    busy = 'engine';
    render();
    try {
      const chosen = await choose('engine');
      if (chosen.path) {
        onConfig((await post('config', { ...config(), enginePath: chosen.path })).config);
        set('engine', { state: 'done', error: '' });
        void installAll();
      }
    } catch (failure) {
      set('engine', { state: 'error', error: failure.message });
    } finally {
      busy = '';
      render();
    }
  }

  // ------------------------------------------------------------------------------------------- the room

  /**
   * « Choisissez votre salle »: (0.6.655) the drawing of Paramètres › Interface, made of the same pieces
   * (room-pieces.mjs, through interface-settings.mjs): FOND, the rooms as small screens; ÉCLAIRAGE, the scenes of the
   * light and of its sources; GRAIN ET FILTRES, the live preview and its four rows. The watermark stays here, under
   * them, in its three pictures (decision of 05/12: it stays at the first launch as before).
   */
  function roomPanel() {
    if (!roomParts) {
      const made = {},
        piece = (id, tag, className, role = '', label = '') => {
          const element = node(tag, className);
          if (role) element.setAttribute('role', role);
          if (label) element.setAttribute('aria-label', label);
          made[id] = element;
          return element;
        },
        heading = words => node('span', 'fl-label', words),
        settingRow = (name, control, more = false) => {
          const item = node('div', 'settings-row' + (more ? ' room-grain-more' : ''));
          item.append(node('span', 'settings-row-name', name), control);
          return item;
        },
        group = (name, id, label) => {
          const item = node('div', 'light-group');
          if (id === 'room-light') made['room-sources'] = item;
          item.append(node('p', 'light-group-name', name), piece(id, 'div', 'light-group-scenes', 'radiogroup', label));
          return item;
        };
      const panel = node('div', 'fl-panel is-room'),
        lights = node('div', 'light-choices'),
        rule = node('span', 'light-group-rule'),
        grain = node('div', 'grain-settings'),
        rows = node('div', 'grain-settings-rows'),
        dose = piece('room-dose', 'input', 'fl-dose'),
        doseBox = node('div', 'room-dose');
      dose.type = 'range';
      dose.min = '0';
      dose.max = '100';
      dose.step = '5';
      dose.id = 'fl-room-dose';
      dose.setAttribute('aria-label', 'Dose du grain');
      doseBox.append(dose, piece('room-dose-value', 'output', ''));
      rule.setAttribute('aria-hidden', 'true');
      lights.append(group('Lumière', 'room-lighting', 'Lumière'), rule, group('Sources', 'room-light', 'Sources'));
      const grainRows = [
        settingRow('Dose', doseBox, true),
        settingRow('Mouvement', piece('room-motion', 'div', 'settings-segments', 'radiogroup', 'Mouvement du grain'), true),
        settingRow('Filtres', piece('room-filters', 'div', 'settings-chips', 'group', 'Filtres du grain'), true),
      ];
      rows.append(settingRow('Grain', piece('room-grain', 'div', 'settings-segments', 'radiogroup', 'Grain')), ...grainRows);
      grain.append(piece('room-grain-preview', 'span', 'grain-preview-slot'), rows);
      panel.append(
        heading('Fond'),
        piece('room-choices', 'div', 'room-screens', 'radiogroup', 'Fond'),
        heading('Éclairage'),
        lights,
        heading('Grain et filtres'),
        grain,
        heading('Watermark · sur les vidéos qui sortent de Moodix'),
        piece('watermark-choices', 'div', 'fl-marks', 'radiogroup', 'Watermark'),
      );
      roomParts = { panel, made, grainRows };
    }
    return roomParts.panel;
  }
  /** The controls of the room, made once, set on what is kept (the page wears it already). */
  function prepareRoom() {
    if (!roomParts) return;
    roomUI ??= setupInterfaceSettings({
      $: id => roomParts.made[id] ?? null,
      node,
      api,
      root,
      panel: () => ({ querySelectorAll: () => roomParts.grainRows }),
      watermarks: 'pictures',
    });
    if (!roomUI.dirty()) roomUI.load(room().room, room().watermark);
  }
  async function saveRoom() {
    error = '';
    busy = 'room';
    try {
      const kept = await roomUI?.save();
      if (kept) onRoom(kept);
      busy = '';
      go('ready');
    } catch (failure) {
      busy = '';
      error = failure.message;
      render();
    }
  }

  // ------------------------------------------------------------------------------------------- the end

  /** « Commencer »: the shortcut when it is checked, the first launch over, the page of every day. */
  async function begin() {
    if (busy || !finished()) return;
    busy = 'begin';
    paintReady();
    try {
      if (shortcut.available && !shortcut.exists && shortcut.wanted) {
        try {
          await post('shortcut', {});
        } catch {
          // Said nowhere else: the shortcut is a convenience, the first launch ends all the same.
        }
      }
      const { preferences } = await post('preferences', { setup: 'done' });
      busy = '';
      shown = false;
      host.hidden = true;
      host.replaceChildren();
      onDone(preferences);
    } catch (failure) {
      busy = '';
      error = failure.message;
      render();
    }
  }
  async function readShortcut() {
    try {
      const state = await get('shortcut');
      shortcut = { ...shortcut, available: state.available === true, exists: state.exists === true };
    } catch {
      shortcut = { ...shortcut, available: false, exists: false };
    }
    if (step === 'ready') render();
  }

  return {
    /**
     * Shown while the first launch is not over (`needed`). `resume`: it was under way at an earlier launch, its model
     * chosen already: it goes on from « Installation », which starts again where its parts stopped.
     */
    sync(needed, { resume = false } = {}) {
      if (!needed || shown) return;
      shown = true;
      host.hidden = false;
      const local = Boolean(config().modelPath) && !status().remote;
      if (resume && (local || status().remote)) {
        way = local ? 'local' : 'online';
        started = true;
        step = 'install';
      }
      // Kept under way: the page comes back at the next launch until « Commencer ».
      if (!resume) void post('preferences', { setup: 'open' }).catch(() => {});
      render();
      void readShortcut();
      void readFolder().then(() => {
        render();
        if (started) {
          if (way === 'local') void readOffer();
          void installAll();
        }
      });
    },
    get shown() {
      return shown;
    },
  };
}
