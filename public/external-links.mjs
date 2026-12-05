/**
 * (0.6.783, retour du 05/12 : « Lire la licence ne fait rien ») A link that leaves Moodix (the text of a licence, a
 * page of Hugging Face, the site of an account, a link in an answer of the chat) is an `<a target="_blank">`. In a
 * browser it opens a tab. In the window of Moodix (Moodix.exe, desktop/src/main.rs) it did nothing at all: the view
 * of the page is made without a handler of new windows, and wry then answers every request of one « handled »
 * (wry 0.58.2, src/webview2/mod.rs: `args.SetHandled(true)` when no `new_window_req_handler` is given). The page has
 * no right on the window, so it asks its server, which opens the browser of the system as it does for the sign-in of
 * an account (POST /api/links/open, server.mjs openBrowser). Nothing to rebuild in the program.
 *
 * In a browser nothing changes: the link opens as before.
 */

/** The address a click on `target` leaves Moodix for (its link, `target="_blank"`, http or https), or ''. */
export function externalHref(target) {
  const link = target?.closest?.('a[href]');
  if (!link || link.target !== '_blank') return '';
  const href = String(link.href || link.getAttribute?.('href') || '');
  return /^https?:\/\//i.test(href) ? href : '';
}

/**
 * Listens to the clicks of `root` (the document): in the window of Moodix, a link that leaves is opened by the
 * server. `inWindow`: whether the page runs in the window (`data-fenetre` on <html>, posed by the window itself);
 * `open(href)`: asks the server, rejects when it could not; `failed(message)`: says it on the page.
 */
export function setupExternalLinks({ root, inWindow, open, failed = () => {} }) {
  const handle = event => {
    if (event.defaultPrevented || !inWindow()) return;
    // (The middle button and Ctrl + click ask for a new tab too: the same.)
    if (event.type === 'auxclick' && event.button !== 1) return;
    const href = externalHref(event.target);
    if (!href) return;
    event.preventDefault();
    Promise.resolve()
      .then(() => open(href))
      .catch(error => failed(`Ce lien ne s’ouvre pas : ${error?.message || 'navigateur introuvable'} (${href})`));
  };
  root.addEventListener('click', handle);
  root.addEventListener('auxclick', handle);
  return { handle };
}
