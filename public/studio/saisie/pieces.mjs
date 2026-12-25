/**
 * La petite fenêtre d’une pièce donnée.
 */
import { castSentence } from '../../distribution-model.mjs';
import { openPopup } from '../../glass-menu.mjs';
import { settingName } from '../../setting-names.mjs';
import { WHO } from '../reglages.mjs';

export function pieces(studio) {
  const {
    etat, node, notice, render, drafts, locked, aiTarget, field, rareLines, button, openPicker, castOfInput, finishOn,
    exclusiveWith, fill, takesVideo,
  } = studio;
  /** La fenêtre d'une pièce, contre elle ; jamais sur « Créer » : au-dessus de lui, sinon à droite de la colonne. */
  function openPiece(pane, pick) {
    openPopup(pane, pick, { align: 'start' });
    const go = document.querySelector?.('#studio-view .studio-go-group')?.getBoundingClientRect?.(),
      at = pane.getBoundingClientRect?.();
    if (!go || !at || at.left >= go.right || at.right <= go.left || at.top >= go.bottom || at.bottom <= go.top) return;
    const top = Math.round(go.top - 8 - at.height),
      edge = pick.closest?.('.studio-block')?.getBoundingClientRect?.().right;
    if (top >= 48) pane.style.top = top + 'px';
    else if (edge > 0) pane.style.left = edge + 6 + 'px';
  }
  /** (0.6.204) A click on a piece given: its window opened, closed if it was the one open. One at a time. */
  function toggleWindow(role, index) {
    const same = etat.pieceOpen?.role === role && etat.pieceOpen.index === index;
    etat.pieceOpen = same ? null : { role, index };
    etat.pieceFocus = !same;
    if (etat.pieceOpen) etat.advanced = false;
    render();
  }
  /**
   * (0.6.204) What a piece given is, in a few signs, at the foot of its window: a take by its number and its
   * length (« PRISE 5 · 06.71 S », « PRISE 1 · IMAGE »; « VIDÉO » for a clip whose length is not known), a file
   * by its name (« #ref2 · visage.png »).
   */
  function saidOf(value) {
    const record = value.source?.output ? etat.runs.find(item => item.id === value.source.output) : null;
    return record ? studio.saidOfRecord(record) : value.name;
  }
  /**
   * (0.6.204) What is set with one piece alone, the lines of its window: who is who, for a character put in a
   * video (« Qui remplacer » with the video to follow, « Qui dessiner » with the character, WHO). In a block
   * of their own under the plateau before, whatever was given; Moodix AI aims at them as before (`data-ai`).
   */
  function windowLines(workflow, role) {
    const store = (drafts[etat.mode].settings[workflow.id] ??= {});
    const who = workflow.settings
      .filter(setting => WHO[setting.key]?.piece === role && setting.type === 'string')
      .map(setting => {
        const control = node('input');
        control.type = 'text';
        control.value = String(store[setting.key] ?? setting.default ?? '');
        control.placeholder = WHO[setting.key].hint;
        control.spellcheck = false;
        if (setting.maxLength) control.maxLength = setting.maxLength;
        control.disabled = locked();
        control.oninput = () => {
          store[setting.key] = control.value;
        };
        aiTarget(control, 'setting-' + setting.key);
        return field(settingName(setting.key), control, { tip: WHO[setting.key].help, side: 'right' });
      });
    // (0.6.205) Then what the engine reads with this piece alone, each on its bar or in its field (rareLines).
    return [...who, ...rareLines(workflow, { piece: role })];
  }
  /**
   * (0.6.204, capture 97) The small window of a piece given, one of our lists of glass hung under its case: its
   * whole name, what is set with it (windowLines), and at its foot what it is (saidOf), « Changer… » and
   * « Retirer ».
   */
  function pieceWindow(workflow, { role, index, label, media, value, takeBack, said = saidOf(value), about = '', change = true, foot: last = null }) {
    const pane = node('div', 'neuf panneau studio-piece-window'),
      foot = node('div', 'studio-window-foot');
    pane.setAttribute('role', 'dialog');
    pane.setAttribute('aria-label', label);
    pane.hidden = true;
    foot.append(node('span', 'studio-window-said', said));
    // (0.6.207) Not for the clip of a continuation (`change` false): no file is chosen for it.
    if (change) {
      const other = button('studio-window-button', 'Changer…', () => {
        studio.closeWindow();
        openPicker(role, index, media);
      });
      other.disabled = locked();
      foot.append(other);
    }
    // (0.6.207) `foot`: the one way out of a continuation, « Retirer ».
    if (last) foot.append(button('studio-window-button', last.text, last.run));
    else if (takeBack) foot.append(button('studio-window-button', 'Retirer', takeBack));
    pane.append(node('p', 'studio-window-title', label));
    // (0.6.207) `about`: what a continuation continues, in the words of its banner of before.
    if (about) pane.append(node('p', 'studio-window-about', about));
    // (0.6.690) Un sujet de la Distribution : d'où il vient, et sa ligne « Toujours » telle qu'elle est ajoutée au prompt,
    // comme la caméra dit la sienne dans sa fenêtre.
    const member = role === 'reference' ? castOfInput(value) : null;
    if (member)
      pane.append(
        node(
          'p',
          'studio-window-about',
          (member.kind === 'place' ? 'Lieu' : 'Personnage') +
            ' de la distribution' +
            (member.always ? ' · Ajouté au prompt : ' + castSentence([member]) : ' · aucune ligne « Toujours »'),
        ),
      );
    pane.append(...windowLines(workflow, role), foot);
    return pane;
  }
  /**
   * (0.6.299) A case the page shown does not draw: the clip a suite or a change of camera starts from (the take
   * chosen in the Sortie, its first piece). « Agrandir » and « Interpoler » draw none at all (NO_FILE). A file
   * dropped or pasted on the column filled it all the same: imported as a reference of the project, nothing on
   * screen, no word, and found later as « Image à modifier » or « Vidéo à suivre » of the page behind.
   */
  const hiddenCase = role => role === 'source' && etat.mode === 'video' && Boolean(etat.extending);
  const NO_FILE = 'Cette page part d’une prise des Prises : elle ne prend pas de fichier.',
    NO_VIDEO = 'Cette page part de la prise choisie dans les Prises : elle ne prend pas d’autre vidéo.';
  /**
   * An image pasted or dropped on the column of the prompt goes to the first free slot the model
   * takes, in the order of its slots, never to one that would not combine with those given.
   */
  function placeImage(workflow, file) {
    if (locked()) return;
    if (finishOn()) return notice(NO_FILE);
    const draft = drafts[etat.mode];
    let taken = false;
    for (const [role, spec] of Object.entries(workflow.roles ?? {})) {
      if (!spec.count || !spec.media.includes('image')) continue;
      taken = true;
      if (exclusiveWith(workflow, role).length) continue;
      for (let index = 0; index < spec.count; index++)
        if (!draft.inputs[role]?.[index]) return void fill(role, index, file);
    }
    notice(taken ? 'Toutes les cases d’images sont prises.' : 'Ce modèle ne prend pas d’image en entrée.');
  }
  /** A video dropped on the column of the prompt goes to the slot of the model that takes one. */
  function placeVideo(workflow, file) {
    if (locked()) return;
    if (finishOn()) return notice(NO_FILE);
    for (const [role, spec] of Object.entries(workflow.roles ?? {}))
      if (takesVideo(workflow, role)) {
        if (hiddenCase(role)) return notice(NO_VIDEO);
        for (let index = 0; index < spec.count; index++)
          if (!drafts[etat.mode].inputs[role]?.[index]) return void fill(role, index, file, 'video');
        return notice('La case de la vidéo est prise : retirez-la d’abord.');
      }
    notice('Ce modèle ne prend pas de vidéo en entrée.');
  }
  return { openPiece, toggleWindow, pieceWindow, placeImage, placeVideo };
}
