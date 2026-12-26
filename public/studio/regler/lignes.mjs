/**
 * Les réglages d’un modèle, ligne par ligne, et leur fenêtre.
 */
import { icone } from '../../composants/noeud.mjs';
import { engineOnly } from '../../missing-file.mjs';
import { SETTING_TIPS, settingName, VALUE_NAMES } from '../../setting-names.mjs';
import { ROLES } from '../mots.mjs';
import {
  BAR_HELP, fineSetting, fineValue, ONLY_WITH, onlyInputs, onlyRole, pieceOf, rareSetting, SETTING_HELP, settingValue,
  strengthText,
} from '../reglages.mjs';
import { missingSize } from '../telecharger.mjs';

export function lignes(studio) {
  const {
    etat, node, folderGone, drafts, barLine, paintSave, button, locked, aiTarget, readout, textarea, select, field,
  } = studio;
  /**
   * Why the model in hand cannot be used on this computer (no NVIDIA card for a model that computes on
   * one); null when it can. (0.6.200) Its reason alone: the others, greyed in the list, say theirs in their
   * bubble. Under the list it said those of the four, the model in hand ready or not (check of 21/11,
   * overload, problem 8).
   */
  function unavailableNote(workflow) {
    if (!workflow?.unavailable) return null;
    // (0.6.480) Not on this computer (maquette-studio-sans-modele, 27/11): what it is for, then in amber « Pas sur cet
    // ordinateur · 17,7 Go ». Its reason (« Fichier introuvable… ») said nothing of what to do.
    if (workflow.missing) {
      const absent = node('p', 'studio-model-note studio-absent-note', workflow.does ? workflow.does + ' ' : ''),
        // (0.6.479) Its files all here, the engine of a new installation alone to fetch (Qwen-Image-Edit, 27/11).
        lacks = engineOnly(workflow.missing) ? 'Il manque le moteur de génération · ' : 'Pas sur cet ordinateur · ';
      absent.append(node('b', 'studio-absent-size', folderGone(workflow.missing) || lacks + missingSize(workflow)));
      return absent;
    }
    const note = node('p', 'studio-model-note', workflow.unavailable);
    note.setAttribute('role', 'note');
    return note;
  }
  /**
   * Why a setting the model only reads with an input changes nothing now, the case of that input
   * empty ('' when it is read): said in its tip, the setting greyed. (0.6.102) A continuation reads
   * it with the clip it continues; with several inputs, each is named.
   */
  function idleReason(workflow, setting, draft = drafts[etat.mode]) {
    const role = onlyRole(workflow, setting),
      inputs = [...new Set(onlyInputs(workflow, setting))];
    if (!role || (etat.extending && inputs.includes('source'))) return '';
    if (inputs.some(input => (draft.inputs[input] ?? []).some(Boolean))) return '';
    const names = inputs.map(input => `« ${ROLES[input] ?? input} »`);
    return (
      ONLY_WITH[role] ??
      (names.length > 1
        ? `Sert seulement avec l’entrée ${names.slice(0, -1).join(', ')} ou ${names.at(-1)}.`
        : `Sert seulement avec l’entrée ${names[0]}.`)
    );
  }
  /**
   * A decimal setting on its bar, by hundredths (« Débruitage », 0,60 to 0,70), what its values do
   * said in its tip, under the pointer and on the focus (help-tips.mjs), as the other settings say
   * theirs: no line under it any more (0.6.92). One the model only reads with an input (an image to
   * modify) is greyed while the case of that input is empty, and its tip says why in place of that
   * help: never unavailable without its reason.
   */
  function fineLine(workflow, setting, { side = '' } = {}) {
    const draft = drafts[etat.mode],
      store = (draft.settings[workflow.id] ??= {}),
      low = setting.min,
      high = setting.max,
      list = [];
    for (let step = 0; low + step * 0.01 <= high + 1e-9; step++) list.push(Math.round((low + step * 0.01) * 100) / 100);
    const reason = idleReason(workflow, setting, draft),
      idle = Boolean(reason),
      label = settingName(setting.key),
      said = idle ? reason : (BAR_HELP[setting.key] ?? ''),
      line = barLine(label, {
        key: 'setting-' + setting.key,
        count: list.length,
        index: Math.max(0, list.indexOf(fineValue(setting, store[setting.key]))),
        share: place => (list[place] - low) / (high - low),
        text: place => strengthText(list[place]),
        onInput: place => {
          store[setting.key] = list[place];
        },
        disabled: idle,
      }),
      wrapper = node('div', 'studio-fine' + (idle ? ' is-idle' : ''));
    wrapper.append(line);
    if (said) {
      // The tip of the whole line: a greyed bar takes no focus, its label and its value the pointer.
      line.title = said;
      // (0.6.205) In the window of a piece, beside the window (`side`): above the bar, it covered its name.
      if (side) line.dataset.tipSide = side;
      // Read by screen readers after the bar, where the line under it said it, without its room.
      wrapper.append(node('span', 'sr-only', said));
    }
    return wrapper;
  }
  /**
   * The rare settings, under « ··· » (axolithe-design.md 10, 20, 28): the seed (a field, empty for
   * one drawn at each creation, and a die), then the workflow's own settings; one line each.
   * (0.6.205, captures 99 and 109) Not those that are set with one piece alone (pieceOf): `piece`, a
   * role, gives the lines of that piece for its window, without the seed.
   */
  function rareLines(workflow, { piece = null } = {}) {
    const draft = drafts[etat.mode],
      lines = [];
    let last = null;
    // (0.6.102) A seed « Fixe » too: the workflow's own while the field is empty (said in its place),
    // the one the user names otherwise, for this creation.
    const seedFixed = Number.isSafeInteger(workflow.seedFixed) ? workflow.seedFixed : null;
    if (!piece && (workflow.seeded || seedFixed !== null)) {
      const row = node('div', 'studio-set-line studio-seed'),
        seed = node('input'),
        write = value => {
          seed.value = draft.seed = value;
          clear.hidden = !value;
          paintSave();
        },
        clear = button('studio-seed-x', '', () => (write(''), seed.focus?.())),
        dice = button('studio-dice', '', () => write(String(Math.floor(Math.random() * 2 ** 32))));
      seed.type = 'text';
      seed.inputMode = 'numeric';
      seed.placeholder = seedFixed !== null ? String(seedFixed) : 'Aléatoire';
      seed.value = draft.seed;
      seed.disabled = locked();
      seed.setAttribute('aria-label', 'Seed');
      // (Des chiffres seulement : le reste ne s'écrit pas.)
      seed.oninput = () => write(seed.value.replace(/\D/g, ''));
      aiTarget(seed, 'seed');
      clear.hidden = !draft.seed;
      clear.append(icone('x', 'petite'));
      clear.title = 'Revenir à un seed aléatoire';
      clear.setAttribute('aria-label', 'Revenir à un seed aléatoire');
      dice.append(icone('de'));
      dice.title = 'Tirer un seed';
      dice.setAttribute('aria-label', 'Tirer un seed');
      dice.disabled = clear.disabled = locked();
      row.append(node('span', 'studio-bar-label', 'Seed'), seed, clear, dice);
      last = row;
    }
    for (const setting of workflow.settings) {
      // Not the lyrics, who is who (in the windows of its two pieces, windowLines), a sound's length (on the
      // bar of Durée): rareSetting.
      if (!rareSetting(setting)) continue;
      // (0.6.555) The fineness of Objet 3D is on its own line (detailLine).
      if (workflow.verb === 'create_object' && setting.key === 'detail') continue;
      // (0.6.205) Each line where it is set: in the window of its piece, or here.
      if (pieceOf(workflow, setting) !== piece) continue;
      if (fineSetting(setting)) {
        lines.push(fineLine(workflow, setting, { side: piece ? 'right' : '' }));
        continue;
      }
      // Kept per workflow: a song's length is not a sound effect's.
      const store = (draft.settings[workflow.id] ??= {}),
        value = store[setting.key] ?? setting.default ?? '',
        label = settingName(setting.key),
        set = next => {
          store[setting.key] = next;
          readout();
        };
      let control;
      if (setting.type === 'boolean') {
        // (0.6.102) On or off (« Audio » of LTX 2.5): a switch, sent as such. A number field took
        // « false » from a take and refused the creation.
        control = node('input', 'studio-setting-switch');
        control.type = 'checkbox';
        control.checked = settingValue(setting, value) === true;
        control.onchange = () => set(control.checked);
      } else if (setting.type === 'string' && !setting.choices) {
        control = textarea(String(value), 4, SETTING_HELP[setting.key] ?? '', set);
        if (setting.maxLength) control.maxLength = setting.maxLength;
      } else if (setting.choices)
        control = select(
          setting.choices.map(choice => [choice, VALUE_NAMES[setting.key]?.[choice] ?? String(choice)]),
          value,
          set,
        );
      else {
        control = node('input');
        control.type = 'number';
        control.value = String(value);
        if (setting.min !== undefined) control.min = String(setting.min);
        if (setting.max !== undefined) control.max = String(setting.max);
        if (setting.type === 'integer') control.step = String(setting.multipleOf ?? 1);
        else if (setting.multipleOf) control.step = String(setting.multipleOf);
        else control.step = 'any';
        control.oninput = () => set(control.value);
        // (0.6.102) Beyond its bounds, the nearest value they allow, shown at once: a whole number
        // beyond them refused the creation, a decimal was made at its limit while 12 stayed shown.
        control.onchange = () => {
          const held = settingValue(setting, control.value);
          if (held === '' || String(held) === control.value) return;
          control.value = String(held);
          set(held);
        };
      }
      aiTarget(control, 'setting-' + setting.key);
      const wrapper = field(label, control, { wide: setting.type === 'string' && !setting.choices }),
        // (0.6.102) Read only with an input not given (« Compression des images (CRF) » without a start
        // or an end image): greyed as a bar is, and why in its tip.
        idle = idleReason(workflow, setting, draft);
      // Its name, its switch at the right, on one line.
      if (setting.type === 'boolean') wrapper.className += ' is-switch';
      if (idle) {
        control.disabled = true;
        wrapper.className += ' is-idle';
        wrapper.title = idle;
        wrapper.append(node('span', 'sr-only', idle));
      } else if (setting.max !== undefined)
        wrapper.title = `De ${String(setting.min ?? 0).replace('.', ',')} à ${String(setting.max).replace('.', ',')}.`;
      else if (SETTING_TIPS[setting.key]) wrapper.title = SETTING_TIPS[setting.key];
      lines.push(wrapper);
    }
    // (Le seed après les réglages du modèle.)
    if (last) lines.push(last);
    return lines;
  }
  /** (0.6.600) The lines of « Plus de réglages » (the seed, the model's own), in the window of the Réglages. */
  function rareBlock(rare) {
    const block = node('div', 'studio-set-block studio-set-rare');
    block.append(...rare);
    return block;
  }
  /**
   * (0.6.600) The lyrics of a song, in the window of the Réglages (« pour la musique : Paroles et Langue »): no longer
   * under the prompt, opened from « Ajouter ». Its field always there with the model that takes them.
   */
  function lyricsOf(workflow) {
    const lyrics = workflow.settings.find(setting => setting.key === 'lyrics' && setting.type === 'string');
    if (!lyrics) return null;
    const store = (drafts[etat.mode].settings[workflow.id] ??= {}),
      value = store.lyrics ?? lyrics.default ?? '',
      box = textarea(String(value), 4, SETTING_HELP.lyrics, next => {
        store.lyrics = next;
      });
    if (lyrics.maxLength) box.maxLength = lyrics.maxLength;
    aiTarget(box, 'setting-lyrics');
    return field(settingName('lyrics'), box, { wide: true });
  }
  return { unavailableNote, rareLines, rareBlock, lyricsOf };
}
