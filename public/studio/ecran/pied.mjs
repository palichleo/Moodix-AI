/**
 * Sous le prompt : « Créer » et ce qui se tient à côté ou à sa place ; sous l’écran, ce qui a manqué.
 */
import { heldCause } from '../../creation-mots.mjs';
import { MODIFIER } from '../mots.mjs';

export function piedDuPrompt(studio) {
  const {
    etat, node, gpuError, recoverGPU, answering, boundChoice, triesStepper, enChemin, telechargement, button, decline,
    render, advanceRow, wholeInBubble, askBox,
  } = studio;
  /** The foot of the prompt: « Créer » and what stands beside it or in its place. What « Télécharger » shows, or null. */
  function goGroup(workflow, foot, screen, { go, label, next, heldGpu }) {
    // (0.6.600, PlanVideo) At the right of the foot of the prompt: « − 1 + » (how many versions), then « Créer ». While
    // a take is made, the button is the bar that fills, « Arrêter » at its right after a rule.
    const group = node('div', 'studio-go-group'),
      glass = node('div', 'studio-go-glass' + (next ? ' is-next' : ''));
    // A proposal of Moodix AI waits for this button: it alone is lit, as « Valider » in the conversation.
    if (answering()) glass.className += ' is-asked';
    // (0.6.600, lot 4) A take of the bobine: « 1 / n » in the place of « − 1 + ».
    const choice = etat.bound ? boundChoice() : triesStepper();
    if (choice) group.append(choice);
    glass.append(go);
    group.append(glass);
    // (0.6.480, maquette-studio-sans-modele) The model in hand is not on this computer: « Télécharger · 17,7 Go » in
    // the place of « Créer », in its glass; what it lacks in amber above them. (Merged with the queue, 0.6.466) Nor
    // between two requests of the queue (`next`): « Créer ensuite » stays, greyed with that reason (greyedWhy).
    const absent =
      workflow.missing && !enChemin() && !etat.working && !next && !answering() && !etat.checking && !heldGpu ? telechargement.bouton(workflow) : null;
    if (absent) {
      group.replaceChildren(absent.glass);
      etat.goButton = absent.go;
      if (absent.pane) {
        screen.className += ' has-license';
        screen.append(absent.pane);
      }
    }
    // The character Moodix AI made, on the screen: kept, made again, or everything stopped.
    if (etat.checking && etat.mode === 'image' && !etat.working) {
      group.className += ' is-checking';
      label.textContent = 'OK';
      go.title = `Garder ce personnage : le remplacement se lance (${MODIFIER}+Entrée)`;
      go.disabled = false;
      const again = button('secondary studio-again', 'Autre image', () => etat.checking.resolve('again'), 'dice');
      again.title = 'Faire une autre image du personnage, avec le prompt ci-contre';
      const stop = button('secondary studio-decline', 'Annuler', () => etat.checking.resolve('cancel'));
      stop.title = 'Arrêter le remplacement';
      const question = node('span', 'studio-check-question', 'Ce personnage vous convient ?');
      group.replaceChildren(question, stop, again, go);
    }
    if (answering()) {
      // « Refuser » at the left of « Créer ».
      const no = button('secondary studio-decline', 'Refuser', () => decline());
      no.title = 'Refuser cette proposition de Moodix AI';
      group.replaceChildren(no, ...group.children);
      group.classList.add('is-proposal');
    }
    if (heldGpu) {
      // The only thing to do (54): « Libérer le GPU » in place of « Créer », the same glass and size.
      const free = button(
        'studio-go studio-recover',
        '',
        async () => {
          free.disabled = true;
          await recoverGPU();
          etat.freedUntil = Date.now() + 4000;
          render();
          setTimeout(() => render(), 4100);
        },
        'chip',
      );
      free.append(node('span', 'studio-go-label', 'Libérer le GPU'));
      free.title = 'La carte graphique est restée prise par la dernière génération : la libérer';
      const held = node('div', 'studio-go-glass');
      held.append(free);
      group.replaceChildren(held);
      group.classList.add('is-held');
    }
    foot.append(group);
    if (etat.working) foot.replaceChildren(advanceRow(), ...foot.children);
    else [etat.advance, etat.advanceAt] = [null, '0%'];
    return absent;
  }
  /** What is said in one line: why the take failed or what it cost, under the screen; what Moodix AI asks, under the prompt. */
  function sayUnder(promptField, absent, heldGpu) {
    // (0.6.456) The card held, its screen says so (54), but « Échec » alone told nothing of why the take failed: that,
    // as the server says it, under the screen as any failure. (0.6.466) Then what waits in the queue of this
    // conversation, paused, and why (waitLine). Not while « Télécharger » stands in the place of « Reprendre ».
    const failed =
      absent && etat.failure === 'Génération arrêtée.' ? '' : heldGpu ? heldCause(gpuError()) : heldCause(etat.failure) || etat.failure;
    // (0.6.474) The line under the screen, over its bar (studio/scene.css, .studio-under): one line high, cut at its end,
    // whole in its bubble.
    const under = node('div', 'studio-under');
    if (failed) {
      const alert = node('p', 'studio-error', failed);
      alert.setAttribute('role', 'alert');
      under.append(alert);
      wholeInBubble(alert);
    } else if (etat.billed && !etat.working) {
      // (0.6.747, relecture 2, R2-10) A CLOUD take billed more than agreed: said under the screen, never left unsaid.
      const said = node('p', 'studio-error studio-billed', etat.billed);
      said.setAttribute('role', 'status');
      under.append(said);
      wholeInBubble(said);
    } else if (absent?.line) {
      under.append(absent.line);
      wholeInBubble(absent.line);
    }
    // (0.6.552, the mock-up of 1/12, c1 and c2) The question of Moodix AI over the pieces, while its proposal waits:
    // nothing starts before its answer (the server holds it), typed or said, sent as a message of the conversation.
    const ask = etat.proposal?.question && answering() ? askBox(etat.proposal) : null,
      // (What comes under the prompt, in the panel: before the pieces.)
      below = (element, after) => element.parentNode?.insertBefore?.(after, element.nextSibling ?? null);
    if (ask) below(promptField, ask);
    // (0.6.600, lot 4, his choice 5) A take of the bobine that could not be created: « Échec » and why, in amber, under
    // the prompt, as its card of « À créer » said it (the screen shows the bobine then).
    if (etat.bound?.element?.failed && !etat.working) {
      const said = node('p', 'studio-error studio-reel-failed', 'Échec · ' + etat.bound.element.failed);
      said.setAttribute('role', 'alert');
      below(ask ?? promptField, said);
      wholeInBubble(said);
    }
    return under;
  }
  return { goGroup, sayUnder };
}
