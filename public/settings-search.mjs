const normalized = value =>
  String(value || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
/**
 * (0.6.652) The neighbour words (planche « La recherche » du 05/12): a word typed that belongs to a group finds the
 * places marked with its first word in their key words, not every text that holds it. « localiser » finds the four
 * places where a file or a folder is chosen; so do emplacement, dossier, chemin, fichier, où. Compared with their
 * accents and as whole words: « ou » (« ou bien ») is not « où ».
 */
export const NEIGHBOURS = {
  localiser: [
    'localiser',
    'localise',
    'emplacement',
    'emplacements',
    'dossier',
    'dossiers',
    'chemin',
    'chemins',
    'fichier',
    'fichiers',
    'où',
    'parcourir',
    'situer',
  ],
};
/** The group a word typed belongs to (its first word), or ''. */
export function neighbourOf(term) {
  const word = String(term || '').toLowerCase();
  return Object.keys(NEIGHBOURS).find(group => NEIGHBOURS[group].includes(word)) || '';
}
/** The words said under the results when a neighbour word was typed (« emplacement, dossier, chemin… »). */
const NEIGHBOUR_NOTE = 'La recherche trouve aussi par les mots voisins : emplacement, dossier, chemin, fichier, où.';
const wordsOf = text => new Set(normalized(text).split(/[^a-z0-9.]+/).filter(Boolean));
/**
 * A line that is a setting of its own, when a block holds several: a field, a model, a LLM, a switch, a line.
 * A block without them is one setting.
 */
const UNITS =
  '.field-group, .model-line, .models-file-row, .llm-row, .history-toggle, .settings-row, .component-row, .set-line';
/** The lines of a block that hold no other line. */
function linesOf(item) {
  const all = [...(item.querySelectorAll?.(UNITS) ?? [])].filter(unit => unit?.classList);
  return all.filter(unit => !all.some(other => other !== unit && unit.contains?.(other)));
}
/** What a line says, its fields' values with it (a path is found by its folder). */
const textOf = element =>
  (element.textContent || '') +
  ' ' +
  [...(element.querySelectorAll?.('input:not([type="hidden"]), textarea') ?? [])]
    .map(control => control.value || control.placeholder || '')
    .join(' ');
const clean = text => String(text || '').replace(/\s+/g, ' ').trim();
/** The own words of an element, without those of its children (the name of a line, not its small sentence). */
const ownText = element =>
  clean(
    [...(element?.childNodes ?? [])]
      .filter(node => node.nodeType === 3)
      .map(node => node.nodeValue)
      .join(' '),
  ) || clean(element?.textContent);
/** The name of a line as the results say it. */
function nameOf(line) {
  if (line.dataset?.settingsName) return line.dataset.settingsName;
  const named = line.querySelector?.('.settings-row-name, .set-name, .model-name, .component-name strong, .llm-name, label');
  if (named) return ownText(named);
  return ownText(line).slice(0, 80);
}
/** What a line says under its name: its small sentence, else its bubble (first sentence). */
function subOf(line) {
  const small = line.querySelector?.('.settings-row-name small, .component-detail');
  const said = clean(small?.textContent) || clean(line.title || line.dataset?.tip || '');
  return said.length > 110 ? said.slice(0, said.indexOf(' ', 100) > 0 ? said.indexOf(' ', 100) : 110) + '…' : said;
}
/** Hidden by the page itself (not by being on another tab or sub-page, nor a place the search alone shows). */
function hiddenByPage(element, top) {
  for (let node = element; node && node !== top; node = node.parentElement) {
    const data = node.dataset ?? {};
    if (node.hidden && !('settingsPage' in data) && !('settingsOnlySearch' in data) && !('settingsPanel' in data))
      return true;
  }
  return false;
}

/**
 * The search of the settings (planche « La recherche », 05/12): the settings found in every tab and sub-page
 * together, one line each, under « 4 réglages pour « localiser » », its path (« MODÈLES › LOCALISER MES MODÈLES »),
 * its name with the word marked, what it does, and « Ouvrir » that leads to it. Each tab says how many it holds.
 * dialog: the settings; results: the part shown while searching; list: the lines; title: their heading;
 * empty: « Aucun paramètre trouvé. »; note: the neighbour words, when one was typed; tabName(panel): the name of
 * the tab of a panel; onOpen(entry): « Ouvrir »; onRefresh(searching): told after each search.
 */
export function setupSettingsSearch({
  dialog,
  input,
  empty,
  title = null,
  results = null,
  list = null,
  note = null,
  scroller = dialog,
  tabName = () => '',
  onOpen = () => {},
  onRefresh = () => {},
}) {
  let entries = [];
  /** The word found, marked in a name (accents left as they are). */
  function marked(text, terms) {
    const page = dialog.ownerDocument;
    const places = [],
      flat = [...text]
        .map((letter, index) => {
          const plain = normalized(letter);
          for (let count = 0; count < plain.length; count++) places.push(index);
          return plain;
        })
        .join(''),
      ranges = [];
    for (const term of terms)
      for (let at = flat.indexOf(term); at >= 0; at = flat.indexOf(term, at + term.length))
        ranges.push([places[at], places[at + term.length - 1] + 1]);
    ranges.sort((a, b) => a[0] - b[0]);
    const pieces = [];
    let last = 0;
    for (const [start, end] of ranges) {
      if (start < last) continue;
      if (start > last) pieces.push(page.createTextNode(text.slice(last, start)));
      const hit = page.createElement('mark');
      hit.className = 'settings-hit';
      hit.textContent = text.slice(start, end);
      pieces.push(hit);
      last = end;
    }
    if (last < text.length) pieces.push(page.createTextNode(text.slice(last)));
    return pieces;
  }
  /** Where an item is: its tab, its sub-page, its section (or the path it gives itself). */
  function pathOf(item, panel) {
    if (item.dataset?.settingsPath) return item.dataset.settingsPath;
    const page = item.closest?.('[data-settings-page]'),
      sub = page?.dataset.settingsPage ? clean(page.querySelector?.('.settings-panel-title')?.textContent) : '',
      section = item.closest?.('[data-settings-section]')?.dataset.settingsSection || '';
    return [tabName(panel), sub, section].filter((part, at, all) => part && part !== all[at - 1]).join(' › ');
  }
  function find(query) {
    const terms = query.split(/\s+/).filter(Boolean),
      found = [];
    if (!terms.length) return { terms: [], found, neighbour: false };
    const groups = terms.map(neighbourOf),
      plain = terms.map(normalized);
    for (const item of dialog.querySelectorAll('[data-settings-item]')) {
      const panel = item.closest?.('[data-settings-panel]');
      if (hiddenByPage(item, panel)) continue;
      const keywords = wordsOf(item.dataset?.settingsKeywords),
        section = item.closest?.('[data-settings-section]')?.dataset.settingsSection || '',
        whole = Boolean(item.dataset?.settingsName),
        lines = whole ? [] : linesOf(item).filter(line => !hiddenByPage(line, item));
      // A word of a group: the places marked with its group, or a line whose name holds that word whole.
      const lineMatches = line =>
        terms.every((term, at) =>
          groups[at]
            ? wordsOf(nameOf(line)).has(plain[at])
            : normalized(nameOf(line) + ' ' + subOf(line) + ' ' + textOf(line)).includes(plain[at]),
        );
      // What the block says: its section, its key words, its own name, and its lines the page shows.
      const said = normalized(
        [
          section,
          item.dataset?.settingsKeywords,
          item.dataset?.settingsName,
          item.dataset?.settingsSub,
          lines.length ? lines.map(textOf).join(' ') : textOf(item),
        ].join(' '),
      );
      const itemMatches = () => terms.every((term, at) => (groups[at] ? keywords.has(groups[at]) : said.includes(plain[at])));
      const hits = lines.filter(lineMatches);
      if (hits.length && !groups.some(Boolean))
        for (const line of hits) found.push({ item, line, panel, name: nameOf(line), sub: subOf(line), path: pathOf(item, panel) });
      else if (itemMatches())
        found.push({
          item,
          line: item,
          panel,
          name: item.dataset?.settingsName || section,
          sub: item.dataset?.settingsSub || '',
          path: pathOf(item, panel),
        });
      else for (const line of hits) found.push({ item, line, panel, name: nameOf(line), sub: subOf(line), path: pathOf(item, panel) });
    }
    return { terms: plain, found, neighbour: groups.some(Boolean) };
  }
  function draw(terms, query) {
    const page = dialog.ownerDocument;
    if (!list || !page?.createElement) return;
    list.replaceChildren(
      ...entries.map(entry => {
        const row = page.createElement('li'),
          words = page.createElement('div'),
          path = page.createElement('span'),
          name = page.createElement('span'),
          open = page.createElement('button');
        row.className = 'settings-found-row';
        words.className = 'settings-found-words';
        path.className = 'settings-found-path';
        path.textContent = entry.path;
        name.className = 'settings-found-name';
        name.append(...marked(entry.name, terms));
        words.append(path, name);
        if (entry.sub) {
          const sub = page.createElement('small');
          sub.textContent = entry.sub;
          words.append(sub);
        }
        open.type = 'button';
        open.className = 'secondary settings-found-open';
        open.textContent = 'Ouvrir';
        open.setAttribute('aria-label', 'Ouvrir : ' + entry.name);
        open.onclick = () => onOpen(entry);
        row.append(words, open);
        return row;
      }),
    );
  }
  function refresh() {
    const query = String(input.value || '').trim(),
      { terms, found, neighbour } = find(query);
    entries = found;
    const counts = new Map();
    for (const entry of found) if (entry.panel) counts.set(entry.panel, (counts.get(entry.panel) ?? 0) + 1);
    // How many each tab holds (settings-tabs.mjs reads it).
    for (const panel of dialog.querySelectorAll?.('[data-settings-panel]') ?? [])
      if (panel.dataset) panel.dataset.settingsHits = terms.length ? String(counts.get(panel) ?? 0) : '';
    draw(terms, query);
    if (title) {
      title.textContent = found.length ? `${found.length} ${found.length > 1 ? 'réglages' : 'réglage'} pour « ${query} »` : '';
      title.hidden = !terms.length || !found.length;
    }
    if (results) results.hidden = !terms.length;
    if (list) list.hidden = !found.length;
    if (note) {
      note.textContent = neighbour && found.length ? NEIGHBOUR_NOTE : '';
      note.hidden = !(neighbour && found.length);
    }
    dialog.classList?.toggle('is-searching', terms.length > 0);
    empty.hidden = found.length > 0 || !terms.length;
    scroller.scrollTop = 0;
    onRefresh(terms.length > 0);
  }
  function reset() {
    input.value = '';
    refresh();
  }
  input.addEventListener('input', refresh);
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape' && input.value) {
      event.preventDefault();
      event.stopPropagation();
      reset();
    }
    // Entrée leads to the first place found; never the « Enregistrer » of the form around.
    if (event.key === 'Enter') {
      event.preventDefault();
      if (entries.length) onOpen(entries[0]);
    }
  });
  return { refresh, reset, found: () => entries.slice() };
}
