/**
 * (0.6.137) What the page and the server both know of a montage (lib/montages.mjs keeps it, public/
 * montage.mjs shows it): its sizes, its length, and what a hand does to it on the timeline. Every
 * change returns a new montage; none is made in place. The server checks what it is sent in any case.
 */
import { FORMATS, RESOLUTIONS, nearestFormat, nearestSize, resolutionIn } from './formats.mjs';
import { takeSeconds as lengthOf } from './take-length.mjs';
import { layoutOf } from './layout-boxes.mjs';

/** Frames a second of a film. LTX 2.5 and MiniMax H3 draw 24; a take at another rate is brought to it. */
export const MONTAGE_RATES = Object.freeze([24]);
export const MONTAGE_LIMITS = Object.freeze({ plans: 200, sounds: 64, name: 80, shortest: 0.1, longest: 600 });
/** How long an image is shown when it is laid on the timeline, and a take whose length is not known. */
export const STILL_SECONDS = 3;

const round = value => Math.round(value * 1000) / 1000;
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/** The sizes a film of this format may have: those of the format, from 512 px wide or high. */
export function montageSizes(format) {
  const found = FORMATS.find(item => item.id === format);
  return found ? found.sizes.filter(size => Math.max(size.width, size.height) >= 512) : [];
}
/** The usual size of a format: about a million points (1344 x 768 for 16:9, 1024 x 1024 for a square). */
export function usualSize(format) {
  const sizes = montageSizes(format),
    points = size => Math.abs(size.width * size.height - 1344 * 768);
  return sizes.length ? sizes.reduce((best, item) => (points(item) < points(best) ? item : best)) : null;
}
/**
 * (0.6.519, maquette « format et résolution » of 30/11, variant A) The named resolutions of a bobine in its format,
 * 480p · 720p · 1080p, each the size of its list nearest to it (the server takes no other: lib/montages.mjs). One its
 * list has nothing near (21:9 has neither 480p nor 1080p) is greyed with why, never computed: it would be refused.
 */
export function montageResolutions(format) {
  const sizes = montageSizes(format);
  return RESOLUTIONS.video.map(({ id }) => {
    const size = resolutionIn(id, sizes, 'video');
    if (size) return { id, ...size, off: '' };
    return { id, width: 0, height: 0, off: `Pas de ${id} en ${format} dans une bobine.` };
  });
}
/** (0.6.519) The named resolution of a bobine ('720p'), null when its size is none of them (a bobine of before). */
export function montageResolution(montage) {
  const size = ({ width, height }) => width === montage.width && height === montage.height;
  return montageResolutions(montage.format).find(size)?.id ?? null;
}
/**
 * (0.6.519) The size of a bobine in another format, its resolution kept (720p in 16:9, 720p in 9:16): the one of the
 * same name, else the nearest by points (its own size, or 480p in 21:9, that has none).
 */
export function montageSizeIn(montage, format, refuse = null) {
  const named = montageResolution(montage),
    sizes = montageSizes(format),
    kept = named ? resolutionIn(named, sizes, 'video') : null,
    size = kept ?? (sizes.length ? nearestSize(sizes, montage.width * montage.height) : null) ?? usualSize(format);
  // (0.6.865) A size the models of its takes to create do not make (Wan 2.2 in 1344 × 768): the largest they make
  // under it, else the smallest they make, else that one (every one refused: the card of the take says why).
  if (!refuse || !size || !refuse(size)) return size;
  const allowed = sizes.filter(item => !refuse(item)),
    points = item => item.width * item.height,
    under = allowed.filter(item => points(item) <= points(size));
  return under.at(-1) ?? allowed[0] ?? size;
}
/**
 * (0.6.865, his word of 10/12: « dans la bobine je peux choisir que trois résolutions ») Every size a bobine may have in
 * its format (montageSizes: 512 × 288 to 1920 × 1088 in 16:9), not three named ones: those the Studio offers the same
 * models, from the same list (public/formats.mjs). `refuse(size)`: why a model of its takes to create does not make that
 * size, '' when they all do (lib/montages.mjs takes no other size). `{ width, height, off }`, smallest first.
 */
export function montageSizeChoices(format, refuse = () => '') {
  return montageSizes(format).map(({ width, height }) => ({ width, height, off: refuse({ width, height }) || '' }));
}
/**
 * (0.6.519, question 3 of the maquette) Whether the size of a bobine is fixed: once a video is laid on it, made or
 * taken from « Prises ». Its images and its takes to create leave it free (these are made at the size of the bobine).
 */
export const sizeHeld = montage => (montage?.plans ?? []).some(plan => plan.kind === 'video' && !isTodo(plan));
/**
 * (0.6.519, question 4 of the maquette) The format and the size a bobine takes from a video of `width` × `height`: its
 * format (the nearest by its ratio), then the size of that format nearest to it by points (1280 × 720 of Wan 2.2 is
 * 1344 × 768 in a bobine). Null for a video without a size.
 */
export function montageShapeOf(width, height) {
  const format = width > 0 && height > 0 ? nearestFormat(width, height)?.id : null,
    sizes = format ? montageSizes(format) : [];
  if (!sizes.length) return null;
  const size = nearestSize(sizes, width * height);
  return { format, width: size.width, height: size.height };
}

// ------------------------------------------------------------------ the instants (0.6.149)
/**
 * (0.6.149, La Bobine, lot 2) Each plan is at its instant of the bobine (`at`, in seconds), in the order
 * of the list, none over the one before it; between two of them there may be a hole, black in the
 * film (« Elle reste où on l'a dessinée, sans se coller à la fin : le trou d'avant reste »). What
 * touches a plan follows it: a plan made shorter or longer takes with it those glued after it, a
 * plan taken out leaves them where it was; what is pushed is pushed only as far as it must be.
 */
const NEAR = 0.002;
const long = plan => plan.to - plan.from;
const endOf = plan => round(plan.at + long(plan));
/** Plans in their order, none over the one before it: what overlaps is pushed later, nothing else moves. */
function settled(plans) {
  let end = 0;
  return plans.map(plan => {
    const at = round(Math.max(Number.isFinite(plan.at) ? plan.at : end, end));
    end = round(at + long(plan));
    return at === plan.at ? plan : { ...plan, at };
  });
}
/** Whether the plan at `index` touches what is before it (the one before, or the start of the bobine). */
const gluedBefore = (plans, index) => (index ? Math.abs(plans[index].at - endOf(plans[index - 1])) < NEAR : plans[0].at < NEAR);
/** The plans right after the one at `index` that touch it, each touching the one before it. */
function gluedAfter(plans, index) {
  const chain = [];
  for (let at = index + 1; at < plans.length && Math.abs(plans[at].at - endOf(plans[at - 1])) < NEAR; at++) chain.push(at);
  return chain;
}
const moved = (plans, indices, delta) =>
  delta ? plans.map((plan, at) => (indices.includes(at) ? { ...plan, at: round(Math.max(0, plan.at + delta)) } : plan)) : plans;
/**
 * (0.6.438) The sounds of `montage` once its plans are `plans`. A sound stays with the take it starts under, as far
 * from its start, whatever moves that take while the hand leaves the sound: a take laid before it, made longer or
 * shorter, dragged, taken out. (It stayed where it was: a door shut on a cut was 3 s early once a take of 3 s was
 * laid first.) One right on a cut is the take's that starts there; one in a hole or after the end stays. Its own take
 * taken out, a sound keeps its instant, over what comes back there, but never after the end of the film.
 * `renamed`: a take now under another id (the first part of a take made in parts).
 */
function soundsAfter({ plans: before, sounds }, plans, renamed = {}) {
  if (!sounds.length || !before.length) return sounds;
  const now = new Map(plans.map(plan => [plan.id, plan])),
    end = plans.length ? endOf(plans.at(-1)) : 0;
  let changed = false;
  const next = sounds.map(sound => {
    const under = before.find(plan => plan.at <= sound.at + 1e-9 && sound.at + 1e-9 < endOf(plan));
    if (!under) return sound;
    const kept = now.get(renamed[under.id] ?? under.id),
      at = round(kept ? sound.at + kept.at - under.at : Math.min(sound.at, end));
    if (at === sound.at) return sound;
    changed = true;
    return { ...sound, at };
  });
  return changed ? next : sounds;
}
/** (0.6.438) `montage` (its plans as they were) with `plans` instead, and its sounds where they now go. */
const withPlans = (montage, plans, renamed) =>
  montage.sounds ? { ...montage, plans, sounds: soundsAfter(montage, plans, renamed) } : { ...montage, plans };
/**
 * (0.6.438) `montage`, its takes moved by a hand from `pressed` (the bobine as the hand found it), with the sounds of
 * `pressed` where those takes now have them. An edge pulls the takes a little at each move of the pointer: read each
 * time on the move before, a sound on the end of a take cut away went to the take under it then, and followed that
 * one when the edge was pulled back.
 */
export function withSoundsFrom(pressed, montage) {
  const sounds = soundsAfter(placed(pressed), montage.plans);
  return JSON.stringify(sounds) === JSON.stringify(montage.sounds) ? montage : { ...montage, sounds };
}

/**
 * `montage` with each plan at its instant. A bobine kept before 0.6.149 had none: its plans followed
 * one another, and a plan to make without a start photo right after a video or another plan to make
 * went on from it. They are laid end to end as they were shown, and those continuations are said
 * as such (`todo.suite`): only a suite goes on from what is before it now.
 */
export function placed(montage) {
  const plans = montage.plans ?? [];
  const old = plans.some(plan => !Number.isFinite(plan.at));
  const marked = old
    ? plans.map((plan, index) => {
        const before = plans[index - 1];
        if (Number.isFinite(plan.at) || !isTodo(plan) || plan.todo.suite || plan.photos?.start || !before || before.kind !== 'video') return plan;
        return { ...plan, todo: { ...plan.todo, suite: true } };
      })
    : plans;
  const next = settled(marked);
  return next.every((plan, index) => plan === plans[index]) ? montage : { ...montage, plans: next };
}

/** How long the film is, in seconds: to the end of its last plan (a sound never makes it longer). */
export function montageSeconds(montage) {
  const { plans } = placed(montage);
  return plans.length ? endOf(plans.at(-1)) : 0;
}

/** When each plan starts in the film, in seconds, in the order of the list. */
export const planStarts = montage => placed(montage).plans.map(plan => plan.at);

/**
 * The plan shown at `seconds` of the film: { plan, index, start }; the last one at its very end or
 * beyond; null in a hole of the bobine, or without plans.
 */
export function planAt(montage, seconds) {
  const { plans } = placed(montage);
  if (!plans.length) return null;
  if (seconds >= endOf(plans.at(-1))) return { plan: plans.at(-1), index: plans.length - 1, start: plans.at(-1).at };
  const index = plans.findIndex(plan => plan.at <= seconds + 1e-9 && seconds < endOf(plan));
  return index < 0 ? null : { plan: plans[index], index, start: plans[index].at };
}

/**
 * (0.6.149) The hole of the bobine around `seconds`: { from, to } (`to`: Infinity after its end), or
 * null on a plan. Where a plan can be drawn, and where its ghost goes.
 */
export function holeAt(montage, seconds) {
  const { plans } = placed(montage);
  let from = 0;
  for (const plan of plans) {
    if (seconds < plan.at) return { from, to: plan.at };
    if (seconds < endOf(plan)) return null;
    from = endOf(plan);
  }
  return { from, to: Infinity };
}

/**
 * Where a plan (or plans that stay together, `block`) laid at `seconds` goes among `plans`: on a
 * plan, before it on its first half and after it on its second; in a hole, where it is laid, or
 * against the edge of a neighbour within `near` seconds. What it then overlaps is pushed later.
 * Never between a video and the suites to create glued behind it: after them (0.6.437).
 */
function laidAt(plans, block, seconds, near = 0) {
  const length = block.reduce((sum, plan) => sum + long(plan), 0);
  let start = Math.max(0, seconds),
    index = plans.findIndex(plan => plan.at <= start && start < endOf(plan));
  if (index >= 0) {
    const on = plans[index];
    // (Past its middle: after it.)
    if (start > on.at + long(on) / 2) {
      start = endOf(on);
      index++;
    } else start = on.at;
    // (0.6.437) A video and its suites to create are one, as a dragged block takes them along (withPlanPlaced):
    // a clip let go on the second half of a video went between it and its suite, which then went on from that
    // clip, or from an image, from nothing (« plus collée »). A suite of a suite goes along too.
    while (
      index > 0 &&
      plans[index - 1].kind === 'video' &&
      isTodo(plans[index]) &&
      plans[index].todo.suite &&
      gluedBefore(plans, index)
    ) {
      start = endOf(plans[index]);
      index++;
    }
  } else {
    index = plans.filter(plan => plan.at < start).length;
    const before = plans[index - 1],
      after = plans[index],
      edge = before ? endOf(before) : 0,
      // (0.6.343) Against the nearer of the two edges, not always the one before: in a hole from 10
      // to 14 s, a clip of 1 s let go at 12.6 s went to 10, 2.6 s away, rather than to 13.
      back = near && start - edge <= near ? start - edge : Infinity,
      fits = near && after && after.at - (start + length) <= near && after.at - length >= edge,
      forth = fits ? Math.abs(after.at - length - start) : Infinity;
    if (forth < back) start = after.at - length;
    else if (back < Infinity) start = edge;
  }
  let at = start;
  const laid = block.map(plan => {
    const placedPlan = { ...plan, at: round(at) };
    at += long(plan);
    return placedPlan;
  });
  const next = [...plans];
  next.splice(index, 0, ...laid);
  return settled(next);
}

/**
 * Where a creation of the project goes when it is laid: 'video' or 'image' on the plans, 'music' or
 * 'effects' on the sounds (a sound of the music model, or of more than twenty seconds, is a music).
 */
export function trackOf(record) {
  const media = record?.mediaType || 'image';
  // (0.6.528) An object in 3D goes on no track: 'object' (public/objects.mjs).
  if (media === 'object') return 'object';
  if (media !== 'audio') return media === 'video' ? 'video' : 'image';
  const seconds = Number(record.parameters?.seconds) || 0;
  return /musi|ace-?step|song/i.test(record.workflowName || '') || seconds > 20 ? 'music' : 'effects';
}
/**
 * The length of a creation in seconds, from its record; null for an image or when nothing says it.
 * A clip continued is as long as its file, the clip it continues counted (take-length.mjs, 0.6.141:
 * the frames it generated alone left the end of the take out of reach).
 */
export function takeSeconds(record) {
  const seconds = lengthOf(record);
  return seconds > 0 ? round(seconds) : null;
}

const folded = text => String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const searchWords = query => folded(query).split(/\s+/).filter(Boolean);

/** Search a reel title with the same words as a take; digits here are part of its name. */
export function reelNameFound(name, sought) {
  const title = folded(name);
  return searchWords(sought).every(word => title.includes(word));
}
/**
 * (0.6.458, Bobine Pro, B01) Whether « Chercher une prise » finds `record` with the words `sought`: each one of them,
 * without accents nor capitals. A word of digits is the start of its number (« 8 » finds the takes 8, 80 to 89,
 * 800…), the others are in its text or the name of its model; « prise » is in every take numbered.
 */
export function takeFound(record, sought) {
  const words = searchWords(sought);
  if (!words.length) return true;
  const take = record?.outputs?.[record.outputIndex ?? 0]?.take,
    numbered = Number.isInteger(take),
    // (0.6.477) A take made with boxes (MOSS Image): the words of its prompt and of its boxes, never their JSON.
    laid = layoutOf(record?.prompt),
    said = laid ? [laid.caption, ...laid.items.flatMap(item => [item.caption, item.text])].join(' ') : record?.prompt,
    text = folded([numbered ? 'prise' : '', said, record?.workflowName].join(' '));
  return words.every(word => (/^\d+$/.test(word) ? numbered && String(take).startsWith(word) : text.includes(word)));
}

// (0.6.517) A sound brought from the computer (public/montage.mjs importedRecord) is named by its file alone.
// (0.6.623) A take of a run of several (a batch, as the Archives give it: `outputIndex`) is that output, not the first.
const sourceOf = (record, output = record.outputIndex ?? 0) =>
  record.imported ? { file: record.id } : { conversationId: record.conversationId, runId: record.id, output };

/**
 * `montage` with a creation of the project laid on it: a video or an image as a plan, a sound on its
 * track from `at` seconds (the start by default). A plan goes at the end of the bobine by default; at
 * `index` among the others (it takes the place of the one there, which is pushed later with what
 * touches it); or laid at `at` seconds (0.6.149, laidAt: in a hole it stays where it is laid, against
 * a neighbour within `near` seconds). `id`: the identifier of the new element. A take already there
 * may be laid again: a film may show it twice.
 */
export function withTake(montage, record, { id, index, at, near = 0 } = {}) {
  const track = trackOf(record),
    length = takeSeconds(record);
  // (0.6.528) An object in 3D never goes on the bobine: handed back as it is.
  if (track === 'object') return montage;
  // (A bobine that is full is handed back as it is.)
  if ((track === 'video' || track === 'image' ? montage.plans.length >= MONTAGE_LIMITS.plans : montage.sounds.length >= MONTAGE_LIMITS.sounds)) return montage;
  montage = placed(montage);
  if (track === 'video' || track === 'image') {
    const plan =
      track === 'image'
        ? { id, source: sourceOf(record), kind: 'image', from: 0, to: STILL_SECONDS, frame: 'fit' }
        : { id, source: sourceOf(record), kind: 'video', from: 0, to: clamp(length ?? STILL_SECONDS, MONTAGE_LIMITS.shortest, MONTAGE_LIMITS.longest), frame: 'fit', volume: 1 };
    if (at !== undefined && index === undefined) return withPlans(montage, laidAt(montage.plans, [plan], at, near));
    const place = clamp(index ?? montage.plans.length, 0, montage.plans.length),
      plans = [...montage.plans];
    plans.splice(place, 0, { ...plan, at: place < plans.length ? plans[place].at : montageSeconds(montage) });
    return withPlans(montage, settled(plans));
  }
  if (montage.sounds.length >= MONTAGE_LIMITS.sounds) return montage;
  // (0.6.148) A sound went on the track it was dropped on (« Piste audio 1 » or « 2 »), else on its own. (0.6.516) One
  // track « Audio » now: its own (a music or an effect) says only which of two sounds laid over one another is shown
  // above (soundRows); where it is dropped on the track no longer changes it.
  const sound = {
    id,
    source: sourceOf(record),
    track,
    at: round(Math.max(0, at ?? 0)),
    from: 0,
    to: Math.max(MONTAGE_LIMITS.shortest, length ?? STILL_SECONDS),
    volume: track === 'music' ? 0.6 : 1,
  };
  return { ...montage, sounds: [...montage.sounds, sound] };
}

/**
 * (0.6.516) The rows of the track « Audio » where the sounds of `montage` are shown: { two, rows: Map(id → 0 | 1) }.
 * One row (« on peut vraiment simplifier en laissant une seule piste audio », 30/11), and a second one while sounds
 * are laid over one another: a music under an effect, as « Piste audio 1 » and « 2 » allowed (the film mixes them),
 * each still in reach. On one row, the one beneath could no longer be chosen, its volume set or taken out. The musics
 * first, then by their start: an old bobine shows its « Piste audio 2 » again as long as one of its sounds covers one of
 * the first; otherwise all its sounds are on the one row. A sound that fits on neither (three at once) goes on the
 * second. Nothing of the bobine is changed: its tracks stay as they were kept, and the film is made as before.
 */
export function soundRows(montage) {
  const sounds = montage.sounds ?? [],
    endOfSound = sound => sound.at + sound.to - sound.from,
    // (Touching is not covering: a sound that starts where another ends stays on its row.)
    covers = (one, other) => one.at < endOfSound(other) - NEAR && other.at < endOfSound(one) - NEAR,
    first = [],
    rows = new Map();
  const order = [...sounds].sort((a, b) => (a.track === 'music' ? 0 : 1) - (b.track === 'music' ? 0 : 1) || a.at - b.at);
  for (const sound of order) {
    const row = first.some(other => covers(sound, other)) ? 1 : 0;
    if (!row) first.push(sound);
    rows.set(sound.id, row);
  }
  return { two: [...rows.values()].includes(1), rows };
}

/**
 * `montage` without the plan or the sound of this identifier. The plans that touched it come back to
 * where it was (0.6.149: those beyond a hole stay where they are). A plan to make that took the place
 * of the end of a video (0.6.142) gives it back: the video before it is whole again.
 */
export function withoutItem(montage, id) {
  montage = placed(montage);
  const at = montage.plans.findIndex(plan => plan.id === id),
    gone = montage.plans[at],
    before = montage.plans[at - 1],
    back = gone?.replaces && before && sameSource(before.source, gone.replaces.source) && Math.abs(before.to - gone.replaces.from) < NEAR && gluedBefore(montage.plans, at);
  let plans = montage.plans;
  if (gone) {
    const growth = back ? gone.replaces.to - before.to : 0;
    plans = moved(plans, gluedAfter(plans, at), growth - long(gone))
      .map(plan => (back && plan.id === before.id ? { ...plan, to: gone.replaces.to } : plan))
      .filter(plan => plan.id !== id);
  }
  return withPlans({ ...montage, sounds: montage.sounds.filter(sound => sound.id !== id) }, settled(plans));
}

/**
 * `montage` with a plan moved by `step` places (-1: earlier, 1: later): it and its neighbour change
 * places, what was between them stays between them; the same when it cannot move.
 */
export function withPlanMoved(montage, id, step) {
  montage = placed(montage);
  const from = montage.plans.findIndex(plan => plan.id === id),
    to = from + step;
  if (from < 0 || to < 0 || to >= montage.plans.length) return montage;
  const plans = [...montage.plans],
    [first, second] = step > 0 ? [from, to] : [to, from],
    [a, b] = [plans[first], plans[second]];
  plans[first] = { ...b, at: a.at };
  plans[second] = { ...a, at: round(endOf(b) - long(a)) };
  return withPlans(montage, settled(plans));
}

/**
 * (0.6.149) `montage` with a plan dragged so that it starts at `seconds`, read on the bobine as it was
 * when it was pressed (`montage`): it is lifted, with the suites to create joined after it (they go on
 * from it), those that touched it come back to where it was, and it is laid there (laidAt: on a plan,
 * before or after it by its middle; in a hole, where it is, or against a neighbour within `near`
 * seconds). The same montage when nothing moves.
 */
export function withPlanPlaced(montage, id, seconds, { near = 0 } = {}) {
  montage = placed(montage);
  const index = montage.plans.findIndex(plan => plan.id === id);
  if (index < 0) return montage;
  const plans = montage.plans,
    block = [index];
  for (const at of gluedAfter(plans, index)) {
    if (!(isTodo(plans[at]) && plans[at].todo.suite)) break;
    block.push(at);
  }
  const lifted = block.map(at => plans[at]),
    length = lifted.reduce((sum, plan) => sum + long(plan), 0),
    others = moved(plans, gluedAfter(plans, block.at(-1)), -length).filter((_, at) => !block.includes(at));
  const next = laidAt(others, lifted, seconds, near);
  return JSON.stringify(next) === JSON.stringify(plans) ? montage : withPlans(montage, next);
}

/**
 * Where a sound dragged to `seconds` starts: on a cut of the film (a plan starts or ends there), at its
 * start or its end, when it is within `near` seconds of one; else where it is, to the tenth of a second.
 */
export function snapped(montage, seconds, near = 0.2) {
  const { plans } = placed(montage),
    cuts = [0, ...plans.flatMap(plan => [plan.at, endOf(plan)])],
    // (0.6.343) The nearest cut, not the first within `near`: on a long bobine `near` is 4 s or more,
    // and a sound let go at 9 s, between cuts at 5 and 10 s, went to 5.
    close = cuts.reduce((best, cut) => {
      const far = Math.abs(cut - seconds);
      return far <= near && (best === null || far < Math.abs(best - seconds)) ? cut : best;
    }, null);
  return close ?? Math.max(0, Math.round(seconds * 10) / 10);
}

/**
 * `montage` with what is kept of an element changed: { from, to, frame, volume, at }. A value out of
 * bounds is brought back to them: never under 0 nor beyond the length of the take (`longest`, when it
 * is known), never shorter than a tenth of a second; an image only has a length; a volume goes from
 * 0 to 2, a sound never starts before the film.
 */
export function withItemChanged(montage, id, changes, { longest = null } = {}) {
  montage = placed(montage);
  const edit = item => {
    if (item.id !== id) return item;
    const next = { ...item },
      top = Math.min(longest ?? 36000, 36000),
      still = item.kind === 'image';
    // (0.6.142) A plan to make has no take yet: a length wanted, within what a clip can be, and its text.
    if (isTodo(item)) {
      // (0.6.600, lot 5) A sound to create: as long as a sound may be (a music), and it moves along its track.
      const most = item.track ? MONTAGE_LIMITS.longest : TODO_LIMITS.longest;
      if (changes.to !== undefined) next.to = tenth(clamp(changes.to, TODO_LIMITS.shortest, most));
      if (item.track && changes.at !== undefined) next.at = round(Math.max(0, changes.at));
      if (item.track && changes.volume !== undefined) next.volume = Math.round(clamp(changes.volume, 0, 2) * 100) / 100;
      // (0.6.600, lot 5) The model of a sound to create: its workflow (an identifier), chosen in the panel of creation.
      if (item.track && typeof changes.workflow === 'string' && WORKFLOW_ID.test(changes.workflow))
        next.todo = { ...next.todo, workflow: changes.workflow };
      if (typeof changes.prompt === 'string') next.todo = { ...next.todo, prompt: changes.prompt.slice(0, TODO_LIMITS.prompt) };
      // (0.6.461, Bobine Pro, B04) The model it is made with, chosen in its card: the family of its workflow.
      if (typeof changes.model === 'string' && /^[a-z0-9_]{1,40}$/.test(changes.model)) next.todo = { ...next.todo, model: changes.model };
      if (changes.frame === 'fit' || changes.frame === 'fill') next.frame = changes.frame;
      return next;
    }
    if (changes.to !== undefined) next.to = round(clamp(changes.to, next.from + MONTAGE_LIMITS.shortest, still ? MONTAGE_LIMITS.longest : top));
    if (changes.from !== undefined && !still) next.from = round(clamp(changes.from, 0, next.to - MONTAGE_LIMITS.shortest));
    if (next.to - next.from > MONTAGE_LIMITS.longest && item.kind) next.to = round(next.from + MONTAGE_LIMITS.longest);
    if (changes.frame === 'fit' || changes.frame === 'fill') if (item.kind) next.frame = changes.frame;
    if (changes.volume !== undefined && item.kind !== 'image') next.volume = Math.round(clamp(changes.volume, 0, 2) * 100) / 100;
    if (changes.at !== undefined && item.track) next.at = round(Math.max(0, changes.at));
    return next;
  };
  // (0.6.149) A plan: what touches its end follows it. Its start cut or given back moves its end when it
  // touches what is before it (as before 0.6.149); after a hole, its start moves and its end stays.
  const index = montage.plans.findIndex(plan => plan.id === id);
  let plans = montage.plans;
  if (index >= 0) {
    const old = plans[index],
      next = edit(old);
    if (next.from !== old.from && !gluedBefore(plans, index)) {
      const room = (index ? endOf(plans[index - 1]) : 0) - old.at,
        shift = Math.max(next.from - old.from, room);
      next.from = round(old.from + shift);
      next.at = round(old.at + shift);
    }
    plans = moved(
      plans.map((plan, at) => (at === index ? next : plan)),
      gluedAfter(plans, index),
      round(endOf(next) - endOf(old)),
    );
  }
  return withPlans({ ...montage, sounds: montage.sounds.map(edit) }, settled(replacing(plans)));
}

/**
 * (0.6.143) A plan to make no longer says it replaces the end of the video before it once that video is
 * given its end back by hand (its edge pulled to the end of its take): nothing of it is replaced then.
 * (Cut otherwise since, the video stays as the hand left it: see withoutItem.)
 */
function replacing(plans) {
  return plans.map((plan, at) => {
    const before = plans[at - 1];
    if (!plan.replaces || !before || isTodo(before) || !sameSource(before.source, plan.replaces.source)) return plan;
    if (before.to < plan.replaces.to - 0.002) return plan;
    const { replaces: _nothing, ...rest } = plan;
    return rest;
  });
}

/** Seconds as the page says them: « 14 s », « 2,5 s », « 1 min 05 s ». */
export function shownSeconds(seconds) {
  const whole = Math.round(seconds * 10) / 10;
  if (whole < 60) return String(whole).replace('.', ',') + ' s';
  // Rounded before it is cut in minutes (0.6.280): 119.6 s is « 2 min 00 s », not « 1 min 60 s ».
  const total = Math.round(whole);
  return `${Math.floor(total / 60)} min ${String(total % 60).padStart(2, '0')} s`;
}
/** A time of the film as its clock shows it: « 00:06 ». */
export function clock(seconds) {
  const whole = Math.max(0, Math.floor(seconds));
  return String(Math.floor(whole / 60)).padStart(2, '0') + ':' + String(whole % 60).padStart(2, '0');
}
/**
 * « 06.04 », « 1:02.50 »: the instants and lengths of the page, in mono (maquette 70). (0.6.345) Written here,
 * with the bobine, for the server to name a plan by its instants as the page does (lib/montages.mjs `planName`).
 */
export function mono(seconds) {
  const value = Math.max(0, Math.round(seconds * 100) / 100);
  if (value < 60) return value.toFixed(2).padStart(5, '0');
  const minutes = Math.floor(value / 60);
  return minutes + ':' + (value - minutes * 60).toFixed(2).padStart(5, '0');
}

// ------------------------------------------------------------------ plans to make (0.6.142)
/**
 * (0.6.142) The second step of the montage, his words of 20/11: « ce serait surtout de permettre à
 * l'utilisateur de créer un plan ». A plan may be one **to make**: no take yet, a length wanted and
 * what happens in it (`todo: { prompt }`), and the photos it goes by:
 * - `photos.start`: the photo it starts on; `photos.end`: the photo it must arrive on. On the timeline
 *   a start photo sits against the left edge of its plan and an end photo against its right edge,
 *   never beyond (« le bord droit de la photo ne doit pas dépasser le plan pour lequel c'est la photo
 *   de fin. et pour la photo du début c'est toujours le bord gauche »);
 * - `replaces`: what of a take this plan takes the place of. A photo laid above a video cuts it
 *   there: the video is kept up to the photo, its end is shown greyed until the new clip is made
 *   (« griser clairement la suite de la vidéo », then « coupe sur la photo »).
 * Once created, the plan is a plan as the others, with the take that was made.
 */
// (0.6.152) A take to create may be longer than its model makes at once (`longest`, a minute): it is
// cut in equal parts, each within the model's own longest (`part` when nobody knows it). (0.6.462) Nine subjects at most,
// what MiniMax H3 takes (its family, runner/families/minimax_h3.json).
/**
 * (0.6.600, Studio et Bobine réunis, lot 5) A sound to create on the track « Audio »: no file yet (`source`), but
 * `todo: { prompt, workflow }` (its text, the model of sound it is made with), its length (`to`), its instant (`at`).
 * Made by the
 * panel of creation of the Studio (« ↳ Après la 97 »), it becomes the sound of the take made, at its instant.
 */
export const WORKFLOW_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const isSoundTodo = sound => Boolean(sound?.todo) && !sound?.source && Boolean(sound?.track);
/** `montage` with a sound to create of `seconds` laid at `at` on the track « Audio ». */
export function withSoundTodo(montage, { id, at = 0, seconds = 5, workflow = null } = {}) {
  if (montage.sounds.length >= MONTAGE_LIMITS.sounds) return montage;
  const sound = {
    id,
    todo: { prompt: '', ...(workflow && WORKFLOW_ID.test(workflow) ? { workflow } : {}) },
    track: 'effects',
    at: round(Math.max(0, at)),
    from: 0,
    to: tenth(clamp(seconds, 1, MONTAGE_LIMITS.longest)),
    volume: 1,
  };
  return { ...montage, sounds: [...montage.sounds, sound] };
}
/** `montage` with a sound to create become the sound of the take made for it (`record`), at its instant. */
export function withSoundMade(montage, id, record) {
  const sound = montage.sounds.find(item => item.id === id);
  if (!isSoundTodo(sound)) return montage;
  const length = takeSeconds(record) ?? sound.to - sound.from;
  const made = {
    id: sound.id,
    source: sourceOf(record),
    track: trackOf(record) === 'music' ? 'music' : 'effects',
    at: sound.at,
    from: 0,
    to: Math.max(MONTAGE_LIMITS.shortest, length),
    volume: sound.volume ?? 1,
  };
  return { ...montage, sounds: montage.sounds.map(item => (item.id === id ? made : item)) };
}
export const TODO_LIMITS = Object.freeze({ shortest: 1, longest: 60, part: 20, usual: 5, prompt: 4000, subjects: 9 });
export const isTodo = plan => Boolean(plan?.todo);
export const todoPlans = montage => montage.plans.filter(isTodo);
const tenth = value => Math.round(value * 10) / 10;
const sameSource = (a, b) => Boolean(a && b) && a.conversationId === b.conversationId && a.runId === b.runId && (a.output ?? 0) === (b.output ?? 0);
const todoPlan = (id, seconds, more = {}) => ({
  id,
  kind: 'video',
  todo: { prompt: '' },
  from: 0,
  to: tenth(clamp(seconds, TODO_LIMITS.shortest, TODO_LIMITS.longest)),
  frame: 'fit',
  volume: 1,
  ...more,
});

/** (0.6.143) How far beyond the end of its take the end of a video is pulled before its continuation is asked. */
export const SUITE_BEYOND = 0.5;

/**
 * (0.6.143) The end of the plan `id` pulled to `to` seconds of its take, which is `longest` long (« s'il
 * déroule la vidéo plus loin que sa durée d'origine, on lui montre […] que ça va continuer sa vidéo »).
 * Within the take: what is kept of it, as withItemChanged. Beyond it (by SUITE_BEYOND at least): the
 * plan keeps its take to its end, and what exceeds is its continuation, a plan to make laid right
 * after it under `suiteId`; what follows comes later in the film. Read on the montage as it was when
 * the edge was pressed: pulled back, the continuation is gone. A video that has its continuation to
 * make already stops at the end of its take: that one is pulled by its own edge.
 */
export function withEndPulled(montage, id, to, { longest = null, suiteId } = {}) {
  montage = placed(montage);
  const within = withItemChanged(montage, id, { to }, { longest }),
    index = montage.plans.findIndex(plan => plan.id === id),
    plan = montage.plans[index],
    next = montage.plans[index + 1];
  if (!plan || isTodo(plan) || plan.kind !== 'video' || !(longest > 0) || !suiteId) return within;
  // (0.6.149) Its suite to make, joined after it: it has one already.
  const suited = isTodo(next) && next.todo.suite && gluedBefore(montage.plans, index + 1);
  if (to - longest < SUITE_BEYOND || suited) return within;
  if (montage.plans.length >= MONTAGE_LIMITS.plans) return within;
  const plans = [...within.plans];
  // (Marked as a suite: only a suite goes on from what is before it, 0.6.149.)
  plans.splice(index + 1, 0, todoPlan(suiteId, to - longest, { at: endOf(plans[index]), todo: { prompt: '', suite: true } }));
  return withPlans(montage, settled(plans));
}

/**
 * (0.6.149) `montage` with a plan to make drawn in a hole (« cliquer dans le vide et tirer dessine une
 * nouvelle prise à créer, de la longueur tirée »), or laid there by a double click: at `at` seconds,
 * `seconds` long, within what a clip can be. It stays where it is drawn, and never goes on from what
 * is before or after it: it starts from its text, or from its photos. `{ montage, chosen }`, or the
 * montage as it was and `reason`.
 */
export function withTodoDrawn(montage, { id, at, seconds = TODO_LIMITS.usual } = {}) {
  montage = placed(montage);
  if (montage.plans.length >= MONTAGE_LIMITS.plans) return { montage, reason: 'Cette bobine est pleine.' };
  const start = round(Math.max(0, at)),
    plans = [...montage.plans],
    index = plans.filter(plan => plan.at < start).length;
  plans.splice(index, 0, todoPlan(id, seconds, { at: start }));
  return { montage: withPlans(montage, settled(plans)), chosen: id };
}

/**
 * A photo of the project laid on the track of the photos at `seconds` of the film. What it becomes is
 * read where it is laid: `{ montage, chosen }` (the plan it now belongs to), or `{ montage, reason }`
 * with the montage as it was and why, in the user's words.
 * - on an empty film: a first plan to make, which starts on it;
 * - after the end of the film, or in a hole (0.6.149): the photo the plan to make before it arrives on
 *   when it has none (the plan then ends there), else a new plan to make, from the end of the plan
 *   before it to the photo, its end photo (it does not go on from that plan: only a suite does);
 * - on a plan to make: its start photo on its first half, its end photo on the second;
 * - on a video: the video is kept up to there and a plan to make takes the place of its end, starting
 *   on the photo (the film cuts on it).
 */
export function withPhoto(montage, record, seconds, { id } = {}) {
  // (0.6.190) What is refused is said of an « image », no longer of a « photo » (the words of the Bobine, capture 104).
  montage = placed(montage);
  const refused = reason => ({ montage, reason });
  if (trackOf(record) !== 'image') return refused('Seule une image se pose en début ou en fin de prise.');
  const photo = sourceOf(record),
    at = tenth(Math.max(0, seconds)),
    plans = [...montage.plans];
  if (!plans.length) {
    plans.push(todoPlan(id, TODO_LIMITS.usual, { at: 0, photos: { start: photo } }));
    return { montage: { ...montage, plans }, chosen: id };
  }
  const index = plans.findIndex(plan => plan.at <= at && at < endOf(plan));
  if (index < 0) {
    const after = plans.filter(plan => plan.at <= at).length,
      last = plans[after - 1];
    if (last && isTodo(last) && !last.photos?.end) {
      plans[after - 1] = { ...last, to: tenth(clamp(at - last.at, TODO_LIMITS.shortest, TODO_LIMITS.longest)), photos: { ...last.photos, end: photo } };
      return { montage: withPlans(montage, settled(plans)), chosen: last.id };
    }
    if (plans.length >= MONTAGE_LIMITS.plans) return refused('Cette bobine est pleine.');
    const from = last ? endOf(last) : 0;
    plans.splice(after, 0, todoPlan(id, at - from < TODO_LIMITS.shortest ? TODO_LIMITS.usual : at - from, { at: from, photos: { end: photo } }));
    return { montage: withPlans(montage, settled(plans)), chosen: id };
  }
  const plan = plans[index],
    start = plan.at,
    length = plan.to - plan.from,
    local = at - start;
  if (isTodo(plan)) {
    // (0.6.152) A suite starts from the end of its video: its photo is the one it arrives on.
    const side = local < length / 2 && !plan.todo.suite ? 'start' : 'end';
    plans[index] = { ...plan, photos: { ...plan.photos, [side]: photo } };
    return { montage: { ...montage, plans }, chosen: plan.id };
  }
  if (plan.kind !== 'video') return refused('Une image se pose au-dessus d’une vidéo ou d’une prise à créer, pas d’une autre image.');
  if (local < 0.5) return refused('Posez l’image plus loin dans la vidéo : avant elle, il ne resterait rien de cette prise.');
  if (length - local < TODO_LIMITS.shortest) return refused('Posez l’image plus tôt dans la vidéo, ou après la fin pour une nouvelle prise.');
  if (plans.length >= MONTAGE_LIMITS.plans) return refused('Cette bobine est pleine.');
  // (0.6.294) The take to create is as long as what it takes the place of, to the millisecond (the server keeps
  // it so), not to the tenth of `todoPlan`. A video of LTX is 5,042 s: rounded, the take ended 42 ms before the
  // one that followed. No longer glued to it, it did not take it along any more, a suite behind it was said
  // « plus collée », and once made the film had one to five black pictures there. And it lasts a minute at
  // most: cut to a minute, it left the rest of a longer video black though it said it replaced it whole.
  const left = round(length - local);
  if (left > TODO_LIMITS.longest)
    return refused(
      'Posez l’image plus loin dans la vidéo : après elle, il resterait plus d’une minute à refaire, et une prise à créer dure une minute au plus.',
    );
  const cut = round(plan.from + local);
  plans[index] = { ...plan, to: cut };
  plans.splice(
    index + 1,
    0,
    todoPlan(id, left, {
      to: left,
      at: round(start + local),
      photos: { start: photo },
      replaces: { source: plan.source, from: cut, to: plan.to },
    }),
  );
  return { montage: withPlans(montage, settled(plans)), chosen: id };
}

/**
 * (0.6.152, captures 77 et 79) A photo laid in a place of a take to create: its start (`side`
 * 'start'), or its end. Never shared: it is that take's alone. A suite has no start photo.
 * `{ montage, chosen }`, or the montage as it was and `reason`.
 */
export function withPhotoIn(montage, record, id, side) {
  const refused = reason => ({ montage, reason });
  if (trackOf(record) !== 'image') return refused('Seule une image se pose en début ou en fin de prise.');
  const plan = montage.plans.find(item => item.id === id);
  if (!isTodo(plan)) return refused('Une image se pose au début ou à la fin d’une prise à créer.');
  if (side === 'start' && plan.todo.suite) return refused('Une suite part de la fin de sa vidéo : elle n’a que son image de fin.');
  if (side !== 'start' && side !== 'end') return refused('Une image est de début ou de fin.');
  return {
    montage: { ...montage, plans: montage.plans.map(item => (item === plan ? { ...plan, photos: { ...plan.photos, [side]: sourceOf(record) } } : item)) },
    chosen: id,
  };
}

/**
 * (0.6.462, Bobine Pro, B05) A subject laid in a take to create (« Sujet 1 », « Sujet 2 »…): an image of the project that
 * must be seen in it as it looks, given to its model beside its text (create_video and extend_video `reference`). At
 * `at` among its subjects it takes the place of the one there; else it comes after them. The same image is never two of
 * its subjects. `{ montage, chosen }`, or the montage as it was and `reason`. Its model may take fewer (creationOf):
 * those are kept, never sent.
 */
export function withSubject(montage, record, id, at = null) {
  const refused = reason => ({ montage, reason });
  if (trackOf(record) !== 'image') return refused('Seule une image peut être un sujet.');
  const plan = montage.plans.find(item => item.id === id);
  if (!isTodo(plan)) return refused('Un sujet se pose dans une prise à créer.');
  const subjects = [...(plan.todo.subjects ?? [])],
    laid = sourceOf(record),
    twice = subjects.findIndex(item => sameSource(item, laid)),
    instead = Number.isInteger(at) && at >= 0 && at < subjects.length;
  if (twice >= 0 && !(instead && twice === at)) return refused(`Cette image est déjà le sujet ${twice + 1} de cette prise.`);
  if (instead) subjects[at] = laid;
  else if (subjects.length >= TODO_LIMITS.subjects) return refused(`Une prise prend ${TODO_LIMITS.subjects} sujets au plus.`);
  else subjects.push(laid);
  return {
    montage: { ...montage, plans: montage.plans.map(item => (item === plan ? { ...plan, todo: { ...plan.todo, subjects } } : item)) },
    chosen: id,
  };
}

/** (0.6.462) `montage` without the subject `at` of a take to create; those after it come one place nearer. */
export function withoutSubject(montage, id, at) {
  return {
    ...montage,
    plans: montage.plans.map(plan => {
      if (plan.id !== id || !isTodo(plan) || !plan.todo.subjects?.[at]) return plan;
      const subjects = plan.todo.subjects.filter((_, index) => index !== at),
        { subjects: _all, ...todo } = plan.todo;
      return { ...plan, todo: subjects.length ? { ...todo, subjects } : todo };
    }),
  };
}

/** `montage` without the start or the end photo of a plan. */
export function withoutPhoto(montage, id, side) {
  return {
    ...montage,
    plans: montage.plans.map(plan => {
      if (plan.id !== id || !plan.photos?.[side]) return plan;
      const { [side]: _gone, ...photos } = plan.photos,
        { photos: _all, ...rest } = plan;
      return Object.keys(photos).length ? { ...rest, photos } : rest;
    }),
  };
}

/**
 * `montage` with a plan to make become the plan of the take that was made for it (`record`), shown
 * from `from` seconds of its file: 0 for a clip of its own; where the clip it continues ends, for a
 * continuation, whose file holds that clip first.
 */
export function withTodoMade(montage, id, record, { from = 0, limits = {}, partId = null } = {}) {
  montage = placed(montage);
  const whole = takeSeconds(record),
    index = montage.plans.findIndex(plan => plan.id === id),
    plan = montage.plans[index];
  if (!isTodo(plan)) return montage;
  // (0.6.159, capture 88) Made, it has no photo any more: its photos were those of a take to create
  // (« Photos : toujours début ou fin d'une prise à créer »). Kept, they stayed on the track of the photos
  // for ever, the bar of a take made having nothing to take them off with.
  const { todo: _todo, replaces: _replaces, photos: _photos, ...rest } = plan,
    start = round(clamp(from, 0, Math.max(0, (whole ?? 0) - MONTAGE_LIMITS.shortest))),
    made = { ...rest, source: sourceOf(record), kind: 'video', from: start, to: round(Math.max(start + MONTAGE_LIMITS.shortest, whole ?? start + (plan.to - plan.from))) };
  // (0.6.152) The first part of a take made in parts: it becomes that take (`partId`); what is left of it
  // stays to create under its own id, a suite of it, with its text and the photo it arrives on, as long
  // as it was left.
  // (Relecture du 21/11) A bobine full has no room for what is left: the take made takes its place whole.
  // creationOf refuses it before (the bobine is not changed while a take is made); a take more, there,
  // was one beyond what the server keeps, and nothing of the bobine was kept any more.
  const { count } = partsOf(plan, limitsFor(limits, plan));
  if (count > 1 && partId && montage.plans.length < MONTAGE_LIMITS.plans) {
    const part = { ...made, id: partId },
      // (To the millisecond, not the tenth: the take ends where it ended, part after part.) (0.6.461) With its model,
      // (0.6.462) and its subjects.
      left = { ...todoPlan(id, TODO_LIMITS.shortest, { at: endOf(part), todo: { prompt: plan.todo.prompt, suite: true, ...(plan.todo.model ? { model: plan.todo.model } : {}), ...(plan.todo.subjects?.length ? { subjects: plan.todo.subjects } : {}), ...(plan.todo.studio ? { studio: plan.todo.studio } : {}), ...(plan.todo.cast ? { cast: plan.todo.cast } : {}) } }), to: round(Math.max(TODO_LIMITS.shortest, plan.to - plan.from - (part.to - part.from))), frame: plan.frame, volume: plan.volume, ...(plan.photos?.end ? { photos: { end: plan.photos.end } } : {}) },
      plans = [...montage.plans];
    plans.splice(index, 1, part, left);
    // (0.6.438) What started under the take goes on with its first part, which starts where it did.
    const after = gluedAfter(montage.plans, index).map(at => at + 1);
    return withPlans(montage, settled(moved(plans, after, round(endOf(left) - endOf(plan)))), { [id]: partId });
  }
  // (0.6.149) Its take is as long as it was made: what touches it follows.
  const plans = moved(
    montage.plans.map((item, at) => (at === index ? made : item)),
    gluedAfter(montage.plans, index),
    round(endOf(made) - endOf(plan)),
  );
  return withPlans(montage, settled(plans));
}

/**
 * (0.6.152, capture 74) The parts a take to create is made in: `{ count, seconds }`, equal, each within
 * what its model makes at once. `limits`: the longest the model makes, by verb (« create_video »,
 * « extend_video »: a suite is made by continuations, a new take by a first clip and then by its suites,
 * each part as long as the shortest of the two allows). Without them, parts of TODO_LIMITS.part at most.
 * « Ce sont plusieurs suites de la même prise, à la chaîne […]. Un seul texte pour toute la longueur, une
 * seule photo de fin, au bout de la dernière partie. »
 * (0.6.461, Bobine Pro, B04) Those of its own model: `extend_video` false for a model that makes no suite (pi H3,
 * Wan 2.2), which makes a take in one part or not at all (creationOf says why).
 */
export function partsOf(plan, limits = {}) {
  const seconds = plan.to - plan.from,
    known = value => (value > 0 ? value : TODO_LIMITS.part),
    suite = Boolean(plan.todo?.suite),
    alone = known(limits[suite ? 'extend_video' : 'create_video']);
  if (seconds <= alone + 1e-9 || limits.extend_video === false) return { count: 1, seconds: round(seconds) };
  const each = suite ? alone : Math.min(alone, known(limits.extend_video)),
    count = Math.ceil(seconds / each - 1e-9);
  return { count, seconds: round(seconds / count) };
}

/**
 * (0.6.461, Bobine Pro, B04) The limits of the model of a take to create: `limits` itself, or what `limits(plan)` gives
 * when each take has its own model.
 */
const limitsFor = (limits, plan) => (typeof limits === 'function' ? limits(plan) : limits) ?? {};

/**
 * (0.6.461, Bobine Pro, B04) Whether the model of a take to create takes its image of `side` ('start', 'end'), read on
 * what it takes (`able.takes`, by verb: how many of each role; see creationOf). The start goes with a new clip; the end
 * with the last part, a suite when the take is one or is made in `parts`. True when it is not known: nothing is left out.
 */
export function takesPhoto(plan, side, able, parts = 1) {
  const suite = Boolean(plan.todo?.suite) && !plan.photos?.start,
    roles = able?.takes?.[side === 'end' && (suite || parts > 1) ? 'extend_video' : 'create_video'];
  return !roles || (roles[side + '_image']?.count ?? 0) > 0;
}

/**
 * (0.6.462, Bobine Pro, B05) How many subjects the model of a take to create takes with `verb` ('create_video' for a new
 * clip, 'extend_video' for a suite), read on what it takes (`able.takes`, see creationOf): its role `reference`; none
 * without their LoRA (`lora: false`, LTX 2.5 lacking its file), nor beside the video it continues when its engine does
 * not combine them (LTX 2.5: count 0), nor for a verb it does not make. Infinity when it is not known: nothing is left out.
 */
export function subjectsTaken(able, verb) {
  if (!able?.takes) return Infinity;
  const reference = able.takes[verb]?.reference;
  return reference && reference.lora !== false ? (reference.count ?? 0) : 0;
}

/**
 * (0.6.143) What a plan to make goes on from, read on the montage: `{ kind, before, whole }`.
 * - 'photo': its start photo;
 * - 'suite': the video before it, shown to the end of its take, which it continues (`whole`: the
 *   length of that take);
 * - 'last': that video too, towards its own end photo (since 0.6.152 a continuation that arrives on the
 *   photo, no longer a new clip from its last image: see creationOf);
 * - 'wait': the plan before it is still to make; 'cut': the video before it stops before the end of
 *   its take;
 * - 'own': nothing to go on from; 'made': not a plan to make.
 * `before`: the number of the plan before it, as the page says it.
 * (0.6.149) Only a suite (`todo.suite`, pulled from the end of a video) goes on from what is before
 * it; any other plan to make starts from its text or its photos, even right after a video (« Une prise
 * dessinée ne continue jamais »). A suite no longer joined to a video is 'loose'.
 */
export function linkOf(montage, id, lengthOf = () => null) {
  const { plans } = placed(montage),
    index = plans.findIndex(plan => plan.id === id),
    plan = plans[index];
  if (!isTodo(plan)) return { kind: 'made' };
  if (plan.photos?.start) return { kind: 'photo' };
  if (!plan.todo.suite) return { kind: 'own' };
  const before = plans[index - 1];
  if (!before || !gluedBefore(plans, index)) return { kind: 'loose' };
  if (isTodo(before)) return { kind: 'wait', before: index };
  if (before.kind !== 'video') return { kind: 'loose' };
  const whole = lengthOf(before.source);
  if (!(whole > 0) || Math.abs(before.to - whole) > 0.06) return { kind: 'cut', before: index };
  return { kind: plan.photos?.end ? 'last' : 'suite', before: index, whole };
}

/**
 * (0.6.144) The plans to make of the montage, in the order of the film, as a series creates them one
 * after the other (« le modèle s'occupe de combler les trous »): `[{ id, number, seconds, prompt,
 * kind, ready, reason, blocked, after }]`.
 * - `ready`: what it needs is there now (creationOf), or will be once the plan to make right before
 *   it (`after`: its id), itself ready, is made: it goes on from it, and is created in its turn;
 * - else `reason`, in the user's words. A plan that goes on from one that cannot be created cannot
 *   be either.
 * `kind`: what it goes on from (linkOf).
 */
export function seriesOf(montage, lengthOf = () => null, { limits = {}, abilities = null, writable = () => false } = {}) {
  const items = [];
  montage.plans.forEach((plan, index) => {
    if (!isTodo(plan)) return;
    const prompt = (plan.todo.prompt ?? '').trim(),
      link = linkOf(montage, plan.id, lengthOf),
      // (0.6.155) Without its text, Moodix AI writes it first when it can (`writable(plan)`): nothing
      // else stops it, it is read as written.
      written = Boolean(prompt) || writable(plan),
      // (0.6.159) Without its text and stopped by something else (the video before it cut before its end,
      // a suite no longer joined to its video): that is what is said, not « écrivez » (`blocked`). Writing
      // its text changed nothing, and its line said nothing at all.
      blocked = !prompt && (link.kind === 'cut' || link.kind === 'loose'),
      probe = prompt || (!written && !blocked) ? montage : withItemChanged(montage, plan.id, { prompt: 'Prise.' }),
      // (The plan before it is to make too: the last one read. Without its text it waits for nothing.)
      before = link.kind === 'wait' && written ? items.at(-1) : null,
      reason = before ? (before.ready ? '' : 'Elle continue la prise d’avant, qui ne peut pas être créée.') : (creationOf(probe, plan.id, lengthOf, { limits, abilities }).reason ?? ''),
      // (0.6.152) How many parts it is made in, and how long each is.
      parts = partsOf(plan, limitsFor(limits, plan));
    items.push({
      id: plan.id,
      number: index + 1,
      seconds: tenth(plan.to - plan.from),
      prompt,
      kind: link.kind,
      ready: !reason,
      reason,
      blocked,
      after: before?.ready ? before.id : null,
      parts: parts.count,
      part: parts.seconds,
    });
  });
  return items;
}

/**
 * What must be asked for a plan to make to be created, read on the montage: `{ verb, prompt, duration,
 * format, start, end, subjects, continues, from }`, or `{ reason }` in the user's words when it cannot be yet.
 * `lengthOf(source)`: the length of a take of the project, or null.
 * - a start photo: a new clip that starts on it (`start: { source }`);
 * - no start photo, after a video shown to its end: it continues that video (`continues`, `verb:
 *   'extend_video'`), whose file holds the video first: the plan shows it from `from`. With an end photo,
 *   the continuation arrives on it (`end`; since 0.6.152, no longer a new clip from the last image);
 * - else a clip of its own, from its text (and its end photo).
 * (0.6.461, Bobine Pro, B04) Each take with its own model: `limits` may be `plan => limits`, and `abilities(plan)` says
 * what that model can do when it is known (`{ name, unavailable, takes, extenders }`: the reason this computer cannot run
 * it, what it takes for a new clip and for a suite by verb, how many of each role, null for a verb it does not make, and
 * the models that make suites). A photo it does not take stays on the take and is not asked (takesPhoto).
 */
export function creationOf(montage, id, lengthOf = () => null, { limits = {}, abilities = null } = {}) {
  const index = montage.plans.findIndex(plan => plan.id === id),
    plan = montage.plans[index];
  if (!isTodo(plan)) return { reason: 'Cette prise est déjà créée.' };
  const prompt = (plan.todo.prompt ?? '').trim();
  if (!prompt) return { reason: 'Écrivez ce qui se passe dans cette prise.' };
  const own = limitsFor(limits, plan),
    able = typeof abilities === 'function' ? abilities(plan) : null;
  // (0.6.461) A model this computer cannot run (no NVIDIA card): its reason, nothing asked.
  if (able?.unavailable) return { reason: `${able.name} : ${able.unavailable}` };
  // (0.6.152) Made in parts: what is asked now is its first part; the photo it arrives on is the one
  // of its last part.
  const parts = partsOf(plan, own);
  // (Relecture du 21/11) Each part becomes a take of the bobine: it needs room for them all. Created
  // without, the bobine went beyond its 200 takes, and the server refused it whole from then on.
  const over = montage.plans.length + parts.count - 1 - MONTAGE_LIMITS.plans;
  if (parts.count > 1 && over > 0)
    return {
      reason: `Elle se crée en ${parts.count} parties, une prise chacune, et la bobine est pleine (${MONTAGE_LIMITS.plans} prises au plus) : retirez-en ${over}.`,
    };
  // (0.6.462, Bobine Pro, B05) Its subjects, as many as its model takes with the verb it is asked: those beyond stay on the
  // take and are not asked (subjectsTaken), as a photo it does not take.
  const subjectsFor = verb => {
    const taken = (plan.todo.subjects ?? []).slice(0, subjectsTaken(able, verb));
    return taken.length ? { subjects: taken.map(source => ({ source })) } : {};
  };
  const wanted = {
    verb: 'create_video',
    prompt,
    duration: tenth(parts.seconds),
    format: montage.format,
    ...(plan.photos?.end && parts.count === 1 && takesPhoto(plan, 'end', able) ? { end: { source: plan.photos.end } } : {}),
    ...subjectsFor('create_video'),
    from: 0,
    ...(parts.count > 1 ? { parts: parts.count } : {}),
  };
  const link = linkOf(montage, id, lengthOf),
    before = montage.plans[index - 1],
    suites = orList(able?.extenders ?? []);
  if (able && (link.kind === 'photo' || link.kind === 'own')) {
    // (0.6.461) A model that makes no suite makes it at once, or not at all.
    if (own.extend_video === false && own.create_video > 0 && plan.to - plan.from > own.create_video + 1e-9)
      return {
        reason: `${able.name} fait ${secondsWord(own.create_video, 'down')} au plus d’un coup et ne prolonge pas une vidéo : raccourcissez la prise${suites ? ', ou choisissez ' + suites : ''}.`,
      };
    // (Wan 2.2 animates an image: without one, it makes nothing.)
    if (able.takes?.create_video?.start_image?.required && !plan.photos?.start)
      return { reason: `${able.name} anime une image : posez une image de début.` };
  }
  if (link.kind === 'photo') return takesPhoto(plan, 'start', able) ? { ...wanted, start: { source: plan.photos.start } } : wanted;
  if (link.kind === 'wait') return { reason: 'Créez d’abord la prise d’avant : celle-ci la continue.' };
  if (link.kind === 'own') return wanted;
  if (link.kind === 'loose') return { reason: 'Cette suite n’est plus collée à la vidéo qu’elle continue : rapprochez-la, ou retirez-la.' };
  if (link.kind === 'cut')
    return { reason: 'La vidéo d’avant est coupée avant sa fin : rendez-lui sa fin, ou posez une image de début.' };
  // (0.6.461) A model that makes no suite (pi H3, Wan 2.2): those that do are named.
  if (able && !able.takes?.extend_video)
    return { reason: `${able.name} ne prolonge pas une vidéo.${suites ? ' Pour une suite : ' + suites + '.' : ''}` };
  // (0.6.152) A suite towards its photo is a continuation that arrives on it (end_image on extend_video,
  // his choice of 20/11 for the Bobine and the Studio), no longer a new clip from the last image.
  const { format: _format, subjects: _subjects, ...rest } = wanted;
  return { ...rest, ...subjectsFor('extend_video'), verb: 'extend_video', continues: before.source, from: link.whole };
}

/**
 * (0.6.461, Bobine Pro, B04) What a model takes for a new take, as the list of the models says it under its name: read on
 * what its workflow takes (`create_video.roles`, how many of each) and whether it makes sound (`sound`). « Début, fin,
 * 2 sujets, son » (LTX 2.5), « 3 sujets, son » (MiniMax H3 Omni), « Début, fin, son » (pi H3), « Début seulement, sans
 * son » (Wan 2.2).
 * (0.6.466, relecture du lot 7, n° 4) No subject without their LoRA (`lora: false`, a workflow of LTX 2.5 that lacks it), as
 * subjectsTaken counts them: « Début, fin, son », where its card, its « + » and what is asked already left them out.
 */
export function takesWords(model) {
  const count = role => model?.create_video?.roles?.[role]?.count ?? 0,
    subjects = model?.create_video?.roles?.reference?.lora === false ? 0 : count('reference'),
    words =
      count('start_image') && !count('end_image') && !subjects
        ? ['début seulement']
        : [count('start_image') ? 'début' : '', count('end_image') ? 'fin' : '', subjects ? `${subjects} sujet${subjects > 1 ? 's' : ''}` : ''].filter(Boolean);
  const said = [...words, model?.sound ? 'son' : 'sans son'].join(', ');
  return said.charAt(0).toUpperCase() + said.slice(1);
}

/** (0.6.461) Names said one after the other, the last with « ou »: « LTX 2.5 ou MiniMax H3 », « A, B ou C »; '' for none. */
export const orList = names => (names.length > 1 ? names.slice(0, -1).join(', ') + ' ou ' + names.at(-1) : (names[0] ?? ''));
/**
 * (0.6.461) A length as a sentence says it, to the tenth: « 14,4 s ». (0.6.464) Down for what a model makes at most
 * (`way` 'down': pi H3 makes 14,375 s, « 14,3 s au plus », where « 14,4 s au plus » refused a take of 14,4 s), up for what
 * it makes at least ('up': MiniMax H3, 5,17 s, « 5,2 s au moins »): a length the take may have.
 */
export const secondsWord = (seconds, way = 'near') =>
  String(way === 'down' ? Math.floor(seconds * 10 + 1e-9) / 10 : way === 'up' ? Math.ceil(seconds * 10 - 1e-9) / 10 : tenth(seconds)).replace('.', ',') + ' s';

/**
 * (0.6.154) The folder « Un fichier par prise » puts the takes of a bobine in, under BOBINES in the folder
 * of the outputs (« BOBINES / LE RENARD EN HIVER / 01 À 05 »): its name as it is written, without what a
 * folder of Windows refuses (\ / : * ? " < > |, a dot or a space at its end, CON, NUL…), « Bobine » when
 * nothing is left.
 */
export function folderName(name) {
  let plain = String(name ?? '')
    .replace(/[\x00-\x1f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .replace(/[. ]+$/, '');
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i.test(plain)) plain = 'Bobine ' + plain;
  return plain || 'Bobine';
}

// ------------------------------------------------------------------ the timeline of the Bobine Pro (0.6.459)

/**
 * (0.6.459, Bobine Pro, B01) The marks of the ruler of a timeline `seconds` long on `width` pixels: a short one at each
 * step, a longer one at each `long`, « 0:10 » at each `label` (a second, 5 s and 10 s in the maquette, at 24 px a
 * second). The steps keep the marks `gap` pixels apart at least, and the words `words`: zoomed out, a mark every 2 s,
 * 5 s… and a word every 20 s, 30 s, minute… Each mark: { at (seconds), tier: 'short' | 'long' | 'label' }.
 */
export const RULER_GAP = 14,
  RULER_WORDS = 64;
const TICKS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600],
  WORDS = [10, 20, 30, 60, 120, 300, 600, 1200, 1800, 3600, 7200];
export function rulerMarks(seconds, width, { gap = RULER_GAP, words = RULER_WORDS, most = 2000 } = {}) {
  const perSecond = seconds > 0 && width > 0 ? width / seconds : 0;
  if (!perSecond) return [];
  const tick = TICKS.find(step => step * perSecond >= gap) ?? TICKS.at(-1),
    label = WORDS.find(step => step % tick === 0 && step * perSecond >= words) ?? tick * Math.ceil(words / (tick * perSecond)),
    // (Half the step of the words when the marks fall on it: 5 s between the words of 10 s.)
    long = label / 2 > tick && (label / 2) % tick === 0 ? label / 2 : label,
    marks = [];
  for (let index = 0; index * tick <= seconds + 1e-9 && marks.length < most; index++) {
    const at = index * tick;
    marks.push({ at, tier: at % label === 0 ? 'label' : at % long === 0 ? 'long' : 'short' });
  }
  return marks;
}
/** (0.6.459) An instant as the ruler writes it: « 0:00 », « 0:10 », « 1:00 », « 1:00:00 ». */
export function rulerWord(seconds) {
  const whole = Math.max(0, Math.round(seconds)),
    hours = Math.floor(whole / 3600),
    minutes = Math.floor((whole % 3600) / 60),
    rest = String(whole % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

/**
 * (0.6.459, Bobine Pro, B01) The wave of the sound of a take from its second `from` to its second `to`, as a mask
 * (`url("data:image/svg+xml,…")`): its outline mirrored around its middle, one step for each value of `levels`
 * (`rate` a second, 0 to 100: lib/take-film.mjs), `most` steps at most (each the loudest of the values it holds),
 * `least` % high at the least (a silence: a flat line). The bars it shows (1,2 px every 2 px) are drawn by
 * moodix.css under it. What the take shows beyond its sound is silent. '' without a value.
 */
export function waveMask(levels, { rate = 12, from = 0, to = (levels?.length ?? 0) / rate, most = 160, least = 6 } = {}) {
  const first = Math.max(0, Math.round(from * rate)),
    count = Math.round((to - from) * rate);
  if (!Array.isArray(levels) || !levels.length || !(count >= 1)) return '';
  const steps = Math.max(1, Math.min(Math.round(most), count)),
    heights = [];
  for (let step = 0; step < steps; step++) {
    const start = first + Math.floor((step * count) / steps),
      end = Math.max(start + 1, first + Math.floor(((step + 1) * count) / steps));
    let loudest = 0;
    for (let at = start; at < end; at++) loudest = Math.max(loudest, levels[at] ?? 0);
    heights.push(clamp(loudest, least, 100));
  }
  const y = value => Math.round(value * 10) / 10,
    top = heights.map((height, step) => `${step ? 'V' : 'M0 '}${y(50 - height / 2)}H${step + 1}`).join(''),
    bottom = heights
      .map((height, step) => `V${y(50 + height / 2)}H${step}`)
      .reverse()
      .join(''),
    svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${steps} 100' preserveAspectRatio='none'><path d='${top}${bottom}Z'/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/**
 * (0.6.459) Which of the `frames` pictures of the strip of a take `seconds` long is shown at its second `time`: the
 * strip holds the picture at the middle of each share of the clip (runner/video/film.py). -1 without a strip.
 */
export function frameAt(time, seconds, frames) {
  if (!(frames > 0)) return -1;
  if (!(seconds > 0)) return 0;
  return clamp(Math.floor((time / seconds) * frames), 0, frames - 1);
}
/**
 * (0.6.459, Bobine Pro, B01) The pictures a take shows along its piece, `width` pixels for its seconds `from` to `to`
 * (of `seconds`): one every `side` pixels, each the picture of its strip (`frames` of them) at the middle of what
 * shows of it; -1 for each without a strip (the page shows its thumbnail there). `most` of them at the most.
 */
export function framesAlong({ width, side = 62, from = 0, to = 0, seconds = 0, frames = 0, most = 400 }) {
  if (!(width > 0) || !(side > 0)) return [];
  const count = Math.min(most, Math.ceil(width / side - 1e-9));
  return Array.from({ length: count }, (_, index) => {
    const middle = (index * side + Math.min((index + 1) * side, width)) / 2;
    return frameAt(from + (middle / width) * (to - from), seconds, frames);
  });
}
