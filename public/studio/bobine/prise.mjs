/**
 * Une prise à créer de la bobine, telle que le panneau la tient : son modèle, ses images, sa durée.
 */
import { sizeKey } from '../valeurs.mjs';

export function priseDeLaBobine(studio) {
  const { etat, notice, blank, drafts } = studio;
  let boundToldResource = false;
  // What the panel keeps of its draft for a take of the bobine, besides its text, its length and its images.
  const KEPT_DRAFT = ['styles', 'shelved', 'workflowLoras', 'seed', 'settings', 'camera', 'cameraLast'];
  /** The tool of the Studio a take of the bobine is made with: its verb, its family (« ltx25 »). */
  function toolOfFamily(verb, family) {
    const model = studio.bobineModels().find(item => item.family === family)?.[verb];
    return model ? ((etat.info?.tools?.[verb] ?? []).find(item => item.id === model.id) ?? null) : null;
  }
  /** The models a take of the bobine may be made with, one by family, as the tools of the Studio have them. */
  function boundModels() {
    if (!etat.bound) return [];
    // (0.6.600, lot 5) A sound to create: the models of sound of the Studio.
    if (etat.bound.sound) return etat.info?.tools?.create_audio ?? [];
    return studio.bobineModels()
      .map(model =>
        model[etat.bound.verb] ? (etat.info?.tools?.[etat.bound.verb] ?? []).find(item => item.id === model[etat.bound.verb].id) : null,
      )
      .filter(Boolean);
  }
  /** A source of the bobine (a take of the project) as a case of the panel holds it; null when the take is gone. */
  function inputOfSource(source) {
    const record = source ? etat.runs.find(item => item.id === source.runId) : null;
    return record ? studio.creationInput(record, source.output ?? 0) : null;
  }
  /** A case of the panel as the bobine holds it: a take of the project; null for a file (the bobine takes none). */
  function sourceOfInput(item) {
    const id = item?.source?.output;
    if (!id) {
      if (item?.source?.resource && !boundToldResource) {
        boundToldResource = true;
        notice(
          'Une prise de la bobine part de prises du projet : ' +
            'ce fichier reste dans le panneau, il ne part pas avec elle.',
        );
      }
      return null;
    }
    const record = etat.runs.find(entry => entry.id === id);
    return record ? { conversationId: record.conversationId, runId: record.id, output: item.source.index ?? 0 } : null;
  }
  /** The clip a suite of the bobine goes on from (a take made), or what stands for it while it is still to create. */
  function continuedOf(element) {
    if (!element.suite) return null;
    const record = element.continued ? etat.runs.find(item => item.id === element.continued) : null;
    if (record) return record;
    const { width, height } = element.size;
    return {
      id: 'bobine:' + element.id,
      mediaType: 'video',
      bobineTodo: true,
      prompt: '',
      parameters: { width, height },
      outputs: [{ width, height }],
    };
  }
  /** The tool of a sound to create: its own model, else the first model of sound ready here. */
  function soundTool(id) {
    const list = etat.info?.tools?.create_audio ?? [];
    return list.find(item => item.id === id) ?? list.find(item => !item.unavailable) ?? list[0] ?? null;
  }
  /** The draft of Vidéo for a take of the bobine: its text, its length, its images, and what the panel kept for it. */
  function elementDraft(element) {
    const draft = blank(),
      kept = element.studio?.draft ?? {},
      tool = element.sound ? soundTool(element.workflow) : toolOfFamily(element.verb, element.family);
    for (const key of KEPT_DRAFT) if (key in kept) draft[key] = structuredClone(kept[key]);
    // (0.6.600, lot 5) A sound to create: its text, its model, its length in the setting of its model.
    if (element.sound) {
      Object.assign(draft, { workflow: tool?.id ?? null, prompt: element.prompt, inputs: {} });
      if (tool) ((draft.settings ??= {})[tool.id] ??= {}).seconds = element.to;
      return draft;
    }
    Object.assign(draft, {
      workflow: tool?.id ?? null,
      prompt: element.prompt,
      format: element.format,
      size: sizeKey(element.size),
      [element.suite ? 'extension' : 'length']: element.to,
      inputs: {},
    });
    const start = inputOfSource(element.photos.start),
      end = inputOfSource(element.photos.end),
      subjects = element.subjects.map(inputOfSource).filter(Boolean);
    if (start) draft.inputs.start_image = [start];
    if (end) draft.inputs.end_image = [end];
    if (subjects.length) draft.inputs.reference = subjects;
    return draft;
  }
  /** What the panel says of a take of the bobine (its text, its length, its model, its images): compared, not drawn. */
  function elementSaid(element) {
    if (element.sound) return JSON.stringify([element.prompt, element.to, element.workflow]);
    return JSON.stringify([element.prompt, element.to, element.family, element.photos, element.subjects]);
  }
  /** The length of a sound to create as its draft has it (the setting « seconds » of its model). */
  const soundLength = () =>
    etat.bound.lengthTouched
      ? Number(drafts.audio.settings?.[drafts.audio.workflow]?.seconds) || etat.bound.element.to
      : etat.bound.element.to;
  /** The length of a take of the bobine as the panel sends it: its length on the track, unless moved here. */
  const takeLength = () =>
    etat.bound.lengthTouched
      ? Number(drafts.video[etat.bound.element.suite ? 'extension' : 'length']) || etat.bound.element.to
      : etat.bound.element.to;
  function draftSaid() {
    if (etat.bound.sound) return JSON.stringify([drafts.audio.prompt, soundLength(), etat.bound.workflow]);
    const { photos, subjects } = picturesOf(drafts.video);
    return JSON.stringify([drafts.video.prompt, takeLength(), etat.bound.family, photos, subjects]);
  }
  /**
   * Les images et les sujets de la prise de la bobine, tels que le panneau les a. Une image que le projet n'a plus (à la
   * corbeille) n'y est pas montrée : elle lui reste tant que rien ne prend sa place ; `montre` : ce qui se voit, rien d'autre.
   */
  function picturesOf(draft, { montre = false } = {}) {
    const partie = source => (!montre && source && !inputOfSource(source) ? source : null),
      { photos, subjects } = etat.bound.element,
      cote = (role, side) => sourceOfInput(draft.inputs[role]?.[0]) ?? partie(photos[side]);
    return {
      photos: { start: cote('start_image', 'start'), end: cote('end_image', 'end') },
      subjects: [...(draft.inputs.reference ?? []).map(sourceOfInput), ...subjects.map(partie)].filter(Boolean),
    };
  }
  return {
    KEPT_DRAFT, toolOfFamily, boundModels, sourceOfInput, continuedOf, soundTool, elementDraft, elementSaid,
    soundLength, takeLength, draftSaid, picturesOf,
  };
}
