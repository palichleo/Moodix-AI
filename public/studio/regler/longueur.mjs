/**
 * La durée d’une vidéo ou d’un son, et la rangée de ses images de début et de fin.
 */
import { DETAILS } from '../../objects.mjs';
import { settingName } from '../../setting-names.mjs';
import { dureeReglable, plusProche } from '../duree.mjs';
import { touchesDesSortes } from '../modele.mjs';
import { ADD, BUSY_HERE, DETAIL_TIPS, PICTO, ROLES } from '../mots.mjs';
import { greyable, seconds } from '../valeurs.mjs';

export function longueur(studio) {
  const {
    etat, node, locked, drafts, unlight, readout, whyNot, aiTarget, takesImages, refilming, prolongPiece, offPiece,
    slot, barLine, sizing, offered, choose, syncSoon, button, render,
  } = studio;
  /** The length set in Réglages, written as everywhere, and its place between the model's ends. */
  function spanLength(workflow) {
    const length = lengthOf(workflow);
    if (!length) return null;
    const low = length.list[0],
      high = length.list.at(-1);
    return { ...length, low, high, share: high > low ? (length.value - low) / (high - low) : 1 };
  }
  /**
   * La durée, sur la ligne du début à la fin (studio/duree.mjs).
   */
  function paintSpan() {
    if (!etat.span) return;
    const length = spanLength(etat.span.workflow);
    etat.span.time.hidden = !length;
    if (length) etat.span.time.mettre(length.value, length.list);
  }
  /** Change the same frame-derived step from either duration control. */
  function setDuration(length, index) {
    if (locked()) return;
    const place = Math.max(0, Math.min(length.list.length - 1, index));
    if (drafts[etat.mode][length.key] === length.list[place]) return;
    drafts[etat.mode][length.key] = length.list[place];
    // (0.6.861) The pill sends no input event (pointer and keys only): its light goes here.
    unlight({ target: etat.span?.time ?? null });
    readout();
    lengthMoved();
  }
  function durationHandle(workflow) {
    const length = lengthOf(workflow),
      time = dureeReglable({
        nom: etat.extending ? 'Durée ajoutée' : 'Durée',
        liste: length.list,
        valeur: length.value,
        dit: seconds,
        change: value => setDuration(lengthOf(workflow), length.list.indexOf(value)),
        eteint: locked() ? whyNot() || BUSY_HERE : '',
        classe: 'studio-span-time studio-duration',
      });
    // (Elle porte la lumière d'une durée réglée par Moodix AI.)
    return aiTarget(time, 'duration');
  }
  /**
   * La durée, entre les deux cadres que ce modèle prend : Début, Fin. Ce qu'on avait mis pour un autre y reste, grisé.
   */
  function framesRow(workflow, off = []) {
    const continued = etat.mode === 'video' && etat.extending ? etat.extending : null,
      start = !continued && takesImages(workflow, 'start_image'),
      end = takesImages(workflow, 'end_image'),
      adjustable = etat.mode === 'video' && !workflow.follows && workflow.lengths?.seconds.length > 1;
    if (!start && !end && !continued && !adjustable) return null;
    // (0.6.240) A clip whose camera is changed: the clip alone (its camera is on the plateau); its length stays.
    if (continued && refilming()) {
      const pair = node('div', 'studio-plateau-row studio-frames studio-refilm');
      pair.setAttribute('role', 'group');
      pair.setAttribute('aria-label', 'Vidéo à refilmer');
      pair.append(prolongPiece(workflow, continued));
      return pair;
    }
    const frame = (role, supported, optional = false) => {
      const kept = off.find(piece => piece.role === role && piece.index === 0);
      if (kept) return offPiece(workflow, kept);
      const label = ROLES[role];
      return slot(workflow, role, 0, {
        label,
        add: ADD[role],
        tip: label + (optional ? ' (facultatif)' : '') + ' · glisser, coller ou cliquer',
        picto: PICTO[role],
        off: supported ? '' : `${label} : ${workflow.name} ne prend pas cette image.`,
        placeholder: !supported,
      });
    };
    const row = node('div', 'studio-plateau-row studio-frames'),
      middle = node('div', 'studio-span' + (adjustable || (start && end) ? ' is-both' : '')),
      line = node('span', 'studio-span-line');
    row.setAttribute('role', 'group');
    row.setAttribute(
      'aria-label',
      continued ? (end || adjustable ? 'Vidéo à prolonger et fin' : 'Vidéo à prolonger')
        : adjustable || (start && end) ? 'Début et fin' : start ? 'Image de début' : 'Image de fin',
    );
    line.setAttribute('aria-hidden', 'true');
    middle.append(line);
    if (continued) row.append(prolongPiece(workflow, continued));
    else if (start || off.some(piece => piece.role === 'start_image'))
      row.append(frame('start_image', start));
    row.append(middle);
    if (end || off.some(piece => piece.role === 'end_image'))
      row.append(frame('end_image', end, start));
    if (adjustable) {
      const time = durationHandle(workflow);
      middle.append(time, line.cloneNode?.(false) ?? node('span', 'studio-span-line'));
      etat.span = { time, workflow };
      paintSpan();
    }
    return row;
  }
  function lengthOf(workflow) {
    const lengths = workflow.lengths;
    if (!lengths?.seconds.length) return null;
    const draft = drafts[etat.mode],
      key = etat.extending ? 'extension' : 'length',
      nearest = wanted =>
        lengths.seconds.reduce((best, value) => (Math.abs(value - wanted) < Math.abs(best - wanted) ? value : best));
    if (!lengths.seconds.includes(draft[key])) draft[key] = nearest(draft[key] ?? lengths.standard ?? 5);
    return { key, list: lengths.seconds, value: draft[key], nearest };
  }
  /**
   * The length the model allows, step by step (its counts of frames at 24 a second: MiniMax H3 from 5.17 s, LTX 2.5 from
   * 0.71 s), and the fineness of an object; a fine line between them. (0.6.600) The resolution is under the screen
   * (resolutionMenu); the draft is settled here on one the model makes (sizing).
   */
  function shapeBlock(workflow) {
    const lines = [],
      length = lengthOf(workflow);
    // (0.6.861) The length of a video has its sliding pill on the pieces line (framesRow, `adjustable`):
    // the bar of Réglages stays only where that pill cannot be — a model that follows a clip, or one length only.
    if (length && (workflow.follows || length.list.length < 2)) {
      const list = length.list,
        low = list[0],
        high = list.at(-1);
      lines.push(
        barLine(etat.extending ? 'Durée ajoutée' : 'Durée', {
          key: 'duration',
          count: list.length,
          index: Math.max(0, list.indexOf(length.value)),
          share: place => (high > low ? (list[place] - low) / (high - low) : 1),
          text: place => seconds(list[place]),
          onInput: place => setDuration(length, place),
        }),
      );
    }
    if (workflow.limits && !etat.extending) sizing(workflow);
    // (0.6.555) Objet 3D: its fineness in three words (capture 1b), what each keeps in its bubble, no figure.
    const detail =
      workflow.verb === 'create_object' ? workflow.settings.find(setting => setting.key === 'detail') : null;
    if (detail?.choices) lines.push(detailLine(workflow, detail));
    if (!lines.length) return null;
    const block = node('div', 'studio-set-block studio-set-shape');
    lines.forEach((line, at) => {
      if (at) block.append(node('div', 'studio-set-rule'));
      block.append(line);
    });
    return block;
  }
  /** La durée d'un son, sous le prompt : son nom, une glissière, sa valeur ; null pour un modèle qui n'en a pas. */
  function soundLine(workflow) {
    const sound = etat.mode === 'audio' ? workflow.settings.find(setting => setting.key === 'seconds' && setting.type === 'number') : null;
    if (!sound || lengthOf(workflow)) return null;
    const store = (drafts[etat.mode].settings[workflow.id] ??= {}),
      low = Number(sound.min ?? 1),
      high = Number(sound.max ?? 30),
      step = Number(sound.step ?? 1),
      list = [];
    for (let value = low; value <= high + 1e-9; value += step) list.push(Math.round(value * 1000) / 1000);
    const block = node('div', 'studio-inputs studio-sound-length'),
      sortes = touchesDesSortes({ modeles: offered(), choisi: workflow.id, change: choose, tenu: locked() ? whyNot() || BUSY_HERE : '' });
    if (sortes) block.append(sortes);
    block.append(
      barLine('Durée', {
        key: 'setting-seconds',
        count: list.length,
        index: list.indexOf(plusProche(list, Number(store.seconds ?? sound.default ?? low))),
        share: place => (high > low ? (list[place] - low) / (high - low) : 1),
        text: place => seconds(list[place]),
        onInput: place => {
          store.seconds = list[place];
          readout();
          // (0.6.600, lot 5) A sound to create of the bobine: its length moved by hand goes to its track.
          if (etat.bound) {
            etat.bound.lengthTouched = true;
            syncSoon();
          }
        },
      }),
    );
    return block;
  }
  /** (0.6.555) « Finesse » of Objet 3D: Légère · Normale · Fine, as the chips of the resolution are drawn. */
  function detailLine(workflow, setting) {
    const store = (drafts[etat.mode].settings[workflow.id] ??= {}),
      value = store[setting.key] ?? setting.default,
      row = node('div', 'studio-bar-line studio-res-line studio-detail-line'),
      group = aiTarget(node('div', 'studio-crans'), 'setting-' + setting.key);
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', settingName(setting.key));
    for (const choice of setting.choices) {
      const chip = greyable(
        button('studio-cran', DETAILS[choice] ?? String(choice), () => {
          if (locked() || store[setting.key] === choice) return;
          store[setting.key] = choice;
          render();
        }),
      );
      chip.setAttribute('role', 'radio');
      chip.setAttribute('aria-checked', String(choice === value));
      chip.title = DETAIL_TIPS[choice] ?? DETAILS[choice] ?? '';
      chip.disabled = locked();
      group.append(chip);
    }
    const wrap = node('div', 'studio-crans-wrap');
    wrap.append(group);
    row.append(node('span', 'studio-bar-label', settingName(setting.key)), wrap);
    return row;
  }
  /** What depends on the length, kept in step while its bar moves: the line from start to end. */
  function lengthMoved() {
    paintSpan();
    // (0.6.600, lot 4) The length of a take of the bobine set here: moved by hand, it goes to the bobine (its length on
    // the track is never taken in to the lengths of the model otherwise).
    if (etat.bound) {
      etat.bound.lengthTouched = true;
      syncSoon();
    }
  }
  /** The length of a sound to make, as its setting has it. */
  function soundSeconds(workflow) {
    const sound =
      drafts.audio.settings[workflow.id]?.seconds ??
      workflow.settings.find(setting => setting.key === 'seconds')?.default;
    return Number(sound) > 0 ? Number(sound) : null;
  }
  return { framesRow, lengthOf, shapeBlock, soundLine, soundSeconds };
}
