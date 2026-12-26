/**
 * Un LLM ajouté, retiré, renommé ou choisi : gardé par le serveur.
 */
export function llmGardes(axolithe) {
  const {
    $, state, api, notice, demander, updateControls, applyModelLibrary, showLLMLine, keepSetting, refreshStatus, modelDraft,
    modelEditorDirty, llmServerId, loadModelDraft, renderLLMList, paintLLMPage, estCeluiDuChat, offrirLesLLM,
    prendreLeLLM,
  } = axolithe;
  /**
   * (0.6.790) « Un fichier .gguf » (Ajouter un LLM): the window of the system at once, on the folder of the LLMs. The
   * file chosen is a LLM of the list as soon as it is chosen (POST /api/models/locate: its projector found beside it,
   * its name from its file), shown in « Vos LLM », its line marked; already there, its line is shown and nothing
   * changes; nothing chosen, nothing happens. What refuses the file is said under the row. Before, the click opened a
   * page « Nouveau LLM » to fill, and the LLM was in the list only after « Enregistrer ».
   *
   * (0.6.824) Nothing is asked (it asked « Abandonner les modifications de ce LLM ? »): what the settings were keeping
   * is kept first (the name of a LLM just left), as before a LLM is taken off the list. The first LLM of this computer
   * becomes the one of the chat (nothing runs yet: nothing starts); with one already there, its round chooses it.
   */
  async function addLLM() {
    const held = () => $('add-llm').disabled || state.operation || !$('settings').open;
    if (held() || state.llmLocating) return;
    state.llmLocating = true;
    // What was being kept first: the server takes one change at a time.
    await axolithe.settingsAutosave.flush().finally(() => (state.llmLocating = false));
    if (held()) return;
    const session = state.settingsSession,
      controller = new AbortController(),
      said = $('llm-add-status'),
      here = () => !controller.signal.aborted && session === state.settingsSession && $('settings').open;
    state.filePicker = controller;
    state.operation = true;
    said.hidden = true;
    updateControls();
    let shown = '',
      first = false;
    try {
      const signal = controller.signal,
        chosen = await (await api('files/choose', { kind: 'model', initialPath: '' }, { signal })).json();
      if (!here() || !chosen.path) return;
      const located = await (await api('models/locate', { path: chosen.path })).json();
      state.models = located.models;
      const library = await (await api('models')).json();
      if (!here()) return;
      // What was set for the others and not saved yet stays, and the round chosen.
      const kept = state.llmDrafts,
        round = $('detected-model').value;
      applyModelLibrary(library);
      state.llmDrafts = kept || {};
      if (round && state.detectedModels.some(item => item.id === round)) $('detected-model').value = round;
      // (0.6.824) No LLM was configured: this one is the one of the chat, kept as its round would keep it.
      if (!state.config.modelPath && state.detectedModels.some(item => item.id === located.profile.id)) {
        $('detected-model').value = located.profile.id;
        first = true;
      }
      axolithe.settingsSearch.refresh();
      shown = 'local:' + located.profile.id;
    } catch (error) {
      if (here()) {
        said.textContent = error.message;
        said.hidden = false;
      }
    } finally {
      if (state.filePicker === controller) state.filePicker = null;
      state.operation = false;
      updateControls();
      if (shown) showLLMLine(shown);
      if (first) void keepSetting('llm');
      // Greyed while the window of the system was open, the row lost the focus: given back.
      else if (here() && axolithe.settingsPages.page('ai') === 'ajout') $('add-llm').focus({ preventScroll: true });
    }
  }
  /** Takes a LLM off the list (`id`: the LLM of the page open, else that line); its files stay. */
  async function removeLLM(id = state.llmPageId) {
    if (typeof id !== 'string') id = state.llmPageId;
    if ($('remove-llm').disabled || state.operation || !id || id === 'current') return;
    const item = state.detectedModels.find(item => item.id === id);
    if (!item) return;
    const actif = item.modelPath === state.config.modelPath ? ' Le modèle actif sera arrêté.' : '';
    if (!(await demander(`Retirer « ${item.name} » de la liste ?`, { mots: 'Les fichiers sont conservés.' + actif, oui: 'Retirer' }))) return;
    // (La page a continué sous la question.)
    if (state.operation || !state.detectedModels.some(one => one.id === id)) return;
    // What was being kept first: the server takes one change at a time.
    await axolithe.settingsAutosave.flush();
    const session = state.settingsSession;
    state.operation = true;
    updateControls();
    try {
      const result = await (await api('models/remove', { id: item.id })).json();
      state.config = result.config;
      state.modelName = result.modelName;
      state.status = result.status;
      state.models = result.models;
      if (session === state.settingsSession && $('settings').open) {
        // The list as the server says it now; what each LLM holds of its own, as it was.
        applyModelLibrary({
          ...result,
          settings: state.llmValues,
          facts: state.llmFacts,
          folders: state.llmFolders,
          active: result.config?.modelPath ? state.llmActiveId : '',
        });
        axolithe.settingsSearch.refresh();
        axolithe.settingsPages?.open?.('ai', '', { focus: true });
      }
      axolithe.contextMeter.schedule();
    } catch (error) {
      notice(error.message);
    } finally {
      state.operation = false;
      await refreshStatus();
    }
  }
  /**
   * (0.6.800) The LLMs keep themselves (the part « llm » of the settings): the name and the files edited in the page of
   * a LLM, then the LLM chosen by its round made the one of the chat. Throws what stops it. (0.6.824) A LLM is added by
   * its file alone (addLLM, POST /api/models/locate): the page « Nouveau LLM » that this kept is gone.
   */
  async function saveLLM() {
    const session = state.settingsSession,
      draft = modelDraft(),
      edited = modelEditorDirty();
    if (edited && !draft.name.trim()) throw Error('Indiquez un nom.');
    $('llm-error').hidden = true;
    let chosenId = $('detected-model').value,
      profile = null;
    if (edited) {
      const result = await (
        await api('models/add', {
          ...(draft.id ? { id: draft.id } : {}),
          name: draft.name,
          modelPath: draft.modelPath,
          projectorPath: draft.projectorPath,
        })
      ).json();
      profile = result.profile;
      state.models = result.models;
      const before = draft.page,
        beforeId = before ? llmServerId({ id: before }) : '';
      // Its own memory follows it under its new id (its files changed).
      state.llmDrafts ??= {};
      if (beforeId && beforeId !== profile.id && state.llmDrafts[beforeId]) {
        state.llmDrafts[profile.id] = state.llmDrafts[beforeId];
        delete state.llmDrafts[beforeId];
      }
      // What it was kept at too: the page showed the default values after its vision file was added.
      if (beforeId && beforeId !== profile.id && state.llmValues?.[beforeId])
        state.llmValues[profile.id] = state.llmValues[beforeId];
      if (before && before === chosenId) chosenId = profile.id;
      if (session === state.settingsSession && $('settings').open) {
        state.detectedModels = [
          profile,
          ...state.detectedModels.filter(item => item.id !== before && item.id !== profile.id),
        ];
        const select = $('detected-model');
        select.replaceChildren();
        offrirLesLLM();
        select.value = chosenId;
        // Its page (unless another one was opened meanwhile) holds what is kept now; what was typed in it since
        // stays in hand.
        const now = modelDraft();
        if (now.id === draft.id && now.page === draft.page) {
          loadModelDraft(profile);
          for (const [id, key] of [
            ['llm-name', 'name'],
            ['model-path', 'modelPath'],
            ['projector-path', 'projectorPath'],
          ])
            if (now[key] !== draft[key]) $(id).value = now[key];
        }
      }
    }
    const chosen = (state.detectedModels || []).find(item => item.id === chosenId);
    if (chosen && chosen.id !== 'current' && !estCeluiDuChat(chosen)) {
      // The model may stop and start again: the settings wait for it.
      state.operation = true;
      updateControls();
      try {
        // A LLM found in a folder is saved first, as its round chose it.
        if (!state.models.some(item => item.id === chosen.id))
          state.models = (
            await (
              await api('models/add', {
                name: chosen.name,
                modelPath: chosen.modelPath,
                projectorPath: chosen.projectorPath,
              })
            ).json()
          ).models;
        const selected = await (await api('models/select', { id: chosen.id })).json();
        prendreLeLLM(selected, chosen.id);
        if (selected.warning || selected.status?.state === 'error')
          throw Error(selected.warning || selected.status.error || 'Le modèle n’a pas démarré.');
      } finally {
        state.operation = false;
        await refreshStatus();
      }
    } else if (profile && chosen?.id === profile.id) state.modelName = profile.name;
    if (session === state.settingsSession && $('settings').open) {
      $('models-status').hidden = true;
      renderLLMList();
      // The page of a LLM just renamed: its name in its title.
      if (profile) paintLLMPage();
      axolithe.settingsSearch.refresh();
    }
    axolithe.contextMeter.schedule();
    // Its memory in hand, which followed it under its new id, kept under it now.
    if (Object.keys(state.llmDrafts || {}).length) void axolithe.settingsAutosave.schedule('llm-memory');
  }
  return { addLLM, removeLLM, saveLLM };
}
