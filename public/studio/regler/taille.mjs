/**
 * Le format et la taille : ceux d’un modèle, ceux de l’image de départ.
 */
import {
  formatOf, FORMATS, nearestFormat, resolutionChoices, sizeLabel, sizesFor, sizesShown,
} from '../../formats.mjs';
import * as cloudStudio from '../../studio-cloud.mjs';
import { madeSize, sizeChoices, sizeKey } from '../valeurs.mjs';

export function taille(studio) {
  const { etat, drafts } = studio;
  /** A video takes the format of the image it starts from, unless the user chose one. */
  function followFormat(role) {
    const draft = drafts[etat.mode],
      image = draft.inputs[role]?.[0];
    if (etat.mode !== 'video' || role !== 'start_image' || !image?.width || draft.formatChosen) return;
    const format = formatOf(image.width, image.height);
    if (format) Object.assign(draft, { format: format.id, size: null });
  }
  /**
   * (0.6.102) The size a workflow starts from, in its format: its draft's, the size it fixes, that of
   * the version it fixes (« Vidéo finale »).
   */
  function startSize(workflow, draft) {
    const base = workflow.size,
      format = base?.width > 0 && base?.height > 0 ? nearestFormat(base.width, base.height) : null;
    Object.assign(draft, { format: format?.id ?? null, size: format ? sizeKey(base) : null, formatChosen: false });
    // (0.6.518) No named resolution in hand: the size it starts from is its own, exactly as before (768 × 448 for
    // Wan 2.2, measured at it), its cran lit only when it is that cran's size (resolutionMenu).
    draft.resolution = null;
  }
  /** (0.6.518) What the named resolutions and « ··· » of a model are computed with (public/formats.mjs). */
  const resolutionSpec = workflow => ({
    limits: workflow.limits ?? {},
    family: workflow.family,
    media: workflow.media ?? etat.mode,
    name: workflow.name,
  });
  /**
   * (0.6.518) The sizes of « ··· » for a model in a format, those it makes and those it does not (`off`), with the size
   * in hand when it is none of them (of a take, of a proposal): shown as it is, among the others by its points.
   */
  function shownSizes(workflow, formatId, size = drafts[etat.mode].size) {
    const list = sizesShown(FORMATS.find(item => item.id === formatId), resolutionSpec(workflow)),
      base = workflow.size,
      // The size the model starts from, in its format, is one of them too, whatever cran took its place (768 × 448
      // of Wan 2.2 beside its 480p of 848 × 480): one can always go back to it.
      own = base?.width > 0 && nearestFormat(base.width, base.height)?.id === formatId ? sizeKey(base) : null;
    for (const key of [size, own]) {
      if (!/^\d+x\d+$/.test(key ?? '') || list.some(item => sizeKey(item) === key)) continue;
      const [width, height] = key.split('x').map(Number),
        larger = list.findIndex(item => item.width * item.height > width * height),
        // (0.6.931) The size in hand, out of the lists of the model: the button of the format leaves it out of its scale, which
        // moves with the model only.
        outside = key === own ? {} : { outside: true };
      list.splice(larger < 0 ? list.length : larger, 0, { width, height, step: null, off: '', ...outside });
    }
    return list;
  }
  /**
   * (0.6.518) The size of the named resolution `wanted` for a model in a format: its own when the model makes it, else
   * the nearest one it makes (Wan 2.2 asked 1080p: 720p, the other greyed with why). Null when it makes none.
   */
  function resolutionSizeFor(workflow, formatId, wanted) {
    const steps = resolutionChoices(FORMATS.find(item => item.id === formatId), resolutionSpec(workflow)),
      at = steps.findIndex(step => step.id === wanted);
    if (at < 0) return null;
    const made = steps.map((step, index) => ({ step, index })).filter(({ step }) => !step.off && step.width);
    if (!made.length) return null;
    const best = made.reduce((near, item) => (Math.abs(item.index - at) < Math.abs(near.index - at) ? item : near));
    return { width: best.step.width, height: best.step.height };
  }
  /** The formats a workflow offers, with the draft settled on one of them and on a size it makes there. */
  function sizing(workflow) {
    if (workflow?.cloud) return cloudStudio.cloudSizing(workflow, drafts[etat.mode]);
    const draft = drafts[etat.mode],
      formats = FORMATS.filter(format => sizesFor(format, workflow.limits, workflow.family).length),
      base = workflow.size ?? { width: 1024, height: 1024 };
    if (!formats.some(format => format.id === draft.format)) {
      draft.format = (formatOf(base.width, base.height) ?? formats[0])?.id ?? null;
      // (0.6.102) Nothing chosen yet: the size the workflow starts from, as it is (a size « Fixe »,
      // the size of the version it fixes), not only the nearest one of the list.
      if (!draft.size && draft.format && nearestFormat(base.width, base.height)?.id === draft.format)
        draft.size = sizeKey(base);
    }
    const proposed = etat.proposal?.mode === etat.mode && etat.proposal.values?.size === draft.size;
    // (0.6.518) A named resolution chosen by hand is kept across a format and a model: its size for them (the defect
    // seen on 30/11: 1920 × 1088, then 9:16, gave back 448 × 768, the draft of MiniMax H3). Not over a proposal shown.
    const wanted = !proposed && draft.resolution ? resolutionSizeFor(workflow, draft.format, draft.resolution) : null;
    if (wanted) draft.size = sizeKey(wanted);
    // A size a take or a proposal was made at stays, outside the list too, while the model makes it
    // in the format in hand (0.6.92): replaced by the size of the list nearest to the model's own,
    // the Studio showed 1344 × 768 beside a take of 1920 × 1080 asked in the Chat. (The same for a
    // take of the Chat being made, its settings shown: showRequest, 0.6.96.) (0.6.518) No cran chosen by hand: as
    // before it, to the size each model starts from (768 × 448 for Wan 2.2, measured at it).
    else if (!proposed && !madeSize(workflow, draft)) {
      const { sizes: listed, nearest } = sizeChoices(workflow, draft.format, base.width * base.height);
      if (!listed.some(size => sizeKey(size) === draft.size)) draft.size = nearest ? sizeKey(nearest) : null;
    }
    return { formats };
  }
  /** Draft or final, from the size: a large picture is a final, a small one a draft. */
  function stageOf(workflow, size = drafts[etat.mode].size) {
    if (!workflow?.stages || !size) return null;
    const [width, height] = size.split('x').map(Number),
      small = workflow.size ? workflow.size.width * workflow.size.height : 0;
    return width * height > small * 1.5 ? 'final' : 'draft';
  }
  /** (0.6.518) The size of the clip continued (its file, else what made it); its sides undefined when unknown. */
  function clipSize() {
    const output = etat.extending?.outputs?.[0] ?? {},
      made = etat.extending?.parameters ?? {};
    return { width: output.width ?? made.width, height: output.height ?? made.height };
  }
  /**
   * (0.6.518) Why a continuation shows its format and its resolution greyed, with what they are: « Une suite garde le
   * format et la taille de sa vidéo : 16:9 · 720p · 1344 × 768. » (maquette « format et résolution », capture 4a).
   */
  function keptShape() {
    const clip = clipSize(),
      known = clip.width > 0 && clip.height > 0,
      parts = known ? [nearestFormat(clip.width, clip.height)?.id, sizeLabel(clip)] : [];
    const said = parts.filter(Boolean).join(' · ');
    return 'Une suite garde le format et la taille de sa vidéo' + (said ? ' : ' + said + '.' : '.');
  }
  return {
    followFormat, startSize, resolutionSpec, shownSizes, resolutionSizeFor, sizing, stageOf, clipSize, keptShape,
  };
}
