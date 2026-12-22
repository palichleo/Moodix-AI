/** La fiche d’une prise, sous sa tuile après une demi-seconde sous la souris. */
import { layoutCaption } from '../layout-boxes.mjs';
import { dateWord, hasPrompt, shortModel } from '../media-details.mjs';
import { cloudTake } from '../studio-cloud.mjs';
import { nearestFormat } from '../formats.mjs';
import { NAMES, FICHE_MS, FICHE, outputOf } from './rangees.mjs';

export function setupFiche(a) {
  // (0.6.622) ------------------------------------------------------------- the fiche of a take
  // Half a second under the pointer (or the keyboard's focus), its fiche comes under the tile, 320 px wide, without a
  // button: « PRISE 147 » in the hollow label of the window of a take, « IMAGE · Krea 2 · 9:16 » in grey mono, its
  // prompt on three lines at most, « Space / Astronaute dans une grotte de lave · 30 nov., 22:41 ». The only place of
  // the Archives where the conversation of a take and its date are seen. Above the tile when the screen has no room
  // under it; gone as the pointer leaves, the sheet scrolls, or the take opens.
  const fiche = a.node('div', 'library-fiche'),
    ficheTake = a.node('span', 'library-fiche-take'),
    ficheInfo = a.node('span', 'library-fiche-info'),
    // (0.6.714) A take of a CLOUD model: « CLOUD · OpenRouter · 0,37 $ », a line of its own under its head.
    ficheCloud = a.node('span', 'library-fiche-info library-fiche-cloud'),
    fichePrompt = a.node('p', 'library-fiche-prompt'),
    ficheTalk = a.node('span', 'library-fiche-talk'),
    ficheDate = a.node('span', 'library-fiche-date');
  {
    const head = a.node('div', 'library-fiche-head'),
      where = a.node('div', 'library-fiche-where');
    head.append(ficheTake, ficheInfo);
    where.append(a.icon('bubble'), ficheTalk, ficheDate);
    fiche.append(head, ficheCloud, fichePrompt, where);
    fiche.setAttribute('aria-hidden', 'true');
  }
  let ficheTimer = 0;
    a.ficheOn = null;
  function hover(kept) {
    clearTimeout(ficheTimer);
    // (0.6.623) No fiche while takes are chosen.
    if (a.choosing()) return;
    ficheTimer = setTimeout(() => showFiche(kept), FICHE_MS);
  }
  function unhover(kept) {
    clearTimeout(ficheTimer);
    if (a.ficheOn === kept) hideFiche();
  }
  function hideFiche() {
    clearTimeout(ficheTimer);
    if (!a.ficheOn) return;
    a.ficheOn = null;
    fiche.remove?.();
  }
  function showFiche(kept) {
    if (!kept.box || a.inPage.get(kept.key) !== kept || a.choosing()) return;
    const record = kept.record,
      media = kept.media,
      output = outputOf(record),
      take = output.take,
      width = output.width ?? record.parameters?.width,
      height = output.height ?? record.parameters?.height,
      format =
        (media === 'image' || media === 'video') && width > 0 && height > 0 ? nearestFormat(width, height)?.id : '';
    ficheTake.textContent = Number.isInteger(take) ? 'PRISE ' + take : (NAMES[kept.media] ?? 'Création').toUpperCase();
    // (0.6.830) The length of a clip, no longer on its tile, and of a sound: after its kind (the end of the line is
    // what a narrow fiche cuts).
    ficheInfo.textContent = [a.kindWord(record, media), a.lengthOf(record, media), shortModel(record.workflowName), format]
      .filter(Boolean)
      .join(' · ');
    const words = hasPrompt(record, media) ? String(layoutCaption(record.prompt) ?? '') : '';
    fichePrompt.textContent = words;
    fichePrompt.hidden = !words;
    const cloud = cloudTake(record);
    ficheCloud.textContent = cloud ? ['CLOUD', cloud.value].filter(Boolean).join(' · ') : '';
    ficheCloud.hidden = !cloud;
    ficheTalk.textContent = a.whereOf(record, ' / ');
    const when = dateWord(record.createdAt);
    ficheDate.textContent = when ? '· ' + when : '';
    a.ficheOn = kept;
    a.grid.append(fiche);
    const room = a.widthOf(),
      wide = Math.min(FICHE, room),
      box = kept.box,
      high = fiche.offsetHeight || 0,
      { top, height: screen } = a.screenOf();
    let y = box.y + box.h + 10;
    if (y + high > top + screen && box.y - 10 - high >= top) y = box.y - 10 - high;
    a.setVar(fiche, '--fiche-x', a.px(Math.max(0, Math.min(room - wide, box.x + box.w / 2 - wide / 2))));
    a.setVar(fiche, '--fiche-y', a.px(y));
  }
  Object.assign(a, { hover, unhover, hideFiche, showFiche, fiche });
}
