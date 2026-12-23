/**
 * « #ref3 » in the message box: written where the cursor is when a file joins the message (it is
 * kept as a reference of the project), taken out with its attachment. The model, and the check
 * that a named image reaches the generator (moodix-agent/references.rs), read it as such.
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

/** `text` without `label` (« #ref3 », never « #ref31 »), and without the space it brought. */
export function withoutReference(text, label) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(`(^|\\s)${escaped}(?!\\d)( ?)`), (match, space, after) =>
    space && after ? space : space || '',
  );
}
