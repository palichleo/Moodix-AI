/**
 * Un plan ou un son sur sa piste : ce qu'il montre, et ce qu'on y fait de la souris et du clavier (le choisir, le tirer, tirer ses
 * bords, y lâcher une image). `b` : la bobine (montage.mjs).
 */
import {
  mono,
  partsOf,
  planStarts,
  snapped,
  takeSeconds,
  trackOf,
  withEndPulled,
  withItemChanged,
  withPhotoIn,
  withPlanMoved,
  withPlanPlaced,
  withoutItem,
} from '../montage-model.mjs';
import { GAP } from './films.mjs';
import { NEAR_PIXELS } from './bande.mjs';

export function setupPlan(b) {
  /**
   * L'élément d'un plan ou d'un son sur sa piste, avec ce qu'on y fait de la souris et du clavier. `vu` : ce qui en change sans
   * qu'il soit refait (son instant, sa longueur, sa prise relue), que ses gestes lisent au moment où ils servent.
   */
  function faireLaPiece({ id, lane, item, at, record, todo, made, soundTodo, picture, label, look }) {
    const vu = { at, item, record },
      long = b.node('span', 'montage-piece-length', '');
    let peint = null,
      modele = null;
    const piece = b.button('montage-piece' + look, '', event => {
      // (The click that ends a drag chooses nothing.)
      if (b.slid) return void (b.slid = false);
      // (0.6.169) Nor the second of a double click: the first laid it in the void, chosen.
      if ((event?.detail ?? 1) > 1) return;
      // (0.6.907) The take the panel let go, clicked again: set in the panel again (it stayed chosen).
      if (b.released === item.id) b.released = null;
      else b.chosen = b.chosen === item.id ? null : item.id;
      b.update();
      // (0.6.600, his rule of 04/12) « Un clic sur une prise (dans les Prises ou sur la bobine) l’ouvre à l’écran
      // »: a take made, or a sound, on the screen of the page, at every click (one that stayed chosen once made
      // was let
      // go by the first, not shown); a second click closes its small bar alone.
      if (!todo && vu.record) b.showTake(vu.record);
      // Une prise qui n'est plus là : rien à ouvrir, la tête va sur elle et l'écran le dit (il restait sur « À créer »).
      else if (!todo && id === 'plans' && b.chosen) {
        b.aimed();
        b.seek(vu.at);
      }
    });
    piece.dataset.id = item.id;
    piece.dataset.missing = String(!record && !todo && !soundTodo);
    if (id !== 'plans' && record?.prompt) piece.title = String(record.prompt).split('\n')[0].slice(0, 160);
    // (0.6.820) A take of the film: its name and its length in its bubble, which a narrow piece cuts (« PRIS… »).
    // Under the piece, as the bubble of a sound: above it stands the small bar of the one chosen.
    // (Sa longueur, écrite avec sa place : mettreEnPlace.)
    piece.dataset.tipSide = 'under';
    if (id === 'plans') {
      piece.onpointerenter = () => b.linked(item.id, true);
      piece.onpointerleave = () => b.linked(item.id, false);
      // (0.6.553, f1) Laid by a film of the Chat and untouched: the light of Moodix AI, as in the Studio.
      if (b.aiLit(item.id)) piece.dataset.aiLit = 'take';
    }
    if (picture) piece.style.backgroundImage = `url("${picture}")`;
    piece.append(b.node('span', 'montage-piece-name', label));
    if (id === 'plans') {
      // What a take to create says: its text, on two lines. (0.6.459) Its length without « + », a suite too.
      const words = b.node('span', 'montage-piece-kind', todo ? item.todo.prompt.trim().split('\n')[0].slice(0, 160) : '');
      piece.append(words, long);
      if (!todo) {
        // (0.6.459, Bobine Pro, B01) A take: its pictures along it, and the wave of its sound under them (paintPiece).
        const frames = b.node('span', 'montage-piece-frames'),
          wave = b.node('span', 'montage-piece-wave');
        wave.dataset.muted = String(item.kind === 'video' && !(item.volume > 0));
        piece.append(frames, wave);
        peint = { item, record, frames, wave };
      }
      if (todo) {
        // L'image d'où il part, à gauche, celle où il arrive, à droite. Une image qu'on y lâche prend le côté le plus proche.
        for (const side of ['start', 'end']) {
          const photo = item.photos?.[side] ? b.pictureOf(b.recordOf(item.photos[side])) : null;
          if (!item.photos?.[side]) continue;
          const picture = b.node('span', 'montage-piece-photo is-' + side);
          if (photo) picture.style.backgroundImage = 'url("' + photo + '")';
          if (b.untaken(item, side)) picture.dataset.left = 'true';
          piece.append(picture);
          piece.dataset[side] = 'true';
        }
        const sideOf = event => {
          const box = piece.getBoundingClientRect?.();
          return box?.width && event.clientX > box.left + box.width / 2 ? 'end' : 'start';
        };
        piece.ondragover = event => {
          if (!b.carried || trackOf(b.carried) !== 'image') return;
          event.preventDefault();
          event.stopPropagation?.();
          b.uncarry();
          piece.dataset.over = sideOf(event);
        };
        piece.ondragleave = () => delete piece.dataset.over;
        piece.ondrop = event => {
          if (!b.carried || trackOf(b.carried) !== 'image') return;
          event.preventDefault();
          event.stopPropagation?.();
          const dropped = b.carried,
            side = sideOf(event),
            off = b.untaken(item, side) || (side === 'start' && item.todo.suite ? 'Une suite part de la prise d’avant.' : '');
          b.carried = null;
          delete piece.dataset.over;
          if (off) return b.refused(off);
          const laid = withPhotoIn(b.montage, dropped, item.id, side);
          if (laid.reason) return b.refused(laid.reason);
          b.change(laid.montage, { select: laid.chosen });
        };
        // (0.6.459, B01) Its model at the bottom right, in mono (modelOf; sayModels says it once the server answered);
        // its dashes lit while the head is on it (sayTime).
        // (0.6.461, Bobine Pro, B04) Its own model, as its card names it.
        modele = b.node('span', 'montage-piece-model', b.modelName(item));
        piece.append(modele);
        // (0.6.462, Bobine Pro, B05) Its subjects, small, at its bottom left: they do not go on the track Images. One its
        // model does not take is dimmed, as in its card.
        if (item.todo.subjects?.length) {
          const faces = b.node('span', 'montage-piece-subjects');
          // (0.6.466, relecture du lot 7, n° 2) How many: its model's name leaves them their place.
          piece.dataset.subjects = String(item.todo.subjects.length);
          item.todo.subjects.forEach((subject, place) => {
            const face = b.node('span', 'montage-piece-subject'),
              seen = b.pictureOf(b.recordOf(subject));
            if (seen) face.style.backgroundImage = `url("${seen}")`;
            face.dataset.left = String(Boolean(b.subjectLeft(item, place)));
            faces.append(face);
          });
          piece.append(faces);
        }
        // (0.6.152, capture 74) Made in parts: where each part after the first begins, a suite.
        const { count, seconds: each } = partsOf(item, b.limits(item));
        for (let part = 1; part < count; part++) {
          const cut = b.node('span', 'bobine-part', '↳ Suite');
          cut.style.left = (100 * part) / count + '%';
          piece.append(cut);
        }
        // (0.6.465, check 5 of PROMPT.md) And each part its length at its top right, as a take to create says its own,
        // when the part is wide enough (studio/bobine.css, .bobine-part-time). The length of the whole take went there, against
        // the « ↳ SUITE » of its last part (« ↳ SUITE24.50 S »), and read as that of the last part; its card says the
        // whole (« 3 × 08.17 s »).
        if (count > 1) {
          piece.dataset.parts = String(count);
          for (let part = 0; part < count; part++) {
            const time = b.node('span', 'bobine-part-time');
            time.style.left = (100 * part) / count + '%';
            time.style.width = 100 / count + '%';
            time.append(b.node('span', 'bobine-part-length', mono(each) + ' s'));
            piece.append(time);
          }
        }
      }
    } else if (soundTodo) {
      // (0.6.600, lot 5) A sound to create: its text, its length; how far it is made.
      piece.append(
        b.node('span', 'montage-piece-kind', item.todo.prompt.trim().split('\n')[0].slice(0, 160)),
        long,
      );
    } else {
      // (0.6.459, Bobine Pro, B01) A sound: its wave on all of it, in lilac, « PRISE 97 » and its length; its volume
      // in its small bar.
      const wave = b.node('span', 'montage-piece-wave');
      wave.dataset.muted = String(!((item.volume ?? 1) > 0));
      piece.append(wave, long);
      peint = { item, record, frames: null, wave };
    }
    if (made) {
      // Elle se fait : le métal et son pourcentage sur le plan, le même d'un dessin à l'autre.
      if (b.live.planOf !== item.id) {
        b.live.plan?.arreter();
        b.live.plan = b.enCours({ petit: true });
        b.live.planOf = item.id;
      }
      b.live.plan.poser(piece);
      b.live.making = piece.children[0];
      b.sayPlan(item.id);
    }
    piece.onkeydown = event => {
      if (event.key === 'Delete' || event.key === 'Backspace') b.change(withoutItem(b.montage, item.id));
      if (event.key === 'Escape' && b.chosen === item.id) {
        b.chosen = null;
        b.update();
      }
      // Alt and an arrow: the take one place earlier or later.
      const step = event.altKey && id === 'plans' ? { ArrowLeft: -1, ArrowRight: 1 }[event.key] : 0;
      if (step) b.change(withPlanMoved(b.montage, item.id, step), { select: item.id });
    };
    // Dragged along its track: a take goes where it is dropped (0.6.149: before or after the take it
    // is dropped on, by its middle; in a hole, where it is, against a neighbour a few pixels away),
    // with the suites to create that go on from it; a sound to its moment.
    piece.onpointerdown = event => {
      const geste = b.gesteSur(),
        first = vu.at,
        // (What is dragged is chosen, even when it ends where it was.)
        put = next => {
          // (0.6.173, « ça zozote ») The bobine as it is already, read again from the one pressed:
          // nothing is drawn again. (It was at every move of the pointer, and every slide began
          // again with it: the takes waited where they were while the hand moved, then jumped.)
          if (next !== b.montage && b.alike(next, b.montage)) next = b.montage;
          if (next === b.montage && b.chosen === item.id) return;
          b.chosen = item.id;
          if (next === b.montage) b.update();
          else b.change(next);
        };
      let reach = 0;
      b.follow(event, lane, {
        // A sound stops on a cut of the film when it is within a few pixels of one.
        move: (far, time, perPixel) => {
          // (Retiré ailleurs pendant le geste.)
          if (!b.itemOf(item.id)) return;
          // (0.6.169) It follows the hand; the others slide out of its way (slide).
          b.moving = item.id;
          // (0.6.173) How far the hand went since its last move: what goes as far follows it.
          const hand = perPixel ? far / perPixel : 0;
          b.strode = hand - reach;
          reach = hand;
          put(
            id === 'plans'
              ? withPlanPlaced(geste.depart(), item.id, first + far, { near: NEAR_PIXELS * perPixel })
              : withItemChanged(b.montage, item.id, { at: snapped(b.montage, first + far, Math.max(0.1, NEAR_PIXELS * perPixel)) }),
          );
          geste.fait();
          // (Counted once: what is drawn again for another reason finds a hand that did not move.)
          b.strode = 0;
        },
        done: () => (b.moving = null),
      });
    };
    // Its two edges: what is kept of the take, from its start (a clip) and to its end.
    if (id === 'plans')
      for (const edge of item.kind === 'image' || todo ? ['end'] : ['start', 'end']) {
        const grip = b.node('span', 'montage-grip is-' + edge);
        // (0.6.157, capture 72) The end of a video under the pointer: in light dots, the suite pulling it
        // would give. Nothing is drawn again: the grip stays under the hand.
        if (edge === 'end' && !todo && item.kind === 'video') {
          grip.onpointerenter = () => b.hint(vu.at + (vu.item.to - vu.item.from));
          grip.onpointerleave = () => b.hint(null);
        }
        grip.onpointerdown = event => {
          b.hint(null);
          event.stopPropagation?.();
          const first = { from: vu.item.from, to: vu.item.to },
            longest = vu.record ? takeSeconds(vu.record) : null,
            starts = planStarts(b.montage),
            before = new Map(b.montage.plans.map((plan, index) => [plan.id, starts[index]])),
            // (0.6.143) The end of a video pulled beyond its take: what exceeds is its continuation
            // to create, right after it. Read on the bobine as it was pressed: pulled back, it is gone.
            geste = b.gesteSur(),
            beyond = edge === 'end' && !todo && item.kind === 'video' ? b.newId() : null;
          b.follow(event, lane, {
            slack: 2,
            kind: 'trim',
            move: far => {
              if (!b.itemOf(item.id)) return;
              const edit = edge === 'start' ? { from: first.from + far } : { to: first.to + far },
                // Lu sur la bobine telle qu'on l'a prise, ses sons compris : lu sur le mouvement d'avant, un bord tiré
                // jusqu'à la prise voisine s'y collait, et l'entraînait en revenant.
                next = beyond
                  ? withEndPulled(withoutItem(geste.depart(), beyond), item.id, first.to + far, { longest, suiteId: beyond })
                  : withItemChanged(geste.depart(), item.id, edit, { longest });
              if (edge === 'start') b.ghost = { starts: before, id: item.id, shift: next.plans.find(plan => plan.id === item.id).from - first.from };
              b.chosen = item.id;
              const added = beyond ? next.plans.find(plan => plan.id === beyond) : null,
                kept = next.plans.find(plan => plan.id === item.id);
              // (Where the continuation ends, at the scale of the timeline: what is said of it is said there.)
              b.pulling = added ? { id: beyond, at: before.get(item.id) + (kept.to - kept.from) + (added.to - added.from), seconds: added.to - added.from } : null;
              if (JSON.stringify(next.plans) === JSON.stringify(b.montage.plans)) b.update();
              else b.change(next);
              geste.fait();
            },
            // Let go with its continuation: that one is chosen, what happens next is written in its line.
            done: () => {
              if (b.pulling && b.itemOf(b.pulling.id)) b.chosen = b.pulling.id;
              b.pulling = null;
            },
          });
        };
        piece.append(grip);
      }
    return { piece, vu, long, nom: id === 'plans' && !todo ? label + ' · ' : '', peint, modele };
  }
  /** Sa place et sa longueur sur la piste (`whole` secondes), s'il est choisi, sous la main ; rien d'écrit quand rien ne change. */
  function mettreEnPlace({ piece, long, nom }, at, item, joined, whole) {
    // (0.6.459, Bobine Pro, B01) Two pixels between two neighbours, the surface showing between them; a suite too,
    // which took those of the video it continues: « ↳ SUITE » says it goes on from it.
    const left = (100 * at) / whole + '%',
      width = `calc(${(100 * (item.to - item.from)) / whole}% - ${GAP}px)`,
      pressed = String(b.chosen === item.id),
      said = mono(item.to - item.from) + ' s';
    if (long.textContent !== said) {
      long.textContent = said;
      if (nom) piece.title = nom + said;
    }
    if (piece.style.left !== left) piece.style.left = left;
    if (piece.style.width !== width) piece.style.width = width;
    if (piece.getAttribute('aria-pressed') !== pressed) piece.setAttribute('aria-pressed', pressed);
    if (piece.dataset.joined !== String(joined)) piece.dataset.joined = String(joined);
    if (b.hovered === item.id) piece.dataset.linked = 'true';
    else if (piece.dataset.linked) delete piece.dataset.linked;
  }
  return { faireLaPiece, mettreEnPlace };
}
