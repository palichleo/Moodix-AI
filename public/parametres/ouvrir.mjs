/**
 * Les Paramètres ouverts et refermés, et ce qui y mène : un réglage trouvé, un compte à connecter, un fichier à localiser.
 */
import { cloudAmount } from '../cloud-spending.mjs';
import { generationPlace, namedCards } from '../graphics-cards.mjs';
import { isGreyed } from './moteurs.mjs';

export function ouvertureDesParametres(axolithe) {
  const {
    $, state, mediaDialog, api, notice, updateControls, ligneLlama, refreshTrash, applyModelLibrary, refreshHistory,
    openLLMPage, llmServerId, showPathEnds, keepSetting,
  } = axolithe;
  /** (21/12) Paramètres › Cloud, on the page of Exa, its key field ready (the free limit of Exa reached). */
  function openExaKey() {
    openSettings();
    axolithe.settingsTabs.select('cloud', { focus: true });
    void state.cloudUI?.open('exa', true);
  }
  /** (0.6.650) The amount spent this month on the cloud, at the right of its tab (cloud-spending.mjs). */
  async function showCloudAmount() {
    // (0.6.685) Read in the register of the cloud (GET /api/cloud, cloud-settings.mjs): « 0,00 $ » without any.
    if (state.cloudUI) await state.cloudUI.amount();
    else $('settings-cloud-amount').textContent = await cloudAmount();
  }
  /**
   * The Hugging Face token: kept by the server on this computer, never sent back to the page. (0.6.730) It is typed in
   * one place, its page in Paramètres › Cloud. (0.6.784, retour du 05/12) Nothing of it in the tab « Modèles » any
   * more: it is asked for when a download needs it (« Télécharger » of such a model leads to Cloud, Hugging Face lit).
   * A token saved or taken off there is said to the cards of the chat whose « Télécharger » waits for it
   * (missing-file.mjs), and to the pages of the models.
   */
  function tokenSaved(hasToken) {
    document.dispatchEvent(new CustomEvent('axolithe:token', { detail: { hasToken } }));
    void axolithe.workflowsUI.refresh({ settings: false }).catch(() => {});
  }
  /**
   * (0.6.800) The settings closed (Échap, a click beside them, a conversation opened from them): at once, nothing
   * asked, the field in hand kept. `after` runs once they are closed. (0.6.826) The window of a model saves what it
   * holds first, and says once what it cannot keep (native-workflow-ui.mjs, requestBack): no question there either.
   */
  function requestSettingsClose(after) {
    if (axolithe.workflowsUI.isEditing?.()) return axolithe.workflowsUI.requestBack(() => axolithe.settingsGuard.requestClose(after));
    return axolithe.settingsGuard.requestClose(after);
  }
  function openSettings() {
    if ($('settings').open) return;
    state.filePicker?.abort();
    axolithe.workflowsUI.cancelSettings();
    const session = (state.settingsSession = (state.settingsSession || 0) + 1);
    state.settingsLoading = true;
    state.settingsReady = false;
    state.environmentAsked = false;
    $('config-error').hidden = true;
    axolithe.settingsSearch.reset();
    if (mediaDialog.open) axolithe.assetsUI.closeWindow();
    axolithe.coquille.montrer();
    $('settings').scrollTop = 0;
    $('settings-body').scrollTop = 0;
    axolithe.settingsTabs.opened();
    updateControls();
    // (0.6.650) The amount of the month at the right of « Cloud », and the update of Axolithe at the bottom left: looked
    // for at the launch, and again here when the last look is ten minutes old.
    void showCloudAmount();
    state.miseAJour.ouverts();
    // (0.6.662) A llama.cpp more recent: a dot at the right of Application, its button on the line of the engines.
    void ligneLlama.chercher();
    // The bin of the history, read each time (0.6.103).
    void refreshTrash();
    // (0.6.452) The dictation: its model, a download under way, its settings.
    // (0.6.800) What the settings were still keeping when they closed is kept first: read before, they would show
    // what it was about to replace.
    const kept = axolithe.settingsAutosave.flush();
    void kept.then(() => axolithe.dictationUI.load());
    // (0.6.660) Ajouter un LLM: the LLM advised for this card, or none.
    void state.llmAdd?.load();
    Promise.all([
      kept.then(() => api('bootstrap')).then(response => response.json()),
      kept.then(() => axolithe.workflowsUI.refresh()),
      kept.then(() => api('models')).then(response => response.json()),
      // The APIs and the ChatGPT account: a failure leaves the rest of the settings.
      state.remoteUI?.load().catch(() => null),
    ])
      .then(([initial, , library]) => {
        if (session !== state.settingsSession || !$('settings').open) return;
        state.config = initial.config;
        state.modelName = initial.modelName || '';
        state.globalInstructions = initial.instructions || '';
        $('global-instructions').value = state.globalInstructions;
        applyModelLibrary(library);
        if (initial.preferences && !state.savingPreferences) {
          const historyChanged = state.saveHistory !== initial.preferences.saveHistory;
          state.saveHistory = initial.preferences.saveHistory;
          if (historyChanged) void refreshHistory().catch(error => notice(error.message));
          // Read after what was still being kept (kept, above): what the server holds now.
          axolithe.graphicsUI.load(initial.preferences.gpus);
        }
        $('engine-path').value = state.config.enginePath || '';
        axolithe.tokenControls.setValues(state.config);
        axolithe.computeControls.setValues(state.config);
        // What the fields of the generation hold now is what is kept (the part « generation » compares to it).
        state.generationKept = JSON.stringify(axolithe.workflowsUI.values());
        state.settingsReady = true;
        state.paintGraphicsCards?.();
        axolithe.settingsSearch.refresh();
      })
      .catch(error => {
        if (session !== state.settingsSession || !$('settings').open) return;
        $('config-error').textContent = error.message;
        $('config-error').hidden = false;
      })
      .finally(() => {
        if (session === state.settingsSession) {
          state.settingsLoading = false;
          updateControls();
        }
      });
  }
  /** Les Paramètres fermés : ce qui s'y lisait s'arrête, et le Studio relit ses outils. */
  function parametresFermes() {
    if ($('settings').open) return;
    state.studio?.invalidate?.({ tools: true });
    // (0.6.102) The Studio reads its tools at once and shows what changed (its settings of the last take stay for the rest),
    // where it waited to come on screen again: a workflow saved meanwhile, but also a folder, a model downloaded, an account.
    void state.studio?.workflowsSaved?.();
    state.settingsSession = (state.settingsSession || 0) + 1;
    state.settingsLoading = false;
    state.settingsReady = false;
    axolithe.settingsSearch.reset();
    state.filePicker?.abort();
    axolithe.workflowsUI.cancelSettings();
    updateControls();
  }
  /**
   * (0.6.652) « Ouvrir » on a place found: its tab, its sub-page, the place itself in sight, marked a moment and
   * given the focus. `data-settings-click`: a button that opens it (« Ajouter un LLM local » for a file .gguf);
   * `data-settings-target`: the element to show when the place is a part of a page.
   */
  function openFound({ item, line, panel }) {
    axolithe.settingsSearch.reset();
    // (0.6.731) A place of Paramètres › Cloud, whose pages are drawn from its accounts: shown by it (cloud-settings.mjs).
    if (item.dataset.settingsCloud) {
      axolithe.settingsTabs.select('cloud');
      void state.cloudUI?.reveal(item.dataset.settingsCloud);
      return;
    }
    const tab = panel?.dataset.settingsPanel,
      page = item.closest?.('[data-settings-page]')?.dataset.settingsPage || '';
    if (tab) axolithe.settingsTabs.select(tab);
    // La page « llm » est celle d'un LLM, rien n'y est écrit sans lui : celui déjà ouvert, sinon celui en usage ;
    // sans LLM local, « Ajouter un LLM ».
    if (page === 'llm') {
      const known = state.detectedModels || [],
        id = [state.llmPageId, $('detected-model').value].find(value => known.some(entry => entry.id === value));
      if (!openLLMPage(id ?? known[0]?.id)) return void axolithe.settingsPages.open(tab, 'ajout', { focus: true });
    } else if (tab && page) axolithe.settingsPages.open(tab, page);
    const click = item.dataset.settingsClick && $(item.dataset.settingsClick);
    if (click && !click.disabled) click.click();
    const target = (item.dataset.settingsTarget && $(item.dataset.settingsTarget)) || line;
    const place = target.closest?.('.settings-row, .set-line, .field-group, .models-file-row, .history-toggle') || target;
    place.scrollIntoView?.({ block: 'center' });
    place.classList.add('is-found');
    setTimeout(() => place.classList.remove('is-found'), 1600);
    // (0.6.771, relecture de l'interface) A setting made of buttons (Watermark, Grain, a choice in segments): the one
    // chosen gets the focus, as a field does. It went to the tab before, many Tab away from the place found.
    const control = target.matches?.('input, select, textarea, button')
      ? target
      : target.querySelector?.('input:not([type="hidden"]):not(:disabled), select, textarea') ||
        target.querySelector?.('[role="radio"][aria-checked="true"], [aria-pressed="true"]') ||
        target.querySelector?.('button:not(:disabled)');
    (control || $('settings-tab-' + tab))?.focus?.({ preventScroll: true });
  }
  /**
   * What the block of the cards shows depends on: the cards read (/api/system, once a session of the settings), where
   * the LLM in use runs (a service, a server at an address, or here with its « Où il tourne »), and whether the generation runs here by default (the table of the usages the settings read at
   * their opening, Paramètres › Modèles). Drawn again with them, while the settings are open.
   */
  function paintGraphicsCards() {
    if (!$('settings')?.open) return;
    const remote = state.status?.remote,
      active = (state.detectedModels || []).find(item => item.id === $('detected-model')?.value);
    axolithe.graphicsUI.show({
      cards: namedCards(state.systemInfo?.gpus),
      llm: {
        place: remote ? (remote.leaves === false ? 'address' : 'cloud') : 'local',
        gpuLayers: Number.isInteger(state.config?.gpuLayers) ? state.config.gpuLayers : 999,
        // The groups of cards enough for the LLM in use (/api/models).
        enough: active && llmServerId(active) === state.llmActiveId ? state.llmCards : null,
      },
      generation: { place: generationPlace(axolithe.workflowsUI.capabilities?.()) },
    });
  }
  /**
   * (0.6.784, règle du 05/12 : jamais une sous-page rangée sous une page où l'on n'est pas passé) Brought to the tab
   * Cloud from another tab: its list, the line of `id` (or what leads to it) lit, and `why` said above it.
   */
  function openCloudLit(id, why = '') {
    axolithe.settingsTabs.select('cloud');
    void state.cloudUI?.light(id, why);
  }
  /** « Localiser » un fichier, dans la fenêtre du système : le moteur, un modèle, son projecteur. */
  function ecouterLocaliser() {
    for (const button of document.querySelectorAll('[data-file-kind]'))
      button.onclick = async () => {
        if (state.operation || button.disabled || isGreyed(button) || !$('settings').open) return;
        const kind = button.dataset.fileKind,
          id = kind === 'engine' ? 'engine-path' : kind === 'model' ? 'model-path' : 'projector-path';
        const controller = new AbortController();
        state.filePicker = controller;
        state.operation = true;
        $('config-error').hidden = true;
        updateControls();
        try {
          const result = await (
            await api('files/choose', { kind, initialPath: $(id).value }, { signal: controller.signal })
          ).json();
          if (!controller.signal.aborted && $('settings').open && result.path) {
            $(id).value = result.path;
            showPathEnds();
            // (0.6.800) A file chosen is kept at once (once this choice is over, further down).
            void keepSetting(kind === 'engine' ? 'engine' : 'llm');
          }
        } catch (error) {
          if (!controller.signal.aborted && $('settings').open) {
            $('config-error').textContent = error.message;
            $('config-error').hidden = false;
          }
        } finally {
          if (state.filePicker === controller) {
            state.filePicker = null;
            state.operation = false;
            updateControls();
          }
        }
      };
  }
  return {
    openExaKey, tokenSaved, requestSettingsClose, openSettings, parametresFermes, openFound, paintGraphicsCards, openCloudLit,
    ecouterLocaliser,
  };
}
