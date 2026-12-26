/**
 * Le Studio dessiné : la colonne de ce qui s’écrit, l’écran, « Créer » et ce qui l’entoure.
 */
import { icone } from '../../composants/noeud.mjs';
import { ICONES as ICONES_DES_PRISES } from '../file.mjs';
import { FINISH, promptless } from '../mots.mjs';
import { canonical, imageFile, videoFile } from '../valeurs.mjs';

export function formulaire(studio) {
  const {
    etat, node, notice, gpuBlocked, telechargement, offered, current, message, engineStarts, engineWait, engineDown,
    presetShown, answering, applyPreset, goControl, goGroup, sayUnder, showTable, grained, montage, locked, baselines,
    snapshot, paintSave, drafts, finishOn, textarea, refilming, animatedStart, syncSoon, improvable, goable, sayBlank,
    aiTarget, distribution, castMembers, enrichRow, placeImage, placeVideo, lyricsOf, shownModel, finishPiece,
    soundLine, inputs, unavailableNote, finishBlock, refilmBlock, shapeBlock, loraBlock, rareLines, boxesLine,
    rareBlock, modelLine, kindsBar, screenKeys, stage, elseHeld, pageHeld, litShown, screenMode, railTake, takeActions,
    loupe, objectTools, mediaTransport, screenTools,
  } = studio;
  /**
   * The four blocks: Entrée, the preview with « Générer », Réglages, Sortie. Their places
   * depend on the width only: three columns and the output under them when wide.
   */
  function form() {
    // (0.6.480) The button of a download as last drawn (sayFetch fills it): drawn again below, or not at all.
    telechargement.dessine();
    const list = offered(),
      workflow = current();
    if (!etat.info.enabled) return message('La génération locale est désactivée.');
    // (0.6.480) The generation engine starts: no model is ready until it is (« Aucun modèle prêt » for ten seconds on a
    // computer that has them all, 27/11). Said, the Studio as it will be; drawn whole once it is ready.
    // (0.6.479) Not while a download prepares it (a new installation) and the model in hand shows it: its button says
    // so, « Préparation… » (sayFetch); this screen beside it said the engine started. A download under way elsewhere is
    // looked for first (watchFetch).
    if (engineStarts() && !list.some(item => !item.unavailable) && !(workflow?.missing && telechargement.enCours())) {
      if (workflow?.missing) telechargement.guetter(workflow);
      return engineWait();
    }
    // (0.6.480) Nor while it is stopped or failed: that, and not the models, is what to look at.
    if (!workflow && engineDown()) return message(engineDown());
    // (0.6.480) A licence to read for another model than the one in hand now: left (« Télécharger » again).
    telechargement.enMain(workflow);
    if (!workflow)
      return message(
        etat.mode === 'audio'
          ? 'Aucun modèle de son prêt : téléchargez les modèles de musique et de bruitages dans Paramètres › Création.'
          : 'Aucun modèle prêt pour cette création : vérifiez Paramètres › Création.',
      );
    // The first time a mode shows its model, the settings saved for it come back (not over a
    // proposal of Moodix AI, which sets its own).
    if (!presetShown[etat.mode]) {
      presetShown[etat.mode] = true;
      if (!answering() && !etat.extending) applyPreset(workflow);
    }
    const desk = node('div', 'studio-desk'),
      { write, promptField, foot, finish } = writeColumn(workflow, list),
      seen = screenBlock(workflow, finish),
      { preview, screen, bar, transport } = seen,
      made = goControl(workflow, finish, seen),
      absent = goGroup(workflow, foot, screen, { ...seen, ...made });
    preview.append(sayUnder(promptField, absent, seen.heldGpu), transport.line, bar);
    showTable(preview, workflow, made.go);

    write.classList.add('neuf', 'colonne');
    preview.classList.add('neuf', 'scene');
    desk.append(...[write, preview].map(grained));
    desk.classList.toggle('is-generating', Boolean(etat.working));
    // (0.6.868) The actions of the bobine on the screen follow what the page may do now.
    montage.actsChanged?.();
    // (0.6.466) Not by a take of the Studio itself: the next request is written meanwhile.
    if (locked()) for (const control of desk.querySelectorAll('textarea, select, input')) control.disabled = true;
    // What « Enregistrer » compares with, until the model is saved: the settings it showed first.
    baselines[workflow.id] ??= canonical(snapshot(workflow));
    paintSave();
    return desk;
  }
  /** Entrée: the column of what the user writes and hands over, and its settings. */
  function writeColumn(workflow, list) {
    const draft = drafts[etat.mode],
      write = node('section', 'studio-block is-input studio-write');
    write.setAttribute('aria-label', 'Entrée');

    // Entrée: what the user writes and hands over.
    // (0.6.207) A continuation has no banner above the prompt any more (« Suite de la prise 5 : … », « Annuler »):
    // its clip is the first piece of the plateau, « À prolonger » (prolongPiece).
    // What a proposal of Moodix AI says of itself, as on its card in the chat: an image the user
    // named that it does not transmit (the continuation of a video by LTX 2.5 takes none), a model
    // used in place of the one asked for. Nothing else showed it here. At the head of the column:
    // under the cases it was out of sight in a window of 720 px (the column scrolls in itself).
    if (answering())
      for (const note of etat.proposal.request.notes ?? []) {
        const line = node('p', 'studio-proposal-note', String(note)),
          tip = etat.proposal.request.noteTips?.[note];
        // (0.6.547) A few words; the rest in the bubble under the pointer (it comes with the model).
        if (tip) line.dataset.tip = tip;
        write.append(line);
      }
    // (0.6.256) Agrandir, Interpoler: their prompt greyed, empty, why under the pointer; the one of the page kept.
    const finish = finishOn();
    const object = promptless(etat.mode);
    const promptField = node('div', 'studio-field studio-prompt-field is-wide');
    const foot = node('div', 'studio-prompt-foot');
    if (object) {
      promptField.className += ' is-object';
    } else {
      const named = node('label', 'sr-only', 'Prompt');
      named.htmlFor = 'studio-prompt';
      write.append(named);
      const needless = finish ? FINISH[finish.verb].needless : '';
      const prompt = textarea(
        // (0.6.240) A clip filmed again: the clip says what is filmed. Its field is empty and closed meanwhile; the
        // prompt of the video being written stays in its draft, neither shown nor sent.
        refilming() || needless ? '' : draft.prompt,
        8,
        needless
          ? ''
          : refilming()
          ? 'Rien à écrire : seule la caméra change.'
          : etat.extending
            ? 'Ce qui se passe ensuite…'
          : etat.mode === 'image'
            ? 'Décrivez votre image…'
            : etat.mode === 'video'
              ? workflow.follows
                ? 'Décrivez la vidéo avec votre personnage…'
                : animatedStart()
                  ? 'Décrivez le mouvement…'
                  : 'Décrivez votre vidéo…'
              : 'Décrivez votre son…',
        value => {
          draft.prompt = value;
          // (0.6.600, lot 4) To the take of the bobine set here, a moment after the last key.
          syncSoon();
          // « Enrichir le prompt » waits for a few words; « Générer », for one.
          improvable();
          goable();
          // (0.6.200) The empty screen says nothing from the first key, and again when it is all taken away.
          sayBlank();
        },
      );
      prompt.id = 'studio-prompt';
      if (refilming() || needless) prompt.disabled = true;
      prompt.maxLength = 4000;
      aiTarget(prompt, 'prompt');
      promptField.append(prompt);
      if (etat.bound && !etat.bound.sound && etat.mode === 'video')
        distribution.underline(prompt, castMembers()?.filter(member => etat.bound.element.cast?.some(item => item.id === member.id)) ?? []);
      if (needless) {
        promptField.className += ' is-needless';
        promptField.title = prompt.title = needless;
      } else if (!refilming()) {
        promptField.className += ' has-enrich';
        foot.append(enrichRow());
      }
    }
    if (etat.enriching) promptField.classList.add('is-improving');
    write.append(promptField);
    // An image pasted (Ctrl+V) or dropped anywhere on the column: in the first free slot.
    write.ondragover = event => {
      if (!event.dataTransfer?.types?.includes?.('Files')) return;
      event.preventDefault();
      write.classList.add('is-dropping');
    };
    write.ondragleave = event => {
      if (!write.contains?.(event.relatedTarget)) write.classList.remove('is-dropping');
    };
    write.ondrop = event => {
      write.classList.remove('is-dropping');
      const file = imageFile(event.dataTransfer?.files),
        clip = file ? null : videoFile(event.dataTransfer?.files);
      if (!event.dataTransfer?.files?.length) return;
      event.preventDefault();
      if (file) placeImage(workflow, file);
      else if (clip) placeVideo(workflow, clip);
      else notice('Seules les images PNG, JPEG ou WebP vont dans les cases.');
    };
    write.onpaste = event => {
      // (0.6.331) Text that comes with a picture of itself (cells of Excel): pasted in the prompt, as in the Chat.
      if (event.clipboardData?.getData?.('text/plain')?.trim()) return;
      const file = imageFile(event.clipboardData?.files);
      if (!file) return;
      event.preventDefault();
      placeImage(workflow, file);
    };
    // (0.6.600) A song's lyrics: in the window of the Réglages (lyricsOf), no longer under the prompt.
    const lyricsLine = lyricsOf(workflow);
    // The input images (a continuation shows only those it takes: subject references, for
    // MiniMax H3). Another model than the last one drawn: their blocks say so for a moment.
    if (shownModel[etat.mode] && shownModel[etat.mode] !== workflow.id) etat.flashUntil = Date.now() + 650;
    shownModel[etat.mode] = workflow.id;
    // (0.6.256) Agrandir, Interpoler: their take alone, in its case « À agrandir » (« À interpoler »).
    const row = finish ? finishPiece(finish) : (soundLine(workflow) ?? inputs(workflow));
    if (row) (object ? promptField : write).append(row);
    promptField.append(foot);

    // (0.6.600, Studio et Bobine réunis, 04/12) What was the column of the Réglages: the model at the right of a line
    // over the prompt, the rest in a small window over the panel of creation, opened by the icon of that line
    // (modelLine); the
    // format and the resolution under the screen (screenTools). Nothing grows when it opens.
    const lacking = etat.extending ? null : unavailableNote(workflow),
      // (0.6.256) Agrandir, Interpoler: the model, then its factor and what it makes; nothing else (its settings are in
      // its page of Paramètres › Modèles).
      finishSize = finish ? finishBlock(workflow, finish) : null,
      // (0.6.250) A clip filmed again: the size it is brought to, in the place of the length.
      shape = finish ? null : refilming() ? refilmBlock(workflow) : shapeBlock(workflow),
      // Those of the user show on a proposal of Moodix AI too: it is made with them (edits).
      styled = workflow.styled && etat.mode !== 'audio' && !etat.extending,
      loras = finish ? null : loraBlock(workflow, styled),
      rare = finish ? [] : rareLines(workflow),
      boxed = finish ? null : boxesLine(workflow),
      windowed = [lacking, finishSize, shape, lyricsLine, boxed, rare.length ? rareBlock(rare) : null, loras].filter(
        Boolean,
      ),
      line = modelLine(workflow, list, windowed);
    write.replaceChildren(...[kindsBar(), line].filter(Boolean), ...[...(write.children ?? [])]);
    return { write, promptField, foot, finish };
  }
  /** The preview: the screen, what is said over it, and its bar. */
  function screenBlock(workflow, finish) {
    const preview = node('section', 'studio-block is-preview studio-center');
    preview.setAttribute('aria-label', 'Aperçu et génération');
    // (0.6.821) It takes the keys of its player when it is pressed, as the screen of the bobine does (screenKeys).
    preview.tabIndex = -1;
    preview.onkeydown = screenKeys;

    // The screen: the take under way, the take looked at, else the last of the page; the way back to the bobine at its
    // top right; under it, its bar.
    const staged = stage(),
      { screen } = staged,
      head = node('div', 'studio-screen-head'),
      heldGpu = gpuBlocked() && !etat.working,
      freed = !heldGpu && !etat.working && Date.now() < etat.freedUntil,
      // A work goes on in another conversation (0.6.81): nothing is made here until its end, said
      // on the line of the step (a proposal of Moodix AI answered here is this conversation's own).
      busyElsewhere = !etat.working && !heldGpu && !answering() && !etat.checking ? elseHeld() : '',
      // Une opération de la page (une conversation qui s'ouvre) : « Créer » attend un instant, grisé.
      chatBusy = !etat.working && !heldGpu && !answering() && !etat.checking && !etat.ai && !busyElsewhere ? pageHeld() : '',
      step = node(
        'p',
        'studio-progress' + (heldGpu ? ' is-alert' : ''),
        heldGpu
          ? 'Carte graphique encore prise'
          : freed
            ? 'GPU libéré. Le modèle peut redémarrer.'
            : busyElsewhere
              ? busyElsewhere.replace(/ : .*$/, '')
              : (etat.working?.label ?? ''),
      ),
      // What Moodix AI understood, while its proposal waits (0.6.95, studio-explain.mjs). (0.6.540) Kept while its
      // light is: during its take, in the place of the step, and after a stop, unless the line has more to say then.
      litLine = litShown()?.explain ?? null,
      alert = heldGpu || freed || Boolean(busyElsewhere),
      explain =
        (answering() || etat.ai) && etat.proposal?.explain ? etat.proposal.explain : litLine && (etat.working || !alert) ? litLine : null;
    etat.busyDrawn = busyElsewhere + '|' + chatBusy;
    // The line of a proposal answered, or replaced, is let go (it watched its width).
    const said = etat.proposal?.explain ?? litLine;
    if (etat.explaining && etat.explaining !== said) etat.explaining.dispose();
    etat.explaining = said;
    step.id = 'studio-progress';
    step.setAttribute('role', 'status');
    step.hidden = Boolean(explain) || (!etat.working && !heldGpu && !freed && !busyElsewhere);
    // How long the take under way has been in the making (0.6.93), beside its step: not among what
    // the status says aloud, which would read it every second.
    etat.elapsedNode = etat.working ? node('time', 'studio-elapsed', etat.working.time ?? '') : null;
    if (etat.elapsedNode) {
      etat.elapsedNode.setAttribute('aria-hidden', 'true');
      step.append(etat.elapsedNode);
    }
    head.append(step);
    if (explain) screen.append(explain.element);
    // (One row at the top of the screen: its tag, then what Moodix AI understood. (0.6.895) Nothing at its right any
    // more: « Voir la bobine » is gone, the bobine comes on the screen by a click on its track.)
    const top = node('div', 'studio-screen-top');
    // (0.6.868, maquette « lecteur V7 ») The number of its take at the top left of the player, as on the bobine: no
    // longer on the picture. (0.6.926) « ▶ 65 »: the pictogram of its kind, its number, no word.
    const tag = node('span', 'player-tag' + (staged.coming ? ' is-coming' : ''));
    tag.hidden = staged.said === null;
    if (!tag.hidden) tag.append(...(staged.kind ? [icone(ICONES_DES_PRISES[screenMode()] ?? 'play', 'petite')] : []), node('span', '', 'Prise ' + staged.said + (staged.projet ? ' (' + staged.projet + ')' : '')));
    staged.frame.append(tag);
    top.append(head);
    preview.append(top, screen);
    // (0.6.600) Under the screen, its bar follows what is looked at: the actions of the take at its left, in icons,
    // their names in their bubbles; its reading in the middle; the format and the resolution at its right, always
    // there.
    // (0.6.868, maquette « lecteur V7 ») The actions at the right of the media, in a column of icons that unfolds under
    // the pointer (their names); under the screen, the fine line of progress at the joint, then the time, the reading,
    // the format and the full screen: the same places under a clip, an image (its reading greyed) and the bobine.
    const bar = node('div', 'studio-screen-bar'),
      acts = node('div', 'studio-bar-acts player-acts'),
      onScreen = railTake();
    if (onScreen) {
      const row = takeActions(onScreen, 0);
      // (Each makes a creation: not while another conversation makes one, 0.6.81.) (0.6.466, D7) A take of the Studio
      // being made: each greyed with why (RAIL_HELD), the form free; a take of the Chat or of the Bobine: held.
      row.inert = locked() || Boolean(busyElsewhere);
      if (row.inert) row.classList.add('is-held');
      // (0.6.256) On the page Agrandir (Interpoler) of this take: its button pressed; pressed again, the page is left.
      const pressed =
        finish?.record.id === onScreen.id
          ? [...row.children].find(child => String(child.className).split(' ').includes('output-action-' + finish.verb))
          : null;
      if (pressed) {
        pressed.className += ' is-on';
        pressed.setAttribute('aria-pressed', 'true');
      }
      // (0.6.258, lot 6) An image made larger, the image it was made from still there: « Comparer ».
      if (loupe.depuis(onScreen)) row.append(loupe.bouton());
      acts.append(row);
    } else {
      const turns = objectTools();
      if (turns) acts.append(turns);
    }
    const transport = mediaTransport();
    staged.over.append(acts);
    bar.append(transport, screenTools(workflow));
    return { preview, screen, bar, transport, heldGpu, busyElsewhere, chatBusy };
  }
  return { form };
}
