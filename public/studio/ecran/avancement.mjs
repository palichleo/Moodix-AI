/**
 * La création qui se fait : son étape, son temps, la barre qui se remplit.
 */
import { elapsedClock } from '../../generation-time.mjs';
import { vif } from '../../vivant/vif.mjs';
import { imageDeDepart } from '../encours.mjs';
import { BUSY_HERE } from '../mots.mjs';

export function avancement(studio) {
  const {
    etat, $, api, node, stopTurn, file, enCours, button, montage, away, litShown, screenMode, underWay, drafts,
  } = studio;
  let timed = null;
  function stop() {
    if (!etat.working) return;
    if (etat.working.external) return stopTurn();
    // (Dans la file, elle s'y coupe elle-même et la suivante part ; pas encore, sa proposition est rendue.)
    etat.working.controller.abort();
    if (etat.working.requestId && !etat.working.queued) api('tools/cancel', { requestId: etat.working.requestId }).catch(() => {});
  }
  const elapsed = elapsedClock(text => {
    if (!etat.working || timed !== etat.working) return elapsed.stop();
    etat.working.time = text;
    if (etat.elapsedNode) etat.elapsedNode.textContent = text;
    // (0.6.200) In the bubble of its line too, second after second (workTip).
    if (etat.advance) etat.advance.row.title = workTip();
    // (0.6.182) A take of the Bobine: said there too, beside the step, second after second.
    etat.working.tell?.();
  });
  function timeWork(time) {
    if (!etat.working) return;
    if (timed !== etat.working) {
      elapsed.reset();
      timed = etat.working;
    }
    elapsed.update(time);
  }
  /**
   * (0.6.200) The bubble of « Générer » while a take is made: the words of the line of its step, and its time
   * (« Génération · 5/8 · 1 min 12 s »). It said « Générer (Ctrl+Entrée) » under « EN COURS · 40 % » (check of
   * 21/11, overload, problem 3). A take of the Chat followed here keeps why nothing else is made (0.6.96).
   */
  const workTip = () => (etat.working.chat ? BUSY_HERE : [etat.working.label, etat.working.time].filter(Boolean).join(' · '));
  /** Updates the button and the screen alone: the form keeps its focus while a generation runs. */
  /** Où en est la création, en un mot : « 46 % », « 1/3 · 46 % » pour plusieurs versions, son étape tant qu'elle ne compte pas. */
  function advanceWord() {
    const { series, fraction, label } = etat.working,
      done = Number.isFinite(fraction) ? `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)} %` : label || 'En cours…';
    return [series ? `${series.at}/${series.total}` : '', done].filter(Boolean).join(' · ');
  }
  /** La ligne au-dessus de « Créer ensuite » : le filet de métal, où elle en est, et un carré pour l'arrêter. */
  function advanceRow() {
    const row = node('div', 'studio-avance'),
      word = node('span', 'studio-avance-mot', advanceWord()),
      halt = button('studio-stop', '', stop, 'stop'),
      words = file?.attendent().length ? 'Arrêter la création : la suivante part' : 'Arrêter la création';
    row.setAttribute('role', 'progressbar');
    row.setAttribute('aria-label', 'Création en cours');
    row.setAttribute('aria-valuemin', '0');
    row.setAttribute('aria-valuemax', '100');
    row.title = workTip();
    halt.setAttribute('aria-label', words);
    halt.title = words;
    const rail = node('span', 'studio-avance-rail'),
      done = node('span', 'studio-avance-fait');
    done.style.width = etat.advanceAt;
    if (typeof globalThis.matchMedia === 'function') done.append(vif('filet'));
    rail.append(done);
    etat.advance = { row, word, done };
    row.append(rail, word);
    // (0.6.600, lot 4) The takes to create of the bobine made in a row: « Pause » (after this one) beside « Arrêter ».
    const series = etat.bound ? montage.series() : null;
    if (series?.stage === 'running' && series.total > 1) {
      const pause = button('studio-stop studio-pause', '', () => montage.pauseSeries(), 'pause');
      pause.setAttribute('aria-label', 'Pause : après cette prise');
      pause.title = 'Pause : après cette prise';
      row.append(pause);
    }
    row.append(halt);
    return row;
  }
  function progress() {
    if (!etat.working) return;
    if (etat.working.preview) etat.seenPreview = etat.working.preview;
    montage.comingChanged?.();
    // Held by another conversation than the one shown (0.6.81): the page shows that it is, not the take.
    if (away()) return;
    const line = $('studio-progress');
    const known = Number.isFinite(etat.working.fraction) && etat.working.fraction !== null,
      percent = known ? Math.round(Math.min(1, Math.max(0, etat.working.fraction)) * 100) : null;
    if (etat.advance) {
      etat.advance.word.textContent = advanceWord();
      etat.advance.row.setAttribute('aria-valuenow', known ? String(percent) : '');
      etat.advance.row.title = workTip();
      etat.advance.done.style.width = etat.advanceAt = (known ? percent : 0) + '%';
    }
    if (line) {
      // (0.6.540) Not over the summary of Moodix AI, said in its place while its take is made (render).
      line.hidden = Boolean(litShown()?.explain);
      line.textContent = etat.working.label || '';
      // (Its time stays beside it: the words of the step change, not the count.)
      if (etat.elapsedNode) line.append(etat.elapsedNode);
    }
    // A sound lights its bars as it goes.
    const bars = document.querySelectorAll?.('#studio-view .studio-bars span') ?? [];
    bars.forEach((bar, index) => bar.classList.toggle('is-lit', known && index < (percent * bars.length) / 100));
    const frame = document.querySelector?.('#studio-view .studio-frame');
    if (!frame || screenMode() === 'audio' || frame.classList?.contains?.('is-finishing')) return;
    if (etat.flux?.of !== etat.working) {
      etat.flux?.arreter();
      etat.flux = Object.assign(enCours({ depart: workingStart() ?? '' }), { of: etat.working });
    }
    etat.flux.poser(frame);
    etat.flux.dire({ fraction: known ? etat.working.fraction : null, mot: etat.working.label, apercu: etat.working.preview });
  }
  // Les entrées de la demande en cours, même pendant l'écriture de la suivante.
  function workingStart() {
    const asked = underWay()?.draft ?? drafts[etat.mode];
    return imageDeDepart(Object.entries(asked.inputs).flatMap(([role, items]) =>
      (items ?? []).filter(Boolean).map(item => ({ role, preview: item.preview })),
    ));
  }
  /** Said to screen readers as Moodix AI sets the Studio. */
  function status(on) {
    const live = $('live-status');
    if (live && on) live.textContent = 'Moodix AI règle le Studio.';
  }
  return { stop, elapsed, timeWork, advanceRow, progress, workingStart, status };
}
