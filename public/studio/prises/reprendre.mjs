/**
 * Une prise reprise : ses réglages, ses images et son modèle reviennent dans le panneau.
 */
import { cameraKept } from '../../camera-gesture.mjs';
import { angleAlone } from '../../camera.mjs';
import { nearestFormat } from '../../formats.mjs';
import { layoutCaption } from '../../layout-boxes.mjs';
import { KIND, MAX_STYLES } from '../mots.mjs';
import { fineSetting, fineValue, settingRead } from '../reglages.mjs';
import { leaf, mediaOf, sizeKey } from '../valeurs.mjs';

export function reprendreUnePrise(studio) {
  const {
    etat, assets, measured, outputSource, modelsOf, drafts, boxes, ecritDans, presetShown, changedSince, startSize,
    lengthOfRecord, loraChoice,
  } = studio;
  /**
   * A reference of the project (an image or a clip of the disk, « #ref1 ») as a creation: what the
   * screen shows and what the actions and a continuation take as their source (`outputSource`).
   * `sheet`: what Axolithe wrote in the file, when it made it; `name`, `width`, `height`: what is known
   * of it when the page has not its reference at hand.
   */
  function resourceRecord(resource, kind, { sheet = null, name = '', width, height } = {}) {
    const wide = resource.width ?? width,
      high = resource.height ?? height;
    return {
      id: 'file:' + resource.id,
      external: true,
      resource: resource.id,
      mediaType: kind,
      prompt: String(sheet?.prompt ?? ''),
      // How it is named where a clip continued is named (« Suite de la vidéo : view.mp4 »).
      name: resource.name || name || '',
      workflowId: sheet?.workflowId,
      workflowName: sheet?.workflowName,
      parameters: sheet?.parameters ?? (wide > 0 && high > 0 ? { width: wide, height: high } : {}),
      outputs: [{ originalUrl: resource.originalUrl || resource.previewUrl || '', thumbUrl: resource.previewUrl || '', width: wide, height: high }],
    };
  }
  /** A take of the project as an input of the Studio (its picture, its name, its size). */
  function creationInput(record, index = record.outputIndex ?? 0) {
    const output = { ...record.outputs[index], ...measured.get(record.id) };
    return {
      source: outputSource({ ...record, outputIndex: index }),
      preview: output.thumbUrl || output.originalUrl,
      name: layoutCaption(record.prompt) || KIND[mediaOf(record)] || 'Création',
      width: output.width ?? record.parameters?.width,
      height: output.height ?? record.parameters?.height,
    };
  }
  /**
   * (0.6.767) The model of this mode that made a take, or null. A CLOUD take keeps the id of its model in its sheet
   * (`parameters.cloud.modelId`, « cloud:seedance-2-0-mini »), its `workflowId` being another (« cloud-seedance-… »):
   * reopened, it put the first model of the list in hand (RAPPORT-STUDIO, 05/12).
   */
  function madeWith(target, record) {
    const id = record?.parameters?.cloud?.modelId ?? record?.workflowId;
    return modelsOf(target).find(item => item.id === id) ?? null;
  }
  /**
   * The Studio as it was to make a take (16/11): its model, its prompt, its format and size, its
   * length, its settings, its LoRAs and its inputs, in the draft of its mode. Not its seed, drawn
   * again, unless the user had named it (`seed_given`) or the take is looked at for what made it
   * (`exactSeed`: inspect). An input that is no longer there (a take
   * deleted or gone to another project, a reference erased) leaves its case empty, and a LoRA of
   * the user whose file left its folder is not put back: how many inputs (`lost`) and which LoRAs
   * (`gone`, by their files) are returned, for the Studio to say so.
   */
  function adopt(record, { exactSeed = false } = {}) {
    const target = mediaOf(record),
      draft = drafts[target],
      made = record.parameters ?? {},
      workflow = madeWith(target, record),
      gone = [];
    // (0.6.211) With the camera it was made with (none: none): its prompt is kept without the sentence added.
    Object.assign(draft, { prompt: String(record.prompt ?? ''), before: null, inputs: {}, extension: null, camera: cameraKept(made) });
    // (22/12) Shown from another angle with nothing written: nothing was.
    if (angleAlone(draft.prompt, draft.camera)) draft.prompt = '';
    // (0.6.477) With the boxes it was made with, its prompt their caption (layout-editor.mjs).
    boxes.adopt(draft, record);
    if (!workflow) {
      etat.poses[target] = ecritDans(draft);
      return { lost: 0, gone };
    }
    // The LoRAs of the user are of one family of models: those of the family left wait for its return.
    const family = modelsOf(target).find(item => item.id === draft.workflow)?.family;
    if (family !== undefined && family !== workflow.family) {
      draft.shelved[family] = draft.styles;
      draft.styles = draft.shelved[workflow.family] ?? [];
    }
    draft.workflow = workflow.id;
    // Its saved settings (« Enregistrer ») do not come over those of the take.
    presetShown[target] = true;
    // (0.6.102) « Le plus récent des deux »: what was changed in Paramètres › Workflows since this
    // take (a policy, a value) is shown as the workflow has it now, the rest as the take had it. Not for
    // a take looked at to see what made it (`exactSeed`: inspect), which shows it all as it was.
    const newer = exactSeed ? () => false : changedSince(workflow, record.createdAt);
    // Jamais son seed : reprendre une prise en fait une autre (Léo, 22/12). Il se lit dans ses Infos.
    draft.seed = '';
    if (workflow.limits && ['width', 'height', 'stage', 'profiles'].some(newer)) startSize(workflow, draft);
    else if (workflow.limits && made.width > 0 && made.height > 0) {
      // Of a ratio no format is close to (1280 × 800 asked in the Chat), the nearest format (0.6.92):
      // left as they were, the format and the size shown were those of the take before.
      const format = nearestFormat(made.width, made.height);
      // (0.6.518) Its size as it was. No named resolution in hand: none was chosen here (a cran clicked is kept from
      // one model to another, a size put back is not); its cran is lit when it is one (resolutionMenu).
      if (format)
        Object.assign(draft, { format: format.id, size: sizeKey(made), formatChosen: true, resolution: null });
    }
    const lengths = workflow.lengths?.seconds ?? [],
      // The whole clip; of a continuation, what it added to the clip it started from.
      length = lengthOfRecord(record, Boolean(studio.sourceOf(record)));
    if (lengths.length && newer('frames')) draft.length = null;
    else if (lengths.length && length > 0)
      draft.length = lengths.reduce((best, value) => (Math.abs(value - length) < Math.abs(best - length) ? value : best));
    // The roles of its inputs, as its record names them (those of the family: « img2img »).
    const given = (Array.isArray(made.references) ? made.references : []).map(ref => ref?.role);
    for (const setting of workflow.settings ?? []) {
      // Changed since in Paramètres: its value now (a default, a value « Fixe »).
      if (newer(setting.key)) {
        delete draft.settings[workflow.id]?.[setting.key];
        continue;
      }
      if (made[setting.key] === undefined || made[setting.key] === null) continue;
      // Read only with an input the take did not have (an image made from nothing says a denoise
      // of 1, which is no setting): the Studio keeps the one it has.
      if (!settingRead(setting, given)) continue;
      (draft.settings[workflow.id] ??= {})[setting.key] = fineSetting(setting)
        ? fineValue(setting, made[setting.key])
        : made[setting.key];
      if (setting.key === 'lyrics') draft.lyrics = Boolean(made[setting.key]);
    }
    // The LoRAs of its workflow as it had them: on with their strength, the others off.
    if (Array.isArray(made.loras) && workflow.loras?.length) {
      const chosen = new Map(made.loras.map(item => [item.id, item.strength]));
      for (const item of workflow.loras) {
        // Changed since in Paramètres: as the workflow has it now.
        if (newer('lora:' + item.id)) {
          delete draft.workflowLoras[workflow.id]?.[item.id];
          continue;
        }
        const choice = loraChoice(workflow, item, draft);
        choice.on = chosen.has(item.id) || !item.assistant;
        if (chosen.has(item.id) && Number.isFinite(chosen.get(item.id))) choice.strength = chosen.get(item.id);
        loraChoice(workflow, item, draft);
      }
    }
    // Those of the user, which are still in their folder; the others are named to the user.
    if (workflow.styled && target !== 'audio') {
      const had = (Array.isArray(made.styles) ? made.styles : []).filter(style => style?.name);
      draft.styles = had
        .filter(style => (etat.info.styles ?? []).includes(style.name))
        .slice(0, MAX_STYLES)
        .map(({ name, strength }) => ({ name, strength }));
      gone.push(...had.filter(style => !(etat.info.styles ?? []).includes(style.name)).map(style => leaf(style.name)));
    }
    // Its inputs, each in the case of its role, in their order.
    let lost = 0;
    const counts = {};
    for (const ref of Array.isArray(made.references) ? made.references : []) {
      // The role as the Studio names it: said by the workflow (`inputs`), else read from its name.
      const named = workflow.inputs?.[ref.role] ?? (ref.role in workflow.roles ? ref.role : String(ref.role).replace(/_image$/, '')),
        role = named === 'msr' ? 'reference' : named,
        spec = workflow.roles?.[role],
        index = counts[role] ?? 0;
      // Not a case of this model (the clip a continuation started from): nothing to fill.
      if (!spec?.count || index >= spec.count) continue;
      const taken = ref.output_id ? etat.runs.find(item => item.id === ref.output_id) : null,
        resource = ref.resource_id ? assets.resource?.(ref.resource_id) : null;
      counts[role] = index + 1;
      if (taken && spec.media.includes(mediaOf(taken)))
        (draft.inputs[role] ??= [])[index] = creationInput(taken, ref.output_index > 0 ? ref.output_index : 0);
      else if (resource)
        (draft.inputs[role] ??= [])[index] = {
          source: { resource: resource.id },
          preview: resource.previewUrl || resource.originalUrl,
          name: `${resource.label} · ${resource.name}`,
          width: resource.width,
          height: resource.height,
        };
      else lost++;
    }
    etat.poses[target] = ecritDans(draft);
    return { lost, gone };
  }
  return { resourceRecord, creationInput, madeWith, adopt };
}
