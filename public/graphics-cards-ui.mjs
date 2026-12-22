/**
 * Paramètres › Application › Cartes graphiques, on the page (the reckoning: graphics-cards.mjs). Three lines, always
 * shown whole, whatever the number of cards; each a group of radios as the other rows of choices of the settings
 * (.settings-segments: a button each, Tab from one to the next, Entrée or Espace to choose). A segment that cannot be
 * chosen stays in reach, greyed, its reason in its bubble (`aria-disabled`, as the place of the dictation). A choice
 * is kept at once with the preferences (`onChange`: the settings save themselves), never refused during a creation.
 */
import { AUTO_TIP, blockModel, gpuChoices } from './graphics-cards.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function setupGraphicsCards({ $, node, icon, api, onChange = () => {} }) {
  const box = $('gpu-rows'),
    // Each line as it was made: its sign and its buttons, in the order of its segments.
    lines = new Map();
  let saved = gpuChoices(),
    current = gpuChoices(),
    context = { cards: [], llm: { place: 'local', gpuLayers: 999 }, dictation: null },
    shape = '';
  if (!box) return { load() {}, show() {}, dirty: () => false, save: async () => null, revert() {}, model: () => [], choices: () => gpuChoices() };

  /** The lines made again when the segments change (another card, a card gone): else only their states change. */
  /** Les colonnes du tableau, communes aux trois lignes : Automatique, les cartes, Toutes, Processeur. */
  function columns(model) {
    const found = new Map();
    for (const row of model) for (const segment of row.segments) if (!found.has(segment.value)) found.set(segment.value, segment);
    const rank = segment => (segment.value === 'auto' ? 0 : segment.card ? 1 : segment.value === 'all' ? 2 : 3);
    return [...found.values()].sort((a, b) => rank(a) - rank(b));
  }
  function build(model) {
    lines.clear();
    const all = columns(model),
      place = new Map(all.map((segment, at) => [segment.value, at + 1]));
    box.style?.setProperty?.('--gpu-cols', String(all.length));
    const head = $('gpu-head');
    head?.style?.setProperty?.('--gpu-cols', String(all.length));
    head?.replaceChildren?.(
      node('span', 'gpu-head-cell'),
      ...all.map(segment => {
        const cell = node('span', 'gpu-head-cell', segment.label);
        if (segment.card) cell.append(node('small', '', segment.sub));
        return cell;
      }),
    );
    box.replaceChildren(
      ...model.map(row => {
        const line = node('div', 'settings-row gpu-row'),
          name = node('span', 'settings-row-name gpu-row-name'),
          label = node('span', 'gpu-row-label', row.name),
          sign = node('span', 'gpu-note'),
          group = node('div', 'settings-segments gpu-choices');
        line.dataset.row = row.id;
        label.id = 'gpu-name-' + row.id;
        sign.tabIndex = 0;
        sign.setAttribute('role', 'img');
        sign.hidden = true;
        name.append(label, sign);
        group.setAttribute('role', 'radiogroup');
        group.setAttribute('aria-labelledby', label.id);
        group.style.setProperty('--gpu-count', String(row.segments.length));
        const buttons = row.segments.map(segment => {
          const choice = node('button', 'settings-segment gpu-choice'),
            title = node('span', 'gpu-choice-name', segment.label);
          choice.type = 'button';
          choice.dataset.value = segment.value;
          if (choice.style) choice.style.gridColumn = String(place.get(segment.value));
          choice.setAttribute('role', 'radio');
          choice.append(title);
          if (segment.card) choice.append(node('small', 'gpu-choice-sub', segment.sub));
          choice.onclick = () => {
            if (choice.getAttribute('aria-disabled') === 'true') return;
            pick(row.id, segment.value);
          };
          // A name cut by its width (three cards in a narrow window): whole in its bubble, when nothing else is said.
          const whole = () => {
            if (choice.dataset.tip && !choice.dataset.tipWhole) return;
            if (title.scrollWidth > title.clientWidth + 1) {
              choice.dataset.tip = choice.getAttribute('aria-label') || segment.label;
              choice.dataset.tipWhole = 'true';
            } else if (choice.dataset.tipWhole) {
              delete choice.dataset.tip;
              delete choice.dataset.tipWhole;
            }
          };
          // Heard before the bubble of the page (help-tips.mjs, on the body), which reads it on the way up.
          choice.addEventListener?.('pointerover', whole);
          choice.addEventListener?.('focusin', whole);
          return choice;
        });
        group.append(...buttons);
        line.append(name, group);
        lines.set(row.id, { sign, buttons });
        return line;
      }),
    );
  }
  function paint() {
    const model = blockModel(context, current),
      key = model.map(row => row.segments.map(segment => segment.value + '=' + segment.label + '/' + segment.sub).join(',')).join('|');
    if (key !== shape) {
      build(model);
      shape = key;
    }
    for (const row of model) {
      const { sign, buttons } = lines.get(row.id) ?? {};
      if (!sign) continue;
      // The sign beside the name of the line (Léo, 11/12: the line is « LLM » in every case): two rings for the card
      // shared with the generation, the cloud when the LLM in use goes through a service (or, on « Génération », when
      // its models by default are cloud ones), the globe for a server at an address.
      sign.hidden = !row.note;
      sign.dataset.kind = row.note?.kind ?? '';
      if (row.note) {
        sign.dataset.tip = row.note.tip;
        sign.setAttribute('aria-label', row.note.tip);
        const glyph = { shared: 'shared', cloud: 'cloud', address: 'globe' }[row.note.kind] ?? 'shared';
        if (sign.dataset.icon !== glyph) {
          sign.replaceChildren(icon(glyph));
          sign.dataset.icon = glyph;
        }
      }
      row.segments.forEach((segment, index) => {
        const choice = buttons[index];
        if (!choice) return;
        choice.setAttribute('aria-checked', String(segment.checked));
        choice.classList.toggle('is-auto', segment.auto);
        const said = [segment.label, segment.sub].filter(Boolean).join(', ');
        choice.setAttribute('aria-label', segment.auto ? `${said}, pris en Automatique` : said);
        delete choice.dataset.tipWhole;
        if (segment.reason) {
          choice.setAttribute('aria-disabled', 'true');
          choice.dataset.tip = segment.reason;
        } else {
          choice.removeAttribute('aria-disabled');
          if (segment.auto) choice.dataset.tip = AUTO_TIP;
          else delete choice.dataset.tip;
        }
      });
    }
  }
  function pick(row, value) {
    const next = { ...current, [row]: value, cards: { ...current.cards } };
    const card = context.cards.find(item => item.id === value);
    if (card) next.cards[value] = { name: card.name, memory: card.memory };
    current = gpuChoices(next);
    paint();
    onChange();
  }

  return {
    /** The choices kept (the preferences read at the opening of the settings), shown. */
    load(value) {
      saved = gpuChoices(value);
      current = gpuChoices(value);
      paint();
    },
    /**
     * What decides what can be chosen and what Automatique takes: the cards read (namedCards), where the LLM in use
     * runs, where the dictation runs. Drawn again only where it changed.
     */
    show(next) {
      context = { ...context, ...next };
      paint();
    },
    dirty: () => !same(current, saved),
    /** Kept with the other preferences. Gives the preferences kept, or null when nothing changed. */
    async save() {
      if (same(current, saved)) return null;
      const sent = current,
        { preferences } = await (await api('preferences', { gpus: sent })).json();
      saved = gpuChoices(preferences.gpus);
      // Chosen again while it was being kept: the newer choice stays in hand, kept after it.
      if (same(current, sent)) current = gpuChoices(saved);
      paint();
      return preferences;
    },
    /** What is kept, shown again (a save refused). */
    revert() {
      current = gpuChoices(saved);
      paint();
    },
    /** What the lines show (the tests read it). */
    model: () => blockModel(context, current),
    choices: () => gpuChoices(current),
  };
}
