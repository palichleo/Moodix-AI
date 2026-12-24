/**
 * Les LLM de cet ordinateur : ceux que le serveur connaît, celui du chat, celui dont la page est ouverte, leurs réglages.
 */
export const memoryOf = values => ({
  contextSize: values?.contextSize,
  // (`null` : « Automatique ».)
  maxOutputTokens: values?.maxOutputTokens ?? null,
  gpuLayers: values?.gpuLayers,
  // Les deux d'« Avancé » et la température, s'ils sont dits : absents, ils valent « auto » et rien n'en est envoyé.
  ...(values?.kvCache ? { kvCache: values.kvCache } : {}),
  ...(values?.mtp ? { mtp: values.mtp } : {}),
  ...(values?.temperature != null ? { temperature: values.temperature } : {}),
});
export const sameMemory = (one, other) => {
  const whole = values => JSON.stringify({ kvCache: 'auto', mtp: 'auto', temperature: 'auto', ...memoryOf(values) });
  return whole(one) === whole(other);
};

export function modelesLocaux(moodix) {
  const { $, state, node, api } = moodix;
  /**
   * (0.6.657) The page of a LLM (Paramètres › Moodix AI › ⚙ of its line): its name and its files (`modelDraft`, what is
   * in hand of them), its memory and its computing (its own, `state.llmDrafts`). The round of a line chooses the LLM of
   * the chat (the hidden select keeps the choice): opening the page of another changes nothing of it. (0.6.800) All of
   * it keeps itself (the parts « llm » and « llm-memory » of the settings): a round at once, a field once it is left.
   */
  function modelDraft() {
    return {
      id: state.modelEditId || '',
      page: state.llmPageId || '',
      name: $('llm-name').value,
      modelPath: $('model-path').value,
      projectorPath: $('projector-path').value,
    };
  }
  function modelEditorDirty() {
    return state.modelDraftBaseline !== undefined && JSON.stringify(modelDraft()) !== state.modelDraftBaseline;
  }
  function loadModelDraft(item) {
    state.llmPageId = item?.id || '';
    state.modelEditId = state.models.some(saved => saved.id === item?.id) ? item.id : '';
    $('llm-name').value = item?.name || '';
    $('model-path').value = item?.modelPath || '';
    $('projector-path').value = item?.projectorPath || '';
    $('llm-error').hidden = true;
    state.modelDraftBaseline = JSON.stringify(modelDraft());
  }
  /** Les fichiers de `item` sont-ils ceux que config.json lance ? */
  const estCeluiDuChat = item =>
    item.modelPath === (state.config.modelPath || '') && item.projectorPath === (state.config.projectorPath || '');
  function activeModel() {
    return (state.models || []).find(estCeluiDuChat);
  }
  /** The id the server gives a LLM: that of the LLM config.json runs for the line « current » (listed nowhere). */
  const llmServerId = item => (item?.id === 'current' ? state.llmActiveId || '' : item?.id || '');
  /** The memory and the computing of a LLM as the page shows them: changed and not saved, else its own. */
  function llmValues(item) {
    const id = llmServerId(item);
    return state.llmDrafts?.[id] ?? state.llmValues?.[id] ?? memoryOf(state.config);
  }
  /** The page of a LLM shows the one config.json runs (its memory is locked while it runs). */
  function llmPageIsActive() {
    const item = (state.detectedModels || []).find(entry => entry.id === state.llmPageId);
    return Boolean(item) && estCeluiDuChat(item);
  }
  /** Les LLM de l'ordinateur, dans le choix caché qui tient celui du chat (« detected-model »). */
  function offrirLesLLM() {
    for (const item of state.detectedModels) {
      const option = node('option', '', item.name);
      option.value = item.id;
      $('detected-model').append(option);
    }
  }
  function applyModelLibrary(library) {
    state.models = library.models || [];
    // (0.6.656) What each LLM holds of its own, what its file says, where the LLMs are searched.
    state.llmValues = library.settings || {};
    state.llmFacts = library.facts || {};
    state.llmCards = library.cards ?? null;
    state.llmActiveId = library.active || '';
    state.llmFolders = library.folders || null;
    state.llmDrafts = {};
    state.detectedModels = [
      ...state.models,
      ...(library.detected || []).filter(item => !state.models.some(saved => saved.id === item.id)),
    ];
    const current = activeModel() || {
      id: 'current',
      name: localModelName(),
      modelPath: state.config.modelPath || '',
      projectorPath: state.config.projectorPath || '',
    };
    if (
      current.modelPath &&
      !state.detectedModels.some(
        item => item.modelPath === current.modelPath && item.projectorPath === current.projectorPath,
      )
    )
      state.detectedModels.unshift(current);
    const select = $('detected-model');
    select.replaceChildren();
    if (!state.detectedModels.length) {
      const manual = node('option', '', 'Chemins manuels ci-dessous');
      manual.value = '';
      select.append(manual);
    }
    offrirLesLLM();
    // Aucun LLM choisi (rien encore, ou celui en usage retiré) : aucun rond, comme la saisie du Chat (« Aucun LLM »).
    const selected = state.detectedModels.find(
      item => item.modelPath === current.modelPath && item.projectorPath === current.projectorPath,
    );
    select.value = selected?.id || '';
    loadModelDraft(selected);
    $('model-paths').open = false;
    $('models-status').textContent = (library.errors || []).map(item => item.name + ' : ' + item.error).join('\n');
    $('models-status').hidden = !$('models-status').textContent;
    // (0.6.730) The folder of the LLMs opened in the explorer (POST /api/files/open); greyed with its reason while it is
    // not there. (0.6.790) An icon beside « Un fichier .gguf », its path in its bubble: it was a line of its own.
    if ($('llm-home-open')) {
      const home = state.llmFolders?.home || '',
        there = Boolean(home && state.llmFolders.there);
      $('llm-home-open').dataset.path = home;
      $('llm-home-open').setAttribute('aria-disabled', String(!there));
      $('llm-home-open').title = there
        ? 'Ouvrir le dossier des LLM : ' + home
        : 'Le dossier des LLM n’existe pas encore : il se crée au premier LLM que Moodix télécharge.';
    }
    moodix.renderLLMList();
  }
  /** The round of « Vos LLM » is on another LLM than the one config.json runs. */
  function llmChoiceChanged() {
    const chosen = (state.detectedModels || []).find(item => item.id === $('detected-model').value);
    return Boolean(chosen) && chosen.id !== 'current' && !estCeluiDuChat(chosen);
  }
  /** The name of the local model, as the top bar says it: the one given in « Vos LLM », else its file. */
  function localModelName() {
    const model = (state.models || []).find(item => item.modelPath === state.config?.modelPath);
    return (
      model?.name ||
      state.modelName ||
      (state.config?.modelPath ? state.config.modelPath.split(/[\\/]/).pop().replace(/\.gguf$/i, '') : 'Aucun LLM')
    );
  }
  /**
   * (22/12) « Vos LLM » lue d'avance, elle aussi : à la première ouverture des Paramètres, la liste arrivait après la page et
   * poussait tout ce qui est dessous. Ouverts entre-temps, ils la lisent eux-mêmes.
   */
  async function llmsAhead() {
    if (state.settingsSession) return;
    const library = await (await api('models')).json();
    if (!state.settingsSession) applyModelLibrary(library);
  }
  /** Un LLM de cet ordinateur que le serveur vient de donner au chat (`models/select`). */
  function prendreLeLLM(selected, id) {
    state.config = selected.config;
    state.modelName = selected.modelName;
    state.status = selected.status;
    state.llmActiveId = id;
  }
  return {
    modelDraft, modelEditorDirty, loadModelDraft, activeModel, llmServerId, llmValues, llmPageIsActive, applyModelLibrary,
    llmChoiceChanged, localModelName, llmsAhead, estCeluiDuChat, offrirLesLLM, prendreLeLLM,
  };
}
