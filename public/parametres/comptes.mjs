/**
 * Les pages d'un compte et d'un serveur à une adresse, dans Axolithe : ouvertes, repeintes, quittées vers là d'où l'on vient.
 */
export function pagesDesComptes(axolithe) {
  const { $, state, showLLMLine } = axolithe;
  /**
   * (0.6.790) The page of a server at an address closed. Added: « Vos LLM », its line marked. Else back where it was
   * opened from: Ajouter un LLM (the focus on its row), a page of Cloud, or the list (the focus on its icon Réglages).
   */
  function addressLeft() {
    const from = state.addressFrom,
      added = state.addressAdded;
    state.addressFrom = state.addressAdded = '';
    if (added) return showLLMLine('service:' + added);
    if (from?.cloud) {
      axolithe.settingsTabs.select('cloud', { focus: true });
      if (from.cloud === 'add') {
        state.cloudUI?.go('add');
        const opener = [...$('cloud-add').querySelectorAll('button')].find(item => item.dataset.opens === 'address');
        opener?.focus({ preventScroll: true });
      } else if (from.account) void state.cloudUI?.open(from.account);
      return;
    }
    axolithe.settingsPages.open('ai', from === 'ajout' ? 'ajout' : '', { focus: true });
    if (from === 'ajout') $('add-api').focus({ preventScroll: true });
  }
  /**
   * (0.6.791) The page of an account, a sub-page of Axolithe (before, a page of Paramètres › Cloud: the bar at the left
   * went to another tab). Without `id`: « Un compte » of Ajouter un LLM, the fiches of the accounts still to connect,
   * « ‹ Ajouter un LLM ». With one: « Réglages » of a LLM CLOUD of « Vos LLM », its fiche alone, « ‹ Axolithe ». The
   * fiches are those of remote-llm-ui.mjs, whose pieces Paramètres › Cloud takes too: the same account on both sides.
   */
  function openAccountPage(id = '') {
    if (!state.remoteUI?.fiches) return;
    const account = id && state.remoteUI.accounts().find(item => item.id === id),
      place = id ? 'Axolithe' : 'Ajouter un LLM';
    if (id && !account) return;
    state.accountPage = { id, was: connectedAccounts() };
    $('account-title').textContent = account ? account.name : 'Un compte';
    $('account-back-name').textContent = place;
    $('account-back').title = 'Revenir à ' + place;
    $('account-back').setAttribute('aria-label', 'Revenir à ' + place);
    axolithe.settingsPages.open('ai', 'compte');
    paintAccountPage();
    $('account-back').focus({ preventScroll: true });
  }
  function paintAccountPage() {
    const shown = state.accountPage;
    // (The settings closed while a sign-in waits in the browser: nothing of the page is in sight any more.)
    if (!shown || !$('settings').open || axolithe.settingsPages?.page?.('ai') !== 'compte') return false;
    const cards = $('llm-account-cards'),
      held = cards.contains(document.activeElement) ? document.activeElement : null,
      of = held?.closest('.llm-fiche')?.dataset.account;
    cards.replaceChildren(...state.remoteUI.fiches(shown.id));
    // Alone in its page, its name is the title: its line says its state only (parametres/axolithe.css).
    cards.classList.toggle('is-one', Boolean(shown.id));
    // The fiches are drawn anew: the focus stays in the one in hand (the field of a key is kept, a button of the same
    // name, else its first control), never nowhere.
    if (held && document.activeElement !== held) {
      const fiche = [...cards.children].find(item => item.dataset.account === of),
        controls = [...(fiche?.querySelectorAll('button, a, input') ?? [])];
      (
        (held.isConnected && held) ||
        controls.find(item => item.textContent === held.textContent) ||
        controls[0] ||
        $('account-back')
      ).focus({ preventScroll: true });
    }
    return true;
  }
  /** « ‹ » of the page of an account (Échap too): where it was opened from, the focus on what had opened it. */
  function accountPageLeft() {
    const shown = state.accountPage;
    state.accountPage = null;
    axolithe.settingsPages.open('ai', shown?.id ? '' : 'ajout', { focus: true });
    if (!shown?.id) return $('llm-add-account').focus({ preventScroll: true });
    // Its line gone meanwhile (the account left from its fiche): the button of the list. What had the focus may still
    // be a button of the page just hidden.
    const active = document.activeElement;
    if (!$('settings-panel-ai').contains(active) || active.closest('[hidden]'))
      $('llm-add-open').focus({ preventScroll: true });
  }
  /**
   * (0.6.791) The accounts changed while the page of an account is shown. One connected there: what was asked is done,
   * back to « Vos LLM », its line marked, as a file or a server added. The account of the fiche left (« Se
   * déconnecter »): its line is gone, back to the list. Else its fiche drawn again (a sign-in begun, a key asked).
   */
  function accountPageChanged() {
    const shown = state.accountPage;
    if (!shown || !paintAccountPage()) return;
    const now = connectedAccounts(),
      // (Of the fiche shown alone, its own account only: another one connected meanwhile is not what was asked here.)
      fresh = [...now].find(id => !shown.was.has(id) && (!shown.id || id === shown.id));
    if (fresh) {
      state.accountPage = null;
      return showLLMLine(fresh);
    }
    if (shown.id && shown.was.has(shown.id) && !now.has(shown.id)) accountPageLeft();
  }
  const connectedAccounts = () =>
    new Set(
      (state.remoteUI?.accounts?.() ?? []).filter(account => account.connected).map(account => account.id),
    );
  return { addressLeft, openAccountPage, accountPageLeft, accountPageChanged };
}
