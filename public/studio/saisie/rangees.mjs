/**
 * Les rangées de pièces sous le prompt : les références, les sources, tout ce que le modèle prend.
 */
import { PIECE_WORDS as WORDS } from '../../pieces.mjs';
import * as cloudStudio from '../../studio-cloud.mjs';
import { ADD, BOBINE_REPLY, OBJECT_PAGE, PICTO, ROLES } from '../mots.mjs';

export function rangees(studio) {
  const {
    etat, node, icon, takesImages, drafts, castOfInput, slot, render, takesSound, takesVideo, locked, offPieces, boxes,
    offPiece, offered, choose, offLine, composeLine, castNote, cameraBlock, aiTarget,
  } = studio;
  let flashTimer = null;
  /**
   * The Sujets (« Références » until 0.6.190), after the other pieces: no time; each image with its number
   * (« @1 »), one empty case at a time. (0.6.201) No « n/3 » any more: the empty case shows there is room
   * left, and says which one it is of how many in its tooltip (« Sujet 2 sur 3 »).
   */
  function referencesRow(workflow) {
    // The character of a video that follows another sits beside that video (sourcesRow).
    if (!takesImages(workflow, 'reference') || workflow.follows) return null;
    const draft = drafts[etat.mode],
      most = workflow.roles.reference.count,
      // Without holes: the numbers follow each other. What is sent leaves the holes out anyway.
      given = (draft.inputs.reference ?? []).filter(Boolean);
    draft.inputs.reference = given;
    // Those past the model's most stay kept, for a model that takes them.
    const shown = given.slice(0, most),
      row = node('div', 'studio-pieces studio-references'),
      name = place => (most > 1 ? ROLES.reference + ' ' + (place + 1) : ROLES.reference);
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', most > 1 ? 'Sujets' : 'Sujet');
    shown.forEach((item, place) => {
      // (0.6.690) Une image de la Distribution : le nom de son personnage ou de son lieu, et son signe en coin.
      const member = castOfInput(item),
        piece = slot(workflow, 'reference', place, {
          label: member ? member.name : name(place),
          ...(member ? { word: member.name, picto: member.kind === 'place' ? 'place' : 'person' } : { badge: '@' + (place + 1) }),
          onRemove: () => {
            draft.inputs.reference.splice(place, 1);
            render();
          },
        });
      if (member) piece.classList?.add?.('is-cast');
      row.append(piece);
    });
    if (shown.length < most)
      row.append(
        slot(workflow, 'reference', shown.length, {
          label: name(shown.length),
          add: most > 1 ? 'Ajouter le sujet ' + (shown.length + 1) : 'Ajouter le sujet',
          tip:
            (most > 1 ? `Sujet ${shown.length + 1} sur ${most}` : 'Sujet') +
            ' : personnage, objet ou décor · glisser, coller ou cliquer',
        }),
      );
    return row;
  }
  /** The image to modify (and any other input image): a case each, with its picto. */
  function sourcesRow(workflow) {
    const row = node('div', 'studio-pieces studio-sources'),
      labels = [];
    for (const [role, spec] of Object.entries(workflow.roles ?? {})) {
      if (['start_image', 'end_image', 'reference'].includes(role)) continue;
      // A continuation: its clip is the one named above the prompt (« Suite de la prise 4 »), never asked
      // again in an empty case that « Générer » would not read.
      if (role === 'source' && etat.mode === 'video' && etat.extending) continue;
      // (0.6.722) The reply of LTX 2.5: a take of sound of the Sortie, or a WAV of the computer (fillSound).
      if (takesSound(workflow, role)) {
        const said = ROLES[role] ?? 'Son';
        labels.push(said);
        row.append(
          slot(workflow, role, 0, {
            label: said,
            word: said,
            add: 'Ajouter la réplique',
            tip: `${said} : un son que la vidéo dit, et dont elle prend la durée · glisser ou cliquer`,
            picto: PICTO[role] ?? 'wave',
            media: 'audio',
            // (0.6.742, relecture) Une prise de la bobine ne garde pas de réplique (montage.mjs ne l'envoie pas) :
            // grisée avec sa raison. Un son déposé là était accepté, puis perdu sans un mot.
            ...(etat.bound ? { off: BOBINE_REPLY } : {}),
          }),
        );
        continue;
      }
      // The video a character is replaced in: a slot like an image's, which takes a video.
      const video = takesVideo(workflow, role);
      if (!video && !takesImages(workflow, role)) continue;
      // (0.6.555) Objet 3D: its image, « Image », the picto of an image (capture 1a). (0.6.575) Then up to three
      // other views of the same object, a case each.
      const object = workflow.verb === 'create_object';
      for (let index = 0; index < spec.count; index++) {
        const given = drafts[etat.mode].inputs[role] ?? [];
        const label =
          (video ? 'Vidéo à suivre' : object ? OBJECT_PAGE.word : (ROLES[role] ?? 'Image')) +
          (spec.count > 1 ? ' ' + (index + 1) : '');
        labels.push(label);
        if (object) {
          const view = index ? 'Autre vue' : OBJECT_PAGE.word,
            tip = index
              ? 'Une autre vue du même objet : de côté, de dos · glisser, coller ou cliquer'
              : 'L’image de l’objet · glisser, coller ou cliquer',
            picto = given[index] ? 'cube' : 'image';
          const add = index ? 'Ajouter une autre vue de l’objet' : 'Ajouter l’image de l’objet';
          labels[labels.length - 1] = view;
          row.append(slot(workflow, role, index, { label: view, word: view, add, tip, picto }));
          continue;
        }
        row.append(
          slot(workflow, role, index, {
            label,
            word: (video ? WORDS.follow : (WORDS[role] ?? 'Image')) + (spec.count > 1 ? ' ' + (index + 1) : ''),
            add: video ? 'Ajouter la vidéo à suivre' : spec.count === 1 && ADD[role] ? ADD[role] : 'Ajouter : ' + label,
            tip: label + (video ? ' · glisser ou cliquer' : ' · glisser, coller ou cliquer'),
            picto: video ? 'video' : (PICTO[role] ?? 'image'),
            media: video ? 'video' : 'image',
          }),
        );
      }
    }
    // A character put in a video: the video, then who is drawn in it, side by side.
    if (workflow.follows && takesImages(workflow, 'reference')) {
      const draft = drafts[etat.mode];
      draft.inputs.reference = (draft.inputs.reference ?? []).filter(Boolean);
      labels.push('personnage');
      row.append(
        slot(workflow, 'reference', 0, {
          label: 'Personnage',
          word: WORDS.character,
          add: 'Ajouter l’image du personnage',
          tip: 'Personnage à mettre dans la vidéo · glisser, coller ou cliquer',
          badge: '@',
          onRemove: () => {
            draft.inputs.reference.splice(0, 1);
            render();
          },
        }),
      );
    }
    if (!labels.length) return null;
    // An empty case says how it is given on hover only (« … · glisser, coller ou cliquer »), as
    // Début, Fin and Sujets (16/11).
    row.setAttribute('role', 'group');
    row.setAttribute(
      'aria-label',
      workflow.follows ? labels.join(' et ') : labels.length > 1 ? 'Images' : labels[0],
    );
    return row;
  }
  /**
   * The plateau, below the prompt (0.6.201, captures 93 and 108): what the model takes in one block without a
   * title, in the style of the prompt's box, a word under each piece. The start and the end on their line of
   * time, then the other pieces on a row (the image to modify, the video to follow and its character, the
   * subjects). Four blocks with their titles before (« Début et fin », « Sujets »…); « Qui est qui » stays
   * under it.
   */
  function inputs(workflow) {
    etat.span = null;
    // (0.6.204) The window of a piece does not outlive it: closed once its piece is taken back or moved, while a
    // take is made (its case cannot be pressed then), under another model that does not take it.
    // (0.6.211) The camera is a piece of a model that takes it, for a new video made by hand: not under a
    // proposal of Moodix AI (its pieces are its own) nor in a continuation (its clip is all it starts from).
    // (0.6.257) The piece is that of a model that reads the camera itself; for the others, the block (cameraBlock).
    // (0.6.521) Never a piece any more: the block, for every model that takes it.
    const taken =
      etat.pieceOpen &&
      etat.pieceOpen.role !== 'camera' &&
      etat.pieceOpen.index < (workflow.roles?.[etat.pieceOpen.role]?.count ?? 0);
    if (etat.pieceOpen && (locked() || !studio.givenPiece(etat.pieceOpen.role, etat.pieceOpen.index) || !taken)) etat.pieceOpen = null;
    const off = offPieces(workflow),
      frames = studio.framesRow(workflow, off),
      // (0.6.202) What the model does not take: the start and the end at their end of the line of time when it
      // has one, the others after its own pieces.
      // (0.6.257) The camera kept is its block, greyed (cameraBlock), not a piece of the plateau any more.
      rest = off.filter(piece => piece.role !== 'camera' && !(frames && piece.index === 0 && (piece.role === 'start_image' || piece.role === 'end_image'))),
      pieces = [sourcesRow(workflow), referencesRow(workflow)].filter(Boolean);
    // (0.6.477) The boxes of MOSS Image, after the other pieces; greyed under a model that does not read them.
    const boxed = boxes.piece(workflow);
    if (boxed) pieces.push(boxed);
    if (rest.length) {
      const kept = node('div', 'studio-pieces studio-kept');
      kept.setAttribute('role', 'group');
      kept.setAttribute('aria-label', 'Gardées pour un autre modèle');
      kept.append(...rest.map(piece => offPiece(workflow, piece)));
      pieces.push(kept);
    }
    const plateau = frames || pieces.length ? node('div', 'studio-input-block studio-plateau') : null;
    if (frames) plateau.append(frames);
    if (pieces.length) {
      const row = node('div', 'studio-plateau-row');
      row.append(...pieces);
      plateau.append(row);
    }
    // (0.6.714) A CLOUD model: why what is given cannot go, and « Prendre LTX 2.5 » when another model takes it.
    const cloudLine = workflow.cloud
      ? cloudStudio.cloudOffLine(workflow, {
          inputs: drafts[etat.mode].inputs,
          list: offered(),
          make: node,
          glyph: icon('info'),
          pick: choose,
        })
      : null;
    if (cloudLine) plateau.append(cloudLine);
    const offNote = !cloudLine && off.length ? offLine(workflow, off) : null;
    if (offNote) plateau.append(offNote);
    // (0.6.690) Un lieu qui n'a pas de case : « Composer l'image de début » (Qwen-Image-Edit), au bout de cette ligne,
    // grisé avec sa raison quand il ne peut pas.
    const compose = offNote ? composeLine(off) : null;
    if (compose) offNote.append(compose);
    // (0.6.690) La ligne « Toujours » de ceux de la Distribution que la prise de la bobine contient, ajoutée à son prompt.
    const castSaid = castNote();
    if (castSaid && plateau) plateau.append(castSaid);
    // (0.6.477, B25, B28) What is said of the boxes under it: a model that does not read them, the limit of twelve.
    const boxNote = boxes.note(workflow);
    if (boxNote) plateau?.append(boxNote);
    // (0.6.204) The plateau alone: « Qui est qui » left the column for the windows of its two pieces.
    // (0.6.257, K00) Under it, the block « Caméra » of a model that takes one; greyed when it is kept from one.
    const blocks = [plateau, cameraBlock(workflow, { kept: off.some(piece => piece.role === 'camera') })].filter(Boolean);
    if (!blocks.length) return null;
    // Another model: a light line around them for a moment, which fades (nothing blinks). Drawn
    // again meanwhile, they keep it until the moment is over.
    if (Date.now() < etat.flashUntil) {
      for (const block of blocks) block.className += ' is-flash';
      clearTimeout(flashTimer);
      flashTimer = setTimeout(() => {
        const lit = globalThis.document?.querySelectorAll?.('#studio-view .studio-input-block.is-flash') ?? [];
        for (const block of lit) block.classList.remove('is-flash');
      }, etat.flashUntil - Date.now());
    }
    const column = node('div', 'studio-inputs');
    column.append(...blocks);
    return aiTarget(column, 'inputs');
  }
  return { inputs };
}
