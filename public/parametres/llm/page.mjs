/**
 * La page d'un LLM : son nom, ses fichiers, sa mémoire, son calcul, « Avancé ».
 */
import { computeNames } from '../../llm-lines.mjs';
import { memoryOf, sameMemory } from './modele.mjs';

/** « Avancé » de la page d'un LLM : deviner les mots suivants (MTP) et la mémoire de la conversation. */
const ADVANCED = [
  ['llm-mtp', 'mtp'],
  ['llm-kv', 'kvCache'],
];

export function pageDUnLLM(moodix) {
  const { $, state, llmServerId, llmValues, updateControls, loadModelDraft, estCeluiDuChat } = moodix;
  /** What the page of a LLM shows: its name, its files, its memory and its computing, what can be done there. */
  function paintLLMPage() {
    const item = (state.detectedModels || []).find(entry => entry.id === state.llmPageId),
      facts = state.llmFacts?.[llmServerId(item)];
    if ($('llm-page-title')) $('llm-page-title').textContent = item?.name || '';
    const values = llmValues(item);
    try {
      // Its scale of context ends at what this model takes (its facts).
      moodix.tokenControls.setValues({ ...values, contextMax: facts?.contextMax });
      moodix.computeControls.setValues(values);
      moodix.temperatureControl.setValues({ temperature: values.temperature, automatic: facts?.temperature });
      paintAdvanced(values, item);
    } catch {
      // Values the page cannot show (written by hand): those of the configuration.
      moodix.tokenControls.setValues(state.config);
      moodix.computeControls.setValues(state.config);
      moodix.temperatureControl.setValues({ temperature: state.config.temperature, automatic: facts?.temperature });
    }
    // (0.6.657) A model Moodix places itself (Qwen4): « Carte graphique (automatique) », not « tout ».
    const names = computeNames(Boolean(facts?.automatic));
    for (const choice of $('compute-segments')?.children ?? [])
      if (names[choice.dataset.value]) choice.textContent = names[choice.dataset.value];
    $('remove-llm').hidden = !item || item.id === 'current';
    updateControls();
  }
  /** The page of the LLM `id` opened (its line's icon Réglages). */
  function openLLMPage(id) {
    const item = (state.detectedModels || []).find(entry => entry.id === id);
    if (!item) return false;
    // (A field of the page left meanwhile is kept by its own part, before this one shows: nothing to ask.)
    if (state.llmPageId !== id) loadModelDraft(item);
    paintLLMPage();
    $('model-paths').open = true;
    moodix.settingsPages?.open?.('ai', 'llm', { focus: true });
    showPathEnds();
    return true;
  }
  /** The paths of the files at their end in their fields: the name of the file is what is read. */
  function showPathEnds() {
    for (const id of ['model-path', 'projector-path']) {
      const field = $(id);
      if (field && typeof field.scrollWidth === 'number') field.scrollLeft = field.scrollWidth;
    }
  }
  const advancedValues = () =>
    Object.fromEntries(
      ADVANCED.flatMap(([id, key]) => {
        const chosen = [...($(id)?.children ?? [])].find(one => one.getAttribute('aria-checked') === 'true');
        return chosen ? [[key, chosen.dataset.value]] : [];
      }),
    );
  function paintAdvanced(values, item) {
    const id = llmServerId(item),
      // (Sans tête pour deviner, « Toujours » est grisé, avec sa raison.)
      able = Boolean((state.models || []).find(one => one.id === id)?.mtp ?? item?.mtp);
    for (const [group, key] of ADVANCED) {
      const chosen = values?.[key] ?? 'auto';
      for (const one of $(group)?.children ?? []) {
        one.setAttribute('aria-checked', String(one.dataset.value === chosen));
        one.tabIndex = one.dataset.value === chosen ? 0 : -1;
        if (key !== 'mtp' || one.dataset.value !== 'always') continue;
        if (able) one.removeAttribute('aria-disabled');
        else one.setAttribute('aria-disabled', 'true');
        one.title = able
          ? 'Devine à chaque fois. Un défaut connu du moteur peut l’arrêter après une réponse vide.'
          : 'Ce modèle n’a pas de quoi deviner les mots suivants.';
      }
    }
  }
  for (const [group] of ADVANCED) {
    const pick = one => {
      if (!one || one.getAttribute('aria-disabled') === 'true') return;
      for (const other of $(group).children) {
        other.setAttribute('aria-checked', String(other === one));
        other.tabIndex = other === one ? 0 : -1;
      }
      keepLLMMemory();
    };
    $(group)?.addEventListener?.('click', event => pick(event.target.closest?.('button')));
    $(group)?.addEventListener?.('keydown', event => {
      const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      if (!by) return;
      event.preventDefault();
      const all = [...$(group).children].filter(one => one.getAttribute('aria-disabled') !== 'true'),
        next = all[(all.indexOf(event.target) + by + all.length) % all.length];
      next?.focus?.();
      pick(next);
    });
  }
  /** Its memory or its computing changed in the page: in hand for that LLM, until it is kept (keepLLMMemory). */
  function rememberLLMValues() {
    let values;
    try {
      values = { ...moodix.tokenControls.values(), ...moodix.computeControls.values(), ...advancedValues(), ...moodix.temperatureControl.values() };
    } catch (error) {
      // Said once the field is left (a number of layers that is none).
      return error;
    }
    const item = (state.detectedModels || []).find(entry => entry.id === state.llmPageId),
      id = llmServerId(item);
    if (!id) return;
    state.llmDrafts ??= {};
    // (Un changement peut être encore en route : revenir à la valeur d'avant doit alors partir aussi.)
    if (state.llmDrafts[id] || !sameMemory(values, state.llmValues?.[id] ?? memoryOf(state.config)))
      state.llmDrafts[id] = values;
  }
  /** A LLM refused: the round back on the one config.json runs, the page of a LLM as its name and files are kept. */
  function showKeptLLM() {
    const kept = (state.detectedModels || []).find(estCeluiDuChat);
    // (None runs: no round.)
    $('detected-model').value = kept ? kept.id : '';
    const item = (state.detectedModels || []).find(entry => entry.id === state.llmPageId);
    if (item) loadModelDraft(item);
    if (!$('settings').open) return;
    if (moodix.settingsPages?.page?.('ai') === 'llm') {
      paintLLMPage();
      showPathEnds();
    } else updateControls();
    moodix.renderLLMList();
  }
  /**
   * (0.6.800) The memory and the computing set in the page of a LLM, kept (the part « llm-memory »): a slider let go, a
   * choice of « Où il tourne », a number of layers once its field is left. One that is no number is said, and the page
   * shows what is kept again.
   */
  function keepLLMMemory() {
    const invalid = rememberLLMValues();
    if (!invalid) return void moodix.keepSetting('llm-memory');
    paintLLMPage();
    moodix.settingsRefused(invalid);
  }
  async function saveLLMMemory() {
    const llms = { ...(state.llmDrafts || {}) };
    // Those of the LLM in use go to its engine as well (the server puts them in config.json).
    await moodix.keepSettings({ llms });
    state.llmValues = { ...(state.llmValues || {}), ...llms };
    // What changed again while it was being kept stays in hand.
    for (const id of Object.keys(llms)) if (sameMemory(state.llmDrafts?.[id], llms[id])) delete state.llmDrafts[id];
  }
  /** The memory refused: what each LLM keeps, on its page again. */
  function showKeptLLMMemory() {
    state.llmDrafts = {};
    if ($('settings').open && moodix.settingsPages?.page?.('ai') === 'llm') paintLLMPage();
  }
  /** The same for a LLM, in its page when it is the one shown. */
  function llmRefused(error) {
    if (!$('settings').open || moodix.settingsPages?.page?.('ai') !== 'llm' || $('settings').dataset.tab !== 'ai')
      return moodix.settingsRefused(error);
    $('llm-error').textContent = error?.message || String(error);
    $('llm-error').hidden = false;
  }
  return {
    paintLLMPage, openLLMPage, showPathEnds, rememberLLMValues, showKeptLLM, keepLLMMemory, saveLLMMemory, showKeptLLMMemory,
    llmRefused,
  };
}
