/**
 * Les LoRA : ceux du modèle, ceux que l’utilisateur ajoute, leur force.
 */
import { icone } from '../../composants/noeud.mjs';
import { MAX_STYLES } from '../mots.mjs';
import { freeStrength, strengths, strengthText } from '../reglages.mjs';
import { leaf } from '../valeurs.mjs';

export function loras(studio) {
  const { etat, node, icon, drafts, button, render, locked, slider, select } = studio;
  /**
   * Les LoRA : those of the workflow first (a
   * padlock in place of ×, their bar greyed when their strength is fixed there, their switch when
   * they are left to the assistant), then those added here, three at most, 0 to 2.
   */
  function loraBlock(workflow, styled) {
    const own = workflow.loras ?? [];
    if (!own.length && !styled) return null;
    const draft = drafts[etat.mode],
      section = node('section', 'studio-set-block studio-lora-block');
    section.setAttribute('aria-label', 'LoRA');
    for (const lora of own) section.append(workflowLoraRow(workflow, lora));
    if (!styled) return section;
    draft.styles.forEach((style, index) => section.append(styleRow(style, index)));
    if (!etat.info.styles.length) section.append(node('p', 'studio-lora-note', 'Aucun LoRA : le dossier loras est vide.'));
    else if (draft.styles.length >= MAX_STYLES) section.append(node('p', 'studio-lora-note', 'Trois LoRA, c’est le maximum.'));
    else {
      // (0.6.549) Never a LoRA that is no style (« Layout to Render »), unless there is none other. Never one added
      // already: every file taken, a note in the place of the button.
      const taken = draft.styles.map(style => style.name),
        free = etat.info.styles.filter(file => !etat.info.stylesHeld?.[file]),
        next = (free.length ? free : etat.info.styles).find(file => !taken.includes(file));
      if (next === undefined) {
        section.append(node('p', 'studio-lora-note', 'Chacun de vos LoRA est déjà ajouté.'));
        return section;
      }
      const add = button('studio-lora-plus', '', () => {
        draft.styles.push({ name: next, strength: 1 });
        render();
      });
      add.append(icone('plus', 'petite'), node('span', '', draft.styles.length ? 'Ajouter un autre LoRA' : 'Ajouter un LoRA'));
      add.disabled = locked();
      section.append(add);
    }
    return section;
  }
  /** A LoRA of the workflow: its name, its strength (greyed when fixed there), its switch, a padlock. */
  function workflowLoraRow(workflow, lora) {
    const choice = loraChoice(workflow, lora),
      free = freeStrength(lora),
      low = free ? Number(lora.strength.min ?? 0) : Math.min(0, choice.strength),
      high = free ? Number(lora.strength.max ?? 2) : Math.max(2, choice.strength),
      list = strengths(low, high),
      row = node('div', 'studio-lora-row is-workflow' + (choice.on ? '' : ' is-off')),
      name = node('span', 'studio-lora-title'),
      { track, value } = slider({
        label: 'Force du LoRA ' + lora.name,
        count: list.length,
        index: Math.max(0, Math.round((choice.strength - low) / 0.05)),
        share: place => (high > low ? (list[place] - low) / (high - low) : 1),
        text: place => strengthText(list[place]),
        onInput: place => {
          choice.strength = list[place];
        },
        disabled: !free || !choice.on,
      }),
      lock = node('span', 'studio-lora-lock');
    // (Left to the assistant, it has its switch: no mark of Moodix AI beside its name, 0.6.92.)
    name.append(node('span', 'studio-lora-label', lora.name));
    name.title = lora.description ? lora.name + ' · ' + lora.description : lora.name;
    if (!free) value.title = 'Force fixée dans Paramètres › Création';
    lock.append(icon('lock'));
    lock.setAttribute('role', 'img');
    lock.setAttribute('aria-label', 'LoRA du modèle');
    lock.title = 'LoRA du modèle : réglé dans Paramètres › Création';
    row.append(name, track, value);
    if (lora.assistant) {
      const toggle = node('input', 'studio-lora-switch');
      toggle.type = 'checkbox';
      toggle.checked = choice.on;
      toggle.disabled = locked();
      toggle.title = 'Utiliser ce LoRA pour cette création';
      toggle.setAttribute('aria-label', 'Utiliser le LoRA ' + lora.name);
      toggle.onchange = () => {
        choice.on = toggle.checked;
        render();
      };
      row.append(toggle);
    }
    row.append(lock);
    return row;
  }
  /** Le nom d'un LoRA dans sa liste ; deux fichiers du même nom se distinguent par leur dossier. */
  function styleName(file) {
    const short = leaf(file),
      folder = String(file).split(/[\\/]/).slice(0, -1).join('/');
    return folder && etat.info.styles.some(other => other !== file && leaf(other) === short) ? `${short} (${folder})` : short;
  }
  /** A LoRA added here: its name (a click opens the list), its strength from 0 to 2, × to remove it. */
  function styleRow(style, index) {
    const draft = drafts[etat.mode],
      list = strengths(0, 2),
      row = node('div', 'studio-lora-row'),
      name = select(
        etat.info.styles.map(file => [file, styleName(file)]),
        style.name,
        value => {
          style.name = value;
          name.title = styleName(value);
          studio.paintSave();
        },
      ),
      { track, value } = slider({
        label: 'Force du LoRA ' + styleName(style.name),
        count: list.length,
        index: Math.max(0, Math.min(list.length - 1, Math.round(style.strength / 0.05))),
        share: place => list[place] / 2,
        text: place => strengthText(list[place]),
        onInput: place => {
          style.strength = list[place];
        },
      }),
      remove = button(
        'studio-lora-drop',
        '',
        () => {
          draft.styles.splice(index, 1);
          render();
        },
      );
    remove.append(icone('x', 'petite'));
    name.className = 'studio-lora-pick';
    name.title = styleName(style.name);
    // (0.6.549) A LoRA that is no style (« Layout to Render », which the maquette takes alone): greyed in the list,
    // why in its bubble (glass-menu.mjs), as the rule is: greyed, not hidden.
    for (const option of name.options ?? [])
      if (etat.info.stylesHeld?.[option.value]) {
        option.disabled = true;
        option.title = etat.info.stylesHeld[option.value];
      }
    name.disabled = locked();
    name.setAttribute('aria-label', 'LoRA ' + (index + 1));
    remove.title = 'Retirer ce LoRA';
    remove.setAttribute('aria-label', 'Retirer ce LoRA');
    remove.disabled = locked();
    row.append(name, track, value, remove);
    return row;
  }
  /**
   * What this creation does with a LoRA of its workflow: on or off, and how strongly. What the
   * workflow fixes follows it (switched there, it is so here at once); the rest is chosen here.
   */
  function loraChoice(workflow, lora, draft = drafts[etat.mode]) {
    const own = (draft.workflowLoras[workflow.id] ??= {}),
      start = freeStrength(lora)
        ? (lora.strength.default ?? Math.min(lora.strength.max ?? 1, Math.max(lora.strength.min ?? 1, 1)))
        : lora.strength.value;
    const choice = (own[lora.id] ??= { on: lora.on, strength: start });
    if (!lora.assistant) choice.on = true;
    if (!freeStrength(lora)) choice.strength = lora.strength.value;
    else if (Number.isFinite(lora.strength.min) && Number.isFinite(lora.strength.max))
      choice.strength = Math.min(lora.strength.max, Math.max(lora.strength.min, choice.strength));
    return choice;
  }
  /** The workflow's LoRAs left to the assistant, as this creation has them, in the model's terms. */
  function loraArgs(workflow, draft = drafts[etat.mode]) {
    const result = {};
    for (const lora of workflow?.loras ?? []) {
      const choice = loraChoice(workflow, lora, draft),
        entry = {};
      if (lora.assistant) entry.enabled = choice.on;
      if (choice.on && freeStrength(lora)) entry.strength = choice.strength;
      if (Object.keys(entry).length) result[lora.id] = entry;
    }
    return Object.keys(result).length ? result : null;
  }
  /**
   * What the Studio says of the LoRAs a take was made with whose files are no longer in their
   * folder (`of`: « cette prise », « la dernière prise »), each once; '' when none is missing.
   */
  function goneLoras(names, of) {
    const files = [...new Set(names)];
    return files.length > 1
      ? `${files.length} LoRA de ${of} ne sont plus dans le dossier loras : ${files.join(', ')}.`
      : files.length
        ? `Un LoRA de ${of} n’est plus dans le dossier loras : ${files[0]}.`
        : '';
  }
  return { loraBlock, loraChoice, loraArgs, goneLoras };
}
