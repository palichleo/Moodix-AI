/**
 * Ce qui bouge avec la main ou tout seul au-dessus du Studio : l'image d'une prise qu'on porte (dragGhost), et celle d'« Animer » qui
 * va de la scène à sa case « Début » (flightStart, fly).
 */
/**
 * What the hand carries (studio-maquette.md, « Glisser »; 16/11): the picture at the size of a slot
 * of the inputs (one on the screen gives it, 52 px otherwise) and 104 %, tilted by −3°, with its
 * shadow and « PRISE n » at its top left; a sound, its grey stripes. Drawn at once on a canvas from
 * the picture the tile already holds: nothing is loaded while the drag starts. (0.6.169) `size`: the
 * Bobine gives its own, that of a take on its track.
 */
export function dragGhost(pick, transfer, media, take = null, size = null) {
  const page = globalThis.document;
  if (!transfer?.setDragImage || !page?.createElement || !page.body) return;
  const slot = size ? null : page.querySelector?.('#studio-view .studio-slot')?.getBoundingClientRect?.(),
    width = Math.round((size?.width || slot?.width || 52) * 1.04),
    height = Math.round((size?.height || slot?.height || 52) * 1.04),
    // Room around it for the tilt and the shadow.
    room = 16,
    full = [width + room * 2, height + room * 2],
    ratio = globalThis.devicePixelRatio || 1,
    canvas = page.createElement('canvas'),
    context = canvas.getContext?.('2d');
  if (!context) return;
  canvas.width = Math.round(full[0] * ratio);
  canvas.height = Math.round(full[1] * ratio);
  Object.assign(canvas.style, {
    position: 'fixed',
    top: '-1000px',
    left: '-1000px',
    width: full[0] + 'px',
    height: full[1] + 'px',
    pointerEvents: 'none',
  });
  const shape = () => {
    context.beginPath();
    if (context.roundRect) context.roundRect(0, 0, width, height, 6);
    else context.rect(0, 0, width, height);
  };
  context.scale(ratio, ratio);
  context.translate(full[0] / 2, full[1] / 2);
  context.rotate((-3 * Math.PI) / 180);
  context.translate(-width / 2, -height / 2);
  context.save();
  context.shadowColor = 'rgba(0, 0, 0, 0.55)';
  context.shadowBlur = 14;
  context.shadowOffsetY = 6;
  shape();
  context.fillStyle = '#000';
  context.fill();
  context.restore();
  context.save();
  shape();
  context.clip();
  const source = pick.querySelector?.('img, video'),
    sourceWidth = source?.naturalWidth || source?.videoWidth,
    sourceHeight = source?.naturalHeight || source?.videoHeight,
    // A picture still loading has its size and no pixels yet.
    drawable = source?.tagName === 'VIDEO' ? source.readyState >= 2 : source?.complete !== false;
  if (media !== 'audio' && sourceWidth && sourceHeight && drawable) {
    const scale = Math.max(width / sourceWidth, height / sourceHeight),
      drawn = [sourceWidth * scale, sourceHeight * scale];
    context.drawImage(source, (width - drawn[0]) / 2, (height - drawn[1]) / 2, ...drawn);
  } else if (media === 'audio') {
    context.fillStyle = '#6e7480';
    for (let x = 7; x < width - 7; x += 7) context.fillRect(x, height * 0.34, 3, height * 0.32);
  } else {
    // Its picture not there yet: the slot's size all the same, framed in grey.
    context.strokeStyle = '#6e7480';
    context.lineWidth = 2;
    context.strokeRect(1, 1, width - 2, height - 2);
  }
  context.restore();
  // « PRISE n » at its top left, as on the screen.
  if (Number.isInteger(take)) {
    const word = 'PRISE ' + take,
      mono = globalThis.getComputedStyle?.(page.documentElement)?.getPropertyValue?.('--mono')?.trim() || 'monospace';
    context.font = `400 8.5px ${mono}`;
    context.letterSpacing = '0.8px';
    const chip = context.measureText(word).width + 10;
    context.fillStyle = 'rgba(12, 11, 14, 0.78)';
    context.beginPath();
    if (context.roundRect) context.roundRect(4, 4, chip, 15, 4);
    else context.rect(4, 4, chip, 15);
    context.fill();
    context.fillStyle = '#eee8de';
    context.fillText(word, 9, 14.5);
  }
  page.body.append(canvas);
  transfer.setDragImage(canvas, full[0] / 2, full[1] / 2);
  // Its picture is taken as the drag starts: the canvas can go.
  setTimeout(() => canvas.remove(), 0);
}
/** (0.6.256) Where the picture of « Animer » leaves from: the take on the screen, measured before Vidéo is drawn. */
export function flightStart() {
  const picture = document.querySelector?.('#studio-view .studio-frame-result img, #studio-view .studio-frame-result');
  const box = picture?.getBoundingClientRect?.();
  return box?.width ? { left: box.left, top: box.top, width: box.width, height: box.height } : null;
}
/**
 * (0.6.256, capture A07b) The picture flies from the screen to its case « Début » (0.9 s after 0.3 s), then its case
 * lights up for a moment. Neither with the animations reduced, nor without a page to draw in.
 */
export function fly(from, src) {
  const page = globalThis.document;
  if (!from || !src || !page?.createElement || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const tile = page.querySelector?.('#studio-view .studio-slot[data-slot="start_image-0"]'),
    to = tile?.getBoundingClientRect?.();
  if (!to?.width) return;
  const ghost = page.createElement('img');
  ghost.src = src;
  ghost.alt = '';
  ghost.className = 'studio-flight';
  Object.assign(ghost.style, { left: from.left + 'px', top: from.top + 'px', width: from.width + 'px', height: from.height + 'px' });
  page.body.append(ghost);
  const move = `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width}, ${to.height / from.height})`;
  const flight = ghost.animate?.([{ transform: 'none' }, { transform: move }], {
    duration: 900,
    delay: 300,
    easing: 'cubic-bezier(0.5, 0, 0.2, 1)',
    fill: 'forwards',
  });
  if (!flight) return void ghost.remove();
  flight.onfinish = flight.oncancel = () => {
    ghost.remove();
    const now = page.querySelector?.('#studio-view .studio-slot[data-slot="start_image-0"]');
    if (!now) return;
    now.classList.add('is-landed');
    setTimeout(() => now.classList.remove('is-landed'), 900);
  };
}
