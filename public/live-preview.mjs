import { takeFlux } from './take-flux.mjs';

/** Le Studio, sa colonne Prises et la miniature suivent les mêmes étapes, dans leur propre cadre. */
export function liveTake(node, frame, { start, makeFlux = takeFlux, makePreview = livePreview, win } = {}) {
  const flux = makeFlux?.(frame, { node, win });
  const image = makePreview?.(node, frame, { onLoad: picture => flux?.source(picture) });
  if (start) flux?.source(start);
  else flux?.neutral();
  return {
    frame,
    update({ fraction, preview }) {
      if (Number.isFinite(fraction)) flux?.progress(fraction);
      if (preview) image?.show(preview);
    },
    visible: shown => flux?.visible(shown),
    stop() {
      flux?.stop();
      image?.clear();
    },
  };
}

/**
 * What the generator has so far, shown in the frame of a creation in progress: the picture goes
 * under the moving background (which `has-preview` dims for it). No grain over it: the grain is
 * of the interface, never of a picture. The same in a conversation and in the Studio. `onLoad`:
 * each picture once it is there (the Flux of a take in progress draws from it).
 */
export function livePreview(node, frame, { onLoad = null } = {}) {
  const picture = node('img', 'live-preview');
  picture.alt = '';
  picture.decoding = 'async';
  picture.setAttribute('aria-hidden', 'true');
  let wanted = '';
  // Shown once the first picture is there; the browser keeps a picture until the next has loaded.
  picture.onload = () => {
    if (!wanted) return;
    frame.classList.add('has-preview');
    onLoad?.(picture);
  };
  return {
    /** The address of the picture so far; the same address twice changes nothing. */
    show(url) {
      if (!url || url === wanted) return;
      wanted = url;
      if (picture.parentNode !== frame) frame.prepend(picture);
      picture.src = url;
    },
    /** The creation is there, or the generation stopped: the frame is as before. */
    clear() {
      wanted = '';
      // Nothing was shown: nothing to take away.
      if (picture.parentNode !== frame) return;
      frame.classList.remove('has-preview');
      picture.remove();
    },
  };
}
