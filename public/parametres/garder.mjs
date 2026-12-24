/**
 * Les Paramètres s'enregistrent seuls (settings-autosave.mjs) : leurs parties, un refus dit, le champ en main gardé en partant.
 */
export function reglagesGardes(moodix) {
  const {
    $, state, api, notice, activeModel, keepLLMMemory, llmChoiceChanged, modelEditorDirty, showKeptLLM, llmRefused,
    saveLLMMemory, showKeptLLMMemory,
  } = moodix;
  /**
   * (0.6.800) One part of what POST /api/settings keeps (`config`, `instructions`, `generation`, `llms`): the server
   * leaves the rest as it is. What it keeps now is what the page holds.
   */
  async function keepSettings(part) {
    const saved = await (await api('settings', part)).json();
    state.config = saved.config;
    state.generation = saved.generation;
    if (typeof saved.instructions === 'string') state.globalInstructions = saved.instructions;
    state.modelName = activeModel()?.name || state.modelName || '';
    moodix.contextMeter.schedule();
    return saved;
  }
  /** The part `name` of the settings kept now (settings-autosave.mjs). Before they are read, nothing is in hand. */
  function keepSetting(name) {
    return state.settingsReady ? moodix.settingsAutosave.schedule(name) : Promise.resolve(false);
  }
  /**
   * A setting refused (out of its bounds, a path that is none, the server busy): said in the notice of the settings,
   * which lie over the one of the page; in the one of the page once they are closed. Its part is back to what is kept.
   */
  function settingsRefused(error) {
    const message = error?.message || String(error);
    if (!$('settings').open) return void notice(message);
    $('config-error').textContent = message;
    $('config-error').hidden = false;
    $('config-error').scrollIntoView?.({ block: 'nearest' });
  }
  /** The field in hand, kept: no `change` comes from a field that goes with its window. */
  function keepFieldInHand() {
    const name = moodix.settingsFields.focused();
    if (name === 'llm-memory') keepLLMMemory();
    else if (name) void keepSetting(name);
  }
  /** What the settings hold in hand, kept, then what waited to be: before a restart, an update, Moodix closed. */
  function settingsKept() {
    if ($('settings').open) keepFieldInHand();
    return moodix.settingsAutosave.flush();
  }
  /**
   * (0.6.800) What the settings keep, part by part (settings-autosave.mjs), each by the route that kept it at
   * « Enregistrer ». The server refuses as before what cannot change now (a creation or an answer under way, the model
   * running), and the page greys it before (updateControls): refused all the same, a part goes back to what is kept.
   */
  function partiesDesParametres() {
    moodix.settingsAutosave.part('instructions', {
      dirty: () => $('global-instructions').value !== (state.globalInstructions || ''),
      async save() {
        const sent = $('global-instructions').value;
        await keepSettings({ instructions: sent });
        // As the server keeps them, unless more was typed meanwhile.
        if ($('global-instructions').value === sent) $('global-instructions').value = state.globalInstructions || '';
      },
      revert() {
        $('global-instructions').value = state.globalInstructions || '';
      },
    });
    moodix.settingsAutosave.part('engine', {
      dirty: () => $('engine-path').value.trim() !== (state.config.enginePath || ''),
      async save() {
        const sent = $('engine-path').value;
        // Le moteur seul : le modèle choisi dans une autre fenêtre reste ce qu'il y est devenu.
        await keepSettings({ config: { enginePath: sent } });
        if ($('engine-path').value === sent) $('engine-path').value = state.config.enginePath || '';
      },
      revert() {
        $('engine-path').value = state.config.enginePath || '';
      },
    });
    moodix.settingsAutosave.part('generation', {
      dirty: () => JSON.stringify(moodix.workflowsUI.values()) !== state.generationKept,
      async save() {
        const sent = JSON.stringify(moodix.workflowsUI.values()),
          before = JSON.parse(state.generationKept || '{}'),
          // Ce qui a changé ici, seul : un dossier changé dans une autre fenêtre reste ce qu'il y est devenu.
          changed = Object.entries(JSON.parse(sent)).filter(([key, value]) => before[key] !== value),
          saved = await keepSettings({ generation: Object.fromEntries(changed) });
        state.generationKept = sent;
        // Its fields as the server keeps them (a path without its quotes), unless one changed meanwhile.
        if (!$('settings').open || JSON.stringify(moodix.workflowsUI.values()) !== sent) return;
        moodix.workflowsUI.saved(saved);
        state.generationKept = JSON.stringify(moodix.workflowsUI.values());
      },
      revert() {
        moodix.workflowsUI.saved({ generation: state.generation });
        state.generationKept = JSON.stringify(moodix.workflowsUI.values());
      },
    });
    moodix.settingsAutosave.part('llm', {
      dirty: () => llmChoiceChanged() || modelEditorDirty(),
      save: moodix.saveLLM,
      revert: showKeptLLM,
      say: llmRefused,
    });
    moodix.settingsAutosave.part('llm-memory', {
      dirty: () => Object.keys(state.llmDrafts || {}).length > 0,
      save: saveLLMMemory,
      revert: showKeptLLMMemory,
    });
    // The room and the watermark (Interface, Génération), with the other preferences.
    moodix.settingsAutosave.part('room', {
      dirty: () => moodix.interfaceUI.dirty(),
      save: () => moodix.interfaceUI.save(),
      revert: () => moodix.interfaceUI.revert(),
    });
    // (0.6.452) The language and the words of the dictation; its microphone, in this browser.
    moodix.settingsAutosave.part('dictation', {
      dirty: () => moodix.dictationUI.dirty(),
      save: () => moodix.dictationUI.save(),
      revert: () => moodix.dictationUI.revert(),
    });
    // Where each engine runs (Application › Cartes graphiques), with the other preferences: kept during a creation too.
    moodix.settingsAutosave.part('gpus', {
      dirty: () => moodix.graphicsUI.dirty(),
      save: () => moodix.graphicsUI.save(),
      revert: () => moodix.graphicsUI.revert(),
    });
  }
  return { keepSettings, keepSetting, settingsRefused, keepFieldInHand, settingsKept, partiesDesParametres };
}
