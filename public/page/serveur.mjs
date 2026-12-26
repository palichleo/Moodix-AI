/**
 * Les demandes de la page au serveur (`api`) : sa clé attendue, un serveur relancé reconnu, un refus dit avec ses mots.
 */
/**
 * This tab, for the server (0.6.86): the page that starts a generation is the one that follows it
 * again once reloaded (the same tab, its storage kept); a page of another tab follows it only once
 * that one is gone. Each opening but a reload is a tab of its own (a tab
 * duplicated copies the storage of the first).
 */
export const TAB = (() => {
  const key = 'axolithe.tab',
    made = () => globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
  try {
    const reload = performance.getEntriesByType?.('navigation')?.[0]?.type === 'reload',
      kept = reload ? sessionStorage.getItem(key) : null;
    if (kept) return kept;
    const tab = made();
    sessionStorage.setItem(key, tab);
    return tab;
  } catch {
    return made();
  }
})();

/** La clé et la version du serveur qui répond maintenant ; rejetée s'il ne répond pas en `attente` ms. */
export const serveurEnPlace = async attente =>
  (await fetch('/api/bootstrap?brief=1', { cache: 'no-store', signal: AbortSignal.timeout(attente) })).json();

export function versLeServeur(axolithe) {
  const { state } = axolithe;
  // The page learns its token from its first request, which takes up to several seconds while the
  // model loads. Everything is already on screen: an action clicked meanwhile waits for the token
  // instead of being refused (« Accès refusé. Rechargez la page. »).
  let tokenKnown;
  const pageReady = new Promise(resolve => {
    tokenKnown = resolve;
  });
  async function api(route, body, options = {}) {
    await pageReady;
    const { raw = false, headers: extraHeaders = {}, again = false, ...requestOptions } = options;
    const used = state.token;
    const response = await fetch(`/api/${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: `Bearer ${used}`,
        'Content-Type': raw ? 'application/octet-stream' : 'application/json',
        'X-Axolithe-Tab': TAB,
        ...extraHeaders,
      },
      ...(body === undefined ? {} : { body: raw ? body : JSON.stringify(body) }),
      ...requestOptions,
    }).catch(error => {
      // Nobody answers: the browser says it in English (« Failed to fetch »).
      throw error instanceof TypeError ? new Error('Axolithe ne répond pas. S’il s’est fermé, relancez-le.', { cause: error }) : error;
    });
    // Refused with the key this page had: the server was started again with the page open. With its
    // new key (taken meanwhile by another request, or now), the same request once more. An update
    // or « Redémarrer » of this page reloads it by itself.
    if (
      response.status === 401 &&
      !again &&
      !state.updating &&
      !state.closingApp &&
      (used !== state.token || (await serverRestarted()))
    )
      return api(route, body, { ...options, again: true });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw Object.assign(new Error(data.error || `La requête a échoué (${response.status}).`), {
        status: response.status,
        code: data.code ?? '',
        // Busy for a moment: worth asking again (fenetre/mise-a-jour.mjs).
        busy: data.busy === true,
        // A save on a copy older than the disk's (0.6.103): the conversation is read again.
        stale: data.stale === true,
        // (0.6.554) A proposal held for « Créer », a setting changed since (chat/creations/suivi.mjs).
        held: data.held === true,
      });
    }
    return response;
  }
  /**
   * (21/12) The icon of a site read by the agent (chat/trace/web.mjs), kept by the server once one of its pages was read: an
   * address of this page (blob:), the image never fetched from the site itself; nothing when there is none. Asked once
   * per site; a site without an icon is asked again only after a reload.
   */
  const siteIcons = new Map();
  function iconeDuSite(site) {
    if (!siteIcons.has(site))
      siteIcons.set(
        site,
        api(`web/icone/${encodeURIComponent(site)}`)
          .then(response => (response.status === 204 ? null : response.blob()))
          .then(blob => (blob?.size ? URL.createObjectURL(blob) : null))
          .catch(() => null),
      );
    return siteIcons.get(site);
  }
  /**
   * A request refused (401) with the key of this page: the server was started again with the page
   * open (the launcher, an update, a relaunch) and drew a new key (0.5.128). Of the same version, the
   * page takes the new key and goes on: the addresses of the media keep theirs. Of
   * another version, its code is old: it reloads, its draft and its conversation kept in this tab for
   * the page that replaces it (resumeAfterRestart). False when the key has not changed: the refusal
   * is real. Several refused requests share one question to the server.
   */
  let restarting = null;
  function serverRestarted() {
    restarting ??= (async () => {
      try {
        const next = await serveurEnPlace(4000);
        if (!next?.token || next.token === state.token || next.updating) return false;
        if (!state.version || next.version === state.version) {
          state.token = next.token;
          return true;
        }
        axolithe.keepForReload();
        state.updateReload = true;
        location.reload();
        // The page goes: what asked waits for nothing more.
        return new Promise(() => {});
      } catch {
        return false;
      }
    })().finally(() => {
      restarting = null;
    });
    return restarting;
  }
  return { tokenKnown, api, iconeDuSite, serverRestarted };
}
