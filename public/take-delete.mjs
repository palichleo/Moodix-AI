/**
 * (0.6.147) Deleting a take, asked the same way everywhere (the Sortie of the Studio, the Pellicule:
 * « on doit pouvoir supprimer n'importe quel media dans la gallery, avec msg de confirmation comme
 * dans studio », 20/11). The question is on the take itself: « Supprimer la prise 12 ? », the montages that
 * use it under it, ✕ (or Échap) to keep it, the light bin to take it away.
 *
 * What goes is decided in one place, the Studio's own deletion (studio.mjs, `remove`: the route
 * /api/studio/delete): the record of the take leaves its conversation (its prompt, its settings, its
 * number), its thumbnail with it; its file stays in the output folder. (0.6.871) It goes to the bin of Paramètres ›
 * Application › Corbeille for 30 days, under its number: given back from there, or erased for good with its file.
 */
export const DELETE_TIP = 'Supprimer (la prise va 30 jours dans la corbeille)';
// (0.6.198) « cette vidéo », as the filters of the Archives say « Vidéos » (« ce clip » before).
// (0.6.527) « cet objet 3D ».
const WHAT = { image: 'cette image', video: 'cette vidéo', audio: 'ce son', object: 'cet objet 3D' };

/**
 * « Supprimer la prise 12 ? »: the number of the take, as its badge says it (« PRISE 12 »; « #12 » before
 * 0.6.198); one without it, the number it is shown
 * with (`shown`, the Studio's « #3 »), else what it is (« Supprimer cette image ? »). The « ? » is held
 * to the word before it (a no-break space): on a small take of the Sortie it went to a line of its own.
 */
export function deleteWords(record, media, shown = null) {
  const count = record?.outputs?.filter(output => !output.removed).length ?? 0;
  if (record?.outputIndex === undefined && count > 1) return `Supprimer ces ${count} prises ?`;
  const take = record?.outputs?.[record.outputIndex ?? 0]?.take;
  if (Number.isInteger(take)) return `Supprimer la prise ${take} ?`;
  if (Number.isInteger(shown)) return `Supprimer #${shown} ?`;
  return `Supprimer ${WHAT[media] ?? 'cette création'} ?`;
}

/**
 * What the question says of the montages that use the take (their names, from the server): '' for
 * none. `short`: on a take too small for their names (the Sortie of the Studio), « Dans un montage ».
 */
export function montageWords(names, short = false, many = false) {
  const list = (Array.isArray(names) ? names : []).filter(name => typeof name === 'string' && name);
  if (!list.length) return '';
  if (short) return list.length === 1 ? 'Dans une bobine' : `Dans ${list.length} bobines`;
  // (0.6.623) Several takes asked at once (the choice of the Archives): where they serve, without saying which.
  if (many)
    return list.length === 1
      ? `Dans la bobine « ${list[0]} »`
      : `Dans ${list.length} bobines : ${list.map(name => `« ${name} »`).join(', ')}`;
  if (list.length === 1) return `Elle sert dans la bobine « ${list[0]} »`;
  return `Elle sert dans ${list.length} bobines : ${list.map(name => `« ${name} »`).join(', ')}`;
}

/**
 * The question on a take. `node(tag, className, text)` and `icon(name)` draw it; `name` says the take
 * to a screen reader (« Prise 4 »); `short`: the montages said in short (their names under the
 * pointer and to a screen reader), and (0.6.200) « Supprimer ? » beside its words, which moodix.css
 * shows in their place on a take narrower than them; `onKeep` (✕, Échap) and `onDelete` (the light
 * bin) answer it.
 */
export function deleteQuestion({
  node,
  icon,
  record,
  media,
  shown = null,
  name,
  short = false,
  // (0.6.623) Several takes asked at once: the bobines that use them said without « Elle sert ».
  many = false,
  onKeep,
  onDelete,
}) {
  const words = deleteWords(record, media, shown),
    montages = record?.outputIndex === undefined ? record?.montages : record.outputs[record.outputIndex]?.montages,
    note = montageWords(montages, false, many),
    shownNote = montageWords(montages, short, many),
    ask = node('div', 'studio-item-confirm'),
    row = node('div', 'studio-confirm-row'),
    no = node('button', 'studio-confirm-no'),
    yes = node('button', 'studio-confirm-yes');
  no.type = yes.type = 'button';
  no.append(icon('close'));
  yes.append(icon('trash'));
  no.onclick = () => onKeep();
  yes.onclick = () => onDelete();
  ask.setAttribute('role', 'alertdialog');
  ask.setAttribute('aria-label', note ? `${words} ${note}.` : words);
  no.setAttribute('aria-label', 'Annuler');
  no.title = 'Annuler';
  yes.setAttribute('aria-label', 'Supprimer ' + (name || words.replace(/^Supprimer |\s\?$/g, '')));
  yes.title = DELETE_TIP;
  ask.onkeydown = event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation?.();
    onKeep();
  };
  row.append(no, yes);
  ask.append(node('span', 'studio-confirm-text', words));
  // (0.6.200, check of 21/11, overload, point G) On a small take of the Sortie its words wrapped, went over the
  // number under the picture and out of the take: there, « Supprimer ? » alone (the question says it whole aloud).
  if (short) {
    const brief = node('span', 'studio-confirm-brief', 'Supprimer ?');
    brief.setAttribute('aria-hidden', 'true');
    ask.append(brief);
  }
  if (note) {
    const said = node('span', 'studio-confirm-note', shownNote);
    // Short or cut to two lines on a small take: whole under the pointer.
    said.title = note;
    ask.append(said);
  }
  ask.append(row);
  return ask;
}
