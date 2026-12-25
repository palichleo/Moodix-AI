/**
 * Le format et la taille choisis sous l’écran, et le cadre dont on tire le coin.
 */
import { FORMATS, nearestFormat, resolutionChoices, sizeLabel, sizeTag } from '../../formats.mjs';
import * as cloudStudio from '../../studio-cloud.mjs';
import { cadreDuFormat } from '../format.mjs';
import { promptless } from '../mots.mjs';
import { longer, sizeChoices, sizeKey } from '../valeurs.mjs';

export function formatEtTaille(studio) {
  const {
    etat, node, futureFrame, locked, drafts, clipSize, imageSuivie, sizing, shownSizes, current, render, reshape,
    screenShape, finishOn, refilming, keptShape, select, aiTarget, resolutionSpec,
  } = studio;
  // Le format et la taille, sous l'écran : un bouton, et le cadre dont on tire le coin (studio/format.mjs). Fait une fois,
  // remis dans la barre à chaque dessin : il reste ouvert, le clavier dedans, pendant qu'on y choisit.
  const shapePicker = cadreDuFormat({
    onPick: (format, size, how) => pickShape(format, size, how),
    onFormat: format => pickShapeFormat(format),
    onVise: ratio => {
      etat.aimedRatio = ratio;
      futureFrame();
    },
  });
  /**
   * (0.6.867) What the button of the format shows (public/studio/format.mjs): the eight formats, those the model does not make
   * greyed with why; the sizes of each, as « Résolution » lists them (shownSizes: those it does not make greyed with
   * why); what is chosen. A take of the bobine set here: those of the bobine. A CLOUD model: its one resolution.
   */
  function shapeModel(workflow) {
    const tip = 'Dimensions de la prochaine génération',
      busy = locked() ? 'Une création est en cours.' : '';
    if (etat.bound && !etat.bound.sound) {
      const shape = studio.montage.reelShape();
      if (!shape) return null;
      return {
        tip: 'Dimensions de la bobine',
        label: 'Format et résolution de la bobine',
        formats: FORMATS.map(format => ({ id: format.id, ratio: format.ratio, off: '' })),
        format: shape.format,
        size: { width: shape.width, height: shape.height },
        sizes: id => studio.montage.reelSizes(id),
        held: shape.held || busy,
      };
    }
    if (!workflow || etat.mode === 'audio' || promptless(etat.mode)) return null;
    const draft = drafts[etat.mode],
      held = shapeHeld(workflow),
      started = !held && etat.mode === 'video' && studio.animatedStart() ? 'Le format suit l’image de début.' : '',
      clip = etat.extending ? clipSize() : null,
      known = clip?.width > 0 && clip?.height > 0,
      suivie = known ? clip : imageSuivie(),
      format = suivie
        ? (nearestFormat(suivie.width, suivie.height)?.id ?? null)
        : (draft.format ?? drafts.video.format ?? drafts.image.format ?? null),
      available = held ? [] : sizing(workflow).formats.map(item => item.id),
      name = workflow.name ?? 'Ce modèle',
      formats = FORMATS.map(item => ({
        id: item.id,
        ratio: item.ratio,
        off: available.includes(item.id) ? '' : `${name} ne fait pas le format ${item.id}.`,
      })),
      base = { tip, label: 'Format et résolution', formats, format };
    if (workflow.cloud) {
      const fixed = { fixed: true, label: workflow.cloud.resolution ?? 'Auto' };
      return { ...base, size: fixed, sizeText: fixed.label, sizes: () => [fixed], held: held || started || busy };
    }
    const sizeText = known ? sizeKey(clip) : held ? '' : draft.size,
      [width, height] = /^\d+x\d+$/.test(sizeText ?? '') ? sizeText.split('x').map(Number) : [];
    return {
      ...base,
      size: width ? { width, height } : null,
      sizeText: width ? sizeLabel({ width, height }) : 'Auto',
      sizes: id => (held ? [] : shownSizes(workflow, id, id === draft.format ? draft.size : null)),
      held: held || started || busy,
    };
  }
  /**
   * (0.6.867) A size chosen in the button of the format, in its format: as « Résolution » chose it (resolutionMenu), the format
   * with it when it is another (chooseFormat, with this size). `live`: the point is being dragged; only the screen follows
   * (its frame eases to the new shape), the Studio is drawn again when it is let go.
   */
  function pickShape(formatId, size, { live = false } = {}) {
    const workflow = current();
    if (etat.bound && !etat.bound.sound) {
      if (!live) {
        studio.montage.setReelShape(formatId, sizeKey(size));
        render();
      }
      return;
    }
    if (!workflow || locked() || (etat.mode === 'video' && studio.animatedStart())) return live ? undefined : render();
    const draft = drafts[etat.mode];
    if (workflow.cloud || size?.fixed) {
      if (!live && formatId !== draft.format) chooseFormat(workflow, formatId);
      return;
    }
    const key = sizeKey(size);
    Object.assign(draft, { format: formatId, formatChosen: true, size: key, resolution: size.step ?? null });
    if (!size.step) draft.sized = key;
    if (!live) return render();
    const page = globalThis.document,
      frame = page?.querySelector?.('#studio-view .studio-frame');
    if (frame) reshape(frame, screenShape(), page.querySelector('#studio-view .studio-frame-over'));
  }
  /** (0.6.867) A format alone chosen in the button of the format (its silhouette, ↑ ↓): its resolution kept (chooseFormat). */
  function pickShapeFormat(id) {
    if (etat.bound && !etat.bound.sound) {
      studio.montage.setReelFormat(id);
      return render();
    }
    const workflow = current();
    if (workflow) chooseFormat(workflow, id);
  }
  function toggleScreenFull() {
    const page = globalThis.document,
      block = page?.querySelector?.('#studio-view .studio-block.is-preview');
    if (!block) return;
    if (page.fullscreenElement) void page.exitFullscreen?.().catch?.(() => {});
    else void block.requestFullscreen?.().catch?.(() => {});
  }
  /** (0.6.600) Why the format and the resolution of the bar are greyed now; '' when they can be chosen. */
  function shapeHeld(workflow) {
    if (etat.mode === 'audio') return 'Un son n’a ni format ni résolution.';
    if (promptless(etat.mode)) return 'Un objet 3D n’a ni format ni résolution.';
    const finish = finishOn();
    if (finish) return 'Elle garde le format et la taille de sa prise.';
    if (refilming()) return 'Elle garde le format de sa vidéo : sa taille se choisit dans les réglages.';
    if (etat.extending) return keptShape();
    if (workflow?.cloud) return cloudStudio.cloudShapeHeld(workflow);
    if (!workflow?.limits) return `${workflow?.name ?? 'Ce modèle'} garde le format et la taille de l’image donnée.`;
    return '';
  }
  /** (0.6.600) The format of the bar: « 16:9 ⌄ », one of our lists of glass, the formats the model makes. */
  function formatMenu(workflow) {
    const draft = drafts[etat.mode],
      held = shapeHeld(workflow),
      // (0.6.256, capture A07) After « Animer », the format is the one of its picture: greyed, why said.
      started = !held && etat.mode === 'video' && studio.animatedStart() ? 'Le format suit l’image de début.' : '',
      clip = etat.extending ? clipSize() : null,
      shown =
        clip?.width > 0 && clip?.height > 0
          ? (nearestFormat(clip.width, clip.height)?.id ?? '')
          : (draft.format ?? drafts.video.format ?? drafts.image.format ?? '16:9'),
      available = held ? [shown].filter(Boolean) : sizing(workflow).formats.map(format => format.id),
      // (0.6.866, repris du travail de GPT du 10/12, sa règle « griser, pas cacher ») Every format, those the model
      // does not make greyed with why; held, only the one it keeps.
      listed = held ? available : FORMATS.map(format => format.id),
      menu = select(listed.map(id => [id, id]), shown, id => {
        if (available.includes(id)) chooseFormat(workflow, id);
        else render();
      });
    menu.className = 'studio-bar-format';
    menu.setAttribute('aria-label', 'Format');
    for (const option of menu.options ?? []) {
      const off = !available.includes(option.value);
      option.disabled = off;
      option.title = off
        ? `${workflow?.name ?? 'Ce modèle'} ne fait pas le format ${option.value}.`
        : (FORMATS.find(item => item.id === option.value)?.label ?? '');
    }
    menu.disabled = locked() || Boolean(held || started);
    if (held || started) menu.title = held || started;
    aiTarget(menu, 'ratio');
    return menu;
  }
  /**
   * The resolution bar lists every size from smallest to largest, with its label and exact dimensions.
   * Unavailable choices stay disabled with their reason.
   */
  function resolutionMenu(workflow) {
    if (workflow?.cloud && !etat.extending) return cloudStudio.cloudResolutionMenu(workflow, node);
    const draft = drafts[etat.mode],
      held = shapeHeld(workflow),
      kind = workflow?.media ?? etat.mode,
      clip = etat.extending ? clipSize() : null,
      sizeText = clip ? (clip.width > 0 && clip.height > 0 ? sizeKey(clip) : '') : draft.size,
      [width, height] = /^\d+x\d+$/.test(sizeText ?? '') ? sizeText.split('x').map(Number) : [],
      format = held ? null : (FORMATS.find(item => item.id === draft.format) ?? null),
      steps = format ? resolutionChoices(format, resolutionSpec(workflow)) : [],
      lit = steps.find(step => step.width === width && step.height === height)?.id ?? null,
      menu = node('select', 'studio-bar-size');
    menu.setAttribute('aria-label', 'Résolution');
    if (held || !format) {
      // (0.6.865) Its pixels, as everywhere; « Auto » when the size is not known yet (the image given decides it).
      menu.add(new Option(width ? sizeLabel({ width, height }) : 'Auto', 'held'));
      menu.disabled = true;
      menu.title = held || 'Choisissez d’abord un format.';
      return menu;
    }
    // (0.6.865, his word of 10/12) Each line its pixels (« 1280 × 720 »), the usual name of a video size in its note
    // (« 720p »), the same in the Bobine (montage.mjs sayResolution). A named step the format has no size for (21:9 at
    // 480p on a list) is no line: a line without pixels said nothing one could choose.
    const extra = shownSizes(workflow, format.id).filter(
      item => !steps.some(step => step.width === item.width && step.height === item.height),
    );
    const area = item => item.width * item.height;
    for (const item of [...steps.filter(step => step.width), ...extra].sort((a, b) => area(a) - area(b))) {
      const value = item.id ? 'step:' + item.id : 'size:' + sizeKey(item),
        sized = sizeLabel(item),
        option = new Option(sized, value);
      option.dataset.note = sizeTag(item, kind);
      if (item.off) {
        option.disabled = true;
        option.title = item.off;
      } else if (longer(item, kind)) option.title = 'Plus long à générer';
      menu.add(option);
    }
    menu.value = lit ? 'step:' + lit : width ? 'size:' + sizeKey({ width, height }) : (menu.options[0]?.value ?? '');
    menu.onchange = () => {
      const value = menu.value;
      if (locked()) return render();
      if (value.startsWith('step:')) {
        const step = steps.find(item => item.id === value.slice(5));
        if (!step || step.off) return render();
        Object.assign(draft, { size: sizeKey(step), resolution: step.id });
      } else {
        const item = shownSizes(workflow, format.id).find(size => 'size:' + sizeKey(size) === value);
        if (!item || item.off) return render();
        Object.assign(draft, { size: sizeKey(item), resolution: item.step, sized: sizeKey(item) });
      }
      render();
    };
    menu.disabled = locked();
    // (0.6.820) Its exact size in its bubble: what « 720p » stands for, and a size the narrowest bar cuts, whole.
    if (width) menu.title = `Résolution · ${width} × ${height}`;
    aiTarget(menu, 'size');
    return menu;
  }
  /**
   * The format chosen for what will be made (the chips of before and the list of the bar): the resolution stays
   * (maquette « format et résolution », 30/11), the named one chosen by hand at its size in the new format; a size of «
   * ··· » chosen
   * by hand keeps its points. Nothing chosen by hand: the size of the list nearest the model's own (sizing).
   */
  function chooseFormat(workflow, id) {
    const draft = drafts[etat.mode];
    // (0.6.320) Nor while a creation runs, whatever is still on screen.
    if (locked() || (etat.mode === 'video' && studio.animatedStart())) return render();
    const kept = draft.resolution,
      own = !kept && draft.sized && draft.sized === draft.size ? draft.size.split('x').map(Number) : null,
      near = own ? sizeChoices(workflow, id, own[0] * own[1]).nearest : null,
      size = near ? sizeKey(near) : null;
    Object.assign(draft, { format: id, size, formatChosen: true, resolution: kept, sized: size });
    render();
  }
  return { shapePicker, shapeModel, toggleScreenFull, formatMenu, resolutionMenu, chooseFormat };
}
