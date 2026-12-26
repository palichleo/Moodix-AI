/**
 * « Ordinateur et moteurs » (Paramètres › Application) : la version et l'état de chacun, et ce qui les arrête ou les libère.
 */
import { whereLine } from '../dictation-settings.mjs';
import { ligneDeLlama } from './llama.mjs';

export const labels = {
  stopped: 'Moteur arrêté',
  loading: 'Chargement du modèle…',
  ready: 'Prêt à discuter',
  stopping: 'Arrêt en cours…',
  error: 'Vérifier le moteur',
};
// What POST /api/settings keeps of the generation (native-workflow-ui.mjs, values): its folders, kept once their
// field is left (0.6.800). (22/12) Ses interrupteurs ne sont plus des réglages.
export const GENERATION_FOLDERS = [
  'generation-models-dir',
  'native-convert-root',
  'generation-vae-root',
  'generation-lora-root',
  'generation-text-encoder-root',
  'generation-tokenizer-root',
  'generation-upscale-root',
  'generation-latent-upscale-root',
];
const COMPONENT_STATES = { missing: 'Manquant', error: 'Problème', off: 'Non utilisé' };
/**
 * (0.6.802) A button greyed says why in its bubble (Léo, 05/12: « grisé = raison dite, jamais muet »): it stays
 * within reach of the pointer and of the keyboard (`aria-disabled`), and does nothing. '' : in reach, its own bubble
 * back.
 */
export function greyed(button, reason) {
  if (!button?.dataset) return;
  button.setAttribute?.('aria-disabled', String(Boolean(reason)));
  if (reason) {
    button.dataset.idleTip ??= button.dataset.tip || button.getAttribute?.('title') || '';
    button.removeAttribute?.('title');
    button.dataset.tip = reason;
  } else if (button.dataset.idleTip !== undefined) {
    if (button.dataset.idleTip) button.dataset.tip = button.dataset.idleTip;
    else delete button.dataset.tip;
    delete button.dataset.idleTip;
  }
}
export const isGreyed = button => button?.getAttribute?.('aria-disabled') === 'true';

export function moteurs(axolithe) {
  const { $, state, api, notice, updateControls, settingsRefused, refreshStatus } = axolithe;
  /**
   * (0.6.800) The settings save themselves, and the server keeps nothing of the generation during a creation or an
   * answer (POST /api/settings): the page of the models greys most of them then (native-workflow-ui.mjs, setBusy), the
   * others were let free and refused at « Enregistrer ». Greyed here too, and each line says why under the pointer
   * (`reason`; its own bubble comes back after).
   */
  function holdGenerationSettings(busy, reason) {
    const others = [
      'generation-models-dir',
      'generation-text-encoder-root',
      'generation-tokenizer-root',
      'generation-upscale-root',
      'generation-latent-upscale-root',
    ];
    for (const id of others.flatMap(id => [id, id + '-browse'])) {
      const control = $(id);
      if (control) control.disabled = Boolean(busy);
    }
    for (const id of GENERATION_FOLDERS) {
      const line = $(id)?.closest?.('.history-toggle, .set-line, .models-file-row');
      if (!line?.dataset) continue;
      if (reason) {
        line.dataset.idleTip ??= line.dataset.tip || '';
        line.dataset.tip = reason;
      } else if (line.dataset.idleTip !== undefined) {
        if (line.dataset.idleTip) line.dataset.tip = line.dataset.idleTip;
        else delete line.dataset.tip;
        delete line.dataset.idleTip;
      }
    }
  }
  /** La ligne de llama.cpp, dans Application › Versions (parametres/llama.mjs). */
  const ligneLlama = ligneDeLlama({
    $,
    api,
    lire: () => {
      const moteur = state.components?.llama,
        s = state.status ?? {};
      return {
        moteur,
        panne: ['missing', 'error'].includes(moteur?.state) ? COMPONENT_STATES[moteur.state] : '',
        marche: state.connected ? labels[s.state] || '' : 'Connexion interrompue',
        chemin: state.config?.enginePath,
        avis: s.notice,
      };
    },
    dire: engineSaid,
    mot: engineWord,
    marquer: due => axolithe.settingsTabs.mark('application', due),
    installee(chemin) {
      // The setting changed on the server: the field says so.
      state.config.enginePath = $('engine-path').value = chemin;
      return checkComponents({ again: true });
    },
    tenu: bouton => isGreyed(bouton),
  });
  /**
   * (0.6.802) A line of « Versions » says its name, its version and its state in one word (Léo,
   * 05/12, on 0.6.780: « trop de texte »); the rest is in the bubble of its name, a line a thing (`look`: « mono » for
   * a path or versions, « warn » for what is wrong). `id`: the name of the line.
   */
  function engineSaid(id, lines) {
    const name = $(id);
    if (!name?.dataset) return;
    const said = lines.filter(([text]) => text);
    if (said.length) {
      name.dataset.tip = said.map(([text]) => text).join('\n');
      name.dataset.tipLines = said.map(([, look]) => look || 'plain').join(' ');
    } else {
      delete name.dataset.tip;
      delete name.dataset.tipLines;
    }
  }
  /**
   * The state of a line in one word (`kind`: ok, problem, news, off), or none. (24/12, Léo: « beaucoup trop de texte ») All is
   * well (`fine`): a tick, its word in its bubble.
   */
  function engineWord(id, word, kind = 'ok') {
    const state = $(id);
    if (!state?.dataset) return;
    const tick = kind === 'fine' && Boolean(word);
    state.textContent = tick ? '' : word || '';
    state.dataset.state = word ? kind : '';
    if (tick) state.dataset.tip = word;
    else delete state.dataset.tip;
    state.setAttribute?.('role', tick ? 'img' : 'none');
    state.setAttribute?.('aria-label', tick ? word : '');
  }
  /**
   * The line of the generation engine: Python on it; its libraries and what its environment says (« Environnement de
   * génération : Prêt », kept for screen readers in #generation-status) in its bubble. Its state: a tick, what is
   * wrong, or, once « Vérifier » was pressed, what the environment answered.
   */
  function pythonSaid() {
    const rows = state.components ?? {},
      engineRows = [rows.python, rows.torch, rows.diffusers, rows.transformers].filter(Boolean),
      wrong = engineRows.find(row => ['missing', 'error'].includes(row.state)),
      libraries = [
        rows.torch?.version && 'PyTorch ' + rows.torch.version,
        /^CUDA /.test(rows.torch?.detail || '') && rows.torch.detail,
        rows.diffusers?.version && 'Diffusers ' + rows.diffusers.version,
        rows.transformers?.version && 'Transformers ' + rows.transformers.version,
      ].filter(Boolean),
      environment = ($('generation-status')?.textContent || '').trim(),
      answer = /^Environnement de génération : ([^·]+?)(?: ·|$)/.exec(environment)?.[1] || '';
    $('python-versions').textContent = rows.python?.version ? 'Python ' + rows.python.version : '';
    engineSaid('python-said', [
      [libraries.join(' · '), 'mono'],
      // (What is wrong is said once: by its own line, in the look of a warning.)
      [!wrong && !rows.python?.version && rows.python?.detail],
      [wrong && `${wrong.name} : ${wrong.detail || COMPONENT_STATES[wrong.state]}`, 'warn'],
      [environment],
    ]);
    const word = (said, kind) => engineWord('python-state', said, kind);
    if (wrong) return word(COMPONENT_STATES[wrong.state] || 'Problème', 'problem');
    if (answer === 'Indisponible' || (environment && !answer)) return word('Indisponible', 'problem');
    if (state.environmentAsked && state.generationSettingsWorking) return word('Vérification…', 'off');
    if (state.environmentAsked && answer) return word(answer.split(' ')[0], answer === 'Prêt' ? 'ok' : 'off');
    word(engineRows.length ? 'Installé' : '', 'fine');
  }
  /**
   * (0.6.802) The buttons of « Ordinateur et moteurs ». Before, the whole group was locked as soon as the LLM ran:
   * « Localiser le mien » was greyed without a word.
   * Each is greyed for what really holds it, and says it.
   */
  function engineControls({ running }) {
    const s = state.status ?? {},
      work = !state.connected
        ? 'Connexion interrompue.'
        : s.toolJob
          ? 'Attendez la fin de la création en cours.'
          : s.busy || state.generating
            ? 'Attendez la fin de la réponse en cours.'
            : state.freeingMemory
              ? 'Axolithe rend la mémoire.'
              : s.state === 'stopping'
                ? 'Le modèle s’arrête.'
                : state.operation || state.generationSettingsWorking
                  ? 'Une autre opération est en cours. Attendez un instant.'
                  : '';
    // « Arrêter le LLM », in the page of a LLM of Axolithe. (Il se lance avec le message suivant : rien à démarrer.)
    greyed($('llm-stop'), work);
    // « Arrêter » on the line of the local LLM chosen, in « Vos LLM »: always there with it, greyed once it is stopped.
    state.llmStopGreyed = work || (running ? '' : 'Déjà arrêté : votre prochain message le relance.');
    greyed(state.llmLineStop, state.llmStopGreyed);
    // The engine of a LLM that runs does not change under it (the server refuses it): stopped first.
    greyed(
      $('engine-locate'),
      work ||
        (running
          ? 'Arrêtez d’abord le LLM, dans Axolithe : son moteur ne change pas pendant qu’il tourne.'
          : state.settingsLoading || state.settingsReady === false
            ? 'Les réglages se chargent.'
            : ''),
    );
    greyed($('memory-free'), work || (s.state === 'loading' ? 'Le modèle se charge. Attendez un instant.' : ''));
    greyed($('llama-choix'), ligneLlama.suivie() ? 'Installation en cours.' : '');
    // (0.6.826) « Vérifier l'environnement » was greyed without a word under a creation, an answer or another
    // operation (the lock of native-workflow-ui.mjs): its reason, as its neighbours.
    greyed(
      $('generation-test'),
      state.environmentAsked && state.generationSettingsWorking
        ? 'Vérification en cours.'
        : work || (state.settingsLoading ? 'Les réglages se chargent.' : ''),
    );
    if ($('settings')?.open) {
      ligneLlama.redire();
      pythonSaid();
    }
  }
  /**
   * (0.6.802) « Libérer la mémoire » (Application › Ordinateur et moteurs): everything Axolithe holds in memory and on
   * the card is given back, by what « Arrêter » already did (POST /api/memory/free): the local LLM stops, the image and
   * video models, the dictation and the voice are unloaded. Never under a work: greyed then, with its reason. Nothing is
   * written on the page: the curves just under show it.
   */
  async function freeMemory() {
    const button = $('memory-free');
    if (isGreyed(button) || state.freeingMemory || state.operation) return;
    state.freeingMemory = state.operation = true;
    $('config-error').hidden = true;
    updateControls();
    try {
      // (Its answer is the status, with what left: read again just below.)
      state.status = await (await api('memory/free', {})).json();
      $('live-status').textContent = 'Mémoire libérée.';
    } catch (error) {
      settingsRefused(error);
    } finally {
      state.freeingMemory = state.operation = false;
      await refreshStatus();
    }
  }
  /**
   * The versions of the programs Axolithe runs on (GET /api/components), once per opening of the settings, when
   * Application shows (0.6.661): « Versions », one line an engine (llama.cpp, the one of the
   * dictation, the generation engine and its libraries, Axolithe), and the line « Ordinateur et moteurs ».
   */
  async function checkComponents({ again = false } = {}) {
    if (state.checkingComponents || (!again && state.componentsSession === state.settingsSession)) return;
    state.componentsSession = state.settingsSession;
    state.checkingComponents = true;
    $('components-status').hidden = true;
    try {
      // Versions read for an earlier opening are still true: they are shown all the same.
      const result = await (await api('components')).json(),
        rows = (state.components = Object.fromEntries(result.components.map(row => [row.id, row])));
      // (0.6.802) A line: its name, its version, its state in one word; the rest in the bubble of its name.
      // llama.cpp: which one, and « Mettre à jour », on its line.
      $('llama-version').textContent = rows.llama?.version || '';
      ligneLlama.redire();
      // The generation engine: Python on its line, its libraries and its environment in its bubble.
      pythonSaid();
      // Axolithe: its version; Node.js in its bubble; its update is at the bottom left.
      $('axolithe-versions').textContent = result.version || '';
      engineSaid('axolithe-said', [
        [rows.node?.version && 'Node.js ' + rows.node.version, 'mono'],
        [state.updateAvailable && `La version ${state.updateVersion} est disponible : en bas à gauche des Paramètres.`],
      ]);
      engineWord('axolithe-state', state.updateAvailable ? 'Mise à jour' : 'À jour', state.updateAvailable ? 'news' : 'fine');
      void showDictationEngine();
      void ligneLlama.montrer();
    } catch (error) {
      $('components-status').textContent = error.message;
      $('components-status').hidden = false;
    } finally {
      state.checkingComponents = false;
    }
  }
  /** (0.6.662) The llama.cpp of the dictation, its own: its build, where it runs, or that its model is not here. */
  async function showDictationEngine() {
    try {
      const said = await (await api('dictation')).json(),
        place = whereLine(said.engine);
      $('dictation-engine').textContent = said.installed ? said.engine?.build || '' : '';
      engineSaid(
        'dictation-said',
        said.installed
          ? [
              [said.model?.name, 'mono'],
              [place ? 'En marche ' + place : 'Arrêté : il démarre au clic sur le micro'],
              [said.engine?.error, 'warn'],
            ]
          : [['Pas encore installé : Paramètres › Axolithe › La dictée']],
      );
      engineWord(
        'dictation-engine-state',
        said.engine?.error ? 'Problème' : said.installed ? 'Installée' : 'Manquante',
        said.engine?.error ? 'problem' : said.installed ? 'fine' : 'off',
      );
    } catch {
      /* Said again at the next opening. */
    }
  }
  /** « Arrêter » of « Vos LLM » and of the page of a LLM : it leaves the card, the next message starts it again. */
  async function stopEngine() {
    if (state.operation) return;
    state.operation = true;
    updateControls();
    try {
      state.status = await (await api('stop', {})).json();
      $('config-error').hidden = true;
      notice('');
    } catch (error) {
      notice(error.message);
    } finally {
      state.operation = false;
      await refreshStatus();
    }
  }
  /** (0.6.661) What this computer is (the names of its cards): read once a session. */
  async function loadSystemInfo() {
    if (state.systemSession === state.settingsSession) return;
    state.systemSession = state.settingsSession;
    try {
      state.systemInfo = await (await api('system?brief=1')).json();
      state.paintGraphicsCards?.();
    } catch {
      /* Said again at the next opening. */
    }
  }
  /** « Libérer le GPU » (the thread, the Studio): the engine of the last generation lets the card go. */
  async function recoverGPU() {
    try {
      await api('tools/recover', {});
    } catch (error) {
      notice(error.message);
    }
    await refreshStatus();
  }
  return {
    holdGenerationSettings, ligneLlama, pythonSaid, engineControls, freeMemory, checkComponents, stopEngine, loadSystemInfo,
    recoverGPU,
  };
}
