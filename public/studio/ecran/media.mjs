/**
 * Ce qui se voit dans l’écran : l’image, la vidéo, le son ou l’objet, et les touches de son lecteur.
 */
import { layoutCaption } from '../../layout-boxes.mjs';
import { mountViewer } from '../../object-viewer.mjs';
import { objectPicture } from '../../objects.mjs';
import { screenProgress, watchIdle } from '../../take-player.mjs';
import { loupeDuStudio } from '../loupe.mjs';
import { STEP_SECONDS } from '../mots.mjs';
import { mediaOf } from '../valeurs.mjs';

export function mediaDeLEcran(studio) {
  const { etat, node, assets, viewOutput, gpuBlocked, sizeOfRecord, measuredOnScreen, transformOf, button } = studio;
  /** What the screen showed is let go: its player stops, (0.6.555) an object lets its viewer go (its WebGL context). */
  function forgetMedia() {
    const element = etat.shownMedia?.element;
    etat.shownMedia = null;
    element?.querySelector?.('audio, video')?.pause?.();
    element?.letGo?.();
  }
  /** The creation on the screen: the image (a click shows it whole), the clip to play, or the sound. */
  function result(record) {
    const output = record.outputs[0],
      media = mediaOf(record),
      key = record.id + '|' + (output.originalUrl || '');
    if (etat.shownMedia?.key === key) return etat.shownMedia.element;
    forgetMedia();
    const element = screenMedia(record, output, media);
    etat.shownMedia = { key, element };
    return element;
  }
  /**
   * (0.6.555, capture 1b) An object in 3D on the screen: its picture at once, then the object itself to turn with the
   * pointer (object-viewer.mjs), as its window shows it. A browser without WebGL 2, a file it cannot read: the picture
   * stays, why in its bubble.
   */
  function screenObject(output) {
    const element = node('div', 'studio-frame-result studio-frame-object'),
      still = objectPicture(output),
      controller = new AbortController();
    let viewer = null;
    if (still) {
      const picture = node('img', 'studio-object-picture');
      Object.assign(picture, { src: still, alt: '', draggable: false });
      element.append(picture);
    }
    element.title = 'Glisser pour tourner · molette pour rapprocher · double clic pour revenir';
    // (0.6.600) « Recentrer la vue » and « Tourner tout seul » under the screen reach it (objectTools).
    element.viewer = () => viewer;
    element.letGo = () => {
      controller.abort();
      viewer?.close();
      viewer = null;
    };
    if (output.originalUrl && globalThis.document?.createElement)
      mountViewer(element, output.originalUrl, { signal: controller.signal })
        .then(shown => {
          if (controller.signal.aborted) return void shown.close();
          viewer = shown;
          element.classList.add('is-turning');
          // (0.6.600) « Recentrer la vue » and « Tourner tout seul » under the screen: lit now.
          const tools = globalThis.document?.querySelectorAll?.('#studio-view .studio-object-tools button') ?? [];
          for (const tool of tools) {
            tool.disabled = false;
            tool.title = tool.getAttribute('aria-label') ?? '';
          }
        })
        .catch(error => {
          if (controller.signal.aborted) return;
          element.title = error?.message || 'Objet indisponible.';
          // (0.6.600) Its picture stays; the buttons under the screen say why they stay greyed (no WebGL, a file
          // unread).
          element.failed = element.title;
          for (const tool of globalThis.document?.querySelectorAll?.('#studio-view .studio-object-tools button') ?? [])
            tool.title = element.failed;
        });
    return element;
  }
  /** The element that shows a creation on the screen: its picture, its clip to play, or its sound. */
  function screenMedia(record, output, media) {
    if (media === 'object') return screenObject(output);
    if (media === 'audio') {
      // (0.6.600, EcranBarres) Its reading under the screen (mediaTransport), its position at the foot of the frame: no
      // player of the browser any more.
      const element = node('div', 'studio-frame-result studio-frame-sound'),
        player = node('audio');
      Object.assign(player, { preload: 'metadata', src: output.originalUrl || '' });
      element.append(player, seekBar(player), wholeLine(player));
      return element;
    }
    const clip = media === 'video',
      // A clip in a box at its shape, with the player of a take over it (0.6.97).
      element = node(clip ? 'div' : 'img', 'studio-frame-result' + (clip ? ' studio-frame-clip' : ''));
    // Its own shape (--media-ratio): the take is always a little smaller
    // than the frame and rounded on its own, whatever the format chosen (16/11). Known from its
    // record at once, from the picture itself once it is read.
    const shaped = (width, height) =>
      width > 0 && height > 0 && element.style.setProperty?.('--media-ratio', (width / height).toFixed(4));
    const known = sizeOfRecord(record);
    if (known) shaped(known.width, known.height);
    if (clip) {
      // Its picture and the round ▶ (capture 22), as in the conversation: the player of a take opened
      // plays it there (take-player.mjs), never the browser's; « Voir en grand » opens it in its window
      // (not a file of the computer shown here, which has none). Kept with the clip from one drawing
      // to the next.
      const video = node('video'),
        take = output.take,
        autre = studio.montage.projetDe(record);
      Object.assign(video, { preload: 'metadata', playsInline: true, src: output.originalUrl || '' });
      if (output.thumbUrl) video.poster = output.thumbUrl;
      video.setAttribute('aria-label', layoutCaption(record.prompt) || 'Dernière vidéo créée');
      video.onloadedmetadata = () => {
        shaped(video.videoWidth, video.videoHeight);
        measuredOnScreen(record, video.videoWidth, video.videoHeight);
      };
      // (0.6.600, EcranBarres) Its reading under the screen, in the middle of the bar (mediaTransport): a click on it
      // reads it or pauses it, its position at the foot of the frame. « Ouvrir » is in the menu of its take (Prises).
      video.setAttribute(
        'aria-label',
        (Number.isInteger(take) ? 'PRISE ' + take + (autre ? ' (' + autre + ')' : '') + ' · ' : '') +
          (layoutCaption(record.prompt) || 'Dernière vidéo créée'),
      );
      video.onclick = () => (video.paused ? video.play?.()?.catch?.(() => {}) : video.pause?.());
      element.append(video, seekBar(video), wholeLine(video));
    } else {
      Object.assign(element, {
        alt: layoutCaption(record.prompt) || 'Dernière image créée',
        decoding: 'async',
        src: output.originalUrl,
      });
      if (!record.external) {
        element.title = 'Voir l’original et ses paramètres';
        element.onclick = () => viewOutput(record, 0);
      }
      element.onload = () => {
        shaped(element.naturalWidth, element.naturalHeight);
        measuredOnScreen(record, element.naturalWidth, element.naturalHeight);
        // (0.6.258) An image made larger: its size at the bottom right, read from its file once it is.
        const badge = globalThis.document?.querySelector?.('#studio-view .studio-frame-size');
        if (badge && studio.onStage()?.id === record.id) loupe.dire(badge, loupe.taille(record, element));
      };
    }
    return element;
  }
  /** (0.6.600) The position of a clip or of a sound on the screen, at the foot of the frame: a fine line to slide. */
  function seekBar(player) {
    const bar = node('input', 'studio-seek');
    Object.assign(bar, { type: 'range', min: '0', max: '1000', step: '1', value: '0' });
    bar.setAttribute('aria-label', 'Position');
    bar.oninput = () => {
      if (Number.isFinite(player.duration) && player.duration > 0)
        player.currentTime = (Number(bar.value) / 1000) * player.duration;
    };
    player.addEventListener?.('timeupdate', () => {
      if (Number.isFinite(player.duration) && player.duration > 0)
        bar.value = String(Math.round((player.currentTime / player.duration) * 1000));
    });
    return bar;
  }
  /**
   * (0.6.821, his feedback of 05/12) The screen shown whole: over the foot of the clip or of the sound, the time gone
   * by, the line to click or to pull, its length (take-player.mjs, screenProgress), in place of the fine line. It goes
   * when the pointer rests, comes back when it moves; let go by the mouse, the keys are the screen's again.
   */
  function wholeLine(player) {
    const length = () => (Number.isFinite(player.duration) && player.duration > 0 ? player.duration : 0),
      progress = screenProgress({
        node,
        seek: time => void (player.currentTime = time),
        home: () => globalThis.document?.querySelector?.('#studio-view .studio-block.is-preview'),
        toggle: () => toggleTake(),
      }),
      say = () => progress.say(player.currentTime || 0, length());
    for (const type of ['timeupdate', 'durationchange', 'loadedmetadata', 'seeking', 'emptied'])
      player.addEventListener?.(type, say);
    say();
    watchIdle();
    return progress.element;
  }
  /**
   * (0.6.821) The keys of the take the screen reads, the screen shown whole or not: the space bar reads it or pauses
   * it, ← and → go a second back or on, Origine and Fin to its ends. A field, a list, a button in the hand of the
   * keyboard keep their keys.
   */
  function screenKeys(event) {
    const player = etat.shownMedia?.element?.querySelector?.('audio, video') ?? null,
      target = event.target,
      theirs = target !== event.currentTarget && /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(target?.tagName ?? '');
    // (A key something on the screen took already, as the maquette does for its boxes, stays its own.)
    if (!player || theirs || event.defaultPrevented || etat.working || gpuBlocked()) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const length = Number.isFinite(player.duration) && player.duration > 0 ? player.duration : 0,
      now = player.currentTime || 0,
      to = { ArrowLeft: now - STEP_SECONDS, ArrowRight: now + STEP_SECONDS, Home: 0, End: length }[event.key];
    if (event.key === ' ') toggleTake();
    else if (to !== undefined && length) player.currentTime = Math.max(0, Math.min(length, to));
    else return;
    event.preventDefault?.();
  }
  /** (0.6.821) Pressed with the mouse, a button under the screen gives the keys back to the screen (screenKeys). */
  function toScreen(control) {
    const act = control.onclick;
    control.onclick = event => {
      act(event);
      if (event?.detail > 0) control.closest?.('.studio-block.is-preview')?.focus?.({ preventScroll: true });
    };
    return control;
  }
  /** (0.6.258, lot 6) An image made larger (SeedVR2, Real-ESRGAN): the loupe and its size are on it. */
  const enlarged = record => mediaOf(record) === 'image' && transformOf(record) === 'AGRANDIE',
    loupe = loupeDuStudio({ node, button, agrandie: enlarged, prises: () => etat.runs, reference: id => assets.resource?.(id) ?? null });
  /**
   * (0.6.600, EcranBarres) Under the screen of a clip or of a sound, its reading in the middle of the bar: « Reculer »,
   * the reading, « Avancer », its sound; the time at the left for a sound, which has no action. Bound to the player the
   * frame holds (shownMedia), which outlives the drawings: its listeners are set again, never added.
   */
  /** (0.6.820) The clip or the sound on the screen, read or paused; false when nothing there plays. */
  function toggleTake() {
    const player = etat.shownMedia?.element?.querySelector?.('audio, video') ?? null;
    if (!player || etat.working || gpuBlocked()) return false;
    if (player.paused) void player.play?.()?.catch?.(() => {});
    else player.pause?.();
    return true;
  }
  return { forgetMedia, result, screenKeys, toScreen, enlarged, loupe, toggleTake };
}
