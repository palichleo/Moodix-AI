/**
 * Les cases des images, des vidéos et des sons donnés : les remplir, les glisser de l’une à l’autre.
 */
import { icone } from '../../composants/noeud.mjs';
import { OBJECT_REFUSED } from '../../objects.mjs';
import { PIECE_WORDS as WORDS } from '../../pieces.mjs';
import { dragGhost } from '../glisser.mjs';
import { IMAGE_TYPES, ROLES, SOUND_TYPES, VIDEO_TYPES } from '../mots.mjs';
import { mediaOf } from '../valeurs.mjs';

export function cases(studio) {
  const {
    etat, $, api, node, icon, notice, assets, ensureConversation, drafts, tenu, project, answering, partie,
    followFormat, render, outputSource, button, locked,
  } = studio;
  /** The images a video starts and ends on, as they go: a take of the bobine starts from the project, never from a file. */
  const sentImage = role => {
    const item = drafts.video.inputs[role]?.[0];
    return item?.source && !(etat.bound && !item.source.output) ? item : null;
  };
  const picker = node('input');
  picker.type = 'file';
  picker.accept = 'image/png,image/jpeg,image/webp';
  picker.hidden = true;
  $('studio-view')?.append(picker);
  function exclusiveWith(workflow, role) {
    // The other inputs this one cannot be combined with, when one of them is filled.
    const groups = workflow.exclusive ?? [],
      own = groups.find(group => group.includes(role));
    if (!own) return [];
    // Only the inputs this request sends: a start image chosen for a new clip is not part of
    // its continuation.
    return groups
      .filter(group => group !== own)
      .flat()
      .filter(other => workflow.roles[other]?.count && drafts[etat.mode].inputs[other]?.some(Boolean));
  }
  async function fill(role, index, file, media = 'image') {
    if (!file) return;
    if (media === 'audio') return fillSound(role, index, file);
    if (media === 'video' && !VIDEO_TYPES.includes(file.type))
      return notice('Cette case attend une vidéo MP4 ou WebM.');
    if (media === 'image' && VIDEO_TYPES.includes(file.type))
      return notice('Cette case attend une image, pas une vidéo.');
    const avant = tenu();
    // Kept as a reference of the project (« #ref3 »), shared with its chats.
    const imported = await assets.importFiles([file], { project: project() });
    if (!imported.length)
      return notice(
        (media === 'video' ? 'Vidéo non importée' : 'Image non importée') +
          ' : la bibliothèque est occupée ou le fichier est illisible.',
      );
    // Its copy took a moment (a clip): another conversation or another mode is shown by now, or
    // Moodix AI proposes there. The slot of that name on the page is no longer the one it was given
    // to (a clip dropped on « Vidéo à suivre » became the image to modify of Image): not placed.
    if (avant !== tenu() || answering())
      return notice(
        (media === 'video' ? 'Vidéo gardée' : 'Image gardée') +
          ' dans les références du projet, mais pas placée : ' +
          (avant === tenu() ? 'Moodix AI propose une création ici.' : partie(avant) + ' Déposez-la de nouveau dans sa case.'),
      );
    const [resource] = imported;
    (drafts[etat.mode].inputs[role] ??= [])[index] = {
      source: { resource: resource.id },
      preview: resource.previewUrl || resource.originalUrl,
      name: `${resource.label} · ${resource.name}`,
      width: resource.width,
      height: resource.height,
    };
    // (0.6.188) What was said of the creation before it is no longer true (« Ajoutez l’image de début. »): gone,
    // as when a take is put there (putCreation). It stayed under « Générer », lit again.
    etat.failure = '';
    followFormat(role);
    render();
  }
  /**
   * (0.6.722) A WAV of the computer in the case « Réplique »: kept as a take of sound of the conversation (its
   * project's Archives, « Son importé »), then put in its case as a take of the Sortie is.
   */
  async function fillSound(role, index, file) {
    if (!SOUND_TYPES.includes(file.type) && !/\.wav$/i.test(file.name ?? ''))
      return notice('Cette case attend un son WAV.');
    const avant = tenu();
    let record;
    try {
      const conversationId = await ensureConversation(),
        query = new URLSearchParams({ conversationId, project: project(), name: file.name ?? '' });
      ({ record } = await (await api('voice/import?' + query, file, { raw: true })).json());
    } catch (error) {
      return notice('Son non importé : ' + error.message);
    }
    if (avant !== tenu() || answering())
      return notice('Son gardé dans les Archives, mais pas placé : déposez-le de nouveau dans sa case.');
    (drafts[etat.mode].inputs[role] ??= [])[index] = {
      source: outputSource(record),
      preview: '',
      name: 'Son importé · ' + (file.name ?? ''),
    };
    etat.failure = '';
    render();
  }
  /**
   * While something is carried, the slots that take it light up (studio-maquette.md, « Glisser ») :
   * `media`, what is carried, or null once it is dropped.
   */
  function carrying(media) {
    const desk = globalThis.document?.querySelector?.('#studio-view .studio-desk');
    if (media) desk?.setAttribute?.('data-carrying', media);
    else desk?.removeAttribute?.('data-carrying');
  }
  /** The file of the computer for a slot: what a click on it opens, empty or filled. */
  function openPicker(role, index, media) {
    picker.accept = (media === 'audio' ? SOUND_TYPES : media === 'video' ? VIDEO_TYPES : IMAGE_TYPES).join(',');
    picker.onchange = () => {
      const [file] = picker.files;
      picker.value = '';
      void fill(role, index, file, media);
    };
    picker.click();
  }
  /**
   * The role of the verb an input of the workflow takes, from the name of its slot in the family
   * (« msr_image », « reference_image » → « reference »): said by the workflow (`inputs`), else read
   * from the name. The server names the roles an image of a proposal may take by those slots.
   */
  function roleOfSlot(workflow, name) {
    const named = workflow?.inputs?.[name] ?? (name in (workflow?.roles ?? {}) ? name : String(name).replace(/_image$/, ''));
    return named === 'msr' ? 'reference' : named;
  }
  /**
   * Moves an image to another slot; the two swap when that slot is taken. Refused, with the
   * reason, when the inputs would no longer combine (MiniMax: references, or start and end).
   */
  function move(workflow, from, to) {
    const draft = drafts[etat.mode],
      image = draft.inputs[from.role]?.[from.index];
    if (!image || (from.role === to.role && from.index === to.index)) return;
    const other = draft.inputs[to.role]?.[to.index] ?? null;
    (draft.inputs[to.role] ??= [])[to.index] = image;
    draft.inputs[from.role][from.index] = other;
    const clash = [...exclusiveWith(workflow, to.role), ...(other ? exclusiveWith(workflow, from.role) : [])];
    if (clash.length) {
      draft.inputs[to.role][to.index] = other;
      draft.inputs[from.role][from.index] = image;
      etat.failure = `${ROLES[to.role]} ne se combine pas avec : ${[...new Set(clash)].map(role => ROLES[role]).join(', ')}.`;
    } else {
      etat.failure = '';
      followFormat(to.role);
    }
    render();
  }
  /**
   * One piece of the plateau (moodix-design.md 13; 0.6.201, capture 93): its case, dashed while empty, with
   * its picto (« @ » for a subject); given, its picture, the picto kept small in a badge (« @1 »); and under
   * it its word (`word`: « Début », « Sujet »), the whole name in its tooltip and for screen readers. A click
   * picks a file; a file dropped on it, or the image of another case (that changes its role); × takes it back.
   */
  function slot(workflow, role, index, {
    label, add, tip, word = WORDS[role] ?? label, picto = null, badge = '', onRemove = null,
    media = 'image', off = '', placeholder = false,
  }) {
    const draft = drafts[etat.mode],
      value = placeholder ? null : draft.inputs[role]?.[index],
      // (0.6.202) `off`: a piece given that the model in hand does not take, and why (offPieces). Greyed, kept:
      // it is no case of this model, so nothing is dropped on it.
      clash = exclusiveWith(workflow, role),
      refused = clash.length ? `Ne se combine pas avec : ${clash.map(other => ROLES[other]).join(', ')}` : '',
      // The inputs of a proposal are those Moodix AI chose: they change role, not image.
      tile = node(
        'div',
        'studio-slot' + (value ? ' is-filled' : '') + (refused ? ' is-blocked' : '') + (off ? ' is-off' : ''),
      );
    tile.dataset.slot = role + '-' + index;
    // (0.6.539) The case of an image Moodix AI put there wears its light (lightUp).
    if (value) etat.aimed.push([tile, `slot:${role}-${index}`]);
    const pick = button('studio-slot-pick', '', () => {
      // (0.6.202) Kept for a model that takes it: a click says so, as its tooltip does.
      if (off) return notice(off);
      // An input that does not combine with those given says why. It still takes the image of
      // one of them, dragged here: that is how a role is changed.
      if (refused) return notice(refused);
      // (0.6.204, capture 97) A piece given opens its small window, hung under it: what is set with it, and at
      // its foot « Changer… » (the files of the computer, which this click opened before) and « Retirer ».
      if (value) return studio.toggleWindow(role, index);
      // Empty: a file of the computer (16/11: « Créations du projet » is gone from here; a take of the
      // project is dragged to it from the Sortie).
      const side = { start_image: 'start', end_image: 'end' }[role];
      if (side && etat.bound && !etat.bound.sound && studio.montage.photoSlot(etat.bound.id, side)) {
        const { id } = etat.bound;
        return studio.glassMenu(pick, pick, label, [
          { label: 'Créer cette image', title: 'Dans Image, au format de la bobine : elle prendra cette place', run: () => studio.bindSlot({ id, side }) },
          { label: 'Choisir un fichier…', title: '', run: () => openPicker(role, index, media) },
        ]);
      }
      openPicker(role, index, media);
    });
    // (0.6.204) Whether its window is the one open (pieceOpen).
    const opened = Boolean(value && !off && !refused && etat.pieceOpen?.role === role && etat.pieceOpen.index === index);
    if (value && !off && !refused) {
      pick.setAttribute('aria-haspopup', 'dialog');
      pick.setAttribute('aria-expanded', String(opened));
    }
    // What it takes, for the hand that carries something here: it lights up. (0.6.202) A piece the model
    // does not take lights up for nothing carried.
    if (!off) tile.dataset.media = media;
    // (0.6.190) « Sujet 1 · glissez-le » (le sujet); the image or the video of the other cases, « glissez-la ».
    pick.title = off || refused || (value ? label + (role === 'reference' ? ' · glissez-le' : ' · glissez-la') + ' vers un autre emplacement pour changer son rôle' : tip);
    pick.setAttribute('aria-label', off ? off : value ? label + ' · ' + value.name : refused ? label + ' · ' + refused : add);
    pick.disabled = locked() || Boolean(off && !value);
    if (refused || off) pick.setAttribute('aria-disabled', 'true');
    if (off && !value) tile.title = off;
    if (value) {
      const preview = node('img');
      preview.src = value.preview || '';
      preview.alt = value.name;
      // The tile is what is dragged, not the picture as a file of the browser.
      preview.draggable = false;
      // (0.6.722) A sound has no picture: its picto.
      if (value.preview && media !== 'audio') pick.append(preview);
      else pick.append(icon(media === 'audio' ? 'wave' : 'image'));
      // What the image is, small, at the bottom left of it.
      const mark = node('span', 'studio-slot-badge' + (badge ? ' is-text' : ''), badge);
      mark.setAttribute('aria-hidden', 'true');
      if (!badge && picto) mark.append(icon(picto));
      pick.append(mark);
      pick.draggable = !locked();
      pick.ondragstart = event => {
        etat.dragged = { role, index, media, preview: value.preview };
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', label);
        dragGhost(pick, event.dataTransfer, media);
        tile.classList.add('is-dragged');
        carrying(media);
      };
      pick.ondragend = () => {
        etat.dragged = null;
        tile.classList.remove('is-dragged');
        carrying(null);
      };
    } else pick.append(icone('plus', 'petite'));
    // The whole tile takes a drop: a file from the computer, or the image of another slot.
    tile.ondragover = event => {
      event.preventDefault();
      if (etat.dragged) event.dataTransfer.dropEffect = 'move';
      else if (etat.carried) event.dataTransfer.dropEffect = 'copy';
      tile.classList.add('is-target');
      // It shows what would come in it (studio-maquette.md, « Glisser »).
      const coming = etat.dragged?.preview || (etat.carried && (etat.carried.outputs?.[0]?.thumbUrl || etat.carried.outputs?.[0]?.originalUrl));
      if (coming) tile.style.setProperty?.('--carried', `url("${coming}")`);
    };
    tile.ondragleave = () => {
      tile.classList.remove('is-target');
      tile.style.removeProperty?.('--carried');
    };
    tile.ondrop = event => {
      event.preventDefault();
      event.stopPropagation();
      tile.classList.remove('is-target');
      carrying(null);
      if (locked()) return;
      if (etat.dragged) {
        const from = etat.dragged;
        etat.dragged = null;
        // A video stays a video: it does not take the place of an image, nor an image its own.
        if (from.media !== media) return notice('Une vidéo et une image n’échangent pas leurs cases.');
        return move(workflow, from, { role, index });
      }
      if (refused) return notice(refused);
      // A creation of the Sortie: a video in a slot of a video, an image in one of an image.
      if (etat.carried) {
        const record = etat.carried;
        etat.carried = null;
        // (0.6.528) An object in 3D is never an image of a take: said in its words.
        if (record?.mediaType === 'object') return notice(OBJECT_REFUSED.picture);
        if (mediaOf(record) !== media)
          return notice(
            media === 'video'
              ? 'Cette case attend une vidéo.'
              : media === 'audio'
                ? 'Cette case attend un son.'
                : 'Cette case attend une image.',
          );
        return studio.putCreation(record, role, index);
      }
      void fill(role, index, event.dataTransfer.files[0], media);
    };
    // (0.6.202) Nothing is dropped on a piece the model does not take: a file carried over it goes where one
    // dropped beside the cases goes (the column: its first free case).
    if (off) tile.ondragover = tile.ondragleave = tile.ondrop = null;
    tile.append(pick);
    // Taken back by its ×, and (0.6.204) by « Retirer » in its window: its window goes with it.
    const takeBack = () => {
      if (opened) etat.pieceOpen = null;
      if (onRemove) return onRemove();
      draft.inputs[role][index] = null;
      render();
    };
    if (value) {
      const remove = button('studio-slot-remove', '', takeBack, 'close');
      remove.setAttribute('aria-label', 'Retirer ' + label);
      remove.title = 'Retirer';
      tile.append(remove);
    }
    // (0.6.201) Its word under it, for the eye: its button says its whole name aloud. (0.6.893) It stays as it is while
    // something is carried: the case lights up, its word does not change.
    const piece = node('div', 'studio-piece' + (value ? '' : ' is-empty') + (off ? ' is-off' : '') + (opened ? ' is-open' : '')),
      said = node('span', 'studio-piece-word', word);
    said.setAttribute('aria-hidden', 'true');
    piece.classList.add(role === 'reference' && !workflow.follows ? 'mot-entree' : media === 'audio' ? 'mot-entree' : 'cadre-entree');
    piece.append(tile, said);
    if (opened) {
      const pane = studio.pieceWindow(workflow, { role, index, label, media, value, takeBack }),
        focus = etat.pieceFocus;
      etat.pieceFocus = false;
      piece.append(pane);
      // Shown once it is on the page, above it (as « ··· »); opened by a click, the focus goes into it: its
      // first field, else its first button.
      globalThis.queueMicrotask?.(() => {
        if (!pane.isConnected || !etat.pieceOpen) return;
        studio.openPiece(pane, pick);
        if (focus) (pane.querySelector?.('input, select, textarea') ?? pane.querySelector?.('button:enabled'))?.focus?.();
      });
    }
    return piece;
  }
  return { sentImage, exclusiveWith, fill, carrying, openPicker, roleOfSlot, slot };
}
