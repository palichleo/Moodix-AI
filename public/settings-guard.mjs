/**
 * How the settings close (0.6.800): at once, nothing asked. They save themselves (settings-autosave.mjs), so there is
 * nothing unsaved to ask about: no « Modifications non enregistrées », no « Annuler » nor « Enregistrer ». `close`
 * closes them (app.js: the field in hand is saved first).
 */
export function setupSettingsGuard({ dialog, close = () => dialog.close() }) {
  function requestClose(after) {
    if (dialog.open) close();
    after?.();
  }
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    requestClose();
  });
  // Échap is answered at the key itself (16/11), heard on the window, after the page: what answers Échap itself in
  // the settings (a list of glass, the search, a sub-page, the editor of a model) stops it on its way; and with the
  // focus lost (its control hidden meanwhile) the key goes to the page, not to the settings. `cancel` stays as a
  // second line.
  const page = dialog.ownerDocument;
  (page?.defaultView ?? dialog).addEventListener?.('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || !dialog.open) return;
    const within = event.target?.closest?.('dialog[open]');
    // (Le petit chat ouvert par-dessus : Échap est à lui, app.js.)
    if (!within && event.target?.closest?.('#chat-panel')) return;
    // Another window open over them (the history to delete, an update): the key is its own.
    const others = () => [...(page?.querySelectorAll?.('dialog:modal') ?? [])].some(other => other !== dialog);
    if (within ? within !== dialog : others()) return;
    event.preventDefault();
    requestClose();
  });
  return { requestClose };
}
