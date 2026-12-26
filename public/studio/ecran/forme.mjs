/**
 * La forme de l’écran : celle de la prise montrée ou de celle qui vient, et sa lumière.
 */
import { formatOf, FORMATS } from '../../formats.mjs';
import { channelsOf, LIGHT_SIDE, lightPixels, paintLight } from '../../media-light.mjs';
import { objectPicture } from '../../objects.mjs';
import * as cloudStudio from '../../studio-cloud.mjs';
import { playerRoom } from '../../take-player.mjs';
import { FRAME, promptless } from '../mots.mjs';
import { frameSize, mediaOf, seconds } from '../valeurs.mjs';

export function forme(studio) {
  const { etat, underWay, current, drafts, refilming } = studio;
  /**
   * The shape of the screen (16/11): the take shown at its own format, in its filet, without bands
   * (the format chosen in the settings is for the next creation); while one is made, or with none,
   * the shape of what will be made.
   */
  function screenShape() {
    // Une prise se montre à son format ; celui qu'on choisit pour la suivante se montre en pointillé (futureFrame).
    const seen = underWay() || studio.animatedStart() ? null : studio.onStage();
    if (seen) {
      const kind = mediaOf(seen);
      if (kind === 'audio') return { ratio: 16 / 9, label: '' };
      if (kind === 'object') return { ratio: 0, label: '' };
      const size = sizeOfRecord(seen) ?? measured.get(seen.id);
      if (size?.width > 0 && size?.height > 0) return { ratio: size.width / size.height, label: '' };
    }
    return shapeOf();
  }
  /** Le cadre de ce qui sera fait, en pointillé sur la prise montrée, pendant qu'on en choisit le format. */
  function futureFrame() {
    const frame = globalThis.document?.querySelector?.('#studio-view .studio-frame-next'),
      stage = frame?.parentElement;
    if (!stage) return;
    const ratio = etat.aimedRatio ?? (studio.shapePicker.open ? formShape().ratio : 0),
      shown = screenShape().ratio,
      wanted = ratio > 0 && shown > 0 && Math.abs(ratio / shown - 1) > 0.03;
    frame.hidden = !wanted;
    if (!wanted) return;
    const size = playerRoom({ width: stage.clientWidth, height: stage.clientHeight }, ratio);
    frame.style.width = size.width + 'px';
    frame.style.height = size.height + 'px';
  }
  /** The take shown measured once its file is read (a record without its size): the screen follows. */
  function measuredOnScreen(record, width, height) {
    if (!(width > 0 && height > 0) || sizeOfRecord(record)) return;
    measured.set(record.id, { width, height });
    const page = globalThis.document,
      frame = page?.querySelector?.('#studio-view .studio-frame');
    if (frame && studio.onStage()?.id === record.id)
      reshape(frame, screenShape(), page.querySelector('#studio-view .studio-frame-over'));
  }
  /** (0.6.466) The mode of what the screen shows: the take of the Studio being made, else the page in hand. */
  function screenMode() {
    // (0.6.600) A take clicked in the Prises: its own kind (a sound has its bars, an object its viewer).
    const seen = underWay() ? null : studio.watchedShown();
    return underWay()?.mode ?? (seen ? mediaOf(seen) : etat.mode);
  }
  /** The shape of what will be made: a ratio, and the format it is. */
  // (0.6.466) A take of the Studio being made: its own, as it was asked (formShape: the one of the form).
  function shapeOf() {
    return underWay()?.shape ?? formShape();
  }
  /** L'image à modifier, quand le modèle en garde la forme (taille « Auto ») ; null sinon, ou tant que sa taille n'est pas connue. */
  function imageSuivie() {
    const workflow = current(),
      image = drafts.image.inputs.source?.[0];
    if (etat.mode !== 'image' || !workflow || workflow.cloud || (workflow.limits && drafts.image.size)) return null;
    return image?.width > 0 && image?.height > 0 ? image : null;
  }
  function formShape() {
    if (etat.mode === 'audio') return { ratio: 16 / 9, label: '' };
    // (0.6.555) An object has no format: its screen takes the whole stage (reshape), nothing written for it.
    if (promptless(etat.mode)) return { ratio: 0, label: '' };
    if (etat.extending) {
      const { width, height } = etat.extending.parameters ?? {},
        format = formatOf(width, height);
      return { ratio: width > 0 && height > 0 ? width / height : 16 / 9, label: format?.id ?? 'Suite' };
    }
    // A character put in a video: the shape of that video, known once it is given.
    if (current()?.follows) {
      const video = drafts[etat.mode].inputs.source?.[0],
        known = video?.width > 0 && video?.height > 0;
      return {
        ratio: known ? video.width / video.height : 16 / 9,
        label: known ? (formatOf(video.width, video.height)?.id ?? '') : '',
      };
    }
    const suivie = imageSuivie();
    if (suivie) return { ratio: suivie.width / suivie.height, label: formatOf(suivie.width, suivie.height)?.id ?? '' };
    const format = FORMATS.find(item => item.id === drafts[etat.mode].format);
    return { ratio: format?.ratio ?? 1, label: format?.id ?? '' };
  }
  /**
   * What will be made, at the top left of the screen (axolithe-design.md 25, 7 bis 13): its format
   * and its length, « 16:9 - 05.17 S »; an image, its format; a sound, its length. Whether it is
   * a draft or a final is said in the details of the creation (a click in the Sortie).
   */
  function readoutText(workflow = current(), { asked = false } = {}) {
    if (underWay() && !asked) return underWay().readout;
    if (!workflow) return '';
    const shape = asked ? formShape() : shapeOf(),
      length = studio.lengthOf(workflow);
    if (etat.mode === 'audio') {
      const sound = studio.soundSeconds(workflow);
      return sound ? seconds(sound) : '';
    }
    if (etat.mode === 'image') return shape.label;
    return [shape.label, length ? seconds(length.value) : ''].filter(Boolean).join(' - ');
  }
  function readout() {
    const text = document.querySelector?.('.studio-readout');
    if (text) text.textContent = readoutText();
    // (0.6.253) The format and the size in the middle of the empty screen follow too.
    sayBlank();
    studio.paintSave();
    // (0.6.714) And the price of a CLOUD model on « Créer », when its length moves.
    if (!etat.working) cloudStudio.paintCloudGo(current(), drafts[etat.mode]);
  }
  /**
   * (0.6.200) The words of the empty screen, in place: a key does not draw the Studio again. Where the take
   * comes only while nothing is begun: no prompt, nothing in a case, no clip continued, no reason said under
   * « Générer », never over the wave of a sound. How to begin with it in a project without takes only, and
   * not while Axolithe sets the Studio nor while its proposal waits (0.6.101).
   */
  function sayBlank() {
    if (!etat.blankLines) return;
    // (0.6.253, A00) « 1:1 · 1024 × 1024 »: the format and the size of what will be made, a prompt written or not.
    // A sound has neither (its bars are the screen); a model that sets its own size, its format alone. Not over a
    // clip continued or refilmed (its banner says what is made, its size is the clip's), nor under an error.
    if (etat.extending || refilming() || etat.failure) {
      etat.blankLines.size.textContent = '';
      etat.blankLines.size.hidden = true;
      return;
    }
    const shape = etat.mode === 'audio' ? null : shapeOf();
    etat.blankLines.size.textContent = shape ? 'À créer' : '';
    etat.blankLines.size.hidden = !shape;
  }
  /** The room the frame has: its stage, less a margin; a default before the stage is laid out. */
  function room(frame) {
    const box = frame.parentElement,
      // (0.6.600) The actions of the take are in the bar under the screen: no column at the right of the frame to leave
      // room for any more (0.6.255).
      width = Math.max(0, box?.clientWidth ?? 0),
      height = box?.clientHeight ?? 0;
    // As large as the stage: the Studio fills the window, the screen with it.
    // (0.6.870) To its edges, however large the window is.
    return width > 40 && height > 40 ? { width, height } : FRAME;
  }
  function reshape(frame, { ratio }, over = null) {
    // (0.6.555) No ratio (an object): the whole room of the stage.
    // (0.6.868, maquette « lecteur V7 ») The room of the player: its stage less its margins and the column of the
    // actions at its right (playerRoom, as the bobine's); room at its top only when the frame would go under « PRISE 65 »
    // or « Voir la bobine ».
    const whole = room(frame),
      laid = whole !== FRAME ? playerRoom(whole, ratio) : null,
      size = laid ? { width: laid.width, height: laid.height } : ratio > 0 ? frameSize(ratio, whole) : whole;
    if (frame.parentElement?.dataset) frame.parentElement.dataset.top = String(Boolean(laid?.top));
    for (const element of [frame, over].filter(Boolean)) {
      element.style.width = size.width + 'px';
      element.style.height = size.height + 'px';
    }
    // (0.6.261) The column of the actions unfolded (112 px) where the stage has no room at its right (a frame in 16:9
    // at 1280 × 720 or 1440 × 900: cut by 41 px, « Agra », « Ani »): drawn over the frame by what lacks.
    over?.style.setProperty?.('--rail-shift', studio.railShift(frame, size) + 'px');
    // (Ce qu'Axolithe propose se dit au bas du cadre, dedans : scene.css.)
    frame.closest?.('.studio-screen')?.style.setProperty?.('--cadre', size.height + 'px');
    etat.drawn = size;
    readout();
    futureFrame();
  }
  /**
   * (0.6.875, his word of 12/12: « ce carré-là fait plus professionnel ») The frame of the screen is the scene of the
   * window of a take (media-window.mjs): its ground, and the light of the take it shows (media-light.mjs: the take
   * itself, very blurred and dark), so that a format chosen wider or taller than the take is filled with its colours,
   * never with black. Made once per take and kept; painted again at each drawing of the Studio. Without a take, a
   * sound, or nothing to read of it: the ground alone.
   */
  const frameLights = new Map();
  function lightFrame(canvas, record) {
    const output = record?.outputs?.[0] ?? {},
      media = record ? mediaOf(record) : 'audio';
    if (media === 'audio') return void paintLight(canvas, null);
    const url = media === 'object' ? objectPicture(output) : output.thumbUrl || (media === 'image' ? output.originalUrl : ''),
      key = [record.id ?? '', output.take ?? '', url || ''].join('|');
    if (frameLights.has(key)) return void paintLight(canvas, frameLights.get(key));
    const lit = picture => {
      const channels = channelsOf({ picture, colors: output.colors }),
        pixels = channels ? lightPixels(channels, { side: LIGHT_SIDE }) : null;
      frameLights.set(key, pixels);
      if (frameLights.size > 24) frameLights.delete(frameLights.keys().next().value);
      // (The Studio drawn again meanwhile: this canvas is gone, the next one finds the light kept.)
      paintLight(canvas, pixels);
    };
    if (!url || typeof Image !== 'function') return void lit(null);
    const picture = Object.assign(new Image(), { decoding: 'async', src: url });
    picture.decode().then(
      () => lit(picture),
      () => lit(null),
    );
  }
  // The size of each image shown, read from the picture itself: a record does not keep it.
  const measured = new Map();
  /** The length of a creation (`added`: what a continuation adds to its clip). */
  function lengthOfRecord(record, added = false) {
    const p = record.parameters ?? {};
    if (Number(p.seconds) > 0) return Number(p.seconds);
    if (!(p.frames > 0 && p.fps > 0)) return null;
    return Math.max(0, p.frames - (added && p.overlap_frames > 0 ? p.overlap_frames : 0)) / p.fps;
  }
  /** The size of a creation, from its file or its settings; null when neither says it. */
  function sizeOfRecord(record) {
    const output = record.outputs?.[0] ?? {},
      measuredSize = measured.get(record.id),
      width = output.width ?? record.parameters?.width ?? measuredSize?.width,
      height = output.height ?? record.parameters?.height ?? measuredSize?.height;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  return {
    screenShape, futureFrame, measuredOnScreen, screenMode, shapeOf, imageSuivie, formShape, readoutText, readout,
    sayBlank, reshape, lightFrame, measured, lengthOfRecord, sizeOfRecord,
  };
}
