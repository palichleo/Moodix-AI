/**
 * « Créer » : ce qui le grise et pourquoi, et ce que fait un appui dessus.
 */
import { DICTATING } from '../../dictation.mjs';
import * as cloudStudio from '../../studio-cloud.mjs';
import { BLANK_WHY, BUSY_HERE, EN_CHEMIN, FINISH, MODIFIER, NEXT_TIP, promptless } from '../mots.mjs';
import { greyable, inputMissing, missingRole } from '../valeurs.mjs';

export function boutonCreer(studio) {
  const {
    etat, node, blocked, elsewhere, gpuBlocked, sayTip, file, drafts, finishOn, current, dictating, undictated,
    answering, refilming, turned, boxes, turnable, enChemin, engineStarts, telechargement, elseHeld, pageHeld,
    refilmRefusal, finishHeld, whyNot, away, ownWork, aiTarget, button,
  } = studio;
  let called = null; // (0.6.253) { element, timer }: what was lit by a press on « Générer » greyed
  const heldObject = () => {
    const given = promptless(etat.mode) ? drafts[etat.mode].inputs.source?.[0]?.source : null;
    return given && etat.objectHeld?.key === JSON.stringify(given) ? etat.objectHeld.reason : '';
  };
  /** « Générer » as the prompt is typed: greyed while it is empty (55), without drawing the Studio again. */
  /** The button follows what is typed, without drawing the Studio again (the field keeps its focus). */
  function goable() {
    const go = document.querySelector?.('#studio-view .studio-go');
    // (0.6.466) « Reprendre » needs nothing of the form. « Générer ensuite » follows what is typed as « Générer »,
    // with its own words (greyedWhy).
    if (go?.classList?.contains?.('is-again')) return;
    if (go?.classList?.contains?.('is-next')) {
      const why = greyedWhy('next');
      go.disabled = Boolean(why);
      go.classList.toggle('is-blank', why?.light === 'prompt');
      go.classList.toggle('is-unavailable', Boolean(why) && !why.light);
      go.title = why?.text || NEXT_TIP;
      return;
    }
    // (0.6.455) The dictation first, whatever holds the button besides: greyed while it listens or writes, then given
    // back as it was (`undictated`, kept by render too). Under a proposal of Moodix AI, it stayed lit; greyed by a
    // drawing of the Studio meanwhile, it stayed greyed after. Never « Libérer le GPU » in its place (54), as render.
    if (go && !etat.working && !finishOn() && !current()?.unavailable && !gpuBlocked()) {
      if (dictating()) {
        if (!undictated.has(go)) undictated.set(go, [go.disabled, go.title || go.dataset?.tip || '']);
        go.disabled = true;
        go.title = DICTATING;
        return;
      }
      const kept = undictated.get(go);
      if (kept) {
        undictated.delete(go);
        [go.disabled, go.title] = kept;
      }
    }
    // (0.6.188) Never « Libérer le GPU », which takes its place and its name while the card is held (54). Nor
    // while another conversation makes a creation (0.6.81): greyed with that reason by the form, a key lit it
    // again and its tooltip said « Générer » (its click was refused all the same).
    if (!go || etat.working || etat.enriching || answering() || etat.checking || current()?.unavailable || gpuBlocked() || elsewhere())
      return;
    // (0.6.253) Nor while the chat answers: greyed by the form with that reason (`chatBusy`).
    if (!etat.ai && blocked()) return;
    // (0.6.256) Agrandir, Interpoler: lit with their take, whatever the prompt of the page.
    const finish = finishOn(),
      blank = !finish && !drafts[etat.mode].prompt.trim() && !refilming() && !promptless(etat.mode) && !turned(),
      // (0.6.188) Nor lit by the prompt alone while an input its model cannot do without is missing.
      missing = blank || finish ? '' : inputMissing(current(), drafts[etat.mode].inputs, etat.extending) || heldObject();
    go.disabled = blank || Boolean(missing);
    go.classList.toggle('is-blank', blank);
    // (0.6.714) A CLOUD model: its account and its price in the bubble, as render() says it.
    const word = finish ? FINISH[finish.verb].go : cloudStudio.cloudGoTip(current(), drafts[etat.mode]) || 'Créer';
    go.title = blank ? blankWhy() : missing || `${word} (${MODIFIER}+Entrée)`;
    // (0.6.477) Nor while a box placed for MOSS Image lacks its words, or the layout is too long (layout-editor.mjs).
    if (!blank && !missing && !finish) boxes.grey(go, current());
  }
  /** (0.6.253) What « Générer » says without a prompt: what to describe first (the continuation, in Vidéo). */
  // A character put in a video: its wand writes the prompt, as request() says it.
  const blankWhy = () =>
    current()?.follows
      ? 'Écrivez un prompt, ou cliquez sur la baguette : il sera écrit d’après la vidéo et le personnage.'
      : etat.extending && etat.mode === 'video'
        ? 'Décrivez d’abord la suite.'
        : turnable()
          ? 'Tournez la caméra, ou décrivez ce qui change.'
          : BLANK_WHY[etat.mode];
  /**
   * (0.6.253) Why « Générer » is greyed now, and what lacks for it: the prompt, or the case of an input
   * (`start_image`…), lit when it is pressed. In the order the form says it (`form`): the model that cannot run
   * here, a creation of another conversation, a camera the model does not make, an input missing, the prompt.
   */
  // (0.6.466) `kind`: 'next', « Créer ensuite » (the same reasons, and its own: nextHeld).
  function greyedWhy(kind = '') {
    const workflow = current(),
      draft = drafts[etat.mode];
    // (0.6.600, lot 4) A take of the bobine set here waits for what the Studio makes and for its queue.
    const reel = boundHeld();
    if (reel) return { text: reel };
    if (enChemin()) {
      etat.attendait = true;
      return { text: EN_CHEMIN };
    }
    // (0.6.480) The engine starts (engineWait): nothing to make yet. Without this, its keys would ask generate(), whose
    // failure for want of a model (« Aucun modèle prêt ») would stay under the Studio once it is whole. (Merged with
    // the queue: nor « Reprendre », whose requests would find no model ready either.)
    // (0.6.479) Not when a download prepares it for the model in hand: « Télécharger » says so then, and its line
    // (missingWhy), as form() draws it.
    // (0.6.767) Nor « Créer » with a CLOUD model, which needs no engine of this computer (RAPPORT-STUDIO, 05/12).
    const cloudNow = workflow?.cloud && !kind;
    if (engineStarts() && !etat.working && !cloudNow && !(workflow?.missing && telechargement.enCours())) return { text: engineHeld() };
    // A take made, the card held: « Générer » is the bar of the work, or « Libérer la carte »; generate() answers.
    if (!workflow || (etat.working && kind !== 'next') || gpuBlocked()) return null;
    // (0.6.480) Not on this computer: « Télécharger » stands in the place of « Générer », its keys never download.
    // (Merged with the queue: nor « Générer ensuite » while a take is made, greyed with the same words.)
    if (workflow.missing) return { text: telechargement.pourquoi(workflow) };
    const held = kind === 'next' ? nextHeld() : '';
    if (held) return { text: held };
    if (workflow.unavailable) return { text: workflow.unavailable };
    // (0.6.452) The words of the dictation are not in the prompt yet.
    if (dictating() && !finishOn()) return { text: DICTATING };
    // A proposal of Moodix AI, the character it made: answered here, whatever the prompt.
    const free = !answering() && !etat.checking,
      busy = free ? elseHeld() : '';
    if (busy) return { text: busy };
    if (etat.enriching) return { text: 'Moodix AI enrichit votre texte…' };
    const chat = free && !etat.ai ? pageHeld() : '';
    if (chat) return { text: chat };
    if (refilming()) {
      const held = refilmRefusal(workflow);
      if (held) return { text: held };
    }
    if (!free) return null;
    // (0.6.256) Agrandir, Interpoler: nothing to write, nothing to give but the take of the page. (0.6.450) Unless
    // no size of the page can be made on the card of this computer.
    if (finishOn()) {
      const held = finishHeld(workflow);
      return held ? { text: held } : null;
    }
    if (!draft.prompt.trim() && !refilming() && !promptless(etat.mode) && !turned()) return { text: blankWhy(), light: 'prompt' };
    const role = missingRole(workflow, draft.inputs, etat.extending);
    // (0.6.555) The image of Objet 3D refused for its background: its case lit, the reason said.
    if (!role && heldObject()) return { text: heldObject(), light: 'source' };
    // (0.6.477) A box placed for MOSS Image without its words, a layout too long: their piece lit (layout-editor.mjs).
    const boxed = !role && boxes.reason(workflow);
    if (boxed) return { text: boxed, light: 'boxes' };
    if (role) return { text: inputMissing(workflow, draft.inputs, etat.extending), light: role };
    // (0.6.773, relecture de l'interface) What a CLOUD model does not take (a reference left by a take of the bobine,
    // « Détacher »): « Créer » greyed with it, as form() greys it. Pressed, it went to generate(), which refused it,
    // and « La création a échoué » stayed on the pill of the conversation.
    const refused = cloudStudio.cloudRefusal(workflow, draft.inputs, etat.extending);
    return refused ? { text: refused } : null;
  }
  /**
   * (0.6.600, lot 4) Why the take of the bobine set in the panel cannot be created now: a take of the Studio being
   * made, its queue (whyNot); '' when none is set, or while it is the one being made.
   */
  const boundHeld = () => (etat.bound && !etat.working?.montage ? whyNot() : '');
  /**
   * (0.6.253, generer-maquette.md, « Générer grisé, cliqué ») A press on « Générer » greyed, or its keys: its
   * reason in its bubble, and what lacks lights up, the prompt with the cursor in it (an accent ring that pulses
   * twice), or the case of the image that is missing. Nothing is made. Lit, it generates. What greys it
   * is read from the Studio (greyedWhy), as form() greys it: not from the button, which may be of a drawing before.
   */
  function pressGo(go = etat.goButton, event = null) {
    // Une création est en cours : « Créer ensuite » met celle-ci au bout de la file.
    const next = !etat.bound && queues(),
      why = away() ? null : greyedWhy(next ? 'next' : '');
    // The second click of a double click on « Créer », become « Créer ensuite » under the pointer: no copy of the take
    // just asked in the queue.
    if (next && event?.detail > 1) return;
    if (!why) return studio.generate();
    if (!go) return;
    go.title = why.text;
    if (called) {
      clearTimeout(called.timer);
      called.element.classList?.remove?.('is-called');
    }
    const target =
      why.light === 'prompt'
        ? document.querySelector?.('#studio-view .studio-prompt-field')
        : why.light
          ? document.querySelector?.(`#studio-view .studio-slot[data-slot="${why.light}-0"]`)
          : null;
    if (target) {
      // Taken away first, so that a second press pulses again.
      target.classList?.remove?.('is-called');
      void target.offsetWidth;
      target.classList?.add?.('is-called');
      called = { element: target, timer: setTimeout(() => target.classList?.remove?.('is-called'), 1600) };
      if (why.light === 'prompt') document.querySelector?.('#studio-prompt')?.focus?.();
    }
    // After the focus, which shows the bubble of the prompt; after the title is taken by the bubbles too.
    queueMicrotask(() => sayTip(go));
  }
  /** Ce qu'on demande maintenant attend son tour : une création est en route, ici, dans le Chat ou dans une bobine. */
  const queues = () => ownWork() || Boolean(file?.enCours() || file?.attendent().length);
  /** Ce qui grise « Créer ensuite », en plus de ce qui grise « Créer » : la file pleine, une création payante. */
  function nextHeld() {
    if (file?.pleine()) return `La file est pleine : ${file.max} créations attendent.`;
    return current()?.cloud ? 'Une création payante ne se met pas en file : attendez la fin de celle en cours.' : '';
  }
  // (0.6.480) The engine starts (engineWait): no model is ready yet. (0.6.503) Installed the first time (minutes): said
  // so, as its screen says it.
  const engineHeld = () => (etat.info?.engine?.state === 'installing' ? 'Le moteur de génération s’installe.' : 'Le moteur de génération démarre.');
  /** « Créer »: its words, and all that greys it, each with why. */
  function goControl(workflow, finish, { heldGpu, busyElsewhere, chatBusy }) {
    const draft = drafts[etat.mode];
    // (0.6.466) A take of the Studio itself being made (or the moment to the next one of its queue): « Créer ensuite »
    // over the bar that fills, the form free. Requests paused in this conversation: « Reprendre · n ».
    // (0.6.600, lot 4) A take of the bobine set here never goes into the queue of the Studio (it would be made outside
    // the bobine): « Créer » waits, greyed, why in its bubble (boundHeld), as the « Créer » of the bobine did.
    const heldForReel = boundHeld(),
      next = !etat.bound && queues(),
      goes = next ? ' is-next' : '';
    // (0.6.253) Greyed, it still answers (greyable): its reason in its bubble, and what lacks lights up (pressGo).
    const go = aiTarget(greyable(button('primary studio-go' + goes, '', event => pressGo(go, event))), 'generate'),
      label = node(
        'span',
        'studio-go-label',
        next
          ? 'Créer ensuite'
              // (22/12) « Changer d'angle » : « Créer », le même mot que sous le plateau de la caméra, à sa droite.
              : finish
                ? FINISH[finish.verb].go
                : cloudStudio.cloudGo(workflow, draft) || 'Créer',
      ),
      fill = node('span', 'studio-go-bar');
    etat.goButton = go;
    fill.setAttribute('aria-hidden', 'true');
    go.append(label, fill);
    go.title =
      (answering()
        ? 'Créer la proposition de Moodix AI'
        : finish
          ? FINISH[finish.verb].go
          : cloudStudio.cloudGoTip(workflow, draft) || 'Créer') +
        ` (${MODIFIER}+Entrée)`;
    // Nothing to make without a prompt (55): greyed, said in its tooltip; Moodix AI stays. (0.6.256) Agrandir and
    // Interpoler need none, nor any input but their take.
    const blank =
      !draft.prompt.trim() &&
        !etat.checking &&
        !refilming() &&
        !finish &&
        !promptless(etat.mode) &&
        !turned() &&
        !(etat.bound && etat.boundAll);
    // (0.6.253, A10 « Moodix AI écrit ») Nor while the chat answers (`blocked`, which generate refuses).
    go.disabled = etat.enriching || Boolean(etat.working) || Boolean(workflow.unavailable) || blank || Boolean(busyElsewhere) || Boolean(chatBusy);
    if (blank && !etat.working) {
      go.title = blankWhy();
      go.classList.add('is-blank');
    }
    if (heldForReel) {
      go.disabled = true;
      go.title = heldForReel;
    }
    // (0.6.188, capture 96) Nor without an input its model cannot do without (the start image of Wan 2.2, the video
    // and the character of SCAIL-2): greyed, its tooltip says which.
    const missing =
      !etat.working && !blank && !answering() && !etat.checking && !finish ? inputMissing(workflow, draft.inputs, etat.extending) : '';
    if (missing) {
      go.disabled = true;
      go.title = missing;
    }
    // (0.6.555, capture 1e) Nor the image of Objet 3D the engine refused for its background: why in its bubble.
    const refusedImage = !etat.working && !missing && !answering() && !etat.checking ? heldObject() : '';
    if (refusedImage) {
      go.disabled = true;
      go.title = refusedImage;
      go.classList.add('is-unavailable');
    }
    // (0.6.477, B24, B27) Nor a box placed for MOSS Image without its words, a layout too long (layout-editor.mjs).
    if (!etat.working && !blank && !missing && !etat.checking && !finish) boxes.grey(go, workflow);
    // (0.6.450) Nor a size the card of this computer cannot make, when the page has no other to offer.
    const tooLarge = finish && !etat.working ? finishHeld(workflow) : '';
    if (tooLarge) {
      go.disabled = true;
      go.title = tooLarge;
      go.classList.add('is-unavailable');
    }
    // (0.6.240) Nor a camera its model does not make, nor the one of a clip too long for it: greyed, its tooltip
    // says which, and it follows the plateau in place (refilmGate, called by its gestures).
    etat.refilmGate = null;
    if (refilming() && !etat.working && !next && !go.disabled) {
      const lit = go.title;
      etat.refilmGate = () => {
        const held = refilmRefusal(workflow);
        go.disabled = Boolean(held);
        go.title = held || lit;
        go.classList.toggle('is-unavailable', Boolean(held));
      };
      etat.refilmGate();
    }
    // The only model of this mode cannot run here: « Créer » is greyed and says why.
    if (workflow.unavailable) {
      go.title = workflow.unavailable;
      go.classList.add('is-unavailable');
    }
    // One creation at a time (0.6.81): greyed while another conversation makes one, and why.
    if (busyElsewhere && !workflow.unavailable) {
      go.title = busyElsewhere;
      go.classList.add('is-unavailable');
    }
    if (chatBusy && !workflow.unavailable) {
      go.title = chatBusy;
      go.classList.add('is-unavailable');
    }
    if (!etat.working && enChemin()) {
      etat.attendait = true;
      go.disabled = true;
      go.title = EN_CHEMIN;
    }
    // (0.6.452) Nor while the dictation listens or writes in the prompt: its words are not there yet. (0.6.455) What
    // it would be without, kept for its end (goable).
    if (dictating() && !etat.working && !finish && !workflow.unavailable) {
      undictated.set(go, [go.disabled, go.title]);
      go.disabled = true;
      go.title = DICTATING;
    }
    // A take of the Chat of this conversation, followed here (watch, 0.6.96): one creation at a time.
    if (etat.working?.chat) go.title = BUSY_HERE;
    // (0.6.466) « Créer ensuite »: greyed for its own reasons (greyedWhy), said in its bubble, lit by a press as « Créer »
    // is.
    if (next) {
      const why = greyedWhy('next');
      undictated.delete(go);
      go.disabled = Boolean(why);
      go.classList.toggle('is-blank', why?.light === 'prompt');
      go.classList.toggle('is-unavailable', Boolean(why) && !why.light);
      go.title = why?.text || NEXT_TIP;
      go.setAttribute('aria-label', 'Créer ensuite');
    }
    return { go, label, next };
  }
  return { heldObject, goable, greyedWhy, pressGo, queues, nextHeld, goControl };
}
