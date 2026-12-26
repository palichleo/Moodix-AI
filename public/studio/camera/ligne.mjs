/**
 * La caméra : sa ligne sous les images, et le plateau qui la règle à la place de l’écran.
 */
import { ballAs, ballFor, ballMove, ballOf, ballPlayed, cameraFor, gestureAmount } from '../../camera-gesture.mjs';
import { angleMove, cameraHasSpeed, cameraSpeedOver } from '../../camera.mjs';
import { bouleDe, camerasDe, capacites, nommer, poser } from '../../camera/geste.mjs';
import { icone } from '../../composants/noeud.mjs';
import { wholeWhenCut } from '../../help-tips.mjs';
import { createMaquette, MAQUETTE_SAID } from '../../maquette.mjs';
import { PIECE_WORDS as WORDS } from '../../pieces.mjs';
import { clipSeconds } from '../../take-length.mjs';
import { BUSY_HERE } from '../mots.mjs';
import { greyable, setClass } from '../valeurs.mjs';

export function ligneDeCamera(studio) {
  const {
    etat, api, node, notice, makePlateau, gpuBlocked, drafts, current, refilming, finishOn, answering, conversation,
    locked, whyNot, button, aiTarget, render, shapeOf, sizeOfRecord,
  } = studio;
  // (22/12, étape 8) Une ligne sous les images dit ce qui est réglé, son interrupteur l'active ou l'oublie. Pressée, elle
  // ouvre le plateau (public/camera/) à la place de la prise. Le même pour une vidéo, pour l'angle d'une image et pour
  // « Changer d'angle » d'une prise. Ce qu'un modèle ne sait pas faire est éteint sur le plateau, avec sa raison.
  /** Ce que la ligne a de dessiné, remis à jour sur place après un geste (paintCamera). */
  let cameraLine = null;
  // (0.6.548) The relief of the image of start of a video of LTX 2.5 (public/maquette.mjs): what the plateau of the camera
  // stands on, and the guide of the take.
  const maquette = createMaquette({
    api,
    context: maquetteContext,
    onChange: () => {
      paintCamera();
      // (Whether its video follows the relief is known now: a take of the bobine keeps it.)
      if (etat.bound) studio.syncSoon();
    },
  });
  function maquetteContext() {
    const draft = drafts.video,
      workflow = etat.mode === 'video' ? current() : null,
      start = studio.sentImage('start_image'),
      [width, height] = /^\d+x\d+$/.test(draft.size ?? '') ? draft.size.split('x').map(Number) : [];
    return {
      mode: etat.mode,
      workflow: workflow ? { name: workflow.name, family: workflow.family } : null,
      other: Boolean(etat.extending || refilming() || finishOn()),
      // (0.6.558, relecture B6) A proposal of Moodix AI on the screen: its video is made without a guide.
      proposed: answering(),
      start: start?.source ? { source: start.source } : null,
      subjects: Boolean(draft.inputs.reference?.some(item => item?.source)),
      ball: workflow?.camera && draft.camera ? ballPlayed(ballAs(ballIn(draft.camera), true)) : null,
      size: width && height ? { width, height } : null,
      seconds: draft.length,
      busy: Boolean(etat.working),
      conversationId: conversation() ?? '',
    };
  }
  /** (0.6.521) The ball of a camera kept in a draft: its own, or the gesture of the movement an older one names. */
  const ballIn = camera => (camera?.ball ? ballOf(camera.ball) : ballFor(camera));
  /**
   * The camera of the block set: on with that ball, or off (null): the model chooses, nothing is added; the ball is
   * kept for its way back. (0.6.521) The movement it makes is kept beside it (`move`, `speed`), as a choice of the
   * list was: what the page of a take, the queue and the kept pieces read.
   */
  function setCamera(value, kind = true) {
    const draft = drafts[etat.mode];
    if (!value) {
      if (draft.camera) draft.cameraLast = draft.camera;
      draft.camera = null;
      return;
    }
    const ball = ballIn(value),
      // (For an image, its angle: a block kept for another model still knows it is one.)
      { move, speed } = ballMove(kind, ball);
    draft.camera = draft.cameraLast = { move, speed, ball };
  }
  /** How far a model that reads the camera itself is asked to go: the gesture, whole at the end of the take. */
  const ownSpeed = draft =>
    cameraSpeedOver(
      gestureAmount(ballIn(draft.camera)),
      Number(draft.length) > 0 ? Math.round(draft.length * 4) * 4 + 1 : 0,
    );
  /** The camera chosen, as this model is asked for it: two of its settings when it reads the camera itself, words otherwise. */
  function sayCamera(workflow, draft, camera, { args, edits }) {
    if (workflow.camera.moves) {
      edits.camera = camera.move;
      if (workflow.camera.speed && cameraHasSpeed(camera.move)) edits.camera_speed = ownSpeed(draft);
    } else {
      args.camera = camera.move;
      if (cameraHasSpeed(camera.move)) args.camera_speed = camera.speed;
    }
  }
  /** (0.6.521) What the model in hand takes of the camera: a movement (true, or its own list), or an image angle. */
  const cameraKind = workflow => (workflow?.camera ? workflow.camera : etat.mode === 'image' ? 'angle' : true);
  /** Ce que le modèle en main permet, tel que le plateau le lit (public/camera/geste.mjs). */
  function cameraMeans(workflow, relief = etat.mode === 'video' ? maquette.relief() : null) {
    const kind = cameraLine?.kind ?? cameraKind(workflow);
    return {
      cas: kind === 'angle' || kind === 'turn' ? 'image' : 'video',
      camera: kind,
      guide: Boolean(relief?.guide),
      pourquoi:
        etat.mode === 'video' && drafts.video.inputs.start_image?.[0]?.source && !studio.sentImage('start_image')
          ? 'Un plan de film part d’une image du projet : ce fichier ne part pas avec lui.'
          : (relief?.lacking ?? ''),
      modele: workflow.name,
      imageDeFin: etat.mode === 'video' && Boolean(studio.sentImage('end_image')),
    };
  }
  /**
   * (0.6.257 ; 22/12) La ligne « Caméra », sous les images, d'un modèle qui prend la caméra (workflow.camera : true pour
   * des mots du prompt, sa propre liste pour Wan 2.2 Caméra, « angle » ou « turn » pour une image : la ligne s'appelle
   * alors « Angle »). Éteinte, le modèle choisit. `kept` : réglée pour un modèle qui la prend, sous un qui ne la prend
   * pas : grisée, pourquoi, son × pour l'enlever. Rien dans une suite, ni sous une proposition de Moodix AI.
   */
  function cameraBlock(workflow, { kept = false } = {}) {
    cameraLine = null;
    if ((etat.mode === 'video' && etat.extending) || (!workflow.camera && !kept)) return null;
    const draft = drafts[etat.mode],
      // (Gardée : telle qu'elle a été réglée, un mouvement ou l'angle d'une image.)
      kind = kept ? (angleMove(draft.camera?.move)?.kind ?? true) : cameraKind(workflow),
      word = kind === 'angle' || kind === 'turn' ? 'Angle' : WORDS.camera,
      off = kept ? `${word === 'Angle' ? 'Angle gardé' : 'Caméra gardée'} : ${workflow.name} ne ${word === 'Angle' ? 'le' : 'la'} prend pas.` : '',
      held = off ? '' : locked() ? whyNot() || BUSY_HERE : '',
      block = node('section', 'neuf studio-camera-block camera-ligne' + (off ? ' is-off' : '')),
      open = greyable(button('camera-block-open', '', () => (off || held ? notice(off || held) : etat.cameraOpen ? closeCamera() : openCamera()))),
      name = node('span', 'camera-block-name');
    block.setAttribute('aria-label', word);
    name.setAttribute('aria-live', 'polite');
    // Coupé, son nom entier dans sa bulle.
    wholeWhenCut(name);
    open.append(icone(word === 'Angle' ? 'angle' : 'cam'), node('span', 'camera-block-title', word), name);
    open.disabled = Boolean(off || held);
    aiTarget(open, 'camera-move');
    let toggle = null;
    if (off) {
      toggle = button(
        'camera-block-remove',
        '',
        () => {
          setCamera(null);
          // Retirée au clavier : le focus va au réglage le plus proche au-dessus, sinon à « Créer ».
          if (toggle.matches?.(':focus-visible')) etat.refocusTo = '.studio-go, .studio-inputs button';
          render();
        },
        'close',
      );
      toggle.setAttribute('aria-label', 'Retirer');
      toggle.title = 'Retirer';
    } else {
      toggle = greyable(
        button('camera-block-switch interrupteur', '', () => {
          if (held) return notice(held);
          const on = !drafts[etat.mode].camera;
          setCamera(on ? (drafts[etat.mode].cameraLast ?? { ball: ballOf(null) }) : null, kind);
          // (Oubliée : rien à régler sur le plateau.)
          if (!on && etat.cameraOpen) return closeCamera();
          paintCamera();
        }),
      );
      toggle.setAttribute('role', 'switch');
      toggle.setAttribute('aria-label', word === 'Angle' ? 'Angle choisi' : 'Caméra choisie');
      toggle.disabled = Boolean(held);
    }
    block.append(open, toggle);
    cameraLine = { workflow, kind, block, open, toggle, name, off, held };
    paintCamera();
    return block;
  }
  /** Ce que dit la ligne, remis à jour sur place après un geste, et ce que le plateau sait du Studio. */
  function paintCamera() {
    if (etat.table && !refilming()) {
      const { boule: _boule, ...now } = tableNow(current()) ?? {};
      if (now.cas) etat.table.element.mettre(now);
    }
    const line = cameraLine;
    if (!line) return;
    const draft = drafts[etat.mode],
      on = Boolean(draft.camera),
      ball = ballAs(ballIn(draft.camera ?? draft.cameraLast), line.kind),
      means = capacites(cameraMeans(line.workflow)),
      // (Avec le relief de son image, LTX 2.5 fait tous les mouvements ensemble ; en ambre quand le trajet entre dans le
      // décor ou frôle ce qu'il filme. Jamais refusé.)
      said = line.off ? { name: cameraFor(line.kind, ball, line.workflow.name).name, state: 'off', why: line.off } : maquette.camera(cameraFor(line.kind, ball, line.workflow.name), on),
      name = !on ? 'Au choix du modèle' : means.cas === 'image' ? said.name : nommer(poser(ball, means), means).tout,
      why = line.held || line.off || (on ? said.why : '');
    setClass(line.block, 'is-on', on);
    line.name.textContent = name;
    line.name.dataset.state = on ? said.state : 'model';
    // Pourquoi, quand il y a quelque chose à savoir.
    if (why) line.open.dataset.tip = why;
    else delete line.open.dataset.tip;
    line.open.setAttribute('aria-expanded', String(etat.cameraOpen));
    if (!line.off) {
      line.toggle.setAttribute('aria-checked', String(on));
      line.toggle.title = line.held || (on ? 'Désactiver : le modèle choisit' : 'Activer');
    }
  }
  function openCamera() {
    etat.cameraOpen = etat.tableFocus = true;
    etat.advanced = false;
    etat.pieceOpen = null;
    render();
  }
  function closeCamera() {
    etat.cameraOpen = false;
    etat.refocusTo = '.camera-block-open';
    render();
  }
  /** Ce que l'écran montre : une prise cliquée, la bobine, un autre mode ferment le plateau. */
  const screenSeen = () => JSON.stringify([etat.mode, etat.screenOn, etat.watched?.id ?? '', etat.bound?.id ?? '', etat.pinned ?? '', Boolean(etat.proposal)]);
  /** Ce que le plateau doit savoir du Studio maintenant ; null : il est fermé. */
  function tableNow(workflow) {
    if (!workflow || gpuBlocked()) return null;
    const ratio = shapeOf().ratio || 16 / 9,
      format = { width: Math.round(768 * ratio), height: 768 };
    if (refilming()) {
      if (etat.working) return null;
      const output = etat.extending.outputs?.[0] ?? {},
        size = sizeOfRecord(etat.extending),
        autre = studio.montage.projetDe(etat.extending);
      return {
        cas: 'prise',
        key: 'prise ' + etat.extending.id,
        mouvement: true,
        titre: 'Changer d’angle' + (Number.isInteger(output.take) ? `, prise ${output.take}${autre ? ` (${autre})` : ''}` : ''),
        refilm: workflow.refilm,
        boule: bouleDe(studio.orbitState(workflow).state),
        relief: output.thumbUrl ? { adresse: output.thumbUrl } : null,
        format: size?.width > 0 && size?.height > 0 ? { width: size.width, height: size.height } : format,
        duree: clipSeconds(etat.extending.parameters ?? {}) || 5,
        // (Refusée, ou ratée : dit ici, le plateau couvre la ligne qui le dit d'ordinaire.)
        avis: etat.failure,
      };
    }
    if (!etat.cameraOpen || !cameraLine || cameraLine.off || cameraLine.held) return null;
    const draft = drafts[etat.mode],
      video = etat.mode === 'video',
      relief = video ? maquette.relief() : null,
      image = video ? studio.sentImage('start_image') : draft.inputs.source?.[0],
      seconds = Number(draft.length) || 5;
    return {
      ...cameraMeans(workflow, relief),
      key: etat.mode,
      boule: ballAs(ballIn(draft.camera ?? draft.cameraLast), cameraLine.kind),
      relief: image?.preview ? { adresse: image.preview, ...(relief?.data ?? {}), cle: relief?.key ?? '' } : null,
      attente: relief?.preparing ? MAQUETTE_SAID.preparing : '',
      avis: video && draft.camera ? maquette.cameraWarning() : '',
      format,
      // (Une image à modifier garde sa forme tant qu'aucune taille n'est choisie.)
      garde: cameraLine.kind === 'turn' && !(workflow.limits && draft.size),
      duree: seconds,
      images: Math.round(seconds * 4) * 4 + 1,
    };
  }
  /** Le plateau posé sur l'écran quand il est ouvert, retiré sinon. `go` : « Créer », qu'il répète pour une prise. */
  function showTable(preview, workflow, go) {
    if (etat.table && !refilming() && etat.table.seen !== screenSeen()) etat.cameraOpen = false;
    const now = tableNow(workflow);
    if (etat.table && etat.table.key !== now?.key) {
      etat.table.element.fermer();
      etat.table = null;
    }
    if (!now) {
      etat.cameraOpen = false;
      if (cameraLine) paintCamera();
      return;
    }
    if (now.cas === 'prise') now.empeche = go.disabled ? go.title || BUSY_HERE : '';
    if (etat.table) etat.table.element.mettre(now);
    else {
      etat.table = {
        key: now.key,
        seen: screenSeen(),
        element: makePlateau({ ...now, change: tableMoved, termine: tableDone, ...(now.cas === 'prise' ? { annule: studio.leaveRefilm } : {}) }),
      };
      // (Le plateau prend l'angle le plus proche : c'est celui qui partira.)
      if (now.cas === 'prise') tableMoved(etat.table.element.boule());
    }
    for (const child of preview.children) {
      child.inert = true;
      setClass(child, 'sous-plateau', true);
    }
    preview.append(etat.table.element);
  }
  /** Un geste sur le plateau : gardé tel qu'il partira. */
  function tableMoved(boule) {
    if (refilming()) {
      Object.assign(studio.orbitState(current()).state, camerasDe(boule));
      return etat.refilmGate?.();
    }
    setCamera({ ball: boule }, cameraLine?.kind);
    paintCamera();
    studio.goable();
    if (etat.bound) studio.syncSoon();
  }
  /** « Terminé » : ce que le plateau montre est choisi, plan fixe compris. « Créer » d'une prise : elle part. */
  function tableDone(boule) {
    if (refilming()) return studio.pressGo(etat.goButton);
    if (!drafts[etat.mode].camera) tableMoved(boule);
    closeCamera();
  }
  /**
   * (22/12) An image given to Qwen-Image-Edit and an angle it makes: nothing to write, the image says what is shown.
   * Back at the front, or behind the subject, there is nothing to ask: the words are needed again.
   */
  const turnable = () =>
    etat.mode === 'image' && cameraKind(current()) === 'turn' && Boolean(drafts.image.camera && drafts.image.inputs.source?.some(item => item?.source));
  const turned = () => (turnable() ? cameraFor('turn', ballIn(drafts.image.camera), current().name).choice : null);
  return { maquette, ballIn, setCamera, sayCamera, cameraKind, cameraBlock, closeCamera, showTable, turnable, turned };
}
