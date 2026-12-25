/**
 * Au-dessus du prompt : le modèle, la liste où il se choisit, et l’icône de ses réglages.
 */
import { icone } from '../../composants/noeud.mjs';
import { FORMATS, sizeLabel } from '../../formats.mjs';
import { setupLayoutEditor } from '../../layout-editor.mjs';
import { engineOnly } from '../../missing-file.mjs';
import { PIECES } from '../../pieces.mjs';
import * as cloudStudio from '../../studio-cloud.mjs';
import { boutonDuModele, ceQuIlPrend, sorteEtNom } from '../modele.mjs';
import { BUSY_HERE } from '../mots.mjs';
import { missingSize } from '../telecharger.mjs';

export function ligneDuModele(studio) {
  const {
    etat, node, icon, notice, drafts, current, render, whyNot, answering, select, locked, button, saveButtonFor, choose,
    aiTarget,
  } = studio;
  // (0.6.477) The boxes of MOSS Image (public/layout-editor.mjs): their piece, their windows, the frame they are drawn
  // in; one thing open at a time with the other windows of the Studio. Frozen while a take is made, and under a
  // proposal of Moodix AI, whose boxes are its own.
  const boxes = setupLayoutEditor({
    node,
    icon,
    notice,
    draft: () => drafts[etat.mode],
    workflow: () => current(),
    render: () => render(),
    goable: () => studio.goable(),
    busy: () => (etat.working ? whyNot() || BUSY_HERE : ''),
    proposed: () => answering(),
    closeOthers: () => {
      if (etat.pieceOpen) studio.closeWindow();
      if (etat.advanced) studio.closeMore();
    },
    othersOpen: () => Boolean(etat.pieceOpen || etat.advanced),
  });
  /** (0.6.600) The format and resolution of the bobine, in the bar under the screen while one of its takes is set. */
  function reelShapeMenus() {
    const shape = studio.montage.reelShape();
    if (!shape) return [];
    const format = select(
        FORMATS.map(item => [item.id, item.id]),
        shape.format,
        id => studio.montage.setReelFormat(id),
      ),
      size = node('select', 'studio-bar-size');
    format.className = 'studio-bar-format';
    format.setAttribute('aria-label', 'Format de la bobine');
    for (const option of format.options ?? [])
      option.title = FORMATS.find(item => item.id === option.value)?.label ?? '';
    size.setAttribute('aria-label', 'Résolution de la bobine');
    // (0.6.865) Every size the bobine may have, as its own list says them (montage.mjs sizeLines): its pixels, the usual
    // name in the note, greyed with why when the model of a take to create does not make it (the model chosen here for
    // this take among them). The size it has is the one shown (it was the first, 480p, once its name was lost).
    for (const line of shape.resolutions) {
      const option = new Option(line.label, line.value);
      option.dataset.note = line.tag;
      if (line.off && line.value !== shape.resolution) Object.assign(option, { disabled: true, title: line.off });
      size.add(option);
    }
    size.value = shape.resolution;
    size.onchange = () => {
      studio.montage.setReelResolution(size.value);
      render();
    };
    format.disabled = size.disabled = Boolean(shape.held) || locked();
    if (shape.held) format.title = size.title = shape.held;
    else {
      const refused = shape.resolutions.find(line => line.value === shape.resolution)?.off;
      size.title = refused ? `${sizeLabel(shape)} : ${refused}` : `Résolution de la bobine · ${sizeLabel(shape)}`;
    }
    return [format, size];
  }
  /**
   * (0.6.600, Studio et Bobine réunis, PlanVideo) The line over the prompt: at its left the way back to the bobine when
   * one of its takes is set here (reelLink), then the icon of the Réglages, « Revenir » after a look; at its right the
   * model, discreet (its name and its chevron, no frame). The icon opens a small window over the panel, nothing grows:
   * every setting of the model in hand (`windowed`), as the column of the Réglages had them.
   */
  function modelLine(workflow, list, windowed) {
    const line = node('div', 'studio-create-line'),
      left = node('div', 'studio-create-left'),
      link = studio.reelLink() ?? studio.slotLink();
    if (link) left.append(link);
    if (windowed.length) {
      const named = 'Réglages de ' + workflow.name,
        pick = button(
          'studio-settings-pick studio-more-pill' + (etat.advanced ? ' is-open' : ''),
          '',
          () => {
            etat.advanced = !etat.advanced;
            // (0.6.206) One thing open at a time: the list « Ajouter » and the window of a piece close for it.
            if (etat.advanced) {
              etat.pieceOpen = null;
            }
            etat.moreFocus = etat.advanced;
            render();
          },
        );
      pick.append(icone('regl'));
      pick.setAttribute('aria-label', named);
      pick.title = named;
      pick.setAttribute('aria-haspopup', 'dialog');
      pick.setAttribute('aria-expanded', String(etat.advanced));
      const pane = node('div', 'neuf panneau studio-more-window studio-settings-window'),
        block = node('div', 'studio-rare');
      pane.setAttribute('role', 'dialog');
      pane.setAttribute('aria-label', named);
      // (Hidden until it is shown above the page, showMore: in the line, it pushed the prompt down while measured.)
      pane.hidden = true;
      block.hidden = !etat.advanced;
      block.append(...windowed);
      pane.append(block);
      // « Garder ces réglages », au pied. Pas pour une suite : ce qu'elle garderait ne reviendrait jamais.
      if (!etat.extending) pane.append(saveButtonFor(workflow));
      left.append(pick, pane);
      if (etat.advanced) globalThis.queueMicrotask?.(() => pane.isConnected && etat.advanced && studio.showMore(pane, pick));
    }
    // A creation is on the screen to be looked at (inspect): back to the Studio as it was before. Not while Moodix AI
    // proposes or has a character checked: the settings of before would come under what it proposes (lookBack).
    if (etat.looked && !etat.proposal && !etat.checking && !etat.ai) {
      const back = button('studio-look-back', '', studio.lookBack, 'undo');
      back.title = 'Revenir : remettre vos réglages d’avant';
      back.setAttribute('aria-label', 'Revenir à mes réglages : retirer ce média de l’écran');
      back.disabled = locked();
      left.append(back);
    }
    line.append(...modelPick(workflow, list), left);
    return line;
  }
  /**
   * Le modèle en main, au début de la ligne : son nom ouvre la liste des autres, avec ce que chacun prend (modele.mjs).
   * La liste du navigateur reste, sans se voir : elle tient la valeur et ce qui est indisponible. Un seul : son nom.
   */
  function modelPick(workflow, list) {
    // A clip made here is continued with the model that made it, never chosen; one of the disk has none of its own: its
    // model is chosen like that of a new video.
    if (list.length > 1 && (!etat.extending || !etat.extending.workflowId)) {
      const model = select(
        list.map(item => [
          item.id,
          item.name +
            // (0.6.479) Its files all here on a new installation, the engine alone to fetch: it is on this computer.
            (item.missing
              ? engineOnly(item.missing)
                ? ' · il manque le moteur'
                : ' · pas sur cet ordinateur'
              : item.unavailable
                ? ' · indisponible'
                : ''),
        ]),
        workflow.id,
        choose,
      );
      // Greyed, with its reason in its bubble: never left out unexplained.
      list.forEach((item, index) => {
        // (0.6.480) Not on this computer: chosen all the same, to be downloaded (« Télécharger » in the place of
        // « Créer »), its size in its bubble; its name alone on the face of the list (glass-menu.mjs), in amber.
        if (item.missing) {
          const option = model.children[index];
          option.title = missingSize(item) + ' à télécharger';
          option.dataset.face = item.name;
        } else if (item.unavailable) Object.assign(model.children[index], { disabled: true, title: item.unavailable });
        // (0.6.714) « CLOUD » and its price after its name.
        cloudStudio.cloudOption(model.children[index], item);
      });
      model.className = 'studio-model-pick' + (workflow.missing ? ' is-absent' : '');
      model.title = workflow.description || workflow.name;
      model.disabled = locked();
      model.setAttribute('aria-label', 'Modèle : ' + workflow.name);
      model.hidden = true;
      const face = boutonDuModele({
        liste: list.map((item, index) => ({
          id: item.id,
          nom: sorteEtNom(item.name).nom,
          dit: ceQuIlPrend(item) || sorteEtNom(item.name).sorte,
          note: item.cloud ? model.children[index].dataset.note : item.missing && !engineOnly(item.missing) ? missingSize(item) : '',
          eteint: item.missing ? '' : (item.unavailable ?? ''),
          bulle: item.missing ? model.children[index].title : '',
        })),
        choisi: workflow.id,
        change: id => {
          model.value = id;
          model.onchange();
        },
        absent: Boolean(workflow.missing),
        tenu: locked() ? whyNot() || BUSY_HERE : '',
        bulle: workflow.description || '',
      });
      aiTarget(face, 'model');
      return [model, face];
    }
    const name = node('span', 'studio-model-name', workflow.name);
    name.title = workflow.description || workflow.name;
    // (0.6.480) Not on this computer: in amber, as in the list.
    if (workflow.missing) name.className += ' is-absent';
    else if (workflow.unavailable) name.classList.add('is-unavailable');
    return [name];
  }
  /**
   * (0.6.600, his choice 10 of 04/12) The boxes of MOSS Image: a line of the window of the Réglages, no longer a choice
   * of « Ajouter »: its button puts their piece on the plateau and opens their window (layout-editor.mjs).
   */
  function boxesLine(workflow) {
    if (!workflow.layout) return null;
    const { name, given } = PIECES.boxes,
      choice = boxes.choice(name, given),
      row = node('div', 'studio-set-line studio-boxes-set'),
      put = button('studio-cran', choice.off ? given : 'Ajouter', () => {
        if (choice.off || locked()) return;
        studio.closeMore();
        choice.run();
      });
    put.disabled = locked() || Boolean(choice.off);
    if (choice.off) put.title = choice.off;
    row.append(node('span', 'studio-bar-label', name), put);
    // What « Ajouter » said beside it: the boxes kept while their piece is taken back (« 1 boîte gardée »).
    if (choice.note) row.append(node('span', 'glass-menu-note', choice.note));
    return row;
  }
  return { boxes, reelShapeMenus, modelLine, boxesLine };
}
