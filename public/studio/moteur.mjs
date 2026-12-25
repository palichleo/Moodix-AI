/**
 * Le moteur de création et les modèles qui manquent : ce qui démarre, ce qui se télécharge.
 */
import { FINISH } from './mots.mjs';
import { telechargementDuModele } from './telecharger.mjs';
import { greyable } from './valeurs.mjs';

export function moteur(studio) {
  const {
    etat, api, node, notice, blocked, onChange, afterMove, button, aiTarget, folderGone, finishOn, invalidate, load,
    redraw, current, inputs, kindsBar, grained, render,
  } = studio;
  let released = false;
  // (0.6.480) The next reading of the tools while the generation engine starts (waitEngine).
  let engineTimer = null;
  // The user sets the Studio to make something: the chat model leaves the GPU now, not at the
  // first « Générer ». Asked in the background, never under an answer, a message waiting for the
  // model or a proposal of Moodix AI; a refusal changes nothing, a generation unloads it anyway.
  function release() {
    if (released || etat.releasing || etat.working || etat.enriching || etat.proposal || etat.ai || blocked()) return;
    released = true;
    etat.releasing = api('studio/release', {})
      .then(() => onChange())
      .catch(() => {})
      .finally(() => {
        etat.releasing = null;
      });
  }
  const telechargement = telechargementDuModele({
    api,
    node,
    button,
    greyable,
    aiTarget,
    notice,
    folderGone,
    // (0.6.506) On the page Agrandir or Interpoler, its own button comes back (the engine alone fetched there).
    revient: () => (finishOn() ? FINISH[etat.finishing.verb].go : 'Créer'),
    commence: () => void (etat.failure = ''),
    async relire() {
      invalidate({ tools: true });
      // (A reading under way was asked before the end: one more after it.)
      await etat.loading?.catch(() => {});
      await load().catch(() => {});
    },
    redraw,
    pressGo: go => studio.pressGo(go),
  });
  /** The generation engine starts, or is installed the first time: no model is ready meanwhile. */
  const engineStarts = () => ['starting', 'installing'].includes(etat.info?.engine?.state);
  /**
   * Why no model is ready when the engine is not there (stopped, or failed): in the place of « vérifiez Paramètres ›
   * Modèles », which sent the user to models that were all there. '' while it runs, or starts.
   */
  function engineDown() {
    const engine = etat.info?.engine;
    if (!engine || engineStarts()) return '';
    // (Its error said in a few lines: the last words of the engine that stopped are in its settings.)
    const error = String(engine.error ?? '').trim(),
      said = error.length > 240 ? error.slice(0, 239).trimEnd() + '…' : error;
    if (said) return 'Moteur de génération indisponible : ' + said;
    return (
      'Moteur de génération arrêté : « Vérifier l’environnement », dans Paramètres › Application, le prépare.'
    );
  }
  /**
   * The Studio while its engine starts (ten seconds at each launch, minutes the first time it is installed), in the
   * place of « Aucun modèle prêt »: its four blocks as they will be (skeleton), and in the place of « Générer » its
   * glass, whose bar goes and comes, « Le moteur démarre… ». Drawn whole once the engine is ready: app.js reads the
   * tools again then (prefetch), and they are read again meanwhile (waitEngine). Moodix AI stays at hand.
   */
  function engineWait() {
    const installing = etat.info.engine.state === 'installing',
      desk = node('div', 'studio-desk is-loading is-engine'),
      // (What a screen reader says: the engine named whole.)
      words = installing ? 'Installation du moteur de génération…' : 'Le moteur de génération démarre…',
      said = node('p', 'sr-only', words),
      group = node('div', 'studio-go-group'),
      glass = node('div', 'studio-go-glass'),
      // (Not a « .studio-go »: what follows the prompt and the dictation would take it for « Générer », goable.)
      wait = node('span', 'studio-engine-go'),
      fill = node('span', 'studio-go-bar');
    desk.setAttribute('aria-busy', 'true');
    said.setAttribute('role', 'status');
    fill.setAttribute('aria-hidden', 'true');
    wait.setAttribute('aria-hidden', 'true');
    wait.append(node('span', 'studio-go-label', installing ? 'Installation du moteur…' : 'Le moteur démarre…'), fill);
    glass.append(wait);
    group.append(glass);
    // (0.6.600) The page as it will be once the engine is ready (shell): its glass where « Créer » comes.
    desk.append(said, ...shell(group));
    waitEngine();
    return desk;
  }
  /**
   * (0.6.600, Studio et Bobine réunis) The panel of creation and the screen as form() draws them, empty, while the
   * Studio cannot be drawn yet (its tools read the first time, its engine that starts): the types, the line of the
   * model, the prompt and its foot (`go`: what stands where « Créer » comes), the pieces of the model in hand, held;
   * the screen, the
   * line under it and its bar. Nothing moves when the Studio comes. `said`: why nothing can be made, in the middle of
   * the screen.
   */
  function shell(go = null, said = '') {
    // (22/12) Le même dessin que le Studio prêt (« neuf ») : sans lui, les dix secondes où le moteur démarre montraient
    // les boutons nus du navigateur.
    const write = node('section', 'studio-block is-input studio-write neuf colonne'),
      line = node('div', 'studio-create-line'),
      field = node('div', 'studio-field studio-prompt-field is-wide'),
      box = node('textarea', ''),
      foot = node('div', 'studio-prompt-foot'),
      preview = node('section', 'studio-block is-preview studio-center neuf scene'),
      screen = node('div', 'studio-screen'),
      workflow = etat.info ? current() : null;
    box.disabled = true;
    box.rows = 8;
    box.setAttribute('aria-label', 'Prompt');
    if (go) foot.append(go);
    field.append(box, foot);
    if (workflow) line.append(node('span', 'studio-model-name', workflow.name));
    let pieces = null;
    try {
      pieces = workflow && etat.mode !== 'audio' ? inputs(workflow) : null;
    } catch {
      // (Its pieces come with the Studio.)
    }
    if (pieces) pieces.inert = true;
    write.append(...[kindsBar(), line, field, pieces].filter(Boolean));
    const stage = node('div', 'studio-stage');
    if (said) stage.append(node('p', 'asset-empty', said));
    screen.append(stage);
    // (0.6.474) With the line under the screen (studio/scene.css, .studio-under), empty, and its bar: as tall as it will be.
    preview.append(
      node('div', 'studio-screen-head'),
      screen,
      node('div', 'studio-under'),
      node('div', 'studio-screen-bar'),
    );
    return [write, preview].map(grained);
  }
  /**
   * While the Studio says its engine starts and is on screen: its tools read again now and then (every 3 s, 10 s while
   * it is installed), drawn once they change. A safety: the reading app.js asks when the engine is ready may share one
   * asked before (load), whose answer still says it starts (prefetch reads once more then).
   */
  function waitEngine() {
    if (engineTimer || !engineStarts()) return;
    engineTimer = setTimeout(
      () => {
        engineTimer = null;
        // (Not while the Studio is out of sight: opened, it is drawn again, and this begins again.)
        if (globalThis.document?.body?.dataset?.view !== 'studio' || !engineStarts()) return;
        const before = JSON.stringify(etat.info);
        void load()
          .then(async () => {
            if (JSON.stringify(etat.info) === before || etat.ai) return waitEngine();
            await afterMove();
            render();
          })
          .catch(() => waitEngine());
      },
      etat.info.engine.state === 'installing' ? 10000 : 3000,
    );
    engineTimer?.unref?.();
  }
  /**
   * The Studio as it will be, while its tools are read the first time: its four blocks on their
   * grain, the screen in the middle with the room of its bar. What they hold fades in once read.
   */
  function skeleton() {
    const desk = node('div', 'studio-desk is-loading'),
      said = node('p', 'sr-only', 'Chargement du Studio…');
    desk.setAttribute('aria-busy', 'true');
    said.setAttribute('role', 'status');
    // (0.6.600) The panel and the screen, empty (shell).
    desk.append(said, ...shell());
    return desk;
  }
  return { release, telechargement, engineStarts, engineDown, engineWait, shell, skeleton };
}
