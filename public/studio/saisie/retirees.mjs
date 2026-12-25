/**
 * Sous les pièces : celles que le modèle en main ne prend pas, et les personnages que nomme le prompt.
 */
import { sameTake } from '../../distribution-model.mjs';
import { PIECE_WORDS as WORDS } from '../../pieces.mjs';
import { KEPT, PICTO, ROLES } from '../mots.mjs';

export function retirees(studio) {
  const {
    etat, node, icon, notice, drafts, offered, slot, render, sourceOfInput, takesImages, whyNot, button,
  } = studio;
  /**
   * (0.6.202, capture 96) What is given that the model in hand does not take (the end image and the subject
   * of LTX 2.5 under Wan 2.2): kept in the draft for a model that takes it, as before, and shown now, greyed
   * on the plateau, one line under it saying that it will not go; it was gone without a word. `[{ role,
   * index }]`, in the order of the plateau. Not while a proposal of Moodix AI waits (its notes say what does
   * not go) nor in a continuation (its clip is all it starts from).
   */
  function offPieces(workflow) {
    if (etat.mode === 'video' && etat.extending) return [];
    const given = drafts[etat.mode].inputs ?? {},
      found = [];
    // Without holes, as the subjects of a model that takes them: the place of each is the one its × takes away.
    if (given.reference) given.reference = given.reference.filter(Boolean);
    const others = Object.keys(given).filter(role => !['start_image', 'end_image', 'reference'].includes(role));
    for (const role of ['start_image', 'end_image', ...others, 'reference'])
      (given[role] ?? []).forEach((item, index) => {
        // (An image of a proposal its model does not take: its note says so.)
        if (item && item.ref === undefined && index >= (workflow.roles?.[role]?.count ?? 0)) found.push({ role, index });
      });
    // (0.6.211) The camera set for a model that takes it, under one that does not: kept too, the last.
    if (drafts[etat.mode].camera && !workflow.camera) found.push({ role: 'camera', index: 0 });
    return found;
  }
  /** (0.6.202) What a role this model has not takes, from a model of the mode that has it: a video to follow, else an image. */
  const mediaOfRole = role => offered().find(item => item.roles?.[role]?.count)?.roles[role].media[0] ?? 'image';
  /** (0.6.202) A piece kept that the model does not take: its case greyed, its word, × to take it away. */
  function offPiece(workflow, { role, index }) {
    const video = mediaOfRole(role) === 'video',
      sound = mediaOfRole(role) === 'audio',
      subject = role === 'reference',
      // (0.6.690) Un sujet venu de la Distribution : grisé sous son nom, avec sa raison (castOff).
      member = subject ? castOfInput(drafts[etat.mode].inputs.reference?.[index]) : null,
      label = video ? 'Vidéo à suivre' : member ? member.name : subject ? ROLES.reference + ' ' + (index + 1) : (ROLES[role] ?? 'Image');
    const piece = slot(workflow, role, index, {
      label,
      word: member ? member.name : video ? WORDS.follow : sound ? ROLES[role] : (WORDS[role] ?? 'Image'),
      picto: member ? (member.kind === 'place' ? 'place' : 'person') : video ? 'video' : (PICTO[role] ?? (subject ? null : 'image')),
      badge: member ? '' : subject ? '@' + (index + 1) : '',
      // (0.6.722) The reply, kept for LTX 2.5 under a model that takes none.
      media: video ? 'video' : sound ? 'audio' : 'image',
      off: member ? castOff(workflow, member) : `${label} ${subject ? 'gardé' : 'gardée'} : ${workflow.name} ne ${subject ? 'le' : 'la'} prend pas.`,
      onRemove: subject
        ? () => {
            drafts[etat.mode].inputs.reference.splice(index, 1);
            render();
          }
        : null,
    });
    if (member) piece.classList?.add?.('is-cast');
    return piece;
  }
  // (0.6.690) La Distribution dans le panneau de création -------------------------------------------------------------
  /** Le membre de la Distribution dont une case « Sujet » montre l'image, pour la prise de la bobine réglée ; ou null. */
  function castOfInput(item) {
    if (!item || !etat.bound || etat.bound.sound) return null;
    const source = sourceOfInput(item);
    return source ? ((etat.bound.element.cast ?? []).find(member => member.picture && sameTake(member.picture, source)) ?? null) : null;
  }
  /** Pourquoi un membre de la Distribution ne part pas avec ce modèle : il prend moins de sujets. */
  function castOff(workflow, member) {
    const most = workflow.roles?.reference?.count ?? 0,
      start = etat.bound?.element?.photos?.start,
      // Un lieu : l'image de début peut le montrer (composée, ou posée à la main).
      more = member.kind === 'place' ? (start ? ' L’image de début peut le montrer.' : ' Il peut passer par l’image de début : « Composer l’image de début ».') : '';
    if (!most) return `${member.name} : ${workflow.name} ne prend pas de sujet.${more}`;
    return `${member.name} ne partira pas comme sujet : ${workflow.name} en prend ${most} au plus.${more}`;
  }
  /** Le modèle d'images qui compose l'image de début d'une prise de la bobine (Qwen-Image-Edit), ou null. */
  function composerTool() {
    const list = (etat.info?.tools?.create_image ?? []).filter(item => /qwen/i.test(item.name ?? '') && takesImages(item, 'source'));
    const tool = list.find(item => !item.unavailable && !item.missing) ?? list[0] ?? null;
    if (!tool) return null;
    return { id: tool.id, name: tool.name, unavailable: tool.unavailable || (tool.missing ? 'ses fichiers ne sont pas sur cet ordinateur.' : '') };
  }
  /**
   * « Composer l'image de début » sous les sujets d'une prise de la bobine, quand un lieu de sa distribution n'a pas de
   * case et qu'elle n'a pas encore d'image de début. Grisé avec sa raison quand il ne peut pas (Qwen-Image-Edit absent).
   */
  function composeLine(off) {
    if (!etat.bound || etat.bound.sound || etat.bound.element.suite || etat.bound.element.photos?.start) return null;
    const left = off
      .filter(piece => piece.role === 'reference')
      .map(piece => castOfInput(drafts[etat.mode].inputs.reference?.[piece.index]))
      .filter(Boolean);
    if (!left.some(member => member.kind === 'place')) return null;
    const asked = studio.montage.composition(etat.bound.id),
      why = asked.reason || whyNot() || '',
      go = button('studio-cast-compose-go' + (why ? ' is-off' : ''), 'Composer l’image de début', () => {
        if (why) return notice(why);
        void studio.montage.composeStart(etat.bound.id);
      });
    const said = asked.place
      ? `${asked.tool.name} compose l’image de début : ${asked.place.name}${asked.people.length ? ', avec ' + asked.people.map(member => member.name).join(' et ') : ''}. ${etat.bound.element.family === 'ltx25' ? 'LTX 2.5' : 'Le modèle vidéo'} l’anime ensuite.`
      : '';
    go.title = why || said;
    if (why) go.setAttribute('aria-disabled', 'true');
    return go;
  }
  /** « Ajouté au prompt : » et la phrase des lignes « Toujours » de la prise de la bobine réglée ; null sans elle. */
  function castNote() {
    const said = etat.bound && !etat.bound.sound ? etat.bound.element.castSentence : '';
    if (!said) return null;
    const line = node('p', 'studio-cast-said');
    line.append(node('b', '', 'Ajouté au prompt : '), node('span', '', said));
    // (Toute la phrase dans sa bulle : sur une ligne, elle est coupée.)
    line.title = 'Ajouté au prompt de cette prise quand elle est créée : ' + said;
    return line;
  }
  /**
   * (0.6.202) The one line under the plateau for all that the model does not take (his answer 10 of 21/11):
   * « L’image de fin et le sujet ne partiront pas avec Wan 2.2. ».
   */
  function offLine(workflow, off) {
    const count = role => off.filter(piece => piece.role === role).length,
      // (0.6.690) Ceux de la Distribution, par leur nom : « Phare ne partira pas avec LTX 2.5. »
      cast = off.filter(piece => piece.role === 'reference').map(piece => castOfInput(drafts[etat.mode].inputs.reference?.[piece.index])?.name),
      castWords = cast.length > 1 ? cast.slice(0, -1).join(', ') + ' et ' + cast.at(-1) : cast[0],
      names = [...new Set(off.map(piece => piece.role))].map(role =>
        role === 'reference'
          ? cast.length && cast.every(Boolean)
            ? castWords
            : count(role) > 1
            ? 'les sujets'
            : 'le sujet'
          : mediaOfRole(role) === 'video'
            ? 'la vidéo à suivre'
            : (KEPT[role] ?? 'une image'),
      ),
      said = names.length > 1 ? names.slice(0, -1).join(', ') + ' et ' + names.at(-1) : names[0],
      line = node('p', 'studio-plateau-note');
    line.setAttribute('role', 'note');
    line.append(
      icon('info'),
      node('span', '', said[0].toUpperCase() + said.slice(1) + (off.length > 1 ? ' ne partiront pas avec ' : ' ne partira pas avec ') + workflow.name + '.'),
    );
    return line;
  }
  return { offPieces, offPiece, castOfInput, composerTool, composeLine, castNote, offLine };
}
