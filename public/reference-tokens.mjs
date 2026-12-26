/**
 * « #ref3 » in the message box: written where the cursor is when a file joins the message (it is
 * kept as a reference of the project), taken out with its attachment. The model, and the check
 * that a named image reaches the generator (axolithe-agent/references.rs), read it as such.
 */

export const RESOURCE_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const REFERENCE_LABEL = /^#ref[1-9]\d{0,5}$/;

/** Project reference of an attached image, when known by the page that saved it. */
export function imageReference({ ref, resource }) {
  return {
    ...(typeof ref === 'string' && REFERENCE_LABEL.test(ref) ? { ref } : {}),
    ...(typeof resource === 'string' && RESOURCE_ID.test(resource) ? { resource } : {}),
  };
}

/** `text` with `label` written between `start` and `end` (the selection), spaced; the caret after. */
export function withReference(text, label, start = text.length, end = start) {
  const before = text.slice(0, start),
    after = text.slice(end),
    written = (before && !/\s$/.test(before) ? ' ' : '') + label + (/^\s/.test(after) ? '' : ' ');
  return { text: before + written + after, caret: before.length + written.length };
}

/**
 * La saisie `box` devient `texte`, le curseur à `curseur` : écrit comme au clavier, pour que Ctrl+Z l'annule et garde ce
 * qui était tapé avant (posé dans `value`, la saisie oubliait tout). Seul ce qui change est tapé ; le focus reste où il
 * était. Une saisie qui ne le prend pas (fermée, grisée) reçoit son texte tel quel.
 */
export function taper(box, texte, curseur = texte.length, page = box.ownerDocument) {
  const avant = box.value;
  if (texte === avant) return;
  let debut = 0,
    fin = 0;
  while (debut < avant.length && avant[debut] === texte[debut]) debut++;
  while (fin < Math.min(avant.length, texte.length) - debut && avant.at(-1 - fin) === texte.at(-1 - fin)) fin++;
  const tenait = page?.activeElement,
    piece = texte.slice(debut, texte.length - fin);
  box.focus?.({ preventScroll: true });
  box.setSelectionRange?.(debut, avant.length - fin);
  if (page?.activeElement !== box || !page.execCommand?.(piece ? 'insertText' : 'delete', false, piece)) box.value = texte;
  box.setSelectionRange?.(curseur, curseur);
  if (tenait && tenait !== box) {
    box.blur?.();
    tenait.focus?.({ preventScroll: true });
  }
}

/** `text` without `label` (« #ref3 », never « #ref31 »), and without the space it brought. */
export function withoutReference(text, label) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(`(^|\\s)${escaped}(?!\\d)( ?)`), (match, space, after) =>
    space && after ? space : space || '',
  );
}
