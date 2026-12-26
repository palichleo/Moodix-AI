/**
 * « Vos LLM » (Paramètres › Axolithe) : une ligne par modèle, la recherche, celui qui est choisi.
 */
import { wholeWhenCut } from '../../help-tips.mjs';
import { localLine } from '../../llm-lines.mjs';
import { greyed, isGreyed } from '../moteurs.mjs';

/** Combien de modèles la liste montre avant « Voir les N autres ». */
const LLM_SHOWN = 8;

export function listeDesLLM(axolithe) {
  const { $, state, node, icon, llmServerId, openLLMPage, stopEngine, keepSetting, updateControls, prendreLeLLM } = axolithe;
  /**
   * « Vos LLM » (0.6.656, maquette du 05/12): one line a LLM, the one of the chat lit. The round, its name, one badge
   * (LOCAL or CLOUD), what it is (« Q4_K_M · 20,1 Go », or how a service is linked), its
   * icon Réglages. The services connected and the servers at an address after the local LLMs (remote-llm-ui.mjs). A list
   * longer than its room goes by pages (« 1 / 2 », two arrows, Page précédente / suivante at the keyboard): it never
   * scrolls.
   */
  /** La recherche de « Vos LLM » : sa ligne quitte la page quand la liste se vide, elle est donc tenue ici. */
  const llmSearchRow = $('llm-search-row'),
    llmSearchField = $('llm-search');
  /** What the lines of « Vos LLM » are drawn from: drawn anew when it changes (updateControls). */
  function llmListKey() {
    return [$('detected-model').disabled, $('detected-model').value, (state.detectedModels || []).length].join('|');
  }
  function renderLLMList() {
    const list = $('llm-list'),
      chosen = $('detected-model').value,
      off = $('detected-model').disabled;
    state.llmListKey = llmListKey();
    state.llmLineStop = null;
    const rows = (state.detectedModels || []).map(item => {
      // A remote model in use: its own line is lit, not the local one kept in the configuration.
      const lit = item.id === chosen && !state.status?.remote,
        name = item.name || 'Sans nom',
        row = node('div', 'llm-row is-line' + (lit ? ' is-chosen' : '')),
        pick = node('button', 'llm-pick'),
        head = node('span', 'llm-head'),
        settings = node('button', 'llm-edit llm-settings');
      pick.type = settings.type = 'button';
      pick.setAttribute('role', 'radio');
      pick.setAttribute('aria-checked', String(lit));
      head.append(node('span', 'llm-name', name), node('span', 'llm-badge', 'LOCAL'));
      wholeWhenCut(pick, head.children[0]);
      // (0.6.790) What refused its choice (the chat taken back from a remote model), in the place of its mono line.
      const key = 'local:' + item.id,
        refused = state.remoteUI?.refused?.(key) || '',
        facts = state.llmFacts?.[llmServerId(item)],
        // (Le serveur n'a rien trouvé à son chemin : déplacé, effacé, ou son disque débranché.)
        said = node('span', 'llm-path', refused || (facts === null ? 'Fichier introuvable' : localLine(item, facts)));
      if (facts === null && !refused) said.title = item.modelPath;
      (row.dataset ??= {}).line = key;
      if (refused) {
        row.classList.add('is-refused');
        said.setAttribute('role', 'alert');
        said.title = refused;
      }
      pick.append(node('span', 'llm-radio'), head, said);
      pick.disabled = off;
      // Chosen while a remote model answers: the chat comes back to this one at once.
      pick.onclick = () => (state.status?.remote ? void backToLocal(item) : chooseLLM(item.id));
      settings.append(icon('sliders'));
      settings.title = 'Réglages de ' + name;
      settings.setAttribute('aria-label', 'Réglages de ' + name);
      settings.onclick = () => openLLMPage(item.id);
      row.append(pick);
      if (lit) {
        const stop = node('button', 'bouton creux settings-head-button llm-line-stop', 'Arrêter');
        stop.type = 'button';
        stop.title = 'Arrêter ce modèle et rendre la mémoire qu’il tient';
        stop.setAttribute('aria-label', 'Arrêter ' + name);
        stop.onclick = () => (isGreyed(stop) ? undefined : stopEngine());
        row.classList.add('has-stop');
        row.append(stop);
        state.llmLineStop = stop;
        greyed(stop, state.llmStopGreyed);
      }
      row.append(settings);
      return row;
    });
    const lines = [...rows, ...(state.remoteUI?.lines?.(off) ?? [])];
    paintAccountWay();
    if (!lines.length) {
      list.replaceChildren(node('p', 'settings-note llm-empty', 'Aucun LLM pour l’instant : ajoutez-en un.'));
      if (llmSearchRow) llmSearchRow.hidden = true;
      if ($('llm-more')) $('llm-more').hidden = true;
      if ($('llm-none')) $('llm-none').hidden = true;
      return;
    }
    // Le modèle choisi en tête, la recherche, puis les autres. (0.6.790) La ligne juste ajoutée est montrée et marquée.
    const lit = lines.find(line => /(^| )is-chosen( |$)/.test(line.className)),
      others = lines.filter(line => line !== lit),
      search = llmSearchRow,
      found = state.llmFound && Date.now() < state.llmFound.until ? state.llmFound.key : '',
      added = found ? lines.find(line => line.dataset?.line === found) : null;
    lit?.classList.add('is-head');
    if (added) {
      added.classList.add('is-found');
      if (others.indexOf(added) >= LLM_SHOWN) state.llmShowAll = true;
      llmSearchField.value = '';
    }
    // (0.6.732) Drawn anew with the focus in it: the focus stays on the control of the same name; (0.6.790) on the round
    // of the same line (a round clicked, its line drawn anew).
    const active = document.activeElement,
      inside = Boolean(active && list.contains?.(active)),
      held = inside ? active.getAttribute?.('aria-label') : null,
      heldLine = inside && !held ? active.closest?.('[data-line]')?.dataset.line : null;
    if (search) search.hidden = !others.length;
    list.replaceChildren(...(lit ? [lit] : []), ...(search && others.length ? [search] : []), ...others);
    state.llmOthers = others;
    filterLLMList();
    if (held) [...list.querySelectorAll('[aria-label]')].find(item => item.getAttribute('aria-label') === held)?.focus();
    else if (heldLine) roundOfLine(heldLine)?.focus({ preventScroll: true });
    // (0.6.790) The line just added takes the focus once, as soon as its round can (greyed while the page works).
    if (added && state.llmFound.focus && !roundOfLine(found)?.disabled) {
      roundOfLine(found)?.focus({ preventScroll: true });
      added.scrollIntoView?.({ block: 'nearest' });
      state.llmFound.focus = false;
    }
  }
  /** La recherche et « Voir les N autres » : les lignes sont cachées ou montrées, sans redessiner la liste. */
  function filterLLMList() {
    const plain = text => String(text || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(),
      sought = plain(llmSearchField?.value).trim(),
      others = state.llmOthers || [];
    let shown = 0;
    others.forEach((line, at) => {
      line.hidden = sought ? !plain(line.textContent).includes(sought) : !state.llmShowAll && at >= LLM_SHOWN;
      if (!line.hidden) shown++;
    });
    const more = $('llm-more'),
      rest = others.length - LLM_SHOWN;
    if (more) {
      more.hidden = Boolean(sought) || rest <= 0;
      more.textContent = state.llmShowAll ? 'Voir moins' : rest > 1 ? `Voir les ${rest} autres` : 'Voir le dernier';
      more.setAttribute('aria-expanded', String(Boolean(state.llmShowAll)));
    }
    if ($('llm-none')) $('llm-none').hidden = !sought || shown > 0;
  }
  /** The round of the line `key` of « Vos LLM » (`local:<id>`, `chatgpt`, `service:<id>`), when its page shows it. */
  const roundOfLine = key =>
    [...($('llm-list').querySelectorAll?.('[data-line]') ?? [])]
      .find(line => line.dataset.line === key)
      ?.querySelector('.llm-pick');
  /**
   * (0.6.790) « Un compte » (Ajouter un LLM) names the accounts still to connect (those connected are lines of « Vos
   * LLM » already: the page « Vos comptes » that listed them a second time is gone). All three connected: greyed, with
   * its reason.
   */
  function paintAccountWay() {
    const go = $('llm-add-account');
    if (!go || !state.remoteUI?.accounts) return;
    const left = state.remoteUI
      .accounts()
      .filter(account => !account.connected)
      .map(account => account.name);
    $('llm-add-account-names').textContent = left.length ? left.join(', ') : 'Déjà dans vos LLM';
    go.setAttribute('aria-disabled', String(!left.length));
    go.title = left.length ? '' : 'ChatGPT, Claude et OpenRouter sont déjà connectés : ils sont dans « Vos LLM ».';
  }
  /**
   * (0.6.790) A line of « Vos LLM » shown where an addition ends (a file located, a server added, an account connected):
   * the tab on its list, the page of the list that holds it, the line marked a moment, the focus on its round.
   */
  function showLLMLine(key) {
    if ($('settings').dataset.tab !== 'ai') axolithe.settingsTabs.select('ai');
    if (axolithe.settingsPages.page('ai')) axolithe.settingsPages.open('ai', '');
    state.llmFound = { key, until: Date.now() + 1600, focus: true };
    renderLLMList();
    setTimeout(() => {
      if (state.llmFound?.key !== key) return;
      state.llmFound = null;
      for (const line of $('llm-list').querySelectorAll?.('.is-found') ?? []) line.classList.remove('is-found');
    }, 1600);
  }
  /** A line of « Vos LLM » chosen while a remote model answers: the server gives it the chat, both or neither. */
  async function backToLocal(item) {
    const selected = await state.remoteUI.local({ ...item, found: item.id !== 'current' && !state.models.some(one => one.id === item.id) });
    if (!selected) return;
    if (selected.models) state.models = selected.models;
    if (selected.config) prendreLeLLM(selected, item.id);
    $('detected-model').value = item.id;
    chooseDetectedModel();
    axolithe.contextMeter.schedule();
  }
  /** A line of « Vos LLM » chosen: the LLM of the chat, kept at once (true once it is the one chosen). */
  function chooseLLM(id) {
    if ($('detected-model').value !== id) {
      $('detected-model').value = id;
      chooseDetectedModel();
    }
    void keepSetting('llm');
    return $('detected-model').value === id;
  }
  function chooseDetectedModel() {
    axolithe.settingsSearch.refresh();
    updateControls();
    renderLLMList();
  }
  return { llmListKey, renderLLMList, filterLLMList, showLLMLine, chooseLLM, chooseDetectedModel };
}
