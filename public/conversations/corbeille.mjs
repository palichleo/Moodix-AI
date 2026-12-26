/**
 * La corbeille : une conversation ou toutes y vont, celle des Paramètres (Application) les rend ou les efface.
 */
import { shortDate } from '../project-navigation.mjs';
import { forgetCopies } from '../session-copies.mjs';
import { UNTITLED } from './registre.mjs';

/**
 * The bin of the history, in Paramètres › Application (0.6.103): what was deleted these 30 days, by the
 * user or by the application, with why in a few words; « Restaurer » gives it back, « Supprimer
 * définitivement » erases it now. After 30 days it goes by itself (at the launch, and every six hours, 0.6.871). Erased,
 * it leaves nothing: its media with it. (0.6.871) The takes deleted alone are in it too,
 * under their number and the name of their conversation. (Léo, 12/12: « Il n'y a pas de
 * confirmation, ça supprime et basta. ») One click: its line goes at once, nothing asked.
 */
const TRASH_REASONS = {
  user: 'Supprimée par vous',
  'user-all': 'Avec tout l’historique',
  'studio-empty': 'Création du Studio sans résultat',
  'recovery-empty': 'Création sans résultat, retrouvée après un rechargement',
  prune: 'Jamais enregistrée',
};
/** Sous le nom d'une ligne de la Corbeille : d'où elle vient, ou qui l'a supprimée. */
const binnedWhy = item =>
  item.kind === 'take'
    ? item.from
      ? `De « ${item.from} »`
      : 'Prise supprimée'
    : item.kind === 'reel'
      ? 'Bobine supprimée par vous'
      : (TRASH_REASONS[item.reason] ?? 'Supprimée');
/**
 * Ce que « Supprimer définitivement » emporte en plus d'une conversation : les souvenirs qui en viennent et servent ailleurs. Dit
 * sur sa ligne, avant le clic.
 */
const emporte = ({ memories = 0 }) => (memories ? [`avec ${memories} ${memories > 1 ? 'souvenirs' : 'souvenir'}`] : []);
/** (0.6.871) The name of a take of the bin: « Prise 65 », « Prises 65, 66 », its model when it has no number. */
const binnedTakeName = item =>
  item.takes?.length ? (item.takes.length > 1 ? 'Prises ' : 'Prise ') + item.takes.join(', ') : item.workflowName || 'Prise';

export function corbeille(axolithe) {
  const {
    $, state, node, api, notice, updateControls, historiqueEcrit, dropAside, setConversationTitle, renderHistory,
    refreshHistory,
  } = axolithe;
  /**
   * Every conversation to the bin (Paramètres › Application), its question first. (0.6.937) One conversation goes there
   * from the panel of the bar, after the question that takes the place of its line (project-navigation.mjs).
   */
  function confirmHistoryDeletion() {
    // To the bin, 30 days (0.6.103): said as it is, no longer « supprimée … définitivement ».
    $('history-delete-title').textContent = 'Mettre tout l’historique à la corbeille ?';
    $('history-delete-description').textContent =
      'Toutes les conversations iront 30 jours dans la corbeille (Paramètres › Application), avec leurs prises. Ensuite, conversations et médias seront effacés. L’échange affiché sera fermé ; le brouillon de saisie sera conservé.';
    $('history-delete-error').hidden = true;
    if (!$('history-delete-dialog').open) $('history-delete-dialog').showModal();
  }
  /** « Mettre à la corbeille » of the question of Paramètres › Application: every conversation. */
  async function clearHistory() {
    $('history-delete-error').hidden = true;
    try {
      await putInBin(null);
      $('history-delete-dialog').close();
    } catch (error) {
      $('history-delete-error').textContent = error.message;
      $('history-delete-error').hidden = false;
    }
  }
  /** A conversation (`target`), or every one (null), to the bin; refused in words (an Error) during a work. */
  async function putInBin(target) {
    if (state.clearingHistory) return;
    // Never during a work (0.6.81): its take would be written in a conversation gone. (The server
    // refuses while a generation runs or Axolithe answers, not while a card waits for the user.)
    if (state.work || state.generating) throw new Error('Attendez la fin de la génération en cours pour supprimer.');
    state.clearingHistory = true;
    state.loadingHistory = true;
    updateControls();
    try {
      await historiqueEcrit();
      await api(target ? 'history/delete' : 'history/clear', { confirm: true, ...(target ? { id: target.id } : {}) });
      forgetCopies(target?.id ?? null);
      state.historyItems = target ? state.historyItems.filter(item => item.id !== target.id) : [];
      // (21/12) Its tab closes (the page's: a new conversation in its place, as the page).
      axolithe.tabsUI.retiree(target?.id ?? null);
      // The conversation set aside goes with it (its work is over: deleting one is refused during a work).
      // (21/12) Toutes sans `target`, sinon la sienne.
      dropAside(target?.id ?? null);
      if (!target || target.id === state.conversationId) {
        state.messages = [];
        state.conversationId = null;
        state.conversationInstructions = null;
        state.archiveSnapshot = null;
        state.historyDirty = false;
        $('messages').replaceChildren();
        $('welcome').hidden = false;
        setConversationTitle(UNTITLED);
        axolithe.assetsUI.quitterLaMaquette(null);
        state.studio?.conversationChanged?.();
      }
      renderHistory();
      // Deleted from the panel over the Archives: its takes leave the sheet.
      if (state.view === 'library') void axolithe.libraryUI.refresh();
      axolithe.projectUI.takesChanged();
      notice('');
      $('live-status').textContent = target ? 'Conversation mise à la corbeille.' : 'Historique mis à la corbeille.';
      // The bin of Paramètres › Application says it at once when it is open (0.6.103).
      void refreshTrash();
    } finally {
      state.clearingHistory = false;
      state.loadingHistory = false;
      updateControls();
      axolithe.contextMeter.schedule();
    }
  }
  async function refreshTrash() {
    const list = $('history-trash-list');
    if (!list) return;
    let items;
    try {
      const answer = await (await api('history/trash')).json();
      // (0.6.871) The takes deleted alone beside the conversations, the most recently deleted first.
      items = [
        ...(answer.conversations ?? []),
        ...(answer.takes ?? []).map(item => ({ ...item, kind: 'take', title: binnedTakeName(item) })),
        // (22/12) Les bobines aussi : supprimées, elles ne revenaient de nulle part.
        ...(answer.montages ?? []).map(item => ({ ...item, kind: 'reel', title: item.name })),
      ].sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt)));
    } catch {
      return;
    }
    list.replaceChildren(
      ...items.map(item => {
        const row = node('li', 'history-trash-item'),
          what = node('span', 'history-trash-what'),
          back = node('button', 'bouton creux history-trash-restore', 'Restaurer'),
          erase = node('button', 'bouton doux history-trash-erase', 'Supprimer définitivement');
        if (item.kind) row.dataset.kind = item.kind;
        what.append(
          node('span', 'history-trash-title', item.title || 'Sans titre'),
          node('span', 'history-trash-why', [binnedWhy(item), shortDate(item.deletedAt), ...emporte(item)].join(' · ')),
        );
        back.type = 'button';
        erase.type = 'button';
        back.onclick = () => void restoreFromTrash(item);
        erase.onclick = () => void eraseFromTrash(item, row);
        row.append(what, back, erase);
        return row;
      }),
    );
    $('history-trash-empty').hidden = items.length > 0;
    // (0.6.661) On its line of Application, how many wait there. (0.6.871) Each kind counted apart.
    const said = [
      [undefined, 'conversation'],
      ['take', 'prise'],
      ['reel', 'bobine'],
    ].flatMap(([kind, word]) => {
      const count = items.filter(item => item.kind === kind).length;
      return count ? `${count} ${word}${count > 1 ? 's' : ''}` : [];
    });
    $('history-trash-count').textContent = items.length ? `${said.join(', ')} · vidées après 30 jours` : 'Vide';
  }
  /** La ligne de la Corbeille qui a le clavier ; -1 : aucune. */
  const tenue = () => [...$('history-trash-list').children].findIndex(row => row.contains(document.activeElement));
  /** Partie avec son geste, le clavier passe à la ligne qui prend sa place, sinon à la dernière, sinon à « ‹ Application ». */
  function reprendre(place) {
    const ailleurs = document.activeElement?.isConnected && document.activeElement !== document.body;
    if (place < 0 || ailleurs) return;
    const list = $('history-trash-list'),
      row = list.children[Math.min(place, list.children.length - 1)];
    (row?.querySelector('button') ?? list.closest('[data-settings-page]')?.querySelector('.settings-back'))?.focus();
  }
  async function restoreFromTrash(item) {
    const place = tenue();
    try {
      if (item.kind === 'take') {
        await api('takes/restore', { conversationId: item.conversationId, id: item.id });
        $('live-status').textContent = `${item.title} restaurée.`;
        if (state.view === 'library') void axolithe.libraryUI.refresh();
      } else if (item.kind === 'reel') {
        await api('montages/restore', { id: item.id });
        $('live-status').textContent = `« ${item.title} » restaurée.`;
        if (state.view === 'library') void axolithe.libraryUI.refresh();
      } else {
        await api('history/restore', { id: item.id });
        $('live-status').textContent = `« ${item.title || 'Sans titre'} » restaurée.`;
        await refreshHistory().catch(error => notice(error.message));
      }
    } catch (error) {
      notice(error.message);
    }
    await refreshTrash();
    reprendre(place);
  }
  /** `row`: its line, gone at once; a refusal of the server brings it back (refreshTrash) and is said. */
  async function eraseFromTrash(item, row = null) {
    const place = tenue();
    row?.remove?.();
    try {
      if (item.kind === 'take') {
        await api('takes/erase', { conversationId: item.conversationId, id: item.id, confirm: true });
        $('live-status').textContent = `${item.title} effacée définitivement.`;
      } else if (item.kind === 'reel') {
        await api('montages/erase', { id: item.id, confirm: true });
        $('live-status').textContent = `« ${item.title} » effacée définitivement.`;
      } else {
        await api('history/erase', { id: item.id, confirm: true });
        $('live-status').textContent = `« ${item.title || 'Sans titre'} » effacée définitivement.`;
      }
    } catch (error) {
      notice(error.message);
    }
    await refreshTrash();
    reprendre(place);
  }
  return { confirmHistoryDeletion, clearHistory, putInBin, refreshTrash };
}
