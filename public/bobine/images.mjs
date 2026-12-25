/** La piste des images, le temps qu'on en porte une au-dessus de la bobine. `b` : la bobine (montage.mjs). */
import { TODO_LIMITS, isTodo, mono, planStarts, trackOf, withPhoto, withPhotoIn, withTodoDrawn } from '../montage-model.mjs';
import { GAP } from './films.mjs';

export function setupImages(b) {
  /**
   * (0.6.142) The photos the takes go by, above them. A start photo sits against the left edge of its
   * take and an end photo against its right edge, never beyond. A photo of the project is laid here
   * by dragging it: where it lands says what it becomes (withPhoto). Cette piste n'est là que pendant qu'on porte une
   * image, par-dessus la règle : au repos, l'image d'un plan est dans le plan.
   */
  function pisteDesImages() {
    const starts = planStarts(b.montage),
      whole = b.span(),
      track = b.node('div', 'montage-track'),
      lane = b.node('div', 'montage-lane montage-photos');
    track.dataset.track = 'photos';
    // (0.6.152, captures 77 et 79) A photo being carried: every place where it can go lights up, the
    // photos already laid are framed (it can replace them), and the end of the bobine offers to begin
    // a new take on it. It goes in the place it is dropped on; none serves two takes.
    const carrying = Boolean(b.carried) && trackOf(b.carried) === 'image';
    lane.dataset.carrying = String(carrying);
    const into = (target, laid) => {
      target.ondragover = event => {
        if (!b.carried || trackOf(b.carried) !== 'image') return;
        event.preventDefault();
        // (0.6.475) A place its model does not take is not lit: the image dropped there is refused, with why.
        if (target.dataset.left !== 'true') target.dataset.over = 'true';
      };
      target.ondragleave = () => delete target.dataset.over;
      target.ondrop = event => {
        if (!b.carried) return;
        event.preventDefault();
        event.stopPropagation?.();
        const dropped = b.carried;
        b.carried = null;
        const done = laid(dropped);
        if (done.reason) return b.refused(done.reason);
        b.change(done.montage, { select: done.chosen });
      };
    };
    b.montage.plans.forEach((plan, index) => {
      const todo = isTodo(plan),
        span = `prise de ${mono(starts[index])} à ${mono(starts[index] + plan.to - plan.from)}`;
      for (const side of ['start', 'end']) {
        const photo = plan.photos?.[side],
          // (A take to create shows its empty places: start and end, the end only for a suite.)
          empty = !photo && todo && !(side === 'start' && plan.todo.suite);
        if (!photo && !empty) continue;
        const record = photo ? b.recordOf(photo) : null,
          picture = b.pictureOf(record),
          pin = b.button('montage-photo is-' + side + (empty ? ' is-slot' : ''), '', () => {
            b.chosen = plan.id;
            b.update();
          }),
          // (0.6.475) Its model does not take it (MiniMax H3: neither, Wan 2.2: no end): its place stays, greyed,
          // why in its bubble in the words of its card (its « + » for an empty place; its piece for an image laid
          // there, kept and not sent); an image dropped there is refused with them. Drawn as the others, it took one
          // that was never sent.
          off = todo ? b.untaken(plan, side) : '',
          why = off && photo ? b.notTaken(plan, side) || off : off;
        pin.dataset.plan = plan.id;
        pin.dataset.missing = String(Boolean(photo) && !record);
        if (off) Object.assign(pin.dataset, { left: 'true', tip: why });
        // (0.6.190) « Image de début », no longer « Photo de début »; (0.6.198) its track is IMAGES too.
        const named = `${side === 'start' ? 'Image de début' : 'Image de fin'}, ${span}`;
        pin.setAttribute('aria-label', named + (off ? '. ' + why : empty ? ' : glissez une image ici' : ''));
        // (0.6.820) An icon or a picture alone on the track: what it is in its bubble (why it is greyed, above).
        if (!off) pin.title = named + (empty ? ' : glissez une image ici' : '');
        pin.setAttribute('aria-pressed', String(b.chosen === plan.id));
        if (picture) pin.style.backgroundImage = `url("${picture}")`;
        if (side === 'start') pin.style.left = b.percent(starts[index]);
        else pin.style.right = `calc(${100 - (100 * (starts[index] + plan.to - plan.from)) / whole}% + ${GAP}px)`;
        if (empty) pin.append(b.icon('image'));
        pin.append(b.node('span', 'montage-photo-side', side === 'start' ? 'Début' : 'Fin'));
        if (todo) into(pin, dropped => (off ? { reason: off } : withPhotoIn(b.montage, dropped, plan.id, side)));
        // (Lit with its take and its line.)
        if (b.hovered === plan.id) pin.dataset.linked = 'true';
        b.live.pins.set(plan.id, [...(b.live.pins.get(plan.id) ?? []), pin]);
        lane.append(pin);
      }
    });
    // (0.6.157, capture 71) An empty bobine: its ghost of 5 s has its two empty places of photo, there at
    // rest; a photo dropped there makes it a take to create that starts, or arrives, on it.
    if (!b.montage.plans.length)
      for (const side of ['start', 'end']) {
        const slot = b.button(`montage-photo is-${side} is-slot is-ghost`, '', null);
        const words = `${side === 'start' ? 'Image de début' : 'Image de fin'} d’une nouvelle prise : glissez une image ici`;
        slot.setAttribute('aria-label', words);
        // (0.6.820) An icon alone: its words in its bubble too.
        slot.title = words;
        if (side === 'start') slot.style.left = b.percent(0);
        else slot.style.right = `calc(${100 - (100 * TODO_LIMITS.usual) / whole}% + ${GAP}px)`;
        slot.append(b.icon('image'), b.node('span', 'montage-photo-side', side === 'start' ? 'Début' : 'Fin'));
        into(slot, dropped => {
          const laid = withTodoDrawn(b.montage, { id: b.newId(), at: 0, seconds: TODO_LIMITS.usual });
          return laid.reason ? laid : withPhotoIn(laid.montage, dropped, laid.chosen, side);
        });
        lane.append(slot);
      }
    else if (carrying) {
      const fresh = b.button('montage-photo is-start is-slot is-new', '', null);
      fresh.setAttribute('aria-label', 'Une nouvelle prise, qui part de cette image, à la fin de la bobine');
      fresh.style.left = `calc(${b.percent(b.total())} + ${GAP}px)`;
      fresh.append(b.icon('image'), b.node('span', 'montage-photo-side', 'Début'));
      into(fresh, dropped => {
        const laid = withTodoDrawn(b.montage, { id: b.newId(), at: b.total(), seconds: TODO_LIMITS.usual });
        return laid.reason ? laid : withPhotoIn(laid.montage, dropped, laid.chosen, 'start');
      });
      lane.append(fresh);
    }
    lane.ondragover = event => {
      if (b.carried && trackOf(b.carried) === 'image') event.preventDefault();
    };
    lane.ondrop = event => {
      if (!b.carried) return;
      event.preventDefault();
      const dropped = b.carried;
      b.carried = null;
      const laid = withPhoto(b.montage, dropped, b.timeAt(event, lane), { id: b.newId() });
      if (laid.reason) return b.refused(laid.reason);
      // (0.6.475) Nor beside its places, in one its model does not take (unsentPhoto): refused, with why.
      const off = b.unsentPhoto(laid);
      if (off) return b.refused(off);
      b.change(laid.montage, { select: laid.chosen });
    };
    // (0.6.820) A press in its void, as in the void of the other tracks: the head goes there, the bobine back on the
    // screen (nothing happened there before).
    lane.onclick = event => {
      if (event.target !== lane) return;
      // (The click that ends a drag chooses nothing.)
      if (b.slid) return void (b.slid = false);
      if (b.chosen) {
        b.chosen = null;
        b.update();
      }
      b.aimed();
      b.seek(b.timeAt(event, lane));
    };
    track.append(b.trackName('Images', 'cree'), lane);
    return track;
  }
  return { pisteDesImages };
}
