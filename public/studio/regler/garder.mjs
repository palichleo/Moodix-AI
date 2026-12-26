/**
 * « Garder ces réglages » : ce qui s’enregistre pour un modèle, et ce qui revient avec lui.
 */
import { MAX_STYLES } from '../mots.mjs';
import { fineValue, freeStrength, keptSettings } from '../reglages.mjs';
import { canonical, leaf, sizeChoices, sizeKey } from '../valeurs.mjs';

export function garder(studio) {
  const {
    etat, $, api, notice, drafts, loraChoice, changedSince, shownSizes, goneLoras, button, locked, current,
  } = studio;
  let saveButton = null;
  let savedJust = null;
  // The model each mode showed last: another one, and the blocks of the images say so for a
  // moment (axolithe-design.md 21).
  const shownModel = {};
  // « Enregistrer »: the modes whose model showed its saved settings already, what each model
  // showed first (compared with, until it is saved), the floppy disk drawn, and the last saving.
  const presetShown = {},
    baselines = {};
  /**
   * What « Enregistrer » keeps for a model (axolithe-design.md 7; 7 bis 1): its length, its format
   * and size, its seed, its LoRAs and their strength, as the Studio has them now. Only what the
   * workflow leaves free: a value « Fixe » in Configuration › Workflows is neither kept nor given
   * back (no bar of length, of size or seed is offered for it; its LoRAs keep their switch and
   * strength).
   */
  function snapshot(workflow) {
    const draft = drafts[etat.mode],
      values = {};
    if (workflow.lengths?.seconds.length) values.length = draft[etat.extending ? 'extension' : 'length'];
    if (workflow.limits && workflow.direct && !etat.extending && draft.size)
      Object.assign(values, { format: draft.format, size: draft.size });
    if (workflow.seeded) values.seed = draft.seed.trim();
    if (workflow.styled && etat.mode !== 'audio' && !etat.extending)
      values.styles = draft.styles.filter(style => style.name).map(({ name, strength }) => ({ name, strength }));
    const loras = {};
    for (const lora of workflow.loras ?? []) {
      const free = freeStrength(lora);
      if (!lora.assistant && !free) continue;
      const choice = loraChoice(workflow, lora),
        entry = {};
      if (lora.assistant) entry.on = choice.on;
      if (free) entry.strength = choice.strength;
      loras[lora.id] = entry;
    }
    if (Object.keys(loras).length) values.loras = loras;
    const sound = workflow.settings.find(setting => setting.key === 'seconds' && setting.type === 'number');
    if (sound && !workflow.lengths) {
      const value = Number(draft.settings[workflow.id]?.seconds ?? sound.default);
      if (value > 0) values.settings = { seconds: value };
    }
    // Its settings on a bar (« Débruitage »), once set here: kept whatever the inputs of the moment.
    for (const setting of keptSettings(workflow)) {
      const value = draft.settings[workflow.id]?.[setting.key];
      if (value !== undefined && value !== '') (values.settings ??= {})[setting.key] = fineValue(setting, value);
    }
    return values;
  }
  /** Gives a model its saved settings back: those its workflow leaves free, as they still fit. */
  function applyPreset(workflow) {
    const saved = etat.info?.presets?.[workflow.id],
      draft = drafts[etat.mode];
    if (!saved || etat.extending) return;
    // (0.6.102) What was changed in Paramètres › Workflows since it was saved is the workflow's now.
    const newer = changedSince(workflow, saved.savedAt);
    const lengths = workflow.lengths?.seconds ?? [];
    if (Number.isFinite(saved.length) && lengths.length && !newer('frames'))
      draft.length = lengths.reduce((best, value) =>
        Math.abs(value - saved.length) < Math.abs(best - saved.length) ? value : best,
      );
    if (saved.format && saved.size && workflow.limits && workflow.direct && !['width', 'height'].some(newer)) {
      // (0.6.518) Among the sizes of its list, as before, or those of its named resolutions now (« ··· »): kept
      // as it was saved, no named resolution in hand (it is not carried to another model).
      const { sizes } = sizeChoices(workflow, saved.format, 0),
        named = shownSizes(workflow, saved.format, null).filter(item => !item.off);
      if ([...sizes, ...named].some(size => sizeKey(size) === saved.size))
        Object.assign(draft, { format: saved.format, size: saved.size, resolution: null });
    }
    if (typeof saved.seed === 'string' && workflow.seeded && !newer('seed')) draft.seed = saved.seed;
    if (Array.isArray(saved.styles) && workflow.styled && etat.mode !== 'audio') {
      draft.styles = saved.styles
        .filter(style => etat.info.styles.includes(style.name))
        .slice(0, MAX_STYLES)
        .map(({ name, strength }) => ({ name, strength }));
      // Un LoRA gardé dont le fichier n'est plus là : dit, jamais retiré en silence.
      const gone = saved.styles.filter(style => !etat.info.styles.includes(style.name)).map(style => leaf(style.name));
      if (gone.length) notice(goneLoras(gone, 'vos réglages gardés'));
    }
    for (const lora of workflow.loras ?? []) {
      const entry = saved.loras?.[lora.id];
      if (!entry || newer('lora:' + lora.id)) continue;
      const choice = loraChoice(workflow, lora);
      if (lora.assistant && typeof entry.on === 'boolean') choice.on = entry.on;
      if (freeStrength(lora) && Number.isFinite(entry.strength)) choice.strength = entry.strength;
      // Within the bounds the workflow gives today.
      loraChoice(workflow, lora);
    }
    const sound = workflow.settings.find(setting => setting.key === 'seconds' && setting.type === 'number');
    if (sound && Number(saved.settings?.seconds) > 0 && !newer('seconds'))
      (draft.settings[workflow.id] ??= {}).seconds = Math.min(
        Number(sound.max ?? Infinity),
        Math.max(Number(sound.min ?? 0), saved.settings.seconds),
      );
    // Within the bounds the workflow gives today.
    for (const setting of keptSettings(workflow))
      if (Number.isFinite(saved.settings?.[setting.key]) && !newer(setting.key))
        (draft.settings[workflow.id] ??= {})[setting.key] = fineValue(setting, saved.settings[setting.key]);
  }
  /** « Garder ces réglages » : le modèle les retrouvera chaque fois qu'il sera choisi (paintSave dit ce qu'il en est). */
  function saveButtonFor(workflow) {
    const keep = button('studio-save', 'Garder ces réglages', () => void savePreset(workflow));
    keep.dataset.workflow = workflow.id;
    keep.dataset.state = 'still';
    keep.disabled = locked();
    saveButton = keep;
    return keep;
  }
  /** Le bouton dit si les réglages ont changé depuis qu'ils sont gardés (ou montrés), et quand ils viennent de l'être. */
  function paintSave() {
    const disk = saveButton,
      workflow = current();
    if (!disk || !workflow || disk.dataset.workflow !== workflow.id) return;
    const saved = etat.info?.presets?.[workflow.id],
      { savedAt, ...values } = saved ?? {},
      against = saved ? canonical(values) : baselines[workflow.id],
      changed = against !== undefined && canonical(snapshot(workflow)) !== against,
      done = savedJust?.id === workflow.id && Date.now() < savedJust.until;
    disk.dataset.state = done ? 'saved' : changed ? 'changed' : 'still';
    disk.children[0].textContent = done || (saved && !changed) ? 'Réglages gardés' : 'Garder ces réglages';
    disk.title = done
      ? 'Réglages enregistrés pour ' + workflow.name
      : changed
        ? 'Enregistrer ces réglages pour ' + workflow.name + ' : ils reviendront chaque fois que vous le choisirez, et ses LoRA iront aussi avec les créations demandées dans le Chat'
        : saved
          ? 'Réglages de ' + workflow.name + ' enregistrés · ils reviennent chaque fois que vous le choisissez ; ses LoRA vont aussi avec les créations demandées dans le Chat'
          : 'Enregistrer ces réglages pour ' + workflow.name;
    disk.setAttribute('aria-label', disk.title);
  }
  /** Keeps the settings of the model on the server, apart from its workflow, in place of the last. */
  async function savePreset(workflow) {
    if (locked()) return;
    const values = snapshot(workflow);
    try {
      const answer = await (await api('studio/preset', { workflow: workflow.id, preset: values })).json();
      (etat.info.presets ??= {})[workflow.id] = answer.preset ?? values;
      savedJust = { id: workflow.id, until: Date.now() + 1600 };
      paintSave();
      setTimeout(paintSave, 1650);
      const said = $('live-status');
      if (said) said.textContent = 'Réglages enregistrés pour ' + workflow.name + '.';
    } catch (error) {
      notice(error.message);
    }
  }
  return { shownModel, presetShown, baselines, snapshot, applyPreset, saveButtonFor, paintSave };
}
