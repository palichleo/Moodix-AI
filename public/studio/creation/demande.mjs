/**
 * La demande de création, telle que le panneau la dit.
 */
import { cameraFor } from '../../camera-gesture.mjs';
import { orbitArgs } from '../../camera-orbit.mjs';
import { cameraLabel } from '../../camera.mjs';
import * as cloudStudio from '../../studio-cloud.mjs';
import { FINISH, promptless } from '../mots.mjs';
import { onlyInputs, settingValue } from '../reglages.mjs';
import { inputMissing } from '../valeurs.mjs';

export function demande(studio) {
  const {
    etat, drafts, current, verbOf, finishOn, outputSource, finishFactor, heldObject, refilming, turned, offered,
    refilmRefusal, orbitState, refilmChoice, boxes, ballIn, sayCamera, maquette, stageOf, loraArgs,
  } = studio;
  function request() {
    const draft = drafts[etat.mode],
      workflow = current(),
      verb = verbOf(),
      prompt = draft.prompt.trim();
    if (!workflow) throw Error('Aucun modèle prêt pour cette création.');
    // (0.6.256) Agrandir, Interpoler: the take, the model of the page named, its factor; no prompt, no setting.
    const finish = finishOn();
    if (finish) {
      const args = { source: outputSource(finish.record), workflow: workflow.id, intention: FINISH[finish.verb].intention(etat.mode) },
        factor = finishFactor(workflow);
      if (factor !== null) args[workflow.finish.key] = factor;
      return { verb, args, edits: {}, styles: [], finish: { verb: finish.verb, record: finish.record } };
    }
    // (0.6.555) Objet 3D: its image and its settings, no prompt (none is sent: its tool has none).
    if (promptless(etat.mode)) {
      const lacking = inputMissing(workflow, draft.inputs, null) || heldObject();
      if (lacking) throw Error(lacking);
    }
    // (0.6.240) A clip filmed again needs no prompt: the clip says what is filmed.
    else if (!prompt && !refilming() && !turned())
      throw Error(
        workflow?.follows
          ? 'Écrivez un prompt, ou cliquez sur la baguette : il sera écrit d’après la vidéo et le personnage.'
          : 'Écrivez un prompt.',
      );
    // (An angle alone: its name, for the take; the model is told the sentence of the camera only, withCamera.)
    const args = promptless(etat.mode) ? {} : { prompt: prompt || cameraLabel(turned()) },
      edits = {};
    // Named when its verb has several: the models of another verb of the list are not its rivals.
    // A continuation is not named (the server gives it the model of its clip), unless its clip is a
    // file of the disk, which no model made: the one chosen here.
    if (offered(verb).length > 1 && (!etat.extending || !etat.extending.workflowId)) args.workflow = workflow.id;
    if (etat.mode === 'video')
      args.intention = etat.extending
        ? 'Suite demandée dans le Studio.'
        : workflow.follows
          ? 'Personnage remplacé, demandé dans le Studio.'
          : 'Création demandée dans le Studio.';
    // A continuation starts from its clip; the inputs it also takes (subject references) follow.
    if (etat.extending) args.source = outputSource(etat.extending);
    // (0.6.240) « Changer la caméra »: the pose held, or the one of the end with the one of the start. No
    // prompt: the one in the draft is of another video, and the server knows the one of the clip.
    if (refilming()) {
      // (A camera the model does not make: « Changer la caméra » is greyed and says it; its keys still come here.)
      const held = refilmRefusal(workflow);
      if (held) throw Error(held);
      Object.assign(args, orbitArgs(orbitState(workflow).state), { intention: 'Angle changé, demandé dans le Studio.' });
      // (0.6.250) The size it is filmed again at, chosen on its bar.
      const { size } = refilmChoice(workflow);
      if (size) args.size = { width: size.width, height: size.height };
      delete args.prompt;
    }
    // What the model cannot do without is asked for here, in the user's words (0.6.102: by its
    // role; an image to modify was asked for as « l’image du personnage »). (0.6.188) « Générer » is
    // greyed meanwhile and says the same (inputMissing): its keys still come here.
    const lacking = inputMissing(workflow, draft.inputs, etat.extending);
    if (lacking) throw Error(lacking);
    for (const [role, spec] of Object.entries(workflow.roles)) {
      if (etat.extending && role === 'source') continue;
      // Never an input without a source (an image of a proposal that was joined to its message).
      const chosen = (draft.inputs[role] ?? []).filter(item => item?.source).map(item => item.source);
      if (!chosen.length || !spec.count) continue;
      // Several references go as a list; a single one (the character of a video) alone.
      args[role] = (spec.many ?? role === 'reference') ? chosen.slice(0, spec.count) : chosen[0];
    }
    if (workflow.lengths?.seconds.length) args.duration = draft[etat.extending ? 'extension' : 'length'];
    // (0.6.211) The camera set, with a model that takes it: its movement, and its speed when it has one. The
    // prompt goes as it is written; the server adds the sentence the window of the piece shows.
    // (0.6.222) With a model that reads the camera itself (Wan 2.2 Caméra), the movement and its speed are two
    // of its settings, changed by the user's own hand: nothing is added to the prompt. A movement the model in
    // hand does not make is refused here, in words, never left out without a word.
    // (0.6.521) What the ball makes, as that model is given it (public/camera-gesture.mjs): the same movement and speed
    // as a choice of the menu; for an image, its angle. What the model will not do goes without a word now: the block
    // says it, greyed, and why under the pointer (his rule: warn, not refuse). Not with the boxes of MOSS Image: its
    // prompt is then their layout.
    const laidOut = workflow.layout && !refilming() && Boolean(boxes.prompt(workflow, draft, prompt)),
      camera =
        workflow.camera && !etat.extending && draft.camera && !laidOut
          ? cameraFor(workflow.camera, ballIn(draft.camera), workflow.name).choice
          : null;
    if (camera) sayCamera(workflow, draft, camera, { args, edits });
    // (0.6.549) Guided by the relief of its image (public/maquette.mjs): its guide carries the movement, no word of the camera.
    const guided = etat.mode === 'video' && !laidOut ? maquette.lit() : null;
    if (guided) {
      delete args.camera;
      delete args.camera_speed;
      args.maquette = true;
    }
    if (workflow.limits && draft.size && !etat.extending) {
      const [width, height] = draft.size.split('x').map(Number);
      if (workflow.direct) Object.assign(args, { width, height });
      else Object.assign(edits, { width, height });
      // A large picture is a final, a small one a draft: the profile only names it here.
      if (workflow.stages) args.stage = stageOf(workflow);
    }
    // (0.6.477) Boxes placed for MOSS Image: the prompt goes as their layout, at the size made (layout-editor.mjs).
    const laid = refilming() ? null : boxes.prompt(workflow, draft, prompt);
    if (laid) args.prompt = laid;
    const seedFixed = Number.isSafeInteger(workflow.seedFixed) ? workflow.seedFixed : null;
    if (draft.seed.trim() && (workflow.seeded || seedFixed !== null)) {
      const seed = Number(draft.seed);
      if (!Number.isSafeInteger(seed) || seed < 0)
        throw Error(
          seedFixed !== null
            ? 'Seed : un entier positif, ou vide pour celle du modèle.'
            : 'Seed : un entier positif, ou vide pour un tirage.',
        );
      // (0.6.102) A seed « Fixe » holds Moodix AI, not the user: changed here, it is the user's own change.
      if (workflow.seeded) args.seed = seed;
      else edits.seed = seed;
    }
    const store = (draft.settings[workflow.id] ??= {});
    for (const setting of workflow.settings) {
      const value = store[setting.key];
      if (value === undefined || value === '') continue;
      // Read only with an input that does not go with this creation (« Débruitage » without an
      // image to modify): greyed here, and not sent.
      if (setting.onlyWith && onlyInputs(workflow, setting).every(input => args[input] === undefined)) continue;
      // (0.6.102) Within the bounds of the workflow, as the field then shows it: beyond them, the
      // nearest one. A switch is on or off (« false » went as the number 0, refused).
      const made = settingValue(setting, value);
      store[setting.key] = made;
      // What the workflow fixes holds Moodix AI: changed here, it is the user's own change of the
      // proposal (as on its card in the Chat), sent with the size it fixes too. As it is, nothing goes.
      if (setting.fixed) {
        if (made !== setting.default) edits[setting.key] = made;
      } else args[setting.key] = made;
    }
    // The LoRAs of the workflow left to the assistant, as chosen here.
    const loras = loraArgs(workflow, draft);
    if (loras) args.loras = loras;
    const styles = workflow.styled && etat.mode !== 'audio' && !etat.extending ? draft.styles.filter(style => style.name) : [];
    const wanted = { verb, args, edits, styles, model: workflow, ...(guided ? { maquette: guided } : {}) };
    // (0.6.714) A CLOUD model: its name, its prompt, its images, its length and its format, nothing else.
    return cloudStudio.cloudWanted(wanted, workflow, draft);
  }
  /**
   * (0.6.600) What a take is sent with besides its text, its length, its size and its images: its camera, its seed, the
   * settings and the LoRAs of its model (as request() sends them). For a take of the bobine, which reads the rest
   * itself.
   */
  function extrasOf(workflow, draft, { suite = false } = {}) {
    const args = {},
      edits = {};
    const camera =
      workflow.camera && !suite && draft.camera
        ? cameraFor(workflow.camera, ballIn(draft.camera), workflow.name).choice
        : null;
    if (camera) sayCamera(workflow, draft, camera, { args, edits });
    const seed = Number(String(draft.seed ?? '').trim());
    if (String(draft.seed ?? '').trim() && Number.isSafeInteger(seed) && seed >= 0) {
      if (workflow.seeded) args.seed = seed;
      else if (Number.isSafeInteger(workflow.seedFixed)) edits.seed = seed;
    }
    const store = draft.settings?.[workflow.id] ?? {};
    for (const setting of workflow.settings ?? []) {
      const value = store[setting.key];
      if (value === undefined || value === '' || setting.onlyWith) continue;
      const made = settingValue(setting, value);
      if (setting.fixed) {
        if (made !== setting.default) edits[setting.key] = made;
      } else args[setting.key] = made;
    }
    const loras = loraArgs(workflow, draft);
    if (loras) args.loras = loras;
    const styles = workflow.styled && !suite ? (draft.styles ?? []).filter(style => style.name) : [];
    // (22/12) Its camera follows the relief of its image of start, as in the Studio: the ball its guide is drawn with.
    const guided = etat.mode === 'video' && !suite ? maquette.lit() : null;
    return { args, edits, styles, ...(guided ? { guide: { ball: guided.ball, family: workflow.family } } : {}) };
  }
  return { request, extrasOf };
}
