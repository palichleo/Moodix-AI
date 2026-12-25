/**
 * « Agrandir » et « Interpoler » : la prise, le facteur, ce que cela donne, et pourquoi pas.
 */
import { FINISH } from '../mots.mjs';
import { mediaOf, roundHalfEven } from '../valeurs.mjs';

export function agrandir(studio) {
  const {
    etat, $, node, icon, notice, saidOfRecord, button, locked, render, finishOn, leaveLook, setMode, kept, sizeOfRecord,
  } = studio;
  /**
   * (0.6.256, captures A04 and B08) The take of the page Agrandir or Interpoler, the one piece of its plateau: its
   * picture in its case, the sign of the action on it, its word (« À agrandir »), × to leave the page. A click on it
   * shows it whole, as a take of the Sortie. Nothing is dropped on it: the page is opened from the take itself.
   */
  function finishPiece(finish) {
    const { record, verb } = finish,
      output = record.outputs?.[0] ?? {},
      said = FINISH[verb].word + ' · ' + saidOfRecord(record),
      column = node('div', 'studio-inputs'),
      plateau = node('div', 'studio-input-block studio-plateau'),
      line = node('div', 'studio-plateau-row'),
      piece = node('div', 'studio-piece studio-finish'),
      tile = node('div', 'studio-slot is-filled'),
      pick = button('studio-slot-pick', '', () => studio.showDetails(record)),
      preview = node('img'),
      mark = node('span', 'studio-slot-badge'),
      word = node('span', 'studio-piece-word', FINISH[verb].word),
      leave = button('studio-slot-remove', '', () => leaveFinish(), 'close');
    tile.dataset.slot = 'source-0';
    pick.title = said;
    pick.setAttribute('aria-label', said);
    pick.disabled = locked();
    // (0.6.261) Its address tested before it is given: an empty `src` reads as the address of the page, and a clip
    // without its miniature showed a broken image in place of the sign of a clip.
    const seen = output.thumbUrl || (mediaOf(record) === 'image' ? output.originalUrl : '') || '';
    if (seen) preview.src = seen;
    preview.alt = '';
    preview.draggable = false;
    mark.setAttribute('aria-hidden', 'true');
    mark.append(icon(FINISH[verb].glyph));
    pick.append(seen ? preview : icon(mediaOf(record) === 'video' ? 'video' : 'image'), mark);
    leave.setAttribute('aria-label', verb === 'upscale' ? 'Ne plus upscaler cette prise' : 'Ne plus interpoler cette prise');
    leave.title = 'Retirer';
    leave.disabled = locked();
    tile.append(pick, leave);
    word.setAttribute('aria-hidden', 'true');
    piece.append(tile, word);
    line.append(piece);
    plateau.append(line);
    column.append(plateau);
    return column;
  }
  /**
   * (0.6.256, capture A04) The factor of the model of the page Agrandir or Interpoler, and what it makes: « Taille »
   * × 2 · × 4 with the size it gives under it (SeedVR2), or the factor the model has alone (Real-ESRGAN, its name
   * says it); « Images » × 2 · × 4 and the images a second it gives (RIFE). When nothing says it: the size is the
   * model's. Never another setting: those are in its page of Paramètres › Modèles.
   */
  function finishBlock(workflow, finish) {
    const spec = workflow.finish ?? {},
      upscale = finish.verb === 'upscale',
      block = node('div', 'studio-set-block studio-finish-size'),
      head = node('div', 'studio-finish-line'),
      result = node('p', 'studio-finish-result'),
      factor = spec.key ? finishFactor(workflow) : spec.factor,
      fps = Number(finish.record.parameters?.fps) || null;
    const tell = value => {
      if (!value) {
        result.textContent = upscale ? 'La taille est donnée par le modèle.' : 'Les images en plus sont données par le modèle.';
        return;
      }
      if (!upscale) {
        result.textContent = fps ? `${Math.round(fps * value)} images par seconde` : `${value} fois plus d’images`;
        return;
      }
      const made = finishSize(spec, finish.record, value);
      result.textContent = made ? `${made.width} × ${made.height}` : `${value} fois plus grande`;
    };
    // (0.6.450) A size the card of this computer cannot make (SeedVR2 beyond its memory, finishRefusal): its factor
    // greyed, why under the pointer, on a click, and under the size, where it is read without a pointer.
    const refusals = (spec.key ? spec.choices : factor ? [factor] : []).map(value => finishRefusal(workflow, finish.record, value));
    head.append(node('span', 'studio-label', FINISH[finish.verb].line));
    if (spec.key && spec.choices.length > 1) {
      const chips = node('div', 'studio-finish-chips');
      chips.setAttribute('role', 'radiogroup');
      chips.setAttribute('aria-label', FINISH[finish.verb].line);
      for (const [at, value] of spec.choices.entries()) {
        const why = refusals[at],
          chosen = value === factor && !why,
          chip = button('studio-finish-chip' + (chosen ? ' is-on' : '') + (why ? ' is-off' : ''), '× ' + value, () => {
            if (why) return notice(why);
            etat.finishing.factor = value;
            render();
          });
        chip.setAttribute('role', 'radio');
        chip.setAttribute('aria-checked', String(chosen));
        chip.setAttribute('aria-label', why ? `× ${value}, indisponible. ${why}` : '× ' + value);
        if (why) {
          chip.setAttribute('aria-disabled', 'true');
          chip.title = why;
        }
        chip.disabled = locked();
        chips.append(chip);
      }
      head.append(chips);
    } else if (factor) head.append(node('span', 'studio-finish-factor', '× ' + factor));
    result.setAttribute('aria-live', 'polite');
    tell(factor);
    // The smallest of those refused: the larger ones are refused for the same reason. When none can be made, no size
    // is said as the one to come: the note names it, as the one that cannot be.
    const refused = refusals.find(Boolean);
    block.append(head, ...(refusals.every(Boolean) && refused ? [] : [result]));
    if (refused) {
      const note = node('p', 'studio-finish-note', refused);
      note.setAttribute('role', 'note');
      block.append(note);
    }
    return block;
  }
  /**
   * (0.6.256, captures A04 and B08) The page Agrandir (or Interpoler) of a take: in the page of its kind, the take on
   * the screen and in its case « À agrandir », the prompt greyed (it needs none), at the right the model and its
   * factor, « ▶ Agrandir » under the screen. Pressed again on its page, or its × pressed: left, as Prolonger is.
   */
  function finishTake(record, verb) {
    if (finishOn()?.verb === verb && etat.finishing.record.id === record.id) return leaveFinish();
    const kind = mediaOf(record);
    leaveLook();
    if (etat.mode !== kind) setMode(kind);
    // (0.6.260) A page of its own: one try, as after « Animer » (it kept « × 3 » and made three enlargements).
    etat.tries = 1;
    etat.extending = null;
    etat.refilmId = null;
    etat.finishing = { verb, record, workflow: null, factor: null };
    kept[kind] = record;
    etat.failure = '';
    etat.pieceOpen = null;
    render();
    $('studio-view')?.scrollTo?.({ top: 0, behavior: 'smooth' });
  }
  /** (0.6.256) The page Agrandir or Interpoler left: the page of its kind as it was, the take still on the screen. */
  function leaveFinish() {
    etat.finishing = null;
    render();
  }
  /** (0.6.256) The factor sent with the model of the page: the one chosen, or the one it starts from. */
  function finishFactor(workflow) {
    const spec = workflow?.finish;
    if (!spec?.key) return null;
    const wanted = spec.choices.includes(etat.finishing?.factor) ? etat.finishing.factor : spec.standard,
      // (0.6.450) Not one the card of this computer cannot make while it can make another: × 2 where × 4 is
      // beyond it. When none can be made, the one wanted stays, greyed, and nothing is made (finishHeld).
      can = value => !etat.finishing?.record || !finishRefusal(workflow, etat.finishing.record, value);
    return can(wanted) ? wanted : (spec.choices.find(can) ?? wanted);
  }
  /**
   * (0.6.261) The size a factor gives the take of the page, as its engine makes it: held by the largest side the
   * model makes (Real-ESRGAN for a clip: 3840; SeedVR2: 8192), each side then reduced as the engine rounds it
   * (Python: a half to the even): an even one for Real-ESRGAN, at least 16. Null when the size of the take is
   * not known.
   */
  function finishSize(spec, record, value) {
    const source = sizeOfRecord(record);
    if (!source || !value) return null;
    const wide = source.width * value,
      high = source.height * value,
      largest = Math.max(wide, high);
    if (!(spec.maxSide && largest > spec.maxSide)) return { width: Math.round(wide), height: Math.round(high) };
    const ratio = spec.maxSide / largest,
      side = length => (spec.even ? Math.max(2, roundHalfEven((length * ratio) / 2) * 2) : Math.max(16, roundHalfEven(length * ratio)));
    return { width: side(wide), height: side(high) };
  }
  /**
   * (0.6.450) Why the card of this computer cannot make the take that many times larger with this model: more
   * pixels than its memory holds (`maxPixels`, which the engine says from the memory of the card: SeedVR2, 5120 ×
   * 5120 made and 6144 × 6144 not on 12 Go, 26/11). '' when it can, and when nothing says it cannot.
   */
  function finishRefusal(workflow, record, value) {
    const spec = workflow?.finish,
      made = spec && Number.isFinite(spec.maxPixels) ? finishSize(spec, record, value) : null;
    if (!made || made.width * made.height <= spec.maxPixels) return '';
    return `× ${value} donnerait ${made.width} × ${made.height} : c’est trop pour la mémoire de la carte graphique de cet ordinateur.`;
  }
  /** (0.6.450) Why the page Agrandir makes nothing here: the factor it would send is beyond the card. */
  function finishHeld(workflow) {
    const finish = finishOn(),
      spec = workflow?.finish;
    return finish && spec ? finishRefusal(workflow, finish.record, spec.key ? finishFactor(workflow) : spec.factor) : '';
  }
  return { finishPiece, finishBlock, finishTake, finishFactor, finishHeld };
}
