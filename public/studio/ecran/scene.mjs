/**
 * L’écran : la prise montrée, celle qui se fait, ou ce qu’il dit quand il est vide.
 */
import { PIECE_WORDS as WORDS } from '../../pieces.mjs';
import { screenKind } from '../../take-tile.mjs';
import { FRAME, IMAGE_TYPES, promptless } from '../mots.mjs';
import { frameSize, mediaOf } from '../valeurs.mjs';

export function scene(studio) {
  const {
    etat, node, icon, gpuBlocked, gpuMade, drafts, current, finishOn, formShape, readoutText, screenMode, animatedStart,
    screenShape, lightFrame, loupe, result, enlarged, forgetMedia, boxes, sayBlank, refilming, carrying, objectImage,
    inspect, inspectFile, reshape, castMark, underWay, kept, ownRuns, shapeOf, workingStart, hushScreen, sayScreen,
    montage, lookAt, lookOf, render,
  } = studio;
  let laidOut = false; // the stage was in sight at the last look: its screen eases to a new shape
  // (0.6.255) What the column of the actions takes at the right of the frame: 16 px, then its buttons of 54.
  const RAIL_ROOM = 70;
  // (0.6.261) Its buttons unfolded: 112 px wide, as tall as folded (54), so that nothing moves under the pointer.
  const RAIL_OPEN = 112;
  /**
   * (0.6.261) How far the column unfolded goes to the left, over the frame: what the stage lacks at its right for
   * its 58 px more (never more: the button keeps the place it had folded under the pointer).
   */
  function railShift(frame, size) {
    const width = frame.parentElement?.clientWidth ?? 0,
      right = (width - size.width) / 2 - RAIL_ROOM,
      more = RAIL_OPEN - (RAIL_ROOM - 16);
    return width > 0 ? Math.max(0, Math.min(more, Math.ceil(more - right))) : 0;
  }
  /** The number the take under way will have: the counter of the project, else the last one + 1. */
  function upcomingTake() {
    if (Number.isInteger(etat.nextTake) && etat.nextTake > 0) return etat.nextTake;
    return 1 + Math.max(0, ...etat.runs.flatMap(record => (record.outputs ?? []).map(output => output.take ?? 0)));
  }
  /** (0.6.602) What a proposal of Moodix AI would make, in a few words: « une image », « une vidéo de 0:05 ». */
  function proposedWords() {
    const kind = etat.proposal?.mode ?? etat.mode,
      seconds = Number(drafts.video?.[etat.extending ? 'extension' : 'length']);
    if (kind === 'video') {
      if (!Number.isFinite(seconds) || seconds <= 0) return 'une vidéo';
      const whole = Math.round(seconds);
      return `une vidéo de ${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
    }
    return { image: 'une image', audio: 'un son', object: 'un objet 3D' }[kind] ?? 'une création';
  }
  /**
   * (0.6.466) What a take of the Studio is asked with, frozen as it is asked: its mode, a copy of its draft, its page
   * (a clip continued or filmed again, the page Agrandir, the picture of « Animer »), its shape and its readout. The
   * form is free while it is made: the screen shows it from this, not from what is being written for the next one.
   */
  function lookNow() {
    return {
      mode: etat.mode,
      draft: JSON.parse(JSON.stringify(drafts[etat.mode])),
      follows: Boolean(current()?.follows),
      extending: etat.mode === 'video' ? etat.extending : null,
      refilmId: etat.mode === 'video' ? etat.refilmId : null,
      finishing: finishOn() ? { ...etat.finishing } : null,
      animated: etat.animated,
      looked: Boolean(etat.looked),
      shape: formShape(),
      readout: readoutText(current(), { asked: true }),
    };
  }
  /**
   * The screen: a frame at the format of the take shown (of what will be made while one is made,
   * or with none), as large as the stage allows. It eases from the shape it had to the new one,
   * across formats and across modes, and follows the window when it is resized.
   */
  function stage() {
    // (0.6.466) The mode of what is on the screen: the one of the take of the Studio being made, whatever page the
    // form shows meanwhile (Image while a sound is made: its bars, not a frame).
    const mode = screenMode();
    const screen = node('div', 'studio-screen'),
      box = node('div', 'studio-stage'),
      // While a creation is being made the frame is its own (the picture so far). (0.6.256, captures A05 and B09)
      // A take made larger or smoother stays on it meanwhile, veiled, a band of light going down over it.
      finished = etat.working?.finish && mode === mediaOf(etat.working.finish.record) ? etat.working.finish.record : null,
      // (0.6.256, capture A07) After « Animer »: its picture, the start of the video to make, in place of the last clip.
      start = finished ? null : animatedStart(),
      last = start ? null : (onStage() ?? finished),
      frame = node(
        'div',
        'studio-frame' +
          (mode === 'audio' ? ' is-audio' : '') +
          (promptless(mode) ? ' is-object' : '') +
          (etat.working ? ' is-busy' : '') +
          (finished ? ' is-finishing' : '') +
          (last ? ' has-result' : '') +
          (start ? ' has-start' : '') +
          (!last && !start && !etat.working && !gpuBlocked() ? ' is-empty' : '') +
          (gpuBlocked() && !etat.working ? ' is-held' : ''),
      ),
      // (The card held, 54: the take that held it is drawn at the format chosen, as every take is.)
      next = screenShape();
    const take = last?.outputs?.[0]?.take,
      numbered = Number.isInteger(take),
      // While a take is made: the number it will have, in the accent, instead of its format.
      coming = etat.working && !numbered ? upcomingTake() : null;
    const light = node('canvas', 'studio-frame-light');
    light.setAttribute?.('aria-hidden', 'true');
    // Not under a take being made (its own picture comes), nor under the card held.
    lightFrame(light, etat.working || gpuBlocked() ? null : last);
    frame.append(
      light,
      node('span', 'studio-frame-fill'),
      node(
        'span',
        'studio-frame-label' + (numbered ? ' is-take' : coming ? ' is-take is-coming' : start ? ' is-take is-start' : ''),
        numbered ? 'PRISE ' + take : coming ? 'PRISE ' + coming : start ? WORDS.start_image.toUpperCase() : next.label,
      ),
    );
    etat.blankLines = null;
    loupe.oublier();
    if (mode === 'audio') {
      const bars = node('div', 'studio-bars');
      bars.setAttribute('aria-hidden', 'true');
      for (let index = 0; index < 48; index++) {
        const bar = node('span');
        bar.style.height = 16 + Math.round(76 * Math.abs(Math.sin(index * 0.41) * Math.cos(index * 0.13))) + '%';
        bars.append(bar);
      }
      frame.append(bars);
    }
    if (gpuBlocked() && !etat.working) {
      // The card stays held by the last generation (etats-maquette.md, 54): its take veiled, at its
      // format, « ÉCHEC » (nothing was kept) and « ARRÊTÉE », and what to do.
      if (etat.seenPreview) {
        const picture = node('img', 'studio-held-picture');
        Object.assign(picture, { src: etat.seenPreview, alt: '', draggable: false });
        frame.append(picture);
      }
      const veil = node('div', 'studio-held-veil');
      veil.setAttribute('role', 'alert');
      // The same words as in the chat (54b); « Libérer le GPU » says what to do, under it. (0.6.456) Why the take
      // failed is said under the screen (preview): in a screen of 9:16, 150 px wide at 1280 × 720, it went out of it.
      // (0.6.463) Its take made and kept, the card alone held after it (the engine could not say it was free again):
      // neither « ÉCHEC » nor « Rien n’a été enregistré », which were false then; the take is in the Sortie.
      const made = gpuMade();
      const said = node('p', 'studio-held-text');
      said.append(
        node('span', 'studio-held-words', 'La carte graphique est restée prise par la dernière génération.'),
        node('span', '', made ? ' La prise est faite : elle est dans les Prises.' : ' Rien n’a été enregistré.'),
      );
      veil.append(node('p', 'studio-held-kicker', made ? 'Carte prise' : 'Arrêtée'), said);
      frame.append(...(made ? [] : [node('span', 'studio-failed-chip', 'Échec')]), veil);
    } else if (start) {
      // At half its light: no take yet, the picture the video will start from.
      const picture = node('img', 'studio-frame-start');
      Object.assign(picture, { src: start.preview, alt: '', draggable: false });
      frame.append(picture);
    } else if (last) {
      frame.append(result(last));
      if (finished) {
        const band = node('span', 'studio-finish-band');
        band.setAttribute('aria-hidden', 'true');
        frame.append(band);
      } else if (enlarged(last)) frame.append(...loupe.poser(last, result(last), frame));
    } else if (!etat.working) {
      // Nothing made in this mode yet (etats-maquette.md, 55). (0.6.253, generer-maquette.md, A00) No sentence of
      // help any more, nor the Éclipse: the format and the size of what will be made, in mono, in the middle
      // (sayBlank). A sound keeps its bars.
      // (0.6.907, Léo le 13/12 : « je peux cliquer sur play, j'ai le son du média… alors que je suis plus du tout dans
      // la timeline ») The take the screen kept from the drawing before is let go with it: its player stayed in hand,
      // and the reading under the empty screen read it, unseen.
      forgetMedia();
      const blank = node('div', 'studio-blank');
      etat.blankLines = { size: node('p', 'studio-blank-size') };
      etat.blankLines.size.setAttribute('aria-hidden', 'true');
      // (0.6.477, B20) The boxes waiting for their first one: what to do, above the format and the size.
      blank.append(...boxes.blank(current()));
      // (0.6.555, capture 1a) Objet 3D: the cube, in retreat, without a word.
      if (promptless(mode)) blank.append(icon('cube'));
      blank.append(etat.blankLines.size);
      sayBlank();
      frame.append(blank);
    } else frame.setAttribute('aria-hidden', 'true');
    const shown = node('span', 'studio-readout', readoutText());
    shown.setAttribute('aria-hidden', 'true');
    frame.append(shown);
    // Over the frame, at its size, never clipped by it. No « i » on the screen: a click on a
    // creation of the Sortie shows it whole with its details.
    // The step under way is in the head of the screen, « Arrêter » in the Double verre (form).
    const over = node('div', 'studio-frame-over');
    // Drawn at the previous shape first, so the browser has something to ease from.
    // (0.6.867) While it eases (a format chosen again before the last one is reached, the Studio drawn again meanwhile):
    // from where it is on the page, not from where it was going.
    const still = globalThis.document?.querySelector?.('#studio-view .studio-frame')?.getBoundingClientRect?.(),
      from =
        still?.width > 0 && still?.height > 0
          ? { width: Math.round(still.width), height: Math.round(still.height) }
          : (etat.drawn ?? (next.ratio > 0 ? frameSize(next.ratio) : FRAME));
    for (const element of [frame, over]) {
      element.style.width = from.width + 'px';
      element.style.height = from.height + 'px';
    }
    const future = node('span', 'studio-frame-next');
    future.hidden = true;
    future.setAttribute('aria-hidden', 'true');
    box.append(frame, over, future);
    // (0.6.477) The boxes of MOSS Image over the frame while they are drawn, the eye of a take made with them
    // (layout-editor.mjs); not while a take is made, nor over a picture of another page.
    if (!etat.working && !gpuBlocked() && !refilming() && !start && !finishOn())
      boxes.layer(over, { blank: Boolean(etat.blankLines), record: last });
    screen.append(box);
    // A take of the Sortie, or a file of the computer, dropped on the screen: shown there with what
    // made it (inspect, inspectFile). Not an image of a case, which only changes case.
    // (0.6.566, his word of 1/12: « on peut pas drag and drop dans le truc vide là, dans l'image de l'objet ») In
    // the page Objet 3D, the screen is the large empty place under the pointer: an image dropped there is the image
    // of the object, as in its small case (it was shown with what made it, and the case stayed empty).
    const takes = event => Boolean(etat.carried) || (!etat.dragged && [...(event.dataTransfer?.types ?? [])].includes('Files'));
    box.ondragover = event => {
      if (!takes(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      box.classList.add('is-target');
    };
    box.ondragleave = () => box.classList.remove('is-target');
    box.ondrop = event => {
      if (!takes(event)) return;
      event.preventDefault();
      event.stopPropagation?.();
      box.classList.remove('is-target');
      carrying(null);
      const objectPage = promptless(mode);
      if (etat.carried) {
        const record = etat.carried;
        etat.carried = null;
        return objectPage && mediaOf(record) === 'image' ? objectImage({ record }) : inspect(record);
      }
      const [file] = event.dataTransfer.files ?? [];
      if (!file) return;
      if (objectPage && IMAGE_TYPES.includes(file.type)) objectImage({ file });
      else void inspectFile(file);
    };
    etat.watching?.disconnect();
    if (typeof ResizeObserver === 'function') {
      // Called once the stage is laid out, then at every change of its size.
      etat.watching = new ResizeObserver(() => {
        // Another view is shown: nothing to size. Back in sight (16/11): at its size at once, the
        // screen never grows into place as the Studio comes; it eases only from one format to another.
        const there = box.clientWidth > 40 && box.clientHeight > 40;
        if (!there) return void (laidOut = false);
        const still = laidOut ? [] : [frame, over];
        for (const element of still) element.style.transition = 'none';
        reshape(frame, screenShape(), over);
        if (still.length) void frame.offsetWidth;
        for (const element of still) element.style.transition = '';
        laidOut = true;
      });
      etat.watching.observe(box);
    }
    // (0.6.868) The number of the take is said at the top left of the player (render), as on the bobine. (0.6.926,
    // maquette « les boutons d'une prise », étape 4) As in the window of a take: the pictogram of its kind, its number.
    const said = numbered ? take : coming,
      kind = numbered ? screenKind(mediaOf(last), castMark(last)?.kind) : coming ? screenKind(mode) : '';
    return { screen, box, frame, over, said: Number.isInteger(said) ? said : null, projet: numbered ? montage.projetDe(last) : '', kind, coming: Boolean(coming) };
  }
  /**
   * (0.6.255, lot 3) The take whose actions stand in a column at the right of the frame: the one on the screen (the
   * last of its mode while one is made), not a sound, not while a clip is continued nor while the card is held.
   */
  function railTake() {
    // (0.6.466) Of the mode on the screen: that of the take of the Studio being made, the form free meanwhile.
    const mode = screenMode(),
      continued = underWay() ? underWay().extending : etat.extending;
    const onScreen = etat.working ? (kept[mode] ?? ownRuns().find(item => mediaOf(item) === mode) ?? null) : onStage();
    // (0.6.555) Nor an object: none of these actions makes anything of it (its window opens from the Sortie).
    if (!onScreen || mode === 'audio' || promptless(mode) || continued || (gpuBlocked() && !etat.working)) return null;
    // (0.6.256) Nor while the screen shows the start image « Animer » put: no take on it.
    if (animatedStart()) return null;
    return onScreen.external && !onScreen.resource ? null : onScreen;
  }
  /** What the screen shows: the creation just made or opened from the chat, else the last of its mode. */
  function onStage() {
    if (etat.working) return null;
    // (0.6.600) The take clicked in the Prises or on the bobine, of whatever kind, before the last of the page.
    // (0.6.874) Not the last of the conversation on an empty screen the bobine gave back (bare).
    return (
      watchedShown() ?? kept[etat.mode] ?? (etat.bare === etat.mode ? null : ownRuns().find(item => mediaOf(item) === etat.mode)) ?? null
    );
  }
  /** La prise en cours vue depuis la colonne Prises, quel que soit son point de départ. */
  function comingTake() {
    if (!etat.working) return null;
    const look = underWay();
    return {
      of: etat.working,
      mot: etat.working.label,
      apercu: etat.working.preview ?? null,
      take: upcomingTake(),
      // (Le même que sur la scène, avant que le serveur dise son cadre.)
      ratio: shapeOf().ratio,
      fraction: etat.working.fraction,
      start: workingStart(),
      kind: { audio: 'audio', object: 'object', image: 'image' }[look?.mode ?? etat.mode] ?? 'video',
    };
  }
  function watchedShown() {
    if (etat.working || !etat.watched) return null;
    return montage.prise(etat.watched.id) ? etat.watched : null;
  }
  /** (0.6.600) The bobine on the screen of the page; what plays on the screen of a take stops. */
  function lookAtBobine() {
    // (0.6.870) The take left for the bobine: the one a type clicked at the left gives back (leaveBobine). (0.6.874)
    // Null: the screen was empty, and is given back empty.
    etat.leftFor = etat.screenOn === 'media' ? (onStage()?.id ?? null) : etat.leftFor;
    hushScreen();
    etat.screenOn = 'reel';
    sayScreen();
  }
  /** (0.6.600) A take on the screen: one clicked in the Prises, on the bobine, or the way back to the last one. */
  function watchTake(record) {
    if (!record) return;
    montage.hush?.();
    etat.bare = null;
    etat.watched = montage.prise(record.id) ?? record;
    etat.screenOn = 'media';
    sayScreen();
    lookAt(lookOf(etat.watched));
    render();
  }
  return {
    railShift, upcomingTake, proposedWords, lookNow, stage, railTake, onStage, comingTake, watchedShown, lookAtBobine,
    watchTake,
  };
}
