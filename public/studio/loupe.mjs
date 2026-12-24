/**
 * (0.6.258) Une image agrandie sur la scène : sa taille en bas à droite, et sous la souris une loupe ronde qui la montre à côté de
 * celle dont elle vient. « Comparer » la met ou l'enlève ; ce choix vit ici, d'une prise à l'autre.
 *
 *   const loupe = loupeDuStudio({ node, button, agrandie, prises, reference });
 *   cadre.append(...loupe.poser(prise, image, cadre));   // sa taille, et la loupe quand l'image d'avant est encore là
 *
 * `agrandie(prise)` : elle vient de « Upscale » ; `prises()` : celles du projet ; `reference(id)` : un fichier du projet, ou null.
 */
const LOUPE = 200;
export function loupeDuStudio({ node, button, agrandie, prises, reference }) {
  let comparing = true, // « Comparer » pressed
    loupeShown = null; // the loupe of the screen drawn last: { hide }
  /**
   * (0.6.258) The image it was made larger from, when it is still in the Sortie: the address of its file. (0.6.262) Or
   * still among the references of the project (a photo of the computer put on the screen, then made larger: its
   * source is a reference, `resource_id`): its size alone was said, no « Comparer ».
   */
  function enlargedFrom(record) {
    if (!agrandie(record)) return null;
    const ref = record.parameters?.references?.find(une => une.role === 'source_image'),
      original = ref?.output_id ? prises().find(item => item.id === ref.output_id) : null,
      resource = !original && ref?.resource_id ? reference(ref.resource_id) : null,
      url = original
        ? (original.outputs?.[ref.output_index ?? 0]?.originalUrl ?? original.outputs?.[0]?.originalUrl)
        : resource?.originalUrl || resource?.previewUrl;
    return url ? { url } : null;
  }
  /** (0.6.258) Its size: that of its file once it is read, else that of its output (never of what it was asked). */
  function enlargedSize(record, picture) {
    if (picture?.complete && picture.naturalWidth > 0 && picture.naturalHeight > 0)
      return { width: picture.naturalWidth, height: picture.naturalHeight };
    const { width, height } = record.outputs?.[0] ?? {};
    return width > 0 && height > 0 ? { width, height } : null;
  }
  /** (0.6.258) « 2048 × 2048 », in mono, at the bottom right of the image (its shape for the sheet, --media-ratio). */
  function sayEnlarged(badge, size) {
    badge.hidden = !size;
    badge.textContent = size ? size.width + ' × ' + size.height : '';
    if (size) badge.style.setProperty?.('--media-ratio', (size.width / size.height).toFixed(4));
  }
  /**
   * (0.6.258, lot 6, captures A06 and B10) Over an image made larger, its size at the bottom right; under the pointer,
   * a round loupe of 200 px that follows it. It shows the image at 100 % (a pixel of its file for a pixel of the
   * page), cut in two by a line: at the left the image it was made from, at the same size, at the right the image
   * made larger. Not with « Comparer » released, nor by touch (nothing goes under a finger), nor without the image
   * it was made from (deleted): its size alone.
   */
  function magnifier(record, picture, frame) {
    const badge = node('span', 'studio-frame-size'),
      pair = enlargedFrom(record);
    badge.title = 'Taille de l’image agrandie';
    sayEnlarged(badge, enlargedSize(record, picture));
    if (!pair) return [badge];
    const loupe = node('div', 'studio-loupe'),
      before = node('span', 'studio-loupe-half is-before'),
      after = node('span', 'studio-loupe-half is-after'),
      was = node('img'),
      now = node('img');
    Object.assign(was, { src: pair.url, alt: '', draggable: false, decoding: 'async' });
    Object.assign(now, { src: record.outputs[0].originalUrl, alt: '', draggable: false, decoding: 'async' });
    before.append(was);
    after.append(now);
    loupe.append(before, after, node('span', 'studio-loupe-line'));
    loupe.setAttribute('aria-hidden', 'true');
    // (0.6.262) Above the page (a popover, as our lists of glass): in the frame, the frame, the stage and the block of
    // the screen cut it, the image 8 px from the edges of its frame. Not round 92 px from an edge of the image (62 %
    // of it at 1912 × 948, 93 % at 1280 × 720), the image of before nearly gone at its left. Placed in the window.
    loupe.setAttribute('popover', 'manual');
    loupe.hidden = true;
    const lift = shown => {
      try {
        const open = Boolean(loupe.matches?.(':popover-open'));
        if (shown && !open) loupe.showPopover?.();
        else if (!shown && open) loupe.hidePopover?.();
      } catch {
        // Not in the page any more (drawn again meanwhile): nothing to show.
      }
    };
    const hide = () => {
      loupe.hidden = true;
      lift(false);
    };
    frame.onpointermove = event => {
      if (!comparing || event.pointerType === 'touch') return hide();
      const box = picture.getBoundingClientRect?.();
      if (!box?.width || !box.height) return hide();
      const x = (event.clientX - box.left) / box.width,
        y = (event.clientY - box.top) / box.height;
      if (x < 0 || x > 1 || y < 0 || y > 1) return hide();
      // At 100 %: the size of its file; never smaller than on the screen.
      const size = enlargedSize(record, picture),
        width = Math.max(size?.width ?? 0, box.width),
        height = (width * box.height) / box.width;
      loupe.hidden = false;
      lift(true);
      loupe.style.transform = `translate(${Math.round(event.clientX - LOUPE / 2)}px, ${Math.round(event.clientY - LOUPE / 2)}px)`;
      for (const image of [was, now]) {
        image.style.width = Math.round(width) + 'px';
        image.style.height = Math.round(height) + 'px';
        image.style.transform = `translate(${Math.round(LOUPE / 2 - x * width)}px, ${Math.round(LOUPE / 2 - y * height)}px)`;
      }
    };
    frame.onpointerleave = hide;
    loupeShown = { hide };
    return [badge, loupe];
  }
  /**
   * (0.6.258, lot 6) « Comparer », 8 px under the actions of an image made larger: pressed (at first), the loupe comes
   * under the pointer over the image; released, it does not. Said in place, the focus kept on it.
   */
  function compareButton() {
    const control = button('output-action output-action-compare', 'Comparer', () => {
      comparing = !comparing;
      sayCompare(control);
      if (!comparing) loupeShown?.hide();
    }, 'act-compare');
    sayCompare(control);
    return control;
  }
  function sayCompare(control) {
    const words = comparing
      ? 'Comparer : la loupe au survol de l’image, l’originale à gauche, l’agrandie à droite'
      : 'Comparer : remettre la loupe au survol de l’image';
    control.setAttribute('aria-pressed', String(comparing));
    control.setAttribute('aria-label', words);
    // (0.6.821) An icon alone under the screen, as the actions beside it: its words in its bubble too.
    control.title = words;
  }
  return {
    depuis: enlargedFrom,
    taille: enlargedSize,
    dire: sayEnlarged,
    poser: magnifier,
    bouton: compareButton,
    /** La scène se redessine : la loupe d'avant n'y est plus. */
    oublier: () => (loupeShown = null),
  };
}
