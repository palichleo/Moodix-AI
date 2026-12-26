/**
 * Une création regardée pour ce qui l’a faite, puis le Studio comme il était.
 */
import { fileInfo } from '../../media-info.mjs';
import { KIND_OF, MODES, PROPOSE } from '../mots.mjs';
import { mediaOf } from '../valeurs.mjs';

export function regarder(studio) {
  const {
    etat, notice, assets, kept, drafts, modelsOf, madeWith, adopt, goneLoras, render, project, resourceRecord,
  } = studio;
  // The address made for a file shown from the disk itself (a sound), to give back.
  let lookedUrl = '';
  /** Nothing is looked at any more: no way back, the address of a file of the disk given back. */
  function endLook() {
    etat.looked = null;
    if (!lookedUrl) return;
    // The file shown from that address leaves the screen with it: given back while a mode still
    // showed it (a sound looked at, then a take made in Image), it left there a player that could
    // no longer read anything.
    for (const key of Object.keys(kept))
      if (kept[key].outputs?.[0]?.originalUrl === lookedUrl) {
        if (etat.pinned === kept[key].id) etat.pinned = null;
        delete kept[key];
      }
    globalThis.URL?.revokeObjectURL?.(lookedUrl);
    lookedUrl = '';
  }
  /**
   * The Studio as it was before the look: its drafts, its screen, its mode, « Plus de réglages »;
   * the look is over. Nothing is drawn. What the take looked at added to a draft and was not there
   * before (the format said chosen) leaves with it.
   */
  function leaveLook() {
    if (!etat.looked) return;
    const before = etat.looked;
    endLook();
    putBack(before);
  }
  /**
   * The Studio as `before` kept it (a look, a take of the Chat followed, 0.6.96): its drafts, its
   * screen, its mode, « Plus de réglages ». What was added to a draft since and was not there leaves.
   */
  function putBack(before) {
    for (const item of MODES) {
      const draft = drafts[item.id];
      for (const key of Object.keys(draft)) if (!(key in before.drafts[item.id])) delete draft[key];
      Object.assign(draft, before.drafts[item.id]);
    }
    for (const key of Object.keys(kept)) delete kept[key];
    Object.assign(kept, before.kept);
    // (0.6.321) With the clip in hand, whether its camera was being changed: « Prolonger » of it while another take
    // was looked at, then « Revenir », and « Changer la caméra » came back as « Générer la suite ».
    const { mode, advanced, pinned, extending, refilmId, finishing, animated, poses } = before;
    Object.assign(etat, { mode, advanced, pinned, extending, refilmId, finishing, animated, poses });
  }
  /** Why a creation of this kind cannot be put on the screen now, or '' when it can. */
  function cannotLook(kind) {
    // (0.6.528) An object in 3D had no screen in the Studio: its window showed it (Ouvrir). (0.6.555) Its page now.
    if (etat.working) return 'Une création est en cours : attendez sa fin pour en regarder une autre.';
    if (etat.proposal || etat.ai) return PROPOSE;
    // Nor while a character waits for its check (0.6.88): looked at, the image to check left the screen.
    if (etat.checking) return 'Un personnage attend votre réponse dans le Studio : « OK », « Autre image » ou « Annuler ».';
    // A kind no model makes here has no screen: the Studio would only say so.
    if (etat.info && !modelsOf(kind).length)
      return `Aucun modèle ${KIND_OF[kind] ?? 'd’image'} n’est prêt : ce média ne peut pas être montré dans le Studio.`;
    return '';
  }
  /**
   * A creation put on the screen to see what made it (16/11): dropped there from the Sortie or from
   * the computer, or « Afficher dans le Studio » on a take of the chat. Its kind opens (Image, Vidéo,
   * Son), it is on the screen with its actions (Agrandir, Prolonger…), and the Studio takes all that
   * made it: model, prompt, format, settings, LoRAs and inputs, never its seed, « Plus de réglages »
   * open. What made a file from elsewhere is not known: the settings stay as they are. The Studio as
   * it was before is kept: « Revenir », at the right of « Image · Vidéo · Son », gives it back.
   */
  function inspect(record) {
    const refused = cannotLook(mediaOf(record));
    if (refused) return notice(refused);
    // (0.6.600) Its page and its settings are those of the take: on the screen as the page shows it.
    studio.newTakeScreen();
    etat.looked ??= studio.asItIs();
    const target = mediaOf(record);
    etat.mode = target;
    kept[target] = record;
    etat.pinned = record.id;
    etat.extending = null;
    etat.finishing = etat.animated = null;
    etat.failure = '';
    if (etat.info && madeWith(target, record)) {
      // (0.6.206, point 5 of LOTS.md) « Plus de réglages » is not opened for it any more: a window now, it
      // would hide the take looked at. Its settings are on its page, and a press on the pill away.
      const { lost, gone } = adopt(record, { exactSeed: true });
      etat.failure = [
        lost > 1
          ? `${lost} images utilisées pour cette prise n’existent plus : leurs cases sont restées vides.`
          : lost
            ? 'Une image utilisée pour cette prise n’existe plus : sa case est restée vide.'
            : '',
        goneLoras(gone, 'cette prise'),
      ]
        .filter(Boolean)
        .join(' ');
    } else if (record.external && record.workflowName)
      // Made by Axolithe, with a model this installation does not have.
      etat.failure = `Créé avec ${record.workflowName}, qui n’est pas disponible ici : vos réglages sont restés tels quels.`;
    render();
  }
  /** « Revenir »: the creation looked at leaves the screen, the Studio is as it was before. */
  function lookBack() {
    // Held while a proposal of Axolithe waits, as a look is (cannotLook): the drafts of before,
    // put back under it, went with « Générer » as changes of the user.
    if (!etat.looked || etat.working || etat.proposal || etat.checking || etat.ai) return;
    leaveLook();
    etat.failure = '';
    render();
  }
  /**
   * A file of the computer dropped on the screen. One Axolithe made says so itself (the sheet it
   * carries: public/media-info.mjs), whatever its name: a take of this project is that take; another
   * is shown with what made it. An image or a clip is kept as a reference of the project, so that it
   * can be enlarged, continued, animated; a sound is played from the file.
   */
  async function inspectFile(file) {
    const type = String(file?.type || ''),
      kind = type.startsWith('image/') ? 'image' : type.startsWith('video/') ? 'video' : type.startsWith('audio/') ? 'audio' : null;
    if (!kind) return notice('Ce fichier n’est ni une image, ni une vidéo, ni un son.');
    const refused = cannotLook(kind);
    if (refused) return notice(refused);
    // (0.6.325) Read, then copied, for the conversation it was dropped in, as fill() checks it: c2 opened meanwhile
    // (a clip takes a moment to copy), the file dropped in c1 was shown on the screen of c2, with « Revenir ».
    const epoch = etat.draftsEpoch,
      moved = () => epoch !== etat.draftsEpoch;
    const sheet = await fileInfo(file).catch(() => null),
      known = sheet?.id ? etat.runs.find(item => item.id === sheet.id) : null;
    if (moved()) return notice('Fichier non montré : la conversation a changé entre-temps.');
    if (known) return inspect(known);
    let resource = null;
    if (kind !== 'audio') [resource = null] = await assets.importFiles([file], { project: project() }).catch(() => []);
    if (moved())
      return notice(
        (resource ? 'Fichier gardé dans les références du projet, mais pas montré' : 'Fichier non montré') +
          ' : la conversation a changé entre-temps.',
      );
    // (Une création, une proposition venues entre-temps : dit.)
    const tard = cannotLook(kind);
    if (tard) return notice(tard);
    const address = resource ? resource.originalUrl || resource.previewUrl : (globalThis.URL?.createObjectURL?.(file) ?? '');
    if (!address) return notice('Ce fichier n’a pas pu être lu.');
    inspect(
      resource
        ? resourceRecord(resource, kind, { sheet })
        : {
            id: `file:${file.name}:${file.size}:${file.lastModified ?? 0}`,
            external: true,
            mediaType: kind,
            prompt: String(sheet?.prompt ?? ''),
            workflowId: sheet?.workflowId,
            workflowName: sheet?.workflowName,
            parameters: sheet?.parameters ?? {},
            outputs: [{ originalUrl: address, thumbUrl: '' }],
          },
    );
    if (!resource) {
      // Another file of the disk was on the screen: it left it for this one, its address is given back.
      if (lookedUrl && lookedUrl !== address) globalThis.URL?.revokeObjectURL?.(lookedUrl);
      lookedUrl = address;
    }
  }
  /** « Afficher dans le Studio » on a take of the chat: on the screen, with what made it (inspect). */
  function show(record) {
    inspect(record);
  }
  return { endLook, leaveLook, putBack, inspect, lookBack, inspectFile, show };
}
