/**
 * La baguette : Moodix AI améliore le prompt, ou l’écrit d’après les images et la vidéo ; la dictée à sa gauche.
 */
import { DICTATING } from '../../dictation.mjs';
import { MODIFIER, WAND_HELD } from '../mots.mjs';

export function enrichir(studio) {
  const {
    etat, api, node, notice, waitForModel, blocked, onChange, elsewhere, pace, dictation, wait, current, drafts,
    outputSource, finishOn, refilming, render, verbOf, conversation, tenu, partie, parMoodix, aiTarget, button,
    answering, locked,
  } = studio;
  // (0.6.539) Less motion asked: what writes itself (the wand) is written at once; without a browser (the tests) too.
  const stillAsked = () =>
    !pace || !globalThis.matchMedia || Boolean(globalThis.matchMedia('(prefers-reduced-motion: reduce)')?.matches);
  // « Enrichir le prompt » asks for a few words first (moodix-design.md 17).
  const IMPROVE_MIN = 3;
  /**
   * A character put in a video: the video and the image handed over, from which the prompt is
   * written (not from words alone, which would invent a scene the video does not show). Null
   * for another model, or while one of the two is missing.
   */
  function sceneInputs() {
    if (!current()?.follows) return null;
    const { source, reference } = drafts[etat.mode].inputs,
      video = source?.find(Boolean)?.source,
      character = reference?.find(Boolean)?.source;
    return video && character ? { source: video, reference: character } : null;
  }
  /**
   * (0.6.589, « Enrichissement intelligent ») The inputs the model in hand is given, as « Générer » sends them: its
   * image to edit, its start and end images, its subjects; for a continuation, the clip it goes on from. Five at most.
   */
  function enrichInputs() {
    const workflow = current(),
      list = etat.extending ? [{ role: 'source', source: outputSource(etat.extending) }] : [];
    for (const [role, spec] of Object.entries(workflow?.roles ?? {})) {
      if (!spec?.count || (etat.extending && role === 'source')) continue;
      for (const item of (drafts[etat.mode].inputs[role] ?? []).slice(0, spec.count))
        if (item?.source) list.push({ role, source: item.source });
    }
    return list.filter(item => item.source).slice(0, 5);
  }
  const improveTitle = () =>
    sceneInputs()
      ? 'Écrire le prompt d’après la vidéo et le personnage (' + MODIFIER + '+E)'
      : current()?.follows
        ? 'Ajoutez d’abord la vidéo et le personnage'
        : drafts[etat.mode].prompt.trim().length < IMPROVE_MIN
          ? 'Écrivez d’abord quelques mots'
          : 'Améliorer le prompt avec Moodix AI (' + MODIFIER + '+E)';
  /** Whether « Enrichir » has what it needs: a few words, or the pictures a prompt is written from. */
  const improves = () =>
    current()?.follows ? Boolean(sceneInputs()) : drafts[etat.mode].prompt.trim().length >= IMPROVE_MIN;
  function improvable() {
    const go = document.querySelector?.('#studio-view .studio-enrich-go');
    if (!go || etat.enriching) return;
    // (0.6.466, B4) Greyed while a take is made, with why (its bubble said what it does).
    const held = etat.working ? WAND_HELD : '';
    go.disabled = Boolean(held) || !improves() || dictating();
    go.title = held || (dictating() ? DICTATING : improveTitle());
  }
  /** The chat model rewrites what is typed as a full prompt; what was typed can be taken back. */
  async function enrich() {
    // (0.6.317) Never on a page whose prompt is not shown (Agrandir, Interpoler, Changer la caméra): Ctrl+E sent
    // the prompt of Image hidden behind « Agrandir », and wrote it again.
    if (etat.enriching || finishOn() || refilming()) return;
    // (0.6.466, B4) Nor while a take is made: the model of the chat has left the card for it. Said, not silent.
    if (etat.working) return notice(WAND_HELD);
    // (0.6.452) Nor on a prompt the dictation is still saying (Ctrl+E): its words come after.
    if (dictating()) return notice(DICTATING);
    const typed = drafts[etat.mode].prompt,
      text = typed.trim(),
      scene = sceneInputs(),
      given = enrichInputs();
    if (!improves()) {
      etat.failure = current()?.follows ? 'Ajoutez d’abord la vidéo et le personnage.' : 'Écrivez d’abord quelques mots.';
      return render();
    }
    const reason = blocked();
    if (reason) return notice(reason);
    // What it is asked for: the verb, the conversation and the mode in hand now. The chat model may
    // take seconds to come back and to write: the user may open another conversation meanwhile.
    const verb = verbOf(),
      home = conversation(),
      avant = tenu(),
      moved = () => avant !== tenu() || drafts[etat.mode].prompt !== typed;
    etat.enriching = true;
    etat.enrichEpoch = etat.draftsEpoch;
    etat.failure = '';
    render();
    const controller = new AbortController();
    try {
      // The chat model is started when it is not running, once it has finished leaving.
      await etat.releasing;
      await waitForModel(api, controller.signal, () => {});
      const result = moved()
        ? null
        : await (
            await api('studio/enrich', {
              prompt: text,
              verb,
              // (0.6.282) The family of the model in hand: Qwen-Image-Edit is asked an instruction to edit its images.
              ...(current()?.family ? { family: current().family } : {}),
              // Its video or its character made in the conversation are found there.
              ...(scene ? { ...scene, conversationId: home } : {}),
              // (0.6.589, « Enrichissement intelligent ») The images given to the generator, for the prompt to
              // agree with them: the server shows them to the chat model unless the setting is off.
              ...(!scene && given.length ? { inputs: given, conversationId: home } : {}),
            })
          ).json();
      // Answered once another conversation or another mode is shown: the drafts are theirs now (the
      // same objects, emptied and set again), and the prompt of the one it was asked in is no
      // longer in the Studio. Written all the same, it replaced the prompt of the conversation open.
      // Changé à la main pendant ce temps : ce que l'utilisateur a écrit reste.
      const dropped = () =>
        moved() && (notice('Prompt non enrichi : ' + (avant === tenu() ? 'vous l’avez changé entre-temps.' : partie(avant))), true);
      if (dropped()) return;
      // The text rewritten writes itself in the box, in half a second (at once with less motion).
      const box = document.querySelector?.('#studio-view [data-ai="prompt"]');
      if (box && !stillAsked()) {
        const step = Math.max(2, Math.ceil(result.prompt.length / 36));
        for (let index = step; index < result.prompt.length + step && avant === tenu(); index += step) {
          box.value = result.prompt.slice(0, index);
          box.scrollTop = box.scrollHeight;
          await wait(14);
        }
      }
      // (Une touche pressée pendant qu'il s'écrit tombe dans le texte montré : il s'écrit en entier.)
      if (avant !== tenu()) return void dropped();
      parMoodix(drafts[etat.mode], result.prompt, typed === drafts[etat.mode].ecrit ? typed : text);
      if (etat.bound) studio.syncSoon();
      // (0.6.589) The images not looked at, said: the prompt was written from the words alone.
      notice(
        result.unseen === 'blind'
          ? 'Enrichi d’après le texte seul : ce modèle de chat ne voit pas les images.'
          : result.unseen === 'lost'
            ? 'Enrichi d’après le texte seul : les images d’entrée sont introuvables.'
            : '',
      );
    } catch (error) {
      notice('Prompt non enrichi : ' + error.message);
    } finally {
      etat.enriching = false;
      onChange();
      render();
    }
  }
  /**
   * The prompt of a replacement whose character Moodix AI has just made, written from the video
   * and that image as the wand writes it: the chat model comes back for it (the generator of the
   * image leaves the card to it), with what the user asked and the prompt of Moodix AI as a draft.
   * When it cannot be, the prompt of Moodix AI stays and the Studio says why.
   */
  async function writeScene(current) {
    const draft = drafts[current.mode],
      scene = sceneInputs(),
      { signal } = current,
      before = draft.prompt;
    if (!scene) return;
    etat.enriching = true;
    render();
    try {
      await etat.releasing;
      await waitForModel(api, signal, () => {});
      const result = await (
        await api(
          'studio/enrich',
          {
            prompt: String(current.request.scene?.asked ?? ''),
            draft: before.trim(),
            verb: 'replace_character',
            ...scene,
            conversationId: conversation(),
          },
          { signal },
        )
      ).json();
      // The user wrote their own meanwhile: theirs stays.
      if (draft.prompt !== before) return;
      // (0.6.539) Written at once, as all that Moodix AI sets: lit as its own.
      parMoodix(draft, result.prompt);
      current.pose.prompt = draft.prompt;
      etat.lit?.values.set('prompt', draft.prompt);
    } catch (error) {
      // Stopped with the turn: nothing to say.
      if (!signal?.aborted) notice('Prompt de Moodix AI gardé : ' + error.message);
    } finally {
      etat.enriching = false;
      render();
    }
  }
  /**
   * In the corner of the prompt, inside its box: the wand that improves it (its name for screen
   * readers and in its tooltip, with its shortcut), and once used the arrow back to what was typed.
   */
  function enrichRow() {
    const draft = drafts[etat.mode],
      row = node('div', 'studio-enrich'),
      // (0.6.600, PlanVideo) « Améliorer le prompt », two sparks (the wand of before): its words in its bubble.
      label = etat.enriching ? 'Amélioration du prompt…' : 'Améliorer le prompt',
      make = aiTarget(button('studio-enrich-go', '', enrich, 'sparks'), 'enrich');
    make.append(node('span', 'sr-only', label));
    make.setAttribute('aria-label', label);
    make.setAttribute('aria-keyshortcuts', MODIFIER === '⌘' ? 'Meta+E' : 'Control+E');
    make.title = etat.enriching ? 'Moodix AI enrichit votre texte…' : improveTitle();
    if (etat.enriching) {
      make.classList.add('is-working');
      make.setAttribute('aria-busy', 'true');
    }
    make.disabled = etat.enriching || Boolean(etat.working) || !improves();
    // (0.6.466, B4) A take being made: greyed with why, its bubble said what it does.
    if (!etat.enriching && etat.working) make.title = WAND_HELD;
    // Moodix AI is taken by a work of another conversation (0.6.81): greyed, and why.
    const taken = !etat.enriching && !etat.working && !answering() && !etat.checking ? elsewhere() : '';
    if (taken) {
      make.disabled = true;
      make.title = taken;
    }
    // (0.6.452) The wand waits for the words of the dictation: it would rewrite a prompt still being said.
    if (dictating() && !etat.enriching) {
      make.disabled = true;
      make.title = DICTATING;
    }
    // (0.6.452) The microphone first, at the left of « Revenir à mon texte » and of the wand (D8).
    const mic = micOf();
    if (mic) row.append(mic);
    if (draft.before !== null && !etat.enriching && !locked()) {
      const back = button(
        'studio-link',
        '',
        () => {
          draft.prompt = draft.before;
          draft.before = null;
          render();
        },
        'undo',
      );
      back.append(node('span', 'sr-only', 'Revenir à mon texte'));
      back.setAttribute('aria-label', 'Revenir à mon texte');
      back.title = 'Revenir à mon texte';
      row.append(back);
    }
    row.append(make);
    return row;
  }
  // (0.6.452) While the dictation listens or writes in the prompt: « Générer » and the wand wait for its words.
  const dictating = () => Boolean(dictation?.busy('studio')),
    // (0.6.455) What « Générer » was before the dictation greyed it ([disabled, title]), given back at its end.
    undictated = new WeakMap();
  /**
   * The microphone of the dictation, greyed while Moodix AI rewrites the prompt. (0.6.455) Its box holds the prompt of
   * a conversation and of a mode (as enrich() says it): « Vidéo » clicked during « Transcription… », the words went at
   * the end of the prompt of Vidéo.
   */
  const micOf = () =>
    dictation?.mic('studio', {
      held: () => (etat.enriching ? 'Moodix AI enrichit votre texte…' : ''),
      scope: tenu,
    }) ?? null;
  // The buttons follow the dictation, without drawing the Studio again (the prompt keeps its focus).
  dictation?.watch(() => {
    studio.goable();
    improvable();
  });
  return { sceneInputs, improvable, enrich, writeScene, enrichRow, dictating, undictated };
}
