/**
 * (0.6.612) « Refaire » of the window of a take (public/media-window.mjs): the same creation again, with a new seed,
 * from what the record of the take keeps of it. Its arguments as they were made (`replay_args`), what the user changed
 * on them (`user_overrides`), its LoRAs and their strengths, its camera; a clip filmed again from another camera: its
 * camera and its clip (claude_design/fenetre-media-plan.md, § 4). What is read here; ToolRuntime.remake proposes it.
 */
import { family } from './families.mjs';
import { REMAKE_SAID, remakeHeld } from '../public/take-remake.mjs';

// (Why a take cannot be made again: the words of its button, public/take-remake.mjs.)
export { REMAKE_SAID, remakeHeld };

/**
 * The verb a take was asked with, read again from its model and the roles of its pieces: the one task of its family,
 * else (LTX 2.5, MiniMax H3) the continuation of a clip when one of its pieces is the clip it goes on from.
 */
export function remakeVerb(record, workflow) {
  const manifest = family(workflow?.pipeline),
    tasks = manifest?.tasks ?? [];
  if (tasks.length <= 1) return tasks[0] ?? null;
  const roles = manifest.roles ?? {},
    continues = (record?.parameters?.references ?? []).some(ref => roles[ref?.role]?.as === 'source'),
    verb = continues ? 'extend_video' : 'create_video';
  return tasks.includes(verb) ? verb : tasks[0];
}

/**
 * The arguments of « Changer la caméra » of a clip filmed again, as the Studio asked them: its clip, the camera of its
 * end (and of its start, and the point it turned around), the size it was filmed at. Null when its record does not
 * say them.
 */
export function refilmAgain(record) {
  const parameters = record?.parameters ?? {},
    sheet = parameters.refilm ?? {},
    clip = (parameters.references ?? []).find(ref => ref?.role === 'refilm_source' && ref.output_id);
  if (!clip || !sheet.camera) return null;
  return {
    source: {
      output: clip.output_id,
      ...(Number.isInteger(clip.output_index) && clip.output_index ? { index: clip.output_index } : {}),
      ...(clip.output_conversation ? { conversation: clip.output_conversation } : {}),
    },
    camera: { ...sheet.camera },
    ...(sheet.camera_start ? { camera_start: { ...sheet.camera_start } } : {}),
    ...(sheet.pivot ? { pivot: { ...sheet.pivot } } : {}),
    ...(Number.isInteger(parameters.width) && Number.isInteger(parameters.height)
      ? { size: { width: parameters.width, height: parameters.height } }
      : {}),
  };
}

/**
 * The arguments of a take made again: those it was made with, without its seed (a new one is drawn), without the
 * series it was an image of and without the draft it promoted (it is itself now).
 */
export function remakeArgs(record) {
  const { seed: _seed, series: _series, reuse_output: _draft, ...kept } = structuredClone(
    record?.parameters?.replay_args ?? {},
  );
  return kept;
}

/** What the user had changed on a take, its seed left out: given again to the new one. */
export function remakeOverrides(record) {
  const { seed: _seed, ...kept } = structuredClone(record?.parameters?.user_overrides ?? {});
  return kept;
}
